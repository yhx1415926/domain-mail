// 回收站 API（本平台新增，不属于上游项目）
//
// 删除邮件时把 raw_mails 的整行移到 trash_mails，大邮件的分块移到 trash_mail_chunks，
// 回收站账户可以恢复或彻底删除。表在首次使用时自动创建。
//
// 路由挂在已有的鉴权前缀下，直接复用上游中间件：
//   /api/bin/*   邮箱用户（Authorization: Bearer <地址 JWT>），只能移动自己的邮件
//   /admin/bin/* 管理员密码（x-admin-auth）——回收站账户使用的就是管理员密码
import { Context, Hono, MiddlewareHandler } from 'hono';

import { getBooleanValue } from './utils';
import { resolveRawEmailList } from './gzip';

export const api = new Hono<HonoCustomType>();

const MAX_IDS = 500;

const parseIds = (value: unknown): number[] | null => {
    if (!Array.isArray(value)) return null;
    const ids = [...new Set(value.map(Number))].filter((n) => Number.isSafeInteger(n) && n > 0);
    return ids.length > 0 && ids.length <= MAX_IDS ? ids : null;
};

/** Matches a JSON id list bound as one parameter: D1 allows at most 100 parameters per statement. */
const ID_LIST = 'id IN (SELECT value FROM json_each(?))';

const MAIL_COLUMNS = 'message_id, source, address, raw, raw_blob, raw_chunk_key, metadata, is_unread, created_at';

// 与 db/2026-12-10-trash.sql、db/2026-12-16-trash-chunks.sql 保持一致
const BIN_SCHEMA = [
    `CREATE TABLE IF NOT EXISTS trash_mails (
        id INTEGER PRIMARY KEY AUTOINCREMENT, mail_id INTEGER, message_id TEXT, source TEXT, address TEXT,
        raw TEXT, raw_blob BLOB, raw_chunk_key TEXT, metadata TEXT, is_unread INTEGER, created_at DATETIME,
        deleted_at DATETIME DEFAULT CURRENT_TIMESTAMP, deleted_by TEXT)`,
    `CREATE INDEX IF NOT EXISTS idx_trash_mails_deleted_at ON trash_mails(deleted_at)`,
    `CREATE INDEX IF NOT EXISTS idx_trash_mails_address ON trash_mails(address)`,
    `CREATE TABLE IF NOT EXISTS trash_mail_chunks (
        chunk_key TEXT NOT NULL, seq INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (chunk_key, seq))`,
];

let schemaReady = false;

/** Creates the recycle-bin tables on first use, so neither a new install nor an upgrade needs manual SQL. */
const ensureBinTables: MiddlewareHandler<HonoCustomType> = async (c, next) => {
    if (!schemaReady) {
        await c.env.DB.batch(BIN_SCHEMA.map((sql) => c.env.DB.prepare(sql)));
        schemaReady = true;
    }
    await next();
};
api.use('/api/bin/*', ensureBinTables);
api.use('/admin/bin/*', ensureBinTables);

/** Moves mails into the recycle bin in one transaction. `owner` limits the move to that address's mails. */
const moveToBin = async (
    c: Context<HonoCustomType>, where: { ids?: number[]; address?: string }, owner: string | null, deletedBy: string,
) => {
    const conds: string[] = [];
    const params: string[] = [];
    if (where.ids) { conds.push(ID_LIST); params.push(JSON.stringify(where.ids)); }
    if (where.address) { conds.push('address = ?'); params.push(where.address); }
    if (owner) { conds.push('address = ?'); params.push(owner); }
    const whereSql = conds.join(' AND ');
    const results = await c.env.DB.batch([
        c.env.DB.prepare(
            `INSERT INTO trash_mails (mail_id, ${MAIL_COLUMNS}, deleted_by)
             SELECT id, ${MAIL_COLUMNS}, ? FROM raw_mails WHERE ${whereSql}`
        ).bind(deletedBy, ...params),
        // 删除 raw_mails 会级联删除 raw_mail_chunks，所以分块必须先复制出来
        c.env.DB.prepare(
            `INSERT INTO trash_mail_chunks (chunk_key, seq, data)
             SELECT chunk_key, seq, data FROM raw_mail_chunks
             WHERE chunk_key IN (SELECT raw_chunk_key FROM raw_mails WHERE ${whereSql})`
        ).bind(...params),
        c.env.DB.prepare(`DELETE FROM raw_mails WHERE ${whereSql}`).bind(...params),
    ]);
    return results[0].meta.changes ?? 0;
};

// ---------- 邮箱用户：把自己的邮件移入回收站 ----------
api.post('/api/bin/move', async (c) => {
    if (!getBooleanValue(c.env.ENABLE_USER_DELETE_EMAIL)) return c.text('Delete is disabled', 403);
    const { address } = c.get('jwtPayload');
    if (!address) return c.text('No address', 400);
    const { ids } = await c.req.json<{ ids?: unknown }>();
    const parsed = parseIds(ids);
    if (!parsed) return c.text('ids required', 400);
    const moved = await moveToBin(c, { ids: parsed }, address, address);
    return c.json({ success: true, moved });
});

// ---------- 管理员 / 回收站账户 ----------
api.post('/admin/bin/move', async (c) => {
    const { ids, address } = await c.req.json<{ ids?: unknown; address?: unknown }>();
    const parsed = ids === undefined ? undefined : parseIds(ids);
    if (parsed === null) return c.text('invalid ids', 400);
    const addr = typeof address === 'string' && address ? address : undefined;
    if (!parsed && !addr) return c.text('ids or address required', 400);
    const moved = await moveToBin(c, { ids: parsed, address: addr }, null, '*console');
    return c.json({ success: true, moved });
});

api.get('/admin/bin', async (c) => {
    const limit = Number.parseInt(c.req.query('limit') ?? '30');
    const offset = Number.parseInt(c.req.query('offset') ?? '0');
    if (!(limit > 0 && limit <= 100) || !(offset >= 0)) return c.text('invalid limit/offset', 400);
    const { results } = await c.env.DB.prepare(
        `SELECT * FROM trash_mails ORDER BY deleted_at DESC, id DESC LIMIT ? OFFSET ?`
    ).bind(limit, offset).all();
    const resolved = await resolveRawEmailList(c.env.DB, results as Parameters<typeof resolveRawEmailList>[1], 'trash_mail_chunks');
    const count = offset === 0 && c.req.query('no_count') !== '1'
        ? await c.env.DB.prepare(`SELECT count(*) AS count FROM trash_mails`).first<number>('count')
        : 0;
    return c.json({ results: resolved, count });
});

api.post('/admin/bin/restore', async (c) => {
    const { ids } = await c.req.json<{ ids?: unknown }>();
    const parsed = parseIds(ids);
    if (!parsed) return c.text('ids required', 400);
    const idList = JSON.stringify(parsed);
    const chunkKeys = `SELECT raw_chunk_key FROM trash_mails WHERE ${ID_LIST}`;
    const results = await c.env.DB.batch([
        c.env.DB.prepare(
            `INSERT INTO raw_mails (${MAIL_COLUMNS})
             SELECT ${MAIL_COLUMNS} FROM trash_mails WHERE ${ID_LIST} ORDER BY created_at, id`
        ).bind(idList),
        c.env.DB.prepare(
            `INSERT INTO raw_mail_chunks (chunk_key, seq, data)
             SELECT chunk_key, seq, data FROM trash_mail_chunks WHERE chunk_key IN (${chunkKeys})`
        ).bind(idList),
        c.env.DB.prepare(`DELETE FROM trash_mail_chunks WHERE chunk_key IN (${chunkKeys})`).bind(idList),
        c.env.DB.prepare(`DELETE FROM trash_mails WHERE ${ID_LIST}`).bind(idList),
    ]);
    return c.json({ success: true, restored: results[3].meta.changes ?? 0 });
});

/** Permanently deletes mails from the recycle bin (and their stored chunks). `all: true` empties it. */
api.post('/admin/bin/purge', async (c) => {
    const { ids, all } = await c.req.json<{ ids?: unknown; all?: unknown }>();
    let whereSql: string;
    let params: string[] = [];
    if (all === true) {
        whereSql = '1 = 1';
    } else {
        const parsed = parseIds(ids);
        if (!parsed) return c.text('ids or all required', 400);
        whereSql = ID_LIST;
        params = [JSON.stringify(parsed)];
    }
    const results = await c.env.DB.batch([
        c.env.DB.prepare(
            `DELETE FROM trash_mail_chunks WHERE chunk_key IN (SELECT raw_chunk_key FROM trash_mails WHERE ${whereSql})`
        ).bind(...params),
        c.env.DB.prepare(`DELETE FROM trash_mails WHERE ${whereSql}`).bind(...params),
    ]);
    return c.json({ success: true, purged: results[1].meta.changes ?? 0 });
});

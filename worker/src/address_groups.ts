// 管理后台的前缀分组，以及按分组停止转发（本平台新增，不属于上游项目）
//
// 「不转发」是分组的属性，不是前缀的属性：成员自动跟随分组，之后加入的也一样；不在分组里的照常转发。
// 不转发的邮件照常收信入库，只是不再转发到 FORWARD_ADDRESS_LIST 和转发规则里的地址。
// 分组只在管理后台可见，邮箱用户看不到。
//
// 数据放在 settings 表里，不需要新建数据表：
//   mail_group:<分组名>     = '1' 转发 / '0' 不转发
//   address_group:<小写地址> = 分组名，每个地址最多属于一个分组
//
//   GET  /admin/address_groups         所有分组，以及转发目标
//   POST /admin/address_groups         新建或修改分组 {"name","addresses","forward","previous_name"?}
//   POST /admin/address_groups/move    移动一个地址 {"address","group"}，group 为 null 时移出分组
//   POST /admin/address_groups/delete  解散分组 {"name"}，不影响前缀和邮件
import { Context, Hono } from 'hono';

import { CONSTANTS } from './constants';
import { EmailRuleSettings } from './models';
import { getEnvStringList, getJsonObjectValue, getJsonSetting, normalizeAddressDomain } from './utils';

export const api = new Hono<HonoCustomType>();

const GROUP = 'mail_group:';
const MEMBER = 'address_group:';
const MAX_MEMBERS = 500;
const MAX_NAME_LENGTH = 30;

/** Settings rows of group members. A deleted address keeps its row, so its mail does not start being forwarded again. */
const IS_MEMBER = `key GLOB '${MEMBER}*'`;
const MEMBER_ADDRESS = `substr(key, ${MEMBER.length + 1})`;
const MEMBER_EXISTS = `${MEMBER_ADDRESS} IN (SELECT lower(name) FROM address)`;

const memberKey = (address: string) => `${MEMBER}${normalizeAddressDomain(address).toLowerCase()}`;
const isAddress = (value: unknown): value is string => typeof value === 'string' && /^[^\s@]+@[^\s@]+$/.test(value.trim());
const parseName = (value: unknown): string | null => {
    const name = typeof value === 'string' ? value.trim() : '';
    return name && name.length <= MAX_NAME_LENGTH ? name : null;
};

/** Whether the address is in a group that does not forward. A failed lookup forwards: an extra copy beats a missing one. */
export const isForwardingStopped = async (env: Bindings, address: string): Promise<boolean> => {
    try {
        return !!await env.DB.prepare(
            `SELECT 1 AS stopped FROM settings m JOIN settings g ON g.key = '${GROUP}' || m.value
             WHERE m.key = ? AND g.value = '0'`
        ).bind(memberKey(address)).first();
    } catch (error) {
        console.error('check forwarding group error', error);
        return false;
    }
};

const getForwardTargets = async (c: Context<HonoCustomType>): Promise<string[]> => {
    const envRules = getJsonObjectValue<SubdomainForwardAddressList[]>(c.env.SUBDOMAIN_FORWARD_ADDRESS_LIST) || [];
    const settings = await getJsonSetting<EmailRuleSettings>(c, CONSTANTS.EMAIL_RULE_SETTINGS_KEY);
    const rules = [...envRules, ...(settings?.emailForwardingList || [])];
    return [...new Set([
        ...getEnvStringList(c.env.FORWARD_ADDRESS_LIST),
        ...rules.map((rule) => rule.forward).filter(Boolean),
    ])];
};

const groupExists = async (db: D1Database, name: string) =>
    !!await db.prepare(`SELECT 1 AS found FROM settings WHERE key = ?`).bind(GROUP + name).first();

api.get('/admin/address_groups', async (c) => {
    const [groups, members] = await c.env.DB.batch<{ name: string; value: string }>([
        c.env.DB.prepare(`SELECT substr(key, ${GROUP.length + 1}) AS name, value FROM settings WHERE key GLOB '${GROUP}*' ORDER BY key`),
        c.env.DB.prepare(`SELECT ${MEMBER_ADDRESS} AS name, value FROM settings WHERE ${IS_MEMBER} AND ${MEMBER_EXISTS} ORDER BY key`),
    ]);
    return c.json({
        targets: await getForwardTargets(c),
        groups: groups.results.map(({ name, value }) => ({
            name,
            forward: value === '1',
            addresses: members.results.filter((member) => member.value === name).map((member) => member.name),
        })),
    });
});

api.post('/admin/address_groups', async (c) => {
    const body = await c.req.json<{ name?: unknown; addresses?: unknown; forward?: unknown; previous_name?: unknown }>();
    const name = parseName(body.name);
    const previous = body.previous_name === undefined ? null : parseName(body.previous_name);
    if (!name || (body.previous_name !== undefined && !previous)) return c.text('invalid name', 400);
    if (typeof body.forward !== 'boolean') return c.text('forward must be a boolean', 400);
    if (!Array.isArray(body.addresses) || body.addresses.length > MAX_MEMBERS || !body.addresses.every(isAddress)) {
        return c.text('invalid addresses', 400);
    }
    if (previous && !await groupExists(c.env.DB, previous)) return c.text('分组不存在', 404);
    if (name !== previous && await groupExists(c.env.DB, name)) return c.text('已经有同名的分组', 409);

    const keys = JSON.stringify([...new Set(body.addresses.map(memberKey))]);
    const statements = [
        c.env.DB.prepare(
            `INSERT INTO settings (key, value) VALUES (?, ?)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
        ).bind(GROUP + name, body.forward ? '1' : '0'),
        c.env.DB.prepare(
            `DELETE FROM settings WHERE ${IS_MEMBER} AND value = ? AND ${MEMBER_EXISTS}
             AND key NOT IN (SELECT value FROM json_each(?))`
        ).bind(previous ?? name, keys),
        c.env.DB.prepare(
            `INSERT INTO settings (key, value) SELECT value, ? FROM json_each(?) WHERE true
             ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
        ).bind(name, keys),
    ];
    if (previous && previous !== name) {
        statements.push(
            c.env.DB.prepare(`UPDATE settings SET value = ? WHERE ${IS_MEMBER} AND value = ?`).bind(name, previous),
            c.env.DB.prepare(`DELETE FROM settings WHERE key = ?`).bind(GROUP + previous),
        );
    }
    await c.env.DB.batch(statements);
    return c.json({ success: true });
});

api.post('/admin/address_groups/move', async (c) => {
    const { address, group } = await c.req.json<{ address?: unknown; group?: unknown }>();
    if (!isAddress(address)) return c.text('invalid address', 400);
    if (group === null) {
        await c.env.DB.prepare(`DELETE FROM settings WHERE key = ?`).bind(memberKey(address)).run();
        return c.json({ success: true });
    }
    const name = parseName(group);
    if (!name) return c.text('invalid group', 400);
    if (!await groupExists(c.env.DB, name)) return c.text('分组不存在', 404);
    await c.env.DB.prepare(
        `INSERT INTO settings (key, value) VALUES (?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
    ).bind(memberKey(address), name).run();
    return c.json({ success: true });
});

api.post('/admin/address_groups/delete', async (c) => {
    const name = parseName((await c.req.json<{ name?: unknown }>()).name);
    if (!name) return c.text('invalid name', 400);
    await c.env.DB.batch([
        c.env.DB.prepare(`DELETE FROM settings WHERE ${IS_MEMBER} AND value = ?`).bind(name),
        c.env.DB.prepare(`DELETE FROM settings WHERE key = ?`).bind(GROUP + name),
    ]);
    return c.json({ success: true });
});

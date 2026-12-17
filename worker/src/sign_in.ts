// 统一登录、输错锁定、登录记录（本平台新增，不属于上游项目）
//
// 三个系统账户（管理后台、回收站、登录记录）的登录名来自密钥 SYSTEM_ACCOUNTS，代码里不写具体名字。
// 登录页对所有账号发送同样的请求，由服务器判断是不是系统账户；任何原因的登录失败都返回同一个结果。
import { Context, Hono, MiddlewareHandler } from 'hono';

import { CONSTANTS } from './constants';
import { checkIsAdmin, getAdminPasswords, getDomains, getEnvStringList, getSetting, hashPassword } from './utils';

export const api = new Hono<HonoCustomType>();

/**
 * The web UI uses neutral paths, so the page anyone can download does not name the upstream admin API.
 * This only renames: every check runs on the upstream path and header, which keep working too.
 */
export const resolveAliases = (request: Request): Request => {
    const url = new URL(request.url);
    const consolePath = url.pathname.startsWith('/console/');
    if (!consolePath && url.pathname !== '/api/sign_in') return request;
    url.pathname = consolePath ? `/admin/${url.pathname.slice('/console/'.length)}` : SIGN_IN_PATH;
    const resolved = new Request(url, request);
    const key = resolved.headers.get('x-console-key');
    if (key) resolved.headers.set('x-admin-auth', key);
    resolved.headers.delete('x-console-key');
    return resolved;
};

/** In the order of SYSTEM_ACCOUNTS. */
const ROLES = ['console', 'bin', 'records'] as const;

const SIGN_IN_PATH = '/api/address_login';
/** Every endpoint that checks a password in its body. Requests with x-admin-auth are covered separately. */
const PASSWORD_PATHS = [SIGN_IN_PATH, '/open_api/admin_login', '/open_api/site_login', '/open_api/credential_login'];
const MAX_FAILURES = 10;
const LOCK_MINUTES = 15;
const KEEP_DAYS = 90;
/** Blocked attempts recorded per lock, so hammering a locked sign-in cannot use up the D1 write quota. */
const MAX_BLOCKED_RECORDS = 20;

const FAILED_MSG = '地址或密码不正确';
const LOCKED_MSG = `输错次数过多，请 ${LOCK_MINUTES} 分钟后再试`;

// 与 db/2026-12-16-sign-in.sql 保持一致
const SCHEMA = [
    `CREATE TABLE IF NOT EXISTS login_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, success INTEGER NOT NULL, status INTEGER,
        ip TEXT, country TEXT, city TEXT, user_agent TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        role TEXT, attempt INTEGER, region TEXT, network TEXT)`,
    `CREATE INDEX IF NOT EXISTS idx_login_logs_created_at ON login_logs(created_at)`,
    `CREATE TABLE IF NOT EXISTS sign_in_failures (
        client TEXT PRIMARY KEY, failures INTEGER NOT NULL, last_at DATETIME NOT NULL)`,
];

/** Columns missing from tables created by earlier versions. */
const ADDED_COLUMNS = { role: 'TEXT', attempt: 'INTEGER', region: 'TEXT', network: 'TEXT' };

let schemaReady = false;
const ensureTables = async (db: D1Database) => {
    if (schemaReady) return;
    await db.batch(SCHEMA.map((sql) => db.prepare(sql)));
    const { results } = await db.prepare(`PRAGMA table_info(login_logs)`).all<{ name: string }>();
    const missing = Object.entries(ADDED_COLUMNS).filter(([name]) => !results.some((column) => column.name === name));
    if (missing.length) {
        // 另一个实例可能同时在加同样的字段，那时这里会报“字段已存在”，下一次请求会重新检查
        await db.batch(missing.map(([name, type]) => db.prepare(`ALTER TABLE login_logs ADD COLUMN ${name} ${type}`)));
    }
    schemaReady = true;
};

/** The three names, or an empty list when SYSTEM_ACCOUNTS is missing or invalid. */
export const getSystemAccounts = (c: Context<HonoCustomType>): string[] => {
    const names = getEnvStringList(c.env.SYSTEM_ACCOUNTS).map((name) => String(name).trim().toLowerCase());
    return names.length === ROLES.length && new Set(names).size === ROLES.length ? names : [];
};

const findSystemRole = (c: Context<HonoCustomType>, address: string) => {
    const [local, domain] = address.split('@');
    const index = getDomains(c).includes(domain) ? getSystemAccounts(c).indexOf(local) : -1;
    return index < 0 ? undefined : ROLES[index];
};

// ---------- 输错锁定 ----------

/** IPv6 users control a whole /64, so it counts as one client. */
export const clientKey = (ip: string): string => {
    if (!ip.includes(':') || ip.includes('.')) return ip || 'unknown';
    const [head, tail = ''] = ip.toLowerCase().split('::');
    const left = head.split(':').filter(Boolean);
    const right = tail.split(':').filter(Boolean);
    const groups = ip.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
    return `${groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':')}::/64`;
};

const RECENT = `last_at > datetime('now', '-${LOCK_MINUTES} minutes')`;

const isLocked = async (db: D1Database, client: string) => !!await db.prepare(
    `SELECT 1 AS locked FROM sign_in_failures WHERE client = ? AND failures >= ${MAX_FAILURES} AND ${RECENT}`
).bind(client).first();

/** Counts the attempt before the password is checked, so parallel guesses cannot slip past the limit. */
const countFailure = async (db: D1Database, client: string) => await db.prepare(
    `INSERT INTO sign_in_failures (client, failures, last_at) VALUES (?, 1, datetime('now'))
     ON CONFLICT (client) DO UPDATE SET
        failures = CASE WHEN ${RECENT} THEN failures + 1 ELSE 1 END,
        last_at = CASE WHEN failures >= ${MAX_FAILURES} AND ${RECENT} THEN last_at ELSE datetime('now') END
     RETURNING failures`
).bind(client).first<number>('failures') ?? 0;

/** Counts an attempt made while locked. Returns null once enough of them have been recorded. */
const countBlocked = (db: D1Database, client: string) => db.prepare(
    `UPDATE sign_in_failures SET failures = failures + 1
     WHERE client = ? AND failures < ${MAX_FAILURES + MAX_BLOCKED_RECORDS} RETURNING failures`
).bind(client).first<number>('failures');

/** Takes one counted attempt back. Earlier failures stay, or a mailbox user could keep resetting the limit. */
const uncountFailure = (db: D1Database, client: string) => db.prepare(
    `UPDATE sign_in_failures SET failures = max(0, failures - 1) WHERE client = ?`
).bind(client).run();

const clearFailures = (db: D1Database, client: string) => db.prepare(
    `DELETE FROM sign_in_failures WHERE client = ? OR last_at < datetime('now', '-1 day')`
).bind(client).run();

// ---------- 登录记录 ----------

type SignInRecord = {
    /** What was typed as the user name. Empty when an API was called directly, which has no user name. */
    account: string;
    role?: (typeof ROLES)[number];
    /** 200 signed in, 401 wrong password, 403 IP not allowed, 404 no such mailbox, 429 blocked by the lock. */
    status: number;
    /** How many times in a row this client has failed, this one included. */
    attempt?: number;
};

const saveRecord = (c: Context<HonoCustomType>, { account, role, status, attempt }: SignInRecord) => {
    const success = status === 200;
    const cf = c.req.raw.cf as IncomingRequestCfProperties | undefined;
    const statements = [c.env.DB.prepare(
        `INSERT INTO login_logs (account, role, success, status, attempt, ip, country, region, city, network, user_agent)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
        account.slice(0, 200), role ?? null, success ? 1 : 0, status, attempt ?? null, c.req.header('cf-connecting-ip') ?? '',
        cf?.country ?? '', cf?.region ?? '', cf?.city ?? '', cf?.asOrganization ?? '', (c.req.header('user-agent') ?? '').slice(0, 300),
    )];
    if (success) statements.push(c.env.DB.prepare(`DELETE FROM login_logs WHERE created_at < datetime('now', '-${KEEP_DAYS} days')`));
    // 记录失败不能影响登录本身
    c.executionCtx.waitUntil(c.env.DB.batch(statements).catch((error) => console.error('save sign-in record error', error)));
};

// ---------- 登录 ----------

const isAllowedIp = (c: Context<HonoCustomType>) => {
    const allowed = getEnvStringList(c.env.ADMIN_API_IP_WHITELIST).map((ip) => String(ip).trim()).filter(Boolean);
    return allowed.length === 0 || allowed.includes(c.req.header('cf-connecting-ip')?.trim() ?? '');
};

const matchesAdminPassword = async (c: Context<HonoCustomType>, hashed: unknown) => {
    const hashes = await Promise.all(getAdminPasswords(c).map((password) => hashPassword(password)));
    return typeof hashed === 'string' && hashes.includes(hashed);
};

/** The user name and password in the request; both empty for APIs that only take a password. */
const readCredentials = async (c: Context<HonoCustomType>) => {
    if (c.req.method !== 'POST' || c.req.path !== SIGN_IN_PATH) return { address: '', password: undefined };
    const { email, password } = await c.req.json<{ email?: unknown; password?: unknown }>();
    return { address: String(email ?? '').trim().toLowerCase(), password };
};

/** Must be registered before the auth middlewares and all routes. */
export const signInGuard: MiddlewareHandler<HonoCustomType> = async (c, next) => {
    const checksBody = c.req.method === 'POST' && PASSWORD_PATHS.includes(c.req.path);
    const hasAdminHeader = !!c.req.header('x-admin-auth');
    if (!checksBody && !hasAdminHeader) return await next();

    const db = c.env.DB;
    const client = clientKey(c.req.header('cf-connecting-ip')?.trim() ?? '');
    const apiRole = hasAdminHeader || c.req.path === '/open_api/admin_login' ? 'console' : undefined;
    const rejectLocked = async (attempt: number | null) => {
        if (attempt && attempt <= MAX_FAILURES + MAX_BLOCKED_RECORDS) {
            const { address } = await readCredentials(c);
            saveRecord(c, { account: address, role: address ? findSystemRole(c, address) : apiRole, status: 429, attempt });
        }
        return c.text(LOCKED_MSG, 429);
    };

    await ensureTables(db);
    if (await isLocked(db, client)) return await rejectLocked(await countBlocked(db, client));

    if (hasAdminHeader && !checkIsAdmin(c)) {
        const attempt = await countFailure(db, client);
        if (attempt > MAX_FAILURES) return await rejectLocked(attempt);
        saveRecord(c, { account: '', role: 'console', status: 401, attempt });
    }
    if (!checksBody) return await next();

    const attempt = await countFailure(db, client);
    if (attempt > MAX_FAILURES) return await rejectLocked(attempt);

    if (c.req.path !== SIGN_IN_PATH) {
        await next();
        if (c.res.status === 401) saveRecord(c, { account: '', role: apiRole, status: 401, attempt });
        else await uncountFailure(db, client);
        return;
    }

    const { address, password } = await readCredentials(c);
    const role = findSystemRole(c, address);
    const allowed = isAllowedIp(c);
    if (role && allowed && await matchesAdminPassword(c, password)) {
        await clearFailures(db, client);
        saveRecord(c, { account: address, role, status: 200 });
        return c.json({ role, need_initialization: !await getSetting(c, CONSTANTS.DB_VERSION_KEY) });
    }

    // A wrong password for a system account takes the same path as an unknown mailbox.
    await next();
    const { status } = c.res;
    if (status === 200) {
        await uncountFailure(db, client);
        saveRecord(c, { account: address, status: 200 });
    } else if (role || status === 401 || status === 404) {
        saveRecord(c, { account: address, role, status: !role ? status : allowed ? 401 : 403, attempt });
        c.res = c.text(FAILED_MSG, 401);
    } else {
        await uncountFailure(db, client);
    }
};

/** Keeps the system account names from being handed out as mailboxes. */
export const rejectSystemNames: MiddlewareHandler<HonoCustomType> = async (c, next) => {
    const { name } = await c.req.json<{ name?: unknown }>();
    if (getSystemAccounts(c).includes(String(name ?? '').trim().toLowerCase())) {
        return c.text('这个前缀已被系统占用，请换一个', 400);
    }
    await next();
};

// ---------- 查看登录记录 ----------

const RESULT_FILTERS: Record<string, string> = {
    success: 'success = 1',
    failed: 'success = 0',
    wrong_password: 'status = 401',
    no_account: 'status = 404',
    locked: 'status = 429',
};
const KIND_FILTERS: Record<string, string> = {
    mailbox: `role IS NULL AND account <> ''`,
    system: `role IS NOT NULL AND account <> ''`,
    api: `account = ''`,
};
const SEARCH_COLUMNS = ['account', 'ip', 'city', 'region', 'network', 'user_agent'];

/** `days` limits both the list and the summary; anything but a whole number of days means no limit. */
const sinceCondition = (c: Context<HonoCustomType>) => {
    const days = Number(c.req.query('days'));
    return Number.isSafeInteger(days) && days > 0 && days <= KEEP_DAYS ? `created_at > datetime('now', '-${days} days')` : '1 = 1';
};

api.get('/admin/records', async (c) => {
    const limit = Number.parseInt(c.req.query('limit') ?? '50');
    const before = Number.parseInt(c.req.query('before') ?? '0');
    if (!(limit > 0 && limit <= 100) || !(before >= 0)) return c.text('invalid limit/before', 400);
    const { result = '', kind = '', account, ip, q } = c.req.query();
    const conds = [sinceCondition(c)];
    const params: (string | number)[] = [];
    const where = (cond: string, ...values: (string | number)[]) => { conds.push(cond); params.push(...values); };
    if (before) where('id < ?', before);
    if (Object.hasOwn(RESULT_FILTERS, result)) where(RESULT_FILTERS[result]);
    if (Object.hasOwn(KIND_FILTERS, kind)) where(KIND_FILTERS[kind]);
    if (account) where('account = ?', account);
    if (ip) where('ip = ?', ip);
    const search = q?.trim().toLowerCase().slice(0, 100);
    if (search) {
        // instr 把 % 和 _ 当普通字符，用户名里常有下划线
        where(`(${SEARCH_COLUMNS.map((column) => `instr(lower(${column}), ?) > 0`).join(' OR ')})`, ...SEARCH_COLUMNS.map(() => search));
    }
    await ensureTables(c.env.DB);
    // 多取一条判断是否还有更多，避免 count(*) 扫描全表
    const { results } = await c.env.DB.prepare(
        `SELECT * FROM login_logs WHERE ${conds.join(' AND ')} ORDER BY id DESC LIMIT ?`
    ).bind(...params, limit + 1).all();
    return c.json({ results: results.slice(0, limit), has_more: results.length > limit });
});

api.get('/admin/records/summary', async (c) => {
    const since = sinceCondition(c);
    await ensureTables(c.env.DB);
    const [totals, accounts, ips] = await c.env.DB.batch([
        c.env.DB.prepare(
            `SELECT coalesce(sum(success), 0) AS success, coalesce(sum(1 - success), 0) AS failed,
                count(DISTINCT CASE WHEN success = 0 THEN ip END) AS failed_ips
             FROM login_logs WHERE ${since}`),
        c.env.DB.prepare(
            `SELECT account AS value, count(*) AS count FROM login_logs
             WHERE ${since} AND success = 0 AND account <> '' GROUP BY account ORDER BY count DESC, max(id) DESC LIMIT 5`),
        c.env.DB.prepare(
            `SELECT ip AS value, count(*) AS count FROM login_logs
             WHERE ${since} AND success = 0 AND ip <> '' GROUP BY ip ORDER BY count DESC, max(id) DESC LIMIT 5`),
    ]);
    return c.json({ ...totals.results[0] as object, accounts: accounts.results, ips: ips.results });
});

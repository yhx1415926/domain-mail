// 单文件部署入口（本平台新增，不属于上游项目）
//
// 把前端 ui/dist 和平台默认配置一起打进 worker.js，在 Cloudflare 控制台上传这一个文件即可部署。
// 构建：node scripts/build-standalone.mjs
import worker from './worker';
// @ts-ignore 构建时生成
import { files } from './standalone_assets.generated';

type StaticFile = { type: string; body: string };
const assets = files as Record<string, StaticFile>;

/** 与 worker/wrangler.platform.toml.example 的 [vars] 保持一致；控制台里设置的同名变量优先。 */
const DEFAULT_VARS = {
    DEFAULT_LANG: 'zh',
    TITLE: '域名邮箱',
    PREFIX: '',
    ADDRESS_REGEX: '[^a-z0-9._-]',
    ENABLE_USER_CREATE_EMAIL: false,
    DISABLE_ANONYMOUS_USER_CREATE_EMAIL: true,
    DISABLE_USER_SYSTEM: true,
    ENABLE_ADDRESS_PASSWORD: true,
    ADDRESS_PASSWORD_LOGIN_ONLY: true,
    ENABLE_USER_DELETE_EMAIL: true,
    ENABLE_MAIL_READ_STATUS: true,
    ENABLE_AUTO_REPLY: false,
    ENABLE_RAW_MAIL_CHUNKS: true,
    DISABLE_SHOW_GITHUB_FOR_USER: true,
};

const embeddedAssets = {
    fetch: async (input: URL | RequestInfo) => {
        const { pathname } = new URL(input instanceof Request ? input.url : input.toString());
        const path = pathname === '/' ? '/index.html' : pathname;
        const file = Object.hasOwn(assets, path) ? assets[path] : undefined;
        if (!file) return new Response('Not Found', { status: 404 });
        return new Response(file.body, {
            headers: {
                'Content-Type': file.type,
                // 带哈希的文件名可以长期缓存，index.html 每次都要重新验证
                'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
            },
        });
    },
};

const withDefaults = (env: Bindings) =>
    ({ ...DEFAULT_VARS, ASSETS: embeddedAssets, ...env }) as unknown as Bindings;

export default {
    fetch: (request: Request, env: Bindings, ctx: ExecutionContext) => worker.fetch(request, withDefaults(env), ctx),
    email: (message: ForwardableEmailMessage, env: Bindings, ctx: ExecutionContext) =>
        worker.email(message, withDefaults(env), ctx),
    scheduled: (event: ScheduledEvent, env: Bindings, ctx: ExecutionContext) =>
        worker.scheduled(event, withDefaults(env), ctx),
};

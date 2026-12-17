// 生成手动部署用的单文件 release/worker.js（后端 + 前端 + 默认配置）。
// 用法：node scripts/build-standalone.mjs   （先在 ui/ 和 worker/ 里装好依赖）
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = fileURLToPath(new URL('..', import.meta.url));
const ui = join(root, 'ui');
const worker = join(root, 'worker');
const dist = join(ui, 'dist');
const generated = join(worker, 'src', 'standalone_assets.generated.ts');
const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.json': 'application/json',
};

const run = (cwd, script, args) => execFileSync(process.execPath, [join(cwd, script), ...args], {
    cwd, stdio: 'inherit', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
});

run(ui, 'node_modules/typescript/bin/tsc', ['--noEmit']);
run(ui, 'node_modules/vite/bin/vite.js', ['build']);

const files = {};
for (const entry of readdirSync(dist, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = join(entry.parentPath, entry.name);
    const type = TYPES[extname(entry.name)];
    if (!type) throw new Error(`不支持的静态文件类型：${full}`);
    files[`/${relative(dist, full).split(sep).join('/')}`] = { type, body: readFileSync(full, 'utf8') };
}

const out = mkdtempSync(join(tmpdir(), 'standalone-'));
try {
    writeFileSync(generated, `export const files = ${JSON.stringify(files)};\n`);
    run(worker, 'node_modules/wrangler/bin/wrangler.js',
        ['deploy', '--dry-run', '--minify', '--config', 'wrangler.standalone.toml', '--outdir', out]);
    mkdirSync(join(root, 'release'), { recursive: true });
    copyFileSync(join(out, 'standalone.js'), join(root, 'release', 'worker.js'));
} finally {
    rmSync(generated, { force: true });
    rmSync(out, { recursive: true, force: true });
}
const bytes = readFileSync(join(root, 'release', 'worker.js'));
console.log(`\n✅ release/worker.js  ${(bytes.length / 1024).toFixed(0)} KiB（gzip ${(gzipSync(bytes).length / 1024).toFixed(0)} KiB）`);

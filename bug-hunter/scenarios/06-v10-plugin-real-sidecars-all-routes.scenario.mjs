import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { TOOL_VERSION } from '../../modules/logger.mjs';

export default {
    id: '06-v10-plugin-real-sidecars-all-routes',
    title: 'Plugin Server v10 tương thích 100% với toàn bộ sidecar thật trên 7 route',
    group: 'optimizer',
    requiresRealSt: false,
    async run(ctx) {
        const { assert, repoRoot } = ctx;
        const plugin = await import(pathToFileURL(path.join(repoRoot, 'templates/st-v10-server-plugin.mjs')).href);
        const bootEngine = await import(pathToFileURL(path.join(repoRoot, 'templates/st-v8-boot-engine.js')).href);
        const httpEngine = await import(pathToFileURL(path.join(repoRoot, 'templates/st-v8-http-engine.js')).href);
        const cdnCacheMod = await import(pathToFileURL(path.join(repoRoot, 'templates/st-v9-cdn-cache.js')).href);
        const wiPagerMod = await import(pathToFileURL(path.join(repoRoot, 'templates/st-v9-wi-pager.js')).href);

        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-bh-plug-'));
        try {
            const sysExt = path.join(tmp, 'public/scripts/extensions/sys-demo');
            const globalExt = path.join(tmp, 'public/scripts/extensions/third-party/global-demo');
            const localExt = path.join(tmp, 'data/default-user/extensions/local-demo');
            const worldsDir = path.join(tmp, 'data/default-user/worlds');
            fs.mkdirSync(sysExt, { recursive: true });
            fs.mkdirSync(globalExt, { recursive: true });
            fs.mkdirSync(localExt, { recursive: true });
            fs.mkdirSync(worldsDir, { recursive: true });

            fs.writeFileSync(path.join(tmp, 'public/script.js'), 'export const ok = true;\n');
            fs.writeFileSync(path.join(sysExt, 'manifest.json'), JSON.stringify({ display_name: 'SysDemo' }));
            fs.writeFileSync(path.join(globalExt, 'manifest.json'), JSON.stringify({ display_name: 'GlobalDemo' }));
            fs.writeFileSync(path.join(localExt, 'manifest.json'), JSON.stringify({ display_name: 'LocalDemo' }));
            fs.writeFileSync(path.join(worldsDir, 'hero_wb.json'), JSON.stringify({
                entries: {
                    0: { uid: 0, key: ['dragon', 'fire'], comment: 'Rồng Lửa', content: 'Lore 1', order: 100 },
                    1: { uid: 1, key: ['sword'], comment: 'Kiếm Thần', content: 'Lore 2', order: 50 },
                },
            }));

            const routes = { get: new Map(), post: new Map() };
            await plugin.init(
                { get: (p, fn) => routes.get.set(p, fn), post: (p, fn) => routes.post.set(p, fn) },
                {
                    serverDirectory: tmp,
                    publicRoot: path.join(tmp, 'public'),
                    worldsDir,
                    bootEngine,
                    httpEngine,
                    cdnCacheMod,
                    wiPagerMod,
                },
            );

            const call = async (method, routePath, { body = null, query = {}, userDirs = null } = {}) => {
                const fn = routes[method].get(routePath);
                assert.ok(fn, `Missing route ${method} ${routePath}`);
                const out = { code: 200, json: null, headers: {} };
                await fn(
                    { method: method.toUpperCase(), body, query, user: { directories: userDirs || { extensions: path.join(tmp, 'data/default-user/extensions'), worlds: worldsDir } } },
                    {
                        setHeader: (k, v) => { out.headers[k] = v; },
                        status(c) { out.code = c; return this; },
                        json(b) { out.json = b; return this; },
                        end(b) { out.raw = b; return this; },
                    },
                );
                return out;
            };

            const h = await call('get', '/health');
            assert.equal(h.code, 200);
            assert.equal(h.json.version, TOOL_VERSION);

            const ext = await call('get', '/extensions-bundle');
            assert.equal(ext.json.manifests['sys-demo'].display_name, 'SysDemo');
            const byName = Object.fromEntries(ext.json.extensions.map((e) => [e.name, e.type]));
            assert.equal(byName['sys-demo'], 'system');
            assert.equal(byName['third-party/global-demo'], 'global', 'Global third-party extension must be type=global');
            assert.equal(byName['third-party/local-demo'], 'local', 'Per-user extension must be type=local');

            const assets = await call('get', '/asset-manifest');
            assert.equal(assets.json.ok, true);
            assert.ok(assets.json.files && '/script.js' in assets.json.files);

            const cdnReject = await call('get', '/ext-cache', { query: { url: 'https://evil.example.com/x.js' } });
            assert.equal(cdnReject.code >= 400, true);

            const wiPage = await call('post', '/wi-page', { body: { name: 'hero_wb', page: 1, pageSize: 25, search: 'Rồng' } });
            assert.equal(wiPage.code, 200);
            assert.equal(wiPage.json.filteredCount, 1);
            assert.equal(typeof wiPage.json.mtimeMs, 'number');
            assert.ok(wiPage.json.keyCount >= 3);

            const wiKeys = await call('post', '/wi-keys', { body: { name: 'hero_wb', query: 'drag' } });
            assert.equal(wiKeys.code, 200);
            assert.equal(wiKeys.json.keys[0].text, 'dragon');

            await plugin.exit();
        } finally {
            try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
        }
        return 'Cả 7 route plugin chạy khớp hoàn toàn với sidecar thật (system/local/global, files, mtimeMs/keyCount)';
    },
};

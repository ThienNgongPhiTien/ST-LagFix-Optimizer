import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export default {
    id: '03-telemetry-null-idempotence',
    title: 'Telemetry giữ nguyên null cho chỉ số trống (không biến Number(null) thành 0 FPS)',
    group: 'optimizer',
    requiresRealSt: false,
    async run(ctx) {
        const { assert, repoRoot } = ctx;
        const plugin = await import(
            pathToFileURL(path.join(repoRoot, 'templates/st-v10-server-plugin.mjs')).href
        );
        const store = await import(
            pathToFileURL(path.join(repoRoot, 'modules/telemetry-store.mjs')).href
        );

        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-bh-tel-'));
        try {
            fs.mkdirSync(path.join(tmpDir, 'data/_cache'), { recursive: true });
            const telemetryPath = path.join(tmpDir, 'data/_cache/st-v10-telemetry.json');

            const routes = { get: new Map(), post: new Map() };
            await plugin.init({
                get: (p, fn) => routes.get.set(p, fn),
                post: (p, fn) => routes.post.set(p, fn),
            }, {
                serverDirectory: tmpDir,
                publicRoot: path.join(tmpDir, 'public'),
                telemetryPath,
                bootEngine: {},
                httpEngine: {},
                cdnCacheMod: {},
                wiPagerMod: {},
            });

            const postFn = routes.post.get('/telemetry');
            const respObj = { code: 200, body: null };
            await postFn({
                method: 'POST',
                body: {
                    bootMs: 420,
                    avgFps: null,
                    p95FrameMs: '',
                    jsHeapMB: false,
                    maxLongTaskMs: undefined,
                    domNodes: 15000,
                    toolVersion: '10.0.1',
                },
            }, {
                status(c) { respObj.code = c; return this; },
                json(b) { respObj.body = b; return this; },
            });

            assert.equal(respObj.code, 200);
            assert.equal(respObj.body.latest.avgFps, null, 'Plugin must keep null avgFps');
            assert.equal(respObj.body.latest.p95FrameMs, null, 'Plugin must keep "" p95FrameMs as null');
            assert.equal(respObj.body.latest.jsHeapMB, null, 'Plugin must keep false jsHeapMB as null');

            const s1 = store.readTelemetrySummary(tmpDir);
            const s2 = store.readTelemetrySummary(tmpDir);
            assert.equal(s1.latest.avgFps, null, 'readTelemetrySummary must keep null avgFps');
            assert.equal(s1.latest.p95FrameMs, null, 'readTelemetrySummary must keep null p95FrameMs');
            assert.deepEqual(s1.latest, s2.latest, 'sanitize/read must be strictly idempotent');
            await plugin.exit();
        } finally {
            try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
        }
        return 'null / "" / false được giữ nguyên null 100% qua cả plugin lẫn telemetry-store';
    },
};

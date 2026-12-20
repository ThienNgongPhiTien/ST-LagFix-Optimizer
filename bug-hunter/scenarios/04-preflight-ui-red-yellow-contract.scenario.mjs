import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function makeDomStub() {
    const els = new Map();
    const makeEl = (id) => ({
        id,
        className: 'hidden',
        style: {},
        innerHTML: '',
        textContent: '',
        disabled: false,
        classList: {
            add(c) { if (!this._set.has(c)) this._set.add(c); },
            remove(c) { this._set.delete(c); },
            contains(c) { return this._set.has(c); },
            _set: new Set(['hidden']),
        },
    });
    for (const id of ['preflightResultBox', 'saveSafetyResultBox', 'telemetryCard', 'telemetryMetricsGrid', 'telemetryStatusNote']) {
        els.set(id, makeEl(id));
    }
    return { els, $: (id) => els.get(id) || null };
}

export default {
    id: '04-preflight-ui-red-yellow-contract',
    title: 'Giao diện Preflight hiển thị đầy đủ chi tiết khi Vàng/Đỏ (không nuốt bởi HTTP 400)',
    group: 'optimizer',
    requiresRealSt: false,
    async run(ctx) {
        const { assert, repoRoot } = ctx;
        const { createOptimizerServer } = await import(
            pathToFileURL(path.join(repoRoot, 'modules/optimizer-controller.mjs')).href
        );
        const { runDryRunPreflight } = await import(
            pathToFileURL(path.join(repoRoot, 'modules/preflight-engine.mjs')).href
        );
        const { renderPreflightResult } = await import(
            pathToFileURL(path.join(repoRoot, 'public/js/v10-panels.mjs')).href
        );

        const tmpSt = fs.mkdtempSync(path.join(os.tmpdir(), 'st-bh-preui-'));
        try {
            fs.writeFileSync(path.join(tmpSt, 'server.js'), '// st\n');
            fs.mkdirSync(path.join(tmpSt, 'src/endpoints'), { recursive: true });
            fs.mkdirSync(path.join(tmpSt, 'public/scripts'), { recursive: true });
            fs.writeFileSync(path.join(tmpSt, 'config.yaml'), 'port: 8000\n');
            fs.writeFileSync(path.join(tmpSt, 'data/default-user/settings.json'), '{}', { flag: 'w' });
        } catch {}

        fs.mkdirSync(path.join(tmpSt, 'data/default-user'), { recursive: true });
        fs.writeFileSync(path.join(tmpSt, 'data/default-user/settings.json'), '{}', 'utf8');
        fs.writeFileSync(path.join(tmpSt, 'public/scripts/world-info.js'), '// broken wi\n', 'utf8');
        fs.writeFileSync(path.join(tmpSt, 'src/endpoints/worldinfo.js'), '// broken wi server\n', 'utf8');

        const srv = createOptimizerServer({
            getSystemInfo: async () => ({ platform: process.platform, isAndroid: false, ram: { totalGB: 16 } }),
            runDryRunPreflight,
        });

        await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
        const { port } = srv.address();
        try {
            // Test Yellow path via real HTTP controller -> api-client style check -> renderPreflightResult
            const yRes = await fetch(`http://127.0.0.1:${port}/api/preflight`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ stPath: tmpSt, userHandle: 'default-user', selectedIds: ['patch_worldinfo_perf'] }),
            });
            assert.equal(yRes.status, 200, 'Yellow preflight must return HTTP 200');
            const yJson = await yRes.json();
            assert.equal(yJson.status, 'yellow');

            const dom = makeDomStub();
            renderPreflightResult({ $: dom.$, state: {} }, yJson);
            const yHtml = dom.$('preflightResultBox').innerHTML;
            assert.equal(yHtml.includes('Lỗi/lệch bản: <b>0</b>'), false, 'Yellow preflight UI must NOT render issueCount 0');
            assert.ok(yHtml.includes('world-info.js'), 'Yellow preflight UI must display incompatible filename');

            // Test Red path (completed failed preflight must return HTTP 200 so UI shows items instead of "Lỗi HTTP 400")
            const srvRed = createOptimizerServer({
                getSystemInfo: async () => ({ platform: process.platform, isAndroid: false, ram: { totalGB: 16 } }),
                runDryRunPreflight: async () => ({
                    ok: false,
                    status: 'red',
                    durationMs: 12,
                    zeroDiskWrites: true,
                    summary: { total: 1, ready: 0, alreadyApplied: 0, skipped: 0, incompatible: 0, failed: 1 },
                    items: [{ title: 'Patch Test Error', status: 'failed', message: 'Syntax broken at line 10' }],
                    incompatibleFiles: [],
                }),
            });
            await new Promise((resolve) => srvRed.listen(0, '127.0.0.1', resolve));
            const redPort = srvRed.address().port;
            try {
                const rRes = await fetch(`http://127.0.0.1:${redPort}/api/preflight`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ stPath: tmpSt, selectedIds: ['patch_chats_buffer'] }),
                });
                assert.equal(rRes.status, 200, 'Completed red preflight report must return HTTP 200');
                const rJson = await rRes.json();
                renderPreflightResult({ $: dom.$, state: {} }, rJson);
                const rHtml = dom.$('preflightResultBox').innerHTML;
                assert.ok(rHtml.includes('Patch Test Error') && rHtml.includes('Syntax broken at line 10'));
            } finally {
                await new Promise((resolve) => srvRed.close(resolve));
            }
        } finally {
            await new Promise((resolve) => srv.close(resolve));
            try { fs.rmSync(tmpSt, { recursive: true, force: true }); } catch {}
        }
        return 'Preflight controller trả HTTP 200 và UI hiển thị đủ file lệch Vàng lẫn chi tiết lỗi Đỏ';
    },
};

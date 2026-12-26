import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { ROOT_DIR, PKG_VERSION, withMockStSandbox, withTempDir } from './helpers/mock-st-sandbox.mjs';

// ---------------------------------------------------------------------------
// Property 77 (v10.0.0 Pillar #3): Structural JS Lexer & Anchor Matching
// ---------------------------------------------------------------------------
test('P77 [v10.0.0 Structural JS Patcher]: finds functions & token sequences despite comments, templates, regex & reformatting; idempotent injection', async () => {
    const {
        tokenizeJs,
        findFunctionBlock,
        findStatementAnchor,
        injectAtFunctionStart,
        injectBeforeFunctionEnd,
        replaceTokenSequence,
    } = await import('../modules/structural-patcher.mjs');

    const trickySrc = [
        '// comment with fake function saveChat() { return "}"; }',
        'export async function showWorldEditor(name) {',
        '    const rx = /\\{foo\\}[a-z]+\\/bar/gi;',
        '    const msg = `hello ${(() => ({ brace: "} ` nested" }))()} world`;',
        '    /* multi-line comment with } brace */',
        '    if (!name) {',
        '        await hideWorldEditor();',
        '        return;',
        '    }',
        '    const wiData = await loadWorldInfo(name);',
        '    await displayWorldEntries(name, wiData);',
        '}',
        'const helperArrow = async (x) => {',
        '    return x * 2;',
        '};',
    ].join('\n');

    const tokens = tokenizeJs(trickySrc);
    assert.ok(tokens.length > 10);

    const fnShow = findFunctionBlock(trickySrc, 'showWorldEditor');
    assert.ok(fnShow, 'Must locate showWorldEditor despite nested braces in comments, templates, and regex');
    assert.equal(fnShow.isExported, true);
    assert.equal(fnShow.isAsync, true);
    assert.ok(fnShow.bodyText.includes('await displayWorldEntries(name, wiData);'));

    const fnArrow = findFunctionBlock(trickySrc, 'helperArrow');
    assert.ok(fnArrow);
    assert.equal(fnArrow.isAsync, true);
    assert.ok(fnArrow.bodyText.includes('return x * 2;'));

    // Token sequence search ignores whitespace and comments in pattern vs source
    const anchor = findStatementAnchor(trickySrc, 'const wiData = /* comment */ await loadWorldInfo(name);');
    assert.ok(anchor);
    assert.equal(anchor.text, 'const wiData = await loadWorldInfo(name);');

    // Idempotent injections
    const inj1 = injectAtFunctionStart(trickySrc, 'showWorldEditor', '/* _ST_START_ */', '    const started = true;');
    assert.equal(inj1.ok, true);
    assert.equal(inj1.alreadyApplied, false);
    const inj2 = injectAtFunctionStart(inj1.content, 'showWorldEditor', '/* _ST_START_ */', '    const started = true;');
    assert.equal(inj2.ok, true);
    assert.equal(inj2.alreadyApplied, true);
    assert.equal(inj2.content, inj1.content);

    const end1 = injectBeforeFunctionEnd(inj2.content, 'helperArrow', '/* _ST_END_ */', '    console.log("done");');
    assert.equal(end1.ok, true);
    assert.equal(end1.alreadyApplied, false);
    assert.ok(end1.content.includes('/* _ST_END_ */'));

    const rep1 = replaceTokenSequence(end1.content, 'if (!is_send_press) { setCharacterId(undefined); }', null, 'noop');
    assert.equal(rep1.ok, false);
    const rep2 = replaceTokenSequence(end1.content, 'await   hideWorldEditor(  );', '_HIDDEN_SWAPPED_', 'await hideWorldEditor({ _HIDDEN_SWAPPED_: true });');
    assert.equal(rep2.ok, true);
    assert.ok(rep2.content.includes('_HIDDEN_SWAPPED_'));
});

// ---------------------------------------------------------------------------
// Property 78 (v10.0.0 Pillar #1): Unified Patch Registry & Topological Ordering
// ---------------------------------------------------------------------------
test('P78 [v10.0.0 Patch Registry]: resolves topological dependencies cleanly and maps target files', async () => {
    const {
        PATCH_REGISTRY,
        getPatchDescriptor,
        resolvePatchOrder,
        collectTargetFiles,
    } = await import('../modules/patch-registry.mjs');

    assert.ok(PATCH_REGISTRY.length >= 25);
    assert.ok(getPatchDescriptor('patch_v10_server_plugin'));
    assert.equal(getPatchDescriptor('opt_prune_backups')?.safetyTier, 'locked_safe');

    // Reverse dependency input order -> resolvePatchOrder must enforce dependencies first
    const ordered = resolvePatchOrder([
        'patch_v10_server_plugin',
        'patch_v9_wave3_final',
        'patch_v9_wave2_boot_dom',
        'patch_v9_wave1_foundation',
        'opt_mobile_boost_ext',
        'patch_v8_wave4_final',
        'patch_v8_wave3_boot_ui',
        'patch_v8_wave2_storage',
        'patch_chats_buffer',
        'patch_worldinfo_perf',
        'patch_ram_caches',
        'patch_server_misc',
        'patch_frontend_render_perf',
    ]);
    assert.ok(ordered.indexOf('patch_chats_buffer') < ordered.indexOf('patch_v8_wave2_storage'));
    assert.ok(ordered.indexOf('patch_v8_wave4_final') < ordered.indexOf('patch_v9_wave1_foundation'));
    assert.ok(ordered.indexOf('opt_mobile_boost_ext') < ordered.indexOf('patch_v9_wave1_foundation'));
    assert.ok(ordered.indexOf('patch_v9_wave3_final') < ordered.indexOf('patch_v10_server_plugin'));

    const targets = collectTargetFiles(['opt_render_depth', 'patch_v10_server_plugin'], 'alice');
    assert.equal(targets.includes('data/alice/settings.json'), true);
    assert.equal(targets.includes('plugins/st-lagfix-server/index.mjs'), true);
    assert.equal(targets.some(t => t.includes('*') || t.includes('<user>')), false);
});

// ---------------------------------------------------------------------------
// Property 79 (v10.0.0 Pillar #1): Dry-Run Preflight Engine Zero-Disk-Writes Invariant
// ---------------------------------------------------------------------------
test('P79 [v10.0.0 Dry-Run Preflight]: validates ready vs incompatible in temp sandbox with zero writes to real ST directory', async () => {
    const { runDryRunPreflight } = await import('../modules/preflight-engine.mjs');

    await withMockStSandbox({ prefix: 'st-p79-preflight-' }, async (sb) => {
        sb.write('server.js', "import './src/server-main.js';\n");
        sb.write('src/server-main.js', "const app = {};\n");
        sb.write('config.yaml', "port: 8000\nperformance:\n  memoryCacheCapacity: 512mb\n");
        sb.write('data/default-user/settings.json', JSON.stringify({ power_user: {}, extension_settings: {} }));

        const snapFiles = () => ({
            cfg: fs.readFileSync(path.join(sb.root, 'config.yaml'), 'utf8'),
            srv: fs.readFileSync(path.join(sb.root, 'server.js'), 'utf8'),
        });
        const before = snapFiles();

        // Valid v10 plugin + incompatible stub test
        sb.write('public/scripts/world-info.js', '// intentionally unrecognized non-stock stub');
        sb.write('src/endpoints/worldinfo.js', '// unrecognized stub');

        const resGreen = await runDryRunPreflight(sb.root, 'default-user', ['patch_v10_server_plugin', 'config_cache_backups'], {
            isAndroid: false,
            platform: 'win32',
        });
        assert.equal(resGreen.zeroDiskWrites, true);
        assert.equal(resGreen.ok, true);
        assert.equal(resGreen.status, 'green');
        assert.equal(resGreen.summary.ready >= 1, true);
        // Original folder untouched — plugins/st-lagfix-server must NOT exist on disk
        assert.equal(fs.existsSync(path.join(sb.root, 'plugins/st-lagfix-server/index.mjs')), false);
        assert.deepEqual(snapFiles(), before);

        const resWarn = await runDryRunPreflight(sb.root, 'default-user', ['patch_worldinfo_perf'], {
            isAndroid: false,
            platform: 'win32',
        });
        assert.equal(resWarn.zeroDiskWrites, true);
        assert.equal(resWarn.status, 'yellow');
        assert.ok(resWarn.incompatibleFiles.length >= 1);
        assert.deepEqual(snapFiles(), before);
    });
});

// ---------------------------------------------------------------------------
// Property 80 (v10.0.0 Pillars #2 & #5): Server Plugin Routes & Telemetry Store
// ---------------------------------------------------------------------------
test('P80 [v10.0.0 Server Plugin & Telemetry]: serves health/manifests/telemetry, strips PII & computes Before/After deltas', async () => {
    const plugin = await import('../templates/st-v10-server-plugin.mjs');
    const telemetryStore = await import('../modules/telemetry-store.mjs');

    await withMockStSandbox({ prefix: 'st-p80-plugin-' }, async (sb) => {
        sb.write('public/scripts/extensions/third-party/DemoExt/manifest.json', JSON.stringify({ display_name: 'DemoExt', loading_order: 5 }));

        const routes = { get: new Map(), post: new Map() };
        const fakeRouter = {
            get: (p, fn) => routes.get.set(p, fn),
            post: (p, fn) => routes.post.set(p, fn),
        };
        const okInit = await plugin.init(fakeRouter, {
            serverDirectory: sb.root,
            publicRoot: path.join(sb.root, 'public'),
            telemetryPath: path.join(sb.root, 'data/_cache/st-v10-telemetry.json'),
        });
        assert.equal(okInit, true);

        const invokeRoute = async (method, routePath, body = null) => {
            const fn = routes[method].get(routePath);
            assert.ok(fn, `Missing route ${method} ${routePath}`);
            const out = { code: 200, jsonBody: null, rawBody: null, headers: {} };
            const req = { method: method.toUpperCase(), body, query: {} };
            const res = {
                setHeader: (k, v) => { out.headers[k] = v; },
                status(c) { out.code = c; return this; },
                json(b) { out.jsonBody = b; return this; },
                end(b) { out.rawBody = b; return this; },
            };
            await fn(req, res);
            return out;
        };

        const health = await invokeRoute('get', '/health');
        assert.equal(health.code, 200);
        assert.equal(health.jsonBody.ok, true);
        assert.equal(health.jsonBody.version, PKG_VERSION);

        const bundle = await invokeRoute('get', '/extensions-bundle');
        assert.equal(bundle.jsonBody.ok, true);
        assert.ok(bundle.jsonBody.manifests['third-party/DemoExt']);

        // Post noisy telemetry containing attempted chat text / user PII -> must strip PII
        const t1 = await invokeRoute('post', '/telemetry', {
            bootMs: 4000,
            avgFps: 30,
            maxLongTaskMs: 400,
            domNodes: 40000,
            jsHeapMB: 500,
            secretChatMessage: 'DO NOT STORE MY CHAT CONTENT',
            userEmail: 'private@example.com',
            toolVersion: '10.0.1',
        });
        assert.equal(t1.jsonBody.ok, true);
        assert.equal('secretChatMessage' in t1.jsonBody.latest, false);
        assert.equal('userEmail' in t1.jsonBody.latest, false);

        const t2 = await invokeRoute('post', '/telemetry', {
            bootMs: 1000,
            avgFps: 120,
            maxLongTaskMs: 40,
            domNodes: 10000,
            jsHeapMB: 250,
            toolVersion: '10.0.1',
        });
        assert.equal(t2.jsonBody.count, 2);

        const summary = telemetryStore.readTelemetrySummary(sb.root);
        assert.equal(summary.count, 2);
        assert.equal(summary.baseline.bootMs, 4000);
        assert.equal(summary.latest.avgFps, 120);
        assert.equal(summary.deltas.bootMsPct, -75);
        assert.equal(summary.deltas.avgFpsPct, 300);

        const pinned = telemetryStore.markTelemetryBaseline(sb.root, 'latest');
        assert.equal(pinned.baseline.avgFps, 120);
        const cleared = telemetryStore.markTelemetryBaseline(sb.root, 'clear');
        assert.equal(cleared.count, 0);

        await plugin.exit();
    });
});

// ---------------------------------------------------------------------------
// Property 81 (v10.0.0 Pillar #4): Save-Safety Auditor (Pass & Failure Detection)
// ---------------------------------------------------------------------------
test('P81 [v10.0.0 Save-Safety Auditor]: passes 8/8 on hardened ST workspace & detects stripped shields cleanly', async () => {
    const { runSaveSafetyAudit } = await import('../modules/save-safety-auditor.mjs');

    await withMockStSandbox({ prefix: 'st-p81-audit-' }, async (sb) => {
        sb.write('server.js', '// st\n');
        sb.write('config.yaml', "backups:\n  common:\n    numberOfBackups: 50\n  chat:\n    maxTotalBackups: -1\n");
        sb.write('data/default-user/backups/chat_hero.jsonl', '{"mes":"ok"}');
        sb.write('data/default-user/backups/_safety_protected/safety_chat_hero.jsonl', '{"mes":"safe"}');

        const safeChats = [
            'const _stSaveSafetyShieldV908 = true;',
            'const _stSaveSafetyShieldV909 = true;',
            'function _stReadIoStrictV909() {}',
            'function _stWriteChatAtomic() {}',
            'function _stCompactChatArrayInPlace() {}',
            'async function trySaveChat() {',
            '    _stGuardDestructiveChatSave({',
            '    });',
            '}',
        ].join('\n');
        const safeScript = [
            '// _stChatLoadSaveGuardV7 _stSaveSafetyShieldV908 _stSaveSafetyShieldV909',
            'export async function saveChat() { return true; }',
        ].join('\n');
        sb.write('src/endpoints/chats.js', safeChats);
        sb.write('public/script.js', safeScript);
        sb.write('public/scripts/st-v8-chat-io.js', 'const active = globalThis.__ST_V8_ENABLE_DELTA_SAVE__ === true;');
        sb.write(
            'public/scripts/extensions/third-party/ST-SpeedBoost/runtime-guards.js',
            fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/runtime-guards.js'), 'utf8'),
        );

        const passRes = await runSaveSafetyAudit(sb.root, 'default-user');
        assert.equal(passRes.ok, true);
        assert.equal(passRes.status, 'pass');
        assert.equal(passRes.passedCount, 8);
        assert.equal(passRes.totalCount, 8);

        // Remove server guard -> auditor must catch and report fail cleanly
        sb.write('src/endpoints/chats.js', 'export function saveChat() {}\n');
        const failRes = await runSaveSafetyAudit(sb.root, 'default-user');
        assert.equal(failRes.ok, false);
        assert.equal(failRes.status, 'fail');
        assert.equal(failRes.checks.find(c => c.id === 'server_save_shields')?.status, 'fail');
    });
});

// ---------------------------------------------------------------------------
// Property 82 (v10.0.0 Pillar #2 & #4): Slim patcher.mjs + v10 Plugin Install & Scan
// ---------------------------------------------------------------------------
test('P82 [v10.0.0 Modular Patcher & v10 Plugin Install]: patcher.mjs is <600 lines and patch_v10_server_plugin preserves backup caps', async () => {
    const patcherSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules/patcher.mjs'), 'utf8');
    const lineCount = patcherSrc.split(/\r?\n/).length;
    assert.equal(lineCount < 600, true, `Expected slim patcher.mjs (<600L), got ${lineCount}L`);

    const { applyOptimizations } = await import('../modules/patcher.mjs');
    const { scanSillyTavern } = await import('../modules/scanner.mjs');
    const { getSystemInfo } = await import('../modules/system-info.mjs');

    await withMockStSandbox({ prefix: 'st-p82-plugin-inst-' }, async (sb) => {
        sb.write('server.js', "import './src/server-main.js';\n");
        sb.write('src/server-main.js', 'const app = {};\n');
        sb.write('config.yaml', [
            'port: 8000',
            'enableServerPlugins: false',
            'backups:',
            '  common:',
            '    numberOfBackups: 99',
            '  chat:',
            '    maxTotalBackups: 500',
            '',
        ].join('\n'));
        sb.write('data/default-user/settings.json', '{}');

        const sys = await getSystemInfo();
        const pre = await scanSillyTavern(sb.root, sys, 'default-user');
        assert.equal(pre.checks.find(c => c.id === 'patch_v10_server_plugin')?.status, 'needs_patch');

        const app = await applyOptimizations(sb.root, 'default-user', ['patch_v10_server_plugin'], { isAndroid: false, platform: 'win32' });
        assert.equal(app.ok, true);
        assert.equal(app.results.find(r => r.id === 'patch_v10_server_plugin')?.status, 'applied');
        assert.equal(fs.existsSync(path.join(sb.root, 'plugins/st-lagfix-server/index.mjs')), true);
        assert.equal(fs.existsSync(path.join(sb.root, 'src/st-v10-preload.mjs')), false);

        const cfgAfter = fs.readFileSync(path.join(sb.root, 'config.yaml'), 'utf8');
        assert.match(cfgAfter, /^enableServerPlugins:\s*true/m);
        assert.ok(cfgAfter.includes('numberOfBackups: 99'));
        assert.ok(cfgAfter.includes('maxTotalBackups: 500'));

        const post = await scanSillyTavern(sb.root, sys, 'default-user');
        assert.equal(post.checks.find(c => c.id === 'patch_v10_server_plugin')?.status, 'already_applied');
    });
});

// ---------------------------------------------------------------------------
// Property 83 (v10.0.0 Pillar #1/#4/#5): OptimizerController v10 HTTP Routes
// ---------------------------------------------------------------------------
test('P83 [v10.0.0 OptimizerController Routes]: serves /api/preflight, /api/save-safety-audit & /api/telemetry/*', async () => {
    const { createOptimizerServer } = await import('../modules/optimizer-controller.mjs');

    await withTempDir('st-p83-ctrl-', async (tmpDir) => {
        const srv = createOptimizerServer({
            getSystemInfo: async () => ({ platform: 'win32', isAndroid: false, ram: { totalGB: 16 } }),
            runDryRunPreflight: async (stPath) => ({ ok: true, status: 'green', zeroDiskWrites: true, stPath, summary: { ready: 2 } }),
            runSaveSafetyAudit: async (stPath) => ({ ok: true, status: 'pass', passedCount: 8, totalCount: 8, stPath, checks: [] }),
            readTelemetrySummary: (stPath) => ({ ok: true, count: 1, stPath, baseline: { avgFps: 60 }, latest: { avgFps: 120 }, deltas: { avgFpsPct: 100 } }),
            markTelemetryBaseline: (stPath, mode) => ({ ok: true, stPath, mode, count: mode === 'clear' ? 0 : 1 }),
        });

        await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
        const { port } = srv.address();
        const postJson = async (pathname, body) => {
            const res = await fetch(`http://127.0.0.1:${port}${pathname}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            });
            return { status: res.status, json: await res.json() };
        };

        try {
            const bad = await postJson('/api/preflight', {});
            assert.equal(bad.status, 400);

            const pre = await postJson('/api/preflight', { stPath: tmpDir, selectedIds: ['config_cache_backups'] });
            assert.equal(pre.status, 200);
            assert.equal(pre.json.status, 'green');
            assert.equal(pre.json.zeroDiskWrites, true);

            const audit = await postJson('/api/save-safety-audit', { stPath: tmpDir });
            assert.equal(audit.status, 200);
            assert.equal(audit.json.passedCount, 8);

            const tel = await postJson('/api/telemetry/summary', { stPath: tmpDir });
            assert.equal(tel.status, 200);
            assert.equal(tel.json.deltas.avgFpsPct, 100);

            const mark = await postJson('/api/telemetry/mark-baseline', { stPath: tmpDir, mode: 'clear' });
            assert.equal(mark.status, 200);
            assert.equal(mark.json.mode, 'clear');
        } finally {
            await new Promise((resolve) => srv.close(resolve));
        }
    });
});

// ---------------------------------------------------------------------------
// Property 84 (v10.1.0 Bug Hunter Web UI & Offline HTML Report)
// ---------------------------------------------------------------------------
test('P84 [v10.1.0 Bug Hunter Web Server & Report]: serves dark Web UI, runs injected scenarios & generates offline HTML report', async () => {
    const { createBugHunterWebServer } = await import('../bug-hunter/web-server.mjs');
    const { buildBugHuntHtmlReport } = await import('../bug-hunter/report-html.mjs');

    const fakeReport = {
        ok: true,
        stPath: '/demo/st',
        offline: false,
        timestamp: Date.now(),
        durationMs: 123,
        total: 1,
        passed: 1,
        failed: 0,
        skipped: 0,
        results: [{ id: 'demo-check', group: 'crud', title: 'Nhập/Xóa Card', status: 'pass', durationMs: 42, message: 'OK <safe>' }],
    };

    const htmlStandalone = buildBugHuntHtmlReport(fakeReport);
    assert.ok(htmlStandalone.includes('Nhập/Xóa Card') && htmlStandalone.includes('OK &lt;safe&gt;'));

    const srv = createBugHunterWebServer({
        detectRealStPath: () => '/demo/st',
        findBrowserExecutable: () => '/usr/bin/chrome',
        listBugHuntScenarios: async () => [{ id: 'demo-check', file: '01.scenario.mjs', group: 'crud', title: 'Nhập/Xóa Card' }],
        runBugHunt: async ({ onEvent }) => {
            onEvent?.({ type: 'start', index: 0, total: 1, scenario: { id: 'demo-check', title: 'Nhập/Xóa Card', group: 'crud' } });
            onEvent?.({ type: 'result', index: 0, total: 1, result: fakeReport.results[0] });
            onEvent?.({ type: 'done', report: fakeReport });
            return fakeReport;
        },
    });

    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const { port } = srv.address();
    try {
        const home = await fetch(`http://127.0.0.1:${port}/`);
        assert.equal(home.status, 200);
        const homeHtml = await home.text();
        assert.ok(homeHtml.includes('ST-LagFix Bug Hunter'));

        const info = await (await fetch(`http://127.0.0.1:${port}/api/info`)).json();
        assert.equal(info.ok, true);
        assert.equal(info.version, PKG_VERSION);
        assert.equal(info.scenarios.length, 1);

        const runRes = await (await fetch(`http://127.0.0.1:${port}/api/run`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: '/demo/st' }),
        })).json();
        assert.equal(runRes.ok, true);

        await new Promise((r) => setTimeout(r, 40));
        const statusJson = await (await fetch(`http://127.0.0.1:${port}/api/status`)).json();
        assert.equal(statusJson.running, false);
        assert.equal(statusJson.lastReport?.passed, 1);

        const repRes = await fetch(`http://127.0.0.1:${port}/api/report.html`);
        assert.equal(repRes.status, 200);
        const repHtml = await repRes.text();
        assert.ok(repHtml.includes('Nhập/Xóa Card') && repHtml.includes('1/1 đạt'));
    } finally {
        await new Promise((resolve) => srv.close(resolve));
    }
});

// ---------------------------------------------------------------------------
// Property 86 (v10.2.0 Bug Hunter Card Catalog, PNG Parser & 6-Category Selection)
// ---------------------------------------------------------------------------
test('P86 [v10.2.0 Bug Hunter Card Catalog]: parses PNG tEXt chara/ccv3 chunks, classifies all 6 card types & marks missing slots cleanly', async () => {
    const { readPngCharaJson, classifyCardFeatures, selectAutoSixCards, scanCharacterCatalog } = await import('../bug-hunter/card-catalog.mjs');

    const crc32 = (buf) => {
        let c = 0xFFFFFFFF;
        for (let i = 0; i < buf.length; i++) {
            c ^= buf[i];
            for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        }
        return (c ^ 0xFFFFFFFF) >>> 0;
    };
    const makeChunk = (type, dataBuf) => {
        const lenBuf = Buffer.alloc(4);
        lenBuf.writeUInt32BE(dataBuf.length, 0);
        const typeBuf = Buffer.from(type, 'latin1');
        const crcBuf = Buffer.alloc(4);
        crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, dataBuf])), 0);
        return Buffer.concat([lenBuf, typeBuf, dataBuf, crcBuf]);
    };
    const makeCardPng = (cardObj, key = 'chara') => {
        const sig = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
        const ihdr = makeChunk('IHDR', Buffer.alloc(13));
        const b64 = Buffer.from(JSON.stringify(cardObj), 'utf8').toString('base64');
        const text = makeChunk('tEXt', Buffer.from(`${key}\0${b64}`, 'latin1'));
        const iend = makeChunk('IEND', Buffer.alloc(0));
        return Buffer.concat([sig, ihdr, text, iend]);
    };

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p86-cat-'));
    try {
        const charsDir = path.join(tmpDir, 'data', 'default-user', 'characters');
        const chatsDir = path.join(tmpDir, 'data', 'default-user', 'chats');
        fs.mkdirSync(charsDir, { recursive: true });
        fs.mkdirSync(chatsDir, { recursive: true });

        fs.writeFileSync(path.join(charsDir, 'pure_small.png'), makeCardPng({
            name: 'Pure Hero',
            description: 'Simple text adventure.',
            first_mes: 'Xin chào!',
        }));
        fs.writeFileSync(path.join(charsDir, 'mvu_heavy.png'), makeCardPng({
            data: {
                name: 'MVU Warrior',
                description: 'Uses stat_data and Zod MVU schema.',
                first_mes: 'Trạng thái: ok',
                extensions: { world: 'MyWorld' },
            },
        }, 'ccv3'));
        fs.writeFileSync(path.join(charsDir, 'ejs_mvu.png'), makeCardPng({
            data: {
                name: 'EJS Mage',
                description: '<% if (getvar("hp") > 0) { %>Active MVU stat_data<% } %>',
                first_mes: '<div style="color:red">UI Card</div>',
            },
        }));

        const heavyChatDir = path.join(chatsDir, 'mvu_heavy');
        fs.mkdirSync(heavyChatDir, { recursive: true });
        fs.writeFileSync(path.join(heavyChatDir, 'chat1.jsonl'), '{"chat_metadata":{}}\n' + '{"name":"MVU Warrior","mes":"' + 'x'.repeat(2048) + '"}\n');

        const parsedPure = readPngCharaJson(path.join(charsDir, 'pure_small.png'));
        assert.equal(parsedPure.name, 'Pure Hero');
        assert.deepEqual(classifyCardFeatures(parsedPure).isPureText, true);

        const cat = scanCharacterCatalog(tmpDir);
        assert.equal(cat.ok, true);
        assert.equal(cat.totalCards, 3);
        const byKey = Object.fromEntries(cat.autoSix.map((s) => [s.key, s]));
        assert.equal(byKey.heaviest.card.fileName, 'mvu_heavy.png');
        assert.equal(byKey.pure_text.card.fileName, 'pure_small.png');
        assert.equal(byKey.ejs_mvu_zod.card.fileName, 'ejs_mvu.png');
        assert.equal(byKey.frontend.card.fileName, 'ejs_mvu.png');

        // Verify missing categories cleanly report missing=true without crashing
        const onlyPure = selectAutoSixCards(cat.cards.filter((c) => c.isPureText));
        const pureByKey = Object.fromEntries(onlyPure.map((s) => [s.key, s]));
        assert.equal(pureByKey.mvu_zod.missing, true);
        assert.equal(pureByKey.ejs_mvu_zod.missing, true);
        assert.equal(pureByKey.frontend.missing, true);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// Property 87 (v10.2.0 Bug Hunter Sanitized .log, Screenshots & Web UI /api/cards + /api/report.log)
// ---------------------------------------------------------------------------
test('P87 [v10.2.0 Bug Hunter Log & Web APIs]: redacts user paths/keys in .log, embeds screenshots in HTML & serves /api/cards + /api/report.log', async () => {
    const { sanitizeLogText, buildBugHuntLogText } = await import('../bug-hunter/report-log.mjs');
    const { buildBugHuntHtmlReport } = await import('../bug-hunter/report-html.mjs');
    const { createBugHunterWebServer } = await import('../bug-hunter/web-server.mjs');

    const rawSecret = 'Path C:\\Users\\AliceSecret\\AppData key=sk-abc1234567890XYZ Bearer tok_abcdef123456';
    const clean = sanitizeLogText(rawSecret);
    assert.equal(clean.includes('AliceSecret'), false);
    assert.equal(clean.includes('sk-abc1234567890XYZ'), false);
    assert.equal(clean.includes('tok_abcdef123456'), false);
    assert.ok(clean.includes('<USER_HOME>') && clean.includes('<REDACTED'));

    const fakeReport = {
        ok: false,
        version: '10.2.0',
        stPath: 'C:\\Users\\AliceSecret\\SillyTavern',
        selectedCard: 'auto6',
        timeoutScale: 2.5,
        durationMs: 456,
        total: 1,
        passed: 0,
        failed: 1,
        skipped: 0,
        results: [{
            id: '12-st-live-browser-open-card-scroll-and-lag',
            group: 'save-lag',
            title: 'Mở 6 loại thẻ',
            status: 'fail',
            durationMs: 400,
            message: 'Err at C:\\Users\\AliceSecret\\ST',
            detailsTable: [
                { category: '1. Thẻ nặng nhất', cardName: 'Bloated', sizeMB: 166.1, openMs: 0, mesCount: 0, scrollText: 'OOM', status: 'warn', note: 'Save phình 151 MB LWB_SNAP' },
                { category: '2. Thẻ nhẹ nhất', cardName: 'Hero', sizeMB: 1.2, openMs: 320, mesCount: 10, scrollText: '16.7/16.7ms', status: 'pass' },
            ],
            diagnostics: { url: '/', cardDomCount: 3 },
            screenshot: 'data:image/jpeg;base64,AAAA',
        }],
    };

    const logText = buildBugHuntLogText(fakeReport);
    assert.equal(logText.includes('AliceSecret'), false);
    assert.ok(logText.includes('Hệ số Timeout: 2.5x') && logText.includes('Bảng chi tiết 6 loại thẻ:') && logText.includes('[WARN] 1. Thẻ nặng nhất'));

    const html = buildBugHuntHtmlReport(fakeReport);
    assert.ok(html.includes('data:image/jpeg;base64,AAAA') && html.includes('1. Thẻ nặng nhất') && html.includes('CẢNH BÁO') && !html.includes('AliceSecret'));

    let capturedRunOpts = null;
    const srv = createBugHunterWebServer({
        detectRealStPath: () => '/demo/st',
        scanCharacterCatalog: () => ({ ok: true, totalCards: 1, cards: [{ fileName: 'hero.png', name: 'Hero', totalMB: 1.2, latestChatMB: 0.5, tags: ['MVU/Zod'] }], autoSix: [] }),
        listBugHuntScenarios: async () => [],
        runBugHunt: async (runOpts) => {
            capturedRunOpts = runOpts;
            runOpts.onEvent?.({ type: 'done', report: fakeReport });
            return fakeReport;
        },
    });
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const { port } = srv.address();
    try {
        const cardsJson = await (await fetch(`http://127.0.0.1:${port}/api/cards`)).json();
        assert.equal(cardsJson.ok, true);
        assert.equal(cardsJson.cards[0].fileName, 'hero.png');

        await fetch(`http://127.0.0.1:${port}/api/run`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: '/demo/st', selectedCard: 'hero.png', timeoutScale: 2.5 }),
        });
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(capturedRunOpts.selectedCard, 'hero.png');
        assert.equal(capturedRunOpts.timeoutScale, 2.5);

        const logRes = await fetch(`http://127.0.0.1:${port}/api/report.log?download=1`);
        assert.equal(logRes.status, 200);
        assert.ok((logRes.headers.get('content-disposition') || '').includes('.log'));
        const downloadedLog = await logRes.text();
        assert.ok(downloadedLog.includes('ST-LagFix Bug Hunter Log') && !downloadedLog.includes('AliceSecret'));
    } finally {
        await new Promise((resolve) => srv.close(resolve));
    }
});

// ---------------------------------------------------------------------------
// Property 88 (v10.3.0): Permanent Backup Vault (<=500MB, No Auto-Delete, Optimizer Routes)
// ---------------------------------------------------------------------------
test('P88 [v10.3.0 Permanent Backup Vault]: enforces <=500MB cap, deduplicates by fingerprint, blocks auto-delete without userConfirmed, restores atomically & serves Optimizer routes', async () => {
    const {
        PERMANENT_BACKUP_DIR_NAME,
        DEFAULT_PERMANENT_MAX_BYTES,
        createPermanentBackup,
        listPermanentBackups,
        restorePermanentBackup,
        deletePermanentBackup,
    } = await import('../modules/permanent-backup.mjs');
    const { createOptimizerServer } = await import('../modules/optimizer-controller.mjs');

    assert.equal(DEFAULT_PERMANENT_MAX_BYTES, 500 * 1024 * 1024);

    await withMockStSandbox(async ({ root: stPath, userDir }) => {
        fs.mkdirSync(path.join(userDir, 'chats', 'Hero'), { recursive: true });
        fs.writeFileSync(path.join(stPath, 'config.yaml'), 'port: 8000\n', 'utf8');
        fs.writeFileSync(path.join(userDir, 'settings.json'), JSON.stringify({ username: 'Hero', theme: 'Dark' }), 'utf8');
        fs.writeFileSync(path.join(userDir, 'chats', 'Hero', 'chat1.jsonl'), '{"mes":"save v1"}\n', 'utf8');
        // Oversized file beyond maxSingleExtraBytes (256KB floor) should be skipped rather than blowing cap
        fs.writeFileSync(path.join(userDir, 'chats', 'Hero', 'huge_chat.jsonl'), 'X'.repeat(300 * 1024), 'utf8');

        const b1 = createPermanentBackup(stPath, {
            userHandle: 'default-user',
            source: 'test',
            maxBytes: 1024 * 1024,
            maxSingleExtraBytes: 256 * 1024,
        });
        assert.equal(b1.ok, true);
        assert.equal(b1.reused, false);
        assert.ok(b1.totalBytes <= 1024 * 1024);
        assert.equal(b1.skippedOversizedCount, 1);
        assert.ok(fs.existsSync(path.join(stPath, PERMANENT_BACKUP_DIR_NAME, b1.id, 'manifest.json')));

        // Identical files -> deduplicated reuse
        const b1Reuse = createPermanentBackup(stPath, {
            userHandle: 'default-user',
            source: 'test',
            maxBytes: 1024 * 1024,
            maxSingleExtraBytes: 256 * 1024,
        });
        assert.equal(b1Reuse.ok, true);
        assert.equal(b1Reuse.reused, true);
        assert.equal(b1Reuse.id, b1.id);

        // Mutate live files, confirm restore brings original content back
        fs.writeFileSync(path.join(userDir, 'settings.json'), JSON.stringify({ username: 'Broken' }), 'utf8');
        const restored = restorePermanentBackup(stPath, b1.id);
        assert.equal(restored.ok, true);
        assert.ok(restored.restoredCount >= 2);
        const restoredSettings = JSON.parse(fs.readFileSync(path.join(userDir, 'settings.json'), 'utf8'));
        assert.equal(restoredSettings.username, 'Hero');

        // Delete without userConfirmed must be refused
        const blockedDel = deletePermanentBackup(stPath, b1.id, { userConfirmed: false });
        assert.equal(blockedDel.ok, false);
        assert.equal(listPermanentBackups(stPath).length, 1);

        // Controller HTTP routes roundtrip
        const srv = createOptimizerServer({
            listPermanentBackups,
            createPermanentBackup: (p, opts) => createPermanentBackup(p, { ...opts, force: true }),
            restorePermanentBackup,
            deletePermanentBackup,
        });
        await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
        const { port } = srv.address();
        try {
            const listRes = await fetch(`http://127.0.0.1:${port}/api/permanent-backups?stPath=${encodeURIComponent(stPath)}`);
            assert.equal(listRes.status, 200);
            const listJson = await listRes.json();
            assert.equal(listJson.permanentBackups.length, 1);

            const unconfirmedRes = await fetch(`http://127.0.0.1:${port}/api/permanent-backups/delete`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ stPath, backupId: b1.id, confirm: false }),
            });
            assert.equal(unconfirmedRes.status, 400);
            assert.equal((await unconfirmedRes.json()).ok, false);

            const confirmedRes = await fetch(`http://127.0.0.1:${port}/api/permanent-backups/delete`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ stPath, backupId: b1.id, confirm: true }),
            });
            assert.equal(confirmedRes.status, 200);
            assert.equal((await confirmedRes.json()).ok, true);
            assert.equal(listPermanentBackups(stPath).length, 0);
        } finally {
            await new Promise((resolve) => srv.close(resolve));
        }
    });
});

// ---------------------------------------------------------------------------
// Property 89 (v10.3.0): Bug Hunter Stop Signal, --card all Duration Estimate & Perm Vault API
// ---------------------------------------------------------------------------
test('P89 [v10.3.0 Bug Hunter Control & All-Cards]: estimates all-card duration, exposes warning, supports /api/stop abort signal & permanent backup routes', async () => {
    const { estimateAllCardsDurationSec } = await import('../bug-hunter/card-catalog.mjs');
    const { createBugHunterWebServer } = await import('../bug-hunter/web-server.mjs');

    const est = estimateAllCardsDurationSec([
        { sizeMB: 2, hasFrontend: false, hasMvuZod: false },
        { sizeMB: 12, hasFrontend: true, hasMvuZod: true },
    ]);
    assert.ok(est >= 20 && est <= 120);

    let receivedSignal = null;
    let permDeleted = false;
    const srv = createBugHunterWebServer({
        detectRealStPath: () => '/demo/st',
        listBugHuntScenarios: async () => [{ id: '01-test', file: '01.mjs', group: 'core', title: 'Test' }],
        findBrowserExecutable: () => null,
        scanCharacterCatalog: () => ({
            ok: true,
            totalCards: 2,
            estimatedAllSec: est,
            allCardsWarning: 'Chỉ dành cho máy mạnh',
            cards: [{ fileName: 'a.png', name: 'A', sizeMB: 2 }],
            autoSix: [],
        }),
        listPermanentBackups: () => [{ id: 'perm_1', totalMB: 12.5, fileCount: 4 }],
        createPermanentBackup: () => ({ ok: true, id: 'perm_2', totalMB: 12.5, fileCount: 4 }),
        restorePermanentBackup: () => ({ ok: true, restoredCount: 4 }),
        deletePermanentBackup: (_st, id, opts) => {
            if (!opts?.userConfirmed) return { ok: false, error: 'Cần xác nhận' };
            permDeleted = id === 'perm_1';
            return { ok: permDeleted };
        },
        runBugHunt: (opts) => new Promise((resolve) => {
            receivedSignal = opts.signal;
            opts.onEvent?.({ type: 'progress', message: 'Đang quét thẻ 1/2' });
            const check = setInterval(() => {
                if (opts.signal?.aborted) {
                    clearInterval(check);
                    resolve({ ok: false, aborted: true, results: [] });
                }
            }, 10);
            setTimeout(() => { clearInterval(check); resolve({ ok: true, results: [] }); }, 500);
        }),
    });

    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const { port } = srv.address();
    try {
        const cards = await (await fetch(`http://127.0.0.1:${port}/api/cards`)).json();
        assert.equal(cards.estimatedAllSec, est);
        assert.ok(cards.allCardsWarning.includes('máy mạnh'));

        await fetch(`http://127.0.0.1:${port}/api/run`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: '/demo/st', selectedCard: 'all' }),
        });
        await new Promise((r) => setTimeout(r, 25));
        const stMid = await (await fetch(`http://127.0.0.1:${port}/api/status`)).json();
        assert.equal(stMid.running, true);

        const stopRes = await (await fetch(`http://127.0.0.1:${port}/api/stop`, { method: 'POST' })).json();
        assert.equal(stopRes.ok, true);
        assert.equal(receivedSignal?.aborted, true);
        await new Promise((r) => setTimeout(r, 40));

        const permList = await (await fetch(`http://127.0.0.1:${port}/api/permanent-backups?stPath=/demo/st`)).json();
        assert.equal(permList.permanentBackups[0].id, 'perm_1');
        const permDel = await (await fetch(`http://127.0.0.1:${port}/api/permanent-backups/delete`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: '/demo/st', backupId: 'perm_1', confirm: true }),
        })).json();
        assert.equal(permDel.ok, true);
        assert.equal(permDeleted, true);
    } finally {
        await new Promise((resolve) => srv.close(resolve));
    }
});

// ---------------------------------------------------------------------------
// Property 90 (v10.3.0): Bug Hunter Live Runner Hard Data Isolation Lock
// ---------------------------------------------------------------------------
test('P90 [v10.3.0 Bug Hunter Sandbox Lock]: refuses to spawn live SillyTavern if sandbox dataRoot points into real data/', async () => {
    const { startLiveStServer } = await import('../bug-hunter/st-live-runner.mjs');
    await withMockStSandbox(async ({ root: stPath }) => {
        const realData = path.join(stPath, 'data');
        fs.mkdirSync(realData, { recursive: true });
        await assert.rejects(
            () => startLiveStServer(stPath, {
                isolateData: true,
                sandboxFactory: () => ({ dataRoot: realData, cleanup() {} }),
            }),
            /SECURITY_BLOCK/,
        );
    });
});

// ---------------------------------------------------------------------------
// Property 91 (v10.4.0): Stream-Abort Temp Cleanup Upgrade & Bug Hunter Log Table Formatting
// ---------------------------------------------------------------------------
test('P91 [v10.4.0 Stream-Abort Cleanup & Log Formatting]: upgrades legacy st-save-stream to _stSafeCleanupTmpFileV104 and formats Extension table separately in .log', async () => {
    const { applyOptimizations } = await import('../modules/patcher.mjs');
    const { buildBugHuntLogText } = await import('../bug-hunter/report-log.mjs');
    const { TOOL_VERSION } = await import('../modules/logger.mjs');

    await withMockStSandbox(async ({ root: stPath, write, read }) => {
        // Seed a legacy v10.3.0 chats.js containing all pre-v10.4.0 markers + old st-save-stream without _stSafeCleanupTmpFileV104
        write('src/endpoints/chats.js', [
            'import fs from "node:fs";',
            'const chatInfoRamCache = new Map();',
            'const hotChatJsonCache = new Map();',
            'export async function getChatInfo() { chatData.chat_items = isGroup ? itemCounter : (itemCounter - 1); }',
            '/* buf.indexOf(0x0A, pos) caches.chats Math.round(budgetMB * 0.12) _stHasChatZstd _stJsonlFileToJsonArray _stStripMqznOnMsg */',
            '/* router.post(\'/st-import-large\' _stScanLargeChatFile _stStreamChatGetResponse _stCompactChatArrayInPlace _stNdjsonStripStream */',
            '/* await _stScanLargeChatFile(pathToFile _stWriteChatAtomic _stFastSearchV52 _stRecentParallelV52 _stFastRenameV52 */',
            '/* _stChatBufSendV6 getChatJsonBufCached _stSaveSafetyShieldV908 _stSaveSafetyShieldV909 _stReadIoStrictV909 */',
            '// [ST-LagFix v9.0.9] Lossless streaming NDJSON save route (_stSaveSafetyShieldV908 _stSaveSafetyShieldV909)',
            "router.post('/st-save-stream', async function (request, response) {",
            '    try {',
            '        if (abortedIntegrity) return;',
            '    _stGuardDestructiveChatSave({',
            '        });',
            '    } finally {',
            '        try { rl.close(); } catch {}',
            '        try { outWs.destroy(); } catch {}',
            '        if (tmpSave) { try { if (fs.existsSync(tmpSave)) fs.unlinkSync(tmpSave); } catch {} }',
            '    }',
            '});',
            "router.post('/save', validateAvatarUrlMiddleware, async function (request, response) {});",
        ].join('\n'));

        await applyOptimizations(stPath, 'default-user', ['patch_chats_buffer'], {
            isAndroid: false,
            platform: 'win32',
            skipPermanentBackup: true,
        });

        const updatedChats = read('src/endpoints/chats.js');
        assert.ok(updatedChats.includes('_stSafeCleanupTmpFileV104'), 'Legacy st-save-stream was not upgraded to _stSafeCleanupTmpFileV104');
        assert.ok(updatedChats.includes('request.aborted || !request.complete'), 'Client abort guard missing in upgraded st-save-stream');
        assert.equal(updatedChats.includes('request.destroyed || !request.complete'), false, 'Buggy request.destroyed EOF check must not be present');
        assert.ok(updatedChats.includes("await fs.promises.unlink(tmpSave)"), 'Retry unlink cleanup missing');
    });

    const logText = buildBugHuntLogText({
        timestamp: Date.now(),
        stPath: 'D:\\ST\\SillyTavern',
        results: [
            {
                id: '19-st-live-all-enabled-extensions-health',
                title: 'Kiểm tra Extension',
                status: 'pass',
                durationMs: 1200,
                message: 'OK',
                detailsTable: [
                    { category: 'Extension đang bật', cardName: 'st-chatu8', openMs: 300, scrollText: 'Popup h=900px', status: 'pass', note: 'third-party/st-chatu8' },
                ],
            },
        ],
    });
    assert.ok(logText.includes(`v${TOOL_VERSION}`), 'Log header missing TOOL_VERSION fallback');
    assert.ok(logText.includes('Bảng chi tiết Extension đang bật:'), 'Extension table header missing');
    assert.ok(!logText.includes('Bảng chi tiết 6 loại thẻ:'), 'Extension table falsely labeled as 6 card types');
    assert.ok(!logText.includes('0 tin | Cuộn:'), 'Extension row falsely formatted with card chat columns');
});

// ---------------------------------------------------------------------------
// Property 92 (v10.4.0): Web UI Debug Session Keep-Open Lifecycle & Real Browser Driver Exports
// ---------------------------------------------------------------------------
test('P92 [v10.4.0 Visible Debug Session & Real Input Exports]: closes kept-open debug session on /api/close-session & next /api/run, and exposes real mouse/wheel helpers', async () => {
    const { createBugHunterWebServer } = await import('../bug-hunter/web-server.mjs');
    const cdpMod = await import('../bug-hunter/cdp-driver.mjs');

    assert.equal(typeof cdpMod.launchHeadlessBrowser, 'function');
    assert.equal(typeof cdpMod.launchRealBrowser, 'function');
    assert.equal(cdpMod.launchRealBrowser, cdpMod.launchHeadlessBrowser);

    let closeCalls = 0;
    let runCount = 0;
    const srv = createBugHunterWebServer({
        detectRealStPath: () => '/demo/st',
        listBugHuntScenarios: async () => [{ id: '19-test', file: '19.mjs', group: 'live-browser', title: 'Ext' }],
        findBrowserExecutable: () => 'chrome.exe',
        scanCharacterCatalog: () => ({ ok: true, totalCards: 1, estimatedAllSec: 15, allCardsWarning: 'warn', cards: [], autoSix: [] }),
        listPermanentBackups: () => [],
        runBugHunt: async (opts) => {
            runCount++;
            assert.equal(opts.keepOpenOnFailure, true);
            const rep = { ok: false, failed: 1, passed: 0, skipped: 0, total: 1, durationMs: 10, keptOpenForDebug: true, results: [] };
            Object.defineProperty(rep, 'closeLiveSession', {
                value: async () => { closeCalls++; },
                enumerable: false,
            });
            return rep;
        },
    });

    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const { port } = srv.address();
    try {
        await fetch(`http://127.0.0.1:${port}/api/run`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: '/demo/st' }),
        });
        await new Promise((r) => setTimeout(r, 40));

        const stOpen = await (await fetch(`http://127.0.0.1:${port}/api/status`)).json();
        assert.equal(stOpen.hasOpenDebugSession, true);

        const closeRes = await (await fetch(`http://127.0.0.1:${port}/api/close-session`, { method: 'POST' })).json();
        assert.equal(closeRes.ok, true);
        assert.equal(closeRes.hasOpenDebugSession, false);
        assert.equal(closeCalls, 1);

        // Start a second run, leave open, then verify shutdown closes it cleanly too
        await fetch(`http://127.0.0.1:${port}/api/run`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: '/demo/st' }),
        });
        await new Promise((r) => setTimeout(r, 40));
        assert.equal(runCount, 2);

        // Run a third run without calling close-session -> /api/run itself must auto-close previous open session
        await fetch(`http://127.0.0.1:${port}/api/run`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: '/demo/st' }),
        });
        await new Promise((r) => setTimeout(r, 40));
        assert.equal(closeCalls, 2);
    } finally {
        await new Promise((resolve) => srv.close(resolve));
    }
});

// ---------------------------------------------------------------------------
// Property 93 (v10.5.0): Configurable & Unlimited Permanent Backup Cap
// ---------------------------------------------------------------------------
test('P93 [v10.5.0 Configurable Permanent Backup Cap]: supports default 500MB, >500MB custom cap scaling, and unlimited (0 / "unlimited") without truncation or false dedup', async () => {
    const {
        DEFAULT_PERMANENT_MAX_MB,
        resolvePermanentBackupCap,
        createPermanentBackup,
        listPermanentBackups,
    } = await import('../modules/permanent-backup.mjs');

    assert.equal(DEFAULT_PERMANENT_MAX_MB, 500);
    assert.deepEqual(resolvePermanentBackupCap(undefined, undefined, undefined), {
        unlimited: false,
        capBytes: 500 * 1024 * 1024,
        capMB: 500,
        singleCapBytes: 80 * 1024 * 1024,
    });
    assert.deepEqual(resolvePermanentBackupCap(0), {
        unlimited: true,
        capBytes: Infinity,
        capMB: 0,
        singleCapBytes: Infinity,
    });
    assert.deepEqual(resolvePermanentBackupCap('unlimited'), {
        unlimited: true,
        capBytes: Infinity,
        capMB: 0,
        singleCapBytes: Infinity,
    });
    const cap1024 = resolvePermanentBackupCap(1024);
    assert.equal(cap1024.unlimited, false);
    assert.equal(cap1024.capMB, 1024);
    assert.equal(cap1024.singleCapBytes, 512 * 1024 * 1024);

    await withMockStSandbox(async ({ root: stPath, userDir }) => {
        fs.mkdirSync(path.join(userDir, 'chats', 'Hero'), { recursive: true });
        fs.writeFileSync(path.join(stPath, 'config.yaml'), 'port: 8000\n', 'utf8');
        fs.writeFileSync(path.join(userDir, 'settings.json'), JSON.stringify({ username: 'Hero' }), 'utf8');
        fs.writeFileSync(path.join(userDir, 'chats', 'Hero', 'big.jsonl'), 'Y'.repeat(300 * 1024), 'utf8');

        // Capped run (1 MB total, 256 KB single cap) skips the 300 KB chat
        const capped = createPermanentBackup(stPath, {
            userHandle: 'default-user',
            source: 'test-cap',
            maxMB: 1,
            maxSingleExtraBytes: 256 * 1024,
        });
        assert.equal(capped.ok, true);
        assert.equal(capped.unlimited, false);
        assert.equal(capped.capMB, 1);
        assert.equal(capped.skippedOversizedCount, 1);

        // Unlimited run (maxMB: 0) must NOT falsely reuse capped fingerprint and must include the 300 KB file
        const unlim = createPermanentBackup(stPath, {
            userHandle: 'default-user',
            source: 'test-unlim',
            maxMB: 0,
        });
        assert.equal(unlim.ok, true);
        assert.equal(unlim.reused, false);
        assert.equal(unlim.unlimited, true);
        assert.equal(unlim.capMB, 0);
        assert.equal(unlim.skippedOversizedCount, 0);
        assert.ok(unlim.totalBytes > 300 * 1024);

        const listed = listPermanentBackups(stPath);
        assert.equal(listed.length, 2);
        const unlimEntry = listed.find((b) => b.id === unlim.id);
        assert.equal(unlimEntry.unlimited, true);
        assert.equal(unlimEntry.capMB, 0);
    });
});

// ---------------------------------------------------------------------------
// Property 94 (v10.5.0): Web APIs Forward Custom & Unlimited Backup Caps
// ---------------------------------------------------------------------------
test('P94 [v10.5.0 Web Backup Cap Forwarding]: Optimizer & Bug Hunter servers forward custom & unlimited (0) backup caps cleanly', async () => {
    const { createOptimizerServer } = await import('../modules/optimizer-controller.mjs');
    const { createBugHunterWebServer } = await import('../bug-hunter/web-server.mjs');

    let optMaxMB = null;
    let bhRunCapMB = null;
    let bhCreateCapMB = null;

    const optSrv = createOptimizerServer({
        createPermanentBackup: (_st, opts) => {
            optMaxMB = opts.maxMB;
            return { ok: true, id: 'opt_1', totalMB: 12, fileCount: 3, capMB: opts.maxMB === 0 ? 0 : opts.maxMB, unlimited: opts.maxMB === 0 };
        },
        listPermanentBackups: () => [],
    });
    const bhSrv = createBugHunterWebServer({
        detectRealStPath: () => '/demo/st',
        listBugHuntScenarios: async () => [],
        findBrowserExecutable: () => null,
        scanCharacterCatalog: () => ({ ok: true, totalCards: 0, estimatedAllSec: 0, allCardsWarning: '', cards: [], autoSix: [] }),
        listPermanentBackups: () => [],
        createPermanentBackup: (_st, opts) => {
            bhCreateCapMB = opts.maxMB;
            return { ok: true, id: 'bh_1', totalMB: 12, fileCount: 3, capMB: opts.maxMB === 0 ? 0 : opts.maxMB, unlimited: opts.maxMB === 0 };
        },
        runBugHunt: async (opts) => {
            bhRunCapMB = opts.backupCapMB;
            return { ok: true, passed: 0, failed: 0, skipped: 0, total: 0, durationMs: 5, results: [] };
        },
    });

    await Promise.all([
        new Promise((r) => optSrv.listen(0, '127.0.0.1', r)),
        new Promise((r) => bhSrv.listen(0, '127.0.0.1', r)),
    ]);
    try {
        const optPort = optSrv.address().port;
        const bhPort = bhSrv.address().port;

        const r1 = await (await fetch(`http://127.0.0.1:${optPort}/api/permanent-backups/create`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: '/demo/st', force: true, maxMB: 0 }),
        })).json();
        assert.equal(r1.ok, true);
        assert.equal(optMaxMB, 0);

        const r2 = await (await fetch(`http://127.0.0.1:${bhPort}/api/permanent-backups/create`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: '/demo/st', force: true, maxMB: 2048 }),
        })).json();
        assert.equal(r2.ok, true);
        assert.equal(bhCreateCapMB, 2048);

        await fetch(`http://127.0.0.1:${bhPort}/api/run`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: '/demo/st', backupCapMB: 0 }),
        });
        await new Promise((r) => setTimeout(r, 35));
        assert.equal(bhRunCapMB, 0);
    } finally {
        await Promise.all([
            new Promise((r) => optSrv.close(r)),
            new Promise((r) => bhSrv.close(r)),
        ]);
    }
});

// ---------------------------------------------------------------------------
// Property 95 (v10.6.0): 32-Scenario Catalog Parity & History Privacy Ring Buffer
// ---------------------------------------------------------------------------
test('P95 [v10.6.0 Scenario Catalog & History Privacy]: exports all 32 unique scenarios and atomically persists privacy-clean ring buffer', async () => {
    const { listBugHuntScenarios } = await import('../bug-hunter/run.mjs');
    const {
        MAX_HISTORY_ENTRIES,
        summarizeReportForHistory,
        loadBugHuntHistory,
        appendBugHuntHistory,
    } = await import('../bug-hunter/history-store.mjs');

    const scenarios = await listBugHuntScenarios();
    assert.ok(scenarios.length >= 32, `Expected >= 32 scenarios, got ${scenarios.length}`);
    const ids = scenarios.map((s) => s.id);
    assert.equal(new Set(ids).size, ids.length, 'Duplicate Bug Hunter scenario IDs detected');
    for (const prefix of ['26-', '27-', '28-', '29-', '30-', '31-', '32-']) {
        assert.ok(ids.some((id) => id.startsWith(prefix)), `Missing new v10.6.0 scenario ${prefix}*`);
    }

    await withTempDir('st-bh-hist-', async (tmpDir) => {
        const histFile = path.join(tmpDir, 'logs', 'bughunter-history.json');
        const secretReport = {
            timestamp: 1000,
            version: '10.6.0',
            stPath: 'C:\\Users\\PrivateUser\\Secret\\SillyTavern',
            offline: false,
            selectedCard: 'auto6',
            durationMs: 1200,
            ok: true,
            total: 2,
            passed: 2,
            failed: 0,
            skipped: 0,
            results: [
                { id: '01-test', status: 'pass', durationMs: 100, title: 'T1', message: 'PRIVATE_CHAT_TEXT_SHOULD_NOT_BE_SAVED' },
                { id: '02-test', status: 'pass', durationMs: 200, title: 'T2', message: 'C:\\Secret\\Path' },
            ],
        };
        const summarized = summarizeReportForHistory(secretReport);
        const serialized = JSON.stringify(summarized);
        assert.equal(serialized.includes('PrivateUser'), false);
        assert.equal(serialized.includes('PRIVATE_CHAT_TEXT_SHOULD_NOT_BE_SAVED'), false);
        assert.equal('stPath' in summarized, false);

        for (let i = 1; i <= MAX_HISTORY_ENTRIES + 5; i++) {
            appendBugHuntHistory({ ...secretReport, timestamp: 1000 + i }, histFile);
        }
        const loaded = loadBugHuntHistory(histFile);
        assert.equal(loaded.length, MAX_HISTORY_ENTRIES, `Ring buffer must cap at ${MAX_HISTORY_ENTRIES} entries`);
        assert.equal(loaded[0].timestamp, 1000 + MAX_HISTORY_ENTRIES + 5, 'Newest entry should come first');
        const tmpLeftovers = fs.readdirSync(path.dirname(histFile)).filter((f) => f.endsWith('.tmp'));
        assert.equal(tmpLeftovers.length, 0, 'Atomic write should leave zero .tmp files');
    });
});

// ---------------------------------------------------------------------------
// Property 96 (v10.6.0): Regression Diff Engine & /api/history Route
// ---------------------------------------------------------------------------
test('P96 [v10.6.0 Regression Diff & /api/history]: detects regressions, fixes, time deltas, and serves /api/history cleanly', async () => {
    const { appendBugHuntHistory, computeHistoryDiff } = await import('../bug-hunter/history-store.mjs');
    const { createBugHunterWebServer } = await import('../bug-hunter/web-server.mjs');

    await withTempDir('st-bh-hist-', async (tmpDir) => {
        const histFile = path.join(tmpDir, 'bughunter-history.json');
        const baseReport = {
            id: 'run-base-1',
            timestamp: 1000,
            version: '10.5.0',
            durationMs: 5000,
            ok: false,
            total: 3,
            passed: 2,
            failed: 1,
            skipped: 0,
            results: [
                { id: '01-a', status: 'pass', durationMs: 500, title: 'A' },
                { id: '02-b', status: 'fail', durationMs: 300, title: 'B' },
                { id: '03-c', status: 'pass', durationMs: 400, title: 'C' },
            ],
        };
        const currReport = {
            id: 'run-curr-2',
            timestamp: 2000,
            version: '10.6.0',
            durationMs: 6500,
            ok: false,
            total: 3,
            passed: 2,
            failed: 1,
            skipped: 0,
            results: [
                { id: '01-a', status: 'fail', durationMs: 900, title: 'A' },
                { id: '02-b', status: 'pass', durationMs: 250, title: 'B' },
                { id: '03-c', status: 'pass', durationMs: 1100, title: 'C' },
            ],
        };

        appendBugHuntHistory(baseReport, histFile);
        const { entry: currEntry, previousBaseline } = appendBugHuntHistory(currReport, histFile);
        const diff = computeHistoryDiff(currEntry, previousBaseline);

        assert.deepEqual(diff.regressions, ['01-a']);
        assert.deepEqual(diff.fixed, ['02-b']);
        assert.equal(diff.deltaTotalMs, 1500);
        assert.equal(diff.verdict, 'regression');
        assert.ok(diff.slowestDeltas.some((d) => d.id === '03-c' && d.deltaMs === 700));

        const srv = createBugHunterWebServer({
            historyPath: histFile,
            detectRealStPath: () => '',
            findBrowserExecutable: () => null,
            listBugHuntScenarios: async () => [],
        });
        await new Promise((r) => srv.listen(0, '127.0.0.1', r));
        const port = srv.address().port;
        try {
            const histRes = await (await fetch(`http://127.0.0.1:${port}/api/history?baselineId=run-base-1`)).json();
            assert.equal(histRes.ok, true);
            assert.equal(histRes.entries.length, 2);
            assert.equal(histRes.baseline?.id, 'run-base-1');
            assert.deepEqual(histRes.diff?.regressions, ['01-a']);
            assert.deepEqual(histRes.diff?.fixed, ['02-b']);
        } finally {
            await new Promise((r) => srv.close(r));
        }
    });
});

// ---------------------------------------------------------------------------
// Property 97 (v10.7.0): Plain-Vietnamese Glossary, Perf Grading & Auto-Fix APIs
// ---------------------------------------------------------------------------
test('P97 [v10.7.0 Glossary, Perf Grading & Auto-Fix]: grades perf accurately, generates plain suggestions, and serves /api/glossary on both servers', async () => {
    const {
        GLOSSARY_TERMS,
        gradePerformanceMetrics,
        buildAutoFixSuggestions,
    } = await import('../modules/plain-glossary.mjs');
    const { createOptimizerServer } = await import('../modules/optimizer-controller.mjs');
    const { createBugHunterWebServer } = await import('../bug-hunter/web-server.mjs');

    assert.ok(Array.isArray(GLOSSARY_TERMS) && GLOSSARY_TERMS.length >= 15, 'Expected >= 15 glossary entries');
    for (const id of ['fps', 'frame_time', 'long_task', 'tbt', 'boot_ms', 'js_heap', 'dom_nodes', 'iframes', 'gpu_webgl', 'delta_patch', 'service_worker', 'zstd']) {
        assert.ok(GLOSSARY_TERMS.some((g) => g.id === id && g.meaning && g.howToFix), `Glossary entry missing or incomplete: ${id}`);
    }

    const gExcellent = gradePerformanceMetrics({ bootMs: 2500, scrollFpsMed: 110, medFrameMs: 9.1, p95FrameMs: 12, tbtMs: 25, heapMB: 380, domNodes: 15000, gpuType: 'hardware' });
    assert.equal(gExcellent.grade, 'excellent');

    const gPoor = gradePerformanceMetrics({ bootMs: 14000, scrollFpsMed: 20, medFrameMs: 50, p95FrameMs: 140, tbtMs: 650, heapMB: 1600, domNodes: 55000, gpuType: 'software' });
    assert.equal(gPoor.grade, 'poor');

    const suggs = buildAutoFixSuggestions({
        perfMetrics: { scrollFpsMed: 25, medFrameMs: 40, tbtMs: 500, longTaskCount: 5, heapMB: 1100, gpuType: 'software' },
        results: [{ id: '35-st-live-ui-chat-completion-preset-prompt-save-delete', status: 'fail', message: 'Preset failed' }],
    });
    assert.ok(suggs.some((s) => s.severity === 'critical' && /GPU/i.test(s.title)));
    assert.ok(suggs.some((s) => /FPS/i.test(s.title)));
    assert.ok(suggs.some((s) => /TBT/i.test(s.title)));
    assert.ok(suggs.some((s) => /Preset|bảo toàn/i.test(s.title)));

    const optSrv = createOptimizerServer({ detectRealStPath: () => '' });
    const bhSrv = createBugHunterWebServer({ detectRealStPath: () => '', findBrowserExecutable: () => null, listBugHuntScenarios: async () => [] });
    await Promise.all([
        new Promise((r) => optSrv.listen(0, '127.0.0.1', r)),
        new Promise((r) => bhSrv.listen(0, '127.0.0.1', r)),
    ]);
    try {
        const [rOpt, rBh] = await Promise.all([
            fetch(`http://127.0.0.1:${optSrv.address().port}/api/glossary`).then((r) => r.json()),
            fetch(`http://127.0.0.1:${bhSrv.address().port}/api/glossary`).then((r) => r.json()),
        ]);
        assert.equal(rOpt.ok, true);
        assert.equal(rBh.ok, true);
        assert.equal(rOpt.terms.length, GLOSSARY_TERMS.length);
        assert.equal(rBh.terms.length, GLOSSARY_TERMS.length);
    } finally {
        try { optSrv.closeAllConnections?.(); } catch {}
        try { bhSrv.closeAllConnections?.(); } catch {}
        await Promise.all([
            new Promise((r) => optSrv.close(r)),
            new Promise((r) => bhSrv.close(r)),
        ]);
    }
});

// ---------------------------------------------------------------------------
// Property 98 (v10.7.0): Local HTTP Git Server & CDP Upload/Metrics Contract
// ---------------------------------------------------------------------------
test('P98 [v10.7.0 Local HTTP Git Extension Server & CDP Contract]: supports smart-HTTP shallow clone (--depth 1) v1->pull v2, bare mirror & CDP upload/scroll metrics', async () => {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const execFileAsync = promisify(execFile);
    const { createLocalGitExtensionServer } = await import('../bug-hunter/local-git-server.mjs');
    const cdpSrc = fs.readFileSync(path.join(ROOT_DIR, 'bug-hunter', 'cdp-driver.mjs'), 'utf8');
    assert.ok(cdpSrc.includes('DOM.setFileInputFiles') && cdpSrc.includes('uploadFile('), 'cdp-driver missing uploadFile');
    assert.ok(cdpSrc.includes('measureScrollAndLongTasks(') && cdpSrc.includes("entryTypes: ['longtask']"), 'cdp-driver missing measureScrollAndLongTasks');

    await withTempDir('st-bh-git-', async (tmpDir) => {
        const gitSrv = await createLocalGitExtensionServer({ tempRoot: path.join(tmpDir, 'srv'), repoName: 'BH_Unit_Ext' });
        try {
            await gitSrv.createV1();
            const cloneDest = path.join(tmpDir, 'cloned-ext');
            await execFileAsync('git', ['clone', '--depth', '1', gitSrv.repoUrl, cloneDest], { windowsHide: true, timeout: 15000 });
            const mf1 = JSON.parse(fs.readFileSync(path.join(cloneDest, 'manifest.json'), 'utf8'));
            assert.equal(mf1.version, '1.0.0');

            await gitSrv.bumpToV2();
            await execFileAsync('git', ['-C', cloneDest, 'pull'], { windowsHide: true, timeout: 15000 });
            const mf2 = JSON.parse(fs.readFileSync(path.join(cloneDest, 'manifest.json'), 'utf8'));
            assert.equal(mf2.version, '2.0.0');

            const mirrorUrl = await gitSrv.addLocalMirrorRepo('BH_Mirrored', gitSrv.workDir);
            const mirrorDest = path.join(tmpDir, 'mirror-clone');
            await execFileAsync('git', ['clone', '--depth', '1', mirrorUrl, mirrorDest], { windowsHide: true, timeout: 15000 });
            assert.equal(fs.existsSync(path.join(mirrorDest, 'manifest.json')), true);
        } finally {
            await gitSrv.close();
        }
    });
});

// ---------------------------------------------------------------------------
// Property 99 (v10.7.0): 40-Scenario Catalog Parity & Perf History Diff Privacy
// ---------------------------------------------------------------------------
test('P99 [v10.7.0 40-Scenario Catalog & Perf History Diff]: lists 40 unique scenarios and diffs FPS/RAM without storing raw GPU strings', async () => {
    const { listBugHuntScenarios } = await import('../bug-hunter/run.mjs');
    const { appendBugHuntHistory, computeHistoryDiff } = await import('../bug-hunter/history-store.mjs');

    const scenarios = await listBugHuntScenarios();
    assert.ok(scenarios.length >= 40, `Expected >= 40 scenarios, got ${scenarios.length}`);
    for (const prefix of ['33-', '34-', '35-', '36-', '37-', '38-', '39-', '40-']) {
        assert.ok(scenarios.some((s) => s.id.startsWith(prefix)), `Missing new v10.7.0 scenario ${prefix}*`);
    }

    await withTempDir('st-bh-p99-', async (tmpDir) => {
        const histFile = path.join(tmpDir, 'history.json');
        const base = {
            id: 'r1',
            timestamp: 1000,
            version: '10.6.0',
            durationMs: 10000,
            ok: true,
            total: 1,
            passed: 1,
            failed: 0,
            skipped: 0,
            perfMetrics: {
                bootMs: 3000,
                scrollFpsMed: 110,
                medFrameMs: 9.1,
                tbtMs: 20,
                heapMB: 400,
                gpuRenderer: 'PRIVATE_VENDOR_NVIDIA RTX 9999 SECRET',
            },
            results: [{ id: '12-test', status: 'pass', durationMs: 1000, title: 'T' }],
        };
        const curr = {
            id: 'r2',
            timestamp: 2000,
            version: '10.7.0',
            durationMs: 11000,
            ok: true,
            total: 1,
            passed: 1,
            failed: 0,
            skipped: 0,
            perfMetrics: {
                bootMs: 4200,
                scrollFpsMed: 70,
                medFrameMs: 14.3,
                tbtMs: 120,
                heapMB: 620,
                gpuType: 'hardware',
            },
            results: [{ id: '12-test', status: 'pass', durationMs: 1100, title: 'T' }],
        };

        appendBugHuntHistory(base, histFile);
        const { entry: currEntry, previousBaseline } = appendBugHuntHistory(curr, histFile);
        const rawHist = fs.readFileSync(histFile, 'utf8');
        assert.equal(rawHist.includes('PRIVATE_VENDOR'), false, 'History file must never store raw gpuRenderer strings');
        assert.equal(previousBaseline.perfMetrics.gpuType, 'hardware');

        const diff = computeHistoryDiff(currEntry, previousBaseline);
        assert.equal(diff.perfDelta.deltaScrollFpsMed, -40);
        assert.equal(diff.perfDelta.fpsRegressed, true);
        assert.equal(diff.perfDelta.deltaHeapMB, 220);
        assert.equal(diff.perfDelta.ramRegressed, true);
        assert.equal(diff.verdict, 'regression');
    });
});

// ---------------------------------------------------------------------------
// Property 100 (v10.7.0): Regex Delete/Move Shadowed-t Bug Fix & In-Place Upgrade
// ---------------------------------------------------------------------------
test('P100 [v10.7.0 Regex Delete/Move Shadowed-t Fix]: upgrades legacy _stRegexVirtV7 without shadowing i18n tag t', async () => {
    const { applyOptimizations } = await import('../modules/patcher.mjs');
    const fePatchSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules', 'patches', 'frontend-regex-patch.mjs'), 'utf8');
    const bindStart = fePatchSrc.indexOf('function _stBindRegexDelegationOnce()');
    const bindEnd = fePatchSrc.indexOf('function setMoveButtonsVisibility()', bindStart);
    assert.ok(bindStart >= 0 && bindEnd > bindStart, '_stBindRegexDelegationOnce block missing');
    const bindBody = fePatchSrc.slice(bindStart, bindEnd);
    assert.equal(/\bconst\s+t\s*=/.test(bindBody), false, 'Shadowed const t = must not exist inside _stBindRegexDelegationOnce');
    assert.ok(bindBody.includes('_stRegexShadowFixV107'), 'Missing _stRegexShadowFixV107 marker');

    await withMockStSandbox(async ({ root: stPath, write, read }) => {
        write('public/scripts/extensions/regex/index.js', [
            '// _stRegexVirtV7 legacy fixture',
            "container.addEventListener('click', async (e) => {",
            '    const t = e.target instanceof Element ? e.target : null;',
            '    if (!t) return;',
            "    const btn = t.closest('.delete_regex');",
            '    if (btn) await callGenericPopup(t`Delete?`, POPUP_TYPE.CONFIRM);',
            '});',
            '',
        ].join('\n'));

        await applyOptimizations(stPath, 'default-user', ['patch_frontend_render_perf'], {
            isAndroid: false,
            platform: 'win32',
            skipPermanentBackup: true,
        });

        const upgraded = read('public/scripts/extensions/regex/index.js');
        assert.ok(upgraded.includes('_stRegexShadowFixV107'), 'Legacy _stRegexVirtV7 was not upgraded with _stRegexShadowFixV107');
        assert.equal(/\bconst\s+t\s*=/.test(upgraded), false, 'Shadowed const t remained after in-place upgrade');
        assert.ok(upgraded.includes('targetEl.closest(') && upgraded.includes('t`Delete?`'), 'Upgraded code must preserve i18n t`...` tag');
    });
});

// ---------------------------------------------------------------------------
// Property 101 (v10.7.1): Permanent Backup Max Count, Scenario 31 GC & Safety Banner
// ---------------------------------------------------------------------------
test('P101 [v10.7.1 Permanent Backup Max Count & Scenario 31 GC]: keeps all by default (0), rotates oldest when maxCount>0, wires APIs & GC-stabilizes Scenario 31', async () => {
    const {
        DEFAULT_PERMANENT_MAX_COUNT,
        resolvePermanentBackupMaxCount,
        prunePermanentBackupsByCount,
        createPermanentBackup,
        listPermanentBackups,
    } = await import('../modules/permanent-backup.mjs');
    const { createOptimizerServer } = await import('../modules/optimizer-controller.mjs');
    const { createBugHunterWebServer } = await import('../bug-hunter/web-server.mjs');

    assert.equal(DEFAULT_PERMANENT_MAX_COUNT, 0);
    assert.deepEqual(resolvePermanentBackupMaxCount(undefined), { unlimited: true, maxCount: 0 });
    assert.deepEqual(resolvePermanentBackupMaxCount(0), { unlimited: true, maxCount: 0 });
    assert.deepEqual(resolvePermanentBackupMaxCount('unlimited'), { unlimited: true, maxCount: 0 });
    assert.deepEqual(resolvePermanentBackupMaxCount(5), { unlimited: false, maxCount: 5 });

    await withMockStSandbox(async ({ root: stPath, userDir }) => {
        fs.writeFileSync(path.join(stPath, 'config.yaml'), 'port: 8000\n', 'utf8');
        fs.writeFileSync(path.join(userDir, 'settings.json'), JSON.stringify({ theme: 'Dark' }), 'utf8');

        // Default maxCount=0 creates 4 backups with 0 auto-deletes
        const ids = [];
        for (let i = 0; i < 4; i++) {
            const b = createPermanentBackup(stPath, { userHandle: 'default-user', force: true, maxCount: 0 });
            assert.equal(b.ok, true);
            assert.deepEqual(b.prunedIds, []);
            ids.push(b.id);
        }
        assert.equal(listPermanentBackups(stPath).length, 4);

        // Creating with maxCount=2 rotates and drops only the 2 oldest backups, keeping newest 2
        const b5 = createPermanentBackup(stPath, { userHandle: 'default-user', force: true, maxCount: 2 });
        assert.equal(b5.ok, true);
        assert.equal(b5.maxCount, 2);
        assert.equal(b5.prunedIds.length, 3);
        const kept = listPermanentBackups(stPath);
        assert.equal(kept.length, 2);
        assert.equal(kept[0].id, b5.id);
        assert.equal(kept[1].id, ids[3]);

        // Direct prunePermanentBackupsByCount(0) is a no-op
        const noop = prunePermanentBackupsByCount(stPath, 0);
        assert.equal(noop.prunedIds.length, 0);
        assert.equal(listPermanentBackups(stPath).length, 2);
    });

    // Server API forwarding for maxCount & backupMaxCount
    let optGotMaxCount = null;
    let bhGotCreateCount = null;
    let bhGotRunCount = null;
    const optSrv = createOptimizerServer({
        createPermanentBackup: (_st, opts) => {
            optGotMaxCount = opts.maxCount;
            return { ok: true, id: 'opt_mc', totalMB: 1, fileCount: 2, prunedIds: [] };
        },
        listPermanentBackups: () => [],
    });
    const bhSrv = createBugHunterWebServer({
        detectRealStPath: () => '/demo/st',
        listBugHuntScenarios: async () => [],
        findBrowserExecutable: () => null,
        scanCharacterCatalog: () => ({ ok: true, totalCards: 0, estimatedAllSec: 0, allCardsWarning: '', cards: [], autoSix: [] }),
        listPermanentBackups: () => [],
        createPermanentBackup: (_st, opts) => {
            bhGotCreateCount = opts.maxCount;
            return { ok: true, id: 'bh_mc', totalMB: 1, fileCount: 2, prunedIds: [] };
        },
        runBugHunt: async (opts) => {
            bhGotRunCount = opts.backupMaxCount;
            return { ok: true, passed: 0, failed: 0, skipped: 0, total: 0, durationMs: 5, results: [] };
        },
    });
    await Promise.all([
        new Promise((r) => optSrv.listen(0, '127.0.0.1', r)),
        new Promise((r) => bhSrv.listen(0, '127.0.0.1', r)),
    ]);
    try {
        await fetch(`http://127.0.0.1:${optSrv.address().port}/api/permanent-backups/create`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: '/demo/st', force: true, maxCount: 7 }),
        });
        assert.equal(optGotMaxCount, 7);

        await fetch(`http://127.0.0.1:${bhSrv.address().port}/api/permanent-backups/create`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: '/demo/st', force: true, maxCount: 5 }),
        });
        assert.equal(bhGotCreateCount, 5);

        await fetch(`http://127.0.0.1:${bhSrv.address().port}/api/run`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: '/demo/st', backupMaxCount: 3 }),
        });
        await new Promise((r) => setTimeout(r, 35));
        assert.equal(bhGotRunCount, 3);
    } finally {
        try { optSrv.closeAllConnections?.(); } catch {}
        try { bhSrv.closeAllConnections?.(); } catch {}
        await Promise.all([
            new Promise((r) => optSrv.close(r)),
            new Promise((r) => bhSrv.close(r)),
        ]);
    }

    // Verify Scenario 31 GC hook & Bug Hunter safety notice
    const cdpSrc = fs.readFileSync(path.join(ROOT_DIR, 'bug-hunter', 'cdp-driver.mjs'), 'utf8');
    const sc31Src = fs.readFileSync(path.join(ROOT_DIR, 'bug-hunter', 'scenarios', '31-st-live-memory-leak-and-orphan-iframe-stress.scenario.mjs'), 'utf8');
    const bhHtml = fs.readFileSync(path.join(ROOT_DIR, 'bug-hunter', 'public', 'index.html'), 'utf8');
    assert.ok(cdpSrc.includes('async collectGarbage()') && cdpSrc.includes("'HeapProfiler.collectGarbage'"), 'cdp-driver missing collectGarbage');
    assert.ok(sc31Src.includes('collectGarbage'), 'Scenario 31 missing collectGarbage call');
    assert.ok(bhHtml.includes('id="topSafetyNotice"') && bhHtml.includes('--dataRoot'), 'Bug Hunter UI missing prominent safety notice');
});

// ---------------------------------------------------------------------------
// Property 102 (v10.7.1): World Info Author's Note Rapid-Switch Null Guard
// ---------------------------------------------------------------------------
test('P102 [v10.7.1 _stWiSafeAnV1071]: guards undefined extensionPrompts[NOTE_MODULE_NAME] idempotently', async () => {
    const { applyOptimizations } = await import('../modules/patcher.mjs');
    const { inspectCorePatches } = await import('../modules/core-patch-inspector.mjs');

    await withMockStSandbox(async ({ root: stPath, write, read }) => {
        write('src/endpoints/worldinfo.js', [
            "import fs from 'node:fs';",
            "import os from 'node:os';",
            "import v8 from 'node:v8';",
            'export const router = express.Router();',
            "import { buildServerRamPayload } from '../st-server-ram-core.js';",
            "router.post('/names', () => {});",
            "router.post('/server-ram', () => {});",
            "router.post('/edit-entry', () => {}); // characterFilter_schema_migration",
            'const _stWiParsedCache = new Map();',
            'function __ST_INVALIDATE_SETTINGS_RESP_CACHE__() {}',
            '',
        ].join('\n'));

        const wiPrePartP = [
            'export async function updateWorldInfoList() {}',
            'const worldEntryKeyOptionsMap = new Map();',
            'const worldEntryKeyCollator = new Intl.Collator();',
            "const ep = '/api/worldinfo/names';",
            'window.__ST_WI_REGEX_CACHE__ = new Map();',
            'const _stScanHelper = { async scanActiveKeywords() {} };',
            'const _stWiPosIdxMap = new Map();',
            'const __stWiVirtV47 = true;',
            '// h <= 360',
            'function fillDormantRow(el, entry, isExpanded) {}',
            "r.prob.style.width = 'calc(3em + 15px)';",
            '_stMarkWiDirty(data, 0, true);',
            'window.__ST_WI_LRU_STATS__ = () => ({});',
            'if (cached && (now - ts) < 300000) {}',
            'function _stParseDecoratorsRaw() {}',
            'const _stWiHyperEngineV6 = true;',
            'const _stWiInFlightV61 = new Map();',
            'const _stWiFastSortedV62 = true;',
            'const _stWiQuietLogV63 = true;',
            'if (shouldWIAddPrompt) {',
            '    const originalAN = context.extensionPrompts[NOTE_MODULE_NAME].value;',
            '}',
            '',
        ].join('\n');
        write('public/scripts/world-info.js', wiPrePartP);

        const beforeInsp = inspectCorePatches(stPath);
        assert.equal(beforeInsp.wiStatus, 'needs_patch', 'Inspector should detect missing _stWiSafeAnV1071 as needs_patch');

        const firstRun = await applyOptimizations(stPath, 'default-user', ['patch_worldinfo_perf'], {
            isAndroid: false,
            platform: 'win32',
            skipPermanentBackup: true,
        });
        const r1 = firstRun.results.find((r) => r.id === 'patch_worldinfo_perf');
        assert.equal(r1?.status, 'applied', `Expected applied on Part P upgrade, got ${r1?.status}: ${r1?.message}`);

        const patched = read('public/scripts/world-info.js');
        assert.ok(patched.includes('_stWiSafeAnV1071'), 'Missing _stWiSafeAnV1071 marker');
        assert.ok(patched.includes("context.extensionPrompts?.[NOTE_MODULE_NAME]?.value ?? ''"), 'Missing optional chaining guard');
        assert.equal(patched.includes('const originalAN = context.extensionPrompts[NOTE_MODULE_NAME].value;'), false, 'Unguarded originalAN deref still present');

        const afterInsp = inspectCorePatches(stPath);
        assert.equal(afterInsp.wiStatus, 'already_applied', 'Inspector should report already_applied after Part P');

        const secondRun = await applyOptimizations(stPath, 'default-user', ['patch_worldinfo_perf'], {
            isAndroid: false,
            platform: 'win32',
            skipPermanentBackup: true,
        });
        const r2 = secondRun.results.find((r) => r.id === 'patch_worldinfo_perf');
        assert.equal(r2?.status, 'skipped', `Second apply should skip cleanly, got ${r2?.status}`);
    });
});

// ---------------------------------------------------------------------------
// Property 103 (v10.8.0): Bug Hunter Selective Scenario Range & Partial History Guard
// ---------------------------------------------------------------------------
test('P103 [v10.8.0 Selective Scenario Range & Failed-Only Rerun]: parses ranges/lists cleanly, isolates partial history & wires Web UI/API', async () => {
    const {
        extractScenarioNumber,
        parseScenarioSelection,
        matchesScenarioSelection,
        listBugHuntScenarios,
        runBugHunt,
    } = await import('../bug-hunter/run.mjs');
    const { createBugHunterWebServer } = await import('../bug-hunter/web-server.mjs');
    const { appendBugHuntHistory } = await import('../bug-hunter/history-store.mjs');

    assert.equal(extractScenarioNumber('31-st-live-memory'), 31);
    assert.equal(extractScenarioNumber({ id: '09-st-live' }), 9);
    assert.equal(extractScenarioNumber('no-number-here'), null);

    // Full mode when no range/cases specified
    const emptySel = parseScenarioSelection({});
    assert.equal(emptySel.active, false);
    assert.equal(matchesScenarioSelection('01-foo', emptySel), true);

    // Range swapping (35 -> 31 becomes 31..35)
    const revRange = parseScenarioSelection({ from: 35, to: 31 });
    assert.equal(revRange.active, true);
    assert.equal(revRange.from, 31);
    assert.equal(revRange.to, 35);
    assert.equal(matchesScenarioSelection('30-a', revRange), false);
    assert.equal(matchesScenarioSelection('31-a', revRange), true);
    assert.equal(matchesScenarioSelection('35-a', revRange), true);
    assert.equal(matchesScenarioSelection('36-a', revRange), false);

    // Mixed list + reversed inline range + unicode separators
    const mixedSel = parseScenarioSelection({ cases: '1, 12, 33..31, 40' });
    assert.equal(mixedSel.invalid, false);
    assert.deepEqual(
        [1, 2, 12, 30, 31, 32, 33, 34, 40].filter((n) => matchesScenarioSelection(`${String(n).padStart(2, '0')}-x`, mixedSel)),
        [1, 12, 31, 32, 33, 40],
    );

    // Invalid spec must NOT fall back to matching all scenarios
    const badSel = parseScenarioSelection({ cases: 'abcxyz' });
    assert.equal(badSel.active, true);
    assert.equal(badSel.invalid, true);
    assert.equal(matchesScenarioSelection('01-foo', badSel), false);

    // listBugHuntScenarios range & list queries
    const rangeList = await listBugHuntScenarios({ from: 31, to: 33 });
    assert.deepEqual(rangeList.map((s) => s.num), [31, 32, 33]);
    const listCases = await listBugHuntScenarios({ cases: '1,31,40' });
    assert.deepEqual(listCases.map((s) => s.num), [1, 31, 40]);

    // runBugHunt partial run must default saveHistory=false so Full history baseline stays intact
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p103-'));
    try {
        const histFile = path.join(tmpDir, 'history.json');
        appendBugHuntHistory({
            timestamp: 1000,
            version: '10.8.0',
            total: 2,
            passed: 1,
            failed: 1,
            skipped: 0,
            durationMs: 100,
            results: [
                { id: '02-launcher-child-cwd-safety', status: 'pass', durationMs: 20, title: 'p' },
                { id: '03-telemetry-null-idempotence', status: 'fail', durationMs: 30, title: 'f' },
            ],
        }, histFile);
        const beforeRaw = fs.readFileSync(histFile, 'utf8');

        const partRep = await runBugHunt({
            cases: '2-3',
            offline: true,
            skipPermanentBackup: true,
            historyPath: histFile,
        });
        assert.equal(partRep.isPartialRun, true);
        assert.equal(partRep.total, 2);
        assert.equal(partRep.passed, 2);
        assert.equal(fs.readFileSync(histFile, 'utf8'), beforeRaw, 'Partial range run must not overwrite Full history file');

        // failedOnly picks scenario #3 automatically from latest history entry
        const failedRep = await runBugHunt({
            failedOnly: true,
            offline: true,
            skipPermanentBackup: true,
            historyPath: histFile,
        });
        assert.equal(failedRep.isPartialRun, true);
        assert.deepEqual(failedRep.results.map((r) => r.id), ['03-telemetry-null-idempotence']);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // Web server forwarding & partial-run saveHistory protection
    const recordedRuns = [];
    const srv = createBugHunterWebServer({
        detectRealStPath: () => '/demo/st',
        listBugHuntScenarios: async () => [{ id: '31-test', num: 31, file: '31.mjs', group: 'live-browser', title: 'T31' }],
        findBrowserExecutable: () => null,
        scanCharacterCatalog: () => ({ ok: true, totalCards: 0, estimatedAllSec: 0, allCardsWarning: '', cards: [], autoSix: [] }),
        listPermanentBackups: () => [],
        runBugHunt: async (opts) => {
            recordedRuns.push({
                from: opts.from,
                to: opts.to,
                cases: opts.cases,
                failedOnly: opts.failedOnly,
                saveHistory: opts.saveHistory,
            });
            return { ok: true, passed: 1, failed: 0, skipped: 0, total: 1, durationMs: 5, results: [] };
        },
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    try {
        const base = `http://127.0.0.1:${srv.address().port}`;
        const info = await (await fetch(`${base}/api/info`)).json();
        assert.equal(info.scenarios[0].num, 31);

        await fetch(`${base}/api/run`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: '/demo/st', from: 31, to: 35, cases: '38' }),
        });
        await fetch(`${base}/api/run`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: '/demo/st' }),
        });
        await new Promise((r) => setTimeout(r, 40));
        assert.equal(recordedRuns.length, 2);
        assert.deepEqual(recordedRuns[0], { from: 31, to: 35, cases: '38', failedOnly: false, saveHistory: false });
        assert.deepEqual(recordedRuns[1], { from: null, to: null, cases: '', failedOnly: false, saveHistory: true });
    } finally {
        try { srv.closeAllConnections?.(); } catch {}
        await new Promise((r) => srv.close(r));
    }

    // Bug Hunter UI contains fast range & selective rerun controls
    const bhHtml = fs.readFileSync(path.join(ROOT_DIR, 'bug-hunter', 'public', 'index.html'), 'utf8');
    for (const marker of ['id="rangeFromInput"', 'id="rangeToInput"', 'id="casesSpecInput"', 'id="btnRunFailedOnly"', 'id="btnClearRangeFilter"', 'btn-run-one']) {
        assert.ok(bhHtml.includes(marker), `Bug Hunter UI missing ${marker}`);
    }
});

// ---------------------------------------------------------------------------
// Property 104 (v10.8.1): SettingsSaveCoordinator Mid-Flight Mutation Safety
// ---------------------------------------------------------------------------
test('P104 [v10.8.1 SettingsSaveCoordinator Mid-Flight Guard]: changes made during in-flight full save are never skipped as noop', async () => {
    const { createSettingsSaveCoordinator } = await import('../templates/st-v8-settings-client.js');

    const sentPatches = [];
    const coord = createSettingsSaveCoordinator({
        fetchFn: async (_url, init) => {
            sentPatches.push(JSON.parse(init.body));
            return { ok: true };
        },
    });

    const payload = {
        theme: 'Dark',
        extension_settings: { existing: { a: 1 } },
    };

    // Save #1: initial full baseline; mutate payload mid-flight AFTER serialized body was frozen
    const r1 = await coord.save({
        payload,
        fallbackFullSaveFn: async () => {
            // Simulate user/script changing a setting while POST /api/settings/save is in-flight
            payload.extension_settings.__midflight = 'val1';
            return true;
        },
    });
    assert.equal(r1.op, 'full_baseline');
    assert.equal(coord.baselineSynced, true);

    // Save #2 MUST send a patch for __midflight instead of erroneously returning noop
    const r2 = await coord.save({
        payload,
        fallbackFullSaveFn: async () => true,
    });
    assert.equal(r2.op, 'patch', `Mid-flight mutation must trigger patch on next save, got ${r2.op}`);
    assert.equal(sentPatches.length, 1);
    assert.equal(sentPatches[0]?.extSet?.__midflight, 'val1');

    // Also verify fallback_full path protects against mid-flight mutation when /st-v8-patch returns 500
    const failPatches = [];
    const coord2 = createSettingsSaveCoordinator({
        fetchFn: async (_url, init) => {
            failPatches.push(JSON.parse(init.body));
            return { ok: failPatches.length > 1 };
        },
    });
    const p2 = { theme: 'Dark', extension_settings: { ok: 1 } };
    await coord2.save({ payload: p2, fallbackFullSaveFn: async () => true });
    p2.extension_settings.beforeFail = 'x';
    const rFail = await coord2.save({
        payload: p2,
        fallbackFullSaveFn: async () => {
            p2.extension_settings.duringFallback = 'y';
            return true;
        },
    });
    assert.equal(rFail.op, 'fallback_full');
    const rAfterFail = await coord2.save({ payload: p2, fallbackFullSaveFn: async () => true });
    assert.equal(rAfterFail.op, 'patch');
    assert.equal(failPatches[1]?.extSet?.duringFallback, 'y');

    // If full save returns false or throws, baselineSynced must stay false
    const coord3 = createSettingsSaveCoordinator({ fetchFn: async () => ({ ok: true }) });
    const rFalse = await coord3.save({ payload: p2, fallbackFullSaveFn: async () => false });
    assert.equal(rFalse.op, 'full_baseline');
    assert.equal(coord3.baselineSynced, false);
    await assert.rejects(
        () => coord3.save({ payload: p2, fallbackFullSaveFn: async () => { throw new Error('disk full'); } }),
        /disk full/,
    );
    assert.equal(coord3.baselineSynced, false);
});

// ---------------------------------------------------------------------------
// Property 105 (v10.9.0): Bug Hunter Disk Health, Alternate Temp Dir & Trash/Restore/Purge
// ---------------------------------------------------------------------------
test('P105 [v10.9.0 Bug Hunter Temp Storage & Disk Warning]: validates paths, classifies <3GB/<1.5GB, round-trips trash/restore/purge & serves APIs', async () => {
    const {
        validateTempBaseDir,
        assessDiskHealth,
        scanBugHunterTempEntries,
        trashBugHunterTempEntries,
        restoreTrashedTempEntries,
        purgeBugHunterTempEntries,
    } = await import('../bug-hunter/temp-storage.mjs');
    const { createBugHunterWebServer } = await import('../bug-hunter/web-server.mjs');

    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p105-'));
    try {
        const fakeSt = path.join(rootDir, 'st');
        const customTemp = path.join(rootDir, 'alt-temp');
        fs.mkdirSync(path.join(fakeSt, 'data'), { recursive: true });
        fs.mkdirSync(path.join(fakeSt, '_st_permanent_backups'), { recursive: true });
        fs.mkdirSync(customTemp, { recursive: true });

        // Security checks on validateTempBaseDir
        const badData = validateTempBaseDir(path.join(fakeSt, 'data'), fakeSt);
        assert.equal(badData.ok, false);
        assert.match(badData.error, /SECURITY_BLOCK/);
        const badPerm = validateTempBaseDir(path.join(fakeSt, '_st_permanent_backups'), fakeSt);
        assert.equal(badPerm.ok, false);
        const goodAlt = validateTempBaseDir(customTemp, fakeSt, { ensureExists: true });
        assert.equal(goodAlt.ok, true);
        assert.equal(goodAlt.dir, path.resolve(customTemp));

        // Disk health thresholds (Yellow <3GB, Red <1.5GB or <2x estimated need)
        const critLow = assessDiskHealth(customTemp, {
            diskInfoOverride: { ok: true, drive: 'C:', freeGB: 1.2, freeMB: 1228, totalGB: 100 },
            estimatedMBOverride: 500,
        });
        assert.equal(critLow.status, 'critical');

        const critNeed = assessDiskHealth(customTemp, {
            diskInfoOverride: { ok: true, drive: 'C:', freeGB: 2.5, freeMB: 2560, totalGB: 100 },
            estimatedMBOverride: 1500,
        });
        assert.equal(critNeed.status, 'critical');

        const warnLow = assessDiskHealth(customTemp, {
            diskInfoOverride: { ok: true, drive: 'C:', freeGB: 2.2, freeMB: 2252, totalGB: 100 },
            estimatedMBOverride: 500,
        });
        assert.equal(warnLow.status, 'warn');

        const okDisk = assessDiskHealth(customTemp, {
            diskInfoOverride: { ok: true, drive: 'D:', freeGB: 50, freeMB: 51200, totalGB: 500 },
            estimatedMBOverride: 500,
        });
        assert.equal(okDisk.status, 'ok');

        // Temp scan + non-BH preservation + Trash -> Restore -> Purge round-trip
        const bhDataDir = path.join(customTemp, 'st-bughunter-data-demo1');
        const bhCdpDir = path.join(customTemp, 'st-bughunter-cdp-demo1');
        const userKeepFile = path.join(customTemp, 'user-unrelated-notes.txt');
        fs.mkdirSync(bhDataDir, { recursive: true });
        fs.mkdirSync(bhCdpDir, { recursive: true });
        fs.writeFileSync(path.join(bhDataDir, 'probe.txt'), 'sandbox-content', 'utf8');
        fs.writeFileSync(path.join(bhCdpDir, 'cdp.txt'), 'browser-cache', 'utf8');
        fs.writeFileSync(userKeepFile, 'must-never-touch', 'utf8');

        const s1 = scanBugHunterTempEntries([customTemp]);
        assert.equal(s1.activeCount, 2);
        assert.equal(s1.trashCount, 0);

        const trRes = trashBugHunterTempEntries([customTemp]);
        assert.equal(trRes.ok, true);
        assert.equal(trRes.movedCount, 2);
        assert.equal(fs.existsSync(bhDataDir), false);
        assert.equal(fs.existsSync(userKeepFile), true, 'Trash must NEVER touch non-BugHunter files');

        const s2 = scanBugHunterTempEntries([customTemp]);
        assert.equal(s2.activeCount, 0);
        assert.equal(s2.trashCount, 1);

        const rstRes = restoreTrashedTempEntries([customTemp], { trashId: trRes.trashIds[0] });
        assert.equal(rstRes.ok, true);
        assert.equal(rstRes.restoredCount, 2);
        assert.equal(fs.readFileSync(path.join(bhDataDir, 'probe.txt'), 'utf8'), 'sandbox-content');

        // Purge requires confirm=true
        const deniedPurge = purgeBugHunterTempEntries([customTemp], { scope: 'active', confirm: false });
        assert.equal(deniedPurge.ok, false);
        assert.equal(fs.existsSync(bhDataDir), true);

        const okPurge = purgeBugHunterTempEntries([customTemp], { scope: 'active', confirm: true });
        assert.equal(okPurge.ok, true);
        assert.equal(okPurge.deletedCount, 2);
        assert.equal(fs.existsSync(bhDataDir), false);
        assert.equal(fs.existsSync(userKeepFile), true, 'Purge must NEVER touch non-BugHunter files');

        // Web server API endpoints + run forwarding keepTemp=true & tempBaseDir
        let capturedRunOpts = null;
        const srv = createBugHunterWebServer({
            detectRealStPath: () => fakeSt,
            listBugHuntScenarios: async () => [],
            findBrowserExecutable: () => null,
            scanCharacterCatalog: () => ({ ok: true, totalCards: 0, estimatedAllSec: 0, allCardsWarning: '', cards: [], autoSix: [] }),
            listPermanentBackups: () => [],
            assessDiskHealth: (dir) => ({ status: 'ok', targetDir: dir, disk: { ok: true, drive: 'D:', freeGB: 40, freeMB: 40960 }, estimatedMB: 400, message: 'OK', drives: [] }),
            scanBugHunterTempEntries: (dirs) => ({ ok: true, scannedDirs: dirs, activeItems: [], activeCount: 0, activeTotalMB: 0, trashItems: [], trashCount: 0, trashTotalMB: 0 }),
            trashBugHunterTempEntries: () => ({ ok: true, movedCount: 1, movedMB: 5, lockedItems: [], trashIds: ['t1'] }),
            restoreTrashedTempEntries: () => ({ ok: true, restoredCount: 1, restoredMB: 5, failedCount: 0 }),
            purgeBugHunterTempEntries: () => ({ ok: true, deletedCount: 1, freedMB: 5, lockedItems: [] }),
            runBugHunt: async (opts) => {
                capturedRunOpts = opts;
                return { ok: true, passed: 0, failed: 0, skipped: 0, total: 0, durationMs: 5, results: [] };
            },
        });
        await new Promise((r) => srv.listen(0, '127.0.0.1', r));
        try {
            const base = `http://127.0.0.1:${srv.address().port}`;
            const stRes = await (await fetch(`${base}/api/storage-status?tempDir=${encodeURIComponent(customTemp)}`)).json();
            assert.equal(stRes.ok, true);
            assert.equal(stRes.tempBaseDir, path.resolve(customTemp));
            assert.equal(stRes.diskHealth.status, 'ok');

            const tApi = await (await fetch(`${base}/api/temp/trash`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ tempDir: customTemp }),
            })).json();
            assert.equal(tApi.movedCount, 1);

            const rApi = await (await fetch(`${base}/api/temp/restore`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ tempDir: customTemp, trashId: 't1' }),
            })).json();
            assert.equal(rApi.restoredCount, 1);

            const pApi = await (await fetch(`${base}/api/temp/purge`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ tempDir: customTemp, scope: 'active', confirm: true }),
            })).json();
            assert.equal(pApi.deletedCount, 1);

            await fetch(`${base}/api/run`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ stPath: fakeSt, tempBaseDir: customTemp }),
            });
            await new Promise((r) => setTimeout(r, 35));
            assert.equal(capturedRunOpts.tempBaseDir, customTemp);
            assert.equal(capturedRunOpts.keepTemp, true);
        } finally {
            try { srv.closeAllConnections?.(); } catch {}
            await new Promise((r) => srv.close(r));
        }

        const bhHtml = fs.readFileSync(path.join(ROOT_DIR, 'bug-hunter', 'public', 'index.html'), 'utf8');
        for (const marker of ['id="diskHealthBanner"', 'id="tempDirInput"', 'id="driveQuickChips"', 'id="btnTrashTemp"', 'id="btnPurgeTempActive"', 'id="tempTrashList"']) {
            assert.ok(bhHtml.includes(marker), `Bug Hunter UI missing ${marker}`);
        }
    } finally {
        fs.rmSync(rootDir, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// Property 106 (v10.9.1): Bug Hunter Scenarios 33, 36, 37 Server-Flush Poll Before F5
// ---------------------------------------------------------------------------
test('P106 [v10.9.1 Bug Hunter F5 Race Guard]: Scenarios 33, 36 & 37 poll server persistence before forceReload instead of fixed sleeps', () => {
    const sc33 = fs.readFileSync(path.join(ROOT_DIR, 'bug-hunter', 'scenarios', '33-st-live-ui-card-import-lorebook-link-delete.scenario.mjs'), 'utf8');
    assert.ok(sc33.includes('/api/characters/get'), 'Scenario 33 must poll /api/characters/get for Primary Lorebook before F5');
    assert.ok(sc33.includes('/api/settings/get'), 'Scenario 33 must poll /api/settings/get for charLore before F5');
    assert.ok(sc33.indexOf('/api/characters/get') < sc33.indexOf('const persistedCard'), 'Scenario 33 must confirm PNG merge-attributes BEFORE F5');

    const sc36 = fs.readFileSync(path.join(ROOT_DIR, 'bug-hunter', 'scenarios', '36-st-live-ui-regex-create-edit-save-delete.scenario.mjs'), 'utf8');
    assert.ok(sc36.includes('/api/settings/get'), 'Scenario 36 must poll /api/settings/get before F5 and after delete');
    assert.ok(sc36.indexOf('/api/settings/get') < sc36.indexOf('forceReload: true'), 'Scenario 36 must confirm edited regex on server BEFORE F5');
    assert.equal(/setTimeout\s*\([^)]*1400\)/.test(sc36), false, 'Scenario 36 must not rely on hardcoded 1400ms sleep before F5');

    const sc37 = fs.readFileSync(path.join(ROOT_DIR, 'bug-hunter', 'scenarios', '37-st-live-ui-persona-create-lorebook-lock-delete.scenario.mjs'), 'utf8');
    assert.ok(sc37.includes('/api/settings/get'), 'Scenario 37 must poll /api/settings/get before F5');
    assert.ok(sc37.indexOf('/api/settings/get') < sc37.indexOf('const afterF5'), 'Scenario 37 must confirm persona lock & lorebook on server BEFORE F5');
    assert.equal(/setTimeout\s*\([^)]*2000\)/.test(sc37), false, 'Scenario 37 must not rely on hardcoded 2000ms sleep before F5');
});

// ---------------------------------------------------------------------------
// Property 107 (v10.9.2): Repair const outLine crash in st-save-stream & v5.x Upgrade Chain
// ---------------------------------------------------------------------------
test('P107 [v10.9.2 st-save-stream & v5.x Upgrade Fix]: repairs const outLine bug, strips legacy _stKeepRecent on v5.x upgrades & flags broken installs', async () => {
    const { applyOptimizations } = await import('../modules/patcher.mjs');
    const { inspectCorePatches } = await import('../modules/core-patch-inspector.mjs');
    const { runSaveSafetyAudit } = await import('../modules/save-safety-auditor.mjs');

    await withMockStSandbox({ prefix: 'st-p107-chats-' }, async ({ root: stPath, write, read }) => {
        write('server.js', "import './src/server-main.js';\n");
        write('src/server-main.js', "import express from 'express';\nconst app = express();\nsetupPrivateEndpoints(app);\n");
        write('config.yaml', 'backups:\n  common:\n    numberOfBackups: 50\n  chat:\n    maxTotalBackups: -1\n');
        write('data/default-user/settings.json', '{}');

        // 1. Simulate a v10.9.1 chats.js infected with `const outLine = line;` + unconditional `outLine = JSON.stringify(headerObj);`
        const brokenChats = [
            "import fs from 'node:fs';",
            "import readline from 'node:readline';",
            "import { registerV8ChatDeltaRoute } from '../st-v8-storage-engine.js';",
            "import { sanitizeChatHeaderVariables } from '../st-v9-var-firewall.js';",
            'const chatInfoRamCache = new Map();',
            'const hotChatJsonCache = new Map();',
            'export async function getChatInfo() { chatData.chat_items = isGroup ? itemCounter : (itemCounter - 1); }',
            '/* buf.indexOf(0x0A, pos) caches.chats Math.round(budgetMB * 0.12) _stHasChatZstd _stJsonlFileToJsonArray _stStripMqznOnMsg */',
            '/* router.post(\'/st-import-large\' _stScanLargeChatFile _stStreamChatGetResponse _stCompactChatArrayInPlace _stNdjsonStripStream */',
            '/* await _stScanLargeChatFile(pathToFile _stWriteChatAtomic _stFastSearchV52 _stRecentParallelV52 _stFastRenameV52 */',
            '/* _stChatBufSendV6 getChatJsonBufCached _stSaveSafetyShieldV908 _stSaveSafetyShieldV909 _stReadIoStrictV909 */',
            'async function trySaveChat() {',
            '    _stGuardDestructiveChatSave({',
            '    });',
            '}',
            "// [ST-LagFix v9.0.9] Lossless streaming NDJSON save route (_stSaveSafetyShieldV908 _stSaveSafetyShieldV909)",
            "router.post('/st-save-stream', async function (request, response) {",
            '    try {',
            '        for await (const line of rl) {',
            '            const outLine = line;',
            '            if (lineIdx === 0) {',
            "                if (checkIntegrity && !force && !(await checkChatIntegrity(chatFilePath, slug))) {",
            "                    return response.status(400).json({ error: 'integrity' });",
            '                }',
            "                sanitizeChatHeaderVariables(headerObj, path.basename(chatFilePath, '.jsonl'), { quarantineDir: path.join(request.user.directories.backups || dirPath, '_v9_tmn_quarantine') });",
            '                outLine = JSON.stringify(headerObj);',
            '            } else {}',
            '        }',
            '        if (abortedIntegrity) return;',
            '    _stGuardDestructiveChatSave({',
            '        });',
            '    } finally {',
            '        // _stSafeCleanupTmpFileV104 _stSafeCleanupTmpFileV104c',
            '    }',
            '});',
            "router.post('/save', validateAvatarUrlMiddleware, async function (request, response) {});",
        ].join('\n');

        // 2. Simulate a legacy v5.x public/script.js (has const _stKeepRecent = 30; + let _stEstHeavy = and lacks _stChatLoadSaveGuardV7)
        const v5xScript = [
            "import { debounce } from './scripts/utils.js';",
            '// application/x-ndjson /api/chats/st-save-stream _stSafeGetChatGuard _stO1NdjsonRead _stSaveChatCoalesceV61 _stStreamSaveScrollAwareV7',
            'export async function getChat() {',
            '    try {',
            '        if (Array.isArray(data) && data.length > 0) {',
            '            const chatHeader = data.shift();',
            '            chat_metadata = chatHeader?.chat_metadata ?? {};',
            '        }',
            '        if (!chat_metadata.integrity) {',
            '            chat_metadata.integrity = uuidv4();',
            '        }',
            '        await getChatResult();',
            '        await eventSource.emit(event_types.CHAT_LOADED, {});',
            '    } catch (error) {',
            '        console.error(\'[ST-LagFix] getChat load failed — aborted safely without overwriting save:\', error);',
            '        if (characters[this_chid]?.chat) {',
            "            try { toastr?.error?.('Không thể tải file chat (đã chặn ghi đè để bảo vệ file save!). Hãy thử lại hoặc dùng ⚡ Import >500MB.'); } catch {}",
            '            return;',
            '        }',
            '        await getChatResult();',
            '    }',
            '}',
            'export async function saveChat({ chatName, withMetadata, mesId, force } = {}) {',
            '    const trimmedChat = Array.isArray(chatData)',
            '        ? chatData',
            '        : (mesId !== undefined && mesId >= 0 && mesId < chat.length)',
            '            ? chat.slice(0, Number(mesId) + 1)',
            '            : chat.slice();',
            '',
            '    /** @type {ChatHeader} */',
            '    const chatHeader = {',
            '    };',
            '    try {',
            '        // [ST-LagFix v4.8.0] rolling compaction',
            '        const _stKeepRecent = 30;',
            '        trimmedChat = trimmedChat.slice(-_stKeepRecent);',
            '        const _stSendStreamSave = async () => {};',
            '        let _stEstHeavy = trimmedChat.length >= 120;',
            '        if (_stEstHeavy) {',
            '            result = await _stSendStreamSave();',
            '        } else {',
            '            result = await _stLegacySave();',
            '        }',
            '        if (result.ok) {',
            '            if (typeof _stSnapChatSynced === \'function\') setTimeout(_stSnapChatSynced, 0);',
            '            return;',
            '        }',
            '    } catch {}',
            '}',
        ].join('\n');

        write('src/endpoints/chats.js', brokenChats);
        write('public/script.js', v5xScript);
        write('public/scripts/st-v8-chat-io.js', 'const active = globalThis.__ST_V8_ENABLE_DELTA_SAVE__ === true;');
        write(
            'public/scripts/extensions/third-party/ST-SpeedBoost/runtime-guards.js',
            fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/runtime-guards.js'), 'utf8'),
        );

        // Before fix: inspector & save-safety auditor MUST flag both defects!
        const preAudit = await runSaveSafetyAudit(stPath, 'default-user');
        assert.equal(preAudit.checks.find(c => c.id === 'server_save_shields')?.status, 'fail', 'Auditor must fail broken const outLine in chats.js');
        assert.equal(preAudit.checks.find(c => c.id === 'client_save_shields')?.status, 'fail', 'Auditor must fail legacy const _stKeepRecent = 30 in script.js');
        const preInsp = inspectCorePatches(stPath);
        assert.equal(preInsp.chatsStatus, 'needs_patch', 'Inspector must mark broken chats.js/script.js as needs_patch');

        // Apply upgrade (patch_chats_buffer + patch_v9_wave1_foundation)
        const app = await applyOptimizations(stPath, 'default-user', ['patch_chats_buffer'], {
            isAndroid: false,
            platform: 'win32',
            skipPermanentBackup: true,
        });
        assert.equal(app.ok, true);

        const repairedChats = read('src/endpoints/chats.js');
        assert.equal(repairedChats.includes('const outLine = line;'), false, 'chats.js must replace const outLine with let outLine');
        assert.ok(repairedChats.includes('let outLine = line;'), 'chats.js must declare let outLine = line');
        assert.ok(repairedChats.includes('_stSafeCleanupTmpFileV1092'), 'chats.js must receive v10.9.2 marker');
        assert.ok(repairedChats.includes('if (_stVarFw?.strippedKeys?.length > 0) outLine = JSON.stringify(headerObj)'), 'chats.js must keep guarded S1-v9 hook');

        const repairedScript = read('public/script.js');
        assert.equal(repairedScript.includes('const _stKeepRecent = 30;'), false, 'v5.x upgrade must strip const _stKeepRecent = 30');
        assert.equal(repairedScript.includes('let _stEstHeavy ='), false, 'v5.x upgrade must upgrade _stEstHeavy to 64MB legacy-first');
        assert.ok(repairedScript.includes('_stChatLoadSaveGuardV7'), 'v5.x upgrade must install _stChatLoadSaveGuardV7');
        assert.ok(repairedScript.includes('_stSaveSafetyShieldV908'), 'v5.x upgrade must install _stSaveSafetyShieldV908');
        assert.ok(repairedScript.includes('_stSaveSafetyShieldV909'), 'v5.x upgrade must install _stSaveSafetyShieldV909');

        const postAudit = await runSaveSafetyAudit(stPath, 'default-user');
        assert.equal(postAudit.checks.find(c => c.id === 'server_save_shields')?.status, 'pass', JSON.stringify(postAudit.checks));
        assert.equal(postAudit.checks.find(c => c.id === 'client_save_shields')?.status, 'pass', JSON.stringify(postAudit.checks));
        const postInsp = inspectCorePatches(stPath);
        assert.equal(postInsp.chatsStatus, 'already_applied');
    });
});

// ---------------------------------------------------------------------------
// Property 108 (v10.9.2): Tab Anti-Reset Trim, Deterministic H128 Cache & Bug Hunter Hardening
// ---------------------------------------------------------------------------
test('P108 [v10.9.2 Tab Anti-Reset & Bug Hunter Hardening]: trimExactCache preserves zero-diff noop, PromptMemo respects byte cap, visibility guard trims & filters benign HTTP', async () => {
    const { SettingsSaveCoordinator } = await import('../templates/st-v8-settings-client.js');
    const { createPromptTurnMemoizer } = await import('../templates/st-v9-prompt-memo.js');
    const { installTabAntiResetGuard } = await import('../extensions/ST-SpeedBoost/runtime-guards.js');
    const { filterFatalBrowserEvents } = await import('../bug-hunter/cdp-driver.mjs');

    // 1. SettingsSaveCoordinator trimExactCache must free prevExactStrings while keeping deterministic h128 baseline accurate
    const sentPatches = [];
    const coord = new SettingsSaveCoordinator({
        fetchFn: async (_url, init) => {
            sentPatches.push(JSON.parse(init.body));
            return { ok: true };
        },
        budgetMs: 8,
    });
    const bigTree = { data: 'a'.repeat(12000) };
    const payload = { extension_settings: { bigExt: bigTree, tiny: { v: 1 } } };
    assert.equal((await coord.save({ payload, fallbackFullSaveFn: async () => true })).op, 'full_baseline');
    assert.ok(coord.prevExactTotalChars >= 12000);

    const freed = coord.trimExactCache();
    assert.ok(freed >= 12000);
    assert.equal(coord.prevExactTotalChars, 0);
    assert.equal(coord.prevExactStrings.size, 0);

    // Next save with unchanged payload MUST still be noop (not a false patch!)
    const afterTrimRes = await coord.save({ payload, fallbackFullSaveFn: async () => true });
    assert.equal(afterTrimRes.op, 'noop', 'trimExactCache must NOT cause a false patch on unchanged >8KB settings');
    assert.equal(sentPatches.length, 0);

    // Mutating >8KB subtree after trim MUST detect patch cleanly
    payload.extension_settings.bigExt = { data: 'b'.repeat(12000) };
    const afterMutateRes = await coord.save({ payload, fallbackFullSaveFn: async () => true });
    assert.equal(afterMutateRes.op, 'patch');
    assert.equal(sentPatches.length, 1);
    assert.ok(sentPatches[0].extSet?.bigExt);

    // 2. PromptTurnMemoizer enforces byte budget cap (maxTotalChars)
    const memo = createPromptTurnMemoizer({ maxEntries: 50, recentSkipCount: 0, maxTotalChars: 220 });
    for (let i = 0; i < 6; i++) {
        memo.run({
            message: `msg_${i}_` + 'x'.repeat(30),
            regexType: 2,
            depth: 5 + i,
            computeFn: () => `out_${i}_` + 'y'.repeat(30),
        });
    }
    const mStats = memo.getStats();
    assert.ok(mStats.totalChars <= 220, `PromptTurnMemoizer exceeded maxTotalChars (${mStats.totalChars} > 220)`);
    assert.ok(mStats.size <= 3);

    // 3. installTabAntiResetGuard trims background caches on visibilitychange -> hidden and acquires Web Lock
    const listeners = new Map();
    const docListeners = new Map();
    let lockReleased = false;
    const fakeDoc = {
        visibilityState: 'visible',
        addEventListener: (ev, fn) => docListeners.set(ev, fn),
        removeEventListener: (ev, fn) => { if (docListeners.get(ev) === fn) docListeners.delete(ev); },
    };
    const fakeWin = {
        addEventListener: (ev, fn) => listeners.set(ev, fn),
        removeEventListener: (ev, fn) => { if (listeners.get(ev) === fn) listeners.delete(ev); },
        navigator: {
            deviceMemory: 4,
            locks: {
                request(_name, _opts, cb) {
                    const p = cb({ name: _name });
                    return Promise.resolve(p).then(() => { lockReleased = true; });
                },
            },
        },
    };
    let customTrimmed = 0;
    const prevTrim = globalThis.__ST_V8_TRIM_SETTINGS_CACHE__;
    globalThis.__ST_V8_TRIM_SETTINGS_CACHE__ = () => { customTrimmed++; };
    try {
        const guard = installTabAntiResetGuard({ targetWindow: fakeWin, targetDocument: fakeDoc });
        assert.equal(guard.installed, true);
        assert.equal(guard.getStats().lockHeld, true);
        fakeDoc.visibilityState = 'hidden';
        docListeners.get('visibilitychange')?.();
        assert.equal(guard.getStats().bgTrims, 1);
        assert.equal(customTrimmed, 1);
        guard.destroy();
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(lockReleased, true);
        assert.equal(guard.getStats().lockHeld, false);
    } finally {
        globalThis.__ST_V8_TRIM_SETTINGS_CACHE__ = prevTrim;
    }

    // 4. Bug Hunter filterFatalBrowserEvents ignores missing user backgrounds & 3rd-party ext locales, keeps real /api/ 500s
    const filtered = filterFatalBrowserEvents({
        httpErrors: [
            '404 http://127.0.0.1:8000/backgrounds/tiantian-huatang-studio-.jpg',
            '404 http://127.0.0.1:8000/scripts/extensions/third-party/st-memory-enhancement/assets/locales/en-us.json',
            '500 http://127.0.0.1:8000/api/chats/st-save-stream',
        ],
    });
    assert.deepEqual(filtered.http, ['500 http://127.0.0.1:8000/api/chats/st-save-stream']);
});

// ---------------------------------------------------------------------------
// Property 109 (v10.9.3): patch_chats_buffer Scan/Apply 1-to-1 Parity (LF & CRLF)
// ---------------------------------------------------------------------------
test('P109 [v10.9.3 patch_chats_buffer Scan/Apply Parity]: every legacy CLI/SRV marker flagged by inspectCorePatches upgrades cleanly without infinite SKIPPED loop (LF & CRLF)', async () => {
    const { inspectCorePatches } = await import('../modules/core-patch-inspector.mjs');
    const { applyOptimizations } = await import('../modules/patcher.mjs');

    const healthyChats = [
        'export async function getChatInfo() {',
        '    // buf.indexOf(0x0A, pos)',
        '    const chatData = {}; const isGroup = false; const itemCounter = 1;',
        '    chatData.chat_items = isGroup ? itemCounter : (itemCounter - 1);',
        '}',
        'const chatInfoRamCache = new Map(); const hotChatJsonCache = new Map();',
        '// caches.chats Math.round(budgetMB * 0.12) _stHasChatZstd _stJsonlFileToJsonArray _stStripMqznOnMsg',
        "// router.post('/st-import-large' router.post('/st-save-stream' await _stScanLargeChatFile(pathToFile",
        '// _stStreamChatGetResponse _stCompactChatArrayInPlace _stNdjsonStripStream _stWriteChatAtomic',
        '// _stFastSearchV52 _stRecentParallelV52 _stFastRenameV52 _stChatBufSendV6 getChatJsonBufCached',
        '// _stSaveSafetyShieldV908 _stSaveSafetyShieldV909 _stReadIoStrictV909 _stSafeCleanupTmpFileV1092',
        'function saveChatFile() {',
        '    _stGuardDestructiveChatSave({',
        '        force: false,',
        '    });',
        '}',
    ].join('\n');

    const baseCli = [
        "import { tryDeltaSaveChat, recordFullChatSynced, invalidateDeltaChatState } from './scripts/st-v8-chat-io.js';",
        '// application/x-ndjson /api/chats/st-save-stream _stSafeGetChatGuard _stO1NdjsonRead',
        '// _stSaveChatCoalesceV61 setTimeout(_stSnapChatSynced, 0) _stStreamSaveScrollAwareV7',
        '// _stChatLoadSaveGuardV7 _stSaveSafetyShieldV908 _stSaveSafetyShieldV909',
        'export async function selectCharacterById() {',
    ].join('\n');

    const cliVariants = [
        {
            label: 'oldSelectCharOrder',
            extra: [
                '    if (!is_send_press) {',
                '        setCharacterId(undefined);',
                "        setCharacterName('');",
                '        resetSelectedGroup();',
                '        await clearChat({ clearData: true });',
                '    }',
                '}',
            ].join('\n').replace(/^    /gm, '        '),
        },
        {
            label: 'preResultAnchor',
            extra: [
                '}',
                'export async function getChat() {',
                '        if (!chat_metadata.integrity) {',
                '            chat_metadata.integrity = uuidv4();',
                '        }',
                '        await getChatResult();',
                '}',
            ].join('\n'),
        },
        {
            label: 'legacyZeroLenIntegrityGuard',
            extra: [
                '}',
                'export async function saveChat() {',
                '    if (!force && chatData === undefined && (',
                "        (typeof _stIsChatLoading !== 'undefined' && _stIsChatLoading) ||",
                '        (trimmedChat.length === 0 && !metadata?.integrity) ||',
                "        (trimmedChat.length === 1 && !metadata?.integrity && (trimmedChat[0]?.mes === '...' || !trimmedChat[0]?.name))",
                '    )) { return; }',
                '}',
            ].join('\n'),
        },
    ];

    for (const eol of ['\n', '\r\n']) {
        for (const variant of cliVariants) {
            await withMockStSandbox({ prefix: `st-p109-${variant.label}-` }, async (sb) => {
                const cliText = (`${baseCli}\n${variant.extra}\n`).replace(/\r?\n/g, eol);
                sb.write('src/endpoints/chats.js', healthyChats.replace(/\r?\n/g, eol));
                sb.write('public/script.js', cliText);

                const preInsp = inspectCorePatches(sb.root);
                assert.equal(preInsp.chatsStatus, 'needs_patch', `${variant.label} (${eol === '\r\n' ? 'CRLF' : 'LF'}) must inspect as needs_patch`);

                const app1 = await applyOptimizations(sb.root, 'default-user', ['patch_chats_buffer'], {
                    isAndroid: false,
                    platform: 'win32',
                });
                const r1 = app1.results.find((r) => r.id === 'patch_chats_buffer');
                assert.equal(r1?.status, 'applied', `${variant.label} must apply cleanly instead of SKIPPED: ${JSON.stringify(r1)}`);

                const postInsp = inspectCorePatches(sb.root);
                assert.equal(postInsp.chatsStatus, 'already_applied', `${variant.label} must be already_applied after patch`);

                const app2 = await applyOptimizations(sb.root, 'default-user', ['patch_chats_buffer'], {
                    isAndroid: false,
                    platform: 'win32',
                });
                const r2 = app2.results.find((r) => r.id === 'patch_chats_buffer');
                assert.equal(r2?.status, 'skipped', `${variant.label} second apply must be idempotent skipped`);
            });
        }
    }

    // Also verify chats.js server-side parity when st-save-stream still has `const outLine = line;` without header assignment
    await withMockStSandbox({ prefix: 'st-p109-srv-' }, async (sb) => {
        const chatsWithConstOutLine = healthyChats.replace(
            "// router.post('/st-import-large' router.post('/st-save-stream' await _stScanLargeChatFile(pathToFile",
            "// router.post('/st-import-large' await _stScanLargeChatFile(pathToFile\nrouter.post('/st-save-stream', async function (request, response) {\n    const line = '';\n    const outLine = line;\n});",
        );
        sb.write('src/endpoints/chats.js', chatsWithConstOutLine);
        sb.write('public/script.js', `${baseCli}\n}\n`);

        assert.equal(inspectCorePatches(sb.root).chatsStatus, 'needs_patch');
        const appSrv = await applyOptimizations(sb.root, 'default-user', ['patch_chats_buffer'], {
            isAndroid: false,
            platform: 'win32',
        });
        assert.equal(appSrv.results.find((r) => r.id === 'patch_chats_buffer')?.status, 'applied');
        assert.equal(inspectCorePatches(sb.root).chatsStatus, 'already_applied');
    });
});

// ---------------------------------------------------------------------------
// Property 111 (v10.9.4): Bug Hunter Scenario #41 Tab-Switch Anti-Reset
// ---------------------------------------------------------------------------
test('P111 [v10.9.4 Bug Hunter Scenario #41 Tab-Switch Anti-Reset]: registers 41 unique scenarios including #41 & clean switchTabAndReturn CDP lifecycle', async () => {
    const { listBugHuntScenarios } = await import('../bug-hunter/run.mjs');
    const scenarios = await listBugHuntScenarios();
    assert.ok(scenarios.length >= 41, `Expected >= 41 scenarios, got ${scenarios.length}`);
    const ids = scenarios.map((s) => s.id);
    assert.equal(new Set(ids).size, scenarios.length, 'Duplicate Bug Hunter scenario IDs detected');

    const sc41 = scenarios.find((s) => s.id === '41-st-live-tab-switch-anti-reset-and-bg-trim');
    assert.ok(sc41, 'Missing Scenario #41 in catalog');
    assert.equal(sc41.group, 'live-browser');

    const cdpSrc = fs.readFileSync(path.join(ROOT_DIR, 'bug-hunter/cdp-driver.mjs'), 'utf8');
    assert.ok(cdpSrc.includes('async switchTabAndReturn('), 'cdp-driver.mjs must expose switchTabAndReturn');
    assert.ok(cdpSrc.includes('/json/new?'), 'switchTabAndReturn must open a second tab via /json/new');
    assert.ok(cdpSrc.includes('/json/activate/'), 'switchTabAndReturn must switch tabs via /json/activate/');
    assert.ok(/finally\s*\{[\s\S]*\/json\/close\//.test(cdpSrc), 'switchTabAndReturn must always close the second tab in finally');

    const sc41Src = fs.readFileSync(
        path.join(ROOT_DIR, 'bug-hunter/scenarios/41-st-live-tab-switch-anti-reset-and-bg-trim.scenario.mjs'),
        'utf8',
    );
    for (const marker of ['switchTabAndReturn', '__bhTabSessionToken', 'bgTrims', 'lockHeld', '#send_textarea']) {
        assert.ok(sc41Src.includes(marker), `Scenario #41 missing ${marker}`);
    }
});

// ---------------------------------------------------------------------------
// Property 112 (v10.9.5): Permanent Backup UI Sync, Atomic Chat Backups & Bidirectional Save Fallback
// ---------------------------------------------------------------------------
test('P112 [v10.9.5 Permanent Backup UI Sync & Atomic Chat Backups]: preserves updatedScan.permanentBackups across apply/restore & upgrades chats.js/script.js cleanly (LF & CRLF)', async () => {
    const { createOptimizerServer } = await import('../modules/optimizer-controller.mjs');
    const { inspectCorePatches } = await import('../modules/core-patch-inspector.mjs');
    const { applyOptimizations } = await import('../modules/patcher.mjs');
    const { syntaxCheckJs } = await import('../modules/patch-primitives.mjs');

    // 1. Verify /api/apply & /api/restore preserve updatedScan.permanentBackups
    const fakePermList = [
        { id: '20261215-120000-001', totalMB: 12.5, fileCount: 8, capMB: 500, skippedOversizedCount: 1 },
    ];
    const srv = createOptimizerServer({
        getSystemInfo: async () => ({ isAndroid: false, platform: 'win32', disks: [], node: { version: 'v26.14.0' }, ram: { totalGB: 16 } }),
        scanSillyTavern: async () => ({ ok: true, stPath: '/demo/st', checks: [] }),
        applyOptimizations: async () => ({ ok: true, backupId: 'bk1', summary: { applied: 1, skipped: 0, failed: 0 }, results: [], permanentBackup: fakePermList[0] }),
        restoreBackup: () => ({ ok: true, restoredCount: 1 }),
        listBackups: () => [{ id: 'bk1', fileCount: 1 }],
        listPermanentBackups: () => fakePermList,
    });
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const port = srv.address().port;
    try {
        const applyRes = await (await fetch(`http://127.0.0.1:${port}/api/apply`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: '/demo/st', selectedIds: [] }),
        })).json();
        assert.equal(applyRes.ok, true);
        assert.deepEqual(applyRes.updatedScan?.permanentBackups, fakePermList, 'POST /api/apply must keep permanentBackups inside updatedScan');

        const restoreRes = await (await fetch(`http://127.0.0.1:${port}/api/restore`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: '/demo/st', backupId: 'bk1' }),
        })).json();
        assert.equal(restoreRes.ok, true);
        assert.deepEqual(restoreRes.updatedScan?.permanentBackups, fakePermList, 'POST /api/restore must keep permanentBackups inside updatedScan');
    } finally {
        await new Promise((resolve) => srv.close(resolve));
    }

    const modalsSrc = fs.readFileSync(path.join(ROOT_DIR, 'public/js/modals.mjs'), 'utf8');
    assert.ok(modalsSrc.includes("/api/backups?stPath="), 'openBackupModal must refresh backups from server');
    assert.ok(modalsSrc.includes('skippedOversizedCount'), 'openBackupModal must warn on skipped oversized files');

    // 2. Verify v10.9.4 -> v10.9.5 upgrade on chats.js & script.js across LF and CRLF
    const legacyChatsV1094 = [
        "import fs from 'node:fs';",
        "export const router = express.Router();",
        "function _stRunLargeBackupCopy(directory, name, sourceFilePath) {",
        "    return _stEnqueueChatFileOp(sourceFilePath, async () => {",
        "        await fs.promises.mkdir(directory, { recursive: true });",
        "        await fs.promises.copyFile(sourceFilePath, backupFile);",
        "    });",
        "}",
        "function backupChat(directory, name, data, backupPrefix = 'chat_') {",
        "    try {",
        "        if (_stProcessExiting) {",
        "            tryWriteFileSync(backupFile, data);",
        "        } else {",
        "            fs.promises.mkdir(directory, { recursive: true })",
        "                .then(() => fs.promises.writeFile(backupFile, data, 'utf8'))",
        "                .then(() => {",
        "                    try { removeOldBackups(directory, `${backupPrefix}${name}_`); } catch {}",
        "                    if (!isNaN(maxTotalChatBackups) && maxTotalChatBackups >= 0) {",
        "                        try { removeOldBackups(directory, backupPrefix, maxTotalChatBackups); } catch {}",
        "                    }",
        "                })",
        "                .catch((bkErr) => console.error(`Could not backup chat for ${name}`, bkErr));",
        "        }",
        "    } catch (err) {",
        "        console.error(`Could not backup chat for ${name}`, err);",
        "    }",
        "}",
        "let _stProcessExiting = false;",
        "process.on('exit', () => {",
        "    _stProcessExiting = true;",
        "    for (const func of backupFunctions.values()) {",
        "        func.flush();",
        "    }",
        "    if (typeof _stFlushLargeChatBackupsSync === 'function') _stFlushLargeChatBackupsSync();",
        "});",
        "// buf.indexOf(0x0A, pos) const chatInfoRamCache = new Map() const hotChatJsonCache = new Map()",
        "// caches.chats Math.round(budgetMB * 0.12) _stHasChatZstd _stJsonlFileToJsonArray _stStripMqznOnMsg",
        "// router.post('/st-import-large' router.post('/st-save-stream' await _stScanLargeChatFile(pathToFile",
        "// _stStreamChatGetResponse _stCompactChatArrayInPlace _stNdjsonStripStream _stWriteChatAtomic",
        "// _stFastSearchV52 _stRecentParallelV52 _stFastRenameV52 _stChatBufSendV6 getChatJsonBufCached",
        "// _stSaveSafetyShieldV908 _stSaveSafetyShieldV909 _stReadIoStrictV909 _stSafeCleanupTmpFileV1092",
        "export async function getChatInfo() { chatData.chat_items = isGroup ? itemCounter : (itemCounter - 1); }",
        "function saveFn() {",
        "    _stGuardDestructiveChatSave({});",
        "}",
    ].join('\n');

    const legacyScriptV1094 = [
        "import { tryDeltaSaveChat } from './scripts/st-v8-chat-io.js';",
        "// application/x-ndjson /api/chats/st-save-stream _stSafeGetChatGuard _stO1NdjsonRead",
        "// _stSaveChatCoalesceV61 setTimeout(_stSnapChatSynced, 0) _stStreamSaveScrollAwareV7",
        "// _stChatLoadSaveGuardV7 _stSaveSafetyShieldV908 _stSaveSafetyShieldV909",
        "export async function saveChat() {",
        "    const _stApproxBytes = 0;",
        "    let result;",
        "    if (_stApproxBytes > 64 * 1024 * 1024) {",
        "        result = await _stSendStreamSave();",
        "        if (result.status === 404) {",
        "            result = await _stLegacySave();",
        "        }",
        "    } else {",
        "        try {",
        "            result = await _stLegacySave();",
        "        } catch {",
        "            result = await _stSendStreamSave();",
        "        }",
        "    }",
        "}",
    ].join('\n');

    for (const eol of ['\n', '\r\n']) {
        await withMockStSandbox({ prefix: 'st-p112-upg-' }, async (sb) => {
            sb.write('src/endpoints/chats.js', legacyChatsV1094.replace(/\r?\n/g, eol));
            sb.write('public/script.js', legacyScriptV1094.replace(/\r?\n/g, eol));

            assert.equal(inspectCorePatches(sb.root).chatsStatus, 'needs_patch');
            const appRes = await applyOptimizations(sb.root, 'default-user', ['patch_chats_buffer'], {
                isAndroid: false,
                platform: 'win32',
            });
            assert.equal(appRes.results.find((r) => r.id === 'patch_chats_buffer')?.status, 'applied');

            const chatsPath = path.join(sb.root, 'src/endpoints/chats.js');
            const scriptPath = path.join(sb.root, 'public/script.js');
            const upgChats = fs.readFileSync(chatsPath, 'utf8');
            const upgScript = fs.readFileSync(scriptPath, 'utf8');

            assert.ok(upgChats.includes('_stAtomicBackupV1095'));
            assert.equal(upgChats.includes("fs.promises.writeFile(backupFile, data, 'utf8')"), false);
            assert.equal(upgChats.includes('await fs.promises.copyFile(sourceFilePath, backupFile);'), false);
            assert.ok(upgChats.includes("process.prependListener('SIGINT', _stFlushAllChatBackupsSync)"));
            assert.ok(upgChats.includes("process.prependListener('SIGTERM', _stFlushAllChatBackupsSync)"));
            assert.ok(upgScript.includes('result.status === 413 || result.status >= 500'));
            assert.ok(upgScript.includes('result.status === 404 || result.status === 499 || result.status >= 500'));

            const synC = await syntaxCheckJs(chatsPath);
            const synS = await syntaxCheckJs(scriptPath);
            assert.equal(synC.ok, true, synC.error);
            assert.equal(synS.ok, true, synS.error);

            assert.equal(inspectCorePatches(sb.root).chatsStatus, 'already_applied');
            const app2 = await applyOptimizations(sb.root, 'default-user', ['patch_chats_buffer'], {
                isAndroid: false,
                platform: 'win32',
            });
            assert.equal(app2.results.find((r) => r.id === 'patch_chats_buffer')?.status, 'skipped');
        });
    }
});

// ---------------------------------------------------------------------------
// Property 113 (v10.9.6): Regex Shadow Upgrade Parity, Empty Card Detection & Bug Hunter UI/CDP Hardening
// ---------------------------------------------------------------------------
test('P113 [v10.9.6 Friend Bug Hunter Regression Parity]: detects missing _stRegexShadowFixV107, skips header-only empty Assistant, isolates 3rd-party srcdoc errors & preserves perfMetrics', async () => {
    const { inspectCorePatches } = await import('../modules/core-patch-inspector.mjs');
    const { applyOptimizations } = await import('../modules/patcher.mjs');
    const { syntaxCheckJs } = await import('../modules/patch-primitives.mjs');
    const { scanCharacterCatalog, selectAutoSixCards } = await import('../bug-hunter/card-catalog.mjs');
    const { filterFatalBrowserEvents } = await import('../bug-hunter/cdp-driver.mjs');
    const { writeCardJsonToPng } = await import('../modules/png-utils.mjs');

    const legacyRegexIdx = [
        '// _stRegexVirtV7',
        'function init() {',
        "    container.addEventListener('click', async (e) => {",
        '        const t = e.target instanceof Element ? e.target : null;',
        '        if (!t) return;',
        "        const btn = t.closest('.delete_regex');",
        '        if (btn) console.log(btn);',
        '    });',
        '}',
    ].join('\n');

    for (const eol of ['\n', '\r\n']) {
        await withMockStSandbox({ prefix: 'st-p113-regex-' }, async (sb) => {
            sb.write('public/scripts/extensions/regex/index.js', legacyRegexIdx.replace(/\r?\n/g, eol));

            assert.equal(inspectCorePatches(sb.root).frontendRenderStatus, 'needs_patch');
            const res = await applyOptimizations(sb.root, 'default-user', ['patch_frontend_render_perf'], {
                isAndroid: false,
                platform: 'win32',
            });
            assert.equal(res.results.find((r) => r.id === 'patch_frontend_render_perf')?.status, 'applied');

            const regPath = path.join(sb.root, 'public/scripts/extensions/regex/index.js');
            const upgraded = fs.readFileSync(regPath, 'utf8');
            assert.ok(upgraded.includes('_stRegexShadowFixV107'));
            assert.equal(upgraded.includes('const t = e.target'), false);

            const syn = await syntaxCheckJs(regPath);
            assert.equal(syn.ok, true, syn.error);

            assert.equal(inspectCorePatches(sb.root).frontendRenderStatus, 'already_applied');
            const res2 = await applyOptimizations(sb.root, 'default-user', ['patch_frontend_render_perf'], {
                isAndroid: false,
                platform: 'win32',
            });
            assert.equal(res2.results.find((r) => r.id === 'patch_frontend_render_perf')?.status, 'skipped');
        });
    }

    // Check latestChatHasMessages & autoSix skipping header-only greetingless Assistant card
    await withTempDir('st-p113-cards-', async (tmpDir) => {
        const charsDir = path.join(tmpDir, 'data', 'default-user', 'characters');
        const chatsDir = path.join(tmpDir, 'data', 'default-user', 'chats');
        fs.mkdirSync(charsDir, { recursive: true });
        fs.mkdirSync(path.join(chatsDir, 'Assistant'), { recursive: true });
        fs.mkdirSync(path.join(chatsDir, 'PlayableCard'), { recursive: true });

        const blankPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
        fs.writeFileSync(
            path.join(charsDir, 'Assistant.png'),
            writeCardJsonToPng(blankPng, JSON.stringify({ spec: 'chara_card_v2', data: { name: 'Assistant', first_mes: '' } })),
        );
        fs.writeFileSync(
            path.join(chatsDir, 'Assistant', 'chat1.jsonl'),
            JSON.stringify({ user_name: 'User', character_name: 'Assistant', chat_metadata: {} }) + '\n',
        );
        fs.writeFileSync(
            path.join(charsDir, 'PlayableCard.png'),
            writeCardJsonToPng(blankPng, JSON.stringify({ spec: 'chara_card_v2', data: { name: 'PlayableCard', first_mes: 'Hello!' } })),
        );

        const catalog = scanCharacterCatalog(tmpDir);
        assert.equal(catalog.ok, true);
        const assistant = catalog.cards.find((c) => c.name === 'Assistant');
        assert.equal(assistant?.latestChatHasMessages, false);
        assert.equal(assistant?.hasGreeting, false);
        const lightest = selectAutoSixCards(catalog.cards).find((s) => s.key === 'lightest');
        assert.equal(lightest?.card?.name, 'PlayableCard');
    });

    // Check filterFatalBrowserEvents separates 3rd-party about:srcdoc iframe errors while preserving core & own errors
    const filtered = filterFatalBrowserEvents({
        jsExceptions: [
            'TypeError: Illegal invocation | at ActivityTracker.schedule (about:srcdoc:796:27) @ about:srcdoc:796',
            'TypeError: t is not a function @ http://127.0.0.1:8000/scripts/extensions/regex/index.js:895',
            'TypeError: st-v9-iframe-scheduler boom @ about:srcdoc:10',
        ],
    });
    assert.equal(filtered.thirdPartyIframeJs.length, 1);
    assert.equal(filtered.js.length, 2);

    // Check Scenario 12 / 33 / CDP driver / Bug Hunter UI structural contracts
    const sc12Src = fs.readFileSync(path.join(ROOT_DIR, 'bug-hunter/scenarios/12-st-live-browser-open-card-scroll-and-lag.scenario.mjs'), 'utf8');
    const perfIdx = sc12Src.indexOf('ctx.recordPerfMetrics?.({');
    const assertIdx = sc12Src.indexOf('assert.equal(hardFailures.length, 0');
    assert.ok(perfIdx > 0 && assertIdx > perfIdx, 'Scenario 12 must recordPerfMetrics before asserting hardFailures');

    const sc33Src = fs.readFileSync(path.join(ROOT_DIR, 'bug-hunter/scenarios/33-st-live-ui-card-import-lorebook-link-delete.scenario.mjs'), 'utf8');
    assert.ok(sc33Src.indexOf('ensureRightPanelOpen()') < sc33Src.lastIndexOf("realClick('#delete_button'"));

    const cdpSrc = fs.readFileSync(path.join(ROOT_DIR, 'bug-hunter/cdp-driver.mjs'), 'utf8');
    assert.ok(cdpSrc.includes('async reload('));

    const bhHtml = fs.readFileSync(path.join(ROOT_DIR, 'bug-hunter/public/index.html'), 'utf8');
    assert.ok(bhHtml.includes('button.qmark, .qmark') && bhHtml.includes('padding: 0;'));
});

// ---------------------------------------------------------------------------
// Property 114 (v11.0.0): Clean-Base Re-Apply Engine, Preflight Parity Gate & Cross-Version Matrix
// ---------------------------------------------------------------------------
test('P114 [v11.0.0 Clean-Base Re-Apply, Preflight Parity Gate & Cross-Version Upgrade]: resets via git_head / vault / oldest_backup safely without touching data/, enforces parity, and wires /api/clean-reinstall', async () => {
    const { execFileSync } = await import('node:child_process');
    const {
        isSafeCoreCodeRelPath,
        resolveCleanCoreSource,
        prepareCleanCoreFiles,
        VANILLA_BASELINE_DIR,
    } = await import('../modules/vanilla-baseline.mjs');
    const { applyOptimizations } = await import('../modules/patcher.mjs');
    const { restoreBackup } = await import('../modules/patch-primitives.mjs');
    const { inspectCorePatches } = await import('../modules/core-patch-inspector.mjs');
    const { runDryRunPreflight } = await import('../modules/preflight-engine.mjs');
    const { createOptimizerServer } = await import('../modules/optimizer-controller.mjs');

    // 0. Core path safety boundary (never touch data/, backups/, third-party exts, or sidecars)
    assert.equal(isSafeCoreCodeRelPath('server.js'), true);
    assert.equal(isSafeCoreCodeRelPath('public/script.js'), true);
    assert.equal(isSafeCoreCodeRelPath('src/endpoints/chats.js'), true);
    assert.equal(isSafeCoreCodeRelPath('data/default-user/settings.json'), false);
    assert.equal(isSafeCoreCodeRelPath('data/default-user/chats/Hero/chat.jsonl'), false);
    assert.equal(isSafeCoreCodeRelPath('_st_permanent_backups/123/settings.json'), false);
    assert.equal(isSafeCoreCodeRelPath('public/scripts/extensions/third-party/st-chatu8/index.js'), false);
    assert.equal(isSafeCoreCodeRelPath('public/scripts/st-v8-sw.js'), false);

    // 1. GitHeadAdapter: upgrade legacy mutated file cleanly back through git HEAD -> latest + byte-exact rollback
    const vanillaRegex = [
        'function setMoveButtonsVisibility() {',
        "    const hasGlobalScripts = $('#saved_regex_scripts .regex-script-label:has(.regex_bulk_checkbox:checked)').length > 0;",
        "    const hasScopedScripts = $('#saved_scoped_scripts .regex-script-label:has(.regex_bulk_checkbox:checked)').length > 0;",
        "    const hasPresetScripts = $('#saved_preset_scripts .regex-script-label:has(.regex_bulk_checkbox:checked)').length > 0;",
        "    $('#bulk_regex_move_to_global').toggle(hasScopedScripts || hasPresetScripts);",
        "    $('#bulk_regex_move_to_scoped').toggle(hasGlobalScripts || hasPresetScripts);",
        "    $('#bulk_regex_move_to_preset').toggle(hasGlobalScripts || hasScopedScripts);",
        '}',
        'async function loadRegexScripts() {',
        "    $('#saved_regex_scripts').empty();",
        "    $('#saved_scoped_scripts').empty();",
        "    $('#saved_preset_scripts').empty();",
        '    setToggleAllIcon(false);',
        "    $('#regex_scoped_toggle').prop('checked', isScopedScriptsAllowed(characters?.[this_chid]));",
        "    $('#regex_preset_toggle').prop('checked', isPresetScriptsAllowed(getCurrentPresetAPI(), getCurrentPresetName()));",
        '',
        '    setMoveButtonsVisibility();',
        '}',
        'function getSelectedScripts() {',
        '    const scripts = getRegexScripts();',
        "    const selector = '#regex_container .regex-script-label:has(.regex_bulk_checkbox:checked)';",
        '    const selectedIds = Array.from(document.querySelectorAll(selector))',
        "        .map(e => e.getAttribute('id'))",
        '        .filter(id => id);',
        '    return scripts.filter(script => selectedIds.includes(script.id));',
        '}',
        "    $('#bulk_select_all_toggle').on('click', async function () {",
        "        const checkboxes = $('#regex_container .regex_bulk_checkbox');",
        '        if (checkboxes.length === 0) {',
        '            return;',
        '        }',
        '',
        "        const allAreChecked = checkboxes.length === checkboxes.filter(':checked').length;",
        '        const newState = !allAreChecked; // true if we just checked all, false if we just unchecked all',
        '',
        "        checkboxes.prop('checked', newState);",
        '        setToggleAllIcon(newState);',
        '        setMoveButtonsVisibility();',
        '    });',
        '    for (const { selector, setter, getter } of sortableDatas) {',
        '        // @ts-ignore',
        '        $(selector).sortable({',
        '            delay: getSortableDelay(),',
        "            handle: '.drag-handle',",
        '            stop: async function () {',
        '                const oldScripts = getter();',
        '                const newScripts = [];',
        '                $(selector).children().each(function () {',
        "                    const id = $(this).attr('id');",
        '                    const existingScript = oldScripts.find((e) => e.id === id);',
        '                    if (existingScript) {',
        '                        newScripts.push(existingScript);',
        '                    }',
        '                });',
        '',
        '                await setter(newScripts);',
        '                saveSettingsDebounced();',
        '',
        '                console.debug(`Regex scripts in ${selector} reordered`);',
        '                await reloadCurrentChat();',
        '                await loadRegexScripts();',
        '            },',
        '        });',
        '    }',
    ].join('\n');

    await withMockStSandbox({ prefix: 'st-p114-git-' }, async (sb) => {
        sb.write('public/scripts/extensions/regex/index.js', vanillaRegex);
        sb.write('data/default-user/chats/Hero/save.jsonl', '{"user_name":"User"}\n{"mes":"keep me 100%"}\n');
        execFileSync('git', ['init'], { cwd: sb.root, windowsHide: true, stdio: 'ignore' });
        execFileSync('git', ['config', 'user.email', 'test@local'], { cwd: sb.root, windowsHide: true, stdio: 'ignore' });
        execFileSync('git', ['config', 'user.name', 'Test'], { cwd: sb.root, windowsHide: true, stdio: 'ignore' });
        execFileSync('git', ['add', 'server.js', 'public/scripts/extensions/regex/index.js'], { cwd: sb.root, windowsHide: true, stdio: 'ignore' });
        execFileSync('git', ['commit', '-m', 'vanilla'], { cwd: sb.root, windowsHide: true, stdio: 'ignore' });

        // Simulate a corrupted / ancient ST-LagFix v7 patched file on disk that lacks _stRegexShadowFixV107 and mangled anchors
        const mangledLegacyV7 = '// _stRegexVirtV7 mangled v7 custom\nfunction brokenLegacy() { return 1; }\n';
        sb.write('public/scripts/extensions/regex/index.js', mangledLegacyV7);
        assert.equal(inspectCorePatches(sb.root).frontendRenderStatus, 'needs_patch');

        const appRes = await applyOptimizations(sb.root, 'default-user', ['patch_frontend_render_perf'], {
            isAndroid: false,
            platform: 'win32',
        });
        assert.equal(appRes.ok, true);
        assert.equal(appRes.results.find((r) => r.id === 'patch_frontend_render_perf')?.status, 'applied');
        assert.equal(appRes.cleanBaseReport?.counts?.reset, 1);
        assert.equal(appRes.cleanBaseReport?.resetFiles?.[0]?.source, 'git_head');
        assert.equal(inspectCorePatches(sb.root).frontendRenderStatus, 'already_applied');
        assert.equal(fs.readFileSync(path.join(sb.root, 'data/default-user/chats/Hero/save.jsonl'), 'utf8'), '{"user_name":"User"}\n{"mes":"keep me 100%"}\n');

        // Rollback restores exact pre-upgrade mangledLegacyV7 byte-for-byte
        const rb = restoreBackup(sb.root, appRes.backupId);
        assert.equal(rb.ok, true);
        assert.equal(fs.readFileSync(path.join(sb.root, 'public/scripts/extensions/regex/index.js'), 'utf8'), mangledLegacyV7);
    });

    // 2. BaselineVaultAdapter + ST .zip update safety + OldestBackupHarvester
    await withMockStSandbox({ prefix: 'st-p114-vault-' }, async (sb) => {
        sb.write('public/scripts/extensions/regex/index.js', 'function vanillaV1() { return 1; }\n');
        const prep1 = prepareCleanCoreFiles({ targetRoot: sb.root, relPaths: ['public/scripts/extensions/regex/index.js'] });
        assert.equal(prep1.counts.alreadyClean, 1);
        assert.equal(fs.existsSync(path.join(sb.root, VANILLA_BASELINE_DIR, 'files/public/scripts/extensions/regex/index.js')), true);

        // Mutate file with ST-LagFix marker -> resolves from vanilla_vault
        sb.write('public/scripts/extensions/regex/index.js', '// _stLegacyMarker\nfunction patched() {}\n');
        const rVault = resolveCleanCoreSource(sb.root, 'public/scripts/extensions/regex/index.js');
        assert.equal(rVault.ok, true);
        assert.equal(rVault.source, 'vanilla_vault');
        assert.equal(rVault.content, 'function vanillaV1() { return 1; }\n');

        // User extracts a newer unpatched ST .zip -> resolves disk_unpatched & refreshes vault (never downgrades!)
        sb.write('public/scripts/extensions/regex/index.js', 'function vanillaV2_newST() { return 2; }\n');
        const rNewZip = resolveCleanCoreSource(sb.root, 'public/scripts/extensions/regex/index.js');
        assert.equal(rNewZip.ok, true);
        assert.equal(rNewZip.source, 'disk_unpatched');
        assert.equal(fs.readFileSync(path.join(sb.root, VANILLA_BASELINE_DIR, 'files/public/scripts/extensions/regex/index.js'), 'utf8'), 'function vanillaV2_newST() { return 2; }\n');

        // Remove vault and place 2 backups (older=clean, newer=patched) -> OldestBackupHarvester finds oldest clean copy
        fs.rmSync(path.join(sb.root, VANILLA_BASELINE_DIR), { recursive: true, force: true });
        sb.write('public/scripts/extensions/regex/index.js', '// _stLegacyMarker\nfunction cur() {}\n');
        sb.write('_st_optimizer_backups/20261201-010000-000/files/public/scripts/extensions/regex/index.js', 'function oldestCleanFromBackup() {}\n');
        sb.write('_st_optimizer_backups/20261210-010000-000/files/public/scripts/extensions/regex/index.js', '// _stNewerMarker\nfunction newerPatchedBackup() {}\n');
        const rOldBk = resolveCleanCoreSource(sb.root, 'public/scripts/extensions/regex/index.js');
        assert.equal(rOldBk.ok, true);
        assert.equal(rOldBk.source, 'oldest_backup');
        assert.equal(rOldBk.content, 'function oldestCleanFromBackup() {}\n');
    });

    // 3. Preflight Parity Gate & Zero Fake-skipped
    await withMockStSandbox({ prefix: 'st-p114-parity-' }, async (sb) => {
        // Wave 1 syncFlush drift on custom/mangled script.js without baseline cannot pretend green/skipped
        sb.write('public/scripts/world-info.js', 'export async function updateWorldInfoList() { /* mismatched */ }\n');
        const preRes = await runDryRunPreflight(sb.root, 'default-user', ['patch_worldinfo_perf'], { cleanBaseUpgrade: false });
        assert.equal(preRes.status, 'yellow');
        assert.ok(preRes.summary.incompatible >= 1 || preRes.parityFailures.length >= 1, 'Preflight Parity Gate must flag incompatible/unapplied patch');
        assert.equal(preRes.items.find((i) => i.id === 'patch_worldinfo_perf')?.status, 'incompatible');
    });

    // 4. POST /api/clean-reinstall + UI wiring contract
    const fakePerm = [{ id: '20261215-200000-001', totalMB: 5, fileCount: 3, capMB: 500 }];
    const srv = createOptimizerServer({
        getSystemInfo: async () => ({ isAndroid: false, platform: 'win32', disks: [], node: { version: 'v26.14.0' }, ram: { totalGB: 16 } }),
        scanSillyTavern: async () => ({ ok: true, stPath: '/demo/st', checks: [] }),
        cleanReinstallOptimizations: async () => ({
            ok: true,
            backupId: 'bk_clean',
            cleanBaseReport: { counts: { reset: 5, fallback: 0, alreadyClean: 2 } },
            summary: { applied: 5, skipped: 0, incompatible: 0, failed: 0 },
            results: [{ id: 'patch_frontend_render_perf', status: 'applied', message: 'Clean OK' }],
            permanentBackup: fakePerm[0],
        }),
        listBackups: () => [{ id: 'bk_clean', fileCount: 5 }],
        listPermanentBackups: () => fakePerm,
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    try {
        const res = await (await fetch(`http://127.0.0.1:${srv.address().port}/api/clean-reinstall`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: '/demo/st' }),
        })).json();
        assert.equal(res.ok, true);
        assert.equal(res.cleanBaseReport?.counts?.reset, 5);
        assert.deepEqual(res.updatedScan?.permanentBackups, fakePerm);
    } finally {
        try { srv.closeAllConnections?.(); } catch {}
        await new Promise((r) => srv.close(r));
    }

    const optHtml = fs.readFileSync(path.join(ROOT_DIR, 'public/index.html'), 'utf8');
    const mainJs = fs.readFileSync(path.join(ROOT_DIR, 'public/js/main.mjs'), 'utf8');
    assert.ok(optHtml.includes('id="btnCleanReinstall"'));
    assert.ok(mainJs.includes("'/api/clean-reinstall'") && mainJs.includes('btnCleanReinstall'));
});

// ---------------------------------------------------------------------------
// Property 115 (v11.1.0): Windows .git Extension Delete Fix + Single-Source CorePatchSpecs + Sidecar Helper
// ---------------------------------------------------------------------------
test('P115 [v11.1.0 Windows Extension Delete Fix & Wave 2 Architecture]: upgrades _stSafeExtDeleteV111 cleanly, deletes read-only .git trees, and unifies sidecars & specs', async () => {
    const {
        CORE_PATCH_SIDECARS,
        CORE_HOOK_PREDICATES,
        arePatchSidecarsUpToDate,
        isCoreHookApplied,
        needsSafeExtDeletePatch,
    } = await import('../modules/core-patch-specs.mjs');
    const {
        PATCH_REGISTRY_MAP,
        PATCH_INSPECTOR_STATUS_KEY,
        getPatchDescriptor,
    } = await import('../modules/patch-registry.mjs');
    const { BackupSession, deployTemplateSidecars, readTemplateText, syntaxCheckJs } = await import('../modules/patch-primitives.mjs');
    const { inspectCorePatches, sidecarUpToDate } = await import('../modules/core-patch-inspector.mjs');
    const { applyOptimizations } = await import('../modules/patcher.mjs');

    const vanillaExtJs = [
        "import fs from 'node:fs';",
        "import path from 'node:path';",
        "import express from 'express';",
        "export const router = express.Router();",
        "router.post('/delete', async (request, response) => {",
        "    try {",
        "        const extensionPath = request.body.extensionPath;",
        "        await fs.promises.rm(extensionPath, { recursive: true });",
        "        return response.send('ok');",
        "    } catch (error) {",
        "        return response.status(500).send('Internal Server Error');",
        "    }",
        "});",
        "router.get('/discover', function (request, response) {",
        "    // Get all folders in system extensions folder, excluding third-party",
        "    const builtInExtensions = fs",
        "        .readdirSync(PUBLIC_DIRECTORIES.extensions)",
        "        .filter(f => fs.statSync(path.join(PUBLIC_DIRECTORIES.extensions, f)).isDirectory())",
        "        .filter(f => f !== 'third-party')",
        "        .filter(f => hasManifest(PUBLIC_DIRECTORIES.extensions, f))",
        "        .map(f => ({ type: 'system', name: f }));",
        "",
        "    // Get all folders in local extensions folder",
        "    const userExtensions = fs",
        "        .readdirSync(path.join(request.user.directories.extensions))",
        "        .filter(f => fs.statSync(path.join(request.user.directories.extensions, f)).isDirectory())",
        "        .filter(f => hasManifest(request.user.directories.extensions, f))",
        "        .map(f => ({ type: 'local', name: `third-party/${f}` }));",
        "",
        "    // Get all folders in global extensions folder",
        "    // In case of a conflict, the extension will be loaded from the user folder",
        "    const globalExtensions = fs",
        "        .readdirSync(PUBLIC_DIRECTORIES.globalExtensions)",
        "        .filter(f => fs.statSync(path.join(PUBLIC_DIRECTORIES.globalExtensions, f)).isDirectory())",
        "        .filter(f => hasManifest(PUBLIC_DIRECTORIES.globalExtensions, f))",
        "        .map(f => ({ type: 'global', name: `third-party/${f}` }))",
        "        .filter(f => !userExtensions.some(e => e.name === f.name));",
        "    return response.send({ builtInExtensions, userExtensions, globalExtensions });",
        "});",
    ].join('\n');

    // 1. Vanilla LF & CRLF + legacy upgrade (_stFastDiscoverV52 already present without _stSafeExtDeleteV111) + minimal fixture without /delete
    for (const usesCrlf of [false, true]) {
        await withMockStSandbox({ prefix: 'st-p115-ext-' }, async (sb) => {
            const payload = usesCrlf ? vanillaExtJs.replace(/\n/g, '\r\n') : vanillaExtJs;
            sb.write('src/endpoints/extensions.js', payload);
            assert.equal(inspectCorePatches(sb.root, false, 'win32').miscStatus, 'needs_patch');

            const res1 = await applyOptimizations(sb.root, 'default-user', ['patch_server_misc'], { isAndroid: false, platform: 'win32' });
            assert.equal(res1.results.find((r) => r.id === 'patch_server_misc')?.status, 'applied');
            assert.equal(inspectCorePatches(sb.root, false, 'win32').miscStatus, 'already_applied');
            const patched = fs.readFileSync(path.join(sb.root, 'src/endpoints/extensions.js'), 'utf8');
            assert.ok(patched.includes('_stSafeExtDeleteV111'));
            assert.equal(patched.includes('_stFastDiscoverV52'), false);
            assert.equal(needsSafeExtDeletePatch(patched), false);
            assert.equal(isCoreHookApplied('patch_server_misc', 'src/endpoints/extensions.js', patched), true);

            const legacyV110 = [
                "import fs from 'node:fs';",
                "import path from 'node:path';",
                "import express from 'express';",
                "export const router = express.Router();",
                "router.post('/delete', async (request, response) => {",
                "    const extensionPath = request.body.extensionPath;",
                "    await fs.promises.rm(extensionPath, { recursive: true });",
                "});",
                "router.get('/discover', () => { /* _stFastDiscoverV52 */ });",
            ].join(usesCrlf ? '\r\n' : '\n');
            sb.write('src/endpoints/extensions.js', legacyV110);
            assert.equal(needsSafeExtDeletePatch(legacyV110), true);
            assert.equal(inspectCorePatches(sb.root, false, 'win32').miscStatus, 'needs_patch');

            const res2 = await applyOptimizations(sb.root, 'default-user', ['patch_server_misc'], { isAndroid: false, platform: 'win32' });
            assert.equal(res2.results.find((r) => r.id === 'patch_server_misc')?.status, 'applied');
            assert.equal(inspectCorePatches(sb.root, false, 'win32').miscStatus, 'already_applied');

            const extTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p115-ro-git-'));
            try {
                const packDir = path.join(extTmp, '.git', 'objects', 'pack');
                fs.mkdirSync(packDir, { recursive: true });
                const packFile = path.join(packDir, 'pack-readonly.pack');
                fs.writeFileSync(packFile, 'pack-bytes', 'utf8');
                fs.chmodSync(packFile, 0o444);

                const patchedSrc = fs.readFileSync(path.join(sb.root, 'src/endpoints/extensions.js'), 'utf8');
                const mBlock = patchedSrc.match(/\/\/ \[ST-LagFix v11\.1\.0\] _stSafeExtDeleteV111[\s\S]*?throw rmErr;\s*\r?\n\s*\}\s*\r?\n\s*\}/);
                assert.ok(mBlock, 'Must find complete _stSafeExtDeleteV111 try/catch block in extensions.js');
                const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
                const runDelete = new AsyncFn('fs', 'path', 'extensionPath', mBlock[0]);
                await runDelete(fs, path, extTmp);
                assert.equal(fs.existsSync(extTmp), false, '_stSafeExtDeleteV111 must delete read-only .git tree completely');
            } finally {
                if (fs.existsSync(extTmp)) fs.rmSync(extTmp, { recursive: true, force: true });
            }

            sb.write('src/endpoints/extensions.js', "router.post('/delete', async () => { /* _stSafeExtDeleteV111 */ });\n");
            assert.equal(inspectCorePatches(sb.root, false, 'win32').miscStatus, 'already_applied');
            sb.write('src/endpoints/extensions.js', "router.get('/discover', () => { /* _stFastDiscoverV52 */ });\n");
            assert.equal(isCoreHookApplied('patch_server_misc', 'src/endpoints/extensions.js', sb.read('src/endpoints/extensions.js')), false);
        });
    }

    // 2. Single Source of Truth parity: CORE_PATCH_SIDECARS + CORE_HOOK_PREDICATES + extracted PNG templates + deployTemplateSidecars
    for (const [patchId, entries] of Object.entries(CORE_PATCH_SIDECARS)) {
        assert.ok(PATCH_REGISTRY_MAP.has(patchId), `CORE_PATCH_SIDECARS id ${patchId} missing from PATCH_REGISTRY`);
        assert.ok(PATCH_INSPECTOR_STATUS_KEY[patchId], `CORE_PATCH_SIDECARS id ${patchId} missing from PATCH_INSPECTOR_STATUS_KEY`);
        for (const [tplRel] of entries) {
            const tplAbs = path.join(ROOT_DIR, tplRel);
            assert.equal(fs.existsSync(tplAbs), true, `Missing shipped template ${tplRel} for ${patchId}`);
            if (tplRel.endsWith('.js') || tplRel.endsWith('.mjs')) {
                const chk = await syntaxCheckJs(tplAbs);
                assert.equal(chk.ok, true, `Template syntax failed (${tplRel}): ${chk.error || ''}`);
            }
        }
    }
    for (const pngTpl of ['templates/st-png-encode.js', 'templates/st-character-card-parser.js', 'templates/st-card-worker.js']) {
        assert.ok(readTemplateText(pngTpl)?.length > 200, `Missing extracted PNG template ${pngTpl}`);
        const chk = await syntaxCheckJs(path.join(ROOT_DIR, pngTpl));
        assert.equal(chk.ok, true, `PNG template syntax failed (${pngTpl}): ${chk.error || ''}`);
    }
    assert.deepEqual(getPatchDescriptor('patch_png_workers')?.sidecars, ['templates/st-card-worker.js']);
    for (const key of Object.keys(CORE_HOOK_PREDICATES)) {
        const [patchId] = key.split('::');
        assert.ok(PATCH_REGISTRY_MAP.has(patchId), `Unknown patchId in CORE_HOOK_PREDICATES: ${patchId}`);
    }

    // deployTemplateSidecars idempotency & reverse rollback on syntax error
    await withMockStSandbox({ prefix: 'st-p115-deploy-' }, async (sb) => {
        const customOpt = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p115-opt-'));
        try {
            fs.mkdirSync(path.join(customOpt, 'templates'), { recursive: true });
            fs.writeFileSync(path.join(customOpt, 'templates/good.js'), 'export const OK = 1;\n', 'utf8');
            fs.writeFileSync(path.join(customOpt, 'templates/bad.js'), 'export const BROKEN = (;\n', 'utf8');
            sb.write('public/scripts/existing.js', 'export const ORIG = 42;\n');

            const bk1 = new BackupSession(sb.root, 'default-user', ['test']);
            const d1 = await deployTemplateSidecars(sb.root, bk1, [['templates/good.js', 'public/scripts/new-good.js', 'Good']], { optRootDir: customOpt });
            assert.equal(d1.ok, true);
            assert.equal(d1.changedCount, 1);

            const d2 = await deployTemplateSidecars(sb.root, bk1, [['templates/good.js', 'public/scripts/new-good.js', 'Good']], { optRootDir: customOpt });
            assert.equal(d2.ok, true);
            assert.equal(d2.changedCount, 0);

            const bk2 = new BackupSession(sb.root, 'default-user', ['test']);
            const dFail = await deployTemplateSidecars(sb.root, bk2, [
                ['templates/good.js', 'public/scripts/existing.js', 'Existing'],
                ['templates/bad.js', 'public/scripts/new-bad.js', 'Bad'],
            ], { optRootDir: customOpt });
            assert.equal(dFail.ok, false);
            assert.equal(fs.readFileSync(path.join(sb.root, 'public/scripts/existing.js'), 'utf8'), 'export const ORIG = 42;\n');
            assert.equal(fs.existsSync(path.join(sb.root, 'public/scripts/new-bad.js')), false);

            // Check Scenario 39 still deploys & uses scaleTimeout cleanly
            const sc39 = fs.readFileSync(path.join(ROOT_DIR, 'bug-hunter/scenarios/39-st-live-ui-extension-install-update-delete.scenario.mjs'), 'utf8');
            assert.ok(sc39.includes('_t(') && sc39.includes('setTimeout((r) => setTimeout(r, 450)') === false);
            assert.ok(sc39.includes('setTimeout(r, 450)'));
        } finally {
            fs.rmSync(customOpt, { recursive: true, force: true });
        }
    });

    // Sanity check arePatchSidecarsUpToDate helper parity
    await withMockStSandbox({ prefix: 'st-p115-up2date-' }, async (sb) => {
        const bk = new BackupSession(sb.root, 'default-user', ['patch_png_workers']);
        const dep = await deployTemplateSidecars(sb.root, bk, CORE_PATCH_SIDECARS.patch_png_workers);
        assert.equal(dep.ok, true);
        const readRel = (rel) => (fs.existsSync(path.join(sb.root, rel)) ? fs.readFileSync(path.join(sb.root, rel), 'utf8') : null);
        assert.equal(arePatchSidecarsUpToDate('patch_png_workers', readRel, sidecarUpToDate), true);
    });
});

// ---------------------------------------------------------------------------
// Property 116 (v11.2.0): Fix HTTP 499 EOF Stream Save, Windows Rename EPERM, Sync readFirstLine & JSONL Format Repair
// ---------------------------------------------------------------------------
test('P116 [v11.2.0 Stream 499 Fix, Win Rename Resilience, Sync readFirstLine & Format Repair]: fixes all save paths & repairs corrupt .jsonl safely', async () => {
    const readline = await import('node:readline');
    const { applyOptimizations } = await import('../modules/patcher.mjs');
    const { inspectCorePatches } = await import('../modules/core-patch-inspector.mjs');
    const { repairChatJsonlFormat } = await import('../modules/chat-cleaner.mjs');
    const { createOptimizerController } = await import('../modules/optimizer-controller.mjs');

    // 1. Patcher & Inspector parity when upgrading from v11.1.0 chats.js + script.js + util.js (both LF and CRLF)
    const legacyV111ChatsJs = [
        "import fs from 'node:fs';",
        "import os from 'node:os';",
        "import zlib from 'node:zlib';",
        "import readline from 'node:readline';",
        "export const router = express.Router();",
        "const chatInfoRamCache = new Map();",
        "const CHAT_INFO_CACHE_MAX = 4000;",
        "const hotChatJsonCache = new Map();",
        "const _stHasChatZstd = true;",
        "const _stSaveSafetyShieldV908 = true;",
        "const _stSaveSafetyShieldV909 = true;",
        "const _stReadIoStrictV909 = true;",
        "const _stChatBufSendV6 = true;",
        "const _stFastSearchV52 = true;",
        "const _stRecentParallelV52 = true;",
        "function _stCompactChatArrayInPlace() {}",
        "function _stNdjsonStripStream() {}",
        "function _stJsonlFileToJsonArray() {}",
        "function _stStripMqznOnMsg() {}",
        "function _stScanLargeChatFile() {}",
        "function _stStreamChatGetResponse() {}",
        "function getChatJsonBufCached() {}",
        "let _stProcessExiting = false;",
        "process.on('exit', () => {});",
        "process.prependListener('SIGINT', _stFlushAllChatBackupsSync);",
        "(globalThis.__ST_SERVER_RAM_BUS__ ||= { caches: {} }).caches.chats = { budget: Math.round(budgetMB * 0.12) };",
        "const _stChatWriteQueues = new Map();",
        "function _stEnqueueChatFileOp(filePath, taskFn) {",
        "    const prev = _stChatWriteQueues.get(filePath) || Promise.resolve();",
        "    const next = prev.catch(() => {}).then(taskFn);",
        "    _stChatWriteQueues.set(filePath, next);",
        "    next.finally(() => {",
        "        if (_stChatWriteQueues.get(filePath) === next) _stChatWriteQueues.delete(filePath);",
        "    }).catch(() => {});",
        "    return next;",
        "}",
        "function _stWriteChatAtomic(filePath, jsonlData) {",
        "    return _stEnqueueChatFileOp(filePath, async () => {",
        "        const tmpPath = filePath + '.sttmp';",
        "        await fs.promises.writeFile(tmpPath, jsonlData, 'utf8');",
        "        await fs.promises.rename(tmpPath, filePath);",
        "    });",
        "}",
        "function _stSendChatJsonBufFast() {}",
        "export async function getChatInfo() {",
        "    buf.indexOf(0x0A, pos);",
        "    chatData.chat_items = isGroup ? itemCounter : (itemCounter - 1);",
        "    await _stScanLargeChatFile(pathToFile);",
        "}",
        "router.post('/st-import-large', async () => {});",
        "// [ST-LagFix v9.0.9] Lossless streaming NDJSON save route (_stSaveSafetyShieldV908 _stSaveSafetyShieldV909)",
        "router.post('/st-save-stream', async function (request, response) {",
        "    try { request.setTimeout(0); } catch {}",
        "    try { response.setTimeout(0); } catch {}",
        "    const rawAvatar = String(request.query.avatar_url || '').trim();",
        "    if (!rawAvatar || rawAvatar.includes('..') || rawAvatar.includes('/') || rawAvatar.includes('\\\\') || path.basename(rawAvatar) !== rawAvatar) {",
        "        return response.status(400).json({ error: 'Invalid avatar_url' });",
        "    }",
        "    const cardName = rawAvatar.replace(/\\.png$/i, '');",
        "    const rawFile = String(request.query.file_name || '').trim();",
        "    const safeFile = sanitize(rawFile.replace(/\\.jsonl$/i, '') + '.jsonl');",
        "    const dirPath = path.join(request.user.directories.chats, cardName);",
        "    const chatFilePath = path.join(dirPath, safeFile);",
        "    if (!isPathUnderParent(request.user.directories.chats, chatFilePath)) return response.sendStatus(400);",
        "    fs.mkdirSync(dirPath, { recursive: true });",
        "    const force = request.query.force === '1' || request.query.force === 'true';",
        "    let tmpSave = chatFilePath + '.stsave.' + process.pid + '.' + Date.now() + '.tmp';",
        "    let rl = null;",
        "    let fh = null;",
        "    const writeBuf = [];",
        "    let writeBufBytes = 0;",
        "    const flushBuf = async () => {",
        "        if (!fh || writeBuf.length === 0) return;",
        "        const data = Buffer.concat(writeBuf); writeBuf.length = 0; writeBufBytes = 0;",
        "        let offset = 0;",
        "        while (offset < data.length) { const { bytesWritten } = await fh.write(data, offset, data.length - offset); offset += bytesWritten; }",
        "    };",
        "    let lineIdx = 0; let writtenBytes = 0; let firstMsgObj = null; let savedHeaderSlug; let abortedIntegrity = false; let clientAborted = false;",
        "    const onReqAbort = () => { clientAborted = true; };",
        "    request.on('aborted', onReqAbort);",
        "    try {",
        "        fh = await fs.promises.open(tmpSave, 'w');",
        "        if (clientAborted || request.aborted || request.destroyed) {",
        "            if (!response.headersSent && !response.writableEnded) {",
        "                try { response.status(499).json({ error: 'Client aborted chat stream' }); } catch {}",
        "            }",
        "            return;",
        "        }",
        "        rl = readline.createInterface({ input: request, crlfDelay: Infinity });",
        "        for await (const line of rl) {",
        "            if (!line || !line.trim()) continue;",
        "            let outLine = line;",
        "            if (lineIdx === 0) {",
        "                let headerObj = JSON.parse(line);",
        "                const slug = headerObj?.chat_metadata?.integrity;",
        "                savedHeaderSlug = slug;",
        "                if (checkIntegrity && !force && !(await checkChatIntegrity(chatFilePath, slug))) {",
        "                    abortedIntegrity = true; rl.close(); return response.status(400).json({ error: 'integrity' });",
        "                }",
        "                const _stVarFw = sanitizeChatHeaderVariables(headerObj, 'c', {});",
        "                if (_stVarFw?.strippedKeys?.length > 0) outLine = JSON.stringify(headerObj);",
        "            } else if (lineIdx === 1) {",
        "                try { firstMsgObj = JSON.parse(line); } catch {}",
        "            }",
        "            const chunkBuf = Buffer.from((lineIdx === 0 ? '' : '\\n') + outLine, 'utf8');",
        "            writtenBytes += chunkBuf.length; writeBuf.push(chunkBuf); writeBufBytes += chunkBuf.length;",
        "            if (writeBufBytes >= 1024 * 1024) await flushBuf();",
        "            lineIdx++;",
        "        }",
        "        if (abortedIntegrity) return;",
        "        if (clientAborted || request.aborted || request.destroyed || !request.complete) {",
        "            return response.status(499).json({ error: 'Client aborted chat stream' });",
        "        }",
        "        await flushBuf(); await fh.close(); fh = null;",
        "        await _stEnqueueChatFileOp(chatFilePath, async () => {",
        "            _stGuardDestructiveChatSave({ filePath: chatFilePath });",
        "            await fs.promises.rename(tmpSave, chatFilePath); tmpSave = '';",
        "        });",
        "        invalidateChatRamCaches(chatFilePath);",
        "        _stBackupLargeChatAsync(request.user.directories.backups, cardName, chatFilePath, throttleInterval);",
        "        return response.json({ ok: true, streamed: true, bytes: writtenBytes, lines: lineIdx });",
        "    } catch (err) {",
        "        return response.status(500).json({ error: err.message });",
        "    } finally {",
        "        // _stSafeCleanupTmpFileV1092",
        "        try { request.off('aborted', onReqAbort); } catch {}",
        "        if (rl) { try { rl.close(); } catch {} }",
        "        if (fh) { try { await fh.close(); } catch {} }",
        "        if (tmpSave) { try { await fs.promises.unlink(tmpSave); } catch {} }",
        "    }",
        "});",
        "router.post('/save', async () => {",
        "    _stGuardDestructiveChatSave({ filePath });",
        "});",
        "router.post('/rename', async () => {",
        "        // [ST-LagFix v5.2.0] _stFastRenameV52",
        "        try {",
        "            await fs.promises.rename(pathToOriginalFile, pathToRenamedFile);",
        "        } catch (_rnErr) {",
        "            if (_rnErr && _rnErr.code === 'EXDEV') {",
        "                await fs.promises.copyFile(pathToOriginalFile, pathToRenamedFile);",
        "                await fs.promises.unlink(pathToOriginalFile);",
        "            } else {",
        "                throw _rnErr;",
        "            }",
        "        }",
        "});",
    ].join('\n');

    const legacyV111ScriptJs = [
        "const _stSafeGetChatGuard = true;",
        "const _stO1NdjsonRead = true;",
        "const _stSaveChatCoalesceV61 = true;",
        "const _stStreamSaveScrollAwareV7 = true;",
        "const _stChatLoadSaveGuardV7 = true;",
        "const _stSaveSafetyShieldV908 = true;",
        "const _stSaveSafetyShieldV909 = true;",
        "const _ct = 'application/x-ndjson';",
        "const _ep = '/api/chats/st-save-stream';",
        "setTimeout(_stSnapChatSynced, 0);",
        "export async function saveChat() {",
        "        if (_stApproxBytes > 64 * 1024 * 1024) {",
        "            result = await _stSendStreamSave();",
        "            if (result && (result.status === 404 || result.status >= 500)) {",
        "                try {",
        "                    const _fb = await _stLegacySave();",
        "                    if (_fb && (_fb.ok || _fb.status === 400)) result = _fb;",
        "                } catch {}",
        "            }",
        "        } else {",
        "            try {",
        "                result = await _stLegacySave();",
        "                if (result && (result.status === 413 || result.status >= 500)) {",
        "                    try {",
        "                        const _fb = await _stSendStreamSave();",
        "                        if (_fb && (_fb.ok || _fb.status === 400)) result = _fb;",
        "                    } catch {}",
        "                }",
        "            } catch {",
        "                result = await _stSendStreamSave();",
        "            }",
        "        }",
        "}",
    ].join('\n');

    const legacyV111UtilJs = [
        "import fs from 'node:fs';",
        "import readline from 'node:readline';",
        "const _stO1LruMapV52 = true;",
        "const _stFastBackupPruneV52 = true;",
        "const _stFastGitVersionV7 = true;",
        "export class MemoryLimitedMap {}",
        "export function removeOldBackups() {}",
        "export function readFirstLine(filePath) {",
        "    const stream = fs.createReadStream(filePath, { encoding: 'utf8' });",
        "    const rl = readline.createInterface({ input: stream });",
        "    return new Promise((resolve, reject) => {",
        "        let resolved = false;",
        "        rl.on('line', line => {",
        "            resolved = true;",
        "            rl.close();",
        "            stream.close();",
        "            resolve(line);",
        "        });",
        "        rl.on('error', error => { resolved = true; reject(error); });",
        "        stream.on('end', () => { if (!resolved) { resolved = true; resolve(''); } });",
        "    });",
        "}",
    ].join('\n');

    let extractedStreamRoute = '';
    let extractedRenameHelper = '';
    let extractedReadFirstLine = '';

    for (const usesCrlf of [false, true]) {
        await withMockStSandbox({ prefix: 'st-p116-upg-' }, async (sb) => {
            const nl = usesCrlf ? '\r\n' : '\n';
            sb.write('src/endpoints/chats.js', legacyV111ChatsJs.replace(/\n/g, nl));
            sb.write('public/script.js', legacyV111ScriptJs.replace(/\n/g, nl));
            sb.write('src/util.js', legacyV111UtilJs.replace(/\n/g, nl));

            const preInsp = inspectCorePatches(sb.root, false, 'win32');
            assert.equal(preInsp.chatsStatus, 'needs_patch', 'Must detect missing v11.2.0 stream/rename fix in chats.js');
            assert.equal(preInsp.miscStatus, 'needs_patch', 'Must detect missing _stSyncFirstLineV112 in util.js');

            const resApply = await applyOptimizations(sb.root, 'default-user', ['patch_chats_buffer', 'patch_server_misc'], {
                isAndroid: false,
                platform: 'win32',
            });
            assert.equal(resApply.results.find((r) => r.id === 'patch_chats_buffer')?.status, 'applied');
            assert.equal(resApply.results.find((r) => r.id === 'patch_server_misc')?.status, 'applied');

            const postInsp = inspectCorePatches(sb.root, false, 'win32');
            assert.equal(postInsp.chatsStatus, 'already_applied');
            assert.equal(postInsp.miscStatus, 'already_applied');

            const patchedChats = fs.readFileSync(path.join(sb.root, 'src/endpoints/chats.js'), 'utf8');
            const patchedScript = fs.readFileSync(path.join(sb.root, 'public/script.js'), 'utf8');
            const patchedUtil = fs.readFileSync(path.join(sb.root, 'src/util.js'), 'utf8');

            assert.ok(patchedChats.includes('_stStreamCompleteFixV112'));
            assert.ok(patchedChats.includes('sanitizeChatHeaderVariables('), 'Upgrade must preserve TMN var firewall hook');
            assert.ok(patchedChats.includes('_stWinSafeRenameV112'));
            assert.equal(patchedChats.includes('clientAborted || request.aborted || request.destroyed || !request.complete'), false);
            assert.ok(patchedScript.includes('result.status === 499'));
            assert.ok(patchedUtil.includes('_stSyncFirstLineV112'));

            // Second apply must skip cleanly
            const resApply2 = await applyOptimizations(sb.root, 'default-user', ['patch_chats_buffer', 'patch_server_misc'], {
                isAndroid: false,
                platform: 'win32',
            });
            assert.equal(resApply2.results.find((r) => r.id === 'patch_chats_buffer')?.status, 'skipped');
            assert.equal(resApply2.results.find((r) => r.id === 'patch_server_misc')?.status, 'skipped');

            if (!usesCrlf) {
                const rnMatch = patchedChats.match(/async function _stRenameFileWindowsSafe[\s\S]*?\n\}(?=\r?\nfunction _stWriteChatAtomic)/);
                assert.ok(rnMatch, 'Must extract _stRenameFileWindowsSafe');
                extractedRenameHelper = rnMatch[0];

                const stMatch = patchedChats.match(/router\.post\('\/st-save-stream',[\s\S]*?\n\}\);/);
                assert.ok(stMatch, 'Must extract st-save-stream route');
                extractedStreamRoute = stMatch[0];

                const flMatch = patchedUtil.match(/export function readFirstLine[\s\S]*?\n\}/);
                assert.ok(flMatch, 'Must extract readFirstLine');
                extractedReadFirstLine = flMatch[0];
            }
        });
    }

    // 2. Test live HTTP /st-save-stream (>1.5 MB + small -> 200 OK; socket destroy -> aborted/499)
    const workTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p116-live-'));
    try {
        const chatsRoot = path.join(workTmp, 'chats');
        const backupsRoot = path.join(workTmp, 'backups');
        fs.mkdirSync(path.join(chatsRoot, 'TestCard'), { recursive: true });
        fs.mkdirSync(backupsRoot, { recursive: true });

        let registeredHandler = null;
        const fakeRouter = {
            post(routePath, fn) {
                if (routePath === '/st-save-stream') registeredHandler = fn;
            },
        };
        const renameFn = (new Function('fs', `${extractedRenameHelper}\nreturn _stRenameFileWindowsSafe;`))(fs);
        const mountStreamRoute = new Function(
            'router', 'fs', 'path', 'readline', 'sanitize', 'isPathUnderParent',
            'checkIntegrity', 'checkChatIntegrity', 'sanitizeChatHeaderVariables',
            'throttleInterval', 'IntegrityMismatchError', '_stEnqueueChatFileOp',
            '_stGuardDestructiveChatSave', '_stRenameFileWindowsSafe',
            'invalidateChatRamCaches', '_stBackupLargeChatAsync',
            extractedStreamRoute,
        );
        class FakeIntegrityError extends Error {}
        mountStreamRoute(
            fakeRouter, fs, path, readline, (s) => s, () => true,
            false, async () => true, () => null,
            0, FakeIntegrityError, async (_p, fn) => await fn(),
            () => {}, renameFn,
            () => {}, () => {},
        );
        assert.ok(registeredHandler, 'Must register /st-save-stream handler');

        const srv = http.createServer((req, res) => {
            const urlObj = new URL(req.url, 'http://127.0.0.1');
            req.query = Object.fromEntries(urlObj.searchParams.entries());
            req.user = { directories: { chats: chatsRoot, backups: backupsRoot } };
            res.status = (code) => { res.statusCode = code; return res; };
            res.sendStatus = (code) => { res.statusCode = code; res.end(); return res; };
            res.json = (obj) => {
                if (!res.headersSent) res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify(obj));
                return res;
            };
            registeredHandler(req, res).catch((err) => {
                if (!res.headersSent) { res.statusCode = 500; res.end(err.message); }
            });
        });
        await new Promise((r) => srv.listen(0, '127.0.0.1', r));
        try {
            const port = srv.address().port;
            const qs = '?avatar_url=TestCard.png&file_name=p116_stream';
            // 2a. Small stream
            const resSmall = await fetch(`http://127.0.0.1:${port}/st-save-stream${qs}`, {
                method: 'POST',
                body: `${JSON.stringify({ chat_metadata: { integrity: 'id1' } })}\n${JSON.stringify({ name: 'U', mes: 'hi' })}`,
            });
            assert.equal(resSmall.status, 200, `Small stream must return 200, got ${resSmall.status}`);
            // 2b. >1.5 MB stream
            const bigLine = JSON.stringify({ name: 'Char', mes: 'B'.repeat(200000) });
            const bigBody = [JSON.stringify({ chat_metadata: { integrity: 'id1' } }), ...Array.from({ length: 9 }, () => bigLine)].join('\n');
            assert.ok(bigBody.length > 1600000);
            const resBig = await fetch(`http://127.0.0.1:${port}/st-save-stream${qs}`, {
                method: 'POST',
                body: bigBody,
            });
            assert.equal(resBig.status, 200, `Large >1.5MB stream must return 200, got ${resBig.status}`);
            const bigJson = await resBig.json();
            assert.equal(bigJson.ok, true);
            assert.equal(bigJson.lines, 10);
            // 2c. Destroyed mid-stream request must NOT overwrite disk file
            const savedBefore = fs.readFileSync(path.join(chatsRoot, 'TestCard', 'p116_stream.jsonl'), 'utf8');
            await new Promise((resolve) => {
                const req = http.request({
                    hostname: '127.0.0.1',
                    port,
                    path: `/st-save-stream${qs}`,
                    method: 'POST',
                    headers: { 'Transfer-Encoding': 'chunked' },
                });
                req.on('error', () => resolve());
                req.write(`${JSON.stringify({ chat_metadata: { integrity: 'id1' } })}\n{"name":"Broken","mes":"cut`);
                setTimeout(() => { req.destroy(new Error('cut')); resolve(); }, 30);
            });
            await new Promise((r) => setTimeout(r, 120));
            assert.equal(fs.readFileSync(path.join(chatsRoot, 'TestCard', 'p116_stream.jsonl'), 'utf8'), savedBefore);
        } finally {
            await new Promise((r) => srv.close(r));
        }

        // 3. Test _stRenameFileWindowsSafe against transient EPERM & permanent EPERM copy fallback
        const srcA = path.join(workTmp, 'srcA.tmp');
        const dstA = path.join(workTmp, 'dstA.jsonl');
        fs.writeFileSync(srcA, 'line0\nline1\n', 'utf8');
        let failCount = 0;
        const mockFsTransient = {
            promises: {
                rename: async (s, d) => {
                    if (failCount++ < 3) throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
                    return await fs.promises.rename(s, d);
                },
                chmod: fs.promises.chmod,
                stat: fs.promises.stat,
                copyFile: fs.promises.copyFile,
                unlink: fs.promises.unlink,
            },
        };
        const transientRenameFn = (new Function('fs', `${extractedRenameHelper}\nreturn _stRenameFileWindowsSafe;`))(mockFsTransient);
        const rTrans = await transientRenameFn(srcA, dstA);
        assert.equal(rTrans.ok, true);
        assert.equal(fs.readFileSync(dstA, 'utf8'), 'line0\nline1\n');
        assert.equal(fs.existsSync(srcA), false);

        const srcB = path.join(workTmp, 'srcB.tmp');
        const dstB = path.join(workTmp, 'dstB.jsonl');
        fs.writeFileSync(srcB, 'permanent-eperm-safe-copy', 'utf8');
        const mockFsPermEperm = {
            promises: {
                rename: async () => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); },
                chmod: async () => {},
                stat: fs.promises.stat,
                copyFile: fs.promises.copyFile,
                unlink: fs.promises.unlink,
            },
        };
        const permRenameFn = (new Function('fs', `${extractedRenameHelper}\nreturn _stRenameFileWindowsSafe;`))(mockFsPermEperm);
        const rPerm = await permRenameFn(srcB, dstB);
        assert.equal(rPerm.ok, true);
        assert.equal(fs.readFileSync(dstB, 'utf8'), 'permanent-eperm-safe-copy');
        assert.equal(fs.existsSync(srcB), false);

        // 4. Test _stSyncFirstLineV112 readFirstLine across short, CRLF, >150KB Vietnamese UTF-8, empty, immediate rename
        const syncReadFirstLine = (new Function('fs', `${extractedReadFirstLine.replace('export function readFirstLine', 'function readFirstLine')}\nreturn readFirstLine;`))(fs);
        const fShort = path.join(workTmp, 'short.jsonl');
        fs.writeFileSync(fShort, '\uFEFF{"a":1}\r\n{"b":2}', 'utf8');
        assert.equal(await syncReadFirstLine(fShort), '{"a":1}');
        fs.renameSync(fShort, path.join(workTmp, 'short_renamed.jsonl')); // Must succeed immediately (0 handle leak)

        const bigUtf8Hdr = `{"text":"${'Tiếng Việt Đọc Dòng Đầu '.repeat(4500)}"}`;
        const fBigHdr = path.join(workTmp, 'big_hdr.jsonl');
        fs.writeFileSync(fBigHdr, `${bigUtf8Hdr}\r\n{"mes":"2"}`, 'utf8');
        assert.equal(await syncReadFirstLine(fBigHdr), bigUtf8Hdr);

        const fEmpty = path.join(workTmp, 'empty.jsonl');
        fs.writeFileSync(fEmpty, '', 'utf8');
        assert.equal(await syncReadFirstLine(fEmpty), '');

        // 5. Test repairChatJsonlFormat + POST /api/chat-clean/repair-format controller route
        const brokenJsonl = path.join(workTmp, 'CardName - corrupt.jsonl');
        const rawBroken = `\uFEFF{"name":"User","is_user":true,"mes":"Tin 1\\r\\n"}\r\n\r\n{"name":"Char","mes":"Tin 2\0\0"}\r\n{"truncated": true\r\n{"name":"User","is_user":true,"mes":"Tin 3"}\r\n`;
        fs.writeFileSync(brokenJsonl, rawBroken, 'utf8');

        const repRes = await repairChatJsonlFormat(brokenJsonl, { inPlace: false });
        assert.equal(repRes.ok, true, repRes.error);
        assert.ok(fs.existsSync(repRes.backupPath), 'Untouched backup MUST exist');
        assert.equal(fs.readFileSync(repRes.backupPath, 'utf8'), rawBroken, 'Backup must be byte-identical to original');
        assert.equal(repRes.validMessages, 3, 'Must preserve all 3 valid messages (synthesizing header + keeping msg #1)');
        assert.equal(repRes.corruptLinesCount, 1, 'Must rescue the 1 truncated line');
        assert.ok(repRes.corruptLogPath && fs.existsSync(repRes.corruptLogPath), 'Must write corrupt line log');
        const outLines = fs.readFileSync(repRes.outputPath, 'utf8').split('\n');
        assert.equal(outLines.length, 4, 'Must have 1 synthesized header + 3 valid messages');
        assert.ok(JSON.parse(outLines[0]).chat_metadata?.integrity, 'Synthesized header must have integrity UUID');
        assert.equal(JSON.parse(outLines[1]).mes, 'Tin 1\r\n');
        assert.equal(JSON.parse(outLines[2]).mes, 'Tin 2');
        assert.equal(JSON.parse(outLines[3]).mes, 'Tin 3');

        // JSON array conversion test
        const arrJsonl = path.join(workTmp, 'ArraySave.jsonl');
        fs.writeFileSync(arrJsonl, JSON.stringify([{ user_name: 'U', chat_metadata: {} }, { name: 'U', mes: 'hello' }]), 'utf8');
        const arrRep = await repairChatJsonlFormat(arrJsonl);
        assert.equal(arrRep.ok, true);
        assert.equal(arrRep.validMessages, 1);
        assert.equal(arrRep.totalLines, 2);

        // Controller HTTP route test
        const ctrl = createOptimizerController({ toolVersion: '11.3.0' });
        const mockReq = Object.assign(new (await import('node:events')).EventEmitter(), {
            method: 'POST',
            url: '/api/chat-clean/repair-format',
        });
        const mockResOut = { statusCode: 0, body: '' };
        const mockRes = {
            writeHead(code) { mockResOut.statusCode = code; },
            end(buf) { mockResOut.body = Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf || ''); },
        };
        const pCtrl = ctrl.handleRequest(mockReq, mockRes);
        mockReq.emit('data', Buffer.from(JSON.stringify({ filePath: brokenJsonl })));
        mockReq.emit('end');
        await pCtrl;
        assert.equal(mockResOut.statusCode, 200);
        const ctrlJson = JSON.parse(mockResOut.body);
        assert.equal(ctrlJson.ok, true);
        assert.equal(ctrlJson.validMessages, 3);
    } finally {
        fs.rmSync(workTmp, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// Property 117 (v11.2.1): Preset Regex Visibility Inside Card + Upgrade Parity + Bug Hunter CDP Resilience
// ---------------------------------------------------------------------------
test('P117 [v11.2.1 Preset Regex Windowing & Upgrade Parity]: off-screen Global/Scoped never starve Preset; upgrades LF/CRLF cleanly', async () => {
    const { renderRegexWindows } = await import('../templates/st-v12-regex-virtualizer.js');

    const createRegexWindowHarness = () => {
        const makeItems = (prefix, count) => Array.from({ length: count }, (_, idx) => ({ id: `${prefix}_${idx}`, scriptName: `${prefix} ${idx}` }));
        const lists = {
            GLOBAL: makeItems('g', 35),
            SCOPED: makeItems('s', 20),
            PRESET: makeItems('p', 25),
        };
        const rowH = 42;
        const vpH = 600;
        const headerGap = 60;
        const defs = [
            { sel: '#saved_regex_scripts', type: 'GLOBAL' },
            { sel: '#saved_scoped_scripts', type: 'SCOPED' },
            { sel: '#saved_preset_scripts', type: 'PRESET' },
        ];
        const secState = new Map();
        const getSectionTop = (sel) => {
            let y = headerGap;
            for (let i = 0; i < defs.length; i++) {
                if (defs[i].sel === sel) return y;
                const listLen = lists[defs[i].type].length;
                const el = secState.get(defs[i].sel);
                const minH = el.style.minHeight ? parseInt(el.style.minHeight, 10) : listLen * rowH;
                y += minH + headerGap;
            }
            return y;
        };
        const scrollRoot = {
            scrollTop: 0,
            getBoundingClientRect: () => ({ top: 0, height: vpH }),
        };
        for (const d of defs) {
            secState.set(d.sel, {
                sel: d.sel,
                dataset: {},
                style: { minHeight: '' },
                childElementCount: 0,
                mounted: 0,
                start: 0,
                end: 0,
                replaceChildren() { this.childElementCount = 0; this.mounted = 0; },
                getBoundingClientRect() {
                    const topInRoot = getSectionTop(d.sel);
                    const minH = this.style.minHeight ? parseInt(this.style.minHeight, 10) : (lists[d.type].length * rowH);
                    return { top: topInRoot - scrollRoot.scrollTop, height: minH };
                },
            });
        }
        const mockDocument = {
            getElementById: (id) => (id === 'rm_extensions_block' ? scrollRoot : null),
            querySelector: (sel) => secState.get(sel) || null,
        };
        const syncFn = (el, list, start, end) => {
            const minH = list.length > 0 ? `${Math.round(list.length * rowH)}px` : '';
            if (el.style.minHeight !== minH) el.style.minHeight = minH;
            el.mounted = Math.max(0, end - start);
            el.start = start;
            el.end = end;
            el.childElementCount = el.mounted;
        };
        const state = {
            tplEl: {},
            dragMaterializedSel: null,
            isDrawerVisible: () => true,
            pendingRender: false,
            sectionDefs: defs,
            listsByType: lists,
            rowH,
            rowHMeasured: true,
            cachedVpH: vpH,
            cachedTopInRoot: new Map(),
            syncWindowRange: syncFn,
        };
        const renderFn = (forceMeasure) => {
            const prevDoc = globalThis.document;
            globalThis.document = mockDocument;
            try {
                return renderRegexWindows(state, forceMeasure);
            } finally {
                globalThis.document = prevDoc;
            }
        };
        return { lists, secState, scrollRoot, getSectionTop, renderFn };
    };

    const h = createRegexWindowHarness();
    const totalMounted = () => ['#saved_regex_scripts', '#saved_scoped_scripts', '#saved_preset_scripts']
        .reduce((acc, s) => acc + h.secState.get(s).mounted, 0);

    // Top scroll: Global visible, Preset off-screen
    h.scrollRoot.scrollTop = 0;
    h.renderFn(true);
    assert.ok(h.secState.get('#saved_regex_scripts').mounted > 0, 'Global must mount at top');
    assert.equal(h.secState.get('#saved_preset_scripts').mounted, 0, 'Off-screen Preset must unmount');
    assert.ok(totalMounted() <= 28, `Budget exceeded at top: ${totalMounted()}`);

    // Scroll into Scoped
    h.scrollRoot.scrollTop = h.getSectionTop('#saved_scoped_scripts');
    h.renderFn(false);
    assert.ok(h.secState.get('#saved_scoped_scripts').mounted > 0, 'Scoped must mount when scrolled to Scoped');
    assert.ok(totalMounted() <= 28, `Budget exceeded at Scoped: ${totalMounted()}`);

    // Scroll down to Preset start (within overscan of Scoped) -> Preset still mounts cleanly
    h.scrollRoot.scrollTop = h.getSectionTop('#saved_preset_scripts') - 20;
    h.renderFn(false);
    assert.ok(h.secState.get('#saved_preset_scripts').mounted > 0, 'Preset MUST render rows when scrolled to Preset header inside active card');
    assert.equal(h.secState.get('#saved_regex_scripts').mounted, 0, 'Off-screen Global must not waste budget');
    assert.ok(totalMounted() <= 28, `Budget exceeded at Preset header: ${totalMounted()}`);

    // Scroll deeper into Preset (Global+Scoped strictly outside top overscan) -> Global & Scoped 0
    h.scrollRoot.scrollTop = h.getSectionTop('#saved_preset_scripts') + 260;
    h.renderFn(false);
    assert.ok(h.secState.get('#saved_preset_scripts').mounted > 0, 'Preset MUST render rows when deep-scrolled inside active card');
    assert.equal(h.secState.get('#saved_regex_scripts').mounted, 0, 'Off-screen Global must be 0');
    assert.equal(h.secState.get('#saved_scoped_scripts').mounted, 0, 'Off-screen Scoped beyond overscan must be 0');
    assert.ok(totalMounted() <= 28, `Budget exceeded at deep Preset scroll: ${totalMounted()}`);

    // Straddle Scoped + Preset border
    h.scrollRoot.scrollTop = h.getSectionTop('#saved_preset_scripts') - 280;
    h.renderFn(false);
    assert.ok(h.secState.get('#saved_scoped_scripts').mounted > 0, 'Scoped visible tail must mount');
    assert.ok(h.secState.get('#saved_preset_scripts').mounted > 0, 'Preset visible head must mount simultaneously');
    assert.ok(totalMounted() <= 28, `Budget exceeded straddling sections: ${totalMounted()}`);

    // Close card (SCOPED -> 0) then reopen card (SCOPED -> 20) while focused on Preset
    h.lists.SCOPED = [];
    h.scrollRoot.scrollTop = h.getSectionTop('#saved_preset_scripts') - 40;
    h.renderFn(true);
    assert.ok(h.secState.get('#saved_preset_scripts').mounted > 0, 'Preset must remain visible when closing card');
    assert.ok(totalMounted() <= 28);

    h.lists.SCOPED = Array.from({ length: 20 }, (_, idx) => ({ id: `s_${idx}`, scriptName: `s ${idx}` }));
    h.scrollRoot.scrollTop = h.getSectionTop('#saved_preset_scripts') - 40;
    h.renderFn(true);
    assert.ok(h.secState.get('#saved_preset_scripts').mounted > 0, 'Preset must stay visible immediately on opening card');
    assert.ok(totalMounted() <= 28);

    // 2. Upgrade test from v11.2.0 regex/index.js (LF & CRLF) -> v11.2.1 + inspector parity
    const { applyOptimizations } = await import('../modules/patcher.mjs');
    const { inspectCorePatches } = await import('../modules/core-patch-inspector.mjs');
    const { syntaxCheckJs } = await import('../modules/patch-primitives.mjs');

    for (const eol of ['\n', '\r\n']) {
        await withMockStSandbox({ prefix: `st-p117-regex-${eol === '\n' ? 'lf' : 'crlf'}-` }, async (sb) => {
            const regPath = path.join(sb.root, 'public/scripts/extensions/regex/index.js');
            fs.mkdirSync(path.dirname(regPath), { recursive: true });
            const vanillaStub = [
                "function setMoveButtonsVisibility() {",
                "    const hasGlobalScripts = $('#saved_regex_scripts .regex-script-label:has(.regex_bulk_checkbox:checked)').length > 0;",
                "    const hasScopedScripts = $('#saved_scoped_scripts .regex-script-label:has(.regex_bulk_checkbox:checked)').length > 0;",
                "    const hasPresetScripts = $('#saved_preset_scripts .regex-script-label:has(.regex_bulk_checkbox:checked)').length > 0;",
                "    $('#bulk_regex_move_to_global').toggle(hasScopedScripts || hasPresetScripts);",
                "    $('#bulk_regex_move_to_scoped').toggle(hasGlobalScripts || hasPresetScripts);",
                "    $('#bulk_regex_move_to_preset').toggle(hasGlobalScripts || hasScopedScripts);",
                "}",
                "async function loadRegexScripts() {",
                "    $('#saved_regex_scripts').empty();",
                "    $('#saved_scoped_scripts').empty();",
                "    $('#saved_preset_scripts').empty();",
                "    setToggleAllIcon(false);",
                "    $('#regex_scoped_toggle').prop('checked', isScopedScriptsAllowed(characters?.[this_chid]));",
                "    $('#regex_preset_toggle').prop('checked', isPresetScriptsAllowed(getCurrentPresetAPI(), getCurrentPresetName()));",
                "",
                "    setMoveButtonsVisibility();",
                "}",
                "function getSelectedScripts() {",
                "    const scripts = getRegexScripts();",
                "    const selector = '#regex_container .regex-script-label:has(.regex_bulk_checkbox:checked)';",
                "    const selectedIds = Array.from(document.querySelectorAll(selector))",
                "        .map(e => e.getAttribute('id'))",
                "        .filter(id => id);",
                "    return scripts.filter(script => selectedIds.includes(script.id));",
                "}",
                "    $('#bulk_select_all_toggle').on('click', async function () {",
                "        const checkboxes = $('#regex_container .regex_bulk_checkbox');",
                "        if (checkboxes.length === 0) {",
                "            return;",
                "        }",
                "",
                "        const allAreChecked = checkboxes.length === checkboxes.filter(':checked').length;",
                "        const newState = !allAreChecked; // true if we just checked all, false if we just unchecked all",
                "",
                "        checkboxes.prop('checked', newState);",
                "        setToggleAllIcon(newState);",
                "        setMoveButtonsVisibility();",
                "    });",
                "    for (const { selector, setter, getter } of sortableDatas) {",
                "        // @ts-ignore",
                "        $(selector).sortable({",
                "            delay: getSortableDelay(),",
                "            handle: '.drag-handle',",
                "            stop: async function () {",
                "                const oldScripts = getter();",
                "                const newScripts = [];",
                "                $(selector).children().each(function () {",
                "                    const id = $(this).attr('id');",
                "                    const existingScript = oldScripts.find((e) => e.id === id);",
                "                    if (existingScript) {",
                "                        newScripts.push(existingScript);",
                "                    }",
                "                });",
                "",
                "                await setter(newScripts);",
                "                saveSettingsDebounced();",
                "",
                "                console.debug(`Regex scripts in ${selector} reordered`);",
                "                await reloadCurrentChat();",
                "                await loadRegexScripts();",
                "            },",
                "        });",
                "    }",
            ].join(eol);
            fs.writeFileSync(regPath, vanillaStub, 'utf8');

            // Apply v11.2.1 fresh first, then downgrade marker to pre-v11.2.1 form to test upgrade
            const freshRes = await applyOptimizations(sb.root, 'default-user', ['patch_frontend_render_perf'], {
                isAndroid: false,
                platform: 'win32',
                skipPermanentBackup: true,
            });
            assert.equal(freshRes.results.find((r) => r.id === 'patch_frontend_render_perf')?.status, 'applied');
            let v1120Text = fs.readFileSync(regPath, 'utf8')
                .replace('    /* _stRegexSectionVisFixV1121 */', '    /* legacy_v1120 */')
                .replace('_stRegexSectionVisFixV1121', 'legacy');
            if (eol === '\r\n') v1120Text = v1120Text.replace(/\r?\n/g, '\r\n');
            fs.writeFileSync(regPath, v1120Text, 'utf8');

            const inspBefore = inspectCorePatches(sb.root);
            assert.equal(inspBefore.frontendRenderStatus, 'needs_patch', `Inspector must flag pre-v11.2.1 regex/index.js (${eol === '\n' ? 'LF' : 'CRLF'})`);

            const upgRes = await applyOptimizations(sb.root, 'default-user', ['patch_frontend_render_perf'], {
                isAndroid: false,
                platform: 'win32',
                skipPermanentBackup: true,
            });
            assert.equal(upgRes.results.find((r) => r.id === 'patch_frontend_render_perf')?.status, 'applied', 'Must upgrade existing v11.2.0 regex/index.js in-place');
            const upgradedText = fs.readFileSync(regPath, 'utf8');
            assert.ok(upgradedText.includes('_stRegexSectionVisFixV1121'), 'Upgraded file must carry _stRegexSectionVisFixV1121');
            assert.ok(upgradedText.includes('_stRegexShadowFixV107'), 'Upgraded file must preserve _stRegexShadowFixV107');

            const syn = await syntaxCheckJs(regPath);
            assert.equal(syn.ok, true, syn.error);

            const inspAfter = inspectCorePatches(sb.root);
            assert.equal(inspAfter.frontendRenderStatus, 'already_applied', 'Inspector must report clean parity after upgrade');

            const secondRun = await applyOptimizations(sb.root, 'default-user', ['patch_frontend_render_perf'], {
                isAndroid: false,
                platform: 'win32',
                skipPermanentBackup: true,
            });
            assert.equal(secondRun.results.find((r) => r.id === 'patch_frontend_render_perf')?.status, 'skipped', 'Second upgrade pass must be idempotent skipped');
        });
    }

    // 3. Bug Hunter hardening contract checks (Scenario 30, Scenario 36, run.mjs, 128MB sandbox cap)
    const sc30 = fs.readFileSync(path.join(ROOT_DIR, 'bug-hunter/scenarios/30-st-live-media-animation-and-gpu-probe.scenario.mjs'), 'utf8');
    const sc36 = fs.readFileSync(path.join(ROOT_DIR, 'bug-hunter/scenarios/36-st-live-ui-regex-create-edit-save-delete.scenario.mjs'), 'utf8');
    const bhRun = fs.readFileSync(path.join(ROOT_DIR, 'bug-hunter/run.mjs'), 'utf8');
    const sbDataSrc = fs.readFileSync(path.join(ROOT_DIR, 'bug-hunter/st-sandbox-data.mjs'), 'utf8');
    const stCloneSrc = fs.readFileSync(path.join(ROOT_DIR, 'bug-hunter/real-st-clone.mjs'), 'utf8');
    assert.ok(sc30.includes('offsetParent === null'), 'Scenario 30 must skip hidden display:none parent images');
    assert.ok(sc36.includes('saved_preset_scripts'), 'Scenario 36 must verify Preset Regex visibility inside active card');
    assert.ok(bhRun.includes('isTransientCdpError') && bhRun.includes('recycleDeadBrowser'), 'Bug Hunter runner must recover once on dropped CDP WebSocket');
    assert.ok(sbDataSrc.includes('128 * 1024 * 1024') && stCloneSrc.includes('128 * 1024 * 1024'), 'Bug Hunter sandbox must copy settings.json up to 128 MB');
});

// ---------------------------------------------------------------------------
// Property 122 (v11.3.0): Context-Tagged Telemetry Surface Guard, Outlier Filter & Bug Hunter Hygiene
// ---------------------------------------------------------------------------
test('P122 [v11.3.0 Telemetry & Bug Hunter Hygiene]: rejects >30s outlier auto-baseline, suppresses home-vs-chat % mismatch & ensures single cdp-driver methods', async () => {
    const telemetryStore = await import('../modules/telemetry-store.mjs');

    await withMockStSandbox({ prefix: 'st-p122-tel-' }, async (sb) => {
        // 1. Outlier bootMs > 30000ms must NOT be auto-pinned as baseline
        const outlier = telemetryStore.appendTelemetrySnapshot(sb.root, {
            surface: 'home',
            bootMs: 40438,
            appReadyMs: 3200,
            avgFps: 55,
            p95FrameMs: 18.2,
            domNodes: 9000,
        });
        assert.equal(outlier.baseline, null, 'Outlier >30s bootMs must not auto-pin as permanent baseline');

        // 2. First clean 'home' sample becomes baseline
        const cleanHome = telemetryStore.appendTelemetrySnapshot(sb.root, {
            surface: 'home',
            bootMs: 3500,
            appReadyMs: 1900,
            avgFps: 90,
            p95FrameMs: 11.4,
            domNodes: 11900,
        });
        assert.equal(cleanHome.baseline?.bootMs, 3500);
        assert.equal(cleanHome.baseline?.surface, 'home');
        assert.equal(cleanHome.latest?.p95FrameMs, 11.4);

        // 3. Subsequent 'chat' sample -> surfaceMismatch=true suppresses misleading apples-to-oranges % badges
        telemetryStore.appendTelemetrySnapshot(sb.root, {
            surface: 'chat',
            bootMs: 3600,
            appReadyMs: 1950,
            avgFps: 88,
            p95FrameMs: 12.1,
            domNodes: 24500,
        });
        const mismatchSummary = telemetryStore.readTelemetrySummary(sb.root);
        assert.equal(mismatchSummary.surfaceMismatch, true);
        assert.equal(mismatchSummary.deltas.domNodesPct, null, 'Cross-surface DOM delta must be suppressed');
        assert.equal(mismatchSummary.deltas.bootMsPct, null, 'Cross-surface boot delta must be suppressed');

        // 4. Pinning 'chat' as baseline restores matching-surface deltas
        telemetryStore.markTelemetryBaseline(sb.root, 'latest');
        telemetryStore.appendTelemetrySnapshot(sb.root, {
            surface: 'chat',
            bootMs: 2880,
            avgFps: 99,
            domNodes: 19600,
        });
        const matched = telemetryStore.readTelemetrySummary(sb.root);
        assert.equal(matched.surfaceMismatch, false);
        assert.equal(matched.deltas.bootMsPct, -20);
        assert.equal(matched.deltas.domNodesPct, -20);
    });

    // 5. Bug Hunter cdp-driver has no duplicate uploadFile / measureScrollAndLongTasks definitions & Scenario 33 waits for :not([opening])
    const cdpSrc = fs.readFileSync(path.join(ROOT_DIR, 'bug-hunter/cdp-driver.mjs'), 'utf8');
    const sc33 = fs.readFileSync(path.join(ROOT_DIR, 'bug-hunter/scenarios/33-st-live-ui-card-import-lorebook-link-delete.scenario.mjs'), 'utf8');
    assert.equal((cdpSrc.match(/async uploadFile\(/g) || []).length, 1, 'cdp-driver.mjs must define uploadFile once');
    assert.equal((cdpSrc.match(/async measureScrollAndLongTasks\(/g) || []).length, 1, 'cdp-driver.mjs must define measureScrollAndLongTasks once');
    assert.ok(sc33.includes('[open]:not([opening])'), 'Scenario 33 must wait for popup [opening] animation to finish before selecting Primary Lorebook');
});

// ---------------------------------------------------------------------------
// Property 144 (v11.4.6): Smooth Regex Tab Virtualizer (_stRegexSmoothVirtV1146)
// ---------------------------------------------------------------------------
test('P144 [v11.4.6 Smooth Regex Virtualizer]: exact variable-height + flex-gap spacers across 43/59/10 sections & LF/CRLF upgrade parity', async () => {
    const { renderRegexWindows, syncRegexWindowRange } = await import('../templates/st-v12-regex-virtualizer.js');

    const makeItems = (prefix, count) => Array.from({ length: count }, (_, idx) => {
        const h = idx % 3 === 0 ? 70 : (idx % 2 === 0 ? 52 : 34);
        return { id: `${prefix}_${idx}`, scriptName: `${prefix} ${idx}`, realH: h };
    });
    const lists = {
        GLOBAL: makeItems('g', 43),
        PRESET: makeItems('p', 59),
        SCOPED: makeItems('s', 10),
    };
    const byId = new Map([...lists.GLOBAL, ...lists.PRESET, ...lists.SCOPED].map((s) => [s.id, s]));
    const defs = [
        { sel: '#saved_regex_scripts', type: 'GLOBAL' },
        { sel: '#saved_preset_scripts', type: 'PRESET' },
        { sel: '#saved_scoped_scripts', type: 'SCOPED' },
    ];
    const rowGap = 5;
    const marginY = 2;
    const vpH = 680;
    const headerGap = 60;

    class MockClassList {
        constructor(initial = []) { this._s = new Set(initial); }
        contains(c) { return this._s.has(c); }
        add(c) { this._s.add(c); }
        remove(c) { this._s.delete(c); }
    }
    class MockNode {
        constructor(cls = [], id = '') {
            this.classList = new MockClassList(cls);
            this._className = cls.join(' ');
            this.id = id;
            this.style = {};
            this.dataset = {};
            this.children = [];
            this.nodeType = 1;
        }
        get className() { return this._className; }
        set className(v) {
            this._className = String(v || '');
            this.classList._s = new Set(this._className.split(/\s+/).filter(Boolean));
        }
        get childElementCount() { return this.children.length; }
        get firstChild() { return this.children[0] || null; }
        insertBefore(node, ref) {
            const cur = this.children.indexOf(node);
            if (cur >= 0) this.children.splice(cur, 1);
            const idx = ref ? this.children.indexOf(ref) : -1;
            if (idx >= 0) this.children.splice(idx, 0, node);
            else this.children.push(node);
            return node;
        }
        appendChild(node) { return this.insertBefore(node, null); }
        replaceChildren(...nodes) { this.children = [...nodes]; }
        remove() {
            for (const sec of sections.values()) {
                const i = sec.children.indexOf(this);
                if (i >= 0) sec.children.splice(i, 1);
            }
        }
        getBoundingClientRect() {
            if (this.classList.contains('regex-script-label')) {
                const item = byId.get(this.id);
                return { height: item ? item.realH : 40 };
            }
            return { height: parseFloat(this.style.height || '0') || 0 };
        }
    }

    const computeRenderedHeight = (secEl) => {
        if (secEl.children.length === 0) {
            return parseFloat(secEl.style.minHeight || '0') || 0;
        }
        let sum = 0;
        for (const ch of secEl.children) {
            if (ch.classList.contains('regex-script-label')) {
                const item = byId.get(ch.id);
                sum += (item ? item.realH : 40) + marginY;
            } else {
                sum += parseFloat(ch.style.height || '0') || 0;
            }
        }
        sum += Math.max(0, secEl.children.length - 1) * rowGap;
        return Math.round(sum);
    };

    const getSectionTop = (sel) => {
        let y = headerGap;
        for (const d of defs) {
            if (d.sel === sel) return y;
            y += computeRenderedHeight(sections.get(d.sel)) + headerGap;
        }
        return y;
    };

    const sections = new Map();
    for (const d of defs) {
        const el = new MockNode(['regex-script-container']);
        el.getBoundingClientRect = () => ({
            top: getSectionTop(d.sel) - scrollRoot.scrollTop,
            height: computeRenderedHeight(el),
        });
        sections.set(d.sel, el);
    }

    const scrollRoot = {
        scrollTop: 0,
        getBoundingClientRect: () => ({ top: 0, height: vpH }),
    };

    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    try {
        globalThis.window = {
            innerWidth: 1280,
            getComputedStyle: (el) => {
                if (el?.classList?.contains('regex-script-label')) return { marginTop: '1px', marginBottom: '1px' };
                return { rowGap: `${rowGap}px` };
            },
        };
        globalThis.document = {
            getElementById: (id) => (id === 'rm_extensions_block' ? scrollRoot : null),
            querySelector: (sel) => {
                if (sel === '#regex_container .regex-script-label') {
                    for (const el of sections.values()) {
                        const first = el.children.find((c) => c.classList.contains('regex-script-label'));
                        if (first) return first;
                    }
                    return null;
                }
                return sections.get(sel) || null;
            },
            createElement: (tag) => new MockNode(tag === 'div' ? [] : [tag]),
        };

        const buildRow = (script) => new MockNode(['regex-script-label'], script.id);
        const patchRow = (el, script) => { el.id = script.id; return el; };

        const state = {
            tplEl: {},
            dragMaterializedSel: null,
            isDrawerVisible: () => true,
            pendingRender: false,
            sectionDefs: defs,
            listsByType: lists,
            rowH: 42,
            rowHMeasured: false,
            cachedVpH: vpH,
            cachedTopInRoot: new Map(),
            buildRow,
            patchRow,
            syncWindowRange: (el, scripts, start, end, isFull, metrics) => syncRegexWindowRange(el, scripts, start, end, isFull, metrics, {
                rowHeight: state.rowH,
                buildRow,
                patchRow,
            }),
        };
        const runRender = (forceMeasure) => renderRegexWindows(state, forceMeasure);

        runRender(true);
        const totalMounted = () => defs.reduce(
            (acc, d) => acc + sections.get(d.sel).children.filter((c) => c.classList.contains('regex-script-label')).length,
            0,
        );
        assert.ok(totalMounted() > 0 && totalMounted() <= 28, `Initial budget violation: ${totalMounted()}`);

        // Scroll steadily down across Global -> Preset -> Scoped, verify 0px minHeight-vs-rendered mismatch & bounded DOM
        for (let step = 0; step <= 70; step++) {
            scrollRoot.scrollTop += 95;
            runRender(false);
            assert.ok(totalMounted() <= 28, `Step ${step} exceeded 28 DOM budget (${totalMounted()})`);
            for (const d of defs) {
                const el = sections.get(d.sel);
                if (el.children.length > 0 && el.style.minHeight) {
                    const declaredH = parseFloat(el.style.minHeight);
                    const actualH = computeRenderedHeight(el);
                    assert.ok(Math.abs(declaredH - actualH) <= 1, `Height drift in ${d.sel} at step ${step}: declared=${declaredH} actual=${actualH}`);
                }
            }
        }

        // Scroll jitter test at Global/Preset offscreen edge (+-2px): mounted count must stay stable without collapse/expand loop
        const presetTop = getSectionTop('#saved_preset_scripts');
        scrollRoot.scrollTop = presetTop + 260;
        runRender(false);
        const stableGlobalBefore = sections.get('#saved_regex_scripts').children.length;
        for (const delta of [1, -1, 1, -1, 2, -2]) {
            scrollRoot.scrollTop += delta;
            runRender(false);
            assert.equal(sections.get('#saved_regex_scripts').children.length, stableGlobalBefore, '1-2px scroll micro-jitter must not collapse/expand offscreen section');
        }
    } finally {
        globalThis.window = prevWin;
        globalThis.document = prevDoc;
    }

    // Upgrade test from v11.4.5 (_stRegexSectionVisFixV1121 + _stRegexDrawerVisFixV113, missing _stRegexSmoothVirtV1146)
    const { applyOptimizations } = await import('../modules/patcher.mjs');
    const { inspectCorePatches } = await import('../modules/core-patch-inspector.mjs');
    const { syntaxCheckJs } = await import('../modules/patch-primitives.mjs');
    for (const eol of ['\n', '\r\n']) {
        await withMockStSandbox({ prefix: `st-p144-regex-${eol === '\n' ? 'lf' : 'crlf'}-` }, async (sb) => {
            const regPath = path.join(sb.root, 'public/scripts/extensions/regex/index.js');
            fs.mkdirSync(path.dirname(regPath), { recursive: true });
            const vanillaStub = [
                "function setMoveButtonsVisibility() {",
                "    const hasGlobalScripts = $('#saved_regex_scripts .regex-script-label:has(.regex_bulk_checkbox:checked)').length > 0;",
                "    const hasScopedScripts = $('#saved_scoped_scripts .regex-script-label:has(.regex_bulk_checkbox:checked)').length > 0;",
                "    const hasPresetScripts = $('#saved_preset_scripts .regex-script-label:has(.regex_bulk_checkbox:checked)').length > 0;",
                "    $('#bulk_regex_move_to_global').toggle(hasScopedScripts || hasPresetScripts);",
                "    $('#bulk_regex_move_to_scoped').toggle(hasGlobalScripts || hasPresetScripts);",
                "    $('#bulk_regex_move_to_preset').toggle(hasGlobalScripts || hasScopedScripts);",
                "}",
                "async function loadRegexScripts() {",
                "    $('#saved_regex_scripts').empty();",
                "    $('#saved_scoped_scripts').empty();",
                "    $('#saved_preset_scripts').empty();",
                "    setToggleAllIcon(false);",
                "    $('#regex_scoped_toggle').prop('checked', isScopedScriptsAllowed(characters?.[this_chid]));",
                "    $('#regex_preset_toggle').prop('checked', isPresetScriptsAllowed(getCurrentPresetAPI(), getCurrentPresetName()));",
                "",
                "    setMoveButtonsVisibility();",
                "}",
                "function getSelectedScripts() {",
                "    const scripts = getRegexScripts();",
                "    const selector = '#regex_container .regex-script-label:has(.regex_bulk_checkbox:checked)';",
                "    const selectedIds = Array.from(document.querySelectorAll(selector))",
                "        .map(e => e.getAttribute('id'))",
                "        .filter(id => id);",
                "    return scripts.filter(script => selectedIds.includes(script.id));",
                "}",
                "    $('#bulk_select_all_toggle').on('click', async function () {",
                "        const checkboxes = $('#regex_container .regex_bulk_checkbox');",
                "        if (checkboxes.length === 0) {",
                "            return;",
                "        }",
                "",
                "        const allAreChecked = checkboxes.length === checkboxes.filter(':checked').length;",
                "        const newState = !allAreChecked; // true if we just checked all, false if we just unchecked all",
                "",
                "        checkboxes.prop('checked', newState);",
                "        setToggleAllIcon(newState);",
                "        setMoveButtonsVisibility();",
                "    });",
                "    for (const { selector, setter, getter } of sortableDatas) {",
                "        // @ts-ignore",
                "        $(selector).sortable({",
                "            delay: getSortableDelay(),",
                "            handle: '.drag-handle',",
                "            stop: async function () {",
                "                const oldScripts = getter();",
                "                const newScripts = [];",
                "                $(selector).children().each(function () {",
                "                    const id = $(this).attr('id');",
                "                    const existingScript = oldScripts.find((e) => e.id === id);",
                "                    if (existingScript) {",
                "                        newScripts.push(existingScript);",
                "                    }",
                "                });",
                "",
                "                await setter(newScripts);",
                "                saveSettingsDebounced();",
                "",
                "                console.debug(`Regex scripts in ${selector} reordered`);",
                "                await reloadCurrentChat();",
                "                await loadRegexScripts();",
                "            },",
                "        });",
                "    }",
            ].join(eol);
            fs.writeFileSync(regPath, vanillaStub, 'utf8');

            await applyOptimizations(sb.root, 'default-user', ['patch_frontend_render_perf'], {
                isAndroid: false,
                platform: 'win32',
                skipPermanentBackup: true,
            });
            let v1145Text = fs.readFileSync(regPath, 'utf8').replace('    /* _stRegexSmoothVirtV1146 */\n', '').replace('_stRegexSmoothVirtV1146', 'legacy1145');
            if (eol === '\r\n') v1145Text = v1145Text.replace(/\r?\n/g, '\r\n');
            fs.writeFileSync(regPath, v1145Text, 'utf8');

            assert.equal(inspectCorePatches(sb.root).frontendRenderStatus, 'needs_patch');
            const upg = await applyOptimizations(sb.root, 'default-user', ['patch_frontend_render_perf'], {
                isAndroid: false,
                platform: 'win32',
                skipPermanentBackup: true,
            });
            assert.equal(upg.results.find((r) => r.id === 'patch_frontend_render_perf')?.status, 'applied');
            const upgraded = fs.readFileSync(regPath, 'utf8');
            assert.ok(upgraded.includes('_stRegexSmoothVirtV1146') && upgraded.includes('metrics = null'));
            assert.equal((await syntaxCheckJs(regPath)).ok, true);
            assert.equal(inspectCorePatches(sb.root).frontendRenderStatus, 'already_applied');

            const pass2 = await applyOptimizations(sb.root, 'default-user', ['patch_frontend_render_perf'], {
                isAndroid: false,
                platform: 'win32',
                skipPermanentBackup: true,
            });
            assert.equal(pass2.results.find((r) => r.id === 'patch_frontend_render_perf')?.status, 'skipped');
        });
    }
});

test('P145 [Task 2.3 Structural Drift Fallback]: waves-v8-v9-v10 matches reformatted/commented world-info.js, chats.js, and server.js', async () => {
    const { applyWave8Patches } = await import('../modules/patches/wave-http-boot-patch.mjs');
    const { applyWave9And10Patches } = await import('../modules/patches/wave-network-plugin-patch.mjs');
    const { BackupSession, syntaxCheckJs } = await import('../modules/patch-primitives.mjs');

    await withMockStSandbox({ prefix: 'st-p145-drift-' }, async (sb) => {
        const wiPath = sb.write('public/scripts/world-info.js', [
            "import  {  Fuse  }  from  '../lib.js' ; // drifted spacing",
            'function _stGetWiAutomaton( sortedEntries ) {',
            '    /* inline comment */',
            '    const defCs = !!world_info_case_sensitive;',
            '    return defCs;',
            '}',
            'function runScan() {',
            '    const _stWiAuto = (count === 0 && sortedEntries.length === _stWiAutoInit.n) ? _stWiAutoInit : _stGetWiAutomaton(sortedEntries); /* c */ _stPassScanCache.clear();',
            '}',
            'class Buf {',
            '    getScore( entry, scanState ) { /* drifted */ const bufferState = this.get(entry, scanState); return bufferState; }',
            '}',
        ].join('\n'));
        sb.write('src/endpoints/tokenizers.js', '// skip\n');
        sb.write('public/scripts/tokenizers.js', '// skip\n');
        sb.write('public/script.js', '// skip\n');

        const bk = new BackupSession(sb.root, 'default-user', ['patch_v8_wave1_pipeline']);
        bk.beginJsBatch();
        const results = [];
        const incompatibleFiles = [];
        const recordHookOutcome = (checkId, relPath, resObj, label, appliedParts, failedParts) => {
            if (resObj.changed) appliedParts.push(label);
            if (resObj.status === 'incompatible') incompatibleFiles.push({ checkId, rel: relPath, needle: label });
            if (resObj.status === 'failed') failedParts.push(resObj.reason);
        };
        await applyWave8Patches({
            stPath: sb.root,
            configPath: path.join(sb.root, 'config.yaml'),
            selected: new Set(['patch_v8_wave1_pipeline']),
            backup: bk,
            results,
            incompatibleFiles,
            recordHookOutcome,
        });
        const commit = await bk.commitJsBatch();
        assert.equal(commit.failedFiles.length, 0);
        const wiOut = fs.readFileSync(wiPath, 'utf8');
        assert.ok(wiOut.includes("from './st-v8-wi-engine.js'"));
        assert.ok(wiOut.includes('computeEntryScoreFast('));
        assert.equal((await syntaxCheckJs(wiPath)).ok, true);

        // server.js drift (Wave 9.3)
        const srvPath = sb.write('server.js', [
            "import  { serverDirectory }  from  './src/server-directory.js';",
            'async function main() {',
            '    /* startup comment */',
            "    await  import( './src/server-main.js' );",
            '}',
        ].join('\n'));
        const bk2 = new BackupSession(sb.root, 'default-user', ['patch_v9_wave3_final']);
        bk2.beginJsBatch();
        await applyWave9And10Patches({
            stPath: sb.root,
            configPath: path.join(sb.root, 'config.yaml'),
            selected: new Set(['patch_v9_wave3_final']),
            backup: bk2,
            results: [],
            incompatibleFiles: [],
            recordHookOutcome,
        });
        const commit2 = await bk2.commitJsBatch();
        assert.equal(commit2.failedFiles.length, 0);
        const srvOut = fs.readFileSync(srvPath, 'utf8');
        assert.ok(srvOut.includes('enableV9CompileCache(serverDirectory);'));
        assert.equal((await syntaxCheckJs(srvPath)).ok, true);
    });
});

test('P146 [Task 2.4a Plugin-First + Fallback]: ext-loader prefers v10 plugin and v10 plugin serves /presets-etags', async () => {
    const { fetchExtensionsBundleWithFallback } = await import('../templates/st-v8-ext-loader.js');
    const plugin = await import('../templates/st-v10-server-plugin.mjs');

    // 1. Plugin-first order & 404 fallback
    const calls1 = [];
    const okRes = await fetchExtensionsBundleWithFallback(async (url) => {
        calls1.push(url);
        return { ok: true, status: 200, json: async () => ({ extensions: [], manifests: {} }) };
    });
    assert.ok(okRes);
    assert.deepEqual(calls1, ['/api/plugins/st-lagfix-server/extensions-bundle']);

    const calls2 = [];
    const fbRes = await fetchExtensionsBundleWithFallback(async (url) => {
        calls2.push(url);
        if (url.includes('/api/plugins/')) return { ok: false, status: 404, json: async () => ({}) };
        return { ok: true, status: 200, json: async () => ({ extensions: ['x'], manifests: {} }) };
    });
    assert.deepEqual(fbRes, { extensions: ['x'], manifests: {} });
    assert.deepEqual(calls2, [
        '/api/plugins/st-lagfix-server/extensions-bundle',
        '/api/extensions/st-v8-manifests',
    ]);

    // 2. /presets-etags mounted in v10 plugin & listed in /health
    await withMockStSandbox({ prefix: 'st-p146-plugin-' }, async (sb) => {
        const oaiDir = path.join(sb.root, 'OpenAI Settings');
        fs.mkdirSync(oaiDir, { recursive: true });
        fs.writeFileSync(path.join(oaiDir, 'MyPreset.json'), '{"temp":1}', 'utf8');

        const routes = { get: new Map(), post: new Map() };
        const fakeRouter = {
            get: (p, h) => routes.get.set(p, h),
            post: (p, h) => routes.post.set(p, h),
        };
        await plugin.init(fakeRouter, { serverDirectory: sb.root, openAiSettingsDir: oaiDir });
        assert.ok(routes.post.has('/presets-etags'));

        const callJson = async (method, routePath, req = {}) => {
            let status = 200;
            let body = null;
            const res = {
                status(code) { status = code; return this; },
                json(d) { body = d; return this; },
                setHeader() {},
            };
            await routes[method].get(routePath)(req, res);
            return { status, body };
        };
        const health = await callJson('get', '/health');
        assert.equal(health.status, 200);
        assert.ok(health.body.routes.includes('/presets-etags'));

        const etagsRes = await callJson('post', '/presets-etags');
        assert.equal(etagsRes.status, 200);
        assert.equal(etagsRes.body.ok, true);
        assert.match(etagsRes.body.etags.MyPreset, /^\d+-\d+$/);
    });
});

test('P147 [Task 2.4b Plugin-First QR & WI Names]: v10 plugin serves /quick-replies-list & /worldinfo-names and patchers emit plugin-first fallback', async () => {
    const plugin = await import('../templates/st-v10-server-plugin.mjs');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');
    const { applyPngAndCharsPatches } = await import('../modules/patches/png-and-chars.mjs');
    const { patchWorldInfoClient } = await import('../modules/patches/worldinfo-client-patch.mjs');
    const { BackupSession, syntaxCheckJs } = await import('../modules/patch-primitives.mjs');

    await withMockStSandbox({ prefix: 'st-p147-plugin-' }, async (sb) => {
        const qrDir = path.join(sb.root, 'quickreplies');
        const worldsDir = path.join(sb.root, 'worlds');
        fs.mkdirSync(qrDir, { recursive: true });
        fs.mkdirSync(worldsDir, { recursive: true });
        fs.writeFileSync(path.join(qrDir, 'a.json'), '{"name":"A"}', 'utf8');
        fs.writeFileSync(path.join(qrDir, 'bad.json'), '{not-json', 'utf8');
        fs.writeFileSync(path.join(worldsDir, 'Beta.json'), '{}', 'utf8');
        fs.writeFileSync(path.join(worldsDir, 'Alpha.json'), '{}', 'utf8');
        fs.writeFileSync(path.join(worldsDir, 'ignore.txt'), 'x', 'utf8');

        const routes = { get: new Map(), post: new Map() };
        const fakeRouter = {
            get: (p, h) => routes.get.set(p, h),
            post: (p, h) => routes.post.set(p, h),
        };
        await plugin.init(fakeRouter, { serverDirectory: sb.root, quickRepliesDir: qrDir, worldsDir });

        const callJson = async (method, routePath, req = {}) => {
            let status = 200;
            let body = null;
            const res = {
                status(code) { status = code; return this; },
                json(d) { body = d; return this; },
                setHeader() {},
            };
            await routes[method].get(routePath)(req, res);
            return { status, body };
        };

        const health = await callJson('get', '/health');
        assert.ok(health.body.routes.includes('/quick-replies-list'));
        assert.ok(health.body.routes.includes('/worldinfo-names'));

        const qrRes = await callJson('post', '/quick-replies-list');
        assert.equal(qrRes.status, 200);
        assert.deepEqual(qrRes.body.quickReplyPresets, [{ name: 'A' }]);

        const wiRes = await callJson('post', '/worldinfo-names');
        assert.equal(wiRes.status, 200);
        assert.deepEqual(wiRes.body.world_names, ['Alpha', 'Beta']);

        // Verify patchers emit plugin-first + settings/get fallback without touching src/endpoints/quick-replies.js
        const vanillaQrSrv = 'export const router = express.Router();\n';
        const qrSrvPath = sb.write('src/endpoints/quick-replies.js', vanillaQrSrv);
        const qrCliPath = sb.write('public/scripts/extensions/quick-reply/index.js', [
            'const loadSets = async () => {',
            "    const response = await fetch('/api/settings/get', {",
            "        method: 'POST',",
            '        headers: getRequestHeaders(),',
            '        body: JSON.stringify({}),',
            '    });',
            '',
            '    if (response.ok) {',
            '        const setList = (await response.json()).quickReplyPresets ?? [];',
            '        return setList;',
            '    }',
            '};',
        ].join('\n'));
        const bk1 = new BackupSession(sb.root, 'default-user', ['patch_quickreply_list']);
        await applyPngAndCharsPatches({
            stPath: sb.root,
            selected: new Set(['patch_quickreply_list']),
            backup: bk1,
            results: [],
            incompatibleFiles: [],
            options: {},
        });
        assert.equal(fs.readFileSync(qrSrvPath, 'utf8'), vanillaQrSrv);
        const qrCliOut = fs.readFileSync(qrCliPath, 'utf8');
        assert.ok(qrCliOut.indexOf('/api/plugins/st-lagfix-server/quick-replies-list') < qrCliOut.indexOf('/api/settings/get'));
        assert.equal(qrCliOut.includes('/api/quick-replies/st-list'), false);
        assert.equal(isCoreHookApplied('patch_quickreply_list', 'public/scripts/extensions/quick-reply/index.js', qrCliOut), true);
        assert.equal((await syntaxCheckJs(qrCliPath)).ok, true);

        const wiCliPath = sb.write('public/scripts/world-info.js', [
            'export async function updateWorldInfoList() {',
            "    const result = await fetch('/api/settings/get', {",
            "        method: 'POST',",
            '        headers: getRequestHeaders(),',
            '        body: JSON.stringify({}),',
            '    });',
            '',
            '    if (result.ok) {',
            '        const data = await result.json();',
            '        return data;',
            '    }',
            '}',
        ].join('\n'));
        const bk2 = new BackupSession(sb.root, 'default-user', ['patch_worldinfo_perf']);
        await patchWorldInfoClient({
            stPath: sb.root,
            backup: bk2,
            results: [],
            incompatibleFiles: [],
        }, true);
        const wiCliOut = fs.readFileSync(wiCliPath, 'utf8');
        assert.ok(wiCliOut.indexOf('/api/plugins/st-lagfix-server/worldinfo-names') < wiCliOut.indexOf('/api/worldinfo/names'));
        assert.ok(wiCliOut.includes('/api/settings/get'));
        assert.equal((await syntaxCheckJs(wiCliPath)).ok, true);
    });
});

test('P148 [Task 2.4c Plugin-First RAM & SQLite]: v10 plugin mirrors 6 RAM/SQLite routes and returns 404 when sqliteStore unavailable', async () => {
    const plugin = await import('../templates/st-v10-server-plugin.mjs');
    const { syntaxCheckJs } = await import('../modules/patch-primitives.mjs');

    const prevBus = globalThis.__ST_SERVER_RAM_BUS__;
    const prevCfg = globalThis.__ST_SERVER_RAM_CFG__;
    let cacheCleared = 0;
    let sqliteCleared = 0;
    let ftsMode = '';
    try {
        globalThis.__ST_SERVER_RAM_CFG__ = null;
        globalThis.__ST_SERVER_RAM_BUS__ = {
            caches: {
                chats: {
                    getStats: () => ({ usedBytes: 123, maxBytes: 456 }),
                    clear: () => { cacheCleared++; },
                },
            },
            sqlite: {
                getStats: () => ({ entries: 7, vault: { count: 2 } }),
                clear: () => { sqliteCleared++; },
                setFts5Mode: (m) => { ftsMode = m; },
            },
        };

        await withMockStSandbox({ prefix: 'st-p148-plugin-' }, async (sb) => {
            const fakeSqlite = {
                getStats: () => ({ entries: 7, vault: { count: 2 } }),
                clear: () => { sqliteCleared++; },
                setFts5Mode: (m) => { ftsMode = m; },
                listVaultSnapshots: (lim) => [{ id: 1, limit: lim }],
                restoreVaultSnapshotToBackupDir: (id, dir) => ({ ok: true, id, dir }),
            };
            const routes = { get: new Map(), post: new Map() };
            const fakeRouter = {
                get: (p, h) => routes.get.set(p, h),
                post: (p, h) => routes.post.set(p, h),
            };
            await plugin.init(fakeRouter, { serverDirectory: sb.root, backupsDir: path.join(sb.root, 'backups'), sqliteStore: fakeSqlite });

            const callJson = async (method, routePath, body = {}) => {
                let status = 200;
                let respBody = null;
                const res = {
                    status(code) { status = code; return this; },
                    json(d) { respBody = d; return this; },
                    setHeader() {},
                };
                await routes[method].get(routePath)({ body }, res);
                return { status, body: respBody };
            };

            const health = await callJson('get', '/health');
            for (const r of ['/host-ram', '/server-ram-clear', '/sqlite-clear', '/sqlite-fts', '/sqlite-vault-list', '/sqlite-vault-restore']) {
                assert.ok(health.body.routes.includes(r), `missing ${r}`);
            }

            const host = await callJson('get', '/host-ram');
            assert.equal(host.status, 200);
            assert.ok(host.body.cache_policy && host.body.caches.chats.usedBytes === 123);
            assert.equal(host.body.sqlite.entries, 7);

            const clr = await callJson('post', '/server-ram-clear');
            assert.equal(clr.body.ok, true);
            assert.equal(cacheCleared, 1);

            const sqClr = await callJson('post', '/sqlite-clear');
            assert.equal(sqClr.body.ok, true);
            assert.equal(sqliteCleared, 1);

            const sqFts = await callJson('post', '/sqlite-fts', { mode: 'on' });
            assert.equal(sqFts.body.ok, true);
            assert.equal(ftsMode, 'on');

            const vList = await callJson('post', '/sqlite-vault-list', { limit: 15 });
            assert.equal(vList.status, 200);
            assert.equal(vList.body.snapshots[0].limit, 15);

            const badRestore = await callJson('post', '/sqlite-vault-restore', { id: 0 });
            assert.equal(badRestore.status, 400);

            const okRestore = await callJson('post', '/sqlite-vault-restore', { id: 42 });
            assert.equal(okRestore.status, 200);
            assert.equal(okRestore.body.id, 42);

            // Absent sqliteStore yields 404 so client falls back to /api/worldinfo/*
            const routes2 = { get: new Map(), post: new Map() };
            await plugin.init(
                { get: (p, h) => routes2.get.set(p, h), post: (p, h) => routes2.post.set(p, h) },
                { serverDirectory: sb.root, sqliteStore: null, sqliteMod: {} },
            );
            let st404 = 200;
            await routes2.post.get('/sqlite-vault-list')({ body: {} }, {
                status(c) { st404 = c; return this; },
                json() { return this; },
            });
            assert.equal(st404, 404);
        });

        assert.equal((await syntaxCheckJs(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/server-ram-panel.js'))).ok, true);
        assert.equal((await syntaxCheckJs(path.join(ROOT_DIR, 'templates/st-v10-server-plugin.mjs'))).ok, true);
    } finally {
        globalThis.__ST_SERVER_RAM_BUS__ = prevBus;
        globalThis.__ST_SERVER_RAM_CFG__ = prevCfg;
    }
});

test('P163 [v11.8.0 A3 Unified Plugin Transport, /server-ram Routes & Opt-In Scroll Anim Pause]: memoizes disabled plugin on non-JSON 404, keeps JSON 404 non-poisoning, serves /server-ram & /server-ram-scan, drops normalizeDrawerHandle, and defaults pauseAnimOnScroll OFF', async () => {
    const pluginClient = await import('../templates/st-v10-plugin-client.js');
    const plugin = await import('../templates/st-v10-server-plugin.mjs');
    const { createScrollActivityScheduler } = await import('../extensions/ST-SpeedBoost/chat-viewport.js');

    pluginClient.resetPluginAvailability();
    const seen = [];
    const html404Fetch = async (url) => {
        seen.push(url);
        if (url.includes('/api/plugins/')) {
            return { ok: false, status: 404, headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'text/html' : null) } };
        }
        return { ok: true, status: 200, headers: { get: () => 'application/json' } };
    };
    const r1 = await pluginClient.fetchPluginFirst('/api/plugins/st-lagfix-server/wi-page', '/api/worldinfo/st-v9-page', {}, { fetchFn: html404Fetch });
    const r2 = await pluginClient.fetchPluginFirst('/api/plugins/st-lagfix-server/wi-page', '/api/worldinfo/st-v9-page', {}, { fetchFn: html404Fetch });
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(pluginClient.getPluginAvailability(), false, 'HTML 404 must mark plugin unavailable');
    assert.equal(seen.filter((u) => u.includes('/api/plugins/')).length, 1, 'must try missing plugin URL only once');

    pluginClient.resetPluginAvailability();
    const json404Fetch = async (url) => {
        if (url.includes('/api/plugins/')) {
            return { ok: false, status: 404, headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/json; charset=utf-8' : null) } };
        }
        return { ok: true, status: 200, headers: { get: () => 'application/json' } };
    };
    const j1 = await pluginClient.fetchPluginFirst('/api/plugins/st-lagfix-server/sqlite-vault-list', '/api/worldinfo/sqlite-vault-list', {}, { fetchFn: json404Fetch });
    assert.equal(j1.status, 200);
    assert.equal(pluginClient.getPluginAvailability(), true, 'JSON 404 from mounted plugin must not poison plugin availability');
    pluginClient.resetPluginAvailability();

    const prevBus = globalThis.__ST_SERVER_RAM_BUS__;
    const prevCfg = globalThis.__ST_SERVER_RAM_CFG__;
    try {
        await withMockStSandbox({ prefix: 'st-p163-srvram-' }, async (sb) => {
            sb.write('server.js', '// mock');
            sb.write('data/default-user/worlds/w1.json', '{"entries":{}}');
            globalThis.__ST_SERVER_RAM_CFG__ = undefined;
            globalThis.__ST_SERVER_RAM_BUS__ = { caches: {} };
            const routes = { get: new Map(), post: new Map() };
            await plugin.init(
                { get: (p, h) => routes.get.set(p, h), post: (p, h) => routes.post.set(p, h) },
                { serverDirectory: sb.root, userDirs: { worlds: path.join(sb.root, 'data/default-user/worlds') } },
            );
            const invoke = async (method, routePath, body = {}) => {
                let status = 200;
                let payload = null;
                await routes[method].get(routePath)({ body }, {
                    status(c) { status = c; return this; },
                    json(d) { payload = d; return this; },
                });
                return { status, body: payload };
            };
            const health = await invoke('get', '/health');
            assert.equal(health.body.routes.includes('/server-ram'), true);
            assert.equal(health.body.routes.includes('/server-ram-scan'), true);
            const bad = await invoke('post', '/server-ram', { budget_mb: 0 });
            assert.equal(bad.status, 400);
            const ok = await invoke('post', '/server-ram', { budget_mb: 999999, mode: 'auto' });
            assert.equal(ok.status, 200);
            assert.equal(ok.body.was_clamped, true);
            const scan = await invoke('post', '/server-ram-scan');
            assert.equal(scan.status, 200);
            assert.equal(scan.body.ok, true);
            assert.equal(scan.body.worlds.count, 1);
        });
    } finally {
        globalThis.__ST_SERVER_RAM_BUS__ = prevBus;
        globalThis.__ST_SERVER_RAM_CFG__ = prevCfg;
    }

    const drawerSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/drawer-ui.js'), 'utf8');
    assert.equal(drawerSrc.includes('normalizeDrawerHandle'), false, 'normalizeDrawerHandle should be removed');
    const panelSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/server-ram-panel.js'), 'utf8');
    assert.equal(panelSrc.includes('/api/plugins/st-lagfix-server/server-ram'), true);
    assert.equal(panelSrc.includes('/api/plugins/st-lagfix-server/server-ram-scan'), true);

    const anim = { playState: 'running', effect: { getComputedTiming: () => ({ iterations: Infinity }) }, pause() { this.playState = 'paused'; }, play() { this.playState = 'running'; } };
    const cls = new Set(['st-smooth-gpu', 'st-pause-anim-scroll']);
    const fakeDoc = {
        documentElement: { classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) } },
        getAnimations: () => [anim],
    };
    const sched = createScrollActivityScheduler({ uiLockMs: 25, heavySettleMs: 90, targetWindow: {}, targetDocument: fakeDoc });
    sched.markChatScroll();
    assert.equal(anim.playState, 'paused');
    sched.resumePausedAnimations();
    assert.equal(anim.playState, 'running', 'turning pauseAnimOnScroll off must resume paused animations immediately');
});

test('P164 [v11.8.0 A1 PatchUnit Parity, Structural Adapter & Lorebook 409 Upgrade]: moves applyAnchorReplacements to structural-patcher, derives PATCH_INSPECTOR_STATUS_KEY from CORE_PATCH_UNITS, upgrades v11.5.1 worldinfo.js with 409 guard (LF & CRLF), and keeps deprecated bridges loadable', async () => {
    const { applyAnchorReplacements } = await import('../modules/structural-patcher.mjs');
    const waveMod = await import('../modules/patches/wave-http-boot-patch.mjs');
    const { CORE_PATCH_UNITS } = await import('../modules/patch-units.mjs');
    const { PATCH_INSPECTOR_STATUS_KEY } = await import('../modules/patch-registry.mjs');
    const { inspectCorePatches } = await import('../modules/core-patch-inspector.mjs');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');
    const { patchWorldInfoServer } = await import('../modules/patches/worldinfo-server-patch.mjs');

    assert.equal(waveMod.applyAnchorReplacements, applyAnchorReplacements, 'wave-http-boot-patch must re-export shared applyAnchorReplacements');
    const drifted = 'function demo() {\n  /* c */ const  x  =  1 ;\n  return  x ;\n}';
    const updated = applyAnchorReplacements(drifted, [['const x = 1;', () => 'const x = 2;']]);
    assert.ok(updated && updated.includes('const x = 2;'), 'applyAnchorReplacements must handle formatting/comment drift');
    assert.equal(applyAnchorReplacements('abc def', [['abc def', () => '1'], ['def', () => '2']]), null, 'overlapping specs must return null');

    const unitKeys = new Set(CORE_PATCH_UNITS.map((u) => u.id));
    for (const key of Object.keys(PATCH_INSPECTOR_STATUS_KEY)) {
        if (key === 'opt_mobile_boost_ext' || key === 'create_start_fast') continue;
        assert.equal(unitKeys.has(key), true, `CORE_PATCH_UNITS missing ${key}`);
    }
    const inspectorLines = fs.readFileSync(path.join(ROOT_DIR, 'modules/core-patch-inspector.mjs'), 'utf8').split(/\r?\n/).length;
    assert.equal(inspectorLines < 260, true, `Expected lean core-patch-inspector.mjs (<260 lines), got ${inspectorLines}`);

    await withMockStSandbox({ prefix: 'st-p164-insp-' }, async (sb) => {
        sb.write('Start-Bun.bat', 'if /i not "%ST_LAGFIX_KEEP_QUICKEDIT%"=="1" set "ST_LAGFIX_QUICKEDIT_DISABLED=1"\nset UV_THREADPOOL_SIZE=8\nset ST_SERVER_RAM_BUDGET_MB=4096\nset BUN_JSC_gcMaxHeapSize=4294967296\n');
        const res = inspectCorePatches(sb.root, false, 'win32');
        for (const statusKey of Object.values(PATCH_INSPECTOR_STATUS_KEY)) {
            assert.equal(typeof res[statusKey], 'string', `inspectCorePatches missing status key ${statusKey}`);
        }
        assert.equal(res.startBunStatus, 'already_applied');
    });

    for (const crlf of [false, true]) {
        await withMockStSandbox({ prefix: 'st-p164-wi409-' }, async (sb) => {
            const v1151Wi = [
                "import { applyServerRamUpdate } from '../st-server-ram-core.js';",
                'export const router = express.Router();',
                "router.post('/names', () => {});",
                "router.post('/server-ram', () => {});",
                'const _stWiParsedCache = new Map();',
                'function __ST_INVALIDATE_SETTINGS_RESP_CACHE__() {}',
                "router.post('/edit-entry', async (request, response) => {",
                '    const book = _stWiGetParsedBook(pathToFile);',
                '    if (!book || !book.entries || typeof book.entries !== \'object\') {',
                "        return response.status(400).send({ ok: false, error: 'Invalid world book on disk' });",
                '    }',
                '    return response.send({ ok: true });',
                '});',
            ].join(crlf ? '\r\n' : '\n');
            sb.write('src/endpoints/worldinfo.js', v1151Wi);
            assert.equal(isCoreHookApplied('patch_worldinfo_perf', 'src/endpoints/worldinfo.js', v1151Wi), false, 'v11.5.1 worldinfo.js missing 409 guard must be detected');
            const backup = { backupFile() {}, recordCreated() {}, restoreSingleFile() {} };
            const r = await patchWorldInfoServer({ stPath: sb.root, backup });
            assert.equal(r.status, 'applied');
            const after = sb.read('src/endpoints/worldinfo.js');
            assert.equal(after.includes('characterFilter_schema_migration'), true);
            assert.equal(isCoreHookApplied('patch_worldinfo_perf', 'src/endpoints/worldinfo.js', after), true);
        });
    }

    for (const rel of ['worldinfo-patches.mjs', 'chats-and-tokens.mjs', 'frontend-and-server.mjs', 'waves-v8-v9-v10.mjs']) {
        assert.equal(fs.existsSync(path.join(ROOT_DIR, 'modules/patches', rel)), false, `Deprecated bridge ${rel} should be removed in v11.9.0`);
    }
});

test('P165 [v11.9.0 ST 1.20.1 Cross-Patch Parity]: patch_sqlite_index matches _stSearchPoolV120, _deleteWorldInfoRaw invalidates _stWiParsedCache, and post-condition guard blocks partial applied lies (LF & CRLF)', async () => {
    const { applySqliteIndexPatch } = await import('../modules/patches/sqlite-index-patch.mjs');
    const { applyRamCachesPatch } = await import('../modules/patches/ram-caches-and-tokens-patch.mjs');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');

    const v120PooledChats = [
        "import fs from 'node:fs';",
        'function invalidateChatRamCaches(chatFilePath) {',
        '    if (!chatFilePath) return;',
        '}',
        'async function getChatInfo(pathToFile, additionalData = {}, withMetadata = false) {',
        '    // chatInfoRamCache.get(_ciKey)',
        '    if (true) {',
        '        if (_ciHit && _ciHit.mtimeMs === stats.mtimeMs && _ciHit.size === stats.size) {',
        '            chatInfoRamCache.delete(_ciKey);',
        '            chatInfoRamCache.set(_ciKey, _ciHit);',
        '            return { ..._ciHit.base, ...additionalData };',
        '        }',
        "        let firstLine = '';",
        '                chatInfoRamCache.set(_ciKey, { mtimeMs: stats.mtimeMs, size: stats.size, base: _ciBase });',
        '                return chatData;',
        '    }',
        '}',
        'function trySaveChat(chatData, filePath) {',
        '    tryWriteFileSync(filePath, jsonlData);',
        '}',
        'function grp() {',
        '    if (true) {',
        '        if (tryDeleteFile(chatFilePath)) {',
        '            return response.send({ ok: true });',
        '        }',
        '    }',
        '}',
        "router.post('/search', async function (request, response) {",
        '    if (true) {',
        '        // _stSearchPoolV120',
        '        const _stBatchSize = 8;',
        '        for (let _stBase = 0; _stBase < chatFiles.length && results.length < limit; _stBase += _stBatchSize) {',
        '            const _stSlice = chatFiles.slice(_stBase, _stBase + _stBatchSize);',
        '            const _stBatchRes = await Promise.all(_stSlice.map(async ({ filePath, pngFile, groupId }) => {',
        '                const matcher = query ? createTextMatcher() : null;',
        '                const chatInfo = await getChatInfo(filePath, {}, false, matcher);',
        "                const hasMatch = chatInfo.match || createTextMatcher()([chatInfo.file_id ?? '']);",
        '                if (!chatInfo.file_name) return null;',
        '                if (query && chatInfo.chat_items === 0 && !hasMatch) return null;',
        '                if (!query || hasMatch) {',
        '                    return {',
        '                        file_name: chatInfo.file_id,',
        '                        file_size: chatInfo.file_size,',
        '                        message_count: chatInfo.chat_items,',
        '                        is_empty: chatInfo.is_empty,',
        '                        last_mes: chatInfo.last_mes,',
        '                        preview_message: getPreviewMessage(chatInfo.mes),',
        '                        match_message: chatInfo.match_message ? getMatchPreview(chatInfo.match_message, fragments) : undefined,',
        '                        avatar: pngFile,',
        '                        group: groupId,',
        '                    };',
        '                }',
        '                return null;',
        '            }));',
        '            for (let _bi = 0; _bi < _stBatchRes.length && results.length < limit; _bi++) {',
        '                if (_stBatchRes[_bi]) results.push(_stBatchRes[_bi]);',
        '            }',
        '        }',
        '    }',
        '});',
    ].join('\n');

    for (const eol of ['\n', '\r\n']) {
        await withMockStSandbox({ prefix: 'st-p165-st1201-' }, async (sb) => {
            sb.write('src/endpoints/chats.js', v120PooledChats.replace(/\n/g, eol));
            sb.write('src/endpoints/worldinfo.js', [
                "import fs from 'node:fs';",
                "import zlib from 'node:zlib';",
                "import os from 'node:os';",
                'export function readWorldInfoFile(directories, name, clone) {',
                "    const worldInfoText = fs.readFileSync(pathToWorldInfo, 'utf8');",
                '    const worldInfo = JSON.parse(worldInfoText);',
                '    return worldInfo;',
                '}',
                "router.post('/get', (request, response) => {",
                '    if (!request.body?.name) {',
                '        return response.sendStatus(400);',
                '    }',
                '',
                '    const file = readWorldInfoFile(request.user.directories, request.body.name, true);',
                '',
                '    return response.send(file);',
                '});',
                "router.post('/delete', (req, res) => { fs.unlinkSync(pathToWorldInfo); });",
                "router.post('/import', (req, res) => {});",
                "router.post('/edit', (req, res) => {});",
            ].join(eol));
            const backup = { backupFile() {}, recordCreated() {}, restoreSingleFile() {} };
            const results = [];
            const recordHookOutcome = (_id, _rel, resObj, label, appliedParts, failedParts) => {
                if (resObj.changed) appliedParts.push(label);
                if (resObj.status === 'incompatible') failedParts.push(`incompatible:${label}`);
                if (resObj.status === 'failed') failedParts.push(resObj.reason);
            };
            await applySqliteIndexPatch({
                stPath: sb.root,
                selected: new Set(['patch_sqlite_index']),
                backup,
                results,
                incompatibleFiles: [],
                recordHookOutcome,
            });
            const chatsAfter = sb.read('src/endpoints/chats.js');
            assert.equal(chatsAfter.includes('const _rawFtsMatches ='), true);
            assert.equal(chatsAfter.includes('stSqliteStore.syncAndSearchChats(chatFiles.map(c => c.filePath), fragments)'), true);
            assert.equal(isCoreHookApplied('patch_sqlite_index', 'src/endpoints/chats.js', chatsAfter), true);

            const wiResults = [];
            await applyRamCachesPatch({
                stPath: sb.root,
                selected: new Set(['patch_ram_caches']),
                backup,
                results: wiResults,
                incompatibleFiles: [],
                recordHookOutcome,
                options: {},
            });
            const wiAfter = sb.read('src/endpoints/worldinfo.js');
            assert.equal(wiAfter.includes("if (typeof _stWiParsedCache !== 'undefined') _stWiParsedCache.delete(p);"), true);
        });
    }
});

test('P166 [v11.9.0 SafeStUpdater & Git Conflict Seam]: detects <<< markers, blocks baseline poisoning, recovers core files without touching data/, generates Update-ST-Safe scripts, and fast-forwards cleanly', async () => {
    const { execFileSync } = await import('node:child_process');
    const {
        hasGitConflictMarkers,
        captureVanillaBaseline,
        inspectGitConflicts,
    } = await import('../modules/vanilla-baseline.mjs');
    const { recoverGitConflictsAndReapply, runSafeStUpdate } = await import('../modules/safe-st-updater.mjs');
    const { buildUpdateStSafeBat, buildUpdateStSafeSh } = await import('../modules/server-ram-policy.mjs');
    const { inspectCorePatches } = await import('../modules/core-patch-inspector.mjs');
    const { synthesizeScanChecklist } = await import('../modules/scan-checklist.mjs');

    const conflictText = [
        'export function helper() {',
        '<<<<<<< Updated upstream',
        '    return 2;',
        '=======',
        '    return 1; // ST-LagFix',
        '>>>>>>> Stashed changes',
        '}',
    ].join('\n');
    assert.equal(hasGitConflictMarkers(conflictText), true);
    assert.equal(hasGitConflictMarkers('export function helper() { return 2; }'), false);
    assert.match(buildUpdateStSafeBat(), /git pull --ff-only/);
    assert.doesNotMatch(buildUpdateStSafeBat(), /--autostash/);
    assert.match(buildUpdateStSafeBat(), /exclude\)public\/scripts\/extensions\/third-party/);
    assert.match(buildUpdateStSafeSh(), /git pull --ff-only/);

    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p166-git-'));
    try {
        const bareDir = path.join(tmpBase, 'origin.git');
        const seedDir = path.join(tmpBase, 'seed');
        const stDir = path.join(tmpBase, 'st');
        const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

        fs.mkdirSync(bareDir, { recursive: true });
        git(bareDir, ['init', '--bare', '-b', 'main']);
        git(tmpBase, ['clone', bareDir, seedDir]);
        git(seedDir, ['config', 'user.name', 'Test Bot']);
        git(seedDir, ['config', 'user.email', 'test@example.invalid']);
        fs.mkdirSync(path.join(seedDir, 'src'), { recursive: true });
        fs.writeFileSync(path.join(seedDir, 'package.json'), JSON.stringify({ name: 'st-mock', version: '1.19.0' }, null, 2));
        fs.writeFileSync(path.join(seedDir, 'server.js'), "console.log('v1');\n");
        fs.writeFileSync(path.join(seedDir, 'src/util.js'), 'export function utilFn() { return 1; }\n');
        git(seedDir, ['add', '.']);
        git(seedDir, ['commit', '-m', 'v1.19.0']);
        git(seedDir, ['push', '-u', 'origin', 'main']);

        git(tmpBase, ['clone', bareDir, stDir]);
        git(stDir, ['config', 'user.name', 'Test Bot']);
        git(stDir, ['config', 'user.email', 'test@example.invalid']);
        fs.mkdirSync(path.join(stDir, 'data/default-user'), { recursive: true });
        fs.writeFileSync(path.join(stDir, 'config.yaml'), 'port: 8000\nlisten: false\n');
        fs.writeFileSync(path.join(stDir, 'data/default-user/settings.json'), '{"secret":"keep-me-100"}');

        // Anti-poisoning check: conflicted file must never enter _st_vanilla_baseline
        assert.equal(captureVanillaBaseline(stDir, 'src/util.js', conflictText, 'disk_unpatched'), false);
        assert.equal(fs.existsSync(path.join(stDir, '_st_vanilla_baseline/files/src/util.js')), false);

        // Simulate UpdateAndStart.bat conflict markers on disk
        fs.writeFileSync(path.join(stDir, 'src/util.js'), conflictText);
        const conflicts = inspectGitConflicts(stDir);
        assert.equal(conflicts.count, 1);
        assert.equal(conflicts.files[0].relPath, 'src/util.js');
        assert.equal(conflicts.files[0].markers, true);

        // Inspector must not report already_applied on conflicted file
        const coreRes = inspectCorePatches(stDir, false, 'win32');
        assert.equal(coreRes.miscStatus, 'incompatible');
        const synth = synthesizeScanChecklist({
            sysInfo: { isAndroid: false, platform: 'win32' },
            isAndroid: false,
            isMac: false,
            platform: 'win32',
            config: { memoryCacheCapacity: '1gb', lazyLoadCharacters: true, useDiskCache: true, thumbnailQuality: 80 },
            settingsStats: { sizeMB: 1, orphanTempFiles: [], bloatedDisabledScripts: [], bloatedDisabledMB: 0, cotRedosCount: 0, cotPatchedCount: 0, fastUiMode: true, reducedMotion: true, noShadows: true, blurStrength: 0 },
            presetsStats: { totalFiles: 0, totalMB: 0, cotRedosPresets: [], cotPatchedPresets: 0, bloatedPresets: [] },
            worldsStats: { totalFiles: 0, totalMB: 0, cotRedosWorlds: [], cotPatchedWorlds: 0, bloatedWorlds: [] },
            cardStats: { cardCount: 0, totalPngMB: 0, totalJsonMB: 0, totalCardUtf16MB: 0, largeCards: [], cotRedosCards: [], duplicateCardScripts: [] },
            duplicateExtensions: [],
            charCacheStats: { totalMB: 0 },
            backupsStats: { totalMB: 0 },
            recommendations: { memoryCacheCapacity: '1gb', ultraLiteCache: '256mb', renderDepth: 3 },
            core: coreRes,
            gitConflicts: conflicts,
        });
        assert.equal(synth.checks[0].id, 'git_merge_conflicts');
        assert.equal(synth.checks[0].severity, 'critical');

        // 1-click recover restores clean src/util.js while preserving data/ byte-identically
        const rec = await recoverGitConflictsAndReapply(stDir, 'default-user', { reapply: false });
        assert.equal(rec.ok, true);
        assert.equal(rec.conflictsAfter.count, 0);
        assert.equal(fs.readFileSync(path.join(stDir, 'src/util.js'), 'utf8').includes('<<<<<<<'), false);
        assert.equal(fs.readFileSync(path.join(stDir, 'data/default-user/settings.json'), 'utf8'), '{"secret":"keep-me-100"}');

        // Push upstream v1.20.1 commit and run Safe ST Update while local file has LagFix marker
        fs.writeFileSync(path.join(seedDir, 'package.json'), JSON.stringify({ name: 'st-mock', version: '1.20.1' }, null, 2));
        fs.writeFileSync(path.join(seedDir, 'src/util.js'), 'export function utilFn() { return 2; }\n');
        git(seedDir, ['add', '.']);
        git(seedDir, ['commit', '-m', 'v1.20.1']);
        git(seedDir, ['push', 'origin', 'main']);

        fs.writeFileSync(path.join(stDir, 'src/util.js'), 'export function utilFn() { return 1; } // _stLagFixTest\n');
        const upd = await runSafeStUpdate(stDir, 'default-user', {
            skipPortCheck: true,
            skipNpmInstall: true,
            skipPermanentBackup: true,
            reapply: false,
        });
        assert.equal(upd.ok, true);
        assert.equal(upd.beforeVersion, '1.19.0');
        assert.equal(upd.afterVersion, '1.20.1');
        assert.equal(upd.updated, true);
        assert.equal(fs.readFileSync(path.join(stDir, 'src/util.js'), 'utf8').trim(), 'export function utilFn() { return 2; }');
        assert.equal(fs.readFileSync(path.join(stDir, 'data/default-user/settings.json'), 'utf8'), '{"secret":"keep-me-100"}');
    } finally {
        fs.rmSync(tmpBase, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// Property 167 (v11.9.0): Pre-Send Latency Optimizations & Opt-In PreSendTracer
// ---------------------------------------------------------------------------
test('P167 [v11.9.0 Pre-Send Latency & PreSendTracer]: verifies O(K) squash parity, microtask token batching, substituteParamsLegacy fast-skip, lossless full-chat save dedup/coalescing, and default-OFF PreSendTracer', async () => {
    const vm = await import('node:vm');
    const ramSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules/patches/ram-caches-and-tokens-patch.mjs'), 'utf8');
    const cbcSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules/patches/chats-buffer-client-patch.mjs'), 'utf8');
    const sbIndexSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/index.js'), 'utf8');
    const sbDrawerSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/drawer-ui.js'), 'utf8');
    const tokenClientSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v8-token-client.js'), 'utf8');

    // 1. O(K) squashSystemMessages parity & single countAsync per contiguous run
    const sqMatch = ramSrc.match(/const newSquash = \[\s*([\s\S]*?)\s*\]\.join\('\\n'\);/);
    assert.ok(sqMatch, 'Missing newSquash block in ram-caches-and-tokens-patch.mjs');
    const sqMethodSrc = vm.runInNewContext(`[${sqMatch[1]}].join('\\n')`);
    let countCalls = 0;
    const tokenHandler = {
        async countAsync(obj) {
            countCalls++;
            return obj.content.length;
        },
    };
    const SquashClass = vm.runInNewContext(`(class { constructor(items) { this.messages = { collection: items, flatten() { return this.collection.slice(); } }; }\n${sqMethodSrc}\n})`, { tokenHandler });
    const makeItems = () => [
        { role: 'system', identifier: 'a', content: 'S1', tokens: 2 },
        { role: 'system', identifier: 'b', content: '', tokens: 0 },
        { role: 'system', identifier: 'c', content: 'S2', tokens: 2 },
        { role: 'system', identifier: 'd', content: 'S3', tokens: 2 },
        { role: 'system', identifier: 'newMainChat', content: 'EXCL', tokens: 4 },
        { role: 'user', identifier: 'u1', content: 'Hi', tokens: 2 },
        { role: 'system', identifier: 'e', content: 'T1', tokens: 2 },
        { role: 'system', identifier: 'f', content: 'T2', tokens: 2 },
    ];
    const sqInst = new SquashClass(makeItems());
    await sqInst.squashSystemMessages();
    assert.deepEqual(
        JSON.parse(JSON.stringify(sqInst.messages.collection.map((m) => ({ role: m.role, id: m.identifier, content: m.content, tokens: m.tokens })))),
        [
            { role: 'system', id: 'a', content: 'S1\nS2\nS3', tokens: 8 },
            { role: 'system', id: 'newMainChat', content: 'EXCL', tokens: 4 },
            { role: 'user', id: 'u1', content: 'Hi', tokens: 2 },
            { role: 'system', id: 'e', content: 'T1\nT2', tokens: 5 },
        ],
    );
    assert.equal(countCalls, 2, 'Expected exactly 1 countAsync call per contiguous run (2 runs total)');

    // 2. Microtask token batching coalesces concurrent calls into 1 HTTP request without setTimeout
    assert.ok(tokenClientSrc.includes('queueMicrotask(() => { void flushQueue(queueKey); });'));
    const origFetch = globalThis.fetch;
    let batchRequests = 0;
    try {
        globalThis.fetch = async (url, init) => {
            batchRequests++;
            const body = JSON.parse(init.body);
            return {
                ok: true,
                json: async () => ({ counts: body.items.map((x) => (x.content || '').length) }),
            };
        };
        const { batchCountOpenAIMessages } = await import('../templates/st-v8-token-client.js');
        const cacheObj = {};
        const reqs = Array.from({ length: 12 }, (_, i) => batchCountOpenAIMessages({
            messages: [{ role: 'user', content: `msg-batch-test-${i}-${Date.now()}` }],
            model: 'gpt-4o',
            full: false,
            cacheObject: cacheObj,
            getStringHashFn: (s) => s,
            getHeadersFn: () => ({ 'Content-Type': 'application/json' }),
            fallbackSingleFn: async () => 0,
        }));
        const counts = await Promise.all(reqs);
        assert.equal(batchRequests, 1, 'Expected 12 concurrent calls to coalesce into 1 microtask batch HTTP request');
        assert.equal(counts.length, 12);
    } finally {
        globalThis.fetch = origFetch;
    }

    // 3. substituteParamsLegacy fast-skip on plain strings without {{
    assert.ok(cbcSrc.includes("if (typeof content === 'string' && !content.includes('{{')) return content;"));
    assert.ok(cbcSrc.includes('_stSkipOaiShadowTokV119'));

    // 4. Lossless full-chat saveChatConditional dedup + in-flight coalescing
    assert.ok(cbcSrc.includes('_stRunCoalescedChatSaveV12'), 'Missing _stRunCoalescedChatSaveV12 wiring in chats-buffer-client-patch.mjs');
    const { runCoalescedChatSave } = await import('../templates/st-v8-chat-io.js');
    const saveState = {
        chatId: 'chat-1',
        this_chid: 0,
        selected_group: null,
        isChatLoading: false,
        isChatSaving: false,
        chatLoadFailed: false,
        chat_metadata: { turn: 1 },
        chat: [
            { is_user: true, is_system: false, name: 'U', mes: 'old message', swipes: ['old message'], swipe_id: 0, variables: [{ hp: 10 }], extra: {} },
            { is_user: false, is_system: false, name: 'A', mes: 'reply', swipes: ['reply'], swipe_id: 0, variables: [{ hp: 10 }], extra: {} },
        ],
        writes: 0,
        releaseSave: null,
    };
    const saveApi = {
        saveChatConditional: () => runCoalescedChatSave({
            newChat: false,
            isChatLoading: saveState.isChatLoading,
            isChatSaving: saveState.isChatSaving,
            getChatLoadFailed: () => saveState.chatLoadFailed,
            getState: () => ({
                hasChatId: true,
                messages: saveState.chat,
                chatMetadata: saveState.chat_metadata,
                chatId: saveState.chatId,
                characterId: saveState.this_chid,
                groupId: saveState.selected_group,
            }),
            coreSaveFn: async () => {
                saveState.writes++;
                await new Promise((res) => { saveState.releaseSave = res; });
            },
        }),
    };
    // Coalesce 2 identical in-flight saves -> 1 write
    const p1 = saveApi.saveChatConditional();
    const p2 = saveApi.saveChatConditional();
    assert.equal(saveState.writes, 1);
    saveState.releaseSave();
    await Promise.all([p1, p2]);
    // 3rd identical save after completion -> still 1 write
    await saveApi.saveChatConditional();
    assert.equal(saveState.writes, 1);
    // Mutating 1 older message -> MUST save
    saveState.chat[0].mes = 'old message EDITED';
    const p3 = saveApi.saveChatConditional();
    assert.equal(saveState.writes, 2);
    saveState.releaseSave();
    await p3;
    // Mutating 1 MVU variable -> MUST save
    saveState.chat[1].variables[0].hp = 9;
    const p4 = saveApi.saveChatConditional();
    assert.equal(saveState.writes, 3);
    saveState.releaseSave();
    await p4;
    // Mutating chat_metadata -> MUST save
    saveState.chat_metadata.turn = 2;
    const p5 = saveApi.saveChatConditional();
    assert.equal(saveState.writes, 4);
    saveState.releaseSave();
    await p5;

    // 5. PreSendTracer defaults OFF, zero listeners when off, caps at 10, privacy-clean report
    assert.ok(sbIndexSrc.includes('preSendTracer: false'));
    assert.ok(sbDrawerSrc.includes('id="st_sb_presend_tracer"'));
    const addedListeners = [];
    const esListeners = [];
    const mockWin = {
        location: { origin: 'http://127.0.0.1:8000' },
        matchMedia: () => ({ matches: false }),
        addEventListener: (ev, _fn) => addedListeners.push(`win:${ev}`),
        removeEventListener: () => {},
        dispatchEvent: () => {},
        fetch: async () => ({ ok: true, status: 200, headers: { get: () => '' } }),
        SillyTavern: {
            getContext: () => ({
                name2: 'TestCard',
                eventTypes: {
                    GENERATION_STARTED: 'gs', MESSAGE_SENT: 'ms', GENERATION_AFTER_COMMANDS: 'gac',
                    WORLDINFO_SCAN_DONE: 'wsd', GENERATE_BEFORE_COMBINE_PROMPTS: 'gbcp',
                    GENERATE_AFTER_COMBINE_PROMPTS: 'gacp', CHAT_COMPLETION_SETTINGS_READY: 'ccsr',
                },
                eventSource: {
                    on: (ev, fn) => esListeners.push([ev, fn]),
                    off: (ev, fn) => { const idx = esListeners.findIndex((x) => x[0] === ev && x[1] === fn); if (idx >= 0) esListeners.splice(idx, 1); },
                },
            }),
        },
    };
    const mockDoc = {
        readyState: 'complete',
        body: { appendChild: () => {} },
        addEventListener: (ev) => addedListeners.push(`doc:${ev}`),
        removeEventListener: () => {},
        getElementById: () => null,
        querySelectorAll: () => [],
        getElementsByTagName: () => [],
        createElement: () => ({ getContext: () => null, style: {}, attachShadow: () => ({ innerHTML: '', getElementById: () => ({ addEventListener: () => {}, classList: { contains: () => false, toggle: () => {} }, style: {} }) }) }),
    };
    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    const prevScreen = globalThis.screen;
    try {
        globalThis.window = mockWin;
        globalThis.document = mockDoc;
        globalThis.screen = { width: 1280, height: 720 };
        const { initLagProfiler } = await import(`../extensions/ST-SpeedBoost/profiler.js?t=${Date.now()}`);
        const prof = initLagProfiler({ enabled: false, preSendTracer: false });
        assert.equal(prof.isPreSendTracerEnabled(), false);
        assert.equal(esListeners.length, 0, 'PreSendTracer must register 0 EventSource listeners when OFF');
        assert.equal(addedListeners.includes('doc:keydown'), false, 'PreSendTracer must not attach keydown when OFF');
        prof.setPreSendTracerEnabled(true);
        assert.equal(prof.isPreSendTracerEnabled(), true);
        assert.ok(esListeners.length > 0, 'PreSendTracer should bind EventSource when enabled');
        for (let i = 0; i < 12; i++) {
            prof.recordPreSendStage('saveChat', 5 + i, { trigger: `test_${i}` });
            prof.recordPreSendStage('promptAssembly', 10, { finish: true, reason: 'done' });
        }
        const traces = prof.getPreSendTraces();
        assert.equal(traces.length, 10, 'PreSendTracer ring buffer must cap at 10 traces');
        const rep = prof.buildReportText();
        assert.ok(rep.includes('[9. PRESENDTRACER'));
        assert.equal(rep.includes('old message EDITED'), false);
        prof.setPreSendTracerEnabled(false);
        assert.equal(esListeners.length, 0, 'Disabling PreSendTracer must detach all EventSource listeners');
    } finally {
        globalThis.window = prevWin;
        globalThis.document = prevDoc;
        if (prevScreen === undefined) delete globalThis.screen;
        else globalThis.screen = prevScreen;
    }
});

// ---------------------------------------------------------------------------
// Property 168 (v11.9.1): Full Prompt/WI Token Pre-Warm (Macro-Safe) & PreSendTracer Split
// ---------------------------------------------------------------------------
test('P168 [v11.9.1 Full Token Pre-Warm & PreSendTracer Split]: upgrades v11.9.0->v11.9.1 (LF & CRLF), skips side-effect/random WI macros, avoids double substituteParams, and splits Frontend/Backend with tokenCallers', async () => {
    const vm = await import('node:vm');
    const { applyOptimizations } = await import('../modules/patcher.mjs');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');

    // 1. Upgrade openai.js & world-info.js from v11.9.0 -> v11.9.1 in BOTH LF and CRLF
    const oaiV119 = [
        'function loadOpenAISettings(data, settings) {',
        '    if (data.openai_settings_lazy === true) { return; }',
        '}',
        'async function populateChatHistory(messages) {',
        '    // [ST-LagFix v11.9.0] _stPreBatchTokV119: warm batch token cache in 1 microtask burst',
        '    const chatPool = [...messages].reverse();',
        '    if (chatPool.length > 1 && typeof tokenHandler?.countAsync === \'function\') {',
        '        const _stWarmLimit = Math.min(chatPool.length, 64);',
        '    }',
        '}',
        'class ChatCompletionMock {',
        '    async squashSystemMessages() { // _stFastSquashV119',
        '    }',
        '}',
        'async function populateChatCompletion() {',
        '    chatCompletion.reserveBudget(3); // every reply is primed with <|start|>assistant<|message|>',
        '    // [ST-LagFix v11.9.0] _stPreWarmStaticPromptsV119: warm 7 static prompt slots in 1 microtask burst',
        '    if (typeof tokenHandler?.countAsync === \'function\') {',
        '        const _stSlots = [\'worldInfoBefore\', \'main\', \'worldInfoAfter\', \'charDescription\', \'charPersonality\', \'scenario\', \'personaDescription\'];',
        '        const _stJobs = [];',
        '        for (const _sk of _stSlots) {',
        '            if (!prompts.has(_sk)) continue;',
        '            if (promptManager.isPromptDisabledForActiveCharacter(_sk) && _sk !== \'main\') continue;',
        '            const _sp = prompts.get(_sk);',
        '            if (!_sp || _sp.injection_position === INJECTION_POSITION.ABSOLUTE || !_sp.content) continue;',
        '            const _pl = { role: _sp.role || \'system\', content: _sp.content };',
        '            if (_sp.name) _pl.name = _sp.name;',
        '            _stJobs.push(tokenHandler.countAsync(_pl));',
        '        }',
        '        if (_stJobs.length > 0) await Promise.all(_stJobs).catch(() => {});',
        '    }',
        '    // Character and world information',
        "    await addToChatCompletion('worldInfoBefore');",
        '}',
    ].join('\n');

    const wiV119 = [
        'async function checkWorldInfo(newEntries) {',
        '        // [ST-LagFix v11.9.0] _stWiBatchTokV119: warm batch token cache in 1 microtask burst',
        '        let ignoresBudget = newEntries.filter(e => e.ignoreBudget).length;',
        '        if (newEntries.length > 1 && typeof getTokenCountAsync === \'function\') {',
        '            const _stWiWarm = [];',
        '            const _stWiMax = Math.min(newEntries.length, 64);',
        '            for (let _wi = 0; _wi < _stWiMax; _wi++) {',
        '                const _we = newEntries[_wi];',
        '                if (!_we || _we.ignoreBudget || !_we.content) continue;',
        '                _stWiWarm.push(getTokenCountAsync(`${substituteParams(_we.content)}\\n`));',
        '            }',
        '            if (_stWiWarm.length > 0) await Promise.all(_stWiWarm).catch(() => {});',
        '        }',
        '',
        '        for (const entry of newEntries) {',
        '            entry.content = substituteParams(entry.content);',
        '        }',
        '}',
    ].join('\n');

    for (const eol of ['\n', '\r\n']) {
        await withMockStSandbox(async ({ root: stPath, write, read }) => {
            write('src/endpoints/presets.js', "router.post('/st-get-openai'); caches.presets; Math.round(mb * 0.04); _stAsyncPresetSaveV52; _stPresetBufSendV6;\n");
            write('src/endpoints/settings.js', 'const wantsLazyOpenAI = request.body?.st_lazy_openai === true;\n');
            write('public/script.js', 'st_lazy_openai: true;\n');
            write('public/scripts/openai.js', oaiV119.replace(/\n/g, eol));
            write('public/scripts/world-info.js', wiV119.replace(/\n/g, eol));

            assert.equal(isCoreHookApplied('patch_openai_presets_lazy', 'public/scripts/openai.js', read('public/scripts/openai.js')), false);
            await applyOptimizations(stPath, 'default-user', ['patch_openai_presets_lazy', 'patch_worldinfo_perf'], {
                isAndroid: false,
                platform: 'win32',
                skipPermanentBackup: true,
            });
            const oaiOut = read('public/scripts/openai.js');
            const wiOut = read('public/scripts/world-info.js');
            assert.ok(oaiOut.includes('_stPreWarmAllPromptsV121'), `openai.js did not upgrade (${eol === '\n' ? 'LF' : 'CRLF'})`);
            assert.ok(oaiOut.includes('Math.min(chatPool.length, 160)'), 'populateChatHistory cap should be bumped to 160');
            assert.equal(isCoreHookApplied('patch_openai_presets_lazy', 'public/scripts/openai.js', oaiOut), true);
            assert.ok(wiOut.includes('_stWiBatchTokV1191'), `world-info.js did not upgrade (${eol === '\n' ? 'LF' : 'CRLF'})`);
            assert.ok(wiOut.includes('Math.min(newEntries.length, 500)'), 'WI warm cap should be bumped to 500');
            assert.ok(wiOut.includes('_stWiSubCache.has(entry)'), 'WI loop should reuse cached substituteParams');
        });
    }

    // 2. Behavioral safety check for WI macro skip + >64 warm-up + single substituteParams on static entries
    const wiSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules/patches/worldinfo-runtime-hooks-patch.mjs'), 'utf8');
    const wiMatch = wiSrc.match(/const wiLoopBatched = \[\s*([\s\S]*?)\s*\]\.join\('\\n'\);/);
    assert.ok(wiMatch, 'Missing wiLoopBatched block');
    const wiCode = vm.runInNewContext(`[${wiMatch[1]}].join('\\n')`);
    const entries = [
        ...Array.from({ length: 80 }, (_, i) => ({ id: i, content: `Static lore ${i}`, ignoreBudget: false })),
        { id: 80, content: '{{setvar::hp::50}}HP updated', ignoreBudget: false },
        { id: 81, content: '{{random::a,b}}Choice', ignoreBudget: false },
        { id: 82, content: '{{roll::1d20}}Roll', ignoreBudget: false },
    ];
    const subCalls = new Map();
    const tokCalls = [];
    const fnBody = `async function run() { ${wiCode}\n entry.content = _stWiSubCache.has(entry) ? _stWiSubCache.get(entry) : substituteParams(entry.content); } return entries; } return run();`;
    const runResult = await vm.runInNewContext(`(async () => { ${fnBody} })()`, {
        newEntries: entries,
        entries,
        substituteParams: (s) => {
            subCalls.set(s, (subCalls.get(s) || 0) + 1);
            return `SUB:${s}`;
        },
        getTokenCountAsync: async (s) => {
            tokCalls.push(s);
            return s.length;
        },
    });
    assert.equal(tokCalls.length, 80, 'All 80 static entries (>64) should be pre-warmed, skipping 3 unsafe macro entries');
    assert.equal(subCalls.get('Static lore 0'), 1, 'Static entry must run substituteParams exactly once');
    assert.equal(subCalls.get('Static lore 79'), 1, 'Static entry #80 must run substituteParams exactly once');
    assert.equal(subCalls.get('{{setvar::hp::50}}HP updated'), 1, 'Unsafe setvar entry must run exactly once inside main loop');
    assert.equal(subCalls.get('{{random::a,b}}Choice'), 1, 'Unsafe random entry must run exactly once inside main loop');
    assert.equal(subCalls.get('{{roll::1d20}}Roll'), 1, 'Unsafe roll entry must run exactly once inside main loop');
    assert.equal(runResult[80].content, 'SUB:{{setvar::hp::50}}HP updated');

    // 3. PreSendTracer v1.5.1 splits Frontend vs Backend and records tokenCallers (privacy-clean)
    const drawerSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/drawer-ui.js'), 'utf8');
    assert.ok(drawerSrc.includes('Trước khi gửi (Frontend):') && drawerSrc.includes('Chờ AI (Backend):'));
    assert.ok(drawerSrc.includes('Nguồn gọi Token:'));
    const origWin = globalThis.window;
    const origDoc = globalThis.document;
    const origScreen = globalThis.screen;
    try {
        const mockWin = {
            location: { origin: 'http://127.0.0.1:8000' },
            matchMedia: () => ({ matches: false }),
            addEventListener: () => {},
            removeEventListener: () => {},
            dispatchEvent: () => {},
            fetch: async (url) => {
                if (String(url).includes('/api/backends/')) await new Promise((r) => setTimeout(r, 25));
                else await new Promise((r) => setTimeout(r, 10));
                return { ok: true, status: 200, headers: { get: () => '' } };
            },
            SillyTavern: { getContext: () => ({ name2: 'TestCard' }) },
        };
        const mockDoc = {
            readyState: 'complete',
            body: { appendChild: () => {} },
            addEventListener: () => {},
            removeEventListener: () => {},
            getElementById: () => null,
            querySelectorAll: () => [],
            getElementsByTagName: () => [],
            createElement: () => ({ getContext: () => null, style: {}, attachShadow: () => ({ innerHTML: '', getElementById: () => ({ addEventListener: () => {}, classList: { contains: () => false, toggle: () => {} }, style: {} }) }) }),
        };
        globalThis.window = mockWin;
        globalThis.document = mockDoc;
        globalThis.screen = { width: 1280, height: 720 };
        const { initLagProfiler } = await import(`../extensions/ST-SpeedBoost/profiler.js?v1191=${Date.now()}`);
        const prof = initLagProfiler({ enabled: false, preSendTracer: true });
        prof.recordPreSendStage('listeners', 1, { trigger: 'p168_test' });
        await mockWin.fetch('/api/tokenizers/st-v8-batch-count', { method: 'POST' });
        await mockWin.fetch('/api/backends/chat-completions/generate', { method: 'POST' });
        const traces = prof.getPreSendTraces();
        assert.equal(traces.length, 1);
        assert.ok(traces[0].stages.frontendMs >= 0, 'frontendMs must be recorded');
        assert.ok(traces[0].stages.backendWait >= 10, 'backendWait must be recorded');
        assert.ok(Array.isArray(traces[0].tokenCallers) && traces[0].tokenCallers.length >= 1, 'tokenCallers must capture caller stats');
        assert.equal(traces[0].tokenCallers[0].count, 1);
        const rep = prof.buildReportText();
        assert.ok(rep.includes('frontend=') && rep.includes('tokenCallers:'));
        prof.setPreSendTracerEnabled(false);
    } finally {
        globalThis.window = origWin;
        globalThis.document = origDoc;
        if (origScreen === undefined) delete globalThis.screen;
        else globalThis.screen = origScreen;
    }
});

// ---------------------------------------------------------------------------
// Property 169 (v12.0.0 Wave 1): CoreFilePatchPipeline (Result<Ok,Err>) & Real WI/Regex Sidecars
// ---------------------------------------------------------------------------
test('P169 [v12.0.0 Wave 1 Pipeline & Sidecars]: Result<Ok,Err> catches false-green post-conditions, ownership plan maps multi-owner files, and WI/Regex sidecars run standalone', async () => {
    const { ok, err, buildFileOwnershipPlan, verifyCommittedPatchPostConditions } = await import('../modules/core-file-pipeline.mjs');
    const { createWiHeightStore, computeWiVisibleRange, detectWiScrollerCached, runWiBatchedToggle } = await import('../templates/st-v12-wi-virtualizer.js');
    const { compileRegexReplacePlan, runCompiledRegexPlan, splitRegexTopLevelAlts, extractRegexRequiredLiteral, computeRegexWindowRange, computeRegexSpacerHeights } = await import('../templates/st-v12-regex-virtualizer.js');
    const { CORE_PATCH_SIDECARS } = await import('../modules/core-patch-specs.mjs');

    // 1. Result helpers & ownership plan
    assert.deepEqual(ok(42), { ok: true, value: 42 });
    assert.deepEqual(err('E_TEST', 'boom', { a: 1 }), { ok: false, code: 'E_TEST', message: 'boom', meta: { a: 1 } });
    const mockReg = new Map([
        ['p1', { targets: ['public/script.js', 'src/a.js'] }],
        ['p2', { targets: ['public/script.js'] }],
    ]);
    const owners = buildFileOwnershipPlan(['p1', 'p2'], mockReg, () => true);
    assert.deepEqual(owners.get('public/script.js'), ['p1', 'p2']);
    assert.deepEqual(owners.get('src/a.js'), ['p1']);

    // 2. Post-condition gate downgrades false-green applied result to failed
    const results = [{ id: 'p1', status: 'applied', message: 'ok' }, { id: 'p2', status: 'skipped', message: 'ok' }];
    const incomp = [];
    const post = verifyCommittedPatchPostConditions({
        stPath: '/fake',
        orderedPatchIds: ['p1', 'p2'],
        results,
        incompatibleFiles: incomp,
        patchRegistryMap: mockReg,
        hasCoreHookPredicateFn: (_id, rel) => rel === 'public/script.js',
        isCoreHookAppliedFn: (id) => id === 'p1',
        isSafeCoreCodeRelPathFn: () => true,
        readFileFn: () => '// file text',
    });
    assert.equal(post.ok, false);
    assert.equal(post.code, 'POST_CONDITION_MISMATCH');
    assert.equal(results[0].status, 'applied');
    assert.equal(results[1].status, 'failed');
    assert.equal(incomp.length, 1);
    assert.equal(incomp[0].checkId, 'p2');

    // 3. Single-owner sidecar registration
    assert.ok(CORE_PATCH_SIDECARS.patch_worldinfo_perf.some(([tpl]) => tpl === 'templates/st-v12-wi-virtualizer.js'));
    assert.ok(CORE_PATCH_SIDECARS.patch_frontend_render_perf.some(([tpl]) => tpl === 'templates/st-v12-regex-virtualizer.js'));

    // 4. WI virtualizer sidecar standalone checks
    const hs = createWiHeightStore({ defaultClosedH: 50, defaultOpenH: 300 });
    assert.equal(hs.get('u1', false), 50);
    assert.equal(hs.get('u1', true), 300);
    hs.set('u1', 120.4);
    assert.equal(hs.get('u1', false), 120);
    const rng = computeWiVisibleRange({ total: 100, scrollTop: 1000, viewportHeight: 500, overscanPx: 100, getItemHeight: () => 50 });
    assert.ok(rng.start >= 16 && rng.end <= 34 && rng.totalHeight === 5000);
    const scroller = { isConnected: true, clientHeight: 400, scrollHeight: 1200 };
    assert.equal(detectWiScrollerCached({ _cachedScroller: scroller }, null), scroller);
    const seen = [];
    await new Promise((res) => runWiBatchedToggle([1, 2, 3, 4], (x) => seen.push(x), { batchSize: 2, onDone: res }));
    assert.deepEqual(seen, [1, 2, 3, 4]);

    // 5. Regex virtualizer & plan sidecar standalone checks
    const plan = compileRegexReplacePlan('[$1|{{match}}|$<tag>]');
    assert.equal(runCompiledRegexPlan(plan, ['FULL', 'CAP1', { tag: 'T9' }]), '[CAP1|FULL|T9]');
    assert.deepEqual(splitRegexTopLevelAlts('foo|(a|b)|bar'), ['foo', '(a|b)', 'bar']);
    assert.equal(extractRegexRequiredLiteral('<div\\s+class="abc">.*', 'i'), 'class="abc">');
    const wr = computeRegexWindowRange({ total: 120, top: 0, scrollTop: 920, viewportHeight: 600, rowHeight: 46, gap: 4, maxMounted: 28 });
    assert.ok(wr.end - wr.start <= 28);
    const sp = computeRegexSpacerHeights({ total: 120, start: wr.start, end: wr.end, stride: wr.stride, gap: 4 });
    assert.ok(sp.topPx >= 0 && sp.bottomPx >= 0);
});

// ---------------------------------------------------------------------------
// Property 170 (v12.0.0 Wave 2): Compute Worker (WI Aho-Corasick, Char Index, Lossless Save Hash)
// ---------------------------------------------------------------------------
test('P170 [v12.0.0 Wave 2 Compute Worker]: verifies wi_scan Vietnamese/CJK/ASCII parity (200 trials), sync char search index, lossless save_hash & safe fallback', async () => {
    const { createRng, pick } = await import('./helpers/mock-st-sandbox.mjs');
    const { createComputeKernel } = await import('../templates/st-v12-compute-worker.js');
    const { computeSaveHashWorker, getReadyCharIndex, getComputeWorkerStats } = await import('../templates/st-v12-worker-client.js');
    const { fastSearchEntitiesUI } = await import('../templates/st-v9-wi-client.js');
    const { CORE_PATCH_SIDECARS } = await import('../modules/core-patch-specs.mjs');

    assert.ok(CORE_PATCH_SIDECARS.patch_v8_wave3_boot_ui.some(([tpl]) => tpl === 'templates/st-v12-compute-worker.js'));
    assert.ok(CORE_PATCH_SIDECARS.patch_v8_wave3_boot_ui.some(([tpl]) => tpl === 'templates/st-v12-worker-client.js'));

    const kernel = createComputeKernel();

    // 1. 200 random Vietnamese / CJK / ASCII wi_scan parity trials (returns Transferable Uint32Array buffers)
    const vocab = ['đồng nhân', 'lạc viên', 'ma pháp', '龍族', '魔法', 'sword', 'shield', 'potion', 'hệ thống'];
    const rng = createRng(1202026);
    for (let t = 0; t < 200; t++) {
        const keywords = [
            { key: vocab[t % vocab.length], eIdx: 0, isSec: false },
            { key: vocab[(t + 3) % vocab.length], eIdx: 1, isSec: false },
            { key: vocab[(t + 5) % vocab.length], eIdx: 1, isSec: true },
        ];
        const text = `${pick(rng, vocab)} hello ${pick(rng, vocab)} ${pick(rng, vocab)}`.toLowerCase();
        const out = kernel.wiScan({
            indexKey: `k_${t}`,
            entryCount: 2,
            keywords,
            bundles: [{ id: 'b0', text }],
        });
        assert.equal(out.results.length, 1);
        assert.equal(out.transfer.length, 2);
        const r = out.results[0];
        assert.equal(r.priHit[0], text.includes(keywords[0].key) ? 1 : 0);
        assert.equal(r.priHit[1], text.includes(keywords[1].key) ? 1 : 0);
        assert.equal(r.secCount[1], text.includes(keywords[2].key) ? 1 : 0);
    }

    // 2. Vietnamese accent-folded char_index_build + synchronous fastSearchEntitiesUI
    const descriptors = [
        { key: 'character.0', name: 'Đặng Thiên Long', tags: ['Kiếm Hiệp', 'Cổ Trang'], highMeta: 'Tác giả A', body: 'Nội dung mẫu' },
        { key: 'character.1', name: 'Alice Wonderland', tags: ['Fantasy'], highMeta: 'Author B', body: 'Tea party' },
    ];
    const idx = kernel.buildCharIndex({ sig: '2:0:1', descriptors });
    assert.equal(idx.entries[0].nameFold, 'dang thien long');
    assert.ok(idx.entries[0].tagsFold.includes('kiem hiep'));
    const entities = descriptors.map((d, i) => ({ type: 'character', id: i, item: { name: d.name, data: { description: d.body, creator: d.highMeta } } }));
    const found = fastSearchEntitiesUI(entities, 'thien long', { getTagNamesFn: (e) => descriptors[e.id].tags });
    assert.equal(found.filteredData.length, 1);
    assert.equal(found.filteredData[0].id, 0);

    // 3. Lossless save_hash parity & mutation sensitivity (1 char edit / 1 MVU var change)
    const basePayload = {
        chatId: 'c1', characterId: 0, groupId: null,
        messages: [
            { is_user: true, is_system: false, name: 'U', mes: 'Xin chào', swipes: ['Xin chào'], swipe_id: 0, variables: [{ hp: 100 }], extra: {} },
            { is_user: false, is_system: false, name: 'A', mes: 'Chào bạn', swipes: ['Chào bạn'], swipe_id: 0, variables: [{ hp: 100 }], extra: {} },
        ],
        metadata: { turn: 1 },
    };
    const h1 = kernel.computeSaveHash(basePayload);
    const h1Repeat = kernel.computeSaveHash(JSON.parse(JSON.stringify(basePayload)));
    assert.equal(h1, h1Repeat);
    const editedMsg = JSON.parse(JSON.stringify(basePayload));
    editedMsg.messages[0].mes = 'Xin chao';
    assert.notEqual(h1, kernel.computeSaveHash(editedMsg));
    const editedVar = JSON.parse(JSON.stringify(basePayload));
    editedVar.messages[1].variables[0].hp = 99;
    assert.notEqual(h1, kernel.computeSaveHash(editedVar));

    // 4. Clean fallback when Worker is absent in Node
    const fb = await computeSaveHashWorker(basePayload, () => h1);
    assert.equal(fb, h1);
    assert.equal(getReadyCharIndex('missing-sig'), null);
    assert.equal(typeof getComputeWorkerStats().enabled, 'boolean');
});

// ---------------------------------------------------------------------------
// Property 171 (v12.0.0 Wave 3): Browser Worker Tokenizer (Static Allowlist + 100/100 Parity + Policy)
// ---------------------------------------------------------------------------
test('P171 [v12.0.0 Wave 3 Browser Worker Tokenizer]: static allowlist blocks traversal, 0 .wasm in repo, policy gates PC>=8GB & 100/100 exact parity vs ST tiktoken', async () => {
    const { createRequire } = await import('node:module');
    const { pathToFileURL } = await import('node:url');
    const { createRng, pick, resolveRealStDir } = await import('./helpers/mock-st-sandbox.mjs');
    const { init: initPlugin } = await import('../templates/st-v10-server-plugin.mjs');
    const {
        resolveStTokenizerModel,
        resolveTiktokenEncoding,
        countOpenAIMessageWithEncoder,
        countTextWithEncoder,
        createFieldTokenCache,
    } = await import('../templates/st-v12-token-worker.js');
    const { shouldEnableTokenWorker, getTokenWorkerStats } = await import('../templates/st-v8-token-client.js');
    const { CORE_PATCH_SIDECARS } = await import('../modules/core-patch-specs.mjs');

    // 1. Registered under single owner patch_v8_wave1_pipeline
    assert.ok(CORE_PATCH_SIDECARS.patch_v8_wave1_pipeline.some(([tpl]) => tpl === 'templates/st-v12-token-worker.js'));

    // 2. Only the audited zero-import st-lagfix-core.wasm kernel is allowed in shipped directories
    const scanDirs = ['modules', 'templates', 'public', 'extensions', 'scripts'];
    const walkFindWasm = (dir) => {
        const hits = [];
        if (!fs.existsSync(dir)) return hits;
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, ent.name);
            if (ent.isDirectory()) hits.push(...walkFindWasm(full));
            else if (ent.name.toLowerCase().endsWith('.wasm')) hits.push(full);
        }
        return hits;
    };
    const allowedCoreWasm = path.join(ROOT_DIR, 'templates', 'st-lagfix-core.wasm');
    const repoWasms = scanDirs.flatMap((d) => walkFindWasm(path.join(ROOT_DIR, d)));
    assert.deepEqual(
        repoWasms,
        fs.existsSync(allowedCoreWasm) ? [allowedCoreWasm] : [],
        `Only templates/st-lagfix-core.wasm is allowed in shipped directories, found: ${repoWasms.join(', ')}`,
    );
    if (fs.existsSync(allowedCoreWasm)) {
        const coreBytes = fs.readFileSync(allowedCoreWasm);
        assert.ok(coreBytes.byteLength <= 160 * 1024, `st-lagfix-core.wasm exceeds 160 KB: ${coreBytes.byteLength}`);
        const coreMod = await WebAssembly.compile(coreBytes);
        assert.deepEqual(WebAssembly.Module.imports(coreMod), [], 'st-lagfix-core.wasm must have 0 imports');
    }

    // 3. Encoding resolution & non-tiktoken / multimodal guards
    assert.equal(resolveStTokenizerModel('gpt-4o-2024-11-20'), 'gpt-4o');
    assert.equal(resolveStTokenizerModel('gpt-4.1-mini'), 'gpt-4o');
    assert.equal(resolveStTokenizerModel('o3-mini'), 'o1');
    assert.equal(resolveTiktokenEncoding('gpt-4o'), 'o200k_base');
    assert.equal(resolveTiktokenEncoding('gpt-4'), 'cl100k_base');
    assert.equal(resolveTiktokenEncoding('gpt-3.5-turbo-0301'), 'cl100k_base');
    assert.equal(resolveTiktokenEncoding('claude-3-7-sonnet'), null);
    assert.equal(resolveTiktokenEncoding('llama-3.1-70b'), null);
    assert.equal(resolveTiktokenEncoding('deepseek-chat'), null);
    assert.equal(resolveTiktokenEncoding('gemini-2.5-pro'), null);
    assert.equal(resolveTiktokenEncoding('o200k_base', 'text'), 'o200k_base');
    assert.equal(resolveTiktokenEncoding('llama3', 'text'), null);
    assert.deepEqual(countOpenAIMessageWithEncoder({ role: 'user', content: [{ type: 'text', text: 'hi' }] }, { encode: () => [] }), { unsupported: true });
    assert.deepEqual(countTextWithEncoder(123, { encode: () => [] }), { unsupported: true });
    assert.deepEqual(countTextWithEncoder('', { encode: () => { throw new Error('unused'); } }), { count: 0 });
    assert.deepEqual(countTextWithEncoder('bad', { encode: () => { throw new Error('disallowed'); } }), { unsupported: true });

    // 4. Auto-enable policy matrix (PC >= 8 GB ON; Android / low-RAM / Ultra-Lite / disabled OFF)
    assert.equal(shouldEnableTokenWorker({ global: {}, navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', deviceMemory: 8 }, document: null }), true);
    assert.equal(shouldEnableTokenWorker({ global: {}, navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }, document: null }), true);
    assert.equal(shouldEnableTokenWorker({ global: {}, navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Mobile)', deviceMemory: 12 }, document: null }), false);
    assert.equal(shouldEnableTokenWorker({ global: {}, navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0)', deviceMemory: 4 }, document: null }), false);
    assert.equal(shouldEnableTokenWorker({ global: { __ST_HOST_RAM_GB__: 6 }, navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0)' }, document: null }), false);
    assert.equal(shouldEnableTokenWorker({ global: { __ST_ULTRA_LITE_ACTIVE__: true }, navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0)', deviceMemory: 16 }, document: null }), false);
    assert.equal(shouldEnableTokenWorker({ global: { __ST_V12_DISABLE_TOKEN_WORKER__: true }, navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0)', deviceMemory: 16 }, document: null }), false);
    assert.equal(shouldEnableTokenWorker({ global: {}, navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0)', deviceMemory: 16 }, document: { documentElement: { classList: { contains: (c) => c === 'st-ultra-lite' } } } }), false);
    assert.equal(typeof getTokenWorkerStats().workerHits, 'number');

    // 5. Static allowlist route tests on st-v10-server-plugin.mjs
    await withTempDir('v12-tok-allow-', async (tmpRoot) => {
        fs.mkdirSync(path.join(tmpRoot, 'node_modules', 'tiktoken', 'lite'), { recursive: true });
        fs.mkdirSync(path.join(tmpRoot, 'node_modules', 'tiktoken', 'encoders'), { recursive: true });
        fs.writeFileSync(path.join(tmpRoot, 'node_modules', 'tiktoken', 'lite', 'tiktoken_bg.wasm'), Buffer.from([0x00, 0x61, 0x73, 0x6d]));
        fs.writeFileSync(path.join(tmpRoot, 'node_modules', 'tiktoken', 'encoders', 'cl100k_base.json'), '{"pat_str":"","special_tokens":{},"bpe_ranks":""}');
        fs.writeFileSync(path.join(tmpRoot, 'secrets.json'), '{"api_key":"TOP_SECRET"}');

        const gets = new Map();
        const mockRouter = { get: (p, fn) => gets.set(p, fn), post: () => {} };
        const okInit = await initPlugin(mockRouter, { serverDirectory: tmpRoot, telemetryPath: path.join(tmpRoot, 'tel.json') });
        assert.equal(okInit, true);

        const callGet = (route, params = {}) => {
            const headers = {};
            let statusCode = 200;
            let payload = null;
            const res = {
                setHeader: (k, v) => { headers[k.toLowerCase()] = v; },
                status: (c) => { statusCode = c; return res; },
                json: (obj) => { payload = obj; return res; },
                end: (buf) => { payload = buf; return res; },
            };
            gets.get(route)({ params }, res);
            return { statusCode, headers, payload };
        };

        const health = callGet('/health');
        assert.equal(health.statusCode, 200);
        assert.ok(health.payload.routes.includes('/tokenizer-asset/:assetId'));

        const wasmRes = callGet('/tokenizer-asset/:assetId', { assetId: 'tiktoken_bg.wasm' });
        assert.equal(wasmRes.statusCode, 200);
        assert.equal(wasmRes.headers['content-type'], 'application/wasm');
        assert.ok(String(wasmRes.headers['cache-control']).includes('immutable'));
        assert.equal(wasmRes.payload.length, 4);

        const encRes = callGet('/tokenizer-asset/:assetId', { assetId: 'cl100k_base.json' });
        assert.equal(encRes.statusCode, 200);

        for (const badId of ['../secrets.json', 'secrets.json', '../../package.json', '__proto__', 'constructor', 'toString', 'unknown.bin', '']) {
            const blocked = callGet('/tokenizer-asset/:assetId', { assetId: badId });
            assert.equal(blocked.statusCode, 404, `Allowlist failed to block: ${badId}`);
        }
    });

    // 6. 100/100 exact token parity vs real ST tiktoken (skipped cleanly when ST_TEST_DIR absent)
    const realStDir = resolveRealStDir();
    const tikDir = realStDir ? path.join(realStDir, 'node_modules', 'tiktoken') : '';
    if (tikDir && fs.existsSync(path.join(tikDir, 'lite', 'tiktoken_bg.wasm'))) {
        const req = createRequire(import.meta.url);
        const stTiktoken = req(path.join(tikDir, 'tiktoken.cjs'));
        const bgMod = await import(pathToFileURL(path.join(tikDir, 'lite', 'tiktoken_bg.js')).href);
        const wasmBytes = fs.readFileSync(path.join(tikDir, 'lite', 'tiktoken_bg.wasm'));
        const inst = await WebAssembly.instantiate(wasmBytes, { './tiktoken_bg.js': bgMod });
        bgMod.__wbg_set_wasm(inst.instance.exports);

        const loadWorkerEnc = (name) => {
            const spec = JSON.parse(fs.readFileSync(path.join(tikDir, 'encoders', `${name}.json`), 'utf8'));
            return new bgMod.Tiktoken(spec.bpe_ranks, spec.special_tokens, spec.pat_str);
        };
        const workerEncoders = {
            o200k_base: loadWorkerEnc('o200k_base'),
            cl100k_base: loadWorkerEnc('cl100k_base'),
        };
        const stEncoders = {
            'gpt-4o': stTiktoken.encoding_for_model('gpt-4o'),
            'gpt-4': stTiktoken.encoding_for_model('gpt-4'),
            'gpt-3.5-turbo': stTiktoken.encoding_for_model('gpt-3.5-turbo'),
            'gpt-3.5-turbo-0301': stTiktoken.encoding_for_model('gpt-3.5-turbo-0301'),
        };
        const fieldCache = createFieldTokenCache();

        const samples = [
            'Xin chào SillyTavern! Đây là tiếng Việt có dấu đầy đủ: ă â đ ê ô ơ ư Ắ Ằ Ẳ Ẵ Ặ.',
            'Luân Hồi Lạc Viên: [HP: 100/100] • Trí tuệ +26 • May mắn 20 (Bạo kích 15%).',
            '日本語のテスト文章：魔法と剣の世界で冒険が始まる。',
            '中文测试：系统提示「检测到隐藏任务」— 奖励：金币 × 500。',
            'Emoji stress: 😀🚀🔥🐉⚔️🛡️✨🇻🇳👩‍💻❤️‍🔥',
            '{"role":"assistant","stats":{"str":-12,"int":26},"tags":["rpg","vn"]}',
            '```js\nfunction sum(a, b) { return a + b; }\nconsole.log(sum(1, 2));\n```',
            'Plain ASCII line with numbers 1234567890 and symbols !@#$%^&*()_+-=[]{}|;:\'",.<>?/',
            '',
            '   leading and trailing   \n\n\twhitespace\r\nlines  ',
        ];
        const models = ['gpt-4o', 'gpt-4', 'gpt-3.5-turbo', 'gpt-3.5-turbo-0301'];
        const rng = createRng(120003);
        let checked = 0;
        try {
            for (let i = 0; i < 100; i++) {
                const model = models[i % models.length];
                const is0301 = model === 'gpt-3.5-turbo-0301';
                const encName = resolveTiktokenEncoding(model);
                const msg = {
                    role: i % 3 === 0 ? 'system' : (i % 3 === 1 ? 'user' : 'assistant'),
                    content: `${pick(rng, samples)} ${pick(rng, samples)}`.slice(0, 600),
                };
                if (i % 4 === 0) msg.name = `Char_${i % 10}`;

                const stEnc = stEncoders[model];
                let expected = is0301 ? 4 : 3;
                for (const [k, v] of Object.entries(msg)) {
                    if (v.length > 0) expected += stEnc.encode(v).length;
                    if (k === 'name') expected += is0301 ? -1 : 1;
                }
                expected += 3 + (is0301 ? 9 : 0);

                const got = countOpenAIMessageWithEncoder(msg, workerEncoders[encName], {
                    is0301,
                    fieldCache,
                    cachePrefix: encName,
                });
                assert.equal(got.unsupported, undefined, `Sample ${i} unexpectedly unsupported`);
                assert.equal(got.count, expected, `Token mismatch on sample ${i} (${model}): got ${got.count}, expected ${expected}`);
                checked++;
            }
            assert.equal(checked, 100);
        } finally {
            for (const e of Object.values(workerEncoders)) { try { e.free(); } catch {} }
            for (const e of Object.values(stEncoders)) { try { e.free(); } catch {} }
        }
    }
});

// ---------------------------------------------------------------------------
// Property 172 (v12.0.1): Dual Send/Stop Icon Fix (CSS + ST 1.20.1 JS) & PreSendTracer Post-Send Split
// ---------------------------------------------------------------------------
test('P172 [v12.0.1 Dual Send/Stop Icon Fix & PreSendTracer Split]: CSS mutual exclusion, ST 1.20.1 LF/CRLF showStopButton + unblockGeneration upgrade & post-send token split', async () => {
    const vm = (await import('node:vm')).default;
    const { applyOptimizations } = await import('../modules/patcher.mjs');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');

    // 1. Pure CSS3 mutual exclusion rule present & no :has() on #rightSendForm
    const sbCss = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    assert.ok(sbCss.includes('#rightSendForm > #mes_stop[style*="flex"] ~ :is(#send_but, #mes_continue, #mes_impersonate)'));
    assert.ok(sbCss.includes('body[data-generating="true"] #rightSendForm > :is(#send_but, #mes_continue, #mes_impersonate)'));
    assert.equal(/#rightSendForm[^{]*:has\(/i.test(sbCss), false);

    // 2. Patch ST 1.20.1 public/script.js (LF & CRLF) with _stStopBtnSyncV1201 & _stKeepStopBtnForActiveExtGen
    for (const eol of ['\n', '\r\n']) {
        await withMockStSandbox({ prefix: 'st-p172-stop-' }, async ({ root: stPath, write, read }) => {
            const sample = [
                'function showStopButton() {',
                "    $('#mes_stop').css({ 'display': 'flex' });",
                '}',
                'function createCharListVirtualController() {}',
                'function memoizePromptRegexTurn() {}',
                'const _v9CharVirt = { scrollToAvatar() {}, scrollToGroupId() {} };',
                '_v9CharVirt.scrollToAvatar(); _v9CharVirt.scrollToGroupId();',
                'function _stFastCharSearchV1149() {}',
                'async function Generate(type, opts, dryRun) {',
                '    if (!dryRun) {',
                '        deactivateSendButtons();',
                '    }',
                '}',
                'function unblockGeneration(type) {',
                "    // Don't unblock if a parallel stream is still running, or if a tool of a reply generated this",
                "    if (type === 'quiet' && (isRunningTools || (streamingProcessor && !streamingProcessor.isFinished))) {",
                '        return;',
                '    }',
                '',
                '    is_send_press = false;',
                '    activateSendButtons();',
                '    setGenerationProgress(0);',
                '    flushEphemeralStoppingStrings();',
                '    flushWIInjections();',
                '}',
                '',
            ].join(eol);
            write('server.js', 'enableV9CompileCache();\n');
            write('public/script.js', sample);
            assert.equal(isCoreHookApplied('patch_v9_wave3_final', 'public/script.js', sample), false);

            const r1 = await applyOptimizations(stPath, 'default-user', ['patch_v9_wave3_final'], { skipPermanentBackup: true });
            assert.equal(r1.ok, true);
            const patched = read('public/script.js');
            assert.ok(patched.includes('_stStopBtnSyncV1201'), `Missing _stStopBtnSyncV1201 for eol=${JSON.stringify(eol)}`);
            assert.ok(patched.includes('_stKeepStopBtnForActiveExtGen'), `Missing _stKeepStopBtnForActiveExtGen for eol=${JSON.stringify(eol)}`);
            assert.ok(patched.includes('|| is_send_press)'), 'unblockGeneration(quiet) must respect active is_send_press');
            assert.equal(isCoreHookApplied('patch_v9_wave3_final', 'public/script.js', patched), true);

            // Runtime check: showStopButton syncs body.dataset.generating = 'true' & quiet unblock keeps send locked
            const ctx = {
                is_send_press: true,
                isRunningTools: false,
                streamingProcessor: null,
                document: { body: { dataset: {} } },
                $: () => ({ css: () => {} }),
                activateSendButtons: () => { ctx.is_send_press = false; delete ctx.document.body.dataset.generating; },
                showStopButton: null,
                setGenerationProgress: () => {},
                flushEphemeralStoppingStrings: () => {},
                flushWIInjections: () => {},
            };
            const showMatch = patched.match(/function showStopButton\(\) \{[\s\S]*?\r?\n\}/);
            const unblockStart = patched.indexOf('let _stActiveQuietGens = 0;');
            const unblockTail = patched.slice(unblockStart).match(/flushWIInjections\(\);\r?\n\}/);
            assert.ok(showMatch && unblockStart >= 0 && unblockTail);
            const unblockBody = patched.slice(unblockStart, unblockStart + unblockTail.index + unblockTail[0].length);
            vm.runInNewContext(`${showMatch[0]}\n${unblockBody}\nthis.show = showStopButton;\nthis.unblock = unblockGeneration;`, ctx);
            ctx.show();
            assert.equal(ctx.document.body.dataset.generating, 'true');
            ctx.unblock('quiet');
            assert.equal(ctx.is_send_press, true, 'quiet unblock must NOT clear active main send');
            assert.equal(ctx.document.body.dataset.generating, 'true');

            // Pass 2 idempotency
            const r2 = await applyOptimizations(stPath, 'default-user', ['patch_v9_wave3_final'], { skipPermanentBackup: true });
            assert.equal(read('public/script.js'), patched);
            assert.ok(r2.results.some((x) => x.id === 'patch_v9_wave3_final' && x.status === 'skipped'));
        });
    }

    // 3. PreSendTracer sets backendSentAt synchronously and routes post-send tokenizers into postSendApis
    const profSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/profiler.js'), 'utf8');
    assert.ok(profSrc.includes('activePreSend.backendSentAt = t0;'));
    assert.ok(profSrc.includes('postSendApis: {'));
    assert.ok(profSrc.includes('(nền sau gửi)'));
    assert.ok(profSrc.includes("p.includes('RecentRequestLog/index.js') && /hookedFetch\\b/.test(line)"));
    const drawerSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/drawer-ui.js'), 'utf8');
    assert.ok(drawerSrc.includes('Token chạy nền sau khi gửi (không chặn gửi)'));
});

// ---------------------------------------------------------------------------
// Property 174 (v12.1.0 PR 2): AllModelTokenWorker (Static Allowlist + 1-Slot LRU + 0-Delta Parity)
// ---------------------------------------------------------------------------
test('P174 [v12.1.0 AllModelTokenWorker]: no dynamic eval, expanded static allowlist + data/_cache guard, 1-slot LRU dispose & 0-delta parity vs real ST', async () => {
    const { pathToFileURL } = await import('node:url');
    const { createRng, pick, resolveRealStDir } = await import('./helpers/mock-st-sandbox.mjs');
    const { init: initPlugin } = await import('../templates/st-v10-server-plugin.mjs');
    const {
        resolveWorkerTokenizerSpec,
        createActiveWebTokenizerSlot,
        countWebTextChunkedWorker,
        countSpTextChunkedWorker,
        countWebOrSpMessageWorker,
        createFieldTokenCache,
    } = await import('../templates/st-v12-token-worker.js');

    // 1. Worker must contain zero dynamic eval / new Function
    const workerSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v12-token-worker.js'), 'utf8');
    assert.equal(/\bnew\s+Function\s*\(/.test(workerSrc), false, 'Worker must not use new Function');
    assert.equal(/\beval\s*\(/.test(workerSrc), false, 'Worker must not use eval');
    assert.ok(workerSrc.includes("import(`${TOKEN_ASSET_BASE}/web-tokenizers.js`)"));

    // 2. Full model resolution matrix
    assert.deepEqual(resolveWorkerTokenizerSpec('gpt-4o'), { backend: 'tiktoken', modelKey: 'o200k_base', encoding: 'o200k_base', assetId: 'o200k_base.json' });
    assert.deepEqual(resolveWorkerTokenizerSpec('gemini-2.5-pro'), { backend: 'sp_model', modelKey: 'gemma', assetId: 'gemma.model' });
    assert.deepEqual(resolveWorkerTokenizerSpec('gemma-3-27b'), { backend: 'sp_model', modelKey: 'gemma', assetId: 'gemma.model' });
    assert.deepEqual(resolveWorkerTokenizerSpec('claude-3-7-sonnet'), { backend: 'hf_json', modelKey: 'claude', assetId: 'claude.json' });
    assert.deepEqual(resolveWorkerTokenizerSpec('llama-3.1-70b'), { backend: 'hf_json', modelKey: 'llama3', assetId: 'llama3.json' });
    assert.deepEqual(resolveWorkerTokenizerSpec('deepseek-chat'), { backend: 'hf_json', modelKey: 'deepseek', assetId: 'deepseek.json' });
    assert.deepEqual(resolveWorkerTokenizerSpec('qwen2.5-72b'), { backend: 'hf_json', modelKey: 'qwen2', assetId: 'qwen2.json' });
    assert.deepEqual(resolveWorkerTokenizerSpec('command-r-plus'), { backend: 'hf_json', modelKey: 'command-r', assetId: 'command-r.json' });
    assert.deepEqual(resolveWorkerTokenizerSpec('command-a'), { backend: 'hf_json', modelKey: 'command-a', assetId: 'command-a.json' });
    assert.deepEqual(resolveWorkerTokenizerSpec('mistral-nemo'), { backend: 'sp_model', modelKey: 'mistral', assetId: 'mistral.model' });
    assert.deepEqual(resolveWorkerTokenizerSpec('nemo'), { backend: 'hf_json', modelKey: 'nemo', assetId: 'nemo.json' });
    assert.deepEqual(resolveWorkerTokenizerSpec('yi-large'), { backend: 'sp_model', modelKey: 'yi', assetId: 'yi.model' });
    assert.deepEqual(resolveWorkerTokenizerSpec('jamba-1.5'), { backend: 'sp_model', modelKey: 'jamba', assetId: 'jamba.model' });
    assert.deepEqual(resolveWorkerTokenizerSpec('nerdstash', 'text'), { backend: 'sp_model', modelKey: 'nerdstash', assetId: 'nerdstash.model' });
    assert.deepEqual(resolveWorkerTokenizerSpec('nerdstash_v2', 'text'), { backend: 'sp_model', modelKey: 'nerdstash_v2', assetId: 'nerdstash_v2.model' });
    assert.equal(resolveWorkerTokenizerSpec('unknown_custom_slug', 'text'), null);
    assert.deepEqual(countWebOrSpMessageWorker({ role: 'user', content: [{ type: 'image_url' }] }, { encode: () => [] }), { unsupported: true });

    // 3. 1-slot LRU evicts and calls dispose() immediately on model switch & clear()
    const disposed = [];
    const slot = createActiveWebTokenizerSlot();
    const makeFakeTok = (name) => ({
        encode: (s) => (s === '\n\n' ? [1, 2] : [1]),
        dispose: () => disposed.push(name),
    });
    const a1 = await slot.acquire({ backend: 'sp_model', modelKey: 'gemma' }, async () => makeFakeTok('gemma'));
    assert.equal(a1.modelKey, 'gemma');
    assert.equal(a1.sepLen, 1);
    const a2 = await slot.acquire({ backend: 'hf_json', modelKey: 'claude' }, async () => makeFakeTok('claude'));
    assert.equal(a2.modelKey, 'claude');
    assert.equal(a2.sepLen, 2);
    assert.deepEqual(disposed, ['gemma']);
    slot.clear();
    assert.deepEqual(disposed, ['gemma', 'claude']);
    assert.equal(slot.getCurrentKey(), '');

    // 4. Expanded allowlist & data/_cache safety on st-v10-server-plugin.mjs
    await withTempDir('v121-tok-allow-', async (tmpRoot) => {
        fs.mkdirSync(path.join(tmpRoot, 'src', 'tokenizers'), { recursive: true });
        fs.mkdirSync(path.join(tmpRoot, 'node_modules', '@agnai', 'web-tokenizers', 'lib'), { recursive: true });
        fs.mkdirSync(path.join(tmpRoot, 'data', '_cache'), { recursive: true });
        fs.writeFileSync(path.join(tmpRoot, 'src', 'tokenizers', 'gemma.model'), Buffer.from([1, 2, 3, 4]));
        fs.writeFileSync(path.join(tmpRoot, 'src', 'tokenizers', 'claude.json'), '{}');
        fs.writeFileSync(path.join(tmpRoot, 'src', 'tokenizers', 'llama3.json'), '{}');
        fs.writeFileSync(path.join(tmpRoot, 'node_modules', '@agnai', 'web-tokenizers', 'lib', 'index.js'), '// wt');
        fs.writeFileSync(path.join(tmpRoot, 'data', '_cache', 'deepseek.json'), '{"ok":true}');

        const gets = new Map();
        const mockRouter = { get: (p, fn) => gets.set(p, fn), post: () => {} };
        const okInit = await initPlugin(mockRouter, { serverDirectory: tmpRoot, telemetryPath: path.join(tmpRoot, 'tel.json') });
        assert.equal(okInit, true);

        const callGet = (assetId) => {
            const headers = {};
            let statusCode = 200;
            let payload = null;
            const res = {
                setHeader: (k, v) => { headers[k.toLowerCase()] = v; },
                status: (c) => { statusCode = c; return res; },
                json: (obj) => { payload = obj; return res; },
                end: (buf) => { payload = buf; return res; },
            };
            gets.get('/tokenizer-asset/:assetId')({ params: { assetId } }, res);
            return { statusCode, headers, payload };
        };

        for (const id of ['gemma.model', 'claude.json', 'llama3.json', 'web-tokenizers.js']) {
            const r = callGet(id);
            assert.equal(r.statusCode, 200, `Expected 200 for ${id}`);
            assert.ok(String(r.headers['cache-control']).includes('immutable'));
        }
        const ds = callGet('deepseek.json');
        assert.equal(ds.statusCode, 200);
        assert.equal(ds.headers['cache-control'], 'public, max-age=86400');
        assert.equal(callGet('qwen2.json').statusCode, 404, 'Missing data/_cache asset must return 404');
        assert.equal(callGet('../secrets.json').statusCode, 404);
    });

    // 5. Real ST 0-delta parity across SentencePiece & HF WebTokenizers (skipped when ST_TEST_DIR absent)
    const realStDir = resolveRealStDir();
    const wtPath = realStDir ? path.join(realStDir, 'node_modules', '@agnai', 'web-tokenizers', 'lib', 'index.js') : '';
    const spPath = realStDir ? path.join(realStDir, 'node_modules', '@agnai', 'sentencepiece-js', 'dist', 'index.js') : '';
    if (wtPath && fs.existsSync(wtPath) && fs.existsSync(spPath)) {
        const { Tokenizer } = await import(pathToFileURL(wtPath).href);
        const { SentencePieceProcessor } = await import(pathToFileURL(spPath).href);
        const samples = [
            'Xin chào SillyTavern! Tiếng Việt đầy đủ dấu: ă â đ ê ô ơ ư Ắ Ằ Ẳ Ẵ Ặ.',
            '日本語のテスト文章：魔法と剣の世界で冒険が始まる。',
            '中文测试：系统提示「检测到隐藏任务」— 奖励：金币 × 500。',
            'Emoji: 😀🚀🔥🐉⚔️🛡️✨🇻🇳👩‍💻',
            '{"role":"assistant","stats":{"str":-12,"int":26},"ok":true}',
            '```js\nfunction test(x) { return x * 2; }\n```',
            'Plain ASCII 1234567890 !@#$%^&*()_+-=[]{}|;:\'",.<>?/',
            '   leading and trailing \n\n  whitespace \r\n lines  ',
        ];
        const longPara = samples.slice(0, 6).join('\n\n').repeat(38);
        const rng = createRng(121002);
        const fieldCache = createFieldTokenCache();

        const referenceChunkedSp = (sp, str) => {
            if (!str.length) return 0;
            if (str.length > 8192 && str.includes('\n\n')) {
                const rawParts = str.split('\n\n');
                if (rawParts.length > 2) {
                    const chunks = [];
                    let cur = '';
                    for (const seg of rawParts) {
                        if (!cur.length) cur = seg;
                        else if (cur.length + 2 + seg.length <= 3500) cur += '\n\n' + seg;
                        else { chunks.push(cur); cur = seg; }
                    }
                    if (cur.length || chunks.length === 0) chunks.push(cur);
                    if (chunks.length > 1) {
                        let total = 0;
                        for (let i = 0; i < chunks.length; i++) {
                            if (i > 0) total += 1;
                            if (chunks[i].length) total += sp.encodeIds(chunks[i]).length;
                        }
                        return total;
                    }
                }
            }
            return sp.encodeIds(str).length;
        };

        const referenceChunkedWeb = (tok, str, sepLen) => {
            if (!str.length) return 0;
            if (str.length > 8192 && str.includes('\n\n')) {
                const rawParts = str.split('\n\n');
                if (rawParts.length > 2) {
                    const chunks = [];
                    let cur = '';
                    for (const seg of rawParts) {
                        if (!cur.length) cur = seg;
                        else if (cur.length + 2 + seg.length <= 3500) cur += '\n\n' + seg;
                        else { chunks.push(cur); cur = seg; }
                    }
                    if (cur.length || chunks.length === 0) chunks.push(cur);
                    if (chunks.length > 1) {
                        let total = 0;
                        for (let i = 0; i < chunks.length; i++) {
                            if (i > 0) total += sepLen;
                            if (chunks[i].length) total += tok.encode(chunks[i]).length;
                        }
                        return total;
                    }
                }
            }
            return tok.encode(str).length;
        };

        let totalChecks = 0;
        for (const spFile of ['gemma.model', 'llama.model']) {
            const fp = path.join(realStDir, 'src', 'tokenizers', spFile);
            if (!fs.existsSync(fp)) continue;
            const stSp = new SentencePieceProcessor();
            await stSp.load(fp);
            const wtSp = await Tokenizer.fromSentencePiece(fs.readFileSync(fp));
            try {
                for (let i = 0; i < 25; i++) {
                    const text = i === 24 ? longPara : `${pick(rng, samples)}\n\n${pick(rng, samples)}`;
                    const gotText = countSpTextChunkedWorker(wtSp, text, fieldCache, `sp:${spFile}`);
                    assert.equal(gotText.count, referenceChunkedSp(stSp, text), `SP text delta on ${spFile} #${i}`);
                    const msg = { role: i % 2 === 0 ? 'user' : 'assistant', content: text };
                    const gotMsg = countWebOrSpMessageWorker(msg, wtSp, { isSentencePiece: true, fieldCache, cachePrefix: `sp:${spFile}` });
                    const expMsg = referenceChunkedSp(stSp, msg.role) + 1 + referenceChunkedSp(stSp, msg.content);
                    assert.equal(gotMsg.count, expMsg, `SP msg delta on ${spFile} #${i}`);
                    totalChecks += 2;
                }
            } finally {
                wtSp.dispose();
            }
        }

        const hfFiles = [
            path.join(realStDir, 'src', 'tokenizers', 'claude.json'),
            path.join(realStDir, 'src', 'tokenizers', 'llama3.json'),
            path.join(realStDir, 'data', '_cache', 'deepseek.json'),
        ];
        for (const fp of hfFiles) {
            if (!fs.existsSync(fp)) continue;
            const raw = fs.readFileSync(fp);
            const stTok = await Tokenizer.fromJSON(raw);
            const wtTok = await Tokenizer.fromJSON(raw);
            const sepLen = stTok.encode('\n\n').length;
            try {
                for (let i = 0; i < 20; i++) {
                    const text = i === 19 ? longPara : `${pick(rng, samples)}\n\n${pick(rng, samples)}`;
                    const gotText = countWebTextChunkedWorker(wtTok, text, fieldCache, `hf:${path.basename(fp)}`, sepLen);
                    assert.equal(gotText.count, referenceChunkedWeb(stTok, text, sepLen), `HF text delta on ${path.basename(fp)} #${i}`);
                    const msg = { role: i % 2 === 0 ? 'system' : 'assistant', content: text };
                    const gotMsg = countWebOrSpMessageWorker(msg, wtTok, { isSentencePiece: false, sepLen, fieldCache, cachePrefix: `hf:${path.basename(fp)}` });
                    const expMsg = referenceChunkedWeb(stTok, msg.role, sepLen) + sepLen + referenceChunkedWeb(stTok, msg.content, sepLen);
                    assert.equal(gotMsg.count, expMsg, `HF msg delta on ${path.basename(fp)} #${i}`);
                    totalChecks += 2;
                }
            } finally {
                stTok.dispose();
                wtTok.dispose();
            }
        }
        assert.ok(totalChecks >= 100, `Expected >=100 parity checks, ran ${totalChecks}`);
    }
});

// ---------------------------------------------------------------------------
// Property 175 (v12.1.0 PR 3): SQLite WAL Cap + WI Worker Prewarm Fix + Lossless Save Hash
// ---------------------------------------------------------------------------
test('P175 [v12.1.0 WAL Cap & v12.0.0 Bug Fixes]: SQLite WAL pragmas/checkpoint/walBytes, WI worker keywords+sig, full JSON save_hash', async () => {
    const { createSqliteStore } = await import('../templates/st-sqlite-store.js');
    const { getOrBuildWiIndex, prewarmBundlesInWorker, clearWiV8Caches } = await import('../templates/st-v8-wi-engine.js');
    const { createComputeKernel } = await import('../templates/st-v12-compute-worker.js');

    // 1. SQLite WAL cap pragmas, checkpointWal(), and walBytes in getStats()
    await withTempDir('v121-wal-cap-', async (tmpDir) => {
        const dbPath = path.join(tmpDir, 'index.sqlite');
        const store = createSqliteStore({ dbPath, isAndroid: false });
        if (store.available && store.journalMode === 'wal') {
            const ac = Number(store.db.prepare('PRAGMA wal_autocheckpoint').get()?.wal_autocheckpoint ?? 0);
            const jsl = Number(store.db.prepare('PRAGMA journal_size_limit').get()?.journal_size_limit ?? 0);
            assert.equal(ac, 1000, 'Expected wal_autocheckpoint = 1000');
            assert.equal(jsl, 16777216, 'Expected journal_size_limit = 16 MB');
            for (let i = 0; i < 40; i++) store.putTokenCount(`tok:test:${i}`, i + 1);
            store.flush();
            const statsBefore = store.getStats();
            assert.equal(typeof statsBefore.walBytes, 'number');
            assert.ok(statsBefore.walBytes >= 0);
            assert.equal(store.checkpointWal('TRUNCATE'), true);
            assert.equal(store.checkpointWal('INVALID_MODE'), true, 'Invalid mode must fall back cleanly to PASSIVE');
        }
        store.close();
    });

    // 2. prewarmBundlesInWorker sends real keywords & index.sig (not undefined index.key / empty arrays)
    clearWiV8Caches();
    const entries = [
        { uid: 1, key: ['Dragon'], keysecondary: ['Fire'], caseSensitive: false, matchWholeWords: false },
        { uid: 2, key: ['Phoenix'], keysecondary: [], caseSensitive: false, matchWholeWords: false },
    ];
    const wiIdx = getOrBuildWiIndex(entries, false, false, null);
    let captured = null;
    await prewarmBundlesInWorker(wiIdx, [{ id: 'b0', text: 'dragon breathes fire' }], {
        async prewarmWorldInfoBundles(indexKey, entryCount, keywords, bundles) {
            captured = { indexKey, entryCount, keywords, bundles };
            return new Map();
        },
    });
    assert.ok(captured, 'Expected worker client to be invoked');
    assert.equal(captured.indexKey, wiIdx.sig, 'Must send index.sig, not undefined index.key');
    assert.equal(captured.entryCount, 2);
    assert.ok(captured.keywords.some((k) => k.key === 'dragon' && k.eIdx === 0 && k.isSec === false));
    assert.ok(captured.keywords.some((k) => k.key === 'fire' && k.eIdx === 0 && k.isSec === true));
    assert.ok(captured.keywords.some((k) => k.key === 'phoenix' && k.eIdx === 1 && k.isSec === false));

    // 3. computeSaveHash hashes full serialized message (catches deep MVU & custom 3rd-party keys)
    const kernel = createComputeKernel();
    const baseMsg = {
        name: 'A',
        mes: 'Hello',
        is_user: false,
        variables: [{ stat_data: { level1: { level2: { hp: 100 } } } }],
        swipe_info: [{ note: 'v1' }],
        tableEditMatches: [1, 2],
        hash_sheets: { s1: 'abc' },
        mqzn_chat_data: { k: 'v' },
    };
    const hBase = kernel.computeSaveHash({ chatId: 'c1', characterId: 0, groupId: null, messages: [baseMsg], metadata: {} });
    const mutate = (fn) => {
        const copy = structuredClone(baseMsg);
        fn(copy);
        return kernel.computeSaveHash({ chatId: 'c1', characterId: 0, groupId: null, messages: [copy], metadata: {} });
    };
    assert.notEqual(mutate((m) => { m.variables[0].stat_data.level1.level2.hp = 99; }), hBase, 'Must detect deep MVU mutation');
    assert.notEqual(mutate((m) => { m.swipe_info[0].note = 'v2'; }), hBase, 'Must detect swipe_info mutation');
    assert.notEqual(mutate((m) => { m.tableEditMatches.push(3); }), hBase, 'Must detect tableEditMatches mutation');
    assert.notEqual(mutate((m) => { m.hash_sheets.s1 = 'xyz'; }), hBase, 'Must detect hash_sheets mutation');
    assert.notEqual(mutate((m) => { m.mqzn_chat_data.k = 'v2'; }), hBase, 'Must detect mqzn_chat_data mutation');
    assert.notEqual(mutate((m) => { m.custom_ext_flag = true; }), hBase, 'Must detect arbitrary custom extension key');
});

// ---------------------------------------------------------------------------
// Property 176 (v12.1.0 PR 3): HeavyCardAccel, Iframe Prioritization, LagDoctor & Budgets
// ---------------------------------------------------------------------------
test('P176 [v12.1.0 HeavyCardAccel & LagDoctor]: openai V121 upgrade (LF/CRLF), metadata coalesce, iframe newest-2, LagDoctor pure diagnosis & line budgets', async () => {
    const { applyOptimizations } = await import('../modules/patcher.mjs');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');
    const { ST_SPEEDBOOST_FILES } = await import('../modules/st-workspace.mjs');
    const { createThIframeScheduler } = await import('../templates/st-v9-iframe-scheduler.js');
    const { analyzeLagDiagnosis, renderLagDoctorHtml } = await import('../extensions/ST-SpeedBoost/lag-doctor.js');

    // 1. Line budgets & ST_SPEEDBOOST_FILES registration
    assert.ok(ST_SPEEDBOOST_FILES.includes('lag-doctor.js'));
    const sbIdxLines = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    const patcherLines = fs.readFileSync(path.join(ROOT_DIR, 'modules/patcher.mjs'), 'utf8').split(/\r?\n/).length;
    assert.ok(sbIdxLines < 650, `ST-SpeedBoost/index.js must stay < 650 lines, got ${sbIdxLines}`);
    assert.ok(patcherLines < 600, `modules/patcher.mjs must stay < 600 lines, got ${patcherLines}`);

    // 2. openai.js upgrade (_stPreWarmAllPromptsV1191 -> V121 & _stPreBatchTokV119 -> V121) + extensions.js _stMetaDebCoalesceV121 (LF & CRLF)
    for (const eol of ['\n', '\r\n']) {
        await withMockStSandbox(async ({ root: stPath, write, read }) => {
            const oaiV1191 = [
                "import { Fuse, DOMPurify } from '../lib.js';",
                'function loadOpenAISettings(data, settings) {',
                '    if (data.openai_settings_lazy === true) {}',
                '}',
                'async function populateChatHistory(messages) {',
                '    // [ST-LagFix v11.9.1] _stPreBatchTokV119: warm batch token cache in 1 microtask burst',
                '    const chatPool = [...messages].reverse();',
                "    if (chatPool.length > 1 && typeof tokenHandler?.countAsync === 'function') {",
                '        const _stWarmLimit = Math.min(chatPool.length, 160);',
                '        const _stWarmJobs = [];',
                '        for (let _wi = 0; _wi < _stWarmLimit; _wi++) {',
                '            const _wp = new Prompt(chatPool[_wi]);',
                '            const _prepared = promptManager.preparePrompt(_wp);',
                '            if (!_prepared?.content) continue;',
                '            const _payload = { role: _prepared.role, content: _prepared.content };',
                '            _stWarmJobs.push(tokenHandler.countAsync(_payload));',
                '        }',
                '        if (_stWarmJobs.length > 0) await Promise.all(_stWarmJobs).catch(() => {});',
                '    }',
                '    for (let index = 0; index < chatPool.length; index++) {',
                '        const chatPrompt = chatPool[index];',
                '',
                '        // We do not want to mutate the prompt',
                '        const prompt = new Prompt(chatPrompt);',
                '        prompt.identifier = `chatHistory-${messages.length - index}`;',
                '        const chatMessage = await Message.fromPromptAsync(promptManager.preparePrompt(prompt));',
                '    }',
                '}',
                'async function populateChatCompletion() {',
                '    chatCompletion.reserveBudget(3); // every reply is primed with <|start|>assistant<|message|>',
                '    // [ST-LagFix v11.9.1] _stPreWarmAllPromptsV1191: warm ALL enabled prompt slots (preset, custom, absolute, extension) in 1 microtask burst',
                "    if (typeof tokenHandler?.countAsync === 'function' && Array.isArray(prompts?.collection)) {",
                '        const _stJobs = [];',
                '        for (let _pi = 0; _pi < prompts.collection.length; _pi++) {',
                '            const _sp = prompts.collection[_pi];',
                '            if (!_sp || !_sp.content) continue;',
                "            if (_sp.identifier && _sp.identifier !== 'main' && promptManager.isPromptDisabledForActiveCharacter?.(_sp.identifier)) continue;",
                "            const _pl = { role: _sp.role || 'system', content: _sp.content };",
                '            if (_sp.name) _pl.name = _sp.name;',
                '            _stJobs.push(tokenHandler.countAsync(_pl));',
                '        }',
                '        if (_stJobs.length > 0) await Promise.all(_stJobs).catch(() => {});',
                '    }',
                '    // Character and world information',
                "    await addToChatCompletion('worldInfoBefore');",
                '}',
            ].join(eol);
            const extJs = [
                'export function cancelDebouncedMetadataSave() {',
                '    if (saveMetadataTimeout) {',
                "        console.debug('Debounced metadata save cancelled');",
                '        clearTimeout(saveMetadataTimeout);',
                '        saveMetadataTimeout = null;',
                '    }',
                '}',
                '',
                'export function saveMetadataDebounced() {',
                '    const context = getContext();',
                '    const groupId = context.groupId;',
                '    const characterId = context.characterId;',
                '',
                '    cancelDebouncedMetadataSave();',
                '',
                '    saveMetadataTimeout = setTimeout(async () => {',
                '        const newContext = getContext();',
                '',
                '        if (groupId !== newContext.groupId) {',
                "            console.warn('Group changed, not saving metadata');",
                '            return;',
                '        }',
                '',
                '        if (characterId !== newContext.characterId) {',
                "            console.warn('Character changed, not saving metadata');",
                '            return;',
                '        }',
                '',
                "        console.debug('Saving metadata...');",
                '        await newContext.saveMetadata();',
                "        console.debug('Saved metadata...');",
                '    }, debounce_timeout.relaxed);',
                '}',
                'function initMenu() {',
                '    let popper = Popper.createPopper(button.get(0), dropdown.get(0), {',
                "        placement: 'top-start',",
                '    });',
                '}',
            ].join(eol);
            write('public/scripts/openai.js', oaiV1191);
            write('public/scripts/extensions.js', extJs);
            write('src/endpoints/presets.js', "export const router = express.Router();\nrouter.post('/st-get-openai', () => {});\n// caches.presets Math.round(mb * 0.04) _stAsyncPresetSaveV52 _stPresetBufSendV6");
            write('src/endpoints/settings.js', 'const wantsLazyOpenAI = request.body?.st_lazy_openai === true;');
            write('public/script.js', 'st_lazy_openai: true');

            await applyOptimizations(stPath, 'default-user', ['patch_openai_presets_lazy', 'patch_frontend_render_perf'], { skipPermanentBackup: true });
            const oaiAfter = read('public/scripts/openai.js');
            assert.ok(oaiAfter.includes('_stPreWarmAllPromptsV121'));
            assert.ok(oaiAfter.includes('_stPreBatchTokV121'));
            assert.equal(oaiAfter.includes('if (_sp.name) _pl.name = _sp.name;'), false, 'V121 prompt prewarm must match Message.createAsync {role, content}');
            assert.equal(isCoreHookApplied('patch_openai_presets_lazy', 'public/scripts/openai.js', oaiAfter), true);

            const extAfter = read('public/scripts/extensions.js');
            assert.ok(extAfter.includes('_stExtPopperNoScroll'));
            assert.ok(extAfter.includes('_stMetaDebCoalesceV121'));
            assert.equal(isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions.js', extAfter), true);
        });
    }

    // 3. Iframe scheduler prioritizes newest 2 messages during CHAT_CHANGED bursts
    const applied = [];
    let now = 1000;
    const sched = createThIframeScheduler({
        messageHeavyBytes: 10,
        messageSettleMs: 100,
        chatSwitchMaxHoldMs: 500,
        perTick: 10,
        nowFn: () => now,
        isChatSwitching: () => true,
        scheduleTick: (fn) => setTimeout(fn, 0),
        applySrcdoc: (el) => applied.push(el.id),
    });
    const mk = (id) => ({ id, name: id, tagName: 'IFRAME', isConnected: true });
    sched.setSrcdoc(mk('TH-message--1--0'), 'x'.repeat(30));
    sched.setSrcdoc(mk('TH-message--8--0'), 'x'.repeat(30));
    sched.setSrcdoc(mk('TH-message--9--0'), 'x'.repeat(30));
    assert.equal(sched.getStats().maxMesId, 9);
    now = 1150;
    sched.flushAll();
    assert.equal(applied[0], 'TH-message--9--0');
    assert.equal(applied[1], 'TH-message--8--0');
    assert.equal(applied[2], 'TH-message--1--0');

    // 4. LagDoctor pure diagnosis & HTML escaping (0 PII)
    const cleanDiag = analyzeLagDiagnosis({});
    assert.equal(cleanDiag.severity, 'ok');
    assert.equal(cleanDiag.score, 100);
    assert.equal(cleanDiag.culprits.length, 0);

    const badDiag = analyzeLagDiagnosis({
        preSendTraces: [{
            stages: { tokenizers: 2400 },
            apis: { tokenizers: { count: 40 } },
            tokenCallers: [{ caller: '/scripts/extensions/third-party/SomeExt/index.js?tok=secret', count: 40, ms: 2400 }],
            slowScripts: [{ url: 'https://cdn.example.com/heavy.js?v=1', fn: 'parse', durMs: 3200 }],
        }],
        sqliteStats: { walBytes: 104 * 1048576 },
        domStats: { iframeCount: 12, heapMB: 2400 },
        tokenWorkerStats: { enabled: true, workerHits: 0, serverFallbacks: 50 },
    });
    assert.equal(badDiag.severity, 'crit');
    assert.ok(badDiag.score < 55);
    assert.ok(badDiag.culprits.length >= 5);
    assert.equal(badDiag.culprits[0].source, 'https://cdn.example.com/heavy.js');
    const html = renderLagDoctorHtml({ ...badDiag, summaryLine: '<script>alert(1)</script>' });
    assert.equal(html.includes('<script>'), false, 'LagDoctor HTML must escape untrusted strings');
    assert.ok(html.includes('&lt;script&gt;'));
});

test('P177 [v12.2.0 Safety Gates 4-7]: WASM binary audit (0 imports, <=160KB), 100MB mem cap <=4MB, 4 forced fallbacks & UI toggle', async () => {
    const bridge = await import('../templates/st-v12-wasm-bridge.js');
    const { splitSafeStreamBlocks } = await import('../templates/st-v8-stream-renderer.js');
    const { SettingsSaveCoordinator } = await import('../templates/st-v8-settings-client.js');
    const { getOrBuildWiIndex, clearWiV8Caches } = await import('../templates/st-v8-wi-engine.js');
    const { renderLagDoctorHtml } = await import('../extensions/ST-SpeedBoost/lag-doctor.js');

    // Gate 6: Binary audit
    const wasmPath = path.join(ROOT_DIR, 'templates', 'st-lagfix-core.wasm');
    assert.equal(fs.existsSync(wasmPath), true, 'templates/st-lagfix-core.wasm must exist');
    const wasmBytes = fs.readFileSync(wasmPath);
    assert.ok(wasmBytes.byteLength > 0 && wasmBytes.byteLength <= 160 * 1024, `Unexpected WASM size: ${wasmBytes.byteLength}`);
    const mod = await WebAssembly.compile(wasmBytes);
    assert.deepEqual(WebAssembly.Module.imports(mod), [], 'WASM must have 0 imports');
    const inst = await WebAssembly.instantiate(mod, {});
    assert.equal(inst.exports.abi_version(), 1);
    assert.equal(inst.exports.io_buf_cap(), 262_144);
    assert.equal(inst.exports.aux_buf_cap(), 65_536);

    // Gate 5: 100 MB streaming memory cap <= 4 MB
    bridge.resetWasmCoreForTest();
    const okInit = await bridge.initWasmCore();
    assert.equal(okInit.ready, true);
    const oneMb = new Uint8Array(1024 * 1024);
    for (let i = 0; i < oneMb.length; i += 4096) oneMb[i] = (i >> 12) & 0xff;
    const h100 = bridge.hashStreamingChunks(Array.from({ length: 100 }, () => oneMb));
    assert.ok(h100 && h100.startsWith('x3b:104857600:'));
    assert.ok(bridge.getWasmCoreStats().memoryBytes <= 4 * 1024 * 1024, `Memory exceeded 4 MB: ${bridge.getWasmCoreStats().memoryBytes}`);

    // Gate 4: 4 forced fallback scenarios (missing, corrupt, ABI mismatch, disabled)
    const wrongAbiWasm = new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7f,
        0x03, 0x02, 0x01, 0x00,
        0x07, 0x0f, 0x01, 0x0b, 0x61, 0x62, 0x69, 0x5f, 0x76, 0x65, 0x72, 0x73, 0x69, 0x6f, 0x6e, 0x00, 0x00,
        0x0a, 0x07, 0x01, 0x05, 0x00, 0x41, 0xe7, 0x07, 0x0b,
    ]);
    const scenarios = [
        ['missing', { overrideSource: async () => { throw new Error('ENOENT'); } }],
        ['corrupt', { overrideSource: new Uint8Array([0, 1, 2, 3, 4, 5]) }],
        ['abi-mismatch', { overrideSource: wrongAbiWasm }],
        ['disabled', { forceDisabled: true }],
    ];
    for (const [label, opts] of scenarios) {
        bridge.resetWasmCoreForTest(opts);
        const res = await bridge.initWasmCore();
        assert.equal(res.ready, false, `${label} should fail open`);
        assert.equal(res.backend, 'js-fallback', `${label} should use js-fallback`);
        assert.equal(bridge.getWasmCoreStats().ready, false);
        assert.ok(bridge.hashStrPair('hello world').includes(':'), `${label} hashStrPair fallback`);
        assert.ok(bridge.hashStr128('hello world').startsWith('h128:'), `${label} hashStr128 fallback`);
        const sp = splitSafeStreamBlocks('Alpha block\n\nBeta block ' + 'x'.repeat(280));
        assert.equal(sp.committed.length, 1, `${label} stream split fallback`);
        const coord = new SettingsSaveCoordinator();
        const sig1 = coord._hashStr128('abc');
        assert.equal(sig1, await coord._hashStr128Async('abc'), `${label} settings hash fallback`);
        clearWiV8Caches();
        const idx = getOrBuildWiIndex([{ uid: 1, key: ['dragon'], keysecondary: [] }], false, false, null);
        const sv = idx.scanBundle({ key: 'k', text: 'a dragon appears', lower: 'a dragon appears', empty: false }, null);
        assert.equal(sv.priHit[0], 1, `${label} WI fallback`);
    }

    // Restore live WASM
    bridge.resetWasmCoreForTest();
    assert.equal((await bridge.initWasmCore()).ready, true);

    // Gate 7: ST-SpeedBoost toggle, LagDoctor status & line budget
    const drawerSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/drawer-ui.js'), 'utf8');
    assert.ok(drawerSrc.includes('id="st_sb_wasm_core"'));
    assert.ok(drawerSrc.includes("bind('st_sb_wasm_core', 'wasmCore'"));
    const sbIdxLines = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    assert.ok(sbIdxLines < 650, `ST-SpeedBoost/index.js must stay < 650 lines, got ${sbIdxLines}`);
    const ldHtml = renderLagDoctorHtml({ severity: 'ok', score: 100, culprits: [], summaryLine: 'ok', wasmStats: bridge.getWasmCoreStats() });
    assert.ok(ldHtml.includes('Rust WASM:'));
    assert.ok(ldHtml.includes('Đang chạy'));
});

test('P178 [v12.2.0 Safety Gate 1]: 520 XXH3-128 fuzz vectors & 500 deep MVU/settings mutation parity tests (WASM === JS)', async () => {
    const bridge = await import('../templates/st-v12-wasm-bridge.js');
    const { SettingsSaveCoordinator } = await import('../templates/st-v8-settings-client.js');
    const { createComputeKernel } = await import('../templates/st-v12-compute-worker.js');

    let seed = 0x51a7f122;
    const rand = () => {
        seed = (seed + 0x6D2B79F5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const randInt = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));

    bridge.resetWasmCoreForTest();
    assert.equal((await bridge.initWasmCore()).ready, true);

    // 520 XXH3-128 fuzz tests across all branches (0..300 KB)
    const boundaryLens = [0, 1, 2, 3, 4, 5, 7, 8, 9, 15, 16, 17, 31, 32, 33, 63, 64, 65, 95, 96, 97, 127, 128, 129, 159, 160, 192, 239, 240, 241, 255, 256, 257, 512, 1024, 2048, 65536, 262144, 262145, 300000];
    for (let i = 0; i < 520; i++) {
        const len = i < boundaryLens.length
            ? boundaryLens[i]
            : (i < 420 ? randInt(0, 1024) : randInt(1025, 12000));
        const buf = new Uint8Array(len);
        const step = len > 4096 ? 17 : 1;
        for (let p = 0; p < len; p += step) buf[p] = (rand() * 256) | 0;
        if (len > 0) buf[len - 1] = (i * 31 + 7) & 0xff;
        assert.equal(bridge.wasmXxh3_128Bytes(buf), bridge.jsRefXxh3_128(buf), `XXH3 fuzz mismatch #${i} len=${len}`);
    }

    // Async === sync hash parity in BOTH WASM and JS modes on >524KB string
    const bigStr = 'Tiếng Việt 🔥 '.repeat(45000);
    assert.ok(bigStr.length > 524288);
    const coordWasm = new SettingsSaveCoordinator();
    assert.equal(coordWasm._hashStr128(bigStr), await coordWasm._hashStr128Async(bigStr, 0));
    bridge.setWasmCoreEnabled(false);
    const coordJs = new SettingsSaveCoordinator();
    assert.equal(coordJs._hashStr128(bigStr), await coordJs._hashStr128Async(bigStr, 0));
    bridge.setWasmCoreEnabled(true);

    // 500 deep MVU / settings mutations: WASM vs JS must agree 100.00% on dirty/noop decisions
    const mkBase = () => ({
        theme: 'dark',
        count: 0,
        flag: false,
        empty: '',
        zeroStr: '0',
        nullVal: null,
        ext: { a: { b: { c: { d: { e: { f: { g: { hp: 100, note: 'Khởi đầu 🔥' } } } } } } } },
        removeMe: { keep: 1, nested: [1, 2, 3] },
    });
    const kernel = createComputeKernel();
    for (let i = 0; i < 500; i++) {
        const base = mkBase();
        const next = mkBase();
        const mutKind = i % 10;
        if (mutKind === 0) {
            // Identical (noop)
        } else if (mutKind === 1) {
            next.ext.a.b.c.d.e.f.g.hp = 100 + (i % 7) + 1;
        } else if (mutKind === 2) {
            next.ext.a.b.c.d.e.f.g.note = `Khởi đầu 🔥 ${i}`;
        } else if (mutKind === 3) {
            delete next.removeMe.keep;
        } else if (mutKind === 4) {
            next.count = i % 2 === 0 ? -0 : false;
        } else if (mutKind === 5) {
            next.nullVal = '';
        } else if (mutKind === 6) {
            next.zeroStr = 0;
        } else if (mutKind === 7) {
            next.ext.a.b.c.d.e.f.g[`extra_${i}`] = { x: i };
        } else if (mutKind === 8) {
            next.removeMe.nested.push(i);
        } else {
            next.flag = true;
        }

        const msgBase = { mes: 'hello', variables: [base], extra: { idx: i } };
        const msgNext = { mes: 'hello', variables: [next], extra: { idx: i } };

        bridge.setWasmCoreEnabled(true);
        const wChanged = kernel.computeSaveHash({ chatId: 'c', characterId: 0, groupId: null, messages: [msgBase], metadata: base })
            !== kernel.computeSaveHash({ chatId: 'c', characterId: 0, groupId: null, messages: [msgNext], metadata: next });
        const cw = new SettingsSaveCoordinator();
        const cwBase = cw._hashStr128(JSON.stringify(base));
        const cwNext = cw._hashStr128(JSON.stringify(next));
        const wSetChanged = cwBase !== cwNext;

        bridge.setWasmCoreEnabled(false);
        const jChanged = kernel.computeSaveHash({ chatId: 'c', characterId: 0, groupId: null, messages: [msgBase], metadata: base })
            !== kernel.computeSaveHash({ chatId: 'c', characterId: 0, groupId: null, messages: [msgNext], metadata: next });
        const cj = new SettingsSaveCoordinator();
        const jSetChanged = cj._hashStr128(JSON.stringify(base)) !== cj._hashStr128(JSON.stringify(next));

        assert.equal(wChanged, jChanged, `computeSaveHash decision mismatch #${i} kind=${mutKind}`);
        assert.equal(wSetChanged, jSetChanged, `settings hash decision mismatch #${i} kind=${mutKind}`);
        if (mutKind !== 0 && mutKind !== 4) {
            assert.equal(wChanged, true, `mutation #${i} kind=${mutKind} must be detected`);
            assert.equal(wSetChanged, true, `settings mutation #${i} kind=${mutKind} must be detected`);
        }
    }
    bridge.setWasmCoreEnabled(true);
});

test('P179 [v12.2.0 Safety Gate 2]: 220 UTF-16 JS stream renderer checks, removed WASM HTML wrappers & Vietnamese fold parity', async () => {
    const bridge = await import('../templates/st-v12-wasm-bridge.js');
    const { splitSafeStreamBlocks, detectUnclosedHeavyHtmlStart } = await import('../templates/st-v8-stream-renderer.js');

    assert.equal(bridge.wasmSplitSafeStreamBlocks, undefined);
    assert.equal(bridge.wasmDetectUnclosedHeavyHtmlStart, undefined);

    bridge.resetWasmCoreForTest();
    assert.equal((await bridge.initWasmCore()).ready, true);

    const fragments = [
        '<content>Đoạn mở đầu tiếng Việt 🔥\n\n',
        '<div>Trong thẻ div 日本語 👨‍👩‍👧‍👦\n\nĐoạn hai\n\n</div>\n\n',
        '<details><summary>Mở</summary>\n\nBên trong details\n\n</details>\n\n',
        '<status>\nHP: 100\n\nMP: 50\n</status>\n\n',
        '```html\n<style>.a{color:red}\n\n.b{display:none}</style>\n```\n\n',
        '~~~js\nconst x = "<script>";\n\n~~~\n\n',
        'Mã nội tuyến `<div>a\nb</div>` giữ nguyên.\n\n',
        '<style>.hero{font-size:14px;}\n\n',
        '</style>\n\nSau style\n\n',
        '<script>console.log(1);',
        '</script>\n\n',
        '<iframe srcdoc="ok"></iframe>\n\n',
        '<svg><path d="M0 0"/>',
        '</svg>\n\n',
        '<!doctype html><html><body>OK',
        '</body></html>\n\n',
        '<!-- bình luận chưa đóng',
        ' đã đóng -->\n\n',
        '<section>Mục một\n\nMục hai</section>\r\n\r\nCuối bài\r\n\r\nHết',
    ];
    let seed = 0x12202026;
    const rand = () => {
        seed = (seed + 0x6D2B79F5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    for (let i = 0; i < 220; i++) {
        let sample = '';
        const count = 4 + (i % 6);
        for (let k = 0; k < count; k++) sample += fragments[Math.floor(rand() * fragments.length)];
        if (sample.length < 280) sample += '\n\n' + 'Nội dung tiếng Việt kiểm thử UTF-16 🔥 '.repeat(8);
        if (i % 5 === 0) sample += '<style>.open{color:blue;';
        if (i % 7 === 0) sample += '<!-- tail';

        const jSplit = splitSafeStreamBlocks(sample);
        const jHeavy = detectUnclosedHeavyHtmlStart(sample);

        const joined = jSplit.committed.map((c) => c.text + c.sep).join('') + jSplit.tail;
        assert.equal(joined, sample, `splitSafeStreamBlocks lossless mismatch #${i}`);
        assert.ok(
            jHeavy === null || (typeof jHeavy.index === 'number' && typeof jHeavy.tag === 'string'),
            `detectUnclosedHeavyHtmlStart invalid result #${i}`,
        );
    }

    const jsFold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'd').toLowerCase();
    const vocab = ['Đường', 'Phố', 'Sài Gòn', 'Ấp', 'Ổ', 'Ướt', 'Ăn', 'Ở', 'Tiếng Việt', '日本語', '한국어', '🔥', '👨‍👩‍👧‍👦', 'Привет', 'Αθήνα', 'Café', 'A\u0301', 'd\u0323', 'ABC', '123', '—'];
    bridge.setWasmCoreEnabled(true);
    for (let i = 0; i < 220; i++) {
        const s = Array.from({ length: 2 + (i % 8) }, () => vocab[Math.floor(rand() * vocab.length)]).join(' ');
        const wasmOut = bridge.wasmFoldVietnamese(s);
        const finalOut = wasmOut !== null ? wasmOut : jsFold(s);
        assert.equal(finalOut, jsFold(s), `vn_fold mismatch #${i}: ${s}`);
    }
});

test('P180 [v12.2.0 Safety Gate 3]: 2000-entry WI AC parity, 150-rule Regex Prefilter parity (>=70% skip) & LF/CRLF patch upgrade', async () => {
    const bridge = await import('../templates/st-v12-wasm-bridge.js');
    const { getOrBuildWiIndex, scanTextWithCache, clearWiV8Caches } = await import('../templates/st-v8-wi-engine.js');
    const { prefilterRegexBatch, getRegexPrefilterStats, resetRegexPrefilterStats } = await import('../templates/st-v12-regex-virtualizer.js');
    const { patchRegexEngine } = await import('../modules/patches/frontend-regex-patch.mjs');
    const { BackupSession } = await import('../modules/patch-primitives.mjs');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');

    bridge.resetWasmCoreForTest();
    assert.equal((await bridge.initWasmCore()).ready, true);

    // 1. 2,000 World Info entries: WASM AC === JS AC across 25 texts
    const entries = [];
    for (let i = 0; i < 2000; i++) {
        const k1 = i % 5 === 0 ? `TừKhóa${i}` : `keyword_${i}`;
        const k2 = i % 3 === 0 ? `phụ_${i}` : '';
        entries.push({
            uid: i,
            key: i % 17 === 0 ? [`/pat_${i}\\d+/i`, k1] : (i % 23 === 0 ? [`{{user}}_${i}`, k1] : [k1]),
            keysecondary: k2 ? [k2] : [],
            caseSensitive: i % 7 === 0,
            matchWholeWords: i % 4 === 0,
        });
    }
    const texts = Array.from({ length: 25 }, (_, t) => {
        const hits = [];
        for (let k = 0; k < 12; k++) {
            const idx = (t * 73 + k * 149) % 2000;
            hits.push(idx % 5 === 0 ? `TừKhóa${idx}` : `keyword_${idx}`);
            if (idx % 3 === 0) hits.push(`phụ_${idx}`);
        }
        return `Bối cảnh thử nghiệm ${t}: ${hits.join(' , ')} xkeyword_9999x 日本語 🔥`;
    });

    bridge.setWasmCoreEnabled(true);
    clearWiV8Caches();
    const idxWasm = getOrBuildWiIndex(entries, false, false, (s) => {
        const m = /^\/(.*)\/([a-z]*)$/s.exec(s);
        return m ? new RegExp(m[1], m[2]) : null;
    });
    const wasmVecs = texts.map((tx) => {
        const v = scanTextWithCache(idxWasm, tx, null, false);
        return { priHit: Array.from(v.priHit), priCount: Array.from(v.priCount), secCount: Array.from(v.secCount) };
    });

    bridge.setWasmCoreEnabled(false);
    clearWiV8Caches();
    const idxJs = getOrBuildWiIndex(entries, false, false, (s) => {
        const m = /^\/(.*)\/([a-z]*)$/s.exec(s);
        return m ? new RegExp(m[1], m[2]) : null;
    });
    for (let t = 0; t < texts.length; t++) {
        const v = scanTextWithCache(idxJs, texts[t], null, false);
        assert.deepEqual(wasmVecs[t].priHit, Array.from(v.priHit), `WI priHit mismatch text=${t}`);
        assert.deepEqual(wasmVecs[t].priCount, Array.from(v.priCount), `WI priCount mismatch text=${t}`);
        assert.deepEqual(wasmVecs[t].secCount, Array.from(v.secCount), `WI secCount mismatch text=${t}`);
    }

    // 2. 150-rule Regex Literal Prefilter: 100.00% output parity (WASM & JS) + >= 70% skipRatio
    const parseRx = (raw) => {
        const m = /^\/(.*)\/([a-z]*)$/s.exec(raw);
        return m ? new RegExp(m[1], m[2]) : new RegExp(raw);
    };
    const scripts = [];
    for (let i = 0; i < 150; i++) {
        if (i === 0) {
            scripts.push({ findRegex: '/TRIGGER_ALPHA/g', replaceString: 'SPAWN_TOK_07', substituteRegex: 0 });
        } else if (i === 7) {
            scripts.push({ findRegex: '/SPAWN_TOK_07/g', replaceString: '[CHAIN_OK]', substituteRegex: 0 });
        } else if (i % 25 === 0) {
            scripts.push({ findRegex: '/(?:FOO_TAG|BAR_TAG)/gi', replaceString: '<$0>', substituteRegex: 0 });
        } else {
            scripts.push({ findRegex: `/__RULE_${i}__(?:_ALT_${i})?/gi`, replaceString: `[R${i}]`, substituteRegex: 0 });
        }
    }
    const messages = Array.from({ length: 50 }, (_, m) => {
        const parts = [`Tin nhắn số ${m} tiếng Việt bình thường.`];
        if (m % 5 === 0) parts.push('TRIGGER_ALPHA');
        if (m % 10 === 0) parts.push(`__RULE_${(m * 3) % 150}__`);
        if (m % 8 === 0) parts.push('foo_tag');
        return parts.join(' ');
    });
    const runNaive = (text) => {
        let out = text;
        for (const sc of scripts) {
            const rx = parseRx(sc.findRegex);
            out = out.replace(rx, sc.replaceString);
        }
        return out;
    };
    const runWithPrefilter = (text) => {
        let out = text;
        const batch = prefilterRegexBatch(scripts, out, parseRx);
        let mask = batch?.mask || null;
        for (let i = 0; i < scripts.length; i++) {
            if (mask && !mask[i]) continue;
            const rx = parseRx(scripts[i].findRegex);
            const next = out.replace(rx, scripts[i].replaceString);
            if (next !== out) {
                out = next;
                mask = batch ? batch.rescan(out) : null;
            }
        }
        return out;
    };

    for (const modeOn of [true, false]) {
        bridge.setWasmCoreEnabled(modeOn);
        resetRegexPrefilterStats();
        for (let m = 0; m < messages.length; m++) {
            assert.equal(runWithPrefilter(messages[m]), runNaive(messages[m]), `Regex parity fail modeOn=${modeOn} msg=${m}`);
        }
        const st = getRegexPrefilterStats();
        assert.ok(st.skipRatio >= 0.70, `Expected skipRatio >= 0.70 (modeOn=${modeOn}), got ${st.skipRatio}`);
    }
    bridge.setWasmCoreEnabled(true);

    // 3. Upgrade fixture LF & CRLF for regex/engine.js -> _stRegexBatchPrefilterV122
    const v121Engine = [
        "import { lodash } from '../../../lib.js';",
        "import { compileRegexReplacePlan as _stCompileReplPlanV12 } from '../../st-v12-regex-virtualizer.js';",
        'export function getRegexedString(rawString, placement, { characterOverride, isMarkdown, isPrompt, isEdit, depth } = {}) {',
        '    let finalString = rawString;',
        '    // [ST-LagFix v6.0.0 / v11.9.0] _stFastRegexV6 _stRegexQuietSkipV119: fast loop + placement check before depth/edit guards',
        '    const allRegex = getRegexScripts({ allowedOnly: true });',
        "    const _stHasDepth = typeof depth === 'number';",
        '    for (let _ri = 0; _ri < allRegex.length; _ri++) {',
        '        const script = allRegex[_ri];',
        '        if (!script || script.disabled) continue;',
        '        if (',
        '            (script.markdownOnly && isMarkdown) ||',
        '            (script.promptOnly && isPrompt) ||',
        '            (!script.markdownOnly && !script.promptOnly && !isMarkdown && !isPrompt)',
        '        ) {',
        '            if (!script.placement?.includes(placement)) continue;',
        '            if (isEdit && !script.runOnEdit) {',
        '                if (globalThis.__ST_REGEX_VERBOSE_LOG__) console.debug(`getRegexedString: Skipping script ${script.scriptName} because it does not run on edit`);',
        '                continue;',
        '            }',
        '            if (_stHasDepth) {',
        '                if (!isNaN(script.minDepth) && script.minDepth !== null && script.minDepth >= -1 && depth < script.minDepth) {',
        '                    if (globalThis.__ST_REGEX_VERBOSE_LOG__) console.debug(`getRegexedString: Skipping script ${script.scriptName} because depth ${depth} is less than minDepth ${script.minDepth}`);',
        '                    continue;',
        '                }',
        '                if (!isNaN(script.maxDepth) && script.maxDepth !== null && script.maxDepth >= 0 && depth > script.maxDepth) {',
        '                    if (globalThis.__ST_REGEX_VERBOSE_LOG__) console.debug(`getRegexedString: Skipping script ${script.scriptName} because depth ${depth} is greater than maxDepth ${script.maxDepth}`);',
        '                    continue;',
        '                }',
        '            }',
        '            finalString = runRegexScript(script, finalString, { characterOverride });',
        '        }',
        '    }',
        '    return finalString;',
        '}',
        'export function runRegexScript(regexScript, rawString, { characterOverride } = {}) {',
        '    // [ST-LagFix v11.4.0] _stFastRegexV6 _stFastRegexV114: compiled replace plan + literal prefilter + O(N^2) tail-guard splitter',
        '    return rawString;',
        '}',
    ].join('\n');

    for (const eol of ['\n', '\r\n']) {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v122-rx-'));
        try {
            const engPath = path.join(tmp, 'public/scripts/extensions/regex/engine.js');
            fs.mkdirSync(path.dirname(engPath), { recursive: true });
            fs.writeFileSync(engPath, v121Engine.replace(/\n/g, eol), 'utf8');
            const backup = new BackupSession(tmp, 'test', ['patch_frontend_render_perf']);
            const appliedParts = [];
            const failedParts = [];
            const incompatibleFiles = [];
            await patchRegexEngine({ stPath: tmp, backup, incompatibleFiles }, appliedParts, failedParts);
            assert.deepEqual(failedParts, []);
            assert.deepEqual(incompatibleFiles, []);
            const patched = fs.readFileSync(engPath, 'utf8');
            assert.equal(isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions/regex/engine.js', patched), true);
            assert.ok(patched.includes('_stRegexBatchPrefilterV122'));
            assert.ok(patched.includes('prefilterRegexBatch as _stPrefilterRegexBatchV122'));
        } finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    }
});

// ---------------------------------------------------------------------------
// Property 181 (v12.2.1 N1): Async XXH3-128 isolation & serialization
// ---------------------------------------------------------------------------
test('P181 [v12.2.1 Async XXH3 Isolation]: concurrent hashStr128Async and interleaved sync hash calls never corrupt digests', async () => {
    const bridge = await import('../templates/st-v12-wasm-bridge.js');
    bridge.resetWasmCoreForTest();
    const init = await bridge.initWasmCore();
    assert.equal(init.ready, true);

    const makeStr = (tag, len) => `${tag}-`.repeat(Math.ceil(len / (tag.length + 1))).slice(0, len);
    const s1 = makeStr('alpha-vi-đường', 600_000);
    const s2 = makeStr('beta-cjk-漢字', 450_000);
    const s3 = makeStr('gamma-emoji-🔥', 350_000);
    const syncSmall = makeStr('sync-interleave', 40_000);

    const exp1 = bridge.hashStr128(s1);
    const exp2 = bridge.hashStr128(s2);
    const exp3 = bridge.hashStr128(s3);
    const expSync = bridge.hashStr128(syncSmall);
    const expStream = bridge.hashStreamingChunks(['chunk-a-', 'chunk-b-', syncSmall]);

    const p1 = bridge.hashStr128Async(s1, 0);
    const gotSync = bridge.hashStr128(syncSmall);
    const gotStream = bridge.hashStreamingChunks(['chunk-a-', 'chunk-b-', syncSmall]);
    const p2 = bridge.hashStr128Async(s2, 0);
    const p3 = bridge.hashStr128Async(s3, 0);

    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    assert.equal(gotSync, expSync);
    assert.equal(gotStream, expStream);
    assert.equal(r1, exp1);
    assert.equal(r2, exp2);
    assert.equal(r3, exp3);

    // Disable WASM mid-await -> must fall back cleanly to JS with 0 exceptions
    const pMid = bridge.hashStr128Async(s1, 0);
    bridge.setWasmCoreEnabled(false);
    const midRes = await pMid;
    assert.equal(typeof midRes, 'string');
    assert.ok(midRes.startsWith('h128:') || midRes.startsWith('x3:'));
    bridge.setWasmCoreEnabled(true);
    bridge.resetWasmCoreForTest();
});

// ---------------------------------------------------------------------------
// Property 182 (v12.2.1 N2): Sound escape/Unicode/v-flag regex prefiltering
// ---------------------------------------------------------------------------
test('P182 [v12.2.1 Regex Prefilter Soundness]: 0 false negatives on escape, Unicode, /u surrogate, /iu k/s, and /v patterns (both sidecar & engine.js)', async () => {
    const { extractRegexRequiredLiteral } = await import('../templates/st-v12-regex-virtualizer.js');
    const { patchRegexEngine } = await import('../modules/patches/frontend-regex-patch.mjs');
    const { BackupSession } = await import('../modules/patch-primitives.mjs');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');

    const cases = [
        { raw: /\u200B/g, sample: 'a\u200Bb' },
        { raw: /\u00A0/g, sample: 'hello\u00A0world' },
        { raw: /\x3cdiv\x3e/g, sample: '<span><div>ok</div></span>' },
        { raw: /\p{Script=Han}+/gu, sample: 'hello 漢字 world' },
        { raw: /\p{L}+/gu, sample: '123 ViệtNam 456' },
        { raw: /<(?<tag>div|span)>.*?<\/\k<tag>>/gs, sample: '<div>hello</div>' },
        { raw: /ab😀?/gu, sample: 'Prefix ab suffix' },
        { raw: /\u{1F525}/gu, sample: 'Hot 🔥 item' },
        { raw: /[[a-z]--[aeiou]]/gv, sample: 'xyz' },
        { raw: /(foo)\12abc/g, sample: 'foo\nabc' },
        { raw: /sk/iu, sample: '\u017F\u212A' },
        { raw: /\cAfoo/g, sample: '\x01foo' },
    ];

    for (const { raw, sample } of cases) {
        assert.equal(raw.test(sample), true, `Sample must match ${raw}`);
        raw.lastIndex = 0;
        const lit = extractRegexRequiredLiteral(raw.source, raw.flags);
        if (lit) {
            const hay = raw.flags.includes('i') ? sample.toLowerCase() : sample;
            assert.equal(hay.includes(lit), true, `Sidecar prefilter literal ${JSON.stringify(lit)} rejected valid match for ${raw}`);
        }
    }

    // Verify in-place upgrade of legacy _stExtractRequiredLiteral inside engine.js
    const legacyEngine = [
        "import { lodash } from '../../../lib.js';",
        'export function getRegexedString(rawString, placement, { characterOverride, isMarkdown, isPrompt, isEdit, depth } = {}) {',
        '    let finalString = rawString;',
        '    const allRegex = getRegexScripts({ allowedOnly: true });',
        '    // _stRegexQuietSkipV119 _stRegexBatchPrefilterV122',
        '    return finalString;',
        '}',
        '// [ST-LagFix v11.4.0] _stFastRegexV6 _stFastRegexV114',
        'const _ST_REGEX_ACCEL_CACHE = new Map();',
        'const _ST_ESCAPE_LITERALS = new Set([\'/\', \'<\', \'>\', \'-\', \'.\', \':\', \'_\', \'`\', \'+\', \'*\', \'?\', \'(\', \')\', \'[\', \']\', \'{\', \'}\', \'^\', \'$\', \'|\', \'\\\\\', \'"\', "\'", \'!\', \'=\', \',\']);',
        'function _stSplitTopLevelAlts(pat) { const out = []; let depth = 0, inClass = false, start = 0; for (let i = 0; i < pat.length; i++) { const ch = pat[i]; if (ch === "\\\\") { i++; continue; } if (inClass) { if (ch === "]") inClass = false; continue; } if (ch === "[") { inClass = true; continue; } if (ch === "(") { depth++; continue; } if (ch === ")") { if (depth > 0) depth--; continue; } if (ch === "|" && depth === 0) { out.push(pat.slice(start, i)); start = i + 1; } } out.push(pat.slice(start)); return out; }',
        'function _stFindMatchingParen(pat, openIdx) { return pat.indexOf(\')\', openIdx); }',
        'function _stReadQuantifier(pat, idx) {',
        '    if (idx >= pat.length) return { endIdx: idx, optional: false };',
        '    const ch = pat[idx];',
        '    if (ch === \'?\' || ch === \'*\') return { endIdx: idx + 1, optional: true };',
        '    if (ch === \'+\') return { endIdx: idx + 1, optional: false };',
        '    return { endIdx: idx, optional: false };',
        '}',
        'function _stExtractRequiredLiteral(branch, flags) {',
        '    return branch.slice(0, 2);',
        '}',
        'function _stCountCaptureGroups(branch) { return 0; }',
        'function _stGetRegexAccel(findRegex) {',
        '    const key = findRegex.source + \'\\0\' + findRegex.flags;',
        '    const flags = findRegex.flags;',
        '    const isIgnoreCase = flags.includes(\'i\');',
        '    return { flags, isIgnoreCase };',
        '}',
    ].join('\n');

    await withTempDir('st-p182-rx-', async (tmp) => {
        const engPath = path.join(tmp, 'public/scripts/extensions/regex/engine.js');
        fs.mkdirSync(path.dirname(engPath), { recursive: true });
        fs.writeFileSync(engPath, legacyEngine, 'utf8');
        const backup = new BackupSession(tmp, 'test', ['patch_frontend_render_perf']);
        const appliedParts = [];
        const failedParts = [];
        const incompatibleFiles = [];
        await patchRegexEngine({ stPath: tmp, backup, incompatibleFiles }, appliedParts, failedParts);
        assert.deepEqual(failedParts, []);
        const patched = fs.readFileSync(engPath, 'utf8');
        assert.ok(patched.includes('_stRegexEscFixV1221'));
        assert.ok(patched.includes('extractRegexRequiredLiteral as _stExtractReqLitV12'));
        assert.ok(patched.includes('_stExtractReqLitV12(branch, flags)'));
        assert.equal(isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions/regex/engine.js', patched), true);

        const start = patched.indexOf('const _ST_ESCAPE_LITERALS');
        const end = patched.indexOf('function _stCountCaptureGroups');
        const evalFn = new Function('_stExtractReqLitV12', `${patched.slice(start, end)}\nreturn _stExtractRequiredLiteral;`)(extractRegexRequiredLiteral);
        for (const { raw, sample } of cases) {
            const lit = evalFn(raw.source, raw.flags);
            if (lit !== null) {
                const hay = raw.flags.includes('i') ? sample.toLowerCase() : sample;
                assert.equal(hay.includes(lit), true, `engine.js literal ${JSON.stringify(lit)} rejected valid match for ${raw}`);
            }
        }
    });
});

// ---------------------------------------------------------------------------
// Property 183 (v12.2.1 N3): Shared WASM sidecar deps & preflight import gate
// ---------------------------------------------------------------------------
test('P183 [v12.2.1 Sidecar Dependencies & Preflight]: selective patch apply deploys WASM bridge and preflight catches missing relative imports', async () => {
    const { getRuntimeSidecarSpecs } = await import('../modules/core-patch-specs.mjs');
    const { deployTemplateSidecars } = await import('../modules/patch-primitives.mjs');
    const { BackupSession } = await import('../modules/patch-primitives.mjs');
    const { verifyRelativeStaticImports } = await import('../modules/preflight-engine.mjs');

    for (const id of ['patch_frontend_render_perf', 'patch_v8_wave1_pipeline', 'patch_v8_wave2_storage', 'patch_v8_wave3_boot_ui']) {
        const specs = getRuntimeSidecarSpecs(id);
        const targets = specs.map(([, dst]) => dst);
        assert.equal(targets.includes('public/scripts/st-v12-wasm-bridge.js'), true, `${id} must deploy st-v12-wasm-bridge.js`);
        assert.equal(targets.includes('public/scripts/st-lagfix-core.wasm'), true, `${id} must deploy st-lagfix-core.wasm`);

        await withTempDir(`st-p183-${id}-`, async (tmp) => {
            const backup = new BackupSession(tmp, 'test', [id]);
            const dep = await deployTemplateSidecars(tmp, backup, specs);
            assert.equal(dep.ok, true, `${id} deploy failed: ${dep.failedReasons?.join('; ')}`);
            assert.equal(fs.existsSync(path.join(tmp, 'public/scripts/st-v12-wasm-bridge.js')), true);
            assert.equal(fs.existsSync(path.join(tmp, 'public/scripts/st-lagfix-core.wasm')), true);
            const missing = verifyRelativeStaticImports(tmp, null, [id]);
            assert.deepEqual(missing, [], `${id} had unresolved sidecar imports: ${JSON.stringify(missing)}`);
        });
    }

    // Preflight static import check must detect a missing sidecar import
    await withTempDir('st-p183-miss-', async (tmp) => {
        const sidecar = path.join(tmp, 'public/scripts/st-v12-regex-virtualizer.js');
        fs.mkdirSync(path.dirname(sidecar), { recursive: true });
        fs.writeFileSync(sidecar, "import { isWasmCoreReady } from './st-v12-wasm-bridge.js';\nexport { isWasmCoreReady };\n", 'utf8');
        const missing = verifyRelativeStaticImports(tmp, tmp, ['patch_frontend_render_perf']);
        assert.equal(missing.length, 1);
        assert.equal(missing[0].resolved, 'public/scripts/st-v12-wasm-bridge.js');
    });
});

// ---------------------------------------------------------------------------
// Property 184 (v12.2.1 N4): Exhaustive 65,536 BMP + astral Vietnamese fold parity
// ---------------------------------------------------------------------------
test('P184 [v12.2.1 Unicode Fold Parity]: 0/65536 BMP divergences vs JS NFD and Japanese dakuten search matches', async () => {
    const bridge = await import('../templates/st-v12-wasm-bridge.js');
    const { createComputeKernel } = await import('../templates/st-v12-compute-worker.js');
    bridge.resetWasmCoreForTest();
    const init = await bridge.initWasmCore();
    assert.equal(init.ready, true);

    const jsFold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();

    let checkedNonNull = 0;
    let mismatches = 0;
    let firstMismatch = null;
    for (let cp = 0; cp <= 0xFFFF; cp++) {
        const ch = String.fromCharCode(cp);
        const w = bridge.wasmFoldVietnamese(ch);
        if (w !== null) {
            checkedNonNull++;
            const j = jsFold(ch);
            if (w !== j) {
                mismatches++;
                if (!firstMismatch) firstMismatch = { cp: 'U+' + cp.toString(16).toUpperCase(), w, j };
            }
        }
    }
    assert.equal(mismatches, 0, `BMP mismatch found: ${JSON.stringify(firstMismatch)}`);
    assert.ok(checkedNonNull > 20000);

    // Astral edge cases & emoji
    for (const s of ['\u{10400}', '\u{1E900}', '\u{2F800}', '🔥', '👨‍👩‍👧‍👦', 'Nhân vật 漢字 🔥']) {
        const w = bridge.wasmFoldVietnamese(s);
        if (w !== null) {
            assert.equal(w, jsFold(s), `Astral mismatch for ${s}`);
        }
    }

    // End-to-end Japanese dakuten search match between Compute Worker and JS NFD query
    const kernel = createComputeKernel();
    const idx = kernel.buildCharIndex({
        sig: 'jp-dakuten',
        descriptors: [{ key: 'goblin', name: 'ゴブリン娘', tags: ['幻想'], highMeta: '', body: '' }],
    });
    const query = jsFold('ゴブリン');
    assert.equal(idx.entries[0].nameFold.includes(query), true, 'Japanese dakuten character name must match main-thread JS NFD query');
    bridge.resetWasmCoreForTest();
});

// ---------------------------------------------------------------------------
// Property 185 (v12.2.1 T1-T6): ABI bounds, null/empty guards, worker toggle, idempotency & privacy
// ---------------------------------------------------------------------------
test('P185 [v12.2.1 Hardening Sweep]: ABI overflow/bounds, null/empty inputs, SW exclusions, versioned WASM fetch, SpeedBoost idempotency & CHANGELOG privacy', async () => {
    const bridge = await import('../templates/st-v12-wasm-bridge.js');
    const { renderStreamIncremental } = await import('../templates/st-v8-stream-renderer.js');
    const { batchCountOpenAIMessages, coalescedCountText, getCachedOpenAIMsg } = await import('../templates/st-v8-token-client.js');
    const { createComputeKernel } = await import('../templates/st-v12-compute-worker.js');
    const { deploySpeedBoostFiles, BackupSession } = await import('../modules/patch-primitives.mjs');
    const { computeRecommendations } = await import('../modules/system-info.mjs');

    // 1. Direct WASM ABI boundary checks
    const wasmBytes = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-lagfix-core.wasm'));
    const mod = await WebAssembly.compile(wasmBytes);
    assert.equal(WebAssembly.Module.imports(mod).length, 0);
    const inst = await WebAssembly.instantiate(mod, {});
    assert.equal(inst.exports.fold_vietnamese_u16(0x80000001), -1);
    assert.equal(inst.exports.ac_add_pattern(0, 0x80000001, 0, 0), 0);
    assert.equal(inst.exports.ac_reset(0, 10), 1);
    assert.equal(inst.exports.ac_read_hits(0, 0), 0);

    // 2. Null / undefined / empty / non-JSON guards
    const fakeDom = { innerHTML: '', dataset: {} };
    assert.equal(renderStreamIncremental({ messageId: 'p185-n', dom: fakeDom, processedText: null, isFinal: false, formatFn: (t) => t }).formattedChars, 0);
    assert.equal(renderStreamIncremental({ messageId: 'p185-u', dom: fakeDom, processedText: undefined, isFinal: false, formatFn: (t) => t }).formattedChars, 0);
    assert.equal(getCachedOpenAIMsg('gpt-4o', undefined), undefined);
    assert.equal(await batchCountOpenAIMessages({ messages: [], model: 'gpt-4o', full: false }), 0);
    const cntNull = await coalescedCountText({ tokenizerKey: 'gpt-4o', text: null, fallbackSingleFn: async () => 0 });
    assert.equal(cntNull, 0);
    const kernel = createComputeKernel();
    const saveHash = kernel.computeSaveHash({ chatId: 'c1', characterId: 'k1', groupId: null, messages: [() => {}, Symbol('x')], metadata: undefined });
    assert.equal(typeof saveHash, 'string');
    assert.ok(saveHash.length > 0);
    assert.equal(kernel.setWasmEnabled(false).enabled, false);
    assert.equal(bridge.isWasmCoreReady(), false);
    kernel.setWasmEnabled(true);
    assert.ok(computeRecommendations().uvThreadpoolSize >= 4);
    assert.ok(computeRecommendations(null).uvThreadpoolSize >= 4);

    // 3. SW exclusions & versioned WASM URL
    const swSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v8-sw.js'), 'utf8');
    assert.ok(swSrc.includes('st-v[89]-'));
    assert.ok(swSrc.includes('st-v1\\d-'));
    assert.ok(swSrc.includes('/scripts/st-lagfix-core.wasm'));
    const bridgeSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v12-wasm-bridge.js'), 'utf8');
    assert.match(bridgeSrc, /\/scripts\/st-lagfix-core\.wasm\?v=\$\{WASM_ASSET_VERSION\}/);

    // 4. deploySpeedBoostFiles pass 2 must copy 0 files and create 0 backup entries
    await withTempDir('st-p185-sb-', async (tmp) => {
        const srcDir = path.join(ROOT_DIR, 'extensions/ST-SpeedBoost');
        const dstDir = path.join(tmp, 'public/scripts/extensions/third-party/ST-SpeedBoost');
        const b1 = new BackupSession(tmp, 'test', ['opt_mobile_boost_ext']);
        const r1 = await deploySpeedBoostFiles(srcDir, dstDir, { backup: b1, requireAll: true });
        assert.equal(r1.ok, true);
        assert.ok(r1.copied > 0);

        const b2 = new BackupSession(tmp, 'test', ['opt_mobile_boost_ext']);
        const r2 = await deploySpeedBoostFiles(srcDir, dstDir, { backup: b2, requireAll: true });
        assert.equal(r2.ok, true);
        assert.equal(r2.copied, 0);
        assert.equal(b2.entries.length, 0);
    });

    // 5. Privacy check on CHANGELOG.md & optimization plan docs
    const changelog = fs.readFileSync(path.join(ROOT_DIR, 'CHANGELOG.md'), 'utf8');
    assert.equal(/D:\\ST\\SillyTavern/i.test(changelog), false, 'CHANGELOG.md must not contain local Windows disk path');
    for (const relDoc of ['docs/OPTIMIZATION_PLAN.md', 'docs/UPDATE_OPTIMIZATION_1.20.1.md']) {
        const docPath = path.join(ROOT_DIR, relDoc);
        if (fs.existsSync(docPath)) {
            const docContent = fs.readFileSync(docPath, 'utf8');
            assert.equal(/C:\\Users\\/i.test(docContent), false, `${relDoc} must not contain local user directory path`);
        }
    }
    bridge.resetWasmCoreForTest();
});

// ---------------------------------------------------------------------------
// Property 186 (v12.2.2): Pure-JS HTML stream scanner + cached WASM mem views
// ---------------------------------------------------------------------------
test('P186 [v12.2.2 Stream Pure-JS & Cached MemViews]: stream renderer stays decoupled from WASM, fast-skips prose-only chunks, and memViewCache refreshes safely on reset', async () => {
    const streamSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v8-stream-renderer.js'), 'utf8');
    assert.equal(streamSrc.includes('st-v12-wasm-bridge.js'), false, 'stream renderer must stay pure JS without WASM detour');
    assert.equal(streamSrc.includes("text.indexOf('<') === -1"), true);

    const { detectUnclosedHeavyHtmlStart } = await import('../templates/st-v8-stream-renderer.js');
    assert.equal(detectUnclosedHeavyHtmlStart('Đoạn truyện tiếng Việt có dấu đ/Đ và 漢字 🔥 không có thẻ HTML.'.repeat(20)), null);
    assert.deepEqual(detectUnclosedHeavyHtmlStart('Chào bạn <style>.card{color:red;'), { index: 9, tag: 'style' });
    assert.deepEqual(detectUnclosedHeavyHtmlStart('Chào bạn <iframe srcdoc="x">'), { index: 9, tag: 'iframe' });
    assert.deepEqual(detectUnclosedHeavyHtmlStart('Chào bạn <!-- pending'), { index: 9, tag: 'comment' });
    assert.deepEqual(detectUnclosedHeavyHtmlStart('<!doctype html><html><body>'), { index: 0, tag: 'html' });
    assert.equal(detectUnclosedHeavyHtmlStart('```html\n<style>.x{}\n```\nXong.'), null);

    const bridgeSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v12-wasm-bridge.js'), 'utf8');
    assert.equal(bridgeSrc.includes('if (memViewCache.buf === buf) return memViewCache;'), true);

    const bridge = await import('../templates/st-v12-wasm-bridge.js');
    bridge.resetWasmCoreForTest();
    assert.equal((await bridge.initWasmCore()).ready, true);
    const sample = 'Kiểm thử cache view Đẹp Trai 漢字 🔥 '.repeat(120);
    const h1 = bridge.hashStr128(sample);
    const f1 = bridge.wasmFoldVietnamese('Đường Phố Sài Gòn 漢字 🔥');
    bridge.resetWasmCoreForTest();
    assert.equal((await bridge.initWasmCore()).ready, true);
    const h2 = bridge.hashStr128(sample);
    const f2 = bridge.wasmFoldVietnamese('Đường Phố Sài Gòn 漢字 🔥');
    assert.equal(h2, h1);
    assert.equal(f2, f1);
    assert.equal(f2, 'duong pho sai gon 漢字 🔥');
    assert.equal(bridge.wasmAcReset(0, 1, 'p186'), true);
    assert.equal(bridge.wasmAcAddPattern(0, 'sai gon', 0, false), true);
    assert.equal(bridge.wasmAcBuild(0), true);
    const pri = new Uint32Array(1);
    const sec = new Uint32Array(1);
    assert.equal(bridge.wasmAcScan(0, 'duong pho sai gon', pri, sec, null), true);
    assert.equal(pri[0], 1);
    bridge.resetWasmCoreForTest();
});

// ---------------------------------------------------------------------------
// Property 187 (v12.3.0): Heavy <pre><code> pre-layout & hljs shield
// ---------------------------------------------------------------------------
test('P187 [v12.3.0 HeavyCodeShield]: patches addCopyToCodeBlocks idempotently (LF/CRLF), guards huge/long-line/frontend code, auto-reveals fallback & stream hook', async () => {
    const { applyFrontendRenderPatch } = await import('../modules/patches/frontend-render-patch.mjs');
    const { installHeavyCodeShield } = await import('../templates/st-v12-heavy-code-shield.js');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');
    const { BackupSession } = await import('../modules/patch-primitives.mjs');
    const vm = await import('node:vm');

    const baseScriptJs = [
        'export function addCopyToCodeBlocks(messageElement) {',
        "    const codeBlocks = $(messageElement).find('pre code');",
        '    for (let i = 0; i < codeBlocks.length; i++) {',
        '        hljs.highlightElement(codeBlocks.get(i));',
        "        const copyButton = document.createElement('i');",
        '        codeBlocks.get(i).appendChild(copyButton);',
        '    }',
        '}',
        '',
    ].join('\n');

    for (const eol of ['\n', '\r\n']) {
        await withTempDir('st-p187-pre-', async (tmp) => {
            const scriptPath = path.join(tmp, 'public/script.js');
            fs.mkdirSync(path.dirname(scriptPath), { recursive: true });
            fs.writeFileSync(scriptPath, baseScriptJs.replace(/\n/g, eol));

            const backup1 = new BackupSession(tmp, 'test', ['patch_frontend_render_perf']);
            const res1 = [];
            await applyFrontendRenderPatch({
                stPath: tmp,
                selected: new Set(['patch_frontend_render_perf']),
                backup: backup1,
                results: res1,
                incompatibleFiles: [],
            });
            const patched1 = fs.readFileSync(scriptPath, 'utf8');
            assert.ok(patched1.includes('_stHeavyCodeShieldV123'), 'must inject _stHeavyCodeShieldV123');
            assert.equal(
                isCoreHookApplied('patch_frontend_render_perf', 'public/script.js', patched1),
                false,
                'other hooks absent on minimal stub, so predicate checks all hooks together',
            );
            assert.ok(patched1.includes('_stShieldCodeElement(_stCodeEl)'));
            assert.ok(patched1.includes('globalThis.__ST_SHIELD_HEAVY_PRE__'));
            assert.ok(patched1.includes("from './scripts/st-v12-heavy-code-shield.js'"));
            assert.equal(fs.existsSync(path.join(tmp, 'public/scripts/st-v12-heavy-code-shield.js')), true);

            // Pass 2 must be idempotent (no duplicate helper injection)
            const backup2 = new BackupSession(tmp, 'test', ['patch_frontend_render_perf']);
            await applyFrontendRenderPatch({
                stPath: tmp,
                selected: new Set(['patch_frontend_render_perf']),
                backup: backup2,
                results: [],
                incompatibleFiles: [],
            });
            const patched2 = fs.readFileSync(scriptPath, 'utf8');
            assert.equal((patched2.match(/const _stHeavyCodeShield = _stInstallHeavyCodeShield\(/g) || []).length, 1);
            assert.equal((patched2.match(/from '\.\/scripts\/st-v12-heavy-code-shield\.js'/g) || []).length, 1);

            // Runtime behavior test inside isolated VM
            const makeClassList = () => {
                const s = new Set();
                return {
                    add: (...a) => a.forEach((x) => s.add(x)),
                    remove: (...a) => a.forEach((x) => s.delete(x)),
                    toggle: (x, force) => {
                        const next = force === undefined ? !s.has(x) : Boolean(force);
                        if (next) s.add(x); else s.delete(x);
                        return next;
                    },
                    contains: (x) => s.has(x),
                };
            };
            const makeCode = (txt, { hasIframe = false } = {}) => {
                const wrap = { querySelector: () => (hasIframe ? {} : null) };
                const preEl = { tagName: 'PRE', classList: makeClassList(), isConnected: true, parentElement: wrap };
                const codeEl = {
                    nodeType: 1,
                    tagName: 'CODE',
                    textContent: txt,
                    parentElement: preEl,
                    children: [],
                    appendChild(c) { this.children.push(c); },
                };
                return { preEl, codeEl };
            };
            const timers = [];
            const listeners = {};
            const headStyles = [];
            const hljsCalls = [];
            const rootClassList = makeClassList();
            const sandbox = {
                extension_settings: { tavern_helper: { render: { enabled: true } }, disabledExtensions: [] },
                document: {
                    documentElement: { classList: rootClassList },
                    head: { appendChild: (el) => headStyles.push(el) },
                    getElementById: (id) => headStyles.find((s) => s.id === id) || null,
                    createElement: (tag) => ({ id: '', tagName: tag.toUpperCase(), textContent: '' }),
                    addEventListener: (ev, fn) => { (listeners[ev] ||= []).push(fn); },
                },
                $: (el) => ({ find: () => ({ length: el.length, get: (i) => el[i] }) }),
                hljs: { highlightElement: (el) => hljsCalls.push(el) },
                setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
                globalThis: {},
            };
            sandbox.globalThis = sandbox;
            sandbox._stInstallHeavyCodeShield = (opts) => installHeavyCodeShield({ ...opts, doc: sandbox.document, win: sandbox, setTimeoutFn: sandbox.setTimeout });
            const runnable = patched1
                .replace(/import\s*\{[\s\S]*?\}\s*from\s*'\.\/scripts\/st-v12-heavy-code-shield\.js';\r?\n/, '')
                .replace('export function addCopyToCodeBlocks', 'function addCopyToCodeBlocks');
            vm.runInNewContext(runnable, sandbox);

            const small = makeCode('console.log(1);');
            const shortHtmlSnippet = makeCode('<div class="btn">Hi</div>');
            const bigHtml = makeCode('<html><head></head><body>' + 'a'.repeat(20000) + '</body></html>');
            const hugePlain = makeCode(('hello world\n').repeat(6000));
            const longLine = makeCode('x'.repeat(10000));
            const alreadyMounted = makeCode('<html><head></head><body>' + 'b'.repeat(20000) + '</body></html>', { hasIframe: true });

            sandbox.addCopyToCodeBlocks([small.codeEl, shortHtmlSnippet.codeEl, bigHtml.codeEl, hugePlain.codeEl, longLine.codeEl, alreadyMounted.codeEl]);
            assert.equal(rootClassList.contains('st-th-render-active'), true, 'must sync st-th-render-active on documentElement');
            assert.equal(hljsCalls.includes(small.codeEl), true, 'small code keeps hljs');
            assert.equal(hljsCalls.includes(shortHtmlSnippet.codeEl), true, 'short non-frontend HTML snippet keeps hljs');
            assert.equal(shortHtmlSnippet.preEl.classList.contains('st-th-pre-revealed'), true, 'short non-frontend HTML snippet must reveal immediately');
            assert.equal(shortHtmlSnippet.preEl.classList.contains('st-pre-th-pending'), false);
            assert.equal(hljsCalls.includes(longLine.codeEl), true, '10KB non-HTML long line keeps hljs while locking pre-wrap');
            assert.equal(hljsCalls.includes(bigHtml.codeEl), false, '>=4KB frontend HTML skips hljs');
            assert.equal(hljsCalls.includes(hugePlain.codeEl), false, '>=64KB skips hljs');
            assert.equal(bigHtml.preEl.classList.contains('st-heavy-code-pre'), true);
            assert.equal(bigHtml.preEl.classList.contains('st-pre-th-pending'), true);
            assert.equal(alreadyMounted.preEl.classList.contains('st-pre-th-pending'), false, 'already mounted TH iframe skips pending hide');
            assert.equal(longLine.preEl.classList.contains('st-heavy-code-pre'), true);
            assert.equal(longLine.preEl.classList.contains('st-pre-th-pending'), false);
            assert.equal(headStyles.length, 1);
            assert.ok(headStyles[0].textContent.includes('html.st-th-render-active #chat pre:not(.st-th-pre-revealed):has(> code.language-html)'));

            // Fallback reveal timer removes st-pre-th-pending and reveals only when TH did NOT handle the block
            assert.ok(timers.length >= 1 && timers[0].ms === 6000);
            timers[0].fn();
            assert.equal(bigHtml.preEl.classList.contains('st-pre-th-pending'), false);
            assert.equal(bigHtml.preEl.classList.contains('st-th-pre-revealed'), true);
            assert.equal(bigHtml.preEl.classList.contains('st-heavy-code-pre'), true, 'heavy guard stays on after reveal');

            // Clicking .TH-collapse-code-block-button reveals pending sibling immediately while keeping st-heavy-code-pre
            const clickPre = makeCode('<html><head></head><body>' + 'c'.repeat(20000) + '</body></html>');
            sandbox.globalThis.__ST_SHIELD_HEAVY_PRE__({ querySelectorAll: () => [clickPre.codeEl] });
            assert.equal(clickPre.preEl.classList.contains('st-pre-th-pending'), true);
            listeners.click[0]({
                target: {
                    closest: (sel) => sel === '.TH-collapse-code-block-button'
                        ? { parentElement: { querySelectorAll: () => [clickPre.preEl] } }
                        : null,
                },
            });
            assert.equal(clickPre.preEl.classList.contains('st-pre-th-pending'), false);
            assert.equal(clickPre.preEl.classList.contains('st-th-pre-revealed'), true);
            assert.equal(clickPre.preEl.classList.contains('st-heavy-code-pre'), true);

            // When TH render is disabled, st-pre-th-pending must NOT be added and st-th-render-active must be false
            sandbox.extension_settings.tavern_helper.render.enabled = false;
            const noThHtml = makeCode('<html><head></head><body>' + 'd'.repeat(20000) + '</body></html>');
            sandbox.globalThis.__ST_SHIELD_HEAVY_PRE__({ querySelectorAll: () => [noThHtml.codeEl] });
            assert.equal(rootClassList.contains('st-th-render-active'), false);
            assert.equal(noThHtml.preEl.classList.contains('st-heavy-code-pre'), true);
            assert.equal(noThHtml.preEl.classList.contains('st-pre-th-pending'), false);
        });
    }

    // Stream renderer must call __ST_SHIELD_HEAVY_PRE__ for any HTML containing <pre
    const { renderStreamIncremental } = await import('../templates/st-v8-stream-renderer.js');
    const prevShield = globalThis.__ST_SHIELD_HEAVY_PRE__;
    let shieldedDom = null;
    try {
        globalThis.__ST_SHIELD_HEAVY_PRE__ = (d) => { shieldedDom = d; return 1; };
        const fakeDom = { innerHTML: '', dataset: {} };
        renderStreamIncremental({
            dom: fakeDom,
            messageId: 'p187-stream',
            processedText: '<pre><code>' + 'x'.repeat(9000) + '</code></pre>',
            isFinal: true,
            formatFn: (t) => t,
        });
        assert.equal(shieldedDom, fakeDom);
        shieldedDom = null;
        renderStreamIncremental({
            dom: fakeDom,
            messageId: 'p187-stream-short',
            processedText: '<pre><code class="language-html">&lt;div&gt;hi&lt;/div&gt;</code></pre>',
            isFinal: true,
            formatFn: (t) => t,
        });
        assert.equal(shieldedDom, fakeDom, 'short <pre> must also invoke __ST_SHIELD_HEAVY_PRE__');
    } finally {
        if (prevShield === undefined) delete globalThis.__ST_SHIELD_HEAVY_PRE__;
        else globalThis.__ST_SHIELD_HEAVY_PRE__ = prevShield;
    }

    const cssSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    assert.ok(cssSrc.includes('html.st-th-render-active:not(.st-v9-compat) #chat pre:not(.st-th-pre-revealed):has(> code.language-html)'));
    assert.ok(cssSrc.includes('#chat pre.st-heavy-code-pre'));
    assert.ok(cssSrc.includes('#chat pre.st-pre-th-pending:not(.st-th-pre-revealed)'));
});

// ---------------------------------------------------------------------------
// Property 188 (v12.3.0): Pre-mount offscreen iframe deferral
// ---------------------------------------------------------------------------
test('P188 [v12.3.0 PreDeferIframe]: scheduler pre-defers older TH-message-- iframes without calling applySrcdoc, never defers TH-script-- or newest 2', async () => {
    const { createThIframeScheduler } = await import('../templates/st-v9-iframe-scheduler.js');
    const applied = [];
    const preDeferCalls = [];
    const sched = createThIframeScheduler({
        messageHeavyBytes: 100000,
        applySrcdoc: (el, val) => applied.push({ id: el.id, len: val.length }),
        shouldPreDefer: (el, text, meta) => {
            preDeferCalls.push({ id: el.id, mesId: meta.mesId, len: text.length });
            return meta.mesId < 10;
        },
    });
    const heavyPayload = '<html><body>' + 'a'.repeat(120000) + '</body></html>';
    const oldEl = { id: 'TH-message--7--0', isConnected: true };
    const newEl = { id: 'TH-message--12--0', isConnected: true };
    const scriptEl = { id: 'TH-script--ui--1', isConnected: true };
    const globalScriptEl = { id: 'TH-script--global--1', isConnected: true };

    assert.equal(sched.setSrcdoc(oldEl, heavyPayload), 'pre_deferred');
    assert.equal(sched.getStats().preDeferred, 1);
    assert.equal(applied.length, 0, 'pre-deferred iframe must never invoke applySrcdoc');

    // TH-script-- must never be pre-deferred (UI scripts stagger, critical global scripts bypass immediately)
    assert.equal(sched.setSrcdoc(scriptEl, 'x'.repeat(150000)), 'staggered');
    assert.equal(sched.setSrcdoc(globalScriptEl, 'x'.repeat(150000)), 'immediate');
    assert.equal(preDeferCalls.some((c) => c.id === scriptEl.id || c.id === globalScriptEl.id), false);

    // writeImmediate (used when scrolling back into view) must bypass shouldPreDefer
    assert.equal(sched.writeImmediate(oldEl, heavyPayload), true);
    assert.equal(applied.length, 2);
    assert.equal(applied[1].id, oldEl.id);

    // Newest message must not be pre-deferred
    assert.equal(sched.setSrcdoc(newEl, heavyPayload), 'staggered');
    assert.equal(sched.getStats().preDeferred, 1);
    sched.flushAll();

    // Verify chat-viewport.js wires __ST_PRE_DEFER_TH_IFRAME__ and respects lazyIframes & newest 2
    const prevDoc = globalThis.document;
    const prevPreDefer = globalThis.__ST_PRE_DEFER_TH_IFRAME__;
    const prevSwitching = globalThis.__ST_V9_CHAT_SWITCHING__;
    const prevIO = globalThis.IntersectionObserver;
    const prevWindow = globalThis.window;
    try {
        const makeClassList = (init = []) => {
            const s = new Set(init);
            return {
                add: (...a) => a.forEach((x) => s.add(x)),
                remove: (...a) => a.forEach((x) => s.delete(x)),
                toggle: (x, force) => {
                    const next = force === undefined ? !s.has(x) : Boolean(force);
                    if (next) s.add(x); else s.delete(x);
                    return next;
                },
                contains: (x) => s.has(x),
            };
        };
        const mkMes = (id, top, bottom) => {
            const m = {
                nodeType: 1, tagName: 'DIV', classList: makeClassList(['mes']), dataset: {},
                nextElementSibling: null, children: [],
                getAttribute: (k) => (k === 'mesid' ? String(id) : null),
                closest: (sel) => (sel === '#chat .mes' ? m : (sel === '#chat' ? chatEl : null)),
                querySelectorAll: () => [],
                getBoundingClientRect: () => ({ top, bottom, width: 600, height: bottom - top }),
            };
            return m;
        };
        const m0 = mkMes(0, -1200, -1000);
        const m1 = mkMes(1, -600, -400);
        const m2 = mkMes(2, 100, 400);
        const m3 = mkMes(3, 420, 800);
        m0.nextElementSibling = m1;
        m1.nextElementSibling = m2;
        m2.nextElementSibling = m3;
        const chatEl = {
            id: 'chat', children: [m0, m1, m2, m3],
            querySelectorAll: () => [],
            getBoundingClientRect: () => ({ top: 0, bottom: 900, width: 800, height: 900 }),
        };
        const oldIframe = {
            id: 'TH-message--0--0', tagName: 'IFRAME', dataset: {}, isConnected: true,
            parentElement: { classList: makeClassList(), parentElement: { classList: makeClassList(['mes_text']) } },
            closest: (sel) => (sel === '#chat .mes' ? m0 : (sel === '#chat' ? chatEl : null)),
            getBoundingClientRect: () => ({ top: -1200, bottom: -1050, width: 600, height: 150 }),
        };
        const detachedOldIframe = {
            id: 'TH-message--1--0', tagName: 'IFRAME', dataset: {}, isConnected: false,
            closest: () => null,
            getBoundingClientRect: () => ({ top: 0, bottom: 0, width: 0, height: 0 }),
        };
        const detachedNewIframe = {
            id: 'TH-message--2--0', tagName: 'IFRAME', dataset: {}, isConnected: false,
            closest: () => null,
            getBoundingClientRect: () => ({ top: 0, bottom: 0, width: 0, height: 0 }),
        };
        const newIframe = {
            id: 'TH-message--3--0', tagName: 'IFRAME', dataset: {}, isConnected: true,
            parentElement: { classList: makeClassList(), parentElement: { classList: makeClassList(['mes_text']) } },
            closest: (sel) => (sel === '#chat .mes' ? m3 : (sel === '#chat' ? chatEl : null)),
            getBoundingClientRect: () => ({ top: 450, bottom: 750, width: 600, height: 300 }),
        };
        const observed = [];
        globalThis.IntersectionObserver = class {
            constructor(cb) { this.cb = cb; }
            observe(el) { observed.push(el); }
            unobserve() {}
            disconnect() {}
        };
        globalThis.document = {
            getElementById: (id) => (id === 'chat' ? chatEl : null),
            documentElement: { classList: makeClassList() },
            addEventListener: () => {},
        };
        globalThis.window = { innerHeight: 900, innerWidth: 1440, addEventListener: () => {} };
        globalThis.__ST_V9_CHAT_SWITCHING__ = true;

        const { createChatViewportController, toggleInChatIframeHibernation } = await import('../extensions/ST-SpeedBoost/chat-viewport.js');
        const stats = { deferredIframes: 0, restoredIframes: 0 };
        const prefs = { lazyIframes: true, ultraLiteMode: false, contentVisibility: true };
        const vp = createChatViewportController({ prefs, stats, updateStatsUi: () => {} });

        // Deferred-only wrapper must never stay hibernated (prevents IO/scrollIntoView deadlock)
        const defFrame = { dataset: { stLazyDeferred: '1' } };
        const defWrap = {
            classList: makeClassList(['TH-render', 'st-iframe-hibernated-wrap']),
            dataset: {},
            style: {},
            querySelector: (sel) => (sel === 'iframe' ? defFrame : null),
        };
        const activeFrame = { dataset: {} };
        const activeWrap = {
            classList: makeClassList(['TH-render']),
            dataset: {},
            style: {},
            querySelector: (sel) => (sel === 'iframe' || sel === 'iframe:not([data-st-lazy-deferred="1"])' ? activeFrame : null),
        };
        const hibMes = {
            classList: makeClassList(['mes']),
            closest: (sel) => (sel === '#chat' ? chatEl : null),
            nextElementSibling: m1,
            querySelectorAll: () => [defWrap, activeWrap],
        };
        toggleInChatIframeHibernation(hibMes, true);
        assert.equal(defWrap.classList.contains('st-iframe-hibernated-wrap'), false, 'deferred-only wrap must clear/skip hibernation');
        assert.equal(activeWrap.classList.contains('st-iframe-hibernated-wrap'), true, 'active iframe wrap must still hibernate');

        assert.equal(typeof globalThis.__ST_PRE_DEFER_TH_IFRAME__, 'function');
        assert.equal(globalThis.__ST_PRE_DEFER_TH_IFRAME__(oldIframe, heavyPayload), true);
        assert.equal(oldIframe.dataset.stLazyDeferred, '1');
        assert.equal(oldIframe.dataset.stLazySrcdoc, heavyPayload);
        assert.equal(stats.deferredIframes, 1);
        assert.equal(observed.includes(oldIframe), true);

        // handleChatChanged must reset observedByLife so re-observing oldIframe registers on the new IO
        const prevSetTimeout = globalThis.setTimeout;
        const obsCountBefore = observed.length;
        try {
            globalThis.setTimeout = () => 0;
            vp.handleChatChanged();
        } finally {
            globalThis.setTimeout = prevSetTimeout;
        }
        assert.equal(globalThis.__ST_PRE_DEFER_TH_IFRAME__(oldIframe, heavyPayload), true);
        assert.ok(observed.length > obsCountBefore, 're-deferred iframe after handleChatChanged must be observed on new IO');
        const statsAfterReset = stats.deferredIframes;

        // Detached older iframe (Vue sets srcdoc before DOM append) must still be pre-deferred via meta.mesId
        assert.equal(globalThis.__ST_PRE_DEFER_TH_IFRAME__(detachedOldIframe, heavyPayload, { isMessage: true, mesId: 1, slot: 0 }), true);
        assert.equal(detachedOldIframe.dataset.stLazyDeferred, '1');
        assert.equal(detachedOldIframe.dataset.stLazySrcdoc, heavyPayload);
        assert.equal(stats.deferredIframes, statsAfterReset + 1);

        // Detached iframe belonging to newest 2 messages must NOT be pre-deferred
        assert.equal(globalThis.__ST_PRE_DEFER_TH_IFRAME__(detachedNewIframe, heavyPayload, { isMessage: true, mesId: 2, slot: 0 }), false);
        assert.equal(detachedNewIframe.dataset.stLazyDeferred, undefined);

        // Newest 2 messages must never be pre-deferred
        assert.equal(globalThis.__ST_PRE_DEFER_TH_IFRAME__(newIframe, heavyPayload), false);
        assert.equal(newIframe.dataset.stLazyDeferred, undefined);

        // When lazyIframes is false, nothing is pre-deferred
        prefs.lazyIframes = false;
        assert.equal(globalThis.__ST_PRE_DEFER_TH_IFRAME__({ ...oldIframe, dataset: {} }, heavyPayload), false);
    } finally {
        globalThis.document = prevDoc;
        globalThis.window = prevWindow;
        globalThis.IntersectionObserver = prevIO;
        globalThis.__ST_V9_CHAT_SWITCHING__ = prevSwitching;
        if (prevPreDefer === undefined) delete globalThis.__ST_PRE_DEFER_TH_IFRAME__;
        else globalThis.__ST_PRE_DEFER_TH_IFRAME__ = prevPreDefer;
    }
});

// ---------------------------------------------------------------------------
// Property 189 (v12.3.0): Read-only heavy-card & script X-Ray diagnostics
// ---------------------------------------------------------------------------
test('P189 [v12.3.0 HeavyCardXRay]: scanner flags heavy enabled TH scripts, heavy global markdown regexes, and disabled card regex bloat without modifying files or lowering score', async () => {
    const zlib = await import('node:zlib');
    const { scanSillyTavern } = await import('../modules/scanner.mjs');

    const makeChunk = (type, data) => {
        const typeBuf = Buffer.from(type, 'ascii');
        const lenBuf = Buffer.alloc(4);
        lenBuf.writeUInt32BE(data.length, 0);
        const crc = zlib.crc32(Buffer.concat([typeBuf, data])) >>> 0;
        const crcBuf = Buffer.alloc(4);
        crcBuf.writeUInt32BE(crc, 0);
        return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
    };
    const buildCardPng = (cardObj) => {
        const sig = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
        const ihdr = Buffer.alloc(13);
        ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
        const b64 = Buffer.from(JSON.stringify(cardObj), 'utf8').toString('base64');
        const textData = Buffer.concat([Buffer.from('chara\0', 'latin1'), Buffer.from(b64, 'ascii')]);
        return Buffer.concat([sig, makeChunk('IHDR', ihdr), makeChunk('tEXt', textData), makeChunk('IEND', Buffer.alloc(0))]);
    };

    await withMockStSandbox(async ({ root: stPath }) => {
        const userDir = path.join(stPath, 'data/default-user');
        fs.mkdirSync(path.join(userDir, 'characters'), { recursive: true });
        fs.mkdirSync(path.join(userDir, 'worlds'), { recursive: true });

        const settingsPath = path.join(userDir, 'settings.json');
        const settingsObj = {
            extension_settings: {
                tavern_helper: {
                    render: { enabled: true, depth: 0 },
                    script: {
                        scripts: [
                            { id: 'heavy-1', name: 'SampleHeavyScript', enabled: true, type: 'script', content: 'x'.repeat(3.4 * 1024 * 1024) },
                        ],
                    },
                },
                regex: [
                    { scriptName: 'SampleHeavyGlobalRx', disabled: false, markdownOnly: true, placement: [1, 2], replaceString: '<div>' + 'y'.repeat(140 * 1024) + '</div>' },
                ],
            },
        };
        const settingsRawBefore = JSON.stringify(settingsObj);
        fs.writeFileSync(settingsPath, settingsRawBefore);

        const cardPath = path.join(userDir, 'characters', 'HeavySampleCard.png');
        const cardBufBefore = buildCardPng({
            spec: 'chara_card_v2',
            data: {
                name: 'HeavySampleCard',
                extensions: {
                    regex_scripts: [
                        { scriptName: 'OldDisabledCopy', disabled: true, replaceString: 'z'.repeat(600 * 1024) },
                    ],
                },
            },
        });
        fs.writeFileSync(cardPath, cardBufBefore);

        const sysInfo = { platform: 'win32', isAndroid: false, node: { hasNativeCrc32: true }, ram: { totalGB: 16, freeGB: 8 } };
        const scan = await scanSillyTavern(stPath, sysInfo, 'default-user');
        assert.equal(scan.ok, true);

        assert.equal(scan.xray.heavyEnabledThScripts?.count, 1);
        assert.ok(scan.xray.heavyEnabledThScripts?.totalMB >= 3.3);
        assert.equal(scan.xray.heavyGlobalRegexes?.count, 1);
        assert.equal(scan.xray.heavyGlobalRegexes?.topNames?.[0]?.userInput, true);
        assert.equal(scan.xray.disabledCardRegexBloat?.length, 1);
        assert.equal(scan.xray.disabledCardRegexBloat?.[0]?.file, 'HeavySampleCard.png');

        const hintIds = scan.checks.filter((c) => c.status === 'info').map((c) => c.id);
        assert.ok(hintIds.includes('info_heavy_global_th_scripts'));
        assert.ok(hintIds.includes('info_heavy_global_regex'));
        assert.ok(hintIds.includes('info_card_disabled_regex_bloat'));

        // Strictly read-only: files must remain byte-for-byte unchanged
        assert.equal(fs.readFileSync(settingsPath, 'utf8'), settingsRawBefore);
        assert.equal(fs.readFileSync(cardPath).equals(cardBufBefore), true);
    });
});

// ---------------------------------------------------------------------------
// Property 190 (v12.3.0): Line budgets & WASM binary untouched
// ---------------------------------------------------------------------------
test('P190 [v12.3.0 Budgets]: index.js < 650 lines, patcher.mjs < 600 lines, and st-lagfix-core.wasm <= 48,126 B', () => {
    const idxLines = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    const patLines = fs.readFileSync(path.join(ROOT_DIR, 'modules/patcher.mjs'), 'utf8').split(/\r?\n/).length;
    const wasmBytes = fs.statSync(path.join(ROOT_DIR, 'templates/st-lagfix-core.wasm')).size;
    assert.ok(idxLines < 650, `index.js must stay < 650 lines, got ${idxLines}`);
    assert.ok(patLines < 600, `patcher.mjs must stay < 600 lines, got ${patLines}`);
    assert.ok(wasmBytes > 0 && wasmBytes <= 48126, `st-lagfix-core.wasm must stay <= 48,126 B, got ${wasmBytes}`);
});

test('D3d: tab forensics isolates per-tab sessionStorage and telemetry skips PerformanceObserver in v9CompatMode', async () => {
    const {
        installTabResetForensics,
        createTelemetryReporter,
    } = await import('../extensions/ST-SpeedBoost/diagnostics-telemetry.js');

    const makeMemStore = (seed = {}) => {
        const map = new Map(Object.entries(seed));
        return {
            getItem: (k) => (map.has(k) ? map.get(k) : null),
            setItem: (k, v) => map.set(k, String(v)),
            removeItem: (k) => map.delete(k),
        };
    };
    const sharedLocal = makeMemStore();
    const mkDoc = () => ({ wasDiscarded: false, visibilityState: 'visible', addEventListener() {}, removeEventListener() {} });
    const mkWin = (sessionStorage) => ({
        sessionStorage,
        localStorage: sharedLocal,
        performance: { getEntriesByType: () => [{ type: 'navigate' }], memory: { usedJSHeapSize: 120 * 1048576 } },
        addEventListener() {},
        removeEventListener() {},
    });

    const tab1Win = mkWin(makeMemStore());
    const tab1 = installTabResetForensics({ targetWindow: tab1Win, targetDocument: mkDoc() });
    assert.equal(tab1.getReport().wasReset, false);
    assert.ok(tab1.formatDiagnosticLine().includes('tabId='));

    const tab2Win = mkWin(makeMemStore());
    const tab2 = installTabResetForensics({ targetWindow: tab2Win, targetDocument: mkDoc() });
    assert.equal(tab2.getReport().wasReset, false, 'Opening a second tab must NOT report false renderer_crash');
    assert.equal(tab2.getReport().reasonCode, 'normal_load');
    assert.notEqual(tab2.getReport().tabId, tab1.getReport().tabId);

    const crashedSession = makeMemStore();
    crashedSession.setItem('st_sb_tab_forensics_v1', JSON.stringify({
        tabId: 't_crash_1',
        ts: Date.now() - 1000,
        hiddenAt: Date.now() - 2000,
        hadPagehide: false,
        hadBeforeUnload: false,
        heapMB: 450,
    }));
    const tab1ReloadWin = mkWin(crashedSession);
    const tab1Reload = installTabResetForensics({ targetWindow: tab1ReloadWin, targetDocument: mkDoc() });
    assert.equal(tab1Reload.getReport().wasReset, true);
    assert.equal(tab1Reload.getReport().reasonCode, 'renderer_crash');

    tab1.destroy();
    tab2.destroy();
    tab1Reload.destroy();

    const prevPO = globalThis.PerformanceObserver;
    let poConstructed = 0;
    try {
        globalThis.PerformanceObserver = class MockPO {
            constructor() { poConstructed++; }
            observe() {}
            disconnect() {}
        };
        const rep = createTelemetryReporter({ stats: {}, v9CompatMode: true });
        rep.schedule();
        assert.equal(poConstructed, 0, 'v9CompatMode must skip creating PerformanceObserver');
        rep.destroy();
    } finally {
        if (prevPO === undefined) delete globalThis.PerformanceObserver;
        else globalThis.PerformanceObserver = prevPO;
    }

    const idxSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/index.js'), 'utf8');
    assert.ok(idxSrc.includes('bootLateTimer'), 'index.js must retain lightweight late re-attach timer after 15s');
});

test('P191 [v12.3.1 AcuConfirmAlign]: aligns SETTINGS_UPDATED only for active ACU, deep-diffs single-child __userscripts, handles mid-flight writes, and avoids 16 MB string-ref thrashing', async () => {
    const {
        SettingsSaveCoordinator,
        readLatestAcuSettingsWrittenAt,
        alignAcuSettingsConfirm,
        saveSettingsWithDelta,
        resetSettingsDeltaState,
    } = await import('../templates/st-v8-settings-client.js');

    resetSettingsDeltaState();
    const baseTs = 1800000000000;
    const mkPayload = (ts, key = 'shujuku_v120__userscript_settings_v1') => ({
        extension_settings: {
            __userscripts: {
                [key]: { __acuSettingsWrittenAt: ts },
            },
        },
    });

    assert.equal(readLatestAcuSettingsWrittenAt(null), 0);
    assert.equal(readLatestAcuSettingsWrittenAt({}), 0);
    assert.equal(readLatestAcuSettingsWrittenAt(mkPayload(baseTs)), baseTs);
    assert.equal(readLatestAcuSettingsWrittenAt(mkPayload(baseTs + 5, 'shujuku_v121__userscript_settings_v1')), baseTs + 5);

    const sleeps = [];
    const sleepFn = async (ms) => { sleeps.push(ms); };

    assert.equal(await alignAcuSettingsConfirm(mkPayload(baseTs), {
        nowFn: () => baseTs + 998,
        sleepFn,
        targetGlobal: {},
    }), 0);
    assert.equal(sleeps.length, 0);

    const wait1 = await alignAcuSettingsConfirm(mkPayload(baseTs), {
        nowFn: () => baseTs + 998,
        sleepFn,
        targetGlobal: { __ACU_STAR_DB_III_LOADED__: true },
    });
    assert.equal(wait1, 52);
    assert.deepEqual(sleeps, [52]);

    const nt = baseTs + 1002;
    const deliveredAt = baseTs + 998 + wait1;
    assert.ok(deliveredAt >= nt, `SETTINGS_UPDATED (${deliveredAt}) must arrive >= watchdog nt (${nt})`);

    assert.equal(await alignAcuSettingsConfirm(mkPayload(baseTs), {
        nowFn: () => baseTs + 1000,
        sleepFn,
        targetGlobal: { __ACU_STAR_DB_III_LOADED__: true },
    }), 0);
    assert.equal(sleeps.length, 1);

    assert.equal(await alignAcuSettingsConfirm(mkPayload(baseTs + 100), {
        nowFn: () => baseTs + 1200,
        sleepFn,
        targetGlobal: { __ACU_STAR_DB_III_LOADED__: true },
    }), 0);
    assert.equal(sleeps.length, 1);

    assert.equal(await alignAcuSettingsConfirm(mkPayload(baseTs + 5000), {
        nowFn: () => baseTs + 1200,
        sleepFn,
        targetGlobal: { __ACU_STAR_DB_III_LOADED__: true },
    }), 0);
    assert.equal(sleeps.length, 1);

    const wait2 = await alignAcuSettingsConfirm(mkPayload(baseTs + 6000, 'shujuku_v121__userscript_settings_v1'), {
        nowFn: () => baseTs + 7000,
        sleepFn,
        targetGlobal: { __ACU_STAR_DB_III_LOADED__: true },
    });
    assert.equal(wait2, 50);
    assert.deepEqual(sleeps, [52, 50]);

    const patchBodies = [];
    const deepCoord = new SettingsSaveCoordinator({
        fetchFn: async (_url, init) => {
            patchBodies.push(JSON.parse(init.body));
            return { ok: true, status: 200 };
        },
    });
    const acuPayload = {
        extension_settings: {
            __userscripts: {
                shujuku_v120__userscript_settings_v1: {
                    __acuSettingsWrittenAt: baseTs,
                    heavyBlob: 'A'.repeat(64 * 1024),
                    otherBlob: 'B'.repeat(32 * 1024),
                },
            },
        },
    };
    await deepCoord.captureBaseline(acuPayload);
    deepCoord.baselineSynced = true;
    acuPayload.extension_settings.__userscripts.shujuku_v120__userscript_settings_v1.__acuSettingsWrittenAt = baseTs + 123;
    const patchRes = await deepCoord.save({
        payload: acuPayload,
        getHeadersFn: () => ({ 'Content-Type': 'application/json' }),
        fallbackFullSaveFn: async () => true,
    });
    assert.equal(patchRes.op, 'patch');
    assert.equal(patchBodies.length, 1);
    assert.equal(patchBodies[0].extSet, undefined, 'Single-child __userscripts must not resend full extSet');
    assert.deepEqual(patchBodies[0].extPathsSet, [
        [['__userscripts', 'shujuku_v120__userscript_settings_v1', '__acuSettingsWrittenAt'], baseTs + 123],
    ]);
    assert.ok(patchRes.sentBytes < 512, `Expected tiny depth-3 patch (<512 B), got ${patchRes.sentBytes}`);

    acuPayload.extension_settings.__userscripts.shujuku_v120__userscript_settings_v1.__acuSettingsWrittenAt = baseTs + 200;
    acuPayload.extension_settings.__userscripts.shujuku_v120__userscript_settings_v1.heavyBlob = 'C'.repeat(64 * 1024);
    acuPayload.extension_settings.__userscripts.shujuku_v120__userscript_settings_v1.otherBlob = 'D'.repeat(32 * 1024);
    const fullNsRes = await deepCoord.save({
        payload: acuPayload,
        getHeadersFn: () => ({ 'Content-Type': 'application/json' }),
        fallbackFullSaveFn: async () => true,
    });
    assert.equal(fullNsRes.op, 'patch');
    assert.ok(patchBodies[1].extSet?.__userscripts, 'When no sibling is unchanged at any depth, must send extSet');

    const mbChunk = (ch) => ch.repeat(1024 * 1024);
    const heavyRefPayload = { extension_settings: { bigStrings: {} } };
    for (let i = 0; i < 20; i++) {
        heavyRefPayload.extension_settings.bigStrings[`s${i}`] = mbChunk(String.fromCharCode(65 + i));
    }
    const desktopCoord = new SettingsSaveCoordinator({
        exactMaxTotalChars: 4 * 1024 * 1024,
        fetchFn: async () => ({ ok: true, status: 200 }),
    });
    await desktopCoord.captureBaseline(heavyRefPayload);
    assert.equal(desktopCoord.prevStringRefs.size, 20, 'Desktop 64 MB string-ref cap must retain all 20 x 1 MB strings');
    const missesBefore = desktopCoord.stats.exactMisses;
    const hitsBefore = desktopCoord.stats.exactHits;
    const noopHeavy = await desktopCoord.save({
        payload: heavyRefPayload,
        getHeadersFn: () => ({}),
        fallbackFullSaveFn: async () => true,
    });
    assert.equal(noopHeavy.op, 'noop');
    assert.equal(desktopCoord.stats.exactMisses, missesBefore, 'Repeat noop save must have 0 LRU misses');
    assert.ok(desktopCoord.stats.exactHits >= hitsBefore + 20);

    const lowRamCoord = new SettingsSaveCoordinator({ exactMaxTotalChars: 0, fetchFn: async () => ({ ok: true, status: 200 }) });
    await lowRamCoord.captureBaseline(heavyRefPayload);
    assert.equal(lowRamCoord.prevStringRefs.size, 0, 'Low-RAM mode must still retain 0 string refs');

    resetSettingsDeltaState();
    const prevFetch = globalThis.fetch;
    const prevAcuFlag = globalThis.__ACU_STAR_DB_III_LOADED__;
    try {
        globalThis.__ACU_STAR_DB_III_LOADED__ = true;
        const midPayload = {
            extension_settings: {
                __userscripts: {
                    shujuku_v120__userscript_settings_v1: {
                        __acuSettingsWrittenAt: Date.now() - 3000,
                        other: 'stable',
                    },
                },
            },
        };
        const t1 = Date.now();
        globalThis.fetch = async () => {
            midPayload.extension_settings.__userscripts.shujuku_v120__userscript_settings_v1.__acuSettingsWrittenAt = Date.now();
            return { ok: true, status: 200 };
        };
        await saveSettingsWithDelta({
            payload: midPayload,
            getHeadersFn: () => ({ 'Content-Type': 'application/json' }),
            fallbackFullSaveFn: async () => {
                midPayload.extension_settings.__userscripts.shujuku_v120__userscript_settings_v1.__acuSettingsWrittenAt = Date.now();
                return true;
            },
        });
        assert.ok((Date.now() - t1) < 500, 'Save #1 must not sleep for a timestamp written mid-flight');

        const midTs = midPayload.extension_settings.__userscripts.shujuku_v120__userscript_settings_v1.__acuSettingsWrittenAt;
        globalThis.fetch = async () => ({ ok: true, status: 200 });
        await saveSettingsWithDelta({
            payload: midPayload,
            getHeadersFn: () => ({ 'Content-Type': 'application/json' }),
            fallbackFullSaveFn: async () => true,
        });
        const settledAt = Date.now();
        assert.ok(settledAt >= midTs + 1000, `Queued save #2 (${settledAt}) must confirm >= mid-flight nt (${midTs + 1000})`);
    } finally {
        globalThis.fetch = prevFetch;
        if (prevAcuFlag === undefined) delete globalThis.__ACU_STAR_DB_III_LOADED__;
        else globalThis.__ACU_STAR_DB_III_LOADED__ = prevAcuFlag;
        resetSettingsDeltaState();
    }

    const sliceCoord = new SettingsSaveCoordinator({ budgetMs: 4 });
    const prevStreamFlag = globalThis.__ST_STREAM_ACTIVE__;
    try {
        delete globalThis.__ST_STREAM_ACTIVE__;
        assert.equal(sliceCoord._effectiveBudgetMs(() => false, 4), 16, 'Idle save should use 16 ms slice budget');
        assert.equal(sliceCoord._effectiveBudgetMs(() => true, 4), 4, 'Scrolling save must keep 4 ms slice budget');
        globalThis.__ST_STREAM_ACTIVE__ = true;
        assert.equal(sliceCoord._effectiveBudgetMs(() => false, 4), 4, 'Streaming save must keep 4 ms slice budget');
        delete globalThis.__ST_STREAM_ACTIVE__;

        sliceCoord._sliceStart = performance.now() - 50;
        const firstYield = await sliceCoord._maybeYieldSlice(16, () => false, null);
        const nestedYield = await sliceCoord._maybeYieldSlice(16, () => false, null);
        assert.equal(firstYield, true, 'Expired shared slice clock must yield once');
        assert.equal(nestedYield, false, 'Ancestor check right after child yield must not cascade-yield');
    } finally {
        if (prevStreamFlag === undefined) delete globalThis.__ST_STREAM_ACTIVE__;
        else globalThis.__ST_STREAM_ACTIVE__ = prevStreamFlag;
    }
});

// ---------------------------------------------------------------------------
// Property 192 (v12.4.0): Audit hardening regressions (4-wave cascade, pre-restore snapshot,
// replace_tail >60% size-drop guard, /api/st-v9/ext-cache auth, HTML spacing & rebuilt WASM)
// ---------------------------------------------------------------------------
test('P192 [v12.4.0 AuditHardening]: covers 4-wave ST 1.20.1 anchor compatibility, pre-perm-restore backupRelPath, guardChatSizeDrop opts forwarding, ext-cache auth, HTML spacing, and rebuilt WASM', async () => {
    // 1. Wave 4 public/script.js matches shortened v11.5.1 _stSafeGetChatGuard comment AND v5.1.0 catch colon is preserved
    const chatsCliSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules/patches/chats-buffer-client-patch.mjs'), 'utf8');
    const wave4Src = fs.readFileSync(path.join(ROOT_DIR, 'modules/patches/wave-http-boot-patch.mjs'), 'utf8');
    assert.ok(chatsCliSrc.includes('// [ST-LagFix v5.1.0] _stSafeGetChatGuard:'), 'ST < 1.20 catch anchor colon must be preserved');
    assert.ok(wave4Src.includes('getChatDataAnchorV1151Short'), 'Wave 4 must match shortened v11.5.1 anchor emitted by chats-buffer-client-patch');

    // 2. createPreRestoreSafetySnapshot writes backupRelPath so restoreBackup() restores modified files cleanly
    const permBackupSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules/permanent-backup.mjs'), 'utf8');
    assert.ok(/backupRelPath\s*=/.test(permBackupSrc) && /backupRelPath,/.test(permBackupSrc), 'pre-perm-restore snapshot manifest must include backupRelPath');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p192-restore-'));
    try {
        const { restoreBackup } = await import('../modules/patch-primitives.mjs');
        const snapDir = path.join(tmpDir, '_st_optimizer_backups', 'pre-perm-restore-test');
        fs.mkdirSync(path.join(snapDir, 'files', 'data', 'default-user'), { recursive: true });
        fs.mkdirSync(path.join(tmpDir, 'data', 'default-user'), { recursive: true });
        const target = path.join(tmpDir, 'data', 'default-user', 'settings.json');
        fs.writeFileSync(target, '{"corrupted":true}');
        fs.writeFileSync(path.join(snapDir, 'files', 'data', 'default-user', 'settings.json'), '{"ok":true}');
        fs.writeFileSync(path.join(snapDir, 'manifest.json'), JSON.stringify({
            id: 'pre-perm-restore-test',
            kind: 'pre_permanent_restore_snapshot',
            entries: [{
                action: 'modified',
                relPath: 'data/default-user/settings.json',
                backupRelPath: 'files/data/default-user/settings.json',
                source: target,
            }],
        }));
        const res = restoreBackup(tmpDir, 'pre-perm-restore-test');
        assert.equal(res.ok, true);
        assert.equal(res.restoredCount, 1);
        assert.equal(fs.readFileSync(target, 'utf8'), '{"ok":true}');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // 3. StSqliteStore.guardChatSizeDrop forwards 7th opts arg & processChatDeltaSave passes { newBytes: validatedBytes }
    const sqliteSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-sqlite-store.js'), 'utf8');
    const storageSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v8-storage-engine.js'), 'utf8');
    assert.ok(/guardChatSizeDrop\([^)]*opts\s*=\s*\{\}\)/.test(sqliteSrc), 'guardChatSizeDrop must accept 7th opts parameter');
    assert.ok((storageSrc.match(/\{ newBytes: validatedBytes \}/g) || []).length >= 2, 'processChatDeltaSave must pass { newBytes: validatedBytes } on both size-drop guard calls');

    // 4. /api/st-v9/ext-cache uses live multi-user account check (no dead __ST_ACCOUNTS_ENABLED__ global)
    const cdnSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v9-cdn-cache.js'), 'utf8');
    assert.equal(cdnSrc.includes('__ST_ACCOUNTS_ENABLED__'), false, 'Dead __ST_ACCOUNTS_ENABLED__ global must be removed');
    const { registerV9CdnCacheRoutes } = await import('../templates/st-v9-cdn-cache.js');
    const prevFlag = globalThis.__ST_ENABLE_USER_ACCOUNTS__;
    const tmpCdn = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p192-cdn-'));
    try {
        let routeHandler = null;
        const fakeApp = {
            get(route, fn) { if (route === '/api/st-v9/ext-cache') routeHandler = fn; },
            use() {},
        };
        registerV9CdnCacheRoutes(fakeApp, { serverDirectory: tmpCdn, dataRoot: tmpCdn });
        assert.ok(routeHandler);
        globalThis.__ST_ENABLE_USER_ACCOUNTS__ = true;
        let statusCode = 0;
        let body = null;
        routeHandler(
            { query: {}, user: null },
            { status(c) { statusCode = c; return this; }, json(b) { body = b; return this; } },
            () => {},
        );
        assert.equal(statusCode, 401);
        assert.equal(body?.ok, false);
    } finally {
        if (prevFlag === undefined) delete globalThis.__ST_ENABLE_USER_ACCOUNTS__;
        else globalThis.__ST_ENABLE_USER_ACCOUNTS__ = prevFlag;
        fs.rmSync(tmpCdn, { recursive: true, force: true });
    }

    // 5. public/index.html has 0 glued closing inline tags
    const html = fs.readFileSync(path.join(ROOT_DIR, 'public/index.html'), 'utf8');
    const gluedMatches = html.match(/<\/(?:strong|b|code|span)>[^\s<.,:;!?)\]}—–\-\/'"“”’]/gu) || [];
    assert.equal(gluedMatches.length, 0, `Expected 0 glued closing inline tags, got ${gluedMatches.length}: ${gluedMatches.slice(0, 5).join(' | ')}`);

    // 6. Rebuilt templates/st-lagfix-core.wasm has 0 imports, <= 48126 B, and drops removed scan_stream_blocks export
    const wasmBuf = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-lagfix-core.wasm'));
    const wasmMod = new WebAssembly.Module(wasmBuf);
    const expNames = WebAssembly.Module.exports(wasmMod).map((e) => e.name);
    assert.equal(WebAssembly.Module.imports(wasmMod).length, 0);
    assert.ok(wasmBuf.byteLength > 0 && wasmBuf.byteLength < 48126, `Expected rebuilt smaller WASM (<48126 B), got ${wasmBuf.byteLength}`);
    assert.equal(expNames.includes('scan_stream_blocks'), false, 'Removed scan_stream_blocks must not exist in rebuilt WASM');
    assert.equal(expNames.includes('ac_add_pattern'), true);

    // 7. Upgrading legacy v12.3.1 settings.js (inline _stStripBomBuf / _stSendJsonBufFast) must import them AFTER deleting inline block
    const tmpUp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p192-set-up-'));
    try {
        const { applyRamCachesPatch } = await import('../modules/patches/ram-caches-and-tokens-patch.mjs');
        const { BackupSession } = await import('../modules/patch-primitives.mjs');
        const epDir = path.join(tmpUp, 'src', 'endpoints');
        fs.mkdirSync(epDir, { recursive: true });
        const settingsEp = path.join(epDir, 'settings.js');
        const legacySettings = [
            "import fs from 'node:fs';",
            "import express from 'express';",
            'const presetFileCache = new Map();',
            'const _stSettingsRamCache = new Map();',
            "function _stStripBomBuf(b) { return b; }",
            "function _stSendJsonBufFast(req, res, buf) { return res.end(buf); }",
            "const badLegacy = buf.indexOf('\"preset_settings_openai\"');",
            'export const router = express.Router();',
            "router.post('/get', (request, response) => { return _stSendJsonBufFast(request, response, _stStripBomBuf(Buffer.from('{}'))); });",
            'export async function init() {}',
        ].join('\n');
        fs.writeFileSync(settingsEp, legacySettings);
        const bak = new BackupSession(tmpUp, ['patch_ram_caches']);
        await applyRamCachesPatch({ stPath: tmpUp, backup: bak, selected: new Set(['patch_ram_caches']), results: [], incompatibleFiles: [] });
        const upgraded = fs.readFileSync(settingsEp, 'utf8');
        assert.ok(upgraded.includes('stripBomBuf as _stStripBomBuf'), 'Upgraded settings.js must import _stStripBomBuf after removing inline block');
        assert.ok(upgraded.includes('sendJsonBufFast as _stSendJsonBufFast'), 'Upgraded settings.js must import _stSendJsonBufFast after removing inline block');
        assert.ok(upgraded.includes('createSettingsBufferStore'), 'Upgraded settings.js must import createSettingsBufferStore');
        assert.equal(/function\s+_stStripBomBuf\b/.test(upgraded), false, 'Old inline _stStripBomBuf must be removed');
    } finally {
        fs.rmSync(tmpUp, { recursive: true, force: true });
    }
});

test('P193 [v12.4.0 Complete Bugfix Sweep]: scanSillyTavern(undefined sysInfo), plugin multi-user guards, ui-s81 class, fastNodeKey style/img, and v12.3.1 in-place upgrades', async () => {
    // 1. scanSillyTavern without sysInfo must not crash when Start-Fast-Bun is missing
    const { scanSillyTavern } = await import('../modules/scanner.mjs');
    const tmpScan = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p193-scan-'));
    try {
        fs.writeFileSync(path.join(tmpScan, 'server.js'), '// stub\n');
        fs.writeFileSync(path.join(tmpScan, 'package.json'), JSON.stringify({ name: 'SillyTavern', version: '1.20.1' }));
        fs.writeFileSync(path.join(tmpScan, 'config.yaml'), 'port: 8000\nlisten: false\n');
        fs.mkdirSync(path.join(tmpScan, 'data', 'default-user'), { recursive: true });
        fs.writeFileSync(path.join(tmpScan, 'data', 'default-user', 'settings.json'), JSON.stringify({ power_user: {} }));
        const scanRes = await scanSillyTavern(tmpScan);
        assert.equal(typeof scanRes.healthScore, 'number');
    } finally {
        fs.rmSync(tmpScan, { recursive: true, force: true });
    }

    // 2. st-v10-server-plugin enforces requireMultiUserSession on /host-ram, GET /telemetry, POST /telemetry
    const plugin = await import('../templates/st-v10-server-plugin.mjs');
    const tmpPlug = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p193-plug-'));
    try {
        fs.writeFileSync(path.join(tmpPlug, 'config.yaml'), 'enableUserAccounts: true\n');
        const routes = { get: new Map(), post: new Map() };
        await plugin.init(
            { get: (p, h) => routes.get.set(p, h), post: (p, h) => routes.post.set(p, h) },
            { serverDirectory: tmpPlug, enableUserAccounts: true, telemetryPath: path.join(tmpPlug, 'tel.json') },
        );
        const invoke = async (method, routePath, reqExtra = {}) => {
            let status = 200;
            let body = null;
            const res = {
                status(c) { status = c; return this; },
                json(d) { body = d; return this; },
            };
            await routes[method].get(routePath)({ body: { ts: 1, bootMs: 100 }, ...reqExtra }, res);
            return { status, body };
        };
        for (const [m, r] of [['get', '/host-ram'], ['get', '/telemetry'], ['post', '/telemetry']]) {
            const unauth = await invoke(m, r, { user: null });
            assert.equal(unauth.status, 403, `${m.toUpperCase()} ${r} must return 403 without session in multi-user mode`);
            const authed = await invoke(m, r, { user: { profile: { handle: 'u1', admin: false } } });
            assert.equal(authed.status, 200, `${m.toUpperCase()} ${r} must return 200 with session`);
        }
    } finally {
        fs.rmSync(tmpPlug, { recursive: true, force: true });
    }

    // 3. public/js/main.mjs preserves ui-s81 when resetting #serverRamWarn
    const mainSrc = fs.readFileSync(path.join(ROOT_DIR, 'public/js/main.mjs'), 'utf8');
    assert.ok(mainSrc.includes("$('serverRamWarn').className = 'alert alert-amber hidden ui-s81';"));

    // 4. stream-steady-read.js fastNodeKey hashes inline style and nested img src
    const ssrSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/stream-steady-read.js'), 'utf8');
    assert.ok(ssrSrc.includes("const styleAttr = n.getAttribute?.('style') || '';"));
    assert.ok(ssrSrc.includes("n.getElementsByTagName('img')"));
    assert.ok(ssrSrc.includes('|${styleAttr}|${edgeTags}|${imgSig}|'));

    // 5. In-place upgrade of v12.3.1 worldinfo.js & server-main.js injects guards and passes predicates
    const { patchWorldInfoServer } = await import('../modules/patches/worldinfo-server-patch.mjs');
    const { applyServerMiscPatch } = await import('../modules/patches/server-misc-patch.mjs');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');
    const { BackupSession } = await import('../modules/patch-primitives.mjs');
    const tmpUp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p193-up-'));
    try {
        const wiEp = path.join(tmpUp, 'src/endpoints/worldinfo.js');
        const srvMain = path.join(tmpUp, 'src/server-main.js');
        fs.mkdirSync(path.dirname(wiEp), { recursive: true });
        fs.writeFileSync(wiEp, [
            "import fs from 'node:fs';",
            "import { applyServerRamUpdate, buildServerRamPayload, clearServerRamCaches, scanServerRamDirs } from '../st-server-ram-core.js';",
            'export const router = express.Router();',
            "const _stBuildServerRamPayload = () => buildServerRamPayload({ stRoot: process.cwd(), sqliteStore: typeof stSqliteStore !== 'undefined' ? stSqliteStore : null });",
            "router.get('/host-ram', (_request, response) => response.send(_stBuildServerRamPayload()));",
            "router.post('/server-ram', (request, response) => {",
            '    const out = applyServerRamUpdate(request.body, { stRoot: process.cwd(), sqliteStore: typeof stSqliteStore !== \'undefined\' ? stSqliteStore : null, writeAtomicFn: typeof writeFileAtomicSync === \'function\' ? writeFileAtomicSync : null });',
            '    return response.status(out.status).send(out.body);',
            '});',
            "router.post('/server-ram-scan', async (request, response) => {",
            '    try {',
            '        return response.send(await scanServerRamDirs(request.user?.directories || {}));',
            '    } catch (err) {',
            "        return response.status(500).send({ ok: false, error: err?.message || 'Scan failed' });",
            '    }',
            '});',
            "router.post('/server-ram-clear', (_request, response) => {",
            "    return response.send(clearServerRamCaches({ stRoot: process.cwd(), sqliteStore: typeof stSqliteStore !== 'undefined' ? stSqliteStore : null }));",
            '});',
            "router.post('/names', () => {});",
            "router.post('/edit-entry', () => {}); // characterFilter_schema_migration",
            'const _stWiWriteQueues = new Map();',
            'const _stWiParsedCache = new Map();',
            'function _stWriteWorldInfoAtomic(pathToFile, jsonText, bookObj) {',
            '    const prev = _stWiWriteQueues.get(pathToFile) || Promise.resolve();',
            '    const next = prev.catch(() => {}).then(async () => {',
            '        const tmpPath = `${pathToFile}.sttmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}`;',
            '        try {',
            "            await fs.promises.writeFile(tmpPath, jsonText, 'utf8');",
            '            await fs.promises.rename(tmpPath, pathToFile);',
            '        } catch {',
            '            try { await fs.promises.unlink(tmpPath); } catch {}',
            '            writeFileAtomicSync(pathToFile, jsonText);',
            '        }',
            '        try {',
            '            const st = await fs.promises.stat(pathToFile);',
            '            _stPrewarmWorldInfoCache(pathToFile, jsonText, st);',
            '            if (bookObj) _stWiUpdateParsedMeta(pathToFile, st, bookObj);',
            '            else _stWiParsedCache.delete(pathToFile);',
            '        } catch {',
            "            if (typeof _deleteWorldInfoRaw === 'function') _deleteWorldInfoRaw(pathToFile);",
            '            _stWiParsedCache.delete(pathToFile);',
            '        }',
            "        if (typeof worldInfoMetaCache !== 'undefined') worldInfoMetaCache.delete(pathToFile);",
            '        try { globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__?.(); } catch {}',
            '    });',
            '    _stWiWriteQueues.set(pathToFile, next);',
            '    next.finally(() => {',
            '        if (_stWiWriteQueues.get(pathToFile) === next) _stWiWriteQueues.delete(pathToFile);',
            '    }).catch(() => {});',
            '    return next;',
            '}',
        ].join('\n'));
        fs.writeFileSync(srvMain, [
            '// isLoopback compression({ _stZstdRemoteMiddleware _stRawSettingsSaveV53 _stStaticCacheV53 _stParallelBootV6',
            'app.post(\'/api/settings/save\', (req, res, next) => {',
            '    req.on(\'end\', () => {',
            '        const rawStr = "{}";',
            '        req._stRawSettingsJson = rawStr;',
            '        next();',
            '    });',
            '});',
        ].join('\n'));
        const bak = new BackupSession(tmpUp, ['patch_worldinfo_perf', 'patch_server_misc']);
        const rWi = await patchWorldInfoServer({ stPath: tmpUp, backup: bak });
        assert.equal(rWi.status, 'applied');
        const wiAfter = fs.readFileSync(wiEp, 'utf8');
        assert.equal(isCoreHookApplied('patch_worldinfo_perf', 'src/endpoints/worldinfo.js', wiAfter), true);
        assert.ok(wiAfter.includes('_stRequireMultiUserAdmin'));
        assert.ok(wiAfter.includes('_stEnqueueWiOp'));

        const results = [];
        await applyServerMiscPatch({ stPath: tmpUp, backup: bak, selected: new Set(['patch_server_misc']), results, incompatibleFiles: [] });
        const srvAfter = fs.readFileSync(srvMain, 'utf8');
        assert.equal(isCoreHookApplied('patch_server_misc', 'src/server-main.js', srvAfter), true);
        assert.ok(srvAfter.includes('const parsedCheck = JSON.parse(rawStr);'));
    } finally {
        fs.rmSync(tmpUp, { recursive: true, force: true });
    }
});

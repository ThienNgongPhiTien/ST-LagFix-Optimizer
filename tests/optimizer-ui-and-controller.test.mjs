import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { ROOT_DIR, createRng, randInt, pick } from './helpers/mock-st-sandbox.mjs';
import {
    classifyBrowserCompatibility,
    classifyLiveBrowserProbe,
} from '../modules/browser-audit.mjs';
import {
    createOptimizerServer,
    createNoopLogger,
    clampServerRamMB,
} from '../modules/optimizer-controller.mjs';
import { TOOL_VERSION } from '../modules/logger.mjs';
import {
    getPlatformUi,
    formatServerRamSub,
    clampServerRamInput,
    getScorePresentation,
    statusBadge,
    isCheckDisabled,
    isCheckDefaultChecked,
    groupScanChecks,
    getBrowserCompatPresentation,
    buildLaunchHint,
    guessCharacterDirFromPath,
} from '../public/js/dashboard-model.mjs';

// ---------------------------------------------------------------------------
// Property 60 (Wave 2 #4): Single-source Browser Probe Classifier parity & zero client duplicate
// ---------------------------------------------------------------------------
test('P60 [Wave 2 #4]: classifyLiveBrowserProbe matches classifyBrowserCompatibility across 100 configs & no client duplicate exists', () => {
    const html = fs.readFileSync(path.join(ROOT_DIR, 'public/index.html'), 'utf8');
    assert.equal(html.includes('classifyBrowserLocalClient'), false, 'public/index.html still contains classifyBrowserLocalClient');
    const jsDir = path.join(ROOT_DIR, 'public/js');
    for (const file of fs.readdirSync(jsDir)) {
        const content = fs.readFileSync(path.join(jsDir, file), 'utf8');
        assert.equal(content.includes('classifyBrowserLocalClient'), false, `public/js/${file} must not define or call classifyBrowserLocalClient`);
    }

    const rng = createRng(0x20261214);
    const browsers = [
        { id: 'chrome', name: 'Google Chrome', chromium: true },
        { id: 'edge', name: 'Microsoft Edge', chromium: true },
        { id: 'brave', name: 'Brave', chromium: true },
        { id: 'firefox', name: 'Mozilla Firefox', chromium: false },
    ];
    const renderers = [
        'ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Direct3D11, D3D11)',
        'ANGLE (NVIDIA, NVIDIA GeForce GTX 1060 6GB Direct3D11, D3D11)',
        'ANGLE (Intel, Intel(R) UHD Graphics 770 Direct3D11, D3D11)',
        'Google SwiftShader',
        'Microsoft Basic Render Driver',
    ];
    const gpuPools = [
        [{ name: 'NVIDIA GeForce RTX 4060', isDiscrete: true }, { name: 'Intel(R) UHD Graphics 770', isDiscrete: false }],
        [{ name: 'Intel(R) HD Graphics 4600', isDiscrete: false }],
        [],
    ];

    for (let i = 0; i < 100; i++) {
        const pickedBrowser = pick(rng, browsers);
        const isAndroid = rng() > 0.85;
        const platform = isAndroid ? 'linux' : pick(rng, ['win32', 'darwin']);
        const sysInfo = {
            isAndroid,
            platform,
            gpus: pick(rng, gpuPools),
        };
        const audit = {
            platform: isAndroid ? 'android' : platform,
            browsers: browsers.map(b => ({
                ...b,
                hardwareAccelerationEnabled: rng() > 0.2,
                sleepingTabsEnabled: rng() > 0.6,
                efficiencyMode: rng() > 0.7,
            })),
        };
        const probe = {
            browserName: pickedBrowser.name,
            webglVendor: rng() > 0.5 ? 'Google Inc. (NVIDIA)' : 'Google Inc. (Intel)',
            webglRenderer: pick(rng, renderers),
            webglAvailable: rng() > 0.1,
            heapLimitMB: pick(rng, [512, 1024, 2048, 4096]),
            bitness: pick(rng, ['64', '32', null]),
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        };

        const live = classifyLiveBrowserProbe(probe, sysInfo, audit);
        const expectedMatched = audit.browsers.find(b => b.id === pickedBrowser.id) || audit.browsers[0];
        const direct = classifyBrowserCompatibility({
            browserName: probe.browserName,
            osPlatform: isAndroid ? 'android' : platform,
            physicalGpus: sysInfo.gpus,
            webglVendor: probe.webglVendor,
            webglRenderer: probe.webglRenderer,
            webglAvailable: probe.webglAvailable,
            heapLimitMB: probe.heapLimitMB,
            bitness: probe.bitness,
            userAgent: probe.userAgent,
            auditData: expectedMatched,
        });

        assert.equal(live.ok, true);
        assert.equal(live.status, direct.status);
        assert.equal(live.gpuMode, direct.gpuMode);
        assert.equal(live.bitnessEstimate, direct.bitnessEstimate);
        assert.deepEqual(live.findings, direct.findings);
        assert.equal(live.matchedAudit?.id, expectedMatched.id);
    }
});

// ---------------------------------------------------------------------------
// Property 61 (Wave 2 #6): Injectable OptimizerController, routes, clamping, static JS safety & noop logger
// ---------------------------------------------------------------------------
test('P61 [Wave 2 #6]: OptimizerController serves routes cleanly with mocked deps, clamps RAM, blocks path traversal & writes 0 log files', async () => {
    const logsDir = path.join(ROOT_DIR, 'logs');
    const logsBefore = fs.existsSync(logsDir) ? fs.readdirSync(logsDir) : [];

    let shutdownCalled = 0;
    const recordedApplies = [];
    const mockSys = {
        platform: 'win32',
        isAndroid: false,
        cpu: { model: 'Test CPU', threads: 8 },
        ram: { totalGB: 16, freeGB: 8 },
        gpus: [{ name: 'NVIDIA GeForce RTX 4060', isDiscrete: true, vramGB: 8 }],
        disks: [{ drive: 'D:', isSSD: true, isNVMe: true, model: 'NVMe', freeGB: 120, sizeGB: 500 }],
        node: { version: process.version, hasNativeCrc32: true, hasNativeZstd: true },
        bun: { installed: false },
    };
    const makeScan = (stPath = 'D:\\MockST', handle = 'default-user') => ({
        ok: true,
        stPath,
        stVersion: '1.19.1',
        userHandle: handle || 'default-user',
        userHandles: ['default-user'],
        stRunning: false,
        scanMs: 12,
        healthScore: 95,
        config: { port: 8000, memoryCacheCapacity: '1gb', numberOfBackups: 15, maxTotalBackups: 100 },
        stats: {
            settings: { sizeMB: 1.2, orphanTempFiles: [], bloatedDisabledScripts: [], cotRedosCount: 0 },
            presets: { totalFiles: 2, totalMB: 0.4, cotRedosPresets: [] },
            cards: { cardCount: 5, totalPngMB: 10, totalCardUtf16MB: 2 },
            charCache: { totalMB: 1 },
            backups: { totalMB: 2 },
        },
        recommendations: {
            serverMaxRamMinMB: 1024,
            serverMaxRamSafeMB: 6144,
            v8MaxOldSpaceMB: 4096,
            memoryCacheCapacity: '1gb',
            uvThreadpoolSize: 8,
            numberOfBackups: 15,
            maxTotalBackups: 100,
            ultraLiteRamMB: 1536,
            ultraLiteCache: '128mb',
            thumbnailQuality: 85,
            cacheReason: 'Test rec',
        },
        checks: [],
    });

    const mockAudit = {
        ok: true,
        platform: 'win32',
        registrySupported: true,
        registryReadable: true,
        browsers: [{ id: 'chrome', name: 'Google Chrome', chromium: true, exePath: 'C:\\chrome.exe', gpuPreference: 1 }],
        backups: [],
    };

    const server = createOptimizerServer({
        appRootDir: ROOT_DIR,
        publicDir: path.join(ROOT_DIR, 'public'),
        logger: createNoopLogger(),
        getSystemInfo: async () => mockSys,
        scanSillyTavern: async (p, _sys, h) => makeScan(p, h),
        listBackups: () => [{ id: 'bk-1', createdAt: 1700000000000, fileCount: 3, userHandle: 'default-user' }],
        applyOptimizations: async (stPath, userHandle, selectedIds, options) => {
            recordedApplies.push({ stPath, userHandle, selectedIds, options });
            return { ok: true, backupId: 'bk-1', summary: { applied: selectedIds.length, skipped: 0, failed: 0 }, results: [] };
        },
        restoreBackup: (stPath, backupId) => ({ ok: true, stPath, backupId, restoredCount: 2 }),
        toggleUltraLiteMode: async (_p, _u, enabled) => ({ ok: true, enabled, message: enabled ? 'ON' : 'OFF' }),
        installLagProfiler: async () => ({ ok: true, message: 'Installed' }),
        removeLagProfiler: () => ({ ok: true, message: 'Removed' }),
        auditBrowserEnvironment: async () => mockAudit,
        isTcpPortBusy: async () => false,
        existsSync: () => true,
        onShutdown: () => { shutdownCalled += 1; },
    });

    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const base = `http://127.0.0.1:${addr.port}`;

    try {
        // Pure clamping unit property
        assert.deepEqual(clampServerRamMB(99999, { serverMaxRamMinMB: 1024, serverMaxRamSafeMB: 6144 }), {
            clampedRamMB: 6144,
            wasClamped: true,
            maxSafeMB: 6144,
            minSafeMB: 1024,
        });
        assert.deepEqual(clampServerRamMB(256, { serverMaxRamMinMB: 1024, serverMaxRamSafeMB: 6144 }), {
            clampedRamMB: 1024,
            wasClamped: false,
            maxSafeMB: 6144,
            minSafeMB: 1024,
        });

        // GET /api/system exposes toolVersion
        const rSys = await fetch(`${base}/api/system`);
        assert.equal(rSys.status, 200);
        const jSys = await rSys.json();
        assert.equal(jSys.ok, true);
        assert.equal(jSys.toolVersion, TOOL_VERSION);

        // Static HTML + ES modules + path traversal checks
        const rHtml = await fetch(`${base}/`);
        assert.equal(rHtml.status, 200);
        const htmlText = await rHtml.text();
        assert.ok(htmlText.includes('/js/main.mjs'));

        for (const asset of ['/js/main.mjs', '/js/dashboard-model.mjs', '/js/api-client.mjs']) {
            const rJs = await fetch(`${base}${asset}`);
            assert.equal(rJs.status, 200, `Expected 200 for ${asset}`);
            assert.ok((rJs.headers.get('content-type') || '').includes('application/javascript'));
        }
        const rCss = await fetch(`${base}/css/optimizer.css`);
        assert.equal(rCss.status, 200, 'Expected 200 for /css/optimizer.css');
        assert.ok((rCss.headers.get('content-type') || '').includes('text/css'));
        assert.ok(htmlText.includes('/css/optimizer.css'));

        for (const badPath of ['/js/..%2Findex.html', '/js/..%2Fapp.mjs', '/js/missing.mjs', '/js/foo/bar.mjs', '/css/..%2Findex.html', '/css/missing.css', '/css/foo/bar.css']) {
            const rBad = await fetch(`${base}${badPath}`);
            assert.equal(rBad.status, 404, `Expected 404 for ${badPath}`);
        }
        // Also verify raw un-normalized traversal paths are rejected with 404
        for (const rawBad of ['/js/../app.mjs', '/js/%2e%2e/app.mjs', '/css/../app.mjs', '/css/%2e%2e/app.mjs']) {
            const rawStatus = await new Promise((resolve, reject) => {
                http.get({ host: '127.0.0.1', port: addr.port, path: rawBad }, res => {
                    res.resume();
                    resolve(res.statusCode);
                }).on('error', reject);
            });
            assert.equal(rawStatus, 404, `Expected raw 404 for ${rawBad}`);
        }

        // POST /api/browser/classify: SwiftShader -> critical, Intel HD -> DISCRETE_GPU_UNUSED
        const rSw = await fetch(`${base}/api/browser/classify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ probe: { browserName: 'Google Chrome', webglAvailable: true, webglRenderer: 'Google SwiftShader' } }),
        });
        const jSw = await rSw.json();
        assert.equal(rSw.status, 200);
        assert.equal(jSw.status, 'critical');
        assert.ok(jSw.findings.some(f => f.code === 'SOFTWARE_RENDERING'));

        const rInt = await fetch(`${base}/api/browser/classify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ probe: { browserName: 'Google Chrome', webglAvailable: true, webglRenderer: 'ANGLE (Intel, Intel(R) UHD Graphics 770 Direct3D11, D3D11)' } }),
        });
        const jInt = await rInt.json();
        assert.equal(rInt.status, 200);
        assert.ok(jInt.findings.some(f => f.code === 'DISCRETE_GPU_UNUSED'));

        // POST /api/save-server-ram & /api/create-bun-launcher clamp RAM cleanly
        const rRam = await fetch(`${base}/api/save-server-ram`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: 'D:\\MockST', v8MaxOldSpaceMB: 32768 }),
        });
        const jRam = await rRam.json();
        assert.equal(rRam.status, 200);
        assert.equal(jRam.clampedRamMB, 6144);
        assert.equal(jRam.wasClamped, true);
        assert.equal(jRam.updatedScan?.healthScore, 95);
        assert.equal(jRam.backups.length, 1);

        const rBun = await fetch(`${base}/api/create-bun-launcher`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: 'D:\\MockST', v8MaxOldSpaceMB: 128 }),
        });
        const jBun = await rBun.json();
        assert.equal(rBun.status, 200);
        assert.equal(jBun.clampedRamMB, 1024);

        // Mutations: apply, restore, ultra-lite, profiler install/remove, logs, shutdown
        const rApply = await fetch(`${base}/api/apply`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: 'D:\\MockST', selectedIds: ['config_cache_backups'] }),
        });
        assert.equal((await rApply.json()).updatedScan?.healthScore, 95);

        const rRest = await fetch(`${base}/api/restore`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: 'D:\\MockST', backupId: 'bk-1' }),
        });
        assert.equal((await rRest.json()).restoredCount, 2);

        const rUl = await fetch(`${base}/api/ultra-lite`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: 'D:\\MockST', enabled: true }),
        });
        assert.equal((await rUl.json()).enabled, true);

        const rProfAdd = await fetch(`${base}/api/profiler/install`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: 'D:\\MockST' }),
        });
        assert.equal((await rProfAdd.json()).ok, true);

        const rProfRem = await fetch(`${base}/api/profiler/remove`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: 'D:\\MockST' }),
        });
        assert.equal((await rProfRem.json()).ok, true);

        const rLogs = await fetch(`${base}/api/logs`);
        const jLogs = await rLogs.json();
        assert.equal(jLogs.ok, true);
        assert.equal(jLogs.content, '');

        const rShut = await fetch(`${base}/api/shutdown`, { method: 'POST', body: '{}' });
        assert.equal((await rShut.json()).ok, true);
        assert.equal(shutdownCalled, 1);
        assert.equal(recordedApplies.length, 3);
    } finally {
        await new Promise(resolve => server.close(resolve));
    }

    const logsAfter = fs.existsSync(logsDir) ? fs.readdirSync(logsDir) : [];
    assert.deepEqual(logsAfter, logsBefore, 'Mocked controller tests must not write new files to logs/');
});

// ---------------------------------------------------------------------------
// Property 62 (Wave 2 #10): Pure dashboard-model.mjs behavioral invariants
// ---------------------------------------------------------------------------
test('P62 [Wave 2 #10]: Pure dashboard-model helpers enforce platform, score, badge, RAM, and compatibility invariants', () => {
    // Platform UI across Windows / macOS / Linux / Android
    assert.equal(getPlatformUi({ isAndroid: true }).nodeLauncher, 'bash start-fast.sh');
    assert.equal(getPlatformUi({ platform: 'darwin' }).nodeLauncher, 'Start-Fast-Node.command');
    assert.equal(getPlatformUi({ platform: 'linux' }).bunLauncher, 'start-bun.sh');
    assert.equal(getPlatformUi({ platform: 'win32' }).nodeLauncher, 'Start-Fast-Node.bat');

    // Status badges & disabled defaults
    for (const st of ['already_applied', 'not_applicable', 'incompatible', 'info']) {
        assert.equal(isCheckDisabled({ status: st }), true);
        assert.equal(isCheckDefaultChecked({ status: st, defaultSelected: true }), false);
    }
    assert.equal(isCheckDisabled({ status: 'needs_patch' }), false);
    assert.equal(isCheckDefaultChecked({ status: 'needs_patch', defaultSelected: true }), true);
    assert.ok(statusBadge('needs_patch').includes('Cần tối ưu'));
    assert.ok(statusBadge('info').includes('Khuyến nghị'));

    // RAM clamp boundaries & Android vs Desktop sub-cache caps
    const rec = { serverMaxRamMinMB: 512, serverMaxRamSafeMB: 6144, v8MaxOldSpaceMB: 4096 };
    assert.equal(clampServerRamInput(100, rec).warnKind, 'min');
    assert.equal(clampServerRamInput(100, rec).valueMB, 512);
    assert.equal(clampServerRamInput(99999, rec).warnKind, 'max');
    assert.equal(clampServerRamInput(99999, rec).valueMB, 6144);
    assert.equal(clampServerRamInput(4096, rec).warnKind, null);

    const subDesk = formatServerRamSub(4096, rec, 6144, false);
    const subAndr = formatServerRamSub(1024, rec, 2048, true);
    assert.ok(subDesk.includes('Chat 1.024 MB') || subDesk.includes('Chat 1,024 MB'));
    assert.ok(subAndr.includes('Chat 123 MB'));

    // Score thresholds & offset monotonicity
    const low = getScorePresentation(20);
    const mid = getScorePresentation(65);
    const high = getScorePresentation(100);
    assert.equal(low.color, '#ef4444');
    assert.equal(mid.color, '#f59e0b');
    assert.equal(high.color, '#10b981');
    assert.equal(high.offset, 0);
    assert.ok(low.offset > mid.offset && mid.offset > high.offset);

    // Compatibility presentation & launcher hint
    const edgeWarn = getBrowserCompatPresentation(
        { status: 'warning', gpuMode: 'discrete', findings: [{ code: 'SKIA_GRAPHITE_NVIDIA_ADVISORY' }] },
        { browserName: 'Microsoft Edge' },
    );
    assert.equal(edgeWarn.pillClass, 'pill-amber');
    assert.equal(edgeWarn.gpuRoleLabel, '🟢 GPU Rời');
    assert.equal(edgeWarn.suggestSkia, true);
    assert.equal(edgeWarn.suggestSmooth, true);

    assert.ok(buildLaunchHint(getPlatformUi({ isAndroid: true })).includes('bash start-fast.sh'));
    assert.ok(buildLaunchHint(getPlatformUi({ platform: 'darwin' })).includes('Start-Fast-Node.command'));
    assert.ok(buildLaunchHint(getPlatformUi({ platform: 'win32' })).includes('Start-Fast-Node.bat'));

    // Group partitioning & character guess
    const groups = groupScanChecks([
        { id: 'd1', category: 'data' },
        { id: 'c1', category: 'config' },
        { id: 'c2', category: 'core' },
        { id: 'o1', category: 'optional' },
    ]);
    assert.deepEqual(groups.map(g => g.items.length), [1, 2, 1]);
    assert.equal(
        guessCharacterDirFromPath('C:\\Downloads\\Luân Hồi Lạc Viên zod - 2026-12-10.jsonl', [{ dirName: 'Luân Hồi Lạc Viên zod' }]),
        'Luân Hồi Lạc Viên zod',
    );
    assert.equal(guessCharacterDirFromPath('', [{ dirName: 'Foo' }]), '');

    // Random property check on clampServerRamInput
    const rng = createRng(991122);
    for (let i = 0; i < 100; i++) {
        const minSafe = randInt(rng, 256, 1024);
        const maxSafe = randInt(rng, 2048, 16384);
        const val = randInt(rng, -500, 32768);
        const out = clampServerRamInput(val, { serverMaxRamMinMB: minSafe, serverMaxRamSafeMB: maxSafe });
        assert.ok(out.valueMB >= minSafe && out.valueMB <= maxSafe);
    }
});

// ---------------------------------------------------------------------------
// Property 142 (v11.4.5): Deep RouteRegistrar Duplicate Guard & Validation Contract
// ---------------------------------------------------------------------------
test('P142 [v11.4.5 Deep RouteRegistrar]: rejects duplicate registrations fail-fast, validates JSON fields cleanly & matches controller routes', async () => {
    const { EventEmitter } = await import('node:events');
    const { createRouteRegistrar } = await import('../modules/http-route-registrar.mjs');
    const { createOptimizerController, createNoopLogger } = await import('../modules/optimizer-controller.mjs');

    const reg = createRouteRegistrar();
    reg.get('/ping', (_req, res) => res.end('ok'));
    assert.throws(() => reg.get('/ping', () => {}), /Duplicate route key: GET \/ping/);

    reg.postJson(
        '/api/check',
        { required: ['stPath'], requiredArrays: ['selectedIds'], missingError: 'Missing args', extraErrorPayload: { characters: [] } },
        ({ res, body }) => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, stPath: body.stPath, count: body.selectedIds.length }));
        },
    );
    assert.throws(() => reg.post('/api/check', () => {}), /Duplicate route key: POST \/api\/check/);

    const invoke = async (routeKey, rawJson) => {
        const req = new EventEmitter();
        const out = { status: 0, headers: {}, body: '' };
        const res = {
            writeHead(code, hdrs) { out.status = code; out.headers = hdrs; },
            end(buf) { out.body = Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf || ''); },
        };
        const p = reg.routes.get(routeKey)(req, res, new URL('http://127.0.0.1' + routeKey.split(' ')[1]));
        req.emit('data', Buffer.from(rawJson, 'utf8'));
        req.emit('end');
        await p;
        return { status: out.status, json: JSON.parse(out.body) };
    };

    const badMissing = await invoke('POST /api/check', JSON.stringify({ selectedIds: [] }));
    assert.equal(badMissing.status, 400);
    assert.equal(badMissing.json.error, 'Missing args');
    assert.deepEqual(badMissing.json.characters, []);

    const badArr = await invoke('POST /api/check', JSON.stringify({ stPath: 'D:\\ST', selectedIds: 'nope' }));
    assert.equal(badArr.status, 400);
    assert.equal(badArr.json.error, 'Missing args');

    const good = await invoke('POST /api/check', JSON.stringify({ stPath: 'D:\\ST', selectedIds: ['a', 'b'] }));
    assert.equal(good.status, 200);
    assert.deepEqual(good.json, { ok: true, stPath: 'D:\\ST', count: 2 });

    const ctrl = createOptimizerController({ logger: createNoopLogger(), svc: {} });
    assert.ok(ctrl.routes instanceof Map && ctrl.routes.size >= 39);
});

test('D1a: backend mutation mutex returns 409 OP_IN_PROGRESS and ST port guard returns 409 ST_RUNNING unless forceWhenRunning', async () => {
    let releaseApply;
    const applyGate = new Promise((resolve) => { releaseApply = resolve; });
    let portBusy = false;
    const mockSys = {
        platform: 'win32',
        isAndroid: false,
        cpu: { model: 'Test CPU', threads: 8 },
        ram: { totalGB: 16, freeGB: 8 },
        gpus: [],
        disks: [],
        node: { version: process.version, hasNativeCrc32: true, hasNativeZstd: true },
        bun: { installed: false },
    };
    const server = createOptimizerServer({
        appRootDir: ROOT_DIR,
        publicDir: path.join(ROOT_DIR, 'public'),
        logger: createNoopLogger(),
        getSystemInfo: async () => mockSys,
        scanSillyTavern: async (p) => ({ ok: true, stPath: p, recommendations: { serverMaxRamMinMB: 1024, serverMaxRamSafeMB: 6144, v8MaxOldSpaceMB: 4096, uvThreadpoolSize: 8 } }),
        listBackups: () => [],
        listPermanentBackups: () => [],
        applyOptimizations: async () => {
            if (!portBusy) await applyGate;
            return { ok: true, summary: { applied: 1, skipped: 0, failed: 0 }, results: [] };
        },
        restoreBackup: () => ({ ok: true, restoredCount: 1 }),
        toggleUltraLiteMode: async () => ({ ok: true, enabled: true, message: 'ON' }),
        cleanChatJsonl: async () => ({ ok: true, beforeMB: 10, afterMB: 5, savedPct: 50 }),
        isTcpPortBusy: async () => portBusy,
        existsSync: () => true,
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
        const pApply = fetch(`${base}/api/apply`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: 'D:\\MockST', selectedIds: ['config_cache_backups'] }),
        });
        await new Promise((r) => setTimeout(r, 25));
        const rConflict = await fetch(`${base}/api/restore`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: 'D:\\MockST', backupId: 'bk-1' }),
        });
        const jConflict = await rConflict.json();
        assert.equal(rConflict.status, 409);
        assert.equal(jConflict.code, 'OP_IN_PROGRESS');

        releaseApply();
        const rFirst = await pApply;
        assert.equal(rFirst.status, 200);

        const rAfter = await fetch(`${base}/api/restore`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: 'D:\\MockST', backupId: 'bk-1' }),
        });
        assert.equal(rAfter.status, 200);

        portBusy = true;
        const guardedCalls = [
            ['/api/apply', { stPath: 'D:\\MockST', selectedIds: ['config_cache_backups'] }],
            ['/api/restore', { stPath: 'D:\\MockST', backupId: 'bk-1' }],
            ['/api/ultra-lite', { stPath: 'D:\\MockST', enabled: true }],
            ['/api/save-server-ram', { stPath: 'D:\\MockST', v8MaxOldSpaceMB: 2048 }],
            ['/api/chat-clean/run', { filePath: 'D:\\MockST\\chat.jsonl' }],
        ];
        for (const [route, payload] of guardedCalls) {
            const rBusy = await fetch(`${base}${route}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            const jBusy = await rBusy.json();
            assert.equal(rBusy.status, 409, `${route} must return 409 when ST port is busy`);
            assert.equal(jBusy.code, 'ST_RUNNING');
        }

        const rForce = await fetch(`${base}/api/apply`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: 'D:\\MockST', selectedIds: ['config_cache_backups'], forceWhenRunning: true }),
        });
        assert.equal(rForce.status, 200);
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

test('D2a: api() returns structured Vietnamese errors for network failure, non-JSON, 409, and 200 responses', async () => {
    const { api } = await import('../public/js/api-client.mjs');
    const prevFetch = globalThis.fetch;
    try {
        globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
        const netErr = await api('/api/system');
        assert.equal(netErr.ok, false);
        assert.equal(netErr.status, 0);
        assert.equal(netErr.networkError, true);
        assert.ok(netErr.error.includes('Không thể kết nối'));

        globalThis.fetch = async () => ({ ok: false, status: 502, text: async () => '<html>Bad Gateway</html>' });
        const parseErr = await api('/api/system');
        assert.equal(parseErr.ok, false);
        assert.equal(parseErr.status, 502);
        assert.equal(parseErr.parseError, true);
        assert.ok(parseErr.error.includes('JSON'));

        globalThis.fetch = async () => ({
            ok: false,
            status: 409,
            text: async () => JSON.stringify({ ok: false, code: 'ST_RUNNING', error: 'ST đang chạy' }),
        });
        const conflict = await api('/api/apply', { method: 'POST', body: '{}' });
        assert.equal(conflict.ok, false);
        assert.equal(conflict.status, 409);
        assert.equal(conflict.code, 'ST_RUNNING');
        assert.equal(conflict.error, 'ST đang chạy');

        globalThis.fetch = async () => ({
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ ok: true, value: 42 }),
        });
        const okRes = await api('/api/system');
        assert.equal(okRes.ok, true);
        assert.equal(okRes.status, 200);
        assert.equal(okRes.value, 42);
    } finally {
        globalThis.fetch = prevFetch;
    }
});

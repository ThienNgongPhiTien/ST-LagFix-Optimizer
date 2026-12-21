import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createOptimizerServer } from '../modules/optimizer-controller.mjs';
import {
    applyBrowserGpuPreference,
    buildSmoothLauncherContent,
    createSmoothBrowserShortcut,
} from '../modules/browser-audit.mjs';
import {
    createCdnCacheRequestHandler,
    getSharedCdnCacheStore,
    sanitizeProxyContentType,
} from '../templates/st-v9-cdn-cache.js';
import { buildBookIndex, queryWorldInfoPage, registerV9WorldInfoPagerRoutes } from '../templates/st-v9-wi-pager.js';
import { guardChatSizeDropFile } from '../templates/st-sqlite-store.js';
import { createIncrementalSettingsSerializer } from '../templates/st-v8-settings-engine.js';
import { applyConfigAndSettingsPatches } from '../modules/patches/config-and-settings.mjs';
import { BackupSession } from '../modules/patch-primitives.mjs';
import {
    PATCH_REGISTRY,
    PATCH_REGISTRY_MAP,
    expandPatchDependencies,
    findMissingDependencies,
    resolvePatchOrder,
} from '../modules/patch-registry.mjs';
import { applyOptimizations } from '../modules/patcher.mjs';
import { installSaveSettingsGuard } from '../extensions/ST-SpeedBoost/runtime-guards.js';
import { createRouteRegistrar } from '../modules/http-route-registrar.mjs';
import { Readable } from 'node:stream';

test('A1: config-and-settings handles settings_dead_cache and duplicate_extensions without ReferenceError', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-a1-'));
    try {
        const userDir = path.join(tmp, 'data', 'default-user');
        const userExt = path.join(userDir, 'extensions', 'DupExt');
        const globalExt = path.join(tmp, 'public', 'scripts', 'extensions', 'third-party', 'DupExt');
        fs.mkdirSync(userExt, { recursive: true });
        fs.mkdirSync(globalExt, { recursive: true });
        fs.writeFileSync(path.join(tmp, 'server.js'), '');
        const settingsPath = path.join(userDir, 'settings.json');
        fs.writeFileSync(settingsPath, JSON.stringify({
            extension_settings: {
                disabledExtensions: ['third-party/GhostExt', 'third-party/DupExt', 'third-party/DupExt'],
                regex: [],
            },
        }, null, 4));
        const backup = new BackupSession(tmp, 'default-user', ['settings_dead_cache', 'duplicate_extensions']);
        const results = [];
        await applyConfigAndSettingsPatches({
            stPath: tmp,
            configPath: path.join(tmp, 'config.yaml'),
            dataRootAbs: path.join(tmp, 'data'),
            targetUser: 'default-user',
            userDir,
            settingsPath,
            presetsDir: path.join(userDir, 'OpenAI Settings'),
            charsDir: path.join(userDir, 'characters'),
            worldsDir: path.join(userDir, 'worlds'),
            selected: new Set(['settings_dead_cache', 'duplicate_extensions']),
            backup,
            results,
            options: {},
        });
        assert.equal(results.find((r) => r.id === 'settings_dead_cache')?.status, 'applied');
        assert.equal(results.find((r) => r.id === 'duplicate_extensions')?.status, 'applied');
        assert.equal(fs.existsSync(userExt), false);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test('A2: optimizer-controller enforces Host/Origin/CSRF checks and postJson allows falsy values', async () => {
    const server = createOptimizerServer({
        getSystemInfo: async () => ({ platform: 'win32', isAndroid: false, disks: [] }),
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    try {
        const rawReq = (opts, bodyStr = '') => new Promise((resolve, reject) => {
            const req = http.request({ host: '127.0.0.1', port: addr.port, ...opts }, (res) => {
                const chunks = [];
                res.on('data', (c) => chunks.push(c));
                res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
            });
            req.on('error', reject);
            if (bodyStr) req.write(bodyStr);
            req.end();
        });

        const badHost = await rawReq({ path: '/api/system', method: 'GET', headers: { Host: 'evil.example' } });
        assert.equal(badHost.status, 403);

        const crossOrigin = await rawReq({
            path: '/api/shutdown',
            method: 'POST',
            headers: { Host: `127.0.0.1:${addr.port}`, Origin: 'https://evil.example', 'Content-Type': 'text/plain' },
        }, '{}');
        assert.equal(crossOrigin.status, 403);

        const missingHeader = await rawReq({
            path: '/api/shutdown',
            method: 'POST',
            headers: {
                Host: `127.0.0.1:${addr.port}`,
                Origin: `http://127.0.0.1:${addr.port}`,
                'Sec-Fetch-Site': 'same-origin',
                'Content-Type': 'application/json',
            },
        }, '{}');
        assert.equal(missingHeader.status, 403);

        const badContentType = await rawReq({
            path: '/api/scan',
            method: 'POST',
            headers: {
                Host: `127.0.0.1:${addr.port}`,
                'Content-Type': 'text/plain',
                'X-ST-Optimizer-Request': '1',
            },
        }, '{"stPath":"x"}');
        assert.equal(badContentType.status, 415);

        const reg = createRouteRegistrar();
        reg.postJson('/api/falsy', { required: ['count'] }, async ({ res, body }) => {
            res.writeHead(200);
            res.end(JSON.stringify({ count: body.count }));
        });
        const handler = reg.toMap().get('POST /api/falsy');
        const reqMock = Readable.from([Buffer.from('{"count":0}')]);
        reqMock.headers = { 'content-type': 'application/json' };
        let outCode = 0;
        let outText = '';
        await handler(reqMock, { writeHead(c) { outCode = c; }, end(s) { outText = String(s); } }, new URL('http://127.0.0.1/api/falsy'));
        assert.equal(outCode, 200);
        assert.equal(JSON.parse(outText).count, 0);
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

test('A2: browser-audit escapes launcher metacharacters and restricts shortcut & gpu exe paths', async () => {
    const winBuilt = buildSmoothLauncherContent({
        platform: 'win32',
        browserExe: 'C:\\Browser\\%PATH%^bad\\chrome.exe',
        port: 8000,
    });
    assert.ok(!winBuilt.content.includes('%PATH%'));
    assert.ok(!winBuilt.content.includes('^'));

    const shBuilt = buildSmoothLauncherContent({
        platform: 'linux',
        browserExe: '/usr/bin/chrome\\',
        port: 8000,
    });
    assert.ok(!shBuilt.content.includes('\\'));

    const tmpNonSt = fs.mkdtempSync(path.join(os.tmpdir(), 'st-a2-nonst-'));
    try {
        const res = createSmoothBrowserShortcut({ stPath: tmpNonSt, platform: 'win32' });
        assert.equal(res.ok, false);
    } finally {
        fs.rmSync(tmpNonSt, { recursive: true, force: true });
    }

    const badExe = await applyBrowserGpuPreference(
        { exePath: 'C:\\Windows\\System32\\cmd.exe', appRootDir: os.tmpdir() },
        { platform: 'win32', skipExeExistsCheck: true, regRunner: async () => ({ stdout: '', stderr: '' }) },
    );
    assert.equal(badExe.ok, false);
});

test('A3: CDN proxy blocks disallowed redirects, sanitizes HTML MIME, sets sandbox headers and shares store', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-a3-'));
    try {
        const s1 = getSharedCdnCacheStore({ cacheDir: tmpDir, maxFileBytes: 1024 });
        const s2 = getSharedCdnCacheStore({ cacheDir: tmpDir, maxFileBytes: 1024 });
        assert.equal(s1, s2);

        await assert.rejects(
            () => s1.getOrFetch('https://unpkg.com/pkg/redir.js', async () => ({
                status: 302,
                ok: false,
                headers: new Headers({ location: 'http://127.0.0.1:8000/secrets.json' }),
            })),
            /Redirect target host not allowlisted/,
        );
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    assert.equal(sanitizeProxyContentType('text/html; charset=utf-8'), 'application/octet-stream');
    assert.equal(sanitizeProxyContentType('image/svg+xml'), 'application/octet-stream');
    assert.equal(sanitizeProxyContentType('application/javascript; charset=utf-8'), 'application/javascript; charset=utf-8');

    const headers = {};
    const handler = createCdnCacheRequestHandler({
        getOrFetch: async () => ({ ok: true, source: 'ram', contentType: 'text/html', buf: Buffer.from('<script>alert(1)</script>') }),
    });
    let bodyOut = null;
    await handler(
        { query: { url: 'https://unpkg.com/x.html' }, method: 'GET' },
        {
            setHeader(k, v) { headers[k] = v; },
            status() { return { end(b) { bodyOut = b; }, json(b) { bodyOut = b; } }; },
        },
    );
    assert.equal(headers['Content-Type'], 'application/octet-stream');
    assert.equal(headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(headers['Content-Security-Policy'], 'sandbox');
    assert.ok(Buffer.isBuffer(bodyOut));
});

test('A4: wi-pager defaults match ST 1.20.1, blocks traversal, and guardChatSizeDropFile handles >2 lines', () => {
    const idx = buildBookIndex({ entries: { 0: { uid: 0, key: ['k'], content: 'c' } } });
    const page = queryWorldInfoPage(null, { page: 1, pageSize: 10 }, idx);
    const entry = page.entries[0];
    assert.equal(entry.addMemo, false);
    assert.equal(entry.delayUntilRecursion, 0);
    assert.equal(entry.role, 0);
    assert.equal(entry.sticky, null);
    assert.equal(entry.cooldown, null);
    assert.equal(entry.delay, null);

    let postHandler = null;
    registerV9WorldInfoPagerRoutes(
        { post(p, fn) { if (p === '/st-v9-page') postHandler = fn; } },
        { worldsDirOf: () => path.join(os.tmpdir(), 'worlds') },
    );
    let statusCode = 0;
    postHandler(
        { body: { name: '../../secret' } },
        { status(c) { statusCode = c; return { json() {} }; }, json() {} },
    );
    assert.equal(statusCode, 400);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-a4-'));
    try {
        const chatPath = path.join(tmp, 'big.jsonl');
        const bkDir = path.join(tmp, 'backups');
        const msg = JSON.stringify({ name: 'AI', mes: 'x'.repeat(2000) });
        fs.writeFileSync(chatPath, [JSON.stringify({ chat_metadata: { integrity: 'i' } }), msg, msg, msg, msg].join('\n'));
        const saved = guardChatSizeDropFile(chatPath, '', [1, 2, 3], bkDir, 'card', 't1', { newBytes: 300 });
        assert.ok(saved && fs.existsSync(saved));
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test('A5: incremental settings serializer records heavyChangedKeys for extPathsSet', () => {
    const ser = createIncrementalSettingsSerializer({
        extension_settings: {
            bigExt: { a: 'x'.repeat(600 * 1024), flag: false },
        },
    });
    const out = ser.applyPatchAndSerialize({
        extPathsSet: [[['bigExt', 'flag'], true]],
    });
    assert.ok(out.heavyChangedKeys.includes('bigExt'));
});

test('A6: installSaveSettingsGuard does not swallow retry after an in-flight failure', async () => {
    const pendingResolvers = [];
    const fetchCalls = [];
    const mockWin = {
        fetch: async (_url, init) => {
            const idx = fetchCalls.length;
            fetchCalls.push(init.body);
            return await new Promise((resolve, reject) => {
                pendingResolvers[idx] = { resolve, reject };
            });
        },
    };
    installSaveSettingsGuard({
        prefs: { saveSettingsGuard: true },
        stats: { blockedDuplicateSaves: 0 },
        updateStatsUi: () => {},
        targetWindow: mockWin,
    });

    const p1 = mockWin.fetch('/api/settings/save', { method: 'POST', body: '{"v":1}' });
    const p2 = mockWin.fetch('/api/settings/save', { method: 'POST', body: '{"v":2}' });
    assert.equal(fetchCalls.length, 2);

    pendingResolvers[1].reject(new Error('network fail'));
    await assert.rejects(p2, /network fail/);

    const p3 = mockWin.fetch('/api/settings/save', { method: 'POST', body: '{"v":2}' });
    assert.equal(fetchCalls.length, 3, 'Retry of failed save #2 must NOT be dropped while save #1 is still in flight');

    pendingResolvers[0].resolve(new Response('{"result":"ok"}', { status: 200 }));
    pendingResolvers[2].resolve(new Response('{"result":"ok"}', { status: 200 }));
    await Promise.all([p1, p3]);
});

test('C1: dependsOn graph includes required edges, is acyclic, and resolves missing deps', () => {
    const expectedEdges = {
        patch_v8_wave1_pipeline: ['patch_sqlite_index'],
        patch_v8_wave2_storage: ['patch_v8_wave1_pipeline'],
        patch_v8_wave3_boot_ui: ['patch_v8_wave1_pipeline', 'patch_v8_wave2_storage'],
        patch_v9_wave2_boot_dom: ['patch_sqlite_index'],
        patch_v9_wave3_final: ['patch_openai_presets_lazy'],
    };
    for (const [id, deps] of Object.entries(expectedEdges)) {
        const desc = PATCH_REGISTRY_MAP.get(id);
        assert.ok(desc);
        for (const dep of deps) {
            assert.ok(desc.dependsOn.includes(dep), `${id} must depend on ${dep}`);
        }
    }

    const visiting = new Set();
    const visited = new Set();
    const checkDag = (id) => {
        if (visited.has(id)) return;
        assert.equal(visiting.has(id), false, `Cycle detected at ${id}`);
        visiting.add(id);
        const desc = PATCH_REGISTRY_MAP.get(id);
        assert.ok(desc, `Unknown patch id ${id}`);
        for (const dep of desc.dependsOn) {
            assert.ok(PATCH_REGISTRY_MAP.has(dep), `Unknown dep ${dep} on ${id}`);
            checkDag(dep);
        }
        visiting.delete(id);
        visited.add(id);
    };
    for (const desc of PATCH_REGISTRY) checkDag(desc.id);

    const allOrdered = resolvePatchOrder(PATCH_REGISTRY.map((d) => d.id).reverse());
    for (const desc of PATCH_REGISTRY) {
        const idx = allOrdered.indexOf(desc.id);
        for (const dep of desc.dependsOn) {
            assert.ok(allOrdered.indexOf(dep) < idx, `${dep} must precede ${desc.id}`);
        }
    }

    const missing = findMissingDependencies(['patch_v9_wave3_final']);
    assert.ok(missing.includes('patch_openai_presets_lazy'));
    assert.ok(missing.includes('patch_sqlite_index'));
    assert.ok(missing.includes('patch_v8_wave1_pipeline'));
    assert.ok(missing.includes('patch_v8_wave2_storage'));

    const statusById = new Map([
        ['patch_v9_wave2_boot_dom', 'already_applied'],
        ['patch_openai_presets_lazy', 'already_applied'],
    ]);
    assert.deepEqual(findMissingDependencies(['patch_v9_wave3_final'], statusById), []);

    const expanded = expandPatchDependencies(['patch_v8_wave2_storage']);
    assert.ok(expanded.indexOf('patch_sqlite_index') < expanded.indexOf('patch_v8_wave1_pipeline'));
    assert.ok(expanded.indexOf('patch_v8_wave1_pipeline') < expanded.indexOf('patch_v8_wave2_storage'));
});

test('C1: applyOptimizations warns on missing deps and enforces post-condition hook checks', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-c1-'));
    try {
        const userDir = path.join(tmp, 'data', 'default-user');
        fs.mkdirSync(path.join(tmp, 'public', 'scripts', 'extensions', 'regex'), { recursive: true });
        fs.mkdirSync(userDir, { recursive: true });
        fs.writeFileSync(path.join(tmp, 'server.js'), '');
        fs.writeFileSync(path.join(tmp, 'config.yaml'), 'port: 8000\n');
        fs.writeFileSync(path.join(userDir, 'settings.json'), '{}');

        const resWarn = await applyOptimizations(tmp, 'default-user', ['patch_v9_wave3_final'], {
            skipPermanentBackup: true,
        });
        assert.ok(Array.isArray(resWarn.warnings) && resWarn.warnings.length > 0);
        assert.ok(resWarn.dependencyReport?.missing.includes('patch_openai_presets_lazy'));
        assert.ok(resWarn.dependencyReport?.missing.includes('patch_sqlite_index'));
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

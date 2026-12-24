// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { BackupSession, syntaxCheckJs } from '../modules/patch-primitives.mjs';
import { isCoreHookApplied } from '../modules/core-patch-specs.mjs';
import { isLikelyStLagFixModified } from '../modules/vanilla-baseline.mjs';
import { CORE_CLEAN_REINSTALL_IDS, PATCH_INSPECTOR_STATUS_KEY, getPatchDescriptor } from '../modules/patch-registry.mjs';
import { inspectCorePatches } from '../modules/core-patch-inspector.mjs';
import { synthesizeScanChecklist } from '../modules/scan-checklist.mjs';
import { applyOptimizations } from '../modules/patcher.mjs';
import { patchServerStartupLazyRouters } from '../modules/patches/server-startup-patch.mjs';

const COLD_ROUTERS = [
    ['tokenizers', 'tokenizersRouter', '/api/tokenizers'],
    ['novelai', 'novelAiRouter', '/api/novelai'],
    ['stable-diffusion', 'stableDiffusionRouter', '/api/sd'],
    ['horde', 'hordeRouter', '/api/horde'],
    ['vectors', 'vectorsRouter', '/api/vector'],
    ['translate', 'translateRouter', '/api/translate'],
    ['classify', 'classifyRouter', '/api/extra/classify'],
    ['caption', 'captionRouter', '/api/extra/caption'],
    ['search', 'searchRouter', '/api/search'],
    ['speech', 'speechRouter', '/api/speech'],
    ['azure', 'azureRouter', '/api/azure'],
    ['minimax', 'minimaxRouter', '/api/minimax'],
    ['volcengine', 'volcengineRouter', '/api/volcengine'],
];

const CORE_ROUTERS = [
    ['./users.js', 'userDataRouter', '/'],
    ['./endpoints/characters.js', 'charactersRouter', '/api/characters'],
    ['./endpoints/chats.js', 'chatsRouter', '/api/chats'],
    ['./endpoints/worldinfo.js', 'worldInfoRouter', '/api/worldinfo'],
    ['./endpoints/settings.js', 'settingsRouter', '/api/settings'],
    ['./endpoints/openai.js', 'openAiRouter', '/api/openai'],
    ['./endpoints/presets.js', 'presetsRouter', '/api/presets'],
];

function buildServerStartupFixture({ excludeCold = [], crlf = false, extraRef = '' } = {}) {
    const excludeSet = new Set(excludeCold);
    const activeCold = COLD_ROUTERS.filter(([name]) => !excludeSet.has(name));
    const lines = [
        "import http from 'node:http';",
        '',
        '// Express routers',
        ...CORE_ROUTERS.map(([spec, alias]) => `import { router as ${alias} } from '${spec}';`),
        ...activeCold.map(([name, alias]) => `import { router as ${alias} } from './endpoints/${name}.js';`),
        '',
        '/**',
        ' * @param {import("express").Express} app',
        ' */',
        'export function setupPrivateEndpoints(app) {',
        ...CORE_ROUTERS.map(([, alias, route]) => `    app.use('${route}', ${alias});`),
        ...activeCold.map(([, alias, route]) => `    app.use('${route}', ${alias});`),
        '}',
        ...(extraRef ? ['', extraRef] : []),
        '',
        'export class ServerStartup {}',
        '',
    ];
    return lines.join(crlf ? '\r\n' : '\n');
}

function makeTempSandbox(files = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v14-lazy-'));
    for (const [rel, content] of Object.entries(files)) {
        const abs = path.join(dir, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, content, 'utf8');
    }
    return {
        dir,
        read: (rel) => fs.readFileSync(path.join(dir, rel), 'utf8'),
        cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
    };
}

function makeMinimalChecklistFacts(core) {
    return {
        sysInfo: {
            platform: 'win32',
            isAndroid: false,
            node: { version: 'v26.15.1', major: 26, minor: 15, patch: 1, supported: true, needsSecurityUpdate: false, code: 'ok', message: '', isNode26Plus: true, hasNode26JsonParseFix: true },
            bun: { installed: false },
        },
        isAndroid: false,
        isMac: false,
        platform: 'win32',
        config: {
            exists: true,
            port: 8000,
            dataRoot: './data',
            memoryCacheCapacity: '1gb',
            lazyLoadCharacters: true,
            useDiskCache: true,
            numberOfBackups: 15,
            maxTotalBackups: 100,
            thumbnailQuality: 85,
            listen: false,
            enableUserAccounts: false,
        },
        settingsStats: {
            exists: true,
            sizeMB: 0.5,
            ultraLiteEnabled: false,
            fastUiMode: true,
            reducedMotion: true,
            noShadows: true,
            blurStrength: 0,
            orphanTempFiles: [],
            bloatedDisabledScripts: [],
            bloatedDisabledMB: 0,
            ejsPresent: false,
            cotRedosCount: 0,
            cotPatchedCount: 0,
            renderDepth: null,
        },
        presetsStats: { totalFiles: 0, totalMB: 0, cotRedosPresets: [], cotPatchedPresets: 0, bloatedPresets: [], bloatedTotalMB: 0 },
        worldsStats: { totalFiles: 0, totalMB: 0, cotRedosWorlds: [], cotPatchedWorlds: 0, bloatedWorlds: [], bloatedTotalMB: 0, scriptBoundWorlds: 0 },
        cardStats: { cardCount: 0, totalPngMB: 0, totalCardUtf16MB: 0, cotRedosCards: [], cotPatchedCards: 0, duplicateCardScripts: [] },
        duplicateExtensions: [],
        charCacheStats: { count: 0, totalMB: 0 },
        backupsStats: { count: 0, totalMB: 0 },
        recommendations: {
            memoryCacheCapacity: '1gb',
            v8MaxOldSpaceMB: 4096,
            uvThreadpoolSize: 8,
            recommendedMobileMaxMessages: 30,
        },
        core,
        stVersion: '1.20.1',
    };
}

test('V14-1: converts all 13 cold routers in ST 1.20.1 fixture (LF & CRLF), preserves core routers, and is idempotent', async () => {
    for (const crlf of [false, true]) {
        const stock = buildServerStartupFixture({ crlf });
        const sb = makeTempSandbox({ 'src/server-startup.js': stock });
        try {
            assert.equal(isCoreHookApplied('patch_v14_lazy_routers', 'src/server-startup.js', stock), false);
            assert.equal(isLikelyStLagFixModified(stock), false);

            const backup = new BackupSession(sb.dir, 'default-user', ['patch_v14_lazy_routers']);
            const res1 = await patchServerStartupLazyRouters({ stPath: sb.dir, backup });
            assert.equal(res1.status, 'applied');
            assert.equal(res1.changed, true);

            const patched = sb.read('src/server-startup.js');
            if (crlf) {
                assert.equal(patched.includes('\r\n'), true, 'CRLF must be preserved');
                assert.equal(/(?<!\r)\n/.test(patched), false, 'No stray LF inside CRLF file');
            } else {
                assert.equal(patched.includes('\r\n'), false, 'LF must be preserved');
            }

            const chk = await syntaxCheckJs(path.join(sb.dir, 'src/server-startup.js'));
            assert.equal(chk.ok, true, `Syntax error: ${chk.ok ? '' : chk.error}`);

            for (const [name, alias, route] of COLD_ROUTERS) {
                assert.equal(patched.includes(`import { router as ${alias} }`), false, `Static import left for ${name}`);
                assert.equal(patched.includes(`app.use('${route}', _stLazyRouterV14('./endpoints/${name}.js'));`), true, `Missing lazy mount for ${name}`);
            }
            for (const [spec, alias, route] of CORE_ROUTERS) {
                assert.equal(patched.includes(`import { router as ${alias} } from '${spec}';`), true, `Core router ${alias} must stay eager`);
                assert.equal(patched.includes(`app.use('${route}', ${alias});`), true, `Core mount ${route} must stay eager`);
            }

            assert.equal(isCoreHookApplied('patch_v14_lazy_routers', 'src/server-startup.js', patched), true);
            assert.equal(isLikelyStLagFixModified(patched), true);

            const res2 = await patchServerStartupLazyRouters({ stPath: sb.dir, backup });
            assert.equal(res2.status, 'already_applied');
            assert.equal(res2.changed, false);
        } finally {
            sb.cleanup();
        }
    }
});

test('V14-1: ST 1.18/1.19 fixture missing volcengine & minimax converts only present cold routers', async () => {
    const stock = buildServerStartupFixture({ excludeCold: ['volcengine', 'minimax'] });
    const sb = makeTempSandbox({ 'src/server-startup.js': stock });
    try {
        const backup = new BackupSession(sb.dir, 'default-user', ['patch_v14_lazy_routers']);
        const res = await patchServerStartupLazyRouters({ stPath: sb.dir, backup });
        assert.equal(res.status, 'applied');
        assert.equal(res.changed, true);

        const patched = sb.read('src/server-startup.js');
        assert.equal(patched.includes('volcengine'), false);
        assert.equal(patched.includes('minimax'), false);
        for (const [name, , route] of COLD_ROUTERS) {
            if (name === 'volcengine' || name === 'minimax') continue;
            assert.equal(patched.includes(`app.use('${route}', _stLazyRouterV14('./endpoints/${name}.js'));`), true);
        }
        const chk = await syntaxCheckJs(path.join(sb.dir, 'src/server-startup.js'));
        assert.equal(chk.ok, true, chk.ok ? '' : chk.error);
    } finally {
        sb.cleanup();
    }
});

test('V14-1: skips converting a cold router if its alias is referenced elsewhere in server-startup.js', async () => {
    const stock = buildServerStartupFixture({
        extraRef: 'export function inspectVectors() { return vectorsRouter; }',
    });
    const sb = makeTempSandbox({ 'src/server-startup.js': stock });
    try {
        const backup = new BackupSession(sb.dir, 'default-user', ['patch_v14_lazy_routers']);
        const res = await patchServerStartupLazyRouters({ stPath: sb.dir, backup });
        assert.equal(res.status, 'applied');
        const patched = sb.read('src/server-startup.js');
        assert.equal(patched.includes("import { router as vectorsRouter } from './endpoints/vectors.js';"), true);
        assert.equal(patched.includes("app.use('/api/vector', vectorsRouter);"), true);
        assert.equal(patched.includes("app.use('/api/translate', _stLazyRouterV14('./endpoints/translate.js'));"), true);
        const chk = await syntaxCheckJs(path.join(sb.dir, 'src/server-startup.js'));
        assert.equal(chk.ok, true, chk.ok ? '' : chk.error);
    } finally {
        sb.cleanup();
    }
});

test('V14-1: generated _stLazyRouterV14 dedupes concurrent imports, preserves HTTP fields, caches router, and forwards errors', async () => {
    const stock = buildServerStartupFixture();
    const sb = makeTempSandbox({ 'src/server-startup.js': stock });
    try {
        const backup = new BackupSession(sb.dir, 'default-user', ['patch_v14_lazy_routers']);
        await patchServerStartupLazyRouters({ stPath: sb.dir, backup });
        const patched = sb.read('src/server-startup.js');

        const helperMatch = patched.match(/function _stLazyRouterV14\(specifier\)\s*\{[\s\S]*?\n\}/);
        assert.ok(helperMatch, 'Generated _stLazyRouterV14 helper must exist');

        const harnessPath = path.join(sb.dir, 'src/test-harness.mjs');
        const mockOkPath = path.join(sb.dir, 'src/endpoints/mock-ok.mjs');
        const mockMissingExportPath = path.join(sb.dir, 'src/endpoints/mock-bad-export.mjs');
        fs.mkdirSync(path.dirname(mockOkPath), { recursive: true });

        fs.writeFileSync(
            mockOkPath,
            [
                'globalThis.__testLazyImportCount = (globalThis.__testLazyImportCount || 0) + 1;',
                'await new Promise((r) => setTimeout(r, 30));',
                'export function router(req, res) {',
                '  res.statusCode = 200;',
                '  res.body = { method: req.method, url: req.url, payload: req.body };',
                '}',
                '',
            ].join('\n'),
            'utf8',
        );
        fs.writeFileSync(mockMissingExportPath, 'export const notRouter = 123;\n', 'utf8');
        fs.writeFileSync(
            harnessPath,
            `${helperMatch[0]}\nexport { _stLazyRouterV14 };\n`,
            'utf8',
        );

        const { _stLazyRouterV14 } = await import(pathToFileURL(harnessPath).href);
        /** @type {any} */ (globalThis).__testLazyImportCount = 0;

        const mw = _stLazyRouterV14('./endpoints/mock-ok.mjs');
        const dispatch = (middleware, req) => new Promise((resolve) => {
            const res = { statusCode: 0, body: null };
            let settled = false;
            const finish = (err) => {
                if (settled) return;
                settled = true;
                resolve({ res, err });
            };
            middleware(req, res, finish);
            const timer = setInterval(() => {
                if (res.statusCode !== 0 || settled) {
                    clearInterval(timer);
                    finish(null);
                }
            }, 5);
        });

        const concurrent = await Promise.all(
            Array.from({ length: 5 }, (_, i) => dispatch(mw, { method: 'POST', url: `/list/${i}`, body: { idx: i } })),
        );
        assert.equal(/** @type {any} */ (globalThis).__testLazyImportCount, 1, '5 concurrent requests must trigger exactly 1 import()');
        for (let i = 0; i < 5; i++) {
            assert.equal(concurrent[i].err, null);
            assert.equal(concurrent[i].res.statusCode, 200);
            assert.deepEqual(concurrent[i].res.body, { method: 'POST', url: `/list/${i}`, payload: { idx: i } });
        }

        const warm = await dispatch(mw, { method: 'GET', url: '/warm', body: null });
        assert.equal(/** @type {any} */ (globalThis).__testLazyImportCount, 1, 'Warm request must reuse cached router');
        assert.deepEqual(warm.res.body, { method: 'GET', url: '/warm', payload: null });

        const missingMw = _stLazyRouterV14('./endpoints/does-not-exist.mjs');
        const missingRes = await dispatch(missingMw, { method: 'GET', url: '/err' });
        assert.ok(missingRes.err instanceof Error, 'Rejected import must forward Error via next(err)');

        const retryPath = path.join(sb.dir, 'src/endpoints/mock-retry.mjs');
        const retryMw = _stLazyRouterV14('./endpoints/mock-retry.mjs');
        const firstFail = await dispatch(retryMw, { method: 'GET', url: '/retry-1' });
        assert.ok(firstFail.err instanceof Error, 'Transient rejected import must forward Error on 1st request');
        fs.writeFileSync(
            retryPath,
            [
                'export function router(req, res) {',
                '  res.statusCode = 200;',
                '  res.body = { recovered: true, url: req.url };',
                '}',
                '',
            ].join('\n'),
            'utf8',
        );
        const secondOk = await dispatch(retryMw, { method: 'GET', url: '/retry-2' });
        assert.equal(secondOk.err, null, '2nd request after transient import failure must recover');
        assert.equal(secondOk.res.statusCode, 200);
        assert.deepEqual(secondOk.res.body, { recovered: true, url: '/retry-2' });

        const badExportMw = _stLazyRouterV14('./endpoints/mock-bad-export.mjs');
        const badExportRes = await dispatch(badExportMw, { method: 'GET', url: '/bad' });
        assert.ok(badExportRes.err instanceof Error, 'Missing router export must forward Error via next(err)');
    } finally {
        delete /** @type {any} */ (globalThis).__testLazyImportCount;
        sb.cleanup();
    }
});

test('V14-1: patch_v14_lazy_routers is wired across registry, inspector, checklist, and applyOptimizations', async () => {
    const desc = getPatchDescriptor('patch_v14_lazy_routers');
    assert.ok(desc, 'PATCH_REGISTRY must include patch_v14_lazy_routers');
    assert.deepEqual(desc.targets, ['src/server-startup.js']);
    assert.deepEqual(desc.dependsOn, []);
    assert.equal(desc.safetyTier, 'safe');
    assert.equal(CORE_CLEAN_REINSTALL_IDS.includes('patch_v14_lazy_routers'), true);
    assert.ok(PATCH_INSPECTOR_STATUS_KEY.patch_v14_lazy_routers);

    const sb = makeTempSandbox({
        'server.js': 'console.log("mock");\n',
        'config.yaml': 'port: 8000\ndataRoot: ./data\n',
        'data/default-user/settings.json': '{}\n',
        'src/server-startup.js': buildServerStartupFixture(),
    });
    try {
        const pre = inspectCorePatches(sb.dir, false, 'win32');
        assert.equal(pre[PATCH_INSPECTOR_STATUS_KEY.patch_v14_lazy_routers], 'needs_patch');
        const preChecklist = synthesizeScanChecklist(makeMinimalChecklistFacts(pre));
        const preItem = preChecklist.checks.find((c) => c.id === 'patch_v14_lazy_routers');
        assert.ok(preItem, 'scan checklist must include patch_v14_lazy_routers');
        assert.equal(preItem.status, 'needs_patch');

        const applied = await applyOptimizations(sb.dir, 'default-user', ['patch_v14_lazy_routers'], { skipPermanentBackup: true });
        assert.equal(applied.ok, true);
        const outcome = applied.results?.find((r) => r.id === 'patch_v14_lazy_routers');
        assert.equal(outcome?.status, 'applied');

        const post = inspectCorePatches(sb.dir, false, 'win32');
        assert.equal(post[PATCH_INSPECTOR_STATUS_KEY.patch_v14_lazy_routers], 'already_applied');
        const postChecklist = synthesizeScanChecklist(makeMinimalChecklistFacts(post));
        assert.equal(postChecklist.checks.find((c) => c.id === 'patch_v14_lazy_routers')?.status, 'already_applied');
    } finally {
        sb.cleanup();
    }
});

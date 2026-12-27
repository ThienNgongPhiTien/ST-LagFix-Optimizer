// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { evaluateNodeRuntimePolicy, getSystemInfo } from '../modules/system-info.mjs';
import { createOptimizerController, createNoopLogger } from '../modules/optimizer-controller.mjs';
import { computeHealthScore, synthesizeScanChecklist } from '../modules/scan-checklist.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeMinimalFacts(node) {
    return {
        sysInfo: { platform: 'win32', isAndroid: false, node, bun: { installed: false } },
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
            privateAddressWhitelistMode: null,
            trustedProxies: [],
            maxUploadFileSizeMb: null,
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
        },
        presetsStats: { totalFiles: 1, totalMB: 0.1, cotRedosPresets: [], cotPatchedPresets: 0, bloatedPresets: [], bloatedTotalMB: 0 },
        worldsStats: { totalFiles: 0, totalMB: 0, cotRedosWorlds: [], cotPatchedWorlds: 0, bloatedWorlds: [], bloatedTotalMB: 0, scriptBoundWorlds: 0 },
        cardStats: { cardCount: 0, totalPngMB: 0, totalCardUtf16MB: 0, cotRedosCards: [], cotPatchedCards: 0, duplicateCardScripts: [] },
        duplicateExtensions: [],
        charCacheStats: { count: 0, totalMB: 0, sizeMB: 0 },
        backupsStats: { count: 0, totalMB: 0, sizeMB: 0 },
        recommendations: {
            memoryCacheCapacity: '1gb',
            cacheReason: '',
            v8MaxOldSpaceMB: 4096,
            serverMaxRamMinMB: 1024,
            serverMaxRamSafeMB: 6144,
            uvThreadpoolSize: 8,
            numberOfBackups: 15,
            maxTotalBackups: 100,
            ultraLiteRamMB: 1536,
            ultraLiteCache: '128mb',
            renderDepth: 3,
            diskAdvice: null,
            lowSpaceAdvice: null,
            nodeAdvice: '',
        },
        core: {
            extHookDetails: [],
            frontendRenderDetails: [],
            lazyOaiDetails: [],
            macros2Details: [],
            miscDetails: [],
            ramCacheDetails: [],
            sqliteDetails: [],
            v10PluginDetails: [],
            wave1Details: [],
            wave2Details: [],
            wave3Details: [],
            wave4Details: [],
            wave91Details: [],
            wave92Details: [],
            wave93Details: [],
        },
    };
}

function invokeController(ctrl, method, url, body) {
    const handler = ctrl.routes.get(`${method} ${url}`);
    assert.ok(handler, `Missing route ${method} ${url}`);
    return new Promise((resolve) => {
        let statusCode = 0;
        let payload = '';
        const res = {
            writeHead(code) {
                statusCode = code;
            },
            end(chunk) {
                if (chunk) payload += String(chunk);
                resolve({ status: statusCode, json: payload ? JSON.parse(payload) : null });
            },
        };
        const req = Object.assign(
            Readable.from(body !== undefined ? [Buffer.from(JSON.stringify(body))] : []),
            { method, url, headers: { 'content-type': 'application/json' } },
        );
        Promise.resolve(handler(req, res, new URL(`http://127.0.0.1${url}`))).catch((err) => {
            resolve({ status: 500, json: { error: err?.message } });
        });
    });
}

test('FM1: evaluateNodeRuntimePolicy enforces >= 26.0.0 and warns softly below 26.15.1', () => {
    const v22 = evaluateNodeRuntimePolicy('v22.13.0');
    assert.equal(v22.major, 22);
    assert.equal(v22.minor, 13);
    assert.equal(v22.patch, 0);
    assert.equal(v22.supported, false);
    assert.equal(v22.needsSecurityUpdate, false);
    assert.equal(v22.code, 'NODE_TOO_OLD');
    assert.match(v22.message, /26\.0\.0/);
    assert.match(v22.message, /v13\.1\.1/);

    const v24 = evaluateNodeRuntimePolicy('v24.10.0');
    assert.equal(v24.major, 24);
    assert.equal(v24.supported, false);
    assert.equal(v24.code, 'NODE_TOO_OLD');
    assert.match(v24.message, /v13\.1\.1/);

    const v2614 = evaluateNodeRuntimePolicy('v26.14.0');
    assert.equal(v2614.major, 26);
    assert.equal(v2614.minor, 14);
    assert.equal(v2614.patch, 0);
    assert.equal(v2614.supported, true);
    assert.equal(v2614.needsSecurityUpdate, true);
    assert.equal(v2614.code, 'NODE_SECURITY_HINT');
    assert.match(v2614.message, /26\.15\.1/);
    assert.match(v2614.message, /CVE-2026-143945/);

    const v26150 = evaluateNodeRuntimePolicy('26.15.0');
    assert.equal(v26150.supported, true);
    assert.equal(v26150.needsSecurityUpdate, true);
    assert.equal(v26150.code, 'NODE_SECURITY_HINT');

    const v26151 = evaluateNodeRuntimePolicy('v26.15.1');
    assert.equal(v26151.major, 26);
    assert.equal(v26151.minor, 15);
    assert.equal(v26151.patch, 1);
    assert.equal(v26151.supported, true);
    assert.equal(v26151.needsSecurityUpdate, false);
    assert.equal(v26151.code, 'ok');

    const v27 = evaluateNodeRuntimePolicy('v27.0.0');
    assert.equal(v27.supported, true);
    assert.equal(v27.needsSecurityUpdate, false);
    assert.equal(v27.code, 'ok');
});

test('FM1: getSystemInfo().node exposes isNode26Plus and hasNode26JsonParseFix', async () => {
    const sys = await getSystemInfo();
    const expected = evaluateNodeRuntimePolicy(process.version);
    assert.equal(sys.node.isNode26Plus, expected.supported);
    assert.equal(sys.node.hasNode26JsonParseFix, expected.supported && !expected.needsSecurityUpdate);
    assert.equal(sys.node.major, expected.major);
    assert.equal(sys.node.minor, expected.minor);
    assert.equal(sys.node.patch, expected.patch);
});

test('FM1: Node 26.14.0 adds non-blocking security hint without deducting healthScore', () => {
    const res14 = synthesizeScanChecklist(makeMinimalFacts({
        version: 'v26.14.0',
        major: 26,
        minor: 14,
        patch: 0,
        isNode26Plus: true,
        hasNode26JsonParseFix: false,
        hasNativeCrc32: true,
        hasNativeZstd: true,
    }));
    const hint = res14.checks.find((c) => c.id === 'info_node26_security_update');
    assert.ok(hint, 'Expected info_node26_security_update hint on Node 26.14.0');
    assert.equal(hint.category, 'optional');
    assert.equal(hint.severity, 'info');
    assert.equal(hint.status, 'info');
    assert.equal(hint.defaultSelected, false);
    assert.match(`${hint.title} ${hint.description}`, /CVE-2026-143945/);

    const res15 = synthesizeScanChecklist(makeMinimalFacts({
        version: 'v26.15.1',
        major: 26,
        minor: 15,
        patch: 1,
        isNode26Plus: true,
        hasNode26JsonParseFix: true,
        hasNativeCrc32: true,
        hasNativeZstd: true,
    }));
    assert.equal(res15.checks.find((c) => c.id === 'info_node26_security_update'), undefined);
    assert.equal(res14.healthScore, res15.healthScore);
    assert.equal(computeHealthScore(res14.checks, { hasNativeCrc32: true }), computeHealthScore(res15.checks, { hasNativeCrc32: true }));
});

test('FM1: optimizer-controller returns HTTP 426 NODE_TOO_OLD on scan/apply/clean-reinstall when major < 26', async () => {
    let called = 0;
    const oldCtrl = createOptimizerController({
        logger: createNoopLogger(),
        getSystemInfo: async () => ({
            platform: 'win32',
            isAndroid: false,
            node: { version: 'v24.10.0', major: 24, hasNativeCrc32: true, hasNativeZstd: true },
            ram: { totalGB: 16, freeGB: 8 },
            disks: [],
            gpus: [],
            cpu: { model: 'CPU', threads: 8 },
            bun: { installed: false },
        }),
        scanSillyTavern: async () => { called += 1; return { ok: true, stPath: 'D:\\MockST' }; },
        applyOptimizations: async () => { called += 1; return { ok: true }; },
        cleanReinstallOptimizations: async () => { called += 1; return { ok: true }; },
        isTcpPortBusy: async () => false,
        listBackups: () => [],
        listPermanentBackups: () => [],
    });

    for (const [url, body] of [
        ['/api/scan', { stPath: 'D:\\MockST' }],
        ['/api/apply', { stPath: 'D:\\MockST', selectedIds: ['x'] }],
        ['/api/clean-reinstall', { stPath: 'D:\\MockST' }],
    ]) {
        const res = await invokeController(oldCtrl, 'POST', url, body);
        assert.equal(res.status, 426, `Expected 426 on ${url}`);
        assert.equal(res.json.ok, false);
        assert.equal(res.json.code, 'NODE_TOO_OLD');
        assert.match(res.json.error, /v13\.1\.1/);
        assert.ok(res.json.upgradeCommands, `Expected upgradeCommands on ${url}`);
        assert.match(JSON.stringify(res.json.upgradeCommands), /pkg upgrade nodejs-lts/);
        assert.match(JSON.stringify(res.json.upgradeCommands), /nodejs\.org/);
    }
    assert.equal(called, 0, 'Must not invoke scan/apply/clean-reinstall when Node < 26');

    const hintCtrl = createOptimizerController({
        logger: createNoopLogger(),
        getSystemInfo: async () => ({
            platform: 'win32',
            isAndroid: false,
            node: { version: 'v26.14.0', major: 26, minor: 14, patch: 0, hasNativeCrc32: true, hasNativeZstd: true },
            ram: { totalGB: 16, freeGB: 8 },
            disks: [],
            gpus: [],
            cpu: { model: 'CPU', threads: 8 },
            bun: { installed: false },
        }),
        scanSillyTavern: async (p) => ({ ok: true, stPath: p }),
        listBackups: () => [],
        listPermanentBackups: () => [],
    });
    const scanOk = await invokeController(hintCtrl, 'POST', '/api/scan', { stPath: 'D:\\MockST' });
    assert.equal(scanOk.status, 200);
    assert.equal(scanOk.json.ok, true);
});

test('FM1: package.json engines and launchers enforce Node >= 26 with Termux and v13.1.1 guidance', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
    assert.equal(pkg.engines?.node, '>=26.0.0');
    assert.match(pkg.version, /^(?:1[4-9]|[2-9]\d)\./);
    assert.equal(pkg.dependencies, undefined);
    assert.equal(pkg.devDependencies, undefined);

    for (const launcher of ['Chay-ST-Optimizer.bat', 'Chay-ST-Optimizer.sh', 'Chay-ST-Optimizer.command']) {
        const src = fs.readFileSync(path.join(ROOT_DIR, launcher), 'utf8');
        assert.match(src, /26/, `${launcher} must check Node >= 26`);
        assert.match(src, /v13\.1\.1/, `${launcher} must point legacy users to v13.1.1`);
    }

    const sh = fs.readFileSync(path.join(ROOT_DIR, 'Chay-ST-Optimizer.sh'), 'utf8');
    assert.match(sh, /pkg upgrade nodejs-lts/);
    const bat = fs.readFileSync(path.join(ROOT_DIR, 'Chay-ST-Optimizer.bat'), 'utf8');
    assert.match(bat, /nodejs\.org/);
    assert.match(bat, /pkg upgrade nodejs-lts/);

    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'app.mjs'), 'utf8');
    assert.match(appSrc, /evaluateNodeRuntimePolicy/);
    assert.match(appSrc, /process\.exit\(1\)/);
});

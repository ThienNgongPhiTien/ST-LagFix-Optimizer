// @ts-check
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { PLUGIN_ROUTES } from '../modules/shared-constants.mjs';
import { applyConfigAndSettingsPatches, updateConfigYamlText } from '../modules/patches/config-and-settings.mjs';
import { parseConfigYaml } from '../modules/st-workspace.mjs';
import { synthesizeScanChecklist } from '../modules/scan-checklist.mjs';
import {
    applyKeepAliveAgentPatch,
    applyWave8Patches,
    retryOnceOnPreBodyReset,
} from '../modules/patches/wave-http-boot-patch.mjs';
import { BackupSession } from '../modules/patch-primitives.mjs';
import {
    defaultTlsWarmup,
    init as initServerPlugin,
    isPrivateOrBlockedIp,
    validatePreconnectTarget,
} from '../templates/st-v10-server-plugin.mjs';
import { installLlmPreconnectTrigger } from '../extensions/ST-SpeedBoost/runtime-guards.js';
import { applyFrontendRenderPatch } from '../modules/patches/frontend-render-patch.mjs';
import {
    buildCooperativeNdjsonBlob,
    readNdjsonChatResponse,
    yieldToMain as chatIoYieldToMain,
} from '../templates/st-v8-chat-io.js';
import {
    installEventLaneScheduler,
    yieldToMain as eventLanesYieldToMain,
} from '../templates/st-v8-event-lanes.js';
import { yieldToMain as settingsYieldToMain } from '../templates/st-v8-settings-client.js';
import { yieldToMain as tokenYieldToMain } from '../templates/st-v8-token-client.js';
import {
    hashStr128,
    hashStr128Async,
    yieldToMain as wasmBridgeYieldToMain,
} from '../templates/st-v12-wasm-bridge.js';

function makeMockRouter() {
    /** @type {Map<string, Function>} */
    const get = new Map();
    /** @type {Map<string, Function>} */
    const post = new Map();
    return {
        get: (p, fn) => get.set(p, fn),
        post: (p, fn) => post.set(p, fn),
        routes: { get, post },
    };
}

function makeMockRes() {
    let statusCode = 200;
    /** @type {Record<string, string>} */
    const headers = {};
    /** @type {any} */
    let body = null;
    return {
        setHeader(k, v) { headers[k.toLowerCase()] = String(v); },
        status(code) { statusCode = code; return this; },
        json(payload) { body = payload; return this; },
        end(payload) { body = payload; return this; },
        get statusCode() { return statusCode; },
        get body() { return body; },
        get headers() { return headers; },
    };
}

function sha256(str) {
    return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

function makeTempDir(prefix = 'st-v13-net-') {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('FM1: updateConfigYamlText enables enableKeepAlive safely and respects opt-out', () => {
    const lfYaml = [
        'port: 8000',
        '# Enable HTTP/HTTPS keep-alive globally.',
        'enableKeepAlive: false # stock default',
        'enableServerPlugins: false',
        '',
    ].join('\n');

    const untouched = updateConfigYamlText(lfYaml, { thumbnailQuality: 80 });
    assert.equal(untouched.content, lfYaml);
    assert.deepEqual(untouched.changes, []);

    const enabled = updateConfigYamlText(lfYaml, { enableKeepAlive: true });
    assert.match(enabled.content, /^enableKeepAlive: true # stock default$/m);
    assert.deepEqual(enabled.changes, ['enableKeepAlive: false → true']);

    const alreadyTrue = updateConfigYamlText(enabled.content, { enableKeepAlive: true });
    assert.equal(alreadyTrue.content, enabled.content);
    assert.deepEqual(alreadyTrue.changes, []);

    const crlfYaml = lfYaml.replace(/\n/g, '\r\n');
    const enabledCrlf = updateConfigYamlText(crlfYaml, { enableKeepAlive: true });
    assert.ok(enabledCrlf.content.includes('\r\n'));
    assert.ok(!enabledCrlf.content.replace(/\r\n/g, '').includes('\n'));
    assert.match(enabledCrlf.content, /enableKeepAlive: true # stock default\r\n/);

    const prevEnv = process.env.ST_LAGFIX_DISABLE_KEEPALIVE;
    try {
        process.env.ST_LAGFIX_DISABLE_KEEPALIVE = '1';
        const envOptOut = updateConfigYamlText(lfYaml, { enableKeepAlive: true });
        assert.equal(envOptOut.content, lfYaml);
        assert.deepEqual(envOptOut.changes, []);
    } finally {
        if (prevEnv === undefined) delete process.env.ST_LAGFIX_DISABLE_KEEPALIVE;
        else process.env.ST_LAGFIX_DISABLE_KEEPALIVE = prevEnv;
    }

    const explicitOptOut = updateConfigYamlText(lfYaml, { enableKeepAlive: true, disableKeepAlive: true });
    assert.equal(explicitOptOut.content, lfYaml);
    assert.deepEqual(explicitOptOut.changes, []);
});

test('FM1: parseConfigYaml tri-state enableKeepAlive & synthesizeScanChecklist flags false', () => {
    const dir = makeTempDir('st-v13-ka-scan-');
    const prevEnv = process.env.ST_LAGFIX_DISABLE_KEEPALIVE;
    try {
        delete process.env.ST_LAGFIX_DISABLE_KEEPALIVE;
        const pFalse = path.join(dir, 'false.yaml');
        const pTrue = path.join(dir, 'true.yaml');
        const pAbsent = path.join(dir, 'absent.yaml');
        fs.writeFileSync(pFalse, 'port: 8000\nollama:\n  keepAlive: -1\nenableKeepAlive: false\n', 'utf8');
        fs.writeFileSync(pTrue, 'port: 8000\nenableKeepAlive: true # on\n', 'utf8');
        fs.writeFileSync(pAbsent, 'port: 8000\n', 'utf8');

        assert.equal(parseConfigYaml(pFalse).enableKeepAlive, false);
        assert.equal(parseConfigYaml(pTrue).enableKeepAlive, true);
        assert.equal(parseConfigYaml(pAbsent).enableKeepAlive, null);

        const baseFacts = (enableKeepAlive) => ({
            sysInfo: { isAndroid: false, isMac: false, platform: 'win32', node: { hasNativeCrc32: true } },
            isAndroid: false,
            isMac: false,
            platform: 'win32',
            config: {
                exists: true,
                port: 8000,
                dataRoot: './data',
                memoryCacheCapacity: '2gb',
                lazyLoadCharacters: true,
                useDiskCache: true,
                numberOfBackups: 50,
                maxTotalBackups: -1,
                thumbnailQuality: 95,
                listen: false,
                enableUserAccounts: false,
                enableKeepAlive,
                privateAddressWhitelistMode: null,
                trustedProxies: [],
                maxUploadFileSizeMb: null,
            },
            settingsStats: {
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
                sizeMB: 0.1,
            },
            presetsStats: { cotRedosPresets: [], cotPatchedPresets: 0, bloatedPresets: [], bloatedTotalMB: 0, totalFiles: 0, totalMB: 0 },
            worldsStats: { cotRedosWorlds: [], cotPatchedWorlds: 0, bloatedWorlds: [], bloatedTotalMB: 0, totalFiles: 0, scriptBoundWorlds: 0 },
            cardStats: { cotRedosCards: [], cotPatchedCards: 0, duplicateCardScripts: [], cardCount: 0 },
            duplicateExtensions: [],
            charCacheStats: { count: 0, sizeMB: 0 },
            backupsStats: { count: 0, sizeMB: 0 },
            recommendations: { memoryCacheCapacity: '2gb', ultraLiteCache: '128mb', renderDepth: 3, v8MaxOldSpaceMB: 4096, uvThreadpoolSize: 8, cacheReason: '' },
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
        });

        const getCfgCheck = (enableKeepAlive) =>
            synthesizeScanChecklist(baseFacts(enableKeepAlive)).checks.find((c) => c.id === 'config_cache_backups');

        const chkFalse = getCfgCheck(false);
        assert.equal(chkFalse?.status, 'needs_patch');
        assert.equal(chkFalse?.defaultSelected, true);
        assert.ok(chkFalse?.details?.some((d) => d.includes('enableKeepAlive: false → true')));

        assert.equal(getCfgCheck(true)?.status, 'already_applied');
        assert.equal(getCfgCheck(null)?.status, 'already_applied');

        process.env.ST_LAGFIX_DISABLE_KEEPALIVE = '1';
        assert.equal(getCfgCheck(false)?.status, 'already_applied');
    } finally {
        if (prevEnv === undefined) delete process.env.ST_LAGFIX_DISABLE_KEEPALIVE;
        else process.env.ST_LAGFIX_DISABLE_KEEPALIVE = prevEnv;
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('FM1: applyConfigAndSettingsPatches forwards options.disableKeepAlive to updateConfigYamlText', async () => {
    const prevEnv = process.env.ST_LAGFIX_DISABLE_KEEPALIVE;
    const dir = makeTempDir('st-v13-cfg-ka-');
    try {
        delete process.env.ST_LAGFIX_DISABLE_KEEPALIVE;
        const configPath = path.join(dir, 'config.yaml');
        const userDir = path.join(dir, 'data', 'default-user');
        fs.mkdirSync(userDir, { recursive: true });
        const stockCfg = 'port: 8000\nenableKeepAlive: false\n';
        fs.writeFileSync(configPath, stockCfg, 'utf8');

        const resultsOff = [];
        await applyConfigAndSettingsPatches({
            stPath: dir,
            configPath,
            userDir,
            settingsPath: path.join(userDir, 'settings.json'),
            presetsDir: path.join(userDir, 'OpenAI Settings'),
            charsDir: path.join(userDir, 'characters'),
            worldsDir: path.join(userDir, 'worlds'),
            selected: new Set(['config_cache_backups']),
            backup: new BackupSession(dir, 'default-user', ['config_cache_backups']),
            results: resultsOff,
            options: { disableKeepAlive: true },
        });
        assert.equal(fs.readFileSync(configPath, 'utf8'), stockCfg, 'disableKeepAlive: true must keep enableKeepAlive: false');

        const resultsOn = [];
        await applyConfigAndSettingsPatches({
            stPath: dir,
            configPath,
            userDir,
            settingsPath: path.join(userDir, 'settings.json'),
            presetsDir: path.join(userDir, 'OpenAI Settings'),
            charsDir: path.join(userDir, 'characters'),
            worldsDir: path.join(userDir, 'worlds'),
            selected: new Set(['config_cache_backups']),
            backup: new BackupSession(dir, 'default-user', ['config_cache_backups']),
            results: resultsOn,
            options: {},
        });
        assert.match(fs.readFileSync(configPath, 'utf8'), /^enableKeepAlive: true$/m);
    } finally {
        if (prevEnv === undefined) delete process.env.ST_LAGFIX_DISABLE_KEEPALIVE;
        else process.env.ST_LAGFIX_DISABLE_KEEPALIVE = prevEnv;
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('FM1: applyKeepAliveAgentPatch patches ST 1.18-1.20.1+ (LF & CRLF) idempotently and preserves PrivateRequestAgent/ProxyAgent', () => {
    const stockLf = [
        "import http from 'node:http';",
        "import https from 'node:https';",
        "import initPrivateRequestFilter from './private-request-filter.js';",
        "import initRequestProxy from './request-proxy.js';",
        '',
        '// Set keep-alive preference for all HTTP/HTTPS requests.',
        'http.globalAgent = new http.Agent({ keepAlive: cliArgs.enableKeepAlive });',
        'https.globalAgent = new https.Agent({ keepAlive: cliArgs.enableKeepAlive });',
        '',
        'const requestFilterOptions = {',
        '    enableKeepAlive: cliArgs.enableKeepAlive,',
        '    requestProxyEnabled: !!cliArgs.requestProxyEnabled,',
        '};',
        'const privateRequestFilterEnabled = initPrivateRequestFilter(requestFilterOptions);',
        'initRequestProxy({ enabled: cliArgs.requestProxyEnabled, url: cliArgs.requestProxyUrl, bypass: cliArgs.requestProxyBypass, enableKeepAlive: cliArgs.enableKeepAlive, privateRequestFilterEnabled });',
        '',
    ].join('\n');

    const first = applyKeepAliveAgentPatch(stockLf);
    assert.equal(first.status, 'applied');
    assert.ok(first.content.includes('_stKeepAliveAgentV13'));
    assert.ok(first.content.includes("process.env.ST_LAGFIX_DISABLE_KEEPALIVE !== '1'"));
    assert.ok(first.content.includes('keepAlive: true, keepAliveMsecs: 30000, maxFreeSockets: 16, timeout: 45000'));
    assert.ok(first.content.includes("import initPrivateRequestFilter from './private-request-filter.js';"));
    assert.ok(first.content.includes("import initRequestProxy from './request-proxy.js';"));
    assert.ok(first.content.includes("enableKeepAlive: (process.env.ST_LAGFIX_DISABLE_KEEPALIVE !== '1' && cliArgs.enableKeepAlive !== false),"));
    assert.ok(first.content.includes("initRequestProxy({ enabled: cliArgs.requestProxyEnabled, url: cliArgs.requestProxyUrl, bypass: cliArgs.requestProxyBypass, enableKeepAlive: (process.env.ST_LAGFIX_DISABLE_KEEPALIVE !== '1' && cliArgs.enableKeepAlive !== false), privateRequestFilterEnabled });"));
    assert.equal((first.content.match(/_stKeepAliveAgentV13/g) || []).length, 2);

    const second = applyKeepAliveAgentPatch(first.content);
    assert.equal(second.status, 'already_applied');
    assert.equal(second.content, first.content);

    const stockCrlf = stockLf.replace(/\n/g, '\r\n');
    const crlfRes = applyKeepAliveAgentPatch(stockCrlf);
    assert.equal(crlfRes.status, 'applied');
    assert.ok(crlfRes.content.includes('\r\n'));
    assert.ok(!crlfRes.content.replace(/\r\n/g, '').includes('\n'));

    // ST 1.18 variant without PrivateRequestAgent / ProxyAgent lines still patches cleanly
    const legacy118 = [
        "import http from 'node:http';",
        "import https from 'node:https';",
        'http.globalAgent = new http.Agent({ keepAlive: cliArgs.enableKeepAlive });',
        'https.globalAgent = new https.Agent({ keepAlive: cliArgs.enableKeepAlive });',
    ].join('\n');
    const res118 = applyKeepAliveAgentPatch(legacy118);
    assert.equal(res118.status, 'applied');
    assert.ok(res118.content.includes('_stKeepAliveAgentV13'));
});

test('FM1: applyKeepAliveAgentPatch opt-out env yields cliArgs.enableKeepAlive at runtime and upgrades wave3 server-main.js', async () => {
    const dir = makeTempDir();
    try {
        const srvMain = path.join(dir, 'src', 'server-main.js');
        fs.mkdirSync(path.dirname(srvMain), { recursive: true });
        fs.writeFileSync(srvMain, [
            "import { serverDirectory } from './server-directory.js';",
            "import { registerV8HttpOptimizer } from './st-v8-http-engine.js';",
            'http.globalAgent = new http.Agent({ keepAlive: cliArgs.enableKeepAlive });',
            'https.globalAgent = new https.Agent({ keepAlive: cliArgs.enableKeepAlive });',
            'registerV8HttpOptimizer(app, { serverDirectory });',
            "app.use(express.static(path.join(serverDirectory, 'public'), {}));",
        ].join('\n'), 'utf8');

        const backup = new BackupSession(dir, 'default-user', ['patch_v8_wave3_boot_ui']);
        const results = [];
        await applyWave8Patches({
            stPath: dir,
            selected: new Set(['patch_v8_wave3_boot_ui']),
            backup,
            results,
            recordHookOutcome: (_id, _rel, res, label, applied, failed) => {
                if (res.status === 'applied') applied.push(label);
                if (res.status === 'incompatible' || res.status === 'failed') failed.push(label);
            },
        });
        const patched = fs.readFileSync(srvMain, 'utf8');
        assert.ok(patched.includes('_stKeepAliveAgentV13'));
        assert.equal((patched.match(/registerV8HttpOptimizer\(app,/g) || []).length, 1);

        // Runtime semantics check for all 3 cases: (a) true/undefined, (b) cliArgs false, (c) env opt-out
        const match = patched.match(/const _stKeepAliveAgentV13[\s\S]*?timeout: 45000 \}\s*: \{ keepAlive: false \};/);
        assert.ok(match, 'Expected Keep-Alive options snippet in patched server-main.js');
        const evalOpts = new Function('cliArgs', 'process', `${match[0]}\nreturn _stKeepAliveOptsV13;`);

        const onTrueOpts = evalOpts({ enableKeepAlive: true }, { env: {} });
        assert.equal(onTrueOpts.keepAlive, true);
        assert.equal(onTrueOpts.keepAliveMsecs, 30000);
        assert.equal(onTrueOpts.maxFreeSockets, 16);
        assert.equal(onTrueOpts.timeout, 45000);

        const onUndefOpts = evalOpts({}, { env: {} });
        assert.equal(onUndefOpts.keepAlive, true);
        assert.equal(onUndefOpts.keepAliveMsecs, 30000);
        assert.equal(onUndefOpts.maxFreeSockets, 16);
        assert.equal(onUndefOpts.timeout, 45000);

        const offCliOpts = evalOpts({ enableKeepAlive: false }, { env: {} });
        assert.equal(offCliOpts.keepAlive, false);

        const offEnvOpts = evalOpts({ enableKeepAlive: true }, { env: { ST_LAGFIX_DISABLE_KEEPALIVE: '1' } });
        assert.equal(offEnvOpts.keepAlive, false);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('FM1: Keep-Alive agent preserves 100% SHA-256 request body parity across sequential POSTs', async () => {
    /** @type {string[]} */
    const receivedHashes = [];
    const server = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            receivedHashes.push(sha256(raw));
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, hash: sha256(raw) }));
        });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = /** @type {import('node:net').AddressInfo} */ (server.address());
    const agent = new http.Agent({ keepAlive: true, keepAliveMsecs: 30000, maxFreeSockets: 16, timeout: 45000 });
    try {
        const payloads = [
            JSON.stringify({ model: 'gpt-test', messages: [{ role: 'user', content: 'Xin chào thế giới 🌍' }] }),
            JSON.stringify({ model: 'gpt-test', messages: [{ role: 'user', content: 'Line 1\nLine 2\n' + 'A'.repeat(2048) }] }),
            JSON.stringify({ model: 'gpt-test', messages: [{ role: 'system', content: 'System prompt' }, { role: 'user', content: 'Exact bytes' }] }),
        ];
        const expectedHashes = payloads.map(sha256);
        for (const payload of payloads) {
            const respBody = await new Promise((resolve, reject) => {
                const req = http.request({
                    host: '127.0.0.1',
                    port: addr.port,
                    path: '/v1/chat/completions',
                    method: 'POST',
                    agent,
                    headers: {
                        'Content-Type': 'application/json',
                        'Content-Length': Buffer.byteLength(payload),
                    },
                }, (res) => {
                    const c = [];
                    res.on('data', (d) => c.push(d));
                    res.on('end', () => resolve(JSON.parse(Buffer.concat(c).toString('utf8'))));
                });
                req.on('error', reject);
                req.write(payload);
                req.end();
            });
            assert.equal(respBody.ok, true);
        }
        assert.deepEqual(receivedHashes, expectedHashes);
    } finally {
        agent.destroy();
        await new Promise((resolve) => server.close(resolve));
    }
});

test('FM1: retryOnceOnPreBodyReset retries once on pre-body ECONNRESET only', async () => {
    let calls = 0;
    const okRes = await retryOnceOnPreBodyReset(async () => {
        calls++;
        if (calls === 1) {
            const e = /** @type {Error & { code?: string }} */ (new Error('socket hang up'));
            e.code = 'ECONNRESET';
            throw e;
        }
        return 'ok-after-retry';
    });
    assert.equal(okRes, 'ok-after-retry');
    assert.equal(calls, 2);

    // Wrapped err.cause.code ECONNRESET also retries once
    let causeCalls = 0;
    const causeRes = await retryOnceOnPreBodyReset(async () => {
        causeCalls++;
        if (causeCalls === 1) {
            const inner = Object.assign(new Error('reset'), { code: 'ECONNRESET' });
            throw new TypeError('fetch failed', { cause: inner });
        }
        return 'ok-cause';
    });
    assert.equal(causeRes, 'ok-cause');
    assert.equal(causeCalls, 2);

    // Does NOT retry if body was already flushed
    let sentCalls = 0;
    await assert.rejects(
        () => retryOnceOnPreBodyReset(async () => {
            sentCalls++;
            throw Object.assign(new Error('reset after body'), { code: 'ECONNRESET' });
        }, { isBodySent: () => true }),
        /reset after body/,
    );
    assert.equal(sentCalls, 1);

    // Does NOT retry on non-ECONNRESET errors
    let otherCalls = 0;
    await assert.rejects(
        () => retryOnceOnPreBodyReset(async () => {
            otherCalls++;
            throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
        }),
        /timeout/,
    );
    assert.equal(otherCalls, 1);

    // Retries at most once even if second attempt also resets
    let maxCalls = 0;
    await assert.rejects(
        () => retryOnceOnPreBodyReset(async () => {
            maxCalls++;
            throw Object.assign(new Error('persistent reset'), { code: 'ECONNRESET' });
        }),
        /persistent reset/,
    );
    assert.equal(maxCalls, 2);
});

test('FM1: isPrivateOrBlockedIp and validatePreconnectTarget block SSRF, non-HTTPS, credentials, and DNS rebinding', async () => {
    const blockedIps = [
        '127.0.0.1',
        '127.255.255.254',
        '169.254.169.254',
        '10.0.0.1',
        '172.16.0.1',
        '172.31.255.255',
        '192.168.1.1',
        '0.0.0.0',
        '100.64.0.1',
        '::1',
        '::',
        'fc00::1',
        'fd12:3456::1',
        'fe80::1',
        '::ffff:127.0.0.1',
        '::ffff:169.254.169.254',
        '::ffff:7f00:1',
        '::127.0.0.1',
        '::93.184.216.34',
        '2002:7f00:0001::',
        'fec0::1',
    ];
    for (const ip of blockedIps) {
        assert.equal(isPrivateOrBlockedIp(ip), true, `Expected ${ip} to be blocked`);
    }
    assert.equal(isPrivateOrBlockedIp('93.184.216.34'), false);
    assert.equal(isPrivateOrBlockedIp('172.32.0.1'), false);
    assert.equal(isPrivateOrBlockedIp('2606:2800:220:1:248:1893:25c8:1946'), false);

    const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];
    const badUrls = [
        '',
        'not-a-url',
        'http://api.openai.com',
        'file:///etc/passwd',
        'ftp://example.com',
        'https://user:pass@api.openai.com',
        'https://localhost/v1',
        'https://printer.local/v1',
        'https://127.0.0.1:8000',
        'https://169.254.169.254/latest/meta-data/',
        'https://10.0.0.1/v1',
        'https://192.168.1.1/v1',
        'https://[::1]/v1',
    ];
    for (const url of badUrls) {
        const res = await validatePreconnectTarget(url, publicLookup);
        assert.equal(res.ok, false, `Expected ${url} to be rejected`);
    }

    // DNS rebinding: one public + one private record must still be rejected
    const rebindRes = await validatePreconnectTarget('https://rebind.example.com/v1', async () => [
        { address: '93.184.216.34', family: 4 },
        { address: '127.0.0.1', family: 4 },
    ]);
    assert.equal(rebindRes.ok, false);

    const okRes = await validatePreconnectTarget('https://api.openai.com/v1/chat/completions', publicLookup);
    assert.equal(okRes.ok, true);
    if (okRes.ok) {
        assert.equal(okRes.origin, 'https://api.openai.com');
        assert.equal(okRes.address, '93.184.216.34');
        assert.equal(okRes.port, 443);
    }
});

test('FM1: /preconnect-llm enforces multi-user auth, never forwards API keys, and applies 45s cooldown', async () => {
    assert.equal(PLUGIN_ROUTES.PRECONNECT_LLM, '/api/plugins/st-lagfix-server/preconnect-llm');

    let nowMs = 1_000_000;
    /** @type {Array<{ origin: string, address: string }>} */
    const warmed = [];

    const multiRouter = makeMockRouter();
    await initServerPlugin(multiRouter, {
        serverDirectory: os.tmpdir(),
        enableUserAccounts: true,
        nowFn: () => nowMs,
        lookupFn: async (host) => {
            if (host === 'rebind.example.com') return [{ address: '10.0.0.5', family: 4 }];
            return [{ address: '93.184.216.34', family: 4 }];
        },
        preconnectFn: async (target) => {
            warmed.push({ origin: target.origin, address: target.address });
            return true;
        },
    });

    const handler = multiRouter.routes.post.get('/preconnect-llm');
    assert.equal(typeof handler, 'function');

    // Unauthenticated in multi-user mode -> 403
    const res403 = makeMockRes();
    await handler({ body: { origin: 'https://api.openai.com' }, user: null }, res403);
    assert.equal(res403.statusCode, 403);
    assert.equal(warmed.length, 0);

    // DNS rebinding -> rejected even when authenticated
    const resRebind = makeMockRes();
    await handler({
        body: { origin: 'https://rebind.example.com' },
        user: { profile: { handle: 'alice' } },
    }, resRebind);
    assert.equal(resRebind.statusCode, 403);
    assert.equal(warmed.length, 0);

    // Valid authenticated call -> warms TLS only (no key/auth/prompt passed into preconnectFn)
    const resOk = makeMockRes();
    await handler({
        headers: { authorization: 'Bearer sk-secret', 'x-api-key': 'sk-secret' },
        body: { url: 'https://api.openai.com/v1/chat/completions', apiKey: 'sk-secret', prompt: 'hello' },
        user: { profile: { handle: 'alice' } },
    }, resOk);
    assert.equal(resOk.statusCode, 200);
    assert.deepEqual(resOk.body, { ok: true, preconnected: true });
    assert.deepEqual(warmed, [{ origin: 'https://api.openai.com', address: '93.184.216.34' }]);

    // Cooldown within 45s -> does not open another socket
    nowMs += 30_000;
    const resCool = makeMockRes();
    await handler({
        body: { origin: 'https://api.openai.com' },
        user: { profile: { handle: 'alice' } },
    }, resCool);
    assert.equal(resCool.statusCode, 200);
    assert.equal(resCool.body.ok, true);
    assert.equal(resCool.body.preconnected, false);
    assert.equal(warmed.length, 1);

    // After > 45s -> allowed again
    nowMs += 16_000;
    const resAfter = makeMockRes();
    await handler({
        body: { origin: 'https://api.openai.com' },
        user: { profile: { handle: 'alice' } },
    }, resAfter);
    assert.equal(resAfter.statusCode, 200);
    assert.equal(resAfter.body.preconnected, true);
    assert.equal(warmed.length, 2);
});

test('FM1: client preconnect trigger debounces 450ms, enforces 45s cooldown, omits secrets, and no-ops on 404', async () => {
    const prevAvail = globalThis.__ST_V10_PLUGIN_AVAIL__;
    globalThis.__ST_V10_PLUGIN_AVAIL__ = null;

    /** @type {Map<string, Function[]>} */
    const listeners = new Map();
    const fakeDoc = {
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type)?.push(fn);
        },
        removeEventListener(type, fn) {
            const arr = listeners.get(type) || [];
            listeners.set(type, arr.filter((x) => x !== fn));
        },
    };
    const emitInput = () => {
        for (const fn of listeners.get('input') || []) {
            fn({ target: { id: 'send_textarea', value: 'SECRET USER PROMPT TEXT' } });
        }
    };

    /** @type {Array<{ url: string, init: any }>} */
    const calls = [];
    let nowMs = 5_000;
    let fakeTimerId = 0;
    /** @type {Map<number, { fn: Function, ms: number }>} */
    const timers = new Map();
    const fakeWin = {
        setTimeout(fn, ms) {
            const id = ++fakeTimerId;
            timers.set(id, { fn, ms });
            return id;
        },
        clearTimeout(id) { timers.delete(id); },
    };
    const flushTimer = async () => {
        const entries = [...timers.entries()];
        timers.clear();
        for (const [, t] of entries) await t.fn();
    };

    const handle = installLlmPreconnectTrigger({
        targetWindow: /** @type {any} */ (fakeWin),
        targetDocument: /** @type {any} */ (fakeDoc),
        nowFn: () => nowMs,
        getContextFn: () => ({
            main_api: 'openai',
            oai_settings: {
                chat_completion_source: 'custom',
                custom_url: 'https://custom-llm.example.com/v1/chat/completions',
                api_key: 'sk-should-never-leak',
            },
            getRequestHeaders: () => ({ 'Content-Type': 'application/json', 'X-CSRF-Token': 'csrf-123' }),
        }),
        fetchFn: async (url, init) => {
            calls.push({ url: String(url), init });
            return new Response(JSON.stringify({ ok: true, preconnected: true }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            });
        },
    });

    try {
        // Rapid typing resets 450ms debounce
        emitInput();
        assert.equal(timers.size, 1);
        assert.equal([...timers.values()][0].ms, 450);
        emitInput();
        assert.equal(timers.size, 1);

        await flushTimer();
        assert.equal(calls.length, 1);
        assert.equal(calls[0].url, PLUGIN_ROUTES.PRECONNECT_LLM);
        const sentBody = JSON.parse(calls[0].init.body);
        assert.deepEqual(sentBody, { origin: 'https://custom-llm.example.com' });
        assert.ok(!calls[0].init.body.includes('sk-should-never-leak'));
        assert.ok(!calls[0].init.body.includes('SECRET USER PROMPT TEXT'));

        // Cooldown: typing again at +20s does not fire
        nowMs += 20_000;
        emitInput();
        await flushTimer();
        assert.equal(calls.length, 1);

        // Exactly at 45s still suppressed (requires > 45s)
        nowMs += 25_000;
        emitInput();
        await flushTimer();
        assert.equal(calls.length, 1);

        // At +45001ms fires again
        nowMs += 1;
        emitInput();
        await flushTimer();
        assert.equal(calls.length, 2);
    } finally {
        handle.destroy();
    }

    // 404 disables local preconnect ONLY without poisoning globalThis.__ST_V10_PLUGIN_AVAIL__
    let calls404 = 0;
    globalThis.__ST_V10_PLUGIN_AVAIL__ = true;
    const handle404 = installLlmPreconnectTrigger({
        targetWindow: /** @type {any} */ (fakeWin),
        targetDocument: /** @type {any} */ (fakeDoc),
        nowFn: () => nowMs,
        getContextFn: () => ({ oai_settings: { chat_completion_source: 'openai' } }),
        fetchFn: async () => {
            calls404++;
            return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/html' } });
        },
    });
    try {
        nowMs += 60_000;
        emitInput();
        await flushTimer();
        assert.equal(calls404, 1);
        assert.equal(globalThis.__ST_V10_PLUGIN_AVAIL__, true, '404 on /preconnect-llm must not poison globalThis.__ST_V10_PLUGIN_AVAIL__');

        nowMs += 60_000;
        emitInput();
        await flushTimer();
        assert.equal(calls404, 1, '404 must still suppress subsequent local preconnect calls');
    } finally {
        handle404.destroy();
    }

    // 403 suppresses repeat preconnect POSTs for that origin while allowing other origins
    /** @type {string[]} */
    const origins403 = [];
    let activeOriginUrl = 'https://lan-llm.example.local/v1';
    const handle403 = installLlmPreconnectTrigger({
        targetWindow: /** @type {any} */ (fakeWin),
        targetDocument: /** @type {any} */ (fakeDoc),
        nowFn: () => nowMs,
        getContextFn: () => ({
            main_api: 'openai',
            oai_settings: { chat_completion_source: 'custom', custom_url: activeOriginUrl },
        }),
        fetchFn: async (_url, init) => {
            const origin = JSON.parse(String(init?.body || '{}')).origin;
            origins403.push(origin);
            if (origin === 'https://lan-llm.example.local') {
                return new Response(JSON.stringify({ ok: false, error: 'blocked' }), {
                    status: 403,
                    headers: { 'Content-Type': 'application/json' },
                });
            }
            return new Response(JSON.stringify({ ok: true, preconnected: true }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            });
        },
    });
    try {
        nowMs += 60_000;
        emitInput();
        await flushTimer();
        assert.deepEqual(origins403, ['https://lan-llm.example.local']);

        // Repeating after cooldown must NOT spam another 403 for the blocked origin
        nowMs += 60_000;
        emitInput();
        await flushTimer();
        assert.deepEqual(origins403, ['https://lan-llm.example.local']);

        // Switching to an allowed public origin still preconnects cleanly
        activeOriginUrl = 'https://api.openai.com/v1/chat/completions';
        nowMs += 60_000;
        emitInput();
        await flushTimer();
        assert.deepEqual(origins403, ['https://lan-llm.example.local', 'https://api.openai.com']);
    } finally {
        handle403.destroy();
        globalThis.__ST_V10_PLUGIN_AVAIL__ = prevAvail;
    }
});

test('FM1: defaultTlsWarmup pins validated IP lookup, uses HEAD /, omits secrets, and sets servername safely', async () => {
    /** @type {Array<{ opts: any, ended: boolean, wrote: boolean, destroyed: boolean, resumed: boolean }>} */
    const captured = [];
    const makeStub = (mode) => (opts, onResp) => {
        /** @type {Map<string, Function>} */
        const ev = new Map();
        const rec = { opts, ended: false, wrote: false, destroyed: false, resumed: false };
        captured.push(rec);
        return {
            on(name, fn) { ev.set(name, fn); },
            write() { rec.wrote = true; },
            destroy() { rec.destroyed = true; },
            end() {
                rec.ended = true;
                if (mode === 'ok') {
                    onResp({ resume() { rec.resumed = true; } });
                } else if (mode === 'timeout') {
                    ev.get('timeout')?.();
                } else if (mode === 'error') {
                    ev.get('error')?.(new Error('conn reset'));
                }
            },
        };
    };

    const dnsTarget = {
        origin: 'https://api.openai.com',
        hostname: 'api.openai.com',
        port: 443,
        address: '93.184.216.34',
        family: 4,
    };
    const okDns = await defaultTlsWarmup(dnsTarget, /** @type {any} */ (makeStub('ok')));
    assert.equal(okDns, true);
    assert.equal(captured[0].opts.method, 'HEAD');
    assert.equal(captured[0].opts.path, '/');
    assert.equal(captured[0].opts.servername, 'api.openai.com');
    assert.equal(captured[0].opts.timeout, 3000);
    assert.deepEqual(captured[0].opts.headers, {});
    assert.equal(captured[0].wrote, false);
    assert.equal(captured[0].ended, true);
    assert.equal(captured[0].resumed, true);

    // Custom lookup honors both opts.all=true and single-address callback signatures
    await new Promise((resolve) => {
        captured[0].opts.lookup('attacker.rebind', { all: true }, (err, list) => {
            assert.equal(err, null);
            assert.deepEqual(list, [{ address: '93.184.216.34', family: 4 }]);
            resolve(undefined);
        });
    });
    await new Promise((resolve) => {
        captured[0].opts.lookup('attacker.rebind', {}, (err, addr, fam) => {
            assert.equal(err, null);
            assert.equal(addr, '93.184.216.34');
            assert.equal(fam, 4);
            resolve(undefined);
        });
    });

    // IP literal omits SNI servername
    const ipTarget = {
        origin: 'https://93.184.216.34',
        hostname: '93.184.216.34',
        port: 443,
        address: '93.184.216.34',
        family: 4,
    };
    const okIp = await defaultTlsWarmup(ipTarget, /** @type {any} */ (makeStub('ok')));
    assert.equal(okIp, true);
    assert.equal(captured[1].opts.servername, undefined);

    // Timeout destroys request and returns false; error returns false
    const timedOut = await defaultTlsWarmup(dnsTarget, /** @type {any} */ (makeStub('timeout')));
    assert.equal(timedOut, false);
    assert.equal(captured[2].destroyed, true);

    const errored = await defaultTlsWarmup(dnsTarget, /** @type {any} */ (makeStub('error')));
    assert.equal(errored, false);
});

test('FM1: client preconnect origin precedence respects main_api and avoids stale custom_url', async () => {
    const prevAvail = globalThis.__ST_V10_PLUGIN_AVAIL__;
    globalThis.__ST_V10_PLUGIN_AVAIL__ = null;

    /** @type {Map<string, Function[]>} */
    const listeners = new Map();
    const fakeDoc = {
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type)?.push(fn);
        },
        removeEventListener(type, fn) {
            const arr = listeners.get(type) || [];
            listeners.set(type, arr.filter((x) => x !== fn));
        },
    };
    const timers = new Map();
    let tid = 0;
    const fakeWin = {
        setTimeout(fn) { const id = ++tid; timers.set(id, fn); return id; },
        clearTimeout(id) { timers.delete(id); },
    };
    const emitAndFlush = async () => {
        for (const fn of listeners.get('input') || []) {
            fn({ target: { id: 'send_textarea', value: 'hi' } });
        }
        const fns = [...timers.values()];
        timers.clear();
        for (const fn of fns) await fn();
    };

    const runCase = async (ctx) => {
        /** @type {string[]} */
        const origins = [];
        const h = installLlmPreconnectTrigger({
            targetWindow: /** @type {any} */ (fakeWin),
            targetDocument: /** @type {any} */ (fakeDoc),
            getContextFn: () => ctx,
            fetchFn: async (_url, init) => {
                origins.push(JSON.parse(String(init?.body || '{}')).origin);
                return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
            },
        });
        try {
            await emitAndFlush();
        } finally {
            h.destroy();
        }
        return origins;
    };

    try {
        // textgenerationwebui prefers active server_urls[type] over stale oai custom_url
        assert.deepEqual(await runCase({
            main_api: 'textgenerationwebui',
            textgenerationwebui_settings: { type: 'ooba', server_urls: { ooba: 'https://tgw.example.com/api' } },
            oai_settings: { chat_completion_source: 'custom', custom_url: 'https://stale-custom.example.com/v1' },
        }), ['https://tgw.example.com']);

        // openai + claude prefers reverse_proxy / known Anthropic origin over stale custom_url
        assert.deepEqual(await runCase({
            main_api: 'openai',
            oai_settings: {
                chat_completion_source: 'claude',
                reverse_proxy: 'https://proxy.example.com/v1',
                custom_url: 'https://stale-custom.example.com/v1',
            },
        }), ['https://proxy.example.com']);

        assert.deepEqual(await runCase({
            main_api: 'openai',
            oai_settings: {
                chat_completion_source: 'claude',
                reverse_proxy: '',
                custom_url: 'https://stale-custom.example.com/v1',
            },
        }), ['https://api.anthropic.com']);
    } finally {
        globalThis.__ST_V10_PLUGIN_AVAIL__ = prevAvail;
    }
});

test('1.3: yieldToMain() prefers scheduler.yield(), falls back to MessageChannel (closing ports), then setTimeout(0)', async () => {
    const yieldFns = [
        ['st-v8-chat-io', chatIoYieldToMain],
        ['st-v8-event-lanes', eventLanesYieldToMain],
        ['st-v8-settings-client', settingsYieldToMain],
        ['st-v8-token-client', tokenYieldToMain],
        ['st-v12-wasm-bridge', wasmBridgeYieldToMain],
    ];

    const origSchedulerDesc = Object.getOwnPropertyDescriptor(globalThis, 'scheduler');
    const origMcDesc = Object.getOwnPropertyDescriptor(globalThis, 'MessageChannel');
    const origSetTimeout = globalThis.setTimeout;

    const restoreGlobals = () => {
        if (origSchedulerDesc) Object.defineProperty(globalThis, 'scheduler', origSchedulerDesc);
        else delete /** @type {any} */ (globalThis).scheduler;
        if (origMcDesc) Object.defineProperty(globalThis, 'MessageChannel', origMcDesc);
        else delete /** @type {any} */ (globalThis).MessageChannel;
        globalThis.setTimeout = origSetTimeout;
    };

    try {
        for (const [label, fn] of yieldFns) {
            // 1. Prefers scheduler.yield()
            let yieldCalls = 0;
            let mcCalls = 0;
            let stCalls = 0;
            Object.defineProperty(globalThis, 'scheduler', {
                configurable: true,
                writable: true,
                value: {
                    yield() {
                        yieldCalls++;
                        return Promise.resolve('from-scheduler-yield');
                    },
                },
            });
            Object.defineProperty(globalThis, 'MessageChannel', {
                configurable: true,
                writable: true,
                value: function SpyMC() {
                    mcCalls++;
                    return new origMcDesc.value();
                },
            });
            globalThis.setTimeout = /** @type {any} */ ((cb, ms) => {
                stCalls++;
                return origSetTimeout(cb, ms);
            });

            const res1 = await fn();
            assert.equal(res1, 'from-scheduler-yield', `${label}: must return scheduler.yield() result`);
            assert.equal(yieldCalls, 1, `${label}: must invoke scheduler.yield() once`);
            assert.equal(mcCalls, 0, `${label}: must not create MessageChannel when scheduler.yield() succeeds`);
            assert.equal(stCalls, 0, `${label}: must not call setTimeout when scheduler.yield() succeeds`);

            // 2. Falls back to MessageChannel when scheduler.yield is absent, closing both ports cleanly
            Object.defineProperty(globalThis, 'scheduler', {
                configurable: true,
                writable: true,
                value: {},
            });
            /** @type {Array<{ p1Closed: boolean, p2Closed: boolean, handlerCleared: boolean, posted: any }>} */
            const mcLogs = [];
            Object.defineProperty(globalThis, 'MessageChannel', {
                configurable: true,
                writable: true,
                value: function TrackedMessageChannel() {
                    const log = { p1Closed: false, p2Closed: false, handlerCleared: false, posted: /** @type {any} */ (undefined) };
                    mcLogs.push(log);
                    /** @type {((ev: any) => void) | null} */
                    let onmsg = null;
                    const port1 = {
                        set onmessage(h) {
                            if (h === null && onmsg !== null) log.handlerCleared = true;
                            onmsg = h;
                        },
                        get onmessage() { return onmsg; },
                        close() { log.p1Closed = true; },
                    };
                    const port2 = {
                        postMessage(val) {
                            log.posted = val;
                            queueMicrotask(() => { if (onmsg) onmsg({ data: val }); });
                        },
                        close() { log.p2Closed = true; },
                    };
                    return { port1, port2 };
                },
            });

            await fn();
            assert.equal(mcLogs.length, 1, `${label}: must use MessageChannel when scheduler.yield is absent`);
            assert.equal(mcLogs[0].p1Closed, true, `${label}: must close port1`);
            assert.equal(mcLogs[0].p2Closed, true, `${label}: must close port2`);
            assert.equal(mcLogs[0].handlerCleared, true, `${label}: must clear port1.onmessage`);
            assert.equal(stCalls, 0, `${label}: must not call setTimeout when MessageChannel succeeds`);

            // 3. Falls back to setTimeout(..., 0) when neither scheduler.yield nor MessageChannel is present
            Object.defineProperty(globalThis, 'scheduler', {
                configurable: true,
                writable: true,
                value: undefined,
            });
            Object.defineProperty(globalThis, 'MessageChannel', {
                configurable: true,
                writable: true,
                value: undefined,
            });
            /** @type {number[]} */
            const stDelays = [];
            globalThis.setTimeout = /** @type {any} */ ((cb, ms) => {
                stDelays.push(ms);
                return origSetTimeout(cb, ms);
            });

            await fn();
            assert.deepEqual(stDelays, [0], `${label}: must fall back to setTimeout(..., 0)`);
        }
    } finally {
        restoreGlobals();
    }
});

test('1.3: st-v8-event-lanes.js uses scheduler.postTask(..., { priority: "background" }) and falls back cleanly', async () => {
    const origSchedulerDesc = Object.getOwnPropertyDescriptor(globalThis, 'scheduler');
    const origRafDesc = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');

    try {
        // With scheduler.postTask present
        /** @type {Array<{ fn: Function, opts: any }>} */
        const posted = [];
        Object.defineProperty(globalThis, 'scheduler', {
            configurable: true,
            writable: true,
            value: {
                postTask(fn, opts) {
                    posted.push({ fn, opts });
                    return new Promise((resolve) => {
                        setTimeout(() => { fn(); resolve(undefined); }, 0);
                    });
                },
                yield() {
                    return Promise.resolve();
                },
            },
        });

        const emitterWithPostTask = {
            events: {},
            on(ev, fn) { (this.events[ev] ||= []).push(fn); },
            async emit() {},
        };
        assert.equal(installEventLaneScheduler(emitterWithPostTask, { CHAT_CHANGED: 'chat_id_changed' }), true);

        /** @type {string[]} */
        const trace1 = [];
        emitterWithPostTask.on('chat_id_changed', function coreSync(id) { trace1.push(`L0:${id}`); });
        emitterWithPostTask.on('chat_id_changed', function onWordCountUpdate(id) { trace1.push(`L1:${id}`); });

        await emitterWithPostTask.emit('chat_id_changed', 'c1');
        assert.deepEqual(trace1, ['L0:c1']);
        assert.equal(posted.length, 1);
        assert.deepEqual(posted[0].opts, { priority: 'background' });

        await new Promise((r) => setTimeout(r, 25));
        assert.deepEqual(trace1, ['L0:c1', 'L1:c1']);

        // Fallback when scheduler.postTask & requestAnimationFrame are absent
        Object.defineProperty(globalThis, 'scheduler', {
            configurable: true,
            writable: true,
            value: undefined,
        });
        Object.defineProperty(globalThis, 'requestAnimationFrame', {
            configurable: true,
            writable: true,
            value: undefined,
        });

        const emitterFallback = {
            events: {},
            on(ev, fn) { (this.events[ev] ||= []).push(fn); },
            async emit() {},
        };
        assert.equal(installEventLaneScheduler(emitterFallback, { CHAT_CHANGED: 'chat_id_changed' }), true);

        /** @type {string[]} */
        const trace2 = [];
        emitterFallback.on('chat_id_changed', function coreSync(id) { trace2.push(`L0:${id}`); });
        emitterFallback.on('chat_id_changed', function vibrantColorize(id) { trace2.push(`L1:${id}`); });

        await emitterFallback.emit('chat_id_changed', 'c2');
        assert.deepEqual(trace2, ['L0:c2']);
        await new Promise((r) => setTimeout(r, 25));
        assert.deepEqual(trace2, ['L0:c2', 'L1:c2']);
    } finally {
        if (origSchedulerDesc) Object.defineProperty(globalThis, 'scheduler', origSchedulerDesc);
        else delete /** @type {any} */ (globalThis).scheduler;
        if (origRafDesc) Object.defineProperty(globalThis, 'requestAnimationFrame', origRafDesc);
        else delete /** @type {any} */ (globalThis).requestAnimationFrame;
    }
});

test('1.3: chunked outputs of st-v8-chat-io.js and st-v12-wasm-bridge.js stay 100% identical across yield backends', async () => {
    const origSchedulerDesc = Object.getOwnPropertyDescriptor(globalThis, 'scheduler');
    const origNow = performance.now.bind(performance);
    let fakeClock = 0;

    try {
        // Force cooperative slice yields via monotonic advancing performance.now()
        performance.now = () => {
            fakeClock += 20;
            return fakeClock;
        };

        const items = [
            { user: 'Alice', mes: 'Hello 🌍', extra: { nested: [1, 2, 3], flag: true } },
            { user: 'Bob', mes: 'A'.repeat(200), swipe_id: 0, swipes: ['A'.repeat(200), 'B'] },
            { user: 'System', is_system: true, mes: 'Line1\nLine2\tTabbed' },
        ];
        const expectedNdjson = items.map((x) => JSON.stringify(x)).join('\n');

        const longStr = 'Unicode-🌟-chunk-'.repeat(40000); // > 524,288 chars -> forces chunked jsHashStr128Async
        const expectedHash = hashStr128(longStr);

        for (const mode of ['scheduler', 'messagechannel']) {
            if (mode === 'scheduler') {
                let schedulerYields = 0;
                Object.defineProperty(globalThis, 'scheduler', {
                    configurable: true,
                    writable: true,
                    value: {
                        yield() {
                            schedulerYields++;
                            return new Promise((r) => setTimeout(r, 0));
                        },
                    },
                });
                const blob = await buildCooperativeNdjsonBlob(items);
                assert.equal(await blob.text(), expectedNdjson, `${mode}: NDJSON blob parity`);
                assert.ok(schedulerYields >= 1, 'Expected cooperative yield during buildCooperativeNdjsonBlob');

                const enc = new TextEncoder().encode(`${expectedNdjson}\n`);
                const fakeResponse = {
                    headers: new Headers({ 'content-type': 'application/x-ndjson; charset=utf-8' }),
                    body: new ReadableStream({
                        start(controller) {
                            controller.enqueue(enc.subarray(0, 64));
                            controller.enqueue(enc.subarray(64));
                            controller.close();
                        },
                    }),
                };
                const parsed = await readNdjsonChatResponse(/** @type {any} */ (fakeResponse), 'test.jsonl');
                assert.deepEqual(parsed, items, `${mode}: readNdjsonChatResponse parity`);

                const actualHash = await hashStr128Async(longStr, 0, null, null, { forceJs: true });
                assert.equal(actualHash, expectedHash, `${mode}: hashStr128Async parity`);
            } else {
                Object.defineProperty(globalThis, 'scheduler', {
                    configurable: true,
                    writable: true,
                    value: undefined,
                });
                const blob = await buildCooperativeNdjsonBlob(items);
                assert.equal(await blob.text(), expectedNdjson, `${mode}: NDJSON blob parity`);

                const actualHash = await hashStr128Async(longStr, 0, null, null, { forceJs: true });
                assert.equal(actualHash, expectedHash, `${mode}: hashStr128Async parity`);
            }
        }
    } finally {
        performance.now = origNow;
        if (origSchedulerDesc) Object.defineProperty(globalThis, 'scheduler', origSchedulerDesc);
        else delete /** @type {any} */ (globalThis).scheduler;
    }
});

test('1.3: frontend-render-patch.mjs upgrades _stYield to scheduler.yield() -> MessageChannel -> setTimeout(0)', async () => {
    const dir = makeTempDir('st-v13-fe-');
    try {
        const scriptRel = 'public/script.js';
        const scriptAbs = path.join(dir, scriptRel);
        fs.mkdirSync(path.dirname(scriptAbs), { recursive: true });
        fs.writeFileSync(scriptAbs, [
            'export async function redisplayChat({ targetChat = chat, startIndex = 0 } = {}) {',
            '    if (messages.length > 0) {',
            '        const newMessageElements = messages.map((message, offset) => {',
            '            const i = startIndex + offset;',
            '            const messageElement = updateMessageElement(message, { messageId: i });',
            '',
            '            return messageElement[0];',
            '        });',
            '    }',
            '}',
            '',
            'export async function showMoreMessages(messagesToLoad = null) {',
            "    const firstDisplayedMesId = chatElement.children('.mes').first().attr('mesid');",
            '    let messageId = Number(firstDisplayedMesId);',
            '    let count = messagesToLoad || power_user.chat_truncation || Number.MAX_SAFE_INTEGER;',
            '',
            '    // If there are no messages displayed, or the message somehow has no mesid, we default to one higher than last message id,',
            '    // so the first "new" message being shown will be the last available message',
            '    if (isNaN(messageId)) {',
            '        messageId = getLastMessageId() + 1;',
            '    }',
            '',
            "    console.debug('Inserting messages before', messageId, 'count', count, 'chat length', chat.length);",
            "    const prevHeight = chatElement.prop('scrollHeight');",
            "    const showMoreButton = $('#show_more_messages');",
            '    const isButtonInView = isElementInViewport(showMoreButton[0]);',
            '',
            '    const firstId = clamp(messageId - count, 0, Infinity);',
            '    const messageElements = [];',
            '    chat.slice(firstId, messageId).forEach((message, id) => {',
            '        messageElements.push(updateMessageElement(message, { messageId: firstId + id }));',
            '    });',
            '    // This could be faster: https://developer.mozilla.org/en-US/docs/Web/API/Element/insertAdjacentElement',
            "    // Fallback to chatElement if the button isn't where it's expected to be.",
            '    if (showMoreButton[0]) {',
            '        showMoreButton.after(messageElements);',
            '    } else {',
            '        chatElement.prepend(messageElements);',
            '    }',
            '',
            '    refreshSwipeButtons();',
            '',
            '    if (firstId === 0) {',
            '        showMoreButton.remove();',
            '    }',
            '',
            '    if (isButtonInView) {',
            "        const newHeight = chatElement.prop('scrollHeight');",
            '        chatElement.scrollTop(newHeight - prevHeight);',
            '    }',
            '',
            '    applyStylePins();',
            '    await eventSource.emit(event_types.MORE_MESSAGES_LOADED);',
            '}',
            '',
        ].join('\n'), 'utf8');

        const backup = new BackupSession(dir, 'default-user', ['patch_frontend_render_perf']);
        await applyFrontendRenderPatch({
            stPath: dir,
            selected: new Set(['patch_frontend_render_perf']),
            backup,
            results: [],
            incompatibleFiles: [],
            recordHookOutcome: () => {},
        });

        const patched = fs.readFileSync(scriptAbs, 'utf8');
        assert.ok(patched.includes('_stProgressivePrintV7'));
        assert.ok(patched.includes('_stSlicedShowMoreV114'));
        assert.equal((patched.match(/new MessageChannel\(\)/g) || []).length, 2, 'Both _stProgressivePrintV7 and _stSlicedShowMoreV114 must include MessageChannel fallback');
        assert.equal((patched.match(/scheduler\.yield\(\)/g) || []).length, 2, 'Both _stProgressivePrintV7 and _stSlicedShowMoreV114 must prefer scheduler.yield');
        assert.equal((patched.match(/ch\.port2\.close\(\)/g) || []).length, 4, 'Both _stProgressivePrintV7 and _stSlicedShowMoreV114 must close MessageChannel ports on message & throw');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('1.3: yieldToMain() handles sync throws & async rejections in scheduler.yield(), and throws in new MessageChannel() / port2.postMessage()', async () => {
    const yieldFns = [
        ['st-v8-chat-io', chatIoYieldToMain],
        ['st-v8-event-lanes', eventLanesYieldToMain],
        ['st-v8-settings-client', settingsYieldToMain],
        ['st-v8-token-client', tokenYieldToMain],
        ['st-v12-wasm-bridge', wasmBridgeYieldToMain],
    ];

    const origSchedulerDesc = Object.getOwnPropertyDescriptor(globalThis, 'scheduler');
    const origMcDesc = Object.getOwnPropertyDescriptor(globalThis, 'MessageChannel');
    const origSetTimeout = globalThis.setTimeout;

    const restoreGlobals = () => {
        if (origSchedulerDesc) Object.defineProperty(globalThis, 'scheduler', origSchedulerDesc);
        else delete /** @type {any} */ (globalThis).scheduler;
        if (origMcDesc) Object.defineProperty(globalThis, 'MessageChannel', origMcDesc);
        else delete /** @type {any} */ (globalThis).MessageChannel;
        globalThis.setTimeout = origSetTimeout;
    };

    const makeTrackedMc = (logs, { throwOnPost = false } = {}) => function TrackedMC() {
        const log = { p1Closed: false, p2Closed: false, handlerCleared: false };
        logs.push(log);
        /** @type {((ev: any) => void) | null} */
        let onmsg = null;
        const port1 = {
            set onmessage(h) {
                if (h === null && onmsg !== null) log.handlerCleared = true;
                onmsg = h;
            },
            get onmessage() { return onmsg; },
            close() { log.p1Closed = true; },
        };
        const port2 = {
            postMessage(val) {
                if (throwOnPost) throw new Error('postMessage failed');
                queueMicrotask(() => { if (onmsg) onmsg({ data: val }); });
            },
            close() { log.p2Closed = true; },
        };
        return { port1, port2 };
    };

    try {
        for (const [label, fn] of yieldFns) {
            // 1. scheduler.yield() throws synchronously -> falls back to MessageChannel
            /** @type {Array<{ p1Closed: boolean, p2Closed: boolean, handlerCleared: boolean }>} */
            const syncLogs = [];
            Object.defineProperty(globalThis, 'scheduler', {
                configurable: true,
                writable: true,
                value: {
                    yield() { throw new Error('sync yield error'); },
                },
            });
            Object.defineProperty(globalThis, 'MessageChannel', {
                configurable: true,
                writable: true,
                value: makeTrackedMc(syncLogs),
            });
            await fn();
            assert.equal(syncLogs.length, 1, `${label}: sync scheduler.yield throw must fall back to MessageChannel`);
            assert.equal(syncLogs[0].p1Closed && syncLogs[0].p2Closed, true, `${label}: must close ports after sync throw fallback`);

            // 2. scheduler.yield() returns a rejected Promise -> falls back to MessageChannel
            /** @type {Array<{ p1Closed: boolean, p2Closed: boolean, handlerCleared: boolean }>} */
            const asyncLogs = [];
            Object.defineProperty(globalThis, 'scheduler', {
                configurable: true,
                writable: true,
                value: {
                    yield() { return Promise.reject(new Error('async yield abort')); },
                },
            });
            Object.defineProperty(globalThis, 'MessageChannel', {
                configurable: true,
                writable: true,
                value: makeTrackedMc(asyncLogs),
            });
            await fn();
            assert.equal(asyncLogs.length, 1, `${label}: rejected scheduler.yield must fall back to MessageChannel`);
            assert.equal(asyncLogs[0].p1Closed && asyncLogs[0].p2Closed, true, `${label}: must close ports after async rejection fallback`);

            // 3. new MessageChannel() throws -> falls back cleanly to setTimeout(..., 0)
            Object.defineProperty(globalThis, 'scheduler', {
                configurable: true,
                writable: true,
                value: undefined,
            });
            Object.defineProperty(globalThis, 'MessageChannel', {
                configurable: true,
                writable: true,
                value: function ThrowingMC() { throw new Error('MessageChannel blocked'); },
            });
            /** @type {number[]} */
            const ctorDelays = [];
            globalThis.setTimeout = /** @type {any} */ ((cb, ms) => {
                ctorDelays.push(ms);
                return origSetTimeout(cb, ms);
            });
            await fn();
            assert.deepEqual(ctorDelays, [0], `${label}: new MessageChannel() throw must fall back to setTimeout(..., 0)`);

            // 4. ch.port2.postMessage() throws -> closes ports, clears handler, falls back to setTimeout(..., 0)
            /** @type {Array<{ p1Closed: boolean, p2Closed: boolean, handlerCleared: boolean }>} */
            const postLogs = [];
            Object.defineProperty(globalThis, 'MessageChannel', {
                configurable: true,
                writable: true,
                value: makeTrackedMc(postLogs, { throwOnPost: true }),
            });
            /** @type {number[]} */
            const postDelays = [];
            globalThis.setTimeout = /** @type {any} */ ((cb, ms) => {
                postDelays.push(ms);
                return origSetTimeout(cb, ms);
            });
            await fn();
            assert.equal(postLogs.length, 1);
            assert.equal(postLogs[0].handlerCleared, true, `${label}: port1.onmessage must be cleared when postMessage throws`);
            assert.equal(postLogs[0].p1Closed && postLogs[0].p2Closed, true, `${label}: ports must be closed when postMessage throws`);
            assert.deepEqual(postDelays, [0], `${label}: port2.postMessage throw must fall back to setTimeout(..., 0)`);
        }

        // Also verify emitted _stYield in frontend-render-patch.mjs handles rejected scheduler.yield & postMessage throw
        const feDir = makeTempDir('st-v13-fe-err-');
        try {
            const scriptAbs = path.join(feDir, 'public/script.js');
            fs.mkdirSync(path.dirname(scriptAbs), { recursive: true });
            fs.writeFileSync(scriptAbs, [
                'export async function redisplayChat({ targetChat = chat, startIndex = 0 } = {}) {',
                '    if (messages.length > 0) {',
                '        const newMessageElements = messages.map((message, offset) => {',
                '            const i = startIndex + offset;',
                '            const messageElement = updateMessageElement(message, { messageId: i });',
                '',
                '            return messageElement[0];',
                '        });',
                '    }',
                '}',
            ].join('\n'), 'utf8');
            const backup = new BackupSession(feDir, 'default-user', ['patch_frontend_render_perf']);
            await applyFrontendRenderPatch({
                stPath: feDir,
                selected: new Set(['patch_frontend_render_perf']),
                backup,
                results: [],
                incompatibleFiles: [],
                recordHookOutcome: () => {},
            });
            const patched = fs.readFileSync(scriptAbs, 'utf8');
            const match = patched.match(/const _stYieldFallback = [\s\S]*?return _stYieldFallback\(\);\s*\};/);
            assert.ok(match, 'Expected _stYieldFallback + _stYield snippet in patched script.js');
            const makeYield = new Function('scheduler', 'MessageChannel', 'setTimeout', `${match[0]}\nreturn _stYield;`);

            /** @type {Array<{ p1Closed: boolean, p2Closed: boolean, handlerCleared: boolean }>} */
            const feLogs = [];
            /** @type {number[]} */
            const feDelays = [];
            const feYield = makeYield(
                { yield: () => Promise.reject(new Error('abort')) },
                makeTrackedMc(feLogs, { throwOnPost: true }),
                (cb, ms) => { feDelays.push(ms); return origSetTimeout(cb, ms); },
            );
            await feYield();
            assert.equal(feLogs.length, 1);
            assert.equal(feLogs[0].p1Closed && feLogs[0].p2Closed && feLogs[0].handlerCleared, true);
            assert.deepEqual(feDelays, [0]);
        } finally {
            fs.rmSync(feDir, { recursive: true, force: true });
        }
    } finally {
        restoreGlobals();
    }
});

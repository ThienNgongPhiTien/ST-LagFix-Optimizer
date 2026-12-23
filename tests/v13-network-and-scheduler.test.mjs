// @ts-check
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { PLUGIN_ROUTES } from '../modules/shared-constants.mjs';
import { updateConfigYamlText } from '../modules/patches/config-and-settings.mjs';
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

        // Runtime semantics check with ST_LAGFIX_DISABLE_KEEPALIVE=1 vs unset
        const match = patched.match(/const _stKeepAliveAgentV13[\s\S]*?timeout: 45000 \}\s*: \{ keepAlive: false \};/);
        assert.ok(match, 'Expected Keep-Alive options snippet in patched server-main.js');
        const evalOpts = new Function('cliArgs', 'process', `${match[0]}\nreturn _stKeepAliveOptsV13;`);
        const onOpts = evalOpts({ enableKeepAlive: false }, { env: {} });
        assert.equal(onOpts.keepAlive, true);
        assert.equal(onOpts.keepAliveMsecs, 30000);
        assert.equal(onOpts.maxFreeSockets, 16);
        assert.equal(onOpts.timeout, 45000);

        const offOpts = evalOpts({ enableKeepAlive: true }, { env: { ST_LAGFIX_DISABLE_KEEPALIVE: '1' } });
        assert.equal(offOpts.keepAlive, false);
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

    // Non-JSON 404 (enableServerPlugins: false) silently disables further calls
    let calls404 = 0;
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
        assert.equal(globalThis.__ST_V10_PLUGIN_AVAIL__, false);

        nowMs += 60_000;
        emitInput();
        await flushTimer();
        assert.equal(calls404, 1);
    } finally {
        handle404.destroy();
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

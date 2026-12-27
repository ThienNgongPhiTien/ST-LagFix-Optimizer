// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import EventEmitter from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { CORE_PATCH_SIDECARS } from '../modules/core-patch-specs.mjs';
import { PLUGIN_ROUTES } from '../modules/shared-constants.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function createMockRouter() {
    /** @type {Map<string, Function>} */
    const getRoutes = new Map();
    /** @type {Map<string, Function>} */
    const postRoutes = new Map();
    return {
        getRoutes,
        postRoutes,
        get(routePath, handler) {
            getRoutes.set(routePath, handler);
        },
        post(routePath, handler) {
            postRoutes.set(routePath, handler);
        },
    };
}

function createMockReq({
    method = 'GET',
    url = '/',
    headers = {},
    query = {},
    body = undefined,
    remoteAddress = '127.0.0.1',
    user = undefined,
    csrfToken = undefined,
} = {}) {
    const req = /** @type {any} */ (new EventEmitter());
    req.method = method;
    req.url = url;
    /** @type {Record<string, any>} */
    const normHeaders = {};
    for (const [k, v] of Object.entries(headers)) {
        normHeaders[k.toLowerCase()] = v;
    }
    req.headers = normHeaders;
    req.query = query;
    req.body = body;
    req.ip = remoteAddress;
    req.user = user;
    if (csrfToken) req.csrfToken = csrfToken;
    const socketCalls = { timeout: null, noDelay: null, keepAlive: null };
    req.socket = {
        remoteAddress,
        localPort: 8000,
        setTimeout(v) { socketCalls.timeout = v; },
        setNoDelay(v) { socketCalls.noDelay = v; },
        setKeepAlive(enable, delay) { socketCalls.keepAlive = [enable, delay]; },
    };
    req._socketCalls = socketCalls;
    return req;
}

function createMockRes() {
    const res = /** @type {any} */ (new EventEmitter());
    /** @type {Map<string, any>} */
    const headers = new Map();
    /** @type {Array<string | Buffer>} */
    const chunks = [];
    res.statusCode = 200;
    res.writableEnded = false;
    res.destroyed = false;
    res.writableLength = 0;
    res.flushed = false;
    res.jsonBody = undefined;
    res.headersMap = headers;
    res.chunks = chunks;
    res.setHeader = (name, val) => {
        headers.set(String(name).toLowerCase(), val);
    };
    res.getHeader = (name) => headers.get(String(name).toLowerCase());
    res.flushHeaders = () => {
        res.flushed = true;
    };
    res.status = (code) => {
        res.statusCode = code;
        return res;
    };
    res.json = (obj) => {
        res.jsonBody = obj;
        res.writableEnded = true;
        chunks.push(JSON.stringify(obj));
        res.emit('finish');
        return res;
    };
    res.write = (chunk) => {
        chunks.push(chunk);
        return true;
    };
    res.end = (chunk) => {
        if (chunk !== undefined) chunks.push(chunk);
        res.writableEnded = true;
        res.emit('finish');
        res.emit('close');
        return res;
    };
    res.getText = () => chunks.map((c) => (Buffer.isBuffer(c) ? c.toString('utf8') : String(c))).join('');
    res.getBuffer = () => Buffer.concat(chunks.map((c) => (Buffer.isBuffer(c) ? c : Buffer.from(String(c), 'utf8'))));
    return res;
}

function extractCookieValue(res, cookieName) {
    const raw = res.getHeader('set-cookie');
    const list = Array.isArray(raw) ? raw : (raw ? [String(raw)] : []);
    for (const item of list) {
        const prefix = `${cookieName}=`;
        if (item.startsWith(prefix)) {
            const endIdx = item.indexOf(';');
            return {
                raw: item,
                value: item.slice(prefix.length, endIdx === -1 ? item.length : endIdx),
            };
        }
    }
    return null;
}

function makePngBuffer(extraBytes = 16) {
    const header = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    return Buffer.concat([header, Buffer.alloc(extraBytes, 0x2a)]);
}

function makeJpegBuffer(extraBytes = 16) {
    const header = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
    return Buffer.concat([header, Buffer.alloc(extraBytes, 0x11)]);
}

function makeWebpBuffer(extraBytes = 16) {
    const header = Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 ', 'latin1');
    return Buffer.concat([header, Buffer.alloc(extraBytes, 0x33)]);
}

function makeGifBuffer(extraBytes = 16) {
    const header = Buffer.from('GIF89a', 'latin1');
    return Buffer.concat([header, Buffer.alloc(extraBytes, 0x44)]);
}

test('V15.0-1: Companion relay exports, flat route contracts, sidecar spec & zero-disk/zero-log invariants', async () => {
    const relayMod = await import('../templates/st-companion-relay.mjs');
    const expectedRoutes = [
        'lite',
        'lite-pair',
        'lite-stream',
        'lite-cmd',
        'lite-media',
        'lite-host-register',
        'lite-host-events',
        'lite-host-state',
        'lite-host-delta',
        'lite-host-media',
        'lite-host-rotate',
        'lite-host-revoke',
    ];
    assert.deepEqual([...relayMod.LITE_COMPANION_ROUTES], expectedRoutes);
    assert.equal(typeof relayMod.createCompanionRelay, 'function');

    const pluginRouteValues = Object.values(PLUGIN_ROUTES);
    for (const slug of expectedRoutes) {
        assert.match(slug, /^[a-z0-9-]+$/);
        assert.ok(
            pluginRouteValues.includes(`/api/plugins/st-lagfix-server/${slug}`),
            `PLUGIN_ROUTES missing /api/plugins/st-lagfix-server/${slug}`,
        );
    }

    const pluginSidecars = CORE_PATCH_SIDECARS.patch_v10_server_plugin;
    assert.ok(
        pluginSidecars.some(([tpl, dst]) => tpl === 'templates/st-companion-relay.mjs' && dst === 'plugins/st-lagfix-server/st-companion-relay.mjs'),
        'CORE_PATCH_SIDECARS.patch_v10_server_plugin must deploy st-companion-relay.mjs',
    );

    const relaySrc = fs.readFileSync(path.join(REPO_ROOT, 'templates/st-companion-relay.mjs'), 'utf8');
    assert.ok(relaySrc.startsWith('// @ts-check'), 'st-companion-relay.mjs must start with // @ts-check');
    assert.ok(relaySrc.includes('PolyForm Strict License 1.0.0'), 'Missing PolyForm license header');
    assert.equal(/writeFile/i.test(relaySrc), false, 'Relay must never touch disk via writeFile*');
    assert.equal(/node:fs/.test(relaySrc), false, 'Relay must be pure in-memory with zero node:fs imports');
    assert.equal(/console\.(?:log|info|warn|error|debug)/.test(relaySrc), false, 'Relay must never console-log sensitive state');
    assert.equal(relaySrc.includes('pendingCmds'), false, 'Relay must not keep dead pendingCmds state');
    assert.equal(/__ST_[A-Z0-9_]+__/.test(relaySrc), false, 'Relay must not introduce undeclared __ST_*__ globals');
});

test('V15.0-2: GET /lite emits strict per-request nonce CSP, calls req.csrfToken(), and supports custom renderer', async () => {
    const { createCompanionRelay } = await import('../templates/st-companion-relay.mjs');
    const router = createMockRouter();
    const relay = createCompanionRelay({ version: '15.0.0' });
    relay.mount(router);

    try {
        const handler = router.getRoutes.get('/lite');
        assert.ok(handler, 'GET /lite must be mounted');

        let csrfCalls = 0;
        const req1 = createMockReq({
            remoteAddress: '192.168.1.50',
            csrfToken: () => { csrfCalls++; return 'tok-1'; },
        });
        const res1 = createMockRes();
        await handler(req1, res1);

        assert.equal(csrfCalls, 1, 'GET /lite must invoke req.csrfToken() when present');
        assert.equal(res1.statusCode, 200);
        assert.equal(res1.getHeader('content-type'), 'text/html; charset=utf-8');
        assert.equal(res1.getHeader('cache-control'), 'no-store');
        assert.equal(res1.getHeader('x-content-type-options'), 'nosniff');

        const csp1 = String(res1.getHeader('content-security-policy') || '');
        const nonceMatch1 = csp1.match(/script-src 'nonce-([A-Za-z0-9+/=]+)'/);
        assert.ok(nonceMatch1, `CSP missing script-src nonce: ${csp1}`);
        const nonce1 = nonceMatch1[1];
        assert.equal(Buffer.from(nonce1, 'base64').length, 16, 'Nonce must be 128-bit base64');
        assert.equal(
            csp1,
            `default-src 'none'; script-src 'nonce-${nonce1}'; style-src 'nonce-${nonce1}' 'unsafe-inline'; img-src 'self' https: data: blob:; connect-src 'self'; font-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
        );
        assert.ok(res1.getText().includes(`<script nonce="${nonce1}">`), 'Fallback HTML must embed matching script nonce');
        assert.equal(/__ST_[A-Z0-9_]+__/.test(res1.getText()), false, 'Fallback HTML must not emit __ST_*__ globals');

        const res2 = createMockRes();
        await handler(createMockReq({ remoteAddress: '192.168.1.50' }), res2);
        const csp2 = String(res2.getHeader('content-security-policy') || '');
        assert.notEqual(csp1, csp2, 'Each GET /lite request must generate a fresh nonce');
    } finally {
        relay.dispose();
    }

    // Fallback page escapes '<' inside inline script literal to prevent </script> breakout
    const routerXss = createMockRouter();
    const xssRelay = createCompanionRelay({ version: '15.0.0</script><img src=x>' });
    xssRelay.mount(routerXss);
    try {
        const resXss = createMockRes();
        await routerXss.getRoutes.get('/lite')(createMockReq({ remoteAddress: '192.168.1.50' }), resXss);
        const html = resXss.getText();
        assert.equal(html.includes('15.0.0</script>'), false, 'Inline script must escape < as \\u003c');
        assert.ok(html.includes('\\u003c/script>'), 'Inline script must emit escaped \\u003c');
    } finally {
        xssRelay.dispose();
    }

    const routerCustom = createMockRouter();
    const customRelay = createCompanionRelay({
        version: '15.0.0-rc',
        renderLitePage: ({ nonce, version }) => `<html><script nonce="${nonce}">/*${version}*/</script></html>`,
    });
    customRelay.mount(routerCustom);
    try {
        const res = createMockRes();
        await routerCustom.getRoutes.get('/lite')(createMockReq({ remoteAddress: '192.168.1.50' }), res);
        assert.equal(res.statusCode, 200);
        assert.ok(res.getText().includes('/*15.0.0-rc*/'));
    } finally {
        customRelay.dispose();
    }
});

test('V15.0-3: Host register, loopback enforcement, host superseding, SSE headers, rotate & revoke', async () => {
    const { createCompanionRelay } = await import('../templates/st-companion-relay.mjs');
    let now = 1_700_000_000_000;
    const router = createMockRouter();
    const relay = createCompanionRelay({ nowFn: () => now });
    relay.mount(router);

    try {
        // Non-loopback and proxy-forwarded host register must return 403
        const resLan = createMockRes();
        await router.postRoutes.get('/lite-host-register')(createMockReq({ method: 'POST', remoteAddress: '192.168.1.99' }), resLan);
        assert.equal(resLan.statusCode, 403);

        const resProxy = createMockRes();
        await router.postRoutes.get('/lite-host-register')(
            createMockReq({ method: 'POST', remoteAddress: '127.0.0.1', headers: { 'X-Forwarded-For': '10.0.0.5' } }),
            resProxy,
        );
        assert.equal(resProxy.statusCode, 403);

        // Register Host 1 on loopback
        const regRes1 = createMockRes();
        await router.postRoutes.get('/lite-host-register')(
            createMockReq({ method: 'POST', remoteAddress: '127.0.0.1', body: { pinRequired: false } }),
            regRes1,
        );
        assert.equal(regRes1.statusCode, 200);
        assert.equal(regRes1.jsonBody.ok, true);
        assert.match(regRes1.jsonBody.pin, /^\d{6}$/);
        assert.equal(regRes1.jsonBody.pinRequired, false);
        assert.equal(regRes1.jsonBody.epoch, 1);
        assert.equal(regRes1.jsonBody.clientCount, 0);
        assert.equal(regRes1.jsonBody.expiresAt, now + 5 * 60 * 1000);

        const hostCookie1 = extractCookieValue(regRes1, 'st_lf_host');
        assert.ok(hostCookie1, 'Host register must set st_lf_host cookie');
        assert.ok(hostCookie1.raw.includes('HttpOnly'));
        assert.ok(hostCookie1.raw.includes('SameSite=Strict'));
        assert.ok(hostCookie1.raw.includes('Path=/api/plugins/st-lagfix-server'));
        assert.ok(hostCookie1.raw.includes('Max-Age=43200'));
        assert.equal(/;\s*Secure\b/i.test(hostCookie1.raw), false, 'LAN cookie must NOT include Secure flag');

        // Open Host 1 SSE
        const hostEvtReq1 = createMockReq({
            remoteAddress: '127.0.0.1',
            headers: { Cookie: `st_lf_host=${hostCookie1.value}` },
        });
        const hostEvtRes1 = createMockRes();
        await router.getRoutes.get('/lite-host-events')(hostEvtReq1, hostEvtRes1);

        assert.equal(hostEvtRes1.getHeader('content-type'), 'text/event-stream; charset=utf-8');
        assert.equal(hostEvtRes1.getHeader('cache-control'), 'no-cache, no-store, no-transform');
        assert.equal(hostEvtRes1.getHeader('connection'), 'keep-alive');
        assert.equal(hostEvtRes1.getHeader('x-accel-buffering'), 'no');
        assert.equal(hostEvtRes1.getHeader('x-content-type-options'), 'nosniff');
        assert.equal(hostEvtReq1._socketCalls.timeout, 0);
        assert.equal(hostEvtReq1._socketCalls.noDelay, true);
        assert.deepEqual(hostEvtReq1._socketCalls.keepAlive, [true, 15000]);
        assert.equal(hostEvtRes1.flushed, true);
        assert.ok(hostEvtRes1.getText().includes('retry: 2500\n\n'));
        assert.ok(hostEvtRes1.getText().includes('event: clients\ndata: {"count":0}\n\n'));

        // Supersede Host 1 with Host 2
        const regRes2 = createMockRes();
        await router.postRoutes.get('/lite-host-register')(
            createMockReq({ method: 'POST', remoteAddress: '::1', body: {} }),
            regRes2,
        );
        assert.equal(regRes2.statusCode, 200);
        assert.ok(hostEvtRes1.getText().includes('event: host_replaced'), 'Superseded Host SSE must receive host_replaced');
        assert.equal(hostEvtRes1.writableEnded, true, 'Superseded Host SSE must be closed');

        const hostCookie2 = extractCookieValue(regRes2, 'st_lf_host');
        assert.ok(hostCookie2);
        assert.notEqual(hostCookie2.value, hostCookie1.value);

        // Old host cookie is rejected
        const oldRotateRes = createMockRes();
        await router.postRoutes.get('/lite-host-rotate')(
            createMockReq({ method: 'POST', remoteAddress: '127.0.0.1', headers: { Cookie: `st_lf_host=${hostCookie1.value}` }, body: {} }),
            oldRotateRes,
        );
        assert.equal(oldRotateRes.statusCode, 401);

        // Rotate with new host cookie
        now += 1000;
        const rotRes = createMockRes();
        await router.postRoutes.get('/lite-host-rotate')(
            createMockReq({
                method: 'POST',
                remoteAddress: '127.0.0.1',
                headers: { Cookie: `st_lf_host=${hostCookie2.value}` },
                body: { pinRequired: true },
            }),
            rotRes,
        );
        assert.equal(rotRes.statusCode, 200);
        assert.equal(rotRes.jsonBody.ok, true);
        assert.equal(rotRes.jsonBody.pinRequired, true);
        assert.notEqual(rotRes.jsonBody.pairToken, regRes2.jsonBody.pairToken);

        // Pair a client with rotated token + pin
        const pairRes = createMockRes();
        await router.postRoutes.get('/lite-pair')(
            createMockReq({
                method: 'POST',
                remoteAddress: '192.168.1.77',
                body: { pairToken: rotRes.jsonBody.pairToken, pin: rotRes.jsonBody.pin },
            }),
            pairRes,
        );
        assert.equal(pairRes.statusCode, 200);
        const clientCookie = extractCookieValue(pairRes, 'st_lf_comp');
        assert.ok(clientCookie);
        assert.equal(/;\s*Secure\b/i.test(clientCookie.raw), false, 'Client cookie must NOT include Secure flag');

        // Open client stream
        const streamReq = createMockReq({
            remoteAddress: '192.168.1.77',
            headers: { Cookie: `st_lf_comp=${clientCookie.value}` },
        });
        const streamRes = createMockRes();
        await router.getRoutes.get('/lite-stream')(streamReq, streamRes);
        assert.equal(streamRes.writableEnded, false);

        // Revoke room -> bumps epoch, sends event: revoked, closes client SSE, invalidates client cookie
        const revRes = createMockRes();
        await router.postRoutes.get('/lite-host-revoke')(
            createMockReq({
                method: 'POST',
                remoteAddress: '127.0.0.1',
                headers: { Cookie: `st_lf_host=${hostCookie2.value}` },
                body: {},
            }),
            revRes,
        );
        assert.equal(revRes.statusCode, 200);
        assert.equal(revRes.jsonBody.epoch, 2);
        assert.ok(streamRes.getText().includes('event: revoked\ndata: {"reason":"revoked"}\n\n'));
        assert.equal(streamRes.writableEnded, true);

        const afterRevokeStream = createMockRes();
        await router.getRoutes.get('/lite-stream')(
            createMockReq({ remoteAddress: '192.168.1.77', headers: { Cookie: `st_lf_comp=${clientCookie.value}` } }),
            afterRevokeStream,
        );
        assert.equal(afterRevokeStream.statusCode, 401);
    } finally {
        relay.dispose();
    }
});

test('V15.0-4: POST /lite-pair enforces TTL, per-IP 5/60s rate limit with Retry-After, and burns PIN+pairToken at 5 room failures', async () => {
    const { createCompanionRelay } = await import('../templates/st-companion-relay.mjs');
    let now = 1_700_000_000_000;
    const router = createMockRouter();
    const relay = createCompanionRelay({ nowFn: () => now });
    relay.mount(router);

    try {
        const regRes = createMockRes();
        await router.postRoutes.get('/lite-host-register')(
            createMockReq({ method: 'POST', remoteAddress: '127.0.0.1', body: { pinRequired: true } }),
            regRes,
        );
        const { pairToken, pin } = regRes.jsonBody;
        const wrongPin = pin === '000000' ? '999999' : '000000';

        // Missing/empty PIN returns 401 PIN_REQUIRED without burning PIN tries or IP rate-limit slots
        for (let i = 0; i < 6; i++) {
            const needPinRes = createMockRes();
            await router.postRoutes.get('/lite-pair')(
                createMockReq({
                    method: 'POST',
                    remoteAddress: '192.168.1.9',
                    body: { pairToken },
                }),
                needPinRes,
            );
            assert.equal(needPinRes.statusCode, 401);
            assert.equal(needPinRes.jsonBody.error, 'PIN_REQUIRED');
            assert.equal(needPinRes.jsonBody.pinRequired, true);
        }

        // 5 failed non-empty PIN attempts across 5 different IPs -> burns & rotates room PIN + pairToken!
        for (let i = 0; i < 5; i++) {
            const r = createMockRes();
            await router.postRoutes.get('/lite-pair')(
                createMockReq({
                    method: 'POST',
                    remoteAddress: `192.168.1.${10 + i}`,
                    body: { pairToken, pin: wrongPin },
                }),
                r,
            );
            assert.equal(r.statusCode, 401);
            assert.equal(r.jsonBody.error, 'Invalid PIN');
            assert.equal(r.jsonBody.pinRequired, true);
        }

        // Now even the ORIGINAL valid pairToken + original valid PIN from a fresh IP MUST fail because room burned & rotated them
        const burnedRes = createMockRes();
        await router.postRoutes.get('/lite-pair')(
            createMockReq({
                method: 'POST',
                remoteAddress: '192.168.1.99',
                body: { pairToken, pin },
            }),
            burnedRes,
        );
        assert.equal(burnedRes.statusCode, 401, 'Old pairToken/PIN must be burned after 5 room PIN failures');

        // Re-register to test per-IP 5/60s rate limit & TTL expiry
        const reg2 = createMockRes();
        await router.postRoutes.get('/lite-host-register')(
            createMockReq({ method: 'POST', remoteAddress: '127.0.0.1', body: { pinRequired: false } }),
            reg2,
        );
        const token2 = reg2.jsonBody.pairToken;

        for (let i = 0; i < 5; i++) {
            const r = createMockRes();
            await router.postRoutes.get('/lite-pair')(
                createMockReq({ method: 'POST', remoteAddress: '192.168.1.200', body: { pairToken: 'bad-token' } }),
                r,
            );
            assert.equal(r.statusCode, 401);
        }
        const limitedRes = createMockRes();
        await router.postRoutes.get('/lite-pair')(
            createMockReq({ method: 'POST', remoteAddress: '192.168.1.200', body: { pairToken: token2 } }),
            limitedRes,
        );
        assert.equal(limitedRes.statusCode, 429);
        assert.ok(Number(limitedRes.getHeader('retry-after')) >= 1);

        // Advance past 60s window -> rate limit lifts, still before 5m TTL
        now += 61_000;
        const okRes = createMockRes();
        await router.postRoutes.get('/lite-pair')(
            createMockReq({ method: 'POST', remoteAddress: '192.168.1.200', body: { pairToken: token2 } }),
            okRes,
        );
        assert.equal(okRes.statusCode, 200);

        // Advance past 5-min TTL -> pairToken expires
        now += 5 * 60 * 1000;
        const expRes = createMockRes();
        await router.postRoutes.get('/lite-pair')(
            createMockReq({ method: 'POST', remoteAddress: '192.168.1.201', body: { pairToken: token2 } }),
            expRes,
        );
        assert.equal(expRes.statusCode, 401);
    } finally {
        relay.dispose();
    }
});

test('V15.0-5: Stream max-4 eviction, snapshot/delta ring buffer, Last-Event-ID replay, backpressure & size caps', async () => {
    const { createCompanionRelay } = await import('../templates/st-companion-relay.mjs');
    let now = 1_700_000_000_000;
    const router = createMockRouter();
    const relay = createCompanionRelay({ nowFn: () => now });
    relay.mount(router);

    try {
        const reg = createMockRes();
        await router.postRoutes.get('/lite-host-register')(
            createMockReq({ method: 'POST', remoteAddress: '127.0.0.1', body: {} }),
            reg,
        );
        const hostCookie = extractCookieValue(reg, 'st_lf_host').value;
        const hostSseRes = createMockRes();
        await router.getRoutes.get('/lite-host-events')(
            createMockReq({ remoteAddress: '127.0.0.1', headers: { Cookie: `st_lf_host=${hostCookie}` } }),
            hostSseRes,
        );

        // Pair 5 distinct clients and open streams -> 5th must evict 1st (stalest)
        const clients = [];
        for (let i = 0; i < 5; i++) {
            now += 100;
            const p = createMockRes();
            await router.postRoutes.get('/lite-pair')(
                createMockReq({ method: 'POST', remoteAddress: `192.168.1.${20 + i}`, body: { pairToken: reg.jsonBody.pairToken } }),
                p,
            );
            const cCookie = extractCookieValue(p, 'st_lf_comp').value;
            const sReq = createMockReq({ remoteAddress: `192.168.1.${20 + i}`, headers: { Cookie: `st_lf_comp=${cCookie}` } });
            const sRes = createMockRes();
            await router.getRoutes.get('/lite-stream')(sReq, sRes);
            clients.push({ cookie: cCookie, req: sReq, res: sRes });
        }

        assert.equal(clients[0].res.writableEnded, true, '1st stalest client must be evicted when 5th connects');
        assert.equal(clients[4].res.writableEnded, false);
        assert.equal(relay.getStats().activeClientCount, 4);

        // Oversized state (> 2 MB) & oversized snapshot (> 1.5 MB) -> 413
        const bigStateRes = createMockRes();
        await router.postRoutes.get('/lite-host-state')(
            createMockReq({
                method: 'POST',
                remoteAddress: '127.0.0.1',
                headers: { Cookie: `st_lf_host=${hostCookie}` },
                body: { kind: 'snapshot', blob: 'x'.repeat(2 * 1024 * 1024 + 64) },
            }),
            bigStateRes,
        );
        assert.equal(bigStateRes.statusCode, 413);

        const bigSnapRes = createMockRes();
        await router.postRoutes.get('/lite-host-state')(
            createMockReq({
                method: 'POST',
                remoteAddress: '127.0.0.1',
                headers: { Cookie: `st_lf_host=${hostCookie}` },
                body: { kind: 'snapshot', blob: 'y'.repeat(1_600_000) },
            }),
            bigSnapRes,
        );
        assert.equal(bigSnapRes.statusCode, 413);

        // Valid snapshot
        const snapRes = createMockRes();
        await router.postRoutes.get('/lite-host-state')(
            createMockReq({
                method: 'POST',
                remoteAddress: '127.0.0.1',
                headers: { Cookie: `st_lf_host=${hostCookie}` },
                body: { kind: 'snapshot', chatName: 'Demo', messages: [{ id: 0, mes: 'Hi' }] },
            }),
            snapRes,
        );
        assert.equal(snapRes.statusCode, 200);
        const snapSeq = snapRes.jsonBody.seq;

        // Oversized delta (> 256 KB) -> 413
        const bigDeltaRes = createMockRes();
        await router.postRoutes.get('/lite-host-delta')(
            createMockReq({
                method: 'POST',
                remoteAddress: '127.0.0.1',
                headers: { Cookie: `st_lf_host=${hostCookie}` },
                body: { text: 'z'.repeat(260 * 1024) },
            }),
            bigDeltaRes,
        );
        assert.equal(bigDeltaRes.statusCode, 413);

        // Mark client[1] as backpressured (> 256 KB writableLength)
        clients[1].res.writableLength = 300 * 1024;
        const beforeBackpressureLen = clients[1].res.chunks.length;

        const d1 = createMockRes();
        await router.postRoutes.get('/lite-host-delta')(
            createMockReq({ method: 'POST', remoteAddress: '127.0.0.1', headers: { Cookie: `st_lf_host=${hostCookie}` }, body: { chunk: 'A' } }),
            d1,
        );
        assert.equal(d1.statusCode, 200);
        const d2 = createMockRes();
        await router.postRoutes.get('/lite-host-delta')(
            createMockReq({ method: 'POST', remoteAddress: '127.0.0.1', headers: { Cookie: `st_lf_host=${hostCookie}` }, body: { chunk: 'B' } }),
            d2,
        );
        assert.equal(d2.statusCode, 200);

        assert.equal(clients[1].res.chunks.length, beforeBackpressureLen, 'Backpressured client must skip intermediate deltas');
        assert.ok(clients[2].res.getText().includes('"chunk":"B"'));

        // Reconnect with Last-Event-ID pointing to d1 -> replays ONLY d2 (no snapshot)
        const reconRes = createMockRes();
        await router.getRoutes.get('/lite-stream')(
            createMockReq({
                remoteAddress: '192.168.1.24',
                headers: {
                    Cookie: `st_lf_comp=${clients[4].cookie}`,
                    'Last-Event-ID': d1.jsonBody.id,
                },
            }),
            reconRes,
        );
        const reconText = reconRes.getText();
        assert.equal(reconText.includes('event: snapshot'), false, 'Incremental Last-Event-ID replay must not re-send full snapshot');
        assert.equal(reconText.includes('"chunk":"A"'), false);
        assert.ok(reconText.includes('"chunk":"B"'));

        // Push 35 more deltas to roll over the 32-entry ring buffer -> old Last-Event-ID falls back to snapshot
        for (let i = 0; i < 35; i++) {
            const dr = createMockRes();
            await router.postRoutes.get('/lite-host-delta')(
                createMockReq({ method: 'POST', remoteAddress: '127.0.0.1', headers: { Cookie: `st_lf_host=${hostCookie}` }, body: { n: i } }),
                dr,
            );
            assert.equal(dr.statusCode, 200);
        }
        const staleReconRes = createMockRes();
        await router.getRoutes.get('/lite-stream')(
            createMockReq({
                remoteAddress: '192.168.1.24',
                headers: {
                    Cookie: `st_lf_comp=${clients[4].cookie}`,
                    'Last-Event-ID': `1:${snapSeq}`,
                },
            }),
            staleReconRes,
        );
        assert.ok(staleReconRes.getText().includes('event: snapshot'), 'Stale Last-Event-ID outside ring buffer must fall back to snapshot');

        // Future/corrupted Last-Event-ID (parsedSeq > room.seq) must fall back to snapshot
        const futureReconRes = createMockRes();
        await router.getRoutes.get('/lite-stream')(
            createMockReq({
                remoteAddress: '192.168.1.24',
                headers: {
                    Cookie: `st_lf_comp=${clients[4].cookie}`,
                    'Last-Event-ID': '1:99999',
                },
            }),
            futureReconRes,
        );
        assert.ok(futureReconRes.getText().includes('event: snapshot'), 'Future Last-Event-ID > room.seq must fall back to snapshot');
    } finally {
        relay.dispose();
    }
});

test('V15.0-6: POST /lite-cmd validates allowlist, 64 KB cap, Host SSE delivery & 45s liveness expiry', async () => {
    const { createCompanionRelay } = await import('../templates/st-companion-relay.mjs');
    let now = 1_700_000_000_000;
    const router = createMockRouter();
    const relay = createCompanionRelay({ nowFn: () => now });
    relay.mount(router);

    try {
        const reg = createMockRes();
        await router.postRoutes.get('/lite-host-register')(
            createMockReq({ method: 'POST', remoteAddress: '127.0.0.1', body: {} }),
            reg,
        );
        const hostCookie = extractCookieValue(reg, 'st_lf_host').value;
        const pair = createMockRes();
        await router.postRoutes.get('/lite-pair')(
            createMockReq({ method: 'POST', remoteAddress: '192.168.1.30', body: { pairToken: reg.jsonBody.pairToken } }),
            pair,
        );
        const clientCookie = extractCookieValue(pair, 'st_lf_comp').value;

        // Host SSE not open yet -> 503 HOST_OFFLINE
        const offlineRes = createMockRes();
        await router.postRoutes.get('/lite-cmd')(
            createMockReq({
                method: 'POST',
                remoteAddress: '192.168.1.30',
                headers: { Cookie: `st_lf_comp=${clientCookie}` },
                body: { type: 'ping' },
            }),
            offlineRes,
        );
        assert.equal(offlineRes.statusCode, 503);
        assert.equal(offlineRes.jsonBody.error, 'HOST_OFFLINE');

        // Open Host SSE
        const hostSseRes = createMockRes();
        await router.getRoutes.get('/lite-host-events')(
            createMockReq({ remoteAddress: '127.0.0.1', headers: { Cookie: `st_lf_host=${hostCookie}` } }),
            hostSseRes,
        );

        // Disallowed command type -> 400
        const badCmdRes = createMockRes();
        await router.postRoutes.get('/lite-cmd')(
            createMockReq({
                method: 'POST',
                remoteAddress: '192.168.1.30',
                headers: { Cookie: `st_lf_comp=${clientCookie}` },
                body: { type: 'eval_js', payload: 'alert(1)' },
            }),
            badCmdRes,
        );
        assert.equal(badCmdRes.statusCode, 400);

        // Oversized command (> 64 KB) -> 413
        const bigCmdRes = createMockRes();
        await router.postRoutes.get('/lite-cmd')(
            createMockReq({
                method: 'POST',
                remoteAddress: '192.168.1.30',
                headers: { Cookie: `st_lf_comp=${clientCookie}` },
                body: { type: 'send', payload: { text: 'a'.repeat(70 * 1024) } },
            }),
            bigCmdRes,
        );
        assert.equal(bigCmdRes.statusCode, 413);

        // Valid command -> 202 + delivered immediately to Host SSE
        const okCmdRes = createMockRes();
        await router.postRoutes.get('/lite-cmd')(
            createMockReq({
                method: 'POST',
                remoteAddress: '192.168.1.30',
                headers: { Cookie: `st_lf_comp=${clientCookie}` },
                body: { type: 'send', payload: { text: 'Hello companion' } },
            }),
            okCmdRes,
        );
        assert.equal(okCmdRes.statusCode, 202);
        assert.equal(okCmdRes.jsonBody.ok, true);
        assert.ok(okCmdRes.jsonBody.reqId);
        assert.ok(hostSseRes.getText().includes('event: cmd\n'));
        assert.ok(hostSseRes.getText().includes(okCmdRes.jsonBody.reqId));

        // Advance time > 45s without Host activity -> 503 HOST_OFFLINE
        now += 46_000;
        const staleHostRes = createMockRes();
        await router.postRoutes.get('/lite-cmd')(
            createMockReq({
                method: 'POST',
                remoteAddress: '192.168.1.30',
                headers: { Cookie: `st_lf_comp=${clientCookie}` },
                body: { type: 'ping' },
            }),
            staleHostRes,
        );
        assert.equal(staleHostRes.statusCode, 503);
        assert.equal(staleHostRes.jsonBody.error, 'HOST_OFFLINE');
    } finally {
        relay.dispose();
    }
});

test('V15.0-7: POST /lite-host-media & GET /lite-media validate magic bytes, resize via Jimp, enforce LRU & ETag 304', async () => {
    const { createCompanionRelay } = await import('../templates/st-companion-relay.mjs');
    let jimpResizeCalls = 0;
    const mockJimp = {
        async read() {
            return {
                bitmap: { width: 1600, height: 1200 },
                resize(opts) {
                    assert.ok(opts.w <= 768);
                    jimpResizeCalls++;
                },
                async getBuffer(mime) {
                    assert.equal(mime, 'image/webp');
                    return makeWebpBuffer(500);
                },
            };
        },
    };
    const router = createMockRouter();
    const relay = createCompanionRelay({ loadJimp: async () => mockJimp });
    relay.mount(router);

    try {
        const reg = createMockRes();
        await router.postRoutes.get('/lite-host-register')(
            createMockReq({ method: 'POST', remoteAddress: '127.0.0.1', body: {} }),
            reg,
        );
        const hostCookie = extractCookieValue(reg, 'st_lf_host').value;
        const pair = createMockRes();
        await router.postRoutes.get('/lite-pair')(
            createMockReq({ method: 'POST', remoteAddress: '192.168.1.40', body: { pairToken: reg.jsonBody.pairToken } }),
            pair,
        );
        const clientCookie = extractCookieValue(pair, 'st_lf_comp').value;

        // SVG disguised as image/png -> 415
        const svgRes = createMockRes();
        await router.postRoutes.get('/lite-host-media')(
            createMockReq({
                method: 'POST',
                remoteAddress: '127.0.0.1',
                headers: { Cookie: `st_lf_host=${hostCookie}` },
                body: { base64: Buffer.from('<svg onload=alert(1)></svg>').toString('base64'), mime: 'image/png' },
            }),
            svgRes,
        );
        assert.equal(svgRes.statusCode, 415);

        // HTML -> 415
        const htmlRes = createMockRes();
        await router.postRoutes.get('/lite-host-media')(
            createMockReq({
                method: 'POST',
                remoteAddress: '127.0.0.1',
                headers: { Cookie: `st_lf_host=${hostCookie}` },
                body: { base64: Buffer.from('<!doctype html><script>1</script>').toString('base64'), mime: 'image/jpeg' },
            }),
            htmlRes,
        );
        assert.equal(htmlRes.statusCode, 415);

        // > 8 MB decoded -> 413
        const hugeRes = createMockRes();
        await router.postRoutes.get('/lite-host-media')(
            createMockReq({
                method: 'POST',
                remoteAddress: '127.0.0.1',
                headers: { Cookie: `st_lf_host=${hostCookie}` },
                body: { base64: makePngBuffer(8 * 1024 * 1024 + 64).toString('base64'), mime: 'image/png' },
            }),
            hugeRes,
        );
        assert.equal(hugeRes.statusCode, 413);

        // Static > 100 KB PNG -> resized via Jimp to WebP
        const bigStaticPng = makePngBuffer(120 * 1024);
        const upRes = createMockRes();
        await router.postRoutes.get('/lite-host-media')(
            createMockReq({
                method: 'POST',
                remoteAddress: '127.0.0.1',
                headers: { Cookie: `st_lf_host=${hostCookie}` },
                body: { base64: `data:image/png;base64,${bigStaticPng.toString('base64')}` },
            }),
            upRes,
        );
        assert.equal(upRes.statusCode, 200);
        assert.equal(jimpResizeCalls, 1);
        assert.match(upRes.jsonBody.hash, /^[a-f0-9]{32}$/);
        assert.equal(upRes.jsonBody.url, `/api/plugins/st-lagfix-server/lite-media?h=${upRes.jsonBody.hash}`);

        // Animated GIF > 100 KB -> NOT resized via Jimp
        const bigGif = makeGifBuffer(120 * 1024);
        const gifRes = createMockRes();
        await router.postRoutes.get('/lite-host-media')(
            createMockReq({
                method: 'POST',
                remoteAddress: '127.0.0.1',
                headers: { Cookie: `st_lf_host=${hostCookie}` },
                body: { base64: bigGif.toString('base64'), mime: 'image/gif' },
            }),
            gifRes,
        );
        assert.equal(gifRes.statusCode, 200);
        assert.equal(jimpResizeCalls, 1, 'GIF must bypass Jimp resize');

        // GET /lite-media serves bytes + ETag + 304 on If-None-Match
        const getRes = createMockRes();
        await router.getRoutes.get('/lite-media')(
            createMockReq({
                remoteAddress: '192.168.1.40',
                headers: { Cookie: `st_lf_comp=${clientCookie}` },
                query: { h: upRes.jsonBody.hash },
            }),
            getRes,
        );
        assert.equal(getRes.statusCode, 200);
        assert.equal(getRes.getHeader('content-type'), 'image/webp');
        assert.equal(getRes.getHeader('cache-control'), 'private, max-age=3600');
        assert.equal(getRes.getHeader('x-content-type-options'), 'nosniff');
        const etag = getRes.getHeader('etag');
        assert.ok(etag);

        const notModRes = createMockRes();
        await router.getRoutes.get('/lite-media')(
            createMockReq({
                remoteAddress: '192.168.1.40',
                headers: { Cookie: `st_lf_comp=${clientCookie}`, 'If-None-Match': etag },
                query: { h: upRes.jsonBody.hash },
            }),
            notModRes,
        );
        assert.equal(notModRes.statusCode, 304);

        // Invalid hash format -> 400
        const badHashRes = createMockRes();
        await router.getRoutes.get('/lite-media')(
            createMockReq({
                remoteAddress: '192.168.1.40',
                headers: { Cookie: `st_lf_comp=${clientCookie}` },
                query: { h: '../etc/passwd' },
            }),
            badHashRes,
        );
        assert.equal(badHashRes.statusCode, 400);

        // LRU cap: insert 34 unique small JPEGs -> max 32 entries retained, earliest evicted
        const hashes = [];
        for (let i = 0; i < 34; i++) {
            const buf = makeJpegBuffer(32);
            buf[8] = i;
            const r = createMockRes();
            await router.postRoutes.get('/lite-host-media')(
                createMockReq({
                    method: 'POST',
                    remoteAddress: '127.0.0.1',
                    headers: { Cookie: `st_lf_host=${hostCookie}` },
                    body: { base64: buf.toString('base64'), mime: 'image/jpeg' },
                }),
                r,
            );
            assert.equal(r.statusCode, 200);
            hashes.push(r.jsonBody.hash);
        }
        assert.equal(relay.getStats().totalMediaEntries, 32);

        const evictedRes = createMockRes();
        await router.getRoutes.get('/lite-media')(
            createMockReq({
                remoteAddress: '192.168.1.40',
                headers: { Cookie: `st_lf_comp=${clientCookie}` },
                query: { h: hashes[0] },
            }),
            evictedRes,
        );
        assert.equal(evictedRes.statusCode, 404, 'Oldest media entry beyond 32-entry LRU cap must be evicted');
    } finally {
        relay.dispose();
    }
});

test('V15.0-8: Multi-user isolation strictly scopes rooms, sessions, tokens & media per userHandle', async () => {
    const { createCompanionRelay } = await import('../templates/st-companion-relay.mjs');
    const router = createMockRouter();
    const relay = createCompanionRelay({ isMultiUser: true });
    relay.mount(router);

    const userA = { profile: { handle: 'alice' } };
    const userB = { profile: { handle: 'bob' } };

    try {
        // Missing req.user.profile.handle -> 401
        const anonReg = createMockRes();
        await router.postRoutes.get('/lite-host-register')(
            createMockReq({ method: 'POST', remoteAddress: '127.0.0.1', body: {} }),
            anonReg,
        );
        assert.equal(anonReg.statusCode, 401);

        // Register Host A & Host B
        const regA = createMockRes();
        await router.postRoutes.get('/lite-host-register')(
            createMockReq({ method: 'POST', remoteAddress: '127.0.0.1', user: userA, body: {} }),
            regA,
        );
        assert.equal(regA.statusCode, 200);
        const hostCookieA = extractCookieValue(regA, 'st_lf_host').value;

        const regB = createMockRes();
        await router.postRoutes.get('/lite-host-register')(
            createMockReq({ method: 'POST', remoteAddress: '127.0.0.1', user: userB, body: {} }),
            regB,
        );
        assert.equal(regB.statusCode, 200);

        // Bob cannot pair using Alice's pairToken
        const crossPair = createMockRes();
        await router.postRoutes.get('/lite-pair')(
            createMockReq({ method: 'POST', remoteAddress: '192.168.1.60', user: userB, body: { pairToken: regA.jsonBody.pairToken } }),
            crossPair,
        );
        assert.equal(crossPair.statusCode, 401);

        // Pair Alice & Bob in their own rooms
        const pairA = createMockRes();
        await router.postRoutes.get('/lite-pair')(
            createMockReq({ method: 'POST', remoteAddress: '192.168.1.61', user: userA, body: { pairToken: regA.jsonBody.pairToken } }),
            pairA,
        );
        const pairB = createMockRes();
        await router.postRoutes.get('/lite-pair')(
            createMockReq({ method: 'POST', remoteAddress: '192.168.1.62', user: userB, body: { pairToken: regB.jsonBody.pairToken } }),
            pairB,
        );
        const clientCookieA = extractCookieValue(pairA, 'st_lf_comp').value;
        const clientCookieB = extractCookieValue(pairB, 'st_lf_comp').value;

        // Alice uploads media
        const mediaA = createMockRes();
        await router.postRoutes.get('/lite-host-media')(
            createMockReq({
                method: 'POST',
                remoteAddress: '127.0.0.1',
                user: userA,
                headers: { Cookie: `st_lf_host=${hostCookieA}` },
                body: { base64: makePngBuffer(32).toString('base64'), mime: 'image/png' },
            }),
            mediaA,
        );
        assert.equal(mediaA.statusCode, 200);

        // Bob CANNOT read Alice's media even with exact hash
        const bobReadAliceMedia = createMockRes();
        await router.getRoutes.get('/lite-media')(
            createMockReq({
                remoteAddress: '192.168.1.62',
                user: userB,
                headers: { Cookie: `st_lf_comp=${clientCookieB}` },
                query: { h: mediaA.jsonBody.hash },
            }),
            bobReadAliceMedia,
        );
        assert.equal(bobReadAliceMedia.statusCode, 404);

        // Alice's cookie CANNOT be used under Bob's userHandle
        const stolenCookieRes = createMockRes();
        await router.getRoutes.get('/lite-stream')(
            createMockReq({
                remoteAddress: '192.168.1.62',
                user: userB,
                headers: { Cookie: `st_lf_comp=${clientCookieA}` },
            }),
            stolenCookieRes,
        );
        assert.equal(stolenCookieRes.statusCode, 401);
    } finally {
        relay.dispose();
    }
});

test('V15.0-9: st-v10-server-plugin mounts all 12 relay routes, exposes /health routes, /lan-info capability flags & exit() disposes relay', async () => {
    const plugin = await import('../templates/st-v10-server-plugin.mjs');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v150-plugin-'));
    try {
        const router = createMockRouter();
        const ok = await plugin.init(router, {
            serverDirectory: tmpDir,
            enableUserAccounts: true,
            rawIfaces: {
                'Wi-Fi': [
                    { address: '192.168.1.42', netmask: '255.255.255.0', family: 'IPv4', internal: false, cidr: '192.168.1.42/24' },
                ],
            },
        });
        assert.equal(ok, true);

        const healthRes = createMockRes();
        await router.getRoutes.get('/health')(createMockReq(), healthRes);
        assert.equal(healthRes.statusCode, 200);
        for (const slug of [
            '/lite',
            '/lite-pair',
            '/lite-stream',
            '/lite-cmd',
            '/lite-media',
            '/lite-host-register',
            '/lite-host-events',
            '/lite-host-state',
            '/lite-host-delta',
            '/lite-host-media',
            '/lite-host-rotate',
            '/lite-host-revoke',
        ]) {
            assert.ok(healthRes.jsonBody.routes.includes(slug), `/health routes missing ${slug}`);
            assert.ok(
                router.getRoutes.has(slug) || router.postRoutes.has(slug),
                `Router missing mounted companion route ${slug}`,
            );
        }

        const lanRes = createMockRes();
        await router.getRoutes.get('/lan-info')(createMockReq({ remoteAddress: '127.0.0.1' }), lanRes);
        assert.equal(lanRes.statusCode, 200);
        assert.equal(lanRes.jsonBody.companionLiteSupported, true);
        assert.equal(lanRes.jsonBody.enableUserAccounts, true);

        // Open a host SSE then verify plugin.exit() disposes the relay cleanly
        const userA = { profile: { handle: 'alice' } };
        const regRes = createMockRes();
        await router.postRoutes.get('/lite-host-register')(
            createMockReq({ method: 'POST', remoteAddress: '127.0.0.1', user: userA, body: {} }),
            regRes,
        );
        const hostCookie = extractCookieValue(regRes, 'st_lf_host').value;
        const sseRes = createMockRes();
        await router.getRoutes.get('/lite-host-events')(
            createMockReq({ remoteAddress: '127.0.0.1', user: userA, headers: { Cookie: `st_lf_host=${hostCookie}` } }),
            sseRes,
        );
        assert.equal(sseRes.writableEnded, false);

        await plugin.exit();
        assert.equal(sseRes.writableEnded, true, 'plugin.exit() must dispose active companion relay and close SSE streams');
    } finally {
        await plugin.exit();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('V15.0-10: Host heartbeat keeps liveness alive with zero client broadcast & 15-min idle room GC purges abandoned rooms + media LRU', async () => {
    const { createCompanionRelay } = await import('../templates/st-companion-relay.mjs');
    let now = 1_700_000_000_000;
    const router = createMockRouter();
    const relay = createCompanionRelay({ nowFn: () => now });
    relay.mount(router);

    try {
        const reg = createMockRes();
        await router.postRoutes.get('/lite-host-register')(
            createMockReq({ method: 'POST', remoteAddress: '127.0.0.1', body: {} }),
            reg,
        );
        const hostCookie = extractCookieValue(reg, 'st_lf_host').value;

        const hostSseReq = createMockReq({ remoteAddress: '127.0.0.1', headers: { Cookie: `st_lf_host=${hostCookie}` } });
        const hostSseRes = createMockRes();
        await router.getRoutes.get('/lite-host-events')(hostSseReq, hostSseRes);

        const pair = createMockRes();
        await router.postRoutes.get('/lite-pair')(
            createMockReq({ method: 'POST', remoteAddress: '192.168.1.88', body: { pairToken: reg.jsonBody.pairToken } }),
            pair,
        );
        const clientCookie = extractCookieValue(pair, 'st_lf_comp').value;

        const streamReq = createMockReq({ remoteAddress: '192.168.1.88', headers: { Cookie: `st_lf_comp=${clientCookie}` } });
        const streamRes = createMockRes();
        await router.getRoutes.get('/lite-stream')(streamReq, streamRes);

        // Upload media so room holds non-empty media LRU
        const mediaRes = createMockRes();
        await router.postRoutes.get('/lite-host-media')(
            createMockReq({
                method: 'POST',
                remoteAddress: '127.0.0.1',
                headers: { Cookie: `st_lf_host=${hostCookie}` },
                body: { base64: makePngBuffer(64).toString('base64'), mime: 'image/png' },
            }),
            mediaRes,
        );
        assert.equal(mediaRes.statusCode, 200);
        assert.equal(relay.getStats().totalMediaEntries, 1);

        // Advance 30s and send kind: 'heartbeat' -> 200, zero client broadcast, refreshes liveness
        now += 30_000;
        const clientChunksBeforeHb = streamRes.chunks.length;
        const hbRes = createMockRes();
        await router.postRoutes.get('/lite-host-state')(
            createMockReq({
                method: 'POST',
                remoteAddress: '127.0.0.1',
                headers: { Cookie: `st_lf_host=${hostCookie}` },
                body: { kind: 'heartbeat' },
            }),
            hbRes,
        );
        assert.equal(hbRes.statusCode, 200);
        assert.deepEqual(hbRes.jsonBody, { ok: true, kind: 'heartbeat' });
        assert.equal(streamRes.chunks.length, clientChunksBeforeHb, 'Heartbeat must NOT broadcast to clients');

        // Advance another 30s (60s since register, 30s since heartbeat) -> Host still alive for POST /lite-cmd
        now += 30_000;
        const cmdRes = createMockRes();
        await router.postRoutes.get('/lite-cmd')(
            createMockReq({
                method: 'POST',
                remoteAddress: '192.168.1.88',
                headers: { Cookie: `st_lf_comp=${clientCookie}` },
                body: { type: 'ping' },
            }),
            cmdRes,
        );
        assert.equal(cmdRes.statusCode, 202);

        // Disconnect both Host SSE and Client SSE -> room becomes idle
        hostSseReq.emit('close');
        streamReq.emit('close');

        // At 14 min idle -> room and media LRU still present
        now += 14 * 60_000;
        assert.equal(relay.getStats().roomCount, 1);
        assert.equal(relay.getStats().totalMediaEntries, 1);

        // Past 15 min idle -> lazy sweep purges abandoned room & media LRU completely
        now += 2 * 60_000;
        const afterGcMedia = createMockRes();
        await router.getRoutes.get('/lite-media')(
            createMockReq({
                remoteAddress: '192.168.1.88',
                headers: { Cookie: `st_lf_comp=${clientCookie}` },
                query: { h: mediaRes.jsonBody.hash },
            }),
            afterGcMedia,
        );
        assert.equal(afterGcMedia.statusCode, 401, 'Purged idle room must invalidate abandoned sessions');
        const stats = relay.getStats();
        assert.equal(stats.roomCount, 0);
        assert.equal(stats.totalMediaEntries, 0);
        assert.equal(stats.totalMediaBytes, 0);
    } finally {
        relay.dispose();
    }
});

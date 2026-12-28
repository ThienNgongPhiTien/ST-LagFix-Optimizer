// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import EventEmitter from 'node:events';
import test from 'node:test';
import zlib from 'node:zlib';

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
    req.socket = {
        remoteAddress,
        localPort: 8000,
        setTimeout() {},
        setNoDelay() {},
        setKeepAlive() {},
    };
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
    res.jsonBody = undefined;
    res.chunks = chunks;
    res.setHeader = (name, val) => {
        headers.set(String(name).toLowerCase(), val);
    };
    res.getHeader = (name) => headers.get(String(name).toLowerCase());
    res.flushHeaders = () => {};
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
            return item.slice(prefix.length, endIdx === -1 ? item.length : endIdx);
        }
    }
    return '';
}

class MockEventSource {
    /** @type {MockEventSource[]} */
    static instances = [];
    /** @param {string} url */
    constructor(url) {
        this.url = url;
        this.readyState = 1;
        this.closed = false;
        /** @type {Map<string, Set<Function>>} */
        this._listeners = new Map();
        MockEventSource.instances.push(this);
    }
    /**
     * @param {string} type
     * @param {Function} fn
     */
    addEventListener(type, fn) {
        if (!this._listeners.has(type)) this._listeners.set(type, new Set());
        this._listeners.get(type)?.add(fn);
    }
    /**
     * @param {string} type
     * @param {any} data
     */
    emit(type, data) {
        if (this.closed) return;
        const payload = typeof data === 'string' ? data : JSON.stringify(data);
        const set = this._listeners.get(type);
        if (set) for (const fn of Array.from(set)) fn({ type, data: payload });
    }
    close() {
        this.closed = true;
        this.readyState = 2;
    }
}

async function flushMicrotasks(rounds = 24) {
    for (let i = 0; i < rounds; i++) {
        await Promise.resolve();
    }
}

/**
 * Minimal DOM element helper for simulating same-origin iframe DOM & welcome DOM nodes.
 * @param {string} tagName
 * @param {{ attrs?: Record<string, string>, children?: any[], text?: string, props?: Record<string, any> }} [opts]
 */
function makeMockNode(tagName, { attrs = {}, children = [], text = '', props = {} } = {}) {
    /** @type {Map<string, string>} */
    const attrMap = new Map();
    for (const [k, v] of Object.entries(attrs)) {
        attrMap.set(k.toLowerCase(), String(v));
    }
    /** @type {Map<string, Function[]>} */
    const listeners = new Map();

    /** @type {any} */
    const el = {
        nodeType: 1,
        tagName: tagName.toUpperCase(),
        childNodes: [...children],
        hidden: false,
        style: { display: '', visibility: '' },
        get attributes() {
            return [...attrMap.entries()].map(([name, value]) => ({ name, value }));
        },
        get textContent() {
            if (this.childNodes.length === 0) return text;
            return this.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
        },
        set textContent(v) {
            text = String(v);
            this.childNodes = [];
        },
        get className() {
            return attrMap.get('class') || '';
        },
        classList: {
            contains(cls) {
                return (attrMap.get('class') || '').split(/\s+/).filter(Boolean).includes(cls);
            },
        },
        getAttribute(name) {
            const key = String(name).toLowerCase();
            return attrMap.has(key) ? attrMap.get(key) : null;
        },
        hasAttribute(name) {
            return attrMap.has(String(name).toLowerCase());
        },
        setAttribute(name, val) {
            attrMap.set(String(name).toLowerCase(), String(val));
        },
        removeAttribute(name) {
            attrMap.delete(String(name).toLowerCase());
        },
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type)?.push(fn);
        },
        dispatchEvent(ev) {
            const list = listeners.get(ev?.type || '') || [];
            for (const fn of list) fn(ev);
            return true;
        },
        click() {
            el.dispatchEvent({ type: 'click', target: el });
        },
        closest() {
            return null;
        },
        ...props,
    };

    if (text && el.childNodes.length === 0) {
        el.childNodes.push({ nodeType: 3, nodeValue: text });
    }
    return el;
}

/**
 * Walks a mock DOM subtree returning elements matching predicate.
 * @param {any} root
 * @param {(node: any) => boolean} pred
 * @param {any[]} [out]
 * @returns {any[]}
 */
function findAllNodes(root, pred, out = []) {
    if (!root) return out;
    const kids = root.childNodes || [];
    for (const node of kids) {
        if (node && node.nodeType === 1) {
            if (pred(node)) out.push(node);
            findAllNodes(node, pred, out);
        }
    }
    return out;
}

test('V15.1-W1-1: Relay gzip on GET /lite, mirror_resp forwarding + 512KB cap, and new allowed commands', async () => {
    const { createCompanionRelay, LITE_COMPANION_ROUTES } = await import('../templates/st-companion-relay.mjs');
    assert.equal(LITE_COMPANION_ROUTES.length, 12, 'Must keep exact 12 flat routes');

    const router = createMockRouter();
    const relay = createCompanionRelay({ version: '15.1.0' });
    relay.mount(router);

    try {
        const liteHandler = router.getRoutes.get('/lite');
        assert.ok(liteHandler);

        // Plain HTML when Accept-Encoding is absent (still includes Vary: Accept-Encoding)
        const plainRes = createMockRes();
        await liteHandler(createMockReq({ remoteAddress: '192.168.1.50' }), plainRes);
        assert.equal(plainRes.statusCode, 200);
        assert.equal(plainRes.getHeader('content-encoding'), undefined);
        assert.equal(plainRes.getHeader('vary'), 'Accept-Encoding');
        assert.ok(plainRes.getText().startsWith('<!doctype html>'));

        // Gzipped bytes when Accept-Encoding includes gzip
        const gzRes = createMockRes();
        await liteHandler(
            createMockReq({ remoteAddress: '192.168.1.50', headers: { 'Accept-Encoding': 'gzip, deflate, br' } }),
            gzRes,
        );
        assert.equal(gzRes.statusCode, 200);
        assert.equal(gzRes.getHeader('content-encoding'), 'gzip');
        assert.equal(gzRes.getHeader('vary'), 'Accept-Encoding');
        const gzBuf = gzRes.getBuffer();
        assert.equal(gzBuf[0], 0x1f);
        assert.equal(gzBuf[1], 0x8b);
        const inflated = zlib.gunzipSync(gzBuf).toString('utf8');
        assert.ok(inflated.startsWith('<!doctype html>'));
        assert.ok(inflated.includes('15.1.0'));

        // Register host + open host SSE + pair client + open client SSE
        const regRes = createMockRes();
        await router.postRoutes.get('/lite-host-register')(
            createMockReq({ method: 'POST', remoteAddress: '127.0.0.1', body: {} }),
            regRes,
        );
        const hostCookie = extractCookieValue(regRes, 'st_lf_host');
        const hostSseRes = createMockRes();
        await router.getRoutes.get('/lite-host-events')(
            createMockReq({ remoteAddress: '127.0.0.1', headers: { Cookie: `st_lf_host=${hostCookie}` } }),
            hostSseRes,
        );

        const pairRes = createMockRes();
        await router.postRoutes.get('/lite-pair')(
            createMockReq({ method: 'POST', remoteAddress: '192.168.1.60', body: { pairToken: regRes.jsonBody.pairToken } }),
            pairRes,
        );
        const clientCookie = extractCookieValue(pairRes, 'st_lf_comp');
        const clientSseRes = createMockRes();
        await router.getRoutes.get('/lite-stream')(
            createMockReq({ remoteAddress: '192.168.1.60', headers: { Cookie: `st_lf_comp=${clientCookie}` } }),
            clientSseRes,
        );

        // POST /lite-cmd accepts mirror_open, mirror_act, mirror_close, new_chat
        for (const cmdType of ['mirror_open', 'mirror_act', 'mirror_close', 'new_chat']) {
            const cmdRes = createMockRes();
            await router.postRoutes.get('/lite-cmd')(
                createMockReq({
                    method: 'POST',
                    remoteAddress: '192.168.1.60',
                    headers: { Cookie: `st_lf_comp=${clientCookie}` },
                    body: { type: cmdType, payload: { mesId: 1, iframeIdx: 0 } },
                }),
                cmdRes,
            );
            assert.equal(cmdRes.statusCode, 202, `Expected 202 for ${cmdType}, got ${cmdRes.statusCode}`);
            assert.equal(cmdRes.jsonBody.ok, true);
        }
        const hostFrames = hostSseRes.getText();
        assert.ok(hostFrames.includes('"type":"mirror_open"'));
        assert.ok(hostFrames.includes('"type":"mirror_act"'));
        assert.ok(hostFrames.includes('"type":"mirror_close"'));
        assert.ok(hostFrames.includes('"type":"new_chat"'));

        // POST /lite-host-state forwards mirror_resp cleanly
        const okMirrorRes = createMockRes();
        await router.postRoutes.get('/lite-host-state')(
            createMockReq({
                method: 'POST',
                remoteAddress: '127.0.0.1',
                headers: { Cookie: `st_lf_host=${hostCookie}` },
                body: {
                    kind: 'mirror_resp',
                    data: { reqId: 'm1', mesId: 2, iframeIdx: 0, mode: 'dom', html: '<div>ok</div>', css: '', interactiveCount: 1 },
                },
            }),
            okMirrorRes,
        );
        assert.equal(okMirrorRes.statusCode, 200);
        assert.equal(okMirrorRes.jsonBody.kind, 'mirror_resp');
        assert.ok(clientSseRes.getText().includes('event: mirror_resp\n'));
        assert.ok(clientSseRes.getText().includes('"reqId":"m1"'));

        // Rejects oversized mirror_resp > 512 KB
        const hugeMirrorRes = createMockRes();
        await router.postRoutes.get('/lite-host-state')(
            createMockReq({
                method: 'POST',
                remoteAddress: '127.0.0.1',
                headers: { Cookie: `st_lf_host=${hostCookie}` },
                body: {
                    kind: 'mirror_resp',
                    data: { reqId: 'm-big', html: 'A'.repeat(520 * 1024) },
                },
            }),
            hugeMirrorRes,
        );
        assert.equal(hugeMirrorRes.statusCode, 413);
    } finally {
        relay.dispose();
    }
});

/**
 * @param {{ vars: Record<string, string>, bgImage: string, bgClasses?: string[], bgSize?: string, bubblechat?: boolean, bodyFontSize?: string }} cfg
 */
function makeThemeEnv({ vars, bgImage, bgClasses = [], bgSize = 'cover', bubblechat = false, bodyFontSize = '15px' }) {
    const rootEl = { id: 'html' };
    const bodyEl = {
        classList: { contains: (c) => c === 'bubblechat' && bubblechat },
    };
    const bg1El = {
        classList: { contains: (c) => bgClasses.includes(c) },
        style: { backgroundImage: bgImage, backgroundSize: bgSize },
    };
    const doc = {
        documentElement: rootEl,
        body: bodyEl,
        querySelector(sel) {
            if (sel === '#bg1') return bg1El;
            return null;
        },
    };
    const win = {
        location: { href: 'http://127.0.0.1:8000/' },
        getComputedStyle(el) {
            if (el === rootEl) {
                return {
                    getPropertyValue: (prop) => vars[prop] || '',
                };
            }
            if (el === bodyEl) {
                return { fontSize: bodyFontSize, getPropertyValue: (p) => (p === 'font-size' ? bodyFontSize : '') };
            }
            if (el === bg1El) {
                return {
                    backgroundImage: bgImage,
                    backgroundSize: bgSize,
                    getPropertyValue: (p) => (p === 'background-image' ? bgImage : p === 'background-size' ? bgSize : ''),
                };
            }
            return { getPropertyValue: () => '' };
        },
    };
    return { doc, win };
}

/**
 * @param {string} rgbaStr
 * @returns {number}
 */
function parseRgbaAlpha(rgbaStr) {
    const m = String(rgbaStr).match(/rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([0-9.]+)\s*\)/i);
    return m ? Number(m[1]) : 1;
}

test('V15.1-W1-2: extractPcThemeSnapshot extracts --SmartTheme*, proxies #bg1, rejects SVG, clamps low-alpha & fixes WCAG contrast', async () => {
    const { extractPcThemeSnapshot } = await import('../extensions/ST-SpeedBoost/companion-host.js');
    assert.equal(typeof extractPcThemeSnapshot, 'function');

    // Minimal mock DOM without --SmartTheme* returns null
    assert.equal(extractPcThemeSnapshot({ documentElement: {} }, {}), null);

    // Dark wallpaper theme with low-alpha tints and unreadable dark-on-dark text
    const env1 = makeThemeEnv({
        vars: {
            '--SmartThemeBodyColor': 'rgba(30, 32, 38, 1)',
            '--SmartThemeEmColor': 'rgba(28, 30, 36, 1)',
            '--SmartThemeUnderlineColor': 'rgba(25, 25, 30, 1)',
            '--SmartThemeQuoteColor': 'rgba(35, 35, 40, 1)',
            '--SmartThemeBlurTintColor': 'rgba(18, 20, 28, 0.35)',
            '--SmartThemeChatTintColor': 'rgba(15, 17, 24, 0.15)',
            '--SmartThemeBotMesBlurTintColor': 'rgba(22, 24, 34, 0.20)',
            '--SmartThemeUserMesBlurTintColor': 'rgba(32, 38, 54, 0.25)',
            '--SmartThemeBorderColor': 'rgba(255, 255, 255, 0.18)',
            '--mainFontFamily': '"Inter", sans-serif; url(evil)',
            '--mainFontSize': '22px',
        },
        bgImage: 'url("http://127.0.0.1:8000/backgrounds/castle_night.jpg")',
        bgSize: 'contain',
        bubblechat: true,
    });

    const snap1 = extractPcThemeSnapshot(env1.doc, env1.win);
    assert.ok(snap1);
    assert.equal(snap1.bubblechat, true);
    assert.equal(snap1.bgFit, 'contain');
    assert.equal(snap1.isLight, false);
    assert.equal(snap1.fontSizePx, 18, 'fontSizePx must clamp to [13, 18]');
    assert.equal(/url\(|[;{}<>\\]/i.test(snap1.fontFamily), false, 'fontFamily must strip dangerous syntax');
    assert.equal(
        snap1.bgUrl,
        '/api/plugins/st-lagfix-server/img-proxy?src=%2Fbackgrounds%2Fcastle_night.jpg&w=960',
    );

    assert.ok(parseRgbaAlpha(snap1.botBg) >= 0.78, `botBg alpha must be >= 0.78, got ${snap1.botBg}`);
    assert.ok(parseRgbaAlpha(snap1.userBg) >= 0.78, `userBg alpha must be >= 0.78, got ${snap1.userBg}`);
    assert.ok(parseRgbaAlpha(snap1.surfaceBg) >= 0.92, `surfaceBg alpha must be >= 0.92, got ${snap1.surfaceBg}`);
    assert.ok(parseRgbaAlpha(snap1.chatTint) >= 0.45, `chatTint alpha must be >= 0.45, got ${snap1.chatTint}`);
    assert.equal(snap1.bodyColor, '#edf2f9', 'Low-contrast dark text on dark bg must auto-correct to #edf2f9');
    assert.notEqual(snap1.emColor, 'rgba(28, 30, 36, 1)', 'Low-contrast emColor must fall back');
    assert.notEqual(snap1.quoteColor, 'rgba(35, 35, 40, 1)', 'Low-contrast quoteColor must fall back');
    assert.notEqual(snap1.underlineColor, 'rgba(25, 25, 30, 1)', 'Low-contrast underlineColor must fall back');

    // SVG background rejected, cross-origin background rejected, light theme low-contrast text corrected to #0f172a
    const envSvg = makeThemeEnv({
        vars: {
            '--SmartThemeBodyColor': '#f4f4f6',
            '--SmartThemeBlurTintColor': '#f8fafc',
            '--SmartThemeBotMesBlurTintColor': '#ffffff',
            '--SmartThemeUserMesBlurTintColor': '#eef2f7',
            '--SmartThemeBorderColor': 'rgba(0,0,0,0.12); background:url(x)',
        },
        bgImage: 'url("/backgrounds/evil.svg")',
        bubblechat: false,
    });
    const snapSvg = extractPcThemeSnapshot(envSvg.doc, envSvg.win);
    assert.ok(snapSvg);
    assert.equal(snapSvg.bgUrl, '', 'SVG background must be rejected');
    assert.equal(snapSvg.isLight, true);
    assert.equal(snapSvg.bodyColor, '#0f172a', 'Low-contrast light text on light bg must auto-correct to #0f172a');
    assert.equal(snapSvg.borderColor.includes('url('), false, 'Malicious borderColor injection must be rejected');
});

test('V15.1-W1-3: sanitizeScopedCardCss enforces scoping, security allowlist, z-index clamp, url proxy & 8KB/24KB caps', async () => {
    const { sanitizeScopedCardCss, sanitizeForLite, createCompanionHost } = await import('../extensions/ST-SpeedBoost/companion-host.js');
    assert.equal(typeof sanitizeScopedCardCss, 'function');

    const scope = '.lt-msg[data-mes-id="7"]';
    assert.equal(sanitizeScopedCardCss('.card{color:red}', ''), '', 'Unscoped CSS must return empty string');

    const hostileCss = [
        '/* safe comment */',
        '@import url("https://evil.invalid/a.css");',
        '@font-face { font-family: Evil; src: url(/x.woff2); }',
        '@keyframes spin { from { opacity: 0; } to { opacity: 1; } }',
        'html, body, :root, *, :where(:root), .lt-shell, .lt-msg .foo, body ~ .mes, + div, ~ .other { color: red; }',
        '.encoded-traversal { background: url("/backgrounds/%2e%2e/secrets.png"); color: cyan; }',
        'body .card-box, html .badge { color: #123456; background-image: url("/backgrounds/tavern.png"); position: fixed; z-index: 9999; backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(8px); animation: spin 1s infinite; animation-name: spin; width: expression(alert(1)); }',
        '.safe-pos { position: relative; z-index: 12; background: url("https://tracker.invalid/px.png"); border: 1px solid #333; }',
        '.bad-url { background: url("data:image/svg+xml;base64,PHN2Zz4="); color: green; }',
        '.bad-z { z-index: auto; opacity: 0.9; --unbalanced: rgb(1, 2; }',
        '@media (max-width: 600px) { .card-box { padding: 8px; } body { display: none; } }',
        '@media (max-width: 600px) and url(javascript:1) { .card-box { color: blue; } }',
    ].join('\n');

    const clean = sanitizeScopedCardCss(hostileCss, scope);
    assert.equal(/@import|@font-face|@keyframes|backdrop-filter|expression\(|javascript:|position:\s*fixed|animation/i.test(clean), false, `Dangerous CSS leaked: ${clean}`);
    assert.equal(/(?:^|[,}])\s*(?:html|body|:root|\*|:where\(:root\))\s*\{/i.test(clean), false, `Global selector leaked: ${clean}`);
    assert.equal(clean.includes('.lt-shell'), false, 'Internal .lt-* selector must be dropped');
    assert.equal(clean.includes('~ .mes'), false, 'Sibling combinator scope escape must be dropped');
    assert.equal(clean.includes('+ div'), false, 'Adjacent sibling combinator scope escape must be dropped');
    assert.equal(clean.includes('secrets.png'), false, 'Percent-encoded traversal in url() must be dropped');
    assert.equal(clean.includes('tracker.invalid'), false, 'External http/https url() must be dropped');
    assert.equal(clean.includes('data:image/svg+xml'), false, 'data: url() must be dropped');

    assert.ok(clean.includes(`${scope} .card-box`), 'Must scope stripped body .card-box');
    assert.ok(clean.includes(`${scope} .badge`), 'Must scope stripped html .badge');
    assert.ok(clean.includes('/api/plugins/st-lagfix-server/img-proxy?src=%2Fbackgrounds%2Ftavern.png&w=768'), 'Must rewrite safe local ST url() to img-proxy');
    assert.ok(clean.includes('z-index:20'), 'z-index > 20 must clamp to 20');
    assert.equal(clean.includes('9999'), false);
    assert.ok(clean.includes('position:relative'));
    assert.ok(clean.includes('z-index:12'));
    assert.equal(clean.includes('z-index:auto'), false, 'Non-numeric z-index must be dropped');
    assert.equal(clean.includes('--unbalanced'), false, 'Unbalanced parentheses in declaration must be dropped');
    assert.ok(clean.includes('opacity:0.9'));
    assert.ok(clean.includes(`@media (max-width: 600px){${scope} .card-box{padding:8px}}`), `Expected scoped @media rule, got: ${clean}`);

    // sanitizeForLite collects <style> outside <script>/<iframe> and emits scopedCss when mesId is numeric
    const msgHtml = '<style>.hp{color:#0f0}</style><script><style>.evil{color:red}</style></script><iframe><style>.ifrm{color:blue}</style></iframe><div class="hp">100</div>';
    const litRes = sanitizeForLite(msgHtml, { mesId: 7 });
    assert.equal(litRes.html.includes('<style'), false);
    assert.ok(litRes.scopedCss.includes('.lt-msg[data-mes-id="7"] .hp{color:#0f0}'));
    assert.equal(litRes.scopedCss.includes('.evil'), false);
    assert.equal(litRes.scopedCss.includes('.ifrm'), false);

    // 8 KB per-message cap
    const manyRules = Array.from({ length: 400 }, (_, i) => `.rule_${i} { color: #123456; padding: ${i % 10}px; }`).join('\n');
    const capped8k = sanitizeScopedCardCss(manyRules, scope);
    assert.ok(Buffer.byteLength(capped8k, 'utf8') <= 8192, 'Per-message scopedCss must be <= 8192 bytes');
    assert.ok(capped8k.length > 0);

    // 24 KB snapshot cap prioritizing newest messages
    MockEventSource.instances = [];
    const bigStyleBlock = `<style>${Array.from({ length: 140 }, (_, i) => `.box_${i} { color: #abcdef; background-color: #112233; padding: 4px; }`).join('')}</style><p>Card</p>`;
    const chat = Array.from({ length: 6 }, () => ({
        name: 'Alice',
        is_user: false,
        is_system: false,
        mes: bigStyleBlock,
        swipe_id: 0,
        swipes: [bigStyleBlock],
    }));
    /** @type {any[]} */
    const postedStates = [];
    const host = createCompanionHost({
        win: {},
        doc: { visibilityState: 'visible', querySelector: () => null, querySelectorAll: () => [] },
        fetchFn: async (url, init) => {
            const body = init?.body ? JSON.parse(init.body) : {};
            if (url === '/api/plugins/st-lagfix-server/lite-host-register') {
                return { ok: true, status: 200, json: async () => ({ ok: true, hostId: 'hcss', pairToken: 'p', pin: '111111', pinRequired: false, expiresAt: 9_999_999, epoch: 1, clientCount: 0 }) };
            }
            if (url === '/api/plugins/st-lagfix-server/lite-host-state') postedStates.push(body);
            return { ok: true, status: 200, json: async () => ({ ok: true }) };
        },
        EventSourceCtor: MockEventSource,
        getContextFn: () => ({
            chat,
            chatId: 'css-cap-chat',
            characterId: 0,
            characters: [{ name: 'Alice', avatar: 'alice.png' }],
            eventSource: { on() {}, off() {}, removeListener() {} },
            eventTypes: {},
            messageFormatting: (t) => t,
            getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
        }),
        heartbeatMs: 60_000,
    });
    try {
        await host.start();
        MockEventSource.instances[0].emit('clients', { count: 1 });
        await flushMicrotasks();
        const snap = postedStates.find((s) => s.kind === 'snapshot');
        assert.ok(snap);
        let totalCssBytes = 0;
        for (const m of snap.messages) {
            const b = Buffer.byteLength(m.scopedCss || '', 'utf8');
            assert.ok(b <= 8192, `Single msg scopedCss exceeded 8 KB: ${b}`);
            totalCssBytes += b;
        }
        assert.ok(totalCssBytes <= 24576, `Total snapshot scopedCss exceeded 24 KB: ${totalCssBytes}`);
        assert.ok((snap.messages[5].scopedCss || '').length > 0, 'Newest message must retain scopedCss');
        assert.equal(snap.messages[0].scopedCss, '', 'Oldest message must yield budget once 24 KB snapshot cap is full');
    } finally {
        host.destroy();
    }
});

test('V15.1-W1-4: Welcome-page leakage guard blocks system/welcome buttons while preserving real character choices', async () => {
    const { extractQuickRepliesAndChoices } = await import('../extensions/ST-SpeedBoost/companion-host.js');

    const apiConnBtn = makeMockNode('div', {
        attrs: { class: 'menu_button drawer-opener', 'data-target': '#rm_api_block', role: 'button' },
        text: 'API Connections',
    });
    const recentChatBtn = makeMockNode('button', {
        attrs: { class: 'recentChat', 'data-target': 'recent' },
        text: 'Recent Chat',
    });
    const welcomeMes = {
        classList: { contains: (c) => c === 'smallSysMes' },
        getAttribute(attr) {
            if (attr === 'is_system') return 'true';
            if (attr === 'type') return 'welcome_prompt';
            return null;
        },
        querySelector(sel) {
            if (sel === '.mes_text') {
                return { querySelectorAll: () => [apiConnBtn, recentChatBtn] };
            }
            return null;
        },
    };

    const welcomeDoc = {
        querySelectorAll(sel) {
            if (sel === '#chat > .mes') return [welcomeMes];
            return [];
        },
        querySelector(sel) {
            if (sel.includes('.mes_text')) return { querySelectorAll: () => [apiConnBtn] };
            return null;
        },
    };
    const welcomeOut = extractQuickRepliesAndChoices(welcomeDoc);
    assert.deepEqual(welcomeOut.choices, [], 'Welcome system message must emit zero choices');

    // Genuine character message: filters out leaked menu/data-target/welcomePanel buttons, keeps real choice button
    const realChoiceBtn = makeMockNode('button', {
        attrs: { 'data-choice': '1' },
        text: 'Đi tiếp',
    });
    const leakedDrawerBtn = makeMockNode('button', {
        attrs: { class: 'menu_button drawer-opener', 'data-target': 'panel-1' },
        text: 'API Connections',
    });
    const inWelcomePanelBtn = makeMockNode('button', {
        text: 'Import Card',
        props: { closest: (sel) => (sel.includes('.welcomePanel') ? {} : null) },
    });
    const charMes = {
        classList: { contains: () => false },
        getAttribute(attr) {
            if (attr === 'is_system') return 'false';
            return null;
        },
        querySelector(sel) {
            if (sel === '.mes_text') {
                return { querySelectorAll: () => [leakedDrawerBtn, inWelcomePanelBtn, realChoiceBtn] };
            }
            return null;
        },
    };
    const charDoc = {
        querySelectorAll(sel) {
            if (sel === '#chat > .mes') return [charMes];
            return [];
        },
    };
    const charOut = extractQuickRepliesAndChoices(charDoc);
    assert.deepEqual(charOut.choices, [{ idx: 0, label: 'Đi tiếp' }]);
});

test('V15.1-W1-5: Stripped iframe metadata, interactive same-origin iframe mirror E2E, avatars & new_chat', async () => {
    const {
        sanitizeForLite,
        extractInteractiveIframeMirror,
        createCompanionHost,
    } = await import('../extensions/ST-SpeedBoost/companion-host.js');
    assert.equal(typeof extractInteractiveIframeMirror, 'function');

    // 1. Stripped iframe chip metadata
    const chipRes = sanitizeForLite(
        '<iframe title="Character Sheet" height="480" src="about:blank"></iframe><iframe aria-label="Mini Map" style="height: 1200px" src="about:blank"></iframe>',
        { mesId: 4 },
    );
    assert.equal(chipRes.strippedIframes, 2);
    assert.ok(chipRes.html.includes('data-st-lite-stripped="iframe"'));
    assert.ok(chipRes.html.includes('data-st-iframe-mes="4"'));
    assert.ok(chipRes.html.includes('data-st-iframe-idx="0"'));
    assert.ok(chipRes.html.includes('data-st-iframe-title="Character Sheet"'));
    assert.ok(chipRes.html.includes('data-st-iframe-h="480"'));
    assert.ok(chipRes.html.includes('data-st-iframe-idx="1"'));
    assert.ok(chipRes.html.includes('data-st-iframe-title="Mini Map"'));
    assert.ok(chipRes.html.includes('data-st-iframe-h="900"'), 'Height > 900 must clamp to 900');

    // 2. Cross-origin SecurityError returns CROSS_ORIGIN_IFRAME
    const crossOriginIframe = {
        get contentDocument() {
            const err = new Error('Blocked a frame with origin');
            err.name = 'SecurityError';
            throw err;
        },
    };
    assert.deepEqual(
        extractInteractiveIframeMirror(crossOriginIframe, { mesId: 4, iframeIdx: 0 }),
        { ok: false, error: 'CROSS_ORIGIN_IFRAME' },
    );

    // 3. Same-origin live interactive iframe with button, text input, blocked password/file, script, canvas & style
    let attackClicks = 0;
    let inputEventsFired = 0;
    let changeEventsFired = 0;
    const statusSpan = makeMockNode('span', { attrs: { class: 'hp-text' }, text: 'HP: 100' });
    const attackBtn = makeMockNode('button', {
        attrs: { class: 'act-btn lt-forbidden', onclick: 'attack()' },
        text: 'Attack',
    });
    attackBtn.addEventListener('click', () => {
        attackClicks += 1;
        statusSpan.textContent = `HP: ${100 - attackClicks * 15}`;
    });
    const nameInput = makeMockNode('input', {
        attrs: { type: 'text', placeholder: 'Hero name' },
        props: { value: 'Lyra' },
    });
    nameInput.addEventListener('input', () => {
        inputEventsFired += 1;
    });
    nameInput.addEventListener('change', () => {
        changeEventsFired += 1;
    });
    const passInput = makeMockNode('input', { attrs: { type: 'password', value: 'secret123' } });
    const fileInput = makeMockNode('input', { attrs: { type: 'file' } });
    const disabledBtn = makeMockNode('button', { attrs: { disabled: 'disabled' }, props: { disabled: true }, text: 'Locked' });
    const evilScript = makeMockNode('script', { text: 'window.pwned = true;' });
    const taintedCanvas = makeMockNode('canvas', {
        props: {
            width: 100,
            height: 100,
            toDataURL: () => {
                throw new Error('Tainted canvas');
            },
        },
    });
    const canvasDataUri = 'data:image/webp;base64,' + Buffer.from('RIFF\x18\x00\x00\x00WEBPVP8 \x00\x00\x00\x00').toString('base64');
    const chartCanvas = makeMockNode('canvas', {
        props: {
            width: 240,
            height: 120,
            toDataURL: (mime) => (mime === 'image/webp' ? canvasDataUri : ''),
        },
    });
    const headStyle = makeMockNode('style', { text: '.act-btn { color: #ff0; position: fixed; } body { background: red; }' });
    const formWrapper = makeMockNode('form', {
        attrs: { action: 'https://evil.invalid/post' },
        children: [nameInput, passInput, fileInput, disabledBtn],
    });
    const liveBody = makeMockNode('body', {
        children: [statusSpan, attackBtn, formWrapper, evilScript, taintedCanvas, chartCanvas],
    });
    const liveDoc = {
        title: 'Battle HUD',
        head: { childNodes: [headStyle] },
        body: liveBody,
        querySelector(sel) {
            const m = String(sel).match(/^\[data-st-m-id="([^"]+)"\]$/);
            if (m) {
                return findAllNodes(liveBody, (n) => n.getAttribute('data-st-m-id') === m[1])[0] || null;
            }
            return null;
        },
        querySelectorAll(sel) {
            if (sel === 'style') return [headStyle];
            if (sel === '[data-st-m-id]') return findAllNodes(liveBody, (n) => n.hasAttribute('data-st-m-id'));
            return [];
        },
    };
    const liveIframe = {
        getAttribute: (a) => (a === 'title' ? 'Battle HUD' : null),
        contentDocument: liveDoc,
        contentWindow: { Event: globalThis.Event },
    };

    const directMirror = extractInteractiveIframeMirror(liveIframe, { mesId: 0, iframeIdx: 0 });
    assert.equal(directMirror.ok, true);
    if (directMirror.ok) {
        assert.equal(directMirror.mode, 'dom');
        assert.equal(directMirror.interactiveCount, 3, 'Attack button + text input + disabled button are tagged (password/file blocked)');
        assert.equal(directMirror.html.includes('script'), false);
        assert.equal(/<form\b/i.test(directMirror.html), false, '<form> must be unwrapped to safe div');
        assert.equal(directMirror.html.includes('evil.invalid'), false);
        assert.equal(directMirror.html.includes('secret123'), false, 'type="password" must be blocked');
        assert.equal(directMirror.html.includes('type="file"'), false, 'type="file" must be blocked');
        assert.equal(directMirror.html.includes('onclick'), false);
        assert.equal(directMirror.html.includes('lt-forbidden'), false, 'lt-* classes must be stripped');
        assert.ok(directMirror.html.includes('value="Lyra"'), 'Live input.value must be captured');
        assert.ok(directMirror.html.includes('data-st-m-id="m0"'));
        assert.ok(directMirror.html.includes('data-st-m-id="m1"'));
        assert.equal(directMirror.base64Candidates.length, 1, 'Valid canvas must be queued (tainted canvas skipped safely)');
        assert.ok(directMirror.html.includes('data-st-b64-slot="b64_1"'));
        assert.ok(directMirror.css.includes('#lt_mirror_root .act-btn{color:#ff0}'));
        assert.equal(directMirror.css.includes('position:fixed'), false);
        assert.equal(directMirror.css.includes('body{'), false);
    }

    // 4. Full Host E2E: per-message avatars, mirror_open, mirror_act (click + input + disabled guard), mirror_close, new_chat
    MockEventSource.instances = [];
    let newChatClicks = 0;
    let doNewChatArgs = null;
    let hasNewChatDomBtn = true;
    let mediaUploads = 0;
    /** @type {any[]} */
    const postedStates = [];

    const mes0El = {
        dataset: {},
        getAttribute: () => null,
        querySelector(sel) {
            if (sel === '.avatar img') return { getAttribute: (a) => (a === 'src' ? '/characters/hero.png' : null) };
            if (sel === '.mes_text') return { innerHTML: '<iframe title="Battle HUD" src="about:blank"></iframe>', querySelectorAll: (s) => (s === 'iframe' ? [liveIframe] : []) };
            return null;
        },
        querySelectorAll(sel) {
            if (sel === '.mes_text iframe') return [liveIframe];
            return [];
        },
    };
    const mes1El = {
        dataset: {},
        getAttribute: () => null,
        querySelector(sel) {
            if (sel === '.avatar img') return { getAttribute: (a) => (a === 'src' ? '/thumbnail?type=persona&file=me.png' : null) };
            if (sel === '.mes_text') return { innerHTML: '<p>Ready!</p>', querySelectorAll: () => [] };
            return null;
        },
    };

    const hostDoc = {
        visibilityState: 'visible',
        querySelector(sel) {
            if (sel === '#chat > .mes[mesid="0"]') return mes0El;
            if (sel === '#chat > .mes[mesid="1"]') return mes1El;
            if (sel === '#user_avatar_block .avatar.selected img') return { getAttribute: (a) => (a === 'src' ? '/User Avatars/player.png' : null) };
            if (sel === '#newChatFromManageScreenButton') return hasNewChatDomBtn ? { click: () => { newChatClicks += 1; } } : null;
            return null;
        },
        querySelectorAll: () => [],
    };

    const ctx = {
        chat: [
            { name: 'Hero', is_user: false, is_system: false, mes: 'HUD', swipe_id: 0, swipes: ['HUD'] },
            { name: 'Player', is_user: true, is_system: false, mes: 'Ready!', swipe_id: 0, swipes: ['Ready!'] },
            { name: 'System', is_user: false, is_system: true, mes: 'Notice', swipe_id: 0, swipes: ['Notice'] },
            { name: 'Player', is_user: true, is_system: false, mes: 'Off-DOM user', swipe_id: 0, swipes: ['Off-DOM user'] },
        ],
        chatId: 'mirror-chat',
        characterId: 0,
        characters: [{ name: 'Hero', avatar: 'hero.png' }],
        eventSource: { on() {}, off() {}, removeListener() {} },
        eventTypes: {},
        messageFormatting: (t) => `<p>${t}</p>`,
        getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
        /** @type {((opts: any) => Promise<void>) | undefined} */
        doNewChat: async (opts) => {
            doNewChatArgs = opts;
        },
    };

    const host = createCompanionHost({
        win: {},
        doc: hostDoc,
        fetchFn: async (url, init) => {
            const body = init?.body ? JSON.parse(init.body) : {};
            if (url === '/api/plugins/st-lagfix-server/lite-host-register') {
                return { ok: true, status: 200, json: async () => ({ ok: true, hostId: 'hm', pairToken: 'pm', pin: '444444', pinRequired: false, expiresAt: 9_999_999, epoch: 1, clientCount: 0 }) };
            }
            if (url === '/api/plugins/st-lagfix-server/lite-host-media') {
                mediaUploads += 1;
                return { ok: true, status: 200, json: async () => ({ ok: true, url: `/api/plugins/st-lagfix-server/lite-media?h=canvas${mediaUploads}` }) };
            }
            if (url === '/api/plugins/st-lagfix-server/lite-host-state') {
                postedStates.push(body);
            }
            return { ok: true, status: 200, json: async () => ({ ok: true }) };
        },
        EventSourceCtor: MockEventSource,
        getContextFn: () => ctx,
        heartbeatMs: 60_000,
        mirrorSettleMs: 0,
    });

    try {
        await host.start();
        const es = MockEventSource.instances[0];
        es.emit('clients', { count: 1 });
        await flushMicrotasks();

        // Verify per-message circular avatars in snapshot
        const snap = postedStates.find((s) => s.kind === 'snapshot');
        assert.ok(snap);
        assert.equal(snap.messages[0].avatar, '/api/plugins/st-lagfix-server/img-proxy?src=%2Fcharacters%2Fhero.png&w=128');
        assert.equal(snap.messages[1].avatar, '/thumbnail?type=persona&file=me.png', '/thumbnail?... must be preserved as-is');
        assert.equal(snap.messages[2].avatar, '', 'System messages must have empty avatar');
        assert.equal(
            snap.messages[3].avatar,
            '/api/plugins/st-lagfix-server/img-proxy?src=%2FUser%20Avatars%2Fplayer.png&w=128',
            'Off-DOM user message must fall back to #user_avatar_block selected img proxied at w=128',
        );

        // mirror_open uploads canvas via /lite-host-media and pushes mirror_resp
        es.emit('cmd', { reqId: 'mo1', clientId: 'c1', type: 'mirror_open', payload: { mesId: 0, iframeIdx: 0 } });
        await flushMicrotasks();
        const openResp = postedStates.find((s) => s.kind === 'mirror_resp' && s.data?.reqId === 'mo1');
        assert.ok(openResp, 'mirror_open must post mirror_resp');
        assert.equal(openResp.clientId, 'c1');
        assert.ok(openResp.data.html.includes('/api/plugins/st-lagfix-server/lite-media?h=canvas1'), 'Canvas placeholder must be resolved to uploaded lite-media URL');
        assert.ok(openResp.data.html.includes('HP: 100'));
        assert.equal(mediaUploads, 1);

        // mirror_act: click Attack button -> mutates live iframe DOM & pushes refreshed mirror_resp
        es.emit('cmd', { reqId: 'ma1', clientId: 'c1', type: 'mirror_act', payload: { mesId: 0, iframeIdx: 0, targetId: 'm0', action: 'click' } });
        await flushMicrotasks();
        assert.equal(attackClicks, 1);
        const clickResp = postedStates.find((s) => s.kind === 'mirror_resp' && s.data?.reqId === 'ma1');
        assert.ok(clickResp);
        assert.ok(clickResp.data.html.includes('HP: 85'), 'Refreshed mirror_resp must reflect live DOM mutation');

        // mirror_act: input on Hero name -> sets value, dispatches input+change, pushes refreshed mirror_resp
        es.emit('cmd', { reqId: 'ma2', clientId: 'c1', type: 'mirror_act', payload: { mesId: 0, iframeIdx: 0, targetId: 'm1', action: 'input', value: 'Aria' } });
        await flushMicrotasks();
        assert.equal(nameInput.value, 'Aria');
        assert.equal(inputEventsFired, 1);
        assert.equal(changeEventsFired, 1);
        const inputResp = postedStates.find((s) => s.kind === 'mirror_resp' && s.data?.reqId === 'ma2');
        assert.ok(inputResp);
        assert.ok(inputResp.data.html.includes('value="Aria"'));

        // mirror_act: rejects disabled control
        es.emit('cmd', { reqId: 'ma_dis', clientId: 'c1', type: 'mirror_act', payload: { mesId: 0, iframeIdx: 0, targetId: 'm2', action: 'click' } });
        await flushMicrotasks();
        const disAck = postedStates.find((s) => s.kind === 'cmd_ack' && s.reqId === 'ma_dis');
        assert.ok(disAck);
        assert.equal(disAck.ok, false);

        // mirror_close emits cmd_ack ok:true
        es.emit('cmd', { reqId: 'mc1', clientId: 'c1', type: 'mirror_close', payload: {} });
        await flushMicrotasks();
        const closeAck = postedStates.find((s) => s.kind === 'cmd_ack' && s.reqId === 'mc1');
        assert.ok(closeAck);
        assert.equal(closeAck.ok, true);

        // new_chat clicks #newChatFromManageScreenButton
        es.emit('cmd', { reqId: 'nc1', clientId: 'c1', type: 'new_chat', payload: {} });
        await flushMicrotasks();
        assert.equal(newChatClicks, 1);
        const ncAck = postedStates.find((s) => s.kind === 'cmd_ack' && s.reqId === 'nc1');
        assert.ok(ncAck);
        assert.equal(ncAck.ok, true);

        // new_chat falls back to ctx.doNewChat({ deleteCurrentChat: false }) when DOM button absent
        hasNewChatDomBtn = false;
        es.emit('cmd', { reqId: 'nc2', clientId: 'c1', type: 'new_chat', payload: {} });
        await flushMicrotasks();
        assert.deepEqual(doNewChatArgs, { deleteCurrentChat: false });

        // new_chat returns clear Vietnamese error when both button and ctx.doNewChat are absent
        ctx.doNewChat = undefined;
        es.emit('cmd', { reqId: 'nc3', clientId: 'c1', type: 'new_chat', payload: {} });
        await flushMicrotasks();
        const ncErrAck = postedStates.find((s) => s.kind === 'cmd_ack' && s.reqId === 'nc3');
        assert.ok(ncErrAck);
        assert.equal(ncErrAck.ok, false);
        assert.equal(ncErrAck.error, 'Không tìm thấy nút tạo chat mới');
    } finally {
        host.destroy();
    }
});

/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

class MockElement {
    /**
     * @param {string} tagName
     * @param {any} ownerDocument
     * @param {string} [id]
     */
    constructor(tagName, ownerDocument, id = '') {
        this.tagName = String(tagName || 'div').toUpperCase();
        this.ownerDocument = ownerDocument;
        this.id = id;
        /** @type {MockElement[]} */
        this.children = [];
        /** @type {MockElement | null} */
        this.parentNode = null;
        /** @type {Map<string, string>} */
        this.attributes = new Map();
        /** @type {Record<string, string>} */
        this.style = {};
        /** @type {Map<string, Function[]>} */
        this.listeners = new Map();
        this.disabled = false;
        this.selected = false;
        this.className = '';
        this.type = '';
        this._value = '';
        this._textContent = '';
        this._innerHTML = '';
    }

    get firstElementChild() {
        return this.children[0] || null;
    }

    get value() {
        if (this.tagName === 'SELECT') {
            if (this._value) return this._value;
            const sel = this.children.find((c) => c.selected) || this.children[0];
            return sel ? sel.value : '';
        }
        return this._value;
    }

    set value(v) {
        this._value = String(v ?? '');
        if (this.tagName === 'SELECT') {
            for (const c of this.children) {
                c.selected = c.value === this._value;
            }
        }
    }

    get options() {
        return this.children.filter((c) => c.tagName === 'OPTION');
    }

    get textContent() {
        if (this.children.length > 0) {
            return this._textContent + this.children.map((c) => c.textContent).join('');
        }
        return this._textContent;
    }

    set textContent(val) {
        this.children = [];
        this._innerHTML = '';
        this._textContent = String(val ?? '');
    }

    get innerHTML() {
        return this._innerHTML;
    }

    set innerHTML(val) {
        this.children = [];
        this._textContent = '';
        this._innerHTML = String(val ?? '');
    }

    /**
     * @param {string} k
     * @param {string} v
     */
    setAttribute(k, v) {
        const str = String(v);
        this.attributes.set(k, str);
        if (k === 'id') this.id = str;
        if (k === 'class') this.className = str;
        if (k === 'type') this.type = str;
    }

    /** @param {string} k */
    getAttribute(k) {
        return this.attributes.get(k) ?? null;
    }

    /** @param {MockElement} child */
    appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        if (this.tagName === 'SELECT' && child.selected) {
            this._value = child.value;
        }
        return child;
    }

    /** @param {MockElement} child */
    removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) {
            this.children.splice(idx, 1);
            child.parentNode = null;
        }
        return child;
    }

    remove() {
        if (this.parentNode) this.parentNode.removeChild(this);
    }

    select() {}

    /** @param {string} id */
    findById(id) {
        if (this.id === id) return this;
        for (const ch of this.children) {
            const hit = ch.findById(id);
            if (hit) return hit;
        }
        return null;
    }

    /** @param {(el: MockElement) => void} visitor */
    walk(visitor) {
        visitor(this);
        for (const ch of this.children) ch.walk(visitor);
    }

    /**
     * @param {string} type
     * @param {Function} fn
     */
    addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, []);
        this.listeners.get(type)?.push(fn);
    }

    /**
     * @param {string} type
     * @param {Record<string, any>} [evt]
     */
    async dispatchEvent(type, evt = {}) {
        const list = this.listeners.get(type) || [];
        const eventObj = { type, target: this, currentTarget: this, preventDefault() {}, ...evt };
        for (const fn of list) {
            await fn(eventObj);
        }
    }
}

function createMockDom() {
    /** @type {any} */
    const doc = {
        body: null,
        /** @param {string} tag */
        createElement(tag) {
            return new MockElement(tag, doc);
        },
        /** @param {string} id */
        getElementById(id) {
            return doc.body ? doc.body.findById(id) : null;
        },
    };
    doc.body = new MockElement('body', doc, 'mock_body');
    const mount = new MockElement('div', doc, 'st_sb_lan_qr_mount');
    doc.body.appendChild(mount);
    return { doc, mount };
}

function makePrimaryIfaces() {
    return {
        'Wi-Fi': [
            { address: '192.168.1.10', netmask: '255.255.255.0', family: 'IPv4', internal: false, cidr: '192.168.1.10/24' },
        ],
    };
}

/**
 * @param {string} tmpRoot
 * @param {string[]} whitelistEntries
 * @param {Record<string, any> | (() => Record<string, any>)} [rawIfaces]
 */
async function queryLanInfo(tmpRoot, whitelistEntries, rawIfaces = makePrimaryIfaces()) {
    const plugin = await import('../templates/st-v10-server-plugin.mjs');
    const yamlLines = [
        'port: 8000',
        'listen: true',
        'whitelistMode: true',
        'whitelist:',
        ...whitelistEntries.map((entry) => `  - "${entry}"`),
        '',
    ];
    fs.writeFileSync(path.join(tmpRoot, 'config.yaml'), yamlLines.join('\n'), 'utf8');

    const routes = { get: new Map(), post: new Map() };
    await plugin.init(
        {
            get: (/** @type {string} */ p, /** @type {Function} */ fn) => routes.get.set(p, fn),
            post: (/** @type {string} */ p, /** @type {Function} */ fn) => routes.post.set(p, fn),
        },
        {
            serverDirectory: tmpRoot,
            publicRoot: path.join(tmpRoot, 'public'),
            telemetryPath: path.join(tmpRoot, 'data', '_cache', 'telemetry.json'),
            rawIfaces,
        },
    );

    const out = { code: 200, jsonBody: /** @type {any} */ (null) };
    const fn = routes.get.get('/lan-info');
    assert.ok(fn, 'Missing GET /lan-info route');
    await fn(
        { method: 'GET', headers: {}, socket: { remoteAddress: '127.0.0.1', localPort: 8000 } },
        {
            setHeader() {},
            status(/** @type {number} */ c) { out.code = c; return this; },
            json(/** @type {any} */ b) { out.jsonBody = b; return this; },
        },
    );
    return out;
}

test('V14.2-3 /lan-info subnet detection: distinguishes single IPs, matching/broader/unrelated subnets, ranges & leaks zero raw IPs', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v142-subnet-'));
    try {
        // 1. Single IPs only + loopback -> hasLanWhitelist: true, hasSubnetWhitelist: false, whitelistMatchesPrimarySubnet: false, ZERO IP leak
        const singleIps = await queryLanInfo(tmpRoot, ['127.0.0.1', '::1', '192.168.1.5', '192.168.1.6', '192.168.1.7/32']);
        assert.equal(singleIps.code, 200);
        assert.equal(singleIps.jsonBody.hasLanWhitelist, true);
        assert.equal(singleIps.jsonBody.hasSubnetWhitelist, false);
        assert.equal(singleIps.jsonBody.whitelistMatchesPrimarySubnet, false);
        const serializedSingle = JSON.stringify(singleIps.jsonBody);
        for (const leaked of ['192.168.1.5', '192.168.1.6', '192.168.1.7', 'whitelist:']) {
            assert.equal(serializedSingle.includes(leaked), false, `/lan-info must never leak ${leaked}`);
        }
        assert.equal('whitelist' in singleIps.jsonBody, false);

        // 2. Exact /24 match
        const exact24 = await queryLanInfo(tmpRoot, ['::1', '127.0.0.1', '192.168.1.0/24']);
        assert.equal(exact24.jsonBody.hasSubnetWhitelist, true);
        assert.equal(exact24.jsonBody.whitelistMatchesPrimarySubnet, true);

        // 3. Broader /16 covering primary /24
        const broad16 = await queryLanInfo(tmpRoot, ['127.0.0.1', '192.168.0.0/16']);
        assert.equal(broad16.jsonBody.hasSubnetWhitelist, true);
        assert.equal(broad16.jsonBody.whitelistMatchesPrimarySubnet, true);

        // 4. Catch-all 0.0.0.0/0
        const catchAll = await queryLanInfo(tmpRoot, ['0.0.0.0/0']);
        assert.equal(catchAll.jsonBody.hasSubnetWhitelist, true);
        assert.equal(catchAll.jsonBody.whitelistMatchesPrimarySubnet, true);

        // 5. Unrelated subnet 10.0.0.0/24 against primary 192.168.1.0/24
        const unrelated = await queryLanInfo(tmpRoot, ['127.0.0.1', '10.0.0.0/24']);
        assert.equal(unrelated.jsonBody.hasSubnetWhitelist, true);
        assert.equal(unrelated.jsonBody.whitelistMatchesPrimarySubnet, false);

        // 6. IPv4 range covering full /24
        const fullRange = await queryLanInfo(tmpRoot, ['127.0.0.1', '192.168.1.0-192.168.1.255']);
        assert.equal(fullRange.jsonBody.hasSubnetWhitelist, true);
        assert.equal(fullRange.jsonBody.whitelistMatchesPrimarySubnet, true);

        // 7. Partial IPv4 range not covering full /24
        const partialRange = await queryLanInfo(tmpRoot, ['127.0.0.1', '192.168.1.10-192.168.1.20']);
        assert.equal(partialRange.jsonBody.hasSubnetWhitelist, true);
        assert.equal(partialRange.jsonBody.whitelistMatchesPrimarySubnet, false);

        // 8. Loopback CIDR only -> hasLanWhitelist: false, hasSubnetWhitelist: false
        const loopbackOnly = await queryLanInfo(tmpRoot, ['127.0.0.0/8', '::1/128']);
        assert.equal(loopbackOnly.jsonBody.hasLanWhitelist, false);
        assert.equal(loopbackOnly.jsonBody.hasSubnetWhitelist, false);
        assert.equal(loopbackOnly.jsonBody.whitelistMatchesPrimarySubnet, false);

        // 9. IPv6 CIDR only + no primary NIC fallback
        const v6Only = await queryLanInfo(tmpRoot, ['127.0.0.1', 'fe80::/64']);
        assert.equal(v6Only.jsonBody.hasSubnetWhitelist, true);
        assert.equal(v6Only.jsonBody.whitelistMatchesPrimarySubnet, false);

        const noNicFallback = await queryLanInfo(tmpRoot, ['192.168.1.0/24'], {});
        assert.equal(noNicFallback.jsonBody.primary, null);
        assert.equal(noNicFallback.jsonBody.hasSubnetWhitelist, true);
        assert.equal(noNicFallback.jsonBody.whitelistMatchesPrimarySubnet, true);
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});

test('V14.2-3 qr-lan-widget.js #st_sb_lan_qr_subnet_warn: visibility rules, backwards compat & XSS safety', async () => {
    const widget = await import('../extensions/ST-SpeedBoost/qr-lan-widget.js');

    /**
     * @param {Record<string, any>} payload
     */
    const mountAndOpen = async (payload) => {
        const { doc, mount } = createMockDom();
        const res = widget.mountInStLanQrWidget(mount, {
            hostname: '127.0.0.1',
            doc,
            fetchFn: async () => /** @type {any} */ ({ ok: true, status: 200, json: async () => payload }),
        });
        assert.equal(res.mounted, true);
        const toggleBtn = doc.getElementById('st_sb_lan_qr_toggle');
        assert.ok(toggleBtn);
        await toggleBtn.dispatchEvent('click');
        return { doc, mount, res };
    };

    const basePayload = {
        ok: true,
        listen: true,
        port: 8000,
        sslEnabled: false,
        whitelistMode: true,
        hasLanWhitelist: true,
        hasLegacyWhitelistTxt: false,
        primary: {
            name: 'Wi-Fi',
            address: '192.168.1.10',
            subnetCidr: '192.168.1.0/24',
            isVirtual: false,
            tag: 'Wi-Fi',
        },
        interfaces: [
            {
                name: 'Wi-Fi',
                address: '192.168.1.10',
                subnetCidr: '192.168.1.0/24',
                isVirtual: false,
                tag: 'Wi-Fi',
            },
        ],
        urls: [
            {
                name: 'Wi-Fi',
                address: '192.168.1.10',
                subnetCidr: '192.168.1.0/24',
                url: 'http://192.168.1.10:8000',
                isVirtual: false,
                tag: 'Wi-Fi',
            },
        ],
    };

    // 1. Both false -> visible
    const warnDom = await mountAndOpen({
        ...basePayload,
        hasSubnetWhitelist: false,
        whitelistMatchesPrimarySubnet: false,
    });
    const warnEl = warnDom.doc.getElementById('st_sb_lan_qr_subnet_warn');
    assert.ok(warnEl, '#st_sb_lan_qr_subnet_warn must exist');
    assert.notEqual(warnEl.style.display, 'none');
    assert.match(warnEl.textContent, /192\.168\.1\.0\/24/);
    assert.match(warnEl.textContent, /Bật LAN Gia Đình \(\/24\)/);
    assert.match(warnEl.textContent, /403/);
    warnDom.res.destroy?.();

    // 2. hasSubnetWhitelist true but whitelistMatchesPrimarySubnet false -> visible
    const mismatchDom = await mountAndOpen({
        ...basePayload,
        hasSubnetWhitelist: true,
        whitelistMatchesPrimarySubnet: false,
    });
    assert.notEqual(mismatchDom.doc.getElementById('st_sb_lan_qr_subnet_warn')?.style.display, 'none');
    mismatchDom.res.destroy?.();

    // 3. whitelistMatchesPrimarySubnet true & hasSubnetWhitelist true -> hidden
    const okDom = await mountAndOpen({
        ...basePayload,
        hasSubnetWhitelist: true,
        whitelistMatchesPrimarySubnet: true,
    });
    assert.equal(okDom.doc.getElementById('st_sb_lan_qr_subnet_warn')?.style.display, 'none');
    okDom.res.destroy?.();

    // 4. Undefined fields (v14.1 backwards compatibility) -> hidden
    const compatDom = await mountAndOpen(basePayload);
    assert.equal(compatDom.doc.getElementById('st_sb_lan_qr_subnet_warn')?.style.display, 'none');
    compatDom.res.destroy?.();

    // 5. listen: false -> hidden even when subnet flags are false
    const notListeningDom = await mountAndOpen({
        ...basePayload,
        listen: false,
        hasSubnetWhitelist: false,
        whitelistMatchesPrimarySubnet: false,
    });
    assert.equal(notListeningDom.doc.getElementById('st_sb_lan_qr_subnet_warn')?.style.display, 'none');
    notListeningDom.res.destroy?.();

    // 6. Malicious primary.subnetCidr is safely escaped via textContent
    const xssPayload = {
        ...basePayload,
        hasSubnetWhitelist: false,
        whitelistMatchesPrimarySubnet: false,
        primary: {
            ...basePayload.primary,
            subnetCidr: '<img src=x onerror=alert(1)>',
        },
    };
    const xssDom = await mountAndOpen(xssPayload);
    const xssWarn = xssDom.doc.getElementById('st_sb_lan_qr_subnet_warn');
    assert.ok(xssWarn);
    assert.notEqual(xssWarn.style.display, 'none');
    assert.equal(xssWarn.innerHTML, '');
    assert.ok(xssWarn.textContent.includes('<img src=x onerror=alert(1)>'));
    xssDom.mount.walk((/** @type {MockElement} */ el) => {
        assert.equal(el.innerHTML.includes('<img'), false, `Raw <img found in innerHTML of #${el.id}`);
    });
    xssDom.res.destroy?.();
});

test('V14.2-3 HTTP-LAN static cache: computeStaticCacheControl rules, exclusions, env override & middleware ETag/Cache-Control', async () => {
    const { computeStaticCacheControl, registerV8HttpOptimizer } = await import('../templates/st-v8-http-engine.js');
    assert.equal(typeof computeStaticCacheControl, 'function');

    // Loopback .js / .css stay no-cache
    assert.equal(computeStaticCacheControl('/scripts/app.js', '', true), 'no-cache');
    assert.equal(computeStaticCacheControl('/css/style.css', '', true), 'no-cache');
    assert.equal(computeStaticCacheControl('/scripts/mod.mjs', '', true), 'no-cache');

    // LAN non-loopback .js / .mjs / .css under /scripts/ and /css/ get max-age=300
    assert.equal(computeStaticCacheControl('/scripts/app.js', '', false), 'public, max-age=300');
    assert.equal(computeStaticCacheControl('/scripts/sub/mod.mjs', '', false), 'public, max-age=300');
    assert.equal(computeStaticCacheControl('/css/style.css', '', false), 'public, max-age=300');
    assert.equal(computeStaticCacheControl('/scripts/sub/theme.css', '', false), 'public, max-age=300');

    // Never-cache exclusions even on LAN or with ?v=123
    for (const [p, q] of [
        ['/', ''],
        ['/index.html', ''],
        ['/index.html', 'v=123'],
        ['/asset-manifest', ''],
        ['/asset-manifest', 'v=123'],
        ['/api/st-v8/asset-manifest', 'v=123'],
        ['/manifest.json', ''],
        ['/scripts/extensions/third-party/ST-SpeedBoost/manifest.json', ''],
        ['/scripts/extensions/third-party/ST-SpeedBoost/manifest.json', 'v=123'],
    ]) {
        assert.equal(computeStaticCacheControl(p, q, false), 'no-cache', `LAN ${p}?${q} must never cache`);
        assert.equal(computeStaticCacheControl(p, q, true), 'no-cache', `Loopback ${p}?${q} must never cache`);
    }

    // Long-TTL immutable prefixes & versioned query strings
    assert.equal(computeStaticCacheControl('/img/bg.png', '', false), 'public, max-age=86400');
    assert.equal(computeStaticCacheControl('/img/bg.png', '', true), 'public, max-age=86400');
    assert.equal(computeStaticCacheControl('/lib/foo.js', '', false), 'public, max-age=86400');
    assert.equal(computeStaticCacheControl('/webfonts/a.woff2', '', true), 'public, max-age=86400');
    assert.equal(computeStaticCacheControl('/scripts/app.js', 'v=123', false), 'public, max-age=86400');
    assert.equal(computeStaticCacheControl('/scripts/app.js', 'v=123', true), 'public, max-age=86400');
    assert.equal(computeStaticCacheControl('/css/style.css', 'foo=1&ver=2', true), 'public, max-age=86400');
    assert.equal(computeStaticCacheControl('/scripts/mod.mjs', 't=999', false), 'public, max-age=86400');

    // ST_LAN_STATIC_MAX_AGE env overrides
    assert.equal(computeStaticCacheControl('/scripts/app.js', '', false, '0'), 'no-cache');
    assert.equal(computeStaticCacheControl('/css/style.css', '', false, '0'), 'no-cache');
    assert.equal(computeStaticCacheControl('/scripts/app.js', '', false, '60'), 'public, max-age=60');
    assert.equal(computeStaticCacheControl('/scripts/app.js', '', false, '99999'), 'public, max-age=3600');
    assert.equal(computeStaticCacheControl('/scripts/app.js', '', false, 'invalid'), 'public, max-age=300');
    assert.equal(computeStaticCacheControl('/scripts/app.js', '', false, ''), 'public, max-age=300');

    // Live middleware verification with ETag + Cache-Control
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v142-http-'));
    try {
        const pubDir = path.join(tmpRoot, 'public');
        fs.mkdirSync(path.join(pubDir, 'scripts'), { recursive: true });
        fs.mkdirSync(path.join(pubDir, 'css'), { recursive: true });
        fs.writeFileSync(path.join(pubDir, 'scripts', 'app.js'), 'export const x = 1;\n', 'utf8');
        fs.writeFileSync(path.join(pubDir, 'css', 'style.css'), 'body{color:#fff}\n', 'utf8');

        /** @type {Function[]} */
        const middlewares = [];
        const fakeApp = {
            get() {},
            use(/** @type {Function} */ fn) { middlewares.push(fn); },
        };
        registerV8HttpOptimizer(fakeApp, { serverDirectory: tmpRoot });
        const staticMiddleware = middlewares[middlewares.length - 1];
        assert.equal(typeof staticMiddleware, 'function');

        const invokeStatic = async (/** @type {string} */ url, /** @type {string} */ remoteAddress) => {
            /** @type {{ statusCode: number, headers: Record<string, string>, ended: boolean }} */
            const res = {
                statusCode: 200,
                headers: {},
                ended: false,
                setHeader(/** @type {string} */ k, /** @type {string} */ v) {
                    this.headers[String(k).toLowerCase()] = String(v);
                },
                vary() {},
                status(/** @type {number} */ c) { this.statusCode = c; return this; },
                end() { this.ended = true; return this; },
            };
            let passedNext = false;
            await staticMiddleware(
                { method: 'GET', originalUrl: url, url, headers: {}, socket: { remoteAddress } },
                res,
                () => { passedNext = true; },
            );
            return { res, passedNext };
        };

        const loopJs = await invokeStatic('/scripts/app.js', '127.0.0.1');
        assert.equal(loopJs.passedNext, false);
        assert.equal(loopJs.res.headers['cache-control'], 'no-cache');
        assert.ok(loopJs.res.headers.etag?.startsWith('W/"'));

        const lanJs = await invokeStatic('/scripts/app.js', '192.168.1.3');
        assert.equal(lanJs.passedNext, false);
        assert.equal(lanJs.res.headers['cache-control'], 'public, max-age=300');
        assert.ok(lanJs.res.headers.etag?.startsWith('W/"'));

        const lanCss = await invokeStatic('/css/style.css', '192.168.1.3');
        assert.equal(lanCss.passedNext, false);
        assert.equal(lanCss.res.headers['cache-control'], 'public, max-age=300');
        assert.ok(lanCss.res.headers.etag?.startsWith('W/"'));
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});

test('V14.2-3 HTTP-LAN /img raster cache: serves /img/* rasters with max-age=86400 & no compression while falling through outside /img/', async () => {
    const { registerV8HttpOptimizer } = await import('../templates/st-v8-http-engine.js');
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v142-img-'));
    try {
        const pubDir = path.join(tmpRoot, 'public');
        fs.mkdirSync(path.join(pubDir, 'img'), { recursive: true });
        fs.mkdirSync(path.join(pubDir, 'characters'), { recursive: true });
        const pngPayload = Buffer.alloc(4096, 0x41);
        const webpPayload = Buffer.alloc(4096, 0x42);
        fs.writeFileSync(path.join(pubDir, 'img', 'bg.png'), pngPayload);
        fs.writeFileSync(path.join(pubDir, 'img', 'avatar.webp'), webpPayload);
        fs.writeFileSync(path.join(pubDir, 'characters', 'card.png'), pngPayload);

        /** @type {Function[]} */
        const middlewares = [];
        const fakeApp = {
            get() {},
            use(/** @type {Function} */ fn) { middlewares.push(fn); },
        };
        registerV8HttpOptimizer(fakeApp, { serverDirectory: tmpRoot });
        const staticMiddleware = middlewares[middlewares.length - 1];
        assert.equal(typeof staticMiddleware, 'function');

        const invokeStatic = async (/** @type {string} */ url, /** @type {string} */ remoteAddress) => {
            /** @type {{ statusCode: number, headers: Record<string, string>, ended: boolean, body: Buffer | null }} */
            const res = {
                statusCode: 200,
                headers: {},
                ended: false,
                body: null,
                setHeader(/** @type {string} */ k, /** @type {string} */ v) {
                    this.headers[String(k).toLowerCase()] = String(v);
                },
                vary() {},
                status(/** @type {number} */ c) { this.statusCode = c; return this; },
                end(/** @type {Buffer} */ b) { this.ended = true; this.body = b || null; return this; },
            };
            let passedNext = false;
            await staticMiddleware(
                {
                    method: 'GET',
                    originalUrl: url,
                    url,
                    headers: { 'accept-encoding': 'zstd, gzip' },
                    socket: { remoteAddress },
                },
                res,
                () => { passedNext = true; },
            );
            return { res, passedNext };
        };

        for (const ip of ['192.168.1.3', '127.0.0.1']) {
            const imgRes = await invokeStatic('/img/bg.png', ip);
            assert.equal(imgRes.passedNext, false, `${ip} /img/bg.png must be served by ramCache`);
            assert.equal(imgRes.res.headers['cache-control'], 'public, max-age=86400');
            assert.equal(imgRes.res.headers['content-type'], 'image/png');
            assert.ok(imgRes.res.headers.etag?.startsWith('W/"'));
            assert.equal(imgRes.res.headers['content-encoding'], undefined);
            assert.equal(imgRes.res.body?.length, pngPayload.length);
        }

        const webpRes = await invokeStatic('/img/avatar.webp', '192.168.1.3');
        assert.equal(webpRes.passedNext, false);
        assert.equal(webpRes.res.headers['cache-control'], 'public, max-age=86400');
        assert.equal(webpRes.res.headers['content-type'], 'image/webp');
        assert.equal(webpRes.res.headers['content-encoding'], undefined);

        const outsideRes = await invokeStatic('/characters/card.png', '192.168.1.3');
        assert.equal(outsideRes.passedNext, true, '.png outside /img/ must fall through via next()');
        assert.equal(outsideRes.res.ended, false);

        const traversalRes = await invokeStatic('/img/%2e%2e/characters/card.png', '192.168.1.3');
        assert.equal(traversalRes.passedNext, true, 'traversal out of /img/ must fall through/block');
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});

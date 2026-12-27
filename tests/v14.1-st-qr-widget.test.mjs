/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { PLUGIN_ROUTES } from '../modules/shared-constants.mjs';
import { ST_SPEEDBOOST_FILES } from '../modules/st-workspace.mjs';
import { encodeQrMatrix, renderQrSvg } from '../public/js/qr-svg.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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

    /**
     * @param {(el: MockElement) => void} visitor
     */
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
        execCommandResult: true,
        /** @type {string[]} */
        execCommandCalls: [],
        /** @param {string} tag */
        createElement(tag) {
            return new MockElement(tag, doc);
        },
        /** @param {string} id */
        getElementById(id) {
            return doc.body ? doc.body.findById(id) : null;
        },
        /** @param {string} cmd */
        execCommand(cmd) {
            doc.execCommandCalls.push(cmd);
            return doc.execCommandResult;
        },
    };
    doc.body = new MockElement('body', doc, 'mock_body');
    const mount = new MockElement('div', doc, 'st_sb_lan_qr_mount');
    doc.body.appendChild(mount);
    return { doc, mount };
}

function makeSampleRawIfaces() {
    return {
        'Loopback Pseudo-Interface 1': [
            { address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', internal: true, cidr: '127.0.0.1/8' },
            { address: '::1', netmask: 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', family: 'IPv6', internal: true, cidr: '::1/128' },
        ],
        'vEthernet (WSL)': [
            { address: '172.24.16.1', netmask: '255.255.240.0', family: 'IPv4', internal: false, cidr: '172.24.16.1/20' },
        ],
        'vEthernet (Default Switch)': [
            { address: '172.29.80.1', netmask: '255.255.240.0', family: 'IPv4', internal: false, cidr: '172.29.80.1/20' },
        ],
        'VMware Network Adapter VMnet8': [
            { address: '192.168.152.1', netmask: '255.255.255.0', family: 'IPv4', internal: false, cidr: '192.168.152.1/24' },
        ],
        docker0: [
            { address: '172.17.0.1', netmask: '255.255.0.0', family: 'IPv4', internal: false, cidr: '172.17.0.1/16' },
        ],
        Tailscale: [
            { address: '100.88.12.5', netmask: '255.192.0.0', family: 'IPv4', internal: false, cidr: '100.88.12.5/10' },
        ],
        'Radmin VPN': [
            { address: '26.55.12.3', netmask: '255.0.0.0', family: 'IPv4', internal: false, cidr: '26.55.12.3/8' },
        ],
        'Ethernet Unplugged': [
            { address: '169.254.12.34', netmask: '255.255.0.0', family: 'IPv4', internal: false, cidr: '169.254.12.34/16' },
        ],
        'Wi-Fi': [
            { address: 'fe80::1', netmask: 'ffff:ffff:ffff:ffff::', family: 'IPv6', internal: false, cidr: 'fe80::1/64' },
            { address: '192.168.1.42', netmask: '255.255.255.0', family: 'IPv4', internal: false, cidr: '192.168.1.42/24' },
        ],
    };
}

test('V14.1-5 server GET /lan-info: enforces strict loopback boundary, filters NICs, is read-only & leaks zero secrets/paths', async () => {
    const plugin = await import('../templates/st-v10-server-plugin.mjs');
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v141-laninfo-'));

    try {
        const secretPass = 'TopSecretLanPassword!99';
        const secretApiKey = 'sk-never-leak-this-secret-key';
        const configYaml = [
            '# SillyTavern config',
            'port: 8123',
            'listen: true',
            'whitelistMode: true',
            'whitelist:',
            '  - ::1',
            '  - 127.0.0.1',
            '  - 192.168.1.0/24',
            'basicAuthMode: true',
            'basicAuthUser:',
            '  username: lan-owner',
            `  password: "${secretPass}"`,
            'ssl:',
            '  enabled: false',
            '',
        ].join('\n');
        const configPath = path.join(tmpRoot, 'config.yaml');
        fs.writeFileSync(configPath, configYaml, 'utf8');
        fs.writeFileSync(path.join(tmpRoot, 'whitelist.txt'), '127.0.0.1\n', 'utf8');
        fs.mkdirSync(path.join(tmpRoot, 'data', 'default-user'), { recursive: true });
        fs.writeFileSync(
            path.join(tmpRoot, 'data', 'default-user', 'secrets.json'),
            JSON.stringify({ api_key_openai: secretApiKey }),
            'utf8',
        );

        const routes = { get: new Map(), post: new Map() };
        const fakeRouter = {
            get: (/** @type {string} */ p, /** @type {Function} */ fn) => routes.get.set(p, fn),
            post: (/** @type {string} */ p, /** @type {Function} */ fn) => routes.post.set(p, fn),
        };
        await plugin.init(fakeRouter, {
            serverDirectory: tmpRoot,
            publicRoot: path.join(tmpRoot, 'public'),
            telemetryPath: path.join(tmpRoot, 'data', '_cache', 'telemetry.json'),
            rawIfaces: makeSampleRawIfaces(),
        });

        const invokeGet = async (/** @type {string} */ routePath, /** @type {Record<string, any>} */ reqOverrides = {}) => {
            const fn = routes.get.get(routePath);
            assert.ok(fn, `Missing GET route ${routePath}`);
            /** @type {{ code: number, jsonBody: any, headers: Record<string, string> }} */
            const out = { code: 200, jsonBody: null, headers: {} };
            const req = {
                method: 'GET',
                headers: {},
                socket: { remoteAddress: '127.0.0.1', localPort: 8000 },
                ...reqOverrides,
            };
            const res = {
                setHeader(/** @type {string} */ k, /** @type {string} */ v) {
                    out.headers[String(k).toLowerCase()] = String(v);
                },
                status(/** @type {number} */ c) {
                    out.code = c;
                    return this;
                },
                json(/** @type {any} */ b) {
                    out.jsonBody = b;
                    return this;
                },
            };
            await fn(req, res);
            return out;
        };

        // /health must list /lan-info in routes
        const health = await invokeGet('/health');
        assert.equal(health.code, 200);
        assert.ok(Array.isArray(health.jsonBody?.routes));
        assert.equal(health.jsonBody.routes.includes('/lan-info'), true);

        // Remote IP -> 403
        for (const remoteReq of [
            { socket: { remoteAddress: '192.168.1.50' }, headers: {} },
            { socket: { remoteAddress: '::ffff:192.168.1.50' }, headers: {} },
            { socket: {}, ip: '192.168.1.50', headers: {} },
            { socket: { remoteAddress: '127.0.0.1' }, ip: '192.168.1.50', headers: {} },
            { socket: {}, headers: {} },
        ]) {
            const r = await invokeGet('/lan-info', remoteReq);
            assert.equal(r.code, 403, `Expected 403 for ${JSON.stringify(remoteReq)}`);
            assert.equal(r.jsonBody?.ok, false);
            assert.equal(r.jsonBody?.error, 'Loopback only');
        }

        // Loopback WITH x-forwarded-for, x-real-ip, or RFC 7239 Forwarded -> 403
        for (const proxyHeaders of [
            { 'x-forwarded-for': '192.168.1.50' },
            { 'x-forwarded-for': '127.0.0.1' },
            { 'X-Forwarded-For': '192.168.1.50' },
            { 'x-real-ip': '192.168.1.50' },
            { 'X-Real-IP': '10.0.0.2' },
            { Forwarded: 'for=192.168.1.50' },
            { forwarded: 'for=127.0.0.1;proto=https' },
        ]) {
            const r = await invokeGet('/lan-info', {
                socket: { remoteAddress: '127.0.0.1' },
                headers: proxyHeaders,
            });
            assert.equal(r.code, 403, `Expected 403 for proxy headers ${JSON.stringify(proxyHeaders)}`);
            assert.equal(r.jsonBody?.ok, false);
            assert.equal(r.jsonBody?.error, 'Loopback only');
        }

        // Clean loopback addresses -> 200
        for (const addr of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
            const res = await invokeGet('/lan-info', {
                socket: { remoteAddress: addr, localPort: 8123 },
                headers: {},
            });
            assert.equal(res.code, 200, `Expected 200 for clean loopback ${addr}`);
            assert.equal(res.jsonBody?.ok, true);
            assert.equal(res.jsonBody.listen, true);
            assert.equal(res.jsonBody.port, 8123);
            assert.equal(res.jsonBody.sslEnabled, false);
            assert.equal(res.jsonBody.whitelistMode, true);
            assert.equal(res.jsonBody.hasLanWhitelist, true);
            assert.equal(res.jsonBody.hasLegacyWhitelistTxt, true);

            assert.ok(res.jsonBody.primary);
            assert.equal(res.jsonBody.primary.name, 'Wi-Fi');
            assert.equal(res.jsonBody.primary.address, '192.168.1.42');
            assert.equal(res.jsonBody.primary.subnetCidr, '192.168.1.0/24');
            assert.equal(res.jsonBody.primary.isVirtual, false);

            assert.equal(res.jsonBody.interfaces[0].address, '192.168.1.42');
            assert.equal(res.jsonBody.interfaces.some((/** @type {any} */ i) => i.address === '127.0.0.1'), false);
            assert.equal(res.jsonBody.interfaces.some((/** @type {any} */ i) => i.address.startsWith('169.254.')), false);
            assert.equal(res.jsonBody.interfaces.some((/** @type {any} */ i) => i.address.includes(':')), false);

            const virtualNames = new Set(
                res.jsonBody.interfaces.filter((/** @type {any} */ i) => i.isVirtual).map((/** @type {any} */ i) => i.name),
            );
            assert.equal(virtualNames.has('vEthernet (WSL)'), true);
            assert.equal(virtualNames.has('Tailscale'), true);
            assert.equal(virtualNames.has('Radmin VPN'), true);
            assert.equal(virtualNames.has('docker0'), true);

            assert.ok(Array.isArray(res.jsonBody.urls) && res.jsonBody.urls.length === res.jsonBody.interfaces.length);
            assert.deepEqual(res.jsonBody.urls[0], {
                name: 'Wi-Fi',
                address: '192.168.1.42',
                subnetCidr: '192.168.1.0/24',
                url: 'http://192.168.1.42:8123',
                isVirtual: false,
                tag: 'Wi-Fi',
            });

            // Zero secrets, passwords, or filesystem paths leaked
            const serialized = JSON.stringify(res.jsonBody);
            for (const forbidden of [secretPass, secretApiKey, 'lan-owner', tmpRoot, 'config.yaml', 'dataRoot', 'stPath', 'configPath']) {
                assert.equal(serialized.includes(forbidden), false, `/lan-info must never leak "${forbidden}"`);
            }
        }

        // Strictly read-only: config.yaml on disk untouched
        assert.equal(fs.readFileSync(configPath, 'utf8'), configYaml);

        // SSL enabled + flow whitelist with loopback only + no whitelist.txt
        fs.unlinkSync(path.join(tmpRoot, 'whitelist.txt'));
        fs.writeFileSync(configPath, [
            'port: 8443',
            'listen: false',
            'whitelistMode: true',
            "whitelist: ['::1', '127.0.0.1']",
            'ssl:',
            '  enabled: true',
            '',
        ].join('\n'), 'utf8');
        const sslRes = await invokeGet('/lan-info', {
            socket: { remoteAddress: '127.0.0.1', localPort: 8443 },
            headers: {},
        });
        assert.equal(sslRes.code, 200);
        assert.equal(sslRes.jsonBody.listen, false);
        assert.equal(sslRes.jsonBody.sslEnabled, true);
        assert.equal(sslRes.jsonBody.hasLanWhitelist, false);
        assert.equal(sslRes.jsonBody.hasLegacyWhitelistTxt, false);
        assert.equal(sslRes.jsonBody.urls[0].url, 'https://192.168.1.42:8443');

        // Graceful fallback when config.yaml is missing + os.networkInterfaces throws EACCES
        fs.unlinkSync(configPath);
        const errRoutes = { get: new Map(), post: new Map() };
        await plugin.init(
            {
                get: (/** @type {string} */ p, /** @type {Function} */ fn) => errRoutes.get.set(p, fn),
                post: (/** @type {string} */ p, /** @type {Function} */ fn) => errRoutes.post.set(p, fn),
            },
            {
                serverDirectory: tmpRoot,
                publicRoot: path.join(tmpRoot, 'public'),
                telemetryPath: path.join(tmpRoot, 'data', '_cache', 'telemetry-err.json'),
                rawIfaces: () => {
                    throw Object.assign(new Error('uv_interface_addresses returned EACCES'), { code: 'EACCES' });
                },
            },
        );
        const fallbackOut = { code: 200, jsonBody: null };
        await errRoutes.get.get('/lan-info')(
            { method: 'GET', headers: {}, socket: { remoteAddress: '127.0.0.1', localPort: 8222 } },
            {
                setHeader() {},
                status(/** @type {number} */ c) { fallbackOut.code = c; return this; },
                json(/** @type {any} */ b) { fallbackOut.jsonBody = b; return this; },
            },
        );
        assert.equal(fallbackOut.code, 200);
        assert.equal(fallbackOut.jsonBody?.ok, true);
        assert.equal(fallbackOut.jsonBody?.listen, false);
        assert.equal(fallbackOut.jsonBody?.port, 8222);
        assert.equal(fallbackOut.jsonBody?.primary, null);
        assert.deepEqual(fallbackOut.jsonBody?.interfaces, []);
        assert.deepEqual(fallbackOut.jsonBody?.urls, []);
        assert.equal(JSON.stringify(fallbackOut.jsonBody).includes(tmpRoot), false);
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});

test('V14.1-5 qr-lan-widget.js QR encoder matches public/js/qr-svg.mjs bit-for-bit across Versions 1-4 & escapes XSS', async () => {
    const widget = await import('../extensions/ST-SpeedBoost/qr-lan-widget.js');
    assert.equal(typeof widget.encodeCompactQrMatrix, 'function');
    assert.equal(typeof widget.renderCompactQrSvg, 'function');

    const samples = [
        'http://10.0:80',
        'http://192.168.1.42:8000',
        'http://192.168.100.200:8000/?v=141',
        'https://192.168.100.200:18000/?lan=1&v=14.10&mode=thin-client1',
    ];
    for (const s of samples) {
        const refMatrix = encodeQrMatrix(s);
        const compactMatrix = widget.encodeCompactQrMatrix(s);
        assert.equal(compactMatrix.version, refMatrix.version, `Version mismatch for ${s}`);
        assert.equal(compactMatrix.size, refMatrix.size, `Size mismatch for ${s}`);
        assert.equal(compactMatrix.mask, refMatrix.mask, `Mask mismatch for ${s}`);
        assert.deepEqual(compactMatrix.modules, refMatrix.modules, `Module parity mismatch for ${s}`);
        assert.equal(widget.renderCompactQrSvg(s), renderQrSvg(s), `SVG byte parity mismatch for ${s}`);
    }

    const svg = widget.renderCompactQrSvg('http://192.168.1.42:8000');
    assert.ok(svg.startsWith('<svg '));
    assert.ok(svg.includes('viewBox="0 0 33 33"'));
    assert.ok(svg.includes('<rect width="33" height="33" fill="#ffffff"/>'));
    assert.ok(svg.includes('<path fill="#0b1020" d="'));
    assert.ok(svg.includes('shape-rendering="crispEdges"'));

    const escaped = widget.renderCompactQrSvg('http://192.168.1.42:8000', {
        ariaLabel: 'QR "evil" <img src=x onerror=alert(1)> & test',
        darkColor: '#000" onload="alert(1)',
        lightColor: '#fff" onclick="evil()',
    });
    assert.equal(escaped.includes('<img'), false);
    assert.equal(escaped.includes(' onload="'), false);
    assert.equal(escaped.includes(' onclick="'), false);
    assert.ok(escaped.includes('aria-label="QR &quot;evil&quot; &lt;img src=x onerror=alert(1)&gt; &amp; test"'));

    assert.throws(() => widget.encodeCompactQrMatrix(''), RangeError);
    assert.throws(() => widget.renderCompactQrSvg('x'.repeat(107)), RangeError);
});

test('V14.1-5 mountInStLanQrWidget: hides on LAN phone, mounts on loopback, switches NIC without refetch, warns listen:false, escapes XSS & survives 404', async () => {
    const widget = await import('../extensions/ST-SpeedBoost/qr-lan-widget.js');

    // isLoopbackHost contract
    for (const yesHost of ['127.0.0.1', 'localhost', 'LOCALHOST', '::1', '[::1]']) {
        assert.equal(widget.isLoopbackHost(yesHost), true, `Expected loopback true for ${yesHost}`);
    }
    for (const noHost of ['192.168.1.10', '10.0.0.5', '0.0.0.0', 'example.com', '', null, undefined]) {
        assert.equal(widget.isLoopbackHost(/** @type {any} */ (noHost)), false, `Expected loopback false for ${String(noHost)}`);
    }

    // 1. Mobile / LAN browser NEVER sees QR widget
    const mobileDom = createMockDom();
    let mobileFetches = 0;
    const mobileRes = widget.mountInStLanQrWidget(mobileDom.mount, {
        hostname: '192.168.1.10',
        doc: mobileDom.doc,
        fetchFn: async () => {
            mobileFetches++;
            return /** @type {any} */ ({ ok: true, status: 200, json: async () => ({ ok: true }) });
        },
    });
    assert.equal(mobileRes.mounted, false);
    assert.equal(mobileRes.reason, 'not_loopback');
    assert.equal(mobileDom.mount.children.length, 0);
    assert.equal(mobileDom.mount.style.display, 'none');
    assert.equal(mobileFetches, 0);

    // 2. PC loopback (127.0.0.1): toggle fetch, render QR, NIC switch without refetch, XSS escape, listen:false banner & legacy whitelist.txt
    const pcDom = createMockDom();
    let fetchCount = 0;
    /** @type {string[]} */
    const fetchedUrls = [];
    const maliciousName = '<img src=x onerror=alert(1)> Wi-Fi';
    const maliciousTag = '<script>alert(2)</script>';

    let currentPayload = {
        ok: true,
        listen: true,
        port: 8000,
        sslEnabled: false,
        whitelistMode: true,
        hasLanWhitelist: true,
        hasLegacyWhitelistTxt: true,
        primary: {
            name: maliciousName,
            address: '192.168.1.42',
            subnetCidr: '192.168.1.0/24',
            isVirtual: false,
            tag: maliciousTag,
        },
        interfaces: [
            {
                name: maliciousName,
                address: '192.168.1.42',
                subnetCidr: '192.168.1.0/24',
                isVirtual: false,
                tag: maliciousTag,
            },
            {
                name: 'Tailscale',
                address: '100.88.12.5',
                subnetCidr: '100.88.12.0/24',
                isVirtual: true,
                tag: 'Tailscale / CGNAT',
            },
        ],
        urls: [
            {
                name: maliciousName,
                address: '192.168.1.42',
                subnetCidr: '192.168.1.0/24',
                url: 'http://192.168.1.42:8000',
                isVirtual: false,
                tag: maliciousTag,
            },
            {
                name: 'Tailscale',
                address: '100.88.12.5',
                subnetCidr: '100.88.12.0/24',
                url: 'http://100.88.12.5:8000',
                isVirtual: true,
                tag: 'Tailscale / CGNAT',
            },
        ],
    };

    const pcRes = widget.mountInStLanQrWidget(pcDom.mount, {
        hostname: '127.0.0.1',
        doc: pcDom.doc,
        nav: /** @type {any} */ ({}),
        fetchFn: async (/** @type {string} */ url) => {
            fetchCount++;
            fetchedUrls.push(String(url));
            return /** @type {any} */ ({
                ok: true,
                status: 200,
                json: async () => currentPayload,
            });
        },
    });
    assert.equal(pcRes.mounted, true);
    assert.equal(fetchCount, 0, 'Must not fetch until user expands QR widget');

    const toggleBtn = pcDom.doc.getElementById('st_sb_lan_qr_toggle');
    const panelEl = pcDom.doc.getElementById('st_sb_lan_qr_panel');
    assert.ok(toggleBtn);
    assert.ok(panelEl);
    assert.equal(panelEl.style.display, 'none');

    // Click toggle -> opens & fetches /api/plugins/st-lagfix-server/lan-info
    await toggleBtn.dispatchEvent('click');
    assert.equal(fetchCount, 1);
    assert.equal(fetchedUrls[0], '/api/plugins/st-lagfix-server/lan-info');
    assert.notEqual(panelEl.style.display, 'none');

    const badgeEl = pcDom.doc.getElementById('st_sb_lan_qr_badge');
    const selectEl = pcDom.doc.getElementById('st_sb_lan_qr_select');
    const qrBox = pcDom.doc.getElementById('st_sb_lan_qr_box');
    const urlEl = pcDom.doc.getElementById('st_sb_lan_qr_url');
    const copyBtn = pcDom.doc.getElementById('st_sb_lan_qr_copy');
    const legacyWarn = pcDom.doc.getElementById('st_sb_lan_qr_legacy_warn');
    const listenWarn = pcDom.doc.getElementById('st_sb_lan_qr_listen_warn');

    assert.ok(badgeEl && selectEl && qrBox && urlEl && copyBtn && legacyWarn && listenWarn);
    assert.match(badgeEl.textContent, /LAN: ĐANG BẬT/);
    assert.equal(urlEl.textContent, 'http://192.168.1.42:8000');
    assert.ok(qrBox.innerHTML.startsWith('<svg '));
    assert.ok(qrBox.innerHTML.includes(widget.renderCompactQrSvg('http://192.168.1.42:8000', {
        ariaLabel: 'Mã QR truy cập SillyTavern (http://192.168.1.42:8000)',
    })));
    assert.notEqual(legacyWarn.style.display, 'none');
    assert.match(legacyWarn.textContent, /whitelist\.txt/);
    assert.equal(listenWarn.style.display, 'none');

    // Verify XSS safety: malicious adapter name/tag only in textContent, NEVER in innerHTML of any element
    pcDom.mount.walk((el) => {
        assert.equal(el.innerHTML.includes('<img'), false, `Raw <img found in innerHTML of #${el.id}`);
        assert.equal(el.innerHTML.includes('<script'), false, `Raw <script found in innerHTML of #${el.id}`);
    });
    assert.equal(selectEl.options.length, 2);
    assert.ok(selectEl.options[0].textContent.includes(maliciousName));

    // Switch NIC -> updates QR SVG & URL immediately with ZERO additional fetch
    const firstSvg = qrBox.innerHTML;
    selectEl.value = selectEl.options[1].value;
    await selectEl.dispatchEvent('change');
    assert.equal(fetchCount, 1, 'Switching NIC must not trigger a new fetch');
    assert.equal(urlEl.textContent, 'http://100.88.12.5:8000');
    assert.notEqual(qrBox.innerHTML, firstSvg);
    assert.ok(qrBox.innerHTML.startsWith('<svg '));

    // Copy button fallback via execCommand('copy')
    await copyBtn.dispatchEvent('click');
    assert.deepEqual(pcDom.doc.execCommandCalls, ['copy']);

    // Collapse toggle hides panel without triggering fetch
    await toggleBtn.dispatchEvent('click');
    assert.equal(panelEl.style.display, 'none');
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(fetchCount, 1);

    // Re-open panel does not refetch once loaded
    await toggleBtn.dispatchEvent('click');
    assert.notEqual(panelEl.style.display, 'none');
    assert.equal(fetchCount, 1);

    // Refresh with listen: false -> shows amber badge + Optimizer guidance while still previewing QR
    currentPayload = {
        ...currentPayload,
        listen: false,
        hasLegacyWhitelistTxt: false,
    };
    const refreshBtn = pcDom.doc.getElementById('st_sb_lan_qr_refresh');
    assert.ok(refreshBtn);
    await refreshBtn.dispatchEvent('click');
    assert.equal(fetchCount, 2);
    assert.match(badgeEl.textContent, /LAN: ĐANG TẮT/);
    assert.notEqual(listenWarn.style.display, 'none');
    assert.match(listenWarn.textContent, /listen: false/);
    assert.match(listenWarn.textContent, /ST-LagFix Optimizer/);
    assert.match(listenWarn.textContent, /Windows Firewall/);
    assert.ok(qrBox.innerHTML.startsWith('<svg '), 'QR preview should still render when listen: false');
    pcRes.destroy?.();

    // 3. Plugin disabled (HTTP 404) -> graceful error state
    const errDom = createMockDom();
    const errRes = widget.mountInStLanQrWidget(errDom.mount, {
        hostname: 'localhost',
        doc: errDom.doc,
        fetchFn: async () => /** @type {any} */ ({ ok: false, status: 404, json: async () => ({}) }),
    });
    const errToggle = errDom.doc.getElementById('st_sb_lan_qr_toggle');
    assert.ok(errToggle);
    await errToggle.dispatchEvent('click');
    const errBox = errDom.doc.getElementById('st_sb_lan_qr_error');
    assert.ok(errBox);
    assert.notEqual(errBox.style.display, 'none');
    assert.match(errBox.textContent, /Server Plugin|enableServerPlugins/i);
    errRes.destroy?.();

    // 4. Empty NIC list -> shows clear message without crashing
    const emptyDom = createMockDom();
    const emptyRes = widget.mountInStLanQrWidget(emptyDom.mount, {
        hostname: '::1',
        doc: emptyDom.doc,
        fetchFn: async () => /** @type {any} */ ({
            ok: true,
            status: 200,
            json: async () => ({
                ok: true,
                listen: true,
                port: 8000,
                sslEnabled: false,
                whitelistMode: true,
                hasLanWhitelist: true,
                hasLegacyWhitelistTxt: false,
                primary: null,
                interfaces: [],
                urls: [],
            }),
        }),
    });
    const emptyToggle = emptyDom.doc.getElementById('st_sb_lan_qr_toggle');
    assert.ok(emptyToggle);
    await emptyToggle.dispatchEvent('click');
    const emptyErr = emptyDom.doc.getElementById('st_sb_lan_qr_error');
    assert.ok(emptyErr);
    assert.notEqual(emptyErr.style.display, 'none');
    assert.match(emptyErr.textContent, /IPv4 LAN/);
    emptyRes.destroy?.();
});

test('V14.1-5 invariants: index.js < 650 lines, ST_SPEEDBOOST_FILES & PLUGIN_ROUTES parity, standalone rules & drawer-ui wiring', () => {
    const indexSrc = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/index.js'), 'utf8');
    const indexLines = indexSrc.split(/\r?\n/).length;
    assert.ok(indexLines < 650, `extensions/ST-SpeedBoost/index.js must stay < 650 lines, found ${indexLines}`);

    assert.equal(ST_SPEEDBOOST_FILES.includes('qr-lan-widget.js'), true, 'ST_SPEEDBOOST_FILES must include qr-lan-widget.js');
    assert.equal(PLUGIN_ROUTES.LAN_INFO, '/api/plugins/st-lagfix-server/lan-info');

    const widgetSrc = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/qr-lan-widget.js'), 'utf8');
    assert.equal(/from\s+['"][^'"]*(?:modules\/|public\/|shared-constants\.mjs)/.test(widgetSrc), false);
    assert.ok(widgetSrc.includes('/api/plugins/st-lagfix-server/lan-info'));
    assert.ok(widgetSrc.includes('PolyForm Strict License 1.0.0'));

    const drawerSrc = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/drawer-ui.js'), 'utf8');
    assert.ok(drawerSrc.includes("from './qr-lan-widget.js'"));
    assert.ok(drawerSrc.includes('mountInStLanQrWidget'));
    assert.ok(drawerSrc.includes('st_sb_lan_qr_mount'));

    const pluginSrc = fs.readFileSync(path.join(REPO_ROOT, 'templates/st-v10-server-plugin.mjs'), 'utf8');
    assert.equal(/from\s+['"][^'"]*modules\//.test(pluginSrc), false);
    assert.ok(pluginSrc.includes("router.get('/lan-info'"));
    assert.equal(/powershell|New-NetFirewallRule|writeFileSync\([^)]*config\.yaml/i.test(pluginSrc), false);
});

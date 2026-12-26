/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { withMockStSandbox } from './helpers/mock-st-sandbox.mjs';
import { listBackups } from '../modules/patch-primitives.mjs';
import * as lanHelper from '../modules/lan-helper.mjs';
import * as serverPlugin from '../templates/st-v10-server-plugin.mjs';
import { createOptimizerServer, createNoopLogger } from '../modules/optimizer-controller.mjs';
import { initLanPanel, refreshLanPanel, buildLanPanelViewModel } from '../public/js/lan-panel.mjs';
import { renderQrSvg } from '../public/js/qr-svg.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

class MockClassList {
    /** @param {string} [initial] */
    constructor(initial = '') {
        this._set = new Set(String(initial || '').split(/\s+/).filter(Boolean));
    }
    /** @param {...string} names */
    add(...names) {
        for (const n of names) if (n) this._set.add(n);
    }
    /** @param {...string} names */
    remove(...names) {
        for (const n of names) this._set.delete(n);
    }
    /**
     * @param {string} name
     * @param {boolean} [force]
     */
    toggle(name, force) {
        if (force === undefined) {
            if (this._set.has(name)) {
                this._set.delete(name);
                return false;
            }
            this._set.add(name);
            return true;
        }
        if (force) {
            this._set.add(name);
            return true;
        }
        this._set.delete(name);
        return false;
    }
    /** @param {string} name */
    contains(name) {
        return this._set.has(name);
    }
    toString() {
        return [...this._set].join(' ');
    }
}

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
        this.style = {};
        /** @type {Map<string, Array<(evt: any) => any>>} */
        this.listeners = new Map();
        this.disabled = false;
        this.checked = false;
        this.selected = false;
        this.open = false;
        this._value = '';
        this._textContent = '';
        this._innerHTML = '';
        this.classList = new MockClassList();
    }
    get className() { return this.classList.toString(); }
    set className(val) { this.classList = new MockClassList(val); }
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
            for (const c of this.children) c.selected = c.value === this._value;
        }
    }
    get options() { return this.children.filter((c) => c.tagName === 'OPTION'); }
    get textContent() {
        return this.children.length > 0
            ? this._textContent + this.children.map((c) => c.textContent).join('')
            : this._textContent;
    }
    set textContent(val) {
        this.children = [];
        this._innerHTML = '';
        this._textContent = String(val ?? '');
    }
    get innerHTML() { return this._innerHTML; }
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
        this.attributes.set(k, String(v));
        if (k === 'id') this.id = String(v);
        if (k === 'class') this.className = String(v);
    }
    /** @param {string} k */
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    /** @param {MockElement} child */
    appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        if (this.tagName === 'SELECT' && child.selected) this._value = child.value;
        return child;
    }
    /**
     * @param {string} type
     * @param {(evt: any) => any} fn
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

function createTermuxLanMockDom() {
    const byId = new Map();
    const doc = {
        body: /** @type {MockElement | null} */ (null),
        /** @param {string} tag */
        createElement(tag) { return new MockElement(tag, doc); },
        /** @param {string} id */
        getElementById(id) { return byId.get(id) || null; },
    };
    doc.body = new MockElement('body', doc);

    const specs = [
        ['details', 'groupLanMobile'],
        ['input', 'stPathInput'],
        ['div', 'lanStatusSummary'],
        ['select', 'lanNicSelect'],
        ['button', 'btnLanManualIpToggle'],
        ['div', 'lanManualIpWrap'],
        ['input', 'lanManualIpInput'],
        ['div', 'lanManualIpHint'],
        ['div', 'lanManualIpError'],
        ['code', 'lanUrlDisplay'],
        ['div', 'lanQrBox'],
        ['button', 'btnLanRefresh'],
        ['button', 'btnLanCopyUrl'],
        ['button', 'btnLanEnable'],
        ['button', 'btnLanDisable'],
        ['input', 'lanBasicAuthToggle'],
        ['div', 'lanBasicAuthFields'],
        ['input', 'lanBasicAuthUser'],
        ['input', 'lanBasicAuthPass'],
        ['div', 'lanActionMsg'],
        ['div', 'lanWarnings'],
        ['div', 'lanFirewallTitle'],
        ['div', 'lanFwWinDesc'],
        ['div', 'lanFirewallStatus'],
        ['div', 'lanFwWinActions'],
        ['button', 'btnLanFirewallAdd'],
        ['button', 'btnLanFirewallRemove'],
        ['div', 'lanFwManualWrap'],
        ['code', 'lanFwManualCmd'],
        ['button', 'btnLanCopyFwCmd'],
        ['div', 'lanFirewallMsg'],
    ];

    for (const [tag, id] of specs) {
        const el = new MockElement(tag, doc, id);
        if (id === 'lanBasicAuthFields' || id === 'lanActionMsg' || id === 'lanFirewallMsg' || id === 'lanManualIpWrap' || id === 'lanManualIpError') {
            el.classList.add('hidden');
        }
        byId.set(id, el);
        doc.body.appendChild(el);
    }

    return { doc, $: (/** @type {string} */ id) => doc.getElementById(id) };
}

/** @param {MockElement | null} el */
function collectAllInnerHtml(el) {
    if (!el) return '';
    let out = el.innerHTML || '';
    for (const child of el.children || []) out += collectAllInnerHtml(child);
    return out;
}

/**
 * @param {{ port: number, urlPath: string, body: string }} opts
 */
function postLoopbackJson({ port, urlPath, body }) {
    return new Promise((resolve, reject) => {
        const payload = Buffer.from(body, 'utf8');
        const req = http.request(
            {
                host: '127.0.0.1',
                port,
                method: 'POST',
                path: urlPath,
                headers: {
                    Host: `127.0.0.1:${port}`,
                    Origin: `http://127.0.0.1:${port}`,
                    'Sec-Fetch-Site': 'same-origin',
                    'X-ST-Optimizer-Request': '1',
                    'Content-Type': 'application/json',
                    'Content-Length': payload.length,
                },
            },
            (res) => {
                /** @type {Buffer[]} */
                const chunks = [];
                res.on('data', (chunk) => chunks.push(chunk));
                res.on('end', () => {
                    const text = Buffer.concat(chunks).toString('utf8');
                    let json = null;
                    try { json = JSON.parse(text); } catch {}
                    resolve({ status: res.statusCode, text, json });
                });
            },
        );
        req.on('error', reject);
        req.end(payload);
    });
}

test('V14.3-5: validateManualLanIpv4 accepts valid LAN IPv4 (/24) and rejects unsafe/malformed inputs', () => {
    const validateManualLanIpv4 = /** @type {any} */ (lanHelper).validateManualLanIpv4;
    assert.equal(typeof validateManualLanIpv4, 'function', 'lan-helper.mjs must export validateManualLanIpv4');

    assert.deepEqual(validateManualLanIpv4('192.168.1.44'), {
        ok: true,
        address: '192.168.1.44',
        subnetCidr: '192.168.1.0/24',
    });
    assert.deepEqual(validateManualLanIpv4('10.20.30.40'), {
        ok: true,
        address: '10.20.30.40',
        subnetCidr: '10.20.30.0/24',
    });
    assert.deepEqual(validateManualLanIpv4('172.16.5.9'), {
        ok: true,
        address: '172.16.5.9',
        subnetCidr: '172.16.5.0/24',
    });

    const invalidInputs = [
        '',
        '   ',
        '127.0.0.1',
        '127.0.1.1',
        '0.0.0.0',
        '0.10.20.30',
        '169.254.1.2',
        '224.0.0.1',
        '239.255.255.250',
        '255.255.255.255',
        '192.168.1.256',
        '192.168.1.0/24',
        '192.168.1.1\n- evil',
        '192.168.1.44\r\n',
        ' 192.168.1.44',
        '192.168.1.44 ',
        '192.168.01.44',
        '*',
        '192.168.*.*',
        'not-an-ip',
        '::1',
        null,
        undefined,
        12345,
    ];
    for (const bad of invalidInputs) {
        const res = validateManualLanIpv4(bad);
        assert.equal(res.ok, false, `Expected rejection for ${JSON.stringify(bad)}`);
        assert.ok(typeof res.error === 'string' && res.error.length > 0);
    }
});

test('V14.3-5: detectAndroidLanFallbackInterfaces runs ordered zero-shell fallback chain cleanly', () => {
    const detectAndroidLanFallbackInterfaces = /** @type {any} */ (lanHelper).detectAndroidLanFallbackInterfaces;
    assert.equal(typeof detectAndroidLanFallbackInterfaces, 'function', 'lan-helper.mjs must export detectAndroidLanFallbackInterfaces');

    // (a) ip route get 1.1.1.1 success -> short-circuits immediately
    /** @type {Array<{ file: string, args: string[], opts: any }>} */
    const callsA = [];
    const resA = detectAndroidLanFallbackInterfaces({
        isAndroid: true,
        execFileSyncFn: (file, args, opts) => {
            callsA.push({ file, args, opts });
            if (file === 'ip' && args[0] === 'route') {
                return '1.1.1.1 via 192.168.1.1 dev wlan0 src 192.168.1.44 uid 10234 \n    cache\n';
            }
            throw new Error('should not invoke later fallbacks when ip route succeeds');
        },
    });
    assert.equal(callsA.length, 1);
    assert.equal(callsA[0].file, 'ip');
    assert.deepEqual(callsA[0].args, ['route', 'get', '1.1.1.1']);
    assert.equal(callsA[0].opts?.windowsHide, true);
    assert.ok(callsA[0].opts?.timeout >= 500 && callsA[0].opts?.timeout <= 1000);
    assert.equal(resA.detectionSource, 'termux-fallback');
    assert.equal(resA.interfaces.length, 1);
    assert.equal(resA.primary?.name, 'wlan0');
    assert.equal(resA.primary?.address, '192.168.1.44');
    assert.equal(resA.primary?.subnetCidr, '192.168.1.0/24');
    assert.equal(resA.primary?.tag, 'Wi-Fi');

    // (b) ip route fails -> fallback to ip -4 -o addr show skipping lo / 127.0.0.1 / 169.254.x.x
    /** @type {string[]} */
    const callsB = [];
    const resB = detectAndroidLanFallbackInterfaces({
        platform: 'android',
        execFileSyncFn: (file, args) => {
            callsB.push(`${file} ${args.join(' ')}`);
            if (file === 'ip' && args[0] === 'route') {
                throw Object.assign(new Error('Network is unreachable'), { code: 'ENETUNREACH' });
            }
            if (file === 'ip' && args[0] === '-4') {
                return [
                    '1: lo    inet 127.0.0.1/8 scope host lo\\       valid_lft forever preferred_lft forever',
                    '12: dummy0 inet 169.254.10.2/16 scope link dummy0\\ valid_lft forever preferred_lft forever',
                    '25: wlan0    inet 192.168.43.88/24 brd 192.168.43.255 scope global wlan0\\ valid_lft 3500sec',
                    '30: tailscale0 inet 100.77.1.2/10 scope global tailscale0\\ valid_lft forever',
                ].join('\n');
            }
            throw new Error('should not call termux-wifi-connectioninfo when ip addr succeeds');
        },
    });
    assert.deepEqual(callsB, ['ip route get 1.1.1.1', 'ip -4 -o addr show']);
    assert.equal(resB.detectionSource, 'termux-fallback');
    assert.equal(resB.interfaces.some((i) => i.name === 'lo' || i.address === '127.0.0.1'), false);
    assert.equal(resB.interfaces.some((i) => i.address.startsWith('169.254.')), false);
    assert.equal(resB.primary?.name, 'wlan0');
    assert.equal(resB.primary?.address, '192.168.43.88');
    assert.equal(resB.primary?.subnetCidr, '192.168.43.0/24');
    assert.equal(resB.primary?.tag, 'Điểm phát di động');
    assert.equal(resB.interfaces.length, 2);
    assert.equal(resB.interfaces[1].isVirtual, true);

    // (c) both ip commands fail -> fallback to termux-wifi-connectioninfo JSON
    /** @type {string[]} */
    const callsC = [];
    const resC = detectAndroidLanFallbackInterfaces({
        force: true,
        execFileSyncFn: (file, args) => {
            callsC.push(`${file} ${args.join(' ')}`.trim());
            if (file === 'ip') {
                throw Object.assign(new Error('Permission denied'), { code: 'EACCES' });
            }
            if (file === 'termux-wifi-connectioninfo') {
                return JSON.stringify({ ip: '192.168.1.77', ssid: 'HomeLAN', supplicant_state: 'COMPLETED' });
            }
            throw new Error(`unexpected binary ${file}`);
        },
    });
    assert.deepEqual(callsC, ['ip route get 1.1.1.1', 'ip -4 -o addr show', 'termux-wifi-connectioninfo']);
    assert.equal(resC.detectionSource, 'termux-fallback');
    assert.equal(resC.primary?.name, 'wlan0');
    assert.equal(resC.primary?.address, '192.168.1.77');
    assert.equal(resC.primary?.subnetCidr, '192.168.1.0/24');

    // (d) all commands fail (ENOENT / EACCES) -> clean empty result without throwing
    const resD = detectAndroidLanFallbackInterfaces({
        isAndroid: true,
        execFileSyncFn: (file) => {
            throw Object.assign(new Error(`${file}: not found`), { code: file === 'ip' ? 'EACCES' : 'ENOENT' });
        },
    });
    assert.deepEqual(resD, { primary: null, interfaces: [], detectionSource: 'none' });

    // (e) non-Android without force -> never spawns any command
    let spawnedOnWin = false;
    const resNonAndroid = detectAndroidLanFallbackInterfaces({
        platform: 'win32',
        isAndroid: false,
        env: {},
        execFileSyncFn: () => {
            spawnedOnWin = true;
            return '';
        },
    });
    assert.equal(spawnedOnWin, false);
    assert.deepEqual(resNonAndroid, { primary: null, interfaces: [], detectionSource: 'none' });

    // (f) getLanInterfaces integrates Android fallback when os.networkInterfaces() returns only lo or throws EACCES
    const loOnly = {
        lo: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', internal: true }],
    };
    const helperFallback = /** @type {any} */ (lanHelper.getLanInterfaces)(loOnly, {
        isAndroid: true,
        execFileSyncFn: (file, args) => {
            if (file === 'ip' && args[0] === 'route') return '1.1.1.1 via 192.168.1.1 dev wlan0 src 192.168.1.55\n';
            throw new Error('fail');
        },
    });
    assert.equal(helperFallback.detectionSource, 'termux-fallback');
    assert.equal(helperFallback.primary?.address, '192.168.1.55');

    const eaccesFallback = /** @type {any} */ (lanHelper.getLanInterfaces)(() => {
        throw Object.assign(new Error('uv_interface_addresses returned EACCES'), { code: 'EACCES' });
    }, {
        isAndroid: true,
        execFileSyncFn: (file) => {
            if (file === 'termux-wifi-connectioninfo') return JSON.stringify({ ip: '192.168.1.66' });
            throw new Error('EACCES');
        },
    });
    assert.equal(eaccesFallback.detectionSource, 'termux-fallback');
    assert.equal(eaccesFallback.primary?.address, '192.168.1.66');
    assert.equal(eaccesFallback.error, undefined);
});

/**
 * @param {string} file
 * @param {string[]} args
 */
function mockIpAddrFallbackExec(file, args) {
    if (file === 'ip' && args[0] === 'route') {
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
    }
    if (file === 'ip' && args[0] === '-4') {
        return [
            '1: lo inet 127.0.0.1/8 scope host lo',
            '18: wlan0 inet 192.168.1.88/24 brd 192.168.1.255 scope global wlan0',
        ].join('\n');
    }
    throw new Error('unexpected');
}

test('V14.3-5: st-v10-server-plugin.mjs collectLanInterfaces matches Android fallback parity and stays standalone & shell-free', () => {
    const loOnly = {
        lo: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', internal: true }],
    };

    const helperRes = /** @type {any} */ (lanHelper.getLanInterfaces)(loOnly, { isAndroid: true, execFileSyncFn: mockIpAddrFallbackExec });
    const pluginRes = /** @type {any} */ (serverPlugin.collectLanInterfaces)(loOnly, { isAndroid: true, execFileSyncFn: mockIpAddrFallbackExec });

    assert.equal(pluginRes.detectionSource, 'termux-fallback');
    assert.deepEqual(pluginRes.primary, helperRes.primary);
    assert.deepEqual(pluginRes.interfaces, helperRes.interfaces);

    // termux-wifi-connectioninfo fallback in plugin (and disconnected 0.0.0.0 rejection)
    const pluginWifi = /** @type {any} */ (serverPlugin.collectLanInterfaces)(loOnly, {
        platform: 'android',
        execFileSyncFn: (/** @type {string} */ file) => {
            if (file === 'termux-wifi-connectioninfo') return JSON.stringify({ ip: '10.0.0.42' });
            throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
        },
    });
    assert.equal(pluginWifi.detectionSource, 'termux-fallback');
    assert.equal(pluginWifi.primary?.address, '10.0.0.42');
    assert.equal(pluginWifi.primary?.subnetCidr, '10.0.0.0/24');

    const pluginWifiDisconnected = /** @type {any} */ (serverPlugin.collectLanInterfaces)(loOnly, {
        platform: 'android',
        execFileSyncFn: (/** @type {string} */ file) => {
            if (file === 'termux-wifi-connectioninfo') return JSON.stringify({ ip: '0.0.0.0' });
            throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
        },
    });
    assert.deepEqual(pluginWifiDisconnected, { primary: null, interfaces: [], detectionSource: 'none' });

    // Static zero-shell-injection & standalone checks
    const helperSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules/lan-helper.mjs'), 'utf8');
    const pluginSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v10-server-plugin.mjs'), 'utf8');
    for (const [label, src] of [['modules/lan-helper.mjs', helperSrc], ['templates/st-v10-server-plugin.mjs', pluginSrc]]) {
        assert.equal(/(?<!\.)\bexecSync\s*\(/.test(src), false, `${label} must never call execSync`);
        assert.equal(/(?<!\.)\bexec\s*\(/.test(src), false, `${label} must never call child_process.exec`);
        assert.equal(/import\s*\{[^}]*\bexec(?:Sync)?\b[^}]*\}\s*from\s*['"]node:child_process['"]/.test(src), false, `${label} must not import exec/execSync`);
        assert.equal(/shell\s*:\s*true/.test(src), false, `${label} must never set shell: true`);
    }
    assert.equal(/from\s+['"][^'"]*modules\//.test(pluginSrc), false, 'st-v10-server-plugin.mjs must never import modules/*');
});

test('V14.3-5: applyLanSetup rejects loopback-only whitelist with NO_LAN_WHITELIST before mutating config.yaml', async () => {
    await withMockStSandbox({ prefix: 'st-v143-guard-' }, async (sb) => {
        const origConfig = [
            'port: 8000',
            'listen: false',
            'whitelistMode: true',
            'whitelist:',
            '  - ::1',
            '  - 127.0.0.1',
            'basicAuthMode: false',
            '',
        ].join('\n');
        sb.write('config.yaml', origConfig);

        // Attempt to enable LAN with loopback-only whitelist -> NO_LAN_WHITELIST & untouched config.yaml
        const blocked = await lanHelper.applyLanSetup(sb.root, 'default-user', {
            listen: true,
            whitelistMode: true,
            rawIfaces: {},
            platform: 'android',
            isAndroid: true,
        });
        assert.equal(blocked.ok, false);
        assert.equal(/** @type {any} */ (blocked).code, 'NO_LAN_WHITELIST');
        assert.equal(blocked.changed, false);
        assert.equal(blocked.backupId, null);
        assert.equal(fs.readFileSync(path.join(sb.root, 'config.yaml'), 'utf8'), origConfig);
        assert.equal(listBackups(sb.root).length, 0);

        // Passing a valid LAN /24 CIDR succeeds and writes config.yaml with backup
        const okRes = await lanHelper.applyLanSetup(sb.root, 'default-user', {
            listen: true,
            whitelistMode: true,
            addWhitelistEntries: ['192.168.1.0/24'],
            rawIfaces: {},
            platform: 'android',
            isAndroid: true,
        });
        assert.equal(okRes.ok, true);
        assert.equal(okRes.changed, true);
        assert.ok(okRes.backupId);
        const updatedText = fs.readFileSync(path.join(sb.root, 'config.yaml'), 'utf8');
        assert.match(updatedText, /^listen: true$/m);
        assert.ok(updatedText.includes('192.168.1.0/24'));
        assert.equal(listBackups(sb.root).length, 1);

        // Subsequent call without addWhitelistEntries succeeds because config.yaml already has 192.168.1.0/24
        const alreadyHasLan = await lanHelper.applyLanSetup(sb.root, 'default-user', {
            listen: true,
            whitelistMode: true,
            rawIfaces: {},
            platform: 'android',
            isAndroid: true,
        });
        assert.equal(alreadyHasLan.ok, true);

        // Removing the only LAN whitelist entry while listen + whitelistMode are active -> NO_LAN_WHITELIST
        const removeOnlyLan = await lanHelper.applyLanSetup(sb.root, 'default-user', {
            listen: true,
            whitelistMode: true,
            removeWhitelistEntries: ['192.168.1.0/24'],
            rawIfaces: {},
            platform: 'android',
            isAndroid: true,
        });
        assert.equal(removeOnlyLan.ok, false);
        assert.equal(/** @type {any} */ (removeOnlyLan).code, 'NO_LAN_WHITELIST');
        assert.equal(fs.readFileSync(path.join(sb.root, 'config.yaml'), 'utf8'), updatedText);
    });
});

test('V14.3-5: optimizer-controller /api/lan/status passes isAndroid for Termux proot (platform=linux, isAndroid=true)', async () => {
    const server = createOptimizerServer({
        logger: createNoopLogger(),
        getSystemInfo: async () => ({
            platform: 'linux',
            isAndroid: true,
            cpu: { model: 'ARM64', threads: 8 },
            ram: { totalGB: 8, freeGB: 4 },
            gpus: [],
            disks: [],
            node: { version: process.version, major: 26, hasNativeCrc32: true, hasNativeZstd: true },
            bun: { installed: false, unsupportedOnAndroid: true },
        }),
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());

    try {
        await withMockStSandbox({ prefix: 'st-v143-proot-' }, async (sb) => {
            sb.write('config.yaml', 'port: 8000\nlisten: false\nwhitelistMode: true\nwhitelist:\n  - 127.0.0.1\n');
            const res = await postLoopbackJson({
                port,
                urlPath: '/api/lan/status',
                body: JSON.stringify({ stPath: sb.root }),
            });
            assert.equal(res.status, 200);
            assert.equal(res.json.ok, true);
            assert.equal(res.json.firewall.supported, false);
            const hint = String(res.json.firewall.platformHint || '');
            assert.match(hint, /Android|Termux/i);
            assert.match(hint, /termux-wake-lock/i);
            assert.equal(/\bufw\b|\bfirewalld\b/i.test(hint), false, `Termux proot must NOT return Linux ufw/firewalld hint: ${hint}`);
        });
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

test('V14.3-5: public/js/lan-panel.mjs hides Windows Firewall chrome on Android/Termux and gates #btnLanEnable on manual IPv4', async () => {
    const html = fs.readFileSync(path.join(ROOT_DIR, 'public/index.html'), 'utf8');
    for (const id of ['lanManualIpWrap', 'lanManualIpInput', 'lanManualIpError', 'lanFwWinDesc']) {
        assert.ok(html.includes(`id="${id}"`), `public/index.html missing id="${id}"`);
    }

    const { doc, $ } = createTermuxLanMockDom();
    const prevDoc = globalThis.document;
    globalThis.document = /** @type {any} */ (doc);

    /** @type {any[]} */
    const applyCalls = [];
    const androidEmptyStatus = {
        ok: true,
        isAndroid: true,
        stPath: '/data/data/com.termux/files/home/SillyTavern',
        port: 8000,
        scheme: /** @type {'http' | 'https'} */ ('http'),
        stRunning: true,
        config: {
            exists: true,
            port: 8000,
            listen: false,
            whitelistMode: true,
            whitelist: ['::1', '127.0.0.1'],
            basicAuthMode: false,
            basicAuthUsername: '',
            basicAuthIsDefault: false,
            sslEnabled: false,
            hostWhitelistEnabled: false,
            enableUserAccounts: false,
            privateAddressWhitelistMode: null,
        },
        interfaces: [],
        primaryInterface: null,
        firewall: {
            supported: false,
            networkCategory: /** @type {'private' | 'public' | 'domain' | 'unknown'} */ ('unknown'),
            networkName: '',
            hasPortRule: false,
            hasManagedRule: false,
            ruleName: 'ST-LagFix-SillyTavern-LAN-Private',
            manualAddCmd: 'New-NetFirewallRule -LocalPort 8000',
            manualRemoveCmd: 'Remove-NetFirewallRule',
            platformHint: 'Trên Android / Termux: không cần mở Windows Firewall, chỉ cần cùng mạng Wi-Fi. Hãy chạy SillyTavern bằng bash start-fast.sh để giữ termux-wake-lock.',
            publicInterfaces: [],
        },
        primaryUrl: null,
        urls: [],
        warnings: [],
    };

    const ctx = {
        $,
        state: {
            scan: { stPath: '/data/data/com.termux/files/home/SillyTavern' },
            system: { isAndroid: true, platform: 'android' },
        },
        api: async (url, opts) => {
            const body = opts?.body ? JSON.parse(opts.body) : null;
            if (url === '/api/lan/status') return androidEmptyStatus;
            if (url === '/api/lan/apply') {
                applyCalls.push(body);
                return {
                    ok: true,
                    changed: true,
                    backupId: 'bk-termux-1',
                    needsStRestart: true,
                    status: {
                        ...androidEmptyStatus,
                        config: {
                            ...androidEmptyStatus.config,
                            listen: true,
                            whitelist: ['::1', '127.0.0.1', ...(body.addWhitelistEntries || [])],
                        },
                    },
                };
            }
            return { ok: false, error: 'unexpected' };
        },
    };

    try {
        initLanPanel(ctx);
        await refreshLanPanel(ctx);

        // 1. Windows Firewall chrome hidden when !firewall.supported; Termux wake-lock guidance visible
        assert.equal($('btnLanFirewallAdd')?.classList.contains('hidden'), true);
        assert.equal($('btnLanFirewallRemove')?.classList.contains('hidden'), true);
        assert.equal($('lanFwManualWrap')?.classList.contains('hidden'), true);
        assert.equal($('lanFwWinDesc')?.classList.contains('hidden'), true);
        assert.equal($('lanFwWinActions')?.classList.contains('hidden'), true);
        assert.match($('lanFirewallStatus')?.textContent || '', /termux-wake-lock/i);
        assert.match($('lanFirewallStatus')?.textContent || '', /start-fast\.sh/i);

        // 2. Manual IPv4 row shown automatically when interfaces is empty; #btnLanEnable disabled
        assert.equal($('lanManualIpWrap')?.classList.contains('hidden'), false);
        assert.equal($('btnLanEnable')?.disabled, true);

        // 3. Invalid manual IPv4 -> shows error via textContent, keeps #btnLanEnable disabled, blocks POST
        const manualInput = $('lanManualIpInput');
        assert.ok(manualInput);
        manualInput.value = '127.0.0.1';
        await manualInput.dispatchEvent('input');
        assert.equal($('lanManualIpError')?.classList.contains('hidden'), false);
        assert.equal($('btnLanEnable')?.disabled, true);
        await $('btnLanEnable')?.dispatchEvent('click');
        assert.equal(applyCalls.length, 0);

        // XSS attempt in manual IP input never enters innerHTML
        manualInput.value = '<img src=x onerror=alert(1)>';
        await manualInput.dispatchEvent('input');
        assert.equal(collectAllInnerHtml($('lanManualIpError')).includes('<img'), false);
        assert.equal($('btnLanEnable')?.disabled, true);

        // 4. Valid manual IPv4 -> clears error, enables #btnLanEnable, renders live QR SVG & posts /24 whitelist
        manualInput.value = '192.168.1.44';
        await manualInput.dispatchEvent('input');
        assert.equal($('lanManualIpError')?.classList.contains('hidden'), true);
        assert.equal($('btnLanEnable')?.disabled, false);
        assert.equal($('lanUrlDisplay')?.textContent, 'http://192.168.1.44:8000');

        const expectedSvg = renderQrSvg('http://192.168.1.44:8000', {
            quietZone: 4,
            ariaLabel: 'Mã QR truy cập SillyTavern (http://192.168.1.44:8000)',
        });
        assert.equal($('lanQrBox')?.innerHTML, expectedSvg);

        await $('btnLanEnable')?.dispatchEvent('click');
        assert.equal(applyCalls.length, 1);
        assert.deepEqual(applyCalls[0], {
            stPath: '/data/data/com.termux/files/home/SillyTavern',
            listen: true,
            whitelistMode: true,
            addWhitelistEntries: ['192.168.1.0/24'],
        });

        // 5. Existing non-loopback whitelist allows enabling even with empty interfaces & empty manual IP
        const existingWlVm = /** @type {any} */ (buildLanPanelViewModel)({
            ...androidEmptyStatus,
            config: {
                ...androidEmptyStatus.config,
                whitelist: ['::1', '127.0.0.1', '192.168.1.0/24'],
            },
        });
        assert.equal(existingWlVm.config?.hasLanWhitelist, true);
        assert.equal(existingWlVm.canEnableLan, true);
    } finally {
        globalThis.document = prevDoc;
    }
});

test('V14.3-5 regression: VPN route (tun0/wg0/tailscale0) falls through to discover wlan0 in helper and plugin', () => {
    /** @type {string[]} */
    const helperCalls = [];
    const helperExec = (/** @type {string} */ file, /** @type {string[]} */ args) => {
        helperCalls.push(`${file} ${args.join(' ')}`.trim());
        if (file === 'ip' && args[0] === 'route') {
            return '1.1.1.1 via 10.8.0.1 dev tun0 src 10.8.0.2 uid 10234\n';
        }
        if (file === 'ip' && args[0] === '-4') {
            return [
                '1: lo inet 127.0.0.1/8 scope host lo',
                '19: tun0 inet 10.8.0.2/24 scope global tun0',
                '22: wlan0 inet 192.168.1.44/24 brd 192.168.1.255 scope global wlan0',
            ].join('\n');
        }
        throw new Error('should not invoke termux-wifi-connectioninfo once wlan0 is found');
    };

    const helperRes = lanHelper.detectAndroidLanFallbackInterfaces({
        isAndroid: true,
        execFileSyncFn: helperExec,
    });
    assert.deepEqual(helperCalls, ['ip route get 1.1.1.1', 'ip -4 -o addr show']);
    assert.equal(helperRes.detectionSource, 'termux-fallback');
    assert.equal(helperRes.primary?.name, 'wlan0');
    assert.equal(helperRes.primary?.address, '192.168.1.44');
    assert.equal(helperRes.primary?.isVirtual, false);
    assert.equal(helperRes.interfaces[0]?.name, 'wlan0');
    assert.equal(helperRes.interfaces.some((i) => i.name === 'tun0' && i.isVirtual), true);

    const loOnly = {
        lo: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', internal: true }],
    };
    /** @type {string[]} */
    const pluginCalls = [];
    const pluginRes = /** @type {any} */ (serverPlugin.collectLanInterfaces)(loOnly, {
        isAndroid: true,
        execFileSyncFn: (/** @type {string} */ file, /** @type {string[]} */ args) => {
            pluginCalls.push(`${file} ${args.join(' ')}`.trim());
            return helperExec(file, args);
        },
    });
    assert.deepEqual(pluginCalls, ['ip route get 1.1.1.1', 'ip -4 -o addr show']);
    assert.equal(pluginRes.detectionSource, 'termux-fallback');
    assert.equal(pluginRes.primary?.name, 'wlan0');
    assert.equal(pluginRes.primary?.address, '192.168.1.44');
    assert.equal(pluginRes.interfaces[0]?.name, 'wlan0');
    assert.equal(pluginRes.interfaces.some((i) => i.name === 'tun0' && i.isVirtual), true);

    // wg0 route + virtual-only addr list falls through to termux-wifi-connectioninfo
    /** @type {string[]} */
    const wgCalls = [];
    const wgRes = lanHelper.detectAndroidLanFallbackInterfaces({
        isAndroid: true,
        execFileSyncFn: (file, args) => {
            wgCalls.push(`${file} ${args.join(' ')}`.trim());
            if (file === 'ip' && args[0] === 'route') return '1.1.1.1 dev wg0 src 10.66.66.2\n';
            if (file === 'ip' && args[0] === '-4') return '9: wg0 inet 10.66.66.2/32 scope global wg0\n';
            if (file === 'termux-wifi-connectioninfo') return JSON.stringify({ ip: '192.168.1.77' });
            throw new Error(`unexpected ${file}`);
        },
    });
    assert.deepEqual(wgCalls, ['ip route get 1.1.1.1', 'ip -4 -o addr show', 'termux-wifi-connectioninfo']);
    assert.equal(wgRes.primary?.name, 'wlan0');
    assert.equal(wgRes.primary?.address, '192.168.1.77');
});

test('V14.3-5 regression: invalid manual IP disables #btnLanEnable even with adapters/whitelist and #lanNicSelect clears manual IP', async () => {
    const { doc, $ } = createTermuxLanMockDom();
    const prevDoc = globalThis.document;
    globalThis.document = /** @type {any} */ (doc);

    /** @type {any[]} */
    const applyCalls = [];
    const multiNicStatus = {
        ok: true,
        isAndroid: false,
        stPath: '/st',
        port: 8000,
        scheme: /** @type {'http' | 'https'} */ ('http'),
        stRunning: true,
        config: {
            exists: true,
            port: 8000,
            listen: false,
            whitelistMode: true,
            whitelist: ['::1', '127.0.0.1', '192.168.1.0/24'],
            basicAuthMode: false,
            basicAuthUsername: '',
            basicAuthIsDefault: false,
            sslEnabled: false,
            hostWhitelistEnabled: false,
            enableUserAccounts: false,
            privateAddressWhitelistMode: null,
        },
        interfaces: [
            {
                name: 'Wi-Fi',
                address: '192.168.1.50',
                netmask: '255.255.255.0',
                cidr: '192.168.1.50/24',
                subnetCidr: '192.168.1.0/24',
                isVirtual: false,
                tag: 'Wi-Fi',
                score: 108,
            },
            {
                name: 'Ethernet',
                address: '10.0.0.25',
                netmask: '255.255.255.0',
                cidr: '10.0.0.25/24',
                subnetCidr: '10.0.0.0/24',
                isVirtual: false,
                tag: 'Ethernet',
                score: 110,
            },
        ],
        primaryInterface: {
            name: 'Ethernet',
            address: '10.0.0.25',
            netmask: '255.255.255.0',
            cidr: '10.0.0.25/24',
            subnetCidr: '10.0.0.0/24',
            isVirtual: false,
            tag: 'Ethernet',
            score: 110,
        },
        firewall: {
            supported: false,
            networkCategory: /** @type {'private' | 'public' | 'domain' | 'unknown'} */ ('unknown'),
            networkName: '',
            hasPortRule: false,
            hasManagedRule: false,
            ruleName: 'ST-LagFix-SillyTavern-LAN-Private',
            manualAddCmd: '',
            manualRemoveCmd: '',
            platformHint: '',
            publicInterfaces: [],
        },
        primaryUrl: 'http://10.0.0.25:8000',
        urls: [
            {
                name: 'Ethernet',
                address: '10.0.0.25',
                url: 'http://10.0.0.25:8000',
                subnetCidr: '10.0.0.0/24',
                isVirtual: false,
                isPrimary: true,
                tag: 'Ethernet',
            },
            {
                name: 'Wi-Fi',
                address: '192.168.1.50',
                url: 'http://192.168.1.50:8000',
                subnetCidr: '192.168.1.0/24',
                isVirtual: false,
                isPrimary: false,
                tag: 'Wi-Fi',
            },
        ],
        warnings: [],
    };

    const ctx = {
        $,
        state: { scan: { stPath: '/st' }, system: { isAndroid: false, platform: 'linux' } },
        api: async (url, opts) => {
            if (url === '/api/lan/status') return multiNicStatus;
            if (url === '/api/lan/apply') {
                applyCalls.push(opts?.body ? JSON.parse(opts.body) : null);
                return { ok: true, changed: true, status: multiNicStatus };
            }
            return { ok: false };
        },
    };

    try {
        initLanPanel(ctx);
        await refreshLanPanel(ctx);

        assert.equal($('btnLanEnable')?.disabled, false);

        // (a) Invalid manual IPv4 disables #btnLanEnable even though adapter & hasLanWhitelist exist
        const manualInput = /** @type {MockElement | null} */ ($('lanManualIpInput'));
        assert.ok(manualInput);
        manualInput.value = '127.0.0.1';
        await manualInput.dispatchEvent('input');
        assert.equal($('lanManualIpError')?.classList.contains('hidden'), false);
        assert.equal($('btnLanEnable')?.disabled, true);
        await $('btnLanEnable')?.dispatchEvent('click');
        assert.equal(applyCalls.length, 0);

        const vmInvalid = buildLanPanelViewModel(/** @type {any} */ (multiNicStatus), '10.0.0.25', '192.168.1.999');
        assert.equal(vmInvalid.canEnableLan, false);
        assert.ok(vmInvalid.enableDisabledReason.length > 0);

        // (b) Entering valid manual IP then switching #lanNicSelect clears manual IP & switches URL/QR to selected NIC
        manualInput.value = '192.168.1.200';
        await manualInput.dispatchEvent('input');
        assert.equal($('lanUrlDisplay')?.textContent, 'http://192.168.1.200:8000');
        assert.equal($('btnLanEnable')?.disabled, false);

        const nicSelect = /** @type {MockElement | null} */ ($('lanNicSelect'));
        assert.ok(nicSelect);
        nicSelect.value = '192.168.1.50';
        await nicSelect.dispatchEvent('change');

        assert.equal(manualInput.value, '');
        assert.equal($('lanManualIpError')?.classList.contains('hidden'), true);
        assert.equal($('lanUrlDisplay')?.textContent, 'http://192.168.1.50:8000');
        assert.equal($('btnLanEnable')?.disabled, false);
        const expectedSvg = renderQrSvg('http://192.168.1.50:8000', {
            quietZone: 4,
            ariaLabel: 'Mã QR truy cập SillyTavern (http://192.168.1.50:8000)',
        });
        assert.equal($('lanQrBox')?.innerHTML, expectedSvg);
    } finally {
        globalThis.document = prevDoc;
    }
});

test('V14.3-5 regression: Android env/proot detection parity across inspectLanSetup and plugin /lan-info', async () => {
    await withMockStSandbox({ prefix: 'st-v143-parity-' }, async (sb) => {
        sb.write('config.yaml', 'port: 8000\nlisten: false\nwhitelistMode: true\nwhitelist:\n  - 127.0.0.1\n');

        // (a) inspectLanSetup with platform='linux' and TERMUX_VERSION in env yields Android/Termux hint (not ufw)
        const setup = await lanHelper.inspectLanSetup(sb.root, {
            platform: 'linux',
            env: { TERMUX_VERSION: '0.118' },
            rawIfaces: {},
            isPortBusy: async () => false,
            execFileSyncFn: () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); },
        });
        assert.equal(setup.ok, true);
        assert.equal(setup.firewall?.supported, false);
        assert.match(setup.firewall?.platformHint || '', /Android|Termux/i);
        assert.match(setup.firewall?.platformHint || '', /termux-wake-lock/i);
        assert.equal(/\bufw\b|\bfirewalld\b/i.test(setup.firewall?.platformHint || ''), false);

        // (b) /lan-info does not let TERMUX_VERSION override win32/darwin, while linux+TERMUX_VERSION -> android
        const callLanInfo = async (/** @type {Record<string, any>} */ depsExtra) => {
            const routes = { get: new Map(), post: new Map() };
            await serverPlugin.init(
                {
                    get: (/** @type {string} */ p, /** @type {Function} */ fn) => routes.get.set(p, fn),
                    post: (/** @type {string} */ p, /** @type {Function} */ fn) => routes.post.set(p, fn),
                },
                {
                    serverDirectory: sb.root,
                    publicRoot: path.join(sb.root, 'public'),
                    telemetryPath: path.join(sb.root, 'data', '_cache', 'telemetry.json'),
                    rawIfaces: {
                        'Wi-Fi': [{ address: '192.168.1.10', netmask: '255.255.255.0', family: 'IPv4', internal: false }],
                    },
                    ...depsExtra,
                },
            );
            const out = { code: 200, jsonBody: /** @type {any} */ (null) };
            await routes.get.get('/lan-info')(
                { method: 'GET', headers: {}, socket: { remoteAddress: '127.0.0.1', localPort: 8000 } },
                {
                    setHeader() {},
                    status(/** @type {number} */ c) { out.code = c; return this; },
                    json(/** @type {any} */ b) { out.jsonBody = b; return this; },
                },
            );
            return out;
        };

        const winRes = await callLanInfo({ platform: 'win32', env: { TERMUX_VERSION: '0.118' } });
        assert.equal(winRes.code, 200);
        assert.equal(winRes.jsonBody.hostPlatform, 'win32');

        const darwinRes = await callLanInfo({ platform: 'darwin', env: { TERMUX_VERSION: '0.118' } });
        assert.equal(darwinRes.code, 200);
        assert.equal(darwinRes.jsonBody.hostPlatform, 'darwin');

        const linuxTermuxRes = await callLanInfo({ platform: 'linux', env: { TERMUX_VERSION: '0.118' } });
        assert.equal(linuxTermuxRes.code, 200);
        assert.equal(linuxTermuxRes.jsonBody.hostPlatform, 'android');
    });
});

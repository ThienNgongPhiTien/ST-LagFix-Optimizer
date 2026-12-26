/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getLanInterfaces, inspectLanSetup, inspectWindowsFirewall } from '../modules/lan-helper.mjs';
import { buildLanPanelViewModel, refreshLanPanel } from '../public/js/lan-panel.mjs';
import { withMockStSandbox } from './helpers/mock-st-sandbox.mjs';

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
        this.disabled = false;
        this.selected = false;
        this.className = '';
        this._value = '';
        this._textContent = '';
        this._innerHTML = '';
        this.classList = {
            _set: new Set(),
            add: (...names) => { for (const n of names) if (n) this.classList._set.add(n); },
            remove: (...names) => { for (const n of names) this.classList._set.delete(n); },
            toggle: (name, force) => {
                if (force === undefined) {
                    if (this.classList._set.has(name)) { this.classList._set.delete(name); return false; }
                    this.classList._set.add(name); return true;
                }
                if (force) { this.classList._set.add(name); return true; }
                this.classList._set.delete(name); return false;
            },
            contains: (name) => this.classList._set.has(name),
        };
    }
    get value() { return this._value; }
    set value(v) { this._value = String(v ?? ''); }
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
    /** @param {MockElement} child */
    appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        return child;
    }
}

function createLanMockDom() {
    const byId = new Map();
    const doc = {
        body: null,
        /** @param {string} tag */
        createElement(tag) { return new MockElement(tag, doc); },
        /** @param {string} id */
        getElementById(id) { return byId.get(id) || null; },
    };
    doc.body = new MockElement('body', doc);
    for (const [tag, id] of [
        ['input', 'stPathInput'],
        ['div', 'lanStatusSummary'],
        ['select', 'lanNicSelect'],
        ['code', 'lanUrlDisplay'],
        ['div', 'lanQrBox'],
        ['div', 'lanActionMsg'],
        ['div', 'lanWarnings'],
        ['div', 'lanFirewallStatus'],
        ['button', 'btnLanFirewallAdd'],
        ['button', 'btnLanFirewallRemove'],
        ['div', 'lanFwManualWrap'],
        ['code', 'lanFwManualCmd'],
        ['input', 'lanBasicAuthUser'],
    ]) {
        const el = new MockElement(tag, doc, id);
        byId.set(id, el);
        doc.body.appendChild(el);
    }
    return { doc, $: (/** @type {string} */ id) => doc.getElementById(id) };
}

/** @param {MockElement} el */
function collectAllInnerHtml(el) {
    let out = el.innerHTML || '';
    for (const child of el.children || []) out += collectAllInnerHtml(child);
    return out;
}

test('V14.3-4 NIC priority parity: Wi-Fi beats Windows Mobile Hotspot, Android USB Tethering & Mobile Hotspot tagged cleanly', async () => {
    const plugin = await import('../templates/st-v10-server-plugin.mjs');
    assert.equal(typeof plugin.collectLanInterfaces, 'function', 'st-v10-server-plugin.mjs must export collectLanInterfaces');

    const rawIfaces = {
        'Local Area Connection* 11': [
            { address: '192.168.137.1', netmask: '255.255.255.0', family: 'IPv4', internal: false, cidr: '192.168.137.1/24' },
        ],
        'Wi-Fi': [
            { address: '192.168.1.10', netmask: '255.255.255.0', family: 'IPv4', internal: false, cidr: '192.168.1.10/24' },
        ],
        'Remote NDIS based Internet Sharing Device': [
            { address: '192.168.42.129', netmask: '255.255.255.0', family: 'IPv4', internal: false, cidr: '192.168.42.129/24' },
        ],
        'Android Phone Hotspot': [
            { address: '192.168.43.15', netmask: '255.255.255.0', family: 'IPv4', internal: false, cidr: '192.168.43.15/24' },
        ],
        'Portable Hotspot Alt': [
            { address: '172.20.10.2', netmask: '255.255.255.240', family: 'IPv4', internal: false, cidr: '172.20.10.2/28' },
        ],
        'Corporate LAN': [
            { address: '10.0.0.5', netmask: '255.255.255.0', family: 'IPv4', internal: false, cidr: '10.0.0.5/24' },
        ],
        Tailscale: [
            { address: '100.88.12.5', netmask: '255.192.0.0', family: 'IPv4', internal: false, cidr: '100.88.12.5/10' },
        ],
    };

    const helperRes = getLanInterfaces(rawIfaces);
    const pluginRes = plugin.collectLanInterfaces(rawIfaces);

    assert.deepEqual(pluginRes.primary, helperRes.primary, 'Primary NIC must match between lan-helper and server plugin');
    assert.deepEqual(pluginRes.interfaces, helperRes.interfaces, 'Full interface list & scores must match between lan-helper and server plugin');

    assert.equal(helperRes.primary?.name, 'Wi-Fi');
    assert.equal(helperRes.primary?.tag, 'Wi-Fi');
    assert.equal(helperRes.primary?.score, 108);

    const byName = new Map(helperRes.interfaces.map((i) => [i.name, i]));
    const hotspot = byName.get('Local Area Connection* 11');
    assert.deepEqual(
        { isVirtual: hotspot?.isVirtual, tag: hotspot?.tag, score: hotspot?.score },
        { isVirtual: false, tag: 'Điểm phát Wi-Fi', score: 92 },
    );

    const rndis = byName.get('Remote NDIS based Internet Sharing Device');
    assert.deepEqual(
        { isVirtual: rndis?.isVirtual, tag: rndis?.tag, score: rndis?.score },
        { isVirtual: false, tag: 'USB Tethering', score: 102 },
    );

    const mob192 = byName.get('Android Phone Hotspot');
    assert.deepEqual(
        { isVirtual: mob192?.isVirtual, tag: mob192?.tag, score: mob192?.score },
        { isVirtual: false, tag: 'Điểm phát di động', score: 98 },
    );

    const mob172 = byName.get('Portable Hotspot Alt');
    assert.deepEqual(
        { isVirtual: mob172?.isVirtual, tag: mob172?.tag, score: mob172?.score },
        { isVirtual: false, tag: 'Điểm phát di động', score: 94 },
    );

    assert.equal(byName.get('Tailscale')?.isVirtual, true);

    // Additional edge cases: USB Ethernet / usb0 / Wi-Fi connected to mobile hotspot (192.168.43.x)
    const edgeIfaces = {
        usb0: [{ address: '192.168.55.10', netmask: '255.255.255.0', family: 'IPv4', internal: false }],
        'USB Ethernet': [{ address: '10.42.0.10', netmask: '255.255.255.0', family: 'IPv4', internal: false }],
        'Wi-Fi': [{ address: '192.168.43.88', netmask: '255.255.255.0', family: 'IPv4', internal: false }],
        'Adapter X': [{ address: '192.168.137.1', netmask: '255.255.255.0', family: 'IPv4', internal: false }],
    };
    const edgeHelper = getLanInterfaces(edgeIfaces);
    const edgePlugin = plugin.collectLanInterfaces(edgeIfaces);
    assert.deepEqual(edgePlugin.interfaces, edgeHelper.interfaces);
    const edgeMap = new Map(edgeHelper.interfaces.map((i) => [i.name, i]));
    assert.equal(edgeMap.get('usb0')?.tag, 'USB Tethering');
    assert.equal(edgeMap.get('usb0')?.score, 102);
    assert.equal(edgeMap.get('USB Ethernet')?.tag, 'USB Tethering');
    assert.equal(edgeMap.get('USB Ethernet')?.score, 102);
    assert.equal(edgeMap.get('Wi-Fi')?.tag, 'Điểm phát di động');
    assert.equal(edgeMap.get('Wi-Fi')?.score, 98);
    assert.equal(edgeMap.get('Adapter X')?.tag, 'Điểm phát Wi-Fi');
    assert.equal(edgeMap.get('Adapter X')?.score, 92);
});

test('V14.3-4 Multi-NIC Windows Firewall inspection detects secondary Public NIC while preserving legacy compatibility', async () => {
    let capturedScript = '';
    const multiNicFw = await inspectWindowsFirewall(8000, {
        platform: 'win32',
        execFileFn: async (_file, args) => {
            capturedScript = String(args[args.length - 1] || '');
            return {
                stdout: JSON.stringify({
                    networkCategory: 1,
                    networkName: 'HomeWiFi',
                    hasManagedRule: true,
                    hasPortRule: true,
                    profiles: [
                        { name: 'HomeWiFi', interfaceAlias: 'Wi-Fi', category: 1, connectivity: 'Internet' },
                        { name: 'Unidentified network', interfaceAlias: 'Ethernet 2', category: 0, connectivity: 'LocalNetwork' },
                    ],
                }),
                stderr: '',
            };
        },
    });

    assert.match(capturedScript, /\$activeProfiles\s*=/);
    assert.match(capturedScript, /InterfaceAlias/);
    assert.match(capturedScript, /profiles\s*=\s*\$activeProfiles/);

    assert.equal(multiNicFw.supported, true);
    assert.equal(multiNicFw.networkCategory, 'private');
    assert.equal(multiNicFw.networkName, 'HomeWiFi');
    assert.equal(multiNicFw.hasManagedRule, true);
    assert.equal(multiNicFw.hasPortRule, true);
    assert.deepEqual(multiNicFw.publicInterfaces, [
        { name: 'Unidentified network', interfaceAlias: 'Ethernet 2' },
    ]);

    // Legacy single-profile mock JSON without `profiles` array -> publicInterfaces defaults to []
    const legacyFw = await inspectWindowsFirewall(8000, {
        platform: 'win32',
        execFileFn: async () => ({
            stdout: JSON.stringify({
                networkCategory: 1,
                networkName: 'HomeWiFi',
                hasManagedRule: false,
                hasPortRule: false,
            }),
            stderr: '',
        }),
    });
    assert.equal(legacyFw.networkCategory, 'private');
    assert.deepEqual(legacyFw.publicInterfaces, []);

    // inspectLanSetup emits clear warning naming Ethernet 2 when primary is Private & secondary is Public
    await withMockStSandbox({ prefix: 'st-v143-fw-' }, async (sb) => {
        sb.write('config.yaml', 'port: 8000\nlisten: true\nwhitelistMode: true\nwhitelist:\n  - 127.0.0.1\n  - 192.168.1.0/24\n');
        const setup = await inspectLanSetup(sb.root, {
            rawIfaces: {
                'Wi-Fi': [{ address: '192.168.1.10', netmask: '255.255.255.0', family: 'IPv4', internal: false }],
                'Ethernet 2': [{ address: '192.168.42.129', netmask: '255.255.255.0', family: 'IPv4', internal: false }],
            },
            isPortBusy: async () => true,
            platform: 'win32',
            execFileFn: async () => ({
                stdout: JSON.stringify({
                    networkCategory: 1,
                    networkName: 'HomeWiFi',
                    hasManagedRule: true,
                    hasPortRule: true,
                    profiles: [
                        { name: 'HomeWiFi', interfaceAlias: 'Wi-Fi', category: 1, connectivity: 'Internet' },
                        { name: 'Unidentified network', interfaceAlias: 'Ethernet 2', category: 0, connectivity: 'LocalNetwork' },
                    ],
                }),
                stderr: '',
            }),
        });

        assert.equal(setup.ok, true);
        const pubSecWarn = setup.warnings?.find((w) => w.message.includes('Ethernet 2') || w.title.includes('Ethernet 2'));
        assert.ok(pubSecWarn, 'inspectLanSetup must emit a warning naming public secondary interface Ethernet 2');
        assert.match(pubSecWarn.message, /Public/i);
        assert.match(pubSecWarn.message, /Private/i);
    });
});

test('V14.3-4 GET /lan-info exposes safe hostPlatform while staying loopback-only & leak-free', async () => {
    const plugin = await import('../templates/st-v10-server-plugin.mjs');
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v143-laninfo-'));

    try {
        const secretPass = 'VerySecretPass!123';
        fs.writeFileSync(path.join(tmpRoot, 'config.yaml'), [
            'port: 8000',
            'listen: true',
            'whitelistMode: true',
            'whitelist:',
            '  - 127.0.0.1',
            '  - 192.168.1.99',
            'basicAuthMode: true',
            'basicAuthUser:',
            '  username: admin-user',
            `  password: "${secretPass}"`,
            '',
        ].join('\n'), 'utf8');

        const callLanInfo = async (/** @type {Record<string, any>} */ depsExtra = {}, /** @type {Record<string, any>} */ reqExtra = {}) => {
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
                    rawIfaces: {
                        'Wi-Fi': [{ address: '192.168.1.10', netmask: '255.255.255.0', family: 'IPv4', internal: false }],
                    },
                    ...depsExtra,
                },
            );
            const out = { code: 200, jsonBody: /** @type {any} */ (null) };
            await routes.get.get('/lan-info')(
                { method: 'GET', headers: {}, socket: { remoteAddress: '127.0.0.1', localPort: 8000 }, ...reqExtra },
                {
                    setHeader() {},
                    status(/** @type {number} */ c) { out.code = c; return this; },
                    json(/** @type {any} */ b) { out.jsonBody = b; return this; },
                },
            );
            return out;
        };

        // Non-loopback stays 403
        const nonLoop = await callLanInfo({}, { socket: { remoteAddress: '192.168.1.50' } });
        assert.equal(nonLoop.code, 403);

        // hostPlatform reflects win32 / darwin / linux / android
        for (const plat of ['win32', 'darwin', 'linux', 'android']) {
            const res = await callLanInfo({ platform: plat, env: {} });
            assert.equal(res.code, 200);
            assert.equal(res.jsonBody.hostPlatform, plat);
            const serialized = JSON.stringify(res.jsonBody);
            for (const forbidden of [secretPass, 'admin-user', '192.168.1.99', tmpRoot]) {
                assert.equal(serialized.includes(forbidden), false, `Must not leak ${forbidden}`);
            }
        }

        // Termux / ANDROID_ROOT on Linux reports 'android'
        const prevTermux = process.env.TERMUX_VERSION;
        try {
            process.env.TERMUX_VERSION = '0.118.0';
            const termuxRes = await callLanInfo({ platform: 'linux' });
            assert.equal(termuxRes.code, 200);
            assert.equal(termuxRes.jsonBody.hostPlatform, 'android');
        } finally {
            if (prevTermux === undefined) delete process.env.TERMUX_VERSION;
            else process.env.TERMUX_VERSION = prevTermux;
        }
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});

test('V14.3-4 public/js/lan-panel.mjs renders publicInterfaces warning via textContent (XSS-safe) & HTTP-LAN HTTPS-First tip', async () => {
    const { doc, $ } = createLanMockDom();
    const prevDoc = globalThis.document;
    globalThis.document = /** @type {any} */ (doc);

    const xssAlias = '<img src=x onerror=alert(1)> Ethernet 2';
    const baseStatus = {
        ok: true,
        stPath: '/mock/SillyTavern',
        port: 8000,
        scheme: /** @type {'http' | 'https'} */ ('http'),
        stRunning: true,
        config: {
            exists: true,
            port: 8000,
            listen: true,
            whitelistMode: true,
            whitelist: ['127.0.0.1', '192.168.1.0/24'],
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
                address: '192.168.1.10',
                netmask: '255.255.255.0',
                cidr: '192.168.1.10/24',
                subnetCidr: '192.168.1.0/24',
                isVirtual: false,
                tag: 'Wi-Fi',
                score: 108,
            },
        ],
        primaryInterface: {
            name: 'Wi-Fi',
            address: '192.168.1.10',
            netmask: '255.255.255.0',
            cidr: '192.168.1.10/24',
            subnetCidr: '192.168.1.0/24',
            isVirtual: false,
            tag: 'Wi-Fi',
            score: 108,
        },
        firewall: {
            supported: true,
            networkCategory: /** @type {'private' | 'public' | 'domain' | 'unknown'} */ ('private'),
            networkName: 'HomeWiFi',
            hasPortRule: true,
            hasManagedRule: true,
            ruleName: 'ST-LagFix-SillyTavern-LAN-Private',
            manualAddCmd: '',
            manualRemoveCmd: '',
            publicInterfaces: [{ name: 'Unidentified network', interfaceAlias: xssAlias }],
        },
        primaryUrl: 'http://192.168.1.10:8000',
        urls: [
            {
                name: 'Wi-Fi',
                address: '192.168.1.10',
                url: 'http://192.168.1.10:8000',
                subnetCidr: '192.168.1.0/24',
                isVirtual: false,
                isPrimary: true,
                tag: 'Wi-Fi',
            },
        ],
        warnings: [],
    };

    try {
        const ctx = {
            $,
            state: { scan: { stPath: '/mock/SillyTavern' } },
            api: async () => baseStatus,
        };
        await refreshLanPanel(ctx);

        const warningsEl = $('lanWarnings');
        assert.ok(warningsEl);
        const warningsText = warningsEl.textContent;
        assert.ok(warningsText.includes(xssAlias), 'publicInterfaces alias must render via textContent');
        assert.match(warningsText, /Public/i);
        assert.match(warningsText, /Private/i);
        assert.match(warningsText, /HTTPS-First/i);
        assert.match(warningsText, /http:\/\//i);

        const rawHtml = collectAllInnerHtml(warningsEl);
        assert.equal(rawHtml.includes('<img'), false, 'XSS payload must never enter innerHTML');
        assert.equal(rawHtml.includes('onerror='), false, 'XSS payload must never enter innerHTML');

        // HTTPS URL should NOT emit the HTTP-LAN HTTPS-First tip
        const httpsVm = buildLanPanelViewModel({
            ...baseStatus,
            scheme: 'https',
            config: { ...baseStatus.config, sslEnabled: true },
            primaryUrl: 'https://192.168.1.10:8000',
            urls: [{ ...baseStatus.urls[0], url: 'https://192.168.1.10:8000' }],
        });
        assert.equal(httpsVm.warnings.some((w) => /HTTPS-First/i.test(w.title) || /HTTPS-First/i.test(w.message)), false);
    } finally {
        globalThis.document = prevDoc;
    }
});

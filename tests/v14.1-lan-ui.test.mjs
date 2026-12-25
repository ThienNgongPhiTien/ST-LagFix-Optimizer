/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

class MockClassList {
    constructor(initial = '') {
        this._set = new Set(String(initial || '').split(/\s+/).filter(Boolean));
    }
    add(...names) {
        for (const n of names) if (n) this._set.add(n);
    }
    remove(...names) {
        for (const n of names) this._set.delete(n);
    }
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
    contains(name) {
        return this._set.has(name);
    }
    toString() {
        return [...this._set].join(' ');
    }
}

class MockElement {
    constructor(tagName, ownerDocument, id = '') {
        this.tagName = String(tagName || 'div').toUpperCase();
        this.ownerDocument = ownerDocument;
        this.id = id;
        this.children = [];
        this.parentNode = null;
        this.attributes = new Map();
        this.dataset = {};
        this.style = {};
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

    get className() {
        return this.classList.toString();
    }

    set className(val) {
        this.classList = new MockClassList(val);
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

    setAttribute(k, v) {
        this.attributes.set(k, String(v));
        if (k === 'id') this.id = String(v);
        if (k === 'class') this.className = String(v);
    }

    getAttribute(k) {
        return this.attributes.get(k) ?? null;
    }

    appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        if (this.tagName === 'SELECT' && child.selected) {
            this._value = child.value;
        }
        return child;
    }

    append(...nodes) {
        for (const n of nodes) {
            if (typeof n === 'string') {
                this._textContent += n;
            } else if (n) {
                this.appendChild(n);
            }
        }
    }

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

    focus() {}
    select() {}

    addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, []);
        this.listeners.get(type).push(fn);
    }

    async dispatchEvent(type, evt = {}) {
        const list = this.listeners.get(type) || [];
        const eventObj = { type, target: this, currentTarget: this, preventDefault() {}, ...evt };
        for (const fn of list) {
            await fn(eventObj);
        }
    }
}

function createLanMockDom() {
    const byId = new Map();
    const doc = {
        body: null,
        execCommandResult: true,
        execCommandCalls: [],
        createElement(tag) {
            return new MockElement(tag, doc);
        },
        getElementById(id) {
            return byId.get(id) || null;
        },
        execCommand(cmd) {
            doc.execCommandCalls.push(cmd);
            return doc.execCommandResult;
        },
    };
    doc.body = new MockElement('body', doc);

    const specs = [
        ['details', 'groupLanMobile'],
        ['input', 'stPathInput'],
        ['div', 'lanStatusSummary'],
        ['select', 'lanNicSelect'],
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
        ['div', 'lanFirewallStatus'],
        ['button', 'btnLanFirewallAdd'],
        ['button', 'btnLanFirewallRemove'],
        ['div', 'lanFwManualWrap'],
        ['code', 'lanFwManualCmd'],
        ['button', 'btnLanCopyFwCmd'],
        ['div', 'lanFirewallMsg'],
    ];

    for (const [tag, id] of specs) {
        const el = new MockElement(tag, doc, id);
        if (id === 'lanBasicAuthFields' || id === 'lanActionMsg' || id === 'lanFirewallMsg') {
            el.classList.add('hidden');
        }
        byId.set(id, el);
        doc.body.appendChild(el);
    }

    return {
        doc,
        $: (id) => doc.getElementById(id),
    };
}

function makeSampleLanStatus(overrides = {}) {
    const base = {
        ok: true,
        stPath: '/mock/SillyTavern',
        configPath: '/mock/SillyTavern/config.yaml',
        configExists: true,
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
        port: 8000,
        scheme: 'http',
        stRunning: true,
        interfaces: [
            {
                name: 'Wi-Fi',
                address: '192.168.1.42',
                netmask: '255.255.255.0',
                cidr: '192.168.1.42/24',
                subnetCidr: '192.168.1.0/24',
                isVirtual: false,
                tag: 'Wi-Fi',
                score: 108,
            },
            {
                name: 'vEthernet (WSL)',
                address: '172.24.0.1',
                netmask: '255.255.255.0',
                cidr: '172.24.0.1/24',
                subnetCidr: '172.24.0.0/24',
                isVirtual: true,
                tag: 'WSL (Ảo)',
                score: 10,
            },
        ],
        primaryInterface: {
            name: 'Wi-Fi',
            address: '192.168.1.42',
            netmask: '255.255.255.0',
            cidr: '192.168.1.42/24',
            subnetCidr: '192.168.1.0/24',
            isVirtual: false,
            tag: 'Wi-Fi',
            score: 108,
        },
        firewall: {
            supported: true,
            networkCategory: 'private',
            networkName: 'HomeWiFi',
            hasPortRule: false,
            hasManagedRule: false,
            ruleName: 'ST-LagFix-SillyTavern-LAN-Private',
            manualAddCmd: "Remove-NetFirewallRule -DisplayName 'ST-LagFix-SillyTavern-LAN-Private' -ErrorAction SilentlyContinue; New-NetFirewallRule -DisplayName 'ST-LagFix-SillyTavern-LAN-Private' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8000 -Profile Private -RemoteAddress LocalSubnet",
            manualRemoveCmd: "Remove-NetFirewallRule -DisplayName 'ST-LagFix-SillyTavern-LAN-Private' -ErrorAction SilentlyContinue",
        },
        hasLegacyWhitelistTxt: false,
        privateAddressWarning: false,
        primaryUrl: 'http://192.168.1.42:8000',
        urls: [
            {
                name: 'Wi-Fi',
                address: '192.168.1.42',
                url: 'http://192.168.1.42:8000',
                subnetCidr: '192.168.1.0/24',
                isVirtual: false,
                isPrimary: true,
                tag: 'Wi-Fi',
            },
            {
                name: 'vEthernet (WSL)',
                address: '172.24.0.1',
                url: 'http://172.24.0.1:8000',
                subnetCidr: '172.24.0.0/24',
                isVirtual: true,
                isPrimary: false,
                tag: 'WSL (Ảo)',
            },
        ],
        warnings: [],
        ready: false,
    };
    return {
        ...base,
        ...overrides,
        config: { ...base.config, ...overrides.config },
        firewall: { ...base.firewall, ...overrides.firewall },
    };
}

function collectAllInnerHtml(el) {
    let out = el.innerHTML || '';
    for (const child of el.children || []) {
        out += collectAllInnerHtml(child);
    }
    return out;
}

test('V14.1-3: public/index.html has all LAN panel IDs, 0 glued inline tags, and optimizer.css has LAN classes', () => {
    const html = fs.readFileSync(path.join(ROOT_DIR, 'public/index.html'), 'utf8');
    const requiredIds = [
        'groupLanMobile',
        'lanNicSelect',
        'lanQrBox',
        'lanUrlDisplay',
        'btnLanRefresh',
        'btnLanCopyUrl',
        'btnLanEnable',
        'btnLanDisable',
        'btnLanFirewallAdd',
        'btnLanFirewallRemove',
        'btnLanCopyFwCmd',
        'lanBasicAuthToggle',
        'lanBasicAuthFields',
        'lanBasicAuthUser',
        'lanBasicAuthPass',
        'lanStatusSummary',
        'lanWarnings',
        'lanFirewallStatus',
        'lanFwManualCmd',
    ];
    for (const id of requiredIds) {
        assert.ok(html.includes(`id="${id}"`), `public/index.html missing id="${id}"`);
    }

    const gluedMatches = html.match(/<\/(?:strong|b|code|span)>[^\s<.,:;!?)\]}—–\-/'"“”’]/gu) || [];
    assert.equal(gluedMatches.length, 0, `Found glued closing inline tags: ${gluedMatches.join(' | ')}`);

    const css = fs.readFileSync(path.join(ROOT_DIR, 'public/css/optimizer.css'), 'utf8');
    for (const cls of ['.lan-grid', '.lan-qr-box', '.lan-status-row', '.lan-warning-list', '.lan-auth-box']) {
        assert.ok(css.includes(cls), `public/css/optimizer.css missing ${cls}`);
    }

    const panelSrc = fs.readFileSync(path.join(ROOT_DIR, 'public/js/lan-panel.mjs'), 'utf8');
    assert.ok(panelSrc.includes('PolyForm Strict License 1.0.0'), 'lan-panel.mjs missing PolyForm license header');
    assert.ok(panelSrc.includes('// @ts-check'), 'lan-panel.mjs missing // @ts-check');
    assert.equal(/from\s+['"][^'"]*modules\//.test(panelSrc), false, 'lan-panel.mjs must never import modules/*');
});

test('V14.1-3: refreshLanPanel renders QR SVG for primary NIC and switching #lanNicSelect updates QR immediately with 0 extra API calls', async () => {
    const { initLanPanel, refreshLanPanel } = await import('../public/js/lan-panel.mjs');
    const { renderQrSvg } = await import('../public/js/qr-svg.mjs');

    const { doc, $ } = createLanMockDom();
    const prevDoc = globalThis.document;
    globalThis.document = /** @type {any} */ (doc);

    const calls = [];
    const mockStatus = makeSampleLanStatus();
    const ctx = {
        $,
        state: { scan: { stPath: '/mock/SillyTavern' }, system: { platform: 'win32' } },
        api: async (url, opts) => {
            calls.push({ url, body: opts?.body ? JSON.parse(opts.body) : null });
            if (url === '/api/lan/status') return mockStatus;
            return { ok: false, error: 'unexpected' };
        },
    };

    try {
        initLanPanel(ctx);
        initLanPanel(ctx); // idempotent double init must not duplicate listeners
        await refreshLanPanel(ctx);

        assert.equal(calls.length, 1);
        assert.equal(calls[0].url, '/api/lan/status');
        assert.deepEqual(calls[0].body, { stPath: '/mock/SillyTavern' });

        const select = $('lanNicSelect');
        assert.equal(select.options.length, 2);
        assert.equal(select.value, '192.168.1.42');
        assert.ok(select.options[1].textContent.includes('Ảo / VPN'), 'Virtual NIC must be tagged clearly');

        assert.equal($('lanUrlDisplay').textContent, 'http://192.168.1.42:8000');
        const expectedPrimarySvg = renderQrSvg('http://192.168.1.42:8000', {
            quietZone: 4,
            ariaLabel: 'Mã QR truy cập SillyTavern (http://192.168.1.42:8000)',
        });
        assert.equal($('lanQrBox').innerHTML, expectedPrimarySvg);
        assert.ok($('lanStatusSummary').textContent.includes('8000'));
        assert.ok($('lanStatusSummary').textContent.includes('Private'));

        // Switch NIC -> updates URL + QR immediately with 0 extra API calls
        select.value = '172.24.0.1';
        await select.dispatchEvent('change');
        assert.equal(calls.length, 1, 'Switching NIC must not trigger extra network requests');
        assert.equal($('lanUrlDisplay').textContent, 'http://172.24.0.1:8000');
        assert.ok($('lanQrBox').innerHTML.startsWith('<svg '));
        assert.notEqual($('lanQrBox').innerHTML, expectedPrimarySvg);

        // Refresh click triggers exactly 1 call (verifies idempotent init)
        await $('btnLanRefresh').dispatchEvent('click');
        assert.equal(calls.length, 2);
    } finally {
        globalThis.document = prevDoc;
    }
});

test('V14.1-3: renders Public Wi-Fi red warning, legacy whitelist.txt, default Basic Auth, hostWhitelist & privateAddressWarning', async () => {
    const { refreshLanPanel } = await import('../public/js/lan-panel.mjs');
    const { doc, $ } = createLanMockDom();
    const prevDoc = globalThis.document;
    globalThis.document = /** @type {any} */ (doc);

    const status = makeSampleLanStatus({
        config: {
            basicAuthMode: true,
            basicAuthIsDefault: true,
            hostWhitelistEnabled: true,
        },
        firewall: {
            supported: true,
            networkCategory: 'public',
            networkName: 'CafeFreeWiFi',
        },
        hasLegacyWhitelistTxt: true,
        privateAddressWarning: true,
        warnings: [],
    });

    const ctx = {
        $,
        state: { scan: { stPath: '/mock/SillyTavern' } },
        api: async () => status,
    };

    try {
        await refreshLanPanel(ctx);
        const warningsBox = $('lanWarnings');
        const cards = warningsBox.children;
        assert.ok(cards.length >= 5, `Expected at least 5 warning cards, got ${cards.length}`);

        const publicCard = cards.find((c) => c.textContent.includes('Public'));
        assert.ok(publicCard, 'Missing Public Wi-Fi warning card');
        assert.ok(publicCard.classList.contains('alert-red'), 'Public Wi-Fi warning must use red alert styling');
        assert.ok(publicCard.textContent.includes('Basic Auth') || publicCard.textContent.includes('basicAuthMode'));

        assert.ok(cards.some((c) => c.textContent.includes('whitelist.txt')), 'Missing legacy whitelist.txt warning');
        assert.ok(cards.some((c) => c.textContent.includes('user') && c.textContent.includes('password')), 'Missing default Basic Auth warning');
        assert.ok(cards.some((c) => c.textContent.includes('hostWhitelist')), 'Missing hostWhitelist warning');
        assert.ok(cards.some((c) => c.textContent.includes('privateAddressWhitelist')), 'Missing privateAddressWarning notice');
    } finally {
        globalThis.document = prevDoc;
    }
});

test('V14.1-3: escapes malicious adapter name and error payloads safely (strict XSS defense)', async () => {
    const { initLanPanel, refreshLanPanel } = await import('../public/js/lan-panel.mjs');
    const { doc, $ } = createLanMockDom();
    const prevDoc = globalThis.document;
    globalThis.document = /** @type {any} */ (doc);

    const xssPayload = '<img src=x onerror=alert(1)>';
    const status = makeSampleLanStatus({
        interfaces: [
            {
                name: xssPayload,
                address: '192.168.1.42',
                netmask: '255.255.255.0',
                cidr: '192.168.1.42/24',
                subnetCidr: '192.168.1.0/24',
                isVirtual: false,
                tag: 'Wi-Fi',
                score: 108,
            },
        ],
        primaryInterface: {
            name: xssPayload,
            address: '192.168.1.42',
            netmask: '255.255.255.0',
            cidr: '192.168.1.42/24',
            subnetCidr: '192.168.1.0/24',
            isVirtual: false,
            tag: 'Wi-Fi',
            score: 108,
        },
        urls: [
            {
                name: xssPayload,
                address: '192.168.1.42',
                url: 'http://192.168.1.42:8000',
                subnetCidr: '192.168.1.0/24',
                isVirtual: false,
                isPrimary: true,
                tag: 'Wi-Fi',
            },
        ],
        firewall: {
            supported: true,
            networkCategory: 'private',
            networkName: xssPayload,
        },
        warnings: [
            {
                code: 'custom_xss',
                severity: 'high',
                title: xssPayload,
                message: `Details: ${xssPayload}`,
            },
        ],
    });

    const ctx = {
        $,
        state: { scan: { stPath: '/mock/SillyTavern' } },
        api: async (url) => {
            if (url === '/api/lan/status') return status;
            return { ok: false, error: xssPayload };
        },
    };

    try {
        initLanPanel(ctx);
        await refreshLanPanel(ctx);
        await $('btnLanDisable').dispatchEvent('click');

        for (const id of ['lanNicSelect', 'lanUrlDisplay', 'lanQrBox', 'lanStatusSummary', 'lanWarnings', 'lanFirewallStatus', 'lanActionMsg', 'lanFirewallMsg']) {
            const rawHtml = collectAllInnerHtml($(id));
            assert.equal(rawHtml.includes('<img'), false, `Raw <img injected in #${id}`);
            assert.equal(rawHtml.includes('onerror='), false, `Raw onerror= injected in #${id}`);
        }
        assert.ok($('lanNicSelect').options[0].textContent.includes(xssPayload), 'Adapter text preserved safely via textContent');
        assert.ok($('lanActionMsg').textContent.includes(xssPayload), 'Error text preserved safely via textContent');
    } finally {
        globalThis.document = prevDoc;
    }
});

test('V14.1-3: #btnLanEnable, Basic Auth toggle & #btnLanDisable send exact payloads and show restart reminder', async () => {
    const { initLanPanel, refreshLanPanel } = await import('../public/js/lan-panel.mjs');
    const { doc, $ } = createLanMockDom();
    const prevDoc = globalThis.document;
    globalThis.document = /** @type {any} */ (doc);

    const applyPayloads = [];
    const baseStatus = makeSampleLanStatus();
    const enabledStatus = makeSampleLanStatus({
        config: { listen: true, whitelistMode: true, whitelist: ['::1', '127.0.0.1', '192.168.1.0/24'] },
        ready: true,
    });
    const disabledStatus = makeSampleLanStatus({
        config: { listen: false, whitelistMode: true },
        ready: false,
    });

    const ctx = {
        $,
        state: { scan: { stPath: '/mock/SillyTavern' } },
        api: async (url, opts) => {
            const body = opts?.body ? JSON.parse(opts.body) : null;
            if (url === '/api/lan/status') return baseStatus;
            if (url === '/api/lan/apply') {
                applyPayloads.push(body);
                return {
                    ok: true,
                    changed: true,
                    backupId: 'bk-lan-1',
                    needsStRestart: true,
                    status: body.listen ? enabledStatus : disabledStatus,
                };
            }
            return { ok: false, error: 'unexpected' };
        },
    };

    try {
        initLanPanel(ctx);
        await refreshLanPanel(ctx);

        // 1. Enable LAN without Basic Auth
        await $('btnLanEnable').dispatchEvent('click');
        assert.equal(applyPayloads.length, 1);
        assert.deepEqual(applyPayloads[0], {
            stPath: '/mock/SillyTavern',
            listen: true,
            whitelistMode: true,
            addWhitelistEntries: ['192.168.1.0/24'],
        });
        assert.equal($('lanActionMsg').classList.contains('hidden'), false);
        assert.ok($('lanActionMsg').textContent.includes('khởi động lại SillyTavern'));
        assert.ok($('lanStatusSummary').textContent.includes('ĐANG BẬT'));

        // 2. Toggle Basic Auth on -> rejects default user/password client-side
        $('lanBasicAuthToggle').checked = true;
        await $('lanBasicAuthToggle').dispatchEvent('change');
        assert.equal($('lanBasicAuthFields').classList.contains('hidden'), false);

        $('lanBasicAuthUser').value = 'user';
        $('lanBasicAuthPass').value = 'password';
        await $('btnLanEnable').dispatchEvent('click');
        assert.equal(applyPayloads.length, 1, 'Default user/password must be rejected before API call');
        assert.ok($('lanActionMsg').classList.contains('alert-red'));

        // 3. Valid custom Basic Auth credentials -> included in POST /api/lan/apply
        $('lanBasicAuthUser').value = 'lanowner';
        $('lanBasicAuthPass').value = 'StrongPass!2026';
        await $('btnLanEnable').dispatchEvent('click');
        assert.equal(applyPayloads.length, 2);
        assert.deepEqual(applyPayloads[1], {
            stPath: '/mock/SillyTavern',
            listen: true,
            whitelistMode: true,
            addWhitelistEntries: ['192.168.1.0/24'],
            basicAuthMode: true,
            basicAuthUsername: 'lanowner',
            basicAuthPassword: 'StrongPass!2026',
        });

        // 4. Disable LAN -> sends { stPath, listen: false }
        await $('btnLanDisable').dispatchEvent('click');
        assert.equal(applyPayloads.length, 3);
        assert.deepEqual(applyPayloads[2], {
            stPath: '/mock/SillyTavern',
            listen: false,
        });
        assert.ok($('lanStatusSummary').textContent.includes('ĐANG TẮT'));
    } finally {
        globalThis.document = prevDoc;
    }
});

test('V14.1-3: Firewall add/remove/cancelled UAC, non-Windows platformHint, long URL QR fallback & clipboard fallback', async () => {
    const { initLanPanel, refreshLanPanel, buildLanPanelViewModel } = await import('../public/js/lan-panel.mjs');
    const { doc, $ } = createLanMockDom();
    const prevDoc = globalThis.document;
    globalThis.document = /** @type {any} */ (doc);

    const fwCalls = [];
    let nextFwResponse = {
        ok: false,
        action: 'add',
        ruleName: 'ST-LagFix-SillyTavern-LAN-Private',
        cancelled: true,
        manualCommand: 'New-NetFirewallRule -LocalPort 8000',
    };
    let currentStatus = makeSampleLanStatus();

    const ctx = {
        $,
        state: { scan: { stPath: '/mock/SillyTavern' } },
        api: async (url, opts) => {
            const body = opts?.body ? JSON.parse(opts.body) : null;
            if (url === '/api/lan/status') return currentStatus;
            if (url === '/api/lan/firewall') {
                fwCalls.push(body);
                return nextFwResponse;
            }
            return { ok: false, error: 'unexpected' };
        },
    };

    try {
        initLanPanel(ctx);
        await refreshLanPanel(ctx);

        // 1. Cancelled UAC handled gracefully (amber notice, not crash/red error)
        await $('btnLanFirewallAdd').dispatchEvent('click');
        assert.equal(fwCalls.length, 1);
        assert.deepEqual(fwCalls[0], { port: 8000, action: 'add' });
        assert.equal($('lanFirewallMsg').classList.contains('hidden'), false);
        assert.equal($('lanFirewallMsg').classList.contains('alert-red'), false, 'Cancelled UAC must not render red crash alert');
        assert.ok($('lanFirewallMsg').textContent.includes('UAC'));
        assert.equal($('lanFwManualCmd').textContent, 'New-NetFirewallRule -LocalPort 8000');

        // 2. Successful Firewall remove
        nextFwResponse = {
            ok: true,
            action: 'remove',
            ruleName: 'ST-LagFix-SillyTavern-LAN-Private',
            manualCommand: 'Remove-NetFirewallRule',
        };
        await $('btnLanFirewallRemove').dispatchEvent('click');
        assert.equal(fwCalls.length, 2);
        assert.deepEqual(fwCalls[1], { port: 8000, action: 'remove' });
        assert.ok($('lanFirewallMsg').classList.contains('alert-green'));

        // 3. Copy URL & Copy Firewall Command fallback (uses textarea + execCommand when navigator.clipboard unavailable)
        await $('btnLanCopyUrl').dispatchEvent('click');
        await $('btnLanCopyFwCmd').dispatchEvent('click');
        assert.ok(doc.execCommandCalls.includes('copy') || $('lanActionMsg').textContent.includes('copy'));

        // 4. Non-Windows hides UAC buttons and shows platformHint
        currentStatus = makeSampleLanStatus({
            firewall: {
                supported: false,
                networkCategory: 'unknown',
                networkName: '',
                hasPortRule: false,
                hasManagedRule: false,
                ruleName: 'ST-LagFix-SillyTavern-LAN-Private',
                manualAddCmd: '',
                manualRemoveCmd: '',
                platformHint: 'Trên Linux: mở cổng trong mạng LAN bằng ufw.',
            },
        });
        await refreshLanPanel(ctx);
        assert.equal($('btnLanFirewallAdd').classList.contains('hidden'), true);
        assert.equal($('btnLanFirewallRemove').classList.contains('hidden'), true);
        assert.ok($('lanFirewallStatus').textContent.includes('ufw'));

        // 5. > 62 byte URL or missing IP never throws in view model / QR rendering
        const longUrl = 'http://192.168.1.42:8000/' + 'a'.repeat(50);
        const longVm = buildLanPanelViewModel(makeSampleLanStatus({
            interfaces: [{
                name: 'Wi-Fi',
                address: '192.168.1.42',
                netmask: '255.255.255.0',
                cidr: '192.168.1.42/24',
                subnetCidr: '192.168.1.0/24',
                isVirtual: false,
                tag: 'Wi-Fi',
                score: 100,
            }],
            urls: [{
                name: 'Wi-Fi',
                address: '192.168.1.42',
                url: longUrl,
                subnetCidr: '192.168.1.0/24',
                isVirtual: false,
                isPrimary: true,
                tag: 'Wi-Fi',
            }],
        }));
        assert.equal(longVm.qrSvg, null);
        assert.ok(longVm.qrError && longVm.qrError.length > 0);

        const emptyVm = buildLanPanelViewModel(makeSampleLanStatus({
            interfaces: [],
            primaryInterface: null,
            primaryUrl: null,
            urls: [],
        }));
        assert.equal(emptyVm.qrSvg, null);
        assert.equal(emptyVm.activeUrl, '');
        assert.ok(emptyVm.qrError && emptyVm.qrError.length > 0);
    } finally {
        globalThis.document = prevDoc;
    }
});

test('V14.1-3: refreshes /api/lan/status automatically when api() overwrites response.status with HTTP 200', async () => {
    const { initLanPanel, refreshLanPanel } = await import('../public/js/lan-panel.mjs');
    const { doc, $ } = createLanMockDom();
    const prevDoc = globalThis.document;
    globalThis.document = /** @type {any} */ (doc);

    let lanEnabled = false;
    let statusCalls = 0;
    const ctx = {
        $,
        state: { scan: { stPath: '/mock/SillyTavern' } },
        api: async (url, opts) => {
            const body = opts?.body ? JSON.parse(opts.body) : null;
            if (url === '/api/lan/status') {
                statusCalls++;
                return makeSampleLanStatus({ config: { listen: lanEnabled } });
            }
            if (url === '/api/lan/apply') {
                lanEnabled = Boolean(body.listen);
                return {
                    ok: true,
                    changed: true,
                    backupId: 'bk-http-200',
                    needsStRestart: true,
                    status: 200,
                };
            }
            return { ok: false, status: 404, error: 'not found' };
        },
    };

    try {
        initLanPanel(ctx);
        await refreshLanPanel(ctx);
        assert.equal(statusCalls, 1);
        assert.ok($('lanStatusSummary').textContent.includes('ĐANG TẮT'));

        await $('btnLanEnable').dispatchEvent('click');
        assert.equal(statusCalls, 2, 'Must re-fetch /api/lan/status when res.status is numeric HTTP 200');
        assert.ok($('lanStatusSummary').textContent.includes('ĐANG BẬT'));
    } finally {
        globalThis.document = prevDoc;
    }
});

test('V14.1-3: serves /js/lan-panel.mjs and works end-to-end with real api-client.mjs + OptimizerController', async () => {
    const { createOptimizerServer, createNoopLogger } = await import('../modules/optimizer-controller.mjs');
    const { api } = await import('../public/js/api-client.mjs');
    const { initLanPanel, refreshLanPanel } = await import('../public/js/lan-panel.mjs');

    let listenState = false;
    const server = createOptimizerServer({
        appRootDir: ROOT_DIR,
        publicDir: path.join(ROOT_DIR, 'public'),
        logger: createNoopLogger(),
        inspectLanSetup: async (stPath) => makeSampleLanStatus({ stPath, config: { listen: listenState } }),
        applyLanSetup: async (stPath, _userHandle, opts) => {
            listenState = Boolean(opts?.listen);
            return {
                ok: true,
                changed: true,
                backupId: 'bk-e2e-1',
                needsStRestart: true,
                status: makeSampleLanStatus({ stPath, config: { listen: listenState } }),
            };
        },
        applyWindowsFirewallRule: async (port, action) => ({
            ok: true,
            action,
            ruleName: 'ST-LagFix-SillyTavern-LAN-Private',
            manualCommand: `New-NetFirewallRule -LocalPort ${port}`,
        }),
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = /** @type {import('node:net').AddressInfo} */ (server.address());
    const base = `http://127.0.0.1:${addr.port}`;

    const { doc, $ } = createLanMockDom();
    const prevDoc = globalThis.document;
    globalThis.document = /** @type {any} */ (doc);

    try {
        const assetRes = await fetch(`${base}/js/lan-panel.mjs`);
        assert.equal(assetRes.status, 200);
        assert.ok((assetRes.headers.get('content-type') || '').includes('application/javascript'));

        const ctx = {
            $,
            state: { scan: { stPath: '/mock/SillyTavern' } },
            api: (url, opts) => api(`${base}${url}`, opts),
        };
        initLanPanel(ctx);
        await refreshLanPanel(ctx);
        assert.ok($('lanQrBox').innerHTML.startsWith('<svg '));
        assert.ok($('lanStatusSummary').textContent.includes('ĐANG TẮT'));

        await $('btnLanEnable').dispatchEvent('click');
        assert.ok($('lanStatusSummary').textContent.includes('ĐANG BẬT'));
        assert.ok($('lanActionMsg').textContent.includes('khởi động lại SillyTavern'));
    } finally {
        globalThis.document = prevDoc;
        await new Promise((resolve) => server.close(resolve));
    }
});

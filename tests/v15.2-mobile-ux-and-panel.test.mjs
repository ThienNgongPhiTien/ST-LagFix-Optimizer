// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import {
    FLOATING_DOCK_STORAGE_KEY,
    createFloatingDockController,
    readFloatingDockConfig,
} from '../extensions/ST-SpeedBoost/floating-dock.js';
import { mountMobileSuperOptControls } from '../extensions/ST-SpeedBoost/local-ext-filter.js';
import { initIosThinClient } from '../extensions/ST-SpeedBoost/ios-thin-client.js';
import { createLanQrModal } from '../extensions/ST-SpeedBoost/qr-lan-widget.js';
import {
    getLiteClientScriptSource,
    renderLiteCompanionPage,
} from '../templates/st-lite-companion-ui.mjs';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));

function createMemoryStorage(initial = {}) {
    const map = new Map(Object.entries(initial));
    return {
        getItem(k) { return map.has(k) ? map.get(k) : null; },
        setItem(k, v) { map.set(String(k), String(v)); },
        removeItem(k) { map.delete(k); },
        _map: map,
    };
}

class MockUiElement {
    constructor(tagName, ownerDocument, id = '') {
        this.tagName = String(tagName || 'div').toUpperCase();
        this.ownerDocument = ownerDocument;
        this.id = id;
        /** @type {MockUiElement[]} */
        this.children = [];
        this.parentNode = null;
        this.attributes = new Map();
        this.style = createCssStyle();
        this.listeners = new Map();
        this.disabled = false;
        this.checked = false;
        this.selected = false;
        this.className = '';
        this.type = '';
        this._value = '';
        this._textContent = '';
        this._innerHTML = '';
        this.classList = {
            _set: new Set(),
            add: (...cls) => { for (const c of cls) this.classList._set.add(c); },
            remove: (...cls) => { for (const c of cls) this.classList._set.delete(c); },
            toggle: (c, f) => {
                const want = f === undefined ? !this.classList._set.has(c) : Boolean(f);
                if (want) this.classList._set.add(c);
                else this.classList._set.delete(c);
                return want;
            },
            contains: (c) => this.classList._set.has(c),
        };
    }

    get firstElementChild() { return this.children[0] || null; }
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
    get textContent() {
        return this.children.length > 0
            ? this._textContent + this.children.map((c) => c.textContent).join('')
            : this._textContent;
    }
    set textContent(v) {
        this.children = [];
        this._innerHTML = '';
        this._textContent = String(v ?? '');
    }
    get innerHTML() { return this._innerHTML; }
    set innerHTML(v) {
        this.children = [];
        this._textContent = '';
        this._innerHTML = String(v ?? '');
    }
    setAttribute(k, v) {
        const str = String(v);
        this.attributes.set(k, str);
        if (k === 'id') this.id = str;
        if (k === 'class') this.className = str;
        if (k === 'type') this.type = str;
    }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    removeAttribute(k) { this.attributes.delete(k); }
    appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        if (this.tagName === 'SELECT' && child.selected) this._value = child.value;
        return child;
    }
    remove() {
        if (this.parentNode) {
            const idx = this.parentNode.children.indexOf(this);
            if (idx >= 0) this.parentNode.children.splice(idx, 1);
            this.parentNode = null;
        }
    }
    findById(id) {
        if (this.id === id) return this;
        for (const ch of this.children) {
            const hit = ch.findById(id);
            if (hit) return hit;
        }
        return null;
    }
    findAll(pred, out = []) {
        if (pred(this)) out.push(this);
        for (const ch of this.children) ch.findAll(pred, out);
        return out;
    }
    addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, []);
        this.listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
        const list = this.listeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
    }
    async dispatchEvent(type, evt = {}) {
        const list = [...(this.listeners.get(type) || [])];
        const eventObj = { type, target: this, currentTarget: this, preventDefault() {}, ...evt };
        for (const fn of list) await fn(eventObj);
    }
}

function createCssStyle() {
    const map = new Map();
    const api = {
        get cssText() {
            return [...map.entries()].map(([k, v]) => `${k}:${v}`).join(';');
        },
        set cssText(val) {
            map.clear();
            for (const part of String(val || '').split(';')) {
                const idx = part.indexOf(':');
                if (idx === -1) continue;
                map.set(part.slice(0, idx).trim().toLowerCase(), part.slice(idx + 1).trim());
            }
        },
        setProperty(k, v) { map.set(String(k).toLowerCase(), String(v)); },
        getPropertyValue(k) { return map.get(String(k).toLowerCase()) || ''; },
        removeProperty(k) { map.delete(String(k).toLowerCase()); },
    };
    return new Proxy(api, {
        get(target, prop) {
            if (typeof prop === 'string' && !(prop in target)) {
                return map.get(prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)) || '';
            }
            return target[prop];
        },
        set(target, prop, value) {
            if (typeof prop === 'string' && !(prop in target)) {
                map.set(prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`), String(value));
                return true;
            }
            target[prop] = value;
            return true;
        },
    });
}

function createMockDom() {
    const doc = {
        body: null,
        documentElement: null,
        createElement(tag) { return new MockUiElement(tag, doc); },
        getElementById(id) { return doc.body ? doc.body.findById(id) : null; },
        addEventListener() {},
        removeEventListener() {},
    };
    doc.body = new MockUiElement('body', doc, 'mock_body');
    doc.documentElement = new MockUiElement('html', doc, 'mock_html');
    const container = new MockUiElement('div', doc, 'st_sb_mobile_super_opt_root');
    doc.body.appendChild(container);
    return { doc, container };
}

test('V15.2-W3-1: Floating Dock auto-enables handle mode on Mobile LAN, keeps PC/localhost OFF, and respects explicit disable', () => {
    const emptyStore = createMemoryStorage();

    // PC & localhost & empty hostname -> enabled: false
    assert.equal(readFloatingDockConfig(emptyStore, { isMobile: false, isLan: false }).enabled, false);
    assert.equal(readFloatingDockConfig(emptyStore, { isMobile: false, isLan: true }).enabled, false);
    assert.equal(readFloatingDockConfig(emptyStore, { isMobile: true, isLan: false }).enabled, false);
    assert.equal(readFloatingDockConfig(emptyStore, { isMobile: true }).enabled, false);

    // Mobile LAN with empty storage -> enabled: true, style: 'handle', edge: 'right', hasConfiguredOnce: false
    const mobLanCfg = readFloatingDockConfig(emptyStore, { isMobile: true, isLan: true });
    assert.equal(mobLanCfg.enabled, true);
    assert.equal(mobLanCfg.style, 'handle');
    assert.equal(mobLanCfg.edge, 'right');
    assert.equal(mobLanCfg.hasConfiguredOnce, false);

    // Controller detects isLan from win.location.hostname automatically
    const { doc } = createMockDom();
    const lanStore = createMemoryStorage();
    const lanCtrl = createFloatingDockController({
        win: {
            innerWidth: 428,
            innerHeight: 926,
            navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148' },
            location: { hostname: '192.0.2.50' },
            addEventListener() {},
            removeEventListener() {},
        },
        doc,
        storage: lanStore,
    });
    assert.equal(lanCtrl.getConfig().enabled, true);
    assert.equal(lanCtrl.getConfig().style, 'handle');
    assert.equal(lanCtrl.getConfig().edge, 'right');

    // Explicit toggle off persists enabled: false and stays OFF on next boot
    lanCtrl.setEnabled(false);
    assert.equal(JSON.parse(lanStore.getItem(FLOATING_DOCK_STORAGE_KEY) || '{}').enabled, false);
    lanCtrl.destroy();

    const rebootedCtrl = createFloatingDockController({
        win: {
            innerWidth: 428,
            innerHeight: 926,
            navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148' },
            location: { hostname: '192.0.2.50' },
            addEventListener() {},
            removeEventListener() {},
        },
        doc,
        storage: lanStore,
    });
    assert.equal(rebootedCtrl.getConfig().enabled, false);
    rebootedCtrl.destroy();

    // Loopback / empty hostname controller stays OFF even on mobile UA
    for (const host of ['127.0.0.1', 'localhost', '::1', '']) {
        const localCtrl = createFloatingDockController({
            win: {
                innerWidth: 428,
                innerHeight: 926,
                navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148' },
                location: { hostname: host },
                addEventListener() {},
                removeEventListener() {},
            },
            doc,
            storage: createMemoryStorage(),
        });
        assert.equal(localCtrl.getConfig().enabled, false, `Expected dock OFF for host "${host}"`);
        localCtrl.destroy();
    }
});

test('V15.2-W3-2: ios-thin-client uses 6/4 truncation defaults', () => {
    const prevIos = globalThis.__ST_IOS_THIN_CLIENT__;
    const prevTier = globalThis.__ST_IOS_THIN_TIER__;
    const prevTok = globalThis.__ST_V12_DISABLE_TOKEN_WORKER__;
    const prevComp = globalThis.__ST_V12_DISABLE_COMPUTE_WORKER__;
    const prevTrunc = globalThis.__ST_LOCAL_CHAT_TRUNCATION__;
    const prevCtrl = globalThis.__ST_IOS_THIN_CONTROLLER__;
    try {
        const { doc } = createMockDom();
        const ctrl = initIosThinClient({
            getPrefs: () => ({ iosThinClient: 'standard' }),
            win: {
                navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148', platform: 'iPhone', maxTouchPoints: 5 },
                location: { hostname: '192.0.2.50' },
                screen: { width: 428, height: 926 },
                devicePixelRatio: 3,
                addEventListener() {},
                removeEventListener() {},
            },
            doc,
            storage: createMemoryStorage(),
        });
        assert.equal(globalThis.__ST_LOCAL_CHAT_TRUNCATION__, 6);
        ctrl.setMode('ultra');
        assert.equal(globalThis.__ST_LOCAL_CHAT_TRUNCATION__, 4);
        ctrl.destroy();
    } finally {
        if (prevIos === undefined) delete globalThis.__ST_IOS_THIN_CLIENT__;
        else globalThis.__ST_IOS_THIN_CLIENT__ = prevIos;
        if (prevTier === undefined) delete globalThis.__ST_IOS_THIN_TIER__;
        else globalThis.__ST_IOS_THIN_TIER__ = prevTier;
        if (prevTok === undefined) delete globalThis.__ST_V12_DISABLE_TOKEN_WORKER__;
        else globalThis.__ST_V12_DISABLE_TOKEN_WORKER__ = prevTok;
        if (prevComp === undefined) delete globalThis.__ST_V12_DISABLE_COMPUTE_WORKER__;
        else globalThis.__ST_V12_DISABLE_COMPUTE_WORKER__ = prevComp;
        if (prevTrunc === undefined) delete globalThis.__ST_LOCAL_CHAT_TRUNCATION__;
        else globalThis.__ST_LOCAL_CHAT_TRUNCATION__ = prevTrunc;
        if (prevCtrl === undefined) delete globalThis.__ST_IOS_THIN_CONTROLLER__;
        else globalThis.__ST_IOS_THIN_CONTROLLER__ = prevCtrl;
    }
});

test('V15.2-W3-3: mountMobileSuperOptControls manages TH gate mode, 1-tap loadScriptNow, blockedIds, and mobile hydrate toggle with zero settings save', async () => {
    const { doc, container } = createMockDom();
    const storage = createMemoryStorage();
    let saveSettingsCalls = 0;
    const loadedNowIds = [];

    const mockEntries = [
        {
            id: 'TH-script--Heavy Overlay--heavy-1',
            scriptId: 'heavy-1',
            scriptName: 'Heavy Overlay',
            bytes: 210 * 1024,
            gated: true,
            loaded: false,
            reason: 'heavy_global_mobile',
        },
        {
            id: 'TH-script--Light Helper--light-1',
            scriptId: 'light-1',
            scriptName: 'Light Helper',
            bytes: 12 * 1024,
            gated: false,
            loaded: true,
            reason: 'loaded',
        },
    ];

    const globalScope = {
        SillyTavern: {
            getContext: () => ({
                saveSettingsDebounced() { saveSettingsCalls++; },
            }),
        },
        __ST_V9_MOBILE_TH_GATE__: {
            getEntries: () => mockEntries.map((e) => ({ ...e })),
            loadScriptNow: (id) => {
                loadedNowIds.push(id);
                const hit = mockEntries.find((e) => e.scriptId === id || e.id === id);
                if (!hit || hit.loaded) return false;
                hit.loaded = true;
                hit.gated = false;
                hit.reason = 'loaded';
                return true;
            },
        },
    };

    const handle = mountMobileSuperOptControls(container, { storage, globalScope, doc });

    const cardA = doc.getElementById('st_sb_mobile_th_gate_card');
    const cardB = doc.getElementById('st_sb_mobile_hydrate_card');
    const modeSel = /** @type {any} */ (doc.getElementById('st_sb_mobile_th_gate_mode'));
    const hydrateCb = /** @type {any} */ (doc.getElementById('st_sb_mobile_hydrate_toggle'));
    const reloadHint = doc.getElementById('st_sb_mobile_th_gate_reload_hint');
    assert.ok(cardA && cardB && modeSel && hydrateCb && reloadHint);
    assert.equal(modeSel.value, 'auto');
    assert.equal(hydrateCb.checked, true);

    // Zero innerHTML assignment on any rendered element
    for (const el of container.findAll(() => true)) {
        assert.equal(el.innerHTML, '', `Element #${el.id} must not use innerHTML`);
    }

    // Touch targets >= 44px
    const buttons = container.findAll((el) => el.tagName === 'BUTTON');
    assert.equal(buttons.length, 2);
    for (const btn of buttons) {
        assert.equal(btn.style.getPropertyValue('min-height'), '44px');
    }
    assert.equal(modeSel.style.getPropertyValue('min-height'), '44px');

    // Mode select updates localStorage['st_sb_mobile_th_gate_v1']
    modeSel.value = 'on';
    await modeSel.dispatchEvent('change');
    assert.equal(JSON.parse(storage.getItem('st_sb_mobile_th_gate_v1') || '{}').mode, 'on');
    assert.equal(reloadHint.style.display, 'block');

    // 1-tap "Bật ngay" calls loadScriptNow + adds to allowedIds
    const enableBtn = buttons.find((b) => b.getAttribute('data-script-id') === 'heavy-1');
    assert.ok(enableBtn);
    assert.equal(enableBtn.textContent, 'Bật ngay');
    await enableBtn.dispatchEvent('click');
    assert.deepEqual(loadedNowIds, ['heavy-1']);
    const afterAllow = JSON.parse(storage.getItem('st_sb_mobile_th_gate_v1') || '{}');
    assert.ok(afterAllow.allowedIds.includes('heavy-1'));

    // 1-tap "Chặn trên ĐT" adds to blockedIds and removes from allowedIds
    const blockBtn = container.findAll((el) => el.tagName === 'BUTTON' && el.getAttribute('data-script-id') === 'light-1')[0];
    assert.ok(blockBtn);
    assert.equal(blockBtn.textContent, 'Chặn trên ĐT');
    await blockBtn.dispatchEvent('click');
    const afterBlock = JSON.parse(storage.getItem('st_sb_mobile_th_gate_v1') || '{}');
    assert.ok(afterBlock.blockedIds.includes('light-1'));

    // Mobile hydrate checkbox writes 'off' / 'auto' to localStorage['st_sb_mobile_hydrate_v1']
    hydrateCb.checked = false;
    await hydrateCb.dispatchEvent('change');
    assert.equal(storage.getItem('st_sb_mobile_hydrate_v1'), 'off');

    hydrateCb.checked = true;
    await hydrateCb.dispatchEvent('change');
    assert.equal(storage.getItem('st_sb_mobile_hydrate_v1'), 'auto');

    assert.equal(saveSettingsCalls, 0);
    handle.destroy();
});

test('V15.2-W3-4: QR modal Full ST tab highlights Mobile Super-Opt while keeping Lite default & /lite migrates legacy dark to st', async () => {
    const { doc } = createMockDom();
    const modal = createLanQrModal({
        doc,
        win: { addEventListener() {}, removeEventListener() {} },
        nav: {},
        fetchFn: async () => ({
            ok: true,
            status: 200,
            json: async () => ({
                ok: true,
                listen: true,
                companionLiteSupported: true,
                recommendedIp: '192.0.2.10',
                urls: [{ name: 'Wi-Fi', address: '192.0.2.10', subnetCidr: '192.0.2.0/24', url: 'http://192.0.2.10:8000', isVirtual: false, tag: 'Wi-Fi' }],
            }),
        }),
    });

    await modal.open();
    assert.equal(modal.getMode(), 'lite');
    const tabFull = doc.getElementById('st_sb_qr_tab_full');
    const fullDesc = doc.getElementById('st_sb_qr_full_desc');
    assert.ok(tabFull && fullDesc);
    assert.match(tabFull.textContent, /ST Gốc.*100% Giao Diện.*Siêu Tối Ưu Mobile/);
    assert.equal(fullDesc.style.display, 'none');

    await tabFull.dispatchEvent('click');
    assert.equal(modal.getMode(), 'full');
    assert.equal(fullDesc.style.display, 'block');
    assert.match(fullDesc.textContent, /Siêu Tối Ưu/);
    modal.destroy();

    // /lite legacy st_lite_theme='dark' migrates to 'st' when st_lite_theme_mode is absent
    const html = renderLiteCompanionPage({ nonce: 'n-v152', version: '15.2.0' });
    assert.ok(html.includes('data-lite-version'));
    const store = createMemoryStorage({ st_lite_theme: 'dark' });
    const docEl = { dataset: {} };
    const bodyEl = { dataset: {} };
    const themeToggle = { textContent: '', addEventListener() {} };
    const fakeDoc = {
        documentElement: docEl,
        body: bodyEl,
        getElementById(id) {
            if (id === 'lt_toggle_theme') return themeToggle;
            if (id === 'lt_theme_css' || id === 'lt_card_css') return { textContent: '' };
            return null;
        },
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {},
    };
    const ctx = vm.createContext({
        document: fakeDoc,
        window: { location: { hash: '', pathname: '/api/plugins/st-lagfix-server/lite' }, addEventListener() {} },
        location: { hash: '', pathname: '/api/plugins/st-lagfix-server/lite' },
        history: { replaceState() {} },
        localStorage: store,
        fetch: async () => ({ ok: true, status: 200, json: async () => ({ token: 'csrf' }) }),
        EventSource: class { addEventListener() {} close() {} },
        setTimeout,
        clearTimeout,
    });
    ctx.window.window = ctx.window;
    vm.runInContext(getLiteClientScriptSource(), ctx);
    assert.equal(docEl.dataset.themeMode, 'st');
    assert.equal(store.getItem('st_lite_theme_mode'), 'st');

    // Line-cap & zero-diff checks
    const indexLines = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/index.js'), 'utf8').trimEnd().split(/\r?\n/).length;
    const patcherLines = fs.readFileSync(path.join(REPO_ROOT, 'modules/patcher.mjs'), 'utf8').trimEnd().split(/\r?\n/).length;
    assert.equal(indexLines, 648);
    assert.equal(patcherLines, 598);
});

// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));

const UA_IOS_PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const UA_IPAD_CLASSIC = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const UA_IPADOS_DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const UA_ANDROID = 'Mozilla/5.0 (Linux; Android 15; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36';
const UA_WINDOWS_PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

function createMemoryStorage() {
    const map = new Map();
    return {
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => { map.set(String(k), String(v)); },
        removeItem: (k) => { map.delete(k); },
        clear: () => { map.clear(); },
        _map: map,
    };
}

function makeClassList(initial = []) {
    const set = new Set(initial);
    return {
        add: (...cls) => { for (const c of cls) set.add(c); },
        remove: (...cls) => { for (const c of cls) set.delete(c); },
        contains: (c) => set.has(c),
        toggle: (c, force) => {
            const next = force === undefined ? !set.has(c) : Boolean(force);
            if (next) set.add(c);
            else set.delete(c);
            return next;
        },
    };
}

function makeDehydMes({ mesid, top = 0, height = 200, html = '<p>Turn</p>', iframes = [] } = {}) {
    const mesStyle = { contentVisibility: 'auto', boxSizing: '' };
    const textStyle = { boxSizing: 'content-box', contentVisibility: '', height: '', minHeight: '' };
    const mesText = {
        innerHTML: html,
        style: textStyle,
        children: [],
        replaceChildren() {
            this.children = [];
            this.innerHTML = '';
        },
        querySelectorAll() { return []; },
        getBoundingClientRect() {
            const measured = mesStyle.contentVisibility === 'auto' ? 40 : height;
            return { top, bottom: top + measured, height: measured, width: 375 };
        },
    };
    /** @type {any} */
    const mesEl = {
        tagName: 'DIV',
        dataset: {},
        style: mesStyle,
        classList: makeClassList(['mes']),
        isConnected: true,
        nextElementSibling: null,
        getAttribute(k) {
            if (k === 'mesid') return String(mesid);
            if (k === 'data-st-dehydrated') return this.dataset.stDehydrated ?? null;
            return null;
        },
        removeAttribute(k) {
            if (k === 'data-st-dehydrated') delete this.dataset.stDehydrated;
        },
        contains(target) { return target === mesEl || target === mesText; },
        querySelector(sel) {
            if (sel === '.mes_text') return mesText;
            if (sel === '.edit_textarea') return null;
            if (sel === 'iframe') return iframes[0] || null;
            return null;
        },
        querySelectorAll(sel) {
            if (sel === 'iframe') return iframes;
            if (sel === '.TH-render, .st-has-iframe') return [];
            return [];
        },
        closest(sel) {
            if (sel === '#chat .mes' || sel === '.mes') return mesEl;
            return null;
        },
        getBoundingClientRect() { return { top, bottom: top + height, height, width: 375 }; },
        _mesText: mesText,
    };
    for (const f of iframes) f._hostMes = mesEl;
    return mesEl;
}

function toDatasetKey(attr) {
    return attr.replace(/^data-/, '').replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
}

function makeMockIframe({ id = '', name = '', srcdoc = null, src = null, top = 0, height = 220, inChat = true } = {}) {
    /** @type {Map<string, string>} */
    const attrs = new Map();
    if (srcdoc !== null) attrs.set('srcdoc', srcdoc);
    if (src !== null) attrs.set('src', src);
    /** @type {Record<string, string>} */
    const dataset = {};
    return {
        tagName: 'IFRAME',
        id,
        name,
        isConnected: true,
        dataset,
        _hostMes: null,
        _top: top,
        _height: height,
        get src() { return attrs.get('src') || ''; },
        set src(v) { attrs.set('src', String(v)); },
        get srcdoc() { return attrs.get('srcdoc') || ''; },
        set srcdoc(v) { attrs.set('srcdoc', String(v)); },
        hasAttribute(k) { return attrs.has(k); },
        getAttribute(k) {
            if (attrs.has(k)) return attrs.get(k) ?? null;
            if (k.startsWith('data-')) {
                const dk = toDatasetKey(k);
                return Object.hasOwn(dataset, dk) ? dataset[dk] : null;
            }
            return null;
        },
        setAttribute(k, v) {
            attrs.set(k, String(v));
            if (k.startsWith('data-')) dataset[toDatasetKey(k)] = String(v);
        },
        removeAttribute(k) {
            attrs.delete(k);
            if (k.startsWith('data-')) delete dataset[toDatasetKey(k)];
        },
        closest(sel) {
            if (!inChat) return null;
            if (sel === '#chat .mes' || sel === '.mes') return this._hostMes;
            return null;
        },
        getBoundingClientRect() {
            return { top: this._top, bottom: this._top + this._height, height: this._height, width: 375 };
        },
    };
}

function linkSiblings(mesList) {
    for (let i = 0; i < mesList.length; i++) {
        mesList[i].nextElementSibling = mesList[i + 1] || null;
        mesList[i].previousElementSibling = mesList[i - 1] || null;
    }
}

function resetThinGlobals() {
    delete globalThis.__ST_IOS_THIN_CLIENT__;
    delete globalThis.__ST_IOS_THIN_TIER__;
    delete globalThis.__ST_V12_DISABLE_TOKEN_WORKER__;
    delete globalThis.__ST_V12_DISABLE_COMPUTE_WORKER__;
    delete globalThis.__ST_LOCAL_CHAT_TRUNCATION__;
    delete globalThis.__ST_IOS_THIN_CONTROLLER__;
    delete globalThis.__ST_WI_REGEX_CACHE__;
}

function createDeviceEnv({
    userAgent = UA_IOS_PHONE,
    platform = 'iPhone',
    maxTouchPoints = 5,
    deviceMemory = undefined,
    screenWidth = 375,
    screenHeight = 667,
    dpr = 2,
    hostname = '192.168.1.42',
    isSecureContext = false,
} = {}) {
    const storage = createMemoryStorage();
    const docEl = {
        classList: makeClassList(),
        style: { setProperty() {}, getPropertyValue: () => '', removeProperty() {} },
    };
    let saveSettingsCalls = 0;
    const powerUserSettings = { chat_truncation: 0, fast_ui_mode: false };
    const extensionSettings = { preservedFlag: true };
    const doc = {
        documentElement: docEl,
        body: { classList: makeClassList() },
        visibilityState: 'visible',
        getElementById: () => null,
        addEventListener() {},
        removeEventListener() {},
    };
    const nav = { userAgent, platform, maxTouchPoints, deviceMemory };
    const loc = { hostname };
    const win = {
        isSecureContext,
        innerHeight: screenHeight,
        devicePixelRatio: dpr,
        screen: { width: screenWidth, height: screenHeight },
        navigator: nav,
        location: loc,
        document: doc,
        localStorage: storage,
        addEventListener() {},
        removeEventListener() {},
        SillyTavern: {
            getContext: () => ({
                powerUserSettings,
                extensionSettings,
                saveSettingsDebounced() { saveSettingsCalls++; },
            }),
        },
    };
    return { win, doc, docEl, nav, loc, storage, powerUserSettings, extensionSettings, getSaveSettingsCalls: () => saveSettingsCalls };
}

test('V14.2-4 FM3: detectClientProfile & resolveIosThinClientTier distinguish compact/2x iOS phone, large 3x iOS phone, iPads (NEVER ultra), Android RAM & PC', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/ios-thin-client.js');
    assert.equal(typeof mod.resolveIosThinClientTier, 'function', 'resolveIosThinClientTier must be exported');
    assert.equal(typeof mod.resolveIosThinClientActive, 'function', 'resolveIosThinClientActive must stay exported');

    // Compact 2x iOS phone (375x667 @2x) -> ultra
    const compact375 = mod.detectClientProfile(
        { isSecureContext: false, screen: { width: 375, height: 667 }, devicePixelRatio: 2 },
        { userAgent: UA_IOS_PHONE, platform: 'iPhone', maxTouchPoints: 5 },
        { hostname: '192.168.1.42' },
    );
    assert.equal(compact375.isIOS, true);
    assert.equal(compact375.isIPad, false);
    assert.equal(compact375.isPhoneIOS, true);
    assert.equal(compact375.minScreenDim, 375);
    assert.equal(compact375.dpr, 2);
    assert.equal(compact375.deviceMemory, 0);
    assert.equal(compact375.isLowRamMobile, true);
    assert.equal(mod.resolveIosThinClientTier('auto', compact375), 'ultra');
    assert.equal(mod.resolveIosThinClientActive('auto', compact375), true);

    // Compact 2x iOS phone (320x568 @2x) -> ultra
    const compact320 = mod.detectClientProfile(
        { isSecureContext: false, screen: { width: 320, height: 568 }, devicePixelRatio: 2 },
        { userAgent: UA_IOS_PHONE, platform: 'iPhone', maxTouchPoints: 5 },
        { hostname: '192.168.1.42' },
    );
    assert.equal(compact320.minScreenDim, 320);
    assert.equal(compact320.isLowRamMobile, true);
    assert.equal(mod.resolveIosThinClientTier('auto', compact320), 'ultra');

    // Large 3x iOS phone (430x932 @3x) -> standard
    const large3x = mod.detectClientProfile(
        { isSecureContext: false, screen: { width: 430, height: 932 }, devicePixelRatio: 3 },
        { userAgent: UA_IOS_PHONE, platform: 'iPhone', maxTouchPoints: 5 },
        { hostname: '192.168.1.42' },
    );
    assert.equal(large3x.isPhoneIOS, true);
    assert.equal(large3x.isIPad, false);
    assert.equal(large3x.minScreenDim, 430);
    assert.equal(large3x.dpr, 3);
    assert.equal(large3x.isLowRamMobile, false);
    assert.equal(mod.resolveIosThinClientTier('auto', large3x), 'standard');
    assert.equal(mod.resolveIosThinClientActive('auto', large3x), true);

    // iPadOS desktop-UA (MacIntel, maxTouchPoints=5, 820x1180 @2x) -> standard (NEVER ultra!)
    const ipadDesktopUa = mod.detectClientProfile(
        { isSecureContext: false, screen: { width: 820, height: 1180 }, devicePixelRatio: 2 },
        { userAgent: UA_IPADOS_DESKTOP, platform: 'MacIntel', maxTouchPoints: 5 },
        { hostname: '192.168.1.42' },
    );
    assert.equal(ipadDesktopUa.isIOS, true);
    assert.equal(ipadDesktopUa.isIPad, true);
    assert.equal(ipadDesktopUa.isPhoneIOS, false);
    assert.equal(ipadDesktopUa.dpr, 2);
    assert.equal(ipadDesktopUa.minScreenDim, 820);
    assert.equal(ipadDesktopUa.isLowRamMobile, false, 'iPad with dpr=2 must NEVER match isLowRamMobile');
    assert.equal(mod.resolveIosThinClientTier('auto', ipadDesktopUa), 'standard');

    // Classic iPad UA (768x1024 @2x) -> standard (NEVER ultra!)
    const ipadClassic = mod.detectClientProfile(
        { isSecureContext: false, screen: { width: 768, height: 1024 }, devicePixelRatio: 2 },
        { userAgent: UA_IPAD_CLASSIC, platform: 'iPad', maxTouchPoints: 5 },
        { hostname: '192.168.1.42' },
    );
    assert.equal(ipadClassic.isIOS, true);
    assert.equal(ipadClassic.isIPad, true);
    assert.equal(ipadClassic.isPhoneIOS, false);
    assert.equal(ipadClassic.isLowRamMobile, false, 'Classic iPad UA must NEVER match isLowRamMobile');
    assert.equal(mod.resolveIosThinClientTier('auto', ipadClassic), 'standard');

    // Low-RAM Android (2 GB & 3 GB) -> ultra; 4 GB / 8 GB / high-DPR unknown -> off on Termux local, standard on LAN
    for (const mem of [2, 3]) {
        const lowAndroid = mod.detectClientProfile(
            { isSecureContext: false, screen: { width: 360, height: 780 }, devicePixelRatio: 2 },
            { userAgent: UA_ANDROID, platform: 'Linux armv8l', maxTouchPoints: 5, deviceMemory: mem },
            { hostname: '192.168.1.42' },
        );
        assert.equal(lowAndroid.isAndroid, true);
        assert.equal(lowAndroid.deviceMemory, mem);
        assert.equal(lowAndroid.isLowRamMobile, true);
        assert.equal(mod.resolveIosThinClientTier('auto', lowAndroid), 'ultra');
        assert.equal(mod.resolveIosThinClientActive('auto', lowAndroid), true);
    }
    for (const mem of [4, 8, undefined]) {
        const midAndroidLocal = mod.detectClientProfile(
            { isSecureContext: true, screen: { width: 393, height: 873 }, devicePixelRatio: 3 },
            { userAgent: UA_ANDROID, platform: 'Linux armv8l', maxTouchPoints: 5, deviceMemory: mem },
            { hostname: '127.0.0.1' },
        );
        assert.equal(midAndroidLocal.isLowRamMobile, false);
        assert.equal(mod.resolveIosThinClientTier('auto', midAndroidLocal), 'off');
        assert.equal(mod.resolveIosThinClientActive('auto', midAndroidLocal), false);

        const midAndroidLan = mod.detectClientProfile(
            { isSecureContext: false, screen: { width: 393, height: 873 }, devicePixelRatio: 3 },
            { userAgent: UA_ANDROID, platform: 'Linux armv8l', maxTouchPoints: 5, deviceMemory: mem },
            { hostname: '192.168.1.42' },
        );
        assert.equal(midAndroidLan.isLowRamMobile, false);
        assert.equal(mod.resolveIosThinClientTier('auto', midAndroidLan), 'standard');
        assert.equal(mod.resolveIosThinClientActive('auto', midAndroidLan), true);
    }

    // PC desktop -> off
    const pcProfile = mod.detectClientProfile(
        { isSecureContext: true, screen: { width: 1920, height: 1080 }, devicePixelRatio: 1 },
        { userAgent: UA_WINDOWS_PC, platform: 'Win32', maxTouchPoints: 0, deviceMemory: 16 },
        { hostname: '127.0.0.1' },
    );
    assert.equal(pcProfile.isLowRamMobile, false);
    assert.equal(mod.resolveIosThinClientTier('auto', pcProfile), 'off');
    assert.equal(mod.resolveIosThinClientActive('auto', pcProfile), false);

    // Explicit modes & legacy 'on' normalization
    assert.equal(mod.resolveIosThinClientTier('on', pcProfile), 'standard');
    assert.equal(mod.resolveIosThinClientTier('standard', pcProfile), 'standard');
    assert.equal(mod.resolveIosThinClientTier('ultra', pcProfile), 'ultra');
    assert.equal(mod.resolveIosThinClientTier('off', compact375), 'off');
    assert.equal(mod.resolveIosThinClientActive('on', pcProfile), true);
    assert.equal(mod.resolveIosThinClientActive('ultra', pcProfile), true);
    assert.equal(mod.resolveIosThinClientActive('off', compact375), false);
});

test('V14.2-4 activation & tier wiring: ultra vs standard vs off globals, DOM classes, WI cache cap & legacy on', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/ios-thin-client.js');

    resetThinGlobals();
    try {
        let wiCap = null;
        globalThis.__ST_WI_REGEX_CACHE__ = {
            setLimit(n) { wiCap = n; },
        };
        const env = createDeviceEnv({
            userAgent: UA_IOS_PHONE,
            platform: 'iPhone',
            screenWidth: 375,
            screenHeight: 667,
            dpr: 2,
        });
        const prefs = { iosThinClient: 'auto' };
        const ctrl = mod.initIosThinClient({
            getPrefs: () => prefs,
            setPrefs: (next) => Object.assign(prefs, next),
            win: /** @type {any} */ (env.win),
            doc: /** @type {any} */ (env.doc),
            nav: /** @type {any} */ (env.nav),
            loc: /** @type {any} */ (env.loc),
            storage: /** @type {any} */ (env.storage),
        });

        assert.equal(ctrl.active, true);
        assert.equal(ctrl.tier, 'ultra');
        assert.equal(globalThis.__ST_IOS_THIN_CLIENT__, true);
        assert.equal(globalThis.__ST_IOS_THIN_TIER__, 'ultra');
        assert.equal(globalThis.__ST_LOCAL_CHAT_TRUNCATION__, 10);
        assert.equal(env.docEl.classList.contains('st-ios-jetsam-guard'), true);
        assert.equal(env.docEl.classList.contains('st-ios-ultra-lite'), true);
        assert.equal(wiCap, 800);
        assert.equal(env.getSaveSettingsCalls(), 0);

        // Switch to standard
        ctrl.setMode('standard');
        assert.equal(ctrl.active, true);
        assert.equal(ctrl.tier, 'standard');
        assert.equal(globalThis.__ST_IOS_THIN_CLIENT__, true);
        assert.equal(globalThis.__ST_IOS_THIN_TIER__, 'standard');
        assert.equal(globalThis.__ST_LOCAL_CHAT_TRUNCATION__, 16);
        assert.equal(env.docEl.classList.contains('st-ios-jetsam-guard'), true);
        assert.equal(env.docEl.classList.contains('st-ios-ultra-lite'), false);
        assert.equal(wiCap, 1500);
        assert.equal(env.getSaveSettingsCalls(), 0);

        // Switch to off
        ctrl.setMode('off');
        assert.equal(ctrl.active, false);
        assert.equal(ctrl.tier, 'off');
        assert.equal(globalThis.__ST_IOS_THIN_TIER__, 'off');
        assert.equal(env.docEl.classList.contains('st-ios-jetsam-guard'), false);
        assert.equal(env.docEl.classList.contains('st-ios-ultra-lite'), false);

        // Legacy stored 'on' maps to 'standard'
        ctrl.setMode('on');
        assert.equal(ctrl.mode, 'standard');
        assert.equal(ctrl.tier, 'standard');
        assert.equal(globalThis.__ST_IOS_THIN_TIER__, 'standard');
        assert.equal(globalThis.__ST_LOCAL_CHAT_TRUNCATION__, 16);
        assert.equal(env.docEl.classList.contains('st-ios-jetsam-guard'), true);
        assert.equal(env.docEl.classList.contains('st-ios-ultra-lite'), false);
        assert.equal(env.getSaveSettingsCalls(), 0);
        ctrl.destroy();
    } finally {
        resetThinGlobals();
    }
});

test('V14.2-4 chat-viewport Ultra tier: >8 msgs / >1800 nodes, keep 4, 700px unload, 600px rehydrate, 1 live iframe & w=640 proxy', async () => {
    const vp = await import('../extensions/ST-SpeedBoost/chat-viewport.js');

    const prevIos = globalThis.__ST_IOS_THIN_CLIENT__;
    const prevTier = globalThis.__ST_IOS_THIN_TIER__;
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevIO = globalThis.IntersectionObserver;

    try {
        globalThis.__ST_IOS_THIN_CLIENT__ = true;
        globalThis.__ST_IOS_THIN_TIER__ = 'ultra';

        // 1. 9 messages (> 8) with small DOM count (500 <= 1800):
        //    0..2 are at -1400..-1000 (>700px above viewport -> dehydrated),
        //    3..4 are at -450..-350 (<=700px -> kept live),
        //    5..8 are newest 4 -> kept live.
        const mesList = [];
        for (let i = 0; i < 9; i++) {
            const top = i < 3 ? (-1500 + i * 100) : (i < 5 ? -500 : 80 + (i - 5) * 140);
            mesList.push(makeDehydMes({ mesid: i, top, height: 200, html: `<p>Ultra ${i}</p>` }));
        }
        linkSiblings(mesList);
        const chatEl = {
            id: 'chat',
            children: mesList,
            clientWidth: 375,
            getBoundingClientRect: () => ({ top: 0, bottom: 667, height: 667, width: 375 }),
            querySelectorAll: (sel) => (sel === '.mes' ? mesList : []),
            addEventListener() {},
        };

        const state = vp.createOffscreenDehydrationState();
        const count = vp.dehydrateOffscreenMessages(/** @type {any} */ (chatEl), state, {
            domNodeCount: 500,
            viewportHeight: 667,
        });
        assert.equal(count, 3, 'Ultra must trigger at > 8 messages, keep newest 4 and <=700px band live');
        for (let i = 0; i < 3; i++) assert.equal(mesList[i].dataset.stDehydrated, '1');
        for (let i = 3; i < 9; i++) assert.equal(mesList[i].dataset.stDehydrated, undefined);

        // 2. Short chat (7 messages <= 8): skips at 1700 DOM nodes, triggers at 1900 (> 1800) keeping newest 4
        const shortMes = [];
        for (let i = 0; i < 7; i++) {
            const top = i < 3 ? -1200 : 100;
            shortMes.push(makeDehydMes({ mesid: i, top, height: 200, html: `<p>S ${i}</p>` }));
        }
        linkSiblings(shortMes);
        const shortChat = {
            id: 'chat',
            children: shortMes,
            getBoundingClientRect: () => ({ top: 0, bottom: 667, height: 667, width: 375 }),
            querySelectorAll: (sel) => (sel === '.mes' ? shortMes : []),
        };
        const shortState = vp.createOffscreenDehydrationState();
        assert.equal(vp.dehydrateOffscreenMessages(/** @type {any} */ (shortChat), shortState, { domNodeCount: 1700, viewportHeight: 667 }), 0);
        const byDom = vp.dehydrateOffscreenMessages(/** @type {any} */ (shortChat), shortState, { domNodeCount: 1900, viewportHeight: 667 });
        assert.equal(byDom, 3, 'Ultra must trigger at > 1800 DOM nodes keeping newest 4 live');

        // 3. Rehydrate margin is 600px 0px in Ultra
        for (const m of mesList) vp.rehydrateMessage(m, state);
        const ioMargins = [];
        globalThis.IntersectionObserver = /** @type {any} */ (class MockIO {
            constructor(_cb, opts) { ioMargins.push(opts?.rootMargin); }
            observe() {}
            unobserve() {}
            disconnect() {}
        });
        globalThis.document = /** @type {any} */ ({
            documentElement: { classList: makeClassList([]) },
            getElementById: (id) => (id === 'chat' ? chatEl : null),
            getElementsByTagName: (tag) => (tag === '*' ? { length: 500 } : []),
            addEventListener() {},
            querySelectorAll: () => [],
        });
        globalThis.window = /** @type {any} */ ({ innerHeight: 667, innerWidth: 375, addEventListener() {} });

        const ctrl = vp.createChatViewportController({
            prefs: { offscreenDehydration: true, lazyIframes: true, contentVisibility: true },
            stats: { deferredIframes: 0, restoredIframes: 0 },
        });
        ctrl.syncOffscreenDehydration({ immediate: true });
        assert.ok(ioMargins.includes('600px 0px'), `Expected Ultra rehydrate IO margin 600px 0px, got ${JSON.stringify(ioMargins)}`);

        // 4. enforceIosIframeCap defaults to maxActive = 1 in Ultra and preserves TH-script--* outside #chat
        const thOutside = makeMockIframe({
            id: 'TH-script--runtime',
            srcdoc: '<script>/* kept */</script>',
            top: -5000,
            inChat: false,
        });
        const f0 = makeMockIframe({ id: 'u0', srcdoc: `<div>${'A'.repeat(240)}</div>`, top: 100, inChat: true });
        const f1 = makeMockIframe({ id: 'u1', srcdoc: `<div>${'B'.repeat(240)}</div>`, top: 300, inChat: true });
        const f2 = makeMockIframe({ id: 'u2', srcdoc: `<div>${'C'.repeat(240)}</div>`, top: 500, inChat: true });
        const iframeMes = [
            makeDehydMes({ mesid: 0, top: 100, iframes: [f0] }),
            makeDehydMes({ mesid: 1, top: 300, iframes: [f1] }),
            makeDehydMes({ mesid: 2, top: 500, iframes: [f2] }),
        ];
        linkSiblings(iframeMes);
        const iframeChat = {
            id: 'chat',
            children: iframeMes,
            getBoundingClientRect: () => ({ top: 0, bottom: 667, height: 667, width: 375 }),
            querySelectorAll: (sel) => (sel === 'iframe' ? [f0, f1, f2] : (sel === '.mes' ? iframeMes : [])),
        };
        const capRes = vp.enforceIosIframeCap(/** @type {any} */ (iframeChat));
        assert.equal(capRes.activeCount, 1, 'Ultra tier must default enforceIosIframeCap to maxActive = 1');
        assert.equal(capRes.unloadedCount, 2);
        assert.equal(f2.dataset.stLazyDeferred, undefined, 'newest iframe must stay active');
        assert.equal(f0.dataset.stLazyDeferred, '1');
        assert.equal(f0.getAttribute('src'), 'about:blank');
        assert.equal(f1.dataset.stLazyDeferred, '1');
        assert.equal(f1.getAttribute('src'), 'about:blank');
        assert.equal(thOutside.dataset.stLazyDeferred, undefined, 'TH-script--* outside #chat must never be blanked');

        // 5. Chat Display-Proxy & #bg1 Display-Proxy use w=640 in Ultra and w=960 in Standard
        assert.equal(
            vp.buildDisplayProxyUrl('/user/images/char/cg.png', { width: 1920 }),
            '/api/plugins/st-lagfix-server/img-proxy?src=%2Fuser%2Fimages%2Fchar%2Fcg.png&w=640',
        );
        assert.equal(
            vp.buildDisplayProxyUrl('/user/images/char/cg.png', { columnWidthPx: 430, dpr: 2 }),
            '/api/plugins/st-lagfix-server/img-proxy?src=%2Fuser%2Fimages%2Fchar%2Fcg.png&w=640',
        );
        const bgEl = { id: 'bg1', style: { backgroundImage: 'url("/backgrounds/castle.png")' }, dataset: /** @type {Record<string, string>} */ ({}) };
        const bgUltra = vp.rewriteBackgroundElementProxy(/** @type {any} */ (bgEl), {
            active: true,
            probeImageFn: (_u, { onLoad }) => onLoad(),
        });
        assert.equal(bgUltra.rewritten, true);
        assert.equal(
            bgEl.style.backgroundImage,
            'url("/api/plugins/st-lagfix-server/img-proxy?src=%2Fbackgrounds%2Fcastle.png&w=640")',
        );

        globalThis.__ST_IOS_THIN_TIER__ = 'standard';
        assert.equal(
            vp.buildDisplayProxyUrl('/user/images/char/cg.png', { width: 1920 }),
            '/api/plugins/st-lagfix-server/img-proxy?src=%2Fuser%2Fimages%2Fchar%2Fcg.png&w=960',
        );
        const bgStd = vp.rewriteBackgroundElementProxy(/** @type {any} */ (bgEl), {
            active: true,
            probeImageFn: (_u, { onLoad }) => onLoad(),
        });
        assert.equal(bgStd.rewritten, true, 'Switching from Ultra to Standard must update #bg1 width from 640 to 960');
        assert.equal(
            bgEl.style.backgroundImage,
            'url("/api/plugins/st-lagfix-server/img-proxy?src=%2Fbackgrounds%2Fcastle.png&w=960")',
        );
    } finally {
        if (prevIos === undefined) delete globalThis.__ST_IOS_THIN_CLIENT__;
        else globalThis.__ST_IOS_THIN_CLIENT__ = prevIos;
        if (prevTier === undefined) delete globalThis.__ST_IOS_THIN_TIER__;
        else globalThis.__ST_IOS_THIN_TIER__ = prevTier;
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.IntersectionObserver = prevIO;
    }
});

test('V14.2-4 st-v8-media-lru Ultra tier: caps at 4 entries / 4 MB / 768px downscale while preserving Standard & PC', async () => {
    const mediaMod = await import('../templates/st-v8-media-lru.js');

    const prevIos = globalThis.__ST_IOS_THIN_CLIENT__;
    const prevTier = globalThis.__ST_IOS_THIN_TIER__;
    try {
        const ultraLimits = mediaMod.resolveMediaLruLimits({
            global: { __ST_IOS_THIN_CLIENT__: true, __ST_IOS_THIN_TIER__: 'ultra' },
            navigator: { userAgent: UA_IOS_PHONE, platform: 'iPhone', maxTouchPoints: 5 },
        });
        assert.equal(ultraLimits.maxEntries, 4);
        assert.equal(ultraLimits.maxBytes, 4 * 1024 * 1024);
        assert.equal(ultraLimits.maxDim, 768);

        const stdLimits = mediaMod.resolveMediaLruLimits({
            global: { __ST_IOS_THIN_CLIENT__: true, __ST_IOS_THIN_TIER__: 'standard' },
            navigator: { userAgent: UA_IOS_PHONE, platform: 'iPhone', maxTouchPoints: 5 },
        });
        assert.equal(stdLimits.maxEntries, 8);
        assert.equal(stdLimits.maxBytes, 8 * 1024 * 1024);
        assert.equal(stdLimits.maxDim, 1024);

        const pcLimits = mediaMod.resolveMediaLruLimits({
            global: {},
            navigator: { userAgent: UA_WINDOWS_PC, platform: 'Win32', maxTouchPoints: 0, deviceMemory: 16 },
        });
        assert.equal(pcLimits.maxEntries, 48);
        assert.equal(pcLimits.maxBytes, 64 * 1024 * 1024);

        // Runtime sweep in Ultra tightens LRU to 4 / 4 MB and downscales static image to <= 768px
        globalThis.__ST_IOS_THIN_CLIENT__ = true;
        globalThis.__ST_IOS_THIN_TIER__ = 'ultra';
        const rawB64 = Buffer.alloc(18000, 0x51).toString('base64');
        const dataUri = `data:image/png;base64,${rawB64}`;
        const attrs = new Map([['src', dataUri]]);
        const img = {
            decoding: '',
            complete: true,
            isConnected: true,
            naturalWidth: 2048,
            naturalHeight: 1024,
            dataset: /** @type {Record<string, string>} */ ({}),
            hasAttribute: (k) => attrs.has(k),
            getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
            setAttribute: (k, v) => attrs.set(k, String(v)),
            closest: () => null,
        };
        let drawnDims = null;
        const fakeCanvas = {
            width: 0,
            height: 0,
            getContext: () => ({ drawImage: (_im, _x, _y, w, h) => { drawnDims = { w, h }; } }),
            toBlob: (cb, mime) => cb(new Blob([new Uint8Array([9, 8, 7])], { type: mime || 'image/webp' })),
        };
        const fakeDoc = {
            createElement: (tag) => (tag === 'canvas' ? fakeCanvas : null),
            querySelectorAll: (sel) => (sel === 'img[data-st-v8-blob-key]' ? [img] : []),
        };
        const lru = new mediaMod.MediaBlobLru({ maxEntries: 20, maxBytes: 24 * 1024 * 1024, minBase64Chars: 64 });
        const converted = mediaMod.sweepChatMediaBlobs(/** @type {any} */ ({ querySelectorAll: () => [img] }), {
            lru,
            createUrl: () => 'blob:ultra-1',
            revokeUrl: () => {},
            applyLazyAttrs: false,
            doc: /** @type {any} */ (fakeDoc),
        });
        assert.equal(converted, 1);
        assert.equal(lru.maxEntries, 4, 'sweepChatMediaBlobs must tighten LRU maxEntries to 4 in Ultra');
        assert.equal(lru.maxBytes, 4 * 1024 * 1024, 'sweepChatMediaBlobs must tighten LRU maxBytes to 4 MB in Ultra');
        assert.deepEqual(drawnDims, { w: 768, h: 384 }, 'Ultra canvas downscale must cap maxDim to 768px');
    } finally {
        if (prevIos === undefined) delete globalThis.__ST_IOS_THIN_CLIENT__;
        else globalThis.__ST_IOS_THIN_CLIENT__ = prevIos;
        if (prevTier === undefined) delete globalThis.__ST_IOS_THIN_TIER__;
        else globalThis.__ST_IOS_THIN_TIER__ = prevTier;
    }
});

test('V14.2-4 st-v8-wi-engine Ultra tier: clamps setLimit(5000) to <= 800, Standard to <= 1500, PC keeps 5000', async () => {
    const { createWiRegexCacheController } = await import('../templates/st-v8-wi-engine.js');

    const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const prevLocal = globalThis.localStorage;
    const prevSession = globalThis.sessionStorage;
    resetThinGlobals();
    try {
        globalThis.localStorage = /** @type {any} */ (createMemoryStorage());
        globalThis.sessionStorage = /** @type {any} */ (createMemoryStorage());
        Object.defineProperty(globalThis, 'navigator', {
            configurable: true,
            value: { userAgent: UA_IOS_PHONE, platform: 'iPhone', maxTouchPoints: 5, hardwareConcurrency: 4 },
        });

        const ctrl = createWiRegexCacheController({
            parseRegexFromString: (raw) => {
                const m = String(raw).match(/^\/(.+)\/([a-z]*)$/);
                return m ? new RegExp(m[1], m[2]) : null;
            },
            escapeRegex: (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
            loadWorldInfo: async () => null,
        });

        for (let i = 0; i < 1200; i++) ctrl.getCachedWholeWordRegex(`word_${i}`);
        assert.equal(ctrl.api.getStats().size, 1200);

        globalThis.__ST_IOS_THIN_CLIENT__ = true;
        globalThis.__ST_IOS_THIN_TIER__ = 'ultra';
        const ultraRes = ctrl.api.setLimit(5000);
        assert.equal(ultraRes.applied, 800);
        assert.equal(ultraRes.clamped, true);
        assert.equal(ultraRes.maxSafe, 800);
        assert.equal(ctrl.api.getLimit(), 800);
        assert.equal(ctrl.api.getStats().size, 800);

        globalThis.__ST_IOS_THIN_TIER__ = 'standard';
        const stdRes = ctrl.api.setLimit(5000);
        assert.equal(stdRes.applied, 1500);
        assert.equal(stdRes.clamped, true);
        assert.equal(stdRes.maxSafe, 1500);

        delete globalThis.__ST_IOS_THIN_CLIENT__;
        delete globalThis.__ST_IOS_THIN_TIER__;
        Object.defineProperty(globalThis, 'navigator', {
            configurable: true,
            value: { userAgent: UA_WINDOWS_PC, platform: 'Win32', maxTouchPoints: 0, deviceMemory: 16, hardwareConcurrency: 8 },
        });
        const pcCtrl = createWiRegexCacheController({
            parseRegexFromString: () => null,
            escapeRegex: (s) => s,
            loadWorldInfo: async () => null,
        });
        const pcRes = pcCtrl.api.setLimit(5000);
        assert.equal(pcRes.applied, 5000);
        assert.equal(pcRes.clamped, false);
    } finally {
        resetThinGlobals();
        if (prevNavDesc) Object.defineProperty(globalThis, 'navigator', prevNavDesc);
        globalThis.localStorage = prevLocal;
        globalThis.sessionStorage = prevSession;
    }
});

test('V14.2-4 browser-doctor: reports iosThinTier and applies 2000/2 (Ultra), 2500/3 (Standard), 8000/8 (PC) thresholds', async () => {
    const bd = await import('../extensions/ST-SpeedBoost/browser-doctor.js');

    const prevIos = globalThis.__ST_IOS_THIN_CLIENT__;
    const prevTier = globalThis.__ST_IOS_THIN_TIER__;
    try {
        resetThinGlobals();
        const baseClean = {
            gpu: { supported: true, renderer: 'HW GPU', vendor: 'V', isSoftwareRenderer: false },
            css: { activeBlurTargets: [], chatMaskImage: false, fixedBgTargets: [], mesTextShadow: false, rootFlags: { smoothGpu: true, cvAuto: true, v9Compat: false } },
            exts: { extensions: [], totalCount: 0, hasPipelineProfiler: false, hasMoonlitTheme: false },
            prefs: { smoothGpuBoost: true, contentVisibility: true, v9CompatMode: false },
            perf: { idle: { fps: 60 }, scroll: { fps: 60, p95Ms: 16 }, loafEntries: [] },
        };

        // Ultra: 1999 / 1 -> ok; 2000 / 2 -> both warn
        const ultraOk = bd.evaluateBrowserDoctorReport({
            ...baseClean,
            dom: { domCount: 1999, renderedMes: 10, iframeActive: 1, iframeTotal: 1 },
            runtime: { iosThinActive: true, iosThinTier: 'ultra' },
        });
        assert.equal(ultraOk.iosThinTier, 'ultra');
        assert.equal(ultraOk.metrics.runtime.iosThinTier, 'ultra');
        assert.equal(ultraOk.findings.length, 0);

        const ultraWarn = bd.evaluateBrowserDoctorReport({
            ...baseClean,
            dom: { domCount: 2000, renderedMes: 10, iframeActive: 2, iframeTotal: 2 },
            runtime: { iosThinActive: true, iosThinTier: 'ultra' },
        });
        assert.equal(ultraWarn.iosThinTier, 'ultra');
        assert.ok(ultraWarn.findings.some((f) => f.code === 'EXCESSIVE_IFRAMES'));
        assert.ok(ultraWarn.findings.some((f) => f.code === 'SHORT_CHAT_HEAVY_DOM' || f.code === 'HEAVY_DOM_MOBILE'));
        const ultraTxt = bd.formatBrowserDoctorText(ultraWarn);
        const ultraHtml = bd.renderBrowserDoctorHtml(ultraWarn);
        assert.match(ultraTxt, /ultra/i);
        assert.match(ultraHtml, /ultra/i);

        // Standard: 2499 / 2 -> ok; 2500 / 3 -> both warn
        const stdOk = bd.evaluateBrowserDoctorReport({
            ...baseClean,
            dom: { domCount: 2499, renderedMes: 10, iframeActive: 2, iframeTotal: 2 },
            runtime: { iosThinActive: true, iosThinTier: 'standard' },
        });
        assert.equal(stdOk.iosThinTier, 'standard');
        assert.equal(stdOk.findings.length, 0);

        const stdWarn = bd.evaluateBrowserDoctorReport({
            ...baseClean,
            dom: { domCount: 2500, renderedMes: 10, iframeActive: 3, iframeTotal: 3 },
            runtime: { iosThinActive: true, iosThinTier: 'standard' },
        });
        assert.ok(stdWarn.findings.some((f) => f.code === 'EXCESSIVE_IFRAMES'));
        assert.ok(stdWarn.findings.some((f) => f.code === 'SHORT_CHAT_HEAVY_DOM' || f.code === 'HEAVY_DOM_MOBILE'));

        // PC ('off'): 7999 / 7 -> ok; 8000 / 8 -> both warn
        const pcOk = bd.evaluateBrowserDoctorReport({
            ...baseClean,
            dom: { domCount: 7999, renderedMes: 10, iframeActive: 7, iframeTotal: 7 },
            runtime: { iosThinActive: false, iosThinTier: 'off' },
        });
        assert.equal(pcOk.iosThinTier, 'off');
        assert.equal(pcOk.findings.length, 0);

        const pcWarn = bd.evaluateBrowserDoctorReport({
            ...baseClean,
            dom: { domCount: 8000, renderedMes: 10, iframeActive: 8, iframeTotal: 8 },
            runtime: { iosThinActive: false, iosThinTier: 'off' },
        });
        assert.ok(pcWarn.findings.some((f) => f.code === 'EXCESSIVE_IFRAMES'));
        assert.ok(pcWarn.findings.some((f) => f.code === 'SHORT_CHAT_HEAVY_DOM'));
    } finally {
        if (prevIos === undefined) delete globalThis.__ST_IOS_THIN_CLIENT__;
        else globalThis.__ST_IOS_THIN_CLIENT__ = prevIos;
        if (prevTier === undefined) delete globalThis.__ST_IOS_THIN_TIER__;
        else globalThis.__ST_IOS_THIN_TIER__ = prevTier;
    }
});

test('V14.2-4 drawer-ui: renders 4 Vietnamese options, normalizes legacy on -> standard, syncs Ultra w=640 & 800 WI cap strictly via localStorage', async () => {
    const { createDrawerUi } = await import('../extensions/ST-SpeedBoost/drawer-ui.js');
    const drawerSrc = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/drawer-ui.js'), 'utf8');

    assert.match(drawerSrc, /value="auto"/);
    assert.match(drawerSrc, /value="standard"/);
    assert.match(drawerSrc, /value="ultra"/);
    assert.match(drawerSrc, /value="off"/);
    assert.match(drawerSrc, /Tự động \(Khuyên dùng\)/);
    assert.match(drawerSrc, /Di động Tiêu chuẩn \(Standard\)/);
    assert.match(drawerSrc, /Di động Siêu nhẹ 2–3 GB RAM \(Ultra\)/);
    assert.match(drawerSrc, /Tắt \(Mặc định PC\)/);

    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevStorage = globalThis.localStorage;
    const prevThinCtrl = globalThis.__ST_IOS_THIN_CONTROLLER__;
    const prevIos = globalThis.__ST_IOS_THIN_CLIENT__;
    const prevTier = globalThis.__ST_IOS_THIN_TIER__;

    try {
        resetThinGlobals();
        let saveSettingsCalls = 0;
        const extSettings = { untouched: true };
        const puSettings = { chat_truncation: 50 };
        const localStore = new Map();
        const prefs = { iosThinClient: 'on', displayImageProxy: 'auto', wiRegexCacheMax: 5000, offscreenDehydration: true, lazyIframes: true };
        const listenersById = new Map();
        const bgEl = {
            id: 'bg1',
            style: { backgroundImage: 'url("/backgrounds/castle.png")' },
            dataset: /** @type {Record<string, string>} */ ({}),
        };
        const selectEl = {
            id: 'st_sb_ios_thin_mode',
            value: 'auto',
            addEventListener(type, fn) { listenersById.set(`st_sb_ios_thin_mode:${type}`, fn); },
        };
        const hintEl = { id: 'st_sb_ios_thin_hint', textContent: '' };
        const fakeMount = { children: [], appendChild(el) { this.children.push(el); } };
        const wiLimitCalls = [];
        const setModeCalls = [];

        globalThis.document = /** @type {any} */ ({
            documentElement: { classList: makeClassList([]) },
            getElementById(id) {
                if (id === 'extensions_settings2') return fakeMount;
                if (id === 'st_sb_ios_thin_mode') return selectEl;
                if (id === 'st_sb_ios_thin_hint') return hintEl;
                if (id === 'bg1') return bgEl;
                return null;
            },
            createElement() {
                return { id: '', className: '', innerHTML: '', style: {}, appendChild() {}, querySelector: () => null };
            },
            querySelector: () => null,
            querySelectorAll: () => [],
        });
        globalThis.window = /** @type {any} */ ({
            addEventListener() {},
            location: { hostname: '127.0.0.1' },
            __ST_WI_REGEX_CACHE__: {
                setLimit(n) { wiLimitCalls.push(n); },
            },
            SillyTavern: {
                getContext: () => ({
                    extensionSettings: extSettings,
                    powerUserSettings: puSettings,
                    saveSettingsDebounced() { saveSettingsCalls++; },
                }),
            },
        });
        globalThis.localStorage = /** @type {any} */ ({
            getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
            setItem: (k, v) => { localStore.set(k, String(v)); },
        });
        globalThis.__ST_IOS_THIN_CONTROLLER__ = {
            setMode(m) {
                setModeCalls.push(m);
                if (m === 'ultra') {
                    globalThis.__ST_IOS_THIN_CLIENT__ = true;
                    globalThis.__ST_IOS_THIN_TIER__ = 'ultra';
                } else if (m === 'standard' || m === 'on') {
                    globalThis.__ST_IOS_THIN_CLIENT__ = true;
                    globalThis.__ST_IOS_THIN_TIER__ = 'standard';
                } else {
                    delete globalThis.__ST_IOS_THIN_CLIENT__;
                    globalThis.__ST_IOS_THIN_TIER__ = 'off';
                }
            },
        };

        const ui = createDrawerUi({
            prefs,
            stats: {},
            env: { isMobileUa: false, hostRamCacheKey: 'k' },
            hostRam: {
                detectWiCacheHardware: () => ({ tier: 'PC', recommended: 5000, maxSafe: 25000, heapLimitMB: 4096 }),
                getHostRamGB: () => null,
                setHostRamGB() {},
                getServerRam: () => null,
                setServerRam() {},
            },
            forensics: { getReport: () => null, clearReport() {}, formatLine: () => '' },
            actions: {
                savePrefs: () => { localStore.set('st_speedboost_prefs_v2', JSON.stringify(prefs)); },
                applyCssModes() {},
                syncPerfHud() {},
                syncV9CompatMode() {},
                syncRegexEditorObserver() {},
                syncLazyIframeObservers() {},
                syncOffscreenDehydration() {},
                syncStreamSteadyRead() {},
                installFreeCropHook() {},
                syncMobileWorldSelect2() {},
                setUltraLiteMode() {},
                updateStatsUi() {},
            },
        });

        assert.equal(ui.mountNativeDrawer(), true);
        // Legacy stored 'on' must sync UI select to 'standard'
        assert.equal(selectEl.value, 'standard');

        const onChange = listenersById.get('st_sb_ios_thin_mode:change');
        assert.equal(typeof onChange, 'function');

        selectEl.value = 'ultra';
        onChange({ currentTarget: selectEl });
        assert.equal(prefs.iosThinClient, 'ultra');
        assert.deepEqual(setModeCalls, ['ultra']);
        assert.equal(JSON.parse(localStore.get('st_speedboost_prefs_v2')).iosThinClient, 'ultra');
        assert.equal(bgEl.style.backgroundImage, 'url("/api/plugins/st-lagfix-server/img-proxy?src=%2Fbackgrounds%2Fcastle.png&w=640")');
        assert.equal(wiLimitCalls[wiLimitCalls.length - 1], 800);
        assert.equal(saveSettingsCalls, 0);
        assert.deepEqual(extSettings, { untouched: true });
        assert.deepEqual(puSettings, { chat_truncation: 50 });

        selectEl.value = 'standard';
        onChange({ currentTarget: selectEl });
        assert.equal(prefs.iosThinClient, 'standard');
        assert.equal(bgEl.style.backgroundImage, 'url("/api/plugins/st-lagfix-server/img-proxy?src=%2Fbackgrounds%2Fcastle.png&w=960")');
        assert.equal(wiLimitCalls[wiLimitCalls.length - 1], 1500);
        assert.equal(saveSettingsCalls, 0);
    } finally {
        if (prevIos === undefined) delete globalThis.__ST_IOS_THIN_CLIENT__;
        else globalThis.__ST_IOS_THIN_CLIENT__ = prevIos;
        if (prevTier === undefined) delete globalThis.__ST_IOS_THIN_TIER__;
        else globalThis.__ST_IOS_THIN_TIER__ = prevTier;
        if (prevThinCtrl === undefined) delete globalThis.__ST_IOS_THIN_CONTROLLER__;
        else globalThis.__ST_IOS_THIN_CONTROLLER__ = prevThinCtrl;
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.localStorage = prevStorage;
    }
});

test('V14.2-4 invariants: ST_GLOBAL_KEYS + globals.d.ts registration, line budgets & standalone isolation', async () => {
    const { ST_GLOBAL_KEYS } = await import('../modules/shared-constants.mjs');
    assert.equal(ST_GLOBAL_KEYS.IOS_THIN_TIER, '__ST_IOS_THIN_TIER__');

    const dts = fs.readFileSync(path.join(REPO_ROOT, 'types/globals.d.ts'), 'utf8');
    assert.match(dts, /__ST_IOS_THIN_TIER__\?:\s*'off'\s*\|\s*'standard'\s*\|\s*'ultra'/);
    assert.match(dts, /declare var __ST_IOS_THIN_TIER__:\s*'off'\s*\|\s*'standard'\s*\|\s*'ultra'\s*\|\s*undefined/);

    const indexLines = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    const patcherLines = fs.readFileSync(path.join(REPO_ROOT, 'modules/patcher.mjs'), 'utf8').split(/\r?\n/).length;
    assert.ok(indexLines < 650, `index.js must stay < 650 lines (got ${indexLines})`);
    assert.ok(patcherLines < 600, `patcher.mjs must stay < 600 lines (got ${patcherLines})`);

    const standalonePaths = [
        'extensions/ST-SpeedBoost/ios-thin-client.js',
        'extensions/ST-SpeedBoost/chat-viewport.js',
        'extensions/ST-SpeedBoost/browser-doctor.js',
        'extensions/ST-SpeedBoost/drawer-ui.js',
        'templates/st-v8-media-lru.js',
        'templates/st-v8-wi-engine.js',
    ];
    const forbiddenRe = /(?:import|from)\s+['"`][^'"`]*(?:modules\/|shared-constants\.mjs)/;
    for (const rel of standalonePaths) {
        const src = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
        assert.equal(forbiddenRe.test(src), false, `${rel} must never import modules/* or shared-constants.mjs`);
    }
});

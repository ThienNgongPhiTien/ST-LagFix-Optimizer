// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));

const UA_IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const UA_IPHONE_CRIOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.134 Mobile/15E148 Safari/604.1';
const UA_IPHONE_EDGIOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) EdgiOS/131.0.2903.50 Mobile/15E148 Safari/604.1';
const UA_IPADOS_DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const UA_WINDOWS_PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const UA_LINUX_PC = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const UA_ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 15; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36';

function createMemoryStorage({ throwQuota = false } = {}) {
    const map = new Map();
    return {
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => {
            if (throwQuota) {
                const err = new Error('QuotaExceededError');
                err.name = 'QuotaExceededError';
                throw err;
            }
            map.set(String(k), String(v));
        },
        removeItem: (k) => { map.delete(k); },
        clear: () => { map.clear(); },
        _map: map,
    };
}

function createClassList(initial = []) {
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

function makeTestImg(src, { chatu8 = false, w = 2048, h = 1536 } = {}) {
    const attrs = new Map([['src', src]]);
    const ds = chatu8 ? { fullSrc: src } : {};
    return {
        decoding: '',
        complete: true,
        isConnected: true,
        naturalWidth: w,
        naturalHeight: h,
        dataset: ds,
        hasAttribute: (k) => (chatu8 && k === 'data-full-src') || attrs.has(k),
        getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
        setAttribute: (k, v) => attrs.set(k, String(v)),
        closest: () => null,
    };
}

function makePngChunk(t, len) {
    const b = Buffer.alloc(12 + len);
    b.writeUInt32BE(len, 0);
    b.write(t, 4, 4, 'latin1');
    return b;
}

function isCaptureOpt(opts) {
    return opts === true || Boolean(opts && typeof opts === 'object' && opts.capture);
}

function createEventBus() {
    /** @type {Map<string, Set<{ fn: Function, once: boolean }>>} */
    const captureMap = new Map();
    /** @type {Map<string, Set<{ fn: Function, once: boolean }>>} */
    const bubbleMap = new Map();
    let totalAdded = 0;

    const getBucket = (type, capture) => {
        const targetMap = capture ? captureMap : bubbleMap;
        if (!targetMap.has(type)) targetMap.set(type, new Set());
        return targetMap.get(type);
    };

    const runBucket = (type, capture, payload) => {
        const bucket = (capture ? captureMap : bubbleMap).get(type);
        if (!bucket) return;
        const snapshot = Array.from(bucket);
        for (const rec of snapshot) {
            if (rec.once) bucket.delete(rec);
            rec.fn(payload);
        }
    };

    return {
        addEventListener(type, fn, opts) {
            totalAdded++;
            const capture = isCaptureOpt(opts);
            const once = Boolean(opts && typeof opts === 'object' && opts.once);
            getBucket(type, capture)?.add({ fn, once });
        },
        removeEventListener(type, fn, opts) {
            const capture = isCaptureOpt(opts);
            const bucket = (capture ? captureMap : bubbleMap).get(type);
            if (!bucket) return;
            for (const rec of Array.from(bucket)) {
                if (rec.fn === fn) bucket.delete(rec);
            }
        },
        dispatchEvent(ev) {
            const type = typeof ev === 'string' ? ev : ev?.type;
            const payload = typeof ev === 'string' ? { type } : ev;
            runBucket(type, true, payload);
            runBucket(type, false, payload);
            return true;
        },
        async dispatchWithMicrotaskGap(ev) {
            const type = typeof ev === 'string' ? ev : ev?.type;
            const payload = typeof ev === 'string' ? { type } : ev;
            runBucket(type, true, payload);
            await Promise.resolve();
            runBucket(type, false, payload);
            return true;
        },
        dispatchCaptureOnly(ev) {
            const type = typeof ev === 'string' ? ev : ev?.type;
            const payload = typeof ev === 'string' ? { type } : ev;
            runBucket(type, true, payload);
            return true;
        },
        getAddedCount: () => totalAdded,
    };
}

function createStrictWebKitEnv({
    userAgent = UA_IPHONE_SAFARI,
    platform = 'iPhone',
    maxTouchPoints = 5,
    hostname = '192.168.1.42',
    isSecureContext = false,
    innerHeight = 844,
    vvHeight = 844,
    chatTruncation = 0,
    chatId = 'chat-hero-1',
    avatar = 'hero.png',
    throwQuota = false,
} = {}) {
    const storage = createMemoryStorage({ throwQuota });
    const sessionStore = createMemoryStorage();
    const cssProps = new Map();
    const docBus = createEventBus();
    const winBus = createEventBus();
    const vvBus = createEventBus();
    const stEventListeners = new Map();

    const textareaEvents = [];
    const textarea = {
        id: 'send_textarea',
        value: '',
        dispatchEvent(ev) {
            textareaEvents.push(ev?.type || '');
            return true;
        },
    };

    const chatEl = {
        id: 'chat',
        scrollTop: 230,
        getBoundingClientRect: () => ({ top: 50, bottom: 750, height: 700 }),
        querySelectorAll: (sel) => (sel === '.mes' ? mesList : []),
        querySelector: (sel) => {
            const m = String(sel).match(/\[mesid="([^"]+)"\]/);
            if (!m) return null;
            return mesList.find((el) => el.getAttribute('mesid') === m[1]) || null;
        },
    };

    const mesList = [
        {
            getAttribute: (k) => (k === 'mesid' ? '10' : null),
            getBoundingClientRect: () => ({ top: 50 + 0 - chatEl.scrollTop, bottom: 50 + 160 - chatEl.scrollTop, height: 160 }),
            offsetTop: 0,
        },
        {
            getAttribute: (k) => (k === 'mesid' ? '11' : null),
            getBoundingClientRect: () => ({ top: 50 + 200 - chatEl.scrollTop, bottom: 50 + 400 - chatEl.scrollTop, height: 200 }),
            offsetTop: 200,
        },
        {
            getAttribute: (k) => (k === 'mesid' ? '12' : null),
            getBoundingClientRect: () => ({ top: 50 + 410 - chatEl.scrollTop, bottom: 50 + 610 - chatEl.scrollTop, height: 200 }),
            offsetTop: 410,
        },
    ];

    const showMoreBtn = {
        id: 'show_more_messages',
        closest: (sel) => (sel === '#show_more_messages' ? showMoreBtn : null),
    };

    const docEl = {
        classList: createClassList(),
        scrollTop: 0,
        style: {
            setProperty: (k, v) => cssProps.set(k, String(v)),
            getPropertyValue: (k) => cssProps.get(k) || '',
            removeProperty: (k) => { cssProps.delete(k); },
        },
    };

    const body = {
        classList: createClassList(),
        scrollTop: 0,
    };

    const doc = {
        documentElement: docEl,
        body,
        visibilityState: 'visible',
        getElementById: (id) => {
            if (id === 'send_textarea') return textarea;
            if (id === 'chat') return chatEl;
            if (id === 'show_more_messages') return showMoreBtn;
            return null;
        },
        addEventListener: docBus.addEventListener.bind(docBus),
        removeEventListener: docBus.removeEventListener.bind(docBus),
        dispatchEvent: docBus.dispatchEvent.bind(docBus),
        dispatchWithMicrotaskGap: docBus.dispatchWithMicrotaskGap.bind(docBus),
        dispatchCaptureOnly: docBus.dispatchCaptureOnly.bind(docBus),
    };

    const visualViewport = {
        height: vvHeight,
        addEventListener: vvBus.addEventListener.bind(vvBus),
        removeEventListener: vvBus.removeEventListener.bind(vvBus),
        dispatchEvent: vvBus.dispatchEvent.bind(vvBus),
    };

    const nav = {
        userAgent,
        platform,
        maxTouchPoints,
        deviceMemory: undefined,
        locks: undefined,
        serviceWorker: undefined,
    };

    const loc = { hostname };

    let saveSettingsCalls = 0;
    const powerUserSettings = {
        chat_truncation: chatTruncation,
        fast_ui_mode: false,
        blur_strength: 10,
    };
    const extensionSettings = {
        existingFlag: true,
    };
    let stEventBoundCount = 0;
    const eventSource = {
        on(ev, fn) {
            stEventBoundCount++;
            if (!stEventListeners.has(ev)) stEventListeners.set(ev, new Set());
            stEventListeners.get(ev).add(fn);
        },
        off(ev, fn) {
            stEventListeners.get(ev)?.delete(fn);
        },
        emit(ev, ...args) {
            const handlers = Array.from(stEventListeners.get(ev) || []);
            for (const fn of handlers) fn(...args);
        },
    };
    const eventTypes = {
        CHAT_LOADED: 'chat_loaded',
        CHAT_CHANGED: 'chat_id_changed',
        MESSAGE_SENT: 'message_sent',
    };

    const stContext = {
        chatId,
        characterId: 0,
        characters: [{ avatar }],
        powerUserSettings,
        extensionSettings,
        eventSource,
        eventTypes,
        saveSettingsDebounced() {
            saveSettingsCalls++;
        },
    };

    const win = {
        isSecureContext,
        innerHeight,
        devicePixelRatio: 3,
        navigator: nav,
        location: loc,
        document: doc,
        visualViewport,
        localStorage: storage,
        sessionStorage: sessionStore,
        performance: { memory: undefined },
        PerformanceObserver: { supportedEntryTypes: [] },
        Event: globalThis.Event,
        requestAnimationFrame: (cb) => { cb(16); return 1; },
        cancelAnimationFrame: () => {},
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
        addEventListener: winBus.addEventListener.bind(winBus),
        removeEventListener: winBus.removeEventListener.bind(winBus),
        dispatchEvent: winBus.dispatchEvent.bind(winBus),
        SillyTavern: { getContext: () => stContext },
    };

    return {
        win,
        doc,
        nav,
        loc,
        storage,
        sessionStore,
        docEl,
        body,
        chatEl,
        textarea,
        textareaEvents,
        showMoreBtn,
        visualViewport,
        cssProps,
        powerUserSettings,
        extensionSettings,
        eventSource,
        eventTypes,
        getSaveSettingsCalls: () => saveSettingsCalls,
        getListenerCounts: () => ({
            doc: docBus.getAddedCount(),
            win: winBus.getAddedCount(),
            vv: vvBus.getAddedCount(),
            st: stEventBoundCount,
        }),
    };
}

function resetIosGlobals() {
    delete globalThis.__ST_IOS_THIN_CLIENT__;
    delete globalThis.__ST_V12_DISABLE_TOKEN_WORKER__;
    delete globalThis.__ST_V12_DISABLE_COMPUTE_WORKER__;
    delete globalThis.__ST_LOCAL_CHAT_TRUNCATION__;
    delete globalThis.__ST_IOS_EMERGENCY_TRIM__;
    delete globalThis.__ST_IOS_THIN_CONTROLLER__;
    delete globalThis.__ST_WI_REGEX_CACHE__;
}

test('V14.1-7 profile detection: detects iPhone Safari/CriOS/EdgiOS and iPadOS desktop-UA, rejects Windows/Linux/Android', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/ios-thin-client.js');

    assert.equal(mod.isLoopbackHostname('127.0.0.1'), true);
    assert.equal(mod.isLoopbackHostname('localhost'), true);
    assert.equal(mod.isLoopbackHostname('::1'), true);
    assert.equal(mod.isLoopbackHostname('[::1]'), true);
    assert.equal(mod.isLoopbackHostname('192.168.1.42'), false);
    assert.equal(mod.isLoopbackHostname(''), false);

    const safari = mod.detectClientProfile(
        { isSecureContext: false },
        { userAgent: UA_IPHONE_SAFARI, platform: 'iPhone', maxTouchPoints: 5 },
        { hostname: '192.168.1.42' },
    );
    assert.deepEqual(
        {
            isIOS: safari.isIOS,
            isAndroid: safari.isAndroid,
            isMobileOrTablet: safari.isMobileOrTablet,
            isLan: safari.isLan,
            isSecure: safari.isSecure,
            isJetsamConstrained: safari.isJetsamConstrained,
        },
        {
            isIOS: true,
            isAndroid: false,
            isMobileOrTablet: true,
            isLan: true,
            isSecure: false,
            isJetsamConstrained: true,
        },
    );

    const crios = mod.detectClientProfile(
        { isSecureContext: false },
        { userAgent: UA_IPHONE_CRIOS, platform: 'iPhone', maxTouchPoints: 5 },
        { hostname: '192.168.1.42' },
    );
    assert.equal(crios.isIOS, true);
    assert.equal(crios.isJetsamConstrained, true);

    const edgios = mod.detectClientProfile(
        { isSecureContext: false },
        { userAgent: UA_IPHONE_EDGIOS, platform: 'iPhone', maxTouchPoints: 5 },
        { hostname: '192.168.1.42' },
    );
    assert.equal(edgios.isIOS, true);

    const ipados = mod.detectClientProfile(
        { isSecureContext: false },
        { userAgent: UA_IPADOS_DESKTOP, platform: 'MacIntel', maxTouchPoints: 5 },
        { hostname: '192.168.1.42' },
    );
    assert.equal(ipados.isIOS, true);
    assert.equal(ipados.isMobileOrTablet, true);
    assert.equal(ipados.isJetsamConstrained, true);

    const macDesktop = mod.detectClientProfile(
        { isSecureContext: true },
        { userAgent: UA_IPADOS_DESKTOP, platform: 'MacIntel', maxTouchPoints: 0 },
        { hostname: '127.0.0.1' },
    );
    assert.equal(macDesktop.isIOS, false);
    assert.equal(macDesktop.isLan, false);

    const winPc = mod.detectClientProfile(
        { isSecureContext: true },
        { userAgent: UA_WINDOWS_PC, platform: 'Win32', maxTouchPoints: 0 },
        { hostname: '127.0.0.1' },
    );
    assert.equal(winPc.isIOS, false);
    assert.equal(winPc.isAndroid, false);
    assert.equal(winPc.isMobileOrTablet, false);
    assert.equal(winPc.isLan, false);

    const linuxPc = mod.detectClientProfile(
        { isSecureContext: true },
        { userAgent: UA_LINUX_PC, platform: 'Linux x86_64', maxTouchPoints: 0 },
        { hostname: 'localhost' },
    );
    assert.equal(linuxPc.isIOS, false);

    const android = mod.detectClientProfile(
        { isSecureContext: false },
        { userAgent: UA_ANDROID_CHROME, platform: 'Linux armv8l', maxTouchPoints: 5 },
        { hostname: '192.168.1.42' },
    );
    assert.equal(android.isIOS, false);
    assert.equal(android.isAndroid, true);
    assert.equal(android.isMobileOrTablet, true);
    assert.equal(android.isJetsamConstrained, false);
});

test('V14.1-7 activation & isolation: auto activates on iOS/iPadOS, stays OFF on PC without clobbering globals, never mutates settings.json', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/ios-thin-client.js');

    resetIosGlobals();
    try {
        // 1. Desktop PC stays OFF in auto mode and never clobbers explicit external flags
        globalThis.__ST_V12_DISABLE_COMPUTE_WORKER__ = true;
        const pcEnv = createStrictWebKitEnv({
            userAgent: UA_WINDOWS_PC,
            platform: 'Win32',
            maxTouchPoints: 0,
            hostname: '127.0.0.1',
            isSecureContext: true,
        });
        const pcPrefs = { iosThinClient: 'auto' };
        const pcCtrl = mod.initIosThinClient({
            getPrefs: () => pcPrefs,
            setPrefs: (next) => Object.assign(pcPrefs, next),
            win: /** @type {any} */ (pcEnv.win),
            doc: /** @type {any} */ (pcEnv.doc),
            nav: /** @type {any} */ (pcEnv.nav),
            loc: /** @type {any} */ (pcEnv.loc),
            storage: /** @type {any} */ (pcEnv.storage),
        });
        assert.equal(pcCtrl.active, false);
        assert.equal(globalThis.__ST_IOS_THIN_CLIENT__, undefined);
        assert.equal(globalThis.__ST_LOCAL_CHAT_TRUNCATION__, undefined);
        assert.equal(globalThis.__ST_V12_DISABLE_COMPUTE_WORKER__, true, 'must not clobber explicit PC disable flag');
        assert.equal(pcEnv.docEl.classList.contains('st-ios-jetsam-guard'), false);
        assert.equal(pcEnv.getSaveSettingsCalls(), 0);
        assert.deepEqual(
            pcEnv.getListenerCounts(),
            { doc: 0, win: 0, vv: 0, st: 0 },
            'PC desktop (active=false, isIOS=false) must bind ZERO automatic listeners on boot',
        );

        // PC desktop performs ZERO localStorage recovery writes/restores on input, visibilitychange, pagehide & CHAT_LOADED
        pcEnv.textarea.value = 'PC typing draft';
        pcEnv.doc.dispatchEvent({ type: 'input', target: pcEnv.textarea });
        pcEnv.doc.visibilityState = 'hidden';
        pcEnv.doc.dispatchEvent('visibilitychange');
        pcEnv.win.dispatchEvent('pagehide');
        assert.equal(pcEnv.storage.getItem(mod.IOS_RECOVERY_STORAGE_KEY), null, 'PC desktop must not write recovery storage');
        pcEnv.storage.setItem(mod.IOS_RECOVERY_STORAGE_KEY, JSON.stringify({
            chatKey: 'chat-hero-1',
            avatar: 'hero.png',
            draft: 'stale-ios-draft',
            mesid: '11',
            mesOffsetPx: 30,
            ts: Date.now(),
        }));
        pcEnv.textarea.value = '';
        pcEnv.eventSource.emit(pcEnv.eventTypes.CHAT_LOADED);
        assert.equal(pcEnv.textarea.value, '', 'PC desktop must not auto-restore recovery on CHAT_LOADED');

        // Lazy attach on setMode('on') and clean detach on setMode('off') for non-iOS device
        pcEnv.storage.removeItem(mod.IOS_RECOVERY_STORAGE_KEY);
        pcCtrl.setMode('on');
        assert.equal(pcCtrl.active, true);
        assert.ok(pcEnv.getListenerCounts().doc > 0, 'setMode(on) must bind runtime listeners');
        pcEnv.textarea.value = 'Manual thin-mode draft';
        pcEnv.doc.visibilityState = 'hidden';
        pcEnv.doc.dispatchEvent('visibilitychange');
        assert.ok(pcEnv.storage.getItem(mod.IOS_RECOVERY_STORAGE_KEY), 'active thin-mode saves recovery on hidden');
        pcCtrl.setMode('off');
        assert.equal(pcCtrl.active, false);
        pcEnv.storage.removeItem(mod.IOS_RECOVERY_STORAGE_KEY);
        pcEnv.doc.dispatchEvent('visibilitychange');
        assert.equal(pcEnv.storage.getItem(mod.IOS_RECOVERY_STORAGE_KEY), null, 'setMode(off) on non-iOS must detach runtime listeners');
        pcCtrl.destroy();

        // 2. iPadOS activates in auto mode, sets all 4 globals + class + WI cache cap, zero ST settings mutation
        resetIosGlobals();
        let wiCapApplied = null;
        globalThis.__ST_WI_REGEX_CACHE__ = {
            setMaxEntries(n) { wiCapApplied = n; },
        };
        const ipadEnv = createStrictWebKitEnv({
            userAgent: UA_IPADOS_DESKTOP,
            platform: 'MacIntel',
            maxTouchPoints: 5,
            hostname: '192.168.1.42',
            chatTruncation: 0,
        });
        const puBefore = structuredClone(ipadEnv.powerUserSettings);
        const esBefore = structuredClone(ipadEnv.extensionSettings);
        const ipadPrefs = { iosThinClient: 'auto' };
        const ipadCtrl = mod.initIosThinClient({
            getPrefs: () => ipadPrefs,
            setPrefs: (next) => Object.assign(ipadPrefs, next),
            win: /** @type {any} */ (ipadEnv.win),
            doc: /** @type {any} */ (ipadEnv.doc),
            nav: /** @type {any} */ (ipadEnv.nav),
            loc: /** @type {any} */ (ipadEnv.loc),
            storage: /** @type {any} */ (ipadEnv.storage),
        });
        assert.equal(ipadCtrl.active, true);
        assert.equal(globalThis.__ST_IOS_THIN_CLIENT__, true);
        assert.equal(globalThis.__ST_V12_DISABLE_TOKEN_WORKER__, true);
        assert.equal(globalThis.__ST_V12_DISABLE_COMPUTE_WORKER__, true);
        assert.equal(globalThis.__ST_LOCAL_CHAT_TRUNCATION__, 16);
        assert.equal(ipadEnv.docEl.classList.contains('st-ios-jetsam-guard'), true);
        assert.equal(wiCapApplied, 1500);
        assert.deepEqual(ipadEnv.powerUserSettings, puBefore);
        assert.deepEqual(ipadEnv.extensionSettings, esBefore);
        assert.equal(ipadEnv.getSaveSettingsCalls(), 0);

        // 3. Task 6 awareness hook: #show_more_messages stays clamped across microtask flush between capture & bubble, then restores to 0
        let observedDuringBubble = null;
        ipadEnv.doc.addEventListener('click', () => {
            observedDuringBubble = ipadEnv.powerUserSettings.chat_truncation;
        });
        await ipadEnv.doc.dispatchWithMicrotaskGap({ type: 'click', target: ipadEnv.showMoreBtn });
        assert.equal(observedDuringBubble, 16, '#show_more_messages bubble listener must still see bounded local chunk after microtask flush');
        assert.equal(ipadEnv.powerUserSettings.chat_truncation, 0, 'chat_truncation must restore to 0 after bubble phase');
        assert.equal(ipadEnv.getSaveSettingsCalls(), 0, 'must never call saveSettingsDebounced');

        // Also restores via setTimeout(0) fallback when a target listener stops propagation before bubble
        ipadEnv.doc.dispatchCaptureOnly({ type: 'click', target: ipadEnv.showMoreBtn });
        assert.equal(ipadEnv.powerUserSettings.chat_truncation, 16);
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(ipadEnv.powerUserSettings.chat_truncation, 0, 'chat_truncation must restore via setTimeout(0) fallback when propagation stops');
        assert.equal(ipadEnv.getSaveSettingsCalls(), 0);

        // 4. Switching mode to off restores globals and removes class cleanly
        ipadCtrl.setMode('off');
        assert.equal(ipadCtrl.active, false);
        assert.equal(ipadPrefs.iosThinClient, 'off');
        assert.equal(globalThis.__ST_IOS_THIN_CLIENT__, undefined);
        assert.equal(ipadEnv.docEl.classList.contains('st-ios-jetsam-guard'), false);
        assert.equal(ipadEnv.getSaveSettingsCalls(), 0);
        ipadCtrl.destroy();
    } finally {
        resetIosGlobals();
    }
});

test('V14.1-7 server-ram-panel LAN guard: ignores PC host_ram_gb for client cache on LAN, applies on loopback', async () => {
    const { createServerRamPanelController } = await import('../extensions/ST-SpeedBoost/server-ram-panel.js');
    const origFetch = globalThis.fetch;
    const origPluginAvail = globalThis.__ST_V10_PLUGIN_AVAIL__;
    try {
        globalThis.__ST_V10_PLUGIN_AVAIL__ = true;
        globalThis.fetch = /** @type {any} */ (async () => ({
            ok: true,
            status: 200,
            headers: { get: () => 'application/json' },
            json: async () => ({
                host_ram_gb: 32,
                server_rss_mb: 480,
                server_budget_mb: 6144,
                server_runtime: 'Node.js',
            }),
        }));

        // LAN client (192.168.1.42)
        const lanStorage = createMemoryStorage();
        let lanHostRamCalls = 0;
        let lanWiRamCalls = 0;
        let lanServerRam = null;
        const lanWin = {
            location: { hostname: '192.168.1.42' },
            __ST_WI_REGEX_CACHE__: {
                setHostRamGB() { lanWiRamCalls++; },
            },
        };
        const lanCtrl = createServerRamPanelController(/** @type {any} */ ({
            isMobileUa: true,
            hostRamCacheKey: 'st_speedboost_host_ram_gb',
            getDetectedHostRamGB: () => null,
            setDetectedHostRamGB: () => { lanHostRamCalls++; },
            getDetectedServerRam: () => lanServerRam,
            setDetectedServerRam: (srv) => { lanServerRam = srv; },
            hostname: '192.168.1.42',
            targetWindow: lanWin,
            targetStorage: lanStorage,
        }));
        await lanCtrl.syncHostRam();
        assert.equal(lanStorage.getItem('st_speedboost_host_ram_gb'), null, 'LAN client must not persist PC host_ram_gb');
        assert.equal(lanHostRamCalls, 0, 'LAN client must not override detectedHostRamGB');
        assert.equal(lanWiRamCalls, 0, 'LAN client must not push PC host_ram_gb into __ST_WI_REGEX_CACHE__');
        assert.equal(lanServerRam?.hostRamGB, 32, 'Server RAM panel still receives server host_ram_gb for display');

        // Loopback PC (127.0.0.1)
        const pcStorage = createMemoryStorage();
        let pcHostRamVal = null;
        let pcWiRamVal = null;
        let pcServerRam = null;
        const pcWin = {
            location: { hostname: '127.0.0.1' },
            __ST_WI_REGEX_CACHE__: {
                setHostRamGB(v) { pcWiRamVal = v; },
            },
        };
        const pcCtrl = createServerRamPanelController(/** @type {any} */ ({
            isMobileUa: false,
            hostRamCacheKey: 'st_speedboost_host_ram_gb',
            getDetectedHostRamGB: () => pcHostRamVal,
            setDetectedHostRamGB: (v) => { pcHostRamVal = v; },
            getDetectedServerRam: () => pcServerRam,
            setDetectedServerRam: (srv) => { pcServerRam = srv; },
            hostname: '127.0.0.1',
            targetWindow: pcWin,
            targetStorage: pcStorage,
        }));
        await pcCtrl.syncHostRam();
        assert.equal(pcStorage.getItem('st_speedboost_host_ram_gb'), '32');
        assert.equal(pcHostRamVal, 32);
        assert.equal(pcWiRamVal, 32);
    } finally {
        globalThis.fetch = origFetch;
        globalThis.__ST_V10_PLUGIN_AVAIL__ = origPluginAvail;
    }
});

test('V14.1-7 recovery, background trim & visualViewport: persists <=64KB + 24h TTL, triggers trims, restores only empty draft & clears on MESSAGE_SENT', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/ios-thin-client.js');

    resetIosGlobals();
    const origTrimMedia = globalThis.__ST_V8_TRIM_MEDIA_LRU__;
    try {
        let nowMs = 1_700_000_000_000;
        let onEmergencyCalls = 0;
        let mediaTrimCalls = 0;
        let globalEmergencyCalls = 0;
        globalThis.__ST_V8_TRIM_MEDIA_LRU__ = () => { mediaTrimCalls++; };
        globalThis.__ST_IOS_EMERGENCY_TRIM__ = () => { globalEmergencyCalls++; };

        const env = createStrictWebKitEnv({
            userAgent: UA_IPHONE_SAFARI,
            platform: 'iPhone',
            maxTouchPoints: 5,
            hostname: '192.168.1.42',
            innerHeight: 844,
            vvHeight: 844,
        });
        env.textarea.value = 'Đoạn nháp đang gõ dở trên điện thoại';

        const ctrl = mod.initIosThinClient({
            getPrefs: () => ({ iosThinClient: 'auto' }),
            onEmergencyTrim: () => { onEmergencyCalls++; },
            win: /** @type {any} */ (env.win),
            doc: /** @type {any} */ (env.doc),
            nav: /** @type {any} */ (env.nav),
            loc: /** @type {any} */ (env.loc),
            storage: /** @type {any} */ (env.storage),
            nowFn: () => nowMs,
        });

        // visualViewport updates --st-vv-height & detects keyboard open
        assert.equal(env.cssProps.get('--st-vv-height'), '844px');
        assert.equal(ctrl.isKeyboardOpen(), false);
        env.visualViewport.height = 510;
        env.visualViewport.dispatchEvent('resize');
        assert.equal(env.cssProps.get('--st-vv-height'), '510px');
        assert.equal(ctrl.isKeyboardOpen(), true);

        // visibilitychange(hidden) persists draft/scroll and runs all 3 trim hooks
        env.doc.visibilityState = 'hidden';
        env.doc.dispatchEvent('visibilitychange');
        assert.equal(onEmergencyCalls, 1);
        assert.equal(mediaTrimCalls, 1);
        assert.equal(globalEmergencyCalls, 1);
        const saved1 = JSON.parse(env.storage.getItem(mod.IOS_RECOVERY_STORAGE_KEY));
        assert.equal(saved1.chatKey, 'chat-hero-1');
        assert.equal(saved1.avatar, 'hero.png');
        assert.equal(saved1.draft, 'Đoạn nháp đang gõ dở trên điện thoại');
        assert.equal(saved1.mesid, '11');
        assert.equal(saved1.mesOffsetPx, 30);

        // pagehide also persists and trims
        env.win.dispatchEvent('pagehide');
        assert.equal(onEmergencyCalls, 2);
        assert.equal(mediaTrimCalls, 2);
        assert.equal(globalEmergencyCalls, 2);

        // Restore skips non-empty textarea
        env.textarea.value = 'Người dùng đã gõ mới';
        const skipRes = ctrl.restoreRecoveryForChat('chat-hero-1');
        assert.equal(skipRes.restoredDraft, false);
        assert.equal(env.textarea.value, 'Người dùng đã gõ mới');

        // Restore fills empty textarea, dispatches input event, and restores scroll position
        env.textarea.value = '';
        env.textareaEvents.length = 0;
        env.chatEl.scrollTop = 0;
        const okRes = ctrl.restoreRecoveryForChat('chat-hero-1');
        assert.equal(okRes.restoredDraft, true);
        assert.equal(okRes.restoredScroll, true);
        assert.equal(env.textarea.value, 'Đoạn nháp đang gõ dở trên điện thoại');
        assert.ok(env.textareaEvents.includes('input'));
        assert.equal(env.chatEl.scrollTop, 230);

        // Mismatched or empty chatKey does not restore (prevents '' === '' false-match)
        env.textarea.value = '';
        const mismatchRes = ctrl.restoreRecoveryForChat('chat-other-2');
        assert.equal(mismatchRes.restoredDraft, false);
        assert.equal(env.textarea.value, '');

        env.storage.setItem(mod.IOS_RECOVERY_STORAGE_KEY, JSON.stringify({
            chatKey: '',
            avatar: '',
            draft: 'should-not-match-empty',
            mesid: null,
            mesOffsetPx: 0,
            ts: nowMs,
        }));
        const emptyKeyRes = ctrl.restoreRecoveryForChat('');
        assert.equal(emptyKeyRes.restoredDraft, false, 'empty chatKey must never false-match');
        assert.equal(env.textarea.value, '');

        // Payload > 64 KB is truncated cleanly to <= 64 KB UTF-8 bytes
        env.textarea.value = 'Tiếng Việt dài '.repeat(8000);
        ctrl.saveRecoveryNow();
        const rawLarge = env.storage.getItem(mod.IOS_RECOVERY_STORAGE_KEY);
        assert.ok(rawLarge);
        assert.ok(Buffer.byteLength(rawLarge, 'utf8') <= mod.IOS_RECOVERY_MAX_BYTES, 'serialized recovery must be <= 64 KB');
        const parsedLarge = JSON.parse(rawLarge);
        assert.ok(parsedLarge.draft.length > 0 && parsedLarge.draft.length < env.textarea.value.length);

        // TTL expiry (> 24h) is ignored and purged
        nowMs += mod.IOS_RECOVERY_TTL_MS + 1000;
        env.textarea.value = '';
        const expiredRes = ctrl.restoreRecoveryForChat('chat-hero-1');
        assert.equal(expiredRes.restoredDraft, false);
        assert.equal(env.storage.getItem(mod.IOS_RECOVERY_STORAGE_KEY), null);

        // MESSAGE_SENT clears saved draft
        env.textarea.value = 'Sắp gửi';
        ctrl.saveRecoveryNow();
        assert.ok(env.storage.getItem(mod.IOS_RECOVERY_STORAGE_KEY));
        env.eventSource.emit(env.eventTypes.MESSAGE_SENT);
        const afterSendRaw = env.storage.getItem(mod.IOS_RECOVERY_STORAGE_KEY);
        assert.ok(!afterSendRaw || !JSON.parse(afterSendRaw).draft);

        // CHAT_LOADED restores saved draft automatically when textarea is empty
        env.textarea.value = 'Khôi phục tự động';
        ctrl.saveRecoveryNow();
        env.textarea.value = '';
        env.eventSource.emit(env.eventTypes.CHAT_LOADED);
        assert.equal(env.textarea.value, 'Khôi phục tự động');

        ctrl.destroy();

        // QuotaExceededError never throws
        const quotaEnv = createStrictWebKitEnv({ throwQuota: true });
        quotaEnv.textarea.value = 'test quota';
        const quotaCtrl = mod.initIosThinClient({
            getPrefs: () => ({ iosThinClient: 'auto' }),
            win: /** @type {any} */ (quotaEnv.win),
            doc: /** @type {any} */ (quotaEnv.doc),
            nav: /** @type {any} */ (quotaEnv.nav),
            loc: /** @type {any} */ (quotaEnv.loc),
            storage: /** @type {any} */ (quotaEnv.storage),
        });
        assert.doesNotThrow(() => quotaCtrl.saveRecoveryNow());
        quotaCtrl.destroy();
    } finally {
        resetIosGlobals();
        globalThis.__ST_V8_TRIM_MEDIA_LRU__ = origTrimMedia;
    }
});

test('V14.1-7 runtime-guards keyboard fix, drawer-ui iOS HTTP copy & diagnostics-telemetry iOS Jetsam label', async () => {
    const { installRootScrollLockGuard } = await import('../extensions/ST-SpeedBoost/runtime-guards.js');
    const { copyDiagText } = await import('../extensions/ST-SpeedBoost/drawer-ui.js');
    const { classifyTabResetEvent } = await import('../extensions/ST-SpeedBoost/diagnostics-telemetry.js');

    // 1. runtime-guards: iOS skips html.st-root-scroll-clip and preserves scrollTop when keyboard is open
    const iosEnv = createStrictWebKitEnv({
        userAgent: UA_IPHONE_SAFARI,
        platform: 'iPhone',
        maxTouchPoints: 5,
        innerHeight: 844,
        vvHeight: 500,
    });
    const iosGuard = installRootScrollLockGuard({}, {
        targetWindow: /** @type {any} */ (iosEnv.win),
        targetDocument: /** @type {any} */ (iosEnv.doc),
    });
    assert.equal(iosEnv.docEl.classList.contains('st-root-scroll-clip'), false, 'iOS must not apply html.st-root-scroll-clip');
    iosEnv.docEl.scrollTop = 180;
    iosEnv.win.dispatchEvent('scroll');
    assert.equal(iosEnv.docEl.scrollTop, 180, 'iOS with open keyboard must not snap docEl.scrollTop back to 0');
    iosGuard.destroy();

    // PC desktop still applies st-root-scroll-clip and snaps scrollTop to 0
    const pcEnv = createStrictWebKitEnv({
        userAgent: UA_WINDOWS_PC,
        platform: 'Win32',
        maxTouchPoints: 0,
        hostname: '127.0.0.1',
    });
    const pcGuard = installRootScrollLockGuard({}, {
        targetWindow: /** @type {any} */ (pcEnv.win),
        targetDocument: /** @type {any} */ (pcEnv.doc),
    });
    assert.equal(pcEnv.docEl.classList.contains('st-root-scroll-clip'), true);
    pcEnv.docEl.scrollTop = 180;
    pcEnv.win.dispatchEvent('scroll');
    assert.equal(pcEnv.docEl.scrollTop, 0);
    pcGuard.destroy();

    // 2. drawer-ui copyDiagText: iOS HTTP-LAN fallback uses contentEditable, readOnly=false, focus, setSelectionRange
    let createdTa = null;
    let focusCalled = false;
    let selectionArgs = null;
    let execCmdArg = null;
    let removed = false;
    const mockDoc = {
        body: {
            appendChild(el) { createdTa = el; },
        },
        createElement(tag) {
            assert.equal(tag, 'textarea');
            return {
                value: '',
                contentEditable: 'inherit',
                readOnly: true,
                style: { cssText: '' },
                focus() { focusCalled = true; },
                select() {},
                setSelectionRange(a, b) { selectionArgs = [a, b]; },
                remove() { removed = true; },
            };
        },
        execCommand(cmd) {
            execCmdArg = cmd;
            return true;
        },
    };
    const copied = await copyDiagText('diag-line-123', { nav: {}, doc: /** @type {any} */ (mockDoc) });
    assert.equal(copied, true);
    assert.ok(createdTa);
    assert.equal(createdTa.contentEditable, 'true');
    assert.equal(createdTa.readOnly, false);
    assert.equal(focusCalled, true);
    assert.deepEqual(selectionArgs, [0, 'diag-line-123'.length]);
    assert.equal(execCmdArg, 'copy');
    assert.equal(removed, true);

    // 3. diagnostics-telemetry classifyTabResetEvent: accurate iOS Jetsam label on iPhone & iPadOS
    const now = 1_700_000_060_000;
    const prevRec = { ts: now - 30_000, hiddenAt: now - 25_000, hadPagehide: false, hadBeforeUnload: false, heapMB: null };

    const iosReset = classifyTabResetEvent({
        wasDiscarded: false,
        navType: 'navigate',
        prevRecord: prevRec,
        now,
        userAgent: UA_IPHONE_SAFARI,
        platform: 'iPhone',
        maxTouchPoints: 5,
    });
    assert.equal(iosReset.wasReset, true);
    assert.match(iosReset.titleVi, /iOS WebKit \(Jetsam\) thu hồi tab do áp lực RAM/);

    const ipadReset = classifyTabResetEvent({
        wasDiscarded: false,
        navType: 'navigate',
        prevRecord: prevRec,
        now,
        userAgent: UA_IPADOS_DESKTOP,
        platform: 'MacIntel',
        maxTouchPoints: 5,
    });
    assert.equal(ipadReset.wasReset, true);
    assert.match(ipadReset.titleVi, /iOS WebKit \(Jetsam\) thu hồi tab do áp lực RAM/);

    const chromeReset = classifyTabResetEvent({
        wasDiscarded: false,
        navType: 'navigate',
        prevRecord: prevRec,
        now,
        userAgent: UA_WINDOWS_PC,
        platform: 'Win32',
        maxTouchPoints: 0,
    });
    assert.equal(chromeReset.wasReset, true);
    assert.equal(chromeReset.reasonCode, 'renderer_crash');
});

test('V14.1-7 templates: worker/cache caps on iOS, iPadOS low-RAM detection, canvas downscale & media LRU trim', async () => {
    const workerClient = await import('../templates/st-v12-worker-client.js');
    const tokenClient = await import('../templates/st-v8-token-client.js');
    const mediaLruMod = await import('../templates/st-v8-media-lru.js');
    const presetMirrorMod = await import('../templates/st-v9-preset-mirror.js');
    const settingsClientMod = await import('../templates/st-v8-settings-client.js');

    const origWorker = globalThis.Worker;
    const origUrlRevoke = globalThis.URL?.revokeObjectURL;
    let workerSpawned = 0;
    resetIosGlobals();
    try {
        globalThis.Worker = /** @type {any} */ (class MockWorker {
            constructor() { workerSpawned++; }
            postMessage() {}
            terminate() {}
        });

        // 1. st-v12-worker-client.js: disabled by __ST_V12_DISABLE_COMPUTE_WORKER__ and __ST_IOS_THIN_CLIENT__
        globalThis.__ST_V12_DISABLE_COMPUTE_WORKER__ = true;
        assert.equal(workerClient.getComputeWorkerStats().enabled, false);
        const fb1 = await workerClient.computeSaveHashWorker({ a: 1 }, () => 'sync-hash-1');
        assert.equal(fb1, 'sync-hash-1');
        assert.equal(workerSpawned, 0);

        delete globalThis.__ST_V12_DISABLE_COMPUTE_WORKER__;
        globalThis.__ST_IOS_THIN_CLIENT__ = true;
        assert.equal(workerClient.getComputeWorkerStats().enabled, false);
        const fb2 = await workerClient.computeSaveHashWorker({ a: 2 }, () => 'sync-hash-2');
        assert.equal(fb2, 'sync-hash-2');
        assert.equal(workerSpawned, 0);

        // 2. st-v8-token-client.js: iPadOS detection + 2000 LRU cap on iOS
        delete globalThis.__ST_IOS_THIN_CLIENT__;
        assert.equal(
            tokenClient.shouldEnableTokenWorker({
                global: {},
                navigator: /** @type {any} */ ({ userAgent: UA_IPADOS_DESKTOP, platform: 'MacIntel', maxTouchPoints: 5 }),
            }),
            false,
            'iPadOS must never enable token worker',
        );
        assert.equal(
            tokenClient.shouldEnableTokenWorker({
                global: {},
                navigator: /** @type {any} */ ({ userAgent: UA_WINDOWS_PC, platform: 'Win32', maxTouchPoints: 0, deviceMemory: 16 }),
            }),
            true,
        );

        tokenClient.clearGlobalTokenClientCaches();
        globalThis.__ST_IOS_THIN_CLIENT__ = true;
        for (let i = 0; i < 2050; i++) {
            tokenClient.setGlobalTokenLru(`k_${i}`, i);
        }
        assert.equal(tokenClient.getGlobalTokenLru('k_0'), undefined, 'oldest key must be evicted past 2000 cap on iOS');
        assert.equal(tokenClient.getGlobalTokenLru('k_49'), undefined);
        assert.equal(tokenClient.getGlobalTokenLru('k_2049'), 2049);
        tokenClient.clearGlobalTokenClientCaches();

        // 3. st-v8-media-lru.js: iPadOS low-RAM + 8/8MB on iOS + trim unreferenced + skip Chatu8 + canvas downscale
        const ipadLimits = mediaLruMod.resolveMediaLruLimits({
            global: {},
            navigator: { userAgent: UA_IPADOS_DESKTOP, platform: 'MacIntel', maxTouchPoints: 5 },
        });
        assert.equal(ipadLimits.isLowRam, true);
        assert.equal(ipadLimits.maxEntries, 20);

        const iosLimits = mediaLruMod.resolveMediaLruLimits({
            global: { __ST_IOS_THIN_CLIENT__: true },
            navigator: { userAgent: UA_IPHONE_SAFARI, platform: 'iPhone', maxTouchPoints: 5 },
        });
        assert.equal(iosLimits.maxEntries, 8);
        assert.equal(iosLimits.maxBytes, 8 * 1024 * 1024);

        const pcLimits = mediaLruMod.resolveMediaLruLimits({
            global: {},
            navigator: { userAgent: UA_WINDOWS_PC, platform: 'Win32', maxTouchPoints: 0, deviceMemory: 16 },
        });
        assert.equal(pcLimits.maxEntries, 48);
        assert.equal(pcLimits.maxBytes, 64 * 1024 * 1024);

        // __ST_V8_TRIM_MEDIA_LRU__ revokes unreferenced blobs immediately
        assert.equal(typeof globalThis.__ST_V8_TRIM_MEDIA_LRU__, 'function');
        const revokedUrls = [];
        globalThis.URL.revokeObjectURL = (u) => revokedUrls.push(u);
        const lruInst = mediaLruMod.getMediaBlobLruInstance();
        assert.equal(lruInst.maxEntries, 8);
        assert.equal(lruInst.maxBytes, 8 * 1024 * 1024);
        const bigRawA = Buffer.alloc(18000, 0x41).toString('base64');
        const bigRawB = Buffer.alloc(18000, 0x42).toString('base64');
        const acqA = lruInst.acquire(`data:image/png;base64,${bigRawA}`, () => 'blob:mock-a');
        const acqB = lruInst.acquire(`data:image/png;base64,${bigRawB}`, () => 'blob:mock-b');
        assert.ok(acqA && acqB);
        lruInst.release(acqA.key);
        const trimmedCount = globalThis.__ST_V8_TRIM_MEDIA_LRU__();
        assert.ok(trimmedCount >= 1);
        assert.equal(revokedUrls.includes('blob:mock-a'), true, 'unreferenced blob must be revoked');
        assert.equal(revokedUrls.includes('blob:mock-b'), false, 'referenced blob must stay alive');
        lruInst.release(acqB.key);
        globalThis.__ST_V8_TRIM_MEDIA_LRU__();

        // sweepChatMediaBlobs skips isChatu8ManagedImage & downscales >1024px static image via canvas without mutating chat[i].mes,
        // and updates ALL duplicate <img> elements sharing a key BEFORE revoking oldUrl
        const origChatMes = `data:image/png;base64,${bigRawA}`;
        const chatState = [{ mes: origChatMes }];
        let canvasDims = null;
        let requestedBlobMime = null;
        const fakeCanvas = {
            width: 0,
            height: 0,
            getContext(kind) {
                if (kind !== '2d') return null;
                return {
                    drawImage(_img, _x, _y, w, h) { canvasDims = { w, h }; },
                };
            },
            toBlob(cb, mime) {
                requestedBlobMime = mime;
                cb(new Blob([new Uint8Array([1, 2, 3, 4])], { type: mime || 'image/webp' }));
            },
        };
        const chatu8Img = makeTestImg(origChatMes, { chatu8: true });
        const staticBigImg1 = makeTestImg(origChatMes, { chatu8: false, w: 2048, h: 1024 });
        const staticBigImg2 = makeTestImg(origChatMes, { chatu8: false, w: 2048, h: 1024 });
        // Pre-seed second duplicate <img> with the shared blob key & old URL (simulating reused blob across messages)
        const fakeRoot = {
            querySelectorAll: (sel) => (sel === 'img' ? [chatu8Img, staticBigImg1, staticBigImg2] : []),
        };
        const fakeCanvasDoc = {
            createElement: (tag) => (tag === 'canvas' ? fakeCanvas : null),
            querySelectorAll: (sel) => (
                sel === 'img[data-st-v8-blob-key]'
                    ? [staticBigImg1, staticBigImg2].filter((im) => Boolean(im.dataset?.stV8BlobKey))
                    : []
            ),
        };
        const downscaleLru = new mediaLruMod.MediaBlobLru({ maxEntries: 8, maxBytes: 8 * 1024 * 1024, minBase64Chars: 64 });
        // Acquire once so both img1 and img2 share the same key before img1 finishes loading and triggers downscale
        staticBigImg1.complete = false;
        let loadTrigger = null;
        /** @type {any} */ (staticBigImg1).addEventListener = (ev, fn) => { if (ev === 'load') loadTrigger = fn; };
        staticBigImg2.complete = false;
        /** @type {any} */ (staticBigImg2).addEventListener = () => {};
        let blobSeq = 0;
        let srcsAtRevoke = null;
        const converted = mediaLruMod.sweepChatMediaBlobs(/** @type {any} */ (fakeRoot), {
            lru: downscaleLru,
            createUrl: () => `blob:test-${++blobSeq}`,
            revokeUrl: (u) => {
                revokedUrls.push(u);
                if (u === 'blob:test-1') {
                    srcsAtRevoke = [staticBigImg1.getAttribute('src'), staticBigImg2.getAttribute('src')];
                }
            },
            applyLazyAttrs: false,
            doc: /** @type {any} */ (fakeCanvasDoc),
        });
        assert.equal(converted, 2);
        assert.equal(staticBigImg1.getAttribute('src'), 'blob:test-1');
        assert.equal(staticBigImg2.getAttribute('src'), 'blob:test-1');
        assert.equal(typeof loadTrigger, 'function');
        staticBigImg1.complete = true;
        loadTrigger();
        assert.equal(chatu8Img.getAttribute('src'), origChatMes, 'Chatu8 managed image must be skipped');
        assert.equal(requestedBlobMime, 'image/webp', 'PNG input must prefer image/webp to preserve alpha');
        assert.notEqual(staticBigImg1.getAttribute('src'), 'blob:test-1');
        assert.equal(staticBigImg2.getAttribute('src'), staticBigImg1.getAttribute('src'), 'duplicate <img> sharing blob key must update to downscaled URL');
        assert.deepEqual(srcsAtRevoke, [staticBigImg1.getAttribute('src'), staticBigImg2.getAttribute('src')], 'both duplicate <img> src attrs must update BEFORE oldUrl is revoked');
        assert.equal(fakeCanvas.width, 0, 'canvas backing store must be cleared after toBlob');
        assert.equal(fakeCanvas.height, 0, 'canvas backing store must be cleared after toBlob');
        assert.deepEqual(canvasDims, { w: 1024, h: 512 }, 'oversized static image must downscale to <=1024px preserving aspect ratio');
        assert.equal(chatState[0].mes, origChatMes, 'chat[i].mes must never be mutated');

        // Real ST boot order: installChatMediaBlobLru() called BEFORE __ST_IOS_THIN_CLIENT__ = true still tightens to 8 / 8 MB on sweep/trim
        delete globalThis.__ST_IOS_THIN_CLIENT__;
        const freshMediaMod = await import('../templates/st-v8-media-lru.js?bootOrderCheck=1');
        const origGlobalDoc = globalThis.document;
        try {
            globalThis.document = /** @type {any} */ ({
                getElementById: () => null,
                querySelectorAll: () => [],
            });
            const preBootLru = freshMediaMod.installChatMediaBlobLru({});
            assert.ok(preBootLru);
            assert.ok(preBootLru.maxEntries > 8, 'pre-boot LRU starts with non-iOS-thin cap');
            globalThis.__ST_IOS_THIN_CLIENT__ = true;
            // Calling sweepChatMediaBlobs or __ST_V8_TRIM_MEDIA_LRU__ must tighten preBootLru to 8 / 8 MB
            const bootFakeRoot = { querySelectorAll: () => [] };
            freshMediaMod.sweepChatMediaBlobs(/** @type {any} */ (bootFakeRoot), { lru: preBootLru, applyLazyAttrs: false });
            assert.equal(preBootLru.maxEntries, 8, 'sweepChatMediaBlobs must tighten pre-boot LRU maxEntries to 8');
            assert.equal(preBootLru.maxBytes, 8 * 1024 * 1024, 'sweepChatMediaBlobs must tighten pre-boot LRU maxBytes to 8 MB');

            // Also verify __ST_V8_TRIM_MEDIA_LRU__ tightens & evicts excess unreferenced entries on an untightened instance
            preBootLru.maxEntries = 20;
            preBootLru.maxBytes = 24 * 1024 * 1024;
            globalThis.__ST_V8_TRIM_MEDIA_LRU__?.();
            assert.equal(preBootLru.maxEntries, 8, '__ST_V8_TRIM_MEDIA_LRU__ must tighten pre-boot LRU maxEntries to 8');
            assert.equal(preBootLru.maxBytes, 8 * 1024 * 1024, '__ST_V8_TRIM_MEDIA_LRU__ must tighten pre-boot LRU maxBytes to 8 MB');
        } finally {
            globalThis.document = origGlobalDoc;
        }

        // Animated GIF / WebP / APNG detection skips downscale
        const gifBytes = new Uint8Array(Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00', 'latin1'));
        assert.equal(mediaLruMod.isAnimatedDataImage('image/gif', gifBytes), true);
        const animWebpBytes = new Uint8Array(Buffer.from('RIFF\x1e\x00\x00\x00WEBPVP8X\x0a\x00\x00\x00\x02\x00\x00\x00\x00\x00\x00\x00\x00\x00', 'latin1'));
        assert.equal(mediaLruMod.isAnimatedDataImage('image/webp', animWebpBytes), true);
        const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        const apngBytes = new Uint8Array(Buffer.concat([pngHeader, makePngChunk('IHDR', 13), makePngChunk('acTL', 8), makePngChunk('IDAT', 4)]));
        const staticPngBytes = new Uint8Array(Buffer.concat([pngHeader, makePngChunk('IHDR', 13), makePngChunk('IDAT', 4)]));
        assert.equal(mediaLruMod.isAnimatedDataImage('image/png', apngBytes), true);
        assert.equal(mediaLruMod.isAnimatedDataImage('image/png', staticPngBytes), false);

        // 4. st-v9-preset-mirror.js: caps maxEntries to 4 on iOS, 24 on PC
        const iosMirror = presetMirrorMod.createPresetMirrorStore({ targetGlobal: { __ST_IOS_THIN_CLIENT__: true } });
        for (let i = 0; i < 10; i++) {
            iosMirror.put(`preset_${i}`, `etag_${i}`, { idx: i });
        }
        assert.equal(iosMirror.getStats().ramSize, 4);

        const pcMirror = presetMirrorMod.createPresetMirrorStore({ targetGlobal: {} });
        for (let i = 0; i < 10; i++) {
            pcMirror.put(`preset_${i}`, `etag_${i}`, { idx: i });
        }
        assert.equal(pcMirror.getStats().ramSize, 10);

        // 5. st-v8-settings-client.js: exactMaxTotalChars === 0 on iOS, 4MB on PC
        globalThis.__ST_IOS_THIN_CLIENT__ = true;
        const iosCoord = settingsClientMod.createSettingsSaveCoordinator();
        assert.equal(iosCoord.exactMaxTotalChars, 0);

        delete globalThis.__ST_IOS_THIN_CLIENT__;
        const pcCoord = settingsClientMod.createSettingsSaveCoordinator();
        assert.equal(pcCoord.exactMaxTotalChars, 4 * 1024 * 1024);
    } finally {
        resetIosGlobals();
        globalThis.Worker = origWorker;
        if (origUrlRevoke) globalThis.URL.revokeObjectURL = origUrlRevoke;
    }
});

test('V14.1-7 invariants: style.css selectors, line budgets, ST_SPEEDBOOST_FILES & standalone isolation', async () => {
    const { ST_SPEEDBOOST_FILES } = await import('../modules/st-workspace.mjs');
    assert.equal(ST_SPEEDBOOST_FILES.includes('ios-thin-client.js'), true);

    const styleCss = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    assert.equal(/html[^\s,{]*\[style[*$^]?=/.test(styleCss), false, 'style.css must have ZERO html[style*=...] selectors');
    assert.equal(/html[^\s,{]*:has\(/.test(styleCss), false, 'style.css must have ZERO html:has(...) selectors');
    assert.match(styleCss, /html\.st-ios-jetsam-guard/);
    assert.match(styleCss, /--st-vv-height/);

    const indexLines = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    const patcherLines = fs.readFileSync(path.join(REPO_ROOT, 'modules/patcher.mjs'), 'utf8').split(/\r?\n/).length;
    assert.ok(indexLines < 650, `index.js must stay < 650 lines (got ${indexLines})`);
    assert.ok(patcherLines < 600, `patcher.mjs must stay < 600 lines (got ${patcherLines})`);

    const iosSrc = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/ios-thin-client.js'), 'utf8');
    assert.match(iosSrc, /^\/\/ @ts-check/);
    assert.match(iosSrc, /PolyForm Strict License 1\.0\.0/);
    assert.equal(/(?:import|from)\s+['"`][^'"`]*(?:modules\/|shared-constants\.mjs)/.test(iosSrc), false, 'must be 100% standalone');
    assert.equal(/saveSettingsDebounced/.test(iosSrc), false, 'must never call saveSettingsDebounced');
    assert.equal(/extensionSettings|extension_settings/.test(iosSrc), false, 'must never touch extension_settings');
});

function testParseRegexFromString(raw) {
    const m = String(raw).match(/^\/(.+)\/([a-z]*)$/);
    return m ? new RegExp(m[1], m[2]) : null;
}

function testEscapeRegex(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function testLoadWorldInfo() {
    return null;
}

test('V14.1 final-fix: st-v8-wi-engine detects iPadOS as constrained & clamps WI regex cache <=1500 post-boot on iOS while keeping PC desktop limits', async () => {
    const { createWiRegexCacheController } = await import('../templates/st-v8-wi-engine.js');
    const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const prevPerfDesc = Object.getOwnPropertyDescriptor(globalThis, 'performance');
    const prevLocal = globalThis.localStorage;
    const prevSession = globalThis.sessionStorage;

    resetIosGlobals();
    try {
        globalThis.localStorage = /** @type {any} */ (createMemoryStorage());
        globalThis.sessionStorage = /** @type {any} */ (createMemoryStorage());
        Object.defineProperty(globalThis, 'performance', {
            configurable: true,
            writable: true,
            value: { memory: undefined },
        });

        Object.defineProperty(globalThis, 'navigator', {
            configurable: true,
            value: {
                userAgent: UA_IPADOS_DESKTOP,
                platform: 'MacIntel',
                maxTouchPoints: 5,
                deviceMemory: undefined,
                hardwareConcurrency: 6,
            },
        });
        const ipadCtrl = createWiRegexCacheController({
            parseRegexFromString: testParseRegexFromString,
            escapeRegex: testEscapeRegex,
            loadWorldInfo: testLoadWorldInfo,
        });
        const ipadHw = ipadCtrl.api.getHardwareProfile();
        assert.equal(ipadHw.isMob, true, 'iPadOS desktop-UA must be detected as mobile/constrained');
        assert.ok(ipadHw.maxSafe <= 6000, `iPadOS maxSafe must be constrained mobile tier, got ${ipadHw.maxSafe}`);
        assert.ok(ipadHw.recommended <= 2500, `iPadOS recommended must be constrained mobile tier, got ${ipadHw.recommended}`);

        for (let i = 0; i < 1800; i++) {
            ipadCtrl.getCachedWholeWordRegex(`kw_${i}`);
        }
        assert.equal(ipadCtrl.api.getStats().size, 1800);

        globalThis.__ST_IOS_THIN_CLIENT__ = true;
        const limitRes = ipadCtrl.api.setLimit(5000);
        assert.equal(limitRes.applied, 1500, 'setLimit(5000) under iOS thin mode must clamp to 1500');
        assert.equal(limitRes.clamped, true);
        assert.equal(limitRes.maxSafe, 1500);
        assert.equal(ipadCtrl.api.getLimit(), 1500);
        assert.equal(ipadCtrl.api.getStats().size, 1500, 'setLimit under iOS thin mode must immediately trim existing entries >1500');
        assert.equal(ipadCtrl.api.getStats().maxSafe, 1500);
        assert.equal(ipadCtrl.api.getStats().recommended, 1500);
        assert.equal(ipadCtrl.api.getHardwareProfile().maxSafe, 1500);
        assert.equal(ipadCtrl.api.getHardwareProfile().recommended, 1500);

        const ramHw = ipadCtrl.api.setHostRamGB(32);
        assert.equal(ramHw.maxSafe, 1500, 'setHostRamGB(32) under iOS thin mode must keep maxSafe <=1500');
        assert.equal(ramHw.recommended, 1500);
        assert.equal(ipadCtrl.api.getLimit(), 1500);
        assert.equal(ipadCtrl.api.getStats().limit, 1500);

        globalThis.__ST_IOS_THIN_CLIENT__ = false;
        Object.defineProperty(globalThis, 'navigator', {
            configurable: true,
            value: {
                userAgent: UA_WINDOWS_PC,
                platform: 'Win32',
                maxTouchPoints: 0,
                deviceMemory: 8,
                hardwareConcurrency: 8,
            },
        });
        const pcCtrl = createWiRegexCacheController({
            parseRegexFromString: testParseRegexFromString,
            escapeRegex: testEscapeRegex,
            loadWorldInfo: testLoadWorldInfo,
        });
        const pcRamHw = pcCtrl.api.setHostRamGB(32);
        assert.equal(pcRamHw.isMob, false);
        assert.equal(pcRamHw.maxSafe, 80000);
        assert.equal(pcRamHw.recommended, 10000);
        const pcLimitRes = pcCtrl.api.setLimit(5000);
        assert.equal(pcLimitRes.applied, 5000);
        assert.equal(pcLimitRes.clamped, false);
        assert.equal(pcCtrl.api.getLimit(), 5000);
        assert.equal(pcCtrl.api.getStats().maxSafe, 80000);
    } finally {
        resetIosGlobals();
        if (prevNavDesc) Object.defineProperty(globalThis, 'navigator', prevNavDesc);
        if (prevPerfDesc) Object.defineProperty(globalThis, 'performance', prevPerfDesc);
        globalThis.localStorage = prevLocal;
        globalThis.sessionStorage = prevSession;
    }
});

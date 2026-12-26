// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));

const UA_ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 15; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36';
const UA_ANDROID_FIREFOX = 'Mozilla/5.0 (Android 15; Mobile; rv:136.0) Gecko/136.0 Firefox/136.0';
const UA_ANDROID_TABLET = 'Mozilla/5.0 (Linux; Android 15; Tablet) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const UA_IOS_PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const UA_IPADOS_DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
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

function createEventBus() {
    /** @type {Map<string, Set<{ fn: Function, once: boolean }>>} */
    const listeners = new Map();
    let added = 0;
    return {
        addEventListener(type, fn, opts) {
            added++;
            if (!listeners.has(type)) listeners.set(type, new Set());
            listeners.get(type)?.add({ fn, once: Boolean(opts && typeof opts === 'object' && opts.once) });
        },
        removeEventListener(type, fn) {
            const bucket = listeners.get(type);
            if (!bucket) return;
            for (const rec of Array.from(bucket)) {
                if (rec.fn === fn) bucket.delete(rec);
            }
        },
        dispatchEvent(ev) {
            const type = typeof ev === 'string' ? ev : ev?.type;
            const payload = typeof ev === 'string' ? { type } : ev;
            const bucket = listeners.get(type);
            if (!bucket) return true;
            for (const rec of Array.from(bucket)) {
                if (rec.once) bucket.delete(rec);
                rec.fn(payload);
            }
            return true;
        },
        getAddedCount: () => added,
    };
}

function createDeviceEnv({
    userAgent = UA_ANDROID_CHROME,
    platform = 'Linux armv8l',
    maxTouchPoints = 5,
    deviceMemory = undefined,
    screenWidth = 393,
    screenHeight = 873,
    dpr = 3,
    hostname = '127.0.0.1',
    isSecureContext = true,
    innerHeight = 873,
    vvHeight = 873,
    chatId = 'chat-android-1',
    activeElement = null,
} = {}) {
    const storage = createMemoryStorage();
    const cssProps = new Map();
    const docBus = createEventBus();
    const winBus = createEventBus();
    const vvBus = createEventBus();
    const stListeners = new Map();
    const textarea = {
        id: 'send_textarea',
        tagName: 'TEXTAREA',
        value: '',
        dispatchEvent() { return true; },
    };
    const chatEl = {
        id: 'chat',
        scrollTop: 120,
        getBoundingClientRect: () => ({ top: 50, bottom: 750, height: 700 }),
        querySelectorAll: (sel) => (sel === '.mes' ? mesList : []),
        querySelector: (sel) => (sel === '[mesid="20"]' ? mesList[0] : null),
    };
    const mesList = [
        {
            getAttribute: (k) => (k === 'mesid' ? '20' : null),
            getBoundingClientRect: () => ({
                top: 50 + 110 - chatEl.scrollTop,
                bottom: 50 + 310 - chatEl.scrollTop,
                height: 200,
            }),
            offsetTop: 110,
        },
    ];
    const docEl = {
        classList: createClassList(),
        scrollTop: 0,
        style: {
            setProperty: (k, v) => cssProps.set(k, String(v)),
            getPropertyValue: (k) => cssProps.get(k) || '',
            removeProperty: (k) => { cssProps.delete(k); },
        },
    };
    const body = { classList: createClassList(), scrollTop: 0 };
    const doc = {
        documentElement: docEl,
        body,
        visibilityState: 'visible',
        activeElement,
        getElementById: (id) => (id === 'send_textarea' ? textarea : (id === 'chat' ? chatEl : null)),
        addEventListener: docBus.addEventListener.bind(docBus),
        removeEventListener: docBus.removeEventListener.bind(docBus),
        dispatchEvent: docBus.dispatchEvent.bind(docBus),
    };
    const visualViewport = {
        height: vvHeight,
        addEventListener: vvBus.addEventListener.bind(vvBus),
        removeEventListener: vvBus.removeEventListener.bind(vvBus),
        dispatchEvent: vvBus.dispatchEvent.bind(vvBus),
    };
    const nav = { userAgent, platform, maxTouchPoints, deviceMemory };
    const loc = { hostname };
    const eventSource = {
        on(ev, fn) {
            if (!stListeners.has(ev)) stListeners.set(ev, new Set());
            stListeners.get(ev).add(fn);
        },
        off(ev, fn) { stListeners.get(ev)?.delete(fn); },
        emit(ev, ...args) {
            for (const fn of Array.from(stListeners.get(ev) || [])) fn(...args);
        },
    };
    const eventTypes = { CHAT_LOADED: 'chat_loaded', MESSAGE_SENT: 'message_sent' };
    const win = {
        isSecureContext,
        innerHeight,
        devicePixelRatio: dpr,
        screen: { width: screenWidth, height: screenHeight },
        navigator: nav,
        location: loc,
        document: doc,
        visualViewport,
        localStorage: storage,
        Event: globalThis.Event,
        requestAnimationFrame: (cb) => { cb(16); return 1; },
        cancelAnimationFrame: () => {},
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
        addEventListener: winBus.addEventListener.bind(winBus),
        removeEventListener: winBus.removeEventListener.bind(winBus),
        dispatchEvent: winBus.dispatchEvent.bind(winBus),
        SillyTavern: {
            getContext: () => ({
                chatId,
                characterId: 0,
                characters: [{ avatar: 'char.png' }],
                powerUserSettings: { chat_truncation: 0 },
                extensionSettings: {},
                eventSource,
                eventTypes,
            }),
        },
    };
    return {
        win,
        doc,
        docEl,
        body,
        nav,
        loc,
        storage,
        cssProps,
        textarea,
        chatEl,
        visualViewport,
        eventSource,
        eventTypes,
        getListenerCounts: () => ({
            doc: docBus.getAddedCount(),
            win: winBus.getAddedCount(),
            vv: vvBus.getAddedCount(),
        }),
    };
}

function resetThinGlobals() {
    delete globalThis.__ST_IOS_THIN_CLIENT__;
    delete globalThis.__ST_IOS_THIN_TIER__;
    delete globalThis.__ST_V12_DISABLE_TOKEN_WORKER__;
    delete globalThis.__ST_V12_DISABLE_COMPUTE_WORKER__;
    delete globalThis.__ST_LOCAL_CHAT_TRUNCATION__;
    delete globalThis.__ST_IOS_THIN_CONTROLLER__;
    delete globalThis.__ST_IOS_EMERGENCY_TRIM__;
}

test('V14.3-1: detectClientProfile & resolveIosThinClientTier classify all 9 mobile/tablet/PC profiles', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/ios-thin-client.js');

    // 1. Android 4 GB / 8 GB LAN -> standard
    for (const mem of [4, 8]) {
        const p = mod.detectClientProfile(
            { isSecureContext: false, screen: { width: 393, height: 873 }, devicePixelRatio: 3 },
            { userAgent: UA_ANDROID_CHROME, platform: 'Linux armv8l', maxTouchPoints: 5, deviceMemory: mem },
            { hostname: '192.168.1.42' },
        );
        assert.equal(p.isAndroid, true);
        assert.equal(p.isAndroidTablet, false);
        assert.equal(p.isAndroidPhone, true);
        assert.equal(p.isLan, true);
        assert.equal(p.isLowRamMobile, false);
        assert.equal(mod.resolveIosThinClientTier('auto', p), 'standard');
    }

    // 2. Android 4 GB / 8 GB local Termux (127.0.0.1) -> off
    for (const mem of [4, 8]) {
        const p = mod.detectClientProfile(
            { isSecureContext: true, screen: { width: 393, height: 873 }, devicePixelRatio: 3 },
            { userAgent: UA_ANDROID_CHROME, platform: 'Linux armv8l', maxTouchPoints: 5, deviceMemory: mem },
            { hostname: '127.0.0.1' },
        );
        assert.equal(p.isAndroid, true);
        assert.equal(p.isAndroidPhone, true);
        assert.equal(p.isLan, false);
        assert.equal(p.isLowRamMobile, false);
        assert.equal(mod.resolveIosThinClientTier('auto', p), 'off');
    }

    // 3. Android 2-3 GB -> ultra
    for (const mem of [2, 3]) {
        const p = mod.detectClientProfile(
            { isSecureContext: false, screen: { width: 360, height: 780 }, devicePixelRatio: 2 },
            { userAgent: UA_ANDROID_CHROME, platform: 'Linux armv8l', maxTouchPoints: 5, deviceMemory: mem },
            { hostname: '192.168.1.42' },
        );
        assert.equal(p.isLowRamMobile, true);
        assert.equal(mod.resolveIosThinClientTier('auto', p), 'ultra');
    }

    // 4. Compact no-deviceMemory Firefox Android (360x740 @2x) -> ultra
    const ffCompact = mod.detectClientProfile(
        { isSecureContext: false, screen: { width: 360, height: 740 }, devicePixelRatio: 2 },
        { userAgent: UA_ANDROID_FIREFOX, platform: 'Linux armv8l', maxTouchPoints: 5, deviceMemory: undefined },
        { hostname: '192.168.1.42' },
    );
    assert.equal(ffCompact.isAndroidPhone, true);
    assert.equal(ffCompact.isAndroidTablet, false);
    assert.equal(ffCompact.deviceMemory, 0);
    assert.equal(ffCompact.isLowRamMobile, true);
    assert.equal(mod.resolveIosThinClientTier('auto', ffCompact), 'ultra');

    // 5. Larger 3x no-deviceMemory Firefox Android (412x915 @3x): LAN -> standard, local -> off
    const ffLargeLan = mod.detectClientProfile(
        { isSecureContext: false, screen: { width: 412, height: 915 }, devicePixelRatio: 3 },
        { userAgent: UA_ANDROID_FIREFOX, platform: 'Linux armv8l', maxTouchPoints: 5, deviceMemory: undefined },
        { hostname: '192.168.1.42' },
    );
    assert.equal(ffLargeLan.isAndroidPhone, true);
    assert.equal(ffLargeLan.isLowRamMobile, false);
    assert.equal(mod.resolveIosThinClientTier('auto', ffLargeLan), 'standard');

    const ffLargeLocal = mod.detectClientProfile(
        { isSecureContext: true, screen: { width: 412, height: 915 }, devicePixelRatio: 3 },
        { userAgent: UA_ANDROID_FIREFOX, platform: 'Linux armv8l', maxTouchPoints: 5, deviceMemory: undefined },
        { hostname: '127.0.0.1' },
    );
    assert.equal(mod.resolveIosThinClientTier('auto', ffLargeLocal), 'off');

    // 6. Android tablet (800x1280 @2x, deviceMemory=undefined): LAN -> standard (NEVER ultra), local -> off
    const androidTabletLan = mod.detectClientProfile(
        { isSecureContext: false, screen: { width: 800, height: 1280 }, devicePixelRatio: 2 },
        { userAgent: UA_ANDROID_TABLET, platform: 'Linux armv8l', maxTouchPoints: 5, deviceMemory: undefined },
        { hostname: '192.168.1.42' },
    );
    assert.equal(androidTabletLan.isAndroid, true);
    assert.equal(androidTabletLan.isAndroidTablet, true);
    assert.equal(androidTabletLan.isAndroidPhone, false);
    assert.equal(androidTabletLan.isLowRamMobile, false);
    assert.equal(mod.resolveIosThinClientTier('auto', androidTabletLan), 'standard');

    const androidTabletLocal = mod.detectClientProfile(
        { isSecureContext: true, screen: { width: 800, height: 1280 }, devicePixelRatio: 2 },
        { userAgent: UA_ANDROID_TABLET, platform: 'Linux armv8l', maxTouchPoints: 5, deviceMemory: undefined },
        { hostname: '127.0.0.1' },
    );
    assert.equal(mod.resolveIosThinClientTier('auto', androidTabletLocal), 'off');

    // 7. iPad (MacIntel + 5, 820x1180 @2x) -> standard (NEVER ultra)
    const ipad = mod.detectClientProfile(
        { isSecureContext: false, screen: { width: 820, height: 1180 }, devicePixelRatio: 2 },
        { userAgent: UA_IPADOS_DESKTOP, platform: 'MacIntel', maxTouchPoints: 5 },
        { hostname: '192.168.1.42' },
    );
    assert.equal(ipad.isIPad, true);
    assert.equal(ipad.isLowRamMobile, false);
    assert.equal(mod.resolveIosThinClientTier('auto', ipad), 'standard');

    // 8. Compact 2x iOS (375x667 @2x) -> ultra
    const iosCompact = mod.detectClientProfile(
        { isSecureContext: false, screen: { width: 375, height: 667 }, devicePixelRatio: 2 },
        { userAgent: UA_IOS_PHONE, platform: 'iPhone', maxTouchPoints: 5 },
        { hostname: '192.168.1.42' },
    );
    assert.equal(iosCompact.isLowRamMobile, true);
    assert.equal(mod.resolveIosThinClientTier('auto', iosCompact), 'ultra');

    // 9. PC desktop (127.0.0.1) -> off
    const pc = mod.detectClientProfile(
        { isSecureContext: true, screen: { width: 1920, height: 1080 }, devicePixelRatio: 1 },
        { userAgent: UA_WINDOWS_PC, platform: 'Win32', maxTouchPoints: 0, deviceMemory: 16 },
        { hostname: '127.0.0.1' },
    );
    assert.equal(pc.isAndroid, false);
    assert.equal(pc.isAndroidTablet, false);
    assert.equal(pc.isAndroidPhone, false);
    assert.equal(mod.resolveIosThinClientTier('auto', pc), 'off');
});

test('V14.3-1: local high-RAM Android (tier off) attaches --st-vv-height & draft recovery without Thin-Client globals/trim; PC attaches neither', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/ios-thin-client.js');

    resetThinGlobals();
    try {
        let emergencyTrimCalls = 0;
        let mediaTrimCalls = 0;
        globalThis.__ST_V8_TRIM_MEDIA_LRU__ = () => { mediaTrimCalls++; };

        const localAndroidEnv = createDeviceEnv({
            userAgent: UA_ANDROID_CHROME,
            deviceMemory: 8,
            screenWidth: 393,
            screenHeight: 873,
            dpr: 3,
            hostname: '127.0.0.1',
            innerHeight: 873,
            vvHeight: 540,
        });
        const ctrl = mod.initIosThinClient({
            getPrefs: () => ({ iosThinClient: 'auto' }),
            onEmergencyTrim: () => { emergencyTrimCalls++; },
            win: /** @type {any} */ (localAndroidEnv.win),
            doc: /** @type {any} */ (localAndroidEnv.doc),
            nav: /** @type {any} */ (localAndroidEnv.nav),
            loc: /** @type {any} */ (localAndroidEnv.loc),
            storage: /** @type {any} */ (localAndroidEnv.storage),
        });

        assert.equal(ctrl.tier, 'off');
        assert.equal(ctrl.active, false);
        assert.equal(globalThis.__ST_IOS_THIN_CLIENT__, undefined);
        assert.equal(globalThis.__ST_LOCAL_CHAT_TRUNCATION__, undefined);
        assert.equal(localAndroidEnv.docEl.classList.contains('st-ios-jetsam-guard'), false);
        assert.equal(localAndroidEnv.docEl.classList.contains('st-ios-ultra-lite'), false);
        assert.equal(localAndroidEnv.cssProps.get('--st-vv-height'), '540px', 'local Android must track --st-vv-height');

        localAndroidEnv.visualViewport.height = 480;
        localAndroidEnv.visualViewport.dispatchEvent('resize');
        assert.equal(localAndroidEnv.cssProps.get('--st-vv-height'), '480px');

        localAndroidEnv.textarea.value = 'Android local draft before pagehide';
        localAndroidEnv.chatEl.scrollTop = 120;
        localAndroidEnv.win.dispatchEvent('pagehide');
        assert.equal(emergencyTrimCalls, 0, 'tier=off must NOT trigger emergency trim');
        assert.equal(mediaTrimCalls, 0, 'tier=off must NOT trigger media LRU trim');
        assert.ok(localAndroidEnv.storage.getItem(mod.IOS_RECOVERY_STORAGE_KEY), 'tier=off Android must save draft on pagehide');

        localAndroidEnv.textarea.value = '';
        localAndroidEnv.chatEl.scrollTop = 0;
        localAndroidEnv.eventSource.emit(localAndroidEnv.eventTypes.CHAT_LOADED);
        assert.equal(localAndroidEnv.textarea.value, 'Android local draft before pagehide');
        assert.ok(localAndroidEnv.chatEl.scrollTop > 0, 'tier=off Android must restore scroll position on CHAT_LOADED');

        ctrl.destroy();
        resetThinGlobals();

        // Android LAN 4 GB activates Standard tier & emergency trim
        const lanAndroidEnv = createDeviceEnv({
            userAgent: UA_ANDROID_CHROME,
            deviceMemory: 4,
            screenWidth: 393,
            screenHeight: 873,
            dpr: 3,
            hostname: '192.168.1.42',
            isSecureContext: false,
            innerHeight: 873,
            vvHeight: 540,
        });
        const lanCtrl = mod.initIosThinClient({
            getPrefs: () => ({ iosThinClient: 'auto' }),
            onEmergencyTrim: () => { emergencyTrimCalls++; },
            win: /** @type {any} */ (lanAndroidEnv.win),
            doc: /** @type {any} */ (lanAndroidEnv.doc),
            nav: /** @type {any} */ (lanAndroidEnv.nav),
            loc: /** @type {any} */ (lanAndroidEnv.loc),
            storage: /** @type {any} */ (lanAndroidEnv.storage),
        });
        assert.equal(lanCtrl.tier, 'standard');
        assert.equal(lanCtrl.active, true);
        assert.equal(globalThis.__ST_IOS_THIN_CLIENT__, true);
        assert.equal(globalThis.__ST_IOS_THIN_TIER__, 'standard');
        assert.equal(globalThis.__ST_LOCAL_CHAT_TRUNCATION__, 16);
        assert.equal(lanAndroidEnv.docEl.classList.contains('st-ios-jetsam-guard'), true);
        assert.equal(lanAndroidEnv.docEl.classList.contains('st-ios-ultra-lite'), false);
        lanAndroidEnv.win.dispatchEvent('pagehide');
        assert.equal(emergencyTrimCalls, 1);
        assert.equal(mediaTrimCalls, 1);
        lanCtrl.destroy();
        resetThinGlobals();

        // Compact no-deviceMemory Firefox Android activates Ultra tier
        const ffUltraEnv = createDeviceEnv({
            userAgent: UA_ANDROID_FIREFOX,
            deviceMemory: undefined,
            screenWidth: 360,
            screenHeight: 740,
            dpr: 2,
            hostname: '192.168.1.42',
            isSecureContext: false,
        });
        const ffCtrl = mod.initIosThinClient({
            getPrefs: () => ({ iosThinClient: 'auto' }),
            win: /** @type {any} */ (ffUltraEnv.win),
            doc: /** @type {any} */ (ffUltraEnv.doc),
            nav: /** @type {any} */ (ffUltraEnv.nav),
            loc: /** @type {any} */ (ffUltraEnv.loc),
            storage: /** @type {any} */ (ffUltraEnv.storage),
        });
        assert.equal(ffCtrl.tier, 'ultra');
        assert.equal(globalThis.__ST_IOS_THIN_TIER__, 'ultra');
        assert.equal(globalThis.__ST_LOCAL_CHAT_TRUNCATION__, 10);
        assert.equal(ffUltraEnv.docEl.classList.contains('st-ios-ultra-lite'), true);
        ffCtrl.destroy();
        resetThinGlobals();

        // PC desktop attaches NOTHING
        const pcEnv = createDeviceEnv({
            userAgent: UA_WINDOWS_PC,
            platform: 'Win32',
            maxTouchPoints: 0,
            deviceMemory: 16,
            screenWidth: 1920,
            screenHeight: 1080,
            dpr: 1,
            hostname: '127.0.0.1',
            innerHeight: 1000,
            vvHeight: 1000,
        });
        const pcCtrl = mod.initIosThinClient({
            getPrefs: () => ({ iosThinClient: 'auto' }),
            win: /** @type {any} */ (pcEnv.win),
            doc: /** @type {any} */ (pcEnv.doc),
            nav: /** @type {any} */ (pcEnv.nav),
            loc: /** @type {any} */ (pcEnv.loc),
            storage: /** @type {any} */ (pcEnv.storage),
        });
        assert.equal(pcCtrl.tier, 'off');
        assert.equal(pcCtrl.active, false);
        assert.equal(pcEnv.cssProps.has('--st-vv-height'), false);
        assert.deepEqual(pcEnv.getListenerCounts(), { doc: 0, win: 0, vv: 0 });
        pcEnv.textarea.value = 'PC draft';
        pcEnv.win.dispatchEvent('pagehide');
        assert.equal(pcEnv.storage.getItem(mod.IOS_RECOVERY_STORAGE_KEY), null);
        pcCtrl.destroy();
    } finally {
        resetThinGlobals();
        delete globalThis.__ST_V8_TRIM_MEDIA_LRU__;
    }
});

test('V14.3-1: installRootScrollLockGuard skips st-root-scroll-clip & scrollTop=0 clamp on Android keyboard open, preserves PC', async () => {
    const { installRootScrollLockGuard } = await import('../extensions/ST-SpeedBoost/runtime-guards.js');

    // 1. Android with focused #send_textarea (even before visualViewport resize settles)
    const taFocusEnv = createDeviceEnv({
        userAgent: UA_ANDROID_CHROME,
        deviceMemory: 8,
        hostname: '127.0.0.1',
        innerHeight: 873,
        vvHeight: 873,
        activeElement: { tagName: 'TEXTAREA', id: 'send_textarea' },
    });
    const taGuard = installRootScrollLockGuard({}, {
        targetWindow: /** @type {any} */ (taFocusEnv.win),
        targetDocument: /** @type {any} */ (taFocusEnv.doc),
    });
    assert.equal(taFocusEnv.docEl.classList.contains('st-root-scroll-clip'), false, 'Android must NOT get st-root-scroll-clip');
    taFocusEnv.docEl.scrollTop = 160;
    taFocusEnv.body.scrollTop = 90;
    taFocusEnv.win.dispatchEvent('scroll');
    assert.equal(taFocusEnv.docEl.scrollTop, 160, 'Android with focused textarea must NOT clamp docEl.scrollTop');
    assert.equal(taFocusEnv.body.scrollTop, 90, 'Android with focused textarea must NOT clamp body.scrollTop');
    taGuard.destroy();

    // 2. Android with visualViewport shrink >= 100px (exact 100px boundary) and no activeElement
    const vvShrinkEnv = createDeviceEnv({
        userAgent: UA_ANDROID_CHROME,
        deviceMemory: 4,
        hostname: '192.168.1.42',
        innerHeight: 800,
        vvHeight: 700,
        activeElement: null,
    });
    const vvGuard = installRootScrollLockGuard({}, {
        targetWindow: /** @type {any} */ (vvShrinkEnv.win),
        targetDocument: /** @type {any} */ (vvShrinkEnv.doc),
    });
    assert.equal(vvShrinkEnv.docEl.classList.contains('st-root-scroll-clip'), false);
    vvShrinkEnv.docEl.scrollTop = 140;
    vvShrinkEnv.win.dispatchEvent('scroll');
    assert.equal(vvShrinkEnv.docEl.scrollTop, 140, 'Android with >=100px viewport shrink must NOT clamp scrollTop');
    vvGuard.destroy();

    // 2b. Android with contenteditable activeElement skips clamp
    const ceEnv = createDeviceEnv({
        userAgent: UA_ANDROID_CHROME,
        deviceMemory: 8,
        hostname: '127.0.0.1',
        innerHeight: 873,
        vvHeight: 873,
        activeElement: {
            tagName: 'DIV',
            isContentEditable: false,
            getAttribute: (k) => (k === 'contenteditable' ? 'true' : null),
        },
    });
    const ceGuard = installRootScrollLockGuard({}, {
        targetWindow: /** @type {any} */ (ceEnv.win),
        targetDocument: /** @type {any} */ (ceEnv.doc),
    });
    ceEnv.docEl.scrollTop = 110;
    ceEnv.win.dispatchEvent('scroll');
    assert.equal(ceEnv.docEl.scrollTop, 110, 'Android with focused [contenteditable="true"] must NOT clamp scrollTop');
    ceGuard.destroy();

    // 3. PC desktop with focused textarea STILL applies st-root-scroll-clip and clamps scrollTop = 0
    const pcEnv = createDeviceEnv({
        userAgent: UA_WINDOWS_PC,
        platform: 'Win32',
        maxTouchPoints: 0,
        deviceMemory: 16,
        hostname: '127.0.0.1',
        innerHeight: 1000,
        vvHeight: 1000,
        activeElement: { tagName: 'TEXTAREA', id: 'send_textarea' },
    });
    const pcGuard = installRootScrollLockGuard({}, {
        targetWindow: /** @type {any} */ (pcEnv.win),
        targetDocument: /** @type {any} */ (pcEnv.doc),
    });
    assert.equal(pcEnv.docEl.classList.contains('st-root-scroll-clip'), true);
    pcEnv.docEl.scrollTop = 140;
    pcEnv.body.scrollTop = 80;
    pcEnv.win.dispatchEvent('scroll');
    assert.equal(pcEnv.docEl.scrollTop, 0);
    assert.equal(pcEnv.body.scrollTop, 0);
    pcGuard.destroy();
});

test('V14.3-1: st-v8-media-lru downscales to 1024px on Android LAN standard, 768px on ultra, and skips downscale on local 8GB Android', async () => {
    const mediaMod = await import('../templates/st-v8-media-lru.js');

    const prevIos = globalThis.__ST_IOS_THIN_CLIENT__;
    const prevTier = globalThis.__ST_IOS_THIN_TIER__;
    try {
        const rawB64 = Buffer.alloc(18000, 0x52).toString('base64');
        const dataUri = `data:image/png;base64,${rawB64}`;
        const makeMockImgAndDoc = () => {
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
                toBlob: (cb, mime) => cb(new Blob([new Uint8Array([1, 2, 3])], { type: mime || 'image/webp' })),
            };
            const fakeDoc = {
                createElement: (tag) => (tag === 'canvas' ? fakeCanvas : null),
                querySelectorAll: (sel) => (sel === 'img[data-st-v8-blob-key]' ? [img] : []),
            };
            return { img, fakeDoc, getDrawnDims: () => drawnDims };
        };

        // Android LAN Standard -> 1024px, 8 / 8 MB
        const stdLimits = mediaMod.resolveMediaLruLimits({
            global: { __ST_IOS_THIN_CLIENT__: true, __ST_IOS_THIN_TIER__: 'standard' },
            navigator: { userAgent: UA_ANDROID_CHROME, platform: 'Linux armv8l', maxTouchPoints: 5, deviceMemory: 8 },
        });
        assert.equal(stdLimits.maxEntries, 8);
        assert.equal(stdLimits.maxBytes, 8 * 1024 * 1024);
        assert.equal(stdLimits.maxDim, 1024);

        globalThis.__ST_IOS_THIN_CLIENT__ = true;
        globalThis.__ST_IOS_THIN_TIER__ = 'standard';
        const stdRun = makeMockImgAndDoc();
        const stdLru = new mediaMod.MediaBlobLru({ maxEntries: 20, maxBytes: 24 * 1024 * 1024, minBase64Chars: 64 });
        mediaMod.sweepChatMediaBlobs(/** @type {any} */ ({ querySelectorAll: () => [stdRun.img] }), {
            lru: stdLru,
            createUrl: () => 'blob:android-std',
            revokeUrl: () => {},
            applyLazyAttrs: false,
            doc: /** @type {any} */ (stdRun.fakeDoc),
        });
        assert.deepEqual(stdRun.getDrawnDims(), { w: 1024, h: 512 });

        // Android Ultra -> 768px, 4 / 4 MB
        globalThis.__ST_IOS_THIN_TIER__ = 'ultra';
        const ultraRun = makeMockImgAndDoc();
        const ultraLru = new mediaMod.MediaBlobLru({ maxEntries: 20, maxBytes: 24 * 1024 * 1024, minBase64Chars: 64 });
        mediaMod.sweepChatMediaBlobs(/** @type {any} */ ({ querySelectorAll: () => [ultraRun.img] }), {
            lru: ultraLru,
            createUrl: () => 'blob:android-ultra',
            revokeUrl: () => {},
            applyLazyAttrs: false,
            doc: /** @type {any} */ (ultraRun.fakeDoc),
        });
        assert.deepEqual(ultraRun.getDrawnDims(), { w: 768, h: 384 });

        // Local 8 GB Android (tier === 'off') -> 20 / 24 MB, NO forced downscale
        const localLimits = mediaMod.resolveMediaLruLimits({
            global: { __ST_IOS_THIN_TIER__: 'off' },
            navigator: { userAgent: UA_ANDROID_CHROME, platform: 'Linux armv8l', maxTouchPoints: 5, deviceMemory: 8 },
        });
        assert.equal(localLimits.maxEntries, 20);
        assert.equal(localLimits.maxBytes, 24 * 1024 * 1024);
        assert.equal(localLimits.maxDim, 0);

        delete globalThis.__ST_IOS_THIN_CLIENT__;
        globalThis.__ST_IOS_THIN_TIER__ = 'off';
        const localRun = makeMockImgAndDoc();
        const localLru = new mediaMod.MediaBlobLru({ maxEntries: 20, maxBytes: 24 * 1024 * 1024, minBase64Chars: 64 });
        mediaMod.sweepChatMediaBlobs(/** @type {any} */ ({ querySelectorAll: () => [localRun.img] }), {
            lru: localLru,
            createUrl: () => 'blob:android-local',
            revokeUrl: () => {},
            applyLazyAttrs: false,
            doc: /** @type {any} */ (localRun.fakeDoc),
        });
        assert.equal(localRun.getDrawnDims(), null, 'local 8 GB Android (tier=off) must NOT force canvas downscale');
    } finally {
        if (prevIos === undefined) delete globalThis.__ST_IOS_THIN_CLIENT__;
        else globalThis.__ST_IOS_THIN_CLIENT__ = prevIos;
        if (prevTier === undefined) delete globalThis.__ST_IOS_THIN_TIER__;
        else globalThis.__ST_IOS_THIN_TIER__ = prevTier;
    }
});

test('V14.3-1: style.css invariants, line budgets & standalone isolation', () => {
    const css = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    assert.match(
        css,
        /html\.st-ios-jetsam-guard\s+#sheld,\s*[\r\n]+html\.st-mobile-lite\s+#sheld\s*\{\s*[\r\n]+\s*max-height:\s*var\(--st-vv-height,\s*100dvh\);/,
        'style.css must apply --st-vv-height max-height to both html.st-ios-jetsam-guard #sheld and html.st-mobile-lite #sheld',
    );
    assert.equal(/html\[style\*=/i.test(css), false, 'style.css must NOT contain html[style*=...]');
    assert.equal(/html:has\(/i.test(css), false, 'style.css must NOT contain html:has(...)');

    const indexLines = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    const patcherLines = fs.readFileSync(path.join(REPO_ROOT, 'modules/patcher.mjs'), 'utf8').split(/\r?\n/).length;
    assert.ok(indexLines <= 650, `extensions/ST-SpeedBoost/index.js line count ${indexLines} exceeds 650`);
    assert.ok(patcherLines <= 600, `modules/patcher.mjs line count ${patcherLines} exceeds 600`);

    const iosThinSrc = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/ios-thin-client.js'), 'utf8');
    const guardsSrc = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/runtime-guards.js'), 'utf8');
    const mediaLruSrc = fs.readFileSync(path.join(REPO_ROOT, 'templates/st-v8-media-lru.js'), 'utf8');
    for (const [name, src] of [['ios-thin-client.js', iosThinSrc], ['runtime-guards.js', guardsSrc], ['st-v8-media-lru.js', mediaLruSrc]]) {
        assert.equal(/from\s+['"][^'"]*modules\//.test(src), false, `${name} must not import from modules/*`);
    }
});

const UA_ANDROID_SAMSUNG = 'Mozilla/5.0 (Linux; Android 15; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/130.0.0.0 Mobile Safari/537.36';
const UA_ANDROID_EDGE = 'Mozilla/5.0 (Linux; Android 15; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36 EdgA/134.0.0.0';

class MockQrElement {
    /**
     * @param {string} tagName
     * @param {any} ownerDocument
     * @param {string} [id]
     */
    constructor(tagName, ownerDocument, id = '') {
        this.tagName = String(tagName || 'div').toUpperCase();
        this.ownerDocument = ownerDocument;
        this.id = id;
        /** @type {MockQrElement[]} */
        this.children = [];
        /** @type {MockQrElement | null} */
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
    get options() { return this.children.filter((c) => c.tagName === 'OPTION'); }
    get textContent() {
        return this.children.length > 0
            ? this._textContent + this.children.map((c) => c.textContent).join('')
            : this._textContent;
    }
    set textContent(val) { this.children = []; this._innerHTML = ''; this._textContent = String(val ?? ''); }
    get innerHTML() { return this._innerHTML; }
    set innerHTML(val) { this.children = []; this._textContent = ''; this._innerHTML = String(val ?? ''); }
    setAttribute(k, v) {
        const str = String(v);
        this.attributes.set(k, str);
        if (k === 'id') this.id = str;
        if (k === 'class') this.className = str;
        if (k === 'type') this.type = str;
    }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        if (this.tagName === 'SELECT' && child.selected) this._value = child.value;
        return child;
    }
    findById(id) {
        if (this.id === id) return this;
        for (const ch of this.children) {
            const hit = ch.findById(id);
            if (hit) return hit;
        }
        return null;
    }
    addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, []);
        this.listeners.get(type)?.push(fn);
    }
    async dispatchEvent(type, evt = {}) {
        const list = this.listeners.get(type) || [];
        const eventObj = { type, target: this, currentTarget: this, preventDefault() {}, ...evt };
        for (const fn of list) await fn(eventObj);
    }
}

function createMockQrDom() {
    /** @type {any} */
    const doc = {
        body: null,
        createElement(tag) { return new MockQrElement(tag, doc); },
        getElementById(id) { return doc.body ? doc.body.findById(id) : null; },
    };
    doc.body = new MockQrElement('body', doc, 'mock_body');
    const mount = new MockQrElement('div', doc, 'st_sb_lan_qr_mount');
    doc.body.appendChild(mount);
    return { doc, mount };
}

test('V14.3-3: classifyTabResetEvent distinguishes Android browsers without desktop Chrome label & keeps iOS/PC intact', async () => {
    const { classifyTabResetEvent } = await import('../extensions/ST-SpeedBoost/diagnostics-telemetry.js');
    const now = 1_700_000_060_000;
    const prevRecord = { ts: now - 30_000, hiddenAt: now - 25_000, hadPagehide: false, hadBeforeUnload: false, heapMB: 310 };

    for (const [label, ua, expectedToken] of [
        ['Firefox Android', UA_ANDROID_FIREFOX, /Firefox/i],
        ['Samsung Internet', UA_ANDROID_SAMSUNG, /Samsung/i],
        ['Edge Android', UA_ANDROID_EDGE, /Edge/i],
    ]) {
        const bgKill = classifyTabResetEvent({
            wasDiscarded: false,
            navType: 'navigate',
            prevRecord,
            now,
            userAgent: ua,
            platform: 'Linux armv8l',
            maxTouchPoints: 5,
        });
        assert.equal(bgKill.wasReset, true, `${label} must report wasReset=true`);
        assert.match(bgKill.titleVi, /Trình duyệt di động Android/);
        assert.match(bgKill.titleVi, expectedToken);
        assert.equal(/Chrome/i.test(bgKill.titleVi), false, `${label} titleVi must NOT label as Chrome: ${bgKill.titleVi}`);
        assert.equal(/Chrome/i.test(bgKill.detailVi), false, `${label} detailVi must NOT label as Chrome: ${bgKill.detailVi}`);

        const discarded = classifyTabResetEvent({
            wasDiscarded: true,
            navType: 'navigate',
            prevRecord,
            now,
            userAgent: ua,
            platform: 'Linux armv8l',
            maxTouchPoints: 5,
        });
        assert.equal(discarded.wasReset, true);
        assert.match(discarded.titleVi, /Trình duyệt di động Android/);
        assert.match(discarded.titleVi, expectedToken);
        assert.equal(/Chrome/i.test(discarded.titleVi), false, `${label} discard titleVi must NOT label as Chrome`);
    }

    const androidChrome = classifyTabResetEvent({
        wasDiscarded: false,
        navType: 'navigate',
        prevRecord,
        now,
        userAgent: UA_ANDROID_CHROME,
        platform: 'Linux armv8l',
        maxTouchPoints: 5,
    });
    assert.equal(androidChrome.wasReset, true);
    assert.match(androidChrome.titleVi, /Chrome Android/);

    const iosReset = classifyTabResetEvent({
        wasDiscarded: false,
        navType: 'navigate',
        prevRecord,
        now,
        userAgent: UA_IOS_PHONE,
        platform: 'iPhone',
        maxTouchPoints: 5,
    });
    assert.equal(iosReset.reasonCode, 'ios_jetsam_discard');
    assert.match(iosReset.titleVi, /iOS WebKit \(Jetsam\)/);

    const pcDiscard = classifyTabResetEvent({
        wasDiscarded: true,
        navType: 'navigate',
        prevRecord,
        now,
        userAgent: UA_WINDOWS_PC,
        platform: 'Win32',
        maxTouchPoints: 0,
    });
    assert.equal(pcDiscard.reasonCode, 'chrome_discard');
    assert.equal(pcDiscard.titleVi, 'Chrome tự thu hồi / đóng băng tab khi bạn chuyển cửa sổ');

    const pcCrash = classifyTabResetEvent({
        wasDiscarded: false,
        navType: 'navigate',
        prevRecord,
        now,
        userAgent: UA_WINDOWS_PC,
        platform: 'Win32',
        maxTouchPoints: 0,
    });
    assert.equal(pcCrash.reasonCode, 'renderer_crash');
    assert.equal(pcCrash.titleVi, 'Tiến trình tab Chrome bị sập đột ngột rồi tự tải lại');
});

test('V14.3-3: drawer-ui #st_sb_ios_thin_mode copy includes both iOS & Android while keeping 4 options & localStorage', () => {
    const drawerSrc = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/drawer-ui.js'), 'utf8');
    assert.match(drawerSrc, /id="st_sb_ios_thin_mode"/);
    assert.match(drawerSrc, /Di động \/ LAN \(iOS &amp; Android\)/);
    assert.match(drawerSrc, /value="auto"/);
    assert.match(drawerSrc, /value="standard"/);
    assert.match(drawerSrc, /value="ultra"/);
    assert.match(drawerSrc, /value="off"/);
    assert.match(drawerSrc, /localStorage/);
    assert.equal(/from\s+['"][^'"]*modules\//.test(drawerSrc), false, 'drawer-ui.js must not import from modules/*');
});

test('V14.3-3: qr-lan-widget shows #st_sb_lan_qr_http_tip on http://, hides on https://, and adapts Android Termux host copy', async () => {
    const widget = await import('../extensions/ST-SpeedBoost/qr-lan-widget.js');

    const mountPayload = async (payload) => {
        const { doc, mount } = createMockQrDom();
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

    const httpAndHttps = await mountPayload({
        ok: true,
        listen: true,
        port: 8000,
        sslEnabled: false,
        whitelistMode: true,
        hasLanWhitelist: true,
        hasLegacyWhitelistTxt: false,
        primary: { name: 'Wi-Fi', address: '192.168.1.10', subnetCidr: '192.168.1.0/24', isVirtual: false, tag: 'Wi-Fi' },
        interfaces: [
            { name: 'Wi-Fi', address: '192.168.1.10', subnetCidr: '192.168.1.0/24', isVirtual: false, tag: 'Wi-Fi' },
            { name: 'SSL NIC', address: '192.168.1.11', subnetCidr: '192.168.1.0/24', isVirtual: false, tag: 'Wi-Fi' },
        ],
        urls: [
            { name: 'Wi-Fi', address: '192.168.1.10', subnetCidr: '192.168.1.0/24', url: 'http://192.168.1.10:8000', isVirtual: false, tag: 'Wi-Fi' },
            { name: 'SSL NIC', address: '192.168.1.11', subnetCidr: '192.168.1.0/24', url: 'https://192.168.1.10:8000', isVirtual: false, tag: 'Wi-Fi' },
        ],
    });
    const httpTip = httpAndHttps.doc.getElementById('st_sb_lan_qr_http_tip');
    const selectEl = httpAndHttps.doc.getElementById('st_sb_lan_qr_select');
    assert.ok(httpTip, '#st_sb_lan_qr_http_tip must exist');
    assert.notEqual(httpTip.style.display, 'none', '#st_sb_lan_qr_http_tip must be visible for http:// URL');
    assert.equal(httpTip.innerHTML, '', '#st_sb_lan_qr_http_tip must use textContent (no raw innerHTML)');
    assert.match(httpTip.textContent, /Tiếp tục tới trang web \(HTTP\)/);
    assert.match(httpTip.textContent, /http:\/\//);

    selectEl.value = selectEl.options[1].value;
    await selectEl.dispatchEvent('change');
    assert.equal(httpTip.style.display, 'none', '#st_sb_lan_qr_http_tip must hide for https:// URL');

    selectEl.value = selectEl.options[0].value;
    await selectEl.dispatchEvent('change');
    assert.notEqual(httpTip.style.display, 'none', '#st_sb_lan_qr_http_tip must reappear when switching back to http://');
    httpAndHttps.res.destroy?.();

    const androidHost = await mountPayload({
        ok: true,
        listen: false,
        hostPlatform: 'android',
        port: 8000,
        sslEnabled: false,
        whitelistMode: true,
        hasLanWhitelist: false,
        hasLegacyWhitelistTxt: false,
        primary: { name: 'wlan0', address: '192.168.1.44', subnetCidr: '192.168.1.0/24', isVirtual: false, tag: 'Wi-Fi' },
        interfaces: [{ name: 'wlan0', address: '192.168.1.44', subnetCidr: '192.168.1.0/24', isVirtual: false, tag: 'Wi-Fi' }],
        urls: [{ name: 'wlan0', address: '192.168.1.44', subnetCidr: '192.168.1.0/24', url: 'http://192.168.1.44:8000', isVirtual: false, tag: 'Wi-Fi' }],
    });
    const androidListenWarn = androidHost.doc.getElementById('st_sb_lan_qr_listen_warn');
    assert.ok(androidListenWarn);
    assert.notEqual(androidListenWarn.style.display, 'none');
    assert.match(androidListenWarn.textContent, /máy chủ Android \(Termux\)/);
    assert.match(androidListenWarn.textContent, /listen: false/);
    assert.equal(/Windows Firewall/i.test(androidListenWarn.textContent), false, 'Android Termux host must NOT mention Windows Firewall');
    androidHost.res.destroy?.();

    const omittedHost = await mountPayload({
        ok: true,
        listen: false,
        port: 8000,
        sslEnabled: false,
        whitelistMode: true,
        hasLanWhitelist: false,
        hasLegacyWhitelistTxt: false,
        primary: { name: 'Wi-Fi', address: '192.168.1.10', subnetCidr: '192.168.1.0/24', isVirtual: false, tag: 'Wi-Fi' },
        interfaces: [{ name: 'Wi-Fi', address: '192.168.1.10', subnetCidr: '192.168.1.0/24', isVirtual: false, tag: 'Wi-Fi' }],
        urls: [{ name: 'Wi-Fi', address: '192.168.1.10', subnetCidr: '192.168.1.0/24', url: 'http://192.168.1.10:8000', isVirtual: false, tag: 'Wi-Fi' }],
    });
    const pcListenWarn = omittedHost.doc.getElementById('st_sb_lan_qr_listen_warn');
    assert.ok(pcListenWarn);
    assert.match(pcListenWarn.textContent, /Windows Firewall/);
    assert.match(pcListenWarn.textContent, /listen: false/);
    omittedHost.res.destroy?.();
});

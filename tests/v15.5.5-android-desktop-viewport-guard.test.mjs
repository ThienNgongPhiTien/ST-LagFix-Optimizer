// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as iosThin from '../extensions/ST-SpeedBoost/ios-thin-client.js';
import { installRootScrollLockGuard } from '../extensions/ST-SpeedBoost/runtime-guards.js';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));

const UA_ANDROID_DESKTOP_SITE = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36';
const UA_ANDROID_MOBILE = 'Mozilla/5.0 (Linux; Android 15; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Mobile Safari/537.36';
const UA_IOS_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const UA_WINDOWS_PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36';

/** @param {string[]} [initial] */
function createMockClassList(initial = []) {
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

function createMemoryStorage() {
    const map = new Map();
    return {
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => { map.set(String(k), String(v)); },
        removeItem: (k) => { map.delete(k); },
        clear: () => { map.clear(); },
    };
}

/** @param {any} opts */
function isCaptureOpt(opts) {
    return opts === true || Boolean(opts && typeof opts === 'object' && opts.capture);
}

function createTrackedEventBus() {
    /** @type {Map<string, Set<{ fn: Function, once: boolean, capture: boolean }>>} */
    const listeners = new Map();
    let added = 0;
    let removed = 0;
    return {
        /** @param {string} type @param {Function} fn @param {any} [opts] */
        addEventListener(type, fn, opts) {
            added++;
            if (!listeners.has(type)) listeners.set(type, new Set());
            listeners.get(type)?.add({
                fn,
                once: Boolean(opts && typeof opts === 'object' && opts.once),
                capture: isCaptureOpt(opts),
            });
        },
        /** @param {string} type @param {Function} fn @param {any} [opts] */
        removeEventListener(type, fn, opts) {
            const bucket = listeners.get(type);
            if (!bucket) return;
            const cap = isCaptureOpt(opts);
            for (const rec of Array.from(bucket)) {
                if (rec.fn === fn && rec.capture === cap) {
                    bucket.delete(rec);
                    removed++;
                }
            }
        },
        /** @param {string | Record<string, any>} ev */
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
        activeCount() {
            let count = 0;
            for (const bucket of listeners.values()) count += bucket.size;
            return count;
        },
        has(type) {
            return (listeners.get(type)?.size || 0) > 0;
        },
        getCounts: () => ({ added, removed }),
    };
}

function createFakeTimers() {
    let nextId = 1;
    /** @type {Map<number, { fn: Function, ms: number }>} */
    const pending = new Map();
    return {
        /** @param {Function} fn @param {number} [ms] */
        setTimeout(fn, ms = 0) {
            const id = nextId++;
            pending.set(id, { fn, ms: Number(ms) || 0 });
            return id;
        },
        /** @param {number} id */
        clearTimeout(id) {
            pending.delete(id);
        },
        pendingCount: () => pending.size,
        pendingDelays: () => Array.from(pending.values()).map((t) => t.ms),
        flushAll() {
            const entries = Array.from(pending.entries());
            pending.clear();
            for (const [, rec] of entries) rec.fn();
        },
    };
}

/**
 * @param {{
 *   userAgent?: string,
 *   platform?: string,
 *   maxTouchPoints?: number,
 *   deviceMemory?: number,
 *   screenWidth?: number,
 *   screenHeight?: number,
 *   dpr?: number,
 *   hostname?: string,
 *   coarseNoHover?: boolean,
 *   innerHeight?: number,
 *   vvHeight?: number,
 *   vvScale?: number,
 *   activeElement?: any,
 * }} [opts]
 */
function createViewportEnv(opts = {}) {
    const {
        userAgent = UA_ANDROID_DESKTOP_SITE,
        platform = 'Linux x86_64',
        maxTouchPoints = 5,
        deviceMemory = 8,
        screenWidth = 360,
        screenHeight = 800,
        dpr = 3.0,
        hostname = '192.168.1.50',
        coarseNoHover = false,
        innerHeight = 1624,
        vvHeight = 1624,
        vvScale = 1,
        activeElement = null,
    } = opts;

    const storage = createMemoryStorage();
    const cssProps = new Map();
    const docBus = createTrackedEventBus();
    const winBus = createTrackedEventBus();
    const vvBus = createTrackedEventBus();
    const timers = createFakeTimers();

    const docEl = {
        classList: createMockClassList(),
        scrollTop: 0,
        scrollLeft: 0,
        style: {
            setProperty: (k, v) => cssProps.set(k, String(v)),
            getPropertyValue: (k) => cssProps.get(k) || '',
            removeProperty: (k) => { cssProps.delete(k); },
        },
    };
    const body = {
        classList: createMockClassList(),
        scrollTop: 0,
        scrollLeft: 0,
    };
    const doc = {
        documentElement: docEl,
        body,
        visibilityState: 'visible',
        activeElement,
        getElementById: () => null,
        addEventListener: docBus.addEventListener.bind(docBus),
        removeEventListener: docBus.removeEventListener.bind(docBus),
        dispatchEvent: docBus.dispatchEvent.bind(docBus),
    };
    const visualViewport = {
        height: vvHeight,
        scale: vvScale,
        addEventListener: vvBus.addEventListener.bind(vvBus),
        removeEventListener: vvBus.removeEventListener.bind(vvBus),
        dispatchEvent: vvBus.dispatchEvent.bind(vvBus),
    };
    const nav = {
        userAgent,
        platform,
        maxTouchPoints,
        deviceMemory,
    };
    const loc = { hostname };
    const win = {
        isSecureContext: true,
        innerHeight,
        devicePixelRatio: dpr,
        screen: { width: screenWidth, height: screenHeight },
        navigator: nav,
        location: loc,
        document: doc,
        visualViewport,
        localStorage: storage,
        matchMedia(query) {
            if (coarseNoHover) {
                return { matches: query === '(pointer: coarse)' || query === '(hover: none)' };
            }
            return { matches: false };
        },
        requestAnimationFrame: (cb) => { cb(16); return 1; },
        cancelAnimationFrame: () => {},
        setTimeout: timers.setTimeout.bind(timers),
        clearTimeout: timers.clearTimeout.bind(timers),
        addEventListener: winBus.addEventListener.bind(winBus),
        removeEventListener: winBus.removeEventListener.bind(winBus),
        dispatchEvent: winBus.dispatchEvent.bind(winBus),
    };

    return { win, doc, nav, loc, storage, docEl, body, visualViewport, cssProps, docBus, winBus, vvBus, timers };
}

function resetIosThinGlobals() {
    delete globalThis.__ST_IOS_THIN_CLIENT__;
    delete globalThis.__ST_IOS_THIN_TIER__;
    delete globalThis.__ST_V12_DISABLE_TOKEN_WORKER__;
    delete globalThis.__ST_V12_DISABLE_COMPUTE_WORKER__;
    delete globalThis.__ST_LOCAL_CHAT_TRUNCATION__;
    delete globalThis.__ST_IOS_THIN_CONTROLLER__;
}

test('V15.5.5-1 [Pinch-Zoom Viewport Guard]: computeEffectiveViewportHeight & initIosThinClient prevent 2x pinch-zoom collapse', () => {
    resetIosThinGlobals();
    try {
        assert.equal(
            typeof iosThin.computeEffectiveViewportHeight,
            'function',
            'ios-thin-client.js must export computeEffectiveViewportHeight',
        );

        assert.equal(
            iosThin.computeEffectiveViewportHeight({ innerHeight: 1624, visualViewport: { height: 812, scale: 2.0 } }),
            1624,
            '2x pinch-zoom with keyboard closed must compute effective height 1624 (not 812)',
        );
        assert.equal(
            iosThin.computeEffectiveViewportHeight({ innerHeight: 1624, visualViewport: { height: 450, scale: 2.0 } }),
            900,
            '2x pinch-zoom with keyboard open must compute effective height 900',
        );
        assert.equal(
            iosThin.computeEffectiveViewportHeight({ innerHeight: 1624, visualViewport: { height: 80, scale: 1.0 } }),
            1624,
            'Sub-160px transition glitch when innerHeight >= 240 must clamp safely to innerHeight',
        );
        assert.equal(
            iosThin.computeEffectiveViewportHeight({ innerHeight: 844, visualViewport: { height: 510, scale: 1 } }),
            510,
            'Normal unzoomed keyboard open must preserve 510px effective height',
        );
        assert.equal(
            iosThin.computeEffectiveViewportHeight({ innerHeight: 844.4, visualViewport: null }),
            844,
            'Missing visualViewport must return Math.round(innerHeight)',
        );
        assert.equal(
            iosThin.computeEffectiveViewportHeight({ innerHeight: 1624, visualViewport: { height: 1200, scale: 0.5 } }),
            1200,
            'vv.scale < 1 must clamp scale to 1 rather than shrinking viewport height',
        );
        assert.equal(
            iosThin.computeEffectiveViewportHeight({ innerHeight: 0, visualViewport: { height: 700, scale: 1.5 } }),
            1050,
            'innerHeight === 0 must fall back safely to unzoomed visualViewport height',
        );
        assert.equal(
            iosThin.computeEffectiveViewportHeight({ innerHeight: 0, visualViewport: null }),
            0,
            'innerHeight === 0 with missing visualViewport must return 0',
        );
        assert.equal(
            iosThin.computeEffectiveViewportHeight({ innerHeight: Number.POSITIVE_INFINITY, visualViewport: { height: 700, scale: 1 } }),
            700,
            'Non-finite innerHeight (Infinity) must fall back safely to visualViewport height',
        );
        assert.equal(
            iosThin.computeEffectiveViewportHeight({ innerHeight: Number.POSITIVE_INFINITY, visualViewport: null }),
            0,
            'Non-finite innerHeight (Infinity) with missing visualViewport must return 0',
        );

        const env = createViewportEnv({
            innerHeight: 1624,
            vvHeight: 812,
            vvScale: 2.0,
        });
        const ctrl = iosThin.initIosThinClient({
            getPrefs: () => ({ iosThinClient: 'auto' }),
            win: /** @type {any} */ (env.win),
            doc: /** @type {any} */ (env.doc),
            nav: /** @type {any} */ (env.nav),
            loc: /** @type {any} */ (env.loc),
            storage: /** @type {any} */ (env.storage),
        });

        assert.equal(env.cssProps.get('--st-vv-height'), '1624px', '2x pinch-zoom must keep --st-vv-height at 1624px');
        assert.equal(ctrl.isKeyboardOpen(), false, '2x pinch-zoom with keyboard closed must NOT report keyboard open');

        env.visualViewport.height = 450;
        env.visualViewport.scale = 2.0;
        env.visualViewport.dispatchEvent('resize');
        assert.equal(env.cssProps.get('--st-vv-height'), '900px', '2x pinch-zoom + keyboard open must set --st-vv-height to 900px');
        assert.equal(ctrl.isKeyboardOpen(), true, '2x pinch-zoom + keyboard open must report keyboard open');

        env.visualViewport.height = 80;
        env.visualViewport.scale = 1.0;
        env.visualViewport.dispatchEvent('resize');
        assert.equal(env.cssProps.get('--st-vv-height'), '1624px', 'Sub-160px glitch must recover to 1624px');
        assert.equal(ctrl.isKeyboardOpen(), false);

        env.win.innerHeight = 844;
        env.visualViewport.height = 510;
        env.visualViewport.scale = 1;
        env.visualViewport.dispatchEvent('resize');
        assert.equal(env.cssProps.get('--st-vv-height'), '510px', 'Normal unzoomed keyboard open must set --st-vv-height to 510px');
        assert.equal(ctrl.isKeyboardOpen(), true, 'Normal unzoomed keyboard open must report keyboard open');

        ctrl.destroy();
    } finally {
        resetIosThinGlobals();
    }
});

test('V15.5.5-2 [Keyboard Dismiss Recovery]: window.resize, orientationchange, and focusout restore --st-vv-height and destroy cleans all listeners', () => {
    resetIosThinGlobals();
    try {
        const env = createViewportEnv({
            innerHeight: 1624,
            vvHeight: 800,
            vvScale: 1,
        });
        const ctrl = iosThin.initIosThinClient({
            getPrefs: () => ({ iosThinClient: 'auto' }),
            win: /** @type {any} */ (env.win),
            doc: /** @type {any} */ (env.doc),
            nav: /** @type {any} */ (env.nav),
            loc: /** @type {any} */ (env.loc),
            storage: /** @type {any} */ (env.storage),
        });

        assert.equal(env.cssProps.get('--st-vv-height'), '800px');

        // 1. Recovery via window.resize without trailing visualViewport resize
        env.visualViewport.height = 1624;
        env.win.dispatchEvent('resize');
        assert.equal(env.cssProps.get('--st-vv-height'), '1624px', 'window.resize must restore --st-vv-height to 1624px');

        // 2. Recovery via orientationchange without trailing visualViewport resize
        env.visualViewport.height = 800;
        env.visualViewport.dispatchEvent('resize');
        assert.equal(env.cssProps.get('--st-vv-height'), '800px');
        env.visualViewport.height = 1624;
        env.win.dispatchEvent('orientationchange');
        assert.equal(env.cssProps.get('--st-vv-height'), '1624px', 'orientationchange must restore --st-vv-height to 1624px');

        // 3. Recovery via focusout on TEXTAREA with debounced 180ms timer
        env.visualViewport.height = 800;
        env.visualViewport.dispatchEvent('resize');
        assert.equal(env.cssProps.get('--st-vv-height'), '800px');
        env.visualViewport.height = 1624;
        env.doc.dispatchEvent({ type: 'focusout', target: { tagName: 'TEXTAREA' } });
        assert.equal(env.timers.pendingCount(), 1, 'focusout on TEXTAREA must schedule a single debounced timer');
        assert.deepEqual(env.timers.pendingDelays(), [180], 'focusout debounce timer must be 180ms');
        env.timers.flushAll();
        assert.equal(env.cssProps.get('--st-vv-height'), '1624px', 'focusout timer must restore --st-vv-height to 1624px');

        // Non-editable focusout should NOT schedule timer
        env.doc.dispatchEvent({ type: 'focusout', target: { tagName: 'DIV', isContentEditable: false } });
        assert.equal(env.timers.pendingCount(), 0, 'focusout on non-editable DIV must not schedule viewport sync timer');

        // Schedule a pending focusout timer right before destroy() to confirm cleanup cancels it with receiver === win
        let clearTimeoutBadThis = false;
        const origClearTimeout = env.win.clearTimeout;
        env.win.clearTimeout = function strictClearTimeout(id) {
            if (this !== env.win) {
                clearTimeoutBadThis = true;
                throw new TypeError('Illegal invocation');
            }
            return origClearTimeout(id);
        };
        env.doc.dispatchEvent({ type: 'focusout', target: { tagName: 'INPUT' } });
        assert.equal(env.timers.pendingCount(), 1);

        ctrl.destroy();
        assert.equal(clearTimeoutBadThis, false, 'clearFocusOutTimer must preserve win as receiver when calling win.clearTimeout');
        assert.equal(env.timers.pendingCount(), 0, 'destroy() must cancel pending focusOutTimer');
        assert.equal(env.vvBus.activeCount(), 0, 'destroy() must remove all visualViewport listeners');
        assert.equal(env.winBus.activeCount(), 0, 'destroy() must remove all window listeners');
        assert.equal(env.docBus.activeCount(), 0, 'destroy() must remove all document listeners');
    } finally {
        resetIosThinGlobals();
    }
});

test('V15.5.5-3 [Android Desktop Root Classes]: applies st-android-desktop-guard & st-android-desktop-phone accurately with zero false positives', () => {
    resetIosThinGlobals();
    try {
        // 1. Android phone in Desktop Mode -> BOTH classes, preserved on setMode('off'), removed on destroy()
        const phoneEnv = createViewportEnv({
            userAgent: UA_ANDROID_DESKTOP_SITE,
            platform: 'Linux x86_64',
            maxTouchPoints: 5,
            screenWidth: 360,
            screenHeight: 800,
            dpr: 3.0,
            hostname: '192.168.1.50',
        });
        const phoneCtrl = iosThin.initIosThinClient({
            getPrefs: () => ({ iosThinClient: 'auto' }),
            win: /** @type {any} */ (phoneEnv.win),
            doc: /** @type {any} */ (phoneEnv.doc),
            nav: /** @type {any} */ (phoneEnv.nav),
            loc: /** @type {any} */ (phoneEnv.loc),
            storage: /** @type {any} */ (phoneEnv.storage),
        });
        assert.equal(phoneEnv.docEl.classList.contains('st-android-desktop-guard'), true);
        assert.equal(phoneEnv.docEl.classList.contains('st-android-desktop-phone'), true);

        phoneCtrl.setMode('off');
        assert.equal(phoneEnv.docEl.classList.contains('st-ios-jetsam-guard'), false);
        assert.equal(
            phoneEnv.docEl.classList.contains('st-android-desktop-guard'),
            true,
            'setMode("off") must NOT remove st-android-desktop-guard',
        );
        assert.equal(
            phoneEnv.docEl.classList.contains('st-android-desktop-phone'),
            true,
            'setMode("off") must NOT remove st-android-desktop-phone',
        );

        phoneCtrl.destroy();
        assert.equal(phoneEnv.docEl.classList.contains('st-android-desktop-guard'), false, 'destroy() must remove st-android-desktop-guard');
        assert.equal(phoneEnv.docEl.classList.contains('st-android-desktop-phone'), false, 'destroy() must remove st-android-desktop-phone');
        resetIosThinGlobals();

        // 2. Android tablet in Desktop Mode -> st-android-desktop-guard ONLY (NOT st-android-desktop-phone)
        const tabletEnv = createViewportEnv({
            userAgent: UA_ANDROID_DESKTOP_SITE,
            platform: 'Linux x86_64',
            maxTouchPoints: 5,
            screenWidth: 800,
            screenHeight: 1280,
            dpr: 2.5,
            coarseNoHover: true,
            hostname: '192.168.1.50',
        });
        const tabletCtrl = iosThin.initIosThinClient({
            getPrefs: () => ({ iosThinClient: 'auto' }),
            win: /** @type {any} */ (tabletEnv.win),
            doc: /** @type {any} */ (tabletEnv.doc),
            nav: /** @type {any} */ (tabletEnv.nav),
            loc: /** @type {any} */ (tabletEnv.loc),
            storage: /** @type {any} */ (tabletEnv.storage),
        });
        assert.equal(tabletEnv.docEl.classList.contains('st-android-desktop-guard'), true);
        assert.equal(tabletEnv.docEl.classList.contains('st-android-desktop-phone'), false);
        tabletCtrl.destroy();
        assert.equal(tabletEnv.docEl.classList.contains('st-android-desktop-guard'), false);
        resetIosThinGlobals();

        // 3. Real Linux PC, Windows PC, iOS iPhone, and standard Android mobile UA -> NEITHER class
        const negativeCases = [
            ['Real Linux PC', {
                userAgent: UA_ANDROID_DESKTOP_SITE,
                platform: 'Linux x86_64',
                maxTouchPoints: 0,
                screenWidth: 1920,
                screenHeight: 1080,
                dpr: 1,
                hostname: '127.0.0.1',
            }],
            ['Windows PC', {
                userAgent: UA_WINDOWS_PC,
                platform: 'Win32',
                maxTouchPoints: 0,
                screenWidth: 1920,
                screenHeight: 1080,
                dpr: 1,
                hostname: '127.0.0.1',
            }],
            ['iOS iPhone', {
                userAgent: UA_IOS_IPHONE,
                platform: 'iPhone',
                maxTouchPoints: 5,
                screenWidth: 390,
                screenHeight: 844,
                dpr: 3,
                hostname: '192.168.1.50',
            }],
            ['Standard Android Mobile UA', {
                userAgent: UA_ANDROID_MOBILE,
                platform: 'Linux armv8l',
                maxTouchPoints: 5,
                screenWidth: 393,
                screenHeight: 873,
                dpr: 3,
                hostname: '192.168.1.50',
            }],
        ];

        for (const [label, opts] of negativeCases) {
            const env = createViewportEnv(opts);
            const ctrl = iosThin.initIosThinClient({
                getPrefs: () => ({ iosThinClient: 'auto' }),
                win: /** @type {any} */ (env.win),
                doc: /** @type {any} */ (env.doc),
                nav: /** @type {any} */ (env.nav),
                loc: /** @type {any} */ (env.loc),
                storage: /** @type {any} */ (env.storage),
            });
            assert.equal(env.docEl.classList.contains('st-android-desktop-guard'), false, `${label}: must NOT add st-android-desktop-guard`);
            assert.equal(env.docEl.classList.contains('st-android-desktop-phone'), false, `${label}: must NOT add st-android-desktop-phone`);
            ctrl.destroy();
            resetIosThinGlobals();
        }
    } finally {
        resetIosThinGlobals();
    }
});

test('V15.5.5-4 [Root Scroll Guard]: preserves pinch-pan at 2x zoom, snaps stray scrollLeft at 1x on Android Desktop Mode, preserves PC clip', () => {
    resetIosThinGlobals();
    try {
        // 1. Android Desktop Mode at 2x pinch-zoom (keyboard closed): controller does NOT falsely mark keyboard open,
        //    and root scroll guard preserves pinch-pan scrollTop/scrollLeft.
        const zoomedEnv = createViewportEnv({
            userAgent: UA_ANDROID_DESKTOP_SITE,
            platform: 'Linux x86_64',
            maxTouchPoints: 5,
            screenWidth: 360,
            screenHeight: 800,
            dpr: 3,
            hostname: '192.168.1.50',
            innerHeight: 1624,
            vvHeight: 812,
            vvScale: 2.0,
            activeElement: null,
        });
        const thinCtrl = iosThin.initIosThinClient({
            getPrefs: () => ({ iosThinClient: 'auto' }),
            win: /** @type {any} */ (zoomedEnv.win),
            doc: /** @type {any} */ (zoomedEnv.doc),
            nav: /** @type {any} */ (zoomedEnv.nav),
            loc: /** @type {any} */ (zoomedEnv.loc),
            storage: /** @type {any} */ (zoomedEnv.storage),
        });
        assert.equal(thinCtrl.isKeyboardOpen(), false, '2x pinch-zoom must NOT falsely trigger isKeyboardOpen');

        const zoomGuard = installRootScrollLockGuard({}, {
            targetWindow: /** @type {any} */ (zoomedEnv.win),
            targetDocument: /** @type {any} */ (zoomedEnv.doc),
        });
        zoomedEnv.docEl.scrollTop = 210;
        zoomedEnv.docEl.scrollLeft = 140;
        zoomedEnv.body.scrollTop = 55;
        zoomedEnv.body.scrollLeft = 90;
        zoomedEnv.win.dispatchEvent('scroll');
        assert.equal(zoomedEnv.docEl.scrollTop, 210, 'Pinch-pan must NOT clamp docEl.scrollTop');
        assert.equal(zoomedEnv.docEl.scrollLeft, 140, 'Pinch-pan must NOT clamp docEl.scrollLeft');
        assert.equal(zoomedEnv.body.scrollTop, 55, 'Pinch-pan must NOT clamp body.scrollTop');
        assert.equal(zoomedEnv.body.scrollLeft, 90, 'Pinch-pan must NOT clamp body.scrollLeft');

        // 2. Return to 1.0x zoom (keyboard closed): snaps stray docEl.scrollLeft, body.scrollLeft, and scrollTop to 0
        zoomedEnv.visualViewport.scale = 1.0;
        zoomedEnv.visualViewport.height = 1624;
        zoomedEnv.win.dispatchEvent('scroll');
        assert.equal(zoomedEnv.docEl.scrollTop, 0, 'Unzoomed Android Desktop Mode must snap docEl.scrollTop to 0');
        assert.equal(zoomedEnv.body.scrollTop, 0, 'Unzoomed Android Desktop Mode must snap body.scrollTop to 0');
        assert.equal(zoomedEnv.docEl.scrollLeft, 0, 'Unzoomed Android Desktop Mode must snap stray docEl.scrollLeft to 0');
        assert.equal(zoomedEnv.body.scrollLeft, 0, 'Unzoomed Android Desktop Mode must snap stray body.scrollLeft to 0');

        // 2b. Standalone guard (without controller) with tiny 1.02x scale noise where raw ih-vv.height >= 100
        //     must NOT falsely think keyboard is open and must still snap drift back to 0
        zoomGuard.destroy();
        thinCtrl.destroy();
        resetIosThinGlobals();

        const subtleScaleEnv = createViewportEnv({
            innerHeight: 1624,
            vvHeight: 1520,
            vvScale: 1.02,
            activeElement: null,
        });
        const subtleGuard = installRootScrollLockGuard({}, {
            targetWindow: /** @type {any} */ (subtleScaleEnv.win),
            targetDocument: /** @type {any} */ (subtleScaleEnv.doc),
        });
        subtleScaleEnv.docEl.scrollLeft = 75;
        subtleScaleEnv.body.scrollLeft = 30;
        subtleScaleEnv.win.dispatchEvent('scroll');
        assert.equal(subtleScaleEnv.docEl.scrollLeft, 0, 'Scale-aware keyboard check must not falsely skip snap at 1.02x');
        assert.equal(subtleScaleEnv.body.scrollLeft, 0);
        subtleGuard.destroy();

        // 3. Real desktop PC still applies st-root-scroll-clip and clamps scrollTop = 0
        const pcEnv = createViewportEnv({
            userAgent: UA_WINDOWS_PC,
            platform: 'Win32',
            maxTouchPoints: 0,
            screenWidth: 1920,
            screenHeight: 1080,
            dpr: 1,
            hostname: '127.0.0.1',
            innerHeight: 1000,
            vvHeight: 1000,
            vvScale: 1,
            activeElement: { tagName: 'TEXTAREA' },
        });
        const pcGuard = installRootScrollLockGuard({}, {
            targetWindow: /** @type {any} */ (pcEnv.win),
            targetDocument: /** @type {any} */ (pcEnv.doc),
        });
        assert.equal(pcEnv.docEl.classList.contains('st-root-scroll-clip'), true, 'Real desktop PC must keep st-root-scroll-clip');
        pcEnv.docEl.scrollTop = 180;
        pcEnv.body.scrollTop = 45;
        pcEnv.win.dispatchEvent('scroll');
        assert.equal(pcEnv.docEl.scrollTop, 0);
        assert.equal(pcEnv.body.scrollTop, 0);
        pcGuard.destroy();
    } finally {
        resetIosThinGlobals();
    }
});

test('V15.5.5-5 [style.css Contract & Invariants]: Android Desktop anti-shrink rules present and zero forbidden selectors', () => {
    const css = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/style.css'), 'utf8');

    assert.match(
        css,
        /html\.st-android-desktop-guard:not\(\.st-v9-compat\)\s*\{[^}]*max-width:\s*100%\s*!important;/s,
        'style.css must lock max-width: 100% !important on html.st-android-desktop-guard:not(.st-v9-compat)',
    );
    assert.match(
        css,
        /@media\s*\(\s*min-width:\s*1001px\s*\)\s*\{[\s\S]*html\.st-android-desktop-guard:not\(\.st-v9-compat\)\s*\{[^}]*overflow-x:\s*clip\s*!important;[\s\S]*html\.st-android-desktop-guard:not\(\.st-v9-compat\)\s*>\s*body:not\(\.scrollY\)\s*\{[^}]*position:\s*relative;[^}]*overflow-x:\s*clip\s*!important;/,
        'style.css must apply overflow-x: clip !important and body position: relative inside @media (min-width: 1001px) for Android Desktop Mode',
    );
    assert.equal(
        /html\.st-android-desktop-guard:not\(\.st-v9-compat\)\s+#chat\s*>\s*\.mes\s+\.mes_text\s*\{[^}]*overflow-x:\s*auto;/s.test(css),
        false,
        'style.css must NOT set overflow-x: auto directly on #chat > .mes .mes_text',
    );
    assert.match(
        css,
        /html\.st-android-desktop-guard:not\(\.st-v9-compat\)\s+#chat\s*>\s*\.mes\s+\.mes_text\s*>\s*table,[\s\S]*?html\.st-android-desktop-guard:not\(\.st-v9-compat\)\s+#chat\s*>\s*\.mes\s+\.mes_text\s*>\s*pre\s*\{[^}]*overflow-x:\s*auto;[^}]*max-width:\s*100%;/s,
        'style.css must scope overflow-x: auto strictly to #chat > .mes .mes_text > table and > pre',
    );
    assert.match(
        css,
        /@media\s*\(\s*orientation:\s*portrait\s*\)\s+and\s+\(\s*min-width:\s*1001px\s*\)\s*\{[\s\S]*html\.st-android-desktop-phone:not\(\.st-v9-compat\)\s+#sheld,[\s\S]*width:\s*100dvw\s*!important;/,
        'style.css must keep portrait Android Desktop phones full-width (100dvw) above 1000px',
    );
    const portraitBlockMatch = css.match(/@media\s*\(\s*orientation:\s*portrait\s*\)\s+and\s+\(\s*min-width:\s*1001px\s*\)\s*\{([\s\S]*?)\n\}/);
    assert.ok(portraitBlockMatch, 'style.css must define @media (orientation: portrait) and (min-width: 1001px) block');
    const portraitBlock = portraitBlockMatch[1];
    assert.match(
        portraitBlock,
        /html\.st-android-desktop-phone:not\(\.st-v9-compat\)\s+#left-nav-panel,\s*[\r\n]+\s*html\.st-android-desktop-phone:not\(\.st-v9-compat\)\s+#right-nav-panel\s*\{[^}]*top:\s*var\(--topBarBlockSize\)\s*!important;[^}]*max-height:\s*calc\(100dvh\s*-\s*var\(--topBarBlockSize\)\)\s*!important;/s,
        'Portrait >1000px block must keep #left-nav-panel and #right-nav-panel below top-bar via top & max-height without displacing .drawer-content',
    );

    assert.equal(/html\[style\*=/i.test(css), false, 'style.css must contain ZERO html[style*=...] selectors');
    assert.equal(/html:has\(/i.test(css), false, 'style.css must contain ZERO html:has(...) selectors');
});

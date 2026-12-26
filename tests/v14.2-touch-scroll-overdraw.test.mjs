// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));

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

function createFakeObserverEnv() {
    /** @type {Map<string, Array<{ fn: (ev: any) => void, opts?: any }>>} */
    const docListeners = new Map();
    const doc = {
        nodeType: 9,
        documentElement: { nodeType: 1, tagName: 'HTML', id: '' },
        body: { nodeType: 1, tagName: 'BODY', id: '' },
        addEventListener(type, fn, opts) {
            const list = docListeners.get(type) || [];
            list.push({ fn, opts });
            docListeners.set(type, list);
        },
        removeEventListener(type, fn, opts) {
            const capture = opts === true || Boolean(opts && typeof opts === 'object' && opts.capture);
            const list = docListeners.get(type) || [];
            docListeners.set(type, list.filter((e) => {
                const entryCapture = e.opts === true || Boolean(e.opts && typeof e.opts === 'object' && e.opts.capture);
                return !(e.fn === fn && entryCapture === capture);
            }));
        },
        dispatchEvent(type, ev = {}) {
            for (const entry of Array.from(docListeners.get(type) || [])) {
                entry.fn(ev);
            }
        },
        getListeners(type) {
            return [...(docListeners.get(type) || [])];
        },
    };
    const chatEl = { nodeType: 1, tagName: 'DIV', id: 'chat' };

    let fakeNow = 1000;
    let nextTimerId = 1;
    /** @type {Map<number, { fn: () => void, at: number, delay: number }>} */
    const timers = new Map();
    /** @type {number[]} */
    const scheduledDelays = [];

    const setTimeoutFake = (fn, delay = 0) => {
        const id = nextTimerId++;
        const d = Number(delay || 0);
        scheduledDelays.push(d);
        timers.set(id, { fn, at: fakeNow + d, delay: d });
        return id;
    };
    const clearTimeoutFake = (id) => {
        timers.delete(id);
    };
    const advanceTime = (ms) => {
        const target = fakeNow + ms;
        while (true) {
            let earliest = null;
            let earliestId = null;
            for (const [id, t] of timers.entries()) {
                if (t.at <= target && (earliest === null || t.at < earliest.at)) {
                    earliest = t;
                    earliestId = id;
                }
            }
            if (!earliest || earliestId === null) break;
            fakeNow = earliest.at;
            timers.delete(earliestId);
            earliest.fn();
        }
        fakeNow = target;
    };

    /** @type {Array<{ cb: MutationCallback, inst: MockMutationObserver }>} */
    const createdObservers = [];

    class MockMutationObserver {
        /** @param {MutationCallback} cb */
        constructor(cb) {
            this.cb = cb;
            this.observed = [];
            createdObservers.push({ cb, inst: this });
        }
        observe(target, options) {
            this.observed.push({ target, options });
        }
        disconnect() {}
        takeRecords() { return []; }
        /** @param {any[]} records */
        trigger(records) {
            this.cb(records, /** @type {any} */ (this));
        }
    }

    /** @type {any} */
    const win = {
        document: doc,
        MutationObserver: MockMutationObserver,
        __ST_STREAM_ACTIVE__: false,
        __ST_IS_SCROLLING__: false,
        __ST_STREAM_SETTLED_HOOKS__: new Set(),
        setTimeout: setTimeoutFake,
        clearTimeout: clearTimeoutFake,
        performance: { now: () => fakeNow },
    };

    return {
        win,
        doc,
        chatEl,
        createdObservers,
        scheduledDelays,
        advanceTime,
    };
}

function makeRecord(overrides = {}) {
    return {
        type: 'childList',
        target: { nodeType: 1, tagName: 'DIV', id: 'chat' },
        addedNodes: [],
        removedNodes: [],
        previousSibling: null,
        nextSibling: null,
        attributeName: null,
        attributeNamespace: null,
        oldValue: null,
        ...overrides,
    };
}

function makeDomNode({
    nodeType = 1,
    tagName = 'DIV',
    id = '',
    classes = /** @type {string[]} */ ([]),
    role = null,
    parentElement = null,
} = {}) {
    const clsSet = new Set(classes);
    const node = {
        nodeType,
        tagName,
        id,
        className: classes.join(' '),
        classList: { contains: (c) => clsSet.has(c) },
        parentElement,
        getAttribute: (k) => (k === 'role' ? role : (k === 'id' ? id : null)),
        matches: (sel) => {
            const parts = String(sel).split(',').map((s) => s.trim()).filter(Boolean);
            for (const p of parts) {
                if (p === '[role="button"]' && role === 'button') return true;
                if (p.startsWith('.') && clsSet.has(p.slice(1))) return true;
                if (/^[a-z]+$/i.test(p) && tagName.toUpperCase() === p.toUpperCase()) return true;
            }
            return false;
        },
        closest: (sel) => {
            let cur = /** @type {any} */ (node);
            while (cur) {
                if (typeof cur.matches === 'function' && cur.matches(sel)) return cur;
                cur = cur.parentElement || null;
            }
            return null;
        },
    };
    return node;
}

test('V14.2-5: isInteractivePointerTarget classifies interactive controls vs reading surfaces safely', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/observer-coalescer.js');
    assert.equal(typeof mod.isInteractivePointerTarget, 'function');

    assert.equal(mod.isInteractivePointerTarget(null), false);
    assert.equal(mod.isInteractivePointerTarget(undefined), false);

    for (const tagName of ['BUTTON', 'A', 'INPUT', 'TEXTAREA', 'SELECT', 'LABEL']) {
        assert.equal(mod.isInteractivePointerTarget(makeDomNode({ tagName })), true, `${tagName} must be interactive`);
        const nestedSpan = makeDomNode({ tagName: 'SPAN', parentElement: makeDomNode({ tagName }) });
        assert.equal(mod.isInteractivePointerTarget(nestedSpan), true, `nested span inside ${tagName} must be interactive`);
    }

    assert.equal(mod.isInteractivePointerTarget(makeDomNode({ tagName: 'DIV', role: 'button' })), true);
    for (const cls of ['menu_button', 'mes_button', 'drawer-toggle']) {
        assert.equal(mod.isInteractivePointerTarget(makeDomNode({ tagName: 'DIV', classes: [cls] })), true, `.${cls} must be interactive`);
        const childSpan = makeDomNode({ tagName: 'SPAN', parentElement: makeDomNode({ tagName: 'DIV', classes: [cls] }) });
        assert.equal(mod.isInteractivePointerTarget(childSpan), true, `child inside .${cls} must be interactive`);
    }

    // Text node fallback to parentElement
    const textInButton = { nodeType: 3, parentElement: makeDomNode({ tagName: 'BUTTON' }) };
    assert.equal(mod.isInteractivePointerTarget(textInButton), true);
    const textInMes = { nodeType: 3, parentElement: makeDomNode({ tagName: 'P', classes: ['mes_text'] }) };
    assert.equal(mod.isInteractivePointerTarget(textInMes), false);

    // Non-interactive reading/swiping surfaces
    assert.equal(mod.isInteractivePointerTarget(makeDomNode({ tagName: 'DIV', id: 'chat' })), false);
    assert.equal(mod.isInteractivePointerTarget(makeDomNode({ tagName: 'DIV', classes: ['mes'] })), false);
    assert.equal(mod.isInteractivePointerTarget(makeDomNode({ tagName: 'DIV', classes: ['mes_text'] })), false);
    assert.equal(mod.isInteractivePointerTarget(makeDomNode({ tagName: 'DIV' })), false);
    assert.equal(mod.isInteractivePointerTarget(makeDomNode({ tagName: 'P' })), false);
    assert.equal(mod.isInteractivePointerTarget(makeDomNode({ tagName: 'SPAN' })), false);
    assert.equal(mod.isInteractivePointerTarget(makeDomNode({ tagName: 'BODY' })), false);
});

test('V14.2-5: touch swipe pointerdown on #chat/.mes_text skips 300ms bypass while button/textarea flushes & touchmove cancels bypass', async () => {
    const { installObserverCoalescer } = await import('../extensions/ST-SpeedBoost/observer-coalescer.js');
    const env = createFakeObserverEnv();
    const api = installObserverCoalescer(env.win, { v9CompatMode: false });

    /** @type {any[][]} */
    const received = [];
    const obs = new env.win.MutationObserver((muts) => received.push(muts));
    obs.observe(env.chatEl, { childList: true, subtree: true });
    const rawObs = env.createdObservers[0].inst;

    env.win.__ST_STREAM_ACTIVE__ = true;
    const nodeA = { nodeType: 1, tagName: 'P', isConnected: true };
    const nodeB = { nodeType: 1, tagName: 'P', isConnected: true };

    // 1. pointerdown on .mes_text (touch swipe start) MUST NOT flush or engage 300ms bypass
    rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [nodeA] })]);
    assert.equal(received.length, 0);
    env.doc.dispatchEvent('pointerdown', { target: makeDomNode({ tagName: 'DIV', classes: ['mes_text'] }) });
    assert.equal(received.length, 0, 'pointerdown on .mes_text must NOT synchronously flush');
    rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [nodeB] })]);
    assert.equal(received.length, 0, 'pointerdown on .mes_text must NOT engage 300ms bypass');

    env.advanceTime(180);
    assert.equal(received.length, 1, 'coalesced batch flushes after coalesce window');

    // 2. pointerdown on #chat directly MUST NOT flush or engage bypass
    rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [nodeA] })]);
    env.doc.dispatchEvent('pointerdown', { target: makeDomNode({ tagName: 'DIV', id: 'chat' }) });
    assert.equal(received.length, 1, 'pointerdown on #chat must NOT flush');
    env.advanceTime(180);
    assert.equal(received.length, 2);

    // 3. pointerdown on <button> flushes & enables 300ms bypass when not scrolling
    rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [nodeA] })]);
    env.doc.dispatchEvent('pointerdown', { target: makeDomNode({ tagName: 'BUTTON' }) });
    assert.equal(received.length, 3, 'pointerdown on <button> must flush immediately');
    rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [nodeB] })]);
    assert.equal(received.length, 4, 'pointerdown on <button> keeps 300ms bypass active');

    // 4. touchmove immediately cancels active 300ms bypass
    env.doc.dispatchEvent('touchmove', {});
    rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [nodeA] })]);
    assert.equal(received.length, 4, 'touchmove must cancel active 300ms bypass immediately');
    env.advanceTime(180);
    assert.equal(received.length, 5);

    // 5. pointerdown on <textarea> while __ST_IS_SCROLLING__ === true must NOT engage bypass
    env.win.__ST_IS_SCROLLING__ = true;
    rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [nodeA] })]);
    env.doc.dispatchEvent('pointerdown', { target: makeDomNode({ tagName: 'TEXTAREA' }) });
    assert.equal(received.length, 5, 'pointerdown while __ST_IS_SCROLLING__ === true must not flush or bypass');
    env.advanceTime(180);
    assert.equal(received.length, 6);

    // Verify touchmove listener is passive & capture, and removed cleanly on destroy()
    const tmListeners = env.doc.getListeners('touchmove');
    assert.equal(tmListeners.length, 1);
    assert.equal(tmListeners[0].opts?.capture, true);
    assert.equal(tmListeners[0].opts?.passive, true);

    api.destroy();
    assert.equal(env.doc.getListeners('touchmove').length, 0);
});

test('V14.2-5: getCoalesceWindowMs returns 180ms in Ultra or scrolling and 100ms idle; removedNodes & urgent mutations still flush immediately', async () => {
    const { getCoalesceWindowMs, installObserverCoalescer } = await import('../extensions/ST-SpeedBoost/observer-coalescer.js');
    assert.equal(typeof getCoalesceWindowMs, 'function');

    const prevTier = globalThis.__ST_IOS_THIN_TIER__;
    const prevScroll = globalThis.__ST_IS_SCROLLING__;
    try {
        delete globalThis.__ST_IOS_THIN_TIER__;
        globalThis.__ST_IS_SCROLLING__ = false;
        assert.equal(getCoalesceWindowMs(), 100);

        globalThis.__ST_IOS_THIN_TIER__ = 'standard';
        assert.equal(getCoalesceWindowMs(), 100);

        globalThis.__ST_IOS_THIN_TIER__ = 'ultra';
        assert.equal(getCoalesceWindowMs(), 180);

        delete globalThis.__ST_IOS_THIN_TIER__;
        globalThis.__ST_IS_SCROLLING__ = true;
        assert.equal(getCoalesceWindowMs(), 180);

        // Verify observer uses 180ms window while ultra+scrolling, yet flushes urgent & preserves 100% removedNodes
        const env = createFakeObserverEnv();
        env.win.__ST_IS_SCROLLING__ = true;
        globalThis.__ST_IOS_THIN_TIER__ = 'ultra';
        const api = installObserverCoalescer(env.win, { v9CompatMode: false });

        /** @type {any[][]} */
        const received = [];
        const obs = new env.win.MutationObserver((muts) => received.push(muts));
        obs.observe(env.chatEl, { childList: true, subtree: true });
        const rawObs = env.createdObservers[0].inst;

        const normal = { nodeType: 1, tagName: 'P', isConnected: true };
        const removed = { nodeType: 1, tagName: 'DIV', id: 'rm1', isConnected: false };
        rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [normal], removedNodes: [removed] })]);
        assert.equal(env.scheduledDelays[env.scheduledDelays.length - 1], 180);

        env.advanceTime(120);
        assert.equal(received.length, 0, 'must not flush at 120ms when coalesce window is 180ms');
        env.advanceTime(60);
        assert.equal(received.length, 1, 'must flush at 180ms');
        assert.deepEqual(received[0][0].removedNodes.slice(), [removed], 'removedNodes preserved 100%');

        // Urgent mounts flush synchronously even in Ultra + touch scroll
        for (const urgentNode of [
            { nodeType: 1, tagName: 'IFRAME', isConnected: true },
            { nodeType: 1, tagName: 'SCRIPT', isConnected: true },
            { nodeType: 1, tagName: 'TEXTAREA', id: 'curEditTextarea', isConnected: true },
        ]) {
            const before = received.length;
            rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [urgentNode] })]);
            assert.equal(received.length, before + 1, `urgent ${urgentNode.tagName || urgentNode.id} must flush immediately during Ultra+scroll`);
        }

        api.destroy();
    } finally {
        if (prevTier === undefined) delete globalThis.__ST_IOS_THIN_TIER__;
        else globalThis.__ST_IOS_THIN_TIER__ = prevTier;
        if (prevScroll === undefined) delete globalThis.__ST_IS_SCROLLING__;
        else globalThis.__ST_IS_SCROLLING__ = prevScroll;
    }
});

function createMockChatEl(id) {
    /** @type {Map<string, Array<{ fn: Function, opts: any }>>} */
    const listeners = new Map();
    return {
        id,
        listeners,
        addEventListener(type, fn, opts) {
            const list = listeners.get(type) || [];
            list.push({ fn, opts });
            listeners.set(type, list);
        },
        removeEventListener(type, fn) {
            const list = listeners.get(type) || [];
            listeners.set(type, list.filter((e) => e.fn !== fn));
        },
        dispatch(type, ev = {}) {
            for (const e of Array.from(listeners.get(type) || [])) e.fn(ev);
        },
    };
}

test('V14.2-5: chat-viewport.js attaches passive touchmove on #chat calling markChatScroll() and cleans up on teardown/rebind', async () => {
    const vp = await import('../extensions/ST-SpeedBoost/chat-viewport.js');
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevScroll = globalThis.__ST_IS_SCROLLING__;
    const prevHeavy = globalThis.__ST_HEAVY_SCROLL_BUSY__;

    try {
        let activeChatEl = createMockChatEl('chat');
        globalThis.document = /** @type {any} */ ({
            documentElement: { classList: createClassList([]) },
            getElementById: (id) => (id === 'chat' ? activeChatEl : null),
            addEventListener() {},
            querySelectorAll: () => [],
        });
        globalThis.window = /** @type {any} */ ({ addEventListener() {} });

        const ctrl = vp.createChatViewportController({
            prefs: { lazyIframes: false, offscreenDehydration: false, contentVisibility: false },
            stats: {},
        });
        assert.equal(ctrl.installChatScrollHoverLock(), true);

        const tm1 = activeChatEl.listeners.get('touchmove') || [];
        assert.equal(tm1.length, 1, 'must bind passive touchmove on #chat');
        assert.equal(tm1[0].opts?.passive, true);

        globalThis.window.__ST_IS_SCROLLING__ = false;
        activeChatEl.dispatch('touchmove');
        assert.equal(globalThis.window.__ST_IS_SCROLLING__, true, 'touchmove on #chat must call scheduler.markChatScroll()');
        assert.equal(ctrl.getScrollScheduler().isScrolling(), true);

        // Rebind when #chat element is replaced cleans up previous element listeners
        const firstChatEl = activeChatEl;
        activeChatEl = createMockChatEl('chat');
        assert.equal(ctrl.installChatScrollHoverLock(), true);
        assert.equal((firstChatEl.listeners.get('touchmove') || []).length, 0);
        assert.equal((firstChatEl.listeners.get('scroll') || []).length, 0);
        assert.equal((activeChatEl.listeners.get('touchmove') || []).length, 1);

        // Explicit teardown removes both scroll and touchmove listeners cleanly
        assert.equal(typeof ctrl.uninstallChatScrollHoverLock, 'function');
        ctrl.uninstallChatScrollHoverLock();
        assert.equal((activeChatEl.listeners.get('touchmove') || []).length, 0);
        assert.equal((activeChatEl.listeners.get('scroll') || []).length, 0);
        ctrl.getScrollScheduler().resetForChatChange();
    } finally {
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        if (prevScroll === undefined) delete globalThis.__ST_IS_SCROLLING__;
        else globalThis.__ST_IS_SCROLLING__ = prevScroll;
        if (prevHeavy === undefined) delete globalThis.__ST_HEAVY_SCROLL_BUSY__;
        else globalThis.__ST_HEAVY_SCROLL_BUSY__ = prevHeavy;
    }
});

test('V14.2-5: style.css Ultra CSS overdraw shield & opt-in floating widget rules honor all safety invariants', () => {
    const css = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/style.css'), 'utf8');

    // ZERO html[style*=...] and ZERO html:has(...)
    assert.equal(/html[^\s,{]*\[style[*$^]?=/.test(css), false, 'style.css must have ZERO html[style*=...] selectors');
    assert.equal(/html[^\s,{]*:has\(/.test(css), false, 'style.css must have ZERO html:has(...) selectors');

    // html.st-ios-ultra-lite rules
    const ultraBlocks = [...css.matchAll(/([^{}]*html\.st-ios-ultra-lite[^{}]*)\{([^}]*)\}/g)];
    assert.ok(ultraBlocks.length >= 2, 'style.css must define html.st-ios-ultra-lite rules');
    const ultraCombinedCss = ultraBlocks.map((m) => m[2]).join('\n');
    assert.match(ultraCombinedCss, /animation-duration:\s*0\.001ms\s*!important/);
    assert.match(ultraCombinedCss, /animation-iteration-count:\s*1\s*!important/);
    assert.match(ultraCombinedCss, /transition-duration:\s*0\.001ms\s*!important/);
    assert.match(ultraCombinedCss, /will-change:\s*auto\s*!important/);
    assert.match(ultraCombinedCss, /box-shadow:\s*none\s*!important/);
    assert.match(ultraCombinedCss, /text-shadow:\s*none\s*!important/);
    assert.match(ultraCombinedCss, /filter:\s*none\s*!important/);
    for (const [fullRule, sel, body] of ultraBlocks) {
        assert.equal(/animation:\s*none/i.test(body), false, `html.st-ios-ultra-lite must NEVER use animation: none (found in ${sel.trim()}: ${fullRule})`);
    }
    const bodyUltraRule = ultraBlocks.find(([_, sel]) => sel.includes('body > *:not('));
    assert.ok(bodyUltraRule, 'html.st-ios-ultra-lite must target body > *:not(...)');
    const [, ultraSelector] = bodyUltraRule;
    for (const hudExcluded of ['#st-v9-perf-hud', '#st-lag-profiler-host']) {
        assert.ok(
            ultraSelector.includes(`:not(${hudExcluded})`),
            `html.st-ios-ultra-lite must explicitly exclude ${hudExcluded}`,
        );
    }

    // html.st-hide-floating-widgets rules
    const hideBlocks = [...css.matchAll(/([^{}]*html\.st-hide-floating-widgets[^{}]*)\{([^}]*)\}/g)];
    assert.ok(hideBlocks.length >= 1, 'style.css must define html.st-hide-floating-widgets rule');
    const bodyHideRule = hideBlocks.find(([_, sel]) => sel.includes('body > *:not('));
    assert.ok(bodyHideRule, 'html.st-hide-floating-widgets must target body > *:not(...)');
    const [, hideSelector, hideBody] = bodyHideRule;
    for (const coreExcluded of [
        '#top-bar',
        '#sheld',
        '#send_form',
        '.drawer',
        '.drawer-content',
        '.popup',
        'dialog',
        '[id^="st_sb_"]',
        '.st-speedboost-box',
        '#toast-container',
        '#bg1',
        '#bg_custom',
        '#top-settings-holder',
        '#st-v9-perf-hud',
        '#st-lag-profiler-host',
    ]) {
        assert.ok(
            hideSelector.includes(`:not(${coreExcluded})`),
            `html.st-hide-floating-widgets must explicitly exclude ${coreExcluded}`,
        );
    }
    assert.match(hideBody, /visibility:\s*hidden\s*!important/);
    assert.match(hideBody, /pointer-events:\s*none\s*!important/);
});

test('V14.2-5: drawer-ui.js #st_sb_hide_floating_widgets restores on init, toggles html.st-hide-floating-widgets, and persists strictly to localStorage', async () => {
    const { createDrawerUi, HIDE_FLOATING_WIDGETS_STORAGE_KEY } = await import('../extensions/ST-SpeedBoost/drawer-ui.js');
    const drawerSrc = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/drawer-ui.js'), 'utf8');
    assert.match(drawerSrc, /id="st_sb_hide_floating_widgets"/);
    assert.match(drawerSrc, /Thu gọn nút nổi ngoài khi đọc/);

    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevStorage = globalThis.localStorage;

    try {
        let saveSettingsCalls = 0;
        const extSettings = { untouched: true };
        const puSettings = { chat_truncation: 50 };
        const localStore = new Map([[HIDE_FLOATING_WIDGETS_STORAGE_KEY, '1']]);
        const docElClassList = createClassList([]);
        const listenersById = new Map();

        const hideCb = {
            id: 'st_sb_hide_floating_widgets',
            checked: false,
            addEventListener(type, fn) { listenersById.set(`${this.id}:${type}`, fn); },
        };
        const fakeMount = { children: [], appendChild(el) { this.children.push(el); } };

        globalThis.document = /** @type {any} */ ({
            documentElement: { classList: docElClassList },
            getElementById(id) {
                if (id === 'extensions_settings2') return fakeMount;
                if (id === 'st_sb_hide_floating_widgets') return hideCb;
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

        const prefs = { iosThinClient: 'auto' };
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
                savePrefs() {},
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

        // Boot init (createDrawerUi) restores html.st-hide-floating-widgets immediately from localStorage
        assert.equal(docElClassList.contains('st-hide-floating-widgets'), true);
        assert.equal(ui.mountNativeDrawer(), true);
        assert.equal(hideCb.checked, true);

        const onChange = listenersById.get('st_sb_hide_floating_widgets:change');
        assert.equal(typeof onChange, 'function');

        hideCb.checked = false;
        onChange();
        assert.equal(docElClassList.contains('st-hide-floating-widgets'), false);
        assert.equal(localStore.get(HIDE_FLOATING_WIDGETS_STORAGE_KEY), '0');
        assert.equal(saveSettingsCalls, 0);

        hideCb.checked = true;
        onChange();
        assert.equal(docElClassList.contains('st-hide-floating-widgets'), true);
        assert.equal(localStore.get(HIDE_FLOATING_WIDGETS_STORAGE_KEY), '1');
        assert.equal(saveSettingsCalls, 0);
        assert.deepEqual(extSettings, { untouched: true });
        assert.deepEqual(puSettings, { chat_truncation: 50 });
    } finally {
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.localStorage = prevStorage;
    }
});

test('V14.2-5: line-cap invariants & standalone isolation hold', () => {
    const indexLines = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    const patcherLines = fs.readFileSync(path.join(REPO_ROOT, 'modules/patcher.mjs'), 'utf8').split(/\r?\n/).length;
    assert.ok(indexLines < 650, `index.js must stay < 650 lines (got ${indexLines})`);
    assert.ok(patcherLines < 600, `patcher.mjs must stay < 600 lines (got ${patcherLines})`);

    const forbiddenRe = /(?:import|from)\s+['"`][^'"`]*(?:modules\/|shared-constants\.mjs)/;
    for (const rel of [
        'extensions/ST-SpeedBoost/observer-coalescer.js',
        'extensions/ST-SpeedBoost/chat-viewport.js',
        'extensions/ST-SpeedBoost/drawer-ui.js',
    ]) {
        const src = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
        assert.equal(forbiddenRe.test(src), false, `${rel} must never import modules/* or shared-constants.mjs`);
    }
});

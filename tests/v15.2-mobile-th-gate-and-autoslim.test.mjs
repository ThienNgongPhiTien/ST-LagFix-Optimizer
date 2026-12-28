// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    DEFAULT_MOBILE_TH_GATE_BYTES,
    MOBILE_TH_GATE_STORAGE_KEY,
    createThIframeScheduler,
    detectMobileLanClient,
    extractThScriptMeta,
    isCriticalMvuCoreThScript,
    isGlobalThScriptId,
    readMobileThGateConfig,
    shouldBypassThIframeStagger,
    shouldGateMobileThScript,
    writeMobileThGateConfig,
} from '../templates/st-v9-iframe-scheduler.js';
import {
    LOCAL_EXT_FILTER_STORAGE_KEY,
    activateExtensionsParallel,
    detectAutoMobileSlimClient,
    resolveAutoLocalExtFilterConfig,
} from '../templates/st-v8-ext-loader.js';
import { mountLocalExtFilterPanel, readLocalExtFilterConfig as readUiLocalExtConfig } from '../extensions/ST-SpeedBoost/local-ext-filter.js';

function createMemoryStorage(initial = {}) {
    const map = new Map(Object.entries(initial));
    return {
        getItem(key) {
            return map.has(key) ? map.get(key) : null;
        },
        setItem(key, val) {
            map.set(key, String(val));
        },
        removeItem(key) {
            map.delete(key);
        },
    };
}

class MockUiElement {
    constructor(tagName, ownerDocument, id = '') {
        this.tagName = String(tagName || 'div').toUpperCase();
        this.ownerDocument = ownerDocument;
        this.id = id;
        this.children = [];
        this.parentNode = null;
        this.attributes = new Map();
        this.style = {};
        this.listeners = new Map();
        this.disabled = false;
        this.checked = false;
        this.className = '';
        this.type = '';
        this._textContent = '';
    }

    get textContent() {
        if (this.children.length > 0) {
            return this._textContent + this.children.map((c) => c.textContent).join('');
        }
        return this._textContent;
    }

    set textContent(val) {
        this.children = [];
        this._textContent = String(val ?? '');
    }

    setAttribute(k, v) {
        const str = String(v);
        this.attributes.set(k, str);
        if (k === 'id') this.id = str;
        if (k === 'class') this.className = str;
        if (k === 'type') this.type = str;
    }

    getAttribute(k) {
        return this.attributes.get(k) ?? null;
    }

    appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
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

    findAll(predicate, out = []) {
        if (predicate(this)) out.push(this);
        for (const ch of this.children) ch.findAll(predicate, out);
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
        for (const fn of list) {
            await fn(eventObj);
        }
    }
}

function createMockUiDom() {
    const doc = {
        body: null,
        createElement(tag) {
            return new MockUiElement(tag, doc);
        },
        getElementById(id) {
            return doc.body ? doc.body.findById(id) : null;
        },
    };
    doc.body = new MockUiElement('body', doc, 'mock_body');
    const container = new MockUiElement('div', doc, 'st_sb_local_ext_filter_root');
    doc.body.appendChild(container);
    return { doc, container };
}

function withRestoredGlobals(fn) {
    const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const prevLocDesc = Object.getOwnPropertyDescriptor(globalThis, 'location');
    const prevStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const prevThin = globalThis.__ST_IOS_THIN_CLIENT__;
    const prevDisableGate = globalThis.__ST_V9_DISABLE_MOBILE_TH_SCRIPT_GATE__;
    const prevSt = globalThis.SillyTavern;
    const prevFilterActive = globalThis.__ST_V8_EXT_LOADER_FILTER_ACTIVE__;
    const prevSkipped = globalThis.__ST_LOCAL_EXT_SKIPPED__;
    const prevAutoSlim = globalThis.__ST_LOCAL_EXT_AUTO_SLIM__;
    const prevStaggered = globalThis.__ST_LOCAL_EXT_STAGGERED__;

    return Promise.resolve()
        .then(fn)
        .finally(() => {
            if (prevNavDesc) Object.defineProperty(globalThis, 'navigator', prevNavDesc);
            else delete globalThis.navigator;

            if (prevLocDesc) Object.defineProperty(globalThis, 'location', prevLocDesc);
            else delete globalThis.location;

            if (prevStorageDesc) Object.defineProperty(globalThis, 'localStorage', prevStorageDesc);
            else delete globalThis.localStorage;

            if (prevThin === undefined) delete globalThis.__ST_IOS_THIN_CLIENT__;
            else globalThis.__ST_IOS_THIN_CLIENT__ = prevThin;

            if (prevDisableGate === undefined) delete globalThis.__ST_V9_DISABLE_MOBILE_TH_SCRIPT_GATE__;
            else globalThis.__ST_V9_DISABLE_MOBILE_TH_SCRIPT_GATE__ = prevDisableGate;

            if (prevSt === undefined) delete globalThis.SillyTavern;
            else globalThis.SillyTavern = prevSt;

            if (prevFilterActive === undefined) delete globalThis.__ST_V8_EXT_LOADER_FILTER_ACTIVE__;
            else globalThis.__ST_V8_EXT_LOADER_FILTER_ACTIVE__ = prevFilterActive;

            if (prevSkipped === undefined) delete globalThis.__ST_LOCAL_EXT_SKIPPED__;
            else globalThis.__ST_LOCAL_EXT_SKIPPED__ = prevSkipped;

            if (prevAutoSlim === undefined) delete globalThis.__ST_LOCAL_EXT_AUTO_SLIM__;
            else globalThis.__ST_LOCAL_EXT_AUTO_SLIM__ = prevAutoSlim;

            if (prevStaggered === undefined) delete globalThis.__ST_LOCAL_EXT_STAGGERED__;
            else globalThis.__ST_LOCAL_EXT_STAGGERED__ = prevStaggered;
        });
}

test('V15.2-W1-1: detectMobileLanClient & mobile gate localStorage config normalization', () => {
    assert.equal(MOBILE_TH_GATE_STORAGE_KEY, 'st_sb_mobile_th_gate_v1');
    assert.equal(DEFAULT_MOBILE_TH_GATE_BYTES, 150 * 1024);

    assert.equal(detectMobileLanClient(undefined), false);
    assert.equal(detectMobileLanClient(globalThis), false);

    assert.equal(
        detectMobileLanClient({
            __ST_IOS_THIN_CLIENT__: true,
            navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
            location: { hostname: '127.0.0.1' },
        }),
        true,
    );

    assert.equal(
        detectMobileLanClient({
            navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148' },
            location: { hostname: '192.0.2.10' },
        }),
        true,
    );

    assert.equal(
        detectMobileLanClient({
            navigator: {
                userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
                platform: 'MacIntel',
                maxTouchPoints: 5,
            },
            location: { hostname: '192.0.2.10' },
        }),
        true,
    );

    assert.equal(
        detectMobileLanClient({
            navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36' },
            location: { hostname: '192.0.2.10' },
        }),
        true,
    );

    // PC desktop (even over LAN) must return false
    assert.equal(
        detectMobileLanClient({
            navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36', platform: 'Win32', maxTouchPoints: 0 },
            location: { hostname: '127.0.0.1' },
        }),
        false,
    );
    assert.equal(
        detectMobileLanClient({
            navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Safari/605.1.15', platform: 'MacIntel', maxTouchPoints: 0 },
            location: { hostname: '192.0.2.10' },
        }),
        false,
    );

    // Android Termux loopback must return false
    for (const loopbackHost of ['127.0.0.1', 'localhost', '::1', '[::1]', 'st.localhost', '']) {
        assert.equal(
            detectMobileLanClient({
                navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Termux) AppleWebKit/537.36 Mobile Safari/537.36' },
                location: { hostname: loopbackHost },
            }),
            false,
            `Android loopback host "${loopbackHost}" must not trigger mobile LAN gate`,
        );
    }

    // Config read/write validation & clamping (defaults to opt-in mode: 'off')
    assert.deepEqual(readMobileThGateConfig(null), {
        version: 1,
        mode: 'off',
        thresholdBytes: DEFAULT_MOBILE_TH_GATE_BYTES,
        allowedIds: [],
        blockedIds: [],
    });

    const store = createMemoryStorage();
    assert.equal(
        writeMobileThGateConfig(
            {
                mode: 'on',
                thresholdBytes: 512,
                allowedIds: ['  id-1 ', 'id-1', '', 'id-2'],
                blockedIds: ['blk-1', 'blk-1'],
            },
            store,
        ),
        true,
    );
    assert.deepEqual(readMobileThGateConfig(store), {
        version: 1,
        mode: 'on',
        thresholdBytes: 16384,
        allowedIds: ['id-1', 'id-2'],
        blockedIds: ['blk-1'],
    });

    writeMobileThGateConfig({ mode: 'off', thresholdBytes: 99999999, allowedIds: [], blockedIds: [] }, store);
    assert.equal(readMobileThGateConfig(store).thresholdBytes, 4194304);
    assert.equal(readMobileThGateConfig(store).mode, 'off');
});

test('V15.2-W1-2: shouldGateMobileThScript & createThIframeScheduler mobile gate invariants', async () => {
    await withRestoredGlobals(async () => {
        const globalScripts = [
            { id: 'heavy-global-overlay', name: 'Global Overlay' },
            { id: 'light-global-helper', name: 'Light Helper' },
            { id: 'mvu-core-id', name: 'MVU State Engine' },
            { id: 'global-word-overlay', name: 'Global Decorative Panel' },
        ];
        let saveCalls = 0;
        const sharedSettings = {
            tavern_helper: { script: { scripts: globalScripts } },
            preservedKey: 'keep-me',
        };
        const ctxProvider = () => ({
            extensionSettings: sharedSettings,
            saveSettingsDebounced: () => { saveCalls += 1; },
        });
        globalThis.SillyTavern = { getContext: ctxProvider };

        assert.deepEqual(extractThScriptMeta({ id: 'TH-script--Global Overlay--heavy-global-overlay' }), {
            rawId: 'TH-script--Global Overlay--heavy-global-overlay',
            scriptName: 'Global Overlay',
            scriptId: 'heavy-global-overlay',
        });
        assert.deepEqual(extractThScriptMeta({ name: 'TH-script--Foo--Bar--uuid-99' }), {
            rawId: 'TH-script--Foo--Bar--uuid-99',
            scriptName: 'Foo--Bar',
            scriptId: 'uuid-99',
        });
        assert.equal(extractThScriptMeta({ id: 'TH-message--6--1' }), null);

        assert.equal(isGlobalThScriptId('heavy-global-overlay', ctxProvider), true);
        assert.equal(isGlobalThScriptId('card-local-script-1', ctxProvider), false);

        // MVU/Zod/MagVar core detection must NOT trigger on bare word "global"
        assert.equal(isCriticalMvuCoreThScript({ id: 'TH-script--Global Decorative--global-word-overlay' }, '/* global ui */'), false);
        assert.equal(isCriticalMvuCoreThScript({ id: 'TH-script--MVU Engine--mvu-core-id' }, 'console.log(1)'), true);
        assert.equal(isCriticalMvuCoreThScript({ id: 'TH-script--Schema--s1' }, 'registerMvuSchema(schema)'), true);
        assert.equal(isCriticalMvuCoreThScript({ id: 'TH-script--Updater--s2' }, 'MagVarUpdate()'), true);
        assert.equal(isCriticalMvuCoreThScript({ id: 'TH-script--Provider--s3' }, 'window.Mvu = { version: 2 };'), true);
        // Existing P146 desktop bypass remains untouched
        assert.equal(shouldBypassThIframeStagger({ id: 'TH-script--Global Decorative--global-word-overlay' }, ''), true);

        const mobileEnv = {
            navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148' },
            location: { hostname: '192.0.2.10' },
        };
        const desktopEnv = {
            navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0', platform: 'Win32', maxTouchPoints: 0 },
            location: { hostname: '127.0.0.1' },
        };
        const store = createMemoryStorage();
        const heavyPayload = '/* ui */' + 'x'.repeat(180 * 1024);
        const lightPayload = 'console.log("light");';

        // 0. Default opt-in mode ('off') never silently blocks 3P global scripts
        const heavyGlobalEl = { id: 'TH-script--Global Decorative Panel--global-word-overlay', dataset: {} };
        assert.deepEqual(
            shouldGateMobileThScript(heavyGlobalEl, heavyPayload, { storage: store, env: mobileEnv, contextProvider: ctxProvider }),
            {
                gate: false,
                reason: 'mode_off',
                meta: {
                    rawId: 'TH-script--Global Decorative Panel--global-word-overlay',
                    scriptName: 'Global Decorative Panel',
                    scriptId: 'global-word-overlay',
                },
            },
        );

        // 1. Opt-in Mobile LAN ('auto') gates heavy global script (including one with "global" in name!)
        writeMobileThGateConfig({ mode: 'auto', thresholdBytes: DEFAULT_MOBILE_TH_GATE_BYTES, allowedIds: [], blockedIds: [] }, store);
        assert.deepEqual(
            shouldGateMobileThScript(heavyGlobalEl, heavyPayload, { storage: store, env: mobileEnv, contextProvider: ctxProvider }),
            {
                gate: true,
                reason: 'heavy_global_mobile',
                meta: {
                    rawId: 'TH-script--Global Decorative Panel--global-word-overlay',
                    scriptName: 'Global Decorative Panel',
                    scriptId: 'global-word-overlay',
                },
            },
        );

        // 2. PC desktop never gates
        assert.equal(
            shouldGateMobileThScript(heavyGlobalEl, heavyPayload, { storage: store, env: desktopEnv, contextProvider: ctxProvider }).gate,
            false,
        );

        // 3. Light global script (<150 KB) never gates
        assert.equal(
            shouldGateMobileThScript({ id: 'TH-script--Light Helper--light-global-helper' }, lightPayload, { storage: store, env: mobileEnv, contextProvider: ctxProvider }).gate,
            false,
        );

        // 4. Card/Character script (not in global catalog) NEVER gates even if >= 150 KB
        assert.deepEqual(
            shouldGateMobileThScript({ id: 'TH-script--Card HUD--card-only-99' }, heavyPayload, { storage: store, env: mobileEnv, contextProvider: ctxProvider }),
            {
                gate: false,
                reason: 'not_global_script',
                meta: {
                    rawId: 'TH-script--Card HUD--card-only-99',
                    scriptName: 'Card HUD',
                    scriptId: 'card-only-99',
                },
            },
        );

        // 5. Critical MVU/Zod script NEVER gates even if >= 150 KB
        assert.equal(
            shouldGateMobileThScript({ id: 'TH-script--MVU State Engine--mvu-core-id' }, heavyPayload, { storage: store, env: mobileEnv, contextProvider: ctxProvider }).gate,
            false,
        );

        // 6. TH-message--* NEVER gates
        assert.equal(
            shouldGateMobileThScript({ id: 'TH-message--12--0' }, heavyPayload, { storage: store, env: mobileEnv, contextProvider: ctxProvider }).gate,
            false,
        );

        // 7. Scheduler integration: gate, getEntries (no raw source leak), flushAll preservation, loadScriptNow
        const applied = [];
        const sched = createThIframeScheduler({
            heavyBytes: 120000,
            messageHeavyBytes: 100000,
            storage: store,
            contextProvider: ctxProvider,
            applySrcdoc: (el, html) => applied.push({ id: el.id, len: html.length }),
            scheduleTick: (fn) => queueMicrotask(fn),
            shouldGateMobileScript: (el, text) => shouldGateMobileThScript(el, text, { storage: store, env: mobileEnv, contextProvider: ctxProvider }),
        });

        const overlayEl = { id: 'TH-script--Global Overlay--heavy-global-overlay', dataset: {} };
        const lightEl = { id: 'TH-script--Light Helper--light-global-helper', dataset: {} };
        const cardEl = { id: 'TH-script--Card HUD--card-only-99', dataset: {} };
        const mvuEl = { id: 'TH-script--MVU State Engine--mvu-core-id', dataset: {} };
        const msgEl = { id: 'TH-message--5--0', dataset: {} };

        assert.equal(sched.setSrcdoc(overlayEl, heavyPayload), 'mobile_gated');
        assert.equal(overlayEl.dataset.stMobileThGated, '1');
        assert.equal(sched.getPendingSrcdoc(overlayEl), null);
        assert.equal(applied.some((a) => a.id === overlayEl.id), false);

        assert.equal(sched.setSrcdoc(lightEl, lightPayload), 'immediate');
        assert.equal(sched.setSrcdoc(mvuEl, heavyPayload), 'immediate');
        assert.equal(sched.setSrcdoc(cardEl, heavyPayload), 'staggered');
        assert.equal(sched.setSrcdoc(msgEl, heavyPayload), 'staggered');

        // flushAll must flush staggered card/message iframes but NEVER un-gate mobile-gated scripts
        sched.flushAll();
        assert.equal(applied.some((a) => a.id === cardEl.id), true);
        assert.equal(applied.some((a) => a.id === msgEl.id), true);
        assert.equal(applied.some((a) => a.id === overlayEl.id), false);
        assert.equal(sched.getStats().mobileScriptGated, 1);

        const entries = sched.getEntries();
        assert.equal(entries.some((e) => e.scriptId === 'card-only-99'), false, 'Card script must not be listed as global');
        const gatedEntry = entries.find((e) => e.scriptId === 'heavy-global-overlay');
        const lightEntry = entries.find((e) => e.scriptId === 'light-global-helper');
        assert.ok(gatedEntry);
        assert.equal(gatedEntry.gated, true);
        assert.equal(gatedEntry.loaded, false);
        assert.equal('text' in gatedEntry, false, 'getEntries must NEVER leak raw script source');
        assert.ok(lightEntry);
        assert.equal(lightEntry.gated, false);
        assert.equal(lightEntry.loaded, true);

        // On-demand loadScriptNow mounts stashed srcdoc & clears gated state
        assert.equal(sched.loadScriptNow('heavy-global-overlay'), true);
        assert.equal(sched.loadScriptNow('heavy-global-overlay'), false);
        assert.equal(overlayEl.dataset.stMobileThGated, undefined);
        assert.equal(applied.some((a) => a.id === overlayEl.id && a.len === heavyPayload.length), true);
        const afterLoadEntry = sched.getEntries().find((e) => e.scriptId === 'heavy-global-overlay');
        assert.equal(afterLoadEntry?.loaded, true);
        assert.equal(afterLoadEntry?.gated, false);

        // allowedIds, blockedIds, mode: 'off', and kill switch
        writeMobileThGateConfig({ mode: 'auto', thresholdBytes: DEFAULT_MOBILE_TH_GATE_BYTES, allowedIds: ['heavy-global-overlay'], blockedIds: ['light-global-helper'] }, store);
        assert.equal(
            shouldGateMobileThScript(overlayEl, heavyPayload, { storage: store, env: mobileEnv, contextProvider: ctxProvider }).gate,
            false,
        );
        assert.deepEqual(
            shouldGateMobileThScript(lightEl, lightPayload, { storage: store, env: mobileEnv, contextProvider: ctxProvider }).reason,
            'user_blocked',
        );

        writeMobileThGateConfig({ mode: 'off', thresholdBytes: DEFAULT_MOBILE_TH_GATE_BYTES, allowedIds: [], blockedIds: [] }, store);
        assert.equal(
            shouldGateMobileThScript(overlayEl, heavyPayload, { storage: store, env: mobileEnv, contextProvider: ctxProvider }).gate,
            false,
        );

        // Catalog unavailable fallback: fail closed even outside #chat so card scripts are never accidentally gated
        delete globalThis.SillyTavern;
        writeMobileThGateConfig({ mode: 'auto', thresholdBytes: DEFAULT_MOBILE_TH_GATE_BYTES, allowedIds: [], blockedIds: [] }, store);
        assert.equal(
            shouldGateMobileThScript({ id: 'TH-script--Inline--in1', closest: (sel) => (sel === '#chat' ? {} : null) }, heavyPayload, { storage: store, env: mobileEnv }).gate,
            false,
        );
        assert.deepEqual(
            shouldGateMobileThScript({ id: 'TH-script--Unknown--u1' }, heavyPayload, { storage: store, env: mobileEnv }),
            {
                gate: false,
                reason: 'no_global_catalog',
                meta: {
                    rawId: 'TH-script--Unknown--u1',
                    scriptName: 'Unknown',
                    scriptId: 'u1',
                },
            },
        );

        // Disconnected element skip on loadScriptNow & purge on cancelQueued
        const disconnectedEl = { id: 'TH-script--Global Overlay--heavy-global-overlay', dataset: {}, isConnected: false };
        assert.equal(sched.setSrcdoc(disconnectedEl, heavyPayload), 'mobile_gated');
        assert.equal(sched.loadScriptNow('heavy-global-overlay'), false);
        assert.equal(sched.getEntries().some((e) => e.scriptId === 'heavy-global-overlay' && e.gated), false);

        const removableEl = { id: 'TH-script--Global Overlay--heavy-global-overlay', dataset: {}, isConnected: true };
        assert.equal(sched.setSrcdoc(removableEl, heavyPayload), 'mobile_gated');
        assert.equal(sched.cancelQueued(removableEl), true);
        assert.equal(sched.getEntries().some((e) => e.scriptId === 'heavy-global-overlay'), false);

        // Settings untouched
        assert.equal(saveCalls, 0);
        assert.equal(sharedSettings.preservedKey, 'keep-me');
    });
});

test('V15.2-W1-3: auto mobile_slim on iOS/Mobile LAN, explicit off respect, and UI auto-slim notice', async () => {
    const candidates = [
        { name: 'regex', manifest: { display_name: 'Regex', loading_order: 1 } },
        { name: 'third-party/ST-SpeedBoost', manifest: { display_name: 'ST-SpeedBoost', loading_order: 2 } },
        {
            name: 'third-party/JS-Slash-Runner',
            manifest: { display_name: 'JS-Slash-Runner', loading_order: 3, dependencies: ['third-party/shared-helper'] },
        },
        { name: 'third-party/shared-helper', manifest: { display_name: 'Shared Helper', loading_order: 4 } },
        { name: 'third-party/card-hook', manifest: { display_name: 'Card Hook', loading_order: 5, generate_interceptor: 'runCard' } },
        { name: 'third-party/heavy-theme', manifest: { display_name: 'Heavy Theme', loading_order: 10 } },
        { name: 'third-party/extra-widget', manifest: { display_name: 'Extra Widget', loading_order: 11 } },
    ];

    // Unit checks for detectAutoMobileSlimClient & resolveAutoLocalExtFilterConfig
    const iosEnv = {
        navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148' },
        location: { hostname: '192.0.2.10' },
    };
    const androidLanEnv = {
        navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36' },
        location: { hostname: '192.0.2.10' },
    };
    const androidLoopbackEnv = {
        navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Termux) Mobile Safari/537.36' },
        location: { hostname: '127.0.0.1' },
    };
    const pcLocalEnv = {
        navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0', platform: 'Win32', maxTouchPoints: 0 },
        location: { hostname: '127.0.0.1' },
    };

    assert.equal(detectAutoMobileSlimClient(iosEnv), true);
    assert.equal(detectAutoMobileSlimClient(androidLanEnv), true);
    assert.equal(detectAutoMobileSlimClient(androidLoopbackEnv), false);
    assert.equal(detectAutoMobileSlimClient(pcLocalEnv), false);
    assert.equal(detectAutoMobileSlimClient(globalThis), false);

    assert.deepEqual(resolveAutoLocalExtFilterConfig(createMemoryStorage(), iosEnv), {
        config: null,
        autoActivated: false,
    });
    assert.deepEqual(
        resolveAutoLocalExtFilterConfig(
            createMemoryStorage({ [LOCAL_EXT_FILTER_STORAGE_KEY]: JSON.stringify({ version: 1, preset: 'mobile_slim', disabled: [] }) }),
            iosEnv,
        ),
        {
            config: { version: 1, preset: 'mobile_slim', disabled: [] },
            autoActivated: false,
        },
    );
    assert.deepEqual(resolveAutoLocalExtFilterConfig(createMemoryStorage(), androidLoopbackEnv), {
        config: null,
        autoActivated: false,
    });

    // End-to-end activateExtensionsParallel on simulated iPhone + empty localStorage keeps 100% extensions via staggered boot
    await withRestoredGlobals(async () => {
        const storage = createMemoryStorage();
        Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
        Object.defineProperty(globalThis, 'navigator', { configurable: true, value: iosEnv.navigator });
        Object.defineProperty(globalThis, 'location', { configurable: true, value: iosEnv.location });

        const activated = [];
        await activateExtensionsParallel(candidates, async (item) => {
            activated.push(item.name);
            return item.name;
        });

        assert.equal(globalThis.__ST_LOCAL_EXT_AUTO_SLIM__, false);
        assert.equal(globalThis.__ST_LOCAL_EXT_STAGGERED__, 2);
        assert.equal(activated.length, candidates.length);
        assert.equal(activated.includes('third-party/heavy-theme'), true);
        assert.equal(activated.includes('third-party/extra-widget'), true);
        assert.ok(
            activated.indexOf('third-party/shared-helper') < activated.indexOf('third-party/heavy-theme'),
            'Phase 1 protected core + dependencies must activate before Phase 2 UI extensions',
        );

        // UI mount shows non-destructive default and supports explicit opt-in to mobile_slim & restore without touching settings
        let saveCalls = 0;
        const sharedDisabled = ['third-party/pc-only-disabled'];
        globalThis.SillyTavern = {
            getContext: () => ({
                extensionSettings: { disabledExtensions: sharedDisabled },
                saveSettingsDebounced: () => { saveCalls += 1; },
            }),
        };

        const { doc, container } = createMockUiDom();
        const manifests = Object.fromEntries(candidates.map((c) => [c.name, c.manifest]));
        const panel = mountLocalExtFilterPanel(container, { doc, storage, manifests });

        const noteEl = doc.getElementById('st_sb_local_ext_auto_slim_note');
        const pillEl = doc.getElementById('st_sb_local_ext_status_pill');
        assert.ok(noteEl);
        assert.equal(noteEl.style.display, 'none');
        assert.ok(pillEl?.textContent.includes('Tắt mặc định'));

        const slimBtn = doc.getElementById('st_sb_local_ext_slim_btn');
        assert.ok(slimBtn);
        await slimBtn.dispatchEvent('click');
        assert.equal(readUiLocalExtConfig(storage).preset, 'mobile_slim');
        assert.ok(readUiLocalExtConfig(storage).updatedAt > 0);
        assert.notEqual(doc.getElementById('st_sb_local_ext_reload_banner')?.style.display, 'none');

        // Explicit opt-in mobile_slim still filters non-core extensions cleanly
        const activatedSlim = [];
        await activateExtensionsParallel(candidates, async (item) => {
            activatedSlim.push(item.name);
            return item.name;
        });
        assert.deepEqual(
            new Set(activatedSlim),
            new Set([
                'regex',
                'third-party/ST-SpeedBoost',
                'third-party/JS-Slash-Runner',
                'third-party/shared-helper',
                'third-party/card-hook',
            ]),
        );

        const resetBtn = doc.getElementById('st_sb_local_ext_reset_btn');
        assert.ok(resetBtn);
        await resetBtn.dispatchEvent('click');

        assert.equal(readUiLocalExtConfig(storage).preset, 'off');
        assert.equal(saveCalls, 0);
        assert.deepEqual(sharedDisabled, ['third-party/pc-only-disabled']);

        // Next boot with explicit { preset: 'off' } loads 100% of extensions
        const activatedAfterReset = [];
        await activateExtensionsParallel(candidates, async (item) => {
            activatedAfterReset.push(item.name);
            return item.name;
        });
        assert.equal(globalThis.__ST_LOCAL_EXT_AUTO_SLIM__, false);
        assert.equal(activatedAfterReset.length, candidates.length);

        panel.destroy();
    });
});

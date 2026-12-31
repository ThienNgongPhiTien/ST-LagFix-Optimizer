// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { renderRegexWindows, syncRegexWindowRange, bindRegexDrawerObservers } from '../templates/st-v12-regex-virtualizer.js';
import { CORE_PATCH_UNITS } from '../modules/patch-units.mjs';
import { CORE_HOOK_PREDICATES } from '../modules/core-patch-specs.mjs';
import { createCharListVirtualController } from '../templates/st-v9-charlist-virtual.js';
import { detectClientProfile, resolveIosThinClientTier } from '../extensions/ST-SpeedBoost/ios-thin-client.js';
import * as chatViewport from '../extensions/ST-SpeedBoost/chat-viewport.js';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));

class MockClassList {
    /** @param {string[]} [initial] */
    constructor(initial = []) {
        this._s = new Set(initial);
    }
    /** @param {string} c */
    contains(c) { return this._s.has(c); }
    /** @param {string} c */
    add(c) { this._s.add(c); }
    /** @param {string} c */
    remove(c) { this._s.delete(c); }
}

class MockNode {
    /**
     * @param {string[]} [cls]
     * @param {string} [id]
     */
    constructor(cls = [], id = '') {
        this.classList = new MockClassList(cls);
        this._className = cls.join(' ');
        this.id = id;
        /** @type {Record<string, string>} */
        this.style = {};
        /** @type {Record<string, string>} */
        this.dataset = {};
        /** @type {MockNode[]} */
        this.children = [];
        this.nodeType = 1;
        /** @type {MockNode | null} */
        this.parentNode = null;
        this._rowH = 42;
    }
    get className() { return this._className; }
    set className(v) {
        this._className = String(v || '');
        this.classList._s = new Set(this._className.split(/\s+/).filter(Boolean));
    }
    get childElementCount() { return this.children.length; }
    get firstChild() { return this.children[0] || null; }
    /**
     * @param {MockNode} node
     * @param {MockNode | null} ref
     */
    insertBefore(node, ref) {
        if (node.parentNode) {
            const oldIdx = node.parentNode.children.indexOf(node);
            if (oldIdx >= 0) node.parentNode.children.splice(oldIdx, 1);
        }
        const idx = ref ? this.children.indexOf(ref) : -1;
        if (idx >= 0) this.children.splice(idx, 0, node);
        else this.children.push(node);
        node.parentNode = this;
        return node;
    }
    /** @param {MockNode} node */
    appendChild(node) { return this.insertBefore(node, null); }
    /** @param {MockNode[]} nodes */
    replaceChildren(...nodes) {
        for (const ch of this.children) ch.parentNode = null;
        this.children = [...nodes];
        for (const ch of this.children) ch.parentNode = this;
    }
    remove() {
        if (!this.parentNode) return;
        const i = this.parentNode.children.indexOf(this);
        if (i >= 0) this.parentNode.children.splice(i, 1);
        this.parentNode = null;
    }
    getBoundingClientRect() {
        if (this.classList.contains('regex-script-label')) {
            return { top: 0, height: this._rowH };
        }
        return { top: 0, height: parseFloat(this.style.height || '0') || 0 };
    }
}

/**
 * @param {string} prefix
 * @param {number} count
 * @param {number} [rowH]
 */
function makeScripts(prefix, count, rowH = 42) {
    return Array.from({ length: count }, (_, idx) => ({
        id: `${prefix}_${idx}`,
        scriptName: `${prefix} ${idx}`,
        realH: rowH,
    }));
}

/**
 * @param {{ vpH: number, globalCount: number, presetCount: number, scopedCount?: number, rowH?: number, maxScroll?: number }} opts
 */
function createVirtualizerHarness(opts) {
    const {
        vpH,
        globalCount,
        presetCount,
        scopedCount = 0,
        rowH = 42,
        maxScroll = Infinity,
    } = opts;
    const headerGap = 60;
    /** @type {Record<string, Array<{ id: string, scriptName: string, realH: number }>>} */
    const lists = {
        GLOBAL: makeScripts('g', globalCount, rowH),
        PRESET: makeScripts('p', presetCount, rowH),
        SCOPED: makeScripts('s', scopedCount, rowH),
    };
    const byId = new Map([...lists.GLOBAL, ...lists.PRESET, ...lists.SCOPED].map((s) => [s.id, s]));
    const defs = [
        { sel: '#saved_regex_scripts', type: 'GLOBAL' },
        { sel: '#saved_preset_scripts', type: 'PRESET' },
        { sel: '#saved_scoped_scripts', type: 'SCOPED' },
    ];

    /** @type {Map<string, any>} */
    const sections = new Map();
    let _scrollTop = 0;
    const scrollRoot = {
        get scrollTop() { return _scrollTop; },
        set scrollTop(v) { _scrollTop = Math.max(0, Math.min(maxScroll, v)); },
        getBoundingClientRect: () => ({ top: 0, height: vpH }),
    };

    /** @param {any} secEl */
    const computeRenderedHeight = (secEl) => {
        if (secEl.children.length === 0) {
            return parseFloat(secEl.style.minHeight || '0') || 0;
        }
        let sum = 0;
        for (const ch of secEl.children) {
            if (ch.classList.contains('regex-script-label')) {
                const item = byId.get(ch.id);
                sum += item ? item.realH : rowH;
            } else {
                sum += parseFloat(ch.style.height || '0') || 0;
            }
        }
        return Math.round(sum);
    };

    /** @param {string} sel */
    const getSectionTop = (sel) => {
        let y = headerGap;
        for (const d of defs) {
            if (d.sel === sel) return y;
            y += computeRenderedHeight(sections.get(d.sel)) + headerGap;
        }
        return y;
    };

    for (const d of defs) {
        const el = new MockNode(['regex-script-container']);
        el.getBoundingClientRect = () => ({
            top: getSectionTop(d.sel) - scrollRoot.scrollTop,
            height: computeRenderedHeight(el),
        });
        sections.set(d.sel, el);
    }

    /** @param {any} script */
    const buildRow = (script) => {
        const row = new MockNode(['regex-script-label'], script.id);
        row._rowH = script.realH || rowH;
        return row;
    };
    /** @param {any} el @param {any} script */
    const patchRow = (el, script) => {
        el.id = script.id;
        el._rowH = script.realH || rowH;
        return el;
    };

    /** @type {Array<{ sel: string, start: number, end: number, isFull: boolean }>} */
    const syncCalls = [];
    /** @type {Record<string, any>} */
    const state = {
        tplEl: {},
        dragMaterializedSel: null,
        isDrawerVisible: () => true,
        pendingRender: false,
        sectionDefs: defs,
        listsByType: lists,
        rowH,
        rowHMeasured: true,
        cachedVpH: vpH,
        cachedTopInRoot: new Map(),
        buildRow,
        patchRow,
        ensureLayoutLockCss: () => {},
        /**
         * @param {any} el
         * @param {any[]} scripts
         * @param {number} start
         * @param {number} end
         * @param {boolean} isFull
         * @param {any} metrics
         */
        syncWindowRange: (el, scripts, start, end, isFull, metrics) => {
            const matched = defs.find((d) => sections.get(d.sel) === el);
            syncCalls.push({ sel: matched ? matched.sel : '', start, end, isFull });
            syncRegexWindowRange(el, scripts, start, end, isFull, metrics, {
                rowHeight: state.rowH,
                buildRow,
                patchRow,
            });
        },
    };

    const mockDoc = {
        /** @param {string} id */
        getElementById: (id) => (id === 'rm_extensions_block' ? scrollRoot : null),
        /** @param {string} sel */
        querySelector: (sel) => {
            if (sel === '#regex_container .regex-script-label') {
                for (const el of sections.values()) {
                    const first = el.children.find((/** @type {any} */ c) => c.classList.contains('regex-script-label'));
                    if (first) return first;
                }
                return null;
            }
            return sections.get(sel) || null;
        },
        /** @param {string} tag */
        createElement: (tag) => new MockNode(tag === 'div' ? [] : [tag]),
    };

    const mockWin = {
        innerWidth: 980,
        /** @param {any} el */
        getComputedStyle: (el) => {
            if (el?.classList?.contains('regex-script-label')) return { marginTop: '0px', marginBottom: '0px' };
            return { rowGap: '0px' };
        },
    };

    /** @param {boolean} [forceMeasure] */
    const run = (forceMeasure = false) => {
        const prevDoc = globalThis.document;
        const prevWin = globalThis.window;
        globalThis.document = /** @type {any} */ (mockDoc);
        globalThis.window = /** @type {any} */ (mockWin);
        try {
            renderRegexWindows(state, forceMeasure);
        } finally {
            globalThis.document = prevDoc;
            globalThis.window = prevWin;
        }
    };

    const totalMounted = () => defs.reduce(
        (acc, d) => acc + sections.get(d.sel).children.filter((/** @type {any} */ c) => c.classList.contains('regex-script-label')).length,
        0,
    );

    return { lists, defs, sections, scrollRoot, state, syncCalls, run, totalMounted, getSectionTop };
}

test('W1.1 adaptive TOTAL_BUDGET scales up on tall portrait viewports (1624/1914) and stays <= 28 on desktop (600)', () => {
    const h1624 = createVirtualizerHarness({ vpH: 1624, globalCount: 43, presetCount: 63, rowH: 42 });
    h1624.run(true);
    assert.ok(h1624.totalMounted() >= 45, `Expected >= 45 mounted rows at vpH=1624, got ${h1624.totalMounted()}`);
    assert.ok(h1624.totalMounted() <= 96, `Expected <= 96 mounted rows at vpH=1624, got ${h1624.totalMounted()}`);

    const globalEl1624 = h1624.sections.get('#saved_regex_scripts');
    const mountedRows1624 = globalEl1624.children.filter((/** @type {any} */ c) => c.classList.contains('regex-script-label'));
    assert.equal(mountedRows1624.length, 43, 'All 43 Global rows should be mounted at top of vpH=1624');

    const h1914 = createVirtualizerHarness({ vpH: 1914, globalCount: 43, presetCount: 63, rowH: 42 });
    h1914.run(true);
    assert.ok(h1914.totalMounted() >= 50, `Expected >= 50 mounted rows at vpH=1914, got ${h1914.totalMounted()}`);
    assert.ok(h1914.sections.get('#saved_preset_scripts').children.filter((/** @type {any} */ c) => c.classList.contains('regex-script-label')).length > 0,
        'Preset rows visible in tall 1914px viewport must be mounted simultaneously with Global');

    const hDesktop = createVirtualizerHarness({ vpH: 600, globalCount: 43, presetCount: 63, rowH: 42 });
    hDesktop.run(true);
    assert.ok(hDesktop.totalMounted() > 0 && hDesktop.totalMounted() <= 28,
        `Desktop vpH=600 must stay within 28 rows, got ${hDesktop.totalMounted()}`);
});

test('W1.2 bypassVirt renders all rows in full mode without spacers or minHeight for compat flag, disable flag, and small totals', () => {
    const prevCompat = /** @type {any} */ (globalThis).__ST_V9_COMPAT_MODE__;
    const prevDisable = /** @type {any} */ (globalThis).__ST_V12_DISABLE_REGEX_UI_VIRT__;
    try {
        /** @type {any} */ (globalThis).__ST_V9_COMPAT_MODE__ = true;
        /** @type {any} */ (globalThis).__ST_V12_DISABLE_REGEX_UI_VIRT__ = false;
        const hCompat = createVirtualizerHarness({ vpH: 600, globalCount: 43, presetCount: 63, rowH: 42 });
        hCompat.sections.get('#saved_regex_scripts').style.minHeight = '1800px';
        hCompat.run(true);
        assert.equal(hCompat.totalMounted(), 106, 'v9CompatMode must mount all 106 scripts');
        for (const d of hCompat.defs) {
            const el = hCompat.sections.get(d.sel);
            assert.equal(el.style.minHeight || '', '', `${d.sel} must clear minHeight in v9CompatMode`);
            const hasSpacer = el.children.some((/** @type {any} */ c) => c.classList.contains('st-rv-spacer-top') || c.classList.contains('st-rv-spacer-bot'));
            assert.equal(hasSpacer, false, `${d.sel} must have no spacers in v9CompatMode`);
        }
        assert.ok(hCompat.syncCalls.filter((c) => c.sel !== '#saved_scoped_scripts').every((c) => c.isFull));

        /** @type {any} */ (globalThis).__ST_V9_COMPAT_MODE__ = false;
        /** @type {any} */ (globalThis).__ST_V12_DISABLE_REGEX_UI_VIRT__ = true;
        const hDis = createVirtualizerHarness({ vpH: 600, globalCount: 43, presetCount: 63, rowH: 42 });
        hDis.run(true);
        assert.equal(hDis.totalMounted(), 106, 'Disable flag must mount all 106 scripts');
        for (const d of hDis.defs) {
            const el = hDis.sections.get(d.sel);
            assert.equal(el.style.minHeight || '', '', `${d.sel} must have no minHeight when disabled`);
            assert.equal(el.children.some((/** @type {any} */ c) => c.classList.contains('st-rv-spacer-top') || c.classList.contains('st-rv-spacer-bot')), false);
        }

        /** @type {any} */ (globalThis).__ST_V12_DISABLE_REGEX_UI_VIRT__ = false;
        const hSmall = createVirtualizerHarness({ vpH: 600, globalCount: 12, presetCount: 10, rowH: 42 });
        hSmall.run(true);
        assert.equal(hSmall.totalMounted(), 22, 'totalScripts <= TOTAL_BUDGET must mount all rows in full mode');
        for (const d of hSmall.defs) {
            const el = hSmall.sections.get(d.sel);
            assert.equal(el.style.minHeight || '', '', `${d.sel} must have no minHeight for small list`);
            assert.equal(el.children.some((/** @type {any} */ c) => c.classList.contains('st-rv-spacer-top') || c.classList.contains('st-rv-spacer-bot')), false);
        }
        assert.ok(hSmall.syncCalls.filter((c) => c.sel !== '#saved_scoped_scripts').every((c) => c.isFull));
    } finally {
        /** @type {any} */ (globalThis).__ST_V9_COMPAT_MODE__ = prevCompat;
        /** @type {any} */ (globalThis).__ST_V12_DISABLE_REGEX_UI_VIRT__ = prevDisable;
    }
});

test('W1.3 calibration guard preserves prevCount during shouldForceMeasure + _calibrating', () => {
    const h = createVirtualizerHarness({ vpH: 600, globalCount: 40, presetCount: 40, rowH: 42 });
    h.scrollRoot.scrollTop = 2600;
    const globalEl = h.sections.get('#saved_regex_scripts');
    globalEl._stRvStart = 0;
    globalEl._stRvEnd = 10;
    h.state._calibrating = true;
    h.run(true);
    const globalSync = h.syncCalls.filter((c) => c.sel === '#saved_regex_scripts').at(-1);
    assert.ok(globalSync, 'Expected sync call for Global section');
    assert.ok(globalSync.end - globalSync.start > 0, 'Calibrating guard must prevent unmounting previously mounted section during forceMeasure');

    h.syncCalls.length = 0;
    h.state._calibrating = false;
    globalEl._stRvStart = 0;
    globalEl._stRvEnd = 10;
    h.run(true);
    const globalSyncAfter = h.syncCalls.filter((c) => c.sel === '#saved_regex_scripts').at(-1);
    assert.ok(globalSyncAfter, 'Expected sync call for Global section after calibration');
    assert.equal(globalSyncAfter.end - globalSyncAfter.start, 0, 'Off-screen section must unmount when not calibrating');
});

test('W1.4 hidden drawer clears el.style.minHeight when emptying children', () => {
    const h = createVirtualizerHarness({ vpH: 600, globalCount: 43, presetCount: 63, rowH: 42 });
    h.run(true);
    const globalEl = h.sections.get('#saved_regex_scripts');
    const presetEl = h.sections.get('#saved_preset_scripts');
    assert.ok(parseFloat(globalEl.style.minHeight) > 0);
    assert.ok(parseFloat(presetEl.style.minHeight) > 0);

    h.state.isDrawerVisible = () => false;
    h.run(false);
    assert.equal(h.state.pendingRender, true);
    assert.equal(globalEl.style.minHeight, '', 'Hidden drawer must clear Global minHeight');
    assert.equal(presetEl.style.minHeight, '', 'Hidden drawer must clear Preset minHeight');
    assert.equal(globalEl.childElementCount, 0);
    assert.equal(presetEl.childElementCount, 0);
});

test('W1.5 scrollDelta compensation re-reads clamped scrollRoot.scrollTop before updating cachedTopInRoot', () => {
    const maxScroll = 300;
    const h = createVirtualizerHarness({ vpH: 600, globalCount: 40, presetCount: 40, rowH: 42, maxScroll });
    const globalEl = h.sections.get('#saved_regex_scripts');
    const presetEl = h.sections.get('#saved_preset_scripts');

    h.scrollRoot.scrollTop = 200;
    h.state.cachedTopInRoot.set('#saved_regex_scripts', -500);
    globalEl._stLastListLen = 40;
    globalEl._stLastTotalH = 500;
    globalEl._stLastOffsets = Array.from({ length: 41 }, (_, i) => i * 12.5);

    globalEl.getBoundingClientRect = () => ({ top: -100, height: 1680 });
    presetEl.getBoundingClientRect = () => ({ top: 50, height: 1680 });

    h.run(false);
    assert.equal(h.scrollRoot.scrollTop, maxScroll, 'scrollTop should be clamped at maxScroll');
    assert.equal(
        h.state.cachedTopInRoot.get('#saved_preset_scripts'),
        maxScroll + 50,
        'cachedTopInRoot must use browser-clamped scrollTop, not unclamped curScrollTop',
    );
});

test('W1.6 bindRegexDrawerObservers observes #rm_extensions_block and ignores bubbled inner clicks on #extensions-settings-button', () => {
    /** @type {Element[]} */
    const observed = [];
    /** @type {Record<string, Function[]>} */
    const drawerListeners = {};
    /** @type {Record<string, Function[]>} */
    const btnListeners = {};

    const drawerEl = {
        classList: new MockClassList(['openDrawer']),
        /** @param {string} type @param {Function} fn */
        addEventListener: (type, fn) => {
            (drawerListeners[type] ||= []).push(fn);
        },
        querySelector: () => null,
    };
    const extBtnEl = {
        /** @param {string} type @param {Function} fn */
        addEventListener: (type, fn) => {
            (btnListeners[type] ||= []).push(fn);
        },
    };

    const prevDoc = globalThis.document;
    const prevRO = globalThis.ResizeObserver;
    const prevMO = globalThis.MutationObserver;
    const prevSetTimeout = globalThis.setTimeout;
    /** @type {Function[]} */
    const queuedTimers = [];
    let syncCalls = 0;

    globalThis.document = /** @type {any} */ ({
        /** @param {string} id */
        getElementById: (id) => {
            if (id === 'rm_extensions_block') return drawerEl;
            if (id === 'extensions-settings-button') return extBtnEl;
            return null;
        },
    });
    globalThis.ResizeObserver = /** @type {any} */ (class {
        /** @param {Function} cb */
        constructor(cb) { this._cb = cb; }
        /** @param {Element} el */
        observe(el) { observed.push(el); }
        disconnect() {}
    });
    globalThis.MutationObserver = /** @type {any} */ (class {
        observe() {}
        disconnect() {}
    });
    globalThis.setTimeout = /** @type {any} */ ((/** @type {Function} */ fn) => {
        queuedTimers.push(fn);
        return queuedTimers.length;
    });

    try {
        bindRegexDrawerObservers({
            onSchedule: () => {},
            onSyncIfOpen: () => { syncCalls++; },
            onPendingOpen: () => {},
            isDrawerVisible: () => true,
        });

        assert.ok(observed.includes(/** @type {any} */ (drawerEl)), 'ResizeObserver must observe #rm_extensions_block drawer');

        const clickHandlers = btnListeners.click || [];
        assert.equal(clickHandlers.length, 1);

        clickHandlers[0]({
            target: {
                nodeType: 1,
                /** @param {string} sel */
                closest: (sel) => (sel === '#rm_extensions_block' ? drawerEl : null),
            },
        });
        while (queuedTimers.length) queuedTimers.shift()?.();
        assert.equal(syncCalls, 0, 'Bubbled click from inside #rm_extensions_block must be ignored');

        clickHandlers[0]({
            target: {
                nodeType: 1,
                closest: () => null,
            },
        });
        while (queuedTimers.length) queuedTimers.shift()?.();
        assert.equal(syncCalls, 1, 'Click on #extensions-settings-button itself must trigger sync');
    } finally {
        globalThis.document = prevDoc;
        globalThis.ResizeObserver = prevRO;
        globalThis.MutationObserver = prevMO;
        globalThis.setTimeout = prevSetTimeout;
    }
});

test('W1.7 patch_frontend_render_perf reports needs_patch when hooks are applied but st-v12-regex-virtualizer sidecar is stale', () => {
    const unit = CORE_PATCH_UNITS.find((u) => u.id === 'patch_frontend_render_perf');
    assert.ok(unit, 'patch_frontend_render_perf unit must exist');

    const origPredicate = CORE_HOOK_PREDICATES['patch_frontend_render_perf::public/scripts/extensions/regex/index.js'];
    const regRel = 'public/scripts/extensions/regex/index.js';
    const regSrc = '/* stub */';
    CORE_HOOK_PREDICATES['patch_frontend_render_perf::public/scripts/extensions/regex/index.js'] = () => true;
    try {
        const makeCtx = (/** @type {boolean} */ virtUpToDate) => ({
            /** @param {string} rel */
            read: (rel) => {
                if (rel === regRel) return regSrc;
                if (rel === 'public/scripts/st-v12-regex-virtualizer.js') return '// old sidecar';
                if (rel === 'public/scripts/st-v12-heavy-code-shield.js') return '// shield';
                return '';
            },
            /** @param {string} _src @param {string} tplRel */
            sidecarUpToDate: (_src, tplRel) => {
                if (tplRel === 'templates/st-v12-regex-virtualizer.js') return virtUpToDate;
                return true;
            },
        });

        const staleRes = unit.evaluate(makeCtx(false));
        assert.equal(staleRes.status, 'needs_patch', 'Stale regex virtualizer sidecar must trigger needs_patch');
        assert.ok(staleRes.details.some((d) => d.includes('st-v12-regex-virtualizer')),
            'Details must mention st-v12-regex-virtualizer sidecar sync');

        const freshRes = unit.evaluate(makeCtx(true));
        assert.equal(freshRes.status, 'already_applied', 'Up-to-date sidecars must report already_applied');
    } finally {
        CORE_HOOK_PREDICATES['patch_frontend_render_perf::public/scripts/extensions/regex/index.js'] = origPredicate;
    }
});

/** @param {string} prop */
function camelToCss(prop) {
    return prop.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
}

function createW2Style() {
    /** @type {Map<string, { value: string, priority: string }>} */
    const props = new Map();
    const target = {
        /** @param {string} name @param {string} value @param {string} [priority] */
        setProperty(name, value, priority = '') {
            props.set(String(name).toLowerCase(), { value: String(value), priority: String(priority || '') });
        },
        /** @param {string} name */
        removeProperty(name) {
            const k = String(name).toLowerCase();
            const prev = props.get(k)?.value || '';
            props.delete(k);
            return prev;
        },
        /** @param {string} name */
        getPropertyValue(name) {
            return props.get(String(name).toLowerCase())?.value || '';
        },
        /** @param {string} name */
        getPropertyPriority(name) {
            return props.get(String(name).toLowerCase())?.priority || '';
        },
    };
    return new Proxy(target, {
        get(t, key) {
            if (typeof key === 'string' && !(key in t)) {
                return props.get(camelToCss(key))?.value || '';
            }
            return t[/** @type {keyof typeof t} */ (key)];
        },
        set(t, key, value) {
            if (typeof key === 'string' && !(key in t)) {
                props.set(camelToCss(key), { value: String(value ?? ''), priority: '' });
                return true;
            }
            t[/** @type {keyof typeof t} */ (key)] = value;
            return true;
        },
    });
}

function createW2Fragment() {
    return {
        nodeType: 11,
        /** @type {any[]} */
        childNodes: [],
        /** @param {any} n */
        appendChild(n) {
            if (!n) return n;
            if (n.nodeType === 11 && Array.isArray(n.childNodes)) {
                for (const c of n.childNodes) this.childNodes.push(c);
                n.childNodes.length = 0;
            } else {
                this.childNodes.push(n);
            }
            return n;
        },
    };
}

/** @param {any} parent */
function syncW2Siblings(parent) {
    const list = parent.childNodes;
    for (let i = 0; i < list.length; i++) {
        list[i].parentNode = parent;
        list[i].nextSibling = i + 1 < list.length ? list[i + 1] : null;
    }
    parent.children = list;
}

/**
 * @param {{
 *   clientWidth?: number,
 *   clientHeight?: number,
 *   cardHeight?: number,
 *   rowGap?: number,
 *   forcedTopSpacerHeight?: number | null,
 *   forcedFirstCardHeight?: number | null,
 *   anchorTopShiftHook?: ((el: any, computedTop: number) => number) | null,
 * }} [opts]
 */
function createW2CharListFixture({
    clientWidth = 360,
    clientHeight = 400,
    cardHeight = 80,
    rowGap = 0,
    forcedTopSpacerHeight = null,
    forcedFirstCardHeight = null,
    anchorTopShiftHook = null,
} = {}) {
    const counters = { replaceChildren: 0 };
    /** @type {Array<(entries: any[]) => void>} */
    const roCallbacks = [];

    class MockResizeObserver {
        /** @param {(entries: any[]) => void} cb */
        constructor(cb) {
            this.cb = cb;
            roCallbacks.push(cb);
        }
        observe() {}
        disconnect() {}
    }

    class MockMutationObserver {
        observe() {}
        disconnect() {}
    }

    /** @param {any} el */
    const createEmitter = (el) => {
        /** @type {Map<string, Set<Function>>} */
        el._listeners = new Map();
        /** @param {string} ev @param {Function} fn */
        el.addEventListener = (ev, fn) => {
            if (!el._listeners.has(ev)) el._listeners.set(ev, new Set());
            el._listeners.get(ev).add(fn);
        };
        /** @param {string} ev @param {Function} fn */
        el.removeEventListener = (ev, fn) => {
            el._listeners.get(ev)?.delete(fn);
        };
        /** @param {string} ev */
        el.dispatchEvent = (ev) => {
            for (const fn of el._listeners.get(ev) || []) fn();
        };
    };

    /** @type {any} */
    const panelEl = {
        nodeType: 1,
        isConnected: true,
        id: 'right-nav-panel',
        style: createW2Style(),
        classList: new MockClassList([]),
        scrollTop: 0,
        clientHeight,
        clientWidth,
        getBoundingClientRect: () => ({ top: 0, bottom: clientHeight, left: 0, right: clientWidth, height: clientHeight, width: clientWidth }),
    };
    createEmitter(panelEl);

    /** @type {any} */
    const listEl = {
        nodeType: 1,
        isConnected: true,
        id: 'rm_print_characters_block',
        parentElement: panelEl,
        style: createW2Style(),
        classList: new MockClassList([]),
        /** @type {any[]} */
        childNodes: [],
        /** @type {any[]} */
        children: [],
        scrollTop: 0,
        clientHeight,
        clientWidth,
        getBoundingClientRect() {
            return { top: 0, bottom: this.clientHeight, left: 0, right: this.clientWidth, height: this.clientHeight, width: this.clientWidth };
        },
        /** @param {any} n */
        appendChild(n) {
            if (!n) return n;
            const toAdd = n.nodeType === 11 && Array.isArray(n.childNodes) ? [...n.childNodes] : [n];
            if (n.nodeType === 11 && Array.isArray(n.childNodes)) n.childNodes.length = 0;
            for (const c of toAdd) {
                const idx = this.childNodes.indexOf(c);
                if (idx >= 0) this.childNodes.splice(idx, 1);
                this.childNodes.push(c);
            }
            syncW2Siblings(this);
            return n;
        },
        /** @param {any} n @param {any} ref */
        insertBefore(n, ref) {
            if (!n) return n;
            const toAdd = n.nodeType === 11 && Array.isArray(n.childNodes) ? [...n.childNodes] : [n];
            if (n.nodeType === 11 && Array.isArray(n.childNodes)) n.childNodes.length = 0;
            for (const c of toAdd) {
                const idx = this.childNodes.indexOf(c);
                if (idx >= 0) this.childNodes.splice(idx, 1);
            }
            const refIdx = ref ? this.childNodes.indexOf(ref) : -1;
            if (refIdx >= 0) this.childNodes.splice(refIdx, 0, ...toAdd);
            else this.childNodes.push(...toAdd);
            syncW2Siblings(this);
            return n;
        },
        /** @param {any} n */
        removeChild(n) {
            const idx = this.childNodes.indexOf(n);
            if (idx >= 0) {
                this.childNodes.splice(idx, 1);
                n.parentNode = null;
                n.nextSibling = null;
                syncW2Siblings(this);
            }
            return n;
        },
        /** @param {any} node */
        replaceChildren(node) {
            counters.replaceChildren++;
            for (const prev of this.childNodes) {
                prev.parentNode = null;
                prev.nextSibling = null;
            }
            this.childNodes = [];
            this.children = [];
            this.appendChild(node);
        },
        /** @param {string} sel */
        querySelector(sel) {
            const parts = sel.split(',').map((s) => s.trim());
            for (const c of this.childNodes) {
                for (const p of parts) {
                    if (p.startsWith('.') && c.classList?.contains(p.slice(1))) return c;
                    const m = p.match(/\[data-chid="([^"]+)"\]/);
                    if (m && String(c.attrs?.['data-chid']) === m[1]) return c;
                }
            }
            return null;
        },
    };
    createEmitter(listEl);

    /** @param {any} target */
    const computeChildRect = (target) => {
        let y = 0;
        for (const c of listEl.childNodes) {
            if (c.nodeType !== 1 || c.style.display === 'none') {
                if (c === target) return { top: 0, bottom: 0, left: 0, right: 0, height: 0, width: 0 };
                continue;
            }
            const isTopSpacer = c.className === 'st-v9-char-spacer-top';
            const isBotSpacer = c.className === 'st-v9-char-spacer-bot';
            const rawH = (isTopSpacer || isBotSpacer)
                ? (parseFloat(c.style.height || '0') || 0)
                : (c._boxH || cardHeight);
            const h = (isTopSpacer && forcedTopSpacerHeight !== null)
                ? forcedTopSpacerHeight
                : ((!isTopSpacer && !isBotSpacer && forcedFirstCardHeight !== null) ? forcedFirstCardHeight : rawH);
            let top = y - listEl.scrollTop;
            if (anchorTopShiftHook && !isTopSpacer && !isBotSpacer) {
                top = anchorTopShiftHook(c, top);
            }
            if (c === target) {
                return { top, bottom: top + h, left: 0, right: listEl.clientWidth, height: h, width: listEl.clientWidth };
            }
            y += rawH + rowGap;
        }
        return { top: 0, bottom: 0, left: 0, right: 0, height: 0, width: 0 };
    };

    /**
     * @param {string[]} [cls]
     * @param {Record<string, string>} [attrs]
     * @param {number} [boxH]
     */
    const makeEl = (cls = [], attrs = {}, boxH = cardHeight) => {
        /** @type {any} */
        const el = {
            nodeType: 1,
            isConnected: true,
            parentNode: null,
            nextSibling: null,
            style: createW2Style(),
            className: cls.join(' '),
            classList: new MockClassList(cls),
            attrs: { ...attrs },
            _boxH: boxH,
            /** @param {string} k */
            getAttribute: (k) => (k in el.attrs ? el.attrs[k] : null),
            getBoundingClientRect: () => computeChildRect(el),
        };
        return el;
    };

    const doc = {
        body: { classList: new MockClassList([]) },
        createElement: () => makeEl(),
        createDocumentFragment: () => createW2Fragment(),
        /** @param {string} id */
        getElementById: (id) => (id === 'right-nav-panel' ? panelEl : id === 'rm_print_characters_block' ? listEl : null),
    };
    listEl.ownerDocument = doc;

    const origDoc = globalThis.document;
    const origGetCS = globalThis.getComputedStyle;
    const origMO = globalThis.MutationObserver;
    const origRO = globalThis.ResizeObserver;
    const origRAF = globalThis.requestAnimationFrame;

    globalThis.document = /** @type {any} */ (doc);
    globalThis.getComputedStyle = /** @type {any} */ ((el) => {
        if (el === listEl) {
            return {
                display: 'flex',
                flexDirection: 'column',
                rowGap: rowGap > 0 ? `${rowGap}px` : '0px',
                columnGap: '0px',
                paddingLeft: '0px',
                paddingRight: '0px',
                overflowY: 'auto',
            };
        }
        return { display: 'block', flexDirection: 'column', rowGap: '0px', columnGap: '0px', paddingLeft: '0px', paddingRight: '0px', overflowY: 'visible' };
    });
    globalThis.MutationObserver = /** @type {any} */ (MockMutationObserver);
    globalThis.ResizeObserver = /** @type {any} */ (MockResizeObserver);
    globalThis.requestAnimationFrame = /** @type {any} */ ((/** @type {() => void} */ fn) => setTimeout(fn, 0));

    const restore = () => {
        globalThis.document = origDoc;
        globalThis.getComputedStyle = origGetCS;
        globalThis.MutationObserver = origMO;
        globalThis.ResizeObserver = origRO;
        globalThis.requestAnimationFrame = origRAF;
    };

    return { listEl, panelEl, makeEl, counters, triggerResize: () => roCallbacks.forEach((cb) => cb([])), restore };
}

test('W2.1 collapsed (0px/10px) and theme-clamped (100px when topPadPx=1500) topSpacer immediately trip broken_spacer and materializeAll()', async () => {
    for (const [label, spacerH, scrollTarget] of /** @type {Array<[string, number, number]>} */ ([
        ['collapsed-0px', 0, 1800],
        ['collapsed-10px', 10, 1800],
        ['clamped-100px-at-1500', 100, 1900],
    ])) {
        const fx = createW2CharListFixture({
            clientWidth: 360,
            clientHeight: 400,
            cardHeight: 80,
            forcedTopSpacerHeight: spacerH,
        });
        try {
            const items = Array.from({ length: 80 }, (_, i) => ({ id: i, type: 'character', item: { name: `C${i}` } }));
            const ctrl = createCharListVirtualController({ threshold: 24 });
            ctrl.mount(
                fx.listEl,
                items,
                (it) => fx.makeEl(['character_select'], { 'data-chid': String(it.id) }, 80),
                { displayCount: items.length },
            );
            assert.equal(ctrl.isActive(), true);

            fx.listEl.scrollTop = scrollTarget;
            fx.listEl.dispatchEvent('scroll');
            await new Promise((r) => setTimeout(r, 25));

            assert.equal(ctrl.isActive(), false, `${label}: must self-heal via materializeAll()`);
            assert.equal(ctrl.getStats().autoDisabledReason, 'broken_spacer', `${label}: must set autoDisabledReason='broken_spacer'`);
            assert.equal(
                fx.listEl.childNodes.filter((/** @type {any} */ n) => n.classList?.contains('character_select')).length,
                items.length,
                `${label}: must materialize all items`,
            );
            assert.equal(fx.listEl.scrollTop, scrollTarget, `${label}: must preserve scrollTop`);
        } finally {
            fx.restore();
        }
    }
});

test('W2.2 touch downward scroll skips negative scrollTop pull-back and rolling 3000ms bounce-breaker trips at 4 shifts across a neutral frame', async () => {
    let shiftBudget = 0;
    let renderCount = 0;
    const fx = createW2CharListFixture({
        clientWidth: 360,
        clientHeight: 400,
        cardHeight: 80,
        anchorTopShiftHook: (_el, computedTop) => (shiftBudget > 0 && computedTop >= -20 ? computedTop - shiftBudget : computedTop),
    });
    try {
        const items = Array.from({ length: 120 }, (_, i) => ({ id: i, type: 'character', item: { name: `T${i}` } }));
        const ctrl = createCharListVirtualController({ threshold: 24 });
        ctrl.mount(
            fx.listEl,
            items,
            (it) => {
                renderCount++;
                if (renderCount > 12) shiftBudget = 12;
                return fx.makeEl(['character_select'], { 'data-chid': String(it.id) }, 80);
            },
            { displayCount: items.length },
        );
        assert.equal(ctrl.isActive(), true);

        fx.listEl.dispatchEvent('touchstart');

        // Shift 1 (delta = -12, below old -16 threshold): must NOT pull scrollTop backward during touch
        shiftBudget = 0;
        fx.listEl.scrollTop = 420;
        fx.listEl.dispatchEvent('scroll');
        await new Promise((r) => setTimeout(r, 25));
        assert.equal(fx.listEl.scrollTop, 420, 'Touch downward scroll must NOT pull scrollTop backward on delta=-12');
        assert.equal(ctrl.isActive(), true);

        // Shift 2
        shiftBudget = 0;
        fx.listEl.scrollTop = 740;
        fx.listEl.dispatchEvent('scroll');
        await new Promise((r) => setTimeout(r, 25));
        assert.equal(fx.listEl.scrollTop, 740);
        assert.equal(ctrl.isActive(), true);

        // Shift 3
        shiftBudget = 0;
        fx.listEl.scrollTop = 1060;
        fx.listEl.dispatchEvent('scroll');
        await new Promise((r) => setTimeout(r, 25));
        assert.equal(fx.listEl.scrollTop, 1060);
        assert.equal(ctrl.isActive(), true);

        // Neutral frame (same window, no negative shift) must NOT wipe negCompStreak
        shiftBudget = 0;
        const savedRenderCount = renderCount;
        renderCount = -99999;
        fx.listEl.scrollTop = 1140;
        fx.listEl.dispatchEvent('scroll');
        await new Promise((r) => setTimeout(r, 25));
        assert.equal(ctrl.isActive(), true, 'Neutral frame must not trip breaker');

        // Shift 4 within 3000ms rolling window must trip breaker at 4!
        renderCount = savedRenderCount + 100;
        shiftBudget = 0;
        fx.listEl.scrollTop = 1460;
        fx.listEl.dispatchEvent('scroll');
        await new Promise((r) => setTimeout(r, 25));
        assert.equal(ctrl.isActive(), false, '4th negative shift (-12px) across neutral frame must trip bounce_breaker');
        assert.equal(ctrl.getStats().autoDisabledReason, 'bounce_breaker');
        assert.equal(fx.listEl.scrollTop, 1460);

        fx.listEl.dispatchEvent('touchend');
    } finally {
        fx.restore();
    }
});

test('W2.3 ResizeObserver <= 18px scrollbar jitter does not wipe rowHeights or call replaceChildren()', async () => {
    const fx = createW2CharListFixture({
        clientWidth: 360,
        clientHeight: 400,
        cardHeight: 80,
    });
    try {
        const items = Array.from({ length: 60 }, (_, i) => ({ id: i, type: 'character', item: { name: `J${i}` } }));
        const ctrl = createCharListVirtualController({ threshold: 24 });
        ctrl.mount(
            fx.listEl,
            items,
            (it) => fx.makeEl(['character_select'], { 'data-chid': String(it.id) }, 80),
            { displayCount: items.length },
        );
        const beforeStats = ctrl.getStats();
        assert.ok(beforeStats.measuredRows > 0, 'Expected measured rows after mount');
        const beforeReplace = fx.counters.replaceChildren;

        // 11px scrollbar jitter (<= 18px) must be ignored
        fx.listEl.clientWidth = 349;
        fx.triggerResize();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(fx.counters.replaceChildren, beforeReplace, '11px jitter must NOT call replaceChildren()');
        assert.equal(ctrl.getStats().measuredRows, beforeStats.measuredRows, '11px jitter must NOT wipe rowHeights');

        // 30px real resize (> 18px) while visible must incrementally reuse nodes (no replaceChildren!)
        fx.listEl.clientWidth = 319;
        fx.triggerResize();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(fx.counters.replaceChildren, beforeReplace, 'widthChanged while visible must reuse nodes via forceFresh: false');

        ctrl.teardown();
    } finally {
        fx.restore();
    }
});

test('W2.4 high-DPR Android Desktop Mode with spoofed deviceMemory=0 stays off ultra tier on loopback', () => {
    const uaDesktop = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36';
    const highDpr = detectClientProfile(
        { isSecureContext: true, screen: { width: 360, height: 800 }, devicePixelRatio: 3.298 },
        { userAgent: uaDesktop, platform: 'Linux x86_64', maxTouchPoints: 5, deviceMemory: undefined },
        { hostname: '127.0.0.1' },
    );
    assert.equal(highDpr.isAndroidPhone, true);
    assert.equal(highDpr.deviceMemory, 0);
    assert.equal(highDpr.isLowRamMobile, false, 'High-DPR phone with deviceMemory=0 (Brave Shields) must NOT be flagged isLowRamMobile');
    assert.equal(resolveIosThinClientTier('auto', highDpr), 'off', 'Loopback high-DPR Android Desktop Mode must resolve to off');

    const lowDpr = detectClientProfile(
        { isSecureContext: true, screen: { width: 360, height: 800 }, devicePixelRatio: 2 },
        { userAgent: uaDesktop, platform: 'Linux x86_64', maxTouchPoints: 5, deviceMemory: 0 },
        { hostname: '127.0.0.1' },
    );
    assert.equal(lowDpr.isLowRamMobile, true, 'Android phone with deviceMemory=0 and dpr<=2 must remain isLowRamMobile=true');
    assert.equal(resolveIosThinClientTier('auto', lowDpr), 'ultra');
});

test('W2.5 selectIosIframeWinners with maxActive=1 restores in-viewport older iframe when newestEntry is far off-screen', () => {
    assert.equal(typeof chatViewport.selectIosIframeWinners, 'function', 'selectIosIframeWinners must be exported');

    /**
     * @param {string} id
     * @param {number} top
     * @param {boolean} deferred
     */
    const makeFrame = (id, top, deferred) => {
        /** @type {Record<string, string>} */
        const attrs = deferred
            ? { 'data-st-lazy-deferred': '1', 'data-st-lazy-srcdoc': `<div>${'x'.repeat(240)}</div>`, src: 'about:blank' }
            : { srcdoc: `<div>${'y'.repeat(240)}</div>` };
        /** @type {Record<string, string>} */
        const dataset = deferred
            ? { stLazyDeferred: '1', stLazySrcdoc: attrs['data-st-lazy-srcdoc'] }
            : {};
        return {
            id,
            name: '',
            dataset,
            /** @param {string} k */
            hasAttribute: (k) => k in attrs,
            /** @param {string} k */
            getAttribute: (k) => (k in attrs ? attrs[k] : null),
            getBoundingClientRect: () => ({ top, bottom: top + 200, width: 360, height: 200 }),
        };
    };

    const olderDeferred = makeFrame('old_def', 100, true);
    const newestFar = makeFrame('new_far', 5000, false);
    const mkMes = (/** @type {any} */ iframe) => ({
        classList: new MockClassList(['mes']),
        /** @param {string} sel */
        querySelectorAll: (sel) => (sel === 'iframe' ? [iframe] : []),
        getBoundingClientRect: () => iframe.getBoundingClientRect(),
    });
    const chatEl = {
        children: [mkMes(olderDeferred), mkMes(newestFar)],
        getBoundingClientRect: () => ({ top: 0, bottom: 800, width: 360, height: 800 }),
    };

    const scrolledUp = chatViewport.selectIosIframeWinners(/** @type {any} */ (chatEl), {
        maxActive: 1,
        unloadDistancePx: 1200,
        deferredMaxDistancePx: 900,
        viewportTop: 0,
        viewportHeight: 800,
        includeDeferred: true,
    });
    assert.equal(scrolledUp.winners.size, 1);
    assert.equal(scrolledUp.winners.has(olderDeferred), true, 'In-viewport older iframe must win when newestEntry is far off-screen');
    assert.equal(scrolledUp.winners.has(newestFar), false);

    // When newestEntry is within maxDist, newestEntry stays protected
    const newestNear = makeFrame('new_near', 1100, false);
    const chatNear = {
        children: [mkMes(olderDeferred), mkMes(newestNear)],
        getBoundingClientRect: () => ({ top: 0, bottom: 800, width: 360, height: 800 }),
    };
    const nearPlan = chatViewport.selectIosIframeWinners(/** @type {any} */ (chatNear), {
        maxActive: 1,
        unloadDistancePx: 1200,
        deferredMaxDistancePx: 900,
        viewportTop: 0,
        viewportHeight: 800,
        includeDeferred: true,
    });
    assert.equal(nearPlan.winners.has(newestNear), true, 'newestEntry must remain protected when within maxDist');
});

test('W2.6 style.css Mali containment, spacer relaxation, and scoped overflow invariants', () => {
    const css = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/style.css'), 'utf8');

    assert.match(
        css,
        /\.st-rv-spacer-top,\s*[\r\n]+\s*\.st-rv-spacer-bot\s*\{[^}]*contain:\s*size layout style;/s,
        '.st-rv-spacer-top/.st-rv-spacer-bot must use contain: size layout style',
    );
    assert.equal(/\.st-rv-spacer-top[\s\S]{0,120}contain:\s*strict;/s.test(css), false, 'Spacers must NOT use contain: strict');

    assert.match(
        css,
        /html\.st-android-desktop-guard:not\(\.st-v9-compat\)\s+#top-settings-holder\s+\.drawer-content\.closedDrawer\s*\{[^}]*content-visibility:\s*visible\s*!important;[^}]*contain:\s*none\s*!important;/s,
        'st-android-desktop-guard must force content-visibility: visible and contain: none on closedDrawer',
    );
    assert.match(
        css,
        /html\.st-android-desktop-guard:not\(\.st-v9-compat\)\s+#rm_extensions_block[\s\S]*?#rm_print_characters_block\s+\.group_select\s*\{[^}]*contain:\s*none\s*!important;/s,
        'st-android-desktop-guard must set contain: none !important on Mali-sensitive containers',
    );

    const guardBeforeMedia = css.match(/html\.st-android-desktop-guard:not\(\.st-v9-compat\)\s*\{[^}]*\}/s)?.[0] || '';
    const guardBodyBeforeMedia = css.match(/html\.st-android-desktop-guard:not\(\.st-v9-compat\)\s*>\s*body:not\(\.scrollY\)\s*\{[^}]*\}/s)?.[0] || '';
    assert.equal(/overflow-x:\s*clip/i.test(guardBeforeMedia), false, 'html overflow-x: clip must only appear inside @media (min-width: 1001px)');
    assert.equal(/overflow-x:\s*clip/i.test(guardBodyBeforeMedia), false, 'body overflow-x: clip must only appear inside @media (min-width: 1001px)');

    assert.equal(
        /html\.st-android-desktop-guard:not\(\.st-v9-compat\)\s+#chat\s*>\s*\.mes\s+\.mes_text\s*\{[^}]*overflow-x:\s*auto;/s.test(css),
        false,
        'Must NOT set overflow-x: auto directly on .mes_text',
    );
    assert.equal(/html\[style\*=/i.test(css), false, 'ZERO html[style*=...] allowed');
    assert.equal(/html:has\(/i.test(css), false, 'ZERO html:has(...) allowed');
});

test('W2.7 touchActive expires after 15s and recovers via window capture-phase touchend when touch target is detached', async () => {
    let shiftBudget = 0;
    let renderCount = 0;
    const fx = createW2CharListFixture({
        clientWidth: 360,
        clientHeight: 400,
        cardHeight: 80,
        anchorTopShiftHook: (_el, computedTop) => (shiftBudget > 0 && computedTop >= -20 ? computedTop - shiftBudget : computedTop),
    });

    /** @type {Array<{ type: string, fn: Function, opts: any }>} */
    const winAdded = [];
    /** @type {Array<{ type: string, fn: Function, opts: any }>} */
    const winRemoved = [];
    const origWin = globalThis.window;
    const origDateNow = Date.now;
    let fakeNow = origDateNow();
    Date.now = () => fakeNow;
    globalThis.window = /** @type {any} */ ({
        /** @param {string} type @param {Function} fn @param {any} opts */
        addEventListener(type, fn, opts) { winAdded.push({ type, fn, opts }); },
        /** @param {string} type @param {Function} fn @param {any} opts */
        removeEventListener(type, fn, opts) { winRemoved.push({ type, fn, opts }); },
    });

    try {
        const items = Array.from({ length: 120 }, (_, i) => ({ id: i, type: 'character', item: { name: `D${i}` } }));
        const ctrl = createCharListVirtualController({ threshold: 24 });
        ctrl.mount(
            fx.listEl,
            items,
            (it) => {
                renderCount++;
                if (renderCount > 12) shiftBudget = 12;
                return fx.makeEl(['character_select'], { 'data-chid': String(it.id) }, 80);
            },
            { displayCount: items.length },
        );

        const capEnd = winAdded.find((e) => e.type === 'touchend' && e.opts?.capture === true);
        const capCancel = winAdded.find((e) => e.type === 'touchcancel' && e.opts?.capture === true);
        assert.ok(capEnd, 'Must attach capture-phase passive touchend listener on window');
        assert.ok(capCancel, 'Must attach capture-phase passive touchcancel listener on window');

        // 1. Capture-phase window touchend ends a stuck touch gesture (e.g. target detached before bubbling)
        fx.listEl.dispatchEvent('touchstart');
        capEnd.fn();
        fakeNow += 500;
        shiftBudget = 0;
        fx.listEl.scrollTop = 420;
        fx.listEl.dispatchEvent('scroll');
        await new Promise((r) => setTimeout(r, 25));
        assert.equal(fx.listEl.scrollTop, 408, 'After window capture touchend + 500ms tail, negative delta compensation must resume');

        // 2. If even window touchend never fires, 15s watchdog expires touchActive
        fx.listEl.dispatchEvent('touchstart');
        fakeNow += 15001;
        shiftBudget = 0;
        fx.listEl.scrollTop = 740;
        fx.listEl.dispatchEvent('scroll');
        await new Promise((r) => setTimeout(r, 25));
        assert.equal(fx.listEl.scrollTop, 728, 'After >15s without touchend, touchActive watchdog must expire');

        ctrl.teardown();
        assert.equal(winRemoved.filter((e) => e.opts?.capture === true).length, 2, 'teardown must remove capture-phase window touch listeners');
    } finally {
        Date.now = origDateNow;
        globalThis.window = origWin;
        fx.restore();
    }
});

test('W2.8 isSpacerLayoutBroken avoids false positives on large containerRowGap (expectedSpH < 48) and hidden drawer (firstH === 0)', async () => {
    // 1. rowGap=40, cardHeight=55 -> row 1 offset = 55, topPadPx = 55, expectedSpH = 55 - 40 = 15 (< 48)
    //    Even with forcedTopSpacerHeight = 15 (which is < 20), must NOT trip broken_spacer!
    const fxGap = createW2CharListFixture({
        clientWidth: 360,
        clientHeight: 400,
        cardHeight: 15,
        rowGap: 40,
        forcedTopSpacerHeight: 15,
    });
    try {
        const items = Array.from({ length: 60 }, (_, i) => ({ id: i, type: 'character', item: { name: `G${i}` } }));
        const ctrl = createCharListVirtualController({ threshold: 24 });
        ctrl.mount(
            fxGap.listEl,
            items,
            (it) => fxGap.makeEl(['character_select'], { 'data-chid': String(it.id) }, 25),
            { displayCount: items.length },
        );
        // scrollTop = 360 with cardHeight=25 + rowGap=40 (stride=65) -> firstVisRow=5, startRow=1 -> topPadPx=65, expectedSpH=25 (< 48)
        fxGap.listEl.scrollTop = 360;
        fxGap.listEl.dispatchEvent('scroll');
        await new Promise((r) => setTimeout(r, 25));
        assert.equal(ctrl.getStats().winStart, 1, 'Expected winStart=1 so topPadPx > 48 is actually exercised');
        assert.equal(ctrl.isActive(), true, 'Large containerRowGap where expectedSpH < 48 must NOT falsely trip broken_spacer');
        ctrl.teardown();
    } finally {
        fxGap.restore();
    }

    // 2. Hidden drawer (firstH === 0) with collapsed spacer (0px) must NOT trip broken_spacer
    const fxHidden = createW2CharListFixture({
        clientWidth: 360,
        clientHeight: 400,
        cardHeight: 80,
        forcedTopSpacerHeight: 0,
        forcedFirstCardHeight: 0,
    });
    try {
        const items = Array.from({ length: 60 }, (_, i) => ({ id: i, type: 'character', item: { name: `H${i}` } }));
        const ctrl = createCharListVirtualController({ threshold: 24 });
        ctrl.mount(
            fxHidden.listEl,
            items,
            (it) => fxHidden.makeEl(['character_select'], { 'data-chid': String(it.id) }, 80),
            { displayCount: items.length },
        );
        fxHidden.listEl.scrollTop = 1800;
        fxHidden.listEl.dispatchEvent('scroll');
        await new Promise((r) => setTimeout(r, 25));
        assert.equal(ctrl.isActive(), true, 'Hidden drawer (firstH === 0) must NOT falsely trip broken_spacer');
        ctrl.teardown();
    } finally {
        fxHidden.restore();
    }
});

test('W2.9 slow upward scroll (-10px x 3 frames = -30px < -24px) resets negCompStreak cleanly', async () => {
    let shiftBudget = 0;
    let renderCount = 0;
    const fx = createW2CharListFixture({
        clientWidth: 360,
        clientHeight: 400,
        cardHeight: 80,
        anchorTopShiftHook: (_el, computedTop) => (shiftBudget > 0 && computedTop >= -20 ? computedTop - shiftBudget : computedTop),
    });
    try {
        const items = Array.from({ length: 120 }, (_, i) => ({ id: i, type: 'character', item: { name: `S${i}` } }));
        const ctrl = createCharListVirtualController({ threshold: 24 });
        ctrl.mount(
            fx.listEl,
            items,
            (it) => {
                renderCount++;
                if (renderCount > 12) shiftBudget = 12;
                return fx.makeEl(['character_select'], { 'data-chid': String(it.id) }, 80);
            },
            { displayCount: items.length },
        );

        fx.listEl.dispatchEvent('touchstart');

        // Accumulate 3 negative shifts (streak = 3, high watermark = 1060)
        for (const top of [420, 740, 1060]) {
            shiftBudget = 0;
            fx.listEl.scrollTop = top;
            fx.listEl.dispatchEvent('scroll');
            await new Promise((r) => setTimeout(r, 25));
        }
        assert.equal(ctrl.isActive(), true);

        // Slow upward scroll inside same window: -10px per frame x 3 frames = -30px total (< -24px)
        // At scrollTop=1060..1030 -> 1060/80=13 (startRow=9), keep inside 1060->1050->1040->1030:
        // Use 1100, 1090, 1080, 1070? Even better: 4th shift at 1380 verifies streak reset,
        // and control assertion with a non-resetting 1055 verifies breaker would otherwise trip.
        const savedRenderCount = renderCount;
        renderCount = -99999;
        for (const top of [1050, 1040, 1030]) {
            shiftBudget = 0;
            fx.listEl.scrollTop = top;
            fx.listEl.dispatchEvent('scroll');
            await new Promise((r) => setTimeout(r, 25));
        }

        // Next negative shift after streak reset starts at 1, so it MUST NOT trip bounce_breaker!
        // Use % 80 === 20 offsets (matching 420/740/1060) so the chosen top anchor has top >= -20.
        renderCount = savedRenderCount + 100;
        shiftBudget = 0;
        fx.listEl.scrollTop = 1380;
        fx.listEl.dispatchEvent('scroll');
        await new Promise((r) => setTimeout(r, 25));
        assert.equal(ctrl.isActive(), true, 'Slow cumulative -30px upward scroll must reset negCompStreak before 4th shift');
        assert.equal(ctrl.getStats().autoDisabledReason, null);

        // Two more negative shifts -> streak = 3 (still active)
        for (const top of [1700, 2020]) {
            shiftBudget = 0;
            fx.listEl.scrollTop = top;
            fx.listEl.dispatchEvent('scroll');
            await new Promise((r) => setTimeout(r, 25));
            assert.equal(ctrl.isActive(), true, `Expected active before 4th shift after reset (top=${top})`);
        }
        // Fourth negative shift after reset -> NOW trips bounce_breaker
        shiftBudget = 0;
        fx.listEl.scrollTop = 2340;
        fx.listEl.dispatchEvent('scroll');
        await new Promise((r) => setTimeout(r, 25));
        assert.equal(ctrl.isActive(), false, '4th negative shift after reset must trip bounce_breaker');
        assert.equal(ctrl.getStats().autoDisabledReason, 'bounce_breaker');

        ctrl.teardown();
    } finally {
        fx.restore();
    }
});

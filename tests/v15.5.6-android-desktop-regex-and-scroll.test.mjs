// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderRegexWindows, syncRegexWindowRange, bindRegexDrawerObservers } from '../templates/st-v12-regex-virtualizer.js';
import { CORE_PATCH_UNITS } from '../modules/patch-units.mjs';
import { CORE_HOOK_PREDICATES } from '../modules/core-patch-specs.mjs';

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

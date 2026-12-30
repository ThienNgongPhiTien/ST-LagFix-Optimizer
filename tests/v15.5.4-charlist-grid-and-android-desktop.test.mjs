// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as charVirt from '../templates/st-v9-charlist-virtual.js';
import * as iosThin from '../extensions/ST-SpeedBoost/ios-thin-client.js';
import { installRootScrollLockGuard } from '../extensions/ST-SpeedBoost/runtime-guards.js';
import { detectAutoMobileSlimClient } from '../templates/st-v8-ext-loader.js';
import { detectMobileLanClient } from '../templates/st-v9-iframe-scheduler.js';

const { computeSpacerCss, createCharListVirtualController } = charVirt;

/** @param {string} prop */
function camelToCss(prop) {
    return prop.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
}

function createMockStyle() {
    /** @type {Map<string, { value: string, priority: string }>} */
    const props = new Map();
    const target = {
        /** @param {string} name @param {string} value @param {string} [priority] */
        setProperty(name, value, priority = '') {
            const cssName = String(name).toLowerCase();
            props.set(cssName, { value: String(value), priority: String(priority || '') });
        },
        /** @param {string} name */
        removeProperty(name) {
            const cssName = String(name).toLowerCase();
            const prev = props.get(cssName)?.value || '';
            props.delete(cssName);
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
        _props: props,
    };
    return new Proxy(target, {
        get(t, key) {
            if (typeof key === 'string' && !(key in t)) {
                return props.get(camelToCss(key))?.value || '';
            }
            return t[key];
        },
        set(t, key, value) {
            if (typeof key === 'string' && !(key in t)) {
                props.set(camelToCss(key), { value: String(value ?? ''), priority: '' });
                return true;
            }
            t[key] = value;
            return true;
        },
    });
}

/** @param {string[]} [init] */
function createMockClassList(init = []) {
    const set = new Set(init);
    return {
        add: (...cls) => cls.forEach((c) => set.add(c)),
        remove: (...cls) => cls.forEach((c) => set.delete(c)),
        contains: (c) => set.has(c),
        toggle: (c, force) => {
            if (force === undefined) {
                if (set.has(c)) {
                    set.delete(c);
                    return false;
                }
                set.add(c);
                return true;
            }
            if (force) {
                set.add(c);
                return true;
            }
            set.delete(c);
            return false;
        },
    };
}

function createMockFragment() {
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

/** @param {any} v */
function parsePx(v) {
    const n = Number.parseFloat(String(v || '0'));
    return Number.isFinite(n) ? n : 0;
}

/** @param {any} parent */
function syncSiblings(parent) {
    const list = parent.childNodes;
    for (let i = 0; i < list.length; i++) {
        list[i].parentNode = parent;
        list[i].nextSibling = i + 1 < list.length ? list[i + 1] : null;
    }
    parent.children = list;
}

/**
 * Builds a realistic mock DOM list container with full insertBefore / removeChild / nextSibling
 * semantics and configurable list or CSS Grid geometry.
 * @param {{
 *   display?: string,
 *   cols?: number,
 *   clientWidth?: number,
 *   clientHeight?: number,
 *   cardWidth?: number,
 *   cardHeight?: number,
 *   rowGap?: number,
 *   columnGap?: number,
 *   paddingLeft?: number,
 *   paddingRight?: number,
 *   panelClosedInitially?: boolean,
 *   brokenSpacerMode?: null | 'narrow' | 'beside',
 *   anchorTopShiftHook?: ((el: any, computedTop: number) => number) | null,
 * }} [opts]
 */
function createVirtualDomFixture({
    display = 'flex',
    cols = 1,
    clientWidth = 360,
    clientHeight = 500,
    cardWidth = 340,
    cardHeight = 80,
    rowGap = 0,
    columnGap = 0,
    paddingLeft = 0,
    paddingRight = 0,
    panelClosedInitially = false,
    brokenSpacerMode = null,
    anchorTopShiftHook = null,
} = {}) {
    const counters = {
        replaceChildren: 0,
        insertBefore: 0,
        removeChild: 0,
        /** @type {Set<any>} */
        removedNodes: new Set(),
    };

    /** @type {Array<{ target: any, opts: any, trigger: () => void, disconnect: () => void }>} */
    const moInstances = [];
    class MockMutationObserver {
        /** @param {(records: any[]) => void} cb */
        constructor(cb) {
            this.cb = cb;
            this.target = null;
            this.opts = null;
            this.disconnected = false;
            moInstances.push(this);
        }
        /** @param {any} target @param {any} opts */
        observe(target, opts) {
            this.target = target;
            this.opts = opts;
        }
        disconnect() {
            this.disconnected = true;
        }
        trigger() {
            if (!this.disconnected) this.cb([]);
        }
    }

    class MockResizeObserver {
        constructor(cb) {
            this.cb = cb;
        }
        observe() {}
        disconnect() {}
    }

    const panelEl = {
        nodeType: 1,
        isConnected: true,
        id: 'right-nav-panel',
        style: createMockStyle(),
        classList: createMockClassList(panelClosedInitially ? ['closedDrawer'] : []),
        scrollTop: 0,
        clientHeight,
        clientWidth,
        _listeners: new Map(),
        getBoundingClientRect: () => ({ top: 0, bottom: clientHeight, left: 0, right: clientWidth, height: clientHeight, width: clientWidth }),
        addEventListener(ev, fn) {
            if (!this._listeners.has(ev)) this._listeners.set(ev, new Set());
            this._listeners.get(ev).add(fn);
        },
        removeEventListener(ev, fn) {
            this._listeners.get(ev)?.delete(fn);
        },
        dispatchEvent(ev) {
            for (const fn of this._listeners.get(ev) || []) fn();
        },
    };

    /** @type {any} */
    const listEl = {
        nodeType: 1,
        isConnected: true,
        id: 'rm_print_characters_block',
        parentElement: panelEl,
        style: createMockStyle(),
        classList: createMockClassList([]),
        /** @type {any[]} */
        childNodes: [],
        /** @type {any[]} */
        children: [],
        scrollTop: 0,
        clientHeight,
        clientWidth,
        _listeners: new Map(),
        getBoundingClientRect() {
            return { top: 0, bottom: this.clientHeight, left: 0, right: this.clientWidth, height: this.clientHeight, width: this.clientWidth };
        },
        /** @param {any} n */
        appendChild(n) {
            if (!n) return n;
            if (n.nodeType === 11 && Array.isArray(n.childNodes)) {
                for (const c of n.childNodes) {
                    if (c.parentNode && c.parentNode !== this && typeof c.parentNode.removeChild === 'function') {
                        c.parentNode.removeChild(c);
                    }
                    const existingIdx = this.childNodes.indexOf(c);
                    if (existingIdx >= 0) this.childNodes.splice(existingIdx, 1);
                    this.childNodes.push(c);
                }
                n.childNodes.length = 0;
            } else {
                const existingIdx = this.childNodes.indexOf(n);
                if (existingIdx >= 0) this.childNodes.splice(existingIdx, 1);
                this.childNodes.push(n);
            }
            syncSiblings(this);
            return n;
        },
        /** @param {any} n @param {any} ref */
        insertBefore(n, ref) {
            counters.insertBefore++;
            if (!n) return n;
            const toInsert = n.nodeType === 11 && Array.isArray(n.childNodes) ? [...n.childNodes] : [n];
            if (n.nodeType === 11 && Array.isArray(n.childNodes)) n.childNodes.length = 0;
            for (const item of toInsert) {
                const existingIdx = this.childNodes.indexOf(item);
                if (existingIdx >= 0) this.childNodes.splice(existingIdx, 1);
            }
            const refIdx = ref ? this.childNodes.indexOf(ref) : -1;
            if (refIdx >= 0) {
                this.childNodes.splice(refIdx, 0, ...toInsert);
            } else {
                this.childNodes.push(...toInsert);
            }
            syncSiblings(this);
            return n;
        },
        /** @param {any} n */
        removeChild(n) {
            counters.removeChild++;
            const idx = this.childNodes.indexOf(n);
            if (idx >= 0) {
                this.childNodes.splice(idx, 1);
                n.parentNode = null;
                n.nextSibling = null;
                counters.removedNodes.add(n);
                syncSiblings(this);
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
        addEventListener(ev, fn) {
            if (!this._listeners.has(ev)) this._listeners.set(ev, new Set());
            this._listeners.get(ev).add(fn);
        },
        removeEventListener(ev, fn) {
            this._listeners.get(ev)?.delete(fn);
        },
        dispatchEvent(ev) {
            for (const fn of this._listeners.get(ev) || []) fn();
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

    const computeChildRect = (target) => {
        const isGrid = display === 'grid' || display === 'inline-grid';
        const effectiveCols = Math.max(1, cols);
        const contentW = Math.max(0, clientWidth - paddingLeft - paddingRight);
        let y = 0;
        let hasPrevRow = false;
        let colIdx = 0;
        let curRowMaxH = 0;

        for (const c of listEl.childNodes) {
            if (c.nodeType !== 1) continue;
            const isSpacer = c.className === 'st-v9-char-spacer-top' || c.className === 'st-v9-char-spacer-bot';
            if (c.style.display === 'none') {
                if (c === target) {
                    return { top: 0, bottom: 0, left: 0, right: 0, height: 0, width: 0 };
                }
                continue;
            }

            if (isSpacer) {
                const spH = parsePx(c.style.height);
                const fullSpan = isGrid
                    ? c.style.getPropertyValue('grid-column') === '1 / -1'
                    : true;
                if (brokenSpacerMode === 'narrow' && c.className === 'st-v9-char-spacer-top') {
                    if (c === target) {
                        const top = y - listEl.scrollTop;
                        return { top, bottom: top + spH, left: paddingLeft, right: paddingLeft + 120, height: spH, width: 120 };
                    }
                    y += spH + rowGap;
                    hasPrevRow = true;
                    continue;
                }
                if (brokenSpacerMode === 'beside' && c.className === 'st-v9-char-spacer-top') {
                    // Simulate aggressive theme putting first cards beside topSpacer starting at y=0
                    if (c === target) {
                        const top = y - listEl.scrollTop;
                        return { top, bottom: top + spH, left: paddingLeft, right: paddingLeft + contentW, height: spH, width: contentW };
                    }
                    // Do NOT advance y for subsequent cards (they sit beside spacer at top=0)
                    continue;
                }
                if (fullSpan || effectiveCols === 1) {
                    if (colIdx > 0) {
                        y += curRowMaxH;
                        hasPrevRow = true;
                        colIdx = 0;
                        curRowMaxH = 0;
                    }
                    if (hasPrevRow) y += rowGap;
                    const top = y - listEl.scrollTop;
                    if (c === target) {
                        return { top, bottom: top + spH, left: paddingLeft, right: paddingLeft + contentW, height: spH, width: contentW };
                    }
                    y += spH;
                    hasPrevRow = true;
                } else {
                    // Unfixed CSS Grid spacer without grid-column: 1 / -1 collapses into column 0!
                    if (hasPrevRow && colIdx === 0) y += rowGap;
                    const left = paddingLeft + colIdx * (cardWidth + columnGap);
                    const top = y - listEl.scrollTop;
                    if (c === target) {
                        return { top, bottom: top + spH, left, right: left + cardWidth, height: spH, width: cardWidth };
                    }
                    curRowMaxH = Math.max(curRowMaxH, spH);
                    colIdx++;
                    if (colIdx >= effectiveCols) {
                        y += curRowMaxH;
                        hasPrevRow = true;
                        colIdx = 0;
                        curRowMaxH = 0;
                    }
                }
                continue;
            }

            if (c._fullRow) {
                if (colIdx > 0) {
                    y += curRowMaxH;
                    hasPrevRow = true;
                    colIdx = 0;
                    curRowMaxH = 0;
                }
                if (hasPrevRow) y += rowGap;
                const h = c._boxH > 0 ? c._boxH : cardHeight;
                const w = c._boxW > 0 ? c._boxW : contentW;
                let top = y - listEl.scrollTop;
                if (anchorTopShiftHook) {
                    top = anchorTopShiftHook(c, top);
                }
                if (c === target) {
                    return { top, bottom: top + h, left: paddingLeft, right: paddingLeft + w, height: h, width: w };
                }
                y += h;
                hasPrevRow = true;
                continue;
            }

            if (colIdx === 0 && hasPrevRow) {
                y += rowGap;
            }
            const h = c._boxH > 0 ? c._boxH : cardHeight;
            const w = c._boxW > 0 ? c._boxW : cardWidth;
            const left = paddingLeft + colIdx * (w + columnGap);
            let top = y - listEl.scrollTop;
            if (anchorTopShiftHook) {
                top = anchorTopShiftHook(c, top);
            }
            if (c === target) {
                return { top, bottom: top + h, left, right: left + w, height: h, width: w };
            }
            curRowMaxH = Math.max(curRowMaxH, h);
            colIdx++;
            if (colIdx >= effectiveCols) {
                y += curRowMaxH;
                hasPrevRow = true;
                colIdx = 0;
                curRowMaxH = 0;
            }
        }
        return { top: 0, bottom: 0, left: 0, right: 0, height: 0, width: 0 };
    };

    /**
     * @param {string[]} [cls]
     * @param {Record<string, string>} [attrs]
     * @param {number} [boxH]
     * @param {number} [boxW]
     */
    const makeEl = (cls = [], attrs = {}, boxH = 0, boxW = 0) => {
        const el = {
            nodeType: 1,
            isConnected: true,
            parentNode: null,
            nextSibling: null,
            style: createMockStyle(),
            className: cls.join(' '),
            classList: createMockClassList(cls),
            attrs: { ...attrs },
            _boxH: boxH,
            _boxW: boxW,
            getAttribute: (k) => (k in el.attrs ? el.attrs[k] : null),
            getBoundingClientRect: () => computeChildRect(el),
        };
        return el;
    };

    const doc = {
        body: { classList: createMockClassList([]) },
        createElement: () => makeEl(),
        createDocumentFragment: () => createMockFragment(),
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
                display,
                flexDirection: display === 'flex' && cols > 1 ? 'row' : 'column',
                rowGap: rowGap > 0 ? `${rowGap}px` : '0px',
                columnGap: columnGap > 0 ? `${columnGap}px` : '0px',
                paddingLeft: paddingLeft > 0 ? `${paddingLeft}px` : '0px',
                paddingRight: paddingRight > 0 ? `${paddingRight}px` : '0px',
                overflowY: 'auto',
            };
        }
        return {
            display: 'block',
            flexDirection: 'column',
            rowGap: '0px',
            columnGap: 'normal',
            paddingLeft: '0px',
            paddingRight: '0px',
            overflowY: 'visible',
        };
    });
    globalThis.MutationObserver = /** @type {any} */ (MockMutationObserver);
    globalThis.ResizeObserver = /** @type {any} */ (MockResizeObserver);
    globalThis.requestAnimationFrame = /** @type {any} */ ((fn) => setTimeout(fn, 0));

    const restore = () => {
        globalThis.document = origDoc;
        globalThis.getComputedStyle = origGetCS;
        globalThis.MutationObserver = origMO;
        globalThis.ResizeObserver = origRO;
        globalThis.requestAnimationFrame = origRAF;
    };

    return { listEl, panelEl, doc, makeEl, counters, moInstances, restore };
}

// ---------------------------------------------------------------------------
// Wave 1 Test 1: computeSpacerCss & applySpacerStyle !important locks
// ---------------------------------------------------------------------------
test('W1-1 [v15.5.4 Spacer CSS & !important locks]: computeSpacerCss includes gridColumn 1/-1 & applySpacerStyle sets !important', () => {
    const colCss = computeSpacerCss(240, false);
    assert.equal(colCss.display, 'block');
    assert.equal(colCss.flex, '0 0 auto');
    assert.equal(colCss.height, '240px');
    assert.equal(colCss.minHeight, '240px');
    assert.equal(colCss.width, '100%');
    assert.equal(colCss.pointerEvents, 'none');
    assert.equal(colCss.gridColumn, '1 / -1');
    assert.equal(colCss.maxWidth, 'none');

    const rowCss = computeSpacerCss(240, true);
    assert.equal(rowCss.display, 'block');
    assert.equal(rowCss.flex, '0 0 100%');
    assert.equal(rowCss.height, '240px');
    assert.equal(rowCss.minHeight, '');
    assert.equal(rowCss.gridColumn, '1 / -1');
    assert.equal(rowCss.maxWidth, 'none');

    const zeroCss = computeSpacerCss(0, true);
    assert.equal(zeroCss.display, 'none');
    assert.equal(zeroCss.height, '0px');
    assert.equal(zeroCss.gridColumn, '1 / -1');

    assert.equal(typeof charVirt.applySpacerStyle, 'function', 'applySpacerStyle must be exported');

    /** @type {Array<{ prop: string, val: string, priority: string }>} */
    const recorded = [];
    const mockStyle = {
        setProperty(prop, val, priority = '') {
            recorded.push({ prop, val, priority });
        },
    };
    charVirt.applySpacerStyle(/** @type {any} */ ({ style: mockStyle }), 300, true, 10);

    const byProp = new Map(recorded.map((r) => [r.prop, r]));
    for (const key of ['grid-column', 'flex', 'width', 'min-width', 'max-width', 'height', 'display', 'pointer-events', 'overflow-anchor']) {
        assert.ok(byProp.has(key), `applySpacerStyle must set ${key}`);
        assert.equal(byProp.get(key)?.priority, 'important', `${key} must be set with !important`);
    }
    assert.equal(byProp.get('grid-column')?.val, '1 / -1');
    assert.equal(byProp.get('flex')?.val, '0 0 100%');
    assert.equal(byProp.get('width')?.val, '100%');
    assert.equal(byProp.get('max-width')?.val, 'none');
    assert.equal(byProp.get('height')?.val, '290px');
    assert.equal(byProp.get('min-height')?.val, '0px');
});

// ---------------------------------------------------------------------------
// Wave 1 Test 2: CSS Grid 3-column DOM detection, .bogus_folder_select & zero bounce-back
// ---------------------------------------------------------------------------
test('W1-2 [v15.5.4 CSS Grid & .bogus_folder_select]: detects cols=3 from DOM row geometry and scrolls to bottom with 0 upward bounce-backs', async () => {
    // Container width 400 with 3 cols of 90px cards + 40px gap: naive (400+5)/(90+5) = 4, DOM measurement must detect 3!
    const fx = createVirtualDomFixture({
        display: 'grid',
        cols: 3,
        clientWidth: 400,
        clientHeight: 500,
        cardWidth: 90,
        cardHeight: 110,
        rowGap: 10,
        columnGap: 40,
    });
    try {
        const items = Array.from({ length: 90 }, (_, i) => ({
            id: i,
            type: i === 0 ? 'folder' : 'character',
            item: { avatar: `g_${i}.png`, name: `Card ${i}` },
        }));
        const ctrl = createCharListVirtualController({ threshold: 24 });
        const initStats = ctrl.mount(
            fx.listEl,
            items,
            (it) => fx.makeEl(
                [it.type === 'folder' ? 'bogus_folder_select' : 'character_select'],
                { 'data-chid': String(it.id) },
                110,
                90,
            ),
            { displayCount: items.length },
        );

        assert.equal(initStats.active, true);
        assert.equal(initStats.cols, 3, 'Must detect cols === 3 from mounted CSS Grid DOM geometry');
        assert.equal(fx.listEl.style.overflowAnchor, 'none', 'Active mount must lock listEl overflowAnchor = none');

        const topSpacerEl = fx.listEl.childNodes.find((c) => c.className === 'st-v9-char-spacer-top');
        assert.ok(topSpacerEl);
        assert.equal(topSpacerEl.style.getPropertyValue('grid-column'), '1 / -1');
        assert.equal(topSpacerEl.style.getPropertyPriority('grid-column'), 'important');

        // Total height: 30 rows * 110 + 29 * 10 = 3590px; scroll down incrementally to bottom
        const maxScroll = 30 * 120 - 500;
        let bounceBacks = 0;
        let prevScrollTop = 0;
        for (let target = 160; target <= maxScroll; target += 160) {
            fx.listEl.scrollTop = target;
            fx.listEl.dispatchEvent('scroll');
            await new Promise((r) => setTimeout(r, 20));
            if (fx.listEl.scrollTop < prevScrollTop - 2) {
                bounceBacks++;
            }
            prevScrollTop = fx.listEl.scrollTop;
        }

        assert.equal(bounceBacks, 0, 'CSS Grid scroll to bottom must have 0 upward bounce-backs');
        assert.equal(ctrl.isActive(), true);
        assert.ok(fx.listEl.querySelector('[data-chid="89"]'), 'Final item #89 must be mounted at bottom');

        ctrl.teardown();
        assert.notEqual(fx.listEl.style.overflowAnchor, 'none', 'teardown must restore listEl overflowAnchor');
    } finally {
        fx.restore();
    }
});

// ---------------------------------------------------------------------------
// Wave 1 Test 3: Incremental DOM node reuse (never detach surviving cards)
// ---------------------------------------------------------------------------
test('W1-3 [v15.5.4 Incremental DOM Reuse]: scrolling across overlapping windows preserves === identity and keeps replaceChildren at 1', async () => {
    // 100 items, height=80, viewportHeight=1300 -> at scrollTop=0: lastVisRow=16, overscan=4 -> slice 0..20
    const fx = createVirtualDomFixture({
        display: 'flex',
        cols: 1,
        clientWidth: 360,
        clientHeight: 1300,
        cardWidth: 340,
        cardHeight: 80,
        rowGap: 0,
    });
    try {
        const items = Array.from({ length: 100 }, (_, i) => ({ id: i, type: 'character', item: { name: `C${i}` } }));
        /** @type {Map<number, number>} */
        const renderCountByIdx = new Map();
        const ctrl = createCharListVirtualController({ threshold: 24 });

        ctrl.mount(
            fx.listEl,
            items,
            (it, idx) => {
                renderCountByIdx.set(idx, (renderCountByIdx.get(idx) || 0) + 1);
                return fx.makeEl(['character_select'], { 'data-chid': String(it.id) }, 80, 340);
            },
            { displayCount: items.length },
        );

        const st0 = ctrl.getStats();
        assert.equal(st0.winStart, 0);
        assert.equal(st0.winEnd, 20);
        assert.equal(fx.counters.replaceChildren, 1, 'Initial mount should call replaceChildren once');

        /** @type {Map<number, any>} */
        const initialNodes = new Map();
        for (let i = 4; i <= 20; i++) {
            const el = fx.listEl.querySelector(`[data-chid="${i}"]`);
            assert.ok(el, `Expected card #${i} mounted initially`);
            initialNodes.set(i, el);
        }

        // Scroll downward so window shifts from 0..20 to 4..28 (surviving 4..20)
        fx.listEl.scrollTop = 640;
        fx.listEl.dispatchEvent('scroll');
        await new Promise((r) => setTimeout(r, 25));

        const st1 = ctrl.getStats();
        assert.equal(st1.winStart, 4);
        assert.ok(st1.winEnd >= 24, `Expected winEnd >= 24, got ${st1.winEnd}`);
        assert.equal(fx.counters.replaceChildren, 1, 'Scrolling overlapping slice must NOT call replaceChildren again');

        for (let i = 4; i <= 20; i++) {
            const currentEl = fx.listEl.querySelector(`[data-chid="${i}"]`);
            assert.equal(currentEl, initialNodes.get(i), `Surviving card #${i} must keep exact === DOM identity`);
            assert.equal(renderCountByIdx.get(i), 1, `renderFn must NOT be re-called for surviving card #${i}`);
            assert.equal(fx.counters.removedNodes.has(currentEl), false, `Surviving card #${i} must NEVER be detached`);
        }

        // Scroll upward slightly to test prepending right after topSpacer (4..28 -> 2..26)
        fx.listEl.scrollTop = 480;
        fx.listEl.dispatchEvent('scroll');
        await new Promise((r) => setTimeout(r, 25));

        const st2 = ctrl.getStats();
        assert.equal(st2.winStart, 2);
        assert.equal(fx.counters.replaceChildren, 1, 'Upward overlapping scroll must also avoid replaceChildren');
        const orderedChids = fx.listEl.childNodes
            .filter((n) => n.classList?.contains('character_select'))
            .map((n) => Number(n.attrs['data-chid']));
        const expectedOrder = Array.from({ length: st2.winEnd - st2.winStart + 1 }, (_, k) => st2.winStart + k);
        assert.deepEqual(orderedChids, expectedOrder, 'DOM child order must stay strictly ascending after prepend');
        for (let i = 4; i <= 20; i++) {
            assert.equal(fx.listEl.querySelector(`[data-chid="${i}"]`), initialNodes.get(i));
            assert.equal(renderCountByIdx.get(i), 1);
        }

        ctrl.teardown();
    } finally {
        fx.restore();
    }
});

// ---------------------------------------------------------------------------
// Wave 1 Test 4: Broken-spacer self-healing fallback (narrow width & wrapped-beside)
// ---------------------------------------------------------------------------
test('W1-4 [v15.5.4 Broken Spacer Self-Heal]: narrow spacer or card-beside-spacer auto-materializes and preserves scrollTop', async () => {
    for (const mode of /** @type {const} */ (['narrow', 'beside'])) {
        const fx = createVirtualDomFixture({
            display: 'grid',
            cols: 3,
            clientWidth: 400,
            clientHeight: 500,
            cardWidth: 120,
            cardHeight: 100,
            rowGap: 0,
            columnGap: 10,
            brokenSpacerMode: mode,
        });
        try {
            const items = Array.from({ length: 60 }, (_, i) => ({ id: i, type: 'character', item: { name: `B${i}` } }));
            const ctrl = createCharListVirtualController({ threshold: 24 });
            ctrl.mount(
                fx.listEl,
                items,
                (it) => fx.makeEl(['character_select'], { 'data-chid': String(it.id) }, 100, 120),
                { displayCount: items.length },
            );
            assert.equal(ctrl.isActive(), true);

            const targetScroll = 820;
            fx.listEl.scrollTop = targetScroll;
            fx.listEl.dispatchEvent('scroll');
            await new Promise((r) => setTimeout(r, 25));

            assert.equal(ctrl.isActive(), false, `Broken spacer (${mode}) must auto-materialize and deactivate`);
            assert.equal(ctrl.getStats().autoDisabledReason, 'broken_spacer');
            const renderedCards = fx.listEl.childNodes.filter((n) => n.classList?.contains('character_select'));
            assert.equal(renderedCards.length, items.length, `Broken spacer (${mode}) must render all ${items.length} items`);
            assert.equal(fx.listEl.scrollTop, targetScroll, `Broken spacer (${mode}) must preserve scrollTop without bouncing upward`);
        } finally {
            fx.restore();
        }
    }
});

// ---------------------------------------------------------------------------
// Wave 1 Test 5: Upward bounce-back circuit breaker trips on 4 consecutive negative shifts
// ---------------------------------------------------------------------------
test('W1-5 [v15.5.4 Bounce-Back Circuit Breaker]: 4 consecutive negative anchor shifts during downward scroll materialize all and preserve scrollTop', async () => {
    let shiftBudget = 0;
    let callsForRender = 0;
    const fx = createVirtualDomFixture({
        display: 'flex',
        cols: 1,
        clientWidth: 360,
        clientHeight: 400,
        cardWidth: 340,
        cardHeight: 80,
        rowGap: 0,
        anchorTopShiftHook: (el, computedTop) => {
            // Shift only visible viewport cards after commitSlice so topSpacer/firstCard stay intact
            // and this test exercises the bounce-back breaker independently of broken-spacer heal.
            if (shiftBudget > 0 && computedTop >= -20 && el.classList?.contains('character_select')) {
                return computedTop - shiftBudget;
            }
            return computedTop;
        },
    });
    try {
        const items = Array.from({ length: 120 }, (_, i) => ({ id: i, type: 'character', item: { name: `R${i}` } }));
        const ctrl = createCharListVirtualController({ threshold: 24 });
        ctrl.mount(
            fx.listEl,
            items,
            (it) => {
                callsForRender++;
                // Trigger negative anchor shift as soon as commitSlice renders entering items
                if (callsForRender > 28) shiftBudget = 80;
                return fx.makeEl(['character_select'], { 'data-chid': String(it.id) }, 80, 340);
            },
            { displayCount: items.length },
        );
        assert.equal(ctrl.isActive(), true);

        // Perform 4 consecutive downward scrolls across slice boundaries where each commit produces delta = -80
        const steps = [420, 740, 1060, 1380];
        for (let i = 0; i < steps.length; i++) {
            shiftBudget = 0;
            fx.listEl.scrollTop = steps[i];
            fx.listEl.dispatchEvent('scroll');
            await new Promise((r) => setTimeout(r, 25));
            if (i < 3) {
                assert.equal(ctrl.isActive(), true, `Breaker should not trip before 4th consecutive negative shift (step ${i + 1})`);
            }
        }

        assert.equal(ctrl.isActive(), false, 'Breaker must trip on 4th consecutive negative anchor shift');
        assert.equal(ctrl.getStats().autoDisabledReason, 'bounce_breaker');
        assert.equal(fx.listEl.scrollTop, 1380, 'Breaker must preserve scrollTop instead of subtracting delta');
        const allCards = fx.listEl.childNodes.filter((n) => n.classList?.contains('character_select'));
        assert.equal(allCards.length, items.length, 'Breaker must materialize all items');
    } finally {
        fx.restore();
    }
});

// ---------------------------------------------------------------------------
// Wave 1 Test 6: __ST_V9_COMPAT_MODE__ disables virtualization cleanly
// ---------------------------------------------------------------------------
test('W1-6 [v15.5.4 Compat Mode Guard]: __ST_V9_COMPAT_MODE__ === true bypasses virtualization in mount()', () => {
    const fx = createVirtualDomFixture();
    const prevCompat = globalThis.__ST_V9_COMPAT_MODE__;
    try {
        globalThis.__ST_V9_COMPAT_MODE__ = true;
        const items = Array.from({ length: 60 }, (_, i) => ({ id: i, type: 'character', item: { name: `M${i}` } }));
        const ctrl = createCharListVirtualController({ threshold: 24 });
        const res = ctrl.mount(
            fx.listEl,
            items,
            (it) => fx.makeEl(['character_select'], { 'data-chid': String(it.id) }, 80, 340),
            { displayCount: items.length },
        );
        assert.equal(res.active, false);
        assert.equal(res.mounted, 60);
        assert.equal(res.total, 60);
        assert.equal(ctrl.isActive(), false);
        assert.equal(fx.listEl.childNodes.length, 60);
        assert.equal(fx.listEl.style.overflowAnchor, '', 'Inactive mount must not override listEl overflowAnchor');
    } finally {
        if (prevCompat === undefined) delete globalThis.__ST_V9_COMPAT_MODE__;
        else globalThis.__ST_V9_COMPAT_MODE__ = prevCompat;
        fx.restore();
    }
});

// ---------------------------------------------------------------------------
// Wave 1 Test 7: panelObserver ignores unrelated class/style mutations when open
// ---------------------------------------------------------------------------
test('W1-7 [v15.5.4 panelObserver]: ignores st-is-scrolling/style changes while open, re-renders only on closedDrawer -> open', async () => {
    const fx = createVirtualDomFixture({ panelClosedInitially: false });
    try {
        const items = Array.from({ length: 60 }, (_, i) => ({ id: i, type: 'character', item: { name: `P${i}` } }));
        let renderCalls = 0;
        const ctrl = createCharListVirtualController({ threshold: 24 });
        ctrl.mount(
            fx.listEl,
            items,
            (it) => {
                renderCalls++;
                return fx.makeEl(['character_select'], { 'data-chid': String(it.id) }, 80, 340);
            },
            { displayCount: items.length },
        );

        const panelMo = fx.moInstances.find((m) => m.target === fx.panelEl);
        assert.ok(panelMo, 'Must attach MutationObserver to #right-nav-panel');

        const rendersAfterMount = renderCalls;

        // Unrelated class & style toggles while panel is already open must NOT re-render
        fx.panelEl.classList.add('st-is-scrolling');
        panelMo.trigger();
        fx.panelEl.classList.remove('st-is-scrolling');
        panelMo.trigger();
        fx.panelEl.style.opacity = '0.99';
        panelMo.trigger();
        await new Promise((r) => setTimeout(r, 45));

        assert.equal(renderCalls, rendersAfterMount, 'Unrelated class/style changes while open must NOT trigger re-render');

        // Closing drawer must NOT trigger re-render
        fx.panelEl.classList.add('closedDrawer');
        panelMo.trigger();
        await new Promise((r) => setTimeout(r, 45));
        assert.equal(renderCalls, rendersAfterMount, 'Closing drawer must NOT trigger re-render');

        // Transitioning closedDrawer -> open MUST trigger re-render
        fx.panelEl.classList.remove('closedDrawer');
        panelMo.trigger();
        await new Promise((r) => setTimeout(r, 45));
        assert.ok(renderCalls > rendersAfterMount, 'closedDrawer -> open transition must trigger re-render');

        ctrl.teardown();
    } finally {
        fx.restore();
    }
});

// ---------------------------------------------------------------------------
// Wave 1 Test 8: Padding-aware spacer width check & multi-row column measurement
// ---------------------------------------------------------------------------
test('W1-8 [v15.5.4 Polish]: padded container avoids false broken_spacer & leading full-width row with 0px gap still detects 3 cols', async () => {
    // 1. Padded narrow container (clientWidth=280, paddingLeft/Right=24 -> innerW=232, spRect.width=232):
    //    232 < 280 * 0.85 (238) would falsely trip without padding subtraction; with innerW=232 it stays active.
    const fxPad = createVirtualDomFixture({
        display: 'flex',
        cols: 1,
        clientWidth: 280,
        clientHeight: 400,
        cardWidth: 232,
        cardHeight: 80,
        rowGap: 0,
        paddingLeft: 24,
        paddingRight: 24,
    });
    try {
        const items = Array.from({ length: 60 }, (_, i) => ({ id: i, type: 'character', item: { name: `Pad${i}` } }));
        const ctrl = createCharListVirtualController({ threshold: 24 });
        ctrl.mount(
            fxPad.listEl,
            items,
            (it) => fxPad.makeEl(['character_select'], { 'data-chid': String(it.id) }, 80, 232),
            { displayCount: items.length },
        );
        assert.equal(ctrl.isActive(), true);

        fxPad.listEl.scrollTop = 900;
        fxPad.listEl.dispatchEvent('scroll');
        await new Promise((r) => setTimeout(r, 25));

        assert.equal(ctrl.isActive(), true, 'Padded container with full inner-width spacer must NOT falsely trip broken_spacer');
        assert.equal(ctrl.getStats().autoDisabledReason, null);
        ctrl.teardown();
    } finally {
        fxPad.restore();
    }

    // 2. Leading full-width folder header followed by 3-column cards with columnGap: 0px
    const fxLead = createVirtualDomFixture({
        display: 'grid',
        cols: 3,
        clientWidth: 360,
        clientHeight: 500,
        cardWidth: 120,
        cardHeight: 100,
        rowGap: 0,
        columnGap: 0,
    });
    try {
        const items = Array.from({ length: 60 }, (_, i) => ({
            id: i,
            type: i === 0 ? 'folder' : 'character',
            item: { name: `Lead${i}` },
        }));
        const ctrl = createCharListVirtualController({ threshold: 24 });
        const stats = ctrl.mount(
            fxLead.listEl,
            items,
            (it) => {
                if (it.type === 'folder') {
                    const hdr = fxLead.makeEl(['bogus_folder_select'], { 'data-chid': String(it.id) }, 60, 360);
                    hdr._fullRow = true;
                    return hdr;
                }
                // Return [TextNode, Element] array-like to also verify extractRenderedNodes prefers nodeType === 1
                const textNode = { nodeType: 3, parentNode: null, nextSibling: null };
                const cardEl = fxLead.makeEl(['character_select'], { 'data-chid': String(it.id) }, 100, 120);
                return [textNode, cardEl];
            },
            { displayCount: items.length },
        );
        assert.equal(stats.active, true);
        assert.equal(stats.cols, 3, 'Must detect cols === 3 across rows even after a full-width leading row with columnGap: 0px');
        ctrl.teardown();
    } finally {
        fxLead.restore();
    }
});

// ---------------------------------------------------------------------------
// Wave 2: Android Chrome "Desktop Site" detection across client profiles & guards
// ---------------------------------------------------------------------------

const UA_ANDROID_DESKTOP_SITE = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const UA_WINDOWS_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const UA_MACOS_DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

/**
 * @param {{
 *   userAgent?: string,
 *   platform?: string,
 *   maxTouchPoints?: number,
 *   deviceMemory?: number,
 *   userAgentData?: any,
 *   screen?: { width: number, height: number } | undefined,
 *   dpr?: number,
 *   hostname?: string,
 *   coarseNoHover?: boolean,
 *   fineHover?: boolean,
 *   innerHeight?: number,
 *   vvHeight?: number,
 *   activeElement?: any,
 * }} [opts]
 */
function createAndroidDesktopTestEnv(opts = {}) {
    const {
        userAgent = UA_ANDROID_DESKTOP_SITE,
        platform = 'Linux x86_64',
        maxTouchPoints = 5,
        deviceMemory = undefined,
        userAgentData = undefined,
        dpr = 3.298,
        hostname = '192.168.1.50',
        coarseNoHover = false,
        fineHover = false,
        innerHeight = 800,
        vvHeight = 800,
        activeElement = null,
    } = opts;
    const screen = 'screen' in opts ? opts.screen : { width: 360, height: 800 };
    /** @type {Map<string, Set<Function>>} */
    const winListeners = new Map();
    const docElClassList = createMockClassList([]);
    const bodyClassList = createMockClassList([]);
    const docEl = { classList: docElClassList, scrollTop: 0 };
    const body = { classList: bodyClassList, scrollTop: 0 };
    const doc = {
        documentElement: docEl,
        body,
        activeElement,
        addEventListener() {},
        removeEventListener() {},
    };
    const nav = {
        userAgent,
        platform,
        maxTouchPoints,
        ...(deviceMemory !== undefined ? { deviceMemory } : {}),
        ...(userAgentData !== undefined ? { userAgentData } : {}),
    };
    const win = {
        navigator: nav,
        location: { hostname },
        screen,
        devicePixelRatio: dpr,
        isSecureContext: true,
        innerHeight,
        visualViewport: { height: vvHeight },
        matchMedia(query) {
            if (coarseNoHover) {
                return { matches: query === '(pointer: coarse)' || query === '(hover: none)' };
            }
            if (fineHover) {
                return { matches: query === '(pointer: fine)' || query === '(hover: hover)' };
            }
            return { matches: false };
        },
        addEventListener(type, fn) {
            if (!winListeners.has(type)) winListeners.set(type, new Set());
            winListeners.get(type).add(fn);
        },
        removeEventListener(type, fn) {
            winListeners.get(type)?.delete(fn);
        },
        dispatchEvent(type) {
            for (const fn of winListeners.get(type) || []) fn({ type });
        },
    };
    return { win, nav, doc, docEl, body };
}

test('W2-1 [v15.5.4 Android Desktop Mode]: detectClientProfile & resolveIosThinClientTier classify phone Desktop Site accurately', () => {
    assert.equal(typeof iosThin.isAndroidDesktopModeClient, 'function', 'ios-thin-client.js must export isAndroidDesktopModeClient');

    const phoneLan = createAndroidDesktopTestEnv({
        userAgent: UA_ANDROID_DESKTOP_SITE,
        platform: 'Linux x86_64',
        maxTouchPoints: 5,
        deviceMemory: 8,
        screen: { width: 360, height: 800 },
        dpr: 3.298,
        hostname: '192.168.1.50',
    });
    assert.equal(iosThin.isAndroidDesktopModeClient(phoneLan.win), true);
    const profLan = iosThin.detectClientProfile(phoneLan.win);
    assert.equal(profLan.isAndroid, true);
    assert.equal(profLan.isAndroidPhone, true);
    assert.equal(profLan.isAndroidTablet, false);
    assert.equal(profLan.isAndroidDesktopMode, true);
    assert.equal(profLan.isMobileOrTablet, true);
    assert.equal(profLan.isLan, true);
    assert.equal(iosThin.resolveIosThinClientTier('auto', profLan), 'standard');

    const lowRamPhoneLan = createAndroidDesktopTestEnv({
        userAgent: UA_ANDROID_DESKTOP_SITE,
        platform: 'Linux armv8l',
        maxTouchPoints: 5,
        deviceMemory: 3,
        screen: { width: 393, height: 873 },
        dpr: 3,
        hostname: '192.168.1.50',
    });
    const profLowRam = iosThin.detectClientProfile(lowRamPhoneLan.win);
    assert.equal(profLowRam.isAndroid, true);
    assert.equal(profLowRam.isAndroidDesktopMode, true);
    assert.equal(profLowRam.isLowRamMobile, true);
    assert.equal(iosThin.resolveIosThinClientTier('auto', profLowRam), 'ultra');

    const hintMobile = createAndroidDesktopTestEnv({
        userAgent: UA_ANDROID_DESKTOP_SITE,
        platform: 'Linux x86_64',
        maxTouchPoints: 5,
        userAgentData: { mobile: true },
        screen: undefined,
        dpr: 1,
        hostname: '192.168.1.50',
    });
    assert.equal(iosThin.isAndroidDesktopModeClient(hintMobile.win), true);
});

test('W2-2 [v15.5.4 Android Desktop Mode]: detectClientProfile classifies Android tablet Desktop Site with coarse/no-hover', () => {
    const tabletLan = createAndroidDesktopTestEnv({
        userAgent: UA_ANDROID_DESKTOP_SITE,
        platform: 'Linux x86_64',
        maxTouchPoints: 5,
        screen: { width: 800, height: 1280 },
        dpr: 2.5,
        coarseNoHover: true,
        hostname: '192.168.1.50',
    });
    assert.equal(iosThin.isAndroidDesktopModeClient(tabletLan.win), true);
    const prof = iosThin.detectClientProfile(tabletLan.win);
    assert.equal(prof.isAndroid, true);
    assert.equal(prof.isAndroidTablet, true);
    assert.equal(prof.isAndroidPhone, false);
    assert.equal(prof.isAndroidDesktopMode, true);
    assert.equal(prof.isMobileOrTablet, true);
    assert.equal(iosThin.resolveIosThinClientTier('auto', prof), 'standard');
});

test('W2-3 [v15.5.4 Zero False Positives]: Linux desktops/touchscreen laptops, Windows touchscreen, macOS all stay non-mobile', () => {
    const cases = [
        ['Linux desktop', createAndroidDesktopTestEnv({
            userAgent: UA_ANDROID_DESKTOP_SITE,
            platform: 'Linux x86_64',
            maxTouchPoints: 0,
            screen: { width: 1920, height: 1080 },
            dpr: 1,
        })],
        ['Linux desktop no screen (0 touch)', createAndroidDesktopTestEnv({
            userAgent: UA_ANDROID_DESKTOP_SITE,
            platform: 'Linux x86_64',
            maxTouchPoints: 0,
            screen: undefined,
            dpr: 1,
        })],
        ['Linux desktop no screen (5 touch, no matchMedia)', createAndroidDesktopTestEnv({
            userAgent: UA_ANDROID_DESKTOP_SITE,
            platform: 'Linux x86_64',
            maxTouchPoints: 5,
            screen: undefined,
            dpr: 2.5,
        })],
        ['Linux touchscreen laptop 1080p', createAndroidDesktopTestEnv({
            userAgent: UA_ANDROID_DESKTOP_SITE,
            platform: 'Linux x86_64',
            maxTouchPoints: 10,
            screen: { width: 1920, height: 1080 },
            dpr: 1.5,
            fineHover: true,
        })],
        ['Linux HiDPI touchscreen laptop 1440x900 @2.5x', createAndroidDesktopTestEnv({
            userAgent: UA_ANDROID_DESKTOP_SITE,
            platform: 'Linux x86_64',
            maxTouchPoints: 10,
            screen: { width: 1440, height: 900 },
            dpr: 2.5,
            fineHover: true,
        })],
        ['Windows touchscreen laptop', createAndroidDesktopTestEnv({
            userAgent: UA_WINDOWS_DESKTOP,
            platform: 'Win32',
            maxTouchPoints: 10,
            screen: { width: 1366, height: 768 },
            dpr: 1,
        })],
        ['macOS desktop', createAndroidDesktopTestEnv({
            userAgent: UA_MACOS_DESKTOP,
            platform: 'MacIntel',
            maxTouchPoints: 0,
            screen: { width: 1440, height: 900 },
            dpr: 2,
        })],
    ];

    for (const [label, env] of cases) {
        assert.equal(iosThin.isAndroidDesktopModeClient(env.win), false, `${label}: isAndroidDesktopModeClient must be false`);
        const prof = iosThin.detectClientProfile(env.win);
        assert.equal(prof.isAndroid, false, `${label}: isAndroid must be false`);
        assert.equal(prof.isAndroidDesktopMode, false, `${label}: isAndroidDesktopMode must be false`);
        assert.equal(prof.isMobileOrTablet, false, `${label}: isMobileOrTablet must be false`);
        assert.equal(iosThin.resolveIosThinClientTier('auto', prof), 'off', `${label}: tier must be off`);
    }
});

test('W2-4 [v15.5.4 Root Scroll Guard]: installRootScrollLockGuard skips st-root-scroll-clip & keyboard clamp on Android Desktop Mode, preserves real PCs', () => {
    const androidEnv = createAndroidDesktopTestEnv({
        userAgent: UA_ANDROID_DESKTOP_SITE,
        platform: 'Linux x86_64',
        maxTouchPoints: 5,
        screen: { width: 360, height: 800 },
        dpr: 3.298,
        hostname: '192.168.1.50',
        innerHeight: 800,
        vvHeight: 480,
        activeElement: { tagName: 'TEXTAREA', id: 'send_textarea' },
    });
    const androidGuard = installRootScrollLockGuard({}, {
        targetWindow: /** @type {any} */ (androidEnv.win),
        targetDocument: /** @type {any} */ (androidEnv.doc),
    });
    assert.equal(androidEnv.docEl.classList.contains('st-root-scroll-clip'), false, 'Android Desktop Mode must NOT get st-root-scroll-clip');
    androidEnv.docEl.scrollTop = 180;
    androidEnv.body.scrollTop = 95;
    androidEnv.win.dispatchEvent('scroll');
    assert.equal(androidEnv.docEl.scrollTop, 180, 'Android Desktop Mode with open keyboard must NOT clamp docEl.scrollTop');
    assert.equal(androidEnv.body.scrollTop, 95, 'Android Desktop Mode with open keyboard must NOT clamp body.scrollTop');
    androidGuard.destroy();

    const linuxPcEnv = createAndroidDesktopTestEnv({
        userAgent: UA_ANDROID_DESKTOP_SITE,
        platform: 'Linux x86_64',
        maxTouchPoints: 0,
        screen: { width: 1920, height: 1080 },
        dpr: 1,
        hostname: '127.0.0.1',
        activeElement: { tagName: 'TEXTAREA', id: 'send_textarea' },
    });
    const linuxGuard = installRootScrollLockGuard({}, {
        targetWindow: /** @type {any} */ (linuxPcEnv.win),
        targetDocument: /** @type {any} */ (linuxPcEnv.doc),
    });
    assert.equal(linuxPcEnv.docEl.classList.contains('st-root-scroll-clip'), true, 'Real Linux desktop PC must get st-root-scroll-clip');
    linuxPcEnv.docEl.scrollTop = 140;
    linuxPcEnv.body.scrollTop = 60;
    linuxPcEnv.win.dispatchEvent('scroll');
    assert.equal(linuxPcEnv.docEl.scrollTop, 0);
    assert.equal(linuxPcEnv.body.scrollTop, 0);
    linuxGuard.destroy();
});

test('W2-5 [v15.5.4 LAN Loaders]: detectAutoMobileSlimClient & detectMobileLanClient detect Android Desktop Mode on LAN only and reject touchscreen laptops', () => {
    const phoneLan = createAndroidDesktopTestEnv({
        userAgent: UA_ANDROID_DESKTOP_SITE,
        platform: 'Linux x86_64',
        maxTouchPoints: 5,
        deviceMemory: 8,
        screen: { width: 360, height: 800 },
        dpr: 3.298,
        hostname: '192.168.1.50',
    });
    assert.equal(detectAutoMobileSlimClient(phoneLan.win), true, 'detectAutoMobileSlimClient must return true for Android phone Desktop Site on LAN');
    assert.equal(detectMobileLanClient(phoneLan.win), true, 'detectMobileLanClient must return true for Android phone Desktop Site on LAN');

    const tabletLan = createAndroidDesktopTestEnv({
        userAgent: UA_ANDROID_DESKTOP_SITE,
        platform: 'Linux x86_64',
        maxTouchPoints: 5,
        screen: { width: 800, height: 1280 },
        dpr: 2.5,
        coarseNoHover: true,
        hostname: '192.168.1.50',
    });
    assert.equal(detectAutoMobileSlimClient(tabletLan.win), true, 'detectAutoMobileSlimClient must return true for Android tablet Desktop Site on LAN');
    assert.equal(detectMobileLanClient(tabletLan.win), true, 'detectMobileLanClient must return true for Android tablet Desktop Site on LAN');

    const phoneLoopback = createAndroidDesktopTestEnv({
        userAgent: UA_ANDROID_DESKTOP_SITE,
        platform: 'Linux x86_64',
        maxTouchPoints: 5,
        screen: { width: 360, height: 800 },
        dpr: 3.298,
        hostname: '127.0.0.1',
    });
    assert.equal(detectAutoMobileSlimClient(phoneLoopback.win), false, 'detectAutoMobileSlimClient must return false on loopback');
    assert.equal(detectMobileLanClient(phoneLoopback.win), false, 'detectMobileLanClient must return false on loopback');

    const linuxTouchLaptop = createAndroidDesktopTestEnv({
        userAgent: UA_ANDROID_DESKTOP_SITE,
        platform: 'Linux x86_64',
        maxTouchPoints: 10,
        screen: { width: 1440, height: 900 },
        dpr: 2.5,
        fineHover: true,
        hostname: '192.168.1.50',
    });
    assert.equal(detectAutoMobileSlimClient(linuxTouchLaptop.win), false, 'detectAutoMobileSlimClient must reject Linux HiDPI touchscreen laptop');
    assert.equal(detectMobileLanClient(linuxTouchLaptop.win), false, 'detectMobileLanClient must reject Linux HiDPI touchscreen laptop');
});

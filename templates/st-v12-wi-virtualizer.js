// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// ST-LagFix v12.0.0 Sidecar: Reusable World Info Virtualizer Core (real ESM module)

/**
 * @param {{ defaultClosedH?: number, defaultOpenH?: number }} [options]
 */
export function createWiHeightStore({ defaultClosedH = 56, defaultOpenH = 360 } = {}) {
    const heights = new Map();
    return {
        get(uid, isOpen = false) {
            const v = heights.get(uid);
            return typeof v === 'number' && v > 0 ? v : (isOpen ? defaultOpenH : defaultClosedH);
        },
        set(uid, h) {
            if (typeof h === 'number' && Number.isFinite(h) && h > 0) {
                heights.set(uid, Math.round(h));
            }
        },
        delete(uid) {
            heights.delete(uid);
        },
        clear() {
            heights.clear();
        },
        get size() {
            return heights.size;
        },
    };
}

/**
 * @param {{ total?: number, scrollTop?: number, viewportHeight?: number, overscanPx?: number, getItemHeight?: (idx: number) => number, minKeep?: number }} [options]
 * @returns {{ start: number, end: number, topPad: number, bottomPad: number, totalHeight: number }}
 */
export function computeWiVisibleRange({
    total = 0,
    scrollTop = 0,
    viewportHeight = 800,
    overscanPx = 420,
    getItemHeight = () => 56,
    minKeep = 1,
} = {}) {
    const n = Math.max(0, Math.floor(total));
    if (n === 0) return { start: 0, end: 0, topPad: 0, bottomPad: 0, totalHeight: 0 };

    const topBound = Math.max(0, scrollTop - overscanPx);
    const botBound = Math.max(topBound, scrollTop + Math.max(100, viewportHeight) + overscanPx);
    let y = 0;
    let start = -1;
    let end = n;
    let topPad = 0;
    let bottomPad = 0;

    for (let i = 0; i < n; i++) {
        const h = Math.max(16, Number(getItemHeight(i)) || 56);
        const nextY = y + h;
        if (start === -1 && nextY >= topBound) {
            start = i;
            topPad = y;
        }
        if (start !== -1 && y > botBound && end === n) {
            end = Math.max(start + minKeep, i);
        }
        y = nextY;
    }

    if (start === -1) {
        start = Math.max(0, n - minKeep);
        topPad = Math.max(0, y - Math.max(16, Number(getItemHeight(start)) || 56));
    }
    if (end < n) {
        let used = topPad;
        for (let i = start; i < end; i++) used += Math.max(16, Number(getItemHeight(i)) || 56);
        bottomPad = Math.max(0, y - used);
    }
    return { start, end, topPad, bottomPad, totalHeight: y };
}

/**
 * @param {any} ctrl
 * @param {Document | null} [doc]
 * @returns {any}
 */
export function detectWiScrollerCached(ctrl, doc = typeof document !== 'undefined' ? document : null) {
    if (ctrl?._cachedScroller && ctrl._cachedScroller.isConnected && ctrl._cachedScroller.clientHeight > 80) {
        return ctrl._cachedScroller;
    }
    if (!doc) return null;
    const isScrollable = (el) => {
        if (!el || el.clientHeight <= 80 || el.scrollHeight <= el.clientHeight + 20) return false;
        const ov = typeof getComputedStyle === 'function' ? getComputedStyle(el).overflowY : '';
        return ov === 'auto' || ov === 'scroll' || ov === 'overlay';
    };
    const wiEl = doc.getElementById('WorldInfo');
    const popupEl = doc.getElementById('world_popup');
    const listEl = ctrl?.listEl || null;
    const chosen = isScrollable(wiEl)
        ? wiEl
        : (isScrollable(popupEl) ? popupEl : (isScrollable(listEl) ? listEl : (wiEl || popupEl || doc.documentElement)));
    if (ctrl && chosen && chosen !== doc.documentElement && chosen.clientHeight > 80) {
        ctrl._cachedScroller = chosen;
    }
    return chosen;
}

/**
 * @param {any[]} items
 * @param {(item: any, idx: number) => void} applyFn
 * @param {{ batchSize?: number, onDone?: () => void }} [options]
 * @returns {{ cancel: () => void }}
 */
export function runWiBatchedToggle(items, applyFn, { batchSize = 12, onDone } = {}) {
    if (!Array.isArray(items) || items.length === 0) {
        onDone?.();
        return { cancel() {} };
    }
    let idx = 0;
    let canceled = false;
    const schedule = typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame
        : (fn) => setTimeout(fn, 0);
    const step = () => {
        if (canceled) return;
        const end = Math.min(items.length, idx + Math.max(1, batchSize));
        while (idx < end) {
            applyFn(items[idx], idx);
            idx++;
        }
        if (idx < items.length) schedule(step);
        else onDone?.();
    };
    step();
    return {
        cancel() {
            canceled = true;
        },
    };
}

/**
 * @typedef {{
 *   realDormantTpl: any,
 *   stateIdxMap: Map<string, number> | null,
 *   posIdxMap: Map<string, number> | null,
 *   defaultCommentPh: string,
 *   dormantLangSig: string,
 * }} WiDormantTemplateState
 */

/**
 * @param {WiDormantTemplateState} tplState
 * @param {any} headerEl
 * @returns {any}
 */
function buildRealDormantTemplate(tplState, headerEl) {
    if (!headerEl) return null;
    const firstPosOpt = headerEl.querySelector('select[name="position"] option');
    const langSig = firstPosOpt ? (firstPosOpt.textContent || '').trim() : '';
    if (tplState.realDormantTpl && tplState.dormantLangSig === langSig) {
        return tplState.realDormantTpl;
    }
    const clone = headerEl.cloneNode(true);
    clone.classList.add('st-wi-dormant');
    const body = clone.querySelector('.inline-drawer-content');
    if (body) body.remove();
    const stateIdxMap = new Map();
    const stSel = clone.querySelector('select[name="entryStateSelector"]');
    if (stSel) {
        for (let i = 0; i < stSel.options.length; i++) {
            stateIdxMap.set(String(stSel.options[i].value || ''), i);
        }
    }
    const posIdxMap = new Map();
    const posSel = clone.querySelector('select[name="position"]');
    if (posSel) {
        for (let i = 0; i < posSel.options.length; i++) {
            const o = posSel.options[i];
            posIdxMap.set(String(o.value ?? '') + ':' + String(o.getAttribute('data-role') ?? ''), i);
        }
    }
    const ta = clone.querySelector('textarea[name="comment"]');
    if (ta) {
        tplState.defaultCommentPh = ta.getAttribute('placeholder') || 'Entry Title/Memo';
        ta.readOnly = true;
    }
    clone.querySelectorAll('input').forEach((inp) => { inp.readOnly = true; });
    tplState.stateIdxMap = stateIdxMap;
    tplState.posIdxMap = posIdxMap;
    tplState.realDormantTpl = clone;
    tplState.dormantLangSig = langSig;
    return clone;
}

/**
 * @param {{
 *   getHeaderTemplate?: () => any,
 *   getWorldEntry?: (name: string, data: any, entry: any) => Promise<any> | any,
 *   getJQuery?: () => any,
 *   detectScroller?: ((ctrl: any) => any) | null,
 *   scrollerCacheTag?: string,
 * }} [options]
 */
export function createWiVirtualController({
    getHeaderTemplate,
    getWorldEntry,
    getJQuery,
    detectScroller: detectScrollerOverride,
    scrollerCacheTag = '_stWiScrollerCacheV114',
} = {}) {
    const resolveJq = () => (typeof getJQuery === 'function' ? getJQuery() : (globalThis.jQuery || globalThis.$));
    /** @type {WiDormantTemplateState} */
    const tplState = {
        realDormantTpl: null,
        stateIdxMap: null,
        posIdxMap: null,
        defaultCommentPh: 'Entry Title/Memo',
        dormantLangSig: '',
    };

    return {
        __stWiVirtV47: true,
        scrollerCacheTag,
        _tplState: tplState,
        sessionId: 0,
        active: false,
        /** @type {any[]} */
        page: [],
        name: '',
        /** @type {any} */
        data: null,
        isCustomOrder: false,
        /** @type {any} */
        listEl: null,
        /** @type {any} */
        scrollerEl: null,
        /** @type {any} */
        _cachedScroller: null,
        /** @type {any} */
        topSpacer: null,
        /** @type {any} */
        bottomSpacer: null,
        /** @type {any[]} */
        scrollTargets: [],
        /** @type {((ev?: any) => void) | null} */
        scrollHandler: null,
        /** @type {((ev?: any) => void) | null} */
        resizeHandler: null,
        /** @type {((ev: any) => any) | null} */
        interactHandler: null,
        toggleBound: false,
        scrollRafId: 0,
        hydrateRafId: 0,
        /** @type {any} */
        settleTimer: null,
        isScrolling: false,
        isDragging: false,
        suppressClickUntil: 0,
        _lastScrollTop: -1,
        _cachedListOffsetTop: 0,
        _cachedViewH: 0,
        _hydratingNow: false,
        allExpanded: false,
        /** @type {Set<string>} */
        expandedUids: new Set(),
        /** @type {Set<string>} */
        collapsedUids: new Set(),
        /** @type {Map<string, number>} */
        measuredClosed: new Map(),
        /** @type {Map<string, number>} */
        measuredOpen: new Map(),
        estClosedH: 45,
        estOpenH: 460,
        estOpenCalibrated: false,
        _lockedTotalH: 0,
        _headerOffsetH: 0,
        winStart: -1,
        winEnd: -1,
        /** @type {Map<number, any>} */
        mountedMap: new Map(),
        /** @type {any[]} */
        dormantPool: [],
        /** @type {WeakMap<object, any>} */
        metaMap: new WeakMap(),
        /** @type {Set<any>} */
        hydratedSet: new Set(),
        peakHydrated: 0,
        pageSize: 0,
        totalPage: 0,
        teardown() {
            const $ = resolveJq();
            this.sessionId++;
            this.active = false;
            this.isScrolling = false;
            this.isDragging = false;
            this.suppressClickUntil = 0;
            this.allExpanded = false;
            if (this.scrollRafId) {
                cancelAnimationFrame(this.scrollRafId);
                this.scrollRafId = 0;
            }
            if (this.hydrateRafId) {
                cancelAnimationFrame(this.hydrateRafId);
                this.hydrateRafId = 0;
            }
            if (this.settleTimer) {
                clearTimeout(this.settleTimer);
                this.settleTimer = null;
            }
            if (this.scrollHandler && this.scrollTargets.length) {
                for (let i = 0; i < this.scrollTargets.length; i++) {
                    try { this.scrollTargets[i].removeEventListener('scroll', this.scrollHandler); } catch {}
                }
            }
            if (this.resizeHandler) {
                try { window.removeEventListener('resize', this.resizeHandler); } catch {}
            }
            if (this.scrollerEl) {
                try { this.scrollerEl.style.overflowAnchor = ''; } catch {}
            }
            if (this.listEl) {
                try {
                    this.listEl.removeAttribute('data-st-virtual');
                    this.listEl.style.contain = '';
                    this.listEl.style.height = '';
                } catch {}
                if (this.interactHandler) {
                    this.listEl.removeEventListener('pointerdown', this.interactHandler, true);
                    this.listEl.removeEventListener('focusin', this.interactHandler, true);
                    this.listEl.removeEventListener('click', this.interactHandler, true);
                }
                if (this.toggleBound && $) {
                    try { $(this.listEl).off('inline-drawer-toggle.stWiVirt'); } catch {}
                }
            }
            this.page = [];
            this.name = '';
            this.data = null;
            this.listEl = null;
            this.scrollerEl = null;
            this._cachedScroller = null;
            this.topSpacer = null;
            this.bottomSpacer = null;
            this.scrollTargets = [];
            this.scrollHandler = null;
            this.resizeHandler = null;
            this.interactHandler = null;
            this._cachedListOffsetTop = 0;
            this._cachedViewH = 0;
            this.toggleBound = false;
            this.winStart = -1;
            this.winEnd = -1;
            this.mountedMap.clear();
            this.hydratedSet.clear();
            this.expandedUids.clear();
            this.collapsedUids.clear();
            this.measuredClosed.clear();
            this.measuredOpen.clear();
            this.estOpenCalibrated = false;
            this._lockedTotalH = 0;
            this._headerOffsetH = 0;
            this.peakHydrated = 0;
            this.pageSize = 0;
            this.totalPage = 0;
        },
        isEntryExpanded(uid) {
            const key = String(uid);
            return this.allExpanded ? !this.collapsedUids.has(key) : this.expandedUids.has(key);
        },
        getRowHeight(uid, expanded) {
            const key = String(uid);
            if (expanded) return this.measuredOpen.get(key) || this.estOpenH;
            return this.measuredClosed.get(key) || this.estClosedH;
        },
        sumHeights(fromIdx, toIdx) {
            let sum = 0;
            const len = this.page.length;
            const hi = Math.min(toIdx, len);
            for (let i = Math.max(0, fromIdx); i < hi; i++) {
                const e = this.page[i];
                if (!e) continue;
                sum += this.getRowHeight(e.uid, this.isEntryExpanded(e.uid));
            }
            return sum;
        },
        syncMetricsFromReal(realRows, listEl) {
            if (!listEl) return;
            try {
                const arr = Array.isArray(realRows) ? realRows : (realRows ? [realRows] : []);
                let sumH = 0;
                let cnt = 0;
                let sampleEl = null;
                for (let i = 0; i < arr.length; i++) {
                    const el = arr[i];
                    if (!el || !el.isConnected) continue;
                    if (!sampleEl) sampleEl = el;
                    const h = Math.round(el.getBoundingClientRect().height);
                    if (h >= 28 && h <= 360) {
                        const uid = el.getAttribute('uid');
                        if (uid != null && !el.classList.contains('st-wi-open')) {
                            this.measuredClosed.set(String(uid), h);
                        }
                        sumH += h;
                        cnt++;
                    }
                }
                if (cnt > 0) this.estClosedH = Math.round(sumH / cnt);
                if (!sampleEl) return;
                const st = listEl.style;
                const mW = (sel) => {
                    const el = sampleEl.querySelector(sel);
                    if (!el) return 0;
                    const w = Math.round(el.getBoundingClientRect().width);
                    return w > 12 ? w : 0;
                };
                const sW = mW('select[name="entryStateSelector"]');
                const pW = mW('select[name="position"]');
                if (sW) st.setProperty('--st-wi-state-w', sW + 'px');
                if (pW) st.setProperty('--st-wi-pos-w', pW + 'px');
            } catch {}
        },
        /**
         * @param {boolean} [_force]
         */
        syncContainerSize(_force = false) {
            if (!this.listEl || !this.active) return;
            const ls = this.listEl.style;
            if (ls.height) ls.height = '';
            if (ls.contain !== 'style') ls.contain = 'style';
            if (ls.overflowAnchor !== 'none') ls.overflowAnchor = 'none';
            const sc = this.scrollerEl;
            if (sc && sc.style && sc.style.overflowAnchor !== 'none') sc.style.overflowAnchor = 'none';
        },
        beginDrag() {
            this.isDragging = true;
            this.isScrolling = false;
            if (this.scrollRafId) {
                cancelAnimationFrame(this.scrollRafId);
                this.scrollRafId = 0;
            }
            if (this.hydrateRafId) {
                cancelAnimationFrame(this.hydrateRafId);
                this.hydrateRafId = 0;
            }
            if (this.settleTimer) {
                clearTimeout(this.settleTimer);
                this.settleTimer = null;
            }
        },
        /**
         * @param {{ listEl?: any, data?: any, setOriginalDisplayIndex?: (uid: any, displayIndex: number) => void }} [options]
         */
        commitDragOrder({ listEl, data, setOriginalDisplayIndex } = {}) {
            try {
                const targetList = listEl || this.listEl;
                if (!this.active || !targetList || !Array.isArray(this.page) || this.page.length === 0) {
                    return { reordered: false, changedCount: 0, baseDisplayIndex: 0 };
                }

                const winStart = Math.max(0, this.winStart);
                const winEnd = Math.min(this.page.length - 1, this.winEnd);
                if (this.winStart < 0 || winEnd < winStart) {
                    return { reordered: false, changedCount: 0, baseDisplayIndex: 0 };
                }

                const rawRows = Array.from(targetList.querySelectorAll('.world_entry')).filter(
                    (el) => !el.classList.contains('ui-sortable-placeholder') && !el.classList.contains('ui-sortable-helper'),
                );

                if (this.topSpacer && this.topSpacer.isConnected && rawRows.length > 0) {
                    const topParent = this.topSpacer.parentNode;
                    const firstRow = rawRows[0];
                    if (topParent === targetList && firstRow.previousElementSibling !== this.topSpacer) {
                        const kwHeader = targetList.querySelector?.('#WIEntryHeaderTitlesPC, .world_info_keyword_headers, #world_info_keyword_headers');
                        if (kwHeader && kwHeader.parentNode === targetList && (kwHeader.compareDocumentPosition?.(firstRow) & 2) !== 0) {
                            targetList.insertBefore(firstRow, kwHeader.nextSibling);
                        }
                        targetList.insertBefore(this.topSpacer, firstRow);
                    }
                }
                if (this.bottomSpacer && this.bottomSpacer.isConnected && targetList.lastElementChild !== this.bottomSpacer) {
                    targetList.appendChild(this.bottomSpacer);
                }

                const $ = resolveJq();
                const getRowUid = (el) => {
                    const jqUid = $ ? $(el).data('uid') : undefined;
                    return jqUid ?? el.getAttribute('uid') ?? el.dataset?.uid;
                };

                const sliceEntries = this.page.slice(winStart, winEnd + 1);
                const entryByUid = new Map();
                for (let i = 0; i < sliceEntries.length; i++) {
                    const e = sliceEntries[i];
                    if (e && e.uid !== undefined && e.uid !== null) {
                        entryByUid.set(String(e.uid), e);
                    }
                }

                const seen = new Set();
                /** @type {any[]} */
                const nextSliceEntries = [];
                /** @type {any[]} */
                const nextSliceDom = [];
                for (let i = 0; i < rawRows.length; i++) {
                    const el = rawRows[i];
                    const uid = getRowUid(el);
                    if (uid === undefined || uid === null) continue;
                    const key = String(uid);
                    if (seen.has(key) || !entryByUid.has(key)) continue;
                    seen.add(key);
                    const entry = entryByUid.get(key);
                    nextSliceEntries.push(entry);
                    nextSliceDom.push(el);
                }
                for (let i = 0; i < sliceEntries.length; i++) {
                    const entry = sliceEntries[i];
                    if (!entry || entry.uid === undefined || entry.uid === null) continue;
                    const key = String(entry.uid);
                    if (seen.has(key)) continue;
                    seen.add(key);
                    nextSliceEntries.push(entry);
                    let fallbackEl = null;
                    for (const el of this.mountedMap.values()) {
                        if (el && el.isConnected && String(getRowUid(el)) === key) {
                            fallbackEl = el;
                            break;
                        }
                    }
                    nextSliceDom.push(fallbackEl);
                }

                const nextMounted = new Map();
                for (let i = 0; i < nextSliceEntries.length && (winStart + i) <= winEnd; i++) {
                    const idx = winStart + i;
                    const entry = nextSliceEntries[i];
                    this.page[idx] = entry;
                    const domEl = nextSliceDom[i];
                    if (domEl) {
                        nextMounted.set(idx, domEl);
                        domEl.setAttribute('uid', String(entry.uid));
                        if (domEl.dataset) domEl.dataset.uid = String(entry.uid);
                        if ($) {
                            try { $(domEl).data('uid', entry.uid); } catch {}
                        }
                    }
                }
                this.mountedMap = nextMounted;

                const parseFinite = (v) => {
                    if (v === '' || v === null || v === undefined) return NaN;
                    const n = Number(v);
                    return Number.isFinite(n) ? n : NaN;
                };
                let baseDisplayIndex = Infinity;
                for (let i = 0; i < this.page.length; i++) {
                    const e = this.page[i];
                    if (!e) continue;
                    const d1 = parseFinite(e.displayIndex);
                    const d2 = parseFinite(data?.entries?.[e.uid]?.displayIndex);
                    const d3 = parseFinite(e.uid);
                    const num = Number.isFinite(d1) ? d1 : (Number.isFinite(d2) ? d2 : (Number.isFinite(d3) ? d3 : 0));
                    if (num < baseDisplayIndex) baseDisplayIndex = num;
                }
                if (!Number.isFinite(baseDisplayIndex)) baseDisplayIndex = 0;

                let changedCount = 0;
                for (let i = 0; i < this.page.length; i++) {
                    const entry = this.page[i];
                    if (!entry) continue;
                    const nextIdx = baseDisplayIndex + i;
                    const dataEntry = data?.entries?.[entry.uid];
                    if (entry.displayIndex !== nextIdx || (dataEntry && dataEntry.displayIndex !== nextIdx)) {
                        entry.displayIndex = nextIdx;
                        if (dataEntry && dataEntry !== entry) dataEntry.displayIndex = nextIdx;
                        setOriginalDisplayIndex?.(entry.uid, nextIdx);
                        changedCount++;
                    }
                }

                if (this.topSpacer) this.topSpacer.style.height = this.sumHeights(0, winStart) + 'px';
                if (this.bottomSpacer) this.bottomSpacer.style.height = this.sumHeights(winEnd + 1, this.page.length) + 'px';
                if (this.scrollerEl) this._lastScrollTop = Math.round(this.scrollerEl.scrollTop || 0);
                return { reordered: true, changedCount, baseDisplayIndex };
            } finally {
                this.isDragging = false;
                this.suppressClickUntil = Date.now() + 250;
            }
        },
        refreshViewportCache() {
            const sc = this.scrollerEl || this.detectScroller();
            this.scrollerEl = sc;
            const vh = window.innerHeight || 900;
            if (sc && sc !== document.documentElement) {
                const scRect = sc.getBoundingClientRect();
                const visTop = Math.max(0, scRect.top);
                const visBottom = Math.min(vh, scRect.bottom > 0 ? scRect.bottom : vh);
                this._cachedViewH = Math.max(260, visBottom - visTop);
                if (this.topSpacer) {
                    const topRect = this.topSpacer.getBoundingClientRect();
                    this._cachedListOffsetTop = Math.max(0, Math.round((topRect.top - scRect.top) + sc.scrollTop));
                }
            } else {
                this._cachedViewH = Math.max(260, vh);
                this._cachedListOffsetTop = 0;
            }
        },
        fillDormantRow(el, entry, isExpanded) {
            const r = el._stRefs;
            if (!r) return el;
            el.setAttribute('uid', String(entry.uid));
            if (el.dataset) el.dataset.uid = String(entry.uid);
            const $ = resolveJq();
            if ($) {
                try { $(el).data('uid', entry.uid); } catch {}
            }
            el.classList.toggle('disabledWIEntry', !!entry.disable);
            el.classList.toggle('st-wi-dormant-open', !!isExpanded);
            if (r.drag) r.drag.style.display = this.isCustomOrder ? '' : 'none';
            if (r.icon) {
                r.icon.classList.toggle('up', !!isExpanded);
                r.icon.classList.toggle('down', !isExpanded);
                r.icon.classList.toggle('fa-circle-chevron-up', !!isExpanded);
                r.icon.classList.toggle('fa-circle-chevron-down', !isExpanded);
            }
            if (r.kill) {
                r.kill.classList.toggle('fa-toggle-on', !entry.disable);
                r.kill.classList.toggle('fa-toggle-off', !!entry.disable);
            }
            if (r.comment) {
                const nextVal = entry.comment || '';
                if (r.comment.value !== nextVal) r.comment.value = nextVal;
                if (!nextVal) {
                    const nextPh = (Array.isArray(entry.key) && entry.key.length) ? entry.key.join(', ').slice(0, 100) : tplState.defaultCommentPh;
                    if (r.comment.placeholder !== nextPh) r.comment.placeholder = nextPh;
                }
                el.classList.toggle('st-wi-multiline', nextVal.length > 44 || nextVal.indexOf('\n') !== -1);
            }
            if (r.stateSel) {
                const stKey = entry.constant ? 'constant' : (entry.vectorized ? 'vectorized' : 'normal');
                const stIdx = tplState.stateIdxMap?.get(stKey) ?? 1;
                if (r.stateSel.selectedIndex !== stIdx) r.stateSel.selectedIndex = stIdx;
            }
            const posVal = Number(entry.position ?? 0);
            if (r.posSel) {
                const roleKey = posVal === 4 ? String(entry.role ?? 0) : '';
                const posIdx = tplState.posIdxMap?.get(String(posVal) + ':' + roleKey) ?? tplState.posIdxMap?.get(String(posVal) + ':') ?? 0;
                if (r.posSel.selectedIndex !== posIdx) r.posSel.selectedIndex = posIdx;
            }
            if (r.depth) {
                if (r.depth.style.width !== 'calc(3em + 15px)') r.depth.style.width = 'calc(3em + 15px)';
                if (posVal === 4) {
                    const dv = String(entry.depth ?? 4);
                    if (r.depth.value !== dv) r.depth.value = dv;
                    if (r.depth.disabled) r.depth.disabled = false;
                    if (r.depth.style.visibility !== 'visible') r.depth.style.visibility = 'visible';
                } else {
                    if (r.depth.value !== '') r.depth.value = '';
                    if (!r.depth.disabled) r.depth.disabled = true;
                    if (r.depth.style.visibility !== 'hidden') r.depth.style.visibility = 'hidden';
                }
            }
            if (r.order) {
                const ov = String(entry.order ?? 100);
                if (r.order.value !== ov) r.order.value = ov;
                if (r.order.style.width !== 'calc(3em + 15px)') r.order.style.width = 'calc(3em + 15px)';
            }
            if (r.prob) {
                const pv = String(entry.probability ?? 100);
                if (r.prob.value !== pv) r.prob.value = pv;
                if (r.prob.style.width !== 'calc(3em + 15px)') r.prob.style.width = 'calc(3em + 15px)';
            }
            const nextMinH = isExpanded ? (this.getRowHeight(entry.uid, true) + 'px') : '';
            if (el.style.minHeight !== nextMinH) el.style.minHeight = nextMinH;
            this.metaMap.set(el, { entry });
            return el;
        },
        acquireDormant(entry, isExpanded) {
            let el = this.dormantPool.pop();
            if (!el) {
                const headerEl = typeof getHeaderTemplate === 'function' ? getHeaderTemplate() : null;
                const tpl = buildRealDormantTemplate(tplState, headerEl);
                if (!tpl) return null;
                const cloned = /** @type {any} */ (tpl.cloneNode(true));
                cloned._stRefs = {
                    drag: cloned.querySelector('.drag-handle'),
                    icon: cloned.querySelector('.inline-drawer-icon'),
                    kill: cloned.querySelector('.killSwitch'),
                    comment: cloned.querySelector('textarea[name="comment"]'),
                    stateSel: cloned.querySelector('select[name="entryStateSelector"]'),
                    posSel: cloned.querySelector('select[name="position"]'),
                    depth: cloned.querySelector('input[name="depth"]'),
                    order: cloned.querySelector('input[name="order"]'),
                    prob: cloned.querySelector('input[name="probability"]'),
                };
                el = cloned;
            }
            return this.fillDormantRow(el, entry, isExpanded);
        },
        releaseRow(el) {
            if (!el) return;
            if (el.classList.contains('st-wi-dormant')) {
                el.remove();
                if (this.dormantPool.length < 48) {
                    el.style.minHeight = '';
                    this.dormantPool.push(el);
                }
                return;
            }
            const $ = resolveJq();
            if ($) {
                try {
                    const $s2 = $(el).find('select.select2-hidden-accessible');
                    if ($s2.length) $s2.each((_, s) => { try { $(s).select2('destroy'); } catch {} });
                    $.cleanData(el.getElementsByTagName('*'));
                    $.cleanData([el]);
                } catch {}
            }
            el.remove();
            this.hydratedSet.delete(el);
        },
        expandHydratedRowInstant(realEl) {
            const drawer = realEl.querySelector('.inline-drawer');
            if (!drawer) return;
            const content = drawer.querySelector(':scope > .inline-drawer-content');
            const icon = drawer.querySelector(':scope > .inline-drawer-header .inline-drawer-icon');
            if (content && content.style.display === 'block' && realEl.classList.contains('st-wi-open')) return;
            if (icon) {
                icon.classList.remove('down', 'fa-circle-chevron-down');
                icon.classList.add('up', 'fa-circle-chevron-up');
            }
            if (content) {
                content.style.display = 'block';
                content.style.height = '';
                content.style.overflow = '';
            }
            realEl.classList.add('st-wi-open');
            const $ = resolveJq();
            if ($) {
                try { $(drawer).trigger('inline-drawer-toggle'); } catch {}
            }
        },
        collapseHydratedRowInstant(realEl) {
            const drawer = realEl.querySelector('.inline-drawer');
            if (!drawer) return;
            const content = drawer.querySelector(':scope > .inline-drawer-content');
            const icon = drawer.querySelector(':scope > .inline-drawer-header .inline-drawer-icon');
            if (content && content.style.display === 'none' && !realEl.classList.contains('st-wi-open')) return;
            if (icon) {
                icon.classList.remove('up', 'fa-circle-chevron-up');
                icon.classList.add('down', 'fa-circle-chevron-down');
            }
            if (content) {
                content.style.display = 'none';
                content.style.height = '';
            }
            realEl.classList.remove('st-wi-open');
            const $ = resolveJq();
            if ($) {
                try { $(drawer).trigger('inline-drawer-toggle'); } catch {}
            }
        },
        async hydrateIndex(idx, expectedSession) {
            if (!this.active || (expectedSession !== undefined && expectedSession !== this.sessionId)) return null;
            const curEl = this.mountedMap.get(idx);
            const entry = this.page[idx];
            if (!curEl || !entry || !curEl.isConnected) return null;
            const wantOpen = this.isEntryExpanded(entry.uid);
            if (!curEl.classList.contains('st-wi-dormant')) {
                if (wantOpen && !curEl.classList.contains('st-wi-open')) {
                    this.expandHydratedRowInstant(curEl);
                    this.recordExpandedHeight(curEl, entry.uid);
                }
                return curEl;
            }
            try {
                const $block = await getWorldEntry?.(this.name, this.data, entry);
                if (!$block || !$block.length) return null;
                if (!this.active || this.isDragging || (expectedSession !== undefined && expectedSession !== this.sessionId)) return null;
                if (!curEl.isConnected) return null;
                if (!this.isCustomOrder) $block.find('.drag-handle').remove();
                const realEl = $block[0];
                this.metaMap.set(realEl, { entry });
                curEl.replaceWith(realEl);
                if (this.dormantPool.length < 48) {
                    curEl.style.minHeight = '';
                    this.dormantPool.push(curEl);
                }
                this.mountedMap.set(idx, realEl);
                this.hydratedSet.add(realEl);
                if (this.hydratedSet.size > this.peakHydrated) this.peakHydrated = this.hydratedSet.size;
                if (wantOpen) {
                    this.expandHydratedRowInstant(realEl);
                    this.recordExpandedHeight(realEl, entry.uid);
                }
                return realEl;
            } catch (err) {
                console.error('[ST-LagFix] Hydrate WI entry failed:', entry?.uid, err);
                return null;
            }
        },
        recordExpandedHeight(realEl, uid) {
            if (!realEl || !realEl.isConnected) return;
            requestAnimationFrame(() => {
                if (!realEl.isConnected || !realEl.classList.contains('st-wi-open')) return;
                const h = Math.round(realEl.getBoundingClientRect().height);
                if (h > 140) {
                    this.measuredOpen.set(String(uid), h);
                    if (!this.estOpenCalibrated) {
                        this.estOpenH = h;
                        this.estOpenCalibrated = true;
                        if (this.bottomSpacer && this.winEnd >= 0) {
                            this.bottomSpacer.style.height = this.sumHeights(this.winEnd + 1, this.page.length) + 'px';
                        }
                        this.syncContainerSize(true);
                    }
                }
            });
        },
        detectScroller() {
            if (typeof detectScrollerOverride === 'function') {
                return detectScrollerOverride(this);
            }
            return detectWiScrollerCached(this, typeof document !== 'undefined' ? document : null);
        },
        getVisibleRange() {
            const len = this.page.length;
            const { viewH, relTop } = this.getViewportMetrics();
            let cumY = 0;
            let firstVis = 0;
            let lastVis = len - 1;
            let foundFirst = false;
            let foundLast = false;
            for (let i = 0; i < len; i++) {
                const e = this.page[i];
                const h = this.getRowHeight(e.uid, this.isEntryExpanded(e.uid));
                if (!foundFirst && cumY + h > relTop) {
                    firstVis = i;
                    foundFirst = true;
                }
                cumY += h;
                if (cumY >= relTop + viewH) {
                    lastVis = i;
                    foundLast = true;
                    break;
                }
            }
            if (!foundFirst) {
                firstVis = Math.max(0, len - 1);
                lastVis = firstVis;
            } else if (!foundLast) {
                lastVis = Math.max(firstVis, len - 1);
            }
            return { firstVis, lastVis };
        },
        getViewportMetrics() {
            const sc = this.scrollerEl || this.detectScroller();
            this.scrollerEl = sc;
            if (this.isScrolling && this._cachedViewH > 0 && sc && sc !== document.documentElement) {
                const relTop = Math.max(0, sc.scrollTop - this._cachedListOffsetTop);
                return { sc, visTop: 0, visBottom: this._cachedViewH, viewH: this._cachedViewH, relTop };
            }
            const vh = window.innerHeight || 900;
            const scRect = (sc && sc !== document.documentElement)
                ? sc.getBoundingClientRect()
                : { top: 0, bottom: vh };
            const visTop = Math.max(0, scRect.top);
            const visBottom = Math.min(vh, scRect.bottom > 0 ? scRect.bottom : vh);
            const viewH = Math.max(260, visBottom - visTop);
            const topRect = this.topSpacer ? this.topSpacer.getBoundingClientRect() : { top: visTop };
            const relTop = Math.max(0, visTop - topRect.top);
            if (sc && sc !== document.documentElement && scRect.bottom > scRect.top) {
                this._cachedViewH = viewH;
                this._cachedListOffsetTop = Math.max(0, Math.round((topRect.top - scRect.top) + sc.scrollTop));
            }
            return { sc, visTop, visBottom, viewH, relTop };
        },
        renderWindow(session, force = false) {
            if (!this.active || this.isDragging || session !== this.sessionId || !this.topSpacer || !this.bottomSpacer) return;
            const len = this.page.length;
            if (!len) return;
            const { firstVis, lastVis } = this.getVisibleRange();
            const overscan = this.allExpanded ? 2 : 10;
            const margin = this.allExpanded ? 1 : 3;
            if (!force && this.winStart >= 0 && this.winEnd >= this.winStart) {
                const topSafe = (this.winStart === 0) || (firstVis >= this.winStart + margin);
                const botSafe = (this.winEnd >= len - 1) || (lastVis <= this.winEnd - margin);
                if (topSafe && botSafe) return;
            }
            const newStart = Math.max(0, firstVis - overscan);
            const newEnd = Math.min(len - 1, lastVis + overscan, newStart + 59);
            if (!force && newStart === this.winStart && newEnd === this.winEnd) return;
            const hasOverlap = this.winStart >= 0 && !(newEnd < this.winStart || newStart > this.winEnd);
            const allDormantFast = !this.allExpanded && this.hydratedSet.size === 0 && this.mountedMap.size > 0;
            if (!allDormantFast) {
                for (const [idx, el] of this.mountedMap) {
                    if (idx >= newStart && idx <= newEnd) continue;
                    if (!el.isConnected) continue;
                    const isDormant = el.classList.contains('st-wi-dormant');
                    if (isDormant && !el.classList.contains('st-wi-multiline') && !el.classList.contains('st-wi-dormant-open')) continue;
                    const e = this.page[idx];
                    if (!e) continue;
                    const h = Math.round(el.getBoundingClientRect().height);
                    if (h > 28) {
                        if (el.classList.contains('st-wi-open') || el.classList.contains('st-wi-dormant-open')) this.measuredOpen.set(String(e.uid), h);
                        else this.measuredClosed.set(String(e.uid), h);
                    }
                }
            }
            if ((!hasOverlap && this.mountedMap.size > 0) || allDormantFast) {
                const orderedKeys = [...this.mountedMap.keys()].sort((a, b) => a - b);
                const reusableDormant = [];
                for (let k = 0; k < orderedKeys.length; k++) {
                    const idx = orderedKeys[k];
                    const el = this.mountedMap.get(idx);
                    if (!el || !el.isConnected) continue;
                    if (el.classList.contains('st-wi-dormant')) reusableDormant.push(el);
                    else this.releaseRow(el);
                }
                this.mountedMap.clear();
                const neededCount = newEnd - newStart + 1;
                let reuseIdx = 0;
                const extraFrag = neededCount > reusableDormant.length ? document.createDocumentFragment() : null;
                for (let i = newStart; i <= newEnd; i++) {
                    const e = this.page[i];
                    const exp = this.isEntryExpanded(e.uid);
                    let el;
                    if (reuseIdx < reusableDormant.length) {
                        el = reusableDormant[reuseIdx++];
                        this.fillDormantRow(el, e, exp);
                    } else {
                        el = this.acquireDormant(e, exp);
                        if (!el) continue;
                        extraFrag?.appendChild(el);
                    }
                    this.mountedMap.set(i, el);
                }
                if (extraFrag && extraFrag.childNodes.length) {
                    this.listEl.insertBefore(extraFrag, this.bottomSpacer);
                }
                for (let j = reuseIdx; j < reusableDormant.length; j++) {
                    this.releaseRow(reusableDormant[j]);
                }
                this.topSpacer.style.height = this.sumHeights(0, newStart) + 'px';
                this.bottomSpacer.style.height = this.sumHeights(newEnd + 1, len) + 'px';
                this.winStart = newStart;
                this.winEnd = newEnd;
                if (!this.isScrolling) this.fillViewportBottomGap(len);
                return;
            }
            const leavingDormant = [];
            for (const [idx, el] of [...this.mountedMap.entries()]) {
                if (idx >= newStart && idx <= newEnd) continue;
                this.mountedMap.delete(idx);
                if (el.classList.contains('st-wi-dormant')) {
                    el.remove();
                    leavingDormant.push(el);
                } else {
                    this.releaseRow(el);
                }
            }
            const takeDormant = (entry, exp) => {
                const recycled = leavingDormant.pop();
                if (recycled) return this.fillDormantRow(recycled, entry, exp);
                return this.acquireDormant(entry, exp);
            };
            const overlapStart = Math.max(newStart, this.winStart);
            const overlapEnd = Math.min(newEnd, this.winEnd);
            if (newStart < overlapStart) {
                const fragTop = document.createDocumentFragment();
                const firstExisting = this.mountedMap.get(overlapStart) || this.bottomSpacer;
                for (let i = newStart; i < overlapStart; i++) {
                    if (this.mountedMap.has(i)) continue;
                    const e = this.page[i];
                    const el = takeDormant(e, this.isEntryExpanded(e.uid));
                    if (!el) continue;
                    this.mountedMap.set(i, el);
                    fragTop.appendChild(el);
                }
                this.listEl.insertBefore(fragTop, firstExisting);
            }
            if (newEnd > overlapEnd) {
                const fragBot = document.createDocumentFragment();
                for (let i = overlapEnd + 1; i <= newEnd; i++) {
                    if (this.mountedMap.has(i)) continue;
                    const e = this.page[i];
                    const el = takeDormant(e, this.isEntryExpanded(e.uid));
                    if (!el) continue;
                    this.mountedMap.set(i, el);
                    fragBot.appendChild(el);
                }
                this.listEl.insertBefore(fragBot, this.bottomSpacer);
            }
            for (let j = 0; j < leavingDormant.length; j++) {
                if (this.dormantPool.length < 48) {
                    leavingDormant[j].style.minHeight = '';
                    this.dormantPool.push(leavingDormant[j]);
                }
            }
            this.topSpacer.style.height = this.sumHeights(0, newStart) + 'px';
            this.bottomSpacer.style.height = this.sumHeights(newEnd + 1, len) + 'px';
            this.winStart = newStart;
            this.winEnd = newEnd;
            if (!this.isScrolling) this.fillViewportBottomGap(len);
        },
        fillViewportBottomGap(len) {
            if (!this.active || this.isDragging || !this.bottomSpacer || this.winEnd >= len - 1) return;
            const { visBottom } = this.getViewportMetrics();
            const botTop = this.bottomSpacer.getBoundingClientRect().top;
            if (botTop >= visBottom + 120) return;
            const deficitPx = (visBottom + 240) - botTop;
            const estH = Math.max(40, Math.min(this.estClosedH, 90));
            const extraNeed = Math.min(20, Math.max(4, Math.ceil(deficitPx / estH)));
            const maxEnd = Math.min(len - 1, this.winEnd + extraNeed, this.winStart + 59);
            if (maxEnd <= this.winEnd) return;
            const frag = document.createDocumentFragment();
            for (let i = this.winEnd + 1; i <= maxEnd; i++) {
                if (this.mountedMap.has(i)) continue;
                const e = this.page[i];
                const el = this.acquireDormant(e, this.isEntryExpanded(e.uid));
                if (!el) continue;
                this.mountedMap.set(i, el);
                frag.appendChild(el);
            }
            if (frag.childNodes.length) {
                this.listEl.insertBefore(frag, this.bottomSpacer);
                this.winEnd = maxEnd;
                this.bottomSpacer.style.height = this.sumHeights(this.winEnd + 1, len) + 'px';
            }
        },
        onScroll(session) {
            if (!this.active || this.isDragging || session !== this.sessionId || this._hydratingNow) return;
            const sc = this.scrollerEl || this.detectScroller();
            const curTop = sc ? Math.round(sc.scrollTop) : 0;
            const deltaTop = this._lastScrollTop >= 0 ? Math.abs(curTop - this._lastScrollTop) : 999;
            if (this._lastScrollTop >= 0 && deltaTop < 3) return;
            this._lastScrollTop = curTop;
            this.isScrolling = true;
            if (this.hydrateRafId) {
                cancelAnimationFrame(this.hydrateRafId);
                this.hydrateRafId = 0;
            }
            if (!this.scrollRafId) {
                this.scrollRafId = requestAnimationFrame(() => {
                    this.scrollRafId = 0;
                    this.renderWindow(session, false);
                });
            }
            if (this.settleTimer) clearTimeout(this.settleTimer);
            this.settleTimer = setTimeout(() => {
                this.settleTimer = null;
                if (!this.active || this.isDragging || session !== this.sessionId) return;
                this.isScrolling = false;
                this.renderWindow(session, false);
                this.fillViewportBottomGap(this.page.length);
                this.scheduleHydrateVisible(session);
            }, 160);
        },
        scheduleHydrateVisible(session) {
            if (!this.active || this.isDragging || this.isScrolling || this.hydrateRafId || session !== this.sessionId) return;
            this.hydrateRafId = requestAnimationFrame(async () => {
                this.hydrateRafId = 0;
                if (!this.active || this.isDragging || this.isScrolling || session !== this.sessionId) return;
                const needed = [];
                const vr = this.getVisibleRange();
                const hyLo = Math.max(this.winStart, vr.firstVis - 1);
                const hyHi = Math.min(this.winEnd, vr.lastVis + 1);
                for (let i = hyLo; i <= hyHi; i++) {
                    const el = this.mountedMap.get(i);
                    const e = this.page[i];
                    if (!el || !e) continue;
                    const needExpand = this.isEntryExpanded(e.uid) && !el.classList.contains('st-wi-open');
                    if (needExpand) needed.push({ i, needExpand: true });
                }
                if (!needed.length) return;
                const midIdx = (vr.firstVis + vr.lastVis) * 0.5;
                needed.sort((a, b) => Math.abs(a.i - midIdx) - Math.abs(b.i - midIdx));
                const start = performance.now();
                const maxPerFrame = this.allExpanded ? 2 : 4;
                let done = 0;
                this._hydratingNow = true;
                try {
                    for (let k = 0; k < needed.length && done < maxPerFrame; k++) {
                        if (this.isDragging || this.isScrolling || session !== this.sessionId) return;
                        await this.hydrateIndex(needed[k].i, session);
                        done++;
                        if (performance.now() - start >= 8) break;
                    }
                } finally {
                    this._hydratingNow = false;
                    if (this.scrollerEl) this._lastScrollTop = Math.round(this.scrollerEl.scrollTop);
                }
                if (!this.isDragging && !this.isScrolling && session === this.sessionId && done < needed.length) {
                    this.scheduleHydrateVisible(session);
                }
            });
        },
        setAllExpanded(expand) {
            if (!this.active || !this.page.length) return false;
            const session = this.sessionId;
            const { sc, visTop } = this.getViewportMetrics();
            let anchorIdx = Math.max(0, this.winStart);
            for (let i = this.winStart; i <= this.winEnd; i++) {
                const el = this.mountedMap.get(i);
                if (!el || !el.isConnected) continue;
                const r = el.getBoundingClientRect();
                if (r.bottom > visTop + 4) {
                    anchorIdx = i;
                    break;
                }
            }
            const oldTopBefore = this.sumHeights(0, anchorIdx);
            if (expand) {
                this.allExpanded = true;
                this.collapsedUids.clear();
            } else {
                this.allExpanded = false;
                this.expandedUids.clear();
                this.collapsedUids.clear();
                for (const [, el] of this.mountedMap) {
                    if (el && !el.classList.contains('st-wi-dormant')) {
                        this.collapseHydratedRowInstant(el);
                    }
                }
            }
            const newTopBefore = this.sumHeights(0, anchorIdx);
            if (sc && sc !== document.documentElement) {
                const delta = newTopBefore - oldTopBefore;
                if (delta !== 0) {
                    sc.scrollTop = Math.max(0, sc.scrollTop + delta);
                }
            }
            this.isScrolling = false;
            this.syncContainerSize(true);
            this.renderWindow(session, true);
            this.scheduleHydrateVisible(session);
            return true;
        },
        getStats() {
            let openCount = 0;
            for (const el of this.hydratedSet) {
                if (el?.isConnected && el.classList.contains('st-wi-open')) openCount++;
            }
            return {
                hydrated: this.hydratedSet.size,
                mounted: this.mountedMap.size,
                peakHydrated: this.peakHydrated,
                total: this.totalPage,
                openCount: this.allExpanded ? Math.max(0, this.totalPage - this.collapsedUids.size) : openCount,
                domOpenCount: openCount,
                allExpanded: this.allExpanded,
                pageSize: this.pageSize,
            };
        },
    };
}

/**
 * @param {ReturnType<typeof createWiVirtualController>} ctrl
 * @param {{
 *   page: any[],
 *   name: string,
 *   data: any,
 *   isCustomOrder: boolean,
 *   storageKey: string,
 *   accountStorage: Storage,
 *   worldEntriesList: any,
 *   listEl: HTMLElement,
 *   keywordHeaders: any,
 *   navigation?: number,
 *   getJQuery?: () => any,
 * }} options
 * @returns {Promise<void>}
 */
export async function mountWiVirtualWindow(ctrl, {
    page,
    name,
    data,
    isCustomOrder,
    storageKey,
    accountStorage,
    worldEntriesList,
    listEl,
    keywordHeaders,
    navigation,
    getJQuery,
}) {
    const $ = typeof getJQuery === 'function' ? getJQuery() : (globalThis.jQuery || globalThis.$);
    const session = ++ctrl.sessionId;
    ctrl.active = true;
    ctrl.page = page;
    ctrl.name = name;
    ctrl.data = data;
    ctrl.isCustomOrder = isCustomOrder;
    ctrl.totalPage = page.length;
    ctrl.pageSize = Number(accountStorage.getItem(storageKey)) || page.length;
    ctrl.listEl = listEl;
    ctrl.estClosedH = window.innerWidth <= 1000 ? 118 : 45;
    ctrl.estOpenH = window.innerWidth <= 1000 ? 580 : 460;
    listEl.setAttribute('data-st-virtual', '1');

    worldEntriesList.append(keywordHeaders);
    const topSpacer = document.createElement('div');
    topSpacer.className = 'st-wi-spacer-top';
    topSpacer.style.height = '0px';
    const bottomSpacer = document.createElement('div');
    bottomSpacer.className = 'st-wi-spacer-bottom';
    bottomSpacer.style.height = '0px';
    listEl.appendChild(topSpacer);
    listEl.appendChild(bottomSpacer);
    ctrl.topSpacer = topSpacer;
    ctrl.bottomSpacer = bottomSpacer;

    let focusIdx = 0;
    if (typeof navigation === 'number' && Number(navigation) >= 0) {
        const foundIdx = page.findIndex((x) => x && x.uid === navigation);
        if (foundIdx >= 0) focusIdx = foundIdx;
    }
    const initStart = Math.max(0, focusIdx - 4);
    const initEnd = Math.min(page.length - 1, focusIdx + 24);
    const initFrag = document.createDocumentFragment();
    for (let i = initStart; i <= initEnd; i++) {
        const el = ctrl.acquireDormant(page[i], false);
        if (!el) continue;
        ctrl.mountedMap.set(i, el);
        initFrag.appendChild(el);
    }
    listEl.insertBefore(initFrag, bottomSpacer);
    ctrl.winStart = initStart;
    ctrl.winEnd = initEnd;
    topSpacer.style.height = ctrl.sumHeights(0, initStart) + 'px';
    bottomSpacer.style.height = ctrl.sumHeights(initEnd + 1, page.length) + 'px';

    await ctrl.hydrateIndex(focusIdx, session);
    if (session !== ctrl.sessionId) return;
    const sampleReal = [...ctrl.hydratedSet];
    if (sampleReal.length) {
        ctrl.syncMetricsFromReal(sampleReal, listEl);
        topSpacer.style.height = ctrl.sumHeights(0, ctrl.winStart) + 'px';
        bottomSpacer.style.height = ctrl.sumHeights(ctrl.winEnd + 1, page.length) + 'px';
    }

    const wiEl = document.getElementById('WorldInfo');
    const popupEl = document.getElementById('world_popup');
    ctrl.scrollerEl = ctrl.detectScroller();
    ctrl.syncContainerSize(true);
    ctrl.refreshViewportCache();
    const targets = /** @type {EventTarget[]} */ ([...new Set([listEl, popupEl, wiEl].filter(Boolean))]);
    ctrl.scrollTargets = targets;
    ctrl.scrollHandler = () => ctrl.onScroll(session);
    for (let i = 0; i < targets.length; i++) {
        targets[i].addEventListener('scroll', ctrl.scrollHandler, { passive: true });
    }
    ctrl.resizeHandler = () => {
        ctrl._cachedViewH = 0;
        ctrl._cachedScroller = null;
        ctrl.scrollerEl = null;
    };
    window.addEventListener('resize', ctrl.resizeHandler, { passive: true });

    if ($) {
        $(listEl).off('inline-drawer-toggle.stWiVirt').on('inline-drawer-toggle.stWiVirt', '.world_entry', /** @this {HTMLElement} */ function () {
            const entryEl = this;
            const uid = entryEl.getAttribute('uid');
            if (uid == null) return;
            requestAnimationFrame(() => {
                if (!entryEl.isConnected || session !== ctrl.sessionId) return;
                const content = /** @type {HTMLElement | null} */ (entryEl.querySelector('.inline-drawer-content'));
                const isOpen = !!(content && content.style.display && content.style.display !== 'none');
                entryEl.classList.toggle('st-wi-open', isOpen);
                if (ctrl.allExpanded) {
                    if (isOpen) ctrl.collapsedUids.delete(uid);
                    else ctrl.collapsedUids.add(uid);
                } else {
                    if (isOpen) ctrl.expandedUids.add(uid);
                    else ctrl.expandedUids.delete(uid);
                }
                const h = Math.round(entryEl.getBoundingClientRect().height);
                if (h > 28) {
                    if (isOpen) ctrl.measuredOpen.set(uid, h);
                    else ctrl.measuredClosed.set(uid, h);
                    ctrl.syncContainerSize(true);
                }
            });
        });
        ctrl.toggleBound = true;
    }

    let isHydratingClick = false;
    ctrl.interactHandler = async (ev) => {
        if (isHydratingClick) return;
        if (ctrl.isDragging || Date.now() < ctrl.suppressClickUntil) return;
        const srcTarget = ev.target instanceof Element ? ev.target : null;
        if (srcTarget?.closest('.drag-handle')) return;
        const row = srcTarget ? srcTarget.closest('.st-wi-dormant') : null;
        if (!row) return;
        let idx = -1;
        for (const [k, v] of ctrl.mountedMap) {
            if (v === row) {
                idx = k;
                break;
            }
        }
        if (idx < 0) return;
        let selector = '.inline-drawer-toggle';
        let mode = 'click';
        if (srcTarget?.closest('.killSwitch')) selector = '.killSwitch';
        else if (srcTarget?.closest('.move_entry_button')) selector = '.move_entry_button';
        else if (srcTarget?.closest('.duplicate_entry_button')) selector = '.duplicate_entry_button';
        else if (srcTarget?.closest('.delete_entry_button')) selector = '.delete_entry_button';
        else if (srcTarget?.closest('textarea[name="comment"]')) { selector = 'textarea[name="comment"]'; mode = 'focus'; }
        else if (srcTarget?.closest('select[name="entryStateSelector"]')) { selector = 'select[name="entryStateSelector"]'; mode = 'picker'; }
        else if (srcTarget?.closest('select[name="position"]')) { selector = 'select[name="position"]'; mode = 'picker'; }
        else if (srcTarget?.closest('input[name="depth"]')) { selector = 'input[name="depth"]'; mode = 'focus'; }
        else if (srcTarget?.closest('input[name="order"]')) { selector = 'input[name="order"]'; mode = 'focus'; }
        else if (srcTarget?.closest('input[name="probability"]')) { selector = 'input[name="probability"]'; mode = 'focus'; }
        else if (!srcTarget?.closest('.inline-drawer-toggle')) {
            if (ev.type === 'pointerdown') return;
        }
        if (mode === 'click' && ev.type !== 'click') return;
        if (mode === 'picker' && ev.type === 'click') return;
        if (mode === 'focus' && ev.type === 'pointerdown') return;
        ev.preventDefault();
        ev.stopPropagation();
        isHydratingClick = true;
        try {
            const realEl = await ctrl.hydrateIndex(idx, session);
            if (realEl && realEl.isConnected) {
                const dest = realEl.querySelector(selector);
                if (dest instanceof HTMLElement) {
                    if (mode === 'focus') dest.focus();
                    else if (mode === 'picker') {
                        dest.focus();
                        try { /** @type {any} */ (dest).showPicker?.(); } catch {}
                    } else {
                        dest.click();
                    }
                }
            }
        } finally {
            isHydratingClick = false;
        }
    };
    listEl.addEventListener('pointerdown', ctrl.interactHandler, true);
    listEl.addEventListener('focusin', ctrl.interactHandler, true);
    listEl.addEventListener('click', ctrl.interactHandler, true);
    ctrl.scheduleHydrateVisible(session);
}

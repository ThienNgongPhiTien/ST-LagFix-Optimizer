// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
/**
 * Computes the visible slice and spacer heights for fixed or variable-height character rows.
 * @param {{ totalItems?: number, scrollTop?: number, viewportHeight?: number, itemHeight?: number, cols?: number, overscanRows?: number, rowHeights?: ArrayLike<number> | null }} [options]
 * @returns {{ startIdx: number, endIdx: number, topPadPx: number, botPadPx: number, totalHeightPx: number, mountedCount: number }}
 */
export function computeCharVirtualWindow({
    totalItems = 0,
    scrollTop = 0,
    viewportHeight = 600,
    itemHeight = 76,
    cols = 1,
    overscanRows = 3,
    rowHeights = null,
} = {}) {
    const total = Math.max(0, Math.floor(Number(totalItems) || 0));
    const safeCols = Math.max(1, Math.floor(Number(cols) || 1));
    const rowH = Math.max(24, Number(itemHeight) || 76);
    const vpH = Math.max(100, Number(viewportHeight) || 600);
    const totalRows = Math.ceil(total / safeCols);
    if (total === 0) {
        return { startIdx: 0, endIdx: -1, topPadPx: 0, botPadPx: 0, totalHeightPx: 0, mountedCount: 0 };
    }
    const clampedScroll = Math.max(0, Number(scrollTop) || 0);

    if (rowHeights && rowHeights.length > 0) {
        const offsets = new Float64Array(totalRows + 1);
        for (let r = 0; r < totalRows; r++) {
            const measured = r < rowHeights.length ? Number(rowHeights[r]) : 0;
            offsets[r + 1] = offsets[r] + (Number.isFinite(measured) && measured >= 20 ? measured : rowH);
        }
        const totalHeightPx = Math.round(offsets[totalRows]);

        let lo = 0;
        let hi = totalRows - 1;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (offsets[mid + 1] <= clampedScroll) lo = mid + 1;
            else hi = mid;
        }
        const firstVisRow = lo;

        const viewEnd = clampedScroll + vpH;
        lo = firstVisRow;
        hi = totalRows - 1;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (offsets[mid + 1] < viewEnd) lo = mid + 1;
            else hi = mid;
        }
        const lastVisRow = lo;

        const startRow = Math.max(0, firstVisRow - overscanRows);
        const endRow = Math.min(totalRows - 1, lastVisRow + overscanRows);
        const startIdx = startRow * safeCols;
        const endIdx = Math.min(total - 1, (endRow + 1) * safeCols - 1);
        const topPadPx = Math.round(offsets[startRow]);
        const botPadPx = Math.max(0, Math.round(offsets[totalRows] - offsets[endRow + 1]));
        return {
            startIdx,
            endIdx,
            topPadPx,
            botPadPx,
            totalHeightPx,
            mountedCount: Math.max(0, endIdx - startIdx + 1),
        };
    }

    const firstVisRow = Math.max(0, Math.floor(clampedScroll / rowH));
    const visibleRows = Math.max(1, Math.ceil(vpH / rowH));
    const startRow = Math.max(0, firstVisRow - overscanRows);
    const endRow = Math.min(totalRows - 1, firstVisRow + visibleRows + overscanRows);
    const startIdx = startRow * safeCols;
    const endIdx = Math.min(total - 1, (endRow + 1) * safeCols - 1);
    const topPadPx = startRow * rowH;
    const botPadPx = Math.max(0, (totalRows - 1 - endRow) * rowH);
    const totalHeightPx = totalRows * rowH;
    return {
        startIdx,
        endIdx,
        topPadPx,
        botPadPx,
        totalHeightPx,
        mountedCount: Math.max(0, endIdx - startIdx + 1),
    };
}

/**
 * @param {number} padPx
 * @param {boolean} isRowFlex
 * @returns {{ display: string, width: string, maxWidth: string, height: string, minHeight: string, flex: string, gridColumn: string, pointerEvents: string }}
 */
export function computeSpacerCss(padPx, isRowFlex) {
    const px = Math.max(0, Math.round(Number(padPx) || 0));
    return {
        display: px > 0 ? 'block' : 'none',
        width: '100%',
        maxWidth: 'none',
        height: `${px}px`,
        minHeight: isRowFlex ? '' : `${px}px`,
        flex: isRowFlex ? '0 0 100%' : '0 0 auto',
        gridColumn: '1 / -1',
        pointerEvents: 'none',
    };
}

/**
 * @param {number[]} values
 * @param {number} [q]
 * @returns {number}
 */
function quantilePositive(values, q = 0.5) {
    if (values.length === 0) return 0;
    const sorted = values.toSorted((a, b) => a - b);
    const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q)));
    return sorted[idx];
}

/**
 * @param {any} val
 * @returns {boolean}
 */
function isDomNode(val) {
    if (!val || typeof val !== 'object') return false;
    if (typeof globalThis.Node === 'function' && val instanceof globalThis.Node) return true;
    return typeof val.nodeType === 'number';
}

/**
 * @param {any} rendered
 * @returns {{ primaryEl: any, nodes: any[] }}
 */
function extractRenderedNodes(rendered) {
    /** @type {any[]} */
    const nodes = [];
    if (!rendered) return { primaryEl: null, nodes };
    if (isDomNode(rendered)) {
        if (rendered.nodeType === 11 && rendered.childNodes) {
            for (let k = 0; k < rendered.childNodes.length; k++) {
                if (isDomNode(rendered.childNodes[k])) nodes.push(rendered.childNodes[k]);
            }
        } else {
            nodes.push(rendered);
        }
    } else if (typeof rendered.length === 'number') {
        for (let k = 0; k < rendered.length; k++) {
            if (isDomNode(rendered[k])) nodes.push(rendered[k]);
        }
    }
    const primaryEl = nodes.find((n) => n.nodeType === 1) || nodes[0] || null;
    return { primaryEl, nodes };
}

/**
 * @param {any} parent
 * @param {any} node
 * @returns {void}
 */
function appendRenderedNode(parent, node) {
    if (!node) return;
    if (isDomNode(node)) {
        parent.appendChild(node);
    } else if (typeof node.length === 'number') {
        for (let k = 0; k < node.length; k++) {
            if (isDomNode(node[k])) parent.appendChild(node[k]);
        }
    }
}

/**
 * @param {Element | null | undefined} el
 * @returns {boolean}
 */
function isGridLayout(el) {
    if (!el || typeof getComputedStyle !== 'function') return false;
    try {
        const display = String(getComputedStyle(el).display || '').trim().toLowerCase();
        return display === 'grid' || display === 'inline-grid';
    } catch {
        return false;
    }
}

/**
 * @param {Element | null | undefined} el
 * @returns {boolean}
 */
function isRowFlexLayout(el) {
    if (typeof document !== 'undefined' && document.body?.classList?.contains('charListGrid')) {
        return true;
    }
    if (isGridLayout(el)) return true;
    if (!el || typeof getComputedStyle !== 'function') return false;
    try {
        return String(getComputedStyle(el).flexDirection || '').startsWith('row');
    } catch {
        return false;
    }
}

/**
 * @param {Element | null | undefined} el
 * @returns {number}
 */
function readContainerRowGap(el) {
    if (!el || typeof getComputedStyle !== 'function') return 0;
    try {
        const raw = Number.parseFloat(getComputedStyle(el).rowGap || '0');
        return Number.isFinite(raw) && raw > 0 && raw <= 48 ? raw : 0;
    } catch {
        return 0;
    }
}

/**
 * @param {Element | null | undefined} el
 * @returns {number}
 */
function readContainerColGap(el) {
    if (!el || typeof getComputedStyle !== 'function') return 5;
    try {
        const raw = Number.parseFloat(getComputedStyle(el).columnGap || '');
        return Number.isFinite(raw) && raw > 0 && raw <= 64 ? raw : 5;
    } catch {
        return 5;
    }
}

/**
 * @param {any} style
 * @param {string} cssProp
 * @param {string} jsProp
 * @param {string} value
 * @returns {void}
 */
function setSpacerProp(style, cssProp, jsProp, value) {
    if (typeof style.setProperty === 'function') {
        style.setProperty(cssProp, value, 'important');
    } else {
        style[jsProp] = value;
    }
}

/**
 * @param {HTMLElement | null | undefined} spacerEl
 * @param {number} padPx
 * @param {boolean} isRowFlex
 * @param {number} [rowGapPx]
 * @returns {void}
 */
export function applySpacerStyle(spacerEl, padPx, isRowFlex, rowGapPx = 0) {
    if (!spacerEl || !spacerEl.style) return;
    const rawPx = Math.max(0, Math.round(Number(padPx) || 0));
    const adjustedPx = rawPx > 0 && rowGapPx > 0 ? Math.max(0, rawPx - Math.round(rowGapPx)) : rawPx;
    const css = computeSpacerCss(adjustedPx, isRowFlex);
    const style = spacerEl.style;
    setSpacerProp(style, 'display', 'display', css.display);
    setSpacerProp(style, 'width', 'width', css.width);
    setSpacerProp(style, 'min-width', 'minWidth', '100%');
    setSpacerProp(style, 'max-width', 'maxWidth', css.maxWidth);
    setSpacerProp(style, 'height', 'height', css.height);
    setSpacerProp(style, 'min-height', 'minHeight', isRowFlex ? '0px' : css.minHeight);
    setSpacerProp(style, 'flex', 'flex', css.flex);
    setSpacerProp(style, 'grid-column', 'gridColumn', css.gridColumn);
    setSpacerProp(style, 'box-sizing', 'boxSizing', 'border-box');
    setSpacerProp(style, 'margin', 'margin', '0');
    setSpacerProp(style, 'padding', 'padding', '0');
    setSpacerProp(style, 'border', 'border', '0');
    setSpacerProp(style, 'pointer-events', 'pointerEvents', css.pointerEvents);
    setSpacerProp(style, 'overflow-anchor', 'overflowAnchor', 'none');
}

/**
 * @param {{ threshold?: number }} [options]
 */
export function createCharListVirtualController({ threshold = 48 } = {}) {
    let active = false;
    /** @type {any[]} */
    let itemsRef = [];
    /** @type {((item: any, idx: number) => any) | null} */
    let renderFn = null;
    /** @type {any} */
    let listElRef = null;
    /** @type {HTMLElement | null} */
    let topSpacer = null;
    /** @type {HTMLElement | null} */
    let botSpacer = null;
    /** @type {any[]} */
    let leadNodes = [];
    /** @type {any[]} */
    let tailNodes = [];
    let colCount = 1;
    let mountedCols = 1;
    let itemHeight = 76;
    let measuredRowGap = 4;
    let containerRowGap = 0;
    /** @type {number[]} */
    let rowHeights = [];
    /** @type {Array<{ idx: number, el: any }>} */
    let mountedElems = [];
    /** @type {Map<number, { primaryEl: any, nodes: any[] }>} */
    let mountedNodeMap = new Map();
    let lastTopPadPx = 0;
    let lastBotPadPx = 0;
    let lastMeasuredWidth = 0;
    /** @type {any} */
    let cachedScrollHost = null;
    let cachedIsRow = false;
    let geomDirty = true;
    let lastWin = { startIdx: 0, endIdx: -1 };
    let rafPending = false;
    let rafGen = 0;
    /** @type {Array<{ el: any, fn: () => void }>} */
    let scrollTargets = [];
    /** @type {Array<{ el: any, type: string, fn: () => void, capture?: boolean }>} */
    let touchTargets = [];
    let touchActive = false;
    let touchStartAt = 0;
    let touchEndAt = 0;
    const isTouchScrolling = () => {
        if (touchActive && touchStartAt > 0 && (Date.now() - touchStartAt) > 15000) {
            touchActive = false;
            touchStartAt = 0;
        }
        return touchActive || (touchEndAt > 0 && (Date.now() - touchEndAt) < 450);
    };
    /** @type {MutationObserver | null} */
    let panelObserver = null;
    /** @type {MutationObserver | null} */
    let bodyObserver = null;
    /** @type {MutationObserver | null} */
    let listClassObserver = null;
    /** @type {ResizeObserver | null} */
    let resizeObserver = null;
    /** @type {Set<any>} */
    const observedResizeTargets = new Set();
    let hiddenCount = 0;
    let pinnedIdx = -1;
    /** @type {any} */
    let pinnedNode = null;
    let pinnedUntil = 0;
    /** @type {string | null} */
    let prevListOverflowAnchor = null;
    let hasListOverflowAnchorOverride = false;
    let lastObservedScrollTop = 0;
    let negCompStreak = 0;
    let negCompWindowStart = 0;
    let negCompHighScrollTop = 0;
    /** @type {string | null} */
    let autoDisabledReason = null;

    const cleanupListeners = () => {
        for (let i = 0; i < scrollTargets.length; i++) {
            const { el, fn } = scrollTargets[i];
            try { el.removeEventListener('scroll', fn); } catch {}
        }
        scrollTargets = [];
        for (let i = 0; i < touchTargets.length; i++) {
            const { el, type, fn, capture } = touchTargets[i];
            try {
                if (capture) el.removeEventListener(type, fn, { capture: true });
                else el.removeEventListener(type, fn);
            } catch {}
        }
        touchTargets = [];
        for (const obs of [panelObserver, bodyObserver, listClassObserver, resizeObserver]) {
            if (obs) {
                try { obs.disconnect(); } catch {}
            }
        }
        panelObserver = null;
        bodyObserver = null;
        listClassObserver = null;
        resizeObserver = null;
        observedResizeTargets.clear();
    };

    const observeResizeTarget = (el) => {
        if (!resizeObserver || !el || observedResizeTargets.has(el)) return;
        observedResizeTargets.add(el);
        try { resizeObserver.observe(el); } catch {}
    };

    const ensureRowHeightsSized = () => {
        const totalRows = Math.ceil(itemsRef.length / Math.max(1, colCount));
        if (rowHeights.length !== totalRows) {
            rowHeights = new Array(totalRows).fill(0);
        }
    };

    const getRowOffset = (targetRow) => {
        const safeCols = Math.max(1, colCount);
        const totalRows = Math.ceil(itemsRef.length / safeCols);
        const limit = Math.max(0, Math.min(totalRows, targetRow));
        let sum = 0;
        for (let r = 0; r < limit; r++) {
            const h = r < rowHeights.length ? rowHeights[r] : 0;
            sum += h >= 20 ? h : itemHeight;
        }
        return Math.round(sum);
    };

    const measureMountedRows = () => {
        if (!active || !listElRef || mountedElems.length === 0) return false;
        const safeCols = Math.max(1, colCount);
        ensureRowHeightsSized();

        /** @type {Map<number, { minTop: number, maxBot: number, count: number }>} */
        const rowBounds = new Map();
        for (let i = 0; i < mountedElems.length; i++) {
            const entry = mountedElems[i];
            const el = entry.el;
            if (!el || typeof el.getBoundingClientRect !== 'function') continue;
            const rect = el.getBoundingClientRect();
            if (!rect || !(rect.height > 20)) continue;
            const top = Number(rect.top) || 0;
            const bot = Number.isFinite(rect.bottom) && rect.bottom > top ? rect.bottom : top + rect.height;
            const row = Math.floor(entry.idx / safeCols);
            const cur = rowBounds.get(row);
            if (!cur) {
                rowBounds.set(row, { minTop: top, maxBot: bot, count: 1 });
            } else {
                if (top < cur.minTop) cur.minTop = top;
                if (bot > cur.maxBot) cur.maxBot = bot;
                cur.count++;
            }
        }
        if (rowBounds.size === 0) return false;

        const rows = Array.from(rowBounds.keys()).toSorted((a, b) => a - b);
        /** @type {number[]} */
        const observedGaps = [];
        for (let i = 0; i < rows.length - 1; i++) {
            const r = rows[i];
            const nextR = rows[i + 1];
            if (nextR !== r + 1) continue;
            const a = rowBounds.get(r);
            const b = rowBounds.get(nextR);
            if (!a || !b) continue;
            const boxH = a.maxBot - a.minTop;
            const stride = b.minTop - a.minTop;
            if (stride >= Math.max(20, boxH * 0.8)) {
                const gap = b.minTop - a.maxBot;
                if (gap >= 0 && gap <= 32) observedGaps.push(gap);
            }
        }
        if (observedGaps.length > 0) {
            measuredRowGap = Math.round(quantilePositive(observedGaps, 0.5));
        }

        let changed = false;
        for (let i = 0; i < rows.length; i++) {
            const r = rows[i];
            if (r < 0 || r >= rowHeights.length) continue;
            const curBounds = rowBounds.get(r);
            if (!curBounds) continue;
            const expectedInRow = Math.min(safeCols, Math.max(1, itemsRef.length - r * safeCols));
            if (safeCols > 1 && curBounds.count < expectedInRow) continue;
            const boxH = curBounds.maxBot - curBounds.minTop;
            const nextBounds = rowBounds.get(r + 1);
            let nextH = 0;
            if (nextBounds) {
                const stride = nextBounds.minTop - curBounds.minTop;
                if (stride >= Math.max(20, boxH * 0.8)) {
                    nextH = Math.round(stride);
                }
            }
            if (nextH < 20) {
                nextH = Math.round(boxH) + measuredRowGap;
            }
            if (nextH >= 20 && rowHeights[r] !== nextH) {
                rowHeights[r] = nextH;
                changed = true;
            }
        }

        if (changed) {
            const positive = rowHeights.filter((h) => h >= 20);
            if (positive.length > 0) {
                const est = Math.round(quantilePositive(positive, 0.5));
                if (est >= 24) itemHeight = est;
            }
        }
        return changed;
    };

    const measureDomColumns = () => {
        if (mountedElems.length < 2) return 0;
        /** @type {{ top: number, height: number } | null} */
        let rowAnchor = null;
        let prevLeft = 0;
        let rowDir = 0;
        let rowCount = 0;
        let rowsSeen = 0;
        let maxRowCount = 0;
        for (let i = 0; i < mountedElems.length; i++) {
            const el = mountedElems[i].el;
            if (!el || typeof el.getBoundingClientRect !== 'function') continue;
            const r = el.getBoundingClientRect();
            if (!r || !(r.height > 20) || !(r.width > 20)) continue;
            const top = Number(r.top);
            const left = Number(r.left);
            if (!Number.isFinite(top) || !Number.isFinite(left)) continue;
            if (!rowAnchor) {
                rowAnchor = { top, height: r.height };
                prevLeft = left;
                rowDir = 0;
                rowCount = 1;
                rowsSeen = 1;
                continue;
            }
            const sameRow = Math.abs(top - rowAnchor.top) <= Math.max(8, rowAnchor.height * 0.45);
            if (sameRow) {
                const dx = left - prevLeft;
                if (Math.abs(dx) > 4) {
                    const sign = dx > 0 ? 1 : -1;
                    if (rowDir === 0 || rowDir === sign) {
                        rowDir = sign;
                        rowCount++;
                        prevLeft = left;
                        if (rowCount > maxRowCount) maxRowCount = rowCount;
                    }
                }
            } else {
                if (rowCount > maxRowCount) maxRowCount = rowCount;
                if (rowsSeen >= 6) break;
                rowAnchor = { top, height: r.height };
                prevLeft = left;
                rowDir = 0;
                rowCount = 1;
                rowsSeen++;
            }
        }
        if (rowCount > maxRowCount) maxRowCount = rowCount;
        return maxRowCount >= 2 ? maxRowCount : 0;
    };

    const detectGeometry = () => {
        if (!listElRef) return;
        const prevIsRow = cachedIsRow;
        const prevCols = colCount;
        cachedIsRow = isRowFlexLayout(listElRef);
        containerRowGap = readContainerRowGap(listElRef);
        if (!cachedIsRow) {
            colCount = 1;
            measuredRowGap = containerRowGap > 0 ? Math.round(containerRowGap) : 1;
        } else {
            measuredRowGap = containerRowGap > 0 ? Math.round(containerRowGap) : 5;
        }
        const firstCard = listElRef.querySelector('.character_select, .group_select, .tag_select, .bogus_folder_select');
        if (!firstCard) return;
        const cw = listElRef.clientWidth || 0;
        const rect = firstCard.getBoundingClientRect();
        if (rect.height > 20 && cw > 60) {
            if (cachedIsRow && rect.width > 20) {
                const domCols = measureDomColumns();
                if (domCols >= 2) {
                    colCount = domCols;
                } else {
                    const colGap = readContainerColGap(listElRef);
                    colCount = Math.max(1, Math.floor((cw + colGap) / Math.max(40, rect.width + colGap)));
                }
            }
            if (prevIsRow !== cachedIsRow || prevCols !== colCount || (lastMeasuredWidth > 0 && Math.abs(cw - lastMeasuredWidth) > 2)) {
                rowHeights = [];
            }
            lastMeasuredWidth = cw;
            ensureRowHeightsSized();
            if (rowHeights.every((h) => h < 20)) {
                itemHeight = Math.round(rect.height) + (containerRowGap > 0 ? Math.round(containerRowGap) : (cachedIsRow ? 5 : 4));
            }
            geomDirty = false;
        }
    };

    const resolveScrollHost = (forceRefresh = false) => {
        if (!forceRefresh && cachedScrollHost && cachedScrollHost.isConnected) {
            return cachedScrollHost;
        }
        cachedScrollHost = findScrollHost();
        observeResizeTarget(cachedScrollHost);
        return cachedScrollHost;
    };

    const findScrollHost = () => {
        if (listElRef && typeof getComputedStyle === 'function') {
            try {
                const listCs = getComputedStyle(listElRef);
                if (listCs.overflowY === 'auto' || listCs.overflowY === 'scroll') {
                    return listElRef;
                }
            } catch {}
        }
        const docBody = typeof document !== 'undefined' ? document.body : null;
        if (typeof getComputedStyle === 'function') {
            let cur = listElRef;
            while (cur && cur !== docBody) {
                const cs = getComputedStyle(cur);
                if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && cur.clientHeight > 60) {
                    return cur;
                }
                cur = cur.parentElement;
            }
        }
        if (typeof document !== 'undefined') {
            return document.getElementById('rm_print_characters_block') || document.getElementById('right-nav-panel') || listElRef;
        }
        return listElRef;
    };

    const measureLeadHeightPx = () => {
        if (leadNodes.length === 0) return 0;
        let sum = 0;
        for (let i = 0; i < leadNodes.length; i++) {
            const n = leadNodes[i];
            if (n && typeof n.getBoundingClientRect === 'function') {
                const r = n.getBoundingClientRect();
                if (r && r.height > 0) sum += r.height;
            }
        }
        return sum;
    };

    const getViewportMetrics = () => {
        const host = resolveScrollHost(false);
        if (!host || !listElRef) return { scrollTop: 0, viewportHeight: 700 };
        if (host === listElRef) {
            const leadH = measureLeadHeightPx();
            return { scrollTop: Math.max(0, (host.scrollTop || 0) - leadH), viewportHeight: host.clientHeight || 700 };
        }
        const hostRect = host.getBoundingClientRect();
        const listRect = listElRef.getBoundingClientRect();
        const leadH = measureLeadHeightPx();
        const relScroll = Math.max(0, hostRect.top - listRect.top - leadH);
        return { scrollTop: relScroll, viewportHeight: host.clientHeight || 700 };
    };

    const findVisibleAnchor = (host, nextStartIdx, nextEndIdx) => {
        if (!host || typeof host.getBoundingClientRect !== 'function' || mountedElems.length === 0) return null;
        const hostRect = host.getBoundingClientRect();
        if (!hostRect || !(hostRect.height > 0)) return null;
        const hostTop = Number(hostRect.top) || 0;
        const hostBot = Number.isFinite(hostRect.bottom) && hostRect.bottom > hostTop ? hostRect.bottom : hostTop + hostRect.height;
        /** @type {{ idx: number, top: number } | null} */
        let fallback = null;
        for (let i = 0; i < mountedElems.length; i++) {
            const { idx, el } = mountedElems[i];
            if (idx < nextStartIdx || idx > nextEndIdx) continue;
            if (!el || typeof el.getBoundingClientRect !== 'function') continue;
            const r = el.getBoundingClientRect();
            if (!r || !(r.height > 20)) continue;
            const top = Number(r.top) || 0;
            const bot = Number.isFinite(r.bottom) && r.bottom > top ? r.bottom : top + r.height;
            if (!fallback) fallback = { idx, top };
            if (bot > hostTop && top < hostBot) {
                return { idx, top };
            }
        }
        return fallback;
    };

    const isSpacerLayoutBroken = (topPadPx) => {
        if (!active || !(topPadPx >= 24) || !topSpacer || !listElRef || mountedElems.length === 0) return false;
        const containerW = listElRef.clientWidth || 0;
        let padH = 0;
        if (typeof getComputedStyle === 'function') {
            try {
                const cs = getComputedStyle(listElRef);
                const pl = Number.parseFloat(cs.paddingLeft || '0');
                const pr = Number.parseFloat(cs.paddingRight || '0');
                if (Number.isFinite(pl) && pl > 0) padH += pl;
                if (Number.isFinite(pr) && pr > 0) padH += pr;
            } catch {}
        }
        const innerW = Math.max(0, containerW - padH);
        if (innerW <= 120 || typeof topSpacer.getBoundingClientRect !== 'function') return false;
        const firstEl = mountedElems[0]?.el;
        if (!firstEl || typeof firstEl.getBoundingClientRect !== 'function') return false;
        const spRect = topSpacer.getBoundingClientRect();
        const firstRect = firstEl.getBoundingClientRect();
        if (!spRect || !firstRect) return false;
        const spH = Number(spRect.height);
        const firstH = Number(firstRect.height);
        if (!Number.isFinite(firstH) || firstH <= 20) return false;
        const expectedSpH = Math.max(0, topPadPx - Math.round(containerRowGap));
        if (expectedSpH >= 48 && (!Number.isFinite(spH) || spH < Math.max(20, expectedSpH * 0.5))) {
            return true;
        }
        if (!Number.isFinite(spH) || spH < 20) return false;
        const spW = Number(spRect.width);
        if (Number.isFinite(spW) && spW > 0 && spW < innerW * 0.85) return true;
        const spBot = Number(spRect.bottom);
        const firstTop = Number(firstRect.top);
        if (Number.isFinite(spBot) && Number.isFinite(firstTop) && firstTop < spBot - 12) return true;
        return false;
    };

    const healIfSpacerBroken = (host, topPadPx) => {
        if (!isSpacerLayoutBroken(topPadPx)) return false;
        const savedScrollTop = host ? (host.scrollTop || 0) : 0;
        materializeAll();
        autoDisabledReason = 'broken_spacer';
        if (host) host.scrollTop = savedScrollTop;
        return true;
    };

    /**
     * @param {any} host
     * @param {{ idx: number, top: number } | null} anchor
     * @param {number} [curScrollTop]
     * @param {boolean} [movedDown]
     * @param {{ incremented: boolean } | null} [frameTracker]
     */
    const compensateAnchorShift = (host, anchor, curScrollTop = 0, movedDown = false, frameTracker = null) => {
        if (!host || !anchor) return { tripped: false, hadNegComp: false };
        let nextEl = null;
        for (let i = 0; i < mountedElems.length; i++) {
            if (mountedElems[i].idx === anchor.idx) {
                nextEl = mountedElems[i].el;
                break;
            }
        }
        if (!nextEl || typeof nextEl.getBoundingClientRect !== 'function') {
            return { tripped: false, hadNegComp: false };
        }
        const afterRect = nextEl.getBoundingClientRect();
        if (!afterRect || !(afterRect.height > 20)) {
            return { tripped: false, hadNegComp: false };
        }
        const delta = (Number(afterRect.top) || 0) - anchor.top;
        if (Math.abs(delta) > 1 && Math.abs(delta) < 5000) {
            if (delta < -8 && (movedDown || negCompStreak > 0)) {
                if (!frameTracker || !frameTracker.incremented) {
                    const now = Date.now();
                    if (negCompStreak === 0 || now - negCompWindowStart > 3000) {
                        negCompStreak = 1;
                        negCompWindowStart = now;
                        negCompHighScrollTop = curScrollTop;
                    } else {
                        negCompStreak++;
                        if (curScrollTop > negCompHighScrollTop) negCompHighScrollTop = curScrollTop;
                    }
                    if (frameTracker) frameTracker.incremented = true;
                }
                if (negCompStreak >= 4) {
                    const savedScrollTop = Number.isFinite(curScrollTop) ? curScrollTop : (host.scrollTop || 0);
                    materializeAll();
                    autoDisabledReason = 'bounce_breaker';
                    host.scrollTop = savedScrollTop;
                    return { tripped: true, hadNegComp: true };
                }
                // Avoid reversing Chromium Android touch momentum mid-gesture.
                if (!(isTouchScrolling() && movedDown)) {
                    host.scrollTop = Math.max(0, (host.scrollTop || 0) + delta);
                }
                return { tripped: false, hadNegComp: true };
            }
            host.scrollTop = Math.max(0, (host.scrollTop || 0) + delta);
        }
        return { tripped: false, hadNegComp: false };
    };

    const commitSlice = (startIdx, endIdx, topPadPx, botPadPx, captureIdx = -1, { forceFresh = false } = {}) => {
        const isRow = geomDirty ? isRowFlexLayout(listElRef) : cachedIsRow;
        const keepPin = pinnedNode && pinnedIdx >= 0 && Date.now() < pinnedUntil;
        if (!keepPin && pinnedNode) {
            pinnedIdx = -1;
            pinnedNode = null;
            pinnedUntil = 0;
        }
        const activeRenderFn = renderFn;
        if (!activeRenderFn) return null;

        const prevStart = lastWin.startIdx;
        const prevEnd = lastWin.endIdx;
        const canIncremental =
            !forceFresh &&
            Boolean(topSpacer && botSpacer) &&
            topSpacer?.parentNode === listElRef &&
            botSpacer?.parentNode === listElRef &&
            typeof listElRef.insertBefore === 'function' &&
            typeof listElRef.removeChild === 'function' &&
            startIdx <= endIdx &&
            prevEnd >= prevStart &&
            startIdx <= prevEnd &&
            endIdx >= prevStart;

        const doc = listElRef?.ownerDocument || (typeof document !== 'undefined' ? document : null);
        let captured = null;
        /** @type {Array<{ idx: number, el: any }>} */
        const nextMounted = [];

        if (canIncremental && topSpacer && botSpacer) {
            applySpacerStyle(topSpacer, topPadPx, isRow, containerRowGap);
            applySpacerStyle(botSpacer, botPadPx, isRow, containerRowGap);

            for (let i = prevStart; i <= prevEnd; i++) {
                if (i >= startIdx && i <= endIdx) continue;
                const entry = mountedNodeMap.get(i);
                if (entry) {
                    for (let k = 0; k < entry.nodes.length; k++) {
                        const n = entry.nodes[k];
                        if (n && n.parentNode === listElRef) {
                            listElRef.removeChild(n);
                        }
                    }
                    mountedNodeMap.delete(i);
                }
            }

            const renderOrPin = (i) => {
                if (keepPin && i === pinnedIdx) {
                    return { primaryEl: pinnedNode, nodes: [pinnedNode] };
                }
                return extractRenderedNodes(activeRenderFn(itemsRef[i], i));
            };

            const preEnd = Math.min(endIdx, prevStart - 1);
            if (startIdx <= preEnd) {
                const preFrag = doc.createDocumentFragment();
                let preHasNodes = false;
                for (let i = startIdx; i <= preEnd; i++) {
                    const entry = renderOrPin(i);
                    mountedNodeMap.set(i, entry);
                    for (let k = 0; k < entry.nodes.length; k++) {
                        preFrag.appendChild(entry.nodes[k]);
                        preHasNodes = true;
                    }
                }
                if (preHasNodes) {
                    let refAfterTop = topSpacer.nextSibling;
                    if (refAfterTop === undefined && Array.isArray(listElRef.childNodes)) {
                        const idxTop = listElRef.childNodes.indexOf(topSpacer);
                        refAfterTop = idxTop >= 0 ? (listElRef.childNodes[idxTop + 1] || null) : null;
                    }
                    listElRef.insertBefore(preFrag, refAfterTop);
                }
            }

            const postStart = Math.max(startIdx, prevEnd + 1);
            if (postStart <= endIdx) {
                const postFrag = doc.createDocumentFragment();
                let postHasNodes = false;
                for (let i = postStart; i <= endIdx; i++) {
                    const entry = renderOrPin(i);
                    mountedNodeMap.set(i, entry);
                    for (let k = 0; k < entry.nodes.length; k++) {
                        postFrag.appendChild(entry.nodes[k]);
                        postHasNodes = true;
                    }
                }
                if (postHasNodes) {
                    listElRef.insertBefore(postFrag, botSpacer);
                }
            }

            for (let i = startIdx; i <= endIdx; i++) {
                const entry = mountedNodeMap.get(i);
                if (entry?.primaryEl) nextMounted.push({ idx: i, el: entry.primaryEl });
                if (i === captureIdx) captured = entry?.primaryEl || null;
            }

            lastWin = { startIdx, endIdx };
            lastTopPadPx = Math.round(topPadPx);
            lastBotPadPx = Math.round(botPadPx);
            mountedElems = nextMounted;
            mountedCols = colCount;
            return captured;
        }

        lastWin = { startIdx, endIdx };
        lastTopPadPx = Math.round(topPadPx);
        lastBotPadPx = Math.round(botPadPx);
        const frag = doc.createDocumentFragment();
        /** @type {Map<number, { primaryEl: any, nodes: any[] }>} */
        const nextNodeMap = new Map();
        for (let i = 0; i < leadNodes.length; i++) {
            if (leadNodes[i]) frag.appendChild(leadNodes[i]);
        }
        if (topSpacer) {
            applySpacerStyle(topSpacer, topPadPx, isRow, containerRowGap);
            frag.appendChild(topSpacer);
        }
        for (let i = startIdx; i <= endIdx; i++) {
            /** @type {{ primaryEl: any, nodes: any[] }} */
            let entry;
            if (keepPin && i === pinnedIdx) {
                entry = { primaryEl: pinnedNode, nodes: [pinnedNode] };
            } else if (!forceFresh && mountedNodeMap.has(i)) {
                entry = /** @type {{ primaryEl: any, nodes: any[] }} */ (mountedNodeMap.get(i));
            } else {
                entry = extractRenderedNodes(activeRenderFn(itemsRef[i], i));
            }
            nextNodeMap.set(i, entry);
            for (let k = 0; k < entry.nodes.length; k++) {
                frag.appendChild(entry.nodes[k]);
            }
            if (entry.primaryEl) nextMounted.push({ idx: i, el: entry.primaryEl });
            if (i === captureIdx) captured = entry.primaryEl;
        }
        if (botSpacer) {
            applySpacerStyle(botSpacer, botPadPx, isRow, containerRowGap);
            frag.appendChild(botSpacer);
        }
        for (let i = 0; i < tailNodes.length; i++) {
            if (tailNodes[i]) frag.appendChild(tailNodes[i]);
        }
        listElRef.replaceChildren(frag);
        mountedNodeMap = nextNodeMap;
        mountedElems = nextMounted;
        mountedCols = colCount;
        return captured;
    };

    const maybeResetNegCompStreak = (curScrollTop) => {
        if (negCompStreak <= 0) return;
        if (curScrollTop > negCompHighScrollTop) {
            negCompHighScrollTop = curScrollTop;
        }
        if ((negCompHighScrollTop - curScrollTop) > 24 || (Date.now() - negCompWindowStart) > 3000) {
            negCompStreak = 0;
            negCompWindowStart = 0;
            negCompHighScrollTop = 0;
        }
    };

    const renderWindow = (force = false, { forceFresh = force } = {}) => {
        if (!active || !listElRef || !renderFn) return;
        if (!listElRef.isConnected) {
            teardown();
            return;
        }
        if (force || geomDirty) {
            detectGeometry();
            resolveScrollHost(force);
        }
        if (mountedCols === colCount && (colCount <= 1 || lastWin.startIdx % colCount === 0)) {
            measureMountedRows();
        }
        const host = resolveScrollHost(false);
        const curScrollTop = host ? (host.scrollTop || 0) : 0;
        const movedDown = curScrollTop > lastObservedScrollTop + 4;
        const negCompFrame = { incremented: false };
        const { scrollTop, viewportHeight } = getViewportMetrics();
        const win = computeCharVirtualWindow({
            totalItems: itemsRef.length,
            scrollTop,
            viewportHeight,
            itemHeight,
            cols: colCount,
            overscanRows: 4,
            rowHeights,
        });
        if (!force && win.startIdx === lastWin.startIdx && win.endIdx === lastWin.endIdx) {
            const padChanged = Math.abs(win.topPadPx - lastTopPadPx) > 1 || Math.abs(win.botPadPx - lastBotPadPx) > 1;
            if (padChanged) {
                const anchor = findVisibleAnchor(host, win.startIdx, win.endIdx);
                const isRow = geomDirty ? isRowFlexLayout(listElRef) : cachedIsRow;
                if (topSpacer) applySpacerStyle(topSpacer, win.topPadPx, isRow, containerRowGap);
                if (botSpacer) applySpacerStyle(botSpacer, win.botPadPx, isRow, containerRowGap);
                lastTopPadPx = win.topPadPx;
                lastBotPadPx = win.botPadPx;
                if (healIfSpacerBroken(host, lastTopPadPx)) return;
                const comp = compensateAnchorShift(host, anchor, curScrollTop, movedDown, negCompFrame);
                if (comp.tripped) return;
                if (!comp.hadNegComp) maybeResetNegCompStreak(curScrollTop);
                lastObservedScrollTop = host ? (host.scrollTop || 0) : curScrollTop;
            } else if (curScrollTop < lastObservedScrollTop) {
                maybeResetNegCompStreak(curScrollTop);
                lastObservedScrollTop = curScrollTop;
            }
            return;
        }
        const anchor = !force ? findVisibleAnchor(host, win.startIdx, win.endIdx) : null;
        commitSlice(win.startIdx, win.endIdx, win.topPadPx, win.botPadPx, -1, { forceFresh });
        if (healIfSpacerBroken(host, lastTopPadPx)) return;
        const comp1 = compensateAnchorShift(host, anchor, curScrollTop, movedDown, negCompFrame);
        if (comp1.tripped) return;
        let hadNegComp = comp1.hadNegComp;
        if (measureMountedRows()) {
            const postAnchor = !force ? findVisibleAnchor(host, lastWin.startIdx, lastWin.endIdx) : null;
            const totalRows = Math.ceil(itemsRef.length / Math.max(1, colCount));
            const startRow = Math.floor(lastWin.startIdx / Math.max(1, colCount));
            const endRow = Math.min(totalRows - 1, Math.floor(lastWin.endIdx / Math.max(1, colCount)));
            const nextTop = getRowOffset(startRow);
            const nextBot = Math.max(0, getRowOffset(totalRows) - getRowOffset(endRow + 1));
            const isRow = geomDirty ? isRowFlexLayout(listElRef) : cachedIsRow;
            if (topSpacer && Math.abs(nextTop - lastTopPadPx) > 1) {
                applySpacerStyle(topSpacer, nextTop, isRow, containerRowGap);
                lastTopPadPx = nextTop;
                if (healIfSpacerBroken(host, lastTopPadPx)) return;
                const comp2 = compensateAnchorShift(host, postAnchor, curScrollTop, movedDown, negCompFrame);
                if (comp2.tripped) return;
                if (comp2.hadNegComp) hadNegComp = true;
            }
            if (botSpacer && Math.abs(nextBot - lastBotPadPx) > 1) {
                applySpacerStyle(botSpacer, nextBot, isRow, containerRowGap);
                lastBotPadPx = nextBot;
            }
        }
        if (!hadNegComp) {
            maybeResetNegCompStreak(curScrollTop);
        }
        lastObservedScrollTop = host ? (host.scrollTop || 0) : curScrollTop;
    };

    const scheduleRender = () => {
        if (rafPending || !active) return;
        rafPending = true;
        const gen = rafGen;
        const fn = () => {
            if (gen !== rafGen) return;
            rafPending = false;
            renderWindow(false);
        };
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(fn);
        else setTimeout(fn, 16);
    };

    const restoreListOverflowAnchor = () => {
        if (hasListOverflowAnchorOverride && listElRef && listElRef.style) {
            if (prevListOverflowAnchor) {
                listElRef.style.overflowAnchor = prevListOverflowAnchor;
            } else if (typeof listElRef.style.removeProperty === 'function') {
                listElRef.style.removeProperty('overflow-anchor');
            } else {
                listElRef.style.overflowAnchor = '';
            }
        }
        prevListOverflowAnchor = null;
        hasListOverflowAnchorOverride = false;
    };

    const teardown = () => {
        active = false;
        rafGen++;
        rafPending = false;
        cleanupListeners();
        restoreListOverflowAnchor();
        itemsRef = [];
        renderFn = null;
        leadNodes = [];
        tailNodes = [];
        topSpacer = null;
        botSpacer = null;
        colCount = 1;
        cachedIsRow = false;
        rowHeights = [];
        mountedElems = [];
        mountedNodeMap.clear();
        mountedCols = 1;
        lastTopPadPx = 0;
        lastBotPadPx = 0;
        lastMeasuredWidth = 0;
        cachedScrollHost = null;
        geomDirty = true;
        pinnedIdx = -1;
        pinnedNode = null;
        pinnedUntil = 0;
        lastObservedScrollTop = 0;
        negCompStreak = 0;
        negCompWindowStart = 0;
        negCompHighScrollTop = 0;
        touchActive = false;
        touchStartAt = 0;
        touchEndAt = 0;
        autoDisabledReason = null;
        lastWin = { startIdx: 0, endIdx: -1 };
    };

    const materializeAll = () => {
        if (!active || !listElRef || !renderFn) return false;
        const doc = listElRef?.ownerDocument || (typeof document !== 'undefined' ? document : null);
        const frag = doc.createDocumentFragment();
        for (let i = 0; i < leadNodes.length; i++) frag.appendChild(leadNodes[i]);
        for (let i = 0; i < itemsRef.length; i++) {
            appendRenderedNode(frag, renderFn(itemsRef[i], i));
        }
        for (let i = 0; i < tailNodes.length; i++) frag.appendChild(tailNodes[i]);
        listElRef.replaceChildren(frag);
        teardown();
        return true;
    };

    const scrollToItemIndex = (idx, { highlightMs = 0 } = {}) => {
        if (!active || idx < 0 || idx >= itemsRef.length || !listElRef || !renderFn) return null;
        detectGeometry();
        if (mountedCols === colCount && (colCount <= 1 || lastWin.startIdx % colCount === 0)) {
            measureMountedRows();
        }
        const safeCols = Math.max(1, colCount);
        const totalRows = Math.ceil(itemsRef.length / safeCols);
        const row = Math.floor(idx / safeCols);
        const targetTop = getRowOffset(row);
        /** @type {{ startIdx: number, endIdx: number, topPadPx: number, botPadPx: number }} */
        let win = computeCharVirtualWindow({
            totalItems: itemsRef.length,
            scrollTop: targetTop,
            viewportHeight: getViewportMetrics().viewportHeight,
            itemHeight,
            cols: safeCols,
            overscanRows: 4,
            rowHeights,
        });
        if (idx < win.startIdx || idx > win.endIdx) {
            const startRow = Math.max(0, row - 2);
            const endRow = Math.min(totalRows - 1, row + 4);
            win = {
                startIdx: startRow * safeCols,
                endIdx: Math.min(itemsRef.length - 1, (endRow + 1) * safeCols - 1),
                topPadPx: getRowOffset(startRow),
                botPadPx: Math.max(0, getRowOffset(totalRows) - getRowOffset(endRow + 1)),
            };
        }
        pinnedIdx = -1;
        pinnedNode = null;
        pinnedUntil = 0;
        const targetEl = commitSlice(win.startIdx, win.endIdx, win.topPadPx, win.botPadPx, idx);
        measureMountedRows();
        const host = findScrollHost();
        if (host) host.scrollTop = targetTop;
        if (highlightMs > 0 && targetEl) {
            pinnedIdx = idx;
            pinnedNode = targetEl;
            pinnedUntil = Date.now() + highlightMs + 400;
        }
        if (
            targetEl &&
            host &&
            typeof targetEl.getBoundingClientRect === 'function' &&
            typeof host.getBoundingClientRect === 'function'
        ) {
            const cr = targetEl.getBoundingClientRect();
            const hr = host.getBoundingClientRect();
            if (cr.height > 0 && hr.height > 0) {
                const delta = cr.top - hr.top;
                if (Math.abs(delta) > 2) host.scrollTop = Math.max(0, host.scrollTop + delta);
            }
        }
        lastObservedScrollTop = host ? (host.scrollTop || 0) : 0;
        negCompStreak = 0;
        return targetEl;
    };

    const api = {
        mount(listEl, items, renderItemFn, { leadElements = [], tailElements = [], displayCount = 0 } = {}) {
            teardown();
            if (!listEl || !Array.isArray(items)) return { active: false, mounted: 0 };
            listElRef = listEl;
            hiddenCount = 0;
            const safeLeads = Array.isArray(leadElements) ? leadElements.filter(Boolean) : [];
            const safeTails = Array.isArray(tailElements) ? tailElements.filter(Boolean) : [];

            if (
                items.length <= threshold ||
                globalThis.__ST_V9_DISABLE_CHARLIST_VIRT__ === true ||
                globalThis.__ST_V9_COMPAT_MODE__ === true ||
                listEl.classList?.contains('group_overlay_mode_select')
            ) {
                const doc = listEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
                const frag = doc.createDocumentFragment();
                for (let i = 0; i < safeLeads.length; i++) frag.appendChild(safeLeads[i]);
                for (let i = 0; i < items.length; i++) {
                    appendRenderedNode(frag, renderItemFn(items[i], i));
                }
                for (let i = 0; i < safeTails.length; i++) frag.appendChild(safeTails[i]);
                listEl.replaceChildren(frag);
                return { active: false, mounted: items.length, total: items.length };
            }

            active = true;
            itemsRef = items;
            renderFn = renderItemFn;
            leadNodes = safeLeads;
            tailNodes = safeTails;
            hiddenCount = displayCount;

            if (listEl.style) {
                prevListOverflowAnchor = listEl.style.overflowAnchor ?? null;
                hasListOverflowAnchorOverride = true;
                listEl.style.overflowAnchor = 'none';
            }

            const isRow = isRowFlexLayout(listEl);
            containerRowGap = readContainerRowGap(listEl);
            const doc = listEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
            const nextTopSpacer = doc.createElement('div');
            nextTopSpacer.className = 'st-v9-char-spacer-top';
            applySpacerStyle(nextTopSpacer, 0, isRow, containerRowGap);
            topSpacer = nextTopSpacer;
            const nextBotSpacer = doc.createElement('div');
            nextBotSpacer.className = 'st-v9-char-spacer-bot';
            applySpacerStyle(nextBotSpacer, 0, isRow, containerRowGap);
            botSpacer = nextBotSpacer;

            const firstEnd = Math.min(items.length - 1, 27);
            commitSlice(0, firstEnd, 0, 0);

            detectGeometry();
            measureMountedRows();
            renderWindow(true, { forceFresh: false });

            const rightPanel = typeof document !== 'undefined' ? document.getElementById('right-nav-panel') : null;
            const scrollHost = resolveScrollHost(true);
            const candidates = Array.from(new Set([listEl, scrollHost, rightPanel].filter(Boolean)));
            const onTouchStart = () => {
                touchActive = true;
                touchStartAt = Date.now();
                touchEndAt = 0;
            };
            const onTouchEnd = () => {
                touchActive = false;
                touchStartAt = 0;
                touchEndAt = Date.now();
            };
            const onWindowTouchEnd = () => {
                if (!touchActive) return;
                touchActive = false;
                touchStartAt = 0;
                touchEndAt = Date.now();
            };
            for (const c of candidates) {
                const fn = () => scheduleRender();
                c.addEventListener('scroll', fn, { passive: true });
                scrollTargets.push({ el: c, fn });
                c.addEventListener('touchstart', onTouchStart, { passive: true });
                touchTargets.push({ el: c, type: 'touchstart', fn: onTouchStart });
                c.addEventListener('touchend', onTouchEnd, { passive: true });
                touchTargets.push({ el: c, type: 'touchend', fn: onTouchEnd });
                c.addEventListener('touchcancel', onTouchEnd, { passive: true });
                touchTargets.push({ el: c, type: 'touchcancel', fn: onTouchEnd });
            }
            if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
                window.addEventListener('touchend', onWindowTouchEnd, { passive: true, capture: true });
                touchTargets.push({ el: window, type: 'touchend', fn: onWindowTouchEnd, capture: true });
                window.addEventListener('touchcancel', onWindowTouchEnd, { passive: true, capture: true });
                touchTargets.push({ el: window, type: 'touchcancel', fn: onWindowTouchEnd, capture: true });
            }
            if (rightPanel && typeof MutationObserver !== 'undefined') {
                let wasPanelClosed = rightPanel.classList.contains('closedDrawer');
                panelObserver = new MutationObserver(() => {
                    const isClosed = rightPanel.classList.contains('closedDrawer');
                    if (wasPanelClosed && !isClosed) {
                        const gen = rafGen;
                        setTimeout(() => {
                            if (gen === rafGen && active) renderWindow(true);
                        }, 20);
                    }
                    wasPanelClosed = isClosed;
                });
                panelObserver.observe(rightPanel, { attributes: true, attributeFilter: ['class'] });
            }
            if (typeof document !== 'undefined' && document.body && typeof MutationObserver !== 'undefined') {
                let lastRowLayout = isRowFlexLayout(listEl);
                bodyObserver = new MutationObserver(() => {
                    const nextRowLayout = isRowFlexLayout(listEl);
                    if (nextRowLayout === lastRowLayout) return;
                    lastRowLayout = nextRowLayout;
                    rowHeights = [];
                    geomDirty = true;
                    renderWindow(true);
                });
                bodyObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
            }
            if (typeof MutationObserver !== 'undefined') {
                listClassObserver = new MutationObserver(() => {
                    if (listEl.classList?.contains('group_overlay_mode_select')) {
                        materializeAll();
                    }
                });
                listClassObserver.observe(listEl, { attributes: true, attributeFilter: ['class'] });
            }
            if (typeof ResizeObserver !== 'undefined') {
                let lastObservedWidth = listEl.clientWidth || 0;
                let lastObservedVisible = (listEl.clientHeight || 0) > 60;
                let lastHostHeight = (scrollHost && scrollHost.clientHeight) || 0;
                resizeObserver = new ResizeObserver(() => {
                    const nextW = listEl.clientWidth || 0;
                    const nextVisible = (listEl.clientHeight || 0) > 60;
                    const widthChanged = nextW > 60 && Math.abs(nextW - lastObservedWidth) > 18;
                    const becameVisible = !lastObservedVisible && nextVisible;
                    const host = resolveScrollHost(becameVisible);
                    const nextHostH = (host && host.clientHeight) || 0;
                    const hostHeightChanged = nextHostH > 60 && lastHostHeight > 60 && Math.abs(nextHostH - lastHostHeight) > 8;
                    lastObservedVisible = nextVisible;
                    if (nextHostH > 60) lastHostHeight = nextHostH;
                    if (widthChanged) {
                        lastObservedWidth = nextW;
                        rowHeights = [];
                        geomDirty = true;
                        if (nextVisible) renderWindow(true, { forceFresh: false });
                    } else if (becameVisible) {
                        if (nextW > 60) lastObservedWidth = nextW;
                        geomDirty = true;
                        renderWindow(true);
                    } else if (hostHeightChanged && nextVisible) {
                        renderWindow(false);
                    }
                });
                observeResizeTarget(listEl);
                observeResizeTarget(scrollHost);
                observeResizeTarget(rightPanel);
            }

            return api.getStats();
        },
        materializeAll,
        isActive: () => active,
        scrollToIndex: (idx, opts) => scrollToItemIndex(idx, opts),
        scrollToChid(chid, opts) {
            if (!active) return null;
            const idx = itemsRef.findIndex((it) => String(it?.id) === String(chid));
            return scrollToItemIndex(idx, opts);
        },
        scrollToAvatar(avatarFileName, opts) {
            if (!active || !avatarFileName) return null;
            const idx = itemsRef.findIndex(
                (it) => it?.type === 'character' && typeof it?.item?.avatar === 'string' && it.item.avatar.startsWith(avatarFileName),
            );
            return scrollToItemIndex(idx, opts);
        },
        scrollToGroupId(groupId, opts) {
            if (!active || groupId === undefined || groupId === null) return null;
            const idx = itemsRef.findIndex((it) => it?.type === 'group' && String(it?.item?.id) === String(groupId));
            return scrollToItemIndex(idx, opts);
        },
        teardown,
        getStats: () => ({
            active,
            total: active ? itemsRef.length : 0,
            mounted: active ? (lastWin.endIdx >= lastWin.startIdx ? lastWin.endIdx - lastWin.startIdx + 1 : 0) : 0,
            cols: colCount,
            itemHeight,
            measuredRows: rowHeights.filter((h) => h >= 20).length,
            displayCount: hiddenCount,
            winStart: lastWin.startIdx,
            winEnd: lastWin.endIdx,
            autoDisabledReason,
        }),
    };

    if (typeof globalThis !== 'undefined') {
        globalThis.__ST_V9_CHARLIST_VIRT__ = api;
    }
    return api;
}

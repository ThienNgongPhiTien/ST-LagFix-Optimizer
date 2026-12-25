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
 * @returns {{ display: string, width: string, height: string, minHeight: string, flex: string, pointerEvents: string }}
 */
export function computeSpacerCss(padPx, isRowFlex) {
    const px = Math.max(0, Math.round(Number(padPx) || 0));
    return {
        display: px > 0 ? 'block' : 'none',
        width: '100%',
        height: `${px}px`,
        minHeight: isRowFlex ? '' : `${px}px`,
        flex: isRowFlex ? '0 0 100%' : '0 0 auto',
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
 * @param {any} node
 * @returns {any}
 */
function resolvePrimaryElement(node) {
    if (!node) return null;
    if (isDomNode(node)) return node;
    if (typeof node.length === 'number') {
        for (let k = 0; k < node.length; k++) {
            if (isDomNode(node[k])) return node[k];
        }
    }
    return null;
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
function isRowFlexLayout(el) {
    if (typeof document !== 'undefined' && document.body?.classList?.contains('charListGrid')) {
        return true;
    }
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
 * @param {HTMLElement | null | undefined} spacerEl
 * @param {number} padPx
 * @param {boolean} isRowFlex
 * @param {number} [rowGapPx]
 * @returns {void}
 */
function applySpacerStyle(spacerEl, padPx, isRowFlex, rowGapPx = 0) {
    if (!spacerEl || !spacerEl.style) return;
    const rawPx = Math.max(0, Math.round(Number(padPx) || 0));
    const adjustedPx = rawPx > 0 && rowGapPx > 0 ? Math.max(0, rawPx - Math.round(rowGapPx)) : rawPx;
    const css = computeSpacerCss(adjustedPx, isRowFlex);
    spacerEl.style.display = css.display;
    spacerEl.style.width = css.width;
    spacerEl.style.height = css.height;
    spacerEl.style.minHeight = css.minHeight;
    spacerEl.style.flex = css.flex;
    spacerEl.style.pointerEvents = css.pointerEvents;
    spacerEl.style.overflowAnchor = 'none';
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

    const cleanupListeners = () => {
        for (let i = 0; i < scrollTargets.length; i++) {
            const { el, fn } = scrollTargets[i];
            try { el.removeEventListener('scroll', fn); } catch {}
        }
        scrollTargets = [];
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
                const est = Math.round(quantilePositive(positive, 0.4));
                if (est >= 24) itemHeight = est;
            }
        }
        return changed;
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
        const firstCard = listElRef.querySelector('.character_select, .group_select, .tag_select');
        if (!firstCard) return;
        const cw = listElRef.clientWidth || 0;
        const rect = firstCard.getBoundingClientRect();
        if (rect.height > 20 && cw > 60) {
            if (cachedIsRow && rect.width > 20) {
                colCount = Math.max(1, Math.floor((cw + 5) / Math.max(40, rect.width + 5)));
            }
            if (prevIsRow !== cachedIsRow || prevCols !== colCount || (lastMeasuredWidth > 0 && Math.abs(cw - lastMeasuredWidth) > 2)) {
                rowHeights = [];
            }
            lastMeasuredWidth = cw;
            ensureRowHeightsSized();
            if (rowHeights.every((h) => h < 20)) {
                itemHeight = Math.round(rect.height) + (cachedIsRow ? 5 : 4);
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

    const compensateAnchorShift = (host, anchor) => {
        if (!host || !anchor) return;
        let nextEl = null;
        for (let i = 0; i < mountedElems.length; i++) {
            if (mountedElems[i].idx === anchor.idx) {
                nextEl = mountedElems[i].el;
                break;
            }
        }
        if (!nextEl || typeof nextEl.getBoundingClientRect !== 'function') return;
        const afterRect = nextEl.getBoundingClientRect();
        if (!afterRect || !(afterRect.height > 20)) return;
        const delta = (Number(afterRect.top) || 0) - anchor.top;
        if (Math.abs(delta) > 1 && Math.abs(delta) < 5000) {
            host.scrollTop = Math.max(0, (host.scrollTop || 0) + delta);
        }
    };

    const commitSlice = (startIdx, endIdx, topPadPx, botPadPx, captureIdx = -1) => {
        const isRow = geomDirty ? isRowFlexLayout(listElRef) : cachedIsRow;
        const keepPin = pinnedNode && pinnedIdx >= 0 && Date.now() < pinnedUntil;
        if (!keepPin && pinnedNode) {
            pinnedIdx = -1;
            pinnedNode = null;
            pinnedUntil = 0;
        }
        lastWin = { startIdx, endIdx };
        lastTopPadPx = Math.round(topPadPx);
        lastBotPadPx = Math.round(botPadPx);
        const doc = listElRef?.ownerDocument || (typeof document !== 'undefined' ? document : null);
        const frag = doc.createDocumentFragment();
        let captured = null;
        /** @type {Array<{ idx: number, el: any }>} */
        const nextMounted = [];
        for (let i = 0; i < leadNodes.length; i++) {
            if (leadNodes[i]) frag.appendChild(leadNodes[i]);
        }
        if (topSpacer) {
            applySpacerStyle(topSpacer, topPadPx, isRow, containerRowGap);
            frag.appendChild(topSpacer);
        }
        const activeRenderFn = renderFn;
        if (!activeRenderFn) return null;
        for (let i = startIdx; i <= endIdx; i++) {
            if (keepPin && i === pinnedIdx) {
                frag.appendChild(pinnedNode);
                nextMounted.push({ idx: i, el: pinnedNode });
                if (i === captureIdx) captured = pinnedNode;
            } else {
                const rendered = activeRenderFn(itemsRef[i], i);
                const primaryEl = resolvePrimaryElement(rendered);
                appendRenderedNode(frag, rendered);
                if (primaryEl) nextMounted.push({ idx: i, el: primaryEl });
                if (i === captureIdx) captured = primaryEl;
            }
        }
        if (botSpacer) {
            applySpacerStyle(botSpacer, botPadPx, isRow, containerRowGap);
            frag.appendChild(botSpacer);
        }
        for (let i = 0; i < tailNodes.length; i++) {
            if (tailNodes[i]) frag.appendChild(tailNodes[i]);
        }
        listElRef.replaceChildren(frag);
        mountedElems = nextMounted;
        mountedCols = colCount;
        return captured;
    };

    const renderWindow = (force = false) => {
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
                compensateAnchorShift(host, anchor);
            }
            return;
        }
        const anchor = !force ? findVisibleAnchor(host, win.startIdx, win.endIdx) : null;
        commitSlice(win.startIdx, win.endIdx, win.topPadPx, win.botPadPx);
        compensateAnchorShift(host, anchor);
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
                compensateAnchorShift(host, postAnchor);
            }
            if (botSpacer && Math.abs(nextBot - lastBotPadPx) > 1) {
                applySpacerStyle(botSpacer, nextBot, isRow, containerRowGap);
                lastBotPadPx = nextBot;
            }
        }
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

    const teardown = () => {
        active = false;
        rafGen++;
        rafPending = false;
        cleanupListeners();
        itemsRef = [];
        renderFn = null;
        leadNodes = [];
        tailNodes = [];
        topSpacer = null;
        botSpacer = null;
        rowHeights = [];
        mountedElems = [];
        mountedCols = 1;
        lastTopPadPx = 0;
        lastBotPadPx = 0;
        lastMeasuredWidth = 0;
        cachedScrollHost = null;
        geomDirty = true;
        pinnedIdx = -1;
        pinnedNode = null;
        pinnedUntil = 0;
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
                listEl.classList?.contains('group_overlay_mode_select')
            ) {
                const frag = document.createDocumentFragment();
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
            renderWindow(true);

            const rightPanel = typeof document !== 'undefined' ? document.getElementById('right-nav-panel') : null;
            const scrollHost = resolveScrollHost(true);
            const candidates = Array.from(new Set([listEl, scrollHost, rightPanel].filter(Boolean)));
            for (const c of candidates) {
                const fn = () => scheduleRender();
                c.addEventListener('scroll', fn, { passive: true });
                scrollTargets.push({ el: c, fn });
            }
            if (rightPanel && typeof MutationObserver !== 'undefined') {
                panelObserver = new MutationObserver(() => {
                    if (!rightPanel.classList.contains('closedDrawer')) {
                        setTimeout(() => renderWindow(true), 20);
                    }
                });
                panelObserver.observe(rightPanel, { attributes: true, attributeFilter: ['class', 'style'] });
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
                    const widthChanged = nextW > 60 && Math.abs(nextW - lastObservedWidth) > 2;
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
                        if (nextVisible) renderWindow(true);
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
        }),
    };

    if (typeof globalThis !== 'undefined') {
        globalThis.__ST_V9_CHARLIST_VIRT__ = api;
    }
    return api;
}

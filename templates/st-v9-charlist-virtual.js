// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
/**
 * @param {{ totalItems?: number, scrollTop?: number, viewportHeight?: number, itemHeight?: number, cols?: number, overscanRows?: number }} [options]
 * @returns {{ startIdx: number, endIdx: number, topPadPx: number, botPadPx: number, totalHeightPx: number, mountedCount: number }}
 */
export function computeCharVirtualWindow({
    totalItems = 0,
    scrollTop = 0,
    viewportHeight = 600,
    itemHeight = 76,
    cols = 1,
    overscanRows = 3,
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
 * @param {HTMLElement | null | undefined} spacerEl
 * @param {number} padPx
 * @param {boolean} isRowFlex
 * @returns {void}
 */
function applySpacerStyle(spacerEl, padPx, isRowFlex) {
    if (!spacerEl || !spacerEl.style) return;
    const css = computeSpacerCss(padPx, isRowFlex);
    spacerEl.style.display = css.display;
    spacerEl.style.width = css.width;
    spacerEl.style.height = css.height;
    spacerEl.style.minHeight = css.minHeight;
    spacerEl.style.flex = css.flex;
    spacerEl.style.pointerEvents = css.pointerEvents;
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
    let itemHeight = 76;
    /** @type {any} */
    let cachedScrollHost = null;
    let cachedIsRow = false;
    let geomDirty = true;
    let lastWin = { startIdx: 0, endIdx: -1 };
    let rafPending = false;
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
    };

    const isDomNode = (val) => {
        if (!val || typeof val !== 'object') return false;
        if (typeof globalThis.Node === 'function' && val instanceof globalThis.Node) return true;
        return typeof val.nodeType === 'number';
    };

    const resolvePrimaryElement = (node) => {
        if (!node) return null;
        if (isDomNode(node)) return node;
        if (typeof node.length === 'number') {
            for (let k = 0; k < node.length; k++) {
                if (isDomNode(node[k])) return node[k];
            }
        }
        return null;
    };

    const appendRenderedNode = (parent, node) => {
        if (!node) return;
        if (isDomNode(node)) {
            parent.appendChild(node);
        } else if (typeof node.length === 'number') {
            for (let k = 0; k < node.length; k++) {
                if (isDomNode(node[k])) parent.appendChild(node[k]);
            }
        }
    };

    const detectGeometry = () => {
        if (!listElRef) return;
        cachedIsRow = isRowFlexLayout(listElRef);
        if (!cachedIsRow) colCount = 1;
        const firstCard = listElRef.querySelector('.character_select, .group_select, .tag_select');
        if (!firstCard) return;
        const cw = listElRef.clientWidth || 0;
        const rect = firstCard.getBoundingClientRect();
        if (rect.height > 20 && cw > 60) {
            itemHeight = Math.round(rect.height) + (cachedIsRow ? 5 : 4);
            if (cachedIsRow && rect.width > 20) {
                colCount = Math.max(1, Math.floor((cw + 5) / Math.max(40, rect.width + 5)));
            }
            geomDirty = false;
        }
    };

    const resolveScrollHost = (forceRefresh = false) => {
        if (!forceRefresh && cachedScrollHost && cachedScrollHost.isConnected) {
            return cachedScrollHost;
        }
        cachedScrollHost = findScrollHost();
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

    const getViewportMetrics = () => {
        const host = resolveScrollHost(false);
        if (!host || !listElRef) return { scrollTop: 0, viewportHeight: 700 };
        if (host === listElRef) {
            return { scrollTop: host.scrollTop || 0, viewportHeight: host.clientHeight || 700 };
        }
        const hostRect = host.getBoundingClientRect();
        const listRect = listElRef.getBoundingClientRect();
        const relScroll = Math.max(0, hostRect.top - listRect.top);
        return { scrollTop: relScroll, viewportHeight: host.clientHeight || 700 };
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
        const doc = listElRef?.ownerDocument || (typeof document !== 'undefined' ? document : null);
        const frag = doc.createDocumentFragment();
        let captured = null;
        for (let i = 0; i < leadNodes.length; i++) {
            if (leadNodes[i]) frag.appendChild(leadNodes[i]);
        }
        if (topSpacer) {
            applySpacerStyle(topSpacer, topPadPx, isRow);
            frag.appendChild(topSpacer);
        }
        const activeRenderFn = renderFn;
        if (!activeRenderFn) return null;
        for (let i = startIdx; i <= endIdx; i++) {
            if (keepPin && i === pinnedIdx) {
                frag.appendChild(pinnedNode);
                if (i === captureIdx) captured = pinnedNode;
            } else {
                const rendered = activeRenderFn(itemsRef[i], i);
                appendRenderedNode(frag, rendered);
                if (i === captureIdx) captured = resolvePrimaryElement(rendered);
            }
        }
        if (botSpacer) {
            applySpacerStyle(botSpacer, botPadPx, isRow);
            frag.appendChild(botSpacer);
        }
        for (let i = 0; i < tailNodes.length; i++) {
            if (tailNodes[i]) frag.appendChild(tailNodes[i]);
        }
        listElRef.replaceChildren(frag);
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
        const { scrollTop, viewportHeight } = getViewportMetrics();
        const win = computeCharVirtualWindow({
            totalItems: itemsRef.length,
            scrollTop,
            viewportHeight,
            itemHeight,
            cols: colCount,
            overscanRows: 4,
        });
        if (!force && win.startIdx === lastWin.startIdx && win.endIdx === lastWin.endIdx) return;
        commitSlice(win.startIdx, win.endIdx, win.topPadPx, win.botPadPx);
    };

    const scheduleRender = () => {
        if (rafPending || !active) return;
        rafPending = true;
        const fn = () => {
            rafPending = false;
            renderWindow(false);
        };
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(fn);
        else setTimeout(fn, 16);
    };

    const teardown = () => {
        active = false;
        cleanupListeners();
        itemsRef = [];
        renderFn = null;
        leadNodes = [];
        tailNodes = [];
        topSpacer = null;
        botSpacer = null;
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
        const safeCols = Math.max(1, colCount);
        const totalRows = Math.ceil(itemsRef.length / safeCols);
        const row = Math.floor(idx / safeCols);
        const targetTop = row * itemHeight;
        /** @type {{ startIdx: number, endIdx: number, topPadPx: number, botPadPx: number }} */
        let win = computeCharVirtualWindow({
            totalItems: itemsRef.length,
            scrollTop: targetTop,
            viewportHeight: getViewportMetrics().viewportHeight,
            itemHeight,
            cols: safeCols,
            overscanRows: 4,
        });
        if (idx < win.startIdx || idx > win.endIdx) {
            const startRow = Math.max(0, row - 2);
            const endRow = Math.min(totalRows - 1, row + 4);
            win = {
                startIdx: startRow * safeCols,
                endIdx: Math.min(itemsRef.length - 1, (endRow + 1) * safeCols - 1),
                topPadPx: startRow * itemHeight,
                botPadPx: Math.max(0, (totalRows - 1 - endRow) * itemHeight),
            };
        }
        pinnedIdx = -1;
        pinnedNode = null;
        pinnedUntil = 0;
        const targetEl = commitSlice(win.startIdx, win.endIdx, win.topPadPx, win.botPadPx, idx);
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
            const doc = listEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
            const nextTopSpacer = doc.createElement('div');
            nextTopSpacer.className = 'st-v9-char-spacer-top';
            applySpacerStyle(nextTopSpacer, 0, isRow);
            topSpacer = nextTopSpacer;
            const nextBotSpacer = doc.createElement('div');
            nextBotSpacer.className = 'st-v9-char-spacer-bot';
            applySpacerStyle(nextBotSpacer, 0, isRow);
            botSpacer = nextBotSpacer;

            const firstEnd = Math.min(items.length - 1, 27);
            commitSlice(0, firstEnd, 0, 0);

            detectGeometry();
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
                    geomDirty = true;
                    detectGeometry();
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
                resizeObserver = new ResizeObserver(() => {
                    geomDirty = true;
                    if (listEl.clientHeight > 60) renderWindow(true);
                });
                resizeObserver.observe(listEl);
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

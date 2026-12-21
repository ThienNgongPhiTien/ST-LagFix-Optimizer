// ST-LagFix v12.0.0 Sidecar: Reusable World Info Virtualizer Core (real ESM module)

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

// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
/**
 * @param {{
 *   getSelection?: () => Selection | null,
 *   isSwitching?: () => boolean,
 *   now?: () => number,
 *   cooldownMs?: number,
 *   dragCoalesceMs?: number,
 *   scheduleTimer?: (fn: () => void, ms: number) => any,
 *   cancelTimer?: (id: any) => void,
 * }} [options]
 */
export function createSelectionChangeThrottle({
    getSelection,
    isSwitching,
    now = () => Date.now(),
    cooldownMs = 250,
    dragCoalesceMs = 32,
    scheduleTimer = (fn, ms) => setTimeout(fn, ms),
    cancelTimer = (id) => clearTimeout(id),
} = {}) {
    let lastCollapsedAt = -Infinity;
    let wasActive = false;
    let lastDragAt = -Infinity;
    /** @type {any} */
    let dragTimer = null;
    const stats = {
        totalEvents: 0,
        passedActive: 0,
        passedClear: 0,
        suppressedCollapsed: 0,
        coalescedDrag: 0,
    };

    const readCollapsed = () => {
        try {
            const sel = typeof getSelection === 'function' ? getSelection() : null;
            return !sel || sel.isCollapsed !== false || sel.rangeCount === 0;
        } catch {
            return true;
        }
    };

    return {
        /**
         * @template {Function} T
         * @param {T} fn
         * @returns {T}
         */
        wrap(fn) {
            if (typeof fn !== 'function') return fn;
            /**
             * @this {any}
             * @param {Event} ev
             */
            const wrapped = function stV9SelectionWrapper(ev) {
                stats.totalEvents++;
                if (typeof globalThis !== 'undefined' && globalThis.__ST_V9_DISABLE_SELECTION_GUARD__ === true) {
                    return fn.call(this, ev);
                }
                const switching = typeof isSwitching === 'function' ? Boolean(isSwitching()) : false;
                if (switching && !wasActive) {
                    stats.suppressedCollapsed++;
                    return undefined;
                }
                const collapsed = readCollapsed();
                const ts = now();

                if (!collapsed) {
                    if (dragTimer !== null) {
                        cancelTimer(dragTimer);
                        dragTimer = null;
                    }
                    if (!wasActive || ts - lastDragAt >= dragCoalesceMs) {
                        wasActive = true;
                        lastDragAt = ts;
                        stats.passedActive++;
                        return fn.call(this, ev);
                    }
                    stats.coalescedDrag++;
                    const ctx = this;
                    dragTimer = scheduleTimer(() => {
                        dragTimer = null;
                        if (!readCollapsed()) {
                            wasActive = true;
                            lastDragAt = now();
                            stats.passedActive++;
                            fn.call(ctx, ev);
                        }
                    }, dragCoalesceMs);
                    return undefined;
                }

                if (dragTimer !== null) {
                    cancelTimer(dragTimer);
                    dragTimer = null;
                }

                if (wasActive) {
                    wasActive = false;
                    lastCollapsedAt = ts;
                    stats.passedClear++;
                    return fn.call(this, ev);
                }

                if (switching || ts - lastCollapsedAt < cooldownMs) {
                    stats.suppressedCollapsed++;
                    return undefined;
                }

                lastCollapsedAt = ts;
                stats.passedClear++;
                return fn.call(this, ev);
            };
            return /** @type {any} */ (wrapped);
        },
        getStats: () => ({ ...stats }),
    };
}

let installed = false;

/**
 * @returns {boolean}
 */
export function installV9SelectionGuard() {
    if (typeof document === 'undefined' || installed) return false;
    installed = true;
    if (globalThis.__ST_V9_DISABLE_SELECTION_GUARD__ === true) return false;

    const docProto = typeof Document !== 'undefined' ? Document.prototype : null;
    if (!docProto || typeof docProto.addEventListener !== 'function') return false;

    const origAdd = docProto.addEventListener;
    const origRemove = docProto.removeEventListener;
    const listenerMap = new WeakMap();
    const aggregate = globalThis.__ST_V9_SELECTION_GUARD_STATS__ ||= {
        listenersWrapped: 0,
        totalEvents: 0,
        passedActive: 0,
        passedClear: 0,
        suppressedCollapsed: 0,
        coalescedDrag: 0,
    };

    /**
     * @param {(ev: Event) => any} listener
     * @returns {(ev: Event) => any}
     */
    const wrapForListener = (listener) => {
        const throttle = createSelectionChangeThrottle({
            getSelection: () => (typeof window !== 'undefined' && window.getSelection ? window.getSelection() : null),
            isSwitching: () => Boolean(globalThis.__ST_V9_CHAT_SWITCHING__),
            now: () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()),
            cooldownMs: 250,
            dragCoalesceMs: 32,
        });
        const inner = throttle.wrap(listener);
        aggregate.listenersWrapped++;
        let prev = { totalEvents: 0, passedActive: 0, passedClear: 0, suppressedCollapsed: 0, coalescedDrag: 0 };
        /**
         * @this {any}
         * @param {Event} ev
         */
        return function stV9SelectionAggregateWrapper(ev) {
            const ret = inner.call(this, ev);
            const cur = throttle.getStats();
            aggregate.totalEvents += cur.totalEvents - prev.totalEvents;
            aggregate.passedActive += cur.passedActive - prev.passedActive;
            aggregate.passedClear += cur.passedClear - prev.passedClear;
            aggregate.suppressedCollapsed += cur.suppressedCollapsed - prev.suppressedCollapsed;
            aggregate.coalescedDrag += cur.coalescedDrag - prev.coalescedDrag;
            prev = cur;
            return ret;
        };
    };

    docProto.addEventListener = function (type, listener, options) {
        if (type === 'selectionchange' && typeof listener === 'function') {
            let wrapped = listenerMap.get(listener);
            if (!wrapped) {
                wrapped = wrapForListener(listener);
                listenerMap.set(listener, wrapped);
            }
            return origAdd.call(this, type, wrapped, options);
        }
        return origAdd.call(this, type, listener, options);
    };

    docProto.removeEventListener = function (type, listener, options) {
        if (type === 'selectionchange' && typeof listener === 'function') {
            const wrapped = listenerMap.get(listener);
            if (wrapped) {
                return origRemove.call(this, type, wrapped, options);
            }
        }
        return origRemove.call(this, type, listener, options);
    };

    return true;
}

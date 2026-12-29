// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */

const COALESCE_WINDOW_MS = 100;
const COALESCE_WINDOW_BUSY_MS = 180;
const INPUT_BYPASS_MS = 300;
const DNA_DEBOUNCE_MS = 120;
const DISCLAIMER_COOLDOWN_MS = 1500;
const RUNAWAY_GAP_MS = 8;
const RUNAWAY_STREAK_LIMIT = 16;
const RUNAWAY_COOLDOWN_MS = 1500;

/** @returns {MutationRecord[]} */
function emptyTakeRecords() {
    return [];
}
const INTERACTIVE_POINTER_SELECTOR = 'button, a, input, textarea, select, label, [role="button"], .menu_button, .mes_button, .drawer-toggle';
const INTERACTIVE_TAGS = new Set(['BUTTON', 'A', 'INPUT', 'TEXTAREA', 'SELECT', 'LABEL']);
const INTERACTIVE_CLASSES = ['menu_button', 'mes_button', 'drawer-toggle'];

/**
 * @param {any} node
 * @returns {boolean}
 */
function matchesInteractiveNode(node) {
    if (!node || typeof node !== 'object') return false;
    if (typeof node.matches === 'function') {
        try {
            if (node.matches(INTERACTIVE_POINTER_SELECTOR)) return true;
        } catch {}
    }
    const tag = typeof node.tagName === 'string' ? node.tagName.toUpperCase() : '';
    if (INTERACTIVE_TAGS.has(tag)) return true;
    const role = typeof node.getAttribute === 'function' ? node.getAttribute('role') : node.role;
    if (typeof role === 'string' && role.toLowerCase() === 'button') return true;
    if (node.classList && typeof node.classList.contains === 'function') {
        for (let i = 0; i < INTERACTIVE_CLASSES.length; i++) {
            if (node.classList.contains(INTERACTIVE_CLASSES[i])) return true;
        }
    } else if (typeof node.className === 'string' && node.className) {
        for (let i = 0; i < INTERACTIVE_CLASSES.length; i++) {
            if (new RegExp(`(?:^|\\s)${INTERACTIVE_CLASSES[i]}(?:\\s|$)`).test(node.className)) return true;
        }
    }
    return false;
}

/**
 * Returns true when the pointer target (or an ancestor) is an interactive control rather than a reading/scroll surface.
 * @param {any} target
 * @returns {boolean}
 */
export function isInteractivePointerTarget(target) {
    if (!target || typeof target !== 'object') return false;
    const el = (target.nodeType === 3 || (target.nodeType !== undefined && target.nodeType !== 1))
        ? target.parentElement
        : target;
    if (!el || typeof el !== 'object') return false;
    if (typeof el.closest === 'function') {
        try {
            if (el.closest(INTERACTIVE_POINTER_SELECTOR)) return true;
        } catch {}
    }
    let cur = el;
    let depth = 0;
    while (cur && typeof cur === 'object' && depth++ < 32) {
        if (matchesInteractiveNode(cur)) return true;
        cur = cur.parentElement;
    }
    return false;
}

/**
 * Returns the coalescing delay in ms (180ms during Ultra thin tier or active scroll, 100ms otherwise).
 * @param {Record<string, any> | null} [win]
 * @returns {number}
 */
export function getCoalesceWindowMs(win = null) {
    const ultra = globalThis.__ST_IOS_THIN_TIER__ === 'ultra' || win?.__ST_IOS_THIN_TIER__ === 'ultra';
    const scrolling = globalThis.__ST_IS_SCROLLING__ === true || win?.__ST_IS_SCROLLING__ === true;
    return (ultra || scrolling) ? COALESCE_WINDOW_BUSY_MS : COALESCE_WINDOW_MS;
}

/**
 * @returns {{ destroy: () => void, flushNow: () => void, getStats: () => { coalesced: number, flushed: number, droppedDetachedAdded: number, preservedRemoved: number, loopBreaks: number } }}
 */
function createNoopHandle() {
    return {
        destroy() {},
        flushNow() {},
        getStats: () => ({ coalesced: 0, flushed: 0, droppedDetachedAdded: 0, preservedRemoved: 0, loopBreaks: 0 }),
    };
}

/**
 * @param {any} node
 * @returns {boolean}
 */
function hasBubbleNode(node) {
    if (!node || typeof node !== 'object') return false;
    if (typeof Element !== 'undefined' && !(node instanceof Element)) return false;
    if (node.classList?.contains?.('st-chatu8-click-trigger-bubble')) return true;
    const mayHaveChildren = typeof node.childElementCount === 'number' ? node.childElementCount > 0 : true;
    return Boolean(mayHaveChildren && node.querySelector?.('.st-chatu8-click-trigger-bubble'));
}

/**
 * @param {any} node
 * @returns {boolean}
 */
function isDirectUrgentNode(node) {
    if (!node || typeof node !== 'object' || node.nodeType !== 1) return false;
    const tag = typeof node.tagName === 'string' ? node.tagName.toUpperCase() : '';
    return tag === 'IFRAME' || tag === 'SCRIPT' || node.id === 'curEditTextarea';
}

/**
 * @param {any} node
 * @returns {boolean}
 */
function isUrgentNode(node) {
    if (isDirectUrgentNode(node)) return true;
    if (!node || typeof node !== 'object' || node.nodeType !== 1) return false;
    if (typeof node.childElementCount === 'number' && node.childElementCount === 0) return false;
    if (typeof node.querySelector === 'function') {
        return Boolean(node.querySelector('iframe, script, #curEditTextarea'));
    }
    return false;
}

/**
 * @param {any[]} records
 * @returns {boolean}
 */
function hasUrgentMutation(records) {
    for (let i = 0; i < records.length; i++) {
        const rec = records[i];
        if (!rec) continue;
        if (isDirectUrgentNode(rec.target)) return true;
        const added = rec.addedNodes;
        if (added) {
            for (let j = 0; j < added.length; j++) {
                if (isUrgentNode(added[j])) return true;
            }
        }
        const removed = rec.removedNodes;
        if (removed) {
            for (let j = 0; j < removed.length; j++) {
                if (isUrgentNode(removed[j])) return true;
            }
        }
    }
    return false;
}

/**
 * @param {any} target
 * @param {any} doc
 * @returns {boolean}
 */
function isBroadRootTarget(target, doc) {
    if (!target || typeof target !== 'object') return false;
    if (doc && (target === doc || target === doc.documentElement || target === doc.body)) {
        return true;
    }
    return target.id === 'chat';
}

/**
 * @param {any} target
 * @param {MutationObserverInit | undefined} options
 * @param {any} doc
 * @returns {boolean}
 */
function shouldCoalesceObserve(target, options, doc) {
    if (!options || options.subtree !== true) return false;
    if (/** @type {any} */ (options).__stBypassCoalescer === true) return false;
    if (!isBroadRootTarget(target, doc)) return false;
    if ((options.attributes === true || options.characterData === true) && options.childList !== true) {
        return false;
    }
    return options.childList === true || (options.attributes !== true && options.characterData !== true);
}

/**
 * @param {string} src
 * @returns {boolean}
 */
function isSelfManagedObserverSource(src) {
    return src.includes('_stRossObserverV14')
        || src.includes('__ST_STREAM_ACTIVE__')
        || src.includes('__ST_OBSERVER_BYPASS__')
        || src.includes('st-speedboost');
}

/**
 * @param {any[]} arr
 * @returns {NodeList}
 */
function toNodeListLike(arr) {
    Object.defineProperty(arr, 'item', {
        value: (/** @type {number} */ idx) => (idx >= 0 && idx < arr.length ? arr[idx] : null),
        enumerable: false,
        configurable: true,
    });
    return /** @type {NodeList} */ (/** @type {unknown} */ (arr));
}

/**
 * @param {any[]} records
 * @param {{ droppedDetachedAdded: number, preservedRemoved: number }} stats
 * @returns {MutationRecord[]}
 */
function sanitizeBatchRecords(records, stats) {
    /** @type {Set<any>} */
    const seenAdded = new Set();
    /** @type {MutationRecord[]} */
    const out = [];

    for (let i = 0; i < records.length; i++) {
        const rec = records[i];
        if (!rec) continue;
        if (rec.type !== 'childList') {
            out.push(rec);
            continue;
        }
        const rawAdded = rec.addedNodes || [];
        const rawRemoved = rec.removedNodes || [];
        /** @type {any[]} */
        const keptAdded = [];
        for (let j = 0; j < rawAdded.length; j++) {
            const node = rawAdded[j];
            if (node && node.isConnected === false) {
                stats.droppedDetachedAdded++;
                continue;
            }
            if (seenAdded.has(node)) {
                continue;
            }
            seenAdded.add(node);
            keptAdded.push(node);
        }

        /** @type {any[]} */
        const keptRemoved = [];
        for (let j = 0; j < rawRemoved.length; j++) {
            keptRemoved.push(rawRemoved[j]);
        }
        stats.preservedRemoved += keptRemoved.length;

        if (keptAdded.length === 0 && keptRemoved.length === 0) continue;

        out.push(/** @type {MutationRecord} */ (/** @type {unknown} */ ({
            type: rec.type,
            target: rec.target,
            addedNodes: toNodeListLike(keptAdded),
            removedNodes: toNodeListLike(keptRemoved),
            previousSibling: rec.previousSibling ?? null,
            nextSibling: rec.nextSibling ?? null,
            attributeName: rec.attributeName ?? null,
            attributeNamespace: rec.attributeNamespace ?? null,
            oldValue: rec.oldValue ?? null,
        })));
    }

    return out;
}

/**
 * Installs a MutationObserver coalescer for third-party broad subtree observers during streaming/scrolling.
 * Preserves st-chatu8-dna filtering, preserves all removedNodes, drops detached addedNodes,
 * flushes urgently on critical mounts/input/settled hooks, and stays disabled in v9CompatMode.
 * @param {(Window & typeof globalThis & Record<string, any>) | null} [win]
 * @param {Record<string, any> | null} [prefs]
 */
export function installObserverCoalescer(win = (typeof window !== 'undefined' ? window : null), prefs = null) {
    if (!win || typeof win.MutationObserver !== 'function') {
        return createNoopHandle();
    }

    const isCompatDisabled = () => (
        prefs?.v9CompatMode === true
        || win.__ST_V9_COMPAT_MODE__ === true
        || globalThis.__ST_V9_COMPAT_MODE__ === true
    );
    const existing = win.__ST_OBSERVER_COALESCER_V14__;
    if (isCompatDisabled()) {
        if (existing && typeof existing.destroy === 'function') existing.destroy();
        return createNoopHandle();
    }
    if (existing && existing.installed) {
        return existing;
    }

    const OrigMO = win.MutationObserver;
    const doc = win.document || (typeof document !== 'undefined' ? document : null);
    const fnToStr = Function.prototype.toString;
    const scheduleTimeout = typeof win.setTimeout === 'function' ? win.setTimeout.bind(win) : setTimeout;
    const cancelTimeout = typeof win.clearTimeout === 'function' ? win.clearTimeout.bind(win) : clearTimeout;
    const now = () => (typeof win.performance?.now === 'function' ? win.performance.now() : Date.now());

    const stats = {
        coalesced: 0,
        flushed: 0,
        droppedDetachedAdded: 0,
        preservedRemoved: 0,
        loopBreaks: 0,
    };

    let destroyed = false;
    let inputBypassUntil = 0;

    /** @type {Set<{ flush: () => void }>} */
    const activeObservers = new Set();
    /** @type {Set<() => void>} */
    const dnaCancelTimers = new Set();

    const isScrolling = () => Boolean(
        win.__ST_IS_SCROLLING__ === true
        || globalThis.__ST_IS_SCROLLING__ === true,
    );

    const isExternalStreamDomCompat = () => Boolean(
        win.__ST_STREAM_EXTERNAL_DOM_COMPAT__ === true
        || globalThis.__ST_STREAM_EXTERNAL_DOM_COMPAT__ === true,
    );

    const isBusy = () => {
        if (isScrolling()) return true;
        return Boolean(
            (win.__ST_STREAM_ACTIVE__ || globalThis.__ST_STREAM_ACTIVE__)
            && !isExternalStreamDomCompat(),
        );
    };

    const isInputBypassActive = () => !isScrolling() && now() < inputBypassUntil;

    const flushAll = () => {
        for (const entry of activeObservers) {
            try {
                entry.flush();
            } catch {}
        }
    };

    /** @param {any} [ev] */
    const onPointerDown = (ev) => {
        if (isScrolling() || !isInteractivePointerTarget(ev?.target)) return;
        inputBypassUntil = now() + INPUT_BYPASS_MS;
        flushAll();
    };

    const onKeyDown = () => {
        inputBypassUntil = now() + INPUT_BYPASS_MS;
        flushAll();
    };

    const onTouchMove = () => {
        inputBypassUntil = 0;
    };

    if (doc && typeof doc.addEventListener === 'function') {
        doc.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
        doc.addEventListener('keydown', onKeyDown, { capture: true, passive: true });
        doc.addEventListener('touchmove', onTouchMove, { capture: true, passive: true });
    }

    /** @type {Set<Set<() => void>>} */
    const hookSets = new Set();
    try {
        const ws = (win.__ST_STREAM_SETTLED_HOOKS__ ||= new Set());
        ws.add(flushAll);
        hookSets.add(ws);
    } catch {
        if (typeof globalThis !== 'undefined') {
            const gs = (globalThis.__ST_STREAM_SETTLED_HOOKS__ ||= new Set());
            gs.add(flushAll);
            hookSets.add(gs);
        }
    }

    /**
     * @param {MutationCallback} cb
     */
    const GuardedMO = function MutationObserver(cb) {
        if (typeof cb !== 'function') {
            return new OrigMO(cb);
        }

        let src = '';
        try { src = fnToStr.call(cb); } catch {}

        // _stDnaObsFixV905: filter & debounce st-chatu8-dna's global DOM observer
        if (src.includes('st-chatu8-click-trigger-bubble') && src.includes('ensureClickTriggerDnaButton')) {
            /** @type {any} */
            let dnaTimer = null;
            const cancelDnaTimer = () => {
                if (dnaTimer !== null) {
                    cancelTimeout(dnaTimer);
                    dnaTimer = null;
                }
            };
            dnaCancelTimers.add(cancelDnaTimer);
            /**
             * @this {any}
             * @param {MutationRecord[]} mutations
             * @param {globalThis.MutationObserver} observer
             */
            const dnaCb = function (mutations, observer) {
                let found = false;
                for (let i = 0; i < mutations.length && !found; i++) {
                    const added = mutations[i].addedNodes;
                    for (let j = 0; j < added.length; j++) {
                        if (hasBubbleNode(added[j])) { found = true; break; }
                    }
                }
                if (!found) return;
                cancelDnaTimer();
                dnaTimer = scheduleTimeout(() => {
                    dnaTimer = null;
                    if (!destroyed) cb.call(this, mutations, observer);
                }, DNA_DEBOUNCE_MS);
            };
            const dnaInst = new OrigMO(dnaCb);
            const origDisconnect = dnaInst.disconnect.bind(dnaInst);
            dnaInst.disconnect = function () {
                cancelDnaTimer();
                dnaCancelTimers.delete(cancelDnaTimer);
                return origDisconnect();
            };
            return dnaInst;
        }

        if (src.includes('st-chatu8-disclaimer') && src.includes('injectProtectedDisclaimer')) {
            let inCb = false;
            let cooldownUntil = 0;
            /** @type {() => MutationRecord[]} */
            let origTakeRecords = emptyTakeRecords;
            /**
             * @this {any}
             * @param {MutationRecord[]} mutations
             * @param {globalThis.MutationObserver} observer
             */
            const guardedCb = function (mutations, observer) {
                if (destroyed || isCompatDisabled()) {
                    cb.call(this, mutations, observer);
                    return;
                }
                const t = now();
                if (inCb || (cooldownUntil > 0 && t < cooldownUntil)) {
                    try { origTakeRecords(); } catch {}
                    stats.loopBreaks++;
                    return;
                }
                inCb = true;
                cooldownUntil = t + DISCLAIMER_COOLDOWN_MS;
                try {
                    cb.call(this, mutations, observer);
                } finally {
                    inCb = false;
                    try {
                        const selfRecs = origTakeRecords();
                        if (Array.isArray(selfRecs) && selfRecs.length > 0) stats.loopBreaks++;
                    } catch {}
                }
            };
            const guardedInst = new OrigMO(guardedCb);
            origTakeRecords = guardedInst.takeRecords.bind(guardedInst);
            const origDisconnect = guardedInst.disconnect.bind(guardedInst);
            guardedInst.disconnect = function () {
                inCb = false;
                cooldownUntil = 0;
                return origDisconnect();
            };
            return guardedInst;
        }

        if (/** @type {any} */ (cb).__stBypassCoalescer === true || isSelfManagedObserverSource(src)) {
            return new OrigMO(cb);
        }

        /** @type {Map<any, boolean>} */
        const targetModes = new Map();
        const canCoalesceAllTargets = () => {
            if (targetModes.size === 0) return false;
            for (const qualifies of targetModes.values()) {
                if (!qualifies) return false;
            }
            return true;
        };
        /** @type {any[]} */
        let pendingRecords = [];
        /** @type {any} */
        let batchTimer = null;
        /** @type {globalThis.MutationObserver | null} */
        let instRef = null;
        let inCb = false;
        let rapidStreak = 0;
        let lastCbAt = -Infinity;
        let cooldownUntil = 0;
        let warnedLoop = false;
        /** @type {() => MutationRecord[]} */
        let origTakeRecords = emptyTakeRecords;

        const clearTimer = () => {
            if (batchTimer !== null) {
                cancelTimeout(batchTimer);
                batchTimer = null;
            }
        };

        const breakLoop = () => {
            pendingRecords = [];
            clearTimer();
            try { origTakeRecords(); } catch {}
            stats.loopBreaks++;
        };

        const shouldBlockRunaway = () => {
            const t = now();
            if (inCb || (cooldownUntil > 0 && t < cooldownUntil)) {
                breakLoop();
                return true;
            }
            if ((t - lastCbAt) < RUNAWAY_GAP_MS) {
                rapidStreak++;
            } else {
                rapidStreak = 1;
            }
            lastCbAt = t;
            if (rapidStreak >= RUNAWAY_STREAK_LIMIT) {
                cooldownUntil = t + RUNAWAY_COOLDOWN_MS;
                rapidStreak = 0;
                breakLoop();
                if (!warnedLoop) {
                    warnedLoop = true;
                    try { console.warn('[ST-SpeedBoost] Broke runaway MutationObserver microtask loop (cooldown 1500ms).'); } catch {}
                }
                return true;
            }
            return false;
        };

        const flush = () => {
            clearTimer();
            if (pendingRecords.length === 0) return;
            const rawBatch = pendingRecords;
            pendingRecords = [];
            const sanitized = sanitizeBatchRecords(rawBatch, stats);
            if (sanitized.length === 0) return;
            stats.flushed++;
            inCb = true;
            try {
                cb.call(instRef, sanitized, /** @type {globalThis.MutationObserver} */ (instRef));
            } finally {
                inCb = false;
            }
        };

        const entry = { flush };

        /**
         * @this {any}
         * @param {MutationRecord[]} mutations
         * @param {globalThis.MutationObserver} observer
         */
        const wrappedCb = function (mutations, observer) {
            instRef = observer;
            if (isCompatDisabled()) {
                if (pendingRecords.length > 0) {
                    flush();
                }
                cb.call(this, mutations, observer);
                return;
            }
            if (destroyed) {
                if (pendingRecords.length > 0) {
                    pendingRecords.push(...mutations);
                    flush();
                    return;
                }
                cb.call(this, mutations, observer);
                return;
            }
            const t = now();
            if (inCb || (cooldownUntil > 0 && t < cooldownUntil)) {
                breakLoop();
                return;
            }
            if (!canCoalesceAllTargets() || !isBusy() || isInputBypassActive()) {
                if (shouldBlockRunaway()) return;
                if (pendingRecords.length > 0) {
                    pendingRecords.push(...mutations);
                    flush();
                    return;
                }
                inCb = true;
                try {
                    cb.call(this, mutations, observer);
                } finally {
                    inCb = false;
                }
                return;
            }

            if (hasUrgentMutation(mutations)) {
                if (shouldBlockRunaway()) return;
                pendingRecords.push(...mutations);
                flush();
                return;
            }

            pendingRecords.push(...mutations);
            stats.coalesced += mutations.length;
            if (batchTimer === null) {
                batchTimer = scheduleTimeout(flush, getCoalesceWindowMs(win));
            }
        };

        const inst = new OrigMO(wrappedCb);
        instRef = inst;

        const origObserve = inst.observe.bind(inst);
        const origDisconnect = inst.disconnect.bind(inst);
        origTakeRecords = inst.takeRecords.bind(inst);

        inst.observe = function (target, options) {
            targetModes.set(target, shouldCoalesceObserve(target, options, doc));
            if (canCoalesceAllTargets()) {
                activeObservers.add(entry);
            } else {
                activeObservers.delete(entry);
                if (pendingRecords.length > 0) flush();
            }
            return origObserve(target, options);
        };

        inst.takeRecords = function () {
            const nativeRecords = origTakeRecords();
            if (pendingRecords.length === 0) return nativeRecords;
            clearTimer();
            const combined = pendingRecords.concat(nativeRecords);
            pendingRecords = [];
            const sanitized = sanitizeBatchRecords(combined, stats);
            if (sanitized.length > 0) stats.flushed++;
            return sanitized;
        };

        inst.disconnect = function () {
            clearTimer();
            pendingRecords = [];
            targetModes.clear();
            activeObservers.delete(entry);
            inCb = false;
            rapidStreak = 0;
            lastCbAt = -Infinity;
            cooldownUntil = 0;
            return origDisconnect();
        };

        return inst;
    };

    GuardedMO.prototype = OrigMO.prototype;
    try { Object.setPrototypeOf(GuardedMO, OrigMO); } catch {}
    win.MutationObserver = /** @type {any} */ (GuardedMO);

    const api = {
        installed: true,
        flushNow: flushAll,
        getStats: () => ({ ...stats }),
        destroy() {
            if (destroyed) return;
            destroyed = true;
            for (const cancelDna of dnaCancelTimers) {
                cancelDna();
            }
            dnaCancelTimers.clear();
            flushAll();
            activeObservers.clear();
            if (doc && typeof doc.removeEventListener === 'function') {
                doc.removeEventListener('pointerdown', onPointerDown, { capture: true });
                doc.removeEventListener('keydown', onKeyDown, { capture: true });
                doc.removeEventListener('touchmove', onTouchMove, { capture: true });
            }
            for (const hs of hookSets) {
                hs.delete(flushAll);
            }
            hookSets.clear();
            if (win.MutationObserver === /** @type {any} */ (GuardedMO)) {
                win.MutationObserver = OrigMO;
            }
            if (win.__ST_OBSERVER_COALESCER_V14__ === api) {
                delete win.__ST_OBSERVER_COALESCER_V14__;
            }
        },
    };
    win.__ST_OBSERVER_COALESCER_V14__ = api;
    return api;
}

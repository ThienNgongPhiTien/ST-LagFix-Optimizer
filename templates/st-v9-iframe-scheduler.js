// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
const VIBRANT_STORAGE_KEY = 'st_v9_vibrant_cache_v1';
const SWATCH_NAMES = ['Vibrant', 'Muted', 'DarkVibrant', 'DarkMuted', 'LightVibrant', 'LightMuted'];

function clampByte(n) {
    const v = Math.round(Number(n) || 0);
    return v < 0 ? 0 : (v > 255 ? 255 : v);
}

function rgbToHex(rgb) {
    return `#${((1 << 24) + (clampByte(rgb[0]) << 16) + (clampByte(rgb[1]) << 8) + clampByte(rgb[2])).toString(16).slice(1)}`;
}

function rgbToHsl(rgb) {
    const r = clampByte(rgb[0]) / 255;
    const g = clampByte(rgb[1]) / 255;
    const b = clampByte(rgb[2]) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    let h = 0;
    let s = 0;
    if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
        else if (max === g) h = (b - r) / d + 2;
        else h = (r - g) / d + 4;
        h /= 6;
    }
    return [h, s, l];
}

/**
 * @param {any} img
 * @param {number} [colorCount]
 * @param {number} [quality]
 * @returns {string | null}
 */
export function buildVibrantCacheKey(img, colorCount = 64, quality = 5) {
    if (!img || typeof img !== 'object') return null;
    let src = String(img.currentSrc || img.src || '').trim();
    if (!src || src.startsWith('data:')) return null;
    if (/^https?:\/\//i.test(src) && typeof location !== 'undefined' && location?.origin && src.startsWith(location.origin)) {
        src = src.slice(location.origin.length);
    }
    const w = Number(img.naturalWidth || img.width || 0);
    const h = Number(img.naturalHeight || img.height || 0);
    return `${src}|${w}x${h}|c=${Number(colorCount) || 64}|q=${Number(quality) || 5}`;
}

/**
 * @param {Record<string, any> | null | undefined} swatchesObj
 * @returns {Record<string, { rgb: number[], pop: number }> | null}
 */
export function serializeSwatches(swatchesObj) {
    if (!swatchesObj || typeof swatchesObj !== 'object') return null;
    /** @type {Record<string, { rgb: number[], pop: number }>} */
    const out = {};
    let count = 0;
    for (let i = 0; i < SWATCH_NAMES.length; i++) {
        const name = SWATCH_NAMES[i];
        const sw = swatchesObj[name];
        if (!sw || typeof sw.getRgb !== 'function') continue;
        const rgb = sw.getRgb();
        if (!Array.isArray(rgb) || rgb.length < 3) continue;
        out[name] = {
            rgb: [clampByte(rgb[0]), clampByte(rgb[1]), clampByte(rgb[2])],
            pop: typeof sw.getPopulation === 'function' ? Number(sw.getPopulation() || 0) : 1,
        };
        count++;
    }
    return count > 0 ? out : null;
}

/**
 * @param {Record<string, { rgb: number[], pop?: number }> | null | undefined} serialized
 * @returns {Record<string, any>}
 */
export function hydrateSwatches(serialized) {
    /** @type {Record<string, any>} */
    const out = {};
    if (!serialized || typeof serialized !== 'object') return out;
    for (let i = 0; i < SWATCH_NAMES.length; i++) {
        const name = SWATCH_NAMES[i];
        const rec = serialized[name];
        if (!rec || !Array.isArray(rec.rgb) || rec.rgb.length < 3) continue;
        const rgb = [clampByte(rec.rgb[0]), clampByte(rec.rgb[1]), clampByte(rec.rgb[2])];
        const pop = Number(rec.pop || 0);
        const yiq = (299 * rgb[0] + 587 * rgb[1] + 114 * rgb[2]) / 1000;
        /** @type {string | null} */
        let hexCache = null;
        /** @type {number[] | null} */
        let hslCache = null;
        out[name] = {
            rgb,
            population: pop,
            getRgb: () => rgb.slice(),
            getHex: () => (hexCache ||= rgbToHex(rgb)),
            getHsl: () => (hslCache ||= rgbToHsl(rgb)).slice(),
            getPopulation: () => pop,
            getTitleTextColor: () => (yiq < 200 ? '#fff' : '#000'),
            getBodyTextColor: () => (yiq < 150 ? '#fff' : '#000'),
        };
    }
    return out;
}

/**
 * @param {Storage | null} [storage]
 * @param {number} [maxEntries]
 */
export function createVibrantCacheStore(storage = null, maxEntries = 256) {
    /** @type {Map<string, any>} */
    const mem = new Map();
    /** @type {ReturnType<typeof setTimeout> | null} */
    let persistTimer = null;

    const loadFromStorage = () => {
        if (!storage || typeof storage.getItem !== 'function') return;
        try {
            const raw = storage.getItem(VIBRANT_STORAGE_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object') return;
            for (const [k, v] of Object.entries(parsed)) {
                if (mem.size >= maxEntries) break;
                if (k && v && typeof v === 'object') mem.set(k, v);
            }
        } catch {}
    };

    const flushStorage = () => {
        persistTimer = null;
        if (!storage || typeof storage.setItem !== 'function') return;
        try {
            /** @type {Record<string, any>} */
            const obj = {};
            for (const [k, v] of mem) obj[k] = v;
            storage.setItem(VIBRANT_STORAGE_KEY, JSON.stringify(obj));
        } catch {}
    };

    const schedulePersist = () => {
        if (!storage || persistTimer !== null) return;
        persistTimer = setTimeout(flushStorage, 400);
    };

    loadFromStorage();

    return {
        /**
         * @param {string} key
         * @returns {any}
         */
        get(key) {
            if (!key || !mem.has(key)) return null;
            const val = mem.get(key);
            mem.delete(key);
            mem.set(key, val);
            return val;
        },
        /**
         * @param {string} key
         * @param {any} serialized
         * @returns {boolean}
         */
        set(key, serialized) {
            if (!key || !serialized || typeof serialized !== 'object') return false;
            if (mem.has(key)) mem.delete(key);
            while (mem.size >= maxEntries && mem.size > 0) {
                const oldestKey = mem.keys().next().value;
                if (oldestKey === undefined) break;
                mem.delete(oldestKey);
            }
            mem.set(key, serialized);
            schedulePersist();
            return true;
        },
        flush: flushStorage,
        size: () => mem.size,
    };
}

const CRITICAL_TH_SCRIPT_ID_RE = /(?:mvu|zod|magvar|predefine|global)/i;
const CRITICAL_TH_SCRIPT_BODY_RE = /\b(?:initializeGlobal|MagVarUpdate|registerMvuSchema|global_Mvu_initialized|exportGlobal)\b|(?:window|globalThis|parent)\.Mvu\s*=|TavernHelper\.register/;

/**
 * @param {any} el
 * @returns {{ isMessage: boolean, mesId: number, slot: number }}
 */
export function parseThMessageOrder(el) {
    const id = String(el?.id || el?.name || '');
    const m = /^TH-message--(\d+)--(\d+)/.exec(id);
    if (!m) return { isMessage: false, mesId: -1, slot: 0 };
    return { isMessage: true, mesId: Number(m[1]), slot: Number(m[2]) };
}

/**
 * @param {any} el
 * @param {unknown} val
 * @returns {boolean}
 */
export function shouldBypassThIframeStagger(el, val) {
    const id = String(el?.id || el?.name || '');
    if (id.startsWith('TH-message--')) return false;
    if (id && CRITICAL_TH_SCRIPT_ID_RE.test(id)) return true;
    const text = val == null ? '' : String(val);
    if (text.length > 0 && CRITICAL_TH_SCRIPT_BODY_RE.test(text)) return true;
    return false;
}

/**
 * @typedef {{
 *   el: any,
 *   val: string,
 *   isMessage: boolean,
 *   mesId: number,
 *   slot: number,
 *   queuedAt: number,
 *   readyAt: number,
 * }} ThIframeQueueEntry
 */

/**
 * @param {{
 *   heavyBytes?: number,
 *   messageHeavyBytes?: number,
 *   messageSettleMs?: number,
 *   chatSwitchMaxHoldMs?: number,
 *   sameElDedupMs?: number,
 *   perTick?: number,
 *   applySrcdoc?: (el: any, val: string) => void,
 *   scheduleTick?: (fn: () => void) => void,
 *   scheduleDelay?: (fn: () => void, ms: number) => any,
 *   nowFn?: () => number,
 *   isChatSwitching?: () => boolean,
 *   onUpdate?: (stats: Record<string, any>) => void,
 *   shouldBypass?: ((el: any, val: any) => boolean) | null,
 *   shouldPreDefer?: ((el: any, text: string, meta: { isMessage: boolean, mesId: number, slot: number }) => boolean) | null,
 * }} [options]
 */
export function createThIframeScheduler({
    heavyBytes = 120000,
    messageHeavyBytes = 200000,
    messageSettleMs = 220,
    chatSwitchMaxHoldMs = 450,
    sameElDedupMs = 4000,
    perTick = 1,
    applySrcdoc,
    scheduleTick,
    scheduleDelay = (fn, ms) => setTimeout(fn, ms),
    nowFn = () => Date.now(),
    isChatSwitching = () => Boolean(typeof globalThis !== 'undefined' && globalThis.__ST_V9_CHAT_SWITCHING__),
    onUpdate,
    shouldBypass = shouldBypassThIframeStagger,
    shouldPreDefer = null,
} = {}) {
    /** @type {ThIframeQueueEntry[]} */
    const queue = [];
    /** @type {Map<any, ThIframeQueueEntry>} */
    const pendingMap = new Map();
    /** @type {WeakMap<object, { val: string, at: number }>} */
    const lastMountedByEl = new WeakMap();
    let scheduled = false;
    /** @type {any} */
    let delayTimer = null;
    let delayToken = 0;
    const stats = {
        immediate: 0,
        staggered: 0,
        flushed: 0,
        skippedDisconnected: 0,
        coalesced: 0,
        dedupedSameSrcdoc: 0,
        messageStaggered: 0,
        preDeferred: 0,
    };

    const emitUpdate = () => {
        if (typeof onUpdate === 'function') {
            try { onUpdate({ ...stats, queued: queue.length }); } catch {}
        }
    };

    const tickFn = typeof scheduleTick === 'function'
        ? scheduleTick
        : (fn) => {
            if (typeof requestAnimationFrame === 'function') requestAnimationFrame(fn);
            else setTimeout(fn, 16);
        };

    const clearDelayTimer = () => {
        delayToken++;
        if (delayTimer !== null) {
            if (typeof clearTimeout === 'function') {
                try { clearTimeout(delayTimer); } catch {}
            }
            delayTimer = null;
        }
    };

    const getMaxQueuedMesId = () => {
        let maxId = -1;
        for (let i = 0; i < queue.length; i++) {
            const entry = queue[i];
            if (entry?.isMessage && entry.mesId > maxId) maxId = entry.mesId;
        }
        return maxId;
    };

    const isEntryReady = (entry, now, switching, maxQueuedMesId = -1) => {
        if (!entry.isMessage) return true;
        if (now < entry.readyAt) return false;
        if (switching && maxQueuedMesId >= 0 && entry.mesId < maxQueuedMesId - 1 && now < entry.queuedAt + chatSwitchMaxHoldMs) {
            return false;
        }
        return true;
    };

    const waitMsForEntry = (entry, now, switching, maxQueuedMesId = -1) => {
        if (!entry.isMessage) return 0;
        let target = entry.readyAt;
        if (switching && maxQueuedMesId >= 0 && entry.mesId < maxQueuedMesId - 1 && (entry.queuedAt + chatSwitchMaxHoldMs) > target) {
            target = entry.queuedAt + chatSwitchMaxHoldMs;
        }
        return Math.max(0, target - now);
    };

    const purgeInvalidQueueEntries = () => {
        for (let i = queue.length - 1; i >= 0; i--) {
            const entry = queue[i];
            if (!entry || pendingMap.get(entry.el) !== entry) {
                queue.splice(i, 1);
                continue;
            }
            if (entry.el && entry.el.isConnected === false) {
                pendingMap.delete(entry.el);
                queue.splice(i, 1);
                stats.skippedDisconnected++;
            }
        }
    };

    const pickNextReadyIndex = (now, switching) => {
        const maxQueuedMesId = getMaxQueuedMesId();
        for (let i = 0; i < queue.length; i++) {
            const entry = queue[i];
            if (!entry.isMessage && isEntryReady(entry, now, switching, maxQueuedMesId)) return i;
        }
        let bestIdx = -1;
        let bestEntry = null;
        for (let i = 0; i < queue.length; i++) {
            const entry = queue[i];
            if (!entry.isMessage || !isEntryReady(entry, now, switching, maxQueuedMesId)) continue;
            if (
                !bestEntry ||
                entry.mesId > bestEntry.mesId ||
                (entry.mesId === bestEntry.mesId && entry.slot < bestEntry.slot)
            ) {
                bestIdx = i;
                bestEntry = entry;
            }
        }
        return bestIdx;
    };

    /**
     * @param {ThIframeQueueEntry} entry
     * @returns {boolean}
     */
    const applyEntry = (entry) => {
        pendingMap.delete(entry.el);
        if (entry.el && entry.el.isConnected === false) {
            stats.skippedDisconnected++;
            return false;
        }
        if (
            entry.isMessage &&
            entry.val.length > 200 &&
            typeof shouldPreDefer === 'function' &&
            shouldPreDefer(entry.el, entry.val, { isMessage: true, mesId: entry.mesId, slot: entry.slot }) === true
        ) {
            stats.preDeferred++;
            emitUpdate();
            return false;
        }
        if (entry.el && entry.isMessage && entry.val.length >= messageHeavyBytes) {
            lastMountedByEl.set(entry.el, { val: entry.val, at: nowFn() });
        }
        /** @type {(el: any, val: string) => void} */ (applySrcdoc)(entry.el, entry.val);
        stats.flushed++;
        return true;
    };

    const scheduleNext = () => {
        if (queue.length === 0) return;
        const now = nowFn();
        const switching = Boolean(isChatSwitching());
        const maxQueuedMesId = getMaxQueuedMesId();
        let minWait = Infinity;
        for (let i = 0; i < queue.length; i++) {
            const w = waitMsForEntry(queue[i], now, switching, maxQueuedMesId);
            if (w < minWait) minWait = w;
            if (minWait === 0) break;
        }
        if (minWait === 0) {
            if (!scheduled) {
                scheduled = true;
                tickFn(drain);
            }
            return;
        }
        if (!scheduled && delayTimer === null && Number.isFinite(minWait)) {
            const token = ++delayToken;
            const wait = Math.max(1, Math.min(minWait, 120));
            delayTimer = scheduleDelay(() => {
                if (token !== delayToken) return;
                delayTimer = null;
                drain();
            }, wait);
        }
    };

    const drain = () => {
        scheduled = false;
        clearDelayTimer();
        purgeInvalidQueueEntries();
        let processed = 0;
        const now = nowFn();
        const switching = Boolean(isChatSwitching());
        while (queue.length > 0 && processed < perTick) {
            const idx = pickNextReadyIndex(now, switching);
            if (idx === -1) break;
            const [entry] = queue.splice(idx, 1);
            if (applyEntry(entry)) processed++;
        }
        emitUpdate();
        scheduleNext();
    };

    return {
        setSrcdoc(el, val) {
            const text = val == null ? '' : String(val);
            const meta = parseThMessageOrder(el);
            const threshold = meta.isMessage ? messageHeavyBytes : heavyBytes;
            const bypass = typeof shouldBypass === 'function' && shouldBypass(el, text);

            if (
                meta.isMessage &&
                !bypass &&
                el &&
                text.length > 200 &&
                typeof shouldPreDefer === 'function' &&
                shouldPreDefer(el, text, meta) === true
            ) {
                if (pendingMap.has(el)) {
                    pendingMap.delete(el);
                    for (let i = queue.length - 1; i >= 0; i--) {
                        if (queue[i]?.el === el) queue.splice(i, 1);
                    }
                }
                stats.preDeferred++;
                emitUpdate();
                return 'pre_deferred';
            }

            if (meta.isMessage && text.length >= threshold && el && el.isConnected !== false && !pendingMap.has(el)) {
                const prevMounted = lastMountedByEl.get(el);
                if (prevMounted && prevMounted.val === text && (nowFn() - prevMounted.at) < sameElDedupMs) {
                    stats.dedupedSameSrcdoc++;
                    emitUpdate();
                    return 'deduped';
                }
            }

            if (!el || text.length < threshold || bypass) {
                if (el && pendingMap.has(el)) pendingMap.delete(el);
                if (el && meta.isMessage && text.length >= threshold) {
                    lastMountedByEl.set(el, { val: text, at: nowFn() });
                }
                stats.immediate++;
                /** @type {(el: any, val: string) => void} */ (applySrcdoc)(el, text);
                return 'immediate';
            }

            const now = nowFn();
            const prev = pendingMap.get(el);
            if (prev) {
                prev.val = text;
                if (prev.isMessage) {
                    prev.readyAt = Math.min(prev.queuedAt + chatSwitchMaxHoldMs, now + messageSettleMs);
                }
                stats.coalesced++;
                emitUpdate();
                scheduleNext();
                return 'coalesced';
            }

            const entry = {
                el,
                val: text,
                isMessage: meta.isMessage,
                mesId: meta.mesId,
                slot: meta.slot,
                queuedAt: now,
                readyAt: meta.isMessage ? now + messageSettleMs : now,
            };
            pendingMap.set(el, entry);
            queue.push(entry);
            stats.staggered++;
            if (meta.isMessage) stats.messageStaggered++;
            scheduleNext();
            return 'staggered';
        },
        getPendingSrcdoc(el) {
            const pending = pendingMap.get(el);
            return pending ? pending.val : null;
        },
        cancelQueued(el) {
            if (!el || !pendingMap.has(el)) return false;
            pendingMap.delete(el);
            for (let i = queue.length - 1; i >= 0; i--) {
                if (queue[i]?.el === el) queue.splice(i, 1);
            }
            emitUpdate();
            return true;
        },
        writeImmediate(el, val) {
            if (!el) return false;
            const text = val == null ? '' : String(val);
            if (pendingMap.has(el)) {
                pendingMap.delete(el);
                for (let i = queue.length - 1; i >= 0; i--) {
                    if (queue[i]?.el === el) queue.splice(i, 1);
                }
            }
            const meta = parseThMessageOrder(el);
            if (meta.isMessage && text.length >= messageHeavyBytes) {
                lastMountedByEl.set(el, { val: text, at: nowFn() });
            }
            stats.immediate++;
            /** @type {(el: any, val: string) => void} */ (applySrcdoc)(el, text);
            emitUpdate();
            return true;
        },
        flushAll() {
            clearDelayTimer();
            purgeInvalidQueueEntries();
            while (queue.length > 0) {
                const idx = pickNextReadyIndex(Infinity, false);
                const [entry] = queue.splice(idx >= 0 ? idx : 0, 1);
                if (!entry) continue;
                applyEntry(entry);
            }
            scheduled = false;
            emitUpdate();
        },
        getStats: () => ({ ...stats, queued: queue.length, maxMesId: getMaxQueuedMesId() }),
    };
}

let installed = false;

/**
 * @returns {boolean}
 */
export function installV9IframeAndVibrantScheduler() {
    if (typeof window === 'undefined' || typeof document === 'undefined' || installed) return false;
    installed = true;

    const stats = globalThis.__ST_V9_IFRAME_SCHED_STATS__ ||= {
        vibrantHits: 0,
        vibrantMisses: 0,
        vibrantDownscaled: 0,
        immediate: 0,
        staggered: 0,
        flushed: 0,
        skippedDisconnected: 0,
        coalesced: 0,
        dedupedSameSrcdoc: 0,
        messageStaggered: 0,
        preDeferred: 0,
    };

    let storage = null;
    try { storage = window.localStorage; } catch {}
    const store = createVibrantCacheStore(storage, 256);

    const wrapVibrant = (RealVibrant) => {
        if (typeof RealVibrant !== 'function' || RealVibrant.__stV9Wrapped) return RealVibrant;
        function StV9VibrantWrapper(img, colorCount = 64, quality = 5) {
            if (globalThis.__ST_V9_DISABLE_VIBRANT_CACHE__ === true) {
                return new RealVibrant(img, colorCount, quality);
            }
            const key = buildVibrantCacheKey(img, colorCount, quality);
            if (key) {
                const cached = store.get(key);
                if (cached) {
                    stats.vibrantHits++;
                    const sw = hydrateSwatches(cached);
                    return {
                        _swatches: [],
                        swatches: () => sw,
                    };
                }
            }
            stats.vibrantMisses++;
            let srcArg = img;
            let qArg = quality;
            try {
                const nw = Number(img?.naturalWidth || img?.width || 0);
                const nh = Number(img?.naturalHeight || img?.height || 0);
                const maxDim = Math.max(nw, nh);
                if (maxDim > 64 && typeof document.createElement === 'function') {
                    const scale = 64 / maxDim;
                    const cw = Math.max(1, Math.round(nw * scale));
                    const ch = Math.max(1, Math.round(nh * scale));
                    const canvas = document.createElement('canvas');
                    canvas.width = cw;
                    canvas.height = ch;
                    const ctx = canvas.getContext('2d', { willReadFrequently: true });
                    if (ctx) {
                        ctx.drawImage(img, 0, 0, cw, ch);
                        srcArg = canvas;
                        qArg = 1;
                        stats.vibrantDownscaled++;
                    }
                }
            } catch {}

            const inst = new RealVibrant(srcArg, colorCount, qArg);
            if (key && inst && typeof inst.swatches === 'function') {
                const ser = serializeSwatches(inst.swatches());
                if (ser) store.set(key, ser);
            }
            return inst;
        }
        StV9VibrantWrapper.prototype = RealVibrant.prototype;
        try {
            Object.setPrototypeOf(StV9VibrantWrapper, RealVibrant);
        } catch {}
        StV9VibrantWrapper.__stV9Wrapped = true;
        return StV9VibrantWrapper;
    };

    try {
        let currentVibrant = typeof window.Vibrant === 'function' ? wrapVibrant(window.Vibrant) : window.Vibrant;
        const desc = Object.getOwnPropertyDescriptor(window, 'Vibrant');
        if (!desc || desc.configurable !== false) {
            Object.defineProperty(window, 'Vibrant', {
                configurable: true,
                enumerable: true,
                get: () => currentVibrant,
                set: (fn) => {
                    currentVibrant = wrapVibrant(fn);
                },
            });
        }
    } catch {}

    const iframeProto = typeof HTMLIFrameElement !== 'undefined' ? HTMLIFrameElement.prototype : null;
    const elemProto = typeof Element !== 'undefined' ? Element.prototype : null;
    const srcdocDesc = iframeProto ? Object.getOwnPropertyDescriptor(iframeProto, 'srcdoc') : null;
    if (srcdocDesc && typeof srcdocDesc.set === 'function' && typeof srcdocDesc.get === 'function') {
        const origSet = srcdocDesc.set;
        const origGet = srcdocDesc.get;
        const origSetAttr = elemProto?.setAttribute;
        const origGetAttr = elemProto?.getAttribute;
        const origRemoveAttr = elemProto?.removeAttribute;

        const syncStats = (s = scheduler.getStats()) => {
            stats.immediate = s.immediate;
            stats.staggered = s.staggered;
            stats.flushed = s.flushed;
            stats.skippedDisconnected = s.skippedDisconnected;
            stats.coalesced = s.coalesced;
            stats.dedupedSameSrcdoc = s.dedupedSameSrcdoc;
            stats.messageStaggered = s.messageStaggered;
            stats.preDeferred = s.preDeferred;
        };

        /** @type {ReturnType<typeof createThIframeScheduler>} */
        const scheduler = createThIframeScheduler({
            heavyBytes: 120000,
            messageHeavyBytes: 100000,
            messageSettleMs: 220,
            chatSwitchMaxHoldMs: 450,
            sameElDedupMs: 4000,
            perTick: 1,
            applySrcdoc: (el, val) => origSet.call(el, val),
            scheduleTick: (fn) => {
                requestAnimationFrame(() => setTimeout(fn, 0));
            },
            onUpdate: (s) => syncStats(/** @type {any} */ (s)),
            shouldPreDefer: (el, text, meta) => (
                typeof globalThis !== 'undefined' &&
                typeof globalThis.__ST_PRE_DEFER_TH_IFRAME__ === 'function' &&
                globalThis.__ST_PRE_DEFER_TH_IFRAME__(el, text, meta) === true
            ),
        });

        /**
         * @param {any} el
         * @returns {boolean}
         */
        const isHeavyTarget = (el) => {
            if (!el || el.tagName !== 'IFRAME') return false;
            const id = String(el.id || el.name || '');
            return id.startsWith('TH-script--') || id.startsWith('TH-message--');
        };

        Object.defineProperty(iframeProto, 'srcdoc', {
            configurable: true,
            enumerable: srcdocDesc.enumerable !== false,
            get() {
                const pending = scheduler.getPendingSrcdoc(this);
                return pending !== null ? pending : origGet.call(this);
            },
            set(val) {
                if (globalThis.__ST_V9_DISABLE_IFRAME_SCHEDULER__ === true || !isHeavyTarget(this)) {
                    return origSet.call(this, val);
                }
                scheduler.setSrcdoc(this, val);
                syncStats();
            },
        });

        if (origSetAttr && origGetAttr) {
            elemProto.setAttribute = function (attrName, attrVal) {
                if (
                    globalThis.__ST_V9_DISABLE_IFRAME_SCHEDULER__ !== true &&
                    typeof attrName === 'string' &&
                    attrName.toLowerCase() === 'srcdoc' &&
                    isHeavyTarget(this)
                ) {
                    scheduler.setSrcdoc(this, attrVal);
                    syncStats();
                    return;
                }
                return origSetAttr.call(this, attrName, attrVal);
            };
            elemProto.getAttribute = function (attrName) {
                if (typeof attrName === 'string' && attrName.toLowerCase() === 'srcdoc') {
                    const pending = scheduler.getPendingSrcdoc(this);
                    if (pending !== null) return pending;
                }
                return origGetAttr.call(this, attrName);
            };
            if (origRemoveAttr) {
                elemProto.removeAttribute = function (attrName) {
                    if (typeof attrName === 'string' && attrName.toLowerCase() === 'srcdoc' && isHeavyTarget(this)) {
                        scheduler.cancelQueued(this);
                    }
                    return origRemoveAttr.call(this, attrName);
                };
            }
        }

        globalThis.__ST_V9_CANCEL_TH_IFRAME__ = (el) => scheduler.cancelQueued(el);
        globalThis.__ST_V9_WRITE_TH_IFRAME_NOW__ = (el, html) => scheduler.writeImmediate(el, html);
        globalThis.__ST_V9_FLUSH_TH_IFRAMES__ = () => {
            scheduler.flushAll();
            syncStats();
            return scheduler.getStats();
        };
    }

    return true;
}

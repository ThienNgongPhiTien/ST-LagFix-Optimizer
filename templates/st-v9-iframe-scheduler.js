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

const VIBRANT_TARGET_MAX_DIM = 32;

/**
 * Checks whether an image can be drawn onto a shared canvas without tainting its origin-clean flag.
 * @param {any} img
 * @param {string} [pageOrigin]
 * @returns {boolean}
 */
function isVibrantOriginCleanForSharedCanvas(img, pageOrigin) {
    if (!img || typeof img !== 'object') return false;
    const cors = String(img.crossOrigin || '').trim().toLowerCase();
    if (cors === 'anonymous' || cors === 'use-credentials') return true;
    const rawSrc = String(img.currentSrc || img.src || '').trim();
    if (!rawSrc) return false;
    if (rawSrc.startsWith('data:') || rawSrc.startsWith('blob:')) return true;
    if (rawSrc.startsWith('//')) return false;
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawSrc)) return true;
    const origin = pageOrigin || (typeof location !== 'undefined' ? String(location?.origin || '') : '');
    if (!origin || origin === 'null') return false;
    try {
        return new URL(rawSrc, origin).origin === origin;
    } catch {
        return false;
    }
}

/**
 * Computes downscaled canvas dimensions and Vibrant sampling quality so avatar palette extraction stays fast.
 * @param {number} nw
 * @param {number} nh
 * @param {number} [quality]
 * @returns {{ shouldDownscale: boolean, width: number, height: number, quality: number }}
 */
export function computeVibrantSampleParams(nw, nh, quality = 5) {
    const w = Math.max(0, Number(nw) || 0);
    const h = Math.max(0, Number(nh) || 0);
    const maxDim = Math.max(w, h);
    const qArg = Math.max(2, Math.min(Number(quality) || 5, 4));
    if (maxDim > VIBRANT_TARGET_MAX_DIM) {
        const scale = VIBRANT_TARGET_MAX_DIM / maxDim;
        return {
            shouldDownscale: true,
            width: Math.max(1, Math.round(w * scale)),
            height: Math.max(1, Math.round(h * scale)),
            quality: qArg,
        };
    }
    return {
        shouldDownscale: false,
        width: w,
        height: h,
        quality: qArg,
    };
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

export const MOBILE_TH_GATE_STORAGE_KEY = 'st_sb_mobile_th_gate_v1';
export const DEFAULT_MOBILE_TH_GATE_BYTES = 150 * 1024;
const MIN_MOBILE_TH_GATE_BYTES = 16384;
const MAX_MOBILE_TH_GATE_BYTES = 4194304;
const MOBILE_CRITICAL_MVU_ID_RE = /(?:^|[^a-z])(?:mvu|zod|magvar)(?:$|[^a-z])/i;
const MOBILE_CRITICAL_MVU_BODY_RE = /\b(?:MagVarUpdate|registerMvuSchema|global_Mvu_initialized)\b|(?:window|globalThis|parent)\.Mvu\s*=/;

/**
 * @param {unknown} rawList
 * @returns {string[]}
 */
function sanitizeGateIdList(rawList) {
    if (!Array.isArray(rawList)) return [];
    /** @type {string[]} */
    const out = [];
    /** @type {Set<string>} */
    const seen = new Set();
    for (let i = 0; i < rawList.length; i++) {
        const item = rawList[i];
        if (typeof item !== 'string') continue;
        const trimmed = item.trim();
        if (!trimmed || seen.has(trimmed)) continue;
        seen.add(trimmed);
        out.push(trimmed);
    }
    return out;
}

/**
 * @param {unknown} rawVal
 * @returns {number}
 */
function clampGateThreshold(rawVal) {
    if (rawVal === undefined || rawVal === null || rawVal === '') return DEFAULT_MOBILE_TH_GATE_BYTES;
    const num = Number(rawVal);
    if (!Number.isFinite(num)) return DEFAULT_MOBILE_TH_GATE_BYTES;
    const rounded = Math.round(num);
    if (rounded < MIN_MOBILE_TH_GATE_BYTES) return MIN_MOBILE_TH_GATE_BYTES;
    if (rounded > MAX_MOBILE_TH_GATE_BYTES) return MAX_MOBILE_TH_GATE_BYTES;
    return rounded;
}

/**
 * @typedef {{ version: 1, mode: 'auto' | 'on' | 'off', thresholdBytes: number, allowedIds: string[], blockedIds: string[] }} MobileThGateConfig
 */

/**
 * @returns {MobileThGateConfig}
 */
function defaultMobileThGateConfig() {
    return {
        version: 1,
        mode: 'off',
        thresholdBytes: DEFAULT_MOBILE_TH_GATE_BYTES,
        allowedIds: [],
        blockedIds: [],
    };
}

/**
 * @param {Pick<Storage, 'getItem'> | null | undefined} [storage]
 * @returns {MobileThGateConfig}
 */
export function readMobileThGateConfig(storage = globalThis.localStorage) {
    try {
        if (!storage || typeof storage.getItem !== 'function') return defaultMobileThGateConfig();
        const raw = storage.getItem(MOBILE_TH_GATE_STORAGE_KEY);
        if (!raw || typeof raw !== 'string') return defaultMobileThGateConfig();
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return defaultMobileThGateConfig();
        const mode = parsed.mode === 'auto' || parsed.mode === 'on' || parsed.mode === 'off' ? parsed.mode : 'off';
        return {
            version: 1,
            mode,
            thresholdBytes: clampGateThreshold(parsed.thresholdBytes),
            allowedIds: sanitizeGateIdList(parsed.allowedIds),
            blockedIds: sanitizeGateIdList(parsed.blockedIds),
        };
    } catch {
        return defaultMobileThGateConfig();
    }
}

/**
 * @param {Partial<MobileThGateConfig> | null | undefined} cfg
 * @param {Pick<Storage, 'setItem'> | null | undefined} [storage]
 * @returns {boolean}
 */
export function writeMobileThGateConfig(cfg, storage = globalThis.localStorage) {
    try {
        if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return false;
        if (!storage || typeof storage.setItem !== 'function') return false;
        const mode = cfg.mode === 'auto' || cfg.mode === 'on' || cfg.mode === 'off' ? cfg.mode : 'off';
        /** @type {MobileThGateConfig} */
        const normalized = {
            version: 1,
            mode,
            thresholdBytes: clampGateThreshold(cfg.thresholdBytes),
            allowedIds: sanitizeGateIdList(cfg.allowedIds),
            blockedIds: sanitizeGateIdList(cfg.blockedIds),
        };
        storage.setItem(MOBILE_TH_GATE_STORAGE_KEY, JSON.stringify(normalized));
        return true;
    } catch {
        return false;
    }
}

/**
 * @param {unknown} hostname
 * @returns {boolean}
 */
function isLoopbackHostname(hostname) {
    const h = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
    if (!h) return false;
    return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h.endsWith('.localhost');
}

/**
 * @param {any} env
 * @param {any} nav
 * @returns {boolean}
 */
function isAndroidDesktopModeClient(env, nav) {
    const ua = String(nav?.userAgent || '');
    const platform = String(nav?.platform || '');
    const maxTouch = Number(nav?.maxTouchPoints) || 0;
    if (/Windows|Macintosh|Mac OS X|CrOS|iPhone|iPad|iPod|Android|Mobile/i.test(ua)) return false;
    if (platform === 'MacIntel' || /^Win/i.test(platform)) return false;
    if (!/\bLinux\b/i.test(ua) && !/^Linux/i.test(platform)) return false;
    if (maxTouch <= 0) return false;
    if (nav?.userAgentData?.mobile === true) return true;
    const rawW = Number(env?.screen?.width) || 0;
    const rawH = Number(env?.screen?.height) || 0;
    const minScreenDim = Math.min(rawW > 0 ? rawW : 0, rawH > 0 ? rawH : 0);
    if (minScreenDim > 0 && minScreenDim <= 600) return true;
    const rawDpr = Number(env?.devicePixelRatio);
    const dpr = (Number.isFinite(rawDpr) && rawDpr > 0) ? rawDpr : 1;
    let isCoarseNoHover = false;
    try {
        isCoarseNoHover = typeof env?.matchMedia === 'function'
            && Boolean(env.matchMedia('(pointer: coarse)')?.matches)
            && Boolean(env.matchMedia('(hover: none)')?.matches);
    } catch {
        isCoarseNoHover = false;
    }
    return minScreenDim > 0 && minScreenDim <= 900 && dpr >= 2.25 && isCoarseNoHover;
}

/**
 * @param {any} [env]
 * @returns {boolean}
 */
export function detectMobileLanClient(env = globalThis) {
    if (!env || typeof env !== 'object') return false;
    if (env.__ST_IOS_THIN_CLIENT__ === true) return true;
    const nav = env.navigator || {};
    const ua = String(nav.userAgent || '');
    const platform = String(nav.platform || '');
    const maxTouchPoints = Number(nav.maxTouchPoints || 0);
    if (/iPhone|iPad|iPod/i.test(ua)) return true;
    if ((platform === 'MacIntel' || /Macintosh/i.test(ua)) && maxTouchPoints > 1) return true;
    if (!/Android|webOS|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua) && !isAndroidDesktopModeClient(env, nav)) return false;
    const host = String(env.location?.hostname || '').trim();
    return host.length > 0 && !isLoopbackHostname(host);
}

/**
 * @param {any} el
 * @returns {{ rawId: string, scriptName: string, scriptId: string } | null}
 */
export function extractThScriptMeta(el) {
    const rawId = String(el?.id || el?.name || '').trim();
    if (!rawId.startsWith('TH-script--')) return null;
    const rest = rawId.slice('TH-script--'.length);
    const lastSep = rest.lastIndexOf('--');
    if (lastSep === -1) {
        return { rawId, scriptName: rest, scriptId: rest };
    }
    return {
        rawId,
        scriptName: rest.slice(0, lastSep),
        scriptId: rest.slice(lastSep + 2),
    };
}

/**
 * @param {string} scriptId
 * @param {(() => any) | null} [contextProvider]
 * @returns {boolean}
 */
export function isGlobalThScriptId(scriptId, contextProvider) {
    const id = String(scriptId || '').trim();
    if (!id) return false;
    const ctx = (typeof contextProvider === 'function' ? contextProvider() : null) ?? globalThis.SillyTavern?.getContext?.();
    const scripts = ctx?.extensionSettings?.tavern_helper?.script?.scripts;
    if (!Array.isArray(scripts)) return false;
    for (let i = 0; i < scripts.length; i++) {
        const s = scripts[i];
        if (!s || typeof s !== 'object') continue;
        const key = (s.id != null && String(s.id) !== '') ? String(s.id) : (s.name != null ? String(s.name) : '');
        if (key && key === id) return true;
    }
    return false;
}

/**
 * @param {any} el
 * @param {unknown} text
 * @returns {boolean}
 */
export function isCriticalMvuCoreThScript(el, text) {
    const id = String(el?.id || el?.name || '');
    if (id && MOBILE_CRITICAL_MVU_ID_RE.test(id)) return true;
    const body = text == null ? '' : String(text);
    return body.length > 0 && MOBILE_CRITICAL_MVU_BODY_RE.test(body);
}

/**
 * @param {any} el
 * @param {unknown} text
 * @param {{
 *   config?: MobileThGateConfig,
 *   storage?: Pick<Storage, 'getItem'> | null,
 *   env?: any,
 *   isMobileLan?: boolean,
 *   contextProvider?: (() => any) | null,
 *   isGlobalScript?: ((meta: { rawId: string, scriptName: string, scriptId: string }, el: any, text: string) => boolean) | null,
 * }} [opts]
 * @returns {{ gate: boolean, reason: string, meta: { rawId: string, scriptName: string, scriptId: string } | null }}
 */
export function shouldGateMobileThScript(el, text, opts = {}) {
    const meta = extractThScriptMeta(el);
    if (globalThis.__ST_V9_DISABLE_MOBILE_TH_SCRIPT_GATE__ === true) {
        return { gate: false, reason: 'kill_switch', meta };
    }
    if (!meta) {
        return { gate: false, reason: 'not_th_script', meta: null };
    }
    const cfg = opts?.config || readMobileThGateConfig(opts?.storage);
    if (cfg.mode === 'off') {
        return { gate: false, reason: 'mode_off', meta };
    }
    const isMobileLan = typeof opts?.isMobileLan === 'boolean'
        ? opts.isMobileLan
        : detectMobileLanClient(opts?.env || globalThis);
    if (cfg.mode === 'auto' && !isMobileLan) {
        return { gate: false, reason: 'not_mobile_lan', meta };
    }
    const textStr = text == null ? '' : String(text);
    if (isCriticalMvuCoreThScript(el, textStr)) {
        return { gate: false, reason: 'critical_mvu_core', meta };
    }
    if (typeof opts?.isGlobalScript === 'function') {
        if (!opts.isGlobalScript(meta, el, textStr)) {
            return { gate: false, reason: 'not_global_script', meta };
        }
    } else {
        const ctx = (typeof opts?.contextProvider === 'function' ? opts.contextProvider() : null) ?? globalThis.SillyTavern?.getContext?.();
        const scripts = ctx?.extensionSettings?.tavern_helper?.script?.scripts;
        const hasGlobalScriptCatalog = Array.isArray(scripts);
        if (hasGlobalScriptCatalog) {
            if (!isGlobalThScriptId(meta.scriptId, () => ctx)) {
                return { gate: false, reason: 'not_global_script', meta };
            }
        } else {
            return { gate: false, reason: 'no_global_catalog', meta };
        }
    }
    if (cfg.allowedIds.includes(meta.scriptId) || cfg.allowedIds.includes(meta.rawId)) {
        return { gate: false, reason: 'user_allowed', meta };
    }
    if (cfg.blockedIds.includes(meta.scriptId) || cfg.blockedIds.includes(meta.rawId)) {
        return { gate: true, reason: 'user_blocked', meta };
    }
    if (textStr.length >= cfg.thresholdBytes) {
        return { gate: true, reason: 'heavy_global_mobile', meta };
    }
    return { gate: false, reason: 'below_threshold', meta };
}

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
 *   isGlobalScript: boolean,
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
 *   mobileStagger?: boolean,
 *   mobileScriptHeavyBytes?: number,
 *   mobileHeavyYieldMs?: number,
 *   mobileHeavyYieldThreshold?: number,
 *   applySrcdoc?: (el: any, val: string) => void,
 *   scheduleTick?: (fn: () => void) => void,
 *   scheduleDelay?: (fn: () => void, ms: number) => any,
 *   nowFn?: () => number,
 *   isChatSwitching?: () => boolean,
 *   onUpdate?: (stats: Record<string, any>) => void,
 *   shouldBypass?: ((el: any, val: any) => boolean) | null,
 *   shouldPreDefer?: ((el: any, text: string, meta: { isMessage: boolean, mesId: number, slot: number }) => boolean) | null,
 *   shouldGateMobileScript?: ((el: any, text: string) => { gate: boolean, reason: string, meta?: any }) | null,
 *   storage?: Storage | null,
 *   contextProvider?: (() => any) | null,
 * }} [options]
 */
export function createThIframeScheduler({
    heavyBytes = 120000,
    messageHeavyBytes = 200000,
    messageSettleMs = 220,
    chatSwitchMaxHoldMs = 450,
    sameElDedupMs = 4000,
    perTick = 1,
    mobileStagger = false,
    mobileScriptHeavyBytes = 1024,
    mobileHeavyYieldMs = 48,
    mobileHeavyYieldThreshold = 153600,
    applySrcdoc,
    scheduleTick,
    scheduleDelay = (fn, ms) => setTimeout(fn, ms),
    nowFn = () => Date.now(),
    isChatSwitching = () => Boolean(typeof globalThis !== 'undefined' && globalThis.__ST_V9_CHAT_SWITCHING__),
    onUpdate,
    shouldBypass = shouldBypassThIframeStagger,
    shouldPreDefer = null,
    shouldGateMobileScript = null,
    storage = null,
    contextProvider = null,
} = {}) {
    /** @type {ThIframeQueueEntry[]} */
    const queue = [];
    /** @type {Map<any, ThIframeQueueEntry>} */
    const pendingMap = new Map();
    /** @type {WeakMap<object, { val: string, at: number }>} */
    const lastMountedByEl = new WeakMap();
    /** @type {Map<string, { id: string, scriptId: string, scriptName: string, bytes: number, reason: string, el: any, text: string, gated: boolean, loaded: boolean }>} */
    const mobileScriptMap = new Map();
    let scheduled = false;
    /** @type {any} */
    let delayTimer = null;
    let delayToken = 0;
    let pendingHeavyYieldMs = 0;
    let heavyYieldActive = false;
    const stats = {
        immediate: 0,
        staggered: 0,
        flushed: 0,
        skippedDisconnected: 0,
        coalesced: 0,
        dedupedSameSrcdoc: 0,
        messageStaggered: 0,
        preDeferred: 0,
        mobileScriptGated: 0,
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
        heavyYieldActive = false;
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
                if (entry) entry.val = '';
                queue.splice(i, 1);
                continue;
            }
            if (entry.el && entry.el.isConnected === false) {
                entry.val = '';
                pendingMap.delete(entry.el);
                queue.splice(i, 1);
                stats.skippedDisconnected++;
            }
        }
    };

    const pickNextReadyIndex = (now, switching) => {
        const maxQueuedMesId = getMaxQueuedMesId();
        if (mobileStagger) {
            let bestScriptIdx = -1;
            /** @type {ThIframeQueueEntry | null} */
            let bestScript = null;
            for (let i = 0; i < queue.length; i++) {
                const entry = queue[i];
                if (entry.isMessage || !isEntryReady(entry, now, switching, maxQueuedMesId)) continue;
                if (!bestScript) {
                    bestScriptIdx = i;
                    bestScript = entry;
                    continue;
                }
                if (entry.isGlobalScript !== bestScript.isGlobalScript) {
                    if (!entry.isGlobalScript) {
                        bestScriptIdx = i;
                        bestScript = entry;
                    }
                    continue;
                }
                if (entry.isGlobalScript && entry.val.length < bestScript.val.length) {
                    bestScriptIdx = i;
                    bestScript = entry;
                }
            }
            if (bestScriptIdx !== -1) return bestScriptIdx;
        } else {
            for (let i = 0; i < queue.length; i++) {
                const entry = queue[i];
                if (!entry.isMessage && isEntryReady(entry, now, switching, maxQueuedMesId)) return i;
            }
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
            entry.val = '';
            stats.skippedDisconnected++;
            return false;
        }
        const val = entry.val;
        if (
            entry.isMessage &&
            val.length > 200 &&
            typeof shouldPreDefer === 'function' &&
            shouldPreDefer(entry.el, val, { isMessage: true, mesId: entry.mesId, slot: entry.slot }) === true
        ) {
            entry.val = '';
            stats.preDeferred++;
            emitUpdate();
            return false;
        }
        if (entry.el && entry.isMessage && val.length >= messageHeavyBytes) {
            lastMountedByEl.set(entry.el, { val, at: nowFn() });
        }
        try {
            /** @type {(el: any, val: string) => void} */ (applySrcdoc)(entry.el, val);
        } finally {
            entry.val = '';
        }
        stats.flushed++;
        if (mobileStagger && !entry.isMessage && val.length >= mobileHeavyYieldThreshold && mobileHeavyYieldMs > 0) {
            pendingHeavyYieldMs = mobileHeavyYieldMs;
        }
        return true;
    };

    const scheduleNext = () => {
        if (queue.length === 0) {
            pendingHeavyYieldMs = 0;
            return;
        }
        if (pendingHeavyYieldMs > 0) {
            if (!scheduled && delayTimer === null) {
                const wait = pendingHeavyYieldMs;
                pendingHeavyYieldMs = 0;
                heavyYieldActive = true;
                const token = ++delayToken;
                delayTimer = scheduleDelay(() => {
                    if (token !== delayToken) return;
                    delayTimer = null;
                    heavyYieldActive = false;
                    drain();
                }, wait);
            }
            return;
        }
        if (heavyYieldActive && delayTimer !== null) return;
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

    const getConfigStore = () => storage || (typeof globalThis !== 'undefined' ? globalThis.localStorage : null);

    /**
     * @param {string} scriptIdOrRawId
     * @returns {boolean}
     */
    const loadScriptNow = (scriptIdOrRawId) => {
        const target = String(scriptIdOrRawId || '').trim();
        if (!target) return false;
        let entry = mobileScriptMap.get(target) || null;
        if (!entry) {
            for (const candidate of mobileScriptMap.values()) {
                if (candidate.scriptId === target && !candidate.loaded) {
                    entry = candidate;
                    break;
                }
            }
        }
        if (!entry) {
            for (const candidate of mobileScriptMap.values()) {
                if (candidate.scriptId === target) {
                    entry = candidate;
                    break;
                }
            }
        }
        if (!entry || entry.loaded || !entry.el) return false;
        if (entry.el.isConnected === false) {
            entry.text = '';
            mobileScriptMap.delete(entry.id);
            stats.skippedDisconnected++;
            emitUpdate();
            return false;
        }
        const payload = entry.text;
        entry.text = '';
        entry.loaded = true;
        entry.gated = false;
        entry.reason = 'loaded';
        if (entry.el.dataset) {
            delete entry.el.dataset.stMobileThGated;
        }
        stats.immediate++;
        /** @type {(el: any, val: string) => void} */ (applySrcdoc)(entry.el, payload);
        emitUpdate();
        return true;
    };

    const loadAllGated = () => {
        let count = 0;
        for (const entry of mobileScriptMap.values()) {
            if (!entry.loaded && loadScriptNow(entry.id)) {
                count++;
            }
        }
        return count;
    };

    const getEntries = () => {
        const out = [];
        for (const entry of mobileScriptMap.values()) {
            out.push({
                id: entry.id,
                scriptId: entry.scriptId,
                scriptName: entry.scriptName,
                bytes: entry.bytes,
                gated: entry.gated,
                loaded: entry.loaded,
                reason: entry.reason,
            });
        }
        return out;
    };

    return {
        setSrcdoc(el, val) {
            const text = val == null ? '' : String(val);
            const meta = parseThMessageOrder(el);
            const scriptMeta = !meta.isMessage ? extractThScriptMeta(el) : null;
            if (!meta.isMessage && typeof shouldGateMobileScript === 'function' && scriptMeta) {
                const gateDecision = shouldGateMobileScript(el, text);
                if (gateDecision && gateDecision.gate === true) {
                    if (pendingMap.has(el)) {
                        const old = pendingMap.get(el);
                        if (old) old.val = '';
                        pendingMap.delete(el);
                        for (let i = queue.length - 1; i >= 0; i--) {
                            if (queue[i]?.el === el) queue.splice(i, 1);
                        }
                    }
                    mobileScriptMap.set(scriptMeta.rawId, {
                        id: scriptMeta.rawId,
                        scriptId: scriptMeta.scriptId,
                        scriptName: scriptMeta.scriptName,
                        bytes: text.length,
                        reason: String(gateDecision.reason || 'heavy_global_mobile'),
                        el,
                        text,
                        gated: true,
                        loaded: false,
                    });
                    if (el && el.dataset) el.dataset.stMobileThGated = '1';
                    stats.mobileScriptGated++;
                    emitUpdate();
                    return 'mobile_gated';
                }
                const ctx = (typeof contextProvider === 'function' ? contextProvider() : null) ?? globalThis.SillyTavern?.getContext?.();
                const catalog = ctx?.extensionSettings?.tavern_helper?.script?.scripts;
                const isGlobalForLog = Array.isArray(catalog)
                    ? isGlobalThScriptId(scriptMeta.scriptId, () => ctx)
                    : (gateDecision?.reason !== 'not_global_script' && gateDecision?.reason !== 'not_th_script' && gateDecision?.reason !== 'no_global_catalog' && !el?.closest?.('#chat'));
                if (isGlobalForLog) {
                    if (el && el.dataset && 'stMobileThGated' in el.dataset) {
                        delete el.dataset.stMobileThGated;
                    }
                    mobileScriptMap.set(scriptMeta.rawId, {
                        id: scriptMeta.rawId,
                        scriptId: scriptMeta.scriptId,
                        scriptName: scriptMeta.scriptName,
                        bytes: text.length,
                        reason: (gateDecision?.reason === 'critical_mvu_core' || isCriticalMvuCoreThScript(el, text)) ? 'critical_mvu_core' : 'loaded',
                        el,
                        text: '',
                        gated: false,
                        loaded: true,
                    });
                }
            }

            const threshold = meta.isMessage
                ? messageHeavyBytes
                : (mobileStagger && scriptMeta ? mobileScriptHeavyBytes : heavyBytes);
            const bypass = (mobileStagger && !meta.isMessage && shouldBypass === shouldBypassThIframeStagger)
                ? isCriticalMvuCoreThScript(el, text)
                : (typeof shouldBypass === 'function' && shouldBypass(el, text));

            if (
                meta.isMessage &&
                !bypass &&
                el &&
                text.length > 200 &&
                typeof shouldPreDefer === 'function' &&
                shouldPreDefer(el, text, meta) === true
            ) {
                if (pendingMap.has(el)) {
                    const old = pendingMap.get(el);
                    if (old) old.val = '';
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
                if (el && pendingMap.has(el)) {
                    const old = pendingMap.get(el);
                    if (old) old.val = '';
                    pendingMap.delete(el);
                }
                if (el && meta.isMessage && text.length >= threshold) {
                    lastMountedByEl.set(el, { val: text, at: nowFn() });
                }
                stats.immediate++;
                /** @type {(el: any, val: string) => void} */ (applySrcdoc)(el, text);
                return 'immediate';
            }

            const now = nowFn();
            const isGlobalScript = Boolean(mobileStagger && scriptMeta && isGlobalThScriptId(scriptMeta.scriptId, contextProvider));
            const prev = pendingMap.get(el);
            if (prev) {
                prev.val = text;
                prev.isGlobalScript = isGlobalScript;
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
                isGlobalScript,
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
            if (!el) return false;
            let removed = false;
            if (pendingMap.has(el)) {
                const old = pendingMap.get(el);
                if (old) old.val = '';
                pendingMap.delete(el);
                for (let i = queue.length - 1; i >= 0; i--) {
                    if (queue[i]?.el === el) queue.splice(i, 1);
                }
                removed = true;
            }
            for (const [key, entry] of mobileScriptMap.entries()) {
                if (entry.el === el || entry.el?.isConnected === false) {
                    entry.text = '';
                    if (entry.el?.dataset && 'stMobileThGated' in entry.el.dataset) {
                        delete entry.el.dataset.stMobileThGated;
                    }
                    mobileScriptMap.delete(key);
                    if (entry.el === el) removed = true;
                }
            }
            if (removed) emitUpdate();
            return removed;
        },
        writeImmediate(el, val) {
            if (!el) return false;
            const text = val == null ? '' : String(val);
            if (pendingMap.has(el)) {
                const old = pendingMap.get(el);
                if (old) old.val = '';
                pendingMap.delete(el);
                for (let i = queue.length - 1; i >= 0; i--) {
                    if (queue[i]?.el === el) queue.splice(i, 1);
                }
            }
            const meta = parseThMessageOrder(el);
            if (!meta.isMessage) {
                const scriptMeta = extractThScriptMeta(el);
                if (scriptMeta && mobileScriptMap.has(scriptMeta.rawId)) {
                    const existing = mobileScriptMap.get(scriptMeta.rawId);
                    if (existing && !existing.loaded) {
                        existing.text = '';
                        existing.loaded = true;
                        existing.gated = false;
                        existing.reason = 'loaded';
                    }
                    if (el.dataset) delete el.dataset.stMobileThGated;
                }
            }
            if (meta.isMessage && text.length >= messageHeavyBytes) {
                lastMountedByEl.set(el, { val: text, at: nowFn() });
            }
            stats.immediate++;
            /** @type {(el: any, val: string) => void} */ (applySrcdoc)(el, text);
            emitUpdate();
            return true;
        },
        flushAll() {
            pendingHeavyYieldMs = 0;
            clearDelayTimer();
            purgeInvalidQueueEntries();
            while (queue.length > 0) {
                const idx = pickNextReadyIndex(Infinity, false);
                const [entry] = queue.splice(idx >= 0 ? idx : 0, 1);
                if (!entry) continue;
                applyEntry(entry);
            }
            pendingHeavyYieldMs = 0;
            scheduled = false;
            emitUpdate();
        },
        getEntries,
        loadScriptNow,
        loadAllGated,
        getConfig: () => readMobileThGateConfig(getConfigStore()),
        setConfig: (cfg) => writeMobileThGateConfig(cfg, getConfigStore()),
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
        mobileScriptGated: 0,
    };

    let storage = null;
    try { storage = window.localStorage; } catch {}
    const store = createVibrantCacheStore(storage, 256);

    /** @type {HTMLCanvasElement | null} */
    let sharedCanvas = null;
    /** @type {CanvasRenderingContext2D | null} */
    let sharedCtx = null;

    /**
     * @param {number} cw
     * @param {number} ch
     */
    const getSharedCanvas = (cw, ch) => {
        if (!sharedCanvas && typeof document.createElement === 'function') {
            sharedCanvas = document.createElement('canvas');
            sharedCtx = sharedCanvas.getContext('2d', { willReadFrequently: true });
        }
        if (!sharedCanvas || !sharedCtx) return null;
        if (sharedCanvas.width !== cw || sharedCanvas.height !== ch) {
            sharedCanvas.width = cw;
            sharedCanvas.height = ch;
        } else if (typeof sharedCtx.clearRect === 'function') {
            sharedCtx.clearRect(0, 0, cw, ch);
        }
        return { canvas: sharedCanvas, ctx: sharedCtx };
    };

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
            let usedSharedCanvas = false;
            try {
                const nw = Number(img?.naturalWidth || img?.width || 0);
                const nh = Number(img?.naturalHeight || img?.height || 0);
                const sample = computeVibrantSampleParams(nw, nh, quality);
                const pageOrigin = typeof window !== 'undefined' ? String(window.location?.origin || '') : '';
                if (sample.shouldDownscale && isVibrantOriginCleanForSharedCanvas(img, pageOrigin)) {
                    const surface = getSharedCanvas(sample.width, sample.height);
                    if (surface) {
                        surface.ctx.drawImage(img, 0, 0, sample.width, sample.height);
                        srcArg = surface.canvas;
                        qArg = sample.quality;
                        usedSharedCanvas = true;
                        stats.vibrantDownscaled++;
                    }
                }
            } catch {
                if (srcArg === sharedCanvas) {
                    sharedCanvas = null;
                    sharedCtx = null;
                }
                srcArg = img;
                qArg = quality;
                usedSharedCanvas = false;
            }

            let inst;
            try {
                inst = new RealVibrant(srcArg, colorCount, qArg);
            } catch (err) {
                if (!usedSharedCanvas) throw err;
                sharedCanvas = null;
                sharedCtx = null;
                inst = new RealVibrant(img, colorCount, quality);
            }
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
            stats.mobileScriptGated = s.mobileScriptGated || 0;
        };

        const isMobileStagger = detectMobileLanClient(window);
        /** @type {ReturnType<typeof createThIframeScheduler>} */
        const scheduler = createThIframeScheduler({
            heavyBytes: 120000,
            messageHeavyBytes: 100000,
            messageSettleMs: 220,
            chatSwitchMaxHoldMs: 450,
            sameElDedupMs: 4000,
            perTick: 1,
            mobileStagger: isMobileStagger,
            mobileScriptHeavyBytes: 1024,
            mobileHeavyYieldMs: 48,
            mobileHeavyYieldThreshold: 153600,
            storage,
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
            shouldGateMobileScript: (el, text) => shouldGateMobileThScript(el, text, { storage }),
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
        globalThis.__ST_V9_MOBILE_TH_GATE__ = {
            getEntries: () => scheduler.getEntries(),
            loadScriptNow: (id) => {
                const ok = scheduler.loadScriptNow(id);
                syncStats();
                return ok;
            },
            loadAllGated: () => {
                const count = scheduler.loadAllGated();
                syncStats();
                return count;
            },
            getConfig: () => scheduler.getConfig(),
            setConfig: (cfg) => scheduler.setConfig(cfg),
            isMobileLan: () => detectMobileLanClient(),
            getStats: () => scheduler.getStats(),
        };
    }

    return true;
}

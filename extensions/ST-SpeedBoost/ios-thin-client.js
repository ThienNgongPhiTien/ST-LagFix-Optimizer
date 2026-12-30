// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */

export const IOS_RECOVERY_STORAGE_KEY = 'st_sb_ios_recovery_v1';
export const IOS_RECOVERY_TTL_MS = 24 * 60 * 60 * 1000;
export const IOS_RECOVERY_MAX_BYTES = 64 * 1024;

const PREFS_STORAGE_KEY = 'st_speedboost_prefs_v2';
const DEFAULT_IOS_CHAT_TRUNCATION = 6;
const ULTRA_IOS_CHAT_TRUNCATION = 4;
const DEFAULT_IOS_WI_CACHE_MAX = 1500;
const ULTRA_IOS_WI_CACHE_MAX = 800;
const DRAFT_DEBOUNCE_MS = 300;
const KEYBOARD_OPEN_DELTA_PX = 100;
const FOCUSOUT_VV_SYNC_MS = 180;

/**
 * Computes the unzoomed effective viewport height in CSS pixels so pinch-zoom never collapses `--st-vv-height`.
 * @param {any} [win]
 * @returns {number}
 */
export function computeEffectiveViewportHeight(win = globalThis) {
    const vv = win?.visualViewport;
    const rawIh = Number(win?.innerHeight);
    const ih = Number.isFinite(rawIh) ? rawIh : 0;
    if (!vv || !Number.isFinite(vv.height) || vv.height <= 0) {
        return ih > 0 ? Math.round(ih) : 0;
    }
    const scale = (Number.isFinite(vv.scale) && vv.scale > 1) ? vv.scale : 1;
    const unzoomed = Math.round(vv.height * scale);
    if (unzoomed < 160 && ih >= 240) {
        return Math.round(ih);
    }
    return ih > 0 ? Math.min(Math.round(ih), unzoomed) : unzoomed;
}

/**
 * @param {Partial<ClientProfile> | null | undefined} profile
 * @param {Document | null | undefined} doc
 * @param {boolean} [enabled]
 * @returns {void}
 */
function applyAndroidDesktopGuardClasses(profile, doc, enabled = true) {
    const cl = doc?.documentElement?.classList;
    if (!cl) return;
    if (enabled && profile?.isAndroidDesktopMode === true) {
        cl.add('st-android-desktop-guard');
        if (profile.isAndroidPhone === true) cl.add('st-android-desktop-phone');
        else cl.remove('st-android-desktop-phone');
        return;
    }
    cl.remove('st-android-desktop-guard', 'st-android-desktop-phone');
}

/**
 * @typedef {'auto' | 'standard' | 'ultra' | 'off'} IosThinClientMode
 * @typedef {'off' | 'standard' | 'ultra'} IosThinClientTier
 * @typedef {{
 *   isIOS: boolean,
 *   isAndroid: boolean,
 *   isAndroidTablet: boolean,
 *   isAndroidPhone: boolean,
 *   isAndroidDesktopMode: boolean,
 *   isMobileOrTablet: boolean,
 *   isLan: boolean,
 *   isSecure: boolean,
 *   isJetsamConstrained: boolean,
 *   isIPad: boolean,
 *   isPhoneIOS: boolean,
 *   minScreenDim: number,
 *   dpr: number,
 *   deviceMemory: number,
 *   isLowRamMobile: boolean,
 * }} ClientProfile
 * @typedef {{
 *   chatKey: string,
 *   avatar: string,
 *   draft: string,
 *   mesid: string | null,
 *   mesOffsetPx: number,
 *   ts: number,
 * }} IosRecoveryRecord
 */

/** @type {{ hadIos: boolean, prevIos: any, hadTier: boolean, prevTier: any, hadTok: boolean, prevTok: any, hadComp: boolean, prevComp: any, hadTrunc: boolean, prevTrunc: any } | null} */
let appliedGlobalsSnapshot = null;

/**
 * @param {unknown} hostname
 * @returns {boolean}
 */
export function isLoopbackHostname(hostname) {
    const clean = String(hostname ?? '').trim().toLowerCase().replace(/^\[(.*)\]$/, '$1').replace(/\.+$/, '');
    if (!clean) return false;
    return clean === '127.0.0.1' || clean === 'localhost' || clean === '::1';
}

/**
 * @param {any} [win]
 * @param {any} [nav]
 * @returns {boolean}
 */
export function isAndroidDesktopModeClient(win = globalThis, nav = undefined) {
    const navFirst = nav === undefined
        && win
        && typeof win === 'object'
        && 'userAgent' in win
        && !('navigator' in win)
        && !('screen' in win)
        && !('isSecureContext' in win);
    const effWin = navFirst ? globalThis : win;
    const effNav = navFirst ? win : (nav !== undefined ? nav : (effWin?.navigator ?? globalThis.navigator));
    const ua = String(effNav?.userAgent || '');
    const platform = String(effNav?.platform || '');
    const maxTouch = Number(effNav?.maxTouchPoints) || 0;
    if (/Windows|Macintosh|Mac OS X|CrOS|iPhone|iPad|iPod|Android|Mobile/i.test(ua)) return false;
    if (platform === 'MacIntel' || /^Win/i.test(platform)) return false;
    if (!/\bLinux\b/i.test(ua) && !/^Linux/i.test(platform)) return false;
    if (maxTouch <= 0) return false;
    if (effNav?.userAgentData?.mobile === true) return true;
    const rawW = Number(effWin?.screen?.width) || 0;
    const rawH = Number(effWin?.screen?.height) || 0;
    const minScreenDim = Math.min(rawW > 0 ? rawW : 0, rawH > 0 ? rawH : 0);
    if (minScreenDim > 0 && minScreenDim <= 600) return true;
    const rawDpr = Number(effWin?.devicePixelRatio);
    const dpr = (Number.isFinite(rawDpr) && rawDpr > 0) ? rawDpr : 1;
    let isCoarseNoHover = false;
    try {
        isCoarseNoHover = typeof effWin?.matchMedia === 'function'
            && Boolean(effWin.matchMedia('(pointer: coarse)')?.matches)
            && Boolean(effWin.matchMedia('(hover: none)')?.matches);
    } catch {
        isCoarseNoHover = false;
    }
    return minScreenDim > 0 && minScreenDim <= 900 && dpr >= 2.25 && isCoarseNoHover;
}

/**
 * @param {any} [win]
 * @param {any} [nav]
 * @param {any} [loc]
 * @returns {ClientProfile}
 */
export function detectClientProfile(win = globalThis, nav = undefined, loc = undefined) {
    const navFirst = loc === undefined
        && win
        && typeof win === 'object'
        && 'userAgent' in win
        && !('navigator' in win)
        && !('screen' in win)
        && !('isSecureContext' in win);
    const effWin = navFirst ? (nav !== undefined ? nav : globalThis) : win;
    const effNav = navFirst ? win : (nav !== undefined ? nav : (effWin?.navigator ?? globalThis.navigator));
    const effLoc = loc !== undefined ? loc : (effWin?.location ?? globalThis.location);
    const ua = String(effNav?.userAgent || '');
    const platform = String(effNav?.platform || '');
    const maxTouch = Number(effNav?.maxTouchPoints) || 0;
    const isIPad = /iPad/i.test(ua) || (platform === 'MacIntel' && maxTouch > 1);
    const isPhoneIOS = /iPhone|iPod/i.test(ua) && !isIPad;
    const isIOS = isPhoneIOS || isIPad;
    const isAndroidDesktopMode = isAndroidDesktopModeClient(effWin, effNav);
    const isAndroid = /Android/i.test(ua) || isAndroidDesktopMode;
    const isMobileOrTablet = isIOS || isAndroid || /webOS|Mobile/i.test(ua);
    const host = String(effLoc?.hostname || '').trim();
    const isLan = Boolean(host) && !isLoopbackHostname(host);
    const isSecure = Boolean(effWin?.isSecureContext);
    const isJetsamConstrained = isIOS;
    const rawW = Number(effWin?.screen?.width) || 0;
    const rawH = Number(effWin?.screen?.height) || 0;
    const minScreenDim = Math.min(rawW > 0 ? rawW : 0, rawH > 0 ? rawH : 0);
    const rawDpr = Number(effWin?.devicePixelRatio);
    const dpr = (Number.isFinite(rawDpr) && rawDpr > 0) ? rawDpr : 1;
    const rawMem = Number(effNav?.deviceMemory);
    const deviceMemory = (Number.isFinite(rawMem) && rawMem > 0) ? rawMem : 0;
    const isAndroidTablet = isAndroid && minScreenDim >= 600;
    const isAndroidPhone = isAndroid && !isAndroidTablet;
    const isLowRamMobile = (isPhoneIOS && ((minScreenDim > 0 && minScreenDim <= 375) || dpr <= 2))
        || (isAndroid && deviceMemory > 0 && deviceMemory <= 3)
        || (isAndroidPhone && deviceMemory === 0 && ((minScreenDim > 0 && minScreenDim <= 375) || dpr <= 2));
    return {
        isIOS,
        isAndroid,
        isAndroidTablet,
        isAndroidPhone,
        isAndroidDesktopMode,
        isMobileOrTablet,
        isLan,
        isSecure,
        isJetsamConstrained,
        isIPad,
        isPhoneIOS,
        minScreenDim,
        dpr,
        deviceMemory,
        isLowRamMobile,
    };
}

/**
 * @param {unknown} mode
 * @returns {IosThinClientMode}
 */
export function normalizeIosThinClientMode(mode) {
    const raw = typeof mode === 'string' ? mode.trim().toLowerCase() : '';
    if (raw === 'on' || raw === 'standard') return 'standard';
    if (raw === 'ultra' || raw === 'off' || raw === 'auto') return raw;
    return 'auto';
}

/**
 * @param {unknown} mode
 * @param {Partial<ClientProfile> | null | undefined} profile
 * @returns {IosThinClientTier}
 */
export function resolveIosThinClientTier(mode, profile) {
    const norm = normalizeIosThinClientMode(mode);
    if (norm === 'off') return 'off';
    if (norm === 'standard') return 'standard';
    if (norm === 'ultra') return 'ultra';
    if (profile?.isLowRamMobile) return 'ultra';
    if (profile?.isIOS) return 'standard';
    if (profile?.isAndroid && profile?.isLan) return 'standard';
    return 'off';
}

/**
 * @param {unknown} mode
 * @param {Partial<ClientProfile> | null | undefined} profile
 * @returns {boolean}
 */
export function resolveIosThinClientActive(mode, profile) {
    return resolveIosThinClientTier(mode, profile) !== 'off';
}

/**
 * @param {typeof globalThis} g
 * @param {IosThinClientTier} [tier]
 * @returns {void}
 */
function capWiRegexCache(g, tier = 'standard') {
    try {
        const wiCache = g.__ST_WI_REGEX_CACHE__;
        if (!wiCache) return;
        const cap = tier === 'ultra' ? ULTRA_IOS_WI_CACHE_MAX : DEFAULT_IOS_WI_CACHE_MAX;
        if (typeof wiCache.setMaxEntries === 'function') {
            wiCache.setMaxEntries(cap);
        } else if (typeof wiCache.setLimit === 'function') {
            wiCache.setLimit(cap);
        }
    } catch {}
}

/**
 * @param {boolean | IosThinClientTier} activeOrTier
 * @param {Document | null | undefined} [doc]
 * @returns {void}
 */
export function applyIosThinClientGlobals(activeOrTier, doc = typeof document !== 'undefined' ? document : null) {
    const g = globalThis;
    /** @type {IosThinClientTier} */
    const tier = activeOrTier === true
        ? 'standard'
        : (activeOrTier === 'ultra' || activeOrTier === 'standard' ? activeOrTier : 'off');
    if (tier !== 'off') {
        if (!appliedGlobalsSnapshot || g.__ST_IOS_THIN_CLIENT__ !== true) {
            appliedGlobalsSnapshot = {
                hadIos: '__ST_IOS_THIN_CLIENT__' in g,
                prevIos: g.__ST_IOS_THIN_CLIENT__,
                hadTier: '__ST_IOS_THIN_TIER__' in g,
                prevTier: g.__ST_IOS_THIN_TIER__,
                hadTok: '__ST_V12_DISABLE_TOKEN_WORKER__' in g,
                prevTok: g.__ST_V12_DISABLE_TOKEN_WORKER__,
                hadComp: '__ST_V12_DISABLE_COMPUTE_WORKER__' in g,
                prevComp: g.__ST_V12_DISABLE_COMPUTE_WORKER__,
                hadTrunc: '__ST_LOCAL_CHAT_TRUNCATION__' in g,
                prevTrunc: g.__ST_LOCAL_CHAT_TRUNCATION__,
            };
        }
        g.__ST_IOS_THIN_CLIENT__ = true;
        g.__ST_IOS_THIN_TIER__ = tier;
        g.__ST_V12_DISABLE_TOKEN_WORKER__ = true;
        g.__ST_V12_DISABLE_COMPUTE_WORKER__ = true;
        g.__ST_LOCAL_CHAT_TRUNCATION__ = tier === 'ultra' ? ULTRA_IOS_CHAT_TRUNCATION : DEFAULT_IOS_CHAT_TRUNCATION;
        doc?.documentElement?.classList?.add('st-ios-jetsam-guard');
        if (tier === 'ultra') doc?.documentElement?.classList?.add('st-ios-ultra-lite');
        else doc?.documentElement?.classList?.remove('st-ios-ultra-lite');
        capWiRegexCache(g, tier);
        return;
    }
    doc?.documentElement?.classList?.remove('st-ios-jetsam-guard', 'st-ios-ultra-lite');
    if (!appliedGlobalsSnapshot) return;
    const snap = appliedGlobalsSnapshot;
    appliedGlobalsSnapshot = null;
    if (snap.hadIos) g.__ST_IOS_THIN_CLIENT__ = snap.prevIos;
    else delete g.__ST_IOS_THIN_CLIENT__;
    g.__ST_IOS_THIN_TIER__ = 'off';
    if (snap.hadTok) g.__ST_V12_DISABLE_TOKEN_WORKER__ = snap.prevTok;
    else delete g.__ST_V12_DISABLE_TOKEN_WORKER__;
    if (snap.hadComp) g.__ST_V12_DISABLE_COMPUTE_WORKER__ = snap.prevComp;
    else delete g.__ST_V12_DISABLE_COMPUTE_WORKER__;
    if (snap.hadTrunc) g.__ST_LOCAL_CHAT_TRUNCATION__ = snap.prevTrunc;
    else delete g.__ST_LOCAL_CHAT_TRUNCATION__;
}

/**
 * @param {string} str
 * @returns {number}
 */
function utf8ByteLength(str) {
    if (typeof TextEncoder === 'function') {
        return new TextEncoder().encode(str).byteLength;
    }
    return str.length * 2;
}

/**
 * Truncates `draft` cleanly so serialized JSON never exceeds `maxBytes` UTF-8 bytes.
 * @param {IosRecoveryRecord} record
 * @param {number} [maxBytes]
 * @returns {{ record: IosRecoveryRecord, json: string }}
 */
function fitRecoveryRecord(record, maxBytes = IOS_RECOVERY_MAX_BYTES) {
    const initialJson = JSON.stringify(record);
    if (utf8ByteLength(initialJson) <= maxBytes) {
        return { record, json: initialJson };
    }
    const emptyDraftRec = { ...record, draft: '' };
    if (utf8ByteLength(JSON.stringify(emptyDraftRec)) > maxBytes) {
        /** @type {IosRecoveryRecord} */
        const minimal = {
            chatKey: String(record.chatKey || '').slice(0, 256),
            avatar: String(record.avatar || '').slice(0, 256),
            draft: '',
            mesid: record.mesid,
            mesOffsetPx: record.mesOffsetPx,
            ts: record.ts,
        };
        return { record: minimal, json: JSON.stringify(minimal) };
    }
    const origDraft = String(record.draft || '');
    let lo = 0;
    let hi = origDraft.length;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        const candidate = JSON.stringify({ ...record, draft: origDraft.slice(0, mid) });
        if (utf8ByteLength(candidate) <= maxBytes) lo = mid;
        else hi = mid - 1;
    }
    let cut = lo;
    if (cut > 0) {
        const code = origDraft.charCodeAt(cut - 1);
        if (code >= 0xD800 && code <= 0xDBFF) cut -= 1;
    }
    const trimmed = { ...record, draft: origDraft.slice(0, cut) };
    return { record: trimmed, json: JSON.stringify(trimmed) };
}

/**
 * @param {Storage | null | undefined} storage
 * @returns {Record<string, any>}
 */
function readLocalPrefs(storage) {
    try {
        const raw = storage?.getItem?.(PREFS_STORAGE_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

/**
 * @param {Storage | null | undefined} storage
 * @param {Record<string, any>} next
 * @returns {void}
 */
function writeLocalPrefs(storage, next) {
    try {
        const merged = { ...readLocalPrefs(storage), ...next };
        storage?.setItem?.(PREFS_STORAGE_KEY, JSON.stringify(merged));
    } catch {}
}

/**
 * @param {Document | null | undefined} doc
 * @returns {{ mesid: string | null, mesOffsetPx: number }}
 */
function captureVisibleScrollAnchor(doc) {
    try {
        const chatEl = doc?.getElementById?.('chat');
        if (!chatEl || typeof chatEl.querySelectorAll !== 'function') {
            return { mesid: null, mesOffsetPx: 0 };
        }
        const chatRect = typeof chatEl.getBoundingClientRect === 'function'
            ? chatEl.getBoundingClientRect()
            : { top: 0 };
        const chatTop = Number(chatRect?.top) || 0;
        const mesList = chatEl.querySelectorAll('.mes');
        for (let i = 0; i < mesList.length; i++) {
            const mes = mesList[i];
            const rawId = mes?.getAttribute?.('mesid');
            if (rawId === null || rawId === undefined || rawId === '') continue;
            const rect = typeof mes.getBoundingClientRect === 'function' ? mes.getBoundingClientRect() : null;
            if (!rect) return { mesid: String(rawId), mesOffsetPx: 0 };
            const bottom = Number.isFinite(rect.bottom)
                ? rect.bottom
                : ((Number(rect.top) || 0) + (Number(rect.height) || 0));
            if (bottom > chatTop + 2) {
                const offsetPx = Math.round(chatTop - (Number(rect.top) || 0));
                return { mesid: String(rawId), mesOffsetPx: Math.max(0, offsetPx) };
            }
        }
    } catch {}
    return { mesid: null, mesOffsetPx: 0 };
}

/**
 * @param {HTMLElement | null} chatEl
 * @param {string} mesid
 * @returns {HTMLElement | null}
 */
function findMessageById(chatEl, mesid) {
    if (!chatEl || !mesid) return null;
    if (/^[A-Za-z0-9_-]+$/.test(mesid) && typeof chatEl.querySelector === 'function') {
        const direct = /** @type {HTMLElement | null} */ (chatEl.querySelector(`[mesid="${mesid}"]`));
        if (direct) return direct;
    }
    if (typeof chatEl.querySelectorAll === 'function') {
        const list = chatEl.querySelectorAll('.mes');
        for (let i = 0; i < list.length; i++) {
            if (list[i]?.getAttribute?.('mesid') === mesid) {
                return /** @type {HTMLElement} */ (list[i]);
            }
        }
    }
    return null;
}

/**
 * Initializes isolated per-device iOS WebKit Thin-Client (Jetsam Guard), visualViewport keyboard tracking,
 * background trim hooks, and local draft/scroll recovery.
 * @param {{
 *   getPrefs?: (() => Record<string, any> | null | undefined) | null,
 *   setPrefs?: ((next: Record<string, any>) => void) | null,
 *   onEmergencyTrim?: (() => void) | null,
 *   getChatKey?: (() => string) | null,
 *   win?: any,
 *   doc?: Document | null,
 *   nav?: any,
 *   loc?: any,
 *   storage?: Storage | null,
 *   nowFn?: () => number,
 * }} [opts]
 */
export function initIosThinClient(opts = {}) {
    const win = opts.win ?? (typeof window !== 'undefined' ? window : globalThis);
    const doc = opts.doc !== undefined ? opts.doc : (win?.document ?? (typeof document !== 'undefined' ? document : null));
    const nav = opts.nav !== undefined ? opts.nav : (win?.navigator ?? globalThis.navigator);
    const loc = opts.loc !== undefined ? opts.loc : (win?.location ?? globalThis.location);
    const storage = opts.storage !== undefined
        ? opts.storage
        : (() => {
            try { return win?.localStorage ?? globalThis.localStorage ?? null; } catch { return null; }
        })();
    const nowFn = typeof opts.nowFn === 'function' ? opts.nowFn : () => Date.now();
    const getPrefs = typeof opts.getPrefs === 'function' ? opts.getPrefs : () => readLocalPrefs(storage);
    const setPrefs = typeof opts.setPrefs === 'function' ? opts.setPrefs : (next) => writeLocalPrefs(storage, next);

    const profile = detectClientProfile(win, nav, loc);
    let mode = normalizeIosThinClientMode(getPrefs()?.iosThinClient);
    let tier = resolveIosThinClientTier(mode, profile);
    let active = tier !== 'off';
    applyIosThinClientGlobals(tier, doc);
    if (profile.isAndroidDesktopMode === true) {
        applyAndroidDesktopGuardClasses(profile, doc, true);
    }

    let destroyed = false;
    let vvBound = false;
    let winResizeBound = false;
    let runtimeListenersBound = false;
    let vvRafId = 0;
    /** @type {any} */
    let draftTimer = null;
    /** @type {any} */
    let focusOutTimer = null;
    /** @type {any} */
    let boundEventSource = null;
    /** @type {{ pu: Record<string, any>, origVal: any, localChunk: number, fallbackTimer: any } | null} */
    let pendingShowMoreRestore = null;

    const shouldAttachRuntime = () => Boolean(profile.isIOS || profile.isAndroid || profile.isMobileOrTablet || active);

    const getStContext = () => {
        try {
            return win?.SillyTavern?.getContext?.() || globalThis.SillyTavern?.getContext?.() || null;
        } catch {
            return null;
        }
    };

    const resolveChatMeta = () => {
        const ctx = getStContext();
        const chatId = ctx?.chatId ?? ctx?.getCurrentChatId?.() ?? '';
        const chid = ctx?.characterId;
        const charObj = (chid !== undefined && chid !== null && Array.isArray(ctx?.characters))
            ? ctx.characters[chid]
            : null;
        const avatar = String(charObj?.avatar || ctx?.groupId || '');
        const chatKey = String(chatId || opts.getChatKey?.() || '');
        return { chatKey, avatar };
    };

    const updateViewportVar = () => {
        const effH = computeEffectiveViewportHeight(win);
        if (effH <= 0) return;
        try {
            doc?.documentElement?.style?.setProperty?.('--st-vv-height', `${effH}px`);
        } catch {}
    };

    const scheduleVvUpdate = () => {
        if (destroyed || vvRafId) return;
        const raf = typeof win?.requestAnimationFrame === 'function'
            ? win.requestAnimationFrame.bind(win)
            : (typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null);
        if (raf) {
            let ran = false;
            const id = raf(() => {
                ran = true;
                vvRafId = 0;
                if (!destroyed) updateViewportVar();
            });
            vvRafId = ran ? 0 : id;
        } else {
            updateViewportVar();
        }
    };

    const clearFocusOutTimer = () => {
        if (focusOutTimer !== null) {
            try {
                if (typeof win?.clearTimeout === 'function') win.clearTimeout(focusOutTimer);
                else clearTimeout(focusOutTimer);
            } catch {}
            focusOutTimer = null;
        }
    };

    /** @param {Event} ev */
    const onFocusOut = (ev) => {
        if (destroyed || !shouldAttachRuntime()) return;
        const target = /** @type {any} */ (ev?.target || null);
        if (!target) return;
        const tag = String(target.tagName || '').toUpperCase();
        const ce = typeof target.getAttribute === 'function' ? target.getAttribute('contenteditable') : null;
        const isEditable = tag === 'INPUT'
            || tag === 'TEXTAREA'
            || tag === 'SELECT'
            || target.isContentEditable === true
            || (ce !== null && ce !== undefined && String(ce).toLowerCase() !== 'false');
        if (!isEditable) return;
        clearFocusOutTimer();
        const sched = typeof win?.setTimeout === 'function' ? win.setTimeout.bind(win) : setTimeout;
        focusOutTimer = sched(() => {
            focusOutTimer = null;
            if (!destroyed && shouldAttachRuntime()) scheduleVvUpdate();
        }, FOCUSOUT_VV_SYNC_MS);
    };

    const ensureViewportListeners = () => {
        if (!shouldAttachRuntime()) return;
        const vv = win?.visualViewport;
        if (!vvBound && vv && typeof vv.addEventListener === 'function') {
            vvBound = true;
            vv.addEventListener('resize', scheduleVvUpdate, { passive: true });
            vv.addEventListener('scroll', scheduleVvUpdate, { passive: true });
        }
        if (!winResizeBound) {
            winResizeBound = true;
            win?.addEventListener?.('resize', scheduleVvUpdate, { passive: true });
            win?.addEventListener?.('orientationchange', scheduleVvUpdate, { passive: true });
            doc?.addEventListener?.('focusout', onFocusOut, { passive: true });
        }
        updateViewportVar();
    };

    const isKeyboardOpen = () => {
        const vv = win?.visualViewport;
        const ih = Number(win?.innerHeight) || 0;
        if (!vv || !Number.isFinite(vv.height) || vv.height <= 0 || ih <= 0) return false;
        const effH = computeEffectiveViewportHeight(win);
        return effH > 0 && (ih - effH) >= KEYBOARD_OPEN_DELTA_PX;
    };

    const clearDraftTimer = () => {
        if (draftTimer !== null) {
            try { (win?.clearTimeout || clearTimeout)(draftTimer); } catch {}
            draftTimer = null;
        }
    };

    const saveRecoveryNow = () => {
        if (destroyed) return null;
        const ta = /** @type {HTMLTextAreaElement | null} */ (doc?.getElementById?.('send_textarea') || null);
        const draft = typeof ta?.value === 'string' ? ta.value : '';
        const { chatKey, avatar } = resolveChatMeta();
        const { mesid, mesOffsetPx } = captureVisibleScrollAnchor(doc);
        if (!chatKey && !draft && mesid === null) return null;
        /** @type {IosRecoveryRecord} */
        const rawRec = {
            chatKey,
            avatar,
            draft,
            mesid,
            mesOffsetPx,
            ts: nowFn(),
        };
        const { record, json } = fitRecoveryRecord(rawRec, IOS_RECOVERY_MAX_BYTES);
        try {
            storage?.setItem?.(IOS_RECOVERY_STORAGE_KEY, json);
        } catch {}
        return record;
    };

    const clearDraft = () => {
        clearDraftTimer();
        try {
            storage?.removeItem?.(IOS_RECOVERY_STORAGE_KEY);
        } catch {}
    };

    /**
     * @param {string} [chatKeyOverride]
     * @returns {{ restoredDraft: boolean, restoredScroll: boolean, reason?: string, record?: IosRecoveryRecord }}
     */
    const restoreRecoveryForChat = (chatKeyOverride) => {
        /** @type {IosRecoveryRecord | null} */
        let record = null;
        try {
            const raw = storage?.getItem?.(IOS_RECOVERY_STORAGE_KEY);
            if (!raw) return { restoredDraft: false, restoredScroll: false, reason: 'empty' };
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') record = parsed;
        } catch {
            return { restoredDraft: false, restoredScroll: false, reason: 'corrupt' };
        }
        if (!record) return { restoredDraft: false, restoredScroll: false, reason: 'empty' };

        const age = nowFn() - Number(record.ts || 0);
        if (!Number.isFinite(age) || age < 0 || age > IOS_RECOVERY_TTL_MS) {
            try { storage?.removeItem?.(IOS_RECOVERY_STORAGE_KEY); } catch {}
            return { restoredDraft: false, restoredScroll: false, reason: 'expired' };
        }

        const expectedChatKey = chatKeyOverride !== undefined ? String(chatKeyOverride || '') : resolveChatMeta().chatKey;
        if (!expectedChatKey || String(record.chatKey || '') !== expectedChatKey) {
            return { restoredDraft: false, restoredScroll: false, reason: 'chat_mismatch' };
        }

        let restoredDraft = false;
        const ta = /** @type {HTMLTextAreaElement | null} */ (doc?.getElementById?.('send_textarea') || null);
        if (ta && typeof record.draft === 'string' && record.draft.length > 0 && String(ta.value || '') === '') {
            ta.value = record.draft;
            try {
                const EvCtor = win?.Event || globalThis.Event;
                if (typeof EvCtor === 'function') {
                    ta.dispatchEvent(new EvCtor('input', { bubbles: true }));
                }
            } catch {}
            restoredDraft = true;
        }

        let restoredScroll = false;
        if (record.mesid !== null && record.mesid !== undefined && record.mesid !== '') {
            const chatEl = /** @type {HTMLElement | null} */ (doc?.getElementById?.('chat') || null);
            const targetMes = findMessageById(chatEl, String(record.mesid));
            if (chatEl && targetMes) {
                const offsetPx = Number.isFinite(Number(record.mesOffsetPx)) ? Math.max(0, Number(record.mesOffsetPx)) : 0;
                try {
                    if (typeof targetMes.getBoundingClientRect === 'function' && typeof chatEl.getBoundingClientRect === 'function') {
                        const cTop = Number(chatEl.getBoundingClientRect()?.top) || 0;
                        const mTop = Number(targetMes.getBoundingClientRect()?.top) || 0;
                        chatEl.scrollTop = Math.max(0, (Number(chatEl.scrollTop) || 0) + (mTop - cTop) + offsetPx);
                        restoredScroll = true;
                    } else if (typeof targetMes.offsetTop === 'number' && Number.isFinite(targetMes.offsetTop)) {
                        chatEl.scrollTop = Math.max(0, targetMes.offsetTop + offsetPx);
                        restoredScroll = true;
                    } else if (typeof targetMes.scrollIntoView === 'function') {
                        targetMes.scrollIntoView({ block: 'start' });
                        restoredScroll = true;
                    }
                } catch {}
            }
        }

        return { restoredDraft, restoredScroll, record };
    };

    const runEmergencyTrim = () => {
        if (!active) return;
        try { opts.onEmergencyTrim?.(); } catch {}
        try { globalThis.__ST_V8_TRIM_MEDIA_LRU__?.(); } catch {}
        try { globalThis.__ST_IOS_EMERGENCY_TRIM__?.(); } catch {}
    };

    /** @param {Event} ev */
    const onInput = (ev) => {
        if (destroyed || !shouldAttachRuntime()) return;
        if (!boundEventSource) bindStEvents();
        const target = /** @type {HTMLTextAreaElement | null} */ (ev?.target || null);
        if (!target || target.id !== 'send_textarea') return;
        clearDraftTimer();
        const sched = typeof win?.setTimeout === 'function' ? win.setTimeout.bind(win) : setTimeout;
        draftTimer = sched(() => {
            draftTimer = null;
            if (destroyed || !shouldAttachRuntime()) return;
            if (!target.value) clearDraft();
            else saveRecoveryNow();
        }, DRAFT_DEBOUNCE_MS);
    };

    const onVisibilityChange = () => {
        if (destroyed || !shouldAttachRuntime()) return;
        const isHidden = doc?.visibilityState === 'hidden';
        try { doc?.documentElement?.classList?.toggle?.('st-page-hidden', isHidden); } catch {}
        if (!isHidden) return;
        clearDraftTimer();
        saveRecoveryNow();
        runEmergencyTrim();
    };

    const onPageHide = () => {
        if (destroyed || !shouldAttachRuntime()) return;
        clearDraftTimer();
        saveRecoveryNow();
        runEmergencyTrim();
    };

    const onBubbleClick = () => {
        restorePendingShowMoreTruncation();
    };

    const restorePendingShowMoreTruncation = () => {
        const pending = pendingShowMoreRestore;
        if (!pending) return;
        pendingShowMoreRestore = null;
        if (pending.fallbackTimer !== null) {
            try { (win?.clearTimeout || clearTimeout)(pending.fallbackTimer); } catch {}
        }
        try { doc?.removeEventListener?.('click', onBubbleClick, false); } catch {}
        try {
            if (pending.pu.chat_truncation === pending.localChunk) {
                pending.pu.chat_truncation = pending.origVal;
            }
        } catch {}
    };

    /** @param {Event} ev */
    const onCaptureClick = (ev) => {
        if (destroyed || !active) return;
        const target = /** @type {Element | null} */ (ev?.target || null);
        const btn = target && typeof target.closest === 'function'
            ? target.closest('#show_more_messages')
            : (target?.id === 'show_more_messages' ? target : null);
        if (!btn) return;
        try {
            const pu = getStContext()?.powerUserSettings;
            if (!pu || Number(pu.chat_truncation) !== 0) return;
            restorePendingShowMoreTruncation();
            const origVal = pu.chat_truncation;
            const defaultChunk = tier === 'ultra' ? ULTRA_IOS_CHAT_TRUNCATION : DEFAULT_IOS_CHAT_TRUNCATION;
            const localChunk = Number(globalThis.__ST_LOCAL_CHAT_TRUNCATION__) || defaultChunk;
            pu.chat_truncation = localChunk;
            const sched = typeof win?.setTimeout === 'function' ? win.setTimeout.bind(win) : setTimeout;
            const fallbackTimer = sched(() => restorePendingShowMoreTruncation(), 0);
            pendingShowMoreRestore = { pu, origVal, localChunk, fallbackTimer };
            doc?.addEventListener?.('click', onBubbleClick, { once: true });
        } catch {}
    };

    const onWiCacheReady = () => {
        if (!destroyed && active) capWiRegexCache(globalThis, tier);
    };

    const onChatLoaded = () => {
        if (!destroyed && shouldAttachRuntime()) restoreRecoveryForChat();
    };
    const onMessageSent = () => {
        if (!destroyed && shouldAttachRuntime()) clearDraft();
    };

    /** @type {Array<{ ev: string, fn: Function }>} */
    const stHooks = [];
    const bindStEvents = () => {
        if (boundEventSource || destroyed || !shouldAttachRuntime()) return;
        const ctx = getStContext();
        const evSrc = ctx?.eventSource;
        const evTypes = ctx?.eventTypes;
        if (!evSrc || typeof evSrc.on !== 'function' || !evTypes) return;
        boundEventSource = evSrc;
        const loadEv = evTypes.CHAT_LOADED || evTypes.CHAT_CHANGED;
        if (loadEv) {
            evSrc.on(loadEv, onChatLoaded);
            stHooks.push({ ev: loadEv, fn: onChatLoaded });
        }
        if (evTypes.MESSAGE_SENT) {
            evSrc.on(evTypes.MESSAGE_SENT, onMessageSent);
            stHooks.push({ ev: evTypes.MESSAGE_SENT, fn: onMessageSent });
        }
    };

    const onDomReady = () => {
        if (!destroyed && shouldAttachRuntime()) bindStEvents();
    };

    const ensureRuntimeListeners = () => {
        if (destroyed || runtimeListenersBound || !shouldAttachRuntime()) return;
        runtimeListenersBound = true;
        ensureViewportListeners();
        bindStEvents();
        doc?.addEventListener?.('DOMContentLoaded', onDomReady, { once: true });
        doc?.addEventListener?.('input', onInput, { passive: true });
        doc?.addEventListener?.('visibilitychange', onVisibilityChange);
        doc?.addEventListener?.('click', onCaptureClick, true);
        win?.addEventListener?.('click', onBubbleClick, false);
        win?.addEventListener?.('pagehide', onPageHide);
        win?.addEventListener?.('st-wi-cache-ready', onWiCacheReady);
    };

    const detachRuntimeListeners = () => {
        clearDraftTimer();
        clearFocusOutTimer();
        restorePendingShowMoreTruncation();
        if (vvRafId) {
            try { (win?.cancelAnimationFrame || cancelAnimationFrame)(vvRafId); } catch {}
            vvRafId = 0;
        }
        if (vvBound) {
            vvBound = false;
            try {
                win?.visualViewport?.removeEventListener?.('resize', scheduleVvUpdate);
                win?.visualViewport?.removeEventListener?.('scroll', scheduleVvUpdate);
            } catch {}
        }
        if (winResizeBound) {
            winResizeBound = false;
            try {
                win?.removeEventListener?.('resize', scheduleVvUpdate);
                win?.removeEventListener?.('orientationchange', scheduleVvUpdate);
                doc?.removeEventListener?.('focusout', onFocusOut);
            } catch {}
        }
        if (runtimeListenersBound) {
            runtimeListenersBound = false;
            try { doc?.documentElement?.classList?.remove?.('st-page-hidden'); } catch {}
            try {
                doc?.removeEventListener?.('DOMContentLoaded', onDomReady);
                doc?.removeEventListener?.('input', onInput);
                doc?.removeEventListener?.('visibilitychange', onVisibilityChange);
                doc?.removeEventListener?.('click', onCaptureClick, true);
                doc?.removeEventListener?.('click', onBubbleClick, false);
                win?.removeEventListener?.('click', onBubbleClick, false);
                win?.removeEventListener?.('pagehide', onPageHide);
                win?.removeEventListener?.('st-wi-cache-ready', onWiCacheReady);
            } catch {}
        }
        if (boundEventSource && typeof boundEventSource.off === 'function') {
            for (const h of stHooks) {
                try { boundEventSource.off(h.ev, h.fn); } catch {}
            }
        }
        stHooks.length = 0;
        boundEventSource = null;
    };

    ensureRuntimeListeners();

    /**
     * @param {IosThinClientMode | string} nextMode
     * @returns {{ mode: IosThinClientMode, tier: IosThinClientTier, active: boolean }}
     */
    const setMode = (nextMode) => {
        mode = normalizeIosThinClientMode(nextMode);
        tier = resolveIosThinClientTier(mode, profile);
        active = tier !== 'off';
        const cur = getPrefs();
        const nextPrefs = cur && typeof cur === 'object'
            ? { ...cur, iosThinClient: mode }
            : { iosThinClient: mode };
        try { setPrefs(nextPrefs); } catch {}
        applyIosThinClientGlobals(tier, doc);
        if (shouldAttachRuntime()) ensureRuntimeListeners();
        else detachRuntimeListeners();
        return { mode, tier, active };
    };

    const controller = {
        get active() { return active; },
        get mode() { return mode; },
        get tier() { return tier; },
        profile,
        isKeyboardOpen,
        setMode,
        saveRecoveryNow,
        restoreRecoveryForChat,
        clearDraft,
        destroy() {
            if (destroyed) return;
            destroyed = true;
            detachRuntimeListeners();
            applyIosThinClientGlobals('off', doc);
            applyAndroidDesktopGuardClasses(profile, doc, false);
            if (globalThis.__ST_IOS_THIN_CONTROLLER__ === controller) {
                delete globalThis.__ST_IOS_THIN_CONTROLLER__;
            }
        },
    };

    globalThis.__ST_IOS_THIN_CONTROLLER__ = controller;
    return controller;
}

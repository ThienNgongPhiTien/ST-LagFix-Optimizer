// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
export const RECENT_UNVIRTUALIZED_MES_COUNT = 2;
export const CV_VIRT_MIN_MES_COUNT = 12;
export const CV_VIRT_KEEP_RECENT = 6;
export const OFFSCREEN_DEHYD_MIN_DOM_NODES = 12000;
export const OFFSCREEN_DEHYD_KEEP_RECENT = 25;
export const OFFSCREEN_DEHYD_MIN_DISTANCE_PX = 2500;
export const OFFSCREEN_DEHYD_REHYDRATE_MARGIN_PX = 1800;
export const UI_SCROLL_LOCK_MS = 140;
export const HEAVY_IDLE_SETTLE_MS = 950;
export const IMG_PROXY_ENDPOINT = '/api/plugins/st-lagfix-server/img-proxy';

const IOS_RECENT_UNVIRTUALIZED_MES_COUNT = 1;
const IOS_DEHYD_MIN_DOM_NODES = 3000;
const IOS_DEHYD_MIN_MES_COUNT = 14;
const IOS_DEHYD_KEEP_RECENT = 6;
const IOS_DEHYD_MIN_DISTANCE_PX = 1200;
const IOS_DEHYD_REHYDRATE_MARGIN_PX = 900;
const IOS_EMERGENCY_KEEP_RECENT = 4;
const IOS_IFRAME_MAX_ACTIVE = 2;
const IOS_IFRAME_UNLOAD_DISTANCE_PX = 1200;
const IOS_IFRAME_LIFE_MARGIN_PX = 150;
const IOS_PROXY_MAX_WIDTH = 960;

const ULTRA_DEHYD_MIN_DOM_NODES = 1800;
const ULTRA_DEHYD_MIN_MES_COUNT = 8;
const ULTRA_DEHYD_KEEP_RECENT = 4;
const ULTRA_DEHYD_MIN_DISTANCE_PX = 700;
const ULTRA_DEHYD_REHYDRATE_MARGIN_PX = 600;
const ULTRA_IFRAME_MAX_ACTIVE = 1;
const ULTRA_IFRAME_UNLOAD_DISTANCE_PX = 700;
const ULTRA_PROXY_MAX_WIDTH = 640;

const IMG_PROXY_SKIP_EXT_RE = /\.(?:gif|apng|mp4|webm|svg|svgz)$/i;
const BG_CSS_URL_RE = /^url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]+))\s*\)$/i;
const _imgProxyFallbackBound = new WeakSet();
const _imgProxyOrigSrcMap = new WeakMap();

/**
 * @returns {boolean}
 */
export function isIosUltraTier() {
    return typeof globalThis !== 'undefined' && globalThis.__ST_IOS_THIN_TIER__ === 'ultra';
}

/**
 * @returns {boolean}
 */
export function isIosThinActive() {
    if (typeof globalThis === 'undefined') return false;
    return globalThis.__ST_IOS_THIN_CLIENT__ === true
        || globalThis.__ST_IOS_THIN_TIER__ === 'standard'
        || globalThis.__ST_IOS_THIN_TIER__ === 'ultra';
}

/**
 * @returns {number}
 */
function getActiveIosIframeMaxActive() {
    return isIosUltraTier() ? ULTRA_IFRAME_MAX_ACTIVE : IOS_IFRAME_MAX_ACTIVE;
}

/**
 * @returns {number}
 */
function getActiveIosIframeUnloadDistance() {
    return isIosUltraTier() ? ULTRA_IFRAME_UNLOAD_DISTANCE_PX : IOS_IFRAME_UNLOAD_DISTANCE_PX;
}

/**
 * Resolves the active page origin for URL validation.
 * @param {string | undefined} [originOverride]
 * @returns {string}
 */
function resolveProxyBaseOrigin(originOverride) {
    return originOverride
        || (typeof location !== 'undefined' && location.origin && location.origin !== 'null'
            ? location.origin
            : 'http://localhost.invalid');
}

/**
 * Validates and sanitizes an original `/user/images/*` URL before assigning it back to `img.src`.
 * @param {unknown} rawSrc
 * @param {string} baseOrigin
 * @returns {string}
 */
function sanitizeSafeProxyOrigSrc(rawSrc, baseOrigin) {
    if (typeof rawSrc !== 'string') return '';
    const trimmed = rawSrc.trim();
    if (!trimmed || trimmed.includes('\\') || trimmed.includes(IMG_PROXY_ENDPOINT)) return '';
    for (let i = 0; i < trimmed.length; i++) {
        const code = trimmed.charCodeAt(i);
        if (code <= 0x1F || code === 0x7F) return '';
    }
    const safe = trimmed.replace(/[<>"'`]/g, '');
    if (safe !== trimmed) return '';
    if (/^(?:data|blob|javascript|vbscript):/i.test(safe)) return '';
    try {
        const parsed = new URL(safe, baseOrigin);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
        if (parsed.origin !== baseOrigin) return '';
        const pathname = parsed.pathname || '';
        if (!pathname.startsWith('/user/images/')) return '';
        if (pathname.split('/').some((seg) => seg === '..')) return '';
        return safe;
    } catch {
        return '';
    }
}

/**
 * Checks whether a hostname refers to the local loopback interface.
 * @param {string | null | undefined} hostname
 * @returns {boolean}
 */
export function isLoopbackHost(hostname) {
    const clean = String(hostname || '').trim().toLowerCase().replace(/^\[(.*)\]$/, '$1').replace(/\.+$/, '');
    if (!clean) return true;
    return clean === '127.0.0.1'
        || clean === 'localhost'
        || clean === '::1'
        || clean === '0.0.0.0'
        || clean.endsWith('.localhost');
}

/**
 * Evaluates whether the server display-proxy should be active (`auto` = Android/LAN only, OFF on PC loopback).
 * @param {unknown} [mode]
 * @param {{ userAgent?: string, hostname?: string }} [env]
 * @returns {boolean}
 */
export function shouldEnableDisplayImageProxy(mode = 'auto', env = {}) {
    const normalized = String(mode ?? 'auto').trim().toLowerCase();
    if (normalized === 'off') return false;
    if (normalized === 'on') return true;
    if (isIosThinActive()) return true;
    const ua = env.userAgent !== undefined
        ? String(env.userAgent || '')
        : (typeof navigator !== 'undefined' ? String(navigator.userAgent || '') : '');
    if (/Android/i.test(ua)) return true;
    const host = env.hostname !== undefined
        ? String(env.hostname || '')
        : (typeof location !== 'undefined' ? String(location.hostname || '') : '');
    if (!host.trim()) return false;
    return !isLoopbackHost(host);
}

/**
 * Builds a bounded display-proxy URL for eligible same-origin `/user/images/*` assets, or `null` when skipped.
 * @param {unknown} rawSrc
 * @param {{ width?: number, columnWidthPx?: number, dpr?: number, origin?: string }} [opts]
 * @returns {string | null}
 */
export function buildDisplayProxyUrl(rawSrc, opts = {}) {
    if (typeof rawSrc !== 'string') return null;
    const trimmed = rawSrc.trim();
    if (!trimmed || trimmed.includes(IMG_PROXY_ENDPOINT)) return null;
    if (/^(?:data|blob|javascript|vbscript):/i.test(trimmed)) return null;
    if (trimmed.includes('\\')) return null;

    const baseOrigin = resolveProxyBaseOrigin(opts.origin);
    /** @type {URL} */
    let parsed;
    try {
        parsed = new URL(trimmed, baseOrigin);
    } catch {
        return null;
    }
    if (parsed.origin !== baseOrigin) return null;
    const pathname = parsed.pathname || '';
    if (!pathname.startsWith('/user/images/')) return null;
    if (pathname.split('/').some((seg) => seg === '..')) return null;
    if (IMG_PROXY_SKIP_EXT_RE.test(pathname)) return null;

    const isUltra = isIosUltraTier();
    const iosThin = isIosThinActive();
    const iosProxyCap = isUltra ? ULTRA_PROXY_MAX_WIDTH : IOS_PROXY_MAX_WIDTH;
    let targetW;
    if (Number.isFinite(Number(opts.width)) && Number(opts.width) > 0) {
        const maxW = iosThin ? iosProxyCap : 2048;
        targetW = Math.max(128, Math.min(maxW, Math.round(Number(opts.width))));
    } else if (iosThin) {
        const defaultColW = isUltra ? 375 : 430;
        const colW = Number.isFinite(Number(opts.columnWidthPx)) && Number(opts.columnWidthPx) > 0
            ? Number(opts.columnWidthPx)
            : defaultColW;
        const rawPx = Math.ceil(((colW || defaultColW) * 1.5) / 64) * 64;
        targetW = Math.max(128, Math.min(iosProxyCap, rawPx));
    } else {
        const colW = Number.isFinite(Number(opts.columnWidthPx)) && Number(opts.columnWidthPx) > 0
            ? Number(opts.columnWidthPx)
            : 720;
        const rawDpr = Number.isFinite(Number(opts.dpr)) && Number(opts.dpr) > 0
            ? Number(opts.dpr)
            : (typeof window !== 'undefined' && Number(window.devicePixelRatio) > 0 ? Number(window.devicePixelRatio) : 1);
        const effDpr = Math.min(2, Math.max(1, rawDpr));
        const rawPx = Math.ceil((colW * effDpr) / 64) * 64;
        targetW = Math.max(128, Math.min(2048, rawPx));
    }
    return `${IMG_PROXY_ENDPOINT}?src=${encodeURIComponent(pathname)}&w=${targetW}`;
}

/**
 * Rewrites ONLY `#bg1.style.backgroundImage` in DOM to the server Display-Proxy with one-shot probe error fallback.
 * Never mutates SillyTavern settings or metadata objects.
 * @param {any} bgEl
 * @param {{
 *   active?: boolean,
 *   maxWidth?: number,
 *   probeImageFn?: ((url: string, callbacks: { onLoad: () => void, onError: () => void }) => any) | null,
 * }} [opts]
 * @returns {{ rewritten: boolean, restored: boolean, proxyUrl: string | null, reason?: string }}
 */
export function rewriteBackgroundElementProxy(bgEl, { active = false, maxWidth = undefined, probeImageFn = null } = {}) {
    if (!bgEl || !bgEl.style) {
        return { rewritten: false, restored: false, proxyUrl: null, reason: 'no_element' };
    }
    const rawBg = String(bgEl.style.backgroundImage || '').trim();
    if (active !== true) {
        const origBg = bgEl.dataset?.stOrigBgImage || '';
        if (origBg && rawBg.includes(IMG_PROXY_ENDPOINT)) {
            bgEl.style.backgroundImage = origBg;
            if (bgEl.dataset) {
                delete bgEl.dataset.stOrigBgImage;
                delete bgEl.dataset.stBgProxyFailed;
                delete bgEl.dataset.stBgProxyFailedFor;
            }
            return { rewritten: false, restored: true, proxyUrl: null };
        }
        return { rewritten: false, restored: false, proxyUrl: null, reason: 'inactive' };
    }

    if (typeof globalThis !== 'undefined' && globalThis.__ST_V10_PLUGIN_AVAIL__ === false) {
        return { rewritten: false, restored: false, proxyUrl: null, reason: 'plugin_unavailable' };
    }
    if (!rawBg || rawBg.toLowerCase() === 'none') {
        return { rewritten: false, restored: false, proxyUrl: null, reason: 'empty' };
    }
    const isUltra = isIosUltraTier();
    const iosThin = isIosThinActive();
    const defaultW = isUltra ? ULTRA_PROXY_MAX_WIDTH : IOS_PROXY_MAX_WIDTH;
    const upperW = iosThin ? defaultW : 2048;
    const reqW = Number.isFinite(Number(maxWidth)) && Number(maxWidth) > 0 ? Math.round(Number(maxWidth)) : defaultW;
    const clampedW = Math.max(128, Math.min(upperW, reqW));

    let effectiveRawBg = rawBg;
    const curMatch = rawBg.match(BG_CSS_URL_RE);
    if (!curMatch) {
        return { rewritten: false, restored: false, proxyUrl: null, reason: 'unsupported_css' };
    }
    const curUrl = String(curMatch[1] ?? curMatch[2] ?? curMatch[3] ?? '').trim();
    if (!curUrl) {
        return { rewritten: false, restored: false, proxyUrl: null, reason: 'already_proxied' };
    }
    if (curUrl.includes(IMG_PROXY_ENDPOINT)) {
        const savedOrig = String(bgEl.dataset?.stOrigBgImage || '').trim();
        const curWidthMatch = curUrl.match(/[?&]w=(\d+)/);
        const curW = curWidthMatch ? Number(curWidthMatch[1]) : 0;
        if (!savedOrig || curW === clampedW) {
            return { rewritten: false, restored: false, proxyUrl: curUrl, reason: 'already_proxied' };
        }
        effectiveRawBg = savedOrig;
    }

    const match = effectiveRawBg.match(BG_CSS_URL_RE);
    if (!match) {
        return { rewritten: false, restored: false, proxyUrl: null, reason: 'unsupported_css' };
    }
    const rawUrl = String(match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (!rawUrl || rawUrl.includes(IMG_PROXY_ENDPOINT)) {
        return { rewritten: false, restored: false, proxyUrl: rawUrl || null, reason: 'already_proxied' };
    }
    if (rawUrl.includes('\\') || /[<>"'`]/.test(rawUrl)) {
        return { rewritten: false, restored: false, proxyUrl: null, reason: 'unsafe_chars' };
    }
    for (let i = 0; i < rawUrl.length; i++) {
        const code = rawUrl.charCodeAt(i);
        if (code <= 0x1F || code === 0x7F) {
            return { rewritten: false, restored: false, proxyUrl: null, reason: 'control_chars' };
        }
    }
    if (/^(?:data|blob|javascript|vbscript|https?):/i.test(rawUrl) || rawUrl.startsWith('//')) {
        return { rewritten: false, restored: false, proxyUrl: null, reason: 'non_local' };
    }

    let localPath = '';
    if (rawUrl.startsWith('/backgrounds/')) localPath = rawUrl;
    else if (rawUrl.startsWith('backgrounds/')) localPath = `/${rawUrl}`;
    else if (rawUrl.startsWith('./backgrounds/')) localPath = `/${rawUrl.slice(2)}`;
    else return { rewritten: false, restored: false, proxyUrl: null, reason: 'not_backgrounds' };

    if (localPath.split('/').some((seg) => seg === '..')) {
        return { rewritten: false, restored: false, proxyUrl: null, reason: 'traversal' };
    }
    /** @type {URL} */
    let parsed;
    try {
        parsed = new URL(localPath, 'http://localhost.invalid');
    } catch {
        return { rewritten: false, restored: false, proxyUrl: null, reason: 'malformed_url' };
    }
    const pathname = parsed.pathname || '';
    if (!pathname.startsWith('/backgrounds/') || pathname === '/backgrounds/' || pathname.split('/').some((seg) => seg === '..')) {
        return { rewritten: false, restored: false, proxyUrl: null, reason: 'invalid_path' };
    }
    if (IMG_PROXY_SKIP_EXT_RE.test(pathname)) {
        return { rewritten: false, restored: false, proxyUrl: null, reason: 'skipped_ext' };
    }
    if (bgEl.dataset?.stBgProxyFailedFor === effectiveRawBg) {
        return { rewritten: false, restored: false, proxyUrl: null, reason: 'previous_probe_failed' };
    }

    const proxyUrl = `${IMG_PROXY_ENDPOINT}?src=${encodeURIComponent(pathname)}&w=${clampedW}`;

    if (bgEl.dataset) {
        if (bgEl.dataset.stOrigBgImage !== effectiveRawBg) {
            bgEl.dataset.stOrigBgImage = effectiveRawBg;
        }
        delete bgEl.dataset.stBgProxyFailed;
        delete bgEl.dataset.stBgProxyFailedFor;
    }
    bgEl.style.backgroundImage = `url("${proxyUrl}")`;

    let settled = false;
    const onProbeError = () => {
        if (settled) return;
        settled = true;
        if (bgEl.dataset) {
            bgEl.dataset.stBgProxyFailed = '1';
            bgEl.dataset.stBgProxyFailedFor = effectiveRawBg;
        }
        const curBg = String(bgEl.style?.backgroundImage || '');
        if (curBg.includes(proxyUrl) && bgEl.dataset?.stOrigBgImage) {
            bgEl.style.backgroundImage = bgEl.dataset.stOrigBgImage;
        }
    };
    const onProbeLoad = () => {
        if (settled) return;
        settled = true;
        if (bgEl.dataset) {
            delete bgEl.dataset.stBgProxyFailed;
            delete bgEl.dataset.stBgProxyFailedFor;
        }
    };

    if (typeof probeImageFn === 'function') {
        try {
            const res = probeImageFn(proxyUrl, { onLoad: onProbeLoad, onError: onProbeError });
            if (res === false) {
                onProbeError();
            } else if (res && typeof res.then === 'function') {
                Promise.resolve(res).then(
                    (ok) => {
                        if (ok === false) onProbeError();
                        else onProbeLoad();
                        return undefined;
                    },
                    () => {
                        onProbeError();
                        return undefined;
                    },
                );
            }
        } catch {
            onProbeError();
        }
    } else if (typeof Image === 'function') {
        const probe = new Image();
        const cleanupProbe = () => {
            probe.removeEventListener('load', handleLoad);
            probe.removeEventListener('error', handleError);
        };
        const handleLoad = () => { cleanupProbe(); onProbeLoad(); };
        const handleError = () => { cleanupProbe(); onProbeError(); };
        probe.addEventListener('load', handleLoad, { once: true });
        probe.addEventListener('error', handleError, { once: true });
        probe.src = proxyUrl;
    }

    return { rewritten: true, restored: false, proxyUrl };
}

/**
 * Attaches a one-shot error fallback restoring `data-st-orig-src` if the server plugin is disabled or returns an error.
 * @param {any} el
 * @param {string} [originOverride]
 */
function attachImgProxyErrorFallback(el, originOverride) {
    if (!el || _imgProxyFallbackBound.has(el)) return;
    _imgProxyFallbackBound.add(el);
    const restoreOrig = () => {
        _imgProxyFallbackBound.delete(el);
        if (typeof el.removeEventListener === 'function') {
            el.removeEventListener('error', restoreOrig);
        }
        const cur = (typeof el.getAttribute === 'function' ? el.getAttribute('src') : null) || el.src || '';
        if (!cur.includes(IMG_PROXY_ENDPOINT)) return;
        const orig = _imgProxyOrigSrcMap.get(el)
            || (typeof el.getAttribute === 'function' ? el.getAttribute('data-st-orig-src') : null)
            || el.dataset?.stOrigSrc
            || '';
        const safeOrig = sanitizeSafeProxyOrigSrc(orig, resolveProxyBaseOrigin(originOverride));
        if (typeof el.setAttribute === 'function') el.setAttribute('data-st-proxy-failed', '1');
        else if (el.dataset) el.dataset.stProxyFailed = '1';
        if (safeOrig && cur !== safeOrig) el.src = safeOrig;
    };
    if (typeof el.addEventListener === 'function') {
        el.addEventListener('error', restoreOrig, { once: true });
    } else {
        const prev = el.onerror;
        el.onerror = function onImgProxyErr(ev) {
            el.onerror = prev || null;
            restoreOrig();
            if (typeof prev === 'function') return prev.call(this, ev);
            return undefined;
        };
    }
}

/**
 * Rewrites eligible `/user/images/*` elements to the display-proxy when enabled, or restores originals when disabled.
 * @param {Element | Document | any} scope
 * @param {{ prefs?: Record<string, any>, userAgent?: string, hostname?: string, origin?: string, dpr?: number, width?: number, columnWidthPx?: number }} [opts]
 */
export function applyDisplayImageProxy(scope, opts = {}) {
    if (!scope || typeof scope.querySelectorAll !== 'function') return;
    const mode = opts?.prefs?.displayImageProxy ?? 'auto';
    const pluginDisabled = typeof globalThis !== 'undefined' && globalThis.__ST_V10_PLUGIN_AVAIL__ === false;
    const enabled = !pluginDisabled && shouldEnableDisplayImageProxy(mode, opts);
    const candidates = scope.querySelectorAll('img[src*="user/images/"], img[data-st-orig-src]');
    if (!candidates || candidates.length === 0) return;

    const columnWidthPx = Number.isFinite(Number(opts.columnWidthPx)) && Number(opts.columnWidthPx) > 0
        ? Number(opts.columnWidthPx)
        : (Number(/** @type {any} */ (scope).clientWidth) > 0 ? Number(/** @type {any} */ (scope).clientWidth) : 720);

    const baseOrigin = resolveProxyBaseOrigin(opts.origin);
    for (let i = 0; i < candidates.length; i++) {
        const el = /** @type {any} */ (candidates[i]);
        if (!el) continue;
        const curSrc = (typeof el.getAttribute === 'function' ? el.getAttribute('src') : null) || el.src || '';
        const origSrc = (typeof el.getAttribute === 'function' ? el.getAttribute('data-st-orig-src') : null)
            || el.dataset?.stOrigSrc
            || '';

        if (!enabled) {
            if (origSrc && curSrc.includes(IMG_PROXY_ENDPOINT)) {
                const safeOrig = sanitizeSafeProxyOrigSrc(_imgProxyOrigSrcMap.get(el) || origSrc, baseOrigin);
                if (safeOrig) el.src = safeOrig;
                _imgProxyOrigSrcMap.delete(el);
                if (typeof el.removeAttribute === 'function') el.removeAttribute('data-st-orig-src');
                else if (el.dataset) delete el.dataset.stOrigSrc;
            }
            continue;
        }

        const failed = (typeof el.getAttribute === 'function' ? el.getAttribute('data-st-proxy-failed') : null)
            || el.dataset?.stProxyFailed;
        if (failed === '1') continue;

        if (curSrc.includes(IMG_PROXY_ENDPOINT)) {
            if (origSrc) {
                attachImgProxyErrorFallback(el, baseOrigin);
                const safeOrig = sanitizeSafeProxyOrigSrc(origSrc, baseOrigin);
                const nextProxyUrl = safeOrig ? buildDisplayProxyUrl(safeOrig, { ...opts, columnWidthPx, origin: baseOrigin }) : null;
                if (nextProxyUrl && curSrc !== nextProxyUrl && !curSrc.endsWith(nextProxyUrl)) el.src = nextProxyUrl;
            }
            continue;
        }

        const proxyUrl = buildDisplayProxyUrl(curSrc, { ...opts, columnWidthPx, origin: baseOrigin });
        if (!proxyUrl) continue;

        const safeOrig = sanitizeSafeProxyOrigSrc(curSrc, baseOrigin);
        if (!safeOrig) continue;
        _imgProxyOrigSrcMap.set(el, safeOrig);
        if (typeof el.setAttribute === 'function') el.setAttribute('data-st-orig-src', safeOrig);
        else if (el.dataset) el.dataset.stOrigSrc = safeOrig;
        attachImgProxyErrorFallback(el, baseOrigin);
        el.src = proxyUrl;
    }
}

const PANEL_SCROLL_LOCK_IDS = new Set([
    'select_chat_div',
    'rm_print_characters_block',
    'completion_prompt_manager_list',
    'left-nav-panel',
    'right-nav-panel',
]);

/**
 * @typedef {HTMLElement & { _stHasIframeWrap?: boolean }} MesHtmlElement
 */

/**
 * @param {Element | null | undefined} el
 * @param {number} [keepCount]
 * @returns {boolean}
 */
export function isInNewestMessages(el, keepCount = RECENT_UNVIRTUALIZED_MES_COUNT) {
    const mes = el?.classList?.contains('mes') ? el : el?.closest?.('#chat .mes');
    if (!mes) return true;
    let newerMes = 0;
    let cur = mes.nextElementSibling;
    while (cur) {
        if (cur.classList?.contains('mes')) {
            newerMes++;
            if (newerMes >= keepCount) return false;
        }
        cur = cur.nextElementSibling;
    }
    return true;
}

/**
 * @param {string} str
 * @returns {string}
 */
function hashCssTextFast(str) {
    let h1 = (2166136261 ^ str.length) | 0;
    let h2 = Math.imul(3735928559 ^ str.length, 2654435761) | 0;
    for (let i = 0; i < str.length; i++) {
        const c = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 16777619);
        h2 = Math.imul(h2 ^ ((c << 5) ^ i), 2246822519);
    }
    return `${str.length}_${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}`;
}

const SHARED_MES_STYLE_LAYER = 'st-mes-shared';
const FORBIDDEN_ADOPT_AT_RULE_RE = /@(?:import|charset)\b/i;

/**
 * @typedef {{ css: string, styleEl: HTMLStyleElement | null, sheet: CSSStyleSheet | null, replacedEls: Set<HTMLStyleElement> }} SharedChatStyleEntry
 * @typedef {{
 *   containerId: string,
 *   byHash: Map<string, SharedChatStyleEntry>,
 *   adoptedSheets: Map<string, CSSStyleSheet>,
 *   seenCounts: Map<string, number>,
 *   seenFirstEls: Map<string, WeakRef<HTMLStyleElement> | HTMLStyleElement>,
 *   useAdoptedStyleSheets: boolean,
 * }} ChatStyleDedupeState
 */

/**
 * @returns {ChatStyleDedupeState}
 */
export function createChatStyleDedupeState() {
    return {
        containerId: 'st-v12-shared-mes-styles',
        byHash: new Map(),
        adoptedSheets: new Map(),
        seenCounts: new Map(),
        seenFirstEls: new Map(),
        useAdoptedStyleSheets: true,
    };
}

/**
 * @param {string} css
 * @param {Document | null | undefined} doc
 * @returns {boolean}
 */
export function canAdoptSharedCss(css, doc) {
    if (!css || typeof css !== 'string') return false;
    if (FORBIDDEN_ADOPT_AT_RULE_RE.test(css)) return false;
    const SheetCtor = typeof CSSStyleSheet === 'function' ? CSSStyleSheet : null;
    if (!SheetCtor || typeof SheetCtor.prototype?.replaceSync !== 'function') return false;
    if (!doc || !Array.isArray(doc.adoptedStyleSheets)) return false;
    return true;
}

/**
 * @param {WeakRef<HTMLStyleElement> | HTMLStyleElement | undefined} ref
 * @returns {HTMLStyleElement | null}
 */
function derefStyleEl(ref) {
    if (!ref) return null;
    if (typeof WeakRef === 'function' && ref instanceof WeakRef) {
        return ref.deref() || null;
    }
    return /** @type {HTMLStyleElement} */ (ref);
}

/**
 * @param {HTMLStyleElement} el
 * @param {string} hash
 * @param {SharedChatStyleEntry} entry
 * @returns {boolean}
 */
function disableStyleElement(el, hash, entry) {
    if (!el || el.dataset?.stDeduped) return false;
    if (el.dataset) el.dataset.stDeduped = hash;
    el.disabled = true;
    el.textContent = '';
    entry.replacedEls.add(el);
    return true;
}

/**
 * @param {string} css
 * @param {string} hash
 * @param {ChatStyleDedupeState} styleState
 * @param {Document | null | undefined} doc
 * @param {Element | null} [anchorEl]
 * @returns {SharedChatStyleEntry | null}
 */
function promoteSharedStyleEntry(css, hash, styleState, doc, anchorEl = null) {
    const existing = styleState.byHash.get(hash);
    if (existing) return existing;
    if (!doc) return null;

    if (styleState.useAdoptedStyleSheets !== false && canAdoptSharedCss(css, doc)) {
        try {
            const sheet = new CSSStyleSheet();
            // Wrapping in a named layer keeps unlayered user.css/theme rules higher priority.
            sheet.replaceSync(`@layer ${SHARED_MES_STYLE_LAYER} {\n${css}\n}`);
            const nextSheets = doc.adoptedStyleSheets.slice();
            nextSheets.push(sheet);
            doc.adoptedStyleSheets = nextSheets;
            /** @type {SharedChatStyleEntry} */
            const entry = { css, styleEl: null, sheet, replacedEls: new Set() };
            styleState.byHash.set(hash, entry);
            if (styleState.adoptedSheets) styleState.adoptedSheets.set(hash, sheet);
            return entry;
        } catch {
            // Fall through to the <style> container fallback.
        }
    }

    const targetParent = doc.body && typeof doc.body.appendChild === 'function' ? doc.body : doc.head;
    if (!targetParent || typeof doc.createElement !== 'function') return null;

    let container = typeof doc.getElementById === 'function' ? doc.getElementById(styleState.containerId) : null;
    if (!container) {
        container = doc.createElement('div');
        container.id = styleState.containerId;
        if (container.style) container.style.display = 'none';
        if (typeof container.setAttribute === 'function') container.setAttribute('aria-hidden', 'true');
        if (doc.body && typeof doc.body.appendChild === 'function') {
            if (anchorEl?.parentNode === doc.body && typeof doc.body.insertBefore === 'function') {
                doc.body.insertBefore(container, anchorEl);
            } else {
                doc.body.appendChild(container);
            }
        } else {
            targetParent.appendChild(container);
        }
    }

    const sharedStyle = doc.createElement('style');
    if (typeof sharedStyle.setAttribute === 'function') sharedStyle.setAttribute('data-st-dedup-hash', hash);
    sharedStyle.textContent = css;
    container.appendChild(sharedStyle);
    /** @type {SharedChatStyleEntry} */
    const entry = { css, styleEl: sharedStyle, sheet: null, replacedEls: new Set() };
    styleState.byHash.set(hash, entry);
    return entry;
}

/**
 * @param {DocumentFragment | Element | null | undefined} fragmentOrEl
 * @param {ChatStyleDedupeState | null | undefined} styleState
 * @param {Document | null | undefined} [doc]
 * @param {{ minCssChars?: number }} [options]
 * @returns {number}
 */
export function extractAndDedupeInlineStyles(fragmentOrEl, styleState, doc = null, { minCssChars = 128 } = {}) {
    if (!fragmentOrEl || !styleState || typeof fragmentOrEl.querySelectorAll !== 'function') return 0;
    const targetDoc = doc || fragmentOrEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!targetDoc) return 0;

    const styles = fragmentOrEl.querySelectorAll('style');
    let dedupedCount = 0;

    for (let i = 0; i < styles.length; i++) {
        const stEl = /** @type {HTMLStyleElement} */ (styles[i]);
        if (!stEl || stEl.dataset?.stDeduped) continue;
        if (typeof stEl.closest === 'function' && stEl.closest('template, svg, iframe')) continue;
        const css = String(stEl.textContent || '').trim();
        if (css.length < minCssChars) continue;
        const hash = hashCssTextFast(css);

        let entry = styleState.byHash.get(hash) || null;
        if (!entry) {
            const seenCounts = styleState.seenCounts || (styleState.seenCounts = new Map());
            const seenFirstEls = styleState.seenFirstEls || (styleState.seenFirstEls = new Map());
            const firstEl = derefStyleEl(seenFirstEls.get(hash));
            if (firstEl === stEl) continue;
            const nextCount = (seenCounts.get(hash) || 0) + 1;
            seenCounts.set(hash, nextCount);
            if (nextCount < 2) {
                seenFirstEls.set(hash, typeof WeakRef === 'function' ? new WeakRef(stEl) : stEl);
                continue;
            }
            entry = promoteSharedStyleEntry(css, hash, styleState, targetDoc, null);
            if (!entry) continue;
            seenFirstEls.delete(hash);
            if (firstEl && firstEl !== stEl && disableStyleElement(firstEl, hash, entry)) {
                dedupedCount++;
            }
        }

        if (disableStyleElement(stEl, hash, entry)) {
            dedupedCount++;
        }
    }

    return dedupedCount;
}

/**
 * @param {Element | null} chatEl
 * @param {ChatStyleDedupeState | null | undefined} styleState
 * @param {{ keepRecent?: number, minCssChars?: number }} [options]
 * @returns {number}
 */
export function dedupeChatMessageStyles(chatEl, styleState, { keepRecent = 2, minCssChars = 128 } = {}) {
    if (!chatEl || !styleState || !chatEl.children) return 0;
    const doc = chatEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!doc || (!Array.isArray(doc.adoptedStyleSheets) && (!doc.head || typeof doc.createElement !== 'function'))) return 0;

    const rows = chatEl.children;
    const mesList = [];
    for (let i = 0; i < rows.length; i++) {
        if (rows[i]?.classList?.contains?.('mes')) mesList.push(rows[i]);
    }
    const stableEnd = Math.max(0, mesList.length - Math.max(0, keepRecent));
    const grouped = new Map(); // hash -> { css, els: [] }

    for (let i = 0; i < stableEnd; i++) {
        const m = mesList[i];
        if (!m || m.classList.contains('last_mes') || m.classList.contains('st-mes-recent')) continue;
        if (typeof m.querySelector === 'function' && m.querySelector('.edit_textarea')) continue;
        const mesText = typeof m.querySelector === 'function' ? m.querySelector('.mes_text') : null;
        if (!mesText || typeof mesText.querySelectorAll !== 'function') continue;
        const styles = mesText.querySelectorAll('style');
        for (let j = 0; j < styles.length; j++) {
            const stEl = styles[j];
            if (!stEl || stEl.dataset?.stDeduped) continue;
            if (typeof stEl.closest === 'function' && stEl.closest('template, svg, iframe')) continue;
            const css = String(stEl.textContent || '').trim();
            if (css.length < minCssChars) continue;
            const hash = hashCssTextFast(css);
            let bucket = grouped.get(hash);
            if (!bucket) {
                bucket = { css, els: [] };
                grouped.set(hash, bucket);
            }
            bucket.els.push({ el: stEl, mes: m });
        }
    }

    let dedupedCount = 0;

    for (const [hash, bucket] of grouped.entries()) {
        const distinctMes = new Set(bucket.els.map((x) => x.mes));
        const alreadyShared = styleState.byHash.has(hash);
        if (!alreadyShared && distinctMes.size < 2) continue;

        const shared = promoteSharedStyleEntry(bucket.css, hash, styleState, doc, chatEl);
        if (!shared) continue;

        for (let k = 0; k < bucket.els.length; k++) {
            const { el } = bucket.els[k];
            if (disableStyleElement(el, hash, shared)) {
                dedupedCount++;
            }
        }
    }
    return dedupedCount;
}

/**
 * @param {Element | null} chatEl
 * @param {ChatStyleDedupeState | null | undefined} styleState
 * @returns {number}
 */
export function restoreChatMessageStyles(chatEl, styleState) {
    if (!styleState) return 0;
    const doc = chatEl?.ownerDocument || (typeof document !== 'undefined' ? document : null);
    let restored = 0;
    /** @type {Set<CSSStyleSheet>} */
    const ownedSheets = new Set();
    if (styleState.adoptedSheets && typeof styleState.adoptedSheets.values === 'function') {
        for (const sheet of styleState.adoptedSheets.values()) {
            if (sheet) ownedSheets.add(sheet);
        }
    }
    for (const [, shared] of styleState.byHash.entries()) {
        if (shared.sheet) ownedSheets.add(shared.sheet);
        for (const el of shared.replacedEls) {
            if (el && el.isConnected !== false) {
                el.textContent = shared.css;
                el.disabled = false;
                if (el.dataset) delete el.dataset.stDeduped;
                restored++;
            }
        }
        shared.replacedEls.clear();
        try { shared.styleEl?.remove?.(); } catch {}
    }
    styleState.byHash.clear();
    if (styleState.adoptedSheets) styleState.adoptedSheets.clear();
    if (styleState.seenCounts) styleState.seenCounts.clear();
    if (styleState.seenFirstEls) styleState.seenFirstEls.clear();

    if (ownedSheets.size > 0 && doc && Array.isArray(doc.adoptedStyleSheets)) {
        try {
            const remaining = doc.adoptedStyleSheets.filter((sheet) => !ownedSheets.has(sheet));
            if (remaining.length !== doc.adoptedStyleSheets.length) {
                doc.adoptedStyleSheets = remaining;
            }
        } catch {}
    }
    if (doc && typeof doc.getElementById === 'function') {
        const container = doc.getElementById(styleState.containerId);
        try { container?.remove?.(); } catch {}
    }
    return restored;
}

/**
 * @param {MesHtmlElement | null | undefined} mesEl
 * @param {boolean} hibernate
 * @param {Map<Element, number> | null} [knownWrapHeights]
 * @param {number} [keepCount]
 * @returns {void}
 */
export function toggleInChatIframeHibernation(
    mesEl,
    hibernate,
    knownWrapHeights = null,
    keepCount = RECENT_UNVIRTUALIZED_MES_COUNT,
) {
    if (!mesEl || !mesEl.closest('#chat') || mesEl.classList?.contains('last_mes')) return;
    if (hibernate && (mesEl.classList?.contains('st-mes-recent') || isInNewestMessages(mesEl, keepCount))) {
        return;
    }
    if (mesEl._stHasIframeWrap === false) return;
    const wraps = mesEl.querySelectorAll('.TH-render, .st-has-iframe');
    let sawIframeWrap = false;
    for (let i = 0; i < wraps.length; i++) {
        const w = /** @type {HTMLElement} */ (wraps[i]);
        const firstIframe = w.querySelector('iframe');
        if (!firstIframe) continue;
        sawIframeWrap = true;
        if (hibernate) {
            const activeIframe = typeof w.querySelector === 'function'
                ? (w.querySelector('iframe:not([data-st-lazy-deferred="1"])') || (firstIframe?.dataset?.stLazyDeferred === '1' ? null : firstIframe))
                : (firstIframe?.dataset?.stLazyDeferred === '1' ? null : firstIframe);
            if (!activeIframe) {
                if (w.classList.contains('st-iframe-hibernated-wrap')) {
                    w.classList.remove('st-iframe-hibernated-wrap');
                }
                continue;
            }
            if (w.classList.contains('st-iframe-hibernated-wrap')) continue;
            const cachedH = Number(w.dataset.stHibH) || (knownWrapHeights?.get?.(w) ?? 0);
            if (cachedH > 32) {
                w.dataset.stHibH = String(Math.round(cachedH));
                w.style.containIntrinsicBlockSize = `auto ${Math.round(cachedH)}px`;
            }
            w.classList.add('st-iframe-hibernated-wrap');
        } else {
            if (w.classList.contains('st-iframe-hibernated-wrap')) {
                w.classList.remove('st-iframe-hibernated-wrap');
                if (w.style.height) w.style.height = '';
                if (w.style.minHeight) w.style.minHeight = '';
            }
        }
    }
    mesEl._stHasIframeWrap = sawIframeWrap;
}

/**
 * @param {Element | Document | null} [rootEl]
 * @param {{ prefs?: Record<string, any>, userAgent?: string, hostname?: string, origin?: string, dpr?: number, width?: number, columnWidthPx?: number }} [opts]
 * @returns {void}
 */
export function applyLazyChatMedia(rootEl, opts = {}) {
    const chatEl = typeof document !== 'undefined' ? document.getElementById('chat') : null;
    const scope = rootEl || chatEl || (typeof document !== 'undefined' ? document : null);
    if (!scope || !scope.querySelectorAll) return;
    const imgs = scope.querySelectorAll(
        'img.mes_img:not([data-st-lazy-media]), img.swipe_img:not([data-st-lazy-media]), img[src*="/user/images/"]:not([data-st-lazy-media]), img[src*="/thumbnail?"]:not([data-st-lazy-media]), img[data-full-src]:not([data-st-lazy-media]), .st-chatu8-image-container img:not([data-st-lazy-media]), .chatu8-image-container img:not([data-st-lazy-media]), [data-chatu8-img] img:not([data-st-lazy-media])',
    );
    if (imgs && imgs.length > 0) {
        let eager1 = null;
        let eager2 = null;
        if (chatEl) {
            let cur = chatEl.lastElementChild;
            while (cur) {
                if (cur.classList?.contains('mes')) {
                    if (!eager1) eager1 = cur;
                    else { eager2 = cur; break; }
                }
                cur = cur.previousElementSibling;
            }
        }
        for (let i = 0; i < imgs.length; i++) {
            const img = /** @type {HTMLImageElement} */ (imgs[i]);
            img.setAttribute('data-st-lazy-media', '1');
            img.decoding = 'async';
            const parentMes = img.closest?.('.mes');
            if (parentMes && (parentMes === eager1 || parentMes === eager2)) continue;
            if (!img.getAttribute('loading')) img.setAttribute('loading', 'lazy');
        }
    }
    applyDisplayImageProxy(scope, opts);
    if (typeof globalThis !== 'undefined' && globalThis.__ST_STREAM_ACTIVE__ !== true && globalThis.__ST_V8_DISABLE_MEDIA_LRU__ !== true) {
        try { globalThis.__ST_V8_SWEEP_MEDIA_BLOBS__?.(chatEl || scope, { applyLazyAttrs: false }); } catch {}
    }
}

export const LAZY_AVATAR_TEMPLATE_IDS = Object.freeze([
    'character_template',
    'group_select_template',
    'group_member_template',
    'user_avatar_template',
    'inline_avatar_template',
]);

export const LAZY_AVATAR_CONTAINER_IDS = Object.freeze([
    'rm_print_characters_block',
    'user_avatar_block',
    'persona_connections_list',
]);

/**
 * Sets or removes `loading="lazy"` and `decoding="async"` on character, group, persona, and inline avatar templates/containers.
 * @param {{ enabled?: boolean, doc?: Document | null, onCharListEl?: ((listEl: Element) => void) | null }} [opts]
 * @returns {number}
 */
export function applyCharListLazyImages({
    enabled = true,
    doc = typeof document !== 'undefined' ? document : null,
    onCharListEl = null,
} = {}) {
    if (!doc || typeof doc.getElementById !== 'function') return 0;
    const isEnabled = Boolean(enabled);
    let touched = 0;
    /** @param {any} root */
    const setImgAttrs = (root) => {
        const imgs = root?.querySelectorAll?.('img');
        if (!imgs) return;
        for (let i = 0; i < imgs.length; i++) {
            const img = imgs[i];
            if (!img) continue;
            if (isEnabled) {
                img.setAttribute('loading', 'lazy');
                img.setAttribute('decoding', 'async');
            } else {
                img.removeAttribute('loading');
                img.removeAttribute('decoding');
            }
            touched++;
        }
    };
    for (let i = 0; i < LAZY_AVATAR_TEMPLATE_IDS.length; i++) {
        const tpl = /** @type {HTMLTemplateElement | null} */ (doc.getElementById(LAZY_AVATAR_TEMPLATE_IDS[i]));
        if (tpl) setImgAttrs(tpl.content || tpl);
    }
    for (let i = 0; i < LAZY_AVATAR_CONTAINER_IDS.length; i++) {
        const id = LAZY_AVATAR_CONTAINER_IDS[i];
        const container = doc.getElementById(id);
        if (!container) continue;
        setImgAttrs(container);
        if (id === 'rm_print_characters_block' && typeof onCharListEl === 'function') {
            onCharListEl(container);
        }
    }
    return touched;
}

/**
 * @typedef {{
 *   html: string,
 *   height: number,
 *   mesText: HTMLElement,
 *   prevMesCv: string,
 *   prevMesBoxSizing: string,
 *   prevTextStyles: { boxSizing: string, contentVisibility: string, height: string, minHeight: string },
 * }} DehydratedMessageSnapshot
 * @typedef {{
 *   snapshots: Map<Element, DehydratedMessageSnapshot>,
 *   stats: { dehydrated: number, rehydrated: number },
 * }} OffscreenDehydrationState
 */

/**
 * @returns {OffscreenDehydrationState}
 */
export function createOffscreenDehydrationState() {
    return {
        snapshots: new Map(),
        stats: { dehydrated: 0, rehydrated: 0 },
    };
}

/**
 * @param {any} img
 * @returns {boolean}
 */
function shouldDehydrateImage(img) {
    if (!img) return false;
    const origSrc = (typeof img.getAttribute === 'function' ? img.getAttribute('src') : null) || img.src || '';
    if (!origSrc || typeof origSrc !== 'string') return false;
    const nw = Number(img.naturalWidth) || 0;
    const nh = Number(img.naturalHeight) || 0;
    if (nw > 0 && nh > 0 && nw * nh < 1024 && origSrc.length < 512) return false;
    return true;
}

/**
 * @param {any} mesEl
 * @param {OffscreenDehydrationState | null | undefined} state
 * @param {{ distancePx?: number, minDistancePx?: number, activeElement?: Element | null }} [options]
 * @returns {boolean}
 */
export function dehydrateOffscreenMessage(mesEl, state, options = {}) {
    if (!mesEl || !state?.snapshots) return false;
    if (mesEl.dataset?.stDehydrated === '1' || state.snapshots.has(mesEl)) return false;
    if (mesEl.classList?.contains?.('last_mes') || mesEl.classList?.contains?.('st-mes-recent')) return false;
    if (typeof mesEl.querySelector === 'function' && mesEl.querySelector('.edit_textarea')) return false;
    const doc = mesEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
    const activeEl = options.activeElement !== undefined ? options.activeElement : (doc?.activeElement || null);
    if (activeEl && typeof mesEl.contains === 'function' && mesEl.contains(activeEl)) return false;
    const minDist = typeof options.minDistancePx === 'number' ? options.minDistancePx : OFFSCREEN_DEHYD_MIN_DISTANCE_PX;
    if (typeof options.distancePx === 'number' && !(options.distancePx > minDist)) return false;

    const mesText = typeof mesEl.querySelector === 'function' ? mesEl.querySelector('.mes_text') : null;
    if (!mesText) return false;

    const mesStyle = mesEl.style || null;
    const textStyle = mesText.style || null;
    const prevMesCv = mesStyle ? (mesStyle.contentVisibility || '') : '';
    const prevMesBoxSizing = mesStyle ? (mesStyle.boxSizing || '') : '';
    const prevTextStyles = {
        boxSizing: textStyle ? (textStyle.boxSizing || '') : '',
        contentVisibility: textStyle ? (textStyle.contentVisibility || '') : '',
        height: textStyle ? (textStyle.height || '') : '',
        minHeight: textStyle ? (textStyle.minHeight || '') : '',
    };

    // Force border-box and visible content-visibility before measuring to avoid intrinsic-size drift.
    if (textStyle) textStyle.boxSizing = 'border-box';
    if (mesStyle) mesStyle.boxSizing = 'border-box';
    if (mesStyle) mesStyle.contentVisibility = 'visible';
    if (textStyle) textStyle.contentVisibility = 'visible';

    const rect = typeof mesText.getBoundingClientRect === 'function' ? mesText.getBoundingClientRect() : null;
    const h = rect ? rect.height : 0;
    if (!(Number.isFinite(h) && h > 0)) {
        if (mesStyle) {
            mesStyle.contentVisibility = prevMesCv;
            mesStyle.boxSizing = prevMesBoxSizing;
        }
        if (textStyle) {
            textStyle.contentVisibility = prevTextStyles.contentVisibility;
            textStyle.boxSizing = prevTextStyles.boxSizing;
        }
        return false;
    }

    const origHtml = typeof mesText.innerHTML === 'string' ? mesText.innerHTML : '';
    if (typeof mesText.querySelectorAll === 'function') {
        const imgs = mesText.querySelectorAll('img');
        for (let i = 0; i < imgs.length; i++) {
            const img = imgs[i];
            if (!shouldDehydrateImage(img)) continue;
            const origSrc = (typeof img.getAttribute === 'function' ? img.getAttribute('src') : null) || img.src || '';
            const origSrcset = (typeof img.getAttribute === 'function' ? img.getAttribute('srcset') : null) || '';
            if (typeof img.setAttribute === 'function') img.setAttribute('data-st-dehyd-src', origSrc);
            else if (img.dataset) img.dataset.stDehydSrc = origSrc;
            if (typeof img.removeAttribute === 'function') img.removeAttribute('src');
            else img.src = '';
            if (origSrcset) {
                if (typeof img.setAttribute === 'function') img.setAttribute('data-st-dehyd-srcset', origSrcset);
                else if (img.dataset) img.dataset.stDehydSrcset = origSrcset;
                if (typeof img.removeAttribute === 'function') img.removeAttribute('srcset');
            }
        }
    }

    state.snapshots.set(mesEl, {
        html: origHtml,
        height: h,
        mesText,
        prevMesCv,
        prevMesBoxSizing,
        prevTextStyles,
    });

    if (textStyle) {
        textStyle.height = `${h}px`;
        textStyle.minHeight = `${h}px`;
        textStyle.boxSizing = 'border-box';
    }
    if (mesEl.dataset) mesEl.dataset.stDehydrated = '1';
    if (typeof mesText.replaceChildren === 'function') mesText.replaceChildren();
    else mesText.innerHTML = '';

    if (mesStyle) {
        mesStyle.contentVisibility = prevMesCv;
        mesStyle.boxSizing = prevMesBoxSizing;
    }
    if (textStyle) textStyle.contentVisibility = prevTextStyles.contentVisibility;
    state.stats.dehydrated++;
    return true;
}

/**
 * @param {Element | null | undefined} [chatEl]
 * @param {number | undefined} [domNodeCountOverride]
 * @returns {boolean}
 */
function isHeapPressureHigh(chatEl = null, domNodeCountOverride = undefined) {
    if (isIosThinActive()) {
        const isUltra = isIosUltraTier();
        const minDom = isUltra ? ULTRA_DEHYD_MIN_DOM_NODES : IOS_DEHYD_MIN_DOM_NODES;
        const minMes = isUltra ? ULTRA_DEHYD_MIN_MES_COUNT : IOS_DEHYD_MIN_MES_COUNT;
        const doc = chatEl?.ownerDocument || (typeof document !== 'undefined' ? document : null);
        const domNodes = typeof domNodeCountOverride === 'number'
            ? domNodeCountOverride
            : (typeof doc?.getElementsByTagName === 'function' ? doc.getElementsByTagName('*').length : 0);
        if (domNodes > minDom) return true;
        const targetChat = chatEl || (typeof doc?.getElementById === 'function' ? doc.getElementById('chat') : null);
        const rows = targetChat?.children;
        if (rows) {
            let mesCount = 0;
            for (let i = 0; i < rows.length; i++) {
                if (rows[i]?.classList?.contains?.('mes')) {
                    mesCount++;
                    if (mesCount > minMes) return true;
                }
            }
        }
        return false;
    }
    try {
        const mem = typeof performance !== 'undefined' ? performance.memory : null;
        if (!mem || !mem.usedJSHeapSize || !mem.jsHeapSizeLimit || mem.jsHeapSizeLimit <= 0) return false;
        return (mem.usedJSHeapSize / mem.jsHeapSizeLimit) >= 0.65;
    } catch {
        return false;
    }
}

/**
 * @param {unknown} raw
 * @returns {string}
 */
function sanitizeDehydratedImgSrc(raw) {
    if (typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed) return '';
    for (let i = 0; i < trimmed.length; i++) {
        const code = trimmed.charCodeAt(i);
        if (code <= 0x1F || code === 0x7F) return '';
    }
    const safe = trimmed.replace(/[<>"'`]/g, '');
    if (safe !== trimmed) return '';
    if (/^data:/i.test(safe)) {
        return /^data:image\/(?:png|jpe?g|webp|gif|avif|bmp|x-icon);base64,[A-Za-z0-9+/=\s]+$/i.test(safe) ? safe : '';
    }
    try {
        const parsed = new URL(safe, 'https://localhost.invalid/');
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && parsed.protocol !== 'blob:') return '';
    } catch {
        return '';
    }
    return safe;
}

/**
 * @param {unknown} raw
 * @returns {string}
 */
function sanitizeDehydratedImgSrcset(raw) {
    if (typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed) return '';
    for (let i = 0; i < trimmed.length; i++) {
        const code = trimmed.charCodeAt(i);
        if (code <= 0x1F || code === 0x7F) return '';
    }
    const safe = trimmed.replace(/[<>"'`]/g, '');
    if (safe !== trimmed) return '';
    const out = [];
    let i = 0;
    const len = safe.length;
    while (i < len) {
        while (i < len && (safe[i] === ' ' || safe[i] === '\t' || safe[i] === ',')) i++;
        if (i >= len) break;
        const urlStart = i;
        while (i < len && safe[i] !== ' ' && safe[i] !== '\t' && safe[i] !== ',') i++;
        if (safe.slice(urlStart, i).toLowerCase().startsWith('data:') && i < len && safe[i] === ',') {
            i++;
            while (i < len && safe[i] !== ' ' && safe[i] !== '\t' && safe[i] !== ',') i++;
        }
        const urlPart = safe.slice(urlStart, i);
        let descPart = '';
        while (i < len && (safe[i] === ' ' || safe[i] === '\t')) i++;
        if (i < len && safe[i] !== ',') {
            const descStart = i;
            while (i < len && safe[i] !== ',') i++;
            descPart = safe.slice(descStart, i).trim();
            if (!/^\d+(?:\.\d+)?[xw]$/i.test(descPart)) return '';
        }
        if (i < len && safe[i] === ',') i++;
        const cleanUrl = sanitizeDehydratedImgSrc(urlPart);
        if (!cleanUrl || cleanUrl !== urlPart) return '';
        out.push(descPart ? `${cleanUrl} ${descPart}` : cleanUrl);
    }
    return out.join(', ');
}

/**
 * @param {any} img
 * @param {string} [savedSrc]
 * @param {string} [savedSrcset]
 */
function restoreDehydratedImage(img, savedSrc = '', savedSrcset = '') {
    if (!img) return;
    if (img.tagName && String(img.tagName).toUpperCase() !== 'IMG') return;
    const rawSrc = savedSrc || (typeof img.getAttribute === 'function' ? img.getAttribute('data-st-dehyd-src') : '') || img.dataset?.stDehydSrc || '';
    const rawSrcset = savedSrcset || (typeof img.getAttribute === 'function' ? img.getAttribute('data-st-dehyd-srcset') : '') || img.dataset?.stDehydSrcset || '';
    const safeSrc = sanitizeDehydratedImgSrc(rawSrc);
    const safeSrcset = sanitizeDehydratedImgSrcset(rawSrcset);
    if (safeSrc) img.src = safeSrc;
    if (safeSrcset) {
        if (typeof img.setAttribute === 'function') img.setAttribute('srcset', safeSrcset);
        else img.srcset = safeSrcset;
    }
    if (typeof img.removeAttribute === 'function') {
        img.removeAttribute('data-st-dehyd-src');
        img.removeAttribute('data-st-dehyd-srcset');
    } else if (img.dataset) {
        delete img.dataset.stDehydSrc;
        delete img.dataset.stDehydSrcset;
    }
}

/**
 * @param {any} mesEl
 * @param {OffscreenDehydrationState | null | undefined} state
 * @returns {boolean}
 */
export function rehydrateMessage(mesEl, state) {
    if (!mesEl || !state?.snapshots) return false;
    const snap = state.snapshots.get(mesEl);
    if (!snap) {
        const fallbackText = typeof mesEl.querySelector === 'function' ? mesEl.querySelector('.mes_text') : null;
        if (fallbackText && typeof fallbackText.querySelectorAll === 'function') {
            const imgs = fallbackText.querySelectorAll('img[data-st-dehyd-src], img[data-st-dehyd-srcset]');
            for (let i = 0; i < imgs.length; i++) restoreDehydratedImage(imgs[i]);
        }
        if (mesEl.dataset?.stDehydrated) delete mesEl.dataset.stDehydrated;
        return false;
    }

    const mesText = snap.mesText || (typeof mesEl.querySelector === 'function' ? mesEl.querySelector('.mes_text') : null);
    if (mesText) {
        if (typeof snap.html === 'string') mesText.innerHTML = snap.html;
        if (typeof mesText.querySelectorAll === 'function') {
            const lingeringImgs = mesText.querySelectorAll('img[data-st-dehyd-src], img[data-st-dehyd-srcset]');
            for (let i = 0; i < lingeringImgs.length; i++) restoreDehydratedImage(lingeringImgs[i]);
            const proxiedImgs = mesText.querySelectorAll('img[data-st-orig-src]');
            for (let i = 0; i < proxiedImgs.length; i++) {
                const pImg = /** @type {any} */ (proxiedImgs[i]);
                const pSrc = (typeof pImg.getAttribute === 'function' ? pImg.getAttribute('src') : null) || pImg.src || '';
                if (pSrc.includes(IMG_PROXY_ENDPOINT)) attachImgProxyErrorFallback(pImg);
            }
        }
        if (mesText.style && snap.prevTextStyles) {
            mesText.style.height = snap.prevTextStyles.height;
            mesText.style.minHeight = snap.prevTextStyles.minHeight;
            mesText.style.boxSizing = snap.prevTextStyles.boxSizing;
            mesText.style.contentVisibility = snap.prevTextStyles.contentVisibility;
        }
    }
    if (mesEl.style) {
        mesEl.style.contentVisibility = snap.prevMesCv;
        mesEl.style.boxSizing = snap.prevMesBoxSizing;
    }
    if (mesEl.dataset) delete mesEl.dataset.stDehydrated;
    else if (typeof mesEl.removeAttribute === 'function') mesEl.removeAttribute('data-st-dehydrated');
    state.snapshots.delete(mesEl);
    state.stats.rehydrated++;
    return true;
}

/**
 * @param {Element | null | undefined} chatEl
 * @param {OffscreenDehydrationState | null | undefined} state
 * @param {{
 *   enabled?: boolean,
 *   domNodeCount?: number,
 *   forceForHeapPressure?: boolean,
 *   keepRecent?: number,
 *   minDistancePx?: number,
 *   minDomNodes?: number,
 *   viewportHeight?: number,
 *   activeElement?: Element | null,
 *   ignoreDistance?: boolean,
 *   skipMediaLruTrim?: boolean,
 * }} [options]
 * @returns {number}
 */
export function dehydrateOffscreenMessages(chatEl, state, options = {}) {
    if (!chatEl || !state?.snapshots || options.enabled === false) return 0;
    const rows = chatEl.children;
    if (!rows) return 0;
    const mesList = [];
    for (let i = 0; i < rows.length; i++) {
        if (rows[i]?.classList?.contains?.('mes')) mesList.push(rows[i]);
    }
    const isUltra = isIosUltraTier();
    const iosThin = isIosThinActive();
    const doc = chatEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
    const defaultMinDom = isUltra ? ULTRA_DEHYD_MIN_DOM_NODES : (iosThin ? IOS_DEHYD_MIN_DOM_NODES : OFFSCREEN_DEHYD_MIN_DOM_NODES);
    const defaultMinMes = isUltra ? ULTRA_DEHYD_MIN_MES_COUNT : IOS_DEHYD_MIN_MES_COUNT;
    const defaultKeepRecent = isUltra ? ULTRA_DEHYD_KEEP_RECENT : (iosThin ? IOS_DEHYD_KEEP_RECENT : OFFSCREEN_DEHYD_KEEP_RECENT);
    const defaultMinDist = isUltra ? ULTRA_DEHYD_MIN_DISTANCE_PX : (iosThin ? IOS_DEHYD_MIN_DISTANCE_PX : OFFSCREEN_DEHYD_MIN_DISTANCE_PX);
    const minDomNodes = typeof options.minDomNodes === 'number'
        ? options.minDomNodes
        : defaultMinDom;
    const domNodes = typeof options.domNodeCount === 'number'
        ? options.domNodeCount
        : (typeof doc?.getElementsByTagName === 'function' ? doc.getElementsByTagName('*').length : 0);
    const iosDeterministicTrigger = iosThin && (domNodes > minDomNodes || mesList.length > defaultMinMes);
    if (!options.forceForHeapPressure && !iosDeterministicTrigger && !(domNodes > minDomNodes)) return 0;

    const keepRecent = typeof options.keepRecent === 'number'
        ? options.keepRecent
        : defaultKeepRecent;
    const minDistancePx = typeof options.minDistancePx === 'number'
        ? options.minDistancePx
        : defaultMinDist;
    const eligibleEnd = Math.max(0, mesList.length - Math.max(0, keepRecent));
    if (eligibleEnd <= 0) return 0;

    const chatRect = typeof chatEl.getBoundingClientRect === 'function' ? chatEl.getBoundingClientRect() : null;
    const vpH = typeof options.viewportHeight === 'number' && options.viewportHeight > 0
        ? options.viewportHeight
        : ((typeof window !== 'undefined' && window.innerHeight) ? window.innerHeight : 900);
    const vpTop = chatRect && chatRect.height > 0 ? chatRect.top : 0;
    const vpBottom = chatRect && chatRect.height > 0 ? chatRect.bottom : vpH;
    const activeEl = options.activeElement !== undefined ? options.activeElement : (doc?.activeElement || null);

    let count = 0;
    for (let i = 0; i < eligibleEnd; i++) {
        const mes = /** @type {any} */ (mesList[i]);
        if (!mes) continue;
        let dehydOpts;
        if (options.ignoreDistance === true) {
            dehydOpts = { activeElement: activeEl };
        } else {
            if (typeof mes.getBoundingClientRect !== 'function') continue;
            const rect = mes.getBoundingClientRect();
            let distancePx = 0;
            if (rect.bottom < vpTop) distancePx = vpTop - rect.bottom;
            else if (rect.top > vpBottom) distancePx = rect.top - vpBottom;
            if (!(distancePx > minDistancePx)) continue;
            dehydOpts = { distancePx, minDistancePx, activeElement: activeEl };
        }
        if (dehydrateOffscreenMessage(mes, state, dehydOpts)) {
            count++;
        }
    }
    if (count > 0 && iosThin && !options.skipMediaLruTrim) {
        try { globalThis.__ST_V8_TRIM_MEDIA_LRU__?.(); } catch {}
    }
    return count;
}

/**
 * Restores a lazy-deferred or WebKit-torn-down iframe back to its saved `srcdoc` or `src`.
 * @param {any} iframe
 * @returns {boolean}
 */
export function restoreIframe(iframe) {
    if (!iframe || iframe.dataset?.stLazyDeferred !== '1') return false;
    const hibWrap = iframe.closest?.('.st-iframe-hibernated-wrap');
    if (hibWrap?.classList) hibWrap.classList.remove('st-iframe-hibernated-wrap');
    const srcdoc = iframe.dataset.stLazySrcdoc;
    const src = iframe.dataset.stLazySrc;
    delete iframe.dataset.stLazyDeferred;
    delete iframe.dataset.stLazySrcdoc;
    delete iframe.dataset.stLazySrc;
    if (typeof iframe.removeAttribute === 'function') {
        iframe.removeAttribute('data-st-lazy-deferred');
        iframe.removeAttribute('data-st-lazy-srcdoc');
        iframe.removeAttribute('data-st-lazy-src');
    }
    if (srcdoc !== undefined) {
        if (typeof iframe.getAttribute === 'function' && iframe.getAttribute('src') === 'about:blank') {
            iframe.removeAttribute?.('src');
        }
        if (typeof globalThis !== 'undefined' && typeof globalThis.__ST_V9_WRITE_TH_IFRAME_NOW__ === 'function') {
            globalThis.__ST_V9_WRITE_TH_IFRAME_NOW__(iframe, srcdoc);
        } else if (typeof iframe.setAttribute === 'function') {
            iframe.setAttribute('srcdoc', srcdoc);
        } else {
            iframe.srcdoc = srcdoc;
        }
        return true;
    }
    if (src !== undefined) {
        if (typeof iframe.setAttribute === 'function') iframe.setAttribute('src', src);
        else iframe.src = src;
        return true;
    }
    return true;
}

const UNRESTORABLE_IFRAME_SRC_RE = /^(?:javascript|vbscript|data|blob):/i;

/**
 * Inspects whether a live iframe carries restorable `srcdoc` or a safe non-blank URL `src`.
 * @param {any} iframe
 * @returns {{ restorable: boolean, srcdoc: string | null, src: string | null }}
 */
function inspectRestorableLiveIframe(iframe) {
    if (!iframe) return { restorable: false, srcdoc: null, src: null };
    const rawSrcdoc = typeof iframe.getAttribute === 'function'
        ? iframe.getAttribute('srcdoc')
        : (typeof iframe.srcdoc === 'string' ? iframe.srcdoc : null);
    if (typeof rawSrcdoc === 'string' && rawSrcdoc.trim().length > 0) {
        return { restorable: true, srcdoc: rawSrcdoc, src: null };
    }
    const rawSrc = typeof iframe.getAttribute === 'function'
        ? iframe.getAttribute('src')
        : (typeof iframe.src === 'string' ? iframe.src : null);
    if (typeof rawSrc === 'string') {
        const trimmed = rawSrc.trim();
        if (trimmed && trimmed.toLowerCase() !== 'about:blank' && !UNRESTORABLE_IFRAME_SRC_RE.test(trimmed)) {
            return { restorable: true, srcdoc: null, src: rawSrc };
        }
    }
    return { restorable: false, srcdoc: null, src: null };
}

/**
 * @param {any} iframe
 * @returns {boolean}
 */
export function isRestorableLiveIframe(iframe) {
    return inspectRestorableLiveIframe(iframe).restorable;
}

/**
 * @param {any} iframe
 * @returns {boolean}
 */
function isDeferredRestorableIframe(iframe) {
    if (!iframe) return false;
    const ds = iframe.dataset;
    const deferred = ds?.stLazyDeferred === '1'
        || (typeof iframe.getAttribute === 'function' && iframe.getAttribute('data-st-lazy-deferred') === '1');
    if (!deferred) return false;
    const savedSrcdoc = ds?.stLazySrcdoc
        ?? (typeof iframe.getAttribute === 'function' ? iframe.getAttribute('data-st-lazy-srcdoc') : null);
    if (typeof savedSrcdoc === 'string' && savedSrcdoc.trim().length > 0) return true;
    const savedSrc = ds?.stLazySrc
        ?? (typeof iframe.getAttribute === 'function' ? iframe.getAttribute('data-st-lazy-src') : null);
    if (typeof savedSrc === 'string') {
        const trimmed = savedSrc.trim();
        if (trimmed && trimmed.toLowerCase() !== 'about:blank' && !UNRESTORABLE_IFRAME_SRC_RE.test(trimmed)) return true;
    }
    return false;
}

/**
 * @param {any} iframe
 * @returns {number | null}
 */
function readIframeTop(iframe) {
    if (!iframe || typeof iframe.getBoundingClientRect !== 'function') return null;
    try {
        const r = iframe.getBoundingClientRect();
        if (r && r.width === 0 && r.height === 0 && r.top === 0 && r.bottom === 0) {
            const mes = iframe.closest?.('.mes');
            if (mes && typeof mes.getBoundingClientRect === 'function') {
                const mr = mes.getBoundingClientRect();
                return Number.isFinite(mr?.top) ? Math.round(mr.top) : null;
            }
        }
        return Number.isFinite(r?.top) ? Math.round(r.top) : null;
    } catch {
        return null;
    }
}

/**
 * Performs true WebKit teardown (`about:blank`) on a verified restorable live iframe.
 * @param {any} iframe
 * @param {{ srcdoc: string | null, src: string | null }} info
 * @param {((iframe: any) => void) | null} [onUnload]
 * @returns {boolean}
 */
function teardownLiveIframe(iframe, info, onUnload = null) {
    if (!iframe) return false;
    const ds = iframe.dataset || (iframe.dataset = {});
    if (info.srcdoc !== null && info.srcdoc.trim().length > 0) {
        if (ds.stLazySrcdoc === undefined) ds.stLazySrcdoc = info.srcdoc;
    } else if (info.src !== null && info.src.trim().length > 0) {
        if (ds.stLazySrcdoc === undefined && ds.stLazySrc === undefined) ds.stLazySrc = info.src;
    } else {
        return false;
    }
    if (typeof globalThis !== 'undefined' && typeof globalThis.__ST_V9_CANCEL_TH_IFRAME__ === 'function') {
        try { globalThis.__ST_V9_CANCEL_TH_IFRAME__(iframe); } catch {}
    }
    if (typeof iframe.removeAttribute === 'function') iframe.removeAttribute('srcdoc');
    else iframe.srcdoc = '';
    if (typeof iframe.setAttribute === 'function') iframe.setAttribute('src', 'about:blank');
    else iframe.src = 'about:blank';
    ds.stLazyDeferred = '1';
    try { onUnload?.(iframe); } catch {}
    return true;
}

/**
 * Stable non-mutating insertion sort fallback for WebKit < 16 lacking `Array.prototype.toSorted`.
 * @template T
 * @param {readonly T[]} arr
 * @param {(a: T, b: T) => number} cmp
 * @returns {T[]}
 */
function insertionSortCopy(arr, cmp) {
    const out = arr.slice();
    for (let i = 1; i < out.length; i++) {
        const cur = out[i];
        let j = i - 1;
        while (j >= 0 && cmp(out[j], cur) > 0) {
            out[j + 1] = out[j];
            j--;
        }
        out[j + 1] = cur;
    }
    return out;
}

/**
 * @template T
 * @param {readonly T[]} arr
 * @param {(a: T, b: T) => number} cmp
 * @returns {T[]}
 */
function sortCopyCompat(arr, cmp) {
    return typeof arr.toSorted === 'function' ? arr.toSorted(cmp) : insertionSortCopy(arr, cmp);
}

/**
 * Computes the deterministic top-`maxActive` winner set across restorable in-chat `.mes iframe` nodes.
 * @param {Element | null | undefined} chatEl
 * @param {{
 *   maxActive?: number,
 *   unloadDistancePx?: number,
 *   deferredMaxDistancePx?: number,
 *   viewportTop?: number,
 *   viewportHeight?: number,
 *   includeDeferred?: boolean,
 * }} [options]
 */
export function selectIosIframeWinners(
    chatEl,
    {
        maxActive = getActiveIosIframeMaxActive(),
        unloadDistancePx = getActiveIosIframeUnloadDistance(),
        deferredMaxDistancePx = IOS_IFRAME_LIFE_MARGIN_PX,
        viewportTop = undefined,
        viewportHeight = undefined,
        includeDeferred = false,
    } = {},
) {
    /** @type {Set<any>} */
    const winners = new Set();
    /** @type {Array<{ iframe: any, mesIndex: number, domIndex: number, distancePx: number, centerDist: number, isDeferred: false, srcdoc: string | null, src: string | null }>} */
    const liveEntries = [];
    /** @type {Array<{ iframe: any, mesIndex: number, domIndex: number, distancePx: number, centerDist: number, isDeferred: true }>} */
    const deferredEntries = [];
    if (!chatEl) return { winners, liveEntries, deferredEntries, newestIframe: null };

    /** @type {any[]} */
    const mesList = [];
    const rows = chatEl.children;
    if (rows && rows.length > 0) {
        for (let i = 0; i < rows.length; i++) {
            if (rows[i]?.classList?.contains?.('mes')) mesList.push(rows[i]);
        }
    } else if (typeof chatEl.querySelectorAll === 'function') {
        const queried = chatEl.querySelectorAll('.mes');
        for (let i = 0; i < queried.length; i++) mesList.push(queried[i]);
    }
    if (mesList.length === 0) return { winners, liveEntries, deferredEntries, newestIframe: null };

    const chatRect = typeof chatEl.getBoundingClientRect === 'function' ? chatEl.getBoundingClientRect() : null;
    const vpTop = typeof viewportTop === 'number' && Number.isFinite(viewportTop)
        ? viewportTop
        : (chatRect && chatRect.height > 0 ? chatRect.top : 0);
    const vpH = typeof viewportHeight === 'number' && Number.isFinite(viewportHeight) && viewportHeight > 0
        ? viewportHeight
        : (chatRect && chatRect.height > 0
            ? chatRect.height
            : ((typeof globalThis !== 'undefined' && Number(globalThis.innerHeight) > 0) ? Number(globalThis.innerHeight) : 900));
    const vpBottom = vpTop + vpH;
    const vpCenter = vpTop + (vpH * 0.5);

    /** @type {Array<{ iframe: any, mesIndex: number, domIndex: number, distancePx: number, centerDist: number, isDeferred: boolean }>} */
    const allCandidates = [];
    let domOrder = 0;
    for (let mi = 0; mi < mesList.length; mi++) {
        const mes = mesList[mi];
        if (!mes || typeof mes.querySelectorAll !== 'function') continue;
        const frames = mes.querySelectorAll('iframe');
        for (let fi = 0; fi < frames.length; fi++) {
            const iframe = frames[fi];
            if (!iframe) continue;
            const idOrName = String(iframe.id || iframe.name || '');
            if (idOrName.startsWith('TH-script--')) continue;
            const isDeferred = iframe.dataset?.stLazyDeferred === '1'
                || (typeof iframe.getAttribute === 'function' && iframe.getAttribute('data-st-lazy-deferred') === '1');

            /** @type {{ restorable: boolean, srcdoc: string | null, src: string | null } | null} */
            let liveInfo = null;
            if (isDeferred) {
                if (!includeDeferred || !isDeferredRestorableIframe(iframe)) continue;
            } else {
                liveInfo = inspectRestorableLiveIframe(iframe);
                if (!liveInfo.restorable) continue;
            }

            let rect = typeof iframe.getBoundingClientRect === 'function' ? iframe.getBoundingClientRect() : null;
            if (rect && rect.width === 0 && rect.height === 0 && rect.top === 0 && rect.bottom === 0 && typeof mes.getBoundingClientRect === 'function') {
                rect = mes.getBoundingClientRect();
            }
            let distancePx = 0;
            let centerDist = 0;
            if (rect) {
                const top = Number(rect.top) || 0;
                const bottom = Number.isFinite(rect.bottom) ? Number(rect.bottom) : (top + (Number(rect.height) || 0));
                if (bottom < vpTop) distancePx = vpTop - bottom;
                else if (top > vpBottom) distancePx = top - vpBottom;
                centerDist = Math.abs(((top + bottom) * 0.5) - vpCenter);
            }
            const domIndex = domOrder++;
            if (isDeferred) {
                const entry = { iframe, mesIndex: mi, domIndex, distancePx, centerDist, isDeferred: /** @type {const} */ (true) };
                deferredEntries.push(entry);
                allCandidates.push(entry);
            } else if (liveInfo) {
                const entry = {
                    iframe,
                    mesIndex: mi,
                    domIndex,
                    distancePx,
                    centerDist,
                    isDeferred: /** @type {const} */ (false),
                    srcdoc: liveInfo.srcdoc,
                    src: liveInfo.src,
                };
                liveEntries.push(entry);
                allCandidates.push(entry);
            }
        }
    }

    if (allCandidates.length === 0) return { winners, liveEntries, deferredEntries, newestIframe: null };

    const cap = Math.max(1, Number.isFinite(Number(maxActive)) ? Math.floor(Number(maxActive)) : IOS_IFRAME_MAX_ACTIVE);
    const maxDist = Number.isFinite(Number(unloadDistancePx)) ? Math.max(0, Number(unloadDistancePx)) : IOS_IFRAME_UNLOAD_DISTANCE_PX;
    const defDist = Number.isFinite(Number(deferredMaxDistancePx)) ? Number(deferredMaxDistancePx) : IOS_IFRAME_LIFE_MARGIN_PX;

    let newestEntry = allCandidates[0];
    for (let i = 1; i < allCandidates.length; i++) {
        const cur = allCandidates[i];
        if (cur.mesIndex > newestEntry.mesIndex || (cur.mesIndex === newestEntry.mesIndex && cur.domIndex > newestEntry.domIndex)) {
            newestEntry = cur;
        }
    }

    if (cap === 1 && newestEntry.distancePx <= maxDist) {
        winners.add(newestEntry.iframe);
    } else {
        const others = sortCopyCompat(
            allCandidates.filter((entry) => {
                if (entry === newestEntry) return false;
                if (entry.isDeferred) return defDist >= 0 && entry.distancePx <= defDist;
                return entry.distancePx <= maxDist;
            }),
            (a, b) => (a.distancePx - b.distancePx)
                || (a.centerDist - b.centerDist)
                || (b.mesIndex - a.mesIndex)
                || (b.domIndex - a.domIndex),
        );
        if (cap === 1) {
            winners.add((others.length > 0 ? others[0] : newestEntry).iframe);
        } else {
            winners.add(newestEntry.iframe);
            for (let i = 0; i < others.length && winners.size < cap; i++) {
                winners.add(others[i].iframe);
            }
        }
    }

    return {
        winners,
        liveEntries,
        deferredEntries,
        newestIframe: newestEntry.iframe,
    };
}

/**
 * Enforces a hard active iframe cap strictly inside `#chat .mes`, tearing down excess/distant restorable iframes via `about:blank`
 * while always protecting the newest message's live iframe and never touching out-of-`#chat` `TH-script--*` or non-restorable iframes.
 * @param {Element | null | undefined} chatEl
 * @param {{
 *   maxActive?: number,
 *   unloadDistancePx?: number,
 *   viewportTop?: number,
 *   viewportHeight?: number,
 *   onUnload?: ((iframe: any) => void) | null,
 * }} [options]
 * @returns {{ activeCount: number, unloadedCount: number }}
 */
export function enforceIosIframeCap(
    chatEl,
    {
        maxActive = getActiveIosIframeMaxActive(),
        unloadDistancePx = getActiveIosIframeUnloadDistance(),
        viewportTop = undefined,
        viewportHeight = undefined,
        onUnload = null,
    } = {},
) {
    const plan = selectIosIframeWinners(chatEl, {
        maxActive,
        unloadDistancePx,
        viewportTop,
        viewportHeight,
        includeDeferred: false,
    });
    if (plan.liveEntries.length === 0) return { activeCount: 0, unloadedCount: 0 };

    let unloadedCount = 0;
    for (let i = 0; i < plan.liveEntries.length; i++) {
        const entry = plan.liveEntries[i];
        if (plan.winners.has(entry.iframe)) continue;
        if (teardownLiveIframe(entry.iframe, entry, onUnload)) {
            unloadedCount++;
        }
    }

    return {
        activeCount: plan.winners.size,
        unloadedCount,
    };
}

/** @type {{ dehydrationState: OffscreenDehydrationState, observeDehydrated: (chatEl: any) => void, onIframeUnloaded: (iframe: any) => void } | null} */
let _activeViewportHooks = null;
const _fallbackEmergencyDehydState = createOffscreenDehydrationState();

/**
 * Emergency background trim for iOS WebKit Jetsam defense: dehydrates turns beyond newest 4,
 * tears down all non-newest in-chat iframes (`maxActive: 1`), and trims unreferenced media blobs.
 * @param {Element | null | undefined} [chatEl]
 * @param {{ state?: OffscreenDehydrationState | null }} [options]
 * @returns {{ dehydratedCount: number, activeCount: number, unloadedCount: number }}
 */
export function emergencyTrimForBackground(
    chatEl = (typeof document !== 'undefined' ? document.getElementById('chat') : null),
    options = {},
) {
    const state = options.state || _activeViewportHooks?.dehydrationState || _fallbackEmergencyDehydState;
    const dehydratedCount = chatEl
        ? dehydrateOffscreenMessages(chatEl, state, {
            enabled: true,
            forceForHeapPressure: true,
            keepRecent: IOS_EMERGENCY_KEEP_RECENT,
            ignoreDistance: true,
            skipMediaLruTrim: true,
        })
        : 0;
    if (chatEl && dehydratedCount > 0 && !options.state) {
        try { _activeViewportHooks?.observeDehydrated?.(chatEl); } catch {}
    }
    const iframeRes = chatEl
        ? enforceIosIframeCap(chatEl, {
            maxActive: 1,
            unloadDistancePx: 0,
            onUnload: options.state ? null : (_activeViewportHooks?.onIframeUnloaded ?? null),
        })
        : { activeCount: 0, unloadedCount: 0 };
    try { globalThis.__ST_V8_TRIM_MEDIA_LRU__?.(); } catch {}
    return {
        dehydratedCount,
        activeCount: iframeRes.activeCount,
        unloadedCount: iframeRes.unloadedCount,
    };
}

if (typeof globalThis !== 'undefined' && typeof globalThis.__ST_IOS_EMERGENCY_TRIM__ !== 'function') {
    globalThis.__ST_IOS_EMERGENCY_TRIM__ = () => {
        emergencyTrimForBackground();
    };
}

/**
 * Relocates a live iframe panel without reloading when Element.moveBefore() is supported.
 * @param {Element | null | undefined} parent
 * @param {Node | null | undefined} node
 * @param {Node | null} [refNode]
 * @returns {'moveBefore' | 'insertBefore' | 'none'}
 */
export function moveLiveIframePanel(parent, node, refNode = null) {
    if (!parent || !node) return 'none';
    if (typeof /** @type {any} */ (parent).moveBefore === 'function') {
        try {
            /** @type {any} */ (parent).moveBefore(node, refNode);
            return 'moveBefore';
        } catch {}
    }
    if (typeof parent.insertBefore === 'function') {
        parent.insertBefore(node, refNode);
        return 'insertBefore';
    }
    return 'none';
}

/**
 * Coordinates UI/heavy scroll locks and defers non-critical work until scroll settles.
 * @param {{
 *   uiLockMs?: number,
 *   heavySettleMs?: number,
 *   targetWindow?: (Window & typeof globalThis & Record<string, any>) | null,
 *   targetDocument?: Document | null,
 * }} [options]
 */
export function createScrollActivityScheduler({
    uiLockMs = UI_SCROLL_LOCK_MS,
    heavySettleMs = HEAVY_IDLE_SETTLE_MS,
    targetWindow = typeof window !== 'undefined' ? window : null,
    targetDocument = typeof document !== 'undefined' ? document : null,
} = {}) {
    /** @type {(Window & typeof globalThis & Record<string, any>) | null} */
    const win = targetWindow;
    let uiChatScrolling = false;
    let uiPanelScrolling = false;
    let heavyScrolling = false;
    /** @type {any} */
    let uiTimer = null;
    /** @type {any} */
    let heavyTimer = null;
    let lastChatScrollAt = 0;
    let heavyGen = 0;

    /** @type {Map<string, any>} */
    const jobs = new Map();
    /** @type {Map<string, any>} */
    const pendingWhenIdle = new Map();
    /** @type {Array<() => void>} */
    const waiters = [];
    /** @type {Set<any>} */
    const waiterFlushTimers = new Set();
    /** @type {Set<(snap: any) => void>} */
    const listeners = new Set();
    const ROOT_SCAN_TTL_MS = 5000;
    const DIRECT_BODY_SHADOW_CAP = 500;
    const BODY_SCAN_CAP = 2000;
    const CHAT_SCAN_CAP = 4000;
    const IFRAME_SCAN_CAP = 500;
    /** @type {Animation[]} */
    let pausedAnims = [];
    /** @type {Element[]} */
    let knownShadowHosts = [];
    let lastRootScanAt = 0;
    /** @type {any} */
    let shadowScanTimer = null;
    let shadowScanUsesRic = false;

    /**
     * @param {Element | null | undefined} el
     * @param {Element[]} foundHosts
     * @param {Set<ShadowRoot>} seenRoots
     * @param {{ left: number }} budget
     * @param {boolean} skipChat
     */
    const walkForShadowHosts = (el, foundHosts, seenRoots, budget, skipChat) => {
        if (!el || budget.left <= 0) return;
        if (skipChat && el.id === 'chat') return;
        if (/** @type {HTMLElement} */ (el).style?.contentVisibility === 'auto') return;
        budget.left--;
        const sr = el.shadowRoot;
        if (sr && !seenRoots.has(sr)) {
            seenRoots.add(sr);
            foundHosts.push(el);
            const srKids = sr.children;
            if (srKids) {
                for (let i = 0; i < srKids.length && budget.left > 0; i++) {
                    walkForShadowHosts(srKids[i], foundHosts, seenRoots, budget, false);
                }
            }
        }
        const kids = el.children;
        if (kids) {
            for (let i = 0; i < kids.length && budget.left > 0; i++) {
                walkForShadowHosts(kids[i], foundHosts, seenRoots, budget, skipChat);
            }
        }
    };

    const scanShadowHosts = () => {
        /** @type {Element[]} */
        const foundHosts = [];
        /** @type {Set<ShadowRoot>} */
        const seenRoots = new Set();
        const bodyKids = targetDocument?.body?.children;
        if (bodyKids) {
            // Check direct body shadow hosts first so large earlier siblings cannot exhaust BODY_SCAN_CAP.
            const directBudget = { left: DIRECT_BODY_SHADOW_CAP };
            for (let i = 0; i < bodyKids.length; i++) {
                const kid = /** @type {HTMLElement} */ (bodyKids[i]);
                if (!kid || kid.id === 'chat' || kid.style?.contentVisibility === 'auto') continue;
                const sr = kid.shadowRoot;
                if (!sr || seenRoots.has(sr)) continue;
                seenRoots.add(sr);
                foundHosts.push(kid);
                const srKids = sr.children;
                if (srKids) {
                    for (let j = 0; j < srKids.length && directBudget.left > 0; j++) {
                        walkForShadowHosts(srKids[j], foundHosts, seenRoots, directBudget, false);
                    }
                }
            }
            const bodyBudget = { left: BODY_SCAN_CAP };
            for (let i = 0; i < bodyKids.length && bodyBudget.left > 0; i++) {
                walkForShadowHosts(bodyKids[i], foundHosts, seenRoots, bodyBudget, true);
            }
        }
        const chatEl = typeof targetDocument?.getElementById === 'function' ? targetDocument.getElementById('chat') : null;
        const mesList = chatEl && typeof chatEl.querySelectorAll === 'function' ? chatEl.querySelectorAll('.mes') : null;
        if (mesList) {
            const chatBudget = { left: CHAT_SCAN_CAP };
            for (let i = 0; i < mesList.length && chatBudget.left > 0; i++) {
                const mes = /** @type {HTMLElement} */ (mesList[i]);
                if (!mes || mes.style?.contentVisibility === 'auto') continue;
                walkForShadowHosts(mes, foundHosts, seenRoots, chatBudget, false);
            }
        }
        knownShadowHosts = foundHosts;
        lastRootScanAt = Date.now();
    };

    const scheduleShadowHostScanIdle = () => {
        if (shadowScanTimer !== null) return;
        const run = () => {
            shadowScanTimer = null;
            shadowScanUsesRic = false;
            if (heavyScrolling || uiChatScrolling) return;
            try { scanShadowHosts(); } catch {}
        };
        if (typeof targetWindow?.requestIdleCallback === 'function') {
            shadowScanUsesRic = true;
            shadowScanTimer = targetWindow.requestIdleCallback(run, { timeout: 600 });
        } else {
            shadowScanUsesRic = false;
            shadowScanTimer = setTimeout(run, 0);
        }
    };

    const getAnimRoots = () => {
        const roots = [];
        const seen = new Set();
        const addRoot = (r) => {
            if (r && !seen.has(r) && typeof r.getAnimations === 'function') {
                seen.add(r);
                roots.push(r);
            }
        };
        addRoot(targetDocument);
        const now = Date.now();
        if (lastRootScanAt === 0) {
            try { scanShadowHosts(); } catch {}
        } else if (now - lastRootScanAt > ROOT_SCAN_TTL_MS) {
            if (heavyScrolling || uiChatScrolling) {
                scheduleShadowHostScanIdle();
            } else {
                try { scanShadowHosts(); } catch {}
            }
        }
        if (knownShadowHosts.length > 0) {
            const alive = [];
            for (let i = 0; i < knownShadowHosts.length; i++) {
                const host = knownShadowHosts[i];
                if (!host || host.isConnected === false || !host.shadowRoot) continue;
                alive.push(host);
                addRoot(host.shadowRoot);
            }
            knownShadowHosts = alive;
        }
        const chatEl = typeof targetDocument?.getElementById === 'function' ? targetDocument.getElementById('chat') : null;
        if (chatEl && typeof chatEl.getElementsByTagName === 'function') {
            const iframes = chatEl.getElementsByTagName('iframe');
            for (let i = 0; i < iframes.length; i++) {
                try {
                    const iframeDoc = iframes[i]?.contentDocument;
                    if (!iframeDoc) continue;
                    addRoot(iframeDoc);
                    const iBodyKids = iframeDoc.body?.children;
                    if (iBodyKids) {
                        const iHosts = [];
                        const iSeen = new Set();
                        const iBudget = { left: IFRAME_SCAN_CAP };
                        for (let j = 0; j < iBodyKids.length && iBudget.left > 0; j++) {
                            walkForShadowHosts(iBodyKids[j], iHosts, iSeen, iBudget, false);
                        }
                        for (let k = 0; k < iHosts.length; k++) addRoot(iHosts[k].shadowRoot);
                    }
                } catch {}
            }
        }
        return roots;
    };

    const pauseRootAnimations = (root) => {
        let list;
        try {
            list = root.getAnimations();
        } catch {
            return;
        }
        if (!Array.isArray(list)) return;
        for (let i = 0; i < list.length; i++) {
            const anim = list[i];
            if (!anim || anim.playState !== 'running') continue;
            let timing = null;
            try { timing = anim.effect?.getComputedTiming?.() || null; } catch {}
            if (timing && timing.iterations !== Infinity) continue;
            try {
                anim.pause();
                pausedAnims.push(anim);
            } catch {}
        }
    };

    const pauseRunningAnimations = () => {
        if (typeof targetDocument?.getAnimations !== 'function') return;
        const clsList = targetDocument?.documentElement?.classList;
        if (!clsList || typeof clsList.contains !== 'function' || !clsList.contains('st-pause-anim-scroll')) return;
        const roots = getAnimRoots();
        for (let i = 0; i < roots.length; i++) {
            pauseRootAnimations(roots[i]);
        }
    };

    const resumePausedAnimations = () => {
        if (pausedAnims.length === 0) return;
        const toResume = pausedAnims;
        pausedAnims = [];
        for (let i = 0; i < toResume.length; i++) {
            const anim = toResume[i];
            if (!anim || anim.playState !== 'paused') continue;
            try { anim.play(); } catch {}
        }
    };

    const syncGlobals = () => {
        const anyScrolling = Boolean(uiChatScrolling || uiPanelScrolling || heavyScrolling);
        if (win) {
            win.__ST_IS_SCROLLING__ = anyScrolling;
            win.__ST_HEAVY_SCROLL_BUSY__ = heavyScrolling;
        }
        const clsList = targetDocument?.documentElement?.classList;
        if (typeof targetDocument?.getAnimations === 'function') {
            if (heavyScrolling) pauseRunningAnimations();
            else resumePausedAnimations();
        } else if (clsList) {
            if (uiChatScrolling) clsList.add('st-active-scroll');
            else clsList.remove('st-active-scroll');
        }
    };

    const emitState = () => {
        const snap = {
            uiChatScrolling,
            uiPanelScrolling,
            heavyScrolling,
            isScrolling: Boolean(uiChatScrolling || uiPanelScrolling || heavyScrolling),
            gen: heavyGen,
        };
        for (const fn of listeners) {
            try { fn(snap); } catch {}
        }
    };

    const cancelWaiterFlushTimers = () => {
        for (const tid of waiterFlushTimers) {
            clearTimeout(tid);
        }
        waiterFlushTimers.clear();
    };

    const cancelJob = (key) => {
        const entry = jobs.get(key);
        if (!entry) return;
        if (entry.usingRic && typeof targetWindow?.cancelIdleCallback === 'function') {
            try { targetWindow.cancelIdleCallback(entry.timer); } catch {}
        } else if (entry.usingRaf && typeof cancelAnimationFrame === 'function') {
            try { cancelAnimationFrame(entry.timer); } catch {}
        } else if (entry.timer !== null) {
            clearTimeout(entry.timer);
        }
        jobs.delete(key);
    };

    const cancelAllCancelableJobs = () => {
        for (const [key, entry] of jobs) {
            if (entry.cancelOnScroll) {
                cancelJob(key);
                pendingWhenIdle.set(key, entry.spec);
            }
        }
    };

    const startJob = (key, spec) => {
        cancelJob(key);
        const gen = heavyGen;
        const exec = () => {
            jobs.delete(key);
            if (spec.cancelOnScroll && (heavyScrolling || gen !== heavyGen)) {
                pendingWhenIdle.set(key, spec);
                return;
            }
            try { spec.fn(); } catch {}
        };
        const delayMs = Math.max(0, Number(spec.settleMs) || 0);
        if (spec.useRic && delayMs === 0 && typeof targetWindow?.requestIdleCallback === 'function') {
            const tid = targetWindow.requestIdleCallback(exec, { timeout: Math.max(80, Number(spec.ricTimeout) || 350) });
            jobs.set(key, { timer: tid, usingRic: true, usingRaf: false, cancelOnScroll: spec.cancelOnScroll, spec });
        } else if (delayMs <= 0 && spec.useRaf && typeof requestAnimationFrame === 'function') {
            const tid = requestAnimationFrame(exec);
            jobs.set(key, { timer: tid, usingRic: false, usingRaf: true, cancelOnScroll: spec.cancelOnScroll, spec });
        } else {
            const tid = setTimeout(exec, delayMs);
            jobs.set(key, { timer: tid, usingRic: false, usingRaf: false, cancelOnScroll: spec.cancelOnScroll, spec });
        }
    };

    const flushIdleWaiters = () => {
        if (heavyScrolling || uiChatScrolling || uiPanelScrolling || waiters.length === 0) return;
        const batch = waiters.splice(0, waiters.length);
        const gen = heavyGen;
        for (let i = 0; i < batch.length; i++) {
            const fn = batch[i];
            let tid = null;
            tid = setTimeout(() => {
                if (tid !== null) waiterFlushTimers.delete(tid);
                if (gen !== heavyGen || heavyScrolling || uiChatScrolling || uiPanelScrolling) {
                    waiters.push(fn);
                    return;
                }
                try { fn(); } catch {}
            }, i * 16);
            waiterFlushTimers.add(tid);
        }
    };

    const flushPendingJobs = () => {
        if (heavyScrolling || pendingWhenIdle.size === 0) return;
        const entries = Array.from(pendingWhenIdle.entries());
        pendingWhenIdle.clear();
        for (let i = 0; i < entries.length; i++) {
            const [key, spec] = entries[i];
            startJob(key, spec);
        }
    };

    const finishUiChatScroll = () => {
        uiTimer = null;
        if (!uiChatScrolling) return;
        const remaining = uiLockMs - (Date.now() - lastChatScrollAt);
        if (remaining > 8) {
            uiTimer = setTimeout(finishUiChatScroll, remaining);
            return;
        }
        uiChatScrolling = false;
        syncGlobals();
        emitState();
    };

    const finishHeavyScroll = () => {
        heavyTimer = null;
        if (!heavyScrolling) return;
        const remaining = heavySettleMs - (Date.now() - lastChatScrollAt);
        if (remaining > 8) {
            heavyTimer = setTimeout(finishHeavyScroll, remaining);
            return;
        }
        heavyScrolling = false;
        syncGlobals();
        emitState();
        flushIdleWaiters();
        flushPendingJobs();
        if (lastRootScanAt === 0 || (Date.now() - lastRootScanAt > ROOT_SCAN_TTL_MS)) {
            scheduleShadowHostScanIdle();
        }
    };

    const markChatScroll = () => {
        lastChatScrollAt = Date.now();
        heavyGen++;
        if (waiterFlushTimers.size > 0) cancelWaiterFlushTimers();
        if (jobs.size > 0) cancelAllCancelableJobs();
        const changed = !uiChatScrolling || !heavyScrolling;
        uiChatScrolling = true;
        heavyScrolling = true;
        if (uiTimer === null) uiTimer = setTimeout(finishUiChatScroll, uiLockMs);
        if (heavyTimer === null) heavyTimer = setTimeout(finishHeavyScroll, heavySettleMs);
        if (changed) {
            syncGlobals();
            emitState();
        }
    };

    const setPanelScrolling = (active) => {
        const next = Boolean(active);
        if (next) {
            heavyGen++;
            cancelWaiterFlushTimers();
        }
        if (uiPanelScrolling === next) return;
        uiPanelScrolling = next;
        syncGlobals();
        emitState();
        if (!next && !heavyScrolling && !uiChatScrolling) flushIdleWaiters();
    };

    const scheduleWhenIdle = (key, fn, opts = {}) => {
        if (typeof fn !== 'function') return;
        const spec = {
            fn,
            settleMs: Math.max(0, Number(opts.settleMs) || 0),
            useRic: Boolean(opts.useRic),
            useRaf: Boolean(opts.useRaf),
            ricTimeout: Number(opts.ricTimeout) || 0,
            cancelOnScroll: opts.cancelOnScroll !== false,
        };
        if (spec.cancelOnScroll && heavyScrolling) {
            cancelJob(key);
            pendingWhenIdle.set(key, spec);
            return;
        }
        pendingWhenIdle.delete(key);
        startJob(key, spec);
    };

    /**
     * @param {number} [maxWaitMs]
     * @returns {Promise<void>}
     */
    const waitIdle = (maxWaitMs = 900) => {
        if (!uiChatScrolling && !uiPanelScrolling && !heavyScrolling) return Promise.resolve();
        return /** @type {Promise<void>} */ (new Promise((resolve) => {
            let done = false;
            const finish = () => {
                if (done) return;
                done = true;
                resolve();
            };
            waiters.push(finish);
            setTimeout(finish, Math.max(50, Math.min(2000, Number(maxWaitMs) || 900)));
        }));
    };

    const resetForChatChange = () => {
        heavyGen++;
        cancelWaiterFlushTimers();
        for (const key of Array.from(jobs.keys())) cancelJob(key);
        pendingWhenIdle.clear();
        if (uiTimer) { clearTimeout(uiTimer); uiTimer = null; }
        if (heavyTimer) { clearTimeout(heavyTimer); heavyTimer = null; }
        if (shadowScanTimer !== null) {
            if (shadowScanUsesRic && typeof targetWindow?.cancelIdleCallback === 'function') {
                try { targetWindow.cancelIdleCallback(shadowScanTimer); } catch {}
            } else {
                clearTimeout(shadowScanTimer);
            }
            shadowScanTimer = null;
            shadowScanUsesRic = false;
        }
        uiChatScrolling = false;
        heavyScrolling = false;
        resumePausedAnimations();
        knownShadowHosts = [];
        lastRootScanAt = 0;
        syncGlobals();
        emitState();
    };

    if (win) {
        win.__ST_IS_SCROLLING__ = false;
        win.__ST_HEAVY_SCROLL_BUSY__ = false;
        win.__ST_WAIT_SCROLL_IDLE__ = waitIdle;
    }

    return {
        markChatScroll,
        setPanelScrolling,
        scheduleWhenIdle,
        cancelJob: (key) => { cancelJob(key); pendingWhenIdle.delete(key); },
        hasJob: (key) => jobs.has(key) || pendingWhenIdle.has(key),
        waitIdle,
        resetForChatChange,
        resumePausedAnimations,
        warmShadowHosts: scheduleShadowHostScanIdle,
        isScrolling: () => Boolean(uiChatScrolling || uiPanelScrolling || heavyScrolling),
        isHeavyScrolling: () => heavyScrolling,
        isUiChatScrolling: () => uiChatScrolling,
        onStateChange(cb) {
            if (typeof cb !== 'function') return () => {};
            listeners.add(cb);
            return () => listeners.delete(cb);
        },
        getGen: () => heavyGen,
    };
}

/**
 * Creates the main chat viewport virtualization, lazy iframe, and media observer controller.
 * @param {{ prefs: Record<string, any>, stats: Record<string, any>, updateStatsUi?: (() => void) | null }} options
 */
export function createChatViewportController({ prefs, stats, updateStatsUi }) {
    /** @type {MutationObserver | null} */
    let _chatMediaObs = null;
    /** @type {any} */
    let _chatMediaTimer = null;
    /** @type {IntersectionObserver | null} */
    let iframeLifeObs = null;
    /** @type {number | null} */
    let iframeLifeMargin = null;
    /** @type {Element | null} */
    let iframeLifeRoot = null;
    /** @type {MutationObserver | null} */
    let mo = null;
    /** @type {Element | null} */
    let observedMoChatEl = null;
    let observedByLife = new WeakSet();
    /** @type {WeakMap<Element, { gen: number, top: number | null }>} */
    let capEvictedIframes = new WeakMap();
    /** @type {Set<HTMLIFrameElement>} */
    const pendingRestoreSet = new Set();
    /** @type {Map<MesHtmlElement, boolean>} */
    const pendingHibernationMap = new Map();
    /** @type {Set<HTMLElement>} */
    const dirtyVirtSet = new Set();
    /** @type {Set<(records: MutationRecord[]) => void>} */
    const chatMutationListeners = new Set();
    let chatChangeEpoch = 0;
    /** @type {Set<any>} */
    const chatChangeTimers = new Set();
    const chatStyleState = createChatStyleDedupeState();
    const dehydrationState = createOffscreenDehydrationState();
    /** @type {IntersectionObserver | null} */
    let dehydObs = null;
    /** @type {Element | null} */
    let dehydObsRoot = null;
    /** @type {number | null} */
    let dehydObsMargin = null;
    /** @type {MutationObserver | null} */
    let bgStyleObs = null;
    /** @type {Element | null} */
    let observedBgEl = null;
    let bgProxySyncing = false;
    let dehydListenersInstalled = false;
    let chatHoverLockInstalled = false;
    /** @type {Element | null} */
    let chatScrollBoundEl = null;
    /** @type {(() => void) | null} */
    let chatScrollHandler = null;
    /** @type {(() => void) | null} */
    let chatTouchMoveHandler = null;
    let panelHoverLockInstalled = false;
    /** @type {any} */
    let panelScrollLockTimer = null;
    let textareaSpellcheckInstalled = false;
    let imgLoadWatchInstalled = false;
    let pendingStreamRescan = false;
    let mesVirtDeferRetries = 0;
    let resizeVirtInstalled = false;
    /** @type {ResizeObserver | null} */
    let chatResizeObs = null;
    /** @type {Element | null} */
    let observedChatResizeEl = null;
    let lastChatWidth = 0;
    let lastWindowWidth = typeof window !== 'undefined' ? (window.innerWidth || 0) : 0;
    let lastChatLoadAt = 0;

    const scheduler = createScrollActivityScheduler({
        uiLockMs: UI_SCROLL_LOCK_MS,
        heavySettleMs: HEAVY_IDLE_SETTLE_MS,
    });

    function onChatMutations(cb) {
        if (typeof cb !== 'function') return () => {};
        chatMutationListeners.add(cb);
        return () => chatMutationListeners.delete(cb);
    }

    function notifyChatMutations(records) {
        if (chatMutationListeners.size === 0) return;
        for (const fn of chatMutationListeners) {
            try { fn(records); } catch {}
        }
    }

    const getRecentKeepCount = () => (
        isIosThinActive()
            ? IOS_RECENT_UNVIRTUALIZED_MES_COUNT
            : (prefs.ultraLiteMode ? 2 : RECENT_UNVIRTUALIZED_MES_COUNT)
    );
    const getIframeLifeMargin = () => (
        isIosThinActive()
            ? IOS_IFRAME_LIFE_MARGIN_PX
            : (prefs.ultraLiteMode ? 120 : 450)
    );
    const getNearMargin = () => (
        isIosThinActive()
            ? IOS_IFRAME_LIFE_MARGIN_PX
            : (prefs.ultraLiteMode ? 120 : 300)
    );
    const isBgProxyActive = () => {
        if (typeof globalThis !== 'undefined' && globalThis.__ST_V10_PLUGIN_AVAIL__ === false) return false;
        const mode = prefs?.displayImageProxy ?? 'auto';
        if (String(mode).trim().toLowerCase() === 'off') return false;
        return isIosThinActive() || shouldEnableDisplayImageProxy(mode);
    };

    function ensureBgStyleObserver(bgEl) {
        if (!bgEl || typeof MutationObserver === 'undefined') return;
        if (bgStyleObs && observedBgEl === bgEl) return;
        if (bgStyleObs) {
            try { bgStyleObs.disconnect(); } catch {}
            bgStyleObs = null;
        }
        observedBgEl = bgEl;
        bgStyleObs = new MutationObserver(() => {
            if (bgProxySyncing) return;
            syncBackgroundProxy();
        });
        bgStyleObs.observe(bgEl, { attributes: true, attributeFilter: ['style'] });
    }

    function syncBackgroundProxy() {
        const bgEl = typeof document !== 'undefined' ? document.getElementById('bg1') : null;
        if (!bgEl) return;
        ensureBgStyleObserver(bgEl);
        bgProxySyncing = true;
        try {
            const bgMaxWidth = isIosUltraTier() ? ULTRA_PROXY_MAX_WIDTH : IOS_PROXY_MAX_WIDTH;
            rewriteBackgroundElementProxy(bgEl, { active: isBgProxyActive(), maxWidth: bgMaxWidth });
        } finally {
            bgProxySyncing = false;
        }
    }

    function handleUnloadedIosIframe(iframe) {
        if (!iframe) return;
        capEvictedIframes.set(iframe, { gen: scheduler.getGen(), top: readIframeTop(iframe) });
        pendingRestoreSet.delete(iframe);
        tagIframeBlockAncestor(iframe);
        clearHibernationOnDeferredWrap(iframe);
        const chatEl = typeof document !== 'undefined' ? document.getElementById('chat') : null;
        if (chatEl) {
            ensureIframeLifecycleObserver(chatEl);
            observeWithLifecycle(iframe);
        }
    }

    function evictNonWinnerLiveIframes(plan) {
        if (!plan) return 0;
        let unloaded = 0;
        for (let i = 0; i < plan.liveEntries.length; i++) {
            const entry = plan.liveEntries[i];
            if (plan.winners.has(entry.iframe)) continue;
            if (entry.iframe.dataset?.stLazyDeferred === '1') continue;
            if (teardownLiveIframe(entry.iframe, entry, handleUnloadedIosIframe)) {
                unloaded++;
            }
        }
        return unloaded;
    }

    function enforceIosCapIfActive(chatEl = (typeof document !== 'undefined' ? document.getElementById('chat') : null)) {
        if (!isIosThinActive() || !chatEl) return;
        enforceIosIframeCap(chatEl, {
            maxActive: getActiveIosIframeMaxActive(),
            unloadDistancePx: getActiveIosIframeUnloadDistance(),
            onUnload: handleUnloadedIosIframe,
        });
    }

    function reconcileIosIframes(
        chatEl = (typeof document !== 'undefined' ? document.getElementById('chat') : null),
        { allowDeferredRestore = true, deferredMaxDistancePx = undefined } = {},
    ) {
        if (!isIosThinActive() || !chatEl) return;
        const margin = deferredMaxDistancePx !== undefined ? deferredMaxDistancePx : getIframeLifeMargin();
        const plan = selectIosIframeWinners(chatEl, {
            maxActive: getActiveIosIframeMaxActive(),
            unloadDistancePx: getActiveIosIframeUnloadDistance(),
            deferredMaxDistancePx: allowDeferredRestore ? margin : -1,
            includeDeferred: allowDeferredRestore,
        });
        evictNonWinnerLiveIframes(plan);
        if (!allowDeferredRestore) return;
        for (let i = 0; i < plan.deferredEntries.length; i++) {
            const target = plan.deferredEntries[i].iframe;
            if (!plan.winners.has(target)) continue;
            pendingRestoreSet.delete(target);
            capEvictedIframes.delete(target);
            unobserveWithLifecycle(target);
            restoreControllerIframe(target);
        }
    }

    function drainRestoreQueue() {
        if ((!prefs.lazyIframes && !isIosThinActive()) || scheduler.isHeavyScrolling()) return;
        const chatEl = document.getElementById('chat');
        const iosThin = isIosThinActive();
        const keepCount = getRecentKeepCount();
        const margin = iframeLifeMargin ?? getIframeLifeMargin();
        const chatRect = chatEl && typeof chatEl.getBoundingClientRect === 'function'
            ? chatEl.getBoundingClientRect()
            : null;
        const vpH = (typeof window !== 'undefined' && window.innerHeight) ? window.innerHeight : 900;
        const topLimit = (chatRect && chatRect.height > 0 ? chatRect.top : 0) - margin;
        const botLimit = (chatRect && chatRect.height > 0 ? chatRect.bottom : vpH) + margin;
        const iosPlan = iosThin && chatEl
            ? selectIosIframeWinners(chatEl, {
                maxActive: getActiveIosIframeMaxActive(),
                unloadDistancePx: getActiveIosIframeUnloadDistance(),
                deferredMaxDistancePx: margin,
                includeDeferred: true,
            })
            : null;
        while (pendingRestoreSet.size > 0) {
            const target = pendingRestoreSet.values().next().value;
            pendingRestoreSet.delete(target);
            if (!target || !target.isConnected || target.dataset.stLazyDeferred !== '1') {
                unobserveWithLifecycle(target);
                continue;
            }
            if (iosPlan) {
                if (!iosPlan.winners.has(target)) {
                    capEvictedIframes.set(target, { gen: scheduler.getGen(), top: readIframeTop(target) });
                    observeWithLifecycle(target);
                    continue;
                }
                evictNonWinnerLiveIframes(iosPlan);
                capEvictedIframes.delete(target);
                unobserveWithLifecycle(target);
                restoreControllerIframe(target);
                break;
            }
            if (!isInNewestMessages(target, keepCount) && typeof target.getBoundingClientRect === 'function') {
                const tRect = target.getBoundingClientRect();
                const isZeroBox = tRect.top === 0 && tRect.bottom === 0 && tRect.width === 0 && tRect.height === 0;
                if (!isZeroBox && (tRect.bottom < topLimit || tRect.top > botLimit)) {
                    observeWithLifecycle(target);
                    continue;
                }
            }
            unobserveWithLifecycle(target);
            restoreControllerIframe(target);
            break;
        }
        if (pendingRestoreSet.size > 0 && !scheduler.isHeavyScrolling()) {
            scheduler.scheduleWhenIdle('restore-drain', drainRestoreQueue, { useRaf: true, cancelOnScroll: true });
        }
    }

    function drainHibernationQueue() {
        if (scheduler.isHeavyScrolling() || (typeof window !== 'undefined' && window.__ST_STREAM_ACTIVE__ === true)) return;
        let wakes = 0;
        for (const [mes, shouldHib] of pendingHibernationMap) {
            if (shouldHib) continue;
            pendingHibernationMap.delete(mes);
            if (!mes || !mes.isConnected) continue;
            toggleInChatIframeHibernation(mes, false);
            wakes++;
            if (wakes >= 2) break;
        }
        if (pendingHibernationMap.size > 0) {
            for (const shouldHib of pendingHibernationMap.values()) {
                if (!shouldHib) {
                    scheduler.scheduleWhenIdle('hib-drain', drainHibernationQueue, { useRaf: true, cancelOnScroll: true });
                    return;
                }
            }
            for (const [mes, shouldHib] of pendingHibernationMap) {
                pendingHibernationMap.delete(mes);
                if (!mes || !mes.isConnected) continue;
                if (shouldHib && !mes.classList.contains('last_mes') && !mes.classList.contains('st-mes-recent')) {
                    toggleInChatIframeHibernation(mes, true);
                }
            }
        }
    }

    function scheduleRestoreDrain(delayMs = 0) {
        if (pendingRestoreSet.size === 0) return;
        scheduler.scheduleWhenIdle('restore-drain', drainRestoreQueue, {
            settleMs: delayMs,
            useRaf: delayMs <= 0,
            cancelOnScroll: true,
        });
    }

    function scheduleHibernationDrain(delayMs = 0) {
        if (pendingHibernationMap.size === 0) return;
        scheduler.scheduleWhenIdle('hib-drain', drainHibernationQueue, {
            settleMs: delayMs,
            useRaf: delayMs <= 0,
            cancelOnScroll: true,
        });
    }

    function scheduleVirtRefreshDebounced() {
        scheduler.scheduleWhenIdle('virt-refresh', () => {
            clearMessageVirtualization();
            scheduleMessageVirtualization();
        }, { settleMs: 200, cancelOnScroll: true });
    }

    function applySmoothTextareaSpellcheck() {
        const sendTa = document.getElementById('send_textarea');
        if (sendTa) sendTa.setAttribute('spellcheck', 'false');
        if (textareaSpellcheckInstalled) return;
        textareaSpellcheckInstalled = true;
        document.addEventListener('focusin', (e) => {
            const t = /** @type {Element | null} */ (e.target);
            if (t?.nodeType === 1 && t.tagName === 'TEXTAREA' && (t.id === 'curEditTextarea' || t.id === 'send_textarea')) {
                t.setAttribute('spellcheck', 'false');
            }
        }, true);
    }

    function isScrollablePanelTarget(el) {
        if (!el || el.nodeType !== 1 || !el.classList) return false;
        if (PANEL_SCROLL_LOCK_IDS.has(el.id)) return true;
        return el.classList.contains('scrollableInner') &&
            (el.parentElement?.id === 'left-nav-panel' || el.parentElement?.id === 'right-nav-panel');
    }

    function installPanelScrollHoverLocks() {
        if (panelHoverLockInstalled) return true;
        panelHoverLockInstalled = true;
        const activeScrollingPanels = new Set();
        const unlockPanels = () => {
            if (panelScrollLockTimer) {
                clearTimeout(panelScrollLockTimer);
                panelScrollLockTimer = null;
            }
            for (const el of activeScrollingPanels) {
                el.classList.remove('st-is-scrolling');
            }
            activeScrollingPanels.clear();
            scheduler.setPanelScrolling(false);
        };
        document.addEventListener('scroll', (e) => {
            const target = /** @type {Element | null} */ (e.target);
            if (!target || target.id === 'chat' || target.nodeType !== 1) return;
            if (!isScrollablePanelTarget(target)) return;
            if (!activeScrollingPanels.has(target)) {
                target.classList.add('st-is-scrolling');
                activeScrollingPanels.add(target);
            }
            scheduler.setPanelScrolling(true);
            if (panelScrollLockTimer) clearTimeout(panelScrollLockTimer);
            panelScrollLockTimer = setTimeout(unlockPanels, UI_SCROLL_LOCK_MS);
        }, { capture: true, passive: true });
        document.addEventListener('pointerdown', unlockPanels, { capture: true, passive: true });
        document.addEventListener('mousedown', unlockPanels, { capture: true, passive: true });
        return true;
    }

    function uninstallChatScrollHoverLock() {
        if (chatScrollBoundEl && typeof chatScrollBoundEl.removeEventListener === 'function') {
            if (chatScrollHandler) chatScrollBoundEl.removeEventListener('scroll', chatScrollHandler);
            if (chatTouchMoveHandler) chatScrollBoundEl.removeEventListener('touchmove', chatTouchMoveHandler);
        }
        chatScrollBoundEl = null;
        chatScrollHandler = null;
        chatTouchMoveHandler = null;
        chatHoverLockInstalled = false;
    }

    function installChatScrollHoverLock() {
        const chatEl = document.getElementById('chat');
        if (!chatEl) {
            uninstallChatScrollHoverLock();
            return false;
        }
        if (chatHoverLockInstalled && chatScrollBoundEl === chatEl) return true;
        uninstallChatScrollHoverLock();
        chatHoverLockInstalled = true;
        chatScrollBoundEl = chatEl;
        chatScrollHandler = () => {
            capEvictedIframes = new WeakMap();
            scheduler.markChatScroll();
        };
        chatTouchMoveHandler = () => {
            scheduler.markChatScroll();
        };
        chatEl.addEventListener('scroll', chatScrollHandler, { passive: true });
        chatEl.addEventListener('touchmove', chatTouchMoveHandler, { passive: true });
        if (!imgLoadWatchInstalled) {
            imgLoadWatchInstalled = true;
            chatEl.addEventListener('load', (e) => {
                const t = /** @type {Element | null} */ (e.target);
                if (t?.nodeType !== 1 || t.tagName !== 'IMG') return;
                const mes = /** @type {HTMLElement | null} */ (t.closest?.('.mes'));
                if (mes && mes.classList?.contains('st-mes-cv-virt')) {
                    markMessageHeightDirty(mes);
                }
            }, { capture: true, passive: true });
        }
        return true;
    }

    function clearChatChangeTimers() {
        for (const tid of chatChangeTimers) {
            clearTimeout(tid);
        }
        chatChangeTimers.clear();
    }

    function scheduleChatChangeTimer(fn, ms) {
        const epoch = chatChangeEpoch;
        let tid = null;
        tid = setTimeout(() => {
            if (tid !== null) chatChangeTimers.delete(tid);
            if (epoch !== chatChangeEpoch) return;
            fn();
        }, ms);
        chatChangeTimers.add(tid);
        return tid;
    }

    function tagIframeBlockAncestor(iframe) {
        try {
            let cur = iframe?.parentElement;
            while (cur && cur.parentElement) {
                if (cur.parentElement.classList?.contains('mes_text')) {
                    cur.classList.add('st-has-iframe');
                    break;
                }
                if (cur.classList?.contains('mes_text') || cur.classList?.contains('mes')) break;
                cur = cur.parentElement;
            }
        } catch {}
    }

    function clearHibernationOnDeferredWrap(iframe) {
        const wrap = iframe?.closest?.('.st-iframe-hibernated-wrap');
        if (!wrap) return;
        if (!wrap.querySelector?.('iframe:not([data-st-lazy-deferred="1"])')) {
            wrap.classList.remove('st-iframe-hibernated-wrap');
        }
    }

    function restoreControllerIframe(iframe) {
        if (!restoreIframe(iframe)) return;
        stats.restoredIframes++;
        updateStatsUi?.();
    }

    function restoreAllDeferredIframes() {
        scheduler.cancelJob('restore-drain');
        pendingRestoreSet.clear();
        document.querySelectorAll('iframe[data-st-lazy-deferred="1"]').forEach((f) => {
            restoreControllerIframe(/** @type {HTMLIFrameElement} */ (f));
        });
    }

    function observeWithLifecycle(el) {
        if (!el || !iframeLifeObs || observedByLife.has(el)) return;
        observedByLife.add(el);
        iframeLifeObs.observe(el);
    }

    function unobserveWithLifecycle(el) {
        if (!el) return;
        observedByLife.delete(el);
        try { iframeLifeObs?.unobserve(el); } catch {}
    }

    function syncThRenderActiveClass() {
        if (typeof document === 'undefined' || !document.documentElement) return false;
        let active = false;
        try {
            const es = typeof window !== 'undefined' ? window.SillyTavern?.getContext?.()?.extensionSettings : null;
            active = es?.tavern_helper?.render?.enabled === true
                && !(Array.isArray(es?.disabledExtensions) && es.disabledExtensions.includes('third-party/JS-Slash-Runner'));
        } catch {}
        document.documentElement.classList.toggle('st-th-render-active', active && !(typeof globalThis !== 'undefined' && globalThis.__ST_V9_COMPAT_MODE__ === true) && !prefs.v9CompatMode);
        return active;
    }

    function findHostMesForThIframe(chatEl, iframe, meta) {
        const direct = iframe?.closest?.('#chat .mes');
        if (direct) return direct;
        if (chatEl && meta?.isMessage && Number.isInteger(meta.mesId) && meta.mesId >= 0) {
            const targetId = String(meta.mesId);
            const rows = chatEl.children;
            for (let i = rows.length - 1; i >= 0; i--) {
                const r = rows[i];
                if (r?.classList?.contains('mes') && r.getAttribute('mesid') === targetId) {
                    return r;
                }
            }
        }
        return null;
    }

    function tryPreDeferThIframe(iframe, text, meta = null) {
        if ((!prefs.lazyIframes && !isIosThinActive()) || !iframe || iframe.tagName !== 'IFRAME' || typeof text !== 'string' || text.length <= 200) {
            return false;
        }
        const id = String(iframe.id || iframe.name || '');
        if (id.startsWith('TH-script--')) return false;
        const chatEl = typeof document !== 'undefined' ? document.getElementById('chat') : null;
        if (!chatEl) return false;
        const hostMes = findHostMesForThIframe(chatEl, iframe, meta);
        if (!hostMes) return false;
        const keepCount = getRecentKeepCount();
        if (isInNewestMessages(hostMes, keepCount)) return false;
        const isInitialLoadWindow = Boolean(
            (typeof globalThis !== 'undefined' && globalThis.__ST_V9_CHAT_SWITCHING__ === true) ||
            (Date.now() - lastChatLoadAt < 4500),
        );
        if (!isInitialLoadWindow && typeof hostMes.getBoundingClientRect === 'function') {
            const vh = (typeof window !== 'undefined' && window.innerHeight) ? window.innerHeight : 900;
            const nearMargin = getNearMargin();
            const rect = hostMes.getBoundingClientRect();
            const nearViewport = rect && rect.width > 0 && rect.height > 0 && rect.bottom >= -nearMargin && rect.top <= vh + nearMargin;
            if (nearViewport) return false;
        }
        iframe.dataset.stLazySrcdoc = text;
        iframe.dataset.stLazyDeferred = '1';
        if (iframe.isConnected) {
            tagIframeBlockAncestor(iframe);
            clearHibernationOnDeferredWrap(iframe);
            ensureIframeLifecycleObserver(chatEl);
            observeWithLifecycle(iframe);
        } else if (typeof MutationObserver === 'function') {
            ensureSingleChatObserver(chatEl);
        }
        stats.deferredIframes++;
        updateStatsUi?.();
        return true;
    }

    syncThRenderActiveClass();
    if (typeof globalThis !== 'undefined') {
        globalThis.__ST_PRE_DEFER_TH_IFRAME__ = tryPreDeferThIframe;
    }

    function deferIframesBatch(iframes) {
        if ((!prefs.lazyIframes && !isIosThinActive()) || !iframes || iframes.length === 0) return;
        if (scheduler.isHeavyScrolling()) {
            scheduleChatRescan();
            return;
        }
        const iosThin = isIosThinActive();
        const chatEl = document.getElementById('chat');
        const vh = (typeof window !== 'undefined' && window.innerHeight) ? window.innerHeight : 900;
        const keepCount = getRecentKeepCount();
        const nearMargin = getNearMargin();
        const isInitialLoadWindow = Boolean(
            (typeof globalThis !== 'undefined' && globalThis.__ST_V9_CHAT_SWITCHING__ === true) ||
            (Date.now() - lastChatLoadAt < 4500),
        );
        const iosPlan = iosThin && chatEl
            ? selectIosIframeWinners(chatEl, {
                maxActive: getActiveIosIframeMaxActive(),
                unloadDistancePx: getActiveIosIframeUnloadDistance(),
                deferredMaxDistancePx: isInitialLoadWindow ? -1 : nearMargin,
                includeDeferred: true,
            })
            : null;
        if (iosPlan) {
            evictNonWinnerLiveIframes(iosPlan);
        }
        const reads = [];
        for (let i = 0; i < iframes.length; i++) {
            const iframe = iframes[i];
            if (!iframe || String(iframe.id || iframe.name || '').startsWith('TH-script--')) continue;
            const keep = iosPlan ? iosPlan.winners.has(iframe) : isInNewestMessages(iframe, keepCount);
            const rect = keep ? null : iframe.getBoundingClientRect();
            const isDeferred = iframe.dataset.stLazyDeferred === '1';
            const srcdoc = (!keep && !isDeferred) ? iframe.getAttribute('srcdoc') : null;
            const src = (!keep && !isDeferred && !(srcdoc && srcdoc.length > 200)) ? iframe.getAttribute('src') : null;
            reads.push({ iframe, keep, rect, isDeferred, srcdoc, src });
        }
        for (let i = 0; i < reads.length; i++) {
            const { iframe, keep, rect, isDeferred, srcdoc, src } = reads[i];
            tagIframeBlockAncestor(iframe);
            if (keep) {
                if (isDeferred) {
                    capEvictedIframes.delete(iframe);
                    unobserveWithLifecycle(iframe);
                    restoreControllerIframe(iframe);
                }
                continue;
            }
            const nearViewport = !isInitialLoadWindow && rect && rect.width > 0 && rect.height > 0 && rect.bottom >= -nearMargin && rect.top <= vh + nearMargin;
            if (isDeferred) {
                if (iosPlan) {
                    if (nearViewport) {
                        capEvictedIframes.set(iframe, { gen: scheduler.getGen(), top: readIframeTop(iframe) });
                    }
                    observeWithLifecycle(iframe);
                    continue;
                }
                if (nearViewport) {
                    unobserveWithLifecycle(iframe);
                    restoreControllerIframe(iframe);
                } else {
                    observeWithLifecycle(iframe);
                }
                continue;
            }
            if (nearViewport) continue;
            if (srcdoc && srcdoc.length > 200) {
                iframe.dataset.stLazySrcdoc = srcdoc;
                iframe.dataset.stLazyDeferred = '1';
                if (typeof globalThis !== 'undefined' && typeof globalThis.__ST_V9_CANCEL_TH_IFRAME__ === 'function') {
                    globalThis.__ST_V9_CANCEL_TH_IFRAME__(iframe);
                }
                iframe.removeAttribute('srcdoc');
                if (iosThin) iframe.setAttribute('src', 'about:blank');
                clearHibernationOnDeferredWrap(iframe);
                observeWithLifecycle(iframe);
                stats.deferredIframes++;
                updateStatsUi?.();
            } else if (src && src !== 'about:blank' && !/^(?:javascript|vbscript|data|blob):/i.test(src.trim())) {
                iframe.dataset.stLazySrc = src;
                iframe.dataset.stLazyDeferred = '1';
                iframe.setAttribute('src', 'about:blank');
                clearHibernationOnDeferredWrap(iframe);
                observeWithLifecycle(iframe);
                stats.deferredIframes++;
                updateStatsUi?.();
            }
        }
        if (iosThin) {
            enforceIosCapIfActive(chatEl);
        }
    }

    function scheduleChatRescan() {
        if (!prefs.lazyIframes && !isIosThinActive()) return;
        scheduler.scheduleWhenIdle('iframe-rescan', () => {
            if (!prefs.lazyIframes && !isIosThinActive()) return;
            const chatEl = document.getElementById('chat');
            if (chatEl) deferIframesBatch(chatEl.querySelectorAll('iframe'));
        }, { settleMs: 120, cancelOnScroll: true });
    }

    function scheduleLazyChatMedia() {
        scheduler.scheduleWhenIdle('chat-media', () => {
            applyLazyChatMedia(document.getElementById('chat'), { prefs });
        }, { settleMs: 180, useRic: true, ricTimeout: 600, cancelOnScroll: true });
    }

    function syncRecentChatMessages() {
        const chatEl = document.getElementById('chat');
        if (!chatEl) return;
        const keepCount = getRecentKeepCount();
        /** @type {MesHtmlElement[]} */
        const mesList = [];
        const rows = chatEl.children;
        for (let i = 0; i < rows.length; i++) {
            if (rows[i].classList?.contains('mes')) mesList.push(/** @type {MesHtmlElement} */ (rows[i]));
        }
        const recentStart = Math.max(0, mesList.length - keepCount);
        for (let i = 0; i < mesList.length; i++) {
            const m = mesList[i];
            if (i >= recentStart) {
                m.classList.add('st-mes-recent');
                m.classList.remove('st-mes-cv-virt');
                if (m.dataset.stMeasH) {
                    delete m.dataset.stMeasH;
                    m.style.removeProperty('contain-intrinsic-block-size');
                }
                toggleInChatIframeHibernation(m, false, null, keepCount);
            } else {
                m.classList.remove('st-mes-recent');
            }
        }
        scheduleMessageVirtualization();
    }

    function markMessageHeightDirty(mesEl) {
        if (!mesEl || !mesEl.classList?.contains('mes')) return;
        dirtyVirtSet.add(mesEl);
        scheduleMessageVirtualization();
    }

    function clearMessageVirtualization() {
        scheduler.cancelJob('mes-virt');
        dirtyVirtSet.clear();
        const chatEl = document.getElementById('chat');
        if (!chatEl) return;
        const rows = chatEl.children;
        for (let i = 0; i < rows.length; i++) {
            const m = /** @type {HTMLElement} */ (rows[i]);
            if (!m.classList?.contains('mes')) continue;
            m.classList.remove('st-mes-cv-virt');
            if (m.dataset.stMeasH) {
                delete m.dataset.stMeasH;
                m.style.removeProperty('contain-intrinsic-block-size');
            }
        }
    }

    function hasIncompleteImage(mesEl) {
        if (!mesEl || typeof mesEl.querySelectorAll !== 'function') return false;
        const imgs = mesEl.querySelectorAll('img');
        for (let i = 0; i < imgs.length; i++) {
            const im = imgs[i];
            if (!im.complete && (im.getAttribute('src') || im.currentSrc)) return true;
        }
        return false;
    }

    function hasUnhiddenRawFrontendPre(mesEl) {
        if (!mesEl || typeof mesEl.querySelectorAll !== 'function') return false;
        const pres = mesEl.querySelectorAll('pre');
        for (let i = 0; i < pres.length; i++) {
            const pre = pres[i];
            if (pre.classList?.contains('hidden!') || pre.classList?.contains('hidden')) continue;
            const inThWrap = Boolean(pre.parentElement?.classList?.contains('TH-render'));
            const code = pre.querySelector?.('code.custom-html, code.custom-language-html, code.language-html');
            if (inThWrap || code || pre.classList?.contains('st-pre-th-pending')) {
                const len = (code?.textContent?.length ?? pre.textContent?.length ?? 0);
                if (len > 1500) return true;
            }
        }
        return false;
    }

    function syncMessageLevelVirtualization() {
        if (typeof document === 'undefined' || !document) return;
        const chatEl = document.getElementById('chat');
        if (!chatEl) return;
        if (!prefs.contentVisibility && !prefs.ultraLiteMode) {
            clearMessageVirtualization();
            return;
        }
        const rows = chatEl.children;
        /** @type {MesHtmlElement[]} */
        const mesList = [];
        for (let i = 0; i < rows.length; i++) {
            if (rows[i].classList?.contains('mes')) mesList.push(/** @type {MesHtmlElement} */ (rows[i]));
        }

        const minMes = prefs.ultraLiteMode ? 6 : CV_VIRT_MIN_MES_COUNT;
        if (mesList.length <= minMes) {
            // Single read pass for iframe wrap heights before any writes
            /** @type {HTMLElement[]} */
            const shortWraps = [];
            for (let i = 0; i < mesList.length; i++) {
                const m = mesList[i];
                if (m._stHasIframeWrap === false || m.classList?.contains('st-mes-cv-virt') || hasUnhiddenRawFrontendPre(m)) continue;
                const wraps = m.querySelectorAll?.('.TH-render, .st-has-iframe');
                if (!wraps) continue;
                for (let j = 0; j < wraps.length; j++) {
                    const w = /** @type {HTMLElement} */ (wraps[j]);
                    if (!w.classList?.contains('st-iframe-hibernated-wrap') && w.querySelector?.('iframe')) {
                        shortWraps.push(w);
                    }
                }
            }
            if (shortWraps.length > 0) {
                const sHeights = new Array(shortWraps.length);
                for (let i = 0; i < shortWraps.length; i++) sHeights[i] = shortWraps[i].offsetHeight || 0;
                for (let i = 0; i < shortWraps.length; i++) {
                    const h = Math.round(sHeights[i]);
                    if (h > 32) shortWraps[i].dataset.stHibH = String(h);
                }
            }
            clearMessageVirtualization();
            return;
        }

        const keepRecent = prefs.ultraLiteMode ? 2 : CV_VIRT_KEEP_RECENT;
        const olderEnd = Math.max(0, mesList.length - keepRecent);

        // Phase 1: Pure READ/classify pass (no DOM writes before measuring offsetHeight)
        /** @type {HTMLElement[]} */
        const wrapsToMeasure = [];
        /** @type {MesHtmlElement[]} */
        const unvirtMes = [];
        /** @type {MesHtmlElement[]} */
        const candidates = [];
        /** @type {MesHtmlElement[]} */
        const heavyRegexMes = [];
        let deferredRawPre = false;

        for (let i = 0; i < mesList.length; i++) {
            const m = mesList[i];
            if (m._stHasIframeWrap !== false && !m.classList?.contains('st-mes-cv-virt') && !hasUnhiddenRawFrontendPre(m)) {
                const wraps = m.querySelectorAll?.('.TH-render, .st-has-iframe');
                if (wraps) {
                    for (let j = 0; j < wraps.length; j++) {
                        const w = /** @type {HTMLElement} */ (wraps[j]);
                        if (!w.classList?.contains('st-iframe-hibernated-wrap') && w.querySelector?.('iframe')) {
                            wrapsToMeasure.push(w);
                        }
                    }
                }
            }
        }

        const dirtyToUnskip = [];
        for (const m of dirtyVirtSet) {
            if (!m || !m.isConnected || dirtyToUnskip.length >= 4) {
                if (!m || !m.isConnected) dirtyVirtSet.delete(m);
                continue;
            }
            dirtyVirtSet.delete(m);
            if (m.classList.contains('st-mes-cv-virt')) dirtyToUnskip.push(m);
        }

        for (let i = olderEnd; i < mesList.length; i++) {
            const m = mesList[i];
            dirtyVirtSet.delete(m);
            if (m.classList.contains('st-mes-cv-virt') || m.dataset.stMeasH) unvirtMes.push(m);
        }

        for (let i = 0; i < olderEnd; i++) {
            const m = mesList[i];
            if (m.classList.contains('last_mes') || m.classList.contains('st-mes-recent') || m.querySelector?.('.edit_textarea')) {
                if (m.classList.contains('st-mes-cv-virt') || m.dataset.stMeasH) unvirtMes.push(m);
                continue;
            }
            if (!m.classList.contains('st-heavy-regex-mes')) {
                const mesText = m.querySelector?.('.mes_text');
                if (mesText && typeof mesText.querySelectorAll === 'function') {
                    const hasHeavyTag = Boolean(mesText.querySelector?.('style, svg'));
                    const domCount = hasHeavyTag ? 120 : mesText.querySelectorAll('*').length;
                    if (domCount >= 120) heavyRegexMes.push(m);
                }
            }
            if (m.classList.contains('st-mes-cv-virt') || hasIncompleteImage(m)) continue;
            if (hasUnhiddenRawFrontendPre(m)) {
                deferredRawPre = true;
                continue;
            }
            candidates.push(m);
        }

        // Phase 2: Single batched READ of offsetHeight for both iframe wraps and message candidates
        const wrapHeights = new Array(wrapsToMeasure.length);
        for (let i = 0; i < wrapsToMeasure.length; i++) {
            wrapHeights[i] = wrapsToMeasure[i].offsetHeight || 0;
        }
        const heights = new Array(candidates.length);
        for (let i = 0; i < candidates.length; i++) {
            heights[i] = candidates[i].offsetHeight || 0;
        }

        // Phase 3: Single batched WRITE pass
        for (let i = 0; i < wrapsToMeasure.length; i++) {
            const h = Math.round(wrapHeights[i]);
            if (h > 32) wrapsToMeasure[i].dataset.stHibH = String(h);
        }
        for (let i = 0; i < unvirtMes.length; i++) {
            const m = unvirtMes[i];
            m.classList.remove('st-mes-cv-virt');
            if (m.dataset.stMeasH) {
                delete m.dataset.stMeasH;
                m.style.removeProperty('contain-intrinsic-block-size');
            }
        }
        for (let i = 0; i < dirtyToUnskip.length; i++) {
            dirtyToUnskip[i].classList.remove('st-mes-cv-virt');
        }
        for (let i = 0; i < heavyRegexMes.length; i++) {
            heavyRegexMes[i].classList.add('st-heavy-regex-mes');
        }
        for (let i = 0; i < candidates.length; i++) {
            const h = Math.round(heights[i]);
            if (h < 24) continue;
            const m = candidates[i];
            m.dataset.stMeasH = String(h);
            m.style.containIntrinsicBlockSize = `auto ${h}px`;
            m.classList.add('st-mes-cv-virt');
        }

        if (deferredRawPre && mesVirtDeferRetries < 8) {
            mesVirtDeferRetries++;
            scheduler.scheduleWhenIdle('mes-virt-retry', () => {
                if (typeof document !== 'undefined' && document) scheduleMessageVirtualization();
            }, { settleMs: 450, cancelOnScroll: true });
        } else if (!deferredRawPre) {
            mesVirtDeferRetries = 0;
        }
        if (prefs.contentVisibility && !(typeof window !== 'undefined' && window.__ST_STREAM_ACTIVE__ === true)) {
            dedupeChatMessageStyles(chatEl, chatStyleState, { keepRecent: prefs.ultraLiteMode ? 2 : RECENT_UNVIRTUALIZED_MES_COUNT });
        }
        if (prefs.offscreenDehydration !== false && !(typeof window !== 'undefined' && window.__ST_STREAM_ACTIVE__ === true)) {
            scheduleOffscreenDehydration();
        }
        if (dirtyVirtSet.size > 0) scheduleMessageVirtualization(true);
    }

    function scheduleMessageVirtualization(force = false) {
        if (!prefs.contentVisibility && !prefs.ultraLiteMode) {
            clearMessageVirtualization();
            return;
        }
        installResizeVirtualizationWatcher();
        if (!force && scheduler.hasJob('mes-virt')) return;
        scheduler.scheduleWhenIdle('mes-virt', () => {
            if (typeof document === 'undefined' || !document) return;
            if (typeof window !== 'undefined' && window.__ST_STREAM_ACTIVE__ === true) {
                scheduler.scheduleWhenIdle('mes-virt', () => scheduleMessageVirtualization(true), { settleMs: 180, cancelOnScroll: true });
                return;
            }
            syncMessageLevelVirtualization();
        }, { settleMs: 16, cancelOnScroll: true });
    }

    function bindChatResizeObserver() {
        if (typeof ResizeObserver === 'undefined') return;
        const chatEl = document.getElementById('chat');
        if (!chatEl || observedChatResizeEl === chatEl) return;
        if (chatResizeObs) {
            try { chatResizeObs.disconnect(); } catch {}
        }
        observedChatResizeEl = chatEl;
        lastChatWidth = chatEl.clientWidth || 0;
        chatResizeObs = new ResizeObserver(() => {
            const w = chatEl.clientWidth || 0;
            if (!w || w === lastChatWidth) return;
            lastChatWidth = w;
            scheduleVirtRefreshDebounced();
        });
        chatResizeObs.observe(chatEl);
    }

    function installResizeVirtualizationWatcher() {
        bindChatResizeObserver();
        if (resizeVirtInstalled || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
        resizeVirtInstalled = true;
        lastWindowWidth = window.innerWidth || 0;
        window.addEventListener('resize', () => {
            const w = window.innerWidth || 0;
            if (w === lastWindowWidth) return;
            lastWindowWidth = w;
            scheduleVirtRefreshDebounced();
        }, { passive: true });
    }

    function ensureIframeLifecycleObserver(chatEl) {
        if (!chatEl || typeof IntersectionObserver === 'undefined') return null;
        const desiredMargin = getIframeLifeMargin();
        if (iframeLifeObs && iframeLifeRoot === chatEl && iframeLifeMargin === desiredMargin) {
            return iframeLifeObs;
        }
        if (iframeLifeObs) {
            try { iframeLifeObs.disconnect(); } catch {}
            iframeLifeObs = null;
            observedByLife = new WeakSet();
        }
        iframeLifeRoot = chatEl;
        iframeLifeMargin = desiredMargin;
        iframeLifeObs = new IntersectionObserver((entries) => {
            if (typeof window !== 'undefined' && window.__ST_STREAM_ACTIVE__ === true) return;
            const keepCount = getRecentKeepCount();
            const iosThin = isIosThinActive();
            /** @type {ReturnType<typeof selectIosIframeWinners> | null} */
            let iosPlan = null;
            for (let i = 0; i < entries.length; i++) {
                const e = entries[i];
                const target = /** @type {MesHtmlElement} */ (e.target);
                if (!target || !target.isConnected) {
                    unobserveWithLifecycle(target);
                    continue;
                }
                if (target.tagName === 'IFRAME') {
                    const iframeTarget = /** @type {HTMLIFrameElement} */ (e.target);
                    if ((!prefs.lazyIframes && !iosThin) || iframeTarget.dataset.stLazyDeferred !== '1') {
                        pendingRestoreSet.delete(iframeTarget);
                        unobserveWithLifecycle(iframeTarget);
                        continue;
                    }
                    if (e.isIntersecting) {
                        if (iosThin) {
                            const evictInfo = capEvictedIframes.get(iframeTarget);
                            const curTop = readIframeTop(iframeTarget);
                            if (evictInfo && evictInfo.gen === scheduler.getGen() && evictInfo.top === curTop) {
                                pendingRestoreSet.delete(iframeTarget);
                                continue;
                            }
                            if (!iosPlan) {
                                iosPlan = selectIosIframeWinners(chatEl, {
                                    maxActive: getActiveIosIframeMaxActive(),
                                    unloadDistancePx: getActiveIosIframeUnloadDistance(),
                                    deferredMaxDistancePx: desiredMargin,
                                    includeDeferred: true,
                                });
                            }
                            if (!iosPlan.winners.has(iframeTarget)) {
                                capEvictedIframes.set(iframeTarget, { gen: scheduler.getGen(), top: curTop });
                                pendingRestoreSet.delete(iframeTarget);
                                continue;
                            }
                            capEvictedIframes.delete(iframeTarget);
                            if (iframeTarget === iosPlan.newestIframe) {
                                pendingRestoreSet.delete(iframeTarget);
                                evictNonWinnerLiveIframes(iosPlan);
                                unobserveWithLifecycle(iframeTarget);
                                restoreControllerIframe(iframeTarget);
                                continue;
                            }
                            pendingRestoreSet.add(iframeTarget);
                            const restoreDelay = scheduler.isHeavyScrolling() ? 0 : ((Date.now() - lastChatLoadAt < 900) ? 650 : 220);
                            scheduleRestoreDrain(restoreDelay);
                            continue;
                        }
                        if (isInNewestMessages(iframeTarget, keepCount)) {
                            pendingRestoreSet.delete(iframeTarget);
                            unobserveWithLifecycle(iframeTarget);
                            restoreControllerIframe(iframeTarget);
                            continue;
                        }
                        pendingRestoreSet.add(iframeTarget);
                        const restoreDelay = scheduler.isHeavyScrolling() ? 0 : ((Date.now() - lastChatLoadAt < 900) ? 650 : 220);
                        scheduleRestoreDrain(restoreDelay);
                    } else {
                        capEvictedIframes.delete(iframeTarget);
                        pendingRestoreSet.delete(iframeTarget);
                    }
                    continue;
                }
                if (target.classList?.contains('mes')) {
                    if (target._stHasIframeWrap === false) continue;
                    const isRecent = target.classList.contains('last_mes') || target.classList.contains('st-mes-recent');
                    const shouldHibernate = !e.isIntersecting && !isRecent;
                    if (scheduler.isHeavyScrolling()) {
                        pendingHibernationMap.set(target, shouldHibernate);
                        continue;
                    }
                    if (e.isIntersecting) {
                        pendingHibernationMap.delete(target);
                        toggleInChatIframeHibernation(target, false, null, keepCount);
                    } else if (!isRecent) {
                        pendingHibernationMap.set(target, true);
                        scheduleHibernationDrain(220);
                    }
                }
            }
        }, { root: chatEl, rootMargin: `${desiredMargin}px 0px` });
        return iframeLifeObs;
    }

    function ensureDehydrationObserver(chatEl) {
        if (!chatEl || typeof IntersectionObserver === 'undefined') return null;
        const desiredMargin = isIosUltraTier()
            ? ULTRA_DEHYD_REHYDRATE_MARGIN_PX
            : (isIosThinActive() ? IOS_DEHYD_REHYDRATE_MARGIN_PX : OFFSCREEN_DEHYD_REHYDRATE_MARGIN_PX);
        if (dehydObs && dehydObsRoot === chatEl && dehydObsMargin === desiredMargin) return dehydObs;
        if (dehydObs) {
            try { dehydObs.disconnect(); } catch {}
            dehydObs = null;
        }
        dehydObsRoot = chatEl;
        dehydObsMargin = desiredMargin;
        dehydObs = new IntersectionObserver((entries) => {
            for (let i = 0; i < entries.length; i++) {
                const e = entries[i];
                if (!e.isIntersecting) continue;
                const target = /** @type {HTMLElement} */ (e.target);
                if (!target || target.dataset?.stDehydrated !== '1') {
                    try { dehydObs?.unobserve(target); } catch {}
                    continue;
                }
                rehydrateMessage(target, dehydrationState);
                try { dehydObs?.unobserve(target); } catch {}
            }
        }, { root: chatEl, rootMargin: `${desiredMargin}px 0px` });
        return dehydObs;
    }

    function rehydrateAllMessages() {
        const keys = Array.from(dehydrationState.snapshots.keys());
        for (let i = 0; i < keys.length; i++) {
            const mes = keys[i];
            rehydrateMessage(mes, dehydrationState);
            try { dehydObs?.unobserve(mes); } catch {}
        }
        const chatEl = typeof document !== 'undefined' ? document.getElementById('chat') : null;
        if (chatEl && typeof chatEl.querySelectorAll === 'function') {
            const leftovers = chatEl.querySelectorAll('.mes[data-st-dehydrated="1"]');
            for (let i = 0; i < leftovers.length; i++) {
                rehydrateMessage(leftovers[i], dehydrationState);
                try { dehydObs?.unobserve(leftovers[i]); } catch {}
            }
        }
    }

    function runOffscreenDehydrationNow(opts = {}) {
        if (prefs.offscreenDehydration === false) {
            rehydrateAllMessages();
            return 0;
        }
        if (typeof window !== 'undefined' && window.__ST_STREAM_ACTIVE__ === true) return 0;
        const chatEl = typeof document !== 'undefined' ? document.getElementById('chat') : null;
        if (!chatEl) return 0;
        installDehydrationRehydrateListeners();
        const count = dehydrateOffscreenMessages(chatEl, dehydrationState, {
            enabled: true,
            forceForHeapPressure: Boolean(opts.forceForHeapPressure) || isHeapPressureHigh(chatEl, opts.domNodeCount),
            domNodeCount: opts.domNodeCount,
        });
        if (count > 0 || dehydrationState.snapshots.size > 0) {
            const obs = ensureDehydrationObserver(chatEl);
            if (obs) {
                for (const mes of dehydrationState.snapshots.keys()) {
                    obs.observe(mes);
                }
            }
        }
        return count;
    }

    function scheduleOffscreenDehydration(opts = {}) {
        if (prefs.offscreenDehydration === false) {
            scheduler.cancelJob('offscreen-dehyd');
            rehydrateAllMessages();
            return;
        }
        installDehydrationRehydrateListeners();
        scheduler.scheduleWhenIdle('offscreen-dehyd', () => {
            if (prefs.offscreenDehydration === false) return;
            runOffscreenDehydrationNow(opts);
        }, { settleMs: 250, useRic: true, ricTimeout: 800, cancelOnScroll: true });
    }

    function installDehydrationRehydrateListeners() {
        if (dehydListenersInstalled || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
        dehydListenersInstalled = true;
        document.addEventListener('click', (e) => {
            const t = /** @type {Element | null} */ (e.target);
            const editBtn = t?.closest?.('.mes_edit');
            if (!editBtn) return;
            const mes = t?.closest?.('.mes');
            if (mes && (/** @type {HTMLElement} */ (mes).dataset?.stDehydrated === '1' || dehydrationState.snapshots.has(mes))) {
                rehydrateMessage(mes, dehydrationState);
                try { dehydObs?.unobserve(mes); } catch {}
            }
        }, true);
        document.addEventListener('focusin', (e) => {
            const t = /** @type {Element | null} */ (e.target);
            if (!t?.classList?.contains?.('edit_textarea')) return;
            const mes = t.closest?.('.mes');
            if (mes && (/** @type {HTMLElement} */ (mes).dataset?.stDehydrated === '1' || dehydrationState.snapshots.has(mes))) {
                rehydrateMessage(mes, dehydrationState);
                try { dehydObs?.unobserve(mes); } catch {}
            }
        }, true);
        document.addEventListener('input', (e) => {
            const t = /** @type {Element | null} */ (e.target);
            if (t?.id === 'chat_search' || t?.id === 'rm_search_bar') {
                rehydrateAllMessages();
            }
        }, true);
    }

    function syncOffscreenDehydration(opts = {}) {
        if (prefs.offscreenDehydration === false) {
            scheduler.cancelJob('offscreen-dehyd');
            rehydrateAllMessages();
            return 0;
        }
        installDehydrationRehydrateListeners();
        if (opts.immediate) return runOffscreenDehydrationNow(opts);
        scheduleOffscreenDehydration(opts);
        return 0;
    }

    function syncChatMesViewportObserver() {
        const chatEl = document.getElementById('chat');
        if (!chatEl) return;
        syncRecentChatMessages();
        const obs = ensureIframeLifecycleObserver(chatEl);
        if (!obs) return;
        const rows = chatEl.children;
        for (let i = 0; i < rows.length; i++) {
            const r = /** @type {HTMLElement} */ (rows[i]);
            if (r.classList?.contains('mes') && !r.dataset.stVpObserved) {
                r.dataset.stVpObserved = '1';
                observeWithLifecycle(r);
            }
        }
    }

    function claimChatDomOwnership() {
        if (typeof globalThis !== 'undefined') {
            globalThis.__ST_CHAT_DOM_OWNER__ = 'ST-SpeedBoost';
            try { globalThis.__ST_V8_DETACH_MEDIA_OBSERVER__?.(); } catch {}
        }
    }

    function ensureSingleChatObserver(chatEl) {
        if (!chatEl || typeof MutationObserver === 'undefined') return;
        if (mo && observedMoChatEl === chatEl) return;
        if (mo) { try { mo.disconnect(); } catch {} mo = null; }
        if (_chatMediaObs) { try { _chatMediaObs.disconnect(); } catch {} _chatMediaObs = null; }
        observedMoChatEl = chatEl;
        mo = new MutationObserver((records) => {
            notifyChatMutations(records);
            if (typeof window !== 'undefined' && window.__ST_STREAM_ACTIVE__ === true) {
                pendingStreamRescan = true;
                for (let i = 0; i < records.length; i++) {
                    if (records[i].target === chatEl) {
                        syncRecentChatMessages();
                        break;
                    }
                }
                return;
            }
            let needRescan = false;
            let sawTopLevelChatMsg = false;
            let addedMesCount = 0;
            let sawMediaNode = false;
            for (const rec of records) {
                if (rec.target === chatEl) sawTopLevelChatMsg = true;
                for (const rawNode of rec.addedNodes) {
                    if (rawNode.nodeType !== 1) continue;
                    const node = /** @type {MesHtmlElement} */ (rawNode);
                    if (node.tagName === 'IMG') {
                        sawMediaNode = true;
                    } else if (node.tagName === 'IFRAME') {
                        const hostMes = /** @type {MesHtmlElement | null} */ (node.closest?.('.mes'));
                        if (hostMes) hostMes._stHasIframeWrap = true;
                        if (node.dataset?.stLazyDeferred === '1') {
                            tagIframeBlockAncestor(node);
                            clearHibernationOnDeferredWrap(node);
                            ensureIframeLifecycleObserver(chatEl);
                            observeWithLifecycle(node);
                        }
                        needRescan = true;
                    } else {
                        if (node.classList?.contains('mes')) {
                            node._stHasIframeWrap = undefined;
                            addedMesCount++;
                            needRescan = true;
                        }
                        if (node.classList?.contains('edit_textarea') || (node.childElementCount > 0 && node.querySelector?.('.edit_textarea'))) {
                            const editMes = node.closest?.('.mes');
                            if (editMes && (/** @type {HTMLElement} */ (editMes).dataset?.stDehydrated === '1' || dehydrationState.snapshots.has(editMes))) {
                                rehydrateMessage(editMes, dehydrationState);
                                try { dehydObs?.unobserve(editMes); } catch {}
                            }
                        }
                        if (node.tagName === 'PRE' || (node.childElementCount > 0 && node.querySelector?.('pre > code'))) {
                            if (typeof globalThis !== 'undefined' && typeof globalThis.__ST_SHIELD_HEAVY_PRE__ === 'function') {
                                try { globalThis.__ST_SHIELD_HEAVY_PRE__(node.tagName === 'PRE' ? (node.parentElement || node) : node); } catch {}
                            }
                        }
                        if (node.childElementCount > 0 && node.querySelectorAll) {
                            const frames = node.querySelectorAll('iframe');
                            if (frames.length > 0) {
                                const hostMes = /** @type {MesHtmlElement | null} */ (node.closest?.('.mes'));
                                if (hostMes) hostMes._stHasIframeWrap = true;
                                for (let fi = 0; fi < frames.length; fi++) {
                                    if (frames[fi].dataset?.stLazyDeferred === '1') {
                                        tagIframeBlockAncestor(frames[fi]);
                                        clearHibernationOnDeferredWrap(frames[fi]);
                                        ensureIframeLifecycleObserver(chatEl);
                                        observeWithLifecycle(frames[fi]);
                                    }
                                }
                                needRescan = true;
                            }
                            if (!sawMediaNode && node.querySelector('img')) {
                                sawMediaNode = true;
                            }
                        }
                    }
                }
                if (rec.removedNodes && rec.removedNodes.length > 0) {
                    for (const rawNode of rec.removedNodes) {
                        if (rawNode.nodeType !== 1) continue;
                        const node = /** @type {HTMLElement} */ (rawNode);
                        if (node.tagName === 'IFRAME') {
                            unobserveWithLifecycle(node);
                            needRescan = true;
                        } else if (node.classList?.contains('mes')) {
                            if (node.childElementCount > 0 && node.querySelectorAll) {
                                node.querySelectorAll('iframe').forEach((f) => {
                                    unobserveWithLifecycle(f);
                                });
                            }
                            needRescan = true;
                        }
                    }
                }
            }
            if (addedMesCount >= 2) {
                lastChatLoadAt = Date.now();
            }
            if (sawTopLevelChatMsg) {
                syncRecentChatMessages();
                syncChatMesViewportObserver();
            }
            if (sawTopLevelChatMsg || sawMediaNode) {
                scheduleLazyChatMedia();
            }
            if (needRescan && (prefs.lazyIframes || isIosThinActive())) scheduleChatRescan();
        });
        mo.observe(chatEl, { childList: true, subtree: true });
    }

    function installChatMediaLazyObserver() {
        syncThRenderActiveClass();
        claimChatDomOwnership();
        syncBackgroundProxy();
        const chatEl = document.getElementById('chat');
        if (!chatEl) return;
        scheduleLazyChatMedia();
        ensureSingleChatObserver(chatEl);
        scheduler.warmShadowHosts?.();
    }

    function syncLazyIframeObservers() {
        syncThRenderActiveClass();
        claimChatDomOwnership();
        const chatEl = document.getElementById('chat');
        if (!prefs.lazyIframes && !isIosThinActive()) {
            scheduler.cancelJob('iframe-rescan');
            scheduler.cancelJob('restore-drain');
            pendingRestoreSet.clear();
            restoreAllDeferredIframes();
            installChatMediaLazyObserver();
            return;
        }
        if (chatEl) {
            ensureIframeLifecycleObserver(chatEl);
            deferIframesBatch(chatEl.querySelectorAll('iframe'));
            if (!scheduler.isHeavyScrolling()) enforceIosCapIfActive(chatEl);
            ensureSingleChatObserver(chatEl);
        }
    }

    scheduler.onStateChange((snap) => {
        if (snap.heavyScrolling) {
            capEvictedIframes = new WeakMap();
            return;
        }
        if (pendingHibernationMap.size > 0) scheduleHibernationDrain(0);
        if (isIosThinActive()) {
            capEvictedIframes = new WeakMap();
            reconcileIosIframes();
            if (prefs.offscreenDehydration !== false) scheduleOffscreenDehydration();
        }
        if (pendingRestoreSet.size > 0) scheduleRestoreDrain(0);
    });

    function handleChatChanged() {
        chatChangeEpoch++;
        clearChatChangeTimers();
        lastChatLoadAt = Date.now();
        syncThRenderActiveClass();
        scheduler.resetForChatChange();
        capEvictedIframes = new WeakMap();
        pendingRestoreSet.clear();
        pendingHibernationMap.clear();
        dirtyVirtSet.clear();
        dehydrationState.snapshots.clear();
        if (dehydObs) {
            try { dehydObs.disconnect(); } catch {}
            dehydObs = null;
            dehydObsRoot = null;
            dehydObsMargin = null;
        }
        restoreChatMessageStyles(document.getElementById('chat'), chatStyleState);
        if (_chatMediaTimer) {
            if (typeof window?.cancelIdleCallback === 'function') { try { window.cancelIdleCallback(_chatMediaTimer); } catch {} }
            clearTimeout(_chatMediaTimer);
            _chatMediaTimer = null;
        }
        bindChatResizeObserver();
        syncRecentChatMessages();
        scheduleMessageVirtualization();
        scheduleLazyChatMedia();
        syncBackgroundProxy();
        if (isIosThinActive() && prefs.offscreenDehydration !== false) scheduleOffscreenDehydration();
        if (iframeLifeObs) {
            try { iframeLifeObs.disconnect(); } catch {}
            iframeLifeObs = null;
            observedByLife = new WeakSet();
            const chatEl = document.getElementById('chat');
            if (chatEl) {
                const rows = chatEl.children;
                for (let i = 0; i < rows.length; i++) {
                    const row = /** @type {HTMLElement} */ (rows[i]);
                    if (row?.dataset?.stVpObserved) delete row.dataset.stVpObserved;
                }
            }
            scheduleChatChangeTimer(syncChatMesViewportObserver, 60);
            scheduleChatChangeTimer(syncChatMesViewportObserver, 450);
            if (prefs.lazyIframes || isIosThinActive()) syncLazyIframeObservers();
        }
        if (prefs.lazyIframes || isIosThinActive()) {
            scheduleChatChangeTimer(() => {
                if (prefs.lazyIframes || isIosThinActive()) scheduleChatRescan();
            }, 650);
        }
    }

    function onStreamSettled() {
        if (!pendingStreamRescan) return;
        pendingStreamRescan = false;
        syncRecentChatMessages();
        syncChatMesViewportObserver();
        scheduleMessageVirtualization();
        scheduleLazyChatMedia();
        scheduleChatRescan();
        if (isIosThinActive() && prefs.offscreenDehydration !== false) scheduleOffscreenDehydration();
    }

    function handleLayoutThemeChanged() {
        scheduleVirtRefreshDebounced();
        syncBackgroundProxy();
    }

    _activeViewportHooks = {
        dehydrationState,
        observeDehydrated(chatEl) {
            const obs = ensureDehydrationObserver(chatEl);
            if (!obs) return;
            for (const mes of dehydrationState.snapshots.keys()) {
                obs.observe(mes);
            }
        },
        onIframeUnloaded: handleUnloadedIosIframe,
    };

    if (typeof globalThis !== 'undefined') {
        globalThis.__ST_IOS_EMERGENCY_TRIM__ = () => {
            emergencyTrimForBackground();
        };
        const hooks = (globalThis.__ST_STREAM_SETTLED_HOOKS__ ||= new Set());
        hooks.add(onStreamSettled);
    }

    return {
        applySmoothTextareaSpellcheck,
        installPanelScrollHoverLocks,
        installChatScrollHoverLock,
        uninstallChatScrollHoverLock,
        syncLazyIframeObservers,
        restoreAllDeferredIframes,
        installChatMediaLazyObserver,
        applyLazyChatMedia: (rootEl, opts) => applyLazyChatMedia(rootEl, opts || { prefs }),
        syncRecentChatMessages,
        syncChatMesViewportObserver,
        syncMessageLevelVirtualization,
        clearMessageVirtualization,
        markMessageHeightDirty,
        syncOffscreenDehydration,
        rehydrateAllMessages,
        onChatMutations,
        getScrollScheduler: () => scheduler,
        onStreamSettled,
        handleChatChanged,
        handleLayoutThemeChanged,
        syncBackgroundProxy,
        syncScrollAnimPause: () => {
            if (!prefs?.pauseAnimOnScroll) scheduler.resumePausedAnimations();
        },
    };
}

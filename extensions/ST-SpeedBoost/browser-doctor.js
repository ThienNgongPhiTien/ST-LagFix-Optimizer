// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import { analyzeLagDiagnosis } from './lag-doctor.js';

/** @type {WeakMap<object, Promise<any>>} */
const _inFlightByWin = new WeakMap();

const SOFTWARE_GPU_RE = /SwiftShader|llvmpipe|Software|Microsoft Basic Render/i;
const THIRD_PARTY_EXT_RE = /\/scripts\/extensions\/third-party\/([^/?#]+)\/([^?#]*)/i;
const SELF_DIAG_INVOKER_RE = /st_sb_(?:full_diag_btn|cc_quick_diag)\b/i;
const REFRESH_TIERS = [60, 75, 90, 120, 144, 165, 240];

export const LAST_DIAG_SCORE_STORAGE_KEY = 'st_sb_last_diag_score_v1';
export const LAST_DIAG_SCORE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * @param {number} score
 * @param {boolean} [hasCrit]
 * @param {boolean} [hasWarn]
 * @returns {'ok' | 'warn' | 'crit'}
 */
function deriveDiagGrade(score, hasCrit = false, hasWarn = false) {
    if (score < 55 || hasCrit) return 'crit';
    if (score < 85 || hasWarn) return 'warn';
    return 'ok';
}

/**
 * @param {any} [win]
 * @returns {Pick<Storage, 'getItem' | 'setItem'> | null}
 */
function getSafeLocalStorage(win = null) {
    if (win && typeof win === 'object') {
        try {
            return win.localStorage || null;
        } catch {
            return null;
        }
    }
    try {
        if (typeof window !== 'undefined' && window?.localStorage) {
            return window.localStorage;
        }
    } catch {}
    try {
        const desc = typeof globalThis !== 'undefined'
            ? Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
            : null;
        if (desc && 'value' in desc && desc.value) {
            return desc.value;
        }
    } catch {}
    return null;
}

/**
 * Reads the 24h cached browser diagnosis score from localStorage.
 * @param {Pick<Storage, 'getItem'> | null} [storage]
 * @param {number} [nowMs]
 * @returns {{ score: number, grade: string, ts: number, stale: boolean } | null}
 */
export function readCachedDiagScore(storage = undefined, nowMs = Date.now()) {
    const store = storage === undefined ? getSafeLocalStorage() : storage;
    if (!store || typeof store.getItem !== 'function') return null;
    try {
        const raw = store.getItem(LAST_DIAG_SCORE_STORAGE_KEY);
        if (!raw || typeof raw !== 'string') return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return null;
        const rawScore = parsed.score;
        if (typeof rawScore !== 'number' || !Number.isFinite(rawScore) || rawScore < 0 || rawScore > 100) {
            return null;
        }
        const rawTs = parsed.ts;
        if (typeof rawTs !== 'number' || !Number.isFinite(rawTs) || rawTs <= 0) {
            return null;
        }
        const score = Math.round(rawScore);
        const ts = Math.round(rawTs);
        const rawGrade = typeof parsed.grade === 'string' ? parsed.grade.trim() : '';
        const grade = (rawGrade === 'ok' || rawGrade === 'warn' || rawGrade === 'crit')
            ? rawGrade
            : deriveDiagGrade(score);
        const now = (typeof nowMs === 'number' && Number.isFinite(nowMs)) ? nowMs : Date.now();
        const stale = (ts > now + 60_000) || ((now - ts) >= LAST_DIAG_SCORE_TTL_MS);
        return { score, grade, ts, stale };
    } catch {
        return null;
    }
}

/**
 * Persists the latest browser diagnosis score into localStorage (best-effort, never throws).
 * @param {{ score?: number, grade?: string } | null} report
 * @param {Pick<Storage, 'setItem'> | null} [storage]
 * @param {number} [nowMs]
 * @returns {{ score: number, grade: string, ts: number } | null}
 */
export function writeCachedDiagScore(report, storage = undefined, nowMs = Date.now()) {
    if (!report || typeof report !== 'object') return null;
    const rawScore = report.score;
    if (typeof rawScore !== 'number' || !Number.isFinite(rawScore) || rawScore < 0 || rawScore > 100) {
        return null;
    }
    const store = storage === undefined ? getSafeLocalStorage() : storage;
    if (!store || typeof store.setItem !== 'function') return null;
    const score = Math.round(rawScore);
    const rawGrade = typeof report.grade === 'string' ? report.grade.trim() : '';
    const grade = (rawGrade === 'ok' || rawGrade === 'warn' || rawGrade === 'crit')
        ? rawGrade
        : deriveDiagGrade(score);
    const ts = (typeof nowMs === 'number' && Number.isFinite(nowMs) && nowMs > 0)
        ? Math.round(nowMs)
        : Date.now();
    const payload = { score, grade, ts };
    try {
        store.setItem(LAST_DIAG_SCORE_STORAGE_KEY, JSON.stringify(payload));
        return payload;
    } catch {
        return null;
    }
}

/**
 * @param {any} val
 * @returns {string}
 */
function escHtml(val) {
    return String(val ?? '').replace(/[&<>"']/g, (c) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    }[c] || c));
}

/**
 * @param {any} text
 * @returns {string}
 */
function redactSecrets(text) {
    return String(text ?? '')
        .replace(/\bsk-[A-Za-z0-9_-]{6,}\b/g, '[REDACTED]')
        .replace(/\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/gi, 'Bearer [REDACTED]')
        .replace(/\b(api[_-]?key|token|cookie|authorization)\s*[:=]\s*([^\s,;'"&]+)/gi, '$1=[REDACTED]');
}

/**
 * @param {any} raw
 * @param {number} [maxLen]
 * @param {string} [fallback]
 * @returns {string}
 */
function sanitizeTextLabel(raw, maxLen = 80, fallback = '') {
    const str = redactSecrets(raw);
    let out = '';
    for (let i = 0; i < str.length; i++) {
        const code = str.charCodeAt(i);
        out += (code <= 0x1F || code === 0x7F) ? ' ' : str[i];
    }
    const clean = out.replace(/\s+/g, ' ').trim();
    if (!clean) return fallback;
    return clean.slice(0, maxLen);
}

/**
 * @param {string} raw
 * @returns {string}
 */
function decodeSafe(raw) {
    try {
        return decodeURIComponent(raw);
    } catch {
        return raw;
    }
}

/**
 * @param {any} rawUrl
 * @returns {string}
 */
function sanitizeScriptSource(rawUrl) {
    const raw = String(rawUrl ?? '').trim();
    if (!raw) return '';
    const noQuery = raw.split(/[?#]/)[0];
    const tpMatch = noQuery.match(THIRD_PARTY_EXT_RE);
    if (tpMatch) {
        const ext = sanitizeTextLabel(decodeSafe(tpMatch[1]), 64, 'unknown');
        const restParts = decodeSafe(tpMatch[2]).split('/').filter(Boolean);
        const file = sanitizeTextLabel(restParts[restParts.length - 1] || 'index.js', 64, 'index.js');
        return `/scripts/extensions/third-party/${ext}/${file}`;
    }
    const scriptsIdx = noQuery.toLowerCase().indexOf('/scripts/');
    if (scriptsIdx >= 0) {
        const tail = decodeSafe(noQuery.slice(scriptsIdx + '/scripts/'.length));
        const parts = tail.split('/').filter(Boolean);
        const file = sanitizeTextLabel(parts[parts.length - 1] || '', 64, '');
        return file ? `/scripts/${file}` : '';
    }
    const baseParts = decodeSafe(noQuery).replace(/\\/g, '/').split('/').filter(Boolean);
    const leaf = sanitizeTextLabel(baseParts[baseParts.length - 1] || '', 64, '');
    if (!leaf || /^[a-z0-9.-]+:\d+$/i.test(leaf)) return '';
    return `/scripts/${leaf}`;
}

/**
 * @param {any} el
 * @param {string} cls
 * @returns {boolean}
 */
function hasCls(el, cls) {
    return Boolean(el?.classList?.contains?.(cls));
}

/**
 * @param {() => any} fn
 * @returns {number}
 */
function safeLen(fn) {
    try {
        const list = fn();
        return Number(list?.length) || 0;
    } catch {
        return 0;
    }
}

/**
 * @param {number} n
 * @returns {number}
 */
function round1(n) {
    return Math.round(n * 10) / 10;
}

/**
 * @param {number} n
 * @returns {number}
 */
function round2(n) {
    return Math.round(n * 100) / 100;
}

/**
 * @param {number[]} sorted
 * @param {number} p
 * @returns {number | null}
 */
function percentile(sorted, p) {
    if (!sorted.length) return null;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)));
    return sorted[idx];
}

/**
 * @param {any} cs
 * @returns {boolean}
 */
function hasActiveBackdropBlur(cs) {
    if (!cs) return false;
    const raw = String(cs.backdropFilter || cs.webkitBackdropFilter || '').trim();
    if (!raw || raw.toLowerCase() === 'none') return false;
    const m = raw.match(/blur\(\s*([^)]+)\)/i);
    if (!m) return false;
    const arg = m[1].trim().toLowerCase();
    if (!arg || arg === '0' || arg === '0px' || arg === '0rem' || arg === '0em' || arg === '0%') return false;
    const num = Number.parseFloat(arg);
    if (Number.isFinite(num) && num <= 0 && /^0+(?:\.0+)?[a-z%]*$/i.test(arg)) return false;
    return true;
}

/**
 * @param {any} cs
 * @returns {boolean}
 */
function hasFixedBackground(cs) {
    if (!cs) return false;
    const raw = String(cs.backgroundAttachment || '').trim().toLowerCase();
    if (!raw) return false;
    return raw.split(',').some((part) => part.trim() === 'fixed');
}

/**
 * @param {any} win
 * @returns {number}
 */
function getNow(win) {
    if (typeof win?.performance?.now === 'function') return win.performance.now();
    if (typeof performance?.now === 'function') return performance.now();
    return Date.now();
}

/**
 * @param {any} fetchFn
 * @param {string} url
 * @param {RequestInit} init
 * @param {number} timeoutMs
 * @param {any} [win]
 * @returns {Promise<any>}
 */
async function fetchWithTimeout(fetchFn, url, init, timeoutMs, win) {
    if (typeof fetchFn !== 'function') return null;
    const AbortCtor = win?.AbortController || globalThis.AbortController;
    const controller = typeof AbortCtor === 'function' ? new AbortCtor() : null;
    const setT = typeof win?.setTimeout === 'function' ? win.setTimeout.bind(win) : setTimeout;
    const clearT = typeof win?.clearTimeout === 'function' ? win.clearTimeout.bind(win) : clearTimeout;
    /** @type {any} */
    let timer = null;
    try {
        const reqInit = controller ? { ...init, signal: controller.signal } : { ...init };
        const timeoutPromise = new Promise((_, reject) => {
            timer = setT(() => {
                try { controller?.abort?.(); } catch {}
                reject(new Error('timeout'));
            }, timeoutMs);
            timer?.unref?.();
        });
        return await Promise.race([Promise.resolve(fetchFn(url, reqInit)), timeoutPromise]);
    } catch {
        return null;
    } finally {
        if (timer !== null) clearT(timer);
    }
}

/**
 * @param {any} [win]
 * @param {Record<string, any> | null} [runtimeOverride]
 * @returns {'off' | 'standard' | 'ultra'}
 */
function resolveIosThinTier(win = null, runtimeOverride = null) {
    const explicitTier = runtimeOverride?.iosThinTier;
    if (explicitTier === 'ultra' || explicitTier === 'standard' || explicitTier === 'off') {
        if (explicitTier !== 'off') return explicitTier;
        if (runtimeOverride?.iosThinActive === true) return 'standard';
        return 'off';
    }
    if (runtimeOverride && typeof runtimeOverride.iosThinActive === 'boolean') {
        if (!runtimeOverride.iosThinActive) return 'off';
        const winTier = win?.__ST_IOS_THIN_TIER__ ?? globalThis.__ST_IOS_THIN_TIER__;
        return winTier === 'ultra' ? 'ultra' : 'standard';
    }
    const rawTier = win?.__ST_IOS_THIN_TIER__ !== undefined
        ? win.__ST_IOS_THIN_TIER__
        : (win?.__ST_IOS_THIN_CLIENT__ === false ? 'off' : globalThis.__ST_IOS_THIN_TIER__);
    if (rawTier === 'ultra') return 'ultra';
    if (rawTier === 'standard') return 'standard';
    const active = Boolean(
        win?.__ST_IOS_THIN_CLIENT__ === true
        || (win?.__ST_IOS_THIN_CLIENT__ === undefined && globalThis.__ST_IOS_THIN_CLIENT__ === true),
    );
    return active ? 'standard' : 'off';
}

/**
 * @param {string} ua
 * @returns {{ browserName: string, browserVersion: string, isAndroid: boolean, browserLabel: string }}
 */
function parseUserAgent(ua) {
    const s = String(ua || '');
    const isAndroid = /Android/i.test(s);
    /** @type {Array<[string, RegExp]>} */
    const patterns = [
        ['Edge', /EdgA?\/(\d+)/i],
        ['Opera', /OPR\/(\d+)/i],
        ['SamsungBrowser', /SamsungBrowser\/(\d+)/i],
        ['Firefox', /Firefox\/(\d+)/i],
        ['Chrome', /Chrome\/(\d+)/i],
        ['Safari', /Version\/(\d+).*Safari/i],
    ];
    for (const [name, re] of patterns) {
        const m = s.match(re);
        if (m) {
            const ver = m[1];
            return {
                browserName: name,
                browserVersion: ver,
                isAndroid,
                browserLabel: `${name} ${ver}${isAndroid ? ' (Android)' : ''}`,
            };
        }
    }
    return {
        browserName: isAndroid ? 'AndroidWebView' : 'Unknown',
        browserVersion: '',
        isAndroid,
        browserLabel: isAndroid ? 'Trình duyệt Android' : 'Không rõ trình duyệt',
    };
}

/**
 * @param {number | null} fps
 * @returns {number | null}
 */
function estimateRefreshHz(fps) {
    if (typeof fps !== 'number' || !Number.isFinite(fps) || fps <= 0) return null;
    for (const tier of REFRESH_TIERS) {
        if (Math.abs(fps - tier) <= tier * 0.08) return tier;
    }
    return Math.round(fps);
}

/**
 * Probes WebGL GPU renderer/vendor and detects software rasterizers without leaking contexts.
 * @param {any} [doc]
 * @returns {{ supported: boolean, renderer: string, vendor: string, isSoftwareRenderer: boolean }}
 */
export function probeGpuInfo(doc = (typeof document !== 'undefined' ? document : null)) {
    if (!doc || typeof doc.createElement !== 'function') {
        return { supported: false, renderer: 'unknown', vendor: 'unknown', isSoftwareRenderer: false };
    }
    /** @type {any} */
    let gl = null;
    try {
        const canvas = doc.createElement('canvas');
        if (!canvas || typeof canvas.getContext !== 'function') {
            return { supported: false, renderer: 'unavailable', vendor: 'unavailable', isSoftwareRenderer: false };
        }
        try { gl = canvas.getContext('webgl2'); } catch {}
        if (!gl) {
            try { gl = canvas.getContext('webgl'); } catch {}
        }
        if (!gl || typeof gl.getParameter !== 'function') {
            return { supported: false, renderer: 'unavailable', vendor: 'unavailable', isSoftwareRenderer: false };
        }
        let rawRenderer = '';
        let rawVendor = '';
        try {
            const dbg = typeof gl.getExtension === 'function' ? gl.getExtension('WEBGL_debug_renderer_info') : null;
            if (dbg) {
                rawRenderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
                rawVendor = String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) || '');
            }
        } catch {}
        if (!rawRenderer) {
            try { rawRenderer = String(gl.getParameter(gl.RENDERER ?? 0x1F01) || ''); } catch {}
        }
        if (!rawVendor) {
            try { rawVendor = String(gl.getParameter(gl.VENDOR ?? 0x1F00) || ''); } catch {}
        }
        const renderer = sanitizeTextLabel(rawRenderer, 120, 'unknown');
        const vendor = sanitizeTextLabel(rawVendor, 80, 'unknown');
        return {
            supported: true,
            renderer,
            vendor,
            isSoftwareRenderer: SOFTWARE_GPU_RE.test(renderer),
        };
    } catch {
        return { supported: false, renderer: 'unavailable', vendor: 'unavailable', isSoftwareRenderer: false };
    } finally {
        try { gl?.getExtension?.('WEBGL_lose_context')?.loseContext?.(); } catch {}
    }
}

/**
 * Inspects computed CSS GPU effects (backdrop-filter blur, mask-image, fixed bg, text-shadow, root flags) read-only.
 * @param {any} [doc]
 * @param {any} [win]
 */
export function probeCssGpuEffects(
    doc = (typeof document !== 'undefined' ? document : null),
    win = (typeof window !== 'undefined' ? window : null),
) {
    const getCs = typeof win?.getComputedStyle === 'function'
        ? win.getComputedStyle.bind(win)
        : (typeof getComputedStyle === 'function' ? getComputedStyle : null);

    /** @type {string[]} */
    const activeBlurTargets = [];
    /** @type {string[]} */
    const fixedBgTargets = [];
    let chatMaskImage = false;
    let mesTextShadow = false;

    const queryOne = (/** @type {string} */ sel) => {
        try {
            if (sel.startsWith('#') && !sel.includes(' ') && typeof doc?.getElementById === 'function') {
                const byId = doc.getElementById(sel.slice(1));
                if (byId) return byId;
            }
            return typeof doc?.querySelector === 'function' ? doc.querySelector(sel) : null;
        } catch {
            return null;
        }
    };

    const bg1El = queryOne('#bg1');
    const sheldEl = queryOne('#sheld');
    const chatEl = queryOne('#chat');
    const formSheldEl = queryOne('#form_sheld');
    const drawerEl = queryOne('.drawer-content.openDrawer') || queryOne('.drawer-content');
    const firstMesEl = queryOne('#chat .mes');

    /** @type {Array<[string, any, string | null]>} */
    const probes = [
        ['#bg1', bg1El, null],
        ['#sheld', sheldEl, null],
        ['#sheld::before', sheldEl, '::before'],
        ['#chat', chatEl, null],
        ['#form_sheld', formSheldEl, null],
        ['.drawer-content', drawerEl, null],
        ['#chat .mes', firstMesEl, null],
    ];

    if (getCs) {
        for (const [label, el, pseudo] of probes) {
            if (!el) continue;
            /** @type {any} */
            let cs = null;
            try {
                cs = pseudo ? getCs(el, pseudo) : getCs(el);
            } catch {
                cs = null;
            }
            if (!cs) continue;
            if (hasActiveBackdropBlur(cs)) activeBlurTargets.push(label);
            if (hasFixedBackground(cs)) fixedBgTargets.push(label);
            if (label === '#chat') {
                const maskVal = String(cs.maskImage || cs.webkitMaskImage || '').trim().toLowerCase();
                chatMaskImage = Boolean(maskVal && maskVal !== 'none');
            }
            if (label === '#chat .mes') {
                const ts = String(cs.textShadow || '').trim().toLowerCase();
                mesTextShadow = Boolean(ts && ts !== 'none');
            }
        }
    }

    const docEl = doc?.documentElement || null;
    const body = doc?.body || null;

    let shadowWidth = '';
    try {
        shadowWidth = String(docEl?.style?.getPropertyValue?.('--shadowWidth') || '').trim();
        if (!shadowWidth && docEl && getCs) {
            shadowWidth = String(getCs(docEl)?.getPropertyValue?.('--shadowWidth') || '').trim();
        }
    } catch {}

    let formSheldHeight = 0;
    try {
        if (formSheldEl) {
            const rectH = Number(formSheldEl.getBoundingClientRect?.()?.height);
            if (Number.isFinite(rectH) && rectH > 0) {
                formSheldHeight = Math.round(rectH);
            } else if (Number.isFinite(Number(formSheldEl.offsetHeight)) && Number(formSheldEl.offsetHeight) > 0) {
                formSheldHeight = Math.round(Number(formSheldEl.offsetHeight));
            } else if (getCs) {
                const parsedH = Number.parseFloat(String(getCs(formSheldEl)?.height || ''));
                if (Number.isFinite(parsedH) && parsedH > 0) formSheldHeight = Math.round(parsedH);
            }
        }
    } catch {}

    return {
        activeBlurTargets,
        chatMaskImage,
        fixedBgTargets,
        mesTextShadow,
        rootFlags: {
            smoothGpu: hasCls(docEl, 'st-smooth-gpu'),
            noShadowClass: hasCls(docEl, 'st-no-shadow'),
            rootScrollClip: hasCls(docEl, 'st-root-scroll-clip'),
            v9Compat: hasCls(docEl, 'st-v9-compat'),
            cvAuto: hasCls(docEl, 'st-cv-auto'),
            ultraLite: hasCls(docEl, 'st-ultra-lite'),
            bodyNoShadows: hasCls(body, 'noShadows'),
            shadowWidth,
            formSheldHeight,
        },
    };
}

/**
 * Estimates decoded RGBA bitmap memory in MB across connected `<img>` elements.
 * @param {any} [rootEl]
 * @returns {number}
 */
export function computeDecodedImgMB(rootEl = (typeof document !== 'undefined' ? document : null)) {
    if (!rootEl) return 0;
    /** @type {ArrayLike<any>} */
    let imgs = [];
    try {
        imgs = (typeof rootEl.getElementsByTagName === 'function' ? rootEl.getElementsByTagName('img') : null)
            || (typeof rootEl.querySelectorAll === 'function' ? rootEl.querySelectorAll('img') : null)
            || [];
    } catch {
        return 0;
    }
    let totalBytes = 0;
    for (let i = 0; i < imgs.length; i++) {
        const img = imgs[i];
        if (!img || img.isConnected === false) continue;
        const w = Number(img.naturalWidth) || 0;
        const h = Number(img.naturalHeight) || 0;
        if (w > 0 && h > 0 && Number.isFinite(w) && Number.isFinite(h)) {
            totalBytes += w * h * 4;
        }
    }
    if (totalBytes <= 0) return 0;
    return round2(totalBytes / (1024 * 1024));
}

/**
 * Counts DOM nodes, rendered messages, iframes, SVGs, and inline base64 image sizes without storing content.
 * @param {any} [doc]
 * @param {any} [win]
 */
export function probeDomAndCardStats(
    doc = (typeof document !== 'undefined' ? document : null),
    win = (typeof window !== 'undefined' ? window : null),
) {
    const domCount = safeLen(() => doc?.getElementsByTagName?.('*'));
    const chatEl = (() => {
        try {
            return doc?.getElementById?.('chat') || doc?.querySelector?.('#chat') || null;
        } catch {
            return null;
        }
    })();
    const chatDomCount = chatEl
        ? safeLen(() => chatEl.getElementsByTagName?.('*') || chatEl.querySelectorAll?.('*'))
        : 0;

    let renderedMes = safeLen(() => doc?.querySelectorAll?.('#chat > .mes'));
    if (renderedMes === 0 && chatEl?.children) {
        try {
            let count = 0;
            for (let i = 0; i < chatEl.children.length; i++) {
                if (chatEl.children[i]?.classList?.contains?.('mes')) count++;
            }
            renderedMes = count;
        } catch {}
    }

    let chatTotal = renderedMes;
    try {
        const ctxLen = Number(win?.SillyTavern?.getContext?.()?.chat?.length);
        if (Number.isFinite(ctxLen) && ctxLen > 0) chatTotal = ctxLen;
    } catch {}

    const cvVirtMes = safeLen(() => doc?.querySelectorAll?.('.st-mes-cv-virt'));
    let dehydratedMesCount = safeLen(() => doc?.querySelectorAll?.('#chat .mes[data-st-dehydrated="1"]'));
    if (dehydratedMesCount === 0 && chatEl) {
        dehydratedMesCount = safeLen(() => chatEl.querySelectorAll?.('[data-st-dehydrated="1"]'));
        if (dehydratedMesCount === 0 && chatEl.children) {
            try {
                let count = 0;
                for (let i = 0; i < chatEl.children.length; i++) {
                    const c = chatEl.children[i];
                    if (c?.dataset?.stDehydrated === '1' || c?.getAttribute?.('data-st-dehydrated') === '1') count++;
                }
                dehydratedMesCount = count;
            } catch {}
        }
    }
    const decodedImgMB = computeDecodedImgMB(doc);
    const iframeTotal = safeLen(() => doc?.getElementsByTagName?.('iframe') || doc?.querySelectorAll?.('iframe'));
    const iframeDeferred = safeLen(() => doc?.querySelectorAll?.('iframe[data-st-lazy-deferred="1"]'));
    const iframeActive = Math.max(0, iframeTotal - iframeDeferred);
    const svgCount = safeLen(() => doc?.getElementsByTagName?.('svg') || doc?.querySelectorAll?.('svg'));
    const feTurbulenceCount = safeLen(() => doc?.getElementsByTagName?.('feTurbulence') || doc?.querySelectorAll?.('feTurbulence'));

    let base64ImgCount = 0;
    let base64ImgBytes = 0;
    try {
        const imgs = doc?.getElementsByTagName?.('img') || doc?.querySelectorAll?.('img') || [];
        for (let i = 0; i < imgs.length; i++) {
            const img = imgs[i];
            if (!img) continue;
            const src = typeof img.getAttribute === 'function'
                ? String(img.getAttribute('src') || img.src || '')
                : String(img.src || '');
            if (src.startsWith('data:image/')) {
                base64ImgCount++;
                base64ImgBytes += src.length * 0.75;
            }
        }
    } catch {}

    let rawCardName = '';
    try {
        rawCardName = win?.SillyTavern?.getContext?.()?.name2 || '';
    } catch {}
    const cardLabel = sanitizeTextLabel(rawCardName, 80, '(chưa mở thẻ)');

    return {
        domCount,
        chatDomCount,
        renderedMes,
        chatTotal,
        cvVirtMes,
        iframeTotal,
        iframeDeferred,
        iframeActive,
        svgCount,
        feTurbulenceCount,
        base64ImgCount,
        base64ImgKB: round1(base64ImgBytes / 1024),
        decodedImgMB,
        dehydratedMesCount,
        cardLabel,
    };
}

/**
 * Scans third-party extension assets from DOM tags and Resource Timing entries (folder names & timings only).
 * @param {any} [doc]
 * @param {any} [win]
 */
export function probeLoadedExtensions(
    doc = (typeof document !== 'undefined' ? document : null),
    win = (typeof window !== 'undefined' ? window : null),
) {
    /** @type {Map<string, { name: string, files: Set<string>, maxLoadMs: number, hasCss: boolean, hasJs: boolean }>} */
    const byFolder = new Map();
    let hasMoonlitTheme = false;

    /**
     * @param {string} rawUrl
     * @param {number} [durationMs]
     * @param {'js' | 'css' | ''} [hintType]
     */
    const ingestUrl = (rawUrl, durationMs = 0, hintType = '') => {
        if (!rawUrl || typeof rawUrl !== 'string') return;
        const cleanUrl = rawUrl.split(/[?#]/)[0];
        if (/moonlit/i.test(cleanUrl)) hasMoonlitTheme = true;
        const m = cleanUrl.match(THIRD_PARTY_EXT_RE);
        if (!m) return;
        const folder = sanitizeTextLabel(decodeSafe(m[1]), 64, '');
        if (!folder) return;
        const fileRel = sanitizeTextLabel(decodeSafe(m[2] || 'index'), 96, 'index');
        let rec = byFolder.get(folder);
        if (!rec) {
            rec = { name: folder, files: new Set(), maxLoadMs: 0, hasCss: false, hasJs: false };
            byFolder.set(folder, rec);
        }
        rec.files.add(fileRel);
        const dur = Number(durationMs);
        if (Number.isFinite(dur) && dur > rec.maxLoadMs) {
            rec.maxLoadMs = Math.round(dur);
        }
        if (hintType === 'css' || /\.css$/i.test(fileRel)) rec.hasCss = true;
        if (hintType === 'js' || /\.(?:m?js|cjs)$/i.test(fileRel)) rec.hasJs = true;
    };

    try {
        const scripts = doc?.querySelectorAll?.('script[src]') || [];
        for (let i = 0; i < scripts.length; i++) {
            const el = scripts[i];
            const src = typeof el?.getAttribute === 'function' ? (el.getAttribute('src') || el.src || '') : (el?.src || '');
            ingestUrl(String(src), 0, 'js');
        }
    } catch {}

    try {
        const links = doc?.querySelectorAll?.('link[href]') || [];
        for (let i = 0; i < links.length; i++) {
            const el = links[i];
            const href = typeof el?.getAttribute === 'function' ? (el.getAttribute('href') || el.href || '') : (el?.href || '');
            const rel = typeof el?.getAttribute === 'function' ? String(el.getAttribute('rel') || el.rel || '') : String(el?.rel || '');
            ingestUrl(String(href), 0, /stylesheet/i.test(rel) ? 'css' : '');
        }
    } catch {}

    try {
        const resources = win?.performance?.getEntriesByType?.('resource') || [];
        for (let i = 0; i < resources.length; i++) {
            const entry = resources[i];
            if (!entry?.name) continue;
            ingestUrl(String(entry.name), Number(entry.duration) || 0, '');
        }
    } catch {}

    const list = [...byFolder.values()]
        .map((r) => ({
            name: r.name,
            fileCount: r.files.size,
            maxLoadMs: r.maxLoadMs,
            hasCss: r.hasCss,
            hasJs: r.hasJs,
        }))
        .toSorted((a, b) => (b.maxLoadMs - a.maxLoadMs) || (b.fileCount - a.fileCount) || a.name.localeCompare(b.name));

    let hasPipelineProfiler = list.some((e) => /ST-Pipeline-Profiler/i.test(e.name));
    if (!hasPipelineProfiler) {
        try {
            hasPipelineProfiler = Boolean(win?.__ST_PIPELINE_PROFILER__ || doc?.getElementById?.('st_profiler_drawer'));
        } catch {}
    }

    return {
        extensions: list.slice(0, 30),
        totalCount: list.length,
        hasPipelineProfiler,
        hasMoonlitTheme,
    };
}

/**
 * Probes browser runtime metadata, heap, disk-vs-loaded version, local ST server RTT, and storage estimate.
 * @param {any} [win]
 * @param {any} [doc]
 * @param {Record<string, any> | null} [prefs]
 * @param {any} [fetchFn]
 */
export async function probeRuntimeFeatures(
    win = (typeof window !== 'undefined' ? window : null),
    doc = (typeof document !== 'undefined' ? document : null),
    prefs = null,
    fetchFn = null,
) {
    const uaInfo = parseUserAgent(win?.navigator?.userAgent || (typeof navigator !== 'undefined' ? navigator.userAgent : ''));
    const cpuCores = Number.isFinite(Number(win?.navigator?.hardwareConcurrency))
        ? Number(win.navigator.hardwareConcurrency)
        : null;
    const deviceMemoryGB = Number.isFinite(Number(win?.navigator?.deviceMemory))
        ? Number(win.navigator.deviceMemory)
        : null;

    const mem = win?.performance?.memory || null;
    const heapUsedMB = typeof mem?.usedJSHeapSize === 'number' && Number.isFinite(mem.usedJSHeapSize)
        ? round1(mem.usedJSHeapSize / 1048576)
        : null;
    const heapLimitMB = typeof mem?.jsHeapSizeLimit === 'number' && Number.isFinite(mem.jsHeapSizeLimit) && mem.jsHeapSizeLimit > 0
        ? round1(mem.jsHeapSizeLimit / 1048576)
        : null;
    const heapPct = (heapUsedMB !== null && heapLimitMB !== null && heapLimitMB > 0)
        ? round1((heapUsedMB / heapLimitMB) * 100)
        : null;

    const loadedVersion = sanitizeTextLabel(
        win?.__ST_SB_LOADED_VERSION__ || globalThis.__ST_SB_LOADED_VERSION__ || '',
        32,
        '',
    );

    const effectiveFetch = typeof fetchFn === 'function'
        ? fetchFn
        : (typeof win?.fetch === 'function' ? win.fetch.bind(win) : (typeof fetch === 'function' ? fetch : null));

    const manifestTask = (async () => {
        const res = await fetchWithTimeout(
            effectiveFetch,
            '/scripts/extensions/third-party/ST-SpeedBoost/manifest.json',
            { cache: 'no-store' },
            1500,
            win,
        );
        if (!res?.ok || typeof res.json !== 'function') return '';
        try {
            const json = await res.json();
            return sanitizeTextLabel(json?.version || '', 32, '');
        } catch {
            return '';
        }
    })();

    const serverPingTask = (async () => {
        if (!effectiveFetch) {
            return { serverPluginOnline: false, serverOnline: false, serverRttMs: null };
        }
        const t0 = getNow(win);
        const healthRes = await fetchWithTimeout(
            effectiveFetch,
            '/api/plugins/st-lagfix-server/health',
            { cache: 'no-store' },
            2000,
            win,
        );
        if (healthRes?.ok) {
            return {
                serverPluginOnline: true,
                serverOnline: true,
                serverRttMs: Math.max(0, Math.round(getNow(win) - t0)),
            };
        }
        const t1 = getNow(win);
        const verRes = await fetchWithTimeout(
            effectiveFetch,
            '/version',
            { cache: 'no-store' },
            2000,
            win,
        );
        if (verRes?.ok) {
            return {
                serverPluginOnline: false,
                serverOnline: true,
                serverRttMs: Math.max(0, Math.round(getNow(win) - t1)),
            };
        }
        return { serverPluginOnline: false, serverOnline: false, serverRttMs: null };
    })();

    const storageTask = (async () => {
        try {
            const est = await win?.navigator?.storage?.estimate?.();
            const usage = Number(est?.usage);
            const quota = Number(est?.quota);
            return {
                storageUsageMB: Number.isFinite(usage) && usage >= 0 ? round1(usage / 1048576) : null,
                storageQuotaMB: Number.isFinite(quota) && quota > 0 ? round1(quota / 1048576) : null,
            };
        } catch {
            return { storageUsageMB: null, storageQuotaMB: null };
        }
    })();

    const [diskVersion, serverPing, storage] = await Promise.all([manifestTask, serverPingTask, storageTask]);
    const versionStale = Boolean(loadedVersion && diskVersion && loadedVersion !== diskVersion);

    let wasmStats = null;
    try { wasmStats = win?.__ST_V12_WASM_BRIDGE__?.getStats?.() || null; } catch {}

    let tokenWorkerStats = null;
    try {
        tokenWorkerStats = typeof win?.__ST_V12_TOKEN_WORKER_STATS__ === 'function'
            ? win.__ST_V12_TOKEN_WORKER_STATS__()
            : null;
    } catch {}

    let observerCoalescerStats = null;
    try { observerCoalescerStats = win?.__ST_OBSERVER_COALESCER_V14__?.getStats?.() || null; } catch {}

    let serviceWorkerControlled = false;
    try { serviceWorkerControlled = Boolean(win?.navigator?.serviceWorker?.controller); } catch {}

    const sqliteWalMB = round2((Number(win?.__ST_SQLITE_STATS__?.walBytes) || 0) / 1048576);

    let tabForensicsCount = 0;
    try {
        const tfLen = Number(win?.__ST_TAB_FORENSICS__?.getReport?.()?.entries?.length) || 0;
        if (tfLen > 0) {
            tabForensicsCount = tfLen;
        } else if (win?.__ST_TAB_RESET_FORENSICS__?.getReport?.()?.wasReset) {
            tabForensicsCount = 1;
        }
    } catch {}

    const docHidden = Boolean(doc?.hidden);
    const iosThinTier = resolveIosThinTier(win);
    const iosThinActive = iosThinTier !== 'off';

    return {
        ...uaInfo,
        cpuCores,
        deviceMemoryGB,
        heapUsedMB,
        heapLimitMB,
        heapPct,
        loadedVersion,
        diskVersion,
        versionStale,
        wasmStats,
        tokenWorkerStats,
        observerCoalescerStats,
        serviceWorkerControlled,
        sqliteWalMB,
        tabForensicsCount,
        serverPluginOnline: serverPing.serverPluginOnline,
        serverOnline: serverPing.serverOnline,
        serverRttMs: serverPing.serverRttMs,
        storageUsageMB: storage.storageUsageMB,
        storageQuotaMB: storage.storageQuotaMB,
        docHidden,
        iosThinActive,
        iosThinTier,
        prefsSummary: prefs && typeof prefs === 'object' ? {
            v9CompatMode: Boolean(prefs.v9CompatMode),
            smoothGpuBoost: prefs.smoothGpuBoost !== false,
            contentVisibility: prefs.contentVisibility !== false,
            lazyIframes: Boolean(prefs.lazyIframes),
            ultraLiteMode: Boolean(prefs.ultraLiteMode),
            gpuLiteMode: Boolean(prefs.gpuLiteMode),
            iosThinClient: String(prefs.iosThinClient ?? 'auto'),
        } : null,
    };
}

/**
 * Measures live Idle FPS, Scroll FPS on `#chat`, layout read cost, and LoAF/LongTask script attribution.
 * Always disconnects PerformanceObserver and restores `#chat.scrollTop` and `scrollBehavior`.
 * @param {{
 *   win?: any,
 *   doc?: any,
 *   idleDurationMs?: number,
 *   scrollDurationMs?: number,
 *   onProgress?: ((step: string) => void) | null,
 * }} [options]
 */
export async function measureLivePerformance({
    win = (typeof window !== 'undefined' ? window : null),
    doc = (typeof document !== 'undefined' ? document : null),
    idleDurationMs = 700,
    scrollDurationMs = 1800,
    onProgress = null,
} = {}) {
    const raf = typeof win?.requestAnimationFrame === 'function'
        ? win.requestAnimationFrame.bind(win)
        : (typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null);
    const caf = typeof win?.cancelAnimationFrame === 'function'
        ? win.cancelAnimationFrame.bind(win)
        : (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : null);
    const setT = typeof win?.setTimeout === 'function' ? win.setTimeout.bind(win) : setTimeout;
    const clearT = typeof win?.clearTimeout === 'function' ? win.clearTimeout.bind(win) : clearTimeout;

    /** @type {Array<{ durationMs: number, blockingMs: number, renderMs: number, scriptMs: number, invoker: string, source: string }>} */
    const rawLoaf = [];
    /** @type {any} */
    let perfObs = null;
    /** @type {'loaf' | 'longtask' | 'none'} */
    let observerMode = 'none';

    const yieldBeforeObserve = () => new Promise((resolve) => {
        let settled = false;
        /** @type {any} */
        let timer = null;
        /** @type {number | null} */
        let rafId = null;
        const done = () => {
            if (settled) return;
            settled = true;
            if (timer !== null) { clearT(timer); timer = null; }
            if (rafId !== null && caf) { try { caf(rafId); } catch {} rafId = null; }
            resolve(undefined);
        };
        if (raf) {
            timer = setT(done, 100);
            timer?.unref?.();
            try {
                rafId = raf(() => done());
            } catch {
                if (timer !== null) { clearT(timer); timer = null; }
                timer = setT(done, 0);
                timer?.unref?.();
            }
        } else {
            timer = setT(done, 0);
            timer?.unref?.();
        }
    });

    // Yield one frame so synchronous click-handler work finishes before LoAF attribution starts.
    await yieldBeforeObserve();

    const PO = win?.PerformanceObserver || globalThis.PerformanceObserver;
    if (typeof PO === 'function') {
        const supportsLoaf = Array.isArray(PO.supportedEntryTypes) && PO.supportedEntryTypes.includes('long-animation-frame');
        if (supportsLoaf) {
            try {
                perfObs = new PO((/** @type {any} */ list) => {
                    const entries = list?.getEntries?.() || [];
                    for (const e of entries) {
                        const durationMs = round1(Number(e?.duration) || 0);
                        if (durationMs < 50) continue;
                        const allScripts = Array.isArray(e?.scripts) ? e.scripts.filter(Boolean) : [];
                        /** @type {any} */
                        let rawTopScript = null;
                        for (const sc of allScripts) {
                            if (!rawTopScript || (Number(sc.duration) || 0) > (Number(rawTopScript.duration) || 0)) {
                                rawTopScript = sc;
                            }
                        }
                        const nonSelfScripts = allScripts.filter((/** @type {any} */ sc) => !SELF_DIAG_INVOKER_RE.test(String(sc.invoker || '')));
                        if (allScripts.length > 0) {
                            if (nonSelfScripts.length === 0) continue;
                            const topIsSelf = Boolean(rawTopScript && SELF_DIAG_INVOKER_RE.test(String(rawTopScript.invoker || '')));
                            const hasSignificantNonSelf = nonSelfScripts.some((/** @type {any} */ sc) => (Number(sc.duration) || 0) >= 50);
                            if (topIsSelf && !hasSignificantNonSelf) continue;
                        }
                        let blockingMs = round1(Number(e?.blockingDuration) || 0);
                        let renderMs = 0;
                        if (Number.isFinite(Number(e?.renderStart)) && Number.isFinite(Number(e?.startTime))) {
                            const endTs = Number(e.startTime) + Number(e.duration || 0);
                            renderMs = round1(Math.max(0, endTs - Number(e.renderStart)));
                        }
                        /** @type {any} */
                        let topScript = null;
                        let scriptSum = 0;
                        for (const sc of nonSelfScripts) {
                            const scDur = Number(sc.duration) || 0;
                            scriptSum += scDur;
                            if (!topScript || scDur > (Number(topScript.duration) || 0)) {
                                topScript = sc;
                            }
                        }
                        rawLoaf.push({
                            durationMs,
                            blockingMs,
                            renderMs,
                            scriptMs: round1(scriptSum),
                            invoker: sanitizeTextLabel(topScript?.invoker || '', 80, ''),
                            source: sanitizeScriptSource(topScript?.sourceURL || ''),
                        });
                    }
                });
                perfObs.observe({ type: 'long-animation-frame', buffered: false });
                observerMode = 'loaf';
            } catch {
                perfObs = null;
            }
        }
        if (!perfObs) {
            try {
                perfObs = new PO((/** @type {any} */ list) => {
                    const entries = list?.getEntries?.() || [];
                    for (const e of entries) {
                        const durationMs = round1(Number(e?.duration) || 0);
                        if (durationMs < 50) continue;
                        rawLoaf.push({
                            durationMs,
                            blockingMs: durationMs,
                            renderMs: 0,
                            scriptMs: durationMs,
                            invoker: '',
                            source: '(longtask)',
                        });
                    }
                });
                perfObs.observe({ entryTypes: ['longtask'] });
                observerMode = 'longtask';
            } catch {
                perfObs = null;
                observerMode = 'none';
            }
        }
    }

    /**
     * @param {number} durationMs
     * @param {((elapsed: number, frameIdx: number) => void) | null} [onFrame]
     * @returns {Promise<{ fps: number | null, avgMs: number | null, p95Ms: number | null, maxMs: number | null, frameCount: number }>}
     */
    const runRafLoop = (durationMs, onFrame = null) => new Promise((resolve) => {
        if (!raf || durationMs <= 0) {
            resolve({ fps: null, avgMs: null, p95Ms: null, maxMs: null, frameCount: 0 });
            return;
        }
        let settled = false;
        /** @type {number | null} */
        let rafId = null;
        /** @type {any} */
        let hardTimer = null;
        const t0 = getNow(win);
        let prevTs = t0;
        let frames = 0;
        /** @type {number[]} */
        const deltas = [];

        const finish = () => {
            if (settled) return;
            settled = true;
            if (hardTimer !== null) { clearT(hardTimer); hardTimer = null; }
            if (rafId !== null && caf) { try { caf(rafId); } catch {} rafId = null; }
            if (deltas.length === 0) {
                resolve({ fps: null, avgMs: null, p95Ms: null, maxMs: null, frameCount: frames });
                return;
            }
            let sum = 0;
            for (let i = 0; i < deltas.length; i++) sum += deltas[i];
            const sorted = deltas.toSorted((a, b) => a - b);
            const avgMs = round1(sum / deltas.length);
            const p95Raw = percentile(sorted, 0.95);
            const p95Ms = p95Raw !== null ? round1(p95Raw) : null;
            const maxMs = round1(sorted[sorted.length - 1]);
            const fps = avgMs > 0 ? round1(Math.min(240, 1000 / avgMs)) : null;
            resolve({ fps, avgMs, p95Ms, maxMs, frameCount: frames });
        };

        hardTimer = setT(finish, Math.max(durationMs + 2500, 3000));
        hardTimer?.unref?.();

        const step = () => {
            if (settled) return;
            const now = getNow(win);
            if (frames > 0) deltas.push(Math.max(0, now - prevTs));
            prevTs = now;
            frames++;
            const elapsed = Math.max(0, now - t0);
            if (onFrame) {
                try { onFrame(elapsed, frames); } catch {}
            }
            if (elapsed >= durationMs) {
                finish();
                return;
            }
            rafId = raf(step);
        };
        rafId = raf(step);
    });

    try {
        onProgress?.('2/4 Đang đo FPS đứng yên (Idle)...');
        const idleCore = await runRafLoop(idleDurationMs, null);
        const idle = {
            ...idleCore,
            estimatedHz: estimateRefreshHz(idleCore.fps),
        };

        onProgress?.('3/4 Đang kiểm tra độ mượt cuộn #chat...');
        const chatEl = (() => {
            try { return doc?.getElementById?.('chat') || doc?.querySelector?.('#chat') || null; } catch { return null; }
        })();

        const scrollHeight = Number(chatEl?.scrollHeight) || 0;
        const clientHeight = Number(chatEl?.clientHeight) || 0;
        /** @type {{ fps: number | null, avgMs: number | null, p95Ms: number | null, maxMs: number | null, frameCount: number, skippedReason: string | null }} */
        let scroll;

        if (!chatEl || scrollHeight <= clientHeight + 40) {
            scroll = {
                fps: null,
                avgMs: null,
                p95Ms: null,
                maxMs: null,
                frameCount: 0,
                skippedReason: 'chat_not_scrollable',
            };
        } else {
            const origScrollTop = Number(chatEl.scrollTop) || 0;
            const origScrollBehavior = chatEl.style ? String(chatEl.style.scrollBehavior || '') : '';
            const maxScroll = Math.max(0, scrollHeight - clientHeight);
            const span = Math.min(maxScroll, Math.max(240, Math.round(clientHeight * 1.5)));
            const sweepUp = origScrollTop >= span;
            try {
                if (chatEl.style) chatEl.style.scrollBehavior = 'auto';
                const scrollCore = await runRafLoop(scrollDurationMs, (elapsed) => {
                    const ratio = Math.min(1, elapsed / Math.max(1, scrollDurationMs));
                    const wave = (1 - Math.cos(ratio * Math.PI * 2)) * 0.5;
                    const nextTop = sweepUp
                        ? origScrollTop - (wave * span)
                        : origScrollTop + (wave * span);
                    chatEl.scrollTop = Math.max(0, Math.min(maxScroll, Math.round(nextTop)));
                });
                scroll = { ...scrollCore, skippedReason: null };
            } finally {
                try { chatEl.scrollTop = origScrollTop; } catch {}
                try {
                    if (chatEl.style) chatEl.style.scrollBehavior = origScrollBehavior;
                } catch {}
            }
        }

        const formSheldEl = (() => {
            try { return doc?.getElementById?.('form_sheld') || doc?.querySelector?.('#form_sheld') || null; } catch { return null; }
        })();
        const lrStart = getNow(win);
        for (let i = 0; i < 3; i++) {
            try { chatEl?.getBoundingClientRect?.(); } catch {}
            try { formSheldEl?.getBoundingClientRect?.(); } catch {}
        }
        const layoutReadMs = round2(Math.max(0, getNow(win) - lrStart));

        const loafEntries = rawLoaf
            .toSorted((a, b) => (b.durationMs - a.durationMs) || (b.blockingMs - a.blockingMs))
            .slice(0, 10);

        return {
            idle,
            scroll,
            layoutReadMs,
            loafEntries,
            observerMode,
        };
    } finally {
        try { perfObs?.disconnect?.(); } catch {}
    }
}

/**
 * Pure deterministic evaluator that scores full browser diagnostics and produces prioritized findings.
 * @param {Record<string, any>} [raw]
 */
export function evaluateBrowserDoctorReport(raw = {}) {
    const gpu = raw?.gpu || { supported: false, renderer: 'unknown', vendor: 'unknown', isSoftwareRenderer: false };
    const css = raw?.css || { activeBlurTargets: [], chatMaskImage: false, fixedBgTargets: [], mesTextShadow: false, rootFlags: {} };
    const dom = {
        domCount: 0, chatDomCount: 0, renderedMes: 0, chatTotal: 0, cvVirtMes: 0,
        iframeTotal: 0, iframeDeferred: 0, iframeActive: 0, svgCount: 0, feTurbulenceCount: 0,
        base64ImgCount: 0, base64ImgKB: 0, decodedImgMB: 0, dehydratedMesCount: 0, cardLabel: '(chưa mở thẻ)',
        ...raw?.dom,
    };
    const exts = raw?.exts || { extensions: [], totalCount: 0, hasPipelineProfiler: false, hasMoonlitTheme: false };
    const iosThinTier = resolveIosThinTier(null, raw?.runtime || null);
    const runtime = {
        ...raw?.runtime,
        iosThinActive: raw?.runtime?.iosThinActive ?? (iosThinTier !== 'off'),
        iosThinTier,
    };
    const perf = raw?.perf || { idle: {}, scroll: {}, layoutReadMs: 0, loafEntries: [], observerMode: 'none' };
    const prefs = raw?.prefs || runtime?.prefsSummary || null;

    /** @type {Array<{ severity: 'crit' | 'warn' | 'info', code: string, title: string, detail: string, fix: string, _penalty: number }>} */
    const findings = [];
    const flaggedCodes = new Set();

    /**
     * @param {'crit' | 'warn' | 'info'} severity
     * @param {string} code
     * @param {number} penalty
     * @param {string} title
     * @param {string} detail
     * @param {string} fix
     */
    const addFinding = (severity, code, penalty, title, detail, fix) => {
        flaggedCodes.add(code);
        findings.push({
            severity,
            code,
            title: redactSecrets(title),
            detail: redactSecrets(detail),
            fix: redactSecrets(fix),
            _penalty: penalty,
        });
    };

    const versionStale = Boolean(
        runtime.versionStale
        || (runtime.loadedVersion && runtime.diskVersion && runtime.loadedVersion !== runtime.diskVersion),
    );
    if (versionStale) {
        addFinding(
            'crit',
            'STALE_TAB_VERSION',
            20,
            `Tab đang chạy bản cũ (${runtime.loadedVersion || '?'} ≠ ổ đĩa ${runtime.diskVersion || '?'})`,
            `Trình duyệt vẫn giữ bộ nhớ đệm của ST-SpeedBoost v${runtime.loadedVersion || '?'} trong khi bản mới v${runtime.diskVersion || '?'} đã có trên ổ đĩa.`,
            'Lưu chat rồi bấm Ctrl+F5 (tải lại cứng) hoặc đóng mở lại tab SillyTavern để nạp bản mới nhất.',
        );
    }

    if (gpu.isSoftwareRenderer) {
        addFinding(
            'crit',
            'SOFTWARE_GPU',
            30,
            'Trình duyệt đang dựng hình bằng CPU (Software GPU)',
            `WebGL đang dùng "${sanitizeTextLabel(gpu.renderer, 90, 'Software')}" thay vì card đồ họa thật, khiến cuộn trang và hiệu ứng CSS rất giật.`,
            'Vào Cài đặt trình duyệt (Chrome/Edge) → Hệ thống → bật "Sử dụng tăng tốc đồ họa khi khả dụng", rồi khởi động lại trình duyệt.',
        );
    }

    const scroll = perf.scroll || {};
    const hasScrollFps = typeof scroll.fps === 'number' && Number.isFinite(scroll.fps);
    const hasScrollP95 = typeof scroll.p95Ms === 'number' && Number.isFinite(scroll.p95Ms);
    if (hasScrollFps || hasScrollP95) {
        if ((hasScrollFps && scroll.fps < 30) || (hasScrollP95 && scroll.p95Ms >= 50)) {
            addFinding(
                'crit',
                'LOW_SCROLL_FPS',
                30,
                `Cuộn #chat bị giật nặng (${hasScrollFps ? `${scroll.fps} FPS` : 'FPS thấp'}, P95 ${hasScrollP95 ? `${scroll.p95Ms} ms` : 'n/a'})`,
                `Khung hình khi cuộn rơi dưới 30 FPS hoặc P95 ≥ 50 ms — cảm giác khựng rõ rệt khi lướt khung chat.`,
                'Kiểm tra thủ phạm script LoAF bên dưới, bật Smooth GPU + Dựng lười iframe, hoặc bật Chế Độ Siêu Đơn Giản nếu đang mở thẻ quá nặng.',
            );
        } else if ((hasScrollFps && scroll.fps < 48) || (hasScrollP95 && scroll.p95Ms >= 28)) {
            addFinding(
                'warn',
                'LOW_SCROLL_FPS',
                15,
                `Cuộn #chat chưa đạt 60 FPS (${hasScrollFps ? `${scroll.fps} FPS` : 'n/a'}, P95 ${hasScrollP95 ? `${scroll.p95Ms} ms` : 'n/a'})`,
                `Độ mượt khi cuộn tụt dưới ngưỡng 48 FPS (hoặc P95 ≥ 28 ms), dễ thấy hơi khựng nhẹ trên thẻ nhiều hiệu ứng.`,
                'Bật Smooth GPU, Dựng lười iframe hoặc Chế độ Lite giảm tải GPU nếu dùng máy/theme nhiều hiệu ứng.',
            );
        }
    }

    const loafList = Array.isArray(perf.loafEntries) ? perf.loafEntries : [];
    const worstLoaf = loafList.length > 0
        ? loafList.reduce((best, cur) => ((Number(cur?.durationMs) || 0) > (Number(best?.durationMs) || 0) ? cur : best), loafList[0])
        : null;
    const attributedLoafSources = new Set();
    if (worstLoaf && (Number(worstLoaf.durationMs) || 0) >= 50) {
        const attributed = loafList.find((e) => e?.source && e.source !== '(longtask)') || worstLoaf;
        const dur = round1(Number(worstLoaf.durationMs) || 0);
        const src = sanitizeScriptSource(attributed?.source || '') || sanitizeTextLabel(attributed?.source || '', 90, '(luồng chính)');
        const inv = sanitizeTextLabel(attributed?.invoker || '', 60, '');
        if (src) attributedLoafSources.add(src);
        const extMatch = src.match(/\/third-party\/([^/]+)\//i);
        const culpritLabel = extMatch ? `extension "${extMatch[1]}" (${src})` : src;
        const isCrit = dur >= 100;
        addFinding(
            isCrit ? 'crit' : 'warn',
            'LOAF_SCRIPT_CULPRIT',
            isCrit ? 20 : 10,
            `Script gây đứng khung hình ${dur} ms: ${culpritLabel}`,
            `Phát hiện Long Animation Frame ${dur} ms (chặn ${round1(Number(worstLoaf.blockingMs) || 0)} ms)${inv ? ` từ ${inv}` : ''} tại ${src}.`,
            extMatch
                ? `Thử tạm tắt hoặc cập nhật extension "${extMatch[1]}" nếu tình trạng giật lặp lại liên tục.`
                : 'Nếu xảy ra khi cuộn thẻ nặng, giảm Render Depth hoặc bật Dựng lười iframe để giảm tải luồng chính.',
        );
    }

    const renderedMes = Number(dom.renderedMes) || 0;
    const domCount = Number(dom.domCount) || 0;
    const domWarnThreshold = iosThinTier === 'ultra' ? 2000 : (iosThinTier === 'standard' ? 2500 : 8000);
    if (iosThinTier === 'off') {
        if (renderedMes <= 12 && domCount >= domWarnThreshold) {
            addFinding(
                'warn',
                'SHORT_CHAT_HEAVY_DOM',
                12,
                `Chat ngắn (${renderedMes} tin) nhưng DOM rất nặng (${domCount.toLocaleString('vi-VN')} nút)`,
                `Chế độ content-visibility: auto chỉ tự kích hoạt khi chat > 12 tin; hiện tại khung chat chỉ có ${renderedMes} tin nhưng thẻ/extension đã sinh tới ${domCount.toLocaleString('vi-VN')} phần tử DOM.`,
                'Bật "Dựng lười <iframe> ngoài màn hình", giảm Render Depth của Tavern Helper xuống 1–2, hoặc bật Chế độ Lite GPU khi chơi thẻ có UI HTML lớn.',
            );
        }
    } else if (domCount >= domWarnThreshold) {
        const tierName = iosThinTier === 'ultra' ? 'Ultra' : 'Standard';
        addFinding(
            'warn',
            renderedMes <= 12 ? 'SHORT_CHAT_HEAVY_DOM' : 'HEAVY_DOM_MOBILE',
            12,
            `DOM quá nặng cho chế độ Di động ${tierName} (${domCount.toLocaleString('vi-VN')} nút ≥ ${domWarnThreshold.toLocaleString('vi-VN')})`,
            `Đang chạy Thin Client mức ${tierName} với ${renderedMes} tin hiển thị và ${domCount.toLocaleString('vi-VN')} phần tử DOM (ngưỡng cảnh báo ${domWarnThreshold.toLocaleString('vi-VN')}).`,
            'Giữ bật Rút ruột DOM tin cũ ngoài màn hình, bật Bộ lọc Extension cục bộ hoặc chuyển sang mức Ultra trên máy RAM thấp.',
        );
    }

    const iframeActive = Number(dom.iframeActive) || 0;
    const iframeWarnThreshold = iosThinTier === 'ultra' ? 2 : (iosThinTier === 'standard' ? 3 : 8);
    if (iframeActive >= iframeWarnThreshold) {
        addFinding(
            iframeActive >= iframeWarnThreshold * 2 ? 'crit' : 'warn',
            'EXCESSIVE_IFRAMES',
            15,
            `Đang chạy cùng lúc ${iframeActive} khung <iframe> hoạt động`,
            `Tổng ${Number(dom.iframeTotal) || iframeActive} iframe (đã trì hoãn ${Number(dom.iframeDeferred) || 0}, đang chạy ${iframeActive}, ngưỡng ${iframeWarnThreshold}) — mỗi iframe là một cây dựng hình riêng tốn mạnh CPU/GPU khi cuộn.`,
            'Bật "Dựng lười <iframe> ngoài màn hình" trong ST-SpeedBoost và giảm Render Depth trong Tavern Helper xuống 1–2 tin.',
        );
    }

    const blurTargets = Array.isArray(css.activeBlurTargets) ? css.activeBlurTargets : [];
    const fixedTargets = Array.isArray(css.fixedBgTargets) ? css.fixedBgTargets : [];
    if (blurTargets.length > 0 || Boolean(css.chatMaskImage) || fixedTargets.length > 0) {
        const parts = [];
        if (blurTargets.length > 0) parts.push(`backdrop-filter blur tại ${blurTargets.join(', ')}`);
        if (css.chatMaskImage) parts.push('mask-image trên #chat');
        if (fixedTargets.length > 0) parts.push(`background-attachment: fixed tại ${fixedTargets.join(', ')}`);
        addFinding(
            'warn',
            'CSS_GPU_BLUR_OR_MASK',
            10,
            'Phát hiện hiệu ứng CSS nặng GPU trên khung chính',
            `Đang hoạt động: ${parts.join('; ')}${exts.hasMoonlitTheme ? ' (có dấu hiệu theme Moonlit)' : ''}. Các hiệu ứng này buộc GPU vẽ lại toàn khung hình mỗi lần cuộn.`,
            'Bật "Mượt GPU" (Smooth GPU) hoặc "Chế độ Lite giảm tải GPU" trong ST-SpeedBoost, và tắt Blur Strength / Mask trong cài đặt theme.',
        );
    }

    const v9CompatOn = Boolean(prefs?.v9CompatMode || css?.rootFlags?.v9Compat);
    const smoothOff = prefs?.smoothGpuBoost === false;
    const cvOff = prefs?.contentVisibility === false;
    if (v9CompatOn || smoothOff || cvOff) {
        const offItems = [];
        if (v9CompatOn) offItems.push('Chế độ Tương thích v9 đang BẬT');
        if (smoothOff) offItems.push('Mượt GPU (Smooth GPU) đang TẮT');
        if (cvOff) offItems.push('content-visibility: auto đang TẮT');
        addFinding(
            'warn',
            'V9_COMPAT_OR_BOOST_OFF',
            10,
            'Một số công tắc tăng tốc lõi đang bị tắt hoặc ở chế độ tương thích',
            `Trạng thái hiện tại: ${offItems.join(' • ')}. Điều này làm giảm hiệu quả tối ưu cuộn và dựng hình của ST-SpeedBoost.`,
            'Bấm "⚡ Bật lại cấu hình mượt mặc định" (bật Smooth GPU + content-visibility: auto) và tắt Chế độ Tương thích v9 trừ khi bạn đang thử nghiệm lỗi reset tab.',
        );
    }

    if (exts.hasPipelineProfiler) {
        addFinding(
            'warn',
            'PIPELINE_PROFILER_ACTIVE',
            10,
            'Extension ST-Pipeline-Profiler đang bật',
            'ST-Pipeline-Profiler chèn móc đo đạc vào nhiều hàm lõi, gây tốn thêm ~100ms+ CPU mỗi lần chuyển thẻ hoặc tải chat.',
            'Tắt tạm ST-Pipeline-Profiler trong Extensions khi chơi bình thường (có thể dùng HUD Native của ST-SpeedBoost để thay thế).',
        );
    }

    const heapUsedMB = typeof runtime.heapUsedMB === 'number' && Number.isFinite(runtime.heapUsedMB) ? runtime.heapUsedMB : null;
    if (heapUsedMB !== null && heapUsedMB >= 2600) {
        addFinding(
            'crit',
            'HIGH_HEAP',
            20,
            `RAM tab trình duyệt rất cao (${Math.round(heapUsedMB)} MB)`,
            `JS Heap đã đạt ${heapUsedMB} MB${runtime.heapLimitMB ? ` / ${Math.round(runtime.heapLimitMB)} MB (${runtime.heapPct}%)` : ''} — rất gần ngưỡng trình duyệt tự sập tab Out of Memory.`,
            'Lưu chat ngay rồi bấm F5 để giải phóng bộ nhớ, đồng thời giữ bật Rút ruột DOM tin cũ & Chặn console.log khổng lồ.',
        );
    } else if (heapUsedMB !== null && heapUsedMB >= 1800) {
        addFinding(
            'warn',
            'HIGH_HEAP',
            10,
            `RAM tab trình duyệt khá cao (${Math.round(heapUsedMB)} MB)`,
            `JS Heap đang ở mức ${heapUsedMB} MB${runtime.heapLimitMB ? ` / ${Math.round(runtime.heapLimitMB)} MB (${runtime.heapPct}%)` : ''}, bộ dọn rác GC có thể gây khựng ngắn.`,
            'Cân nhắc F5 nhẹ sau khi chơi dài phiên hoặc bật Rút ruột DOM/ảnh tin cũ ngoài màn hình.',
        );
    }

    const sqliteWalMB = Number(runtime.sqliteWalMB) || 0;
    if (sqliteWalMB > 20) {
        addFinding(
            'warn',
            'HIGH_SQLITE_WAL',
            8,
            `File đệm SQLite WAL phình lớn (${sqliteWalMB.toFixed(1)} MB)`,
            `Dung lượng WAL vượt ngưỡng 20 MB, có thể làm chậm truy vấn chỉ mục thẻ/Worldbook.`,
            'Khởi động lại sạch SillyTavern để tự động checkpoint & thu gọn WAL về ≤16 MB.',
        );
    }

    const serverRttMs = typeof runtime.serverRttMs === 'number' && Number.isFinite(runtime.serverRttMs) ? runtime.serverRttMs : null;
    if (serverRttMs !== null && serverRttMs >= 300) {
        addFinding(
            'warn',
            'SLOW_SERVER_RTT',
            8,
            `Phản hồi Server SillyTavern chậm (${serverRttMs} ms)`,
            `Độ trễ ping tới máy chủ ST cục bộ đạt ${serverRttMs} ms (ngưỡng tốt < 100 ms), dễ gây cảm giác chờ lâu khi mở thẻ hoặc lưu chat.`,
            'Kiểm tra xem ổ đĩa/CPU máy chạy ST có đang quá tải, đang dùng Wi-Fi/LAN yếu, hay tiến trình Node/Bun đang bị đầy RAM.',
        );
    }

    const base64ImgKB = Number(dom.base64ImgKB) || 0;
    if (base64ImgKB >= 2048) {
        addFinding(
            'warn',
            'HEAVY_BASE64_IMAGES',
            8,
            `Ảnh nhúng Base64 nặng trong trang (${(base64ImgKB / 1024).toFixed(1)} MB / ${Number(dom.base64ImgCount) || 0} ảnh)`,
            `Có ${Number(dom.base64ImgCount) || 0} thẻ <img> chứa trực tiếp dữ liệu data:image/ (~${Math.round(base64ImgKB)} KB), tốn mạnh RAM DOM và thời gian giải mã ảnh.`,
            'Hạn chế nhúng ảnh Base64 dung lượng lớn trong thẻ/regex, hoặc dùng Media Blob LRU + Rút ruột DOM tin cũ.',
        );
    }

    if (raw?.lagSnapshot && typeof raw.lagSnapshot === 'object') {
        const hist = analyzeLagDiagnosis(raw.lagSnapshot);
        for (const c of hist.culprits || []) {
            if (!c) continue;
            if (c.category === 'iframes' && flaggedCodes.has('EXCESSIVE_IFRAMES')) continue;
            if (c.category === 'heap' && flaggedCodes.has('HIGH_HEAP')) continue;
            if (c.category === 'sqlite_wal' && flaggedCodes.has('HIGH_SQLITE_WAL')) continue;
            const isScriptCat = c.category === 'script_ext' || c.category === 'script_core';
            const normScriptSrc = isScriptCat ? sanitizeScriptSource(c.source || '') : '';
            if (isScriptCat && flaggedCodes.has('LOAF_SCRIPT_CULPRIT')) {
                if (!normScriptSrc || attributedLoafSources.has(normScriptSrc)) continue;
            }
            const impactMs = Number(c.impactMs) || 0;
            if (impactMs < 300 && c.category !== 'token_http' && c.category !== 'token_fallback' && c.category !== 'slow_api') {
                continue;
            }
            const displaySource = isScriptCat
                ? (normScriptSrc || '(nguồn chậm)')
                : sanitizeTextLabel(String(c.source || '').split(/[?#]/)[0], 80, '(nguồn chậm)');
            const sev = impactMs >= 1500 ? 'crit' : 'warn';
            addFinding(
                sev,
                `LAG_HISTORY_${String(c.category || 'ITEM').toUpperCase()}`,
                sev === 'crit' ? 12 : 8,
                `Lịch sử LagLog: ${displaySource} (${Math.round(impactMs)} ms)`,
                String(c.explanation || ''),
                String(c.advice || ''),
            );
        }
    }

    const sevRank = { crit: 0, warn: 1, info: 2 };
    const sortedFindings = findings.toSorted((a, b) => (sevRank[a.severity] - sevRank[b.severity]) || (b._penalty - a._penalty));

    let totalPenalty = 0;
    for (const f of sortedFindings) totalPenalty += f._penalty;
    const score = Math.max(0, Math.min(100, 100 - totalPenalty));
    const hasCrit = sortedFindings.some((f) => f.severity === 'crit');
    const hasWarn = sortedFindings.some((f) => f.severity === 'warn');
    const grade = deriveDiagGrade(score, hasCrit, hasWarn);

    const publicFindings = sortedFindings.map(({ severity, code, title, detail, fix }) => ({
        severity,
        code,
        title,
        detail,
        fix,
    }));

    const headline = publicFindings.length === 0
        ? 'Trình duyệt & SillyTavern đang ở trạng thái mượt gọn — chưa phát hiện điểm nghẽn nổi bật.'
        : `Phát hiện ${publicFindings.length} vấn đề (${publicFindings.filter((f) => f.severity === 'crit').length} nghiêm trọng) — nổi bật nhất: ${publicFindings[0].title}.`;

    return {
        score,
        grade,
        headline,
        iosThinTier,
        findings: publicFindings,
        metrics: {
            capturedAt: new Date().toISOString(),
            gpu,
            css,
            dom,
            exts,
            runtime,
            perf,
        },
    };
}

/**
 * Formats a browser doctor report into a privacy-safe, plain-Vietnamese `.log` text document.
 * @param {Record<string, any>} report
 * @returns {string}
 */
export function formatBrowserDoctorText(report) {
    const r = report || {};
    const m = r.metrics || {};
    const gpu = m.gpu || {};
    const css = m.css || {};
    const rf = css.rootFlags || {};
    const dom = m.dom || {};
    const exts = m.exts || {};
    const rt = m.runtime || {};
    const perf = m.perf || {};
    const idle = perf.idle || {};
    const scroll = perf.scroll || {};

    const thinTier = rt.iosThinTier || (rt.iosThinActive ? 'standard' : 'off');
    const thinLabel = thinTier === 'ultra'
        ? 'BẬT (ultra)'
        : (thinTier === 'standard' ? 'BẬT (standard)' : 'tắt (off)');

    const lines = [
        '=== ST-SpeedBoost • Báo Cáo Chẩn Đoán Tổng Thể Trình Duyệt (1-Click) ===',
        `Thời điểm: ${m.capturedAt || new Date().toISOString()}`,
        `Điểm sức khỏe: ${Number(r.score) || 0}/100 (Mức: ${String(r.grade || 'unknown').toUpperCase()})`,
        `Kết luận: ${r.headline || ''}`,
        '',
        '[1] MÔI TRƯỜNG & PHIÊN BẢN',
        `- Trình duyệt: ${rt.browserLabel || 'Không rõ'} | CPU: ${rt.cpuCores ?? 'n/a'} nhân | Device RAM: ${rt.deviceMemoryGB ? `${rt.deviceMemoryGB} GB` : 'n/a'}`,
        `- Phiên bản ST-SpeedBoost: tab=${rt.loadedVersion || 'n/a'} | ổ đĩa=${rt.diskVersion || 'n/a'} | lệch bản=${rt.versionStale ? 'CÓ' : 'không'}`,
        `- Máy chủ ST cục bộ: ${rt.serverOnline ? 'trực tuyến' : 'không phản hồi'} | Plugin ST-LagFix: ${rt.serverPluginOnline ? 'BẬT' : 'tắt'} | RTT: ${rt.serverRttMs !== null && rt.serverRttMs !== undefined ? `${rt.serverRttMs} ms` : 'n/a'}`,
        `- Service Worker: ${rt.serviceWorkerControlled ? 'đang kiểm soát' : 'không'} | Bộ nhớ web: ${rt.storageUsageMB !== null && rt.storageUsageMB !== undefined ? `${rt.storageUsageMB} / ${rt.storageQuotaMB ?? '?'} MB` : 'n/a'} | iOS / LAN Thin Client: ${thinLabel}`,
        '',
        '[2] GPU & HIỆU ỨNG CSS',
        `- WebGL: ${gpu.supported ? 'hỗ trợ' : 'không'} | Renderer: ${gpu.renderer || 'unknown'} | Vendor: ${gpu.vendor || 'unknown'} | Software GPU: ${gpu.isSoftwareRenderer ? 'CÓ' : 'không'}`,
        `- Blur hoạt động: ${(css.activeBlurTargets || []).length ? css.activeBlurTargets.join(', ') : 'không'} | #chat mask-image: ${css.chatMaskImage ? 'CÓ' : 'không'} | Fixed BG: ${(css.fixedBgTargets || []).length ? css.fixedBgTargets.join(', ') : 'không'} | .mes text-shadow: ${css.mesTextShadow ? 'CÓ' : 'không'}`,
        `- Cờ gốc: smoothGpu=${Boolean(rf.smoothGpu)} cvAuto=${Boolean(rf.cvAuto)} ultraLite=${Boolean(rf.ultraLite)} v9Compat=${Boolean(rf.v9Compat)} noShadow=${Boolean(rf.noShadowClass)} bodyNoShadows=${Boolean(rf.bodyNoShadows)} rootScrollClip=${Boolean(rf.rootScrollClip)} shadowWidth=${rf.shadowWidth || 'n/a'} formSheldH=${rf.formSheldHeight || 0}px`,
        '',
        '[3] ĐỘ MƯỢT THỰC TẾ (LIVE PROBE)',
        `- Đứng yên (Idle): FPS=${idle.fps ?? 'n/a'} (ước lượng ~${idle.estimatedHz ?? '?'} Hz) | Avg=${idle.avgMs ?? 'n/a'} ms | P95=${idle.p95Ms ?? 'n/a'} ms | Max=${idle.maxMs ?? 'n/a'} ms | Khung=${idle.frameCount ?? 0}`,
        scroll.skippedReason
            ? `- Cuộn #chat: Bỏ qua (${scroll.skippedReason})`
            : `- Cuộn #chat: FPS=${scroll.fps ?? 'n/a'} | Avg=${scroll.avgMs ?? 'n/a'} ms | P95=${scroll.p95Ms ?? 'n/a'} ms | Max=${scroll.maxMs ?? 'n/a'} ms | Khung=${scroll.frameCount ?? 0}`,
        `- Đọc bố cục (3x getBoundingClientRect): ${perf.layoutReadMs ?? 0} ms | Observer: ${perf.observerMode || 'none'}`,
    ];

    const loafs = Array.isArray(perf.loafEntries) ? perf.loafEntries : [];
    if (loafs.length > 0) {
        lines.push('- Top khung hình dài (LoAF ≥ 50 ms):');
        for (const lf of loafs) {
            lines.push(`  * ${lf.durationMs} ms (block ${lf.blockingMs} ms, render ${lf.renderMs} ms, script ${lf.scriptMs} ms) | nguồn: ${lf.source || '(không rõ)'}${lf.invoker ? ` | invoker: ${lf.invoker}` : ''}`);
        }
    } else {
        lines.push('- Top khung hình dài (LoAF ≥ 50 ms): không ghi nhận');
    }

    const wasmTxt = rt.wasmStats
        ? (rt.wasmStats.disabled ? 'tắt' : (rt.wasmStats.ready ? 'sẵn sàng' : 'JS fallback'))
        : 'n/a';
    const tokTxt = rt.tokenWorkerStats
        ? `enabled=${Boolean(rt.tokenWorkerStats.enabled)} hits=${Number(rt.tokenWorkerStats.workerHits) || 0} fallback=${Number(rt.tokenWorkerStats.serverFallbacks) || 0}`
        : 'n/a';
    const obsTxt = rt.observerCoalescerStats
        ? `coalesced=${Number(rt.observerCoalescerStats.coalesced) || 0} flushed=${Number(rt.observerCoalescerStats.flushed) || 0}`
        : 'n/a';

    lines.push(
        '',
        '[4] DOM, THẺ & BỘ NHỚ',
        `- Thẻ đang mở: ${dom.cardLabel || '(chưa mở thẻ)'}`,
        `- DOM tổng: ${dom.domCount ?? 0} | DOM #chat: ${dom.chatDomCount ?? 0} | Tin hiển thị/tổng: ${dom.renderedMes ?? 0}/${dom.chatTotal ?? 0} | CV-virt: ${dom.cvVirtMes ?? 0} | Rút DOM tin cũ: ${dom.dehydratedMesCount ?? 0}`,
        `- Iframe: đang chạy ${dom.iframeActive ?? 0} / tổng ${dom.iframeTotal ?? 0} (trì hoãn ${dom.iframeDeferred ?? 0}) | SVG: ${dom.svgCount ?? 0} (feTurbulence: ${dom.feTurbulenceCount ?? 0})`,
        `- Ảnh Base64 nhúng: ${dom.base64ImgCount ?? 0} ảnh (~${dom.base64ImgKB ?? 0} KB) | Ảnh giải mã (RGBA): ${dom.decodedImgMB ?? 0} MB`,
        `- RAM Tab (JS Heap): ${rt.heapUsedMB !== null && rt.heapUsedMB !== undefined ? `${rt.heapUsedMB} / ${rt.heapLimitMB ?? '?'} MB (${rt.heapPct ?? '?'}%)` : 'n/a'} | SQLite WAL: ${rt.sqliteWalMB ?? 0} MB`,
        `- Tính năng nền: WASM=${wasmTxt} | TokenWorker=(${tokTxt}) | ObserverCoalescer=(${obsTxt}) | TabForensics=${rt.tabForensicsCount ?? 0}`,
        '',
        `[5] EXTENSIONS BÊN THỨ BA ĐANG NẠP (${exts.totalCount ?? 0})`,
    );

    const extList = Array.isArray(exts.extensions) ? exts.extensions : [];
    if (extList.length === 0) {
        lines.push('- (không phát hiện extension third-party qua DOM/ResourceTiming)');
    } else {
        for (const e of extList) {
            const kind = [e.hasJs ? 'JS' : '', e.hasCss ? 'CSS' : ''].filter(Boolean).join('+') || 'asset';
            lines.push(`- ${e.name}: ${e.fileCount} file (${kind}), maxLoad=${e.maxLoadMs} ms`);
        }
    }

    lines.push('', '[6] VẤN ĐỀ PHÁT HIỆN & KHUYẾN NGHỊ');
    const findings = Array.isArray(r.findings) ? r.findings : [];
    if (findings.length === 0) {
        lines.push('- Không phát hiện vấn đề đáng ngại.');
    } else {
        for (const f of findings) {
            lines.push(`- [${String(f.severity || 'info').toUpperCase()}] [${f.code}] ${f.title}`);
            lines.push(`  Chi tiết: ${f.detail}`);
            lines.push(`  Cách sửa: ${f.fix}`);
        }
    }

    lines.push(
        '',
        'Ghi chú riêng tư: Báo cáo chỉ gồm thông số kỹ thuật, không đọc hoặc xuất nội dung chat, prompt, Worldbook hay API key.',
    );
    return redactSecrets(lines.join('\n'));
}

/**
 * Renders the XSS-safe Vietnamese HTML summary card with score, chips, findings, and copy/download actions.
 * @param {Record<string, any>} report
 * @returns {string}
 */
export function renderBrowserDoctorHtml(report) {
    if (!report || typeof report !== 'object') {
        return '<div style="opacity:0.8;">🩺 Bấm <b>Chẩn Đoán Tổng Thể Trình Duyệt (1-Click)</b> để kiểm tra toàn diện GPU, CSS, FPS cuộn, LoAF, DOM &amp; RAM.</div>';
    }
    const score = Number(report.score) || 0;
    const grade = report.grade === 'crit' ? 'crit' : (report.grade === 'warn' ? 'warn' : 'ok');
    const toneColor = grade === 'crit' ? '#fca5a5' : (grade === 'warn' ? '#fcd34d' : '#6ee7b7');
    const icon = grade === 'crit' ? '🔴' : (grade === 'warn' ? '🟡' : '🟢');

    const m = report.metrics || {};
    const gpu = m.gpu || {};
    const dom = m.dom || {};
    const rt = m.runtime || {};
    const perf = m.perf || {};
    const idle = perf.idle || {};
    const scroll = perf.scroll || {};

    const gpuShort = sanitizeTextLabel(gpu.renderer || 'n/a', 42, 'n/a');
    const gpuChip = `${gpu.isSoftwareRenderer ? '⚠️ SW' : '🎮 HW'}: ${gpuShort}`;
    const scrollChip = scroll.skippedReason
        ? `Idle ${idle.fps ?? '?'} FPS • Cuộn: bỏ qua`
        : `Idle ${idle.fps ?? '?'} • Cuộn ${scroll.fps ?? '?'} FPS (P95 ${scroll.p95Ms ?? '?'}ms)`;
    const domChip = `DOM ${(Number(dom.domCount) || 0).toLocaleString('vi-VN')} • Tin ${dom.renderedMes ?? 0}/${dom.chatTotal ?? 0} • Rút DOM ${dom.dehydratedMesCount ?? 0} • iframe ${dom.iframeActive ?? 0}/${dom.iframeTotal ?? 0}`;
    const thinTier = rt.iosThinTier || (rt.iosThinActive ? 'standard' : 'off');
    const thinTag = thinTier === 'ultra' ? 'ULTRA' : (thinTier === 'standard' ? 'STANDARD' : 'TẮT');
    const imgChip = `Ảnh RGBA ${dom.decodedImgMB ?? 0} MB • Thin Client: ${thinTag}`;
    const ramChip = rt.heapUsedMB !== null && rt.heapUsedMB !== undefined
        ? `RAM ${Math.round(rt.heapUsedMB)}/${Math.round(rt.heapLimitMB || 0)} MB`
        : 'RAM: n/a';
    const verChip = `${rt.versionStale ? '⚠️ Lệch bản ' : 'v'}${rt.loadedVersion || '?'}${rt.diskVersion ? `/${rt.diskVersion}` : ''} • RTT ${rt.serverRttMs ?? '?'}ms`;

    const chipStyle = 'display:inline-block;padding:2px 7px;border-radius:999px;background:rgba(30,41,59,0.75);border:1px solid rgba(148,163,184,0.3);font-size:11px;color:#e2e8f0;';
    const chipsHtml = [gpuChip, scrollChip, domChip, imgChip, ramChip, verChip]
        .map((c) => `<span style="${chipStyle}">${escHtml(redactSecrets(c))}</span>`)
        .join('');

    const findings = Array.isArray(report.findings) ? report.findings : [];
    const findingsHtml = findings.length === 0
        ? '<div style="margin-top:6px;color:#6ee7b7;">✅ Không phát hiện điểm nghẽn nổi bật — máy &amp; trình duyệt đang chạy gọn.</div>'
        : findings.map((f) => {
            const fCol = f.severity === 'crit' ? '#fca5a5' : (f.severity === 'warn' ? '#fcd34d' : '#93c5fd');
            const fIcon = f.severity === 'crit' ? '🔴' : (f.severity === 'warn' ? '🟡' : 'ℹ️');
            return `<div style="margin-top:5px;padding:5px 7px;border-radius:5px;background:rgba(15,23,42,0.65);border-left:2px solid ${fCol};">`
                + `<div style="color:${fCol};font-weight:600;">${fIcon} ${escHtml(redactSecrets(f.title))}</div>`
                + `<div style="opacity:0.92;margin-top:2px;">${escHtml(redactSecrets(f.detail))}</div>`
                + `<div style="opacity:0.82;margin-top:2px;font-size:11px;">💡 ${escHtml(redactSecrets(f.fix))}</div>`
                + '</div>';
        }).join('');

    return `<div style="margin-bottom:5px;"><b style="color:${toneColor};">${icon} Điểm sức khỏe trình duyệt: ${score}/100</b> — ${escHtml(redactSecrets(report.headline || ''))}</div>`
        + `<div style="display:flex;flex-wrap:wrap;gap:5px;margin-bottom:6px;">${chipsHtml}</div>`
        + findingsHtml
        + '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;">'
        + '<button type="button" class="menu_button" id="st_sb_full_diag_copy" style="width:auto;margin:0;padding:3px 9px;font-size:11.5px;">📋 Sao chép báo cáo</button>'
        + '<button type="button" class="menu_button" id="st_sb_full_diag_dl" style="width:auto;margin:0;padding:3px 9px;font-size:11.5px;">⬇️ Tải file .log</button>'
        + '</div>';
}

/**
 * Orchestrates the 1-Click Full Browser Diagnosis with a per-window in-flight lock.
 * @param {{
 *   win?: any,
 *   doc?: any,
 *   prefs?: Record<string, any> | null,
 *   onProgress?: ((step: string) => void) | null,
 *   idleDurationMs?: number,
 *   scrollDurationMs?: number,
 *   fetchFn?: any,
 * }} [options]
 */
export function runFullBrowserDiagnosis({
    win = (typeof window !== 'undefined' ? window : null),
    doc = null,
    prefs = null,
    onProgress = null,
    idleDurationMs = 700,
    scrollDurationMs = 1800,
    fetchFn = null,
} = {}) {
    const lockKey = (win && typeof win === 'object') ? win : globalThis;
    const existing = _inFlightByWin.get(lockKey);
    if (existing) return existing;

    const targetDoc = doc || win?.document || (typeof document !== 'undefined' ? document : null);

    /** @type {Promise<any> | null} */
    let runPromise = null;
    runPromise = (async () => {
        try {
            onProgress?.('1/4 Đang kiểm tra GPU, CSS, DOM & Extensions...');
            const gpu = probeGpuInfo(targetDoc);
            const css = probeCssGpuEffects(targetDoc, win);
            const dom = probeDomAndCardStats(targetDoc, win);
            const exts = probeLoadedExtensions(targetDoc, win);
            const runtime = await probeRuntimeFeatures(win, targetDoc, prefs, fetchFn);

            const perf = await measureLivePerformance({
                win,
                doc: targetDoc,
                idleDurationMs,
                scrollDurationMs,
                onProgress,
            });

            onProgress?.('4/4 Đang phân tích điểm nghẽn & tạo báo cáo...');
            let lagSnapshot = null;
            try {
                lagSnapshot = win?.__ST_LAG_PROFILER__?.getDiagnosisSnapshot?.() || null;
            } catch {}

            const report = evaluateBrowserDoctorReport({
                gpu,
                css,
                dom,
                exts,
                runtime,
                prefs,
                perf,
                lagSnapshot,
            });
            writeCachedDiagScore(report, getSafeLocalStorage(win));
            const plainText = formatBrowserDoctorText(report);
            return { ...report, plainText };
        } finally {
            if (_inFlightByWin.get(lockKey) === runPromise) {
                _inFlightByWin.delete(lockKey);
            }
        }
    })();

    _inFlightByWin.set(lockKey, runPromise);
    return runPromise;
}

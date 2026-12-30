// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
export * from './diagnostics-telemetry.js';
import { installObserverCoalescer } from './observer-coalescer.js';
import { installMultiTabSync } from './multitab-sync.js';
import { computeEffectiveViewportHeight, detectClientProfile, initIosThinClient } from './ios-thin-client.js';
export { installMultiTabSync, detectClientProfile, initIosThinClient };

/**
 * Syncs `html.st-no-shadow` from `--shadowWidth` (0/0px) or `body.noShadows` without root `[style*=...]` selectors.
 * @param {Document | null | undefined} [targetDocument]
 * @returns {boolean}
 */
export function syncRootShadowClass(targetDocument = typeof document !== 'undefined' ? document : null) {
    const docEl = targetDocument?.documentElement;
    if (!docEl?.classList) return false;
    const rawSw = String(docEl.style?.getPropertyValue?.('--shadowWidth') ?? '').trim();
    const isNoShadow = rawSw === '0'
        || rawSw === '0px'
        || Boolean(targetDocument?.body?.classList?.contains?.('noShadows'));
    const hasCls = Boolean(docEl.classList.contains?.('st-no-shadow'));
    if (hasCls !== isNoShadow) {
        docEl.classList.toggle('st-no-shadow', isNoShadow);
    }
    return isNoShadow;
}

/**
 * Prevents redundant style mutations when `textContent`, `innerHTML`, or CSS custom properties (`--*`) are unchanged.
 * @param {{
 *   targetWindow?: (Window & typeof globalThis & Record<string, any>) | null,
 *   targetDocument?: Document | null,
 * }} [options]
 * @returns {void}
 */
export function installStyleNoopGuard({
    targetWindow = typeof window !== 'undefined' ? /** @type {any} */ (window) : null,
    targetDocument = typeof document !== 'undefined' ? document : null,
} = {}) {
    try {
        /** @type {Record<string, any> | null} */
        const win = targetWindow;
        if (!win) return;
        const StyleElCtor = win.HTMLStyleElement || (typeof HTMLStyleElement !== 'undefined' ? HTMLStyleElement : null);
        if (!win.__ST_STYLE_NOOP_GUARD__ && StyleElCtor) {
            win.__ST_STYLE_NOOP_GUARD__ = true;
            const NodeCtor = win.Node || (typeof Node !== 'undefined' ? Node : null);
            const ElemCtor = win.Element || (typeof Element !== 'undefined' ? Element : null);
            const descTc = NodeCtor ? Object.getOwnPropertyDescriptor(NodeCtor.prototype, 'textContent') : null;
            if (descTc && typeof descTc.get === 'function' && typeof descTc.set === 'function') {
                const getTc = descTc.get;
                const setTc = descTc.set;
                Object.defineProperty(StyleElCtor.prototype, 'textContent', {
                    configurable: true,
                    enumerable: descTc.enumerable ?? true,
                    /** @this {HTMLStyleElement} */
                    get() { return getTc.call(this); },
                    /**
                     * @this {HTMLStyleElement}
                     * @param {any} val
                     */
                    set(val) {
                        if (this.isConnected && typeof val === 'string' && getTc.call(this) === val) return;
                        return setTc.call(this, val);
                    },
                });
            }
            const descIh = ElemCtor ? Object.getOwnPropertyDescriptor(ElemCtor.prototype, 'innerHTML') : null;
            if (descIh && typeof descIh.get === 'function' && typeof descIh.set === 'function') {
                const getIh = descIh.get;
                const setIh = descIh.set;
                Object.defineProperty(StyleElCtor.prototype, 'innerHTML', {
                    configurable: true,
                    enumerable: descIh.enumerable ?? true,
                    /** @this {HTMLStyleElement} */
                    get() { return getIh.call(this); },
                    /**
                     * @this {HTMLStyleElement}
                     * @param {any} val
                     */
                    set(val) {
                        if (this.isConnected && typeof val === 'string' && getIh.call(this) === val) return;
                        return setIh.call(this, val);
                    },
                });
            }
        }

        const StyleDeclCtor = win.CSSStyleDeclaration || (typeof CSSStyleDeclaration !== 'undefined' ? CSSStyleDeclaration : null);
        if (!win.__ST_STYLE_PROP_NOOP_GUARD__ && StyleDeclCtor?.prototype) {
            const origSetProp = StyleDeclCtor.prototype.setProperty;
            const origGetVal = StyleDeclCtor.prototype.getPropertyValue;
            const origGetPrio = StyleDeclCtor.prototype.getPropertyPriority;
            const origRemoveProp = StyleDeclCtor.prototype.removeProperty;
            if (typeof origSetProp === 'function' && typeof origGetVal === 'function') {
                win.__ST_STYLE_PROP_NOOP_GUARD__ = true;
                const scheduleFn = typeof win.setTimeout === 'function' ? win.setTimeout.bind(win) : setTimeout;
                const cancelFn = typeof win.clearTimeout === 'function' ? win.clearTimeout.bind(win) : clearTimeout;
                /** @type {{ style: CSSStyleDeclaration, val: string | null, prio: string } | null} */
                let pendingRootFormHeight = null;
                /** @type {any} */
                let formHeightTimer = null;
                const isRootVarBusy = () => Boolean(
                    win.__ST_IS_SCROLLING__
                    || win.__ST_STREAM_ACTIVE__
                    || globalThis.__ST_IS_SCROLLING__
                    || globalThis.__ST_STREAM_ACTIVE__,
                );
                const flushPendingRootFormHeight = () => {
                    formHeightTimer = null;
                    const pending = pendingRootFormHeight;
                    if (!pending) return;
                    if (isRootVarBusy() && !win.__ST_V9_COMPAT_MODE__ && !globalThis.__ST_V9_COMPAT_MODE__) {
                        formHeightTimer = scheduleFn(flushPendingRootFormHeight, 160);
                        return;
                    }
                    pendingRootFormHeight = null;
                    const nextVal = pending.val === null || pending.val === undefined ? '' : String(pending.val);
                    const nextPrio = pending.prio ? String(pending.prio) : '';
                    const curVal = origGetVal.call(pending.style, '--formSheldHeight');
                    const curPrio = typeof origGetPrio === 'function' ? (origGetPrio.call(pending.style, '--formSheldHeight') || '') : '';
                    if (curVal !== nextVal || curPrio !== nextPrio) {
                        origSetProp.call(pending.style, '--formSheldHeight', pending.val, pending.prio);
                    }
                };
                /**
                 * @this {CSSStyleDeclaration}
                 * @param {string} prop
                 * @param {string | null} value
                 * @param {string} [priority]
                 */
                StyleDeclCtor.prototype.setProperty = function (prop, value, priority = '') {
                    if (typeof prop === 'string' && prop.startsWith('--')) {
                        const nextVal = value === null || value === undefined ? '' : String(value);
                        const nextPrio = priority ? String(priority) : '';
                        const curVal = origGetVal.call(this, prop);
                        const curPrio = typeof origGetPrio === 'function' ? (origGetPrio.call(this, prop) || '') : '';
                        if (curVal === nextVal && curPrio === nextPrio) {
                            if (prop === '--formSheldHeight' && pendingRootFormHeight && pendingRootFormHeight.style === this) {
                                pendingRootFormHeight = null;
                                if (formHeightTimer !== null) { cancelFn(formHeightTimer); formHeightTimer = null; }
                            }
                            return;
                        }
                        if (
                            prop === '--formSheldHeight'
                            && targetDocument?.documentElement?.style === this
                            && !win.__ST_V9_COMPAT_MODE__
                            && !globalThis.__ST_V9_COMPAT_MODE__
                            && isRootVarBusy()
                        ) {
                            pendingRootFormHeight = { style: this, val: value, prio: nextPrio };
                            if (formHeightTimer !== null) cancelFn(formHeightTimer);
                            formHeightTimer = scheduleFn(flushPendingRootFormHeight, 160);
                            return;
                        }
                        origSetProp.call(this, prop, value, priority);
                        if (prop === '--shadowWidth' && targetDocument?.documentElement?.style === this) {
                            syncRootShadowClass(targetDocument);
                        }
                        return;
                    }
                    return origSetProp.call(this, prop, value, priority);
                };
                if (typeof origRemoveProp === 'function') {
                    /**
                     * @this {CSSStyleDeclaration}
                     * @param {string} prop
                     */
                    StyleDeclCtor.prototype.removeProperty = function (prop) {
                        const prev = origRemoveProp.call(this, prop);
                        if (prop === '--shadowWidth' && targetDocument?.documentElement?.style === this) {
                            syncRootShadowClass(targetDocument);
                        }
                        return prev;
                    };
                }
            }
        }
        syncRootShadowClass(targetDocument);
    } catch {}
}

const WORLDBOOK_LOG_PREFIX = '[WorldBook] Processed globalLore and charLore entries';
const WORLDBOOK_MAX_LOG_CHARS = 50000;
const GENERIC_MAX_LOG_CHARS = 262144;
const GENERIC_LOG_PREVIEW_CHARS = 240;

/**
 * Truncates oversized console.log payloads to protect browser tab memory.
 * @param {{
 *   targetConsole?: Console | null,
 *   targetWindow?: (Window & typeof globalThis & Record<string, any>) | null,
 *   prefs?: Record<string, any> | null,
 *   stats?: Record<string, any> | null,
 * }} [options]
 */
export function installConsoleLogShield({
    targetConsole = globalThis.console,
    targetWindow = globalThis.window,
    prefs = null,
    stats = null,
} = {}) {
    if (!targetConsole || typeof targetConsole.log !== 'function') return null;
    if (targetWindow?.__ST_CONSOLE_LOG_GUARD__?.installed) {
        return targetWindow.__ST_CONSOLE_LOG_GUARD__;
    }

    const shieldStats = {
        suppressedWorldBook: 0,
        truncatedLogs: 0,
        savedKB: 0,
        wrapCount: 0,
    };
    const isEnabled = () => globalThis.__ST_SB_DISABLE_CONSOLE_GUARD__ !== true && (!prefs || prefs.consoleLogGuard !== false);
    const origDesc = Object.getOwnPropertyDescriptor(targetConsole, 'log');
    let rawFn = targetConsole.log;
    let exposedFn = null;
    let inShield = false;

    const sanitizeArgs = (args) => {
        if (args[0] === WORLDBOOK_LOG_PREFIX && typeof args[1] === 'string' && args[1].length > WORLDBOOK_MAX_LOG_CHARS) {
            const kb = Math.round(args[1].length / 1024);
            shieldStats.suppressedWorldBook++;
            shieldStats.savedKB += kb;
            if (stats) stats.blockedHugeLogs = (stats.blockedHugeLogs || 0) + 1;
            return { suppress: true, kb };
        }
        let nextArgs = null;
        for (let i = 0; i < args.length; i++) {
            const a = args[i];
            if (typeof a === 'string' && a.length > GENERIC_MAX_LOG_CHARS) {
                if (!nextArgs) nextArgs = args.slice();
                const savedBytes = a.length - GENERIC_LOG_PREVIEW_CHARS;
                const savedKb = Math.round(savedBytes / 1024);
                nextArgs[i] = `${a.slice(0, GENERIC_LOG_PREVIEW_CHARS)}\n... [ST-SpeedBoost cắt bớt ${savedKb} KB chống tràn RAM tab]`;
                shieldStats.truncatedLogs++;
                shieldStats.savedKB += savedKb;
                if (stats) stats.blockedHugeLogs = (stats.blockedHugeLogs || 0) + 1;
            }
        }
        return { suppress: false, args: nextArgs || args };
    };

    /**
     * @param {any} fn
     * @returns {any}
     */
    const wrapFn = (fn) => {
        if (typeof fn !== 'function') return fn;
        if (fn.__stConsoleShieldV115) return fn;
        shieldStats.wrapCount++;
        /**
         * @this {any}
         * @param {...any} args
         */
        const wrapped = function (...args) {
            if (inShield || !isEnabled()) {
                return fn.apply(this, args);
            }
            const res = sanitizeArgs(args);
            if (res.suppress) {
                if (typeof targetConsole.debug === 'function') {
                    return targetConsole.debug(WORLDBOOK_LOG_PREFIX, `(${res.kb} KB suppressed)`);
                }
                return undefined;
            }
            inShield = true;
            try {
                return fn.apply(this, res.args);
            } finally {
                inShield = false;
            }
        };
        wrapped.__stConsoleShieldV115 = true;
        return wrapped;
    };

    exposedFn = wrapFn(rawFn);
    let lockedProperty = false;
    try {
        Object.defineProperty(targetConsole, 'log', {
            configurable: true,
            enumerable: origDesc?.enumerable ?? true,
            get() { return exposedFn; },
            set(nextFn) {
                rawFn = nextFn;
                exposedFn = wrapFn(nextFn);
            },
        });
        lockedProperty = true;
    } catch {
        try { targetConsole.log = exposedFn; } catch {}
    }

    const api = {
        installed: true,
        lockedProperty,
        getStats: () => ({ ...shieldStats, enabled: isEnabled(), lockedProperty }),
        resetStats() {
            shieldStats.suppressedWorldBook = 0;
            shieldStats.truncatedLogs = 0;
            shieldStats.savedKB = 0;
        },
        destroy() {
            try {
                if (lockedProperty) {
                    if (origDesc) {
                        Object.defineProperty(targetConsole, 'log', origDesc);
                    } else {
                        Reflect.deleteProperty(targetConsole, 'log');
                    }
                } else {
                    targetConsole.log = rawFn;
                }
            } catch {}
            if (targetWindow && targetWindow.__ST_CONSOLE_LOG_GUARD__ === api) {
                delete targetWindow.__ST_CONSOLE_LOG_GUARD__;
            }
        },
    };
    if (targetWindow) {
        targetWindow.__ST_CONSOLE_LOG_GUARD__ = api;
    }
    return api;
}

const KNOWN_LLM_ORIGINS = Object.freeze({
    openai: 'https://api.openai.com',
    claude: 'https://api.anthropic.com',
    openrouter: 'https://openrouter.ai',
    makersuite: 'https://generativelanguage.googleapis.com',
    deepseek: 'https://api.deepseek.com',
    mistralai: 'https://api.mistral.ai',
    xai: 'https://api.x.ai',
    groq: 'https://api.groq.com',
    cohere: 'https://api.cohere.com',
    nanogpt: 'https://nano-gpt.com',
    perplexity: 'https://api.perplexity.ai',
});

/**
 * Extracts only the bare HTTPS origin of the active LLM provider without credentials, keys, or paths.
 * @param {Record<string, any> | null | undefined} ctx
 * @returns {string | null}
 */
function resolveActiveLlmOrigin(ctx) {
    if (!ctx || typeof ctx !== 'object') return null;
    const mainApi = typeof ctx.main_api === 'string' ? ctx.main_api : '';
    const oai = ctx.oai_settings;
    const tg = ctx.textgenerationwebui_settings;
    /** @type {Array<any>} */
    let candidates;
    if (mainApi === 'textgenerationwebui') {
        candidates = [tg?.type ? tg?.server_urls?.[tg.type] : ''];
    } else if (mainApi === 'openai' || !mainApi) {
        const src = oai?.chat_completion_source;
        candidates = src === 'custom'
            ? [oai?.custom_url]
            : [oai?.reverse_proxy, src ? KNOWN_LLM_ORIGINS[src] : '', oai?.custom_url];
    } else {
        candidates = [KNOWN_LLM_ORIGINS[mainApi] || ''];
    }
    for (const raw of candidates) {
        if (typeof raw !== 'string' || !raw.trim()) continue;
        try {
            const parsed = new URL(raw.trim());
            if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) {
                return parsed.origin;
            }
        } catch {}
    }
    return null;
}

/**
 * Debounces `#send_textarea` input to warm the server TLS socket via `/preconnect-llm` with zero secrets or prompt data.
 * @param {{
 *   targetWindow?: (Window & typeof globalThis & Record<string, any>) | null,
 *   targetDocument?: Document | null,
 *   fetchFn?: typeof fetch | null,
 *   getContextFn?: (() => Record<string, any> | null | undefined) | null,
 *   debounceMs?: number,
 *   cooldownMs?: number,
 *   nowFn?: () => number,
 * }} [options]
 */
export function installLlmPreconnectTrigger({
    targetWindow = typeof window !== 'undefined' ? window : null,
    targetDocument = typeof document !== 'undefined' ? document : null,
    fetchFn = typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null,
    getContextFn = () => globalThis.window?.SillyTavern?.getContext?.() || null,
    debounceMs = 450,
    cooldownMs = 45000,
    nowFn = () => Date.now(),
} = {}) {
    if (!targetWindow || !targetDocument || typeof targetDocument.addEventListener !== 'function' || typeof fetchFn !== 'function') {
        return { installed: false, destroy() {} };
    }
    /** @type {any} */
    let timer = null;
    let lastSentAt = -Infinity;
    let pluginDisabled = false;
    let destroyed = false;
    /** @type {Set<string>} */
    const blockedOrigins = new Set();
    const MAX_BLOCKED_ORIGINS = 32;

    const triggerPreconnect = async () => {
        if (destroyed || pluginDisabled || globalThis.__ST_V10_PLUGIN_AVAIL__ === false) return;
        const now = nowFn();
        if (Number.isFinite(lastSentAt) && (now - lastSentAt) <= cooldownMs) return;
        let ctx = null;
        try { ctx = getContextFn?.() || null; } catch {}
        const origin = resolveActiveLlmOrigin(ctx);
        if (!origin || blockedOrigins.has(origin)) return;
        lastSentAt = now;
        /** @type {Record<string, string>} */
        let headers = { 'Content-Type': 'application/json' };
        try {
            const base = ctx?.getRequestHeaders?.();
            if (base && typeof base === 'object') {
                headers = { ...base, 'Content-Type': 'application/json' };
            }
        } catch {}
        try {
            const resp = await fetchFn('/api/plugins/st-lagfix-server/preconnect-llm', {
                method: 'POST',
                headers,
                body: JSON.stringify({ origin }),
                cache: 'no-store',
            });
            if (resp && resp.status === 404) {
                pluginDisabled = true;
            } else if (resp && resp.status === 403) {
                if (blockedOrigins.size >= MAX_BLOCKED_ORIGINS) {
                    const oldest = blockedOrigins.values().next().value;
                    if (oldest !== undefined) blockedOrigins.delete(oldest);
                }
                blockedOrigins.add(origin);
            }
        } catch {}
    };

    /** @param {Event} ev */
    const onInput = (ev) => {
        const target = /** @type {HTMLElement | null} */ (ev?.target || null);
        if (!target || target.id !== 'send_textarea') return;
        if (destroyed || pluginDisabled || globalThis.__ST_V10_PLUGIN_AVAIL__ === false) return;
        if (timer !== null) targetWindow.clearTimeout(timer);
        timer = targetWindow.setTimeout(() => {
            timer = null;
            void triggerPreconnect();
        }, debounceMs);
    };

    targetDocument.addEventListener('input', onInput, { passive: true });
    return {
        installed: true,
        destroy() {
            destroyed = true;
            if (timer !== null) {
                targetWindow.clearTimeout(timer);
                timer = null;
            }
            targetDocument.removeEventListener('input', onInput);
        },
    };
}

/**
 * Clamps programmatic root scrolling back to 0 when the viewport is locked without `body.scrollY`.
 * @param {Record<string, any> | null} [prefs]
 * @param {{
 *   targetWindow?: (Window & typeof globalThis & Record<string, any>) | null,
 *   targetDocument?: Document | null,
 * }} [options]
 */
export function installRootScrollLockGuard(prefs = null, {
    targetWindow = typeof window !== 'undefined' ? window : null,
    targetDocument = typeof document !== 'undefined' ? document : null,
} = {}) {
    if (!targetWindow || !targetDocument || typeof targetWindow.addEventListener !== 'function') {
        return { installed: false, sync() {}, destroy() {} };
    }
    const clientProfile = detectClientProfile(targetWindow, targetWindow?.navigator, targetWindow?.location);
    const isMobileClient = Boolean(clientProfile.isIOS || clientProfile.isAndroid || clientProfile.isMobileOrTablet);
    const isPinchZoomed = () => {
        const s = Number(targetWindow?.visualViewport?.scale);
        return Number.isFinite(s) && s > 1.02;
    };
    const isMobileKeyboardOpen = () => {
        const ctrl = targetWindow?.__ST_IOS_THIN_CONTROLLER__ || globalThis.__ST_IOS_THIN_CONTROLLER__;
        if (typeof ctrl?.isKeyboardOpen === 'function' && ctrl.isKeyboardOpen()) {
            return true;
        }
        const vv = targetWindow?.visualViewport;
        const ih = Number(targetWindow?.innerHeight) || 0;
        if (vv && Number.isFinite(vv.height) && vv.height > 0 && ih > 0) {
            const effH = computeEffectiveViewportHeight(targetWindow);
            if (effH > 0 && (ih - effH) >= 100) return true;
        }
        const activeEl = /** @type {any} */ (targetDocument?.activeElement);
        if (!activeEl) return false;
        const tag = String(activeEl.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
        if (activeEl.isContentEditable === true) return true;
        const ce = typeof activeEl.getAttribute === 'function' ? activeEl.getAttribute('contenteditable') : null;
        return ce !== null && ce !== undefined && String(ce).toLowerCase() !== 'false';
    };
    const syncRootClasses = () => {
        const docEl = targetDocument.documentElement;
        const body = targetDocument.body;
        if (docEl?.classList) {
            const disabled = prefs?.v9CompatMode === true
                || Boolean(docEl.classList.contains?.('st-v9-compat'))
                || isMobileClient;
            const allowClip = !disabled && !Boolean(body?.classList?.contains?.('scrollY'));
            if (Boolean(docEl.classList.contains?.('st-root-scroll-clip')) !== allowClip) {
                docEl.classList.toggle('st-root-scroll-clip', allowClip);
            }
        }
        syncRootShadowClass(targetDocument);
    };

    /** @type {MutationObserver | null} */
    let bodyObs = null;
    const attachBodyObserver = () => {
        if (bodyObs || !targetDocument.body) return;
        const MOCtor = targetWindow.MutationObserver || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
        if (typeof MOCtor !== 'function') return;
        try {
            const cb = () => syncRootClasses();
            /** @type {any} */ (cb).__stBypassCoalescer = true;
            bodyObs = new MOCtor(cb);
            bodyObs.observe(targetDocument.body, /** @type {any} */ ({
                attributes: true,
                attributeFilter: ['class'],
                __stBypassCoalescer: true,
            }));
        } catch {
            bodyObs = null;
        }
    };

    const onDomReady = () => {
        syncRootClasses();
        attachBodyObserver();
    };

    syncRootClasses();
    if (targetDocument.body) {
        attachBodyObserver();
    } else if (typeof targetDocument.addEventListener === 'function') {
        targetDocument.addEventListener('DOMContentLoaded', onDomReady, { once: true });
    }

    const onScroll = () => {
        syncRootClasses();
        if (prefs?.v9CompatMode === true) return;
        const zoomed = isPinchZoomed();
        if (isMobileClient && (isMobileKeyboardOpen() || zoomed)) return;
        const docEl = targetDocument.documentElement;
        const body = targetDocument.body;
        if (docEl?.classList?.contains?.('st-v9-compat')) return;
        if (body?.classList?.contains?.('scrollY')) return;
        if (docEl && docEl.scrollTop !== 0) docEl.scrollTop = 0;
        if (body && body.scrollTop !== 0) body.scrollTop = 0;
        if (!zoomed && clientProfile.isAndroidDesktopMode) {
            if (docEl && typeof docEl.scrollLeft === 'number' && docEl.scrollLeft !== 0) docEl.scrollLeft = 0;
            if (body && typeof body.scrollLeft === 'number' && body.scrollLeft !== 0) body.scrollLeft = 0;
        }
    };
    targetWindow.addEventListener('scroll', onScroll, { passive: true });
    return {
        installed: true,
        sync: syncRootClasses,
        destroy() {
            targetWindow.removeEventListener('scroll', onScroll);
            if (typeof targetDocument.removeEventListener === 'function') {
                targetDocument.removeEventListener('DOMContentLoaded', onDomReady);
            }
            if (bodyObs) {
                try { bodyObs.disconnect(); } catch {}
                bodyObs = null;
            }
            targetDocument.documentElement?.classList?.remove?.('st-root-scroll-clip');
        },
    };
}

/**
 * Installs runtime guards for third-party scripts (console shield, DNA observer debounce, MVU stop guard).
 * @param {Record<string, any> | null} [prefs]
 * @returns {void}
 */
export function installThirdPartyRuntimeGuards(prefs = null) {
    try {
        /** @type {Window & typeof globalThis & Record<string, any>} */
        const win = window;
        if (win.__ST_SB_3P_GUARDS_V905__) return;
        win.__ST_SB_3P_GUARDS_V905__ = true;

        installConsoleLogShield({ targetConsole: console, targetWindow: window, prefs });
        initIosThinClient({
            getPrefs: () => prefs || {},
            setPrefs: (next) => {
                if (prefs && next && typeof next === 'object') {
                    Object.assign(prefs, next);
                    try { localStorage.setItem('st_speedboost_prefs_v2', JSON.stringify(prefs)); } catch {}
                }
            },
            win,
            doc: typeof document !== 'undefined' ? document : null,
        });
        installRootScrollLockGuard(prefs);
        if (prefs?.v9CompatMode !== true && typeof globalThis.document?.addEventListener === 'function') {
            installLlmPreconnectTrigger();
        }

        // _stDnaObsFixV905: delegated to observer-coalescer.js (honors v9CompatMode)
        installObserverCoalescer(win, prefs);

        // _stMvuStopGuardV906: keep #mes_stop active while TavernHelper/MVU background generation runs
        const _activeThGens = new Map();
        const MAX_STALE_MS = 15 * 60 * 1000;
        let _thSeq = 0;
        const pruneStale = () => {
            const now = Date.now();
            for (const [k, ts] of _activeThGens) {
                if ((now - ts) > MAX_STALE_MS) _activeThGens.delete(k);
            }
        };
        const wrapTavernHelper = (th) => {
            if (!th || typeof th !== 'object' || th.__stMvuStopWrappedV906) return false;
            th.__stMvuStopWrappedV906 = true;
            for (const method of ['generate', 'generateRaw']) {
                if (typeof th[method] !== 'function') continue;
                const orig = th[method];
                /**
                 * @this {any}
                 * @param {any} opts
                 * @param {...any} rest
                 */
                th[method] = function (opts, ...rest) {
                    const silence = Boolean(opts && opts.should_silence === true);
                    const tok = silence ? null : `thwrap_${++_thSeq}_${Date.now()}`;
                    if (tok) _activeThGens.set(tok, Date.now());
                    const cleanup = () => {
                        if (tok) _activeThGens.delete(tok);
                        if (opts && opts.generation_id) _activeThGens.delete(String(opts.generation_id));
                    };
                    try {
                        const res = orig.call(this, opts, ...rest);
                        if (res && typeof res.finally === 'function') {
                            return res.finally(cleanup);
                        }
                        cleanup();
                        return res;
                    } catch (err) {
                        cleanup();
                        throw err;
                    }
                };
            }
            return true;
        };
        const attachMvuListeners = (evSrc, evTypes) => {
            if (!evSrc || typeof evSrc.on !== 'function' || evSrc.__stMvuListenersV906) return Boolean(evSrc?.__stMvuListenersV906);
            evSrc.__stMvuListenersV906 = true;
            const stopEvt = evTypes?.GENERATION_STOPPED || 'generation_stopped';
            const readyEvt = evTypes?.APP_READY || 'app_ready';
            evSrc.on('js_generation_requested', (genId, _kind, params) => {
                if (genId && !(params && params.should_silence === true)) {
                    _activeThGens.set(String(genId), Date.now());
                }
            });
            evSrc.on('js_generation_ended', (_text, genId) => {
                if (genId) _activeThGens.delete(String(genId));
            });
            evSrc.on(stopEvt, (genId) => {
                if (typeof genId === 'string' && genId) {
                    _activeThGens.delete(genId);
                } else {
                    _activeThGens.clear();
                }
            });
            evSrc.on('global_TavernHelper_initialized', () => wrapTavernHelper(/** @type {any} */ (globalThis).TavernHelper));
            evSrc.on(readyEvt, () => wrapTavernHelper(/** @type {any} */ (globalThis).TavernHelper));
            return true;
        };
        const tryAttach = () => {
            wrapTavernHelper(/** @type {any} */ (globalThis).TavernHelper);
            const ctx = window.SillyTavern?.getContext?.();
            return attachMvuListeners(ctx?.eventSource, ctx?.eventTypes);
        };
        window.__ST_HAS_ACTIVE_TH_GEN__ = () => {
            pruneStale();
            return _activeThGens.size > 0;
        };
        window.__ST_MVU_STOP_GUARD_V906__ = {
            activeMap: _activeThGens,
            hasActive: window.__ST_HAS_ACTIVE_TH_GEN__,
            wrapTavernHelper,
            tryAttach,
        };
            if (!tryAttach()) {
            Promise.resolve().then(() => {
                if (!tryAttach() && /^https?:$/i.test(window.location?.protocol || '')) {
                    // @ts-ignore Runtime SillyTavern root script.js module when deployed under third-party extensions
                    import('../../../../script.js').then((mod) => {
                        attachMvuListeners(mod?.eventSource, mod?.event_types);
                        wrapTavernHelper(/** @type {any} */ (globalThis).TavernHelper);
                    }).catch(() => {});
                }
            });
        }
    } catch {}
}

/**
 * Creates a callback that switches toastr animations off when smooth GPU or ultra-lite mode is active.
 * @param {Record<string, any>} prefs
 * @returns {() => void}
 */
export function createToastrPerfSync(prefs) {
    const origToastrDefaults = { saved: false, showDuration: 300, hideDuration: 1000, showMethod: 'fadeIn', hideMethod: 'fadeOut' };
    return function syncToastrPerfMode() {
        const opts = window.toastr?.options;
        if (!opts) return;
        if (!origToastrDefaults.saved) {
            origToastrDefaults.saved = true;
            origToastrDefaults.showDuration = opts.showDuration ?? 300;
            origToastrDefaults.hideDuration = opts.hideDuration ?? 1000;
            origToastrDefaults.showMethod = opts.showMethod || 'fadeIn';
            origToastrDefaults.hideMethod = opts.hideMethod || 'fadeOut';
        }
        if (prefs.smoothGpuBoost || prefs.ultraLiteMode) {
            opts.showDuration = 0;
            opts.hideDuration = 0;
            opts.showMethod = 'show';
            opts.hideMethod = 'hide';
        } else if (origToastrDefaults.saved) {
            opts.showDuration = origToastrDefaults.showDuration;
            opts.hideDuration = origToastrDefaults.hideDuration;
            opts.showMethod = origToastrDefaults.showMethod;
            opts.hideMethod = origToastrDefaults.hideMethod;
        }
    };
}

/**
 * Guards Popper.js updates on disconnected or hidden popper elements.
 * @returns {void}
 */
export function installHiddenPopperGuard() {
    try {
        /** @type {Window & typeof globalThis & Record<string, any>} */
        const win = window;
        const P = win.Popper;
        if (!P || P.__stHiddenPopperGuardV7 || P.createPopper?.__stHiddenPopperGuardV7) return;
        const origCreate = P.createPopper;
        if (typeof origCreate !== 'function') return;
        /**
         * @this {any}
         * @param {any} reference
         * @param {any} popper
         * @param {Record<string, any>} [options]
         */
        const wrappedCreate = function stGuardedCreatePopper(reference, popper, options = {}) {
            const inst = origCreate.call(this, reference, popper, options);
            if (inst && !inst.__stHiddenWrapped) {
                inst.__stHiddenWrapped = true;
                const isHidden = () => (
                    !popper
                    || !popper.isConnected
                    || popper.hidden === true
                    || popper.style?.display === 'none'
                    || popper.style?.visibility === 'hidden'
                    || popper.classList?.contains?.('hidden') === true
                    || popper.getAttribute?.('aria-hidden') === 'true'
                );
                const origForce = typeof inst.forceUpdate === 'function' ? inst.forceUpdate.bind(inst) : null;
                const origUpd = typeof inst.update === 'function' ? inst.update.bind(inst) : null;
                if (origForce) {
                    inst.forceUpdate = function guardedForceUpdate(...a) {
                        if (isHidden()) return;
                        return origForce(...a);
                    };
                }
                if (origUpd) {
                    inst.update = function guardedUpdate(...a) {
                        if (isHidden()) return Promise.resolve(null);
                        return origUpd(...a);
                    };
                }
            }
            return inst;
        };
        wrappedCreate.__stHiddenPopperGuardV7 = true;
        const propDesc = Object.getOwnPropertyDescriptor(P, 'createPopper');
        if (propDesc && propDesc.writable && !Object.isFrozen(P)) {
            P.createPopper = wrappedCreate;
            return;
        }
        const winDesc = Object.getOwnPropertyDescriptor(window, 'Popper');
        if (!winDesc || winDesc.configurable) {
            const proxied = new Proxy(P, {
                get(target, prop) {
                    if (prop === '__stHiddenPopperGuardV7') return true;
                    if (prop === 'createPopper') return wrappedCreate;
                    const val = Reflect.get(target, prop, target);
                    return typeof val === 'function' ? val.bind(target) : val;
                },
            });
            Object.defineProperty(window, 'Popper', { value: proxied, configurable: true, writable: true, enumerable: true });
        }
    } catch {}
}

/**
 * @param {string} str
 * @returns {string}
 */
export function fastStringFingerprint(str) {
    const len = str.length;
    let h = 2166136261 ^ len;
    const step = Math.max(1, Math.floor(len / 512));
    for (let i = 0; i < len; i += step) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return `s:${len}:${h >>> 0}`;
}

/**
 * @param {Uint8Array} u8
 * @returns {string}
 */
export function fastBytesFingerprint(u8) {
    const len = u8.byteLength;
    let h = 2166136261 ^ len;
    const step = Math.max(1, Math.floor(len / 512));
    for (let i = 0; i < len; i += step) {
        h ^= u8[i];
        h = Math.imul(h, 16777619);
    }
    return `b:${len}:${h >>> 0}`;
}

/**
 * @param {string | Uint8Array | null | undefined} a
 * @param {string | Uint8Array | null | undefined} b
 * @returns {boolean}
 */
export function bodiesEqualExact(a, b) {
    if (a === b) return true;
    if (typeof a === 'string' && typeof b === 'string') return a === b;
    if (a instanceof Uint8Array && b instanceof Uint8Array) {
        if (a.byteLength !== b.byteLength) return false;
        for (let i = 0; i < a.byteLength; i++) {
            if (a[i] !== b[i]) return false;
        }
        return true;
    }
    return false;
}

/**
 * Deduplicates identical rapid POST /api/settings/save requests within a short TTL window.
 * @param {{ prefs: Record<string, any>, stats: Record<string, any>, updateStatsUi?: (() => void) | null, targetWindow?: any }} options
 * @returns {boolean}
 */
export function installSaveSettingsGuard({ prefs, stats, updateStatsUi, targetWindow = globalThis }) {
    const SAVE_GUARD_TTL_MS = 15000;
    /** @type {string | Uint8Array | null} */
    let lastSavedSettingsBody = null;
    let lastSavedSettingsHash = '';
    let lastSavedSettingsAt = 0;
    /** @type {any} */
    let clearSavedTimer = null;
    const pendingRequests = new Map();
    let saveReqSeq = 0;

    const clearLastSaved = () => {
        if (clearSavedTimer) {
            clearTimeout(clearSavedTimer);
            clearSavedTimer = null;
        }
        lastSavedSettingsBody = null;
        lastSavedSettingsHash = '';
        lastSavedSettingsAt = 0;
    };

    if (!targetWindow || typeof targetWindow.fetch !== 'function') return false;
    targetWindow.__ST_V8_TRIM_SAVE_GUARD__ = clearLastSaved;
    const origFetch = targetWindow.fetch;
    /**
     * @this {any}
     * @param {RequestInfo | URL} input
     * @param {RequestInit} [init]
     */
    targetWindow.fetch = function stSpeedBoostFetch(input, init) {
        if (prefs.saveSettingsGuard) {
            const url = typeof input === 'string' ? input : (input instanceof URL ? input.href : (input && typeof input === 'object' && 'url' in input ? String(input.url || '') : ''));
            const method = (init?.method || (input && typeof input === 'object' && 'method' in input ? String(input.method || '') : '') || 'GET').toUpperCase();
            if (method === 'POST' && /(?:^|\/)api\/settings\/st-v8-patch(?:\?|$)/i.test(url)) {
                saveReqSeq++;
                clearLastSaved();
                lastSavedSettingsBody = null;
                pendingRequests.clear();
                return origFetch.apply(this, arguments);
            }
            const rawBody = init?.body;
            const isStr = typeof rawBody === 'string';
            const isBytes = !isStr && (rawBody instanceof Uint8Array || rawBody instanceof ArrayBuffer);
            if (method === 'POST' && /(?:^|\/)api\/settings\/save(?:\?|$)/i.test(url) && (isStr || isBytes)) {
                const bodyVal = isStr ? rawBody : (rawBody instanceof Uint8Array ? rawBody : new Uint8Array(rawBody));
                const fp = isStr ? fastStringFingerprint(/** @type {string} */ (bodyVal)) : fastBytesFingerprint(/** @type {Uint8Array} */ (bodyVal));
                const now = Date.now();
                let isSameInFlight = false;
                for (const pending of pendingRequests.values()) {
                    if (fp === pending.hash && bodiesEqualExact(bodyVal, pending.body)) {
                        isSameInFlight = true;
                        break;
                    }
                }
                const isSameIdle =
                    pendingRequests.size === 0 &&
                    lastSavedSettingsBody !== null &&
                    (now - lastSavedSettingsAt) < SAVE_GUARD_TTL_MS &&
                    fp === lastSavedSettingsHash &&
                    bodiesEqualExact(bodyVal, lastSavedSettingsBody);
                if (isSameInFlight || isSameIdle) {
                    stats.blockedDuplicateSaves++;
                    updateStatsUi?.();
                    return Promise.resolve(new Response('{"result":"ok"}', {
                        status: 200,
                        headers: { 'Content-Type': 'application/json' },
                    }));
                }
                const snapshotBody = isStr ? bodyVal : /** @type {Uint8Array} */ (bodyVal).slice();
                const mySeq = ++saveReqSeq;
                pendingRequests.set(mySeq, { body: snapshotBody, hash: fp });
                clearLastSaved();
                return origFetch.apply(this, arguments).then((resp) => {
                    if (resp && resp.ok && mySeq === saveReqSeq) {
                        clearLastSaved();
                        lastSavedSettingsHash = fp;
                        lastSavedSettingsBody = snapshotBody;
                        lastSavedSettingsAt = Date.now();
                        clearSavedTimer = setTimeout(clearLastSaved, SAVE_GUARD_TTL_MS + 500);
                        if (typeof clearSavedTimer?.unref === 'function') clearSavedTimer.unref();
                    }
                    return resp;
                }).finally(() => {
                    pendingRequests.delete(mySeq);
                });
            }
        }
        return origFetch.apply(this, arguments);
    };
    return true;
}

/**
 * Reduces renderer heap retention on background tab switch and holds an open-ended Web Lock
 * so Chromium avoids aggressively freezing or urgently discarding active SillyTavern sessions.
 * On desktop PCs (>= 8 GB RAM), hot regex/media caches stay warm during short Alt-Tabs and are
 * only trimmed after remaining continuously hidden for `heavyTrimDelayMs` (default 5 min).
 * @param {{
 *   targetWindow?: (Window & typeof globalThis & Record<string, any>) | null,
 *   targetDocument?: Document | null,
 *   heavyTrimDelayMs?: number | null,
 * }} [options]
 */
export function installTabAntiResetGuard({
    targetWindow = typeof window !== 'undefined' ? window : null,
    targetDocument = typeof document !== 'undefined' ? document : null,
    heavyTrimDelayMs = null,
} = {}) {
    if (!targetWindow || !targetDocument) {
        return {
            installed: false,
            destroy() {},
            getStats: () => ({ bgTrims: 0, heavyTrims: 0, heavyTrimCancelled: 0, heavyTrimDelayMs: 0, lockHeld: false }),
        };
    }
    if (targetWindow.__ST_TAB_ANTI_RESET_V1092__) return targetWindow.__ST_TAB_ANTI_RESET_V1092__;

    const nav = targetWindow.navigator || {};
    const ua = String(nav.userAgent || '');
    const isMobile = /Android|webOS|iPhone|iPad|iPod|Mobile/i.test(ua)
        || (String(nav.platform || '') === 'MacIntel' && (Number(nav.maxTouchPoints) || 0) > 1);
    const rawMem = nav.deviceMemory;
    const devMem = (rawMem === undefined || rawMem === null) ? NaN : Number(rawMem);
    const isHighRamDesktop = !isMobile && (!Number.isFinite(devMem) || devMem <= 0 || devMem >= 8);
    const effectiveHeavyDelayMs = typeof heavyTrimDelayMs === 'number' && Number.isFinite(heavyTrimDelayMs)
        ? Math.max(0, heavyTrimDelayMs)
        : (isHighRamDesktop ? 5 * 60 * 1000 : 0);

    const stats = {
        bgTrims: 0,
        heavyTrims: 0,
        heavyTrimCancelled: 0,
        heavyTrimDelayMs: effectiveHeavyDelayMs,
        lockHeld: false,
    };
    /** @type {((value?: any) => void) | null} */
    let lockRelease = null;
    /** @type {any} */
    let heavyTrimTimer = null;
    let destroyed = false;

    const clearHeavyTimer = (countCancel = false) => {
        if (heavyTrimTimer) {
            clearTimeout(heavyTrimTimer);
            heavyTrimTimer = null;
            if (countCancel) stats.heavyTrimCancelled++;
        }
    };

    const runHeavyTrims = () => {
        heavyTrimTimer = null;
        if (destroyed || targetDocument.visibilityState !== 'hidden') return;
        try { globalThis.__ST_V8_TRIM_SETTINGS_CACHE__?.(); } catch {}
        try { globalThis.__ST_V9_TRIM_PROMPT_MEMO__?.(); } catch {}
        try { globalThis.__ST_V8_TRIM_MEDIA_LRU__?.(); } catch {}
        stats.heavyTrims++;
    };

    const releaseLock = () => {
        clearHeavyTimer(false);
        if (lockRelease) {
            try { lockRelease(); } catch {}
            lockRelease = null;
            stats.lockHeld = false;
        }
    };

    try {
        const locks = targetWindow.navigator?.locks;
        if (locks && typeof locks.request === 'function') {
            locks.request('st_lagfix_tab_keepalive', { ifAvailable: true }, (lock) => {
                if (!lock || destroyed) return;
                stats.lockHeld = true;
                return new Promise((resolve) => {
                    lockRelease = resolve;
                });
            }).catch(() => {});
        }
    } catch {}

    const multiTabSync = installMultiTabSync({
        targetWindow,
        targetDocument,
        bindLifecycle: false,
    });

    const onPageHide = () => {
        releaseLock();
        try { multiTabSync.onPageHide(); } catch {}
    };

    /** @param {any} ev */
    const onPageShow = (ev) => {
        try { multiTabSync.onPageShow(ev); } catch {}
    };

    const onVisibility = () => {
        if (targetDocument.visibilityState !== 'hidden') {
            clearHeavyTimer(true);
            try { multiTabSync.onVisibilityChange(); } catch {}
            return;
        }
        try { targetWindow.__ST_V8_TRIM_SAVE_GUARD__?.(); } catch {}
        stats.bgTrims++;
        if (effectiveHeavyDelayMs <= 0) {
            runHeavyTrims();
        } else {
            clearHeavyTimer(false);
            heavyTrimTimer = setTimeout(runHeavyTrims, effectiveHeavyDelayMs);
            if (typeof heavyTrimTimer?.unref === 'function') heavyTrimTimer.unref();
        }
    };

    targetDocument.addEventListener('visibilitychange', onVisibility);
    targetWindow.addEventListener('pagehide', onPageHide);
    targetWindow.addEventListener('pageshow', onPageShow);
    targetWindow.addEventListener('beforeunload', releaseLock);

    const api = {
        installed: true,
        multiTabSync,
        getStats: () => ({ ...stats }),
        destroy() {
            destroyed = true;
            clearHeavyTimer(false);
            targetDocument.removeEventListener('visibilitychange', onVisibility);
            targetWindow.removeEventListener('pagehide', onPageHide);
            targetWindow.removeEventListener('pageshow', onPageShow);
            targetWindow.removeEventListener('beforeunload', releaseLock);
            releaseLock();
            try { multiTabSync.destroy(); } catch {}
            if (targetWindow.__ST_TAB_ANTI_RESET_V1092__ === api) {
                delete targetWindow.__ST_TAB_ANTI_RESET_V1092__;
            }
        },
    };
    targetWindow.__ST_TAB_ANTI_RESET_V1092__ = api;
    return api;
}

/**
 * Allows free aspect-ratio avatar cropping without forcing resize when enabled.
 * @param {Record<string, any>} prefs
 * @returns {void}
 */
export function installFreeCropHook(prefs) {
    const jq = globalThis.window?.jQuery || globalThis.window?.$;
    if (!jq || !jq.fn || typeof jq.fn.cropper !== 'function' || jq.fn.cropper.__stFreeCropWrapped) return;
    const origCropper = jq.fn.cropper;
    /**
     * @this {any}
     * @param {any} [option]
     * @param {...any} rest
     */
    const wrappedCropper = function stSpeedBoostCropper(option, ...rest) {
        if (prefs.freeCropAvatar && option && typeof option === 'object') {
            const nextOpt = { ...option, aspectRatio: NaN };
            const origCropCb = option.crop;
            /**
             * @this {any}
             * @param {any} event
             */
            nextOpt.crop = function stFreeCropCb(event) {
                const ret = typeof origCropCb === 'function' ? origCropCb.apply(this, arguments) : undefined;
                if (event && event.detail) {
                    event.detail.want_resize = false;
                }
                return ret;
            };
            return origCropper.call(this, nextOpt, ...rest);
        }
        return origCropper.apply(this, arguments);
    };
    wrappedCropper.__stFreeCropWrapped = true;
    wrappedCropper.noConflict = origCropper.noConflict;
    wrappedCropper.setDefaults = origCropper.setDefaults;
    jq.fn.cropper = wrappedCropper;
}

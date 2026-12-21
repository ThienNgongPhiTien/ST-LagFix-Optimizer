export * from './diagnostics-telemetry.js';

export function installStyleNoopGuard() {
    try {
        if (!window.__ST_STYLE_NOOP_GUARD__ && typeof HTMLStyleElement !== 'undefined') {
            window.__ST_STYLE_NOOP_GUARD__ = true;
            const descTc = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent');
            if (descTc && typeof descTc.get === 'function' && typeof descTc.set === 'function') {
                Object.defineProperty(HTMLStyleElement.prototype, 'textContent', {
                    configurable: true,
                    enumerable: descTc.enumerable ?? true,
                    get() { return descTc.get.call(this); },
                    set(val) {
                        if (this.isConnected && typeof val === 'string' && descTc.get.call(this) === val) return;
                        return descTc.set.call(this, val);
                    },
                });
            }
            const descIh = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
            if (descIh && typeof descIh.get === 'function' && typeof descIh.set === 'function') {
                Object.defineProperty(HTMLStyleElement.prototype, 'innerHTML', {
                    configurable: true,
                    enumerable: descIh.enumerable ?? true,
                    get() { return descIh.get.call(this); },
                    set(val) {
                        if (this.isConnected && typeof val === 'string' && descIh.get.call(this) === val) return;
                        return descIh.set.call(this, val);
                    },
                });
            }
        }
    } catch {}
}

const WORLDBOOK_LOG_PREFIX = '[WorldBook] Processed globalLore and charLore entries';
const WORLDBOOK_MAX_LOG_CHARS = 50000;
const GENERIC_MAX_LOG_CHARS = 262144;
const GENERIC_LOG_PREVIEW_CHARS = 240;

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

    const wrapFn = (fn) => {
        if (typeof fn !== 'function') return fn;
        if (fn.__stConsoleShieldV115) return fn;
        shieldStats.wrapCount++;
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
                        delete targetConsole.log;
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

export function installThirdPartyRuntimeGuards(prefs = null) {
    try {
        if (window.__ST_SB_3P_GUARDS_V905__) return;
        window.__ST_SB_3P_GUARDS_V905__ = true;

        installConsoleLogShield({ targetConsole: console, targetWindow: window, prefs });

        // _stDnaObsFixV905: filter & debounce st-chatu8-dna's global DOM observer in runtime
        if (typeof window.MutationObserver === 'function') {
            const OrigMO = window.MutationObserver;
            const fnToStr = Function.prototype.toString;
            const hasBubbleNode = (n) => {
                if (!(n instanceof Element)) return false;
                return n.classList.contains('st-chatu8-click-trigger-bubble') || (n.childElementCount > 0 && !!n.querySelector('.st-chatu8-click-trigger-bubble'));
            };
            const GuardedMO = function MutationObserver(cb, ...rest) {
                let wrappedCb = cb;
                if (typeof cb === 'function') {
                    let src = '';
                    try { src = fnToStr.call(cb); } catch {}
                    if (src.includes('st-chatu8-click-trigger-bubble') && src.includes('ensureClickTriggerDnaButton')) {
                        let timer = 0;
                        wrappedCb = function (mutations, observer) {
                            let found = false;
                            for (let i = 0; i < mutations.length && !found; i++) {
                                const added = mutations[i].addedNodes;
                                for (let j = 0; j < added.length; j++) {
                                    if (hasBubbleNode(added[j])) { found = true; break; }
                                }
                            }
                            if (!found) return;
                            if (timer) clearTimeout(timer);
                            timer = setTimeout(() => {
                                timer = 0;
                                cb.call(this, mutations, observer);
                            }, 120);
                        };
                    }
                }
                return new OrigMO(wrappedCb, ...rest);
            };
            GuardedMO.prototype = OrigMO.prototype;
            try { Object.setPrototypeOf(GuardedMO, OrigMO); } catch {}
            window.MutationObserver = GuardedMO;
        }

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
            evSrc.on('global_TavernHelper_initialized', () => wrapTavernHelper(globalThis.TavernHelper));
            evSrc.on(readyEvt, () => wrapTavernHelper(globalThis.TavernHelper));
            return true;
        };
        const tryAttach = () => {
            wrapTavernHelper(globalThis.TavernHelper);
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
                    import('../../../../script.js').then((mod) => {
                        attachMvuListeners(mod?.eventSource, mod?.event_types);
                        wrapTavernHelper(globalThis.TavernHelper);
                    }).catch(() => {});
                }
            });
        }
    } catch {}
}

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

export function installHiddenPopperGuard() {
    try {
        const P = window.Popper;
        if (!P || P.__stHiddenPopperGuardV7 || P.createPopper?.__stHiddenPopperGuardV7) return;
        const origCreate = P.createPopper;
        if (typeof origCreate !== 'function') return;
        const wrappedCreate = function stGuardedCreatePopper(reference, popper, options = {}) {
            const opts = options ? { ...options } : {};
            const mods = Array.isArray(opts.modifiers) ? [...opts.modifiers] : [];
            if (!mods.some(m => m && m.name === 'eventListeners')) {
                mods.push({ name: 'eventListeners', options: { scroll: false, resize: false } });
            }
            opts.modifiers = mods;
            const inst = origCreate.call(this, reference, popper, opts);
            if (inst && !inst.__stHiddenWrapped) {
                inst.__stHiddenWrapped = true;
                const isHidden = () => !popper || !popper.isConnected || popper.style?.display === 'none' || popper.getClientRects().length === 0;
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

export function installSaveSettingsGuard({ prefs, stats, updateStatsUi, targetWindow = globalThis }) {
    const SAVE_GUARD_TTL_MS = 15000;
    let lastSavedSettingsBody = null;
    let lastSavedSettingsHash = '';
    let lastSavedSettingsAt = 0;
    let clearSavedTimer = null;
    let inFlightCount = 0;
    let inFlightSettingsBody = null;
    let inFlightSettingsHash = '';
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
    targetWindow.fetch = function stSpeedBoostFetch(input, init) {
        if (prefs.saveSettingsGuard) {
            const url = typeof input === 'string' ? input : (input?.url || '');
            const method = (init?.method || (typeof input === 'object' && input?.method) || 'GET').toUpperCase();
            if (method === 'POST' && /(?:^|\/)api\/settings\/st-v8-patch(?:\?|$)/i.test(url)) {
                saveReqSeq++;
                clearLastSaved();
                lastSavedSettingsBody = null;
                inFlightSettingsBody = null;
                inFlightSettingsHash = '';
                return origFetch.apply(this, arguments);
            }
            const rawBody = init?.body;
            const isStr = typeof rawBody === 'string';
            const isBytes = !isStr && (rawBody instanceof Uint8Array || rawBody instanceof ArrayBuffer);
            if (method === 'POST' && /(?:^|\/)api\/settings\/save(?:\?|$)/i.test(url) && (isStr || isBytes)) {
                const bodyVal = isStr ? rawBody : (rawBody instanceof Uint8Array ? rawBody : new Uint8Array(rawBody));
                const fp = isStr ? fastStringFingerprint(bodyVal) : fastBytesFingerprint(bodyVal);
                const now = Date.now();
                const isSameInFlight =
                    inFlightCount > 0 &&
                    inFlightSettingsBody !== null &&
                    fp === inFlightSettingsHash &&
                    bodiesEqualExact(bodyVal, inFlightSettingsBody);
                const isSameIdle =
                    inFlightCount === 0 &&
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
                const snapshotBody = isStr ? bodyVal : bodyVal.slice();
                const mySeq = ++saveReqSeq;
                inFlightCount++;
                inFlightSettingsBody = snapshotBody;
                inFlightSettingsHash = fp;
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
                    inFlightCount = Math.max(0, inFlightCount - 1);
                    if (inFlightCount === 0) {
                        inFlightSettingsBody = null;
                        inFlightSettingsHash = '';
                    }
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
    const isMobile = /Android|webOS|iPhone|iPad|iPod|Mobile/i.test(ua);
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
    let lockRelease = null;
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

    const onVisibility = () => {
        if (targetDocument.visibilityState !== 'hidden') {
            clearHeavyTimer(true);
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
    targetWindow.addEventListener('pagehide', releaseLock);
    targetWindow.addEventListener('beforeunload', releaseLock);

    const api = {
        installed: true,
        getStats: () => ({ ...stats }),
        destroy() {
            destroyed = true;
            clearHeavyTimer(false);
            targetDocument.removeEventListener('visibilitychange', onVisibility);
            targetWindow.removeEventListener('pagehide', releaseLock);
            targetWindow.removeEventListener('beforeunload', releaseLock);
            releaseLock();
            if (targetWindow.__ST_TAB_ANTI_RESET_V1092__ === api) {
                delete targetWindow.__ST_TAB_ANTI_RESET_V1092__;
            }
        },
    };
    targetWindow.__ST_TAB_ANTI_RESET_V1092__ = api;
    return api;
}

export function installFreeCropHook(prefs) {
    const jq = globalThis.window?.jQuery || globalThis.window?.$;
    if (!jq || !jq.fn || typeof jq.fn.cropper !== 'function' || jq.fn.cropper.__stFreeCropWrapped) return;
    const origCropper = jq.fn.cropper;
    const wrappedCropper = function stSpeedBoostCropper(option, ...rest) {
        if (prefs.freeCropAvatar && option && typeof option === 'object') {
            const nextOpt = { ...option, aspectRatio: NaN };
            const origCropCb = option.crop;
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

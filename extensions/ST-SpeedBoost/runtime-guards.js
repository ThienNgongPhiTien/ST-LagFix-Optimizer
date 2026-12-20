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

export function installTabRamWarning({
    targetWindow = globalThis.window,
    targetDocument = globalThis.document,
    prefs = null,
    pollIntervalMs = 15000,
    cooldownMs = 180000,
} = {}) {
    if (targetWindow?.__ST_TAB_RAM_GUARD__?.installed) {
        return targetWindow.__ST_TAB_RAM_GUARD__;
    }
    const readMemory = () => {
        const mem = targetWindow?.performance?.memory;
        if (!mem || !Number.isFinite(mem.usedJSHeapSize) || !Number.isFinite(mem.jsHeapSizeLimit) || mem.jsHeapSizeLimit <= 0) {
            return null;
        }
        const usedMB = +(mem.usedJSHeapSize / 1048576).toFixed(1);
        const limitMB = +(mem.jsHeapSizeLimit / 1048576).toFixed(1);
        const pct = +((usedMB / limitMB) * 100).toFixed(1);
        const warnThresholdMB = limitMB >= 1500
            ? Math.min(2600, Math.round(limitMB * 0.65))
            : Math.max(256, Math.round(limitMB * 0.8));
        return { supported: true, usedMB, limitMB, pct, warnThresholdMB, isHigh: usedMB >= warnThresholdMB };
    };

    const supported = Boolean(readMemory());
    let lastWarnAt = 0;
    let warnCount = 0;
    let armed = true;

    const showWarning = (snap) => {
        const msg = `Tab SillyTavern đang dùng ${Math.round(snap.usedMB)}/${Math.round(snap.limitMB)} MB (${snap.pct}%) — sắp chạm trần bộ nhớ trình duyệt! Hãy lưu chat rồi bấm F5 nhẹ để tránh lỗi Out of Memory.`;
        if (typeof targetWindow?.toastr?.warning === 'function') {
            targetWindow.toastr.warning(msg, 'ST-SpeedBoost • Cảnh báo RAM Tab', {
                timeOut: 12000,
                extendedTimeOut: 4000,
                preventDuplicates: true,
            });
            return 'toastr';
        }
        const doc = targetDocument;
        if (!doc?.body || typeof doc.createElement !== 'function') return 'none';
        let banner = doc.getElementById('st_sb_ram_warn_banner');
        if (!banner) {
            banner = doc.createElement('div');
            banner.id = 'st_sb_ram_warn_banner';
            banner.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:2147483000;max-width:360px;padding:10px 12px;border-radius:10px;background:#1e1b2e;border:1px solid #f59e0b;color:#fde68a;font-size:12.5px;line-height:1.45;box-shadow:0 8px 24px rgba(0,0,0,0.45);';
            const closeBtn = doc.createElement('button');
            closeBtn.type = 'button';
            closeBtn.textContent = 'Đã hiểu';
            closeBtn.style.cssText = 'margin-top:6px;padding:3px 9px;border-radius:6px;border:1px solid rgba(253,230,138,0.45);background:transparent;color:#fde68a;cursor:pointer;font-size:11.5px;';
            closeBtn.addEventListener('click', () => banner?.remove?.());
            const textEl = doc.createElement('div');
            textEl.id = 'st_sb_ram_warn_text';
            banner.appendChild(textEl);
            banner.appendChild(closeBtn);
            doc.body.appendChild(banner);
        }
        const textNode = doc.getElementById('st_sb_ram_warn_text');
        if (textNode) textNode.textContent = `⚠️ ${msg}`;
        return 'banner';
    };

    const checkNow = ({ forceNotify = false } = {}) => {
        if (prefs && prefs.tabRamWarn === false) return { supported, skipped: 'disabled' };
        const snap = readMemory();
        if (!snap) return { supported: false };
        if (snap.usedMB < snap.warnThresholdMB * 0.85) {
            armed = true;
        }
        const now = Date.now();
        let notified = false;
        let channel = 'none';
        if (snap.isHigh && (forceNotify || (armed && (now - lastWarnAt) >= cooldownMs))) {
            lastWarnAt = now;
            warnCount++;
            armed = false;
            notified = true;
            channel = showWarning(snap);
        }
        return { ...snap, notified, channel, warnCount };
    };

    const timer = (supported && pollIntervalMs > 0)
        ? targetWindow.setInterval(() => {
            if (targetDocument?.hidden || globalThis.__ST_STREAM_ACTIVE__ === true) return;
            checkNow();
        }, pollIntervalMs)
        : null;
    timer?.unref?.();

    const api = {
        installed: true,
        supported,
        checkNow,
        getState: () => ({ supported, warnCount, lastWarnAt, armed, enabled: !prefs || prefs.tabRamWarn !== false, snapshot: readMemory() }),
        destroy() {
            if (timer !== null) targetWindow?.clearInterval?.(timer);
            try { targetDocument?.getElementById?.('st_sb_ram_warn_banner')?.remove?.(); } catch {}
            if (targetWindow && targetWindow.__ST_TAB_RAM_GUARD__ === api) {
                delete targetWindow.__ST_TAB_RAM_GUARD__;
            }
        },
    };
    if (targetWindow) {
        targetWindow.__ST_TAB_RAM_GUARD__ = api;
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

export function createPerfHudController(prefs) {
    let _perfHudEl = null;
    let _perfHudRaf = 0;
    let _perfHudTimer = null;
    let _perfHudLtObs = null;

    function syncPerfHud() {
        if (!prefs.perfHud) {
            if (_perfHudRaf) { cancelAnimationFrame(_perfHudRaf); _perfHudRaf = 0; }
            if (_perfHudTimer) { clearInterval(_perfHudTimer); _perfHudTimer = null; }
            if (_perfHudLtObs) { try { _perfHudLtObs.disconnect(); } catch {} _perfHudLtObs = null; }
            if (_perfHudEl) { _perfHudEl.remove(); _perfHudEl = null; }
            return;
        }
        if (_perfHudEl || !document.body) return;
        const el = document.createElement('div');
        el.id = 'st-v9-perf-hud';
        el.style.cssText = 'position:fixed;right:10px;bottom:10px;z-index:2147483000;background:rgba(15,23,42,0.88);color:#e2e8f0;border:1px solid rgba(56,189,248,0.45);border-radius:8px;padding:6px 9px;font:11.5px/1.4 monospace;pointer-events:none;box-shadow:0 4px 12px rgba(0,0,0,0.4);';
        el.textContent = 'ST v9 HUD initializing...';
        document.body.appendChild(el);
        _perfHudEl = el;

        let frames = 0;
        let maxLt = 0;
        if (typeof PerformanceObserver !== 'undefined') {
            try {
                _perfHudLtObs = new PerformanceObserver((list) => {
                    for (const e of list.getEntries()) {
                        if (e.duration > maxLt) maxLt = Math.round(e.duration);
                    }
                });
                _perfHudLtObs.observe({ entryTypes: ['longtask'] });
            } catch {}
        }
        const tick = () => {
            frames++;
            _perfHudRaf = requestAnimationFrame(tick);
        };
        _perfHudRaf = requestAnimationFrame(tick);
        _perfHudTimer = setInterval(() => {
            if (!_perfHudEl) return;
            const fps = frames;
            frames = 0;
            const ltShow = maxLt;
            maxLt = 0;
            const domCount = document.getElementsByTagName('*').length;
            const heap = performance?.memory?.usedJSHeapSize ? (performance.memory.usedJSHeapSize / 1048576).toFixed(0) + 'MB' : 'n/a';
            const tel = window.__ST_V9_TELEMETRY__ || {};
            _perfHudEl.textContent = `FPS:${fps} | LT:${ltShow}ms | DOM:${domCount} | Heap:${heap} | CDN:${tel.cdnHits || 0}/${tel.cdnDedups || 0} | Ab:${tel.abortedSwitches || 0}`;
        }, 1000);
    }

    return { syncPerfHud };
}

/**
 * Lightweight telemetry bridge posting numeric-only FPS/boot/DOM/Heap snapshots to st-lagfix-server plugin.
 */
export function createTelemetryReporter({
    stats = {},
    toolVersion = '11.5.0',
    intervalMs = 300000,
    maxSamples = 6,
    initialDelayMs = 8000,
} = {}) {
    let disabled = false;
    let started = false;
    let intervalId = null;
    let initTimerId = null;
    let maxLtSinceLast = 0;
    let ltObs = null;
    let samplesSent = 0;

    const stopReporting = () => {
        disabled = true;
        if (initTimerId) {
            clearTimeout(initTimerId);
            initTimerId = null;
        }
        if (intervalId) {
            clearInterval(intervalId);
            intervalId = null;
        }
        if (ltObs) {
            try { ltObs.disconnect(); } catch {}
            ltObs = null;
        }
    };

    if (typeof PerformanceObserver !== 'undefined') {
        try {
            ltObs = new PerformanceObserver((list) => {
                for (const e of list.getEntries()) {
                    if (e.duration > maxLtSinceLast) maxLtSinceLast = Math.round(e.duration);
                }
            });
            ltObs.observe({ entryTypes: ['longtask'] });
        } catch {}
    }

    const measureFrameMetrics = () => new Promise((resolve) => {
        const doc = typeof document !== 'undefined' ? document : null;
        if (typeof requestAnimationFrame !== 'function' || doc?.hidden) {
            resolve({ avgFps: null, p95FrameMs: null });
            return;
        }
        let settled = false;
        let frames = 0;
        const deltas = [];
        let rafId = null;
        let hardTimer = null;
        const onVis = () => {
            if (doc?.hidden) finish({ avgFps: null, p95FrameMs: null });
        };
        const finish = (val) => {
            if (settled) return;
            settled = true;
            if (hardTimer) {
                clearTimeout(hardTimer);
                hardTimer = null;
            }
            if (rafId !== null && typeof cancelAnimationFrame === 'function') {
                try { cancelAnimationFrame(rafId); } catch {}
                rafId = null;
            }
            if (doc && typeof doc.removeEventListener === 'function') {
                try { doc.removeEventListener('visibilitychange', onVis); } catch {}
            }
            resolve(val);
        };
        if (doc && typeof doc.addEventListener === 'function') {
            try { doc.addEventListener('visibilitychange', onVis); } catch {}
        }
        hardTimer = setTimeout(() => finish({ avgFps: null, p95FrameMs: null }), 1200);
        if (typeof hardTimer?.unref === 'function') hardTimer.unref();
        const t0 = performance.now();
        let prevTs = t0;
        const step = () => {
            if (settled) return;
            if (doc?.hidden) {
                finish({ avgFps: null, p95FrameMs: null });
                return;
            }
            const now = performance.now();
            if (frames > 0) deltas.push(Math.max(0, now - prevTs));
            prevTs = now;
            frames++;
            const elapsed = now - t0;
            if (elapsed >= 500) {
                deltas.sort((a, b) => a - b);
                const p95FrameMs = deltas.length
                    ? +deltas[Math.min(deltas.length - 1, Math.floor(deltas.length * 0.95))].toFixed(1)
                    : null;
                finish({
                    avgFps: +((frames * 1000) / Math.max(1, elapsed)).toFixed(1),
                    p95FrameMs,
                });
                return;
            }
            rafId = requestAnimationFrame(step);
        };
        rafId = requestAnimationFrame(step);
    });

    async function sendOnce() {
        if (disabled || typeof fetch !== 'function') return false;
        if (typeof document !== 'undefined' && document?.hidden) return false;
        if (samplesSent >= maxSamples) {
            stopReporting();
            return false;
        }
        try {
            const { avgFps, p95FrameMs } = await measureFrameMetrics();
            if (disabled) return false;
            const nav = typeof performance?.getEntriesByType === 'function'
                ? performance.getEntriesByType('navigation')?.[0]
                : null;
            const bootMs = nav && nav.loadEventEnd > 0
                ? Math.round(nav.loadEventEnd - nav.startTime)
                : null;
            const appReadyMs = nav && nav.domContentLoadedEventEnd > 0
                ? Math.round(nav.domContentLoadedEventEnd - nav.startTime)
                : null;
            const domNodes = typeof document?.getElementsByTagName === 'function'
                ? document.getElementsByTagName('*').length
                : null;
            const hasChatMes = typeof document?.querySelector === 'function'
                ? Boolean(document.querySelector('#chat .mes'))
                : false;
            const surface = hasChatMes ? 'chat' : 'home';
            const jsHeapMB = performance?.memory?.usedJSHeapSize
                ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1)
                : null;
            const winObj = typeof window !== 'undefined' ? window : null;
            const tel = winObj?.__ST_V9_TELEMETRY__ || {};
            const baseHeaders = typeof winObj?.SillyTavern?.getContext === 'function'
                ? (winObj.SillyTavern.getContext()?.getRequestHeaders?.() || {})
                : (typeof winObj?.getRequestHeaders === 'function' ? winObj.getRequestHeaders() : {});
            const headers = { ...baseHeaders, 'Content-Type': 'application/json' };
            const payload = {
                surface,
                bootMs,
                appReadyMs,
                avgFps,
                p95FrameMs,
                maxLongTaskMs: maxLtSinceLast,
                domNodes,
                jsHeapMB,
                cdnHits: Number(tel.cdnHits) || 0,
                cdnDedups: Number(tel.cdnDedups) || 0,
                abortedSwitches: Number(tel.abortedSwitches) || 0,
                blockedDupSaves: Number(stats?.blockedDuplicateSaves) || 0,
                toolVersion,
                timestamp: Date.now(),
            };
            maxLtSinceLast = 0;
            const res = await fetch('/api/plugins/st-lagfix-server/telemetry', {
                method: 'POST',
                headers,
                body: JSON.stringify(payload),
            });
            if (res && res.status === 404) {
                stopReporting();
                return false;
            }
            if (res && res.ok) {
                samplesSent++;
                if (samplesSent >= maxSamples) stopReporting();
                return true;
            }
            return false;
        } catch {
            return false;
        }
    }

    function schedule() {
        if (started || disabled) return;
        started = true;
        initTimerId = setTimeout(() => {
            initTimerId = null;
            if (!document?.hidden) void sendOnce();
        }, initialDelayMs);
        if (typeof initTimerId?.unref === 'function') initTimerId.unref();
        intervalId = setInterval(() => {
            if (!document?.hidden) void sendOnce();
        }, intervalMs);
        if (typeof intervalId?.unref === 'function') intervalId.unref();
    }

    return { sendOnce, schedule, destroy: stopReporting };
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

export function classifyTabResetEvent({
    wasDiscarded = false,
    navType = 'unknown',
    prevRecord = null,
    now = Date.now(),
} = {}) {
    if (wasDiscarded) {
        const hiddenSec = prevRecord?.hiddenAt ? Math.max(0, Math.round((now - prevRecord.hiddenAt) / 1000)) : null;
        return {
            wasReset: true,
            reasonCode: 'chrome_discard',
            titleVi: 'Chrome tự thu hồi / đóng băng tab khi bạn chuyển cửa sổ',
            detailVi: `Trình duyệt báo document.wasDiscarded = true${hiddenSec !== null ? ` (ẩn ${hiddenSec}s)` : ''} — đây là cơ chế trình duyệt giải phóng RAM, không phải lỗi SillyTavern tự F5.`,
        };
    }
    const recentPrev = Boolean(prevRecord && Number.isFinite(prevRecord.ts) && (now - prevRecord.ts) < 30 * 60 * 1000);
    if (recentPrev && !prevRecord.hadPagehide && !prevRecord.hadBeforeUnload && navType !== 'reload') {
        const hiddenSec = prevRecord.hiddenAt ? Math.max(0, Math.round((now - prevRecord.hiddenAt) / 1000)) : null;
        const heapTxt = prevRecord.heapMB ? `${prevRecord.heapMB} MB` : 'không rõ';
        return {
            wasReset: true,
            reasonCode: 'renderer_crash',
            titleVi: 'Tiến trình tab Chrome bị sập đột ngột rồi tự tải lại',
            detailVi: `Tab tắt ngang không qua sự kiện đóng bình thường (Heap trước khi mất: ${heapTxt}${hiddenSec !== null ? `, ẩn ${hiddenSec}s` : ''}, v9Compat=${prevRecord.v9CompatMode ? 'ON' : 'OFF'}).`,
        };
    }
    if (navType === 'reload' && prevRecord?.hiddenAt) {
        const hiddenSec = Math.max(0, Math.round((now - prevRecord.hiddenAt) / 1000));
        return {
            wasReset: true,
            reasonCode: 'browser_or_ext_reload',
            titleVi: 'Tab bị tải lại kiểu F5 / Reload sau khi rời khỏi trang',
            detailVi: `navigationType = reload (ẩn ~${hiddenSec}s trước đó, pagehide=${Boolean(prevRecord.hadPagehide)}). Có thể do người dùng, extension trình duyệt hoặc một script khác gọi reload.`,
        };
    }
    return {
        wasReset: false,
        reasonCode: 'normal_load',
        titleVi: 'Khởi động bình thường (chưa phát hiện tự reset)',
        detailVi: `navType=${navType}, wasDiscarded=false.`,
    };
}

/**
 * Black-box forensic tracker recording tab discard/crash/reload signals across Alt-Tab resets.
 */
export function installTabResetForensics({
    targetWindow = typeof window !== 'undefined' ? window : null,
    targetDocument = typeof document !== 'undefined' ? document : null,
    storageKey = 'st_sb_tab_forensics_v1',
    v9CompatMode = false,
} = {}) {
    if (!targetWindow || !targetDocument) {
        return {
            installed: false,
            getReport: () => ({ reasonCode: 'unavailable', wasReset: false, titleVi: 'Không khả dụng', detailVi: '' }),
            clearReport() {},
            setV9CompatMode() {},
            formatDiagnosticLine: () => 'unavailable',
            destroy() {},
        };
    }
    if (targetWindow.__ST_TAB_RESET_FORENSICS__) return targetWindow.__ST_TAB_RESET_FORENSICS__;

    const readJson = (store) => {
        try {
            const raw = store?.getItem?.(storageKey);
            return raw ? JSON.parse(raw) : null;
        } catch {
            return null;
        }
    };
    const writeJson = (store, obj) => {
        try {
            store?.setItem?.(storageKey, JSON.stringify(obj));
        } catch {}
    };
    const getHeapMB = () => {
        try {
            const u = targetWindow.performance?.memory?.usedJSHeapSize;
            return Number.isFinite(u) && u > 0 ? Math.round(u / 1048576) : null;
        } catch {
            return null;
        }
    };

    const sessStore = (() => { try { return targetWindow.sessionStorage; } catch { return null; } })();
    const locStore = (() => { try { return targetWindow.localStorage; } catch { return null; } })();

    const wasDiscarded = Boolean(targetDocument.wasDiscarded);
    const navType = (() => {
        try {
            return targetWindow.performance?.getEntriesByType?.('navigation')?.[0]?.type || 'unknown';
        } catch {
            return 'unknown';
        }
    })();

    const prevRecord = readJson(sessStore) || readJson(locStore);
    const now = Date.now();
    const initialReport = {
        ...classifyTabResetEvent({ wasDiscarded, navType, prevRecord, now }),
        capturedAt: now,
        wasDiscarded,
        navType,
        prevHeapMB: prevRecord?.heapMB ?? null,
        currentHeapMB: getHeapMB(),
        v9CompatMode: Boolean(v9CompatMode),
    };

    const sessionState = {
        ts: now,
        hiddenAt: targetDocument.visibilityState === 'hidden' ? now : null,
        hadPagehide: false,
        hadBeforeUnload: false,
        heapMB: initialReport.currentHeapMB,
        v9CompatMode: Boolean(v9CompatMode),
    };

    const persistState = () => {
        sessionState.ts = Date.now();
        sessionState.heapMB = getHeapMB() ?? sessionState.heapMB;
        writeJson(sessStore, sessionState);
        writeJson(locStore, sessionState);
    };
    persistState();

    const onVisibility = () => {
        if (targetDocument.visibilityState === 'hidden') {
            sessionState.hiddenAt = Date.now();
        } else {
            sessionState.hiddenAt = null;
        }
        persistState();
    };
    const onPagehide = () => {
        sessionState.hadPagehide = true;
        persistState();
    };
    const onBeforeUnload = () => {
        sessionState.hadBeforeUnload = true;
        persistState();
    };

    targetDocument.addEventListener('visibilitychange', onVisibility);
    targetWindow.addEventListener('pagehide', onPagehide);
    targetWindow.addEventListener('beforeunload', onBeforeUnload);

    let activeReport = initialReport;
    const api = {
        installed: true,
        setV9CompatMode(flag) {
            sessionState.v9CompatMode = Boolean(flag);
            persistState();
        },
        getReport() {
            return {
                ...activeReport,
                currentHeapMB: getHeapMB(),
                v9CompatMode: Boolean(sessionState.v9CompatMode),
            };
        },
        clearReport() {
            activeReport = {
                wasReset: false,
                reasonCode: 'normal_load',
                titleVi: 'Đã xóa cảnh báo reset cũ',
                detailVi: 'Đang theo dõi phiên hiện tại.',
                capturedAt: Date.now(),
                wasDiscarded: false,
                navType,
                prevHeapMB: null,
                currentHeapMB: getHeapMB(),
                v9CompatMode: Boolean(sessionState.v9CompatMode),
            };
        },
        formatDiagnosticLine() {
            const r = this.getReport();
            return `[ST-TabForensics] reason=${r.reasonCode} wasDiscarded=${r.wasDiscarded} nav=${r.navType} prevHeapMB=${r.prevHeapMB ?? 'n/a'} curHeapMB=${r.currentHeapMB ?? 'n/a'} v9Compat=${Boolean(sessionState.v9CompatMode)}`;
        },
        destroy() {
            targetDocument.removeEventListener('visibilitychange', onVisibility);
            targetWindow.removeEventListener('pagehide', onPagehide);
            targetWindow.removeEventListener('beforeunload', onBeforeUnload);
            if (targetWindow.__ST_TAB_RESET_FORENSICS__ === api) {
                delete targetWindow.__ST_TAB_RESET_FORENSICS__;
            }
        },
    };
    targetWindow.__ST_TAB_RESET_FORENSICS__ = api;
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

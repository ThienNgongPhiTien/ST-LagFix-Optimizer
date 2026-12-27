// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// ST-LagProfiler v1.5.2 (Integrated module inside unified ST-SpeedBoost & LagLog)
// Author: Thiên Ngỗng Phi Tiên (ST-LagFix Optimizer)
// Privacy-safe: NEVER records chat text, prompts, lorebook text, or secrets/API keys.

export const LAGLOG_STORAGE_KEY = 'st_sb_laglog_session_v1';
const LAGLOG_PERSIST_TTL_MS = 24 * 60 * 60 * 1000;
const LAGLOG_PERSIST_MAX_CHARS = 220 * 1024;
const LAGLOG_PERSIST_DEBOUNCE_MS = 4000;

/**
 * @param {any} v
 * @param {number} cap
 */
function sliceArrayTail(v, cap) {
    return Array.isArray(v) ? v.slice(-cap) : [];
}

/**
 * Serializes a LagLog snapshot while enforcing the <= 220 KB storage budget.
 * @param {Record<string, any>} payload
 * @returns {string}
 */
function serializeLagLogSnapshot(payload) {
    let raw = JSON.stringify(payload);
    if (raw.length <= LAGLOG_PERSIST_MAX_CHARS) return raw;

    const pass1 = {
        ...payload,
        events: Array.isArray(payload.events) ? payload.events.slice(-60).map((e) => ({
            t: e?.t,
            card: e?.card,
            tag: e?.tag,
            detail: typeof e?.detail === 'string' ? e.detail.slice(0, 200) : e?.detail,
        })) : [],
        microStalls: Array.isArray(payload.microStalls) ? payload.microStalls.slice(-30) : [],
        domSnapshots: Array.isArray(payload.domSnapshots) ? payload.domSnapshots.slice(-6) : [],
    };
    raw = JSON.stringify(pass1);
    if (raw.length <= LAGLOG_PERSIST_MAX_CHARS) return raw;

    const pass2 = {
        ...pass1,
        events: pass1.events.slice(-30),
        freezes: Array.isArray(payload.freezes) ? payload.freezes.slice(-50) : [],
        slowApis: Array.isArray(payload.slowApis) ? payload.slowApis.slice(-40) : [],
        scrollJanks: Array.isArray(payload.scrollJanks) ? payload.scrollJanks.slice(-20) : [],
        errors: Array.isArray(payload.errors) ? payload.errors.slice(-20) : [],
        domSnapshots: pass1.domSnapshots.slice(-3),
        preSendTraces: Array.isArray(payload.preSendTraces) ? payload.preSendTraces.slice(-5) : [],
    };
    raw = JSON.stringify(pass2);
    if (raw.length <= LAGLOG_PERSIST_MAX_CHARS) return raw;

    return JSON.stringify({
        version: 1,
        savedAt: payload.savedAt,
        bootAt: payload.bootAt,
        reloadCount: payload.reloadCount || 0,
        activeCard: payload.activeCard || '(chưa mở thẻ)',
        maxFreezeMs: payload.maxFreezeMs || 0,
        realFreezeCount: payload.realFreezeCount || 0,
        lastScrollFps: payload.lastScrollFps ?? null,
        events: [],
        microStalls: [],
        freezes: Array.isArray(payload.freezes) ? payload.freezes.slice(-20) : [],
        slowApis: Array.isArray(payload.slowApis) ? payload.slowApis.slice(-20) : [],
        scrollJanks: [],
        errors: Array.isArray(payload.errors) ? payload.errors.slice(-15) : [],
        domSnapshots: [],
        preSendTraces: Array.isArray(payload.preSendTraces) ? payload.preSendTraces.slice(-5) : [],
    });
}

/**
 * Initializes the integrated lag profiler and optional PreSendTracer on `window.__ST_LAG_PROFILER__`.
 * @param {{ enabled?: boolean, preSendTracer?: boolean }} [options]
 */
export function initLagProfiler({ enabled = true, preSendTracer = false } = {}) {
    /** @type {Window & typeof globalThis & Record<string, any>} */
    const win = window;
    if (win.__ST_LAG_PROFILER_LOADED__) return;
    win.__ST_LAG_PROFILER_LOADED__ = true;

    const VERSION = '1.5.2';
    let profilerEnabled = !!enabled;
    let preSendTracerEnabled = !!preSendTracer;
    const MAX_PRESEND_TRACES = 10;
    /** @type {Array<Record<string, any>>} */
    const preSendTraces = [];
    /** @type {Record<string, any> | null} */
    let activePreSend = null;
    let preSendBound = false;
    /** @type {Array<[any, string, (...args: any[]) => void]>} */
    let preSendEventHandlers = [];
    /** @type {any} */
    let preSendStHookTimer = null;
    /** @type {PerformanceObserver | null} */
    let preSendLoafObs = null;
    /** @type {any} */
    let preSendTimeoutId = null;
    const MICRO_STALL_MIN_MS = 100;    // Quietly log 100-349ms pauses in report without toast alert
    const FREEZE_LOG_MIN_MS = 350;     // Only log meaningful pauses into report
    const FREEZE_ALERT_MIN_MS = 500;   // Only alert on genuine freeze >= 500ms
    const SLOW_API_MIN_MS = 500;       // Only record genuinely slow requests (>= 500ms) or HTTP errors
    const AUTO_HIDE_MS = 90 * 1000;    // Auto-hide freeze alert toast after 90 seconds (1.5 min)
    const MAX_EVENTS = 250;
    const MAX_MICRO_STALLS = 80;
    const MAX_FREEZES = 120;
    const MAX_SLOW_APIS = 100;
    const MAX_ERRORS = 40;

    const bootPerfMs = performance.now();

    /** @type {{
     *   bootAt: string,
     *   gpu: { vendor: string, renderer: string, warning: string },
     *   env: Record<string, any>,
     *   appReadyMs: number | null,
     *   activeCard: string,
     *   lastCardClickAt: number,
     *   lastCardClickLabel: string,
     *   events: Array<Record<string, any>>,
     *   microStalls: Array<Record<string, any>>,
     *   freezes: Array<Record<string, any>>,
     *   slowApis: Array<Record<string, any>>,
     *   scrollJanks: Array<Record<string, any>>,
     *   errors: Array<Record<string, any>>,
     *   domSnapshots: Array<Record<string, any>>,
     *   maxFreezeMs: number,
     *   realFreezeCount: number,
     *   lastScrollFps: number | null,
     *   stHooked: boolean,
     *   reloadCount: number,
     * }} */
    const state = {
        bootAt: new Date().toISOString(),
        gpu: { vendor: 'unknown', renderer: 'unknown', warning: '' },
        env: {},
        appReadyMs: null,
        activeCard: '(chưa mở thẻ)',
        lastCardClickAt: 0,
        lastCardClickLabel: '',
        events: [],
        microStalls: [],
        freezes: [],
        slowApis: [],
        scrollJanks: [],
        errors: [],
        domSnapshots: [],
        maxFreezeMs: 0,
        realFreezeCount: 0,
        lastScrollFps: null,
        stHooked: false,
        reloadCount: 0,
    };

    let hydratedFromStorage = false;
    let isHydrating = false;
    let persistDirty = false;
    /** @type {any} */
    let persistTimer = null;
    let persistListenersBound = false;

    function getPersistStorage() {
        try {
            if (win?.localStorage) return win.localStorage;
            if (typeof globalThis !== 'undefined' && globalThis.localStorage) return globalThis.localStorage;
        } catch {}
        return null;
    }

    function hasMeaningfulData() {
        return Boolean(
            state.freezes.length
            || state.microStalls.length
            || state.slowApis.length
            || state.scrollJanks.length
            || state.errors.length
            || state.domSnapshots.length
            || preSendTraces.length
            || state.events.length > 1
            || state.reloadCount > 0,
        );
    }

    function clearPersistTimer() {
        if (persistTimer != null) {
            clearTimeout(persistTimer);
            persistTimer = null;
        }
    }

    function flushPersistNow() {
        clearPersistTimer();
        persistDirty = false;
        if (!profilerEnabled && !preSendTracerEnabled) return false;
        const store = getPersistStorage();
        if (!store || typeof store.setItem !== 'function') return false;
        if (!hasMeaningfulData()) {
            try { store.removeItem?.(LAGLOG_STORAGE_KEY); } catch {}
            return false;
        }
        const payload = {
            version: 1,
            savedAt: Date.now(),
            bootAt: state.bootAt,
            reloadCount: state.reloadCount,
            activeCard: state.activeCard,
            maxFreezeMs: state.maxFreezeMs,
            realFreezeCount: state.realFreezeCount,
            lastScrollFps: state.lastScrollFps,
            events: state.events.slice(-MAX_EVENTS),
            microStalls: state.microStalls.slice(-MAX_MICRO_STALLS),
            freezes: state.freezes.slice(-MAX_FREEZES),
            slowApis: state.slowApis.slice(-MAX_SLOW_APIS),
            scrollJanks: state.scrollJanks.slice(-60),
            errors: state.errors.slice(-MAX_ERRORS),
            domSnapshots: state.domSnapshots.slice(-16),
            preSendTraces: preSendTraces.slice(-MAX_PRESEND_TRACES),
        };
        try {
            store.setItem(LAGLOG_STORAGE_KEY, serializeLagLogSnapshot(payload));
            return true;
        } catch {
            try {
                store.setItem(LAGLOG_STORAGE_KEY, JSON.stringify({
                    version: 1,
                    savedAt: payload.savedAt,
                    bootAt: payload.bootAt,
                    reloadCount: payload.reloadCount,
                    activeCard: payload.activeCard,
                    maxFreezeMs: payload.maxFreezeMs,
                    realFreezeCount: payload.realFreezeCount,
                    lastScrollFps: payload.lastScrollFps,
                    events: [],
                    microStalls: [],
                    freezes: payload.freezes.slice(-20),
                    slowApis: payload.slowApis.slice(-20),
                    scrollJanks: [],
                    errors: payload.errors.slice(-15),
                    domSnapshots: [],
                    preSendTraces: payload.preSendTraces.slice(-5),
                }));
                return true;
            } catch {
                return false;
            }
        }
    }

    function schedulePersist() {
        if (isHydrating || (!profilerEnabled && !preSendTracerEnabled)) return;
        persistDirty = true;
        if (persistTimer != null) return;
        persistTimer = setTimeout(() => {
            persistTimer = null;
            if (!persistDirty) return;
            if (win.__ST_IS_SCROLLING__ || win.__ST_STREAM_ACTIVE__) {
                schedulePersist();
                return;
            }
            flushPersistNow();
        }, LAGLOG_PERSIST_DEBOUNCE_MS);
    }

    const onPersistPageHide = () => {
        flushPersistNow();
    };

    const onPersistVisibilityChange = () => {
        if (document.visibilityState === 'hidden') {
            flushPersistNow();
        }
    };

    function syncPersistListeners() {
        const shouldPersist = profilerEnabled || preSendTracerEnabled;
        if (shouldPersist && !persistListenersBound) {
            win.addEventListener?.('pagehide', onPersistPageHide);
            document.addEventListener?.('visibilitychange', onPersistVisibilityChange);
            persistListenersBound = true;
        } else if (!shouldPersist && persistListenersBound) {
            win.removeEventListener?.('pagehide', onPersistPageHide);
            document.removeEventListener?.('visibilitychange', onPersistVisibilityChange);
            persistListenersBound = false;
            clearPersistTimer();
        }
    }

    function hydrateFromStorageOnce() {
        if (hydratedFromStorage) return false;
        hydratedFromStorage = true;
        const store = getPersistStorage();
        if (!store || typeof store.getItem !== 'function') return false;
        let parsed = null;
        try {
            const raw = store.getItem(LAGLOG_STORAGE_KEY);
            if (!raw) return false;
            parsed = JSON.parse(raw);
        } catch {
            try { store.removeItem?.(LAGLOG_STORAGE_KEY); } catch {}
            return false;
        }
        if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) {
            try { store.removeItem?.(LAGLOG_STORAGE_KEY); } catch {}
            return false;
        }
        const savedAt = Number(parsed.savedAt);
        if (!Number.isFinite(savedAt) || Date.now() - savedAt > LAGLOG_PERSIST_TTL_MS) {
            try { store.removeItem?.(LAGLOG_STORAGE_KEY); } catch {}
            return false;
        }

        const prevEvents = sliceArrayTail(parsed.events, MAX_EVENTS);
        const prevMicro = sliceArrayTail(parsed.microStalls, MAX_MICRO_STALLS);
        const prevFreezes = sliceArrayTail(parsed.freezes, MAX_FREEZES);
        const prevSlowApis = sliceArrayTail(parsed.slowApis, MAX_SLOW_APIS);
        const prevJanks = sliceArrayTail(parsed.scrollJanks, 60);
        const prevErrors = sliceArrayTail(parsed.errors, MAX_ERRORS);
        const prevDomSnaps = sliceArrayTail(parsed.domSnapshots, 16);
        const prevTraces = sliceArrayTail(parsed.preSendTraces, MAX_PRESEND_TRACES);
        const hasPrev = Boolean(
            prevEvents.length || prevMicro.length || prevFreezes.length || prevSlowApis.length
            || prevJanks.length || prevErrors.length || prevDomSnaps.length || prevTraces.length,
        );
        if (!hasPrev) return false;

        isHydrating = true;
        try {
            if (typeof parsed.bootAt === 'string' && parsed.bootAt) state.bootAt = parsed.bootAt;
            if (typeof parsed.activeCard === 'string' && parsed.activeCard) state.activeCard = parsed.activeCard;
            state.reloadCount = Math.max(0, Math.floor(Number(parsed.reloadCount) || 0)) + 1;
            state.maxFreezeMs = Math.max(state.maxFreezeMs, Number(parsed.maxFreezeMs) || 0);
            state.realFreezeCount += Math.max(0, Math.floor(Number(parsed.realFreezeCount) || 0));
            if (state.lastScrollFps === null && typeof parsed.lastScrollFps === 'number' && Number.isFinite(parsed.lastScrollFps)) {
                state.lastScrollFps = parsed.lastScrollFps;
            }
            state.events.splice(0, 0, ...prevEvents);
            if (state.events.length > MAX_EVENTS) state.events.splice(0, state.events.length - MAX_EVENTS);
            state.microStalls.splice(0, 0, ...prevMicro);
            if (state.microStalls.length > MAX_MICRO_STALLS) state.microStalls.splice(0, state.microStalls.length - MAX_MICRO_STALLS);
            state.freezes.splice(0, 0, ...prevFreezes);
            if (state.freezes.length > MAX_FREEZES) state.freezes.splice(0, state.freezes.length - MAX_FREEZES);
            state.slowApis.splice(0, 0, ...prevSlowApis);
            if (state.slowApis.length > MAX_SLOW_APIS) state.slowApis.splice(0, state.slowApis.length - MAX_SLOW_APIS);
            state.scrollJanks.splice(0, 0, ...prevJanks);
            if (state.scrollJanks.length > 60) state.scrollJanks.splice(0, state.scrollJanks.length - 60);
            state.errors.splice(0, 0, ...prevErrors);
            if (state.errors.length > MAX_ERRORS) state.errors.splice(0, state.errors.length - MAX_ERRORS);
            state.domSnapshots.splice(0, 0, ...prevDomSnaps);
            if (state.domSnapshots.length > 25) state.domSnapshots.splice(0, state.domSnapshots.length - 25);
            preSendTraces.splice(0, 0, ...prevTraces);
            if (preSendTraces.length > MAX_PRESEND_TRACES) preSendTraces.splice(0, preSendTraces.length - MAX_PRESEND_TRACES);

            addEvent(
                'RELOAD',
                `Khôi phục log trước khi F5 (lần #${state.reloadCount}: ${state.realFreezeCount} đơ, ${state.slowApis.length} API chậm, ${preSendTraces.length} PreSend)`,
            );
        } finally {
            isHydrating = false;
        }
        return true;
    }

    const nowMs = () => +(performance.now()).toFixed(1);
    const nowSec = () => +(performance.now() / 1000).toFixed(2);

    function sanitizeUrl(raw) {
        if (!raw) return '(inline/anonymous)';
        const str = String(raw);
        if (str.startsWith('blob:')) return 'blob:' + str.slice(5, 45);
        if (str.startsWith('data:')) return 'data:(inline)';
        try {
            const u = new URL(str, window.location.origin);
            if (u.origin === window.location.origin) {
                return u.pathname;
            }
            return u.origin + u.pathname;
        } catch {
            return str.split('?')[0].slice(0, 140);
        }
    }

    function pushCapped(arr, item, limit) {
        arr.push(item);
        if (arr.length > limit) arr.shift();
        schedulePersist();
    }

    function addEvent(tag, detail) {
        pushCapped(state.events, {
            t: nowSec(),
            card: state.activeCard,
            tag,
            detail,
        }, MAX_EVENTS);
    }

    // -------------------------------------------------------------------------
    // 1. Hardware, Browser & WebGL GPU Detection
    // -------------------------------------------------------------------------
    function detectGpuAndEnv() {
        let vendor = 'unknown';
        let renderer = 'unknown';
        let warning = '';
        try {
            const canvas = document.createElement('canvas');
            const gl = /** @type {WebGLRenderingContext | null} */ (canvas.getContext('webgl') || canvas.getContext('experimental-webgl'));
            if (gl) {
                const dbg = gl.getExtension('WEBGL_debug_renderer_info');
                if (dbg) {
                    vendor = String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) || 'unknown');
                    renderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || 'unknown');
                } else {
                    renderer = String(gl.getParameter(gl.RENDERER) || 'unknown');
                }
                const lose = gl.getExtension('WEBGL_lose_context');
                if (lose) lose.loseContext();
            } else {
                renderer = 'WebGL DISABLED / Hardware Acceleration OFF!';
                warning = 'Trình duyệt đang TẮT tăng tốc phần cứng (Hardware Acceleration)!';
            }
        } catch (e) {
            renderer = 'Error: ' + e.message;
        }

        if (/swiftshader|llvmpipe|microsoft basic render|software/i.test(renderer)) {
            warning = 'CẢNH BÁO NGHIÊM TRỌNG: Trình duyệt đang render bằng CPU phần mềm (SwiftShader/Basic Render) thay vì GPU! Hãy bật Hardware Acceleration!';
        } else if (/intel.*uhd|intel.*hd graphics/i.test(renderer)) {
            warning = 'Trình duyệt đang dùng card tích hợp Intel onboard. Nếu máy có card rời NVIDIA/AMD, hãy chỉnh Windows Graphics sang High Performance cho trình duyệt!';
        }

        state.gpu = { vendor, renderer, warning };
        state.env = {
            userAgent: navigator.userAgent,
            cores: navigator.hardwareConcurrency || null,
            deviceMemoryGB: navigator.deviceMemory || null,
            screen: `${screen.width}x${screen.height} @${window.devicePixelRatio || 1}x`,
            viewport: `${window.innerWidth}x${window.innerHeight}`,
            reducedMotion: !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches,
            supportsLoAF: typeof PerformanceObserver !== 'undefined' &&
                Array.isArray(PerformanceObserver.supportedEntryTypes) &&
                PerformanceObserver.supportedEntryTypes.includes('long-animation-frame'),
        };
    }

    function getHeapSnapshot() {
        const mem = performance.memory;
        if (
            !mem ||
            typeof mem.usedJSHeapSize !== 'number' ||
            typeof mem.totalJSHeapSize !== 'number' ||
            typeof mem.jsHeapSizeLimit !== 'number'
        ) {
            return null;
        }
        return {
            usedMB: +(mem.usedJSHeapSize / 1048576).toFixed(1),
            totalMB: +(mem.totalJSHeapSize / 1048576).toFixed(1),
            limitMB: +(mem.jsHeapSizeLimit / 1048576).toFixed(1),
        };
    }

    // -------------------------------------------------------------------------
    // 2. Main-Thread Real Freeze Detection (Noise-free: LoAF primary, zero idle false positives)
    // -------------------------------------------------------------------------
    function recordFreeze(entry) {
        if (!profilerEnabled) return;
        const effectiveMs = entry.kind === 'LoAF'
            ? +(Math.max(entry.blockingMs || 0, entry.renderMs || 0, entry.totalScriptMs || 0)).toFixed(1)
            : entry.durationMs;
        if (effectiveMs < FREEZE_LOG_MIN_MS) {
            if (effectiveMs >= MICRO_STALL_MIN_MS) {
                entry.effectiveMs = effectiveMs;
                pushCapped(state.microStalls, entry, MAX_MICRO_STALLS);
            }
            return;
        }
        entry.effectiveMs = effectiveMs;
        pushCapped(state.freezes, entry, MAX_FREEZES);
        const isRealFreeze = effectiveMs >= FREEZE_ALERT_MIN_MS;
        if (isRealFreeze) {
            if (effectiveMs > state.maxFreezeMs) {
                state.maxFreezeMs = effectiveMs;
            }
            state.realFreezeCount++;
            addEvent('FREEZE', `Đứng ${effectiveMs}ms (LoAF:${entry.durationMs}ms, block:${entry.blockingMs || 0}ms) trên "${entry.card}"`);
            updateBadge();
            showFreezeAlertToast();
            notifySubscribers();
        }
    }

    let observersActive = false;
    /** @type {PerformanceObserver | null} */
    let loafObs = null;
    /** @type {PerformanceObserver | null} */
    let ltObs = null;
    /** @type {PerformanceObserver | null} */
    let resObs = null;
    /** @type {any} */
    let heartbeatTimer = null;
    /** @type {(() => void) | null} */
    let heartbeatResetFn = null;

    function startRuntimeObservers({ buffered = true } = {}) {
        if (observersActive) return;
        observersActive = true;

        let loafActive = false;
        if (typeof PerformanceObserver !== 'undefined') {
            const supported = PerformanceObserver.supportedEntryTypes || [];

            if (supported.includes('long-animation-frame')) {
                try {
                    loafObs = new PerformanceObserver((list) => {
                        for (const rawEntry of list.getEntries()) {
                            const e = /** @type {any} */ (rawEntry);
                            const dur = +(e.duration || 0).toFixed(1);
                            const block = +(e.blockingDuration || 0).toFixed(1);
                            const renderMs = e.renderStart ? +(e.startTime + e.duration - e.renderStart).toFixed(1) : 0;
                            const styleMs = (e.styleAndLayoutStart && e.renderStart)
                                ? +(e.startTime + e.duration - e.styleAndLayoutStart).toFixed(1)
                                : 0;
                            const rawScripts = e.scripts || [];
                            let totalScriptMs = 0;
                            for (let i = 0; i < rawScripts.length; i++) {
                                totalScriptMs += Number(rawScripts[i]?.duration || 0);
                            }
                            totalScriptMs = +totalScriptMs.toFixed(1);

                            // Ignore non-blocking idle/vsync/occluded compositor gaps (where Chrome reports dur=4000-22000ms with block=0ms & render<1ms!)
                            const activeWorkMs = Math.max(block, renderMs, styleMs, totalScriptMs);
                            if (activeWorkMs < MICRO_STALL_MIN_MS) continue;

                            const scripts = rawScripts
                                .slice()
                                .sort((a, b) => (b.duration || 0) - (a.duration || 0))
                                .slice(0, 4)
                                .map((s) => ({
                                    durMs: +(s.duration || 0).toFixed(1),
                                    layoutMs: +(s.forcedStyleAndLayoutDuration || 0).toFixed(1),
                                    type: s.invokerType || '',
                                    invoker: String(s.invoker || '').slice(0, 80),
                                    fn: String(s.sourceFunctionName || '').slice(0, 60),
                                    url: sanitizeUrl(s.sourceURL),
                                }));

                            recordFreeze({
                                kind: 'LoAF',
                                t: +(e.startTime / 1000).toFixed(2),
                                card: state.activeCard,
                                durationMs: dur,
                                blockingMs: block,
                                renderMs,
                                styleLayoutMs: styleMs,
                                totalScriptMs,
                                scripts,
                            });
                        }
                    });
                    loafObs.observe({ type: 'long-animation-frame', buffered });
                    loafActive = true;
                } catch {
                    loafObs = null;
                }
            }

            if (!loafActive && supported.includes('longtask')) {
                try {
                    ltObs = new PerformanceObserver((list) => {
                        for (const e of list.getEntries()) {
                            const dur = +(e.duration || 0).toFixed(1);
                            if (dur < FREEZE_LOG_MIN_MS) continue;
                            recordFreeze({
                                kind: 'LongTask',
                                t: +(e.startTime / 1000).toFixed(2),
                                card: state.activeCard,
                                durationMs: dur,
                                blockingMs: +(dur - 50).toFixed(1),
                                scripts: [],
                            });
                        }
                    });
                    ltObs.observe({ type: 'longtask', buffered });
                } catch {
                    ltObs = null;
                }
            }

            // Slow network resources: only record genuinely slow requests (>= 500ms), skip fast cached files & skip duplicates already captured by fetch wrapper
            if (supported.includes('resource')) {
                try {
                    resObs = new PerformanceObserver((list) => {
                        for (const rawEntry of list.getEntries()) {
                            const e = /** @type {PerformanceResourceTiming} */ (rawEntry);
                            const dur = +(e.duration || 0).toFixed(1);
                            if (!profilerEnabled || dur < SLOW_API_MIN_MS) continue;
                            // Avoid duplicate logging for post-boot fetch() calls (already recorded by fetch wrapper with HTTP status)
                            if (e.initiatorType === 'fetch' && e.startTime >= bootPerfMs) continue;
                            const decKB = +((e.decodedBodySize || 0) / 1024).toFixed(1);
                            const xferKB = +((e.transferSize || 0) / 1024).toFixed(1);
                            pushCapped(state.slowApis, {
                                src: e.initiatorType || 'resource',
                                t: +(e.startTime / 1000).toFixed(2),
                                card: state.activeCard,
                                url: sanitizeUrl(e.name),
                                ms: dur,
                                decodedKB: decKB,
                                transferKB: xferKB,
                            }, MAX_SLOW_APIS);
                        }
                    });
                    resObs.observe({ type: 'resource', buffered });
                } catch {
                    resObs = null;
                }
            }
        }

        // Fallback heartbeat ONLY when browser lacks LoAF API AND window actively has focus
        if (!loafActive) {
            let lastBeat = performance.now();
            let lastResumeAt = 0;
            heartbeatResetFn = () => { lastBeat = performance.now(); lastResumeAt = lastBeat; };
            document.addEventListener('visibilitychange', heartbeatResetFn);
            window.addEventListener('focus', heartbeatResetFn);
            window.addEventListener('blur', heartbeatResetFn);

            heartbeatTimer = setInterval(() => {
                if (!profilerEnabled) return;
                const cur = performance.now();
                const drift = +(cur - lastBeat - 250).toFixed(0);
                lastBeat = cur;
                if (!document.hasFocus() || document.visibilityState !== 'visible') return;
                if (cur - lastResumeAt < 1500) return;
                if (drift >= FREEZE_ALERT_MIN_MS) {
                    recordFreeze({
                        kind: 'HeartbeatFallback',
                        t: nowSec(),
                        card: state.activeCard,
                        durationMs: drift + 250,
                        blockingMs: drift,
                        scripts: [],
                    });
                }
            }, 250);
        }

        window.addEventListener('wheel', triggerScrollProbe, { passive: true, capture: true });
        window.addEventListener('touchmove', triggerScrollProbe, { passive: true, capture: true });
        window.addEventListener('error', onProfilerError);
        window.addEventListener('unhandledrejection', onProfilerUnhandledRejection);
        document.addEventListener('click', onProfilerCardClick, { capture: true, passive: true });
    }

    function stopRuntimeObservers() {
        if (!observersActive) return;
        observersActive = false;
        try { loafObs?.disconnect(); } catch {}
        try { ltObs?.disconnect(); } catch {}
        try { resObs?.disconnect(); } catch {}
        loafObs = null;
        ltObs = null;
        resObs = null;
        if (heartbeatTimer) {
            clearInterval(heartbeatTimer);
            heartbeatTimer = null;
        }
        if (heartbeatResetFn) {
            document.removeEventListener('visibilitychange', heartbeatResetFn);
            window.removeEventListener('focus', heartbeatResetFn);
            window.removeEventListener('blur', heartbeatResetFn);
            heartbeatResetFn = null;
        }
        window.removeEventListener('wheel', triggerScrollProbe, { capture: true });
        window.removeEventListener('touchmove', triggerScrollProbe, { capture: true });
        window.removeEventListener('error', onProfilerError);
        window.removeEventListener('unhandledrejection', onProfilerUnhandledRejection);
        document.removeEventListener('click', onProfilerCardClick, { capture: true });
    }

    // -------------------------------------------------------------------------
    // 3. Zero-Body-Touch Fetch Timing Wrapper (only >= 500ms or HTTP error)
    // -------------------------------------------------------------------------
    function extractFetchCaller() {
        try {
            const stack = String(new Error().stack || '').split('\n');
            let fallbackCaller = '';
            for (let i = 1; i < stack.length; i++) {
                const line = stack[i];
                if (!line || line.includes('ST-SpeedBoost') || line.includes('st-v9-fetch-shield.js') || line.includes('st-v8-token-client.js')) continue;
                const m = line.match(/https?:\/\/[^/\s)]+(\/[^\s):?]+)/);
                if (!m || !m[1]) continue;
                const p = m[1].slice(0, 96);
                if (p.includes('RecentRequestLog/index.js') && /hookedFetch\b/.test(line)) {
                    if (!fallbackCaller) fallbackCaller = p;
                    continue;
                }
                return p;
            }
            return fallbackCaller;
        } catch {}
        return '';
    }

    /** @type {typeof window.fetch | null} */
    let origFetch = null;
    /** @type {typeof window.fetch | null} */
    let wrappedFetch = null;

    function syncFetchWrapper() {
        const shouldWrap = Boolean(profilerEnabled || preSendTracerEnabled);
        if (shouldWrap) {
            if (!wrappedFetch && typeof window.fetch === 'function') {
                const baseFetch = window.fetch;
                origFetch = baseFetch;
                /**
                 * @this {any}
                 * @param {RequestInfo | URL} input
                 * @param {RequestInit} [init]
                 */
                wrappedFetch = function stLagProfilerFetch(input, init) {
                    if (!profilerEnabled && !preSendTracerEnabled) return baseFetch.apply(this, arguments);
                    const url = sanitizeUrl(typeof input === 'string' ? input : (input instanceof URL ? input.href : (input && typeof input === 'object' && 'url' in input ? String(input.url || '') : '')));
                    const method = (init?.method || (input && typeof input === 'object' && 'method' in input ? String(input.method || '') : '') || 'GET').toUpperCase();
                    const traceApiBucket = (preSendTracerEnabled && activePreSend) ? classifyPreSendApi(url) : null;
                    const traceCaller = (traceApiBucket === 'tokenizers' || traceApiBucket === 'saveChat')
                        ? extractFetchCaller()
                        : '';
                    const caller = (profilerEnabled && (url === '/api/settings/get' || url === '/api/settings/save' || url.startsWith('/api/worldinfo/')))
                        ? (traceCaller || extractFetchCaller())
                        : traceCaller;
                    const t0 = performance.now();
                    if (traceApiBucket === 'backendWait' && activePreSend && activePreSend.backendSentAt === null) {
                        activePreSend.backendSentAt = t0;
                    }
                    return baseFetch.apply(this, arguments).then(
                        (resp) => {
                            const ms = +(performance.now() - t0).toFixed(1);
                            if (traceApiBucket) recordPreSendFetch(traceApiBucket, url, resp.status, ms, t0, traceCaller);
                            if (!profilerEnabled) return resp;
                            const cl = Number(resp.headers?.get?.('content-length') || 0);
                            const enc = resp.headers?.get?.('content-encoding') || 'none';
                            if (ms >= SLOW_API_MIN_MS || resp.status >= 400) {
                                pushCapped(state.slowApis, {
                                    src: 'fetch',
                                    t: +(t0 / 1000).toFixed(2),
                                    card: state.activeCard,
                                    method,
                                    url,
                                    status: resp.status,
                                    ms,
                                    sizeKB: cl ? +(cl / 1024).toFixed(1) : null,
                                    encoding: enc,
                                    caller,
                                }, MAX_SLOW_APIS);
                            }
                            return resp;
                        },
                        (err) => {
                            const ms = +(performance.now() - t0).toFixed(1);
                            if (traceApiBucket) recordPreSendFetch(traceApiBucket, url, 'ERR', ms, t0, traceCaller);
                            if (profilerEnabled) {
                                pushCapped(state.slowApis, {
                                    src: 'fetch_err',
                                    t: +(t0 / 1000).toFixed(2),
                                    card: state.activeCard,
                                    method,
                                    url,
                                    status: 'ERR',
                                    ms,
                                    caller,
                                    error: String(err?.message || err).slice(0, 120),
                                }, MAX_SLOW_APIS);
                            }
                            throw err;
                        },
                    );
                };
                window.fetch = wrappedFetch;
            }
            return;
        }
        if (wrappedFetch && window.fetch === wrappedFetch && origFetch) {
            window.fetch = origFetch;
            wrappedFetch = null;
            origFetch = null;
        }
    }

    // -------------------------------------------------------------------------
    // 4. Passive Scroll FPS / Jank Probe (0% CPU when not scrolling)
    // -------------------------------------------------------------------------
    let scrollProbeActive = false;
    let lastScrollProbeEnd = 0;

    function triggerScrollProbe() {
        if (!profilerEnabled) return;
        const cur = performance.now();
        if (scrollProbeActive || (cur - lastScrollProbeEnd) < 3500) return;
        scrollProbeActive = true;
        let frames = 0;
        let maxGap = 0;
        let prev = cur;
        const start = cur;

        function tick(ts) {
            const gap = ts - prev;
            prev = ts;
            if (frames > 0 && gap > maxGap) maxGap = gap;
            frames++;
            if (ts - start < 1200) {
                requestAnimationFrame(tick);
            } else {
                scrollProbeActive = false;
                lastScrollProbeEnd = ts;
                const elapsedSec = (ts - start) / 1000;
                const avgFps = +(frames / Math.max(0.1, elapsedSec)).toFixed(1);
                state.lastScrollFps = avgFps;
                // Only flag genuine scroll jank (< 30 FPS or single frame pause >= 180ms)
                if (avgFps < 30 || maxGap >= 180) {
                    pushCapped(state.scrollJanks, {
                        t: nowSec(),
                        card: state.activeCard,
                        avgFps,
                        maxFrameMs: +maxGap.toFixed(1),
                    }, 60);
                    addEvent('SCROLL_JANK', `Cuộn giật: ${avgFps} FPS (khung chậm nhất ${maxGap.toFixed(0)} ms)`);
                }
                updateBadge();
            }
        }
        requestAnimationFrame(tick);
    }

    // wheel/touchmove listeners are managed dynamically by startRuntimeObservers/stopRuntimeObservers

    // -------------------------------------------------------------------------
    // 5. Runtime JS Errors
    // -------------------------------------------------------------------------
    function onProfilerError(ev) {
        if (!profilerEnabled) return;
        pushCapped(state.errors, {
            t: nowSec(),
            card: state.activeCard,
            msg: String(ev.message || 'Script error').slice(0, 180),
            src: `${sanitizeUrl(ev.filename)}:${ev.lineno || 0}`,
        }, MAX_ERRORS);
    }

    function onProfilerUnhandledRejection(ev) {
        if (!profilerEnabled) return;
        const reason = ev.reason?.message || String(ev.reason || 'Unhandled rejection');
        pushCapped(state.errors, {
            t: nowSec(),
            card: state.activeCard,
            msg: reason.slice(0, 180),
            src: 'Promise',
        }, MAX_ERRORS);
    }

    // -------------------------------------------------------------------------
    // 6. DOM, GPU Complexity & ST Settings Snapshot
    // -------------------------------------------------------------------------
    function captureDomSnapshot(reason) {
        try {
            const ctx = window.SillyTavern?.getContext?.() || null;
            const totalNodes = document.getElementsByTagName('*').length;
            const mesCount = document.querySelectorAll('#chat .mes').length;
            const iframeCount = document.getElementsByTagName('iframe').length;
            const canvasCount = document.getElementsByTagName('canvas').length;
            const svgCount = document.getElementsByTagName('svg').length;
            const styleCount = document.getElementsByTagName('style').length;
            const feTurbulenceCount = document.getElementsByTagName('feTurbulence').length;

            const imgs = document.getElementsByTagName('img');
            let b64ImgCount = 0;
            let b64TotalKB = 0;
            for (let i = 0; i < imgs.length; i++) {
                const src = imgs[i].getAttribute('src') || '';
                if (src.startsWith('data:image')) {
                    b64ImgCount++;
                    b64TotalKB += src.length / 1024;
                }
            }

            let shadowHosts = 0;
            const topEls = document.querySelectorAll('body > div, #chat div, #chat section');
            const limit = Math.min(topEls.length, 400);
            for (let i = 0; i < limit; i++) {
                if (topEls[i].shadowRoot) shadowHosts++;
            }

            const pu = ctx?.powerUserSettings || {};
            const es = ctx?.extensionSettings || {};
            const uiSettings = {
                fast_ui_mode: pu.fast_ui_mode ?? null,
                blur_strength: pu.blur_strength ?? null,
                reduced_motion: pu.reduced_motion ?? null,
                noShadows: pu.noShadows ?? null,
                waifuMode: pu.waifuMode ?? null,
                chat_display: pu.chat_display ?? null,
                movingUI: pu.movingUI ?? null,
                th_render_depth: es?.tavern_helper?.render?.depth ?? null,
                th_render_enabled: es?.tavern_helper?.render?.enabled ?? null,
                ejs_cache: es?.EjsTemplate?.cache_enabled ?? null,
                ejs_workers: es?.EjsTemplate?.compile_workers ?? null,
            };

            let cardScripts = [];
            if (ctx && ctx.characterId !== undefined && ctx.characters?.[ctx.characterId]) {
                const ch = ctx.characters[ctx.characterId];
                const th = ch?.data?.extensions?.tavern_helper;
                const sc = Array.isArray(th) ? (th.find(x => x[0] === 'scripts')?.[1] || []) : (th?.scripts || []);
                if (Array.isArray(sc)) {
                    cardScripts = sc.map(s => `${s.enabled ? '[ON]' : '[OFF]'} ${s.name || '(unnamed)'}`);
                }
            }

            const snap = {
                t: nowSec(),
                reason,
                card: state.activeCard,
                chatTotalMessages: Array.isArray(ctx?.chat) ? ctx.chat.length : null,
                renderedMes: mesCount,
                totalDomNodes: totalNodes,
                iframes: iframeCount,
                canvases: canvasCount,
                svgs: svgCount,
                styles: styleCount,
                feTurbulence: feTurbulenceCount,
                shadowHosts,
                base64Imgs: `${b64ImgCount} (${b64TotalKB.toFixed(0)} KB)`,
                heap: getHeapSnapshot(),
                uiSettings,
                cardScripts,
            };
            pushCapped(state.domSnapshots, snap, 25);
        } catch {}
    }

    function ensureEnvProbed() {
        if (state.gpu.renderer !== 'unknown' && state.env.userAgent) return;
        detectGpuAndEnv();
    }

    // -------------------------------------------------------------------------
    // 7. Card Click & SillyTavern EventSource Hooks
    // -------------------------------------------------------------------------
    function onProfilerCardClick(ev) {
        if (!profilerEnabled) return;
        const el = ev.target?.closest?.('.character_select, .group_select');
        if (!el) return;
        const nameEl = el.querySelector('.ch_name, .character_name_block, .group_name');
        const label = (nameEl?.textContent || el.getAttribute('title') || 'card').trim().slice(0, 80);
        state.lastCardClickAt = performance.now();
        state.lastCardClickLabel = label;
        addEvent('CARD_CLICK', `Người dùng bấm chọn thẻ: "${label}"`);
    }

    function tryHookSillyTavern() {
        if (!profilerEnabled || state.stHooked) return state.stHooked;
        const ctx = window.SillyTavern?.getContext?.();
        if (!ctx?.eventSource || !ctx?.eventTypes) return false;
        state.stHooked = true;

        const { eventSource, eventTypes } = ctx;
        const updateActiveCard = () => {
            const c = window.SillyTavern?.getContext?.();
            state.activeCard = c?.name2 || (c?.groupId ? `(Group: ${c.groupId})` : '(Home / chưa mở thẻ)');
        };

        if (eventTypes.APP_READY) {
            eventSource.on(eventTypes.APP_READY, () => {
                if (!profilerEnabled) return;
                state.appReadyMs = nowMs();
                updateActiveCard();
                const appReadyMs = state.appReadyMs;
                addEvent('APP_READY', `SillyTavern sẵn sàng sau ${((appReadyMs ?? 0) / 1000).toFixed(2)}s`);
                setTimeout(() => { if (profilerEnabled) captureDomSnapshot('after_app_ready'); }, 800);
                updateBadge();
            });
        }

        if (eventTypes.CHAT_CHANGED) {
            eventSource.on(eventTypes.CHAT_CHANGED, () => {
                if (!profilerEnabled) return;
                updateActiveCard();
                const sinceClick = state.lastCardClickAt ? +(performance.now() - state.lastCardClickAt).toFixed(0) : null;
                const c = window.SillyTavern?.getContext?.();
                const msgLen = Array.isArray(c?.chat) ? c.chat.length : '?';
                addEvent(
                    'CHAT_CHANGED',
                    `Mở chat thẻ "${state.activeCard}" (tổng ${msgLen} tin nhắn${sinceClick !== null && sinceClick < 60000 ? `, sau click ${sinceClick} ms` : ''})`,
                );
                setTimeout(() => {
                    if (!profilerEnabled) return;
                    const totalMs = state.lastCardClickAt ? +(performance.now() - state.lastCardClickAt).toFixed(0) : null;
                    captureDomSnapshot(`after_chat_changed${totalMs && totalMs < 60000 ? `(+${totalMs}ms)` : ''}`);
                    updateBadge();
                }, 1500);
            });
        }

        let renderBurstCount = 0;
        /** @type {any} */
        let renderBurstTimer = null;
        if (eventTypes.CHARACTER_MESSAGE_RENDERED) {
            eventSource.on(eventTypes.CHARACTER_MESSAGE_RENDERED, () => {
                if (!profilerEnabled) return;
                renderBurstCount++;
                clearTimeout(renderBurstTimer);
                renderBurstTimer = setTimeout(() => {
                    if (!profilerEnabled) return;
                    const sinceClick = state.lastCardClickAt ? +(performance.now() - state.lastCardClickAt).toFixed(0) : null;
                    addEvent(
                        'MESSAGES_RENDERED',
                        `Đã render xong đợt ${renderBurstCount} tin nhắn (${sinceClick !== null && sinceClick < 60000 ? `tổng từ lúc click: ${sinceClick} ms` : 'cập nhật chat'})`,
                    );
                    renderBurstCount = 0;
                }, 350);
            });
        }

        if (eventTypes.WORLDINFO_UPDATED) {
            eventSource.on(eventTypes.WORLDINFO_UPDATED, () => {
                if (!profilerEnabled) return;
                addEvent('WORLDINFO_UPDATED', 'Cập nhật Lorebook / World Info');
            });
        }

        updateActiveCard();
        addEvent('PROFILER_HOOKED', 'Đã kết nối thành công với SillyTavern EventSource');
        return true;
    }

    let hookAttempts = 0;
    /** @type {any} */
    let hookTimer = null;
    function startStHookPolling() {
        if (!profilerEnabled || state.stHooked || hookTimer) return;
        if (tryHookSillyTavern()) return;
        hookTimer = setInterval(() => {
            hookAttempts++;
            if (!profilerEnabled || tryHookSillyTavern() || hookAttempts > 75) {
                clearInterval(hookTimer);
                hookTimer = null;
            }
        }, 200);
    }

    // -------------------------------------------------------------------------
    // 7b. Zero-Overhead Startup Resource Bucket Analyzer (W3C Resource Timing)
    //     Inspired by ST-Cleaner's interval-merged startup profiler (<1ms idle)
    // -------------------------------------------------------------------------
    const BOOT_BUCKETS = [
        { id: 'settings', label: 'Settings & Presets (/api/settings)' },
        { id: 'characters', label: 'Thẻ Nhân Vật & Nhóm (/api/characters, groups)' },
        { id: 'extensions', label: 'Tiện ích & Script (/scripts/extensions)' },
        { id: 'chats_worlds', label: 'Chat & Worldbook (/api/chats, worldinfo)' },
        { id: 'backgrounds', label: 'Hình nền (/api/backgrounds)' },
        { id: 'avatars_media', label: 'Ảnh Avatar & Thumbnail' },
    ];

    function classifyBootUrl(rawUrl) {
        const u = String(rawUrl || '').toLowerCase();
        if (u.includes('/api/settings/')) return 'settings';
        if (u.includes('/api/characters/') || u.includes('/api/groups/')) return 'characters';
        if (u.includes('/api/extensions/') || u.includes('/scripts/extensions/third-party/')) return 'extensions';
        if (u.includes('/api/chats/') || u.includes('/api/worldinfo/')) return 'chats_worlds';
        if (u.includes('/api/backgrounds/')) return 'backgrounds';
        if (u.includes('/thumbnail') || u.includes('/characters/') || u.includes('/user%20avatars/') || u.includes('/backgrounds/')) return 'avatars_media';
        return null;
    }

    function mergeIntervalsMs(intervals) {
        if (!intervals.length) return 0;
        const sorted = intervals.slice().sort((a, b) => a[0] - b[0]);
        let total = 0;
        let [s, e] = sorted[0];
        for (let i = 1; i < sorted.length; i++) {
            const [ns, ne] = sorted[i];
            if (ns <= e) {
                if (ne > e) e = ne;
            } else {
                total += (e - s);
                s = ns;
                e = ne;
            }
        }
        return Math.round(total + (e - s));
    }

    function collectStartupBreakdown() {
        try {
            const entries = performance.getEntriesByType?.('resource') || [];
            /** @type {Record<string, { intervals: Array<[number, number]>, count: number, bytes: number }>} */
            const acc = Object.fromEntries(BOOT_BUCKETS.map(b => [b.id, { intervals: [], count: 0, bytes: 0 }]));
            /** @type {Array<{ shortUrl: string, dur: number, kb: number, bucket: string }>} */
            const slowest = [];
            const cutoff = state.appReadyMs ? (state.appReadyMs + 3000) : 30000;
            for (const rawEntry of entries) {
                const e = /** @type {PerformanceResourceTiming} */ (rawEntry);
                if (!e || typeof e.startTime !== 'number' || e.startTime > cutoff) continue;
                const start = Math.max(0, e.startTime);
                const end = Math.max(start, e.responseEnd || (start + (e.duration || 0)));
                const dur = Math.round(end - start);
                const bytes = Math.max(Number(e.decodedBodySize) || 0, Number(e.transferSize) || 0, Number(e.encodedBodySize) || 0);
                const bucket = classifyBootUrl(e.name);
                if (bucket && acc[bucket]) {
                    acc[bucket].intervals.push([start, end]);
                    acc[bucket].count++;
                    acc[bucket].bytes += bytes;
                }
                if (dur >= 80 || bytes >= 256 * 1024) {
                    let shortUrl = String(e.name || '');
                    try {
                        const parsed = new URL(shortUrl, location.origin);
                        shortUrl = parsed.origin === location.origin ? parsed.pathname : `${parsed.hostname}${parsed.pathname}`;
                    } catch {}
                    if (shortUrl.length > 64) shortUrl = '...' + shortUrl.slice(-61);
                    slowest.push({ shortUrl, dur, kb: Math.round(bytes / 1024), bucket: bucket || 'other' });
                }
            }
            const buckets = BOOT_BUCKETS
                .map(b => ({
                    id: b.id,
                    label: b.label,
                    spanMs: mergeIntervalsMs(acc[b.id].intervals),
                    count: acc[b.id].count,
                    kb: Math.round(acc[b.id].bytes / 1024),
                }))
                .filter(b => b.count > 0)
                .sort((a, b) => b.spanMs - a.spanMs || b.kb - a.kb);
            slowest.sort((a, b) => b.dur - a.dur || b.kb - a.kb);
            return { buckets, slowest: slowest.slice(0, 6) };
        } catch {
            return { buckets: [], slowest: [] };
        }
    }

    function classifyPreSendApi(url) {
        if (url.startsWith('/api/tokenizers/')) return 'tokenizers';
        if (url.startsWith('/api/chats/save') || url.startsWith('/api/chats/st-save') || url.startsWith('/api/chats/st-delta')) return 'saveChat';
        if (url.startsWith('/api/worldinfo/')) return 'worldinfo';
        if (url.startsWith('/api/backends/') || url.includes('/generate')) return 'backendWait';
        return null;
    }

    function createPreSendRecord(trigger) {
        const startedAt = performance.now();
        return {
            at: new Date().toISOString(),
            trigger: String(trigger || 'send'),
            card: state.activeCard,
            startedAt,
            lastMarkAt: startedAt,
            backendSentAt: null,
            stages: {
                saveChat: 0,
                worldinfo: 0,
                tokenizers: 0,
                regex: 0,
                promptAssembly: 0,
                listeners: 0,
                frontendMs: 0,
                backendWait: 0,
                firstByte: 0,
                totalMs: 0,
            },
            apis: {
                tokenizers: { count: 0, ms: 0 },
                saveChat: { count: 0, ms: 0 },
                worldinfo: { count: 0, ms: 0 },
                backendWait: { count: 0, ms: 0 },
            },
            postSendApis: {
                tokenizers: { count: 0, ms: 0 },
            },
            tokenCallers: new Map(),
            slowScripts: [],
            done: false,
        };
    }

    function finalizePreSendTrace(reason) {
        if (!activePreSend || activePreSend.done) return null;
        const tr = activePreSend;
        tr.done = true;
        tr.endReason = String(reason || 'done');
        const now = performance.now();
        tr.stages.totalMs = +(now - tr.startedAt).toFixed(1);
        tr.stages.frontendMs = +(Math.max(0, (tr.backendSentAt ?? now) - tr.startedAt)).toFixed(1);
        if (preSendTimeoutId) { clearTimeout(preSendTimeoutId); preSendTimeoutId = null; }
        const tokenCallers = [...(tr.tokenCallers?.entries?.() || [])]
            .map(([callerPath, v]) => ({ caller: callerPath, count: v.count, ms: +v.ms.toFixed(1) }))
            .sort((a, b) => b.ms - a.ms || b.count - a.count)
            .slice(0, 6);
        const snapshot = {
            at: tr.at,
            trigger: tr.trigger,
            endReason: tr.endReason,
            card: tr.card,
            stages: { ...tr.stages },
            apis: {
                tokenizers: { ...tr.apis.tokenizers },
                saveChat: { ...tr.apis.saveChat },
                worldinfo: { ...tr.apis.worldinfo },
                backendWait: { ...tr.apis.backendWait },
            },
            postSendApis: {
                tokenizers: { ...tr.postSendApis.tokenizers },
            },
            tokenCallers,
            slowScripts: tr.slowScripts.slice(0, 6),
        };
        pushCapped(preSendTraces, snapshot, MAX_PRESEND_TRACES);
        activePreSend = null;
        notifySubscribers();
        return snapshot;
    }

    function beginPreSendTrace(trigger) {
        if (!preSendTracerEnabled) return null;
        if (activePreSend && !activePreSend.done) finalizePreSendTrace('superseded');
        activePreSend = createPreSendRecord(trigger);
        if (preSendTimeoutId) clearTimeout(preSendTimeoutId);
        preSendTimeoutId = setTimeout(() => { finalizePreSendTrace('timeout'); }, 60000);
        return activePreSend;
    }

    /**
     * @param {string} stage
     * @param {number} ms
     * @param {{ trigger?: string, finish?: boolean, reason?: string }} [meta]
     */
    function recordPreSendStage(stage, ms, meta) {
        if (!preSendTracerEnabled) return;
        if (!activePreSend) beginPreSendTrace(meta?.trigger || 'manual');
        const tr = activePreSend;
        if (!tr) return;
        const dur = +(Number(ms) || 0).toFixed(1);
        if (stage && Object.prototype.hasOwnProperty.call(tr.stages, stage)) {
            tr.stages[stage] = +(tr.stages[stage] + dur).toFixed(1);
        }
        tr.lastMarkAt = performance.now();
        if (meta?.finish) finalizePreSendTrace(meta.reason || stage);
    }

    function recordPreSendFetch(bucket, url, status, ms, t0, callerPath) {
        const tr = activePreSend;
        if (!tr || !tr.apis[bucket]) return;
        const isPostSend = bucket !== 'backendWait' && tr.backendSentAt !== null && typeof t0 === 'number' && t0 >= tr.backendSentAt;
        if (isPostSend) {
            if (bucket === 'tokenizers') {
                tr.postSendApis.tokenizers.count++;
                tr.postSendApis.tokenizers.ms = +(tr.postSendApis.tokenizers.ms + ms).toFixed(1);
                const key = `${callerPath ? sanitizeUrl(callerPath) : '(unknown)'} (nền sau gửi)`;
                const cur = tr.tokenCallers.get(key) || { count: 0, ms: 0 };
                cur.count++;
                cur.ms = +(cur.ms + ms).toFixed(1);
                tr.tokenCallers.set(key, cur);
            }
            return;
        }
        tr.apis[bucket].count++;
        tr.apis[bucket].ms = +(tr.apis[bucket].ms + ms).toFixed(1);
        tr.stages[bucket] = +(tr.stages[bucket] + ms).toFixed(1);
        if (bucket === 'tokenizers') {
            const key = callerPath ? sanitizeUrl(callerPath) : '(unknown)';
            const cur = tr.tokenCallers.get(key) || { count: 0, ms: 0 };
            cur.count++;
            cur.ms = +(cur.ms + ms).toFixed(1);
            tr.tokenCallers.set(key, cur);
        }
        if (bucket === 'backendWait') {
            if (tr.backendSentAt === null && typeof t0 === 'number') tr.backendSentAt = t0;
            tr.stages.firstByte = +(performance.now() - tr.startedAt).toFixed(1);
            finalizePreSendTrace(`backend_${status}`);
        }
    }

    /** @param {MouseEvent} ev */
    function onPreSendClick(ev) {
        if (!preSendTracerEnabled) return;
        if (/** @type {Element | null} */ (ev.target)?.closest?.('#send_but')) beginPreSendTrace('click_send');
    }

    /** @param {KeyboardEvent} ev */
    function onPreSendKeydown(ev) {
        if (!preSendTracerEnabled) return;
        if (ev.key === 'Enter' && !ev.shiftKey && !ev.ctrlKey && !ev.altKey && /** @type {Element | null} */ (ev.target)?.id === 'send_textarea') {
            beginPreSendTrace('enter_send');
        }
    }

    function bindPreSendEventSource() {
        if (!preSendTracerEnabled || preSendEventHandlers.length) return false;
        const ctx = window.SillyTavern?.getContext?.();
        if (!ctx?.eventSource?.on || !ctx?.eventTypes) return false;
        const { eventSource, eventTypes } = ctx;
        const addHook = (evName, fn) => {
            if (!evName) return;
            eventSource.on(evName, fn);
            preSendEventHandlers.push([eventSource, evName, fn]);
        };
        const markDelta = (stage) => {
            if (!preSendTracerEnabled || !activePreSend) return;
            const now = performance.now();
            const dt = +(now - activePreSend.lastMarkAt).toFixed(1);
            activePreSend.lastMarkAt = now;
            if (Object.prototype.hasOwnProperty.call(activePreSend.stages, stage)) {
                activePreSend.stages[stage] = +(activePreSend.stages[stage] + dt).toFixed(1);
            }
        };
        addHook(eventTypes.GENERATION_STARTED, () => {
            if (!activePreSend || (performance.now() - activePreSend.startedAt) > 5000) beginPreSendTrace('generation_started');
            else markDelta('listeners');
        });
        addHook(eventTypes.MESSAGE_SENT, () => markDelta('saveChat'));
        addHook(eventTypes.GENERATION_AFTER_COMMANDS, () => markDelta('listeners'));
        addHook(eventTypes.WORLDINFO_SCAN_DONE, () => markDelta('worldinfo'));
        addHook(eventTypes.GENERATE_BEFORE_COMBINE_PROMPTS, () => markDelta('regex'));
        addHook(eventTypes.GENERATE_AFTER_COMBINE_PROMPTS, () => markDelta('promptAssembly'));
        addHook(eventTypes.CHAT_COMPLETION_SETTINGS_READY, () => markDelta('promptAssembly'));
        return true;
    }

    function startPreSendTracer() {
        if (preSendBound) return;
        preSendBound = true;
        document.addEventListener('click', onPreSendClick, { capture: true, passive: true });
        document.addEventListener('keydown', onPreSendKeydown, { capture: true, passive: true });
        if (!bindPreSendEventSource()) {
            let tries = 0;
            preSendStHookTimer = setInterval(() => {
                tries++;
                if (!preSendTracerEnabled || bindPreSendEventSource() || tries > 60) {
                    clearInterval(preSendStHookTimer);
                    preSendStHookTimer = null;
                }
            }, 300);
        }
        if (typeof PerformanceObserver !== 'undefined' && Array.isArray(PerformanceObserver.supportedEntryTypes) && PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) {
            try {
                preSendLoafObs = new PerformanceObserver((list) => {
                    if (!preSendTracerEnabled || !activePreSend) return;
                    for (const rawEntry of list.getEntries()) {
                        const e = /** @type {any} */ (rawEntry);
                        for (const s of e.scripts || []) {
                            const d = +(s.duration || 0).toFixed(1);
                            if (d < 25) continue;
                            activePreSend.slowScripts.push({
                                durMs: d,
                                fn: String(s.sourceFunctionName || s.invoker || '(anon)').slice(0, 60),
                                url: sanitizeUrl(s.sourceURL),
                            });
                        }
                    }
                    activePreSend.slowScripts.sort((a, b) => b.durMs - a.durMs);
                    if (activePreSend.slowScripts.length > 8) activePreSend.slowScripts.length = 8;
                });
                preSendLoafObs.observe({ type: 'long-animation-frame', buffered: false });
            } catch {
                preSendLoafObs = null;
            }
        }
    }

    function stopPreSendTracer() {
        if (!preSendBound) return;
        preSendBound = false;
        document.removeEventListener('click', onPreSendClick, { capture: true });
        document.removeEventListener('keydown', onPreSendKeydown, { capture: true });
        if (preSendStHookTimer) { clearInterval(preSendStHookTimer); preSendStHookTimer = null; }
        if (preSendTimeoutId) { clearTimeout(preSendTimeoutId); preSendTimeoutId = null; }
        try { preSendLoafObs?.disconnect(); } catch {}
        preSendLoafObs = null;
        for (const [es, evName, fn] of preSendEventHandlers) {
            try { es.removeListener?.(evName, fn); } catch {}
            try { es.off?.(evName, fn); } catch {}
        }
        preSendEventHandlers = [];
        activePreSend = null;
    }

    function setPreSendTracerEnabled(next) {
        preSendTracerEnabled = !!next;
        if (preSendTracerEnabled) hydrateFromStorageOnce();
        syncFetchWrapper();
        syncPersistListeners();
        if (preSendTracerEnabled) startPreSendTracer();
        else stopPreSendTracer();
        notifySubscribers();
    }

    function getPreSendTraces() {
        return preSendTraces.slice();
    }

    function clearPreSendTraces() {
        preSendTraces.length = 0;
        activePreSend = null;
        flushPersistNow();
        notifySubscribers();
    }

    // -------------------------------------------------------------------------
    // 8. Report Generator
    // -------------------------------------------------------------------------
    function buildReportText() {
        ensureEnvProbed();
        const nav = /** @type {PerformanceNavigationTiming | undefined} */ (performance.getEntriesByType?.('navigation')?.[0]);
        const heap = getHeapSnapshot();
        const bootStats = collectStartupBreakdown();
        const wiVirt = (typeof window.__ST_WI_VIRTUAL__?.getStats === 'function') ? window.__ST_WI_VIRTUAL__.getStats() : null;
        const lines = [
            '========================================================================',
            `  ST-LagProfiler v${VERSION} — Báo Cáo Chẩn Đoán Lag Trực Tiếp Trong Trình Duyệt`,
            '  Tác giả: Thiên Ngỗng Phi Tiên (ST-LagFix Optimizer)',
            `  Thời gian bắt đầu phiên : ${state.bootAt}`,
            `  Thời gian xuất báo cáo  : ${new Date().toISOString()} (đã mở ${(performance.now() / 1000).toFixed(1)}s)`,
            ...(state.reloadCount > 0 ? [`  Số lần F5 giữ log       : ${state.reloadCount} lần (tự động lưu cục bộ qua F5)`] : []),
            '  (An toàn quyền riêng tư: KHÔNG lưu nội dung chat, prompt hay API key)',
            '========================================================================',
            '',
            '[1. MÔI TRƯỜNG & GPU TRÌNH DUYỆT]',
            `  UserAgent      : ${state.env.userAgent}`,
            `  CPU Cores      : ${state.env.cores || '?'} | DeviceMemory: ${state.env.deviceMemoryGB || '?'} GB`,
            `  Screen / View  : ${state.env.screen} | Viewport: ${state.env.viewport}`,
            `  Reduced Motion : ${state.env.reducedMotion ? 'ON' : 'OFF'} | LoAF API: ${state.env.supportsLoAF ? 'YES' : 'NO'}`,
            `  WebGL Vendor   : ${state.gpu.vendor}`,
            `  WebGL Renderer : ${state.gpu.renderer}`,
            state.gpu.warning ? `  >>> GPU WARNING: ${state.gpu.warning}` : '  GPU Status     : OK',
            heap ? `  JS Heap Now    : ${heap.usedMB} MB used / ${heap.totalMB} MB total (limit ${heap.limitMB} MB)` : '  JS Heap Now    : N/A',
            wiVirt ? `  WI VirtualList : ${wiVirt.mounted ?? wiVirt.hydrated} DOM (${wiVirt.hydrated} hydrated, đỉnh ${wiVirt.peakHydrated ?? wiVirt.hydrated}) / ${wiVirt.total} (${wiVirt.allExpanded ? `Mở tất cả ${wiVirt.openCount}/${wiVirt.total}, ${wiVirt.domOpenCount ?? 0} drawer trong DOM` : `${wiVirt.openCount} mở`}, page=${wiVirt.pageSize})` : '  WI VirtualList : chưa mở World Info',
            '',
            '[2. THỜI GIAN KHỞI ĐỘNG SILLYTAVERN]',
            nav ? `  Navigation     : responseEnd=${nav.responseEnd.toFixed(0)}ms | DOMContentLoaded=${nav.domContentLoadedEventEnd.toFixed(0)}ms | windowLoad=${nav.loadEventEnd.toFixed(0)}ms` : '  Navigation     : N/A',
            `  ST APP_READY   : ${state.appReadyMs !== null ? `${state.appReadyMs.toFixed(0)} ms (${(state.appReadyMs / 1000).toFixed(2)}s)` : '(chưa ghi nhận / mở profiler sau khi ST ready)'}`,
            `  Thẻ hiện tại   : ${state.activeCard}`,
            `  Tổng đợt đơ thật >=${FREEZE_ALERT_MIN_MS}ms : ${state.realFreezeCount} | Đợt đơ nặng nhất: ${state.maxFreezeMs} ms`,
        ];

        if (bootStats.buckets.length || bootStats.slowest.length) {
            lines.push('', '[2b. PHÂN TÍCH NGUỒN TẢI CHẬM LÚC KHỞI ĐỘNG (Resource Timing)]');
            for (const b of bootStats.buckets) {
                lines.push(`  - ${b.label}: ${b.spanMs}ms (${b.count} req, ${b.kb >= 1024 ? `${(b.kb / 1024).toFixed(2)} MB` : `${b.kb} KB`})`);
            }
            if (bootStats.slowest.length) {
                lines.push('  Top tài nguyên khởi động nặng/chậm nhất:');
                for (const s of bootStats.slowest) {
                    lines.push(`    * ${s.dur}ms | ${s.kb >= 1024 ? `${(s.kb / 1024).toFixed(2)} MB` : `${s.kb} KB`} | ${s.shortUrl}`);
                }
            }
        }

        lines.push('', `[3. CÁC ĐỢT ĐỨNG / ĐÓNG BĂNG LUỒNG CHÍNH THẬT (>=${FREEZE_LOG_MIN_MS}ms, ${state.freezes.length} bản ghi)]`);

        const topFreezes = state.freezes.slice().sort((a, b) => (b.effectiveMs ?? b.durationMs) - (a.effectiveMs ?? a.durationMs)).slice(0, 40);
        if (!topFreezes.length) {
            lines.push(`  (Không ghi nhận đợt đứng thật nào >=${FREEZE_LOG_MIN_MS}ms — trình duyệt chạy mượt!)`);
        } else {
            for (const f of topFreezes) {
                lines.push(`  - [t=+${f.t}s] ${f.kind} ${f.durationMs}ms (block:${f.blockingMs}ms${f.renderMs ? `, render:${f.renderMs}ms` : ''}${f.styleLayoutMs ? `, layout:${f.styleLayoutMs}ms` : ''}) | card="${f.card}"`);
                for (const sc of f.scripts || []) {
                    lines.push(`      * ${sc.durMs}ms${sc.layoutMs ? ` (forcedLayout:${sc.layoutMs}ms)` : ''} [${sc.type}] ${sc.fn || sc.invoker || '(anon)'} @ ${sc.url}`);
                }
            }
        }

        lines.push('', `[3b. CÁC ĐỢT KHỰNG NHẸ 100–${FREEZE_LOG_MIN_MS - 1}ms (KHÔNG BẬT TOAST, ${state.microStalls.length} bản ghi)]`);
        if (!state.microStalls.length) {
            lines.push('  (Không ghi nhận khựng nhẹ 100–349ms!)');
        } else {
            const topMicro = state.microStalls.slice().sort((a, b) => (b.effectiveMs || b.durationMs) - (a.effectiveMs || a.durationMs)).slice(0, 15);
            for (const m of topMicro) {
                const topSc = m.scripts?.[0];
                const scTxt = topSc ? ` | ${topSc.durMs}ms ${topSc.fn || topSc.invoker || '(anon)'} @ ${topSc.url}` : '';
                lines.push(`  - [t=+${m.t}s] ${m.effectiveMs}ms (LoAF:${m.durationMs}ms, block:${m.blockingMs || 0}ms, render:${m.renderMs || 0}ms)${scTxt} | card="${m.card}"`);
            }
        }

        lines.push('', `[4. CÁC REQUEST / API CHẬM (>=${SLOW_API_MIN_MS}ms) HOẶC LỖI HTTP (${state.slowApis.length} bản ghi)]`);
        const topApis = state.slowApis.slice().sort((a, b) => b.ms - a.ms).slice(0, 40);
        if (!topApis.length) {
            lines.push(`  (Không có API nào chậm >=${SLOW_API_MIN_MS}ms hay bị lỗi!)`);
        } else {
            for (const a of topApis) {
                const sz = a.decodedKB ? `decoded=${a.decodedKB}KB xfer=${a.transferKB}KB` : (a.sizeKB ? `size=${a.sizeKB}KB enc=${a.encoding}` : '');
                const srcCaller = a.caller ? ` caller=${a.caller}` : '';
                lines.push(`  - [t=+${a.t}s] ${a.ms}ms [${a.src}${a.status ? ` ${a.status}` : ''}] ${a.method || ''} ${a.url} ${sz}${srcCaller} | card="${a.card}"`);
            }
        }

        lines.push('', `[5. GIẬT KHI CUỘN CHUỘT / SCROLL FPS (${state.scrollJanks.length} đợt)]`);
        if (!state.scrollJanks.length) {
            lines.push(`  (Không ghi nhận giật cuộn; FPS đo gần nhất: ${state.lastScrollFps ?? 'chưa cuộn'})`);
        } else {
            for (const j of state.scrollJanks) {
                lines.push(`  - [t=+${j.t}s] ${j.avgFps} FPS (maxFrameGap=${j.maxFrameMs}ms) | card="${j.card}"`);
            }
        }

        lines.push('', `[6. ẢNH CHỤP DOM / GPU / CÀI ĐẶT HIỆU NĂNG (${state.domSnapshots.length} mốc)]`);
        for (const s of state.domSnapshots) {
            lines.push(`  - [t=+${s.t}s] ${s.reason} | card="${s.card}" | chatTotal=${s.chatTotalMessages} | renderedMes=${s.renderedMes} | DOM=${s.totalDomNodes} | iframes=${s.iframes} | canvas=${s.canvases} | svg=${s.svgs} | feTurb=${s.feTurbulence} | shadowHosts=${s.shadowHosts} | b64Imgs=${s.base64Imgs} | heap=${s.heap ? `${s.heap.usedMB}/${s.heap.limitMB}MB` : 'N/A'}`);
            lines.push(`      UI Settings : ${JSON.stringify(s.uiSettings)}`);
            if (s.cardScripts?.length) {
                lines.push(`      Card Scripts: ${s.cardScripts.join(' | ')}`);
            }
        }

        lines.push('', `[7. DÒNG THỜI GIAN SỰ KIỆN (${state.events.length} mốc gần nhất)]`);
        for (const ev of state.events.slice(-60)) {
            lines.push(`  [t=+${ev.t}s] [${ev.tag}] ${ev.detail}`);
        }

        if (state.errors.length) {
            lines.push('', `[8. LỖI JAVASCRIPT PHÁT SINH (${state.errors.length})]`);
            for (const er of state.errors) {
                lines.push(`  - [t=+${er.t}s] ${er.msg} @ ${er.src} (card="${er.card}")`);
            }
        }

        if (preSendTraces.length) {
            lines.push('', `[9. PRESENDTRACER — ĐỘ TRỄ TRƯỚC KHI GỬI (${preSendTraces.length} lượt gần nhất)]`);
            for (const tr of preSendTraces) {
                const st = tr.stages;
                lines.push(`  - [${tr.at}] trigger=${tr.trigger} end=${tr.endReason} frontend=${st.frontendMs ?? 0}ms backend=${st.backendWait}ms total=${st.totalMs}ms | save=${st.saveChat}ms(${tr.apis.saveChat.count}) wi=${st.worldinfo}ms(${tr.apis.worldinfo.count}) tok=${st.tokenizers}ms(${tr.apis.tokenizers.count}) regex=${st.regex}ms prompt=${st.promptAssembly}ms listeners=${st.listeners}ms firstByte=${st.firstByte}ms`);
                if (tr.tokenCallers?.length) {
                    lines.push(`      tokenCallers: ${tr.tokenCallers.map((c) => `${c.caller}(${c.count}req/${c.ms}ms)`).join(', ')}`);
                }
                for (const sc of tr.slowScripts || []) {
                    lines.push(`      * ${sc.durMs}ms ${sc.fn} @ ${sc.url}`);
                }
            }
        }

        lines.push('');
        return lines.join('\n');
    }

    function downloadReport() {
        captureDomSnapshot('before_export');
        const text = buildReportText();
        const d = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        const fname = `ST-LiveLag-Report-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.log`;
        const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = fname;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }

    // -------------------------------------------------------------------------
    // 9. Zero-Clutter Auto-Hide Toast + On-Demand Detail Panel (Shadow DOM)
    //    Hidden by default when smooth; appears briefly ONLY on freeze >= 500ms
    //    and auto-hides after 90 seconds, or opens anytime from ST-SpeedBoost.
    // -------------------------------------------------------------------------
    /** @type {HTMLElement | null} */
    let uiHostEl = null;
    /** @type {HTMLElement | null} */
    let uiPanelEl = null;
    /** @type {HTMLElement | null} */
    let uiBadgeEl = null;
    /** @type {HTMLElement | null} */
    let uiSummaryEl = null;
    /** @type {any} */
    let autoHideTimer = null;
    /** @type {Set<(snap: any) => void>} */
    const subscribers = new Set();

    function getSummary() {
        const heap = getHeapSnapshot();
        return {
            version: VERSION,
            realFreezeCount: state.realFreezeCount,
            microStallCount: state.microStalls.length,
            maxFreezeMs: state.maxFreezeMs,
            slowApiCount: state.slowApis.length,
            scrollJankCount: state.scrollJanks.length,
            lastScrollFps: state.lastScrollFps,
            activeCard: state.activeCard,
            gpuRenderer: state.gpu.renderer,
            gpuWarning: state.gpu.warning,
            heapMB: heap ? heap.usedMB : null,
            reloadCount: state.reloadCount,
        };
    }

    function notifySubscribers() {
        if (!subscribers.size) return;
        const snap = getSummary();
        subscribers.forEach((fn) => {
            try { fn(snap); } catch {}
        });
    }

    function clearAutoHideTimer() {
        if (autoHideTimer) {
            clearTimeout(autoHideTimer);
            autoHideTimer = null;
        }
    }

    function scheduleAutoHide() {
        clearAutoHideTimer();
        autoHideTimer = setTimeout(() => {
            autoHideTimer = null;
            if (uiPanelEl && uiPanelEl.classList.contains('open')) return;
            hideHost();
        }, AUTO_HIDE_MS);
    }

    function hideHost() {
        clearAutoHideTimer();
        if (uiPanelEl) uiPanelEl.classList.remove('open');
        if (uiHostEl) uiHostEl.style.display = 'none';
    }

    function showFreezeAlertToast() {
        if (!uiHostEl) mountWidget();
        if (!uiHostEl) return;
        uiHostEl.style.display = 'block';
        updateBadge();
        if (!uiPanelEl || !uiPanelEl.classList.contains('open')) {
            scheduleAutoHide();
        }
    }

    function openPanel() {
        ensureEnvProbed();
        if (!uiHostEl) mountWidget();
        if (!uiHostEl || !uiPanelEl) return;
        clearAutoHideTimer();
        uiHostEl.style.display = 'block';
        uiPanelEl.classList.add('open');
        updateBadge();
    }

    async function copyReport() {
        captureDomSnapshot('before_copy');
        try {
            await navigator.clipboard.writeText(buildReportText());
            return true;
        } catch {
            downloadReport();
            return false;
        }
    }

    function resetData() {
        clearPersistTimer();
        persistDirty = false;
        state.bootAt = new Date().toISOString();
        state.reloadCount = 0;
        state.events.length = 0;
        state.microStalls.length = 0;
        state.freezes.length = 0;
        state.slowApis.length = 0;
        state.scrollJanks.length = 0;
        state.errors.length = 0;
        state.domSnapshots.length = 0;
        state.maxFreezeMs = 0;
        state.realFreezeCount = 0;
        state.lastScrollFps = null;
        try { getPersistStorage()?.removeItem?.(LAGLOG_STORAGE_KEY); } catch {}
        isHydrating = true;
        try {
            addEvent('RESET', 'Đã xóa dữ liệu cũ — sẵn sàng đo thẻ mới');
        } finally {
            isHydrating = false;
        }
        updateBadge();
        if (!uiPanelEl || !uiPanelEl.classList.contains('open')) {
            hideHost();
        }
        notifySubscribers();
    }

    function updateBadge() {
        if (!uiBadgeEl) return;
        const hot = state.realFreezeCount > 0;
        uiBadgeEl.style.borderColor = hot ? '#ef4444' : '#10b981';
        uiBadgeEl.textContent = hot
            ? `📊 LagLog • ${state.realFreezeCount} đơ (${(state.maxFreezeMs / 1000).toFixed(1)}s)`
            : `📊 LagLog • Mượt${state.lastScrollFps ? ` (${state.lastScrollFps}fps)` : ''}`;
        if (uiSummaryEl) {
            const heap = getHeapSnapshot();
            uiSummaryEl.innerHTML =
                `<div><b>GPU:</b> ${escapeHtml(state.gpu.renderer)}</div>` +
                (state.gpu.warning ? `<div style="color:#fcd34d;margin-top:3px;">⚠️ ${escapeHtml(state.gpu.warning)}</div>` : '') +
                `<div style="margin-top:4px;"><b>Thẻ:</b> ${escapeHtml(state.activeCard)}</div>` +
                `<div><b>Đơ thật ≥${FREEZE_ALERT_MIN_MS}ms:</b> ${state.realFreezeCount} lần${state.maxFreezeMs ? ` (nặng nhất: <b>${state.maxFreezeMs} ms</b>)` : ' (Mượt!)'}</div>` +
                `<div><b>API chậm/lỗi:</b> ${state.slowApis.length} | <b>Giật cuộn:</b> ${state.scrollJanks.length} | <b>Heap:</b> ${heap ? `${heap.usedMB} MB` : 'N/A'}</div>`;
        }
    }

    function escapeHtml(s) {
        return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function mountWidget() {
        if (!document.body || document.getElementById('st-lag-profiler-host')) return;
        const host = document.createElement('div');
        host.id = 'st-lag-profiler-host';
        // Hidden by default — zero floating icon clutter while ST is smooth!
        host.style.cssText = 'display:none;position:fixed;bottom:14px;right:14px;z-index:2147483000;font-family:Segoe UI,system-ui,sans-serif;';
        const shadow = host.attachShadow({ mode: 'open' });
        shadow.innerHTML = `
          <style>
            .toast-row { display:flex; align-items:center; justify-content:flex-end; gap:5px; }
            .pill {
              background: rgba(15, 23, 42, 0.94); color: #e2e8f0; border: 1.5px solid #ef4444;
              border-radius: 999px; padding: 6px 12px; font-size: 12px; font-weight: 700;
              cursor: pointer; box-shadow: 0 4px 16px rgba(0,0,0,0.45); user-select: none;
            }
            .pill:hover { filter: brightness(1.15); }
            .pill-x {
              background: rgba(15, 23, 42, 0.92); color: #cbd5e1; border: 1px solid #475569;
              border-radius: 999px; width: 26px; height: 26px; font-size: 12px; font-weight: 700;
              cursor: pointer; display: grid; place-items: center; padding: 0;
            }
            .pill-x:hover { background: #334155; color: #fff; }
            .panel {
              display: none; width: 326px; max-width: calc(100vw - 28px);
              background: rgba(15, 23, 42, 0.97); color: #e2e8f0; border: 1px solid #3b4f85;
              border-radius: 14px; padding: 12px 14px; margin-bottom: 8px; font-size: 12px;
              line-height: 1.45; box-shadow: 0 12px 32px rgba(0,0,0,0.6);
            }
            .panel.open { display: block; }
            .title { display:flex; justify-content:space-between; align-items:center; font-weight:700; font-size:13px; margin-bottom:8px; color:#a5b4fc; }
            .btns { display:flex; flex-wrap:wrap; gap:6px; margin-top:10px; }
            button {
              border:none; border-radius:8px; padding:6px 10px; font-size:12px; font-weight:600;
              cursor:pointer; font-family:inherit;
            }
            .b-pri { background:#4f46e5; color:#fff; flex:1; }
            .b-sec { background:#1e293b; color:#e2e8f0; border:1px solid #334155; }
            .b-pri:hover, .b-sec:hover { filter:brightness(1.15); }
            .foot { font-size:11px; color:#94a3b8; margin-top:8px; }
          </style>
          <div class="panel" id="panel">
            <div class="title">
              <span>📡 ST-LagProfiler v${VERSION}</span>
              <button class="b-sec" id="btnClose" style="padding:2px 7px;" title="Đóng bảng">✕</button>
            </div>
            <div id="summary">Đang theo dõi hiệu năng...</div>
            <div class="btns">
              <button class="b-pri" id="btnExport">⬇️ Tải Log Lag (.log)</button>
              <button class="b-sec" id="btnCopy">📋 Copy</button>
              <button class="b-sec" id="btnReset">🔄 Ghi lại</button>
            </div>
            <div class="foot">Tự ẩn khỏi màn hình khi mượt • Mở lại bất cứ lúc nào trong <b>Extensions → ⚡ ST-SpeedBoost</b>.</div>
          </div>
          <div class="toast-row">
            <button class="pill" id="btnPill">📊 LagLog • Mượt</button>
            <button class="pill-x" id="btnDismiss" title="Ẩn ngay (mở lại trong Extensions → ST-SpeedBoost)">✕</button>
          </div>
        `;
        document.body.appendChild(host);

        uiHostEl = host;
        uiPanelEl = shadow.getElementById('panel');
        uiBadgeEl = shadow.getElementById('btnPill');
        uiSummaryEl = shadow.getElementById('summary');

        uiBadgeEl?.addEventListener('click', () => {
            if (!uiPanelEl) return;
            const willOpen = !uiPanelEl.classList.contains('open');
            uiPanelEl.classList.toggle('open', willOpen);
            if (willOpen) clearAutoHideTimer();
            else scheduleAutoHide();
            updateBadge();
        });
        shadow.getElementById('btnClose')?.addEventListener('click', hideHost);
        shadow.getElementById('btnDismiss')?.addEventListener('click', hideHost);
        shadow.getElementById('btnExport')?.addEventListener('click', () => {
            downloadReport();
        });
        shadow.getElementById('btnCopy')?.addEventListener('click', async () => {
            const ok = await copyReport();
            if (ok) {
                const b = shadow.getElementById('btnCopy');
                if (b) {
                    b.textContent = '✅ Đã copy';
                    setTimeout(() => { b.textContent = '📋 Copy'; }, 1500);
                }
            }
        });
        shadow.getElementById('btnReset')?.addEventListener('click', resetData);
        updateBadge();
    }

    // Boot
    if (profilerEnabled || preSendTracerEnabled) {
        hydrateFromStorageOnce();
    }
    syncFetchWrapper();
    syncPersistListeners();
    if (preSendTracerEnabled) startPreSendTracer();
    if (profilerEnabled) {
        ensureEnvProbed();
        addEvent('BOOT', `ST-LagProfiler v${VERSION} khởi động | GPU: ${state.gpu.renderer}`);
        startRuntimeObservers({ buffered: true });
        startStHookPolling();
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', mountWidget, { once: true });
        } else {
            mountWidget();
        }
    }
    function setEnabled(next) {
        profilerEnabled = !!next;
        if (profilerEnabled) hydrateFromStorageOnce();
        syncFetchWrapper();
        syncPersistListeners();
        if (profilerEnabled) {
            ensureEnvProbed();
            if (!state.events.length) {
                addEvent('BOOT', `ST-LagProfiler v${VERSION} khởi động | GPU: ${state.gpu.renderer}`);
            }
            startRuntimeObservers({ buffered: false });
            startStHookPolling();
            if (document.readyState !== 'loading') mountWidget();
        } else {
            stopRuntimeObservers();
            if (hookTimer) { clearInterval(hookTimer); hookTimer = null; }
            hideHost();
        }
        notifySubscribers();
    }

    function getDiagnosisSnapshot() {
        const heap = getHeapSnapshot();
        return {
            preSendTraces: getPreSendTraces(),
            freezes: state.freezes.slice(-30),
            slowApis: state.slowApis.slice(-30),
            tokenWorkerStats: typeof globalThis.__ST_V12_TOKEN_WORKER_STATS__ === 'function'
                ? globalThis.__ST_V12_TOKEN_WORKER_STATS__()
                : null,
            iframeStats: globalThis.__ST_V9_IFRAME_SCHED_STATS__ || null,
            domStats: {
                heapMB: heap ? heap.usedMB : 0,
                domCount: typeof document !== 'undefined' ? document.getElementsByTagName('*').length : 0,
                iframeCount: typeof document !== 'undefined' ? document.getElementsByTagName('iframe').length : 0,
            },
        };
    }

    window.__ST_LAG_PROFILER__ = {
        isEnabled: () => profilerEnabled,
        setEnabled,
        isPreSendTracerEnabled: () => preSendTracerEnabled,
        setPreSendTracerEnabled,
        getPreSendTraces,
        clearPreSendTraces,
        getDiagnosisSnapshot,
        recordPreSendStage,
        version: VERSION,
        buildReportText,
        downloadReport,
        copyReport,
        flushPersist: flushPersistNow,
        reset: resetData,
        getSummary,
        openPanel,
        hideHost,
        showFreezeAlertToast,
        subscribe(fn) {
            if (typeof fn === 'function') subscribers.add(fn);
            return () => subscribers.delete(fn);
        },
        state,
    };
    try { window.dispatchEvent(new CustomEvent('st-lag-profiler-ready')); } catch {}
    return window.__ST_LAG_PROFILER__;
}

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
    toolVersion = '12.4.0',
    intervalMs = 300000,
    maxSamples = 6,
    initialDelayMs = 8000,
    retryDelayMs = 15000,
    maxInitialRetries = 4,
    v9CompatMode = false,
} = {}) {
    let disabled = false;
    let started = false;
    let intervalId = null;
    let initTimerId = null;
    let retryTimerId = null;
    let initialRetries = 0;
    let maxLtSinceLast = 0;
    let ltObs = null;
    let samplesSent = 0;

    const isCompatDisabled = () => Boolean(v9CompatMode || globalThis.__ST_V9_COMPAT_MODE__ === true);

    const ensureLongTaskObserver = () => {
        if (ltObs || disabled || isCompatDisabled() || typeof PerformanceObserver === 'undefined') return;
        try {
            ltObs = new PerformanceObserver((list) => {
                for (const e of list.getEntries()) {
                    if (e.duration > maxLtSinceLast) maxLtSinceLast = Math.round(e.duration);
                }
            });
            ltObs.observe({ entryTypes: ['longtask'] });
        } catch {
            ltObs = null;
        }
    };

    const stopReporting = () => {
        disabled = true;
        if (initTimerId) {
            clearTimeout(initTimerId);
            initTimerId = null;
        }
        if (retryTimerId) {
            clearTimeout(retryTimerId);
            retryTimerId = null;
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

    const scheduleInitialRetry = () => {
        if (disabled || samplesSent > 0 || retryTimerId || initialRetries >= maxInitialRetries) return;
        initialRetries++;
        retryTimerId = setTimeout(() => {
            retryTimerId = null;
            void runInitialAttempt();
        }, retryDelayMs);
        if (typeof retryTimerId?.unref === 'function') retryTimerId.unref();
    };

    const runInitialAttempt = async () => {
        if (disabled || samplesSent > 0) return;
        if (typeof document !== 'undefined' && document?.hidden) {
            scheduleInitialRetry();
            return;
        }
        const ok = await sendOnce();
        if (!ok && samplesSent === 0 && !disabled) {
            scheduleInitialRetry();
        }
    };

    function schedule() {
        if (started || disabled || isCompatDisabled()) return;
        started = true;
        ensureLongTaskObserver();
        initTimerId = setTimeout(() => {
            initTimerId = null;
            void runInitialAttempt();
        }, initialDelayMs);
        if (typeof initTimerId?.unref === 'function') initTimerId.unref();
        intervalId = setInterval(() => {
            if (!document?.hidden) void sendOnce();
        }, intervalMs);
        if (typeof intervalId?.unref === 'function') intervalId.unref();
    }

    return { sendOnce, schedule, destroy: stopReporting };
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
    const activeStore = sessStore || locStore;

    const wasDiscarded = Boolean(targetDocument.wasDiscarded);
    const navType = (() => {
        try {
            return targetWindow.performance?.getEntriesByType?.('navigation')?.[0]?.type || 'unknown';
        } catch {
            return 'unknown';
        }
    })();

    const prevRecord = readJson(activeStore);
    const now = Date.now();
    const tabId = (typeof prevRecord?.tabId === 'string' && prevRecord.tabId)
        ? prevRecord.tabId
        : `t_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const initialReport = {
        ...classifyTabResetEvent({ wasDiscarded, navType, prevRecord, now }),
        tabId,
        capturedAt: now,
        wasDiscarded,
        navType,
        prevHeapMB: prevRecord?.heapMB ?? null,
        currentHeapMB: getHeapMB(),
        v9CompatMode: Boolean(v9CompatMode),
    };

    const sessionState = {
        tabId,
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
        writeJson(activeStore, sessionState);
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
                tabId,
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
            return `[ST-TabForensics] tabId=${r.tabId || tabId} reason=${r.reasonCode} wasDiscarded=${r.wasDiscarded} nav=${r.navType} prevHeapMB=${r.prevHeapMB ?? 'n/a'} curHeapMB=${r.currentHeapMB ?? 'n/a'} v9Compat=${Boolean(sessionState.v9CompatMode)}`;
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

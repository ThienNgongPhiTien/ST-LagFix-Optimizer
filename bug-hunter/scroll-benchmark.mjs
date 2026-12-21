export const SCROLL_SPEED_PROFILES = [
    { name: 'ULTRA_SLOW_3px', mode: 'raf_step', step: 3, maxFrames: 260 },
    { name: 'SLOW_WHEEL_24px', mode: 'wheel', deltaY: 24, count: 60, delayMs: 22 },
    { name: 'MED_WHEEL_120px', mode: 'wheel', deltaY: 120, count: 35, delayMs: 18 },
    { name: 'FAST_WHEEL_420px', mode: 'wheel', deltaY: 420, count: 28, delayMs: 16 },
];

const TRACE_WANTED_EVENTS = new Set([
    'Layout',
    'UpdateLayoutTree',
    'Paint',
    'PrePaint',
    'CompositeLayers',
    'RasterTask',
    'Decode Image',
    'EvaluateScript',
    'FunctionCall',
    'MinorGC',
    'MajorGC',
    'TimerFire',
    'EventDispatch',
    'Commit',
    'AnimationFrame',
]);

const TRACE_NON_MAIN_EVENTS = new Set(['RasterTask', 'Decode Image', 'Commit']);

export function summarizeTraceEvents(traceEvents = [], frameCount = 0) {
    const stats = {};
    for (let i = 0; i < traceEvents.length; i++) {
        const evItem = traceEvents[i];
        if (!evItem || evItem.ph !== 'X' || typeof evItem.dur !== 'number') continue;
        if (!TRACE_WANTED_EVENTS.has(evItem.name)) continue;
        const ms = evItem.dur / 1000;
        let st = stats[evItem.name];
        if (!st) {
            st = { n: 0, sumMs: 0, maxMs: 0 };
            stats[evItem.name] = st;
        }
        st.n++;
        st.sumMs += ms;
        if (ms > st.maxMs) st.maxMs = ms;
    }
    const topTrace = Object.entries(stats)
        .map(([ev, v]) => ({ ev, n: v.n, sumMs: +v.sumMs.toFixed(1), maxMs: +v.maxMs.toFixed(2) }))
        .sort((a, b) => b.sumMs - a.sumMs)
        .slice(0, 10);
    const cpuMainSumMs = Object.entries(stats)
        .filter(([k]) => !TRACE_NON_MAIN_EVENTS.has(k))
        .reduce((acc, [, v]) => acc + v.sumMs, 0);
    const denom = Math.max(1, Number(frameCount) || 1);
    const cpuMsPerFrame = +(cpuMainSumMs / denom).toFixed(2);
    const headroomFps = Math.round(1000 / Math.max(0.1, cpuMsPerFrame));
    return {
        cpuMainSumMs: +cpuMainSumMs.toFixed(1),
        cpuMsPerFrame,
        headroomFps,
        updateLayoutTreeCount: stats.UpdateLayoutTree?.n || 0,
        paintCount: stats.Paint?.n || 0,
        layoutCount: stats.Layout?.n || 0,
        functionCallCount: stats.FunctionCall?.n || 0,
        timerFireMaxMs: +(stats.TimerFire?.maxMs || 0).toFixed(2),
        majorGcMs: +(stats.MajorGC?.sumMs || 0).toFixed(1),
        majorGcMaxMs: +(stats.MajorGC?.maxMs || 0).toFixed(2),
        topTrace,
    };
}

export function summarizeFrameDeltas(deltas = []) {
    const sorted = [...deltas].sort((a, b) => a - b);
    const avg = sorted.reduce((acc, v) => acc + v, 0) / Math.max(1, sorted.length);
    const p50 = sorted.length ? sorted[Math.floor(sorted.length * 0.5)] : 0;
    const p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0;
    const maxMs = sorted.length ? sorted[sorted.length - 1] : 0;
    return {
        frames: sorted.length,
        vsyncFps: avg > 0 ? Math.round(1000 / avg) : 0,
        avgMs: +avg.toFixed(2),
        p50: +p50.toFixed(2),
        p95: +p95.toFixed(2),
        maxMs: +maxMs.toFixed(2),
        gt12: sorted.filter((x) => x > 12).length,
        gt20: sorted.filter((x) => x > 20).length,
    };
}

export async function runScrollSpeedProfile({
    send,
    evaluate,
    selector = '#chat',
    profile,
    traceCollector = null,
    settleBeforeMs = 200,
    evalTimeoutMs = 30000,
}) {
    const selJson = JSON.stringify(String(selector || '#chat'));
    const rect = await evaluate(`(() => {
        const el = document.querySelector(${selJson});
        if (!el) return null;
        el.scrollTop = 0;
        const r = el.getBoundingClientRect();
        return {
            x: Math.round(r.left + Math.min(r.width / 2, Math.max(10, r.width - 20))),
            y: Math.round(r.top + Math.min(r.height / 2, Math.max(10, r.height - 20))),
            initScrollH: el.scrollHeight,
            maxScroll: Math.max(0, el.scrollHeight - el.clientHeight),
        };
    })()`, evalTimeoutMs);
    if (!rect) return null;

    await evaluate(`(() => {
        const el = document.querySelector(${selJson});
        window.__stBench = { raf: [], loafs: [], longTasks: [], shJumps: 0, shShiftPx: 0, lastSH: ${rect.initScrollH}, scrollEvt: 0, stop: false };
        if (typeof ResizeObserver !== 'undefined' && el) {
            window.__stBench._ro = new ResizeObserver(() => {
                const cur = el.scrollHeight;
                const d = Math.abs(cur - window.__stBench.lastSH);
                if (d >= 2) {
                    window.__stBench.shJumps++;
                    window.__stBench.shShiftPx += d;
                    window.__stBench.lastSH = cur;
                }
            });
            try { window.__stBench._ro.observe(el); } catch {}
        }
        window.__stBench._onS = () => { window.__stBench.scrollEvt++; };
        el?.addEventListener('scroll', window.__stBench._onS, { passive: true });
        if (typeof PerformanceObserver !== 'undefined') {
            try {
                window.__stBench._loaf = new PerformanceObserver((list) => {
                    for (const e of list.getEntries()) {
                        window.__stBench.loafs.push({
                            d: Math.round(e.duration || 0),
                            b: Math.round(e.blockingDuration || 0),
                            s: (e.scripts || []).slice(0, 3).map((x) => ({
                                d: Math.round(x.duration || 0),
                                u: String(x.sourceURL || '').slice(-55),
                                inv: String(x.invoker || '').slice(0, 40),
                            })),
                        });
                    }
                });
                window.__stBench._loaf.observe({ type: 'long-animation-frame', buffered: false });
            } catch {}
            try {
                window.__stBench._lt = new PerformanceObserver((list) => {
                    for (const e of list.getEntries()) window.__stBench.longTasks.push(e.duration || 0);
                });
                window.__stBench._lt.observe({ entryTypes: ['longtask'] });
            } catch {}
        }
    })()`, evalTimeoutMs);

    if (settleBeforeMs > 0) await new Promise((r) => setTimeout(r, settleBeforeMs));

    if (traceCollector?.start) await traceCollector.start();

    if (profile.mode === 'raf_step') {
        await evaluate(`(async () => {
            const el = document.querySelector(${selJson});
            const maxP = Math.max(0, el ? el.scrollHeight - el.clientHeight : 0);
            let last = performance.now(), pos = 0, dir = 1, n = 0;
            await new Promise((done) => {
                const tick = (now) => {
                    const dt = now - last;
                    if (n > 0 && dt > 0 && dt < 2000) window.__stBench.raf.push(dt);
                    last = now;
                    pos += dir * ${Number(profile.step) || 3};
                    if (pos >= maxP) { pos = maxP; dir = -1; }
                    if (pos <= 0 && dir === -1) return done();
                    if (el && maxP > 0) el.scrollTop = pos;
                    if (++n >= ${Number(profile.maxFrames) || 260}) return done();
                    requestAnimationFrame(tick);
                };
                requestAnimationFrame(tick);
            });
        })()`, evalTimeoutMs);
    } else {
        await evaluate(`(() => {
            let last = performance.now();
            const pump = () => {
                if (window.__stBench?.stop) return;
                requestAnimationFrame((now) => {
                    const dt = now - last;
                    if (dt > 0 && dt < 2000) window.__stBench.raf.push(dt);
                    last = now;
                    pump();
                });
            };
            pump();
        })()`, evalTimeoutMs);
        const steps = Math.max(1, Number(profile.count) || 40);
        const delayMs = Math.max(0, Number(profile.delayMs) || 18);
        const deltaY = Number(profile.deltaY) || 120;
        for (let i = 0; i < steps; i++) {
            await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: rect.x, y: rect.y, deltaX: 0, deltaY });
            if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
        }
        await new Promise((r) => setTimeout(r, 180));
        for (let i = 0; i < steps; i++) {
            await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: rect.x, y: rect.y, deltaX: 0, deltaY: -deltaY });
            if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
        }
        await new Promise((r) => setTimeout(r, 200));
    }

    const traceEvents = traceCollector?.end ? await traceCollector.end() : [];

    const raw = await evaluate(`(() => {
        const b = window.__stBench;
        if (!b) return null;
        b.stop = true;
        try { b._ro?.disconnect(); } catch {}
        try { b._loaf?.disconnect(); } catch {}
        try { b._lt?.disconnect(); } catch {}
        const el = document.querySelector(${selJson});
        el?.removeEventListener('scroll', b._onS);
        const endSH = el ? el.scrollHeight : b.lastSH;
        const endDiff = Math.abs(endSH - b.lastSH);
        return {
            raf: b.raf,
            scrollEvt: b.scrollEvt,
            shJumps: b.shJumps + (endDiff >= 2 ? 1 : 0),
            shShiftPx: b.shShiftPx + (endDiff >= 2 ? endDiff : 0),
            loafs: b.loafs.slice(0, 8),
            longTaskCount: b.longTasks.length,
            tbtMs: Math.round(b.longTasks.reduce((acc, d) => acc + Math.max(0, d - 50), 0)),
            domNodes: document.getElementsByTagName('*').length,
            iframes: document.querySelectorAll('iframe').length,
            heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
        };
    })()`, evalTimeoutMs);

    if (!raw) return null;
    const frames = summarizeFrameDeltas(raw.raf);
    const trace = traceEvents.length ? summarizeTraceEvents(traceEvents, frames.frames) : null;
    return {
        speed: profile.name,
        ...frames,
        scrollEvt: raw.scrollEvt,
        shJumps: raw.shJumps,
        shShiftPx: raw.shShiftPx,
        longTaskCount: raw.longTaskCount,
        tbtMs: raw.tbtMs,
        loafs: raw.loafs,
        domNodes: raw.domNodes,
        iframes: raw.iframes,
        heapMB: raw.heapMB,
        trace,
    };
}

// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));

/**
 * Builds a deterministic mock browser environment for `runFullBrowserDiagnosis` & probe tests.
 * @param {Record<string, any>} [opts]
 */
function createMockBrowserEnv(opts = {}) {
    const scrollable = opts.scrollable !== false;
    const origScrollTop = opts.origScrollTop ?? 420;
    const origScrollBehavior = opts.origScrollBehavior ?? 'smooth';
    let scrollMutations = 0;
    let disconnectCount = 0;
    let loseContextCalled = 0;
    let fakeNow = 1000;

    const chatEl = {
        id: 'chat',
        scrollHeight: scrollable ? 2400 : 500,
        clientHeight: 500,
        _scrollTop: origScrollTop,
        get scrollTop() { return this._scrollTop; },
        set scrollTop(v) {
            scrollMutations++;
            this._scrollTop = v;
        },
        style: { scrollBehavior: origScrollBehavior },
        children: Array.from({ length: opts.renderedMes ?? 7 }, () => ({
            classList: { contains: (c) => c === 'mes' },
        })),
        getElementsByTagName: () => ({ length: opts.chatDomCount ?? 1800 }),
        getBoundingClientRect: () => ({ top: 0, left: 0, width: 800, height: 500 }),
    };

    const formSheldEl = {
        id: 'form_sheld',
        offsetHeight: 92,
        getBoundingClientRect: () => ({ top: 500, left: 0, width: 800, height: 92 }),
    };

    const bg1El = { id: 'bg1' };
    const sheldEl = { id: 'sheld' };
    const drawerEl = { className: 'drawer-content openDrawer' };
    const firstMesEl = { className: 'mes' };

    const stylesByEl = new Map([
        [bg1El, { backdropFilter: opts.bgBlur ?? 'none', backgroundAttachment: opts.bgAttach ?? 'scroll' }],
        [sheldEl, { backdropFilter: opts.sheldBlur ?? 'none', backgroundAttachment: 'scroll' }],
        [chatEl, { backdropFilter: 'none', maskImage: opts.chatMask ?? 'none', backgroundAttachment: 'scroll' }],
        [formSheldEl, { backdropFilter: 'none', backgroundAttachment: 'scroll', height: '92px' }],
        [drawerEl, { backdropFilter: 'blur(0px)', backgroundAttachment: 'scroll' }],
        [firstMesEl, { backdropFilter: 'none', textShadow: opts.mesTextShadow ?? 'none', backgroundAttachment: 'scroll' }],
    ]);

    const rootClasses = new Set(opts.rootClasses ?? ['st-smooth-gpu', 'st-cv-auto', 'st-no-shadow', 'st-root-scroll-clip']);
    const bodyClasses = new Set(opts.bodyClasses ?? ['noShadows']);

    const mockGl = {
        RENDERER: 0x1F01,
        VENDOR: 0x1F00,
        getExtension(name) {
            if (name === 'WEBGL_debug_renderer_info') {
                return { UNMASKED_RENDERER_WEBGL: 0x9246, UNMASKED_VENDOR_WEBGL: 0x9245 };
            }
            if (name === 'WEBGL_lose_context') {
                return { loseContext: () => { loseContextCalled++; } };
            }
            return null;
        },
        getParameter(param) {
            if (param === 0x9246) return opts.gpuRenderer ?? 'ANGLE (NVIDIA GeForce RTX 4070 Direct3D11)';
            if (param === 0x9245) return opts.gpuVendor ?? 'Google Inc. (NVIDIA)';
            return 'WebGL';
        },
    };

    const imgs = opts.imgs ?? [
        { src: 'https://127.0.0.1:8000/user/images/normal.png' },
        { src: `data:image/png;base64,${'A'.repeat(4000)}` },
    ];

    const scripts = opts.scripts ?? [
        { src: 'http://127.0.0.1:8000/scripts/extensions/third-party/ST-SpeedBoost/index.js?v=1' },
        { src: 'http://127.0.0.1:8000/scripts/extensions/third-party/TavernHelper/bundle.js' },
    ];
    const links = opts.links ?? [
        { href: 'http://127.0.0.1:8000/scripts/extensions/third-party/ST-SpeedBoost/style.css', rel: 'stylesheet' },
    ];

    const doc = {
        hidden: false,
        documentElement: {
            classList: { contains: (c) => rootClasses.has(c) },
            style: { getPropertyValue: (p) => (p === '--shadowWidth' ? '0px' : '') },
        },
        body: {
            classList: { contains: (c) => bodyClasses.has(c) },
        },
        createElement(tag) {
            if (tag === 'canvas') {
                return { getContext: (kind) => (kind === 'webgl2' ? mockGl : null) };
            }
            return { tagName: tag.toUpperCase(), style: {} };
        },
        getElementById(id) {
            if (id === 'chat') return chatEl;
            if (id === 'form_sheld') return formSheldEl;
            if (id === 'bg1') return bg1El;
            if (id === 'sheld') return sheldEl;
            return null;
        },
        querySelector(sel) {
            if (sel === '#chat') return chatEl;
            if (sel === '#form_sheld') return formSheldEl;
            if (sel === '#bg1') return bg1El;
            if (sel === '#sheld') return sheldEl;
            if (sel === '.drawer-content.openDrawer' || sel === '.drawer-content') return drawerEl;
            if (sel === '#chat .mes') return firstMesEl;
            return null;
        },
        querySelectorAll(sel) {
            if (sel === '#chat > .mes') return chatEl.children;
            if (sel === '.st-mes-cv-virt') return { length: opts.cvVirtMes ?? 0 };
            if (sel === 'iframe[data-st-lazy-deferred="1"]') return { length: opts.iframeDeferred ?? 1 };
            if (sel === 'script[src]') return scripts;
            if (sel === 'link[href]') return links;
            return [];
        },
        getElementsByTagName(tag) {
            if (tag === '*') return { length: opts.domCount ?? 2500 };
            if (tag === 'iframe') return { length: opts.iframeTotal ?? 2 };
            if (tag === 'svg') return { length: opts.svgCount ?? 4 };
            if (tag === 'feTurbulence') return { length: opts.feTurbulenceCount ?? 0 };
            if (tag === 'img') return imgs;
            return [];
        },
    };

    const loafEntriesToEmit = opts.loafEntriesToEmit ?? [];
    class MockPerformanceObserver {
        static supportedEntryTypes = ['long-animation-frame', 'longtask'];
        /** @param {(list: any) => void} cb */
        constructor(cb) {
            this._cb = cb;
            this._disconnected = false;
        }
        observe() {
            if (loafEntriesToEmit.length > 0 && !this._disconnected) {
                queueMicrotask(() => {
                    if (!this._disconnected) {
                        this._cb({ getEntries: () => loafEntriesToEmit });
                    }
                });
            }
        }
        disconnect() {
            this._disconnected = true;
            disconnectCount++;
        }
    }

    const frameStepMs = opts.frameStepMs ?? 16.6;
    const rafTimers = new Set();
    let nextRafId = 1;
    const rafMap = new Map();

    const win = {
        document: doc,
        PerformanceObserver: MockPerformanceObserver,
        __ST_SB_LOADED_VERSION__: opts.loadedVersion ?? '14.0.4',
        __ST_V12_WASM_BRIDGE__: { getStats: () => ({ ready: true, disabled: false, memoryBytes: 1048576 }) },
        __ST_V12_TOKEN_WORKER_STATS__: () => ({ enabled: true, workerHits: 12, serverFallbacks: 0 }),
        __ST_OBSERVER_COALESCER_V14__: { getStats: () => ({ coalesced: 5, flushed: 2, droppedDetachedAdded: 1, preservedRemoved: 0 }) },
        __ST_SQLITE_STATS__: { walBytes: opts.walBytes ?? (2 * 1048576) },
        __ST_TAB_FORENSICS__: { getReport: () => ({ entries: [] }) },
        SillyTavern: {
            getContext: () => ({
                name2: opts.cardName ?? 'Aria Companion',
                chat: Array.from({ length: opts.chatTotal ?? 10 }, () => ({
                    mes: 'SECRET_CHAT_MESSAGE_NEVER_LEAK sk-secret-key-12345',
                })),
            }),
        },
        navigator: {
            userAgent: opts.userAgent ?? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/135.0.0.0 Safari/537.36 Edg/135.0.0.0',
            hardwareConcurrency: 12,
            deviceMemory: 8,
            serviceWorker: { controller: {} },
            storage: { estimate: async () => ({ usage: 12 * 1048576, quota: 2048 * 1048576 }) },
        },
        performance: {
            now: () => fakeNow,
            memory: {
                usedJSHeapSize: (opts.heapUsedMB ?? 420) * 1048576,
                jsHeapSizeLimit: 4096 * 1048576,
            },
            getEntriesByType: (type) => (type === 'resource' ? [
                { name: 'http://127.0.0.1:8000/scripts/extensions/third-party/TavernHelper/bundle.js?v=9', duration: 48 },
                { name: 'http://127.0.0.1:8000/scripts/extensions/third-party/ST-SpeedBoost/index.js', duration: 12 },
            ] : []),
        },
        getComputedStyle(el, pseudo) {
            if (el === sheldEl && pseudo === '::before') {
                return { backdropFilter: opts.sheldBeforeBlur ?? 'none', backgroundAttachment: 'scroll' };
            }
            return stylesByEl.get(el) || { backdropFilter: 'none', backgroundAttachment: 'scroll', textShadow: 'none' };
        },
        requestAnimationFrame(cb) {
            const id = nextRafId++;
            const t = setTimeout(() => {
                rafTimers.delete(t);
                rafMap.delete(id);
                fakeNow += frameStepMs;
                cb(fakeNow);
            }, 1);
            rafTimers.add(t);
            rafMap.set(id, t);
            return id;
        },
        cancelAnimationFrame(id) {
            const t = rafMap.get(id);
            if (t) {
                clearTimeout(t);
                rafTimers.delete(t);
                rafMap.delete(id);
            }
        },
        setTimeout,
        clearTimeout,
    };

    const fetchFn = async (url) => {
        if (url.includes('manifest.json')) {
            return { ok: true, json: async () => ({ version: opts.diskVersion ?? '14.0.4' }) };
        }
        if (url.includes('/api/plugins/st-lagfix-server/health')) {
            fakeNow += (opts.serverRttMs ?? 12);
            if (opts.pluginOffline) return { ok: false, status: 404 };
            return { ok: true, status: 200, json: async () => ({ ok: true }) };
        }
        if (url === '/version') {
            fakeNow += (opts.serverRttMs ?? 18);
            return { ok: true, status: 200, json: async () => ({ pkgVersion: '1.12.0' }) };
        }
        return { ok: false, status: 404 };
    };

    return {
        win,
        doc,
        chatEl,
        fetchFn,
        getStats: () => ({
            scrollMutations,
            disconnectCount,
            loseContextCalled,
            origScrollTop,
            origScrollBehavior,
        }),
    };
}

test('V14-7 invariants: ST_SPEEDBOOST_FILES registers browser-doctor.js, standalone imports only, line budgets & telemetry version hook', async () => {
    const { ST_SPEEDBOOST_FILES } = await import('../modules/st-workspace.mjs');
    assert.equal(ST_SPEEDBOOST_FILES.includes('browser-doctor.js'), true);

    const bdSrc = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/browser-doctor.js'), 'utf8');
    assert.equal(/from\s+['"][^'"]*modules\//.test(bdSrc), false, 'browser-doctor.js must never import from modules/');
    assert.equal(/from\s+['"]node:/.test(bdSrc), false, 'browser-doctor.js must never import Node built-ins');
    assert.equal(bdSrc.includes('shared-constants'), false, 'browser-doctor.js must stay standalone');

    const indexLines = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    assert.ok(indexLines < 650, `extensions/ST-SpeedBoost/index.js must stay < 650 lines, got ${indexLines}`);

    const patcherLines = fs.readFileSync(path.join(REPO_ROOT, 'modules/patcher.mjs'), 'utf8').split(/\r?\n/).length;
    assert.ok(patcherLines < 600, `modules/patcher.mjs must stay < 600 lines, got ${patcherLines}`);

    const { createTelemetryReporter } = await import('../extensions/ST-SpeedBoost/diagnostics-telemetry.js');
    const prevVer = /** @type {any} */ (globalThis).__ST_SB_LOADED_VERSION__;
    try {
        const rep = createTelemetryReporter({ toolVersion: '14.0.4', v9CompatMode: true });
        assert.equal(/** @type {any} */ (globalThis).__ST_SB_LOADED_VERSION__, '14.0.4');
        rep.destroy();
    } finally {
        if (prevVer === undefined) delete /** @type {any} */ (globalThis).__ST_SB_LOADED_VERSION__;
        else /** @type {any} */ (globalThis).__ST_SB_LOADED_VERSION__ = prevVer;
    }
});

test('V14-7 evaluateBrowserDoctorReport: detects all critical/warning bottlenecks, folds lagSnapshot without duplicates, and scores healthy ok >= 90', async () => {
    const { evaluateBrowserDoctorReport } = await import('../extensions/ST-SpeedBoost/browser-doctor.js');

    // 1. Healthy baseline
    const healthy = evaluateBrowserDoctorReport({
        gpu: { supported: true, renderer: 'ANGLE (NVIDIA RTX 4070)', vendor: 'NVIDIA', isSoftwareRenderer: false },
        css: { activeBlurTargets: [], chatMaskImage: false, fixedBgTargets: [], mesTextShadow: false, rootFlags: { smoothGpu: true, cvAuto: true, v9Compat: false } },
        dom: { domCount: 2200, chatDomCount: 1400, renderedMes: 10, chatTotal: 10, cvVirtMes: 0, iframeTotal: 2, iframeDeferred: 1, iframeActive: 1, svgCount: 3, feTurbulenceCount: 0, base64ImgCount: 0, base64ImgKB: 0, cardLabel: 'Clean Card' },
        exts: { extensions: [], totalCount: 2, hasPipelineProfiler: false, hasMoonlitTheme: false },
        runtime: { loadedVersion: '14.0.4', diskVersion: '14.0.4', versionStale: false, heapUsedMB: 450, heapLimitMB: 4096, heapPct: 11, sqliteWalMB: 2.5, serverRttMs: 14, serverOnline: true, serverPluginOnline: true },
        prefs: { v9CompatMode: false, smoothGpuBoost: true, contentVisibility: true },
        perf: { idle: { fps: 60, avgMs: 16.6, p95Ms: 17.5, maxMs: 20, frameCount: 40, estimatedHz: 60 }, scroll: { fps: 59.5, avgMs: 16.8, p95Ms: 19.2, maxMs: 22, frameCount: 90, skippedReason: null }, layoutReadMs: 0.4, loafEntries: [] },
    });
    assert.equal(healthy.grade, 'ok');
    assert.ok(healthy.score >= 90, `Expected healthy score >= 90, got ${healthy.score}`);
    assert.equal(healthy.findings.length, 0);

    // 2. Stale tab + Software GPU + Low scroll FPS + LoAF culprit + Short chat heavy DOM + iframes + CSS blur/mask + v9Compat + Profiler + Heap + WAL + RTT + Base64 + lagSnapshot
    const worst = evaluateBrowserDoctorReport({
        gpu: { supported: true, renderer: 'Google SwiftShader', vendor: 'Google', isSoftwareRenderer: true },
        css: { activeBlurTargets: ['#sheld', '#sheld::before'], chatMaskImage: true, fixedBgTargets: ['#bg1'], mesTextShadow: true, rootFlags: { smoothGpu: false, cvAuto: false, v9Compat: true } },
        dom: { domCount: 19579, chatDomCount: 17200, renderedMes: 7, chatTotal: 7, cvVirtMes: 0, iframeTotal: 16, iframeDeferred: 2, iframeActive: 14, svgCount: 25, feTurbulenceCount: 4, base64ImgCount: 3, base64ImgKB: 3500, cardLabel: 'Heavy Card' },
        exts: { extensions: [{ name: 'ST-Pipeline-Profiler', fileCount: 2, maxLoadMs: 90, hasJs: true, hasCss: false }], totalCount: 1, hasPipelineProfiler: true, hasMoonlitTheme: true },
        runtime: { loadedVersion: '13.9.0', diskVersion: '14.0.4', versionStale: true, heapUsedMB: 2750, heapLimitMB: 4096, heapPct: 67.1, sqliteWalMB: 28.4, serverRttMs: 420, serverOnline: true, serverPluginOnline: false },
        prefs: { v9CompatMode: true, smoothGpuBoost: false, contentVisibility: false },
        perf: {
            idle: { fps: 58, avgMs: 17.2, p95Ms: 22, maxMs: 30, frameCount: 40, estimatedHz: 60 },
            scroll: { fps: 21.4, avgMs: 46.7, p95Ms: 68.5, maxMs: 135, frameCount: 38, skippedReason: null },
            layoutReadMs: 8.5,
            loafEntries: [
                { durationMs: 142.5, blockingMs: 92.5, renderMs: 24, scriptMs: 110, invoker: 'EventListener.scroll', source: '/scripts/extensions/third-party/MoonlitExt/scroll.js' },
            ],
        },
        lagSnapshot: {
            domStats: { iframeCount: 14, heapMB: 2750 },
            sqliteStats: { walBytes: 28.4 * 1048576 },
            slowApis: [{ url: '/api/chats/get', ms: 1650 }],
            freezes: [{ scripts: [{ url: '/scripts/extensions/third-party/MoonlitExt/scroll.js', durMs: 450 }] }],
        },
    });

    assert.equal(worst.grade, 'crit');
    assert.equal(worst.score, 0);
    const codes = new Set(worst.findings.map((f) => f.code));
    for (const expected of [
        'STALE_TAB_VERSION',
        'SOFTWARE_GPU',
        'LOW_SCROLL_FPS',
        'LOAF_SCRIPT_CULPRIT',
        'SHORT_CHAT_HEAVY_DOM',
        'EXCESSIVE_IFRAMES',
        'CSS_GPU_BLUR_OR_MASK',
        'V9_COMPAT_OR_BOOST_OFF',
        'PIPELINE_PROFILER_ACTIVE',
        'HIGH_HEAP',
        'HIGH_SQLITE_WAL',
        'SLOW_SERVER_RTT',
        'HEAVY_BASE64_IMAGES',
        'LAG_HISTORY_SLOW_API',
    ]) {
        assert.ok(codes.has(expected), `Missing expected finding code: ${expected}`);
    }
    // No duplicate iframes / heap / sqlite_wal / identical LoAF script from lagSnapshot
    assert.equal(codes.has('LAG_HISTORY_IFRAMES'), false);
    assert.equal(codes.has('LAG_HISTORY_HEAP'), false);
    assert.equal(codes.has('LAG_HISTORY_SQLITE_WAL'), false);
    assert.equal(codes.has('LAG_HISTORY_SCRIPT_EXT'), false);

    // Verify LoAF finding names exact extension & script
    const loafFinding = worst.findings.find((f) => f.code === 'LOAF_SCRIPT_CULPRIT');
    assert.ok(loafFinding?.title.includes('MoonlitExt'));
    assert.ok(loafFinding?.detail.includes('/scripts/extensions/third-party/MoonlitExt/scroll.js'));

    // Verify Short Chat Heavy DOM explains > 12 messages CV-auto threshold
    const shortDomFinding = worst.findings.find((f) => f.code === 'SHORT_CHAT_HEAVY_DOM');
    assert.ok(shortDomFinding?.detail.includes('12'));

    // Verify severity ordering: crit -> warn -> info
    const rank = { crit: 0, warn: 1, info: 2 };
    for (let i = 1; i < worst.findings.length; i++) {
        assert.ok(rank[worst.findings[i - 1].severity] <= rank[worst.findings[i].severity], 'Findings must be sorted crit -> warn -> info');
    }

    // Warn-tier thresholds for scroll FPS (42 FPS) and heap (1900 MB) and LoAF (72 ms)
    const warnOnly = evaluateBrowserDoctorReport({
        gpu: { supported: true, renderer: 'RTX', vendor: 'NVIDIA', isSoftwareRenderer: false },
        css: { activeBlurTargets: [], chatMaskImage: false, fixedBgTargets: [], mesTextShadow: false, rootFlags: {} },
        dom: { domCount: 1000, renderedMes: 5, iframeActive: 1 },
        exts: { extensions: [], hasPipelineProfiler: false, hasMoonlitTheme: false },
        runtime: { heapUsedMB: 1950, heapLimitMB: 4096, heapPct: 47.6 },
        perf: {
            idle: { fps: 60 },
            scroll: { fps: 42, p95Ms: 24, skippedReason: null },
            loafEntries: [{ durationMs: 72, blockingMs: 22, renderMs: 10, scriptMs: 55, invoker: 'raf', source: '/scripts/world-info.js' }],
        },
    });
    assert.equal(warnOnly.grade, 'warn');
    assert.equal(warnOnly.findings.find((f) => f.code === 'LOW_SCROLL_FPS')?.severity, 'warn');
    assert.equal(warnOnly.findings.find((f) => f.code === 'HIGH_HEAP')?.severity, 'warn');
    assert.equal(warnOnly.findings.find((f) => f.code === 'LOAF_SCRIPT_CULPRIT')?.severity, 'warn');
});

test('V14-7 runFullBrowserDiagnosis: restores scrollTop/scrollBehavior, disconnects observer, enforces concurrent lock & handles chat_not_scrollable', async () => {
    const { runFullBrowserDiagnosis } = await import('../extensions/ST-SpeedBoost/browser-doctor.js');

    // 1. Scrollable chat + concurrent call guard
    const env = createMockBrowserEnv({
        scrollable: true,
        origScrollTop: 640,
        origScrollBehavior: 'smooth',
        pluginOffline: true,
        loafEntriesToEmit: [
            {
                startTime: 1050,
                duration: 84,
                blockingDuration: 34,
                renderStart: 1120,
                scripts: [{ duration: 60, invoker: 'EventListener.scroll', sourceURL: 'http://127.0.0.1:8000/scripts/extensions/third-party/DemoExt/mod.js?token=sk-leak-999' }],
            },
        ],
    });
    /** @type {string[]} */
    const progressSteps = [];
    const p1 = runFullBrowserDiagnosis({
        win: env.win,
        doc: env.doc,
        prefs: { v9CompatMode: false, smoothGpuBoost: true, contentVisibility: true },
        idleDurationMs: 60,
        scrollDurationMs: 80,
        fetchFn: env.fetchFn,
        onProgress: (step) => progressSteps.push(step),
    });
    const p2 = runFullBrowserDiagnosis({
        win: env.win,
        doc: env.doc,
        prefs: { v9CompatMode: false, smoothGpuBoost: true, contentVisibility: true },
        idleDurationMs: 60,
        scrollDurationMs: 80,
        fetchFn: env.fetchFn,
    });

    assert.equal(p1, p2, 'Concurrent invocation on same window must share single in-flight promise');
    const report = await p1;
    const stats = env.getStats();

    assert.equal(env.chatEl.scrollTop, 640, 'chat.scrollTop must be restored to exact original value');
    assert.equal(env.chatEl.style.scrollBehavior, 'smooth', 'chat.style.scrollBehavior must be restored');
    assert.ok(stats.scrollMutations >= 2, 'Scroll probe must actively scroll then restore');
    assert.equal(stats.disconnectCount, 1, 'PerformanceObserver must always disconnect once');
    assert.equal(stats.loseContextCalled, 1, 'WebGL context must be cleanly released');
    assert.equal(report.metrics.runtime.serverPluginOnline, false);
    assert.equal(report.metrics.runtime.serverOnline, true);
    assert.equal(report.metrics.perf.scroll.skippedReason, null);
    assert.ok(progressSteps.some((s) => s.startsWith('1/4')));
    assert.ok(progressSteps.some((s) => s.startsWith('4/4')));
    assert.equal(typeof report.plainText, 'string');
    assert.equal(report.plainText.includes('sk-leak-999'), false, 'Query secrets must be stripped from script sources');
    assert.ok(report.plainText.includes('/scripts/extensions/third-party/DemoExt/mod.js'));

    // Subsequent run after completion must start fresh
    const reportAfter = await runFullBrowserDiagnosis({
        win: env.win,
        doc: env.doc,
        idleDurationMs: 40,
        scrollDurationMs: 50,
        fetchFn: env.fetchFn,
    });
    assert.notEqual(reportAfter, report);
    assert.equal(env.getStats().disconnectCount, 2);

    // 2. Non-scrollable chat fallback
    const flatEnv = createMockBrowserEnv({ scrollable: false, origScrollTop: 0 });
    const flatRep = await runFullBrowserDiagnosis({
        win: flatEnv.win,
        doc: flatEnv.doc,
        idleDurationMs: 40,
        scrollDurationMs: 50,
        fetchFn: flatEnv.fetchFn,
    });
    assert.equal(flatRep.metrics.perf.scroll.skippedReason, 'chat_not_scrollable');
    assert.equal(flatRep.metrics.perf.scroll.fps, null);
    assert.equal(flatEnv.getStats().scrollMutations, 0);
    assert.equal(flatEnv.getStats().disconnectCount, 1);
});

test('V14-7 privacy & XSS: never leaks chat content or API keys and escapes malicious card/script/GPU strings', async () => {
    const {
        runFullBrowserDiagnosis,
        renderBrowserDoctorHtml,
    } = await import('../extensions/ST-SpeedBoost/browser-doctor.js');

    const env = createMockBrowserEnv({
        cardName: '<script>alert("xss")</script> Hero sk-secret-key-12345',
        gpuRenderer: 'SwiftShader <img src=x onerror=alert(1)>',
        loafEntriesToEmit: [
            {
                startTime: 1020,
                duration: 120,
                blockingDuration: 70,
                renderStart: 1110,
                scripts: [{ duration: 90, invoker: '<svg onload=alert(2)>', sourceURL: 'http://127.0.0.1:8000/scripts/extensions/third-party/<img onerror=1>/bad.js?api_key=sk-secret-key-12345' }],
            },
        ],
    });

    const report = await runFullBrowserDiagnosis({
        win: env.win,
        doc: env.doc,
        idleDurationMs: 40,
        scrollDurationMs: 50,
        fetchFn: env.fetchFn,
    });
    const html = renderBrowserDoctorHtml(report);

    for (const out of [report.plainText, html]) {
        assert.equal(out.includes('SECRET_CHAT_MESSAGE_NEVER_LEAK'), false, 'Chat message content must NEVER appear in output');
        assert.equal(out.includes('sk-secret-key-12345'), false, 'API keys must NEVER appear in output');
    }

    assert.equal(html.includes('<script>alert'), false, 'Unescaped <script> tag must not appear in HTML');
    assert.equal(html.includes('<img src=x onerror='), false, 'Unescaped <img> XSS payload must not appear in HTML');
    assert.equal(html.includes('<svg onload='), false, 'Unescaped <svg> XSS payload must not appear in HTML');
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
    assert.ok(html.includes('id="st_sb_full_diag_copy"'));
    assert.ok(html.includes('id="st_sb_full_diag_dl"'));
});

test('V14-7 direct probes: GPU fallback/software detection, CSS blur/mask/fixed, 30-ext cap & longtask fallback', async () => {
    const {
        probeGpuInfo,
        probeCssGpuEffects,
        probeDomAndCardStats,
        probeLoadedExtensions,
        probeRuntimeFeatures,
        measureLivePerformance,
    } = await import('../extensions/ST-SpeedBoost/browser-doctor.js');

    // GPU fallback to RENDERER/VENDOR + software detection + loseContext
    let lost = 0;
    const gpuSw = probeGpuInfo({
        createElement: () => ({
            getContext: (kind) => (kind === 'webgl' ? {
                RENDERER: 0x1F01,
                VENDOR: 0x1F00,
                getExtension: (n) => (n === 'WEBGL_lose_context' ? { loseContext: () => { lost++; } } : null),
                getParameter: (p) => (p === 0x1F01 ? 'Microsoft Basic Render Driver' : 'Microsoft'),
            } : null),
        }),
    });
    assert.equal(gpuSw.supported, true);
    assert.equal(gpuSw.isSoftwareRenderer, true);
    assert.equal(lost, 1);
    assert.equal(probeGpuInfo(null).supported, false);

    // CSS probe: active blur on #sheld::before, webkitMaskImage on #chat, fixed bg on #bg1, textShadow on .mes, ignore blur(0px)
    const env = createMockBrowserEnv({
        bgAttach: 'fixed',
        sheldBeforeBlur: 'blur(12px)',
        chatMask: 'linear-gradient(black, transparent)',
        mesTextShadow: '1px 1px 2px #000',
    });
    const cssRes = probeCssGpuEffects(env.doc, env.win);
    assert.deepEqual(cssRes.activeBlurTargets, ['#sheld::before']);
    assert.deepEqual(cssRes.fixedBgTargets, ['#bg1']);
    assert.equal(cssRes.chatMaskImage, true);
    assert.equal(cssRes.mesTextShadow, true);
    assert.equal(cssRes.rootFlags.smoothGpu, true);
    assert.equal(cssRes.rootFlags.shadowWidth, '0px');
    assert.equal(cssRes.rootFlags.formSheldHeight, 92);

    // DOM stats: empty card defaults & control chars stripped
    const emptyDom = probeDomAndCardStats(env.doc, { SillyTavern: { getContext: () => ({ name2: '  \n\t  ', chat: [] }) } });
    assert.equal(emptyDom.cardLabel, '(chưa mở thẻ)');
    assert.equal(emptyDom.base64ImgCount, 1);
    assert.ok(emptyDom.base64ImgKB > 2 && emptyDom.base64ImgKB < 4);

    // Loaded extensions: 35 folders -> capped at 30 sorted by maxLoadMs desc + Moonlit detection
    const manyResources = Array.from({ length: 35 }, (_, i) => ({
        name: `http://127.0.0.1:8000/scripts/extensions/third-party/Ext_${String(i).padStart(2, '0')}/main.js?v=${i}`,
        duration: i * 5,
    }));
    manyResources.push({ name: 'http://127.0.0.1:8000/scripts/extensions/third-party/Moonlit-Theme/theme.css', duration: 250 });
    const extRes = probeLoadedExtensions(
        { querySelectorAll: () => [] },
        { performance: { getEntriesByType: () => manyResources } },
    );
    assert.equal(extRes.totalCount, 36);
    assert.equal(extRes.extensions.length, 30);
    assert.equal(extRes.extensions[0].name, 'Moonlit-Theme');
    assert.equal(extRes.extensions[0].hasCss, true);
    assert.equal(extRes.hasMoonlitTheme, true);

    // Runtime features: Android Chrome UA + versionStale + tabForensicsCount
    const rtRes = await probeRuntimeFeatures(
        {
            ...env.win,
            __ST_SB_LOADED_VERSION__: '14.0.1',
            __ST_TAB_FORENSICS__: { getReport: () => ({ entries: [{ ts: 1 }, { ts: 2 }] }) },
            navigator: {
                ...env.win.navigator,
                userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/133.0.0.0 Mobile Safari/537.36',
            },
        },
        env.doc,
        { v9CompatMode: false, smoothGpuBoost: true, contentVisibility: true },
        env.fetchFn,
    );
    assert.equal(rtRes.browserName, 'Chrome');
    assert.equal(rtRes.browserVersion, '133');
    assert.equal(rtRes.isAndroid, true);
    assert.equal(rtRes.versionStale, true);
    assert.equal(rtRes.tabForensicsCount, 2);

    // measureLivePerformance fallback to longtask when LoAF unsupported
    let ltDisconnected = 0;
    class LongTaskOnlyPO {
        static supportedEntryTypes = ['longtask'];
        /** @param {(l: any) => void} cb */
        constructor(cb) { this._cb = cb; }
        observe() {
            queueMicrotask(() => this._cb({ getEntries: () => [{ duration: 95 }] }));
        }
        disconnect() { ltDisconnected++; }
    }
    const perfLt = await measureLivePerformance({
        win: { ...env.win, PerformanceObserver: LongTaskOnlyPO },
        doc: env.doc,
        idleDurationMs: 40,
        scrollDurationMs: 50,
    });
    assert.equal(perfLt.observerMode, 'longtask');
    assert.equal(ltDisconnected, 1);
    assert.equal(perfLt.loafEntries.length, 1);
    assert.equal(perfLt.loafEntries[0].durationMs, 95);
});

test('V14-7 drawer-ui wiring: mounts 1-Click Full Diagnosis UI, copy/download handlers, and preserves LagLog / LagDoctor', () => {
    const drawerSrc = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/drawer-ui.js'), 'utf8');
    assert.ok(drawerSrc.includes("from './browser-doctor.js'"));
    assert.ok(drawerSrc.includes('runFullBrowserDiagnosis'));
    assert.ok(drawerSrc.includes('renderBrowserDoctorHtml'));
    assert.ok(drawerSrc.includes('id="st_sb_full_diag_btn"'));
    assert.ok(drawerSrc.includes('id="st_sb_full_diag_status"'));
    assert.ok(drawerSrc.includes('id="st_sb_full_diag_box"'));
    assert.ok(drawerSrc.includes('st_sb_full_diag_copy'));
    assert.ok(drawerSrc.includes('st_sb_full_diag_dl'));
    assert.ok(drawerSrc.includes("execCommand('copy')"));
    assert.ok(drawerSrc.includes('ST-FullDiagnosis-'));
    assert.ok(drawerSrc.includes('id="st_sb_lag_doctor_btn"'), 'Existing Khám Nhanh Thủ Phạm Lag must remain intact');
    assert.ok(drawerSrc.includes('id="st_sb_laglog_box"'), 'Existing LagLog section must remain intact');
});

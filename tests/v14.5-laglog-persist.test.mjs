// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import test from 'node:test';

async function mockOrigFetch() {
    return { ok: true, status: 200, headers: { get: () => null } };
}

function createProfilerMockEnv(sharedStorageMap) {
    const winListeners = new Map();
    const docListeners = new Map();
    const origFetch = mockOrigFetch;

    const storage = {
        getItem(k) { return sharedStorageMap.has(k) ? sharedStorageMap.get(k) : null; },
        setItem(k, v) { sharedStorageMap.set(k, String(v)); },
        removeItem(k) { sharedStorageMap.delete(k); },
    };

    const fakeWin = {
        fetch: origFetch,
        localStorage: storage,
        location: { origin: 'http://127.0.0.1:8000' },
        matchMedia: () => ({ matches: false }),
        innerWidth: 1280,
        innerHeight: 800,
        devicePixelRatio: 1,
        addEventListener(ev, fn) {
            if (!winListeners.has(ev)) winListeners.set(ev, new Set());
            winListeners.get(ev).add(fn);
        },
        removeEventListener(ev, fn) {
            winListeners.get(ev)?.delete(fn);
        },
        dispatchEvent(ev) {
            const type = typeof ev === 'string' ? ev : ev?.type;
            for (const fn of Array.from(winListeners.get(type) || [])) fn(ev);
            return true;
        },
        SillyTavern: null,
    };

    const fakeDoc = {
        readyState: 'loading',
        visibilityState: 'visible',
        getElementById: () => null,
        getElementsByTagName: () => [],
        querySelectorAll: () => [],
        addEventListener(ev, fn) {
            if (!docListeners.has(ev)) docListeners.set(ev, new Set());
            docListeners.get(ev).add(fn);
        },
        removeEventListener(ev, fn) {
            docListeners.get(ev)?.delete(fn);
        },
        dispatchEvent(ev) {
            const type = typeof ev === 'string' ? ev : ev?.type;
            for (const fn of Array.from(docListeners.get(type) || [])) fn(ev);
            return true;
        },
    };

    return {
        fakeWin,
        fakeDoc,
        storage,
        winListeners,
        docListeners,
        origFetch,
        countWinListeners: () => [...winListeners.values()].reduce((s, set) => s + set.size, 0),
        countDocListeners: () => [...docListeners.values()].reduce((s, set) => s + set.size, 0),
    };
}

async function withMockGlobals(env, fn) {
    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    const prevScreen = globalThis.screen;
    const prevStorage = globalThis.localStorage;
    try {
        globalThis.window = /** @type {any} */ (env.fakeWin);
        globalThis.document = /** @type {any} */ (env.fakeDoc);
        globalThis.screen = /** @type {any} */ ({ width: 1920, height: 1080 });
        globalThis.localStorage = /** @type {any} */ (env.storage);
        return await fn();
    } finally {
        if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
        if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
        if (prevScreen === undefined) delete globalThis.screen; else globalThis.screen = prevScreen;
        if (prevStorage === undefined) delete globalThis.localStorage; else globalThis.localStorage = prevStorage;
    }
}

test('V14.5.2-1: LagLog persists all logs across F5 via pagehide/visibilitychange, restores on reload, and clears on reset()', async () => {
    const { initLagProfiler, LAGLOG_STORAGE_KEY } = await import('../extensions/ST-SpeedBoost/profiler.js');
    assert.equal(LAGLOG_STORAGE_KEY, 'st_sb_laglog_session_v1');

    const storeMap = new Map();

    // Session 0: disabled profiler attaches 0 listeners and writes nothing
    const envDisabled = createProfilerMockEnv(storeMap);
    await withMockGlobals(envDisabled, async () => {
        const prof = initLagProfiler({ enabled: false, preSendTracer: false });
        assert.equal(envDisabled.countWinListeners(), 0, 'Disabled profiler must attach 0 window listeners');
        assert.equal(envDisabled.countDocListeners(), 0, 'Disabled profiler must attach 0 document listeners');
        assert.equal(storeMap.has(LAGLOG_STORAGE_KEY), false);
        assert.equal(prof.isEnabled(), false);
    });

    // Session 1: enabled profiler records freezes, microStalls, slowApis, errors & flushes on pagehide (F5)
    const env1 = createProfilerMockEnv(storeMap);
    let bootAtSession1 = '';
    await withMockGlobals(env1, async () => {
        const prof = initLagProfiler({ enabled: true, preSendTracer: true });
        try {
            bootAtSession1 = prof.state.bootAt;
            assert.equal(env1.winListeners.get('pagehide')?.size, 1, 'Enabled profiler must listen to pagehide');
            assert.ok((env1.docListeners.get('visibilitychange')?.size || 0) >= 1, 'Enabled profiler must listen to visibilitychange');

            prof.state.freezes.push({ t: 12.4, kind: 'LoAF', durationMs: 820, effectiveMs: 820, blockingMs: 770, card: 'TestCard', scripts: [] });
            prof.state.realFreezeCount = 1;
            prof.state.maxFreezeMs = 820;
            prof.state.microStalls.push({ t: 14.1, durationMs: 180, effectiveMs: 180, card: 'TestCard', scripts: [] });
            prof.state.slowApis.push({ t: 15.0, ms: 950, src: 'fetch', method: 'POST', url: '/api/chats/save', status: 200, card: 'TestCard' });
            prof.state.errors.push({ t: 16.2, msg: 'TestError', src: 'app.js:1', card: 'TestCard' });
            prof.state.scrollJanks.push({ t: 17.5, avgFps: 24, maxFrameMs: 110, card: 'TestCard' });
            prof.state.lastScrollFps = 24;

            // Trigger F5 (pagehide)
            env1.fakeWin.dispatchEvent({ type: 'pagehide' });
            assert.equal(storeMap.has(LAGLOG_STORAGE_KEY), true, 'pagehide must flush LagLog immediately to localStorage');
        } finally {
            prof.setEnabled(false);
            prof.setPreSendTracerEnabled(false);
        }
    });

    // Session 2 (after F5): fresh window loads all previous logs seamlessly
    const env2 = createProfilerMockEnv(storeMap);
    await withMockGlobals(env2, async () => {
        const prof = initLagProfiler({ enabled: true, preSendTracer: true });
        try {
            assert.equal(prof.state.bootAt, bootAtSession1, 'Original bootAt must be preserved across F5');
            assert.equal(prof.state.reloadCount, 1, 'reloadCount must increment to 1 after first F5');
            assert.equal(prof.state.freezes.length, 1);
            assert.equal(prof.state.realFreezeCount, 1);
            assert.equal(prof.state.maxFreezeMs, 820);
            assert.equal(prof.state.microStalls.length, 1);
            assert.equal(prof.state.slowApis.length, 1);
            assert.equal(prof.state.errors.length, 1);
            assert.equal(prof.state.scrollJanks.length, 1);
            assert.equal(prof.state.lastScrollFps, 24);
            assert.ok(prof.state.events.some((e) => e.tag === 'RELOAD'), 'Timeline must record RELOAD marker');

            const summary = prof.getSummary();
            assert.equal(summary.reloadCount, 1);
            assert.equal(summary.realFreezeCount, 1);

            const report = prof.buildReportText();
            assert.match(report, /Số lần F5 giữ log\s*:\s*1/);
            assert.match(report, /820ms/);
            assert.match(report, /\/api\/chats\/save/);

            // Clicking "Ghi lại" (reset) clears both RAM and persisted storage!
            prof.reset();
            assert.equal(prof.state.freezes.length, 0);
            assert.equal(prof.state.reloadCount, 0);
            assert.equal(storeMap.has(LAGLOG_STORAGE_KEY), false, 'reset() must clear persisted LagLog storage');
        } finally {
            // Disabling both profiler and preSendTracer removes pagehide/visibilitychange listeners cleanly
            prof.setEnabled(false);
            prof.setPreSendTracerEnabled(false);
        }
        assert.equal(env2.winListeners.get('pagehide')?.size || 0, 0);
        assert.equal(env2.docListeners.get('visibilitychange')?.size || 0, 0);
    });

    // Session 3 (F5 after reset): starts completely fresh
    const env3 = createProfilerMockEnv(storeMap);
    await withMockGlobals(env3, async () => {
        const prof = initLagProfiler({ enabled: true, preSendTracer: false });
        try {
            assert.equal(prof.state.reloadCount, 0);
            assert.equal(prof.state.freezes.length, 0);
            assert.equal(prof.state.lastScrollFps, null);
        } finally {
            prof.setEnabled(false);
        }
    });
});

test('V14.5.2-2: LagLog persistence expires snapshots older than 24h and trims oversized payloads safely', async () => {
    const { initLagProfiler, LAGLOG_STORAGE_KEY } = await import('../extensions/ST-SpeedBoost/profiler.js');

    // 1. Expired (> 24h) snapshot is ignored and purged
    const expiredMap = new Map();
    expiredMap.set(LAGLOG_STORAGE_KEY, JSON.stringify({
        version: 1,
        savedAt: Date.now() - (25 * 60 * 60 * 1000),
        bootAt: '2026-01-01T00:00:00.000Z',
        reloadCount: 3,
        freezes: [{ t: 1, kind: 'LoAF', durationMs: 900, effectiveMs: 900, blockingMs: 850, card: 'Old' }],
        realFreezeCount: 1,
        maxFreezeMs: 900,
    }));
    const envExpired = createProfilerMockEnv(expiredMap);
    await withMockGlobals(envExpired, async () => {
        const prof = initLagProfiler({ enabled: true, preSendTracer: false });
        try {
            assert.equal(prof.state.freezes.length, 0, 'Expired >24h snapshot must not be restored');
            assert.equal(prof.state.reloadCount, 0);
            assert.equal(expiredMap.has(LAGLOG_STORAGE_KEY), false);
        } finally {
            prof.setEnabled(false);
        }
    });

    // 2. Huge payload gets trimmed within <= 220 KB storage budget and null lastScrollFps stays null
    const bigMap = new Map();
    const envBig = createProfilerMockEnv(bigMap);
    await withMockGlobals(envBig, async () => {
        const prof = initLagProfiler({ enabled: true, preSendTracer: false });
        try {
            const longDetail = 'x'.repeat(2500);
            for (let i = 0; i < 200; i++) {
                prof.state.events.push({ t: i, card: 'Card', tag: 'EV', detail: longDetail });
            }
            prof.state.freezes.push({ t: 99, kind: 'LoAF', durationMs: 1200, effectiveMs: 1200, blockingMs: 1150, card: 'Card', scripts: [] });
            prof.state.realFreezeCount = 1;
            prof.state.maxFreezeMs = 1200;

            envBig.fakeDoc.visibilityState = 'hidden';
            envBig.fakeDoc.dispatchEvent({ type: 'visibilitychange' });
            const raw = bigMap.get(LAGLOG_STORAGE_KEY);
            assert.ok(raw, 'visibilitychange(hidden) must flush persisted LagLog');
            assert.ok(raw.length <= 220 * 1024, `Persisted LagLog must stay <= 220 KB (got ${raw.length})`);
            const parsed = JSON.parse(raw);
            assert.equal(parsed.freezes.length, 1, 'Freeze records must be preserved after trimming verbose events');
            assert.equal(parsed.lastScrollFps, null);
        } finally {
            prof.setEnabled(false);
        }
    });

    // 3. Restoring a snapshot with lastScrollFps: null keeps it null (never coerces null -> 0)
    const envNullFps = createProfilerMockEnv(bigMap);
    await withMockGlobals(envNullFps, async () => {
        const prof = initLagProfiler({ enabled: true, preSendTracer: false });
        try {
            assert.equal(prof.state.reloadCount, 1);
            assert.equal(prof.state.lastScrollFps, null, 'null lastScrollFps must not coerce to 0 on restore');
        } finally {
            prof.setEnabled(false);
        }
    });
});

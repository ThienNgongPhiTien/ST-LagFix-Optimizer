// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import test from 'node:test';
import { installObserverCoalescer } from '../extensions/ST-SpeedBoost/observer-coalescer.js';

function createFakeDomEnv() {
    /** @type {Map<string, Array<{ fn: (ev: any) => void, opts?: any }>>} */
    const docListeners = new Map();
    const doc = {
        nodeType: 9,
        documentElement: { nodeType: 1, tagName: 'HTML', id: '' },
        body: { nodeType: 1, tagName: 'BODY', id: '' },
        /** @param {string} type @param {(ev: any) => void} fn @param {any} [opts] */
        addEventListener(type, fn, opts) {
            const list = docListeners.get(type) || [];
            list.push({ fn, opts });
            docListeners.set(type, list);
        },
        /** @param {string} type @param {(ev: any) => void} fn */
        removeEventListener(type, fn) {
            const list = docListeners.get(type) || [];
            docListeners.set(type, list.filter((e) => e.fn !== fn));
        },
    };
    const chatEl = { nodeType: 1, tagName: 'DIV', id: 'chat' };
    const disclaimerEl = { nodeType: 1, tagName: 'DIV', className: 'st-chatu8-disclaimer' };

    let fakeNow = 1000;
    let nextTimerId = 1;
    /** @type {Map<number, { fn: () => void, at: number, delay: number }>} */
    const timers = new Map();

    /** @param {() => void} fn @param {number} [delay] */
    const setTimeoutFake = (fn, delay = 0) => {
        const id = nextTimerId++;
        timers.set(id, { fn, at: fakeNow + Number(delay || 0), delay: Number(delay || 0) });
        return id;
    };
    /** @param {number} id */
    const clearTimeoutFake = (id) => {
        timers.delete(id);
    };
    /** @param {number} ms */
    const advanceTime = (ms) => {
        const target = fakeNow + ms;
        while (true) {
            /** @type {{ fn: () => void, at: number, delay: number } | null} */
            let earliest = null;
            /** @type {number | null} */
            let earliestId = null;
            for (const [id, t] of timers.entries()) {
                if (t.at <= target && (earliest === null || t.at < earliest.at)) {
                    earliest = t;
                    earliestId = id;
                }
            }
            if (!earliest || earliestId === null) break;
            fakeNow = earliest.at;
            timers.delete(earliestId);
            earliest.fn();
        }
        fakeNow = target;
    };

    /** @type {Array<{ cb: MutationCallback, inst: MockMutationObserver }>} */
    const createdObservers = [];

    class MockMutationObserver {
        /** @param {MutationCallback} cb */
        constructor(cb) {
            this.cb = cb;
            /** @type {Array<{ target: any, options: any }>} */
            this.observed = [];
            this.disconnected = false;
            /** @type {any[]} */
            this.nativeQueue = [];
            this.takeRecordsCalls = 0;
            createdObservers.push({ cb, inst: this });
        }
        /** @param {any} target @param {any} options */
        observe(target, options) {
            this.observed.push({ target, options });
        }
        disconnect() {
            this.disconnected = true;
            this.nativeQueue = [];
        }
        takeRecords() {
            this.takeRecordsCalls++;
            const out = this.nativeQueue.slice();
            this.nativeQueue = [];
            return out;
        }
        /** @param {any[]} records */
        trigger(records) {
            this.cb(records, /** @type {any} */ (this));
        }
    }

    /** @type {any} */
    const win = {
        document: doc,
        MutationObserver: MockMutationObserver,
        __ST_STREAM_ACTIVE__: false,
        __ST_IS_SCROLLING__: false,
        __ST_STREAM_SETTLED_HOOKS__: new Set(),
        setTimeout: setTimeoutFake,
        clearTimeout: clearTimeoutFake,
        performance: { now: () => fakeNow },
    };

    return {
        win,
        doc,
        chatEl,
        disclaimerEl,
        MockMutationObserver,
        createdObservers,
        advanceTime,
        setNow: (/** @type {number} */ v) => { fakeNow = v; },
        getNow: () => fakeNow,
    };
}

/** @param {Record<string, any>} [overrides] */
function makeRecord(overrides = {}) {
    return {
        type: 'childList',
        target: { nodeType: 1, tagName: 'DIV', id: 'chat' },
        addedNodes: [],
        removedNodes: [],
        previousSibling: null,
        nextSibling: null,
        attributeName: null,
        attributeNamespace: null,
        oldValue: null,
        ...overrides,
    };
}

test('v15.5.3: getStats exposes loopBreaks: 0 on noop and installed handles', () => {
    const noop = installObserverCoalescer(null, null);
    assert.equal(/** @type {any} */ (noop.getStats()).loopBreaks, 0);

    const env = createFakeDomEnv();
    const api = installObserverCoalescer(env.win, { v9CompatMode: false });
    assert.equal(/** @type {any} */ (api.getStats()).loopBreaks, 0);
    api.destroy();
});

test('v15.5.3: targeted self-mutation drain breaks st-chatu8-disclaimer anti-tamper self-loop with 1500ms cooldown', () => {
    const env = createFakeDomEnv();
    const api = installObserverCoalescer(env.win, { v9CompatMode: false });

    let cbCalls = 0;
    /** @type {MockMutationObserver | null} */
    let rawObs = null;

    /** @param {any[]} _muts */
    const disclaimerCb = function (_muts) {
        const marker = 'st-chatu8-disclaimer';
        const fnName = 'injectProtectedDisclaimer';
        void (marker && fnName);
        cbCalls++;
        if (rawObs) {
            rawObs.nativeQueue.push(makeRecord({
                target: env.disclaimerEl,
                removedNodes: [{ nodeType: 1, tagName: 'SECTION' }],
            }));
        }
    };

    const obs = new env.win.MutationObserver(disclaimerCb);
    obs.observe(env.disclaimerEl, { childList: true, subtree: true, characterData: true });
    rawObs = env.createdObservers[0].inst;

    rawObs.trigger([makeRecord({ type: 'characterData', target: env.disclaimerEl })]);
    assert.equal(cbCalls, 1, 'first delivery must execute disclaimer restoration once');
    assert.equal(rawObs.nativeQueue.length, 0, 'self-inflicted removedNodes must be drained immediately');
    assert.ok(/** @type {any} */ (api.getStats()).loopBreaks >= 1, 'draining self-records must increment loopBreaks');

    env.advanceTime(1200);
    rawObs.trigger([makeRecord({ target: env.disclaimerEl })]);
    assert.equal(cbCalls, 1, 're-trigger within 1500ms cooldown must be suppressed');

    env.advanceTime(400);
    rawObs.trigger([makeRecord({ target: env.disclaimerEl })]);
    assert.equal(cbCalls, 2, 'trigger after 1500ms cooldown must execute again');
    assert.equal(rawObs.nativeQueue.length, 0, 'subsequent self-inflicted records must also be drained');

    obs.disconnect();
    assert.equal(rawObs.disconnected, true);
    api.destroy();
});

test('v15.5.3: generic runaway microtask circuit breaker trips at 16 rapid deliveries (<8ms) and cools down for 1500ms', () => {
    const env = createFakeDomEnv();
    const api = installObserverCoalescer(env.win, { v9CompatMode: false });

    let cbCalls = 0;
    const obs = new env.win.MutationObserver((_muts) => {
        cbCalls++;
    });
    obs.observe(env.chatEl, { childList: true, subtree: true });
    const rawObs = env.createdObservers[0].inst;

    const origWarn = console.warn;
    let warnCount = 0;
    console.warn = () => { warnCount++; };
    try {
        for (let i = 0; i < 30; i++) {
            if (i === 15) {
                rawObs.nativeQueue.push(makeRecord({ target: env.chatEl }));
            }
            rawObs.trigger([makeRecord({ target: env.chatEl })]);
            env.advanceTime(1);
        }
    } finally {
        console.warn = origWarn;
    }

    assert.equal(cbCalls, 15, 'deliveries 1..15 execute, 16..30 are blocked during cooldown');
    assert.equal(rawObs.nativeQueue.length, 0, 'takeRecords() must be drained when circuit breaker trips');
    assert.ok(/** @type {any} */ (api.getStats()).loopBreaks >= 1, 'tripping circuit breaker must increment loopBreaks');
    assert.equal(warnCount, 1, 'breaker should warn once per observer');

    env.advanceTime(1600);
    rawObs.trigger([makeRecord({ target: env.chatEl })]);
    assert.equal(cbCalls, 16, 'observer must recover cleanly after 1500ms cooldown');

    api.destroy();
});

test('v15.5.3: zero false positives for normal 60Hz (16ms) deliveries', () => {
    const env = createFakeDomEnv();
    const api = installObserverCoalescer(env.win, { v9CompatMode: false });

    let cbCalls = 0;
    const obs = new env.win.MutationObserver((_muts) => {
        cbCalls++;
    });
    obs.observe(env.chatEl, { childList: true, subtree: true });
    const rawObs = env.createdObservers[0].inst;

    for (let i = 0; i < 40; i++) {
        rawObs.trigger([makeRecord({ target: env.chatEl })]);
        env.advanceTime(16);
    }

    assert.equal(cbCalls, 40, 'all 40 normal 16ms-spaced deliveries must execute');
    assert.equal(/** @type {any} */ (api.getStats()).loopBreaks, 0, 'normal 60Hz cadence must never trip loop guard');

    api.destroy();
});

test('v15.5.3: compat mode toggled after install bypasses loop guard for both generic and disclaimer observers', () => {
    const env = createFakeDomEnv();
    const api = installObserverCoalescer(env.win, { v9CompatMode: false });

    let genericCalls = 0;
    const genericObs = new env.win.MutationObserver((_muts) => {
        genericCalls++;
    });
    genericObs.observe(env.chatEl, { childList: true, subtree: true });
    const rawGeneric = env.createdObservers[0].inst;

    let disclaimerCalls = 0;
    const disclaimerObs = new env.win.MutationObserver(function (_muts) {
        const marker = 'st-chatu8-disclaimer';
        const fnName = 'injectProtectedDisclaimer';
        void (marker && fnName);
        disclaimerCalls++;
    });
    disclaimerObs.observe(env.disclaimerEl, { childList: true, subtree: true });
    const rawDisclaimer = env.createdObservers[1].inst;

    env.win.__ST_V9_COMPAT_MODE__ = true;

    for (let i = 0; i < 25; i++) {
        rawGeneric.trigger([makeRecord({ target: env.chatEl })]);
        rawDisclaimer.trigger([makeRecord({ target: env.disclaimerEl })]);
        env.advanceTime(1);
    }

    assert.equal(genericCalls, 25, 'compat mode must pass all generic deliveries straight through');
    assert.equal(disclaimerCalls, 25, 'compat mode must pass all disclaimer deliveries straight through');
    assert.equal(/** @type {any} */ (api.getStats()).loopBreaks, 0, 'compat mode must not increment loopBreaks');

    api.destroy();
});

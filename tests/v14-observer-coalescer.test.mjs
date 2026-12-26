// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import { ST_SPEEDBOOST_FILES } from '../modules/st-workspace.mjs';
import { isCoreHookApplied } from '../modules/core-patch-specs.mjs';
import { BackupSession } from '../modules/patch-primitives.mjs';
import { applyFrontendRenderPatch } from '../modules/patches/frontend-render-patch.mjs';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));

function createFakeDomEnv() {
    /** @type {Map<string, Array<{ fn: (ev: any) => void, opts?: any }>>} */
    const docListeners = new Map();
    const doc = {
        nodeType: 9,
        documentElement: { nodeType: 1, tagName: 'HTML', id: '' },
        body: { nodeType: 1, tagName: 'BODY', id: '' },
        addEventListener(type, fn, opts) {
            const list = docListeners.get(type) || [];
            list.push({ fn, opts });
            docListeners.set(type, list);
        },
        removeEventListener(type, fn) {
            const list = docListeners.get(type) || [];
            docListeners.set(type, list.filter((e) => e.fn !== fn));
        },
        dispatchEvent(type, ev = {}) {
            for (const entry of [...(docListeners.get(type) || [])]) {
                entry.fn(ev);
            }
        },
        getListenerCount(type) {
            return (docListeners.get(type) || []).length;
        },
    };
    const chatEl = { nodeType: 1, tagName: 'DIV', id: 'chat' };
    const childEl = { nodeType: 1, tagName: 'DIV', id: 'some_child' };

    let fakeNow = 1000;
    let nextTimerId = 1;
    /** @type {Map<number, { fn: () => void, at: number, delay: number }>} */
    const timers = new Map();

    const setTimeoutFake = (fn, delay = 0) => {
        const id = nextTimerId++;
        timers.set(id, { fn, at: fakeNow + Number(delay || 0), delay: Number(delay || 0) });
        return id;
    };
    const clearTimeoutFake = (id) => {
        timers.delete(id);
    };
    const advanceTime = (ms) => {
        const target = fakeNow + ms;
        while (true) {
            let earliest = null;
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
            this.observed = [];
            this.disconnected = false;
            /** @type {any[]} */
            this.nativeQueue = [];
            createdObservers.push({ cb, inst: this });
        }
        observe(target, options) {
            this.observed.push({ target, options });
        }
        disconnect() {
            this.disconnected = true;
            this.nativeQueue = [];
        }
        takeRecords() {
            const out = this.nativeQueue.slice();
            this.nativeQueue = [];
            return out;
        }
        /** @param {any[]} records */
        trigger(records) {
            this.cb(records, /** @type {any} */ (this));
        }
    }

    const settledHooks = new Set();
    /** @type {any} */
    const win = {
        document: doc,
        MutationObserver: MockMutationObserver,
        __ST_STREAM_ACTIVE__: false,
        __ST_IS_SCROLLING__: false,
        __ST_STREAM_SETTLED_HOOKS__: settledHooks,
        setTimeout: setTimeoutFake,
        clearTimeout: clearTimeoutFake,
        performance: { now: () => fakeNow },
    };

    return {
        win,
        doc,
        chatEl,
        childEl,
        timers,
        settledHooks,
        MockMutationObserver,
        createdObservers,
        advanceTime,
        getNow: () => fakeNow,
    };
}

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

test('V14-2: ST_SPEEDBOOST_FILES includes observer-coalescer.js, index.js < 650 lines, and standalone import rules hold', () => {
    assert.equal(ST_SPEEDBOOST_FILES.includes('observer-coalescer.js'), true);
    const indexLines = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    assert.ok(indexLines < 650, `Expected ST-SpeedBoost/index.js < 650 lines, got ${indexLines}`);

    const coalescerPath = path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/observer-coalescer.js');
    assert.equal(fs.existsSync(coalescerPath), true);
    const coalescerSrc = fs.readFileSync(coalescerPath, 'utf8');
    assert.match(coalescerSrc, /^\/\/\s*@ts-check/m);
    assert.equal(/from\s+['"][^'"]*modules\//.test(coalescerSrc), false);
});

test('V14-2 FM4: coalesces broad subtree childList bursts into 80-120ms batches only while streaming or scrolling', async () => {
    const { installObserverCoalescer } = await import('../extensions/ST-SpeedBoost/observer-coalescer.js');
    const env = createFakeDomEnv();
    const api = installObserverCoalescer(env.win, { v9CompatMode: false });

    /** @type {any[][]} */
    const received = [];
    const obs = new env.win.MutationObserver((muts) => received.push(muts));
    obs.observe(env.chatEl, { childList: true, subtree: true });
    const rawObs = env.createdObservers[0].inst;

    const live1 = { nodeType: 1, tagName: 'DIV', id: 'm1', isConnected: true };
    const live2 = { nodeType: 1, tagName: 'DIV', id: 'm2', isConnected: true };
    const live3 = { nodeType: 1, tagName: 'DIV', id: 'm3', isConnected: true };

    rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [live1] })]);
    assert.equal(received.length, 1, 'must deliver immediately when idle');

    env.win.__ST_STREAM_ACTIVE__ = true;
    rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [live2] })]);
    env.advanceTime(40);
    rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [live3] })]);
    assert.equal(received.length, 1, 'must batch mutations during stream burst');

    env.advanceTime(80);
    assert.equal(received.length, 2, 'must flush coalesced batch within 80-120ms');
    assert.equal(received[1].length, 2);

    env.win.__ST_STREAM_ACTIVE__ = false;
    env.win.__ST_IS_SCROLLING__ = true;
    rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [{ nodeType: 1, tagName: 'DIV', isConnected: true }] })]);
    assert.equal(received.length, 2, 'must batch during scrolling');
    env.advanceTime(180);
    assert.equal(received.length, 3);

    const stats = api.getStats();
    assert.ok(stats.coalesced >= 3);
    assert.ok(stats.flushed >= 2);

    api.destroy();
    assert.equal(env.win.MutationObserver, env.MockMutationObserver);
    assert.equal(env.doc.getListenerCount('pointerdown'), 0);
    assert.equal(env.doc.getListenerCount('keydown'), 0);
});

test('V14-2 FM4: deduplicates detached addedNodes and preserves 100% of removedNodes', async () => {
    const { installObserverCoalescer } = await import('../extensions/ST-SpeedBoost/observer-coalescer.js');
    const env = createFakeDomEnv();
    const api = installObserverCoalescer(env.win, { v9CompatMode: false });

    /** @type {any[][]} */
    const received = [];
    const obs = new env.win.MutationObserver((muts) => received.push(muts));
    obs.observe(env.doc.body, { childList: true, subtree: true });
    const rawObs = env.createdObservers[0].inst;

    const detachedAdded = { nodeType: 1, tagName: 'SPAN', isConnected: false };
    const connectedAdded = { nodeType: 1, tagName: 'SPAN', isConnected: true };
    const removed1 = { nodeType: 1, tagName: 'DIV', id: 'old1', isConnected: false };
    const removed2 = { nodeType: 1, tagName: 'DIV', id: 'old2', isConnected: false };

    env.win.__ST_STREAM_ACTIVE__ = true;
    rawObs.trigger([
        makeRecord({ target: env.doc.body, addedNodes: [detachedAdded, connectedAdded], removedNodes: [removed1] }),
        makeRecord({ target: env.doc.body, addedNodes: [connectedAdded], removedNodes: [removed2] }),
    ]);
    env.advanceTime(120);

    assert.equal(received.length, 1);
    const allAdded = received[0].flatMap((r) => r.addedNodes);
    const allRemoved = received[0].flatMap((r) => r.removedNodes);
    assert.deepEqual(allAdded, [connectedAdded], 'detached and duplicate addedNodes must be dropped');
    assert.deepEqual(allRemoved, [removed1, removed2], '100% of removedNodes must be preserved');

    const stats = api.getStats();
    assert.equal(stats.droppedDetachedAdded, 1, 'droppedDetachedAdded counts only isConnected === false');
    assert.equal(stats.preservedRemoved, 2);
    api.destroy();
});

test('V14-2 FM4: urgent sync flush on iframe, script, #curEditTextarea, takeRecords(), settled hooks & 300ms input bypass', async () => {
    const { installObserverCoalescer } = await import('../extensions/ST-SpeedBoost/observer-coalescer.js');
    const env = createFakeDomEnv();
    const api = installObserverCoalescer(env.win, { v9CompatMode: false });

    /** @type {any[][]} */
    const received = [];
    const obs = new env.win.MutationObserver((muts) => received.push(muts));
    obs.observe(env.chatEl, { childList: true, subtree: true });
    const rawObs = env.createdObservers[0].inst;
    env.win.__ST_STREAM_ACTIVE__ = true;

    const normal = { nodeType: 1, tagName: 'P', isConnected: true };
    const iframe = { nodeType: 1, tagName: 'IFRAME', isConnected: true };
    const script = { nodeType: 1, tagName: 'SCRIPT', isConnected: true };
    const editArea = { nodeType: 1, tagName: 'TEXTAREA', id: 'curEditTextarea', isConnected: true };

    rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [normal] })]);
    assert.equal(received.length, 0);
    rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [iframe] })]);
    assert.equal(received.length, 1, 'iframe must trigger synchronous flush');

    rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [script] })]);
    assert.equal(received.length, 2, 'script must trigger synchronous flush');

    rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [editArea] })]);
    assert.equal(received.length, 3, '#curEditTextarea must trigger synchronous flush');

    rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [normal] })]);
    assert.equal(received.length, 3);
    const taken = obs.takeRecords();
    assert.equal(taken.length, 1, 'takeRecords() must return pending records synchronously');
    env.advanceTime(150);
    assert.equal(received.length, 3, 'timer must be cleared after takeRecords()');

    rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [normal] })]);
    assert.equal(received.length, 3);
    for (const hook of env.settledHooks) hook();
    assert.equal(received.length, 4, 'settled hooks (isFinal) must flush synchronously');

    rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [normal] })]);
    assert.equal(received.length, 4);
    env.doc.dispatchEvent('pointerdown', { target: { nodeType: 1, tagName: 'BUTTON' } });
    assert.equal(received.length, 5, 'pointerdown must flush pending batch immediately');
    rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [normal] })]);
    assert.equal(received.length, 6, 'pointerdown bypass stays active within 300ms');

    env.advanceTime(250);
    env.doc.dispatchEvent('keydown');
    env.advanceTime(200);
    rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [normal] })]);
    assert.equal(received.length, 7, 'keydown bypass stays active within 300ms');

    env.advanceTime(350);
    rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [normal] })]);
    assert.equal(received.length, 7, 'coalescing resumes after 300ms idle');
    env.advanceTime(120);
    assert.equal(received.length, 8);

    api.destroy();
    assert.equal(env.settledHooks.size, 0, 'destroy must remove settled hook');
});

test('V14-2 FM4: bypasses attributes/characterData observers targeting specific child elements & honors v9CompatMode', async () => {
    const { installObserverCoalescer } = await import('../extensions/ST-SpeedBoost/observer-coalescer.js');
    const env = createFakeDomEnv();
    const api = installObserverCoalescer(env.win, { v9CompatMode: false });

    /** @type {any[][]} */
    const childReceived = [];
    const childObs = new env.win.MutationObserver((muts) => childReceived.push(muts));
    childObs.observe(env.childEl, { attributes: true, characterData: true, subtree: true });
    const rawChildObs = env.createdObservers[0].inst;

    /** @type {any[][]} */
    const attrOnlyRootReceived = [];
    const attrOnlyObs = new env.win.MutationObserver((muts) => attrOnlyRootReceived.push(muts));
    attrOnlyObs.observe(env.chatEl, { attributes: true, subtree: true });
    const rawAttrOnlyObs = env.createdObservers[1].inst;

    env.win.__ST_STREAM_ACTIVE__ = true;
    rawChildObs.trigger([makeRecord({ type: 'attributes', target: env.childEl, attributeName: 'class' })]);
    assert.equal(childReceived.length, 1, 'child attributes/characterData observer must bypass coalescer');

    rawAttrOnlyObs.trigger([makeRecord({ type: 'attributes', target: env.chatEl, attributeName: 'data-state' })]);
    assert.equal(attrOnlyRootReceived.length, 1, 'attribute-only root observer must bypass coalescer');
    api.destroy();

    const compatEnv = createFakeDomEnv();
    const compatApi = installObserverCoalescer(compatEnv.win, { v9CompatMode: true });
    assert.equal(compatEnv.win.MutationObserver, compatEnv.MockMutationObserver, 'v9CompatMode must leave native MutationObserver untouched');
    compatApi.destroy();
    assert.equal(compatEnv.doc.getListenerCount('pointerdown'), 0);
});

test('V14-2: preserves st-chatu8-dna observer filtering and 120ms debounce', async () => {
    const { installObserverCoalescer } = await import('../extensions/ST-SpeedBoost/observer-coalescer.js');
    const env = createFakeDomEnv();
    const api = installObserverCoalescer(env.win, { v9CompatMode: false });

    let calls = 0;
    function dnaCallback(_muts, _obs) {
        const marker = 'st-chatu8-click-trigger-bubble';
        const ensure = 'ensureClickTriggerDnaButton';
        if (marker && ensure) calls++;
    }
    const obs = new env.win.MutationObserver(dnaCallback);
    obs.observe(env.doc.body, { childList: true, subtree: true });
    const rawObs = env.createdObservers[0].inst;

    const plainEl = { nodeType: 1, classList: { contains: () => false }, childElementCount: 0, querySelector: () => null };
    const bubbleEl = { nodeType: 1, classList: { contains: (c) => c === 'st-chatu8-click-trigger-bubble' }, childElementCount: 0, querySelector: () => null };

    rawObs.trigger([makeRecord({ addedNodes: [plainEl] })]);
    env.advanceTime(200);
    assert.equal(calls, 0, 'non-bubble mutation must be ignored');

    rawObs.trigger([makeRecord({ addedNodes: [bubbleEl] })]);
    env.advanceTime(80);
    assert.equal(calls, 0, 'must debounce st-chatu8-dna by 120ms');
    rawObs.trigger([makeRecord({ addedNodes: [bubbleEl] })]);
    env.advanceTime(120);
    assert.equal(calls, 1, 'debounced bubble mutation fires once');

    api.destroy();
});

test('V14-2: patches RossAscends-mods.js (LF & CRLF) with <math> stream guard and ResizeObserver borderBoxSize', async () => {
    const buildRossFixture = (eol = '\n', includeResize = true) => {
        const base = [
            'const observerConfig = { childList: true, subtree: true };',
            'const observer = new MutationObserver(function (mutations) {',
            '    mutations.forEach(function (mutation) {',
            '        if (!(mutation.target instanceof HTMLElement)) {',
            '            return;',
            '        }',
            "        if (mutation.target.classList.contains('online_status_text')) {",
            '            checkStatusDebounced();',
            '        } else if (mutation.target.parentNode === SelectedCharacterTab) {',
            '            countTokensShortDebounced();',
            "        } else if (mutation.target.classList.contains('mes_text')) {",
            "            for (const element of mutation.target.getElementsByTagName('math')) {",
            '                element.childNodes.forEach(function (child) {',
            '                    if (child.nodeType === Node.TEXT_NODE) {',
            "                        child.textContent = '';",
            '                    }',
            '                });',
            '            }',
            '        }',
            '    });',
            '});',
            'observer.observe(document.documentElement, observerConfig);',
        ];
        if (includeResize) {
            base.push(
                'export function wireResize(chatBlock) {',
                "    const cssAutofit = CSS.supports('field-sizing', 'content');",
                '    if (cssAutofit) {',
                '        let lastHeight = chatBlock.offsetHeight;',
                '        const chatBlockResizeObserver = new ResizeObserver((entries) => {',
                '            for (const entry of entries) {',
                '                if (entry.target !== chatBlock) {',
                '                    continue;',
                '                }',
                '',
                '                const threshold = 1;',
                '                const newHeight = chatBlock.offsetHeight;',
                '                const deltaHeight = newHeight - lastHeight;',
                '                const isScrollAtBottom = Math.abs(chatBlock.scrollHeight - chatBlock.scrollTop - newHeight) <= threshold;',
                '',
                '                if (!isScrollAtBottom && Math.abs(deltaHeight) > threshold) {',
                '                    chatBlock.scrollTop -= deltaHeight;',
                '                }',
                '                lastHeight = newHeight;',
                '            }',
                '        });',
                '',
                '        chatBlockResizeObserver.observe(chatBlock);',
                '    }',
                '}',
            );
        }
        return base.join(eol) + eol;
    };

    for (const [label, eol, includeResize] of [['LF', '\n', true], ['CRLF', '\r\n', true], ['LF-no-resize', '\n', false]]) {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v14-ross-'));
        try {
            const rel = 'public/scripts/RossAscends-mods.js';
            const abs = path.join(tmp, rel);
            fs.mkdirSync(path.dirname(abs), { recursive: true });
            const orig = buildRossFixture(eol, includeResize);
            fs.writeFileSync(abs, orig, 'utf8');
            assert.equal(isCoreHookApplied('patch_frontend_render_perf', rel, orig), false, label);

            const backup = new BackupSession(tmp, 'default-user', ['patch_frontend_render_perf']);
            const results = [];
            const incompatibleFiles = [];
            await applyFrontendRenderPatch({
                stPath: tmp,
                selected: new Set(['patch_frontend_render_perf']),
                backup,
                results,
                incompatibleFiles,
            });
            await backup.commitJsBatch();

            const patched = fs.readFileSync(abs, 'utf8');
            assert.equal(isCoreHookApplied('patch_frontend_render_perf', rel, patched), true, label);
            assert.equal(patched.includes('_stRossObserverV14'), true, label);
            if (includeResize) {
                assert.equal(patched.includes('borderBoxSize'), true, label);
                assert.equal(patched.includes('_stRossResizeV14'), true, label);
            }
            if (eol === '\r\n') {
                assert.equal(patched.includes('\r\n'), true, 'must preserve CRLF');
            }

            const backup2 = new BackupSession(tmp, 'default-user', ['patch_frontend_render_perf']);
            const results2 = [];
            await applyFrontendRenderPatch({
                stPath: tmp,
                selected: new Set(['patch_frontend_render_perf']),
                backup: backup2,
                results: results2,
                incompatibleFiles: [],
            });
            await backup2.commitJsBatch();
            assert.equal(fs.readFileSync(abs, 'utf8'), patched, `${label} must be idempotent`);

            if (label === 'LF') {
                let mathScans = 0;
                /** @type {MutationCallback | null} */
                let capturedMo = null;
                /** @type {((entries: any[]) => void) | null} */
                let capturedRo = null;
                class FakeHTMLElement {}
                const mathTextNode = { nodeType: 3, textContent: 'x+y' };
                const mathEl = { childNodes: [mathTextNode] };
                const mesTarget = Object.assign(new FakeHTMLElement(), {
                    isConnected: true,
                    classList: { contains: (c) => c === 'mes_text' },
                    parentNode: null,
                    getElementsByTagName(tag) {
                        if (tag === 'math') {
                            mathScans++;
                            return [mathEl];
                        }
                        return [];
                    },
                });
                const settledHooks = new Set();
                let scrollHeightReads = 0;
                let offsetHeightReads = 0;
                const chatBlock = {
                    _scrollTop: 100,
                    get offsetHeight() { offsetHeightReads++; return 500; },
                    get scrollHeight() { scrollHeightReads++; return 1200; },
                    get scrollTop() { return this._scrollTop; },
                    set scrollTop(v) { this._scrollTop = v; },
                };
                const sandbox = {
                    globalThis: { __ST_STREAM_ACTIVE__: true, __ST_STREAM_SETTLED_HOOKS__: settledHooks },
                    HTMLElement: FakeHTMLElement,
                    Node: { TEXT_NODE: 3 },
                    SelectedCharacterTab: {},
                    document: { documentElement: {} },
                    CSS: { supports: () => true },
                    checkStatusDebounced: () => {},
                    countTokensShortDebounced: () => {},
                    MutationObserver: class { constructor(cb) { capturedMo = cb; } observe() {} },
                    ResizeObserver: class { constructor(cb) { capturedRo = cb; } observe() {} },
                };
                const runnable = patched.replace('export function wireResize(', 'function wireResize(');
                vm.runInNewContext(`${runnable}\nwireResize(chatBlock);`, { ...sandbox, chatBlock });

                assert.ok(capturedMo && capturedRo);
                capturedMo([{ target: mesTarget }], /** @type {any} */ ({}));
                capturedMo([{ target: mesTarget }], /** @type {any} */ ({}));
                assert.equal(mathScans, 0, 'must skip <math> scan while streaming');
                assert.equal(mathTextNode.textContent, 'x+y');

                sandbox.globalThis.__ST_STREAM_ACTIVE__ = false;
                for (const hook of settledHooks) hook();
                assert.equal(mathScans, 1, 'must flush <math> scan exactly once on settled hook');
                assert.equal(mathTextNode.textContent, '');

                offsetHeightReads = 0;
                scrollHeightReads = 0;
                capturedRo([{ target: chatBlock, borderBoxSize: [{ blockSize: 500.5 }] }]);
                assert.equal(offsetHeightReads, 0, 'must read borderBoxSize instead of offsetHeight');
                assert.equal(scrollHeightReads, 0, 'must skip scrollHeight when |deltaHeight| <= 1');

                capturedRo([{ target: chatBlock, borderBoxSize: [{ blockSize: 520 }] }]);
                assert.equal(offsetHeightReads, 0);
                assert.equal(scrollHeightReads, 1);
                assert.equal(chatBlock._scrollTop, 80);
            }
        } finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    }
});

test('V14-2: observer coalescer edge invariants (container descendants, instanceof, disconnect timer cleanup, per-target mode, empty takeRecords & dnaTimer destroy)', async () => {
    const { installObserverCoalescer } = await import('../extensions/ST-SpeedBoost/observer-coalescer.js');
    const env = createFakeDomEnv();
    const api = installObserverCoalescer(env.win, { v9CompatMode: false });

    const chatWithDescendants = {
        nodeType: 1,
        tagName: 'DIV',
        id: 'chat',
        childElementCount: 5,
        querySelector: (sel) => (sel.includes('script') || sel.includes('iframe') ? { tagName: 'SCRIPT' } : null),
    };

    /** @type {any[][]} */
    const received = [];
    const obs = new env.win.MutationObserver((muts) => received.push(muts));
    assert.equal(obs instanceof env.win.MutationObserver, true);
    obs.observe(chatWithDescendants, { childList: true, subtree: true });
    const rawObs = env.createdObservers[0].inst;

    env.win.__ST_STREAM_ACTIVE__ = true;
    const plainP = { nodeType: 1, tagName: 'P', isConnected: true, childElementCount: 0 };
    rawObs.trigger([makeRecord({ target: chatWithDescendants, addedNodes: [plainP] })]);
    assert.equal(received.length, 0, 'container target with existing script/iframe descendants must still coalesce plain appends');
    env.advanceTime(120);
    assert.equal(received.length, 1);

    const detachedOnly = { nodeType: 1, tagName: 'SPAN', isConnected: false };
    const flushedBefore = api.getStats().flushed;
    rawObs.trigger([makeRecord({ target: chatWithDescendants, addedNodes: [detachedOnly] })]);
    const takenEmpty = obs.takeRecords();
    assert.equal(takenEmpty.length, 0);
    assert.equal(api.getStats().flushed, flushedBefore, 'empty sanitized takeRecords() must not increment flushed');

    rawObs.trigger([makeRecord({ target: chatWithDescendants, addedNodes: [plainP] })]);
    obs.disconnect();
    env.advanceTime(200);
    assert.equal(received.length, 1, 'disconnect() must clear pending queue and timer with zero post-disconnect delivery');

    obs.observe(chatWithDescendants, { childList: true, subtree: true });
    rawObs.trigger([makeRecord({ target: chatWithDescendants, addedNodes: [plainP] })]);
    assert.equal(received.length, 1, 're-observe broad childList resumes coalescing');
    obs.observe(env.childEl, { attributes: true });
    assert.equal(received.length, 2, 'adding non-qualifying child target flushes prior pending batch');
    rawObs.trigger([makeRecord({ type: 'attributes', target: env.childEl, attributeName: 'class' })]);
    assert.equal(received.length, 3, 'multi-target observer with non-qualifying attributes target bypasses coalescing');

    obs.observe(chatWithDescendants, { attributes: true, subtree: true });
    rawObs.trigger([makeRecord({ type: 'attributes', target: chatWithDescendants, attributeName: 'data-x' })]);
    assert.equal(received.length, 4, 're-calling observe() with attributes-only disables coalescing for that target');

    let dnaCalls = 0;
    function dnaCallback() {
        const marker = 'st-chatu8-click-trigger-bubble';
        const ensure = 'ensureClickTriggerDnaButton';
        if (marker && ensure) dnaCalls++;
    }
    const dnaObs = new env.win.MutationObserver(dnaCallback);
    dnaObs.observe(env.doc.body, { childList: true, subtree: true });
    const rawDnaObs = env.createdObservers[1].inst;
    const bubbleEl = { nodeType: 1, classList: { contains: (c) => c === 'st-chatu8-click-trigger-bubble' }, childElementCount: 0, querySelector: () => null };
    rawDnaObs.trigger([makeRecord({ addedNodes: [bubbleEl] })]);
    api.destroy();
    env.advanceTime(200);
    assert.equal(dnaCalls, 0, 'api.destroy() must cancel in-flight st-chatu8-dna timer');
});

test('V14-2: live v9CompatMode toggle flushes pending records immediately and passes through synchronously', async () => {
    const { installObserverCoalescer } = await import('../extensions/ST-SpeedBoost/observer-coalescer.js');

    // 1. Live prefs.v9CompatMode toggle
    {
        const env = createFakeDomEnv();
        const prefs = { v9CompatMode: false };
        const api = installObserverCoalescer(env.win, prefs);
        /** @type {any[][]} */
        const received = [];
        const obs = new env.win.MutationObserver((muts) => received.push(muts));
        obs.observe(env.chatEl, { childList: true, subtree: true });
        const rawObs = env.createdObservers[0].inst;

        env.win.__ST_STREAM_ACTIVE__ = true;
        const nodeA = { nodeType: 1, tagName: 'P', isConnected: true, childElementCount: 0 };
        const nodeB = { nodeType: 1, tagName: 'P', isConnected: true, childElementCount: 0 };
        rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [nodeA] })]);
        assert.equal(received.length, 0, 'coalesces before compat toggle');

        prefs.v9CompatMode = true;
        rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [nodeB] })]);
        assert.equal(received.length, 2, 'must flush pending record immediately and deliver incoming record synchronously');
        assert.equal(received[0][0].addedNodes[0], nodeA);
        assert.equal(received[1][0].addedNodes[0], nodeB);

        const nodeC = { nodeType: 1, tagName: 'P', isConnected: true, childElementCount: 0 };
        rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [nodeC] })]);
        assert.equal(received.length, 3, 'subsequent mutations pass through synchronously while v9CompatMode is true');
        api.destroy();
    }

    // 2. Live win.__ST_V9_COMPAT_MODE__ and globalThis.__ST_V9_COMPAT_MODE__ toggles
    for (const targetKind of ['win', 'global']) {
        const env = createFakeDomEnv();
        const api = installObserverCoalescer(env.win, { v9CompatMode: false });
        /** @type {any[][]} */
        const received = [];
        const obs = new env.win.MutationObserver((muts) => received.push(muts));
        obs.observe(env.chatEl, { childList: true, subtree: true });
        const rawObs = env.createdObservers[0].inst;
        env.win.__ST_STREAM_ACTIVE__ = true;

        const n1 = { nodeType: 1, tagName: 'P', isConnected: true, childElementCount: 0 };
        const n2 = { nodeType: 1, tagName: 'P', isConnected: true, childElementCount: 0 };
        rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [n1] })]);
        assert.equal(received.length, 0);

        const prevGlobal = globalThis.__ST_V9_COMPAT_MODE__;
        try {
            if (targetKind === 'win') env.win.__ST_V9_COMPAT_MODE__ = true;
            else globalThis.__ST_V9_COMPAT_MODE__ = true;

            rawObs.trigger([makeRecord({ target: env.chatEl, addedNodes: [n2] })]);
            assert.equal(received.length, 2, `${targetKind} compat toggle must flush pending + pass through synchronously`);
        } finally {
            globalThis.__ST_V9_COMPAT_MODE__ = prevGlobal;
            api.destroy();
        }
    }
});

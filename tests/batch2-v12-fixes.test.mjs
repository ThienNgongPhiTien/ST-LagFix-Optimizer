import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function withTempDir(prefix, fn) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    try {
        return await fn(dir);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

test('V12-1: SettingsSaveCoordinator keeps hash backend consistent across WASM warm-up and fallback', async () => {
    const bridge = await import('../templates/st-v12-wasm-bridge.js');
    const { createSettingsSaveCoordinator } = await import('../templates/st-v8-settings-client.js');

    const prevDisable = globalThis.__ST_V12_DISABLE_WASM_CORE__;
    try {
        // Start with WASM disabled (simulating JS baseline before WASM finishes warm-up)
        bridge.resetWasmCoreForTest({ forceDisabled: true });
        globalThis.__ST_V12_DISABLE_WASM_CORE__ = true;
        assert.equal(bridge.getHashBackend(), 'js');

        const coord = createSettingsSaveCoordinator({ fetchFn: async () => ({ ok: true }) });
        const payload = {
            theme: 'Dark',
            amount_gen: 250,
            extension_settings: { my_ext: { enabled: true, nested: { a: 'x'.repeat(200) } } },
        };
        await coord.captureBaseline(payload, 8);
        assert.equal(coord.baselineBackend, 'js');
        assert.equal(coord.baselineSynced, true);

        // Now WASM becomes ready mid-session
        bridge.resetWasmCoreForTest({ forceDisabled: false });
        globalThis.__ST_V12_DISABLE_WASM_CORE__ = false;
        const initRes = await bridge.initWasmCore();
        assert.equal(initRes.ready, true);
        assert.equal(bridge.getHashBackend(), 'wasm');

        // Save with identical payload MUST remain a noop (no false-dirty full/patch save)
        let fullSaveCalled = 0;
        const saveRes = await coord.save({
            payload,
            fallbackFullSaveFn: async () => { fullSaveCalled++; return true; },
        });
        assert.equal(saveRes.op, 'noop', 'switching JS->WASM mid-session must not false-dirty a JS baseline');
        assert.equal(fullSaveCalled, 0);

        // Conversely, capture under WASM then disable WASM -> safe full_backend_switch fallback
        const coordWasm = createSettingsSaveCoordinator({ fetchFn: async () => ({ ok: true }) });
        await coordWasm.captureBaseline(payload, 8);
        assert.equal(coordWasm.baselineBackend, 'wasm');

        bridge.setWasmCoreEnabled(false);
        const switchRes = await coordWasm.save({
            payload,
            fallbackFullSaveFn: async () => { fullSaveCalled++; return true; },
        });
        assert.equal(switchRes.op, 'full_backend_switch');
        assert.equal(fullSaveCalled, 1);
        assert.equal(coordWasm.baselineBackend, 'js');
    } finally {
        bridge.resetWasmCoreForTest();
        if (prevDisable === undefined) delete globalThis.__ST_V12_DISABLE_WASM_CORE__;
        else globalThis.__ST_V12_DISABLE_WASM_CORE__ = prevDisable;
    }
});

test('V12-1: st-v8-chat-io keeps delta baseline consistent when WASM loads after sync', async () => {
    const bridge = await import('../templates/st-v12-wasm-bridge.js');
    const { recordFullChatSynced, tryDeltaSaveChat, invalidateDeltaChatState } = await import('../templates/st-v8-chat-io.js');

    const prevEnable = globalThis.__ST_V8_ENABLE_DELTA_SAVE__;
    const prevDisableDelta = globalThis.__ST_V8_DISABLE_DELTA_SAVE__;
    const prevDisableWasm = globalThis.__ST_V12_DISABLE_WASM_CORE__;
    try {
        globalThis.__ST_V8_ENABLE_DELTA_SAVE__ = true;
        globalThis.__ST_V8_DISABLE_DELTA_SAVE__ = false;

        bridge.resetWasmCoreForTest({ forceDisabled: true });
        globalThis.__ST_V12_DISABLE_WASM_CORE__ = true;

        const metadata = { note: 'v1' };
        const msgs = [{ is_user: true, mes: 'hi', name: 'U' }, { is_user: false, mes: 'hello', name: 'A' }];
        await recordFullChatSynced({
            avatarUrl: 'char.png',
            fileName: 'c1.jsonl',
            metadata,
            trimmedChat: msgs,
            diskSize: 500,
            totalLines: 3,
        });

        // Turn WASM on after sync
        bridge.resetWasmCoreForTest({ forceDisabled: false });
        globalThis.__ST_V12_DISABLE_WASM_CORE__ = false;
        assert.equal((await bridge.initWasmCore()).ready, true);

        const r1 = await tryDeltaSaveChat({
            avatarUrl: 'char.png',
            fileName: 'c1.jsonl',
            metadata,
            trimmedChat: msgs,
        });
        assert.deepEqual(r1, { handled: true, op: 'noop' }, 'JS delta baseline must stay noop after WASM loads');

        // Mutating message must still be detected accurately
        const r2 = await tryDeltaSaveChat({
            avatarUrl: 'char.png',
            fileName: 'c1.jsonl',
            metadata,
            trimmedChat: [msgs[0], { ...msgs[1], mes: 'hello!' }],
        });
        assert.equal(r2.handled, false, 'mutated tail must not be skipped');
    } finally {
        invalidateDeltaChatState();
        bridge.resetWasmCoreForTest();
        if (prevEnable === undefined) delete globalThis.__ST_V8_ENABLE_DELTA_SAVE__;
        else globalThis.__ST_V8_ENABLE_DELTA_SAVE__ = prevEnable;
        if (prevDisableDelta === undefined) delete globalThis.__ST_V8_DISABLE_DELTA_SAVE__;
        else globalThis.__ST_V8_DISABLE_DELTA_SAVE__ = prevDisableDelta;
        if (prevDisableWasm === undefined) delete globalThis.__ST_V12_DISABLE_WASM_CORE__;
        else globalThis.__ST_V12_DISABLE_WASM_CORE__ = prevDisableWasm;
    }
});

test('V12-1: MediaBlobLru reuses keys across mid-session WASM warm-up without duplicate Blob URLs', async () => {
    const bridge = await import('../templates/st-v12-wasm-bridge.js');
    const { MediaBlobLru } = await import('../templates/st-v8-media-lru.js');

    const prevDisable = globalThis.__ST_V12_DISABLE_WASM_CORE__;
    try {
        bridge.resetWasmCoreForTest({ forceDisabled: true });
        globalThis.__ST_V12_DISABLE_WASM_CORE__ = true;

        const lru = new MediaBlobLru({ minBase64Chars: 64 });
        const dataUri = `data:image/png;base64,${Buffer.alloc(128, 0x42).toString('base64')}`;
        let created = 0;
        const createUrl = () => `blob:test/${++created}`;
        const revokeUrl = () => {};

        const a1 = lru.acquire(dataUri, createUrl, revokeUrl);
        assert.equal(a1.reused, false);
        assert.equal(created, 1);

        // WASM warms up while entry is still live in LRU
        bridge.resetWasmCoreForTest({ forceDisabled: false });
        globalThis.__ST_V12_DISABLE_WASM_CORE__ = false;
        assert.equal((await bridge.initWasmCore()).ready, true);

        const a2 = lru.acquire(dataUri, createUrl, revokeUrl);
        assert.equal(a2.reused, true, 'must reuse existing Blob URL across JS->WASM switch');
        assert.equal(a2.key, a1.key);
        assert.equal(a2.url, a1.url);
        assert.equal(created, 1);
    } finally {
        bridge.resetWasmCoreForTest();
        if (prevDisable === undefined) delete globalThis.__ST_V12_DISABLE_WASM_CORE__;
        else globalThis.__ST_V12_DISABLE_WASM_CORE__ = prevDisable;
    }
});

test('V12-2: compute worker global exposes prewarmWorldInfoBundles and computeSaveHash', async () => {
    await import('../templates/st-v12-worker-client.js');
    const { getOrBuildWiIndex, prewarmBundlesInWorker, clearWiV8Caches } = await import('../templates/st-v8-wi-engine.js');

    const api = globalThis.__ST_V12_COMPUTE_WORKER__;
    assert.equal(typeof api?.prewarmWorldInfoBundles, 'function');
    assert.equal(typeof api?.computeSaveHash, 'function');
    assert.equal(typeof api?.scheduleCharIndexBuild, 'function');
    assert.equal(typeof api?.getReadyCharIndex, 'function');

    // prewarmBundlesInWorker uses globalThis.__ST_V12_COMPUTE_WORKER__ when workerClient is omitted
    clearWiV8Caches();
    const prevApi = globalThis.__ST_V12_COMPUTE_WORKER__;
    let calledWith = null;
    try {
        globalThis.__ST_V12_COMPUTE_WORKER__ = {
            ...prevApi,
            async prewarmWorldInfoBundles(indexKey, entryCount, keywords, bundles) {
                calledWith = { indexKey, entryCount, keywords, bundles };
                return new Map();
            },
        };
        const idx = getOrBuildWiIndex([{ uid: 1, key: ['alpha'], keysecondary: [] }], false, false, null);
        await prewarmBundlesInWorker(idx, [{ id: 'b1', text: 'alpha test' }]);
        assert.ok(calledWith);
        assert.equal(calledWith.indexKey, idx.sig);
    } finally {
        globalThis.__ST_V12_COMPUTE_WORKER__ = prevApi;
    }
});

test('V12-3: WI engine hashes full text (no sampled skips) and lazy-allocates JS trie', async () => {
    const bridge = await import('../templates/st-v12-wasm-bridge.js');
    const { StV8AhoCorasick, getOrBuildWiIndex, scanTextWithCache, clearWiV8Caches } = await import('../templates/st-v8-wi-engine.js');

    // 1. Lazy JS trie allocation
    const ac = new StV8AhoCorasick();
    ac.addPattern('dragon', 0, false);
    ac.build();
    assert.equal(ac.patternCount, 1);
    assert.equal(ac.rootLut, null, 'rootLut (256 KB Int32Array) must not be allocated until JS scan runs');
    const pri = new Uint8Array(1);
    const sec = new Int32Array(1);
    ac.scan('a dragon flies', pri, sec);
    assert.equal(pri[0], 1);
    assert.ok(ac.rootLut instanceof Int32Array, 'JS trie builds lazily on first JS scan');

    // 2. Full-text cache key catches a keyword inserted in the middle of a >12 KB text
    try {
        clearWiV8Caches();
        await bridge.initWasmCore();
        const idx = getOrBuildWiIndex([{ uid: 1, key: ['secretword'], keysecondary: [] }], false, false, null);
        const base = 'a'.repeat(12000);
        const withMid = base.slice(0, 6000) + 'secretword' + base.slice(6010);
        assert.equal(base.length, withMid.length);
        const v1 = scanTextWithCache(idx, base, base, false);
        const v2 = scanTextWithCache(idx, withMid, withMid, false);
        assert.equal(v1.priHit[0], 0);
        assert.equal(v2.priHit[0], 1, 'full-text hash must detect mid-string keyword change');
    } finally {
        clearWiV8Caches();
        bridge.resetWasmCoreForTest();
    }
});

test('V12-4: _stHeavyCodeShieldV123 ignores non-HTML code examples and respects v9CompatMode', async () => {
    const { applyFrontendRenderPatch } = await import('../modules/patches/frontend-render-patch.mjs');
    const { installHeavyCodeShield } = await import('../templates/st-v12-heavy-code-shield.js');
    const { BackupSession } = await import('../modules/patch-primitives.mjs');

    const baseScriptJs = [
        'export function addCopyToCodeBlocks(messageElement) {',
        "    const codeBlocks = $(messageElement).find('pre code');",
        '    for (let i = 0; i < codeBlocks.length; i++) {',
        '        hljs.highlightElement(codeBlocks.get(i));',
        '    }',
        '}',
        '',
    ].join('\n');

    await withTempDir('st-v12-4-', async (tmp) => {
        const scriptPath = path.join(tmp, 'public/script.js');
        fs.mkdirSync(path.dirname(scriptPath), { recursive: true });
        fs.writeFileSync(scriptPath, baseScriptJs);

        const backup = new BackupSession(tmp, 'test', ['patch_frontend_render_perf']);
        await applyFrontendRenderPatch({
            stPath: tmp,
            selected: new Set(['patch_frontend_render_perf']),
            backup,
            results: [],
            incompatibleFiles: [],
        });
        const patched = fs.readFileSync(scriptPath, 'utf8');
        assert.ok(patched.includes("from './scripts/st-v12-heavy-code-shield.js'"));
        assert.equal(fs.existsSync(path.join(tmp, 'public/scripts/st-v12-heavy-code-shield.js')), true);

        const makeClassList = (init = []) => {
            const s = new Set(init);
            return {
                add: (...a) => a.forEach((x) => s.add(x)),
                remove: (...a) => a.forEach((x) => s.delete(x)),
                toggle: (x, force) => {
                    const next = force === undefined ? !s.has(x) : Boolean(force);
                    if (next) s.add(x); else s.delete(x);
                    return next;
                },
                contains: (x) => s.has(x),
            };
        };
        const makeCode = (txt, className = '') => {
            const preEl = { tagName: 'PRE', classList: makeClassList(), isConnected: true, parentElement: { querySelector: () => null } };
            const codeEl = { nodeType: 1, tagName: 'CODE', className, textContent: txt, parentElement: preEl };
            return { preEl, codeEl };
        };

        const rootClassList = makeClassList();
        const sandbox = {
            extension_settings: { tavern_helper: { render: { enabled: true } }, disabledExtensions: [] },
            document: {
                documentElement: { classList: rootClassList },
                head: { appendChild: () => {} },
                getElementById: () => null,
                createElement: () => ({ id: '', textContent: '' }),
                addEventListener: () => {},
            },
            $: (el) => ({ find: () => ({ length: el.length, get: (i) => el[i] }) }),
            hljs: { highlightElement: () => {} },
            setTimeout: () => 1,
            globalThis: {},
        };
        sandbox.globalThis = sandbox;
        sandbox._stInstallHeavyCodeShield = (opts) => installHeavyCodeShield({ ...opts, doc: sandbox.document, win: sandbox, setTimeoutFn: sandbox.setTimeout });
        const runnable = patched
            .replace(/import\s*\{[\s\S]*?\}\s*from\s*'\.\/scripts\/st-v12-heavy-code-shield\.js';\r?\n/, '')
            .replace('export function addCopyToCodeBlocks', 'function addCopyToCodeBlocks');
        vm.runInNewContext(runnable, sandbox);

        // JS code mentioning "<head>" and "<body>" inside strings must NOT be hidden as frontend HTML
        const jsDoc = makeCode('const sample = "<html><head></head><body>hi</body></html>";\n' + '// comment\n'.repeat(300), 'language-js');
        sandbox.addCopyToCodeBlocks([jsDoc.codeEl]);
        assert.equal(jsDoc.preEl.classList.contains('st-pre-th-pending'), false, 'language-js must never be hidden as frontend HTML');
        assert.equal(jsDoc.preEl.classList.contains('st-th-pre-revealed'), true);

        // Plain markdown mentioning "<body" late in text must NOT be hidden either
        const mdNote = makeCode('Explanation line\n'.repeat(400) + 'Use <body> tag carefully.', '');
        sandbox.addCopyToCodeBlocks([mdNote.codeEl]);
        assert.equal(mdNote.preEl.classList.contains('st-pre-th-pending'), false);

        // Real HTML document still gets shielded
        const realHtml = makeCode('<!doctype html><html><head></head><body>' + 'a'.repeat(5000) + '</body></html>', 'language-html');
        sandbox.addCopyToCodeBlocks([realHtml.codeEl]);
        assert.equal(realHtml.preEl.classList.contains('st-pre-th-pending'), true);

        // v9CompatMode suppresses st-th-render-active class (bypasses CSS :has rule)
        sandbox.__ST_V9_COMPAT_MODE__ = true;
        sandbox.addCopyToCodeBlocks([realHtml.codeEl]);
        assert.equal(rootClassList.contains('st-th-render-active'), false, 'v9CompatMode must disable st-th-render-active');
    });
});

test('V12-5: WASM_ASSET_VERSION synced in bump-version, JS AC cap enforced, Rust MAX_AC_NODES/shrink_to present', async () => {
    const bridge = await import('../templates/st-v12-wasm-bridge.js');
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
    const bridgeSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v12-wasm-bridge.js'), 'utf8');
    const bumpSrc = fs.readFileSync(path.join(ROOT_DIR, 'scripts/bump-version.mjs'), 'utf8');
    const acRs = fs.readFileSync(path.join(ROOT_DIR, 'rust/st-lagfix-core/src/aho_corasick.rs'), 'utf8');
    const libRs = fs.readFileSync(path.join(ROOT_DIR, 'rust/st-lagfix-core/src/lib.rs'), 'utf8');

    assert.ok(bridgeSrc.includes(`const WASM_ASSET_VERSION = '${pkg.version}';`));
    assert.ok(bumpSrc.includes('templates/st-v12-wasm-bridge.js'));
    assert.ok(acRs.includes('pub const MAX_AC_NODES: usize = 65_536;'));
    assert.ok(acRs.includes('shrink_to('));
    assert.ok(acRs.includes('-> bool'));
    assert.ok(libRs.includes('AC_SLOTS[slot as usize].add_pattern(pat, slot_code, is_whole_word != 0)'));

    try {
        assert.equal((await bridge.initWasmCore()).ready, true);
        assert.equal(bridge.wasmAcReset(0, 10, 'test'), true);
        assert.equal(bridge.wasmAcAddPattern(0, 'z'.repeat(70_000), 0, false), false, 'Single pattern > MAX_AC_NODES (65,536) must be rejected by rebuilt WASM');
        assert.equal(bridge.wasmAcReset(0, 10, 'test'), true);
        assert.equal(bridge.wasmAcAddPattern(0, 'a'.repeat(30_000), 0, false), true);
        assert.equal(bridge.wasmAcAddPattern(0, 'b'.repeat(30_000), 0, false), true);
        assert.equal(bridge.wasmAcAddPattern(0, 'c'.repeat(10_000), 0, false), false, 'Cumulative nodes > MAX_AC_NODES (65,536) must be rejected by rebuilt WASM');
    } finally {
        bridge.resetWasmCoreForTest();
    }
});

test('V12-6: chat-viewport cancels stale chat-change timers, cleans waiterFlushTimers, and wires detached pre-defer observer', async () => {
    const src = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/chat-viewport.js'), 'utf8');
    assert.ok(src.includes('const waiterFlushTimers = new Set();'));
    assert.ok(src.includes('waiterFlushTimers.delete(tid);'));
    assert.equal(src.includes('iframeRestoreTimers'), false, 'dead iframeRestoreTimers WeakMap must be removed');
    assert.ok(src.includes('scheduleChatChangeTimer'));

    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevIO = globalThis.IntersectionObserver;
    const prevMO = globalThis.MutationObserver;
    const prevST = globalThis.setTimeout;
    const prevCT = globalThis.clearTimeout;
    const prevPreDefer = globalThis.__ST_PRE_DEFER_TH_IFRAME__;
    const prevCompat = globalThis.__ST_V9_COMPAT_MODE__;

    try {
        const makeClassList = (init = []) => {
            const s = new Set(init);
            return {
                add: (...a) => a.forEach((x) => s.add(x)),
                remove: (...a) => a.forEach((x) => s.delete(x)),
                toggle: (x, f) => { const n = f === undefined ? !s.has(x) : Boolean(f); if (n) s.add(x); else s.delete(x); return n; },
                contains: (x) => s.has(x),
            };
        };
        const mkMes = (id) => {
            const m = {
                nodeType: 1, tagName: 'DIV', classList: makeClassList(['mes']), dataset: {},
                children: [], nextElementSibling: null,
                getAttribute: (k) => (k === 'mesid' ? String(id) : null),
                closest: (sel) => (sel === '#chat .mes' ? m : (sel === '#chat' ? chatEl : null)),
                querySelectorAll: () => [],
                getBoundingClientRect: () => ({ top: -1000, bottom: -800, width: 600, height: 200 }),
            };
            return m;
        };
        const m0 = mkMes(0);
        const m1 = mkMes(1);
        const m2 = mkMes(2);
        m0.nextElementSibling = m1;
        m1.nextElementSibling = m2;
        const chatEl = {
            id: 'chat', children: [m0, m1, m2],
            querySelectorAll: () => [],
            getBoundingClientRect: () => ({ top: 0, bottom: 900, width: 800, height: 900 }),
        };
        let moObserved = 0;
        globalThis.MutationObserver = class {
            observe() { moObserved++; }
            disconnect() {}
        };
        globalThis.IntersectionObserver = class {
            observe() {}
            unobserve() {}
            disconnect() {}
        };
        const clearedIds = [];
        const createdTimers = new Map();
        let seq = 1;
        globalThis.setTimeout = (fn, ms) => {
            const id = seq++;
            createdTimers.set(id, { fn, ms });
            return id;
        };
        globalThis.clearTimeout = (id) => {
            clearedIds.push(id);
            createdTimers.delete(id);
        };
        globalThis.document = {
            getElementById: (id) => (id === 'chat' ? chatEl : null),
            documentElement: { classList: makeClassList() },
            addEventListener: () => {},
        };
        globalThis.window = {
            innerHeight: 900,
            innerWidth: 1440,
            addEventListener: () => {},
            SillyTavern: { getContext: () => ({ extensionSettings: { tavern_helper: { render: { enabled: true } } } }) },
        };
        globalThis.__ST_V9_COMPAT_MODE__ = false;

        const { createChatViewportController } = await import('../extensions/ST-SpeedBoost/chat-viewport.js');
        const vp = createChatViewportController({
            prefs: { lazyIframes: true, ultraLiteMode: false, contentVisibility: true, v9CompatMode: false },
            stats: { deferredIframes: 0, restoredIframes: 0 },
            updateStatsUi: () => {},
        });

        // Detached older iframe pre-defer must ensure single chat MutationObserver is attached
        const detached = { id: 'TH-message--0--0', tagName: 'IFRAME', dataset: {}, isConnected: false, closest: () => null };
        assert.equal(globalThis.__ST_PRE_DEFER_TH_IFRAME__(detached, 'x'.repeat(300), { isMessage: true, mesId: 0, slot: 0 }), true);
        assert.ok(moObserved >= 1, 'detached pre-defer must ensure MutationObserver is bound to #chat');

        // Rapid consecutive handleChatChanged calls must cancel earlier 650ms chat-change timers
        vp.handleChatChanged();
        const firstBatch = [...createdTimers.keys()];
        assert.ok(firstBatch.length >= 1);
        vp.handleChatChanged();
        for (const id of firstBatch) {
            assert.ok(clearedIds.includes(id), `expected prior chat-change timer ${id} to be cleared on rapid chat switch`);
        }
    } finally {
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.IntersectionObserver = prevIO;
        globalThis.MutationObserver = prevMO;
        globalThis.setTimeout = prevST;
        globalThis.clearTimeout = prevCT;
        if (prevPreDefer === undefined) delete globalThis.__ST_PRE_DEFER_TH_IFRAME__;
        else globalThis.__ST_PRE_DEFER_TH_IFRAME__ = prevPreDefer;
        if (prevCompat === undefined) delete globalThis.__ST_V9_COMPAT_MODE__;
        else globalThis.__ST_V9_COMPAT_MODE__ = prevCompat;
    }
});

test('V12-7a: createActiveWebTokenizerSlot guards races & failed loads, and fetchCachedAsset refreshes/prunes cache', async () => {
    const {
        createActiveWebTokenizerSlot,
        fetchCachedAsset,
        TOKEN_CACHE_VERSION,
    } = await import('../templates/st-v12-token-worker.js');

    const deferred = () => {
        let resolve;
        let reject;
        const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
        return { promise, resolve, reject };
    };
    const disposed = [];
    const mkTok = (name) => ({
        encode: () => [1],
        dispose: () => disposed.push(name),
    });

    // 1. Failed load preserves previous active tokenizer (no premature dispose)
    const slot = createActiveWebTokenizerSlot();
    const a = await slot.acquire({ backend: 'sp_model', modelKey: 'A' }, async () => mkTok('A'));
    assert.equal(a.modelKey, 'A');
    await assert.rejects(() => slot.acquire({ backend: 'hf_json', modelKey: 'B' }, async () => {
        throw new Error('HTTP 404');
    }));
    assert.equal(slot.getCurrentKey(), 'A');
    assert.deepEqual(disposed, []);

    // 2. Rapid A -> B -> C where B resolves after C: stale B is disposed and C remains active
    const loadB = deferred();
    const loadC = deferred();
    const pB = slot.acquire({ backend: 'hf_json', modelKey: 'B' }, () => loadB.promise);
    const pC = slot.acquire({ backend: 'hf_json', modelKey: 'C' }, () => loadC.promise);
    loadC.resolve(mkTok('C'));
    const cRes = await pC;
    assert.equal(cRes.modelKey, 'C');
    assert.equal(slot.getCurrentKey(), 'C');
    assert.deepEqual(disposed, ['A']);
    loadB.resolve(mkTok('B'));
    const bRes = await pB;
    assert.equal(bRes, null);
    assert.equal(slot.getCurrentKey(), 'C');
    assert.deepEqual(disposed, ['A', 'B']);

    // 3. Switching back to active C while D is in flight cancels D
    const loadD = deferred();
    const pD = slot.acquire({ backend: 'hf_json', modelKey: 'D' }, () => loadD.promise);
    const backC = await slot.acquire({ backend: 'hf_json', modelKey: 'C' }, async () => mkTok('C2'));
    assert.equal(backC.modelKey, 'C');
    loadD.resolve(mkTok('D'));
    assert.equal(await pD, null);
    assert.equal(slot.getCurrentKey(), 'C');
    assert.deepEqual(disposed, ['A', 'B', 'D']);

    // 4. clear() during in-flight load disposes late arrival and leaves slot empty
    const loadE = deferred();
    const pE = slot.acquire({ backend: 'hf_json', modelKey: 'E' }, () => loadE.promise);
    slot.clear();
    assert.equal(slot.getCurrentKey(), '');
    assert.deepEqual(disposed, ['A', 'B', 'D', 'C']);
    loadE.resolve(mkTok('E'));
    assert.equal(await pE, null);
    assert.equal(slot.getCurrentKey(), '');
    assert.deepEqual(disposed, ['A', 'B', 'D', 'C', 'E']);

    // 5. fetchCachedAsset prunes stale st-lagfix-tok-* caches, revalidates ETag, respects max-age, and avoids double-fetch on 404
    const makeMockCaches = (initialNames = []) => {
        const stores = new Map(initialNames.map((n) => [n, new Map()]));
        const deleted = [];
        return {
            stores,
            deleted,
            async keys() { return [...stores.keys()]; },
            async delete(name) { deleted.push(name); return stores.delete(name); },
            async open(name) {
                if (!stores.has(name)) stores.set(name, new Map());
                const m = stores.get(name);
                return {
                    async match(url) { return m.get(url) || undefined; },
                    async put(url, res) { m.set(url, res); },
                };
            },
        };
    };
    const mkRes = (body, status = 200, hdrs = {}) => {
        const map = new Map(Object.entries(hdrs).map(([k, v]) => [k.toLowerCase(), v]));
        return {
            ok: status >= 200 && status < 300,
            status,
            body,
            headers: { get: (k) => map.get(String(k).toLowerCase()) || null },
            clone() { return mkRes(body, status, hdrs); },
        };
    };

    const cacheName = `st-lagfix-tok-${TOKEN_CACHE_VERSION}-test`;
    const cachesApi = makeMockCaches(['st-lagfix-tok-v11', 'other-cache']);
    let fetchCalls = 0;

    // Initial miss -> 200 cached with ETag
    const r1 = await fetchCachedAsset('claude.json', {
        cacheName,
        cachesApi,
        fetchFn: async () => { fetchCalls++; return mkRes('v1', 200, { etag: '"e1"' }); },
    });
    assert.equal(r1.body, 'v1');
    assert.equal(fetchCalls, 1);
    assert.deepEqual(cachesApi.deleted, ['st-lagfix-tok-v11']);
    assert.equal(cachesApi.stores.has('other-cache'), true);

    // ETag 304 -> keeps cached body
    const r2 = await fetchCachedAsset('claude.json', {
        cacheName,
        cachesApi,
        fetchFn: async (_url, opts) => {
            fetchCalls++;
            assert.equal(opts.headers['If-None-Match'], '"e1"');
            return mkRes('', 304);
        },
    });
    assert.equal(r2.body, 'v1');
    assert.equal(fetchCalls, 2);

    // ETag 200 -> updates cache
    const r3 = await fetchCachedAsset('claude.json', {
        cacheName,
        cachesApi,
        fetchFn: async () => { fetchCalls++; return mkRes('v2', 200, { etag: '"e2"' }); },
    });
    assert.equal(r3.body, 'v2');
    assert.equal(fetchCalls, 3);

    // Offline error on ETag revalidation -> falls back to cached body
    const r4 = await fetchCachedAsset('claude.json', {
        cacheName,
        cachesApi,
        fetchFn: async () => { fetchCalls++; throw new Error('offline'); },
    });
    assert.equal(r4.body, 'v2');
    assert.equal(fetchCalls, 4);

    // Expired max-age without ETag triggers refresh
    const t0 = Date.UTC(2026, 0, 1, 0, 0, 0);
    await fetchCachedAsset('gemma.model', {
        cacheName,
        cachesApi,
        nowFn: () => t0,
        fetchFn: async () => mkRes('g1', 200, { 'cache-control': 'public, max-age=60', date: new Date(t0).toUTCString() }),
    });
    const gRefreshed = await fetchCachedAsset('gemma.model', {
        cacheName,
        cachesApi,
        nowFn: () => t0 + 120_000,
        fetchFn: async () => mkRes('g2', 200, { 'cache-control': 'public, max-age=60', date: new Date(t0 + 120_000).toUTCString() }),
    });
    assert.equal(gRefreshed.body, 'g2');

    // 404 miss must throw without double-fetching
    let missCalls = 0;
    await assert.rejects(() => fetchCachedAsset('missing.json', {
        cacheName,
        cachesApi,
        fetchFn: async () => { missCalls++; return mkRes('', 404); },
    }), /HTTP 404/);
    assert.equal(missCalls, 1);
});

test('V12-7b/c/d: regex extractor consolidated, V12_DESIGN updated, dead HTML scanner removed from JS & Rust', async () => {
    const { patchRegexEngine } = await import('../modules/patches/frontend-regex-patch.mjs');
    const { BackupSession } = await import('../modules/patch-primitives.mjs');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');
    const bridge = await import('../templates/st-v12-wasm-bridge.js');

    // V12-7b: patcher has no duplicate _ST_ESCAPE_LITERALS / _stReadQuantifier
    const rxPatchSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules/patches/frontend-regex-patch.mjs'), 'utf8');
    assert.equal(rxPatchSrc.includes('_ST_ESCAPE_LITERALS'), false);
    assert.equal(rxPatchSrc.includes('_stReadQuantifier'), false);
    assert.ok(rxPatchSrc.includes('extractRegexRequiredLiteral as _stExtractReqLitV12'));

    // Upgrade v12.2-patched engine.js in-place to delegate _stExtractRequiredLiteral
    const v122Engine = [
        "import { lodash } from '../../../lib.js';",
        "import { compileRegexReplacePlan as _stCompileReplPlanV12, prefilterRegexBatch as _stPrefilterRegexBatchV122 } from '../../st-v12-regex-virtualizer.js';",
        'export function getRegexedString(rawString) { return rawString; }',
        '// [ST-LagFix v11.4.0] _stFastRegexV6 _stFastRegexV114 _stRegexQuietSkipV119 _stRegexBatchPrefilterV122',
        'function _stExtractRequiredLiteral(branch, flags) {',
        '    // _stRegexEscFixV1221',
        '    return branch;',
        '}',
        'function _stCountCaptureGroups(branch) { return 0; }',
    ].join('\n');
    await withTempDir('st-v12-7b-', async (tmp) => {
        const engPath = path.join(tmp, 'public/scripts/extensions/regex/engine.js');
        fs.mkdirSync(path.dirname(engPath), { recursive: true });
        fs.writeFileSync(engPath, v122Engine, 'utf8');
        const backup = new BackupSession(tmp, 'test', ['patch_frontend_render_perf']);
        const failedParts = [];
        await patchRegexEngine({ stPath: tmp, backup, incompatibleFiles: [] }, [], failedParts);
        assert.deepEqual(failedParts, []);
        const patched = fs.readFileSync(engPath, 'utf8');
        assert.ok(patched.includes('extractRegexRequiredLiteral as _stExtractReqLitV12'));
        assert.ok(patched.includes('_stExtractReqLitV12(branch, flags)'));
        assert.equal(isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions/regex/engine.js', patched), true);
    });

    // docs/V12_DESIGN.md reflects v12.2.0+ st-lagfix-core.wasm
    const v12Design = fs.readFileSync(path.join(ROOT_DIR, 'docs/V12_DESIGN.md'), 'utf8');
    assert.ok(v12Design.includes('templates/st-lagfix-core.wasm'));
    assert.ok(v12Design.includes('v12.2.0+'));

    // V12-7c: dead JS wrappers and HEAVY_TAG_NAMES removed
    assert.equal(bridge.wasmSplitSafeStreamBlocks, undefined);
    assert.equal(bridge.wasmDetectUnclosedHeavyHtmlStart, undefined);
    const bridgeSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v12-wasm-bridge.js'), 'utf8');
    assert.equal(bridgeSrc.includes('HEAVY_TAG_NAMES'), false);

    // V12-7d: html_scanner.rs deleted and lib.rs cleaned up
    assert.equal(fs.existsSync(path.join(ROOT_DIR, 'rust/st-lagfix-core/src/html_scanner.rs')), false);
    const libRs = fs.readFileSync(path.join(ROOT_DIR, 'rust/st-lagfix-core/src/lib.rs'), 'utf8');
    assert.equal(libRs.includes('html_scanner'), false);
    assert.equal(libRs.includes('STREAM_BLOCKS_BUF'), false);
    assert.equal(libRs.includes('scan_stream_blocks'), false);
    assert.equal(libRs.includes('scan_unclosed_heavy_html'), false);
});

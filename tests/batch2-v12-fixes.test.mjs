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
        vm.runInNewContext(patched.replace('export function addCopyToCodeBlocks', 'function addCopyToCodeBlocks'), sandbox);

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

    // Enforce MAX_WASM_AC_SLOT_CHARS in JS wrapper (262,144 chars total)
    try {
        assert.equal((await bridge.initWasmCore()).ready, true);
        assert.equal(bridge.wasmAcReset(0, 10, 'test'), true);
        const bigPat = 'z'.repeat(100_000);
        assert.equal(bridge.wasmAcAddPattern(0, bigPat, 0, false), true);
        assert.equal(bridge.wasmAcAddPattern(0, bigPat, 0, false), true);
        assert.equal(bridge.wasmAcAddPattern(0, bigPat, 0, false), false, '3rd 100K pattern must exceed 262,144-char slot cap');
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

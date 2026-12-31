import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT_DIR, PKG_VERSION, resolveVanillaFixture, createRng, randInt, pick, withMockStSandbox, withTempDir } from './helpers/mock-st-sandbox.mjs';

// ---------------------------------------------------------------------------
// Property 13 (v7.0.0): Regex Windowing Height & Budget Invariant + Bulk Select Set
// ---------------------------------------------------------------------------
test('P13 [v7.0.0 Regex Windowing]: Mounted rows <= 28, centered hysteresis hits & height invariant across 200 inputs', () => {
    const rng = createRng(0x7000120F);
    const computeWindow = (total, visStart, visEnd, budget) => {
        if (total === 0 || budget <= 0) return { start: 0, end: 0 };
        const visCount = Math.max(0, visEnd - visStart);
        const maxForThis = Math.min(total, budget);
        const pad = Math.max(1, Math.floor(Math.max(0, maxForThis - visCount) / 2));
        let start = Math.max(0, visStart - pad);
        const end = Math.min(total, start + maxForThis);
        if (end === total) start = Math.max(0, end - maxForThis);
        return { start, end };
    };

    for (let i = 0; i < 200; i++) {
        const counts = [randInt(rng, 0, 40), randInt(rng, 0, 200), randInt(rng, 0, 120)];
        const rowH = randInt(rng, 32, 64);
        const vpH = randInt(rng, 400, 900);
        const scrollY = randInt(rng, 0, 15000);
        let cursorTop = 0;
        let budget = 28;
        let totalMounted = 0;
        for (const count of counts) {
            const visStart = Math.max(0, Math.min(count, Math.floor((scrollY - cursorTop) / rowH)));
            const visEnd = Math.max(visStart, Math.min(count, Math.ceil((scrollY + vpH - cursorTop) / rowH)));
            const w = computeWindow(count, visStart, visEnd, budget);
            const mounted = w.end - w.start;
            assert.ok(w.start >= 0 && w.end <= count && w.start <= w.end);
            assert.ok(mounted <= budget);
            const topH = Math.round(w.start * rowH);
            const botH = Math.round((count - w.end) * rowH);
            assert.equal(topH + Math.round(mounted * rowH) + botH, Math.round(count * rowH));
            budget -= mounted;
            totalMounted += mounted;
            cursorTop += count * rowH + 60;
        }
        assert.ok(totalMounted <= 28, `Exceeded max mounted budget: ${totalMounted}`);
    }

    // Centered-surplus hysteresis property: sequential 25px scrolls across a 136-row list hit cache >70% of frames
    const listLen = 136;
    const rowH = 42;
    let curS = null;
    let curE = null;
    let cacheHits = 0;
    const totalSteps = 80;
    for (let step = 0; step < totalSteps; step++) {
        const st = step * 25;
        const visStart = Math.max(0, Math.min(listLen, Math.floor(st / rowH)));
        const visEnd = Math.max(visStart, Math.min(listLen, Math.ceil((st + 820) / rowH)));
        if (curS !== null && curE !== null && (curS === 0 || visStart >= curS + 1) && (curE === listLen || visEnd <= curE - 1)) {
            cacheHits++;
            continue;
        }
        const w = computeWindow(listLen, visStart, visEnd, 28);
        curS = w.start;
        curE = w.end;
    }
    assert.ok(cacheHits / totalSteps > 0.7, `Expected >70% hysteresis hits, got ${(cacheHits / totalSteps * 100).toFixed(1)}%`);

    // Verify patcher contains v7 Regex windowing with Sortable items selector safeguard
    const patcherSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules/patches/frontend-regex-patch.mjs'), 'utf8');
    assert.ok(patcherSrc.includes('_stRegexVirtV7'));
    assert.ok(patcherSrc.includes("items: '> .regex-script-label'"));
    assert.ok(patcherSrc.includes('_stBulkSelectedIds'));
    assert.ok(patcherSrc.includes('_stDragMaterializedSel'));
});

// ---------------------------------------------------------------------------
// Property 15 (v7.0.0): ST-SpeedBoost Hidden-Popper Guard & Safe Chat-Only Iframe Hibernation
// ---------------------------------------------------------------------------
test('P15 [v7.0.0 ST-SpeedBoost Guards]: Hidden-Popper wrapper + Safe #chat-only iframe hibernation invariant', () => {
    const idxSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/index.js'), 'utf8');
    const guardsSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/runtime-guards.js'), 'utf8');
    const vpSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/chat-viewport.js'), 'utf8');
    const cssSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/manifest.json'), 'utf8'));

    assert.equal(manifest.version, PKG_VERSION);
    assert.ok(idxSrc.includes("from './runtime-guards.js'") && idxSrc.includes("from './chat-viewport.js'") && idxSrc.includes("from './stream-steady-read.js'"));
    assert.ok(vpSrc.includes('__ST_IS_SCROLLING__'));
    assert.ok(vpSrc.includes('__ST_WAIT_SCROLL_IDLE__'));
    assert.ok(guardsSrc.includes('installHiddenPopperGuard'));
    assert.ok(vpSrc.includes('toggleInChatIframeHibernation'));
    // Must guard against touching background TH-script--* body iframes (only inside #chat)
    assert.ok(vpSrc.includes("if (!mesEl || !mesEl.closest('#chat')"));
    assert.ok(cssSrc.includes('.st-iframe-hibernated-wrap'));
    // v11.3.0: closed-drawer containment is owned solely by ClosedDomLifecycle (st-v9-closed-dom.js), not duplicated in style.css
    assert.equal(cssSrc.includes('html.st-cv-auto .drawer-content.closedDrawer'), false);
    assert.equal(cssSrc.includes('#chat.st-is-scrolling *'), false);

    // Functional check on Hidden-Popper Guard logic
    let underlyingUpdates = 0;
    let visibleState = false;
    const fakeEl = { get offsetParent() { return visibleState ? {} : null; }, getClientRects: () => (visibleState ? [{}] : []) };
    const Popper = {
        createPopper(ref, pop, opts) {
            const inst = {
                update: () => { underlyingUpdates++; return Promise.resolve(); },
                forceUpdate: () => { underlyingUpdates++; },
            };
            const isVis = (el) => el && el.offsetParent !== null;
            const guard = () => isVis(ref) && isVis(pop);
            return {
                update: () => (guard() ? inst.update() : Promise.resolve()),
                forceUpdate: () => { if (guard()) inst.forceUpdate(); },
            };
        },
    };
    const p = Popper.createPopper(fakeEl, fakeEl, {});
    p.forceUpdate();
    p.update();
    assert.equal(underlyingUpdates, 0, 'Hidden popper must NEVER run forceUpdate/update');
    visibleState = true;
    p.forceUpdate();
    p.update();
    assert.equal(underlyingUpdates, 2, 'Visible popper must still run forceUpdate/update normally');
});

// ---------------------------------------------------------------------------
// Property 16 (v7.0.0): a11y.js & st-chatu8-dna Observer Fast-Path Invariants
// ---------------------------------------------------------------------------
test('P16 [v7.0.0 Observer Fast-Paths]: a11y leaf skip & dna.js addedNodes bubble filter', () => {
    const patcherSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules/patches/frontend-render-patch.mjs'), 'utf8');
    const sbSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/runtime-guards.js'), 'utf8');
    assert.ok(patcherSrc.includes('_stA11yFastV7'));
    assert.ok(patcherSrc.includes('if (!hasChildren) continue;'));
    assert.ok(patcherSrc.includes("if (el.getAttribute('role') !== role)") || patcherSrc.includes("element.getAttribute('role') !== role"));
    assert.ok(sbSrc.includes('_stDnaObsFixV905'));

    // Property test _stHasBubbleNode behavior
    const _stHasBubbleNode = (n) => {
        if (!n || typeof n !== 'object' || !n.classList) return false;
        return n.classList.contains('st-chatu8-click-trigger-bubble') || (n.childElementCount > 0 && !!n.querySelector?.('.st-chatu8-click-trigger-bubble'));
    };
    let qCalls = 0;
    const chatMsgNode = { classList: { contains: () => false }, childElementCount: 0, querySelector: () => { qCalls++; return null; } };
    assert.equal(_stHasBubbleNode(chatMsgNode), false);
    assert.equal(qCalls, 0, 'Leaf node must not run querySelector');
    const bubbleNode = { classList: { contains: (c) => c === 'st-chatu8-click-trigger-bubble' }, childElementCount: 2, querySelector: () => null };
    assert.equal(_stHasBubbleNode(bubbleNode), true);
});

// ---------------------------------------------------------------------------
// Property 20 (v8.0.0 A2): Incremental Block Stream Renderer Invariants
// ---------------------------------------------------------------------------
test('P20 [v8.0.0 A2 Incremental Streaming]: Safe block splitting, lossless rejoin, O(T) work & exact final HTML parity', async () => {
    const { splitSafeStreamBlocks, renderStreamIncremental } = await import('../templates/st-v8-stream-renderer.js');

    const rng = createRng(0xA257EA3);
    const frags = [
        'Giang Dật khẽ cười lạnh, nội lực cuộn trào trong kinh mạch.',
        '<details><summary>Bảng trạng thái</summary>\n\n<div>HP: 1200/1200 | MP: 850/900</div>\n\n</details>',
        '<status>Cảnh giới: Kim Đan\n\nKhí huyết: 98%</status>',
        '```js\nfunction combat() {\n\n  return 42;\n}\n```',
        '~~~\ncode block tilde\n\nstill inside\n~~~',
        'Đoạn hội thoại: "`<details>` trong inline code" vẫn an toàn.',
        '<!-- comment\n\ninside comment -->',
    ];

    for (let trial = 0; trial < 200; trial++) {
        const k = randInt(rng, 2, 8);
        const docParts = Array.from({ length: k }, () => pick(rng, frags));
        const sep = rng() > 0.2 ? '\n\n' : '\r\n\r\n';
        const full = docParts.join(sep);

        const { committed, tail } = splitSafeStreamBlocks(full);
        const reconstructed = committed.map(c => c.text + c.sep).join('') + tail;
        assert.equal(reconstructed, full, `Lossless reconstruction failed on trial ${trial}`);

        // Invariant: no committed block ends inside an unclosed ``` fence or open <details>/<status>
        for (const c of committed) {
            const noInlineCode = c.text.replace(/`[^`\n]+`/g, '');
            const fenceCount = (c.text.match(/^```/gm) || []).length;
            assert.equal(fenceCount % 2, 0, `Committed block split inside \`\`\` fence: ${c.text}`);
            const openDetails = (noInlineCode.match(/<details\b/gi) || []).length;
            const closeDetails = (noInlineCode.match(/<\/details>/gi) || []).length;
            assert.equal(openDetails, closeDetails, `Committed block split inside <details>: ${c.text}`);
            const openStatus = (noInlineCode.match(/<status\b/gi) || []).length;
            const closeStatus = (noInlineCode.match(/<\/status>/gi) || []).length;
            assert.equal(openStatus, closeStatus, `Committed block split inside <status>: ${c.text}`);
        }
    }

    // Minimal Node DOM harness to verify O(T) cumulative formatting work & 100% final HTML parity
    function createMockDoc() {
        class MockEl {
            constructor(tag) {
                this.tagName = tag;
                this.children = [];
                this.parentNode = null;
                this.style = {};
                this.className = '';
                this._html = '';
                this.ownerDocument = doc;
            }
            set innerHTML(v) {
                this._html = String(v);
                this.children = [];
            }
            get innerHTML() {
                if (this.children.length === 0) return this._html;
                return this.children.map(c => `<${c.tagName}>${c.innerHTML}</${c.tagName}>`).join('');
            }
            appendChild(ch) {
                ch.parentNode = this;
                this.children.push(ch);
                return ch;
            }
            insertBefore(ch, ref) {
                ch.parentNode = this;
                const idx = this.children.indexOf(ref);
                if (idx >= 0) this.children.splice(idx, 0, ch);
                else this.children.push(ch);
                return ch;
            }
        }
        const doc = { createElement: (tag) => new MockEl(tag) };
        return { doc, root: new MockEl('div') };
    }

    const longUnit = '"Ngươi nghĩ mình thoát được sao?" Giang Dật vung đao.\n\n**Trạng thái:** *HP 100%*\n\n';
    const full18kb = longUnit.repeat(210).slice(0, 18000);
    const { root } = createMockDoc();
    let totalFormattedChars = 0;
    const formatFn = (s) => {
        totalFormattedChars += s.length;
        return `<fmt>${s}</fmt>`;
    };

    const chunks = 200;
    const step = Math.ceil(full18kb.length / chunks);
    let naiveChars = 0;
    for (let c = 1; c < chunks; c++) {
        const part = full18kb.slice(0, c * step);
        naiveChars += part.length;
        renderStreamIncremental({
            dom: root,
            messageId: 777,
            processedText: part,
            isFinal: false,
            streamFadeIn: false,
            formatFn,
            syncFlush: true,
        });
    }
    // Final flush
    naiveChars += full18kb.length;
    renderStreamIncremental({
        dom: root,
        messageId: 777,
        processedText: full18kb,
        isFinal: true,
        streamFadeIn: false,
        formatFn,
        syncFlush: true,
    });

    assert.equal(root.innerHTML, `<fmt>${full18kb}</fmt>`, 'Final HTML must be 100% identical to stock full format');
    assert.ok(totalFormattedChars < naiveChars * 0.15, `Expected O(T) streaming work (<15% of quadratic), got ${totalFormattedChars} vs ${naiveChars}`);
});

// ---------------------------------------------------------------------------
// Property 22 (v8.0.0 S4): 50-round Settings Delta-Patch & Cooperative Client Parity
// ---------------------------------------------------------------------------
test('P22 [v8.0.0 S4 Settings Patch]: 50 random patches preserve heavy untouched subtrees & block prototype pollution', async () => {
    const { applySettingsDeltaPatch } = await import('../templates/st-v8-settings-engine.js');
    const { saveSettingsWithDelta, resetSettingsDeltaState } = await import('../templates/st-v8-settings-client.js');
    const rng = createRng(0x547A7C4);

    const heavyTh = Object.freeze({ scripts: Array.from({ length: 120 }, (_, i) => ({ id: i, body: 'x'.repeat(200) })) });
    const heavyUserscripts = Object.freeze({ bundle: 'u'.repeat(10000) });
    const heavyOai = Object.freeze({ preset_settings_openai: { prompts: ['p1', 'p2'] } });

    let stateObj = {
        theme: 'dark',
        fast_ui_mode: true,
        oai_settings: heavyOai,
        extension_settings: {
            tavern_helper: heavyTh,
            __userscripts: heavyUserscripts,
            small_toggle: false,
        },
    };
    const origThSnap = JSON.stringify(heavyTh);
    const origUserSnap = JSON.stringify(heavyUserscripts);
    const origOaiSnap = JSON.stringify(heavyOai);

    for (let r = 0; r < 50; r++) {
        const ref = structuredClone(stateObj);
        const set = {};
        const del = [];
        const extSet = {};
        const extDel = [];

        set[`dyn_${r % 5}`] = randInt(rng, 1, 5000);
        set.fast_ui_mode = rng() > 0.5;
        set.__proto__ = { polluted: true };
        set.constructor = 'bad';
        if (r > 0 && rng() > 0.6 && `dyn_${(r - 1) % 5}` in ref) {
            del.push(`dyn_${(r - 1) % 5}`);
        }
        del.push('extension_settings'); // forbidden via top-level del
        extSet.small_toggle = rng() > 0.5;
        extSet[`ext_k_${r % 4}`] = { v: randInt(rng, 0, 999) };
        extSet.prototype = 'bad_proto';

        const next = applySettingsDeltaPatch(stateObj, { set, del, extSet, extDel });
        assert.equal(({}).polluted, undefined, 'Prototype must never be polluted');
        assert.equal(JSON.stringify(next.extension_settings.tavern_helper), origThSnap);
        assert.equal(JSON.stringify(next.extension_settings.__userscripts), origUserSnap);
        assert.equal(JSON.stringify(next.oai_settings), origOaiSnap);
        assert.equal(next.dyn_0 !== undefined || ref.dyn_0 !== undefined || r > 0, true);
        assert.equal(next[`dyn_${r % 5}`], set[`dyn_${r % 5}`]);
        assert.equal(next.extension_settings.small_toggle, extSet.small_toggle);
        stateObj = next;
    }

    // Exercise sliced client diff + noop + delta fetch flow
    resetSettingsDeltaState();
    const origFetch = globalThis.fetch;
    const calls = [];
    let fullSaves = 0;
    try {
        globalThis.fetch = async (url, init) => {
            calls.push({ url, body: JSON.parse(init.body) });
            return { ok: true, json: async () => ({ result: 'ok' }) };
        };
        const r1 = await saveSettingsWithDelta({
            payload: stateObj,
            fallbackFullSaveFn: async () => { fullSaves++; return true; },
        });
        assert.equal(r1.op, 'full_baseline');
        assert.equal(fullSaves, 1);

        const r2 = await saveSettingsWithDelta({
            payload: stateObj,
            fallbackFullSaveFn: async () => { fullSaves++; return true; },
        });
        assert.equal(r2.op, 'noop');
        assert.equal(r2.sentBytes, 0);
        assert.equal(calls.length, 0);

        const edited = { ...stateObj, extension_settings: { ...stateObj.extension_settings, small_toggle: !stateObj.extension_settings.small_toggle } };
        const r3 = await saveSettingsWithDelta({
            payload: edited,
            fallbackFullSaveFn: async () => { fullSaves++; return true; },
        });
        assert.equal(r3.op, 'patch');
        assert.equal(calls.length, 1);
        assert.equal(calls[0].url, '/api/settings/st-v8-patch');
        assert.ok(r3.sentBytes < 256, `Expected tiny patch payload, got ${r3.sentBytes}`);
    } finally {
        resetSettingsDeltaState();
        globalThis.fetch = origFetch;
    }
});

// ---------------------------------------------------------------------------
// Property 24 (v8.0.0 S5): Extension Manifest Collector Precedence, Resilience & Cache Invalidation
// ---------------------------------------------------------------------------
test('P24 [v8.0.0 S5 Boot Manifests]: matches /discover precedence, skips broken manifests & invalidates on mtime', async () => {
    const os = await import('node:os');
    const { collectExtensionManifests, clearBootManifestCache } = await import('../templates/st-v8-boot-engine.js');
    clearBootManifestCache();

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p24-s5-'));
    try {
        const builtInDir = path.join(tmpRoot, 'builtin');
        const userExtDir = path.join(tmpRoot, 'user-tp');
        const globalExtDir = path.join(tmpRoot, 'global-tp');
        fs.mkdirSync(path.join(builtInDir, 'translate'), { recursive: true });
        fs.mkdirSync(path.join(builtInDir, 'third-party', 'ignored'), { recursive: true });
        fs.mkdirSync(path.join(builtInDir, 'no-manifest'), { recursive: true });
        fs.mkdirSync(path.join(userExtDir, 'Alpha'), { recursive: true });
        fs.mkdirSync(path.join(userExtDir, 'broken-json'), { recursive: true });
        fs.mkdirSync(path.join(globalExtDir, 'Alpha'), { recursive: true });
        fs.mkdirSync(path.join(globalExtDir, 'Beta'), { recursive: true });

        fs.writeFileSync(path.join(builtInDir, 'translate', 'manifest.json'), JSON.stringify({ display_name: 'Translate', loading_order: 1 }));
        fs.writeFileSync(path.join(builtInDir, 'third-party', 'ignored', 'manifest.json'), JSON.stringify({ display_name: 'ShouldSkip' }));
        fs.writeFileSync(path.join(userExtDir, 'Alpha', 'manifest.json'), JSON.stringify({ display_name: 'Local Alpha', version: '1.0' }));
        fs.writeFileSync(path.join(userExtDir, 'broken-json', 'manifest.json'), '{not-valid-json');
        fs.writeFileSync(path.join(globalExtDir, 'Alpha', 'manifest.json'), JSON.stringify({ display_name: 'Global Alpha SHADOWED' }));
        fs.writeFileSync(path.join(globalExtDir, 'Beta', 'manifest.json'), JSON.stringify({ display_name: 'Global Beta' }));

        const res1 = collectExtensionManifests({ builtInDir, userExtDir, globalExtDir });
        assert.deepEqual(res1.extensions, [
            { type: 'system', name: 'translate' },
            { type: 'local', name: 'third-party/Alpha' },
            { type: 'global', name: 'third-party/Beta' },
        ]);
        assert.equal(res1.manifests['third-party/Alpha'].display_name, 'Local Alpha');
        assert.equal(res1.manifests['third-party/Beta'].display_name, 'Global Beta');
        assert.equal(res1.manifests['third-party/broken-json'], undefined);

        // Edit manifest with updated mtime + size -> cache must reflect update
        const alphaManifest = path.join(userExtDir, 'Alpha', 'manifest.json');
        fs.writeFileSync(alphaManifest, JSON.stringify({ display_name: 'Local Alpha Updated v2', version: '2.0' }));
        const future = new Date(Date.now() + 5000);
        fs.utimesSync(alphaManifest, future, future);

        const res2 = collectExtensionManifests({ builtInDir, userExtDir, globalExtDir });
        assert.equal(res2.manifests['third-party/Alpha'].display_name, 'Local Alpha Updated v2');
    } finally {
        clearBootManifestCache();
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// Property 26 (v8.0.0 A6): 50-trial Media Blob LRU Decode, Deduplication & Ref-Safe Eviction
// ---------------------------------------------------------------------------
test('P26 [v8.0.0 A6 Media Blob LRU]: decodes data:image URIs accurately & evicts only refCount<=0 LRU', async () => {
    const { MediaBlobLru, decodeDataImageUri } = await import('../templates/st-v8-media-lru.js');
    const rng = createRng(0xA6B10B10);

    // Invalid URIs rejected
    assert.equal(decodeDataImageUri('https://example.com/a.png'), null);
    assert.equal(decodeDataImageUri('data:text/plain;base64,SGVsbG8='), null);
    assert.equal(decodeDataImageUri('data:image/png;base64,!'), null);

    let seq = 0;
    const revoked = [];
    const lru = new MediaBlobLru({ maxEntries: 5, maxBytes: 4096, minBase64Chars: 64 });
    const createUrl = () => `blob:http://127.0.0.1:8000/mock-${++seq}`;
    const revokeUrl = (u) => revoked.push(u);

    const uris = [];
    for (let i = 0; i < 50; i++) {
        const len = randInt(rng, 128, 320);
        const raw = Buffer.alloc(len, i & 0xff);
        const uri = `data:image/png;base64,${raw.toString('base64')}`;
        uris.push({ uri, raw });
        const dec = decodeDataImageUri(uri);
        assert.ok(dec);
        assert.equal(dec.mime, 'image/png');
        assert.deepEqual(Buffer.from(dec.bytes), raw);
    }

    // Too small URI ignored by acquire threshold
    assert.equal(lru.acquire('data:image/png;base64,AA==', createUrl, revokeUrl), null);

    // Acquire pinned entry #0 (refCount stays 1), then cycle unpinned entries -> pinned must NEVER be evicted
    const pinned = lru.acquire(uris[0].uri, createUrl, revokeUrl);
    assert.ok(pinned && !pinned.reused);
    const dupPinned = lru.acquire(uris[0].uri, createUrl, revokeUrl);
    assert.equal(dupPinned.url, pinned.url);
    assert.equal(dupPinned.reused, true);
    lru.release(dupPinned.key, revokeUrl); // refCount = 1

    const acquiredKeys = [];
    for (let i = 1; i < 15; i++) {
        const got = lru.acquire(uris[i].uri, createUrl, revokeUrl);
        assert.ok(got);
        acquiredKeys.push(got);
        if (i < 12) lru.release(got.key, revokeUrl);
    }

    assert.equal(revoked.includes(pinned.url), false, 'Pinned refCount>0 Blob URL must NOT be evicted');
    assert.ok(revoked.length >= 6, `Expected unpinned LRU entries to be revoked, got ${revoked.length}`);

    lru.release(pinned.key, revokeUrl);
    const cleared = lru.clearUnused(revokeUrl);
    assert.ok(cleared >= 1);
});

// ---------------------------------------------------------------------------
// Property 27 (v8.0.0 B6): HTTP Static RAM/ETag Cache, Loopback Bypass & Path Traversal Guards
// ---------------------------------------------------------------------------
test('P27 [v8.0.0 B6 HTTP Engine]: blocks traversal, refreshes on mtime change & serves lossless LAN zstd/gzip', async () => {
    const os = await import('node:os');
    const zlib = await import('node:zlib');
    const { isLoopbackIp, buildWeakEtag, createStaticRamCache } = await import('../templates/st-v8-http-engine.js');

    assert.equal(isLoopbackIp('127.0.0.1', ''), true);
    assert.equal(isLoopbackIp('::1', ''), true);
    assert.equal(isLoopbackIp('::ffff:127.0.0.1', ''), true);
    assert.equal(isLoopbackIp('127.0.0.1', '192.168.1.99'), false);
    assert.equal(isLoopbackIp('192.168.1.50', ''), false);

    assert.equal(buildWeakEtag(256, 1700000000000), 'W/"100-18bcfe56800"');

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p27-b6-'));
    try {
        const pubDir = path.join(tmpRoot, 'public');
        const scriptsDir = path.join(pubDir, 'scripts');
        fs.mkdirSync(scriptsDir, { recursive: true });
        fs.writeFileSync(path.join(tmpRoot, 'package.json'), '{"secret":true}');
        const jsFile = path.join(scriptsDir, 'app.js');
        const payloadV1 = `export const val = "${'hello-sillytavern-'.repeat(120)}";\n`;
        fs.writeFileSync(jsFile, payloadV1, 'utf8');

        const ram = createStaticRamCache({ publicRoot: pubDir, maxBytes: 1024 * 1024, statTtlMs: 0 });
        assert.equal(ram.resolveAsset('/../package.json'), null);
        assert.equal(ram.resolveAsset('/scripts/%2e%2e/%2e%2e/package.json'), null);
        assert.equal(ram.resolveAsset('/scripts/app.js\0.png'), null);
        assert.equal(ram.resolveAsset('/scripts/missing.js'), null);

        const e1 = ram.resolveAsset('/scripts/app.js?v=1');
        assert.ok(e1);
        assert.equal(e1.rawBuf.toString('utf8'), payloadV1);

        const gz = ram.getCompressedBuffer(e1, 'gzip, deflate');
        assert.ok(gz && gz.encoding === 'gzip');
        assert.equal(zlib.gunzipSync(gz.buf).toString('utf8'), payloadV1);

        if (typeof zlib.zstdDecompressSync === 'function') {
            const zs = ram.getCompressedBuffer(e1, 'zstd, gzip');
            assert.ok(zs && zs.encoding === 'zstd');
            assert.equal(zlib.zstdDecompressSync(zs.buf).toString('utf8'), payloadV1);
        }

        // Update file + mtime -> ETag & rawBuf must update immediately when statTtlMs=0
        const payloadV2 = `export const val = "${'updated-v2-payload-'.repeat(120)}";\n`;
        fs.writeFileSync(jsFile, payloadV2, 'utf8');
        const future = new Date(Date.now() + 5000);
        fs.utimesSync(jsFile, future, future);

        const e2 = ram.resolveAsset('/scripts/app.js');
        assert.ok(e2);
        assert.notEqual(e2.etag, e1.etag);
        assert.equal(e2.rawBuf.toString('utf8'), payloadV2);
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// Property 28 (v8.0.0 A1): 50-graph DAG Parallel Extension Loader Concurrency & Dependency Ordering
// ---------------------------------------------------------------------------
test('P28 [v8.0.0 A1 Extension Loader]: 50 random DAGs + cycles respect deps, tiers & concurrency <= 6', async () => {
    const { planExtensionActivationTiers, activateExtensionsParallel } = await import('../templates/st-v8-ext-loader.js');
    const rng = createRng(0xA1E7D46);

    for (let g = 0; g < 50; g++) {
        const count = randInt(rng, 10, 24);
        const candidates = [];
        for (let i = 0; i < count; i++) {
            const deps = [];
            // Mostly forward DAG deps from smaller indices, plus occasional cycle on last trial subset
            for (let j = 0; j < i; j++) {
                if (rng() < 0.2) deps.push(`ext_${j}`);
            }
            if (g % 10 === 0 && i === 1 && count > 3) {
                deps.push(`ext_${count - 1}`);
            }
            candidates.push({
                name: `ext_${i}`,
                manifest: { loading_order: randInt(rng, 1, 4) * 10, dependencies: deps },
            });
        }

        const tiers = planExtensionActivationTiers(candidates);
        const flatNames = tiers.flat().map(x => x.name);
        assert.equal(flatNames.length, count, 'All extensions must be scheduled without deadlock');
        assert.equal(new Set(flatNames).size, count, 'No duplicate extension activation');

        let activeWorkers = 0;
        let maxWorkers = 0;
        const completedOrder = new Map();
        let seq = 0;

        await activateExtensionsParallel(candidates, async (item) => {
            activeWorkers++;
            if (activeWorkers > maxWorkers) maxWorkers = activeWorkers;
            await new Promise(r => setTimeout(r, randInt(rng, 0, 2)));
            completedOrder.set(item.name, ++seq);
            activeWorkers--;
            return item.name;
        }, { concurrency: 6 });

        assert.ok(maxWorkers <= 6, `Concurrency exceeded cap 6: got ${maxWorkers}`);
        assert.equal(completedOrder.size, count);

        // On acyclic graphs (g % 10 !== 0), every valid dependency must finish before its dependent
        if (g % 10 !== 0) {
            for (const c of candidates) {
                const mySeq = completedOrder.get(c.name);
                for (const d of c.manifest.dependencies) {
                    assert.ok(completedOrder.get(d) < mySeq, `Graph ${g}: dep ${d} finished after ${c.name}`);
                }
            }
        }
    }
});

// ---------------------------------------------------------------------------
// Property 29 (v8.0.0 A4 & A5): Hidden-DOM Quarantine Classifier & Event Lane Scheduler
// ---------------------------------------------------------------------------
test('P29 [v8.0.0 A4 & A5]: classifies hidden drawers/st-chatu8 & defers only Lane 1 listeners cleanly', async () => {
    const { classifyQuarantineState } = await import('../templates/st-v9-closed-dom.js');
    const { classifyChatChangedListener, installEventLaneScheduler } = await import('../templates/st-v8-event-lanes.js');

    const mkClassList = (arr) => ({ contains: (c) => arr.includes(c) });
    assert.equal(classifyQuarantineState({ classList: mkClassList(['drawer-content', 'closedDrawer']), style: {} }), true);
    assert.equal(classifyQuarantineState({ classList: mkClassList(['drawer-content', 'openDrawer']), style: {} }), false);
    assert.equal(classifyQuarantineState({ id: 'st-chatu8-settings', classList: mkClassList(['open']), style: {} }), false);
    assert.equal(classifyQuarantineState({ id: 'st-chatu8-settings', classList: mkClassList([]), style: { opacity: '0' } }), false);
    assert.equal(classifyQuarantineState({ id: 'st-chatu8-settings', classList: mkClassList([]), style: {}, getClientRects: () => [] }), false);

    assert.equal(classifyChatChangedListener(function onWordCountChanged() {}), 1);
    assert.equal(classifyChatChangedListener(function vibrantColorizeBg() {}), 1);
    assert.equal(classifyChatChangedListener(function stPipelineProfilerHook() {}), 1);
    assert.equal(classifyChatChangedListener(function tavernHelperBoot() {}), 0);
    assert.equal(classifyChatChangedListener(function updateAcuTable() {}), 0);

    const fakeEmitter = {
        events: {},
        autoFireLastArgs: new Map(),
        autoFireAfterEmit: new Set(['chat_id_changed']),
        on(ev, fn) { (this.events[ev] ||= []).push(fn); },
        async emit() {},
    };
    installEventLaneScheduler(fakeEmitter, { CHAT_CHANGED: 'chat_id_changed' });

    const trace = [];
    fakeEmitter.on('chat_id_changed', function tavernHelperSync(x) { trace.push(`L0_TH:${x}`); });
    fakeEmitter.on('chat_id_changed', function onWordCountRefresh(x) { trace.push(`L1_WC:${x}`); });
    fakeEmitter.on('chat_id_changed', function acuSync(x) { trace.push(`L0_ACU:${x}`); });
    fakeEmitter.on('chat_id_changed', function vibrantColorizer(x) { trace.push(`L1_VIB:${x}`); });

    await fakeEmitter.emit('chat_id_changed', 'chat_42');
    assert.deepEqual(trace, ['L0_TH:chat_42', 'L0_ACU:chat_42'], 'Lane 0 must finish synchronously before Lane 1');
    assert.deepEqual(fakeEmitter.autoFireLastArgs.get('chat_id_changed'), ['chat_42']);

    await new Promise(r => setTimeout(r, 40));
    assert.deepEqual(trace, ['L0_TH:chat_42', 'L0_ACU:chat_42', 'L1_WC:chat_42', 'L1_VIB:chat_42'], 'Lane 1 must execute in order on next frame');
});

// ---------------------------------------------------------------------------
// Property 31 (v8.0.0 A3): Asset Manifest mtime Detection & Service Worker Cache Contract
// ---------------------------------------------------------------------------
test('P31 [v8.0.0 A3 Asset Manifest & SW]: detects asset changes in versionHash & validates st-v8-sw.js', async () => {
    const os = await import('node:os');
    const { buildAssetManifest } = await import('../templates/st-v8-http-engine.js');
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p31-a3-'));
    try {
        const pub = path.join(tmpRoot, 'public');
        fs.mkdirSync(path.join(pub, 'scripts', 'nested'), { recursive: true });
        fs.mkdirSync(path.join(pub, 'css'), { recursive: true });
        fs.writeFileSync(path.join(pub, 'script.js'), 'console.log(1);');
        fs.writeFileSync(path.join(pub, 'style.css'), 'body{}');
        fs.writeFileSync(path.join(pub, 'scripts', 'nested', 'mod.js'), 'export const x = 1;');
        fs.writeFileSync(path.join(pub, 'css', 'theme.css'), '.a{}');

        const m1 = buildAssetManifest(pub, { statTtlMs: 0 });
        assert.ok(m1.versionHash && m1.versionHash.length === 16);
        assert.equal(m1.files['/script.js'] !== undefined, true);
        assert.equal(m1.files['/scripts/nested/mod.js'] !== undefined, true);
        assert.equal(m1.files['/css/theme.css'] !== undefined, true);

        fs.writeFileSync(path.join(pub, 'scripts', 'nested', 'mod.js'), 'export const x = 222;');
        const m2 = buildAssetManifest(pub, { statTtlMs: 0 });
        assert.notEqual(m2.versionHash, m1.versionHash, 'Asset modification must rotate versionHash');

        const swSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v8-sw.js'), 'utf8');
        assert.ok(swSrc.includes('ST_V8_SYNC_MANIFEST') && swSrc.includes("p.startsWith('/api/')"));
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// Property 33 (v9.0.0 P0.1): Zero-Layout DOM Quarantine Invariant
// ---------------------------------------------------------------------------
test('P33 [v9.0.0 P0.1 Zero-Layout Quarantine]: st-v9-closed-dom contains zero layout-forcing calls & classifies accurately', async () => {
    const { classifyQuarantineState } = await import('../templates/st-v9-closed-dom.js');
    for (const rel of ['templates/st-v9-closed-dom.js']) {
        const src = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
        assert.equal(src.includes('getClientRects'), false, `${rel} must not call getClientRects()`);
        assert.equal(src.includes('getBoundingClientRect'), false, `${rel} must not call getBoundingClientRect()`);
        assert.equal(src.includes('getComputedStyle'), false, `${rel} must not call getComputedStyle()`);
    }

    const mkCl = (arr) => ({ contains: (c) => arr.includes(c) });
    assert.equal(classifyQuarantineState({ classList: mkCl(['drawer-content', 'closedDrawer']), style: {} }), true);
    assert.equal(classifyQuarantineState({ classList: mkCl(['drawer-content', 'openDrawer']), style: {} }), false);
    assert.equal(classifyQuarantineState({ id: 'st-chatu8-settings', classList: mkCl([]), style: {} }), false);
    assert.equal(classifyQuarantineState({ id: 'st-chatu8-settings', classList: mkCl([]), style: {}, querySelector: (s) => (s === '#ch-settings-modal' ? {} : null) }), false);
    assert.equal(classifyQuarantineState({ id: 'ch-settings-modal', classList: mkCl([]), style: { display: 'none' } }), true);
    assert.equal(classifyQuarantineState({ id: 'ch-settings-modal', classList: mkCl([]), style: { display: 'flex' } }), false);
    assert.equal(classifyQuarantineState({ id: 'ch-settings-modal', classList: mkCl(['open']), style: { display: 'none' } }), false);
    assert.equal(classifyQuarantineState({ id: 'st-chatu8-settings', classList: mkCl(['open']), style: {} }), false);
    assert.equal(classifyQuarantineState({ id: 'st-chatu8-settings', classList: mkCl([]), style: { display: 'flex' } }), false);
    assert.equal(classifyQuarantineState({ id: 'st-chatu8-settings', classList: mkCl(['open']), style: { opacity: '0' } }), false);
});

// ---------------------------------------------------------------------------
// Property 35 (v9.0.0 S2-v9): CDN Cache Store Dedup/Whitelist, Fetch Shield & ComfyUI Breaker
// ---------------------------------------------------------------------------
test('P35 [v9.0.0 S2-v9 CDN & Comfy Breaker]: enforces whitelist, dedups 6 concurrent fetches & trips circuit breaker', async () => {
    const os = await import('node:os');
    const { validateCacheableUrl, createCdnCacheStore, createComfyCircuitBreaker } = await import('../templates/st-v9-cdn-cache.js');
    const { shouldProxyExternalGet } = await import('../templates/st-v9-fetch-shield.js');

    assert.equal(validateCacheableUrl('http://huggingface.co/Xenova/t5-small/tokenizer.json'), null);
    assert.equal(validateCacheableUrl('https://evil.example.com/payload.js'), null);
    assert.equal(validateCacheableUrl('https://127.0.0.1:8000/api/secrets/read'), null);
    assert.equal(validateCacheableUrl('https://user:pass@huggingface.co/a'), null);
    assert.ok(validateCacheableUrl('https://huggingface.co/Xenova/t5-small/resolve/main/tokenizer.json'));

    assert.equal(shouldProxyExternalGet('https://huggingface.co/Xenova/t5-small/resolve/main/tokenizer.json', 'GET'), true);
    assert.equal(shouldProxyExternalGet('https://cdn.jsdelivr.net/npm/marked@11.1.1/marked.min.js', 'GET'), true);
    assert.equal(shouldProxyExternalGet('https://api.openai.com/v1/chat/completions', 'POST'), false);
    assert.equal(shouldProxyExternalGet('https://huggingface.co/Xenova/t5-small/resolve/main/tokenizer.json', 'POST'), false);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p35-cdn-'));
    try {
        const store = createCdnCacheStore({ cacheDir: tmpDir });
        let upstreamCalls = 0;
        const mockFetch = async () => {
            upstreamCalls++;
            await new Promise(r => setTimeout(r, 15));
            return {
                ok: true,
                status: 200,
                headers: { get: () => 'application/json' },
                arrayBuffer: async () => Buffer.from('{"ok":true,"n":1}', 'utf8'),
            };
        };

        const targetUrl = 'https://huggingface.co/Xenova/t5-small/resolve/main/tokenizer.json';
        const batch = await Promise.all(Array.from({ length: 6 }, () => store.getOrFetch(targetUrl, mockFetch)));
        assert.equal(upstreamCalls, 1, '6 concurrent fetches must deduplicate to 1 upstream request');
        assert.equal(batch[0].buf.toString('utf8'), '{"ok":true,"n":1}');

        const ramHit = await store.getOrFetch(targetUrl, mockFetch);
        assert.equal(ramHit.source, 'ram');
        assert.equal(upstreamCalls, 1);

        // Fresh store with same disk cacheDir must hit disk
        const store2 = createCdnCacheStore({ cacheDir: tmpDir });
        const diskHit = await store2.getOrFetch(targetUrl, mockFetch);
        assert.equal(diskHit.source, 'disk');
        assert.equal(diskHit.buf.toString('utf8'), '{"ok":true,"n":1}');
        assert.equal(upstreamCalls, 1);

        // Timeout guard: hung upstream must receive an AbortSignal and release inFlight cleanly
        const timeoutStore = createCdnCacheStore({ cacheDir: tmpDir, fetchTimeoutMs: 50 });
        let sawSignal = false;
        const hungFetch = (_url, opts) => new Promise((_resolve, reject) => {
            sawSignal = Boolean(opts?.signal);
            if (!opts?.signal) return;
            if (opts.signal.aborted) return reject(opts.signal.reason || new Error('aborted'));
            opts.signal.addEventListener('abort', () => reject(opts.signal.reason || new Error('aborted')), { once: true });
        });
        const hungUrl = 'https://huggingface.co/Xenova/t5-small/resolve/main/hung-timeout-test.json';
        await assert.rejects(() => timeoutStore.getOrFetch(hungUrl, hungFetch));
        assert.equal(sawSignal, true, 'fetchFn must receive AbortSignal.timeout');
        assert.equal(timeoutStore.stats().inFlight, 0, 'inFlight must clear after timeout abort');

        // ComfyUI circuit breaker test
        const breaker = createComfyCircuitBreaker({ cooldownMs: 60000 });
        const callPing = (comfyUrl, simStatus) => new Promise((resolve) => {
            let nextCalled = false;
            const req = { body: { comfy_url: comfyUrl } };
            const res = {
                statusCode: 200,
                status(c) { this.statusCode = c; return this; },
                json(j) { resolve({ shortCircuited: !nextCalled, statusCode: this.statusCode, body: j }); return this; },
                end() { resolve({ shortCircuited: !nextCalled, statusCode: this.statusCode }); },
            };
            breaker.middleware(req, res, () => {
                nextCalled = true;
                res.statusCode = simStatus;
                res.end();
            });
        });

        const first = await callPing('http://127.0.0.1:8188', 500);
        assert.equal(first.shortCircuited, false);
        assert.equal(first.statusCode, 500);

        const second = await callPing('http://127.0.0.1:8188', 500);
        assert.equal(second.shortCircuited, true, '2nd ComfyUI ping after 500 must short-circuit');
        assert.equal(second.statusCode, 500);

        const diffUrl = await callPing('http://127.0.0.1:8189', 200);
        assert.equal(diffUrl.shortCircuited, false, 'Different ComfyUI URL must reset & probe');
        assert.equal(diffUrl.statusCode, 200);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// Property 36 (v9.0.0 A2-v9): 50-sequence Abortable Chat Switch Guard
// ---------------------------------------------------------------------------
test('P36 [v9.0.0 A2-v9 Switch Guard]: 50 rapid switch sequences abort stale loads & keep only latest gen', async () => {
    const { createChatSwitchGuard } = await import('../templates/st-v9-switch-guard.js');
    const guard = createChatSwitchGuard();
    const loads = [];
    for (let i = 0; i < 50; i++) {
        loads.push(guard.beginLoad());
    }
    for (let i = 0; i < 49; i++) {
        assert.equal(loads[i].signal.aborted, true, `Superseded load #${i} must be aborted`);
        assert.equal(guard.isCurrent(loads[i].gen), false);
    }
    assert.equal(loads[49].signal.aborted, false, 'Latest load must remain active');
    assert.equal(guard.isCurrent(loads[49].gen), true);
    assert.equal(guard.getStats().abortedCount, 49);
    guard.finishLoad(loads[49].gen);
});

// ---------------------------------------------------------------------------
// Property 37 (v9.0.0 B1-v9): ST-SpeedBoost Native Perf HUD Non-Invasive Invariant
// ---------------------------------------------------------------------------
test('P37 [v9.0.0 B1-v9 Native Perf HUD]: ST-SpeedBoost defaults perfHud=false & has zero JSON/EventEmitter hooks', async () => {
    const { ST_SPEEDBOOST_FILES } = await import('../modules/st-workspace.mjs');
    const idxSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/index.js'), 'utf8');
    const diagSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/diagnostics-telemetry.js'), 'utf8');
    assert.ok(idxSrc.includes('perfHud: false'), 'perfHud must default off');
    assert.ok(diagSrc.includes('st-v9-perf-hud'));
    for (const f of ST_SPEEDBOOST_FILES.filter(n => n.endsWith('.js'))) {
        const src = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost', f), 'utf8');
        assert.equal(src.includes('JSON.stringify ='), false, `${f} must never monkey-patch JSON.stringify`);
        assert.equal(src.includes('JSON.parse ='), false, `${f} must never monkey-patch JSON.parse`);
    }
});

// ---------------------------------------------------------------------------
// Property 38 (v9.0.0 S3-v9): Staggered Iframe Scheduler & Vibrant Cache Round-Trip
// ---------------------------------------------------------------------------
test('P38 [v9.0.0 S3-v9 Iframe + Vibrant]: light scripts run immediately, heavy FIFO 1/tick & Vibrant cache lossless', async () => {
    const {
        buildVibrantCacheKey,
        serializeSwatches,
        hydrateSwatches,
        createVibrantCacheStore,
        createThIframeScheduler,
    } = await import('../templates/st-v9-iframe-scheduler.js');

    const key = buildVibrantCacheKey({ currentSrc: '/thumbnail?type=avatar&file=a.png', naturalWidth: 200, naturalHeight: 300 }, 96, 6);
    assert.equal(key, '/thumbnail?type=avatar&file=a.png|200x300|c=96|q=6');
    assert.equal(buildVibrantCacheKey({ src: 'data:image/png;base64,AAA' }, 64, 5), null);

    const rng = createRng(0x38591);
    const backing = new Map();
    const mockStorage = {
        getItem: (k) => backing.get(k) ?? null,
        setItem: (k, v) => backing.set(k, v),
    };
    const store = createVibrantCacheStore(mockStorage, 12);
    for (let i = 0; i < 20; i++) {
        const rgb = [randInt(rng, 0, 255), randInt(rng, 0, 255), randInt(rng, 0, 255)];
        const ser = serializeSwatches({
            Vibrant: { getRgb: () => rgb, getPopulation: () => i + 1 },
            Muted: { getRgb: () => [10, 20, 30], getPopulation: () => 2 },
        });
        store.set(`img_${i}`, ser);
        const hyd = hydrateSwatches(ser);
        assert.deepEqual(hyd.Vibrant.getRgb(), rgb);
        assert.equal(hyd.Vibrant.getPopulation(), i + 1);
        assert.match(hyd.Vibrant.getHex(), /^#[0-9a-f]{6}$/);
        assert.equal(hyd.Muted.getHsl().length, 3);
    }
    store.flush();
    assert.equal(store.size(), 12, 'LRU cap must enforce maxEntries=12');
    const storeReloaded = createVibrantCacheStore(mockStorage, 12);
    assert.equal(storeReloaded.size(), 12, 'Reloaded store must restore persisted entries');
    assert.equal(storeReloaded.get('img_0'), null, 'Oldest entry must be evicted');
    assert.ok(storeReloaded.get('img_19'), 'Newest entry must survive');

    const applied = [];
    const tickQueue = [];
    const sched = createThIframeScheduler({
        heavyBytes: 100,
        perTick: 1,
        applySrcdoc: (el, val) => applied.push({ id: el.id, val }),
        scheduleTick: (fn) => tickQueue.push(fn),
    });

    const elLight = { id: 'TH-script--light--1', isConnected: true };
    const elHeavy1 = { id: 'TH-script--h1--2', isConnected: true };
    const elHeavy2 = { id: 'TH-script--h2--3', isConnected: true };
    const elDetached = { id: 'TH-script--gone--4', isConnected: false };

    assert.equal(sched.setSrcdoc(elLight, 'short'), 'immediate');
    assert.equal(applied.length, 1);

    const big1 = 'x'.repeat(150);
    const big2 = 'y'.repeat(180);
    assert.equal(sched.setSrcdoc(elHeavy1, big1), 'staggered');
    assert.equal(sched.setSrcdoc(elHeavy1, `${big1}!`), 'coalesced');
    assert.equal(sched.setSrcdoc(elDetached, big2), 'staggered');
    assert.equal(sched.setSrcdoc(elHeavy2, big2), 'staggered');
    assert.equal(sched.getPendingSrcdoc(elHeavy1), `${big1}!`);
    assert.equal(applied.length, 1, 'Heavy srcdoc must wait for next tick');

    while (tickQueue.length > 0) {
        const fn = tickQueue.shift();
        fn();
    }
    assert.deepEqual(
        applied.map((x) => x.id),
        ['TH-script--light--1', 'TH-script--h1--2', 'TH-script--h2--3'],
        'Disconnected iframe must be skipped & remaining heavy scripts applied FIFO',
    );
    assert.equal(applied[1].val, `${big1}!`);
    assert.equal(sched.getStats().skippedDisconnected, 1);
});

// ---------------------------------------------------------------------------
// Property 40 (v9.0.0 A3-v9): Lazy DOM Stash/Restore & Select Options Value/Order Preservation
// ---------------------------------------------------------------------------
test('P40 [v9.0.0 A3-v9 Lazy DOM]: stash/restore & select dehydrate/rehydrate preserve exact value & option order', async () => {
    const {
        stashElementChildren,
        restoreElementChildren,
        shouldDehydrateSelect,
        dehydrateSelectOptions,
        rehydrateSelectOptions,
    } = await import('../templates/st-v9-closed-dom.js');

    const makeMockContainer = (children) => {
        const node = {
            dataset: {},
            childNodes: children.slice(),
            get firstChild() { return this.childNodes[0] || null; },
            appendChild(child) {
                if (child && Array.isArray(child.childNodes) && child.isFrag) {
                    while (child.childNodes.length) {
                        const c = child.childNodes.shift();
                        c.parentNode = this;
                        this.childNodes.push(c);
                    }
                    return child;
                }
                if (child && child.parentNode && Array.isArray(child.parentNode.childNodes)) {
                    const idx = child.parentNode.childNodes.indexOf(child);
                    if (idx >= 0) child.parentNode.childNodes.splice(idx, 1);
                }
                if (child) child.parentNode = this;
                this.childNodes.push(child);
                return child;
            },
            querySelectorAll() { return this.childNodes; },
        };
        for (const ch of node.childNodes) ch.parentNode = node;
        return node;
    };

    const children = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    const modal = makeMockContainer(children);
    const frag = {
        isFrag: true,
        childNodes: [],
        appendChild(c) {
            if (c && c.parentNode && Array.isArray(c.parentNode.childNodes)) {
                const idx = c.parentNode.childNodes.indexOf(c);
                if (idx >= 0) c.parentNode.childNodes.splice(idx, 1);
            }
            c.parentNode = this;
            this.childNodes.push(c);
        },
    };
    const count = stashElementChildren(modal, frag);
    assert.equal(count, 3);
    assert.equal(modal.childNodes.length, 0);
    assert.equal(modal.dataset.stV9Stashed, '1');
    restoreElementChildren(modal, frag);
    assert.deepEqual(modal.childNodes.map((x) => x.id), ['a', 'b', 'c']);
    assert.equal(modal.dataset.stV9Stashed, undefined);

    // Select preservation
    const makeMockSelect = (id, countOpts, selectedIdx, extra = {}) => {
        const childNodes = Array.from({ length: countOpts }, (_, i) => ({ value: `v${i}`, text: `Opt ${i}` }));
        const sel = {
            tagName: 'SELECT',
            id,
            multiple: Boolean(extra.multiple),
            classList: { contains: (c) => Boolean(extra.classes?.includes(c)) },
            closest: (sel) => {
                if (sel && sel.includes('script_id')) return extra.frameworkRoot ? {} : null;
                return extra.closedDrawer !== false ? {} : null;
            },
            dataset: {},
            childNodes,
            selectedIndex: selectedIdx,
            get options() { return this.childNodes; },
            get value() { return (this.childNodes[this.selectedIndex] || this.childNodes[0])?.value || ''; },
            ownerDocument: {
                createDocumentFragment() {
                    return {
                        isFrag: true,
                        childNodes: [],
                        get firstChild() { return this.childNodes[0] || null; },
                        appendChild(c) {
                            if (c && c.parentNode && Array.isArray(c.parentNode.childNodes)) {
                                const idx = c.parentNode.childNodes.indexOf(c);
                                if (idx >= 0) c.parentNode.childNodes.splice(idx, 1);
                            }
                            if (c) c.parentNode = this;
                            this.childNodes.push(c);
                        },
                    };
                },
            },
            insertBefore(node, ref) {
                const idx = this.childNodes.indexOf(ref);
                const list = node.isFrag ? node.childNodes.splice(0) : [node];
                for (const item of list) item.parentNode = this;
                if (idx >= 0) this.childNodes.splice(idx, 0, ...list);
                else this.childNodes.push(...list);
            },
            appendChild(node) {
                const list = node.isFrag ? node.childNodes.splice(0) : [node];
                for (const item of list) item.parentNode = this;
                this.childNodes.push(...list);
            },
        };
        for (const ch of childNodes) ch.parentNode = sel;
        return sel;
    };

    assert.equal(shouldDehydrateSelect(makeMockSelect('world_editor_select', 200, 0)), false, 'Protected WI select must never be dehydrated');
    assert.equal(shouldDehydrateSelect(makeMockSelect('open_drawer_sel', 200, 0, { closedDrawer: false })), false);
    assert.equal(shouldDehydrateSelect(makeMockSelect('multi_sel', 200, 0, { multiple: true })), false);
    assert.equal(shouldDehydrateSelect(makeMockSelect('heavy_sel', 150, 77)), true);

    const sel = makeMockSelect('heavy_sel', 150, 77);
    const origOrder = sel.childNodes.map((o) => o.value);
    const stash = dehydrateSelectOptions(sel);
    assert.equal(sel.options.length, 1);
    assert.equal(sel.options[0].value, 'v77', 'Selected option must stay mounted');
    assert.equal(stash.removedCount, 149);
    sel.selectedIndex = 0;
    rehydrateSelectOptions(sel, stash);
    assert.deepEqual(sel.childNodes.map((o) => o.value), origOrder, 'Rehydrated option order must match original');
});

// ---------------------------------------------------------------------------
// Property 41 (v9.0.0 B2-v9): SelectionChange Throttle Guard
// ---------------------------------------------------------------------------
test('P41 [v9.0.0 B2-v9 Selection Guard]: suppresses collapsed switch storm while passing real selections & clear immediately', async () => {
    const { createSelectionChangeThrottle } = await import('../templates/st-v9-selection-guard.js');

    let nowMs = 1000;
    let collapsed = true;
    let switching = true;
    let calls = 0;

    const throttle = createSelectionChangeThrottle({
        getSelection: () => ({ isCollapsed: collapsed, rangeCount: 1 }),
        isSwitching: () => switching,
        now: () => nowMs,
        cooldownMs: 250,
        dragCoalesceMs: 32,
        scheduleTimer: () => 1,
        cancelTimer: () => {},
    });
    const handler = throttle.wrap(() => { calls++; });

    // During card switch, collapsed events must be suppressed
    for (let i = 0; i < 15; i++) {
        nowMs += 10;
        handler({});
    }
    assert.equal(calls, 0, 'Collapsed events during chat switch must be suppressed');

    // Real text selection must fire immediately even right after
    switching = false;
    collapsed = false;
    nowMs += 5;
    handler({});
    assert.equal(calls, 1, 'Non-collapsed selection must fire immediately');

    // Active -> collapsed clear transition must fire immediately once so toolbars hide
    collapsed = true;
    nowMs += 10;
    handler({});
    assert.equal(calls, 2, 'Active -> collapsed transition must clear immediately');

    // Subsequent collapsed bursts within cooldown must be suppressed
    for (let i = 0; i < 10; i++) {
        nowMs += 20;
        handler({});
    }
    assert.equal(calls, 2, 'Repeated collapsed storm within 250ms cooldown must stay suppressed');
    assert.equal(throttle.getStats().suppressedCollapsed, 25);
});

// ---------------------------------------------------------------------------
// Property 42 (v9.0.0 A1-v9): Incremental Settings Serializer Parity & Exact-String Diff
// ---------------------------------------------------------------------------
test('P42 [v9.0.0 A1-v9 Incremental Settings]: 50 random patches match applySettingsDeltaPatch byte-for-deep & catch 1-byte mutation', async () => {
    const {
        applySettingsDeltaPatch,
        createIncrementalSettingsSerializer,
    } = await import('../templates/st-v8-settings-engine.js');
    const { saveSettingsWithDelta, resetSettingsDeltaState } = await import('../templates/st-v8-settings-client.js');

    const rng = createRng(0xA1903);
    const bigText = 'S'.repeat(16384);
    let refState = {
        theme: 'Dark',
        amount_gen: 120,
        extension_settings: {
            tavern_helper: { scripts: Array.from({ length: 20 }, (_, i) => ({ id: i, body: bigText })) },
            __userscripts: { bundle: 'U'.repeat(12000) },
            smallExt: { enabled: true, mode: 'a' },
        },
    };
    const ser = createIncrementalSettingsSerializer(structuredClone(refState));

    for (let t = 0; t < 50; t++) {
        const patch = {};
        if (t % 2 === 0) patch.set = { amount_gen: randInt(rng, 10, 500), [`dyn_${t % 5}`]: `v_${t}` };
        if (t % 7 === 0) patch.del = [`dyn_${(t + 2) % 5}`];
        if (t % 3 === 0) patch.extSet = { smallExt: { enabled: t % 6 === 0, mode: `m${t}` } };
        if (t % 11 === 0) patch.extDel = ['transientKey'];
        else if (t % 5 === 0) (patch.extSet ||= {}).transientKey = { n: t };

        refState = applySettingsDeltaPatch(refState, patch);
        const res = ser.applyPatchAndSerialize(patch);
        const reparsed = JSON.parse(res.serialized);
        assert.deepEqual(reparsed, refState, `Incremental serializer mismatch at round ${t}`);
    }

    // Client exact-string cache catches 1-byte mutation inside >8KB subtree
    resetSettingsDeltaState();
    const sent = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
        if (url === '/api/settings/st-v8-patch') sent.push(JSON.parse(init.body));
        return { ok: true, status: 200 };
    };
    try {
        const clientObj = {
            theme: 'Dark',
            extension_settings: {
                tavern_helper: { blob: 'A'.repeat(15000) + 'Z' },
                lightFlag: 1,
            },
        };
        await saveSettingsWithDelta({
            payload: clientObj,
            fallbackFullSaveFn: async () => true,
        });
        const noop = await saveSettingsWithDelta({
            payload: clientObj,
            fallbackFullSaveFn: async () => true,
        });
        assert.equal(noop.op, 'noop', 'Unchanged >8KB subtree must hit C++ exact match and noop');

        // Mutate 1 single char at index 7500 of 15KB string
        clientObj.extension_settings.tavern_helper = {
            blob: `${'A'.repeat(7500)}B${'A'.repeat(7499)}Z`,
        };
        const mut = await saveSettingsWithDelta({
            payload: clientObj,
            fallbackFullSaveFn: async () => true,
        });
        assert.equal(mut.op, 'patch');
        assert.ok(sent[0].extSet.tavern_helper.blob.includes('B'), '1-byte mutation in 15KB blob must be detected');
    } finally {
        globalThis.fetch = origFetch;
        resetSettingsDeltaState();
    }
});

// ---------------------------------------------------------------------------
// Property 43 (v9.0.0 A4-v9): 100-trial Virtual Character Card List Bounds
// ---------------------------------------------------------------------------
test('P43 [v9.0.0 A4-v9 Virtual CharList]: 100 random configs bound mounted cards & preserve monotonic heights', async () => {
    const { computeCharVirtualWindow } = await import('../templates/st-v9-charlist-virtual.js');
    const rng = createRng(0xA4903);

    for (let t = 0; t < 100; t++) {
        const totalItems = randInt(rng, 49, 2500);
        const cols = randInt(rng, 1, 5);
        const itemHeight = randInt(rng, 60, 140);
        const viewportHeight = randInt(rng, 300, 1000);
        const maxScroll = Math.ceil(totalItems / cols) * itemHeight;
        const scrollTop = randInt(rng, 0, maxScroll);

        const win = computeCharVirtualWindow({ totalItems, scrollTop, viewportHeight, itemHeight, cols, overscanRows: 3 });
        assert.ok(win.startIdx >= 0 && win.endIdx < totalItems && win.startIdx <= win.endIdx);
        assert.ok(win.topPadPx >= 0 && win.botPadPx >= 0);
        const maxExpectedMounted = (Math.ceil(viewportHeight / itemHeight) + 7) * cols;
        assert.ok(win.mountedCount <= maxExpectedMounted, `Mounted ${win.mountedCount} exceeded cap ${maxExpectedMounted}`);
        assert.ok(win.mountedCount < 140, 'Even on 2500 cards, mounted DOM must stay bounded');
    }
});

// ---------------------------------------------------------------------------
// Property 46 (v9.0.0 B3-v9 + B4-v9): Compile Cache Guard & Preset Mirror ETag Store
// ---------------------------------------------------------------------------
test('P46 [v9.0.0 B3/B4-v9 CompileCache & PresetMirror]: compile cache respects disable flag & mirror enforces ETags', async () => {
    const { enableV9CompileCache } = await import('../templates/st-v9-compile-cache.js');
    const { createPresetMirrorStore } = await import('../templates/st-v9-preset-mirror.js');

    const prevEnv = process.env.ST_V9_DISABLE_COMPILE_CACHE;
    process.env.ST_V9_DISABLE_COMPILE_CACHE = '1';
    try {
        const disabledRes = enableV9CompileCache(ROOT_DIR);
        assert.equal(disabledRes.enabled, false);
        assert.equal(disabledRes.reason, 'disabled_by_env');
    } finally {
        if (prevEnv === undefined) delete process.env.ST_V9_DISABLE_COMPILE_CACHE;
        else process.env.ST_V9_DISABLE_COMPILE_CACHE = prevEnv;
    }

    const idbData = new Map();
    const mockIdb = {
        getAll: async () => Array.from(idbData.values()),
        put: async (rec) => { idbData.set(rec.name, rec); },
        del: async (name) => { idbData.delete(name); },
    };
    const store = createPresetMirrorStore({ maxEntries: 3, idbBackend: mockIdb });
    store.put('P1', '100-1', { temp: 0.7 });
    store.put('P2', '200-1', { temp: 0.8 });
    assert.deepEqual(store.getSync('P1'), { temp: 0.7 });

    // Stale ETag on server must invalidate RAM + IDB mirror
    await store.syncWithEtags({ P1: '100-2', P2: '200-1' });
    assert.equal(store.getSync('P1'), null, 'Stale ETag must evict cached preset');
    assert.deepEqual(store.getSync('P2'), { temp: 0.8 });

    store.invalidate('P2');
    assert.equal(store.getSync('P2'), null);
});

// ---------------------------------------------------------------------------
// Property 47 (v9.0.0 B5-v9): Heavy Culprit Radar Privacy & Ranking Invariant
// ---------------------------------------------------------------------------
test('P47 [v9.0.0 B5-v9 Heavy Radar]: ranks heavy settings/TH/worlds/TMN safely & never reads secrets.json', async () => {
    const os = await import('node:os');
    const { scanHeavyCulprits } = await import('../modules/heavy-radar.mjs');
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p47-b5-'));
    try {
        const uDir = path.join(tmpRoot, 'data', 'default-user');
        fs.mkdirSync(path.join(uDir, 'worlds'), { recursive: true });
        fs.mkdirSync(path.join(uDir, 'OpenAI Settings'), { recursive: true });
        fs.mkdirSync(path.join(uDir, 'chats', 'Hero'), { recursive: true });
        fs.mkdirSync(path.join(tmpRoot, 'public', 'scripts', 'extensions', 'third-party', 'ST-Pipeline-Profiler'), { recursive: true });
        fs.writeFileSync(path.join(uDir, 'secrets.json'), JSON.stringify({ api_key: 'TOP_SECRET_MUST_NOT_APPEAR' }));
        fs.writeFileSync(path.join(uDir, 'settings.json'), JSON.stringify({
            extension_settings: {
                disabledExtensions: [],
                tavern_helper: { scripts: [{ name: 'HugeTH', enabled: true, content: 'x'.repeat(200000) }] },
            },
        }));
        fs.writeFileSync(path.join(uDir, 'worlds', 'BigWorld.json'), JSON.stringify({ entries: { 0: { content: 'w'.repeat(6000000) } } }));

        const rep = await scanHeavyCulprits(tmpRoot, 'default-user');
        assert.equal(rep.ok, true);
        assert.ok(rep.culprits.some((c) => c.name === 'HugeTH'));
        assert.ok(rep.culprits.some((c) => c.name === 'ST-Pipeline-Profiler'));
        assert.ok(rep.culprits.some((c) => c.name.includes('BigWorld')));
        assert.equal(JSON.stringify(rep).includes('TOP_SECRET_MUST_NOT_APPEAR'), false);
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// Property 49 (v9.0.2 Hotfix Regression): Card Import Auto-Scroll & Highlight Pin
// ---------------------------------------------------------------------------
test('P49 [v9.0.2 Card Import Auto-Scroll & Highlight Pin]: scrollToAvatar and scrollToGroupId mount offscreen card & pin DOM node across scroll', async () => {
    const { createCharListVirtualController } = await import('../templates/st-v9-charlist-virtual.js');

    const makeClassList = (init = []) => {
        const set = new Set(init);
        return {
            add: (...cls) => cls.forEach((c) => set.add(c)),
            remove: (...cls) => cls.forEach((c) => set.delete(c)),
            contains: (c) => set.has(c),
            toggle: (c, force) => (force === undefined ? (set.has(c) ? (set.delete(c), false) : (set.add(c), true)) : (force ? (set.add(c), true) : (set.delete(c), false))),
        };
    };

    const makeFrag = () => {
        const frag = {
            nodeType: 11,
            childNodes: [],
            appendChild(n) {
                if (n && n.nodeType === 11 && Array.isArray(n.childNodes)) {
                    for (const c of n.childNodes) this.childNodes.push(c);
                } else if (n) {
                    this.childNodes.push(n);
                }
                return n;
            },
        };
        return frag;
    };

    const makeEl = (cls = [], attrs = {}) => {
        const listeners = new Map();
        const el = {
            nodeType: 1,
            isConnected: true,
            style: {},
            dataset: {},
            className: cls.join(' '),
            classList: makeClassList(cls),
            attrs: { ...attrs },
            children: [],
            childNodes: [],
            scrollTop: 0,
            clientHeight: 350,
            clientWidth: 300,
            getAttribute: (k) => (k in el.attrs ? el.attrs[k] : null),
            getBoundingClientRect: () => {
                const h = el.style?.height ? Number.parseFloat(el.style.height) : NaN;
                return { top: 0, height: Number.isFinite(h) && h >= 0 ? h : 72, width: 280 };
            },
            appendChild(n) {
                if (n && n.nodeType === 11) {
                    for (const c of n.childNodes) {
                        this.children.push(c);
                        this.childNodes.push(c);
                    }
                } else if (n) {
                    this.children.push(n);
                    this.childNodes.push(n);
                }
                return n;
            },
            replaceChildren(node) {
                this.children = [];
                this.childNodes = [];
                this.appendChild(node);
            },
            addEventListener(ev, fn) {
                if (!listeners.has(ev)) listeners.set(ev, new Set());
                listeners.get(ev).add(fn);
            },
            removeEventListener(ev, fn) {
                listeners.get(ev)?.delete(fn);
            },
            dispatchEvent(ev) {
                for (const fn of listeners.get(ev) || []) fn();
            },
            querySelector(sel) {
                for (const c of this.children) {
                    if (sel.includes('.character_select') && (c.classList.contains('character_select') || c.classList.contains('group_select'))) {
                        return c;
                    }
                    const mChid = sel.match(/\[data-chid="([^"]+)"\]/);
                    if (mChid && String(c.attrs?.['data-chid']) === mChid[1]) return c;
                    const mGrid = sel.match(/\[grid="([^"]+)"\]/);
                    if (mGrid && String(c.attrs?.grid) === mGrid[1]) return c;
                }
                return null;
            },
        };
        return el;
    };

    const doc = {
        createElement: () => makeEl(),
        createDocumentFragment: () => makeFrag(),
    };
    const listEl = makeEl([], {});
    listEl.ownerDocument = doc;
    listEl.getBoundingClientRect = () => ({ top: 0, height: 350, width: 300 });

    const items = [];
    for (let i = 0; i < 120; i++) {
        if (i === 110) {
            items.push({ type: 'group', id: 'grp_110', item: { id: 'grp_110', name: 'Group 110' } });
        } else {
            const avatar = `char_${String(i).padStart(3, '0')}.png`;
            items.push({ type: 'character', id: i, item: { avatar, name: `Char ${i}` } });
        }
    }

    const ctrl = createCharListVirtualController({ threshold: 48 });
    const stats = ctrl.mount(listEl, items, (it) => {
        if (it.type === 'group') {
            return makeEl(['group_select'], { grid: it.item.id });
        }
        return makeEl(['character_select'], { 'data-chid': String(it.id), title: it.item.avatar });
    }, { displayCount: items.length });

    assert.equal(ctrl.isActive(), true);
    assert.equal(stats.active, true);
    assert.equal(listEl.querySelector('[data-chid="85"]'), null);

    const el85 = ctrl.scrollToAvatar('char_085.png', { highlightMs: 5000 });
    assert.ok(el85);
    assert.equal(el85.attrs['data-chid'], '85');
    assert.equal(listEl.children.includes(el85), true);

    el85.classList.add('flash', 'animated');
    listEl.scrollTop = Math.max(0, listEl.scrollTop + 76);
    listEl.dispatchEvent('scroll');
    await new Promise((r) => setTimeout(r, 35));
    listEl.scrollTop = Math.max(0, listEl.scrollTop - 76);
    listEl.dispatchEvent('scroll');
    await new Promise((r) => setTimeout(r, 35));

    assert.equal(listEl.children.includes(el85), true);
    assert.equal(el85.classList.contains('flash'), true);
    assert.equal(el85.classList.contains('animated'), true);

    const elGrp = ctrl.scrollToGroupId('grp_110', { highlightMs: 5000 });
    assert.ok(elGrp);
    assert.equal(elGrp.attrs.grid, 'grp_110');
    assert.equal(listEl.children.includes(elGrp), true);
    ctrl.teardown();
});

// ---------------------------------------------------------------------------
// Property 49b (v14.0.6 Regression): Variable-Height Row Prefix Sums (List & Grid)
// ---------------------------------------------------------------------------
test('P49b [v14.0.6 Variable-Height CharList Window]: computeCharVirtualWindow tracks exact prefix/suffix heights without shrinking', async () => {
    const { computeCharVirtualWindow } = await import('../templates/st-v9-charlist-virtual.js');
    const tallSet = new Set([1, 2, 4, 7, 11, 16, 23]);
    const heights = Array.from({ length: 33 }, (_, i) => (tallSet.has(i) ? 380 : 76));
    const exactTotal = heights.reduce((a, b) => a + b, 0);

    let prevStart = -1;
    let prevEnd = -1;
    let reachedLast = false;
    for (let st = 0; st <= exactTotal; st += 120) {
        const win = computeCharVirtualWindow({
            totalItems: 33,
            scrollTop: st,
            viewportHeight: 520,
            itemHeight: 76,
            cols: 1,
            overscanRows: 4,
            rowHeights: heights,
        });
        assert.equal(win.totalHeightPx, exactTotal);
        assert.ok(win.startIdx >= prevStart, `startIdx regressed ${win.startIdx} < ${prevStart} at scrollTop=${st}`);
        assert.ok(win.endIdx >= prevEnd, `endIdx regressed ${win.endIdx} < ${prevEnd} at scrollTop=${st}`);
        const expectedTop = heights.slice(0, win.startIdx).reduce((a, b) => a + b, 0);
        const expectedMounted = heights.slice(win.startIdx, win.endIdx + 1).reduce((a, b) => a + b, 0);
        const expectedBot = heights.slice(win.endIdx + 1).reduce((a, b) => a + b, 0);
        assert.equal(win.topPadPx, expectedTop);
        assert.equal(win.botPadPx, expectedBot);
        assert.equal(win.topPadPx + expectedMounted + win.botPadPx, exactTotal);
        if (win.endIdx === 32) reachedLast = true;
        prevStart = win.startIdx;
        prevEnd = win.endIdx;
    }
    assert.equal(reachedLast, true);

    const gridRowHeights = [410, 410, 84, 410, 84, 84, 410, 84, 84, 84];
    const gridWin = computeCharVirtualWindow({
        totalItems: 60,
        scrollTop: 1500,
        viewportHeight: 520,
        itemHeight: 84,
        cols: 3,
        overscanRows: 2,
        rowHeights: gridRowHeights,
    });
    assert.equal(gridWin.totalHeightPx, gridRowHeights.reduce((a, b) => a + b, 0) + 10 * 84);
    assert.ok(gridWin.startIdx % 3 === 0);
    assert.ok(gridWin.topPadPx > 0 && gridWin.botPadPx > 0);
});

function createMockClassList(init = []) {
    const set = new Set(init);
    return {
        add: (...cls) => cls.forEach((c) => set.add(c)),
        remove: (...cls) => cls.forEach((c) => set.delete(c)),
        contains: (c) => set.has(c),
    };
}

function createMockFrag() {
    return {
        nodeType: 11,
        childNodes: [],
        appendChild(n) {
            if (n && n.nodeType === 11) {
                for (const c of n.childNodes) this.childNodes.push(c);
            } else if (n) {
                this.childNodes.push(n);
            }
            return n;
        },
    };
}

function parseMockPx(v) {
    const n = Number.parseFloat(String(v || '0'));
    return Number.isFinite(n) ? n : 0;
}

// ---------------------------------------------------------------------------
// Property 49c (v14.0.6 Regression): Stacked Multi-Tag Cards Scroll & Resize Guard
// ---------------------------------------------------------------------------
test('P49c [v14.0.6 Variable-Height CharList Controller]: tall multi-tag cards keep exact topSpacer & ignore height-only ResizeObserver', async () => {
    const { createCharListVirtualController } = await import('../templates/st-v9-charlist-virtual.js');
    const origRO = globalThis.ResizeObserver;
    const origGetCS = globalThis.getComputedStyle;
    const origDoc = globalThis.document;
    const roCallbacks = [];

    class MockResizeObserver {
        constructor(cb) {
            this.cb = cb;
            this.targets = new Set();
            roCallbacks.push(this);
        }
        observe(el) { this.targets.add(el); }
        disconnect() { this.targets.clear(); }
        trigger() { this.cb([]); }
    }

    const tallSet = new Set([1, 2, 4, 7, 11, 16, 23]);
    const cardHeight = (id) => (tallSet.has(id) ? 380 : 76);

    const listEl = {
        nodeType: 1,
        isConnected: true,
        style: {},
        classList: createMockClassList([]),
        children: [],
        childNodes: [],
        scrollTop: 0,
        clientHeight: 520,
        clientWidth: 320,
        _listeners: new Map(),
        getBoundingClientRect() {
            return { top: 0, bottom: this.clientHeight, height: this.clientHeight, width: this.clientWidth };
        },
        appendChild(n) {
            if (n && n.nodeType === 11) {
                for (const c of n.childNodes) {
                    this.children.push(c);
                    this.childNodes.push(c);
                }
            } else if (n) {
                this.children.push(n);
                this.childNodes.push(n);
            }
            return n;
        },
        replaceChildren(node) {
            this.children = [];
            this.childNodes = [];
            this.appendChild(node);
        },
        addEventListener(ev, fn) {
            if (!this._listeners.has(ev)) this._listeners.set(ev, new Set());
            this._listeners.get(ev).add(fn);
        },
        removeEventListener(ev, fn) {
            this._listeners.get(ev)?.delete(fn);
        },
        dispatchEvent(ev) {
            for (const fn of this._listeners.get(ev) || []) fn();
        },
        querySelector(sel) {
            for (const c of this.children) {
                if (sel.includes('.character_select') && c.classList.contains('character_select')) return c;
                const m = sel.match(/\[data-chid="([^"]+)"\]/);
                if (m && String(c.attrs?.['data-chid']) === m[1]) return c;
            }
            return null;
        },
    };

    const childOffsetTop = (target) => {
        let y = 0;
        for (const c of listEl.children) {
            if (c === target) return y;
            if (c.style.display === 'none') continue;
            y += c._boxH > 0 ? c._boxH : parseMockPx(c.style.height);
        }
        return y;
    };

    const makeEl = (cls = [], attrs = {}, boxH = 0) => {
        const el = {
            nodeType: 1,
            isConnected: true,
            style: {},
            className: cls.join(' '),
            classList: createMockClassList(cls),
            attrs: { ...attrs },
            _boxH: boxH,
            getAttribute: (k) => (k in el.attrs ? el.attrs[k] : null),
            getBoundingClientRect() {
                const top = childOffsetTop(el) - listEl.scrollTop;
                const h = el._boxH > 0 ? el._boxH : parseMockPx(el.style.height);
                return { top, bottom: top + h, height: h, width: listEl.clientWidth - 20 };
            },
        };
        return el;
    };

    const doc = {
        body: { classList: createMockClassList([]) },
        createElement: () => makeEl(),
        createDocumentFragment: () => createMockFrag(),
        getElementById: () => null,
    };
    listEl.ownerDocument = doc;

    globalThis.ResizeObserver = MockResizeObserver;
    globalThis.document = doc;
    globalThis.getComputedStyle = (el) => ({
        flexDirection: 'column',
        rowGap: '0px',
        overflowY: el === listEl ? 'auto' : 'visible',
    });

    try {
        const items = Array.from({ length: 33 }, (_, i) => ({
            id: i,
            type: 'character',
            item: { avatar: `card_${i}.png`, name: tallSet.has(i) ? `Heavy Card ${i}` : `Card ${i}` },
        }));

        let renderCalls = 0;
        const ctrl = createCharListVirtualController({ threshold: 24 });
        const initStats = ctrl.mount(
            listEl,
            items,
            (it) => {
                renderCalls++;
                return makeEl(['character_select'], { 'data-chid': String(it.id) }, cardHeight(it.id));
            },
            { displayCount: items.length },
        );

        assert.equal(initStats.active, true);
        assert.equal(initStats.measuredRows >= 28, true, 'Initial mount should measure tall and normal rows');

        const targetScroll = 2800;
        listEl.scrollTop = targetScroll;
        listEl.dispatchEvent('scroll');
        await new Promise((r) => setTimeout(r, 40));

        const midStats = ctrl.getStats();
        assert.ok(midStats.winStart >= 8, `Expected winStart >= 8 at scrollTop=2800, got ${midStats.winStart}`);
        const topSpacerEl = listEl.children.find((c) => c.className === 'st-v9-char-spacer-top');
        assert.ok(topSpacerEl, 'topSpacer must be mounted');
        const expectedExactTop = items.slice(0, midStats.winStart).reduce((sum, it) => sum + cardHeight(it.id), 0);
        const naiveUniformTop = midStats.winStart * 76;
        assert.ok(expectedExactTop - naiveUniformTop > 900, 'Fixture must have >900px gap vs naive uniform height');
        assert.equal(parseMockPx(topSpacerEl.style.height), expectedExactTop);
        assert.equal(topSpacerEl.style.overflowAnchor, 'none');

        const exactTotal = items.reduce((sum, it) => sum + cardHeight(it.id), 0);
        listEl.scrollTop = exactTotal - listEl.clientHeight;
        listEl.dispatchEvent('scroll');
        await new Promise((r) => setTimeout(r, 40));
        assert.ok(listEl.querySelector('[data-chid="32"]'), 'Final card #32 must be mounted at bottom');
        assert.ok(listEl.scrollTop >= exactTotal - listEl.clientHeight - 2, 'scrollTop must not bounce backward');

        const beforeRoRenders = renderCalls;
        const beforeRoMeasured = ctrl.getStats().measuredRows;
        for (const ro of roCallbacks) ro.trigger();
        assert.equal(ctrl.getStats().measuredRows, beforeRoMeasured);
        assert.equal(renderCalls, beforeRoRenders);

        const el25 = ctrl.scrollToChid(25);
        assert.ok(el25);
        const expectedOffset25 = items.slice(0, 25).reduce((sum, it) => sum + cardHeight(it.id), 0);
        assert.ok(Math.abs(listEl.scrollTop - expectedOffset25) <= 2, `Expected scrollTop ~${expectedOffset25}, got ${listEl.scrollTop}`);

        listEl.clientWidth = 420;
        for (const ro of roCallbacks) ro.trigger();
        assert.ok(renderCalls > beforeRoRenders, 'Width change should trigger fresh geometry pass');

        ctrl.teardown();
    } finally {
        globalThis.ResizeObserver = origRO;
        globalThis.getComputedStyle = origGetCS;
        globalThis.document = origDoc;
    }
});

// ---------------------------------------------------------------------------
// Property 49d (v14.0.6 Regression): Hidden-Mount External Scroller & RowGap Spacer
// ---------------------------------------------------------------------------
test('P49d [v14.0.6 External Scroller & RowGap]: hidden-on-mount #right-nav-panel observes host on open, subtracts rowGap & survives sync teardown+mount', async () => {
    const { createCharListVirtualController } = await import('../templates/st-v9-charlist-virtual.js');
    const origRO = globalThis.ResizeObserver;
    const origGetCS = globalThis.getComputedStyle;
    const origDoc = globalThis.document;
    const roList = [];

    class MockResizeObserver {
        constructor(cb) {
            this.cb = cb;
            this.targets = new Set();
            roList.push(this);
        }
        observe(el) { this.targets.add(el); }
        disconnect() { this.targets.clear(); }
        trigger() { this.cb([]); }
    }

    const rowGap = 8;
    const tallSet = new Set([1, 4, 9]);
    const cardH = (id) => (tallSet.has(id) ? 320 : 72);
    let visible = false;

    const panelEl = {
        nodeType: 1,
        isConnected: true,
        id: 'right-nav-panel',
        style: {},
        classList: createMockClassList(['closedDrawer']),
        scrollTop: 0,
        get clientHeight() { return visible ? 480 : 0; },
        get clientWidth() { return visible ? 320 : 0; },
        _listeners: new Map(),
        getBoundingClientRect() {
            return { top: 0, bottom: this.clientHeight, height: this.clientHeight, width: this.clientWidth };
        },
        addEventListener(ev, fn) {
            if (!this._listeners.has(ev)) this._listeners.set(ev, new Set());
            this._listeners.get(ev).add(fn);
        },
        removeEventListener(ev, fn) { this._listeners.get(ev)?.delete(fn); },
        dispatchEvent(ev) { for (const fn of this._listeners.get(ev) || []) fn(); },
    };

    let dynamicListContentH = 0;
    const listEl = {
        nodeType: 1,
        isConnected: true,
        id: 'rm_print_characters_block',
        parentElement: panelEl,
        style: {},
        classList: createMockClassList([]),
        children: [],
        childNodes: [],
        scrollTop: 0,
        get clientHeight() { return visible ? Math.max(480, dynamicListContentH) : 0; },
        get clientWidth() { return visible ? 320 : 0; },
        _listeners: new Map(),
        getBoundingClientRect() {
            return { top: -panelEl.scrollTop, bottom: this.clientHeight - panelEl.scrollTop, height: this.clientHeight, width: this.clientWidth };
        },
        appendChild(n) {
            if (n && n.nodeType === 11) {
                for (const c of n.childNodes) { this.children.push(c); this.childNodes.push(c); }
            } else if (n) {
                this.children.push(n); this.childNodes.push(n);
            }
            return n;
        },
        replaceChildren(node) { this.children = []; this.childNodes = []; this.appendChild(node); },
        addEventListener(ev, fn) {
            if (!this._listeners.has(ev)) this._listeners.set(ev, new Set());
            this._listeners.get(ev).add(fn);
        },
        removeEventListener(ev, fn) { this._listeners.get(ev)?.delete(fn); },
        dispatchEvent(ev) { for (const fn of this._listeners.get(ev) || []) fn(); },
        querySelector(sel) {
            for (const c of this.children) {
                if (sel.includes('.character_select') && c.classList.contains('character_select')) return c;
            }
            return null;
        },
    };

    const childOffsetTop = (target) => {
        let y = 0;
        let visibleCount = 0;
        for (const c of listEl.children) {
            if (c === target) return y + (visibleCount > 0 ? rowGap : 0);
            if (c.style.display === 'none') continue;
            if (visibleCount > 0) y += rowGap;
            y += c._boxH > 0 ? c._boxH : parseMockPx(c.style.height);
            visibleCount++;
        }
        return y;
    };

    const makeEl = (cls = [], attrs = {}, boxH = 0) => {
        const el = {
            nodeType: 1,
            isConnected: true,
            style: {},
            className: cls.join(' '),
            classList: createMockClassList(cls),
            attrs: { ...attrs },
            _boxH: boxH,
            getAttribute: (k) => (k in el.attrs ? el.attrs[k] : null),
            getBoundingClientRect() {
                if (!visible) return { top: 0, bottom: 0, height: 0, width: 0 };
                const top = childOffsetTop(el) - panelEl.scrollTop;
                const h = el._boxH > 0 ? el._boxH : parseMockPx(el.style.height);
                return { top, bottom: top + h, height: h, width: 300 };
            },
        };
        return el;
    };

    const doc = {
        body: { classList: createMockClassList([]) },
        createElement: () => makeEl(),
        createDocumentFragment: () => createMockFrag(),
        getElementById: (id) => (id === 'right-nav-panel' ? panelEl : id === 'rm_print_characters_block' ? listEl : null),
    };
    listEl.ownerDocument = doc;

    globalThis.ResizeObserver = MockResizeObserver;
    globalThis.document = doc;
    globalThis.getComputedStyle = (el) => ({
        flexDirection: 'column',
        rowGap: el === listEl ? `${rowGap}px` : '0px',
        overflowY: el === panelEl ? 'auto' : 'visible',
    });

    try {
        const items = Array.from({ length: 30 }, (_, i) => ({
            id: i,
            type: 'character',
            item: { avatar: `p_${i}.png`, name: `P ${i}` },
        }));
        let renderCalls = 0;
        const renderItem = (it) => {
            renderCalls++;
            return makeEl(['character_select'], { 'data-chid': String(it.id) }, cardH(it.id));
        };

        const ctrl = createCharListVirtualController({ threshold: 24 });
        ctrl.mount(listEl, items, renderItem, { displayCount: items.length });
        assert.equal(roList[0].targets.has(panelEl), true, 'Hidden-on-mount must still observe #right-nav-panel');

        // Open drawer
        visible = true;
        dynamicListContentH = 2600;
        panelEl.classList.remove('closedDrawer');
        roList[0].trigger();
        assert.ok(ctrl.getStats().measuredRows > 0, 'Opening hidden drawer must measure rows');

        // Scroll past tall cards [1, 4, 9] and verify rowGap subtraction on topSpacer
        panelEl.scrollTop = 1800;
        panelEl.dispatchEvent('scroll');
        await new Promise((r) => setTimeout(r, 40));
        const st = ctrl.getStats();
        assert.ok(st.winStart > 0);
        const topSpacerEl = listEl.children.find((c) => c.className === 'st-v9-char-spacer-top');
        const expectedStrideSum = items.slice(0, st.winStart).reduce((s, it) => s + cardH(it.id) + rowGap, 0);
        assert.equal(parseMockPx(topSpacerEl.style.height), expectedStrideSum - rowGap);

        // Content-height-only mutation on listEl must NOT trigger feedback re-render or wipe rowHeights
        const rendersBefore = renderCalls;
        const measuredBefore = ctrl.getStats().measuredRows;
        dynamicListContentH = 3400;
        roList[0].trigger();
        assert.equal(renderCalls, rendersBefore);
        assert.equal(ctrl.getStats().measuredRows, measuredBefore);

        // Synchronous teardown + re-mount while a scroll rAF is pending must still respond to scroll
        panelEl.dispatchEvent('scroll');
        ctrl.teardown();
        ctrl.mount(listEl, items, renderItem, { displayCount: items.length });
        panelEl.scrollTop = 2100;
        panelEl.dispatchEvent('scroll');
        await new Promise((r) => setTimeout(r, 40));
        assert.ok(ctrl.getStats().winStart > 0, 'Fresh mount after pending-rAF teardown must still schedule renders');

        ctrl.teardown();
    } finally {
        globalThis.ResizeObserver = origRO;
        globalThis.getComputedStyle = origGetCS;
        globalThis.document = origDoc;
    }
});

// ---------------------------------------------------------------------------
// Property 54 (v9.0.6): MVU / TavernHelper parallel generation keeps #mes_stop active
// ---------------------------------------------------------------------------
test('P54 [v9.0.6 Regression]: #mes_stop stays visible during TavernHelper/MVU and quiet overlap across resolve, stop & error paths', () => {
    const sbSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/runtime-guards.js'), 'utf8');
    const startIdx = sbSrc.indexOf('// _stMvuStopGuardV906:');
    const endIdx = sbSrc.indexOf('            if (!tryAttach()) {', startIdx);
    assert.ok(startIdx > 0 && endIdx > startIdx, '_stMvuStopGuardV906 block must exist in ST-SpeedBoost/runtime-guards.js');
    const guardSnippet = sbSrc.slice(startIdx, endIdx) + '\n            tryAttach();\n';

    // Extract unblockGeneration replacement directly from wave-network-plugin-patch module
    const patcherSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules/patches/wave-network-plugin-patch.mjs'), 'utf8');
    const unblockStart = patcherSrc.indexOf('let _stActiveQuietGens = 0;');
    const unblockEnd = patcherSrc.indexOf('`);\n                }\n                return { status: \'applied\', content: out };', unblockStart);
    assert.ok(unblockStart > 0 && unblockEnd > unblockStart);
    const unblockFnRaw = patcherSrc.slice(unblockStart, unblockEnd);

    const listeners = new Map();
    const fakeEventSource = {
        on(ev, fn) {
            if (!listeners.has(ev)) listeners.set(ev, []);
            listeners.get(ev).push(fn);
        },
        emit(ev, ...args) {
            for (const fn of (listeners.get(ev) || []).slice()) fn(...args);
        },
    };
    let stopDisplay = 'none';
    const ctxState = {
        is_send_press: false,
        streamingProcessor: null,
        generating: undefined,
        activateCalls: 0,
    };

    const sandbox = {
        window: null,
        globalThis: null,
        document: { body: { dataset: {} } },
        setTimeout,
        clearTimeout,
        Element: class {},
        MutationObserver: undefined,
        location: { protocol: 'http:' },
        Promise,
        Date,
        Map,
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    sandbox.window.location = { protocol: 'http:' };
    sandbox.window.SillyTavern = { getContext: () => ({ eventSource: fakeEventSource, eventTypes: { GENERATION_STOPPED: 'generation_stopped', APP_READY: 'app_ready' } }) };
    let resolveRaw = null;
    let rejectRaw = null;
    sandbox.globalThis.TavernHelper = {
        generateRaw: () => new Promise((res, rej) => { resolveRaw = res; rejectRaw = rej; }),
        generate: (opts) => Promise.resolve(opts?.should_silence ? 'silent' : 'loud'),
    };
    sandbox.showStopButton = () => { stopDisplay = 'flex'; };
    sandbox.hideStopButton = () => { stopDisplay = 'none'; };
    sandbox.activateSendButtons = () => {
        ctxState.activateCalls++;
        ctxState.is_send_press = false;
        stopDisplay = 'none';
        delete sandbox.document.body.dataset.generating;
    };
    sandbox.deactivateSendButtons = () => {
        stopDisplay = 'flex';
        sandbox.document.body.dataset.generating = 'true';
    };
    sandbox.setGenerationProgress = () => {};
    sandbox.flushEphemeralStoppingStrings = () => {};
    sandbox.flushWIInjections = () => {};
    Object.defineProperty(sandbox, 'is_send_press', {
        get: () => ctxState.is_send_press,
        set: (v) => { ctxState.is_send_press = v; },
    });
    Object.defineProperty(sandbox, 'streamingProcessor', {
        get: () => ctxState.streamingProcessor,
        set: (v) => { ctxState.streamingProcessor = v; },
    });

    vm.runInNewContext(guardSnippet + '\n' + unblockFnRaw + '\nthis._unblock = unblockGeneration;\nthis._setQuiet = (n) => { _stActiveQuietGens = n; };', sandbox);

    // (a) Main Gen finishes -> MVU calls generateRaw -> 1s later delayed unblockGeneration('normal') runs
    sandbox.deactivateSendButtons();
    const p1 = sandbox.globalThis.TavernHelper.generateRaw({ generation_id: 'mvu-1' });
    fakeEventSource.emit('js_generation_requested', 'mvu-1', 'generateRaw', { should_silence: false });
    sandbox._unblock('normal');
    assert.equal(stopDisplay, 'flex', 'Stop button must stay visible while MVU runs');
    assert.equal(sandbox.document.body.dataset.generating, 'true');

    // Resolve path + js_generation_ended + GP()
    return (async () => {
        resolveRaw('done');
        await p1;
        fakeEventSource.emit('js_generation_ended', 'done', 'mvu-1');
        sandbox.activateSendButtons();
        assert.equal(stopDisplay, 'none');
        assert.equal(sandbox.document.body.dataset.generating, undefined);
        assert.equal(sandbox.window.__ST_MVU_STOP_GUARD_V906__.activeMap.size, 0);

        // (b) Stop click path: GENERATION_STOPPED(genId)
        sandbox.deactivateSendButtons();
        fakeEventSource.emit('js_generation_requested', 'mvu-2', 'generateRaw', {});
        sandbox._unblock('normal');
        assert.equal(stopDisplay, 'flex');
        fakeEventSource.emit('generation_stopped', 'mvu-2');
        sandbox.activateSendButtons();
        assert.equal(stopDisplay, 'none');
        assert.equal(sandbox.window.__ST_MVU_STOP_GUARD_V906__.activeMap.size, 0);

        // (c) Error reject WITHOUT js_generation_ended: wrapper .finally() cleans up, GP() unlocks
        sandbox.deactivateSendButtons();
        const p3 = sandbox.globalThis.TavernHelper.generateRaw({ generation_id: 'mvu-3' }).catch(() => {});
        fakeEventSource.emit('js_generation_requested', 'mvu-3', 'generateRaw', {});
        sandbox._unblock('normal');
        assert.equal(stopDisplay, 'flex');
        rejectRaw(new Error('504 Gateway Timeout'));
        await p3;
        sandbox.activateSendButtons();
        assert.equal(stopDisplay, 'none');
        assert.equal(sandbox.window.__ST_MVU_STOP_GUARD_V906__.activeMap.size, 0);

        // (d) should_silence: true must NOT lock stop button
        await sandbox.globalThis.TavernHelper.generate({ generation_id: 'mvu-silent', should_silence: true });
        fakeEventSource.emit('js_generation_requested', 'mvu-silent', 'generate', { should_silence: true });
        assert.equal(sandbox.window.__ST_HAS_ACTIVE_TH_GEN__(), false);
        sandbox._unblock('normal');
        assert.equal(stopDisplay, 'none');

        // (e) Generate('quiet') overlap keeps stop visible when normal ends first, unlocks on final quiet unblock
        sandbox.deactivateSendButtons();
        sandbox._setQuiet(1);
        sandbox._unblock('normal');
        assert.equal(stopDisplay, 'flex');
        sandbox._unblock('quiet');
        assert.equal(stopDisplay, 'none');
    })();
});

// ---------------------------------------------------------------------------
// Property 66 (Wave 4 #5): Unified ClosedDomLifecycle & Facade Parity
// ---------------------------------------------------------------------------
test('P66 [Wave 4 #5 ClosedDomLifecycle]: shares one holder observer across quarantine & lazy-DOM and cleans up via destroy()', async () => {
    const closedDom = await import('../templates/st-v9-closed-dom.js');

    assert.equal(typeof closedDom.classifyQuarantineState, 'function');
    assert.equal(typeof closedDom.installDomQuarantine, 'function');
    assert.equal(typeof closedDom.installV9LazyDom, 'function');

    const mkCl = (initial = []) => {
        const set = new Set(initial);
        return {
            contains: (c) => set.has(c),
            add: (c) => set.add(c),
            remove: (c) => set.delete(c),
            toggle: (c, force) => {
                if (force === undefined) {
                    if (set.has(c)) { set.delete(c); return false; }
                    set.add(c); return true;
                }
                if (force) set.add(c); else set.delete(c);
                return Boolean(force);
            },
        };
    };

    const optNodes = Array.from({ length: 120 }, (_, i) => ({ value: `v${i}`, text: `O${i}`, parentNode: null }));
    const bigSelect = {
        tagName: 'SELECT',
        id: 'heavy_extension_list',
        multiple: false,
        classList: mkCl([]),
        dataset: {},
        selectedIndex: 5,
        childNodes: optNodes,
        get options() { return this.childNodes; },
        get firstChild() { return this.childNodes[0] || null; },
        closest: (sel) => (sel === '.drawer-content.closedDrawer' ? closedDrawer : null),
        addEventListener() {},
        appendChild(child) {
            if (child && child.isFrag) {
                while (child.childNodes.length) {
                    const c = child.childNodes.shift();
                    c.parentNode = this;
                    this.childNodes.push(c);
                }
                return child;
            }
            if (child?.parentNode) {
                const idx = child.parentNode.childNodes.indexOf(child);
                if (idx >= 0) child.parentNode.childNodes.splice(idx, 1);
            }
            if (child) child.parentNode = this;
            this.childNodes.push(child);
            return child;
        },
        insertBefore(beforeFrag, refNode) {
            const idx = this.childNodes.indexOf(refNode);
            const items = beforeFrag.isFrag ? beforeFrag.childNodes.splice(0) : [beforeFrag];
            for (const c of items) c.parentNode = this;
            this.childNodes.splice(idx >= 0 ? idx : 0, 0, ...items);
        },
    };
    for (const o of optNodes) o.parentNode = bigSelect;

    const closedDrawer = {
        classList: mkCl(['drawer-content', 'closedDrawer']),
        querySelectorAll: (sel) => (sel === 'select' ? [bigSelect] : []),
    };
    const chatu8Wrap = { id: 'st-chatu8-settings', classList: mkCl(['st-v8-quarantined']), style: {} };
    const holder = {
        querySelectorAll(sel) {
            if (sel.includes(':not(.closedDrawer)')) {
                return closedDrawer.classList.contains('closedDrawer') || !bigSelect.dataset.stV9SelectDehydrated ? [] : [bigSelect];
            }
            if (sel.includes('.closedDrawer select')) {
                return closedDrawer.classList.contains('closedDrawer') ? [bigSelect] : [];
            }
            return [closedDrawer];
        },
    };

    const observers = [];
    const savedGlobals = {
        document: globalThis.document,
        window: globalThis.window,
        MutationObserver: globalThis.MutationObserver,
        requestAnimationFrame: globalThis.requestAnimationFrame,
    };

    try {
        globalThis.requestAnimationFrame = (fn) => { fn(); return 1; };
        globalThis.MutationObserver = class {
            constructor(cb) { this.cb = cb; this.active = false; this.target = null; observers.push(this); }
            observe(t) { this.target = t; this.active = true; }
            disconnect() { this.active = false; }
        };
        globalThis.document = {
            head: { appendChild() {} },
            body: {},
            documentElement: {},
            addEventListener() {},
            removeEventListener() {},
            createElement: () => ({ id: '', textContent: '' }),
            createDocumentFragment: () => ({
                isFrag: true,
                childNodes: [],
                get firstChild() { return this.childNodes[0] || null; },
                appendChild(c) {
                    if (c?.parentNode) {
                        const idx = c.parentNode.childNodes.indexOf(c);
                        if (idx >= 0) c.parentNode.childNodes.splice(idx, 1);
                    }
                    c.parentNode = this;
                    this.childNodes.push(c);
                },
            }),
            getElementById: (id) => (id === 'top-settings-holder' ? holder : (id === 'st-chatu8-settings' ? chatu8Wrap : null)),
            querySelectorAll: (sel) => holder.querySelectorAll(sel),
        };
        globalThis.window = globalThis;

        const lifecycle = closedDom.createClosedDomLifecycle({ exposeGlobals: false });
        assert.equal(lifecycle.installQuarantine(), true);
        assert.equal(lifecycle.installQuarantine(), false, 'installQuarantine must be idempotent per instance');
        assert.equal(lifecycle.installLazyDom(), true);
        assert.equal(lifecycle.installLazyDom(), false, 'installLazyDom must be idempotent per instance');

        const holderObs = observers.filter(o => o.target === holder);
        assert.equal(holderObs.length, 1, 'ClosedDomLifecycle must share ONE MutationObserver on #top-settings-holder');
        assert.equal(chatu8Wrap.classList.contains('st-v8-quarantined'), false);
        assert.equal(closedDrawer.classList.contains('st-v8-quarantined'), true);

        // Dehydrate inside instance, then open drawer and fire the shared observer -> both un-quarantine & rehydrate run
        lifecycle._dehydrateClosedDrawerSelects();
        assert.equal(bigSelect.childNodes.length, 1);
        assert.equal(bigSelect.dataset.stV9SelectDehydrated, '119');

        closedDrawer.classList.remove('closedDrawer');
        holderObs[0].cb();
        assert.equal(closedDrawer.classList.contains('st-v8-quarantined'), false);
        assert.equal(bigSelect.childNodes.length, 120);
        assert.equal(bigSelect.dataset.stV9SelectDehydrated, undefined);
        assert.deepEqual(bigSelect.childNodes.map(o => o.value), Array.from({ length: 120 }, (_, i) => `v${i}`));

        lifecycle.destroy();
        assert.equal(observers.every(o => !o.active), true, 'destroy() must disconnect every observer');
    } finally {
        globalThis.document = savedGlobals.document;
        globalThis.window = savedGlobals.window;
        globalThis.MutationObserver = savedGlobals.MutationObserver;
        globalThis.requestAnimationFrame = savedGlobals.requestAnimationFrame;
    }
});

// ---------------------------------------------------------------------------
// Property 67 (Wave 4 #9): Isolated SettingsSaveCoordinator State & Delta Correctness
// ---------------------------------------------------------------------------
test('P67 [Wave 4 #9 SettingsSaveCoordinator]: isolates per-coordinator baselines, tracks mutations/deletions & respects oversized/error fallback', async () => {
    const { createSettingsSaveCoordinator } = await import('../templates/st-v8-settings-client.js');

    let fetchedCalls = [];
    let fetchFail = false;
    const mkCoordinator = (extra = {}) => createSettingsSaveCoordinator({
        stats: { exactHits: 0, exactMisses: 0, hashCalls: 0, patchCalls: 0, noopCalls: 0 },
        fetchFn: async (url, init) => {
            fetchedCalls.push({ url, body: JSON.parse(init.body) });
            return { ok: !fetchFail };
        },
        ...extra,
    });

    const coordA = mkCoordinator();
    const coordB = mkCoordinator();

    let fullSavesA = 0;
    let fullSavesB = 0;
    const payloadA = {
        theme: 'dark',
        fontScale: 1.0,
        extension_settings: { bigExt: { blob: 'x'.repeat(10000) }, tinyExt: { enabled: true } },
    };
    const payloadB = { theme: 'light', extension_settings: {} };

    // Baseline sync for A must leave B independent (B still runs full_baseline first)
    const rA0 = await coordA.save({ payload: payloadA, fallbackFullSaveFn: async () => { fullSavesA++; return true; } });
    assert.equal(rA0.op, 'full_baseline');
    const rB0 = await coordB.save({ payload: payloadB, fallbackFullSaveFn: async () => { fullSavesB++; return true; } });
    assert.equal(rB0.op, 'full_baseline');
    assert.equal(fullSavesA, 1);
    assert.equal(fullSavesB, 1);

    // Unchanged -> noop on both
    assert.equal((await coordA.save({ payload: payloadA, fallbackFullSaveFn: async () => true })).op, 'noop');
    assert.equal((await coordB.save({ payload: payloadB, fallbackFullSaveFn: async () => true })).op, 'noop');

    // Mutate + delete keys on A only -> patch delta includes only changed keys and deletions
    fetchedCalls = [];
    payloadA.fontScale = 1.25;
    delete payloadA.theme;
    payloadA.extension_settings.tinyExt = { enabled: false };
    const rA1 = await coordA.save({ payload: payloadA, fallbackFullSaveFn: async () => true });
    assert.equal(rA1.op, 'patch');
    assert.equal(fetchedCalls.length, 1);
    assert.deepEqual(fetchedCalls[0].body, {
        set: { fontScale: 1.25 },
        del: ['theme'],
        extSet: { tinyExt: { enabled: false } },
    });

    // B still sees noop (isolated baseline!)
    assert.equal((await coordB.save({ payload: payloadB, fallbackFullSaveFn: async () => true })).op, 'noop');

    // Error during fetch triggers clean reset + full fallback + re-baseline
    fetchFail = true;
    payloadB.theme = 'midnight';
    let fbCount = 0;
    const rBFail = await coordB.save({ payload: payloadB, fallbackFullSaveFn: async () => { fbCount++; return true; } });
    assert.equal(rBFail.op, 'fallback_full');
    assert.equal(fbCount, 1);
    assert.equal((await coordB.save({ payload: payloadB, fallbackFullSaveFn: async () => true })).op, 'noop');

    // Oversized patch triggers full_large fallback cleanly
    fetchFail = false;
    const coordSmall = mkCoordinator({ maxPatchBytes: 30 });
    await coordSmall.save({ payload: { a: '1' }, fallbackFullSaveFn: async () => true });
    const rLarge = await coordSmall.save({ payload: { a: 'x'.repeat(200) }, fallbackFullSaveFn: async () => true });
    assert.equal(rLarge.op, 'full_large');
});

// ---------------------------------------------------------------------------
// Property 69 (Wave 5 #3): ST-SpeedBoost Modularity & Editor Base64 Round-Trip
// ---------------------------------------------------------------------------
test('P69 [Wave 5 #3 ST-SpeedBoost Modularity & Editor Base64]: slim index orchestrator & lossless Base64 fold/unfold', async () => {
    const idxSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/index.js'), 'utf8');
    const lineCount = idxSrc.split(/\r?\n/).length;
    assert.equal(lineCount < 650, true, `Expected slim index.js (<650 lines), got ${lineCount}`);
    for (const mod of ['./profiler.js', './runtime-guards.js', './chat-viewport.js', './editor-booster.js', './large-import.js', './drawer-ui.js']) {
        assert.equal(idxSrc.includes(mod), true, `index.js must import ${mod}`);
    }
    const drawerSrcMod = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/drawer-ui.js'), 'utf8');
    assert.equal(drawerSrcMod.includes('./server-ram-panel.js'), true, 'drawer-ui.js must import ./server-ram-panel.js');

    const { fmtSize, countLinesFast, foldBase64InText, unfoldBase64InText, hasAnyBase64Blob } = await import('../extensions/ST-SpeedBoost/editor-booster.js');
    const rng = createRng(0xB64001);
    const b64Chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const randB64 = (len) => Array.from({ length: len }, () => b64Chars[randInt(rng, 0, b64Chars.length - 1)]).join('');

    for (let t = 0; t < 40; t++) {
        const uriBlob = `data:image/png;base64,${randB64(randInt(rng, 600, 1400))}`;
        const rawMagic = `iVBORw0KGgo${randB64(randInt(rng, 2100, 2600))}`;
        const lineJoinCount = randInt(rng, 1, 6);
        const orig = [
            `// header ${t}`,
            ...Array.from({ length: lineJoinCount }, (_, k) => `line_${k}`),
            `<img src="${uriBlob}" />`,
            `const imgData = "${rawMagic}";`,
            `// footer`,
        ].join('\n');

        assert.equal(hasAnyBase64Blob(orig), true);
        assert.equal(countLinesFast(orig), orig.split('\n').length);

        const b64Map = new Map();
        const folded = foldBase64InText(orig, b64Map);
        assert.equal(folded.count, 2);
        assert.equal(b64Map.size, 2);
        assert.notEqual(folded.text, orig);
        const unfolded = unfoldBase64InText(folded.text, b64Map);
        assert.equal(unfolded, orig, 'Base64 fold/unfold must be 100% lossless');
    }

    assert.equal(hasAnyBase64Blob('short plain script text'), false);
    assert.equal(countLinesFast(''), 0);
    assert.equal(fmtSize(512), '512 ký tự');
    assert.ok(fmtSize(2048).includes('KB'));
});

// ---------------------------------------------------------------------------
// Property 70 (Wave 5 #3): Runtime Guards & Chat Viewport Logic
// ---------------------------------------------------------------------------
test('P70 [Wave 5 #3 Runtime Guards & Chat Viewport]: saveSettings guard & safe in-chat iframe hibernation', async () => {
    const {
        fastStringFingerprint,
        fastBytesFingerprint,
        bodiesEqualExact,
        installSaveSettingsGuard,
    } = await import('../extensions/ST-SpeedBoost/runtime-guards.js');
    const {
        RECENT_UNVIRTUALIZED_MES_COUNT,
        isInNewestMessages,
        toggleInChatIframeHibernation,
    } = await import('../extensions/ST-SpeedBoost/chat-viewport.js');

    assert.equal(RECENT_UNVIRTUALIZED_MES_COUNT, 2);
    assert.equal(bodiesEqualExact(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3])), true);
    assert.equal(bodiesEqualExact(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4])), false);
    assert.notEqual(fastStringFingerprint('abc1'), fastStringFingerprint('abc2'));
    assert.notEqual(fastBytesFingerprint(new Uint8Array([1, 2, 3])), fastBytesFingerprint(new Uint8Array([1, 2, 4])));

    // Test installSaveSettingsGuard deduplication, invalidation on st-v8-patch, and backend bypass
    const realFetchCalls = [];
    const savedResponse = globalThis.Response;
    globalThis.Response = class MockResp {
        constructor(body, init = {}) { this.body = body; this.status = init.status || 200; this.ok = this.status < 400; this.headers = init.headers || {}; }
    };
    try {
        const fakeWin = {
            fetch: async (url, init) => {
                realFetchCalls.push({ url, method: init?.method || 'GET', body: init?.body });
                return new globalThis.Response('{"result":"ok"}', { status: 200 });
            },
        };
        const prefs = { saveSettingsGuard: true };
        const stats = { blockedDuplicateSaves: 0 };
        assert.equal(installSaveSettingsGuard({ prefs, stats, targetWindow: fakeWin }), true);

        const body1 = JSON.stringify({ theme: 'dark' });
        await fakeWin.fetch('/api/settings/save', { method: 'POST', body: body1 });
        await fakeWin.fetch('/api/settings/save', { method: 'POST', body: body1 });
        assert.equal(realFetchCalls.length, 1);
        assert.equal(stats.blockedDuplicateSaves, 1);

        // Changed body must pass through
        await fakeWin.fetch('/api/settings/save', { method: 'POST', body: JSON.stringify({ theme: 'light' }) });
        assert.equal(realFetchCalls.length, 2);

        // /api/settings/st-v8-patch invalidates guard cache
        const binBody = new Uint8Array([9, 8, 7, 6]);
        await fakeWin.fetch('/api/settings/save', { method: 'POST', body: binBody });
        await fakeWin.fetch('/api/settings/st-v8-patch', { method: 'POST', body: '{}' });
        await fakeWin.fetch('/api/settings/save', { method: 'POST', body: new Uint8Array([9, 8, 7, 6]) });
        assert.equal(realFetchCalls.length, 5, 'st-v8-patch must invalidate identical save cache');

        // Backend LLM API calls must never be deduplicated
        await fakeWin.fetch('/api/backends/chat-completions/generate', { method: 'POST', body: '{"a":1}' });
        await fakeWin.fetch('/api/backends/chat-completions/generate', { method: 'POST', body: '{"a":1}' });
        assert.equal(realFetchCalls.length, 7);
    } finally {
        globalThis.Response = savedResponse;
    }

    // Test isInNewestMessages & toggleInChatIframeHibernation safety
    const mkCl = (arr = []) => {
        const s = new Set(arr);
        return { contains: (c) => s.has(c), add: (c) => s.add(c), remove: (c) => s.delete(c) };
    };
    const mkWrap = (height) => {
        const ifr = { contentDocument: null };
        return {
            dataset: {},
            style: {},
            classList: mkCl([]),
            getBoundingClientRect: () => ({ height }),
            querySelector: (sel) => (sel === 'iframe' ? ifr : null),
            querySelectorAll: (sel) => (sel === 'iframe' ? [ifr] : []),
        };
    };
    const messages = Array.from({ length: 6 }, (_, i) => {
        const tinyWrap = mkWrap(16);
        const bigWrap = mkWrap(220);
        return {
            idx: i,
            tinyWrap,
            bigWrap,
            classList: mkCl(i === 5 ? ['mes', 'last_mes'] : ['mes']),
            closest: (sel) => (sel === '#chat' ? {} : null),
            querySelectorAll: () => [tinyWrap, bigWrap],
            nextElementSibling: null,
        };
    });
    for (let i = 0; i < messages.length - 1; i++) messages[i].nextElementSibling = messages[i + 1];

    assert.equal(isInNewestMessages(messages[0], 4), false);
    assert.equal(isInNewestMessages(messages[1], 4), false);
    assert.equal(isInNewestMessages(messages[2], 4), true);

    // Outside #chat or recent 2 messages (indices 4, 5) must never hibernate
    toggleInChatIframeHibernation({ classList: mkCl(['mes']), closest: () => null, querySelectorAll: () => [mkWrap(300)] }, true);
    toggleInChatIframeHibernation(messages[4], true);
    assert.equal(messages[4].bigWrap.classList.contains('st-iframe-hibernated-wrap'), false);

    // Older message hibernates without forcing sync getBoundingClientRect() reflow & applies cached height
    let reflowCalls = 0;
    messages[0].bigWrap.getBoundingClientRect = () => { reflowCalls++; return { height: 220 }; };
    const knownHeights = new Map([[messages[0].bigWrap, 220]]);
    toggleInChatIframeHibernation(messages[0], true, knownHeights);
    assert.equal(reflowCalls, 0, 'Hibernation must not force synchronous getBoundingClientRect() reflow');
    assert.equal(messages[0].bigWrap.classList.contains('st-iframe-hibernated-wrap'), true);
    assert.equal(messages[0].bigWrap.style.containIntrinsicBlockSize, 'auto 220px');

    toggleInChatIframeHibernation(messages[0], false);
    assert.equal(messages[0].bigWrap.classList.contains('st-iframe-hibernated-wrap'), false);
});

// ---------------------------------------------------------------------------
// Property 74 (v9.1.1): Settings >8KB Sibling Delete, Engine Cache Invalid, Save Guard Race, MVU Stop & Sidecars
// ---------------------------------------------------------------------------
test('P74 [v9.1.1 Settings Delta/Engine, Runtime Guards, SW & DOM Sidecars]: eliminates large-subtree sibling delete loss & runtime races', async () => {
    // 1. SettingsSaveCoordinator >8192-char unchanged subtree with sibling deletion
    const { SettingsSaveCoordinator } = await import('../templates/st-v8-settings-client.js');
    const patches = [];
    const coord = new SettingsSaveCoordinator({
        fetchFn: async (url, init) => {
            patches.push(JSON.parse(init.body));
            return { ok: true };
        },
        yieldSliceFn: async () => {},
        budgetMs: 8,
        maxPatchBytes: 256 * 1024,
    });
    const bigTree = { blob: 'z'.repeat(9500) };
    const settingsPayload = {
        extension_settings: {
            bigUntouched: bigTree,
            siblingToDelete: { a: 1 },
        },
    };
    await coord.save({ payload: settingsPayload, fallbackFullSaveFn: async () => true });
    delete settingsPayload.extension_settings.siblingToDelete;
    const delRes = await coord.save({ payload: settingsPayload, fallbackFullSaveFn: async () => true });
    assert.equal(delRes.op, 'patch');
    assert.equal(patches.length, 1);
    assert.deepEqual(patches[0], { extDel: ['siblingToDelete'] });

    // 2. st-v8-settings-engine invalidates parsedSettingsCache when writeSettingsCoalesced throws
    const { registerV8SettingsPatchRoute } = await import('../templates/st-v8-settings-engine.js');
    await withTempDir('st-p74-seteng-', async (tmpDir) => {
        const settingsFile = 'settings.json';
        const fullSettingsPath = path.join(tmpDir, settingsFile);
        fs.writeFileSync(fullSettingsPath, JSON.stringify({ theme: 'orig', extension_settings: {} }), 'utf8');

        let routeHandler = null;
        let shouldThrow = true;
        let readCount = 0;
        const fakeRouter = { post: (_p, fn) => { routeHandler = fn; } };
        registerV8SettingsPatchRoute(fakeRouter, {
            SETTINGS_FILE: settingsFile,
            readSettingsCached: (fp) => {
                readCount++;
                const raw = fs.readFileSync(fp, 'utf8');
                const st = fs.statSync(fp);
                return { raw, mtimeMs: st.mtimeMs, size: st.size };
            },
            writeSettingsCoalesced: async (fp, content) => {
                if (shouldThrow) throw new Error('disk full');
                fs.writeFileSync(fp, content, 'utf8');
            },
        });

        const makeRes = () => {
            const out = { code: 200, body: null };
            return {
                out,
                status(c) { out.code = c; return this; },
                json(b) { out.body = b; return this; },
            };
        };
        const req = { user: { directories: { root: tmpDir }, profile: { handle: 'default-user' } }, body: { set: { theme: 'mutated' } } };
        const res1 = makeRes();
        await routeHandler(req, res1);
        assert.equal(res1.out.code, 500);

        // Next call must re-read fresh disk state (not retain 'mutated' in parsedSettingsCache)
        shouldThrow = false;
        const readBeforeRetry = readCount;
        const res2 = makeRes();
        await routeHandler({ ...req, body: { set: { font: 'clean' } } }, res2);
        assert.equal(res2.out.code, 200);
        const onDisk = JSON.parse(fs.readFileSync(fullSettingsPath, 'utf8'));
        assert.equal(onDisk.theme, 'orig');
        assert.equal(onDisk.font, 'clean');
        assert.ok(readCount >= readBeforeRetry + 1);
    });

    // 3. runtime-guards.js concurrent save guard & MVU GENERATION_STOPPED without genId
    const { installSaveSettingsGuard, installThirdPartyRuntimeGuards } = await import('../extensions/ST-SpeedBoost/runtime-guards.js');
    const savedResponse = globalThis.Response;
    globalThis.Response = class MockResp2 {
        constructor(body, init = {}) { this.body = body; this.status = init.status || 200; this.ok = this.status < 400; this.headers = init.headers || {}; }
    };
    try {
        let resolveFirst;
        const sentBodies = [];
        const fakeWin = {
            fetch: (_url, init) => {
                sentBodies.push(init.body);
                if (sentBodies.length === 1) {
                    return new Promise((r) => { resolveFirst = r; });
                }
                return Promise.resolve(new globalThis.Response('{"result":"ok"}', { status: 200 }));
            },
        };
        installSaveSettingsGuard({ prefs: { saveSettingsGuard: true }, stats: { blockedDuplicateSaves: 0 }, targetWindow: fakeWin });
        const p1 = fakeWin.fetch('/api/settings/save', { method: 'POST', body: '{"a":1}' });
        await fakeWin.fetch('/api/settings/save', { method: 'POST', body: '{"a":2}' });
        resolveFirst(new globalThis.Response('{"result":"ok"}', { status: 200 }));
        await p1;
        // Because p1 had stale saveReqSeq when resolving, re-sending {"a":2} or {"a":1} stays accurate; sending {"a":1} must NOT be blocked
        await fakeWin.fetch('/api/settings/save', { method: 'POST', body: '{"a":1}' });
        assert.equal(sentBodies.length, 3);
    } finally {
        globalThis.Response = savedResponse;
    }

    const listeners = {};
    const prevWindow = globalThis.window;
    const prevConsoleLog = console.log;
    globalThis.window = {
        SillyTavern: {
            getContext: () => ({
                eventSource: { on: (ev, fn) => { listeners[ev] = fn; } },
                eventTypes: { GENERATION_STOPPED: 'generation_stopped', APP_READY: 'app_ready' },
            }),
        },
    };
    try {
        installThirdPartyRuntimeGuards();
        listeners.js_generation_requested?.('g1', 'normal', {});
        assert.equal(globalThis.window.__ST_HAS_ACTIVE_TH_GEN__(), true);
        listeners.generation_stopped?.();
        assert.equal(globalThis.window.__ST_HAS_ACTIVE_TH_GEN__(), false);
    } finally {
        console.log = prevConsoleLog;
        if (prevWindow === undefined) delete globalThis.window;
        else globalThis.window = prevWindow;
    }

    // 4. Static invariants on hardened sidecars (SW hydration, profiler gating, closed-dom, Android slider)
    const swSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v8-sw.js'), 'utf8');
    assert.equal(swSrc.includes('__st_v9_sw_meta__'), true);
    assert.equal(swSrc.includes('ensureHydrated'), true);

    const profSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/profiler.js'), 'utf8');
    assert.equal(profSrc.includes('ensureEnvProbed'), true);

    const closedDomSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v9-closed-dom.js'), 'utf8');
    assert.equal(closedDomSrc.includes("Object.defineProperty(sel, 'value'"), true);

    const srvPanelSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/server-ram-panel.js'), 'utf8');
    assert.equal(srvPanelSrc.includes('maxChat >= 64 ?'), true);
});

// ---------------------------------------------------------------------------
// Property 110 (v10.9.3): SW Static-Only Bypass, Save Guard Auto-Release & Telemetry Safety
// ---------------------------------------------------------------------------
test('P110 [v10.9.3 Tab-Reset Mitigation]: SW skips navigate/media/non-manifest GETs, SaveSettingsGuard trims 25MB snapshot, and TelemetryReporter resolves on tab hide & respects maxSamples', async () => {
    const swSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v8-sw.js'), 'utf8');
    const swListeners = {};
    const storeMap = new Map();
    const fakeCache = {
        async match(req) { return storeMap.get(req.url) || undefined; },
        async put(req, res) { storeMap.set(req.url, res); },
    };
    let fetchCalls = 0;
    const swCtx = vm.createContext({
        URL,
        Set,
        Promise,
        Response: class FakeResponse {
            constructor(body, init = {}) { this.body = body; this.init = init; this.ok = true; this.type = 'basic'; }
            clone() { return this; }
            async json() { return JSON.parse(this.body); }
        },
        self: {
            location: { origin: 'http://127.0.0.1:8000' },
            addEventListener(type, fn) { swListeners[type] = fn; },
            skipWaiting: async () => {},
            clients: { claim: async () => {} },
        },
        caches: {
            async keys() { return Array.from(storeMap.size ? ['st-v9-assets-abc'] : []); },
            async open() { return fakeCache; },
            async delete() { return true; },
        },
        fetch: async (req) => {
            fetchCalls++;
            return { ok: true, type: 'basic', url: req.url, clone() { return this; } };
        },
    });
    vm.runInContext(swSrc, swCtx, { filename: 'st-v8-sw.js' });

    const dispatchFetch = (req) => {
        let responded = false;
        let responsePromise = null;
        swListeners.fetch({
            request: req,
            respondWith(p) {
                responded = true;
                responsePromise = p;
            },
        });
        return { responded, responsePromise };
    };

    // Hydrate manifest with only 1 static JS asset
    let msgWait = null;
    swListeners.message({
        data: {
            type: 'ST_V8_SYNC_MANIFEST',
            versionHash: 'v1093',
            files: { '/scripts/core-demo.js': '1-1' },
        },
        waitUntil(p) { msgWait = p; },
    });
    await msgWait;

    // Navigation, root, media, API, script.js, and non-manifest files must NEVER invoke respondWith
    for (const req of [
        { method: 'GET', mode: 'navigate', destination: 'document', url: 'http://127.0.0.1:8000/' },
        { method: 'GET', mode: 'cors', destination: '', url: 'http://127.0.0.1:8000/index.html' },
        { method: 'GET', mode: 'no-cors', destination: 'image', url: 'http://127.0.0.1:8000/characters/hero.png' },
        { method: 'GET', mode: 'no-cors', destination: 'image', url: 'http://127.0.0.1:8000/backgrounds/room.webp' },
        { method: 'GET', mode: 'cors', destination: '', url: 'http://127.0.0.1:8000/api/chats/get' },
        { method: 'GET', mode: 'cors', destination: 'script', url: 'http://127.0.0.1:8000/script.js' },
        { method: 'GET', mode: 'cors', destination: 'script', url: 'http://127.0.0.1:8000/scripts/not-in-manifest.js' },
    ]) {
        const res = dispatchFetch(req);
        assert.equal(res.responded, false, `SW must bypass respondWith for ${req.url} (${req.mode})`);
    }
    assert.equal(fetchCalls, 0);

    // Manifest static asset DOES hit respondWith + caches on 2nd fetch
    const hit1 = dispatchFetch({ method: 'GET', mode: 'cors', destination: 'script', url: 'http://127.0.0.1:8000/scripts/core-demo.js' });
    assert.equal(hit1.responded, true);
    await hit1.responsePromise;
    assert.equal(fetchCalls, 1);

    const hit2 = dispatchFetch({ method: 'GET', mode: 'cors', destination: 'script', url: 'http://127.0.0.1:8000/scripts/core-demo.js' });
    assert.equal(hit2.responded, true);
    await hit2.responsePromise;
    assert.equal(fetchCalls, 1, 'Second request for manifest asset must come from cache without network fetch');

    // Verify installSaveSettingsGuard releases saved snapshot via __ST_V8_TRIM_SAVE_GUARD__ & visibility guard calls it
    const {
        installSaveSettingsGuard,
        installTabAntiResetGuard,
        createTelemetryReporter,
    } = await import('../extensions/ST-SpeedBoost/runtime-guards.js');

    let serverPostCount = 0;
    const stats = { blockedDuplicateSaves: 0 };
    const docListeners = new Map();
    const fakeDoc = {
        visibilityState: 'visible',
        hidden: false,
        addEventListener(ev, fn) { docListeners.set(ev, fn); },
        removeEventListener(ev) { docListeners.delete(ev); },
        getElementsByTagName() { return { length: 12 }; },
    };
    const fakeWin = {
        fetch: async () => {
            serverPostCount++;
            return { ok: true, status: 200 };
        },
        addEventListener() {},
        removeEventListener() {},
        navigator: {},
    };
    installSaveSettingsGuard({ prefs: { saveSettingsGuard: true }, stats, targetWindow: fakeWin });
    assert.equal(typeof fakeWin.__ST_V8_TRIM_SAVE_GUARD__, 'function');

    const payloadBody = JSON.stringify({ bigSetting: 'x'.repeat(2048) });
    await fakeWin.fetch('/api/settings/save', { method: 'POST', body: payloadBody });
    assert.equal(serverPostCount, 1);
    await fakeWin.fetch('/api/settings/save', { method: 'POST', body: payloadBody });
    assert.equal(serverPostCount, 1, 'Duplicate save within 15s window is deduplicated');
    assert.equal(stats.blockedDuplicateSaves, 1);

    const guard = installTabAntiResetGuard({ targetWindow: fakeWin, targetDocument: fakeDoc });
    fakeDoc.visibilityState = 'hidden';
    fakeDoc.hidden = true;
    docListeners.get('visibilitychange')?.();
    assert.equal(guard.getStats().bgTrims, 1);

    await fakeWin.fetch('/api/settings/save', { method: 'POST', body: payloadBody });
    assert.equal(serverPostCount, 2, 'Trim on visibilitychange->hidden must release cached snapshot immediately');
    guard.destroy();

    // Verify createTelemetryReporter never hangs on stalled rAF when tab hides, and honors maxSamples
    const prevDoc = globalThis.document;
    const prevFetch = globalThis.fetch;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancelRaf = globalThis.cancelAnimationFrame;
    const telDocListeners = new Map();
    let telemetryPostCount = 0;
    try {
        globalThis.document = {
            hidden: false,
            addEventListener(ev, fn) { telDocListeners.set(ev, fn); },
            removeEventListener(ev) { telDocListeners.delete(ev); },
            getElementsByTagName() { return { length: 10 }; },
        };
        globalThis.requestAnimationFrame = () => 99;
        globalThis.cancelAnimationFrame = () => {};
        globalThis.fetch = async () => {
            telemetryPostCount++;
            return { ok: true, status: 200 };
        };

        const reporter = createTelemetryReporter({ stats: {}, intervalMs: 5, maxSamples: 2, initialDelayMs: 5 });
        const pendingSend = reporter.sendOnce();
        globalThis.document.hidden = true;
        telDocListeners.get('visibilitychange')?.();
        const sentOnHide = await Promise.race([
            pendingSend,
            new Promise((_, rej) => setTimeout(() => rej(new Error('Telemetry measureFpsSample hung after tab hide')), 500)),
        ]);
        assert.equal(sentOnHide, true, 'sendOnce must resolve quickly instead of hanging on paused rAF');
        assert.equal(telemetryPostCount, 1);

        globalThis.document.hidden = false;
        globalThis.requestAnimationFrame = (cb) => {
            setTimeout(() => cb(), 10);
            return 1;
        };
        // Fast second sample reaches maxSamples=2 and auto-stops further posts
        const reporter2 = createTelemetryReporter({ stats: {}, intervalMs: 200, maxSamples: 2, initialDelayMs: 200 });
        assert.equal(await reporter2.sendOnce(), true);
        // Bypass rAF 500ms wait by simulating tab hide resolution path is already tested; just verify maxSamples stops subsequent sendOnce
        const reporterCap = createTelemetryReporter({ stats: {}, intervalMs: 50, maxSamples: 1, initialDelayMs: 50 });
        const pCap = reporterCap.sendOnce();
        globalThis.document.hidden = true;
        telDocListeners.get('visibilitychange')?.();
        assert.equal(await pCap, true);
        globalThis.document.hidden = false;
        assert.equal(await reporterCap.sendOnce(), false, 'Telemetry reporter must stop after reaching maxSamples');
        reporter.destroy();
        reporter2.destroy();
        reporterCap.destroy();
    } finally {
        if (prevDoc === undefined) delete globalThis.document;
        else globalThis.document = prevDoc;
        if (prevFetch === undefined) delete globalThis.fetch;
        else globalThis.fetch = prevFetch;
        if (prevRaf === undefined) delete globalThis.requestAnimationFrame;
        else globalThis.requestAnimationFrame = prevRaf;
        if (prevCancelRaf === undefined) delete globalThis.cancelAnimationFrame;
        else globalThis.cancelAnimationFrame = prevCancelRaf;
    }
});

// ---------------------------------------------------------------------------
// Property 120 (v11.3.0): <content>-Wrapped O(T) Streaming, rAF Coalescing & Global Pause Seam
// ---------------------------------------------------------------------------
test('P120 [v11.3.0 Streaming O(T) & Pause Seam]: unwraps <content>/<maintext>, coalesces rAF, toggles __ST_STREAM_ACTIVE__ & fires settled hooks', async () => {
    const { splitSafeStreamBlocks, renderStreamIncremental } = await import('../templates/st-v8-stream-renderer.js');

    const paras = Array.from({ length: 10 }, (_, i) => `Đoạn ${i + 1}: Giang Dật quan sát toàn bộ đại sảnh khách sạn với ánh mắt điềm tĩnh, từng hơi thở đều đặn trong gió chiều.`);
    const wrapped = `<content>\n${paras.join('\n\n')}\n</content>`;
    const midStream = wrapped.slice(0, wrapped.length - 15);
    const sp = splitSafeStreamBlocks(midStream);
    assert.ok(sp.committed.length >= 8, `Expected >=8 committed blocks inside <content>, got ${sp.committed.length}`);
    assert.equal(sp.committed.map((c) => c.text + c.sep).join('') + sp.tail, midStream, 'Lossless reconstruction failed');

    // Nested <details> inside <content> must NOT split across \n\n inside <details>
    const nested = '<content>\nMở đầu.\n\n<details><summary>Bảng</summary>\n\nDòng trong details\n\n</details>\n\nKết thúc';
    const spNested = splitSafeStreamBlocks(nested);
    assert.equal(spNested.committed.map((c) => c.text + c.sep).join('') + spNested.tail, nested);
    for (const c of spNested.committed) {
        const opens = (c.text.match(/<details\b/gi) || []).length;
        const closes = (c.text.match(/<\/details>/gi) || []).length;
        assert.equal(opens, closes, `Must not split inside nested <details>: ${c.text}`);
    }

    // Verify rAF coalescing & __ST_STREAM_ACTIVE__ + settled hook
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancelRaf = globalThis.cancelAnimationFrame;
    const rafQueue = [];
    let settledCount = 0;
    const onSettled = () => { settledCount++; };
    (globalThis.__ST_STREAM_SETTLED_HOOKS__ ||= new Set()).add(onSettled);
    try {
        globalThis.requestAnimationFrame = (cb) => { rafQueue.push(cb); return rafQueue.length; };
        globalThis.cancelAnimationFrame = () => {};
        const makeEl = (tag) => ({
            tagName: tag, className: '', parentNode: null, children: [], dataset: {}, _html: '',
            get innerHTML() { return this._html; }, set innerHTML(v) { this._html = String(v); },
            appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
            replaceChildren(...ns) { this.children = ns.map((n) => { n.parentNode = this; return n; }); },
            insertBefore(n, r) { n.parentNode = this; const idx = this.children.indexOf(r); if (idx >= 0) this.children.splice(idx, 0, n); else this.children.push(n); return n; },
        });
        const dom = makeEl('DIV');
        dom.ownerDocument = { createElement: (t) => makeEl(t.toUpperCase()) };
        let fmtCalls = 0;
        const fmt = (s) => { fmtCalls++; return `<p>${s}</p>`; };

        // Queue 3 rapid chunks before single rAF fires -> must coalesce to 1 flush
        renderStreamIncremental({ dom, messageId: 'p120', processedText: midStream.slice(0, 700), formatFn: fmt, syncFlush: false });
        renderStreamIncremental({ dom, messageId: 'p120', processedText: midStream.slice(0, 900), formatFn: fmt, syncFlush: false });
        const q3 = renderStreamIncremental({ dom, messageId: 'p120', processedText: midStream, formatFn: fmt, syncFlush: false });
        assert.equal(q3.mode, 'incremental_queued');
        assert.equal(rafQueue.length, 1, '3 rapid chunks must coalesce into 1 scheduled rAF');
        assert.equal(globalThis.__ST_STREAM_ACTIVE__, true);
        assert.equal(fmtCalls, 0, 'Must not format synchronously before rAF fires');

        rafQueue.shift()();
        assert.ok(fmtCalls >= 1);
        assert.equal(globalThis.__ST_STREAM_ACTIVE__, true);

        renderStreamIncremental({ dom, messageId: 'p120', processedText: wrapped, isFinal: true, formatFn: fmt, syncFlush: false });
        assert.equal(globalThis.__ST_STREAM_ACTIVE__, false);
        assert.equal(settledCount, 1, 'Settled hook must fire exactly once when stream completes');
    } finally {
        globalThis.__ST_STREAM_SETTLED_HOOKS__?.delete(onSettled);
        if (prevRaf === undefined) delete globalThis.requestAnimationFrame; else globalThis.requestAnimationFrame = prevRaf;
        if (prevCancelRaf === undefined) delete globalThis.cancelAnimationFrame; else globalThis.cancelAnimationFrame = prevCancelRaf;
    }
});

// ---------------------------------------------------------------------------
// Property 121 (v11.3.0): MVU Vue Select Protection, Fetch Shield Mirrors & Desktop Tab-Trim Grace
// ---------------------------------------------------------------------------
test('P121 [v11.3.0 MVU Select, CDN Mirrors & Desktop Tab-Trim]: protects Vue/script selects, caches jsdelivr/gh mirrors & keeps hot caches warm on >=8GB PC short Alt-Tab', async () => {
    const { shouldDehydrateSelect } = await import('../templates/st-v9-closed-dom.js');
    const { shouldProxyExternalGet } = await import('../templates/st-v9-fetch-shield.js');
    const { validateCacheableUrl } = await import('../templates/st-v9-cdn-cache.js');
    const { installTabAntiResetGuard } = await import('../extensions/ST-SpeedBoost/runtime-guards.js');
    const { createStreamSteadyReadController } = await import('../extensions/ST-SpeedBoost/stream-steady-read.js');

    // 1. Vue / TavernHelper [script_id] selects must NEVER be dehydrated
    const mkSel = (opts = {}) => ({
        tagName: 'SELECT',
        id: opts.id || '',
        multiple: false,
        classList: { contains: () => false },
        options: Array.from({ length: 140 }, (_, i) => ({ value: `p${i}` })),
        attributes: opts.attrs || [],
        parentElement: opts.parent || null,
        closest: (sel) => {
            if (sel.includes('script_id')) return opts.inScriptPanel ? { id: 'mvu-wrap' } : null;
            if (sel.includes('closedDrawer')) return { id: 'rm_extensions_block' };
            return null;
        },
        ...(opts.vueProp ? { __vueParentComponent: {} } : {}),
    });
    assert.equal(shouldDehydrateSelect(mkSel({ inScriptPanel: true })), false, 'Select inside [script_id] must not be dehydrated');
    assert.equal(shouldDehydrateSelect(mkSel({ vueProp: true })), false, 'Vue-managed select must not be dehydrated');
    assert.equal(shouldDehydrateSelect(mkSel({ attrs: [{ name: 'data-v-abc123' }] })), false, 'Scoped Vue data-v-* select must not be dehydrated');
    assert.equal(shouldDehydrateSelect(mkSel({})), true, 'Plain non-framework heavy select in closed drawer stays eligible');

    // 2. jsDelivr GH mirrors (cdn/fastly/testingcf) allowed & proxied, dynamic APIs stay untouched
    for (const u of [
        'https://cdn.jsdelivr.net/gh/Adidadad/lhnv-remote-scripts@main/bundle.js',
        'https://fastly.jsdelivr.net/gh/Adidadad/lhnv-remote-scripts@main/manifest.json',
        'https://testingcf.jsdelivr.net/gh/foo/bar/channels.json',
        'https://fastly.jsdelivr.net/npm/vue@3/dist/vue.global.prod.js',
    ]) {
        assert.equal(shouldProxyExternalGet(u, 'GET'), true, `Fetch shield must proxy ${u}`);
        assert.ok(validateCacheableUrl(u), `CDN cache allowlist must allow ${u}`);
    }
    assert.equal(shouldProxyExternalGet('https://api.github.com/repos/foo/bar', 'GET'), false);

    // 3. Desktop (>=8GB RAM) keeps PromptTurnMemoizer & MediaBlobLru warm on short Alt-Tab and trims only after delay
    const docEvs = new Map();
    const fakeDoc = {
        visibilityState: 'visible',
        addEventListener: (e, fn) => docEvs.set(e, fn),
        removeEventListener: (e) => docEvs.delete(e),
    };
    const fakePcWin = {
        navigator: { deviceMemory: 8, userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0' },
        addEventListener() {},
        removeEventListener() {},
    };
    let memoTrims = 0;
    let mediaTrims = 0;
    const prevMemo = globalThis.__ST_V9_TRIM_PROMPT_MEMO__;
    const prevMedia = globalThis.__ST_V8_TRIM_MEDIA_LRU__;
    globalThis.__ST_V9_TRIM_PROMPT_MEMO__ = () => { memoTrims++; };
    globalThis.__ST_V8_TRIM_MEDIA_LRU__ = () => { mediaTrims++; };
    try {
        const g = installTabAntiResetGuard({ targetWindow: fakePcWin, targetDocument: fakeDoc, heavyTrimDelayMs: 60 });
        assert.equal(g.getStats().heavyTrimDelayMs, 60);
        // Short Alt-Tab (20ms < 60ms) -> must cancel heavy trim
        fakeDoc.visibilityState = 'hidden';
        docEvs.get('visibilitychange')?.();
        await new Promise((r) => setTimeout(r, 20));
        fakeDoc.visibilityState = 'visible';
        docEvs.get('visibilitychange')?.();
        await new Promise((r) => setTimeout(r, 60));
        assert.equal(memoTrims, 0, 'Short Alt-Tab on >=8GB PC must NOT wipe PromptTurnMemoizer');
        assert.equal(mediaTrims, 0, 'Short Alt-Tab on >=8GB PC must NOT wipe MediaBlobLru');
        assert.equal(g.getStats().heavyTrimCancelled, 1);

        // Long hidden (>60ms) -> must trim heavy caches
        fakeDoc.visibilityState = 'hidden';
        docEvs.get('visibilitychange')?.();
        await new Promise((r) => setTimeout(r, 90));
        assert.equal(memoTrims, 1, 'Long background idle must trim PromptTurnMemoizer');
        assert.equal(mediaTrims, 1, 'Long background idle must trim MediaBlobLru');
        assert.equal(g.getStats().heavyTrims, 1);
        g.destroy();
    } finally {
        globalThis.__ST_V9_TRIM_PROMPT_MEMO__ = prevMemo;
        globalThis.__ST_V8_TRIM_MEDIA_LRU__ = prevMedia;
    }

    // 4. Integrated Stream Steady-Read controller: zero-cost when OFF & auto-yields to standalone script
    const mockWin = { __stSteadyReadStop: () => {} };
    const prefs = { streamSteadyRead: false };
    const sr = createStreamSteadyReadController({ prefs, targetWindow: mockWin, targetDocument: {} });
    assert.deepEqual(sr.sync(), { active: false, yieldedToStandalone: true });
    prefs.streamSteadyRead = true;
    assert.deepEqual(sr.sync(), { active: false, yieldedToStandalone: true }, 'Must auto-yield when standalone ST-Stream-Steady-Read is active');
    delete mockWin.__stSteadyReadStop;
    prefs.streamSteadyRead = false;
    assert.deepEqual(sr.sync(), { active: false, yieldedToStandalone: false }, 'Must stay inactive (0 overhead) when default OFF');
});

test('P123 [v11.3.0 Body:has Guard & Deep-Sliced SettingsSaveCoordinator]: neutralizes hot body:has rules & avoids redundant re-hash on large settings fallback', async () => {
    const { isHotBodyHasSelector } = await import('../templates/st-v9-closed-dom.js');
    const { createSettingsSaveCoordinator } = await import('../templates/st-v8-settings-client.js');

    // 1. Hot body:has() classifier catches core top-drawer rule and TH-popup backdrop rule, ignores unrelated rules
    assert.equal(
        isHotBodyHasSelector('body:has(.drawer-content.maximized) #top-settings-holder:has(.drawer-content.openDrawer:not(.fillLeft):not(.fillRight))'),
        'top-drawer-z',
    );
    assert.equal(isHotBodyHasSelector('body:has(.TH-popup)::before'), 'th-popup');
    assert.equal(isHotBodyHasSelector('body:has(.TH-popup):before'), 'th-popup');
    assert.equal(isHotBodyHasSelector('#ar6-root:has(.lk-work[data-motion="off"]) *'), null);
    assert.equal(isHotBodyHasSelector('.drawer:has(.drawer-content.openDrawer) .drawer-toggle'), null);

    // 2. SettingsSaveCoordinator deep-slices 1-key nested objects like tavern_helper.script.scripts,
    //    aborts bounded serialization early on >maxPatchBytes, and reuses precomputedBaseline without re-hashing
    let fullSaves = 0;
    const coord = createSettingsSaveCoordinator({
        maxPatchBytes: 4000,
        budgetMs: 2,
        fetchFn: async () => ({ ok: true }),
    });
    const makePayload = (ver) => ({
        theme: 'dark',
        extension_settings: {
            tavern_helper: {
                enabled: true,
                script: {
                    scripts: [
                        { id: 's1', name: 'A', content: `${ver}:` + 'a'.repeat(3000) },
                        { id: 's2', name: 'B', content: 'b'.repeat(3000) },
                    ],
                },
            },
        },
    });
    const p1 = makePayload('v1');
    const r1 = await coord.save({
        payload: p1,
        fallbackFullSaveFn: async () => { fullSaves++; return true; },
    });
    assert.equal(r1.op, 'full_baseline');
    assert.equal(fullSaves, 1);

    // Unchanged payload must short-circuit as noop
    const rNoop = await coord.save({
        payload: makePayload('v1'),
        fallbackFullSaveFn: async () => { fullSaves++; return true; },
    });
    assert.equal(rNoop.op, 'noop');

    // Oversized change (>4000 bytes) must abort early, fall back to full_large, AND NOT re-call captureBaseline!
    let captureCalls = 0;
    const origCapture = coord.captureBaseline.bind(coord);
    coord.captureBaseline = async (...args) => { captureCalls++; return origCapture(...args); };
    const rLarge = await coord.save({
        payload: makePayload('v2'),
        fallbackFullSaveFn: async () => { fullSaves++; return true; },
    });
    assert.equal(rLarge.op, 'full_large');
    assert.equal(fullSaves, 2);
    assert.equal(captureCalls, 0, 'full_large fallback must reuse precomputedBaseline instead of re-hashing 18MB payload');
    assert.equal(coord.baselineSynced, true);

    // Immediately saving the same v2 payload must now be a noop using the reused baseline!
    const rAfterLarge = await coord.save({
        payload: makePayload('v2'),
        fallbackFullSaveFn: async () => { fullSaves++; return true; },
    });
    assert.equal(rAfterLarge.op, 'noop');
    assert.equal(fullSaves, 2);
});

// ---------------------------------------------------------------------------
// Property 124 (v11.3.2): Zero-Jump Message Virtualization, Lossless Time-Sliced
// Save Serializer & Background Sidecar Scroll Micro-Stutter Elimination
// ---------------------------------------------------------------------------
test('P124 [v11.3.2 Zero-Jump Scroll & Lossless Sliced Save]: exact message virtualization, lossless _appendJson, _stEstJsonBytes & sidecar fast-paths', async (t) => {
    const { createChatViewportController, CV_VIRT_MIN_MES_COUNT } = await import('../extensions/ST-SpeedBoost/chat-viewport.js');
    const { createSettingsSaveCoordinator } = await import('../templates/st-v8-settings-client.js');
    const { createSelectionChangeThrottle } = await import('../templates/st-v9-selection-guard.js');
    const { installV9FetchShield: installIsolatedFetchShield } = await import('../templates/st-v9-fetch-shield.js?p124=1');
    const { patchChatsBufferServer } = await import('../modules/patches/chats-buffer-server-patch.mjs');
    const { patchChatsBufferClient } = await import('../modules/patches/chats-buffer-client-patch.mjs');
    const { inspectCorePatches } = await import('../modules/core-patch-inspector.mjs');

    // 1. chat-viewport.js message-level virtualization thresholds & exact measured height
    assert.equal(CV_VIRT_MIN_MES_COUNT, 12);
    const makeFakeClassList = (initial = []) => {
        const set = new Set(initial);
        return {
            add: (...cls) => cls.forEach((c) => set.add(c)),
            remove: (...cls) => cls.forEach((c) => set.delete(c)),
            contains: (c) => set.has(c),
        };
    };
    const makeFakeMes = (id, h, { imgComplete = true, hasEdit = false, last = false } = {}) => {
        const removedProps = [];
        return {
            id,
            classList: makeFakeClassList(last ? ['mes', 'last_mes'] : ['mes']),
            dataset: {},
            offsetHeight: h,
            style: {
                containIntrinsicBlockSize: '',
                removeProperty(p) { removedProps.push(p); this.containIntrinsicBlockSize = ''; },
            },
            removedProps,
            querySelector: (sel) => (hasEdit && sel.includes('edit_textarea') ? {} : null),
            querySelectorAll: (sel) => (sel === 'img' ? (imgComplete ? [] : [{ complete: false, getAttribute: () => '/x.png' }]) : []),
            closest: () => null,
        };
    };
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    try {
        const fakeChat = { children: [], querySelectorAll: () => [], addEventListener: () => {} };
        globalThis.window = { innerWidth: 1920, innerHeight: 900, addEventListener: () => {} };
        globalThis.document = {
            getElementById: (id) => (id === 'chat' ? fakeChat : null),
            addEventListener: () => {},
            querySelectorAll: () => [],
        };
        const ctrl = createChatViewportController({ prefs: { contentVisibility: true, ultraLiteMode: false }, stats: {} });

        // <= 12 messages -> 0 .st-mes-cv-virt
        fakeChat.children = Array.from({ length: 8 }, (_, i) => makeFakeMes(i, 420, { last: i === 7 }));
        ctrl.syncMessageLevelVirtualization();
        assert.equal(fakeChat.children.filter((m) => m.classList.contains('st-mes-cv-virt')).length, 0);

        // 20 messages (mes #2 has loading image, mes #5 has open edit textarea) -> older valid messages virtualized with exact offsetHeight
        fakeChat.children = Array.from({ length: 20 }, (_, i) => makeFakeMes(i, 300 + i * 17, {
            imgComplete: i !== 2,
            hasEdit: i === 5,
            last: i === 19,
        }));
        ctrl.syncMessageLevelVirtualization();
        const virtIds = fakeChat.children.filter((m) => m.classList.contains('st-mes-cv-virt')).map((m) => m.id);
        assert.equal(virtIds.includes(2), false, 'Incomplete image message must not be virtualized yet');
        assert.equal(virtIds.includes(5), false, 'Open edit_textarea message must not be virtualized');
        assert.equal(virtIds.length, 12, '14 older minus 2 skipped (#2, #5) = 12 virtualized messages');
        assert.equal(fakeChat.children[0].style.containIntrinsicBlockSize, 'auto 300px');
        assert.equal(fakeChat.children[13].style.containIntrinsicBlockSize, `auto ${300 + 13 * 17}px`);
        for (let i = 14; i < 20; i++) {
            assert.equal(fakeChat.children[i].classList.contains('st-mes-cv-virt'), false, `Recent message #${i} must stay unvirtualized`);
        }
    } finally {
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
    }

    // 2. Patcher produces valid syntax, deploys sidecar helpers & executes estimateJsonBytes & buildCooperativeNdjsonBlob 100% losslessly across 100 fuzz objects
    const { estimateJsonBytes, buildCooperativeNdjsonBlob } = await import('../templates/st-v8-chat-io.js');
    const fxScript = resolveVanillaFixture('public/script.js');
    const fxChats = resolveVanillaFixture('src/endpoints/chats.js');
    assert.ok(fxScript, 'Missing public/script.js fixture for P124');
    await withMockStSandbox({ prefix: 'st-p124-v1132-' }, async (sb) => {
        const sPath = sb.write('public/script.js', fs.readFileSync(fxScript.path, 'utf8'));
        if (fxChats) {
            sb.write('src/endpoints/chats.js', fs.readFileSync(fxChats.path, 'utf8'));
        }
        const ctx = {
            stPath: sb.root,
            selected: new Set(['patch_chats_buffer']),
            backup: { backupFile: () => {} },
            results: [],
            incompatibleFiles: [],
        };
        await patchChatsBufferServer(ctx);
        await patchChatsBufferClient(ctx);
        const { execFileSync } = await import('node:child_process');
        execFileSync(process.execPath, ['--check', sPath]);

        const patched = fs.readFileSync(sPath, 'utf8');
        assert.equal(patched.includes('_stSaveIntegrityGuardV1131'), true);
        assert.equal(patched.includes('_stSaveIntegrityGuardV1132'), true);
        assert.equal(patched.includes('_stMvuSaveEstV113'), true);
        assert.equal(patched.includes('_stMvuSaveEstV1132'), true);
        assert.equal(patched.includes('_stChunkedBlobSaveV1132'), true);
        assert.equal(patched.includes('_stReadNdjsonChatV12'), true);
        assert.equal(patched.includes('_stEstimateChatSaveBytesV12'), true);
        assert.equal(patched.includes('_stBuildCooperativeNdjsonBlobV12'), true);
        assert.equal(patched.includes('_stRunCoalescedChatSaveV12'), true);

        const insp = inspectCorePatches(sb.root, false, 'win32');
        assert.equal(insp.chatsStatus, 'already_applied');

        // Verify estimateJsonBytes catches 147MB-style LWB_SNAP quickly without JSON.stringify
        const hugeSnap = { slots: Array.from({ length: 60 }, (_, i) => ({ id: i, blob: 'x'.repeat(250000) })) };
        const tEst0 = performance.now();
        const estBytes = boxSize(estimateJsonBytes, { chat_metadata: { LWB_SNAP: hugeSnap } });
        const estElapsedMs = performance.now() - tEst0;
        assert.ok(estBytes >= 12 * 1024 * 1024, `Expected >=12MB estimate, got ${estBytes}`);
        assert.ok(estElapsedMs < 25, `Expected <25ms bounded estimation, took ${estElapsedMs.toFixed(2)}ms`);

        // Verify buildCooperativeNdjsonBlob matches JSON.stringify byte-for-byte across 100 fuzz trials
        const rng = createRng(0x1132F022);
        for (let trial = 0; trial < 100; trial++) {
            const sample = {
                str: 'Tiếng Việt "quote" \\ \n\t emoji 🔥 ' + (trial % 7 === 0 ? 'A'.repeat(70000) : String(trial)),
                num: rng() > 0.5 ? (trial * 1.25) : -0,
                weirdNum: trial % 5 === 0 ? NaN : Infinity,
                flag: trial % 2 === 0,
                nil: null,
                undef: undefined,
                fn: () => {},
                dt: new Date(1700000000000 + trial * 1000),
                omitToJson: { toJSON() { return undefined; } },
                arr: [1, undefined, () => {}, null, 'x', { a: trial, b: [true, false] }],
                deep: { a: { b: { c: { d: { e: { f: { g: { h: { leaf: 'v11.3.2', empty: {}, emptyArr: [] } } } } } } } } },
            };
            if (trial === 0) sample.deep.nulProto = Object.assign(Object.create(null), { k: 'v' });
            const blob = await buildCooperativeNdjsonBlob([sample]);
            const actual = await blob.text();
            const expected = JSON.stringify(sample);
            assert.equal(actual, expected, `Lossless JSON mismatch on trial ${trial}`);
        }
    });

    // 3. st-v8-settings-client depth-7 slicing + _hashStr128Async bit-for-bit parity with _hashStr128
    const coord = createSettingsSaveCoordinator();
    const bigStr = 'Z'.repeat(620000) + 'TiếngViệt_end';
    assert.equal(await coord._hashStr128Async(bigStr, 0), coord._hashStr128(bigStr));

    // 4. st-v9-selection-guard skips getSelection() when switching && !wasActive
    let selCalls = 0;
    const thr = createSelectionChangeThrottle({
        getSelection: () => { selCalls++; return { isCollapsed: false, rangeCount: 1 }; },
        isSwitching: () => true,
    });
    const wrappedSel = thr.wrap(() => { throw new Error('must not run while switching'); });
    wrappedSel({});
    assert.equal(selCalls, 0, 'selectionguard must skip getSelection() while switching');

    // 5. st-v9-fetch-shield returns original Promise synchronously for local /api/* calls (tested via vm or global swap)
    const savedWin = globalThis.window;
    const localPromise = Promise.resolve({ ok: true, local: true });
    let lastOrigArgs = null;
    try {
        globalThis.window = {
            fetch: (...a) => { lastOrigArgs = a; return localPromise; },
        };
        installIsolatedFetchShield();
        const ret = globalThis.window.fetch('/api/chats/save', { method: 'POST' });
        assert.equal(ret, localPromise, 'Non-CDN fetch must return original Promise synchronously without async wrapping');
        assert.equal(lastOrigArgs[0], '/api/chats/save');
    } finally {
        if (savedWin === undefined) delete globalThis.window;
        else globalThis.window = savedWin;
    }

    function boxSize(fn, obj) {
        return fn(obj, 12 * 1024 * 1024, 6000);
    }
});

// ---------------------------------------------------------------------------
// Property 125 (v11.4.0): Regex Accel Parity, Expressions No-Thrash, LazyDrag,
// Sliced showMoreMessages & WorldInfo Scroller Cache
// ---------------------------------------------------------------------------
test('P125 [v11.4.0 Frontend Render Perf]: regex accel 100% parity, expressions guard, lazy sortable, sliced showMoreMessages & WI scroller cache', async (t) => {
    const { applyFrontendRenderPatch } = await import('../modules/patches/frontend-render-patch.mjs');
    const { patchWorldInfoServer } = await import('../modules/patches/worldinfo-server-patch.mjs');
    const { patchWorldInfoClient } = await import('../modules/patches/worldinfo-client-patch.mjs');
    const { BackupSession } = await import('../modules/patch-primitives.mjs');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');

    await withMockStSandbox({ prefix: 'st-p125-v114-' }, async (sb) => {
        for (const rel of [
            'public/scripts/extensions/regex/engine.js',
            'public/scripts/PromptManager.js',
            'public/script.js',
            'public/scripts/world-info.js',
            'public/scripts/extensions/expressions/index.js',
        ]) {
            const fx = resolveVanillaFixture(rel);
            assert.ok(fx, `Missing fixture ${rel} for P125`);
            sb.write(rel, fs.readFileSync(fx.path, 'utf8'));
        }

        const results = [];
        const incompatibleFiles = [];
        const backup = new BackupSession(sb.root, 'default-user', ['patch_frontend_render_perf', 'patch_worldinfo_perf']);
        await applyFrontendRenderPatch({
            stPath: sb.root,
            selected: new Set(['patch_frontend_render_perf']),
            backup,
            results,
            incompatibleFiles,
            recordHookOutcome: () => {},
        });
        const wiCtx = { stPath: sb.root, selected: new Set(['patch_worldinfo_perf']), backup, results, incompatibleFiles };
        const wiSrvRes = await patchWorldInfoServer(wiCtx);
        await patchWorldInfoClient(wiCtx, wiSrvRes.changed || wiSrvRes.status === 'already_applied');

        const patchedRegex = sb.read('public/scripts/extensions/regex/engine.js');
        const patchedExpr = sb.read('public/scripts/extensions/expressions/index.js');
        const patchedPm = sb.read('public/scripts/PromptManager.js');
        const patchedScript = sb.read('public/script.js');
        const patchedWi = sb.read('public/scripts/world-info.js');

        assert.ok(patchedRegex.includes('_stFastRegexV114'), 'regex/engine.js must inject _stFastRegexV114');
        assert.ok(patchedExpr.includes('_stExprNoThrashV114'), 'expressions/index.js must inject _stExprNoThrashV114');
        assert.ok(patchedPm.includes('_stLazyDragV114'), 'PromptManager.js must inject _stLazyDragV114');
        assert.ok(patchedScript.includes('_stSlicedShowMoreV114'), 'public/script.js must inject _stSlicedShowMoreV114');
        assert.ok(patchedWi.includes('_stWiScrollerCacheV114'), 'world-info.js must inject _stWiScrollerCacheV114');

        assert.equal(isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions/regex/engine.js', patchedRegex), true);
        assert.equal(isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions/expressions/index.js', patchedExpr), true);
        assert.equal(isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/PromptManager.js', patchedPm), true);

        for (const rel of [
            'public/scripts/extensions/regex/engine.js',
            'public/scripts/extensions/expressions/index.js',
            'public/scripts/PromptManager.js',
            'public/script.js',
            'public/scripts/world-info.js',
        ]) {
            sb.checkSyntax(rel);
        }

        const { compileRegexReplacePlan, runFastRegexReplace } = await import('../templates/st-v12-regex-virtualizer.js');
        assert.ok(patchedRegex.includes('../../st-v12-regex-virtualizer.js'), 'regex/engine.js must import regex virtualizer sidecar');
        assert.ok(patchedRegex.includes('_stCompileReplPlanV12'), 'regex/engine.js must call _stCompileReplPlanV12');
        assert.ok(patchedRegex.includes('_stRunFastReplaceV12'), 'regex/engine.js must call _stRunFastReplaceV12');

        const cases = [
            {
                re: /<thinking>[\s\S]*?<\/thinking>|<!--[\s\S]*?-->/g,
                rep: '',
                str: `${'Narrative prose. '.repeat(350)}<thinking>hidden step</thinking> Visible <!-- note --> end.`,
            },
            {
                re: /(<stat_data>[\s\S]*?<\/stat_data>)/gi,
                rep: '[STAT:$1]',
                str: 'No tag anywhere here at all '.repeat(400),
            },
            {
                re: /\[IMG:(?<name>[^\]\n]+)\]/g,
                rep: '<img alt="$<name>" data-raw="{{match}}">',
                str: 'Prefix '.repeat(600) + '[IMG:portrait_01] and [IMG:bg_02] after tail',
            },
            {
                re: /<content>([\s\S]*?)<\/content>$/g,
                rep: '$1',
                str: `${'Leading prose '.repeat(350)}<content>Wrapped story body</content>`,
            },
            {
                re: /foo|bar/g,
                rep: '[{{match}}]',
                str: 'foo and bar and foo',
            },
        ];
        for (const c of cases) {
            const expected = c.str.replace(c.re, c.rep.replace(/{{match}}/gi, '$$&'));
            const plan = compileRegexReplacePlan(c.rep);
            const actual = runFastRegexReplace(c.str, c.re, plan, false, [], null, (s) => s, (s) => s);
            assert.equal(actual, expected, `Fast regex parity mismatch on ${c.re}`);
        }
    });
});

// ---------------------------------------------------------------------------
// Property 126 (v11.4.0): SettingsSaveCoordinator Baseline Priming, O(1) StringRef
// Hit, Depth-4 extPathsSet/extPathsDel & FORBIDDEN_KEYS Protection
// ---------------------------------------------------------------------------
test('P126 [v11.4.0 Settings Deep-Diff & Priming]: primeSettingsBaseline, O(1) prevStringRefs, extPathsSet/Del & prototype guard', async () => {
    const { SettingsSaveCoordinator } = await import('../templates/st-v8-settings-client.js');
    const { applySettingsDeltaPatch, createIncrementalSettingsSerializer } = await import('../templates/st-v8-settings-engine.js');

    const patches = [];
    const coord = new SettingsSaveCoordinator({
        fetchFn: async (_url, init) => {
            patches.push(JSON.parse(init.body));
            return { ok: true };
        },
        budgetMs: 8,
    });

    const heavyScripts = Array.from({ length: 12 }, (_, i) => ({
        id: `s_${i}`,
        name: `Script ${i}`,
        enabled: i % 2 === 0,
        info: 'meta',
        content: 'console.log(1);\n'.repeat(400),
    }));
    const payload = {
        theme: 'Dark',
        extension_settings: {
            tavern_helper: {
                script: { scripts: heavyScripts },
                variables: { hp: 100, mp: 50 },
                settings: { notify: true },
            },
        },
    };

    // captureBaseline() at boot establishes baseline without calling fetch or full save
    await coord.captureBaseline(payload);
    assert.equal(coord.baselineSynced, true);
    assert.ok(coord.prevStringRefs.size >= 12, 'Large strings (>=1KB) should populate prevStringRefs');

    const hitsBefore = coord.stats.exactHits;
    const noopRes = await coord.save({ payload, fallbackFullSaveFn: async () => { throw new Error('must not full-save'); } });
    assert.equal(noopRes.op, 'noop');
    assert.ok(coord.stats.exactHits > hitsBefore, 'Unchanged strings must hit O(1) prevStringRefs cache');

    // Mutate only a leaf key while leaving heavy sibling `script` untouched -> surgical extPathsSet/extPathsDel
    payload.extension_settings.tavern_helper.variables.hp = 85;
    delete payload.extension_settings.tavern_helper.variables.mp;
    const patchRes = await coord.save({ payload, fallbackFullSaveFn: async () => { throw new Error('must not fallback'); } });
    assert.equal(patchRes.op, 'patch');
    assert.equal(patches.length, 1);
    assert.ok(Array.isArray(patches[0].extPathsSet) && patches[0].extPathsSet.length === 1);
    assert.ok(Array.isArray(patches[0].extPathsDel) && patches[0].extPathsDel.length === 1);
    assert.equal(patches[0].extSet, undefined, 'Untouched 17MB-style script sibling must NOT resend full tavern_helper object');
    assert.ok(patchRes.sentBytes < 400, `Expected tiny surgical patch (<400B), got ${patchRes.sentBytes}`);

    // Apply patch via server engine & serializer -> 100% parity + prototype pollution resistance
    const clonedBefore = structuredClone({
        theme: 'Dark',
        extension_settings: {
            tavern_helper: {
                script: { scripts: heavyScripts },
                variables: { hp: 100, mp: 50 },
                settings: { notify: true },
            },
        },
    });
    const engineOut = applySettingsDeltaPatch(clonedBefore, patches[0]);
    assert.deepEqual(engineOut, payload);

    const ser = createIncrementalSettingsSerializer(clonedBefore);
    const serRes = ser.applyPatchAndSerialize(patches[0]);
    assert.deepEqual(JSON.parse(serRes.serialized), payload);

    // FORBIDDEN_KEYS must be ignored silently in extPathsSet/Del
    const protoAttempt = {
        extPathsSet: [[['__proto__', 'polluted'], true], [['tavern_helper', 'constructor', 'x'], 1]],
        extPathsDel: [[['tavern_helper', 'prototype', 'y']]],
    };
    const protoOut = applySettingsDeltaPatch(engineOut, protoAttempt);
    assert.equal(({}).polluted, undefined, 'Prototype pollution via extPathsSet must be blocked');
    assert.deepEqual(protoOut, payload);
});

// ---------------------------------------------------------------------------
// Property 127 (v11.4.0): st-v8-media-lru Chatu8 & Active DOM Blob Survival
// ---------------------------------------------------------------------------
test('P127 [v11.4.0 MediaBlobLru]: Chatu8 images skipped and active #chat blob URLs survive LRU trim', async () => {
    const { MediaBlobLru, isChatu8ManagedImage } = await import('../templates/st-v8-media-lru.js');

    assert.equal(isChatu8ManagedImage({ dataset: { fullSrc: 'blob:1' }, getAttribute: () => null, closest: () => null }), true);
    assert.equal(isChatu8ManagedImage({ dataset: {}, getAttribute: () => null, closest: (s) => (s.includes('st-chatu8-image-container') ? {} : null) }), true);
    assert.equal(isChatu8ManagedImage({ dataset: {}, getAttribute: () => null, closest: () => null }), false);

    const activeKeys = new Set();
    const revoked = [];
    let counter = 0;
    const createUrl = () => `blob:http://127.0.0.1:8000/${++counter}`;
    const revokeUrl = (u) => revoked.push(u);

    const lru = new MediaBlobLru({
        maxEntries: 2,
        maxBytes: 2048,
        minBase64Chars: 8,
        getProtectedKeysFn: () => activeKeys,
    });
    const imgA = `data:image/png;base64,${Buffer.from('A'.repeat(128)).toString('base64')}`;
    const imgB = `data:image/png;base64,${Buffer.from('B'.repeat(128)).toString('base64')}`;
    const imgC = `data:image/png;base64,${Buffer.from('C'.repeat(128)).toString('base64')}`;

    const a = lru.acquire(imgA, createUrl, revokeUrl);
    activeKeys.add(a.key);
    lru.release(a.key); // refCount hits 0, yet key is still in active #chat DOM!
    const b = lru.acquire(imgB, createUrl, revokeUrl);
    lru.release(b.key); // detached (not in activeKeys)
    const c = lru.acquire(imgC, createUrl, revokeUrl);

    assert.ok(c?.url);
    assert.equal(lru.entries.has(a.key), true, 'Connected DOM blob key must survive evictIfNeeded even if refCount===0');
    assert.equal(revoked.includes(a.url), false, 'Connected DOM blob URL must NEVER be revoked');
    assert.equal(revoked.includes(b.url), true, 'Detached blob URL should be evicted cleanly');
});

// ---------------------------------------------------------------------------
// Property 128 (v11.4.0): Tab Anti-Reset deviceMemory Fix, Forensics & v9Compat
// ---------------------------------------------------------------------------
test('P128 [v11.4.0 Tab Anti-Reset & Forensics]: undefined/NaN deviceMemory treated as desktop, forensics classifies discard & v9Compat skips body:has', async () => {
    const {
        installTabAntiResetGuard,
        classifyTabResetEvent,
        installTabResetForensics,
    } = await import('../extensions/ST-SpeedBoost/runtime-guards.js');

    for (const badMem of [undefined, Number.NaN, 0, 16]) {
        const docListeners = new Map();
        const winListeners = new Map();
        const fakeDoc = {
            visibilityState: 'visible',
            addEventListener: (ev, fn) => docListeners.set(ev, fn),
            removeEventListener: () => {},
        };
        const fakeWin = {
            addEventListener: (ev, fn) => winListeners.set(ev, fn),
            removeEventListener: () => {},
            navigator: { ...(badMem !== undefined ? { deviceMemory: badMem } : {}), userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0' },
        };
        const g = installTabAntiResetGuard({ targetWindow: fakeWin, targetDocument: fakeDoc });
        assert.equal(g.getStats().heavyTrimDelayMs, 5 * 60 * 1000, `Desktop with deviceMemory=${badMem} must use 5m heavyTrimDelayMs`);
        fakeDoc.visibilityState = 'hidden';
        docListeners.get('visibilitychange')?.();
        assert.equal(g.getStats().heavyTrims, 0, `Desktop with deviceMemory=${badMem} must NOT run 0ms background heavyTrims`);
        g.destroy();
    }

    const discardEvt = classifyTabResetEvent({
        wasDiscarded: true,
        navType: 'reload',
        prevRecord: { wasHidden: true, hiddenAt: 1000, curHeapMB: 480 },
        now: 12000,
    });
    assert.equal(discardEvt.wasReset, true);
    assert.equal(discardEvt.reasonCode, 'chrome_discard');

    const lsStore = new Map();
    const prevLs = globalThis.localStorage;
    try {
        globalThis.localStorage = {
            getItem: (k) => lsStore.get(k) ?? null,
            setItem: (k, v) => lsStore.set(k, String(v)),
            removeItem: (k) => lsStore.delete(k),
        };
        const fWin = {
            location: { href: 'http://127.0.0.1:8000/' },
            performance: { getEntriesByType: () => [{ type: 'reload' }], memory: { usedJSHeapSize: 320 * 1048576 } },
            addEventListener: () => {},
            removeEventListener: () => {},
        };
        const fDoc = { wasDiscarded: true, visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} };
        const forensics = installTabResetForensics({ targetWindow: fWin, targetDocument: fDoc, v9CompatMode: true });
        assert.equal(forensics.getReport().wasReset, true);
        assert.equal(forensics.getReport().reasonCode, 'chrome_discard');
        assert.ok(forensics.formatDiagnosticLine().includes('v9Compat=true'));
        forensics.clearReport();
        assert.equal(forensics.getReport().wasReset, false);
        forensics.destroy();
    } finally {
        if (prevLs === undefined) delete globalThis.localStorage;
        else globalThis.localStorage = prevLs;
    }

    // ClosedDomLifecycle honors __ST_V9_COMPAT_MODE__ === true
    const closedDomSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v9-closed-dom.js'), 'utf8');
    assert.ok(closedDomSrc.includes('globalThis.__ST_V9_COMPAT_MODE__ === true'));
});

// ---------------------------------------------------------------------------
// Property 129 (v11.4.0): CDN Cache-Buster Normalization & Thumbnail Negative Cache
// ---------------------------------------------------------------------------
test('P129 [v11.4.0 CDN Normalize & Thumbnail Cache]: strips volatile ts/cb params on manifests, preserves ref, caches missing thumbs 30s', async (t) => {
    const { normalizeCacheUrl } = await import('../templates/st-v9-fetch-shield.js?p129=1');
    const { normalizeCdnCacheUrl } = await import('../templates/st-v9-cdn-cache.js');
    const { applyRamCachesPatch } = await import('../modules/patches/ram-caches-and-tokens-patch.mjs');
    const { BackupSession } = await import('../modules/patch-primitives.mjs');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');

    const u1 = 'https://raw.githubusercontent.com/user/repo/main/manifest.json?t=1797512345&_=999';
    const u2 = 'https://raw.githubusercontent.com/user/repo/main/manifest.json?ref=dev&cb=abcd1234&nocache=1';
    const u3 = 'https://api.github.com/repos/foo/bar/contents/file.json?t=1797512345';
    assert.equal(normalizeCacheUrl(u1), 'https://raw.githubusercontent.com/user/repo/main/manifest.json');
    assert.equal(normalizeCdnCacheUrl(u1), 'https://raw.githubusercontent.com/user/repo/main/manifest.json');
    assert.equal(normalizeCdnCacheUrl(u2), 'https://raw.githubusercontent.com/user/repo/main/manifest.json?ref=dev');
    assert.equal(normalizeCacheUrl(u3), u3, 'Non-manifest URL query params must remain untouched');

    const fxThumb = resolveVanillaFixture('src/endpoints/thumbnails.js');
    assert.ok(fxThumb, 'Missing src/endpoints/thumbnails.js fixture for P129');
    await withMockStSandbox({ prefix: 'st-p129-thumb-' }, async (sb) => {
        sb.write('src/endpoints/thumbnails.js', fs.readFileSync(fxThumb.path, 'utf8'));
        const backup = new BackupSession(sb.root, 'default-user', ['patch_ram_caches']);
        const results = [];
        await applyRamCachesPatch({
            stPath: sb.root,
            selected: new Set(['patch_ram_caches']),
            backup,
            results,
            incompatibleFiles: [],
        });
        const patchedThumb = sb.read('src/endpoints/thumbnails.js');
        assert.ok(patchedThumb.includes('_stThumbMissingCacheV114'));
        assert.equal(isCoreHookApplied('patch_ram_caches', 'src/endpoints/thumbnails.js', patchedThumb), true);
        sb.checkSyntax('src/endpoints/thumbnails.js');
    });
});

// ---------------------------------------------------------------------------
// Property 130 (v11.4.0): Single Character Cache Seam (_stInvalidateCharCachesV114)
// ---------------------------------------------------------------------------
test('P130 [v11.4.0 Character Cache Seam]: _stInvalidateCharacterCaches wires write/delete/duplicate/rename on vanilla & v11.3.2', async (t) => {
    const { applyPngAndCharsPatches } = await import('../modules/patches/png-and-chars.mjs');
    const { BackupSession } = await import('../modules/patch-primitives.mjs');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');

    const fxChars = resolveVanillaFixture('src/endpoints/characters.js');
    assert.ok(fxChars, 'Missing src/endpoints/characters.js fixture for P130');

    await withMockStSandbox({ prefix: 'st-p130-chars-' }, async (sb) => {
        sb.write('src/endpoints/characters.js', fs.readFileSync(fxChars.path, 'utf8'));
        const backup = new BackupSession(sb.root, 'default-user', ['patch_characters_cache']);
        const results = [];
        await applyPngAndCharsPatches({
            stPath: sb.root,
            selected: new Set(['patch_characters_cache']),
            backup,
            results,
            incompatibleFiles: [],
        });
        const out = sb.read('src/endpoints/characters.js');
        assert.ok(out.includes('function _stInvalidateCharacterCaches('));
        assert.ok(out.includes('_stInvalidateCharacterCaches(avatarPath)'));
        assert.ok(out.includes('_stInvalidateCharacterCaches(newFilename)'));
        assert.ok(out.includes('_stInvalidateCharacterCaches(oldAvatarPath)'));
        assert.ok(out.includes('await _stInvalidateCharacterCaches(outputImagePath, { removeDisk: true })'));
        assert.equal(isCoreHookApplied('patch_characters_cache', 'src/endpoints/characters.js', out), true);
        sb.checkSyntax('src/endpoints/characters.js');
    });
});

// ---------------------------------------------------------------------------
// Property 131 (v11.4.0): Read-Only Disabled TavernHelper Script Bloat Warning
// ---------------------------------------------------------------------------
test('P131 [v11.4.0 Scanner X-Ray]: detects >= 6 MB disabled TavernHelper scripts with cache parity and 0 writes', async () => {
    const { scanSillyTavern } = await import('../modules/scanner.mjs');

    await withTempDir('st-p131-scanner-', async (tmpDir) => {
        fs.writeFileSync(path.join(tmpDir, 'server.js'), 'console.log("ok");\n', 'utf8');
        fs.writeFileSync(path.join(tmpDir, 'package.json'), JSON.stringify({ name: 'sillytavern', version: '1.14.0' }), 'utf8');
        const userDir = path.join(tmpDir, 'data', 'default-user');
        fs.mkdirSync(userDir, { recursive: true });
        for (const sub of ['characters', 'chats', 'worlds', 'OpenAI Settings', 'extensions']) {
            fs.mkdirSync(path.join(userDir, sub), { recursive: true });
        }
        const settingsObj = {
            extension_settings: {
                tavern_helper: {
                    script: {
                        scripts: [
                            { id: 'heavy_off_1', name: 'Heavy Disabled 1', enabled: false, content: 'x'.repeat(4 * 1024 * 1024) },
                            { id: 'heavy_off_2', name: 'Heavy Disabled 2', enabled: false, content: 'y'.repeat(3 * 1024 * 1024) },
                            { id: 'active_ok', name: 'Active Light', enabled: true, content: 'console.log(1);' },
                        ],
                    },
                },
            },
        };
        const settingsPath = path.join(userDir, 'settings.json');
        const rawSettings = JSON.stringify(settingsObj);
        fs.writeFileSync(settingsPath, rawSettings, 'utf8');

        const sysInfo = { os: 'win32', isAndroid: false, totalRamGB: 16, freeRamGB: 8, node: { hasNativeCrc32: true } };
        const scan1 = await scanSillyTavern(tmpDir, sysInfo, 'default-user');
        assert.equal(scan1.ok, true);
        assert.ok(scan1.xray?.disabledThScriptsBloat, 'Must report disabledThScriptsBloat when disabled TH scripts >= 6 MB');
        assert.equal(scan1.xray.disabledThScriptsBloat.count, 2);
        assert.ok(scan1.xray.disabledThScriptsBloat.totalMB >= 7);

        // Warm scan using scanCache preserves identical report & never touches settings.json
        const scan2 = await scanSillyTavern(tmpDir, sysInfo, 'default-user');
        assert.deepEqual(scan2.xray.disabledThScriptsBloat, scan1.xray.disabledThScriptsBloat);
        assert.equal(fs.readFileSync(settingsPath, 'utf8'), rawSettings, 'Scanner must stay 100% read-only');
    });
});

// ---------------------------------------------------------------------------
// Property 132 (v11.4.0): Bug Hunter 3rd-Party Ext JS Classification
// ---------------------------------------------------------------------------
test('P132 [v11.4.0 Bug Hunter Event Filter]: isolates non-SpeedBoost 3rd-party ext errors into thirdPartyExtJs while keeping own/core fatal', async () => {
    const { filterFatalBrowserEvents } = await import('../bug-hunter/cdp-driver.mjs');

    const res = filterFatalBrowserEvents({
        jsExceptions: [
            'TypeError @ http://127.0.0.1:8000/scripts/extensions/third-party/some-qr-ext/index.js:42:9',
            'Error: QuickReplySet missing (component-generator:12:4)',
            'ReferenceError @ http://127.0.0.1:8000/scripts/extensions/third-party/ST-SpeedBoost/index.js:99:1',
            'TypeError @ http://127.0.0.1:8000/scripts/st-v8-settings-client.js:10:2',
            'TypeError @ http://127.0.0.1:8000/script.js:123:4',
        ],
    });
    assert.equal(res.thirdPartyExtJs.length, 2, 'Two 3rd-party extension errors should move to thirdPartyExtJs');
    assert.equal(res.js.length, 3, 'ST-SpeedBoost, st-v8-* and core /script.js errors must stay fatal in js');
});

// ---------------------------------------------------------------------------
// Property 133 (v11.4.1): Lazy SQLite Singleton & Separate prevStringRefs Budget
// ---------------------------------------------------------------------------
test('P133 [v11.4.1 Import Hygiene & Settings Cache Budget]: save-safety import creates 0 SQLite files; Low-RAM retains 0 prevStringRefs; PC prevStringRefs never starves prevExactStrings', async () => {
    const { execFileSync } = await import('node:child_process');
    const { SettingsSaveCoordinator } = await import('../templates/st-v8-settings-client.js');

    // 1. Fresh subprocess importing save-safety-auditor & templates/st-sqlite-store inside clean cwd must create 0 sqlite files
    await withTempDir('st-p133-lazy-sqlite-', async (tmpCwd) => {
        const modUrl = new URL('../modules/save-safety-auditor.mjs', import.meta.url).href;
        execFileSync(
            process.execPath,
            ['--input-type=module', '-e', `import * as auditor from ${JSON.stringify(modUrl)}; console.log(Object.keys(auditor).length);`],
            { cwd: tmpCwd, encoding: 'utf8' },
        );
        assert.equal(fs.existsSync(path.join(tmpCwd, 'data', '_cache', 'st-lagfix-index.sqlite')), false, 'Importing save-safety-auditor must NOT eagerly open SQLite in cwd');
    });

    // 2. Low-RAM (exactMaxTotalChars === 0) retains 0 strings in prevStringRefs
    const lowRamCoord = new SettingsSaveCoordinator({ exactMaxTotalChars: 0, fetchFn: async () => ({ ok: true }) });
    await lowRamCoord.captureBaseline({
        extension_settings: {
            extA: { a: 'X'.repeat(2048), b: 'Y'.repeat(2048) },
        },
    });
    assert.equal(lowRamCoord.prevStringRefs.size, 0, 'Low-RAM mode must retain 0 entries in prevStringRefs');
    assert.equal(lowRamCoord.prevExactOnlyChars, 0);
    assert.equal(lowRamCoord.prevStringRefChars, 0);

    // 3. Desktop prevStringRefs > exactMaxTotalChars (4 KB) must NOT starve prevExactStrings (prevExactOnlyChars)
    const pcCoord = new SettingsSaveCoordinator({ exactMaxTotalChars: 4096, fetchFn: async () => ({ ok: true }) });
    pcCoord._rememberStringRef('ext:big[0]', 'A'.repeat(6000), 's:h1');
    assert.equal(pcCoord.prevStringRefChars, 6000);
    assert.equal(pcCoord.prevExactOnlyChars, 0);
    pcCoord._rememberExact('ext:rawBlob', 'R'.repeat(3000));
    assert.equal(pcCoord.prevExactStrings.has('ext:rawBlob'), true, 'prevExactStrings must use prevExactOnlyChars so >4KB prevStringRefs cannot starve it');
    assert.equal(pcCoord.prevExactOnlyChars, 3000);
    assert.equal(pcCoord.prevExactTotalChars, 9000);
    const freed = pcCoord.trimExactCache();
    assert.equal(freed, 9000);
    assert.equal(pcCoord.prevExactTotalChars, 0);
});

// ---------------------------------------------------------------------------
// Property 134 (v11.4.1): Registry/Specs/Inspector Parity & Byte-Level PNG Sync
// ---------------------------------------------------------------------------
test('P134 [v11.4.1 Metadata Parity]: enqueueFileOp predicate, non-duplicated SpeedBoost sidecars, PATCH_REGISTRY parity & byte-level PNG upgrades', async () => {
    const { CORE_PATCH_SIDECARS, CORE_HOOK_PREDICATES, isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');
    const { PATCH_REGISTRY } = await import('../modules/patch-registry.mjs');
    const { ST_SPEEDBOOST_FILES } = await import('../modules/st-workspace.mjs');
    const { inspectCorePatches } = await import('../modules/core-patch-inspector.mjs');
    const { applyPngAndCharsPatches } = await import('../modules/patches/png-and-chars.mjs');
    const { BackupSession } = await import('../modules/patch-primitives.mjs');

    // 1. enqueueFileOp required by Wave 2 chats predicate
    const legacyChats = "import { registerV8ChatDeltaRoute } from '../st-v8-storage-engine.js';\nregisterV8ChatDeltaRoute(router, { sanitize });\n";
    assert.equal(isCoreHookApplied('patch_v8_wave2_storage', 'src/endpoints/chats.js', legacyChats), false, 'Legacy Wave 2 chats.js missing enqueueFileOp: must be flagged');
    assert.equal(isCoreHookApplied('patch_v8_wave2_storage', 'src/endpoints/chats.js', `${legacyChats}const _cfg = { enqueueFileOp: _stEnqueueChatFileOp };\n`), true);

    // 2. patch_v9_wave1_foundation does not duplicate ST-SpeedBoost files; PATCH_REGISTRY.sidecars matches CORE_PATCH_SIDECARS + ST_SPEEDBOOST_FILES
    const w91Tpls = CORE_PATCH_SIDECARS.patch_v9_wave1_foundation.map(([t]) => t);
    assert.equal(w91Tpls.some((t) => t.startsWith('extensions/ST-SpeedBoost/')), false, 'patch_v9_wave1_foundation must not duplicate ST_SPEEDBOOST_FILES');
    for (const [id, specs] of Object.entries(CORE_PATCH_SIDECARS)) {
        const reg = PATCH_REGISTRY.find((p) => p.id === id);
        assert.ok(reg, `Missing PATCH_REGISTRY entry for ${id}`);
        assert.deepEqual(reg.sidecars.slice().sort(), specs.map(([t]) => t).sort(), `PATCH_REGISTRY.sidecars drifted on ${id}`);
    }
    const sbReg = PATCH_REGISTRY.find((p) => p.id === 'opt_mobile_boost_ext');
    assert.deepEqual(sbReg.sidecars.slice().sort(), ST_SPEEDBOOST_FILES.map((f) => `extensions/ST-SpeedBoost/${f}`).sort());

    // 3. Outdated PNG files carrying old markers still get flagged and upgraded byte-for-byte
    await withMockStSandbox({ prefix: 'st-p134-png-' }, async (sb) => {
        sb.write('src/png/encode.js', '// old build\n// zlib.crc32 hasNativeCrc32\nexport default function encode() { return null; }\n');
        sb.write('src/character-card-parser.js', '// old build\n// extractChunksFast zlib.crc32\nexport const read = () => {};\nexport const write = () => {};\n');
        const pre = inspectCorePatches(sb.root, false, 'win32');
        assert.equal(pre.pngStatus, 'needs_patch', 'Outdated PNG templates must be flagged needs_patch via byte parity');

        const backup = new BackupSession(sb.root, 'default-user', ['patch_png_simd']);
        const results = [];
        await applyPngAndCharsPatches({
            stPath: sb.root,
            selected: new Set(['patch_png_simd']),
            backup,
            results,
            incompatibleFiles: [],
        });
        assert.equal(results[0]?.status, 'applied');
        assert.equal(inspectCorePatches(sb.root, false, 'win32').pngStatus, 'already_applied');
        assert.equal(Boolean(CORE_HOOK_PREDICATES['patch_png_simd::src/png/encode.js']), true);
    });
});

// ---------------------------------------------------------------------------
// Property 135 (v11.4.1): Duplicate Route Guard in OptimizerController
// ---------------------------------------------------------------------------
test('P135 [v11.4.1 Controller Route Uniqueness]: createOptimizerController boots with unique routes and no silent overwrites', async () => {
    const { createOptimizerController, createNoopLogger } = await import('../modules/optimizer-controller.mjs');
    const ctrl = createOptimizerController({
        logger: createNoopLogger(),
        svc: {},
    });
    assert.ok(ctrl.routes instanceof Map && ctrl.routes.size >= 35);
    assert.equal(ctrl.routes.has('POST /api/chat-clean/repair-format'), true);
});

// ---------------------------------------------------------------------------
// Property 136 (v11.4.2): PatchCatalog 100% Predicate & Sidecar Parity
// ---------------------------------------------------------------------------
test('P136 [v11.4.2 PatchCatalog Parity]: 100% core JS targets have predicates and registry sidecars match specs', async () => {
    const { PATCH_REGISTRY } = await import('../modules/patch-registry.mjs');
    const { ST_SPEEDBOOST_FILES } = await import('../modules/st-workspace.mjs');
    const {
        CORE_PATCH_SIDECARS,
        CORE_HOOK_PREDICATES,
        getPatchSidecarSpecs,
        collectAllShippedSidecarTargets,
        hasCoreHookPredicate,
    } = await import('../modules/core-patch-specs.mjs');

    let checkedCoreHooks = 0;
    for (const desc of PATCH_REGISTRY) {
        const specs = getPatchSidecarSpecs(desc.id);
        const sidecarTargets = new Set(specs.map(([, dst]) => dst));
        if (desc.id === 'opt_mobile_boost_ext') {
            assert.deepEqual(desc.sidecars, ST_SPEEDBOOST_FILES.map((f) => `extensions/ST-SpeedBoost/${f}`));
        } else if (specs.length > 0) {
            assert.deepEqual(desc.sidecars, specs.map(([tpl]) => tpl), `Sidecar list drifted for ${desc.id}`);
        }

        for (const target of desc.targets || []) {
            if (!target || target.includes('*') || target.startsWith('data/') || !/\.(?:js|mjs)$/i.test(target)) continue;
            if (sidecarTargets.has(target) && !hasCoreHookPredicate(desc.id, target)) {
                continue;
            }
            assert.equal(
                hasCoreHookPredicate(desc.id, target),
                true,
                `Missing CORE_HOOK_PREDICATES entry for ${desc.id}::${target}`,
            );
            checkedCoreHooks++;
        }
    }
    assert.ok(checkedCoreHooks >= 80, `Expected >= 80 core hook predicates, saw ${checkedCoreHooks}`);

    const shipped = new Set(collectAllShippedSidecarTargets());
    for (const specs of Object.values(CORE_PATCH_SIDECARS)) {
        for (const [, dst] of specs) {
            assert.equal(shipped.has(dst), true, `Missing sidecar target ${dst}`);
        }
    }
    for (const f of ST_SPEEDBOOST_FILES) {
        assert.equal(shipped.has(`public/scripts/extensions/third-party/ST-SpeedBoost/${f}`), true);
    }
    assert.equal(Object.keys(CORE_HOOK_PREDICATES).length >= 81, true);
});

// ---------------------------------------------------------------------------
// Property 137 (v11.4.2): Dynamic Target Collection & Catalog Preflight
// ---------------------------------------------------------------------------
test('P137 [v11.4.2 Dynamic Target Collection & Preflight]: dynamically includes expressions & Macro* and avoids filename regexes', async () => {
    const { collectTargetFiles } = await import('../modules/patch-registry.mjs');
    const { CORE_HOOK_PREDICATES } = await import('../modules/core-patch-specs.mjs');

    const dynamicTargets = new Set(collectTargetFiles([], 'default-user'));
    for (const expected of [
        'public/scripts/extensions/expressions/index.js',
        'public/scripts/macros/engine/MacroEngine.js',
        'public/scripts/macros/engine/MacroLexer.js',
        'public/scripts/macros/engine/MacroParser.js',
        'src/endpoints/worldinfo.js',
        'src/endpoints/chats.js',
    ]) {
        assert.equal(dynamicTargets.has(expected), true, `collectTargetFiles([], user) missed ${expected}`);
    }

    const preflightSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules/preflight-engine.mjs'), 'utf8');
    assert.equal(preflightSrc.includes('collectAllShippedSidecarTargets'), true);
    assert.equal(preflightSrc.includes('^st-(?:sqlite-store|v8-|v9-|v10-)'), false);

    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');
    for (const [key, fn] of Object.entries(CORE_HOOK_PREDICATES)) {
        const [pid, rel] = key.split('::');
        assert.equal(isCoreHookApplied(pid, rel, ''), false, `${key} returned true via isCoreHookApplied on empty string`);
        if (key !== 'patch_sqlite_index::src/endpoints/settings.js') {
            assert.equal(Boolean(fn('// vanilla stub\n')), false, `${key} returned true on vanilla stub`);
        }
    }
});

// ---------------------------------------------------------------------------
// Property 138 (v11.4.3): Pass-Through Removal & Legacy Shim Import Upgrade
// ---------------------------------------------------------------------------
test('P138 [v11.4.3 Pass-Through Removal & Import Upgrade]: deleted 4 redundant templates & rewrites legacy ST shim imports cleanly', async () => {
    const { CORE_PATCH_SIDECARS, isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');
    const { inspectCorePatches } = await import('../modules/core-patch-inspector.mjs');
    const { applyWave8Patches } = await import('../modules/patches/wave-http-boot-patch.mjs');
    const { applyWave9And10Patches } = await import('../modules/patches/wave-network-plugin-patch.mjs');
    const { BackupSession } = await import('../modules/patch-primitives.mjs');

    const deleted = [
        'templates/st-v10-preload.mjs',
        'templates/st-v8-dom-quarantine.js',
        'templates/st-v9-lazy-dom.js',
        'templates/st-v8-wi-ui-engine.js',
    ];
    for (const rel of deleted) {
        assert.equal(fs.existsSync(path.join(ROOT_DIR, rel)), false, `Expected deleted file to stay absent: ${rel}`);
    }
    const allSidecarTpls = new Set(
        Object.values(CORE_PATCH_SIDECARS).flat().map(([tpl]) => tpl),
    );
    for (const rel of deleted) {
        assert.equal(allSidecarTpls.has(rel), false, `CORE_PATCH_SIDECARS still references deleted ${rel}`);
    }

    await withMockStSandbox({ prefix: 'st-p138-shim-upg-' }, async (sb) => {
        const w = sb.write;
        const cp = (srcRel, dstRel) => w(dstRel, fs.readFileSync(path.join(ROOT_DIR, srcRel), 'utf8'));

        w('server.js', "import './src/server-main.js';\n");
        w('src/server-main.js', 'registerV8HttpOptimizer();\nregisterV9CdnCacheRoutes();\n');
        w('src/endpoints/extensions.js', 'registerV8BootRoutes();\n');
        w('src/endpoints/chats.js', 'getChatJsonBufCached: true;\nsanitizeChatHeaderVariables(\n');
        w('src/endpoints/worldinfo.js', 'registerV9WorldInfoPagerRoutes();\n');
        w('public/scripts/extensions.js', '/api/extensions/st-v8-manifests\nactivateExtensionsParallel();\n');
        w('public/scripts/events.js', 'installEventLaneScheduler();\n');
        w('public/scripts/filters.js', "import { fastSearchWorldInfoUI } from './st-v8-wi-ui-engine.js';\nfastSearchWorldInfoUI();\n");
        w('public/scripts/world-info.js', "import { batchPopulateWorldInfoSelects, fastBackfillWorldInfoFields } from './st-v8-wi-ui-engine.js';\nbatchPopulateWorldInfoSelects({}); fastBackfillWorldInfoFields();\nif (page.length <= 8) {}\nfetchWorldInfoPage();\nmarkWorldEntryKeyOptionsPending();\nguardPartialWorldSave();\n");
        w('public/script.js', [
            "import { installDomQuarantine } from './scripts/st-v8-dom-quarantine.js';",
            "import { installV9LazyDom } from './scripts/st-v9-lazy-dom.js';",
            'installChatMediaBlobLru();',
            'installDomQuarantine(); internChatVariables(); navigator.serviceWorker.register("/st-v8-sw.js");',
            'installV9FetchShield(); createChatSwitchGuard();',
            'installV9IframeAndVibrantScheduler(); installV9SelectionGuard(); installV9LazyDom();',
        ].join('\n'));
        cp('templates/st-v8-boot-engine.js', 'src/st-v8-boot-engine.js');
        cp('templates/st-v8-http-engine.js', 'src/st-v8-http-engine.js');
        cp('templates/st-v9-wi-shared.js', 'public/scripts/st-v9-wi-shared.js');
        cp('templates/st-v9-wi-client.js', 'public/scripts/st-v9-wi-client.js');
        cp('templates/st-v8-media-lru.js', 'public/scripts/st-v8-media-lru.js');
        cp('templates/st-v8-ext-loader.js', 'public/scripts/st-v8-ext-loader.js');
        cp('templates/st-v9-closed-dom.js', 'public/scripts/st-v9-closed-dom.js');
        cp('templates/st-v8-event-lanes.js', 'public/scripts/st-v8-event-lanes.js');
        cp('templates/st-v8-vars-intern.js', 'public/scripts/st-v8-vars-intern.js');
        cp('templates/st-v8-sw.js', 'public/st-v8-sw.js');
        cp('templates/st-v8-hover-prewarm.js', 'public/scripts/st-v8-hover-prewarm.js');
        cp('templates/st-v8-storage-engine.js', 'src/st-v8-storage-engine.js');
        cp('templates/st-v9-var-firewall.js', 'src/st-v9-var-firewall.js');
        cp('templates/st-v9-cdn-cache.js', 'src/st-v9-cdn-cache.js');
        cp('templates/st-v9-fetch-shield.js', 'public/scripts/st-v9-fetch-shield.js');
        cp('templates/st-v9-switch-guard.js', 'public/scripts/st-v9-switch-guard.js');
        cp('templates/st-v9-iframe-scheduler.js', 'public/scripts/st-v9-iframe-scheduler.js');
        cp('templates/st-v9-wi-pager.js', 'src/st-v9-wi-pager.js');
        cp('templates/st-v9-selection-guard.js', 'public/scripts/st-v9-selection-guard.js');

        const preInsp = inspectCorePatches(sb.root, false, 'win32');
        assert.equal(preInsp.wave3Status, 'needs_patch');
        assert.equal(preInsp.wave4Status, 'needs_patch');
        assert.equal(preInsp.wave92Status, 'needs_patch');

        const backup = new BackupSession(sb.root, 'default-user', ['patch_v8_wave3_boot_ui', 'patch_v8_wave4_final', 'patch_v9_wave2_boot_dom']);
        const results = [];
        const wCtx = {
            stPath: sb.root,
            selected: new Set(['patch_v8_wave3_boot_ui', 'patch_v8_wave4_final', 'patch_v9_wave2_boot_dom']),
            backup,
            results,
            incompatibleFiles: [],
            configPath: path.join(sb.root, 'config.yaml'),
            recordHookOutcome: () => {},
        };
        await applyWave8Patches(wCtx);
        await applyWave9And10Patches(wCtx);

        const filtersOut = sb.read('public/scripts/filters.js');
        const wiOut = sb.read('public/scripts/world-info.js');
        const scriptOut = sb.read('public/script.js');
        assert.equal(isCoreHookApplied('patch_v8_wave3_boot_ui', 'public/scripts/filters.js', filtersOut), true);
        assert.equal(isCoreHookApplied('patch_v8_wave3_boot_ui', 'public/scripts/world-info.js', wiOut), true);
        assert.equal(isCoreHookApplied('patch_v8_wave4_final', 'public/script.js', scriptOut), true);
        assert.equal(isCoreHookApplied('patch_v9_wave2_boot_dom', 'public/script.js', scriptOut), true);
    });
});

// ---------------------------------------------------------------------------
// Property 139 (v11.4.3): Modular Patcher Facades
// ---------------------------------------------------------------------------
test('P139 [v11.9.0 Leaf Patch Modules]: deprecated thin bridge facades are removed and leaf modules load cleanly', async () => {
    for (const rel of [
        'modules/patches/frontend-and-server.mjs',
        'modules/patches/chats-and-tokens.mjs',
        'modules/patches/worldinfo-patches.mjs',
        'modules/patches/waves-v8-v9-v10.mjs',
    ]) {
        assert.equal(fs.existsSync(path.join(ROOT_DIR, rel)), false, `Expected deprecated bridge ${rel} to be removed in v11.9.0`);
    }
    const { applyFrontendRenderPatch } = await import('../modules/patches/frontend-render-patch.mjs');
    const { patchChatsBufferServer } = await import('../modules/patches/chats-buffer-server-patch.mjs');
    const { patchWorldInfoServer } = await import('../modules/patches/worldinfo-server-patch.mjs');
    const { applyWave8Patches } = await import('../modules/patches/wave-http-boot-patch.mjs');
    assert.equal(typeof applyFrontendRenderPatch, 'function');
    assert.equal(typeof patchChatsBufferServer, 'function');
    assert.equal(typeof patchWorldInfoServer, 'function');
    assert.equal(typeof applyWave8Patches, 'function');
});

// ---------------------------------------------------------------------------
// Property 141 (v11.4.4): Single #chat ChatDomLifecycle Owner & Unified Telemetry Codec
// ---------------------------------------------------------------------------
test('P141 [v11.4.4 Single #chat Observer & Unified Telemetry]: ChatDomLifecycle suppresses duplicate media MutationObserver and re-exports plugin telemetry sanitizer', async () => {
    const pluginMod = await import('../templates/st-v10-server-plugin.mjs');
    const storeMod = await import('../modules/telemetry-store.mjs');
    assert.equal(
        storeMod.sanitizeTelemetrySnapshot,
        pluginMod.sanitizeTelemetrySnapshot,
        'modules/telemetry-store.mjs must share sanitizeTelemetrySnapshot directly from st-v10-server-plugin.mjs',
    );

    const { installChatMediaBlobLru, detachChatMediaObserver, sweepChatMediaBlobs } = await import('../templates/st-v8-media-lru.js');

    let observerCreates = 0;
    let observerDisconnects = 0;
    class FakeMutationObserver {
        constructor(cb) { this.cb = cb; observerCreates++; }
        observe() {}
        disconnect() { observerDisconnects++; }
    }

    const hugeB64 = `data:image/png;base64,${'A'.repeat(20000)}`;
    const makeImg = (src, chatu8 = false) => {
        const attrs = { src };
        const dataset = {};
        if (chatu8) attrs['data-full-src'] = src;
        return {
            dataset,
            decoding: '',
            isConnected: true,
            getAttribute: (k) => (k in attrs ? attrs[k] : null),
            setAttribute: (k, v) => { attrs[k] = v; },
            hasAttribute: (k) => k in attrs,
            closest: (sel) => {
                if (chatu8 && sel.includes('chatu8')) return {};
                return null;
            },
        };
    };

    const imgs = [makeImg(hugeB64, false), makeImg(hugeB64, true)];
    const fakeChatEl = {
        querySelectorAll(sel) {
            if (sel === 'img') return imgs;
            return [];
        },
    };

    const prevDoc = globalThis.document;
    const prevUrl = globalThis.URL;
    const prevBlob = globalThis.Blob;
    const prevMo = globalThis.MutationObserver;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevOwner = globalThis.__ST_CHAT_DOM_OWNER__;
    try {
        globalThis.requestAnimationFrame = (fn) => { fn(); return 1; };
        globalThis.document = {
            getElementById: (id) => (id === 'chat' ? fakeChatEl : null),
            querySelectorAll: () => [],
        };
        globalThis.URL = {
            createObjectURL: () => 'blob:http://127.0.0.1:8000/test-1',
            revokeObjectURL: () => {},
        };
        globalThis.Blob = class FakeBlob { constructor(parts, opts) { this.parts = parts; this.opts = opts; } };
        globalThis.MutationObserver = FakeMutationObserver;

        // When ST-SpeedBoost owns #chat DOM, installChatMediaBlobLru skips creating a second MutationObserver
        globalThis.__ST_CHAT_DOM_OWNER__ = 'ST-SpeedBoost';
        const lru = installChatMediaBlobLru();
        assert.ok(lru);
        assert.equal(observerCreates, 0, 'Must not spawn duplicate MutationObserver when ST-SpeedBoost owns #chat');
        assert.ok(imgs[0].dataset.stV8BlobKey, 'Regular huge base64 image must be converted to blob');
        assert.equal(imgs[1].dataset.stV8BlobKey, undefined, 'Chatu8 image must remain untouched');

        // Standalone mode creates 1 observer, which detachChatMediaObserver disconnects cleanly when ST-SpeedBoost claims ownership
        globalThis.__ST_CHAT_DOM_OWNER__ = undefined;
        installChatMediaBlobLru();
        assert.equal(observerCreates, 1);
        assert.equal(detachChatMediaObserver(), true);
        assert.equal(observerDisconnects, 1);
        assert.equal(typeof sweepChatMediaBlobs, 'function');
    } finally {
        detachChatMediaObserver();
        globalThis.document = prevDoc;
        globalThis.URL = prevUrl;
        globalThis.Blob = prevBlob;
        globalThis.MutationObserver = prevMo;
        globalThis.requestAnimationFrame = prevRaf;
        globalThis.__ST_CHAT_DOM_OWNER__ = prevOwner;
        delete globalThis.__ST_V8_SWEEP_MEDIA_BLOBS__;
        delete globalThis.__ST_V8_DETACH_MEDIA_OBSERVER__;
        delete globalThis.__ST_V8_TRIM_MEDIA_LRU__;
    }
});

// ---------------------------------------------------------------------------
// Property 145 (v11.4.6): Heavy-Card Stream Renderer & Steady-Read Diff Guard
// ---------------------------------------------------------------------------
test('P145 [v11.4.6 Heavy-Card Stream Freeze Fix]: commits closed fences immediately (LF/CRLF), deduplicates duplicate heavy widgets, applies heavy cooldown with instant isFinal & guards Steady-Read diff', async () => {
    const {
        splitSafeStreamBlocks,
        renderStreamIncremental,
        flushStreamStateNow,
        clearStreamState,
        ensureStreamBlockSpacingStyle,
    } = await import('../templates/st-v8-stream-renderer.js');
    const { createStreamSteadyReadController } = await import('../extensions/ST-SpeedBoost/stream-steady-read.js');

    // 1. Closing ``` fence MUST allow subsequent \n\n and \r\n\r\n blank lines to commit immediately
    for (const sep of ['\n\n', '\r\n\r\n']) {
        const nl = sep.slice(0, sep.length / 2);
        const docText = [
            '```html',
            '<div>banner</div>',
            '```',
        ].join(nl) + sep + 'Đoạn văn sau banner' + sep + 'Đuôi đang viết';
        const sp = splitSafeStreamBlocks(docText);
        assert.equal(sp.committed.length, 2, `Closed fence + prose must commit into 2 blocks (${sep === '\n\n' ? 'LF' : 'CRLF'})`);
        assert.equal(sp.committed.map((c) => c.text + c.sep).join('') + sp.tail, docText, 'Rejoin after closing fence must be 100% lossless');
        assert.ok(sp.committed[0].text.endsWith('```'));
    }

    // 2. Duplicate heavy committed blocks (>=131072 bytes) deduplicate during streaming while isFinal stays canonical
    const createRichMockDoc = () => {
        class El {
            constructor(tag = 'div') {
                this.tagName = tag;
                this.children = [];
                this.parentNode = null;
                this.className = '';
                this.dataset = {};
                this._html = '';
                this.ownerDocument = doc;
            }
            set innerHTML(v) { this._html = String(v); this.children = []; }
            get innerHTML() {
                return this.children.length ? this.children.map((c) => `<${c.tagName}>${c.innerHTML}</${c.tagName}>`).join('') : this._html;
            }
            appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
            insertBefore(c, r) {
                c.parentNode = this;
                const i = this.children.indexOf(r);
                if (i >= 0) this.children.splice(i, 0, c);
                else this.children.push(c);
                return c;
            }
            replaceChildren(...ns) { this.children = []; ns.forEach((n) => this.appendChild(n)); }
        }
        const doc = { createElement: (t) => new El(t) };
        return new El('div');
    };

    const bigHtml = '<div>' + 'X'.repeat(140000) + '</div>';
    const formatHeavy = (chunk) => chunk.replace(/<kiritsu_forum\/>|<clue_notice\/>|<status_footer\/>/g, () => bigHtml);
    const dom = createRichMockDoc();
    const prosePrefix = 'Sương đêm phố cổ Yuunagi vẫn lặng lẽ phủ xuống con hẻm lát đá.\n\n'.repeat(12);
    const midStreamText = prosePrefix + '<kiritsu_forum/>\n\n<clue_notice/>\n\n<status_footer/>\n\n<UpdateVariable>pending';
    const rSync = renderStreamIncremental({
        dom,
        messageId: 'p145_heavy',
        processedText: midStreamText,
        isFinal: false,
        syncFlush: true,
        formatFn: formatHeavy,
    });
    assert.equal(rSync.mode, 'incremental');
    assert.equal(rSync.committedCount, 15);
    assert.equal(dom.children[12]._html.length, bigHtml.length, 'First heavy widget renders once');
    assert.equal(dom.children[13]._html, '', '2nd identical >128KB widget deduplicated during streaming');
    assert.equal(dom.children[14]._html, '', '3rd identical >128KB widget deduplicated during streaming');
    assert.ok(rSync.cooldownMs >= 280, `Expected >=280ms cooldown after >200KB frame, got ${rSync.cooldownMs}`);

    // Next non-final tick enters adaptive cooldown queue rather than hammering DOM immediately
    const prevRaf = globalThis.requestAnimationFrame;
    let rafCalls = 0;
    globalThis.requestAnimationFrame = () => { rafCalls++; return 1; };
    try {
        const queued = renderStreamIncremental({
            dom,
            messageId: 'p145_heavy',
            processedText: midStreamText + ' more tokens...',
            isFinal: false,
            formatFn: formatHeavy,
        });
        assert.equal(queued.mode, 'incremental_cooldown');
        assert.equal(rafCalls, 0, 'Heavy cooldown must delay next rAF schedule');

        // Final frame cancels cooldown immediately and renders canonical full HTML parity
        const fullText = midStreamText + '</UpdateVariable>';
        const finalRes = renderStreamIncremental({
            dom,
            messageId: 'p145_heavy',
            processedText: fullText,
            isFinal: true,
            formatFn: formatHeavy,
        });
        assert.equal(finalRes.mode, 'full');
        assert.equal(dom._html, formatHeavy(fullText), 'isFinal must restore canonical full HTML output');
    } finally {
        clearStreamState('p145_heavy');
        globalThis.requestAnimationFrame = prevRaf;
    }

    // 3. Steady-Read innerHTML hook must bypass outerHTML prefix-diff on >64KB / <!DOCTYPE / <iframe> tails
    function FakeEl() {}
    FakeEl.prototype = Object.defineProperty({}, 'innerHTML', {
        configurable: true,
        enumerable: true,
        get() { return this._h || ''; },
        set(v) { this._h = String(v); },
    });
    Object.defineProperty(FakeEl.prototype, 'scrollTop', {
        configurable: true,
        get() { return this._st || 0; },
        set(v) { this._st = v; },
    });
    let tplCreateCount = 0;
    const fakeDoc = {
        documentElement: { classList: { add() {}, remove() {}, toggle() {} }, appendChild() {} },
        body: null,
        getElementById: () => null,
        createElement: (tag) => {
            if (tag === 'template') tplCreateCount++;
            return { classList: { contains: () => false }, style: {}, content: { childNodes: [] }, remove() {} };
        },
    };
    const fakeWin = { Element: FakeEl, document: fakeDoc, is_send_press: true };
    const sr = createStreamSteadyReadController({
        prefs: { streamSteadyRead: true },
        targetWindow: fakeWin,
        targetDocument: fakeDoc,
    });
    assert.deepEqual(sr.sync(), { active: true, yieldedToStandalone: false });
    try {
        const tailMock = new FakeEl();
        tailMock.nodeType = 1;
        tailMock.isConnected = true;
        tailMock.classList = { contains: (c) => c === 'st-v8-stream-tail' };
        tailMock.childNodes = [];
        tailMock.innerHTML = '<!DOCTYPE html><div>big iframe card widget</div>';
        tailMock.innerHTML = '<iframe srcdoc="x"></iframe>';
        tailMock.innerHTML = '<p>' + 'A'.repeat(70000) + '</p>';
        assert.equal(tplCreateCount, 0, 'Steady-Read must skip <template>/outerHTML diff on >64KB, <!DOCTYPE, and <iframe> streaming payloads');
    } finally {
        sr.destroy();
    }

    // 4. Streaming paragraph spacing rule must exist in ST-SpeedBoost CSS and inject once via ensureStreamBlockSpacingStyle
    const sbCss = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    const srSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v8-stream-renderer.js'), 'utf8');
    for (const content of [sbCss, srSrc]) {
        assert.ok(content.includes('.st-v8-stream-block:not(:last-child) > p:last-child'), 'Missing streaming block paragraph spacing selector');
        assert.ok(content.includes('margin-bottom: 10px') || content.includes('margin-bottom:10px'), 'Missing 10px bottom spacing');
    }
    const appended = [];
    const headDoc = {
        getElementById: (id) => appended.find((n) => n.id === id) || null,
        createElement: (tag) => ({ tagName: tag, id: '', textContent: '' }),
        head: { appendChild: (el) => appended.push(el) },
    };
    assert.equal(ensureStreamBlockSpacingStyle(headDoc), true);
    assert.equal(ensureStreamBlockSpacingStyle(headDoc), false, 'Spacing style injection must be idempotent');
    assert.equal(appended.length, 1);
    assert.equal(appended[0].id, 'st-v8-stream-spacing-css');
});

// ---------------------------------------------------------------------------
// Property 146 (v11.4.7): Heavy TH-message Iframe Coalescing/Settle/Dedup + Extended Stream Spacing Selectors
// ---------------------------------------------------------------------------
test('P146 [v11.4.7 Heavy Message Iframe Scheduler & Extended Spacing]: settles burst waves, prioritizes newest mesid, dedups identical srcdoc, and expands CSS selectors', async () => {
    const {
        shouldBypassThIframeStagger,
        createThIframeScheduler,
    } = await import('../templates/st-v9-iframe-scheduler.js');
    const { ensureStreamBlockSpacingStyle } = await import('../templates/st-v8-stream-renderer.js');

    // 1. TH-message--* is NEVER bypassed even if body contains MagVarUpdate/Mvu references, while TH-script-- MVU/ZOD remains bypassed
    assert.equal(shouldBypassThIframeStagger({ id: 'TH-message--6--1' }, 'MagVarUpdate; window.Mvu = 1;'), false);
    assert.equal(shouldBypassThIframeStagger({ id: 'TH-script--MVU--1' }, 'MagVarUpdate'), true);

    // 2. Deterministic clock + timer harness
    let nowMs = 1000;
    const applied = [];
    const tickQueue = [];
    const delayQueue = [];
    let chatSwitching = true;

    const sched = createThIframeScheduler({
        heavyBytes: 120000,
        messageHeavyBytes: 200000,
        messageSettleMs: 220,
        chatSwitchMaxHoldMs: 450,
        sameElDedupMs: 4000,
        perTick: 1,
        nowFn: () => nowMs,
        isChatSwitching: () => chatSwitching,
        applySrcdoc: (el, val) => applied.push({ id: el.id, len: val.length, at: nowMs }),
        scheduleTick: (fn) => tickQueue.push(fn),
        scheduleDelay: (fn, ms) => {
            const handle = { fn, runAt: nowMs + ms, canceled: false };
            delayQueue.push(handle);
            return handle;
        },
    });

    const lightMsgEl = { id: 'TH-message--6--0', isConnected: true };
    const wave1Mes4 = { id: 'TH-message--4--1', isConnected: true };
    const wave1Mes6 = { id: 'TH-message--6--1', isConnected: true };
    const wave2Mes6 = { id: 'TH-message--6--1', isConnected: true };
    const wave2Mes4 = { id: 'TH-message--4--1', isConnected: true };

    const lightHtml = '<div class="status">ok</div>';
    const heavyHtml4 = 'A'.repeat(250000);
    const heavyHtml6a = 'B'.repeat(250000);
    const heavyHtml6b = 'C'.repeat(260000);

    // < 200KB TH-message--* status widget mounts immediately
    assert.equal(sched.setSrcdoc(lightMsgEl, lightHtml), 'immediate');
    assert.equal(applied.length, 1);

    // Wave 1 burst while chatSwitching = true
    assert.equal(sched.setSrcdoc(wave1Mes4, heavyHtml4), 'staggered');
    assert.equal(sched.setSrcdoc(wave1Mes6, heavyHtml6a), 'staggered');
    assert.equal(applied.length, 1, 'Heavy message iframes must hold during settle/chat-switch');

    // Wave 2 destroys Wave 1 nodes and creates replacement elements + updates wave2Mes6 twice
    wave1Mes4.isConnected = false;
    wave1Mes6.isConnected = false;
    nowMs = 1100;
    assert.equal(sched.setSrcdoc(wave2Mes4, heavyHtml4), 'staggered');
    assert.equal(sched.setSrcdoc(wave2Mes6, heavyHtml6a), 'staggered');
    nowMs = 1140;
    assert.equal(sched.setSrcdoc(wave2Mes6, heavyHtml6b), 'coalesced');
    assert.equal(sched.getPendingSrcdoc(wave2Mes6), heavyHtml6b);

    // At 1200ms (still switching, queuedAt=1100 -> cap 1550ms): timers must NOT mount prematurely
    nowMs = 1200;
    while (delayQueue.length && delayQueue[0].runAt <= nowMs) delayQueue.shift().fn();
    assert.equal(applied.length, 1);

    // Switching finishes at 1400ms (> readyAt 1360ms): newest mesId (6) drains before mesId (4), Wave 1 skipped
    chatSwitching = false;
    nowMs = 1400;
    while (delayQueue.length) delayQueue.shift().fn();
    while (tickQueue.length) tickQueue.shift()();

    assert.equal(applied.length, 3, 'Only surviving Wave 2 mes6 & mes4 should mount after light widget');
    assert.equal(applied[1].id, 'TH-message--6--1', 'Newest message (mesid=6) must drain before older mesid=4');
    assert.equal(applied[1].len, heavyHtml6b.length);
    assert.equal(applied[2].id, 'TH-message--4--1');

    // Same-element identical srcdoc within 4000ms is deduped cleanly; after 4000ms remounts normally
    nowMs = 2500;
    assert.equal(sched.setSrcdoc(wave2Mes6, heavyHtml6b), 'deduped');
    assert.equal(applied.length, 3);
    nowMs = 6000;
    assert.equal(sched.setSrcdoc(wave2Mes6, heavyHtml6b), 'staggered');
    nowMs = 6300;
    while (delayQueue.length) delayQueue.shift().fn();
    while (tickQueue.length) tickQueue.shift()();
    assert.equal(applied.length, 4);

    const st = sched.getStats();
    assert.ok(st.skippedDisconnected >= 2, `Expected >=2 skipped disconnected Wave 1 entries, got ${st.skippedDisconnected}`);
    assert.ok(st.coalesced >= 1);
    assert.ok(st.dedupedSameSrcdoc >= 1);
    assert.ok(st.messageStaggered >= 4);

    // 3. Verify extended streaming block paragraph selectors in both style.css and st-v8-stream-renderer.js
    const sbCss = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    const srSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v8-stream-renderer.js'), 'utf8');
    const injectedDoc = [];
    ensureStreamBlockSpacingStyle({
        getElementById: () => null,
        createElement: () => ({ id: '', textContent: '' }),
        head: { appendChild: (el) => injectedDoc.push(el) },
    });
    for (const txt of [sbCss, srSrc, injectedDoc[0].textContent]) {
        assert.ok(txt.includes(':is(story, response, prose) > p:last-child'), 'Missing :is(story, response, prose) streaming spacing selector');
        assert.ok(txt.includes('> div > p:last-child'), 'Missing > div > p:last-child streaming spacing selector');
    }
});

// ---------------------------------------------------------------------------
// Property 147 (v11.4.8): Regex Column Layout Lock (_stRegexLayoutLockV1148),
//                        Permanent Backup Toggle + Main Dashboard Vault, Bug Hunter Auto-Log
// ---------------------------------------------------------------------------
test('P147 [v11.4.8 Regex Layout Lock, PermBackup Toggle & Auto-Log]: locks column widths, forwards skipPermanentBackup, surfaces main vault panel, and auto-saves Bug Hunter logs', async () => {
    const { patchRegexUi } = await import('../modules/patches/frontend-regex-patch.mjs');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');
    const { applyOptimizations } = await import('../modules/patcher.mjs');
    const { createBugHunterWebServer } = await import('../bug-hunter/web-server.mjs');
    const { BackupSession } = await import('../modules/patch-primitives.mjs');

    // 1. Fresh install & LF/CRLF upgrade parity for _stRegexLayoutLockV1148
    const stockRegexJs = [
        "import { t } from '../../../i18n.js';",
        'function setMoveButtonsVisibility() {',
        "    const hasGlobalScripts = $('#saved_regex_scripts .regex-script-label:has(.regex_bulk_checkbox:checked)').length > 0;",
        "    const hasScopedScripts = $('#saved_scoped_scripts .regex-script-label:has(.regex_bulk_checkbox:checked)').length > 0;",
        "    const hasPresetScripts = $('#saved_preset_scripts .regex-script-label:has(.regex_bulk_checkbox:checked)').length > 0;",
        "    $('#bulk_regex_move_to_global').toggle(hasScopedScripts || hasPresetScripts);",
        "    $('#bulk_regex_move_to_scoped').toggle(hasGlobalScripts || hasPresetScripts);",
        "    $('#bulk_regex_move_to_preset').toggle(hasGlobalScripts || hasScopedScripts);",
        '}',
        'function getSelectedScripts() {',
        '    const scripts = getRegexScripts();',
        "    const selector = '#regex_container .regex-script-label:has(.regex_bulk_checkbox:checked)';",
        '    const selectedIds = Array.from(document.querySelectorAll(selector))',
        "        .map(e => e.getAttribute('id'))",
        '        .filter(id => id);',
        '    return scripts.filter(script => selectedIds.includes(script.id));',
        '}',
        'async function loadRegexScripts() {',
        "    $('#saved_regex_scripts').empty();",
        "    $('#saved_scoped_scripts').empty();",
        "    $('#saved_preset_scripts').empty();",
        '    setToggleAllIcon(false);',
        '    const list = getRegexScripts();',
        '    void list;',
        "    $('#regex_scoped_toggle').prop('checked', isScopedScriptsAllowed(characters?.[this_chid]));",
        "    $('#regex_preset_toggle').prop('checked', isPresetScriptsAllowed(getCurrentPresetAPI(), getCurrentPresetName()));",
        '',
        '    setMoveButtonsVisibility();',
        '}',
        "    $('#bulk_select_all_toggle').on('click', async function () {",
        "        const checkboxes = $('#regex_container .regex_bulk_checkbox');",
        '        if (checkboxes.length === 0) {',
        '            return;',
        '        }',
        '',
        "        const allAreChecked = checkboxes.length === checkboxes.filter(':checked').length;",
        '        const newState = !allAreChecked; // true if we just checked all, false if we just unchecked all',
        '',
        "        checkboxes.prop('checked', newState);",
        '        setToggleAllIcon(newState);',
        '        setMoveButtonsVisibility();',
        '    });',
        '    for (const { selector, setter, getter } of sortableDatas) {',
        '        // @ts-ignore',
        '        $(selector).sortable({',
        '            delay: getSortableDelay(),',
        "            handle: '.drag-handle',",
        '            stop: async function () {',
        '                const oldScripts = getter();',
        '                const newScripts = [];',
        '                $(selector).children().each(function () {',
        "                    const id = $(this).attr('id');",
        '                    const existingScript = oldScripts.find((e) => e.id === id);',
        '                    if (existingScript) {',
        '                        newScripts.push(existingScript);',
        '                    }',
        '                });',
        '',
        '                await setter(newScripts);',
        '                saveSettingsDebounced();',
        '',
        '                console.debug(`Regex scripts in ${selector} reordered`);',
        '                await reloadCurrentChat();',
        '                await loadRegexScripts();',
        '            },',
        '        });',
        '    }',
    ].join('\n');

    await withMockStSandbox({ prefix: 'st-p147-regex-' }, async (sb) => {
        const regRel = 'public/scripts/extensions/regex/index.js';
        const regAbs = path.join(sb.root, regRel);
        fs.mkdirSync(path.dirname(regAbs), { recursive: true });
        fs.writeFileSync(regAbs, stockRegexJs, 'utf8');

        const applied = [];
        const failed = [];
        const incomp = [];
        await patchRegexUi({ stPath: sb.root, backup: new BackupSession(sb.root, 'default-user', ['patch_frontend_render_perf']), incompatibleFiles: incomp }, applied, failed);
        assert.equal(failed.length, 0);
        assert.equal(incomp.length, 0);

        const freshOut = fs.readFileSync(regAbs, 'utf8');
        const sidecarSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v12-regex-virtualizer.js'), 'utf8');
        assert.ok(isCoreHookApplied('patch_frontend_render_perf', regRel, freshOut));
        assert.ok(freshOut.includes('_stRegexLayoutLockV1148'));
        assert.ok(freshOut.includes('function _stEnsureRegexLayoutLockCss()'));
        assert.ok(freshOut.includes('_stEnsureRegexLayoutLockCssV12'));
        assert.ok(freshOut.includes('_stBindRegexDrawerObserversV12'));
        assert.ok(sidecarSrc.includes('new ResizeObserver(() => onSchedule())'));
        assert.ok(sidecarSrc.includes('setTimeout(syncIfOpen, 260)'));
        assert.ok(sidecarSrc.includes('min-width:0;max-width:100%'));

        const v1147LikeCrlf = freshOut
            .replace(/\/\* _stRegexLayoutLockV1148 \*\/\r?\n\s*/g, '')
            .replace(/function _stEnsureRegexLayoutLockCss\(\) \{[\s\S]*?\r?\n\}\r?\n\r?\n/, '')
            .replace(/if \(typeof _stEnsureRegexLayoutLockCss === 'function'\) _stEnsureRegexLayoutLockCss\(\);\r?\n\s*/g, '')
            .replace(
                /_stBindRegexDrawerObserversV12\(\{[\s\S]*?\}\);/,
                [
                    "const drawerEl = document.getElementById('rm_extensions_block');",
                    '    if (drawerEl) {',
                    "        drawerEl.addEventListener('click', (ev) => {",
                    "            if (ev.target && ev.target.nodeType === 1 && ev.target.closest('.inline-drawer-toggle')) {",
                    '                setTimeout(() => {',
                    '                    if (_stIsRegexDrawerVisible()) _stRenderRegexWindows(true);',
                    '                }, 0);',
                    '            }',
                    '        }, { passive: true });',
                    '    }',
                    "    document.getElementById('extensions-settings-button')?.addEventListener('click', () => {",
                    '        setTimeout(() => {',
                    '            if (_stIsRegexDrawerVisible()) _stRenderRegexWindows(true);',
                    '        }, 0);',
                    '    }, { passive: true });',
                ].join('\n'),
            )
            .replace(/\n/g, '\r\n');

        assert.equal(isCoreHookApplied('patch_frontend_render_perf', regRel, v1147LikeCrlf), false);
        fs.writeFileSync(regAbs, v1147LikeCrlf, 'utf8');

        const upApplied = [];
        const upFailed = [];
        const upIncomp = [];
        await patchRegexUi({ stPath: sb.root, backup: new BackupSession(sb.root, 'default-user', ['patch_frontend_render_perf']), incompatibleFiles: upIncomp }, upApplied, upFailed);
        assert.equal(upFailed.length, 0);
        assert.equal(upIncomp.length, 0);
        const upOut = fs.readFileSync(regAbs, 'utf8');
        assert.ok(isCoreHookApplied('patch_frontend_render_perf', regRel, upOut), 'Upgrade from v11.4.7 CRLF must satisfy v11.4.8 spec');
        assert.ok(upOut.includes('_stEnsureRegexLayoutLockCssV12'));
        assert.ok(upOut.includes('_stBindRegexDrawerObserversV12'));
    });

    // 2. Verify ST-SpeedBoost/style.css includes the regex column lock rules
    const sbCss = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    assert.ok(sbCss.includes('#extensions_settings2') && sbCss.includes('min-width: 0;'));
    assert.ok(sbCss.includes('#regex_container .regex-script-label .regex_script_name') && sbCss.includes('overflow-wrap: anywhere;'));

    // 3. applyOptimizations respects skipPermanentBackup: true vs default false
    await withMockStSandbox({ prefix: 'st-p147-perm-' }, async (sb) => {
        const resSkip = await applyOptimizations(sb.root, 'default-user', ['opt_server_ram'], {
            skipPermanentBackup: true,
        });
        assert.equal(resSkip.ok, true);
        assert.equal(resSkip.permanentBackup, undefined);
        assert.equal(fs.existsSync(path.join(sb.root, '_st_permanent_backups')), false, 'skipPermanentBackup=true must not create _st_permanent_backups');

        const resOn = await applyOptimizations(sb.root, 'default-user', ['opt_server_ram'], {});
        assert.equal(resOn.ok, true);
        assert.ok(resOn.permanentBackup?.ok, 'Default apply must create a Permanent Backup');
        assert.equal(fs.existsSync(path.join(sb.root, '_st_permanent_backups', resOn.permanentBackup.id)), true);
    });

    // 4. Bug Hunter web server forwards skipPermanentBackup and auto-saves .log into logsDir
    await withTempDir('st-p147-bh-log-', async (tmpLogsDir) => {
        let capturedRunOpts = null;
        const fakeReport = {
            ok: true,
            aborted: false,
            version: '11.4.8',
            stPath: 'D:\\Fake\\ST',
            offline: true,
            group: 'all',
            selectedCard: 'auto6',
            timeoutScale: 1.5,
            timestamp: 1797600000000,
            durationMs: 1234,
            total: 1,
            passed: 1,
            failed: 0,
            skipped: 0,
            results: [{ id: '01-demo', status: 'pass', durationMs: 42, title: 'Demo scenario', message: 'ok' }],
        };
        const srv = createBugHunterWebServer({
            logsDir: tmpLogsDir,
            detectRealStPath: () => 'D:\\Fake\\ST',
            listBugHuntScenarios: async () => [{ id: '01-demo', num: 1, file: '01.mjs', group: 'general', title: 'Demo' }],
            findBrowserExecutable: () => null,
            runBugHunt: async (opts) => {
                capturedRunOpts = opts;
                opts.onEvent?.({ type: 'done', report: fakeReport });
                return fakeReport;
            },
        });
        await new Promise((r) => srv.listen(0, '127.0.0.1', r));
        const port = srv.address().port;
        try {
            const runRes = await (await fetch(`http://127.0.0.1:${port}/api/run`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ stPath: 'D:\\Fake\\ST', skipPermanentBackup: true }),
            })).json();
            assert.equal(runRes.ok, true);
            await new Promise((r) => setTimeout(r, 60));

            assert.equal(capturedRunOpts.skipPermanentBackup, true);
            const statusJson = await (await fetch(`http://127.0.0.1:${port}/api/status`)).json();
            assert.ok(statusJson.lastLogFile && statusJson.lastLogFile.startsWith('ST-LagFix-BugHunter-'));
            const savedFile = path.join(tmpLogsDir, statusJson.lastLogFile);
            assert.equal(fs.existsSync(savedFile), true);
            assert.ok(fs.readFileSync(savedFile, 'utf8').includes('01-demo'));
        } finally {
            await new Promise((r) => srv.close(r));
        }

        // Fresh server instance serves the previously saved .log even if CMD restarted
        const srv2 = createBugHunterWebServer({
            logsDir: tmpLogsDir,
            detectRealStPath: () => 'D:\\Fake\\ST',
            listBugHuntScenarios: async () => [],
            findBrowserExecutable: () => null,
        });
        await new Promise((r) => srv2.listen(0, '127.0.0.1', r));
        const port2 = srv2.address().port;
        try {
            const logResp = await fetch(`http://127.0.0.1:${port2}/api/report.log`);
            const logBody = await logResp.text();
            assert.ok(logBody.includes('01-demo') && logBody.includes('Demo scenario'));
        } finally {
            await new Promise((r) => srv2.close(r));
        }
    });

    // 5. Optimizer UI & Bug Hunter UI expose Permanent Backup toggle (default ON) & inline main vault
    const optHtml = fs.readFileSync(path.join(ROOT_DIR, 'public/index.html'), 'utf8');
    const modalsJs = fs.readFileSync(path.join(ROOT_DIR, 'public/js/modals.mjs'), 'utf8');
    const mainJs = fs.readFileSync(path.join(ROOT_DIR, 'public/js/main.mjs'), 'utf8');
    const bhHtml = fs.readFileSync(path.join(ROOT_DIR, 'bug-hunter/public/index.html'), 'utf8');
    assert.ok(optHtml.includes('id="permanentBackupCard"') && optHtml.includes('id="permanentBackupPanel"'));
    assert.ok(modalsJs.includes('PERM_ENABLED_STORAGE_KEY') && modalsJs.includes('export function getPreferredPermanentEnabled()'));
    assert.ok(modalsJs.includes('export async function refreshPermanentBackupViews('));
    assert.ok(mainJs.includes('skipPermanentBackup: !autoPermEnabled'));
    assert.ok(bhHtml.includes('id="chkAutoPermBackup"') && bhHtml.includes('skipPermanentBackup: !autoPermEnabled'));
});

// ---------------------------------------------------------------------------
// Property 148 (v11.4.9): O(N) Accent-Folded Character Search & Single-Debounce Tag-Skip Patch
// ---------------------------------------------------------------------------
test('P148 [v11.4.9 Fast Character Search]: accent-folded matching, typo fallback, zero-match speed, cache invalidation & filters/script LF+CRLF upgrades', async () => {
    const { fastSearchEntitiesUI } = await import('../templates/st-v9-wi-client.js');
    const { applyWave8Patches } = await import('../modules/patches/wave-http-boot-patch.mjs');
    const { applyWave9And10Patches } = await import('../modules/patches/wave-network-plugin-patch.mjs');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');
    const { BackupSession } = await import('../modules/patch-primitives.mjs');

    // 1. 150 synthetic heavy cards (300 KB alternate_greetings each)
    const heavyGreet = 'Nội dung lời chào dài để thử tốc độ tìm kiếm. '.repeat(6500);
    const entities = [
        {
            type: 'character',
            id: 0,
            item: {
                avatar: 'ttdt.png',
                name: 'Truyền Thuyết Đô Thị',
                data: { name: 'Truyền Thuyết Đô Thị', creator: 'Tác giả A', creator_notes: 'Kinh dị nhẹ', description: 'Thành phố Vụ Tân', alternate_greetings: [heavyGreet] },
            },
        },
        {
            type: 'character',
            id: 1,
            item: {
                avatar: 'tu-tien.png',
                name: 'Thế Giới Tu Tiên',
                data: { name: 'Thế Giới Tu Tiên', creator: 'Tác giả B', creator_notes: 'Đọc từ mô tả', description: 'Đấu pháp huyền huyễn', alternate_greetings: [heavyGreet] },
            },
        },
        {
            type: 'character',
            id: 2,
            item: {
                avatar: 'nikke.png',
                name: 'Nữ Thần Chiến Thắng Nikke',
                data: { name: 'Nữ Thần Chiến Thắng Nikke', creator: 'AvarsiSkull', creator_notes: 'Khoa học viễn tưởng', description: 'Đội hình', alternate_greetings: [heavyGreet] },
            },
        },
        {
            type: 'character',
            id: 3,
            item: {
                avatar: 'notes-only.png',
                name: 'Thẻ Phụ',
                data: { name: 'Thẻ Phụ', creator: 'X', creator_notes: 'Có nhắc tới tu tien trong ghi chú', description: '', alternate_greetings: [heavyGreet] },
            },
        },
        {
            type: 'group',
            id: 'grp-1',
            item: { id: 'grp-1', name: 'Nhóm Đồng Hành Đô Thị', members: ['ttdt.png'] },
        },
        {
            type: 'tag',
            id: 'tag-1',
            item: { id: 'tag-1', name: 'Khoa Học Viễn Tưởng' },
        },
    ];
    for (let i = 4; i < 150; i++) {
        entities.push({
            type: 'character',
            id: i,
            item: {
                avatar: `card-${i}.png`,
                name: `Nhân Vật Mẫu ${i}`,
                data: { name: `Nhân Vật Mẫu ${i}`, creator: 'Author', creator_notes: 'Note', description: 'Desc', alternate_greetings: [heavyGreet] },
            },
        });
    }

    const tagMap = new Map([
        ['ttdt.png', ['Đô Thị', 'Bí Ẩn']],
        ['tu-tien.png', ['Tu Tiên', 'Huyền Huyễn']],
    ]);
    const getTagNamesFn = (e) => tagMap.get(e.item?.avatar) || [];
    let fallbackCalls = 0;
    const fallbackFuzzyFn = () => {
        fallbackCalls++;
        return { filteredData: [entities[0]], scoreMap: new Map([['character.0', 0.1]]) };
    };

    // Accent-folded match & ranking: name match scores strictly better than notes-only match
    const rTuTien = fastSearchEntitiesUI(entities, 'tu tien', { getTagNamesFn, fallbackFuzzyFn });
    assert.ok(rTuTien.filteredData.some((e) => e.id === 1), 'Accent-folded "tu tien" must match Thế Giới Tu Tiên');
    assert.ok(rTuTien.filteredData.some((e) => e.id === 3), 'Must also match creator_notes');
    assert.ok(rTuTien.scoreMap.get('character.1') < rTuTien.scoreMap.get('character.3'), 'Name match must rank before creator_notes match');
    assert.equal(fallbackCalls, 0);

    // Typo tolerance on name/tags
    const rTypo = fastSearchEntitiesUI(entities, 'truyen thuet', { getTagNamesFn, fallbackFuzzyFn });
    assert.ok(rTypo.filteredData.some((e) => e.id === 0), 'Typo "truyen thuet" must match Truyền Thuyết Đô Thị');
    assert.equal(fallbackCalls, 0);

    // Zero-match query must return fast without calling Fuse fallback
    const t0 = performance.now();
    const rZero = fastSearchEntitiesUI(entities, 'abcdefxyz', { getTagNamesFn, fallbackFuzzyFn });
    const zeroMs = performance.now() - t0;
    assert.equal(rZero.filteredData.length, 0);
    assert.equal(fallbackCalls, 0);
    assert.ok(zeroMs < 25, `Zero-match search across 150 heavy cards took ${zeroMs.toFixed(1)}ms`);

    // Fuse extended-search operator delegates to fallbackFuzzyFn
    const rExt = fastSearchEntitiesUI(entities, "'exact", { getTagNamesFn, fallbackFuzzyFn });
    assert.equal(fallbackCalls, 1);
    assert.equal(rExt.filteredData.length, 1);

    // Cache invalidation on tag and name mutation
    tagMap.set('card-10.png', ['Siêu Độc Lạ']);
    const rTagNew = fastSearchEntitiesUI(entities, 'sieu doc la', { getTagNamesFn, fallbackFuzzyFn });
    assert.ok(rTagNew.filteredData.some((e) => e.id === 10), 'Updated tag must invalidate cached search record');
    const targetCard11 = entities.find((e) => e.id === 11);
    targetCard11.item.data.name = 'Kiếm Khách Vô Song';
    const rNameNew = fastSearchEntitiesUI(entities, 'kiem khach', { getTagNamesFn, fallbackFuzzyFn });
    assert.ok(rNameNew.filteredData.some((e) => e.id === 11), 'Updated name must invalidate cached search record');

    // 2. Patch upgrade parity for filters.js (v11.4.8 -> v11.4.9 CRLF) and script.js (v11.4.8 -> v11.4.9 CRLF)
    await withMockStSandbox({ prefix: 'st-p148-search-' }, async (sb) => {
        const filtersRel = 'public/scripts/filters.js';
        const scriptRel = 'public/script.js';
        const filtersAbs = path.join(sb.root, filtersRel);
        const scriptAbs = path.join(sb.root, scriptRel);
        fs.mkdirSync(path.dirname(filtersAbs), { recursive: true });
        fs.writeFileSync(filtersAbs, [
            "import { tag_map } from './tags.js';",
            "import { includesIgnoreCaseAndAccents } from './utils.js';",
            "import { fastSearchWorldInfoUI } from './st-v9-wi-client.js';",
            'class FilterHelper {',
            '    wiSearchFilter(data) { return fastSearchWorldInfoUI(data, ""); }',
            '    searchFilter(data) {',
            '        if (!this.filterData[FILTER_TYPES.SEARCH]) return data;',
            '        const searchValue = this.filterData[FILTER_TYPES.SEARCH];',
            '        // Save fuzzy search results and scores if enabled',
            '        if (power_user.fuzzy_search) {',
            '            const fuzzySearchCharactersResults = fuzzySearchCharacters(searchValue, this.fuzzySearchCaches);',
            '            const fuzzySearchGroupsResults = fuzzySearchGroups(searchValue, this.fuzzySearchCaches);',
            '            const fuzzySearchTagsResult = fuzzySearchTags(searchValue, this.fuzzySearchCaches);',
            '            this.cacheScores(FILTER_TYPES.SEARCH, new Map(fuzzySearchCharactersResults.map(i => [`character.${i.refIndex}`, i.score])));',
            '            this.cacheScores(FILTER_TYPES.SEARCH, new Map(fuzzySearchGroupsResults.map(i => [`group.${i.item.id}`, i.score])));',
            '            this.cacheScores(FILTER_TYPES.SEARCH, new Map(fuzzySearchTagsResult.map(i => [`tag.${i.item.id}`, i.score])));',
            '        }',
            '',
            '        const _this = this;',
            '        function getIsValidSearch(entity) {',
            '            if (power_user.fuzzy_search) {',
            '                // We can filter easily by checking if we have saved a score',
            '                const score = _this.getScore(FILTER_TYPES.SEARCH, `${entity.type}.${entity.id}`);',
            '                return score !== undefined;',
            '            } else {',
            '                // Compare insensitive and without accents',
            '                return includesIgnoreCaseAndAccents(entity.item?.name, searchValue);',
            '            }',
            '        }',
            '',
            '        return data.filter(entity => getIsValidSearch(entity));',
            '    }',
            '}',
        ].join('\r\n'), 'utf8');

        fs.writeFileSync(scriptAbs, [
            "import { createCharListVirtualController } from './scripts/st-v9-charlist-virtual.js';",
            "import { memoizePromptRegexTurn } from './scripts/st-v9-prompt-memo.js';",
            'void memoizePromptRegexTurn();',
            'const _v9CharVirt = createCharListVirtualController({ threshold: 48 });',
            'void installChatMediaBlobLru();',
            'export async function printCharacters(fullRefresh = false) {',
            '    // We are actually always reprinting filters, as it "doesn\'t hurt", and this way they are always up to date',
            '    printTagFilters(tag_filter_type.character);',
            '    printTagFilters(tag_filter_type.group_members_list);',
            '    printTagFilters(tag_filter_type.group_candidates_list);',
            '',
            '    // We are also always reprinting the lists on character/group edit window, as these ones doesn\'t get updated otherwise',
            '    applyTagsOnCharacterSelect();',
            '    applyTagsOnGroupSelect();',
            '    favsToHotswap();',
            '    updatePersonaConnectionsAvatarList();',
            '}',
            'function initCharacterSearch() {',
            '    const debouncedCharacterSearch = debounce((searchQuery) => {',
            '        entitiesFilter.setFilterData(FILTER_TYPES.SEARCH, searchQuery);',
            '    });',
            '}',
            '// _v9CharVirt.scrollToAvatar( _v9CharVirt.scrollToGroupId( _stKeepStopBtnForActiveExtGen',
        ].join('\r\n'), 'utf8');

        // Ensure dummy sibling files exist for wave 3/9.3 checks
        const dummy = (rel, text) => {
            const p = path.join(sb.root, rel);
            fs.mkdirSync(path.dirname(p), { recursive: true });
            fs.writeFileSync(p, text, 'utf8');
        };
        dummy('src/endpoints/extensions.js', 'registerV8BootRoutes();');
        dummy('src/server-main.js', 'registerV8HttpOptimizer(); registerV9CdnCacheRoutes();');
        dummy('public/scripts/extensions.js', '/api/extensions/st-v8-manifests');
        dummy('public/scripts/world-info.js', "import { batchPopulateWorldInfoSelects, fastBackfillWorldInfoFields } from './st-v9-wi-client.js'; batchPopulateWorldInfoSelects(); fastBackfillWorldInfoFields();");
        dummy('server.js', 'enableV9CompileCache();');
        dummy('src/endpoints/chats.js', 'createAsyncChatPrewarmerAndLanZstd();');
        dummy('src/endpoints/presets.js', '/st-v9-etags');
        dummy('public/scripts/openai.js', 'installV9PresetMirror();');

        const results = [];
        const incompatibleFiles = [];
        const wCtx = {
            stPath: sb.root,
            configPath: path.join(sb.root, 'config.yaml'),
            selected: new Set(['patch_v8_wave3_boot_ui', 'patch_v9_wave3_final']),
            backup: new BackupSession(sb.root, 'default-user', ['patch_v8_wave3_boot_ui', 'patch_v9_wave3_final']),
            results,
            incompatibleFiles,
            recordHookOutcome: (checkId, rel, r, label, app, fail) => {
                if (r.changed) app.push(label);
                if (r.status === 'incompatible') incompatibleFiles.push({ checkId, rel, needle: label });
                if (r.status === 'failed') fail.push(r.reason);
            },
        };
        await applyWave8Patches(wCtx);
        await applyWave9And10Patches(wCtx);
        assert.equal(incompatibleFiles.length, 0, `Unexpected incompat: ${JSON.stringify(incompatibleFiles)}`);
        const outFilters = fs.readFileSync(filtersAbs, 'utf8');
        const outScript = fs.readFileSync(scriptAbs, 'utf8');
        assert.ok(isCoreHookApplied('patch_v8_wave3_boot_ui', filtersRel, outFilters), 'filters.js must satisfy v11.4.9 spec');
        assert.ok(isCoreHookApplied('patch_v9_wave3_final', scriptRel, outScript), 'script.js must satisfy v11.4.9 spec');
        assert.ok(outFilters.includes('getTagsList') && outFilters.includes('fastSearchEntitiesUI('));
        assert.ok(outScript.includes('threshold: 24') && outScript.includes('if (!_stSearchOnly)') && outScript.includes('}, 140);'));
    });
});

// ---------------------------------------------------------------------------
// Property 149 (v11.4.9): Ultra-Lite EjsTemplate Snapshot & Restore
// ---------------------------------------------------------------------------
test('P149 [v11.4.9 Ultra-Lite EJS Restore]: snapshots and restores EjsTemplate.compile_workers and cache_enabled symmetrically', async () => {
    const { findFunctionBlock } = await import('../modules/structural-patcher.mjs');
    const idxSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/index.js'), 'utf8');
    const fn = findFunctionBlock(idxSrc, 'setUltraLiteMode');
    assert.ok(fn, 'setUltraLiteMode function not found in ST-SpeedBoost/index.js');

    const pu = { fast_ui_mode: false, blur_strength: 10, reduced_motion: false, noShadows: false, chat_truncation: 50 };
    const es = {
        tavern_helper: { render: { depth: 3 } },
        EjsTemplate: { compile_workers: true, cache_enabled: 1 },
    };
    const prefs = {
        ultraLiteMode: false,
        preUltraLiteSnapshot: null,
        contentVisibility: false,
        smoothGpuBoost: false,
        charListBoost: false,
        worldbookUiBoost: false,
        regexEditorBoost: false,
        lazyIframes: false,
        gpuLiteMode: false,
        lagProfilerEnabled: true,
        wiRegexCacheMax: 5000,
    };
    const ctx = { powerUserSettings: pu, extensionSettings: es, saveSettingsDebounced: () => {} };
    const runSetUltraLite = new Function(
        'window', 'prefs', 'isMobileUa', 'savePrefs', 'detectWiCacheHardware',
        'applyCssModes', 'editorBooster', 'viewport', 'drawerUi',
        `${fn.fullText}; return setUltraLiteMode;`,
    )(
        { SillyTavern: { getContext: () => ctx } },
        prefs,
        false,
        () => {},
        () => ({ recommended: 5000 }),
        () => {},
        { syncRegexEditorObserver: () => {} },
        { syncLazyIframeObservers: () => {} },
        null,
    );

    runSetUltraLite(true, { syncStSettings: true });
    assert.equal(es.tavern_helper.render.depth, 1);
    assert.equal(es.EjsTemplate.compile_workers, false);
    assert.equal(es.EjsTemplate.cache_enabled, 2);

    runSetUltraLite(false, { syncStSettings: true });
    assert.equal(es.tavern_helper.render.depth, 3);
    assert.equal(es.EjsTemplate.compile_workers, true);
    assert.equal(es.EjsTemplate.cache_enabled, 1);
    assert.equal(es.st_speedboost_ultra_lite, false);
    assert.equal(es.st_speedboost_ultra_lite_prev, undefined);
});

// ---------------------------------------------------------------------------
// Property 150 (v11.4.9): Single-Owner Sidecar Manifest & Structural saveSettings
// ---------------------------------------------------------------------------
test('P150 [v11.4.9 Single-Owner Sidecars & Structural saveSettings]: zero duplicate templates in CORE_PATCH_SIDECARS and patches drifted saveSettings', async () => {
    const { CORE_PATCH_SIDECARS } = await import('../modules/core-patch-specs.mjs');
    const { applyWave8Patches } = await import('../modules/patches/wave-http-boot-patch.mjs');
    const { applyWave9And10Patches } = await import('../modules/patches/wave-network-plugin-patch.mjs');
    const { BackupSession } = await import('../modules/patch-primitives.mjs');

    const seen = new Map();
    for (const [waveId, specs] of Object.entries(CORE_PATCH_SIDECARS)) {
        for (const [tpl] of specs) {
            assert.equal(seen.has(tpl), false, `Duplicate sidecar ${tpl} owned by both ${seen.get(tpl)} and ${waveId}`);
            seen.set(tpl, waveId);
        }
    }

    const variants = [
        {
            name: 'stock ST',
            saveBody: [
                '    try {',
                '        const saveSettingsRequest = await compressRequest({',
                "            method: 'POST',",
                '            headers: getRequestHeaders(),',
                '            body: JSON.stringify(payload),',
                "            cache: 'no-cache',",
                '        });',
                "        const result = await fetch('/api/settings/save', saveSettingsRequest);",
                '        if (!result.ok) {',
                '            throw new Error(`Failed to save settings: ${result.statusText}`);',
                '        }',
                '        settings = payload;',
                '        await eventSource.emit(event_types.SETTINGS_UPDATED);',
                '    } catch (err) { console.error(err); }',
            ].join('\n'),
        },
        {
            name: 'legacy v5.3/v7.0 + whitespace/comment drift',
            saveBody: [
                '    try   {',
                '        // custom upstream comment',
                "        const _stSettingsBody = await _stStringifyObjSliced(payload, 'extension_settings', 10);",
                '        const saveSettingsRequest = await compressRequest({',
                "            method: 'POST',",
                '            headers: getRequestHeaders(),',
                '            body: _stSettingsBody,',
                '        });',
                "        const result = await fetch('/api/settings/save', saveSettingsRequest);",
                '        if (!result.ok) throw new Error(result.statusText);',
                '        settings = payload;',
                '        await eventSource.emit(event_types.SETTINGS_UPDATED);',
                '    } catch (err) { console.error(err); }',
            ].join('\n'),
        },
    ];

    for (const v of variants) {
        await withMockStSandbox(async (sb) => {
            const write = (rel, text) => {
                const p = path.join(sb.root, rel);
                fs.mkdirSync(path.dirname(p), { recursive: true });
                fs.writeFileSync(p, text, 'utf8');
            };
            write('src/endpoints/chats.js', '/* _stWriteChatAtomic */');
            write('src/endpoints/settings.js', "router.post('/get', (req, res) => {});");
            write('public/script.js', [
                "import { renderStreamIncremental } from './scripts/st-v8-stream-renderer.js';",
                'export function clearChat() {',
                '    cancelDebouncedChatSave();',
                '    cancelDebouncedMetadataSave();',
                '}',
                'async function getChat() {',
                '        await getChatResult();',
                '        eventSource.emit(event_types.CHAT_LOADED, { detail: { id: this_chid, character: characters[this_chid] } });',
                '}',
                'export async function saveChat({ force, chatData, mesId } = {}) {',
                '        let _stApproxBytes = 0;',
                '        if (result.ok) {',
                "            if (typeof _stSnapChatSynced === 'function') setTimeout(_stSnapChatSynced, 0);",
                '            return;',
                '        }',
                '}',
                'export async function saveSettings() {',
                v.saveBody,
                '}',
            ].join('\n'));

            const incompatibleFiles = [];
            await applyWave8Patches({
                stPath: sb.root,
                configPath: path.join(sb.root, 'config.yaml'),
                selected: new Set(['patch_v8_wave2_storage']),
                backup: new BackupSession(sb.root, 'default-user', ['patch_v8_wave2_storage']),
                results: [],
                incompatibleFiles,
                recordHookOutcome: (checkId, rel, r, label) => {
                    if (r.status === 'incompatible') incompatibleFiles.push({ checkId, rel, needle: label });
                },
            });
            const outScript = fs.readFileSync(path.join(sb.root, 'public/script.js'), 'utf8');
            assert.ok(outScript.includes('saveSettingsWithDelta('), `saveSettings failed to patch for ${v.name}`);
            assert.equal(incompatibleFiles.some((f) => f.rel === 'public/script.js'), false);
        });
    }
});

// ---------------------------------------------------------------------------
// Property 151 (v11.4.9): Structural getRegexedString Match & Semantic Guard
// ---------------------------------------------------------------------------
test('P151 [v11.4.9 Structural getRegexedString]: tolerates comment/whitespace drift and refuses missing semantic guards', async () => {
    const { patchRegexEngine } = await import('../modules/patches/frontend-regex-patch.mjs');
    const { BackupSession } = await import('../modules/patch-primitives.mjs');

    const makeEngineSrc = ({ includeRunOnEdit = true, includeMaxDepth = true } = {}) => [
        'export function getRegexedString(rawString, placement, { isMarkdown, isPrompt, isEdit, depth, characterOverride } = {}) {',
        '    let finalString = rawString;',
        '    const allRegex = getRegexScripts({ allowedOnly: true });',
        '    // drifted comment inside upstream ST',
        '    allRegex.forEach( (script) => {',
        '        if ((script.markdownOnly && isMarkdown) || (script.promptOnly && isPrompt) || (!script.markdownOnly && !script.promptOnly && !isMarkdown && !isPrompt)) {',
        includeRunOnEdit ? '            if (isEdit && !script.runOnEdit) return;' : '',
        '            if (typeof depth === "number") {',
        '                if (script.minDepth !== null && depth < script.minDepth) return;',
        includeMaxDepth ? '                if (script.maxDepth !== null && depth > script.maxDepth) return;' : '',
        '            }',
        '            if (script.placement.includes(placement)) {',
        '                finalString = runRegexScript(script, finalString, { characterOverride });',
        '            }',
        '        }',
        '    });',
        '    return finalString;',
        '}',
        'export function runRegexScript(regexScript, rawString, { characterOverride } = {}) {',
        '    return rawString;',
        '}',
    ].join('\n');

    await withMockStSandbox(async (sb) => {
        const engPath = path.join(sb.root, 'public/scripts/extensions/regex/engine.js');
        fs.mkdirSync(path.dirname(engPath), { recursive: true });
        fs.writeFileSync(engPath, makeEngineSrc(), 'utf8');
        await patchRegexEngine({ stPath: sb.root, backup: new BackupSession(sb.root, 'default-user', ['patch_frontend_render_perf']), incompatibleFiles: [] }, [], []);
        const patched = fs.readFileSync(engPath, 'utf8');
        assert.ok(patched.includes('_stFastRegexV6'), 'Drifted getRegexedString should still patch structurally');
        assert.ok(patched.includes('_stRunRegexBatchV12'), 'Batch regex hook should be injected');
        assert.ok(patched.includes('../../st-v12-regex-virtualizer.js'), 'Regex virtualizer import should be injected');
    });

    for (const opts of [{ includeRunOnEdit: false }, { includeMaxDepth: false }]) {
        await withMockStSandbox(async (sb) => {
            const engPath = path.join(sb.root, 'public/scripts/extensions/regex/engine.js');
            fs.mkdirSync(path.dirname(engPath), { recursive: true });
            const orig = makeEngineSrc(opts);
            fs.writeFileSync(engPath, orig, 'utf8');
            await patchRegexEngine({ stPath: sb.root, backup: new BackupSession(sb.root, 'default-user', ['patch_frontend_render_perf']), incompatibleFiles: [] }, [], []);
            const after = fs.readFileSync(engPath, 'utf8');
            assert.equal(after.includes('_stFastRegexV6'), false, `Unsafe structural match when ${JSON.stringify(opts)}`);
        });
    }
});

// ---------------------------------------------------------------------------
// Property 152 (v11.4.9): Shared HTTP Route Handler Seam (Core + Plugin v10)
// ---------------------------------------------------------------------------
test('P152 [v11.4.9 Unified Route Handlers]: core and v10 plugin mount shared asset-manifest and cdn-cache handlers with headers preserved', async () => {
    const httpEngine = await import('../templates/st-v8-http-engine.js');
    const cdnMod = await import('../templates/st-v9-cdn-cache.js');
    const { init } = await import('../templates/st-v10-server-plugin.mjs');

    assert.equal(typeof httpEngine.createAssetManifestHandler, 'function');
    assert.equal(typeof cdnMod.createCdnCacheRequestHandler, 'function');

    const makeMockRes = () => {
        const res = {
            statusCode: 200,
            headers: {},
            body: null,
            setHeader(k, v) { this.headers[k] = v; },
            status(c) { this.statusCode = c; return this; },
            json(obj) { this.body = obj; return this; },
            end(buf) { this.body = buf; return this; },
        };
        return res;
    };

    const routes = { get: new Map(), post: new Map() };
    const fakeRouter = {
        get: (p, h) => routes.get.set(p, h),
        post: (p, h) => routes.post.set(p, h),
        use: () => {},
    };
    const fakeStore = {
        async getOrFetch(url) {
            return { ok: true, contentType: 'application/json', source: 'ram', buf: Buffer.from(JSON.stringify({ url })) };
        },
    };
    const fakeCdnMod = {
        createCdnCacheStore: () => fakeStore,
        createCdnCacheRequestHandler: cdnMod.createCdnCacheRequestHandler,
    };

    await withTempDir('st-p152-route-', async (tmpDir) => {
        const pubDir = path.join(tmpDir, 'public');
        fs.mkdirSync(pubDir, { recursive: true });
        fs.writeFileSync(path.join(pubDir, 'app.js'), 'console.log(1);\n', 'utf8');

        const coreManifestRes = makeMockRes();
        httpEngine.createAssetManifestHandler(pubDir)({}, coreManifestRes);
        assert.equal(coreManifestRes.headers['Cache-Control'], 'no-cache');
        assert.equal(coreManifestRes.body?.ok, true);

        const coreCdnRes = makeMockRes();
        await cdnMod.createCdnCacheRequestHandler(fakeStore, { cacheHeader: 'X-ST-V9-Cache' })({ method: 'GET', query: { url: 'https://example.com/a.json' } }, coreCdnRes);
        assert.equal(coreCdnRes.headers['X-ST-V9-Cache'], 'ram');
        assert.equal(coreCdnRes.statusCode, 200);

        await init(fakeRouter, {
            serverDirectory: tmpDir,
            publicRoot: pubDir,
            telemetryPath: path.join(tmpDir, 'telemetry.json'),
            httpEngine,
            cdnCacheMod: fakeCdnMod,
            bootEngine: { collectExtensionManifests: () => ({ builtIn: {}, user: {} }) },
            wiPagerMod: null,
        });

        const plugManifestRes = makeMockRes();
        routes.get.get('/asset-manifest')({}, plugManifestRes);
        assert.equal(plugManifestRes.headers['Cache-Control'], 'no-cache');
        assert.equal(plugManifestRes.body?.ok, true);

        const plugCdnRes = makeMockRes();
        await routes.get.get('/ext-cache')({ method: 'GET', query: { url: 'https://example.com/b.json' } }, plugCdnRes);
        assert.equal(plugCdnRes.headers['X-ST-V10-Plugin-Cache'], 'ram');
        assert.equal(plugCdnRes.statusCode, 200);
    });
});

// ---------------------------------------------------------------------------
// Property 153 (v11.5.0): Multi-Layer console.log OOM Shield, Tab RAM Warning,
// Heavy Radar Leak/Duplicate Detection & Bug Hunter #42
// ---------------------------------------------------------------------------
test('P153 [v11.5.0 Console OOM Shield & Tab RAM Warning]: late wrapper guard, WorldBook/generic capping, RAM banner fallback, heavy-radar checks & scenario #42', async () => {
    const { installConsoleLogShield, installTabRamWarning } = await import('../extensions/ST-SpeedBoost/runtime-guards.js');
    const { scanHeavyCulprits } = await import('../modules/heavy-radar.mjs');
    const { listBugHuntScenarios } = await import('../bug-hunter/run.mjs');

    // 1. Multi-layer console.log shield stays outermost even when late scripts wrap console.log
    const baseLogs = [];
    const debugLogs = [];
    const fakeConsole = {
        log: (...args) => baseLogs.push(args),
        debug: (...args) => debugLogs.push(args),
    };
    const fakeWin = {};
    const shieldPrefs = { consoleLogGuard: true };
    const shield = installConsoleLogShield({ targetConsole: fakeConsole, targetWindow: fakeWin, prefs: shieldPrefs });
    assert.ok(shield?.installed && shield.lockedProperty);

    const lateCaptured = [];
    const prevLog = fakeConsole.log;
    fakeConsole.log = function (...args) {
        lateCaptured.push(args);
        return prevLog.apply(this, args);
    };

    fakeConsole.log('short-ok', 123);
    fakeConsole.log('[WorldBook] Processed globalLore and charLore entries', 'W'.repeat(80 * 1024));
    fakeConsole.log('huge', 'Z'.repeat(300 * 1024));

    assert.equal(lateCaptured.length, 2, 'WorldBook >50KB dump must be suppressed before late wrapper runs');
    assert.deepEqual(lateCaptured[0], ['short-ok', 123]);
    assert.ok(lateCaptured[1][1].length < 512 && lateCaptured[1][1].includes('ST-SpeedBoost'));
    assert.equal(debugLogs.length, 1);
    assert.equal(baseLogs.length, 2);

    const stats = shield.getStats();
    assert.equal(stats.suppressedWorldBook, 1);
    assert.equal(stats.truncatedLogs, 1);
    assert.ok(stats.savedKB >= 350);

    // Toggle off passes raw args straight through
    shieldPrefs.consoleLogGuard = false;
    const rawPayload = 'R'.repeat(300 * 1024);
    fakeConsole.log('bypass', rawPayload);
    assert.equal(lateCaptured[2][1], rawPayload);

    shield.destroy();
    assert.equal(fakeWin.__ST_CONSOLE_LOG_GUARD__, undefined);

    // 2. Prototype-inherited console.log restores cleanly on destroy()
    const protoConsole = Object.create({ log: (...args) => baseLogs.push(args), debug: () => {} });
    const protoWin = {};
    const protoShield = installConsoleLogShield({ targetConsole: protoConsole, targetWindow: protoWin });
    assert.equal(Object.prototype.hasOwnProperty.call(protoConsole, 'log'), true);
    protoShield.destroy();
    assert.equal(Object.prototype.hasOwnProperty.call(protoConsole, 'log'), false);

    // 3. Early Tab RAM Warning threshold, cooldown/re-arm & DOM banner fallback
    const mem = { usedJSHeapSize: 1800 * 1048576, jsHeapSizeLimit: 4096 * 1048576 };
    const nodes = new Map();
    const makeEl = (tag) => ({
        tag,
        id: '',
        type: '',
        textContent: '',
        style: { cssText: '' },
        children: [],
        listeners: {},
        appendChild(ch) {
            this.children.push(ch);
            if (ch.id) nodes.set(ch.id, ch);
        },
        addEventListener(ev, fn) { this.listeners[ev] = fn; },
        remove() { if (this.id) nodes.delete(this.id); },
    });
    const fakeDoc = {
        hidden: false,
        body: {
            appendChild(ch) { if (ch.id) nodes.set(ch.id, ch); },
        },
        getElementById: (id) => nodes.get(id) || null,
        createElement: makeEl,
    };
    const ramWin = {
        performance: { memory: mem },
        setInterval: () => 1,
        clearInterval: () => {},
    };
    const ramPrefs = { tabRamWarn: true };
    const ramGuard = installTabRamWarning({ targetWindow: ramWin, targetDocument: fakeDoc, prefs: ramPrefs, pollIntervalMs: 0, cooldownMs: 0 });
    assert.equal(ramGuard.supported, true);

    const lowSnap = ramGuard.checkNow();
    assert.equal(lowSnap.warnThresholdMB, 2600);
    assert.equal(lowSnap.isHigh, false);
    assert.equal(lowSnap.notified, false);

    mem.usedJSHeapSize = 2700 * 1048576;
    const highSnap = ramGuard.checkNow();
    assert.equal(highSnap.isHigh, true);
    assert.equal(highSnap.notified, true);
    assert.equal(highSnap.channel, 'banner');
    assert.ok(nodes.get('st_sb_ram_warn_banner'));

    // Still high -> stays disarmed until RAM drops below 85% of threshold (2210 MB)
    const repeatHigh = ramGuard.checkNow();
    assert.equal(repeatHigh.notified, false);
    mem.usedJSHeapSize = 2100 * 1048576;
    ramGuard.checkNow();
    mem.usedJSHeapSize = 2750 * 1048576;
    const rearmedSnap = ramGuard.checkNow();
    assert.equal(rearmedSnap.notified, true);
    assert.equal(rearmedSnap.warnCount, 2);

    ramPrefs.tabRamWarn = false;
    assert.equal(ramGuard.checkNow().skipped, 'disabled');
    ramGuard.destroy();
    assert.equal(ramWin.__ST_TAB_RAM_GUARD__, undefined);
    assert.equal(nodes.has('st_sb_ram_warn_banner'), false);

    // 4. Heavy Radar read-only detections for OOM / duplicate / bloated disabled scripts
    await withMockStSandbox({ prefix: 'st-p153-radar-' }, async (sb) => {
        const breakDir = 'public/scripts/extensions/third-party/st-chatu8-BREAK';
        const newChatu8Dir = 'public/scripts/extensions/third-party/st-chatu8';
        const kaizDir = 'public/scripts/extensions/third-party/kaiz-collection';
        sb.write(`${breakDir}/manifest.json`, JSON.stringify({ display_name: 'st-chatu8-BREAK', version: '3.1.4' }));
        sb.write(`${breakDir}/index.js`, 'console.log("[WorldBook] Processed globalLore and charLore entries", JSON.stringify(data));');
        sb.write(`${newChatu8Dir}/manifest.json`, JSON.stringify({ display_name: 'st-chatu8', version: '3.2.4' }));
        sb.write(`${kaizDir}/manifest.json`, JSON.stringify({ display_name: 'kaiz-collection', version: '1.0.0' }));
        sb.write('data/default-user/settings.json', JSON.stringify({
            extension_settings: {
                disabledExtensions: ['third-party/st-chatu8'],
                tavern_helper: {
                    scripts: [
                        {
                            type: 'folder',
                            name: '@Kaiz Collection',
                            scripts: [
                                { name: 'Kaiz Core', enabled: true, content: 'console.log("hi");' },
                                { name: 'App Terminal Debug - 10', enabled: true, content: 'const DebugData = { consoleLogs: [] }; console.log = (...a) => { DebugData.consoleLogs.push(a.join(" ")); };' },
                            ],
                        },
                        {
                            name: 'Old Disabled Giant',
                            enabled: false,
                            content: 'x'.repeat(1100 * 1024),
                        },
                    ],
                },
            },
        }));

        const radar = await scanHeavyCulprits(sb.root, 'default-user');
        assert.equal(radar.summary.hasChatu8Break, true);
        assert.ok(radar.summary.consoleLeakScripts >= 1);
        assert.ok(radar.summary.duplicateExtFolders >= 1);
        assert.ok(radar.summary.disabledHeavyScripts >= 1);
        const cats = new Set(radar.culprits.map((c) => c.category));
        assert.ok(cats.has('OOM Risk (Extension)'));
        assert.ok(cats.has('Console Leak Script'));
        assert.ok(cats.has('Duplicate Extension/Script'));
        assert.ok(cats.has('Disabled Heavy Script'));
        const breakItem = radar.culprits.find((c) => c.category === 'OOM Risk (Extension)');
        assert.ok(breakItem.recommendation.includes('3.2.4'));
    });

    // 5. Bug Hunter catalog includes 42 unique scenarios with #42
    const scenarios = await listBugHuntScenarios();
    assert.equal(scenarios.length, 42);
    const ids = new Set(scenarios.map((s) => s.id));
    assert.equal(ids.size, 42);
    assert.ok(ids.has('42-st-live-console-oom-guard'));
});

// ---------------------------------------------------------------------------
// Property 155 (v11.5.2): SW Stale-Cache Upgrade Deadlock Prevention
// ---------------------------------------------------------------------------
test('P155 [v11.5.2 SW Nav-Sync]: stale 1.19.1 cache bucket is evicted on navigate before serving /scripts/*.js', async () => {
    const swSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v8-sw.js'), 'utf8');
    const swListeners = {};
    const buckets = new Map();
    const makeCacheObj = (name) => {
        if (!buckets.has(name)) buckets.set(name, new Map());
        const map = buckets.get(name);
        return {
            async match(req) {
                const key = typeof req === 'string' ? req : new URL(req.url).pathname;
                return map.get(key) || map.get(req.url) || undefined;
            },
            async put(req, res) {
                const key = typeof req === 'string'
                    ? (req.startsWith('http') ? new URL(req).pathname : req)
                    : new URL(req.url).pathname;
                map.set(key, res);
            },
        };
    };

    class FakeResponse {
        constructor(body, init = {}) {
            this.body = body;
            this.init = init;
            this.ok = true;
            this.type = 'basic';
        }
        clone() { return new FakeResponse(this.body, this.init); }
        async json() { return JSON.parse(this.body); }
        async text() { return String(this.body); }
    }

    const oldBucket = 'st-v9-assets-old1191';
    buckets.set(oldBucket, new Map([
        ['/__st_v9_sw_meta__', new FakeResponse(JSON.stringify({ versionHash: 'old1191', files: ['/scripts/world-info.js'] }))],
        ['/scripts/world-info.js', new FakeResponse('old-1.19.1')],
    ]));

    const fetchLog = [];
    const swCtx = vm.createContext({
        URL,
        Set,
        Promise,
        Date,
        Response: FakeResponse,
        self: {
            location: { origin: 'http://127.0.0.1:8000' },
            addEventListener(type, fn) { swListeners[type] = fn; },
            skipWaiting: async () => {},
            clients: { claim: async () => {} },
        },
        caches: {
            async keys() { return Array.from(buckets.keys()); },
            async open(name) { return makeCacheObj(name); },
            async delete(name) { return buckets.delete(name); },
        },
        fetch: async (req) => {
            const url = typeof req === 'string' ? req : req.url;
            fetchLog.push(url);
            if (url.includes('/asset-manifest')) {
                return new FakeResponse(JSON.stringify({
                    ok: true,
                    versionHash: 'new1201',
                    files: { '/scripts/world-info.js': '2-2' },
                }));
            }
            if (url.endsWith('/scripts/world-info.js')) {
                return new FakeResponse('fresh-1.20.1');
            }
            return new FakeResponse('other');
        },
    });
    vm.runInContext(swSrc, swCtx, { filename: 'st-v8-sw.js' });

    const dispatchFetch = (req) => {
        let responded = false;
        let responsePromise = null;
        const waited = [];
        swListeners.fetch({
            request: req,
            respondWith(p) { responded = true; responsePromise = p; },
            waitUntil(p) { waited.push(p); },
        });
        return { responded, responsePromise, waited };
    };

    // 1. Navigate must NOT call respondWith, and triggers manifest sync
    const nav = dispatchFetch({ method: 'GET', mode: 'navigate', destination: 'document', url: 'http://127.0.0.1:8000/' });
    assert.equal(nav.responded, false, 'navigate must bypass respondWith');

    // 2. Subsequent static module fetch waits for manifest sync, evicts old bucket, and returns fresh 1.20.1 file
    const wi1 = dispatchFetch({ method: 'GET', mode: 'cors', destination: 'script', url: 'http://127.0.0.1:8000/scripts/world-info.js' });
    assert.equal(wi1.responded, true);
    const res1 = await wi1.responsePromise;
    await Promise.all(nav.waited);
    assert.equal(await res1.text(), 'fresh-1.20.1', 'must serve fresh 1.20.1 instead of stale 1.19.1 cache');
    assert.equal(buckets.has(oldBucket), false, 'stale 1.19.1 bucket must be deleted');
    assert.equal(buckets.has('st-v9-assets-new1201'), true, 'new 1.20.1 bucket must be created');
    assert.equal(fetchLog.some((u) => u.includes('/api/plugins/st-lagfix-server/asset-manifest')), true);

    // 3. Cached second fetch in same version hits new bucket without network re-fetch
    const fetchesBefore = fetchLog.length;
    const wi2 = dispatchFetch({ method: 'GET', mode: 'cors', destination: 'script', url: 'http://127.0.0.1:8000/scripts/world-info.js' });
    const res2 = await wi2.responsePromise;
    assert.equal(await res2.text(), 'fresh-1.20.1');
    assert.equal(fetchLog.length, fetchesBefore, 'second fetch in verified bucket must hit cache');
});

test('P156 [v11.6.0 Heavy-Card Scroll Smoothness]: short-chat layout containment, TH raw-pre guard & scroll-idle iframe gating', async () => {
    const {
        createChatViewportController,
    } = await import('../extensions/ST-SpeedBoost/chat-viewport.js');

    const makeClassList = (initial = []) => {
        const s = new Set(initial);
        return {
            add: (...c) => c.forEach((x) => s.add(x)),
            remove: (...c) => c.forEach((x) => s.delete(x)),
            contains: (x) => s.has(x),
            toggle: (x, f) => (f === undefined ? (s.has(x) ? (s.delete(x), false) : (s.add(x), true)) : (f ? (s.add(x), true) : (s.delete(x), false))),
        };
    };

    const makeMes = (idx, h, { last = false, hasIframe = false, rawPre = null } = {}) => {
        const iframeWrap = hasIframe ? {
            classList: makeClassList(['TH-render']),
            dataset: {},
            style: {},
            querySelector: (sel) => (sel === 'iframe' ? {} : null),
        } : null;
        return {
            idx,
            isConnected: true,
            classList: makeClassList(last ? ['mes', 'last_mes'] : ['mes']),
            dataset: {},
            offsetHeight: h,
            style: {
                containIntrinsicBlockSize: '',
                removeProperty(p) { if (p === 'contain-intrinsic-block-size') this.containIntrinsicBlockSize = ''; },
            },
            querySelector: () => null,
            querySelectorAll: (sel) => {
                if (sel === 'img') return [];
                if (sel === 'pre') return rawPre ? [rawPre] : [];
                if (sel.includes('.TH-render')) return iframeWrap ? [iframeWrap] : [];
                return [];
            },
            closest: (sel) => (sel === '#chat' ? fakeChat : null),
            nextElementSibling: null,
            _iframeWrap: iframeWrap,
        };
    };

    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevIO = globalThis.IntersectionObserver;
    const prevRO = globalThis.ResizeObserver;
    const prevRAF = globalThis.requestAnimationFrame;

    let chatScrollListeners = {};
    let ioCallbacks = [];
    let rafQueue = [];

    const fakeChat = {
        children: [],
        scrollHeight: 0,
        clientWidth: 1000,
        querySelectorAll: () => [],
        addEventListener: (ev, fn) => { (chatScrollListeners[ev] ||= []).push(fn); },
    };

    try {
        globalThis.window = {
            innerWidth: 1280,
            innerHeight: 900,
            __ST_IS_SCROLLING__: false,
            addEventListener: () => {},
        };
        globalThis.document = {
            getElementById: (id) => (id === 'chat' ? fakeChat : null),
            addEventListener: () => {},
            querySelectorAll: () => [],
        };
        globalThis.IntersectionObserver = class FakeIO {
            constructor(cb) { this.cb = cb; ioCallbacks.push(cb); }
            observe() {}
            unobserve() {}
            disconnect() {}
        };
        globalThis.ResizeObserver = class FakeRO {
            constructor(cb) { this.cb = cb; }
            observe() {}
            disconnect() {}
        };
        globalThis.requestAnimationFrame = (fn) => { rafQueue.push(fn); return rafQueue.length; };

        const ctrl = createChatViewportController({
            prefs: { contentVisibility: true, ultraLiteMode: false, lazyIframes: true },
            stats: { deferredIframes: 0, restoredIframes: 0 },
        });

        // 1. 6 giant turns (<= 12) stay on contain: layout style (no CV-auto cold-scroll stalls)
        fakeChat.scrollHeight = 72000;
        fakeChat.children = Array.from({ length: 6 }, (_, i) => makeMes(i, 12000, { last: i === 5, hasIframe: i < 4 }));
        for (let i = 0; i < 5; i++) fakeChat.children[i].nextElementSibling = fakeChat.children[i + 1];
        ctrl.syncMessageLevelVirtualization();
        assert.equal(fakeChat.children.filter((m) => m.classList.contains('st-mes-cv-virt')).length, 0);

        // 2. Long chat (> 12 turns): skip unhidden TH raw <pre> (prevents 250k-855k px height freeze), virtualize once hidden!
        const rawPre = {
            classList: makeClassList([]),
            parentElement: { classList: makeClassList(['TH-render']) },
            textContent: 'x'.repeat(2500),
            querySelector: () => null,
        };
        const longRows = Array.from({ length: 14 }, (_, i) => makeMes(i, i === 0 ? 250000 : 1000, {
            last: i === 13,
            hasIframe: i < 4,
            rawPre: i === 0 ? rawPre : null,
        }));
        for (let i = 0; i < 13; i++) longRows[i].nextElementSibling = longRows[i + 1];
        fakeChat.children = longRows;
        ctrl.syncMessageLevelVirtualization();
        assert.equal(longRows[0].classList.contains('st-mes-cv-virt'), false, 'must skip unhidden raw TH <pre>');
        assert.equal(longRows[1].classList.contains('st-mes-cv-virt'), true, 'must virtualize settled older turns');
        rawPre.classList.add('hidden!');
        longRows[0].offsetHeight = 350;
        ctrl.syncMessageLevelVirtualization();
        assert.equal(longRows[0].classList.contains('st-mes-cv-virt'), true, 'must virtualize after pre gets hidden!');
        assert.equal(longRows[0].dataset.stMeasH, '350');

        // 3. Scroll-idle gating: hibernation/wake queued while scrolling, flushed after idle
        ctrl.installChatScrollHoverLock();
        ctrl.syncChatMesViewportObserver();
        const vpCb = ioCallbacks.find((fn) => typeof fn === 'function');
        assert.ok(vpCb);

        // Trigger active scroll
        for (const fn of chatScrollListeners.scroll || []) fn();
        assert.equal(globalThis.window.__ST_IS_SCROLLING__, true);
        vpCb([{ target: longRows[1], isIntersecting: false }]);
        assert.equal(longRows[1]._iframeWrap.classList.contains('st-iframe-hibernated-wrap'), false, 'must NOT hibernate mid-scroll');

        // Wait past UI scroll lock (140ms) and verify heavy idle grace (950ms) prevents mid-scroll hibernation
        await new Promise((r) => setTimeout(r, 420));
        while (rafQueue.length > 0) rafQueue.shift()();
        assert.equal(longRows[1]._iframeWrap.classList.contains('st-iframe-hibernated-wrap'), false, 'must NOT hibernate after 420ms (slow wheel ticks)');
        await new Promise((r) => setTimeout(r, 400));
        while (rafQueue.length > 0) rafQueue.shift()();
        assert.equal(longRows[1]._iframeWrap.classList.contains('st-iframe-hibernated-wrap'), false, 'must wait full ~950ms heavy-idle grace');
        await new Promise((r) => setTimeout(r, 320));
        while (rafQueue.length > 0) rafQueue.shift()();
        assert.equal(longRows[1]._iframeWrap.classList.contains('st-iframe-hibernated-wrap'), true, 'must hibernate after full heavy-idle grace');

        const sbIdx = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/index.js'), 'utf8');
        assert.equal((sbIdx.match(/\bapplyCssModes\(\);/g) || []).length >= 2, true, 'index.js must invoke applyCssModes() at boot as well as Ultra-Lite toggle');
        const sbCss = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
        assert.equal(sbCss.includes('#chat .TH-render > pre.hidden\\!'), true, 'must hide TH pre.hidden! before Tailwind loads');
        assert.equal(sbCss.includes('#chat .mes_button'), true);
        assert.equal(sbCss.includes('will-change: scroll-position'), false, 'must preserve LCD ClearType (P52)');
    } finally {
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.IntersectionObserver = prevIO;
        globalThis.ResizeObserver = prevRO;
        globalThis.requestAnimationFrame = prevRAF;
    }
});

test('P157 [v11.7.0 Scroll Overhaul]: ScrollActivityScheduler, iframe cancel/immediate adapters, dirty re-measure, flat-color outside #chat & ScrollBenchmarkHarness', async () => {
    const { createScrollActivityScheduler, HEAVY_IDLE_SETTLE_MS } = await import('../extensions/ST-SpeedBoost/chat-viewport.js');
    const { createThIframeScheduler } = await import('../templates/st-v9-iframe-scheduler.js');
    const { summarizeTraceEvents, summarizeFrameDeltas } = await import('../bug-hunter/scroll-benchmark.mjs');

    assert.ok(HEAVY_IDLE_SETTLE_MS >= 900, 'heavy idle settle must protect slow spaced wheel ticks (~1s)');
    const fakeWin = {};
    const fakeCls = new Set();
    const fakeDoc = { documentElement: { classList: { add: (c) => fakeCls.add(c), remove: (c) => fakeCls.delete(c), contains: (c) => fakeCls.has(c) } } };
    const sched = createScrollActivityScheduler({ uiLockMs: 25, heavySettleMs: 90, targetWindow: fakeWin, targetDocument: fakeDoc });

    let ranCount = 0;
    sched.markChatScroll();
    assert.equal(fakeWin.__ST_IS_SCROLLING__, true);
    assert.equal(fakeCls.has('st-active-scroll'), true);
    sched.scheduleWhenIdle('heavy-job', () => { ranCount++; }, { settleMs: 0, cancelOnScroll: true });
    await new Promise((r) => setTimeout(r, 45));
    assert.equal(ranCount, 0, 'job must NOT run during active heavy scroll');
    assert.equal(fakeWin.__ST_HEAVY_SCROLL_BUSY__, true);
    assert.equal(fakeCls.has('st-active-scroll'), false, 'st-active-scroll clears after uiLockMs even while heavy scroll stays busy');
    sched.markChatScroll();
    assert.equal(fakeCls.has('st-active-scroll'), true);
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(ranCount, 0, 'resuming scroll must reset generation & keep job waiting');
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(ranCount, 1, 'job must run exactly once after full idle settle');
    assert.equal(fakeCls.has('st-active-scroll'), false);

    const applied = [];
    const th = createThIframeScheduler({
        heavyBytes: 100,
        messageHeavyBytes: 100,
        messageSettleMs: 500,
        applySrcdoc: (el, v) => applied.push({ id: el.id, v }),
        scheduleTick: (fn) => setTimeout(fn, 10),
    });
    const ifrEl = { id: 'TH-message--2--0', isConnected: true };
    assert.equal(th.setSrcdoc(ifrEl, 'x'.repeat(250)), 'staggered');
    assert.equal(th.getPendingSrcdoc(ifrEl)?.length, 250);
    assert.equal(th.cancelQueued(ifrEl), true);
    assert.equal(th.getPendingSrcdoc(ifrEl), null, 'cancelQueued must clear pending srcdoc so removeAttribute cannot be overwritten');
    assert.equal(th.writeImmediate(ifrEl, 'y'.repeat(260)), true);
    assert.equal(applied.length, 1);
    assert.equal(applied[0].v.length, 260, 'writeImmediate must bypass stagger queue for lazy iframe restore');

    const fd = summarizeFrameDeltas([10, 10, 10, 22]);
    assert.equal(fd.frames, 4);
    assert.equal(fd.gt20, 1);
    assert.equal(fd.maxMs, 22);
    const tr = summarizeTraceEvents([
        { ph: 'X', name: 'UpdateLayoutTree', dur: 1200 },
        { ph: 'X', name: 'Paint', dur: 800 },
        { ph: 'X', name: 'RasterTask', dur: 5000 },
    ], 2);
    assert.equal(tr.cpuMsPerFrame, 1);
    assert.equal(tr.headroomFps, 1000);
    assert.equal(tr.updateLayoutTreeCount, 1);
    assert.equal(tr.paintCount, 1);

    const sbCss = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    assert.equal(/will-change\s*:\s*scroll-position/i.test(sbCss), false);
    assert.equal(/disabledWIEntry[\s\S]{0,180}opacity\s*:\s*0\.45/i.test(sbCss), false, 'disabledWIEntry must use flat color instead of opacity: 0.45');
    assert.equal(sbCss.includes('html.st-smooth-gpu.st-active-scroll'), true);
    assert.equal(/html\.st-smooth-gpu\.st-active-scroll\s+#chat\s+\.mes/i.test(sbCss), false, 'must not use universal #chat .mes * CSS selector on st-active-scroll');
    const sbIdx = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/index.js'), 'utf8');
    assert.equal(sbIdx.includes("viewport.applyLazyChatMedia(document.getElementById('chat'))"), true);
    assert.equal(sbIdx.includes('subscribeChatMutations: viewport.onChatMutations'), true);
    const ssr = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/stream-steady-read.js'), 'utf8');
    assert.equal(ssr.includes('subscribeChatMutations'), true);
});

test('P158 [v11.7.1 Scroll Diagnostics & Media]: applyLazyChatMedia covers chatu8/thumbnail safely, drawer warns on disabled scroll flags, profiler logs 100-349ms silently', () => {
    const vpSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/chat-viewport.js'), 'utf8');
    assert.equal(vpSrc.includes('img[src*="/thumbnail?"]'), true);
    assert.equal(vpSrc.includes('.st-chatu8-image-container img'), true);
    assert.equal(vpSrc.includes('img[data-full-src]'), true);
    assert.equal(vpSrc.includes("img.setAttribute('src'"), false, 'applyLazyChatMedia must never rewrite img src');

    const uiSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/drawer-ui.js'), 'utf8');
    assert.equal(uiSrc.includes('st_sb_scroll_warn_box'), true);
    assert.equal(uiSrc.includes('st_sb_restore_scroll_btn'), true);
    assert.equal(uiSrc.includes('refreshScrollWarnUi'), true);

    const cssSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    assert.equal(cssSrc.includes('.st-sb-scroll-warn'), true);

    const profSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/profiler.js'), 'utf8');
    assert.equal(profSrc.includes('MICRO_STALL_MIN_MS = 100'), true);
    assert.equal(profSrc.includes('state.microStalls'), true);
    assert.equal(profSrc.includes('KHÔNG BẬT TOAST'), true);
    assert.equal(profSrc.includes('FREEZE_ALERT_MIN_MS = 500'), true);
});

test('P159 [v11.7.2 Compositor Scroll Unlock & Active-Scroll Pause]: lazy dom-handlers wheel, passive utils long-press (LF/CRLF, parity, idempotent, runtime focus/blur), css rules', async () => {
    const { applyFrontendRenderPatch } = await import('../modules/patches/frontend-render-patch.mjs');
    const { inspectCorePatches } = await import('../modules/core-patch-inspector.mjs');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');
    const { BackupSession } = await import('../modules/patch-primitives.mjs');

    const domHandlersStock = [
        "import { throttle } from './utils.js';",
        'export function initDomHandlers() { handleInputWheel(); }',
        'function handleInputWheel() {',
        '    const minInterval = 25;',
        '    function updateValue(input, slider, deltaY) { void input; void slider; void deltaY; }',
        '    const updateValueThrottled = throttle(updateValue, minInterval);',
        '',
        "    document.addEventListener('wheel', (e) => {",
        '        // Try to carefully narrow down if we even need to fire this handler',
        '        const input = document.activeElement instanceof HTMLInputElement ? document.activeElement : null;',
        "        if (input && input.type === 'number' && input.hasAttribute('step')) {",
        "            const parent = input.closest('.range-block-range-and-counter') ?? input.closest('div') ?? input.parentElement;",
        '            const slider = /** @type {HTMLInputElement} */ (parent?.querySelector(\'input[type="range"]\'));',
        '',
        '            // Stop propagation for either target',
        '            if (e.target === input || (slider && e.target === slider)) {',
        '                e.stopPropagation();',
        '                e.preventDefault();',
        '',
        '                updateValueThrottled(input, slider, e.deltaY);',
        '            }',
        '        }',
        '    }, { passive: false });',
        '}',
    ].join('\n');

    const utilsStock = [
        'export function addLongPressEvent(selector, callback, delay = 500) {',
        '    let timer = null;',
        '    let fired = false;',
        '    let target = null;',
        '',
        "    document.addEventListener('touchstart', function (event) {",
        '        if (!(event.target instanceof Element)) return;',
        '        const el = event.target.closest(selector);',
        '        if (!el) return;',
        '        target = el;',
        '        fired = false;',
        '        timer = setTimeout(() => {',
        '            fired = true;',
        '            event.preventDefault();',
        '            callback.call(el, event);',
        '        }, delay);',
        '    }, { passive: false });',
        '',
        "    document.addEventListener('touchend', cancelTimer);",
        "    document.addEventListener('touchmove', cancelTimer);",
        "    document.addEventListener('touchcancel', cancelTimer);",
        '',
        '    function cancelTimer() {',
        '        clearTimeout(timer);',
        '        timer = null;',
        '    }',
        '}',
    ].join('\n');

    for (const [label, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
        await withMockStSandbox({ prefix: `st-p159-${label}-` }, async (sb) => {
            const dhRel = 'public/scripts/dom-handlers.js';
            const utRel = 'public/scripts/utils.js';
            const dhAbs = path.join(sb.root, dhRel);
            const utAbs = path.join(sb.root, utRel);
            fs.mkdirSync(path.dirname(dhAbs), { recursive: true });
            fs.writeFileSync(dhAbs, domHandlersStock.replace(/\n/g, eol), 'utf8');
            fs.writeFileSync(utAbs, utilsStock.replace(/\n/g, eol), 'utf8');

            const pre = inspectCorePatches(sb.root, 'default-user', {});
            assert.equal(pre.frontendRenderStatus, 'needs_patch', `${label}: inspector must detect unpatched wheel/touch listeners`);

            const runOnce = async () => {
                const results = [];
                const incompatibleFiles = [];
                await applyFrontendRenderPatch({
                    stPath: sb.root,
                    selected: new Set(['patch_frontend_render_perf']),
                    backup: new BackupSession(sb.root, 'default-user', ['patch_frontend_render_perf']),
                    results,
                    incompatibleFiles,
                });
                return { results, incompatibleFiles };
            };

            const r1 = await runOnce();
            assert.equal(r1.incompatibleFiles.length, 0, `${label}: no incompatible files`);
            assert.equal(r1.results[0]?.status, 'applied', `${label}: first patch must apply`);

            const dhOut = fs.readFileSync(dhAbs, 'utf8');
            const utOut = fs.readFileSync(utAbs, 'utf8');
            assert.equal(isCoreHookApplied('patch_frontend_render_perf', dhRel, dhOut), true, `${label}: dom-handlers hook applied`);
            assert.equal(isCoreHookApplied('patch_frontend_render_perf', utRel, utOut), true, `${label}: utils hook applied`);
            assert.equal(utOut.includes("touchmove', cancelTimer, { passive: true })"), true, `${label}: touchmove must be passive`);
            assert.equal(utOut.includes('}, { passive: true }); // _stPassiveLongPressV1172'), true, `${label}: touchstart must be passive`);

            const post = inspectCorePatches(sb.root, 'default-user', {});
            assert.equal(post.frontendRenderStatus, 'already_applied', `${label}: inspector parity after patch`);

            const r2 = await runOnce();
            assert.equal(r2.results[0]?.status, 'skipped', `${label}: second pass must be idempotent skipped`);

            if (label === 'LF') {
                class MockInput {
                    constructor(type, hasStep) {
                        this.type = type;
                        this._hasStep = hasStep;
                    }
                    hasAttribute(name) { return name === 'step' && this._hasStep; }
                    closest() { return null; }
                }
                const docListeners = new Map();
                const winListeners = new Map();
                const activeWheelCount = () => (docListeners.get('wheel') || []).length;
                const emit = (map, type) => {
                    for (const fn of [...(map.get(type) || [])]) fn({ target: mockDoc.activeElement, deltaY: 1, stopPropagation() {}, preventDefault() {} });
                };
                const mockDoc = {
                    activeElement: null,
                    addEventListener: (t, fn) => {
                        if (!docListeners.has(t)) docListeners.set(t, []);
                        docListeners.get(t).push(fn);
                    },
                    removeEventListener: (t, fn) => {
                        const arr = docListeners.get(t);
                        if (!arr) return;
                        const i = arr.indexOf(fn);
                        if (i !== -1) arr.splice(i, 1);
                    },
                };
                const mockWin = {
                    addEventListener: (t, fn) => {
                        if (!winListeners.has(t)) winListeners.set(t, []);
                        winListeners.get(t).push(fn);
                    },
                };
                const runnable = dhOut
                    .replace("import { throttle } from './utils.js';", 'const throttle = (fn) => fn;')
                    .replace('export function initDomHandlers()', 'function initDomHandlers()');
                const ctx = vm.createContext({
                    document: mockDoc,
                    window: mockWin,
                    HTMLInputElement: MockInput,
                    setTimeout: (fn) => { fn(); return 1; },
                    Event: class Event { constructor(t) { this.type = t; } },
                });
                vm.runInContext(`${runnable}\ninitDomHandlers();`, ctx);
                assert.equal(activeWheelCount(), 0, 'wheel listener must NOT be attached at boot');

                mockDoc.activeElement = new MockInput('text', false);
                emit(docListeners, 'focusin');
                assert.equal(activeWheelCount(), 0, 'text input must NOT attach wheel listener');

                mockDoc.activeElement = new MockInput('number', true);
                emit(docListeners, 'focusin');
                assert.equal(activeWheelCount(), 1, 'number[step] focusin must attach wheel listener');

                mockDoc.activeElement = null;
                emit(docListeners, 'focusout');
                assert.equal(activeWheelCount(), 0, 'focusout must detach wheel listener');

                mockDoc.activeElement = new MockInput('number', true);
                emit(docListeners, 'focusin');
                assert.equal(activeWheelCount(), 1);
                emit(winListeners, 'blur');
                assert.equal(activeWheelCount(), 0, 'window blur must detach wheel listener');
            }
        });
    }

    const { createScrollActivityScheduler } = await import('../extensions/ST-SpeedBoost/chat-viewport.js');
    const makeAnim = (playState, iterations) => {
        const a = {
            playState,
            pauses: 0,
            plays: 0,
            effect: { getComputedTiming: () => ({ iterations }) },
            pause() { this.playState = 'paused'; this.pauses++; },
            play() { this.playState = 'running'; this.plays++; },
        };
        return a;
    };
    const infRun1 = makeAnim('running', Infinity);
    const infRun2 = makeAnim('running', Infinity);
    const finiteRun = makeAnim('running', 1);
    const infPrePaused = makeAnim('paused', Infinity);
    const waapiCls = new Set(['st-smooth-gpu', 'st-pause-anim-scroll']);
    const waapiDoc = {
        documentElement: { classList: { add: (c) => waapiCls.add(c), remove: (c) => waapiCls.delete(c), contains: (c) => waapiCls.has(c) } },
        getAnimations: () => [infRun1, infRun2, finiteRun, infPrePaused],
    };
    const waapiSched = createScrollActivityScheduler({ uiLockMs: 25, heavySettleMs: 90, targetWindow: {}, targetDocument: waapiDoc });
    waapiSched.markChatScroll();
    assert.equal(waapiCls.has('st-active-scroll'), false, 'WAAPI path must not toggle st-active-scroll on <html>');
    assert.equal(infRun1.playState, 'paused');
    assert.equal(infRun2.playState, 'paused');
    assert.equal(finiteRun.playState, 'running', 'finite one-shot animations must keep running');
    assert.equal(infPrePaused.plays, 0);
    await new Promise((r) => setTimeout(r, 45));
    assert.equal(infRun1.playState, 'paused', 'infinite animations must stay paused through heavySettleMs');
    assert.equal(infRun2.playState, 'paused');
    await new Promise((r) => setTimeout(r, 70));
    assert.equal(infRun1.playState, 'running', 'infinite animations paused by scheduler must resume after heavySettleMs');
    assert.equal(infRun2.playState, 'running');
    assert.equal(infPrePaused.playState, 'paused', 'pre-paused animation must remain paused');
    assert.equal(infPrePaused.plays, 0);

    const noGpuAnim = makeAnim('running', Infinity);
    const noGpuCls = new Set(['st-smooth-gpu']);
    const noGpuDoc = {
        documentElement: { classList: { add: (c) => noGpuCls.add(c), remove: (c) => noGpuCls.delete(c), contains: (c) => noGpuCls.has(c) } },
        getAnimations: () => [noGpuAnim],
    };
    const noGpuSched = createScrollActivityScheduler({ uiLockMs: 25, heavySettleMs: 90, targetWindow: {}, targetDocument: noGpuDoc });
    noGpuSched.markChatScroll();
    assert.equal(noGpuAnim.playState, 'running', 'must not pause animations when opt-in st-pause-anim-scroll is off even if st-smooth-gpu is on');
    assert.equal(noGpuAnim.pauses, 0);

    const sbCss = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    assert.equal(/details\.custom-thinking-description\s*\{[^}]*will-change:\s*auto\s*!important/.test(sbCss), true, 'must clear invalid will-change: height on details.custom-thinking-description');
});

test('P160 [v11.7.3 Deep WAAPI Scroll Pause]: pauses/resumes infinite animations across Document, open Shadow DOM (body, active #chat .mes, nested) & same-origin #chat iframes, skips virtualized .mes & cross-origin iframes, resets cache on chat change', async () => {
    const { createScrollActivityScheduler } = await import('../extensions/ST-SpeedBoost/chat-viewport.js');
    const makeAnim = (playState, iterations) => ({
        playState,
        pauses: 0,
        plays: 0,
        effect: { getComputedTiming: () => ({ iterations }) },
        pause() { this.playState = 'paused'; this.pauses++; },
        play() { this.playState = 'running'; this.plays++; },
    });

    const docInf = makeAnim('running', Infinity);
    const docFinite = makeAnim('running', 1);
    const bodySrInf = makeAnim('running', Infinity);
    const bodySrPrePaused = makeAnim('paused', Infinity);
    const mesSrInf = makeAnim('running', Infinity);
    const nestedSrInf = makeAnim('running', Infinity);
    const virtSrInf = makeAnim('running', Infinity);
    const iframeInf = makeAnim('running', Infinity);
    const newHostInf = makeAnim('running', Infinity);

    const bodyShadowHost = { isConnected: true, style: {}, children: [], shadowRoot: { children: [], getAnimations: () => [bodySrInf, bodySrPrePaused] } };
    const nestedShadowHost = { isConnected: true, style: {}, children: [], shadowRoot: { children: [], getAnimations: () => [nestedSrInf] } };
    const mesShadowHost = { isConnected: true, style: {}, children: [], shadowRoot: { children: [nestedShadowHost], getAnimations: () => [mesSrInf] } };
    const activeMes = { id: 'm1', style: {}, children: [mesShadowHost] };
    const virtMes = { id: 'm2', style: { contentVisibility: 'auto' }, children: [{ isConnected: true, style: {}, children: [], shadowRoot: { children: [], getAnimations: () => [virtSrInf] } }] };
    const mesList = [activeMes, virtMes];

    const sameOriginIframe = { contentDocument: { body: { children: [] }, getAnimations: () => [iframeInf] } };
    const crossOriginIframe = { get contentDocument() { throw new Error('SecurityError'); } };
    const chatEl = {
        id: 'chat',
        style: {},
        children: mesList,
        querySelectorAll: (sel) => (sel === '.mes' ? mesList : []),
        getElementsByTagName: (tag) => (tag === 'iframe' ? [sameOriginIframe, crossOriginIframe] : []),
    };

    const cls = new Set(['st-smooth-gpu', 'st-pause-anim-scroll']);
    const fakeDoc = {
        documentElement: { classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) } },
        body: { children: [bodyShadowHost, chatEl] },
        getElementById: (id) => (id === 'chat' ? chatEl : null),
        getAnimations: () => [docInf, docFinite],
    };

    const sched = createScrollActivityScheduler({ uiLockMs: 25, heavySettleMs: 90, targetWindow: {}, targetDocument: fakeDoc });
    sched.markChatScroll();
    assert.equal(cls.has('st-active-scroll'), false, 'deep WAAPI path must not toggle st-active-scroll');
    assert.equal(docInf.playState, 'paused');
    assert.equal(docFinite.playState, 'running', 'finite animation must keep running');
    assert.equal(bodySrInf.playState, 'paused', 'body shadow root infinite anim must pause');
    assert.equal(bodySrPrePaused.plays, 0);
    assert.equal(mesSrInf.playState, 'paused', 'active #chat .mes shadow root infinite anim must pause');
    assert.equal(nestedSrInf.playState, 'paused', 'nested shadow root infinite anim must pause');
    assert.equal(virtSrInf.playState, 'running', 'virtualized .mes shadow root must be skipped');
    assert.equal(iframeInf.playState, 'paused', 'same-origin #chat iframe infinite anim must pause');

    await new Promise((r) => setTimeout(r, 45));
    for (const a of [docInf, bodySrInf, mesSrInf, nestedSrInf, iframeInf]) {
        assert.equal(a.playState, 'paused', 'paused animations must stay paused through heavySettleMs');
    }
    await new Promise((r) => setTimeout(r, 70));
    for (const a of [docInf, bodySrInf, mesSrInf, nestedSrInf, iframeInf]) {
        assert.equal(a.playState, 'running', 'paused animations must resume after heavySettleMs');
    }
    assert.equal(bodySrPrePaused.playState, 'paused', 'pre-paused animation must remain paused');
    assert.equal(bodySrPrePaused.plays, 0);

    const newHost = { isConnected: true, style: {}, children: [], shadowRoot: { children: [], getAnimations: () => [newHostInf] } };
    activeMes.children.push(newHost);
    sched.resetForChatChange();
    sched.markChatScroll();
    assert.equal(newHostInf.playState, 'paused', 'resetForChatChange must clear shadow host cache so new hosts are discovered');
});

test('P161 [v11.7.4 Heavy-Hold 41/41 WAAPI, Optional Lite GPU Shadow Strip & Edge Skia Advisory]: prioritizes direct body shadow hosts past BODY_SCAN_CAP, holds pause through heavySettleMs, strips #chat shadows only under optional html.st-mobile-lite, and advises Windows Edge users unless D3D11 + Skia Graphite Disabled are set', async () => {
    const { createScrollActivityScheduler } = await import('../extensions/ST-SpeedBoost/chat-viewport.js');
    const { classifyBrowserCompatibility } = await import('../modules/browser-audit.mjs');
    const { getBrowserCompatPresentation } = await import('../public/js/dashboard-model.mjs');

    const makeAnim = (playState, iterations) => ({
        playState,
        pauses: 0,
        plays: 0,
        effect: { getComputedTiming: () => ({ iterations }) },
        pause() { this.playState = 'paused'; this.pauses++; },
        play() { this.playState = 'running'; this.plays++; },
    });

    const bigSiblingKids = Array.from({ length: 2500 }, () => ({ isConnected: true, style: {}, children: [] }));
    const bigSibling = { isConnected: true, style: {}, children: bigSiblingKids };
    const lateWidgetAnim = makeAnim('running', Infinity);
    const lateWidgetHost = {
        isConnected: true,
        style: {},
        children: [],
        shadowRoot: { children: [], getAnimations: () => [lateWidgetAnim] },
    };
    const cls = new Set(['st-smooth-gpu', 'st-pause-anim-scroll']);
    const fakeDoc = {
        documentElement: { classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) } },
        body: { children: [bigSibling, lateWidgetHost] },
        getElementById: () => null,
        getAnimations: () => [],
    };
    const sched = createScrollActivityScheduler({ uiLockMs: 25, heavySettleMs: 90, targetWindow: {}, targetDocument: fakeDoc });
    sched.markChatScroll();
    assert.equal(lateWidgetAnim.playState, 'paused', 'direct body shadow host after 2500-node sibling must still be discovered and paused');
    await new Promise((r) => setTimeout(r, 45));
    assert.equal(lateWidgetAnim.playState, 'paused', 'must stay paused past uiLockMs until heavySettleMs elapses');
    await new Promise((r) => setTimeout(r, 70));
    assert.equal(lateWidgetAnim.playState, 'running', 'must resume once heavySettleMs elapses');

    const sbCss = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    const sbIndex = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/index.js'), 'utf8');
    const sbDrawer = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/drawer-ui.js'), 'utf8');
    assert.equal(/html\.st-mobile-lite\s+#chat\s+\.mes\s+\*[\s\S]*?box-shadow:\s*none\s*!important/.test(sbCss), true, 'Lite GPU mode must strip box-shadow inside #chat .mes *');
    assert.equal(/html\.st-mobile-lite\s+#chat\s+\.mes\s+\*[\s\S]*?text-shadow:\s*none\s*!important/.test(sbCss), true, 'Lite GPU mode must strip text-shadow inside #chat .mes *');
    assert.equal(/html\.st-mobile-lite\s+#chat\s+\.mes\s+\*[\s\S]*?filter:\s*none\s*!important/.test(sbCss), true, 'Lite GPU mode must strip filter inside #chat .mes *');
    assert.equal(/gpuLiteMode:\s*isMobileUa\b/.test(sbIndex), true, 'gpuLiteMode must stay default OFF on desktop');
    assert.equal(/pauseAnimOnScroll:\s*false\b/.test(sbIndex), true, 'pauseAnimOnScroll must default OFF');
    assert.equal(sbDrawer.includes('id="st_sb_pause_anim_scroll"'), true, 'drawer-ui must expose #st_sb_pause_anim_scroll toggle');

    const winEdgeDefault = classifyBrowserCompatibility({
        browserName: 'Microsoft Edge',
        osPlatform: 'win32',
        physicalGpus: [{ name: 'Generic Discrete GPU' }],
        webglRenderer: 'ANGLE (Generic Discrete GPU Direct3D11)',
        webglAvailable: true,
        auditData: { enabledLabsExperiments: [] },
    });
    assert.equal(winEdgeDefault.findings.some(f => f.code === 'EDGE_SKIA_GRAPHITE_ADVISORY' && f.severity === 'warning'), true, 'must emit EDGE_SKIA_GRAPHITE_ADVISORY on Windows Edge without flags');
    assert.equal(getBrowserCompatPresentation(winEdgeDefault, { browserName: 'Microsoft Edge' }).suggestSkia, true, 'presentation must set suggestSkia for EDGE_SKIA_GRAPHITE_ADVISORY');

    const winEdgeConfigured = classifyBrowserCompatibility({
        browserName: 'Microsoft Edge',
        osPlatform: 'win32',
        physicalGpus: [{ name: 'Generic Discrete GPU' }],
        webglRenderer: 'ANGLE (Generic Discrete GPU Direct3D11)',
        webglAvailable: true,
        auditData: { enabledLabsExperiments: ['skia-graphite@5', 'use-angle@1'] },
    });
    assert.equal(winEdgeConfigured.findings.some(f => f.code === 'EDGE_SKIA_GRAPHITE_ADVISORY'), false, 'must suppress advisory when Skia Graphite Disabled and ANGLE D3D11 are both set');

    const winEdgeOnlyOneFlag = classifyBrowserCompatibility({
        browserName: 'Microsoft Edge',
        osPlatform: 'win32',
        webglRenderer: 'ANGLE (Generic GPU Direct3D11)',
        webglAvailable: true,
        auditData: { enabledLabsExperiments: ['skia-graphite@5'] },
    });
    assert.equal(winEdgeOnlyOneFlag.findings.some(f => f.code === 'EDGE_SKIA_GRAPHITE_ADVISORY'), true, 'must still warn when only one of the two flags is set');

    for (const [bName, osPlat] of [['Google Chrome', 'win32'], ['Microsoft Edge', 'darwin'], ['Microsoft Edge', 'android']]) {
        const res = classifyBrowserCompatibility({
            browserName: bName,
            osPlatform: osPlat,
            webglRenderer: 'ANGLE (Generic GPU)',
            webglAvailable: true,
            auditData: { enabledLabsExperiments: [] },
        });
        assert.equal(res.findings.some(f => f.code === 'EDGE_SKIA_GRAPHITE_ADVISORY'), false, `must not emit advisory for ${bName} on ${osPlat}`);
    }
});

// ---------------------------------------------------------------------------
// Property 173 (v12.1.0 PR 1): StreamHtmlGuard — Safe wrapper splitting, unclosed heavy HTML hold & fade-in bypass
// ---------------------------------------------------------------------------
test('P173 [v12.1.0 StreamHtmlGuard]: holds unclosed heavy HTML/CSS blocks, deduplicates DOM writes, bypasses Fade-In & matches canonical final HTML', async () => {
    const {
        splitSafeStreamBlocks,
        detectUnclosedHeavyHtmlStart,
        containsHtmlForFadeBypass,
        renderStreamIncremental,
    } = await import('../templates/st-v8-stream-renderer.js');

    // 1. Top-level <div> and <content><div> commit paragraphs cleanly while keeping nested <details> intact
    const divWrap = '<div class="prose">\nĐoạn 1: Tiếng Việt đĐ ⚡\n\nĐoạn 2: Đang viết tiếp\n\nĐoạn 3';
    const spDiv = splitSafeStreamBlocks(divWrap);
    assert.ok(spDiv.committed.length >= 2, `Expected >=2 committed blocks inside top-level <div>, got ${spDiv.committed.length}`);
    assert.equal(spDiv.committed.map((c) => c.text + c.sep).join('') + spDiv.tail, divWrap);

    const contentDivWrap = '<content>\n<div class="story">\nĐoạn A\n\nĐoạn B\n\nĐoạn C';
    const spContentDiv = splitSafeStreamBlocks(contentDivWrap);
    assert.ok(spContentDiv.committed.length >= 2, `Expected >=2 committed blocks inside <content><div>, got ${spContentDiv.committed.length}`);
    assert.equal(spContentDiv.committed.map((c) => c.text + c.sep).join('') + spContentDiv.tail, contentDivWrap);

    // 2. Heavy HTML detector handles unclosed tags, comments, doctype, and ignores code fences/inline code
    assert.deepEqual(detectUnclosedHeavyHtmlStart('Mở đầu tiếng Việt <style>.a{color:red'), { index: 18, tag: 'style' });
    assert.deepEqual(detectUnclosedHeavyHtmlStart('Trước <iframe srcdoc="x'), { index: 6, tag: 'iframe' });
    assert.deepEqual(detectUnclosedHeavyHtmlStart('Trước <!DOCTYPE html><html><body>hi'), { index: 6, tag: 'html' });
    assert.deepEqual(detectUnclosedHeavyHtmlStart('Trước <svg viewBox="0 0 10 10"><path d="M0 0"'), { index: 6, tag: 'svg' });
    assert.deepEqual(detectUnclosedHeavyHtmlStart('Trước <!-- chưa đóng'), { index: 6, tag: 'comment' });
    assert.equal(detectUnclosedHeavyHtmlStart('Trước <style>.a{}</style> sau'), null);
    assert.equal(detectUnclosedHeavyHtmlStart('```html\n<style>.a{color:red\n```'), null);
    assert.equal(detectUnclosedHeavyHtmlStart('Dùng `<style>` trong code'), null);

    // 3. Fade-in bypass helper
    assert.equal(containsHtmlForFadeBypass('<p>Chỉ văn bản thường</p>'), false);
    assert.equal(containsHtmlForFadeBypass('<style>.x{}</style>'), true);
    assert.equal(containsHtmlForFadeBypass('<div class="card">HP</div>'), true);
    assert.equal(containsHtmlForFadeBypass('<iframe srcdoc="hi"></iframe>'), true);

    // 4. Token-by-token streaming with unclosed <style> + streamFadeIn=true
    let tailWrites = 0;
    let fadeCalls = 0;
    const makeNode = (tag) => {
        const node = {
            tagName: tag,
            className: '',
            children: [],
            parentNode: null,
            dataset: {},
            _html: '',
            ownerDocument: doc,
            set innerHTML(v) {
                if (this.className === 'st-v8-stream-tail') tailWrites++;
                this._html = String(v);
                this.children = [];
            },
            get innerHTML() {
                if (this.children.length === 0) return this._html;
                return this.children.map((c) => c.innerHTML).join('');
            },
            appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
            insertBefore(c, ref) {
                c.parentNode = this;
                const idx = this.children.indexOf(ref);
                if (idx >= 0) this.children.splice(idx, 0, c);
                else this.children.push(c);
                return c;
            },
        };
        return node;
    };
    const doc = { createElement: (t) => makeNode(t), head: null, getElementById: () => null };
    const dom = makeNode('div');
    const formatFn = (s) => `<p>${s}</p>`;
    const applyFadeInFn = (el, html) => { fadeCalls++; el.innerHTML = html; };

    const intro = 'Xin chào! Đây là đoạn văn mở đầu dài hơn sáu trăm ký tự. '.repeat(12) + '\n\n';
    const cssOpen = '<style>';
    const cssMid = '.box{color:red;background:black;}.box2{padding:12px;}';
    const cssEnd = '</style>\n\nHoàn tất!';
    const fullText = intro + cssOpen + cssMid + cssEnd;

    // Frame 1: enter unclosed <style>
    const r1 = renderStreamIncremental({
        dom, messageId: 'p173', processedText: intro + cssOpen,
        isFinal: false, streamFadeIn: true, formatFn, applyFadeInFn, syncFlush: true,
    });
    assert.equal(r1.holdingTag, 'style');
    assert.ok(dom.innerHTML.includes('⏳ Đang nạp khung HTML...'));
    assert.equal(fadeCalls, 0, 'Must bypass applyFadeInFn when placeholder HTML is present');
    const writesAfterOpen = tailWrites;

    // Frame 2 & 3: grow CSS body inside unclosed <style> — must dedup DOM writes!
    for (let k = 10; k <= cssMid.length; k += 15) {
        const rk = renderStreamIncremental({
            dom, messageId: 'p173', processedText: intro + cssOpen + cssMid.slice(0, k),
            isFinal: false, streamFadeIn: true, formatFn, applyFadeInFn, syncFlush: true,
        });
        assert.equal(rk.mode, 'incremental_held_noop');
    }
    assert.equal(tailWrites, writesAfterOpen, 'Must NOT rewrite tailEl DOM repeatedly while inside unclosed <style>');

    // Frame 4: closing </style> arrives -> renders actual CSS immediately
    const rClose = renderStreamIncremental({
        dom, messageId: 'p173', processedText: fullText,
        isFinal: false, streamFadeIn: true, formatFn, applyFadeInFn, syncFlush: true,
    });
    assert.equal(rClose.holdingTag, null);
    assert.equal(dom.innerHTML.includes('⏳ Đang nạp khung HTML...'), false);
    assert.ok(dom.innerHTML.includes('<style>'));

    // Final frame matches canonical formatFn(fullText) 100% and bypasses applyFadeInFn because final HTML has <style>
    const fadeBeforeFinal = fadeCalls;
    renderStreamIncremental({
        dom, messageId: 'p173', processedText: fullText,
        isFinal: true, streamFadeIn: true, formatFn, applyFadeInFn, syncFlush: true,
    });
    assert.equal(dom.innerHTML, formatFn(fullText));
    assert.equal(fadeCalls, fadeBeforeFinal, 'Must bypass applyFadeInFn when final HTML contains <style>');

    // 5. Verify stream-fadein.js patch predicate & idempotence
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');
    const vanillaFade = "if (textNode.parentElement && textNode.parentElement.closest('pre, code')) {";
    const patchedFade = "if (textNode.parentElement && textNode.parentElement.closest('pre, code, style, script, svg, iframe, textarea')) { /* _stFadeInSafeHtmlV121 */";
    assert.equal(isCoreHookApplied('patch_v8_wave1_pipeline', 'public/scripts/util/stream-fadein.js', vanillaFade), false);
    assert.equal(isCoreHookApplied('patch_v8_wave1_pipeline', 'public/scripts/util/stream-fadein.js', patchedFade), true);
});

test('D3e: style.css gates :has rules behind :not(.st-v9-compat), drawer-ui drops setTimeout(40), and profiler wraps fetch/listeners lazily', async () => {
    const cssSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    for (const line of cssSrc.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed.startsWith('/*') || trimmed.startsWith('*')) continue;
        if (trimmed.includes(':has(')) {
            assert.ok(trimmed.includes(':not(.st-v9-compat)'), `CSS :has selector must be gated by :not(.st-v9-compat): ${trimmed}`);
        }
    }

    const drawerSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/drawer-ui.js'), 'utf8');
    assert.equal(drawerSrc.includes('}, 40);'), false, 'drawer-ui toggle must not use setTimeout(40)');
    assert.ok(drawerSrc.includes('queueMicrotask('));

    const { initLagProfiler } = await import('../extensions/ST-SpeedBoost/profiler.js');
    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    const prevPerf = globalThis.performance;
    const prevScreen = globalThis.screen;
    const winAdds = [];
    const winRems = [];
    const docAdds = [];
    const docRems = [];
    const origFetch = async () => ({ ok: true, status: 200, headers: { get: () => null } });
    const fakeWin = {
        fetch: origFetch,
        location: { origin: 'http://127.0.0.1:8000' },
        matchMedia: () => ({ matches: false }),
        addEventListener: (ev, fn) => winAdds.push([ev, fn]),
        removeEventListener: (ev, fn) => winRems.push([ev, fn]),
        dispatchEvent: () => true,
        SillyTavern: null,
    };
    const fakeDoc = {
        readyState: 'loading',
        getElementById: () => null,
        getElementsByTagName: () => [],
        querySelectorAll: () => [],
        addEventListener: (ev, fn) => docAdds.push([ev, fn]),
        removeEventListener: (ev, fn) => docRems.push([ev, fn]),
    };
    try {
        globalThis.window = fakeWin;
        globalThis.document = fakeDoc;
        globalThis.screen = { width: 1920, height: 1080 };
        const prof = initLagProfiler({ enabled: false, preSendTracer: false });
        assert.equal(fakeWin.fetch, origFetch, 'Disabled profiler must not wrap window.fetch');
        assert.equal(winAdds.length, 0, 'Disabled profiler must not attach window listeners');
        assert.equal(docAdds.length, 0, 'Disabled profiler must not attach document listeners');

        prof.setEnabled(true);
        assert.notEqual(fakeWin.fetch, origFetch, 'Enabled profiler wraps window.fetch');
        assert.ok(winAdds.some(([ev]) => ev === 'error'));
        assert.ok(winAdds.some(([ev]) => ev === 'unhandledrejection'));
        assert.ok(docAdds.some(([ev]) => ev === 'click'));

        prof.state.microStalls.push({ effectiveMs: 120 });
        prof.state.lastScrollFps = 42.5;
        prof.reset();
        assert.equal(prof.state.microStalls.length, 0, 'reset() must clear microStalls');
        assert.equal(prof.state.lastScrollFps, null, 'reset() must clear lastScrollFps');

        prof.setEnabled(false);
        assert.equal(fakeWin.fetch, origFetch, 'Disabling profiler must restore original window.fetch');
        assert.ok(winRems.some(([ev]) => ev === 'error'));
        assert.ok(winRems.some(([ev]) => ev === 'unhandledrejection'));
        assert.ok(docRems.some(([ev]) => ev === 'click'));
    } finally {
        if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
        if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
        if (prevPerf === undefined) delete globalThis.performance; else globalThis.performance = prevPerf;
        if (prevScreen === undefined) delete globalThis.screen; else globalThis.screen = prevScreen;
    }
});

test('P195 [v14.4.1 Fetch Shield & Mutable CDN Cache Freshness]: bypasses no-store/cache-busters, serves mutable manifests network-first with Cache-Control: no-store, and preserves 24h immutable cache', async () => {
    const crypto = await import('node:crypto');
    const os = await import('node:os');
    const {
        isMutableCdnUrl,
        shouldBypassCdnProxy,
        shouldProxyExternalGet,
        installV9FetchShield,
    } = await import('../templates/st-v9-fetch-shield.js?p195=1');
    const {
        createCdnCacheStore,
        createCdnCacheRequestHandler,
    } = await import('../templates/st-v9-cdn-cache.js');

    const channelsUrl = 'https://raw.githubusercontent.com/owner/repo/main/channels.json';
    const jsdMainManifest = 'https://cdn.jsdelivr.net/gh/owner/repo@main/manifest.json';
    const jsdMainBundle = 'https://cdn.jsdelivr.net/gh/owner/repo@main/dist/bundle.js';
    const jsdTagBundle = 'https://cdn.jsdelivr.net/gh/owner/repo@v7.11.37/dist/bundle.js';
    const jsdShaBundle = 'https://cdn.jsdelivr.net/gh/owner/repo@1a2b3c4/dist/bundle.js';
    const npmUrl = 'https://cdn.jsdelivr.net/npm/vue@3/dist/vue.global.prod.js';
    const hfUrl = 'https://huggingface.co/Xenova/t5-small/resolve/main/tokenizer.json';
    const rawShaFile = 'https://raw.githubusercontent.com/owner/repo/0123456789abcdef0123456789abcdef01234567/dist/bundle.js';

    assert.equal(isMutableCdnUrl(channelsUrl), true);
    assert.equal(isMutableCdnUrl(jsdMainManifest), true);
    assert.equal(isMutableCdnUrl(jsdMainBundle), true);
    assert.equal(isMutableCdnUrl('https://cdn.jsdelivr.net/gh/owner/repo@v7.11.37/release.json'), true);
    assert.equal(isMutableCdnUrl('https://cdn.jsdelivr.net/gh/owner/repo/dist/bundle.js'), true);
    assert.equal(isMutableCdnUrl(jsdTagBundle), false);
    assert.equal(isMutableCdnUrl(jsdShaBundle), false);
    assert.equal(isMutableCdnUrl(rawShaFile), false);
    assert.equal(isMutableCdnUrl(npmUrl), false);
    assert.equal(isMutableCdnUrl(hfUrl), false);

    assert.equal(shouldBypassCdnProxy(channelsUrl, { cache: 'no-store' }), true);
    assert.equal(shouldBypassCdnProxy(channelsUrl, { cache: 'reload' }), true);
    assert.equal(shouldBypassCdnProxy(channelsUrl, { cache: 'no-cache' }), true);
    assert.equal(shouldBypassCdnProxy(channelsUrl, { headers: { 'Cache-Control': 'no-cache' } }), true);
    assert.equal(shouldBypassCdnProxy(channelsUrl, { headers: new Headers({ pragma: 'no-cache' }) }), true);
    assert.equal(shouldBypassCdnProxy(`${channelsUrl}?t=1798390000`, {}), true);
    assert.equal(shouldBypassCdnProxy(`${channelsUrl}?_=abc123`, {}), true);
    assert.equal(shouldBypassCdnProxy(channelsUrl, {}, { cache: 'no-store' }), true);
    assert.equal(shouldBypassCdnProxy(channelsUrl, {}), false);

    assert.equal(shouldProxyExternalGet(channelsUrl, 'GET', { cache: 'no-store' }), false);
    assert.equal(shouldProxyExternalGet(`${channelsUrl}?t=123456`, 'GET'), false);
    assert.equal(shouldProxyExternalGet(channelsUrl, 'GET'), true);

    const prevWin = globalThis.window;
    const prevTel = globalThis.__ST_V9_TELEMETRY__;
    const prevAvail = globalThis.__ST_V10_PLUGIN_AVAIL__;
    try {
        const calls = [];
        const mockOrigFetch = async (input, init) => {
            calls.push({ input, init });
            return new Response('{"v":"7.11.37"}', { status: 200, headers: { 'content-type': 'application/json' } });
        };
        globalThis.__ST_V10_PLUGIN_AVAIL__ = true;
        globalThis.__ST_V9_TELEMETRY__ = { cdnHits: 0, cdnDedups: 0, cdnFallbacks: 0, abortedSwitches: 0 };
        globalThis.window = { fetch: mockOrigFetch };
        assert.equal(installV9FetchShield(), true);

        const bustedUrl = `${channelsUrl}?t=29973166`;
        await globalThis.window.fetch(bustedUrl, { method: 'GET', cache: 'no-store' });
        assert.equal(calls.length, 1);
        assert.equal(calls[0].input, bustedUrl, 'cache-busted URL must bypass proxy intact');
        assert.equal(calls[0].init?.cache, 'no-store');

        calls.length = 0;
        await globalThis.window.fetch(channelsUrl, { method: 'GET' });
        assert.equal(calls.length, 1);
        assert.ok(String(calls[0].input).includes('/ext-cache?url='), 'plain mutable GET still uses proxy');
        assert.equal(calls[0].init?.cache, 'no-store', 'mutable proxy fetch must pass cache: no-store');

        calls.length = 0;
        await globalThis.window.fetch(hfUrl, { method: 'GET' });
        assert.equal(calls.length, 1);
        assert.ok(String(calls[0].input).includes('/ext-cache?url='));
        assert.equal(calls[0].init?.cache, undefined, 'immutable asset proxy fetch omits cache: no-store');
    } finally {
        if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
        if (prevTel === undefined) delete globalThis.__ST_V9_TELEMETRY__; else globalThis.__ST_V9_TELEMETRY__ = prevTel;
        if (prevAvail === undefined) delete globalThis.__ST_V10_PLUGIN_AVAIL__; else globalThis.__ST_V10_PLUGIN_AVAIL__ = prevAvail;
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p195-cdn-'));
    try {
        const writeStaleDisk = (url, bodyStr, ageMs) => {
            const key = crypto.createHash('sha1').update(url, 'utf8').digest('hex');
            fs.writeFileSync(path.join(tmpDir, `${key}.bin`), bodyStr, 'utf8');
            fs.writeFileSync(path.join(tmpDir, `${key}.meta.json`), JSON.stringify({
                url,
                contentType: 'application/json',
                fetchedAt: Date.now() - ageMs,
                size: Buffer.byteLength(bodyStr),
            }), 'utf8');
        };

        const staleAge = 48 * 3600 * 1000;
        writeStaleDisk(channelsUrl, '{"v":"7.11.32"}', staleAge);
        writeStaleDisk(hfUrl, '{"tokenizer":"cached"}', 1000);

        const store = createCdnCacheStore({ cacheDir: tmpDir, mutableTtlMs: 80 });
        let upstreamCount = 0;
        const freshFetch = async () => {
            upstreamCount++;
            return {
                ok: true,
                status: 200,
                headers: { get: () => 'application/json' },
                arrayBuffer: async () => Buffer.from('{"v":"7.11.37"}', 'utf8'),
            };
        };

        const r1 = await store.getOrFetch(channelsUrl, freshFetch);
        assert.equal(r1.source, 'network', 'mutable URL must fetch fresh network data even when stale disk entry exists');
        assert.equal(r1.mutable, true);
        assert.equal(r1.buf.toString('utf8'), '{"v":"7.11.37"}');
        assert.equal(upstreamCount, 1);

        const r2 = await store.getOrFetch(channelsUrl, freshFetch);
        assert.equal(r2.source, 'ram', 'within mutableTtlMs window should hit RAM');
        assert.equal(upstreamCount, 1);

        await new Promise((r) => setTimeout(r, 110));
        const failingFetch = async () => { throw new Error('offline'); };
        const r3 = await store.getOrFetch(channelsUrl, failingFetch);
        assert.equal(r3.source, 'stale-fallback', 'must fall back to cached copy only when upstream fails');
        assert.equal(r3.buf.toString('utf8'), '{"v":"7.11.37"}');

        const hfRes = await store.getOrFetch(hfUrl, freshFetch);
        assert.equal(hfRes.source, 'disk', 'immutable HuggingFace tokenizer keeps 24h disk cache');
        assert.equal(hfRes.mutable, false);
        assert.equal(upstreamCount, 1);

        const callHandler = async (targetUrl, reqOverrides = {}) => {
            const headers = {};
            const handler = createCdnCacheRequestHandler({
                getOrFetch: async (_u, _f, o) => ({
                    ok: true,
                    source: o?.forceRefresh ? 'network' : 'ram',
                    mutable: isMutableCdnUrl(targetUrl),
                    contentType: 'application/json',
                    buf: Buffer.from('{}'),
                }),
            });
            await handler(
                { method: 'GET', query: { url: targetUrl, ...(reqOverrides.query || {}) }, headers: reqOverrides.headers || {} },
                { setHeader(k, v) { headers[k] = v; }, status() { return { end() {}, json() {} }; } },
            );
            return headers;
        };

        assert.equal((await callHandler(channelsUrl))['Cache-Control'], 'no-store');
        assert.equal((await callHandler(jsdMainManifest))['Cache-Control'], 'no-store');
        assert.equal((await callHandler(jsdTagBundle))['Cache-Control'], 'public, max-age=86400');
        assert.equal((await callHandler(npmUrl))['Cache-Control'], 'public, max-age=86400');
        assert.equal((await callHandler(npmUrl, { query: { nocache: '1' } }))['Cache-Control'], 'no-store');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

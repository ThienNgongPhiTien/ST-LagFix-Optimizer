import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT_DIR, createRng, randInt, pick, withMockStSandbox, withTempDir } from './helpers/mock-st-sandbox.mjs';

// ---------------------------------------------------------------------------
// Property 18 (v8.0.0 S1): 500-trial Aho-Corasick & getScore Parity vs Stock Regex
// ---------------------------------------------------------------------------
test('P18 [v8.0.0 S1 World Info]: 500 random Vietnamese/CJK/ASCII trials match stock matchKeys & getScore 100%', async () => {
    const {
        getOrBuildWiIndex,
        scanTextWithCache,
        computeEntryScoreFast,
        clearWiV8Caches,
    } = await import('../templates/st-v8-wi-engine.js');
    clearWiV8Caches();

    const rng = createRng(0x51A40C0D);
    const parseRegex = (input) => {
        if (typeof input !== 'string') return null;
        const m = input.match(/^\/(.+)\/([gimsuy]*)$/);
        if (!m) return null;
        try { return new RegExp(m[1], m[2]); } catch { return null; }
    };
    const escapeRx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const stockMatch = (haystack, needle, entry, defCs, defWw) => {
        const kr = parseRegex(needle);
        if (kr) { kr.lastIndex = 0; return kr.test(haystack); }
        const cs = entry.caseSensitive ?? defCs;
        const ww = entry.matchWholeWords ?? defWw;
        const h = cs ? haystack : haystack.toLowerCase();
        const n = cs ? needle : needle.toLowerCase();
        if (ww && n.length > 0 && !/\s/.test(n)) {
            return new RegExp(`(?:^|\\W)${escapeRx(n)}(?:$|\\W)`).test(h);
        }
        return h.includes(n);
    };

    const vocab = [
        'Giang Dật', 'giang dật', 'Đạo', 'đạo', 'Luân Hồi', 'luân hồi',
        'Trấn Kính', 'HP', 'hp', 'Kim Đan', 'sword', 'SwordArt', 'art',
        '修仙', 'Dao', 'Thủ Vọng', 'vong', '  spaced  ', '/giang\\s+dật/i', '/HP:\\s*\\d+/',
    ];
    const logicModes = [0, 1, 2, 3]; // AND_ANY, NOT_ALL, NOT_ANY, AND_ALL

    for (let trial = 0; trial < 500; trial++) {
        const defCs = rng() > 0.5;
        const defWw = rng() > 0.5;
        const nEntries = randInt(rng, 2, 12);
        const entries = [];
        for (let i = 0; i < nEntries; i++) {
            const priLen = randInt(rng, 1, 4);
            const secLen = randInt(rng, 0, 3);
            const key = Array.from({ length: priLen }, () => pick(rng, vocab));
            const keysecondary = Array.from({ length: secLen }, () => pick(rng, vocab));
            entries.push({
                uid: i + 1,
                world: `w${trial % 5}`,
                key,
                keysecondary,
                selective: true,
                selectiveLogic: pick(rng, logicModes),
                caseSensitive: rng() > 0.65 ? (rng() > 0.5) : null,
                matchWholeWords: rng() > 0.65 ? (rng() > 0.5) : null,
            });
        }

        // Build random scan buffer from vocab + noise
        const parts = [];
        const pCount = randInt(rng, 3, 18);
        for (let i = 0; i < pCount; i++) {
            parts.push(pick(rng, vocab).trim());
            parts.push(pick(rng, [' ', '  ', ', ', '! ', '(', ')', 'x', '123', '\n', ' của ']));
        }
        const text = parts.join('');
        const textLower = text.toLowerCase();

        const index = getOrBuildWiIndex(entries, defCs, defWw, parseRegex);
        const vec = scanTextWithCache(index, text, textLower, false);

        for (let i = 0; i < entries.length; i++) {
            const e = entries[i];
            const meta = index.entryMeta[i];
            const fb = (t, k, ent) => stockMatch(t, k, ent, defCs, defWw);

            // 1. Primary activation parity vs stock matchKeys(text, k.trim(), e)
            let fastPri = Boolean(vec.priHit[i]);
            if (!fastPri && meta.dynPri) {
                fastPri = meta.dynPri.some((dk) => fb(text, dk.trim(), e));
            }
            const stockPri = e.key.some((k) => {
                const tr = k.trim();
                return Boolean(tr && fb(text, tr, e));
            });
            assert.equal(fastPri, stockPri, `Trial ${trial} entry ${i} primary mismatch on text="${text}"`);

            // 2. Secondary activation parity
            if (fastPri && e.keysecondary.length > 0) {
                let fastSec = false;
                let hits = vec.secCount[i];
                const totalSec = e.keysecondary.length;
                if (!meta.dynSec) {
                    if (e.selectiveLogic === 0) fastSec = hits > 0;
                    else if (e.selectiveLogic === 1) fastSec = hits < totalSec;
                    else if (e.selectiveLogic === 2) fastSec = hits === 0;
                    else if (e.selectiveLogic === 3) fastSec = hits === totalSec;
                } else {
                    for (const dk of meta.dynSec) {
                        if (fb(text, dk.trim(), e)) hits++;
                    }
                    if (e.selectiveLogic === 0) fastSec = hits > 0;
                    else if (e.selectiveLogic === 1) fastSec = hits < totalSec;
                    else if (e.selectiveLogic === 2) fastSec = hits === 0;
                    else if (e.selectiveLogic === 3) fastSec = hits === totalSec;
                }

                let anySec = false;
                let allSec = true;
                for (const ks of e.keysecondary) {
                    const tr = ks.trim();
                    const ok = Boolean(tr && fb(text, tr, e));
                    if (ok) anySec = true;
                    if (!ok) allSec = false;
                }
                let stockSec = false;
                if (e.selectiveLogic === 0) stockSec = anySec;
                else if (e.selectiveLogic === 1) stockSec = !allSec;
                else if (e.selectiveLogic === 2) stockSec = !anySec;
                else if (e.selectiveLogic === 3) stockSec = allSec;
                assert.equal(fastSec, stockSec, `Trial ${trial} entry ${i} secondary logic=${e.selectiveLogic} mismatch`);
            }

            // 3. computeEntryScoreFast parity vs stock WorldInfoBuffer.getScore (untrimmed keys!)
            const fastScore = computeEntryScoreFast(index, e, vec, text, fb, { AND_ANY: 0, NOT_ALL: 1, NOT_ANY: 2, AND_ALL: 3 });
            let stockP = 0;
            for (const k of e.key) if (fb(text, k, e)) stockP++;
            let stockS = 0;
            for (const k of e.keysecondary) if (fb(text, k, e)) stockS++;
            let stockScore = stockP;
            if (e.keysecondary.length > 0) {
                if (e.selectiveLogic === 0) stockScore = stockP + stockS;
                else if (e.selectiveLogic === 3) stockScore = stockS === e.keysecondary.length ? stockP + stockS : stockP;
            }
            assert.equal(fastScore, stockScore, `Trial ${trial} entry ${i} score mismatch`);
        }
    }
});

// ---------------------------------------------------------------------------
// Property 19 (v8.0.0 S2): Batch Tokenizer Parity & Client Coalescing
// ---------------------------------------------------------------------------
test('P19 [v8.0.0 S2 Tokenizers]: Batch route parity (100 batches) & client HTTP coalescing', async () => {
    const { processTokenBatchRequest } = await import('../templates/st-v8-token-engine.js');
    const {
        batchCountOpenAIMessages,
        coalescedCountText,
        clearGlobalTokenClientCaches,
    } = await import('../templates/st-v8-token-client.js');

    const memCache = new Map();
    const fakeEncode = (val) => {
        const s = typeof val === 'string' ? val : JSON.stringify(val);
        return { length: Math.max(0, Math.ceil(Buffer.byteLength(s, 'utf8') / 3)) };
    };
    const deps = {
        getTokenizerModel: (q) => (q.includes('claude') ? 'claude' : q.includes('gpt-3.5-turbo-0301') ? 'gpt-3.5-turbo-0301' : 'gpt-4o'),
        getTiktokenTokenizer: () => ({ encode: fakeEncode }),
        countWebTokenizerTokens: (_inst, msgs) => fakeEncode(msgs.map(m => m.content || '').join('\n\n')).length,
        countSentencepieceArrayTokens: async (_tok, msgs) => fakeEncode(msgs.map(m => m.content || '').join('\n\n')).length,
        countWebTextChunked: (_inst, _id, s) => fakeEncode(s).length,
        countSpTextChunked: async (_tok, _id, s) => fakeEncode(s).length,
        getSpTokenizerId: () => 'fake-sp',
        getTokenCache: (k) => memCache.get(k),
        setTokenCache: (k, v) => memCache.set(k, v),
        makeTokenCacheKey: (p, payload) => `${p}:${typeof payload === 'string' ? payload : JSON.stringify(payload)}`,
        guesstimate: (s) => Math.ceil(Buffer.byteLength(s, 'utf8') / 3.35),
        tokenizers: {
            claude: { get: async () => ({ _fake: true }) },
            llama: {}, nerd: {}, nerdV2: {}, mistral: {}, yi: {}, gemma: {}, jamba: {},
            llama3: { get: async () => ({ _fake: true }) },
            qwen2: { get: async () => ({ _fake: true }) },
            commandR: { get: async () => ({ _fake: true }) },
            commandA: { get: async () => ({ _fake: true }) },
            nemo: { get: async () => ({ _fake: true }) },
            deepseek: { get: async () => ({ _fake: true }) },
        },
    };

    const rng = createRng(0xB47C452);
    for (let trial = 0; trial < 50; trial++) {
        const modelQuery = pick(rng, ['gpt-4o', 'gpt-3.5-turbo-0301', 'claude-3-7-sonnet']);
        const n = randInt(rng, 1, 15);
        const items = [];
        for (let i = 0; i < n; i++) {
            const reuse = i > 0 && rng() > 0.6;
            const content = reuse ? items[0].message.content : `Msg ${trial}-${i}: Tiếng Việt có dấu & emoji 🔥 ${randInt(rng, 1, 99999)}`;
            items.push({ id: `m_${i}`, message: { role: 'user', content, ...(rng() > 0.7 ? { name: 'Giang' } : {}) } });
        }
        const res = await processTokenBatchRequest({ mode: 'openai_messages', model: modelQuery, items }, deps);
        assert.equal(res.status, 200);
        for (const it of items) {
            const single = await processTokenBatchRequest({ mode: 'openai_messages', model: modelQuery, items: [it] }, deps);
            assert.equal(res.payload.counts[it.id], single.payload.counts[it.id], 'Batch message count must equal single-item count');
        }
    }

    // Coalescing property: 12 concurrent calls coalesce into 1 HTTP POST
    clearGlobalTokenClientCaches();
    const origFetch = globalThis.fetch;
    let fetchCalls = 0;
    try {
        globalThis.fetch = async (_url, init) => {
            fetchCalls++;
            const body = JSON.parse(init.body);
            const r = await processTokenBatchRequest(body, deps);
            return new Response(JSON.stringify(r.payload), { status: r.status, headers: { 'Content-Type': 'application/json' } });
        };

        const cacheObject = {};
        const hashFn = (s) => String(s.length) + '_' + s.slice(0, 12);
        const concurrent = Array.from({ length: 12 }, (_, i) => batchCountOpenAIMessages({
            messages: [{ role: 'user', content: `Concurrent prompt #${i % 6}` }],
            model: 'gpt-4o',
            full: true,
            cacheObject,
            getStringHashFn: hashFn,
            getHeadersFn: () => ({ 'Content-Type': 'application/json' }),
            fallbackSingleFn: () => { throw new Error('Should not fallback'); },
        }));
        const out = await Promise.all(concurrent);
        assert.equal(fetchCalls, 1, '12 concurrent calls for same model must coalesce into 1 batch HTTP request');
        assert.equal(out[0], out[6], 'Duplicate concurrent payloads must return identical counts');

        // Second call must hit client cache with 0 additional HTTP requests
        const again = await coalescedCountText({
            tokenizerKey: 'gemma',
            text: 'World Info entry tiếng Việt',
            padding: 2,
            cacheObject,
            stCacheKey: 'gemma-test',
            getHeadersFn: () => ({ 'Content-Type': 'application/json' }),
            fallbackSingleFn: () => 0,
        });
        assert.ok(again >= 2);
        const hitsBefore = fetchCalls;
        const hitAgain = await coalescedCountText({
            tokenizerKey: 'gemma',
            text: 'World Info entry tiếng Việt',
            padding: 2,
            cacheObject: {},
            stCacheKey: 'gemma-other-chat',
            getHeadersFn: () => ({ 'Content-Type': 'application/json' }),
            fallbackSingleFn: () => 0,
        });
        assert.equal(hitAgain, again);
        assert.equal(fetchCalls, hitsBefore, 'Cross-chat LRU cache hit must make 0 HTTP calls');
    } finally {
        globalThis.fetch = origFetch;
        clearGlobalTokenClientCaches();
    }
});

// ---------------------------------------------------------------------------
// Property 25 (v8.0.0 A4): 100-trial World Info UI Fast Search, Typo Fallback & Backfill Parity
// ---------------------------------------------------------------------------
test('P25 [v8.0.0 A4 WI UI]: 100 random queries match exact multi-token hits, trigger fuzzy fallback & backfill fields', async () => {
    const {
        fastSearchWorldInfoUI,
        batchPopulateWorldInfoSelects,
        fastBackfillWorldInfoFields,
        clearWiUiSearchCache,
    } = await import('../templates/st-v9-wi-client.js');
    clearWiUiSearchCache();

    const rng = createRng(0xA4015EAC);
    const words = ['Giang Dật', 'Thủ Vọng', 'Luân Hồi', 'Lạc Viên', 'Vũ Khí', 'Trận Pháp', 'Cảnh Giới', 'Dragon', 'Skill', 'Buff', 'HP'];
    const entries = Array.from({ length: 500 }, (_, uid) => ({
        uid,
        key: [pick(rng, words), pick(rng, words)],
        keysecondary: [pick(rng, words)],
        group: pick(rng, words),
        comment: `Mục ${uid} ${pick(rng, words)}`,
        content: `Mô tả chi tiết ${pick(rng, words)} và ${pick(rng, words)}`,
        automationId: uid % 10 === 0 ? `auto_${uid}` : '',
    }));

    for (let t = 0; t < 100; t++) {
        const tok1 = pick(rng, words);
        const tok2 = rng() > 0.5 ? pick(rng, words) : '';
        const query = tok2 ? `${tok1} ${tok2}` : tok1;
        const toks = query.toLowerCase().split(/\s+/);

        const expectedUids = new Set();
        for (const e of entries) {
            const fields = [
                e.key.join('\n').toLowerCase(),
                e.group.toLowerCase(),
                e.comment.toLowerCase(),
                e.keysecondary.join('\n').toLowerCase(),
                e.content.toLowerCase(),
                String(e.uid),
                e.automationId.toLowerCase(),
            ];
            if (toks.every(tk => fields.some(f => f.includes(tk)))) {
                expectedUids.add(e.uid);
            }
        }

        let fuzzyCalled = 0;
        const { filteredData, scoreMap } = fastSearchWorldInfoUI(entries, query, () => {
            fuzzyCalled++;
            return [];
        });

        const gotUids = new Set(filteredData.map(e => e.uid));
        assert.equal(gotUids.size, filteredData.length, 'No duplicate entries allowed');
        assert.deepEqual(gotUids, expectedUids, `Query "${query}" mismatch`);
        for (const uid of gotUids) {
            const sc = scoreMap.get(uid);
            assert.ok(typeof sc === 'number' && sc > 0 && sc < 1);
        }
        assert.equal(fuzzyCalled, expectedUids.size === 0 ? 1 : 0);
    }

    // Typo fallback O(N) path
    let fallbackHit = 0;
    const typoRes = fastSearchWorldInfoUI(entries, 'zz_typo_nonexistent_zz', (d) => {
        fallbackHit++;
        return [{ item: d[3], score: 0.25 }, { item: d[9], score: 0.4 }];
    });
    assert.equal(fallbackHit, 1);
    assert.deepEqual(typoRes.filteredData.map(e => e.uid), [3, 9]);

    // Backfill parity
    const tpl = { comment: '', selective: true, key: [], keysecondary: [], probability: 100, extensions: { depth: 4 } };
    const partial = [
        { uid: 1, key: 'broken', keysecondary: null, characterFilter: 'bad' },
        { uid: 2, key: ['ok'], keysecondary: [], characterFilter: { isExclude: true, names: ['A'], tags: [] }, extensions: { depth: 9 } },
    ];
    fastBackfillWorldInfoFields(partial, tpl);
    assert.deepEqual(partial[0].key, []);
    assert.deepEqual(partial[0].keysecondary, []);
    assert.deepEqual(partial[0].characterFilter, { isExclude: false, names: [], tags: [] });
    assert.equal(partial[0].probability, 100);
    partial[0].extensions.depth = 99;
    assert.equal(tpl.extensions.depth, 4, 'Template default nested objects must be cloned');
    assert.equal(partial[1].extensions.depth, 9);

    // batchPopulateWorldInfoSelects uses valid CSS selector & appends once via DocumentFragment
    const wiClientSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v9-wi-client.js'), 'utf8');
    assert.equal(wiClientSrc.includes('[value!=""]'), false, 'Must use standard DOM selector without jQuery !=');
    const origDoc = globalThis.document;
    const origOpt = globalThis.Option;
    try {
        globalThis.Option = class MockOption {
            constructor(text, value) { this.text = text; this.value = value; this.selected = false; }
        };
        globalThis.document = {
            createDocumentFragment() {
                return { children: [], appendChild(c) { this.children.push(c); } };
            },
        };
        const makeSel = () => {
            const stale = [{ value: 'old', removeCalled: false, remove() { this.removeCalled = true; } }];
            return {
                clearedSelector: null,
                appendedFragments: 0,
                appendedOptions: [],
                querySelectorAll(sel) { this.clearedSelector = sel; return stale; },
                appendChild(frag) { this.appendedFragments++; this.appendedOptions.push(...frag.children); },
                stale,
            };
        };
        const wEl = makeSel();
        const eEl = makeSel();
        batchPopulateWorldInfoSelects({
            worldNames: ['BookA', 'BookB', 'BookC'],
            selectedWorldInfo: ['BookB'],
            editorSelected: 'BookC',
            worldInfoEl: wEl,
            worldEditorEl: eEl,
        });
        assert.equal(wEl.clearedSelector, 'option:not([value=""])');
        assert.equal(wEl.stale[0].removeCalled, true);
        assert.equal(wEl.appendedFragments, 1);
        assert.deepEqual(wEl.appendedOptions.map(o => [o.text, o.selected]), [['BookA', false], ['BookB', true], ['BookC', false]]);
        assert.deepEqual(eEl.appendedOptions.map(o => [o.text, o.selected]), [['BookA', false], ['BookB', false], ['BookC', true]]);
    } finally {
        globalThis.document = origDoc;
        globalThis.Option = origOpt;
    }
});

// ---------------------------------------------------------------------------
// Property 39 (v9.0.0 S4-v9): 50-trial Worldbook Server Pager Parity & Partial-Save Guard
// ---------------------------------------------------------------------------
test('P39 [v9.0.0 S4-v9 Worldbook Pager]: 50 random search/sort pages match full scan & partial save never overwrites', async () => {
    const { queryWorldInfoPage, queryWorldInfoKeys } = await import('../templates/st-v9-wi-pager.js');
    const {
        markWorldEntryKeyOptionsPending,
        ensureWorldEntryKeyOptionsCache,
        isWorldEntryKeyOptionsPending,
        mergePartialWorldEditsIntoFull,
        guardPartialWorldSave,
    } = await import('../templates/st-v9-wi-client.js');

    const rng = createRng(0x5492B00C);
    const vocab = ['Luân Hồi', 'Giang Dật', 'Thủ Vọng', 'Võ Đạo', 'Khế Ước', 'Skill', 'Boss', 'Alpha', 'Beta', 'Delta'];
    const entries = {};
    for (let uid = 0; uid < 220; uid++) {
        entries[uid] = {
            uid,
            key: [pick(rng, vocab), pick(rng, vocab)],
            keysecondary: uid % 3 === 0 ? [pick(rng, vocab)] : [],
            comment: `Entry #${uid} ${pick(rng, vocab)}`,
            content: `Nội dung ${uid} ${pick(rng, vocab)} ${pick(rng, vocab)}`,
            group: uid % 4 === 0 ? pick(rng, vocab) : '',
            order: randInt(rng, 1, 500),
            constant: uid % 11 === 0,
            disable: uid % 17 === 0,
            displayIndex: 500 - uid,
        };
    }
    const book = { entries };

    for (let t = 0; t < 50; t++) {
        const search = rng() > 0.35 ? `${pick(rng, vocab)} ${rng() > 0.6 ? pick(rng, vocab) : ''}`.trim() : '';
        const pageSize = pick(rng, [10, 25, 50]);
        const sortRule = pick(rng, ['', 'priority', 'custom', search ? 'search' : '']);
        const res = queryWorldInfoPage(book, {
            page: randInt(rng, 1, 6),
            pageSize,
            search,
            sortField: 'uid',
            sortOrder: t % 2 === 0 ? 'desc' : 'asc',
            sortRule,
        });

        const toks = search ? search.toLowerCase().split(/\s+/).filter(Boolean) : [];
        const expected = Object.values(entries).filter((e) => toks.every((tk) => (
            e.key.join('\n').toLowerCase().includes(tk) ||
            e.group.toLowerCase().includes(tk) ||
            e.comment.toLowerCase().includes(tk) ||
            e.keysecondary.join('\n').toLowerCase().includes(tk) ||
            e.content.toLowerCase().includes(tk) ||
            String(e.uid).includes(tk)
        )));

        assert.equal(res.totalEntries, 220);
        assert.equal(res.filteredCount, expected.length, `Trial ${t} filteredCount mismatch for "${search}"`);
        assert.ok(res.entries.length <= pageSize);
        for (const item of res.entries) {
            assert.ok(expected.some((e) => e.uid === item.uid));
        }
    }

    const keysRes = queryWorldInfoKeys(book, { query: 'giang', limit: 20 });
    assert.ok(keysRes.totalUniqueKeys > 0 && keysRes.keys.every((k) => k.text.toLowerCase().includes('giang')));

    // Lazy key cache builds only once requested
    const cacheArr = [];
    const cacheMap = new Map();
    const collator = new Intl.Collator();
    markWorldEntryKeyOptionsPending(Object.values(entries));
    assert.equal(isWorldEntryKeyOptionsPending(), true);
    assert.equal(cacheArr.length, 0, 'Must not populate cache before dropdown focus');
    ensureWorldEntryKeyOptionsCache(cacheArr, cacheMap, collator, (x) => String(x));
    assert.equal(isWorldEntryKeyOptionsPending(), false);
    assert.ok(cacheArr.length > 0 && cacheArr[0].count >= cacheArr[cacheArr.length - 1].count);

    // Partial save guard invariant: NEVER lose unmounted entries
    const partial = {
        __stV9PagedPartial: true,
        entries: {
            5: { ...entries[5], comment: 'Edited #5' },
        },
    };
    const deltaGuard = await guardPartialWorldSave('TestBook', partial, new Set([5]), async () => structuredClone(book));
    assert.equal(deltaGuard.mode, 'delta');
    assert.equal(deltaGuard.patches['5'].comment, 'Edited #5');

    const fullGuard = await guardPartialWorldSave('TestBook', partial, new Set(), async () => structuredClone(book));
    assert.equal(fullGuard.mode, 'full');
    assert.equal(Object.keys(fullGuard.data.entries).length, 220, 'Full save after partial hydrate must preserve all 220 entries');
    const merged = mergePartialWorldEditsIntoFull({ entries: { 5: { ...entries[5], comment: 'Merged #5' } } }, structuredClone(book), new Set([5]));
    assert.equal(merged.entries[5].comment, 'Merged #5');
    assert.equal(Object.keys(merged.entries).length, 220);
});

// ---------------------------------------------------------------------------
// Property 45 (v9.0.0 A6-v9): 100-trial Prompt Static-Turn Memoization Safety
// ---------------------------------------------------------------------------
test('P45 [v9.0.0 A6-v9 Prompt Memo]: caches static historical turns only, skips dynamic macros/recent & invalidates cleanly', async () => {
    const {
        hasDynamicPromptMacro,
        createPromptTurnMemoizer,
    } = await import('../templates/st-v9-prompt-memo.js');

    assert.equal(hasDynamicPromptMacro('Hello {{char}} and {{user}}!'), false);
    assert.equal(hasDynamicPromptMacro('Now is {{time}}'), true);
    assert.equal(hasDynamicPromptMacro('Var={{getvar::hp}}'), true);
    assert.equal(hasDynamicPromptMacro('Roll={{roll:1d20}}'), true);
    assert.equal(hasDynamicPromptMacro('<% if (true) { %>hi<% } %>'), true);

    const memo = createPromptTurnMemoizer({ maxEntries: 64, recentSkipCount: 3 });
    const scriptsV1 = [{ id: 'r1', disabled: false, markdownOnly: false, placement: [2], findRegex: '/foo/g', replaceString: 'bar', minDepth: -1, maxDepth: -1 }];
    const scriptsV2 = [{ id: 'r1', disabled: false, markdownOnly: false, placement: [2], findRegex: '/foo/g', replaceString: 'baz', minDepth: -1, maxDepth: -1 }];

    let computeCount = 0;
    const rng = createRng(0xA6903);
    for (let t = 0; t < 100; t++) {
        const msg = `Historical foo turn #${t % 10}`;
        const out1 = memo.run({
            message: msg,
            regexType: 2,
            depth: 10,
            index: t % 10,
            totalLen: 20,
            scripts: scriptsV1,
            charKey: 'zod.png',
            personaKey: 'User',
            computeFn: () => { computeCount++; return msg.replace(/foo/g, 'bar'); },
        });
        assert.equal(out1, `Historical bar turn #${t % 10}`);
        assert.ok(randInt(rng, 0, 1) >= 0);
    }
    assert.equal(computeCount, 10, '10 distinct static historical turns must compute once & hit 90 times');

    // Dynamic macro & depth<3 turns must NEVER hit cache
    const dynOut1 = memo.run({
        message: 'Static prefix {{getvar::hp}}',
        regexType: 2,
        depth: 8,
        index: 5,
        totalLen: 20,
        scripts: scriptsV1,
        computeFn: () => { computeCount++; return 'dyn1'; },
    });
    const dynOut2 = memo.run({
        message: 'Static prefix {{getvar::hp}}',
        regexType: 2,
        depth: 8,
        index: 5,
        totalLen: 20,
        scripts: scriptsV1,
        computeFn: () => { computeCount++; return 'dyn2'; },
    });
    assert.notEqual(dynOut1, dynOut2);

    const rec1 = memo.run({
        message: 'Recent turn foo',
        regexType: 2,
        depth: 1,
        index: 18,
        totalLen: 20,
        scripts: scriptsV1,
        computeFn: () => { computeCount++; return 'rec1'; },
    });
    const rec2 = memo.run({
        message: 'Recent turn foo',
        regexType: 2,
        depth: 1,
        index: 18,
        totalLen: 20,
        scripts: scriptsV1,
        computeFn: () => { computeCount++; return 'rec2'; },
    });
    assert.notEqual(rec1, rec2);

    // Changing regex scripts must miss and recompute accurately
    const updated = memo.run({
        message: 'Historical foo turn #0',
        regexType: 2,
        depth: 10,
        index: 0,
        totalLen: 20,
        scripts: scriptsV2,
        charKey: 'zod.png',
        personaKey: 'User',
        computeFn: () => 'Historical baz turn #0',
    });
    assert.equal(updated, 'Historical baz turn #0');
});

// ---------------------------------------------------------------------------
// Property 68 (Wave 4 #12): Isomorphic World Info Search & Key Count Parity
// ---------------------------------------------------------------------------
test('P68 [Wave 4 #12 Unified WI Search]: client, facade & server pager share identical scoring/ranking and key counts via st-v9-wi-shared', async () => {
    const wiShared = await import('../templates/st-v9-wi-shared.js');
    const wiClient = await import('../templates/st-v9-wi-client.js');
    const wiPager = await import('../templates/st-v9-wi-pager.js');

    assert.equal(typeof wiClient.fastSearchWorldInfoUI, 'function');

    const book = {
        entries: {
            '1': { uid: 1, key: ['dragon'], keysecondary: ['fire'], group: 'lore', comment: 'Ancient Fire', content: 'Body text', order: 100 },
            '2': { uid: 2, key: ['shield'], keysecondary: [], group: 'dragon', comment: 'Scale Armor', content: 'Protects from fire', order: 100 },
            '3': { uid: 3, key: ['tavern'], keysecondary: [], group: '', comment: 'Innkeeper', content: 'Mentions dragon rumor', order: 100 },
        },
    };
    const list = Object.values(book.entries);

    for (const term of ['dragon', 'dragon fire', 'nonexistent_xyz']) {
        const clientRes = wiClient.fastSearchWorldInfoUI(list, term);
        const serverPage = wiPager.queryWorldInfoPage(book, { search: term, sortRule: 'search', pageSize: 25, page: 1 });
        const clientUidsByScore = clientRes.filteredData
            .slice()
            .sort((a, b) => (clientRes.scoreMap.get(a.uid) ?? 1) - (clientRes.scoreMap.get(b.uid) ?? 1) || (a.uid - b.uid))
            .map(e => e.uid);
        assert.deepEqual(serverPage.entries.map(e => e.uid), clientUidsByScore);
    }

    // Shared key counting matches between client lazy key builder and server key endpoint
    const cliKeys = [];
    wiClient.markWorldEntryKeyOptionsPending(list);
    wiClient.ensureWorldEntryKeyOptionsCache(cliKeys, new Map(), new Intl.Collator());
    const srvKeys = wiPager.queryWorldInfoKeys(book, { limit: 100 }).keys;
    assert.deepEqual(cliKeys, srvKeys);

    // Direct score invariance check from st-v9-wi-shared
    const rec = wiShared.buildWiSearchRecord(list[0]);
    const score = wiShared.scoreWiSearchTokens(rec, wiShared.tokenizeWiQuery('dragon fire'));
    assert.ok(score > 0 && score < 1);
});

// ---------------------------------------------------------------------------
// Property 75 (v9.1.1): WI Client Key-Cache/Deleted-UID Merge & SQLite WI Pruning / LIKE Escaping
// ---------------------------------------------------------------------------
test('P75 [v9.1.1 WI Client & SQLite FTS]: detects mutated keys, deletes UIDs in partial merge, prunes deleted books & escapes LIKE wildcards', async () => {
    const wiClient = await import('../templates/st-v9-wi-client.js');
    wiClient.clearWiUiSearchCache();

    const entries = [
        { uid: 1, key: ['alpha'], keysecondary: [], group: '', comment: 'Entry 1', content: 'Body 1', order: 10 },
        { uid: 2, key: ['beta'], keysecondary: [], group: '', comment: 'Entry 2', content: 'Body 2', order: 20 },
    ];
    const r1 = wiClient.fastSearchWorldInfoUI(entries, 'alpha');
    assert.deepEqual(r1.filteredData.map(e => e.uid), [1]);

    // In-place key mutation must invalidate cached entry search record cleanly
    entries[1].key = ['alpha', 'beta'];
    const r2 = wiClient.fastSearchWorldInfoUI(entries, 'alpha');
    assert.deepEqual(r2.filteredData.map(e => e.uid), [1, 2]);

    // Deleted UIDs propagate cleanly through guardPartialWorldSave + mergePartialWorldEditsIntoFull
    const fullBook = {
        entries: {
            '1': { uid: 1, key: ['alpha'], comment: 'E1' },
            '2': { uid: 2, key: ['beta'], comment: 'E2' },
        },
    };
    const partialData = {
        __stV9PagedPartial: true,
        __stV9DeletedUids: new Set(['2']),
        entries: { '1': { uid: 1, key: ['alpha-v2'], comment: 'E1', __stV9Edited: true } },
    };
    const savePlan = await wiClient.guardPartialWorldSave('testBook', partialData, new Set(['1']), async () => structuredClone(fullBook));
    assert.equal(savePlan.mode, 'full');
    assert.equal(savePlan.data.entries['1'].key[0], 'alpha-v2');
    assert.equal('2' in savePlan.data.entries, false, 'Deleted UID must be removed on full merge');

    // SQLite FTS5 deleted book pruning & LIKE wildcard escaping
    const { createSqliteStore } = await import('../templates/st-sqlite-store.js');
    await withTempDir('st-p75-sqlite-', async (tmpDir) => {
        const worldsDir = path.join(tmpDir, 'worlds');
        fs.mkdirSync(worldsDir, { recursive: true });
        const keepPath = path.join(worldsDir, 'keep.json');
        const gonePath = path.join(worldsDir, 'gone.json');
        fs.writeFileSync(keepPath, JSON.stringify({ entries: { '0': { uid: 0, key: ['100% discount'], comment: 'Sale', content: 'Special 100% offer' }, '1': { uid: 1, key: ['plain'], comment: 'Regular', content: 'Normal 1000 item' } } }));
        fs.writeFileSync(gonePath, JSON.stringify({ entries: { '0': { uid: 0, key: ['removed_kw'], comment: 'Gone', content: 'Special removed_kw puretoken text' } } }));

        const store = createSqliteStore({
            dbPath: path.join(tmpDir, 'wi.sqlite'),
            isAndroid: false,
            totalRamGB: 16,
            freeDiskGB: 50,
            registerBus: false,
            registerExitHooks: false,
        });
        try {
            if (!store.fts5Enabled) return;
            // (a) Pure alphanumeric query uses FTS5
            const ftsHit = store.syncAndSearchWorldbooks(worldsDir, 'puretoken', 20);
            assert.equal(ftsHit.ok, true);
            assert.equal(ftsHit.usedFts5, true);
            assert.equal(ftsHit.results.some(r => r.book_name === 'gone'), true);

            // (b) Underscore query falls back to escaped LIKE cleanly (no FTS5 phrase error on detail=none)
            const underHit = store.syncAndSearchWorldbooks(worldsDir, 'removed_kw', 20);
            assert.equal(underHit.ok, true);
            assert.equal(underHit.results.some(r => r.book_name === 'gone'), true);

            // (c) Escaped '%' must match '100%' entry only, NOT wildcard match '1000'
            const pctHit = store.syncAndSearchWorldbooks(worldsDir, '100%', 20);
            assert.equal(pctHit.ok, true);
            assert.equal(pctHit.results.length, 1);
            assert.equal(pctHit.results[0].uid, '0');

            // Unlinking gone.json prunes it from index on next search
            fs.unlinkSync(gonePath);
            const afterDelete = store.syncAndSearchWorldbooks(worldsDir, 'puretoken', 20);
            assert.equal(afterDelete.results.some(r => r.book_name === 'gone'), false);

            // Chat FTS5 search regression (syncAndSearchChats must not throw ReferenceError)
            const chatsDir = path.join(tmpDir, 'chats');
            fs.mkdirSync(chatsDir, { recursive: true });
            const chatMatch = path.join(chatsDir, 'match.jsonl');
            const chatOther = path.join(chatsDir, 'other.jsonl');
            fs.writeFileSync(chatMatch, '{"user_name":"U","character_name":"C"}\n{"mes":"Found secretneedle inside chat turn"}\n');
            fs.writeFileSync(chatOther, '{"user_name":"U","character_name":"C"}\n{"mes":"Unrelated conversation text"}\n');
            const hitsBefore = store.hits.chatFts;
            const chatRes = store.syncAndSearchChats([chatMatch, chatOther], ['secretneedle']);
            assert.ok(chatRes instanceof Set, 'syncAndSearchChats must return a Set, not null');
            assert.equal(chatRes.has(chatMatch), true);
            assert.equal(chatRes.has(chatOther), false);
            assert.equal(store.hits.chatFts, hitsBefore + 1);

            const nowSec = (Date.now() + 2000) / 1000;
            fs.writeFileSync(chatOther, '{"user_name":"U","character_name":"C"}\n{"mes":"Updated with secretneedle now"}\n');
            fs.utimesSync(chatOther, nowSec, nowSec);
            const chatRes2 = store.syncAndSearchChats([chatMatch, chatOther], ['secretneedle']);
            assert.ok(chatRes2 instanceof Set);
            assert.equal(chatRes2.has(chatMatch), true);
            assert.equal(chatRes2.has(chatOther), true);
        } finally {
            store.close();
        }
    });
});

// ---------------------------------------------------------------------------
// Property 185 (v14.0.1): Empty World Info (1-0..0) on card delete -> re-import -> add lorebook
// ---------------------------------------------------------------------------
test('P185 [v14.0.1 Empty Lorebook 1-0..0 Fix]: fresh/upgrade idempotency, missing/stale cache guard, overwrite await, UID backfill & plugin cache invalidation', async () => {
    const { applyWorldInfoRuntimeHooks } = await import('../modules/patches/worldinfo-runtime-hooks-patch.mjs');
    const { patchWorldInfoServer } = await import('../modules/patches/worldinfo-server-patch.mjs');
    const { applyRamCachesPatch } = await import('../modules/patches/ram-caches-and-tokens-patch.mjs');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');
    const { buildBookIndex } = await import('../templates/st-v9-wi-pager.js');
    const { fetchWorldInfoPage } = await import('../templates/st-v9-wi-client.js');
    const { init: initV10Plugin } = await import('../templates/st-v10-server-plugin.mjs');

    const vanillaWiClient = [
        'export async function loadWorldInfo(name) {',
        '    if (!name) {',
        '        return;',
        '    }',
        '',
        '    if (worldInfoCache.has(name)) {',
        '        return worldInfoCache.get(name);',
        '    }',
        '',
        "    const response = await fetch('/api/worldinfo/get', {",
        "        method: 'POST',",
        '        headers: getRequestHeaders(),',
        '        body: JSON.stringify({ name: name }),',
        "        cache: 'no-cache',",
        '    });',
        '',
        '    if (response.ok) {',
        '        const data = await response.json();',
        '        migrateWorldInfoData(name, data);',
        '        worldInfoCache.set(name, data);',
        '        return data;',
        '    }',
        '',
        '    return null;',
        '}',
        '',
        'export async function saveWorldInfo(name, data, immediately = false) {',
        '    if (!name || !data) return;',
        '    if (!data.__stV9PagedPartial) worldInfoCache.set(name, data);',
        '    if (immediately) return await _save(name, data);',
        '    saveWorldDebounced(name, data);',
        '}',
        '',
        'export async function deleteWorldInfo(worldInfoName) {',
        '    if (!world_names.includes(worldInfoName)) return false;',
        '    if (worldInfoCache.has(worldInfoName)) {',
        '        worldInfoCache.delete(worldInfoName);',
        '    }',
        '    return true;',
        '}',
        '',
        'export async function createNewWorldInfo(worldName, { interactive = false } = {}) {',
        "    const allowed = await checkOverwriteExistingData('World Info', world_names, sanitizedWorldName, { interactive: interactive, actionName: 'Create', deleteAction: (existingName) => deleteWorldInfo(existingName) });",
        '    if (!allowed) {',
        '        return false;',
        '    }',
        '    return true;',
        '}',
        '',
        'export async function importWorldInfo(file) {',
        "    const allowed = await checkOverwriteExistingData('World Info', world_names, sanitizedWorldName, { interactive: true, actionName: 'Import', deleteAction: (existingName) => deleteWorldInfo(existingName) });",
        '    if (!allowed) {',
        '        return false;',
        '    }',
        "    const result = await fetch('/api/worldinfo/import', { method: 'POST' });",
        '    const data = await result.json();',
        '    if (data.name) {',
        '        await updateWorldInfoList();',
        '    }',
        '    return data.name;',
        '}',
        '',
        'export async function importEmbeddedWorldInfo(skipPopup = false) {',
        '    await saveWorldInfo(bookName, convertedBook, true);',
        '    await updateWorldInfoList();',
        "    $('#character_world').val(bookName).trigger('change');",
        '',
        "    toastr.success(t`The world '${bookName}' has been imported and linked to the character successfully.`, t`World/Lorebook imported`);",
        '',
        '    const newIndex = world_names.indexOf(bookName);',
        '    return newIndex;',
        '}',
    ].join('\n');

    // 1. Fresh install + idempotency (client hooks)
    const r1 = applyWorldInfoRuntimeHooks(vanillaWiClient);
    assert.equal(r1.didChange, true);
    assert.ok(r1.content.includes('_stWiSafeCacheV1401'));
    assert.ok(r1.content.includes('_stWiImportRaceFixV1401'));
    assert.ok(r1.content.includes('_stBumpWiCacheGen(name)'));
    assert.ok(r1.content.includes('_stBumpWiCacheGen(worldInfoName)'));
    assert.ok(r1.content.includes('_resolvedBookName'));
    const r2 = applyWorldInfoRuntimeHooks(r1.content);
    assert.equal(r2.didChange, false, 'Run 2 of client runtime hooks must be idempotent');

    // 2. Upgrade from v14.0.0 (_stWiInFlightV61 without _stWiSafeCacheV1401)
    const v1400Load = [
        '// [ST-LagFix v6.1.0] _stWiInFlightV61',
        'const _stWiInFlight = new Map();',
        'export async function loadWorldInfo(name) {',
        '    if (!name) return;',
        '    if (worldInfoCache.has(name)) return worldInfoCache.get(name);',
        '    const _pending = _stWiInFlight.get(name);',
        '    if (_pending) {',
        '        const _ok = await _pending;',
        '        return (_ok && worldInfoCache.has(name)) ? worldInfoCache.get(name) : null;',
        '    }',
        '    let _primaryData = null;',
        '    const _req = (async () => {',
        "        const response = await fetch('/api/worldinfo/get', { method: 'POST', headers: getRequestHeaders(), body: JSON.stringify({ name: name }), cache: 'no-cache' });",
        '        if (response.ok) {',
        '            const data = await response.json();',
        '            migrateWorldInfoData(name, data);',
        '            _primaryData = data;',
        '            worldInfoCache.set(name, data);',
        '            return true;',
        '        }',
        '        return false;',
        '    })();',
        '    _stWiInFlight.set(name, _req);',
        '    try { const _ok = await _req; return _ok ? _primaryData : null; }',
        '    finally { if (_stWiInFlight.get(name) === _req) _stWiInFlight.delete(name); }',
        '}',
    ].join('\n');
    const upg1 = applyWorldInfoRuntimeHooks(v1400Load);
    assert.equal(upg1.didChange, true);
    assert.ok(upg1.content.includes('_stWiSafeCacheV1401'));
    assert.equal((upg1.content.match(/const _stWiInFlight = new Map\(\);/g) || []).length, 1);
    assert.equal(applyWorldInfoRuntimeHooks(upg1.content).didChange, false);

    // 3. Behavioral simulation of client guards (missing file, in-flight race, un-awaited delete overwrite)
    const wiCache = new Map();
    const events = [];
    let releaseStaleGet = null;
    let releaseDelete = null;
    let getCallCount = 0;
    const simCtx = {
        worldInfoCache: wiCache,
        world_names: ['existing_book'],
        sanitizedWorldName: 'existing_book',
        bookName: 'New: Book?',
        convertedBook: { entries: { '0': { uid: 0, content: 'ok' } } },
        getRequestHeaders: () => ({}),
        migrateWorldInfoData: () => {},
        _save: async () => {},
        saveWorldDebounced: () => {},
        updateWorldInfoList: async () => { events.push('list'); },
        getSanitizedFilename: async (n) => n.replace(/[:?]/g, ''),
        checkOverwriteExistingData: async (_t, _names, name, opts) => {
            events.push('overwrite_prompt');
            opts.deleteAction(name); // Intentionally NOT awaited (matches vanilla ST utils.js:2488)
            return true;
        },
        $: () => ({ val: () => ({ trigger: () => {} }) }),
        toastr: { success: () => {} },
        t: (strings, ...vals) => strings.reduce((a, s, i) => a + s + (vals[i] ?? ''), ''),
        fetch: async (url, init) => {
            if (url === '/api/worldinfo/get') {
                const body = JSON.parse(init.body);
                getCallCount++;
                if (body.name === 'missing_book') {
                    return {
                        ok: true,
                        headers: new Headers({ 'X-ST-WI-Missing': '1' }),
                        json: async () => ({ entries: {} }),
                    };
                }
                if (body.name === 'unlisted_empty') {
                    return {
                        ok: true,
                        headers: new Headers(),
                        json: async () => ({ entries: {} }),
                    };
                }
                if (body.name === 'race_book') {
                    return await new Promise((resolve) => {
                        releaseStaleGet = () => resolve({
                            ok: true,
                            headers: new Headers(),
                            json: async () => ({ entries: {} }),
                        });
                    });
                }
            }
            if (url === '/api/worldinfo/import') {
                events.push('import_api');
                return { ok: true, json: async () => ({ name: 'existing_book' }) };
            }
            return { ok: true, json: async () => ({}) };
        },
    };
    const runnableSrc = r1.content.replace(/export\s+async\s+function/g, 'async function');
    vm.runInNewContext(
        `${runnableSrc}\nglobalThis.__fn = { loadWorldInfo, saveWorldInfo, deleteWorldInfo, importWorldInfo };`,
        simCtx,
    );
    const { loadWorldInfo, saveWorldInfo, deleteWorldInfo, importWorldInfo } = simCtx.__fn;
    // Override deleteWorldInfo for overwrite race test so we can verify await ordering
    const origDelete = deleteWorldInfo;
    simCtx.deleteWorldInfo = async (name) => {
        events.push(`delete_start:${name}`);
        await new Promise((r) => { releaseDelete = r; });
        events.push(`delete_end:${name}`);
        return await origDelete(name);
    };
    vm.runInNewContext('deleteWorldInfo = globalThis.deleteWorldInfo;', Object.assign(simCtx, { deleteWorldInfo: simCtx.deleteWorldInfo }));

    // (a) Missing book with X-ST-WI-Missing header MUST NOT enter worldInfoCache
    const missRes = await loadWorldInfo('missing_book');
    assert.deepEqual(missRes, { entries: {} });
    assert.equal(wiCache.has('missing_book'), false);

    // (b) Unlisted empty book (legacy ST server without header) MUST NOT enter worldInfoCache
    const unlistedRes = await loadWorldInfo('unlisted_empty');
    assert.deepEqual(unlistedRes, { entries: {} });
    assert.equal(wiCache.has('unlisted_empty'), false);

    // (c) Stale in-flight GET returning {} AFTER saveWorldInfo MUST NOT clobber worldInfoCache
    simCtx.world_names.push('race_book');
    const inflightPromise = loadWorldInfo('race_book');
    await new Promise((r) => setTimeout(r, 10));
    const freshBook = { entries: { '0': { uid: 0, content: 'fresh lore' } } };
    await saveWorldInfo('race_book', freshBook, true);
    assert.equal(wiCache.get('race_book'), freshBook);
    assert.equal(typeof releaseStaleGet, 'function');
    releaseStaleGet();
    await inflightPromise;
    assert.equal(wiCache.get('race_book'), freshBook, 'Stale in-flight response must not overwrite newer saved book');
    assert.ok(getCallCount >= 3);

    // (d) importWorldInfo must await un-awaited deleteAction before calling /api/worldinfo/import & evict stale cache
    wiCache.set('existing_book', { entries: {} });
    const impPromise = importWorldInfo({});
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(events.includes('delete_start:existing_book'));
    assert.equal(events.includes('import_api'), false, 'import API must wait until deleteWorldInfo resolves');
    releaseDelete();
    await impPromise;
    assert.ok(events.indexOf('delete_end:existing_book') < events.indexOf('import_api'));
    assert.equal(wiCache.has('existing_book'), false, 'importWorldInfo must clear stale cache before editor open');

    // 4. Server patch fresh install & idempotency (both LF & CRLF)
    for (const eol of ['\n', '\r\n']) {
        await withTempDir('st-p185-srv-', async (stRoot) => {
            const wiSrvRel = 'src/endpoints/worldinfo.js';
            const wiSrvPath = path.join(stRoot, wiSrvRel);
            fs.mkdirSync(path.dirname(wiSrvPath), { recursive: true });
            const srvSample = [
                "import fs from 'node:fs';",
                "import path from 'node:path';",
                "import express from 'express';",
                "import sanitize from 'sanitize-filename';",
                "import { sync as writeFileAtomicSync } from 'write-file-atomic';",
                'export function readWorldInfoFile(directories, worldInfoName, allowDummy) {',
                '    const filename = sanitize(`${worldInfoName}.json`);',
                '    const pathToWorldInfo = path.join(directories.worlds, filename);',
                '    const worldInfoText = fs.readFileSync(pathToWorldInfo, \'utf8\');',
                '    const worldInfo = JSON.parse(worldInfoText);',
                '    return worldInfo;',
                '}',
                'export const router = express.Router();',
                "router.post('/get', (request, response) => {",
                '    if (!request.body?.name) {',
                '        return response.sendStatus(400);',
                '    }',
                '',
                '    const file = readWorldInfoFile(request.user.directories, request.body.name, true);',
                '',
                '    return response.send(file);',
                '});',
                "router.post('/delete', (request, response) => {",
                '    if (!request.body?.name) return response.sendStatus(400);',
                '    const worldInfoName = request.body.name;',
                '    const filename = sanitize(`${worldInfoName}.json`);',
                '    const pathToWorldInfo = path.join(request.user.directories.worlds, filename);',
                '    if (!fs.existsSync(pathToWorldInfo)) {',
                "        throw new Error(`World info file ${filename} doesn't exist.`);",
                '    }',
                '    fs.unlinkSync(pathToWorldInfo);',
                '    return response.sendStatus(200);',
                '});',
                "router.post('/import', (request, response) => {",
                '    const pathToNewFile = path.join(request.user.directories.worlds, filename);',
                '    const worldName = path.parse(pathToNewFile).name;',
                '    writeFileAtomicSync(pathToNewFile, fileContents);',
                '    return response.send({ name: worldName });',
                '});',
                "router.post('/edit', (request, response) => {",
                '    writeFileAtomicSync(pathToFile, JSON.stringify(request.body.data, null, 4));',
                '    return response.send({ ok: true });',
                '});',
            ].join(eol);
            fs.writeFileSync(wiSrvPath, srvSample, 'utf8');
            const backup = { backupFile() {}, recordCreated() {}, restoreSingleFile() {} };
            const results = [];
            const selected = new Set(['patch_ram_caches']);
            await applyRamCachesPatch({ stPath: stRoot, selected, backup, results, incompatibleFiles: [] });
            const pWi1 = await patchWorldInfoServer({ stPath: stRoot, backup });
            assert.equal(pWi1.status, 'applied');
            const patchedSrv = fs.readFileSync(wiSrvPath, 'utf8');
            assert.ok(patchedSrv.includes("response.setHeader('X-ST-WI-Missing', '1');"));
            assert.ok(patchedSrv.includes('__ST_INVALIDATE_WI_PLUGIN_CACHE__?.(p)'));
            assert.ok(patchedSrv.includes('_stWiIoQueueV1401'));
            assert.equal(isCoreHookApplied('patch_ram_caches', wiSrvRel, patchedSrv), true);
            assert.equal(isCoreHookApplied('patch_worldinfo_perf', wiSrvRel, patchedSrv), true);

            const pWi2 = await patchWorldInfoServer({ stPath: stRoot, backup });
            assert.equal(pWi2.status, 'already_applied');
        });
    }

    // 5. buildBookIndex UID backfill + fetchWorldInfoPage empty non-search fallback
    const idxNoUid = buildBookIndex({ entries: { '7': { key: ['hero'], comment: 'No UID field', content: 'Lore' } } });
    assert.equal(idxNoUid.entries.length, 1);
    assert.equal(idxNoUid.entries[0].uid, 7);

    const origFetch = globalThis.fetch;
    try {
        globalThis.fetch = async () => new Response(JSON.stringify({ ok: true, entries: [], totalEntries: 0, page: 1, pageSize: 25, totalPages: 1, filteredCount: 0 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
        });
        const emptyNoSearch = await fetchWorldInfoPage('empty_book', {}, { page: 1, pageSize: 25, search: '' });
        assert.equal(emptyNoSearch.ok, false, 'Empty non-search paged response must fall back to loadWorldInfo');

        globalThis.fetch = async () => new Response(JSON.stringify({ ok: true, entries: [{ key: ['k'], content: 'c' }], totalEntries: 1, page: 1, pageSize: 25, totalPages: 1, filteredCount: 1 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
        });
        const missingUidPage = await fetchWorldInfoPage('no_uid_book', {}, { page: 1, pageSize: 25, search: '' });
        assert.equal(missingUidPage.ok, true);
        assert.equal(Object.keys(missingUidPage.pagedData.entries).length, 1);
    } finally {
        globalThis.fetch = origFetch;
    }

    // 6. st-v10-server-plugin wiBookCache immediate invalidation (same mtimeMs/size) & sanitized book fallback
    await withTempDir('st-p185-plugin-', async (tmpDir) => {
        const worldsDir = path.join(tmpDir, 'worlds');
        fs.mkdirSync(worldsDir, { recursive: true });
        const bookPath = path.join(worldsDir, 'My Book.json');
        const fixedTime = new Date('2026-12-25T00:00:00Z');
        const payload1 = JSON.stringify({ entries: { '0': { uid: 0, comment: 'OLD1', content: 'AAA' } } });
        fs.writeFileSync(bookPath, payload1, 'utf8');
        fs.utimesSync(bookPath, fixedTime, fixedTime);

        const routes = new Map();
        const fakeRouter = {
            get: (p, fn) => routes.set(`GET ${p}`, fn),
            post: (p, fn) => routes.set(`POST ${p}`, fn),
        };
        const wiPagerMod = await import('../templates/st-v9-wi-pager.js');
        await initV10Plugin(fakeRouter, {
            serverDirectory: tmpDir,
            publicRoot: tmpDir,
            worldsDir,
            wiPagerMod,
            enableUserAccounts: false,
        });
        const callWiPage = async (name) => {
            let statusCode = 200;
            let body = null;
            const req = { body: { name, page: 1, pageSize: 25 }, query: {} };
            const res = {
                status(code) { statusCode = code; return this; },
                json(obj) { body = obj; return this; },
                setHeader() {},
                end(buf) { body = buf; return this; },
            };
            await routes.get('POST /wi-page')(req, res);
            return { statusCode, body };
        };

        const first = await callWiPage('My: Book?');
        assert.equal(first.statusCode, 200);
        assert.equal(first.body.entries[0].comment, 'OLD1');

        // Overwrite with IDENTICAL byte length and mtimeMs
        const payload2 = JSON.stringify({ entries: { '0': { uid: 0, comment: 'NEW2', content: 'BBB' } } });
        assert.equal(payload2.length, payload1.length);
        fs.writeFileSync(bookPath, payload2, 'utf8');
        fs.utimesSync(bookPath, fixedTime, fixedTime);

        globalThis.__ST_INVALIDATE_WI_PLUGIN_CACHE__?.(bookPath);
        const second = await callWiPage('My Book');
        assert.equal(second.statusCode, 200);
        assert.equal(second.body.entries[0].comment, 'NEW2', 'Plugin wiBookCache must invalidate immediately on hook call even when mtimeMs & size match');
    });
});

// ---------------------------------------------------------------------------
// Property 186 (v14.0.3): Clean-install chain patch_worldinfo_perf -> patch_v9_wave2_boot_dom
// ---------------------------------------------------------------------------
test('P186 [v14.0.3 Clean-Install Chain]: patch_worldinfo_perf (_stBumpWiCacheGen) -> patch_v9_wave2_boot_dom applies cleanly on vanilla world-info.js without breaking cacheSetAnchor', async () => {
    const { applyWorldInfoRuntimeHooks } = await import('../modules/patches/worldinfo-runtime-hooks-patch.mjs');
    const { applyWave9And10Patches } = await import('../modules/patches/wave-network-plugin-patch.mjs');
    const { BackupSession, syntaxCheckJs } = await import('../modules/patch-primitives.mjs');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');

    const baseWiClient = [
        "import { batchPopulateWorldInfoSelects, fastBackfillWorldInfoFields } from './st-v9-wi-client.js';",
        '',
        'export async function showWorldEditor(name) {',
        '    if (!name) {',
        '        await hideWorldEditor();',
        '        return;',
        '    }',
        '',
        '    const wiData = await loadWorldInfo(name);',
        '    await displayWorldEntries(name, wiData);',
        '}',
        '',
        'export async function loadWorldInfo(name) {',
        '    if (!name) {',
        '        return;',
        '    }',
        '',
        '    if (worldInfoCache.has(name)) {',
        '        return worldInfoCache.get(name);',
        '    }',
        '',
        "    const response = await fetch('/api/worldinfo/get', {",
        "        method: 'POST',",
        '        headers: getRequestHeaders(),',
        '        body: JSON.stringify({ name: name }),',
        "        cache: 'no-cache',",
        '    });',
        '',
        '    if (response.ok) {',
        '        const data = await response.json();',
        '        migrateWorldInfoData(name, data);',
        '        worldInfoCache.set(name, data);',
        '        return data;',
        '    }',
        '',
        '    return null;',
        '}',
        '',
        'function updateWorldEntryKeyOptionsCache(keyOptions, { remove = false, reset = false } = {}) {',
        '    if (!keyOptions.length) return;',
        '}',
        '',
        'function getWorldInfoData() {',
        '        // Cache keys',
        '        const keys = entriesArray.flatMap(entry => [...entry.key, ...entry.keysecondary]);',
        '        updateWorldEntryKeyOptionsCache(keys, { reset: true });',
        '    return {',
        '        ajax: dynamicSelect2DataViaAjax(() => worldEntryKeyOptionsCache),',
        '    };',
        '}',
        '',
        'export async function saveWorldInfo(name, data, immediately = false) {',
        '    const entryKeys = Object.keys(data.entries || {});',
        '    let savedDelta = false;',
        '    if (',
        '        entryKeys.length >= 80 &&',
        '        dirty &&',
        '        !dirty.fullRequired &&',
        '        dirty.uids.size > 0 &&',
        '        dirty.uids.size <= 25 &&',
        '        entryKeys.length === dirty.entryCount',
        '    ) {',
        '        savedDelta = true;',
        '    }',
        '    if (!savedDelta) {',
        "        await fetch('/api/worldinfo/edit', {",
        "            method: 'POST',",
        '        });',
        '    }',
        '    // Update cache immediately, so any future call can pull from this',
        '    worldInfoCache.set(name, data);',
        '}',
    ].join('\n');

    const wiHooked = applyWorldInfoRuntimeHooks(baseWiClient);
    assert.equal(wiHooked.didChange, true);
    assert.ok(wiHooked.content.includes("if (typeof _stBumpWiCacheGen === 'function') _stBumpWiCacheGen(name);\n    worldInfoCache.set(name, data);"));

    await withTempDir('st-p186-clean-wi-', async (dir) => {
        const wiCliRel = 'public/scripts/world-info.js';
        const wiCliAbs = path.join(dir, wiCliRel);
        const wiSrvAbs = path.join(dir, 'src/endpoints/worldinfo.js');
        const scriptAbs = path.join(dir, 'public/script.js');
        fs.mkdirSync(path.dirname(wiCliAbs), { recursive: true });
        fs.mkdirSync(path.dirname(wiSrvAbs), { recursive: true });

        fs.writeFileSync(wiSrvAbs, "import { stSqliteStore } from '../st-sqlite-store.js';\nfunction _stWiGetParsedBook() {}\nrouter.post('/save', (req, response) => {\n    if (_stWiParsedCache.size >= 2) {}\n    return response.send({ ok: true });\n});\n", 'utf8');
        fs.writeFileSync(scriptAbs, 'export function stub() {}\n', 'utf8');

        for (const [label, wiContent] of [
            ['after_v1401_hooks', wiHooked.content],
            ['pre_v1401_vanilla', baseWiClient],
        ]) {
            fs.writeFileSync(wiCliAbs, wiContent, 'utf8');
            const results = [];
            const incompatibleFiles = [];
            const backup = new BackupSession(dir, 'default-user', ['patch_v9_wave2_boot_dom']);
            const recordHookOutcome = (checkId, relPath, resObj, hookLabel, appliedParts, failedParts) => {
                if (resObj.changed) appliedParts.push(hookLabel);
                if (resObj.status === 'incompatible') {
                    incompatibleFiles.push({ checkId, rel: relPath, needle: hookLabel });
                    failedParts.push(`hook ${relPath} incompatible (${hookLabel})`);
                }
                if (resObj.status === 'failed') failedParts.push(resObj.reason);
            };
            await applyWave9And10Patches({
                stPath: dir,
                configPath: path.join(dir, 'config.yaml'),
                selected: new Set(['patch_v9_wave2_boot_dom']),
                backup,
                results,
                incompatibleFiles,
                recordHookOutcome,
            });
            assert.equal(
                incompatibleFiles.filter((f) => f.rel === wiCliRel).length,
                0,
                `${label}: world-info.js must not be marked incompatible`,
            );
            const out = fs.readFileSync(wiCliAbs, 'utf8');
            assert.equal((await syntaxCheckJs(wiCliAbs)).ok, true, `${label}: output must pass syntax check`);
            assert.equal(isCoreHookApplied('patch_v9_wave2_boot_dom', wiCliRel, out), true, `${label}: v9_wave2 predicate must pass`);
            assert.ok(out.includes('if (!data.__stV9PagedPartial) worldInfoCache.set(name, data);'), `${label}: partial cache guard must be applied`);
            if (label === 'after_v1401_hooks') {
                assert.ok(
                    out.includes("if (typeof _stBumpWiCacheGen === 'function') _stBumpWiCacheGen(name);\n    if (!data.__stV9PagedPartial) worldInfoCache.set(name, data);"),
                    'after_v1401_hooks must preserve _stBumpWiCacheGen(name) right above worldInfoCache.set',
                );
            }
        }
    });
});

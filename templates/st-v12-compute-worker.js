// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// ST-LagFix v12.0.0 Sidecar: Lightweight Compute Worker (<3 MB RAM, PC & Android)
// Uses st-v12-wasm-bridge.js (XXH3-128, shared AC slot 0, Vietnamese fold) with silent JS fallback.
import {
    hashStreamingChunks,
    initWasmCore,
    isWasmCoreReady,
    setWasmCoreEnabled,
    wasmAcAddPattern,
    wasmAcBuild,
    wasmAcIsOwner,
    wasmAcReset,
    wasmAcScan,
    wasmFoldVietnamese,
} from './st-v12-wasm-bridge.js';

/**
 * @param {string} s
 * @returns {string}
 */
function foldText(s) {
    if (typeof s !== 'string' || !s) return '';
    if (isWasmCoreReady()) {
        const folded = wasmFoldVietnamese(s);
        if (folded !== null) return folded;
    }
    return s
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'd')
        .toLowerCase();
}

/**
 * @param {number[]} h
 * @param {string} s
 * @returns {number[]}
 */
function hashStrUpdate(h, s) {
    if (typeof s !== 'string') return h;
    let a = h[0];
    let b = h[1];
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        a = Math.imul(a ^ c, 16777619) >>> 0;
        b = Math.imul(b ^ (c + (i & 255)), 2246822507) >>> 0;
    }
    h[0] = Math.imul(a ^ s.length, 2654435761) >>> 0;
    h[1] = Math.imul(b ^ s.length, 3266489909) >>> 0;
    return h;
}

/**
 * @typedef {{ key: string, eIdx: number, isSec: boolean }} WiKeywordSpec
 * @typedef {{ next: Map<number, number>, fail: number, out: number[] }} TrieNode
 */

/**
 * @param {WiKeywordSpec[]} keywords
 * @returns {{ nodes: TrieNode[], keywords: WiKeywordSpec[] }}
 */
function buildTrie(keywords) {
    /** @type {TrieNode[]} */
    const nodes = [{ next: new Map(), fail: 0, out: [] }];
    for (let p = 0; p < keywords.length; p++) {
        const kw = keywords[p];
        if (!kw || typeof kw.key !== 'string' || !kw.key.length) continue;
        let cur = 0;
        for (let i = 0; i < kw.key.length; i++) {
            const ch = kw.key.charCodeAt(i);
            let nxt = nodes[cur].next.get(ch);
            if (nxt === undefined) {
                nxt = nodes.length;
                nodes.push({ next: new Map(), fail: 0, out: [] });
                nodes[cur].next.set(ch, nxt);
            }
            cur = nxt;
        }
        nodes[cur].out.push(p);
    }
    /** @type {number[]} */
    const queue = [];
    for (const nxt of nodes[0].next.values()) {
        nodes[nxt].fail = 0;
        queue.push(nxt);
    }
    let qi = 0;
    while (qi < queue.length) {
        const u = queue[qi++];
        for (const [ch, v] of nodes[u].next.entries()) {
            let f = nodes[u].fail;
            while (f !== 0 && !nodes[f].next.has(ch)) f = nodes[f].fail;
            const fb = nodes[f].next.get(ch);
            nodes[v].fail = fb !== undefined ? fb : 0;
            if (nodes[nodes[v].fail].out.length) {
                nodes[v].out = nodes[v].out.concat(nodes[nodes[v].fail].out);
            }
            queue.push(v);
        }
    }
    return { nodes, keywords };
}

/**
 * @param {{ nodes: TrieNode[], keywords: WiKeywordSpec[] }} trie
 * @param {string} text
 * @param {number} entryCount
 * @returns {{ priHit: Uint32Array, secCount: Uint32Array }}
 */
function scanTrie(trie, text, entryCount) {
    const priHit = new Uint32Array(entryCount);
    const secCount = new Uint32Array(entryCount);
    const nodes = trie.nodes;
    const keywords = trie.keywords;
    const hay = typeof text === 'string' ? text.toLowerCase() : '';
    const seenSec = new Set();
    let state = 0;
    for (let i = 0; i < hay.length; i++) {
        const ch = hay.charCodeAt(i);
        while (state !== 0 && !nodes[state].next.has(ch)) state = nodes[state].fail;
        const nxt = nodes[state].next.get(ch);
        state = nxt !== undefined ? nxt : 0;
        const out = nodes[state].out;
        if (out.length) {
            for (let k = 0; k < out.length; k++) {
                const kw = keywords[out[k]];
                if (kw.isSec) {
                    const sk = (kw.eIdx * 65536) + out[k];
                    if (!seenSec.has(sk)) {
                        seenSec.add(sk);
                        secCount[kw.eIdx]++;
                    }
                } else {
                    priHit[kw.eIdx] = 1;
                }
            }
        }
    }
    return { priHit, secCount };
}

export function createComputeKernel() {
    /** @type {Map<string, { nodes: TrieNode[], keywords: WiKeywordSpec[] }>} */
    const trieCache = new Map();
    const MAX_TRIES = 8;
    let lastWasmSlot0Key = '';

    /**
     * @param {string} key
     * @param {number} nEntries
     * @param {WiKeywordSpec[]} normKw
     * @returns {boolean}
     */
    const loadWasmSlot0 = (key, nEntries, normKw) => {
        if (!isWasmCoreReady() || normKw.length === 0) return false;
        const slotSig = `${key}|${nEntries}|${normKw.length}`;
        const ownerTag = `cw:${slotSig}`;
        if (lastWasmSlot0Key === slotSig && wasmAcIsOwner(0, ownerTag)) return true;
        if (!wasmAcReset(0, nEntries, ownerTag)) return false;
        for (let i = 0; i < normKw.length; i++) {
            const kw = normKw[i];
            const slotCode = ((kw.eIdx | 0) << 2) | (kw.isSec ? 1 : 0);
            if (!wasmAcAddPattern(0, kw.key, slotCode, false)) {
                lastWasmSlot0Key = '';
                return false;
            }
        }
        if (!wasmAcBuild(0)) {
            lastWasmSlot0Key = '';
            return false;
        }
        lastWasmSlot0Key = slotSig;
        return true;
    };

    /**
     * @param {unknown} str
     * @returns {string}
     */
    const foldHelper = foldText;
    void foldHelper;
    return {
        /**
         * @param {{ indexKey?: string, entryCount?: number, keywords?: WiKeywordSpec[], bundles?: Array<{ id?: any, text?: string }> }} options
         * @returns {{ results: Array<{ id: any, priHit: Uint32Array, secCount: Uint32Array }>, transfer: ArrayBufferLike[] }}
         */
        wiScan({ indexKey, entryCount = 0, keywords, bundles = [] }) {
            const key = String(indexKey || 'default');
            const nEntries = Math.max(0, entryCount | 0);
            let trie = trieCache.get(key);
            if (!trie && Array.isArray(keywords)) {
                const normKw = keywords.map((kw) => ({
                    key: String(kw.key || '').toLowerCase(),
                    eIdx: kw.eIdx | 0,
                    isSec: Boolean(kw.isSec),
                })).filter((kw) => kw.key.length > 0);
                trie = buildTrie(normKw);
                if (trieCache.size >= MAX_TRIES) {
                    const oldestKey = trieCache.keys().next().value;
                    if (oldestKey !== undefined) trieCache.delete(oldestKey);
                }
                trieCache.set(key, trie);
            }
            if (!trie) return { results: [], transfer: [] };
            const useWasm = loadWasmSlot0(key, nEntries, trie.keywords);
            /** @type {Array<{ id: any, priHit: Uint32Array, secCount: Uint32Array }>} */
            const results = [];
            /** @type {ArrayBufferLike[]} */
            const transfer = [];
            for (let i = 0; i < (bundles || []).length; i++) {
                const b = bundles[i];
                const text = b?.text || '';
                if (useWasm) {
                    const priHit = new Uint32Array(nEntries);
                    const secCount = new Uint32Array(nEntries);
                    const hay = typeof text === 'string' ? text.toLowerCase() : '';
                    if (wasmAcScan(0, hay, priHit, secCount, null)) {
                        results.push({ id: b?.id ?? i, priHit, secCount });
                        transfer.push(priHit.buffer, secCount.buffer);
                        continue;
                    }
                    lastWasmSlot0Key = '';
                }
                const { priHit, secCount } = scanTrie(trie, text, nEntries);
                results.push({ id: b?.id ?? i, priHit, secCount });
                transfer.push(priHit.buffer, secCount.buffer);
            }
            return { results, transfer };
        },

        /**
         * @param {{ sig?: string, descriptors?: Array<Record<string, any>> }} options
         */
        buildCharIndex({ sig, descriptors = [] }) {
            const entries = [];
            for (let i = 0; i < (descriptors || []).length; i++) {
                const d = descriptors[i];
                if (!d) continue;
                const nameFold = foldText(d.name || '');
                const tagsFold = foldText(Array.isArray(d.tags) ? d.tags.join(' ') : (d.tags || ''));
                const highMetaFold = foldText(d.highMeta || '');
                const bodyFold = foldText(d.body || '');
                const combinedFold = `${nameFold} ${tagsFold} ${highMetaFold} ${bodyFold}`.trim();
                entries.push({
                    key: d.key,
                    nameFold,
                    tagsFold,
                    highMetaFold,
                    bodyFold,
                    combinedFold,
                });
            }
            return { sig: String(sig || ''), entries };
        },

        /**
         * @param {{ chatId?: any, characterId?: any, groupId?: any, messages?: any[], metadata?: any }} options
         * @returns {string}
         */
        computeSaveHash({ chatId, characterId, groupId, messages = [], metadata }) {
            const len = Array.isArray(messages) ? messages.length : 0;
            let metaStr;
            try {
                metaStr = JSON.stringify(metadata ?? null);
            } catch {
                metaStr = `${Date.now()}:${Math.random()}`;
            }
            if (typeof metaStr !== 'string') metaStr = 'null';
            if (isWasmCoreReady()) {
                const chunks = new Array((len * 2) + 1);
                let ci = 0;
                for (let i = 0; i < len; i++) {
                    const m = messages[i];
                    if (m === null || m === undefined) {
                        chunks[ci++] = `|${i}:\0`;
                        chunks[ci++] = '';
                        continue;
                    }
                    let serialized;
                    try {
                        serialized = JSON.stringify(m);
                    } catch {
                        serialized = `${Date.now()}:${Math.random()}`;
                    }
                    if (typeof serialized !== 'string') serialized = `${Date.now()}:${Math.random()}`;
                    chunks[ci++] = `|${i}:${serialized.length}:`;
                    chunks[ci++] = serialized;
                }
                chunks[ci] = `|META:${metaStr}`;
                const digest = hashStreamingChunks(chunks);
                if (digest !== null) {
                    return `${chatId ?? ''}|${characterId ?? ''}|${groupId ?? ''}|${len}|${digest}`;
                }
            }
            const h = [2166136261, 0x9e3779b9];
            for (let i = 0; i < len; i++) {
                const m = messages[i];
                if (m === null || m === undefined) {
                    hashStrUpdate(h, `|${i}:\0`);
                    continue;
                }
                // Hash the full serialized message so deep MVU mutations and arbitrary extension fields are never skipped.
                let serialized;
                try {
                    serialized = JSON.stringify(m);
                } catch {
                    serialized = `${Date.now()}:${Math.random()}`;
                }
                if (typeof serialized !== 'string') serialized = `${Date.now()}:${Math.random()}`;
                hashStrUpdate(h, `|${i}:${serialized.length}:`);
                hashStrUpdate(h, serialized);
            }
            return `${chatId ?? ''}|${characterId ?? ''}|${groupId ?? ''}|${len}|${h[0].toString(16)}:${h[1].toString(16)}|${metaStr}`;
        },

        /**
         * @param {boolean} enabled
         */
        setWasmEnabled(enabled) {
            const on = Boolean(enabled);
            setWasmCoreEnabled(on);
            lastWasmSlot0Key = '';
            if (on) void initWasmCore();
            return { enabled: on, ready: isWasmCoreReady() };
        },

        clear() {
            trieCache.clear();
            lastWasmSlot0Key = '';
        },
    };
}

if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof window === 'undefined') {
    const kernel = createComputeKernel();
    self.onmessage = (ev) => {
        const msg = ev?.data;
        if (!msg || typeof msg.id !== 'number') return;
        try {
            if (msg.op === 'wi_scan') {
                const out = kernel.wiScan(msg.payload || {});
                /** @type {any} */ (self).postMessage({ id: msg.id, ok: true, result: out.results }, out.transfer);
            } else if (msg.op === 'char_index_build') {
                const out = kernel.buildCharIndex(msg.payload || {});
                self.postMessage({ id: msg.id, ok: true, result: out });
            } else if (msg.op === 'save_hash') {
                const hash = kernel.computeSaveHash(msg.payload || {});
                self.postMessage({ id: msg.id, ok: true, result: hash });
            } else if (msg.op === 'set_wasm_enabled') {
                const out = kernel.setWasmEnabled(Boolean(msg.payload?.enabled));
                self.postMessage({ id: msg.id, ok: true, result: out });
            } else if (msg.op === 'clear') {
                kernel.clear();
                self.postMessage({ id: msg.id, ok: true, result: true });
            } else {
                self.postMessage({ id: msg.id, ok: false, error: `Unknown op: ${msg.op}` });
            }
        } catch (err) {
            self.postMessage({ id: msg.id, ok: false, error: String(err?.message || err) });
        }
    };
}

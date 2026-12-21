// ST-LagFix v12.0.0 Sidecar: Lightweight Pure-JS Compute Worker (<3 MB RAM, PC & Android)
// Supports: wi_scan (Aho-Corasick, Transferable Uint32Array), char_index_build (Vietnamese fold), save_hash (lossless 2-lane FNV)

function foldText(s) {
    if (typeof s !== 'string' || !s) return '';
    return s
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'd')
        .toLowerCase();
}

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

function buildTrie(keywords) {
    // nodes: [{ next: Map<charCode, nodeId>, fail: number, out: number[] }]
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
    const trieCache = new Map();
    const MAX_TRIES = 8;

    return {
        wiScan({ indexKey, entryCount, keywords, bundles }) {
            const key = String(indexKey || 'default');
            let trie = trieCache.get(key);
            if (!trie && Array.isArray(keywords)) {
                const normKw = keywords.map((kw) => ({
                    key: String(kw.key || '').toLowerCase(),
                    eIdx: kw.eIdx | 0,
                    isSec: Boolean(kw.isSec),
                })).filter((kw) => kw.key.length > 0);
                trie = buildTrie(normKw);
                if (trieCache.size >= MAX_TRIES) trieCache.delete(trieCache.keys().next().value);
                trieCache.set(key, trie);
            }
            if (!trie) return { results: [], transfer: [] };
            const nEntries = Math.max(0, entryCount | 0);
            const results = [];
            const transfer = [];
            for (let i = 0; i < (bundles || []).length; i++) {
                const b = bundles[i];
                const { priHit, secCount } = scanTrie(trie, b?.text || '', nEntries);
                results.push({ id: b?.id ?? i, priHit, secCount });
                transfer.push(priHit.buffer, secCount.buffer);
            }
            return { results, transfer };
        },

        buildCharIndex({ sig, descriptors }) {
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

        computeSaveHash({ chatId, characterId, groupId, messages, metadata }) {
            const len = Array.isArray(messages) ? messages.length : 0;
            const h = [2166136261, 0x9e3779b9];
            for (let i = 0; i < len; i++) {
                const m = messages[i];
                if (!m) { hashStrUpdate(h, '\0'); continue; }
                hashStrUpdate(h, `|${i}:${m.is_user ? 1 : 0}${m.is_system ? 1 : 0}:${m.swipe_id ?? ''}:${m.name ?? ''}:${m.send_date ?? ''}:${m.force_avatar ?? ''}`);
                hashStrUpdate(h, m.mes);
                if (Array.isArray(m.swipes)) {
                    hashStrUpdate(h, `S${m.swipes.length}`);
                    for (let j = 0; j < m.swipes.length; j++) {
                        hashStrUpdate(h, typeof m.swipes[j] === 'string' ? m.swipes[j] : JSON.stringify(m.swipes[j] ?? ''));
                    }
                }
                if (m.variables !== undefined) hashStrUpdate(h, `V${JSON.stringify(m.variables)}`);
                if (m.extra !== undefined) hashStrUpdate(h, `E${JSON.stringify(m.extra)}`);
            }
            return `${chatId ?? ''}|${characterId ?? ''}|${groupId ?? ''}|${len}|${h[0].toString(16)}:${h[1].toString(16)}|${JSON.stringify(metadata ?? null)}`;
        },

        clear() {
            trieCache.clear();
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
                self.postMessage({ id: msg.id, ok: true, result: out.results }, out.transfer);
            } else if (msg.op === 'char_index_build') {
                const out = kernel.buildCharIndex(msg.payload || {});
                self.postMessage({ id: msg.id, ok: true, result: out });
            } else if (msg.op === 'save_hash') {
                const hash = kernel.computeSaveHash(msg.payload || {});
                self.postMessage({ id: msg.id, ok: true, result: hash });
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

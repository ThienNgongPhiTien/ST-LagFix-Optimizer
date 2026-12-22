// ST-LagFix v8.0.0 Sidecar (S1): Multi-world LRU Aho-Corasick + Memoized World Info Engine
import {
    isWasmCoreReady,
    wasmAcAddPattern,
    wasmAcBuild,
    wasmAcIsOwner,
    wasmAcReset,
    wasmAcScan,
} from './st-v12-wasm-bridge.js';

function _isAsciiWord(ch) {
    return (ch >= 48 && ch <= 57) || (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || ch === 95;
}

function _hashStr(h, s) {
    const len = s.length;
    for (let i = 0; i < len; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h | 0;
}

function _hashTextSampled(s) {
    const len = s.length;
    let h1 = (2166136261 ^ len) | 0;
    let h2 = Math.imul(3735928559 ^ len, 2654435761) | 0;
    const step = len > 4096 ? (len >>> 10) : 1;
    for (let i = 0; i < len; i += step) {
        const c = s.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 16777619);
        h2 = Math.imul(h2 ^ ((c << 3) ^ i), 2246822519);
    }
    if (step > 1) {
        const tailStart = Math.max(0, len - 256);
        for (let i = tailStart; i < len; i++) {
            const c = s.charCodeAt(i);
            h1 = Math.imul(h1 ^ c, 16777619);
            h2 = Math.imul(h2 ^ i, 3266489917);
        }
    }
    return `${len}:${h1 >>> 0}:${h2 >>> 0}`;
}

export class StV8AhoCorasick {
    constructor() {
        this.rootLut = new Int32Array(65536);
        this.firstChar = [-1];
        this.firstChild = [0];
        this.multiMap = [null];
        this.fail = [0];
        this.outPat = [-1];
        this.dictFail = [-1];
        this.patLens = [];
        this.subTargets = [];
        this.wordTargets = [];
        this._patMap = new Map();
        this._wasmPats = [];
        this.built = false;
    }

    get patternCount() {
        return this.patLens.length;
    }

    addPattern(pat, slotCode, isWholeWord) {
        this.built = false;
        this._wasmPats.push([pat, slotCode, isWholeWord ? 1 : 0]);
        let pid = this._patMap.get(pat);
        if (pid === undefined) {
            pid = this.patLens.length;
            this._patMap.set(pat, pid);
            this.patLens.push(pat.length);
            this.subTargets.push(null);
            this.wordTargets.push(null);
            let node = 0;
            for (let i = 0; i < pat.length; i++) {
                const ch = pat.charCodeAt(i);
                let next = 0;
                if (node === 0) {
                    next = this.rootLut[ch];
                    if (next === 0) {
                        next = this.firstChar.length;
                        this.firstChar.push(-1);
                        this.firstChild.push(0);
                        this.multiMap.push(null);
                        this.fail.push(0);
                        this.outPat.push(-1);
                        this.dictFail.push(-1);
                        this.rootLut[ch] = next;
                    }
                } else {
                    const fc = this.firstChar[node];
                    if (fc === -1) {
                        next = this.firstChar.length;
                        this.firstChar.push(-1);
                        this.firstChild.push(0);
                        this.multiMap.push(null);
                        this.fail.push(0);
                        this.outPat.push(-1);
                        this.dictFail.push(-1);
                        this.firstChar[node] = ch;
                        this.firstChild[node] = next;
                    } else if (fc === ch) {
                        next = this.firstChild[node];
                    } else if (fc >= 0) {
                        const m = new Map();
                        m.set(fc, this.firstChild[node]);
                        next = this.firstChar.length;
                        this.firstChar.push(-1);
                        this.firstChild.push(0);
                        this.multiMap.push(null);
                        this.fail.push(0);
                        this.outPat.push(-1);
                        this.dictFail.push(-1);
                        m.set(ch, next);
                        this.firstChar[node] = -2;
                        this.multiMap[node] = m;
                    } else {
                        const m = this.multiMap[node];
                        next = m.get(ch) || 0;
                        if (next === 0) {
                            next = this.firstChar.length;
                            this.firstChar.push(-1);
                            this.firstChild.push(0);
                            this.multiMap.push(null);
                            this.fail.push(0);
                            this.outPat.push(-1);
                            this.dictFail.push(-1);
                            m.set(ch, next);
                        }
                    }
                }
                node = next;
            }
            this.outPat[node] = pid;
        }
        if (isWholeWord) {
            if (!this.wordTargets[pid]) this.wordTargets[pid] = [];
            this.wordTargets[pid].push(slotCode);
        } else {
            if (!this.subTargets[pid]) this.subTargets[pid] = [];
            this.subTargets[pid].push(slotCode);
        }
    }

    build() {
        if (this.built) return;
        const nNodes = this.firstChar.length;
        const q = new Int32Array(nNodes);
        let head = 0;
        let tail = 0;
        const rl = this.rootLut;
        for (let c = 0; c < 65536; c++) {
            const child = rl[c];
            if (child !== 0) {
                this.fail[child] = 0;
                this.dictFail[child] = -1;
                q[tail++] = child;
            }
        }
        const fcArr = this.firstChar;
        const fnArr = this.firstChild;
        const mmArr = this.multiMap;
        const failArr = this.fail;
        const outArr = this.outPat;
        const dfArr = this.dictFail;
        const step = (state, ch) => {
            while (state !== 0) {
                const fc = fcArr[state];
                if (fc === ch) return fnArr[state];
                if (fc === -2) {
                    const nxt = mmArr[state].get(ch);
                    if (nxt !== undefined) return nxt;
                }
                state = failArr[state];
            }
            return rl[ch];
        };
        while (head < tail) {
            const u = q[head++];
            const fc = fcArr[u];
            if (fc >= 0) {
                const v = fnArr[u];
                const f = step(failArr[u], fc);
                failArr[v] = f;
                dfArr[v] = outArr[f] !== -1 ? f : dfArr[f];
                q[tail++] = v;
            } else if (fc === -2) {
                for (const [ch, v] of mmArr[u]) {
                    const f = step(failArr[u], ch);
                    failArr[v] = f;
                    dfArr[v] = outArr[f] !== -1 ? f : dfArr[f];
                    q[tail++] = v;
                }
            }
        }
        this._patMap.clear();
        this.built = true;
    }

    scan(text, priHit, secCount, priCount = null) {
        if (!this.built) this.build();
        const patCount = this.patLens.length;
        if (patCount === 0 || !text) return;
        const seen = new Uint8Array(patCount);
        const rl = this.rootLut;
        const fcArr = this.firstChar;
        const fnArr = this.firstChild;
        const mmArr = this.multiMap;
        const failArr = this.fail;
        const outArr = this.outPat;
        const dfArr = this.dictFail;
        const lenArr = this.patLens;
        const subArr = this.subTargets;
        const wordArr = this.wordTargets;
        const textLen = text.length;
        let state = 0;
        for (let i = 0; i < textLen; i++) {
            const ch = text.charCodeAt(i);
            if (state === 0) {
                state = rl[ch];
                if (state === 0) continue;
            } else {
                let s = state;
                let next = 0;
                while (s !== 0) {
                    const fc = fcArr[s];
                    if (fc === ch) { next = fnArr[s]; break; }
                    if (fc === -2) {
                        const hit = mmArr[s].get(ch);
                        if (hit !== undefined) { next = hit; break; }
                    }
                    s = failArr[s];
                }
                state = s === 0 ? rl[ch] : next;
                if (state === 0) continue;
            }
            for (let cur = outArr[state] !== -1 ? state : dfArr[state]; cur !== -1; cur = dfArr[cur]) {
                const pid = outArr[cur];
                let mask = seen[pid];
                if (mask === 3) continue;
                const sList = subArr[pid];
                if (sList && !(mask & 1)) {
                    mask |= 1;
                    for (let k = 0; k < sList.length; k++) {
                        const code = sList[k];
                        const eIdx = code >>> 2;
                        if (code & 1) secCount[eIdx]++;
                        else {
                            priHit[eIdx] = 1;
                            if (priCount && !(code & 2)) priCount[eIdx]++;
                        }
                    }
                }
                const wList = wordArr[pid];
                if (wList && !(mask & 2)) {
                    const end = i + 1;
                    const pos = end - lenArr[pid];
                    if ((pos === 0 || !_isAsciiWord(text.charCodeAt(pos - 1))) &&
                        (end === textLen || !_isAsciiWord(text.charCodeAt(end)))) {
                        mask |= 2;
                        for (let k = 0; k < wList.length; k++) {
                            const code = wList[k];
                            const eIdx = code >>> 2;
                            if (code & 1) secCount[eIdx]++;
                            else {
                                priHit[eIdx] = 1;
                                if (priCount && !(code & 2)) priCount[eIdx]++;
                            }
                        }
                    }
                }
                seen[pid] = mask;
            }
        }
    }
}

const INDEX_LRU_MAX = 8;
const SCAN_LRU_MAX = 64;
const indexLru = new Map();
const scanLru = new Map();
let nextIndexId = 1;
let activeWasmLowerId = -1;
let activeWasmExactId = -1;

function _ensureWasmWiSlot(slot, indexId, entryCount, acObj) {
    if (!isWasmCoreReady() || !acObj || acObj.patternCount === 0) return false;
    const isExact = slot === 1;
    const ownerTag = `wi:${indexId}`;
    if ((isExact ? activeWasmExactId : activeWasmLowerId) === indexId && wasmAcIsOwner(slot, ownerTag)) return true;
    const pats = acObj._wasmPats;
    if (!Array.isArray(pats) || pats.length === 0) return false;
    if (!wasmAcReset(slot, entryCount, ownerTag)) return false;
    for (let i = 0; i < pats.length; i++) {
        const p = pats[i];
        if (!wasmAcAddPattern(slot, p[0], p[1], p[2] !== 0)) {
            if (isExact) activeWasmExactId = -1;
            else activeWasmLowerId = -1;
            return false;
        }
    }
    if (!wasmAcBuild(slot)) {
        if (isExact) activeWasmExactId = -1;
        else activeWasmLowerId = -1;
        return false;
    }
    if (isExact) activeWasmExactId = indexId;
    else activeWasmLowerId = indexId;
    return true;
}

function _computeEntriesKeySig(sortedEntries, defCs, defWw) {
    const n = sortedEntries.length;
    let h1 = 2166136261 | 0;
    let h2 = 3735928559 | 0;
    h1 = (h1 ^ n ^ (defCs ? 0x101 : 0) ^ (defWw ? 0x202 : 0)) | 0;
    h2 = Math.imul(h2 ^ n, 2654435761) | 0;
    for (let i = 0; i < n; i++) {
        const e = sortedEntries[i];
        const cs = (e.caseSensitive ?? defCs) ? 1 : 0;
        const ww = (e.matchWholeWords ?? defWw) ? 2 : 0;
        h1 = Math.imul(h1 ^ (Number(e.uid) || i) ^ cs ^ ww, 16777619);
        if (e.world) {
            const w = String(e.world);
            h1 = _hashStr(h1, w);
            h2 ^= w.length;
        }
        if (Array.isArray(e.key)) {
            h2 = Math.imul(h2 ^ e.key.length, 2246822519);
            for (let j = 0; j < e.key.length; j++) {
                const k = e.key[j];
                if (typeof k === 'string') {
                    h1 = _hashStr(h1, k);
                    h2 = Math.imul(h2 ^ k.length, 3266489917);
                }
            }
        }
        if (Array.isArray(e.keysecondary)) {
            h2 = Math.imul(h2 ^ e.keysecondary.length, 3266489917);
            for (let j = 0; j < e.keysecondary.length; j++) {
                const k = e.keysecondary[j];
                if (typeof k === 'string') {
                    h1 = _hashStr(h1, k);
                    h2 = Math.imul(h2 ^ k.length, 2246822519);
                }
            }
        }
    }
    return `${n}:${defCs ? 1 : 0}:${defWw ? 1 : 0}:${h1 >>> 0}:${h2 >>> 0}`;
}

export function getOrBuildWiIndex(sortedEntries, defCs, defWw, parseRegexFn) {
    const n = sortedEntries.length;
    const sig = _computeEntriesKeySig(sortedEntries, !!defCs, !!defWw);
    const cached = indexLru.get(sig);
    if (cached && cached.n === n) {
        indexLru.delete(sig);
        indexLru.set(sig, cached);
        return cached;
    }

    const acLower = new StV8AhoCorasick();
    const acExact = new StV8AhoCorasick();
    const entryMeta = new Array(n);
    const entryIndexMap = new WeakMap();

    for (let i = 0; i < n; i++) {
        const e = sortedEntries[i];
        if (e && typeof e === 'object') entryIndexMap.set(e, i);
        const cs = e.caseSensitive ?? !!defCs;
        const ww = e.matchWholeWords ?? !!defWw;
        const ac = cs ? acExact : acLower;
        let dynPri = null;
        let scoreExtraPri = null;
        let firstAcPri = null;
        let acPriCount = 0;
        let acPriKeys = null;

        if (Array.isArray(e.key)) {
            const pSlotBase = i << 2;
            for (let j = 0; j < e.key.length; j++) {
                const rawK = e.key[j];
                if (typeof rawK !== 'string' || rawK.length === 0) {
                    if (typeof rawK === 'string') {
                        if (!scoreExtraPri) scoreExtraPri = [];
                        scoreExtraPri.push(rawK);
                    }
                    continue;
                }
                if (rawK.includes('{{')) {
                    if (!dynPri) dynPri = [];
                    dynPri.push(rawK);
                    if (!scoreExtraPri) scoreExtraPri = [];
                    scoreExtraPri.push(rawK);
                    continue;
                }
                const trimmed = rawK.trim();
                if (!trimmed) {
                    if (!dynPri) dynPri = [];
                    dynPri.push(rawK);
                    if (!scoreExtraPri) scoreExtraPri = [];
                    scoreExtraPri.push(rawK);
                    continue;
                }
                if (trimmed.length >= 2 && trimmed.charCodeAt(0) === 47 && parseRegexFn?.(trimmed)) {
                    if (!dynPri) dynPri = [];
                    dynPri.push(rawK);
                    if (!scoreExtraPri) scoreExtraPri = [];
                    scoreExtraPri.push(rawK);
                    continue;
                }
                if (trimmed !== rawK) {
                    if (!scoreExtraPri) scoreExtraPri = [];
                    scoreExtraPri.push(rawK);
                    const pat = cs ? trimmed : trimmed.toLowerCase();
                    const needWord = ww && !/\s/.test(pat);
                    ac.addPattern(pat, pSlotBase | 2, needWord);
                    if (!cs && !needWord) {
                        if (!acPriKeys) acPriKeys = [];
                        acPriKeys.push(pat);
                    }
                    if (firstAcPri === null) firstAcPri = trimmed;
                    continue;
                }
                const pat = cs ? trimmed : trimmed.toLowerCase();
                const needWord = ww && !/\s/.test(pat);
                ac.addPattern(pat, pSlotBase, needWord);
                if (!cs && !needWord) {
                    if (!acPriKeys) acPriKeys = [];
                    acPriKeys.push(pat);
                }
                acPriCount++;
                if (firstAcPri === null) firstAcPri = trimmed;
            }
        }

        let dynSec = null;
        let scoreExtraSec = null;
        let hasUntrimmedSec = false;
        let acSecCount = 0;
        let acSecScoreCount = 0;
        let acSecKeys = null;
        if (Array.isArray(e.keysecondary)) {
            const sSlotBase = (i << 2) | 1;
            for (let j = 0; j < e.keysecondary.length; j++) {
                const rawK = e.keysecondary[j];
                if (typeof rawK !== 'string' || rawK.length === 0) {
                    if (typeof rawK === 'string') {
                        if (!scoreExtraSec) scoreExtraSec = [];
                        scoreExtraSec.push(rawK);
                    }
                    continue;
                }
                if (rawK.includes('{{')) {
                    if (!dynSec) dynSec = [];
                    dynSec.push(rawK);
                    if (!scoreExtraSec) scoreExtraSec = [];
                    scoreExtraSec.push(rawK);
                    continue;
                }
                const trimmed = rawK.trim();
                if (!trimmed) {
                    if (!dynSec) dynSec = [];
                    dynSec.push(rawK);
                    if (!scoreExtraSec) scoreExtraSec = [];
                    scoreExtraSec.push(rawK);
                    continue;
                }
                if (trimmed.length >= 2 && trimmed.charCodeAt(0) === 47 && parseRegexFn?.(trimmed)) {
                    if (!dynSec) dynSec = [];
                    dynSec.push(rawK);
                    if (!scoreExtraSec) scoreExtraSec = [];
                    scoreExtraSec.push(rawK);
                    continue;
                }
                if (trimmed !== rawK) {
                    hasUntrimmedSec = true;
                    if (!scoreExtraSec) scoreExtraSec = [];
                    scoreExtraSec.push(rawK);
                    const pat = cs ? trimmed : trimmed.toLowerCase();
                    const needWord = ww && !/\s/.test(pat);
                    ac.addPattern(pat, sSlotBase, needWord);
                    if (!cs && !needWord) {
                        if (!acSecKeys) acSecKeys = [];
                        acSecKeys.push(pat);
                    }
                    acSecCount++;
                    continue;
                }
                const pat = cs ? trimmed : trimmed.toLowerCase();
                const needWord = ww && !/\s/.test(pat);
                ac.addPattern(pat, sSlotBase, needWord);
                if (!cs && !needWord) {
                    if (!acSecKeys) acSecKeys = [];
                    acSecKeys.push(pat);
                }
                acSecCount++;
                acSecScoreCount++;
            }
        }
        entryMeta[i] = { dynPri, dynSec, scoreExtraPri, scoreExtraSec, hasUntrimmedSec, firstAcPri, acPriCount, acSecCount, acSecScoreCount, acPriKeys, acSecKeys };
    }

    acLower.build();
    if (acExact.patternCount > 0) acExact.build();

    const idxId = nextIndexId++;
    const idxObj = {
        id: idxId,
        sig,
        n,
        acLower,
        acExact,
        entryMeta,
        entryIndexMap,
        scanBundle(bundle, passCache) {
            if (passCache) {
                const hit = passCache.get(bundle.key);
                if (hit) return hit;
            }
            const vec = scanTextWithCache(idxObj, bundle.text, bundle.lower, bundle.empty);
            if (passCache) passCache.set(bundle.key, vec);
            return vec;
        },
    };

    if (indexLru.size >= INDEX_LRU_MAX) {
        indexLru.delete(indexLru.keys().next().value);
    }
    indexLru.set(sig, idxObj);
    return idxObj;
}

export function scanTextWithCache(index, text, textLower = null, isEmpty = false) {
    const n = index.n;
    if (isEmpty || !text) {
        return { priHit: new Uint8Array(n), priCount: new Int32Array(n), secCount: new Int32Array(n) };
    }
    const cacheKey = `${index.id}:${_hashTextSampled(text)}`;
    const hit = scanLru.get(cacheKey);
    if (hit) {
        scanLru.delete(cacheKey);
        scanLru.set(cacheKey, hit);
        return hit;
    }

    const priHit = new Uint8Array(n);
    const priCount = new Int32Array(n);
    const secCount = new Int32Array(n);
    const allowWasm = isWasmCoreReady() && (n >= 32 || text.length >= 256);
    if (index.acLower.patternCount > 0) {
        const lower = textLower !== null ? textLower : text.toLowerCase();
        if (!allowWasm || !_ensureWasmWiSlot(0, index.id, n, index.acLower) || !wasmAcScan(0, lower, priHit, secCount, priCount)) {
            index.acLower.scan(lower, priHit, secCount, priCount);
        }
    }
    if (index.acExact.patternCount > 0) {
        if (!allowWasm || !_ensureWasmWiSlot(1, index.id, n, index.acExact) || !wasmAcScan(1, text, priHit, secCount, priCount)) {
            index.acExact.scan(text, priHit, secCount, priCount);
        }
    }
    const vec = { priHit, priCount, secCount };
    if (scanLru.size >= SCAN_LRU_MAX) {
        scanLru.delete(scanLru.keys().next().value);
    }
    scanLru.set(cacheKey, vec);
    return vec;
}

export function computeEntryScoreFast(index, entry, scanVec, bufferStateText, matchFallbackFn, logicConstants) {
    if (!index || !entry || !scanVec) return null;
    const eIdx = index.entryIndexMap.get(entry);
    if (eIdx === undefined) return null;
    const meta = index.entryMeta[eIdx];
    if (!meta) return null;

    const numberOfPrimaryKeys = Array.isArray(entry.key) ? entry.key.length : 0;
    if (!numberOfPrimaryKeys) return 0;

    let primaryScore = scanVec.priCount[eIdx];
    if (meta.scoreExtraPri) {
        for (let i = 0; i < meta.scoreExtraPri.length; i++) {
            if (matchFallbackFn(bufferStateText, meta.scoreExtraPri[i], entry)) {
                primaryScore++;
            }
        }
    }

    const numberOfSecondaryKeys = Array.isArray(entry.keysecondary) ? entry.keysecondary.length : 0;
    if (numberOfSecondaryKeys > 0) {
        const logic = entry.selectiveLogic;
        if (logic === logicConstants.AND_ANY || logic === logicConstants.AND_ALL) {
            let secondaryScore = 0;
            if (meta.hasUntrimmedSec) {
                for (let i = 0; i < entry.keysecondary.length; i++) {
                    if (matchFallbackFn(bufferStateText, entry.keysecondary[i], entry)) {
                        secondaryScore++;
                    }
                }
            } else {
                secondaryScore = scanVec.secCount[eIdx];
                if (meta.scoreExtraSec) {
                    for (let i = 0; i < meta.scoreExtraSec.length; i++) {
                        if (matchFallbackFn(bufferStateText, meta.scoreExtraSec[i], entry)) {
                            secondaryScore++;
                        }
                    }
                }
            }
            if (logic === logicConstants.AND_ANY) {
                return primaryScore + secondaryScore;
            }
            return secondaryScore === numberOfSecondaryKeys ? primaryScore + secondaryScore : primaryScore;
        }
    }

    return primaryScore;
}

export async function prewarmBundlesInWorker(index, bundles, workerClient) {
    if (!index || !Array.isArray(bundles) || !bundles.length || typeof workerClient?.prewarmWorldInfoBundles !== 'function') {
        return null;
    }
    if (globalThis.__ST_V12_DISABLE_COMPUTE_WORKER__ === true) return null;
    const keywords = [];
    if (Array.isArray(index.entryMeta)) {
        for (let i = 0; i < index.entryMeta.length; i++) {
            const em = index.entryMeta[i];
            if (!em) continue;
            for (const kw of em.acPriKeys || []) keywords.push({ key: kw, eIdx: i, isSec: false });
            for (const kw of em.acSecKeys || []) keywords.push({ key: kw, eIdx: i, isSec: true });
        }
    }
    return await workerClient.prewarmWorldInfoBundles(index.sig || index.id || 'default', index.n || 0, keywords, bundles);
}

export function clearWiV8Caches() {
    indexLru.clear();
    scanLru.clear();
    activeWasmLowerId = -1;
    activeWasmExactId = -1;
}

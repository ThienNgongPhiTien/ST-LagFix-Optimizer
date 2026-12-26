// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// ST-LagFix v8.0.0 Sidecar (S1): Multi-world LRU Aho-Corasick + Memoized World Info Engine
import {
    hashStrPair,
    isWasmCoreReady,
    wasmAcAddPattern,
    wasmAcBuild,
    wasmAcIsOwner,
    wasmAcReset,
    wasmAcScan,
} from './st-v12-wasm-bridge.js';

/**
 * @param {number} ch
 * @returns {boolean}
 */
function _isAsciiWord(ch) {
    return (ch >= 48 && ch <= 57) || (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || ch === 95;
}

/**
 * @param {number} h
 * @param {string} s
 * @returns {number}
 */
function _hashStr(h, s) {
    const len = s.length;
    for (let i = 0; i < len; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h | 0;
}

export class StV8AhoCorasick {
    constructor() {
        /** @type {Int32Array | null} */
        this.rootLut = null;
        /** @type {number[] | null} */
        this.firstChar = null;
        /** @type {number[] | null} */
        this.firstChild = null;
        /** @type {Array<Map<number, number> | null> | null} */
        this.multiMap = null;
        /** @type {number[] | null} */
        this.fail = null;
        /** @type {number[] | null} */
        this.outPat = null;
        /** @type {number[] | null} */
        this.dictFail = null;
        /** @type {number[] | null} */
        this.patLens = null;
        /** @type {Array<number[] | null> | null} */
        this.subTargets = null;
        /** @type {Array<number[] | null> | null} */
        this.wordTargets = null;
        /** @type {Array<[string, number, 0 | 1]>} */
        this._wasmPats = [];
        this._jsBuilt = false;
        this.built = false;
    }

    get patternCount() {
        return this._wasmPats.length;
    }

    /**
     * @param {string} pat
     * @param {number} slotCode
     * @param {boolean} isWholeWord
     * @returns {void}
     */
    addPattern(pat, slotCode, isWholeWord) {
        this.built = false;
        this._jsBuilt = false;
        this._wasmPats.push([pat, slotCode, isWholeWord ? 1 : 0]);
    }

    _buildJsTrie() {
        const rootLut = new Int32Array(65536);
        const firstChar = [-1];
        const firstChild = [0];
        /** @type {Array<Map<number, number> | null>} */
        const multiMap = [null];
        const fail = [0];
        const outPat = [-1];
        const dictFail = [-1];
        /** @type {number[]} */
        const patLens = [];
        /** @type {Array<number[] | null>} */
        const subTargets = [];
        /** @type {Array<number[] | null>} */
        const wordTargets = [];
        /** @type {Map<string, number>} */
        const patMap = new Map();

        for (let idx = 0; idx < this._wasmPats.length; idx++) {
            const [pat, slotCode, isWholeFlag] = this._wasmPats[idx];
            let pid = patMap.get(pat);
            if (pid === undefined) {
                pid = patLens.length;
                patMap.set(pat, pid);
                patLens.push(pat.length);
                subTargets.push(null);
                wordTargets.push(null);
                let node = 0;
                for (let i = 0; i < pat.length; i++) {
                    const ch = pat.charCodeAt(i);
                    let next = 0;
                    if (node === 0) {
                        next = rootLut[ch];
                        if (next === 0) {
                            next = firstChar.length;
                            firstChar.push(-1);
                            firstChild.push(0);
                            multiMap.push(null);
                            fail.push(0);
                            outPat.push(-1);
                            dictFail.push(-1);
                            rootLut[ch] = next;
                        }
                    } else {
                        const fc = firstChar[node];
                        if (fc === -1) {
                            next = firstChar.length;
                            firstChar.push(-1);
                            firstChild.push(0);
                            multiMap.push(null);
                            fail.push(0);
                            outPat.push(-1);
                            dictFail.push(-1);
                            firstChar[node] = ch;
                            firstChild[node] = next;
                        } else if (fc === ch) {
                            next = firstChild[node];
                        } else if (fc >= 0) {
                            const m = new Map();
                            m.set(fc, firstChild[node]);
                            next = firstChar.length;
                            firstChar.push(-1);
                            firstChild.push(0);
                            multiMap.push(null);
                            fail.push(0);
                            outPat.push(-1);
                            dictFail.push(-1);
                            m.set(ch, next);
                            firstChar[node] = -2;
                            multiMap[node] = m;
                        } else {
                            const m = /** @type {Map<number, number>} */ (multiMap[node]);
                            next = m.get(ch) || 0;
                            if (next === 0) {
                                next = firstChar.length;
                                firstChar.push(-1);
                                firstChild.push(0);
                                multiMap.push(null);
                                fail.push(0);
                                outPat.push(-1);
                                dictFail.push(-1);
                                m.set(ch, next);
                            }
                        }
                    }
                    node = next;
                }
                outPat[node] = pid;
            }
            if (isWholeFlag) {
                let wt = wordTargets[pid];
                if (!wt) {
                    wt = [];
                    wordTargets[pid] = wt;
                }
                wt.push(slotCode);
            } else {
                let st = subTargets[pid];
                if (!st) {
                    st = [];
                    subTargets[pid] = st;
                }
                st.push(slotCode);
            }
        }

        const nNodes = firstChar.length;
        const q = new Int32Array(nNodes);
        let head = 0;
        let tail = 0;
        for (let c = 0; c < 65536; c++) {
            const child = rootLut[c];
            if (child !== 0) {
                fail[child] = 0;
                dictFail[child] = -1;
                q[tail++] = child;
            }
        }
        /**
         * @param {number} state
         * @param {number} ch
         * @returns {number}
         */
        const step = (state, ch) => {
            while (state !== 0) {
                const fc = firstChar[state];
                if (fc === ch) return firstChild[state];
                if (fc === -2) {
                    const nxt = /** @type {Map<number, number>} */ (multiMap[state]).get(ch);
                    if (nxt !== undefined) return nxt;
                }
                state = fail[state];
            }
            return rootLut[ch];
        };
        while (head < tail) {
            const u = q[head++];
            const fc = firstChar[u];
            if (fc >= 0) {
                const v = firstChild[u];
                const f = step(fail[u], fc);
                fail[v] = f;
                dictFail[v] = outPat[f] !== -1 ? f : dictFail[f];
                q[tail++] = v;
            } else if (fc === -2) {
                for (const [ch, v] of /** @type {Map<number, number>} */ (multiMap[u])) {
                    const f = step(fail[u], ch);
                    fail[v] = f;
                    dictFail[v] = outPat[f] !== -1 ? f : dictFail[f];
                    q[tail++] = v;
                }
            }
        }

        this.rootLut = rootLut;
        this.firstChar = firstChar;
        this.firstChild = firstChild;
        this.multiMap = multiMap;
        this.fail = fail;
        this.outPat = outPat;
        this.dictFail = dictFail;
        this.patLens = patLens;
        this.subTargets = subTargets;
        this.wordTargets = wordTargets;
        this._jsBuilt = true;
    }

    build() {
        this.built = true;
    }

    /**
     * @param {string} text
     * @param {Uint8Array | Uint32Array} priHit
     * @param {Int32Array | Uint32Array} secCount
     * @param {Int32Array | Uint32Array | null} [priCount]
     * @returns {void}
     */
    scan(text, priHit, secCount, priCount = null) {
        if (this._wasmPats.length === 0 || !text) return;
        if (!this._jsBuilt) this._buildJsTrie();
        if (
            !this.patLens || !this.rootLut || !this.firstChar || !this.firstChild ||
            !this.multiMap || !this.fail || !this.outPat || !this.dictFail ||
            !this.subTargets || !this.wordTargets
        ) return;
        const patCount = this.patLens.length;
        if (patCount === 0) return;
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
                        const hit = /** @type {Map<number, number>} */ (mmArr[s]).get(ch);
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

/**
 * @param {any[]} sortedEntries
 * @param {boolean} defCs
 * @param {boolean} defWw
 * @param {((raw: string) => RegExp | null) | null | undefined} parseRegexFn
 */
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
        const oldestKey = indexLru.keys().next().value;
        if (oldestKey !== undefined) indexLru.delete(oldestKey);
    }
    indexLru.set(sig, idxObj);
    return idxObj;
}

/**
 * @param {ReturnType<typeof getOrBuildWiIndex>} index
 * @param {string} text
 * @param {string | null} [textLower]
 * @param {boolean} [isEmpty]
 * @returns {{ priHit: Uint8Array, priCount: Int32Array, secCount: Int32Array }}
 */
export function scanTextWithCache(index, text, textLower = null, isEmpty = false) {
    const n = index.n;
    if (isEmpty || !text) {
        return { priHit: new Uint8Array(n), priCount: new Int32Array(n), secCount: new Int32Array(n) };
    }
    const cacheKey = `${index.id}:${hashStrPair(text)}`;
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
        const oldestKey = scanLru.keys().next().value;
        if (oldestKey !== undefined) scanLru.delete(oldestKey);
    }
    scanLru.set(cacheKey, vec);
    return vec;
}

/**
 * @param {ReturnType<typeof getOrBuildWiIndex> | null | undefined} index
 * @param {Record<string, any> | null | undefined} entry
 * @param {{ priHit: Uint8Array, priCount: Int32Array, secCount: Int32Array } | null | undefined} scanVec
 * @param {string} bufferStateText
 * @param {(text: string, needle: string, entry: any) => boolean} matchFallbackFn
 * @param {{ AND_ANY: any, AND_ALL: any }} logicConstants
 * @returns {number | null}
 */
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

/**
 * @param {ReturnType<typeof getOrBuildWiIndex> | null | undefined} index
 * @param {Array<Record<string, any>>} bundles
 * @param {any} [workerClient]
 * @returns {Promise<any>}
 */
export async function prewarmBundlesInWorker(index, bundles, workerClient = null) {
    const client = workerClient || (typeof globalThis !== 'undefined' ? globalThis.__ST_V12_COMPUTE_WORKER__ : null);
    if (!index || !Array.isArray(bundles) || !bundles.length || typeof client?.prewarmWorldInfoBundles !== 'function') {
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
    return await client.prewarmWorldInfoBundles(index.sig || index.id || 'default', index.n || 0, keywords, bundles);
}

/**
 * @returns {void}
 */
export function clearWiV8Caches() {
    indexLru.clear();
    scanLru.clear();
    activeWasmLowerId = -1;
    activeWasmExactId = -1;
}

/**
 * @param {string} haystack
 * @param {string} needle
 * @returns {boolean}
 */
export function hasWholeWordAscii(haystack, needle) {
    const nLen = needle.length;
    if (nLen === 0) return true;
    const hLen = haystack.length;
    let pos = haystack.indexOf(needle, 0);
    while (pos !== -1) {
        const end = pos + nLen;
        if ((pos === 0 || !_isAsciiWord(haystack.charCodeAt(pos - 1))) &&
            (end === hLen || !_isAsciiWord(haystack.charCodeAt(end)))) {
            return true;
        }
        pos = haystack.indexOf(needle, pos + 1);
    }
    return false;
}

const IOS_THIN_REGEX_CACHE_MAX = 1500;
const ULTRA_THIN_REGEX_CACHE_MAX = 800;

/**
 * @returns {number | null}
 */
function getIosThinRegexCacheCap() {
    if (typeof globalThis === 'undefined') return null;
    if (globalThis.__ST_IOS_THIN_TIER__ === 'ultra') return ULTRA_THIN_REGEX_CACHE_MAX;
    if (globalThis.__ST_IOS_THIN_CLIENT__ === true || globalThis.__ST_IOS_THIN_TIER__ === 'standard') {
        return IOS_THIN_REGEX_CACHE_MAX;
    }
    return null;
}

/**
 * @param {number | null} [hostRamGB]
 */
function computeRegexCacheHardware(hostRamGB = null) {
    const hasNav = typeof navigator !== 'undefined';
    const isIpadOs = hasNav && navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints) > 1;
    const isMob = hasNav && (/Android|webOS|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '') || isIpadOs);
    const devMemGB = (hasNav && Number(navigator.deviceMemory)) || (isMob ? 4 : 8);
    const cpuCores = (hasNav && Number(navigator.hardwareConcurrency)) || 4;
    const heapLimitMB = (typeof performance !== 'undefined' && performance.memory?.jsHeapSizeLimit)
        ? Math.round(performance.memory.jsHeapSizeLimit / 1048576)
        : (isMob ? 1024 : 4096);
    const effRamGB = (typeof hostRamGB === 'number' && Number.isFinite(hostRamGB) && hostRamGB > 0) ? Math.round(hostRamGB) : null;
    if (isMob && ((effRamGB ? effRamGB <= 4 : devMemGB <= 4) || heapLimitMB <= 1200)) {
        return { tier: effRamGB ? `Điện thoại ${effRamGB} GB RAM` : 'Điện thoại / RAM thấp (≤4 GB)', recommended: 2500, maxSafe: 6000, hostRamGB: effRamGB, devMemGB, heapLimitMB, isMob: true };
    }
    if (isMob || (effRamGB ? effRamGB <= 6 : devMemGB <= 6) || heapLimitMB <= 2200) {
        return { tier: isMob ? (effRamGB ? `Điện thoại ${effRamGB} GB RAM` : 'Điện thoại tầm trung (6–8 GB)') : (effRamGB ? `Laptop / PC ${effRamGB} GB RAM` : 'Laptop / PC RAM vừa (≤6 GB)'), recommended: 4000, maxSafe: 12000, hostRamGB: effRamGB, devMemGB, heapLimitMB, isMob };
    }
    if (effRamGB && effRamGB >= 24) {
        return { tier: `PC ${effRamGB} GB RAM (64-bit)`, recommended: 10000, maxSafe: 80000, hostRamGB: effRamGB, devMemGB, heapLimitMB, isMob: false };
    }
    if ((effRamGB && effRamGB >= 12) || (!effRamGB && cpuCores >= 12 && heapLimitMB >= 3500)) {
        return { tier: effRamGB ? `PC ${effRamGB} GB RAM (64-bit)` : 'PC 64-bit (Đa nhân • trình duyệt ẩn RAM >8 GB)', recommended: 5000, maxSafe: 50000, hostRamGB: effRamGB, devMemGB, heapLimitMB, isMob: false };
    }
    return { tier: effRamGB ? `PC / Laptop ${effRamGB} GB RAM (64-bit)` : 'PC / Laptop (≥8 GB RAM, 64-bit)', recommended: 5000, maxSafe: 25000, hostRamGB: effRamGB, devMemGB, heapLimitMB, isMob: false };
}

function readSavedHostRamGB() {
    try {
        const v = Number(sessionStorage.getItem('st_speedboost_host_ram_gb'));
        return Number.isFinite(v) && v > 0 ? v : null;
    } catch {
        return null;
    }
}

function readSavedRegexCacheMax(maxSafe, fallback) {
    try {
        const saved = JSON.parse(localStorage.getItem('st_speedboost_prefs_v2') || '{}');
        if (typeof saved.wiRegexCacheMax === 'number' && Number.isFinite(saved.wiRegexCacheMax)) {
            return Math.max(0, Math.min(maxSafe, Math.round(saved.wiRegexCacheMax)));
        }
    } catch {}
    return fallback;
}

/**
 * @param {{
 *   parseRegexFromString: (raw: string) => RegExp | null,
 *   escapeRegex: (s: string) => string,
 *   loadWorldInfo: (name: string) => Promise<any>,
 *   getContext?: () => Record<string, any>,
 * }} options
 */
export function createWiRegexCacheController({ parseRegexFromString, escapeRegex, loadWorldInfo, getContext }) {
    /** @type {Map<string, RegExp | null>} */
    const cache = new Map();
    let hw = computeRegexCacheHardware(readSavedHostRamGB());
    const getEffectiveHw = () => {
        const cap = getIosThinRegexCacheCap();
        return cap !== null
            ? {
                ...hw,
                recommended: Math.min(hw.recommended, cap),
                maxSafe: Math.min(hw.maxSafe, cap),
            }
            : { ...hw };
    };
    const initHw = getEffectiveHw();
    let limit = readSavedRegexCacheMax(initHw.maxSafe, initHw.recommended);
    const getEffectiveLimit = () => Math.min(limit, getEffectiveHw().maxSafe);
    let hits = 0;
    let misses = 0;

    const trim = () => {
        const effLimit = getEffectiveLimit();
        if (effLimit <= 0) {
            cache.clear();
            return;
        }
        while (cache.size > effLimit) {
            const oldestKey = cache.keys().next().value;
            if (oldestKey === undefined) break;
            cache.delete(oldestKey);
        }
    };

    const getCachedParsedRegex = (needle) => {
        if (typeof needle !== 'string' || needle.length < 2 || needle.charCodeAt(0) !== 47) return null;
        const effLimit = getEffectiveLimit();
        if (effLimit <= 0) return parseRegexFromString(needle);
        const k = 'r:' + needle;
        if (cache.has(k)) {
            const re = cache.get(k) ?? null;
            if (cache.size >= effLimit * 0.9) {
                cache.delete(k);
                cache.set(k, re);
            }
            hits++;
            if (re) re.lastIndex = 0;
            return re;
        }
        misses++;
        const re = parseRegexFromString(needle);
        cache.set(k, re);
        trim();
        return re;
    };

    const getCachedWholeWordRegex = (transformed) => {
        const effLimit = getEffectiveLimit();
        if (effLimit <= 0) {
            return new RegExp(`(?:^|\\W)(${escapeRegex(transformed)})(?:$|\\W)`);
        }
        const k = 'w:' + transformed;
        const cachedRe = cache.get(k);
        if (cachedRe) {
            if (cache.size >= effLimit * 0.9) {
                cache.delete(k);
                cache.set(k, cachedRe);
            }
            hits++;
            cachedRe.lastIndex = 0;
            return cachedRe;
        }
        misses++;
        const re = new RegExp(`(?:^|\\W)(${escapeRegex(transformed)})(?:$|\\W)`);
        cache.set(k, re);
        trim();
        return re;
    };

    const countKeysInList = (entries, isEmbedded) => {
        let enabledEntries = 0;
        let keys = 0;
        let regexKeys = 0;
        const uniqueSet = new Set();
        for (const e of entries) {
            if (!e) continue;
            if (isEmbedded ? (e.enabled === false || e.disable === true) : e.disable) continue;
            enabledEntries++;
            const allKeys = isEmbedded
                ? [
                    ...(Array.isArray(e.keys) ? e.keys : (Array.isArray(e.key) ? e.key : [])),
                    ...(Array.isArray(e.secondary_keys) ? e.secondary_keys : (Array.isArray(e.keysecondary) ? e.keysecondary : [])),
                ]
                : [
                    ...(Array.isArray(e.key) ? e.key : []),
                    ...(Array.isArray(e.keysecondary) ? e.keysecondary : []),
                ];
            for (const rawK of allKeys) {
                if (typeof rawK !== 'string') continue;
                const k = rawK.trim();
                if (!k) continue;
                keys++;
                const isRegex = k.length >= 2 && k.charCodeAt(0) === 47 && parseRegexFromString(k) !== null;
                if (isRegex) regexKeys++;
                uniqueSet.add(isRegex ? ('r:' + k) : ('w:' + k.toLowerCase()));
            }
        }
        return { enabledEntries, keys, regexKeys, uniqueSet };
    };

    const api = {
        getHardwareProfile: () => getEffectiveHw(),
        setHostRamGB(gb) {
            const n = Number(gb);
            if (!Number.isFinite(n) || n <= 0) return getEffectiveHw();
            hw = computeRegexCacheHardware(n);
            const eff = getEffectiveHw();
            limit = readSavedRegexCacheMax(eff.maxSafe, Math.max(0, Math.min(eff.maxSafe, limit)));
            trim();
            return eff;
        },
        getLimit: () => getEffectiveLimit(),
        setLimit(val) {
            const eff = getEffectiveHw();
            const num = Number(val);
            const raw = Number.isFinite(num) ? Math.round(num) : eff.recommended;
            const clamped = raw > eff.maxSafe;
            limit = Math.max(0, Math.min(eff.maxSafe, raw));
            trim();
            return { applied: limit, clamped, maxSafe: eff.maxSafe };
        },
        getStats() {
            const eff = getEffectiveHw();
            const effLimit = Math.min(limit, eff.maxSafe);
            return {
                size: cache.size,
                limit: effLimit,
                hits,
                misses,
                maxSafe: eff.maxSafe,
                recommended: eff.recommended,
                tier: eff.tier,
                hostRamGB: eff.hostRamGB,
                heapLimitMB: eff.heapLimitMB,
                estCurrentMB: +((cache.size * 0.9) / 1024).toFixed(2),
                estLimitMB: +((effLimit * 0.9) / 1024).toFixed(2),
            };
        },
        clear() {
            cache.clear();
            hits = 0;
            misses = 0;
        },
        async scanActiveKeywords() {
            const ctx = typeof getContext === 'function' ? getContext() : {};
            const countBook = async (worldName) => {
                const wi = await loadWorldInfo(worldName).catch(() => null);
                if (!wi || !wi.entries) {
                    return { name: worldName, enabledEntries: 0, keys: 0, regexKeys: 0, uniqueSet: new Set() };
                }
                return { name: worldName, ...countKeysInList(Object.values(wi.entries), false) };
            };
            const globalNames = Array.isArray(ctx.selectedWorldInfo) ? [...new Set(ctx.selectedWorldInfo.filter(Boolean))] : [];
            const globalSeen = new Set(globalNames);
            const character = (typeof ctx.thisChid !== 'undefined' && ctx.characters?.[ctx.thisChid]) ? ctx.characters[ctx.thisChid] : null;
            const cardName = character?.name || '';
            const cardWorldSet = new Set();
            const baseWorld = character?.data?.extensions?.world;
            if (baseWorld) cardWorldSet.add(baseWorld);
            try {
                if (character && typeof ctx.getCharaFilename === 'function') {
                    const fileName = ctx.getCharaFilename(ctx.thisChid);
                    const extraCharLore = ctx.worldInfo?.charLore?.find((e) => e.name === fileName);
                    if (extraCharLore && Array.isArray(extraCharLore.extraBooks)) {
                        for (const b of extraCharLore.extraBooks) if (b) cardWorldSet.add(b);
                    }
                }
            } catch {}
            const cardNames = [...cardWorldSet];
            const extraNames = [];
            const chatWorld = ctx.chatMetadata?.[ctx.metadataKey];
            if (chatWorld && !globalSeen.has(chatWorld) && !cardWorldSet.has(chatWorld)) extraNames.push(chatWorld);
            const personaWorld = ctx.powerUser?.persona_description_lorebook;
            if (personaWorld && !globalSeen.has(personaWorld) && !cardWorldSet.has(personaWorld) && personaWorld !== chatWorld) extraNames.push(personaWorld);
            const [globalRes, cardRes, extraRes] = await Promise.all([
                Promise.all(globalNames.map(countBook)),
                Promise.all(cardNames.map(countBook)),
                Promise.all(extraNames.map(countBook)),
            ]);
            let emb = { enabledEntries: 0, keys: 0, regexKeys: 0, uniqueSet: new Set() };
            if (cardNames.length === 0 && character?.data?.character_book?.entries) {
                const embList = Array.isArray(character.data.character_book.entries)
                    ? character.data.character_book.entries
                    : Object.values(character.data.character_book.entries);
                emb = countKeysInList(embList, true);
            }
            const summarize = (arr) => {
                const u = new Set();
                let enabledEntries = 0;
                let keys = 0;
                let regexKeys = 0;
                const books = [];
                for (const r of arr) {
                    enabledEntries += r.enabledEntries;
                    keys += r.keys;
                    regexKeys += r.regexKeys;
                    for (const x of r.uniqueSet) u.add(x);
                    books.push({ name: r.name, enabledEntries: r.enabledEntries, keys: r.keys, uniqueKeys: r.uniqueSet.size, regexKeys: r.regexKeys });
                }
                return { books, enabledEntries, keys, uniqueKeys: u.size, regexKeys, uniqueSet: u };
            };
            const gSum = summarize(globalRes);
            const cSum = summarize(cardRes);
            const eSum = summarize(extraRes);
            const allUnique = new Set([...gSum.uniqueSet, ...cSum.uniqueSet, ...eSum.uniqueSet, ...emb.uniqueSet]);
            const cardOnlyBooks = cardRes.filter((r) => !globalSeen.has(r.name));
            const totalEntries = gSum.enabledEntries + cardOnlyBooks.reduce((a, r) => a + r.enabledEntries, 0) + eSum.enabledEntries + emb.enabledEntries;
            const totalKeys = gSum.keys + cardOnlyBooks.reduce((a, r) => a + r.keys, 0) + eSum.keys + emb.keys;
            const totalRegexKeys = gSum.regexKeys + cardOnlyBooks.reduce((a, r) => a + r.regexKeys, 0) + eSum.regexKeys + emb.regexKeys;
            const uniqueKeys = allUnique.size;
            const estMB = +((uniqueKeys * 0.9) / 1024).toFixed(2);
            const eff = getEffectiveHw();
            const suggestedLimit = Math.min(eff.maxSafe, Math.max(500, Math.ceil((uniqueKeys * 1.25) / 500) * 500));
            return {
                cardName,
                global: { books: gSum.books, enabledEntries: gSum.enabledEntries, keys: gSum.keys, uniqueKeys: gSum.uniqueKeys, regexKeys: gSum.regexKeys },
                card: { books: cSum.books, enabledEntries: cSum.enabledEntries + emb.enabledEntries, keys: cSum.keys + emb.keys, uniqueKeys: new Set([...cSum.uniqueSet, ...emb.uniqueSet]).size, regexKeys: cSum.regexKeys + emb.regexKeys, embeddedOnly: emb.enabledEntries > 0 },
                extra: { books: eSum.books, enabledEntries: eSum.enabledEntries, keys: eSum.keys, uniqueKeys: eSum.uniqueKeys },
                total: { enabledEntries: totalEntries, keys: totalKeys, uniqueKeys, regexKeys: totalRegexKeys, estMB, suggestedLimit },
            };
        },
    };

    return { getCachedParsedRegex, getCachedWholeWordRegex, api };
}

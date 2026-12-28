// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import {
    awaitWasmReady,
    getHashBackend,
    hashStr128 as wasmHashStr128,
    hashStr128Async as wasmHashStr128Async,
    hashStrPair as wasmHashStrPair,
} from './st-v12-wasm-bridge.js';

const DEFAULT_EXACT_THRESHOLD = 1024;
const DEFAULT_BUDGET_MS = 4;
const DEFAULT_MAX_PATCH_BYTES = 8 * 1024 * 1024;
const MAX_STRING_REFS = 4096;
const MAX_EXT_PATH_DEPTH = 3;

export function getDefaultExactMaxTotalChars() {
    if (typeof globalThis !== 'undefined' && globalThis.__ST_IOS_THIN_CLIENT__ === true) return 0;
    const rawMem = typeof navigator !== 'undefined' ? navigator.deviceMemory : undefined;
    const mem = (rawMem === undefined || rawMem === null) ? NaN : Number(rawMem);
    const ua = typeof navigator !== 'undefined' ? String(navigator.userAgent || '') : '';
    const platform = typeof navigator !== 'undefined' ? String(navigator.platform || '') : '';
    const maxTouch = typeof navigator !== 'undefined' ? (Number(navigator.maxTouchPoints) || 0) : 0;
    const isIPadOs = platform === 'MacIntel' && maxTouch > 1;
    const isLowRam = (Number.isFinite(mem) && mem > 0 && mem <= 6) || /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || isIPadOs;
    return isLowRam ? 0 : 4 * 1024 * 1024;
}

function defaultClientStats() {
    if (typeof globalThis !== 'undefined') {
        return (globalThis.__ST_V9_SETTINGS_CLIENT_STATS__ ||= {
            exactHits: 0,
            exactMisses: 0,
            hashCalls: 0,
            patchCalls: 0,
            noopCalls: 0,
        });
    }
    return { exactHits: 0, exactMisses: 0, hashCalls: 0, patchCalls: 0, noopCalls: 0 };
}

/**
 * @returns {Promise<void>}
 */
function yieldFallback() {
    if (typeof MessageChannel === 'function') {
        try {
            const ch = new MessageChannel();
            return new Promise((resolve) => {
                ch.port1.onmessage = () => {
                    ch.port1.onmessage = null;
                    try { ch.port1.close(); } catch {}
                    try { ch.port2.close(); } catch {}
                    resolve(undefined);
                };
                try {
                    ch.port2.postMessage(null);
                } catch {
                    ch.port1.onmessage = null;
                    try { ch.port1.close(); } catch {}
                    try { ch.port2.close(); } catch {}
                    setTimeout(resolve, 0);
                }
            });
        } catch {}
    }
    return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * @returns {Promise<void>}
 */
export function yieldToMain() {
    const sch = /** @type {any} */ (globalThis).scheduler;
    if (sch && typeof sch.yield === 'function') {
        try {
            return Promise.resolve(sch.yield()).catch(() => yieldFallback());
        } catch {}
    }
    return yieldFallback();
}

async function yieldSlice(isScrollingFn, waitScrollIdleFn) {
    if (typeof isScrollingFn === 'function' && isScrollingFn() && typeof waitScrollIdleFn === 'function') {
        let waited = 0;
        while (isScrollingFn() && waited < 2700) {
            const t0 = Date.now();
            await waitScrollIdleFn(900);
            waited += Math.max(50, Date.now() - t0);
        }
    } else if (typeof globalThis !== 'undefined' && globalThis.__ST_STREAM_ACTIVE__ === true) {
        await new Promise((r) => setTimeout(r, 16));
    } else {
        await yieldToMain();
    }
}

function isPlainObjectNoToJson(val) {
    return Boolean(
        val
        && typeof val === 'object'
        && !Array.isArray(val)
        && Object.getPrototypeOf(val) === Object.prototype
        && typeof val.toJSON !== 'function',
    );
}

/**
 * @param {any} val
 * @param {number} depth
 * @returns {boolean}
 */
function isSliceableArray(val, depth) {
    if (depth >= 7 || !Array.isArray(val) || typeof (/** @type {any} */ (val)).toJSON === 'function') return false;
    if (val.length > 8) return true;
    if (depth < 6 && val.length > 0) {
        for (let i = 0; i < val.length; i++) {
            if (val[i] && typeof val[i] === 'object') return true;
        }
    }
    return false;
}

function isSliceableObject(val, depth) {
    if (depth >= 7 || !isPlainObjectNoToJson(val)) return false;
    const keys = Object.keys(val);
    if (keys.length > 4) return true;
    if (depth < 6 && keys.length > 0) {
        for (let i = 0; i < keys.length; i++) {
            const child = val[keys[i]];
            if (child && typeof child === 'object') return true;
        }
    }
    return false;
}

function readByPath(rootObj, segs) {
    let cur = rootObj;
    for (let i = 0; i < segs.length; i++) {
        if (!cur || typeof cur !== 'object') return undefined;
        cur = cur[segs[i]];
    }
    return cur;
}

export class SettingsSaveCoordinator {
    /**
     * @param {{
     *   stats?: { exactHits: number, exactMisses: number, hashCalls: number, patchCalls: number, noopCalls: number } | null,
     *   exactMaxTotalChars?: number,
     *   exactThreshold?: number,
     *   budgetMs?: number,
     *   maxPatchBytes?: number,
     *   fetchFn?: typeof fetch | null,
     * }} [options]
     */
    constructor({
        stats = null,
        exactMaxTotalChars = getDefaultExactMaxTotalChars(),
        exactThreshold = DEFAULT_EXACT_THRESHOLD,
        budgetMs = DEFAULT_BUDGET_MS,
        maxPatchBytes = DEFAULT_MAX_PATCH_BYTES,
        fetchFn = null,
    } = {}) {
        this.stats = stats || defaultClientStats();
        this.exactMaxTotalChars = exactMaxTotalChars;
        this.exactThreshold = exactThreshold;
        this.budgetMs = budgetMs;
        this.maxPatchBytes = maxPatchBytes;
        this.fetchFn = fetchFn;
        /** @type {Map<string, string>} */
        this.topSigs = new Map();
        /** @type {Map<string, string>} */
        this.extSigs = new Map();
        /** @type {Map<string, Map<string, any>>} */
        this.extDeepSigs = new Map();
        /** @type {Map<string, string>} */
        this.prevExactStrings = new Map();
        /** @type {Map<string, string>} */
        this.prevExactSigs = new Map();
        /** @type {Map<string, { str: string, sig: string }>} */
        this.prevStringRefs = new Map();
        /** @type {Map<string, number>} */
        this.topVerCounter = new Map();
        this.prevExactOnlyChars = 0;
        this.prevStringRefChars = 0;
        this.prevExactTotalChars = 0;
        this.baselineSynced = false;
        /** @type {'wasm' | 'js' | null} */
        this.baselineBackend = null;
        this._activeForceJs = false;
        /** @type {Set<string> | null} */
        this._seenRefKeys = null;
        this._sliceStart = 0;
    }

    _effectiveBudgetMs(isScrollingFn, requestedBudgetMs = this.budgetMs) {
        const isScrolling = typeof isScrollingFn === 'function' && isScrollingFn();
        const isStreaming = typeof globalThis !== 'undefined' && globalThis.__ST_STREAM_ACTIVE__ === true;
        if (isScrolling || isStreaming) return requestedBudgetMs;
        return Math.max(requestedBudgetMs, 16);
    }

    async _maybeYieldSlice(budgetMs, isScrollingFn, waitScrollIdleFn) {
        const isScrolling = typeof isScrollingFn === 'function' && isScrollingFn();
        if (!isScrolling && (performance.now() - this._sliceStart) <= budgetMs) return false;
        await yieldSlice(isScrollingFn, waitScrollIdleFn);
        this._sliceStart = performance.now();
        return true;
    }

    _syncTotalTrackedChars() {
        this.prevExactTotalChars = this.prevExactOnlyChars + this.prevStringRefChars;
    }

    _effectiveExactMaxTotalChars() {
        if (typeof globalThis !== 'undefined' && globalThis.__ST_IOS_THIN_CLIENT__ === true) return 0;
        return this.exactMaxTotalChars;
    }

    _rememberExact(key, raw) {
        const maxExactChars = this._effectiveExactMaxTotalChars();
        const prev = this.prevExactStrings.get(key);
        if (prev !== undefined) {
            this.prevExactOnlyChars = Math.max(0, this.prevExactOnlyChars - prev.length);
            this.prevExactStrings.delete(key);
            this.prevExactSigs.delete(key);
        }
        while (this.prevExactOnlyChars + raw.length > maxExactChars && this.prevExactStrings.size > 0) {
            const oldestKey = this.prevExactStrings.keys().next().value;
            if (oldestKey === undefined) break;
            const oldestVal = this.prevExactStrings.get(oldestKey);
            this.prevExactStrings.delete(oldestKey);
            this.prevExactSigs.delete(oldestKey);
            this.prevExactOnlyChars = Math.max(0, this.prevExactOnlyChars - (oldestVal?.length || 0));
        }
        if (this.prevExactOnlyChars + raw.length <= maxExactChars) {
            this.prevExactStrings.set(key, raw);
            this.prevExactOnlyChars += raw.length;
        }
        this._syncTotalTrackedChars();
    }

    _rememberStringRef(keyPath, strVal, sig) {
        const maxExactChars = this._effectiveExactMaxTotalChars();
        if (maxExactChars <= 0) return;
        const maxRefChars = Math.max(maxExactChars * 16, 64 * 1024 * 1024);
        if (strVal.length > maxRefChars) return;
        const prev = this.prevStringRefs.get(keyPath);
        if (prev) {
            this.prevStringRefChars = Math.max(0, this.prevStringRefChars - (prev.str?.length || 0));
            this.prevStringRefs.delete(keyPath);
        }
        while ((this.prevStringRefs.size >= MAX_STRING_REFS || (this.prevStringRefChars + strVal.length) > maxRefChars) && this.prevStringRefs.size > 0) {
            const oldest = this.prevStringRefs.keys().next().value;
            if (oldest === undefined) break;
            const oldestEntry = this.prevStringRefs.get(oldest);
            this.prevStringRefs.delete(oldest);
            this.prevStringRefChars = Math.max(0, this.prevStringRefChars - (oldestEntry?.str?.length || 0));
        }
        this.prevStringRefs.set(keyPath, { str: strVal, sig });
        this.prevStringRefChars += strVal.length;
        this._syncTotalTrackedChars();
        if (this._seenRefKeys) this._seenRefKeys.add(keyPath);
    }

    _sweepUnseenStringRefs() {
        if (!this._seenRefKeys) return;
        const seen = this._seenRefKeys;
        this._seenRefKeys = null;
        for (const [k, entry] of this.prevStringRefs.entries()) {
            if (!seen.has(k)) {
                this.prevStringRefs.delete(k);
                this.prevStringRefChars = Math.max(0, this.prevStringRefChars - (entry?.str?.length || 0));
            }
        }
        this._syncTotalTrackedChars();
    }

    _hashStrPair(s) {
        this.stats.hashCalls++;
        return wasmHashStrPair(s, { forceJs: this._activeForceJs });
    }

    _hashStr128(s) {
        this.stats.hashCalls++;
        return wasmHashStr128(s, { forceJs: this._activeForceJs });
    }

    _signatureForRaw(keyPath, raw) {
        if (raw.length <= this.exactThreshold) {
            return this._hashStrPair(raw);
        }
        const maxExactChars = this._effectiveExactMaxTotalChars();
        if (maxExactChars > 0) {
            const prev = this.prevExactStrings.get(keyPath);
            if (prev === raw) {
                this.stats.exactHits++;
                const stableSig = this.prevExactSigs.get(keyPath);
                if (stableSig) return stableSig;
            }
        }
        this.stats.exactMisses++;
        const sig = this._hashStr128(raw);
        if (maxExactChars > 0 && raw.length <= maxExactChars) {
            this._rememberExact(keyPath, raw);
            this.prevExactSigs.set(keyPath, sig);
        }
        return sig;
    }

    /**
     * @param {string} s
     * @param {number} [budgetMs]
     * @param {(() => boolean) | null} [isScrollingFn]
     * @param {((ms?: number) => Promise<void>) | null} [waitScrollIdleFn]
     * @returns {Promise<string>}
     */
    async _hashStr128Async(s, budgetMs = this.budgetMs, isScrollingFn = null, waitScrollIdleFn = null) {
        const t0 = performance.now();
        const out = await wasmHashStr128Async(s, budgetMs, isScrollingFn, waitScrollIdleFn, { forceJs: this._activeForceJs });
        this.stats.hashCalls++;
        if (s.length > 524288 && (performance.now() - t0) > budgetMs) {
            this._sliceStart = performance.now();
        }
        return out;
    }

    /**
     * @param {string} keyPath
     * @param {string} raw
     * @param {number} [budgetMs]
     * @param {(() => boolean) | null} [isScrollingFn]
     * @param {((ms?: number) => Promise<void>) | null} [waitScrollIdleFn]
     * @returns {Promise<string>}
     */
    async _signatureForRawAsync(keyPath, raw, budgetMs = this.budgetMs, isScrollingFn = null, waitScrollIdleFn = null) {
        if (raw.length <= 524288) {
            return this._signatureForRaw(keyPath, raw);
        }
        const maxExactChars = this._effectiveExactMaxTotalChars();
        if (maxExactChars > 0) {
            const prev = this.prevExactStrings.get(keyPath);
            if (prev === raw) {
                this.stats.exactHits++;
                const stableSig = this.prevExactSigs.get(keyPath);
                if (stableSig) return stableSig;
            }
        }
        this.stats.exactMisses++;
        const sig = await this._hashStr128Async(raw, budgetMs, isScrollingFn, waitScrollIdleFn);
        if (maxExactChars > 0 && raw.length <= maxExactChars) {
            this._rememberExact(keyPath, raw);
            this.prevExactSigs.set(keyPath, sig);
        }
        return sig;
    }

    /**
     * @param {string} keyPath
     * @param {string} strVal
     * @param {number} [budgetMs]
     * @param {(() => boolean) | null} [isScrollingFn]
     * @param {((ms?: number) => Promise<void>) | null} [waitScrollIdleFn]
     * @returns {Promise<string>}
     */
    async _signatureForStringValueAsync(keyPath, strVal, budgetMs = this.budgetMs, isScrollingFn = null, waitScrollIdleFn = null) {
        const maxExactChars = this._effectiveExactMaxTotalChars();
        if (strVal.length >= this.exactThreshold && keyPath && maxExactChars > 0) {
            const prevRef = this.prevStringRefs.get(keyPath);
            if (prevRef && prevRef.str === strVal) {
                this.stats.exactHits++;
                if (this._seenRefKeys) this._seenRefKeys.add(keyPath);
                return prevRef.sig;
            }
            this.stats.exactMisses++;
            const rawHash = await this._hashStr128Async(strVal, budgetMs, isScrollingFn, waitScrollIdleFn);
            const sig = `s:${rawHash}`;
            this._rememberStringRef(keyPath, strVal, sig);
            return sig;
        }
        if (strVal.length >= this.exactThreshold) {
            const rawHash = await this._hashStr128Async(strVal, budgetMs, isScrollingFn, waitScrollIdleFn);
            return `s:${rawHash}`;
        }
        return `s:${this._hashStrPair(strVal)}`;
    }

    trimExactCache() {
        const freedChars = this.prevExactTotalChars;
        this.prevExactStrings.clear();
        this.prevExactSigs.clear();
        this.prevStringRefs.clear();
        this.prevExactOnlyChars = 0;
        this.prevStringRefChars = 0;
        this.prevExactTotalChars = 0;
        return freedChars;
    }

    /**
     * @param {any} val
     * @param {number} budgetMs
     * @param {(() => boolean) | null | undefined} isScrollingFn
     * @param {((ms?: number) => Promise<void>) | null | undefined} waitScrollIdleFn
     * @param {number} [depth]
     * @param {string} [keyPath]
     * @param {string | null} [prevSig]
     * @param {Map<string, any> | null} [deepOut]
     * @param {string[] | null} [pathArr]
     * @returns {Promise<string | null>}
     */
    async _slicedJsonHash(
        val,
        budgetMs,
        isScrollingFn,
        waitScrollIdleFn,
        depth = 0,
        keyPath = 'root',
        prevSig = null,
        deepOut = null,
        pathArr = null,
    ) {
        if (val === undefined || typeof val === 'function' || typeof val === 'symbol') return null;
        if (typeof val === 'string') {
            return await this._signatureForStringValueAsync(keyPath, val, budgetMs, isScrollingFn, waitScrollIdleFn);
        }
        if (val === null || typeof val !== 'object') {
            const s = JSON.stringify(val);
            if (s === undefined) return null;
            return this._hashStrPair(s);
        }
        if (isSliceableArray(val, depth)) {
            const parts = ['['];
            for (let i = 0; i < val.length; i++) {
                const el = val[i];
                if (i > 0) parts.push(',');
                if (typeof el === 'string' && el.length >= this.exactThreshold) {
                    const sub = await this._signatureForStringValueAsync(`${keyPath}[${i}]`, el, budgetMs, isScrollingFn, waitScrollIdleFn);
                    parts.push(JSON.stringify(sub));
                } else if (el && typeof el === 'object') {
                    const sub = await this._slicedJsonHash(el, budgetMs, isScrollingFn, waitScrollIdleFn, depth + 1, `${keyPath}[${i}]`, null, null, null);
                    parts.push(sub === null ? 'null' : JSON.stringify(sub));
                } else {
                    const es = JSON.stringify(el);
                    parts.push(es === undefined ? 'null' : es);
                }
                await this._maybeYieldSlice(budgetMs, isScrollingFn, waitScrollIdleFn);
            }
            parts.push(']');
            const joined = parts.join('');
            if (joined.length > this.exactThreshold && keyPath) {
                const sig = await this._signatureForRawAsync(keyPath, joined, budgetMs, isScrollingFn, waitScrollIdleFn);
                return sig === null ? prevSig : sig;
            }
            return this._hashStrPair(joined);
        }
        const collectDeepHere = Boolean(deepOut && pathArr && pathArr.length < MAX_EXT_PATH_DEPTH && isPlainObjectNoToJson(val));
        const activeDeepOut = collectDeepHere ? deepOut : null;
        const activePathArr = collectDeepHere ? pathArr : null;
        if (isSliceableObject(val, depth) || collectDeepHere) {
            const keys = Object.keys(val);
            const parts = ['{'];
            let first = true;
            const childSigs = collectDeepHere ? new Map() : null;
            for (let i = 0; i < keys.length; i++) {
                const k = keys[i];
                const v = val[k];
                if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
                const childPathArr = activePathArr ? [...activePathArr, k] : null;
                const shouldRecurse = depth < 6
                    && v
                    && typeof v === 'object'
                    && typeof v.toJSON !== 'function'
                    && (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype);
                if (typeof v === 'string' && v.length >= this.exactThreshold) {
                    const sub = await this._signatureForStringValueAsync(`${keyPath}.${k}`, v, budgetMs, isScrollingFn, waitScrollIdleFn);
                    if (!first) parts.push(',');
                    first = false;
                    parts.push(JSON.stringify(k), ':', JSON.stringify(sub));
                    if (childSigs) childSigs.set(k, sub);
                } else if (!shouldRecurse) {
                    const vs = JSON.stringify(v);
                    if (vs === undefined) continue;
                    if (!first) parts.push(',');
                    first = false;
                    parts.push(JSON.stringify(k), ':', vs);
                    if (childSigs) childSigs.set(k, this._hashStrPair(vs));
                } else {
                    const subDeepOut = activeDeepOut && childPathArr && childPathArr.length < MAX_EXT_PATH_DEPTH ? activeDeepOut : null;
                    const sub = await this._slicedJsonHash(
                        v,
                        budgetMs,
                        isScrollingFn,
                        waitScrollIdleFn,
                        depth + 1,
                        `${keyPath}.${k}`,
                        null,
                        subDeepOut,
                        childPathArr,
                    );
                    if (sub === null) continue;
                    if (!first) parts.push(',');
                    first = false;
                    parts.push(JSON.stringify(k), ':', JSON.stringify(sub));
                    if (childSigs) childSigs.set(k, sub);
                }
                await this._maybeYieldSlice(budgetMs, isScrollingFn, waitScrollIdleFn);
            }
            parts.push('}');
            if (childSigs && activeDeepOut && activePathArr) {
                activeDeepOut.set(activePathArr.join('\0'), {
                    path: activePathArr,
                    isPlain: true,
                    children: childSigs,
                });
            }
            const joined = parts.join('');
            if (joined.length > this.exactThreshold && keyPath) {
                const sig = await this._signatureForRawAsync(keyPath, joined, budgetMs, isScrollingFn, waitScrollIdleFn);
                return sig === null ? prevSig : sig;
            }
            return this._hashStrPair(joined);
        }
        const raw = JSON.stringify(val);
        if (raw === undefined) return null;
        if (raw.length > this.exactThreshold && keyPath) {
            const sig = await this._signatureForRawAsync(keyPath, raw, budgetMs, isScrollingFn, waitScrollIdleFn);
            return sig === null ? prevSig : sig;
        }
        return this._hashStrPair(raw);
    }

    _diffExtDeepTree(ek, ev, prevDeep, curDeep, outPathsSet, outPathsDel, maxOps = 64) {
        if (!prevDeep || !curDeep) return false;
        const rootPrev = prevDeep.get(ek);
        const rootCur = curDeep.get(ek);
        if (!rootPrev || !rootCur || !rootPrev.isPlain || !rootCur.isPlain) return false;
        const hasAnyUnchangedSibling = (pathSegments) => {
            const pk = pathSegments.join('\0');
            const prevNode = prevDeep.get(pk);
            const curNode = curDeep.get(pk);
            if (!prevNode || !curNode || !prevNode.isPlain || !curNode.isPlain) return false;
            for (const [ck, csig] of curNode.children.entries()) {
                if (prevNode.children.get(ck) === csig) return true;
            }
            if (pathSegments.length >= MAX_EXT_PATH_DEPTH - 1) return false;
            for (const ck of curNode.children.keys()) {
                const childPath = [...pathSegments, ck];
                const childPk = childPath.join('\0');
                if (prevDeep.has(childPk) && curDeep.has(childPk) && hasAnyUnchangedSibling(childPath)) {
                    return true;
                }
            }
            return false;
        };
        if (!hasAnyUnchangedSibling([ek])) return false;

        const walkNode = (pathSegments) => {
            const pk = pathSegments.join('\0');
            const prevNode = prevDeep.get(pk);
            const curNode = curDeep.get(pk);
            if (!prevNode || !curNode || !prevNode.isPlain || !curNode.isPlain) return false;

            for (const oldChildKey of prevNode.children.keys()) {
                if (!curNode.children.has(oldChildKey)) {
                    outPathsDel.push([...pathSegments, oldChildKey]);
                    if ((outPathsSet.length + outPathsDel.length) > maxOps) return false;
                }
            }
            for (const [childKey, curChildSig] of curNode.children.entries()) {
                const prevChildSig = prevNode.children.get(childKey);
                if (prevChildSig === curChildSig) continue;
                const childPath = [...pathSegments, childKey];
                const childPk = childPath.join('\0');
                const prevSubNode = prevDeep.get(childPk);
                const curSubNode = curDeep.get(childPk);
                if (prevSubNode && curSubNode && prevSubNode.isPlain && curSubNode.isPlain && childPath.length < MAX_EXT_PATH_DEPTH) {
                    if (!walkNode(childPath)) return false;
                } else {
                    const val = readByPath(ev, childPath.slice(1));
                    if (val === undefined) {
                        outPathsDel.push(childPath);
                    } else {
                        outPathsSet.push([childPath, val]);
                    }
                    if ((outPathsSet.length + outPathsDel.length) > maxOps) return false;
                }
            }
            return true;
        };
        return walkNode([ek]);
    }

    /**
     * @param {any} payload
     * @param {number} [budgetMs]
     * @param {(() => boolean) | null} [isScrollingFn]
     * @param {((ms?: number) => Promise<void>) | null} [waitScrollIdleFn]
     * @returns {Promise<void>}
     */
    async captureBaseline(payload, budgetMs = this.budgetMs, isScrollingFn = null, waitScrollIdleFn = null) {
        if (this.baselineBackend === null) {
            await awaitWasmReady(80);
        }
        const runCapture = async (backend) => {
            this.topSigs.clear();
            this.extSigs.clear();
            this.extDeepSigs.clear();
            this.prevExactStrings.clear();
            this.prevExactSigs.clear();
            this.prevStringRefs.clear();
            this.prevExactOnlyChars = 0;
            this.prevStringRefChars = 0;
            this.prevExactTotalChars = 0;
            this._seenRefKeys = new Set();
            this._activeForceJs = backend === 'js';
            try {
                const effBudget = this._effectiveBudgetMs(isScrollingFn, budgetMs);
                this._sliceStart = performance.now();
                for (const [k, v] of Object.entries(payload || {})) {
                    if (k === 'extension_settings') continue;
                    const sig = await this._slicedJsonHash(v, effBudget, isScrollingFn, waitScrollIdleFn, 0, `top:${k}`, null);
                    if (sig !== null) this.topSigs.set(k, sig);
                    await this._maybeYieldSlice(effBudget, isScrollingFn, waitScrollIdleFn);
                }
                const ext = payload?.extension_settings;
                if (ext && typeof ext === 'object') {
                    for (const [ek, ev] of Object.entries(ext)) {
                        const deepMap = isPlainObjectNoToJson(ev) ? new Map() : null;
                        const sig = await this._slicedJsonHash(ev, effBudget, isScrollingFn, waitScrollIdleFn, 0, `ext:${ek}`, null, deepMap, deepMap ? [ek] : null);
                        if (sig !== null) {
                            this.extSigs.set(ek, sig);
                            if (deepMap && deepMap.size > 0) this.extDeepSigs.set(ek, deepMap);
                        }
                        await this._maybeYieldSlice(effBudget, isScrollingFn, waitScrollIdleFn);
                    }
                }
                this._sweepUnseenStringRefs();
            } finally {
                this._activeForceJs = false;
            }
        };
        let backend = getHashBackend();
        await runCapture(backend);
        if (backend === 'wasm' && getHashBackend() !== 'wasm') {
            backend = 'js';
            await runCapture(backend);
        }
        this.baselineBackend = backend;
        this.baselineSynced = true;
    }

    reset() {
        this.topSigs.clear();
        this.extSigs.clear();
        this.extDeepSigs.clear();
        this.prevExactStrings.clear();
        this.prevExactSigs.clear();
        this.prevStringRefs.clear();
        this.prevExactOnlyChars = 0;
        this.prevStringRefChars = 0;
        this.prevExactTotalChars = 0;
        this.topVerCounter.clear();
        this._seenRefKeys = null;
        this.baselineBackend = null;
        this._activeForceJs = false;
        this.baselineSynced = false;
    }

    async _stringifyBoundedSliced(val, maxBytes, budgetMs, isScrollingFn, waitScrollIdleFn) {
        const state = { bytes: 0, aborted: false, t0: performance.now() };
        const pushCount = (str) => {
            state.bytes += str.length;
            if (state.bytes > maxBytes) state.aborted = true;
        };
        /**
         * @param {any} node
         * @param {number} depth
         * @returns {Promise<string | null | undefined>}
         */
        const serialize = async (node, depth) => {
            if (state.aborted) return null;
            if (node === null || typeof node !== 'object' || typeof node.toJSON === 'function' || depth >= 7) {
                const s = JSON.stringify(node);
                if (s !== undefined) pushCount(s);
                return s;
            }
            if (Array.isArray(node)) {
                if (!isSliceableArray(node, depth)) {
                    const s = JSON.stringify(node);
                    if (s !== undefined) pushCount(s);
                    return s;
                }
                const parts = ['['];
                pushCount('[');
                for (let i = 0; i < node.length; i++) {
                    if (state.aborted) return null;
                    if (i > 0) { parts.push(','); pushCount(','); }
                    const el = node[i];
                    const es = (el === undefined || typeof el === 'function' || typeof el === 'symbol')
                        ? (pushCount('null'), 'null')
                        : await serialize(el, depth + 1);
                    if (state.aborted) return null;
                    parts.push(es == null ? 'null' : es);
                    if (performance.now() - state.t0 > budgetMs || (typeof isScrollingFn === 'function' && isScrollingFn())) {
                        await yieldSlice(isScrollingFn, waitScrollIdleFn);
                        state.t0 = performance.now();
                    }
                }
                parts.push(']');
                pushCount(']');
                return state.aborted ? null : parts.join('');
            }
            if (!isPlainObjectNoToJson(node) || !isSliceableObject(node, depth)) {
                const s = JSON.stringify(node);
                if (s !== undefined) pushCount(s);
                return s;
            }
            const keys = Object.keys(node);
            const parts = ['{'];
            pushCount('{');
            let first = true;
            for (let i = 0; i < keys.length; i++) {
                if (state.aborted) return null;
                const k = keys[i];
                const v = node[k];
                if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
                const valStr = await serialize(v, depth + 1);
                if (state.aborted) return null;
                if (valStr == null) continue;
                const kStr = JSON.stringify(k);
                if (!first) { parts.push(','); pushCount(','); }
                first = false;
                parts.push(kStr, ':', valStr);
                pushCount(kStr);
                pushCount(':');
                if (performance.now() - state.t0 > budgetMs || (typeof isScrollingFn === 'function' && isScrollingFn())) {
                    await yieldSlice(isScrollingFn, waitScrollIdleFn);
                    state.t0 = performance.now();
                }
            }
            parts.push('}');
            pushCount('}');
            return state.aborted ? null : parts.join('');
        };
        const out = await serialize(val, 0);
        return state.aborted ? null : (out ?? null);
    }

    /**
     * @param {{
     *   payload: any,
     *   fallbackFullSaveFn: () => Promise<any>,
     *   isScrollingFn?: (() => boolean) | null,
     *   waitScrollIdleFn?: ((ms?: number) => Promise<void>) | null,
     *   op: string,
     *   precomputedBaseline?: { nextTop: Map<string, string>, nextExt: Map<string, string>, nextExtDeep?: Map<string, Map<string, any>>, backend?: 'wasm' | 'js' | null } | null,
     *   extra?: Record<string, any>,
     * }} options
     * @returns {Promise<Record<string, any>>}
     */
    async _fullSaveWithSafeBaseline({
        payload,
        fallbackFullSaveFn,
        isScrollingFn,
        waitScrollIdleFn,
        op,
        precomputedBaseline = null,
        extra = {},
    }) {
        const patchDisabled = globalThis.__ST_V8_DISABLE_SETTINGS_PATCH__ === true;
        if (patchDisabled) {
            this.baselineSynced = false;
        } else if (precomputedBaseline && precomputedBaseline.nextTop && precomputedBaseline.nextExt) {
            this.topSigs.clear();
            for (const [k, v] of precomputedBaseline.nextTop) this.topSigs.set(k, v);
            this.extSigs.clear();
            for (const [k, v] of precomputedBaseline.nextExt) this.extSigs.set(k, v);
            this.extDeepSigs.clear();
            if (precomputedBaseline.nextExtDeep) {
                for (const [k, v] of precomputedBaseline.nextExtDeep) this.extDeepSigs.set(k, v);
            }
            if (precomputedBaseline.backend) {
                this.baselineBackend = precomputedBaseline.backend;
            }
            this.baselineSynced = false;
        } else {
            await this.captureBaseline(payload, this.budgetMs, isScrollingFn, waitScrollIdleFn);
            this.baselineSynced = false;
        }
        let res;
        try {
            res = await fallbackFullSaveFn();
        } catch (err) {
            this.reset();
            throw err;
        }
        if (res === false) {
            this.reset();
        } else if (globalThis.__ST_V8_DISABLE_SETTINGS_PATCH__ !== true) {
            this.baselineSynced = true;
        }
        return { ok: true, op, ...extra };
    }

    /**
     * @param {{
     *   payload: any,
     *   getHeadersFn?: (() => Record<string, string>) | null,
     *   fallbackFullSaveFn: () => Promise<any>,
     *   isScrollingFn?: (() => boolean) | null,
     *   waitScrollIdleFn?: ((ms?: number) => Promise<void>) | null,
     * }} options
     * @returns {Promise<Record<string, any>>}
     */
    async save({
        payload,
        getHeadersFn,
        fallbackFullSaveFn,
        isScrollingFn,
        waitScrollIdleFn,
    }) {
        if (globalThis.__ST_V8_DISABLE_SETTINGS_PATCH__ === true || !this.baselineSynced) {
            return this._fullSaveWithSafeBaseline({
                payload,
                fallbackFullSaveFn,
                isScrollingFn,
                waitScrollIdleFn,
                op: 'full_baseline',
            });
        }

        const curBackend = getHashBackend();
        if (this.baselineBackend === 'wasm' && curBackend !== 'wasm') {
            return this._fullSaveWithSafeBaseline({
                payload,
                fallbackFullSaveFn,
                isScrollingFn,
                waitScrollIdleFn,
                op: 'full_backend_switch',
            });
        }

        /** @type {Record<string, any>} */
        const set = {};
        /** @type {string[]} */
        const del = [];
        /** @type {Record<string, any>} */
        const extSet = {};
        /** @type {string[]} */
        const extDel = [];
        /** @type {any[]} */
        const extPathsSet = [];
        /** @type {any[]} */
        const extPathsDel = [];
        /** @type {Map<string, string>} */
        const nextTop = new Map();
        /** @type {Map<string, string>} */
        const nextExt = new Map();
        /** @type {Map<string, Map<string, any>>} */
        const nextExtDeep = new Map();
        const diffBackend = this.baselineBackend || curBackend;
        this._seenRefKeys = new Set();

        const effBudget = this._effectiveBudgetMs(isScrollingFn, this.budgetMs);
        this._activeForceJs = diffBackend === 'js';
        try {
            this._sliceStart = performance.now();
            for (const [k, v] of Object.entries(payload || {})) {
                if (k === 'extension_settings') continue;
                const prevSig = this.topSigs.get(k) || null;
                const sig = await this._slicedJsonHash(v, effBudget, isScrollingFn, waitScrollIdleFn, 0, `top:${k}`, prevSig);
                if (sig === null) continue;
                nextTop.set(k, sig);
                if (prevSig !== sig) set[k] = v;
                await this._maybeYieldSlice(effBudget, isScrollingFn, waitScrollIdleFn);
            }
            for (const k of this.topSigs.keys()) {
                if (!nextTop.has(k)) del.push(k);
            }

            const ext = payload?.extension_settings;
            if (ext && typeof ext === 'object') {
                for (const [ek, ev] of Object.entries(ext)) {
                    const prevSig = this.extSigs.get(ek) || null;
                    const deepMap = isPlainObjectNoToJson(ev) ? new Map() : null;
                    const sig = await this._slicedJsonHash(ev, effBudget, isScrollingFn, waitScrollIdleFn, 0, `ext:${ek}`, prevSig, deepMap, deepMap ? [ek] : null);
                    if (sig === null) continue;
                    nextExt.set(ek, sig);
                    if (deepMap && deepMap.size > 0) nextExtDeep.set(ek, deepMap);
                    if (prevSig !== sig) {
                        const prevDeep = this.extDeepSigs.get(ek);
                        const localSet = [];
                        const localDel = [];
                        if (prevSig !== null && prevDeep && deepMap && this._diffExtDeepTree(ek, ev, prevDeep, deepMap, localSet, localDel)) {
                            for (let i = 0; i < localSet.length; i++) extPathsSet.push(localSet[i]);
                            for (let i = 0; i < localDel.length; i++) extPathsDel.push(localDel[i]);
                        } else {
                            extSet[ek] = ev;
                        }
                    }
                    await this._maybeYieldSlice(effBudget, isScrollingFn, waitScrollIdleFn);
                }
                for (const ek of this.extSigs.keys()) {
                    if (!nextExt.has(ek)) extDel.push(ek);
                }
            }
            this._sweepUnseenStringRefs();
        } finally {
            this._activeForceJs = false;
        }

        if (diffBackend === 'wasm' && getHashBackend() !== 'wasm') {
            return this._fullSaveWithSafeBaseline({
                payload,
                fallbackFullSaveFn,
                isScrollingFn,
                waitScrollIdleFn,
                op: 'full_backend_switch',
            });
        }

        const patchedCount = Object.keys(set).length + del.length + Object.keys(extSet).length + extDel.length + extPathsSet.length + extPathsDel.length;
        if (patchedCount === 0) {
            this.stats.noopCalls++;
            return { ok: true, op: 'noop', sentBytes: 0, patchedKeys: 0 };
        }

        /** @type {Record<string, any>} */
        const patchBodyObj = {};
        if (Object.keys(set).length > 0) patchBodyObj.set = set;
        if (del.length > 0) patchBodyObj.del = del;
        if (Object.keys(extSet).length > 0) patchBodyObj.extSet = extSet;
        if (extDel.length > 0) patchBodyObj.extDel = extDel;
        if (extPathsSet.length > 0) patchBodyObj.extPathsSet = extPathsSet;
        if (extPathsDel.length > 0) patchBodyObj.extPathsDel = extPathsDel;

        const patchBodyStr = await this._stringifyBoundedSliced(
            patchBodyObj,
            this.maxPatchBytes,
            effBudget,
            isScrollingFn,
            waitScrollIdleFn,
        );
        if (patchBodyStr === null || patchBodyStr.length > this.maxPatchBytes) {
            return this._fullSaveWithSafeBaseline({
                payload,
                fallbackFullSaveFn,
                isScrollingFn,
                waitScrollIdleFn,
                op: 'full_large',
                precomputedBaseline: { nextTop, nextExt, nextExtDeep, backend: diffBackend },
                extra: { sentBytes: patchBodyStr ? patchBodyStr.length : (this.maxPatchBytes + 1) },
            });
        }

        const doFetch = this.fetchFn || globalThis.fetch;
        try {
            const res = await doFetch('/api/settings/st-v8-patch', {
                method: 'POST',
                headers: typeof getHeadersFn === 'function' ? getHeadersFn() : { 'Content-Type': 'application/json' },
                body: patchBodyStr,
                cache: 'no-cache',
            });
            if (res.ok) {
                this.stats.patchCalls++;
                this.topSigs.clear();
                for (const [k, v] of nextTop) this.topSigs.set(k, v);
                this.extSigs.clear();
                for (const [k, v] of nextExt) this.extSigs.set(k, v);
                this.extDeepSigs.clear();
                for (const [k, v] of nextExtDeep) this.extDeepSigs.set(k, v);
                return { ok: true, op: 'patch', sentBytes: patchBodyStr.length, patchedKeys: patchedCount };
            }
        } catch {}

        this.reset();
        return this._fullSaveWithSafeBaseline({
            payload,
            fallbackFullSaveFn,
            isScrollingFn,
            waitScrollIdleFn,
            op: 'fallback_full',
        });
    }
}

/**
 * @param {ConstructorParameters<typeof SettingsSaveCoordinator>[0]} [options]
 * @returns {SettingsSaveCoordinator}
 */
export function createSettingsSaveCoordinator(options = {}) {
    return new SettingsSaveCoordinator(options);
}

const defaultCoordinator = createSettingsSaveCoordinator();
/** @type {Promise<boolean> | null} */
let primeBaselineInFlight = null;
/** @type {any} */
let pendingPrimeTimer = null;
/** @type {any} */
let pendingPrimeIdleId = null;
/** @type {Promise<boolean> | null} */
let pendingPrimePromise = null;
/** @type {((val: boolean) => void) | null} */
let pendingPrimeResolve = null;
let lastAlignedAcuWrittenAt = 0;
let lastAcuMidFlightEmitAt = 0;

function cancelPendingPrime() {
    if (pendingPrimeTimer !== null) {
        clearTimeout(pendingPrimeTimer);
        pendingPrimeTimer = null;
    }
    if (pendingPrimeIdleId !== null) {
        try {
            if (typeof window !== 'undefined' && typeof window.cancelIdleCallback === 'function') {
                window.cancelIdleCallback(pendingPrimeIdleId);
            } else if (typeof cancelIdleCallback === 'function') {
                cancelIdleCallback(pendingPrimeIdleId);
            }
        } catch {}
        pendingPrimeIdleId = null;
    }
    pendingPrimePromise = null;
    if (pendingPrimeResolve !== null) {
        const resolve = pendingPrimeResolve;
        pendingPrimeResolve = null;
        resolve(false);
    }
}

/**
 * @param {any} payload
 * @returns {number}
 */
export function readLatestAcuSettingsWrittenAt(payload) {
    const us = payload?.extension_settings?.__userscripts;
    if (!us || typeof us !== 'object') return 0;
    const direct = Number(us.shujuku_v120__userscript_settings_v1?.__acuSettingsWrittenAt);
    let maxTs = Number.isFinite(direct) && direct > 0 ? direct : 0;
    if (maxTs > 0) return maxTs;
    const vals = Object.values(us);
    for (let i = 0; i < vals.length; i++) {
        const ts = Number(vals[i]?.__acuSettingsWrittenAt);
        if (Number.isFinite(ts) && ts > maxTs) maxTs = ts;
    }
    return maxTs;
}

/**
 * @param {any} payload
 * @param {{
 *   nowFn?: () => number,
 *   sleepFn?: (ms: number) => Promise<any>,
 *   targetGlobal?: any,
 *   writtenAt?: number,
 * }} [options]
 * @returns {Promise<number>}
 */
export async function alignAcuSettingsConfirm(
    payload,
    {
        nowFn = () => Date.now(),
        sleepFn = (ms) => new Promise((r) => setTimeout(r, ms)),
        targetGlobal = globalThis,
        writtenAt: explicitWrittenAt,
    } = {},
) {
    if (!targetGlobal || targetGlobal.__ACU_STAR_DB_III_LOADED__ !== true) return 0;
    const writtenAt = typeof explicitWrittenAt === 'number' && Number.isFinite(explicitWrittenAt) && explicitWrittenAt > 0
        ? explicitWrittenAt
        : readLatestAcuSettingsWrittenAt(payload);
    if (!writtenAt) return 0;
    if (writtenAt <= lastAlignedAcuWrittenAt && !lastAcuMidFlightEmitAt) return 0;
    const anchor = Math.max(writtenAt, lastAcuMidFlightEmitAt);
    const waitMs = (anchor + 1050) - nowFn();
    lastAlignedAcuWrittenAt = Math.max(lastAlignedAcuWrittenAt, writtenAt);
    lastAcuMidFlightEmitAt = 0;
    if (waitMs > 0 && waitMs <= 1150) {
        const delayMs = Math.ceil(waitMs);
        await sleepFn(delayMs);
        return delayMs;
    }
    return 0;
}

/**
 * @param {any} payload
 * @param {{
 *   budgetMs?: number,
 *   isScrollingFn?: (() => boolean) | null,
 *   waitScrollIdleFn?: ((ms?: number) => Promise<void>) | null,
 *   immediate?: boolean,
 *   deferMs?: number,
 * }} [options]
 * @returns {Promise<boolean>}
 */
export async function primeSettingsBaseline(
    payload,
    { budgetMs = 6, isScrollingFn, waitScrollIdleFn, immediate = false, deferMs } = {},
) {
    if (defaultCoordinator.baselineSynced) return false;
    if (!payload || typeof payload !== 'object' || Object.keys(payload).length === 0) return false;
    if (primeBaselineInFlight) return primeBaselineInFlight;
    if (pendingPrimePromise) {
        if (immediate === true) {
            cancelPendingPrime();
        } else {
            return pendingPrimePromise;
        }
    }

    const shouldDefer = immediate !== true
        && typeof window !== 'undefined'
        && typeof document !== 'undefined'
        && getDefaultExactMaxTotalChars() === 0;

    if (shouldDefer) {
        const delayMs = Number.isFinite(deferMs) ? Math.max(0, Number(deferMs)) : 3500;
        const mobileBudgetMs = Math.min(budgetMs, 3);
        pendingPrimePromise = new Promise((resolve) => {
            pendingPrimeResolve = resolve;
            const runCapture = () => {
                pendingPrimeIdleId = null;
                if (pendingPrimeResolve !== resolve) return;
                pendingPrimeResolve = null;
                pendingPrimePromise = null;
                if (defaultCoordinator.baselineSynced) {
                    resolve(false);
                    return;
                }
                if (primeBaselineInFlight) {
                    primeBaselineInFlight.then(resolve, () => resolve(false));
                    return;
                }
                primeBaselineInFlight = defaultCoordinator.captureBaseline(payload, mobileBudgetMs, isScrollingFn, waitScrollIdleFn)
                    .then(() => true)
                    .catch(() => false)
                    .finally(() => {
                        primeBaselineInFlight = null;
                    });
                primeBaselineInFlight.then(resolve, () => resolve(false));
            };
            pendingPrimeTimer = setTimeout(() => {
                pendingPrimeTimer = null;
                if (pendingPrimeResolve !== resolve) return;
                if (defaultCoordinator.baselineSynced) {
                    pendingPrimeResolve = null;
                    pendingPrimePromise = null;
                    resolve(false);
                    return;
                }
                const ric = typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function'
                    ? window.requestIdleCallback.bind(window)
                    : (typeof requestIdleCallback === 'function' ? requestIdleCallback : null);
                if (ric) {
                    pendingPrimeIdleId = ric(() => runCapture(), { timeout: 1500 });
                } else {
                    runCapture();
                }
            }, delayMs);
            /** @type {any} */ (pendingPrimeTimer)?.unref?.();
        });
        return pendingPrimePromise;
    }

    primeBaselineInFlight = defaultCoordinator.captureBaseline(payload, budgetMs, isScrollingFn, waitScrollIdleFn)
        .then(() => true)
        .catch(() => false)
        .finally(() => {
            primeBaselineInFlight = null;
        });
    return primeBaselineInFlight;
}

/**
 * @returns {void}
 */
export function resetSettingsDeltaState() {
    cancelPendingPrime();
    lastAlignedAcuWrittenAt = 0;
    lastAcuMidFlightEmitAt = 0;
    defaultCoordinator.reset();
}

/**
 * @returns {number}
 */
export function trimSettingsExactCache() {
    return defaultCoordinator.trimExactCache();
}

if (typeof globalThis !== 'undefined') {
    globalThis.__ST_V8_TRIM_SETTINGS_CACHE__ = trimSettingsExactCache;
    const _mt = (globalThis.__ST_MULTITAB_SYNC__ ||= {});
    if (!(_mt.onSettings instanceof Set)) _mt.onSettings = new Set();
    _mt.onSettings.add(resetSettingsDeltaState);
}

/**
 * @param {Parameters<SettingsSaveCoordinator['save']>[0]} opts
 * @returns {Promise<Record<string, any>>}
 */
export async function saveSettingsWithDelta(opts) {
    cancelPendingPrime();
    if (primeBaselineInFlight) {
        await primeBaselineInFlight.catch(() => {});
    }
    const acuLoaded = typeof globalThis !== 'undefined' && globalThis.__ACU_STAR_DB_III_LOADED__ === true;
    const acuWrittenBefore = acuLoaded ? readLatestAcuSettingsWrittenAt(opts?.payload) : 0;
    const res = await defaultCoordinator.save(opts);
    if (res && res.ok) {
        if (res.op && res.op !== 'noop') {
            try {
                globalThis.__ST_MULTITAB_SYNC__?.broadcast?.({ type: 'settings', key: String(res.op) });
            } catch {}
        }
        if (acuLoaded) {
            const acuWrittenAfter = readLatestAcuSettingsWrittenAt(opts?.payload);
            if (acuWrittenAfter > acuWrittenBefore) {
                const now = Date.now();
                if (now < acuWrittenAfter + 1050) {
                    lastAcuMidFlightEmitAt = now;
                }
            } else if (acuWrittenBefore > 0) {
                await alignAcuSettingsConfirm(opts?.payload, { writtenAt: acuWrittenBefore });
            }
        }
    }
    return res;
}

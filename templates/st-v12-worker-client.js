// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// ST-LagFix v12.0.0 Sidecar: Lazy Client for st-v12-compute-worker.js with silent fallback

const CALL_TIMEOUT_MS = 2500;
/** @type {Worker | null} */
let worker = null;
let workerBroken = false;
let reqSeq = 1;
/** @type {Map<number, { resolve: (val: any) => void, reject: (err: any) => void, timer: any, t0: number }>} */
const pending = new Map();
const stats = { ops: 0, fallbacks: 0, totalMs: 0 };

let lastCharIndexSig = '';
/** @type {Map<string, any> | null} */
let readyCharIndexMap = null;
let buildingCharIndexSig = '';

function isWorkerEnabled() {
    if (globalThis.__ST_V12_DISABLE_COMPUTE_WORKER__ === true || globalThis.__ST_IOS_THIN_CLIENT__ === true) return false;
    if (workerBroken) return false;
    return typeof Worker === 'function';
}

function isWasmDisabledForWorker() {
    if (globalThis.__ST_V12_DISABLE_WASM_CORE__ === true) return true;
    if (globalThis.__ST_V12_DISABLE_WASM_CORE__ === false) return false;
    if (typeof localStorage !== 'undefined') {
        try {
            const raw = localStorage.getItem('st_speedboost_prefs_v2');
            if (raw && JSON.parse(raw)?.wasmCore === false) return true;
        } catch {}
    }
    return false;
}

function getWorker() {
    if (!isWorkerEnabled()) return null;
    if (worker) return worker;
    try {
        const wasmOff = isWasmDisabledForWorker();
        worker = new Worker(
            wasmOff ? '/scripts/st-v12-compute-worker.js?wasm=0' : '/scripts/st-v12-compute-worker.js',
            { type: 'module' },
        );
        worker.onmessage = (ev) => {
            const msg = ev?.data;
            const entry = msg && pending.get(msg.id);
            if (!entry) return;
            pending.delete(msg.id);
            clearTimeout(entry.timer);
            const dt = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - entry.t0;
            stats.totalMs += Math.max(0, dt);
            if (msg.ok) entry.resolve(msg.result);
            else entry.reject(new Error(msg.error || 'Worker error'));
        };
        worker.onerror = () => {
            workerBroken = true;
            for (const [, entry] of pending) {
                clearTimeout(entry.timer);
                entry.reject(new Error('Compute worker failed'));
            }
            pending.clear();
            try { worker?.terminate?.(); } catch {}
            worker = null;
        };
        return worker;
    } catch {
        workerBroken = true;
        worker = null;
        return null;
    }
}

/**
 * @param {string} op
 * @param {Record<string, any>} payload
 * @returns {Promise<any>}
 */
function callWorker(op, payload) {
    const w = getWorker();
    if (!w) return Promise.reject(new Error('Compute worker unavailable'));
    const id = reqSeq++;
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    stats.ops++;
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            if (pending.has(id)) {
                pending.delete(id);
                reject(new Error(`Compute worker timeout (${op})`));
            }
        }, CALL_TIMEOUT_MS);
        pending.set(id, { resolve, reject, timer, t0 });
        try {
            w.postMessage({ id, op, payload });
        } catch (err) {
            clearTimeout(timer);
            pending.delete(id);
            reject(err);
        }
    });
}

/**
 * @param {string} indexKey
 * @param {number} entryCount
 * @param {Array<{ key: string, eIdx: number, isSec: boolean }>} keywords
 * @param {Array<{ id?: any, text?: string }>} bundles
 * @returns {Promise<Map<any, { priHit: Uint32Array, secCount: Uint32Array }> | null>}
 */
export async function prewarmWorldInfoBundles(indexKey, entryCount, keywords, bundles) {
    if (!isWorkerEnabled() || !Array.isArray(bundles) || bundles.length === 0) return null;
    try {
        const list = await callWorker('wi_scan', { indexKey, entryCount, keywords, bundles });
        const map = new Map();
        for (let i = 0; i < list.length; i++) {
            const it = list[i];
            map.set(it.id, { priHit: it.priHit, secCount: it.secCount });
        }
        return map;
    } catch {
        stats.fallbacks++;
        return null;
    }
}

/**
 * @param {string} sig
 * @param {Array<Record<string, any>>} descriptors
 * @returns {void}
 */
export function scheduleCharIndexBuild(sig, descriptors) {
    if (!sig || !isWorkerEnabled() || !Array.isArray(descriptors) || descriptors.length === 0) return;
    if (sig === lastCharIndexSig || sig === buildingCharIndexSig) return;
    buildingCharIndexSig = sig;
    callWorker('char_index_build', { sig, descriptors }).then((out) => {
        if (buildingCharIndexSig === sig) buildingCharIndexSig = '';
        if (!out || out.sig !== sig) return;
        const map = new Map();
        for (let i = 0; i < out.entries.length; i++) {
            const e = out.entries[i];
            map.set(e.key, e);
        }
        lastCharIndexSig = sig;
        readyCharIndexMap = map;
    }).catch(() => {
        if (buildingCharIndexSig === sig) buildingCharIndexSig = '';
        stats.fallbacks++;
    });
}

/**
 * @param {string} sig
 * @returns {Map<string, any> | null}
 */
export function getReadyCharIndex(sig) {
    if (!sig || sig !== lastCharIndexSig) return null;
    return readyCharIndexMap;
}

/**
 * @param {Record<string, any>} payload
 * @param {(() => any) | null | undefined} [syncFallbackFn]
 * @returns {Promise<any>}
 */
export async function computeSaveHashWorker(payload, syncFallbackFn) {
    if (!isWorkerEnabled()) {
        return typeof syncFallbackFn === 'function' ? syncFallbackFn() : null;
    }
    try {
        return await callWorker('save_hash', payload);
    } catch {
        stats.fallbacks++;
        return typeof syncFallbackFn === 'function' ? syncFallbackFn() : null;
    }
}

/**
 * @param {boolean} enabled
 * @returns {void}
 */
export function setComputeWorkerWasmEnabled(enabled) {
    if (!worker) return;
    void callWorker('set_wasm_enabled', { enabled: Boolean(enabled) }).catch(() => {});
}

/**
 * @returns {{ active: boolean, enabled: boolean, ops: number, fallbacks: number, avgMs: number }}
 */
export function getComputeWorkerStats() {
    return {
        active: Boolean(worker),
        enabled: isWorkerEnabled(),
        ops: stats.ops,
        fallbacks: stats.fallbacks,
        avgMs: stats.ops > 0 ? +(stats.totalMs / stats.ops).toFixed(2) : 0,
    };
}

if (typeof globalThis !== 'undefined') {
    globalThis.__ST_V12_COMPUTE_WORKER__ = {
        prewarmWorldInfoBundles,
        computeSaveHash: computeSaveHashWorker,
        scheduleCharIndexBuild,
        getReadyCharIndex,
        setWasmEnabled: setComputeWorkerWasmEnabled,
        getStats: getComputeWorkerStats,
    };
}

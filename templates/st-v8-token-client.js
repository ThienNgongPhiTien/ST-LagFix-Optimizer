// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// ST-LagFix v8.0.0 Sidecar (S2 Frontend): Cross-Chat Token LRU + Microtask Batch Coalescer + Idle Pre-Warmer

const GLOBAL_LRU_MAX = 20000;
const IOS_GLOBAL_LRU_MAX = 2000;
const COALESCE_WINDOW_MS = 4;
const MAX_CLIENT_BATCH = 250;

/**
 * @returns {number}
 */
export function getGlobalTokenLruMax() {
    return globalThis.__ST_IOS_THIN_CLIENT__ === true ? IOS_GLOBAL_LRU_MAX : GLOBAL_LRU_MAX;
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

/** @type {Map<string, number>} */
const globalTokenLru = new Map();
/** @type {Map<string, Promise<number>>} */
const inFlightByKey = new Map();
/** @type {Map<string, { mode: string, modelOrTok: string, getHeadersFn: (() => Record<string, string>) | null | undefined, entries: Map<string, { payload: any, fallbackFn: () => Promise<any>, resolvers: Array<{ resolve: (n: number) => void, reject: (err: any) => void }> }>, timer: any }>} */
const pendingQueues = new Map(); // queueKey -> { mode, modelOrTok, getHeadersFn, entries: Map<sig, { payload, resolvers }> , timer }

let prewarmerInstalled = false;
/** @type {ReturnType<typeof setTimeout> | null} */
let prewarmTimer = null;

const TOKEN_WORKER_URL = '/scripts/st-v12-token-worker.js';
const TOKEN_WORKER_FIRST_TIMEOUT_MS = 6500;
const TOKEN_WORKER_TIMEOUT_MS = 2500;
const MOBILE_UA_RE = /Android|webOS|iPhone|iPad|iPod|Mobile/i;

/** @type {Worker | null} */
let _tokWorker = null;
let _tokWorkerFailed = false;
let _tokWorkerReady = false;
let _tokWorkerSeq = 1;
/** @type {Map<number, { resolve: (msg: any) => void, timer: any }>} */
const _tokWorkerPending = new Map();
const _tokWorkerStats = {
    workerHits: 0,
    serverFallbacks: 0,
    workerErrors: 0,
    lastBackend: '',
    lastModel: '',
};

/**
 * @param {{ global?: any, document?: Document, navigator?: Navigator, hostRamGB?: number, deviceMemory?: number } | null} [env]
 * @returns {boolean}
 */
export function shouldEnableTokenWorker(env = null) {
    const g = env?.global ?? globalThis;
    if (g.__ST_IOS_THIN_CLIENT__ === true) return false;
    if (g.__ST_V12_DISABLE_TOKEN_WORKER__ === true) return false;
    if (g.__ST_V8_DISABLE_TOKEN_BATCH__ === true) return false;
    if (g.__ST_ULTRA_LITE_ACTIVE__ === true) return false;

    const doc = env?.document ?? g.document;
    try {
        if (doc?.documentElement?.classList?.contains?.('st-ultra-lite')) return false;
    } catch {}

    const nav = env?.navigator ?? g.navigator;
    const ua = String(nav?.userAgent || '');
    const platform = String(nav?.platform || '');
    const maxTouch = Number(nav?.maxTouchPoints) || 0;
    if (MOBILE_UA_RE.test(ua) || (platform === 'MacIntel' && maxTouch > 1)) return false;

    const hostRamRaw = env?.hostRamGB ?? g.__ST_HOST_RAM_GB__;
    const hostRamGB = Number(hostRamRaw);
    if (Number.isFinite(hostRamGB) && hostRamGB > 0 && hostRamGB < 8) return false;

    const devMemRaw = env?.deviceMemory ?? nav?.deviceMemory;
    const devMem = Number(devMemRaw);
    if (Number.isFinite(devMem) && devMem > 0 && devMem < 8) return false;

    return true;
}

/**
 * @returns {{ enabled: boolean, workerHits: number, serverFallbacks: number, workerErrors: number, workerReady: boolean, lastBackend: string, lastModel: string }}
 */
export function getTokenWorkerStats() {
    return {
        enabled: shouldEnableTokenWorker() && !_tokWorkerFailed,
        workerHits: _tokWorkerStats.workerHits,
        serverFallbacks: _tokWorkerStats.serverFallbacks,
        workerErrors: _tokWorkerStats.workerErrors,
        workerReady: _tokWorkerReady,
        lastBackend: _tokWorkerStats.lastBackend,
        lastModel: _tokWorkerStats.lastModel,
    };
}

if (typeof globalThis !== 'undefined') {
    globalThis.__ST_V12_TOKEN_WORKER_STATS__ = getTokenWorkerStats;
}

function getTokenWorker() {
    if (_tokWorkerFailed || !shouldEnableTokenWorker()) return null;
    if (_tokWorker) return _tokWorker;
    if (typeof Worker !== 'function') return null;
    try {
        const w = new Worker(TOKEN_WORKER_URL, { type: 'module' });
        w.onmessage = (event) => {
            const msg = event?.data;
            if (!msg || typeof msg !== 'object') return;
            const slot = _tokWorkerPending.get(msg.id);
            if (!slot) return;
            _tokWorkerPending.delete(msg.id);
            clearTimeout(slot.timer);
            if (msg.ok) {
                _tokWorkerReady = true;
                if (msg.backend) _tokWorkerStats.lastBackend = String(msg.backend);
                if (msg.modelKey) _tokWorkerStats.lastModel = String(msg.modelKey);
            }
            slot.resolve(msg);
        };
        w.onerror = () => {
            _tokWorkerStats.workerErrors++;
            _tokWorkerFailed = true;
            for (const slot of _tokWorkerPending.values()) {
                clearTimeout(slot.timer);
                slot.resolve(null);
            }
            _tokWorkerPending.clear();
            try { w.terminate(); } catch {}
            _tokWorker = null;
            _tokWorkerReady = false;
        };
        _tokWorker = w;
        return w;
    } catch {
        _tokWorkerFailed = true;
        return null;
    }
}

async function countBatchInWorker(mode, modelOrTok, items) {
    if (!Array.isArray(items) || items.length === 0) return null;
    const w = getTokenWorker();
    if (!w) return null;
    const id = _tokWorkerSeq++;
    const timeoutMs = _tokWorkerReady ? TOKEN_WORKER_TIMEOUT_MS : TOKEN_WORKER_FIRST_TIMEOUT_MS;
    return await new Promise((resolve) => {
        const timer = setTimeout(() => {
            _tokWorkerPending.delete(id);
            _tokWorkerStats.workerErrors++;
            resolve(null);
        }, timeoutMs);
        _tokWorkerPending.set(id, { resolve, timer });
        try {
            w.postMessage({ id, op: 'count_batch', mode, modelOrTok, items });
        } catch {
            clearTimeout(timer);
            _tokWorkerPending.delete(id);
            _tokWorkerStats.workerErrors++;
            resolve(null);
        }
    });
}

function hashStrPair(s) {
    const str = typeof s === 'string' ? s : String(s ?? '');
    const len = str.length;
    let h1 = (2166136261 ^ len) | 0;
    let h2 = Math.imul(3735928559 ^ len, 2654435761) | 0;
    for (let i = 0; i < len; i++) {
        const c = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 16777619);
        h2 = Math.imul(h2 ^ ((c << 5) ^ i), 2246822519);
    }
    return `${len}:${h1 >>> 0}:${h2 >>> 0}`;
}

/**
 * @param {string} key
 * @returns {number | undefined}
 */
export function getGlobalTokenLru(key) {
    if (!globalTokenLru.has(key)) return undefined;
    const val = globalTokenLru.get(key);
    globalTokenLru.delete(key);
    if (val !== undefined) globalTokenLru.set(key, val);
    return val;
}

/**
 * @param {string} key
 * @param {number} val
 * @returns {void}
 */
export function setGlobalTokenLru(key, val) {
    if (!Number.isFinite(val)) return;
    const maxEntries = getGlobalTokenLruMax();
    if (globalTokenLru.has(key)) {
        globalTokenLru.delete(key);
    }
    while (globalTokenLru.size >= maxEntries && globalTokenLru.size > 0) {
        const oldestKey = globalTokenLru.keys().next().value;
        if (oldestKey === undefined) break;
        globalTokenLru.delete(oldestKey);
    }
    globalTokenLru.set(key, val);
}

/**
 * @param {string} model
 * @param {any} serializedOrObj
 * @returns {number | undefined}
 */
export function getCachedOpenAIMsg(model, serializedOrObj) {
    let str;
    try {
        str = typeof serializedOrObj === 'string' ? serializedOrObj : JSON.stringify(serializedOrObj);
    } catch {
        return undefined;
    }
    if (typeof str !== 'string') str = '';
    return getGlobalTokenLru(`oai:${model}:${hashStrPair(str)}`);
}

async function flushQueue(queueKey) {
    const q = pendingQueues.get(queueKey);
    if (!q) return;
    pendingQueues.delete(queueKey);
    if (q.timer) {
        clearTimeout(q.timer);
        q.timer = null;
    }

    const entries = [...q.entries.entries()];
    if (!entries.length) return;

    for (let offset = 0; offset < entries.length; offset += MAX_CLIENT_BATCH) {
        const chunk = entries.slice(offset, offset + MAX_CLIENT_BATCH);
        const items = chunk.map(([sig, entry], idx) => (
            q.mode === 'openai_messages'
                ? { id: String(idx), message: entry.payload }
                : { id: String(idx), text: entry.payload }
        ));

        let counts = null;
        let remainingItems = items;

        if (shouldEnableTokenWorker() && typeof Worker === 'function') {
            const wRes = await countBatchInWorker(q.mode, q.modelOrTok, items);
            if (wRes && wRes.ok && wRes.counts && typeof wRes.counts === 'object') {
                counts = { ...wRes.counts };
                const unresolvedSet = new Set(Array.isArray(wRes.unsupportedIds) ? wRes.unsupportedIds : []);
                remainingItems = items.filter((it) => unresolvedSet.has(it.id) || typeof counts[it.id] !== 'number');
                _tokWorkerStats.workerHits += (items.length - remainingItems.length);
            }
        }

        if (remainingItems.length > 0) {
            _tokWorkerStats.serverFallbacks += remainingItems.length;
            try {
                const headers = typeof q.getHeadersFn === 'function'
                    ? q.getHeadersFn()
                    : { 'Content-Type': 'application/json' };
                const body = q.mode === 'openai_messages'
                    ? { mode: 'openai_messages', model: q.modelOrTok, items: remainingItems }
                    : { mode: 'text', tokenizer: q.modelOrTok, items: remainingItems };
                const res = await fetch('/api/tokenizers/st-v8-batch-count', {
                    method: 'POST',
                    headers,
                    body: JSON.stringify(body),
                });
                if (res.ok) {
                    const data = await res.json();
                    if (data && data.counts && typeof data.counts === 'object') {
                        counts = counts ? { ...counts, ...data.counts } : data.counts;
                    }
                }
            } catch {}
        }

        const resolveItemsSliced = async () => {
            if (globalThis.__ST_IS_SCROLLING__) {
                if (typeof globalThis.__ST_WAIT_SCROLL_IDLE__ === 'function') {
                    await globalThis.__ST_WAIT_SCROLL_IDLE__(200);
                } else {
                    await yieldToMain();
                }
            }
            let sliceT0 = performance.now();
            for (let idx = 0; idx < chunk.length; idx++) {
                const [sig, entry] = chunk[idx];
                const rawCount = counts ? counts[String(idx)] : undefined;
                if (typeof rawCount === 'number' && Number.isFinite(rawCount)) {
                    setGlobalTokenLru(sig, rawCount);
                    inFlightByKey.delete(sig);
                    for (const r of entry.resolvers) r.resolve(rawCount);
                } else {
                    // Fallback transparently to ST single-item path
                    Promise.resolve()
                        .then(() => entry.fallbackFn())
                        .then((fb) => {
                            const n = Number(fb);
                            if (Number.isFinite(n)) setGlobalTokenLru(sig, n);
                            inFlightByKey.delete(sig);
                            for (const r of entry.resolvers) r.resolve(Number.isFinite(n) ? n : 0);
                        })
                        .catch((err) => {
                            inFlightByKey.delete(sig);
                            for (const r of entry.resolvers) r.reject(err);
                        });
                }
                if (idx + 1 < chunk.length && (globalThis.__ST_IS_SCROLLING__ || (performance.now() - sliceT0) > 4)) {
                    await yieldToMain();
                    sliceT0 = performance.now();
                }
            }
        };
        if (globalThis.__ST_IS_SCROLLING__ || chunk.length > 1) {
            await resolveItemsSliced();
        } else {
            for (let idx = 0; idx < chunk.length; idx++) {
                const [sig, entry] = chunk[idx];
                const rawCount = counts ? counts[String(idx)] : undefined;
                if (typeof rawCount === 'number' && Number.isFinite(rawCount)) {
                    setGlobalTokenLru(sig, rawCount);
                    inFlightByKey.delete(sig);
                    for (const r of entry.resolvers) r.resolve(rawCount);
                } else {
                    Promise.resolve()
                        .then(() => entry.fallbackFn())
                        .then((fb) => {
                            const n = Number(fb);
                            if (Number.isFinite(n)) setGlobalTokenLru(sig, n);
                            inFlightByKey.delete(sig);
                            for (const r of entry.resolvers) r.resolve(Number.isFinite(n) ? n : 0);
                        })
                        .catch((err) => {
                            inFlightByKey.delete(sig);
                            for (const r of entry.resolvers) r.reject(err);
                        });
                }
            }
        }
    }
}

function enqueueCoalescedItem(queueKey, mode, modelOrTok, sig, payload, getHeadersFn, fallbackFn) {
    const lruHit = getGlobalTokenLru(sig);
    if (lruHit !== undefined) return Promise.resolve(lruHit);

    const inflight = inFlightByKey.get(sig);
    if (inflight) return inflight;

    let q = pendingQueues.get(queueKey);
    if (!q) {
        q = {
            mode,
            modelOrTok,
            getHeadersFn,
            entries: new Map(),
            timer: null,
        };
        pendingQueues.set(queueKey, q);
        if (typeof queueMicrotask === 'function') {
            queueMicrotask(() => { void flushQueue(queueKey); });
        } else {
            q.timer = setTimeout(() => { void flushQueue(queueKey); }, COALESCE_WINDOW_MS);
        }
    }

    const promise = new Promise((resolve, reject) => {
        let entry = q.entries.get(sig);
        if (!entry) {
            entry = { payload, fallbackFn, resolvers: [] };
            q.entries.set(sig, entry);
        }
        entry.resolvers.push({ resolve, reject });
    });

    inFlightByKey.set(sig, promise);
    if (q.entries.size >= MAX_CLIENT_BATCH) {
        void flushQueue(queueKey);
    }
    return promise;
}

/**
 * @param {{
 *   messages: any[] | any,
 *   model: string,
 *   full?: boolean,
 *   cacheObject?: Record<string, number> | null,
 *   getStringHashFn?: ((s: string) => string | number) | null,
 *   getHeadersFn?: (() => Record<string, string>) | null,
 *   fallbackSingleFn: (msg: any, model: string) => Promise<number> | number,
 * }} options
 * @returns {Promise<number>}
 */
export async function batchCountOpenAIMessages({
    messages,
    model,
    full = false,
    cacheObject,
    getStringHashFn,
    getHeadersFn,
    fallbackSingleFn,
}) {
    const arr = Array.isArray(messages) ? messages : (messages === null || messages === undefined ? [] : [messages]);
    if (arr.length === 0) return 0;
    if (model === 'claude') full = true;

    const jobs = arr.map((msg) => {
        let serialized;
        try {
            serialized = JSON.stringify(msg);
        } catch {
            serialized = '';
        }
        if (typeof serialized !== 'string') serialized = String(msg ?? '');
        const stHash = typeof getStringHashFn === 'function' ? getStringHashFn(serialized) : hashStrPair(serialized);
        const stCacheKey = `${model}-${stHash}`;
        const localHit = cacheObject && typeof cacheObject[stCacheKey] === 'number' ? cacheObject[stCacheKey] : undefined;
        if (localHit !== undefined) {
            setGlobalTokenLru(`oai:${model}:${hashStrPair(serialized)}`, localHit);
            return Promise.resolve(localHit);
        }

        const globalSig = `oai:${model}:${hashStrPair(serialized)}`;
        const globalHit = getGlobalTokenLru(globalSig);
        if (globalHit !== undefined) {
            if (cacheObject) cacheObject[stCacheKey] = globalHit;
            return Promise.resolve(globalHit);
        }

        return enqueueCoalescedItem(
            `oai:${model}`,
            'openai_messages',
            model,
            globalSig,
            msg,
            getHeadersFn,
            () => fallbackSingleFn(msg, model),
        ).then((cnt) => {
            if (cacheObject && typeof cnt === 'number' && Number.isFinite(cnt)) {
                cacheObject[stCacheKey] = cnt;
            }
            return cnt;
        });
    });

    const resolved = await Promise.all(jobs);
    let tokenCount = 0;
    for (let i = 0; i < resolved.length; i++) {
        tokenCount += Number(resolved[i]) || 0;
    }
    if (!full) tokenCount = Math.max(0, tokenCount - 2);
    return tokenCount;
}

/**
 * @param {{
 *   tokenizerKey: string,
 *   text: unknown,
 *   padding?: number,
 *   cacheObject?: Record<string, number> | null,
 *   stCacheKey: string,
 *   getHeadersFn?: (() => Record<string, string>) | null,
 *   fallbackSingleFn: (text: string) => Promise<number> | number,
 * }} options
 * @returns {Promise<number>}
 */
export async function coalescedCountText({
    tokenizerKey,
    text,
    padding = 0,
    cacheObject,
    stCacheKey,
    getHeadersFn,
    fallbackSingleFn,
}) {
    if (cacheObject && typeof cacheObject[stCacheKey] === 'number') {
        return cacheObject[stCacheKey];
    }

    const safeText = typeof text === 'string' ? text : String(text ?? '');
    const globalSig = `txt:${tokenizerKey}:${hashStrPair(safeText)}`;
    const globalHit = getGlobalTokenLru(globalSig);
    if (globalHit !== undefined) {
        const total = globalHit + padding;
        if (cacheObject) cacheObject[stCacheKey] = total;
        return total;
    }

    const baseCount = await enqueueCoalescedItem(
        `txt:${tokenizerKey}`,
        'text',
        tokenizerKey,
        globalSig,
        safeText,
        getHeadersFn,
        () => fallbackSingleFn(safeText),
    );
    const total = (Number(baseCount) || 0) + padding;
    if (!Number.isFinite(total)) {
        return 0;
    }
    if (cacheObject) cacheObject[stCacheKey] = total;
    return total;
}

/**
 * @param {unknown} endpointUrl
 * @returns {string | null}
 */
export function extractTokenizerKeyFromUrl(endpointUrl) {
    if (typeof endpointUrl !== 'string') return null;
    const m = endpointUrl.match(/\/api\/tokenizers\/([^/]+)\/(?:encode|count)/i);
    if (!m) return null;
    const slug = m[1];
    if (!slug || slug === 'openai' || slug === 'remote') return null;
    return slug;
}

/**
 * @param {{
 *   eventSource?: any,
 *   event_types?: Record<string, any>,
 *   getMainApi?: () => string,
 *   getModel?: () => string,
 *   getTokenizerInfo?: () => string | null | undefined,
 *   getHeadersFn?: (() => Record<string, string>) | null,
 * }} options
 * @returns {void}
 */
export function installTokenPrewarmer({
    eventSource,
    event_types,
    getMainApi,
    getModel,
    getTokenizerInfo,
    getHeadersFn,
}) {
    if (prewarmerInstalled || !eventSource || !event_types) return;
    prewarmerInstalled = true;

    const schedulePrewarm = (delayMs) => {
        if (globalThis.__ST_V8_DISABLE_TOKEN_BATCH__ === true) return;
        if (prewarmTimer) clearTimeout(prewarmTimer);
        prewarmTimer = setTimeout(() => {
            prewarmTimer = null;
            const waitIdleIfScrolling = async () => {
                if (globalThis.__ST_IS_SCROLLING__ && typeof globalThis.__ST_WAIT_SCROLL_IDLE__ === 'function') {
                    await globalThis.__ST_WAIT_SCROLL_IDLE__(1200);
                }
            };
            const run = async () => {
                if (globalThis.__ST_V8_DISABLE_TOKEN_BATCH__ === true) return;
                await waitIdleIfScrolling();
                const ctx = globalThis.SillyTavern?.getContext?.();
                const chatArr = ctx?.chat;
                if (!Array.isArray(chatArr) || chatArr.length === 0) return;

                const mainApi = typeof getMainApi === 'function' ? getMainApi() : ctx?.mainApi;
                const start = Math.max(0, chatArr.length - 20);
                const items = [];
                const seen = new Set();
                let t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
                const maybeYieldLoop = async () => {
                    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
                    if (now - t0 > 4 || globalThis.__ST_IS_SCROLLING__) {
                        if (globalThis.__ST_IS_SCROLLING__ && typeof globalThis.__ST_WAIT_SCROLL_IDLE__ === 'function') {
                            await globalThis.__ST_WAIT_SCROLL_IDLE__(400);
                        } else {
                            await yieldToMain();
                        }
                        t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
                    }
                };

                if (mainApi === 'openai') {
                    const model = typeof getModel === 'function' ? getModel() : 'gpt-3.5-turbo';
                    for (let i = chatArr.length - 1; i >= start; i--) {
                        const mes = chatArr[i]?.mes;
                        if (typeof mes !== 'string' || mes.length === 0) continue;
                        const msg = { content: mes };
                        const serialized = JSON.stringify(msg);
                        const sig = `oai:${model}:${hashStrPair(serialized)}`;
                        if (!seen.has(sig) && getGlobalTokenLru(sig) === undefined) {
                            seen.add(sig);
                            items.push({ id: sig, message: msg });
                        }
                        await maybeYieldLoop();
                    }
                    if (!items.length) return;
                    let remaining = items;
                    if (shouldEnableTokenWorker() && typeof Worker === 'function') {
                        const wRes = await countBatchInWorker('openai_messages', model, items);
                        if (wRes && wRes.ok && wRes.counts) {
                            for (const [sig, val] of Object.entries(wRes.counts)) {
                                if (typeof val === 'number') setGlobalTokenLru(sig, val);
                            }
                            const unresolvedSet = new Set(Array.isArray(wRes.unsupportedIds) ? wRes.unsupportedIds : []);
                            remaining = items.filter((it) => unresolvedSet.has(it.id) || typeof wRes.counts[it.id] !== 'number');
                            _tokWorkerStats.workerHits += (items.length - remaining.length);
                        }
                    }
                    if (!remaining.length) return;
                    _tokWorkerStats.serverFallbacks += remaining.length;
                    const res = await fetch('/api/tokenizers/st-v8-batch-count', {
                        method: 'POST',
                        headers: typeof getHeadersFn === 'function' ? getHeadersFn() : { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ mode: 'openai_messages', model, items: remaining }),
                    });
                    if (!res.ok) return;
                    const data = await res.json();
                    if (data?.counts) {
                        for (const [sig, val] of Object.entries(data.counts)) {
                            if (typeof val === 'number') setGlobalTokenLru(sig, val);
                        }
                    }
                } else if (typeof getTokenizerInfo === 'function') {
                    const tokSlug = getTokenizerInfo();
                    if (!tokSlug) return;
                    for (let i = chatArr.length - 1; i >= start; i--) {
                        const mes = chatArr[i]?.mes;
                        if (typeof mes !== 'string' || mes.length === 0) continue;
                        const sig = `txt:${tokSlug}:${hashStrPair(mes)}`;
                        if (!seen.has(sig) && getGlobalTokenLru(sig) === undefined) {
                            seen.add(sig);
                            items.push({ id: sig, text: mes });
                        }
                        await maybeYieldLoop();
                    }
                    if (!items.length) return;
                    let remaining = items;
                    if (shouldEnableTokenWorker() && typeof Worker === 'function') {
                        const wRes = await countBatchInWorker('text', tokSlug, items);
                        if (wRes && wRes.ok && wRes.counts) {
                            for (const [sig, val] of Object.entries(wRes.counts)) {
                                if (typeof val === 'number') setGlobalTokenLru(sig, val);
                            }
                            const unresolvedSet = new Set(Array.isArray(wRes.unsupportedIds) ? wRes.unsupportedIds : []);
                            remaining = items.filter((it) => unresolvedSet.has(it.id) || typeof wRes.counts[it.id] !== 'number');
                            _tokWorkerStats.workerHits += (items.length - remaining.length);
                        }
                    }
                    if (!remaining.length) return;
                    _tokWorkerStats.serverFallbacks += remaining.length;
                    const res = await fetch('/api/tokenizers/st-v8-batch-count', {
                        method: 'POST',
                        headers: typeof getHeadersFn === 'function' ? getHeadersFn() : { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ mode: 'text', tokenizer: tokSlug, items: remaining }),
                    });
                    if (!res.ok) return;
                    const data = await res.json();
                    if (data?.counts) {
                        for (const [sig, val] of Object.entries(data.counts)) {
                            if (typeof val === 'number') setGlobalTokenLru(sig, val);
                        }
                    }
                }
            };

            const ric = globalThis.requestIdleCallback;
            if (typeof ric === 'function') {
                ric(() => { void run().catch(() => {}); }, { timeout: 2000 });
            } else {
                setTimeout(() => { void run().catch(() => {}); }, 80);
            }
        }, delayMs);
    };

    if (event_types.CHAT_CHANGED) {
        eventSource.on(event_types.CHAT_CHANGED, () => schedulePrewarm(800));
    }
    if (event_types.MESSAGE_RECEIVED) {
        eventSource.on(event_types.MESSAGE_RECEIVED, () => schedulePrewarm(400));
    }
}

/**
 * @returns {void}
 */
export function clearGlobalTokenClientCaches() {
    globalTokenLru.clear();
    inFlightByKey.clear();
    for (const q of pendingQueues.values()) {
        if (q.timer) clearTimeout(q.timer);
    }
    pendingQueues.clear();
    if (_tokWorker) {
        try { _tokWorker.postMessage({ id: _tokWorkerSeq++, op: 'clear' }); } catch {}
    }
}

/**
 * @typedef {{
 *   getItem: (key: string) => Promise<any>,
 *   setItem: (key: string, value: any) => Promise<any>,
 *   removeItem: (key: string) => Promise<any>,
 *   keys?: () => Promise<string[]>,
 * }} TokenCacheStoreLike
 */

/**
 * @param {unknown} val
 * @returns {val is Record<string, any>}
 */
function isPlainRecord(val) {
    return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

/**
 * @param {string} key
 * @returns {boolean}
 */
function isReservedPropKey(key) {
    return key === '__proto__' || key === 'constructor' || key === 'prototype';
}

/**
 * @param {unknown} chatId
 * @returns {string}
 */
function normalizeTokenChatId(chatId) {
    const s = String(chatId ?? 'undefined');
    return isReservedPropKey(s) ? 'undefined' : s;
}

/**
 * @param {{
 *   store: TokenCacheStoreLike,
 *   legacyKey?: string,
 *   indexKey?: string,
 *   shardPrefix?: string,
 *   cache?: Record<string, Record<string, number>>,
 *   targetGlobal?: any,
 * }} options
 */
export function createShardedTokenCacheController({
    store,
    legacyKey = 'tokenCache',
    indexKey = 'tc:__chats__',
    shardPrefix = 'tc:',
    cache = {},
    targetGlobal = globalThis,
}) {
    /** @type {Set<string>} */
    const indexSet = new Set();
    /** @type {Set<string>} */
    const dirtyChatIds = new Set();
    /** @type {Set<string>} */
    const loadedChatIds = new Set();
    /** @type {Map<string, Promise<Record<string, number>>>} */
    const inFlightLoads = new Map();

    let indexLoaded = false;
    let indexPersisted = false;
    let migrated = false;
    /** @type {Promise<{ migrated: boolean, shardCount: number }> | null} */
    let migrationPromise = null;
    /** @type {Promise<{ flushed: string[], indexWritten: boolean }> | null} */
    let flushPromise = null;

    /**
     * @param {string} id
     * @returns {string}
     */
    function shardKey(id) {
        return `${shardPrefix}${id}`;
    }

    async function ensureIndexLoaded() {
        if (indexLoaded) return;
        const raw = await store.getItem(indexKey);
        const list = Array.isArray(raw) ? raw : (isPlainRecord(raw) && Array.isArray(raw.chats) ? raw.chats : null);
        if (list) {
            for (const item of list) {
                if (typeof item === 'string' && !isReservedPropKey(item)) {
                    indexSet.add(item);
                }
            }
            indexPersisted = true;
        }
        indexLoaded = true;
    }

    /**
     * @returns {Promise<{ migrated: boolean, shardCount: number }>}
     */
    async function migrateLegacyOnce() {
        if (migrated) return { migrated: false, shardCount: 0 };
        if (migrationPromise) return await migrationPromise;

        migrationPromise = (async () => {
            await ensureIndexLoaded();
            const legacy = await store.getItem(legacyKey);
            if (!isPlainRecord(legacy)) {
                migrated = true;
                return { migrated: false, shardCount: 0 };
            }

            /** @type {Array<[string, Record<string, any>]>} */
            const chatEntries = [];
            for (const [rawId, shardVal] of Object.entries(legacy)) {
                if (isReservedPropKey(rawId) || !isPlainRecord(shardVal)) continue;
                chatEntries.push([rawId, shardVal]);
            }

            let writtenCount = 0;
            try {
                for (const [chatId, legacyShard] of chatEntries) {
                    const key = shardKey(chatId);
                    const existing = await store.getItem(key);
                    /** @type {Record<string, number>} */
                    const merged = {};
                    for (const [k, v] of Object.entries(legacyShard)) {
                        if (!isReservedPropKey(k) && typeof v === 'number' && Number.isFinite(v)) {
                            merged[k] = v;
                        }
                    }
                    if (isPlainRecord(existing)) {
                        for (const [k, v] of Object.entries(existing)) {
                            if (!isReservedPropKey(k) && typeof v === 'number' && Number.isFinite(v)) {
                                merged[k] = v;
                            }
                        }
                    }
                    await store.setItem(key, merged);
                    indexSet.add(chatId);
                    writtenCount++;
                }

                await store.setItem(indexKey, [...indexSet]);
                indexPersisted = true;
                // Only clear legacy key after every shard and index persisted cleanly.
                await store.removeItem(legacyKey);
                migrated = true;
                return { migrated: true, shardCount: writtenCount };
            } catch (err) {
                if (writtenCount > 0) {
                    try {
                        await store.setItem(indexKey, [...indexSet]);
                        indexPersisted = true;
                    } catch {}
                }
                throw err;
            }
        })();

        try {
            return await migrationPromise;
        } finally {
            migrationPromise = null;
        }
    }

    /**
     * @param {unknown} chatId
     * @param {{ force?: boolean }} [opts]
     * @returns {Promise<Record<string, number>>}
     */
    async function loadActiveChat(chatId, opts = {}) {
        const id = normalizeTokenChatId(chatId);
        const force = Boolean(opts.force);
        if (!force && loadedChatIds.has(id) && isPlainRecord(cache[id])) {
            return cache[id];
        }
        const existingLoad = inFlightLoads.get(id);
        if (existingLoad && !force) return await existingLoad;

        const p = (async () => {
            if (!migrated) {
                try {
                    await migrateLegacyOnce();
                } catch {}
            }

            let diskShard = null;
            try {
                diskShard = await store.getItem(shardKey(id));
            } catch {}

            if (!isPlainRecord(diskShard) && !migrated) {
                try {
                    const legacy = await store.getItem(legacyKey);
                    if (isPlainRecord(legacy) && isPlainRecord(legacy[id])) {
                        diskShard = legacy[id];
                    }
                } catch {}
            }

            if (!isPlainRecord(cache[id])) {
                cache[id] = {};
            }
            const target = cache[id];
            if (force && !dirtyChatIds.has(id)) {
                for (const k of Object.keys(target)) delete target[k];
            }
            if (isPlainRecord(diskShard)) {
                for (const [k, v] of Object.entries(diskShard)) {
                    if (isReservedPropKey(k) || typeof v !== 'number' || !Number.isFinite(v)) continue;
                    if (!Object.prototype.hasOwnProperty.call(target, k)) {
                        target[k] = v;
                    }
                }
            }
            loadedChatIds.add(id);
            return target;
        })();

        inFlightLoads.set(id, p);
        try {
            return await p;
        } finally {
            if (inFlightLoads.get(id) === p) inFlightLoads.delete(id);
        }
    }

    /**
     * @param {unknown} chatId
     * @returns {void}
     */
    function markDirty(chatId) {
        dirtyChatIds.add(normalizeTokenChatId(chatId));
    }

    /**
     * @returns {boolean}
     */
    function hasDirty() {
        return dirtyChatIds.size > 0;
    }

    /**
     * @returns {Promise<{ flushed: string[], indexWritten: boolean }>}
     */
    async function flushDirty() {
        if (flushPromise) {
            await flushPromise;
            if (dirtyChatIds.size === 0) return { flushed: [], indexWritten: false };
        }

        const run = (async () => {
            /** @type {string[]} */
            const flushed = [];
            let indexWritten = false;

            while (dirtyChatIds.size > 0) {
                const batch = [...dirtyChatIds];
                dirtyChatIds.clear();
                await ensureIndexLoaded();

                let indexChanged = !indexPersisted;
                let batchFlushed = 0;

                for (let i = 0; i < batch.length; i++) {
                    const id = batch[i];
                    const pendingLoad = inFlightLoads.get(id);
                    if (pendingLoad) {
                        try {
                            await pendingLoad;
                        } catch {}
                    }
                    const shard = cache[id];
                    if (!isPlainRecord(shard)) continue;
                    try {
                        const locker = targetGlobal?.__ST_MULTITAB_SYNC__?.withWriteLock;
                        if (typeof locker === 'function') {
                            await locker(`token:${id}`, () => store.setItem(shardKey(id), shard));
                        } else {
                            await store.setItem(shardKey(id), shard);
                        }
                    } catch (err) {
                        for (let j = i; j < batch.length; j++) {
                            dirtyChatIds.add(batch[j]);
                        }
                        throw err;
                    }
                    flushed.push(id);
                    batchFlushed++;
                    if (!indexSet.has(id)) {
                        indexSet.add(id);
                        indexChanged = true;
                    }
                }

                if (batchFlushed > 0 && indexChanged) {
                    await store.setItem(indexKey, [...indexSet]);
                    indexPersisted = true;
                    indexWritten = true;
                }
            }

            for (const id of flushed) {
                try {
                    targetGlobal?.__ST_MULTITAB_SYNC__?.broadcast?.({ type: 'token', key: id });
                } catch {}
            }

            return { flushed, indexWritten };
        })();

        flushPromise = run;
        try {
            return await run;
        } finally {
            if (flushPromise === run) flushPromise = null;
        }
    }

    /**
     * @returns {Promise<void>}
     */
    async function resetAll() {
        dirtyChatIds.clear();
        if (migrationPromise) {
            try { await migrationPromise; } catch {}
        }
        if (flushPromise) {
            try { await flushPromise; } catch {}
        }
        dirtyChatIds.clear();
        const pendingLoads = [...inFlightLoads.values()];
        inFlightLoads.clear();
        for (const p of pendingLoads) {
            try { await p; } catch {}
        }

        /** @type {Set<string>} */
        const keysToRemove = new Set();
        for (const id of indexSet) keysToRemove.add(shardKey(id));
        for (const id of Object.keys(cache)) {
            if (!isReservedPropKey(id)) keysToRemove.add(shardKey(id));
        }
        for (const id of loadedChatIds) keysToRemove.add(shardKey(id));

        try {
            const rawIdx = await store.getItem(indexKey);
            const list = Array.isArray(rawIdx) ? rawIdx : (isPlainRecord(rawIdx) && Array.isArray(rawIdx.chats) ? rawIdx.chats : []);
            for (const item of list) {
                if (typeof item === 'string' && !isReservedPropKey(item)) {
                    keysToRemove.add(shardKey(item));
                }
            }
        } catch {}

        if (typeof store.keys === 'function') {
            try {
                const allKeys = await store.keys();
                if (Array.isArray(allKeys)) {
                    for (const k of allKeys) {
                        if (typeof k === 'string' && k.startsWith(shardPrefix) && k !== indexKey) {
                            keysToRemove.add(k);
                        }
                    }
                }
            } catch {}
        }

        for (const k of keysToRemove) {
            await store.removeItem(k);
        }
        await store.removeItem(indexKey);
        await store.removeItem(legacyKey);

        for (const k of Object.keys(cache)) {
            delete cache[k];
        }
        loadedChatIds.clear();
        indexSet.clear();
        indexLoaded = false;
        indexPersisted = false;
        migrated = false;
        try {
            targetGlobal?.__ST_MULTITAB_SYNC__?.broadcast?.({ type: 'token', key: '*' });
        } catch {}
    }

    /**
     * Marks a chat shard stale after a remote tab flushed or reset it (never re-broadcasts).
     * @param {unknown} [chatId]
     * @returns {void}
     */
    function invalidateRemote(chatId) {
        if (!chatId || chatId === '*') {
            indexLoaded = false;
            for (const id of [...loadedChatIds]) {
                if (!dirtyChatIds.has(id)) {
                    loadedChatIds.delete(id);
                    if (Object.prototype.hasOwnProperty.call(cache, id)) delete cache[id];
                }
            }
            return;
        }
        const id = normalizeTokenChatId(chatId);
        loadedChatIds.delete(id);
        if (!dirtyChatIds.has(id) && Object.prototype.hasOwnProperty.call(cache, id)) {
            delete cache[id];
        }
    }

    if (targetGlobal && typeof targetGlobal === 'object') {
        const mt = (targetGlobal.__ST_MULTITAB_SYNC__ ||= {});
        if (!(mt.onToken instanceof Set)) mt.onToken = new Set();
        mt.onToken.add(invalidateRemote);
    }

    /**
     * @returns {string[]}
     */
    function getIndex() {
        return [...indexSet];
    }

    function destroy() {
        try { targetGlobal?.__ST_MULTITAB_SYNC__?.onToken?.delete?.(invalidateRemote); } catch {}
    }

    return {
        loadActiveChat,
        markDirty,
        hasDirty,
        flushDirty,
        resetAll,
        getIndex,
        migrateLegacyOnce,
        invalidateRemote,
        destroy,
    };
}

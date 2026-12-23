// @ts-check
// ST-LagFix v8.0.0 Sidecar (S2 Frontend): Cross-Chat Token LRU + Microtask Batch Coalescer + Idle Pre-Warmer

const GLOBAL_LRU_MAX = 20000;
const COALESCE_WINDOW_MS = 4;
const MAX_CLIENT_BATCH = 250;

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
    if (g.__ST_V12_DISABLE_TOKEN_WORKER__ === true) return false;
    if (g.__ST_V8_DISABLE_TOKEN_BATCH__ === true) return false;
    if (g.__ST_ULTRA_LITE_ACTIVE__ === true) return false;

    const doc = env?.document ?? g.document;
    try {
        if (doc?.documentElement?.classList?.contains?.('st-ultra-lite')) return false;
    } catch {}

    const nav = env?.navigator ?? g.navigator;
    const ua = String(nav?.userAgent || '');
    if (MOBILE_UA_RE.test(ua)) return false;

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
    if (globalTokenLru.has(key)) {
        globalTokenLru.delete(key);
    } else if (globalTokenLru.size >= GLOBAL_LRU_MAX) {
        const oldestKey = globalTokenLru.keys().next().value;
        if (oldestKey !== undefined) globalTokenLru.delete(oldestKey);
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

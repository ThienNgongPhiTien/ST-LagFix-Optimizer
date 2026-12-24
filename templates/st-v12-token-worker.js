// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// ST-LagFix v12.0.0 Sidecar (Trụ A): Browser Worker Tokenizer
// Reuses SillyTavern's own pre-installed tiktoken lite WASM + encoders served
// via the static allowlist route /api/plugins/st-lagfix-server/tokenizer-asset/:assetId.
// Reuses ST's pre-installed tiktoken assets; the pure-math Rust/WASM kernel lives separately in st-lagfix-core.wasm.

/**
 * @typedef {{ get: (key: string) => number | undefined, set: (key: string, val: number) => void, clear: () => void }} FieldTokenCache
 * @typedef {{ backend: 'tiktoken' | 'hf_json' | 'sp_model', modelKey: string, encoding?: string, assetId: string }} WorkerTokenizerSpec
 */

const TOKEN_ASSET_BASE = '/api/plugins/st-lagfix-server/tokenizer-asset';
const CACHE_PREFIX = 'st-lagfix-tok-';
export const TOKEN_CACHE_VERSION = 'v12.3';
const CACHE_NAME = `${CACHE_PREFIX}${TOKEN_CACHE_VERSION}`;
const _prunedCacheNames = new Set();
const FIELD_CACHE_MAX = 4096;
const FIELD_CACHE_MAX_LEN = 2048;

const TEXT_COMPLETION_MODELS = new Set([
    'gpt-3.5-turbo-instruct',
    'gpt-3.5-turbo-instruct-0914',
    'text-davinci-003',
    'text-davinci-002',
    'text-davinci-001',
    'text-curie-001',
    'text-babbage-001',
    'text-ada-001',
    'code-davinci-002',
    'code-davinci-001',
    'code-cushman-002',
    'code-cushman-001',
    'text-davinci-edit-001',
    'code-davinci-edit-001',
    'text-embedding-ada-002',
    'text-similarity-davinci-001',
    'text-similarity-curie-001',
    'text-similarity-babbage-001',
    'text-similarity-ada-001',
    'text-search-davinci-doc-001',
    'text-search-curie-doc-001',
    'text-search-babbage-doc-001',
    'text-search-ada-doc-001',
    'code-search-babbage-code-001',
    'code-search-ada-code-001',
]);

const NON_TIKTOKEN_MODELS = new Set([
    'claude', 'llama3', 'llama-3', 'llama', 'mistral', 'yi',
    'deepseek', 'gemma', 'gemini', 'jamba', 'qwen2',
    'command-r', 'command-a', 'nemo',
]);

const DIRECT_ENCODINGS = new Set([
    'o200k_base', 'cl100k_base', 'p50k_base', 'p50k_edit', 'r50k_base', 'gpt2',
]);

const MODEL_TO_ENCODING = new Map([
    ['o1', 'o200k_base'],
    ['gpt-4o', 'o200k_base'],
    ['gpt-4-32k', 'cl100k_base'],
    ['gpt-4', 'cl100k_base'],
    ['gpt-3.5-turbo-0301', 'cl100k_base'],
    ['gpt-3.5-turbo', 'cl100k_base'],
    ['gpt-3.5-turbo-instruct', 'cl100k_base'],
    ['gpt-3.5-turbo-instruct-0914', 'cl100k_base'],
    ['text-davinci-003', 'p50k_base'],
    ['text-davinci-002', 'p50k_base'],
    ['text-davinci-001', 'r50k_base'],
    ['text-curie-001', 'r50k_base'],
    ['text-babbage-001', 'r50k_base'],
    ['text-ada-001', 'r50k_base'],
    ['code-davinci-002', 'p50k_base'],
    ['code-davinci-001', 'p50k_base'],
    ['code-cushman-002', 'p50k_base'],
    ['code-cushman-001', 'p50k_base'],
    ['text-davinci-edit-001', 'p50k_edit'],
    ['code-davinci-edit-001', 'p50k_edit'],
    ['text-embedding-ada-002', 'cl100k_base'],
    ['text-similarity-davinci-001', 'r50k_base'],
    ['text-similarity-curie-001', 'r50k_base'],
    ['text-similarity-babbage-001', 'r50k_base'],
    ['text-similarity-ada-001', 'r50k_base'],
    ['text-search-davinci-doc-001', 'r50k_base'],
    ['text-search-curie-doc-001', 'r50k_base'],
    ['text-search-babbage-doc-001', 'r50k_base'],
    ['text-search-ada-doc-001', 'r50k_base'],
    ['code-search-babbage-code-001', 'r50k_base'],
    ['code-search-ada-code-001', 'r50k_base'],
    ['gpt2', 'gpt2'],
]);

/**
 * @param {unknown} requestModel
 * @returns {string}
 */
export function resolveStTokenizerModel(requestModel) {
    const m = String(requestModel || '');
    if (m === 'o1' || m.includes('o1-preview') || m.includes('o1-mini') || m.includes('o3-mini')) return 'o1';
    if (m.includes('gpt-5') || /gpt-6(?:\.\d+)?-/.test(m) || m.includes('o3') || m.includes('o4-mini')) return 'o1';
    if (m.includes('gpt-4o') || m.includes('chatgpt-4o-latest')) return 'gpt-4o';
    if (m.includes('gpt-4.1') || m.includes('gpt-4.5')) return 'gpt-4o';
    if (m.includes('gpt-4-32k')) return 'gpt-4-32k';
    if (m.includes('gpt-4')) return 'gpt-4';
    if (m.includes('gpt-3.5-turbo-0301')) return 'gpt-3.5-turbo-0301';
    if (m.includes('gpt-3.5-turbo')) return 'gpt-3.5-turbo';
    if (TEXT_COMPLETION_MODELS.has(m)) return m;
    if (m.includes('claude')) return 'claude';
    if (m.includes('llama3') || m.includes('llama-3')) return 'llama3';
    if (m.includes('llama')) return 'llama';
    if (m.includes('mistral')) return 'mistral';
    if (m.includes('yi')) return 'yi';
    if (m.includes('deepseek')) return 'deepseek';
    if (m.includes('gemma') || m.includes('gemini') || m.includes('learnlm')) return 'gemma';
    if (m.includes('jamba')) return 'jamba';
    if (m.includes('qwen2')) return 'qwen2';
    if (m.includes('command-r')) return 'command-r';
    if (m.includes('command-a')) return 'command-a';
    if (m.includes('nemo')) return 'nemo';
    return 'gpt-3.5-turbo';
}

const HF_JSON_ASSET_MAP = new Map([
    ['claude', 'claude.json'],
    ['llama3', 'llama3.json'],
    ['llama-3', 'llama3.json'],
    ['deepseek', 'deepseek.json'],
    ['qwen2', 'qwen2.json'],
    ['command-r', 'command-r.json'],
    ['command-a', 'command-a.json'],
    ['nemo', 'nemo.json'],
]);

const SP_MODEL_ASSET_MAP = new Map([
    ['gemma', 'gemma.model'],
    ['gemini', 'gemma.model'],
    ['llama', 'llama.model'],
    ['mistral', 'mistral.model'],
    ['yi', 'yi.model'],
    ['jamba', 'jamba.model'],
    ['nerdstash', 'nerdstash.model'],
    ['nerdstash_v2', 'nerdstash_v2.model'],
]);

const WEB_TOK_CHUNK_THRESHOLD = 8192;
const WEB_TOK_CHUNK_TARGET = 3500;

/**
 * @param {unknown} modelOrTok
 * @param {string} [mode]
 * @returns {WorkerTokenizerSpec | null}
 */
export function resolveWorkerTokenizerSpec(modelOrTok, mode = 'openai_messages') {
    const raw = String(modelOrTok || '');
    const tikEnc = resolveTiktokenEncoding(raw, mode);
    if (tikEnc) {
        return { backend: 'tiktoken', modelKey: tikEnc, encoding: tikEnc, assetId: `${tikEnc}.json` };
    }
    const resolved = mode === 'text' ? raw : resolveStTokenizerModel(raw);
    if (HF_JSON_ASSET_MAP.has(resolved)) {
        const modelKey = resolved === 'llama-3' ? 'llama3' : resolved;
        return { backend: 'hf_json', modelKey, assetId: HF_JSON_ASSET_MAP.get(resolved) || `${modelKey}.json` };
    }
    if (SP_MODEL_ASSET_MAP.has(resolved)) {
        const modelKey = resolved === 'gemini' ? 'gemma' : resolved;
        return { backend: 'sp_model', modelKey, assetId: SP_MODEL_ASSET_MAP.get(resolved) || `${modelKey}.model` };
    }
    return null;
}

export function createActiveWebTokenizerSlot() {
    /** @type {{ modelKey: string, backend: string, instance: any, sepLen: number } | null} */
    let active = null;
    /** @type {Promise<any> | null} */
    let loadPromise = null;
    let loadingKey = '';
    let generation = 0;

    /**
     * @param {any} inst
     * @returns {void}
     */
    const disposeInstance = (inst) => {
        if (!inst) return;
        try {
            if (typeof inst.dispose === 'function') inst.dispose();
            else if (typeof inst.free === 'function') inst.free();
        } catch {}
    };

    return {
        getCurrentKey: () => active?.modelKey || '',
        getActive: () => active,
        async acquire(spec, loaderFn) {
            if (!spec || !spec.modelKey) return null;
            if (active && active.modelKey === spec.modelKey) {
                if (loadPromise && loadingKey !== spec.modelKey) {
                    generation++;
                    loadPromise = null;
                    loadingKey = '';
                }
                return active;
            }
            if (loadPromise && loadingKey === spec.modelKey) return loadPromise;

            const myGen = ++generation;
            loadingKey = spec.modelKey;
            const p = (async () => {
                const instance = await loaderFn(spec);
                if (!instance) return null;
                if (myGen !== generation || loadingKey !== spec.modelKey) {
                    disposeInstance(instance);
                    return active && active.modelKey === spec.modelKey ? active : null;
                }
                let sepLen = 1;
                if (spec.backend === 'hf_json') {
                    try { sepLen = instance.encode('\n\n').length; } catch { sepLen = 1; }
                }
                const entry = { modelKey: spec.modelKey, backend: spec.backend, instance, sepLen };
                const prev = active;
                active = entry;
                if (prev && prev.instance !== instance) {
                    disposeInstance(prev.instance);
                }
                return entry;
            })().finally(() => {
                if (loadPromise === p) {
                    loadPromise = null;
                    loadingKey = '';
                }
            });
            loadPromise = p;
            return p;
        },
        clear() {
            generation++;
            loadPromise = null;
            loadingKey = '';
            const prev = active;
            active = null;
            disposeInstance(prev?.instance);
        },
    };
}

function splitChunkedParagraphs(str) {
    if (str.length <= WEB_TOK_CHUNK_THRESHOLD || !str.includes('\n\n')) return null;
    const rawParts = str.split('\n\n');
    if (rawParts.length <= 2) return null;
    const chunks = [];
    let cur = '';
    for (let i = 0; i < rawParts.length; i++) {
        const seg = rawParts[i];
        if (!cur.length) {
            cur = seg;
        } else if (cur.length + 2 + seg.length <= WEB_TOK_CHUNK_TARGET) {
            cur += '\n\n' + seg;
        } else {
            chunks.push(cur);
            cur = seg;
        }
    }
    if (cur.length || chunks.length === 0) chunks.push(cur);
    return chunks.length > 1 ? chunks : null;
}

/**
 * @param {any} tokenizer
 * @param {unknown} str
 * @param {FieldTokenCache | null} [fieldCache]
 * @param {string} [cachePrefix]
 * @param {number} [sepLen]
 * @returns {{ count: number, unsupported?: undefined } | { unsupported: true, count?: undefined }}
 */
export function countWebTextChunkedWorker(tokenizer, str, fieldCache = null, cachePrefix = '', sepLen = 1) {
    if (typeof str !== 'string') return { unsupported: true };
    if (str.length === 0) return { count: 0 };
    const canCacheWhole = fieldCache && str.length <= FIELD_CACHE_MAX_LEN;
    if (canCacheWhole) {
        const hit = fieldCache.get(`${cachePrefix}:${str}`);
        if (hit !== undefined) return { count: hit };
    }
    try {
        const chunks = splitChunkedParagraphs(str);
        if (chunks) {
            let total = 0;
            for (let i = 0; i < chunks.length; i++) {
                if (i > 0) total += sepLen;
                const c = chunks[i];
                if (!c.length) continue;
                const ck = fieldCache && c.length <= FIELD_CACHE_MAX_LEN ? `${cachePrefix}:${c}` : '';
                let ch = ck && fieldCache ? fieldCache.get(ck) : undefined;
                if (ch === undefined) {
                    ch = /** @type {number} */ (tokenizer.encode(c).length);
                    if (ck && fieldCache) fieldCache.set(ck, ch);
                }
                total += ch;
            }
            return { count: total };
        }
        const cnt = tokenizer.encode(str).length;
        if (canCacheWhole) fieldCache.set(`${cachePrefix}:${str}`, cnt);
        return { count: cnt };
    } catch {
        return { unsupported: true };
    }
}

/**
 * @param {any} tokenizer
 * @param {unknown} str
 * @param {FieldTokenCache | null} [fieldCache]
 * @param {string} [cachePrefix]
 * @returns {{ count: number, unsupported?: undefined } | { unsupported: true, count?: undefined }}
 */
export function countSpTextChunkedWorker(tokenizer, str, fieldCache = null, cachePrefix = '') {
    return countWebTextChunkedWorker(tokenizer, str, fieldCache, cachePrefix, 1);
}

/**
 * @param {any} msg
 * @param {any} tokenizer
 * @param {{ isSentencePiece?: boolean, sepLen?: number, fieldCache?: FieldTokenCache | null, cachePrefix?: string }} [options]
 * @returns {{ count: number, unsupported?: undefined } | { unsupported: true, count?: undefined }}
 */
export function countWebOrSpMessageWorker(msg, tokenizer, { isSentencePiece = false, sepLen = 1, fieldCache = null, cachePrefix = '' } = {}) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
        return { unsupported: true };
    }
    const vals = Object.values(msg);
    const joinSep = isSentencePiece ? 1 : sepLen;
    let total = 0;
    let first = true;
    for (let i = 0; i < vals.length; i++) {
        const v = vals[i];
        if (v !== null && v !== undefined && typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') {
            return { unsupported: true };
        }
        const str = String(v ?? '');
        if (!first) total += joinSep;
        first = false;
        if (!str.length) continue;
        const r = isSentencePiece
            ? countSpTextChunkedWorker(tokenizer, str, fieldCache, cachePrefix)
            : countWebTextChunkedWorker(tokenizer, str, fieldCache, cachePrefix, sepLen);
        if (r.unsupported) return { unsupported: true };
        total += r.count ?? 0;
    }
    return { count: total };
}

/**
 * @param {unknown} modelOrTok
 * @param {string} [mode]
 * @returns {string | null}
 */
export function resolveTiktokenEncoding(modelOrTok, mode = 'openai_messages') {
    const raw = String(modelOrTok || '');
    if (mode === 'text') {
        if (DIRECT_ENCODINGS.has(raw)) return raw;
        if (NON_TIKTOKEN_MODELS.has(raw) || raw === 'nerdstash' || raw === 'nerdstash_v2') return null;
        const resolved = MODEL_TO_ENCODING.get(raw);
        if (resolved) return resolved;
        if (raw.includes('gpt-3.5') || raw.includes('gpt-4') || raw.includes('gpt-5') || raw.includes('o1') || raw.includes('o3') || raw.includes('o4-mini')) {
            return MODEL_TO_ENCODING.get(resolveStTokenizerModel(raw)) || null;
        }
        return null;
    }
    const model = resolveStTokenizerModel(raw);
    if (NON_TIKTOKEN_MODELS.has(model)) return null;
    return MODEL_TO_ENCODING.get(model) || null;
}

/**
 * @param {number} [maxEntries]
 * @returns {FieldTokenCache}
 */
export function createFieldTokenCache(maxEntries = FIELD_CACHE_MAX) {
    /** @type {Map<string, number>} */
    const map = new Map();
    return {
        get(key) {
            if (!map.has(key)) return undefined;
            const v = map.get(key);
            map.delete(key);
            if (v !== undefined) map.set(key, v);
            return v;
        },
        set(key, val) {
            if (map.has(key)) {
                map.delete(key);
            } else if (map.size >= maxEntries) {
                const oldest = map.keys().next().value;
                if (oldest !== undefined) map.delete(oldest);
            }
            map.set(key, val);
        },
        clear() {
            map.clear();
        },
    };
}

/**
 * @param {unknown} text
 * @param {any} encoder
 * @returns {{ count: number, unsupported?: undefined } | { unsupported: true, count?: undefined }}
 */
export function countTextWithEncoder(text, encoder) {
    if (typeof text !== 'string') return { unsupported: true };
    if (text.length === 0) return { count: 0 };
    try {
        return { count: encoder.encode(text).length };
    } catch {
        return { unsupported: true };
    }
}

/**
 * @param {any} msg
 * @param {any} encoder
 * @param {{ is0301?: boolean, fieldCache?: FieldTokenCache | null, cachePrefix?: string }} [options]
 * @returns {{ count: number, unsupported?: undefined } | { unsupported: true, count?: undefined }}
 */
export function countOpenAIMessageWithEncoder(msg, encoder, { is0301 = false, fieldCache = null, cachePrefix = '' } = {}) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
        return { unsupported: true };
    }
    const tokensPerName = is0301 ? -1 : 1;
    const tokensPerMessage = is0301 ? 4 : 3;
    const tokensPadding = 3;
    let numTokens = tokensPerMessage;

    const entries = Object.entries(msg);
    for (let i = 0; i < entries.length; i++) {
        const [key, value] = entries[i];
        if (typeof value !== 'string') {
            return { unsupported: true };
        }
        if (value.length > 0) {
            const canCache = fieldCache && value.length <= FIELD_CACHE_MAX_LEN;
            const ck = canCache ? `${cachePrefix}:${value}` : '';
            let fc = canCache ? fieldCache.get(ck) : undefined;
            if (fc === undefined) {
                try {
                    fc = /** @type {number} */ (encoder.encode(value).length);
                } catch {
                    return { unsupported: true };
                }
                if (canCache) fieldCache.set(ck, fc);
            }
            numTokens += fc;
        }
        if (key === 'name') {
            numTokens += tokensPerName;
        }
    }

    numTokens += tokensPadding;
    if (is0301) numTokens += 9;
    return { count: numTokens };
}

function resolveCacheName() {
    try {
        const search = typeof self !== 'undefined' ? self.location?.search : '';
        if (typeof search === 'string' && search) {
            const v = new URLSearchParams(search).get('v');
            const clean = v ? v.replace(/[^a-zA-Z0-9._-]/g, '') : '';
            if (clean) return `${CACHE_NAME}-${clean}`;
        }
    } catch {}
    return CACHE_NAME;
}

async function pruneOldTokenCaches(cachesApi, keepName) {
    if (!cachesApi || typeof cachesApi.keys !== 'function' || typeof cachesApi.delete !== 'function') return;
    if (_prunedCacheNames.has(keepName)) return;
    _prunedCacheNames.add(keepName);
    try {
        const keys = await cachesApi.keys();
        for (const k of keys) {
            if (typeof k === 'string' && k.startsWith(CACHE_PREFIX) && k !== keepName) {
                try { await cachesApi.delete(k); } catch {}
            }
        }
    } catch {}
}

function isCacheEntryExpired(res, nowMs) {
    const cc = res?.headers?.get?.('cache-control') || '';
    if (!cc || /\bimmutable\b/i.test(cc)) return false;
    const m = /\bmax-age=(\d+)\b/i.exec(cc);
    if (!m) return false;
    const dateHdr = res?.headers?.get?.('date') || '';
    const dateMs = dateHdr ? Date.parse(dateHdr) : NaN;
    if (!Number.isFinite(dateMs)) return false;
    return (nowMs - dateMs) > Number(m[1]) * 1000;
}

/**
 * @param {string} assetId
 * @param {{ fetchFn?: typeof fetch, cachesApi?: CacheStorage | null, cacheName?: string, nowFn?: () => number }} [options]
 * @returns {Promise<Response>}
 */
export async function fetchCachedAsset(
    assetId,
    {
        fetchFn = fetch,
        cachesApi = typeof caches !== 'undefined' ? caches : null,
        cacheName = resolveCacheName(),
        nowFn = Date.now,
    } = {},
) {
    const url = `${TOKEN_ASSET_BASE}/${assetId}`;
    /** @type {Cache | null} */
    let cache = null;
    /** @type {Response | null | undefined} */
    let hit = null;
    if (cachesApi && typeof cachesApi.open === 'function') {
        try {
            cache = await cachesApi.open(cacheName);
            void pruneOldTokenCaches(cachesApi, cacheName);
            hit = await cache.match(url);
        } catch {
            cache = null;
            hit = null;
        }
    }

    if (cache && hit && hit.ok) {
        const etag = hit.headers?.get?.('etag') || '';
        const lastMod = hit.headers?.get?.('last-modified') || '';
        const expired = isCacheEntryExpired(hit, nowFn());
        if (etag || lastMod) {
            try {
                /** @type {Record<string, string>} */
                const headers = {};
                if (etag) headers['If-None-Match'] = etag;
                if (lastMod) headers['If-Modified-Since'] = lastMod;
                const net = await fetchFn(url, { cache: 'no-cache', headers });
                if (net.status === 304) return hit;
                if (net.ok) {
                    try { await cache.put(url, net.clone()); } catch {}
                    return net;
                }
            } catch {}
            return hit;
        }
        if (expired) {
            try {
                const net = await fetchFn(url, { cache: 'no-cache' });
                if (net.ok) {
                    try { await cache.put(url, net.clone()); } catch {}
                    return net;
                }
            } catch {}
            return hit;
        }
        return hit;
    }

    const net = await fetchFn(url);
    if (!net.ok) throw new Error(`HTTP ${net.status} loading ${assetId}`);
    if (cache) {
        try { await cache.put(url, net.clone()); } catch {}
    }
    return net;
}

/** @type {Promise<any> | null} */
let bgPromise = null;
/** @type {Promise<any> | null} */
let webTokLibPromise = null;
/** @type {Map<string, Promise<any>>} */
const encoderPromises = new Map();
const workerFieldCache = createFieldTokenCache();
const activeWebTokSlot = createActiveWebTokenizerSlot();

async function ensureWebTokenizersLib() {
    if (webTokLibPromise) return webTokLibPromise;
    webTokLibPromise = (async () => {
        const mod = await import(`${TOKEN_ASSET_BASE}/web-tokenizers.js`);
        const TokenizerCtor = mod?.Tokenizer
            || mod?.default?.Tokenizer
            || globalThis.tokenizers?.Tokenizer
            || (typeof self !== 'undefined' ? self.tokenizers?.Tokenizer : null);
        if (!TokenizerCtor) {
            throw new Error('web-tokenizers module missing Tokenizer export');
        }
        return TokenizerCtor;
    })().catch((err) => {
        webTokLibPromise = null;
        throw err;
    });
    return webTokLibPromise;
}

async function ensureActiveWebTokenizer(spec) {
    return await activeWebTokSlot.acquire(spec, async (s) => {
        const [TokenizerCtor, assetRes] = await Promise.all([
            ensureWebTokenizersLib(),
            fetchCachedAsset(s.assetId),
        ]);
        const bytes = await assetRes.arrayBuffer();
        if (s.backend === 'sp_model') {
            return await TokenizerCtor.fromSentencePiece(bytes);
        }
        return await TokenizerCtor.fromJSON(bytes);
    });
}

async function ensureTiktokenBg() {
    if (bgPromise) return bgPromise;
    bgPromise = (async () => {
        const bg = await import(`${TOKEN_ASSET_BASE}/tiktoken_bg.js`);
        const wasmRes = await fetchCachedAsset('tiktoken_bg.wasm');
        const wasmBytes = await wasmRes.arrayBuffer();
        const instantiated = await WebAssembly.instantiate(wasmBytes, { './tiktoken_bg.js': bg });
        const instance = instantiated?.instance || instantiated;
        bg.__wbg_set_wasm(instance.exports);
        return bg;
    })().catch((err) => {
        bgPromise = null;
        throw err;
    });
    return bgPromise;
}

async function ensureEncoder(encodingName) {
    if (encoderPromises.has(encodingName)) return encoderPromises.get(encodingName);
    const p = (async () => {
        const [bg, jsonRes] = await Promise.all([
            ensureTiktokenBg(),
            fetchCachedAsset(`${encodingName}.json`),
        ]);
        const spec = await jsonRes.json();
        return new bg.Tiktoken(spec.bpe_ranks, spec.special_tokens, spec.pat_str);
    })().catch((err) => {
        encoderPromises.delete(encodingName);
        throw err;
    });
    encoderPromises.set(encodingName, p);
    return p;
}

const isDedicatedWorker = typeof self !== 'undefined'
    && typeof self.postMessage === 'function'
    && typeof window === 'undefined';

if (isDedicatedWorker) {
    self.onmessage = async (event) => {
        const msg = event?.data;
        if (!msg || typeof msg !== 'object') return;
        const { id, op, mode, modelOrTok, items } = msg;

        if (op === 'clear') {
            workerFieldCache.clear();
            activeWebTokSlot.clear();
            if (msg.clearCache === true && typeof caches !== 'undefined' && typeof caches.delete === 'function') {
                try { await caches.delete(resolveCacheName()); } catch {}
            }
            self.postMessage({ id, ok: true });
            return;
        }
        if (op !== 'count_batch' || !Array.isArray(items)) {
            self.postMessage({ id, ok: false, error: 'Unsupported worker operation' });
            return;
        }

        const spec = resolveWorkerTokenizerSpec(modelOrTok, mode);
        if (!spec) {
            self.postMessage({
                id,
                ok: true,
                counts: {},
                unsupportedIds: items.map((it) => String(it?.id ?? '')),
            });
            return;
        }

        try {
            const counts = {};
            const unsupportedIds = [];

            if (spec.backend === 'tiktoken') {
                const encodingName = spec.encoding || spec.modelKey;
                const encoder = await ensureEncoder(encodingName);
                const is0301 = String(modelOrTok || '').includes('gpt-3.5-turbo-0301');

                for (let i = 0; i < items.length; i++) {
                    const it = items[i];
                    if (!it || (typeof it.id !== 'string' && typeof it.id !== 'number')) continue;
                    const itemId = String(it.id);
                    const res = mode === 'text'
                        ? countTextWithEncoder(it.text, encoder)
                        : countOpenAIMessageWithEncoder(it.message, encoder, {
                            is0301,
                            fieldCache: workerFieldCache,
                            cachePrefix: encodingName,
                        });
                    if (res.unsupported) unsupportedIds.push(itemId);
                    else counts[itemId] = res.count;
                }

                self.postMessage({ id, ok: true, counts, unsupportedIds, encoding: encodingName, backend: 'tiktoken', modelKey: spec.modelKey });
                return;
            }

            let entry;
            try {
                entry = await ensureActiveWebTokenizer(spec);
            } catch {
                // Missing optional data/_cache model file (HTTP 404) or transient decode failure falls back cleanly to ST server.
                self.postMessage({
                    id,
                    ok: true,
                    counts: {},
                    unsupportedIds: items.map((it) => String(it?.id ?? '')),
                    backend: spec.backend,
                    modelKey: spec.modelKey,
                });
                return;
            }
            if (!entry?.instance) {
                self.postMessage({
                    id,
                    ok: true,
                    counts: {},
                    unsupportedIds: items.map((it) => String(it?.id ?? '')),
                });
                return;
            }
            const isSp = spec.backend === 'sp_model';
            const prefix = `${spec.backend}:${spec.modelKey}`;
            for (let i = 0; i < items.length; i++) {
                const it = items[i];
                if (!it || (typeof it.id !== 'string' && typeof it.id !== 'number')) continue;
                const itemId = String(it.id);
                const res = mode === 'text'
                    ? (isSp
                        ? countSpTextChunkedWorker(entry.instance, it.text, workerFieldCache, prefix)
                        : countWebTextChunkedWorker(entry.instance, it.text, workerFieldCache, prefix, entry.sepLen))
                    : countWebOrSpMessageWorker(it.message, entry.instance, {
                        isSentencePiece: isSp,
                        sepLen: entry.sepLen,
                        fieldCache: workerFieldCache,
                        cachePrefix: prefix,
                    });
                if (res.unsupported) unsupportedIds.push(itemId);
                else counts[itemId] = res.count;
            }

            self.postMessage({ id, ok: true, counts, unsupportedIds, backend: spec.backend, modelKey: spec.modelKey });
        } catch (err) {
            self.postMessage({
                id,
                ok: false,
                error: err?.message || 'Worker tokenizer failed',
                unsupportedIds: items.map((it) => String(it?.id ?? '')),
            });
        }
    };
}

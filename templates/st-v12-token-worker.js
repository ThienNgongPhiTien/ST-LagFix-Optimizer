// ST-LagFix v12.0.0 Sidecar (Trụ A): Browser Worker Tokenizer
// Reuses SillyTavern's own pre-installed tiktoken lite WASM + encoders served
// via the static allowlist route /api/plugins/st-lagfix-server/tokenizer-asset/:assetId.
// Zero .wasm binaries are shipped in this repository or release archive.

const TOKEN_ASSET_BASE = '/api/plugins/st-lagfix-server/tokenizer-asset';
const CACHE_NAME = 'st-lagfix-tok-v12';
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

export function createFieldTokenCache(maxEntries = FIELD_CACHE_MAX) {
    const map = new Map();
    return {
        get(key) {
            if (!map.has(key)) return undefined;
            const v = map.get(key);
            map.delete(key);
            map.set(key, v);
            return v;
        },
        set(key, val) {
            if (map.has(key)) {
                map.delete(key);
            } else if (map.size >= maxEntries) {
                map.delete(map.keys().next().value);
            }
            map.set(key, val);
        },
        clear() {
            map.clear();
        },
    };
}

export function countTextWithEncoder(text, encoder) {
    if (typeof text !== 'string') return { unsupported: true };
    if (text.length === 0) return { count: 0 };
    try {
        return { count: encoder.encode(text).length };
    } catch {
        return { unsupported: true };
    }
}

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
                    fc = encoder.encode(value).length;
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

async function fetchCachedAsset(assetId) {
    const url = `${TOKEN_ASSET_BASE}/${assetId}`;
    if (typeof caches !== 'undefined' && caches && typeof caches.open === 'function') {
        try {
            const cache = await caches.open(CACHE_NAME);
            const hit = await cache.match(url);
            if (hit && hit.ok) return hit;
            const net = await fetch(url);
            if (!net.ok) throw new Error(`HTTP ${net.status} loading ${assetId}`);
            try { await cache.put(url, net.clone()); } catch {}
            return net;
        } catch {
            // fall through to direct fetch when Cache Storage is blocked
        }
    }
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} loading ${assetId}`);
    return res;
}

let bgPromise = null;
const encoderPromises = new Map();
const workerFieldCache = createFieldTokenCache();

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
            self.postMessage({ id, ok: true });
            return;
        }
        if (op !== 'count_batch' || !Array.isArray(items)) {
            self.postMessage({ id, ok: false, error: 'Unsupported worker operation' });
            return;
        }

        const encodingName = resolveTiktokenEncoding(modelOrTok, mode);
        if (!encodingName) {
            self.postMessage({
                id,
                ok: true,
                counts: {},
                unsupportedIds: items.map((it) => String(it?.id ?? '')),
            });
            return;
        }

        try {
            const encoder = await ensureEncoder(encodingName);
            const is0301 = String(modelOrTok || '').includes('gpt-3.5-turbo-0301');
            const counts = {};
            const unsupportedIds = [];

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
                if (res.unsupported) {
                    unsupportedIds.push(itemId);
                } else {
                    counts[itemId] = res.count;
                }
            }

            self.postMessage({ id, ok: true, counts, unsupportedIds, encoding: encodingName });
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

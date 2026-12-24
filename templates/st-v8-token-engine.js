// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// ST-LagFix v8.0.0 Sidecar (S2 Backend): Batched Token Counting Route (/api/tokenizers/st-v8-batch-count)

import crypto from 'node:crypto';

const MAX_BATCH_ITEMS = 500;
const _hasFastHash = typeof crypto.hash === 'function';

/**
 * @param {string} str
 * @returns {string}
 */
function fastSha256(str) {
    return _hasFastHash
        ? crypto.hash('sha256', str, 'base64url')
        : crypto.createHash('sha256').update(str).digest('base64url');
}

/**
 * @param {any} value
 * @returns {string}
 */
function extractMultimodalText(value) {
    if (typeof value === 'string') return value;
    if (!Array.isArray(value)) return '';
    const parts = [];
    for (let i = 0; i < value.length; i++) {
        const part = value[i];
        if (typeof part === 'string') {
            if (part) parts.push(part);
        } else if (part && typeof part === 'object') {
            if (typeof part.text === 'string' && part.text) {
                parts.push(part.text);
            } else if (part.type === 'input_text' && typeof part.content === 'string' && part.content) {
                parts.push(part.content);
            }
        }
    }
    return parts.join('\n');
}

/**
 * @param {any} msg
 * @returns {any}
 */
function normalizeMessageForTokenCount(msg) {
    if (!msg || typeof msg !== 'object') return msg;
    if (!Array.isArray(msg.content)) return msg;
    return { ...msg, content: extractMultimodalText(msg.content) };
}

/**
 * @param {any} deps
 * @param {string} modelQuery
 * @returns {(msg: any) => Promise<{ count: number, cached: boolean }>}
 */
function createOpenAIMessageCounter(deps, modelQuery) {
    const model = deps.getTokenizerModel(modelQuery);
    const is0301 = modelQuery.includes('gpt-3.5-turbo-0301');
    const cachePrefix = 'oai:' + (is0301 ? 'gpt35-0301' : model);

    const webMap = {
        claude: deps.tokenizers.claude,
        llama3: deps.tokenizers.llama3,
        'llama-3': deps.tokenizers.llama3,
        qwen2: deps.tokenizers.qwen2,
        'command-r': deps.tokenizers.commandR,
        'command-a': deps.tokenizers.commandA,
        nemo: deps.tokenizers.nemo,
        deepseek: deps.tokenizers.deepseek,
    };
    const spMap = {
        llama: deps.tokenizers.llama,
        mistral: deps.tokenizers.mistral,
        yi: deps.tokenizers.yi,
        gemma: deps.tokenizers.gemma,
        gemini: deps.tokenizers.gemma,
        jamba: deps.tokenizers.jamba,
    };

    return async function countSingleMessage(msg) {
        const normalizedMsg = normalizeMessageForTokenCount(msg);
        const payload = [normalizedMsg];
        const cacheKey = deps.makeTokenCacheKey(cachePrefix, payload);
        const hit = deps.getTokenCache(cacheKey);
        if (hit !== undefined) return { count: hit, cached: true };

        let numTokens = 0;
        if (webMap[model]) {
            const inst = await webMap[model].get();
            if (!inst) throw new Error(`Failed to load web tokenizer for ${model}`);
            numTokens = deps.countWebTokenizerTokens(inst, payload);
        } else if (spMap[model]) {
            numTokens = await deps.countSentencepieceArrayTokens(spMap[model], payload);
        } else {
            const tokensPerName = is0301 ? -1 : 1;
            const tokensPerMessage = is0301 ? 4 : 3;
            const tokensPadding = 3;
            const tokenizer = deps.getTiktokenTokenizer(model);

            numTokens += tokensPerMessage;
            for (const [key, value] of Object.entries(msg || {})) {
                if (typeof value === 'string') {
                    if (value.length > 0) {
                        const fk = deps.makeTokenCacheKey('tik:' + model, value);
                        let fc = deps.getTokenCache(fk);
                        if (fc === undefined) {
                            fc = tokenizer.encode(value).length;
                            deps.setTokenCache(fk, fc);
                        }
                        numTokens += fc;
                    }
                } else {
                    const extracted = extractMultimodalText(value);
                    if (extracted.length > 0) {
                        const fk = deps.makeTokenCacheKey('tik:' + model, extracted);
                        let fc = deps.getTokenCache(fk);
                        if (fc === undefined) {
                            fc = tokenizer.encode(extracted).length;
                            deps.setTokenCache(fk, fc);
                        }
                        numTokens += fc;
                    }
                }
                if (key === 'name') {
                    numTokens += tokensPerName;
                }
            }
            numTokens += tokensPadding;
            if (is0301) numTokens += 9;
        }

        if (Number.isFinite(numTokens)) {
            deps.setTokenCache(cacheKey, numTokens);
        }
        return { count: numTokens, cached: false };
    };
}

/**
 * @param {any} deps
 * @param {string} tokKey
 * @returns {(str: string) => Promise<{ count: number, cached: boolean }>}
 */
function createTextTokenizerCounter(deps, tokKey) {
    const spByKey = {
        llama: deps.tokenizers.llama,
        nerdstash: deps.tokenizers.nerd,
        nerdstash_v2: deps.tokenizers.nerdV2,
        mistral: deps.tokenizers.mistral,
        yi: deps.tokenizers.yi,
        gemma: deps.tokenizers.gemma,
        jamba: deps.tokenizers.jamba,
    };
    const webByKey = {
        claude: deps.tokenizers.claude,
        llama3: deps.tokenizers.llama3,
        qwen2: deps.tokenizers.qwen2,
        'command-r': deps.tokenizers.commandR,
        'command-a': deps.tokenizers.commandA,
        nemo: deps.tokenizers.nemo,
        deepseek: deps.tokenizers.deepseek,
    };

    return async function countText(str) {
        if (typeof str !== 'string' || str.length === 0) {
            return { count: 0, cached: true };
        }
        if (spByKey[tokKey]) {
            const spTok = spByKey[tokKey];
            const spId = deps.getSpTokenizerId(spTok);
            const wholeKey = deps.makeTokenCacheKey(String(spId), str);
            const hit = deps.getTokenCache(wholeKey);
            if (hit !== undefined) return { count: hit, cached: true };
            const count = await deps.countSpTextChunked(spTok, spId, str);
            return { count, cached: false };
        }
        if (webByKey[tokKey]) {
            const wt = webByKey[tokKey];
            const inst = await wt.get();
            if (!inst) throw new Error(`Failed to load web tokenizer for ${tokKey}`);
            const wtId = deps.getSpTokenizerId(inst);
            const wholeKey = deps.makeTokenCacheKey('wt:' + wtId, str);
            const hit = deps.getTokenCache(wholeKey);
            if (hit !== undefined) return { count: hit, cached: true };
            const count = deps.countWebTextChunked(inst, wtId, str);
            return { count, cached: false };
        }
        const modelId = tokKey || 'gpt2';
        const fk = deps.makeTokenCacheKey('tik:' + modelId, str);
        const hit = deps.getTokenCache(fk);
        if (hit !== undefined) return { count: hit, cached: true };
        const tokenizer = deps.getTiktokenTokenizer(modelId);
        const count = tokenizer.encode(str).length;
        deps.setTokenCache(fk, count);
        return { count, cached: false };
    };
}

/**
 * @param {any} body
 * @param {any} deps
 * @returns {Promise<{ status: number, payload: Record<string, any> }>}
 */
export async function processTokenBatchRequest(body, deps) {
    if (!body || !Array.isArray(body.items)) {
        return { status: 400, payload: { error: 'Invalid batch payload: items array required' } };
    }
    if (body.items.length > MAX_BATCH_ITEMS) {
        return { status: 400, payload: { error: `Batch exceeds limit (${MAX_BATCH_ITEMS})` } };
    }

    const mode = body.mode === 'text' ? 'text' : 'openai_messages';
    const items = body.items;
    /** @type {Record<string, number>} */
    const counts = {};
    let cacheHits = 0;
    let computed = 0;

    /** @type {Map<string, number>} */
    const dedup = new Map();
    const countOne = mode === 'openai_messages'
        ? createOpenAIMessageCounter(deps, String(body.model || ''))
        : createTextTokenizerCounter(deps, String(body.tokenizer || 'gpt2'));

    for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (!it || (typeof it.id !== 'string' && typeof it.id !== 'number')) continue;
        const idStr = String(it.id);

        if (mode === 'openai_messages') {
            const msg = it.message && typeof it.message === 'object' ? it.message : { content: String(it.text ?? '') };
            const serialized = JSON.stringify(msg);
            const dKey = `${serialized.length}:${fastSha256(serialized)}`;
            if (dedup.has(dKey)) {
                counts[idStr] = /** @type {number} */ (dedup.get(dKey));
                cacheHits++;
                continue;
            }
            let val;
            try {
                const res = await countOne(msg);
                val = res.count;
                if (res.cached) cacheHits++;
                else computed++;
            } catch {
                val = deps.guesstimate(JSON.stringify(normalizeMessageForTokenCount(msg)));
                computed++;
            }
            dedup.set(dKey, val);
            counts[idStr] = val;
        } else {
            const text = typeof it.text === 'string' ? it.text : '';
            const dKey = `${text.length}:${fastSha256(text)}`;
            if (dedup.has(dKey)) {
                counts[idStr] = /** @type {number} */ (dedup.get(dKey));
                cacheHits++;
                continue;
            }
            let val;
            try {
                const res = await countOne(text);
                val = res.count;
                if (res.cached) cacheHits++;
                else computed++;
            } catch {
                val = deps.guesstimate(text);
                computed++;
            }
            dedup.set(dKey, val);
            counts[idStr] = val;
        }
    }

    return {
        status: 200,
        payload: { counts, cacheHits, computed },
    };
}

/**
 * @param {any} router
 * @param {any} deps
 * @returns {void}
 */
export function registerV8TokenBatchRoute(router, deps) {
    if (!router || typeof router.post !== 'function') return;
    router.post('/st-v8-batch-count', async function (req, res) {
        try {
            const result = await processTokenBatchRequest(req.body, deps);
            return res.status(result.status).send(result.payload);
        } catch (error) {
            console.error('[ST-LagFix v8 token batch]', error);
            return res.status(500).send({ error: error?.message || 'Batch token count error' });
        }
    });
}

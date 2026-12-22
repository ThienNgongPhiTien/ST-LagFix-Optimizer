import fs from 'node:fs';
import path from 'node:path';
import { patchJsFile } from '../patch-primitives.mjs';
import { isCoreHookApplied } from '../core-patch-specs.mjs';
import { applyAnchorReplacements } from '../structural-patcher.mjs';

export async function applyTokenizerCachePatch(ctx) {
    const { stPath, selected, backup, results, incompatibleFiles } = ctx;
    if (selected.has('patch_tokenizer_cache')) {
        const tokPath = path.join(stPath, 'src/endpoints/tokenizers.js');
        const r = await patchJsFile(backup, tokPath, (src) => {
            if (isCoreHookApplied('patch_tokenizer_cache', 'src/endpoints/tokenizers.js', src)) {
                return { status: 'already_applied' };
            }
            const countRouteIdx = src.indexOf("router.post('/openai/count'");
            if (countRouteIdx === -1) return { status: 'incompatible' };
            const modelLine = '        const model = getTokenizerModel(queryModel);';
            const modelLineIdx = src.indexOf(modelLine, countRouteIdx);
            if (modelLineIdx === -1) return { status: 'incompatible' };

            let out = src;
            // 1. Add node:crypto & node:os imports if missing
            if (!out.includes("from 'node:crypto'") && !out.includes('from "node:crypto"')) {
                const firstImport = "import fs from 'node:fs';";
                if (out.includes(firstImport)) {
                    out = out.replace(firstImport, `${firstImport}\nimport crypto from 'node:crypto';`);
                } else {
                    out = `import crypto from 'node:crypto';\n${out}`;
                }
            }
            if (!out.includes("from 'node:os'") && !out.includes('from "node:os"')) {
                const firstImport = "import fs from 'node:fs';";
                if (out.includes(firstImport)) {
                    out = out.replace(firstImport, `${firstImport}\nimport os from 'node:os';`);
                } else {
                    out = `import os from 'node:os';\n${out}`;
                }
            }

            const liveTokBlock = `const tokenCountLruCache = new Map();\nconst tokenCountInFlight = new Map();\nconst _stHasFastHash = typeof crypto.hash === 'function';\nlet tokCacheHits = 0;\nlet tokCacheMisses = 0;\nfunction _stGetTokSavedCfg() {\n    if (globalThis.__ST_SERVER_RAM_CFG__ !== undefined) return globalThis.__ST_SERVER_RAM_CFG__;\n    try {\n        const p = path.join(process.cwd(), 'st-server-ram.json');\n        globalThis.__ST_SERVER_RAM_CFG__ = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;\n    } catch {\n        globalThis.__ST_SERVER_RAM_CFG__ = null;\n    }\n    return globalThis.__ST_SERVER_RAM_CFG__;\n}\nfunction _calcTokLruMax(mb) {\n    if (process.platform === 'android') return Math.max(3000, Math.min(16000, Math.round(mb * 4)));\n    return Math.max(4000, Math.min(100000, Math.round(mb * 6)));\n}\nlet tokenCountLruMax = (() => {\n    const cfg = _stGetTokSavedCfg();\n    const _tokMax = process.platform === 'android' ? 20000 : 100000;\n    if (cfg?.mode === 'custom' && Number.isFinite(Number(cfg.caches?.tokenizersMax))) {\n        return Math.max(0, Math.min(_tokMax, Math.round(Number(cfg.caches.tokenizersMax))));\n    }\n    return _calcTokLruMax(Number(process.env.ST_SERVER_RAM_BUDGET_MB) || Math.round((os.totalmem() / 1048576) * 0.25));\n})();\n(globalThis.__ST_SERVER_RAM_BUS__ ||= { caches: {} }).caches.tokenizers = {\n    getStats: () => ({\n        entries: tokenCountLruCache.size,\n        maxEntries: tokenCountLruMax,\n        usedBytes: tokenCountLruCache.size * 180,\n        hits: tokCacheHits,\n        misses: tokCacheMisses,\n    }),\n    setBudgetMB: (mb) => {\n        tokenCountLruMax = _calcTokLruMax(mb);\n        while (tokenCountLruCache.size > tokenCountLruMax) {\n            tokenCountLruCache.delete(tokenCountLruCache.keys().next().value);\n        }\n    },\n    setDirectCap: (entries) => {\n        const _tokMax = process.platform === 'android' ? 20000 : 100000;\n        tokenCountLruMax = Math.max(0, Math.min(_tokMax, Math.round(Number(entries) || 0)));\n        if (tokenCountLruMax <= 0) {\n            tokenCountLruCache.clear();\n            return;\n        }\n        while (tokenCountLruCache.size > tokenCountLruMax) {\n            tokenCountLruCache.delete(tokenCountLruCache.keys().next().value);\n        }\n    },\n    clear: () => {\n        tokenCountLruCache.clear();\n        tokCacheHits = 0;\n        tokCacheMisses = 0;\n    },\n};\nconst spTokenizerIds = new WeakMap();\nlet spTokenizerSeq = 1;\nfunction getSpTokenizerId(tok) {\n    if (!tok || typeof tok !== 'object') return 0;\n    let id = spTokenizerIds.get(tok);\n    if (!id) { id = spTokenizerSeq++; spTokenizerIds.set(tok, id); }\n    return id;\n}\nfunction makeTokenCacheKey(prefix, payload) {\n    const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);\n    const digest = _stHasFastHash\n        ? crypto.hash('sha256', raw, 'base64url')\n        : crypto.createHash('sha256').update(raw).digest('base64url');\n    return prefix + ':' + raw.length + ':' + digest;\n}\nfunction getTokenCache(key) {\n    if (tokenCountLruMax <= 0) return undefined;\n    if (!tokenCountLruCache.has(key)) {\n        tokCacheMisses++;\n        return undefined;\n    }\n    tokCacheHits++;\n    const val = tokenCountLruCache.get(key);\n    tokenCountLruCache.delete(key);\n    tokenCountLruCache.set(key, val);\n    return val;\n}\nfunction setTokenCache(key, val) {\n    if (tokenCountLruMax <= 0) return;\n    while (tokenCountLruCache.size >= tokenCountLruMax && tokenCountLruCache.size > 0) {\n        tokenCountLruCache.delete(tokenCountLruCache.keys().next().value);\n    }\n    tokenCountLruCache.set(key, val);\n}`;

            const chunkHelperCode = `const _stSpSepCache = new WeakMap();\nasync function countSpTextChunked(tokenizer, spId, str) {\n    if (!str || !str.length) return 0;\n    const wholeKey = makeTokenCacheKey('sp' + spId, str);\n    const wholeHit = getTokenCache(wholeKey);\n    if (wholeHit !== undefined) return wholeHit;\n    let spSepLen = _stSpSepCache.get(tokenizer);\n    if (spSepLen === undefined) {\n        try {\n            const sr = await countSentencepieceTokens(tokenizer, '\\n\\n');\n            spSepLen = Number.isFinite(sr?.count) && sr.count > 0 ? sr.count : 1;\n        } catch {\n            spSepLen = 1;\n        }\n        _stSpSepCache.set(tokenizer, spSepLen);\n    }\n    if (str.length > 8192 && str.includes('\\n\\n')) {\n        const rawParts = str.split('\\n\\n');\n        if (rawParts.length > 2) {\n            const chunks = [];\n            let cur = '';\n            for (let i = 0; i < rawParts.length; i++) {\n                const seg = rawParts[i];\n                if (!cur.length) {\n                    cur = seg;\n                } else if (cur.length + 2 + seg.length <= 3500) {\n                    cur += '\\n\\n' + seg;\n                } else {\n                    chunks.push(cur);\n                    cur = seg;\n                }\n            }\n            if (cur.length || chunks.length === 0) chunks.push(cur);\n            if (chunks.length > 1) {\n                let total = 0;\n                for (let i = 0; i < chunks.length; i++) {\n                    if (i > 0) total += spSepLen;\n                    const c = chunks[i];\n                    if (!c.length) continue;\n                    const ck = makeTokenCacheKey('sp' + spId, c);\n                    const ch = getTokenCache(ck);\n                    if (ch !== undefined) {\n                        total += ch;\n                    } else {\n                        const cr = await countSentencepieceTokens(tokenizer, c);\n                        setTokenCache(ck, cr.count);\n                        total += cr.count;\n                    }\n                }\n                setTokenCache(wholeKey, total);\n                return total;\n            }\n        }\n    }\n    const r = await countSentencepieceTokens(tokenizer, str);\n    setTokenCache(wholeKey, r.count);\n    return r.count;\n}`;

            // 2. Add or upgrade LRU + In-Flight + Live Bus + Chunk helpers
            if (!out.includes('const tokenCountLruCache = new Map()')) {
                const cacheAnchor = 'const tokenizersCache = {};';
                const lruHelper = `${cacheAnchor}\n\n${liveTokBlock}\n${chunkHelperCode}`;
                if (!out.includes(cacheAnchor)) return { status: 'incompatible' };
                out = out.replace(cacheAnchor, lruHelper);
            } else {
                if (!out.includes('Math.round(mb * 4)') || !out.includes('_stHasFastHash')) {
                    const sIdx = out.indexOf('const tokenCountLruCache = new Map();');
                    const nextAnchor = out.includes('async function countSpTextChunked(')
                        ? 'async function countSpTextChunked('
                        : '/**';
                    const eIdx = out.indexOf(nextAnchor, sIdx);
                    if (sIdx >= 0 && eIdx > sIdx) {
                        out = out.slice(0, sIdx) + liveTokBlock + '\n' + out.slice(eIdx);
                    }
                }
                if (!out.includes('async function countSpTextChunked(')) {
                    const setCacheEnd = `    tokenCountLruCache.set(key, val);\n}`;
                    if (!out.includes(setCacheEnd)) return { status: 'incompatible' };
                    out = out.replace(setCacheEnd, `${setCacheEnd}\n${chunkHelperCode}`);
                }
            }

            // 3. Wrap /openai/count response with SHA-256 LRU + in-flight request coalescing
            const inFlightBlock = `        const _inFlight = tokenCountInFlight.get(_tokCacheKey);\n        if (_inFlight) {\n            const _sharedTok = await _inFlight;\n            if (typeof _sharedTok === 'number') {\n                return res.send({ 'token_count': _sharedTok });\n            }\n        }\n        let _resolveInFlight;\n        const _inFlightPromise = new Promise((resolve) => { _resolveInFlight = resolve; });\n        tokenCountInFlight.set(_tokCacheKey, _inFlightPromise);\n        let _inFlightDone = false;\n        const _finishInFlight = (val) => {\n            if (_inFlightDone) return;\n            _inFlightDone = true;\n            tokenCountInFlight.delete(_tokCacheKey);\n            _resolveInFlight(val);\n        };\n        res.once('close', () => _finishInFlight(undefined));\n        const _origSend = res.send.bind(res);\n        res.send = (body) => {\n            if (body && typeof body.token_count === 'number' && Number.isFinite(body.token_count)) {\n                setTokenCache(_tokCacheKey, body.token_count);\n                _finishInFlight(body.token_count);\n            } else {\n                _finishInFlight(undefined);\n            }\n            return _origSend(body);\n        };`;

            if (!out.includes('tokenCountInFlight.get(_tokCacheKey)')) {
                const oldSendWrap = `        const _origSend = res.send.bind(res);\n        res.send = (body) => {\n            if (body && typeof body.token_count === 'number' && Number.isFinite(body.token_count)) {\n                setTokenCache(_tokCacheKey, body.token_count);\n            }\n            return _origSend(body);\n        };`;
                if (out.includes(oldSendWrap)) {
                    out = out.replace(oldSendWrap, inFlightBlock);
                } else {
                    const routeStart = out.indexOf("router.post('/openai/count'");
                    const mPos = out.indexOf(modelLine, routeStart);
                    if (mPos === -1) return { status: 'incompatible' };
                    const cacheGuard = `${modelLine}\n\n        const _tokCacheKey = makeTokenCacheKey('oai:' + (queryModel.includes('gpt-3.5-turbo-0301') ? 'gpt35-0301' : model), req.body);\n        const _cachedTok = getTokenCache(_tokCacheKey);\n        if (_cachedTok !== undefined) {\n            return res.send({ 'token_count': _cachedTok });\n        }\n${inFlightBlock}`;
                    out = out.slice(0, mPos) + cacheGuard + out.slice(mPos + modelLine.length);
                }
            }

            // 4. Upgrade countSentencepieceArrayTokens to use per-item + \n\n chunk-level SentencePiece cache
            const oldSpArr = `async function countSentencepieceArrayTokens(tokenizer, array) {\n    const jsonBody = array.flatMap(x => Object.values(x)).join('\\n\\n');\n    const result = await countSentencepieceTokens(tokenizer, jsonBody);\n    const num_tokens = result.count;\n    return num_tokens;\n}`;
            const prevSpArr = `async function countSentencepieceArrayTokens(tokenizer, array) {\n    if (Array.isArray(array) && array.length > 1) {\n        const spId = getSpTokenizerId(tokenizer);\n        let total = 0;\n        let first = true;\n        for (const item of array) {\n            const parts = item && typeof item === 'object' ? Object.values(item) : [item];\n            for (const val of parts) {\n                const str = String(val ?? '');\n                if (!first) total += 1;\n                first = false;\n                if (!str.length) continue;\n                const k = makeTokenCacheKey('sp' + spId, str);\n                const hit = getTokenCache(k);\n                if (hit !== undefined) {\n                    total += hit;\n                } else {\n                    const r = await countSentencepieceTokens(tokenizer, str);\n                    setTokenCache(k, r.count);\n                    total += r.count;\n                }\n            }\n        }\n        return total;\n    }\n    const jsonBody = array.flatMap(x => Object.values(x)).join('\\n\\n');\n    const result = await countSentencepieceTokens(tokenizer, jsonBody);\n    return result.count;\n}`;
            const newSpArr = `async function countSentencepieceArrayTokens(tokenizer, array) {\n    if (Array.isArray(array) && array.length > 0) {\n        const spId = getSpTokenizerId(tokenizer);\n        let total = 0;\n        let first = true;\n        for (const item of array) {\n            const parts = item && typeof item === 'object' ? Object.values(item) : [item];\n            for (const val of parts) {\n                const str = String(val ?? '');\n                if (!first) total += 1;\n                first = false;\n                if (!str.length) continue;\n                total += await countSpTextChunked(tokenizer, spId, str);\n            }\n        }\n        return total;\n    }\n    const jsonBody = array.flatMap(x => Object.values(x)).join('\\n\\n');\n    const result = await countSentencepieceTokens(tokenizer, jsonBody);\n    return result.count;\n}`;
            if (out.includes(prevSpArr)) {
                out = out.replace(prevSpArr, newSpArr);
            } else if (out.includes(oldSpArr)) {
                out = out.replace(oldSpArr, newSpArr);
            } else {
                const patchedSp = applyAnchorReplacements(out, [[oldSpArr, () => newSpArr]]);
                if (patchedSp) out = patchedSp;
            }

            // 5. v5.2.0 _stWebTokChunkV52: add countWebTextChunked + wire countWebTokenizerTokens
            if (!out.includes('_stWebTokSepCache')) {
                const webChunkHelper = `// [ST-LagFix v5.2.0] _stWebTokChunkV52\nconst _stWebTokSepCache = new WeakMap();\nfunction countWebTextChunked(tokenizer, wtId, str) {\n    if (!str || !str.length) return 0;\n    const wholeKey = makeTokenCacheKey('wt:' + wtId, str);\n    const wholeHit = getTokenCache(wholeKey);\n    if (wholeHit !== undefined) return wholeHit;\n    let sepLen = _stWebTokSepCache.get(tokenizer);\n    if (sepLen === undefined) {\n        sepLen = tokenizer.encode('\\n\\n').length;\n        _stWebTokSepCache.set(tokenizer, sepLen);\n    }\n    if (str.length > 8192 && str.includes('\\n\\n')) {\n        const rawParts = str.split('\\n\\n');\n        if (rawParts.length > 2) {\n            const chunks = [];\n            let cur = '';\n            for (let i = 0; i < rawParts.length; i++) {\n                const seg = rawParts[i];\n                if (!cur.length) {\n                    cur = seg;\n                } else if (cur.length + 2 + seg.length <= 3500) {\n                    cur += '\\n\\n' + seg;\n                } else {\n                    chunks.push(cur);\n                    cur = seg;\n                }\n            }\n            if (cur.length || chunks.length === 0) chunks.push(cur);\n            if (chunks.length > 1) {\n                let total = 0;\n                for (let i = 0; i < chunks.length; i++) {\n                    if (i > 0) total += sepLen;\n                    const c = chunks[i];\n                    if (!c.length) continue;\n                    const ck = makeTokenCacheKey('wt:' + wtId, c);\n                    const ch = getTokenCache(ck);\n                    if (ch !== undefined) {\n                        total += ch;\n                    } else {\n                        const cnt = tokenizer.encode(c).length;\n                        setTokenCache(ck, cnt);\n                        total += cnt;\n                    }\n                }\n                setTokenCache(wholeKey, total);\n                return total;\n            }\n        }\n    }\n    const cnt = tokenizer.encode(str).length;\n    setTokenCache(wholeKey, cnt);\n    return cnt;\n}`;
                const spAnchor = 'async function countSpTextChunked(tokenizer, spId, str) {';
                if (out.includes(spAnchor)) {
                    out = out.replace(spAnchor, `${webChunkHelper}\n${spAnchor}`);
                }
            }

            // 6. v5.2.0 _stTokLoadDedupV52: deduplicate cold SentencePiece & WebTokenizer init + bind stable _stTokModel to instance
            if (!out.includes('_stTokLoadDedupV52')) {
                const oldSpGet = `    async get() {\n        if (this.#instance) {\n            return this.#instance;\n        }\n\n        try {\n            const pathToModel = await getPathToTokenizer(this.#model, this.#fallbackModel);\n            this.#instance = new SentencePieceProcessor();\n            await this.#instance.load(pathToModel);\n            console.info('Instantiated the tokenizer for', path.parse(pathToModel).name);\n            return this.#instance;\n        } catch (error) {\n            console.error('Sentencepiece tokenizer failed to load: ' + this.#model, error);\n            return null;\n        }\n    }`;
                const newSpGet = `    // [ST-LagFix v5.2.0] _stTokLoadDedupV52\n    #loadPromise = null;\n    async get() {\n        if (this.#instance) {\n            return this.#instance;\n        }\n        if (this.#loadPromise) return this.#loadPromise;\n        this.#loadPromise = (async () => {\n            try {\n                const pathToModel = await getPathToTokenizer(this.#model, this.#fallbackModel);\n                const inst = new SentencePieceProcessor();\n                await inst.load(pathToModel);\n                try { inst._stTokModel = this._stTokModel || ('SentencePieceTokenizer:' + path.basename(String(this.#model || 'unknown'))); } catch {}\n                this.#instance = inst;\n                console.info('Instantiated the tokenizer for', path.parse(pathToModel).name);\n                return this.#instance;\n            } catch (error) {\n                console.error('Sentencepiece tokenizer failed to load: ' + this.#model, error);\n                return null;\n            } finally {\n                this.#loadPromise = null;\n            }\n        })();\n        return this.#loadPromise;\n    }`;
                if (out.includes(oldSpGet)) out = out.replace(oldSpGet, newSpGet);

                const oldWebGet = `    async get() {\n        if (this.#instance) {\n            return this.#instance;\n        }\n\n        try {\n            const pathToModel = await getPathToTokenizer(this.#model, this.#fallbackModel);\n            const fileBuffer = await fs.promises.readFile(pathToModel);\n            this.#instance = await Tokenizer.fromJSON(fileBuffer);\n            console.info('Instantiated the tokenizer for', path.parse(pathToModel).name);\n            return this.#instance;\n        } catch (error) {\n            console.error('Web tokenizer failed to load: ' + this.#model, error);\n            return null;\n        }\n    }`;
                const newWebGet = `    #loadPromise = null;\n    async get() {\n        if (this.#instance) {\n            return this.#instance;\n        }\n        if (this.#loadPromise) return this.#loadPromise;\n        this.#loadPromise = (async () => {\n            try {\n                const pathToModel = await getPathToTokenizer(this.#model, this.#fallbackModel);\n                const fileBuffer = await fs.promises.readFile(pathToModel);\n                const inst = await Tokenizer.fromJSON(fileBuffer);\n                try { inst._stTokModel = this._stTokModel || ('WebTokenizer:' + path.basename(String(this.#model || 'unknown'))); } catch {}\n                this.#instance = inst;\n                console.info('Instantiated the tokenizer for', path.parse(pathToModel).name);\n                return this.#instance;\n            } catch (error) {\n                console.error('Web tokenizer failed to load: ' + this.#model, error);\n                return null;\n            } finally {\n                this.#loadPromise = null;\n            }\n        })();\n        return this.#loadPromise;\n    }`;
                if (out.includes(oldWebGet)) out = out.replace(oldWebGet, newWebGet);
            }

            if (!out.includes('export function countWebTokenizerTokens(tokenizer, messages) {\n    if (!tokenizer) {')) {
                const oldCountWeb = `export function countWebTokenizerTokens(tokenizer, messages) {\n    const jsonBody = messages.flatMap(x => Object.values(x)).join('\\n\\n');\n\n    // Fallback to strlen estimation\n    if (!tokenizer) {\n        return guesstimate(jsonBody);\n    }\n\n    const count = tokenizer.encode(jsonBody).length;\n    return count;\n}`;
                const newCountWeb = `export function countWebTokenizerTokens(tokenizer, messages) {\n    if (!tokenizer) {\n        const jsonBody = messages.flatMap(x => Object.values(x)).join('\\n\\n');\n        return guesstimate(jsonBody);\n    }\n    if (Array.isArray(messages) && messages.length > 0 && typeof countWebTextChunked === 'function') {\n        const wtId = getSpTokenizerId(tokenizer);\n        let sepLen = _stWebTokSepCache.get(tokenizer);\n        if (sepLen === undefined) {\n            sepLen = tokenizer.encode('\\n\\n').length;\n            _stWebTokSepCache.set(tokenizer, sepLen);\n        }\n        let total = 0;\n        let first = true;\n        for (let i = 0; i < messages.length; i++) {\n            const item = messages[i];\n            const parts = item && typeof item === 'object' ? Object.values(item) : [item];\n            for (let j = 0; j < parts.length; j++) {\n                const str = String(parts[j] ?? '');\n                if (!first) total += sepLen;\n                first = false;\n                if (!str.length) continue;\n                total += countWebTextChunked(tokenizer, wtId, str);\n            }\n        }\n        return total;\n    }\n    const jsonBody = messages.flatMap(x => Object.values(x)).join('\\n\\n');\n    return tokenizer.encode(jsonBody).length;\n}`;
                if (out.includes(oldCountWeb)) out = out.replace(oldCountWeb, newCountWeb);
            }

            // 7. v5.2.0 _stTikFieldCacheV52: per-field exact tiktoken count cache
            if (!out.includes('_stTikFieldCacheV52')) {
                const oldTikLoop = `                    num_tokens += tokenizer.encode(value).length;`;
                const newTikLoop = `                    // [ST-LagFix v5.2.0] _stTikFieldCacheV52\n                    if (typeof value === 'string') {\n                        if (value.length > 0) {\n                            const _tikFk = makeTokenCacheKey('tik:' + model, value);\n                            let _tikFc = getTokenCache(_tikFk);\n                            if (_tikFc === undefined) {\n                                _tikFc = tokenizer.encode(value).length;\n                                setTokenCache(_tikFk, _tikFc);\n                            }\n                            num_tokens += _tikFc;\n                        }\n                    } else {\n                        num_tokens += tokenizer.encode(value).length;\n                    }`;
                if (out.includes(oldTikLoop)) out = out.replace(oldTikLoop, newTikLoop);
            }

            return { status: 'applied', content: out };
        });

        if (r.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_tokenizer_cache', rel: 'src/endpoints/tokenizers.js', needle: '/openai/count' });
        results.push({
            id: 'patch_tokenizer_cache',
            status: r.status === 'failed' ? 'failed' : (r.changed ? 'applied' : 'skipped'),
            message: r.status === 'failed'
                ? r.reason
                : (r.changed ? 'Đã nâng cấp Cache LRU SHA-256 + gộp request song song + cache theo đoạn \\n\\n cho /api/tokenizers/openai/count (cắt mạnh đơ đếm token 3–15x).' : 'tokenizers.js đã có bản cache v2 mới nhất hoặc khác chuẩn.'),
        });
    }

}

export async function applyRamCachesPatch(ctx) {
    const { stPath, selected, backup, results, incompatibleFiles } = ctx;
    if (selected.has('patch_ram_caches')) {
        const appliedParts = [];
        const failedParts = [];

        // A. src/endpoints/worldinfo.js — mtimeMs-validated zero-copy Buffer JSON RAM cache (/get, live-resizable via Server RAM Bus!) + metadata cache (/list on ST v1.15+)
        const wiPath = path.join(stPath, 'src/endpoints/worldinfo.js');
        const rWi = await patchJsFile(backup, wiPath, (src) => {
            const hasListRoute = src.includes("router.post('/list', async (request, response) => {");
            const alreadyRaw = src.includes('const worldInfoRawCache = new Map()');
            const alreadyMeta = !hasListRoute || src.includes('const worldInfoMetaCache = new Map()');
            const alreadyLiveBus = src.includes('caches.worldinfo') && src.includes('Math.round(mb * 0.06)') && src.includes('_stHasWiZstd');
            const alreadyPool = !hasListRoute || src.includes('_stWiListPoolV52');
            const alreadyBufV6 = src.includes('_stWiBufSendV6') && src.includes('getWorldInfoBufCached');
            if (isCoreHookApplied('patch_ram_caches', 'src/endpoints/worldinfo.js', src)) return { status: 'already_applied' };

            let out = src;
            let didChange = false;
            if (!out.includes("import os from 'node:os';") && !out.includes("import os from 'os';")) {
                const fsImport = "import fs from 'node:fs';";
                if (out.includes(fsImport)) out = out.replace(fsImport, `${fsImport}\nimport os from 'node:os';`);
                else out = `import os from 'node:os';\n${out}`;
            }
            if (!out.includes("import zlib from 'node:zlib';") && !out.includes("import zlib from 'zlib';")) {
                const fsImport = "import fs from 'node:fs';";
                if (out.includes(fsImport)) out = out.replace(fsImport, `${fsImport}\nimport zlib from 'node:zlib';`);
                else out = `import zlib from 'node:zlib';\n${out}`;
            }

            const liveWiCacheBlock = `// [ST-LagFix v6.0.0] _stWiBufSendV6
function _stSendJsonBufFast(req, res, buf) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const ip = req.socket?.remoteAddress || '';
    const isLoopback = !req.headers['x-forwarded-for'] && (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1');
    if (isLoopback) {
        res.statusCode = 200;
        res.setHeader('Content-Length', buf.length);
        return res.end(buf);
    }
    return res.send(buf);
}
const worldInfoRawCache = new Map();
const worldInfoMetaCache = new Map();
const WORLD_INFO_META_MAX = 1500;
const _stHasWiZstd = typeof zlib.zstdCompressSync === 'function' && typeof zlib.zstdDecompressSync === 'function';
const _stWiZstdOpts = _stHasWiZstd && zlib.constants?.ZSTD_c_compressionLevel !== undefined ? { params: { [zlib.constants.ZSTD_c_compressionLevel]: 1 } } : undefined;
const _stWiCompressThresholdBytes = process.platform === 'android' ? 48 * 1024 * 1024 : 256 * 1024 * 1024;
let worldInfoRawBytes = 0;
let wiZstdEntries = 0;
let wiZstdSavedBytes = 0;
let wiRawHits = 0;
let wiRawMisses = 0;
function _stGetWiSavedCfg() {
    if (globalThis.__ST_SERVER_RAM_CFG__ !== undefined) return globalThis.__ST_SERVER_RAM_CFG__;
    try {
        const p = path.join(process.cwd(), 'st-server-ram.json');
        globalThis.__ST_SERVER_RAM_CFG__ = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
    } catch {
        globalThis.__ST_SERVER_RAM_CFG__ = null;
    }
    return globalThis.__ST_SERVER_RAM_CFG__;
}
function _calcWiCacheMax(mb) {
    if (process.platform === 'android') return Math.max(30, Math.min(200, Math.round(mb * 0.06)));
    return Math.max(60, Math.min(1500, Math.round(mb * 0.08)));
}
let worldInfoCacheMax = (() => {
    const cfg = _stGetWiSavedCfg();
    const _wiMax = process.platform === 'android' ? 300 : 1500;
    if (cfg?.mode === 'custom' && Number.isFinite(Number(cfg.caches?.worldinfoBooks))) {
        return Math.max(0, Math.min(_wiMax, Math.round(Number(cfg.caches.worldinfoBooks))));
    }
    return _calcWiCacheMax(Number(process.env.ST_SERVER_RAM_BUDGET_MB) || Math.round((os.totalmem() / 1048576) * 0.25));
})();
function _deleteWorldInfoRaw(p) {
    const prev = worldInfoRawCache.get(p);
    if (prev) {
        worldInfoRawBytes = Math.max(0, worldInfoRawBytes - (prev.bytes || 0));
        if (prev.zstd) {
            wiZstdEntries = Math.max(0, wiZstdEntries - 1);
            wiZstdSavedBytes = Math.max(0, wiZstdSavedBytes - Math.max(0, (prev.rawBytes || prev.bytes) - prev.bytes));
        }
        worldInfoRawCache.delete(p);
    }
    if (typeof _stWiParsedCache !== 'undefined') _stWiParsedCache.delete(p);
    try { globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__?.(); } catch {}
}
function _compressColdWorldInfo() {
    if (!_stHasWiZstd || worldInfoRawBytes <= _stWiCompressThresholdBytes || worldInfoRawCache.size <= 3) return;
    const keepHot = 3;
    const limitIdx = worldInfoRawCache.size - keepHot;
    let idx = 0;
    for (const [, entry] of worldInfoRawCache) {
        if (worldInfoRawBytes <= _stWiCompressThresholdBytes || idx >= limitIdx) break;
        idx++;
        if (!entry || entry.zstd || entry.bytes < 524288) continue;
        const srcBuf = entry.rawBuf || (typeof entry.raw === 'string' ? Buffer.from(entry.raw, 'utf8') : null);
        if (!srcBuf) continue;
        try {
            const zBuf = zlib.zstdCompressSync(srcBuf, _stWiZstdOpts);
            if (zBuf && zBuf.length > 0 && zBuf.length < entry.bytes * 0.72) {
                const saved = entry.bytes - zBuf.length;
                entry.rawBytes = entry.bytes;
                entry.bytes = zBuf.length;
                entry.zstd = true;
                entry.zBuf = zBuf;
                entry.buf = zBuf;
                entry.rawBuf = null;
                entry.raw = null;
                worldInfoRawBytes = Math.max(0, worldInfoRawBytes - saved);
                wiZstdEntries++;
                wiZstdSavedBytes += saved;
            }
        } catch {}
    }
}
(globalThis.__ST_SERVER_RAM_BUS__ ||= { caches: {} }).caches.worldinfo = {
    getStats: () => ({
        usedBytes: worldInfoRawBytes,
        entries: worldInfoRawCache.size,
        maxEntries: worldInfoCacheMax,
        metaEntries: worldInfoMetaCache.size,
        zstdEntries: wiZstdEntries,
        zstdSavedBytes: wiZstdSavedBytes,
        hits: wiRawHits,
        misses: wiRawMisses,
    }),
    setBudgetMB: (mb) => {
        worldInfoCacheMax = _calcWiCacheMax(mb);
        while (worldInfoRawCache.size > worldInfoCacheMax) {
            _deleteWorldInfoRaw(worldInfoRawCache.keys().next().value);
        }
    },
    setDirectCap: (books) => {
        const _wiMax = process.platform === 'android' ? 300 : 1500;
        worldInfoCacheMax = Math.max(0, Math.min(_wiMax, Math.round(Number(books) || 0)));
        if (worldInfoCacheMax <= 0) {
            worldInfoRawCache.clear();
            worldInfoRawBytes = 0;
            wiZstdEntries = 0;
            wiZstdSavedBytes = 0;
            return;
        }
        while (worldInfoRawCache.size > worldInfoCacheMax) {
            _deleteWorldInfoRaw(worldInfoRawCache.keys().next().value);
        }
    },
    clear: () => {
        worldInfoRawCache.clear();
        worldInfoMetaCache.clear();
        worldInfoRawBytes = 0;
        wiZstdEntries = 0;
        wiZstdSavedBytes = 0;
        wiRawHits = 0;
        wiRawMisses = 0;
    },
};
function getWorldInfoBufCached(pathToWorldInfo) {
    const st = fs.statSync(pathToWorldInfo);
    if (worldInfoCacheMax <= 0) return fs.readFileSync(pathToWorldInfo);
    const hit = worldInfoRawCache.get(pathToWorldInfo);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
        worldInfoRawCache.delete(pathToWorldInfo);
        worldInfoRawCache.set(pathToWorldInfo, hit);
        wiRawHits++;
        if (hit.zstd) return zlib.zstdDecompressSync(hit.zBuf || hit.buf);
        if (hit.rawBuf) return hit.rawBuf;
        if (typeof hit.raw === 'string') {
            hit.rawBuf = Buffer.from(hit.raw, 'utf8');
            hit.raw = null;
            return hit.rawBuf;
        }
    }
    wiRawMisses++;
    const rawBuf = fs.readFileSync(pathToWorldInfo);
    const bytes = rawBuf.length;
    _deleteWorldInfoRaw(pathToWorldInfo);
    while (worldInfoRawCache.size >= worldInfoCacheMax && worldInfoRawCache.size > 0) {
        _deleteWorldInfoRaw(worldInfoRawCache.keys().next().value);
    }
    worldInfoRawCache.set(pathToWorldInfo, { mtimeMs: st.mtimeMs, size: st.size, bytes, rawBytes: bytes, zstd: false, rawBuf, zBuf: null });
    worldInfoRawBytes += bytes;
    _compressColdWorldInfo();
    return rawBuf;
}
function getWorldInfoRawCached(pathToWorldInfo) {
    return getWorldInfoBufCached(pathToWorldInfo).toString('utf8');
}

`;

            if (alreadyRaw && (!alreadyLiveBus || !alreadyBufV6)) {
                let startIdx = out.indexOf('// [ST-LagFix v6.0.0] _stWiBufSendV6');
                if (startIdx < 0) startIdx = out.indexOf('const worldInfoRawCache = new Map();');
                const endIdx = out.indexOf('export function readWorldInfoFile(', startIdx);
                if (startIdx >= 0 && endIdx > startIdx) {
                    const tail = out.slice(endIdx).replace(/worldInfoRawCache\.delete\(([^)]+)\);/g, '_deleteWorldInfoRaw($1);');
                    out = out.slice(0, startIdx) + liveWiCacheBlock + tail;
                    didChange = true;
                }
                const oldGetV5 = `    const raw = getWorldInfoRawCached(pathToWorldInfo);\n    response.setHeader('Content-Type', 'application/json; charset=utf-8');\n    return response.send(raw);`;
                const newGetV6 = `    const rawBuf = getWorldInfoBufCached(pathToWorldInfo);\n    return _stSendJsonBufFast(request, response, rawBuf);`;
                if (out.includes(oldGetV5)) {
                    out = out.replace(oldGetV5, newGetV6);
                    didChange = true;
                }
            }

            if (!alreadyRaw) {
                const oldRead = `    const worldInfoText = fs.readFileSync(pathToWorldInfo, 'utf8');\n    const worldInfo = JSON.parse(worldInfoText);\n    return worldInfo;`;
                const oldGet = `router.post('/get', (request, response) => {\n    if (!request.body?.name) {\n        return response.sendStatus(400);\n    }\n\n    const file = readWorldInfoFile(request.user.directories, request.body.name, true);\n\n    return response.send(file);\n});`;
                const fnAnchor = 'export function readWorldInfoFile(';
                if (!out.includes(oldRead) || !out.includes(oldGet) || !out.includes(fnAnchor)) {
                    return { status: 'incompatible' };
                }

                out = out.replace(fnAnchor, liveWiCacheBlock + fnAnchor);

                const newRead = `    const worldInfoText = getWorldInfoRawCached(pathToWorldInfo);\n    const worldInfo = JSON.parse(worldInfoText);\n    return worldInfo;`;
                out = out.replace(oldRead, newRead);

                const newGet = `router.post('/get', (request, response) => {\n    if (!request.body?.name) {\n        return response.sendStatus(400);\n    }\n\n    const filename = sanitize(\`\${request.body.name}.json\`);\n    const pathToWorldInfo = path.join(request.user.directories.worlds, filename);\n    if (!fs.existsSync(pathToWorldInfo)) {\n        console.error(\`World info file \${filename} doesn't exist.\`);\n        return response.send({ entries: {} });\n    }\n    const rawBuf = getWorldInfoBufCached(pathToWorldInfo);\n    return _stSendJsonBufFast(request, response, rawBuf);\n});`;
                out = out.replace(oldGet, newGet);

                out = out.replace('fs.unlinkSync(pathToWorldInfo);', 'fs.unlinkSync(pathToWorldInfo);\n    _deleteWorldInfoRaw(pathToWorldInfo);');
                out = out.replace('writeFileAtomicSync(pathToNewFile, fileContents);', 'writeFileAtomicSync(pathToNewFile, fileContents);\n    _deleteWorldInfoRaw(pathToNewFile);');
                out = out.replace('writeFileAtomicSync(pathToFile, JSON.stringify(request.body.data, null, 4));', 'writeFileAtomicSync(pathToFile, JSON.stringify(request.body.data, null, 4));\n    _deleteWorldInfoRaw(pathToFile);');
                didChange = true;
            }

            // Part A2 (ST v1.15–v1.19+): mtimeMs+size metadata RAM cache + bounded concurrency-16 pool for POST /api/worldinfo/list
            if (hasListRoute && !out.includes('worldInfoMetaCache.get(filePath)')) {
                const oldListLoop = `        for (const file of jsonFiles) {\n            try {\n                const filePath = path.join(request.user.directories.worlds, file.name);\n                const fileContents = await fs.promises.readFile(filePath, 'utf8');\n                const fileContentsParsed = tryParse(fileContents) || {};\n                const fileExtensions = fileContentsParsed?.extensions || {};\n                const fileNameWithoutExt = path.parse(file.name).name;\n                const fileData = {\n                    file_id: fileNameWithoutExt,\n                    name: fileContentsParsed?.name || fileNameWithoutExt,\n                    extensions: _.isObjectLike(fileExtensions) ? fileExtensions : {},\n                };\n                data.push(fileData);\n            } catch (err) {\n                console.warn(\`Error reading or parsing World Info file \${file.name}:\`, err);\n            }\n        }`;
                if (out.includes(oldListLoop)) {
                    const newListLoop = `        // [ST-LagFix v5.2.0] _stWiListPoolV52\n        const entries = new Array(jsonFiles.length);\n        let _wiIdx = 0;\n        const _wiWorkers = Math.min(16, Math.max(1, jsonFiles.length));\n        await Promise.all(Array.from({ length: _wiWorkers }, async () => {\n            while (_wiIdx < jsonFiles.length) {\n                const _i = _wiIdx++;\n                const file = jsonFiles[_i];\n                entries[_i] = await (async () => {\n            try {\n                const filePath = path.join(request.user.directories.worlds, file.name);\n                const st = await fs.promises.stat(filePath);\n                const cached = worldInfoMetaCache.get(filePath);\n                if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {\n                    return cached.meta;\n                }\n                const fileContents = await fs.promises.readFile(filePath, 'utf8');\n                const fileContentsParsed = tryParse(fileContents) || {};\n                const fileExtensions = fileContentsParsed?.extensions || {};\n                const fileNameWithoutExt = path.parse(file.name).name;\n                const fileData = {\n                    file_id: fileNameWithoutExt,\n                    name: fileContentsParsed?.name || fileNameWithoutExt,\n                    extensions: _.isObjectLike(fileExtensions) ? fileExtensions : {},\n                };\n                if (worldInfoMetaCache.size >= WORLD_INFO_META_MAX) {\n                    worldInfoMetaCache.delete(worldInfoMetaCache.keys().next().value);\n                }\n                worldInfoMetaCache.set(filePath, { mtimeMs: st.mtimeMs, size: st.size, meta: fileData });\n                return fileData;\n            } catch (err) {\n                console.warn(\`Error reading or parsing World Info file \${file.name}:\`, err);\n                return null;\n            }\n                })();\n            }\n        }));\n        for (const item of entries) {\n            if (item) data.push(item);\n        }`;
                    out = out.replace(oldListLoop, newListLoop);
                    out = out.replace('fs.unlinkSync(pathToWorldInfo);\n    _deleteWorldInfoRaw(pathToWorldInfo);', 'fs.unlinkSync(pathToWorldInfo);\n    _deleteWorldInfoRaw(pathToWorldInfo);\n    worldInfoMetaCache.delete(pathToWorldInfo);');
                    out = out.replace('_deleteWorldInfoRaw(pathToNewFile);', '_deleteWorldInfoRaw(pathToNewFile);\n    worldInfoMetaCache.delete(pathToNewFile);');
                    out = out.replace('_deleteWorldInfoRaw(pathToFile);', '_deleteWorldInfoRaw(pathToFile);\n    worldInfoMetaCache.delete(pathToFile);');
                    didChange = true;
                }
            } else if (hasListRoute && !out.includes('_stWiListPoolV52')) {
                const unboundedHead = `        const entries = await Promise.all(jsonFiles.map(async (file) => {`;
                const unboundedTail = `        }));\n        for (const item of entries) {\n            if (item) data.push(item);\n        }`;
                if (out.includes(unboundedHead) && out.includes(unboundedTail)) {
                    out = out
                        .replace(unboundedHead, `        // [ST-LagFix v5.2.0] _stWiListPoolV52\n        const entries = new Array(jsonFiles.length);\n        let _wiIdx = 0;\n        const _wiWorkers = Math.min(16, Math.max(1, jsonFiles.length));\n        await Promise.all(Array.from({ length: _wiWorkers }, async () => {\n            while (_wiIdx < jsonFiles.length) {\n                const _i = _wiIdx++;\n                const file = jsonFiles[_i];\n                entries[_i] = await (async () => {`)
                        .replace(unboundedTail, `                })();\n            }\n        }));\n        for (const item of entries) {\n            if (item) data.push(item);\n        }`);
                    didChange = true;
                }
            }

            return didChange ? { status: 'applied', content: out } : { status: 'already_applied' };
        });
        if (rWi.changed) appliedParts.push('RAM cache World Info (/get raw JSON + /list metadata không parse lại hàng trăm MB)');
        if (rWi.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_ram_caches', rel: 'src/endpoints/worldinfo.js', needle: 'readWorldInfoFile' });
        if (rWi.status === 'failed') failedParts.push(rWi.reason);

        // B. src/endpoints/settings.js — mtimeMs-validated RAM cache + full/tail pre-built response Buffer cache + zero-parse st_raw_settings_obj + non-blocking init() (v6.0.0)
        const setPath = path.join(stPath, 'src/endpoints/settings.js');
        const rSet = await patchJsFile(backup, setPath, (src) => {
            if (isCoreHookApplied('patch_ram_caches', 'src/endpoints/settings.js', src)) {
                return { status: 'already_applied' };
            }
            const oldReadDirCrlf = `function readAndParseFromDirectory(directoryPath, fileExtension = '.json') {\n    const files = fs\n        .readdirSync(directoryPath)\n        .filter(x => path.parse(x).ext == fileExtension)\n        .sort();\n\n    const parsedFiles = [];\n\n    files.forEach(item => {\n        try {\n            const file = fs.readFileSync(path.join(directoryPath, item), 'utf-8');\n            parsedFiles.push(fileExtension == '.json' ? JSON.parse(file) : file);\n        }\n        catch {\n            // skip\n        }\n    });\n\n    return parsedFiles;\n}`;
            const oldReadDirSingle = `function readAndParseFromDirectory(directoryPath, fileExtension = '.json') {\n    const files = fs\n        .readdirSync(directoryPath)\n        .filter(x => path.parse(x).ext == fileExtension)\n        .sort();\n\n    const parsedFiles = [];\n\n    files.forEach(item => {\n        try {\n            const file = fs.readFileSync(path.join(directoryPath, item), 'utf-8');\n            parsedFiles.push(fileExtension == '.json' ? JSON.parse(file) : file);\n        } catch {\n            // skip\n        }\n    });\n\n    return parsedFiles;\n}`;
            const oldReadPresets = `function readPresetsFromDirectory(directoryPath, options = {}) {\n    const {\n        sortFunction,\n        removeFileExtension = false,\n        fileExtension = '.json',\n    } = options;\n\n    const files = fs.readdirSync(directoryPath).sort(sortFunction).filter(x => path.parse(x).ext == fileExtension);\n    const fileContents = [];\n    const fileNames = [];\n\n    files.forEach(item => {\n        try {\n            const file = fs.readFileSync(path.join(directoryPath, item), 'utf8');\n            JSON.parse(file);\n            fileContents.push(file);\n            fileNames.push(removeFileExtension ? item.replace(/\\.[^/.]+$/, '') : item);\n        } catch {\n            // skip\n            console.warn(\`\${item} is not a valid JSON\`);\n        }\n    });\n\n    return { fileContents, fileNames };\n}`;
            if (!src.includes('const presetFileCache = new Map()') && !src.includes(oldReadPresets)) {
                return { status: 'incompatible' };
            }

            let out = src;
            let didChange = false;
            if (!out.includes("from 'node:crypto'") && !out.includes('from "node:crypto"')) {
                out = out.replace("import fs from 'node:fs';", "import fs from 'node:fs';\nimport crypto from 'node:crypto';");
                didChange = true;
            }

            const cacheDecls = `const presetFileCache = new Map();\nconst parsedDirFileCache = new Map();\nconst FILE_CACHE_MAX = 800;\nfunction setCappedMap(map, key, val) {\n    if (map.size >= FILE_CACHE_MAX) map.delete(map.keys().next().value);\n    map.set(key, val);\n}\n\n`;
            const newReadDir = `function readAndParseFromDirectory(directoryPath, fileExtension = '.json') {\n    const files = fs\n        .readdirSync(directoryPath)\n        .filter(x => path.parse(x).ext == fileExtension)\n        .sort();\n\n    const parsedFiles = [];\n\n    files.forEach(item => {\n        try {\n            const fullPath = path.join(directoryPath, item);\n            const st = fs.statSync(fullPath);\n            const dirKey = fullPath + '|' + fileExtension;\n            const hit = parsedDirFileCache.get(dirKey);\n            if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {\n                parsedFiles.push(hit.value);\n                return;\n            }\n            const file = fs.readFileSync(fullPath, 'utf-8');\n            const value = fileExtension == '.json' ? JSON.parse(file) : file;\n            setCappedMap(parsedDirFileCache, dirKey, { mtimeMs: st.mtimeMs, size: st.size, value });\n            parsedFiles.push(value);\n        } catch {\n            // skip\n        }\n    });\n\n    return parsedFiles;\n}`;
            const newReadPresets = `function readPresetsFromDirectory(directoryPath, options = {}) {\n    const {\n        sortFunction,\n        removeFileExtension = false,\n        fileExtension = '.json',\n    } = options;\n\n    const files = fs.readdirSync(directoryPath).sort(sortFunction).filter(x => path.parse(x).ext == fileExtension);\n    const fileContents = [];\n    const fileNames = [];\n\n    files.forEach(item => {\n        try {\n            const fullPath = path.join(directoryPath, item);\n            const st = fs.statSync(fullPath);\n            const hit = presetFileCache.get(fullPath);\n            let file;\n            if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {\n                file = hit.raw;\n            } else {\n                file = fs.readFileSync(fullPath, 'utf8');\n                JSON.parse(file);\n                setCappedMap(presetFileCache, fullPath, { mtimeMs: st.mtimeMs, size: st.size, raw: file });\n            }\n            fileContents.push(file);\n            fileNames.push(removeFileExtension ? item.replace(/\\.[^/.]+$/, '') : item);\n        } catch {\n            // skip\n            console.warn(\`\${item} is not a valid JSON\`);\n        }\n    });\n\n    return { fileContents, fileNames };\n}`;

            if (!out.includes('const presetFileCache = new Map()')) {
                if (out.includes(oldReadDirCrlf)) {
                    out = out.replace(oldReadDirCrlf, cacheDecls + newReadDir);
                } else if (out.includes(oldReadDirSingle)) {
                    out = out.replace(oldReadDirSingle, cacheDecls + newReadDir);
                } else {
                    out = out.replace(oldReadPresets, cacheDecls + newReadPresets);
                }
                if (out.includes(oldReadPresets)) {
                    out = out.replace(oldReadPresets, newReadPresets);
                }
                didChange = true;
            } else if (!out.includes('parsedDirFileCache.get(')) {
                if (out.includes(oldReadDirCrlf)) {
                    out = out.replace(oldReadDirCrlf, newReadDir);
                    didChange = true;
                } else if (out.includes(oldReadDirSingle)) {
                    out = out.replace(oldReadDirSingle, newReadDir);
                    didChange = true;
                }
            }

            // [ST-LagFix v6.0.0] _stSettingsHyperV6 — Zero-copy Buffer /get + Pre-built Full/Tail Response Buffer Caches + Lazy escaping/hashing
            const _v6ReadAndWriteHelpers = `// [ST-LagFix v6.0.0] _stSettingsHyperV6
const _stSettingsRestBufCache = new Map();
const _stSettingsRespBufCache = new Map();
globalThis.__ST_SETTINGS_RESP_EPOCH__ = (globalThis.__ST_SETTINGS_RESP_EPOCH__ || 0);
globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__ = () => {
    globalThis.__ST_SETTINGS_RESP_EPOCH__ = (globalThis.__ST_SETTINGS_RESP_EPOCH__ || 0) + 1;
    _stSettingsRestBufCache.clear();
    _stSettingsRespBufCache.clear();
};
function _stSendJsonBufFast(req, res, buf) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const ip = req.socket?.remoteAddress || '';
    const isLoopback = !req.headers['x-forwarded-for'] && (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1');
    if (isLoopback) {
        res.statusCode = 200;
        res.setHeader('Content-Length', buf.length);
        return res.end(buf);
    }
    return res.send(buf);
}
function _stStripBomBuf(buf) {
    if (buf && buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) {
        return buf.subarray(3);
    }
    return buf;
}
function _stExtractActiveOpenAINameFromBuf(buf) {
    if (!Buffer.isBuffer(buf) || buf.length === 0) return '';
    try {
        const idx = buf.indexOf('"preset_settings_openai"');
        if (idx >= 0) {
            const slice = buf.subarray(idx, Math.min(buf.length, idx + 512)).toString('utf8');
            const m = slice.match(/"preset_settings_openai"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"/);
            if (m) return JSON.parse(\`"\${m[1]}"\`);
        }
    } catch {}
    return '';
}
function _stGetSettingsRawStr(entry) {
    if (typeof entry._raw === 'string') return entry._raw;
    entry._raw = entry.rawBuf.toString('utf8');
    return entry._raw;
}
function _stGetSettingsEscapedBuf(entry) {
    if (entry._escapedBuf) return entry._escapedBuf;
    entry._escapedBuf = Buffer.from(JSON.stringify(_stGetSettingsRawStr(entry)), 'utf8');
    return entry._escapedBuf;
}
function _stGetSettingsSha256(entry) {
    if (entry._sha256) return entry._sha256;
    entry._sha256 = typeof crypto.hash === 'function'
        ? crypto.hash('sha256', entry.rawBuf, 'hex')
        : crypto.createHash('sha256').update(entry.rawBuf).digest('hex');
    return entry._sha256;
}
function _stBuildSettingsDirsSig(dirs, wantsLazy, activeOpenAIName) {
    const arr = [
        dirs.novelAI_Settings, dirs.openAI_Settings, dirs.textGen_Settings, dirs.koboldAI_Settings,
        dirs.worlds, dirs.themes, dirs.movingUI, dirs.quickreplies,
        dirs.instruct, dirs.context, dirs.sysprompt, dirs.reasoning,
    ];
    let sig = '';
    for (let i = 0; i < arr.length; i++) {
        try { sig += '|' + fs.statSync(arr[i]).mtimeMs; } catch { sig += '|0'; }
    }
    if (wantsLazy && activeOpenAIName) {
        try {
            const oaiFile = path.join(dirs.openAI_Settings, \`\${activeOpenAIName}.json\`);
            const ost = fs.statSync(oaiFile);
            sig += \`|oai:\${ost.mtimeMs}:\${ost.size}\`;
        } catch {
            sig += '|oai:0';
        }
    }
    return sig;
}
function _stEvictRespForPath(pathToSettings) {
    for (const k of _stSettingsRespBufCache.keys()) {
        if (k.startsWith(pathToSettings + '|')) _stSettingsRespBufCache.delete(k);
    }
}
function _stReadSettingsCached(pathToSettings) {
    const st = fs.statSync(pathToSettings);
    const hit = _stSettingsRamCache.get(pathToSettings);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size && hit.rawBuf) {
        return hit;
    }
    const rawBuf = fs.readFileSync(pathToSettings);
    let isValidJson = false;
    try {
        const cleanRaw = _stStripBomBuf(rawBuf).toString('utf8');
        const parsedCheck = JSON.parse(cleanRaw);
        isValidJson = Boolean(parsedCheck && typeof parsedCheck === 'object' && !Array.isArray(parsedCheck));
    } catch {
        isValidJson = false;
    }
    const activeOpenAIName = _stExtractActiveOpenAINameFromBuf(rawBuf);
    const entry = {
        mtimeMs: st.mtimeMs,
        size: st.size,
        rawBuf,
        isValidJson,
        _raw: null,
        _escapedBuf: null,
        _sha256: null,
        activeOpenAIName,
        get raw() { return _stGetSettingsRawStr(this); },
        get sha256() { return _stGetSettingsSha256(this); },
    };
    _stSettingsRamCache.set(pathToSettings, entry);
    _stEvictRespForPath(pathToSettings);
    return entry;
}
function _stWriteSettingsCoalesced(pathToSettings, bodyOrRaw) {
    let state = _stSettingsWriteState.get(pathToSettings);
    if (!state) {
        state = { running: false, latestBody: null, waiters: [] };
        _stSettingsWriteState.set(pathToSettings, state);
    }
    state.latestBody = bodyOrRaw;
    return new Promise((resolve, reject) => {
        state.waiters.push({ resolve, reject });
        if (state.running) return;
        state.running = true;
        (async () => {
            try {
                while (state.latestBody !== null) {
                    const curBody = state.latestBody;
                    state.latestBody = null;
                    const curWaiters = state.waiters;
                    state.waiters = [];
                    try {
                        const rawBuf = Buffer.isBuffer(curBody)
                            ? curBody
                            : Buffer.from(typeof curBody === 'string' ? curBody : JSON.stringify(curBody, null, 4), 'utf8');
                        try {
                            const checkObj = JSON.parse(_stStripBomBuf(rawBuf).toString('utf8'));
                            if (!checkObj || typeof checkObj !== 'object' || Array.isArray(checkObj)) {
                                throw new Error('Settings payload must be a JSON object');
                            }
                        } catch (parseErr) {
                            for (let i = 0; i < curWaiters.length; i++) curWaiters[i].reject(parseErr);
                            continue;
                        }
                        const existingCached = _stSettingsRamCache.get(pathToSettings);
                        if (existingCached && existingCached.rawBuf && existingCached.rawBuf.equals(rawBuf)) {
                            for (let i = 0; i < curWaiters.length; i++) curWaiters[i].resolve();
                            continue;
                        }
                        const tmpPath = \`\${pathToSettings}.sttmp.\${process.pid}.\${Date.now()}.\${Math.random().toString(36).slice(2, 7)}\`;
                        try {
                            await fs.promises.writeFile(tmpPath, rawBuf);
                            await fs.promises.rename(tmpPath, pathToSettings);
                        } catch {
                            try { await fs.promises.unlink(tmpPath); } catch {}
                            writeFileAtomicSync(pathToSettings, rawBuf);
                        }
                        try {
                            const fst = await fs.promises.stat(pathToSettings);
                            const activeOpenAIName = (typeof curBody === 'object' && !Buffer.isBuffer(curBody) && curBody ? curBody?.oai_settings?.preset_settings_openai : '') || _stExtractActiveOpenAINameFromBuf(rawBuf);
                            _stSettingsRamCache.set(pathToSettings, {
                                mtimeMs: fst.mtimeMs,
                                size: fst.size,
                                rawBuf,
                                isValidJson: true,
                                _raw: typeof curBody === 'string' ? curBody : null,
                                _escapedBuf: null,
                                _sha256: null,
                                activeOpenAIName,
                                get raw() { return _stGetSettingsRawStr(this); },
                                get sha256() { return _stGetSettingsSha256(this); },
                            });
                            _stEvictRespForPath(pathToSettings);
                        } catch {
                            _stSettingsRamCache.delete(pathToSettings);
                            _stEvictRespForPath(pathToSettings);
                        }
                        for (let i = 0; i < curWaiters.length; i++) curWaiters[i].resolve();
                    } catch (writeErr) {
                        for (let i = 0; i < curWaiters.length; i++) curWaiters[i].reject(writeErr);
                    }
                }
            } finally {
                state.running = false;
                if (state.latestBody === null && state.waiters.length === 0) {
                    _stSettingsWriteState.delete(pathToSettings);
                }
            }
        })();
    });
}`;
            if (!out.includes('_stSettingsRamCache')) {
                const settingsHelpers = `const _stSettingsRamCache = new Map();\nconst _stBackupHashCache = new Map();\nconst _stSettingsWriteState = new Map();\nfunction _stExtractActiveOpenAIName(raw) {\n    if (typeof raw !== 'string' || !raw) return '';\n    try {\n        const m = raw.match(/"preset_settings_openai"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"/);\n        if (m) return JSON.parse(\`"\${m[1]}"\`);\n    } catch {}\n    try {\n        return JSON.parse(raw)?.oai_settings?.preset_settings_openai || '';\n    } catch {\n        return '';\n    }\n}\n${_v6ReadAndWriteHelpers}\nasync function _stGetFileSha256Cached(filePath, st) {\n    const setHit = _stSettingsRamCache.get(filePath);\n    if (setHit && setHit.mtimeMs === st.mtimeMs && setHit.size === st.size) {\n        return setHit.sha256;\n    }\n    const hit = _stBackupHashCache.get(filePath);\n    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {\n        return hit.sha256;\n    }\n    const sha256 = await new Promise((resolve, reject) => {\n        const h = crypto.createHash('sha256');\n        const rs = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 });\n        rs.on('data', (c) => h.update(c));\n        rs.on('error', reject);\n        rs.on('end', () => resolve(h.digest('hex')));\n    });\n    if (_stBackupHashCache.size >= 64) _stBackupHashCache.delete(_stBackupHashCache.keys().next().value);\n    _stBackupHashCache.set(filePath, { mtimeMs: st.mtimeMs, size: st.size, sha256 });\n    return sha256;\n}\nasync function _stBackupUserSettingsAsync(handle, preventDuplicates) {\n    const userDirectories = getUserDirectories(handle);\n    try { await fs.promises.access(userDirectories.root); } catch { return; }\n    const sourceFile = path.join(userDirectories.root, SETTINGS_FILE);\n    let srcStat;\n    try { srcStat = await fs.promises.stat(sourceFile); } catch { return; }\n    if (preventDuplicates) {\n        try {\n            const prefix = getSettingsBackupFilePrefix(handle);\n            const entries = (await fs.promises.readdir(userDirectories.backups)).filter(x => x.startsWith(prefix));\n            if (entries.length > 0) {\n                const withTime = await Promise.all(entries.map(async (name) => {\n                    const full = path.join(userDirectories.backups, name);\n                    try { const st = await fs.promises.stat(full); return { full, ctime: st.ctimeMs, st }; } catch { return null; }\n                }));\n                const latest = withTime.filter(Boolean).sort((a, b) => b.ctime - a.ctime)[0];\n                if (latest && latest.st.size === srcStat.size) {\n                    const [h1, h2] = await Promise.all([\n                        _stGetFileSha256Cached(latest.full, latest.st),\n                        _stGetFileSha256Cached(sourceFile, srcStat),\n                    ]);\n                    if (h1 === h2) return;\n                }\n            }\n        } catch {}\n    }\n    const backupFile = path.join(userDirectories.backups, \`\${getSettingsBackupFilePrefix(handle)}\${generateTimestamp()}.json\`);\n    await fs.promises.mkdir(userDirectories.backups, { recursive: true });\n    await fs.promises.copyFile(sourceFile, backupFile);\n    removeOldBackups(userDirectories.backups, \`settings_\${handle}\`);\n}\n\n`;
                const routerExprAnchor = 'export const router = express.Router();';
                if (out.includes(routerExprAnchor)) {
                    out = out.replace(routerExprAnchor, settingsHelpers + routerExprAnchor);
                    didChange = true;
                }
                const oldThrottle = `const throttledAutoSave = _.throttle(() => backupUserSettings(handle, true), AUTOSAVE_INTERVAL);`;
                if (out.includes(oldThrottle)) {
                    out = out.replace(oldThrottle, `const throttledAutoSave = _.throttle(() => { setImmediate(() => { _stBackupUserSettingsAsync(handle, true).catch(() => {}); }); }, AUTOSAVE_INTERVAL);`);
                    didChange = true;
                }
                const oldSaveRoute = `router.post('/save', function (request, response) {\n    try {\n        const pathToSettings = path.join(request.user.directories.root, SETTINGS_FILE);\n        writeFileAtomicSync(pathToSettings, JSON.stringify(request.body, null, 4), 'utf8');\n        triggerAutoSave(request.user.profile.handle);\n        response.send({ result: 'ok' });\n    } catch (err) {\n        console.error(err);\n        response.send(err);\n    }\n});`;
                const newSaveRoute = `router.post('/save', async function (request, response) {\n    try {\n        const pathToSettings = path.join(request.user.directories.root, SETTINGS_FILE);\n        const _stQueues = (globalThis.__ST_SETTINGS_FILE_QUEUES__ ||= new Map());\n        const _prevQ = _stQueues.get(pathToSettings) || Promise.resolve();\n        const _saveTask = _prevQ.catch(() => {}).then(() => _stWriteSettingsCoalesced(pathToSettings, typeof request._stRawSettingsJson === 'string' ? request._stRawSettingsJson : request.body));\n        _stQueues.set(pathToSettings, _saveTask);\n        _saveTask.finally(() => { if (_stQueues.get(pathToSettings) === _saveTask) _stQueues.delete(pathToSettings); }).catch(() => {});\n        await _saveTask;\n        triggerAutoSave(request.user.profile.handle);\n        response.send({ result: 'ok' });\n    } catch (err) {\n        console.error(err);\n        response.status(400).send({ error: err?.message || 'Settings save failed' });\n    }\n});`;
                if (out.includes(oldSaveRoute)) {
                    out = out.replace(oldSaveRoute, newSaveRoute);
                    didChange = true;
                }
                const oldGetSettingsRead = `    let settings;\n    try {\n        const pathToSettings = path.join(request.user.directories.root, SETTINGS_FILE);\n        settings = fs.readFileSync(pathToSettings, 'utf8');`;
                const newGetSettingsRead = `    let settings;\n    let _stSettingsEntry = null;\n    let _stPathToSettings = '';\n    try {\n        _stPathToSettings = path.join(request.user.directories.root, SETTINGS_FILE);\n        _stSettingsEntry = _stReadSettingsCached(_stPathToSettings);\n    } catch (e) {\n        return response.sendStatus(500);\n    }`;
                if (out.includes(oldGetSettingsRead)) {
                    const fullReadBlock = `    let settings;\n    try {\n        const pathToSettings = path.join(request.user.directories.root, SETTINGS_FILE);\n        settings = fs.readFileSync(pathToSettings, 'utf8');\n    } catch (e) {\n        return response.sendStatus(500);\n    }`;
                    if (out.includes(fullReadBlock)) out = out.replace(fullReadBlock, newGetSettingsRead);
                    else out = out.replace(oldGetSettingsRead, newGetSettingsRead);
                    didChange = true;
                }
                const oldLazyExtract = `        try {\n            activeOpenAIName = JSON.parse(settings)?.oai_settings?.preset_settings_openai || '';\n        } catch {}`;
                const newLazyExtract = `        try {\n            activeOpenAIName = _stSettingsEntry?.activeOpenAIName || (JSON.parse(_stGetSettingsRawStr(_stSettingsEntry))?.oai_settings?.preset_settings_openai || '');\n        } catch {}`;
                if (out.includes(oldLazyExtract)) {
                    out = out.replace(oldLazyExtract, newLazyExtract);
                    didChange = true;
                }
                const oldMakeSnap = `        backupUserSettings(request.user.profile.handle, false);`;
                if (out.includes(oldMakeSnap)) {
                    out = out.replace(oldMakeSnap, `        await _stBackupUserSettingsAsync(request.user.profile.handle, false);`);
                    didChange = true;
                }
                const oldRestoreCopy = `        fs.copyFileSync(snapshotPath, pathToSettings);\n\n        response.sendStatus(204);`;
                if (out.includes(oldRestoreCopy)) {
                    out = out.replace(oldRestoreCopy, `        fs.copyFileSync(snapshotPath, pathToSettings);\n        _stSettingsRamCache.delete(pathToSettings);\n        _stEvictRespForPath(pathToSettings);\n\n        response.sendStatus(204);`);
                    didChange = true;
                }
            } else if (!out.includes('_stSettingsHyperV6')) {
                const rwStart = out.indexOf('function _stReadSettingsCached(');
                const rwEnd = out.indexOf('async function _stGetFileSha256Cached(');
                if (rwStart >= 0 && rwEnd > rwStart) {
                    out = out.slice(0, rwStart) + _v6ReadAndWriteHelpers + '\n' + out.slice(rwEnd);
                    didChange = true;
                }
                const shaCheckOld = 'if (setHit && setHit.mtimeMs === st.mtimeMs && setHit.size === st.size && setHit.sha256) {';
                if (out.includes(shaCheckOld)) {
                    out = out.replace(shaCheckOld, 'if (setHit && setHit.mtimeMs === st.mtimeMs && setHit.size === st.size) {');
                    didChange = true;
                }
                const v53ReadTry = `    let settings;\n    let _stSettingsEntry = null;\n    try {\n        const pathToSettings = path.join(request.user.directories.root, SETTINGS_FILE);\n        _stSettingsEntry = _stReadSettingsCached(pathToSettings);\n        settings = _stSettingsEntry.raw;\n    } catch (e) {\n        return response.sendStatus(500);\n    }`;
                const v6ReadTry = `    let settings;\n    let _stSettingsEntry = null;\n    let _stPathToSettings = '';\n    try {\n        _stPathToSettings = path.join(request.user.directories.root, SETTINGS_FILE);\n        _stSettingsEntry = _stReadSettingsCached(_stPathToSettings);\n    } catch (e) {\n        return response.sendStatus(500);\n    }`;
                if (out.includes(v53ReadTry)) {
                    out = out.replace(v53ReadTry, v6ReadTry);
                    didChange = true;
                }
                const v53LazyActive = `activeOpenAIName = (_stSettingsEntry?.activeOpenAIName || '') || (JSON.parse(settings)?.oai_settings?.preset_settings_openai || '');`;
                if (out.includes(v53LazyActive)) {
                    out = out.replace(v53LazyActive, `activeOpenAIName = _stSettingsEntry?.activeOpenAIName || (JSON.parse(_stGetSettingsRawStr(_stSettingsEntry))?.oai_settings?.preset_settings_openai || '');`);
                    didChange = true;
                }
                if (out.includes('_stSettingsRamCache.delete(pathToSettings);') && !out.includes('_stEvictRespForPath(pathToSettings);')) {
                    out = out.replace('_stSettingsRamCache.delete(pathToSettings);', '_stSettingsRamCache.delete(pathToSettings);\n        _stEvictRespForPath(pathToSettings);');
                    didChange = true;
                }
            }

            if (!out.includes('_stSettingsRespBufCache.get(')) {
                const getPos = out.indexOf("router.post('/get'");
                const snapPos = getPos >= 0 ? out.indexOf("router.post('/get-snapshots'", getPos) : -1;
                if (getPos >= 0 && snapPos > getPos) {
                    let seg = out.slice(getPos, snapPos);
                    const readEndMarker = `_stSettingsEntry = _stReadSettingsCached(_stPathToSettings);\n    } catch (e) {\n        return response.sendStatus(500);\n    }`;
                    const cacheCheckBlock = `${readEndMarker}
    const _stWantsLazyOai = request.body?.st_lazy_openai === true;
    const _stWantsRawObj = request.body?.st_raw_settings_obj === true && _stSettingsEntry?.isValidJson === true && _stSettingsEntry?.rawBuf?.length > 0;
    const _stActiveOai = _stSettingsEntry?.activeOpenAIName || '';
    const _stDirsSig = _stBuildSettingsDirsSig(request.user.directories, _stWantsLazyOai, _stActiveOai);
    const _stRestKey = \`\${request.user?.profile?.handle || 'default'}|\${_stWantsLazyOai ? 1 : 0}|\${_stActiveOai}|\${_stDirsSig}|\${globalThis.__ST_SETTINGS_RESP_EPOCH__ || 0}\`;
    const _stRespKey = \`\${_stPathToSettings}|\${_stSettingsEntry.mtimeMs}|\${_stSettingsEntry.size}|\${_stWantsRawObj ? 1 : 0}|\${_stRestKey}\`;
    const _stFullHit = _stSettingsRespBufCache.get(_stRespKey);
    if (_stFullHit) {
        return _stSendJsonBufFast(request, response, _stFullHit);
    }
    const _stRestHit = _stSettingsRestBufCache.get(_stRestKey);
    if (_stRestHit) {
        const _stHeadBuf = Buffer.from(_stWantsRawObj ? '{"settings_obj":' : '{"settings":', 'utf8');
        const _stMidBuf = _stWantsRawObj ? _stStripBomBuf(_stSettingsEntry.rawBuf) : _stGetSettingsEscapedBuf(_stSettingsEntry);
        const _stBuiltBuf = Buffer.concat([_stHeadBuf, _stMidBuf, _stRestHit]);
        if (_stSettingsRespBufCache.size >= 4) _stSettingsRespBufCache.delete(_stSettingsRespBufCache.keys().next().value);
        _stSettingsRespBufCache.set(_stRespKey, _stBuiltBuf);
        return _stSendJsonBufFast(request, response, _stBuiltBuf);
    }`;
                    if (seg.includes(readEndMarker)) {
                        seg = seg.replace(readEndMarker, cacheCheckBlock);
                    }
                    const oldV53SendTail = `    if (_stSettingsEntry?.escapedJson) {\n        return response.type('application/json').send('{"settings":' + _stSettingsEntry.escapedJson + ',' + JSON.stringify(_stSettingsRest).slice(1));\n    }\n    return response.send({ settings, ..._stSettingsRest });`;
                    const newV6SendTail = `    const _stTailBuf = Buffer.from(',' + JSON.stringify(_stSettingsRest).slice(1), 'utf8');
    if (_stSettingsRestBufCache.size >= 8) _stSettingsRestBufCache.delete(_stSettingsRestBufCache.keys().next().value);
    _stSettingsRestBufCache.set(_stRestKey, _stTailBuf);
    const _stHeadBuf = Buffer.from(_stWantsRawObj ? '{"settings_obj":' : '{"settings":', 'utf8');
    const _stMidBuf = _stWantsRawObj ? _stStripBomBuf(_stSettingsEntry.rawBuf) : _stGetSettingsEscapedBuf(_stSettingsEntry);
    const _stFullBuf = Buffer.concat([_stHeadBuf, _stMidBuf, _stTailBuf]);
    if (_stSettingsRespBufCache.size >= 4) _stSettingsRespBufCache.delete(_stSettingsRespBufCache.keys().next().value);
    _stSettingsRespBufCache.set(_stRespKey, _stFullBuf);
    return _stSendJsonBufFast(request, response, _stFullBuf);`;
                    if (seg.includes(oldV53SendTail)) {
                        seg = seg.replace(oldV53SendTail, newV6SendTail);
                    } else {
                        const sendHead = '\n    response.send({\n        settings,';
                        const hIdx = seg.indexOf(sendHead);
                        const endIdx = hIdx >= 0 ? seg.indexOf('\n    });', hIdx) : -1;
                        if (hIdx >= 0 && endIdx > hIdx) {
                            seg = seg.slice(0, hIdx)
                                + '\n    const _stSettingsRest = {'
                                + seg.slice(hIdx + sendHead.length, endIdx)
                                + '\n    };\n'
                                + newV6SendTail
                                + seg.slice(endIdx + '\n    });'.length);
                        }
                    }
                    out = out.slice(0, getPos) + seg + out.slice(snapPos);
                    didChange = true;
                }
            }

            const oldInitFn = `export async function init() {\n    await backupSettings();\n}`;
            const newInitFn = `export async function init() {\n    setImmediate(() => {\n        Promise.resolve(backupSettings()).catch(() => {});\n    });\n}`;
            if (out.includes(oldInitFn)) {
                out = out.replace(oldInitFn, newInitFn);
                didChange = true;
            }

            return didChange ? { status: 'applied', content: out } : { status: 'already_applied' };
        });
        if (rSet.changed) appliedParts.push('RAM cache thư mục Preset & Config (bỏ đọc đĩa + JSON.parse thừa mỗi lần F5)');
        if (rSet.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_ram_caches', rel: 'src/endpoints/settings.js', needle: 'readPresetsFromDirectory' });
        if (rSet.status === 'failed') failedParts.push(rSet.reason);

        // C. src/endpoints/thumbnails.js — Live-resizable byte-capped Node.js/Bun RAM cache + cached ETag / 304 + missing-file negative cache (v11.4.0)
        const thumbPath = path.join(stPath, 'src/endpoints/thumbnails.js');
        if (fs.existsSync(thumbPath)) {
            const rThumb = await patchJsFile(backup, thumbPath, (src) => {
                if (isCoreHookApplied('patch_ram_caches', 'src/endpoints/thumbnails.js', src)) return { status: 'already_applied' };
                const liveThumbDecl = `const thumbRamCache = new Map();\nconst _stThumbMissingCache = new Map();\nconst _ST_THUMB_MISSING_TTL_MS = 30000;\nlet thumbRamBytes = 0;\nlet thumbHits = 0;\nlet thumbMisses = 0;\nfunction _stGetThumbSavedCfg() {\n    if (globalThis.__ST_SERVER_RAM_CFG__ !== undefined) return globalThis.__ST_SERVER_RAM_CFG__;\n    try {\n        const p = path.join(process.cwd(), 'st-server-ram.json');\n        globalThis.__ST_SERVER_RAM_CFG__ = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;\n    } catch {\n        globalThis.__ST_SERVER_RAM_CFG__ = null;\n    }\n    return globalThis.__ST_SERVER_RAM_CFG__;\n}\nfunction _calcThumbRamMaxBytes(mb) {\n    if (process.platform === 'android') return Math.max(12, Math.min(64, Math.round(mb * 0.03))) * 1024 * 1024;\n    return Math.max(16, Math.min(512, Math.round(mb * 0.04))) * 1024 * 1024;\n}\nlet thumbRamMaxBytes = (() => {\n    const cfg = _stGetThumbSavedCfg();\n    const _thumbMax = process.platform === 'android' ? 96 : 512;\n    if (cfg?.mode === 'custom' && Number.isFinite(Number(cfg.caches?.thumbnailsMB))) {\n        return Math.max(0, Math.min(_thumbMax, Math.round(Number(cfg.caches.thumbnailsMB)))) * 1024 * 1024;\n    }\n    return _calcThumbRamMaxBytes(Number(process.env.ST_SERVER_RAM_BUDGET_MB) || Math.round((os.totalmem() / 1048576) * 0.25));\n})();\nfunction _evictThumbsToCap() {\n    if (thumbRamMaxBytes <= 0) {\n        thumbRamCache.clear();\n        thumbRamBytes = 0;\n        return;\n    }\n    while (thumbRamBytes > thumbRamMaxBytes && thumbRamCache.size > 0) {\n        const k = thumbRamCache.keys().next().value;\n        const old = thumbRamCache.get(k);\n        thumbRamBytes = Math.max(0, thumbRamBytes - (old?.size || 0));\n        thumbRamCache.delete(k);\n    }\n}\n(globalThis.__ST_SERVER_RAM_BUS__ ||= { caches: {} }).caches.thumbnails = {\n    getStats: () => ({\n        usedBytes: thumbRamBytes,\n        maxBytes: thumbRamMaxBytes,\n        entries: thumbRamCache.size,\n        hits: thumbHits,\n        misses: thumbMisses,\n    }),\n    setBudgetMB: (mb) => {\n        thumbRamMaxBytes = _calcThumbRamMaxBytes(mb);\n        _evictThumbsToCap();\n    },\n    setDirectCap: (mb) => {\n        const _thumbMax = process.platform === 'android' ? 96 : 512;\n        thumbRamMaxBytes = Math.max(0, Math.min(_thumbMax, Math.round(Number(mb) || 0))) * 1024 * 1024;\n        _evictThumbsToCap();\n    },\n    clear: () => {\n        thumbRamCache.clear();\n        _stThumbMissingCache.clear();\n        thumbRamBytes = 0;\n        thumbHits = 0;\n        thumbMisses = 0;\n    },\n};\nfunction invalidateThumbRamCache(p) {\n    _stThumbMissingCache.clear();\n    const prev = thumbRamCache.get(p);\n    if (prev) {\n        thumbRamBytes = Math.max(0, thumbRamBytes - prev.size);\n        thumbRamCache.delete(p);\n    }\n}\n// [ST-LagFix v5.2.0] _stThumbEtagV52\nfunction _detectThumbCt(buf) {\n    const isPng = buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50;\n    const isWebp = buf.length >= 12 && buf[0] === 0x52 && buf[8] === 0x57;\n    return isPng ? 'image/png' : (isWebp ? 'image/webp' : 'image/jpeg');\n}\nfunction readThumbEntryCached(filePath) {\n    const st = fs.statSync(filePath);\n    const etag = 'W/"' + st.size.toString(16) + '-' + Math.floor(st.mtimeMs).toString(16) + '"';\n    if (thumbRamMaxBytes <= 0) {\n        const buf = fs.readFileSync(filePath);\n        return { buf, etag, contentType: _detectThumbCt(buf) };\n    }\n    const hit = thumbRamCache.get(filePath);\n    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {\n        thumbRamCache.delete(filePath);\n        thumbRamCache.set(filePath, hit);\n        thumbHits++;\n        return hit;\n    }\n    thumbMisses++;\n    const buf = fs.readFileSync(filePath);\n    const contentType = _detectThumbCt(buf);\n    const entry = { mtimeMs: st.mtimeMs, size: buf.length, buf, etag, contentType };\n    if (buf.length > 0 && buf.length <= Math.min(2 * 1024 * 1024, thumbRamMaxBytes)) {\n        if (hit) {\n            thumbRamBytes = Math.max(0, thumbRamBytes - hit.size);\n            thumbRamCache.delete(filePath);\n        }\n        while (thumbRamBytes + buf.length > thumbRamMaxBytes && thumbRamCache.size > 0) {\n            const k = thumbRamCache.keys().next().value;\n            const old = thumbRamCache.get(k);\n            thumbRamBytes = Math.max(0, thumbRamBytes - (old?.size || 0));\n            thumbRamCache.delete(k);\n        }\n        thumbRamCache.set(filePath, entry);\n        thumbRamBytes += buf.length;\n    }\n    return entry;\n}\nfunction readThumbBufferCached(filePath) {\n    return readThumbEntryCached(filePath).buf;\n}\n\n`;
                const routerAnchor = 'export const publicRouter = express.Router();';
                const newServeEtag = `        if (fs.existsSync(pathToCachedFile)) {\n            invalidateFirefoxCache(pathToCachedFile, request, response);\n            try {\n                const _tEnt = readThumbEntryCached(pathToCachedFile);\n                const _ifNoneMatch = request.headers['if-none-match'];\n                if (_ifNoneMatch && _ifNoneMatch === _tEnt.etag && !response.getHeader('Cache-Control')) {\n                    response.setHeader('ETag', _tEnt.etag);\n                    response.setHeader('Cache-Control', 'private, max-age=3600, must-revalidate');\n                    return response.sendStatus(304);\n                }\n                response.setHeader('ETag', _tEnt.etag);\n                if (!response.getHeader('Cache-Control')) {\n                    response.setHeader('Cache-Control', 'private, max-age=3600, must-revalidate');\n                }\n                response.setHeader('Content-Type', _tEnt.contentType);\n                return response.send(_tEnt.buf);\n            } catch {\n                return response.sendFile(file, { root: thumbnailFolder, dotfiles: 'allow' });\n            }\n        }`;
                const oldV51Serve = `        if (fs.existsSync(pathToCachedFile)) {\n            invalidateFirefoxCache(pathToCachedFile, request, response);\n            try {\n                const _tBuf = readThumbBufferCached(pathToCachedFile);\n                const _isPng = _tBuf.length >= 4 && _tBuf[0] === 0x89 && _tBuf[1] === 0x50;\n                const _isWebp = _tBuf.length >= 12 && _tBuf[0] === 0x52 && _tBuf[8] === 0x57;\n                response.setHeader('Content-Type', _isPng ? 'image/png' : (_isWebp ? 'image/webp' : 'image/jpeg'));\n                return response.send(_tBuf);\n            } catch {\n                return response.sendFile(file, { root: thumbnailFolder, dotfiles: 'allow' });\n            }\n        }`;
                const serveAnchor = `        if (fs.existsSync(pathToCachedFile)) {\n            invalidateFirefoxCache(pathToCachedFile, request, response);\n            return response.sendFile(file, { root: thumbnailFolder, dotfiles: 'allow' });\n        }`;
                const oldMissingCheck = `        if (!fs.existsSync(pathToOriginalFile)) {\n            console.error(\`[generateThumbnail] Cannot generate thumbnail, original file not found: \${pathToOriginalFile}\`);\n            return { path: null, aspectRatio: null, resolution: null };\n        }`;
                const newMissingCheck = `        // [ST-LagFix v11.4.0] _stThumbMissingCacheV114\n        const _stMissAt = _stThumbMissingCache.get(pathToOriginalFile);\n        if (_stMissAt && (Date.now() - _stMissAt) < _ST_THUMB_MISSING_TTL_MS) {\n            return { path: null, aspectRatio: null, resolution: null };\n        }\n        if (!fs.existsSync(pathToOriginalFile)) {\n            if (_stThumbMissingCache.size >= 500) _stThumbMissingCache.delete(_stThumbMissingCache.keys().next().value);\n            _stThumbMissingCache.set(pathToOriginalFile, Date.now());\n            console.error(\`[generateThumbnail] Cannot generate thumbnail, original file not found: \${pathToOriginalFile}\`);\n            return { path: null, aspectRatio: null, resolution: null };\n        }\n        if (_stMissAt) _stThumbMissingCache.delete(pathToOriginalFile);`;
                let out = src;
                let changed = false;
                if (out.includes('const thumbRamCache = new Map()')) {
                    const sIdx = out.indexOf('const thumbRamCache = new Map();');
                    const eIdx = out.indexOf(routerAnchor, sIdx);
                    if (sIdx >= 0 && eIdx > sIdx && !out.includes('_stThumbMissingCache')) {
                        out = out.slice(0, sIdx) + liveThumbDecl + out.slice(eIdx);
                        changed = true;
                    }
                    if (out.includes(oldV51Serve)) {
                        out = out.replace(oldV51Serve, newServeEtag);
                        changed = true;
                    }
                    if (out.includes(oldMissingCheck)) {
                        out = out.replace(oldMissingCheck, () => newMissingCheck);
                        changed = true;
                    }
                    return changed ? { status: 'applied', content: out } : { status: 'already_applied' };
                }
                if (!src.includes(serveAnchor) || !src.includes(routerAnchor)) return { status: 'incompatible' };
                if (!out.includes("import os from 'node:os';") && !out.includes("import os from 'os';")) {
                    out = out.replace("import fs from 'node:fs';", "import fs from 'node:fs';\nimport os from 'node:os';");
                }
                out = out.replace(routerAnchor, liveThumbDecl + routerAnchor);
                out = out.replace(serveAnchor, newServeEtag);
                if (out.includes(oldMissingCheck)) {
                    out = out.replace(oldMissingCheck, () => newMissingCheck);
                }
                out = out.replace('    if (fs.existsSync(pathToThumbnail)) {\n        fs.unlinkSync(pathToThumbnail);\n    }', '    invalidateThumbRamCache(pathToThumbnail);\n    if (fs.existsSync(pathToThumbnail)) {\n        fs.unlinkSync(pathToThumbnail);\n    }');
                out = out.replace('        writeFileAtomicSync(pathToCachedFile, buffer);', '        writeFileAtomicSync(pathToCachedFile, buffer);\n        invalidateThumbRamCache(pathToCachedFile);');
                return { status: 'applied', content: out };
            });
            if (rThumb.changed) appliedParts.push('RAM cache ảnh Thumbnail/Avatar (0ms từ Node.js RAM, 0 MB trình duyệt)');
            if (rThumb.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_ram_caches', rel: 'src/endpoints/thumbnails.js', needle: 'publicRouter.get' });
            if (rThumb.status === 'failed') failedParts.push(rThumb.reason);
        }

        // D (v6.2.0): public/script.js — Time-sliced + coalesced + No-Op Diff Guard for saveSettings()
        const cliSettingsScript = path.join(stPath, 'public/script.js');
        if (fs.existsSync(cliSettingsScript)) {
            const rCliSet = await patchJsFile(backup, cliSettingsScript, (src) => {
                let out = src;
                const brokenAnchor = 'export let _stLastSavedSettingsBody = null;\nasync function saveSettings(loopCounter = 0) {';
                const fixedAnchor = 'let _stLastSavedSettingsBody = null;\nexport async function saveSettings(loopCounter = 0) {';
                if (out.includes(brokenAnchor)) {
                    out = out.replace(brokenAnchor, fixedAnchor);
                }
                if (isCoreHookApplied('patch_ram_caches', 'public/script.js', out)) {
                    return { status: 'already_applied' };
                }
                const fnAnchor = 'export async function saveSettings(loopCounter = 0) {';
                const v62SlicedHelpers = `// [ST-LagFix v6.2.0] _stSlicedSettingsSaveV62: time-sliced JSON serializer & single-flight saveSettings()
let _stLastSavedSettingsBody = null;
let _stSettingsSaveInFlight = false;
let _stSettingsSaveQueued = false;
async function _stStringifyObjSliced(obj, sliceSubKey, budgetMs = 8) {
    const keys = Object.keys(obj);
    const parts = ['{'];
    let first = true;
    let t0 = performance.now();
    for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const v = obj[k];
        if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
        let valStr;
        if (sliceSubKey && k === sliceSubKey && v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype && typeof v.toJSON !== 'function') {
            valStr = await _stStringifyObjSliced(v, null, budgetMs);
        } else {
            valStr = JSON.stringify(v);
        }
        if (valStr === undefined) continue;
        if (!first) parts.push(',');
        first = false;
        parts.push(JSON.stringify(k), ':', valStr);
        if (performance.now() - t0 > budgetMs) {
            await new Promise((r) => setTimeout(r, 0));
            t0 = performance.now();
        }
    }
    parts.push('}');
    return parts.join('');
}
`;
                const v70SlicedHelpers = `// [ST-LagFix v7.0.0] _stSlicedSettingsSaveV7: scroll-aware time-sliced JSON serializer & single-flight saveSettings()
let _stLastSavedSettingsBody = null;
let _stSettingsSaveInFlight = false;
let _stSettingsSaveQueued = false;
async function _stStringifyObjSliced(obj, sliceSubKey, budgetMs = 6) {
    const keys = Object.keys(obj);
    const parts = ['{'];
    let first = true;
    let t0 = performance.now();
    for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const v = obj[k];
        if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
        let valStr;
        if (sliceSubKey && k === sliceSubKey && v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype && typeof v.toJSON !== 'function') {
            valStr = await _stStringifyObjSliced(v, null, budgetMs);
        } else {
            valStr = JSON.stringify(v);
        }
        if (valStr === undefined) continue;
        if (!first) parts.push(',');
        first = false;
        parts.push(JSON.stringify(k), ':', valStr);
        if (performance.now() - t0 > budgetMs || (typeof window !== 'undefined' && window.__ST_IS_SCROLLING__)) {
            if (typeof window !== 'undefined' && window.__ST_IS_SCROLLING__ && typeof window.__ST_WAIT_SCROLL_IDLE__ === 'function') {
                await window.__ST_WAIT_SCROLL_IDLE__(900);
            } else {
                await new Promise((r) => setTimeout(r, 0));
            }
            t0 = performance.now();
        }
    }
    parts.push('}');
    return parts.join('');
}
`;
                const slicedHelpers = `// [ST-LagFix v11.3.0] _stSlicedSettingsSaveV7 _stSlicedSettingsSaveV113: deep scroll/stream-aware time-sliced JSON serializer & single-flight saveSettings()
let _stLastSavedSettingsBody = null;
let _stSettingsSaveInFlight = false;
let _stSettingsSaveQueued = false;
async function _stYieldSettingsSlice() {
    if (typeof window !== 'undefined' && window.__ST_IS_SCROLLING__ && typeof window.__ST_WAIT_SCROLL_IDLE__ === 'function') {
        await window.__ST_WAIT_SCROLL_IDLE__(900);
    } else if (typeof window !== 'undefined' && window.__ST_STREAM_ACTIVE__ === true) {
        await new Promise((r) => setTimeout(r, 16));
    } else {
        await new Promise((r) => setTimeout(r, 0));
    }
}
async function _stStringifyObjSliced(obj, sliceSubKey, budgetMs = 4, _depth = 0) {
    if (obj === null || typeof obj !== 'object' || typeof obj.toJSON === 'function') {
        return JSON.stringify(obj);
    }
    const maxBudget = Math.max(2, Math.min(Number(budgetMs) || 4, 6));
    if (Array.isArray(obj)) {
        const parts = ['['];
        let t0 = performance.now();
        for (let i = 0; i < obj.length; i++) {
            if (i > 0) parts.push(',');
            const el = obj[i];
            if (el === undefined || typeof el === 'function' || typeof el === 'symbol') {
                parts.push('null');
            } else if (_depth < 4 && el && typeof el === 'object' && typeof el.toJSON !== 'function' && (Array.isArray(el) || Object.getPrototypeOf(el) === Object.prototype)) {
                const sub = await _stStringifyObjSliced(el, null, maxBudget, _depth + 1);
                parts.push(sub === undefined ? 'null' : sub);
            } else {
                const es = JSON.stringify(el);
                parts.push(es === undefined ? 'null' : es);
            }
            if (performance.now() - t0 > maxBudget || (typeof window !== 'undefined' && window.__ST_IS_SCROLLING__)) {
                await _stYieldSettingsSlice();
                t0 = performance.now();
            }
        }
        parts.push(']');
        return parts.join('');
    }
    const keys = Object.keys(obj);
    const parts = ['{'];
    let first = true;
    let t0 = performance.now();
    for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const v = obj[k];
        if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
        let valStr;
        const canRecurse = v && typeof v === 'object' && typeof v.toJSON !== 'function' && (
            (sliceSubKey && k === sliceSubKey && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype)
            || (_depth > 0 && _depth < 4 && (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype))
        );
        if (canRecurse) {
            valStr = await _stStringifyObjSliced(v, null, maxBudget, _depth + 1);
        } else {
            valStr = JSON.stringify(v);
        }
        if (valStr === undefined) continue;
        if (!first) parts.push(',');
        first = false;
        parts.push(JSON.stringify(k), ':', valStr);
        if (performance.now() - t0 > maxBudget || (typeof window !== 'undefined' && window.__ST_IS_SCROLLING__)) {
            await _stYieldSettingsSlice();
            t0 = performance.now();
        }
    }
    parts.push('}');
    return parts.join('');
}
`;
                const v531Post = `    try {\n        // [ST-LagFix v5.3.1] _stSettingsNoopGuardV53\n        const _stSettingsBody = JSON.stringify(payload);\n        if (_stLastSavedSettingsBody !== null && _stSettingsBody === _stLastSavedSettingsBody) {\n            settings = payload;\n            await eventSource.emit(event_types.SETTINGS_UPDATED);\n            return;\n        }\n        const saveSettingsRequest = await compressRequest({\n            method: 'POST',\n            headers: getRequestHeaders(),\n            body: _stSettingsBody,\n            cache: 'no-cache',\n        });\n        const result = await fetch('/api/settings/save', saveSettingsRequest);\n\n        if (!result.ok) {\n            throw new Error(\`Failed to save settings: \${result.statusText}\`);\n        }\n\n        _stLastSavedSettingsBody = _stSettingsBody;\n        settings = payload;\n        await eventSource.emit(event_types.SETTINGS_UPDATED);\n    } catch (error) {\n        console.error('Error saving settings:', error);\n        toastr.error(t\`Check the server connection and reload the page to prevent data loss.\`, t\`Settings could not be saved\`);\n    }\n}`;
                const v530Post = v531Post.replace('// [ST-LagFix v5.3.1] _stSettingsNoopGuardV53', '// [ST-LagFix v5.3.0] _stSettingsNoopGuardV53');
                const matchedV53Post = out.includes(v531Post) ? v531Post : (out.includes(v530Post) ? v530Post : null);
                const stockPost = `    try {\n        const saveSettingsRequest = await compressRequest({\n            method: 'POST',\n            headers: getRequestHeaders(),\n            body: JSON.stringify(payload),\n            cache: 'no-cache',\n        });\n        const result = await fetch('/api/settings/save', saveSettingsRequest);\n\n        if (!result.ok) {\n            throw new Error(\`Failed to save settings: \${result.statusText}\`);\n        }\n\n        settings = payload;\n        await eventSource.emit(event_types.SETTINGS_UPDATED);\n    } catch (error) {\n        console.error('Error saving settings:', error);\n        toastr.error(t\`Check the server connection and reload the page to prevent data loss.\`, t\`Settings could not be saved\`);\n    }\n}`;
                const newPost = `    if (_stSettingsSaveInFlight) {\n        _stSettingsSaveQueued = true;\n        return;\n    }\n    _stSettingsSaveInFlight = true;\n    try {\n        // [ST-LagFix v7.0.0] _stSettingsNoopGuardV53 + scroll-aware time-sliced serialization\n        const _stSettingsBody = await _stStringifyObjSliced(payload, 'extension_settings', 6);\n        if (_stLastSavedSettingsBody !== null && _stSettingsBody === _stLastSavedSettingsBody) {\n            settings = payload;\n            await eventSource.emit(event_types.SETTINGS_UPDATED);\n            return;\n        }\n        const saveSettingsRequest = await compressRequest({\n            method: 'POST',\n            headers: getRequestHeaders(),\n            body: _stSettingsBody,\n            cache: 'no-cache',\n        });\n        const result = await fetch('/api/settings/save', saveSettingsRequest);\n\n        if (!result.ok) {\n            throw new Error(\`Failed to save settings: \${result.statusText}\`);\n        }\n\n        _stLastSavedSettingsBody = _stSettingsBody;\n        settings = payload;\n        await eventSource.emit(event_types.SETTINGS_UPDATED);\n    } catch (error) {\n        console.error('Error saving settings:', error);\n        toastr.error(t\`Check the server connection and reload the page to prevent data loss.\`, t\`Settings could not be saved\`);\n    } finally {\n        _stSettingsSaveInFlight = false;\n        if (_stSettingsSaveQueued) {\n            _stSettingsSaveQueued = false;\n            setTimeout(() => { saveSettings(); }, 50);\n        }\n    }\n}`;
                if (!out.includes(fnAnchor)) return { status: 'incompatible' };
                if (out.includes(v70SlicedHelpers)) {
                    out = out.replace(v70SlicedHelpers, () => slicedHelpers);
                    return { status: 'applied', content: out };
                }
                if (out.includes(v62SlicedHelpers)) {
                    out = out.replace(v62SlicedHelpers, () => slicedHelpers);
                    out = out.replace("await _stStringifyObjSliced(payload, 'extension_settings', 8)", "await _stStringifyObjSliced(payload, 'extension_settings', 6)");
                    return { status: 'applied', content: out };
                }
                const oldSlicedRe = /\/\/ \[ST-LagFix v(?:6\.2\.0|7\.0\.0)\] _stSlicedSettingsSaveV(?:62|7):[^\n]*\r?\nlet _stLastSavedSettingsBody = null;\r?\nlet _stSettingsSaveInFlight = false;\r?\nlet _stSettingsSaveQueued = false;\r?\nasync function _stStringifyObjSliced\([\s\S]*?\r?\n\}\r?\n/;
                if (oldSlicedRe.test(out)) {
                    out = out.replace(oldSlicedRe, () => slicedHelpers);
                    return { status: 'applied', content: out };
                }
                const oldDeclV53 = 'let _stLastSavedSettingsBody = null;\nexport async function saveSettings(loopCounter = 0) {';
                if (out.includes(oldDeclV53) && matchedV53Post) {
                    out = out.replace(oldDeclV53, () => slicedHelpers + fnAnchor);
                    out = out.replace(matchedV53Post, () => newPost);
                    return { status: 'applied', content: out };
                }
                if (out.includes(stockPost)) {
                    out = out.replace(fnAnchor, () => slicedHelpers + fnAnchor);
                    out = out.replace(stockPost, () => newPost);
                    return { status: 'applied', content: out };
                }
                return { status: 'incompatible' };
            });
            if (rCliSet.changed) appliedParts.push('Chia lát & gộp saveSettings() + No-Op Diff Guard v6.2.0');
            if (rCliSet.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_ram_caches', rel: 'public/script.js', needle: 'saveSettings' });
            if (rCliSet.status === 'failed') failedParts.push(rCliSet.reason);
        }

        const incompRam = incompatibleFiles.filter((f) => f.checkId === 'patch_ram_caches');
        if (failedParts.length > 0) {
            results.push({ id: 'patch_ram_caches', status: 'failed', message: failedParts.join('; ') });
        } else if (appliedParts.length > 0) {
            results.push({ id: 'patch_ram_caches', status: 'applied', message: `Đã bật: ${appliedParts.join('; ')}.` });
        } else if (incompRam.length > 0) {
            results.push({ id: 'patch_ram_caches', status: 'incompatible', message: `Lệch cấu trúc ở ${incompRam.map((f) => f.rel).join(', ')} — cần đưa về bản gốc ST hoặc Cài lại sạch.` });
        } else {
            results.push({ id: 'patch_ram_caches', status: 'skipped', message: 'RAM cache World Info & Preset đã được bật trước đó.' });
        }
    }

    // =========================================================================
}

export async function applyOpenAiPresetsLazyPatch(ctx) {
    const { stPath, selected, backup, results, incompatibleFiles } = ctx;
    if (selected.has('patch_openai_presets_lazy')) {
        const appliedParts = [];
        const failedParts = [];

        // A. src/endpoints/presets.js — POST /api/presets/st-get-openai with live-resizable zero-copy Buffer RAM cache + async atomic /save (v6.0.0)
        const presetsEpPath = path.join(stPath, 'src/endpoints/presets.js');
        const rPre = await patchJsFile(backup, presetsEpPath, (src) => {
            if (isCoreHookApplied('patch_openai_presets_lazy', 'src/endpoints/presets.js', src) && !src.includes("if (_stPresetWriteQueues.get(fullpath) === next) _stPresetWriteQueues.delete(fullpath);\n    });")) {
                return { status: 'already_applied' };
            }
            const anchor = 'export const router = express.Router();';
            if (!src.includes(anchor)) return { status: 'incompatible' };
            let out = src;
            if (!out.includes("import os from 'node:os';") && !out.includes("import os from 'os';")) {
                out = out.replace("import fs from 'node:fs';", "import fs from 'node:fs';\nimport os from 'node:os';");
            }
            const route = `// [ST-LagFix v6.0.0] _stPresetBufSendV6
function _stSendPresetBufFast(req, res, buf) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const ip = req.socket?.remoteAddress || '';
    const isLoopback = !req.headers['x-forwarded-for'] && (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1');
    if (isLoopback) {
        res.statusCode = 200;
        res.setHeader('Content-Length', buf.length);
        return res.end(buf);
    }
    return res.send(buf);
}
const oaiPresetRamCache = new Map();
let oaiPresetRamBytes = 0;
let oaiPresetHits = 0;
let oaiPresetMisses = 0;
function _stGetPresetSavedCfg() {
    if (globalThis.__ST_SERVER_RAM_CFG__ !== undefined) return globalThis.__ST_SERVER_RAM_CFG__;
    try {
        const p = path.join(process.cwd(), 'st-server-ram.json');
        globalThis.__ST_SERVER_RAM_CFG__ = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
    } catch {
        globalThis.__ST_SERVER_RAM_CFG__ = null;
    }
    return globalThis.__ST_SERVER_RAM_CFG__;
}
function _calcOaiPresetMaxBytes(mb) {
    if (process.platform === 'android') return Math.max(16, Math.min(96, Math.round(mb * 0.04))) * 1024 * 1024;
    return Math.max(32, Math.min(1024, Math.round(mb * 0.06))) * 1024 * 1024;
}
let oaiPresetRamMaxBytes = (() => {
    const cfg = _stGetPresetSavedCfg();
    const _preMax = process.platform === 'android' ? 128 : 1024;
    if (cfg?.mode === 'custom' && Number.isFinite(Number(cfg.caches?.presetsMB))) {
        return Math.max(0, Math.min(_preMax, Math.round(Number(cfg.caches.presetsMB)))) * 1024 * 1024;
    }
    return _calcOaiPresetMaxBytes(Number(process.env.ST_SERVER_RAM_BUDGET_MB) || Math.round((os.totalmem() / 1048576) * 0.25));
})();
function invalidateOaiPresetRam(p) {
    const prev = oaiPresetRamCache.get(p);
    if (prev) {
        oaiPresetRamBytes = Math.max(0, oaiPresetRamBytes - prev.bytes);
        oaiPresetRamCache.delete(p);
    }
    try { globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__?.(); } catch {}
}
(globalThis.__ST_SERVER_RAM_BUS__ ||= { caches: {} }).caches.presets = {
    getStats: () => ({
        usedBytes: oaiPresetRamBytes,
        maxBytes: oaiPresetRamMaxBytes,
        entries: oaiPresetRamCache.size,
        hits: oaiPresetHits,
        misses: oaiPresetMisses,
    }),
    setBudgetMB: (mb) => {
        oaiPresetRamMaxBytes = _calcOaiPresetMaxBytes(mb);
        while (oaiPresetRamBytes > oaiPresetRamMaxBytes && oaiPresetRamCache.size > 0) {
            invalidateOaiPresetRam(oaiPresetRamCache.keys().next().value);
        }
    },
    setDirectCap: (mb) => {
        const _preMax = process.platform === 'android' ? 128 : 1024;
        oaiPresetRamMaxBytes = Math.max(0, Math.min(_preMax, Math.round(Number(mb) || 0))) * 1024 * 1024;
        if (oaiPresetRamMaxBytes <= 0) {
            oaiPresetRamCache.clear();
            oaiPresetRamBytes = 0;
            return;
        }
        while (oaiPresetRamBytes > oaiPresetRamMaxBytes && oaiPresetRamCache.size > 0) {
            invalidateOaiPresetRam(oaiPresetRamCache.keys().next().value);
        }
    },
    clear: () => {
        oaiPresetRamCache.clear();
        oaiPresetRamBytes = 0;
        oaiPresetHits = 0;
        oaiPresetMisses = 0;
    },
};

router.post('/st-get-openai', function (request, response) {
    const name = sanitize(String(request.body?.name || ''));
    if (!name) return response.sendStatus(400);
    const oaiDir = request.user.directories.openAI_Settings;
    const fullpath = path.resolve(oaiDir, \`\${name}.json\`);
    if (!fullpath.startsWith(path.resolve(oaiDir) + path.sep) || !fs.existsSync(fullpath)) {
        return response.sendStatus(404);
    }
    try {
        if (oaiPresetRamMaxBytes <= 0) {
            const rawBuf = fs.readFileSync(fullpath);
            return _stSendPresetBufFast(request, response, rawBuf);
        }
        const st = fs.statSync(fullpath);
        const hit = oaiPresetRamCache.get(fullpath);
        let rawBuf;
        if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
            oaiPresetRamCache.delete(fullpath);
            oaiPresetRamCache.set(fullpath, hit);
            oaiPresetHits++;
            rawBuf = hit.rawBuf || Buffer.from(hit.raw, 'utf8');
        } else {
            oaiPresetMisses++;
            rawBuf = fs.readFileSync(fullpath);
            const bytes = rawBuf.length;
            if (bytes > 0 && bytes <= oaiPresetRamMaxBytes * 0.65) {
                invalidateOaiPresetRam(fullpath);
                while (oaiPresetRamBytes + bytes > oaiPresetRamMaxBytes && oaiPresetRamCache.size > 0) {
                    const k = oaiPresetRamCache.keys().next().value;
                    invalidateOaiPresetRam(k);
                }
                oaiPresetRamCache.set(fullpath, { mtimeMs: st.mtimeMs, size: st.size, bytes, rawBuf });
                oaiPresetRamBytes += bytes;
            }
        }
        return _stSendPresetBufFast(request, response, rawBuf);
    } catch (err) {
        console.error('Failed to read OpenAI preset:', name, err);
        return response.sendStatus(500);
    }
});`;
            if (out.includes('const oaiPresetRamCache = new Map();')) {
                let sIdx = out.indexOf('// [ST-LagFix v6.0.0] _stPresetBufSendV6');
                if (sIdx < 0) sIdx = out.indexOf('const oaiPresetRamCache = new Map();');
                let saveIdx = out.indexOf('// [ST-LagFix v5.2.0] _stAsyncPresetSaveV52', sIdx);
                if (saveIdx < 0) saveIdx = out.indexOf("router.post('/save'", sIdx);
                if (sIdx >= 0 && saveIdx > sIdx) {
                    out = out.slice(0, sIdx) + route + '\n\n' + out.slice(saveIdx);
                }
            } else {
                const oldRoute = `router.post('/st-get-openai', function (request, response) {\n    const name = sanitize(String(request.body?.name || ''));\n    if (!name) return response.sendStatus(400);\n    const oaiDir = request.user.directories.openAI_Settings;\n    const fullpath = path.resolve(oaiDir, \`\${name}.json\`);\n    if (!fullpath.startsWith(path.resolve(oaiDir) + path.sep) || !fs.existsSync(fullpath)) {\n        return response.sendStatus(404);\n    }\n    try {\n        const raw = fs.readFileSync(fullpath, 'utf-8');\n        response.setHeader('Content-Type', 'application/json; charset=utf-8');\n        return response.send(raw);\n    } catch (err) {\n        console.error('Failed to read OpenAI preset:', name, err);\n        return response.sendStatus(500);\n    }\n});`;
                if (out.includes(oldRoute)) {
                    out = out.replace(oldRoute, route);
                } else {
                    out = out.replace(anchor, `${anchor}\n\n${route}`);
                }
            }
            if (!out.includes('invalidateOaiPresetRam(path.resolve(fullpath))')) {
                out = out.replace(
                    "    writeFileAtomicSync(fullpath, JSON.stringify(request.body.preset, null, 4), 'utf-8');",
                    "    writeFileAtomicSync(fullpath, JSON.stringify(request.body.preset, null, 4), 'utf-8');\n    invalidateOaiPresetRam(path.resolve(fullpath));",
                );
                out = out.replace(
                    '    fs.unlinkSync(fullpath);',
                    '    fs.unlinkSync(fullpath);\n    invalidateOaiPresetRam(path.resolve(fullpath));',
                );
            }
            if (!out.includes('_stAsyncPresetSaveV52')) {
                const oldPresetSaveOld = `router.post('/save', function (request, response) {\n    const name = sanitize(request.body.name);\n    if (!request.body.preset || !name) {\n        return response.sendStatus(400);\n    }\n\n    const settings = getPresetSettingsByAPI(request.body.apiId, request.user.directories);\n    const filename = name + settings.extension;\n\n    if (!settings.folder) {\n        return response.sendStatus(400);\n    }\n\n    const fullpath = path.join(settings.folder, filename);\n    writeFileAtomicSync(fullpath, JSON.stringify(request.body.preset, null, 4), 'utf-8');\n    invalidateOaiPresetRam(path.resolve(fullpath));\n    return response.send({ name });\n});`;
                const newPresetSaveAsync = `// [ST-LagFix v5.2.0] _stAsyncPresetSaveV52
const _stPresetWriteQueues = new Map();
function _stWritePresetAtomic(fullpath, jsonStr) {
    const prev = _stPresetWriteQueues.get(fullpath) || Promise.resolve();
    const next = prev.catch(() => {}).then(async () => {
        const tmpPath = \`\${fullpath}.sttmp.\${process.pid}.\${Date.now()}.\${Math.random().toString(36).slice(2, 7)}\`;
        try {
            await fs.promises.writeFile(tmpPath, jsonStr, 'utf-8');
            await fs.promises.rename(tmpPath, fullpath);
        } catch {
            try { await fs.promises.unlink(tmpPath); } catch {}
            writeFileAtomicSync(fullpath, jsonStr, 'utf-8');
        }
    });
    _stPresetWriteQueues.set(fullpath, next);
    next.finally(() => {
        if (_stPresetWriteQueues.get(fullpath) === next) _stPresetWriteQueues.delete(fullpath);
    }).catch(() => {});
    return next;
}
router.post('/save', async function (request, response) {
    const name = sanitize(request.body.name);
    if (!request.body.preset || !name) {
        return response.sendStatus(400);
    }

    const settings = getPresetSettingsByAPI(request.body.apiId, request.user.directories);
    const filename = name + settings.extension;

    if (!settings.folder) {
        return response.sendStatus(400);
    }

    const fullpath = path.join(settings.folder, filename);
    const resolved = path.resolve(fullpath);
    const jsonStr = JSON.stringify(request.body.preset, null, 4);
    const rawBuf = Buffer.from(jsonStr, 'utf8');
    await _stWritePresetAtomic(fullpath, jsonStr);
    if (settings.folder === request.user.directories.openAI_Settings && oaiPresetRamMaxBytes > 0) {
        try {
            const st = await fs.promises.stat(fullpath);
            const bytes = rawBuf.length;
            if (bytes > 0 && bytes <= oaiPresetRamMaxBytes * 0.65) {
                invalidateOaiPresetRam(resolved);
                while (oaiPresetRamBytes + bytes > oaiPresetRamMaxBytes && oaiPresetRamCache.size > 0) {
                    invalidateOaiPresetRam(oaiPresetRamCache.keys().next().value);
                }
                oaiPresetRamCache.set(resolved, { mtimeMs: st.mtimeMs, size: st.size, bytes, rawBuf });
                oaiPresetRamBytes += bytes;
            } else {
                invalidateOaiPresetRam(resolved);
            }
        } catch {
            invalidateOaiPresetRam(resolved);
        }
    } else {
        invalidateOaiPresetRam(resolved);
    }
    return response.send({ name });
});`;
                if (out.includes(oldPresetSaveOld)) {
                    out = out.replace(oldPresetSaveOld, newPresetSaveAsync);
                }
            } else if (out.includes('raw: jsonStr });')) {
                out = out.replace(
                    "            const bytes = Buffer.byteLength(jsonStr, 'utf8');\n            if (bytes > 0 && bytes <= oaiPresetRamMaxBytes * 0.65) {\n                invalidateOaiPresetRam(resolved);\n                while (oaiPresetRamBytes + bytes > oaiPresetRamMaxBytes && oaiPresetRamCache.size > 0) {\n                    invalidateOaiPresetRam(oaiPresetRamCache.keys().next().value);\n                }\n                oaiPresetRamCache.set(resolved, { mtimeMs: st.mtimeMs, size: st.size, bytes, raw: jsonStr });",
                    "            const rawBuf = Buffer.from(jsonStr, 'utf8');\n            const bytes = rawBuf.length;\n            if (bytes > 0 && bytes <= oaiPresetRamMaxBytes * 0.65) {\n                invalidateOaiPresetRam(resolved);\n                while (oaiPresetRamBytes + bytes > oaiPresetRamMaxBytes && oaiPresetRamCache.size > 0) {\n                    invalidateOaiPresetRam(oaiPresetRamCache.keys().next().value);\n                }\n                oaiPresetRamCache.set(resolved, { mtimeMs: st.mtimeMs, size: st.size, bytes, rawBuf });",
                );
            }
            const oldPresetQueueCleanup = "    next.finally(() => {\n        if (_stPresetWriteQueues.get(fullpath) === next) _stPresetWriteQueues.delete(fullpath);\n    });";
            if (out.includes(oldPresetQueueCleanup)) {
                out = out.replace(oldPresetQueueCleanup, () => "    next.finally(() => {\n        if (_stPresetWriteQueues.get(fullpath) === next) _stPresetWriteQueues.delete(fullpath);\n    }).catch(() => {});");
            }
            return { status: 'applied', content: out };
        });
        if (rPre.changed) appliedParts.push('API /api/presets/st-get-openai');
        if (rPre.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_openai_presets_lazy', rel: 'src/endpoints/presets.js', needle: 'express.Router' });
        if (rPre.status === 'failed') failedParts.push(rPre.reason);

        // B. src/endpoints/settings.js — Only read active OpenAI preset when st_lazy_openai === true
        const setEpPath = path.join(stPath, 'src/endpoints/settings.js');
        const rSetLazy = await patchJsFile(backup, setEpPath, (src) => {
            if (isCoreHookApplied('patch_openai_presets_lazy', 'src/endpoints/settings.js', src)) return { status: 'already_applied' };
            const oldBlock = `    // OpenAI Settings\n    const { fileContents: openai_settings, fileNames: openai_setting_names }\n        = readPresetsFromDirectory(request.user.directories.openAI_Settings, {\n            sortFunction: sortByName(request.user.directories.openAI_Settings), removeFileExtension: true,\n        });`;
            const oldSend = `        openai_settings,\n        openai_setting_names,`;
            if (!src.includes(oldBlock) || !src.includes(oldSend)) return { status: 'incompatible' };
            const newBlock = `    // OpenAI Settings (Lazy mode: only read active preset body, send null placeholders for inactive presets!)\n    const wantsLazyOpenAI = request.body?.st_lazy_openai === true;\n    let openai_settings;\n    let openai_setting_names;\n    let openai_settings_lazy = false;\n    if (wantsLazyOpenAI) {\n        let activeOpenAIName = '';\n        try {\n            activeOpenAIName = (typeof _stSettingsEntry !== 'undefined' && _stSettingsEntry ? _stSettingsEntry.activeOpenAIName : '') || (JSON.parse(typeof settings === 'string' ? settings : _stGetSettingsRawStr(_stSettingsEntry))?.oai_settings?.preset_settings_openai || '');\n        } catch {}\n        const oaiDir = request.user.directories.openAI_Settings;\n        const oaiFiles = fs.readdirSync(oaiDir).sort(sortByName(oaiDir)).filter(x => path.parse(x).ext == '.json');\n        openai_setting_names = [];\n        openai_settings = [];\n        for (const item of oaiFiles) {\n            const name = item.replace(/\\.[^/.]+$/, '');\n            openai_setting_names.push(name);\n            if (name === activeOpenAIName) {\n                try {\n                    const fullPath = path.join(oaiDir, item);\n                    let raw;\n                    if (typeof presetFileCache !== 'undefined') {\n                        const st = fs.statSync(fullPath);\n                        const hit = presetFileCache.get(fullPath);\n                        if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {\n                            raw = hit.raw;\n                        } else {\n                            raw = fs.readFileSync(fullPath, 'utf-8');\n                            JSON.parse(raw);\n                            setCappedMap(presetFileCache, fullPath, { mtimeMs: st.mtimeMs, size: st.size, raw });\n                        }\n                    } else {\n                        raw = fs.readFileSync(fullPath, 'utf-8');\n                        JSON.parse(raw);\n                    }\n                    openai_settings.push(raw);\n                } catch {\n                    openai_settings.push(null);\n                }\n            } else {\n                openai_settings.push(null);\n            }\n        }\n        openai_settings_lazy = true;\n    } else {\n        ({ fileContents: openai_settings, fileNames: openai_setting_names }\n            = readPresetsFromDirectory(request.user.directories.openAI_Settings, {\n                sortFunction: sortByName(request.user.directories.openAI_Settings), removeFileExtension: true,\n            }));\n    }`;
            const newSend = `        openai_settings,\n        openai_setting_names,\n        ...(openai_settings_lazy ? { openai_settings_lazy: true } : {}),`;
            let out = src.replace(oldBlock, newBlock);
            out = out.replace(oldSend, newSend);
            return { status: 'applied', content: out };
        });
        if (rSetLazy.changed) appliedParts.push('/api/settings/get chỉ gửi 1 preset đang dùng (bỏ gửi 100+ preset ẩn)');
        if (rSetLazy.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_openai_presets_lazy', rel: 'src/endpoints/settings.js', needle: 'openAI_Settings' });
        if (rSetLazy.status === 'failed') failedParts.push(rSetLazy.reason);

        const serverLazyReady = (rPre.changed || rPre.status === 'already_applied') && (rSetLazy.changed || rSetLazy.status === 'already_applied');

        // C. public/script.js — request st_lazy_openai: true (+ preserve st_raw_settings_obj) on getSettings()
        const scriptJsPath = path.join(stPath, 'public/script.js');
        if (serverLazyReady) {
            const rScript = await patchJsFile(backup, scriptJsPath, (src) => {
                if (isCoreHookApplied('patch_openai_presets_lazy', 'public/script.js', src)) return { status: 'already_applied' };
                const oldGet = `export async function getSettings(initLoaderHandle = null) {\n    const response = await fetch('/api/settings/get', {\n        method: 'POST',\n        headers: getRequestHeaders(),\n        body: JSON.stringify({}),\n        cache: 'no-cache',\n    });`;
                const oldGetV6 = `export async function getSettings(initLoaderHandle = null) {\n    const response = await fetch('/api/settings/get', {\n        method: 'POST',\n        headers: getRequestHeaders(),\n        body: JSON.stringify({ st_raw_settings_obj: true }),\n        cache: 'no-cache',\n    });`;
                if (src.includes(oldGetV6)) {
                    const newGetV6 = oldGetV6.replace('body: JSON.stringify({ st_raw_settings_obj: true }),', 'body: JSON.stringify({ st_lazy_openai: true, st_raw_settings_obj: true }),');
                    return { status: 'applied', content: src.replace(oldGetV6, newGetV6) };
                }
                if (!src.includes(oldGet)) return { status: 'incompatible' };
                const newGet = oldGet.replace('body: JSON.stringify({}),', 'body: JSON.stringify({ st_lazy_openai: true }),');
                return { status: 'applied', content: src.replace(oldGet, newGet) };
            });
            if (rScript.changed) appliedParts.push('script.js bật cờ st_lazy_openai');
            if (rScript.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_openai_presets_lazy', rel: 'public/script.js', needle: 'export async function getSettings' });
            if (rScript.status === 'failed') failedParts.push(rScript.reason);
        }

        // D. public/scripts/openai.js — transparent lazy-hydrating Proxy + v11.9.0 O(K) squashSystemMessages & Pre-Batch Token Seeding
        const oaiJsPath = path.join(stPath, 'public/scripts/openai.js');
        if (serverLazyReady) {
            const rOai = await patchJsFile(backup, oaiJsPath, (src) => {
                let out = src;
                let didChange = false;
                const hasFnHeader = src.includes('function loadOpenAISettings(data, settings) {');
                const oldBody = `    openai_setting_names = data.openai_setting_names;\n    openai_settings = data.openai_settings;\n    openai_settings.forEach(function (item, i) {\n        openai_settings[i] = JSON.parse(item);\n    });`;
                if (!out.includes('data.openai_settings_lazy === true')) {
                    if (!hasFnHeader || !out.includes(oldBody)) return { status: 'incompatible' };
                    const newBody = `    openai_setting_names = data.openai_setting_names;\n    if (data.openai_settings_lazy === true) {\n        const _lazyNamesByIdx = Array.isArray(data.openai_setting_names) ? [...data.openai_setting_names] : [];\n        const _lazyBacking = data.openai_settings.map((item) => (typeof item === 'string' ? JSON.parse(item) : item));\n        const _hydrateLazyPreset = (idx) => {\n            if (_lazyBacking[idx] && typeof _lazyBacking[idx] === 'object') return _lazyBacking[idx];\n            let presetName = _lazyNamesByIdx[idx];\n            if (!presetName && openai_setting_names && typeof openai_setting_names === 'object') {\n                for (const [k, v] of Object.entries(openai_setting_names)) {\n                    if (Number(v) === idx) {\n                        presetName = k;\n                        _lazyNamesByIdx[idx] = k;\n                        break;\n                    }\n                }\n            }\n            if (!presetName) return {};\n            try {\n                const xhr = new XMLHttpRequest();\n                xhr.open('POST', '/api/presets/st-get-openai', false);\n                const hdrs = getRequestHeaders();\n                for (const [hk, hv] of Object.entries(hdrs)) {\n                    xhr.setRequestHeader(hk, hv);\n                }\n                xhr.send(JSON.stringify({ name: presetName }));\n                if (xhr.status >= 200 && xhr.status < 300 && xhr.responseText) {\n                    const parsed = JSON.parse(xhr.responseText);\n                    _lazyBacking[idx] = parsed;\n                    return parsed;\n                }\n            } catch (err) {\n                console.warn('[ST-LagFix] Lazy OpenAI preset fetch failed:', presetName, err);\n            }\n            return {};\n        };\n        openai_settings = new Proxy(_lazyBacking, {\n            get(target, prop, receiver) {\n                if (typeof prop === 'string' && /^(0|[1-9]\\d*)$/.test(prop)) {\n                    const idx = Number(prop);\n                    if (idx < target.length && target[idx] === null) {\n                        return _hydrateLazyPreset(idx);\n                    }\n                    return target[idx];\n                }\n                if (prop === '__stLazyStats') {\n                    const loaded = target.filter((x) => x !== null && x !== undefined).length;\n                    return { total: target.length, loaded, deferred: target.length - loaded };\n                }\n                const val = Reflect.get(target, prop, target);\n                if (typeof val === 'function') {\n                    return (prop === 'push' || prop === 'pop' || prop === 'splice') ? val.bind(target) : val.bind(receiver);\n                }\n                return val;\n            },\n            set(target, prop, value) {\n                target[prop] = value;\n                return true;\n            },\n        });\n    } else {\n        openai_settings = data.openai_settings;\n        openai_settings.forEach(function (item, i) {\n            openai_settings[i] = JSON.parse(item);\n        });\n    }`;
                    out = out.replace(oldBody, newBody);
                    didChange = true;
                }

                // v11.9.0: O(K) squashSystemMessages (joins contiguous system prompts once before counting tokens)
                const oldSquash = [
                    '    async squashSystemMessages() {',
                    "        const excludeList = ['newMainChat', 'newChat', 'groupNudge'];",
                    '        this.messages.collection = this.messages.flatten();',
                    '',
                    '        let lastMessage = null;',
                    '        let squashedMessages = [];',
                    '',
                    '        for (let message of this.messages.collection) {',
                    '            // Force exclude empty messages',
                    "            if (message.role === 'system' && !message.content) {",
                    '                continue;',
                    '            }',
                    '',
                    '            const shouldSquash = (message) => {',
                    "                return !excludeList.includes(message.identifier) && message.role === 'system' && !message.name;",
                    '            };',
                    '',
                    '            if (shouldSquash(message)) {',
                    '                if (lastMessage && shouldSquash(lastMessage)) {',
                    "                    lastMessage.content += '\\n' + message.content;",
                    '                    lastMessage.tokens = await tokenHandler.countAsync({ role: lastMessage.role, content: lastMessage.content });',
                    '                } else {',
                    '                    squashedMessages.push(message);',
                    '                    lastMessage = message;',
                    '                }',
                    '            } else {',
                    '                squashedMessages.push(message);',
                    '                lastMessage = message;',
                    '            }',
                    '        }',
                    '',
                    '        this.messages.collection = squashedMessages;',
                    '    }',
                ].join('\n');
                const newSquash = [
                    '    async squashSystemMessages() {',
                    '        // [ST-LagFix v11.9.0] _stFastSquashV119: O(K) join & single countAsync per contiguous system run',
                    "        const excludeList = ['newMainChat', 'newChat', 'groupNudge'];",
                    '        this.messages.collection = this.messages.flatten();',
                    '        const shouldSquash = (message) => !excludeList.includes(message.identifier) && message.role === \'system\' && !message.name;',
                    '        let lastMessage = null;',
                    '        let pendingParts = null;',
                    '        const squashedMessages = [];',
                    '        const flushRun = async () => {',
                    '            if (lastMessage && pendingParts && pendingParts.length > 1) {',
                    "                lastMessage.content = pendingParts.join('\\n');",
                    '                lastMessage.tokens = await tokenHandler.countAsync({ role: lastMessage.role, content: lastMessage.content });',
                    '            }',
                    '            pendingParts = null;',
                    '        };',
                    '        for (const message of this.messages.collection) {',
                    "            if (message.role === 'system' && !message.content) continue;",
                    '            if (shouldSquash(message)) {',
                    '                if (lastMessage && shouldSquash(lastMessage)) {',
                    '                    if (!pendingParts) pendingParts = [lastMessage.content];',
                    '                    pendingParts.push(message.content);',
                    '                } else {',
                    '                    await flushRun();',
                    '                    squashedMessages.push(message);',
                    '                    lastMessage = message;',
                    '                    pendingParts = [message.content];',
                    '                }',
                    '            } else {',
                    '                await flushRun();',
                    '                squashedMessages.push(message);',
                    '                lastMessage = message;',
                    '            }',
                    '        }',
                    '        await flushRun();',
                    '        this.messages.collection = squashedMessages;',
                    '    }',
                ].join('\n');
                if (out.includes(oldSquash) && !out.includes('_stFastSquashV119')) {
                    out = out.replace(oldSquash, () => newSquash);
                    didChange = true;
                }

                // v12.1.0: Pre-batch token warm-up reuses prepared prompts & matches Message.createAsync cache keys (LF & CRLF safe)
                const oldHistLoopV119 = /    \/\/ \[ST-LagFix v11\.9\.\d+\] _stPreBatchTokV119:[^\n]*\r?\n    const chatPool = \[\.\.\.messages\]\.reverse\(\);\r?\n    if \(chatPool\.length > 1 && typeof tokenHandler\?\.countAsync === 'function'\) \{[\s\S]*?    \}\r?\n    for \(let index = 0; index < chatPool\.length; index\+\+\) \{\r?\n        const chatPrompt = chatPool\[index\];\r?\n\r?\n        \/\/ We do not want to mutate the prompt\r?\n        const prompt = new Prompt\(chatPrompt\);\r?\n        prompt\.identifier = `chatHistory-\$\{messages\.length - index\}`;\r?\n        const chatMessage = await Message\.fromPromptAsync\(promptManager\.preparePrompt\(prompt\)\);/;
                const oldHistLoopVanilla = /    const chatPool = \[\.\.\.messages\]\.reverse\(\);\r?\n    for \(let index = 0; index < chatPool\.length; index\+\+\) \{\r?\n        const chatPrompt = chatPool\[index\];\r?\n\r?\n        \/\/ We do not want to mutate the prompt\r?\n        const prompt = new Prompt\(chatPrompt\);\r?\n        prompt\.identifier = `chatHistory-\$\{messages\.length - index\}`;\r?\n        const chatMessage = await Message\.fromPromptAsync\(promptManager\.preparePrompt\(prompt\)\);/;
                const newHistLoopV121 = [
                    '    // [ST-LagFix v12.1.0] _stPreBatchTokV121: reuse prepared prompts & warm both base and named payloads',
                    '    const chatPool = [...messages].reverse();',
                    '    const _stPreparedPool = new Array(Math.min(chatPool.length, 160));',
                    '    if (chatPool.length > 1 && typeof tokenHandler?.countAsync === \'function\') {',
                    '        const _stWarmLimit = _stPreparedPool.length;',
                    '        const _stWarmJobs = [];',
                    '        for (let _wi = 0; _wi < _stWarmLimit; _wi++) {',
                    '            const _wp = new Prompt(chatPool[_wi]);',
                    '            const _prepared = promptManager.preparePrompt(_wp);',
                    '            _stPreparedPool[_wi] = _prepared;',
                    '            if (!_prepared?.content) continue;',
                    '            _stWarmJobs.push(tokenHandler.countAsync({ role: _prepared.role, content: _prepared.content }));',
                    '            if (promptManager.serviceSettings.names_behavior === character_names_behavior.COMPLETION && _wp.name) {',
                    '                const _nm = promptManager.isValidName(_wp.name) ? _wp.name : promptManager.sanitizeName(_wp.name);',
                    '                if (_nm) _stWarmJobs.push(tokenHandler.countAsync({ role: _prepared.role, content: _prepared.content, name: _nm }));',
                    '            }',
                    '        }',
                    '        if (_stWarmJobs.length > 0) await Promise.all(_stWarmJobs).catch(() => {});',
                    '    }',
                    '    for (let index = 0; index < chatPool.length; index++) {',
                    '        const chatPrompt = chatPool[index];',
                    '',
                    '        // We do not want to mutate the prompt',
                    '        const prompt = new Prompt(chatPrompt);',
                    '        prompt.identifier = `chatHistory-${messages.length - index}`;',
                    '        const _stPrepped = index < _stPreparedPool.length && _stPreparedPool[index] ? _stPreparedPool[index] : promptManager.preparePrompt(prompt);',
                    '        if (_stPrepped) _stPrepped.identifier = prompt.identifier;',
                    '        const chatMessage = await Message.fromPromptAsync(_stPrepped);',
                ].join('\n');
                if (!out.includes('_stPreBatchTokV121')) {
                    if (oldHistLoopV119.test(out)) {
                        out = out.replace(oldHistLoopV119, () => newHistLoopV121);
                        didChange = true;
                    } else if (oldHistLoopVanilla.test(out)) {
                        out = out.replace(oldHistLoopVanilla, () => newHistLoopV121);
                        didChange = true;
                    } else {
                        const oldHistLoopShort = '    const chatPool = [...messages].reverse();\n    for (let index = 0; index < chatPool.length; index++) {';
                        const newHistLoopShort = newHistLoopV121.split('\n    for (let index = 0; index < chatPool.length; index++) {')[0] + '\n    for (let index = 0; index < chatPool.length; index++) {';
                        if (out.includes(oldHistLoopShort)) {
                            out = out.replace(oldHistLoopShort, () => newHistLoopShort);
                            didChange = true;
                        } else if (out.includes('const _stWarmLimit = Math.min(chatPool.length, 64);')) {
                            out = out.replace(
                                'const _stWarmLimit = Math.min(chatPool.length, 64);',
                                () => 'const _stWarmLimit = Math.min(chatPool.length, 160);',
                            );
                            didChange = true;
                        }
                    }
                }

                const newPopWiBefore = [
                    '    chatCompletion.reserveBudget(3); // every reply is primed with <|start|>assistant<|message|>',
                    '    // [ST-LagFix v12.1.0] _stPreWarmAllPromptsV121: match Message.createAsync {role, content} cache keys across ALL enabled slots',
                    '    if (typeof tokenHandler?.countAsync === \'function\' && Array.isArray(prompts?.collection)) {',
                    '        const _stJobs = [];',
                    '        for (let _pi = 0; _pi < prompts.collection.length; _pi++) {',
                    '            const _sp = prompts.collection[_pi];',
                    '            if (!_sp || !_sp.content) continue;',
                    '            if (_sp.identifier && _sp.identifier !== \'main\' && promptManager.isPromptDisabledForActiveCharacter?.(_sp.identifier)) continue;',
                    '            _stJobs.push(tokenHandler.countAsync({ role: _sp.role || \'system\', content: _sp.content }));',
                    '        }',
                    '        if (_stJobs.length > 0) await Promise.all(_stJobs).catch(() => {});',
                    '    }',
                    '    // Character and world information',
                    "    await addToChatCompletion('worldInfoBefore');",
                ].join('\n');
                const oldPopWiBeforeRe = /    chatCompletion\.reserveBudget\(3\); \/\/ every reply is primed with <\|start\|>assistant<\|message\|>\r?\n    \/\/ \[ST-LagFix v11\.9\.\d+\] _stPreWarm(?:All|Static)PromptsV1191?:[\s\S]*?    await addToChatCompletion\('worldInfoBefore'\);/;
                const oldPopWiBeforeVanillaRe = /    chatCompletion\.reserveBudget\(3\); \/\/ every reply is primed with <\|start\|>assistant<\|message\|>\r?\n    \/\/ Character and world information\r?\n    await addToChatCompletion\('worldInfoBefore'\);/;
                if (!out.includes('_stPreWarmAllPromptsV121')) {
                    if (oldPopWiBeforeRe.test(out)) {
                        out = out.replace(oldPopWiBeforeRe, () => newPopWiBefore);
                        didChange = true;
                    } else if (oldPopWiBeforeVanillaRe.test(out)) {
                        out = out.replace(oldPopWiBeforeVanillaRe, () => newPopWiBefore);
                        didChange = true;
                    }
                }

                if (didChange) return { status: 'applied', content: out };
                return isCoreHookApplied('patch_openai_presets_lazy', 'public/scripts/openai.js', src)
                    ? { status: 'already_applied' }
                    : { status: 'incompatible' };
            });
            if (rOai.changed) appliedParts.push('openai.js Proxy tải lười tức thì khi đổi preset');
            if (rOai.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_openai_presets_lazy', rel: 'public/scripts/openai.js', needle: 'function loadOpenAISettings' });
            if (rOai.status === 'failed') failedParts.push(rOai.reason);
        }

        if (failedParts.length > 0) {
            results.push({ id: 'patch_openai_presets_lazy', status: 'failed', message: failedParts.join('; ') });
        } else if (appliedParts.length > 0) {
            results.push({ id: 'patch_openai_presets_lazy', status: 'applied', message: `Đã bật Lazy-Load OpenAI Presets: ${appliedParts.join(', ')}.` });
        } else {
            results.push({ id: 'patch_openai_presets_lazy', status: 'skipped', message: 'Lazy-Load OpenAI Presets đã được bật trước đó.' });
        }
    }

}

export async function applyMacros2PerfPatch(ctx) {
    const { stPath, selected, backup, results, incompatibleFiles } = ctx;
    if (selected.has('patch_macros2_perf')) {
        const appliedParts = [];
        const failedParts = [];

        const mePath = path.join(stPath, 'public/scripts/macros/engine/MacroEngine.js');
        if (fs.existsSync(mePath)) {
            const rMe = await patchJsFile(backup, mePath, (src) => {
                let out = src;
                let didChange = false;

                if (!out.includes("if (!preProcessed.includes('{{'))")) {
                    const anchor = `        const preProcessed = this.#runPreProcessors(input, safeEnv);\n\n        const { cst, lexingErrors, parserErrors } = MacroParser.parseDocument(preProcessed);`;
                    if (out.includes(anchor)) {
                        const replacement = `        const preProcessed = this.#runPreProcessors(input, safeEnv);\n        if (!preProcessed.includes('{{')) {\n            return this.#runPostProcessors(preProcessed, safeEnv);\n        }\n\n        const { cst, lexingErrors, parserErrors } = MacroParser.parseDocument(preProcessed);`;
                        out = out.replace(anchor, replacement);
                        didChange = true;
                    }
                }

                if (!out.includes('_stTrimFastRe')) {
                    const trimAnchor = `        this.addPostProcessor(\n            text => text.replace(/(?:\\r?\\n)*{{trim}}(?:\\r?\\n)*/gi, ''),\n            { priority: 20, source: 'core:legacy-trim' },\n        );`;
                    const trimV440Anchor = `        // [ST-LagFix v4.4.0] Linear O(N) {{trim}} post-processor (0 regex backtracking on multi-MB text)\n        const _stStripLegacyTrim = (text) => {\n            if (typeof text !== 'string' || text.length < 8 || !text.includes('{{')) return text;\n            const re = /\\{\\{trim\\}\\}/gi;\n            let m = re.exec(text);\n            if (!m) return text;\n            const parts = [];\n            const len = text.length;\n            let lastCopied = 0;\n            while (m) {\n                let left = m.index;\n                while (left > lastCopied && text.charCodeAt(left - 1) === 10) {\n                    left--;\n                    if (left > lastCopied && text.charCodeAt(left - 1) === 13) left--;\n                }\n                let right = m.index + 8;\n                while (right < len) {\n                    const c = text.charCodeAt(right);\n                    if (c === 10) { right++; continue; }\n                    if (c === 13 && right + 1 < len && text.charCodeAt(right + 1) === 10) { right += 2; continue; }\n                    break;\n                }\n                if (left > lastCopied) parts.push(text.slice(lastCopied, left));\n                lastCopied = right;\n                re.lastIndex = right;\n                m = re.exec(text);\n            }\n            if (lastCopied < len) parts.push(text.slice(lastCopied));\n            return parts.join('');\n        };\n        this.addPostProcessor(\n            _stStripLegacyTrim,\n            { priority: 20, source: 'core:legacy-trim' },\n        );`;
                    const trimReplacement = `        // [ST-LagFix v4.4.1] Hybrid O(N) {{trim}}: fast-skip no '{{' + native C++ regex on <64KB + linear scan on >=64KB\n        const _stTrimFastRe = /(?:\\r?\\n)*\\{\\{trim\\}\\}(?:\\r?\\n)*/gi;\n        const _stTrimMarkerRe = /\\{\\{trim\\}\\}/gi;\n        const _stStripLegacyTrim = (text) => {\n            if (typeof text !== 'string' || text.length < 8 || !text.includes('{{')) return text;\n            if (text.length < 65536) return text.replace(_stTrimFastRe, '');\n            _stTrimMarkerRe.lastIndex = 0;\n            let m = _stTrimMarkerRe.exec(text);\n            if (!m) return text;\n            const parts = [];\n            const len = text.length;\n            let lastCopied = 0;\n            while (m) {\n                let left = m.index;\n                while (left > lastCopied && text.charCodeAt(left - 1) === 10) {\n                    left--;\n                    if (left > lastCopied && text.charCodeAt(left - 1) === 13) left--;\n                }\n                let right = m.index + 8;\n                while (right < len) {\n                    const c = text.charCodeAt(right);\n                    if (c === 10) { right++; continue; }\n                    if (c === 13 && right + 1 < len && text.charCodeAt(right + 1) === 10) { right += 2; continue; }\n                    break;\n                }\n                if (left > lastCopied) parts.push(text.slice(lastCopied, left));\n                lastCopied = right;\n                _stTrimMarkerRe.lastIndex = right;\n                m = _stTrimMarkerRe.exec(text);\n            }\n            if (lastCopied < len) parts.push(text.slice(lastCopied));\n            return parts.join('');\n        };\n        this.addPostProcessor(\n            _stStripLegacyTrim,\n            { priority: 20, source: 'core:legacy-trim' },\n        );`;
                    if (out.includes(trimV440Anchor)) {
                        out = out.replace(trimV440Anchor, () => trimReplacement);
                        didChange = true;
                    } else if (out.includes(trimAnchor)) {
                        out = out.replace(trimAnchor, () => trimReplacement);
                        didChange = true;
                    }
                }

                if (didChange) return { status: 'applied', content: out };
                if (isCoreHookApplied('patch_macros2_perf', 'public/scripts/macros/engine/MacroEngine.js', src)) return { status: 'already_applied' };
                return { status: 'incompatible' };
            });
            if (rMe.changed) appliedParts.push('Fast-skip {{ + quét tuyến tính {{trim}} O(N) trong MacroEngine');
            if (rMe.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_macros2_perf', rel: 'public/scripts/macros/engine/MacroEngine.js', needle: 'MacroParser.parseDocument / core:legacy-trim' });
            if (rMe.status === 'failed') failedParts.push(rMe.reason);
        }

        const mlPath = path.join(stPath, 'public/scripts/macros/engine/MacroLexer.js');
        if (fs.existsSync(mlPath)) {
            const rMl = await patchJsFile(backup, mlPath, (src) => {
                if (isCoreHookApplied('patch_macros2_perf', 'public/scripts/macros/engine/MacroLexer.js', src)) return { status: 'already_applied' };
                const oldPlain = `    Plaintext: createToken({ name: 'Plaintext', pattern: /(?:[^{]|\\{(?!\\{))+/u, line_breaks: true }),`;
                if (!src.includes(oldPlain)) return { status: 'incompatible' };
                const newPlain = `    // [ST-LagFix v4.4.0] O(N) zero-backtrack Plaintext matcher (prevents RangeError stack overflow on 2-8 MB text)\n    Plaintext: createToken({\n        name: 'Plaintext',\n        pattern: function _stMatchPlaintext(text, offset) {\n            const nextMacro = text.indexOf('{{', offset);\n            const end = nextMacro === -1 ? text.length : nextMacro;\n            return end === offset ? null : [text.slice(offset, end)];\n        },\n        line_breaks: true,\n    }),`;
                return { status: 'applied', content: src.replace(oldPlain, newPlain) };
            });
            if (rMl.changed) appliedParts.push('Chống tràn stack RangeError văn bản lớn (indexOf O(N)) trong MacroLexer');
            if (rMl.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_macros2_perf', rel: 'public/scripts/macros/engine/MacroLexer.js', needle: "Plaintext: createToken" });
            if (rMl.status === 'failed') failedParts.push(rMl.reason);
        }

        const mpPath = path.join(stPath, 'public/scripts/macros/engine/MacroParser.js');
        if (fs.existsSync(mpPath)) {
            const rMp = await patchJsFile(backup, mpPath, (src) => {
                if (isCoreHookApplied('patch_macros2_perf', 'public/scripts/macros/engine/MacroParser.js', src)) return { status: 'already_applied' };
                const oldParse = `    parseDocument(input) {\n        if (!input) {\n            return { cst: null, errors: [{ message: 'Input is empty' }], lexingErrors: [], parserErrors: [] };\n        }\n\n        const lexingResult = MacroLexer.tokenize(input);\n\n        this.input = lexingResult.tokens;\n        const cst = this.document();\n\n        const errors = [\n            ...lexingResult.errors,\n            ...this.errors,\n        ];\n\n        return { cst, errors, lexingErrors: lexingResult.errors, parserErrors: this.errors };\n    }`;
                if (!src.includes(oldParse)) return { status: 'incompatible' };

                const classAnchor = 'class MacroParser extends CstParser {';
                if (!src.includes(classAnchor)) return { status: 'incompatible' };
                let out = src.replace(
                    classAnchor,
                    `const _macroCstCache = new Map();\nconst MACRO_CST_CACHE_MAX = 1500;\nconst MACRO_CST_CACHE_MAX_LEN = 200000;\n\n${classAnchor}`,
                );
                const newParse = `    parseDocument(input) {\n        if (!input) {\n            return { cst: null, errors: [{ message: 'Input is empty' }], lexingErrors: [], parserErrors: [] };\n        }\n\n        const canCache = input.length <= MACRO_CST_CACHE_MAX_LEN;\n        if (canCache && _macroCstCache.has(input)) {\n            const hit = _macroCstCache.get(input);\n            _macroCstCache.delete(input);\n            _macroCstCache.set(input, hit);\n            return hit;\n        }\n\n        const lexingResult = MacroLexer.tokenize(input);\n\n        this.input = lexingResult.tokens;\n        const cst = this.document();\n\n        const errors = [\n            ...lexingResult.errors,\n            ...this.errors,\n        ];\n\n        const result = { cst, errors, lexingErrors: lexingResult.errors, parserErrors: this.errors };\n        if (canCache && lexingResult.errors.length === 0 && this.errors.length === 0 && cst) {\n            if (_macroCstCache.size >= MACRO_CST_CACHE_MAX) {\n                _macroCstCache.delete(_macroCstCache.keys().next().value);\n            }\n            _macroCstCache.set(input, result);\n        }\n        return result;\n    }`;
                out = out.replace(oldParse, newParse);
                return { status: 'applied', content: out };
            });
            if (rMp.changed) appliedParts.push('LRU Cache cây CST (1.500 mục) trong MacroParser');
            if (rMp.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_macros2_perf', rel: 'public/scripts/macros/engine/MacroParser.js', needle: 'parseDocument(input)' });
            if (rMp.status === 'failed') failedParts.push(rMp.reason);
        }

        if (failedParts.length > 0) {
            results.push({ id: 'patch_macros2_perf', status: 'failed', message: failedParts.join('; ') });
        } else if (appliedParts.length > 0) {
            results.push({ id: 'patch_macros2_perf', status: 'applied', message: `Đã tăng tốc Macros 2.0 (ST v1.15+): ${appliedParts.join(' + ')}.` });
        } else {
            results.push({ id: 'patch_macros2_perf', status: 'skipped', message: 'Macros 2.0 đã được tối ưu sẵn hoặc ST đang ở bản cũ (< v1.15).' });
        }
    }
}

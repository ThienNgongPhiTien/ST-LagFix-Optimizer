// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { deployTemplateSidecars, patchJsFile } from '../patch-primitives.mjs';
import { getRuntimeSidecarSpecs, isCoreHookApplied } from '../core-patch-specs.mjs';
import { applyAnchorReplacements } from '../structural-patcher.mjs';

/**
 * @param {import('../patch-primitives.mjs').BackupSession | null} backup
 * @returns {import('../patch-primitives.mjs').BackupSession | null}
 */
function createSafeBackupAdapter(backup) {
    if (!backup) return null;
    return /** @type {import('../patch-primitives.mjs').BackupSession} */ (/** @type {unknown} */ ({
        ...backup,
        backupFile: typeof backup.backupFile === 'function' ? backup.backupFile.bind(backup) : () => {},
        recordCreated: typeof backup.recordCreated === 'function' ? backup.recordCreated.bind(backup) : () => {},
        restoreSingleFile: typeof backup.restoreSingleFile === 'function' ? backup.restoreSingleFile.bind(backup) : () => {},
    }));
}

/**
 * @param {string} src
 * @param {string[]} specifiers
 * @returns {string}
 */
function ensureSettingsEngineImport(src, specifiers) {
    const needed = specifiers.filter((spec) => {
        const parts = spec.split(/\s+as\s+/);
        const localName = parts[parts.length - 1].trim();
        if (new RegExp(`\\bas\\s+${localName}\\b`).test(src)) return false;
        if (new RegExp(`(?:function|const|let|var)\\s+${localName}\\b`).test(src)) return false;
        if (new RegExp(`import\\s*\\{[^}]*\\b${localName}\\b[^}]*\\}\\s*from\\s*['"]\\.\\./st-v8-settings-engine\\.js['"]`).test(src)) return false;
        return true;
    });
    if (needed.length === 0) return src;
    const existingRe = /import\s*\{([^}]*)\}\s*from\s*'\.\.\/st-v8-settings-engine\.js';/;
    if (existingRe.test(src)) {
        return src.replace(existingRe, (m, inner) => {
            const items = inner.split(',').map((s) => s.trim()).filter(Boolean);
            for (const spec of needed) {
                if (!items.includes(spec)) items.push(spec);
            }
            return `import { ${items.join(', ')} } from '../st-v8-settings-engine.js';`;
        });
    }
    const importLine = `import { ${needed.join(', ')} } from '../st-v8-settings-engine.js';`;
    const fsImport = "import fs from 'node:fs';";
    if (src.includes(fsImport)) {
        return src.replace(fsImport, `${fsImport}\n${importLine}`);
    }
    return `${importLine}\n${src}`;
}

/**
 * @param {string} src
 * @param {string[]} specifiers
 * @returns {string}
 */
function ensureMobileHydrateSettingsImport(src, specifiers) {
    const needed = specifiers.filter((spec) => {
        const parts = spec.split(/\s+as\s+/);
        const localName = parts[parts.length - 1].trim();
        if (new RegExp(`\\bas\\s+${localName}\\b`).test(src)) return false;
        if (new RegExp(`(?:function|const|let|var)\\s+${localName}\\b`).test(src)) return false;
        if (new RegExp(`import\\s*\\{[^}]*\\b${localName}\\b[^}]*\\}\\s*from\\s*['"]\\.\\./st-v15-mobile-hydrate\\.js['"]`).test(src)) return false;
        return true;
    });
    if (needed.length === 0) return src;
    const existingRe = /import\s*\{([^}]*)\}\s*from\s*'\.\.\/st-v15-mobile-hydrate\.js';/;
    if (existingRe.test(src)) {
        return src.replace(existingRe, (m, inner) => {
            const items = inner.split(',').map((s) => s.trim()).filter(Boolean);
            for (const spec of needed) {
                if (!items.includes(spec)) items.push(spec);
            }
            return `import { ${items.join(', ')} } from '../st-v15-mobile-hydrate.js';`;
        });
    }
    const importLine = `import { ${needed.join(', ')} } from '../st-v15-mobile-hydrate.js';`;
    const fsImport = "import fs from 'node:fs';";
    if (src.includes(fsImport)) {
        return src.replace(fsImport, `${fsImport}\n${importLine}`);
    }
    return `${importLine}\n${src}`;
}

/**
 * @param {string} src
 * @param {string} modName
 * @param {string} varName
 * @returns {string}
 */
function ensureNodeBuiltinImport(src, modName, varName) {
    if (src.includes(`from 'node:${modName}'`) || src.includes(`from "${modName}"`) || src.includes(`from '${modName}'`) || src.includes(`from "node:${modName}"`)) {
        return src;
    }
    const line = `import ${varName} from 'node:${modName}';`;
    const fsImport = "import fs from 'node:fs';";
    return src.includes(fsImport) ? src.replace(fsImport, `${fsImport}\n${line}`) : `${line}\n${src}`;
}

/**
 * Patches `src/endpoints/tokenizers.js` with SHA-256 LRU cache and chunked paragraph counting.
 * @param {{
 *   stPath: string,
 *   selected: Set<string>,
 *   backup: import('../patch-primitives.mjs').BackupSession,
 *   results: import('../patcher.mjs').PatchOutcome[],
 *   incompatibleFiles: import('../patcher.mjs').IncompatibleHookInfo[],
 *   options?: import('../patcher.mjs').ApplyOptimizationsOptions,
 * }} ctx
 * @returns {Promise<void>}
 */
export async function applyTokenizerCachePatch(ctx) {
    const { stPath, selected, backup, results, incompatibleFiles } = ctx;
    if (!selected.has('patch_tokenizer_cache')) return;
    const forceOverwrite = Boolean(ctx.options?.forceOverwrite || ctx.options?.forceCleanReinstall);

    const sidecarRes = await deployTemplateSidecars(
        stPath,
        createSafeBackupAdapter(backup),
        getRuntimeSidecarSpecs('patch_tokenizer_cache'),
        { forceOverwrite },
    );
    if (!sidecarRes.ok) {
        results.push({ id: 'patch_tokenizer_cache', status: 'failed', message: sidecarRes.failedReasons.join('; ') });
        return;
    }

    const tokPath = path.join(stPath, 'src/endpoints/tokenizers.js');
    const r = await patchJsFile(backup, tokPath, (src) => {
        if (isCoreHookApplied('patch_tokenizer_cache', 'src/endpoints/tokenizers.js', src)) {
            return { status: 'already_applied' };
        }
        const countRouteIdx = src.indexOf("router.post('/openai/count'");
        if (countRouteIdx === -1) return { status: 'incompatible' };
        const modelLine = '        const model = getTokenizerModel(queryModel);';
        if (src.indexOf(modelLine, countRouteIdx) === -1) return { status: 'incompatible' };

        let out = ensureNodeBuiltinImport(src, 'crypto', 'crypto');
        out = ensureNodeBuiltinImport(out, 'os', 'os');

        const liveTokBlock = `const tokenCountLruCache = new Map();
const tokenCountInFlight = new Map();
const _stHasFastHash = typeof crypto.hash === 'function';
let tokCacheHits = 0;
let tokCacheMisses = 0;
function _calcTokLruMax(mb) {
    if (process.platform === 'android') return Math.max(3000, Math.min(16000, Math.round(mb * 4)));
    return Math.max(4000, Math.min(100000, Math.round(mb * 6)));
}
let tokenCountLruMax = (() => {
    const cfg = _stGetTokSavedCfg();
    const _tokMax = process.platform === 'android' ? 20000 : 100000;
    if (cfg?.mode === 'custom' && Number.isFinite(Number(cfg.caches?.tokenizersMax))) {
        return Math.max(0, Math.min(_tokMax, Math.round(Number(cfg.caches.tokenizersMax))));
    }
    return _calcTokLruMax(Number(process.env.ST_SERVER_RAM_BUDGET_MB) || Math.round((os.totalmem() / 1048576) * 0.25));
})();
(globalThis.__ST_SERVER_RAM_BUS__ ||= { caches: {} }).caches.tokenizers = {
    getStats: () => ({
        entries: tokenCountLruCache.size,
        maxEntries: tokenCountLruMax,
        usedBytes: tokenCountLruCache.size * 180,
        hits: tokCacheHits,
        misses: tokCacheMisses,
    }),
    setBudgetMB: (mb) => {
        tokenCountLruMax = _calcTokLruMax(mb);
        while (tokenCountLruCache.size > tokenCountLruMax) {
            tokenCountLruCache.delete(tokenCountLruCache.keys().next().value);
        }
    },
    setDirectCap: (entries) => {
        const _tokMax = process.platform === 'android' ? 20000 : 100000;
        tokenCountLruMax = Math.max(0, Math.min(_tokMax, Math.round(Number(entries) || 0)));
        if (tokenCountLruMax <= 0) {
            tokenCountLruCache.clear();
            return;
        }
        while (tokenCountLruCache.size > tokenCountLruMax) {
            tokenCountLruCache.delete(tokenCountLruCache.keys().next().value);
        }
    },
    clear: () => {
        tokenCountLruCache.clear();
        tokCacheHits = 0;
        tokCacheMisses = 0;
    },
};
const spTokenizerIds = new WeakMap();
let spTokenizerSeq = 1;
function getSpTokenizerId(tok) {
    if (!tok || typeof tok !== 'object') return 0;
    let id = spTokenizerIds.get(tok);
    if (!id) { id = spTokenizerSeq++; spTokenizerIds.set(tok, id); }
    return id;
}
function makeTokenCacheKey(prefix, payload) {
    const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
    const digest = _stHasFastHash
        ? crypto.hash('sha256', raw, 'base64url')
        : crypto.createHash('sha256').update(raw).digest('base64url');
    return prefix + ':' + raw.length + ':' + digest;
}
function getTokenCache(key) {
    if (tokenCountLruMax <= 0) return undefined;
    if (!tokenCountLruCache.has(key)) {
        tokCacheMisses++;
        return undefined;
    }
    tokCacheHits++;
    const val = tokenCountLruCache.get(key);
    tokenCountLruCache.delete(key);
    tokenCountLruCache.set(key, val);
    return val;
}
function setTokenCache(key, val) {
    if (tokenCountLruMax <= 0) return;
    while (tokenCountLruCache.size >= tokenCountLruMax && tokenCountLruCache.size > 0) {
        tokenCountLruCache.delete(tokenCountLruCache.keys().next().value);
    }
    tokenCountLruCache.set(key, val);
}`;

        const chunkHelperCode = `const _stSpSepCache = new WeakMap();
async function countSpTextChunked(tokenizer, spId, str) {
    if (!str || !str.length) return 0;
    const wholeKey = makeTokenCacheKey('sp' + spId, str);
    const wholeHit = getTokenCache(wholeKey);
    if (wholeHit !== undefined) return wholeHit;
    let spSepLen = _stSpSepCache.get(tokenizer);
    if (spSepLen === undefined) {
        try {
            const sr = await countSentencepieceTokens(tokenizer, '\\n\\n');
            spSepLen = Number.isFinite(sr?.count) && sr.count > 0 ? sr.count : 1;
        } catch {
            spSepLen = 1;
        }
        _stSpSepCache.set(tokenizer, spSepLen);
    }
    const chunks = splitTextByParagraphChunks(str, 8192, 3500);
    if (chunks) {
        let total = 0;
        for (let i = 0; i < chunks.length; i++) {
            if (i > 0) total += spSepLen;
            const c = chunks[i];
            if (!c.length) continue;
            const ck = makeTokenCacheKey('sp' + spId, c);
            const ch = getTokenCache(ck);
            if (ch !== undefined) {
                total += ch;
            } else {
                const cr = await countSentencepieceTokens(tokenizer, c);
                setTokenCache(ck, cr.count);
                total += cr.count;
            }
        }
        setTokenCache(wholeKey, total);
        return total;
    }
    const r = await countSentencepieceTokens(tokenizer, str);
    setTokenCache(wholeKey, r.count);
    return r.count;
}`;

        if (!out.includes('const tokenCountLruCache = new Map()')) {
            const cacheAnchor = 'const tokenizersCache = {};';
            if (!out.includes(cacheAnchor)) return { status: 'incompatible' };
            out = out.replace(cacheAnchor, `${cacheAnchor}\n\n${liveTokBlock}\n${chunkHelperCode}`);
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

        if (!out.includes('_stWebTokSepCache')) {
            const webChunkHelper = `// [ST-LagFix v5.2.0] _stWebTokChunkV52
const _stWebTokSepCache = new WeakMap();
function countWebTextChunked(tokenizer, wtId, str) {
    if (!str || !str.length) return 0;
    const wholeKey = makeTokenCacheKey('wt:' + wtId, str);
    const wholeHit = getTokenCache(wholeKey);
    if (wholeHit !== undefined) return wholeHit;
    let sepLen = _stWebTokSepCache.get(tokenizer);
    if (sepLen === undefined) {
        sepLen = tokenizer.encode('\\n\\n').length;
        _stWebTokSepCache.set(tokenizer, sepLen);
    }
    const chunks = splitTextByParagraphChunks(str, 8192, 3500);
    if (chunks) {
        let total = 0;
        for (let i = 0; i < chunks.length; i++) {
            if (i > 0) total += sepLen;
            const c = chunks[i];
            if (!c.length) continue;
            const ck = makeTokenCacheKey('wt:' + wtId, c);
            const ch = getTokenCache(ck);
            if (ch !== undefined) {
                total += ch;
            } else {
                const cnt = tokenizer.encode(c).length;
                setTokenCache(ck, cnt);
                total += cnt;
            }
        }
        setTokenCache(wholeKey, total);
        return total;
    }
    const cnt = tokenizer.encode(str).length;
    setTokenCache(wholeKey, cnt);
    return cnt;
}`;
            const spAnchor = 'async function countSpTextChunked(tokenizer, spId, str) {';
            if (out.includes(spAnchor)) {
                out = out.replace(spAnchor, `${webChunkHelper}\n${spAnchor}`);
            }
        }

        if (!out.includes('_stTokLoadDedupV52')) {
            const oldSpGet = `    async get() {\n        if (this.#instance) {\n            return this.#instance;\n        }\n\n        try {\n            const pathToModel = await getPathToTokenizer(this.#model, this.#fallbackModel);\n            this.#instance = new SentencePieceProcessor();\n            await this.#instance.load(pathToModel);\n            console.info('Instantiated the tokenizer for', path.parse(pathToModel).name);\n            return this.#instance;\n        } catch (error) {\n            console.error('Sentencepiece tokenizer failed to load: ' + this.#model, error);\n            return null;\n        }\n    }`;
            const newSpGet = `    // [ST-LagFix v5.2.0] _stTokLoadDedupV52
    #loadPromise = null;
    async get() {
        if (this.#instance) {
            return this.#instance;
        }
        if (this.#loadPromise) return this.#loadPromise;
        this.#loadPromise = (async () => {
            try {
                const pathToModel = await getPathToTokenizer(this.#model, this.#fallbackModel);
                const inst = new SentencePieceProcessor();
                await inst.load(pathToModel);
                try { inst._stTokModel = this._stTokModel || ('SentencePieceTokenizer:' + path.basename(String(this.#model || 'unknown'))); } catch {}
                this.#instance = inst;
                console.info('Instantiated the tokenizer for', path.parse(pathToModel).name);
                return this.#instance;
            } catch (error) {
                console.error('Sentencepiece tokenizer failed to load: ' + this.#model, error);
                return null;
            } finally {
                this.#loadPromise = null;
            }
        })();
        return this.#loadPromise;
    }`;
            if (out.includes(oldSpGet)) out = out.replace(oldSpGet, newSpGet);

            const oldWebGet = `    async get() {\n        if (this.#instance) {\n            return this.#instance;\n        }\n\n        try {\n            const pathToModel = await getPathToTokenizer(this.#model, this.#fallbackModel);\n            const fileBuffer = await fs.promises.readFile(pathToModel);\n            this.#instance = await Tokenizer.fromJSON(fileBuffer);\n            console.info('Instantiated the tokenizer for', path.parse(pathToModel).name);\n            return this.#instance;\n        } catch (error) {\n            console.error('Web tokenizer failed to load: ' + this.#model, error);\n            return null;\n        }\n    }`;
            const newWebGet = `    #loadPromise = null;
    async get() {
        if (this.#instance) {
            return this.#instance;
        }
        if (this.#loadPromise) return this.#loadPromise;
        this.#loadPromise = (async () => {
            try {
                const pathToModel = await getPathToTokenizer(this.#model, this.#fallbackModel);
                const fileBuffer = await fs.promises.readFile(pathToModel);
                const inst = await Tokenizer.fromJSON(fileBuffer);
                try { inst._stTokModel = this._stTokModel || ('WebTokenizer:' + path.basename(String(this.#model || 'unknown'))); } catch {}
                this.#instance = inst;
                console.info('Instantiated the tokenizer for', path.parse(pathToModel).name);
                return this.#instance;
            } catch (error) {
                console.error('Web tokenizer failed to load: ' + this.#model, error);
                return null;
            } finally {
                this.#loadPromise = null;
            }
        })();
        return this.#loadPromise;
    }`;
            if (out.includes(oldWebGet)) out = out.replace(oldWebGet, newWebGet);
        }

        if (!out.includes('export function countWebTokenizerTokens(tokenizer, messages) {\n    if (!tokenizer) {')) {
            const oldCountWeb = `export function countWebTokenizerTokens(tokenizer, messages) {\n    const jsonBody = messages.flatMap(x => Object.values(x)).join('\\n\\n');\n\n    // Fallback to strlen estimation\n    if (!tokenizer) {\n        return guesstimate(jsonBody);\n    }\n\n    const count = tokenizer.encode(jsonBody).length;\n    return count;\n}`;
            const newCountWeb = `export function countWebTokenizerTokens(tokenizer, messages) {
    if (!tokenizer) {
        const jsonBody = messages.flatMap(x => Object.values(x)).join('\\n\\n');
        return guesstimate(jsonBody);
    }
    if (Array.isArray(messages) && messages.length > 0 && typeof countWebTextChunked === 'function') {
        const wtId = getSpTokenizerId(tokenizer);
        let sepLen = _stWebTokSepCache.get(tokenizer);
        if (sepLen === undefined) {
            sepLen = tokenizer.encode('\\n\\n').length;
            _stWebTokSepCache.set(tokenizer, sepLen);
        }
        let total = 0;
        let first = true;
        for (let i = 0; i < messages.length; i++) {
            const item = messages[i];
            const parts = item && typeof item === 'object' ? Object.values(item) : [item];
            for (let j = 0; j < parts.length; j++) {
                const str = String(parts[j] ?? '');
                if (!first) total += sepLen;
                first = false;
                if (!str.length) continue;
                total += countWebTextChunked(tokenizer, wtId, str);
            }
        }
        return total;
    }
    const jsonBody = messages.flatMap(x => Object.values(x)).join('\\n\\n');
    return tokenizer.encode(jsonBody).length;
}`;
            if (out.includes(oldCountWeb)) out = out.replace(oldCountWeb, newCountWeb);
        }

        if (!out.includes('_stTikFieldCacheV52')) {
            const oldTikLoop = `                    num_tokens += tokenizer.encode(value).length;`;
            const newTikLoop = `                    // [ST-LagFix v5.2.0] _stTikFieldCacheV52\n                    if (typeof value === 'string') {\n                        if (value.length > 0) {\n                            const _tikFk = makeTokenCacheKey('tik:' + model, value);\n                            let _tikFc = getTokenCache(_tikFk);\n                            if (_tikFc === undefined) {\n                                _tikFc = tokenizer.encode(value).length;\n                                setTokenCache(_tikFk, _tikFc);\n                            }\n                            num_tokens += _tikFc;\n                        }\n                    } else {\n                        num_tokens += tokenizer.encode(value).length;\n                    }`;
            if (out.includes(oldTikLoop)) out = out.replace(oldTikLoop, newTikLoop);
        }

        out = ensureSettingsEngineImport(out, [
            'getSavedServerRamCfg as _stGetTokSavedCfg',
            'splitTextByParagraphChunks',
        ]);
        return { status: 'applied', content: out };
    });

    if (r.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_tokenizer_cache', rel: 'src/endpoints/tokenizers.js', needle: '/openai/count' });
    const didApply = r.changed || (r.status !== 'failed' && r.status !== 'incompatible' && sidecarRes.changedCount > 0);
    results.push({
        id: 'patch_tokenizer_cache',
        status: r.status === 'failed' ? 'failed' : (didApply ? 'applied' : 'skipped'),
        message: r.status === 'failed'
            ? (r.reason || 'Patch failed')
            : (didApply ? 'Đã nâng cấp Cache LRU SHA-256 + gộp request song song + cache theo đoạn \\n\\n cho /api/tokenizers/openai/count (cắt mạnh đơ đếm token 3–15x).' : 'tokenizers.js đã có bản cache v2 mới nhất hoặc khác chuẩn.'),
    });
}

/**
 * @returns {string}
 */
function buildSettingsStoreBinding() {
    return `// [ST-LagFix v6.0.0] _stSettingsHyperV6
const _stSettingsStore = createSettingsBufferStore({
    writeFileAtomicSync,
    getUserDirectories,
    getSettingsBackupFilePrefix,
    generateTimestamp,
    removeOldBackups,
    settingsFile: SETTINGS_FILE,
});
const {
    ramCache: _stSettingsRamCache,
    restBufCache: _stSettingsRestBufCache,
    respBufCache: _stSettingsRespBufCache,
    getRawStr: _stGetSettingsRawStr,
    getEscapedBuf: _stGetSettingsEscapedBuf,
    buildDirsSig: _stBuildSettingsDirsSig,
    evictRespForPath: _stEvictRespForPath,
    readCached: _stReadSettingsCached,
    writeCoalesced: _stWriteSettingsCoalesced,
    backupUserSettingsAsync: _stBackupUserSettingsAsync,
} = _stSettingsStore;

`;
}

/**
 * Patches worldinfo, settings, thumbnails, and client `saveSettings` RAM caches.
 * @param {{
 *   stPath: string,
 *   selected: Set<string>,
 *   backup: import('../patch-primitives.mjs').BackupSession,
 *   results: import('../patcher.mjs').PatchOutcome[],
 *   incompatibleFiles: import('../patcher.mjs').IncompatibleHookInfo[],
 *   options?: import('../patcher.mjs').ApplyOptimizationsOptions,
 * }} ctx
 * @returns {Promise<void>}
 */
export async function applyRamCachesPatch(ctx) {
    const { stPath, selected, backup, results, incompatibleFiles } = ctx;
    if (!selected.has('patch_ram_caches')) return;
    const forceOverwrite = Boolean(ctx.options?.forceOverwrite || ctx.options?.forceCleanReinstall);

    const sidecarRes = await deployTemplateSidecars(
        stPath,
        createSafeBackupAdapter(backup),
        getRuntimeSidecarSpecs('patch_ram_caches'),
        { forceOverwrite },
    );
    if (!sidecarRes.ok) {
        results.push({ id: 'patch_ram_caches', status: 'failed', message: sidecarRes.failedReasons.join('; ') });
        return;
    }

    const appliedParts = [];
    const failedParts = [];
    const sidecarLabels = sidecarRes.appliedLabels?.length ? [...sidecarRes.appliedLabels] : [];

    const wiPath = path.join(stPath, 'src/endpoints/worldinfo.js');
    const rWi = await patchJsFile(backup, wiPath, (src) => {
        if (isCoreHookApplied('patch_ram_caches', 'src/endpoints/worldinfo.js', src)) return { status: 'already_applied' };
        const hasListRoute = src.includes("router.post('/list', async (request, response) => {");
        const alreadyRaw = src.includes('const worldInfoRawCache = new Map()');
        const alreadyLiveBus = src.includes('caches.worldinfo') && src.includes('Math.round(mb * 0.06)') && src.includes('_stHasWiZstd');
        const alreadyBufV6 = src.includes('_stWiBufSendV6') && src.includes('getWorldInfoBufCached');

        let out = ensureNodeBuiltinImport(src, 'os', 'os');
        out = ensureNodeBuiltinImport(out, 'zlib', 'zlib');
        let didChange = out !== src;

        const liveWiCacheBlock = `// [ST-LagFix v6.0.0] _stWiBufSendV6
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
    try { globalThis.__ST_INVALIDATE_WI_PLUGIN_CACHE__?.(p); } catch {}
}
function _compressColdWorldInfo() {
    const res = compressColdLruEntries(worldInfoRawCache, {
        hasZstd: _stHasWiZstd,
        zstdOpts: _stWiZstdOpts,
        currentBytes: worldInfoRawBytes,
        thresholdBytes: _stWiCompressThresholdBytes,
        keepHot: 3,
        minEntryBytes: 524288,
    });
    worldInfoRawBytes = res.totalBytes;
    wiZstdEntries += res.compressedCount;
    wiZstdSavedBytes += res.savedBytes;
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
        if (alreadyRaw && out.includes('function _deleteWorldInfoRaw(p) {') && !out.includes('__ST_INVALIDATE_WI_PLUGIN_CACHE__?.(p)')) {
            const wiInvAnchor = '    try { globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__?.(); } catch {}\n}';
            const wiInvFallback = '    if (typeof _stWiParsedCache !== \'undefined\') _stWiParsedCache.delete(p);\n}';
            if (out.includes(wiInvAnchor)) {
                out = out.replace(wiInvAnchor, '    try { globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__?.(); } catch {}\n    try { globalThis.__ST_INVALIDATE_WI_PLUGIN_CACHE__?.(p); } catch {}\n}');
                didChange = true;
            } else if (out.includes(wiInvFallback)) {
                out = out.replace(wiInvFallback, '    if (typeof _stWiParsedCache !== \'undefined\') _stWiParsedCache.delete(p);\n    try { globalThis.__ST_INVALIDATE_WI_PLUGIN_CACHE__?.(p); } catch {}\n}');
                didChange = true;
            }
        }
        if (out.includes("World info file ${filename} doesn't exist.") && !out.includes('X-ST-WI-Missing')) {
            const oldMissingGet = "    if (!fs.existsSync(pathToWorldInfo)) {\n        console.error(`World info file ${filename} doesn't exist.`);\n        return response.send({ entries: {} });\n    }";
            if (out.includes(oldMissingGet)) {
                out = out.replace(oldMissingGet, "    if (!fs.existsSync(pathToWorldInfo)) {\n        console.error(`World info file ${filename} doesn't exist.`);\n        response.setHeader('X-ST-WI-Missing', '1');\n        return response.send({ entries: {} });\n    }");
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
            out = out.replace(oldRead, `    const worldInfoText = getWorldInfoRawCached(pathToWorldInfo);\n    const worldInfo = JSON.parse(worldInfoText);\n    return worldInfo;`);
            out = out.replace(oldGet, `router.post('/get', (request, response) => {\n    if (!request.body?.name) {\n        return response.sendStatus(400);\n    }\n\n    const filename = sanitize(\`\${request.body.name}.json\`);\n    const pathToWorldInfo = path.join(request.user.directories.worlds, filename);\n    if (!fs.existsSync(pathToWorldInfo)) {\n        console.error(\`World info file \${filename} doesn't exist.\`);\n        response.setHeader('X-ST-WI-Missing', '1');\n        return response.send({ entries: {} });\n    }\n    const rawBuf = getWorldInfoBufCached(pathToWorldInfo);\n    return _stSendJsonBufFast(request, response, rawBuf);\n});`);
            out = out.replace('fs.unlinkSync(pathToWorldInfo);', 'fs.unlinkSync(pathToWorldInfo);\n    _deleteWorldInfoRaw(pathToWorldInfo);');
            out = out.replace('writeFileAtomicSync(pathToNewFile, fileContents);', 'writeFileAtomicSync(pathToNewFile, fileContents);\n    _deleteWorldInfoRaw(pathToNewFile);');
            out = out.replace('writeFileAtomicSync(pathToFile, JSON.stringify(request.body.data, null, 4));', 'writeFileAtomicSync(pathToFile, JSON.stringify(request.body.data, null, 4));\n    _deleteWorldInfoRaw(pathToFile);');
            didChange = true;
        }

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

        out = ensureSettingsEngineImport(out, [
            'sendJsonBufFast as _stSendJsonBufFast',
            'getSavedServerRamCfg as _stGetWiSavedCfg',
            'compressColdLruEntries',
        ]);
        if (out !== src) didChange = true;
        return didChange ? { status: 'applied', content: out } : { status: 'already_applied' };
    });
    if (rWi.changed) appliedParts.push('RAM cache World Info (/get raw JSON + /list metadata không parse lại hàng trăm MB)');
    if (rWi.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_ram_caches', rel: 'src/endpoints/worldinfo.js', needle: 'readWorldInfoFile' });
    if (rWi.status === 'failed') failedParts.push(rWi.reason || 'Patch failed');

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

        let out = ensureNodeBuiltinImport(src, 'crypto', 'crypto');
        let didChange = out !== src;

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

        const routerExprAnchor = 'export const router = express.Router();';
        const storeBinding = buildSettingsStoreBinding();
        if (!out.includes('_stSettingsRamCache')) {
            if (out.includes(routerExprAnchor)) {
                out = out.replace(routerExprAnchor, storeBinding + routerExprAnchor);
                didChange = true;
            }
            const oldThrottle = `const throttledAutoSave = _.throttle(() => backupUserSettings(handle, true), AUTOSAVE_INTERVAL);`;
            if (out.includes(oldThrottle)) {
                out = out.replace(oldThrottle, `const throttledAutoSave = _.throttle(() => { setImmediate(() => { _stBackupUserSettingsAsync(handle, true).catch(() => {}); }); }, AUTOSAVE_INTERVAL);`);
                didChange = true;
            }
            const oldSaveRoute = `router.post('/save', function (request, response) {\n    try {\n        const pathToSettings = path.join(request.user.directories.root, SETTINGS_FILE);\n        writeFileAtomicSync(pathToSettings, JSON.stringify(request.body, null, 4), 'utf8');\n        triggerAutoSave(request.user.profile.handle);\n        response.send({ result: 'ok' });\n    } catch (err) {\n        console.error(err);\n        response.send(err);\n    }\n});`;
            const newSaveRoute = `router.post('/save', async function (request, response) {\n    try {\n        const pathToSettings = path.join(request.user.directories.root, SETTINGS_FILE);\n        const _stQueues = (globalThis.__ST_SETTINGS_FILE_QUEUES__ ||= new Map());\n        const _prevQ = _stQueues.get(pathToSettings) || Promise.resolve();\n        const _saveTask = _prevQ.catch(() => {}).then(async () => {\n            const _rawOrBody = typeof request._stRawSettingsJson === 'string' ? request._stRawSettingsJson : request.body;\n            let _effectivePayload = _rawOrBody;\n            if (_stHasAnyMobileRefFast(_rawOrBody)) {\n                const _parsedIncoming = typeof _rawOrBody === 'string' ? JSON.parse(_rawOrBody) : _rawOrBody;\n                if (_stHasAnyMobileRefFast(_parsedIncoming)) {\n                    let _diskEntry;\n                    try {\n                        _diskEntry = _stReadSettingsCached(pathToSettings);\n                    } catch {\n                        throw new _stMobileRehydrateError('Missing disk settings file for mobile rehydration');\n                    }\n                    let _diskObj;\n                    try {\n                        _diskObj = JSON.parse(_stStripBomBuf(_diskEntry.rawBuf).toString('utf8'));\n                    } catch {\n                        throw new _stMobileRehydrateError('Invalid disk settings JSON for mobile rehydration');\n                    }\n                    _effectivePayload = _stRehydrateSettingsObjectFromDisk(_parsedIncoming, _diskObj).obj;\n                }\n            }\n            return await _stWriteSettingsCoalesced(pathToSettings, _effectivePayload);\n        });\n        _stQueues.set(pathToSettings, _saveTask);\n        _saveTask.finally(() => { if (_stQueues.get(pathToSettings) === _saveTask) _stQueues.delete(pathToSettings); }).catch(() => {});\n        await _saveTask;\n        triggerAutoSave(request.user.profile.handle);\n        response.send({ result: 'ok' });\n    } catch (err) {\n        if (err instanceof _stMobileRehydrateError || err?.statusCode === 409) {\n            return response.status(409).send({ error: err.message, code: err.code || 'MOBILE_REHYDRATE_CONFLICT' });\n        }\n        console.error(err);\n        response.status(400).send({ error: err?.message || 'Settings save failed' });\n    }\n});`;
            if (out.includes(oldSaveRoute)) {
                out = out.replace(oldSaveRoute, newSaveRoute);
                didChange = true;
            }
            const fullReadBlock = `    let settings;\n    try {\n        const pathToSettings = path.join(request.user.directories.root, SETTINGS_FILE);\n        settings = fs.readFileSync(pathToSettings, 'utf8');\n    } catch (e) {\n        return response.sendStatus(500);\n    }`;
            const oldGetSettingsRead = `    let settings;\n    try {\n        const pathToSettings = path.join(request.user.directories.root, SETTINGS_FILE);\n        settings = fs.readFileSync(pathToSettings, 'utf8');`;
            const newGetSettingsRead = `    let settings;\n    let _stSettingsEntry = null;\n    let _stPathToSettings = '';\n    try {\n        _stPathToSettings = path.join(request.user.directories.root, SETTINGS_FILE);\n        _stSettingsEntry = _stReadSettingsCached(_stPathToSettings);\n    } catch (e) {\n        return response.sendStatus(500);\n    }`;
            if (out.includes(fullReadBlock)) {
                out = out.replace(fullReadBlock, newGetSettingsRead);
                didChange = true;
            } else if (out.includes(oldGetSettingsRead)) {
                out = out.replace(oldGetSettingsRead, newGetSettingsRead);
                didChange = true;
            }
            const oldLazyExtract = `        try {\n            activeOpenAIName = JSON.parse(settings)?.oai_settings?.preset_settings_openai || '';\n        } catch {}`;
            if (out.includes(oldLazyExtract)) {
                out = out.replace(oldLazyExtract, `        try {\n            activeOpenAIName = _stSettingsEntry?.activeOpenAIName || (JSON.parse(_stGetSettingsRawStr(_stSettingsEntry))?.oai_settings?.preset_settings_openai || '');\n        } catch {}`);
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
        } else if (!out.includes('_stSettingsHyperV6') || !out.includes('createSettingsBufferStore(') || out.includes('buf.indexOf(\'"preset_settings_openai"\')') || out.includes('const withTime = await Promise.all(entries.map(')) {
            const sIdx = out.indexOf('const _stSettingsRamCache = new Map();');
            const eIdx = sIdx >= 0 ? out.indexOf(routerExprAnchor, sIdx) : -1;
            if (sIdx >= 0 && eIdx > sIdx) {
                out = out.slice(0, sIdx) + storeBinding + out.slice(eIdx);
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
            if (!out.includes('__ST_SETTINGS_FILE_QUEUES__') || !out.includes('_stRehydrateSettingsObjectFromDisk')) {
                const legacySaveRouteRe = /router\.post\('\/save',\s*(?:async\s+)?function\s*\(request,\s*response\)\s*\{\s*try\s*\{\s*const pathToSettings = path\.join\(request\.user\.directories\.root, SETTINGS_FILE\);[\s\S]*?_stWriteSettingsCoalesced\([^)]+\);[\s\S]*?triggerAutoSave\(request\.user\.profile\.handle\);\s*response\.send\(\{ result: 'ok' \}\);\s*\}\s*catch \(err\) \{[\s\S]*?\}\s*\}\);/;
                if (legacySaveRouteRe.test(out)) {
                    out = out.replace(legacySaveRouteRe, `router.post('/save', async function (request, response) {\n    try {\n        const pathToSettings = path.join(request.user.directories.root, SETTINGS_FILE);\n        const _stQueues = (globalThis.__ST_SETTINGS_FILE_QUEUES__ ||= new Map());\n        const _prevQ = _stQueues.get(pathToSettings) || Promise.resolve();\n        const _saveTask = _prevQ.catch(() => {}).then(async () => {\n            const _rawOrBody = typeof request._stRawSettingsJson === 'string' ? request._stRawSettingsJson : request.body;\n            let _effectivePayload = _rawOrBody;\n            if (_stHasAnyMobileRefFast(_rawOrBody)) {\n                const _parsedIncoming = typeof _rawOrBody === 'string' ? JSON.parse(_rawOrBody) : _rawOrBody;\n                if (_stHasAnyMobileRefFast(_parsedIncoming)) {\n                    let _diskEntry;\n                    try {\n                        _diskEntry = _stReadSettingsCached(pathToSettings);\n                    } catch {\n                        throw new _stMobileRehydrateError('Missing disk settings file for mobile rehydration');\n                    }\n                    let _diskObj;\n                    try {\n                        _diskObj = JSON.parse(_stStripBomBuf(_diskEntry.rawBuf).toString('utf8'));\n                    } catch {\n                        throw new _stMobileRehydrateError('Invalid disk settings JSON for mobile rehydration');\n                    }\n                    _effectivePayload = _stRehydrateSettingsObjectFromDisk(_parsedIncoming, _diskObj).obj;\n                }\n            }\n            return await _stWriteSettingsCoalesced(pathToSettings, _effectivePayload);\n        });\n        _stQueues.set(pathToSettings, _saveTask);\n        _saveTask.finally(() => { if (_stQueues.get(pathToSettings) === _saveTask) _stQueues.delete(pathToSettings); }).catch(() => {});\n        await _saveTask;\n        triggerAutoSave(request.user.profile.handle);\n        response.send({ result: 'ok' });\n    } catch (err) {\n        if (err instanceof _stMobileRehydrateError || err?.statusCode === 409) {\n            return response.status(409).send({ error: err.message, code: err.code || 'MOBILE_REHYDRATE_CONFLICT' });\n        }\n        console.error(err);\n        response.status(400).send({ error: err?.message || 'Settings save failed' });\n    }\n});`);
                    didChange = true;
                }
            }
            if (out.includes("const _stWantsRawObj = request.body?.st_raw_settings_obj === true && _stSettingsEntry?.rawBuf?.length > 0;")) {
                out = out.replace(
                    "const _stWantsRawObj = request.body?.st_raw_settings_obj === true && _stSettingsEntry?.rawBuf?.length > 0;",
                    "const _stWantsRawObj = request.body?.st_raw_settings_obj === true && _stSettingsEntry?.isValidJson === true && _stSettingsEntry?.rawBuf?.length > 0;",
                );
                didChange = true;
            }
        }

        if (!out.includes('_stRehydrateSettingsObjectFromDisk')) {
            const v151SaveRouteRe = /router\.post\('\/save',\s*async function \(request, response\) \{\s*try \{\s*const pathToSettings = path\.join\(request\.user\.directories\.root, SETTINGS_FILE\);[\s\S]*?_stWriteSettingsCoalesced\([^)]+\);\s*[\s\S]*?response\.send\(\{ result: 'ok' \}\);\s*\} catch \(err\) \{[\s\S]*?\}\s*\}\);/;
            if (v151SaveRouteRe.test(out)) {
                out = out.replace(v151SaveRouteRe, `router.post('/save', async function (request, response) {\n    try {\n        const pathToSettings = path.join(request.user.directories.root, SETTINGS_FILE);\n        const _stQueues = (globalThis.__ST_SETTINGS_FILE_QUEUES__ ||= new Map());\n        const _prevQ = _stQueues.get(pathToSettings) || Promise.resolve();\n        const _saveTask = _prevQ.catch(() => {}).then(async () => {\n            const _rawOrBody = typeof request._stRawSettingsJson === 'string' ? request._stRawSettingsJson : request.body;\n            let _effectivePayload = _rawOrBody;\n            if (_stHasAnyMobileRefFast(_rawOrBody)) {\n                const _parsedIncoming = typeof _rawOrBody === 'string' ? JSON.parse(_rawOrBody) : _rawOrBody;\n                if (_stHasAnyMobileRefFast(_parsedIncoming)) {\n                    let _diskEntry;\n                    try {\n                        _diskEntry = _stReadSettingsCached(pathToSettings);\n                    } catch {\n                        throw new _stMobileRehydrateError('Missing disk settings file for mobile rehydration');\n                    }\n                    let _diskObj;\n                    try {\n                        _diskObj = JSON.parse(_stStripBomBuf(_diskEntry.rawBuf).toString('utf8'));\n                    } catch {\n                        throw new _stMobileRehydrateError('Invalid disk settings JSON for mobile rehydration');\n                    }\n                    _effectivePayload = _stRehydrateSettingsObjectFromDisk(_parsedIncoming, _diskObj).obj;\n                }\n            }\n            return await _stWriteSettingsCoalesced(pathToSettings, _effectivePayload);\n        });\n        _stQueues.set(pathToSettings, _saveTask);\n        _saveTask.finally(() => { if (_stQueues.get(pathToSettings) === _saveTask) _stQueues.delete(pathToSettings); }).catch(() => {});\n        await _saveTask;\n        triggerAutoSave(request.user.profile.handle);\n        response.send({ result: 'ok' });\n    } catch (err) {\n        if (err instanceof _stMobileRehydrateError || err?.statusCode === 409) {\n            return response.status(409).send({ error: err.message, code: err.code || 'MOBILE_REHYDRATE_CONFLICT' });\n        }\n        console.error(err);\n        response.status(400).send({ error: err?.message || 'Settings save failed' });\n    }\n});`);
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
    const _stWantsMobileHydrate = _stIsMobileHydrateRequest(request);
    const _stBuildMobileSettingsBuf = (_restBuf) => {
        try {
            const _parsed = JSON.parse(_stStripBomBuf(_stSettingsEntry.rawBuf).toString('utf8'));
            const _mobRes = _stDehydrateSettingsForMobile(_parsed);
            if (_mobRes.dehydratedCount > 0) {
                const _mobJson = JSON.stringify(_mobRes.obj);
                const _mobHead = Buffer.from(_stWantsRawObj ? '{"settings_obj":' : '{"settings":', 'utf8');
                const _mobMid = Buffer.from(_stWantsRawObj ? _mobJson : JSON.stringify(_mobJson), 'utf8');
                return Buffer.concat([_mobHead, _mobMid, _restBuf]);
            }
        } catch {}
        const _mobHead = Buffer.from(_stWantsRawObj ? '{"settings_obj":' : '{"settings":', 'utf8');
        const _mobMid = _stWantsRawObj ? _stStripBomBuf(_stSettingsEntry.rawBuf) : _stGetSettingsEscapedBuf(_stSettingsEntry);
        return Buffer.concat([_mobHead, _mobMid, _restBuf]);
    };
    const _stActiveOai = _stSettingsEntry?.activeOpenAIName || '';
    const _stDirsSig = _stBuildSettingsDirsSig(request.user.directories, _stWantsLazyOai, _stActiveOai);
    const _stRestKey = \`\${request.user?.profile?.handle || 'default'}|\${_stWantsLazyOai ? 1 : 0}|\${_stActiveOai}|\${_stDirsSig}|\${globalThis.__ST_SETTINGS_RESP_EPOCH__ || 0}\`;
    const _stRespKey = \`\${_stPathToSettings}|\${_stSettingsEntry.mtimeMs}|\${_stSettingsEntry.size}|\${_stWantsRawObj ? 1 : 0}|\${_stRestKey}\`;
    const _stFullHit = !_stWantsMobileHydrate ? _stSettingsRespBufCache.get(_stRespKey) : null;
    if (_stFullHit) {
        return _stSendJsonBufFast(request, response, _stFullHit);
    }
    const _stRestHit = _stSettingsRestBufCache.get(_stRestKey);
    if (_stRestHit) {
        if (_stWantsMobileHydrate) {
            return _stSendJsonBufFast(request, response, _stBuildMobileSettingsBuf(_stRestHit));
        }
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
    if (_stWantsMobileHydrate) {
        return _stSendJsonBufFast(request, response, _stBuildMobileSettingsBuf(_stTailBuf));
    }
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
        } else if (!out.includes('_stDehydrateSettingsForMobile')) {
            const getPos = out.indexOf("router.post('/get'");
            const snapPos = getPos >= 0 ? out.indexOf("router.post('/get-snapshots'", getPos) : -1;
            if (getPos >= 0 && snapPos > getPos) {
                let seg = out.slice(getPos, snapPos);
                const v151CacheHeader = `    const _stFullHit = _stSettingsRespBufCache.get(_stRespKey);\n    if (_stFullHit) {\n        return _stSendJsonBufFast(request, response, _stFullHit);\n    }\n    const _stRestHit = _stSettingsRestBufCache.get(_stRestKey);\n    if (_stRestHit) {`;
                const v152CacheHeader = `    const _stWantsMobileHydrate = _stIsMobileHydrateRequest(request);\n    const _stBuildMobileSettingsBuf = (_restBuf) => {\n        try {\n            const _parsed = JSON.parse(_stStripBomBuf(_stSettingsEntry.rawBuf).toString('utf8'));\n            const _mobRes = _stDehydrateSettingsForMobile(_parsed);\n            if (_mobRes.dehydratedCount > 0) {\n                const _mobJson = JSON.stringify(_mobRes.obj);\n                const _mobHead = Buffer.from(_stWantsRawObj ? '{"settings_obj":' : '{"settings":', 'utf8');\n                const _mobMid = Buffer.from(_stWantsRawObj ? _mobJson : JSON.stringify(_mobJson), 'utf8');\n                return Buffer.concat([_mobHead, _mobMid, _restBuf]);\n            }\n        } catch {}\n        const _mobHead = Buffer.from(_stWantsRawObj ? '{"settings_obj":' : '{"settings":', 'utf8');\n        const _mobMid = _stWantsRawObj ? _stStripBomBuf(_stSettingsEntry.rawBuf) : _stGetSettingsEscapedBuf(_stSettingsEntry);\n        return Buffer.concat([_mobHead, _mobMid, _restBuf]);\n    };\n    const _stFullHit = !_stWantsMobileHydrate ? _stSettingsRespBufCache.get(_stRespKey) : null;\n    if (_stFullHit) {\n        return _stSendJsonBufFast(request, response, _stFullHit);\n    }\n    const _stRestHit = _stSettingsRestBufCache.get(_stRestKey);\n    if (_stRestHit) {\n        if (_stWantsMobileHydrate) {\n            return _stSendJsonBufFast(request, response, _stBuildMobileSettingsBuf(_stRestHit));\n        }`;
                const v151TailAnchor = `    _stSettingsRestBufCache.set(_stRestKey, _stTailBuf);\n    const _stHeadBuf = Buffer.from(_stWantsRawObj ? '{"settings_obj":' : '{"settings":', 'utf8');`;
                const v152TailAnchor = `    _stSettingsRestBufCache.set(_stRestKey, _stTailBuf);\n    if (_stWantsMobileHydrate) {\n        return _stSendJsonBufFast(request, response, _stBuildMobileSettingsBuf(_stTailBuf));\n    }\n    const _stHeadBuf = Buffer.from(_stWantsRawObj ? '{"settings_obj":' : '{"settings":', 'utf8');`;
                if (seg.includes(v151CacheHeader) && seg.includes(v151TailAnchor)) {
                    seg = seg.replace(v151CacheHeader, () => v152CacheHeader).replace(v151TailAnchor, () => v152TailAnchor);
                    out = out.slice(0, getPos) + seg + out.slice(snapPos);
                    didChange = true;
                }
            }
        }

        const oldInitFn = `export async function init() {\n    await backupSettings();\n}`;
        const newInitFn = `export async function init() {\n    setImmediate(() => {\n        Promise.resolve(backupSettings()).catch(() => {});\n    });\n}`;
        if (out.includes(oldInitFn)) {
            out = out.replace(oldInitFn, newInitFn);
            didChange = true;
        }

        out = ensureSettingsEngineImport(out, [
            'sendJsonBufFast as _stSendJsonBufFast',
            'stripBomBuf as _stStripBomBuf',
            'createSettingsBufferStore',
        ]);
        out = ensureMobileHydrateSettingsImport(out, [
            'MobileRehydrateError as _stMobileRehydrateError',
            'isMobileHydrateRequest as _stIsMobileHydrateRequest',
            'dehydrateSettingsForMobile as _stDehydrateSettingsForMobile',
            'hasAnyMobileRefFast as _stHasAnyMobileRefFast',
            'rehydrateSettingsObjectFromDisk as _stRehydrateSettingsObjectFromDisk',
        ]);
        if (out !== src) didChange = true;
        return didChange ? { status: 'applied', content: out } : { status: 'already_applied' };
    });
    if (rSet.changed) appliedParts.push('RAM cache thư mục Preset & Config (bỏ đọc đĩa + JSON.parse thừa mỗi lần F5)');
    if (rSet.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_ram_caches', rel: 'src/endpoints/settings.js', needle: 'readPresetsFromDirectory' });
    if (rSet.status === 'failed') failedParts.push(rSet.reason || 'Patch failed');

    const thumbPath = path.join(stPath, 'src/endpoints/thumbnails.js');
    if (fs.existsSync(thumbPath)) {
        const rThumb = await patchJsFile(backup, thumbPath, (src) => {
            if (isCoreHookApplied('patch_ram_caches', 'src/endpoints/thumbnails.js', src)) return { status: 'already_applied' };
            const liveThumbDecl = `// [ST-LagFix v5.2.0] _stThumbEtagV52
const thumbRamCache = new Map();
const _ST_THUMB_MISSING_TTL_MS = 30000;
const _stThumbStore = createThumbRamCache({
    cache: thumbRamCache,
    calcMaxBytes: (mb) => (process.platform === 'android'
        ? Math.max(12, Math.min(64, Math.round(mb * 0.03)))
        : Math.max(16, Math.min(512, Math.round(mb * 0.04)))) * 1024 * 1024,
});
(globalThis.__ST_SERVER_RAM_BUS__ ||= { caches: {} }).caches.thumbnails = _stThumbStore.bus;
const {
    readEntry: readThumbEntryCached,
    readBuffer: readThumbBufferCached,
    invalidate: invalidateThumbRamCache,
    missingCache: _stThumbMissingCache,
} = _stThumbStore;

`;
            const routerAnchor = 'export const publicRouter = express.Router();';
            const newServeEtag = `        if (fs.existsSync(pathToCachedFile)) {\n            invalidateFirefoxCache(pathToCachedFile, request, response);\n            try {\n                // [ST-LagFix v15.3.0] _stThumbWebpLanV153\n                const _tEnt = readThumbEntryCached(pathToCachedFile);\n                const _tOut = await maybeEncodeThumbWebp(_tEnt, request);\n                const _tEtag = _tOut.etag || _tEnt.etag;\n                if (_tOut.varyAccept) {\n                    response.vary('Accept');\n                }\n                const _ifNoneMatch = request.headers['if-none-match'];\n                if (_ifNoneMatch && _ifNoneMatch === _tEtag && !response.getHeader('Cache-Control')) {\n                    response.setHeader('ETag', _tEtag);\n                    response.setHeader('Cache-Control', 'private, max-age=3600, must-revalidate');\n                    return response.sendStatus(304);\n                }\n                response.setHeader('ETag', _tEtag);\n                if (!response.getHeader('Cache-Control')) {\n                    response.setHeader('Cache-Control', 'private, max-age=3600, must-revalidate');\n                }\n                response.setHeader('Content-Type', _tOut.contentType);\n                return response.send(_tOut.buf);\n            } catch {\n                return response.sendFile(file, { root: thumbnailFolder, dotfiles: 'allow' });\n            }\n        }`;
            const prevV52Serve = `        if (fs.existsSync(pathToCachedFile)) {\n            invalidateFirefoxCache(pathToCachedFile, request, response);\n            try {\n                const _tEnt = readThumbEntryCached(pathToCachedFile);\n                const _ifNoneMatch = request.headers['if-none-match'];\n                if (_ifNoneMatch && _ifNoneMatch === _tEnt.etag && !response.getHeader('Cache-Control')) {\n                    response.setHeader('ETag', _tEnt.etag);\n                    response.setHeader('Cache-Control', 'private, max-age=3600, must-revalidate');\n                    return response.sendStatus(304);\n                }\n                response.setHeader('ETag', _tEnt.etag);\n                if (!response.getHeader('Cache-Control')) {\n                    response.setHeader('Cache-Control', 'private, max-age=3600, must-revalidate');\n                }\n                response.setHeader('Content-Type', _tEnt.contentType);\n                return response.send(_tEnt.buf);\n            } catch {\n                return response.sendFile(file, { root: thumbnailFolder, dotfiles: 'allow' });\n            }\n        }`;
            const oldV51Serve = `        if (fs.existsSync(pathToCachedFile)) {\n            invalidateFirefoxCache(pathToCachedFile, request, response);\n            try {\n                const _tBuf = readThumbBufferCached(pathToCachedFile);\n                const _isPng = _tBuf.length >= 4 && _tBuf[0] === 0x89 && _tBuf[1] === 0x50;\n                const _isWebp = _tBuf.length >= 12 && _tBuf[0] === 0x52 && _tBuf[8] === 0x57;\n                response.setHeader('Content-Type', _isPng ? 'image/png' : (_isWebp ? 'image/webp' : 'image/jpeg'));\n                return response.send(_tBuf);\n            } catch {\n                return response.sendFile(file, { root: thumbnailFolder, dotfiles: 'allow' });\n            }\n        }`;
            const serveAnchor = `        if (fs.existsSync(pathToCachedFile)) {\n            invalidateFirefoxCache(pathToCachedFile, request, response);\n            return response.sendFile(file, { root: thumbnailFolder, dotfiles: 'allow' });\n        }`;
            const oldMissingCheck = `        if (!fs.existsSync(pathToOriginalFile)) {\n            console.error(\`[generateThumbnail] Cannot generate thumbnail, original file not found: \${pathToOriginalFile}\`);\n            return { path: null, aspectRatio: null, resolution: null };\n        }`;
            const newMissingCheck = `        // [ST-LagFix v11.4.0] _stThumbMissingCacheV114\n        const _stMissAt = _stThumbMissingCache.get(pathToOriginalFile);\n        if (_stMissAt && (Date.now() - _stMissAt) < _ST_THUMB_MISSING_TTL_MS) {\n            return { path: null, aspectRatio: null, resolution: null };\n        }\n        if (!fs.existsSync(pathToOriginalFile)) {\n            if (_stThumbMissingCache.size >= 500) _stThumbMissingCache.delete(_stThumbMissingCache.keys().next().value);\n            _stThumbMissingCache.set(pathToOriginalFile, Date.now());\n            console.error(\`[generateThumbnail] Cannot generate thumbnail, original file not found: \${pathToOriginalFile}\`);\n            return { path: null, aspectRatio: null, resolution: null };\n        }\n        if (_stMissAt) _stThumbMissingCache.delete(pathToOriginalFile);`;

            let out = src;
            let changed = false;
            if (out.includes('const thumbRamCache = new Map()')) {
                const sIdx = out.indexOf('const thumbRamCache = new Map();');
                const eIdx = out.indexOf(routerAnchor, sIdx);
                if (sIdx >= 0 && eIdx > sIdx && (!out.includes('_stThumbMissingCache') || !out.includes('createThumbRamCache('))) {
                    out = ensureSettingsEngineImport(out, ['createThumbRamCache', 'maybeEncodeThumbWebp']);
                    const nextSIdx = out.indexOf('const thumbRamCache = new Map();');
                    const nextEIdx = out.indexOf(routerAnchor, nextSIdx);
                    out = out.slice(0, nextSIdx) + liveThumbDecl + out.slice(nextEIdx);
                    changed = true;
                }
                if (out.includes(oldV51Serve)) {
                    out = out.replace(oldV51Serve, newServeEtag);
                    changed = true;
                } else if (out.includes(prevV52Serve)) {
                    out = out.replace(prevV52Serve, newServeEtag);
                    changed = true;
                }
                if (out.includes(oldMissingCheck)) {
                    out = out.replace(oldMissingCheck, () => newMissingCheck);
                    changed = true;
                }
                const withImports = ensureSettingsEngineImport(out, ['createThumbRamCache', 'maybeEncodeThumbWebp']);
                if (withImports !== out) {
                    out = withImports;
                    changed = true;
                }
                return changed ? { status: 'applied', content: out } : { status: 'already_applied' };
            }
            if (!src.includes(serveAnchor) || !src.includes(routerAnchor)) return { status: 'incompatible' };
            out = ensureNodeBuiltinImport(out, 'os', 'os');
            out = ensureSettingsEngineImport(out, ['createThumbRamCache', 'maybeEncodeThumbWebp']);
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
        if (rThumb.status === 'failed') failedParts.push(rThumb.reason || 'Patch failed');
    }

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
            const slicedHelpers = `// [ST-LagFix v11.3.0] _stSlicedSettingsSaveV7 _stSlicedSettingsSaveV113: deep scroll/stream-aware time-sliced JSON serializer & single-flight saveSettings()
let _stLastSavedSettingsBody = null;
let _stSettingsSaveInFlight = false;
let _stSettingsSaveQueued = false;
async function _stStringifyObjSliced(obj, sliceSubKey, budgetMs = 4, _depth = 0) {
    if (obj === null || typeof obj !== 'object' || typeof obj.toJSON === 'function') {
        return JSON.stringify(obj);
    }
    const yieldSlice = async () => {
        if (typeof window !== 'undefined' && window.__ST_IS_SCROLLING__ && typeof window.__ST_WAIT_SCROLL_IDLE__ === 'function') {
            await window.__ST_WAIT_SCROLL_IDLE__(900);
        } else if (typeof window !== 'undefined' && window.__ST_STREAM_ACTIVE__ === true) {
            await new Promise((r) => setTimeout(r, 16));
        } else {
            await new Promise((r) => setTimeout(r, 0));
        }
    };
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
                await yieldSlice();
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
            await yieldSlice();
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
        if (rCliSet.status === 'failed') failedParts.push(rCliSet.reason || 'Patch failed');
    }

    const incompRam = incompatibleFiles.filter((f) => f.checkId === 'patch_ram_caches');
    if (failedParts.length > 0) {
        results.push({ id: 'patch_ram_caches', status: 'failed', message: failedParts.join('; ') });
    } else if (appliedParts.length > 0) {
        results.push({ id: 'patch_ram_caches', status: 'applied', message: `Đã bật: ${[...sidecarLabels, ...appliedParts].join('; ')}.` });
    } else if (incompRam.length > 0) {
        results.push({ id: 'patch_ram_caches', status: 'incompatible', message: `Lệch cấu trúc ở ${incompRam.map((f) => f.rel).join(', ')} — cần đưa về bản gốc ST hoặc Cài lại sạch.` });
    } else if (sidecarLabels.length > 0) {
        results.push({ id: 'patch_ram_caches', status: 'applied', message: `Đã đồng bộ sidecar RAM cache: ${sidecarLabels.join('; ')}.` });
    } else {
        results.push({ id: 'patch_ram_caches', status: 'skipped', message: 'RAM cache World Info & Preset đã được bật trước đó.' });
    }
}

/**
 * Patches OpenAI presets lazy loading across `presets.js`, `settings.js`, `script.js`, and `openai.js`.
 * @param {{
 *   stPath: string,
 *   selected: Set<string>,
 *   backup: import('../patch-primitives.mjs').BackupSession,
 *   results: import('../patcher.mjs').PatchOutcome[],
 *   incompatibleFiles: import('../patcher.mjs').IncompatibleHookInfo[],
 *   options?: import('../patcher.mjs').ApplyOptimizationsOptions,
 * }} ctx
 * @returns {Promise<void>}
 */
export async function applyOpenAiPresetsLazyPatch(ctx) {
    const { stPath, selected, backup, results, incompatibleFiles } = ctx;
    if (!selected.has('patch_openai_presets_lazy')) return;
    const forceOverwrite = Boolean(ctx.options?.forceOverwrite || ctx.options?.forceCleanReinstall);

    const sidecarRes = await deployTemplateSidecars(
        stPath,
        createSafeBackupAdapter(backup),
        getRuntimeSidecarSpecs('patch_openai_presets_lazy'),
        { forceOverwrite },
    );
    if (!sidecarRes.ok) {
        results.push({ id: 'patch_openai_presets_lazy', status: 'failed', message: sidecarRes.failedReasons.join('; ') });
        return;
    }

    const appliedParts = [];
    const failedParts = [];
    const sidecarLabels = sidecarRes.appliedLabels?.length ? [...sidecarRes.appliedLabels] : [];

    const presetsEpPath = path.join(stPath, 'src/endpoints/presets.js');
    const rPre = await patchJsFile(backup, presetsEpPath, (src) => {
        const oldPresetQueueCleanup = "    next.finally(() => {\n        if (_stPresetWriteQueues.get(fullpath) === next) _stPresetWriteQueues.delete(fullpath);\n    });";
        if (isCoreHookApplied('patch_openai_presets_lazy', 'src/endpoints/presets.js', src)) {
            if (!src.includes(oldPresetQueueCleanup)) return { status: 'already_applied' };
            return {
                status: 'applied',
                content: src.replace(oldPresetQueueCleanup, () => "    next.finally(() => {\n        if (_stPresetWriteQueues.get(fullpath) === next) _stPresetWriteQueues.delete(fullpath);\n    }).catch(() => {});"),
            };
        }
        const anchor = 'export const router = express.Router();';
        if (!src.includes(anchor)) return { status: 'incompatible' };
        let out = ensureNodeBuiltinImport(src, 'os', 'os');
        const route = `// [ST-LagFix v6.0.0] _stPresetBufSendV6
const _stPresetStore = createOaiPresetRamCache({
    calcMaxBytes: (mb) => (process.platform === 'android'
        ? Math.max(16, Math.min(96, Math.round(mb * 0.04)))
        : Math.max(32, Math.min(1024, Math.round(mb * 0.06)))) * 1024 * 1024,
    writeFileAtomicSync,
});
const oaiPresetRamCache = _stPresetStore.cache;
const invalidateOaiPresetRam = _stPresetStore.invalidate;
(globalThis.__ST_SERVER_RAM_BUS__ ||= { caches: {} }).caches.presets = _stPresetStore.bus;

router.post('/st-get-openai', function (request, response) {
    const name = sanitize(String(request.body?.name || ''));
    if (!name) return response.sendStatus(400);
    const oaiDir = request.user.directories.openAI_Settings;
    const fullpath = path.resolve(oaiDir, \`\${name}.json\`);
    if (!fullpath.startsWith(path.resolve(oaiDir) + path.sep) || !fs.existsSync(fullpath)) {
        return response.sendStatus(404);
    }
    try {
        const st = fs.statSync(fullpath);
        const rawBuf = _stPresetStore.readCached(fullpath, st);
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
const _stPresetWriteQueues = _stPresetStore.writeQueues;
const _stWritePresetAtomic = _stPresetStore.writeAtomic;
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
    await _stPresetStore.updateAfterSave(resolved, fullpath, settings.folder === request.user.directories.openAI_Settings, rawBuf);
    return response.send({ name });
});`;
            if (out.includes(oldPresetSaveOld)) {
                out = out.replace(oldPresetSaveOld, newPresetSaveAsync);
            }
        }
        out = ensureSettingsEngineImport(out, [
            'sendJsonBufFast as _stSendPresetBufFast',
            'createOaiPresetRamCache',
        ]);
        return { status: 'applied', content: out };
    });
    if (rPre.changed) appliedParts.push('API /api/presets/st-get-openai');
    if (rPre.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_openai_presets_lazy', rel: 'src/endpoints/presets.js', needle: 'express.Router' });
    if (rPre.status === 'failed') failedParts.push(rPre.reason || 'Patch failed');

    const setEpPath = path.join(stPath, 'src/endpoints/settings.js');
    const rSetLazy = await patchJsFile(backup, setEpPath, (src) => {
        if (isCoreHookApplied('patch_openai_presets_lazy', 'src/endpoints/settings.js', src)) return { status: 'already_applied' };
        const oldBlock = `    // OpenAI Settings\n    const { fileContents: openai_settings, fileNames: openai_setting_names }\n        = readPresetsFromDirectory(request.user.directories.openAI_Settings, {\n            sortFunction: sortByName(request.user.directories.openAI_Settings), removeFileExtension: true,\n        });`;
        const oldSend = `        openai_settings,\n        openai_setting_names,`;
        if (!src.includes(oldBlock) || !src.includes(oldSend)) return { status: 'incompatible' };
        const newBlock = `    // OpenAI Settings (Lazy mode: only read active preset body, send null placeholders for inactive presets!)\n    const wantsLazyOpenAI = request.body?.st_lazy_openai === true;\n    let openai_settings;\n    let openai_setting_names;\n    let openai_settings_lazy = false;\n    if (wantsLazyOpenAI) {\n        let activeOpenAIName = '';\n        try {\n            activeOpenAIName = (typeof _stSettingsEntry !== 'undefined' && _stSettingsEntry ? _stSettingsEntry.activeOpenAIName : '') || (JSON.parse(typeof settings === 'string' ? settings : _stGetSettingsRawStr(_stSettingsEntry))?.oai_settings?.preset_settings_openai || '');\n        } catch {}\n        const oaiDir = request.user.directories.openAI_Settings;\n        const oaiFiles = fs.readdirSync(oaiDir).sort(sortByName(oaiDir)).filter(x => path.parse(x).ext == '.json');\n        openai_setting_names = [];\n        openai_settings = [];\n        for (const item of oaiFiles) {\n            const name = item.replace(/\\.[^/.]+$/, '');\n            openai_setting_names.push(name);\n            if (name === activeOpenAIName) {\n                try {\n                    const fullPath = path.join(oaiDir, item);\n                    let raw;\n                    if (typeof presetFileCache !== 'undefined') {\n                        const st = fs.statSync(fullPath);\n                        const hit = presetFileCache.get(fullPath);\n                        if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {\n                            raw = hit.raw;\n                        } else {\n                            raw = fs.readFileSync(fullPath, 'utf-8');\n                            JSON.parse(raw);\n                            setCappedMap(presetFileCache, fullPath, { mtimeMs: st.mtimeMs, size: st.size, raw });\n                        }\n                    } else {\n                        raw = fs.readFileSync(fullPath, 'utf-8');\n                        JSON.parse(raw);\n                    }\n                    openai_settings.push(raw);\n                } catch {\n                    openai_settings.push(null);\n                }\n            } else {\n                openai_settings.push(null);\n            }\n        }\n        openai_settings_lazy = true;\n    } else {\n        ({ fileContents: openai_settings, fileNames: openai_setting_names }\n            = readPresetsFromDirectory(request.user.directories.openAI_Settings, {\n                sortFunction: sortByName(request.user.directories.openAI_Settings), removeFileExtension: true,\n            }));\n    }`;
        const newSend = `        openai_settings,\n        openai_setting_names,\n        ...(openai_settings_lazy ? { openai_settings_lazy: true } : {}),`;
        return { status: 'applied', content: src.replace(oldBlock, newBlock).replace(oldSend, newSend) };
    });
    if (rSetLazy.changed) appliedParts.push('/api/settings/get chỉ gửi 1 preset đang dùng (bỏ gửi 100+ preset ẩn)');
    if (rSetLazy.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_openai_presets_lazy', rel: 'src/endpoints/settings.js', needle: 'openAI_Settings' });
    if (rSetLazy.status === 'failed') failedParts.push(rSetLazy.reason || 'Patch failed');

    const serverLazyReady = (rPre.changed || rPre.status === 'already_applied') && (rSetLazy.changed || rSetLazy.status === 'already_applied');

    const scriptJsPath = path.join(stPath, 'public/script.js');
    if (serverLazyReady) {
        const rScript = await patchJsFile(backup, scriptJsPath, (src) => {
            if (isCoreHookApplied('patch_openai_presets_lazy', 'public/script.js', src)) return { status: 'already_applied' };
            const oldGet = `export async function getSettings(initLoaderHandle = null) {\n    const response = await fetch('/api/settings/get', {\n        method: 'POST',\n        headers: getRequestHeaders(),\n        body: JSON.stringify({}),\n        cache: 'no-cache',\n    });`;
            const oldGetV6 = `export async function getSettings(initLoaderHandle = null) {\n    const response = await fetch('/api/settings/get', {\n        method: 'POST',\n        headers: getRequestHeaders(),\n        body: JSON.stringify({ st_raw_settings_obj: true }),\n        cache: 'no-cache',\n    });`;
            if (src.includes(oldGetV6)) {
                return { status: 'applied', content: src.replace(oldGetV6, oldGetV6.replace('body: JSON.stringify({ st_raw_settings_obj: true }),', 'body: JSON.stringify({ st_lazy_openai: true, st_raw_settings_obj: true }),')) };
            }
            if (!src.includes(oldGet)) return { status: 'incompatible' };
            return { status: 'applied', content: src.replace(oldGet, oldGet.replace('body: JSON.stringify({}),', 'body: JSON.stringify({ st_lazy_openai: true }),')) };
        });
        if (rScript.changed) appliedParts.push('script.js bật cờ st_lazy_openai');
        if (rScript.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_openai_presets_lazy', rel: 'public/script.js', needle: 'export async function getSettings' });
        if (rScript.status === 'failed') failedParts.push(rScript.reason || 'Patch failed');
    }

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
                "        const shouldSquash = (message) => !excludeList.includes(message.identifier) && message.role === 'system' && !message.name;",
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

            const oldHistLoopV119 = /    \/\/ \[ST-LagFix v11\.9\.\d+\] _stPreBatchTokV119:[^\n]*\r?\n    const chatPool = \[\.\.\.messages\]\.reverse\(\);\r?\n    if \(chatPool\.length > 1 && typeof tokenHandler\?\.countAsync === 'function'\) \{[\s\S]*?    \}\r?\n    for \(let index = 0; index < chatPool\.length; index\+\+\) \{\r?\n        const chatPrompt = chatPool\[index\];\r?\n\r?\n        \/\/ We do not want to mutate the prompt\r?\n        const prompt = new Prompt\(chatPrompt\);\r?\n        prompt\.identifier = `chatHistory-\$\{messages\.length - index\}`;\r?\n        const chatMessage = await Message\.fromPromptAsync\(promptManager\.preparePrompt\(prompt\)\);/;
            const oldHistLoopVanilla = /    const chatPool = \[\.\.\.messages\]\.reverse\(\);\r?\n    for \(let index = 0; index < chatPool\.length; index\+\+\) \{\r?\n        const chatPrompt = chatPool\[index\];\r?\n\r?\n        \/\/ We do not want to mutate the prompt\r?\n        const prompt = new Prompt\(chatPrompt\);\r?\n        prompt\.identifier = `chatHistory-\$\{messages\.length - index\}`;\r?\n        const chatMessage = await Message\.fromPromptAsync\(promptManager\.preparePrompt\(prompt\)\);/;
            const newHistLoopV121 = [
                '    // [ST-LagFix v12.1.0] _stPreBatchTokV121: reuse prepared prompts & warm both base and named payloads',
                '    const chatPool = [...messages].reverse();',
                '    const _stPreparedPool = new Array(Math.min(chatPool.length, 160));',
                "    if (chatPool.length > 1 && typeof tokenHandler?.countAsync === 'function') {",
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
                "    if (typeof tokenHandler?.countAsync === 'function' && Array.isArray(prompts?.collection)) {",
                '        const _stJobs = [];',
                '        for (let _pi = 0; _pi < prompts.collection.length; _pi++) {',
                '            const _sp = prompts.collection[_pi];',
                '            if (!_sp || !_sp.content) continue;',
                "            if (_sp.identifier && _sp.identifier !== 'main' && promptManager.isPromptDisabledForActiveCharacter?.(_sp.identifier)) continue;",
                "            _stJobs.push(tokenHandler.countAsync({ role: _sp.role || 'system', content: _sp.content }));",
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
        if (rOai.status === 'failed') failedParts.push(rOai.reason || 'Patch failed');
    }

    const incompOai = incompatibleFiles.filter((f) => f.checkId === 'patch_openai_presets_lazy');
    if (failedParts.length > 0) {
        results.push({ id: 'patch_openai_presets_lazy', status: 'failed', message: failedParts.join('; ') });
    } else if (appliedParts.length > 0) {
        results.push({ id: 'patch_openai_presets_lazy', status: 'applied', message: `Đã bật Lazy-Load OpenAI Presets: ${[...sidecarLabels, ...appliedParts].join(', ')}.` });
    } else if (incompOai.length > 0) {
        results.push({ id: 'patch_openai_presets_lazy', status: 'incompatible', message: `Lệch cấu trúc ở ${incompOai.map((f) => f.rel).join(', ')} — cần đưa về bản gốc ST hoặc Cài lại sạch.` });
    } else if (sidecarLabels.length > 0) {
        results.push({ id: 'patch_openai_presets_lazy', status: 'applied', message: `Đã đồng bộ sidecar Lazy-Load OpenAI Presets: ${sidecarLabels.join(', ')}.` });
    } else {
        results.push({ id: 'patch_openai_presets_lazy', status: 'skipped', message: 'Lazy-Load OpenAI Presets đã được bật trước đó.' });
    }
}

/**
 * Patches Macros 2.0 engine, lexer, and parser (`MacroEngine.js`, `MacroLexer.js`, `MacroParser.js`).
 * @param {{
 *   stPath: string,
 *   selected: Set<string>,
 *   backup: import('../patch-primitives.mjs').BackupSession,
 *   results: import('../patcher.mjs').PatchOutcome[],
 *   incompatibleFiles: import('../patcher.mjs').IncompatibleHookInfo[],
 * }} ctx
 * @returns {Promise<void>}
 */
export async function applyMacros2PerfPatch(ctx) {
    const { stPath, selected, backup, results, incompatibleFiles } = ctx;
    if (!selected.has('patch_macros2_perf')) return;

    const appliedParts = [];
    const failedParts = [];

    const mePath = path.join(stPath, 'public/scripts/macros/engine/MacroEngine.js');
    if (fs.existsSync(mePath)) {
        const rMe = await patchJsFile(backup, mePath, (src) => {
            let out = src;
            let didChange = false;

            if (!out.includes("if (!preProcessed.includes('{{'))")) {
                const patched = applyAnchorReplacements(out, [[
                    `        const preProcessed = this.#runPreProcessors(input, safeEnv);\n\n        const { cst, lexingErrors, parserErrors } = MacroParser.parseDocument(preProcessed);`,
                    () => `        const preProcessed = this.#runPreProcessors(input, safeEnv);\n        if (!preProcessed.includes('{{')) {\n            return this.#runPostProcessors(preProcessed, safeEnv);\n        }\n\n        const { cst, lexingErrors, parserErrors } = MacroParser.parseDocument(preProcessed);`,
                ]]);
                if (patched) {
                    out = patched;
                    didChange = true;
                }
            }

            if (!out.includes('_stTrimFastRe')) {
                const trimAnchor = `        this.addPostProcessor(\n            text => text.replace(/(?:\\r?\\n)*{{trim}}(?:\\r?\\n)*/gi, ''),\n            { priority: 20, source: 'core:legacy-trim' },\n        );`;
                const trimReplacement = `        // [ST-LagFix v4.4.1] Hybrid O(N) {{trim}}: fast-skip no '{{' + native C++ regex on <64KB + linear scan on >=64KB\n        const _stTrimFastRe = /(?:\\r?\\n)*\\{\\{trim\\}\\}(?:\\r?\\n)*/gi;\n        const _stTrimMarkerRe = /\\{\\{trim\\}\\}/gi;\n        const _stStripLegacyTrim = (text) => {\n            if (typeof text !== 'string' || text.length < 8 || !text.includes('{{')) return text;\n            if (text.length < 65536) return text.replace(_stTrimFastRe, '');\n            _stTrimMarkerRe.lastIndex = 0;\n            let m = _stTrimMarkerRe.exec(text);\n            if (!m) return text;\n            const parts = [];\n            const len = text.length;\n            let lastCopied = 0;\n            while (m) {\n                let left = m.index;\n                while (left > lastCopied && text.charCodeAt(left - 1) === 10) {\n                    left--;\n                    if (left > lastCopied && text.charCodeAt(left - 1) === 13) left--;\n                }\n                let right = m.index + 8;\n                while (right < len) {\n                    const c = text.charCodeAt(right);\n                    if (c === 10) { right++; continue; }\n                    if (c === 13 && right + 1 < len && text.charCodeAt(right + 1) === 10) { right += 2; continue; }\n                    break;\n                }\n                if (left > lastCopied) parts.push(text.slice(lastCopied, left));\n                lastCopied = right;\n                _stTrimMarkerRe.lastIndex = right;\n                m = _stTrimMarkerRe.exec(text);\n            }\n            if (lastCopied < len) parts.push(text.slice(lastCopied));\n            return parts.join('');\n        };\n        this.addPostProcessor(\n            _stStripLegacyTrim,\n            { priority: 20, source: 'core:legacy-trim' },\n        );`;
                if (out.includes(trimAnchor)) {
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
        if (rMe.status === 'failed') failedParts.push(rMe.reason || 'Patch failed');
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
        if (rMl.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_macros2_perf', rel: 'public/scripts/macros/engine/MacroLexer.js', needle: 'Plaintext: createToken' });
        if (rMl.status === 'failed') failedParts.push(rMl.reason || 'Patch failed');
    }

    const mpPath = path.join(stPath, 'public/scripts/macros/engine/MacroParser.js');
    if (fs.existsSync(mpPath)) {
        const rMp = await patchJsFile(backup, mpPath, (src) => {
            if (isCoreHookApplied('patch_macros2_perf', 'public/scripts/macros/engine/MacroParser.js', src)) return { status: 'already_applied' };
            const oldParse = `    parseDocument(input) {\n        if (!input) {\n            return { cst: null, errors: [{ message: 'Input is empty' }], lexingErrors: [], parserErrors: [] };\n        }\n\n        const lexingResult = MacroLexer.tokenize(input);\n\n        this.input = lexingResult.tokens;\n        const cst = this.document();\n\n        const errors = [\n            ...lexingResult.errors,\n            ...this.errors,\n        ];\n\n        return { cst, errors, lexingErrors: lexingResult.errors, parserErrors: this.errors };\n    }`;
            const classAnchor = 'class MacroParser extends CstParser {';
            if (!src.includes(oldParse) || !src.includes(classAnchor)) return { status: 'incompatible' };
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
        if (rMp.status === 'failed') failedParts.push(rMp.reason || 'Patch failed');
    }

    if (failedParts.length > 0) {
        results.push({ id: 'patch_macros2_perf', status: 'failed', message: failedParts.join('; ') });
    } else if (appliedParts.length > 0) {
        results.push({ id: 'patch_macros2_perf', status: 'applied', message: `Đã tăng tốc Macros 2.0 (ST v1.15+): ${appliedParts.join(' + ')}.` });
    } else {
        results.push({ id: 'patch_macros2_perf', status: 'skipped', message: 'Macros 2.0 đã được tối ưu sẵn hoặc ST đang ở bản cũ (< v1.15).' });
    }
}

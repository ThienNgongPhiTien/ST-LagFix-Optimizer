// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { deployTemplateSidecars, patchJsFile, writeFileAtomic } from '../patch-primitives.mjs';
import { CORE_PATCH_SIDECARS, getRuntimeSidecarSpecs, isCoreHookApplied } from '../core-patch-specs.mjs';
import { applyAnchorReplacements, findFunctionBlock } from '../structural-patcher.mjs';

export { applyAnchorReplacements };

export const CRITICAL_ESM_MODULEPRELOAD_PATHS = Object.freeze([
    'script.js',
    'lib.js',
    'lib/structured-clone/monkey-patch.js',
    'lib/swiped-events.js',
    'lib/eventemitter.js',
    'scripts/i18n.js',
    'scripts/RossAscends-mods.js',
    'scripts/constants.js',
    'scripts/utils.js',
    'scripts/events.js',
    'scripts/st-context.js',
    'scripts/power-user.js',
    'scripts/extensions.js',
    'scripts/world-info.js',
    'scripts/openai.js',
    'scripts/tokenizers.js',
]);

const MODULEPRELOAD_START_MARKER = '<!-- [ST-LagFix v13] modulepreload -->';
const MODULEPRELOAD_END_MARKER = '<!-- [/ST-LagFix v13] modulepreload -->';
const FONT_PRELOAD_START_MARKER = '<!-- [ST-LagFix v14] font-preload -->';
const FONT_PRELOAD_END_MARKER = '<!-- [/ST-LagFix v14] font-preload -->';

export const CRITICAL_FONT_PRELOAD_PATHS = Object.freeze([
    'webfonts/NotoSans/NotoSans-Regular.woff2',
    'webfonts/fa-solid-900.woff2',
]);

const FONT_FALLBACK_STACK = '"Noto Sans", "Segoe UI", "Roboto", "Noto Sans CJK SC", "Noto Sans CJK TC", "Noto Sans CJK JP", "PingFang SC", "PingFang TC", "Hiragino Sans", "Yu Gothic", "Microsoft YaHei", "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';

/**
 * Injects hot WOFF2 `<link rel="preload" as="font">` tags and clean Vi/CJK/Emoji font overrides into `public/index.html` `<head>` idempotently.
 * @param {string} htmlSrc
 * @param {{ publicRoot?: string }} [options]
 * @returns {{ status: 'applied' | 'already_applied' | 'incompatible', content: string }}
 */
export function applyIndexHtmlFontPreloadPatch(htmlSrc, options = {}) {
    if (typeof htmlSrc !== 'string' || !htmlSrc) {
        return { status: 'incompatible', content: String(htmlSrc || '') };
    }
    if (htmlSrc.includes(FONT_PRELOAD_START_MARKER)) {
        return { status: 'already_applied', content: htmlSrc };
    }
    const headCloseMatch = htmlSrc.match(/([ \t]*)<\/head>/i);
    if (!headCloseMatch || headCloseMatch.index === undefined) {
        return { status: 'incompatible', content: htmlSrc };
    }

    const eol = htmlSrc.includes('\r\n') ? '\r\n' : '\n';
    const existingPreloads = new Set(
        [...htmlSrc.matchAll(/<link\b[^>]*rel=["']preload["'][^>]*href=["']([^"']+)["'][^>]*>/gi)]
            .map((m) => String(m[1] || '').replace(/^\.?\//, '')),
    );
    const publicRoot = options.publicRoot ? path.resolve(options.publicRoot) : '';
    const checkWebfontsDisk = Boolean(publicRoot && fs.existsSync(path.join(publicRoot, 'webfonts')));
    const fontCandidates = CRITICAL_FONT_PRELOAD_PATHS.filter((rel) => {
        if (existingPreloads.has(rel)) return false;
        if (checkWebfontsDisk && !fs.existsSync(path.join(publicRoot, rel))) return false;
        return true;
    });

    const headIndent = headCloseMatch[1] || '';
    const tagIndent = `${headIndent}    `;
    const cssIndent = `${tagIndent}    `;
    const blockLines = [
        `${tagIndent}${FONT_PRELOAD_START_MARKER}`,
        ...fontCandidates.map((rel) => `${tagIndent}<link rel="preload" as="font" type="font/woff2" href="${rel}" crossorigin>`),
        `${tagIndent}<style>`,
        `${cssIndent}@font-face { font-family: "Font Awesome 6 Free"; font-style: normal; font-weight: 900; font-display: swap; src: url("webfonts/fa-solid-900.woff2") format("woff2"), url("webfonts/fa-solid-900.ttf") format("truetype"); }`,
        `${cssIndent}@font-face { font-family: "Noto Sans"; font-style: normal; font-weight: 800; font-display: swap; src: url("webfonts/NotoSans/NotoSans-ExtraBold.woff2") format("woff2"), url("webfonts/NotoSans/NotoSans-ExtraBold.woff") format("woff"); }`,
        `${cssIndent}@font-face { font-family: "Noto Sans"; font-style: italic; font-weight: 800; font-display: swap; src: url("webfonts/NotoSans/NotoSans-ExtraBoldItalic.woff2") format("woff2"), url("webfonts/NotoSans/NotoSans-ExtraBoldItalic.woff") format("woff"); }`,
        `${cssIndent}:root { --mainFontFamily: ${FONT_FALLBACK_STACK}; }`,
        `${tagIndent}</style>`,
        `${tagIndent}${FONT_PRELOAD_END_MARKER}`,
    ];
    const insertIdx = headCloseMatch.index;
    const prefix = htmlSrc.slice(0, insertIdx);
    const suffix = htmlSrc.slice(insertIdx);
    const needsLeadingEol = prefix.length > 0 && !prefix.endsWith('\n');
    return {
        status: 'applied',
        content: `${prefix}${needsLeadingEol ? eol : ''}${blockLines.join(eol)}${eol}${suffix}`,
    };
}

/**
 * Injects critical-path ESM `<link rel="modulepreload">` tags and V14 font preloads into `public/index.html` `<head>` idempotently.
 * @param {string} htmlSrc
 * @param {{ publicRoot?: string }} [options]
 * @returns {{ status: 'applied' | 'already_applied' | 'incompatible', content: string }}
 */
export function applyIndexHtmlModulePreloadPatch(htmlSrc, options = {}) {
    if (typeof htmlSrc !== 'string' || !htmlSrc) {
        return { status: 'incompatible', content: String(htmlSrc || '') };
    }
    let out = htmlSrc;
    let changed = false;

    if (!out.includes(MODULEPRELOAD_START_MARKER)) {
        const headCloseMatch = out.match(/([ \t]*)<\/head>/i);
        if (!headCloseMatch || headCloseMatch.index === undefined) {
            return { status: 'incompatible', content: htmlSrc };
        }

        const eol = out.includes('\r\n') ? '\r\n' : '\n';
        const existingPreloads = new Set(
            [...out.matchAll(/<link\b[^>]*rel=["']modulepreload["'][^>]*href=["']([^"']+)["'][^>]*>/gi)]
                .map((m) => String(m[1] || '').replace(/^\.?\//, '')),
        );
        const publicRoot = options.publicRoot ? path.resolve(options.publicRoot) : '';
        const checkDiskExists = Boolean(publicRoot && fs.existsSync(path.join(publicRoot, 'scripts/utils.js')));
        const candidates = CRITICAL_ESM_MODULEPRELOAD_PATHS.filter((rel) => {
            if (existingPreloads.has(rel)) return false;
            if (checkDiskExists && !fs.existsSync(path.join(publicRoot, rel))) return false;
            return true;
        });

        const headIndent = headCloseMatch[1] || '';
        const tagIndent = `${headIndent}    `;
        const blockLines = [
            `${tagIndent}${MODULEPRELOAD_START_MARKER}`,
            ...candidates.map((rel) => `${tagIndent}<link rel="modulepreload" href="${rel}">`),
            `${tagIndent}${MODULEPRELOAD_END_MARKER}`,
        ];
        const insertIdx = headCloseMatch.index;
        const prefix = out.slice(0, insertIdx);
        const suffix = out.slice(insertIdx);
        const needsLeadingEol = prefix.length > 0 && !prefix.endsWith('\n');
        out = `${prefix}${needsLeadingEol ? eol : ''}${blockLines.join(eol)}${eol}${suffix}`;
        changed = true;
    }

    const fontRes = applyIndexHtmlFontPreloadPatch(out, options);
    if (fontRes.status === 'incompatible') {
        return { status: 'incompatible', content: htmlSrc };
    }
    if (fontRes.status === 'applied') {
        out = fontRes.content;
        changed = true;
    }

    return { status: changed ? 'applied' : 'already_applied', content: out };
}

/**
 * Patches `src/server-main.js` global HTTP/HTTPS agents to enable Keep-Alive with safe idle limits
 * and `ST_LAGFIX_DISABLE_KEEPALIVE=1` opt-out while keeping PrivateRequestAgent/ProxyAgent intact.
 * @param {string} src
 * @returns {{ status: 'applied' | 'already_applied' | 'incompatible', content: string }}
 */
export function applyKeepAliveAgentPatch(src) {
    if (src.includes('_stKeepAliveAgentV13')) {
        return { status: 'already_applied', content: src };
    }
    const keepAliveRe = /([ \t]*)http\.globalAgent\s*=\s*new\s+http\.Agent\(\{\s*keepAlive:\s*cliArgs\.enableKeepAlive\s*\}\);(\r?\n)\1https\.globalAgent\s*=\s*new\s+https\.Agent\(\{\s*keepAlive:\s*cliArgs\.enableKeepAlive\s*\}\);/;
    const match = src.match(keepAliveRe);
    if (!match) {
        return { status: 'incompatible', content: src };
    }
    const indent = match[1];
    const eol = match[2];
    const replacement = [
        `${indent}const _stKeepAliveAgentV13 = process.env.ST_LAGFIX_DISABLE_KEEPALIVE !== '1' && cliArgs.enableKeepAlive !== false;`,
        `${indent}const _stKeepAliveOptsV13 = _stKeepAliveAgentV13`,
        `${indent}    ? { keepAlive: true, keepAliveMsecs: 30000, maxFreeSockets: 16, timeout: 45000 }`,
        `${indent}    : { keepAlive: false };`,
        `${indent}http.globalAgent = new http.Agent(_stKeepAliveOptsV13);`,
        `${indent}https.globalAgent = new https.Agent(_stKeepAliveOptsV13);`,
    ].join(eol);
    let out = src.replace(keepAliveRe, () => replacement);
    out = out.replace(
        /^([ \t]*enableKeepAlive:\s*)cliArgs\.enableKeepAlive,/m,
        "$1(process.env.ST_LAGFIX_DISABLE_KEEPALIVE !== '1' && cliArgs.enableKeepAlive !== false),",
    );
    out = out.replace(
        /(initRequestProxy\(\{[^}]*\benableKeepAlive:\s*)cliArgs\.enableKeepAlive\b/,
        "$1(process.env.ST_LAGFIX_DISABLE_KEEPALIVE !== '1' && cliArgs.enableKeepAlive !== false)",
    );
    return { status: 'applied', content: out };
}

/**
 * Retries an HTTP/HTTPS request factory once when an idle keep-alive socket resets before the body is sent.
 * @template T
 * @param {(attempt: number) => Promise<T>} requestFn
 * @param {{ isBodySent?: () => boolean }} [options]
 * @returns {Promise<T>}
 */
export async function retryOnceOnPreBodyReset(requestFn, options = {}) {
    try {
        return await requestFn(0);
    } catch (err) {
        const anyErr = /** @type {any} */ (err);
        const code = anyErr?.code || anyErr?.cause?.code;
        const bodySent = typeof options.isBodySent === 'function'
            ? Boolean(options.isBodySent())
            : Boolean(anyErr?.bodySent);
        if (code === 'ECONNRESET' && !bodySent) {
            return await requestFn(1);
        }
        throw err;
    }
}

/**
 * Finds the `saveSettings` try-block fetching `/api/settings/save` for delta-save wrapping.
 * @param {string} src
 * @returns {string | null}
 */
function findSaveSettingsTryBlock(src) {
    const fn = findFunctionBlock(src, 'saveSettings');
    const scope = fn ? fn.bodyText : src;
    const m = scope.match(/[ \t]*try\s*\{[\s\S]*?fetch\(['"]\/api\/settings\/save['"],\s*saveSettingsRequest\)[\s\S]*?await\s+eventSource\.emit\(event_types\.SETTINGS_UPDATED\);/);
    if (!m) return null;
    const block = m[0];
    if (block.includes('saveSettingsWithDelta(') || /\}\s*catch\b/.test(block)) return null;
    return block;
}

/**
 * Applies Wave 8 sidecar and boot/HTTP pipeline patches (Waves 1–4).
 * @param {{
 *   stPath: string,
 *   configPath?: string,
 *   selected: Set<string>,
 *   backup: import('../patch-primitives.mjs').BackupSession,
 *   results: import('../patcher.mjs').PatchOutcome[],
 *   incompatibleFiles?: import('../patcher.mjs').IncompatibleHookInfo[],
 *   options?: import('../patcher.mjs').ApplyOptimizationsOptions,
 *   recordHookOutcome: (checkId: string, relPath: string, resObj: { changed: boolean, status: string, reason?: string }, label: string, appliedParts: string[], failedParts: string[]) => void,
 * }} ctx
 * @returns {Promise<void>}
 */
export async function applyWave8Patches(ctx) {
    const { stPath, configPath, selected, backup, results, incompatibleFiles, recordHookOutcome } = ctx;
    const forceOverwrite = Boolean(ctx.options?.forceOverwrite || ctx.options?.forceCleanReinstall);
    // =========================================================================
    // 15c. Core Patch v8.0.0 Wave 1 (Sidecar Modules: S1 + S2 + A2)
    // =========================================================================
    if (selected.has('patch_v8_wave1_pipeline')) {
        const appliedParts = [];
        const failedParts = [];

        const sidecarRes = await deployTemplateSidecars(stPath, backup, CORE_PATCH_SIDECARS.patch_v8_wave1_pipeline, { forceOverwrite });
        const sidecarsOk = sidecarRes.ok;
        if (sidecarRes.appliedLabels.length > 0) appliedParts.push(...sidecarRes.appliedLabels);
        if (sidecarRes.failedReasons.length > 0) failedParts.push(...sidecarRes.failedReasons);

        if (sidecarsOk) {
            // A. Hook public/scripts/world-info.js (S1)
            const wiCliAbs = path.join(stPath, 'public/scripts/world-info.js');
            const rWiHook = await patchJsFile(backup, wiCliAbs, (src) => {
                if (isCoreHookApplied('patch_v8_wave1_pipeline', 'public/scripts/world-info.js', src)) {
                    return { status: 'already_applied' };
                }
                const impAnchor = "import { Fuse } from '../lib.js';";
                const autoAnchor = 'function _stGetWiAutomaton(sortedEntries) {\n    const defCs = !!world_info_case_sensitive;';
                const scanRefAnchor = '        const _stWiAuto = (count === 0 && sortedEntries.length === _stWiAutoInit.n) ? _stWiAutoInit : _stGetWiAutomaton(sortedEntries);\n        _stPassScanCache.clear();';
                const scoreAnchor = '    getScore(entry, scanState) {\n        const bufferState = this.get(entry, scanState);';
                let out = applyAnchorReplacements(src, [
                    [impAnchor, (t) => `${t}\nimport { getOrBuildWiIndex, computeEntryScoreFast } from './st-v8-wi-engine.js';`],
                    [autoAnchor, () => `function _stGetWiAutomaton(sortedEntries) {\n    if (!globalThis.__ST_V8_DISABLE_WI__) return getOrBuildWiIndex(sortedEntries, world_info_case_sensitive, world_info_match_whole_words, _wiGetCachedParsedRegex);\n    const defCs = !!world_info_case_sensitive;`],
                    [scanRefAnchor, () => `        const _stWiAuto = (count === 0 && sortedEntries.length === _stWiAutoInit.n) ? _stWiAutoInit : _stGetWiAutomaton(sortedEntries);\n        buffer._stWiAuto = _stWiAuto;\n        buffer._stScanCache = _stPassScanCache;\n        _stPassScanCache.clear();`],
                    [scoreAnchor, () => `    getScore(entry, scanState) {\n        if (!globalThis.__ST_V8_DISABLE_WI__ && this._stWiAuto) {\n            const _b = this.getBundle(entry, scanState);\n            const _sv = this._stWiAuto.scanBundle(_b, this._stScanCache);\n            const _fastScore = computeEntryScoreFast(this._stWiAuto, entry, _sv, _b.text, (t, k, e) => this.matchKeys(t, k, e), world_info_logic);\n            if (_fastScore !== null) return _fastScore;\n        }\n        const bufferState = this.get(entry, scanState);`],
                ]);
                if (!out) return { status: 'incompatible' };
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v8_wave1_pipeline', 'public/scripts/world-info.js', rWiHook, 'hook world-info.js (S1)', appliedParts, failedParts);

            // B. Hook src/endpoints/tokenizers.js (S2 Backend)
            const tokEpAbs = path.join(stPath, 'src/endpoints/tokenizers.js');
            const rTokEpHook = await patchJsFile(backup, tokEpAbs, (src) => {
                if (isCoreHookApplied('patch_v8_wave1_pipeline', 'src/endpoints/tokenizers.js', src)) return { status: 'already_applied' };
                const impAnchor = "import { stSqliteStore } from '../st-sqlite-store.js';";
                const routerAnchor = 'export const router = express.Router();';
                if (!src.includes(impAnchor) || !src.includes(routerAnchor) || !src.includes('countSpTextChunked') || !src.includes('countWebTextChunked') || !src.includes('makeTokenCacheKey')) return { status: 'incompatible' };
                let out = src;
                out = out.replace(impAnchor, () => `${impAnchor}\nimport { registerV8TokenBatchRoute } from '../st-v8-token-engine.js';`);
                out = out.replace(routerAnchor, () => `${routerAnchor}\n\nregisterV8TokenBatchRoute(router, {\n    getTokenizerModel,\n    getTiktokenTokenizer,\n    countWebTokenizerTokens,\n    countSentencepieceArrayTokens,\n    countWebTextChunked,\n    countSpTextChunked,\n    getSpTokenizerId,\n    getTokenCache,\n    setTokenCache,\n    makeTokenCacheKey,\n    guesstimate,\n    tokenizers: {\n        llama: spp_llama, nerd: spp_nerd, nerdV2: spp_nerd_v2, mistral: spp_mistral,\n        yi: spp_yi, gemma: spp_gemma, jamba: spp_jamba,\n        claude: claude_tokenizer, llama3: llama3_tokenizer, qwen2: qwen2Tokenizer,\n        commandR: commandRTokenizer, commandA: commandATokenizer, nemo: nemoTokenizer, deepseek: deepseekTokenizer,\n    },\n});`);
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v8_wave1_pipeline', 'src/endpoints/tokenizers.js', rTokEpHook, 'hook src/endpoints/tokenizers.js (S2)', appliedParts, failedParts);

            // C. Hook public/scripts/tokenizers.js (S2 Frontend + V14 Sharded tokenCache)
            const tokCliAbs = path.join(stPath, 'public/scripts/tokenizers.js');
            const rTokCliHook = await patchJsFile(backup, tokCliAbs, (src) => {
                const initAnchor = '    await loadTokenCache();\n    registerDebugFunction(\'resetTokenCache\'';
                const loadTokOld = `async function loadTokenCache() {\n    try {\n        console.debug('Chat Completions: loading token cache');\n        tokenCache = await objectStore.getItem('tokenCache') || {};\n    } catch (e) {\n        console.log('Chat Completions: unable to load token cache, using default value', e);\n        tokenCache = {};\n    }\n}`;
                const loadTokSharded = [
                    '// [ST-LagFix v14.0.0] _stShardedTokCacheV14',
                    'function _stGetActiveTokenChatId() {',
                    "    let chatId = 'undefined';",
                    '    try {',
                    '        if (selected_group) {',
                    '            chatId = groups.find(x => x.id == selected_group)?.chat_id;',
                    '        } else if (this_chid !== undefined) {',
                    '            chatId = characters[this_chid]?.chat;',
                    '        }',
                    '    } catch {',
                    "        console.log('No character / group selected. Using default cache item');",
                    '    }',
                    '    const id = String(chatId ?? \'undefined\');',
                    "    return (id === '__proto__' || id === 'constructor' || id === 'prototype') ? 'undefined' : id;",
                    '}',
                    'const _stTokShardCtrl = createShardedTokenCacheController({',
                    '    store: objectStore,',
                    "    legacyKey: 'tokenCache',",
                    "    indexKey: 'tc:__chats__',",
                    '    cache: tokenCache,',
                    '});',
                    'let _stTokChatChangedBound = false;',
                    'async function loadTokenCache() {',
                    '    try {',
                    "        console.debug('Chat Completions: loading token cache');",
                    '        await _stTokShardCtrl.migrateLegacyOnce();',
                    '        await _stTokShardCtrl.loadActiveChat(_stGetActiveTokenChatId());',
                    '    } catch (e) {',
                    "        console.log('Chat Completions: unable to load token cache, using default value', e);",
                    '    }',
                    "    if (!_stTokChatChangedBound && typeof eventSource?.on === 'function' && event_types?.CHAT_CHANGED) {",
                    '        _stTokChatChangedBound = true;',
                    '        eventSource.on(event_types.CHAT_CHANGED, () => {',
                    '            void _stTokShardCtrl.loadActiveChat(_stGetActiveTokenChatId());',
                    '        });',
                    '    }',
                    '}',
                ].join('\n');
                const saveTokOld = `export async function saveTokenCache() {\n    try {\n        console.debug('Chat Completions: saving token cache');\n        await objectStore.setItem('tokenCache', tokenCache);\n    } catch (e) {\n        console.log('Chat Completions: unable to save token cache', e);\n    }\n}`;
                const saveTokV119 = `// [ST-LagFix v11.9.0] _stDebounceTokCacheV119\nlet _stTokSaveTimer = null;\nlet _stTokSaveDirty = false;\nasync function _stFlushTokenCacheNow() {\n    if (_stTokSaveTimer) { clearTimeout(_stTokSaveTimer); _stTokSaveTimer = null; }\n    if (!_stTokSaveDirty) return;\n    _stTokSaveDirty = false;\n    try {\n        console.debug('Chat Completions: saving token cache');\n        await objectStore.setItem('tokenCache', tokenCache);\n    } catch (e) {\n        console.log('Chat Completions: unable to save token cache', e);\n    }\n}\nif (typeof window !== 'undefined' && !window.__ST_TOK_FLUSH_BOUND__) {\n    window.__ST_TOK_FLUSH_BOUND__ = true;\n    window.addEventListener('pagehide', () => { void _stFlushTokenCacheNow(); });\n    window.addEventListener('beforeunload', () => { void _stFlushTokenCacheNow(); });\n}\nexport async function saveTokenCache() {\n    _stTokSaveDirty = true;\n    if (_stTokSaveTimer) return;\n    _stTokSaveTimer = setTimeout(() => {\n        _stTokSaveTimer = null;\n        void _stFlushTokenCacheNow();\n    }, 1500);\n}`;
                const saveTokSharded = [
                    '// [ST-LagFix v11.9.0] _stDebounceTokCacheV119',
                    'let _stTokSaveTimer = null;',
                    'let _stTokSaveDirty = false;',
                    'async function _stFlushTokenCacheNow() {',
                    '    if (_stTokSaveTimer) { clearTimeout(_stTokSaveTimer); _stTokSaveTimer = null; }',
                    '    if (!_stTokSaveDirty) return;',
                    '    _stTokSaveDirty = false;',
                    '    try {',
                    "        console.debug('Chat Completions: saving token cache');",
                    '        await _stTokShardCtrl.flushDirty();',
                    '    } catch (e) {',
                    '        _stTokSaveDirty = true;',
                    "        console.log('Chat Completions: unable to save token cache', e);",
                    '    }',
                    '}',
                    "if (typeof window !== 'undefined' && !window.__ST_TOK_FLUSH_BOUND__) {",
                    '    window.__ST_TOK_FLUSH_BOUND__ = true;',
                    "    window.addEventListener('pagehide', () => { void _stFlushTokenCacheNow(); });",
                    "    window.addEventListener('beforeunload', () => { void _stFlushTokenCacheNow(); });",
                    '}',
                    'export async function saveTokenCache() {',
                    '    const _activeId = _stGetActiveTokenChatId();',
                    "    if (Object.hasOwn(tokenCache, _activeId) && tokenCache[_activeId] && typeof tokenCache[_activeId] === 'object') {",
                    '        _stTokShardCtrl.markDirty(_activeId);',
                    '    }',
                    '    _stTokSaveDirty = true;',
                    '    if (_stTokSaveTimer) return;',
                    '    _stTokSaveTimer = setTimeout(() => {',
                    '        _stTokSaveTimer = null;',
                    '        void _stFlushTokenCacheNow();',
                    '    }, 1500);',
                    '}',
                ].join('\n');
                const resetTokInnerOld = "        Object.keys(tokenCache).forEach(key => delete tokenCache[key]);\n        await objectStore.removeItem('tokenCache');";
                const resetTokInnerNew = [
                    '        if (_stTokSaveTimer) { clearTimeout(_stTokSaveTimer); _stTokSaveTimer = null; }',
                    '        _stTokSaveDirty = false;',
                    '        await _stTokShardCtrl.resetAll();',
                ].join('\n');
                const getTokObjOld = [
                    'function getTokenCacheObject() {',
                    "    let chatId = 'undefined';",
                    '',
                    '    try {',
                    '        if (selected_group) {',
                    '            chatId = groups.find(x => x.id == selected_group)?.chat_id;',
                    '        } else if (this_chid !== undefined) {',
                    '            chatId = characters[this_chid].chat;',
                    '        }',
                    '    } catch {',
                    "        console.log('No character / group selected. Using default cache item');",
                    '    }',
                    '',
                    "    if (typeof tokenCache[chatId] !== 'object') {",
                    '        tokenCache[chatId] = {};',
                    '    }',
                    '',
                    '    return tokenCache[String(chatId)];',
                    '}',
                ].join('\n');
                const getTokObjSharded = [
                    'function getTokenCacheObject() {',
                    '    const chatId = _stGetActiveTokenChatId();',
                    '',
                    "    if (!Object.hasOwn(tokenCache, chatId) || typeof tokenCache[chatId] !== 'object' || tokenCache[chatId] === null) {",
                    '        tokenCache[chatId] = {};',
                    '        void _stTokShardCtrl.loadActiveChat(chatId);',
                    '    }',
                    '',
                    '    return tokenCache[chatId];',
                    '}',
                ].join('\n');
                const applyShardedTokCache = (code) => {
                    if (code.includes('_stShardedTokCacheV14')) return code;
                    const saveAnchor = code.includes(saveTokV119) ? saveTokV119 : (code.includes(saveTokOld) ? saveTokOld : null);
                    if (!saveAnchor || !code.includes(loadTokOld) || !code.includes(resetTokInnerOld) || !code.includes(getTokObjOld)) {
                        return null;
                    }
                    let next = code.replace(
                        /(import\s*\{)([^}]*)(\}\s*from\s*['"]\.\/st-v8-token-client\.js['"];)/,
                        (m, p1, names, p3) => (names.includes('createShardedTokenCacheController')
                            ? m
                            : `${p1}${names.trimEnd()}, createShardedTokenCacheController ${p3}`),
                    );
                    if (!next.includes('createShardedTokenCacheController')) return null;
                    next = next.replace(loadTokOld, () => loadTokSharded);
                    next = next.replace(saveAnchor, () => saveTokSharded);
                    next = next.replace(resetTokInnerOld, () => resetTokInnerNew);
                    next = next.replace(getTokObjOld, () => getTokObjSharded);
                    return next;
                };
                if (src.includes('batchCountOpenAIMessages(') && src.includes('installTokenPrewarmer(')) {
                    if (src.includes('_stShardedTokCacheV14')) {
                        return { status: 'already_applied' };
                    }
                    const upgraded = applyShardedTokCache(src);
                    if (upgraded) {
                        return { status: 'applied', content: upgraded };
                    }
                    if (src.includes(saveTokOld) && !src.includes('_stDebounceTokCacheV119')) {
                        return { status: 'applied', content: src.replace(saveTokOld, () => saveTokV119) };
                    }
                    return { status: 'already_applied' };
                }
                const impAnchor = "import { characters, event_types, eventSource, main_api, nai_settings, online_status, this_chid } from '../script.js';";
                const textCountAnchor = '    if (typeof cacheObject[cacheKey] === \'number\') {\n        return cacheObject[cacheKey];\n    }\n\n    const result = (await callTokenizerAsync(tokenizerType, str)) + padding;';
                const oaiSyncAnchor = '        const hash = getStringHash(JSON.stringify(message));\n        const cacheKey = `${model}-${hash}`;\n        const cachedCount = cacheObject[cacheKey];\n\n        if (typeof cachedCount === \'number\') {';
                const oaiAsyncAnchor = 'export async function countTokensOpenAIAsync(messages, full = false) {\n    const tokenizerEndpoint = `/api/tokenizers/openai/count?model=${getTokenizerModel()}`;\n    const cacheObject = getTokenCacheObject();\n\n    if (!Array.isArray(messages)) {\n        messages = [messages];\n    }';
                let out = applyAnchorReplacements(src, [
                    [impAnchor, () => `import { characters, event_types, eventSource, getRequestHeaders, main_api, nai_settings, online_status, this_chid } from '../script.js';\nimport { batchCountOpenAIMessages, coalescedCountText, createShardedTokenCacheController, extractTokenizerKeyFromUrl, getCachedOpenAIMsg, installTokenPrewarmer } from './st-v8-token-client.js';`],
                    [textCountAnchor, () => `    if (typeof cacheObject[cacheKey] === 'number') {\n        return cacheObject[cacheKey];\n    }\n    if (!globalThis.__ST_V8_DISABLE_TOKEN_BATCH__ && TOKENIZER_URLS[tokenizerType]?.count) {\n        const _tokSlug = extractTokenizerKeyFromUrl(TOKENIZER_URLS[tokenizerType].count);\n        if (_tokSlug) {\n            return await coalescedCountText({\n                tokenizerKey: _tokSlug,\n                text: str,\n                padding,\n                cacheObject,\n                stCacheKey: cacheKey,\n                getHeadersFn: getRequestHeaders,\n                fallbackSingleFn: (t) => callTokenizerAsync(tokenizerType, t),\n            });\n        }\n    }\n\n    const result = (await callTokenizerAsync(tokenizerType, str)) + padding;`],
                    [oaiSyncAnchor, () => `        const _serMsg = JSON.stringify(message);\n        const hash = getStringHash(_serMsg);\n        const cacheKey = \`\${model}-\${hash}\`;\n        const cachedCount = typeof cacheObject[cacheKey] === 'number' ? cacheObject[cacheKey] : getCachedOpenAIMsg(model, _serMsg);\n\n        if (typeof cachedCount === 'number') {`],
                    [oaiAsyncAnchor, () => `export async function countTokensOpenAIAsync(messages, full = false) {\n    const tokenizerEndpoint = \`/api/tokenizers/openai/count?model=\${getTokenizerModel()}\`;\n    const cacheObject = getTokenCacheObject();\n\n    if (!Array.isArray(messages)) {\n        messages = [messages];\n    }\n    if (!globalThis.__ST_V8_DISABLE_TOKEN_BATCH__) {\n        return await batchCountOpenAIMessages({\n            messages,\n            model: getTokenizerModel(),\n            full,\n            cacheObject,\n            getStringHashFn: getStringHash,\n            getHeadersFn: getRequestHeaders,\n            fallbackSingleFn: async (msg, m) => {\n                const d = await jQuery.ajax({\n                    async: true,\n                    type: 'POST',\n                    url: \`/api/tokenizers/openai/count?model=\${m}\`,\n                    data: JSON.stringify([msg]),\n                    dataType: 'json',\n                    contentType: 'application/json',\n                });\n                return Number(d.token_count);\n            },\n        });\n    }`],
                    [initAnchor, () => `    await loadTokenCache();\n    if (!globalThis.__ST_V8_DISABLE_TOKEN_BATCH__) {\n        installTokenPrewarmer({\n            eventSource,\n            event_types,\n            getMainApi: () => main_api,\n            getModel: getTokenizerModel,\n            getTokenizerInfo: () => {\n                let t = power_user.tokenizer;\n                if (t === tokenizers.BEST_MATCH) t = getTokenizerBestMatch(main_api);\n                return extractTokenizerKeyFromUrl(TOKENIZER_URLS[t]?.count || '');\n            },\n            getHeadersFn: getRequestHeaders,\n        });\n    }\n    registerDebugFunction('resetTokenCache'`],
                ]);
                if (!out) return { status: 'incompatible' };
                const shardedOut = applyShardedTokCache(out);
                if (shardedOut) {
                    out = shardedOut;
                } else if (out.includes(saveTokOld) && !out.includes('_stDebounceTokCacheV119')) {
                    out = out.replace(saveTokOld, () => saveTokV119);
                }
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v8_wave1_pipeline', 'public/scripts/tokenizers.js', rTokCliHook, 'hook public/scripts/tokenizers.js (S2)', appliedParts, failedParts);

            // D. Hook public/script.js (A2)
            const scriptCliAbs = path.join(stPath, 'public/script.js');
            const rStreamHook = await patchJsFile(backup, scriptCliAbs, (src) => {
                if (isCoreHookApplied('patch_v8_wave1_pipeline', 'public/script.js', src)) return { status: 'already_applied' };
                const fragPropLines = (indent) => [
                    `${indent}formatFragmentFn: typeof _stMessageFormattingToFragment === 'function'`,
                    `${indent}    ? (chunkText) => _stMessageFormattingToFragment(`,
                    `${indent}        chunkText,`,
                    `${indent}        chat[messageId].name,`,
                    `${indent}        chat[messageId].is_system,`,
                    `${indent}        chat[messageId].is_user,`,
                    `${indent}        messageId,`,
                    `${indent}        {},`,
                    `${indent}        false,`,
                    `${indent}    )`,
                    `${indent}    : null,`,
                ].join('\n');
                const guardPropLines = (indent) => [
                    `${indent}domPurify: typeof DOMPurify !== 'undefined' ? DOMPurify : null,`,
                    `${indent}canPlainTextAppend: (() => { try { const _rs = typeof getRegexScripts === 'function' ? getRegexScripts() : (typeof extension_settings !== 'undefined' && Array.isArray(extension_settings?.regex) ? extension_settings.regex : null); return !Array.isArray(_rs) || !_rs.some((s) => s && !s.disabled && s.markdownOnly); } catch { return false; } })(),`,
                ].join('\n');
                if (src.includes('renderStreamIncremental(')) {
                    let out = src;
                    let changed = false;
                    const oldSyncTrue = '                    applyFadeInFn: applyStreamFadeIn,\n                    syncFlush: true,\n                });';
                    const flexSyncTrue = /applyFadeInFn:\s*applyStreamFadeIn,?\s*\n(\s*)syncFlush:\s*true,?\s*\n(\s*)\}\);/;
                    const upgradeAnchor = '                    applyFadeInFn: applyStreamFadeIn,\n                });';
                    const flexSyncAnchor = /applyFadeInFn:\s*applyStreamFadeIn,?\s*\n(\s*)\}\);/;
                    if (out.includes(oldSyncTrue)) {
                        out = out.replace(oldSyncTrue, () => '                    applyFadeInFn: applyStreamFadeIn,\n                    syncFlush: false,\n                });');
                        changed = true;
                    } else if (flexSyncTrue.test(out)) {
                        out = out.replace(flexSyncTrue, (_m, indent1, indent2) => `applyFadeInFn: applyStreamFadeIn,\n${indent1}syncFlush: false,\n${indent2}});`);
                        changed = true;
                    } else if (out.includes(upgradeAnchor)) {
                        out = out.replace(upgradeAnchor, () => '                    applyFadeInFn: applyStreamFadeIn,\n                    syncFlush: false,\n                });');
                        changed = true;
                    } else if (flexSyncAnchor.test(out)) {
                        out = out.replace(flexSyncAnchor, (_m, indent) => `applyFadeInFn: applyStreamFadeIn,\n${indent}    syncFlush: false,\n${indent}});`);
                        changed = true;
                    }
                    if (!out.includes('formatFragmentFn:')) {
                        const applyLineRe = /^([ \t]*)applyFadeInFn:\s*applyStreamFadeIn,/m;
                        if (applyLineRe.test(out)) {
                            out = out.replace(applyLineRe, (line, indent) => `${fragPropLines(indent)}\n${line}`);
                            changed = true;
                        }
                    }
                    if (!out.includes('domPurify:')) {
                        const applyLineRe = /^([ \t]*)applyFadeInFn:\s*applyStreamFadeIn,/m;
                        if (applyLineRe.test(out)) {
                            out = out.replace(applyLineRe, (line, indent) => `${guardPropLines(indent)}\n${line}`);
                            changed = true;
                        }
                    }
                    if (changed) {
                        return { status: 'applied', content: out };
                    }
                    return { status: 'incompatible', reason: 'renderStreamIncremental thiếu anchor syncFlush: false / formatFragmentFn / domPurify' };
                }
                const impAnchor = "import { humanizedDateTime, favsToHotswap, getMessageTimeStamp, dragElement, isMobile, initRossMods } from './scripts/RossAscends-mods.js';";
                const streamAnchor = `            const formattedText = messageFormatting(\n                processedText,\n                chat[messageId].name,\n                chat[messageId].is_system,\n                chat[messageId].is_user,\n                messageId,\n                {},\n                false,\n            );\n            if (this.messageTextDom instanceof HTMLElement) {\n                if (power_user.stream_fade_in) {\n                    applyStreamFadeIn(this.messageTextDom, formattedText);\n                } else {\n                    this.messageTextDom.innerHTML = formattedText;\n                }\n            }`;
                if (!src.includes(impAnchor) || !src.includes(streamAnchor)) return { status: 'incompatible' };
                let out = src;
                out = out.replace(impAnchor, () => `${impAnchor}\nimport { renderStreamIncremental } from './scripts/st-v8-stream-renderer.js';`);
                out = out.replace(streamAnchor, () => `            if (this.messageTextDom instanceof HTMLElement) {\n                renderStreamIncremental({\n                    dom: this.messageTextDom,\n                    messageId,\n                    processedText,\n                    isFinal: Boolean(isFinal),\n                    streamFadeIn: Boolean(power_user.stream_fade_in),\n                    formatFn: (chunkText) => messageFormatting(\n                        chunkText,\n                        chat[messageId].name,\n                        chat[messageId].is_system,\n                        chat[messageId].is_user,\n                        messageId,\n                        {},\n                        false,\n                    ),\n${fragPropLines('                    ')}\n${guardPropLines('                    ')}\n                    applyFadeInFn: applyStreamFadeIn,\n                    syncFlush: false,\n                });\n            }`);
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v8_wave1_pipeline', 'public/script.js', rStreamHook, 'hook public/script.js (A2)', appliedParts, failedParts);

            // E. Hook public/scripts/util/stream-fadein.js (skip heavy/raw HTML tags so Intl.Segmenter & morphdom cannot freeze Edge)
            const fadeInAbs = path.join(stPath, 'public/scripts/util/stream-fadein.js');
            if (fs.existsSync(fadeInAbs)) {
                const rFadeHook = await patchJsFile(backup, fadeInAbs, (src) => {
                    if (isCoreHookApplied('patch_v8_wave1_pipeline', 'public/scripts/util/stream-fadein.js', src)) {
                        return { status: 'already_applied' };
                    }
                    const oldSkip = "if (textNode.parentElement && textNode.parentElement.closest('pre, code')) {";
                    if (!src.includes(oldSkip)) return { status: 'incompatible' };
                    const out = src.replace(oldSkip, () => "if (textNode.parentElement && textNode.parentElement.closest('pre, code, style, script, svg, iframe, textarea')) { /* _stFadeInSafeHtmlV121 */");
                    return { status: 'applied', content: out };
                });
                recordHookOutcome('patch_v8_wave1_pipeline', 'public/scripts/util/stream-fadein.js', rFadeHook, 'hook stream-fadein.js (V12.1 HTML guard)', appliedParts, failedParts);
            }
        }

        if (failedParts.length > 0) {
            results.push({ id: 'patch_v8_wave1_pipeline', status: 'failed', message: failedParts.join('; ') });
        } else if (appliedParts.length > 0) {
            results.push({ id: 'patch_v8_wave1_pipeline', status: 'applied', message: `Đã bật v8.0.0 Đợt 1 (${appliedParts.join(', ')}).` });
        } else {
            results.push({ id: 'patch_v8_wave1_pipeline', status: 'skipped', message: 'Các Sidecar v8.0.0 Đợt 1 đã được bật sẵn.' });
        }
    }

    // =========================================================================
    // 15d. Core Patch v8.0.0 Wave 2 (Sidecar Modules: S3 + S4)
    // =========================================================================
    if (selected.has('patch_v8_wave2_storage')) {
        const appliedParts = [];
        const failedParts = [];

        const sidecarRes = await deployTemplateSidecars(stPath, backup, getRuntimeSidecarSpecs('patch_v8_wave2_storage'), { forceOverwrite });
        const sidecarsOk = sidecarRes.ok;
        if (sidecarRes.appliedLabels.length > 0) appliedParts.push(...sidecarRes.appliedLabels);
        if (sidecarRes.failedReasons.length > 0) failedParts.push(...sidecarRes.failedReasons);

        if (sidecarsOk) {
            // A. Hook src/endpoints/chats.js (S3)
            const chatsEpAbs = path.join(stPath, 'src/endpoints/chats.js');
            const rChatsHook = await patchJsFile(backup, chatsEpAbs, (src) => {
                if (isCoreHookApplied('patch_v8_wave2_storage', 'src/endpoints/chats.js', src) && src.includes('enqueueFileOp:')) {
                    return { status: 'already_applied' };
                }
                if (src.includes('registerV8ChatDeltaRoute(')) {
                    let healed = src;
                    let didHeal = false;
                    if (!healed.includes('enqueueFileOp:')) {
                        const eqAnchor = '    sanitize,\n';
                        if (healed.includes(eqAnchor)) {
                            healed = healed.replace(eqAnchor, () => `${eqAnchor}    enqueueFileOp: typeof _stEnqueueChatFileOp === 'function' ? _stEnqueueChatFileOp : null,\n`);
                            didHeal = true;
                        }
                    }
                    return didHeal ? { status: 'applied', content: healed } : { status: 'already_applied' };
                }
                const impAnchor = "import fs from 'node:fs';";
                const routerAnchor = 'export const router = express.Router();';
                if (!src.includes(impAnchor) || !src.includes(routerAnchor)) return { status: 'incompatible' };
                let out = src;
                out = out.replace(impAnchor, () => `${impAnchor}\nimport { registerV8ChatDeltaRoute } from '../st-v8-storage-engine.js';`);
                const guardFn = src.includes('stSqliteStore.guardChatSizeDrop')
                    ? '(...a) => stSqliteStore.guardChatSizeDrop(...a)'
                    : '() => {}';
                const backupFn = src.includes('_stBackupLargeChatAsync') ? "typeof _stBackupLargeChatAsync === 'function' ? _stBackupLargeChatAsync : null" : 'null';
                out = out.replace(routerAnchor, () => `${routerAnchor}\nregisterV8ChatDeltaRoute(router, {\n    sanitize,\n    enqueueFileOp: typeof _stEnqueueChatFileOp === 'function' ? _stEnqueueChatFileOp : null,\n    isPathUnderParent,\n    checkChatIntegrity: typeof checkChatIntegrity === 'function' ? checkChatIntegrity : null,\n    invalidateChatRamCaches: typeof invalidateChatRamCaches === 'function' ? invalidateChatRamCaches : null,\n    backupLargeChatAsync: ${backupFn},\n    guardChatSizeDrop: ${guardFn},\n    getBackupKey: typeof getBackupKey === 'function' ? getBackupKey : (x) => x,\n    generateTimestamp: typeof generateTimestamp === 'function' ? generateTimestamp : () => new Date().toISOString().replace(/[:.]/g, '-'),\n    throttleInterval: typeof throttleInterval !== 'undefined' ? throttleInterval : 60000,\n});`);
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v8_wave2_storage', 'src/endpoints/chats.js', rChatsHook, 'hook src/endpoints/chats.js (S3)', appliedParts, failedParts);

            // B. Hook src/endpoints/settings.js (S4)
            const settingsEpAbs = path.join(stPath, 'src/endpoints/settings.js');
            const rSettingsHook = await patchJsFile(backup, settingsEpAbs, (src) => {
                if (isCoreHookApplied('patch_v8_wave2_storage', 'src/endpoints/settings.js', src)) return { status: 'already_applied' };
                const impAnchor = "import fs from 'node:fs';";
                const routerAnchor = 'export const router = express.Router();';
                if (!src.includes(impAnchor) || !src.includes(routerAnchor)) return { status: 'incompatible' };
                let out = src;
                out = out.replace(impAnchor, () => `${impAnchor}\nimport { registerV8SettingsPatchRoute } from '../st-v8-settings-engine.js';`);
                const readFn = src.includes('_stReadSettingsCached') ? '_stReadSettingsCached' : '(p) => ({ mtimeMs: fs.statSync(p).mtimeMs, size: fs.statSync(p).size, raw: fs.readFileSync(p, "utf8") })';
                const writeFn = src.includes('_stWriteSettingsCoalesced') ? '_stWriteSettingsCoalesced' : 'async (p, d) => { const txt = typeof d === "string" ? d : JSON.stringify(d, null, 4); const tmp = p + ".sttmp." + process.pid + "." + Date.now(); try { await fs.promises.writeFile(tmp, txt, "utf8"); await fs.promises.rename(tmp, p); } catch (e) { try { await fs.promises.unlink(tmp); } catch {} throw e; } }';
                out = out.replace(routerAnchor, () => `${routerAnchor}\nregisterV8SettingsPatchRoute(router, {\n    SETTINGS_FILE,\n    readSettingsCached: ${readFn},\n    writeSettingsCoalesced: ${writeFn},\n    triggerAutoSave,\n});`);
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v8_wave2_storage', 'src/endpoints/settings.js', rSettingsHook, 'hook src/endpoints/settings.js (S4)', appliedParts, failedParts);

            // C. Hook public/script.js (S3 Chat Delta-Save + S4 Settings Delta-Patch + Boot Baseline Prime)
            const scriptCliAbs = path.join(stPath, 'public/script.js');
            const rScriptWave2Hook = await patchJsFile(backup, scriptCliAbs, (src) => {
                if (isCoreHookApplied('patch_v8_wave2_storage', 'public/script.js', src)) {
                    return { status: 'already_applied' };
                }
                if (src.includes('tryDeltaSaveChat(') && src.includes('saveSettingsWithDelta(')) {
                    let healed = src;
                    let didHeal = false;
                    if (healed.includes("import { saveSettingsWithDelta } from './scripts/st-v8-settings-client.js';")) {
                        healed = healed.replace(
                            "import { saveSettingsWithDelta } from './scripts/st-v8-settings-client.js';",
                            () => "import { primeSettingsBaseline, saveSettingsWithDelta } from './scripts/st-v8-settings-client.js';",
                        );
                        didHeal = true;
                    }
                    const patchedAnchor = "        settings = data.settings_obj || JSON.parse(data.settings);";
                    const vanillaAnchor = "        settings = JSON.parse(data.settings);";
                    const activeAnchor = healed.includes(patchedAnchor) ? patchedAnchor : (healed.includes(vanillaAnchor) ? vanillaAnchor : null);
                    if (activeAnchor && !healed.includes('primeSettingsBaseline(')) {
                        healed = healed.replace(
                            activeAnchor,
                            () => `${activeAnchor}\n        if (globalThis.__ST_V8_DISABLE_SETTINGS_PATCH__ !== true && settings && typeof settings === 'object') {\n            void primeSettingsBaseline(settings).catch(() => {});\n        }`,
                        );
                        didHeal = true;
                    }
                    if (healed.includes('await primeSettingsBaseline(settings).catch(() => {});')) {
                        healed = healed.replace(
                            'await primeSettingsBaseline(settings).catch(() => {});',
                            () => 'void primeSettingsBaseline(settings).catch(() => {});',
                        );
                        didHeal = true;
                    }
                    return didHeal ? { status: 'applied', content: healed } : { status: 'already_applied' };
                }
                const impAnchor = "import { renderStreamIncremental } from './scripts/st-v8-stream-renderer.js';";
                const clearAnchor = '    cancelDebouncedChatSave();\n    cancelDebouncedMetadataSave();';
                const getChatAnchor = '        await getChatResult();\n        eventSource.emit(event_types.CHAT_LOADED, { detail: { id: this_chid, character: characters[this_chid] } });';
                const settingsLoadedAnchor = src.includes("        settings = data.settings_obj || JSON.parse(data.settings);")
                    ? "        settings = data.settings_obj || JSON.parse(data.settings);"
                    : "        settings = JSON.parse(data.settings);";
                const saveChatPreAnchor = src.includes('        let _stApproxBytes = 0;')
                    ? '        let _stApproxBytes = 0;'
                    : '        let _stEstHeavy = trimmedChat.length >= 120;';
                const saveChatOkMatch = src.match(/        if \(result\.ok\) \{\r?\n            if \(typeof _stSnapChatSynced === 'function'\) setTimeout\(_stSnapChatSynced, 0\);\r?\n            (return(?: null| true)?;)\r?\n        \}/);
                const saveChatOkAnchor = saveChatOkMatch ? saveChatOkMatch[0] : null;
                const saveChatOkReturn = saveChatOkMatch ? saveChatOkMatch[1] : 'return;';
                const settingsBlockAnchor = findSaveSettingsTryBlock(src);

                if (
                    !src.includes(impAnchor) ||
                    !src.includes(clearAnchor) ||
                    !src.includes(getChatAnchor) ||
                    !src.includes(saveChatPreAnchor) ||
                    !saveChatOkAnchor ||
                    !settingsBlockAnchor
                ) {
                    return { status: 'incompatible' };
                }

                let out = src;
                out = out.replace(impAnchor, () => `${impAnchor}\nimport { tryDeltaSaveChat, recordFullChatSynced, invalidateDeltaChatState } from './scripts/st-v8-chat-io.js';\nimport { primeSettingsBaseline, saveSettingsWithDelta } from './scripts/st-v8-settings-client.js';`);
                out = out.replace(clearAnchor, () => `${clearAnchor}\n    invalidateDeltaChatState();`);
                if (out.includes(settingsLoadedAnchor) && !out.includes('primeSettingsBaseline(')) {
                    out = out.replace(settingsLoadedAnchor, () => `${settingsLoadedAnchor}\n        if (globalThis.__ST_V8_DISABLE_SETTINGS_PATCH__ !== true && settings && typeof settings === 'object') {\n            void primeSettingsBaseline(settings).catch(() => {});\n        }`);
                }
                out = out.replace(getChatAnchor, () => `${getChatAnchor}\n        if (!selected_group && Array.isArray(chat) && chat.length > 0 && characters[this_chid]?.chat) {\n            void recordFullChatSynced({\n                avatarUrl: characters[this_chid].avatar,\n                fileName: characters[this_chid].chat,\n                metadata: chat_metadata,\n                trimmedChat: chat,\n                getHeadersFn: getRequestHeaders,\n            });\n        }`);
                out = out.replace(saveChatPreAnchor, () => `        let _v8IntegrityErr = false;\n        if (!force && chatData === undefined && mesId === undefined && globalThis.__ST_V8_DISABLE_DELTA_SAVE__ !== true) {\n            const _v8Delta = await tryDeltaSaveChat({\n                avatarUrl: typeof _stSnapAvatar !== 'undefined' ? _stSnapAvatar : characters[this_chid]?.avatar,\n                fileName,\n                metadata,\n                trimmedChat,\n                force,\n                getHeadersFn: getRequestHeaders,\n            });\n            if (_v8Delta?.handled) {\n                if (typeof _stSnapChatSynced === 'function') setTimeout(_stSnapChatSynced, 0);\n                ${saveChatOkReturn}\n            }\n            if (_v8Delta?.integrityError) _v8IntegrityErr = true;\n        }\n${saveChatPreAnchor}`);
                out = out.replace(saveChatOkAnchor, () => `        if (result.ok) {\n            const _v8SaveMeta = await result.json().catch(() => null);\n            if (!chatData && mesId === undefined) {\n                void recordFullChatSynced({\n                    avatarUrl: typeof _stSnapAvatar !== 'undefined' ? _stSnapAvatar : characters[this_chid]?.avatar,\n                    fileName,\n                    metadata,\n                    trimmedChat,\n                    diskSize: Number(_v8SaveMeta?.bytes),\n                    totalLines: Number(_v8SaveMeta?.lines),\n                    getHeadersFn: getRequestHeaders,\n                });\n            }\n            if (typeof _stSnapChatSynced === 'function') setTimeout(_stSnapChatSynced, 0);\n            ${saveChatOkReturn}\n        }`);
                out = out.replace(settingsBlockAnchor, () => `    try {
        // [ST-LagFix v8.0.0] _stSettingsNoopGuardV53 + S4 sliced settings delta-patch
        const _v8FullSettingsSave = async () => {
            const _stSettingsBody = typeof _stStringifyObjSliced === 'function'
                ? await _stStringifyObjSliced(payload, 'extension_settings', 6)
                : JSON.stringify(payload);
            if (typeof _stLastSavedSettingsBody !== 'undefined' && _stLastSavedSettingsBody !== null && _stSettingsBody === _stLastSavedSettingsBody) {
                return true;
            }
            const saveSettingsRequest = await compressRequest({
                method: 'POST',
                headers: getRequestHeaders(),
                body: _stSettingsBody,
                cache: 'no-cache',
            });
            const result = await fetch('/api/settings/save', saveSettingsRequest);
            if (!result.ok) {
                throw new Error(\`Failed to save settings: \${result.statusText}\`);
            }
            if (typeof _stLastSavedSettingsBody !== 'undefined') _stLastSavedSettingsBody = _stSettingsBody;
            return true;
        };
        if (globalThis.__ST_V8_DISABLE_SETTINGS_PATCH__ === true) {
            await _v8FullSettingsSave();
        } else {
            const _v8SetRes = await saveSettingsWithDelta({
                payload,
                getHeadersFn: getRequestHeaders,
                fallbackFullSaveFn: _v8FullSettingsSave,
                isScrollingFn: () => Boolean(window.__ST_IS_SCROLLING__),
                waitScrollIdleFn: window.__ST_WAIT_SCROLL_IDLE__,
            });
            if (_v8SetRes?.op === 'patch' && typeof _stLastSavedSettingsBody !== 'undefined') {
                _stLastSavedSettingsBody = null;
            }
        }
        settings = payload;
        await eventSource.emit(event_types.SETTINGS_UPDATED);`);
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v8_wave2_storage', 'public/script.js', rScriptWave2Hook, 'hook public/script.js (S3+S4)', appliedParts, failedParts);
        }

        if (failedParts.length > 0) {
            results.push({ id: 'patch_v8_wave2_storage', status: 'failed', message: failedParts.join('; ') });
        } else if (appliedParts.length > 0) {
            results.push({ id: 'patch_v8_wave2_storage', status: 'applied', message: `Đã bật v8.0.0 Đợt 2 (${appliedParts.join(', ')}).` });
        } else {
            results.push({ id: 'patch_v8_wave2_storage', status: 'skipped', message: 'Các Sidecar v8.0.0 Đợt 2 đã được bật sẵn.' });
        }
    }

    // =========================================================================
    // 15e. Core Patch v8.0.0 Wave 3 (Sidecar Modules: S5 + A4 + A6 + B6)
    // =========================================================================
    if (selected.has('patch_v8_wave3_boot_ui')) {
        const appliedParts = [];
        const failedParts = [];

        const sidecarRes = await deployTemplateSidecars(stPath, backup, getRuntimeSidecarSpecs('patch_v8_wave3_boot_ui'), { forceOverwrite });
        const sidecarsOk = sidecarRes.ok;
        if (sidecarRes.appliedLabels.length > 0) appliedParts.push(...sidecarRes.appliedLabels);
        if (sidecarRes.failedReasons.length > 0) failedParts.push(...sidecarRes.failedReasons);

        if (sidecarsOk) {
            // A. Hook src/endpoints/extensions.js (S5 Backend)
            const extEpAbs = path.join(stPath, 'src/endpoints/extensions.js');
            const rExtEpHook = await patchJsFile(backup, extEpAbs, (src) => {
                if (isCoreHookApplied('patch_v8_wave3_boot_ui', 'src/endpoints/extensions.js', src)) return { status: 'already_applied' };
                const impAnchor = "import express from 'express';";
                const guardAnchor = 'router.use(extensionsEnabledFeatureGuard);';
                if (!src.includes(impAnchor) || !src.includes(guardAnchor)) return { status: 'incompatible' };
                let out = src;
                out = out.replace(impAnchor, () => `${impAnchor}\nimport { registerV8BootRoutes } from '../st-v8-boot-engine.js';`);
                out = out.replace(guardAnchor, () => `${guardAnchor}\nregisterV8BootRoutes(router, { PUBLIC_DIRECTORIES });`);
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v8_wave3_boot_ui', 'src/endpoints/extensions.js', rExtEpHook, 'hook src/endpoints/extensions.js (S5)', appliedParts, failedParts);

            // B. Hook src/server-main.js (B6 Backend + v13 Keep-Alive Agent)
            const srvMainAbs = path.join(stPath, 'src/server-main.js');
            const rSrvMainHook = await patchJsFile(backup, srvMainAbs, (src) => {
                if (isCoreHookApplied('patch_v8_wave3_boot_ui', 'src/server-main.js', src)) return { status: 'already_applied' };
                let out = src;
                let changed = false;
                if (!out.includes('registerV8HttpOptimizer(')) {
                    const impAnchor = "import { serverDirectory } from './server-directory.js';";
                    const staticAnchor = "app.use(express.static(path.join(serverDirectory, 'public'), {";
                    if (!out.includes(impAnchor) || !out.includes(staticAnchor)) return { status: 'incompatible' };
                    out = out.replace(impAnchor, () => `${impAnchor}\nimport { registerV8HttpOptimizer } from './st-v8-http-engine.js';`);
                    out = out.replace(staticAnchor, () => `registerV8HttpOptimizer(app, { serverDirectory });\n${staticAnchor}`);
                    changed = true;
                }
                const kaRes = applyKeepAliveAgentPatch(out);
                if (kaRes.status === 'applied') {
                    out = kaRes.content;
                    changed = true;
                }
                return changed ? { status: 'applied', content: out } : { status: 'already_applied' };
            });
            recordHookOutcome('patch_v8_wave3_boot_ui', 'src/server-main.js', rSrvMainHook, 'hook src/server-main.js (B6+KeepAlive)', appliedParts, failedParts);

            // C. Hook public/scripts/extensions.js (S5 Frontend single manifest bundle)
            const extCliAbs = path.join(stPath, 'public/scripts/extensions.js');
            const rExtCliHook = await patchJsFile(backup, extCliAbs, (src) => {
                const legacyFetchBlock = `    if (!globalThis.__ST_V8_DISABLE_BOOT_OPT__) {\n        try {\n            const _v8Res = await fetch('/api/extensions/st-v8-manifests');\n            if (_v8Res.ok) {\n                const _v8Json = await _v8Res.json();\n                if (_v8Json?.ok && Array.isArray(_v8Json.extensions) && _v8Json.manifests) {\n                    extensions = _v8Json.extensions;\n                    _v8Manifests = _v8Json.manifests;\n                }\n            }\n        } catch {}\n    }`;
                const pluginFirstBlock = `    if (!globalThis.__ST_V8_DISABLE_BOOT_OPT__) {\n        try {\n            const _v8Res = await fetchPluginFirst(\n                '/api/plugins/st-lagfix-server/extensions-bundle',\n                '/api/extensions/st-v8-manifests',\n                { method: 'GET', cache: 'no-cache' },\n                { checkOk: (r) => Boolean(r && r.ok) },\n            );\n            if (_v8Res?.ok) {\n                const _v8Json = await _v8Res.json();\n                if (_v8Json?.ok && Array.isArray(_v8Json.extensions) && _v8Json.manifests) {\n                    extensions = _v8Json.extensions;\n                    _v8Manifests = _v8Json.manifests;\n                }\n            }\n        } catch {}\n    }`;
                const popperImp = "import { Popper } from '../lib.js';";
                const pluginImp = "import { fetchPluginFirst } from './st-v10-plugin-client.js';";
                const hasBundleLoader = src.includes('fetchExtensionsBundleWithFallback(');
                const hasPluginFirst = src.includes('fetchPluginFirst(');
                if (isCoreHookApplied('patch_v8_wave3_boot_ui', 'public/scripts/extensions.js', src)) {
                    if (hasBundleLoader || hasPluginFirst) return { status: 'already_applied' };
                    if (!src.includes(legacyFetchBlock)) return { status: 'already_applied' };
                    let out = src.replace(legacyFetchBlock, () => pluginFirstBlock);
                    if (out.includes(popperImp) && !out.includes(pluginImp)) {
                        out = out.replace(popperImp, () => `${popperImp}\n${pluginImp}`);
                    }
                    return { status: 'applied', content: out };
                }
                const discAnchor = `    const extensions = await discoverExtensions();\n    extensionNames = extensions.map(x => x.name);\n    extensionTypes = Object.fromEntries(extensions.map(x => [x.name, x.type]));\n    manifests = await getManifests(extensionNames);`;
                if (!src.includes(discAnchor)) return { status: 'incompatible' };
                let out = src.replace(discAnchor, () => `    let extensions = null;\n    let _v8Manifests = null;\n${pluginFirstBlock}\n    if (!extensions) {\n        extensions = await discoverExtensions();\n    }\n    extensionNames = extensions.map(x => x.name);\n    extensionTypes = Object.fromEntries(extensions.map(x => [x.name, x.type]));\n    manifests = _v8Manifests || await getManifests(extensionNames);`);
                if (out.includes(popperImp) && !hasBundleLoader && !hasPluginFirst) {
                    out = out.replace(popperImp, () => `${popperImp}\n${pluginImp}`);
                }
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v8_wave3_boot_ui', 'public/scripts/extensions.js', rExtCliHook, 'hook public/scripts/extensions.js (S5)', appliedParts, failedParts);

            // D. Hook public/scripts/filters.js (A4 Fast WI UI Search + v11.4.9 Fast Char/Group/Tag Search)
            const filtersCliAbs = path.join(stPath, 'public/scripts/filters.js');
            const rFiltersHook = await patchJsFile(backup, filtersCliAbs, (src) => {
                if (isCoreHookApplied('patch_v8_wave3_boot_ui', 'public/scripts/filters.js', src)) return { status: 'already_applied' };
                let out = src;
                let changed = false;

                if (out.includes('fastSearchWorldInfoUI(') && out.includes('./st-v8-wi-ui-engine.js')) {
                    out = out.replaceAll('./st-v8-wi-ui-engine.js', './st-v9-wi-client.js');
                    changed = true;
                } else if (!out.includes('fastSearchWorldInfoUI(')) {
                    const impAnchor = "import { includesIgnoreCaseAndAccents } from './utils.js';";
                    const searchAnchorRe = /        const fuzzySearchResults = fuzzySearchWorldInfo\(data, term, this\.fuzzySearchCaches\);\r?\n        this\.cacheScores\(FILTER_TYPES\.WORLD_INFO_SEARCH, new Map\(fuzzySearchResults\.map\(i => \[i\.item\?\.uid, i\.score\]\)\)\);\r?\n\r?\n        const filteredData = data\.filter\(entity => fuzzySearchResults\.find\(x => x\.item === entity\)\);\r?\n        return filteredData;/;
                    if (!out.includes(impAnchor) || !searchAnchorRe.test(out)) return { status: 'incompatible' };
                    out = out.replace(impAnchor, () => `${impAnchor}\nimport { fastSearchWorldInfoUI } from './st-v9-wi-client.js';`);
                    out = out.replace(searchAnchorRe, () => `        const { filteredData, scoreMap } = fastSearchWorldInfoUI(data, term, (d, t) => fuzzySearchWorldInfo(d, t, this.fuzzySearchCaches));\n        this.cacheScores(FILTER_TYPES.WORLD_INFO_SEARCH, scoreMap);\n        return filteredData;`);
                    changed = true;
                }

                if (out.includes('searchFilter(data)') && !out.includes('fastSearchEntitiesUI(')) {
                    const wiImpRe = /import \{ fastSearchWorldInfoUI \} from '\.\/st-v9-wi-client\.js';/;
                    if (wiImpRe.test(out)) {
                        out = out.replace(wiImpRe, () => "import { fastSearchWorldInfoUI, fastSearchEntitiesUI } from './st-v9-wi-client.js';");
                        changed = true;
                    }
                    const tagsImpRe = /import \{ tag_map \} from '\.\/tags\.js';/;
                    if (tagsImpRe.test(out)) {
                        out = out.replace(tagsImpRe, () => "import { tag_map, getTagsList } from './tags.js';");
                        changed = true;
                    }
                    const charSearchBlockRe = /        \/\/ Save fuzzy search results and scores if enabled\r?\n        if \(power_user\.fuzzy_search\) \{\r?\n            const fuzzySearchCharactersResults = fuzzySearchCharacters\(searchValue, this\.fuzzySearchCaches\);\r?\n            const fuzzySearchGroupsResults = fuzzySearchGroups\(searchValue, this\.fuzzySearchCaches\);\r?\n            const fuzzySearchTagsResult = fuzzySearchTags\(searchValue, this\.fuzzySearchCaches\);\r?\n            this\.cacheScores\(FILTER_TYPES\.SEARCH, new Map\(fuzzySearchCharactersResults\.map\(i => \[`character\.\$\{i\.refIndex\}`, i\.score\]\)\)\);\r?\n            this\.cacheScores\(FILTER_TYPES\.SEARCH, new Map\(fuzzySearchGroupsResults\.map\(i => \[`group\.\$\{i\.item\.id\}`, i\.score\]\)\)\);\r?\n            this\.cacheScores\(FILTER_TYPES\.SEARCH, new Map\(fuzzySearchTagsResult\.map\(i => \[`tag\.\$\{i\.item\.id\}`, i\.score\]\)\)\);\r?\n        \}\r?\n\r?\n        const _this = this;\r?\n        function getIsValidSearch\(entity\) \{\r?\n            if \(power_user\.fuzzy_search\) \{\r?\n                \/\/ We can filter easily by checking if we have saved a score\r?\n                const score = _this\.getScore\(FILTER_TYPES\.SEARCH, `\$\{entity\.type\}\.\$\{entity\.id\}`\);\r?\n                return score !== undefined;\r?\n            \} else \{\r?\n                \/\/ Compare insensitive and without accents\r?\n                return includesIgnoreCaseAndAccents\(entity\.item\?\.name, searchValue\);\r?\n            \}\r?\n        \}\r?\n\r?\n        return data\.filter\(entity => getIsValidSearch\(entity\)\);/;
                    if (!charSearchBlockRe.test(out)) return { status: 'incompatible' };
                    out = out.replace(charSearchBlockRe, () => `        if (power_user.fuzzy_search) {
            /* _stFastCharSearchV1149 */
            const { filteredData, scoreMap } = fastSearchEntitiesUI(data, searchValue, {
                getTagNamesFn: (entity) => {
                    if (entity.type === 'character') return getTagsList(entity.item?.avatar).map(x => x.name);
                    if (entity.type === 'group') return getTagsList(entity.item?.id).map(x => x.name);
                    return [];
                },
                fallbackFuzzyFn: () => {
                    const map = new Map();
                    const fzC = fuzzySearchCharacters(searchValue, this.fuzzySearchCaches);
                    const fzG = fuzzySearchGroups(searchValue, this.fuzzySearchCaches);
                    const fzT = fuzzySearchTags(searchValue, this.fuzzySearchCaches);
                    for (let i = 0; i < fzC.length; i++) map.set(\`character.\${fzC[i].refIndex}\`, fzC[i].score);
                    for (let i = 0; i < fzG.length; i++) map.set(\`group.\${fzG[i].item.id}\`, fzG[i].score);
                    for (let i = 0; i < fzT.length; i++) map.set(\`tag.\${fzT[i].item.id}\`, fzT[i].score);
                    return {
                        filteredData: data.filter(entity => map.has(\`\${entity.type}.\${entity.id}\`)),
                        scoreMap: map,
                    };
                },
            });
            this.cacheScores(FILTER_TYPES.SEARCH, scoreMap);
            return filteredData;
        }

        return data.filter(entity => includesIgnoreCaseAndAccents(entity.item?.name, searchValue));`);
                    changed = true;
                }

                return changed ? { status: 'applied', content: out } : { status: 'already_applied' };
            });
            recordHookOutcome('patch_v8_wave3_boot_ui', 'public/scripts/filters.js', rFiltersHook, 'hook public/scripts/filters.js (A4+CharSearch)', appliedParts, failedParts);

            // E. Hook public/scripts/world-info.js (A4 Select Batching + Backfill Cache)
            const wiCliAbs = path.join(stPath, 'public/scripts/world-info.js');
            const rWiUiHook = await patchJsFile(backup, wiCliAbs, (src) => {
                if (isCoreHookApplied('patch_v8_wave3_boot_ui', 'public/scripts/world-info.js', src)) {
                    return { status: 'already_applied' };
                }
                if (src.includes('batchPopulateWorldInfoSelects(') && src.includes('fastBackfillWorldInfoFields(') && src.includes('./st-v8-wi-ui-engine.js')) {
                    return { status: 'applied', content: src.replaceAll('./st-v8-wi-ui-engine.js', './st-v9-wi-client.js') };
                }
                const impAnchor = "import { getOrBuildWiIndex, computeEntryScoreFast } from './st-v8-wi-engine.js';";
                const listAnchor = `        $('#world_info').find('option[value!=""]').remove();\n        $('#world_editor_select').find('option[value!=""]').remove();\n\n        world_names.forEach((item, i) => {\n            const globalListOption = new Option(item, i.toString());\n            globalListOption.selected = selected_world_info.includes(item);\n            const editorListOption = new Option(item, i.toString());\n            editorListOption.selected = editorSelected === item;\n            $('#world_info').append(globalListOption);\n            $('#world_editor_select').append(editorListOption);\n        });`;
                const backfillAnchor = `function addMissingWorldInfoFields(data) {\n    data.forEach((entry) => {\n        // Add missing fields from the template\n        Object.entries(newWorldInfoEntryTemplate).forEach(([key, value]) => {\n            if (!Object.hasOwn(entry, key)) {\n                entry[key] = structuredClone(value);\n            }\n        });\n\n        // Ensure that the key is always an array\n        if (!Array.isArray(entry.key)) {\n            console.debug('[WI] Fixing invalid "key" field for entry', entry);\n            entry.key = [];\n        }\n\n        // Ensure that the keysecondary is always an array\n        if (!Array.isArray(entry.keysecondary)) {\n            console.debug('[WI] Fixing invalid "keysecondary" field for entry', entry);\n            entry.keysecondary = [];\n        }\n\n        // Ensure that the characterFilter is an object with the expected structure\n        if (!entry.characterFilter || typeof entry.characterFilter !== 'object' || Array.isArray(entry.characterFilter)) {\n            entry.characterFilter = {\n                isExclude: false,\n                names: [],\n                tags: [],\n            };\n        }\n    });\n\n    return data;\n}`;
                const backfillAnchorV120 = `function addMissingWorldInfoFields(data) {\n    data.forEach((entry) => {\n        // Add missing fields from the template\n        Object.entries(newWorldInfoEntryTemplate).forEach(([key, value]) => {\n            if (!Object.hasOwn(entry, key)) {\n                entry[key] = structuredClone(value);\n            }\n        });\n\n        // Ensure that the key is always an array\n        if (!Array.isArray(entry.key)) {\n            console.debug('[WI] Fixing invalid "key" field for entry', entry);\n            entry.key = [];\n        }\n\n        // Ensure that the keysecondary is always an array\n        if (!Array.isArray(entry.keysecondary)) {\n            console.debug('[WI] Fixing invalid "keysecondary" field for entry', entry);\n            entry.keysecondary = [];\n        }\n\n        // Ensure that the characterFilter is a valid array (migrate old format if needed)\n        migrateCharacterFilter(entry);\n    });\n\n    return data;\n}`;
                const useBackfillV120 = src.includes(backfillAnchorV120);
                if (!src.includes(impAnchor) || !src.includes(listAnchor) || (!useBackfillV120 && !src.includes(backfillAnchor))) {
                    return { status: 'incompatible' };
                }
                let out = src;
                out = out.replace(impAnchor, () => `${impAnchor}\nimport { batchPopulateWorldInfoSelects, fastBackfillWorldInfoFields } from './st-v9-wi-client.js';`);
                out = out.replace(listAnchor, () => `        batchPopulateWorldInfoSelects({\n            worldNames: world_names,\n            selectedWorldInfo: selected_world_info,\n            editorSelected,\n            worldInfoEl: document.getElementById('world_info'),\n            worldEditorEl: document.getElementById('world_editor_select'),\n        });`);
                const backfillCall = useBackfillV120
                    ? 'fastBackfillWorldInfoFields(data, newWorldInfoEntryTemplate, migrateCharacterFilter)'
                    : 'fastBackfillWorldInfoFields(data, newWorldInfoEntryTemplate)';
                out = out.replace(useBackfillV120 ? backfillAnchorV120 : backfillAnchor, () => `function addMissingWorldInfoFields(data) {\n    return ${backfillCall};\n}`);
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v8_wave3_boot_ui', 'public/scripts/world-info.js', rWiUiHook, 'hook public/scripts/world-info.js (A4)', appliedParts, failedParts);

            // F. Hook public/script.js (S5 Parallel Boot + DOMPurify Fast Path + A6 Media Blob LRU)
            const scriptCliAbs = path.join(stPath, 'public/script.js');
            const rScriptWave3Hook = await patchJsFile(backup, scriptCliAbs, (src) => {
                if (isCoreHookApplied('patch_v8_wave3_boot_ui', 'public/script.js', src)) return { status: 'already_applied' };
                const impAnchor = src.includes("import { primeSettingsBaseline, saveSettingsWithDelta } from './scripts/st-v8-settings-client.js';")
                    ? "import { primeSettingsBaseline, saveSettingsWithDelta } from './scripts/st-v8-settings-client.js';"
                    : "import { saveSettingsWithDelta } from './scripts/st-v8-settings-client.js';";
                const bootPhase1Anchor = `    await getClientVersion();\n    await initSecrets();\n    await readSecretState();\n    await initLocales();`;
                const bootPhase2Anchor = `    await getUserAvatars(true, user_avatar);\n    await getCharacters();\n    await getBackgrounds();\n    await initTokenizers();`;
                const readyAnchor = '    await eventSource.emit(event_types.APP_READY);';
                const purifyAnchor = '            characters[i].name = DOMPurify.sanitize(characters[i].name);';
                if (
                    !src.includes(impAnchor) ||
                    !src.includes(bootPhase1Anchor) ||
                    !src.includes(bootPhase2Anchor) ||
                    !src.includes(readyAnchor) ||
                    !src.includes(purifyAnchor)
                ) {
                    return { status: 'incompatible' };
                }
                let out = src;
                out = out.replace(impAnchor, () => `${impAnchor}\nimport { installChatMediaBlobLru } from './scripts/st-v8-media-lru.js';`);
                out = out.replace(bootPhase1Anchor, () => `    if (globalThis.__ST_V8_DISABLE_BOOT_OPT__) {\n${bootPhase1Anchor}\n    } else {\n        await Promise.all([getClientVersion(), initSecrets().then(() => readSecretState()), initLocales()]);\n    }`);
                out = out.replace(bootPhase2Anchor, () => `    if (globalThis.__ST_V8_DISABLE_BOOT_OPT__) {\n${bootPhase2Anchor}\n    } else {\n        await Promise.all([getUserAvatars(true, user_avatar), getCharacters(), getBackgrounds(), initTokenizers()]);\n    }`);
                out = out.replace(purifyAnchor, () => `            const _rawCharName = String(characters[i].name ?? '');\n            characters[i].name = /[<>&]/.test(_rawCharName) ? DOMPurify.sanitize(_rawCharName) : _rawCharName;`);
                out = out.replace(readyAnchor, () => `    installChatMediaBlobLru({ eventSource, event_types });\n${readyAnchor}`);
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v8_wave3_boot_ui', 'public/script.js', rScriptWave3Hook, 'hook public/script.js (S5+A6)', appliedParts, failedParts);

            // G. Hook public/index.html (<link rel="modulepreload"> critical ESM graph)
            const indexHtmlAbs = path.join(stPath, 'public/index.html');
            if (fs.existsSync(indexHtmlAbs)) {
                const rawHtml = fs.readFileSync(indexHtmlAbs, 'utf8');
                if (rawHtml.includes('</head>') || /<head\b/i.test(rawHtml)) {
                    const rHtml = applyIndexHtmlModulePreloadPatch(rawHtml, { publicRoot: path.join(stPath, 'public') });
                    if (rHtml.status === 'applied') {
                        backup.backupFile(indexHtmlAbs);
                        writeFileAtomic(indexHtmlAbs, rHtml.content);
                        recordHookOutcome('patch_v8_wave3_boot_ui', 'public/index.html', { changed: true, status: 'applied' }, 'hook public/index.html (V13 modulepreload + V14 font-preload)', appliedParts, failedParts);
                    } else if (rHtml.status === 'incompatible') {
                        recordHookOutcome('patch_v8_wave3_boot_ui', 'public/index.html', { changed: false, status: 'incompatible', reason: 'Thiếu thẻ </head>' }, 'hook public/index.html (V13 modulepreload + V14 font-preload)', appliedParts, failedParts);
                    }
                }
            }
        }

        if (failedParts.length > 0) {
            results.push({ id: 'patch_v8_wave3_boot_ui', status: 'failed', message: failedParts.join('; ') });
        } else if (appliedParts.length > 0) {
            results.push({ id: 'patch_v8_wave3_boot_ui', status: 'applied', message: `Đã bật v8.0.0 Đợt 3 (${appliedParts.join(', ')}).` });
        } else {
            results.push({ id: 'patch_v8_wave3_boot_ui', status: 'skipped', message: 'Các Sidecar v8.0.0 Đợt 3 đã được bật sẵn.' });
        }
    }

    // =========================================================================
    // 15f. Core Patch v8.0.0 Wave 4 Final (A1 + A3 + A4 + A5 + A6 + B3 + S5)
    // =========================================================================
    if (selected.has('patch_v8_wave4_final')) {
        const appliedParts = [];
        const failedParts = [];

        const sidecarRes = await deployTemplateSidecars(stPath, backup, CORE_PATCH_SIDECARS.patch_v8_wave4_final, { forceOverwrite });
        const sidecarsOk = sidecarRes.ok;
        if (sidecarRes.appliedLabels.length > 0) appliedParts.push(...sidecarRes.appliedLabels);
        if (sidecarRes.failedReasons.length > 0) failedParts.push(...sidecarRes.failedReasons);

        if (sidecarsOk) {
            // A. Hook src/endpoints/chats.js (B3 Prewarm dep)
            const chatsEpAbs = path.join(stPath, 'src/endpoints/chats.js');
            const rChatsW4 = await patchJsFile(backup, chatsEpAbs, (src) => {
                if (isCoreHookApplied('patch_v8_wave4_final', 'src/endpoints/chats.js', src)) return { status: 'already_applied' };
                const anchorGuarded = "    throttleInterval: typeof throttleInterval !== 'undefined' ? throttleInterval : 60000,\n});";
                if (!src.includes(anchorGuarded)) return { status: 'incompatible' };
                const out = src.replace(anchorGuarded, () => `${anchorGuarded.slice(0, -3)}    getChatJsonBufCached: typeof getChatJsonBufCached === 'function' ? getChatJsonBufCached : null,\n});`);
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v8_wave4_final', 'src/endpoints/chats.js', rChatsW4, 'hook src/endpoints/chats.js (B3)', appliedParts, failedParts);

            // B. Hook public/scripts/extensions.js (A1 Parallel Extension Activation)
            const extCliAbs = path.join(stPath, 'public/scripts/extensions.js');
            const rExtA1Hook = await patchJsFile(backup, extCliAbs, (src) => {
                const impAnchor = "import { Popper } from '../lib.js';";
                const oldExtLoaderImp = "import { activateExtensionsParallel } from './st-v8-ext-loader.js';";
                const newExtLoaderImp = "import { activateExtensionsParallel, fetchExtensionsBundleWithFallback } from './st-v8-ext-loader.js';";
                const pluginImpLine = "import { fetchPluginFirst } from './st-v10-plugin-client.js';\n";
                const legacyFetchBlock = `    if (!globalThis.__ST_V8_DISABLE_BOOT_OPT__) {\n        try {\n            const _v8Res = await fetch('/api/extensions/st-v8-manifests');\n            if (_v8Res.ok) {\n                const _v8Json = await _v8Res.json();\n                if (_v8Json?.ok && Array.isArray(_v8Json.extensions) && _v8Json.manifests) {\n                    extensions = _v8Json.extensions;\n                    _v8Manifests = _v8Json.manifests;\n                }\n            }\n        } catch {}\n    }`;
                const pluginFirstBlock = `    if (!globalThis.__ST_V8_DISABLE_BOOT_OPT__) {\n        try {\n            const _v8Res = await fetchPluginFirst(\n                '/api/plugins/st-lagfix-server/extensions-bundle',\n                '/api/extensions/st-v8-manifests',\n                { method: 'GET', cache: 'no-cache' },\n                { checkOk: (r) => Boolean(r && r.ok) },\n            );\n            if (_v8Res?.ok) {\n                const _v8Json = await _v8Res.json();\n                if (_v8Json?.ok && Array.isArray(_v8Json.extensions) && _v8Json.manifests) {\n                    extensions = _v8Json.extensions;\n                    _v8Manifests = _v8Json.manifests;\n                }\n            }\n        } catch {}\n    }`;
                const bundleLoaderBlock = `    if (!globalThis.__ST_V8_DISABLE_BOOT_OPT__) {\n        const _v8Json = await fetchExtensionsBundleWithFallback(globalThis.fetch, {}, '/api/extensions/st-v8-manifests');\n        if (_v8Json?.ok && Array.isArray(_v8Json.extensions) && _v8Json.manifests) {\n            extensions = _v8Json.extensions;\n            _v8Manifests = _v8Json.manifests;\n        }\n    }`;
                const upgradeManifestFetch = (/** @type {string} */ text) => {
                    let next = text;
                    let didUpgrade = false;
                    if (next.includes(pluginFirstBlock)) {
                        next = next.replace(pluginFirstBlock, () => bundleLoaderBlock);
                        didUpgrade = true;
                    } else if (next.includes(legacyFetchBlock)) {
                        next = next.replace(legacyFetchBlock, () => bundleLoaderBlock);
                        didUpgrade = true;
                    }
                    if (didUpgrade) {
                        if (next.includes(oldExtLoaderImp)) {
                            next = next.replace(oldExtLoaderImp, () => newExtLoaderImp);
                        }
                        if (next.includes(pluginImpLine)) {
                            next = next.replace(pluginImpLine, () => '');
                        }
                    }
                    return { next, didUpgrade };
                };
                if (isCoreHookApplied('patch_v8_wave4_final', 'public/scripts/extensions.js', src)) {
                    if (src.includes('fetchExtensionsBundleWithFallback(')) return { status: 'already_applied' };
                    const { next, didUpgrade } = upgradeManifestFetch(src);
                    return didUpgrade ? { status: 'applied', content: next } : { status: 'already_applied' };
                }
                const promisesDecl = '    const extensionNames = extensions.map(x => x[0]);\n    const promises = [];';
                const actBlock = `        if (meetsModuleRequirements && meetsExtensionDeps && meetsClientMinimumVersion && !isDisabled) {
            try {
                console.debug('Activating extension', name);
                const promise = addExtensionLocale(name, manifest).finally(() =>
                    Promise.all([addExtensionScript(name, manifest), addExtensionStyle(name, manifest)]),
                );
                await promise
                    .then(() => {
                        activeExtensions.add(name);
                        return callExtensionHook(name, 'activate');
                    })
                    .catch(err => {
                        console.log('Could not activate extension', name, err);
                        extensionLoadErrors.add(t\`Extension "\${displayName}" failed to load: \${err}\`);
                    });
                promises.push(promise);
            } catch (error) {
                console.error('Could not activate extension', name, error);
            }`;
                const endAnchor = "    await Promise.allSettled(promises);\n    $('#extensions_details').toggleClass('warning', extensionLoadErrors.size > 0);";
                if (!src.includes(impAnchor) || !src.includes(promisesDecl) || !src.includes(actBlock) || !src.includes(endAnchor)) {
                    return { status: 'incompatible' };
                }
                let out = src;
                const { next, didUpgrade } = upgradeManifestFetch(out);
                out = next;
                const extImp = didUpgrade ? newExtLoaderImp : oldExtLoaderImp;
                out = out.replace(impAnchor, () => `${impAnchor}\n${extImp}`);
                out = out.replace(promisesDecl, () => '    const extensionNames = extensions.map(x => x[0]);\n    const _v8EligibleExtensions = [];');
                out = out.replace(actBlock, () => '        if (meetsModuleRequirements && meetsExtensionDeps && meetsClientMinimumVersion && !isDisabled) {\n            _v8EligibleExtensions.push({ name, manifest, displayName });');
                out = out.replace(endAnchor, () => `    await activateExtensionsParallel(_v8EligibleExtensions, async ({ name, manifest, displayName }) => {\n        try {\n            console.debug('Activating extension', name);\n            await addExtensionLocale(name, manifest).finally(() =>\n                Promise.all([addExtensionScript(name, manifest), addExtensionStyle(name, manifest)]),\n            );\n            activeExtensions.add(name);\n            await callExtensionHook(name, 'activate');\n        } catch (error) {\n            console.error('Could not activate extension', name, error);\n            extensionLoadErrors.add(t\`Extension "\${displayName}" failed to load: \${error}\`);\n        }\n    }, { concurrency: 6 });\n    $('#extensions_details').toggleClass('warning', extensionLoadErrors.size > 0);`);
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v8_wave4_final', 'public/scripts/extensions.js', rExtA1Hook, 'hook public/scripts/extensions.js (A1)', appliedParts, failedParts);

            // C. Hook public/scripts/events.js (A5 Event Lanes)
            const eventsCliAbs = path.join(stPath, 'public/scripts/events.js');
            const rEventsHook = await patchJsFile(backup, eventsCliAbs, (src) => {
                if (isCoreHookApplied('patch_v8_wave4_final', 'public/scripts/events.js', src)) return { status: 'already_applied' };
                const impAnchor = "import { EventEmitter } from '../lib/eventemitter.js';";
                const emitDecl = 'export const eventSource = new EventEmitter([event_types.APP_READY, event_types.APP_INITIALIZED]);';
                if (!src.includes(impAnchor) || !src.includes(emitDecl)) return { status: 'incompatible' };
                let out = src;
                out = out.replace(impAnchor, () => `${impAnchor}\nimport { installEventLaneScheduler } from './st-v8-event-lanes.js';`);
                out = out.replace(emitDecl, () => `${emitDecl}\ninstallEventLaneScheduler(eventSource, event_types);`);
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v8_wave4_final', 'public/scripts/events.js', rEventsHook, 'hook public/scripts/events.js (A5)', appliedParts, failedParts);

            // D. Hook public/scripts/world-info.js (S5 25/page Virtualization)
            const wiCliAbs = path.join(stPath, 'public/scripts/world-info.js');
            const rWiW4 = await patchJsFile(backup, wiCliAbs, (src) => {
                if (isCoreHookApplied('patch_v8_wave4_final', 'public/scripts/world-info.js', src)) return { status: 'already_applied' };
                const anchor = '                if (page.length <= 35) {';
                if (!src.includes(anchor)) return { status: 'incompatible' };
                const out = src.replace(anchor, () => '                if (page.length <= 8) {');
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v8_wave4_final', 'public/scripts/world-info.js', rWiW4, 'hook public/scripts/world-info.js (S5)', appliedParts, failedParts);

            // E. Hook public/script.js (A4 DOM Quarantine + A6 Vars Intern + A3 SW + B3 Hover Prewarm)
            const scriptCliAbs = path.join(stPath, 'public/script.js');
            const rScriptW4 = await patchJsFile(backup, scriptCliAbs, (src) => {
                if (isCoreHookApplied('patch_v8_wave4_final', 'public/script.js', src)) {
                    return { status: 'already_applied' };
                }
                if (src.includes('installDomQuarantine(') && src.includes('internChatVariables(') && src.includes('/st-v8-sw.js') && src.includes('./scripts/st-v8-dom-quarantine.js')) {
                    return { status: 'applied', content: src.replaceAll('./scripts/st-v8-dom-quarantine.js', './scripts/st-v9-closed-dom.js') };
                }
                const impAnchor = "import { installChatMediaBlobLru } from './scripts/st-v8-media-lru.js';";
                const getChatDataAnchor = '            const chatHeader = data.shift();\n            chat_metadata = chatHeader?.chat_metadata ?? {};\n            chat.length = 0;';
                const getChatDataAnchorV120 = '            const chatHeader = data.shift();\n            chat_metadata = chatHeader?.chat_metadata ?? {};\n            chat.splice(0, chat.length, ...data);';
                const getChatDataAnchorV1151Long = '            const chatHeader = data.shift();\n            chat_metadata = chatHeader?.chat_metadata ?? {};\n            // [ST-LagFix v11.5.1] _stSafeGetChatGuard: loop push avoids call-stack overflow while preserving ST 1.20.0 reloadAfterChatLoadError\n            chat.length = 0;';
                const getChatDataAnchorV1151Short = '            const chatHeader = data.shift();\n            chat_metadata = chatHeader?.chat_metadata ?? {};\n            // [ST-LagFix v11.5.1] _stSafeGetChatGuard\n            chat.length = 0;';
                const readyHookAnchor = '    installChatMediaBlobLru({ eventSource, event_types });\n    await eventSource.emit(event_types.APP_READY);';
                const matchedChatDataAnchor = [getChatDataAnchorV1151Long, getChatDataAnchorV1151Short, getChatDataAnchorV120, getChatDataAnchor].find((a) => src.includes(a));
                if (!src.includes(impAnchor) || !matchedChatDataAnchor || !src.includes(readyHookAnchor)) {
                    return { status: 'incompatible' };
                }
                let out = src;
                out = out.replace(impAnchor, () => `${impAnchor}\nimport { installDomQuarantine } from './scripts/st-v9-closed-dom.js';\nimport { internChatVariables } from './scripts/st-v8-vars-intern.js';\nimport { installHoverPrewarmer } from './scripts/st-v8-hover-prewarm.js';`);
                out = out.replace(
                    matchedChatDataAnchor,
                    () => matchedChatDataAnchor.replace(
                        '            chat_metadata = chatHeader?.chat_metadata ?? {};\n',
                        '            chat_metadata = chatHeader?.chat_metadata ?? {};\n            internChatVariables(data);\n',
                    ),
                );
                out = out.replace(readyHookAnchor, () => `    installChatMediaBlobLru({ eventSource, event_types });\n    installDomQuarantine();\n    installHoverPrewarmer({ getCharacters: () => characters, getCurrentChid: () => this_chid, getHeadersFn: getRequestHeaders });\n    if (!globalThis.__ST_V8_DISABLE_SW__ && typeof navigator !== 'undefined' && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost')) {\n        globalThis.__stV8ClearSwCache = async () => {\n            const regs = await navigator.serviceWorker.getRegistrations();\n            for (const r of regs) r.active?.postMessage?.({ type: 'ST_V8_CLEAR_CACHE' });\n        };\n        navigator.serviceWorker.register('/st-v8-sw.js', { scope: '/' }).then(async (reg) => {\n            try {\n                const mRes = await fetch('/api/st-v8/asset-manifest');\n                if (!mRes.ok) return;\n                const m = await mRes.json();\n                if (m?.ok) {\n                    const payload = { type: 'ST_V8_SYNC_MANIFEST', versionHash: m.versionHash, files: m.files };\n                    (reg.active || navigator.serviceWorker.controller || reg.installing || reg.waiting)?.postMessage?.(payload);\n                }\n            } catch {}\n        }).catch(() => {});\n    }\n    await eventSource.emit(event_types.APP_READY);`);
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v8_wave4_final', 'public/script.js', rScriptW4, 'hook public/script.js (A3+A4+A6+B3)', appliedParts, failedParts);
        }

        if (failedParts.length > 0) {
            results.push({ id: 'patch_v8_wave4_final', status: 'failed', message: failedParts.join('; ') });
        } else if (appliedParts.length > 0) {
            results.push({ id: 'patch_v8_wave4_final', status: 'applied', message: `Đã bật v8.0.0 Đợt 4 Final (${appliedParts.join(', ')}).` });
        } else {
            results.push({ id: 'patch_v8_wave4_final', status: 'skipped', message: 'Các Sidecar v8.0.0 Đợt 4 đã được bật sẵn.' });
        }
    }
}

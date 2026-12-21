import fs from 'node:fs';
import path from 'node:path';
import { deployTemplateSidecars, patchJsFile, writeFileAtomic } from '../patch-primitives.mjs';
import { CORE_PATCH_SIDECARS, isCoreHookApplied } from '../core-patch-specs.mjs';
import { findFunctionBlock, findStatementAnchor, tokenizeJs } from '../structural-patcher.mjs';
import { updateConfigYamlText } from './config-and-settings.mjs';

function findAnchorRange(src, anchor, preTokens = null) {
    const exactIdx = src.indexOf(anchor);
    if (exactIdx !== -1) {
        return { start: exactIdx, end: exactIdx + anchor.length, text: anchor };
    }
    return findStatementAnchor(src, anchor, { preTokens });
}

/**
 * Resolves all required anchors (exact fast-path, token-level structural fallback with shared `preTokens`)
 * and applies non-overlapping replacements back-to-front by character offset.
 */
function applyAnchorReplacements(src, specs) {
    const needsTokens = specs.some(([anchor]) => !src.includes(anchor));
    const preTokens = needsTokens ? tokenizeJs(src) : null;
    const resolved = [];
    for (const [anchor, buildReplacement] of specs) {
        const hit = findAnchorRange(src, anchor, preTokens);
        if (!hit) return null;
        resolved.push({ start: hit.start, end: hit.end, buildReplacement, text: hit.text });
    }
    resolved.sort((a, b) => b.start - a.start);
    for (let i = 1; i < resolved.length; i++) {
        if (resolved[i].end > resolved[i - 1].start) return null;
    }
    let out = src;
    for (const item of resolved) {
        out = out.slice(0, item.start) + item.buildReplacement(item.text) + out.slice(item.end);
    }
    return out;
}

function findSaveSettingsTryBlock(src) {
    const fn = findFunctionBlock(src, 'saveSettings');
    const scope = fn ? fn.bodyText : src;
    const m = scope.match(/[ \t]*try\s*\{[\s\S]*?fetch\(['"]\/api\/settings\/save['"],\s*saveSettingsRequest\)[\s\S]*?await\s+eventSource\.emit\(event_types\.SETTINGS_UPDATED\);/);
    if (!m) return null;
    const block = m[0];
    if (block.includes('saveSettingsWithDelta(') || /\}\s*catch\b/.test(block)) return null;
    return block;
}

export async function applyWavePatches(ctx) {
    const { stPath, configPath, selected, backup, results, incompatibleFiles, recordHookOutcome } = ctx;
    // =========================================================================
    // 15c. Core Patch v8.0.0 Wave 1 (Sidecar Modules: S1 + S2 + A2)
    // =========================================================================
    if (selected.has('patch_v8_wave1_pipeline')) {
        const appliedParts = [];
        const failedParts = [];

        const sidecarRes = await deployTemplateSidecars(stPath, backup, CORE_PATCH_SIDECARS.patch_v8_wave1_pipeline);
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
                const out = applyAnchorReplacements(src, [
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

            // C. Hook public/scripts/tokenizers.js (S2 Frontend)
            const tokCliAbs = path.join(stPath, 'public/scripts/tokenizers.js');
            const rTokCliHook = await patchJsFile(backup, tokCliAbs, (src) => {
                if (isCoreHookApplied('patch_v8_wave1_pipeline', 'public/scripts/tokenizers.js', src)) {
                    return { status: 'already_applied' };
                }
                const impAnchor = "import { characters, event_types, eventSource, main_api, nai_settings, online_status, this_chid } from '../script.js';";
                const textCountAnchor = '    if (typeof cacheObject[cacheKey] === \'number\') {\n        return cacheObject[cacheKey];\n    }\n\n    const result = (await callTokenizerAsync(tokenizerType, str)) + padding;';
                const oaiSyncAnchor = '        const hash = getStringHash(JSON.stringify(message));\n        const cacheKey = `${model}-${hash}`;\n        const cachedCount = cacheObject[cacheKey];\n\n        if (typeof cachedCount === \'number\') {';
                const oaiAsyncAnchor = 'export async function countTokensOpenAIAsync(messages, full = false) {\n    const tokenizerEndpoint = `/api/tokenizers/openai/count?model=${getTokenizerModel()}`;\n    const cacheObject = getTokenCacheObject();\n\n    if (!Array.isArray(messages)) {\n        messages = [messages];\n    }';
                const initAnchor = '    await loadTokenCache();\n    registerDebugFunction(\'resetTokenCache\'';
                const out = applyAnchorReplacements(src, [
                    [impAnchor, () => `import { characters, event_types, eventSource, getRequestHeaders, main_api, nai_settings, online_status, this_chid } from '../script.js';\nimport { batchCountOpenAIMessages, coalescedCountText, extractTokenizerKeyFromUrl, getCachedOpenAIMsg, installTokenPrewarmer } from './st-v8-token-client.js';`],
                    [textCountAnchor, () => `    if (typeof cacheObject[cacheKey] === 'number') {\n        return cacheObject[cacheKey];\n    }\n    if (!globalThis.__ST_V8_DISABLE_TOKEN_BATCH__ && TOKENIZER_URLS[tokenizerType]?.count) {\n        const _tokSlug = extractTokenizerKeyFromUrl(TOKENIZER_URLS[tokenizerType].count);\n        if (_tokSlug) {\n            return await coalescedCountText({\n                tokenizerKey: _tokSlug,\n                text: str,\n                padding,\n                cacheObject,\n                stCacheKey: cacheKey,\n                getHeadersFn: getRequestHeaders,\n                fallbackSingleFn: (t) => callTokenizerAsync(tokenizerType, t),\n            });\n        }\n    }\n\n    const result = (await callTokenizerAsync(tokenizerType, str)) + padding;`],
                    [oaiSyncAnchor, () => `        const _serMsg = JSON.stringify(message);\n        const hash = getStringHash(_serMsg);\n        const cacheKey = \`\${model}-\${hash}\`;\n        const cachedCount = typeof cacheObject[cacheKey] === 'number' ? cacheObject[cacheKey] : getCachedOpenAIMsg(model, _serMsg);\n\n        if (typeof cachedCount === 'number') {`],
                    [oaiAsyncAnchor, () => `export async function countTokensOpenAIAsync(messages, full = false) {\n    const tokenizerEndpoint = \`/api/tokenizers/openai/count?model=\${getTokenizerModel()}\`;\n    const cacheObject = getTokenCacheObject();\n\n    if (!Array.isArray(messages)) {\n        messages = [messages];\n    }\n    if (!globalThis.__ST_V8_DISABLE_TOKEN_BATCH__) {\n        return await batchCountOpenAIMessages({\n            messages,\n            model: getTokenizerModel(),\n            full,\n            cacheObject,\n            getStringHashFn: getStringHash,\n            getHeadersFn: getRequestHeaders,\n            fallbackSingleFn: async (msg, m) => {\n                const d = await jQuery.ajax({\n                    async: true,\n                    type: 'POST',\n                    url: \`/api/tokenizers/openai/count?model=\${m}\`,\n                    data: JSON.stringify([msg]),\n                    dataType: 'json',\n                    contentType: 'application/json',\n                });\n                return Number(d.token_count);\n            },\n        });\n    }`],
                    [initAnchor, () => `    await loadTokenCache();\n    if (!globalThis.__ST_V8_DISABLE_TOKEN_BATCH__) {\n        installTokenPrewarmer({\n            eventSource,\n            event_types,\n            getMainApi: () => main_api,\n            getModel: getTokenizerModel,\n            getTokenizerInfo: () => {\n                let t = power_user.tokenizer;\n                if (t === tokenizers.BEST_MATCH) t = getTokenizerBestMatch(main_api);\n                return extractTokenizerKeyFromUrl(TOKENIZER_URLS[t]?.count || '');\n            },\n            getHeadersFn: getRequestHeaders,\n        });\n    }\n    registerDebugFunction('resetTokenCache'`],
                ]);
                if (!out) return { status: 'incompatible' };
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v8_wave1_pipeline', 'public/scripts/tokenizers.js', rTokCliHook, 'hook public/scripts/tokenizers.js (S2)', appliedParts, failedParts);

            // D. Hook public/script.js (A2)
            const scriptCliAbs = path.join(stPath, 'public/script.js');
            const rStreamHook = await patchJsFile(backup, scriptCliAbs, (src) => {
                if (isCoreHookApplied('patch_v8_wave1_pipeline', 'public/script.js', src)) return { status: 'already_applied' };
                if (src.includes('renderStreamIncremental(')) {
                    const oldSyncTrue = '                    applyFadeInFn: applyStreamFadeIn,\n                    syncFlush: true,\n                });';
                    if (src.includes(oldSyncTrue)) {
                        return {
                            status: 'applied',
                            content: src.replace(oldSyncTrue, () => '                    applyFadeInFn: applyStreamFadeIn,\n                    syncFlush: false,\n                });'),
                        };
                    }
                    const flexSyncTrue = /applyFadeInFn:\s*applyStreamFadeIn,?\s*\n(\s*)syncFlush:\s*true,?\s*\n(\s*)\}\);/;
                    if (flexSyncTrue.test(src)) {
                        return {
                            status: 'applied',
                            content: src.replace(flexSyncTrue, (_m, indent1, indent2) => `applyFadeInFn: applyStreamFadeIn,\n${indent1}syncFlush: false,\n${indent2}});`),
                        };
                    }
                    const upgradeAnchor = '                    applyFadeInFn: applyStreamFadeIn,\n                });';
                    if (src.includes(upgradeAnchor)) {
                        return {
                            status: 'applied',
                            content: src.replace(upgradeAnchor, () => '                    applyFadeInFn: applyStreamFadeIn,\n                    syncFlush: false,\n                });'),
                        };
                    }
                    const flexSyncAnchor = /applyFadeInFn:\s*applyStreamFadeIn,?\s*\n(\s*)\}\);/;
                    if (flexSyncAnchor.test(src)) {
                        return {
                            status: 'applied',
                            content: src.replace(flexSyncAnchor, (_m, indent) => `applyFadeInFn: applyStreamFadeIn,\n${indent}    syncFlush: false,\n${indent}});`),
                        };
                    }
                    return { status: 'incompatible', reason: 'renderStreamIncremental thiếu anchor syncFlush: false' };
                }
                const impAnchor = "import { humanizedDateTime, favsToHotswap, getMessageTimeStamp, dragElement, isMobile, initRossMods } from './scripts/RossAscends-mods.js';";
                const streamAnchor = `            const formattedText = messageFormatting(\n                processedText,\n                chat[messageId].name,\n                chat[messageId].is_system,\n                chat[messageId].is_user,\n                messageId,\n                {},\n                false,\n            );\n            if (this.messageTextDom instanceof HTMLElement) {\n                if (power_user.stream_fade_in) {\n                    applyStreamFadeIn(this.messageTextDom, formattedText);\n                } else {\n                    this.messageTextDom.innerHTML = formattedText;\n                }\n            }`;
                if (!src.includes(impAnchor) || !src.includes(streamAnchor)) return { status: 'incompatible' };
                let out = src;
                out = out.replace(impAnchor, () => `${impAnchor}\nimport { renderStreamIncremental } from './scripts/st-v8-stream-renderer.js';`);
                out = out.replace(streamAnchor, () => `            if (this.messageTextDom instanceof HTMLElement) {\n                renderStreamIncremental({\n                    dom: this.messageTextDom,\n                    messageId,\n                    processedText,\n                    isFinal: Boolean(isFinal),\n                    streamFadeIn: Boolean(power_user.stream_fade_in),\n                    formatFn: (chunkText) => messageFormatting(\n                        chunkText,\n                        chat[messageId].name,\n                        chat[messageId].is_system,\n                        chat[messageId].is_user,\n                        messageId,\n                        {},\n                        false,\n                    ),\n                    applyFadeInFn: applyStreamFadeIn,\n                    syncFlush: false,\n                });\n            }`);
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v8_wave1_pipeline', 'public/script.js', rStreamHook, 'hook public/script.js (A2)', appliedParts, failedParts);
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

        const sidecarRes = await deployTemplateSidecars(stPath, backup, CORE_PATCH_SIDECARS.patch_v8_wave2_storage);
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
                    if (!healed.includes('function invalidateChatRamCaches(') && healed.includes('    invalidateChatRamCaches,\n')) {
                        healed = healed.replace('    invalidateChatRamCaches,\n', () => '    invalidateChatRamCaches: typeof invalidateChatRamCaches === \'function\' ? invalidateChatRamCaches : null,\n');
                        if (!healed.includes('typeof checkChatIntegrity ===')) {
                            healed = healed
                                .replace('    checkChatIntegrity,\n', () => '    checkChatIntegrity: typeof checkChatIntegrity === \'function\' ? checkChatIntegrity : null,\n')
                                .replace('    getBackupKey,\n', () => '    getBackupKey: typeof getBackupKey === \'function\' ? getBackupKey : (x) => x,\n')
                                .replace('    generateTimestamp,\n', () => '    generateTimestamp: typeof generateTimestamp === \'function\' ? generateTimestamp : () => new Date().toISOString().replace(/[:.]/g, \'-\'),\n')
                                .replace('    throttleInterval,\n', () => '    throttleInterval: typeof throttleInterval !== \'undefined\' ? throttleInterval : 60000,\n');
                        }
                        didHeal = true;
                    }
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
                const writeFn = src.includes('_stWriteSettingsCoalesced') ? '_stWriteSettingsCoalesced' : '(p, d) => fs.promises.writeFile(p, typeof d === "string" ? d : JSON.stringify(d, null, 4), "utf8")';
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
                            () => `${activeAnchor}\n        if (globalThis.__ST_V8_DISABLE_SETTINGS_PATCH__ !== true && settings && typeof settings === 'object') {\n            await primeSettingsBaseline(settings).catch(() => {});\n        }`,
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
                const saveChatOkAnchor = "        if (result.ok) {\n            if (typeof _stSnapChatSynced === 'function') setTimeout(_stSnapChatSynced, 0);\n            return;\n        }";
                const settingsBlockAnchor = findSaveSettingsTryBlock(src);

                if (
                    !src.includes(impAnchor) ||
                    !src.includes(clearAnchor) ||
                    !src.includes(getChatAnchor) ||
                    !src.includes(saveChatPreAnchor) ||
                    !src.includes(saveChatOkAnchor) ||
                    !settingsBlockAnchor
                ) {
                    return { status: 'incompatible' };
                }

                let out = src;
                out = out.replace(impAnchor, () => `${impAnchor}\nimport { tryDeltaSaveChat, recordFullChatSynced, invalidateDeltaChatState } from './scripts/st-v8-chat-io.js';\nimport { primeSettingsBaseline, saveSettingsWithDelta } from './scripts/st-v8-settings-client.js';`);
                out = out.replace(clearAnchor, () => `${clearAnchor}\n    invalidateDeltaChatState();`);
                if (out.includes(settingsLoadedAnchor) && !out.includes('primeSettingsBaseline(')) {
                    out = out.replace(settingsLoadedAnchor, () => `${settingsLoadedAnchor}\n        if (globalThis.__ST_V8_DISABLE_SETTINGS_PATCH__ !== true && settings && typeof settings === 'object') {\n            await primeSettingsBaseline(settings).catch(() => {});\n        }`);
                }
                out = out.replace(getChatAnchor, () => `${getChatAnchor}\n        if (!selected_group && Array.isArray(chat) && chat.length > 0 && characters[this_chid]?.chat) {\n            void recordFullChatSynced({\n                avatarUrl: characters[this_chid].avatar,\n                fileName: characters[this_chid].chat,\n                metadata: chat_metadata,\n                trimmedChat: chat,\n                getHeadersFn: getRequestHeaders,\n            });\n        }`);
                out = out.replace(saveChatPreAnchor, () => `        let _v8IntegrityErr = false;\n        if (!force && chatData === undefined && mesId === undefined && globalThis.__ST_V8_DISABLE_DELTA_SAVE__ !== true) {\n            const _v8Delta = await tryDeltaSaveChat({\n                avatarUrl: typeof _stSnapAvatar !== 'undefined' ? _stSnapAvatar : characters[this_chid]?.avatar,\n                fileName,\n                metadata,\n                trimmedChat,\n                force,\n                getHeadersFn: getRequestHeaders,\n            });\n            if (_v8Delta?.handled) {\n                if (typeof _stSnapChatSynced === 'function') setTimeout(_stSnapChatSynced, 0);\n                return;\n            }\n            if (_v8Delta?.integrityError) _v8IntegrityErr = true;\n        }\n${saveChatPreAnchor}`);
                out = out.replace(saveChatOkAnchor, () => `        if (result.ok) {\n            const _v8SaveMeta = await result.json().catch(() => null);\n            if (!chatData && mesId === undefined) {\n                void recordFullChatSynced({\n                    avatarUrl: typeof _stSnapAvatar !== 'undefined' ? _stSnapAvatar : characters[this_chid]?.avatar,\n                    fileName,\n                    metadata,\n                    trimmedChat,\n                    diskSize: Number(_v8SaveMeta?.bytes),\n                    totalLines: Number(_v8SaveMeta?.lines),\n                    getHeadersFn: getRequestHeaders,\n                });\n            }\n            if (typeof _stSnapChatSynced === 'function') setTimeout(_stSnapChatSynced, 0);\n            return;\n        }`);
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

        const sidecarRes = await deployTemplateSidecars(stPath, backup, CORE_PATCH_SIDECARS.patch_v8_wave3_boot_ui);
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

            // B. Hook src/server-main.js (B6 Backend)
            const srvMainAbs = path.join(stPath, 'src/server-main.js');
            const rSrvMainHook = await patchJsFile(backup, srvMainAbs, (src) => {
                if (isCoreHookApplied('patch_v8_wave3_boot_ui', 'src/server-main.js', src)) return { status: 'already_applied' };
                const impAnchor = "import { serverDirectory } from './server-directory.js';";
                const staticAnchor = "app.use(express.static(path.join(serverDirectory, 'public'), {";
                if (!src.includes(impAnchor) || !src.includes(staticAnchor)) return { status: 'incompatible' };
                let out = src;
                out = out.replace(impAnchor, () => `${impAnchor}\nimport { registerV8HttpOptimizer } from './st-v8-http-engine.js';`);
                out = out.replace(staticAnchor, () => `registerV8HttpOptimizer(app, { serverDirectory });\n${staticAnchor}`);
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v8_wave3_boot_ui', 'src/server-main.js', rSrvMainHook, 'hook src/server-main.js (B6)', appliedParts, failedParts);

            // C. Hook public/scripts/extensions.js (S5 Frontend single manifest bundle)
            const extCliAbs = path.join(stPath, 'public/scripts/extensions.js');
            const rExtCliHook = await patchJsFile(backup, extCliAbs, (src) => {
                if (isCoreHookApplied('patch_v8_wave3_boot_ui', 'public/scripts/extensions.js', src)) return { status: 'already_applied' };
                const discAnchor = `    const extensions = await discoverExtensions();\n    extensionNames = extensions.map(x => x.name);\n    extensionTypes = Object.fromEntries(extensions.map(x => [x.name, x.type]));\n    manifests = await getManifests(extensionNames);`;
                if (!src.includes(discAnchor)) return { status: 'incompatible' };
                const out = src.replace(discAnchor, () => `    let extensions = null;\n    let _v8Manifests = null;\n    if (!globalThis.__ST_V8_DISABLE_BOOT_OPT__) {\n        try {\n            const _v8Res = await fetch('/api/extensions/st-v8-manifests');\n            if (_v8Res.ok) {\n                const _v8Json = await _v8Res.json();\n                if (_v8Json?.ok && Array.isArray(_v8Json.extensions) && _v8Json.manifests) {\n                    extensions = _v8Json.extensions;\n                    _v8Manifests = _v8Json.manifests;\n                }\n            }\n        } catch {}\n    }\n    if (!extensions) {\n        extensions = await discoverExtensions();\n    }\n    extensionNames = extensions.map(x => x.name);\n    extensionTypes = Object.fromEntries(extensions.map(x => [x.name, x.type]));\n    manifests = _v8Manifests || await getManifests(extensionNames);`);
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
                if (!src.includes(impAnchor) || !src.includes(listAnchor) || !src.includes(backfillAnchor)) {
                    return { status: 'incompatible' };
                }
                let out = src;
                out = out.replace(impAnchor, () => `${impAnchor}\nimport { batchPopulateWorldInfoSelects, fastBackfillWorldInfoFields } from './st-v9-wi-client.js';`);
                out = out.replace(listAnchor, () => `        batchPopulateWorldInfoSelects({\n            worldNames: world_names,\n            selectedWorldInfo: selected_world_info,\n            editorSelected,\n            worldInfoEl: document.getElementById('world_info'),\n            worldEditorEl: document.getElementById('world_editor_select'),\n        });`);
                out = out.replace(backfillAnchor, () => `function addMissingWorldInfoFields(data) {\n    return fastBackfillWorldInfoFields(data, newWorldInfoEntryTemplate);\n}`);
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

        const sidecarRes = await deployTemplateSidecars(stPath, backup, CORE_PATCH_SIDECARS.patch_v8_wave4_final);
        const sidecarsOk = sidecarRes.ok;
        if (sidecarRes.appliedLabels.length > 0) appliedParts.push(...sidecarRes.appliedLabels);
        if (sidecarRes.failedReasons.length > 0) failedParts.push(...sidecarRes.failedReasons);

        if (sidecarsOk) {
            // A. Hook src/endpoints/chats.js (B3 Prewarm dep)
            const chatsEpAbs = path.join(stPath, 'src/endpoints/chats.js');
            const rChatsW4 = await patchJsFile(backup, chatsEpAbs, (src) => {
                if (isCoreHookApplied('patch_v8_wave4_final', 'src/endpoints/chats.js', src)) return { status: 'already_applied' };
                const anchorOld = '    throttleInterval,\n});';
                const anchorGuarded = "    throttleInterval: typeof throttleInterval !== 'undefined' ? throttleInterval : 60000,\n});";
                const anchor = src.includes(anchorGuarded) ? anchorGuarded : (src.includes(anchorOld) ? anchorOld : null);
                if (!anchor) return { status: 'incompatible' };
                const out = src.replace(anchor, () => `${anchor.slice(0, -3)}    getChatJsonBufCached: typeof getChatJsonBufCached === 'function' ? getChatJsonBufCached : null,\n});`);
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v8_wave4_final', 'src/endpoints/chats.js', rChatsW4, 'hook src/endpoints/chats.js (B3)', appliedParts, failedParts);

            // B. Hook public/scripts/extensions.js (A1 Parallel Extension Activation)
            const extCliAbs = path.join(stPath, 'public/scripts/extensions.js');
            const rExtA1Hook = await patchJsFile(backup, extCliAbs, (src) => {
                if (isCoreHookApplied('patch_v8_wave4_final', 'public/scripts/extensions.js', src)) return { status: 'already_applied' };
                const impAnchor = "import { Popper } from '../lib.js';";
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
                out = out.replace(impAnchor, () => `${impAnchor}\nimport { activateExtensionsParallel } from './st-v8-ext-loader.js';`);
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
                const readyHookAnchor = '    installChatMediaBlobLru({ eventSource, event_types });\n    await eventSource.emit(event_types.APP_READY);';
                if (!src.includes(impAnchor) || !src.includes(getChatDataAnchor) || !src.includes(readyHookAnchor)) {
                    return { status: 'incompatible' };
                }
                let out = src;
                out = out.replace(impAnchor, () => `${impAnchor}\nimport { installDomQuarantine } from './scripts/st-v9-closed-dom.js';\nimport { internChatVariables } from './scripts/st-v8-vars-intern.js';\nimport { installHoverPrewarmer } from './scripts/st-v8-hover-prewarm.js';`);
                out = out.replace(getChatDataAnchor, () => `            const chatHeader = data.shift();\n            chat_metadata = chatHeader?.chat_metadata ?? {};\n            internChatVariables(data);\n            chat.length = 0;`);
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

    // =========================================================================
    // 15g. Core Patch v9.0.0 Wave 9.1 (P0.1 + S1-v9 + S2-v9 + A2-v9 + B1-v9)
    // =========================================================================
    if (selected.has('patch_v9_wave1_foundation')) {
        const appliedParts = [];
        const failedParts = [];

        const sidecarRes = await deployTemplateSidecars(stPath, backup, CORE_PATCH_SIDECARS.patch_v9_wave1_foundation);
        const sidecarsOk = sidecarRes.ok;
        if (sidecarRes.appliedLabels.length > 0) appliedParts.push(...sidecarRes.appliedLabels);
        if (sidecarRes.failedReasons.length > 0) failedParts.push(...sidecarRes.failedReasons);

        if (sidecarsOk) {
            // A. Hook src/endpoints/chats.js (S1-v9 TMN Variables Firewall on save)
            const chatsEpAbs = path.join(stPath, 'src/endpoints/chats.js');
            const rChatsV9 = await patchJsFile(backup, chatsEpAbs, (src) => {
                const oldUnconditionalAssign = "sanitizeChatHeaderVariables(headerObj, path.basename(chatFilePath, '.jsonl'), { quarantineDir: path.join(request.user.directories.backups || dirPath, '_v9_tmn_quarantine') });\n                outLine = JSON.stringify(headerObj);";
                const guardedStreamLine = "const _stVarFw = sanitizeChatHeaderVariables(headerObj, path.basename(chatFilePath, '.jsonl'), { quarantineDir: path.join(request.user.directories.backups || dirPath, '_v9_tmn_quarantine') });\n                if (_stVarFw?.strippedKeys?.length > 0) outLine = JSON.stringify(headerObj);";
                if (isCoreHookApplied('patch_v9_wave1_foundation', 'src/endpoints/chats.js', src)) {
                    return { status: 'already_applied' };
                }
                if (src.includes('sanitizeChatHeaderVariables(')) {
                    let repaired = src.replace(/(router\.post\(['"]\/st-save-stream['"][\s\S]{0,2500})const outLine = line;/, '$1let outLine = line;');
                    if (repaired.includes(oldUnconditionalAssign)) {
                        repaired = repaired.replace(oldUnconditionalAssign, () => guardedStreamLine);
                    }
                    return repaired !== src ? { status: 'applied', content: repaired } : { status: 'already_applied' };
                }
                const impAnchor = "import { registerV8ChatDeltaRoute } from '../st-v8-storage-engine.js';";
                const trySaveAnchor = "    _stCompactChatArrayInPlace(chatData, 30);\n    const jsonlData = chatData?.map(m => JSON.stringify(m)).join('\\n');";
                const streamHdrAnchorV1131 = "                savedHeaderObj = headerObj;\n            } else {";
                const streamHdrAnchorLegacy = "                    return response.status(400).json({ error: 'integrity' });\n                }\n            } else {";
                const matchedStreamHdr = src.includes(streamHdrAnchorV1131)
                    ? streamHdrAnchorV1131
                    : (src.includes(streamHdrAnchorLegacy) ? streamHdrAnchorLegacy : null);
                if (!src.includes(impAnchor) || !src.includes(trySaveAnchor) || !matchedStreamHdr) {
                    return { status: 'incompatible' };
                }
                let out = src;
                out = out.replace(/(router\.post\(['"]\/st-save-stream['"][\s\S]{0,2500})const outLine = line;/, '$1let outLine = line;');
                out = out.replace(impAnchor, () => `${impAnchor}\nimport { sanitizeChatHeaderVariables } from '../st-v9-var-firewall.js';`);
                out = out.replace(trySaveAnchor, () => `    _stCompactChatArrayInPlace(chatData, 30);\n    sanitizeChatHeaderVariables(chatData?.[0], path.basename(filePath, '.jsonl'), { quarantineDir: path.join(backupDirectory || path.dirname(filePath), '_v9_tmn_quarantine') });\n    const jsonlData = chatData?.map(m => JSON.stringify(m)).join('\\n');`);
                out = out.replace(matchedStreamHdr, () => matchedStreamHdr.replace('\n            } else {', `\n                ${guardedStreamLine}\n            } else {`));
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v9_wave1_foundation', 'src/endpoints/chats.js', rChatsV9, 'hook src/endpoints/chats.js (S1-v9)', appliedParts, failedParts);

            // B. Hook src/server-main.js (S2-v9 CDN Cache + ComfyUI Circuit Breaker)
            const srvMainAbs = path.join(stPath, 'src/server-main.js');
            const rSrvV9 = await patchJsFile(backup, srvMainAbs, (src) => {
                if (isCoreHookApplied('patch_v9_wave1_foundation', 'src/server-main.js', src)) return { status: 'already_applied' };
                const impAnchor = "import { registerV8HttpOptimizer } from './st-v8-http-engine.js';";
                const setupAnchor = 'setupPrivateEndpoints(app);';
                if (!src.includes(impAnchor) || !src.includes(setupAnchor)) return { status: 'incompatible' };
                let out = src;
                out = out.replace(impAnchor, () => `${impAnchor}\nimport { registerV9CdnCacheRoutes } from './st-v9-cdn-cache.js';`);
                out = out.replace(setupAnchor, () => `registerV9CdnCacheRoutes(app, { serverDirectory, dataRoot: globalThis.DATA_ROOT || path.join(serverDirectory, 'data') });\n${setupAnchor}`);
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v9_wave1_foundation', 'src/server-main.js', rSrvV9, 'hook src/server-main.js (S2-v9)', appliedParts, failedParts);

            // C. Hook public/script.js (S2-v9 Fetch Shield + A2-v9 Abortable Card Switch)
            const scriptCliAbs = path.join(stPath, 'public/script.js');
            const rScriptV9 = await patchJsFile(backup, scriptCliAbs, (src) => {
                if (isCoreHookApplied('patch_v9_wave1_foundation', 'public/script.js', src)) {
                    return { status: 'already_applied' };
                }
                const impAnchor = "import { installHoverPrewarmer } from './scripts/st-v8-hover-prewarm.js';";
                const getChatDecl = 'let _stIsChatLoading = false;\nexport async function getChat() {\n    _stIsChatLoading = true;\n    try {';
                const getChatFetchAnchor = "        const response = await fetch('/api/chats/get', {\n            method: 'POST',\n            headers: { ...getRequestHeaders(), 'X-ST-NDJSON': '1' },\n            cache: 'no-cache',";
                const getChatDataCheckAnchor = '        if (Array.isArray(data) && data.length > 0) {';
                const getChatCatchAnchor = '    } catch (error) {\n        // [ST-LagFix v5.1.0] _stSafeGetChatGuard:';
                const getChatFinallyAnchor = '    } finally {\n        _stIsChatLoading = false;\n    }';

                if (
                    !src.includes(impAnchor) ||
                    !src.includes(getChatDecl) ||
                    !src.includes(getChatFetchAnchor) ||
                    !src.includes(getChatDataCheckAnchor) ||
                    !src.includes(getChatCatchAnchor) ||
                    !src.includes(getChatFinallyAnchor)
                ) {
                    return { status: 'incompatible' };
                }

                let out = src;
                out = out.replace(impAnchor, () => `${impAnchor}\nimport { installV9FetchShield } from './scripts/st-v9-fetch-shield.js';\nimport { createChatSwitchGuard } from './scripts/st-v9-switch-guard.js';\ninstallV9FetchShield();`);
                out = out.replace(getChatDecl, () => `const _v9SwitchGuard = createChatSwitchGuard();\nlet _stIsChatLoading = false;\nexport async function getChat() {\n    const _v9Load = _v9SwitchGuard.beginLoad();\n    _stIsChatLoading = true;\n    try {`);
                out = out.replace(getChatFetchAnchor, () => `${getChatFetchAnchor}\n            signal: _v9Load.signal,`);
                out = out.replace(getChatDataCheckAnchor, () => `        if (!_v9SwitchGuard.isCurrent(_v9Load.gen)) return;\n${getChatDataCheckAnchor}`);
                out = out.replace(getChatCatchAnchor, () => `    } catch (error) {\n        if (error?.name === 'AbortError' || !_v9SwitchGuard.isCurrent(_v9Load.gen)) return;\n        // [ST-LagFix v5.1.0] _stSafeGetChatGuard:`);
                out = out.replace(getChatFinallyAnchor, () => `    } finally {\n        _v9SwitchGuard.finishLoad(_v9Load.gen);\n        if (_v9SwitchGuard.isCurrent(_v9Load.gen)) _stIsChatLoading = false;\n    }`);
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v9_wave1_foundation', 'public/script.js', rScriptV9, 'hook public/script.js (S2-v9+A2-v9)', appliedParts, failedParts);
        }

        if (failedParts.length > 0) {
            results.push({ id: 'patch_v9_wave1_foundation', status: 'failed', message: failedParts.join('; ') });
        } else if (appliedParts.length > 0) {
            results.push({ id: 'patch_v9_wave1_foundation', status: 'applied', message: `Đã bật v9.0.0 Đợt 9.1 (${appliedParts.join(', ')}).` });
        } else {
            results.push({ id: 'patch_v9_wave1_foundation', status: 'skipped', message: 'Các Sidecar v9.0.0 Đợt 9.1 đã được bật sẵn.' });
        }
    }

    // =========================================================================
    // 15h. Core Patch v9.0.0 Wave 9.2 (S3-v9 + S4-v9 + A3-v9 + B2-v9)
    // =========================================================================
    if (selected.has('patch_v9_wave2_boot_dom')) {
        const appliedParts = [];
        const failedParts = [];

        const sidecarRes = await deployTemplateSidecars(stPath, backup, CORE_PATCH_SIDECARS.patch_v9_wave2_boot_dom);
        const sidecarsOk = sidecarRes.ok;
        if (sidecarRes.appliedLabels.length > 0) appliedParts.push(...sidecarRes.appliedLabels);
        if (sidecarRes.failedReasons.length > 0) failedParts.push(...sidecarRes.failedReasons);

        if (sidecarsOk) {
            // A. Hook src/endpoints/worldinfo.js (S4-v9 World Info Pager Routes + 6-book Parsed Cache)
            const wiEpAbs = path.join(stPath, 'src/endpoints/worldinfo.js');
            const rWiEpV9 = await patchJsFile(backup, wiEpAbs, (src) => {
                if (isCoreHookApplied('patch_v9_wave2_boot_dom', 'src/endpoints/worldinfo.js', src)) return { status: 'already_applied' };
                const impAnchor = "import { stSqliteStore } from '../st-sqlite-store.js';";
                const endAnchor = "    return response.send({ ok: true });\n});";
                if (!src.includes(impAnchor) || !src.includes(endAnchor) || !src.includes('function _stWiGetParsedBook')) return { status: 'incompatible' };
                let out = src;
                out = out.replace(impAnchor, () => `${impAnchor}\nimport { registerV9WorldInfoPagerRoutes } from '../st-v9-wi-pager.js';`);
                out = out.replaceAll('_stWiParsedCache.size >= 2', () => '_stWiParsedCache.size >= 6');
                out = out.replace(endAnchor, () => `${endAnchor}\n\nregisterV9WorldInfoPagerRoutes(router, {\n    getParsedBook: typeof _stWiGetParsedBook === 'function' ? _stWiGetParsedBook : null,\n    sanitize,\n    worldsDirOf: (req) => req.user?.directories?.worlds,\n});`);
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v9_wave2_boot_dom', 'src/endpoints/worldinfo.js', rWiEpV9, 'hook src/endpoints/worldinfo.js (S4-v9)', appliedParts, failedParts);

            // B. Hook public/scripts/world-info.js (S4-v9 Paged Preview + Lazy Key Options Cache + Partial Save Guard)
            const wiCliAbs = path.join(stPath, 'public/scripts/world-info.js');
            const rWiCliV9 = await patchJsFile(backup, wiCliAbs, (src) => {
                if (isCoreHookApplied('patch_v9_wave2_boot_dom', 'public/scripts/world-info.js', src)) {
                    return { status: 'already_applied' };
                }
                const impAnchor = src.includes("import { batchPopulateWorldInfoSelects, fastBackfillWorldInfoFields } from './st-v9-wi-client.js';")
                    ? "import { batchPopulateWorldInfoSelects, fastBackfillWorldInfoFields } from './st-v9-wi-client.js';"
                    : "import { batchPopulateWorldInfoSelects, fastBackfillWorldInfoFields } from './st-v8-wi-ui-engine.js';";
                const showAnchorExact = "export async function showWorldEditor(name) {\n    if (!name) {\n        await hideWorldEditor();\n        return;\n    }\n\n    const wiData = await loadWorldInfo(name);\n    await displayWorldEntries(name, wiData);\n}";
                let showAnchor = showAnchorExact;
                if (!src.includes(showAnchor)) {
                    const fnShow = findFunctionBlock(src, 'showWorldEditor');
                    if (fnShow && fnShow.bodyText.includes('loadWorldInfo') && fnShow.bodyText.includes('displayWorldEntries')) {
                        showAnchor = fnShow.fullText;
                    }
                }
                const updCacheAnchor = "function updateWorldEntryKeyOptionsCache(keyOptions, { remove = false, reset = false } = {}) {\n    if (!keyOptions.length) return;";
                const getDataKeysAnchor = "        // Cache keys\n        const keys = entriesArray.flatMap(entry => [...entry.key, ...entry.keysecondary]);\n        updateWorldEntryKeyOptionsCache(keys, { reset: true });";
                const ajaxAnchor = "ajax: dynamicSelect2DataViaAjax(() => worldEntryKeyOptionsCache),";
                const saveCondAnchor = "    if (\n        entryKeys.length >= 80 &&\n        dirty &&\n        !dirty.fullRequired &&\n        dirty.uids.size > 0 &&\n        dirty.uids.size <= 25 &&\n        entryKeys.length === dirty.entryCount\n    ) {";
                const fullSaveAnchor = "    if (!savedDelta) {\n        await fetch('/api/worldinfo/edit', {";
                const cacheSetAnchor = "    // Update cache immediately, so any future call can pull from this\n    worldInfoCache.set(name, data);";

                if (
                    !src.includes(impAnchor) ||
                    !src.includes(showAnchor) ||
                    !src.includes(updCacheAnchor) ||
                    !src.includes(getDataKeysAnchor) ||
                    !src.includes(ajaxAnchor) ||
                    !src.includes(saveCondAnchor) ||
                    !src.includes(fullSaveAnchor) ||
                    !src.includes(cacheSetAnchor)
                ) {
                    return { status: 'incompatible' };
                }

                let out = src;
                out = out.replace(impAnchor, () => `${impAnchor}\nimport { markWorldEntryKeyOptionsPending, ensureWorldEntryKeyOptionsCache, fetchWorldInfoPage, mergePartialWorldEditsIntoFull, guardPartialWorldSave, recordV9BgHydration } from './st-v9-wi-client.js';`);
                out = out.replace(showAnchor, () => `let _stV9EditorSeq = 0;
export async function showWorldEditor(name) {
    const mySeq = ++_stV9EditorSeq;
    if (!name) {
        await hideWorldEditor();
        return;
    }

    if (!worldInfoCache.has(name) && globalThis.__ST_V9_DISABLE_WI_PAGER__ !== true) {
        const sortOpt = $('#world_info_sort_order').find(':selected');
        const perPage = Number(accountStorage.getItem('WI_PerPage')) || 25;
        const pageRes = await fetchWorldInfoPage(name, getRequestHeaders(), {
            page: 1,
            pageSize: perPage,
            search: String($('#world_info_search').val() || ''),
            sortField: sortOpt.data('field') || 'uid',
            sortOrder: sortOpt.data('order') || 'desc',
            sortRule: sortOpt.data('rule') || '',
        });
        if (mySeq !== _stV9EditorSeq) return;
        if (pageRes?.ok && pageRes.pagedData) {
            await displayWorldEntries(name, pageRes.pagedData);
            if (mySeq !== _stV9EditorSeq) return;
            if ((pageRes.meta?.totalEntries || 0) > Object.keys(pageRes.pagedData.entries).length) {
                setTimeout(() => {
                    if (mySeq !== _stV9EditorSeq) return;
                    loadWorldInfo(name).then(async (fullData) => {
                        if (!fullData) return;
                        const partialDirty = _stWiDirtyMap.get(pageRes.pagedData);
                        mergePartialWorldEditsIntoFull(pageRes.pagedData, fullData, partialDirty?.uids);
                        if (partialDirty && (partialDirty.uids.size > 0 || partialDirty.fullRequired)) {
                            const fullDirty = _stGetWiDirty(fullData, Object.keys(fullData.entries || {}).length);
                            if (fullDirty) {
                                for (const u of partialDirty.uids) fullDirty.uids.add(u);
                                if (partialDirty.fullRequired) fullDirty.fullRequired = true;
                            }
                        }
                        worldInfoCache.set(name, fullData);
                        recordV9BgHydration();
                        if (mySeq !== _stV9EditorSeq) return;
                        const listEl = document.getElementById('world_popup_entries_list');
                        const isBusy = Boolean(listEl && (listEl.querySelector('.world_entry.st-wi-open') || listEl.contains(document.activeElement) || document.querySelector('.select2-container--open')));
                        if (!isBusy) {
                            await displayWorldEntries(name, fullData, navigation_option.previous, false);
                        } else {
                            updateEditor = async (navigation, flashOnNav = true) => await displayWorldEntries(name, fullData, navigation, flashOnNav);
                            if (_stWiVirtualCtrl.active && _stWiVirtualCtrl.name === name) {
                                _stWiVirtualCtrl.data = fullData;
                            }
                        }
                    }).catch(() => {});
                }, 40);
            }
            return;
        }
    }

    const wiData = await loadWorldInfo(name);
    if (mySeq !== _stV9EditorSeq) return;
    await displayWorldEntries(name, wiData);
}`);
                out = out.replace(updCacheAnchor, () => `function updateWorldEntryKeyOptionsCache(keyOptions, { remove = false, reset = false } = {}) {
    if (!keyOptions.length) return;
    if (!reset) ensureWorldEntryKeyOptionsCache(worldEntryKeyOptionsCache, worldEntryKeyOptionsMap, worldEntryKeyCollator, getSelect2OptionId);`);
                out = out.replace(getDataKeysAnchor, () => `        markWorldEntryKeyOptionsPending(entriesArray);`);
                out = out.replace(ajaxAnchor, () => `ajax: dynamicSelect2DataViaAjax(() => ensureWorldEntryKeyOptionsCache(worldEntryKeyOptionsCache, worldEntryKeyOptionsMap, worldEntryKeyCollator, getSelect2OptionId)),`);
                out = out.replace(saveCondAnchor, () => `    if (
        (entryKeys.length >= 80 || data?.__stV9PagedPartial === true) &&
        dirty &&
        !dirty.fullRequired &&
        dirty.uids.size > 0 &&
        dirty.uids.size <= 25 &&
        (data?.__stV9PagedPartial === true || entryKeys.length === dirty.entryCount)
    ) {`);
                out = out.replace(fullSaveAnchor, () => `    if (!savedDelta && data?.__stV9PagedPartial === true) {
        const guarded = await guardPartialWorldSave(name, data, dirty?.uids, () => {
            worldInfoCache.delete(name);
            return loadWorldInfo(name);
        });
        if (guarded.mode === 'delta') {
            try {
                const resp = await fetch('/api/worldinfo/edit-entry', {
                    method: 'POST',
                    headers: getRequestHeaders(),
                    body: JSON.stringify({ name, patches: guarded.patches }),
                });
                if (resp.ok) {
                    savedDelta = true;
                    if (dirty) dirty.uids.clear();
                }
            } catch {}
        } else if (guarded.data && !guarded.data.__stV9PagedPartial) {
            data = guarded.data;
        }
    }
    if (!savedDelta) {
        await fetch('/api/worldinfo/edit', {`);
                out = out.replace(cacheSetAnchor, () => `    // Update cache immediately, so any future call can pull from this
    if (!data.__stV9PagedPartial) worldInfoCache.set(name, data);`);
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v9_wave2_boot_dom', 'public/scripts/world-info.js', rWiCliV9, 'hook public/scripts/world-info.js (S4-v9)', appliedParts, failedParts);

            // C. Hook public/script.js (S3-v9 Iframe & Vibrant + A3-v9 Lazy DOM + B2-v9 Selection Guard)
            const scriptCliAbs = path.join(stPath, 'public/script.js');
            const rScriptV9W2 = await patchJsFile(backup, scriptCliAbs, (src) => {
                if (isCoreHookApplied('patch_v9_wave2_boot_dom', 'public/script.js', src)) {
                    return { status: 'already_applied' };
                }
                if (src.includes('installV9IframeAndVibrantScheduler(') && src.includes('installV9SelectionGuard(') && src.includes('installV9LazyDom(') && src.includes('./scripts/st-v9-lazy-dom.js')) {
                    return { status: 'applied', content: src.replaceAll('./scripts/st-v9-lazy-dom.js', './scripts/st-v9-closed-dom.js') };
                }
                const impAnchor = "import { createChatSwitchGuard } from './scripts/st-v9-switch-guard.js';\ninstallV9FetchShield();";
                const domQuarAnchor = '    installDomQuarantine();';
                if (!src.includes(impAnchor) || !src.includes(domQuarAnchor)) {
                    return { status: 'incompatible' };
                }
                let out = src;
                out = out.replace(impAnchor, () => `import { createChatSwitchGuard } from './scripts/st-v9-switch-guard.js';
import { installV9IframeAndVibrantScheduler } from './scripts/st-v9-iframe-scheduler.js';
import { installV9SelectionGuard } from './scripts/st-v9-selection-guard.js';
import { installV9LazyDom } from './scripts/st-v9-closed-dom.js';
installV9FetchShield();
installV9IframeAndVibrantScheduler();
installV9SelectionGuard();`);
                out = out.replace(domQuarAnchor, () => `    installDomQuarantine();\n    installV9LazyDom();`);
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v9_wave2_boot_dom', 'public/script.js', rScriptV9W2, 'hook public/script.js (S3-v9+A3-v9+B2-v9)', appliedParts, failedParts);
        }

        if (failedParts.length > 0) {
            results.push({ id: 'patch_v9_wave2_boot_dom', status: 'failed', message: failedParts.join('; ') });
        } else if (appliedParts.length > 0) {
            results.push({ id: 'patch_v9_wave2_boot_dom', status: 'applied', message: `Đã bật v9.0.0 Đợt 9.2 (${appliedParts.join(', ')}).` });
        } else {
            results.push({ id: 'patch_v9_wave2_boot_dom', status: 'skipped', message: 'Các Sidecar v9.0.0 Đợt 9.2 đã được bật sẵn.' });
        }
    }

    // =========================================================================
    // 15i. Core Patch v9.0.0 Wave 9.3 Final (A1-v9 + A4-v9 + A5-v9 + A6-v9 + B3-v9 + B4-v9)
    // =========================================================================
    if (selected.has('patch_v9_wave3_final')) {
        const appliedParts = [];
        const failedParts = [];

        const sidecarRes = await deployTemplateSidecars(stPath, backup, CORE_PATCH_SIDECARS.patch_v9_wave3_final);
        const sidecarsOk = sidecarRes.ok;
        if (sidecarRes.appliedLabels.length > 0) appliedParts.push(...sidecarRes.appliedLabels);
        if (sidecarRes.failedReasons.length > 0) failedParts.push(...sidecarRes.failedReasons);

        if (sidecarsOk) {
            // A. Hook server.js (B3-v9 V8 Compile Cache)
            const srvRootAbs = path.join(stPath, 'server.js');
            const rSrvRoot = await patchJsFile(backup, srvRootAbs, (src) => {
                if (isCoreHookApplied('patch_v9_wave3_final', 'server.js', src)) return { status: 'already_applied' };
                const anchor = "import { serverDirectory } from './src/server-directory.js';";
                const importAnchor = "    await import('./src/server-main.js');";
                const out = applyAnchorReplacements(src, [
                    [anchor, (t) => `${t}\nimport { enableV9CompileCache } from './src/st-v9-compile-cache.js';`],
                    [importAnchor, (t) => `    enableV9CompileCache(serverDirectory);\n${t}`],
                ]);
                if (!out) return { status: 'incompatible' };
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v9_wave3_final', 'server.js', rSrvRoot, 'hook server.js (B3-v9)', appliedParts, failedParts);

            // B. Hook src/endpoints/chats.js (A5-v9 Async Prewarm & LAN Zstd)
            const chatsEpAbs = path.join(stPath, 'src/endpoints/chats.js');
            const rChatsV9W3 = await patchJsFile(backup, chatsEpAbs, (src) => {
                if (isCoreHookApplied('patch_v9_wave3_final', 'src/endpoints/chats.js', src)) return { status: 'already_applied' };
                const impAnchor = "import { sanitizeChatHeaderVariables } from '../st-v9-var-firewall.js';";
                const invAnchor = "    chatInfoRamCache.delete(chatFilePath + '|1');";
                const sendFnAnchor = "function _stSendChatJsonBufFast(req, res, buf) {\n    res.setHeader('Content-Type', 'application/json; charset=utf-8');\n    const ip = req.socket?.remoteAddress || '';\n    const isLoopback = !req.headers['x-forwarded-for'] && (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1');\n    if (isLoopback) {\n        res.statusCode = 200;\n        res.setHeader('Content-Length', buf.length);\n        return res.end(buf);\n    }\n    return res.send(buf);\n}";
                const sendCallAnchor = '    return _stSendChatJsonBufFast(request, response, _cachedChatBuf);';
                const routeAnchor = "    getChatJsonBufCached: typeof getChatJsonBufCached === 'function' ? getChatJsonBufCached : null,";
                const out = applyAnchorReplacements(src, [
                    [impAnchor, (t) => `${t}\nimport { createAsyncChatPrewarmerAndLanZstd } from '../st-v9-chat-async-prewarm.js';\nconst _v9Prewarm = createAsyncChatPrewarmerAndLanZstd({\n    getCachedEntry: (p, st) => {\n        if (hotChatRamMaxBytes <= 0) return null;\n        const hit = hotChatJsonCache.get(p);\n        return (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) ? hit : null;\n    },\n    putCachedEntry: (p, st, jsonBuf) => {\n        const bytes = jsonBuf.length;\n        if (bytes > 2 && bytes <= hotChatRamMaxBytes * 0.65) {\n            _deleteHotChatEntry(p);\n            _evictHotChatsToCap(bytes);\n            hotChatJsonCache.set(p, { mtimeMs: st.mtimeMs, size: st.size, bytes, rawBytes: bytes, zstd: false, jsonBuf, zBuf: null });\n            hotChatJsonBytes += bytes;\n        }\n    },\n    fallbackParseJsonl: (p) => getChatData(p),\n});`],
                    [invAnchor, (t) => `${t}\n    _v9Prewarm.invalidate(chatFilePath);`],
                    [sendFnAnchor, () => `async function _stSendChatJsonBufFast(req, res, buf, chatFilePath = null) {\n    res.setHeader('Content-Type', 'application/json; charset=utf-8');\n    const ip = req.socket?.remoteAddress || '';\n    const isLoopback = !req.headers['x-forwarded-for'] && (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1');\n    if (isLoopback) {\n        res.statusCode = 200;\n        res.setHeader('Content-Length', buf.length);\n        return res.end(buf);\n    }\n    const enc = String(req.headers['accept-encoding'] || '').toLowerCase();\n    if (chatFilePath && enc.includes('zstd')) {\n        try {\n            const st = fs.statSync(chatFilePath);\n            const zBuf = await _v9Prewarm.getOrBuildLanZstdBufAsync(chatFilePath, st.mtimeMs, st.size, buf);\n            if (zBuf) {\n                res.statusCode = 200;\n                res.setHeader('Content-Encoding', 'zstd');\n                res.setHeader('Vary', 'Accept-Encoding');\n                res.setHeader('Content-Length', zBuf.length);\n                return res.end(zBuf);\n            }\n        } catch {}\n    }\n    return res.send(buf);\n}`],
                    [sendCallAnchor, () => '    return await _stSendChatJsonBufFast(request, response, _cachedChatBuf, chatFilePath);'],
                    [routeAnchor, (t) => `${t}\n    prewarmChatAsync: _v9Prewarm.prewarmChatAsync,`],
                ]);
                if (!out) return { status: 'incompatible' };
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v9_wave3_final', 'src/endpoints/chats.js', rChatsV9W3, 'hook src/endpoints/chats.js (A5-v9)', appliedParts, failedParts);

            // C. Hook src/endpoints/presets.js (B4-v9 ETag header + /st-v9-etags)
            const presetsEpAbs = path.join(stPath, 'src/endpoints/presets.js');
            const rPresetsV9 = await patchJsFile(backup, presetsEpAbs, (src) => {
                if (isCoreHookApplied('patch_v9_wave3_final', 'src/endpoints/presets.js', src)) return { status: 'already_applied' };
                const sendAnchor = '        return _stSendPresetBufFast(request, response, rawBuf);';
                const statAnchor = '        const st = fs.statSync(fullpath);';
                const endAnchor = "        console.error('Failed to read OpenAI preset:', name, err);\n        return response.sendStatus(500);\n    }\n});";
                if (!src.includes(sendAnchor) || !src.includes(statAnchor) || !src.includes(endAnchor)) {
                    return { status: 'incompatible' };
                }
                let out = src;
                out = out.replace(statAnchor, () => `${statAnchor}\n        response.setHeader('X-ST-Preset-ETag', \`\${st.size}-\${Math.trunc(st.mtimeMs)}\`);`);
                out = out.replace(endAnchor, () => `${endAnchor}\n\nrouter.post('/st-v9-etags', function (request, response) {\n    try {\n        const oaiDir = request.user?.directories?.openAI_Settings;\n        if (!oaiDir || !fs.existsSync(oaiDir)) return response.json({ ok: true, etags: {} });\n        const etags = {};\n        for (const e of fs.readdirSync(oaiDir, { withFileTypes: true })) {\n            if (!e.isFile() || !e.name.toLowerCase().endsWith('.json')) continue;\n            try {\n                const st = fs.statSync(path.join(oaiDir, e.name));\n                etags[path.parse(e.name).name] = \`\${st.size}-\${Math.trunc(st.mtimeMs)}\`;\n            } catch {}\n        }\n        return response.json({ ok: true, etags });\n    } catch (err) {\n        return response.status(500).json({ ok: false, error: err?.message || 'ETag scan failed' });\n    }\n});`);
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v9_wave3_final', 'src/endpoints/presets.js', rPresetsV9, 'hook src/endpoints/presets.js (B4-v9)', appliedParts, failedParts);

            // D. Hook public/scripts/openai.js (B4-v9 IndexedDB Warm Mirror)
            const oaiCliAbs = path.join(stPath, 'public/scripts/openai.js');
            const rOaiV9 = await patchJsFile(backup, oaiCliAbs, (src) => {
                if (isCoreHookApplied('patch_v9_wave3_final', 'public/scripts/openai.js', src)) return { status: 'already_applied' };
                const impAnchor = "import { Fuse, DOMPurify } from '../lib.js';";
                const hydAnchor = '            if (!presetName) return {};\n            try {';
                const parsedAnchor = '                    _lazyBacking[idx] = parsed;\n                    return parsed;';
                const endLoadAnchor = "    $('#chat_completion_source').trigger('change');\n}";
                const saveInvAnchor = '        if (Object.keys(openai_setting_names).includes(data.name)) {';
                const delInvAnchor = "    if (!response.ok) {\n        toastr.warning(t`Preset was not deleted from server`);";
                if (
                    !src.includes(impAnchor) ||
                    !src.includes(hydAnchor) ||
                    !src.includes(parsedAnchor) ||
                    !src.includes(endLoadAnchor) ||
                    !src.includes(saveInvAnchor) ||
                    !src.includes(delInvAnchor)
                ) {
                    return { status: 'incompatible' };
                }
                let out = src;
                out = out.replace(impAnchor, () => `${impAnchor}\nimport { installV9PresetMirror } from './st-v9-preset-mirror.js';\nconst _v9PresetMirror = installV9PresetMirror();`);
                out = out.replace(hydAnchor, () => `            if (!presetName) return {};\n            const _v9Hit = _v9PresetMirror.getSync(presetName);\n            if (_v9Hit) {\n                _lazyBacking[idx] = _v9Hit;\n                return _v9Hit;\n            }\n            try {`);
                out = out.replace(parsedAnchor, () => `                    _lazyBacking[idx] = parsed;\n                    _v9PresetMirror.put(presetName, xhr.getResponseHeader('X-ST-Preset-ETag') || '', parsed);\n                    return parsed;`);
                out = out.replace(endLoadAnchor, () => `    $('#chat_completion_source').trigger('change');\n    setTimeout(() => { _v9PresetMirror.warmFromServer(getRequestHeaders); }, 350);\n}`);
                out = out.replaceAll(saveInvAnchor, () => `        _v9PresetMirror.invalidate(data.name);\n        if (Object.keys(openai_setting_names).includes(data.name)) {`);
                out = out.replace(delInvAnchor, () => `    _v9PresetMirror.invalidate(nameToDelete);\n    if (!response.ok) {\n        toastr.warning(t\`Preset was not deleted from server\`);`);
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v9_wave3_final', 'public/scripts/openai.js', rOaiV9, 'hook public/scripts/openai.js (B4-v9)', appliedParts, failedParts);

            // E. Hook public/script.js (A4-v9 Virtual Character List + A6-v9 Prompt Memoization + Import Focus)
            const scriptCliAbs = path.join(stPath, 'public/script.js');
            const rScriptV9W3 = await patchJsFile(backup, scriptCliAbs, (src) => {
                const unblockAnchor = `function unblockGeneration(type) {\n    // Don't unblock if a parallel stream is still running\n    if (type === 'quiet' && streamingProcessor && !streamingProcessor.isFinished) {\n        return;\n    }\n\n    is_send_press = false;\n    activateSendButtons();\n    setGenerationProgress(0);\n    flushEphemeralStoppingStrings();\n    flushWIInjections();\n}`;
                const quietDeactAnchor = `    if (!dryRun) {\n        deactivateSendButtons();\n    }`;
                if (isCoreHookApplied('patch_v9_wave3_final', 'public/script.js', src)) {
                    return { status: 'already_applied' };
                }
                const hasCoreHooks = src.includes('createCharListVirtualController(') && src.includes('memoizePromptRegexTurn(');
                const hasImportFocusHook = src.includes('_v9CharVirt.scrollToAvatar(') && src.includes('_v9CharVirt.scrollToGroupId(');
                const hasMvuStopGuard = src.includes('_stKeepStopBtnForActiveExtGen');
                const canPatchMvuStop = src.includes(unblockAnchor);
                const hasFastCharSearch = !src.includes('function initCharacterSearch()') || src.includes('_stFastCharSearchV1149');

                const impAnchor = src.includes("import { installV9LazyDom } from './scripts/st-v9-closed-dom.js';")
                    ? "import { installV9LazyDom } from './scripts/st-v9-closed-dom.js';"
                    : "import { installV9LazyDom } from './scripts/st-v9-lazy-dom.js';";
                const regexImpAnchor = "import { getRegexedString, regex_placement } from './scripts/extensions/regex/engine.js';";
                const charBlockAnchor = `            // [ST-LagFix v6.0.0] _stCharFragV6
            let displayCount = 0;
            const _stCharFrag = document.createDocumentFragment();
            for (const i of data) {
                let _stBlock = null;
                switch (i.type) {
                    case 'character':
                        _stBlock = getCharacterBlock(i.item, i.id);
                        displayCount++;
                        break;
                    case 'group':
                        _stBlock = getGroupBlock(i.item);
                        displayCount++;
                        break;
                    case 'tag':
                        _stBlock = getTagBlock(i.item, i.entities, i.hidden, i.isUseless);
                        break;
                }
                if (_stBlock) {
                    if (_stBlock instanceof Node) _stCharFrag.appendChild(_stBlock);
                    else if (typeof _stBlock.length === 'number') {
                        for (let _k = 0; _k < _stBlock.length; _k++) {
                            if (_stBlock[_k] instanceof Node) _stCharFrag.appendChild(_stBlock[_k]);
                        }
                    }
                }
            }
            const _stListEl = $(listId)[0];
            if (_stListEl && _stCharFrag.childNodes.length) _stListEl.appendChild(_stCharFrag);

            const hidden = (characters.length + groups.length) - displayCount;
            if (hidden > 0 && entitiesFilter.hasAnyFilter()) {
                const hiddenBlock = await getHiddenBlock(hidden);
                $(listId).append(hiddenBlock);
            }`;
                const promptRegexAnchor = '        let regexedMessage = getRegexedString(message, regexType, options);';
                const chatChangedAnchor = '        await eventSource.emit(event_types.CHAT_CHANGED, getCurrentChatId());';

                const charImportAnchor = `                $('#rm_print_characters_pagination').pagination('go', page);

                waitUntilCondition(() => document.querySelector(selector) !== null).then(() => {
                    const element = $(selector).parent();

                    if (element.length === 0) {
                        console.log(\`Could not find element for character \${charId}\`);
                        return;
                    }

                    const scrollOffset = element.offset().top - element.parent().offset().top;
                    element.parent().scrollTop(scrollOffset);
                    flashHighlight(element, 5000);
                });`;
                const groupCreateAnchor = `            $('#rm_print_characters_pagination').pagination('go', page);
            const selector = \`#rm_print_characters_block [grid="\${charId}"]\`;
            try {
                waitUntilCondition(() => document.querySelector(selector) !== null).then(() => {
                    const element = $(selector);
                    const scrollOffset = element.offset().top - element.parent().offset().top;
                    element.parent().scrollTop(scrollOffset);
                    flashHighlight(element, 5000);
                });`;

                if (!hasCoreHooks && (
                    !src.includes(impAnchor) ||
                    !src.includes(regexImpAnchor) ||
                    !src.includes(charBlockAnchor) ||
                    !src.includes(promptRegexAnchor) ||
                    !src.includes(chatChangedAnchor)
                )) {
                    return { status: 'incompatible' };
                }
                if (!hasImportFocusHook && (!src.includes(charImportAnchor) || !src.includes(groupCreateAnchor))) {
                    return { status: 'incompatible' };
                }

                let out = src;
                if (!hasCoreHooks) {
                    out = out.replace(impAnchor, () => `${impAnchor}\nimport { createCharListVirtualController } from './scripts/st-v9-charlist-virtual.js';\nimport { memoizePromptRegexTurn, clearPromptTurnMemo } from './scripts/st-v9-prompt-memo.js';\nconst _v9CharVirt = createCharListVirtualController({ threshold: 24 });`);
                    out = out.replace(regexImpAnchor, () => "import { getRegexedString, getRegexScripts, regex_placement } from './scripts/extensions/regex/engine.js';");
                    out = out.replace(charBlockAnchor, () => `            // [ST-LagFix v6.0.0] _stCharFragV6 + [ST-LagFix v9.0.0] _v9CharListVirtual
            let displayCount = 0;
            for (let _di = 0; _di < data.length; _di++) {
                if (data[_di]?.type === 'character' || data[_di]?.type === 'group') displayCount++;
            }
            const hidden = (characters.length + groups.length) - displayCount;
            const hiddenBlock = (hidden > 0 && entitiesFilter.hasAnyFilter()) ? await getHiddenBlock(hidden) : null;
            const _v9TailEls = hiddenBlock ? (hiddenBlock instanceof Node ? [hiddenBlock] : Array.from(hiddenBlock)) : [];
            const _stListEl = $(listId)[0];
            if (_stListEl) {
                const _v9LeadEls = Array.from(_stListEl.childNodes);
                _v9CharVirt.mount(_stListEl, data, (i) => {
                    switch (i.type) {
                        case 'character': return getCharacterBlock(i.item, i.id);
                        case 'group': return getGroupBlock(i.item);
                        case 'tag': return getTagBlock(i.item, i.entities, i.hidden, i.isUseless);
                    }
                    return null;
                }, { leadElements: _v9LeadEls, tailElements: _v9TailEls, displayCount });
            }`);
                    out = out.replace(promptRegexAnchor, () => `        let _v9Scripts = null;\n        try { _v9Scripts = getRegexScripts(); } catch {}\n        let regexedMessage = memoizePromptRegexTurn({\n            message,\n            regexType,\n            depth: options.depth,\n            index,\n            totalLen: coreChat.length,\n            scripts: _v9Scripts,\n            charKey: String(characters[this_chid]?.avatar || this_chid || ''),\n            personaKey: String(name1 || ''),\n            computeFn: () => getRegexedString(message, regexType, options),\n        });`);
                    out = out.replace(chatChangedAnchor, () => `        clearPromptTurnMemo();\n${chatChangedAnchor}`);
                }
                if (!hasImportFocusHook) {
                    out = out.replace(charImportAnchor, () => `                $('#rm_print_characters_pagination').pagination('go', page);

                waitUntilCondition(() => {
                    if (_v9CharVirt.isActive()) {
                        const existing = document.querySelector(selector);
                        if (!existing) _v9CharVirt.scrollToAvatar(avatarFileName, { highlightMs: 5000 });
                    }
                    return document.querySelector(selector) !== null;
                }).then(() => {
                    if (_v9CharVirt.isActive()) {
                        _v9CharVirt.scrollToAvatar(avatarFileName, { highlightMs: 5000 });
                    }
                    const element = $(selector).parent();

                    if (element.length === 0) {
                        console.log(\`Could not find element for character \${charId}\`);
                        return;
                    }

                    const scrollOffset = element.parent().scrollTop() + element.offset().top - element.parent().offset().top;
                    element.parent().scrollTop(scrollOffset);
                    flashHighlight(element, 5000);
                });`);
                    out = out.replace(groupCreateAnchor, () => `            $('#rm_print_characters_pagination').pagination('go', page);
            const selector = \`#rm_print_characters_block [grid="\${charId}"]\`;
            try {
                waitUntilCondition(() => {
                    if (_v9CharVirt.isActive()) {
                        const existing = document.querySelector(selector);
                        if (!existing) _v9CharVirt.scrollToGroupId(charId, { highlightMs: 5000 });
                    }
                    return document.querySelector(selector) !== null;
                }).then(() => {
                    if (_v9CharVirt.isActive()) {
                        _v9CharVirt.scrollToGroupId(charId, { highlightMs: 5000 });
                    }
                    const element = $(selector);
                    const scrollOffset = element.parent().scrollTop() + element.offset().top - element.parent().offset().top;
                    element.parent().scrollTop(scrollOffset);
                    flashHighlight(element, 5000);
                });`);
                }
                if (!hasFastCharSearch) {
                    if (out.includes('createCharListVirtualController({ threshold: 48 })')) {
                        out = out.replace(
                            'createCharListVirtualController({ threshold: 48 })',
                            () => 'createCharListVirtualController({ threshold: 24 })',
                        );
                    }
                    const printSigRe = /export async function printCharacters\(fullRefresh = false\) \{\r?\n/;
                    const tagBlockRe = /    \/\/ We are actually always reprinting filters, as it "doesn't hurt", and this way they are always up to date\r?\n    printTagFilters\(tag_filter_type\.character\);\r?\n    printTagFilters\(tag_filter_type\.group_members_list\);\r?\n    printTagFilters\(tag_filter_type\.group_candidates_list\);\r?\n\r?\n    \/\/ We are also always reprinting the lists on character\/group edit window, as these ones doesn't get updated otherwise\r?\n    applyTagsOnCharacterSelect\(\);\r?\n    applyTagsOnGroupSelect\(\);/;
                    const tailCallsRe = /    favsToHotswap\(\);\r?\n    updatePersonaConnectionsAvatarList\(\);/;
                    const initSearchDebRe = /    const debouncedCharacterSearch = debounce\(\(searchQuery\) => \{\r?\n        entitiesFilter\.setFilterData\(FILTER_TYPES\.SEARCH, searchQuery\);\r?\n    \}\);/;

                    if (printSigRe.test(out) && tagBlockRe.test(out) && tailCallsRe.test(out) && initSearchDebRe.test(out)) {
                        out = out.replace(
                            printSigRe,
                            () => 'let _stCharSearchOnly = false;\nexport async function printCharacters(fullRefresh = false) {\n    const _stSearchOnly = _stCharSearchOnly;\n    _stCharSearchOnly = false;\n',
                        );
                        out = out.replace(tagBlockRe, () => `    if (!_stSearchOnly) {
        printTagFilters(tag_filter_type.character);
        printTagFilters(tag_filter_type.group_members_list);
        printTagFilters(tag_filter_type.group_candidates_list);

        applyTagsOnCharacterSelect();
        applyTagsOnGroupSelect();
    }`);
                        out = out.replace(tailCallsRe, () => `    if (!_stSearchOnly) {
        favsToHotswap();
        updatePersonaConnectionsAvatarList();
    }`);
                        out = out.replace(initSearchDebRe, () => `    const debouncedCharacterSearch = debounce((searchQuery) => {
        /* _stFastCharSearchV1149 */
        const prevSearch = entitiesFilter.getFilterData(FILTER_TYPES.SEARCH);
        if (prevSearch === searchQuery) return;
        entitiesFilter.setFilterData(FILTER_TYPES.SEARCH, searchQuery, true);
        _stCharSearchOnly = true;
        Promise.resolve(printCharacters(false)).finally(() => { _stCharSearchOnly = false; });
    }, 140);`);
                    }
                }
                if (!hasMvuStopGuard && canPatchMvuStop) {
                    if (out.includes(quietDeactAnchor) && !out.includes('_stActiveQuietGens++')) {
                        out = out.replace(quietDeactAnchor, () => `    if (!dryRun) {\n        if (type === 'quiet') _stActiveQuietGens++;\n        deactivateSendButtons();\n    }`);
                    }
                    out = out.replace(unblockAnchor, () => `let _stActiveQuietGens = 0;
function unblockGeneration(type) {
    if (type === 'quiet') {
        _stActiveQuietGens = Math.max(0, _stActiveQuietGens - 1);
        if (streamingProcessor && !streamingProcessor.isFinished) {
            return;
        }
    }
    // _stKeepStopBtnForActiveExtGen
    const _stExtGenBusy = (typeof window !== 'undefined' && typeof window.__ST_HAS_ACTIVE_TH_GEN__ === 'function' && window.__ST_HAS_ACTIVE_TH_GEN__())
        || (type !== 'quiet' && _stActiveQuietGens > 0);
    if (_stExtGenBusy) {
        is_send_press = false;
        showStopButton();
        document.body.dataset.generating = 'true';
        setGenerationProgress(0);
        flushEphemeralStoppingStrings();
        flushWIInjections();
        return;
    }

    is_send_press = false;
    activateSendButtons();
    setGenerationProgress(0);
    flushEphemeralStoppingStrings();
    flushWIInjections();
}`);
                }
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_v9_wave3_final', 'public/script.js', rScriptV9W3, 'hook public/script.js (A4-v9+A6-v9)', appliedParts, failedParts);
        }

        if (failedParts.length > 0) {
            results.push({ id: 'patch_v9_wave3_final', status: 'failed', message: failedParts.join('; ') });
        } else if (appliedParts.length > 0) {
            results.push({ id: 'patch_v9_wave3_final', status: 'applied', message: `Đã bật v9.0.0 Đợt 9.3 Final (${appliedParts.join(', ')}).` });
        } else {
            results.push({ id: 'patch_v9_wave3_final', status: 'skipped', message: 'Các Sidecar v9.0.0 Đợt 9.3 Final đã được bật sẵn.' });
        }
    }

    // =========================================================================
    // 15i. Core Patch v10.0.0: Zero-Core-Edit Server Plugin + Node Preload + Telemetry
    // =========================================================================
    if (selected.has('patch_v10_server_plugin')) {
        const appliedParts = [];
        const failedParts = [];

        const pluginDeploy = await deployTemplateSidecars(stPath, backup, CORE_PATCH_SIDECARS.patch_v10_server_plugin);
        if (pluginDeploy.appliedLabels.length > 0) appliedParts.push(...pluginDeploy.appliedLabels);
        if (pluginDeploy.failedReasons.length > 0) failedParts.push(...pluginDeploy.failedReasons);

        if (fs.existsSync(configPath)) {
            try {
                const rawCfg = fs.readFileSync(configPath, 'utf8');
                const upd = updateConfigYamlText(rawCfg, { enableServerPlugins: true });
                if (upd.changes.length > 0) {
                    backup.backupFile(configPath);
                    writeFileAtomic(configPath, upd.content);
                    appliedParts.push('config.yaml (' + upd.changes.join(', ') + ')');
                }
            } catch (err) {
                failedParts.push('config.yaml: ' + err.message);
            }
        }

        if (failedParts.length > 0) {
            results.push({ id: 'patch_v10_server_plugin', status: 'failed', message: failedParts.join('; ') });
        } else if (appliedParts.length > 0) {
            results.push({ id: 'patch_v10_server_plugin', status: 'applied', message: 'Đã bật Plugin Server v10.0.0 & Preload (' + appliedParts.join(', ') + ').' });
        } else {
            results.push({ id: 'patch_v10_server_plugin', status: 'skipped', message: 'Plugin Server v10.0.0 & Preload đã được bật sẵn.' });
        }
    }

}

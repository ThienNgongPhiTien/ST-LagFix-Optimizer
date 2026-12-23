// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { deployTemplateSidecars, patchJsFile, writeFileAtomic } from '../patch-primitives.mjs';
import { CORE_PATCH_SIDECARS, isCoreHookApplied } from '../core-patch-specs.mjs';
import { updateConfigYamlText } from './config-and-settings.mjs';
import { applyAnchorReplacements } from './wave-http-boot-patch.mjs';
import { findFunctionBlock } from '../structural-patcher.mjs';

/**
 * Extracts a balanced `fnName(...)` call expression following `await` inside a function body.
 * @param {string} bodyText
 * @param {string} fnName
 * @returns {string | null}
 */
function extractBalancedAwaitCall(bodyText, fnName) {
    const match = bodyText.match(new RegExp(`\\bawait\\s+(${fnName}\\s*\\()`));
    if (!match || match.index === undefined) return null;
    const callStart = bodyText.indexOf(match[1], match.index);
    const openParen = bodyText.indexOf('(', callStart);
    if (openParen === -1) return null;
    let depth = 0;
    let quote = '';
    for (let i = openParen; i < bodyText.length; i++) {
        const ch = bodyText[i];
        if (quote) {
            if (ch === '\\') { i++; continue; }
            if (ch === quote) quote = '';
            continue;
        }
        if (ch === '\'' || ch === '"' || ch === '`') {
            quote = ch;
            continue;
        }
        if (ch === '(') depth++;
        else if (ch === ')') {
            depth--;
            if (depth === 0) {
                return bodyText.slice(callStart, i + 1);
            }
        }
    }
    return null;
}

/**
 * Patches `pingServer()` in `public/script.js` with a 6000 ms same-origin HTTP 200 short-circuit
 * that resets immediately on network error, non-200 status, or `visibilitychange`.
 * @param {string} src
 * @returns {{ status: 'applied' | 'already_applied' | 'incompatible', content: string }}
 */
export function applySmartPingPatch(src) {
    if (typeof src !== 'string' || !src) {
        return { status: 'incompatible', content: String(src || '') };
    }
    if (src.includes('_stSmartPingV13')) {
        return { status: 'already_applied', content: src };
    }
    const fn = findFunctionBlock(src, 'pingServer');
    if (!fn || !fn.bodyText.includes('fetch(')) {
        return { status: 'incompatible', content: src };
    }
    const extractedFetch = extractBalancedAwaitCall(fn.bodyText, 'fetch');
    const fetchExpr = extractedFetch
        || "fetch('api/ping', { method: 'POST', headers: getRequestHeaders({ omitContentType: true }) })";
    const exportPrefix = fn.isExported ? 'export ' : '';
    const eol = src.includes('\r\n') ? '\r\n' : '\n';

    const replacement = [
        'const _ST_PING_TTL_MS = 6000;',
        'let _stLastServerOkAt = 0;',
        'const _stPingVisDocs = new WeakSet();',
        'const _stResetPingState = () => { _stLastServerOkAt = 0; };',
        'const _stIsSameOriginStUrl = (rawInput) => {',
        '    try {',
        "        const u = typeof rawInput === 'string'",
        '            ? rawInput',
        "            : ((typeof URL !== 'undefined' && rawInput instanceof URL) || Object.prototype.toString.call(rawInput) === '[object URL]')",
        '                ? rawInput.href',
        "                : (rawInput && typeof rawInput === 'object' && 'url' in rawInput ? String(rawInput.url || '') : '');",
        '        if (!u) return false;',
        "        if (typeof location !== 'undefined' && location?.origin) {",
        '            const parsed = new URL(u, location.origin);',
        "            return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.origin === location.origin;",
        '        }',
        '        const trimmed = u.trim();',
        "        return !trimmed.startsWith('//') && (trimmed.startsWith('/') || !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed));",
        '    } catch {',
        '        return false;',
        '    }',
        '};',
        'const _stEnsurePingHooks = () => {',
        "    if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function' && !_stPingVisDocs.has(document)) {",
        '        _stPingVisDocs.add(document);',
        "        document.addEventListener('visibilitychange', _stResetPingState);",
        '    }',
        '    const curFetch = globalThis.fetch;',
        "    if (typeof curFetch === 'function' && !/** @type {any} */ (curFetch)._stPingFetchV13) {",
        '        const _wrappedFetch = async function _stPingTrackedFetch(input, init) {',
        '            const isSt = _stIsSameOriginStUrl(input);',
        '            try {',
        '                const res = await curFetch.call(globalThis, input, init);',
        '                if (isSt) {',
        '                    if (res && res.status === 200) _stLastServerOkAt = Date.now();',
        '                    else _stResetPingState();',
        '                }',
        '                return res;',
        '            } catch (err) {',
        '                if (isSt) _stResetPingState();',
        '                throw err;',
        '            }',
        '        };',
        '        _wrappedFetch._stPingFetchV13 = true;',
        '        try { globalThis.fetch = _wrappedFetch; } catch {}',
        "        if (typeof window !== 'undefined' && window && window !== globalThis) {",
        '            try { window.fetch = _wrappedFetch; } catch {}',
        '        }',
        '    }',
        '};',
        '_stEnsurePingHooks();',
        `${exportPrefix}async function pingServer() {`,
        '    /* _stSmartPingV13 */',
        '    _stEnsurePingHooks();',
        '    if (_stLastServerOkAt > 0 && (Date.now() - _stLastServerOkAt) < _ST_PING_TTL_MS) {',
        '        return true;',
        '    }',
        '    try {',
        `        const result = await ${fetchExpr};`,
        '        if (!result || !result.ok) {',
        '            _stResetPingState();',
        '            return false;',
        '        }',
        '        if (result.status === 200) {',
        '            _stLastServerOkAt = Date.now();',
        '        } else {',
        '            _stResetPingState();',
        '        }',
        '        return true;',
        '    } catch (error) {',
        '        _stResetPingState();',
        "        console.error('Error pinging server', error);",
        '        return false;',
        '    }',
        '}',
    ].join(eol);

    return {
        status: 'applied',
        content: `${src.slice(0, fn.start)}${replacement}${src.slice(fn.end)}`,
    };
}

/**
 * Hoists `getRegexScripts()` out of `coreChat.map()` in `public/script.js` so it runs once per `Generate()`.
 * @param {string} src
 * @returns {{ status: 'applied' | 'already_applied' | 'incompatible', content: string }}
 */
export function applyHoistRegexScriptsPatch(src) {
    if (typeof src !== 'string' || !src) {
        return { status: 'incompatible', content: String(src || '') };
    }
    if (src.includes('_stHoistRegexScriptsV13')) {
        return { status: 'already_applied', content: src };
    }
    const coreChatMapRe = /^([ \t]*)(coreChat\s*=\s*await\s+Promise\.all\(coreChat\.map\()/m;
    const mapMatch = src.match(coreChatMapRe);
    if (!mapMatch) {
        return { status: 'incompatible', content: src };
    }

    const v9LoopRe = /[ \t]*let _v9Scripts = null;\r?\n[ \t]*try \{ _v9Scripts = getRegexScripts\(\); \} catch \{\}\r?\n[ \t]*let regexedMessage = memoizePromptRegexTurn\(\{[\s\S]*?computeFn:\s*\(\)\s*=>\s*getRegexedString\(message, regexType, options\),\r?\n[ \t]*\}\);/;
    const vanillaLoopAnchor = '        let regexedMessage = getRegexedString(message, regexType, options);';
    const hasV9Loop = v9LoopRe.test(src);
    const hasVanillaLoop = src.includes(vanillaLoopAnchor);
    if (!hasV9Loop && !hasVanillaLoop) {
        return { status: 'incompatible', content: src };
    }

    const eol = src.includes('\r\n') ? '\r\n' : '\n';
    let out = src;
    const vanillaRegexImp = "import { getRegexedString, regex_placement } from './scripts/extensions/regex/engine.js';";
    if (out.includes(vanillaRegexImp)) {
        out = out.replace(
            vanillaRegexImp,
            () => "import { getRegexedString, getRegexScripts, regex_placement } from './scripts/extensions/regex/engine.js';",
        );
    }

    const indent = mapMatch[1];
    const hoistHeader = [
        `${indent}/* _stHoistRegexScriptsV13 */`,
        `${indent}let _v13RegexScripts = null;`,
        `${indent}try {`,
        `${indent}    const _v13RawScripts = getRegexScripts();`,
        `${indent}    _v13RegexScripts = Array.isArray(_v13RawScripts) ? _v13RawScripts.filter((s) => s && !s.disabled && !s.markdownOnly) : null;`,
        `${indent}} catch {}`,
        `${indent}const _v13CharKey = String(characters[this_chid]?.avatar || this_chid || '');`,
        `${indent}const _v13PersonaKey = String(name1 || '');`,
    ].join(eol);
    out = out.replace(coreChatMapRe, (_m, ind, tail) => `${hoistHeader}${eol}${ind}${tail}`);

    const hoistedMemoCall = [
        '        let regexedMessage = memoizePromptRegexTurn({',
        '            message,',
        '            regexType,',
        '            depth: options.depth,',
        '            index,',
        '            totalLen: coreChat.length,',
        '            scripts: _v13RegexScripts,',
        '            charKey: _v13CharKey,',
        '            personaKey: _v13PersonaKey,',
        '            computeFn: () => getRegexedString(message, regexType, options),',
        '        });',
    ].join(eol);
    if (hasV9Loop) {
        out = out.replace(v9LoopRe, () => hoistedMemoCall);
    } else {
        out = out.replace(vanillaLoopAnchor, () => hoistedMemoCall);
    }
    return { status: 'applied', content: out };
}

/**
 * Installs a read-only 450 ms debounced typing pre-warmer on `#send_textarea` in `public/script.js`.
 * @param {string} src
 * @returns {{ status: 'applied' | 'already_applied' | 'incompatible', content: string }}
 */
export function applyTypingPrewarmPatch(src) {
    if (typeof src !== 'string' || !src) {
        return { status: 'incompatible', content: String(src || '') };
    }
    if (src.includes('_stTypingPrewarmV13')) {
        return { status: 'already_applied', content: src };
    }
    const readyRe = /^([ \t]*)(await\s+eventSource\.emit\(event_types\.APP_READY\);)/m;
    const readyMatch = src.match(readyRe);
    if (!readyMatch) {
        return { status: 'incompatible', content: src };
    }
    const indent = readyMatch[1];
    const eol = src.includes('\r\n') ? '\r\n' : '\n';
    const block = [
        `${indent}const _stInstallTypingPrewarmV13 = () => {`,
        `${indent}    /* _stTypingPrewarmV13 */`,
        `${indent}    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;`,
        `${indent}    if (globalThis.__ST_V13_TYPING_PREWARM_BOUND__) return;`,
        `${indent}    globalThis.__ST_V13_TYPING_PREWARM_BOUND__ = true;`,
        `${indent}    let _stTypingTimer = null;`,
        `${indent}    let _stLastWarmedWiSig = '';`,
        `${indent}    let _stLastWarmedDraftSig = '';`,
        `${indent}    let _stLastWarmedMsgSig = '';`,
        `${indent}    let _stLastWarmedPresetSig = '';`,
        `${indent}    const _stRunTypingPrewarm = () => {`,
        `${indent}        _stTypingTimer = null;`,
        `${indent}        if (globalThis.__ST_V13_DISABLE_TYPING_PREWARM__ === true) return;`,
        `${indent}        if ((typeof is_send_press !== 'undefined' && is_send_press) || globalThis.__ST_STREAM_ACTIVE__ === true) return;`,
        `${indent}        const ta = document.getElementById('send_textarea');`,
        `${indent}        const draft = typeof /** @type {any} */ (ta)?.value === 'string' ? /** @type {any} */ (ta).value : '';`,
        `${indent}        if (!draft.trim()) return;`,
        `${indent}        try {`,
        `${indent}            const cw = globalThis.__ST_V12_COMPUTE_WORKER__;`,
        `${indent}            if (cw && typeof cw.prewarmWorldInfoBundles === 'function') {`,
        `${indent}                const charObj = (typeof characters !== 'undefined' && typeof this_chid !== 'undefined') ? characters?.[this_chid] : null;`,
        `${indent}                const selWi = (typeof world_info !== 'undefined' && Array.isArray(world_info?.globalSelect)) ? world_info.globalSelect : [];`,
        `${indent}                const indexKey = \`typing:\${charObj?.avatar || ''}|\${selWi.join(',')}\`;`,
        `${indent}                const rawBookEntries = charObj?.data?.character_book?.entries;`,
        `${indent}                const entryList = Array.isArray(rawBookEntries)`,
        `${indent}                    ? rawBookEntries`,
        `${indent}                    : (rawBookEntries && typeof rawBookEntries === 'object' ? Object.values(rawBookEntries) : []);`,
        `${indent}                const keywords = [];`,
        `${indent}                const maxEntries = Math.min(entryList.length, 512);`,
        `${indent}                for (let ei = 0; ei < maxEntries; ei++) {`,
        `${indent}                    const ent = entryList[ei];`,
        `${indent}                    if (!ent || ent.disable === true || ent.enabled === false) continue;`,
        `${indent}                    const keys = Array.isArray(ent.key) ? ent.key : (Array.isArray(ent.keys) ? ent.keys : []);`,
        `${indent}                    for (let ki = 0; ki < keys.length; ki++) {`,
        `${indent}                        const k = keys[ki];`,
        `${indent}                        if (typeof k === 'string' && k.length > 0) {`,
        `${indent}                            keywords.push({ key: k.toLowerCase(), eIdx: ei, isSec: false });`,
        `${indent}                        }`,
        `${indent}                    }`,
        `${indent}                }`,
        `${indent}                if (keywords.length > 0) {`,
        `${indent}                    const wiSig = \`\${indexKey}|\${maxEntries}|\${keywords.length}|\${keywords[0].key}|\${keywords[keywords.length - 1].key}\`;`,
        `${indent}                    if (wiSig !== _stLastWarmedWiSig) {`,
        `${indent}                        _stLastWarmedWiSig = wiSig;`,
        `${indent}                        void Promise.resolve(cw.prewarmWorldInfoBundles(indexKey, maxEntries, keywords, [{ id: 'typing', text: draft }])).catch(() => {});`,
        `${indent}                    }`,
        `${indent}                }`,
        `${indent}            }`,
        `${indent}        } catch {}`,
        `${indent}        try {`,
        `${indent}            if (typeof getTokenCountAsync === 'function') {`,
        `${indent}                const draftSig = \`\${typeof main_api !== 'undefined' ? main_api : ''}|\${draft.length}|\${draft.slice(0, 64)}\`;`,
        `${indent}                if (draftSig !== _stLastWarmedDraftSig) {`,
        `${indent}                    _stLastWarmedDraftSig = draftSig;`,
        `${indent}                    void Promise.resolve(getTokenCountAsync(draft)).catch(() => {});`,
        `${indent}                }`,
        `${indent}                const chatArr = (typeof chat !== 'undefined' && Array.isArray(chat)) ? chat : null;`,
        `${indent}                const lastMes = chatArr && chatArr.length > 0 ? chatArr[chatArr.length - 1]?.mes : '';`,
        `${indent}                if (typeof lastMes === 'string' && lastMes.length > 0) {`,
        `${indent}                    const msgSig = \`\${chatArr.length - 1}|\${lastMes.length}\`;`,
        `${indent}                    if (msgSig !== _stLastWarmedMsgSig) {`,
        `${indent}                        _stLastWarmedMsgSig = msgSig;`,
        `${indent}                        void Promise.resolve(getTokenCountAsync(lastMes)).catch(() => {});`,
        `${indent}                    }`,
        `${indent}                }`,
        `${indent}                const oaiPrompts = (typeof oai_settings !== 'undefined' && Array.isArray(oai_settings?.prompts)) ? oai_settings.prompts : null;`,
        `${indent}                if (oaiPrompts && oaiPrompts.length > 0) {`,
        `${indent}                    let presetSample = '';`,
        `${indent}                    for (let pi = 0; pi < oaiPrompts.length; pi++) {`,
        `${indent}                        const p = oaiPrompts[pi];`,
        `${indent}                        if (p && p.enabled !== false && typeof p.content === 'string' && p.content.length > 0) {`,
        `${indent}                            presetSample = p.content;`,
        `${indent}                            break;`,
        `${indent}                        }`,
        `${indent}                    }`,
        `${indent}                    if (presetSample) {`,
        `${indent}                        const presetSig = \`\${oai_settings?.preset_settings_openai || ''}|\${presetSample.length}\`;`,
        `${indent}                        if (presetSig !== _stLastWarmedPresetSig) {`,
        `${indent}                            _stLastWarmedPresetSig = presetSig;`,
        `${indent}                            void Promise.resolve(getTokenCountAsync(presetSample)).catch(() => {});`,
        `${indent}                        }`,
        `${indent}                    }`,
        `${indent}                }`,
        `${indent}            }`,
        `${indent}        } catch {}`,
        `${indent}    };`,
        `${indent}    document.addEventListener('input', (ev) => {`,
        `${indent}        const target = /** @type {any} */ (ev)?.target;`,
        `${indent}        if (!target || target.id !== 'send_textarea') return;`,
        `${indent}        if (globalThis.__ST_V13_DISABLE_TYPING_PREWARM__ === true) return;`,
        `${indent}        if (_stTypingTimer) clearTimeout(_stTypingTimer);`,
        `${indent}        _stTypingTimer = setTimeout(_stRunTypingPrewarm, 450);`,
        `${indent}    }, { passive: true });`,
        `${indent}};`,
        `${indent}_stInstallTypingPrewarmV13();`,
    ].join(eol);

    return {
        status: 'applied',
        content: src.replace(readyRe, (_m, ind, tail) => `${block}${eol}${ind}${tail}`),
    };
}

/**
 * Applies Wave 9 & Wave 10 patches (var firewall, CDN cache, fetch shield, virtualization, server plugin).
 * @param {{
 *   stPath: string,
 *   configPath: string,
 *   selected: Set<string>,
 *   backup: import('../patch-primitives.mjs').BackupSession,
 *   results: import('../patcher.mjs').PatchOutcome[],
 *   incompatibleFiles?: import('../patcher.mjs').IncompatibleHookInfo[],
 *   recordHookOutcome: (checkId: string, relPath: string, resObj: { changed: boolean, status: string, reason?: string }, label: string, appliedParts: string[], failedParts: string[]) => void,
 * }} ctx
 * @returns {Promise<void>}
 */
export async function applyWave9And10Patches(ctx) {
    const { stPath, configPath, selected, backup, results, incompatibleFiles, recordHookOutcome } = ctx;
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
                out = out.replace(setupAnchor, () => `${setupAnchor}\nregisterV9CdnCacheRoutes(app, { serverDirectory, dataRoot: globalThis.DATA_ROOT || path.join(serverDirectory, 'data') });`);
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
                const getChatFinallyAnchorAlt = '    }\n finally {\n        _stIsChatLoading = false;\n    }';
                const matchedFinallyAnchor = src.includes(getChatFinallyAnchor)
                    ? getChatFinallyAnchor
                    : (src.includes(getChatFinallyAnchorAlt) ? getChatFinallyAnchorAlt : null);

                const getChatDeclV120 = 'export async function getChat() {\n    // An open that was overtaken before its load started must not make the newer load look out of date.\n    if (selected_group || this_chid === undefined) {\n        return;\n    }\n    const isOutdated = startChatLoad();\n    const characterId = this_chid;\n    // A load that is answered after the user opened another chat must not fill that chat.\n    const isStale = () => isOutdated() || selected_group || this_chid !== characterId;\n\n    let data;\n    try {';
                const getChatCatchV120 = "    } catch (error) {\n        if (isStale()) {\n            console.warn('Ignored an error from a chat load that is out of date:', error);\n            return;\n        }\n        return await reloadAfterChatLoadError(error);\n    }";

                if (
                    src.includes(impAnchor) &&
                    src.includes(getChatDeclV120) &&
                    src.includes(getChatFetchAnchor) &&
                    src.includes(getChatCatchV120)
                ) {
                    let out = src;
                    out = out.replace(impAnchor, () => `${impAnchor}\nimport { installV9FetchShield } from './scripts/st-v9-fetch-shield.js';\nimport { createChatSwitchGuard } from './scripts/st-v9-switch-guard.js';\ninstallV9FetchShield();`);
                    out = out.replace(getChatDeclV120, () => `const _v9SwitchGuard = createChatSwitchGuard();\nexport async function getChat() {\n    if (selected_group || this_chid === undefined) {\n        return;\n    }\n    const isOutdated = startChatLoad();\n    const characterId = this_chid;\n    const isStale = () => isOutdated() || selected_group || this_chid !== characterId;\n    const _v9Load = _v9SwitchGuard.beginLoad();\n\n    let data;\n    try {`);
                    out = out.replace(getChatFetchAnchor, () => `${getChatFetchAnchor}\n            signal: _v9Load.signal,`);
                    out = out.replace(getChatCatchV120, () => `    } catch (error) {\n        if (error?.name === 'AbortError' || isStale() || !_v9SwitchGuard.isCurrent(_v9Load.gen)) {\n            console.warn('Ignored an error from a chat load that is out of date:', error);\n            return;\n        }\n        return await reloadAfterChatLoadError(error);\n    } finally {\n        _v9SwitchGuard.finishLoad(_v9Load.gen);\n    }`);
                    return { status: 'applied', content: out };
                }

                if (
                    !src.includes(impAnchor) ||
                    !src.includes(getChatDecl) ||
                    !src.includes(getChatFetchAnchor) ||
                    !src.includes(getChatDataCheckAnchor) ||
                    !src.includes(getChatCatchAnchor) ||
                    !matchedFinallyAnchor
                ) {
                    return { status: 'incompatible' };
                }

                let out = src;
                out = out.replace(impAnchor, () => `${impAnchor}\nimport { installV9FetchShield } from './scripts/st-v9-fetch-shield.js';\nimport { createChatSwitchGuard } from './scripts/st-v9-switch-guard.js';\ninstallV9FetchShield();`);
                out = out.replace(getChatDecl, () => `const _v9SwitchGuard = createChatSwitchGuard();\nlet _stIsChatLoading = false;\nexport async function getChat() {\n    const _v9Load = _v9SwitchGuard.beginLoad();\n    _stIsChatLoading = true;\n    try {`);
                out = out.replace(getChatFetchAnchor, () => `${getChatFetchAnchor}\n            signal: _v9Load.signal,`);
                out = out.replace(getChatDataCheckAnchor, () => `        if (!_v9SwitchGuard.isCurrent(_v9Load.gen)) return;\n${getChatDataCheckAnchor}`);
                out = out.replace(getChatCatchAnchor, () => `    } catch (error) {\n        if (error?.name === 'AbortError' || !_v9SwitchGuard.isCurrent(_v9Load.gen)) return;\n        // [ST-LagFix v5.1.0] _stSafeGetChatGuard:`);
                out = out.replace(matchedFinallyAnchor, () => `    } finally {\n        _v9SwitchGuard.finishLoad(_v9Load.gen);\n        if (_v9SwitchGuard.isCurrent(_v9Load.gen)) _stIsChatLoading = false;\n    }`);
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
                const impAnchor = src.includes("import { Fuse, DOMPurify, yaml } from '../lib.js';")
                    ? "import { Fuse, DOMPurify, yaml } from '../lib.js';"
                    : "import { Fuse, DOMPurify } from '../lib.js';";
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
                const unblockAnchorV120 = /function unblockGeneration\(type\) \{\r?\n    \/\/ Don't unblock if a parallel stream is still running, or if a tool of a reply generated this\r?\n    if \(type === 'quiet' && \(isRunningTools \|\| \(streamingProcessor && !streamingProcessor\.isFinished\)\)\) \{\r?\n        return;\r?\n    \}\r?\n\r?\n    is_send_press = false;\r?\n    activateSendButtons\(\);\r?\n    setGenerationProgress\(0\);\r?\n    flushEphemeralStoppingStrings\(\);\r?\n    flushWIInjections\(\);\r?\n\}/;
                const showStopAnchorRe = /function showStopButton\(\) \{\r?\n    \$\('#mes_stop'\)\.css\(\{ 'display': 'flex' \}\);\r?\n\}/;
                const quietDeactAnchorRe = /    if \(!dryRun\) \{\r?\n        deactivateSendButtons\(\);\r?\n    \}/;
                if (isCoreHookApplied('patch_v9_wave3_final', 'public/script.js', src)) {
                    return { status: 'already_applied' };
                }
                const hasCoreHooks = src.includes('createCharListVirtualController(') && src.includes('memoizePromptRegexTurn(');
                const hasImportFocusHook = src.includes('_v9CharVirt.scrollToAvatar(') && src.includes('_v9CharVirt.scrollToGroupId(');
                const hasMvuStopGuard = src.includes('_stKeepStopBtnForActiveExtGen');
                const matchedUnblock = src.includes(unblockAnchor)
                    ? unblockAnchor
                    : (unblockAnchorV120.test(src) ? unblockAnchorV120 : null);
                const hasStopBtnSync = src.includes('_stStopBtnSyncV1201');
                const hasFastCharSearch = !src.includes('function initCharacterSearch()') || src.includes('_stFastCharSearchV1149');
                const hasSmartPing = !src.includes('export async function pingServer()') || src.includes('_stSmartPingV13');
                const hasHoistRegex = !src.includes('coreChat.map(') || src.includes('_stHoistRegexScriptsV13');
                const hasTypingPrewarm = !src.includes('await eventSource.emit(event_types.APP_READY);') || src.includes('_stTypingPrewarmV13');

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
                if (!hasSmartPing) {
                    const pingRes = applySmartPingPatch(out);
                    if (pingRes.status === 'incompatible') {
                        return { status: 'incompatible', reason: 'public/script.js: pingServer() anchor mismatch (_stSmartPingV13)' };
                    }
                    if (pingRes.status === 'applied') out = pingRes.content;
                }
                if (!hasHoistRegex) {
                    const hoistRes = applyHoistRegexScriptsPatch(out);
                    if (hoistRes.status === 'incompatible') {
                        return { status: 'incompatible', reason: 'public/script.js: coreChat.map() anchor mismatch (_stHoistRegexScriptsV13)' };
                    }
                    if (hoistRes.status === 'applied') out = hoistRes.content;
                }
                if (!hasTypingPrewarm) {
                    const prewarmRes = applyTypingPrewarmPatch(out);
                    if (prewarmRes.status === 'incompatible') {
                        return { status: 'incompatible', reason: 'public/script.js: APP_READY anchor mismatch (_stTypingPrewarmV13)' };
                    }
                    if (prewarmRes.status === 'applied') out = prewarmRes.content;
                }
                if (!hasStopBtnSync && showStopAnchorRe.test(out)) {
                    out = out.replace(showStopAnchorRe, () => `function showStopButton() {\n    $('#mes_stop').css({ 'display': 'flex' });\n    /* _stStopBtnSyncV1201 */\n    if (typeof document !== 'undefined' && document.body?.dataset) {\n        document.body.dataset.generating = 'true';\n    }\n}`);
                }
                if (!hasMvuStopGuard && matchedUnblock) {
                    if (quietDeactAnchorRe.test(out) && !out.includes('_stActiveQuietGens++')) {
                        out = out.replace(quietDeactAnchorRe, () => `    if (!dryRun) {\n        if (type === 'quiet') _stActiveQuietGens++;\n        deactivateSendButtons();\n    }`);
                    }
                    out = out.replace(matchedUnblock, () => `let _stActiveQuietGens = 0;
function unblockGeneration(type) {
    if (type === 'quiet') {
        _stActiveQuietGens = Math.max(0, _stActiveQuietGens - 1);
        if ((typeof isRunningTools !== 'undefined' && isRunningTools)
            || (streamingProcessor && !streamingProcessor.isFinished)
            || is_send_press) {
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

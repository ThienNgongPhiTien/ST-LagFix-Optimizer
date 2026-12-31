// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { deployTemplateSidecars, patchJsFile } from '../patch-primitives.mjs';
import { getRuntimeSidecarSpecs, isCoreHookApplied } from '../core-patch-specs.mjs';
import { applyAnchorReplacements, findFunctionBlock, replaceTokenSequence, tokenizeJs } from '../structural-patcher.mjs';

const CHAT_IO_IMPORTS = [
    ['readNdjsonChatResponse', '_stReadNdjsonChatV12'],
    ['estimateChatSaveBytes', '_stEstimateChatSaveBytesV12'],
    ['buildCooperativeNdjsonBlob', '_stBuildCooperativeNdjsonBlobV12'],
    ['enqueueClientChatSave', '_stEnqueueClientChatSave'],
    ['runCoalescedChatSave', '_stRunCoalescedChatSaveV12'],
    ['awaitCoalescedChatSaveIdle', '_stAwaitCoalescedChatSaveIdleV12'],
];

/**
 * @param {string} src
 * @returns {string}
 */
function ensureChatIoImports(src) {
    const needed = CHAT_IO_IMPORTS.filter(([, alias]) => {
        if (!src.includes(alias)) return false;
        if (new RegExp(`(?:function|const|let|var)\\s+${alias}\\b`).test(src)) return false;
        if (new RegExp(`\\bas\\s+${alias}\\b`).test(src)) return false;
        return true;
    });
    if (needed.length === 0) return src;
    const importBlock = [
        'import {',
        ...needed.map(([exp, alias]) => `    ${exp} as ${alias},`),
        "} from './scripts/st-v8-chat-io.js';",
    ].join('\n');
    return `${importBlock}\n${src}`;
}

const SELECT_CHAR_ORDER_OLD = "        if (!is_send_press) {\n            setCharacterId(undefined);\n            setCharacterName('');\n            resetSelectedGroup();\n            await clearChat({ clearData: true });";
const SELECT_CHAR_ORDER_NEW = "        if (!is_send_press) {\n            await clearChat({ clearData: true });\n            setCharacterId(undefined);\n            setCharacterName('');\n            resetSelectedGroup();";
const SELECT_CHAR_ORDER_V120_OLD = "        if (!is_send_press) {\n            const isOpenOutdated = startChatOpen();\n            setCharacterId(undefined);\n            setCharacterName('');\n            resetSelectedGroup();\n            await clearChat({ clearData: true });\n            if (isOpenOutdated()) {\n                return;\n            }";
const SELECT_CHAR_ORDER_V120_NEW = "        if (!is_send_press) {\n            const isOpenOutdated = startChatOpen();\n            await clearChat({ clearData: true });\n            if (isOpenOutdated()) {\n                return;\n            }\n            setCharacterId(undefined);\n            setCharacterName('');\n            resetSelectedGroup();";

const PRE_RESULT_OLD = "        if (!chat_metadata.integrity) {\n            chat_metadata.integrity = uuidv4();\n        }\n        await getChatResult();";
const PRE_RESULT_NEW = "        if (!chat_metadata.integrity) {\n            chat_metadata.integrity = uuidv4();\n        }\n        _stIsChatLoading = false;\n        await getChatResult();";

const SAVE_DISPATCH_V908 = [
    '        if (_stApproxBytes > 64 * 1024 * 1024) {',
    '            result = await _stSendStreamSave();',
    '            if (result.status === 404) {',
    '                result = await _stLegacySave();',
    '            }',
    '        } else {',
    '            try {',
    '                result = await _stLegacySave();',
    '            } catch {',
    '                result = await _stSendStreamSave();',
    '            }',
    '        }',
].join('\n');

const SAVE_DISPATCH_V1095 = [
    '        if (_stApproxBytes >= 12 * 1024 * 1024) {',
    '            result = await _stSendStreamSave();',
    '            if (result && (result.status === 404 || result.status === 499 || result.status >= 500)) {',
    '                try {',
    '                    const _fb = await _stLegacySave();',
    '                    if (_fb && (_fb.ok || _fb.status === 400)) result = _fb;',
    '                } catch {}',
    '            }',
    '        } else {',
    '            try {',
    '                result = await _stLegacySave();',
    '                if (result && (result.status === 413 || result.status >= 500)) {',
    '                    try {',
    '                        const _fb = await _stSendStreamSave();',
    '                        if (_fb && (_fb.ok || _fb.status === 400)) result = _fb;',
    '                    } catch {}',
    '                }',
    '            } catch {',
    '                result = await _stSendStreamSave();',
    '            }',
    '        }',
].join('\n');

const MVU_APPROX_BLOCK_V1132 = [
    '        // [ST-LagFix v11.3.2] _stMvuSaveEstV113 _stMvuSaveEstV1132',
    '        let _stApproxBytes = 0;',
    '        _stApproxBytes = _stEstimateChatSaveBytesV12(fileName, chatHeader, trimmedChat);',
].join('\n');

const STREAM_SAVE_HOOK_V1132 = [
    '        const _stSendStreamSave = async () => {',
    '            // [ST-LagFix v11.3.2] _stStreamSaveScrollAwareV7 _stChunkedBlobSaveV113 _stChunkedBlobSaveV1132',
    '            const allItems = [chatHeader, ...trimmedChat];',
    '            const blob = await _stBuildCooperativeNdjsonBlobV12(allItems);',
].join('\n');

const SAVE_GUARD_HELPERS_V1132 = [
    '// [ST-LagFix v11.3.1 / v11.3.2] _stSaveIntegrityGuardV1131 _stSaveIntegrityGuardV1132',
    'let _stActiveChatSaves = 0;',
    'let _stIsClearingChat = false;',
].join('\n');

const GET_CHAT_READER_HOOK = (fileExpr) => [
    '        // [ST-LagFix v5.1.0 / v11.3.2] _stO1NdjsonRead',
    `        data = await _stReadNdjsonChatV12(response, ${fileExpr});`,
].join('\n');

const SAFE_GUARD_BLOCK = [
    '    // [ST-LagFix v9.0.8] _stSaveSafetyShieldV908 (_stChatLoadSaveGuardV7)',
    '    if (!force && chatData === undefined && (',
    "        (typeof _stIsChatLoading !== 'undefined' && _stIsChatLoading) ||",
    "        (typeof _stIsClearingChat !== 'undefined' && _stIsClearingChat) ||",
    '        (trimmedChat.length === 0 && (!metadata?.integrity || !chat_metadata?.integrity)) ||',
    "        (trimmedChat.length === 1 && !metadata?.integrity && (trimmedChat[0]?.mes === '...' || !trimmedChat[0]?.name))",
    '    )) {',
    "        console.warn('[ST-LagFix] Blocked unsafe saveChat() while loading/uninitialized to protect save:', fileName);",
    '        return false;',
    '    }',
].join('\n');

const COALESCE_HDR_V909 = [
    '// [ST-LagFix v9.0.9] _stSaveChatCoalesceV61 _stSaveSafetyShieldV909',
    'const _stDeferredMetaOnly = false;',
    'const _stDeferredFullSave = false;',
    'const _stDeferredSaveTimer = null;',
    'function _stSnapChatSynced() {}',
    'async function _stFlushDeferredChatSave() {}',
].join('\n');

const SAVE_CHAT_COND_CORE_V1201 = [
    `${COALESCE_HDR_V909}`,
    'const SAVE_CHAT_HARD_TIMEOUT = 60000;',
    '',
    'export async function saveMetadata() {',
    '    return await saveChatConditional();',
    '}',
    '',
    'export async function saveChatConditional({ newChat = false } = {}) {',
    '    return await _stSaveChatConditionalCore({ newChat });',
    '}',
    '',
    'async function _stSaveChatConditionalCore({ newChat = false } = {}) {',
    '    /* _stSaveReliabilityV1556 */',
    '    const chatId = getCurrentChatId();',
    '    const characterId = this_chid;',
    '    const groupId = selected_group;',
    '    const isSameChat = () => getCurrentChatId() === chatId && this_chid === characterId && selected_group === groupId;',
    '    try {',
    '        await waitUntilCondition(() => !isChatSaving || chatLoadFailed, Math.max(DEFAULT_SAVE_EDIT_TIMEOUT, 30000), 100);',
    '    } catch {',
    '        if (!chatLoadFailed) {',
    "            console.warn('Timeout waiting for chat to save');",
    '            return false;',
    '        }',
    '    }',
    '',
    '    if (chatLoadFailed) {',
    '        return new Promise(() => { });',
    '    }',
    '',
    '    if (!isSameChat()) {',
    '        return false;',
    '    }',
    '',
    '    let _stSaveRes;',
    '    try {',
    '        cancelDebouncedChatSave();',
    '',
    '        isChatSaving = true;',
    '',
    '        const savePromise = selected_group ? saveGroupChat(selected_group, true, false, newChat) : saveChat({ newChat });',
    '        let saveTimer;',
    '        const saveTimeout = new Promise((_, reject) => {',
    "            saveTimer = setTimeout(() => reject(new Error('saveChat did not settle within the timeout; releasing the save lock')), SAVE_CHAT_HARD_TIMEOUT);",
    '        });',
    '        try {',
    '            _stSaveRes = await Promise.race([savePromise, saveTimeout]);',
    '        } finally {',
    '            clearTimeout(saveTimer);',
    '        }',
    '',
    '        if (_stSaveRes !== false && isSameChat() && !isChatLoading) {',
    '            saveTokenCache();',
    '            saveItemizedPrompts(chatId);',
    '        }',
    '    } catch (error) {',
    "        console.error('Error saving chat', error);",
    '        _stSaveRes = false;',
    '    } finally {',
    '        isChatSaving = false;',
    '    }',
    '',
    '    if (chatLoadFailed) {',
    '        return new Promise(() => { });',
    '    }',
    '    return _stSaveRes !== false;',
    '}',
].join('\n');

const SAVE_CHAT_COND_CORE_V120 = [
    `${COALESCE_HDR_V909}`,
    'const SAVE_CHAT_HARD_TIMEOUT = 60000;',
    '',
    'export async function saveMetadata() {',
    '    return await saveChatConditional();',
    '}',
    '',
    'export async function saveChatConditional() {',
    '    return await _stSaveChatConditionalCore();',
    '}',
    '',
    'async function _stSaveChatConditionalCore() {',
    '    /* _stSaveReliabilityV1556 */',
    '    try {',
    '        await waitUntilCondition(() => !isChatSaving, Math.max(DEFAULT_SAVE_EDIT_TIMEOUT, 30000), 100);',
    '    } catch {',
    "        console.warn('Timeout waiting for chat to save');",
    '        return false;',
    '    }',
    '',
    '    let _stSaveRes;',
    '    try {',
    '        cancelDebouncedChatSave();',
    '',
    '        isChatSaving = true;',
    '',
    '        const savePromise = selected_group ? saveGroupChat(selected_group, true) : saveChat();',
    '        let saveTimer;',
    '        const saveTimeout = new Promise((_, reject) => {',
    "            saveTimer = setTimeout(() => reject(new Error('saveChat did not settle within the timeout; releasing the save lock')), SAVE_CHAT_HARD_TIMEOUT);",
    '        });',
    '        try {',
    '            _stSaveRes = await Promise.race([savePromise, saveTimeout]);',
    '        } finally {',
    '            clearTimeout(saveTimer);',
    '        }',
    '',
    '        if (_stSaveRes !== false) {',
    '            saveTokenCache();',
    '            saveItemizedPrompts(getCurrentChatId());',
    '        }',
    '    } catch (error) {',
    "        console.error('Error saving chat', error);",
    '        _stSaveRes = false;',
    '    } finally {',
    '        isChatSaving = false;',
    '    }',
    '    return _stSaveRes !== false;',
    '}',
].join('\n');

const OLD_SAVE_META_V1201 = `export async function saveMetadata() {\n    return await saveChatConditional();\n}\n\n/**\n * Hard ceiling on how long saveChatConditional() will hold the save lock, in ms.\n * Guards against an await inside saveChat() that never settles.\n * @type {number}\n */\nconst SAVE_CHAT_HARD_TIMEOUT = 60000;\n\n/**\n * Saves the current chat after any save in progress has finished.\n * After a chat failed to load, it saves nothing and never settles, so that the caller doesn't go on with that chat.\n * @param {object} [options] Additional options\n * @param {boolean} [options.newChat] The chat was just started, so it must not replace a chat file that has messages\n */\nexport async function saveChatConditional({ newChat = false } = {}) {\n    const chatId = getCurrentChatId();\n    const characterId = this_chid;\n    const groupId = selected_group;\n    const isSameChat = () => getCurrentChatId() === chatId && this_chid === characterId && selected_group === groupId;\n    try {\n        // A chat that fails to load ends the wait, since nothing is saved after that.\n        await waitUntilCondition(() => !isChatSaving || chatLoadFailed, DEFAULT_SAVE_EDIT_TIMEOUT, 100);\n    } catch {\n        if (!chatLoadFailed) {\n            console.warn('Timeout waiting for chat to save');\n            return;\n        }\n    }\n\n    if (chatLoadFailed) {\n        return new Promise(() => { });\n    }\n\n    // A save is only for the chat it was asked for. Another chat may have been opened while it waited.\n    if (!isSameChat()) {\n        return;\n    }\n\n    try {\n        cancelDebouncedChatSave();\n\n        isChatSaving = true;\n\n        // saveChat() can await a promise that never settles - notably the chat\n        // integrity Popup.show.input(), which waits on user input with no timeout.\n        // If that never resolves, the finally block below never runs, isChatSaving\n        // stays true for the life of the page, and every subsequent call bails out\n        // at the guard above and silently returns without saving. Race it so the\n        // lock is always released.\n        const savePromise = selected_group ? saveGroupChat(selected_group, true, false, newChat) : saveChat({ newChat });\n        let saveTimer;\n        const saveTimeout = new Promise((_, reject) => {\n            saveTimer = setTimeout(() => reject(new Error('saveChat did not settle within the timeout; releasing the save lock')), SAVE_CHAT_HARD_TIMEOUT);\n        });\n        try {\n            await Promise.race([savePromise, saveTimeout]);\n        } finally {\n            clearTimeout(saveTimer);\n        }\n\n        // Save token and prompts cache to IndexedDB storage, but not under another chat or while a chat loads\n        if (isSameChat() && !isChatLoading) {\n            saveTokenCache();\n            saveItemizedPrompts(chatId);\n        }\n    } catch (error) {\n        console.error('Error saving chat', error);\n    } finally {\n        isChatSaving = false;\n    }\n\n    // The save can end in a load error, whose popup can outlast the timeout above.\n    if (chatLoadFailed) {\n        return new Promise(() => { });\n    }\n}`;

const OLD_SAVE_META_V120 = `export async function saveMetadata() {\n    return await saveChatConditional();\n}\n\n/**\n * Hard ceiling on how long saveChatConditional() will hold the save lock, in ms.\n * Guards against an await inside saveChat() that never settles.\n * @type {number}\n */\nconst SAVE_CHAT_HARD_TIMEOUT = 60000;\n\nexport async function saveChatConditional() {\n    try {\n        await waitUntilCondition(() => !isChatSaving, DEFAULT_SAVE_EDIT_TIMEOUT, 100);\n    } catch {\n        console.warn('Timeout waiting for chat to save');\n        return;\n    }\n\n    try {\n        cancelDebouncedChatSave();\n\n        isChatSaving = true;\n\n        // saveChat() can await a promise that never settles - notably the chat\n        // integrity Popup.show.input(), which waits on user input with no timeout.\n        // If that never resolves, the finally block below never runs, isChatSaving\n        // stays true for the life of the page, and every subsequent call bails out\n        // at the guard above and silently returns without saving. Race it so the\n        // lock is always released.\n        const savePromise = selected_group ? saveGroupChat(selected_group, true) : saveChat();\n        let saveTimer;\n        const saveTimeout = new Promise((_, reject) => {\n            saveTimer = setTimeout(() => reject(new Error('saveChat did not settle within the timeout; releasing the save lock')), SAVE_CHAT_HARD_TIMEOUT);\n        });\n        try {\n            await Promise.race([savePromise, saveTimeout]);\n        } finally {\n            clearTimeout(saveTimer);\n        }\n\n        // Save token and prompts cache to IndexedDB storage\n        saveTokenCache();\n        saveItemizedPrompts(getCurrentChatId());\n    } catch (error) {\n        console.error('Error saving chat', error);\n    } finally {\n        isChatSaving = false;\n    }\n}`;

const OLD_SAVE_META_STOCK = `export async function saveMetadata() {\n    return await saveChatConditional();\n}\n\nexport async function saveChatConditional() {\n    try {\n        await waitUntilCondition(() => !isChatSaving, DEFAULT_SAVE_EDIT_TIMEOUT, 100);\n    } catch {\n        console.warn('Timeout waiting for chat to save');\n        return;\n    }\n\n    try {\n        cancelDebouncedChatSave();\n\n        isChatSaving = true;\n\n        if (selected_group) {\n            await saveGroupChat(selected_group, true);\n        } else {\n            await saveChat();\n        }\n\n        // Save token and prompts cache to IndexedDB storage\n        saveTokenCache();\n        saveItemizedPrompts(getCurrentChatId());\n    } catch (error) {\n        console.error('Error saving chat', error);\n    } finally {\n        isChatSaving = false;\n    }\n}`;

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
 * @returns {{ content: string, changed: boolean }}
 */
function wrapClearChatWithFlag(src) {
    if (src.includes("if (clearData && typeof _stIsClearingChat !== 'undefined') _stIsClearingChat = true;")) {
        return { content: src, changed: false };
    }
    const fn = findFunctionBlock(src, 'clearChat');
    if (!fn) return { content: src, changed: false };
    const trimmedBody = fn.bodyText.replace(/^\r?\n/, '').replace(/\s*$/, '');
    const wrapped = [
        '\n    if (clearData && typeof _stIsClearingChat !== \'undefined\') _stIsClearingChat = true;',
        '    try {',
        trimmedBody,
        '    } finally {',
        '        if (clearData && typeof _stIsClearingChat !== \'undefined\') _stIsClearingChat = false;',
        '    }',
        '',
    ].join('\n');
    return {
        content: src.slice(0, fn.bodyStart) + wrapped + src.slice(fn.bodyEnd),
        changed: true,
    };
}

/**
 * @param {string} src
 * @returns {{ content: string, changed: boolean }}
 */
function wrapSaveChatNetworkQueue(src) {
    if (src.includes('_stEnqueueClientChatSave(_stSaveQueueKey,')) {
        return { content: src, changed: false };
    }
    const saveFn = findFunctionBlock(src, 'saveChat');
    if (!saveFn) return { content: src, changed: false };
    const saveTryOpenRe = /    try \{\r?\n        \/\/ \[ST-LagFix[^\n]*\r?\n        const _stSendStreamSave = async \(\) => \{/;
    const saveErrJsonAnchor = '\n\n        const errorData = await result.json();';
    const saveCatchTail = [
        '    } catch (error) {',
        '        console.error(error);',
        '        toastr.error(t`Check the server connection and reload the page to prevent data loss.`, t`Chat could not be saved`);',
        '    }',
    ].join('\n');
    const errJsonIdx = src.indexOf(saveErrJsonAnchor, saveFn.start);
    if (errJsonIdx < 0 || errJsonIdx > saveFn.end) return { content: src, changed: false };
    const catchTailIdx = src.indexOf(saveCatchTail, errJsonIdx);
    if (catchTailIdx < 0 || catchTailIdx > saveFn.end) return { content: src, changed: false };
    const saveTryMatch = src.slice(saveFn.start, errJsonIdx).match(saveTryOpenRe);
    if (!saveTryMatch || saveTryMatch.index === undefined) return { content: src, changed: false };
    const tryStartAbs = saveFn.start + saveTryMatch.index;
    const tryOpenReplaced = saveTryMatch[0].replace(
        /^    try \{/,
        "    const _stSaveQueueKey = `${typeof _stSnapAvatar !== 'undefined' ? _stSnapAvatar : ''}|${fileName}`;\n    _stActiveChatSaves++;\n    try {\n        const _stFailedResult = await _stEnqueueClientChatSave(_stSaveQueueKey, async () => {",
    );
    const middleRaw = src.slice(tryStartAbs + saveTryMatch[0].length, errJsonIdx);
    const middlePatched = middleRaw.replace(
        /(if \(result\.ok\) \{[^{}]*?)return(?: true)?;/,
        '$1return null;',
    );
    const beforeErr = src.slice(0, tryStartAbs) + tryOpenReplaced + middlePatched;
    const queueClose = '\n        return result;\n        });\n        if (!_stFailedResult) return true;\n        const result = _stFailedResult;' + saveErrJsonAnchor;
    const saveCatchWithReturn = [
        '    } catch (error) {',
        '        console.error(error);',
        '        toastr.error(t`Check the server connection and reload the page to prevent data loss.`, t`Chat could not be saved`);',
        '        return false;',
        '    }',
    ].join('\n');
    const afterErr = src.slice(errJsonIdx + saveErrJsonAnchor.length, catchTailIdx)
        + saveCatchWithReturn
        + ' finally {\n        _stActiveChatSaves = Math.max(0, _stActiveChatSaves - 1);\n    }'
        + src.slice(catchTailIdx + saveCatchTail.length);
    return { content: beforeErr + queueClose + afterErr, changed: true };
}

/**
 * @param {boolean} isV120
 * @returns {string}
 */
function buildSaveChatConditionalWrapper(isV120) {
    const fnSig = isV120
        ? 'export async function saveChatConditional({ newChat = false } = {}) {'
        : 'export async function saveChatConditional() {';
    const coreCall = isV120 ? '_stSaveChatConditionalCore({ newChat })' : '_stSaveChatConditionalCore()';
    return [
        fnSig,
        '    return await _stRunCoalescedChatSaveV12({',
        `        newChat: ${isV120 ? 'Boolean(newChat)' : 'false'},`,
        "        isChatLoading: (typeof isChatLoading !== 'undefined' && Boolean(isChatLoading)) || (typeof _stIsChatLoading !== 'undefined' && Boolean(_stIsChatLoading)),",
        '        isChatSaving,',
        "        getChatLoadFailed: () => typeof chatLoadFailed !== 'undefined' && Boolean(chatLoadFailed),",
        '        getState: () => ({',
        "            hasChatId: typeof getCurrentChatId === 'function',",
        '            messages: chat,',
        '            chatMetadata: chat_metadata,',
        "            chatId: typeof getCurrentChatId === 'function' ? getCurrentChatId() : '',",
        '            characterId: this_chid,',
        '            groupId: selected_group,',
        '        }),',
        `        coreSaveFn: () => ${coreCall},`,
        '    });',
        '}',
    ].join('\n');
}

/**
 * @param {string} src
 * @returns {{ content: string, changed: boolean }}
 */
function applySafeGuardMarkers(src) {
    let out = src;
    let changed = false;
    if (!out.includes('_stSaveSafetyShieldV908')) {
        const v8DeltaLine = "import { tryDeltaSaveChat, recordFullChatSynced, invalidateDeltaChatState } from './scripts/st-v8-chat-io.js';";
        if (out.includes(v8DeltaLine)) {
            out = out.replace(v8DeltaLine, () => `${v8DeltaLine}\n// _stSaveSafetyShieldV908`);
        } else if (out.includes('export async function saveChat(')) {
            out = `// _stSaveSafetyShieldV908\n${out}`;
        }
        changed = true;
    }
    if (!out.includes('_stSaveSafetyShieldV909')) {
        const v8DeltaLine = "import { tryDeltaSaveChat, recordFullChatSynced, invalidateDeltaChatState } from './scripts/st-v8-chat-io.js';";
        if (out.includes(v8DeltaLine)) {
            out = out.replace(v8DeltaLine, () => `${v8DeltaLine}\n// _stSaveSafetyShieldV909`);
        } else if (out.includes('export async function saveChat(')) {
            out = `// _stSaveSafetyShieldV909\n${out}`;
        }
        changed = true;
    }
    return { content: out, changed };
}

/**
 * @param {string} src
 * @returns {{ content: string, changed: boolean }}
 */
function upgradeLegacyClientBlocks(src) {
    let out = src;
    let changed = false;

    const oldPushLineStrip = "                const obj = JSON.parse(tr);\n                if (data.length >= 1 && obj && typeof obj === 'object') {\n                    if (obj.extra && typeof obj.extra === 'object' && 'mqzn_chat_data' in obj.extra) delete obj.extra.mqzn_chat_data;\n                    if ('mqzn_chat_data' in obj) delete obj.mqzn_chat_data;\n                    if (Array.isArray(obj.variables)) {\n                        for (let _vi = 0; _vi < obj.variables.length; _vi++) {\n                            const _vsl = obj.variables[_vi];\n                            if (_vsl && typeof _vsl === 'object' && 'mqzn_chat_data' in _vsl) delete _vsl.mqzn_chat_data;\n                        }\n                    }\n                }\n                data.push(obj);";
    if (out.includes(oldPushLineStrip)) {
        out = out.replace(oldPushLineStrip, () => '                const obj = JSON.parse(tr);\n                data.push(obj);');
        changed = true;
    }

    const compactRe = /(?:        \/\/ \[ST-LagFix[^\n]*\n)?        const _stKeepRecent = 30;[\s\S]*?(?=        const _stSendStreamSave = async \(\) => \{)/;
    if (compactRe.test(out)) {
        out = out.replace(compactRe, () => '        // [ST-LagFix v9.0.8] _stSaveSafetyShieldV908\n');
        changed = true;
    }

    const oldHeavyDispRe = /        let _stEstHeavy = trimmedChat\.length >= 120;[\s\S]*?        \}\s*\n        if \(result\.ok\)/;
    if (oldHeavyDispRe.test(out)) {
        out = out.replace(oldHeavyDispRe, () => `${MVU_APPROX_BLOCK_V1132}\n        let result;\n${SAVE_DISPATCH_V1095}\n        if (result.ok)`);
        changed = true;
    }

    const oldCoalesceRe = /\/\/ \[ST-LagFix v6\.1\.0\] _stSaveChatCoalesceV61[\s\S]*?async function _stSaveChatConditionalCore\(\)/;
    if (oldCoalesceRe.test(out)) {
        out = out.replace(oldCoalesceRe, () => `${COALESCE_HDR_V909}\n\nexport async function saveMetadata() {\n    return await saveChatConditional();\n}\n\nexport async function saveChatConditional() {\n    return await _stSaveChatConditionalCore();\n}\n\nasync function _stSaveChatConditionalCore()`);
        changed = true;
    }

    const brokenClearChatRe = /    if \(clearData && typeof _stFlushDeferredChatSave === 'function' && \(_stDeferredMetaOnly \|\| _stDeferredFullSave \|\| _stDeferredSaveTimer\)\) \{\r?\n        await _stFlushDeferredChatSave\(true\);\r?\n    \}\r?\n/g;
    if (brokenClearChatRe.test(out)) {
        out = out.replace(brokenClearChatRe, '');
        changed = true;
    }

    const brokenChatChangedRe = /    _stSnapChatSynced\(\);\r?\n    _stInChatChanged = true;\r?\n    try \{\r?\n        (await eventSource\.emit\(event_types\.CHAT_CHANGED, \(getCurrentChatId\(\)\)\);)\r?\n    \} finally \{\r?\n        _stInChatChanged = false;\r?\n        _stFlushDeferredChatSave\(false\);\r?\n    \}/g;
    if (brokenChatChangedRe.test(out)) {
        out = out.replace(brokenChatChangedRe, '    $1');
        changed = true;
    }

    const v908Hdr = '// [ST-LagFix v9.0.8] _stSaveChatCoalesceV61 (pass-through lossless — zero deferred/skipped saves)\nfunction _stSnapChatSynced() {}\nasync function _stFlushDeferredChatSave() {}';
    if (out.includes(v908Hdr)) {
        out = out.replace(v908Hdr, () => COALESCE_HDR_V909);
        changed = true;
    }

    if (!out.includes('_stMvuSaveEstV1132')) {
        const oldMvuRe = /        (?:\/\/ \[ST-LagFix v11\.3\.0\] _stMvuSaveEstV113[^\n]*\r?\n)?        let _stApproxBytes = 0;[\s\S]*?(?=\r?\n        let result;)/;
        if (oldMvuRe.test(out)) {
            out = out.replace(oldMvuRe, () => MVU_APPROX_BLOCK_V1132);
            changed = true;
        }
    }

    if (out.includes(SAVE_DISPATCH_V908)) {
        out = out.replace(SAVE_DISPATCH_V908, () => SAVE_DISPATCH_V1095);
        changed = true;
    } else if (out.includes('if (_stApproxBytes > 64 * 1024 * 1024) {') || !out.includes('result.status === 499')) {
        const v1095DispatchRe = /        if \(_stApproxBytes > 64 \* 1024 \* 1024\) \{\r?\n            result = await _stSendStreamSave\(\);\r?\n            if \(result && \(result\.status === 404 \|\| (?:result\.status === 499 \|\| )?result\.status >= 500\)\) \{[\s\S]*?            \} catch \{\r?\n                result = await _stSendStreamSave\(\);\r?\n            \}\r?\n        \}/;
        if (v1095DispatchRe.test(out)) {
            out = out.replace(v1095DispatchRe, () => SAVE_DISPATCH_V1095);
            changed = true;
        } else {
            const stDisp = replaceTokenSequence(out, SAVE_DISPATCH_V908, null, SAVE_DISPATCH_V1095);
            if (stDisp.ok && stDisp.content !== out) {
                out = stDisp.content;
                changed = true;
            }
        }
    }

    return { content: out, changed };
}

/**
 * @param {string} src
 * @returns {{ content: string, changed: boolean }}
 */
function patchGetChatAndSaveChat(src) {
    let out = src;
    let changed = false;

    if (!out.includes('_stO1NdjsonRead')) {
        const oldStockV120 = "        const response = await fetch('/api/chats/get', {\n            method: 'POST',\n            headers: getRequestHeaders(),\n            cache: 'no-cache',\n            body: JSON.stringify({\n                ch_name: characters[characterId].name,\n                file_name: chatName,\n                avatar_url: characters[characterId].avatar,\n            }),\n        });\n\n        if (!response.ok) {\n            throw new Error('Chat could not be loaded');\n        }\n\n        data = await response.json();";
        const oldStock = "        const response = await fetch('/api/chats/get', {\n            method: 'POST',\n            headers: getRequestHeaders(),\n            cache: 'no-cache',\n            body: JSON.stringify({\n                ch_name: characters[this_chid].name,\n                file_name: characters[this_chid].chat,\n                avatar_url: characters[this_chid].avatar,\n            }),\n        });\n\n        if (!response.ok) {\n            throw new Error('Chat could not be loaded');\n        }\n\n        const data = await response.json();";
        if (out.includes(oldStockV120)) {
            out = out.replace(oldStockV120, () => `        const response = await fetch('/api/chats/get', {\n            method: 'POST',\n            headers: { ...getRequestHeaders(), 'X-ST-NDJSON': '1', ...(globalThis.__ST_IOS_THIN_CLIENT__ === true ? { 'X-ST-Thin': '1' } : {}) },\n            cache: 'no-cache',\n            body: JSON.stringify({\n                ch_name: characters[characterId].name,\n                file_name: chatName,\n                avatar_url: characters[characterId].avatar,\n            }),\n        });\n\n        if (!response.ok) {\n            throw new Error('Chat could not be loaded');\n        }\n\n${GET_CHAT_READER_HOOK('chatName')}`);
            changed = true;
        } else if (out.includes(oldStock)) {
            out = out.replace(oldStock, () => `        const response = await fetch('/api/chats/get', {\n            method: 'POST',\n            headers: { ...getRequestHeaders(), 'X-ST-NDJSON': '1', ...(globalThis.__ST_IOS_THIN_CLIENT__ === true ? { 'X-ST-Thin': '1' } : {}) },\n            cache: 'no-cache',\n            body: JSON.stringify({\n                ch_name: characters[this_chid].name,\n                file_name: characters[this_chid].chat,\n                avatar_url: characters[this_chid].avatar,\n            }),\n        });\n\n        if (!response.ok) {\n            throw new Error('Chat could not be loaded');\n        }\n\n        let data;\n${GET_CHAT_READER_HOOK('characters[this_chid]?.chat')}`);
            changed = true;
        }
    } else if (out.includes('decoder.decode(value, { stream: true })') && !out.includes('let _stReadBytes = 0;')) {
        const oldReaderRe = /        \/\/ \[ST-LagFix v5\.1\.0[^\n]*\r?\n        let data;\r?\n        const _stCt = \(response\.headers\.get\('content-type'\) \|\| ''\)\.toLowerCase\(\);[\s\S]*?        \} else \{\r?\n            data = await response\.json\(\);\r?\n        \}/;
        if (oldReaderRe.test(out)) {
            out = out.replace(oldReaderRe, () => `        let data;\n${GET_CHAT_READER_HOOK('characters[this_chid]?.chat')}`);
            changed = true;
        }
    }

    if (!out.includes('_stSafeGetChatGuard')) {
        const oldTailV120 = "            /** @type {ChatHeader} */\n            const chatHeader = data.shift();\n            chat_metadata = chatHeader?.chat_metadata ?? {};\n            chat.splice(0, chat.length, ...data);\n            chat.forEach(ensureMessageMediaIsArray);\n        } else {\n            // An empty chat file\n            chat.splice(0, chat.length);\n            chat_metadata = {};\n        }";
        const newTailV120 = "            /** @type {ChatHeader} */\n            const chatHeader = data.shift();\n            chat_metadata = chatHeader?.chat_metadata ?? {};\n            // [ST-LagFix v11.5.1] _stSafeGetChatGuard\n            chat.length = 0;\n            for (let _di = 0; _di < data.length; _di++) {\n                chat.push(data[_di]);\n            }\n            chat.forEach(ensureMessageMediaIsArray);\n        } else {\n            chat.length = 0;\n            chat_metadata = {};\n        }";
        const oldTail = "            /** @type {ChatHeader} */\n            const chatHeader = data.shift();\n            chat_metadata = chatHeader?.chat_metadata ?? {};\n            chat.splice(0, chat.length, ...data);\n            chat.forEach(ensureMessageMediaIsArray);\n        } else {\n            // An empty/corrupted chat file\n            chat.splice(0, chat.length);\n            chat_metadata = {};\n        }\n        if (!chat_metadata.integrity) {\n            chat_metadata.integrity = uuidv4();\n        }\n        await getChatResult();\n        eventSource.emit(event_types.CHAT_LOADED, { detail: { id: this_chid, character: characters[this_chid] } });\n\n        // Focus on the textarea if not already focused on a visible text input\n        delay(debounce_timeout.short).then(() => {\n            if ($(document.activeElement).is('input:visible, textarea:visible')) {\n                return;\n            }\n            $('#send_textarea').trigger('click').trigger('focus');\n        });\n    } catch (error) {\n        await getChatResult();\n        console.log(error);\n    }";
        const newTail = "            /** @type {ChatHeader} */\n            const chatHeader = data.shift();\n            chat_metadata = chatHeader?.chat_metadata ?? {};\n            chat.length = 0;\n            for (let _di = 0; _di < data.length; _di++) {\n                chat.push(data[_di]);\n            }\n            chat.forEach(ensureMessageMediaIsArray);\n        } else {\n            chat.length = 0;\n            chat_metadata = {};\n        }\n        if (!chat_metadata.integrity) {\n            chat_metadata.integrity = uuidv4();\n        }\n        await getChatResult();\n        eventSource.emit(event_types.CHAT_LOADED, { detail: { id: this_chid, character: characters[this_chid] } });\n\n        delay(debounce_timeout.short).then(() => {\n            if ($(document.activeElement).is('input:visible, textarea:visible')) {\n                return;\n            }\n            $('#send_textarea').trigger('click').trigger('focus');\n        });\n    } catch (error) {\n        // [ST-LagFix v5.1.0] _stSafeGetChatGuard:\n        console.error('[ST-LagFix] getChat load failed — aborted safely without overwriting save:', error);\n        if (characters[this_chid]?.chat) {\n            try { toastr?.error?.('Không thể tải file chat (đã chặn ghi đè để bảo vệ file save!). Hãy thử lại hoặc dùng ⚡ Import >500MB.'); } catch {}\n            return;\n        }\n        await getChatResult();\n    }";
        if (out.includes(oldTailV120)) {
            out = out.replace(oldTailV120, () => newTailV120);
            changed = true;
        } else if (out.includes(oldTail)) {
            out = out.replace(oldTail, () => newTail);
            changed = true;
        }
    }

    if (!out.includes('/api/chats/st-save-stream')) {
        const oldSaveChatV120 = "    try {\n        const saveChatRequest = await compressRequest({\n            method: 'POST',\n            cache: 'no-cache',\n            headers: getRequestHeaders(),\n            body: JSON.stringify({\n                ch_name: characters[this_chid].name,\n                file_name: fileName,\n                chat: [chatHeader, ...trimmedChat],\n                avatar_url: characters[this_chid].avatar,\n                force: force,\n                new_chat: newChat,\n            }),\n        });\n        const result = await fetch('/api/chats/save', saveChatRequest);\n\n        if (result.ok) {\n            return;\n        }";
        const oldSaveChat = "    try {\n        const saveChatRequest = await compressRequest({\n            method: 'POST',\n            cache: 'no-cache',\n            headers: getRequestHeaders(),\n            body: JSON.stringify({\n                ch_name: characters[this_chid].name,\n                file_name: fileName,\n                chat: [chatHeader, ...trimmedChat],\n                avatar_url: characters[this_chid].avatar,\n                force: force,\n            }),\n        });\n        const result = await fetch('/api/chats/save', saveChatRequest);\n\n        if (result.ok) {\n            return;\n        }";
        const newSaveChat = [
            '    try {',
            '        // [ST-LagFix v9.0.8] _stSaveSafetyShieldV908',
            STREAM_SAVE_HOOK_V1132,
            '            const rawHeaders = getRequestHeaders() || {};',
            '            const headers = { ...rawHeaders };',
            "            delete headers['content-type'];",
            "            delete headers['Content-Type'];",
            "            headers['Content-Type'] = 'application/x-ndjson; charset=utf-8';",
            '            const qs = new URLSearchParams({',
            "                avatar_url: String((typeof _stSnapAvatar !== 'undefined' && _stSnapAvatar) ? _stSnapAvatar : (characters[this_chid]?.avatar || '')),",
            "                file_name: String(fileName || ''),",
            "                force: force ? '1' : '0',",
            '                total_lines: String(allItems.length),',
            "                ...(typeof newChat !== 'undefined' && newChat ? { new_chat: '1' } : {}),",
            '            });',
            "            return await fetch('/api/chats/st-save-stream?' + qs.toString(), {",
            "                method: 'POST',",
            "                cache: 'no-cache',",
            "                credentials: 'same-origin',",
            '                headers,',
            '                body: blob,',
            '            });',
            '        };',
            '        const _stLegacySave = async () => {',
            '            const saveChatRequest = await compressRequest({',
            "                method: 'POST',",
            "                cache: 'no-cache',",
            '                headers: getRequestHeaders(),',
            '                body: JSON.stringify({',
            "                    ch_name: (typeof _stSnapCharName !== 'undefined' && _stSnapCharName) ? _stSnapCharName : characters[this_chid]?.name,",
            '                    file_name: fileName,',
            '                    chat: [chatHeader, ...trimmedChat],',
            "                    avatar_url: (typeof _stSnapAvatar !== 'undefined' && _stSnapAvatar) ? _stSnapAvatar : characters[this_chid]?.avatar,",
            '                    force: force,',
            "                    ...(typeof newChat !== 'undefined' ? { new_chat: newChat } : {}),",
            '                }),',
            '            });',
            "            return await fetch('/api/chats/save', saveChatRequest);",
            '        };',
            MVU_APPROX_BLOCK_V1132,
            '        let result;',
            SAVE_DISPATCH_V1095,
            '',
            '        if (result.ok) {',
            "            if (typeof _stSnapChatSynced === 'function') setTimeout(_stSnapChatSynced, 0);",
            '            return;',
            '        }',
        ].join('\n');
        if (out.includes(oldSaveChatV120)) {
            out = out.replace(oldSaveChatV120, () => newSaveChat);
            changed = true;
        } else if (out.includes(oldSaveChat)) {
            out = out.replace(oldSaveChat, () => newSaveChat);
            changed = true;
        }
    }

    if (out.includes('_stSaveChatCoalesceV61') && !out.includes('setTimeout(_stSnapChatSynced, 0)')) {
        const syncOk = "        if (result.ok) {\n            if (typeof _stSnapChatSynced === 'function') _stSnapChatSynced();\n            return;\n        }";
        const asyncOk = "        if (result.ok) {\n            if (typeof _stSnapChatSynced === 'function') setTimeout(_stSnapChatSynced, 0);\n            return;\n        }";
        if (out.includes(syncOk)) {
            out = out.replace(syncOk, () => asyncOk);
            changed = true;
        }
    }

    if (!out.includes('_stSaveChatCoalesceV61')) {
        const oldResultOk = '        if (result.ok) {\n            return;\n        }\n\n        const errorData = await result.json();';
        const newResultOk = "        if (result.ok) {\n            if (typeof _stSnapChatSynced === 'function') setTimeout(_stSnapChatSynced, 0);\n            return;\n        }\n\n        const errorData = await result.json();";
        if (out.includes(oldResultOk)) {
            out = out.replace(oldResultOk, () => newResultOk);
            changed = true;
        }
        if (out.includes(OLD_SAVE_META_V1201)) {
            out = out.replace(OLD_SAVE_META_V1201, () => SAVE_CHAT_COND_CORE_V1201);
            changed = true;
        } else if (out.includes(OLD_SAVE_META_V120)) {
            out = out.replace(OLD_SAVE_META_V120, () => SAVE_CHAT_COND_CORE_V120);
            changed = true;
        } else if (out.includes(OLD_SAVE_META_STOCK)) {
            out = out.replace(OLD_SAVE_META_STOCK, () => `${COALESCE_HDR_V909}\n\nexport async function saveMetadata() {\n    return await saveChatConditional();\n}\n\nexport async function saveChatConditional() {\n    return await _stSaveChatConditionalCore();\n}\n\nasync function _stSaveChatConditionalCore() {\n    /* _stSaveReliabilityV1556 */\n    try {\n        await waitUntilCondition(() => !isChatSaving, Math.max(DEFAULT_SAVE_EDIT_TIMEOUT, 30000), 100);\n    } catch {\n        console.warn('Timeout waiting for chat to save');\n        return false;\n    }\n\n    let _stSaveRes;\n    try {\n        cancelDebouncedChatSave();\n        isChatSaving = true;\n        if (selected_group) {\n            _stSaveRes = await saveGroupChat(selected_group, true);\n        } else {\n            _stSaveRes = await saveChat();\n        }\n        if (_stSaveRes !== false) {\n            saveTokenCache();\n            saveItemizedPrompts(getCurrentChatId());\n        }\n    } catch (error) {\n        console.error('Error saving chat', error);\n        _stSaveRes = false;\n    } finally {\n        isChatSaving = false;\n    }\n    return _stSaveRes !== false;\n}`);
            changed = true;
        }
    }

    if (!out.includes('_stStreamSaveScrollAwareV7') || (out.includes('const _stSendStreamSave = async () => {') && !out.includes('_stChunkedBlobSaveV1132'))) {
        const fallbackStreamRe = /        const _stSendStreamSave = async \(\) => \{\r?\n[\s\S]*?const blob = new Blob\((?:parts|blobParts), \{ type: 'application\/x-ndjson; charset=utf-8' \}\);/;
        if (fallbackStreamRe.test(out)) {
            out = out.replace(fallbackStreamRe, () => STREAM_SAVE_HOOK_V1132);
            changed = true;
        }
    }

    if (!out.includes('_stChatLoadSaveGuardV7')) {
        const oldGetChatHdr = 'export async function getChat() {\n    try {';
        const oldGetChatTail = "        console.error('[ST-LagFix] getChat load failed — aborted safely without overwriting save:', error);\n        if (characters[this_chid]?.chat) {\n            try { toastr?.error?.('Không thể tải file chat (đã chặn ghi đè để bảo vệ file save!). Hãy thử lại hoặc dùng ⚡ Import >500MB.'); } catch {}\n            return;\n        }\n        await getChatResult();\n    }\n}";
        const oldTrimmed = '    const trimmedChat = Array.isArray(chatData)\n        ? chatData\n        : (mesId !== undefined && mesId >= 0 && mesId < chat.length)\n            ? chat.slice(0, Number(mesId) + 1)\n            : chat.slice();\n\n    /** @type {ChatHeader} */\n    const chatHeader = {';
        if (!out.includes('let _stIsChatLoading') && out.includes(oldGetChatHdr) && out.includes(oldGetChatTail)) {
            out = out
                .replace(oldGetChatHdr, () => 'let _stIsChatLoading = false;\nexport async function getChat() {\n    _stIsChatLoading = true;\n    try {')
                .replace(oldGetChatTail, () => `${oldGetChatTail.slice(0, -2)} finally {\n        _stIsChatLoading = false;\n    }\n}`);
            changed = true;
        }
        if (out.includes(oldTrimmed)) {
            out = out.replace(oldTrimmed, () => `    const trimmedChat = Array.isArray(chatData)\n        ? chatData\n        : (mesId !== undefined && mesId >= 0 && mesId < chat.length)\n            ? chat.slice(0, Number(mesId) + 1)\n            : chat.slice();\n\n${SAFE_GUARD_BLOCK}\n\n    /** @type {ChatHeader} */\n    const chatHeader = {`);
            changed = true;
        }
    }

    return { content: out, changed };
}

/**
 * Captures `_stSnapAvatar` / `_stSnapCharName` in `saveChat()` for both ST 1.20.1+ and ST <= 1.19
 * and replaces live `characters[this_chid]` reads inside `saveChat()` with the snapshot.
 * @param {string} src
 * @returns {{ content: string, changed: boolean }}
 */
function ensureSaveChatSnapshot(src) {
    let out = src;
    let changed = false;

    if (!out.includes('const _stSnapAvatar =')) {
        const snapSpecs = [
            [
                "    const metadata = { ...chat_metadata, ...(withMetadata || {}) };\n    const fileName = chatName ?? characters[this_chid]?.chat;\n    const characterId = this_chid;\n    const chatId = getCurrentChatId();\n    const isLoadStarted = watchChatLoads();\n\n    if (!fileName && name2 === neutralCharacterName) {\n        // TODO: Do something for a temporary chat with no character.\n        return;\n    }\n\n    if (!fileName) {\n        console.warn('saveChat called without chat_name and no chat file found');\n        return;\n    }\n\n    // A chat snapshot passed in is saved as given. The chat in memory is incomplete while a chat loads.\n    if (isChatLoading && !Array.isArray(chatData)) {\n        console.warn('saveChat skipped: the chat is still loading');\n        return;\n    }\n\n    characters[this_chid].date_last_chat = Date.now();",
                () => "    const _stSnapChar = characters[this_chid];\n    const _stSnapAvatar = String(_stSnapChar?.avatar || '');\n    const _stSnapCharName = String(_stSnapChar?.name || '');\n    const metadata = { ...chat_metadata, ...(withMetadata || {}) };\n    const fileName = chatName ?? _stSnapChar?.chat;\n    const characterId = this_chid;\n    const chatId = getCurrentChatId();\n    const isLoadStarted = watchChatLoads();\n\n    if (!fileName && name2 === neutralCharacterName) {\n        // TODO: Do something for a temporary chat with no character.\n        return false;\n    }\n\n    if (!fileName || !_stSnapAvatar) {\n        console.warn('saveChat called without chat_name or character snapshot');\n        return false;\n    }\n\n    // A chat snapshot passed in is saved as given. The chat in memory is incomplete while a chat loads.\n    if (isChatLoading && !Array.isArray(chatData)) {\n        console.warn('saveChat skipped: the chat is still loading');\n        return false;\n    }\n\n    if (_stSnapChar) _stSnapChar.date_last_chat = Date.now();",
            ],
        ];
        const snapUpdated = applyAnchorReplacements(out, snapSpecs);
        if (snapUpdated) {
            out = snapUpdated;
            changed = true;
        } else {
            const saveFn = findFunctionBlock(out, 'saveChat');
            if (saveFn && !saveFn.bodyText.includes('const _stSnapAvatar =')) {
                const legacyHeaderRe = /    const metadata = \{ \.\.\.chat_metadata, \.\.\.\(withMetadata \|\| \{\}\) \};\r?\n    const fileName = chatName \?\? characters\[this_chid\]\?\.chat;/;
                if (legacyHeaderRe.test(saveFn.bodyText)) {
                    let body = saveFn.bodyText.replace(
                        legacyHeaderRe,
                        () => [
                            '    const _stSnapChar = characters[this_chid];',
                            "    const _stSnapAvatar = String(_stSnapChar?.avatar || '');",
                            "    const _stSnapCharName = String(_stSnapChar?.name || '');",
                            '    const metadata = { ...chat_metadata, ...(withMetadata || {}) };',
                            '    const fileName = chatName ?? _stSnapChar?.chat;',
                        ].join('\n'),
                    );
                    body = body
                        .replace(
                            /if \(!fileName\) \{\r?\n(\s*)console\.warn\('saveChat called without chat_name and no chat file found'\);\r?\n(\s*)return(?: false)?;\r?\n(\s*)\}/,
                            "if (!fileName || !_stSnapAvatar) {\n$1console.warn('saveChat called without chat_name or character snapshot');\n$2return false;\n$3}",
                        )
                        .replace(
                            'characters[this_chid].date_last_chat = Date.now();',
                            'if (_stSnapChar) _stSnapChar.date_last_chat = Date.now();',
                        );
                    out = out.slice(0, saveFn.bodyStart) + body + out.slice(saveFn.bodyEnd);
                    changed = true;
                }
            }
        }
    }

    if (out.includes("const _stSnapAvatar = String(_stSnapChar?.avatar || '');")) {
        const saveFn = findFunctionBlock(out, 'saveChat');
        if (saveFn) {
            let body = saveFn.bodyText;
            const liveReplacements = [
                ["avatar_url: String((typeof _stSnapAvatar !== 'undefined' && _stSnapAvatar) ? _stSnapAvatar : (characters[this_chid]?.avatar || '')),", 'avatar_url: _stSnapAvatar,'],
                ["ch_name: (typeof _stSnapCharName !== 'undefined' && _stSnapCharName) ? _stSnapCharName : characters[this_chid]?.name,", 'ch_name: _stSnapCharName,'],
                ["avatar_url: (typeof _stSnapAvatar !== 'undefined' && _stSnapAvatar) ? _stSnapAvatar : characters[this_chid]?.avatar,", 'avatar_url: _stSnapAvatar,'],
                ["avatar_url: String(characters[this_chid].avatar || ''),", 'avatar_url: _stSnapAvatar,'],
                ["avatar_url: String(characters[this_chid]?.avatar || ''),", 'avatar_url: _stSnapAvatar,'],
                ['                    ch_name: characters[this_chid].name,', '                    ch_name: _stSnapCharName,'],
                ['                    ch_name: characters[this_chid]?.name,', '                    ch_name: _stSnapCharName,'],
                ['                    avatar_url: characters[this_chid].avatar,', '                    avatar_url: _stSnapAvatar,'],
                ['                    avatar_url: characters[this_chid]?.avatar,', '                    avatar_url: _stSnapAvatar,'],
                ['avatarUrl: characters[this_chid]?.avatar,', 'avatarUrl: _stSnapAvatar,'],
                ['avatarUrl: characters[this_chid].avatar,', 'avatarUrl: _stSnapAvatar,'],
            ];
            for (const [oldLive, newSnap] of liveReplacements) {
                if (body.includes(oldLive)) {
                    body = body.replaceAll(oldLive, newSnap);
                }
            }
            if (body !== saveFn.bodyText) {
                out = out.slice(0, saveFn.bodyStart) + body + out.slice(saveFn.bodyEnd);
                changed = true;
            }
        }
    }

    return { content: out, changed };
}

/**
 * Rewrites matching top-level `return` statements directly inside the first block matching `headerSnippet`.
 * @param {string} body
 * @param {string} headerSnippet
 * @param {RegExp} patternRe
 * @param {string} replacement
 * @returns {string}
 */
function replaceTopLevelReturnInIfBlock(body, headerSnippet, patternRe, replacement) {
    const headerIdx = body.indexOf(headerSnippet);
    if (headerIdx < 0) return body;
    const braceRel = headerSnippet.lastIndexOf('{');
    if (braceRel < 0) return body;
    const openBrace = headerIdx + braceRel;
    const slice = body.slice(openBrace);
    const tokens = tokenizeJs(slice);
    /** @type {Array<{ start: number, end: number }>} */
    const edits = [];
    let depth = 0;

    for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.type === 'punct' && tok.value === '{') {
            depth++;
            continue;
        }
        if (tok.type === 'punct' && tok.value === '}') {
            depth--;
            if (depth === 0) break;
            continue;
        }
        if (depth !== 1 || tok.type !== 'keyword' || tok.value !== 'return') continue;
        const next = tokens[i + 1];
        if (!next) continue;
        let stmtEnd = -1;
        if (next.type === 'punct' && next.value === ';') {
            stmtEnd = next.end;
        } else if (
            (next.value === 'true' || next.value === 'false' || next.value === 'null')
            && tokens[i + 2]?.type === 'punct'
            && tokens[i + 2]?.value === ';'
        ) {
            stmtEnd = tokens[i + 2].end;
        }
        if (stmtEnd < 0) continue;
        const stmtText = slice.slice(tok.start, stmtEnd);
        if (patternRe.test(stmtText)) {
            edits.push({ start: openBrace + tok.start, end: openBrace + stmtEnd });
        }
    }

    if (edits.length === 0) return body;
    let out = body;
    for (let i = edits.length - 1; i >= 0; i--) {
        out = out.slice(0, edits[i].start) + replacement + out.slice(edits[i].end);
    }
    return out;
}

/**
 * @param {string} src
 * @returns {{ content: string, changed: boolean }}
 */
function patchSaveReliabilityV1556(src) {
    let out = src;
    let changed = false;

    const snapRes = ensureSaveChatSnapshot(out);
    if (snapRes.changed) {
        out = snapRes.content;
        changed = true;
    }

    const coreFn = findFunctionBlock(out, '_stSaveChatConditionalCore');
    if (coreFn && !coreFn.bodyText.includes('_stSaveReliabilityV1556')) {
        let body = coreFn.bodyText;
        const hasBodyLogic = body.includes('waitUntilCondition') || body.includes('saveChat(');
        if (hasBodyLogic) {
            body = body.replace(
                /waitUntilCondition\(([^,\n]+),\s*DEFAULT_SAVE_EDIT_TIMEOUT,\s*100\)/,
                'waitUntilCondition($1, Math.max(DEFAULT_SAVE_EDIT_TIMEOUT, 30000), 100)',
            );
            body = body.replace(
                /(console\.warn\('Timeout waiting for chat to save'\);\r?\n[ \t]*)return;/,
                '$1return false;',
            );
            body = body.replace(
                /(if \(!isSameChat\(\)\) \{\r?\n[ \t]*)return;/,
                '$1return false;',
            );
            let trackedSaveRes = false;
            if (body.includes('await Promise.race([savePromise, saveTimeout]);')) {
                body = body.replace(
                    /(    try \{\r?\n        cancelDebouncedChatSave\(\);)/,
                    '    let _stSaveRes;\n$1',
                );
                body = body.replace(
                    'await Promise.race([savePromise, saveTimeout]);',
                    '_stSaveRes = await Promise.race([savePromise, saveTimeout]);',
                );
                trackedSaveRes = body.includes('let _stSaveRes;');
            } else if (/if \(selected_group\) \{\r?\n\s*await saveGroupChat\(([^)]*)\);\r?\n\s*\} else \{\r?\n\s*await saveChat\(([^)]*)\);\r?\n\s*\}/.test(body)) {
                body = body.replace(
                    /(    try \{\r?\n        cancelDebouncedChatSave\(\);)/,
                    '    let _stSaveRes;\n$1',
                );
                body = body.replace(
                    /if \(selected_group\) \{\r?\n\s*await saveGroupChat\(([^)]*)\);\r?\n\s*\} else \{\r?\n\s*await saveChat\(([^)]*)\);\r?\n\s*\}/,
                    '_stSaveRes = selected_group ? await saveGroupChat($1) : await saveChat($2);',
                );
                trackedSaveRes = body.includes('let _stSaveRes;');
            }
            if (trackedSaveRes) {
                if (body.includes('if (isSameChat() && !isChatLoading) {')) {
                    body = body.replace(
                        'if (isSameChat() && !isChatLoading) {',
                        'if (_stSaveRes !== false && isSameChat() && !isChatLoading) {',
                    );
                } else {
                    body = body.replace(
                        /(        saveTokenCache\(\);\r?\n        saveItemizedPrompts\([^)]*\);)/,
                        '        if (_stSaveRes !== false) {\n$1\n        }',
                    );
                }
                body = body.replace(
                    /(console\.error\('Error saving chat', error\);)/,
                    '$1\n        _stSaveRes = false;',
                );
                body = body.replace(/\s*$/, '\n    return _stSaveRes !== false;\n');
            }
        }
        body = body.replace(/^\r?\n?/, '\n    /* _stSaveReliabilityV1556 */\n');
        out = out.slice(0, coreFn.bodyStart) + body + out.slice(coreFn.bodyEnd);
        changed = true;
    }

    const saveFn = findFunctionBlock(out, 'saveChat');
    if (saveFn) {
        let body = saveFn.bodyText;
        body = body.replace(
            /(if \(chatLoadFailed\) \{\r?\n[ \t]*)return;/,
            '$1return false;',
        );
        body = body.replace(
            /(Blocked unsafe saveChat\(\) while loading\/uninitialized to protect save:', fileName\);\r?\n[ \t]*)return;/,
            '$1return false;',
        );
        body = body.replace(
            /(saveChat skipped: another character is selected for a moment'\);\r?\n[ \t]*)return;/,
            '$1return false;',
        );
        body = replaceTopLevelReturnInIfBlock(
            body,
            'if (!fileName && name2 === neutralCharacterName) {',
            /^return;$/,
            'return false;',
        );
        body = body.replace(
            /(if \(!fileName(?: \|\| !_stSnapAvatar)?\) \{\r?\n[ \t]*console\.warn\('saveChat called without chat_name[^']*'\);\r?\n[ \t]*)return;/,
            '$1return false;',
        );
        body = body.replace(
            /(if \(isChatLoading && !Array\.isArray\(chatData\)\) \{\r?\n[ \t]*console\.warn\('saveChat skipped: the chat is still loading'\);\r?\n[ \t]*)return;/,
            '$1return false;',
        );
        if (body.includes('_stEnqueueClientChatSave(_stSaveQueueKey,')) {
            body = replaceTopLevelReturnInIfBlock(body, 'if (_v8Delta?.handled) {', /^return(?: true)?;$/, 'return null;');
            body = replaceTopLevelReturnInIfBlock(body, 'if (result.ok) {', /^return(?: true)?;$/, 'return null;');
            body = body.replace(
                'if (!_stFailedResult) return;',
                'if (!_stFailedResult) return true;',
            );
        } else {
            body = replaceTopLevelReturnInIfBlock(body, 'if (_v8Delta?.handled) {', /^return;$/, 'return true;');
            body = replaceTopLevelReturnInIfBlock(body, 'if (result.ok) {', /^return;$/, 'return true;');
        }
        body = body.replace(
            /([ \t]*)return await (reloadAfterChatLoadError\([^;\n]*\));/,
            '$1await $2;\n$1return false;',
        );
        body = body.replace(
            /(window\.location\.reload\(\);\r?\n[ \t]*)return;/g,
            '$1return false;',
        );
        body = body.replace(
            /(if \(errorData\?\.error === 'integrity' && !force\) \{\r?\n[ \t]*)return;/,
            '$1return false;',
        );
        body = body.replace(
            /^([ \t]*)(await saveChat\(\{ chatName: fileName, withMetadata: metadata, mesId, force: true, chatData: trimmedChat \}\);)/m,
            '$1return $2',
        );
        body = body.replace(
            /(\r?\n)(    \} catch \(error\) \{)/,
            (match, nl, catchLine, offset) => {
                const beforeCatch = body.slice(0, offset);
                const lastLine = beforeCatch.split(/\r?\n/).pop()?.trim() || '';
                if (/^(?:return|throw)\b/.test(lastLine)) return match;
                return `${nl}        return false;${nl}${catchLine}`;
            },
        );
        body = body.replace(
            /(\} catch \(error\) \{\r?\n[ \t]*console\.error\(error\);\r?\n[ \t]*toastr\.error\(t`Check the server connection and reload the page to prevent data loss\.`, t`Chat could not be saved`\);)(\r?\n[ \t]*\})/,
            '$1\n        return false;$2',
        );
        if (body !== saveFn.bodyText) {
            out = out.slice(0, saveFn.bodyStart) + body + out.slice(saveFn.bodyEnd);
            changed = true;
        }
    }

    const closeFn = findFunctionBlock(out, 'closeCurrentChat');
    if (closeFn) {
        let body = closeFn.bodyText;
        if (!body.includes("typeof chatSaveTimeout !== 'undefined' && chatSaveTimeout")) {
            const waitRe = /([ \t]*)await waitUntilCondition\([^;\n]*debounce_timeout\.extended,\s*10\)(?:\.catch\(\(\) => \{\}\))?;/;
            const hadWait = waitRe.test(body);
            if (hadWait) {
                body = body.replace(
                    waitRe,
                    "$1await waitUntilCondition(() => !isChatSaving && (typeof _stActiveChatSaves === 'undefined' || _stActiveChatSaves === 0), Math.max(debounce_timeout.extended, 15000), 10).catch(() => {});",
                );
            }
            const clearRe = /([ \t]*)await clearChat\(\{ clearData: true \}\);/;
            if (clearRe.test(body)) {
                const flushLines = [
                    ...(hadWait ? [] : ["$1await waitUntilCondition(() => !isChatSaving && (typeof _stActiveChatSaves === 'undefined' || _stActiveChatSaves === 0), Math.max(debounce_timeout.extended, 15000), 10).catch(() => {});"]),
                    "$1if (typeof chatSaveTimeout !== 'undefined' && chatSaveTimeout) {",
                    '$1    cancelDebouncedChatSave();',
                    '$1    await saveChatConditional();',
                    '$1}',
                    "$1if (typeof _stAwaitCoalescedChatSaveIdleV12 === 'function') await _stAwaitCoalescedChatSaveIdleV12();",
                    '$1await clearChat({ clearData: true });',
                ].join('\n');
                body = body.replace(clearRe, flushLines);
            }
        } else if (!body.includes('_stAwaitCoalescedChatSaveIdleV12')) {
            body = body.replace(
                /([ \t]*)await clearChat\(\{ clearData: true \}\);/,
                "$1if (typeof _stAwaitCoalescedChatSaveIdleV12 === 'function') await _stAwaitCoalescedChatSaveIdleV12();\n$1await clearChat({ clearData: true });",
            );
        }
        if (body !== closeFn.bodyText) {
            out = out.slice(0, closeFn.bodyStart) + body + out.slice(closeFn.bodyEnd);
            changed = true;
        }
    }

    return { content: out, changed };
}

/**
 * @param {string} src
 * @returns {{ content: string, changed: boolean }}
 */
function patchIntegrityAndSwitchGuards(src) {
    let out = src;
    let changed = false;

    const hasFixedSelectOrder = /await\s+clearChat\s*\(\s*\{\s*clearData\s*:\s*true\s*\}\s*\)\s*;(?:\s*if\s*\(\s*isOpenOutdated\s*\(\s*\)\s*\)\s*\{\s*return;\s*\})?\s*setCharacterId\s*\(\s*undefined\s*\)/.test(out);
    if (!hasFixedSelectOrder) {
        if (out.includes(SELECT_CHAR_ORDER_V120_OLD)) {
            out = out.replace(SELECT_CHAR_ORDER_V120_OLD, () => SELECT_CHAR_ORDER_V120_NEW);
            changed = true;
        } else if (out.includes(SELECT_CHAR_ORDER_OLD)) {
            out = out.replace(SELECT_CHAR_ORDER_OLD, () => SELECT_CHAR_ORDER_NEW);
            changed = true;
        } else {
            const stFlex = replaceTokenSequence(out, SELECT_CHAR_ORDER_OLD, null, SELECT_CHAR_ORDER_NEW);
            if (stFlex.ok && stFlex.content !== out) {
                out = stFlex.content;
                changed = true;
            }
        }
    }

    if (!/_stIsChatLoading\s*=\s*false\s*;\s*await\s+getChatResult\s*\(\s*\)/.test(out)) {
        const stPre = replaceTokenSequence(out, PRE_RESULT_OLD, null, PRE_RESULT_NEW);
        if (stPre.ok && stPre.content !== out) {
            out = stPre.content;
            changed = true;
        }
    }

    const oldGuard0Only = "    if (!force && chatData === undefined && (\n        (typeof _stIsChatLoading !== 'undefined' && _stIsChatLoading) ||\n        (trimmedChat.length === 0 && !metadata?.integrity) ||\n        (trimmedChat.length === 1 && !metadata?.integrity && (trimmedChat[0]?.mes === '...' || !trimmedChat[0]?.name))\n    )) {";
    if (out.includes(oldGuard0Only)) {
        out = out.replace(oldGuard0Only, () => "    if (!force && chatData === undefined && (\n        (typeof _stIsChatLoading !== 'undefined' && _stIsChatLoading) ||\n        (typeof _stIsClearingChat !== 'undefined' && _stIsClearingChat) ||\n        (trimmedChat.length === 0 && (!metadata?.integrity || !chat_metadata?.integrity)) ||\n        (trimmedChat.length === 1 && !metadata?.integrity && (trimmedChat[0]?.mes === '...' || !trimmedChat[0]?.name))\n    )) {");
        changed = true;
    } else if (out.includes('(trimmedChat.length === 0 && !metadata?.integrity)')) {
        out = out.replaceAll(
            '(trimmedChat.length === 0 && !metadata?.integrity)',
            '(trimmedChat.length === 0 && (!metadata?.integrity || !chat_metadata?.integrity))',
        );
        changed = true;
    }

    const oldGuardBlockRe = /    \/\/ \[ST-LagFix[^\n]*_stChatLoadSaveGuardV7\r?\n    if \(!force && chatData === undefined && trimmedChat\.length === 0 && \(_stIsChatLoading \|\| !chat_metadata\?\.integrity\)\) \{\r?\n[\s\S]*?        return;\r?\n    \}/;
    if (oldGuardBlockRe.test(out)) {
        out = out.replace(oldGuardBlockRe, () => SAFE_GUARD_BLOCK);
        changed = true;
    }

    if (!out.includes('_stSaveIntegrityGuardV1132') || !out.includes('_stSaveIntegrityGuardV1131') || out.includes('avatar_url: String(characters[this_chid].avatar') || out.includes('                    ch_name: characters[this_chid].name,')) {
        const saveFn = findFunctionBlock(out, 'saveChat');
        if (!out.includes('_stSaveIntegrityGuardV1132') && saveFn) {
            out = out.slice(0, saveFn.start) + `${SAVE_GUARD_HELPERS_V1132}\n` + out.slice(saveFn.start);
            changed = true;
        }

        const snapRes = ensureSaveChatSnapshot(out);
        if (snapRes.changed) {
            out = snapRes.content;
            changed = true;
        }

        const loadingCheckLine = "        (typeof _stIsChatLoading !== 'undefined' && _stIsChatLoading) ||";
        if (out.includes(loadingCheckLine) && !out.includes("(typeof _stIsClearingChat !== 'undefined' && _stIsClearingChat)")) {
            out = out.replace(loadingCheckLine, `${loadingCheckLine}\n        (typeof _stIsClearingChat !== 'undefined' && _stIsClearingChat) ||`);
            changed = true;
        }

        const qWrap = wrapSaveChatNetworkQueue(out);
        if (qWrap.changed) {
            out = qWrap.content;
            changed = true;
        }

        const ccWrap = wrapClearChatWithFlag(out);
        if (ccWrap.changed) {
            out = ccWrap.content;
            changed = true;
        }

        const waitBothCond = "!isChatSaving && (typeof _stActiveChatSaves === 'undefined' || _stActiveChatSaves === 0)";
        const selGuardOlds = [
            "    if (isChatSaving) {\n        await waitUntilCondition(() => !isChatSaving, 1800, 15).catch(() => {});\n    }\n    if (isChatSaving) {\n        toastr.info(t`Please wait until the chat is saved before switching characters.`, t`Your chat is still saving...`);\n        return;\n    }",
            "    if (isChatSaving) {\n        toastr.info(t`Please wait until the chat is saved before switching characters.`, t`Your chat is still saving...`);\n        return;\n    }",
        ];
        const selGuardNew = `    if (isChatSaving || (typeof _stActiveChatSaves !== 'undefined' && _stActiveChatSaves > 0)) {\n        await waitUntilCondition(() => ${waitBothCond}, 5000, 15).catch(() => {});\n    }\n    if (isChatSaving || (typeof _stActiveChatSaves !== 'undefined' && _stActiveChatSaves > 0)) {\n        toastr.info(t\`Please wait until the chat is saved before switching characters.\`, t\`Your chat is still saving...\`);\n        return;\n    }`;
        for (const oldGuard of selGuardOlds) {
            if (out.includes(oldGuard)) {
                out = out.replace(oldGuard, () => selGuardNew);
                changed = true;
                break;
            }
        }

        const doNewOldV120 = "    await waitUntilCondition(() => !isChatSaving, debounce_timeout.extended, 10);\n    if (isOpenOutdated()) {\n        return;\n    }\n    await clearChat({ clearData: true });\n\n    chat_file_for_del = getCurrentChatDetails()?.sessionName;\n\n    // Make it easier to find in backups\n    if (deleteCurrentChat) {\n        await saveChatConditional();\n    }";
        const doNewNewV120 = `    await waitUntilCondition(() => ${waitBothCond}, debounce_timeout.extended, 10).catch(() => {});\n    if (isOpenOutdated()) {\n        return;\n    }\n    chat_file_for_del = getCurrentChatDetails()?.sessionName;\n\n    if (deleteCurrentChat && chat.length > 0) {\n        await saveChatConditional();\n    }\n    await clearChat({ clearData: true });`;
        const doNewOld = "    await waitUntilCondition(() => !isChatSaving, debounce_timeout.extended, 10);\n    await clearChat({ clearData: true });\n\n    chat_file_for_del = getCurrentChatDetails()?.sessionName;\n\n    // Make it easier to find in backups\n    if (deleteCurrentChat) {\n        await saveChatConditional();\n    }";
        const doNewNew = `    await waitUntilCondition(() => ${waitBothCond}, debounce_timeout.extended, 10).catch(() => {});\n    chat_file_for_del = getCurrentChatDetails()?.sessionName;\n\n    if (deleteCurrentChat && chat.length > 0) {\n        await saveChatConditional();\n    }\n    await clearChat({ clearData: true });`;
        if (out.includes(doNewOldV120)) {
            out = out.replace(doNewOldV120, () => doNewNewV120);
            changed = true;
        } else if (out.includes(doNewOld)) {
            out = out.replace(doNewOld, () => doNewNew);
            changed = true;
        }

        for (const plainWait of [
            '    await waitUntilCondition(() => !isChatSaving, debounce_timeout.extended, 10);',
            '        await waitUntilCondition(() => !isChatSaving, debounce_timeout.extended, 10);',
        ]) {
            if (out.includes(plainWait)) {
                const indent = plainWait.startsWith('        ') ? '        ' : '    ';
                out = out.replaceAll(plainWait, `${indent}await waitUntilCondition(() => ${waitBothCond}, debounce_timeout.extended, 10).catch(() => {});`);
                changed = true;
            }
        }

        const reloadOld = 'export async function reloadCurrentChatUnsafe() {\n    preserveNeutralChat();\n    await clearChat({ clearData: true });';
        if (out.includes(reloadOld)) {
            out = out.replace(reloadOld, () => `export async function reloadCurrentChatUnsafe() {\n    preserveNeutralChat();\n    await waitUntilCondition(() => ${waitBothCond}, debounce_timeout.extended, 10).catch(() => {});\n    await clearChat({ clearData: true });`);
            changed = true;
        }
    }

    return { content: out, changed };
}

/**
 * @param {string} src
 * @returns {{ content: string, changed: boolean }}
 */
function patchPreSendSpeedups(src) {
    let out = src;
    let changed = false;

    if (!out.includes('_stSubParamsFastSkipV119')) {
        const oldSubHdr = "export function substituteParamsLegacy(content, _name1, _name2, _original, _group, _replaceCharacterCard = true, additionalMacro = {}, postProcessFn = (x) => x) {\n    if (!content) {\n        return '';\n    }";
        if (out.includes(oldSubHdr)) {
            out = out.replace(oldSubHdr, () => `${oldSubHdr}\n    // [ST-LagFix v11.9.0] _stSubParamsFastSkipV119\n    if (typeof content === 'string' && !content.includes('{{')) return content;`);
            changed = true;
        }
    }

    if (!out.includes('_stSkipOaiShadowTokV119')) {
        const oldTok1 = '    let tokenCount = await getMessagesTokenCount();';
        const oldTok2 = '    tokenCount = await getMessagesTokenCount();\n    let count_exm_add = 0;\n    if (!power_user.pin_examples) {';
        if (out.includes(oldTok1)) {
            out = out.replace(oldTok1, () => "    // [ST-LagFix v11.9.0] _stSkipOaiShadowTokV119\n    let tokenCount = main_api === 'openai' ? 0 : await getMessagesTokenCount();");
            changed = true;
        }
        if (out.includes(oldTok2)) {
            out = out.replace(oldTok2, () => "    tokenCount = main_api === 'openai' ? 0 : await getMessagesTokenCount();\n    let count_exm_add = 0;\n    if (main_api !== 'openai' && !power_user.pin_examples) {");
            changed = true;
        }
    }

    const hasNativeLoadState = /\b(?:let|var|const)\s+isChatLoading\b/.test(out)
        && /\b(?:let|var|const)\s+chatLoadFailed\b/.test(out);

    const brokenV120Re = /export async function saveChatConditional\(\) \{\r?\n    return await _stSaveChatConditionalCore\(\{ newChat \}\);\r?\n\}\r?\n\r?\n(?:\/\/ \[ST-LagFix[^\n]*_stPreSendSaveOptV119\r?\n)?async function _stSaveChatConditionalCore\(\) \{[\s\S]*?if \(chatLoadFailed\) \{\r?\n        return new Promise\(\(\) => \{ \}\);\r?\n    \}\r?\n\}/;
    if (brokenV120Re.test(out)) {
        const cleanSlice = SAVE_CHAT_COND_CORE_V120.slice(
            SAVE_CHAT_COND_CORE_V120.indexOf('export async function saveChatConditional() {'),
        );
        out = out.replace(brokenV120Re, () => cleanSlice);
        changed = true;
    }

    if (!hasNativeLoadState && out.includes('_stRunCoalescedChatSaveV12({')) {
        const nextOut = out
            .replace(
                /(export async function saveChatConditional\([\s\S]{0,600}?)(\bisChatLoading,)/,
                "$1isChatLoading: (typeof isChatLoading !== 'undefined' && Boolean(isChatLoading)) || (typeof _stIsChatLoading !== 'undefined' && Boolean(_stIsChatLoading)),",
            )
            .replace(
                /(export async function saveChatConditional\([\s\S]{0,600}?)(getChatLoadFailed:\s*\(\)\s*=>\s*chatLoadFailed,)/,
                "$1getChatLoadFailed: () => typeof chatLoadFailed !== 'undefined' && Boolean(chatLoadFailed),",
            );
        if (nextOut !== out) {
            out = nextOut;
            changed = true;
        }
    }

    if (!hasNativeLoadState && out.includes('_stPreSendSaveOptV119')) {
        const nextOut = out
            .replace(
                /const _stFp = !isChatLoading &&/,
                "const _stFp = !(typeof isChatLoading !== 'undefined' && isChatLoading) && !(typeof _stIsChatLoading !== 'undefined' && _stIsChatLoading) &&",
            )
            .replace(
                /if \(_stFp && !chatLoadFailed\) \{/,
                "if (_stFp && !(typeof chatLoadFailed !== 'undefined' && chatLoadFailed)) {",
            );
        if (nextOut !== out) {
            out = nextOut;
            changed = true;
        }
    }

    if (!out.includes('_stPreSendSaveOptV119')) {
        const helperV120 = 'async function _stSaveChatConditionalCore({ newChat = false } = {}) {';
        const helperV119 = 'async function _stSaveChatConditionalCore() {';
        const activeHelper = out.includes(helperV120) ? helperV120 : (out.includes(helperV119) ? helperV119 : null);
        const wrapV120 = 'export async function saveChatConditional({ newChat = false } = {}) {\n    return await _stSaveChatConditionalCore({ newChat });\n}';
        const wrapV119 = 'export async function saveChatConditional() {\n    return await _stSaveChatConditionalCore();\n}';
        const activeWrap = out.includes(wrapV120) ? wrapV120 : (out.includes(wrapV119) ? wrapV119 : null);
        const isV120 = activeHelper === helperV120;
        if (activeHelper && activeWrap) {
            out = out
                .replace(activeHelper, () => `// [ST-LagFix v11.9.0] _stPreSendSaveOptV119\n${activeHelper}`)
                .replace(activeWrap, () => buildSaveChatConditionalWrapper(isV120));
            changed = true;
        }
        const oldPushSave = '        chat.push(message);\n        await saveChatConditional();\n        const chat_id = (chat.length - 1);';
        if (out.includes(oldPushSave)) {
            out = out.replace(oldPushSave, () => "        chat.push(message);\n        const _stPreSendSaveP = saveChatConditional().catch((err) => { console.warn('[ST-LagFix] pre-send save error:', err); });\n        if (typeof window !== 'undefined') window.__ST_ACTIVE_PRESEND_SAVE__ = _stPreSendSaveP;\n        const chat_id = (chat.length - 1);");
            changed = true;
        }
    }

    return { content: out, changed };
}

/**
 * Patches opt-in thin-client headers on `/api/chats/get` & `/api/characters/all`
 * and local initial render cap in `printMessages()` without mutating `power_user.chat_truncation`.
 * @param {string} src
 * @returns {{ content: string, changed: boolean }}
 */
function patchThinClientHooks(src) {
    let out = src;
    let changed = false;

    const oldGetChatHdr = [
        "        const response = await fetch('/api/chats/get', {",
        "            method: 'POST',",
        "            headers: { ...getRequestHeaders(), 'X-ST-NDJSON': '1' },",
    ].join('\n');
    if (out.includes(oldGetChatHdr)) {
        out = out.replace(
            oldGetChatHdr,
            () => [
                "        const response = await fetch('/api/chats/get', {",
                "            method: 'POST',",
                "            headers: { ...getRequestHeaders(), 'X-ST-NDJSON': '1', ...(globalThis.__ST_IOS_THIN_CLIENT__ === true ? { 'X-ST-Thin': '1' } : {}) },",
            ].join('\n'),
        );
        changed = true;
    }

    if (!/\/api\/chats\/get[\s\S]{0,500}X-ST-Mobile-Hydrate/.test(out)) {
        const getChatCacheAnchor = [
            "        const response = await fetch('/api/chats/get', {",
            "            method: 'POST',",
            "            headers: { ...getRequestHeaders(), 'X-ST-NDJSON': '1', ...(globalThis.__ST_IOS_THIN_CLIENT__ === true ? { 'X-ST-Thin': '1' } : {}) },",
            "            cache: 'no-cache',",
        ].join('\n');
        if (out.includes(getChatCacheAnchor)) {
            out = out.replace(
                getChatCacheAnchor,
                () => [
                    getChatCacheAnchor,
                    "            ...((globalThis.__ST_IOS_THIN_CLIENT__ === true && (typeof localStorage === 'undefined' || localStorage?.getItem?.('st_sb_mobile_hydrate_v1') !== 'off')) ? { headers: { ...getRequestHeaders(), 'X-ST-NDJSON': '1', 'X-ST-Thin': '1', 'X-ST-Mobile-Hydrate': '1' } } : {}),",
                ].join('\n'),
            );
            changed = true;
        }
    }

    if (!out.includes('_stThinCharsFetchV141')) {
        const oldGetCharsFetch = [
            'export async function getCharacters() {',
            "    const response = await fetch('/api/characters/all', {",
            "        method: 'POST',",
            '        headers: getRequestHeaders(),',
            '        body: JSON.stringify({}),',
            '    });',
        ].join('\n');
        const newGetCharsFetch = [
            'export async function getCharacters() {',
            '    // [ST-LagFix v14.1.0] _stThinCharsFetchV141',
            "    const response = await fetch('/api/characters/all', {",
            "        method: 'POST',",
            "        headers: globalThis.__ST_IOS_THIN_CLIENT__ === true ? { ...getRequestHeaders(), 'X-ST-Thin-Chars': '1' } : getRequestHeaders(),",
            '        body: JSON.stringify({}),',
            '    });',
        ].join('\n');
        if (out.includes(oldGetCharsFetch)) {
            out = out.replace(oldGetCharsFetch, () => newGetCharsFetch);
            changed = true;
        } else {
            const fn = findFunctionBlock(out, 'getCharacters');
            const fetchAnchor = "    const response = await fetch('/api/characters/all', {\n        method: 'POST',\n        headers: getRequestHeaders(),";
            if (fn && fn.bodyText.includes(fetchAnchor)) {
                const updatedBody = fn.bodyText.replace(
                    fetchAnchor,
                    () => "    // [ST-LagFix v14.1.0] _stThinCharsFetchV141\n    const response = await fetch('/api/characters/all', {\n        method: 'POST',\n        headers: globalThis.__ST_IOS_THIN_CLIENT__ === true ? { ...getRequestHeaders(), 'X-ST-Thin-Chars': '1' } : getRequestHeaders(),",
                );
                out = out.slice(0, fn.bodyStart) + updatedBody + out.slice(fn.bodyEnd);
                changed = true;
            }
        }
    }

    if (!out.includes('_stLocalPrintCapV141')) {
        const oldPrintHdr = [
            'export async function printMessages() {',
            '    let startIndex = 0;',
            '    let count = power_user.chat_truncation || Number.MAX_SAFE_INTEGER;',
        ].join('\n');
        const newPrintHdr = [
            'export async function printMessages() {',
            '    let startIndex = 0;',
            '    let count = power_user.chat_truncation || Number.MAX_SAFE_INTEGER;',
            '    // [ST-LagFix v14.1.0] _stLocalPrintCapV141',
            '    const _stLocalCap = Number(globalThis.__ST_LOCAL_CHAT_TRUNCATION__) || 0;',
            '    if (Number.isFinite(_stLocalCap) && _stLocalCap >= 1) count = Math.min(count, Math.floor(_stLocalCap));',
        ].join('\n');
        if (out.includes(oldPrintHdr)) {
            out = out.replace(oldPrintHdr, () => newPrintHdr);
            changed = true;
        } else {
            const fn = findFunctionBlock(out, 'printMessages');
            const countLine = '    let count = power_user.chat_truncation || Number.MAX_SAFE_INTEGER;';
            if (fn && fn.bodyText.includes(countLine)) {
                const updatedBody = fn.bodyText.replace(
                    countLine,
                    () => [
                        countLine,
                        '    // [ST-LagFix v14.1.0] _stLocalPrintCapV141',
                        '    const _stLocalCap = Number(globalThis.__ST_LOCAL_CHAT_TRUNCATION__) || 0;',
                        '    if (Number.isFinite(_stLocalCap) && _stLocalCap >= 1) count = Math.min(count, Math.floor(_stLocalCap));',
                    ].join('\n'),
                );
                out = out.slice(0, fn.bodyStart) + updatedBody + out.slice(fn.bodyEnd);
                changed = true;
            }
        }
    }

    return { content: out, changed };
}

/**
 * Patches `public/script.js` with NDJSON streaming chat load, chunked stream save, and integrity shields.
 * @param {{
 *   stPath: string,
 *   backup: import('../patch-primitives.mjs').BackupSession,
 *   incompatibleFiles?: import('../patcher.mjs').IncompatibleHookInfo[],
 *   options?: import('../patcher.mjs').ApplyOptimizationsOptions,
 * }} ctx
 * @returns {Promise<{ changed: boolean, status: string, reason?: string }>}
 */
export async function patchChatsBufferClient(ctx) {
    const { stPath, backup, incompatibleFiles } = ctx;
    const forceOverwrite = Boolean(ctx.options?.forceOverwrite || ctx.options?.forceCleanReinstall);
    const chatScriptPath = path.join(stPath, 'public/script.js');
    if (!fs.existsSync(chatScriptPath)) {
        return { status: 'skipped', changed: false };
    }

    const sidecarRes = await deployTemplateSidecars(
        stPath,
        createSafeBackupAdapter(backup),
        getRuntimeSidecarSpecs('patch_chats_buffer'),
        { forceOverwrite },
    );
    if (!sidecarRes.ok) {
        return { status: 'failed', changed: false, reason: sidecarRes.failedReasons.join('; ') };
    }

    const rChatClient = await patchJsFile(backup, chatScriptPath, (src) => {
        if (isCoreHookApplied('patch_chats_buffer', 'public/script.js', src)) {
            return { status: 'already_applied' };
        }
        let out = src;
        let changed = false;

        for (const step of [
            patchGetChatAndSaveChat,
            upgradeLegacyClientBlocks,
            patchIntegrityAndSwitchGuards,
            applySafeGuardMarkers,
            patchPreSendSpeedups,
            patchSaveReliabilityV1556,
            patchThinClientHooks,
        ]) {
            const res = step(out);
            if (res.changed) {
                out = res.content;
                changed = true;
            }
        }

        const withImports = ensureChatIoImports(out);
        if (withImports !== out) {
            out = withImports;
            changed = true;
        }

        if (changed) return { status: 'applied', content: out };
        return isCoreHookApplied('patch_chats_buffer', 'public/script.js', out)
            ? { status: 'already_applied' }
            : { status: 'incompatible' };
    });

    if (rChatClient.status === 'incompatible' && incompatibleFiles) {
        incompatibleFiles.push({ checkId: 'patch_chats_buffer', rel: 'public/script.js', needle: 'export async function getChat' });
    }
    if (rChatClient.status !== 'failed' && rChatClient.status !== 'incompatible' && sidecarRes.changedCount > 0 && !rChatClient.changed) {
        return { ...rChatClient, changed: true, status: 'applied' };
    }
    return rChatClient;
}

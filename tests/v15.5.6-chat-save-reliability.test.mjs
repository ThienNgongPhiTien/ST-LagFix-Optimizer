// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
    runCoalescedChatSave,
    estimateChatSaveBytes,
    buildCooperativeNdjsonBlob,
} from '../templates/st-v8-chat-io.js';
import * as chatIo from '../templates/st-v8-chat-io.js';
import { patchChatsBufferClient } from '../modules/patches/chats-buffer-client-patch.mjs';
import { patchChatsBufferServer } from '../modules/patches/chats-buffer-server-patch.mjs';
import { applyWave8Patches } from '../modules/patches/wave-http-boot-patch.mjs';
import { isCoreHookApplied } from '../modules/core-patch-specs.mjs';
import { CORE_PATCH_UNITS } from '../modules/patch-units.mjs';
import { PATCH_ANCHOR_MARKERS } from '../modules/shared-constants.mjs';

function makeTmpDir(prefix) {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeNoopBackup() {
    return /** @type {any} */ ({
        backupFile: () => {},
        recordCreated: () => {},
        restoreSingleFile: () => {},
    });
}

function resetCoalescedIfPresent() {
    const fn = /** @type {any} */ (chatIo).resetCoalescedChatSaveState;
    if (typeof fn === 'function') fn();
}

function buildVanilla119Script({ useCrlf = false } = {}) {
    const src = [
        'export async function getChat() {',
        '    try {',
        "        const response = await fetch('/api/chats/get', {",
        "            method: 'POST',",
        '            headers: getRequestHeaders(),',
        "            cache: 'no-cache',",
        '            body: JSON.stringify({',
        '                ch_name: characters[this_chid].name,',
        '                file_name: characters[this_chid].chat,',
        '                avatar_url: characters[this_chid].avatar,',
        '            }),',
        '        });',
        '',
        '        if (!response.ok) {',
        "            throw new Error('Chat could not be loaded');",
        '        }',
        '',
        '        const data = await response.json();',
        '        if (data.length > 0) {',
        '            /** @type {ChatHeader} */',
        '            const chatHeader = data.shift();',
        '            chat_metadata = chatHeader?.chat_metadata ?? {};',
        '            chat.splice(0, chat.length, ...data);',
        '            chat.forEach(ensureMessageMediaIsArray);',
        '        } else {',
        '            // An empty/corrupted chat file',
        '            chat.splice(0, chat.length);',
        '            chat_metadata = {};',
        '        }',
        '        if (!chat_metadata.integrity) {',
        '            chat_metadata.integrity = uuidv4();',
        '        }',
        '        await getChatResult();',
        '        eventSource.emit(event_types.CHAT_LOADED, { detail: { id: this_chid, character: characters[this_chid] } });',
        '',
        '        // Focus on the textarea if not already focused on a visible text input',
        '        delay(debounce_timeout.short).then(() => {',
        "            if ($(document.activeElement).is('input:visible, textarea:visible')) {",
        '                return;',
        '            }',
        "            $('#send_textarea').trigger('click').trigger('focus');",
        '        });',
        '    } catch (error) {',
        '        await getChatResult();',
        '        console.log(error);',
        '    }',
        '}',
        '',
        'export async function saveChat({ chatName, withMetadata, mesId, force = false, chatData = undefined } = {}) {',
        '    if (chatLoadFailed) {',
        '        return;',
        '    }',
        '',
        '    if (areChatSavesPaused) {',
        "        console.warn('saveChat skipped: another character is selected for a moment');",
        '        return;',
        '    }',
        '',
        '    const metadata = { ...chat_metadata, ...(withMetadata || {}) };',
        '    const fileName = chatName ?? characters[this_chid]?.chat;',
        '',
        '    if (!fileName && name2 === neutralCharacterName) {',
        '        return;',
        '    }',
        '',
        '    if (!fileName) {',
        "        console.warn('saveChat called without chat_name and no chat file found');",
        '        return;',
        '    }',
        '',
        '    characters[this_chid].date_last_chat = Date.now();',
        '',
        '    const trimmedChat = Array.isArray(chatData)',
        '        ? chatData',
        '        : (mesId !== undefined && mesId >= 0 && mesId < chat.length)',
        '            ? chat.slice(0, Number(mesId) + 1)',
        '            : chat.slice();',
        '',
        '    /** @type {ChatHeader} */',
        '    const chatHeader = {',
        '        chat_metadata: metadata,',
        "        user_name: 'unused',",
        "        character_name: 'unused',",
        '    };',
        '',
        '    try {',
        '        const saveChatRequest = await compressRequest({',
        "            method: 'POST',",
        "            cache: 'no-cache',",
        '            headers: getRequestHeaders(),',
        '            body: JSON.stringify({',
        '                ch_name: characters[this_chid].name,',
        '                file_name: fileName,',
        '                chat: [chatHeader, ...trimmedChat],',
        '                avatar_url: characters[this_chid].avatar,',
        '                force: force,',
        '            }),',
        '        });',
        "        const result = await fetch('/api/chats/save', saveChatRequest);",
        '',
        '        if (result.ok) {',
        '            return;',
        '        }',
        '',
        '        const errorData = await result.json();',
        "        if (errorData?.error === 'integrity' && !force) {",
        '            return;',
        '        }',
        '    } catch (error) {',
        '        console.error(error);',
        "        toastr.error(t`Check the server connection and reload the page to prevent data loss.`, t`Chat could not be saved`);",
        '    }',
        '}',
        '',
        'export async function saveMetadata() {',
        '    return await saveChatConditional();',
        '}',
        '',
        'export async function saveChatConditional() {',
        '    try {',
        '        await waitUntilCondition(() => !isChatSaving, DEFAULT_SAVE_EDIT_TIMEOUT, 100);',
        '    } catch {',
        "        console.warn('Timeout waiting for chat to save');",
        '        return;',
        '    }',
        '',
        '    try {',
        '        cancelDebouncedChatSave();',
        '',
        '        isChatSaving = true;',
        '',
        '        if (selected_group) {',
        '            await saveGroupChat(selected_group, true);',
        '        } else {',
        '            await saveChat();',
        '        }',
        '',
        '        // Save token and prompts cache to IndexedDB storage',
        '        saveTokenCache();',
        '        saveItemizedPrompts(getCurrentChatId());',
        '    } catch (error) {',
        "        console.error('Error saving chat', error);",
        '    } finally {',
        '        isChatSaving = false;',
        '    }',
        '}',
        '',
        'export async function closeCurrentChat() {',
        '    if (is_send_press == false) {',
        '        await waitUntilCondition(() => !isChatSaving, debounce_timeout.extended, 10);',
        '        await clearChat({ clearData: true });',
        '        resetSelectedGroup();',
        '        return true;',
        '    } else {',
        '        return false;',
        '    }',
        '}',
    ].join('\n');
    return useCrlf ? src.replace(/\n/g, '\r\n') : src;
}

function buildAlreadyPatchedV1555Fixture({ isLegacy119 = false, useCrlf = false } = {}) {
    const saveHeader = isLegacy119
        ? [
            '    const metadata = { ...chat_metadata, ...(withMetadata || {}) };',
            '    const fileName = chatName ?? characters[this_chid]?.chat;',
            '    if (!fileName) {',
            "        console.warn('saveChat called without chat_name and no chat file found');",
            '        return;',
            '    }',
            '    characters[this_chid].date_last_chat = Date.now();',
        ]
        : [
            '    const _stSnapChar = characters[this_chid];',
            "    const _stSnapAvatar = String(_stSnapChar?.avatar || '');",
            "    const _stSnapCharName = String(_stSnapChar?.name || '');",
            '    const metadata = { ...chat_metadata, ...(withMetadata || {}) };',
            '    const fileName = chatName ?? _stSnapChar?.chat;',
            '    if (!fileName || !_stSnapAvatar) {',
            "        console.warn('saveChat called without chat_name or character snapshot');",
            '        return;',
            '    }',
            '    if (_stSnapChar) _stSnapChar.date_last_chat = Date.now();',
        ];
    const src = [
        'import {',
        '    readNdjsonChatResponse as _stReadNdjsonChatV12,',
        '    estimateChatSaveBytes as _stEstimateChatSaveBytesV12,',
        '    buildCooperativeNdjsonBlob as _stBuildCooperativeNdjsonBlobV12,',
        '    enqueueClientChatSave as _stEnqueueClientChatSave,',
        '    runCoalescedChatSave as _stRunCoalescedChatSaveV12,',
        "} from './scripts/st-v8-chat-io.js';",
        'export async function getChat() {',
        "    const response = await fetch('/api/chats/get', {",
        "        method: 'POST',",
        "        headers: { ...getRequestHeaders(), 'X-ST-NDJSON': '1', ...(globalThis.__ST_IOS_THIN_CLIENT__ === true ? { 'X-ST-Thin': '1' } : {}) },",
        "        cache: 'no-cache',",
        "        ...((globalThis.__ST_IOS_THIN_CLIENT__ === true && (typeof localStorage === 'undefined' || localStorage?.getItem?.('st_sb_mobile_hydrate_v1') !== 'off')) ? { headers: { ...getRequestHeaders(), 'X-ST-NDJSON': '1', 'X-ST-Thin': '1', 'X-ST-Mobile-Hydrate': '1' } } : {}),",
        '    });',
        '    // _stO1NdjsonRead _stSafeGetChatGuard',
        '    data = await _stReadNdjsonChatV12(response, chatName);',
        '}',
        '// [ST-LagFix v11.3.1 / v11.3.2] _stSaveIntegrityGuardV1131 _stSaveIntegrityGuardV1132',
        'let _stActiveChatSaves = 0;',
        'let _stIsClearingChat = false;',
        'export async function saveChat({ chatName, withMetadata, mesId, force = false, chatData = undefined, newChat = false } = {}) {',
        '    if (chatLoadFailed) {',
        '        return;',
        '    }',
        '    if (areChatSavesPaused) {',
        "        console.warn('saveChat skipped: another character is selected for a moment');",
        '        return;',
        '    }',
        ...saveHeader,
        '    const trimmedChat = chat.slice();',
        '    // [ST-LagFix v9.0.8] _stSaveSafetyShieldV908 (_stChatLoadSaveGuardV7)',
        '    if (!force && chatData === undefined && (',
        "        (typeof _stIsChatLoading !== 'undefined' && _stIsChatLoading) ||",
        "        (typeof _stIsClearingChat !== 'undefined' && _stIsClearingChat) ||",
        '        (trimmedChat.length === 0 && (!metadata?.integrity || !chat_metadata?.integrity))',
        '    )) {',
        "        console.warn('[ST-LagFix] Blocked unsafe saveChat() while loading/uninitialized to protect save:', fileName);",
        '        return;',
        '    }',
        '    const chatHeader = { chat_metadata: metadata };',
        "    const _stSaveQueueKey = `${typeof _stSnapAvatar !== 'undefined' ? _stSnapAvatar : ''}|${fileName}`;",
        '    _stActiveChatSaves++;',
        '    try {',
        '        const _stFailedResult = await _stEnqueueClientChatSave(_stSaveQueueKey, async () => {',
        '        // [ST-LagFix v9.0.8] _stSaveSafetyShieldV908',
        '        const _stSendStreamSave = async () => {',
        '            // [ST-LagFix v11.3.2] _stStreamSaveScrollAwareV7 _stChunkedBlobSaveV113 _stChunkedBlobSaveV1132',
        '            const allItems = [chatHeader, ...trimmedChat];',
        '            const blob = await _stBuildCooperativeNdjsonBlobV12(allItems);',
        '            const qs = new URLSearchParams({',
        "                avatar_url: String((typeof _stSnapAvatar !== 'undefined' && _stSnapAvatar) ? _stSnapAvatar : (characters[this_chid]?.avatar || '')),",
        "                file_name: String(fileName || ''),",
        '            });',
        "            return await fetch('/api/chats/st-save-stream?' + qs.toString(), { method: 'POST', headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' }, body: blob });",
        '        };',
        '        const _stLegacySave = async () => {',
        "            return await fetch('/api/chats/save', { method: 'POST', body: JSON.stringify({",
        "                ch_name: (typeof _stSnapCharName !== 'undefined' && _stSnapCharName) ? _stSnapCharName : characters[this_chid]?.name,",
        '                file_name: fileName,',
        '                chat: [chatHeader, ...trimmedChat],',
        "                avatar_url: (typeof _stSnapAvatar !== 'undefined' && _stSnapAvatar) ? _stSnapAvatar : characters[this_chid]?.avatar,",
        '            }) });',
        '        };',
        '        // [ST-LagFix v11.3.2] _stMvuSaveEstV113 _stMvuSaveEstV1132',
        '        let _stApproxBytes = 0;',
        '        _stApproxBytes = _stEstimateChatSaveBytesV12(fileName, chatHeader, trimmedChat);',
        '        let result;',
        '        if (_stApproxBytes >= 12 * 1024 * 1024) {',
        '            result = await _stSendStreamSave();',
        '            if (result && (result.status === 404 || result.status === 499 || result.status >= 500)) {',
        '                result = await _stLegacySave();',
        '            }',
        '        } else {',
        '            result = await _stLegacySave();',
        '            if (result && (result.status === 413 || result.status >= 500)) {',
        '                result = await _stSendStreamSave();',
        '            }',
        '        }',
        '        if (result.ok) {',
        "            if (typeof _stSnapChatSynced === 'function') setTimeout(_stSnapChatSynced, 0);",
        '            return;',
        '        }',
        '        return result;',
        '        });',
        '        if (!_stFailedResult) return;',
        '        const result = _stFailedResult;',
        '        const errorData = await result.json();',
        '        if (!errorData?.error) throw new Error(result.statusText);',
        '    } catch (error) {',
        '        console.error(error);',
        "        toastr.error(t`Check the server connection and reload the page to prevent data loss.`, t`Chat could not be saved`);",
        '    } finally {',
        '        _stActiveChatSaves = Math.max(0, _stActiveChatSaves - 1);',
        '    }',
        '}',
        '// [ST-LagFix v9.0.9] _stSaveChatCoalesceV61 _stSaveSafetyShieldV909',
        'function _stSnapChatSynced() {}',
        'export async function saveChatConditional({ newChat = false } = {}) {',
        '    return await _stRunCoalescedChatSaveV12({',
        '        newChat: Boolean(newChat),',
        '        isChatLoading: Boolean(isChatLoading),',
        '        isChatSaving,',
        '        getChatLoadFailed: () => Boolean(chatLoadFailed),',
        '        getState: () => ({ hasChatId: true, messages: chat, chatMetadata: chat_metadata, chatId: getCurrentChatId(), characterId: this_chid, groupId: selected_group }),',
        '        coreSaveFn: () => _stSaveChatConditionalCore({ newChat }),',
        '    });',
        '}',
        '// [ST-LagFix v11.9.0] _stPreSendSaveOptV119',
        'async function _stSaveChatConditionalCore({ newChat = false } = {}) {',
        '    const chatId = getCurrentChatId();',
        '    const characterId = this_chid;',
        '    const groupId = selected_group;',
        '    const isSameChat = () => getCurrentChatId() === chatId && this_chid === characterId && selected_group === groupId;',
        '    try {',
        '        await waitUntilCondition(() => !isChatSaving || chatLoadFailed, DEFAULT_SAVE_EDIT_TIMEOUT, 100);',
        '    } catch {',
        '        if (!chatLoadFailed) {',
        "            console.warn('Timeout waiting for chat to save');",
        '            return;',
        '        }',
        '    }',
        '    if (chatLoadFailed) {',
        '        return new Promise(() => { });',
        '    }',
        '    if (!isSameChat()) {',
        '        return;',
        '    }',
        '    try {',
        '        cancelDebouncedChatSave();',
        '        isChatSaving = true;',
        '        const savePromise = selected_group ? saveGroupChat(selected_group, true, false, newChat) : saveChat({ newChat });',
        '        let saveTimer;',
        '        const saveTimeout = new Promise((_, reject) => {',
        "            saveTimer = setTimeout(() => reject(new Error('saveChat did not settle within the timeout; releasing the save lock')), SAVE_CHAT_HARD_TIMEOUT);",
        '        });',
        '        try {',
        '            await Promise.race([savePromise, saveTimeout]);',
        '        } finally {',
        '            clearTimeout(saveTimer);',
        '        }',
        '        if (isSameChat() && !isChatLoading) {',
        '            saveTokenCache();',
        '            saveItemizedPrompts(chatId);',
        '        }',
        '    } catch (error) {',
        "        console.error('Error saving chat', error);",
        '    } finally {',
        '        isChatSaving = false;',
        '    }',
        '    if (chatLoadFailed) {',
        '        return new Promise(() => { });',
        '    }',
        '}',
        'export async function closeCurrentChat() {',
        '    if (is_send_press == false) {',
        "        await waitUntilCondition(() => !isChatSaving && (typeof _stActiveChatSaves === 'undefined' || _stActiveChatSaves === 0), debounce_timeout.extended, 10).catch(() => {});",
        '        await clearChat({ clearData: true });',
        '        resetSelectedGroup();',
        '        return true;',
        '    } else {',
        '        return false;',
        '    }',
        '}',
        'let isChatLoading = false;',
        'let chatLoadFailed = false;',
    ].join('\n');
    return useCrlf ? src.replace(/\n/g, '\r\n') : src;
}

test('W3.1: runCoalescedChatSave serializes concurrent fp1 -> fp2 and coalesces duplicate fp2', async () => {
    assert.equal(typeof /** @type {any} */ (chatIo).resetCoalescedChatSaveState, 'function');
    resetCoalescedIfPresent();

    const state = {
        chat: [{ mes: 'm1' }],
        meta: { turn: 1 },
        writes: 0,
        /** @type {Array<{ mes: string, resolve: () => void }>} */
        pending: [],
    };
    const triggerSave = () => runCoalescedChatSave({
        newChat: false,
        isChatLoading: false,
        isChatSaving: false,
        getChatLoadFailed: () => false,
        getState: () => ({
            hasChatId: true,
            messages: state.chat,
            chatMetadata: state.meta,
            chatId: 'chat-w31',
            characterId: 0,
            groupId: null,
        }),
        coreSaveFn: async () => {
            state.writes++;
            const snap = state.chat[0].mes;
            await new Promise((resolve) => {
                state.pending.push({ mes: snap, resolve });
            });
            return true;
        },
    });

    const p1 = triggerSave();
    assert.equal(state.writes, 1);

    state.chat[0].mes = 'm2';
    const p2 = triggerSave();
    const p3 = triggerSave();
    assert.equal(state.writes, 1, 'p2 and p3 must wait for in-flight fp1 save instead of clobbering it');

    state.pending.shift().resolve();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(state.writes, 2, 'fp2 must execute after fp1 completes');
    assert.equal(state.pending[0]?.mes, 'm2');

    state.pending.shift().resolve();
    await Promise.all([p1, p2, p3]);
    assert.equal(state.writes, 2, 'duplicate fp2 must coalesce onto fp2 without a 3rd write');
});

test('W3.2: runCoalescedChatSave does not poison lastSaveFingerprint on false, { saved: false }, or throw', async () => {
    assert.equal(typeof /** @type {any} */ (chatIo).resetCoalescedChatSaveState, 'function');
    resetCoalescedIfPresent();

    const state = {
        chat: [{ mes: 'same' }],
        meta: { turn: 1 },
        writes: 0,
    };

    const runWithOutcome = (outcome) => runCoalescedChatSave({
        newChat: false,
        isChatLoading: false,
        isChatSaving: false,
        getChatLoadFailed: () => false,
        getState: () => ({
            hasChatId: true,
            messages: state.chat,
            chatMetadata: state.meta,
            chatId: 'chat-w32',
            characterId: 0,
            groupId: null,
        }),
        coreSaveFn: async () => {
            state.writes++;
            if (outcome === 'throw') throw new Error('boom');
            return outcome;
        },
    });

    for (const badOutcome of [false, { saved: false }, 'throw']) {
        resetCoalescedIfPresent();
        state.writes = 0;
        if (badOutcome === 'throw') {
            await assert.rejects(() => runWithOutcome('throw'), /boom/);
        } else {
            await runWithOutcome(badOutcome);
        }
        assert.equal(state.writes, 1);
        await runWithOutcome(true);
        assert.equal(state.writes, 2, `retry after ${JSON.stringify(badOutcome)} must not be deduped`);
    }
});

test('W3.3: estimateChatSaveBytes removes 200-msg cliff and scales with actual content size', () => {
    const small330 = Array.from({ length: 330 }, (_, i) => ({
        mes: `msg-${i}-` + 'a'.repeat(900),
    }));
    const smallEst = estimateChatSaveBytes('small-330.jsonl', { chat_metadata: {} }, small330);
    assert.ok(smallEst < 12 * 1024 * 1024, `expected < 12MB for ~300KB 330-msg chat, got ${smallEst}`);
    assert.ok(smallEst > 100 * 1024, `expected realistic byte estimate, got ${smallEst}`);

    const heavy330 = Array.from({ length: 330 }, (_, i) => ({
        mes: `msg-${i}-` + 'b'.repeat(45000),
    }));
    const heavyEst = estimateChatSaveBytes('heavy-330.jsonl', { chat_metadata: {} }, heavy330);
    assert.ok(heavyEst >= 12 * 1024 * 1024, `expected >= 12MB for ~14MB chat, got ${heavyEst}`);
});

test('W3.4: buildCooperativeNdjsonBlob does not sleep 12ms when streaming and matches JSON.stringify', async () => {
    const prevWindow = globalThis.window;
    const prevSetTimeout = globalThis.setTimeout;
    const prevPerfNow = performance.now;
    let sleep12Calls = 0;
    let fakeNow = 0;

    globalThis.window = /** @type {any} */ ({ __ST_STREAM_ACTIVE__: true });
    globalThis.setTimeout = /** @type {any} */ ((fn, ms, ...args) => {
        if (ms === 12) sleep12Calls++;
        return prevSetTimeout(fn, ms, ...args);
    });
    performance.now = () => {
        fakeNow += 5;
        return fakeNow;
    };

    try {
        const items = [
            { chat_metadata: { integrity: 'abc', nested: { ok: true } } },
            ...Array.from({ length: 10 }, (_, i) => ({
                name: 'Aria',
                mes: `turn-${i}-` + 'x'.repeat(200),
            })),
        ];
        items.push({ name: 'Big', mes: 'z'.repeat(600000), arr: Array.from({ length: 10 }, (_, i) => `item-${i}`) });

        const blob = await buildCooperativeNdjsonBlob(items);
        const text = await blob.text();
        const expected = items.map((x) => JSON.stringify(x)).join('\n');
        assert.equal(text, expected);
        assert.equal(sleep12Calls, 0, 'must not call setTimeout(..., 12) while __ST_STREAM_ACTIVE__ is true');
    } finally {
        performance.now = prevPerfNow;
        globalThis.setTimeout = prevSetTimeout;
        if (prevWindow === undefined) delete globalThis.window;
        else globalThis.window = prevWindow;
    }
});

test('W3.5: patchChatsBufferClient hardens saveChat/saveChatConditional/closeCurrentChat on ST 1.19, ST 1.20.1, and v15.5.5 upgrades', async () => {
    const vanilla1201Path = path.resolve('tests/fixtures/st-vanilla/public/script.js');
    const vanilla1201 = fs.readFileSync(vanilla1201Path, 'utf8');
    const marker = /** @type {any} */ (PATCH_ANCHOR_MARKERS).SAVE_RELIABILITY_V1556;
    assert.equal(typeof marker, 'string');

    const scenarios = [
        { name: 'ST 1.19 LF', src: buildVanilla119Script({ useCrlf: false }), expectSnap: true },
        { name: 'ST 1.19 CRLF', src: buildVanilla119Script({ useCrlf: true }), expectSnap: true },
        { name: 'ST 1.20.1 vanilla', src: vanilla1201, expectSnap: true },
        { name: 'v15.5.5 ST 1.20.1 upgrade LF', src: buildAlreadyPatchedV1555Fixture({ isLegacy119: false, useCrlf: false }), expectSnap: true },
        { name: 'v15.5.5 ST 1.20.1 upgrade CRLF', src: buildAlreadyPatchedV1555Fixture({ isLegacy119: false, useCrlf: true }), expectSnap: true },
        { name: 'v15.5.5 ST 1.19 upgrade', src: buildAlreadyPatchedV1555Fixture({ isLegacy119: true, useCrlf: false }), expectSnap: true },
    ];

    for (const sc of scenarios) {
        const dir = makeTmpDir('st-w35-');
        try {
            const scriptPath = path.join(dir, 'public/script.js');
            fs.mkdirSync(path.dirname(scriptPath), { recursive: true });
            fs.writeFileSync(scriptPath, sc.src, 'utf8');

            const res1 = await patchChatsBufferClient({ stPath: dir, backup: makeNoopBackup() });
            assert.equal(res1.status, 'applied', `${sc.name}: expected applied, got ${res1.status}`);
            const patched = fs.readFileSync(scriptPath, 'utf8');

            assert.equal(patched.includes(marker), true, `${sc.name}: missing ${marker}`);
            if (sc.expectSnap) {
                assert.equal(patched.includes('const _stSnapAvatar ='), true, `${sc.name}: missing _stSnapAvatar`);
            }
            assert.equal(patched.includes('Math.max(DEFAULT_SAVE_EDIT_TIMEOUT, 30000)'), true, `${sc.name}: missing 30s save wait floor`);
            assert.equal(patched.includes('Math.max(debounce_timeout.extended, 15000)'), true, `${sc.name}: missing closeCurrentChat 15s wait floor`);
            assert.match(
                patched,
                /if \(typeof chatSaveTimeout !== 'undefined' && chatSaveTimeout\)\s*\{\s*cancelDebouncedChatSave\(\);\s*await saveChatConditional\(\);\s*\}\s*if \(typeof _stAwaitCoalescedChatSaveIdleV12 === 'function'\) await _stAwaitCoalescedChatSaveIdleV12\(\);\s*await clearChat\(\{ clearData: true \}\);/,
                `${sc.name}: closeCurrentChat must flush pending chatSaveTimeout and await coalesced save idle before clearChat`,
            );
            assert.match(patched, /if \(!_stFailedResult\) return true;/, `${sc.name}: saveChat queue must return true on success`);
            assert.equal(isCoreHookApplied('patch_chats_buffer', 'public/script.js', patched), true, `${sc.name}: isCoreHookApplied must be true`);

            // Execute patched closeCurrentChat to verify flush happens before clearChat
            const ccStart = patched.indexOf('export async function closeCurrentChat()');
            const ccEnd = patched.indexOf('\n}', ccStart);
            const ccCode = patched.slice(ccStart, ccEnd + 2).replace(/^export /, '');
            const order = [];
            const closeFn = new Function(
                'is_send_press', 'isChatSaving', '_stActiveChatSaves', 'debounce_timeout',
                'waitUntilCondition', 'chatSaveTimeout', 'cancelDebouncedChatSave', 'saveChatConditional',
                'clearChat', 'resetSelectedGroup', 'setCharacterId', 'setCharacterName', 'setActiveCharacter',
                'setActiveGroup', 'chat_metadata', 'selected_button', '$', 'select_rm_characters',
                'eventSource', 'event_types', 'getCurrentChatId', 'toastr', 't',
                `${ccCode}\nreturn closeCurrentChat;`,
            )(
                false, false, 0, { extended: 1000 },
                async (_fn, ms) => { order.push(`wait:${ms}`); },
                123,
                () => { order.push('cancel'); },
                async () => { order.push('flush'); },
                async () => { order.push('clear'); },
                () => {}, () => {}, () => {}, () => {}, () => {},
                {}, 'characters', () => ({ children: () => ({ text: () => {} }) }), () => {},
                { emit: async () => {} }, { CHAT_CHANGED: 'cc' }, () => 'c1', { info: () => {} }, (s) => s[0],
            );
            await closeFn();
            assert.deepEqual(order.slice(0, 4), ['wait:15000', 'cancel', 'flush', 'clear'], `${sc.name}: closeCurrentChat order`);

            // Verify idempotency
            const res2 = await patchChatsBufferClient({ stPath: dir, backup: makeNoopBackup() });
            assert.equal(res2.status, 'already_applied', `${sc.name}: re-run must be already_applied`);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }

    // Verify _stSaveChatConditionalCore returns false on timeout, !isSameChat, and save error
    const dir2 = makeTmpDir('st-w35-ret-');
    try {
        const scriptPath = path.join(dir2, 'public/script.js');
        fs.mkdirSync(path.dirname(scriptPath), { recursive: true });
        fs.writeFileSync(scriptPath, vanilla1201, 'utf8');
        await patchChatsBufferClient({ stPath: dir2, backup: makeNoopBackup() });
        const patched = fs.readFileSync(scriptPath, 'utf8');
        const coreStart = patched.indexOf('async function _stSaveChatConditionalCore(');
        const coreEnd = patched.indexOf('\nexport async function doNewChat', coreStart);
        const coreCode = patched.slice(coreStart, coreEnd);

        const makeCore = (overrides = {}) => new Function(
            'getCurrentChatId', 'this_chid', 'selected_group', 'isChatSaving', 'chatLoadFailed',
            'isChatLoading', 'DEFAULT_SAVE_EDIT_TIMEOUT', 'SAVE_CHAT_HARD_TIMEOUT',
            'waitUntilCondition', 'cancelDebouncedChatSave', 'saveGroupChat', 'saveChat',
            'saveTokenCache', 'saveItemizedPrompts',
            `${coreCode}\nreturn _stSaveChatConditionalCore;`,
        )(
            overrides.getCurrentChatId || (() => 'c1'),
            0, null, false, false, false, 1000, 60000,
            overrides.waitUntilCondition || (async (_fn, ms) => { overrides.waitedMs = ms; }),
            () => {},
            async () => true,
            overrides.saveChat || (async () => true),
            () => { overrides.tokSaved = true; },
            () => { overrides.promptsSaved = true; },
        );

        const ctxTimeout = {};
        assert.equal(await makeCore({ ...ctxTimeout, waitUntilCondition: async () => { throw new Error('timeout'); } })(), false);

        const ctxErr = {};
        assert.equal(await makeCore({ ...ctxErr, saveChat: async () => { throw new Error('save failed'); } })(), false);

        let curId = 'c1';
        const ctxSwap = {};
        assert.equal(await makeCore({
            ...ctxSwap,
            getCurrentChatId: () => curId,
            waitUntilCondition: async () => { curId = 'c2'; },
        })(), false);

        const ctxSkip = { tokSaved: false, promptsSaved: false };
        assert.equal(await makeCore({
            getCurrentChatId: () => 'c1',
            saveChat: async () => false,
        })(), false);
        assert.equal(ctxSkip.tokSaved, false);

        const ctxWait = { waitedMs: 0 };
        const okFn = new Function(
            'getCurrentChatId', 'this_chid', 'selected_group', 'isChatSaving', 'chatLoadFailed',
            'isChatLoading', 'DEFAULT_SAVE_EDIT_TIMEOUT', 'SAVE_CHAT_HARD_TIMEOUT',
            'waitUntilCondition', 'cancelDebouncedChatSave', 'saveGroupChat', 'saveChat',
            'saveTokenCache', 'saveItemizedPrompts',
            `${coreCode}\nreturn _stSaveChatConditionalCore;`,
        )(
            () => 'c1', 0, null, false, false, false, 1000, 60000,
            async (_fn, ms) => { ctxWait.waitedMs = ms; },
            () => {}, async () => true, async () => false,
            () => { ctxWait.tok = true; },
            () => { ctxWait.prompts = true; },
        );
        assert.equal(await okFn(), false);
        assert.equal(ctxWait.waitedMs, 30000);
        assert.equal(ctxWait.tok, undefined);
        assert.equal(ctxWait.prompts, undefined);
    } finally {
        fs.rmSync(dir2, { recursive: true, force: true });
    }
});

test('W3.6: patch_chats_buffer unit reports needs_patch when hooks are applied but sidecar is stale', () => {
    const unit = CORE_PATCH_UNITS.find((u) => u.id === 'patch_chats_buffer');
    assert.ok(unit, 'patch_chats_buffer unit must exist');

    const minimalPatchedChats = [
        'export async function getChatInfo(pathToFile) {}',
        'buf.indexOf(0x0A, pos);',
        'const hasMatcher = (typeof matcher === \'function\');',
        'const chatInfoRamCache = new Map();',
        'const hotChatJsonCache = new Map();',
        'caches.chats; Math.round(budgetMB * 0.12); _stHasChatZstd; _stJsonlFileToJsonArray; _stStripMqznOnMsg;',
        "router.post('/st-import-large', () => {}); router.post('/st-save-stream', () => {});",
        'await _stScanLargeChatFile(pathToFile; _stStreamChatGetResponse; _stCompactChatArrayInPlace; _stNdjsonStripStream; _stWriteChatAtomic;',
        PATCH_ANCHOR_MARKERS.FAST_SEARCH_V52,
        PATCH_ANCHOR_MARKERS.RECENT_PARALLEL_V52,
        PATCH_ANCHOR_MARKERS.FAST_RENAME_V52,
        PATCH_ANCHOR_MARKERS.CHAT_BUF_SEND_V6,
        'getChatJsonBufCached;',
        PATCH_ANCHOR_MARKERS.SAVE_SAFETY_SHIELD_V908,
        PATCH_ANCHOR_MARKERS.SAVE_SAFETY_SHIELD_V909,
        PATCH_ANCHOR_MARKERS.READ_IO_STRICT_V909,
        `    ${PATCH_ANCHOR_MARKERS.GUARD_DESTRUCTIVE_CHAT_SAVE}({`,
        PATCH_ANCHOR_MARKERS.STREAM_COMPLETE_FIX_V112,
        PATCH_ANCHOR_MARKERS.INTEGRITY_RACE_FIX_V1131,
    ].join('\n');

    assert.equal(isCoreHookApplied('patch_chats_buffer', 'src/endpoints/chats.js', minimalPatchedChats), true);

    const staleRes = unit.evaluate({
        read: (rel) => (rel === 'src/endpoints/chats.js' ? minimalPatchedChats : null),
        sidecarUpToDate: (_installed, tplRel) => tplRel !== 'templates/st-v8-chat-io.js',
    });
    assert.equal(staleRes.status, 'needs_patch');

    const freshRes = unit.evaluate({
        read: (rel) => (rel === 'src/endpoints/chats.js' ? minimalPatchedChats : null),
        sidecarUpToDate: () => true,
    });
    assert.equal(freshRes.status, 'already_applied');
});

test('W4.1: saveChat() returns false on chatLoadFailed, ST 1.20.1 integrity cancel/chat-changed/force-retry, and ST 1.19 integrity/non-ok fallthrough', async () => {
    const vanilla1201 = fs.readFileSync(path.resolve('tests/fixtures/st-vanilla/public/script.js'), 'utf8');
    const vanilla119 = buildVanilla119Script();

    // ST 1.20.1
    const dir120 = makeTmpDir('st-w41-120-');
    try {
        const scriptPath = path.join(dir120, 'public/script.js');
        fs.mkdirSync(path.dirname(scriptPath), { recursive: true });
        fs.writeFileSync(scriptPath, vanilla1201, 'utf8');
        await patchChatsBufferClient({ stPath: dir120, backup: makeNoopBackup() });
        const patched = fs.readFileSync(scriptPath, 'utf8');
        const saveFn = patched.slice(
            patched.indexOf('export async function saveChat('),
            patched.indexOf('\nexport async function getChat('),
        ).replace(/^export /, '');

        const runSave120 = async (opts = {}) => {
            const state = {
                this_chid: opts.initialChid ?? 0,
                chatId: opts.initialChatId ?? 'c1',
                reloaded: false,
                forceRetryCalled: false,
            };
            const fn = new Function(
                'chatLoadFailed', 'areChatSavesPaused', 'selected_group', 'chat_metadata',
                'characters', 'getCurrentChatId', 'watchChatLoads', 'name2', 'neutralCharacterName',
                'isChatLoading', 'chat', 'toastr', 't', 'Popup', 'window', 'compressRequest',
                'getRequestHeaders', 'fetch', '_stBuildCooperativeNdjsonBlobV12',
                '_stEstimateChatSaveBytesV12', '_stEnqueueClientChatSave', '_stSnapChatSynced',
                'console',
                `let this_chid = ${state.this_chid};
                 let _stActiveChatSaves = 0;
                 ${saveFn}
                 return {
                     saveChat,
                     setChid: (v) => { this_chid = v; },
                 };`,
            );
            const env = fn(
                Boolean(opts.chatLoadFailed),
                false,
                null,
                { integrity: 'slug-1' },
                [{ name: 'Aria', avatar: 'Aria.png', chat: 'chat1.jsonl' }],
                () => state.chatId,
                () => () => false,
                'Aria',
                'Neutral',
                false,
                [{ mes: 'hi', name: 'Aria' }],
                { error: () => {} },
                (s) => s[0],
                {
                    show: {
                        input: async () => {
                            if (opts.swapDuringPopup) {
                                state.chatId = 'c2';
                            }
                            return opts.popupResult ?? '';
                        },
                    },
                },
                { location: { reload: () => { state.reloaded = true; } } },
                async (r) => r,
                () => ({ 'Content-Type': 'application/json' }),
                async (_url, req) => {
                    const body = typeof req?.body === 'string' ? JSON.parse(req.body) : {};
                    if (body.force) {
                        state.forceRetryCalled = true;
                        return { ok: Boolean(opts.forceRetryOk), status: opts.forceRetryOk ? 200 : 500, statusText: 'fail', json: async () => ({ error: 'other' }) };
                    }
                    return { ok: false, status: 400, statusText: 'bad', json: async () => ({ error: 'integrity' }) };
                },
                async () => new Blob([]),
                () => 100,
                async (_k, task) => await task(),
                () => {},
                { warn: () => {}, error: () => {}, trace: () => {} },
            );
            const ret = await env.saveChat({ chatName: 'chat1.jsonl' });
            return { ret, state };
        };

        // chatLoadFailed
        assert.equal((await runSave120({ chatLoadFailed: true })).ret, false);
        // integrity cancel
        const cancelRes = await runSave120({ popupResult: '' });
        assert.equal(cancelRes.ret, false);
        assert.equal(cancelRes.state.reloaded, true);
        // integrity chat changed
        const swapRes = await runSave120({ popupResult: 'OVERWRITE', swapDuringPopup: true });
        assert.equal(swapRes.ret, false);
        assert.equal(swapRes.state.reloaded, true);
        // integrity force retry fails
        const retryFail = await runSave120({ popupResult: 'OVERWRITE', forceRetryOk: false });
        assert.equal(retryFail.state.forceRetryCalled, true);
        assert.equal(retryFail.ret, false);
        // integrity force retry succeeds
        const retryOk = await runSave120({ popupResult: 'OVERWRITE', forceRetryOk: true });
        assert.equal(retryOk.state.forceRetryCalled, true);
        assert.equal(retryOk.ret, true);
    } finally {
        fs.rmSync(dir120, { recursive: true, force: true });
    }

    // ST 1.19
    const dir119 = makeTmpDir('st-w41-119-');
    try {
        const scriptPath = path.join(dir119, 'public/script.js');
        fs.mkdirSync(path.dirname(scriptPath), { recursive: true });
        fs.writeFileSync(scriptPath, vanilla119, 'utf8');
        await patchChatsBufferClient({ stPath: dir119, backup: makeNoopBackup() });
        const patched = fs.readFileSync(scriptPath, 'utf8');
        const saveFn = patched.slice(
            patched.indexOf('export async function saveChat('),
            patched.indexOf('\n// [ST-LagFix v9.0.9]'),
        ).replace(/^export /, '');

        const runSave119 = async (errPayload) => {
            const fn = new Function(
                'chatLoadFailed', 'areChatSavesPaused', 'chat_metadata', 'characters', 'this_chid',
                'name2', 'neutralCharacterName', 'chat', 'toastr', 't', 'compressRequest',
                'getRequestHeaders', 'fetch', '_stBuildCooperativeNdjsonBlobV12',
                '_stEstimateChatSaveBytesV12', '_stEnqueueClientChatSave', '_stSnapChatSynced',
                'console',
                `let _stActiveChatSaves = 0;\n${saveFn}\nreturn saveChat;`,
            )(
                false, false, { integrity: 'slug-1' },
                [{ name: 'Aria', avatar: 'Aria.png', chat: 'chat1.jsonl' }], 0,
                'Aria', 'Neutral', [{ mes: 'hi', name: 'Aria' }],
                { error: () => {} }, (s) => s[0],
                async (r) => r,
                () => ({ 'Content-Type': 'application/json' }),
                async () => ({ ok: false, status: 400, statusText: 'bad', json: async () => errPayload }),
                async () => new Blob([]),
                () => 100,
                async (_k, task) => await task(),
                () => {},
                { warn: () => {}, error: () => {} },
            );
            return await fn({ chatName: 'chat1.jsonl' });
        };

        assert.equal(await runSave119({ error: 'integrity' }), false);
        assert.equal(await runSave119({ error: 'other' }), false);
    } finally {
        fs.rmSync(dir119, { recursive: true, force: true });
    }
});

test('W4.2: awaitCoalescedChatSaveIdle waits for queued inFlightSavePromise and runCoalescedChatSave clears stale fingerprint when fp is null', async () => {
    const awaitIdle = /** @type {any} */ (chatIo).awaitCoalescedChatSaveIdle;
    assert.equal(typeof awaitIdle, 'function', 'awaitCoalescedChatSaveIdle must be exported');
    resetCoalescedIfPresent();

    let releaseFirst = () => {};
    let finished = false;
    const p1 = runCoalescedChatSave({
        newChat: false,
        isChatLoading: false,
        isChatSaving: false,
        getChatLoadFailed: () => false,
        getState: () => ({ hasChatId: true, messages: [{ mes: 'a' }], chatMetadata: { t: 1 }, chatId: 'c1', characterId: 0, groupId: null }),
        coreSaveFn: () => new Promise((resolve) => {
            releaseFirst = () => {
                finished = true;
                resolve(true);
            };
        }),
    });
    let idleDone = false;
    const idlePromise = awaitIdle(5000).then(() => { idleDone = true; });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(idleDone, false, 'awaitCoalescedChatSaveIdle must wait while save is in flight');
    releaseFirst();
    await Promise.all([p1, idlePromise]);
    assert.equal(finished, true);
    assert.equal(idleDone, true);

    // Seed lastSaveFingerprint with normal save, then call with newChat: true (fp === null), then same normal state again.
    let writes = 0;
    const normalState = () => ({ hasChatId: true, messages: [{ mes: 'same' }], chatMetadata: { t: 1 }, chatId: 'c-w42', characterId: 0, groupId: null });
    await runCoalescedChatSave({
        newChat: false, isChatLoading: false, isChatSaving: false, getChatLoadFailed: () => false,
        getState: normalState, coreSaveFn: async () => { writes++; return true; },
    });
    assert.equal(writes, 1);

    // newChat: true => fp === null => must clear lastSaveFingerprint
    await runCoalescedChatSave({
        newChat: true, isChatLoading: false, isChatSaving: false, getChatLoadFailed: () => false,
        getState: normalState, coreSaveFn: async () => { writes++; return true; },
    });
    assert.equal(writes, 2);

    // Subsequent save with identical state must NOT be deduped against stale fingerprint
    await runCoalescedChatSave({
        newChat: false, isChatLoading: false, isChatSaving: false, getChatLoadFailed: () => false,
        getState: normalState, coreSaveFn: async () => { writes++; return true; },
    });
    assert.equal(writes, 3, 'stale fingerprint must be cleared when fp === null');

    // Also test isChatLoading: true
    await runCoalescedChatSave({
        newChat: false, isChatLoading: true, isChatSaving: false, getChatLoadFailed: () => false,
        getState: normalState, coreSaveFn: async () => { writes++; return true; },
    });
    assert.equal(writes, 4);
    await runCoalescedChatSave({
        newChat: false, isChatLoading: false, isChatSaving: false, getChatLoadFailed: () => false,
        getState: normalState, coreSaveFn: async () => { writes++; return true; },
    });
    assert.equal(writes, 5, 'stale fingerprint must be cleared when isChatLoading === true');
});

test('W4.3: patchChatsBufferServer serializes prewarm & /st-save-stream invalidate inside lock and drains /recent on fresh and v15.5.5 files', async () => {
    const vanillaChats = fs.readFileSync(path.resolve('tests/fixtures/st-vanilla/src/endpoints/chats.js'), 'utf8');

    // 1. Fresh vanilla ST 1.20.1
    const dirFresh = makeTmpDir('st-w43-fresh-');
    let firstPatched = '';
    try {
        const chatsPath = path.join(dirFresh, 'src/endpoints/chats.js');
        fs.mkdirSync(path.dirname(chatsPath), { recursive: true });
        fs.writeFileSync(chatsPath, vanillaChats, 'utf8');

        const res1 = await patchChatsBufferServer({ stPath: dirFresh, backup: makeNoopBackup() });
        assert.equal(res1.status, 'applied', `fresh failed: ${res1.status} ${res1.reason || ''}`);
        firstPatched = fs.readFileSync(chatsPath, 'utf8');
        execFileSync(process.execPath, ['--check', chatsPath]);

        assert.match(
            firstPatched,
            /await _stWriteChatAtomicDirect\(filePath, _stFinalJsonl\);\s*\/\* _stSaveReliabilityV1556 \*\/\s*_stPrewarmHotChatFromJsonl\(filePath, _stFinalJsonl\);\s*\}\);/,
            'fresh: _stPrewarmHotChatFromJsonl must run inside _stEnqueueChatFileOp',
        );
        assert.match(
            firstPatched,
            /if \(rnRes\?\.srcRemoved\) tmpSave = '';\s*\/\* _stSaveReliabilityV1556 \*\/\s*invalidateChatRamCaches\(chatFilePath\);\s*\}\);/,
            'fresh: /st-save-stream invalidateChatRamCaches must run inside _stEnqueueChatFileOp',
        );
        const recentIdx = firstPatched.indexOf("router.post('/recent',");
        assert.ok(recentIdx >= 0);
        const recentSeg = firstPatched.slice(recentIdx, firstPatched.indexOf('\n});', recentIdx));
        assert.ok(recentSeg.includes('_stChatWriteQueues'), 'fresh: /recent must drain _stChatWriteQueues');
        assert.ok(recentSeg.includes('2000'), 'fresh: /recent drain must be bounded at 2000ms');
        assert.equal(isCoreHookApplied('patch_chats_buffer', 'src/endpoints/chats.js', firstPatched), true);

        const res2 = await patchChatsBufferServer({ stPath: dirFresh, backup: makeNoopBackup() });
        assert.equal(res2.status, 'already_applied', 'fresh: re-apply must be already_applied');
    } finally {
        fs.rmSync(dirFresh, { recursive: true, force: true });
    }

    // 2. Simulate v15.5.5-patched chats.js (prewarm & stream invalidate outside lock, /recent lacks drain)
    const v1555Chats = firstPatched
        .replace(
            /await _stWriteChatAtomicDirect\(filePath, _stFinalJsonl\);\s*\/\* _stSaveReliabilityV1556 \*\/\s*_stPrewarmHotChatFromJsonl\(filePath, _stFinalJsonl\);\s*\}\);/,
            "await _stWriteChatAtomicDirect(filePath, _stFinalJsonl);\n    });\n    stSqliteStore.saveVaultSnapshotAsync(filePath, 'k', _stFinalJsonl);\n    _stPrewarmHotChatFromJsonl(filePath, _stFinalJsonl);",
        )
        .replace(
            /if \(rnRes\?\.srcRemoved\) tmpSave = '';\s*\/\* _stSaveReliabilityV1556 \*\/\s*invalidateChatRamCaches\(chatFilePath\);\s*\}\);/,
            "if (rnRes?.srcRemoved) tmpSave = '';\n        });\n        invalidateChatRamCaches(chatFilePath);",
        )
        .replace(
            /\/\/ \[ST-LagFix v11\.3\.1\][^\n]*\n(router\.post\('\/st-save-stream')/,
            '// [ST-LagFix v11.3.1] Lossless streaming NDJSON save route (_stSaveSafetyShieldV908 _stSaveSafetyShieldV909 _stStreamCompleteFixV112 _stIntegrityRaceFixV1131)\n$1',
        )
        .replace(
            /\n    \/\* _stSaveReliabilityV1556 \*\/\n    if \(typeof _stChatWriteQueues !== 'undefined' && _stChatWriteQueues\.size > 0\) \{[\s\S]*?\n    \}/,
            '',
        );

    assert.equal(isCoreHookApplied('patch_chats_buffer', 'src/endpoints/chats.js', v1555Chats), false, 'v15.5.5 fixture must fail Wave 4 predicate');

    const dirUpg = makeTmpDir('st-w43-upg-');
    try {
        const chatsPath = path.join(dirUpg, 'src/endpoints/chats.js');
        fs.mkdirSync(path.dirname(chatsPath), { recursive: true });
        fs.writeFileSync(chatsPath, v1555Chats, 'utf8');

        const res1 = await patchChatsBufferServer({ stPath: dirUpg, backup: makeNoopBackup() });
        assert.equal(res1.status, 'applied', `upgrade failed: ${res1.status} ${res1.reason || ''}`);
        const upgraded = fs.readFileSync(chatsPath, 'utf8');
        execFileSync(process.execPath, ['--check', chatsPath]);

        assert.match(
            upgraded,
            /await _stWriteChatAtomicDirect\(filePath, _stFinalJsonl\);\s*\/\* _stSaveReliabilityV1556 \*\/\s*_stPrewarmHotChatFromJsonl\(filePath, _stFinalJsonl\);\s*\}\);/,
            'upgrade: _stPrewarmHotChatFromJsonl must move inside _stEnqueueChatFileOp',
        );
        assert.equal(upgraded.includes('stSqliteStore.saveVaultSnapshotAsync'), true, 'upgrade: must preserve saveVaultSnapshotAsync');
        assert.match(
            upgraded,
            /if \(rnRes\?\.srcRemoved\) tmpSave = '';\s*\/\* _stSaveReliabilityV1556 \*\/\s*invalidateChatRamCaches\(chatFilePath\);\s*\}\);/,
            'upgrade: /st-save-stream invalidateChatRamCaches must move inside _stEnqueueChatFileOp',
        );
        const recentIdx = upgraded.indexOf("router.post('/recent',");
        const recentSeg = upgraded.slice(recentIdx, upgraded.indexOf('\n});', recentIdx));
        assert.ok(recentSeg.includes('_stChatWriteQueues'), 'upgrade: /recent must drain _stChatWriteQueues');
        assert.equal(isCoreHookApplied('patch_chats_buffer', 'src/endpoints/chats.js', upgraded), true);

        const res2 = await patchChatsBufferServer({ stPath: dirUpg, backup: makeNoopBackup() });
        assert.equal(res2.status, 'already_applied', 'upgrade: re-apply must be already_applied');
    } finally {
        fs.rmSync(dirUpg, { recursive: true, force: true });
    }
});

test('W4.4: patch_v8_wave2_storage applies cleanly on top of Wave-3-patched public/script.js preserving return null;', async () => {
    const dir = makeTmpDir('st-w44-w2-');
    try {
        const scriptPath = path.join(dir, 'public/script.js');
        const chatsPath = path.join(dir, 'src/endpoints/chats.js');
        const settingsPath = path.join(dir, 'src/endpoints/settings.js');
        fs.mkdirSync(path.dirname(scriptPath), { recursive: true });
        fs.mkdirSync(path.dirname(chatsPath), { recursive: true });

        const vanilla119 = buildVanilla119Script();
        const scriptWithWave1AndSettings = [
            "import { renderStreamIncremental } from './scripts/st-v8-stream-renderer.js';",
            vanilla119,
            'async function saveSettings() {',
            '    try {',
            "        const saveSettingsRequest = await compressRequest({ method: 'POST', body: JSON.stringify(payload) });",
            "        const result = await fetch('/api/settings/save', saveSettingsRequest);",
            '        if (!result.ok) throw new Error(result.statusText);',
            '        settings = payload;',
            '        await eventSource.emit(event_types.SETTINGS_UPDATED);',
            '    } catch (e) {}',
            '}',
            'function clearChat() {',
            '    cancelDebouncedChatSave();',
            '    cancelDebouncedMetadataSave();',
            '}',
            'function loadSettings(data) {',
            '        settings = JSON.parse(data.settings);',
            '}',
        ].join('\n');

        fs.writeFileSync(scriptPath, scriptWithWave1AndSettings, 'utf8');
        fs.writeFileSync(chatsPath, "import fs from 'node:fs';\nexport const router = express.Router();\n", 'utf8');
        fs.writeFileSync(settingsPath, "import fs from 'node:fs';\nexport const router = express.Router();\n", 'utf8');

        const clientRes = await patchChatsBufferClient({ stPath: dir, backup: makeNoopBackup() });
        assert.equal(clientRes.status, 'applied');
        const wave3Script = fs.readFileSync(scriptPath, 'utf8');
        assert.match(wave3Script, /if \(result\.ok\) \{\s*if \(typeof _stSnapChatSynced === 'function'\) setTimeout\(_stSnapChatSynced, 0\);\s*return null;\s*\}/);

        const waveRes = await applyWave8Patches({
            stPath: dir,
            backup: makeNoopBackup(),
            selected: new Set(['patch_v8_wave2_storage']),
            results: [],
            incompatibleFiles: [],
            recordHookOutcome: () => {},
            options: {},
        });
        assert.ok(waveRes !== undefined || fs.existsSync(scriptPath));
        const wave2Script = fs.readFileSync(scriptPath, 'utf8');
        assert.equal(wave2Script.includes('tryDeltaSaveChat('), true, 'tryDeltaSaveChat must be injected');
        assert.match(wave2Script, /if \(_v8Delta\?\.handled\) \{\s*if \(typeof _stSnapChatSynced === 'function'\) setTimeout\(_stSnapChatSynced, 0\);\s*return null;\s*\}/, 'delta handled branch must preserve return null;');
        assert.match(wave2Script, /if \(result\.ok\) \{[\s\S]*?return null;\s*\}/, 'full save result.ok branch must preserve return null;');
        assert.equal(isCoreHookApplied('patch_v8_wave2_storage', 'public/script.js', wave2Script), true);
        execFileSync(process.execPath, ['--check', scriptPath]);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('W4.5: patchSaveReliabilityV1556 uses brace-scoped rewrites for Wave-2-patched saveChat (queued & unqueued) without escaping neutralCharacterName block', async () => {
    const buildWave2SaveFixture = ({ queued }) => {
        const inner = [
            "        if (!force && chatData === undefined && mesId === undefined && globalThis.__ST_V8_DISABLE_DELTA_SAVE__ !== true) {",
            '            const _v8Delta = await tryDeltaSaveChat({ avatarUrl: _stSnapAvatar, fileName, metadata, trimmedChat, force, getHeadersFn: getRequestHeaders });',
            '            if (_v8Delta?.handled) {',
            "                if (typeof _stSnapChatSynced === 'function') setTimeout(_stSnapChatSynced, 0);",
            '                return;',
            '            }',
            '        }',
            '        // [ST-LagFix v11.3.2] _stMvuSaveEstV113 _stMvuSaveEstV1132',
            '        let _stApproxBytes = 0;',
            '        let result = await _stLegacySave();',
            '        if (result.ok) {',
            '            const _v8SaveMeta = await result.json().catch(() => null);',
            '            if (!chatData && mesId === undefined) {',
            '                void recordFullChatSynced({ avatarUrl: _stSnapAvatar, fileName, metadata, trimmedChat, diskSize: Number(_v8SaveMeta?.bytes), totalLines: Number(_v8SaveMeta?.lines), getHeadersFn: getRequestHeaders });',
            '            }',
            "            if (typeof _stSnapChatSynced === 'function') setTimeout(_stSnapChatSynced, 0);",
            '            return;',
            '        }',
        ];
        const saveBody = queued
            ? [
                "    const _stSaveQueueKey = `${typeof _stSnapAvatar !== 'undefined' ? _stSnapAvatar : ''}|${fileName}`;",
                '    _stActiveChatSaves++;',
                '    try {',
                '        const _stFailedResult = await _stEnqueueClientChatSave(_stSaveQueueKey, async () => {',
                '        // [ST-LagFix v9.0.8] _stSaveSafetyShieldV908',
                '        const _stSendStreamSave = async () => ({ ok: true });',
                '        const _stLegacySave = async () => ({ ok: true });',
                ...inner,
                '        return result;',
                '        });',
                '        if (!_stFailedResult) return;',
                '        const result = _stFailedResult;',
                '        const errorData = await result.json();',
                '        if (!errorData?.error) throw new Error(result.statusText);',
                '    } catch (error) {',
                '        console.error(error);',
                "        toastr.error(t`Check the server connection and reload the page to prevent data loss.`, t`Chat could not be saved`);",
                '    } finally {',
                '        _stActiveChatSaves = Math.max(0, _stActiveChatSaves - 1);',
                '    }',
            ]
            : [
                '    try {',
                '        const _stSendStreamSave = async () => ({ ok: true });',
                '        const _stLegacySave = async () => ({ ok: true });',
                ...inner,
                '        const errorData = await result.json();',
                '        if (!errorData?.error) throw new Error(result.statusText);',
                '    } catch (error) {',
                '        console.error(error);',
                "        toastr.error(t`Check the server connection and reload the page to prevent data loss.`, t`Chat could not be saved`);",
                '    }',
            ];
        return [
            "import { readNdjsonChatResponse as _stReadNdjsonChatV12, estimateChatSaveBytes as _stEstimateChatSaveBytesV12, buildCooperativeNdjsonBlob as _stBuildCooperativeNdjsonBlobV12, enqueueClientChatSave as _stEnqueueClientChatSave, runCoalescedChatSave as _stRunCoalescedChatSaveV12 } from './scripts/st-v8-chat-io.js';",
            "export async function getChat() { const response = await fetch('/api/chats/get', { headers: { ...getRequestHeaders(), 'X-ST-NDJSON': '1', 'X-ST-Mobile-Hydrate': '1' } }); // _stO1NdjsonRead _stSafeGetChatGuard\n data = await _stReadNdjsonChatV12(response, chatName); }",
            '// [ST-LagFix v11.3.1 / v11.3.2] _stSaveIntegrityGuardV1131 _stSaveIntegrityGuardV1132',
            'let _stActiveChatSaves = 0;',
            'let _stIsClearingChat = false;',
            'export async function saveChat({ chatName, withMetadata, mesId, force = false, chatData = undefined, newChat = false } = {}) {',
            '    const _stSnapChar = characters[this_chid];',
            "    const _stSnapAvatar = String(_stSnapChar?.avatar || '');",
            "    const _stSnapCharName = String(_stSnapChar?.name || '');",
            '    const metadata = { ...chat_metadata, ...(withMetadata || {}) };',
            '    const fileName = chatName ?? _stSnapChar?.chat;',
            '    if (!fileName && name2 === neutralCharacterName) {',
            '        return false;',
            '    }',
            '    if (!fileName || !_stSnapAvatar) {',
            "        console.warn('saveChat called without chat_name or character snapshot');",
            '        return false;',
            '    }',
            '    const trimmedChat = chat.slice();',
            '    // [ST-LagFix v9.0.8] _stSaveSafetyShieldV908 (_stChatLoadSaveGuardV7)',
            '    if (false) {',
            '        return false;',
            '    }',
            '    // /api/chats/st-save-stream _stStreamSaveScrollAwareV7 application/x-ndjson',
            ...saveBody,
            '}',
            '// [ST-LagFix v9.0.9] _stSaveChatCoalesceV61 _stSaveSafetyShieldV909',
            'function _stSnapChatSynced() {}',
            'export async function saveChatConditional({ newChat = false } = {}) {',
            '    return await _stSaveChatConditionalCore({ newChat });',
            '}',
            '// [ST-LagFix v11.9.0] _stPreSendSaveOptV119',
            'async function _stSaveChatConditionalCore({ newChat = false } = {}) {',
            '    try { await waitUntilCondition(() => !isChatSaving, DEFAULT_SAVE_EDIT_TIMEOUT, 100); } catch { return; }',
            '    try { cancelDebouncedChatSave(); isChatSaving = true; await saveChat({ newChat }); } finally { isChatSaving = false; }',
            '}',
            'export async function closeCurrentChat() {',
            "    await waitUntilCondition(() => !isChatSaving, debounce_timeout.extended, 10).catch(() => {});",
            '    await clearChat({ clearData: true });',
            '}',
        ].join('\n');
    };

    for (const mode of [{ name: 'queued', queued: true, expectRet: 'return null;' }, { name: 'unqueued', queued: false, expectRet: 'return true;' }]) {
        const dir = makeTmpDir(`st-w45-${mode.name}-`);
        try {
            const scriptPath = path.join(dir, 'public/script.js');
            fs.mkdirSync(path.dirname(scriptPath), { recursive: true });
            fs.writeFileSync(scriptPath, buildWave2SaveFixture({ queued: mode.queued }), 'utf8');

            const res = await patchChatsBufferClient({ stPath: dir, backup: makeNoopBackup() });
            assert.equal(res.status, 'applied', `${mode.name}: expected applied, got ${res.status}`);
            const patched = fs.readFileSync(scriptPath, 'utf8');
            execFileSync(process.execPath, ['--check', scriptPath]);

            assert.match(
                patched,
                new RegExp(`if \\(_v8Delta\\?\\.handled\\) \\{[\\s\\S]*?${mode.expectRet.replace(';', '\\;')}\\s*\\}`),
                `${mode.name}: _v8Delta?.handled must return ${mode.expectRet}`,
            );
            assert.match(
                patched,
                new RegExp(`if \\(result\\.ok\\) \\{[\\s\\S]*?void recordFullChatSynced\\([\\s\\S]*?\\}\\s*if \\(typeof _stSnapChatSynced === 'function'\\) setTimeout\\(_stSnapChatSynced, 0\\);\\s*${mode.expectRet.replace(';', '\\;')}\\s*\\}`),
                `${mode.name}: result.ok with nested blocks must return ${mode.expectRet}`,
            );
            if (mode.queued) {
                assert.equal(patched.includes('if (!_stFailedResult) return true;'), true, 'queued: outer check must return true');
            }
            assert.equal(
                patched.includes('if (!fileName && name2 === neutralCharacterName) {\n        return false;\n    }'),
                true,
                `${mode.name}: neutralCharacterName block must stay untouched`,
            );
            const res2 = await patchChatsBufferClient({ stPath: dir, backup: makeNoopBackup() });
            assert.equal(res2.status, 'already_applied', `${mode.name}: re-run must be already_applied`);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }
});

test('W4.6: awaitCoalescedChatSaveIdle waits across the microtask gap between Save A settling and queued Save B starting', async () => {
    const awaitIdle = /** @type {any} */ (chatIo).awaitCoalescedChatSaveIdle;
    resetCoalescedIfPresent();

    const state = { mes: 'A' };
    let releaseA = () => {};
    let releaseB = () => {};
    let bStarted = false;
    let bFinished = false;

    const pA = runCoalescedChatSave({
        newChat: false,
        isChatLoading: false,
        isChatSaving: false,
        getChatLoadFailed: () => false,
        getState: () => ({ hasChatId: true, messages: [{ mes: state.mes }], chatMetadata: { t: 1 }, chatId: 'c-w46', characterId: 0, groupId: null }),
        coreSaveFn: () => new Promise((resolve) => {
            releaseA = () => resolve(true);
        }),
    });

    state.mes = 'B';
    const pB = runCoalescedChatSave({
        newChat: false,
        isChatLoading: false,
        isChatSaving: false,
        getChatLoadFailed: () => false,
        getState: () => ({ hasChatId: true, messages: [{ mes: state.mes }], chatMetadata: { t: 1 }, chatId: 'c-w46', characterId: 0, groupId: null }),
        coreSaveFn: () => {
            bStarted = true;
            return new Promise((resolve) => {
                releaseB = () => {
                    bFinished = true;
                    resolve(true);
                };
            });
        },
    });

    let idleResolved = false;
    const idlePromise = awaitIdle(5000).then(() => { idleResolved = true; });

    releaseA();
    await pA;
    // Wait several microtasks while Save B starts and remains pending
    for (let i = 0; i < 6; i++) await Promise.resolve();
    assert.equal(bStarted, true, 'Save B must have started after Save A settled');
    assert.equal(idleResolved, false, 'awaitCoalescedChatSaveIdle must NOT resolve before queued Save B finishes');

    releaseB();
    await Promise.all([pB, idlePromise]);
    assert.equal(bFinished, true);
    assert.equal(idleResolved, true);
});

test('W4.7: /recent drain clears its 2000ms timer in finally inside try/catch, and prewarmAfterLockRe handles >600-char gap', async () => {
    const vanillaChats = fs.readFileSync(path.resolve('tests/fixtures/st-vanilla/src/endpoints/chats.js'), 'utf8');
    const dir = makeTmpDir('st-w47-');
    try {
        const chatsPath = path.join(dir, 'src/endpoints/chats.js');
        fs.mkdirSync(path.dirname(chatsPath), { recursive: true });
        fs.writeFileSync(chatsPath, vanillaChats, 'utf8');

        const res1 = await patchChatsBufferServer({ stPath: dir, backup: makeNoopBackup() });
        assert.equal(res1.status, 'applied');
        const patched1 = fs.readFileSync(chatsPath, 'utf8');

        const recentIdx = patched1.indexOf("router.post('/recent',");
        const recentSeg = patched1.slice(recentIdx, patched1.indexOf('\n});', recentIdx));
        assert.equal(recentSeg.includes('try {'), true, '/recent drain must wrap race in try/catch');
        assert.equal(recentSeg.includes('clearTimeout'), true, '/recent drain must call clearTimeout');
        assert.equal(recentSeg.includes('.finally('), true, '/recent drain must clear timer in .finally()');

        // Build >600-char (~750-char) gap between `});` and `_stPrewarmHotChatFromJsonl`
        const filler = `    // ${'x'.repeat(740)}\n`;
        const longGapChats = patched1.replace(
            /await _stWriteChatAtomicDirect\(filePath, _stFinalJsonl\);\s*\/\* _stSaveReliabilityV1556 \*\/\s*_stPrewarmHotChatFromJsonl\(filePath, _stFinalJsonl\);\s*\}\);/,
            `await _stWriteChatAtomicDirect(filePath, _stFinalJsonl);\n    });\n${filler}    _stPrewarmHotChatFromJsonl(filePath, _stFinalJsonl);`,
        );
        assert.notEqual(longGapChats, patched1, 'long gap fixture must differ from patched1');

        fs.writeFileSync(chatsPath, longGapChats, 'utf8');
        const res2 = await patchChatsBufferServer({ stPath: dir, backup: makeNoopBackup() });
        assert.equal(res2.status, 'applied', 'upgrade must move prewarm across ~750-char gap');
        const upgraded = fs.readFileSync(chatsPath, 'utf8');
        assert.match(
            upgraded,
            /await _stWriteChatAtomicDirect\(filePath, _stFinalJsonl\);\s*\/\* _stSaveReliabilityV1556 \*\/\s*_stPrewarmHotChatFromJsonl\(filePath, _stFinalJsonl\);\s*\}\);/,
        );
        assert.equal(isCoreHookApplied('patch_chats_buffer', 'src/endpoints/chats.js', upgraded), true);
        execFileSync(process.execPath, ['--check', chatsPath]);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

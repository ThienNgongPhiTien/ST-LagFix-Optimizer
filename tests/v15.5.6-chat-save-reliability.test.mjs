// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
    runCoalescedChatSave,
    estimateChatSaveBytes,
    buildCooperativeNdjsonBlob,
} from '../templates/st-v8-chat-io.js';
import * as chatIo from '../templates/st-v8-chat-io.js';
import { patchChatsBufferClient } from '../modules/patches/chats-buffer-client-patch.mjs';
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
                /if \(typeof chatSaveTimeout !== 'undefined' && chatSaveTimeout\)\s*\{\s*cancelDebouncedChatSave\(\);\s*await saveChatConditional\(\);\s*\}\s*await clearChat\(\{ clearData: true \}\);/,
                `${sc.name}: closeCurrentChat must flush pending chatSaveTimeout before clearChat`,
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

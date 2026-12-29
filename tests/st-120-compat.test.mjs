import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { fastBackfillWorldInfoFields } from '../templates/st-v9-wi-client.js';
import { buildBookIndex } from '../templates/st-v9-wi-pager.js';
import { processChatDeltaSave } from '../templates/st-v8-storage-engine.js';
import { collectExtensionManifests } from '../templates/st-v8-boot-engine.js';
import { isCoreHookApplied } from '../modules/core-patch-specs.mjs';
import { BackupSession } from '../modules/patch-primitives.mjs';
import { applyFrontendRenderPatch } from '../modules/patches/frontend-render-patch.mjs';
import { applyServerMiscPatch } from '../modules/patches/server-misc-patch.mjs';
import { patchChatsBufferServer } from '../modules/patches/chats-buffer-server-patch.mjs';
import { patchChatsBufferClient } from '../modules/patches/chats-buffer-client-patch.mjs';
import { patchWorldInfoClient } from '../modules/patches/worldinfo-client-patch.mjs';

function makeTmpDir(prefix = 'st-120-compat-') {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeCtx(stPath) {
    const backup = new BackupSession(stPath);
    const results = [];
    const incompatibleFiles = [];
    return {
        stPath,
        backup,
        selected: new Set(['patch_frontend_render_perf', 'patch_server_misc', 'patch_chats_buffer', 'patch_worldinfo_perf']),
        results,
        incompatibleFiles,
    };
}

test('ST 1.20 PR #5666: fastBackfillWorldInfoFields preserves Array and Object characterFilter', () => {
    const tpl120 = { key: [], keysecondary: [], comment: '', characterFilter: [] };
    const entries120 = [
        { uid: 1, characterFilter: [{ type: 'persona', name: 'hero.png', state: 'required' }] },
        { uid: 2 },
        { uid: 3, characterFilter: { isExclude: true, names: ['Alice'], tags: ['t1'] } },
    ];
    fastBackfillWorldInfoFields(entries120, tpl120);
    assert.deepEqual(entries120[0].characterFilter, [{ type: 'persona', name: 'hero.png', state: 'required' }]);
    assert.deepEqual(entries120[1].characterFilter, []);
    assert.deepEqual(entries120[2].characterFilter, { isExclude: true, names: ['Alice'], tags: ['t1'] });

    // Subsequent call without template argument must keep cached Array default
    const more120 = [{ uid: 4 }];
    fastBackfillWorldInfoFields(more120);
    assert.deepEqual(more120[0].characterFilter, []);

    // ST <= 1.19 Object template default still works
    const tpl119 = { key: [], keysecondary: [], comment: '', characterFilter: { isExclude: false, names: [], tags: [] } };
    const entries119 = [{ uid: 5 }];
    fastBackfillWorldInfoFields(entries119, tpl119);
    assert.deepEqual(entries119[0].characterFilter, { isExclude: false, names: [], tags: [] });
});

test('ST 1.20 PR #5666: st-v9-wi-pager buildBookIndex preserves Array and Object characterFilter', () => {
    const idx120 = buildBookIndex({
        entries: {
            0: { uid: 0, key: ['dragon'], characterFilter: [{ type: 'character', name: 'Aria', state: 'excluded' }] },
            1: { uid: 1, key: ['elf'] },
        },
    });
    assert.deepEqual(idx120.entries[0].characterFilter, [{ type: 'character', name: 'Aria', state: 'excluded' }]);
    assert.deepEqual(idx120.entries[1].characterFilter, []);

    const idx119 = buildBookIndex({
        entries: {
            0: { uid: 0, key: ['mage'], characterFilter: { isExclude: true, names: ['Bob'], tags: ['t2'] } },
            1: { uid: 1, key: ['orc'] },
        },
    });
    assert.deepEqual(idx119.entries[0].characterFilter, { isExclude: true, names: ['Bob'], tags: ['t2'] });
    assert.deepEqual(idx119.entries[1].characterFilter, { isExclude: false, names: [], tags: [] });
});

test('ST 1.20 PR #5666: worldinfo-client-patch lazily handles fillCharacterFilterOptionsHelper', async () => {
    const dir = makeTmpDir();
    try {
        const wiPath = path.join(dir, 'public/scripts/world-info.js');
        fs.mkdirSync(path.dirname(wiPath), { recursive: true });
        fs.writeFileSync(wiPath, `function fillCharacterFilterOptionsHelper({ characterFilter, entry }) {
    const filterItems = Array.isArray(entry.characterFilter) ? entry.characterFilter : [];

    /**
     * Adds selected options for filter items whose character, tag or persona no longer exists.
     * Without them the item would be invisible, and the next change to the filter would drop it silently.
     * @param {HTMLOptGroupElement} group Option group of the type
     * @param {string} type One of CHARACTER_FILTER_TYPES
     */
    const appendMissingItems = (group, type) => {
        const known = new Set([...group.children].map(option => /** @type {HTMLOptionElement} */(option).value));
        for (const item of filterItems) {
            if (item.type !== type || known.has(item.name)) continue;
            const option = document.createElement('option');
            option.innerText = t\`\${item.name} (missing)\`;
            option.value = item.name;
            option.selected = true;
            option.setAttribute('data-type', type);
            option.setAttribute('data-missing', 'true');
            group.append(option);
            known.add(item.name);
        }
    };

    // Characters optgroup
    const charGroup = document.createElement('optgroup');
    charGroup.label = t\`Characters\`;
    const characters = getContext().characters;
    characters.forEach((character) => {
        const option = document.createElement('option');
        const name = character.avatar.replace(/\\.[^/.]+$/, '') ?? character.name;
        option.innerText = name;
        option.value = name;
        option.selected = filterItems.some(f => f.type === CHARACTER_FILTER_TYPES.CHARACTER && f.name === name);
        option.setAttribute('data-type', CHARACTER_FILTER_TYPES.CHARACTER);
        charGroup.append(option);
    });
    appendMissingItems(charGroup, CHARACTER_FILTER_TYPES.CHARACTER);
    characterFilter.append(charGroup);

    // Tags optgroup
    const tagGroup = document.createElement('optgroup');
    tagGroup.label = t\`Tags\`;
    const tags = getContext().tags;
    tags.forEach((tag) => {
        const option = document.createElement('option');
        option.innerText = tag.name;
        option.value = tag.id;
        option.selected = filterItems.some(f => f.type === CHARACTER_FILTER_TYPES.TAG && f.name === tag.id);
        option.setAttribute('data-type', CHARACTER_FILTER_TYPES.TAG);
        tagGroup.append(option);
    });
    appendMissingItems(tagGroup, CHARACTER_FILTER_TYPES.TAG);
    characterFilter.append(tagGroup);

    // Personas optgroup
    const personaGroup = document.createElement('optgroup');
    personaGroup.label = t\`Personas\`;
    const personas = power_user.personas;
    Object.entries(personas).forEach(([avatarId, personaName]) => {
        const option = document.createElement('option');
        option.innerText = personaName;
        option.value = avatarId;
        option.selected = filterItems.some(f => f.type === CHARACTER_FILTER_TYPES.PERSONA && f.name === avatarId);
        option.setAttribute('data-type', CHARACTER_FILTER_TYPES.PERSONA);
        personaGroup.append(option);
    });
    appendMissingItems(personaGroup, CHARACTER_FILTER_TYPES.PERSONA);
    characterFilter.append(personaGroup);
}
`, 'utf8');
        const ctx = makeCtx(dir);
        const res = await patchWorldInfoClient(ctx, false);
        assert.equal(res.changed, true);
        const patched = fs.readFileSync(wiPath, 'utf8');
        assert.match(patched, /select2:opening/);
        assert.match(patched, /CHARACTER_FILTER_TYPES\.PERSONA/);
        assert.match(patched, /appendMissingItems\(personaGroup/);
        assert.match(patched, /data-missing/);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('ST 1.20 PR #6389: processChatDeltaSave handles 3-arg checkChatIntegrity and rejects race replacement', async () => {
    const dir = makeTmpDir();
    try {
        const chatsDir = path.join(dir, 'chats');
        const charDir = path.join(chatsDir, 'Aria');
        fs.mkdirSync(charDir, { recursive: true });
        const chatFile = path.join(charDir, 'chat1.jsonl');
        const initial = '{"chat_metadata":{"integrity":"abc"}}\n{"name":"Aria","mes":"hi"}';
        fs.writeFileSync(chatFile, initial, 'utf8');
        const st0 = fs.statSync(chatFile);

        let receivedBefore = null;
        const okRes = await processChatDeltaSave({
            op: 'append',
            chatFilePath: chatFile,
            cardName: 'Aria',
            backupDirectory: path.join(dir, 'backups'),
            integritySlug: 'abc',
            expectedSize: st0.size,
            expectedLines: 2,
            lines: [JSON.stringify({ name: 'User', mes: 'hello' })],
        }, {
            checkChatIntegrity: async (_file, _slug, before) => {
                receivedBefore = before;
                return Boolean(before && before.size > 0n);
            },
        });
        assert.equal(okRes.status, 200);
        assert.equal(typeof receivedBefore?.size, 'bigint');

        // Race condition: file changes during 3-arg checkChatIntegrity -> must reject 400 integrity
        const st1 = fs.statSync(chatFile);
        const raceRes = await processChatDeltaSave({
            op: 'append',
            chatFilePath: chatFile,
            cardName: 'Aria',
            backupDirectory: path.join(dir, 'backups'),
            integritySlug: 'abc',
            expectedSize: st1.size,
            expectedLines: 3,
            lines: [JSON.stringify({ name: 'Aria', mes: 'should not append' })],
        }, {
            checkChatIntegrity: async (file, _slug, before) => {
                assert.equal(typeof before?.size, 'bigint');
                fs.writeFileSync(file, initial + '\n{"name":"Other","mes":"raced"}', 'utf8');
                return true;
            },
        });
        assert.equal(raceRes.status, 400);
        assert.equal(raceRes.payload.error, 'integrity');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('ST 1.20 PR #6455: frontend-render-patch preserves depth on hidden messages and upgrades v4.4.0', async () => {
    const dir = makeTmpDir();
    try {
        const scriptPath = path.join(dir, 'public/script.js');
        fs.mkdirSync(path.dirname(scriptPath), { recursive: true });
        fs.writeFileSync(scriptPath, `export function messageFormatting(mes, ch_name, isSystem, isUser, messageId) {
        const isChatMessage = messageId >= 0 && messageId < chat.length;
        const depth = isChatMessage ? chat.slice(Number(messageId) + 1).filter(x => !x.is_system).length : undefined;
        return depth;
}
`, 'utf8');
        const ctx = makeCtx(dir);
        await applyFrontendRenderPatch(ctx);
        const patched = fs.readFileSync(scriptPath, 'utf8');
        assert.match(patched, /const _stMid = Number\(messageId\);/);
        assert.doesNotMatch(patched, /&& !chat\[_stMid\]\.is_system\)/);

        const fn = new Function('chat', 'messageId', `${patched.match(/let depth;[\s\S]*?\n        \}/)[0]}\nreturn depth;`);
        const chat = [false, true, false, false, true, false].map((is_system) => ({ is_system }));
        const depths = chat.map((_, id) => fn(chat, id));
        assert.deepEqual(depths, [3, 3, 2, 1, 1, 0]);

        // Also upgrades legacy v4.4.0 patched script.js
        fs.writeFileSync(scriptPath, `export function messageFormatting(mes, ch_name, isSystem, isUser, messageId) {
        let depth;
        const _stMid = Number(messageId);
        if (messageId >= 0 && Number.isInteger(_stMid) && _stMid >= 0 && _stMid < chat.length && (_stMid in chat) && chat[_stMid] && !chat[_stMid].is_system) {
            depth = 0;
            for (let _stI = _stMid + 1; _stI < chat.length; _stI++) {
                if ((_stI in chat) && chat[_stI] && !chat[_stI].is_system) depth++;
            }
        }
        return depth;
}
`, 'utf8');
        await applyFrontendRenderPatch(makeCtx(dir));
        const upgraded = fs.readFileSync(scriptPath, 'utf8');
        assert.doesNotMatch(upgraded, /&& !chat\[_stMid\]\.is_system\)/);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('ST 1.20 PR #6342, #6343, #6472: core predicates and server-misc preserve native upstream improvements', async () => {
    const fakeChars = [
        'const shallowCache = new Map();',
        'if (shallow && shallowCache.has(cacheKey)) {}',
        '_stCharChatCacheV52 _stCharAllBufCacheV6 _stWriteCharAllInvV1122 _stWriteCharAllInvV113 _stInvalidateCharCachesV114',
        'if (cachedData) { memoryCache.set(cacheKey, cachedData); }',
        'await cache.deleteFile(path.join(this.cachePath, key));',
    ].join('\n');
    assert.equal(isCoreHookApplied('patch_characters_cache', 'src/endpoints/characters.js', fakeChars), true);

    const dir = makeTmpDir();
    try {
        const utilPath = path.join(dir, 'src/util.js');
        fs.mkdirSync(path.dirname(utilPath), { recursive: true });
        const stockUtil = `export class MemoryLimitedMap {
    constructor() {}
}
export function removeOldBackups(directory, prefix, limit = null) {
    const backupPattern = new RegExp(\`^\${prefix}.*\\\\d{8}-\\\\d{6}\\\\.(?:json|jsonl)$\`);
    return backupPattern;
}
function getBackupTimestamp(fileName) {
    const match = fileName.match(/(\\d{8}-\\d{6})(?:\\.[^.]+)?$/);
    return match ? match[1] : fileName;
}
export async function readFirstLine(filePath) {
    const stream = fs.createReadStream(filePath, { encoding: 'utf8' });
    const closed = new Promise(resolve => stream.once('close', resolve));
    try {
        for await (const line of readline.createInterface({ input: stream })) {
            return line;
        }
        return '';
    } finally {
        stream.destroy();
        await closed;
    }
}
`;
        fs.writeFileSync(utilPath, stockUtil, 'utf8');
        await applyServerMiscPatch(makeCtx(dir));
        const afterUtil = fs.readFileSync(utilPath, 'utf8');
        // Native ST 1.20.0 removeOldBackups and async readFirstLine must be preserved untouched
        assert.match(afterUtil, /function getBackupTimestamp\(fileName\)/);
        assert.match(afterUtil, /export async function readFirstLine\(filePath\)/);
        assert.match(afterUtil, /stream\.destroy\(\);/);
        assert.doesNotMatch(afterUtil, /_stFastBackupPruneV52/);
        assert.doesNotMatch(afterUtil, /_stSyncFirstLineV1131/);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('ST 1.20 PR #6369: st-v8-boot-engine allows symlinked extension folders but blocks escaping manifest.json', () => {
    const dir = makeTmpDir();
    try {
        const builtInDir = path.join(dir, 'built-in');
        const userExtDir = path.join(dir, 'user-ext');
        const globalExtDir = path.join(dir, 'global-ext');
        const externalExt = path.join(dir, 'external-good-ext');
        const secretFile = path.join(dir, 'secret.json');
        fs.mkdirSync(builtInDir, { recursive: true });
        fs.mkdirSync(userExtDir, { recursive: true });
        fs.mkdirSync(globalExtDir, { recursive: true });
        fs.mkdirSync(externalExt, { recursive: true });
        fs.writeFileSync(path.join(externalExt, 'manifest.json'), JSON.stringify({ display_name: 'Good Linked Ext' }));
        fs.writeFileSync(secretFile, JSON.stringify({ display_name: 'LEAKED SECRET' }));

        // 1. Legitimate symlinked extension folder -> MUST load
        fs.symlinkSync(externalExt, path.join(globalExtDir, 'good-linked'), 'junction');

        // 2. Malicious extension with manifest.json symlink escaping directory -> MUST block
        const badExt = path.join(globalExtDir, 'bad-escape');
        fs.mkdirSync(badExt, { recursive: true });
        let fileSymlinkCreated = false;
        try {
            fs.symlinkSync(secretFile, path.join(badExt, 'manifest.json'), 'file');
            fileSymlinkCreated = true;
        } catch {
            // Unprivileged Windows environments may disallow file symlinks without Developer Mode
        }

        const result = collectExtensionManifests({ builtInDir, userExtDir, globalExtDir });
        assert.equal(result.manifests['third-party/good-linked']?.display_name, 'Good Linked Ext');
        if (fileSymlinkCreated) {
            assert.equal(result.manifests['third-party/bad-escape'], undefined);
        }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('ST 1.20 PR #5980/#6330/#6389/#6484/#5983: chats server & client patches preserve ST 1.20 guards', async () => {
    const dir = makeTmpDir();
    try {
        const chatsSrv = path.join(dir, 'src/endpoints/chats.js');
        const scriptCli = path.join(dir, 'public/script.js');
        fs.mkdirSync(path.dirname(chatsSrv), { recursive: true });
        fs.mkdirSync(path.dirname(scriptCli), { recursive: true });

        fs.writeFileSync(chatsSrv, `import fs from 'node:fs';
export async function getChatInfo(pathToFile, additionalData = {}, withMetadata = false, matcher = null) {
    const hasMatcher = (typeof matcher === 'function');
    if (stats.size === 0) {
        return chatData;
    }

    return new Promise((res, rej) => {});
}
export async function trySaveChat(chatData, filePath, skipIntegrityCheck = false, handle, cardName, backupDirectory, isNewChat = false) {
    const jsonlData = chatData?.map(m => JSON.stringify(m)).join('\\n');
    const doIntegrityCheck = (checkIntegrity && !skipIntegrityCheck);
    const chatIntegritySlug = doIntegrityCheck ? chatData?.[0]?.chat_metadata?.integrity : undefined;
    if (doIntegrityCheck) {
        const before = fs.statSync(filePath, { bigint: true, throwIfNoEntry: false });
        const valid = await checkChatIntegrity(filePath, chatIntegritySlug, before);
        const after = fs.statSync(filePath, { bigint: true, throwIfNoEntry: false });
        if (!valid || before?.ino !== after?.ino || before?.ctimeNs !== after?.ctimeNs || before?.size !== after?.size) {
            throw new IntegrityMismatchError('mismatch');
        }
    }
    if (doIntegrityCheck && isNewChat && (tryReadFileSync(filePath) ?? '').split('\\n').filter(line => line.trim()).length > 1) {
        throw new IntegrityMismatchError('new chat');
    }
    if (skipIntegrityCheck) {
        const previousContent = tryReadFileSync(filePath);
        if (previousContent) {
            backupChat(backupDirectory, cardName, previousContent, 'chat_pre_overwrite_');
        }
    }
    tryWriteFileSync(filePath, jsonlData);
    getBackupFunction(handle, cardName)(backupDirectory, cardName, jsonlData);
}
router.post('/get', validateAvatarUrlMiddleware, function (request, response) {
        return response.send(getChatData(chatFilePath));
});
router.post('/import', validateAvatarUrlMiddleware, function (request, response) {});
`, 'utf8');

        fs.writeFileSync(scriptCli, `export async function selectCharacterById(id) {
        if (!is_send_press) {
            const isOpenOutdated = startChatOpen();
            setCharacterId(undefined);
            setCharacterName('');
            resetSelectedGroup();
            await clearChat({ clearData: true });
            if (isOpenOutdated()) {
                return;
            }
        }
}
export async function getChat() {
    try {
        const response = await fetch('/api/chats/get', {
            method: 'POST',
            headers: getRequestHeaders(),
            cache: 'no-cache',
            body: JSON.stringify({
                ch_name: characters[characterId].name,
                file_name: chatName,
                avatar_url: characters[characterId].avatar,
            }),
        });

        if (!response.ok) {
            throw new Error('Chat could not be loaded');
        }

        data = await response.json();
        if (Array.isArray(data) && data.length > 0) {
            /** @type {ChatHeader} */
            const chatHeader = data.shift();
            chat_metadata = chatHeader?.chat_metadata ?? {};
            chat.splice(0, chat.length, ...data);
            chat.forEach(ensureMessageMediaIsArray);
        } else {
            // An empty chat file
            chat.splice(0, chat.length);
            chat_metadata = {};
        }
    } catch (error) {}
}
export async function saveChat({ chatName, withMetadata, mesId, force = false, chatData = undefined, newChat = false } = {}) {
    const metadata = { ...chat_metadata, ...(withMetadata || {}) };
    const fileName = chatName ?? characters[this_chid]?.chat;
    const trimmedChat = [];
    const chatHeader = {};
    try {
        const saveChatRequest = await compressRequest({
            method: 'POST',
            cache: 'no-cache',
            headers: getRequestHeaders(),
            body: JSON.stringify({
                ch_name: characters[this_chid].name,
                file_name: fileName,
                chat: [chatHeader, ...trimmedChat],
                avatar_url: characters[this_chid].avatar,
                force: force,
                new_chat: newChat,
            }),
        });
        const result = await fetch('/api/chats/save', saveChatRequest);

        if (result.ok) {
            return;
        }
    } catch (error) {}
}
export async function saveMetadata() {
    return await saveChatConditional();
}

/**
 * Hard ceiling on how long saveChatConditional() will hold the save lock, in ms.
 * Guards against an await inside saveChat() that never settles.
 * @type {number}
 */
const SAVE_CHAT_HARD_TIMEOUT = 60000;

export async function saveChatConditional() {
    try {
        await waitUntilCondition(() => !isChatSaving, DEFAULT_SAVE_EDIT_TIMEOUT, 100);
    } catch {
        console.warn('Timeout waiting for chat to save');
        return;
    }

    try {
        cancelDebouncedChatSave();

        isChatSaving = true;

        // saveChat() can await a promise that never settles - notably the chat
        // integrity Popup.show.input(), which waits on user input with no timeout.
        // If that never resolves, the finally block below never runs, isChatSaving
        // stays true for the life of the page, and every subsequent call bails out
        // at the guard above and silently returns without saving. Race it so the
        // lock is always released.
        const savePromise = selected_group ? saveGroupChat(selected_group, true) : saveChat();
        let saveTimer;
        const saveTimeout = new Promise((_, reject) => {
            saveTimer = setTimeout(() => reject(new Error('saveChat did not settle within the timeout; releasing the save lock')), SAVE_CHAT_HARD_TIMEOUT);
        });
        try {
            await Promise.race([savePromise, saveTimeout]);
        } finally {
            clearTimeout(saveTimer);
        }

        // Save token and prompts cache to IndexedDB storage
        saveTokenCache();
        saveItemizedPrompts(getCurrentChatId());
    } catch (error) {
        console.error('Error saving chat', error);
    } finally {
        isChatSaving = false;
    }
}
`, 'utf8');

        const ctx = makeCtx(dir);
        const rSrv = await patchChatsBufferServer(ctx);
        assert.equal(rSrv.changed, true, JSON.stringify(rSrv));
        const srvAfter = fs.readFileSync(chatsSrv, 'utf8');
        assert.match(srvAfter, /_stCheckChatIntegritySafe\(filePath, chatIntegritySlug\)/);
        assert.match(srvAfter, /chatData\.is_empty = itemCounter === 1 && jsonData\.mes === undefined;/);
        assert.match(srvAfter, /doIntegrityCheck && isNewChat && _stInspectDiskChatHead\(filePath\)\.lineCount > 1/);
        assert.match(srvAfter, /chat_pre_overwrite_/);

        const rCli = await patchChatsBufferClient(ctx);
        assert.equal(rCli.changed, true);
        const cliAfter = fs.readFileSync(scriptCli, 'utf8');
        assert.match(cliAfter, /SAVE_CHAT_HARD_TIMEOUT = 60000/);
        assert.match(cliAfter, /await clearChat\(\{ clearData: true \}\);\s*if \(isOpenOutdated\(\)\) \{\s*return;\s*\}\s*setCharacterId\(undefined\)/);
        assert.match(cliAfter, /new_chat: newChat/);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('ST 1.20.1 parseConfigYaml reads whitelist/proxy/upload keys and fastBackfillWorldInfoFields runs migrateCfFn', async () => {
    const { parseConfigYaml } = await import('../modules/st-workspace.mjs');

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st1201-cfg-'));
    try {
        const cfgPath = path.join(dir, 'config.yaml');
        fs.writeFileSync(cfgPath, [
            'port: 8000',
            'dataRoot: ./data',
            'performance:',
            '  memoryCacheCapacity: 2gb',
            '  lazyLoadCharacters: true',
            'privateAddressWhitelist:',
            '  mode: auto',
            '  allowedRanges:',
            '    - 127.0.0.0/8',
            'forwardedHeaders:',
            '  trustedProxies:',
            '    - 127.0.0.1',
            '    - ::1',
            'uploads:',
            '  maxFileSizeMb: 512',
        ].join('\n'), 'utf8');

        const parsed = parseConfigYaml(cfgPath);
        assert.equal(parsed.privateAddressWhitelistMode, 'auto');
        assert.deepEqual(parsed.trustedProxies, ['127.0.0.1', '::1']);
        assert.equal(parsed.maxUploadFileSizeMb, 512);
        assert.equal(parsed.memoryCacheCapacity, '2gb');
        assert.equal(parsed.lazyLoadCharacters, true);

        const legacyCfg = path.join(dir, 'legacy.yaml');
        fs.writeFileSync(legacyCfg, 'port: 8001\n', 'utf8');
        const legacy = parseConfigYaml(legacyCfg);
        assert.equal(legacy.privateAddressWhitelistMode, null);
        assert.deepEqual(legacy.trustedProxies, []);
        assert.equal(legacy.maxUploadFileSizeMb, null);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }

    const migrated = [];
    const entries = [{ uid: 1, key: ['a'], characterFilter: { isExclude: true, names: ['Alice'], tags: [] } }];
    fastBackfillWorldInfoFields(entries, { key: [], keysecondary: [], characterFilter: [] }, (entry) => {
        migrated.push(entry.uid);
        entry.characterFilter = [{ type: 'character', name: 'Alice', state: 'excluded' }];
    });
    assert.deepEqual(migrated, [1]);
    assert.deepEqual(entries[0].characterFilter, [{ type: 'character', name: 'Alice', state: 'excluded' }]);
});

test('v11.6.0 Task 1.1: scan-checklist emits non-penalizing ST 1.20.1 info hints', async () => {
    const { parseConfigYaml } = await import('../modules/st-workspace.mjs');
    const { synthesizeScanChecklist } = await import('../modules/scan-checklist.mjs');
    const dir = makeTmpDir('st-120-hints-');
    try {
        const cfgPath = path.join(dir, 'config.yaml');
        fs.writeFileSync(cfgPath, [
            'port: 8000',
            'listen: true',
            'enableUserAccounts: true',
            'privateAddressWhitelist:',
            '  mode: auto',
            'uploads:',
            '  maxFileSizeMb: 500',
        ].join('\n'), 'utf8');
        const cfg = parseConfigYaml(cfgPath);
        assert.equal(cfg.listen, true);
        assert.equal(cfg.enableUserAccounts, true);

        const baseFacts = {
            sysInfo: { platform: 'win32', isAndroid: false, ram: { totalGB: 16 }, node: { hasNativeCrc32: true } },
            isAndroid: false,
            isMac: false,
            platform: 'win32',
            config: { ...cfg, memoryCacheCapacity: '1gb', lazyLoadCharacters: true, useDiskCache: true },
            settingsStats: { ultraLiteEnabled: false, renderDepth: 3, bloatedDisabledScripts: [], orphanTempFiles: [], ejsPresent: false, fastUiMode: true, blurStrength: 0, reducedMotion: true, noShadows: true, cotRedosCount: 0, cotPatchedCount: 0 },
            presetsStats: { totalFiles: 0, totalMB: 0, cotRedosPresets: [], cotPatchedPresets: 0, bloatedPresets: [], bloatedTotalMB: 0 },
            worldsStats: { totalFiles: 5, totalMB: 1, scriptBoundWorlds: 0, cotRedosWorlds: [], cotPatchedWorlds: 0, bloatedWorlds: [], bloatedTotalMB: 0 },
            cardStats: { cardCount: 1, totalMB: 1, totalCardUtf16MB: 1, cotRedosCards: [], duplicateCardScripts: [] },
            duplicateExtensions: [],
            xray: { bloatedChats: [{ sizeMB: 450 }] },
            charCacheStats: { count: 0, totalMB: 0 },
            backupsStats: { count: 0, totalMB: 0 },
            recommendations: { memoryCacheCapacity: '1gb', ultraLiteCache: '512mb', serverRamMB: 2048 },
            core: { status: 'ok', ramCacheDetails: [], lazyOaiDetails: [], macros2Details: [], frontendRenderDetails: [], extHookDetails: [] },
            stVersion: '1.20.1',
        };
        const out120 = synthesizeScanChecklist(baseFacts);
        const ids120 = new Set(out120.checks.map((c) => c.id));
        assert.equal(ids120.has('info_st120_lan_whitelist'), true);
        assert.equal(ids120.has('info_st120_large_upload_limit'), true);
        assert.equal(ids120.has('info_st120_worldinfo_migration'), true);
        for (const id of ['info_st120_lan_whitelist', 'info_st120_large_upload_limit', 'info_st120_worldinfo_migration']) {
            const item = out120.checks.find((c) => c.id === id);
            assert.equal(item.status, 'info');
            assert.equal(item.category, 'optional');
        }

        const out119 = synthesizeScanChecklist({
            ...baseFacts,
            config: { ...baseFacts.config, listen: false, enableUserAccounts: false },
            xray: { bloatedChats: [] },
            stVersion: '1.19.1',
        });
        assert.equal(out119.checks.some((c) => c.id.startsWith('info_st120_')), false);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('v11.6.0 Task 1.2 & 1.3: WI delta-save migration guard & comfyBreaker 403/cooldown/force', async () => {
    const wiPatchSrc = fs.readFileSync(path.resolve('modules/patches/worldinfo-server-patch.mjs'), 'utf8');
    assert.ok(wiPatchSrc.includes("fallbackFullSave: true, reason: 'characterFilter_schema_migration'"));

    const { createComfyCircuitBreaker } = await import('../templates/st-v9-cdn-cache.js');
    const breaker = createComfyCircuitBreaker();
    const call = (status, { comfyUrl = 'http://127.0.0.1:8188', headers = {}, query = {} } = {}) => {
        let endedStatus = null;
        let endedJson = null;
        let nextCalled = false;
        const req = { body: { comfy_url: comfyUrl }, headers, query };
        const res = {
            statusCode: 200,
            status(c) { this.statusCode = c; return this; },
            json(obj) { endedStatus = this.statusCode; endedJson = obj; return this.end(JSON.stringify(obj)); },
            end() { endedStatus = this.statusCode; return this; },
        };
        breaker.middleware(req, res, () => {
            nextCalled = true;
            res.statusCode = status;
            res.end();
        });
        return { nextCalled, endedStatus, endedJson };
    };

    // 403 never trips breaker
    const r403 = call(403);
    assert.equal(r403.nextCalled, true);
    assert.equal(breaker.getState().trippedUrl, null);

    // 500 trips breaker, next call short-circuits
    call(500);
    assert.equal(breaker.getState().trippedUrl, 'http://127.0.0.1:8188');
    const rBlocked = call(200);
    assert.equal(rBlocked.nextCalled, false);
    assert.equal(rBlocked.endedStatus, 500);

    // force=1 bypasses and resets
    const rForced = call(200, { query: { force: '1' } });
    assert.equal(rForced.nextCalled, true);
    assert.equal(breaker.getState().trippedUrl, null);
});

test('v11.6.0 Task 1.4 & 1.5: cold FTS5 budget cap + async Zstd dedup + sqlite defensive fallback', async () => {
    const { createSqliteStore } = await import('../templates/st-sqlite-store.js');
    const { createStaticRamCache } = await import('../templates/st-v8-http-engine.js');
    const dir = makeTmpDir('st-120-budget-');
    try {
        const chatsDir = path.join(dir, 'chats');
        fs.mkdirSync(chatsDir, { recursive: true });
        const files = [];
        for (let i = 0; i < 65; i++) {
            const fp = path.join(chatsDir, `c-${i}.jsonl`);
            const line = i === 60
                ? '{"name":"Hero","mes":"RareDragonToken7766 in chat sixty"}'
                : '{"name":"Hero","mes":"Common story line repeated many times"}';
            fs.writeFileSync(fp, '{"user_name":"U"}\n' + line + '\n', 'utf8');
            files.push(fp);
        }
        const store = createSqliteStore({ dbPath: path.join(dir, 'b.sqlite') });
        store.setFts5Mode?.('on');
        const first = store.syncAndSearchChats(files, ['raredragontoken7766'], { maxIndexFiles: 20, maxIndexMs: 250 });
        assert.equal(first, null, 'partial cold index exceeding maxIndexFiles must return null for safe fallback');
        await new Promise((r) => setTimeout(r, 250));
        const warm = store.syncAndSearchChats(files, ['raredragontoken7766'], { maxIndexFiles: 20, maxIndexMs: 250 });
        assert.equal(warm?.size, 1);
        store.close?.();

        const pub = path.join(dir, 'public');
        fs.mkdirSync(pub, { recursive: true });
        const big = 'function demo(a,b){return a+b;}\n'.repeat(2500);
        fs.writeFileSync(path.join(pub, 'app.js'), big, 'utf8');
        const ram = createStaticRamCache({ publicRoot: pub });
        const entry = ram.resolveAsset('/app.js');
        const [c1, c2] = await Promise.all([
            ram.getCompressedBufferAsync(entry, 'zstd, gzip'),
            ram.getCompressedBufferAsync(entry, 'zstd, gzip'),
        ]);
        assert.ok(c1 && c2);
        assert.equal(c1.buf, c2.buf, 'concurrent async compression requests must share one in-flight job');
        assert.equal(c1.encoding === 'zstd' || c1.encoding === 'gzip', true);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('v11.6.0 Task 2.1: st-context.js patch preserves ST 1.20.1 API surface', async () => {
    const dir = makeTmpDir('st-120-ctx-');
    try {
        const ctxPath = path.join(dir, 'public/scripts/st-context.js');
        fs.mkdirSync(path.dirname(ctxPath), { recursive: true });
        fs.writeFileSync(ctxPath, `export function getContext() {
    return {
        accountStorage,
        chat,
        characters,
        isGenerating,
        chatInput: { send: sendChatInput },
        characterCards: { import: (files) => processDroppedFiles(files) },
        actions: { register: registerAction, list: listActions },
        swipe: { state: () => swipeState },
        constants: { unset: UNSET_VALUE },
    };
}

export default getContext;
`, 'utf8');
        const ctx = makeCtx(dir);
        await applyFrontendRenderPatch(ctx);
        const patched = fs.readFileSync(ctxPath, 'utf8');
        assert.ok(patched.includes('_stFastContextV62'));
        for (const sym of ['isGenerating', 'chatInput:', 'characterCards:', 'actions:', 'swipe:']) {
            assert.ok(patched.includes(sym), `getContext() must preserve ${sym}`);
        }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('C2b-1: webpack-serve.js preserves !pruneCache and repairs previously stripped condition', async () => {
    const { execFileSync } = await import('node:child_process');
    const dir = makeTmpDir('st-c2b-wp-');
    try {
        const wpPath = path.join(dir, 'src/middleware/webpack-serve.js');
        fs.mkdirSync(path.dirname(wpPath), { recursive: true });
        const stockV120 = [
            "import path from 'node:path';",
            "import webpack from 'webpack';",
            "export default function getWebpackServeMiddleware() {",
            "    function devMiddleware(req, res, next) {",
            "        const publicLibConfig = getPublicLibConfig();",
            "        const outputPath = publicLibConfig.output?.path;",
            "        const outputFile = publicLibConfig.output?.filename;",
            "        const parsedPath = path.parse(req.path);",
            "",
            "        if (req.method === 'GET' && parsedPath.dir === '/' && parsedPath.base === outputFile) {",
            "            return res.sendFile(outputFile, { root: outputPath });",
            "        }",
            "",
            "        next();",
            "    }",
            "    devMiddleware.runWebpackCompiler = ({ forceDist = false, pruneCache = false } = {}) => {",
            "        console.log();",
            "        console.log('Compiling frontend libraries...');",
            "",
            "        const publicLibConfig = getPublicLibConfig({ forceDist, pruneCache });",
            "        const compiler = webpack(publicLibConfig);",
            "        return Promise.resolve(compiler);",
            "    };",
            "    return devMiddleware;",
            "}",
        ].join('\n');
        fs.writeFileSync(wpPath, stockV120, 'utf8');
        await applyServerMiscPatch(makeCtx(dir));
        const patched = fs.readFileSync(wpPath, 'utf8');
        assert.ok(patched.includes('if (!forceDist && !pruneCache && outputPath && outputFile)'));
        assert.equal(isCoreHookApplied('patch_server_misc', 'src/middleware/webpack-serve.js', patched), true);
        execFileSync(process.execPath, ['--check', wpPath]);

        const stripped = patched.replace('if (!forceDist && !pruneCache && outputPath && outputFile)', 'if (!forceDist && outputPath && outputFile)');
        assert.equal(isCoreHookApplied('patch_server_misc', 'src/middleware/webpack-serve.js', stripped), false);
        fs.writeFileSync(wpPath, stripped, 'utf8');
        await applyServerMiscPatch(makeCtx(dir));
        const repaired = fs.readFileSync(wpPath, 'utf8');
        assert.ok(repaired.includes('if (!forceDist && !pruneCache && outputPath && outputFile)'));
        assert.equal(isCoreHookApplied('patch_server_misc', 'src/middleware/webpack-serve.js', repaired), true);
        execFileSync(process.execPath, ['--check', wpPath]);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('C2b-2: sprites.js injects cache invalidation strictly inside target routes', async () => {
    const { execFileSync } = await import('node:child_process');
    const dir = makeTmpDir('st-c2b-sprites-');
    try {
        const spritesPath = path.join(dir, 'src/endpoints/sprites.js');
        fs.mkdirSync(path.dirname(spritesPath), { recursive: true });
        const stockSprites = [
            "import fs from 'node:fs';",
            "import path from 'node:path';",
            "import express from 'express';",
            "export const router = express.Router();",
            "router.post('/decoy', (request, response) => {",
            "        const ok = true;",
            "        if (!ok) {",
            "        return response.sendStatus(200);",
            "        }",
            "        return response.send({ ok: true });",
            "});",
            "router.get('/get', function (request, response) {",
            "    const name = String(request.query.name);",
            "    const isSubfolder = name.includes('/');",
            "    const spritesPath = getSpritesPath(request.user.directories, name, isSubfolder);",
            "    let sprites = [];",
            "",
            "    try {",
            "        if (spritesPath && fs.existsSync(spritesPath) && fs.statSync(spritesPath).isDirectory()) {",
            "            sprites = fs.readdirSync(spritesPath)",
            "                .filter(file => {",
            "                    const mimeType = mime.lookup(file);",
            "                    return mimeType && mimeType.startsWith('image/');",
            "                })",
            "                .map((file) => {",
            "                    const pathToSprite = path.join(spritesPath, file);",
            "                    const mtime = fs.statSync(pathToSprite).mtime?.toISOString().replace(/[^0-9]/g, '').slice(0, 14);",
            "",
            "                    const fileName = path.parse(pathToSprite).name.toLowerCase();",
            "                    // Extract the label from the filename via regex, which can be suffixed with a sub-name, either connected with a dash or a dot.",
            "                    // Examples: joy.png, joy-1.png, joy.expressive.png",
            "                    const label = fileName.match(/^(.+?)(?:[-\\\\.].*?)?$/)?.[1] ?? fileName;",
            "",
            "                    return {",
            "                        label: label,",
            "                        path: clientRelativeUrl(request.user.directories.root, pathToSprite) + (mtime ? `?t=${mtime}` : ''),",
            "                    };",
            "                });",
            "        }",
            "    } catch (err) {",
            "        console.error(err);",
            "    }",
            "    return response.send(sprites);",
            "});",
            "router.post('/delete', async (request, response) => {",
            "    const spritesPath = getSpritesPath(request.user.directories, 'a', false);",
            "        return response.sendStatus(200);",
            "});",
            "router.post('/upload-zip', async (request, response) => {",
            "    const spritesPath = getSpritesPath(request.user.directories, 'a', false);",
            "        return response.send({ ok: true, count: sprites.length });",
            "});",
            "router.post('/upload', async (request, response) => {",
            "    const spritesPath = getSpritesPath(request.user.directories, 'a', false);",
            "        return response.send({ ok: true });",
            "});",
        ].join('\n');
        fs.writeFileSync(spritesPath, stockSprites, 'utf8');
        await applyServerMiscPatch(makeCtx(dir));
        const patched = fs.readFileSync(spritesPath, 'utf8');
        execFileSync(process.execPath, ['--check', spritesPath]);
        const decoySection = patched.slice(patched.indexOf("router.post('/decoy'"), patched.indexOf("router.get('/get'"));
        assert.equal(decoySection.includes('_stSpritesListCache.delete'), false);
        for (const route of ["router.post('/delete'", "router.post('/upload-zip'", "router.post('/upload'"]) {
            const start = patched.indexOf(route);
            const end = patched.indexOf('});', start);
            const section = patched.slice(start, end);
            assert.equal(section.includes('_stSpritesListCache.delete(spritesPath);'), true, `missing invalidation in ${route}`);
        }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('C2b-3 & C2c: context-aware _stExtractActiveOpenAINameFromBuf, backup scan upgrade, and upstream patches skipped', async () => {
    const { execFileSync } = await import('node:child_process');
    const { applyRamCachesPatch } = await import('../modules/patches/ram-caches-and-tokens-patch.mjs');
    const { applyPngAndCharsPatches } = await import('../modules/patches/png-and-chars.mjs');
    const dir = makeTmpDir('st-c2b-settings-');
    try {
        const setPath = path.join(dir, 'src/endpoints/settings.js');
        const extPath = path.join(dir, 'src/endpoints/extensions.js');
        const charsPath = path.join(dir, 'src/endpoints/characters.js');
        fs.mkdirSync(path.dirname(setPath), { recursive: true });
        const stockSettings = [
            "import fs from 'node:fs';",
            "import path from 'node:path';",
            "function readAndParseFromDirectory(directoryPath, fileExtension = '.json') {",
            "    const files = fs",
            "        .readdirSync(directoryPath)",
            "        .filter(x => path.parse(x).ext == fileExtension)",
            "        .sort();",
            "",
            "    const parsedFiles = [];",
            "",
            "    files.forEach(item => {",
            "        try {",
            "            const file = fs.readFileSync(path.join(directoryPath, item), 'utf-8');",
            "            parsedFiles.push(fileExtension == '.json' ? JSON.parse(file) : file);",
            "        } catch {",
            "            // skip",
            "        }",
            "    });",
            "",
            "    return parsedFiles;",
            "}",
            "function readPresetsFromDirectory(directoryPath, options = {}) {",
            "    const {",
            "        sortFunction,",
            "        removeFileExtension = false,",
            "        fileExtension = '.json',",
            "    } = options;",
            "",
            "    const files = fs.readdirSync(directoryPath).sort(sortFunction).filter(x => path.parse(x).ext == fileExtension);",
            "    const fileContents = [];",
            "    const fileNames = [];",
            "",
            "    files.forEach(item => {",
            "        try {",
            "            const file = fs.readFileSync(path.join(directoryPath, item), 'utf8');",
            "            JSON.parse(file);",
            "            fileContents.push(file);",
            "            fileNames.push(removeFileExtension ? item.replace(/\\.[^/.]+$/, '') : item);",
            "        } catch {",
            "            // skip",
            "            console.warn(`${item} is not a valid JSON`);",
            "        }",
            "    });",
            "",
            "    return { fileContents, fileNames };",
            "}",
            "function areFilesEqual(file1, file2) {",
            "    const content1 = fs.readFileSync(file1);",
            "    const content2 = fs.readFileSync(file2);",
            "    return content1.toString() === content2.toString();",
            "}",
            "export const router = express.Router();",
            "router.post('/save', function (request, response) {",
            "    try {",
            "        const pathToSettings = path.join(request.user.directories.root, SETTINGS_FILE);",
            "        writeFileAtomicSync(pathToSettings, JSON.stringify(request.body, null, 4), 'utf8');",
            "        triggerAutoSave(request.user.profile.handle);",
            "        response.send({ result: 'ok' });",
            "    } catch (err) {",
            "        console.error(err);",
            "        response.send(err);",
            "    }",
            "});",
            "router.post('/get', (request, response) => {",
            "    let settings;",
            "    try {",
            "        const pathToSettings = path.join(request.user.directories.root, SETTINGS_FILE);",
            "        settings = fs.readFileSync(pathToSettings, 'utf8');",
            "    } catch (e) {",
            "        return response.sendStatus(500);",
            "    }",
            "    response.send({",
            "        settings,",
            "    });",
            "});",
            "router.post('/get-snapshots', () => {});",
        ].join('\n');
        fs.writeFileSync(setPath, stockSettings, 'utf8');

        const stockExt = [
            "router.post('/delete', async (request, response) => {",
            "        await fs.promises.rm(extensionPath, { recursive: true });",
            "});",
            "router.get('/discover', function (request, response) {",
            "    const hasManifest = (p, f) => fs.existsSync(path.join(p, f, 'manifest.json'));",
            "    return response.send([]);",
            "});",
        ].join('\n');
        fs.writeFileSync(extPath, stockExt, 'utf8');

        const stockChars = [
            "const memoryCache = new MemoryLimitedMap(memoryCacheCapacity);",
            "async function readCharacterData(inputFile) {",
            "            if (cachedData) {",
            "                return cachedData;",
            "            }",
            "}",
            "const processCharacter = async (item, directories, { shallow }) => {};",
            "class DiskCache {",
            "    async verify() {",
            "            for (const key of this.hashedKeys) {",
            "                if (!validKeys.has(key)) {",
            "                    await cache.removeItem(key);",
            "                }",
            "            }",
            "    }",
            "}",
        ].join('\n');
        fs.writeFileSync(charsPath, stockChars, 'utf8');

        const ctx = makeCtx(dir);
        ctx.selected.add('patch_ram_caches');
        ctx.selected.add('patch_characters_cache');
        await applyServerMiscPatch(ctx);
        await applyRamCachesPatch(ctx);
        await applyPngAndCharsPatches(ctx);

        const patchedSet = fs.readFileSync(setPath, 'utf8');
        execFileSync(process.execPath, ['--check', setPath]);
        assert.ok(patchedSet.includes('return content1.toString() === content2.toString();'));
        assert.equal(patchedSet.includes('buf.indexOf(\'"preset_settings_openai"\')'), false);
        assert.equal(patchedSet.includes('const withTime = await Promise.all(entries.map('), false);
        assert.ok(patchedSet.includes("from '../st-v8-settings-engine.js'"));
        assert.ok(patchedSet.includes('createSettingsBufferStore('));
        assert.ok(patchedSet.includes('sendJsonBufFast as _stSendJsonBufFast'));
        assert.equal(isCoreHookApplied('patch_ram_caches', 'src/endpoints/settings.js', patchedSet), true);

        const {
            extractActiveOpenAINameFromBuf: extractActive,
            sendJsonBufFast,
            splitTextByParagraphChunks,
            createThumbRamCache,
            createOaiPresetRamCache,
        } = await import('../templates/st-v8-settings-engine.js');

        const longName = `Preset-${'x'.repeat(600)}-end`;
        assert.equal(extractActive(Buffer.from(JSON.stringify({
            extension_settings: { preset_settings_openai: 'DECOY_EXT' },
            note: '"preset_settings_openai": "DECOY_STR"',
            oai_settings: {
                nested: { preset_settings_openai: 'DECOY_NESTED' },
                preset_settings_openai: 'Real "Quoted" Preset',
            },
        }), 'utf8')), 'Real "Quoted" Preset');
        assert.equal(extractActive(Buffer.from(`\uFEFF${JSON.stringify({
            extension_settings: { fake: 1 },
            oai_settings: { preset_settings_openai: longName },
        })}`, 'utf8')), longName);
        assert.equal(extractActive(Buffer.from(JSON.stringify({
            extension_settings: { preset_settings_openai: 'DECOY_ONLY' },
        }), 'utf8')), '');
        assert.equal(extractActive(Buffer.from(JSON.stringify({
            oai_settings: { preset_settings_openai: 123 },
        }), 'utf8')), '');
        assert.equal(extractActive(Buffer.from('{invalid', 'utf8')), '');

        const sampleBuf = Buffer.from('{"ok":true}', 'utf8');
        let endedBuf = null;
        let sentBuf = null;
        const loopbackHeaders = new Map();
        const loopbackRes = {
            statusCode: 0,
            setHeader: (k, v) => loopbackHeaders.set(k, v),
            end: (b) => { endedBuf = b; return 'ended'; },
            send: (b) => { sentBuf = b; return 'sent'; },
        };
        assert.equal(sendJsonBufFast({ socket: { remoteAddress: '127.0.0.1' }, headers: {} }, loopbackRes, sampleBuf), 'ended');
        assert.equal(loopbackRes.statusCode, 200);
        assert.equal(loopbackHeaders.get('Content-Length'), sampleBuf.length);
        assert.equal(endedBuf, sampleBuf);
        assert.equal(sentBuf, null);

        const remoteRes = {
            statusCode: 0,
            setHeader: () => {},
            end: () => 'ended',
            send: (b) => { sentBuf = b; return 'sent'; },
        };
        assert.equal(sendJsonBufFast({ socket: { remoteAddress: '10.0.0.5' }, headers: {} }, remoteRes, sampleBuf), 'sent');
        assert.equal(sentBuf, sampleBuf);

        assert.equal(splitTextByParagraphChunks('short\n\ntext'), null);
        const bigParagraphs = Array.from({ length: 6 }, (_, i) => `p${i}-${'a'.repeat(1600)}`).join('\n\n');
        const chunks = splitTextByParagraphChunks(bigParagraphs, 8192, 3500);
        assert.ok(Array.isArray(chunks) && chunks.length > 1);
        assert.equal(chunks.join('\n\n'), bigParagraphs);

        const thumbStore = createThumbRamCache();
        thumbStore.bus.setDirectCap(4);
        assert.equal(thumbStore.bus.getStats().maxBytes, 4 * 1024 * 1024);
        thumbStore.bus.clear();
        assert.equal(thumbStore.bus.getStats().entries, 0);

        const presetStore = createOaiPresetRamCache({ writeFileAtomicSync: () => {} });
        presetStore.bus.setDirectCap(8);
        assert.equal(presetStore.bus.getStats().maxBytes, 8 * 1024 * 1024);
        presetStore.bus.clear();
        assert.equal(presetStore.bus.getStats().entries, 0);

        const legacyBlock = [
            'const _stSettingsRamCache = new Map();',
            'function _stExtractActiveOpenAINameFromBuf(buf) {',
            '    const idx = buf.indexOf(\'"preset_settings_openai"\');',
            '    return idx >= 0 ? \'bad\' : \'\';',
            '}',
            'async function _stBackupUserSettingsAsync(handle, preventDuplicates) {',
            '    const withTime = await Promise.all(entries.map(async (name) => name));',
            '    return withTime;',
            '}',
            '',
            'export const router = express.Router();',
        ].join('\n');
        const legacyPatchedSet = patchedSet.replace(
            /\/\/ \[ST-LagFix v6\.0\.0\] _stSettingsHyperV6[\s\S]*?export const router = express\.Router\(\);/,
            () => legacyBlock,
        );
        assert.equal(isCoreHookApplied('patch_ram_caches', 'src/endpoints/settings.js', legacyPatchedSet), false);
        fs.writeFileSync(setPath, legacyPatchedSet, 'utf8');
        await applyRamCachesPatch({ ...makeCtx(dir), selected: new Set(['patch_ram_caches']) });
        const upgradedSet = fs.readFileSync(setPath, 'utf8');
        assert.equal(upgradedSet.includes('buf.indexOf(\'"preset_settings_openai"\')'), false);
        assert.equal(upgradedSet.includes('const withTime = await Promise.all(entries.map('), false);
        assert.ok(upgradedSet.includes('createSettingsBufferStore('));
        assert.equal(isCoreHookApplied('patch_ram_caches', 'src/endpoints/settings.js', upgradedSet), true);
        execFileSync(process.execPath, ['--check', setPath]);

        const patchedExt = fs.readFileSync(extPath, 'utf8');
        assert.ok(patchedExt.includes('_stSafeExtDeleteV111'));
        assert.equal(patchedExt.includes('_stFastDiscoverV52'), false);
        assert.ok(patchedExt.includes('const hasManifest ='));

        const patchedChars = fs.readFileSync(charsPath, 'utf8');
        assert.ok(patchedChars.includes('await cache.removeItem(key);'));
        assert.equal(patchedChars.includes('fs.promises.unlink(path.join(this.cachePath, key))'), false);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('C2d & C2e: ST 1.20.1+ direct 3-arg checkChatIntegrity, restored <=1.19 fillCharacterAndTagOptionsHelper, and Wave3 supports both <=1.19 and 1.20+ backfill', async () => {
    const { applyWave8Patches } = await import('../modules/patches/wave-http-boot-patch.mjs');
    const wiPatcherSrc = fs.readFileSync(path.join(process.cwd(), 'modules/patches/worldinfo-client-patch.mjs'), 'utf8');
    assert.equal(wiPatcherSrc.includes('fillCharacterAndTagOptionsHelper'), true);
    assert.equal(wiPatcherSrc.includes('oldPatchedListFetch'), false);
    assert.equal(wiPatcherSrc.includes('v180LazySelect2Block'), false);

    const dir = makeTmpDir('st-c2de-');
    try {
        const chatsPath = path.join(dir, 'src/endpoints/chats.js');
        const wiPath = path.join(dir, 'public/scripts/world-info.js');
        const tokPath = path.join(dir, 'src/endpoints/tokenizers.js');
        const extSrvPath = path.join(dir, 'src/endpoints/extensions.js');
        const srvMainPath = path.join(dir, 'src/server-main.js');
        const extCliPath = path.join(dir, 'public/scripts/extensions.js');
        const filtersPath = path.join(dir, 'public/scripts/filters.js');
        const scriptPath = path.join(dir, 'public/script.js');
        fs.mkdirSync(path.dirname(chatsPath), { recursive: true });
        fs.mkdirSync(path.dirname(wiPath), { recursive: true });

        fs.writeFileSync(chatsPath, [
            "import fs from 'node:fs';",
            "export async function getChatInfo(pathToFile, additionalData = {}, withMetadata = false, matcher = null) {",
            "    const hasMatcher = (typeof matcher === 'function');",
            "    if (stats.size === 0) {",
            "        return chatData;",
            "    }",
            "",
            "    return new Promise((res, rej) => {});",
            "}",
            "export async function trySaveChat(chatData, filePath, skipIntegrityCheck = false, handle, cardName, backupDirectory, isNewChat = false) {",
            "    const jsonlData = chatData?.map(m => JSON.stringify(m)).join('\\n');",
            "    const doIntegrityCheck = (checkIntegrity && !skipIntegrityCheck);",
            "    const chatIntegritySlug = doIntegrityCheck ? chatData?.[0]?.chat_metadata?.integrity : undefined;",
            "    if (doIntegrityCheck) {",
            "        const before = fs.statSync(filePath, { bigint: true, throwIfNoEntry: false });",
            "        const valid = await checkChatIntegrity(filePath, chatIntegritySlug, before);",
            "        const after = fs.statSync(filePath, { bigint: true, throwIfNoEntry: false });",
            "        if (!valid || before?.ino !== after?.ino || before?.ctimeNs !== after?.ctimeNs || before?.size !== after?.size) {",
            "            throw new IntegrityMismatchError('mismatch');",
            "        }",
            "    }",
            "    tryWriteFileSync(filePath, jsonlData);",
            "    getBackupFunction(handle, cardName)(backupDirectory, cardName, jsonlData);",
            "}",
            "router.post('/get', validateAvatarUrlMiddleware, function (request, response) {",
            "        return response.send(getChatData(chatFilePath));",
            "});",
            "router.post('/group/get', (request, response) => {",
            "        return response.send(getChatData(chatFilePath));",
            "});",
            "router.post('/import', validateAvatarUrlMiddleware, function (request, response) {});",
        ].join('\n'), 'utf8');

        await patchChatsBufferServer(makeCtx(dir));
        const patchedChats = fs.readFileSync(chatsPath, 'utf8');
        const groupGetStart = patchedChats.indexOf("router.post('/group/get'");
        const groupGetEnd = patchedChats.indexOf('});', groupGetStart);
        assert.equal(patchedChats.slice(groupGetStart, groupGetEnd).includes('await _stStreamChatGetResponse'), false);
        assert.equal(patchedChats.includes('checkChatIntegrity.length >= 3'), false);
        assert.equal(patchedChats.includes('return Boolean(await checkChatIntegrity(filePath, integritySlug));'), false);

        const fnMatch = patchedChats.match(/async function _stCheckChatIntegritySafe\(filePath, integritySlug\) \{[\s\S]*?\n\}/);
        assert.ok(fnMatch);
        const testChat = path.join(dir, 'chat.jsonl');
        fs.writeFileSync(testChat, '{"chat_metadata":{"integrity":"abc"}}\n', 'utf8');
        let receivedBefore = null;
        const makeChecker = (checkImpl) => new Function('fs', 'checkChatIntegrity', `${fnMatch[0]}\nreturn _stCheckChatIntegritySafe;`)(fs, checkImpl);
        const okFn = makeChecker(async (_fp, _slug, before) => {
            receivedBefore = before;
            return true;
        });
        assert.equal(await okFn(testChat, 'abc'), true);
        assert.equal(typeof receivedBefore?.size, 'bigint');
        const raceFn = makeChecker(async (fp) => {
            fs.writeFileSync(fp, '{"chat_metadata":{"integrity":"abc"}}\n{"mes":"changed"}\n', 'utf8');
            return true;
        });
        assert.equal(await raceFn(testChat, 'abc'), false);

        fs.writeFileSync(tokPath, '', 'utf8');
        fs.writeFileSync(extSrvPath, '', 'utf8');
        fs.writeFileSync(srvMainPath, '', 'utf8');
        fs.writeFileSync(extCliPath, '', 'utf8');
        fs.writeFileSync(filtersPath, '', 'utf8');
        fs.writeFileSync(scriptPath, '', 'utf8');
        const wiBase = [
            "import { getOrBuildWiIndex, computeEntryScoreFast } from './st-v8-wi-engine.js';",
            "function refreshList() {",
            "        $('#world_info').find('option[value!=\"\"]').remove();",
            "        $('#world_editor_select').find('option[value!=\"\"]').remove();",
            "",
            "        world_names.forEach((item, i) => {",
            "            const globalListOption = new Option(item, i.toString());",
            "            globalListOption.selected = selected_world_info.includes(item);",
            "            const editorListOption = new Option(item, i.toString());",
            "            editorListOption.selected = editorSelected === item;",
            "            $('#world_info').append(globalListOption);",
            "            $('#world_editor_select').append(editorListOption);",
            "        });",
            "}",
        ].join('\n');
        const legacyBackfill = `${wiBase}
function addMissingWorldInfoFields(data) {
    data.forEach((entry) => {
        // Add missing fields from the template
        Object.entries(newWorldInfoEntryTemplate).forEach(([key, value]) => {
            if (!Object.hasOwn(entry, key)) {
                entry[key] = structuredClone(value);
            }
        });

        // Ensure that the key is always an array
        if (!Array.isArray(entry.key)) {
            console.debug('[WI] Fixing invalid "key" field for entry', entry);
            entry.key = [];
        }

        // Ensure that the keysecondary is always an array
        if (!Array.isArray(entry.keysecondary)) {
            console.debug('[WI] Fixing invalid "keysecondary" field for entry', entry);
            entry.keysecondary = [];
        }

        // Ensure that the characterFilter is an object with the expected structure
        if (!entry.characterFilter || typeof entry.characterFilter !== 'object' || Array.isArray(entry.characterFilter)) {
            entry.characterFilter = {
                isExclude: false,
                names: [],
                tags: [],
            };
        }
    });

    return data;
}`;
        const v120Backfill = `${wiBase}
function addMissingWorldInfoFields(data) {
    data.forEach((entry) => {
        // Add missing fields from the template
        Object.entries(newWorldInfoEntryTemplate).forEach(([key, value]) => {
            if (!Object.hasOwn(entry, key)) {
                entry[key] = structuredClone(value);
            }
        });

        // Ensure that the key is always an array
        if (!Array.isArray(entry.key)) {
            console.debug('[WI] Fixing invalid "key" field for entry', entry);
            entry.key = [];
        }

        // Ensure that the keysecondary is always an array
        if (!Array.isArray(entry.keysecondary)) {
            console.debug('[WI] Fixing invalid "keysecondary" field for entry', entry);
            entry.keysecondary = [];
        }

        // Ensure that the characterFilter is a valid array (migrate old format if needed)
        migrateCharacterFilter(entry);
    });

    return data;
}`;
        const runWave3Wi = async () => {
            const incompatibleFiles = [];
            const results = [];
            await applyWave8Patches({
                stPath: dir,
                backup: new BackupSession(dir),
                selected: new Set(['patch_v8_wave3_boot_ui']),
                results,
                incompatibleFiles,
                recordHookOutcome(checkId, rel, res) {
                    if (res.status === 'incompatible') incompatibleFiles.push({ checkId, rel });
                },
            });
            return incompatibleFiles;
        };

        fs.writeFileSync(wiPath, legacyBackfill, 'utf8');
        const legacyInc = await runWave3Wi();
        assert.equal(legacyInc.some((f) => f.checkId === 'patch_v8_wave3_boot_ui' && f.rel === 'public/scripts/world-info.js'), false);
        assert.ok(fs.readFileSync(wiPath, 'utf8').includes('fastBackfillWorldInfoFields(data, newWorldInfoEntryTemplate)'));

        fs.writeFileSync(wiPath, v120Backfill, 'utf8');
        const v120Inc = await runWave3Wi();
        assert.equal(v120Inc.some((f) => f.checkId === 'patch_v8_wave3_boot_ui' && f.rel === 'public/scripts/world-info.js'), false);
        assert.ok(fs.readFileSync(wiPath, 'utf8').includes('fastBackfillWorldInfoFields(data, newWorldInfoEntryTemplate, migrateCharacterFilter)'));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('v13.1.1: legacy ST 1.18/1.19 & 1.20.0 saveChatConditional avoids ReferenceError and auto-repairs broken v11.9-v13.1.0 installs', async () => {
    const { runCoalescedChatSave } = await import('../templates/st-v8-chat-io.js');

    const buildLegacyScript = ({ saveMetaBlock, includeNewChat = false, includeNativeLoadState = false }) => [
        includeNativeLoadState ? 'export let isChatLoading = false;\nexport let chatLoadFailed = false;' : '',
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
        '        if (Array.isArray(data) && data.length > 0) {',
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
        includeNewChat
            ? 'export async function saveChat({ chatName, withMetadata, mesId, force = false, chatData = undefined, newChat = false } = {}) {'
            : 'export async function saveChat({ chatName, withMetadata, mesId, force = false, chatData = undefined } = {}) {',
        '    const trimmedChat = Array.isArray(chatData)',
        '        ? chatData',
        '        : (mesId !== undefined && mesId >= 0 && mesId < chat.length)',
        '            ? chat.slice(0, Number(mesId) + 1)',
        '            : chat.slice();',
        '',
        '    /** @type {ChatHeader} */',
        '    const chatHeader = {};',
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
        includeNewChat ? '                new_chat: newChat,' : null,
        '            }),',
        '        });',
        "        const result = await fetch('/api/chats/save', saveChatRequest);",
        '',
        '        if (result.ok) {',
        '            return;',
        '        }',
        '',
        '        const errorData = await result.json();',
        '    } catch (error) {}',
        '}',
        saveMetaBlock,
    ].filter((l) => l !== null).join('\n');

    const stock119Meta = [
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
    ].join('\n');

    const stock1200Meta = [
        'export async function saveMetadata() {',
        '    return await saveChatConditional();',
        '}',
        '',
        '/**',
        ' * Hard ceiling on how long saveChatConditional() will hold the save lock, in ms.',
        ' * Guards against an await inside saveChat() that never settles.',
        ' * @type {number}',
        ' */',
        'const SAVE_CHAT_HARD_TIMEOUT = 60000;',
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
        '        // saveChat() can await a promise that never settles - notably the chat',
        '        // integrity Popup.show.input(), which waits on user input with no timeout.',
        '        // If that never resolves, the finally block below never runs, isChatSaving',
        '        // stays true for the life of the page, and every subsequent call bails out',
        '        // at the guard above and silently returns without saving. Race it so the',
        '        // lock is always released.',
        '        const savePromise = selected_group ? saveGroupChat(selected_group, true) : saveChat();',
        '        let saveTimer;',
        '        const saveTimeout = new Promise((_, reject) => {',
        "            saveTimer = setTimeout(() => reject(new Error('saveChat did not settle within the timeout; releasing the save lock')), SAVE_CHAT_HARD_TIMEOUT);",
        '        });',
        '        try {',
        '            await Promise.race([savePromise, saveTimeout]);',
        '        } finally {',
        '            clearTimeout(saveTimer);',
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
    ].join('\n');

    const stock1201Meta = [
        'export async function saveMetadata() {',
        '    return await saveChatConditional();',
        '}',
        '',
        '/**',
        ' * Hard ceiling on how long saveChatConditional() will hold the save lock, in ms.',
        ' * Guards against an await inside saveChat() that never settles.',
        ' * @type {number}',
        ' */',
        'const SAVE_CHAT_HARD_TIMEOUT = 60000;',
        '',
        '/**',
        ' * Saves the current chat after any save in progress has finished.',
        " * After a chat failed to load, it saves nothing and never settles, so that the caller doesn't go on with that chat.",
        ' * @param {object} [options] Additional options',
        ' * @param {boolean} [options.newChat] The chat was just started, so it must not replace a chat file that has messages',
        ' */',
        'export async function saveChatConditional({ newChat = false } = {}) {',
        '    const chatId = getCurrentChatId();',
        '    const characterId = this_chid;',
        '    const groupId = selected_group;',
        '    const isSameChat = () => getCurrentChatId() === chatId && this_chid === characterId && selected_group === groupId;',
        '    try {',
        '        // A chat that fails to load ends the wait, since nothing is saved after that.',
        '        await waitUntilCondition(() => !isChatSaving || chatLoadFailed, DEFAULT_SAVE_EDIT_TIMEOUT, 100);',
        '    } catch {',
        '        if (!chatLoadFailed) {',
        "            console.warn('Timeout waiting for chat to save');",
        '            return;',
        '        }',
        '    }',
        '',
        '    if (chatLoadFailed) {',
        '        return new Promise(() => { });',
        '    }',
        '',
        '    // A save is only for the chat it was asked for. Another chat may have been opened while it waited.',
        '    if (!isSameChat()) {',
        '        return;',
        '    }',
        '',
        '    try {',
        '        cancelDebouncedChatSave();',
        '',
        '        isChatSaving = true;',
        '',
        '        // saveChat() can await a promise that never settles - notably the chat',
        '        // integrity Popup.show.input(), which waits on user input with no timeout.',
        '        // If that never resolves, the finally block below never runs, isChatSaving',
        '        // stays true for the life of the page, and every subsequent call bails out',
        '        // at the guard above and silently returns without saving. Race it so the',
        '        // lock is always released.',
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
        '',
        '        // Save token and prompts cache to IndexedDB storage, but not under another chat or while a chat loads',
        '        if (isSameChat() && !isChatLoading) {',
        '            saveTokenCache();',
        '            saveItemizedPrompts(chatId);',
        '        }',
        '    } catch (error) {',
        "        console.error('Error saving chat', error);",
        '    } finally {',
        '        isChatSaving = false;',
        '    }',
        '',
        '    // The save can end in a load error, whose popup can outlast the timeout above.',
        '    if (chatLoadFailed) {',
        '        return new Promise(() => { });',
        '    }',
        '}',
    ].join('\n');

    let chatIdSeq = 0;
    const runPatchedSaveCond = async (patchedSrc, { includeNativeLoadState = false, stLoading = false, arg = undefined } = {}) => {
        const start = patchedSrc.indexOf('export async function saveChatConditional(');
        assert.ok(start >= 0, 'saveChatConditional must exist in patched script.js');
        const snippet = patchedSrc.slice(start).replace(/^export /gm, '');
        const curChatId = `chat-${++chatIdSeq}`;
        const calls = [];
        const scope = {
            _stRunCoalescedChatSaveV12: runCoalescedChatSave,
            _stIsChatLoading: stLoading,
            isChatSaving: false,
            DEFAULT_SAVE_EDIT_TIMEOUT: 200,
            waitUntilCondition: async (fn) => { if (!fn()) throw new Error('timeout'); },
            cancelDebouncedChatSave: () => {},
            selected_group: null,
            this_chid: 0,
            chat: [{ name: 'Aria', mes: 'hi' }],
            chat_metadata: { integrity: 'i1' },
            getCurrentChatId: () => curChatId,
            saveGroupChat: async (...args) => { calls.push(['group', ...args]); },
            saveChat: async (...args) => { calls.push(['chat', ...args]); },
            saveTokenCache: () => { calls.push(['tok']); },
            saveItemizedPrompts: (id) => { calls.push(['prompts', id]); },
        };
        if (includeNativeLoadState) {
            scope.isChatLoading = false;
            scope.chatLoadFailed = false;
        }
        const fn = new Function(...Object.keys(scope), `const SAVE_CHAT_HARD_TIMEOUT = 60000;\n${snippet}\nreturn saveChatConditional;`)(...Object.values(scope));
        await fn(arg);
        return calls;
    };

    const dir = makeTmpDir('st-v1311-newsave-');
    try {
        const scriptPath = path.join(dir, 'public/script.js');
        fs.mkdirSync(path.dirname(scriptPath), { recursive: true });

        // 1. Fresh ST 1.19 (LF & CRLF)
        for (const eol of ['\n', '\r\n']) {
            fs.writeFileSync(scriptPath, buildLegacyScript({ saveMetaBlock: stock119Meta }).replace(/\n/g, eol), 'utf8');
            const res = await patchChatsBufferClient(makeCtx(dir));
            assert.equal(res.status, 'applied');
            const patched = fs.readFileSync(scriptPath, 'utf8');
            assert.equal(isCoreHookApplied('patch_chats_buffer', 'public/script.js', patched), true);
            const callsOk = await runPatchedSaveCond(patched);
            assert.equal(callsOk.some((c) => c[0] === 'chat'), true);
            const callsLoading = await runPatchedSaveCond(patched, { stLoading: true });
            assert.equal(callsLoading.some((c) => c[0] === 'chat'), true);
        }

        // 2. Fresh ST 1.20.0 (pre-PR #6330, has SAVE_CHAT_HARD_TIMEOUT)
        fs.writeFileSync(scriptPath, buildLegacyScript({ saveMetaBlock: stock1200Meta }), 'utf8');
        const res1200 = await patchChatsBufferClient(makeCtx(dir));
        assert.equal(res1200.status, 'applied');
        const patched1200 = fs.readFileSync(scriptPath, 'utf8');
        assert.equal(isCoreHookApplied('patch_chats_buffer', 'public/script.js', patched1200), true);
        assert.doesNotMatch(patched1200, /_stSaveChatConditionalCore\(\{ newChat \}\)/);
        const calls1200 = await runPatchedSaveCond(patched1200);
        assert.equal(calls1200.some((c) => c[0] === 'chat'), true);

        // 3. Fresh ST 1.20.1 (with newChat, isChatLoading, chatLoadFailed)
        fs.writeFileSync(scriptPath, buildLegacyScript({ saveMetaBlock: stock1201Meta, includeNewChat: true, includeNativeLoadState: true }), 'utf8');
        const res1201 = await patchChatsBufferClient(makeCtx(dir));
        assert.equal(res1201.status, 'applied');
        const patched1201 = fs.readFileSync(scriptPath, 'utf8');
        assert.equal(isCoreHookApplied('patch_chats_buffer', 'public/script.js', patched1201), true);
        const calls1201 = await runPatchedSaveCond(patched1201, { includeNativeLoadState: true, arg: { newChat: true } });
        assert.deepEqual(calls1201[0], ['chat', { newChat: true }]);

        // 4. Case A auto-repair: ST 1.20.0 already broken by v12.4.0-v13.1.0
        const brokenCaseA = patched1200.replace(
            /export async function saveChatConditional\(\) \{[\s\S]*?\n\}\r?\n\r?\n\/\/ \[ST-LagFix v11\.9\.0\] _stPreSendSaveOptV119\r?\nasync function _stSaveChatConditionalCore\(\) \{[\s\S]*?\n\}/,
            [
                'export async function saveChatConditional() {',
                '    return await _stSaveChatConditionalCore({ newChat });',
                '}',
                '',
                'async function _stSaveChatConditionalCore() {',
                '    if (chatLoadFailed) {',
                '        return new Promise(() => { });',
                '    }',
                '    if (!isChatLoading) {',
                '        saveTokenCache();',
                '    }',
                '    if (chatLoadFailed) {',
                '        return new Promise(() => { });',
                '    }',
                '}',
            ].join('\n'),
        );
        fs.writeFileSync(scriptPath, brokenCaseA, 'utf8');
        assert.equal(isCoreHookApplied('patch_chats_buffer', 'public/script.js', brokenCaseA), false);
        await assert.rejects(() => runPatchedSaveCond(brokenCaseA), ReferenceError);
        const repA = await patchChatsBufferClient(makeCtx(dir));
        assert.equal(repA.status, 'applied');
        const afterA = fs.readFileSync(scriptPath, 'utf8');
        assert.equal(isCoreHookApplied('patch_chats_buffer', 'public/script.js', afterA), true);
        const callsA = await runPatchedSaveCond(afterA);
        assert.equal(callsA.some((c) => c[0] === 'chat'), true);

        // 5. Case B auto-repair: ST 1.18/1.19 wrapper already broken by v12.4.0-v13.1.0
        const patched119 = (() => {
            fs.writeFileSync(scriptPath, buildLegacyScript({ saveMetaBlock: stock119Meta }), 'utf8');
            return scriptPath;
        })();
        await patchChatsBufferClient(makeCtx(dir));
        const clean119 = fs.readFileSync(patched119, 'utf8');
        const brokenCaseB = clean119
            .replace("isChatLoading: (typeof isChatLoading !== 'undefined' && Boolean(isChatLoading)) || (typeof _stIsChatLoading !== 'undefined' && Boolean(_stIsChatLoading)),", 'isChatLoading,')
            .replace("getChatLoadFailed: () => typeof chatLoadFailed !== 'undefined' && Boolean(chatLoadFailed),", 'getChatLoadFailed: () => chatLoadFailed,');
        fs.writeFileSync(scriptPath, brokenCaseB, 'utf8');
        assert.equal(isCoreHookApplied('patch_chats_buffer', 'public/script.js', brokenCaseB), false);
        await assert.rejects(() => runPatchedSaveCond(brokenCaseB), ReferenceError);
        const repB = await patchChatsBufferClient(makeCtx(dir));
        assert.equal(repB.status, 'applied');
        const afterB = fs.readFileSync(scriptPath, 'utf8');
        assert.equal(isCoreHookApplied('patch_chats_buffer', 'public/script.js', afterB), true);
        await runPatchedSaveCond(afterB);

        // 6. Case C auto-repair: ST 1.18/1.19 inline v11.9.0-v12.3.1 _stPreSendSaveOptV119
        const brokenCaseC = clean119.replace(
            /export async function saveChatConditional\(\) \{[\s\S]*?\n\}/,
            [
                'export async function saveChatConditional() {',
                '    const _stFp = !isChatLoading && chat.length > 0;',
                '    if (_stFp && !chatLoadFailed) {',
                '        return await _stSaveChatConditionalCore();',
                '    }',
                '}',
            ].join('\n'),
        );
        fs.writeFileSync(scriptPath, brokenCaseC, 'utf8');
        assert.equal(isCoreHookApplied('patch_chats_buffer', 'public/script.js', brokenCaseC), false);
        await assert.rejects(() => runPatchedSaveCond(brokenCaseC), ReferenceError);
        const repC = await patchChatsBufferClient(makeCtx(dir));
        assert.equal(repC.status, 'applied');
        const afterC = fs.readFileSync(scriptPath, 'utf8');
        assert.equal(isCoreHookApplied('patch_chats_buffer', 'public/script.js', afterC), true);
        const callsC = await runPatchedSaveCond(afterC);
        assert.equal(callsC.some((c) => c[0] === 'chat'), true);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('v13.1.1: Safe ST Updater markers cover PNG encode, MacroParser, quick-replies, and v12 sidecars', async () => {
    const { isLikelyStLagFixModified, isRecoverableGitCorePath } = await import('../modules/vanilla-baseline.mjs');
    const pngEncodeSrc = fs.readFileSync(path.resolve('templates/st-png-encode.js'), 'utf8');
    assert.equal(isLikelyStLagFixModified(pngEncodeSrc), true);
    assert.equal(isLikelyStLagFixModified('const _macroCstCache = new Map();'), true);
    assert.equal(isLikelyStLagFixModified("router.post('/st-list', () => {});"), true);
    assert.equal(isLikelyStLagFixModified('export function hello() { return 1; }'), false);
    assert.equal(isRecoverableGitCorePath('src/png/encode.js'), true);
    assert.equal(isRecoverableGitCorePath('src/endpoints/quick-replies.js'), true);
    assert.equal(isRecoverableGitCorePath('public/scripts/macros/engine/MacroParser.js'), true);
    assert.equal(isRecoverableGitCorePath('public/scripts/st-v12-wasm-bridge.js'), false);
});

function buildSt1202ChatsFixture(useCrlf = false) {
    const vanillaPath = path.resolve('tests/fixtures/st-vanilla/src/endpoints/chats.js');
    let src = fs.readFileSync(vanillaPath, 'utf8').replace(/\r\n/g, '\n');
    assert.ok(src.includes('before?.ctimeNs !== after?.ctimeNs'), 'vanilla fixture must contain ST 1.20.1 ctimeNs check');
    src = src.replace(
        'before?.ctimeNs !== after?.ctimeNs',
        'before?.mtimeNs !== after?.mtimeNs',
    );
    src = src.replace(
        '    if (!fs.existsSync(filename)) {',
        '    if (!fs.existsSync(filename) || !fs.statSync(filename).isFile()) {',
    );
    const exportCloseAnchor = "        rl.on('close', () => {\n            const successMessage = {";
    assert.ok(src.includes(exportCloseAnchor), 'vanilla fixture must contain /export rl.on(close) anchor');
    src = src.replace(
        exportCloseAnchor,
        [
            "        rl.on('error', (err) => {",
            "            console.error('chat export stream failed.', err);",
            '            if (!response.headersSent) response.sendStatus(500);',
            '        });',
            exportCloseAnchor,
        ].join('\n'),
    );
    const exportStart = src.indexOf("router.post('/export'");
    const groupGetStart = src.indexOf("router.post('/group/get'", exportStart);
    assert.ok(exportStart >= 0 && groupGetStart > exportStart);
    const exportSlice = src.substring(exportStart, groupGetStart);
    assert.equal(exportSlice.includes('!fs.statSync(filename).isFile()'), true);
    assert.equal(exportSlice.includes("rl.on('error',"), true);
    assert.equal(src.slice(0, exportStart).includes('chat export stream failed.'), false);
    return useCrlf ? src.replace(/\n/g, '\r\n') : src;
}

test('ST 1.20.2 PR #6530 & #6608: fresh chats.js uses mtimeNs integrity, preserves /export guards, and is idempotent (LF & CRLF)', async () => {
    for (const useCrlf of [false, true]) {
        const dir = makeTmpDir(useCrlf ? 'st-1202-crlf-' : 'st-1202-lf-');
        try {
            const chatsPath = path.join(dir, 'src/endpoints/chats.js');
            fs.mkdirSync(path.dirname(chatsPath), { recursive: true });
            fs.writeFileSync(chatsPath, buildSt1202ChatsFixture(useCrlf), 'utf8');

            const res1 = await patchChatsBufferServer(makeCtx(dir));
            assert.equal(res1.status, 'applied');
            assert.equal(res1.changed, true);

            const patched = fs.readFileSync(chatsPath, 'utf8');
            assert.equal(patched.includes('before?.mtimeNs === after?.mtimeNs'), true);
            assert.equal(patched.includes('ctimeNs'), false);
            const exportStart = patched.indexOf("router.post('/export'");
            const groupGetStart = patched.indexOf("router.post('/group/get'", exportStart);
            assert.ok(exportStart >= 0 && groupGetStart > exportStart);
            const exportSlice = patched.substring(exportStart, groupGetStart);
            assert.equal(exportSlice.includes('!fs.statSync(filename).isFile()'), true);
            assert.equal(exportSlice.includes("rl.on('error',"), true);
            assert.equal(exportSlice.includes("console.error('chat export stream failed.', err);"), true);
            const getChatInfoStart = patched.indexOf('export async function getChatInfo(');
            assert.ok(getChatInfoStart >= 0 && getChatInfoStart < exportStart);
            assert.equal(patched.slice(getChatInfoStart, exportStart).includes('chat export stream failed.'), false);
            assert.equal(isCoreHookApplied('patch_chats_buffer', 'src/endpoints/chats.js', patched), true);
            if (useCrlf) {
                assert.equal(patched.includes('\r\n'), true);
            }

            const res2 = await patchChatsBufferServer(makeCtx(dir));
            assert.equal(res2.status, 'already_applied');
            assert.equal(res2.changed, false);
            assert.equal(fs.readFileSync(chatsPath, 'utf8'), patched);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }
});

test('ST 1.20.2 PR #6530: in-place upgrade converts <= v15.5.0 ctimeNs integrity wrapper to mtimeNs (LF & CRLF)', async () => {
    for (const useCrlf of [false, true]) {
        const dir = makeTmpDir(useCrlf ? 'st-1202-upg-crlf-' : 'st-1202-upg-lf-');
        try {
            const chatsPath = path.join(dir, 'src/endpoints/chats.js');
            fs.mkdirSync(path.dirname(chatsPath), { recursive: true });
            fs.writeFileSync(chatsPath, buildSt1202ChatsFixture(useCrlf), 'utf8');

            await patchChatsBufferServer(makeCtx(dir));
            const currentPatched = fs.readFileSync(chatsPath, 'utf8');
            const legacyV1550 = currentPatched.replace(
                'before?.mtimeNs === after?.mtimeNs',
                'before?.ctimeNs === after?.ctimeNs',
            );
            assert.ok(legacyV1550.includes('before?.ctimeNs === after?.ctimeNs'));
            fs.writeFileSync(chatsPath, legacyV1550, 'utf8');

            assert.equal(isCoreHookApplied('patch_chats_buffer', 'src/endpoints/chats.js', legacyV1550), false);

            const upg = await patchChatsBufferServer(makeCtx(dir));
            assert.equal(upg.status, 'applied');
            assert.equal(upg.changed, true);

            const afterUpg = fs.readFileSync(chatsPath, 'utf8');
            assert.equal(afterUpg.includes('before?.mtimeNs === after?.mtimeNs'), true);
            assert.equal(afterUpg.includes('before?.ctimeNs === after?.ctimeNs'), false);
            assert.equal(isCoreHookApplied('patch_chats_buffer', 'src/endpoints/chats.js', afterUpg), true);
            if (useCrlf) {
                assert.equal(afterUpg.includes('\r\n'), true);
            }

            const upg2 = await patchChatsBufferServer(makeCtx(dir));
            assert.equal(upg2.status, 'already_applied');
            assert.equal(upg2.changed, false);
            assert.equal(fs.readFileSync(chatsPath, 'utf8'), afterUpg);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }
});

test('ST 1.20.2 PR #6530: runtime _stCheckChatIntegritySafe & processChatDeltaSave allow ctimeNs-only metadata changes and reject mtimeNs/size/content races', async () => {
    const dir = makeTmpDir('st-1202-runtime-');
    try {
        const chatsPath = path.join(dir, 'src/endpoints/chats.js');
        fs.mkdirSync(path.dirname(chatsPath), { recursive: true });
        fs.writeFileSync(chatsPath, buildSt1202ChatsFixture(false), 'utf8');
        await patchChatsBufferServer(makeCtx(dir));
        const patched = fs.readFileSync(chatsPath, 'utf8');
        const fnMatch = patched.match(/async function _stCheckChatIntegritySafe\(filePath, integritySlug\) \{[\s\S]*?\n\}/);
        assert.ok(fnMatch, '_stCheckChatIntegritySafe must exist in patched chats.js');

        const baseStat = { ino: 42n, mtimeNs: 1000n, ctimeNs: 1000n, size: 256n };
        const runSafeCheck = async (afterStat) => {
            let calls = 0;
            const fakeFs = {
                statSync: () => (++calls === 1 ? baseStat : afterStat),
            };
            const fn = new Function('fs', 'checkChatIntegrity', `${fnMatch[0]}\nreturn _stCheckChatIntegritySafe;`)(
                fakeFs,
                async () => true,
            );
            return await fn('chat.jsonl', 'slug-1202');
        };

        assert.equal(await runSafeCheck({ ...baseStat, ctimeNs: 9999n }), true);
        assert.equal(await runSafeCheck({ ...baseStat, mtimeNs: 1001n }), false);
        assert.equal(await runSafeCheck({ ...baseStat, size: 512n }), false);
        assert.equal(await runSafeCheck({ ...baseStat, ino: 43n }), false);

        const charDir = path.join(dir, 'chats', 'Aria');
        fs.mkdirSync(charDir, { recursive: true });
        const chatFile = path.join(charDir, 'chat1.jsonl');
        const initial = '{"chat_metadata":{"integrity":"slug-1202"}}\n{"name":"Aria","mes":"hi"}';
        fs.writeFileSync(chatFile, initial, 'utf8');
        const st0 = fs.statSync(chatFile);

        const origStatSync = fs.statSync;
        let deltaStatCalls = 0;
        fs.statSync = function patchedStatSync(target, options) {
            const st = origStatSync.call(fs, target, options);
            if (target === chatFile && options && typeof options === 'object' && options.bigint && st) {
                deltaStatCalls++;
                if (deltaStatCalls === 2) {
                    return Object.assign(Object.create(Object.getPrototypeOf(st)), st, {
                        ctimeNs: st.ctimeNs + 5_000_000n,
                    });
                }
            }
            return st;
        };
        try {
            const ctimeOnlyRes = await processChatDeltaSave({
                op: 'append',
                chatFilePath: chatFile,
                cardName: 'Aria',
                backupDirectory: path.join(dir, 'backups'),
                integritySlug: 'slug-1202',
                expectedSize: st0.size,
                expectedLines: 2,
                lines: [JSON.stringify({ name: 'User', mes: 'metadata ctime only' })],
            }, {
                checkChatIntegrity: async (_file, _slug, before) => Boolean(before && before.size > 0n),
            });
            assert.equal(deltaStatCalls, 2);
            assert.equal(ctimeOnlyRes.status, 200);
            assert.equal(ctimeOnlyRes.payload.ok, true);
            assert.equal(fs.readFileSync(chatFile, 'utf8').includes('metadata ctime only'), true);
        } finally {
            fs.statSync = origStatSync;
        }

        const st1 = fs.statSync(chatFile);
        const mtimeRaceRes = await processChatDeltaSave({
            op: 'append',
            chatFilePath: chatFile,
            cardName: 'Aria',
            backupDirectory: path.join(dir, 'backups'),
            integritySlug: 'slug-1202',
            expectedSize: st1.size,
            expectedLines: 3,
            lines: [JSON.stringify({ name: 'Aria', mes: 'blocked by mtime race' })],
        }, {
            checkChatIntegrity: async (file, _slug, before) => {
                assert.equal(typeof before?.mtimeNs, 'bigint');
                const shifted = new Date(Date.now() + 10_000);
                fs.utimesSync(file, shifted, shifted);
                return true;
            },
        });
        assert.equal(mtimeRaceRes.status, 400);
        assert.equal(mtimeRaceRes.payload.error, 'integrity');
        assert.equal(fs.readFileSync(chatFile, 'utf8').includes('blocked by mtime race'), false);

        const st2 = fs.statSync(chatFile);
        const contentRaceRes = await processChatDeltaSave({
            op: 'append',
            chatFilePath: chatFile,
            cardName: 'Aria',
            backupDirectory: path.join(dir, 'backups'),
            integritySlug: 'slug-1202',
            expectedSize: st2.size,
            expectedLines: 3,
            lines: [JSON.stringify({ name: 'Aria', mes: 'blocked by content race' })],
        }, {
            checkChatIntegrity: async (file, _slug, before) => {
                assert.equal(typeof before?.size, 'bigint');
                fs.writeFileSync(file, initial + '\n{"name":"Other","mes":"concurrent write"}', 'utf8');
                return true;
            },
        });
        assert.equal(contentRaceRes.status, 400);
        assert.equal(contentRaceRes.payload.error, 'integrity');
        assert.equal(fs.readFileSync(chatFile, 'utf8').includes('blocked by content race'), false);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

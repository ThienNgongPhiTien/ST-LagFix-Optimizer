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
    const { fastBackfillWorldInfoFields } = await import('../templates/st-v9-wi-client.js');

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

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

import { withTempDir, withMockStSandbox } from './helpers/mock-st-sandbox.mjs';
import { createSqliteStore } from '../templates/st-sqlite-store.js';
import { applyPngAndCharsPatches } from '../modules/patches/png-and-chars.mjs';
import { applySqliteIndexPatch } from '../modules/patches/sqlite-index-patch.mjs';
import { isCoreHookApplied } from '../modules/core-patch-specs.mjs';
import { inspectCorePatches } from '../modules/core-patch-inspector.mjs';
import { BackupSession } from '../modules/patch-primitives.mjs';
import {
    buildStartFastNodeBat,
    buildStartFastSh,
    getSemiSpaceSizeMB,
} from '../modules/server-ram-policy.mjs';

function makeRecordHookOutcome() {
    return (checkId, relPath, resObj, label, appliedParts, failedParts) => {
        if (resObj.status === 'failed') failedParts.push(`${relPath}: ${resObj.reason || 'failed'}`);
        else if (resObj.changed) appliedParts.push(label);
    };
}

function checkJsSyntax(filePath) {
    execFileSync(process.execPath, ['--check', filePath], { stdio: 'pipe' });
}

test('FM2.1: chat_dir_stats persists, returns exact stats, and invalidates cleanly', async () => {
    await withTempDir('st-v13-dirstats-', async (tmpDir) => {
        const dbPath = path.join(tmpDir, 'index.sqlite');
        const store = createSqliteStore({
            dbPath,
            isAndroid: false,
            registerBus: false,
            registerExitHooks: false,
        });
        try {
            assert.equal(store.available, true);
            const charDirA = path.join(tmpDir, 'chats', 'Alice');
            const charDirB = path.join(tmpDir, 'chats', 'Bob');

            store.setChatDirStats(charDirA, 1700000001000, 12345, 3, 1700000009000);
            store.setChatDirStats(charDirB, 1700000002000, 67890, 5, 1700000010000);

            const hitA = store.getChatDirStats(charDirA);
            assert.deepEqual(hitA, {
                dir_mtime_ms: 1700000001000,
                total_bytes: 12345,
                file_count: 3,
                date_last_chat: 1700000009000,
            });

            const bulk = store.getAllChatDirStatsBulk();
            assert.equal(bulk.size, 2);
            assert.deepEqual(bulk.get(charDirB), {
                dir_mtime_ms: 1700000002000,
                total_bytes: 67890,
                file_count: 5,
                date_last_chat: 1700000010000,
            });

            store.invalidateChatDirStats(charDirA);
            assert.equal(store.getChatDirStats(charDirA), null);
            assert.equal(store.getAllChatDirStatsBulk().size, 1);

            store.clear();
            assert.equal(store.getAllChatDirStatsBulk().size, 0);
        } finally {
            store.close();
        }

        // Safe no-op when DB is unavailable
        const disabled = createSqliteStore({ disable: true, dbPath: path.join(tmpDir, 'none.sqlite'), registerBus: false, registerExitHooks: false });
        assert.equal(disabled.available, false);
        disabled.setChatDirStats('Alice', 100, 200, 1, 300);
        assert.equal(disabled.getChatDirStats('Alice'), null);
        disabled.invalidateChatDirStats('Alice');
        assert.equal(disabled.getAllChatDirStatsBulk().size, 0);
        assert.equal(disabled.getAllCharShallowBulk().size, 0);
    });
});

test('FM2.2: getAllCharShallowBulk and getAllChatDirStatsBulk have exact parity with and without setReturnArrays', async () => {
    await withTempDir('st-v13-bulk-', async (tmpDir) => {
        const dbPath = path.join(tmpDir, 'bulk.sqlite');
        const store = createSqliteStore({
            dbPath,
            isAndroid: false,
            registerBus: false,
            registerExitHooks: false,
        });
        try {
            assert.equal(store.available, true);
            const cardA = path.join(tmpDir, 'Alice.png');
            const cardB = path.join(tmpDir, 'Bob.png');
            const cardC = path.join(tmpDir, 'Carol.png');

            store.putCharShallow(cardA, 101.5, 4096, { shallow: true, name: 'Alice', avatar: 'Alice.png', chat_size: 100, date_last_chat: 1000 });
            store.putCharShallow(cardB, 202.5, 8192, { shallow: true, name: 'Bob', avatar: 'Bob.png', chat_size: 200, date_last_chat: 2000 });
            store.flush();
            // Pending write (not yet flushed) + pending delete must overlay accurately
            store.putCharShallow(cardC, 303.5, 1024, { shallow: true, name: 'Carol', avatar: 'Carol.png', chat_size: 300, date_last_chat: 3000 });
            store.deleteCharShallow(cardB);

            store.setChatDirStats('Alice', 500, 100, 2, 1000);
            store.setChatDirStats('Carol', 600, 300, 4, 3000);

            // 1. With native setReturnArrays(true)
            assert.equal(typeof store.stmts.getAllCharShallow.setReturnArrays, 'function');
            const charsArr = store.getAllCharShallowBulk();
            const dirsArr = store.getAllChatDirStatsBulk();
            assert.equal(charsArr.size, 2);
            assert.equal(charsArr.has(cardB), false);
            assert.deepEqual(JSON.parse(charsArr.get(cardA).shallow_json).name, 'Alice');
            assert.deepEqual(JSON.parse(charsArr.get(cardC).shallow_json).name, 'Carol');
            assert.equal(dirsArr.size, 2);

            // 2. Mock setReturnArrays absent (older Node / Bun fallback)
            const objDriver = (await import('node:sqlite')).DatabaseSync;
            class NoReturnArraysDb extends objDriver {
                prepare(sql) {
                    const stmt = super.prepare(sql);
                    return {
                        run: (...a) => stmt.run(...a),
                        get: (...a) => stmt.get(...a),
                        all: (...a) => stmt.all(...a),
                        setReadBigInts: (v) => stmt.setReadBigInts?.(v),
                    };
                }
            }
            const storeFallback = createSqliteStore({
                dbPath,
                isAndroid: false,
                DriverClass: NoReturnArraysDb,
                engineName: 'node:sqlite-mock',
                registerBus: false,
                registerExitHooks: false,
            });
            try {
                // Flush pending writes on primary so fallback sees identical persisted state
                store.flush();
                const charsObj = storeFallback.getAllCharShallowBulk();
                const dirsObj = storeFallback.getAllChatDirStatsBulk();
                assert.deepEqual([...charsObj.entries()].sort(), [...charsArr.entries()].sort());
                assert.deepEqual([...dirsObj.entries()].sort(), [...dirsArr.entries()].sort());
            } finally {
                storeFallback.close();
            }
        } finally {
            store.close();
        }
    });
});

test('FM2.3: patched calculateChatSize, __ST_INVALIDATE_CHAR_CHAT_STATS__, and zero-parse /all assembly match JSON.stringify exactly', async () => {
    await withMockStSandbox(async ({ root: stPath, read }) => {
        const charsFixture = fs.readFileSync(path.join(REPO_ROOT, 'tests/fixtures/st-vanilla/src/endpoints/characters.js'), 'utf8');
        const charsPath = path.join(stPath, 'src/endpoints/characters.js');
        fs.mkdirSync(path.dirname(charsPath), { recursive: true });
        fs.writeFileSync(charsPath, charsFixture, 'utf8');

        const backup = new BackupSession(stPath, 'default-user', ['patch_characters_cache', 'patch_sqlite_index']);
        const results = [];
        const incompatibleFiles = [];
        await applyPngAndCharsPatches({
            stPath,
            selected: new Set(['patch_characters_cache', 'patch_png_workers']),
            backup,
            results,
            incompatibleFiles,
        });
        await applySqliteIndexPatch({
            stPath,
            selected: new Set(['patch_sqlite_index']),
            backup,
            results,
            incompatibleFiles,
            recordHookOutcome: makeRecordHookOutcome(),
        });
        checkJsSyntax(charsPath);

        const patchedSrc = read('src/endpoints/characters.js');
        assert.ok(patchedSrc.includes('_stChatDirStatsV13'), 'Expected _stChatDirStatsV13 marker');
        assert.ok(patchedSrc.includes('_stCharAllBulkV13'), 'Expected _stCharAllBulkV13 marker');
        assert.ok(patchedSrc.includes('function _stAssembleShallowCharJson('), 'Expected _stAssembleShallowCharJson helper');
        assert.ok(patchedSrc.includes('async function _stLoadCharsAllBulkV13('), 'Expected _stLoadCharsAllBulkV13 helper');
        assert.equal(isCoreHookApplied('patch_characters_cache', 'src/endpoints/characters.js', patchedSrc), true);
        assert.equal(isCoreHookApplied('patch_sqlite_index', 'src/endpoints/characters.js', patchedSrc), true);
        assert.ok(
            patchedSrc.includes('!isAndroid && memoryCache.set(cacheKey, result);'),
            'Patched readCharacterData must preserve !isAndroid && memoryCache.set(cacheKey, result);',
        );

        // Execute patched helpers directly inside an isolated sandbox with real SQLite + real files
        const dataDir = path.join(stPath, 'runtime-data');
        const charsDir = path.join(dataDir, 'characters');
        const chatsDir = path.join(dataDir, 'chats');
        const aliceChatDir = path.join(chatsDir, 'Alice');
        const bobChatDir = path.join(chatsDir, 'Bob');
        fs.mkdirSync(charsDir, { recursive: true });
        fs.mkdirSync(aliceChatDir, { recursive: true });
        fs.mkdirSync(bobChatDir, { recursive: true });

        const alicePng = path.join(charsDir, 'Alice.png');
        const bobPng = path.join(charsDir, 'Bob.png');
        const emptyNamePng = path.join(charsDir, 'Unnamed.png');
        const missPng = path.join(charsDir, 'Miss.png');
        fs.writeFileSync(alicePng, 'png-a');
        fs.writeFileSync(bobPng, 'png-b');
        fs.writeFileSync(emptyNamePng, 'png-e');
        fs.writeFileSync(missPng, 'png-m');
        fs.writeFileSync(path.join(aliceChatDir, 'c1.jsonl'), '1234567890');
        fs.writeFileSync(path.join(bobChatDir, 'c1.jsonl'), 'hello world');

        const store = createSqliteStore({
            dbPath: path.join(dataDir, 'test.sqlite'),
            isAndroid: false,
            registerBus: false,
            registerExitHooks: false,
        });
        try {
            const stAlice = fs.statSync(alicePng);
            const stBob = fs.statSync(bobPng);
            const stEmpty = fs.statSync(emptyNamePng);

            const baseAlice = {
                shallow: true,
                name: 'Alice "chat_size":999,"date_last_chat":1',
                avatar: 'Alice.png',
                chat: 'Alice',
                fav: false,
                date_added: 1700000000000,
                create_date: '2026-01-01T00:00:00.000Z',
                date_last_chat: 10,
                chat_size: 20,
                data_size: 42,
                tags: ['t1'],
                data: { name: 'Alice', character_version: '1.0', creator: 'me', creator_notes: 'escaped "date_last_chat":99', tags: ['t1'], extensions: { fav: false, world: '' } },
            };
            const baseBob = {
                shallow: true,
                name: 'Bob',
                avatar: 'Bob.png',
                chat: 'Bob',
                fav: true,
                date_added: 1700000000001,
                create_date: '2026-01-02T00:00:00.000Z',
                date_last_chat: 0,
                chat_size: 0,
                data_size: 12,
                tags: [],
                data: { name: 'Bob', character_version: '', creator: '', creator_notes: '', tags: [], extensions: { fav: true, world: '' } },
            };
            const baseEmpty = {
                shallow: true,
                name: '',
                avatar: 'Unnamed.png',
                date_last_chat: 0,
                chat_size: 0,
            };

            store.putCharShallow(alicePng, stAlice.mtimeMs, stAlice.size, baseAlice);
            store.putCharShallow(bobPng, stBob.mtimeMs, stBob.size, baseBob);
            store.putCharShallow(emptyNamePng, stEmpty.mtimeMs, stEmpty.size, baseEmpty);
            store.flush();

            // Extract exact patched helper blocks from characters.js
            const statsStart = patchedSrc.indexOf('const _stChatDirStatsCache = new Map();');
            const statsEnd = patchedSrc.indexOf('const calculateDataSize =');
            assert.ok(statsStart > 0 && statsEnd > statsStart);
            const bulkStart = patchedSrc.indexOf('function _stAssembleShallowCharJson(');
            const bulkEnd = patchedSrc.indexOf('router.post(\'/all\'');
            assert.ok(bulkStart > 0 && bulkEnd > bulkStart);
            // Only grab up to before CARD_WORKER_URL if patch_png_workers inserted there
            const workerIdx = patchedSrc.indexOf('const CARD_WORKER_URL =', bulkStart);
            const effectiveBulkEnd = workerIdx > bulkStart && workerIdx < bulkEnd ? workerIdx : bulkEnd;

            const fakeProcessChar = async (file) => {
                if (file === 'Miss.png') {
                    return { shallow: true, name: 'Miss', avatar: 'Miss.png', chat_size: 0, date_last_chat: 0 };
                }
                throw new Error(`Unexpected fallback for cached card: ${file}`);
            };

            const sandbox = {
                fs,
                path,
                Buffer,
                Map,
                Math,
                Date,
                Number,
                String,
                Array,
                JSON,
                Promise,
                Error,
                useShallowCharacters: true,
                stSqliteStore: store,
                processCharacter: fakeProcessChar,
                globalThis: {},
                _stInvalidateCharAllCache: () => {},
            };
            vm.createContext(sandbox);
            vm.runInContext(
                `${patchedSrc.slice(statsStart, statsEnd)}\n${patchedSrc.slice(bulkStart, effectiveBulkEnd)}\nthis._calc = calculateChatSize; this._loadBulk = _stLoadCharsAllBulkV13; this._assemble = _stAssembleShallowCharJson;`,
                sandbox,
            );

            // Initial chat dir scan caches in chat_dir_stats
            const s1 = sandbox._calc(aliceChatDir);
            assert.equal(s1.chatSize, 10);
            assert.ok(s1.dateLastChat > 0);
            assert.equal(store.getChatDirStats(path.resolve(aliceChatDir))?.total_bytes, 10);

            // Add a chat file and invalidate via __ST_INVALIDATE_CHAR_CHAT_STATS__
            fs.writeFileSync(path.join(aliceChatDir, 'c2.jsonl'), '12345');
            sandbox.globalThis.__ST_INVALIDATE_CHAR_CHAT_STATS__(aliceChatDir);
            assert.equal(store.getChatDirStats(path.resolve(aliceChatDir)), null);
            const s2 = sandbox._calc(aliceChatDir);
            assert.equal(s2.chatSize, 15);
            assert.equal(store.getChatDirStats(path.resolve(aliceChatDir))?.total_bytes, 15);

            // Modify chat file in-place & invalidate -> no stale size
            fs.writeFileSync(path.join(aliceChatDir, 'c2.jsonl'), '123456789012345');
            sandbox.globalThis.__ST_INVALIDATE_CHAR_CHAT_STATS__(aliceChatDir);
            const s3 = sandbox._calc(aliceChatDir);
            assert.equal(s3.chatSize, 25);

            // Delete chat file & invalidate -> exact reduced size
            fs.unlinkSync(path.join(aliceChatDir, 'c2.jsonl'));
            sandbox.globalThis.__ST_INVALIDATE_CHAR_CHAT_STATS__(aliceChatDir);
            const s4 = sandbox._calc(aliceChatDir);
            assert.equal(s4.chatSize, 10);

            // Bulk /all zero-parse assembly must deep-equal standard JSON.stringify output
            const bobStats = sandbox._calc(bobChatDir);
            const files = ['Alice.png', 'Bob.png', 'Unnamed.png', 'Miss.png', 'readme.txt'];
            const bulkBuf = await sandbox._loadBulk(files, { characters: charsDir, chats: chatsDir });
            assert.ok(Buffer.isBuffer(bulkBuf));
            const actual = JSON.parse(bulkBuf.toString('utf8'));
            const expected = [
                { ...baseAlice, chat_size: s4.chatSize, date_last_chat: s4.dateLastChat },
                { ...baseBob, chat_size: bobStats.chatSize, date_last_chat: bobStats.dateLastChat },
                { shallow: true, name: 'Miss', avatar: 'Miss.png', chat_size: 0, date_last_chat: 0 },
            ];
            assert.deepEqual(actual, expected);

            // Exact byte-identical fast path when stats already match stored JSON
            const exactSameJson = JSON.stringify(expected[0]);
            const untouched = sandbox._assemble(exactSameJson, s4.chatSize, s4.dateLastChat);
            assert.equal(untouched, exactSameJson);

            // Fallback signal on legacy/missing fields and escaped \uXXXX keys
            assert.equal(sandbox._assemble('{"foo":1}', 10, 20), null);
            assert.equal(sandbox._assemble('{broken', 10, 20), null);
            assert.equal(sandbox._assemble('{"\\u006eame":"Alice","date_last_chat":1,"chat_size":2}', 10, 20), null);
            assert.equal(sandbox._assemble('{"\\u006eame":"Bob","name":"Alice","date_last_chat":1,"chat_size":2}', 10, 20), null);
            assert.equal(sandbox._assemble('{"name":"Alice","\\u0063hat_size":2,"date_last_chat":1}', 10, 20), null);
        } finally {
            store.close();
        }
    });
});

test('FM2.4: FTS5 trigram supports CJK/substring search on desktop opt-in and falls back cleanly on Android/disabled', async () => {
    await withTempDir('st-v13-trigram-', async (tmpDir) => {
        const worldsDir = path.join(tmpDir, 'worlds');
        const chatsDir = path.join(tmpDir, 'chats');
        fs.mkdirSync(worldsDir, { recursive: true });
        fs.mkdirSync(chatsDir, { recursive: true });

        fs.writeFileSync(path.join(worldsDir, 'lore.json'), JSON.stringify({
            entries: {
                0: { uid: 0, comment: '星辰学院', key: ['星辰魔法'], content: '关于远古星辰魔法的详细设定与禁忌仪式' },
                1: { uid: 1, comment: 'Dragon Lore', key: ['Wyrm'], content: 'Ancient Hyperdragon awakens beneath the glacier.' },
            },
        }), 'utf8');

        const chatFile = path.join(chatsDir, 'c1.jsonl');
        fs.writeFileSync(chatFile, [
            JSON.stringify({ chat_metadata: {} }),
            JSON.stringify({ mes: '我们在星辰魔法图书馆找到了失落的卷轴。' }),
        ].join('\n'), 'utf8');

        // 1. Desktop opt-in with sufficient disk
        const desktopStore = createSqliteStore({
            dbPath: path.join(tmpDir, 'desktop.sqlite'),
            isAndroid: false,
            freeDiskGB: 50,
            enableFtsTrigram: true,
            registerBus: false,
            registerExitHooks: false,
        });
        try {
            assert.equal(desktopStore.ftsTrigramAvailable, true);
            assert.equal(desktopStore.ftsTrigramEnabled, true);

            const wiCjk = desktopStore.syncAndSearchWorldbooks(worldsDir, '星辰魔法', 20);
            assert.equal(wiCjk.ok, true);
            assert.equal(wiCjk.usedTrigram, true);
            assert.equal(wiCjk.results.length, 1);
            assert.equal(wiCjk.results[0].uid, '0');

            // Mid-word ASCII substring match
            const wiSub = desktopStore.syncAndSearchWorldbooks(worldsDir, 'perdrag', 20);
            assert.equal(wiSub.ok, true);
            assert.equal(wiSub.usedTrigram, true);
            assert.equal(wiSub.results.length, 1);
            assert.equal(wiSub.results[0].uid, '1');

            // Short < 3 char CJK query falls back cleanly to LIKE
            const wiShort = desktopStore.syncAndSearchWorldbooks(worldsDir, '星辰', 20);
            assert.equal(wiShort.ok, true);
            assert.equal(wiShort.usedTrigram, false);
            assert.equal(wiShort.results.length, 1);

            // Chat CJK trigram search
            const chatHits = desktopStore.syncAndSearchChats([chatFile], ['失落的卷轴']);
            assert.ok(chatHits instanceof Set);
            assert.equal(chatHits.has(chatFile), true);
        } finally {
            desktopStore.close();
        }

        // 2. Android stays OFF by default (even if enableFtsTrigram: true)
        const androidStore = createSqliteStore({
            dbPath: path.join(tmpDir, 'android.sqlite'),
            isAndroid: true,
            totalRamGB: 12,
            freeDiskGB: 100,
            enableFtsTrigram: true,
            registerBus: false,
            registerExitHooks: false,
        });
        try {
            assert.equal(androidStore.ftsTrigramEnabled, false);
            androidStore.setFts5Mode('on');
            const wiFallback = androidStore.syncAndSearchWorldbooks(worldsDir, '星辰魔法', 20);
            assert.equal(wiFallback.ok, true);
            assert.equal(Boolean(wiFallback.usedTrigram), false);
            assert.equal(wiFallback.results.length, 1);
        } finally {
            androidStore.close();
        }

        // 3. Desktop with default (not opted in) stays OFF and falls back to LIKE
        const optOutStore = createSqliteStore({
            dbPath: path.join(tmpDir, 'optout.sqlite'),
            isAndroid: false,
            freeDiskGB: 50,
            registerBus: false,
            registerExitHooks: false,
        });
        try {
            assert.equal(optOutStore.ftsTrigramEnabled, false);
            const wiLike = optOutStore.syncAndSearchWorldbooks(worldsDir, '星辰魔法', 20);
            assert.equal(wiLike.ok, true);
            assert.equal(Boolean(wiLike.usedTrigram), false);
            assert.equal(wiLike.results.length, 1);
        } finally {
            optOutStore.close();
        }
    });
});

test('FM2.5: PC launchers emit --max-semi-space-size=32/64 and Android omits it', () => {
    assert.equal(getSemiSpaceSizeMB({ totalRamGB: 8, isAndroid: false }), 32);
    assert.equal(getSemiSpaceSizeMB({ totalRamGB: 12, isAndroid: false }), 32);
    assert.equal(getSemiSpaceSizeMB({ totalRamGB: 15.9, isAndroid: false }), 32);
    assert.equal(getSemiSpaceSizeMB({ totalRamGB: 16, isAndroid: false }), 64);
    assert.equal(getSemiSpaceSizeMB({ totalRamGB: 32, isAndroid: false }), 64);
    assert.equal(getSemiSpaceSizeMB({ totalRamGB: 16, isAndroid: true }), null);

    const win8 = buildStartFastNodeBat(8, 2048, { totalRamGB: 8 });
    assert.ok(win8.includes('--max-old-space-size=2048 --max-semi-space-size=32'));

    const win16 = buildStartFastNodeBat(8, 4096, { totalRamGB: 16 });
    assert.ok(win16.includes('--max-old-space-size=4096 --max-semi-space-size=64'));

    const mac16 = buildStartFastSh(4096, 8, { isMac: true, isAndroid: false, isCommand: true, totalRamGB: 16 });
    assert.ok(mac16.includes('export NODE_OPTIONS="--max-old-space-size=4096 --max-semi-space-size=64"'));

    const linux8 = buildStartFastSh(2048, 8, { isMac: false, isAndroid: false, totalRamGB: 8 });
    assert.ok(linux8.includes('export NODE_OPTIONS="--max-old-space-size=2048 --max-semi-space-size=32"'));

    const android = buildStartFastSh(1024, 4, { isMac: false, isAndroid: true });
    assert.ok(android.includes('export NODE_OPTIONS="--max-old-space-size=1024"'));
    assert.equal(android.includes('--max-semi-space-size'), false);
});

test('I6: inspectLaunchers flags stale v12.5.0 PC launchers missing --max-semi-space-size= while keeping Android already_applied', async () => {
    await withTempDir('st-v13-launcher-insp-', async (tmpDir) => {
        const winV125 = buildStartFastNodeBat(8, 4096, { totalRamGB: 16 }).replace(' --max-semi-space-size=64', '');
        assert.equal(winV125.includes('--max-semi-space-size='), false);
        fs.writeFileSync(path.join(tmpDir, 'Start-Fast-Node.bat'), winV125, 'utf8');
        assert.notEqual(inspectCorePatches(tmpDir, false, 'win32').startFastStatus, 'already_applied');

        fs.writeFileSync(path.join(tmpDir, 'Start-Fast-Node.bat'), buildStartFastNodeBat(8, 2048, { totalRamGB: 8 }), 'utf8');
        assert.equal(inspectCorePatches(tmpDir, false, 'win32').startFastStatus, 'already_applied');

        fs.writeFileSync(path.join(tmpDir, 'Start-Fast-Node.bat'), buildStartFastNodeBat(8, 4096, { totalRamGB: 16 }), 'utf8');
        assert.equal(inspectCorePatches(tmpDir, false, 'win32').startFastStatus, 'already_applied');

        const linuxV125 = buildStartFastSh(2048, 8, { isMac: false, isAndroid: false, totalRamGB: 8 }).replace(' --max-semi-space-size=32', '');
        fs.writeFileSync(path.join(tmpDir, 'start-fast.sh'), linuxV125, 'utf8');
        assert.notEqual(inspectCorePatches(tmpDir, false, 'linux').startFastStatus, 'already_applied');

        fs.writeFileSync(path.join(tmpDir, 'start-fast.sh'), buildStartFastSh(2048, 8, { isMac: false, isAndroid: false, totalRamGB: 8 }), 'utf8');
        assert.equal(inspectCorePatches(tmpDir, false, 'linux').startFastStatus, 'already_applied');

        const macSh = buildStartFastSh(4096, 8, { isMac: true, isAndroid: false, isCommand: false, totalRamGB: 16 });
        const macCmdV125 = buildStartFastSh(4096, 8, { isMac: true, isAndroid: false, isCommand: true, totalRamGB: 16 }).replace(' --max-semi-space-size=64', '');
        fs.writeFileSync(path.join(tmpDir, 'start-fast.sh'), macSh, 'utf8');
        fs.writeFileSync(path.join(tmpDir, 'Start-Fast-Node.command'), macCmdV125, 'utf8');
        assert.notEqual(inspectCorePatches(tmpDir, false, 'darwin').startFastStatus, 'already_applied');

        fs.writeFileSync(path.join(tmpDir, 'Start-Fast-Node.command'), buildStartFastSh(4096, 8, { isMac: true, isAndroid: false, isCommand: true, totalRamGB: 16 }), 'utf8');
        assert.equal(inspectCorePatches(tmpDir, false, 'darwin').startFastStatus, 'already_applied');

        fs.writeFileSync(path.join(tmpDir, 'start-fast.sh'), buildStartFastSh(1024, 4, { isMac: false, isAndroid: true }), 'utf8');
        assert.equal(inspectCorePatches(tmpDir, true, 'android').startFastStatus, 'already_applied');
    });
});

test('FM2.6: png-and-chars and sqlite-index-patch apply idempotently on LF/CRLF ST 1.18-1.20.1 and v12.5.0 upgrades with zero duplicate anchors', async () => {
    const vanillaBase = fs.readFileSync(path.join(REPO_ROOT, 'tests/fixtures/st-vanilla/src/endpoints/characters.js'), 'utf8');
    // ST 1.18.0 bracket-style processCharacter variant
    const vanilla118 = vanillaBase
        .replace('character.json_data = imgData;', "character['json_data'] = imgData;")
        .replace('character.date_added = charStat.ctimeMs;', "character['date_added'] = charStat.ctimeMs;")
        .replace('character.create_date = jsonObject.create_date || new Date(Math.round(charStat.ctimeMs)).toISOString();', "character['create_date'] = jsonObject['create_date'] || humanizedISO8601DateTime(charStat.ctimeMs);")
        .replace('character.chat_size = chatSize;', "character['chat_size'] = chatSize;")
        .replace('character.date_last_chat = dateLastChat;', "character['date_last_chat'] = dateLastChat;")
        .replace('character.data_size = calculateDataSize(jsonObject?.data);', "character['data_size'] = calculateDataSize(jsonObject?.data);");

    const variants = [
        { name: 'ST 1.18.0 LF', src: vanilla118 },
        { name: 'ST 1.19.1 CRLF', src: vanillaBase.replace(/\n/g, '\r\n') },
        { name: 'ST 1.20.1 LF', src: vanillaBase },
        { name: 'ST 1.20.1 CRLF', src: vanillaBase.replace(/\n/g, '\r\n') },
    ];

    for (const v of variants) {
        await withMockStSandbox(async ({ root: stPath }) => {
            const charsPath = path.join(stPath, 'src/endpoints/characters.js');
            fs.mkdirSync(path.dirname(charsPath), { recursive: true });
            fs.writeFileSync(charsPath, v.src, 'utf8');

            const runPatch = async () => {
                const backup = new BackupSession(stPath, 'default-user', ['patch_characters_cache', 'patch_png_workers', 'patch_sqlite_index']);
                const results = [];
                const incompatibleFiles = [];
                await applyPngAndCharsPatches({
                    stPath,
                    selected: new Set(['patch_characters_cache', 'patch_png_workers']),
                    backup,
                    results,
                    incompatibleFiles,
                });
                await applySqliteIndexPatch({
                    stPath,
                    selected: new Set(['patch_sqlite_index']),
                    backup,
                    results,
                    incompatibleFiles,
                    recordHookOutcome: makeRecordHookOutcome(),
                });
                return { results, incompatibleFiles };
            };

            const first = await runPatch();
            assert.equal(first.incompatibleFiles.length, 0, `${v.name}: unexpected incompatible files`);
            checkJsSyntax(charsPath);

            const afterFirst = fs.readFileSync(charsPath, 'utf8');
            const norm = afterFirst.replace(/\r\n/g, '\n');
            assert.equal((norm.match(/function _stAssembleShallowCharJson\(/g) || []).length, 1, `${v.name}: duplicate _stAssembleShallowCharJson`);
            assert.equal((norm.match(/async function _stLoadCharsAllBulkV13\(/g) || []).length, 1, `${v.name}: duplicate _stLoadCharsAllBulkV13`);
            assert.equal((norm.match(/const _stBulkBuf = await _stLoadCharsAllBulkV13\(/g) || []).length, 1, `${v.name}: duplicate _stBulkBuf hook`);
            assert.equal((norm.match(/const _stChatDirStatsCache = new Map\(\);/g) || []).length, 1, `${v.name}: duplicate _stChatDirStatsCache`);
            assert.equal((norm.match(/const _stSqlCharReady =/g) || []).length, 1, `${v.name}: duplicate _stSqlCharReady`);
            assert.equal(isCoreHookApplied('patch_characters_cache', 'src/endpoints/characters.js', afterFirst), true, `${v.name}: patch_characters_cache predicate`);
            assert.equal(isCoreHookApplied('patch_sqlite_index', 'src/endpoints/characters.js', afterFirst), true, `${v.name}: patch_sqlite_index predicate`);

            // Idempotent re-apply
            await runPatch();
            const afterSecond = fs.readFileSync(charsPath, 'utf8');
            assert.equal(afterSecond, afterFirst, `${v.name}: second run must be byte-identical`);
        });
    }

    // In-place upgrade from v12.5.0 characters.js (authentic pre-v13 patched shape)
    await withMockStSandbox(async ({ root: stPath }) => {
        const charsPath = path.join(stPath, 'src/endpoints/characters.js');
        fs.mkdirSync(path.dirname(charsPath), { recursive: true });
        fs.writeFileSync(charsPath, vanillaBase, 'utf8');

        // Apply current patches once, then revert only the v13 additions back to v12.5.0 shape
        const backup0 = new BackupSession(stPath, 'default-user', ['patch_characters_cache', 'patch_png_workers', 'patch_sqlite_index']);
        await applyPngAndCharsPatches({
            stPath,
            selected: new Set(['patch_characters_cache', 'patch_png_workers']),
            backup: backup0,
            results: [],
            incompatibleFiles: [],
        });
        await applySqliteIndexPatch({
            stPath,
            selected: new Set(['patch_sqlite_index']),
            backup: backup0,
            results: [],
            incompatibleFiles: [],
            recordHookOutcome: makeRecordHookOutcome(),
        });

        let v125 = fs.readFileSync(charsPath, 'utf8');
        v125 = v125.replace(
            /\/\/ \[ST-LagFix v13\.0\.0\] _stSkipDiskCacheWhenSqlV13\nasync function readCharacterData\(inputFile, inputFormat = 'png', skipDiskCache = false\) \{/,
            "async function readCharacterData(inputFile, inputFormat = 'png') {",
        ).replaceAll('if (useDiskCache && !skipDiskCache)', 'if (useDiskCache)')
            .replace(
                "readCharacterData(imgFile, 'png', Boolean(shallow && stSqliteStore?.available))",
                'readCharacterData(imgFile)',
            )
            .replace(
                "        const _stSqlCharReady = typeof stSqliteStore !== 'undefined' && stSqliteStore?.available;\n        const cache = (useDiskCache && !_stSqlCharReady) ? await diskCache.instance() : null;",
                '        const cache = useDiskCache ? await diskCache.instance() : null;',
            )
            .replace(
                /\/\/ \[ST-LagFix v13\.0\.0\] _stChatDirStatsV13[\s\S]*?const calculateChatSize = \(charDir\) => \{[\s\S]*?    return val;\n\};/,
                `const _stChatDirStatsCache = new Map();\nconst _ST_CHAT_DIR_CACHE_TTL_MS = 30000;\nglobalThis.__ST_INVALIDATE_CHAR_CHAT_STATS__ = (d) => {\n    if (d) _stChatDirStatsCache.delete(path.resolve(String(d)));\n    if (typeof _stInvalidateCharAllCache === 'function') _stInvalidateCharAllCache();\n};\nconst calculateChatSize = (charDir) => {\n    const resolved = path.resolve(charDir);\n    const now = Date.now();\n    const hit = _stChatDirStatsCache.get(resolved);\n    if (hit && (now - hit.ts) < _ST_CHAT_DIR_CACHE_TTL_MS) {\n        return hit.val;\n    }\n    const val = { chatSize: 0, dateLastChat: 0 };\n    _stChatDirStatsCache.set(resolved, { ts: now, val });\n    return val;\n};`,
            )
            .replace(/\/\/ \[ST-LagFix v13\.0\.0\] _stCharAllBulkV13[\s\S]*?(?=const CARD_WORKER_URL =)/, '')
            .replace(/\n        const _stBulkBuf = await _stLoadCharsAllBulkV13[\s\S]*?\n        \}/, '');

        assert.equal(isCoreHookApplied('patch_characters_cache', 'src/endpoints/characters.js', v125), false);
        assert.equal(isCoreHookApplied('patch_sqlite_index', 'src/endpoints/characters.js', v125), false);
        fs.writeFileSync(charsPath, v125, 'utf8');

        const backup1 = new BackupSession(stPath, 'default-user', ['patch_characters_cache', 'patch_png_workers', 'patch_sqlite_index']);
        const res1 = [];
        const inc1 = [];
        await applyPngAndCharsPatches({
            stPath,
            selected: new Set(['patch_characters_cache', 'patch_png_workers']),
            backup: backup1,
            results: res1,
            incompatibleFiles: inc1,
        });
        await applySqliteIndexPatch({
            stPath,
            selected: new Set(['patch_sqlite_index']),
            backup: backup1,
            results: res1,
            incompatibleFiles: inc1,
            recordHookOutcome: makeRecordHookOutcome(),
        });
        assert.equal(inc1.length, 0);
        const upgraded = fs.readFileSync(charsPath, 'utf8');
        checkJsSyntax(charsPath);
        assert.equal(isCoreHookApplied('patch_characters_cache', 'src/endpoints/characters.js', upgraded), true);
        assert.equal(isCoreHookApplied('patch_sqlite_index', 'src/endpoints/characters.js', upgraded), true);
        assert.equal((upgraded.match(/function _stAssembleShallowCharJson\(/g) || []).length, 1);
        assert.equal((upgraded.match(/const _stSqlCharReady =/g) || []).length, 1);
        assert.equal((upgraded.match(/const _stBulkBuf = await _stLoadCharsAllBulkV13\(/g) || []).length, 1);

        // Runtime verification: prewarmCharactersMultiCore skips diskCache.instance() when SQLite is ready,
        // and falls back to diskCache.instance() when SQLite is unavailable.
        const pwStart = upgraded.indexOf('async function prewarmCharactersMultiCore(');
        const pwEnd = upgraded.indexOf("router.post('/all'");
        assert.ok(pwStart > 0 && pwEnd > pwStart);
        let diskCacheCalls = 0;
        const files8 = Array.from({ length: 8 }, (_, idx) => `c${idx}.png`);
        const runPrewarmWithSql = async (sqlAvail) => {
            diskCacheCalls = 0;
            const sandbox = {
                fs: { statSync: () => ({ mtimeMs: 1, size: 10 }), existsSync: () => false },
                path,
                os: { cpus: () => [{}, {}] },
                process: { platform: 'win32' },
                Array,
                Promise,
                Math,
                useDiskCache: true,
                useShallowCharacters: true,
                shallowCache: new Map(),
                memoryCache: new Map(),
                getCacheKey: (p) => p,
                stSqliteStore: { available: sqlAvail, getCharShallow: () => ({ shallow: true }) },
                diskCache: {
                    instance: async () => {
                        diskCacheCalls++;
                        return { getDatumPath: (k) => k, setItem: async () => {} };
                    },
                },
                Worker: class {
                    once(ev, cb) {
                        if (ev === 'message') queueMicrotask(() => cb([]));
                    }
                    terminate() { return Promise.resolve(); }
                },
                CARD_WORKER_URL: 'file:///worker.js',
            };
            vm.createContext(sandbox);
            vm.runInContext(`${upgraded.slice(pwStart, pwEnd)}\nthis._pw = prewarmCharactersMultiCore;`, sandbox);
            await sandbox._pw(files8, { characters: stPath });
            return diskCacheCalls;
        };
        assert.equal(await runPrewarmWithSql(true), 0, 'Must skip diskCache.instance() when SQLite L2 is ready');
        assert.equal(await runPrewarmWithSql(false), 1, 'Must fall back to diskCache.instance() when SQLite L2 is unavailable');
    });
});

// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { BackupSession } from '../modules/patch-primitives.mjs';
import { isCoreHookApplied } from '../modules/core-patch-specs.mjs';
import { PATCH_ANCHOR_MARKERS, ST_GLOBAL_KEYS } from '../modules/shared-constants.mjs';
import { applyPngAndCharsPatches } from '../modules/patches/png-and-chars.mjs';
import { patchChatsBufferServer } from '../modules/patches/chats-buffer-server-patch.mjs';
import { patchChatsBufferClient } from '../modules/patches/chats-buffer-client-patch.mjs';
import { applyWave9And10Patches } from '../modules/patches/wave-network-plugin-patch.mjs';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

/**
 * @param {string} relPath
 * @returns {string}
 */
function readRepo(relPath) {
    return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

/**
 * @param {string} absPath
 */
function checkJsSyntax(absPath) {
    execFileSync(process.execPath, ['--check', absPath], { stdio: 'pipe' });
}

/**
 * @param {string} prefix
 * @param {(tmpDir: string) => Promise<void>} fn
 */
async function withTmp(prefix, fn) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    try {
        await fn(dir);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

/**
 * Extracts a top-level or router block from patched JS source by start marker and brace balance.
 * @param {string} src
 * @param {string} startNeedle
 * @returns {string}
 */
function extractBalancedBlock(src, startNeedle) {
    const start = src.indexOf(startNeedle);
    assert.ok(start >= 0, `Could not find "${startNeedle}" in source`);
    const braceStart = src.indexOf('{', start);
    assert.ok(braceStart >= 0, `Could not find opening brace for "${startNeedle}"`);
    let depth = 0;
    let quote = '';
    for (let i = braceStart; i < src.length; i++) {
        const ch = src[i];
        if (quote) {
            if (ch === '\\') { i++; continue; }
            if (ch === quote) quote = '';
            continue;
        }
        if (ch === "'" || ch === '"' || ch === '`') {
            quote = ch;
            continue;
        }
        if (ch === '/' && src[i + 1] === '/') {
            const nl = src.indexOf('\n', i);
            i = nl === -1 ? src.length : nl;
            continue;
        }
        if (ch === '/' && src[i + 1] === '*') {
            const end = src.indexOf('*/', i + 2);
            i = end === -1 ? src.length : end + 1;
            continue;
        }
        if (ch === '{') depth++;
        else if (ch === '}') {
            depth--;
            if (depth === 0) {
                return src.slice(start, i + 1);
            }
        }
    }
    throw new Error(`Unbalanced braces for "${startNeedle}"`);
}

/**
 * @param {any} character
 */
function mockToShallow(character) {
    return {
        shallow: true,
        name: character.name,
        avatar: character.avatar,
        chat: character.chat,
        fav: character.fav,
        date_added: character.date_added,
        create_date: character.create_date,
        date_last_chat: character.date_last_chat,
        chat_size: character.chat_size,
        data_size: character.data_size,
        tags: character.tags,
        data: {
            name: character.data?.name ?? '',
            character_version: character.data?.character_version ?? '',
            creator: character.data?.creator ?? '',
            creator_notes: character.data?.creator_notes ?? '',
            tags: character.data?.tags ?? [],
            extensions: {
                fav: character.data?.extensions?.fav ?? false,
                world: character.data?.extensions?.world ?? '',
            },
        },
    };
}

test('V14.1-6 contracts: globals registered and hard line caps preserved', () => {
    const patcherLines = readRepo('modules/patcher.mjs').split(/\r?\n/).length;
    const speedBoostLines = readRepo('extensions/ST-SpeedBoost/index.js').split(/\r?\n/).length;
    assert.ok(patcherLines < 600, `modules/patcher.mjs must stay < 600 lines (got ${patcherLines})`);
    assert.ok(speedBoostLines < 650, `extensions/ST-SpeedBoost/index.js must stay < 650 lines (got ${speedBoostLines})`);

    assert.equal(ST_GLOBAL_KEYS.IOS_THIN_CLIENT, '__ST_IOS_THIN_CLIENT__');
    assert.equal(ST_GLOBAL_KEYS.LOCAL_CHAT_TRUNCATION, '__ST_LOCAL_CHAT_TRUNCATION__');

    const dts = readRepo('types/globals.d.ts');
    assert.match(dts, /__ST_IOS_THIN_CLIENT__\?:/);
    assert.match(dts, /__ST_LOCAL_CHAT_TRUNCATION__\?:/);
    assert.match(dts, /declare var __ST_IOS_THIN_CLIENT__:/);
    assert.match(dts, /declare var __ST_LOCAL_CHAT_TRUNCATION__:/);

    assert.ok(PATCH_ANCHOR_MARKERS.CHAR_ALL_THIN_V141);
    assert.ok(PATCH_ANCHOR_MARKERS.IOS_THIN_NDJSON_V141);
    assert.ok(PATCH_ANCHOR_MARKERS.THIN_CHARS_FETCH_V141);
    assert.ok(PATCH_ANCHOR_MARKERS.LOCAL_PRINT_CAP_V141);
});

test('V14.1-6 characters /api/characters/all: patches vanilla (1.18 & 1.20.1, LF & CRLF), upgrades v14.0.6, and stays idempotent', async () => {
    const vanilla1201 = readRepo('tests/fixtures/st-vanilla/src/endpoints/characters.js');
    const vanilla118 = vanilla1201
        .replace('character.json_data = imgData;', "character['json_data'] = imgData;")
        .replace('character.date_added = charStat.ctimeMs;', "character['date_added'] = charStat.ctimeMs;")
        .replace(
            'character.create_date = jsonObject.create_date || new Date(Math.round(charStat.ctimeMs)).toISOString();',
            "character['create_date'] = jsonObject['create_date'] || humanizedISO8601DateTime(charStat.ctimeMs);",
        )
        .replace('character.chat_size = chatSize;', "character['chat_size'] = chatSize;")
        .replace('character.date_last_chat = dateLastChat;', "character['date_last_chat'] = dateLastChat;")
        .replace('character.data_size = calculateDataSize(jsonObject?.data);', "character['data_size'] = calculateDataSize(jsonObject?.data);");

    const variants = [
        { label: 'vanilla-1.20.1-LF', src: vanilla1201, crlf: false },
        { label: 'vanilla-1.20.1-CRLF', src: vanilla1201.replace(/\r?\n/g, '\r\n'), crlf: true },
        { label: 'vanilla-1.18-LF', src: vanilla118, crlf: false },
        { label: 'vanilla-1.18-CRLF', src: vanilla118.replace(/\r?\n/g, '\r\n'), crlf: true },
    ];

    for (const v of variants) {
        await withTmp('st-v141-chars-', async (dir) => {
            const charsPath = path.join(dir, 'src/endpoints/characters.js');
            fs.mkdirSync(path.dirname(charsPath), { recursive: true });
            fs.writeFileSync(charsPath, v.src, 'utf8');

            const backup1 = new BackupSession(dir, 'default-user', ['patch_characters_cache', 'patch_png_workers']);
            /** @type {any[]} */
            const results1 = [];
            /** @type {any[]} */
            const incomp1 = [];
            await applyPngAndCharsPatches({
                stPath: dir,
                selected: new Set(['patch_characters_cache', 'patch_png_workers']),
                backup: backup1,
                results: results1,
                incompatibleFiles: incomp1,
            });
            assert.equal(incomp1.length, 0, `${v.label}: unexpected incompatibleFiles ${JSON.stringify(incomp1)}`);
            assert.equal(results1.find((r) => r.id === 'patch_characters_cache')?.status, 'applied', v.label);
            assert.equal(results1.find((r) => r.id === 'patch_png_workers')?.status, 'applied', v.label);
            checkJsSyntax(charsPath);

            const patched = fs.readFileSync(charsPath, 'utf8');
            assert.ok(patched.includes('_stCharAllThinV141'), `${v.label}: missing _stCharAllThinV141`);
            assert.ok(patched.includes('_stSlimThinCharacter'), `${v.label}: missing _stSlimThinCharacter`);
            assert.ok(patched.includes("_stWantThinChars ? ':thin' : ''"), `${v.label}: missing :thin cache key suffix`);
            assert.equal(isCoreHookApplied('patch_characters_cache', 'src/endpoints/characters.js', patched), true, v.label);
            assert.equal(isCoreHookApplied('patch_png_workers', 'src/endpoints/characters.js', patched), true, v.label);
            if (v.crlf) {
                assert.ok(patched.includes('\r\n'), `${v.label}: must preserve CRLF`);
            }

            const backup2 = new BackupSession(dir, 'default-user', ['patch_characters_cache', 'patch_png_workers']);
            /** @type {any[]} */
            const results2 = [];
            await applyPngAndCharsPatches({
                stPath: dir,
                selected: new Set(['patch_characters_cache', 'patch_png_workers']),
                backup: backup2,
                results: results2,
                incompatibleFiles: [],
            });
            assert.equal(results2.find((r) => r.id === 'patch_characters_cache')?.status, 'skipped', `${v.label}: must be idempotent`);
            assert.equal(fs.readFileSync(charsPath, 'utf8'), patched, `${v.label}: second run must be byte-identical`);
        });
    }

    // Upgrade path from an authentic v14.0.6-patched characters.js
    await withTmp('st-v141-chars-upg-', async (dir) => {
        const charsPath = path.join(dir, 'src/endpoints/characters.js');
        fs.mkdirSync(path.dirname(charsPath), { recursive: true });
        fs.writeFileSync(charsPath, vanilla1201, 'utf8');
        await applyPngAndCharsPatches({
            stPath: dir,
            selected: new Set(['patch_characters_cache', 'patch_png_workers']),
            backup: new BackupSession(dir, 'default-user', ['patch_characters_cache', 'patch_png_workers']),
            results: [],
            incompatibleFiles: [],
        });

        let v1406 = fs.readFileSync(charsPath, 'utf8');
        v1406 = v1406
            .replace(/\n\/\/ \[ST-LagFix v14\.1\.0\] _stCharAllThinV141[\s\S]*?\nfunction _stSlimThinCharacter\([\s\S]*?\n\}/, '')
            .replace("        const _stWantThinChars = request.body?.st_shallow === true || String(request.headers?.['x-st-thin-chars'] || '') === '1';\n", '')
            .replace("${_stWantThinChars ? ':thin' : ''}", '')
            .replace('async function _stLoadCharsAllBulkV13(files, directories, wantThin = false) {\n    if (wantThin || ', 'async function _stLoadCharsAllBulkV13(files, directories) {\n    if (')
            .replace('await _stLoadCharsAllBulkV13(files, request.user.directories, _stWantThinChars)', 'await _stLoadCharsAllBulkV13(files, request.user.directories)')
            .replace('await _stLoadCharsAllBulkV13(files, request.user.directories, typeof _stWantThinChars !== \'undefined\' && _stWantThinChars)', 'await _stLoadCharsAllBulkV13(files, request.user.directories)')
            .replace('{ shallow: useShallowCharacters || _stWantThinChars }', '{ shallow: useShallowCharacters }')
            .replace(
                '        const _stAllRaw = (await Promise.all(processingPromises)).filter(c => c.name);\n        const data = _stWantThinChars ? _stAllRaw.map(_stSlimThinCharacter) : _stAllRaw;',
                '        const data = (await Promise.all(processingPromises)).filter(c => c.name);',
            );

        assert.equal(v1406.includes('_stCharAllThinV141'), false, 'simulated v14.0.6 must not contain v14.1 marker');
        assert.equal(isCoreHookApplied('patch_characters_cache', 'src/endpoints/characters.js', v1406), false, 'v14.0.6 must be flagged for upgrade');
        fs.writeFileSync(charsPath, v1406, 'utf8');
        checkJsSyntax(charsPath);

        /** @type {any[]} */
        const resUpg = [];
        /** @type {any[]} */
        const incUpg = [];
        await applyPngAndCharsPatches({
            stPath: dir,
            selected: new Set(['patch_characters_cache', 'patch_png_workers']),
            backup: new BackupSession(dir, 'default-user', ['patch_characters_cache', 'patch_png_workers']),
            results: resUpg,
            incompatibleFiles: incUpg,
        });
        assert.equal(incUpg.length, 0);
        assert.equal(resUpg.find((r) => r.id === 'patch_characters_cache')?.status, 'applied');
        checkJsSyntax(charsPath);
        const upgraded = fs.readFileSync(charsPath, 'utf8');
        assert.equal(isCoreHookApplied('patch_characters_cache', 'src/endpoints/characters.js', upgraded), true);
        assert.equal((upgraded.match(/function _stSlimThinCharacter\(/g) || []).length, 1);
    });
});

test('V14.1-6 characters /api/characters/all runtime: thin mode isolates cache key, slims creator_notes, preserves mandatory fields & never mutates desktop cards', async () => {
    const vanilla1201 = readRepo('tests/fixtures/st-vanilla/src/endpoints/characters.js');
    await withTmp('st-v141-chars-run-', async (dir) => {
        const charsPath = path.join(dir, 'src/endpoints/characters.js');
        fs.mkdirSync(path.dirname(charsPath), { recursive: true });
        fs.writeFileSync(charsPath, vanilla1201, 'utf8');
        await applyPngAndCharsPatches({
            stPath: dir,
            selected: new Set(['patch_characters_cache']),
            backup: new BackupSession(dir, 'default-user', ['patch_characters_cache']),
            results: [],
            incompatibleFiles: [],
        });
        const patched = fs.readFileSync(charsPath, 'utf8');
        const helpersStart = patched.indexOf('// [ST-LagFix v6.0.0] _stCharAllBufCacheV6');
        const slimBlock = extractBalancedBlock(patched, 'function _stSlimThinCharacter(');
        const slimEndIdx = patched.indexOf(slimBlock) + slimBlock.length;
        assert.ok(helpersStart >= 0 && slimEndIdx > helpersStart, 'must extract char-all helpers block');
        const helpersCode = patched.slice(helpersStart, slimEndIdx);
        const bulkCode = extractBalancedBlock(patched, 'async function _stLoadCharsAllBulkV13(');
        const routeBlock = extractBalancedBlock(patched, "router.post('/all',");

        const heavyNotes = `<style type="text/css">body { background: url(data:image/png;base64,${'A'.repeat(2048)}); }</style><div class="card"><b>Tavern Hero</b> <i>Bio</i></div> data:image/webp;base64,${'B'.repeat(1024)} ` + 'Adventure lore summary sentence. '.repeat(80);
        const originalDesktopCard = {
            name: 'Aria',
            avatar: 'Aria.png',
            chat: 'Aria - 2026-01-01',
            fav: true,
            tags: ['fantasy', 'rpg'],
            date_added: 1700000000000,
            create_date: '2026-01-01T00:00:00.000Z',
            date_last_chat: 1700000050000,
            chat_size: 4096,
            data_size: 270000,
            extensions: { fav: true, world: 'TopWorld' },
            creator_notes: heavyNotes,
            description: 'D'.repeat(50 * 1024),
            first_mes: 'F'.repeat(20 * 1024),
            json_data: 'J'.repeat(10 * 1024),
            data: {
                name: 'Aria V2',
                character_version: '2.1',
                creator: 'AuthorX',
                creator_notes: heavyNotes,
                tags: ['fantasy', 'rpg'],
                character_book: { entries: [{ id: 0, content: 'L'.repeat(200 * 1024) }] },
                extensions: { fav: true, world: 'LoreWorld' },
            },
        };
        const desktopSnapshot = JSON.stringify(originalDesktopCard);

        for (const useShallowCharacters of [false, true]) {
            let bulkCalled = 0;
            const shallowCacheMock = new Map();
            const cachedShallowObj = mockToShallow(originalDesktopCard);
            const cachedShallowSnapshot = JSON.stringify(cachedShallowObj);
            shallowCacheMock.set('Aria.png', cachedShallowObj);

            /** @type {((req: any, res: any) => Promise<any>) | null} */
            let allHandler = null;
            const router = {
                post(routePath, handler) {
                    if (routePath === '/all') allHandler = handler;
                },
            };

            const mockFs = {
                statSync: () => ({ mtimeMs: 123456 }),
                readdirSync: () => ['Aria.png'],
            };
            const mockSqliteStore = {
                available: true,
                getAllCharShallowBulk() {
                    bulkCalled++;
                    return new Map([['mock', { shallow_json: JSON.stringify(cachedShallowObj), mtime_ms: 1, size: 1 }]]);
                },
            };

            const processCharacter = async (_file, _dirs, { shallow }) => {
                if (shallow) return shallowCacheMock.get('Aria.png');
                return originalDesktopCard;
            };

            const factory = new Function(
                'fs', 'router', 'useShallowCharacters', 'toShallow', 'processCharacter', 'stSqliteStore',
                `${helpersCode}\n${bulkCode}\n${routeBlock});\nreturn { cache: _stCharAllRespCache, slim: _stSlimThinCharacter };`,
            );
            const harness = factory(mockFs, router, useShallowCharacters, mockToShallow, processCharacter, mockSqliteStore);
            assert.ok(typeof allHandler === 'function');

            /** @param {any} req */
            const invoke = async (req) => {
                /** @type {any} */
                let payload = null;
                let statusCode = 200;
                const res = {
                    statusCode: 200,
                    setHeader() {},
                    status(code) { statusCode = code; return res; },
                    send(body) { payload = body; return res; },
                    end(body) { payload = body; return res; },
                };
                await allHandler(req, res);
                const text = Buffer.isBuffer(payload) ? payload.toString('utf8') : JSON.stringify(payload);
                return { statusCode, parsed: JSON.parse(text) };
            };

            const baseReq = {
                user: { profile: { handle: 'default' }, directories: { characters: '/mock/chars', chats: '/mock/chats' } },
                socket: { remoteAddress: '192.168.1.50' },
                headers: {},
                body: {},
            };

            // 1. PC desktop request
            const pcRes = await invoke({ ...baseReq, headers: {}, body: {} });
            assert.equal(pcRes.statusCode, 200);
            assert.equal(pcRes.parsed.length, 1);
            if (!useShallowCharacters) {
                assert.equal(pcRes.parsed[0].description.length, 50 * 1024);
                assert.equal(pcRes.parsed[0].first_mes.length, 20 * 1024);
                assert.ok(pcRes.parsed[0].data.character_book);
                assert.equal(pcRes.parsed[0].data.creator_notes, heavyNotes);
            } else {
                assert.equal(pcRes.parsed[0].data.creator_notes, heavyNotes);
            }

            // 2. Thin request via header X-ST-Thin-Chars: 1
            const bulkBeforeThin = bulkCalled;
            const thinHdrRes = await invoke({ ...baseReq, headers: { 'x-st-thin-chars': '1' }, body: {} });
            assert.equal(thinHdrRes.statusCode, 200);
            assert.equal(bulkCalled, bulkBeforeThin, 'thin request must bypass desktop un-slimmed bulk SQLite path');

            // 3. Cache keys must be isolated (1 desktop key without :thin, 1 thin key with :thin)
            const keys = [...harness.cache.keys()];
            assert.equal(keys.length, 2, `Expected 2 isolated cache keys, got ${JSON.stringify(keys)}`);
            assert.equal(keys.filter((k) => k.endsWith(':thin')).length, 1);
            assert.equal(keys.filter((k) => !k.endsWith(':thin')).length, 1);

            const card = thinHdrRes.parsed[0];
            assert.equal(card.shallow, true, 'thin card MUST set shallow: true');
            assert.equal(card.name, 'Aria');
            assert.equal(card.avatar, 'Aria.png');
            assert.equal(card.chat, 'Aria - 2026-01-01');
            assert.equal(card.fav, true);
            assert.deepEqual(card.tags, ['fantasy', 'rpg']);
            assert.equal(card.date_added, 1700000000000);
            assert.equal(card.create_date, '2026-01-01T00:00:00.000Z');
            assert.equal(card.date_last_chat, 1700000050000);
            assert.equal(card.chat_size, 4096);
            assert.equal(card.data_size, 270000);
            assert.equal(card.data.name, 'Aria V2');
            assert.deepEqual(card.data.tags, ['fantasy', 'rpg']);
            assert.equal(card.data.character_version, '2.1');
            assert.equal(card.data.creator, 'AuthorX');
            assert.equal(card.data.extensions.fav, true);
            assert.equal(card.data.extensions.world, 'LoreWorld');

            assert.equal(card.description, undefined);
            assert.equal(card.first_mes, undefined);
            assert.equal(card.json_data, undefined);
            assert.equal(card.data.character_book, undefined);

            assert.equal(/<style/i.test(card.data.creator_notes), false);
            assert.equal(/data:image\//i.test(card.data.creator_notes), false);
            assert.equal(/<[^>]+>/.test(card.data.creator_notes), false);
            assert.ok(card.data.creator_notes.length <= 281, `Expected <= 281 chars, got ${card.data.creator_notes.length}`);
            assert.ok(card.data.creator_notes.endsWith('…'));

            // Direct slimming of a full card preserves top-level extensions & slims top-level creator_notes without mutating input
            const directSlim = harness.slim(originalDesktopCard);
            assert.equal(directSlim.shallow, true);
            assert.deepEqual(directSlim.extensions, { fav: true, world: 'TopWorld' });
            assert.ok(directSlim.creator_notes.length <= 281 && directSlim.creator_notes.endsWith('…'));
            assert.equal(/<style|data:image\/|<[^>]+>/i.test(directSlim.creator_notes), false);
            assert.equal(directSlim.description, undefined);
            assert.equal(directSlim.data.character_book, undefined);

            // 4. Thin request via body.st_shallow: true hits the same thin behavior
            harness.cache.clear();
            const thinBodyRes = await invoke({ ...baseReq, headers: {}, body: { st_shallow: true } });
            assert.equal(thinBodyRes.parsed[0].shallow, true);
            assert.equal(thinBodyRes.parsed[0].description, undefined);
            assert.ok(thinBodyRes.parsed[0].data.creator_notes.length <= 281);

            // 5. Original desktop card & shallowCache object must NEVER be mutated
            assert.equal(JSON.stringify(originalDesktopCard), desktopSnapshot);
            assert.equal(JSON.stringify(cachedShallowObj), cachedShallowSnapshot);
        }

        // Also verify fallback path when global toShallow is absent (older ST shape)
        const noToShallowFactory = new Function(
            'toShallow',
            `${helpersCode}\nreturn _stSlimThinCharacter;`,
        );
        const slimFallback = noToShallowFactory(undefined)(originalDesktopCard);
        assert.equal(slimFallback.shallow, true);
        assert.equal(slimFallback.name, 'Aria');
        assert.equal(slimFallback.data.extensions.world, 'LoreWorld');
        assert.deepEqual(slimFallback.extensions, { fav: true, world: 'TopWorld' });
        assert.equal(slimFallback.description, undefined);
        assert.ok(slimFallback.data.creator_notes.length <= 281);
        assert.equal(JSON.stringify(originalDesktopCard), desktopSnapshot);
    });
});

test('V14.1-6 chats /api/chats/get: 4 MB iOS/thin NDJSON threshold patches vanilla (LF/CRLF), upgrades v14.0.6, preserves safety & decides accurately', async () => {
    const vanillaChats = readRepo('tests/fixtures/st-vanilla/src/endpoints/chats.js');
    for (const [label, src, crlf] of /** @type {Array<[string, string, boolean]>} */ ([
        ['vanilla-LF', vanillaChats, false],
        ['vanilla-CRLF', vanillaChats.replace(/\r?\n/g, '\r\n'), true],
    ])) {
        await withTmp('st-v141-chats-', async (dir) => {
            const chatsPath = path.join(dir, 'src/endpoints/chats.js');
            fs.mkdirSync(path.dirname(chatsPath), { recursive: true });
            fs.writeFileSync(chatsPath, src, 'utf8');

            const res1 = await patchChatsBufferServer({
                stPath: dir,
                backup: new BackupSession(dir, 'default-user', ['patch_chats_buffer']),
            });
            assert.equal(res1.status, 'applied', label);
            checkJsSyntax(chatsPath);

            const patched = fs.readFileSync(chatsPath, 'utf8');
            assert.ok(patched.includes('_stIosThinNdjsonV141'), `${label}: missing _stIosThinNdjsonV141`);
            assert.ok(patched.includes('_stIsIosOrThin'), `${label}: missing _stIsIosOrThin`);
            assert.ok(patched.includes('4 * 1024 * 1024'), `${label}: missing 4 MiB threshold`);
            assert.ok(patched.includes('_stGuardDestructiveChatSave'), `${label}: must preserve save safety guard`);
            assert.equal(isCoreHookApplied('patch_chats_buffer', 'src/endpoints/chats.js', patched), true, label);
            if (crlf) assert.ok(patched.includes('\r\n'), `${label}: must preserve CRLF`);

            const res2 = await patchChatsBufferServer({
                stPath: dir,
                backup: new BackupSession(dir, 'default-user', ['patch_chats_buffer']),
            });
            assert.equal(res2.status, 'already_applied', `${label}: must be idempotent`);
            assert.equal(fs.readFileSync(chatsPath, 'utf8'), patched);
        });
    }

    // Upgrade from v14.0.6 chats.js + runtime threshold assertions
    await withTmp('st-v141-chats-upg-', async (dir) => {
        const chatsPath = path.join(dir, 'src/endpoints/chats.js');
        fs.mkdirSync(path.dirname(chatsPath), { recursive: true });
        fs.writeFileSync(chatsPath, vanillaChats, 'utf8');
        await patchChatsBufferServer({
            stPath: dir,
            backup: new BackupSession(dir, 'default-user', ['patch_chats_buffer']),
        });

        let v1406 = fs.readFileSync(chatsPath, 'utf8');
        v1406 = v1406
            .replace("    const _stIsIosOrThin = /iPhone|iPad|iPod/i.test(_stUa) || String(request.headers?.['x-st-thin'] || '') === '1';\n", '')
            .replace(
                '    const _stNdjsonThresholdBytes = _stIsIosOrThin ? 4 * 1024 * 1024 : (_stIsLowRamOrAndroid ? 8 * 1024 * 1024 : 24 * 1024 * 1024);',
                '    const _stNdjsonThresholdBytes = _stIsLowRamOrAndroid ? 8 * 1024 * 1024 : 24 * 1024 * 1024;',
            )
            .replace(
                '// [ST-LagFix v9.0.8 / v14.0.0 / v14.1.0] _stNdjsonStripStream _stDynamicNdjsonV14 _stIosThinNdjsonV141',
                '// [ST-LagFix v9.0.8 / v14.0.0] _stNdjsonStripStream _stDynamicNdjsonV14',
            );

        assert.equal(v1406.includes('_stIosThinNdjsonV141'), false);
        assert.equal(isCoreHookApplied('patch_chats_buffer', 'src/endpoints/chats.js', v1406), false, 'v14.0.6 chats.js must need upgrade');
        fs.writeFileSync(chatsPath, v1406, 'utf8');
        checkJsSyntax(chatsPath);

        const upg = await patchChatsBufferServer({
            stPath: dir,
            backup: new BackupSession(dir, 'default-user', ['patch_chats_buffer']),
        });
        assert.equal(upg.status, 'applied');
        checkJsSyntax(chatsPath);

        const upgraded = fs.readFileSync(chatsPath, 'utf8');
        assert.equal(isCoreHookApplied('patch_chats_buffer', 'src/endpoints/chats.js', upgraded), true);

        const fnSrc = extractBalancedBlock(upgraded, 'async function _stStreamChatGetResponse(');
        const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
        const decide = new AsyncFunction('request', 'st', 'process', '_stChatWriteQueues', 'chatFilePath', [
            fnSrc
                .replace('async function _stStreamChatGetResponse(request, response, chatFilePath) {', '')
                .replace(/let st = null;[\s\S]*?if \(st\.size === 0\) \{[\s\S]*?\}/, '')
                .replace('await _stStreamNdjsonChatResponse(response, chatFilePath, st.size, { request });', 'return "ndjson";')
                .replace(/if \(st\.size > 450 \* 1024 \* 1024\) \{[\s\S]*$/, 'return "json";'),
            '',
        ].join('\n'));

        const MB = 1024 * 1024;
        const q = new Map();
        assert.equal(await decide({ headers: { 'x-st-ndjson': '1', 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' } }, { size: 4 * MB }, { platform: 'win32' }, q, 'c'), 'ndjson');
        assert.equal(await decide({ headers: { 'x-st-ndjson': '1', 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' } }, { size: 3 * MB }, { platform: 'win32' }, q, 'c'), 'json');
        assert.equal(await decide({ headers: { 'x-st-ndjson': '1', 'user-agent': 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)' } }, { size: 4 * MB }, { platform: 'win32' }, q, 'c'), 'ndjson');
        assert.equal(await decide({ headers: { 'x-st-ndjson': '1', 'x-st-thin': '1', 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X)' } }, { size: 4 * MB }, { platform: 'win32' }, q, 'c'), 'ndjson');
        assert.equal(await decide({ headers: { 'x-st-ndjson': '1', 'x-st-thin': '1', 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X)' } }, { size: 3 * MB }, { platform: 'win32' }, q, 'c'), 'json');
        assert.equal(await decide({ headers: { 'x-st-ndjson': '1', 'user-agent': 'Mozilla/5.0 Android 14' } }, { size: 8 * MB }, { platform: 'linux' }, q, 'c'), 'ndjson');
        assert.equal(await decide({ headers: { 'x-st-ndjson': '1', 'user-agent': 'Mozilla/5.0 Android 14' } }, { size: 6 * MB }, { platform: 'linux' }, q, 'c'), 'json');
        assert.equal(await decide({ headers: { 'x-st-ndjson': '1', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'sec-ch-device-memory': '8' } }, { size: 20 * MB }, { platform: 'win32' }, q, 'c'), 'json');
        assert.equal(await decide({ headers: { 'x-st-ndjson': '1', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'sec-ch-device-memory': '8' } }, { size: 24 * MB }, { platform: 'win32' }, q, 'c'), 'ndjson');
    });
});

test('V14.1-6 client script.js: local printMessages cap & opt-in thin headers patch vanilla (LF/CRLF), upgrade v14.0.6, stay compatible with Wave 9.1 & behave accurately', async () => {
    const vanillaScript = readRepo('tests/fixtures/st-vanilla/public/script.js');

    for (const [label, src, crlf] of /** @type {Array<[string, string, boolean]>} */ ([
        ['vanilla-LF', vanillaScript, false],
        ['vanilla-CRLF', vanillaScript.replace(/\r?\n/g, '\r\n'), true],
    ])) {
        await withTmp('st-v141-cli-', async (dir) => {
            const scriptPath = path.join(dir, 'public/script.js');
            fs.mkdirSync(path.dirname(scriptPath), { recursive: true });
            fs.writeFileSync(scriptPath, src, 'utf8');

            const res1 = await patchChatsBufferClient({
                stPath: dir,
                backup: new BackupSession(dir, 'default-user', ['patch_chats_buffer']),
                incompatibleFiles: [],
            });
            assert.equal(res1.status, 'applied', label);
            checkJsSyntax(scriptPath);

            const patched = fs.readFileSync(scriptPath, 'utf8');
            assert.ok(patched.includes('_stLocalPrintCapV141'), `${label}: missing _stLocalPrintCapV141`);
            assert.ok(patched.includes('_stThinCharsFetchV141'), `${label}: missing _stThinCharsFetchV141`);
            assert.ok(patched.includes('__ST_LOCAL_CHAT_TRUNCATION__'), `${label}: missing __ST_LOCAL_CHAT_TRUNCATION__`);
            assert.ok(patched.includes('__ST_IOS_THIN_CLIENT__'), `${label}: missing __ST_IOS_THIN_CLIENT__`);
            assert.ok(patched.includes('_stSafeGetChatGuard'), `${label}: must preserve _stSafeGetChatGuard`);
            assert.equal(isCoreHookApplied('patch_chats_buffer', 'public/script.js', patched), true, label);
            if (crlf) assert.ok(patched.includes('\r\n'), `${label}: must preserve CRLF`);

            const res2 = await patchChatsBufferClient({
                stPath: dir,
                backup: new BackupSession(dir, 'default-user', ['patch_chats_buffer']),
                incompatibleFiles: [],
            });
            assert.equal(res2.status, 'already_applied', `${label}: must be idempotent`);
            assert.equal(fs.readFileSync(scriptPath, 'utf8'), patched);
        });
    }

    // Upgrade from v14.0.6 + Wave 9.1 compatibility + runtime verification of printMessages, getCharacters, getChat
    await withTmp('st-v141-cli-run-', async (dir) => {
        const scriptPath = path.join(dir, 'public/script.js');
        fs.mkdirSync(path.dirname(scriptPath), { recursive: true });
        const withHoverAnchor = `import { installHoverPrewarmer } from './scripts/st-v8-hover-prewarm.js';\n${vanillaScript}`;
        fs.writeFileSync(scriptPath, withHoverAnchor, 'utf8');

        // Fresh chain: patch_chats_buffer -> patch_v9_wave1_foundation must both succeed on public/script.js
        const resCli = await patchChatsBufferClient({
            stPath: dir,
            backup: new BackupSession(dir, 'default-user', ['patch_chats_buffer']),
            incompatibleFiles: [],
        });
        assert.equal(resCli.status, 'applied');

        // Also seed minimal server files so wave 9.1 runs cleanly on script.js
        const chatsStub = path.join(dir, 'src/endpoints/chats.js');
        const srvStub = path.join(dir, 'src/server-main.js');
        fs.mkdirSync(path.dirname(chatsStub), { recursive: true });
        fs.writeFileSync(chatsStub, [
            "import { registerV8ChatDeltaRoute } from '../st-v8-storage-engine.js';",
            'function stubSave(chatData, filePath, backupDirectory, request, dirPath, chatFilePath, headerObj) {',
            '    let savedHeaderObj = null;',
            '    let outLine = "";',
            '    _stCompactChatArrayInPlace(chatData, 30);',
            "    const jsonlData = chatData?.map(m => JSON.stringify(m)).join('\\n');",
            '    if (jsonlData) {',
            '        if (headerObj) {',
            '            if (true) {',
            '                savedHeaderObj = headerObj;',
            '            } else {',
            '                outLine = "";',
            '            }',
            '        }',
            '    }',
            '    return [savedHeaderObj, outLine];',
            '}',
        ].join('\n'), 'utf8');
        fs.writeFileSync(srvStub, "import { registerV8HttpOptimizer } from './st-v8-http-engine.js';\nsetupPrivateEndpoints(app);\n", 'utf8');

        /** @type {any[]} */
        const waveResults = [];
        /** @type {any[]} */
        const waveIncomp = [];
        await applyWave9And10Patches({
            stPath: dir,
            configPath: path.join(dir, 'config.yaml'),
            selected: new Set(['patch_v9_wave1_foundation']),
            backup: new BackupSession(dir, 'default-user', ['patch_v9_wave1_foundation']),
            results: waveResults,
            incompatibleFiles: waveIncomp,
            recordHookOutcome: (_cid, rel, r, label, applied, failed) => {
                if (r.status === 'failed' || r.status === 'incompatible') failed.push(`${rel}:${r.status}`);
                else if (r.changed) applied.push(label);
            },
        });
        assert.equal(waveResults.find((r) => r.id === 'patch_v9_wave1_foundation')?.status, 'applied', JSON.stringify(waveResults));
        checkJsSyntax(scriptPath);

        // Simulate v14.0.6-patched public/script.js (has Wave 9.1 + v14.0.6 getChat, lacks v14.1 thin hooks)
        let v1406 = fs.readFileSync(scriptPath, 'utf8');
        v1406 = v1406
            .replace(
                "            headers: { ...getRequestHeaders(), 'X-ST-NDJSON': '1', ...(globalThis.__ST_IOS_THIN_CLIENT__ === true ? { 'X-ST-Thin': '1' } : {}) },",
                "            headers: { ...getRequestHeaders(), 'X-ST-NDJSON': '1' },",
            )
            .replace(
                "    // [ST-LagFix v14.1.0] _stThinCharsFetchV141\n    const response = await fetch('/api/characters/all', {\n        method: 'POST',\n        headers: globalThis.__ST_IOS_THIN_CLIENT__ === true ? { ...getRequestHeaders(), 'X-ST-Thin-Chars': '1' } : getRequestHeaders(),",
                "    const response = await fetch('/api/characters/all', {\n        method: 'POST',\n        headers: getRequestHeaders(),",
            )
            .replace(
                /    \/\/ \[ST-LagFix v14\.1\.0\] _stLocalPrintCapV141\n    const _stLocalCap = Number\(globalThis\.__ST_LOCAL_CHAT_TRUNCATION__\) \|\| 0;\n    if \([^\n]+\) count = Math\.min\([^\n]+\);\n/,
                '',
            );

        assert.equal(isCoreHookApplied('patch_chats_buffer', 'public/script.js', v1406), false, 'v14.0.6 script.js must be flagged for upgrade');
        fs.writeFileSync(scriptPath, v1406, 'utf8');
        checkJsSyntax(scriptPath);

        const upg = await patchChatsBufferClient({
            stPath: dir,
            backup: new BackupSession(dir, 'default-user', ['patch_chats_buffer']),
            incompatibleFiles: [],
        });
        assert.equal(upg.status, 'applied');
        checkJsSyntax(scriptPath);

        const upgraded = fs.readFileSync(scriptPath, 'utf8');
        assert.equal(isCoreHookApplied('patch_chats_buffer', 'public/script.js', upgraded), true);
        assert.equal(isCoreHookApplied('patch_v9_wave1_foundation', 'public/script.js', upgraded), true);

        // Runtime verification 1: printMessages() local cap without mutating power_user.chat_truncation
        const printFnCode = extractBalancedBlock(upgraded, 'export async function printMessages()').replace(/^export /, '');
        const prevLocalCap = globalThis.__ST_LOCAL_CHAT_TRUNCATION__;
        const prevThinFlag = globalThis.__ST_IOS_THIN_CLIENT__;
        try {
            const runPrint = async ({ truncation, chatLen, localCap }) => {
                if (localCap === undefined) delete globalThis.__ST_LOCAL_CHAT_TRUNCATION__;
                else globalThis.__ST_LOCAL_CHAT_TRUNCATION__ = localCap;
                const power_user = { chat_truncation: truncation };
                const chat = Array.from({ length: chatLen }, (_, i) => ({ mes: `m${i}` }));
                /** @type {string[]} */
                const appended = [];
                /** @type {any} */
                let redisplayArg = null;
                let saveCalled = false;
                const fn = new Function(
                    'power_user', 'chat', 'chatElement', 'redisplayChat', 'scrollChatToBottom', 'delay', 'debounce_timeout', 'scrollOnMediaLoad', 'saveSettingsDebounced',
                    `${printFnCode}\nreturn printMessages();`,
                );
                await fn(
                    power_user,
                    chat,
                    { append: (html) => appended.push(html) },
                    async (arg) => { redisplayArg = arg; },
                    () => {},
                    () => Promise.resolve(),
                    { short: 1 },
                    () => {},
                    () => { saveCalled = true; },
                );
                return { startIndex: redisplayArg.startIndex, renderedCount: chatLen - redisplayArg.startIndex, appended, truncationAfter: power_user.chat_truncation, saveCalled };
            };

            const thinPrint = await runPrint({ truncation: 100, chatLen: 50, localCap: 16 });
            assert.equal(thinPrint.renderedCount, 16);
            assert.equal(thinPrint.startIndex, 34);
            assert.equal(thinPrint.truncationAfter, 100, 'MUST NOT mutate power_user.chat_truncation');
            assert.equal(thinPrint.saveCalled, false);
            assert.ok(thinPrint.appended.some((h) => h.includes('show_more_messages')), 'must append #show_more_messages');

            const pcPrint = await runPrint({ truncation: 100, chatLen: 50, localCap: undefined });
            assert.equal(pcPrint.renderedCount, 50);
            assert.equal(pcPrint.startIndex, 0);
            assert.equal(pcPrint.truncationAfter, 100);

            const unlimitedThin = await runPrint({ truncation: 0, chatLen: 40, localCap: 16 });
            assert.equal(unlimitedThin.renderedCount, 16);
            assert.equal(unlimitedThin.truncationAfter, 0);
            assert.ok(unlimitedThin.appended.some((h) => h.includes('show_more_messages')));

            const smallerUserCap = await runPrint({ truncation: 8, chatLen: 40, localCap: 16 });
            assert.equal(smallerUserCap.renderedCount, 8);
            assert.equal(smallerUserCap.truncationAfter, 8);

            // Runtime verification 2: getCharacters() & getChat() opt-in thin headers
            const getCharsCode = extractBalancedBlock(upgraded, 'export async function getCharacters()').replace(/^export /, '');
            const getChatCode = extractBalancedBlock(upgraded, 'export async function getChat()').replace(/^export /, '');

            /** @param {boolean | undefined} thinFlag */
            const captureHeaders = async (thinFlag) => {
                if (thinFlag === undefined) delete globalThis.__ST_IOS_THIN_CLIENT__;
                else globalThis.__ST_IOS_THIN_CLIENT__ = thinFlag;

                /** @type {Array<{ url: string, headers: Record<string, string> }>} */
                const calls = [];
                const baseHeaders = { 'Content-Type': 'application/json', 'X-CSRF-Token': 'tok-123' };
                const mockFetch = async (url, init) => {
                    calls.push({ url, headers: { ...init?.headers } });
                    return { ok: true, json: async () => [] };
                };

                const runChars = new Function(
                    'fetch', 'getRequestHeaders', 'this_chid', 'characters', 'DOMPurify', 'humanizedDateTime', 'getGroups', 'printCharacters', 'Popup', 't', 'location', 'setCharacterId', 'selectCharacterById',
                    `${getCharsCode}\nreturn getCharacters();`,
                );
                await runChars(mockFetch, () => baseHeaders, undefined, [], { sanitize: (s) => s }, () => 'now', async () => {}, async () => {}, {}, (s) => s, {}, () => {}, async () => {});

                const runChat = new Function(
                    'fetch', 'getRequestHeaders', 'selected_group', 'this_chid', 'startChatLoad', 'unshallowCharacter', 'characters', '_v9SwitchGuard', '_stReadNdjsonChatV12', 'reloadAfterChatLoadError', 'chat', 'chat_metadata', 'ensureMessageMediaIsArray', 'uuidv4', 'getChatResult', 'eventSource', 'event_types', 'delay', 'debounce_timeout', '$', 'document',
                    `${getChatCode}\nreturn getChat();`,
                );
                await runChat(
                    mockFetch,
                    () => baseHeaders,
                    null,
                    0,
                    () => () => true,
                    async () => {},
                    [{ name: 'Aria', chat: 'c1', avatar: 'Aria.png' }],
                    { beginLoad: () => ({ gen: 1, signal: undefined }), isCurrent: () => true, finishLoad: () => {} },
                    async () => [],
                    async () => {},
                    [],
                    {},
                    () => {},
                    () => 'u1',
                    async () => {},
                    { emit: () => {} },
                    { CHAT_LOADED: 'loaded' },
                    () => Promise.resolve(),
                    { short: 1 },
                    () => ({ is: () => true, trigger: () => ({ trigger: () => {} }) }),
                    {},
                );

                assert.deepEqual(baseHeaders, { 'Content-Type': 'application/json', 'X-CSRF-Token': 'tok-123' }, 'must not mutate baseHeaders');
                return calls;
            };

            const thinCalls = await captureHeaders(true);
            assert.equal(thinCalls[0].url, '/api/characters/all');
            assert.equal(thinCalls[0].headers['X-ST-Thin-Chars'], '1');
            assert.equal(thinCalls[0].headers['X-CSRF-Token'], 'tok-123');
            assert.equal(thinCalls[1].url, '/api/chats/get');
            assert.equal(thinCalls[1].headers['X-ST-NDJSON'], '1');
            assert.equal(thinCalls[1].headers['X-ST-Thin'], '1');

            for (const offVal of [false, undefined]) {
                const pcCalls = await captureHeaders(offVal);
                assert.equal(pcCalls[0].url, '/api/characters/all');
                assert.equal('X-ST-Thin-Chars' in pcCalls[0].headers, false);
                assert.equal(pcCalls[1].url, '/api/chats/get');
                assert.equal(pcCalls[1].headers['X-ST-NDJSON'], '1');
                assert.equal('X-ST-Thin' in pcCalls[1].headers, false);
            }
        } finally {
            if (prevLocalCap === undefined) delete globalThis.__ST_LOCAL_CHAT_TRUNCATION__;
            else globalThis.__ST_LOCAL_CHAT_TRUNCATION__ = prevLocalCap;
            if (prevThinFlag === undefined) delete globalThis.__ST_IOS_THIN_CLIENT__;
            else globalThis.__ST_IOS_THIN_CLIENT__ = prevThinFlag;
        }
    });
});

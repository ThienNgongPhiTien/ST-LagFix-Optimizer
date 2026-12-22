import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { BACKUP_ROOT_NAME, BackupSession } from '../modules/patch-primitives.mjs';
import {
    PERMANENT_BACKUP_DIR_NAME,
    createPermanentBackup,
    listPermanentBackups,
    restorePermanentBackup,
} from '../modules/permanent-backup.mjs';
import { createOptimizerServer } from '../modules/optimizer-controller.mjs';
import { processChatDeltaSave, registerV8ChatDeltaRoute } from '../templates/st-v8-storage-engine.js';
import { recordFullChatSynced, tryDeltaSaveChat, invalidateDeltaChatState } from '../templates/st-v8-chat-io.js';
import {
    inspectChatJsonl,
    cleanChatJsonl,
    cleanForeignChatMetadata,
    repairChatJsonlFormat,
} from '../modules/chat-cleaner.mjs';
import { patchChatsBufferServer } from '../modules/patches/chats-buffer-server-patch.mjs';
import { createStaticRamCache } from '../templates/st-v8-http-engine.js';
import { createClosedDomLifecycle } from '../templates/st-v9-closed-dom.js';
import { createSqliteStore } from '../templates/st-sqlite-store.js';
import { processTokenBatchRequest } from '../templates/st-v8-token-engine.js';

function withTempDir(prefix, fn) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    return Promise.resolve()
        .then(() => fn(dir))
        .finally(() => {
            try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
        });
}

test('A7.1: permanent-backup preserves dataRootOverride, cleans partial backups, validates manifest, snapshots pre-restore & blocks when ST running', async () => {
    await withTempDir('st-a7-perm-', async (root) => {
        const stPath = path.join(root, 'st');
        const customDataRoot = path.join(root, 'custom-data');
        const customUserDir = path.join(customDataRoot, 'default-user');
        fs.mkdirSync(path.join(stPath, 'data', 'default-user'), { recursive: true });
        fs.mkdirSync(customUserDir, { recursive: true });
        fs.writeFileSync(path.join(stPath, 'config.yaml'), 'port: 8123\n', 'utf8');
        fs.writeFileSync(path.join(stPath, 'data', 'default-user', 'settings.json'), JSON.stringify({ from: 'default' }), 'utf8');
        fs.writeFileSync(path.join(customUserDir, 'settings.json'), JSON.stringify({ from: 'override' }), 'utf8');

        const created = createPermanentBackup(stPath, {
            userHandle: 'default-user',
            source: 'test-override',
            dataRootAbs: customDataRoot,
            force: true,
        });
        assert.equal(created.ok, true);
        const manifestPath = path.join(stPath, PERMANENT_BACKUP_DIR_NAME, created.id, 'manifest.json');
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        assert.equal(manifest.dataRootAbs, path.resolve(customDataRoot));
        const backedSettings = JSON.parse(
            fs.readFileSync(path.join(stPath, PERMANENT_BACKUP_DIR_NAME, created.id, 'files', 'data', 'default-user', 'settings.json'), 'utf8'),
        );
        assert.equal(backedSettings.from, 'override');

        // Running guard in direct API
        const blockedDirect = restorePermanentBackup(stPath, created.id, { isStRunning: true });
        assert.equal(blockedDirect.ok, false);
        assert.equal(blockedDirect.code, 'ST_RUNNING');

        // Mutate live file and restore -> pre-restore snapshot lives under BACKUP_ROOT_NAME, not PERMANENT_BACKUP_DIR_NAME
        fs.writeFileSync(path.join(customUserDir, 'settings.json'), JSON.stringify({ from: 'mutated' }), 'utf8');
        const permCountBefore = listPermanentBackups(stPath).length;
        const restored = restorePermanentBackup(stPath, created.id);
        assert.equal(restored.ok, true);
        assert.ok(restored.preRestoreBackupId);
        assert.ok(restored.preRestoreBackupDir.startsWith(path.join(stPath, BACKUP_ROOT_NAME)));
        assert.equal(listPermanentBackups(stPath).length, permCountBefore);
        const preSnapSettings = JSON.parse(
            fs.readFileSync(path.join(restored.preRestoreBackupDir, 'files', 'data', 'default-user', 'settings.json'), 'utf8'),
        );
        assert.equal(preSnapSettings.from, 'mutated');
        const liveAfter = JSON.parse(fs.readFileSync(path.join(customUserDir, 'settings.json'), 'utf8'));
        assert.equal(liveAfter.from, 'override');

        // Corrupt manifest must return { ok: false } instead of throwing
        const corruptId = 'corrupt-snap';
        const corruptDir = path.join(stPath, PERMANENT_BACKUP_DIR_NAME, corruptId);
        fs.mkdirSync(corruptDir, { recursive: true });
        fs.writeFileSync(path.join(corruptDir, 'manifest.json'), '{broken json', 'utf8');
        const corruptRes = restorePermanentBackup(stPath, corruptId);
        assert.equal(corruptRes.ok, false);
        assert.match(corruptRes.error, /manifest\.json/);

        // Partial backup cleanup on copy failure
        const origCopy = fs.copyFileSync;
        const snapsBeforeFail = fs.readdirSync(path.join(stPath, PERMANENT_BACKUP_DIR_NAME));
        fs.copyFileSync = () => { throw new Error('disk full'); };
        try {
            const failRes = createPermanentBackup(stPath, {
                userHandle: 'default-user',
                source: 'fail-test',
                dataRootAbs: customDataRoot,
                force: true,
            });
            assert.equal(failRes.ok, false);
        } finally {
            fs.copyFileSync = origCopy;
        }
        const snapsAfterFail = fs.readdirSync(path.join(stPath, PERMANENT_BACKUP_DIR_NAME));
        assert.deepEqual(snapsAfterFail, snapsBeforeFail);

        // HTTP controller returns 409 when ST port is busy
        const srv = createOptimizerServer({
            listPermanentBackups,
            restorePermanentBackup,
            isTcpPortBusy: async (port) => port === 8123,
        });
        await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
        const { port } = srv.address();
        try {
            const r = await fetch(`http://127.0.0.1:${port}/api/permanent-backups/restore`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-ST-Optimizer-Request': '1',
                },
                body: JSON.stringify({ stPath, backupId: created.id }),
            });
            assert.equal(r.status, 409);
            const j = await r.json();
            assert.equal(j.ok, false);
            assert.equal(j.code, 'ST_RUNNING');
        } finally {
            await new Promise((resolve) => srv.close(resolve));
        }
    });
});

test('A7.2 & A8.6: st-v8-storage-engine performs atomic append/replace_tail with zero .tmp & fixes prewarm TOCTOU lock', async () => {
    await withTempDir('st-a7-storage-', async (dir) => {
        const chatsDir = path.join(dir, 'chats');
        const cardDir = path.join(chatsDir, 'Hero');
        fs.mkdirSync(cardDir, { recursive: true });
        const chatPath = path.join(cardDir, 'chat.jsonl');
        const header = JSON.stringify({ chat_metadata: { integrity: 'slug-1' }, user_name: 'U', character_name: 'Hero' });
        const m1 = JSON.stringify({ name: 'Hero', is_user: false, mes: 'Hi' });
        fs.writeFileSync(chatPath, `${header}\n${m1}`, 'utf8');

        const deps = {
            checkChatIntegrity: () => true,
            sanitize: (s) => s,
            isPathUnderParent: (parent, target) => !path.relative(parent, target).startsWith('..'),
            invalidateChatRamCaches: () => {},
            backupLargeChatAsync: () => {},
        };

        const st1 = fs.statSync(chatPath);
        const appRes = await processChatDeltaSave({
            op: 'append',
            chatFilePath: chatPath,
            cardName: 'Hero',
            backupDirectory: dir,
            integritySlug: 'slug-1',
            expectedSize: st1.size,
            expectedLines: 2,
            lines: [JSON.stringify({ name: 'U', is_user: true, mes: 'Hello' })],
        }, deps);
        assert.equal(appRes.status, 200);
        assert.equal(appRes.payload.op, 'append');
        assert.equal(fs.readdirSync(cardDir).filter((f) => f.includes('.tmp')).length, 0);

        const st2 = fs.statSync(chatPath);
        const repRes = await processChatDeltaSave({
            op: 'replace_tail',
            chatFilePath: chatPath,
            cardName: 'Hero',
            backupDirectory: dir,
            integritySlug: 'slug-1',
            expectedSize: st2.size,
            expectedLines: 3,
            fromLine: 2,
            lines: [JSON.stringify({ name: 'U', is_user: true, mes: 'Edited' })],
        }, deps);
        assert.equal(repRes.status, 200);
        assert.equal(fs.readdirSync(cardDir).filter((f) => f.includes('.tmp')).length, 0);
        const lines = fs.readFileSync(chatPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
        assert.equal(lines.length, 3);
        assert.equal(lines[2].mes, 'Edited');

        // Prewarm TOCTOU race check: concurrent request while first is awaiting stat must get busy: true
        const routes = {};
        let releaseStat;
        const statGate = new Promise((r) => { releaseStat = r; });
        const origStat = fs.promises.stat;
        fs.promises.stat = async (p, ...rest) => {
            if (p === chatPath) await statGate;
            return origStat.call(fs.promises, p, ...rest);
        };
        registerV8ChatDeltaRoute(
            { post: (route, handler) => { routes[route] = handler; } },
            { ...deps, prewarmChatAsync: async () => {} },
        );
        const makeRes = () => {
            const out = { code: 200, body: null };
            out.status = (c) => { out.code = c; return out; };
            out.sendStatus = (c) => { out.code = c; return out; };
            out.json = (b) => { out.body = b; return out; };
            return out;
        };
        const req = {
            user: { profile: { handle: 'alice' }, directories: { chats: chatsDir } },
            body: { avatar_url: 'Hero.png', file_name: 'chat.jsonl' },
        };
        try {
            const res1 = makeRes();
            const res2 = makeRes();
            const p1 = routes['/st-v8-prewarm'](req, res1);
            const p2 = routes['/st-v8-prewarm'](req, res2);
            await p2;
            assert.equal(res2.body?.busy, true);
            releaseStat();
            await p1;
            assert.equal(res1.body?.prewarmed, true);
        } finally {
            fs.promises.stat = origStat;
        }
    });
});

test('A7.3: st-v8-chat-io detects changes to is_system, name, send_date, swipe_info & deep mutations on old messages', async () => {
    const prevFlag = globalThis.__ST_V8_ENABLE_DELTA_SAVE__;
    globalThis.__ST_V8_ENABLE_DELTA_SAVE__ = true;
    try {
        const makeChat = () => Array.from({ length: 12 }, (_, i) => ({
            name: i % 2 === 0 ? 'Char' : 'User',
            is_user: i % 2 === 1,
            is_system: false,
            send_date: `2026-01-01 00:00:${String(i).padStart(2, '0')}`,
            mes: `msg ${i}`,
            swipe_info: [{ send_date: 'd1', extra: { token: i } }],
            variables: [{ hp: 100 }],
            extra: { note: 'ok' },
        }));

        const mutations = [
            (c) => { c[2].is_system = true; },
            (c) => { c[2].name = 'OtherName'; },
            (c) => { c[2].send_date = '2026-12-31 23:59:59'; },
            (c) => { c[2].swipe_info[0].extra.token = 999; },
            (c) => { c[2].variables[0].hp = 1; },
            (c) => { c[2].extra.note = 'changed'; },
        ];

        for (const mutate of mutations) {
            invalidateDeltaChatState();
            const chat = makeChat();
            const meta = { integrity: 'i1' };
            await recordFullChatSynced({
                avatarUrl: 'Hero.png',
                fileName: 'c.jsonl',
                metadata: meta,
                trimmedChat: chat,
                diskSize: 1234,
                totalLines: chat.length + 1,
            });
            mutate(chat);
            const res = await tryDeltaSaveChat({
                avatarUrl: 'Hero.png',
                fileName: 'c.jsonl',
                metadata: meta,
                trimmedChat: chat,
            });
            assert.equal(res.handled, false);
        }
    } finally {
        globalThis.__ST_V8_ENABLE_DELTA_SAVE__ = prevFlag;
        invalidateDeltaChatState();
    }
});

test('A7.4: chat-cleaner enforces .jsonl extension, workspace chats/ scope & leaves zero .tmp files', async () => {
    await withTempDir('st-a7-cleaner-', async (root) => {
        const stPath = path.join(root, 'st');
        const chatsDir = path.join(stPath, 'data', 'default-user', 'chats', 'Hero');
        fs.mkdirSync(chatsDir, { recursive: true });
        fs.writeFileSync(path.join(stPath, 'server.js'), '// stub\n', 'utf8');
        fs.writeFileSync(path.join(stPath, 'config.yaml'), 'dataRoot: ./data\n', 'utf8');

        const txtPath = path.join(chatsDir, 'notes.txt');
        fs.writeFileSync(txtPath, '{"chat_metadata":{"variables":{"a":1}}}\n', 'utf8');
        assert.equal((await inspectChatJsonl(txtPath)).ok, false);
        assert.equal((await cleanChatJsonl(txtPath)).ok, false);
        assert.equal((await cleanForeignChatMetadata(txtPath, ['a'])).ok, false);

        const outsidePath = path.join(root, 'outside.jsonl');
        const header = JSON.stringify({
            chat_metadata: { integrity: 's1', variables: { foreignKey: 'x'.repeat(100) } },
            user_name: 'U',
            character_name: 'Hero',
        });
        fs.writeFileSync(outsidePath, `${header}\n${JSON.stringify({ name: 'U', is_user: true, mes: 'hi' })}\n`, 'utf8');
        assert.equal((await inspectChatJsonl(outsidePath, { stPath, userHandle: 'default-user' })).ok, false);
        assert.equal((await cleanChatJsonl(outsidePath, { stPath, userHandle: 'default-user' })).ok, false);
        assert.equal((await cleanForeignChatMetadata(outsidePath, ['foreignKey'], { stPath, userHandle: 'default-user' })).ok, false);
        assert.equal((await repairChatJsonlFormat(outsidePath, { stPath, userHandle: 'default-user' })).ok, false);

        const insidePath = path.join(chatsDir, 'valid.jsonl');
        fs.writeFileSync(insidePath, `${header}\n${JSON.stringify({ name: 'U', is_user: true, mes: 'hi' })}\n`, 'utf8');
        const okClean = await cleanChatJsonl(insidePath, { stPath, userHandle: 'default-user', mode: 'smart' });
        assert.equal(okClean.ok, true);
        const okRepair = await repairChatJsonlFormat(insidePath, { stPath, userHandle: 'default-user' });
        assert.equal(okRepair.ok, true);
        assert.equal(fs.readdirSync(chatsDir).filter((f) => f.includes('.tmp')).length, 0);
    });
});

test('A7.5 & A8.2: chats-buffer-server-patch hardens >450MB stream abort & st-import-large limit/close/rename (fresh + upgrade)', async () => {
    await withTempDir('st-a7-patch-', async (stPath) => {
        const chatsJsPath = path.join(stPath, 'src', 'endpoints', 'chats.js');
        fs.mkdirSync(path.dirname(chatsJsPath), { recursive: true });
        const fixturePath = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'fixtures', 'st-vanilla', 'src', 'endpoints', 'chats.js');
        fs.copyFileSync(fixturePath, chatsJsPath);

        const backup = new BackupSession(stPath, 'default-user', ['test']);
        const res = await patchChatsBufferServer({ stPath, backup });
        assert.equal(res.status, 'applied');
        const patchedFresh = fs.readFileSync(chatsJsPath, 'utf8');
        assert.ok(patchedFresh.includes('_stOnResClose'));
        assert.ok(patchedFresh.includes("response.once?.('close', _stOnResClose)"));
        assert.ok(patchedFresh.includes('_stImportLargeHardenedV123'));
        assert.ok(patchedFresh.includes('_stImpCloseReadStream'));
        assert.ok(patchedFresh.includes('_stImpCloseWriteStream'));
        assert.ok(patchedFresh.includes('status(413)'));
        assert.ok(!patchedFresh.includes('fs.renameSync(tmpUpload, destPath)'));
        assert.ok(!patchedFresh.includes('fs.renameSync(tmpOut, destPath)'));
        execFileSync(process.execPath, ['--check', chatsJsPath]);

        // Also test in-place upgrade of a previously patched chats.js missing A7.5 / A8.2 markers
        const legacyPath = path.join(stPath, 'legacy');
        const legacyChatsPath = path.join(legacyPath, 'src', 'endpoints', 'chats.js');
        fs.mkdirSync(path.dirname(legacyChatsPath), { recursive: true });
        const legacySrc = patchedFresh
            .replace('// _stImportLargeHardenedV123\n', '')
            .replace(/async function _stImpCloseReadStream[\s\S]*?\n\}\nasync function _stImpCloseWriteStream[\s\S]*?\n\}\n/, '')
            .replace(
                /if \(st\.size > 450 \* 1024 \* 1024\) \{[\s\S]*?\n    \}\n/,
                [
                    '    if (st.size > 450 * 1024 * 1024) {',
                    '        try { response.setTimeout(0); } catch {}',
                    "        response.setHeader('Content-Type', 'application/json; charset=utf-8');",
                    "        await _stStreamWriteChunk(response, '[');",
                    '        const rl = readline.createInterface({',
                    "            input: fs.createReadStream(chatFilePath, { encoding: 'utf8', highWaterMark: 1024 * 1024 }),",
                    '            crlfDelay: Infinity,',
                    '        });',
                    '        let first = true;',
                    '        try {',
                    '            for await (const line of rl) {',
                    '                const tr = line.trim();',
                    '                if (!tr) continue;',
                    "                await _stStreamWriteChunk(response, (first ? '' : ',') + tr);",
                    '                first = false;',
                    '            }',
                    '        } finally {',
                    '            rl.close();',
                    '        }',
                    "        await _stStreamWriteChunk(response, ']');",
                    '        response.end();',
                    '        return;',
                    '    }',
                    '',
                ].join('\n'),
            );
        assert.ok(!legacySrc.includes('_stOnResClose'));
        assert.ok(!legacySrc.includes('_stImportLargeHardenedV123'));
        fs.writeFileSync(legacyChatsPath, legacySrc, 'utf8');
        const backup2 = new BackupSession(legacyPath, 'default-user', ['test']);
        const res2 = await patchChatsBufferServer({ stPath: legacyPath, backup: backup2 });
        assert.equal(res2.status, 'applied');
        const upgraded = fs.readFileSync(legacyChatsPath, 'utf8');
        assert.ok(upgraded.includes('_stOnResClose'));
        assert.ok(upgraded.includes('_stImportLargeHardenedV123'));
        assert.ok(upgraded.includes('async function _stImpCloseReadStream('));
        assert.ok(upgraded.includes("router.post('/st-save-stream'"));
        assert.ok(!upgraded.includes('fs.renameSync(tmpUpload, destPath)'));
        execFileSync(process.execPath, ['--check', legacyChatsPath]);
        const res3 = await patchChatsBufferServer({ stPath: legacyPath, backup: backup2 });
        assert.equal(res3.status, 'already_applied');
    });
});

test('A8.1: st-v8-http-engine does not leak totalBytes when entry is cleared during async compression', async () => {
    await withTempDir('st-a8-http-', async (pubRoot) => {
        const filePath = path.join(pubRoot, 'big.js');
        fs.writeFileSync(filePath, 'console.log("hello world");\n'.repeat(500), 'utf8');
        const ram = createStaticRamCache({ publicRoot: pubRoot });
        const entry = ram.resolveAsset('/big.js');
        assert.ok(entry);
        const p = ram.getCompressedBufferAsync(entry, 'gzip, zstd');
        ram.clear();
        await p;
        assert.equal(ram.stats().totalBytes, 0);
        assert.equal(ram.stats().entries, 0);
    });
});

test('A8.3: ClosedDomLifecycle.destroy disconnects _customStyleObserver and removes theme listeners', () => {
    const removed = [];
    const added = [];
    let disconnected = 0;
    const prevST = globalThis.SillyTavern;
    const prevMO = globalThis.MutationObserver;
    const prevDoc = globalThis.document;
    globalThis.document = { getElementById: () => null };
    globalThis.SillyTavern = {
        getContext: () => ({
            eventTypes: { THEME_UPDATED: 'THEME_UPDATED', BACKGROUND_CHANGED: 'BACKGROUND_CHANGED' },
            eventSource: {
                on: (ev, fn) => added.push([ev, fn]),
                off: (ev, fn) => removed.push([ev, fn]),
                removeListener: (ev, fn) => removed.push([ev, fn]),
            },
        }),
    };
    globalThis.MutationObserver = class {
        observe() {}
        disconnect() { disconnected++; }
    };
    try {
        const life = createClosedDomLifecycle({ exposeGlobals: false });
        life._observeCustomStyle({ id: 'custom-style' });
        life._attachThemeEvents();
        assert.equal(added.length, 2);
        life.destroy();
        assert.equal(disconnected, 1);
        assert.equal(life._customStyleObserver, null);
        assert.equal(life._customStyleEl, null);
        assert.equal(life._themeEventsAttached, false);
        assert.equal(removed.length, 2);
    } finally {
        globalThis.SillyTavern = prevST;
        globalThis.MutationObserver = prevMO;
        globalThis.document = prevDoc;
    }
});

test('A8.4: st-sqlite-store background chat FTS skips ENOENT files and indexes valid remaining files', async () => {
    await withTempDir('st-a8-sqlite-', async (dir) => {
        const store = createSqliteStore({ dbPath: path.join(dir, 'cache.sqlite'), fts5Mode: 'on' });
        if (!store.available || !store.fts5Enabled) {
            store.close?.();
            return;
        }
        try {
            const missingChat = path.join(dir, 'gone.jsonl');
            const validChat = path.join(dir, 'valid.jsonl');
            fs.writeFileSync(
                validChat,
                `${JSON.stringify({ chat_metadata: {} })}\n${JSON.stringify({ mes: 'dragonfiretoken84' })}\n`,
                'utf8',
            );
            const st = fs.statSync(validChat);
            store._scheduleBgChatFtsIndex([
                { fp: missingChat, mtimeMs: 1, size: 10, oldId: null },
                { fp: validChat, mtimeMs: st.mtimeMs, size: st.size, oldId: null },
            ]);
            await new Promise((r) => setTimeout(r, 150));
            const indexedRow = store.stmts.getChatFtsState.get(validChat);
            assert.ok(indexedRow, 'Expected validChat to be indexed in background despite ENOENT item before it');
            const hits = store.syncAndSearchChats([validChat], ['dragonfiretoken84']);
            assert.ok(hits && hits.has(validChat));
        } finally {
            store.close?.();
        }
    });
});

test('A8.5: st-v8-token-engine extracts text from multimodal arrays instead of counting base64 images', async () => {
    const base64Img = `data:image/png;base64,${'A'.repeat(200000)}`;
    const encodedInputs = [];
    const deps = {
        getTokenizerModel: () => 'gpt-4o',
        getTiktokenTokenizer: () => ({
            encode: (val) => {
                encodedInputs.push(val);
                return { length: String(val).length };
            },
        }),
        countWebTokenizerTokens: (_inst, msgs) => String(msgs[0]?.content || '').length,
        countSentencepieceArrayTokens: async (_tok, msgs) => String(msgs[0]?.content || '').length,
        countWebTextChunked: () => 0,
        countSpTextChunked: async () => 0,
        getSpTokenizerId: () => 'sp',
        getTokenCache: () => undefined,
        setTokenCache: () => {},
        makeTokenCacheKey: (p, payload) => `${p}:${JSON.stringify(payload)}`,
        guesstimate: (s) => s.length,
        tokenizers: {
            claude: { get: async () => ({}) },
            llama: {}, nerd: {}, nerdV2: {}, mistral: {}, yi: {}, gemma: {}, jamba: {},
            llama3: { get: async () => ({}) },
            qwen2: { get: async () => ({}) },
            commandR: { get: async () => ({}) },
            commandA: { get: async () => ({}) },
            nemo: { get: async () => ({}) },
            deepseek: { get: async () => ({}) },
        },
    };
    const res = await processTokenBatchRequest({
        mode: 'openai_messages',
        model: 'gpt-4o',
        items: [{
            id: 'mm1',
            message: {
                role: 'user',
                content: [
                    { type: 'text', text: 'hello' },
                    { type: 'image_url', image_url: { url: base64Img } },
                ],
            },
        }],
    }, deps);
    assert.equal(res.status, 200);
    assert.ok(res.payload.counts.mm1 < 100, `Expected <100 tokens, got ${res.payload.counts.mm1}`);
    assert.ok(encodedInputs.every((v) => typeof v === 'string' && !v.includes('base64')));
});

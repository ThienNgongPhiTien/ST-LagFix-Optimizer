import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { cleanChatJsonl } from '../modules/chat-cleaner.mjs';
import { ROOT_DIR, resolveVanillaFixture, createRng, randInt, pick, withMockStSandbox, withTempDir } from './helpers/mock-st-sandbox.mjs';

// ---------------------------------------------------------------------------
// Property 7 (v4.7-v4.8 invariant): 100 random .jsonl saves preserve 100% mes & Line 0 TMN
// ---------------------------------------------------------------------------
test('P7 [v4.7-v4.8 chat-cleaner property]: 20 random .jsonl chats preserve 100% dialogue, line 0 TMN, & recent 20 messages', async () => {
    const rng = createRng(0xCAFE1234);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-pbt-chat-'));
    try {
        for (let trial = 0; trial < 20; trial++) {
            const totalMsgs = randInt(rng, 25, 45);
            const hasTmnLine0 = rng() > 0.2;
            const keepLine0Tmn = rng() > 0.3;
            const mode = rng() > 0.35 ? 'smart' : 'lossless';

            const lines = [];
            const metaLine = {
                user_name: 'User',
                character_name: `Char_${trial}`,
                chat_metadata: {
                    variables: hasTmnLine0 ? { mqzn_chat_data: { tmn: `KEEP_${trial}`, nested: [1, 2, 3] }, score: trial } : { score: trial },
                    sheets: [{ uid: 's1', cellHistory: [{ uid: 'alive_cell', v: 1 }, { uid: 'dead_cell', v: 2 }] }],
                },
            };
            lines.push(JSON.stringify(metaLine));

            const expectedDialogues = [];
            const expectedReasonings = [];
            for (let m = 0; m < totalMsgs; m++) {
                const msgText = `Tin nhắn #${m} tiếng Việt có dấu ${Math.floor(rng() * 1e6)}`;
                const reasoningText = rng() > 0.5 ? `Suy luận #${m}` : undefined;
                expectedDialogues.push(msgText);
                expectedReasonings.push(reasoningText);
                const msgObj = {
                    name: m % 2 === 0 ? 'User' : `Char_${trial}`,
                    is_user: m % 2 === 0,
                    mes: msgText,
                    hash_sheets: { main: [['alive_cell']] },
                    variables: [{ mqzn_chat_data: { bloat: 'x'.repeat(200) }, turn: m }],
                    extra: reasoningText ? { reasoning: reasoningText, reasoning_signature: 'sig_bloat_xxx' } : {},
                };
                if (rng() > 0.6) {
                    msgObj.swipes = [msgText, `Alt swipe ${m}`];
                    msgObj.swipe_id = 0;
                }
                lines.push(JSON.stringify(msgObj));
            }

            const inFile = path.join(tmpDir, `chat_${trial}.jsonl`);
            fs.writeFileSync(inFile, lines.join('\n') + '\n', 'utf8');
            const res = await cleanChatJsonl(inFile, { mode, keepRecent: 10, keepLine0Tmn });
            assert.equal(res.ok, true);

            const outLines = fs.readFileSync(res.outputPath, 'utf8').trim().split('\n').map(l => JSON.parse(l));
            assert.equal(outLines.length, totalMsgs + 1, 'Total line count must stay identical');

            // Line 0 TMN invariant
            const line0Vars = outLines[0].chat_metadata?.variables || {};
            if (hasTmnLine0 && keepLine0Tmn) {
                assert.deepEqual(line0Vars.mqzn_chat_data, metaLine.chat_metadata.variables.mqzn_chat_data);
            } else if (hasTmnLine0 && !keepLine0Tmn) {
                assert.equal('mqzn_chat_data' in line0Vars, false);
            }

            // 100% dialogue & reasoning preserved + per-message mqzn_chat_data stripped
            for (let m = 0; m < totalMsgs; m++) {
                const row = outLines[m + 1];
                assert.equal(row.mes, expectedDialogues[m]);
                if (expectedReasonings[m] !== undefined) {
                    assert.equal(row.extra?.reasoning, expectedReasonings[m]);
                }
                if (Array.isArray(row.variables)) {
                    for (const slot of row.variables) {
                        assert.equal('mqzn_chat_data' in slot, false);
                    }
                }
            }
        }
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// Property 21 (v8.0.0 S3): 50-round Chat Delta-Save (Append / Replace-Tail / Guards / Atomic Write)
// ---------------------------------------------------------------------------
test('P21 [v8.0.0 S3 Chat Delta-Save]: 50 random rounds preserve header + lines 1..N & enforce 400/409 guards', async () => {
    const os = await import('node:os');
    const { processChatDeltaSave } = await import('../templates/st-v8-storage-engine.js');
    const rng = createRng(0x53DE17A);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p21-s3-'));

    try {
        const chatPath = path.join(tmpDir, 'test-chat.jsonl');
        const backupDir = path.join(tmpDir, 'backups');
        fs.mkdirSync(backupDir, { recursive: true });

        const headerObj = {
            chat_metadata: { integrity: 'v8-p21-slug', variables: { core: 'keep_me', tmn: { hp: 100 } } },
            user_name: 'User',
            character_name: 'Char',
        };
        const headerRaw = JSON.stringify(headerObj);
        let refMsgs = [
            { name: 'Char', is_user: false, mes: 'Lời mở đầu tiếng Việt 🌟' },
            { name: 'User', is_user: true, mes: 'Xin chào [1]' },
        ];
        fs.writeFileSync(chatPath, [headerRaw, ...refMsgs.map(m => JSON.stringify(m))].join('\n'), 'utf8');

        const deps = {
            checkChatIntegrity: () => 'ok',
            invalidateChatRamCaches: () => {},
            backupLargeChatAsync: () => {},
            guardChatSizeDrop: () => {},
            getBackupKey: (s) => s,
            generateTimestamp: () => '20261213-000000',
            throttleInterval: 10000,
        };

        for (let r = 0; r < 50; r++) {
            const st = fs.statSync(chatPath);
            const expectedLines = 1 + refMsgs.length;

            // Negative checks every few rounds
            if (r % 5 === 0) {
                const badSize = await processChatDeltaSave({
                    op: 'append',
                    chatFilePath: chatPath,
                    cardName: 'TestCard',
                    backupDirectory: backupDir,
                    integritySlug: 'v8-p21-slug',
                    expectedSize: st.size + 1,
                    expectedLines,
                    lines: [JSON.stringify({ name: 'U', is_user: true, mes: 'nope' })],
                }, deps);
                assert.equal(badSize.status, 409, 'Size mismatch must trigger 409 full save fallback');
            }
            if (r % 7 === 0) {
                const badLine = await processChatDeltaSave({
                    op: 'append',
                    chatFilePath: chatPath,
                    cardName: 'TestCard',
                    backupDirectory: backupDir,
                    integritySlug: 'v8-p21-slug',
                    expectedSize: st.size,
                    expectedLines,
                    lines: ['{"broken": true\n'],
                }, deps);
                assert.equal(badLine.status, 400, 'Malformed/newline JSONL line must be rejected with 400');
            }

            if (r % 2 === 0 || refMsgs.length < 3) {
                const addCount = randInt(rng, 1, 3);
                const newMsgs = [];
                for (let k = 0; k < addCount; k++) {
                    newMsgs.push({
                        name: k % 2 === 0 ? 'User' : 'Char',
                        is_user: k % 2 === 0,
                        mes: `Turn ${r}.${k} — Tiếng Việt có dấu & ${randInt(rng, 1, 99999)}`,
                    });
                }
                const res = await processChatDeltaSave({
                    op: 'append',
                    chatFilePath: chatPath,
                    cardName: 'TestCard',
                    backupDirectory: backupDir,
                    integritySlug: 'v8-p21-slug',
                    expectedSize: st.size,
                    expectedLines,
                    lines: newMsgs.map(m => JSON.stringify(m)),
                }, deps);
                assert.equal(res.status, 200, `Append failed at round ${r}`);
                refMsgs.push(...newMsgs);
            } else {
                const tailKeepBack = randInt(rng, 1, Math.min(4, refMsgs.length));
                const startMsgIdx = refMsgs.length - tailKeepBack;
                const repCount = randInt(rng, 1, tailKeepBack + 1);
                const repMsgs = [];
                for (let k = 0; k < repCount; k++) {
                    repMsgs.push({
                        name: 'Char',
                        is_user: false,
                        mes: `Edited/Swiped ${r}.${k} [${randInt(rng, 100, 999)}]`,
                        swipe_id: k,
                    });
                }
                const res = await processChatDeltaSave({
                    op: 'replace_tail',
                    chatFilePath: chatPath,
                    cardName: 'TestCard',
                    backupDirectory: backupDir,
                    integritySlug: 'v8-p21-slug',
                    expectedSize: st.size,
                    expectedLines,
                    fromLine: startMsgIdx + 1,
                    lines: repMsgs.map(m => JSON.stringify(m)),
                }, deps);
                assert.equal(res.status, 200, `replace_tail failed at round ${r}`);
                refMsgs = [...refMsgs.slice(0, startMsgIdx), ...repMsgs];
            }

            const leftoverTmps = fs.readdirSync(tmpDir).filter(f => f.includes('.tmp'));
            assert.equal(leftoverTmps.length, 0, 'No .tmp leftovers allowed after write');

            const rawLines = fs.readFileSync(chatPath, 'utf8').split('\n').filter(Boolean);
            assert.equal(rawLines.length, 1 + refMsgs.length);
            assert.equal(rawLines[0], headerRaw, 'Line 0 header must stay byte-identical');
            for (let i = 0; i < refMsgs.length; i++) {
                assert.deepEqual(JSON.parse(rawLines[i + 1]), refMsgs[i]);
            }
        }
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// Property 23 (v8.0.0 B7): 20-trial Foreign Chat Metadata Scanner & Backup-First Cleaner
// ---------------------------------------------------------------------------
test('P23 [v8.0.0 B7 Foreign Metadata]: 20 random trials verify SHA-256 backup + exact tail preservation', async () => {
    const os = await import('node:os');
    const crypto = await import('node:crypto');
    const { scanForeignChatMetadata, cleanForeignChatMetadata } = await import('../modules/chat-cleaner.mjs');
    const rng = createRng(0xB7C1EA4);
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p23-b7-'));

    try {
        fs.writeFileSync(path.join(tmpRoot, 'server.js'), '// stub\n', 'utf8');
        fs.writeFileSync(path.join(tmpRoot, 'config.yaml'), 'dataRoot: ./data\n', 'utf8');
        const chatsDir = path.join(tmpRoot, 'data', 'default-user', 'chats', 'TestCard');
        fs.mkdirSync(chatsDir, { recursive: true });

        for (let t = 0; t < 20; t++) {
            const stem = `TestCard - 2026-12-13@01h00m${String(t).padStart(2, '0')}s`;
            const filePath = path.join(chatsDir, `${stem}.jsonl`);
            const foreign1 = `OldRun - 2026-06-15@03h12m${String(t).padStart(2, '0')}s`;
            const foreign2 = `BranchB - 2026-07-01@12h00m${String(t).padStart(2, '0')}s`;

            const header = {
                chat_metadata: {
                    integrity: `int-${t}`,
                    variables: {
                        tmn_state: { gold: t * 10, note: 'Giữ nguyên TMN' },
                        [stem]: { currentRunBlob: 'x'.repeat(2500) },
                        [foreign1]: { dump: 'a'.repeat(randInt(rng, 2000, 5000)) },
                        [foreign2]: { dump: 'b'.repeat(randInt(rng, 2000, 5000)) },
                    },
                },
                user_name: 'U',
                character_name: 'TestCard',
            };
            const tailLines = Array.from({ length: randInt(rng, 3, 10) }, (_, m) => JSON.stringify({
                name: m % 2 === 0 ? 'U' : 'TestCard',
                is_user: m % 2 === 0,
                mes: `Tin nhắn #${m} — Unicode Tiếng Việt & 🌟 (${t})`,
            }));
            const tailRaw = tailLines.join('\n');
            const fullRaw = `${JSON.stringify(header)}\n${tailRaw}`;
            fs.writeFileSync(filePath, fullRaw, 'utf8');
            const origSha = crypto.createHash('sha256').update(fullRaw, 'utf8').digest('hex');

            const scan = await scanForeignChatMetadata(tmpRoot, 'default-user', { minFileBytes: 1024, minKeyBytes: 1024 });
            assert.equal(scan.ok, true);
            const found = scan.affectedFiles.find(f => f.filePath === filePath);
            assert.ok(found, 'Must detect test file');
            const detectedKeys = new Set(found.foreignKeys.map(k => k.key));
            assert.ok(detectedKeys.has(foreign1) && detectedKeys.has(foreign2));
            assert.ok(!detectedKeys.has(stem), 'Current chat stem must NEVER be flagged as foreign');
            assert.ok(!detectedKeys.has('tmn_state'), 'Normal variable must NEVER be flagged as foreign');

            // Remove ONLY foreign1 in this trial, verify foreign2 + stem + tmn_state + Lines 1..EOF stay intact
            const cleanRes = await cleanForeignChatMetadata(filePath, [foreign1]);
            assert.equal(cleanRes.ok, true, `Clean failed: ${cleanRes.error}`);
            assert.ok(fs.existsSync(cleanRes.backupPath), 'Backup file must exist');
            const bakSha = crypto.createHash('sha256').update(fs.readFileSync(cleanRes.backupPath)).digest('hex');
            assert.equal(bakSha, origSha, 'Backup SHA-256 must match original byte-for-byte');

            const afterRaw = fs.readFileSync(filePath, 'utf8');
            const nl = afterRaw.indexOf('\n');
            assert.ok(nl > 0);
            const afterHeader = JSON.parse(afterRaw.slice(0, nl));
            const afterVars = afterHeader.chat_metadata.variables;
            assert.equal(Object.prototype.hasOwnProperty.call(afterVars, foreign1), false);
            assert.equal(Object.prototype.hasOwnProperty.call(afterVars, foreign2), true);
            assert.equal(Object.prototype.hasOwnProperty.call(afterVars, stem), true);
            assert.deepEqual(afterVars.tmn_state, { gold: t * 10, note: 'Giữ nguyên TMN' });
            assert.equal(afterRaw.slice(nl + 1), tailRaw, 'Lines 1..EOF must be 100% byte-identical');

            // Remove file & backup before next trial to keep scan isolated
            fs.unlinkSync(filePath);
            fs.unlinkSync(cleanRes.backupPath);
        }
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// Property 30 (v8.0.0 A6): 50-chat Structural Sharing Interning Lossless & Cloneable
// ---------------------------------------------------------------------------
test('P30 [v8.0.0 A6 Variables Interning]: 50 random chats intern >50% duplicates, stay JSON-identical & cloneable', async () => {
    const { internChatVariables } = await import('../templates/st-v8-vars-intern.js');
    const rng = createRng(0xA6127E42);

    for (let t = 0; t < 50; t++) {
        const heavyA = { hp: 100 + t, inventory: Array.from({ length: 40 }, (_, k) => `item_${k}_${'x'.repeat(18)}`) };
        const heavyB = { map: Array.from({ length: 35 }, (_, k) => ({ x: k, y: k * 2, label: `node_${'y'.repeat(16)}` })) };

        const chatData = [
            { chat_metadata: { variables: { headerKeep: structuredClone(heavyA) } } },
            { name: 'Greeting', is_user: false, mes: 'Hi', variables: [{ staticA: structuredClone(heavyA) }] },
        ];
        for (let m = 2; m < 30; m++) {
            chatData.push({
                name: m % 2 === 0 ? 'U' : 'C',
                is_user: m % 2 === 0,
                mes: `msg_${m}`,
                variables: [
                    {
                        staticA: structuredClone(heavyA),
                        staticB: structuredClone(heavyB),
                        turnUnique: randInt(rng, 1, 999999),
                    },
                ],
            });
        }

        const beforeJson = JSON.stringify(chatData);
        const tailRefBefore = chatData[chatData.length - 1].variables[0].staticA;
        const greetingRefBefore = chatData[1].variables[0].staticA;

        const noopStats = internChatVariables(chatData, { keepMutableTail: 5, minSubtreeChars: 512 });
        assert.equal(noopStats.internedKeys, 0, 'Default opt-in mode must never alias/mutate chat variable refs');

        const stats = internChatVariables(chatData, { keepMutableTail: 5, minSubtreeChars: 512, forceEnable: true });
        assert.ok(stats.internedKeys >= 40, `Expected >=40 interned keys, got ${stats.internedKeys}`);
        assert.equal(chatData[1].variables[0].staticA, greetingRefBefore, 'Greeting #1 must remain untouched');
        assert.equal(chatData[chatData.length - 1].variables[0].staticA, tailRefBefore, 'Mutable tail must remain untouched');
        assert.equal(JSON.stringify(chatData), beforeJson, 'Serialized JSON must be 100% byte-identical');
        assert.deepEqual(structuredClone(chatData), JSON.parse(beforeJson), 'structuredClone must succeed natively');
    }
});

// ---------------------------------------------------------------------------
// Property 32 (v8.0.0 B3): Chat Prewarm Route Traversal Guard & Warm Cache Trigger
// ---------------------------------------------------------------------------
test('P32 [v8.0.0 B3 Prewarm]: blocks traversal, skips missing/oversized files & invokes getChatJsonBufCached', async () => {
    const os = await import('node:os');
    const { registerV8ChatDeltaRoute } = await import('../templates/st-v8-storage-engine.js');
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p32-b3-'));
    try {
        const chatsRoot = path.join(tmpRoot, 'chats');
        const cardDir = path.join(chatsRoot, 'TestCard');
        fs.mkdirSync(cardDir, { recursive: true });
        const chatFile = path.join(cardDir, 'run1.jsonl');
        fs.writeFileSync(chatFile, '{"user_name":"U"}\n{"mes":"Hi"}\n', 'utf8');

        const handlers = new Map();
        const mockRouter = { post: (route, fn) => handlers.set(route, fn) };
        const prewarmedPaths = [];
        registerV8ChatDeltaRoute(mockRouter, {
            sanitize: (s) => s.replace(/[^a-zA-Z0-9_.-]/g, '_'),
            isPathUnderParent: (parent, child) => path.resolve(child).startsWith(path.resolve(parent) + path.sep),
            getChatJsonBufCached: (fp) => prewarmedPaths.push(fp),
        });
        const prewarmHandler = handlers.get('/st-v8-prewarm');
        assert.equal(typeof prewarmHandler, 'function');

        const invoke = async (body) => {
            let statusCode = 200;
            let jsonOut = null;
            const res = {
                status(c) { statusCode = c; return this; },
                sendStatus(c) { statusCode = c; return this; },
                json(j) { jsonOut = j; return this; },
            };
            await prewarmHandler({
                body,
                user: { profile: { handle: 'u' }, directories: { chats: chatsRoot } },
            }, res);
            return { statusCode, jsonOut };
        };

        const bad = await invoke({ avatar_url: '../evil.png', file_name: 'run1' });
        assert.equal(bad.statusCode, 400);

        const miss = await invoke({ avatar_url: 'TestCard.png', file_name: 'nope' });
        assert.equal(miss.statusCode, 200);
        assert.equal(miss.jsonOut.prewarmed, false);

        const ok = await invoke({ avatar_url: 'TestCard.png', file_name: 'run1' });
        assert.equal(ok.statusCode, 200);
        assert.equal(ok.jsonOut.prewarmed, true);
        assert.deepEqual(prewarmedPaths, [chatFile]);
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// Property 34 (v9.0.0 S1-v9 & B7 Upgrade): 30-trial Cross-Chat TMN Firewall & Spaced Timestamp Scanner
// ---------------------------------------------------------------------------
test('P34 [v9.0.0 S1-v9 & B7]: strips foreign TMN/spaced-ts/undefined keys, quarantines copy & preserves current chat', async () => {
    const os = await import('node:os');
    const { sanitizeChatHeaderVariables } = await import('../templates/st-v9-var-firewall.js');
    const { scanForeignChatMetadata } = await import('../modules/chat-cleaner.mjs');
    const rng = createRng(0x51F14E11);
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p34-s1v9-'));

    try {
        fs.writeFileSync(path.join(tmpRoot, 'server.js'), '// stub\n');
        fs.writeFileSync(path.join(tmpRoot, 'config.yaml'), 'dataRoot: ./data\n');
        const chatsDir = path.join(tmpRoot, 'data', 'default-user', 'chats', 'FirewallCard');
        const qDir = path.join(tmpRoot, 'quarantine');
        fs.mkdirSync(chatsDir, { recursive: true });

        for (let t = 0; t < 30; t++) {
            const stem = `2026-7-11 @12h 13m ${String(t).padStart(2, '0')}s 200ms`;
            const spacedForeign = `2026-6-29 @00h 10m ${String(t).padStart(2, '0')}s 687ms`;
            const tmnPayload = (tag) => ({
                chatId: tag,
                capturedContents: { msg: tag.repeat(30) },
                dreamtalkHistory: [{ txt: tag, n: t }],
                dynamicProfiles: {},
            });
            const header = {
                chat_metadata: {
                    integrity: `int-${t}`,
                    variables: {
                        [stem]: tmnPayload('CURRENT'),
                        [spacedForeign]: tmnPayload('FOREIGN_SPACED'),
                        undefined: tmnPayload('FOREIGN_UNDEF'),
                        stat_data: { hp: 99, normalVar: 'keep' },
                    },
                },
            };

            if (t === 0) {
                const fp = path.join(chatsDir, `${stem}.jsonl`);
                const bigHeader = {
                    chat_metadata: {
                        variables: {
                            [stem]: tmnPayload('CUR_' + 'x'.repeat(2000)),
                            [spacedForeign]: tmnPayload('F1_' + 'a'.repeat(2500)),
                            undefined: tmnPayload('F2_' + 'b'.repeat(2500)),
                        },
                    },
                };
                fs.writeFileSync(fp, `${JSON.stringify(bigHeader)}\n{"mes":"hi"}\n`, 'utf8');
                const scan = await scanForeignChatMetadata(tmpRoot, 'default-user', { minFileBytes: 1024, minKeyBytes: 1024 });
                assert.equal(scan.ok, true);
                const found = scan.affectedFiles.find(f => f.filePath === fp);
                assert.ok(found, 'Upgraded B7 scanner must detect spaced-date & undefined TMN bloat');
                const fKeys = new Set(found.foreignKeys.map(k => k.key));
                assert.equal(fKeys.has(spacedForeign), true);
                assert.equal(fKeys.has('undefined'), true);
                assert.equal(fKeys.has(stem), false, 'Current chat stem must never be flagged');
                fs.unlinkSync(fp);
            }

            if (t === 0) {
                const defaultNoop = sanitizeChatHeaderVariables(header, stem, { quarantineDir: qDir });
                assert.equal(defaultNoop.strippedKeys.length, 0, 'Default opt-in mode must leave chat_metadata.variables untouched');
            }
            const res = sanitizeChatHeaderVariables(header, stem, { quarantineDir: qDir, forceEnable: true });
            assert.equal(res.strippedKeys.length, 2);
            assert.equal(Object.prototype.hasOwnProperty.call(header.chat_metadata.variables, spacedForeign), false);
            assert.equal(Object.prototype.hasOwnProperty.call(header.chat_metadata.variables, 'undefined'), false);
            assert.equal(header.chat_metadata.variables[stem].chatId, 'CURRENT');
            assert.deepEqual(header.chat_metadata.variables.stat_data, { hp: 99, normalVar: 'keep' });
            assert.ok(fs.readdirSync(qDir).length >= 1, 'Quarantine backup must be persisted');
        }
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// Property 44 (v9.0.0 A5-v9): Async JSONL->JSON Array + LAN Zstd Lossless Round-Trip
// ---------------------------------------------------------------------------
test('P44 [v9.0.0 A5-v9 Async Prewarm & LAN Zstd]: yields cleanly across slices & round-trips Zstd', async () => {
    const zlib = await import('node:zlib');
    const os = await import('node:os');
    const {
        jsonlBufToJsonArrayBufAsync,
        createAsyncChatPrewarmerAndLanZstd,
    } = await import('../templates/st-v9-chat-async-prewarm.js');

    const lines = Array.from({ length: 120 }, (_, i) => JSON.stringify({
        id: i,
        name: i % 2 === 0 ? 'User' : 'Nhân Vật 🌟',
        mes: `Dòng hội thoại #${i}: Tiếng Việt đầy đủ dấu & ${'x'.repeat(300)}`,
    }));
    const rawBuf = Buffer.from(lines.join('\n') + '\n', 'utf8');
    // Force multiple 8KB slices so setImmediate yields run
    const jsonBuf = await jsonlBufToJsonArrayBufAsync(rawBuf, 8192);
    const parsed = JSON.parse(jsonBuf.toString('utf8'));
    assert.equal(parsed.length, 120);
    assert.equal(parsed[119].mes, JSON.parse(lines[119]).mes);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p44-a5-'));
    try {
        const chatFile = path.join(tmpDir, 'chat.jsonl');
        fs.writeFileSync(chatFile, rawBuf);
        const st = fs.statSync(chatFile);
        const ram = new Map();
        const eng = createAsyncChatPrewarmerAndLanZstd({
            getCachedEntry: (p, s) => {
                const hit = ram.get(p);
                return hit && hit.mtimeMs === s.mtimeMs && hit.size === s.size ? hit : null;
            },
            putCachedEntry: (p, s, buf) => ram.set(p, { mtimeMs: s.mtimeMs, size: s.size, jsonBuf: buf }),
        });

        const pre1 = await eng.prewarmChatAsync(chatFile);
        assert.equal(pre1.prewarmed, true);
        assert.equal(pre1.cached, false);
        const pre2 = await eng.prewarmChatAsync(chatFile);
        assert.equal(pre2.cached, true);

        const zBuf = await eng.getOrBuildLanZstdBufAsync(chatFile, st.mtimeMs, st.size, ram.get(chatFile).jsonBuf);
        assert.ok(Buffer.isBuffer(zBuf) && zBuf.length < jsonBuf.length);
        assert.equal(zlib.zstdDecompressSync(zBuf).equals(ram.get(chatFile).jsonBuf), true);
        eng.invalidate(chatFile);
        assert.equal(eng.getStats().zstdEntries, 0);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// Property 56 (v9.0.8): Save Safety Shield, Lossless Saves & Backup Protection
// ---------------------------------------------------------------------------
test('P56 [v9.0.8 Save Safety & Backup Protection]: zero save mutation, strict integrity, 503 I/O error & undeletable safety backups', async () => {
    const { execFileSync } = await import('node:child_process');
    const { processChatDeltaSave } = await import('../templates/st-v8-storage-engine.js');
    const { tryDeltaSaveChat, recordFullChatSynced, invalidateDeltaChatState } = await import('../templates/st-v8-chat-io.js');
    const { applyOptimizations } = await import('../modules/patcher.mjs');
    const { scanSillyTavern } = await import('../modules/scanner.mjs');
    const { getSystemInfo } = await import('../modules/system-info.mjs');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p56-safety-'));
    const prevSqlitePath = process.env.ST_SQLITE_INDEX_PATH;
    process.env.ST_SQLITE_INDEX_PATH = path.join(tmpDir, 'test.sqlite');
    const { stSqliteStore } = await import('../templates/st-sqlite-store.js');
    const origFetch = globalThis.fetch;
    const prevOptIn = globalThis.__ST_V8_ENABLE_DELTA_SAVE__;
    try {
        // 1. processChatDeltaSave rejects missing integritySlug & hard-blocks destructive replace_tail (>=4KB)
        const chatPath = path.join(tmpDir, 'chat.jsonl');
        const backupDir = path.join(tmpDir, 'backups');
        fs.mkdirSync(backupDir, { recursive: true });
        const hdr = JSON.stringify({ chat_metadata: { integrity: 'slug-real-123' }, user_name: 'U', character_name: 'C' });
        const longText = 'SillyTavern save integrity test payload. '.repeat(35);
        const origMsgs = Array.from({ length: 5 }, (_, i) => JSON.stringify({ name: i % 2 ? 'U' : 'C', is_user: Boolean(i % 2), mes: `${i}:${longText}` }));
        const origRaw = [hdr, ...origMsgs].join('\n');
        fs.writeFileSync(chatPath, origRaw, 'utf8');
        const diskStat = fs.statSync(chatPath);
        assert.ok(diskStat.size >= 4096);

        let guardCalls = 0;
        const deps = {
            checkChatIntegrity: async (_fp, slug) => slug === 'slug-real-123',
            guardChatSizeDrop: () => { guardCalls++; },
            getBackupKey: (s) => s,
            generateTimestamp: () => '20261214-000001',
        };

        const missingSlugRes = await processChatDeltaSave({
            op: 'append',
            chatFilePath: chatPath,
            cardName: 'CardA',
            backupDirectory: backupDir,
            integritySlug: undefined,
            expectedSize: diskStat.size,
            expectedLines: 6,
            lines: [JSON.stringify({ name: 'C', is_user: false, mes: 'new' })],
        }, deps);
        assert.equal(missingSlugRes.status, 400);
        assert.equal(missingSlugRes.payload?.error, 'integrity');

        const wipeTailRes = await processChatDeltaSave({
            op: 'replace_tail',
            chatFilePath: chatPath,
            cardName: 'CardA',
            backupDirectory: backupDir,
            integritySlug: 'slug-real-123',
            expectedSize: diskStat.size,
            expectedLines: 6,
            fromLine: 1,
            lines: [JSON.stringify({ name: 'C', is_user: false, mes: '...' })],
        }, deps);
        assert.equal(wipeTailRes.status, 400);
        assert.equal(wipeTailRes.payload?.error, 'integrity');
        assert.equal(guardCalls, 1, 'guardChatSizeDrop must fire before blocking');
        assert.equal(fs.readFileSync(chatPath, 'utf8'), origRaw, 'Disk save must remain untouched after blocked wipe');

        // 2. tryDeltaSaveChat is OFF by default; when opted in, uses full metadata hash & aborts stat race
        invalidateDeltaChatState();
        delete globalThis.__ST_V8_ENABLE_DELTA_SAVE__;
        const meta = { integrity: 'slug-real-123', variables: { stat: { hp: 100 } } };
        const chatArr = [{ name: 'C', is_user: false, mes: 'hi' }];
        assert.deepEqual(await tryDeltaSaveChat({ avatarUrl: 'CardA.png', fileName: 'chat.jsonl', metadata: meta, trimmedChat: chatArr }), { handled: false });

        globalThis.__ST_V8_ENABLE_DELTA_SAVE__ = true;
        globalThis.fetch = async () => ({
            ok: true,
            json: async () => ({ ok: true, exists: true, diskSize: 1234, totalLines: 2 }),
        });
        await recordFullChatSynced({ avatarUrl: 'CardA.png', fileName: 'chat.jsonl', metadata: meta, trimmedChat: chatArr });
        // Same key count in metadata.variables, different inner value -> must NOT noop
        meta.variables.stat.hp = 50;
        const afterInnerEdit = await tryDeltaSaveChat({ avatarUrl: 'CardA.png', fileName: 'chat.jsonl', metadata: meta, trimmedChat: chatArr });
        assert.equal(afterInnerEdit.handled, false, 'Inner value change in variables must never noop');

        // Stat race: chat mutates during await fetch('/api/chats/st-v8-delta', stat) -> must invalidate instead of falsely marking synced
        invalidateDeltaChatState();
        const raceChat = [{ name: 'C', is_user: false, mes: 'before' }];
        globalThis.fetch = async () => {
            raceChat[0].mes = 'mutated-during-stat';
            return { ok: true, json: async () => ({ ok: true, exists: true, diskSize: 1234, totalLines: 2 }) };
        };
        await recordFullChatSynced({ avatarUrl: 'CardA.png', fileName: 'chat.jsonl', metadata: meta, trimmedChat: raceChat });
        const postRaceSave = await tryDeltaSaveChat({ avatarUrl: 'CardA.png', fileName: 'chat.jsonl', metadata: meta, trimmedChat: raceChat });
        assert.equal(postRaceSave.handled, false, 'State mutated mid-stat must not be treated as synced');

        // 3. guardChatSizeDrop creates _safety_protected/safety_chat_* AND chat_safety_* even for 6KB chats (>=4KB)
        const safeBkDir = path.join(tmpDir, 'user_backups');
        const guardOut = stSqliteStore.guardChatSizeDrop(chatPath, 'hdr\n{"mes":"..."}', [{}, { mes: '...' }], safeBkDir, 'card_a', '20261214-000002');
        assert.ok(guardOut && fs.existsSync(guardOut), 'Must create _safety_protected/safety_chat_*.jsonl');
        assert.equal(fs.existsSync(path.join(safeBkDir, 'chat_safety_card_a_20261214-000002.jsonl')), true);

        // 4. opt_prune_backups is permanently locked (Zero-Backup-Deletion Policy: 0 files deleted) & config_cache_backups preserves backup retention
        const stPruneRoot = path.join(tmpDir, 'st_prune');
        const bkRoot = path.join(stPruneRoot, 'data', 'default-user', 'backups');
        fs.mkdirSync(path.join(bkRoot, '_safety_protected'), { recursive: true });
        fs.writeFileSync(path.join(stPruneRoot, 'server.js'), '// st\n');
        fs.writeFileSync(path.join(stPruneRoot, 'package.json'), JSON.stringify({ version: '1.19.1' }));
        const origConfigYaml = [
            'performance:',
            '  memoryCacheCapacity: 512mb',
            '  lazyLoadCharacters: false',
            '  useDiskCache: false',
            'backups:',
            '  common:',
            '    numberOfBackups: 50',
            '  chat:',
            '    maxTotalBackups: -1',
            'thumbnails:',
            '  quality: 95',
            '',
        ].join('\n');
        fs.writeFileSync(path.join(stPruneRoot, 'config.yaml'), origConfigYaml);
        const setTs = (fp, ageSec) => {
            const d = new Date(Date.now() - ageSec * 1000);
            fs.utimesSync(fp, d, d);
        };
        for (let i = 0; i < 25; i++) {
            const sp = path.join(bkRoot, `settings_default-user_20261213-${String(i).padStart(6, '0')}.json`);
            fs.writeFileSync(sp, '{}');
            setTs(sp, 1000 + i);
            const cp = path.join(bkRoot, `chat_char${i % 5}_20261213-${String(i).padStart(6, '0')}.jsonl`);
            fs.writeFileSync(cp, '{"mes":"ok"}');
            setTs(cp, 2000 + i);
        }
        for (let i = 0; i < 3; i++) {
            const sf = path.join(bkRoot, `chat_safety_char0_20261213-00000${i}.jsonl`);
            fs.writeFileSync(sf, '{"mes":"protected"}');
            setTs(sf, 9000 + i);
        }
        for (let i = 0; i < 2; i++) {
            const pf = path.join(bkRoot, '_safety_protected', `safety_chat_char0_20261213-00000${i}.jsonl`);
            fs.writeFileSync(pf, '{"mes":"protected_dir"}');
        }

        const pruneRes = await applyOptimizations(stPruneRoot, 'default-user', ['opt_prune_backups', 'config_cache_backups'], {
            isAndroid: false,
            platform: 'win32',
            memoryCacheCapacity: '1gb',
            numberOfBackups: 15,
            maxTotalBackups: 100,
        });
        assert.equal(pruneRes.summary.failed, 0);
        assert.equal(pruneRes.results.find(r => r.id === 'opt_prune_backups')?.status, 'skipped');
        const remRoot = fs.readdirSync(bkRoot);
        assert.equal(remRoot.filter(n => n.startsWith('settings_')).length, 25);
        assert.equal(remRoot.filter(n => /^chat_(?!safety_)/.test(n)).length, 25);
        assert.equal(remRoot.filter(n => n.startsWith('chat_safety_')).length, 3);
        assert.equal(fs.readdirSync(path.join(bkRoot, '_safety_protected')).length, 2);
        const cfgAfter = fs.readFileSync(path.join(stPruneRoot, 'config.yaml'), 'utf8');
        assert.ok(cfgAfter.includes('numberOfBackups: 50'), 'config_cache_backups must NEVER lower numberOfBackups');
        assert.ok(cfgAfter.includes('maxTotalBackups: -1'), 'config_cache_backups must NEVER lower maxTotalBackups');

        // 5. Simulated v9.0.7 install upgrades cleanly to _stSaveSafetyShieldV908 with valid syntax and all fixes
        const stUpgradeRoot = path.join(tmpDir, 'st_upgrade');
        const wu = (rel, content) => {
            const p = path.join(stUpgradeRoot, rel);
            fs.mkdirSync(path.dirname(p), { recursive: true });
            fs.writeFileSync(p, content, 'utf8');
            return p;
        };
        wu('server.js', '// st\n');
        wu('package.json', JSON.stringify({ name: 'sillytavern', version: '1.19.1' }));
        const chatsPreV908 = [
            "import fs from 'node:fs';",
            "import readline from 'node:readline';",
            "import os from 'node:os';",
            "import zlib from 'node:zlib';",
            "import { getBackupKey, generateTimestamp, removeOldBackups, tryWriteFileSync, checkChatIntegrity, IntegrityMismatchError } from './util.js';",
            "const chatInfoRamCache = new Map();",
            "const hotChatJsonCache = new Map();",
            "// buf.indexOf(0x0A, pos)",
            "// caches.chats Math.round(budgetMB * 0.12) _stHasChatZstd _stJsonlFileToJsonArray _stChatBufSendV6 await _stScanLargeChatFile(pathToFile _stFastSearchV52 _stRecentParallelV52 _stFastRenameV52",
            "function invalidateChatRamCaches(chatFilePath) {}",
            "const _stChatWriteQueues = new Map();",
            "function _stWriteChatAtomic(filePath, jsonlData) {}",
            "function _stSendChatJsonBufFast(req, res, buf) {}",
            "function _stJsonlBufToJsonArrayBuf(rawBuf) { return Buffer.from('[]'); }",
            "function _stJsonlFileToJsonArray(p) { return '[]'; }",
            "function getChatJsonBufCached(p) { return Buffer.from('[]'); }",
            "function getChatJsonArrayCached(p) { return '[]'; }",
            "function _stStripMqznOnMsg(o) {}",
            "function _stCompactChatArrayInPlace(c) { c.pop(); }",
            "function _stNdjsonStripStream() {}",
            "async function _stStreamChatGetResponse(req, res, p) {",
            "    if (st.size > 450 * 1024 * 1024) {}",
            "    const _cachedChatBuf = getChatJsonBufCached(chatFilePath);",
            "    return await _stSendChatJsonBufFast(request, response, _cachedChatBuf, chatFilePath);",
            "}",
            "export async function getChatInfo() { const hasMatcher = (typeof matcher === 'function'); return {}; }",
            "async function trySaveChat(chatData, filePath, skipIntegrityCheck, handle, cardName, backupDirectory) {",
            "    const doIntegrityCheck = (checkIntegrity && !skipIntegrityCheck);",
            "    const chatIntegritySlug = doIntegrityCheck ? chatData?.[0]?.chat_metadata?.integrity : undefined;",
            "    if (chatIntegritySlug && !await checkChatIntegrity(filePath, chatIntegritySlug)) {",
            "        throw new Error('integrity');",
            "    }",
            "    await _stWriteChatAtomic(filePath, jsonlData);",
            "    if (jsonlData && jsonlData.length > 24 * 1024 * 1024) {",
            "        _stBackupLargeChatAsync(backupDirectory, cardName, filePath, 180000);",
            "    } else {",
            "        getBackupFunction(handle, cardName)(backupDirectory, cardName, jsonlData);",
            "    }",
            "}",
            "router.post('/st-import-large', () => {});",
            "router.post('/st-save-stream', async function (request, response) { return response.json({ ok: true }); });",
            "router.post('/get', async (request, response) => {",
            "    try {",
            "        return await _stStreamChatGetResponse(request, response, chatFilePath);",
            "    } catch (error) {",
            "        console.error(error);",
            "        return response.send({});",
            "    }",
            "});",
            "let _stProcessExiting = false;",
            "process.on('exit', () => {",
            "    _stProcessExiting = true;",
            "    for (const func of backupFunctions.values()) {",
            "        func.flush();",
            "    }",
            "});",
        ].join('\n');
        const scriptPreV908 = [
            "export async function selectCharacterById(id) {",
            "    if (selected_group || String(this_chid) !== String(id)) {",
            "        if (!is_send_press) {",
            "            setCharacterId(undefined);",
            "            setCharacterName('');",
            "            resetSelectedGroup();",
            "            await clearChat({ clearData: true });",
            "        }",
            "    }",
            "}",
            "let _stIsChatLoading = false;",
            "export async function getChat() {",
            "    _stIsChatLoading = true;",
            "    try {",
            "        // _stO1NdjsonRead",
            "        const data = [];",
            "        const _stPushLine = (rawLine) => {",
            "                const tr = rawLine.trim();",
            "                if (!tr) return;",
            "                const obj = JSON.parse(tr);",
            "                if (data.length >= 1 && obj && typeof obj === 'object') {",
            "                    if (obj.extra && typeof obj.extra === 'object' && 'mqzn_chat_data' in obj.extra) delete obj.extra.mqzn_chat_data;",
            "                    if ('mqzn_chat_data' in obj) delete obj.mqzn_chat_data;",
            "                    if (Array.isArray(obj.variables)) {",
            "                        for (let _vi = 0; _vi < obj.variables.length; _vi++) {",
            "                            const _vsl = obj.variables[_vi];",
            "                            if (_vsl && typeof _vsl === 'object' && 'mqzn_chat_data' in _vsl) delete _vsl.mqzn_chat_data;",
            "                        }",
            "                    }",
            "                }",
            "                data.push(obj);",
            "        };",
            "        if (!chat_metadata.integrity) {",
            "            chat_metadata.integrity = uuidv4();",
            "        }",
            "        await getChatResult();",
            "    } catch (error) {",
            "        // _stSafeGetChatGuard",
            "    } finally {",
            "        _stIsChatLoading = false;",
            "    }",
            "}",
            "export async function saveChat({ chatName, withMetadata, mesId, force = false, chatData = undefined } = {}) {",
            "    const trimmedChat = chat.slice();",
            "    // [ST-LagFix v7.0.0] _stChatLoadSaveGuardV7",
            "    if (!force && chatData === undefined && trimmedChat.length === 0 && (_stIsChatLoading || !chat_metadata?.integrity)) {",
            "        return;",
            "    }",
            "    try {",
            "        // [ST-LagFix v4.8.0] Client rolling compaction",
            "        const _stKeepRecent = 30;",
            "        for (let i = 0; i < trimmedChat.length; i++) {}",
            "        const _stSendStreamSave = async () => {",
            "            // _stStreamSaveScrollAwareV7 /api/chats/st-save-stream application/x-ndjson",
            "        };",
            "        let _stEstHeavy = trimmedChat.length >= 120;",
            "        let result;",
            "        if (_stEstHeavy) {",
            "            result = await _stSendStreamSave();",
            "        } else {",
            "            result = await _stSendStreamSave();",
            "        }",
            "",
            "        if (result.ok) { setTimeout(_stSnapChatSynced, 0); return; }",
            "    } catch (e) {}",
            "}",
            "// [ST-LagFix v6.1.0] _stSaveChatCoalesceV61",
            "let _stInChatChanged = false;",
            "export async function saveMetadata() { return await saveChatConditional(); }",
            "export async function saveChatConditional() { return await _stSaveChatConditionalCore(); }",
            "async function _stSaveChatConditionalCore() {}",
        ].join('\n');
        const cPath = wu('src/endpoints/chats.js', chatsPreV908);
        const sPath = wu('public/script.js', scriptPreV908);

        const sys = await getSystemInfo();
        const preUpgScan = await scanSillyTavern(stUpgradeRoot, sys, 'default-user');
        assert.equal(preUpgScan.checks.find(c => c.id === 'patch_chats_buffer')?.status, 'needs_patch');

        const upgRes = await applyOptimizations(stUpgradeRoot, 'default-user', ['patch_chats_buffer'], { isAndroid: false, platform: 'win32' });
        assert.equal(upgRes.results.find(r => r.id === 'patch_chats_buffer')?.status, 'applied', JSON.stringify(upgRes.results));
        execFileSync(process.execPath, ['--check', cPath]);
        execFileSync(process.execPath, ['--check', sPath]);

        const upgradedChats = fs.readFileSync(cPath, 'utf8');
        const upgradedScript = fs.readFileSync(sPath, 'utf8');
        assert.equal(upgradedChats.includes('_stSaveSafetyShieldV908'), true);
        assert.equal(upgradedChats.includes('function _stCompactChatArrayInPlace() {}'), true);
        assert.equal(upgradedChats.includes('if (doIntegrityCheck && !await _stCheckChatIntegritySafe(filePath, chatIntegritySlug))'), true);
        assert.equal(upgradedChats.includes("response.status(503).json({ error: 'Temporary chat read error' })"), true);
        assert.equal(upgradedChats.includes('_stFlushLargeChatBackupsSync();'), true);

        assert.equal(upgradedScript.includes('_stSaveSafetyShieldV908'), true);
        assert.equal(upgradedScript.includes('const _stKeepRecent = 30;'), false, 'Client compaction loop must be stripped');
        assert.equal(upgradedScript.includes("delete obj.extra.mqzn_chat_data"), false, 'Client NDJSON strip must be removed');
        assert.equal(upgradedScript.includes('_stApproxBytes >= 12 * 1024 * 1024'), true);
        assert.equal(upgradedScript.includes('_stMvuSaveEstV113'), true);
        assert.ok(upgradedScript.indexOf('await clearChat({ clearData: true });') < upgradedScript.indexOf('setCharacterId(undefined);'));
        assert.ok(upgradedScript.indexOf('_stIsChatLoading = false;\n        await getChatResult();') > 0);
        assert.equal(upgradedScript.includes("(typeof _stIsChatLoading !== 'undefined' && _stIsChatLoading)"), true);

        const postUpgScan = await scanSillyTavern(stUpgradeRoot, sys, 'default-user');
        assert.equal(postUpgScan.checks.find(c => c.id === 'patch_chats_buffer')?.status, 'already_applied');
    } finally {
        globalThis.fetch = origFetch;
        if (prevOptIn === undefined) delete globalThis.__ST_V8_ENABLE_DELTA_SAVE__;
        else globalThis.__ST_V8_ENABLE_DELTA_SAVE__ = prevOptIn;
        if (prevSqlitePath === undefined) delete process.env.ST_SQLITE_INDEX_PATH;
        else process.env.ST_SQLITE_INDEX_PATH = prevSqlitePath;
        try { stSqliteStore?.db?.close?.(); } catch {}
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// Property 72 (v9.1.1): ChatCleaner Msg#0 Vars Estimation Accuracy & Async Raw Import
// ---------------------------------------------------------------------------
test('P72 [v9.1.1 ChatCleaner Msg#0 & Async Import]: inspectChatJsonl accounts for preserved Msg#0 variables across >keep chats & raw import works async', async () => {
    const { inspectChatJsonl, cleanChatJsonl, importChatLocal } = await import('../modules/chat-cleaner.mjs');
    await withMockStSandbox({ prefix: 'st-p72-cleaner-' }, async (sb) => {
        const msg0VarsPayload = 'msg0_stat_'.repeat(3000); // ~30 KB on Msg #0 (lineIdx === 1)
        const lines = [JSON.stringify({ chat_metadata: { note: 'header' } })];
        for (let i = 0; i < 25; i++) {
            lines.push(JSON.stringify({
                name: 'Hero',
                is_user: false,
                mes: `Message #${i}`,
                variables: i === 0 ? [{ stat_data: msg0VarsPayload }] : [{ turnVar: `v${i}` }],
            }));
        }
        const chatPath = sb.write('source/big_msg0.jsonl', lines.join('\n') + '\n');

        const insp = await inspectChatJsonl(chatPath, { keepRecent: 20 });
        assert.equal(insp.ok, true);
        assert.equal(insp.totalMessages, 25);

        const outClean = path.join(sb.root, 'cleaned_msg0.jsonl');
        const cleaned = await cleanChatJsonl(chatPath, { mode: 'smart', keepRecent: 20, outputPath: outClean });
        assert.equal(cleaned.ok, true);

        const actualCleanBytes = fs.statSync(outClean).size;
        const estCleanBytes = insp.estimatedSmartMB * 1024 * 1024;
        // Estimation must NOT pretend Msg#0's ~30 KB vars are stripped; tolerance <= 12 KB
        assert.ok(Math.abs(actualCleanBytes - estCleanBytes) <= 12 * 1024, `Estimated ${estCleanBytes} vs actual ${actualCleanBytes}`);
        const cleanLines = fs.readFileSync(outClean, 'utf8').trim().split('\n');
        assert.equal(JSON.parse(cleanLines[1]).variables[0].stat_data, msg0VarsPayload);

        // Async raw import copies cleanly into target character chats folder
        sb.write('data/default-user/chats/Alice/existing.jsonl', `${JSON.stringify({ chat_metadata: {} })}\n`);
        const rawRes = await importChatLocal(chatPath, sb.root, 'default-user', 'Alice', { mode: 'raw' });
        assert.equal(rawRes.ok, true);
        assert.equal(rawRes.mode, 'raw');
        assert.equal(fs.existsSync(rawRes.destPath), true);
        assert.equal(fs.readFileSync(rawRes.destPath, 'utf8'), fs.readFileSync(chatPath, 'utf8'));
    });
});

// ---------------------------------------------------------------------------
// Property 85 (v10.1.0): Write-Queue Cleanup Never Leaks Unhandled Rejections
// ---------------------------------------------------------------------------
test('P85 [v10.1.0 Write-Queue Safety]: chat/preset/worldinfo write queues attach .catch() to .finally() cleanup and upgrade legacy uncaught queues', async () => {
    const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
    const filesToCheck = [
        'modules/patches/chats-buffer-server-patch.mjs',
        'modules/patches/ram-caches-and-tokens-patch.mjs',
        'modules/patches/worldinfo-server-patch.mjs',
        'templates/st-v8-storage-engine.js',
    ];
    for (const rel of filesToCheck) {
        const src = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
        // After replacing legacy string upgrade matchers, no live queue template literal or JS function may have bare next.finally(...delete...);
        const lines = src.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
            if (!/next\.finally\(/.test(lines[i])) continue;
            const chunk = lines.slice(i, i + 5).join('\n');
            if (/next\.finally\(\(\)\s*=>\s*\{[\s\S]*?(?:Queues|fileWriteQueues)\.delete\(/.test(chunk)) {
                assert.ok(
                    /\.catch\(\(\)\s*=>\s*\{\s*\}\)/.test(chunk) || /(?:old(?:UncaughtQueue|PresetQueue|WiQueue)Cleanup|!src\.includes)/.test(lines[i]),
                    `Uncaught queue .finally() in ${rel} around line ${i + 1}`,
                );
            }
        }
    }

    // Runtime verification: rejecting queue op produces ZERO unhandledRejection events and recovers for next op
    const rejections = [];
    const onUnhandled = (reason) => rejections.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
        const queues = new Map();
        const enqueue = (filePath, taskFn) => {
            const prev = queues.get(filePath) || Promise.resolve();
            const next = prev.catch(() => {}).then(taskFn);
            queues.set(filePath, next);
            next.finally(() => {
                if (queues.get(filePath) === next) queues.delete(filePath);
            }).catch(() => {});
            return next;
        };
        await assert.rejects(
            () => enqueue('k.jsonl', async () => { throw new Error('IntegrityMismatchError'); }),
            /IntegrityMismatchError/,
        );
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(rejections.length, 0, `Expected 0 unhandledRejection events, got ${rejections.length}`);
        const recovered = await enqueue('k.jsonl', async () => 'ok');
        assert.equal(recovered, 'ok');
        assert.equal(queues.size, 0);
    } finally {
        process.off('unhandledRejection', onUnhandled);
    }

    // Surgical upgrade verification on mocked chats.js / presets.js / worldinfo.js
    const { patchChatsBufferServer } = await import('../modules/patches/chats-buffer-server-patch.mjs');
    const { patchChatsBufferClient } = await import('../modules/patches/chats-buffer-client-patch.mjs');
    const { applyOpenAiPresetsLazyPatch } = await import('../modules/patches/ram-caches-and-tokens-patch.mjs');
    const { patchWorldInfoServer } = await import('../modules/patches/worldinfo-server-patch.mjs');
    await withMockStSandbox({ prefix: 'st-p85-queue-' }, async (sb) => {
        const chatsOld = [
            "import fs from 'node:fs';",
            "export const router = express.Router();",
            "// buf.indexOf(0x0A, pos)",
            "// const chatInfoRamCache = new Map() const hotChatJsonCache = new Map()",
            "// caches.chats Math.round(budgetMB * 0.12) _stHasChatZstd _stJsonlFileToJsonArray _stStripMqznOnMsg",
            "// router.post('/st-import-large' router.post('/st-save-stream' _stScanLargeChatFile _stStreamChatGetResponse _stCompactChatArrayInPlace _stNdjsonStripStream",
            "// await _stScanLargeChatFile(pathToFile _stWriteChatAtomic _stFastSearchV52 _stRecentParallelV52 _stFastRenameV52",
            "// _stChatBufSendV6 getChatJsonBufCached _stSaveSafetyShieldV908 _stSaveSafetyShieldV909 _stReadIoStrictV909",
            "const _stChatWriteQueues = new Map();",
            "function _stEnqueueChatFileOp(filePath, taskFn) {",
            "    const prev = _stChatWriteQueues.get(filePath) || Promise.resolve();",
            "    const next = prev.catch(() => {}).then(taskFn);",
            "    _stChatWriteQueues.set(filePath, next);",
            "    next.finally(() => {",
            "        if (_stChatWriteQueues.get(filePath) === next) _stChatWriteQueues.delete(filePath);",
            "    });",
            "    return next;",
            "}",
            "    _stGuardDestructiveChatSave({",
            "        force: false,",
            "    });",
            "const scriptKeep = 'stub';",
        ].join('\n');
        const scriptStub = [
            "export async function saveChat() {",
            "    // application/x-ndjson /api/chats/st-save-stream _stSafeGetChatGuard _stO1NdjsonRead _stSaveChatCoalesceV61",
            "    // setTimeout(_stSnapChatSynced, 0) _stStreamSaveScrollAwareV7 _stChatLoadSaveGuardV7 _stSaveSafetyShieldV908 _stSaveSafetyShieldV909",
            "}",
        ].join('\n');
        const presetsOld = [
            "export const router = express.Router();",
            "// router.post('/st-get-openai' caches.presets Math.round(mb * 0.04) _stAsyncPresetSaveV52 _stPresetBufSendV6",
            "const _stPresetWriteQueues = new Map();",
            "function _stWritePresetAtomic(fullpath, jsonStr) {",
            "    const prev = _stPresetWriteQueues.get(fullpath) || Promise.resolve();",
            "    const next = prev.catch(() => {}).then(async () => {});",
            "    _stPresetWriteQueues.set(fullpath, next);",
            "    next.finally(() => {",
            "        if (_stPresetWriteQueues.get(fullpath) === next) _stPresetWriteQueues.delete(fullpath);",
            "    });",
            "    return next;",
            "}",
        ].join('\n');
        const wiOld = [
            "export const router = express.Router();",
            "// router.post('/names' ../st-server-ram-core.js router.post('/server-ram' router.post('/edit-entry' characterFilter_schema_migration _stWiParsedCache __ST_INVALIDATE_SETTINGS_RESP_CACHE__",
            "const _stWiWriteQueues = new Map();",
            "function _stWriteWorldInfoAtomic(pathToFile, jsonText, bookObj) {",
            "    const prev = _stWiWriteQueues.get(pathToFile) || Promise.resolve();",
            "    const next = prev.catch(() => {}).then(async () => {});",
            "    _stWiWriteQueues.set(pathToFile, next);",
            "    next.finally(() => {",
            "        if (_stWiWriteQueues.get(pathToFile) === next) _stWiWriteQueues.delete(pathToFile);",
            "    });",
            "    return next;",
            "}",
        ].join('\n');

        const cPath = sb.write('src/endpoints/chats.js', chatsOld);
        sb.write('public/script.js', scriptStub);
        const pPath = sb.write('src/endpoints/presets.js', presetsOld);
        sb.write('public/scripts/openai.js', '// _stLazyOaiPresetsV53\n');
        const wPath = sb.write('src/endpoints/worldinfo.js', wiOld);
        sb.write('public/scripts/world-info.js', '// dummy\n');

        const ctx = {
            stPath: sb.root,
            selected: new Set(['patch_chats_buffer', 'patch_openai_presets_lazy', 'patch_worldinfo_perf']),
            backup: { backupFile: () => {}, recordCreated: () => {}, restoreSingleFile: () => {} },
            results: [],
            incompatibleFiles: [],
        };
        await patchChatsBufferServer(ctx);
        await patchChatsBufferClient(ctx);
        await applyOpenAiPresetsLazyPatch(ctx);
        await patchWorldInfoServer(ctx);

        assert.equal(fs.readFileSync(cPath, 'utf8').includes('}).catch(() => {});'), true);
        assert.equal(fs.readFileSync(pPath, 'utf8').includes('}).catch(() => {});'), true);
        assert.equal(fs.readFileSync(wPath, 'utf8').includes('}).catch(() => {});'), true);
        execFileSync(process.execPath, ['--check', cPath]);
        execFileSync(process.execPath, ['--check', pPath]);
        execFileSync(process.execPath, ['--check', wPath]);
    });
});

// ---------------------------------------------------------------------------
// Property 121 (v11.3.1): Chat Integrity False-Positive & Concurrency Elimination
// ---------------------------------------------------------------------------
test('P121 [v11.3.1 Chat Integrity Race Fix]: serialized integrity+write, >300KB Line 0, tainted delete-all, missing-slug heal & client snapshot/queue', async () => {
    const { patchChatsBufferServer } = await import('../modules/patches/chats-buffer-server-patch.mjs');
    const { patchChatsBufferClient } = await import('../modules/patches/chats-buffer-client-patch.mjs');
    const { applyServerMiscPatch } = await import('../modules/patches/server-misc-patch.mjs');
    const { inspectCorePatches } = await import('../modules/core-patch-inspector.mjs');

    await withMockStSandbox({ prefix: 'st-p121-integrity-' }, async (sb) => {
        // 1. Patch realistic chats.js + script.js + util.js (from vanilla baseline if present, else realistic stock template)
        const fxChats = resolveVanillaFixture('src/endpoints/chats.js');
        const fxScript = resolveVanillaFixture('public/script.js');
        const fxUtil = resolveVanillaFixture('src/util.js');
        assert.ok(fxChats && fxScript && fxUtil, 'Missing chats.js/script.js/util.js fixtures for P121');

        const cPath = sb.write('src/endpoints/chats.js', fs.readFileSync(fxChats.path, 'utf8'));
        const sPath = sb.write('public/script.js', fs.readFileSync(fxScript.path, 'utf8'));
        const uPath = sb.write('src/util.js', fs.readFileSync(fxUtil.path, 'utf8'));

        {
            const ctx = {
                stPath: sb.root,
                selected: new Set(['patch_chats_buffer', 'patch_server_misc']),
                backup: { backupFile: () => {}, recordCreated: () => {}, restoreSingleFile: () => {} },
                results: [],
                incompatibleFiles: [],
            };
            await patchChatsBufferServer(ctx);
            await patchChatsBufferClient(ctx);
            await applyServerMiscPatch(ctx);

            execFileSync(process.execPath, ['--check', cPath]);
            execFileSync(process.execPath, ['--check', sPath]);
            execFileSync(process.execPath, ['--check', uPath]);

            const chatsPatched = fs.readFileSync(cPath, 'utf8');
            const scriptPatched = fs.readFileSync(sPath, 'utf8');
            const utilPatched = fs.readFileSync(uPath, 'utf8');

            // Verify server markers & queue serialization
            assert.equal(chatsPatched.includes('_stIntegrityRaceFixV1131'), true);
            assert.equal(chatsPatched.includes('async function _stWriteChatAtomicDirect('), true);
            assert.equal(chatsPatched.includes('function _stTryHealMissingIntegritySlug('), true);
            assert.equal(chatsPatched.includes('const _pendingWrite = _stChatWriteQueues.get(chatFilePath);'), true);
            assert.equal(chatsPatched.includes('let abortedIntegrity = false;'), false, 'Unqueued pre-check must be removed from /st-save-stream');
            assert.equal(chatsPatched.includes('await _stWriteChatAtomicDirect(filePath, _stFinalJsonl);'), true);

            // Verify client snapshot, queue, clearChat guard, and doNewChat backup-before-clear
            assert.equal(scriptPatched.includes('_stSaveIntegrityGuardV1131'), true);
            assert.equal(scriptPatched.includes('const _stSnapAvatar = String(_stSnapChar?.avatar || \'\');'), true);
            assert.equal(scriptPatched.includes('_stEnqueueClientChatSave(_stSaveQueueKey,'), true);
            assert.equal(scriptPatched.includes('avatar_url: String(characters[this_chid].avatar'), false);
            assert.equal(scriptPatched.includes('                    ch_name: characters[this_chid].name,'), false);
            assert.equal(scriptPatched.includes('if (deleteCurrentChat && chat.length > 0) {'), true);
            assert.equal(scriptPatched.includes('_stIsClearingChat = true;'), true);

            // Verify util.js readFirstLine (ST <=1.19 patched sync retry OR ST 1.20+ native async readFirstLine)
            const hasLegacyUtil = utilPatched.includes('_stSyncFirstLineV1131') && utilPatched.includes('export function readFirstLine(filePath)');
            const hasNativeV120Util = utilPatched.includes('export async function readFirstLine(filePath)');
            assert.equal(hasLegacyUtil || hasNativeV120Util, true);

            // Verify inspectCorePatches reports already_applied (zero false needs_patch)
            const insp = inspectCorePatches(sb.root, false, 'win32');
            assert.equal(insp.chatsStatus, 'already_applied', 'chatsStatus must be already_applied after v11.3.1 patch');

            // 2. Execute extracted server helpers in VM against real files (>300KB Line 0, tainted delete-all, wipe block, missing-slug heal)
            const helpersStart = chatsPatched.indexOf('const _stSaveSafetyShieldV908 = true;');
            const helpersEnd = chatsPatched.indexOf('const _stLargeBackupLastAt = new Map();', helpersStart);
            assert.ok(helpersStart > 0 && helpersEnd > helpersStart);
            const helperCode = chatsPatched.slice(helpersStart, helpersEnd);
            class IntegrityMismatchError extends Error {}
            const sandbox = {
                fs,
                path,
                Buffer,
                process,
                Date,
                Math,
                console: { warn: () => {}, error: () => {}, log: () => {} },
                setTimeout,
                IntegrityMismatchError,
                getBackupKey: (s) => s,
                generateTimestamp: () => '20261217-120000',
                stSqliteStore: undefined,
                globalThis: {},
            };
            vm.runInNewContext(`${helperCode}\nthis.exported = { _stInspectDiskChatHead, _stTryHealMissingIntegritySlug, _stGuardDestructiveChatSave, _stWriteChatAtomic, _stEnqueueChatFileOp, _stWriteChatAtomicDirect };`, sandbox);
            const { _stInspectDiskChatHead, _stTryHealMissingIntegritySlug, _stGuardDestructiveChatSave, _stWriteChatAtomic } = sandbox.exported;

            const bigFile = path.join(sb.root, 'big_meta_chat.jsonl');
            const bkDir = path.join(sb.root, 'backups');
            fs.mkdirSync(bkDir, { recursive: true });
            const hugeHeader = {
                user_name: 'U',
                character_name: 'Hero',
                chat_metadata: { integrity: 'uuid-big-350kb', variables: { blob: 'X'.repeat(350 * 1024) } },
            };
            const firstMsg = { name: 'Hero', is_user: false, mes: 'Greeting', send_date: '2026-12-17 10:00' };
            const rows = [
                JSON.stringify(hugeHeader),
                JSON.stringify(firstMsg),
                JSON.stringify({ name: 'U', is_user: true, mes: 'Hi 1' }),
                JSON.stringify({ name: 'Hero', is_user: false, mes: 'Reply 2' }),
                JSON.stringify({ name: 'U', is_user: true, mes: 'Hi 3' }),
            ];
            fs.writeFileSync(bigFile, rows.join('\n'), 'utf8');

            // 2a. >350 KB Line 0 must NOT truncate at 256 KB
            const head = _stInspectDiskChatHead(bigFile);
            assert.equal(head.integrity, 'uuid-big-350kb');
            assert.equal(head.firstSendDate, '2026-12-17 10:00');
            assert.equal(head.lineCount, 5);

            // 2b. Missing-slug non-destructive extension save with matching firstSendDate auto-heals
            const extHdr = { user_name: 'U', character_name: 'Hero', chat_metadata: {} };
            const healedSlug = _stTryHealMissingIntegritySlug(bigFile, extHdr, 5, firstMsg);
            assert.equal(healedSlug, 'uuid-big-350kb');
            assert.equal(extHdr.chat_metadata.integrity, 'uuid-big-350kb');

            // 2c. Missing-slug wrong chat (mismatched send_date) or shrunk chat MUST NOT heal
            assert.equal(_stTryHealMissingIntegritySlug(bigFile, { chat_metadata: {} }, 5, { name: 'Hero', mes: 'Other', send_date: 'wrong' }), null);
            assert.equal(_stTryHealMissingIntegritySlug(bigFile, { chat_metadata: {} }, 2, firstMsg), null);

            // 2d. Un-tainted 0-msg wipe MUST throw IntegrityMismatchError AND create _safety_protected backup
            assert.throws(() => _stGuardDestructiveChatSave({
                filePath: bigFile,
                newLines: 1,
                newFirstMsg: null,
                newBytes: 120,
                force: false,
                backupDirectory: bkDir,
                cardName: 'Hero',
                chatData: [{ chat_metadata: { integrity: 'uuid-big-350kb' } }],
                jsonlData: '',
                headerObj: { chat_metadata: { integrity: 'uuid-big-350kb' } },
            }), IntegrityMismatchError);
            assert.ok(fs.readdirSync(path.join(bkDir, '_safety_protected')).length >= 1);

            // 2e. Tainted 0-msg user delete-all with matching integrity MUST be allowed cleanly
            assert.doesNotThrow(() => _stGuardDestructiveChatSave({
                filePath: bigFile,
                newLines: 1,
                newFirstMsg: null,
                newBytes: 120,
                force: false,
                backupDirectory: bkDir,
                cardName: 'Hero',
                chatData: [{ chat_metadata: { integrity: 'uuid-big-350kb', tainted: true } }],
                jsonlData: '',
                headerObj: { chat_metadata: { integrity: 'uuid-big-350kb', tainted: true } },
            }));

            // 2f. 12 concurrent _stWriteChatAtomic writes on the same file serialize with 0 errors
            await Promise.all(Array.from({ length: 12 }, (_, idx) => _stWriteChatAtomic(
                bigFile,
                [JSON.stringify(hugeHeader), JSON.stringify({ ...firstMsg, mes: `Turn ${idx}` })].join('\n'),
            )));
            const finalLines = fs.readFileSync(bigFile, 'utf8').trim().split('\n');
            assert.equal(finalLines.length, 2);
            assert.equal(JSON.parse(finalLines[1]).mes, 'Turn 11');
        }
    });
});

test('D3a: inspectChatJsonl matches keepLine0Tmn estimate, scan-checklist reads fileMB and counts patched card COT', async () => {
    const { inspectChatJsonl, cleanChatJsonl } = await import('../modules/chat-cleaner.mjs');
    const { synthesizeScanChecklist } = await import('../modules/scan-checklist.mjs');

    await withMockStSandbox({ prefix: 'st-d3a-' }, async (sb) => {
        const line0Blob = 'T'.repeat(500 * 1024);
        const msgBlob = 'M'.repeat(200 * 1024);
        const chatPath = sb.write('data/default-user/chats/Hero/chat.jsonl', [
            JSON.stringify({ chat_metadata: { variables: { mqzn_chat_data: line0Blob } } }),
            JSON.stringify({ name: 'Hero', mes: 'hi', variables: [{ mqzn_chat_data: msgBlob }] }),
            JSON.stringify({ name: 'User', mes: 'hello' }),
        ].join('\n'));

        const inspKeep = await inspectChatJsonl(chatPath, { keepLine0Tmn: true });
        const inspDrop = await inspectChatJsonl(chatPath, { keepLine0Tmn: false });
        assert.equal(inspKeep.ok, true);
        assert.equal(inspKeep.keepLine0Tmn, true);
        assert.equal(inspDrop.keepLine0Tmn, false);
        assert.ok(inspKeep.breakdown.line0MqznMB >= 0.45);
        assert.ok(inspKeep.estimatedSmartMB > inspDrop.estimatedSmartMB + 0.35);

        const cleanKeep = await cleanChatJsonl(chatPath, { mode: 'smart', keepLine0Tmn: true });
        assert.equal(cleanKeep.ok, true);
        assert.ok(Math.abs(inspKeep.estimatedSmartMB - cleanKeep.afterMB) < 0.05);

        const cleanDrop = await cleanChatJsonl(chatPath, { mode: 'smart', keepLine0Tmn: false });
        assert.equal(cleanDrop.ok, true);
        assert.ok(Math.abs(inspDrop.estimatedSmartMB - cleanDrop.afterMB) < 0.05);
    });

    const checklist = synthesizeScanChecklist({
        sysInfo: { platform: 'win32', isAndroid: false, node: { hasNativeCrc32: true, hasNativeZstd: true }, bun: { installed: false } },
        isAndroid: false,
        isMac: false,
        platform: 'win32',
        stVersion: '1.20.1',
        config: { memoryCacheCapacity: '1gb', lazyLoadCharacters: true, useDiskCache: true, thumbnailQuality: 95, maxUploadFileSizeMb: 500 },
        settingsStats: { sizeMB: 1, orphanTempFiles: [], bloatedDisabledScripts: [], bloatedDisabledMB: 0, cotRedosCount: 0, cotPatchedCount: 0, fastUiMode: true, reducedMotion: true, noShadows: true, blurStrength: 0, renderDepth: 3, ejsPresent: false },
        presetsStats: { totalFiles: 0, totalMB: 0, bloatedPresets: [], bloatedTotalMB: 0, cotRedosPresets: [], cotPatchedPresets: 0 },
        worldsStats: { totalFiles: 0, scriptBoundWorlds: 0, bloatedWorlds: [], bloatedTotalMB: 0, cotRedosWorlds: [], cotPatchedWorlds: 0 },
        cardStats: { cardCount: 1, cotRedosCards: [], cotPatchedCards: 1, duplicateCardScripts: [] },
        duplicateExtensions: [],
        charCacheStats: { count: 0, totalMB: 0 },
        backupsStats: { count: 0, totalMB: 0 },
        recommendations: { memoryCacheCapacity: '1gb', ultraLiteCache: '128mb', uvThreadpoolSize: 8, v8MaxOldSpaceMB: 4096, renderDepth: 3 },
        xray: { bloatedChats: [{ char: 'Hero', fileMB: 450 }] },
        core: {
            startFastFile: 'Start-Fast-Node.bat',
            startFastStatus: 'already_applied',
            mobileBoostStatus: 'already_applied',
            startBunFile: 'Start-Bun.bat',
            startBunStatus: 'already_applied',
            pngStatus: 'already_applied',
            wiStatus: 'already_applied',
            wiNeedsCollisionFix: false,
            qrStatus: 'already_applied',
            charsStatus: 'already_applied',
            pngWorkersStatus: 'already_applied',
            chatsStatus: 'already_applied',
            tokStatus: 'already_applied',
            ramCacheStatus: 'already_applied',
            ramCacheDetails: [],
            lazyOaiStatus: 'already_applied',
            lazyOaiDetails: [],
            macros2Status: 'not_applicable',
            macros2Details: [],
            frontendRenderStatus: 'already_applied',
            frontendRenderDetails: [],
            miscStatus: 'already_applied',
            miscDetails: [],
            sqliteStatus: 'already_applied',
            sqliteDetails: [],
            wave1Status: 'already_applied',
            wave1Details: [],
            wave2Status: 'already_applied',
            wave2Details: [],
            wave3Status: 'already_applied',
            wave3Details: [],
            wave4Status: 'already_applied',
            wave4Details: [],
            wave91Status: 'already_applied',
            wave91Details: [],
            wave92Status: 'already_applied',
            wave92Details: [],
            wave93Status: 'already_applied',
            wave93Details: [],
            v10PluginStatus: 'already_applied',
            v10PluginDetails: [],
            extHookStatus: 'already_applied',
            extHookDetails: [],
            hasPipelineProfiler: false,
        },
    });
    assert.equal(checklist.checks.find((c) => c.id === 'cot_redos_fix')?.status, 'already_applied');
    assert.ok(checklist.checks.some((c) => c.id === 'info_st120_large_upload_limit'));
});

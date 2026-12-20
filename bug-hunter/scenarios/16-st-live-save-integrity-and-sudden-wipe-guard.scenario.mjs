import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MINIMAL_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

export default {
    id: '16-st-live-save-integrity-and-sudden-wipe-guard',
    title: 'Lưu chat, chặn ghi đè 0 tin / "..." & tạo backup _safety_protected + Settings Delta trên ST sống',
    group: 'save-lag',
    requiresRealSt: true,
    requiresLiveServer: true,
    timeoutMs: 35000,
    async run(ctx) {
        const { assert, repoRoot, getLiveServer } = ctx;
        const srv = await getLiveServer();
        if (!srv) ctx.skip('Server sống đang tắt');

        const { writeCardJsonToPng } = await import(
            pathToFileURL(path.join(repoRoot, 'modules/png-utils.mjs')).href
        );

        // Create a dedicated temporary character on the isolated sandbox for save-wipe testing
        const charBase = `BH_SaveHero_${Date.now()}`;
        const cardPng = writeCardJsonToPng(
            Buffer.from(MINIMAL_PNG_B64, 'base64'),
            JSON.stringify({ spec: 'chara_card_v2', spec_version: '2.0', data: { name: charBase, first_mes: 'Hello' } }),
        );
        const form = new FormData();
        form.append('avatar', new Blob([cardPng], { type: 'image/png' }), `${charBase}.png`);
        form.append('file_type', 'png');
        form.append('preserved_name', charBase);
        const imp = await srv.http.postForm('/api/characters/import', form);
        assert.equal(imp.status, 200, `Temp card import failed (${imp.status})`);
        const avatarFile = `${(await imp.json()).file_name}.png`;

        try {
            const chatFileName = `bh_chat_${Date.now()}`;
            const integrityId = `bh-int-${Date.now()}`;
            const chatArr = [
                {
                    user_name: 'Tester',
                    character_name: charBase,
                    chat_metadata: { integrity: integrityId, tmn: { keep: 'ok' } },
                },
                ...Array.from({ length: 6 }, (_, i) => ({
                    name: i % 2 === 0 ? 'Tester' : charBase,
                    is_user: i % 2 === 0,
                    mes: `Tin nhắn dài số #${i + 1} có dấu Tiếng Việt — nội dung quan trọng phải còn nguyên 100%. `.repeat(15),
                    variables: [{ stat_data: { hp: 100 - i } }],
                })),
            ];

            // 1. Normal full save + read back lossless check
            const save1 = await srv.http.postJson('/api/chats/save', {
                avatar_url: avatarFile,
                file_name: chatFileName,
                chat: chatArr,
                force: false,
            });
            assert.equal(save1.status, 200, `Initial /api/chats/save failed (${save1.status})`);

            const read1 = await srv.http.postJson('/api/chats/get', {
                avatar_url: avatarFile,
                file_name: chatFileName,
            });
            assert.equal(read1.status, 200);
            const gotChat = await read1.json();
            assert.equal(gotChat.length, 7, `Expected header + 6 msgs, got ${gotChat.length}`);
            assert.equal(gotChat[6].mes, chatArr[6].mes, 'Message #6 corrupted during save/load');
            assert.equal(gotChat[6].variables?.[0]?.stat_data?.hp, 95, 'MVU variables lost on save');

            // 2. Sudden Wipe Attack #A: 0-message wipe via /api/chats/save (must be BLOCKED + backup saved!)
            const wipeZero = await srv.http.postJson('/api/chats/save', {
                avatar_url: avatarFile,
                file_name: chatFileName,
                chat: [{ user_name: 'Tester', character_name: charBase, chat_metadata: { integrity: integrityId } }],
                force: false,
            });
            assert.equal(wipeZero.status >= 400, true, `Zero-message wipe must be BLOCKED (got HTTP ${wipeZero.status})`);

            // 3. Sudden Wipe Attack #B: "..." placeholder wipe via /api/chats/st-save-stream (must be BLOCKED!)
            const ndjsonPlaceholder = [
                JSON.stringify({ user_name: 'Tester', character_name: charBase, chat_metadata: { integrity: integrityId } }),
                JSON.stringify({ name: charBase, is_user: false, mes: '...' }),
            ].join('\n');
            const qs = new URLSearchParams({ avatar_url: avatarFile, file_name: chatFileName, force: 'false' });
            const wipeDot = await srv.http.postText(`/api/chats/st-save-stream?${qs.toString()}`, ndjsonPlaceholder);
            assert.equal(wipeDot.status >= 400, true, `Placeholder "..." stream wipe must be BLOCKED (got HTTP ${wipeDot.status})`);

            // Confirm original 6 messages stayed 100% intact AND emergency safety backup was created
            const readAfter = await (await srv.http.postJson('/api/chats/get', { avatar_url: avatarFile, file_name: chatFileName })).json();
            assert.equal(readAfter.length, 7, 'Chat messages were lost after blocked wipe attempts!');
            assert.equal(readAfter[6].mes, chatArr[6].mes, 'Message #6 altered after blocked wipe!');

            if (srv.sandbox) {
                const protDir = path.join(srv.sandbox.userDir, 'backups', '_safety_protected');
                assert.equal(fs.existsSync(protDir), true, '_safety_protected directory not created');
                const protFiles = fs.readdirSync(protDir).filter((f) => f.startsWith('safety_chat_'));
                assert.ok(protFiles.length >= 1, 'Expected emergency safety_chat_* rescue file in _safety_protected');
            }

            // 4. v11.3.1 Concurrent Save & Read Race Stress (10 overlapping /save + /st-save-stream + /get on SAME chat -> 0 integrity errors!)
            const firstSendDate = 'December 17, 2026 10:00 AM';
            chatArr[1].send_date = firstSendDate;
            const bigMetaChat = [
                {
                    user_name: 'Tester',
                    character_name: charBase,
                    chat_metadata: {
                        integrity: integrityId,
                        tmn: { keep: 'ok', bigBlob: 'M'.repeat(320 * 1024) },
                    },
                },
                ...chatArr.slice(1),
            ];
            const bigSaveRes = await srv.http.postJson('/api/chats/save', {
                avatar_url: avatarFile,
                file_name: chatFileName,
                chat: bigMetaChat,
                force: false,
            });
            assert.equal(bigSaveRes.status, 200, `>300KB Line-0 header save failed (${bigSaveRes.status})`);

            const qsRace = new URLSearchParams({ avatar_url: avatarFile, file_name: chatFileName, force: 'false' });
            const raceCalls = [];
            for (let r = 0; r < 4; r++) {
                const variant = [
                    bigMetaChat[0],
                    ...bigMetaChat.slice(1),
                    { name: 'Tester', is_user: true, mes: `Concurrent JSON save #${r}`, send_date: `2026-12-17T10:0${r}` },
                ];
                raceCalls.push(srv.http.postJson('/api/chats/save', {
                    avatar_url: avatarFile,
                    file_name: chatFileName,
                    chat: variant,
                    force: false,
                }));
                const ndjsonBody = variant.map((row) => JSON.stringify(row)).join('\n');
                raceCalls.push(srv.http.postText(`/api/chats/st-save-stream?${qsRace.toString()}`, ndjsonBody));
                raceCalls.push(srv.http.postJson('/api/chats/get', {
                    avatar_url: avatarFile,
                    file_name: chatFileName,
                }));
            }
            const raceResults = await Promise.all(raceCalls);
            for (let i = 0; i < raceResults.length; i++) {
                assert.equal(raceResults[i].status, 200, `Concurrent race request #${i} failed with HTTP ${raceResults[i].status}`);
            }

            // 5. v11.3.1 Non-destructive extension save missing integrity slug (same firstSendDate, full messages -> auto-heals disk UUID!)
            const noSlugChat = [
                { user_name: 'Tester', character_name: charBase, chat_metadata: { tmn: { keep: 'healed' } } },
                ...chatArr.slice(1),
                { name: charBase, is_user: false, mes: 'Extension save without integrity slug' },
            ];
            const noSlugRes = await srv.http.postJson('/api/chats/save', {
                avatar_url: avatarFile,
                file_name: chatFileName,
                chat: noSlugChat,
                force: false,
            });
            assert.equal(noSlugRes.status, 200, `Non-destructive extension save without integrity slug failed (${noSlugRes.status})`);
            const readHealed = await (await srv.http.postJson('/api/chats/get', { avatar_url: avatarFile, file_name: chatFileName })).json();
            assert.equal(readHealed[0]?.chat_metadata?.integrity, integrityId, 'Auto-healed save must preserve original disk integrity UUID');

            // 6. v11.3.1 Legitimate user delete-all (tainted: true + matching integrity -> allowed without false OVERWRITE popup!)
            const taintedDelRes = await srv.http.postJson('/api/chats/save', {
                avatar_url: avatarFile,
                file_name: chatFileName,
                chat: [{ user_name: 'Tester', character_name: charBase, chat_metadata: { integrity: integrityId, tainted: true } }],
                force: false,
            });
            assert.equal(taintedDelRes.status, 200, `Legitimate user delete-all (tainted=true, matching integrity) was falsely blocked (${taintedDelRes.status})`);

            // 7. Settings Delta-Patch round-trip on live ST
            const patchRes = await srv.http.postJson('/api/settings/st-v8-patch', {
                set: { bh_delta_probe: 'v10_ok' },
                unset: [],
            });
            assert.equal(patchRes.status, 200, `Settings Delta-Patch returned HTTP ${patchRes.status}`);
            const patchClean = await srv.http.postJson('/api/settings/st-v8-patch', {
                set: {},
                unset: ['bh_delta_probe'],
            });
            assert.equal(patchClean.status, 200);
        } finally {
            await srv.http.postJson('/api/characters/delete', { avatar_url: avatarFile, delete_chats: true }).catch(() => {});
        }

        return 'Save 6 tin nguyên vẹn, chặn cú tụt 0 tin/"...", 12 request lưu/đọc song song 0 lỗi integrity, >300KB Line 0, tự nối slug & xóa tin hợp lệ OK';
    },
};

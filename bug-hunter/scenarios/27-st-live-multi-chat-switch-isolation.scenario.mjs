import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MINIMAL_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

export default {
    id: '27-st-live-multi-chat-switch-isolation',
    title: 'Đảo qua lại nhiều file Chat (A ↔ B ↔ A ↔ B) + F5: 0 rò rỉ biến / ghi đè chéo',
    group: 'save-lag',
    requiresRealSt: true,
    requiresLiveServer: true,
    requiresBrowser: true,
    timeoutMs: 45000,
    async run(ctx) {
        const { assert, repoRoot, getLiveServer, getBrowser, ensurePageReady, filterFatalEvents } = ctx;
        const srv = await getLiveServer();
        const br = await getBrowser();
        if (!srv || !br) ctx.skip('Thiếu server sống hoặc trình duyệt thật');

        const { writeCardJsonToPng } = await import(
            pathToFileURL(path.join(repoRoot, 'modules/png-utils.mjs')).href
        );

        const ts = Date.now();
        const cardTitle = `BH_MultiChat_${ts}`;
        const chatA = `bh_chat_A_${ts}`;
        const chatB = `bh_chat_B_${ts}`;

        const cardPng = writeCardJsonToPng(
            Buffer.from(MINIMAL_PNG_B64, 'base64'),
            JSON.stringify({
                spec: 'chara_card_v2',
                spec_version: '2.0',
                data: { name: cardTitle, first_mes: 'Default greeting', tags: ['bug-hunter'] },
            }),
        );
        const form = new FormData();
        form.append('avatar', new Blob([cardPng], { type: 'image/png' }), `${cardTitle}.png`);
        form.append('file_type', 'png');
        form.append('preserved_name', cardTitle);

        const impRes = await srv.http.postForm('/api/characters/import', form);
        assert.equal(impRes.status, 200, `Import multi-chat card HTTP ${impRes.status}`);
        const impJson = await impRes.json();
        const avatarFile = `${impJson.file_name}.png`;

        const payloadA = [
            { chat_metadata: { integrity: `bh-a-${ts}`, variables: { marker: 'VAR_ONLY_A' } } },
            { name: 'User', is_user: true, mes: `[MARKER_CHAT_A_${ts}] Câu hỏi nhánh A` },
            { name: cardTitle, is_user: false, mes: `[MARKER_CHAT_A_${ts}] Trả lời nhánh A` },
        ];
        const payloadB = [
            { chat_metadata: { integrity: `bh-b-${ts}`, variables: { marker: 'VAR_ONLY_B' } } },
            { name: 'User', is_user: true, mes: `[MARKER_CHAT_B_${ts}] Câu hỏi nhánh B` },
            { name: cardTitle, is_user: false, mes: `[MARKER_CHAT_B_${ts}] Trả lời nhánh B` },
            { name: 'User', is_user: true, mes: `[MARKER_CHAT_B_${ts}] Tin nhắn thứ 3 của B` },
        ];

        try {
            const sA = await srv.http.postJson('/api/chats/save', {
                ch_name: cardTitle, file_name: chatA, avatar_url: avatarFile, chat: payloadA,
            });
            const sB = await srv.http.postJson('/api/chats/save', {
                ch_name: cardTitle, file_name: chatB, avatar_url: avatarFile, chat: payloadB,
            });
            assert.equal(sA.status, 200);
            assert.equal(sB.status, 200);

            await ensurePageReady(br, srv);
            br.clearEvents();

            const prep = await br.evaluate(`(async () => {
                const ctx = window.SillyTavern?.getContext?.();
                await ctx.getCharacters();
                const idx = (ctx.characters || []).findIndex((c) => c && c.avatar === '${avatarFile}');
                if (idx < 0) return { ok: false, reason: 'card missing' };
                await ctx.selectCharacterById(idx, { switchMenu: false });
                return { ok: true };
            })()`, 20000);
            assert.equal(prep.ok, true, prep.reason || 'Select multi-chat card failed');

            const switchAndSnap = async (fileName, expected) => br.evaluate(`(async () => {
                const ctx = window.SillyTavern?.getContext?.();
                await ctx.openCharacterChat('${fileName}');
                for (let i = 0; i < 40; i++) {
                    if (document.querySelectorAll('#chat .mes').length === ${expected}) break;
                    await new Promise((r) => setTimeout(r, 80));
                }
                return {
                    len: (ctx.chat || []).length,
                    domLen: document.querySelectorAll('#chat .mes').length,
                    text: document.getElementById('chat')?.textContent || '',
                    varMarker: ctx.chatMetadata?.variables?.marker || '',
                };
            })()`, 15000);

            const step1A = await switchAndSnap(chatA, 2);
            const step2B = await switchAndSnap(chatB, 3);
            const step3A = await switchAndSnap(chatA, 2);
            const step4B = await switchAndSnap(chatB, 3);
            const switchRes = { ok: true, step1A, step2B, step3A, step4B };

            assert.equal(switchRes.ok, true, switchRes.reason || 'Switch chat failed');
            for (const snap of [switchRes.step1A, switchRes.step3A]) {
                assert.equal(snap.len, 2, `Chat A message count drifted to ${snap.len}`);
                assert.ok(snap.text.includes(`MARKER_CHAT_A_${ts}`), 'Chat A missing its own marker');
                assert.ok(!snap.text.includes(`MARKER_CHAT_B_${ts}`), 'Chat B bled into Chat A DOM!');
            }
            for (const snap of [switchRes.step2B, switchRes.step4B]) {
                assert.equal(snap.len, 3, `Chat B message count drifted to ${snap.len}`);
                assert.ok(snap.text.includes(`MARKER_CHAT_B_${ts}`), 'Chat B missing its own marker');
                assert.ok(!snap.text.includes(`MARKER_CHAT_A_${ts}`), 'Chat A bled into Chat B DOM!');
            }

            // Reload browser and confirm disk payloads on server remain 100% isolated
            await ensurePageReady(br, srv, { forceReload: true });

            const [diskA, diskB] = await Promise.all([
                srv.http.postJson('/api/chats/get', { ch_name: cardTitle, file_name: chatA, avatar_url: avatarFile }).then((r) => r.json()),
                srv.http.postJson('/api/chats/get', { ch_name: cardTitle, file_name: chatB, avatar_url: avatarFile }).then((r) => r.json()),
            ]);
            assert.equal(diskA.length, 3, `Disk Chat A expected 3 rows, got ${diskA.length}`);
            assert.equal(diskB.length, 4, `Disk Chat B expected 4 rows, got ${diskB.length}`);
            assert.equal(diskA[0]?.chat_metadata?.variables?.marker, 'VAR_ONLY_A');
            assert.equal(diskB[0]?.chat_metadata?.variables?.marker, 'VAR_ONLY_B');

            const fatal = filterFatalEvents(br.getEvents());
            assert.equal(fatal.js.length, 0, `JS exceptions during multi-chat switch:\n${fatal.js.join('\n')}`);

            return `Đảo A(${diskA.length - 1} tin) ↔ B(${diskB.length - 1} tin) 4 lượt + F5: 0 rò rỉ chéo, 0 ghi đè`;
        } finally {
            await srv.http.postJson('/api/characters/delete', { avatar_url: avatarFile, delete_chats: true }).catch(() => {});
            await ensurePageReady(br, srv, { forceReload: true }).catch(() => {});
        }
    },
};

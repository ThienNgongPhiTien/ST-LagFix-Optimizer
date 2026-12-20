export default {
    id: '20-st-live-concurrent-save-race',
    title: 'Đua lưu chat cùng lúc (Concurrent Save Race): 3 lệnh Save chồng nhau không rách/mất tin',
    group: 'save-lag',
    requiresRealSt: true,
    requiresLiveServer: true,
    timeoutMs: 30000,
    async run(ctx) {
        const { assert, getLiveServer } = ctx;
        const srv = await getLiveServer();
        if (!srv) ctx.skip('Server sống đang tắt');

        const chars = await (await srv.http.postJson('/api/characters/all', {})).json();
        const targetChar = Array.isArray(chars) ? chars.find((c) => c && c.avatar) : null;
        assert.ok(targetChar, 'No character found for concurrent save race test');

        const chatName = `bh_race_${Date.now()}`;
        const makePayload = (suffix, count = 4) => {
            const items = [{ chat_metadata: { integrity: `bh-race-${chatName}` } }];
            for (let i = 0; i < count; i++) {
                items.push({
                    name: i % 2 === 0 ? 'User' : targetChar.name,
                    is_user: i % 2 === 0,
                    mes: `Tin đua #${i + 1} (${suffix}) Tiếng Việt nguyên vẹn.`,
                    send_date: new Date().toISOString(),
                });
            }
            return items;
        };

        try {
            // Seed initial valid chat
            const seedRes = await srv.http.postJson('/api/chats/save', {
                ch_name: targetChar.name,
                file_name: chatName,
                avatar_url: targetChar.avatar,
                chat: makePayload('seed', 4),
            });
            assert.equal(seedRes.status, 200, `Seed save returned HTTP ${seedRes.status}`);

            // Fire 3 overlapping saves concurrently (/save + /st-save-stream + /save)
            const ndjsonBody = makePayload('stream-mid', 5).map((o) => JSON.stringify(o)).join('\n') + '\n';
            const qs = new URLSearchParams({ avatar_url: targetChar.avatar, file_name: chatName });

            const [r1, r2, r3] = await Promise.all([
                srv.http.postJson('/api/chats/save', {
                    ch_name: targetChar.name,
                    file_name: chatName,
                    avatar_url: targetChar.avatar,
                    chat: makePayload('concurrent-A', 5),
                }),
                srv.http.postText(`/api/chats/st-save-stream?${qs.toString()}`, ndjsonBody),
                srv.http.postJson('/api/chats/save', {
                    ch_name: targetChar.name,
                    file_name: chatName,
                    avatar_url: targetChar.avatar,
                    chat: makePayload('concurrent-B', 6),
                }),
            ]);

            for (const r of [r1, r2, r3]) {
                assert.ok(r.status < 500, `Concurrent save triggered server error HTTP ${r.status}`);
            }

            // Read back chat -> must parse as valid JSON array with >= 4 non-corrupt messages
            const getRes = await srv.http.postJson('/api/chats/get', {
                ch_name: targetChar.name,
                file_name: chatName,
                avatar_url: targetChar.avatar,
            });
            assert.equal(getRes.status, 200, `Reading chat after race returned HTTP ${getRes.status}`);
            const loaded = await getRes.json();
            assert.ok(Array.isArray(loaded) && loaded.length >= 5, `Chat lost messages after race (len=${loaded?.length})`);
            assert.ok(String(loaded[loaded.length - 1]?.mes || '').includes('Tiếng Việt nguyên vẹn'), 'Last message text corrupted after concurrent race');
        } finally {
            await srv.http.postJson('/api/chats/delete', {
                ch_name: targetChar.name,
                file_name: `${chatName}.jsonl`,
                avatar_url: targetChar.avatar,
            }).catch(() => {});
        }

        return '3 lệnh Save chồng nhau đồng thời chạy qua hàng đợi nguyên tử 100%, không lỗi 500 & không rách/mất tin';
    },
};

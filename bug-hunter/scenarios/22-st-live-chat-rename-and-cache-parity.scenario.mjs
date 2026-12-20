export default {
    id: '22-st-live-chat-rename-and-cache-parity',
    title: 'Đổi tên file Chat tiếng Việt & Xóa cache RAM đồng bộ (không dính cache cũ / mất save)',
    group: 'save-lag',
    requiresRealSt: true,
    requiresLiveServer: true,
    timeoutMs: 25000,
    async run(ctx) {
        const { assert, getLiveServer } = ctx;
        const srv = await getLiveServer();
        if (!srv) ctx.skip('Server sống đang tắt');

        const chars = await (await srv.http.postJson('/api/characters/all', {})).json();
        const targetChar = Array.isArray(chars) ? chars.find((c) => c && c.avatar) : null;
        assert.ok(targetChar, 'No character found for chat rename test');

        const oldName = `bh_old_${Date.now()}`;
        const newName = `bh_mới_Tiếng_Việt_${Date.now()}`;
        const chatBody = [
            { chat_metadata: { integrity: `bh-rename-${oldName}` } },
            { name: 'User', is_user: true, mes: 'Nội dung phải giữ nguyên sau khi đổi tên file chat.' },
            { name: targetChar.name, is_user: false, mes: 'Phản hồi khớp 100% sau rename.' },
        ];

        try {
            const saveRes = await srv.http.postJson('/api/chats/save', {
                ch_name: targetChar.name,
                file_name: oldName,
                avatar_url: targetChar.avatar,
                chat: chatBody,
            });
            assert.equal(saveRes.status, 200);

            // Warm hotChatJsonCache with old name first
            const warmRes = await srv.http.postJson('/api/chats/get', {
                ch_name: targetChar.name,
                file_name: oldName,
                avatar_url: targetChar.avatar,
            });
            assert.equal(warmRes.status, 200);

            // Rename to Vietnamese filename
            const renRes = await srv.http.postJson('/api/chats/rename', {
                original_file: `${oldName}.jsonl`,
                renamed_file: `${newName}.jsonl`,
                avatar_url: targetChar.avatar,
            });
            assert.equal(renRes.status, 200, `Chat rename returned HTTP ${renRes.status}`);

            // Read back under new name immediately
            const newGet = await srv.http.postJson('/api/chats/get', {
                ch_name: targetChar.name,
                file_name: newName,
                avatar_url: targetChar.avatar,
            });
            assert.equal(newGet.status, 200, `Reading renamed chat returned HTTP ${newGet.status}`);
            const loaded = await newGet.json();
            assert.equal(loaded.length, 3);
            assert.equal(loaded[2].mes, 'Phản hồi khớp 100% sau rename.');

            const listRes = await srv.http.postJson('/api/characters/chats', { avatar_url: targetChar.avatar });
            const listJson = await listRes.json();
            assert.ok(Array.isArray(listJson) && listJson.some((c) => String(c.file_name || '').includes(newName)), 'Renamed chat missing from /api/characters/chats');
        } finally {
            for (const fn of [`${oldName}.jsonl`, `${newName}.jsonl`]) {
                await srv.http.postJson('/api/chats/delete', {
                    ch_name: targetChar.name,
                    file_name: fn,
                    avatar_url: targetChar.avatar,
                }).catch(() => {});
            }
        }

        return `Đổi tên "${oldName}" -> "${newName}" xong đọc lại tức thì khớp 100% nội dung & xóa sạch`;
    },
};

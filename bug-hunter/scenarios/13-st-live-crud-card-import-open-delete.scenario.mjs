import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Valid minimal 1x1 RGB PNG base64
const MINIMAL_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

export default {
    id: '13-st-live-crud-card-import-open-delete',
    title: 'Nhập Card PNG thật → Mở & kiểm tra toàn vẹn nội dung → Xóa Card trên ST cách ly',
    group: 'crud',
    requiresRealSt: true,
    requiresLiveServer: true,
    timeoutMs: 30000,
    async run(ctx) {
        const { assert, repoRoot, getLiveServer } = ctx;
        const srv = await getLiveServer();
        if (!srv) ctx.skip('Server sống đang tắt');

        const { writeCardJsonToPng } = await import(
            pathToFileURL(path.join(repoRoot, 'modules/png-utils.mjs')).href
        );

        const uniqueTitle = `BH_Test_Card_${Date.now()}`;
        const markerDesc = 'Nhân vật kiểm định Tiếng Việt có dấu & JSON không bị vỡ ♥';
        const markerFirstMes = 'Xin chào — nội dung mở đầu nguyên vẹn 100%.';
        const cardV2 = {
            spec: 'chara_card_v2',
            spec_version: '2.0',
            data: {
                name: uniqueTitle,
                description: markerDesc,
                personality: 'Thông minh, kiểm tra lỗi tự động',
                scenario: 'Test CRUD & integrity',
                first_mes: markerFirstMes,
                mes_example: '',
                tags: ['bug-hunter'],
                character_book: {
                    name: `${uniqueTitle}_lore`,
                    entries: [{ keys: ['bug_key'], content: 'Nội dung Lore đính kèm thẻ nguyên vẹn.', enabled: true, insertion_order: 100 }],
                },
            },
        };

        const cardPng = writeCardJsonToPng(Buffer.from(MINIMAL_PNG_B64, 'base64'), JSON.stringify(cardV2));
        const form = new FormData();
        form.append('avatar', new Blob([cardPng], { type: 'image/png' }), `${uniqueTitle}.png`);
        form.append('file_type', 'png');
        form.append('preserved_name', uniqueTitle);

        const impRes = await srv.http.postForm('/api/characters/import', form);
        assert.equal(impRes.status, 200, `Import card returned HTTP ${impRes.status}`);
        const impJson = await impRes.json();
        const avatarFile = `${impJson.file_name}.png`;
        assert.ok(impJson.file_name, 'Import response missing file_name');

        // Verify character reads back intact without corruption
        const getRes = await srv.http.postJson('/api/characters/get', { avatar_url: avatarFile });
        assert.equal(getRes.status, 200, `Get imported card returned HTTP ${getRes.status}`);
        const cardBack = await getRes.json();
        assert.equal(cardBack.name, uniqueTitle, 'Card name mismatched/corrupted after import');
        assert.equal(cardBack.data?.description, markerDesc, 'Card description corrupted');
        assert.equal(cardBack.data?.first_mes, markerFirstMes, 'Card first_mes corrupted');
        assert.equal(cardBack.data?.character_book?.entries?.[0]?.keys?.[0], 'bug_key', 'Embedded character_book corrupted');

        // Verify card appears in /api/characters/all
        const allRes = await srv.http.postJson('/api/characters/all', {});
        assert.equal(allRes.status, 200);
        const allList = await allRes.json();
        assert.ok(allList.some((c) => c.avatar === avatarFile), 'Imported card missing from /api/characters/all');

        // Delete imported card and confirm removal
        const delRes = await srv.http.postJson('/api/characters/delete', { avatar_url: avatarFile, delete_chats: true });
        assert.equal(delRes.status, 200, `Delete card returned HTTP ${delRes.status}`);

        const afterGet = await srv.http.postJson('/api/characters/get', { avatar_url: avatarFile });
        assert.notEqual(afterGet.status, 200, 'Deleted card still returned HTTP 200');

        return `Nhập "${avatarFile}", kiểm tra 100% chữ Việt + Lore nguyên vẹn & xóa sạch thành công`;
    },
};

export default {
    id: '14-st-live-crud-lorebook-import-verify-delete',
    title: 'Tạo/Nhập Lorebook → Sửa Delta → Kiểm tra nội dung & Pager v10 → Xóa Lorebook',
    group: 'crud',
    requiresRealSt: true,
    requiresLiveServer: true,
    timeoutMs: 30000,
    async run(ctx) {
        const { assert, getLiveServer } = ctx;
        const srv = await getLiveServer();
        if (!srv) ctx.skip('Server sống đang tắt');

        const bookName = `bh_lore_${Date.now()}`;
        const namesBeforeRaw = await (await srv.http.postJson('/api/worldinfo/names', {})).json();
        const namesBefore = Array.isArray(namesBeforeRaw) ? namesBeforeRaw : (namesBeforeRaw?.world_names || []);

        const initialBook = {
            entries: {
                0: {
                    uid: 0,
                    key: ['rồng_lửa', 'dragon'],
                    keysecondary: [],
                    comment: 'Cài đặt Tiếng Việt #1',
                    content: 'Nội dung Lorebook nguyên vẹn có dấu Tiếng Việt.',
                    constant: false,
                    selective: true,
                    order: 100,
                    position: 0,
                    disable: false,
                },
                1: {
                    uid: 1,
                    key: ['kiếm_thần'],
                    keysecondary: [],
                    comment: 'Trang bị hiếm',
                    content: 'Sát thương chuẩn không bị cắt xén.',
                    constant: false,
                    selective: true,
                    order: 90,
                    position: 0,
                    disable: false,
                },
            },
        };

        const editRes = await srv.http.postJson('/api/worldinfo/edit', { name: bookName, data: initialBook });
        assert.equal(editRes.status, 200, `Worldinfo edit returned HTTP ${editRes.status}`);

        // Delta-edit single entry via ST-LagFix endpoint
        const deltaRes = await srv.http.postJson('/api/worldinfo/edit-entry', {
            name: bookName,
            patches: {
                1: {
                    ...initialBook.entries[1],
                    content: 'Sát thương chuẩn — đã cập nhật qua /api/worldinfo/edit-entry.',
                },
            },
        });
        assert.equal(deltaRes.status, 200, `Worldinfo delta edit-entry returned HTTP ${deltaRes.status}`);

        // Read back full book & verify integrity
        const getRes = await srv.http.postJson('/api/worldinfo/get', { name: bookName });
        assert.equal(getRes.status, 200);
        const gotBook = await getRes.json();
        assert.equal(gotBook.entries?.['0']?.content, initialBook.entries[0].content, 'Lorebook entry 0 content corrupted');
        assert.equal(gotBook.entries?.['1']?.content, 'Sát thương chuẩn — đã cập nhật qua /api/worldinfo/edit-entry.');

        // Verify v10 plugin /wi-page returns accurate count & search hit
        const pageRes = await srv.http.postJson('/api/plugins/st-lagfix-server/wi-page', {
            name: bookName,
            page: 1,
            pageSize: 25,
            search: 'kiếm_thần',
        });
        assert.equal(pageRes.status, 200, `Plugin wi-page returned HTTP ${pageRes.status}`);
        const pageJson = await pageRes.json();
        assert.equal(pageJson.totalEntries, 2);
        assert.equal(pageJson.filteredCount, 1);

        // Delete & verify removal while previous books remain intact
        const delRes = await srv.http.postJson('/api/worldinfo/delete', { name: bookName });
        assert.equal(delRes.status, 200, `Worldinfo delete returned HTTP ${delRes.status}`);

        const namesAfterRaw = await (await srv.http.postJson('/api/worldinfo/names', {})).json();
        const namesAfter = Array.isArray(namesAfterRaw) ? namesAfterRaw : (namesAfterRaw?.world_names || []);
        assert.equal(namesAfter.includes(bookName), false, 'Deleted Lorebook still listed in /names');
        if (namesBefore.length > 0) {
            assert.equal(namesAfter.includes(namesBefore[0]), true, 'Deleting test Lorebook accidentally hid existing books');
        }

        return `Tạo "${bookName}", kiểm tra edit-entry + plugin /wi-page nguyên vẹn & xóa sạch OK`;
    },
};

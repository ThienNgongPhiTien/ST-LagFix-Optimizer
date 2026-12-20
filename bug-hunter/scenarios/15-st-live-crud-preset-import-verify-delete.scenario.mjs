import fs from 'node:fs';
import path from 'node:path';

export default {
    id: '15-st-live-crud-preset-import-verify-delete',
    title: 'Nhập/Lưu Preset OpenAI → Kiểm tra 100% nội dung prompt → Xóa Preset trên ST cách ly',
    group: 'crud',
    requiresRealSt: true,
    requiresLiveServer: true,
    timeoutMs: 30000,
    async run(ctx) {
        const { assert, getLiveServer } = ctx;
        const srv = await getLiveServer();
        if (!srv) ctx.skip('Server sống đang tắt');

        const presetName = `bh_preset_${Date.now()}`;
        const presetPayload = {
            temperature: 0.77,
            top_p: 0.92,
            prompts: [
                {
                    identifier: 'main',
                    name: 'Nhắc hệ thống Tiếng Việt',
                    role: 'system',
                    content: 'Viết tự nhiên có dấu Tiếng Việt — 100% nguyên vẹn không mất ký tự.',
                },
            ],
            prompt_order: [{ character_id: 100000, order: [{ identifier: 'main', enabled: true }] }],
        };

        const saveRes = await srv.http.postJson('/api/presets/save', {
            apiId: 'openai',
            name: presetName,
            preset: presetPayload,
        });
        assert.equal(saveRes.status, 200, `Save preset returned HTTP ${saveRes.status}`);

        const fetchRes = await srv.http.postJson('/api/presets/st-get-openai', { name: presetName });
        assert.equal(fetchRes.status, 200, `Get preset returned HTTP ${fetchRes.status}`);
        const got = await fetchRes.json();
        const presetData = got?.data || got?.preset || got;
        assert.equal(presetData?.temperature, 0.77, 'Saved preset temperature mismatched');
        assert.equal(
            presetData?.prompts?.[0]?.content,
            presetPayload.prompts[0].content,
            'Saved preset prompt content corrupted',
        );

        const delRes = await srv.http.postJson('/api/presets/delete', {
            apiId: 'openai',
            name: presetName,
        });
        assert.equal(delRes.status, 200, `Delete preset returned HTTP ${delRes.status}`);

        const presetDiskPath = srv.sandbox
            ? path.join(srv.sandbox.userDir, 'OpenAI Settings', `${presetName}.json`)
            : null;
        if (presetDiskPath) {
            assert.equal(fs.existsSync(presetDiskPath), false, 'Deleted preset file still exists in isolated OpenAI Settings/');
        }

        return `Lưu Preset "${presetName}", đọc qua /st-get-openai khớp 100% & xóa sạch`;
    },
};

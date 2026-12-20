import fs from 'node:fs';
import path from 'node:path';

export default {
    id: '23-st-live-settings-race-and-corrupt-guard',
    title: 'Đua lưu settings.json (28MB) & Chống ghi đè lỗi: không mất cài đặt Extension/Regex',
    group: 'save-lag',
    requiresRealSt: true,
    requiresLiveServer: true,
    timeoutMs: 25000,
    async run(ctx) {
        const { assert, getLiveServer } = ctx;
        const srv = await getLiveServer();
        if (!srv) ctx.skip('Server sống đang tắt');

        const settingsFile = path.join(srv.sandbox?.userDir || '', 'settings.json');
        assert.ok(fs.existsSync(settingsFile), 'Sandbox settings.json missing');
        const beforeRaw = fs.readFileSync(settingsFile, 'utf8');
        const beforeObj = JSON.parse(beforeRaw);
        const origDisabledCount = Array.isArray(beforeObj?.extension_settings?.disabledExtensions)
            ? beforeObj.extension_settings.disabledExtensions.length
            : 0;

        // Fire 3 concurrent Delta patches + 1 invalid patch request simultaneously
        const [p1, p2, p3, badP] = await Promise.all([
            srv.http.postJson('/api/settings/st-v8-patch', { set: { _bh_race_a: 111 } }),
            srv.http.postJson('/api/settings/st-v8-patch', { set: { _bh_race_b: 'ok-vn-tiếng-việt' } }),
            srv.http.postJson('/api/settings/st-v8-patch', { set: { _bh_race_c: true } }),
            srv.http.postText('/api/settings/st-v8-patch', '{"patch":', 'application/json'),
        ]);

        assert.equal(p1.status, 200);
        assert.equal(p2.status, 200);
        assert.equal(p3.status, 200);
        assert.equal(badP.status >= 400 && badP.status < 500, true, `Malformed settings patch expected 4xx, got ${badP.status}`);

        // Wait briefly for coalesced disk flush or trigger final sync patch
        await new Promise((r) => setTimeout(r, 450));
        const afterParsed = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
        assert.equal(afterParsed._bh_race_a, 111);
        assert.equal(afterParsed._bh_race_b, 'ok-vn-tiếng-việt');
        assert.equal(afterParsed._bh_race_c, true);
        const afterDisabledCount = Array.isArray(afterParsed?.extension_settings?.disabledExtensions)
            ? afterParsed.extension_settings.disabledExtensions.length
            : 0;
        assert.equal(afterDisabledCount, origDisabledCount, 'Concurrent settings patches wiped existing extension_settings');

        // Clean up temporary keys in sandbox
        await srv.http.postJson('/api/settings/st-v8-patch', {
            del: ['_bh_race_a', '_bh_race_b', '_bh_race_c'],
        });

        return `3 lệnh Delta-Patch settings đồng thời + 1 JSON lỗi: settings.json hợp lệ 100%, giữ nguyên ${origDisabledCount} cài đặt ext`;
    },
};

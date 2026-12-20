import { TOOL_VERSION } from '../../modules/logger.mjs';

export default {
    id: '09-st-live-server-boot-and-routes',
    title: 'Server SillyTavern thật khởi động thành công & nạp đúng Plugin v10 + các route tối ưu',
    group: 'live-st',
    requiresRealSt: true,
    requiresLiveServer: true,
    async run(ctx) {
        const { assert, getLiveServer } = ctx;
        const srv = await getLiveServer();
        if (!srv) ctx.skip('Server sống đang tắt');

        const hRes = await fetch(`${srv.baseUrl}/api/plugins/st-lagfix-server/health`);
        assert.equal(hRes.status, 200, `Plugin health returned HTTP ${hRes.status}`);
        const hJson = await hRes.json();
        assert.equal(hJson.ok, true);
        assert.equal(hJson.version, TOOL_VERSION);

        const mRes = await fetch(`${srv.baseUrl}/api/extensions/st-v8-manifests`);
        assert.equal(mRes.status, 200, `Manifests bundle returned HTTP ${mRes.status}`);
        const mJson = await mRes.json();
        assert.equal(mJson.ok, true);
        assert.ok(Array.isArray(mJson.extensions) && mJson.extensions.length > 0);
        const badTypes = mJson.extensions.filter((e) => !['system', 'local', 'global'].includes(e.type));
        assert.equal(badTypes.length, 0, `Invalid extension types: ${JSON.stringify(badTypes.slice(0, 3))}`);

        const aRes = await fetch(`${srv.baseUrl}/api/st-v8/asset-manifest`);
        assert.equal(aRes.status, 200);
        const aJson = await aRes.json();
        assert.equal(aJson.ok, true);
        assert.ok(aJson.files && typeof aJson.files === 'object');

        const swRes = await fetch(`${srv.baseUrl}/st-v8-sw.js`);
        assert.equal(swRes.status, 200);
        const swText = await swRes.text();
        assert.ok(swText.includes('st-v8-'), 'Service worker looks invalid');

        const homeRes = await fetch(`${srv.baseUrl}/`);
        assert.equal(homeRes.status, 200);
        const homeHtml = await homeRes.text();
        assert.ok(homeHtml.includes('rm_print_characters_block'));

        return `Server ST thật chạy ở ${srv.baseUrl}, plugin v${hJson.version} nạp OK, ${mJson.extensions.length} ext hợp lệ`;
    },
};

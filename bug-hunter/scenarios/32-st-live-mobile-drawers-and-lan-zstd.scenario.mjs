import http from 'node:http';
import zlib from 'node:zlib';

function requestLanZstd(baseUrl, targetPath) {
    return new Promise((resolve, reject) => {
        const u = new URL(targetPath, baseUrl);
        const req = http.request(
            {
                hostname: u.hostname,
                port: u.port,
                path: u.pathname + u.search,
                method: 'GET',
                headers: {
                    'Accept-Encoding': 'zstd, gzip, deflate',
                    'X-Forwarded-For': '127.0.0.1',
                },
            },
            (res) => {
                const chunks = [];
                res.on('data', (c) => chunks.push(c));
                res.on('end', () => resolve({
                    status: res.statusCode,
                    headers: res.headers,
                    body: Buffer.concat(chunks),
                }));
            },
        );
        req.on('error', reject);
        req.setTimeout(8000, () => req.destroy(new Error('LAN Zstd request timeout')));
        req.end();
    });
}

export default {
    id: '32-st-live-mobile-drawers-and-lan-zstd',
    title: 'Mobile 390×844 mở/đóng Drawer + Modal & Kiểm tra nén Zstd qua LAN',
    group: 'live-browser',
    requiresRealSt: true,
    requiresLiveServer: true,
    requiresBrowser: true,
    timeoutMs: 35000,
    async run(ctx) {
        const { assert, getLiveServer, getBrowser, ensurePageReady, filterFatalEvents } = ctx;
        const srv = await getLiveServer();
        const br = await getBrowser();
        if (!srv || !br) ctx.skip('Thiếu server sống hoặc trình duyệt thật');

        await ensurePageReady(br, srv);
        br.clearEvents();

        try {
            await br.setViewport({ width: 390, height: 844, mobile: true, deviceScaleFactor: 2 });
            await new Promise((r) => setTimeout(r, 350));

            // 1. Open & verify #right-nav-panel drawer on 390px mobile
            const rightOpenFirst = await br.evaluate(`!document.getElementById('right-nav-panel')?.classList.contains('closedDrawer')`);
            if (!rightOpenFirst) {
                await br.realClick('#rightNavDrawerIcon', { pauseMs: 280, label: 'Mobile Open Right Drawer' });
            }
            const rightCheck = await br.evaluate(`(() => {
                const p = document.getElementById('right-nav-panel');
                const r = p ? p.getBoundingClientRect() : null;
                return {
                    opened: p ? !p.classList.contains('closedDrawer') : false,
                    right: r ? Math.round(r.right) : 9999,
                    width: r ? Math.round(r.width) : 0,
                };
            })()`);
            assert.equal(rightCheck.opened, true, '#right-nav-panel failed to open on mobile');
            assert.ok(rightCheck.right <= 398, `#right-nav-panel overflowed mobile viewport: right=${rightCheck.right}`);
            await br.realClick('#rightNavDrawerIcon', { pauseMs: 220, label: 'Mobile Close Right Drawer' });

            // 2. Open & verify #rm_extensions_block drawer on 390px mobile
            const extClosed = await br.evaluate(`document.getElementById('rm_extensions_block')?.classList.contains('closedDrawer') === true`);
            if (extClosed) {
                await br.realClick('#extensions-settings-button .drawer-icon', { pauseMs: 280, label: 'Mobile Open Extensions Drawer' });
            }
            const extCheck = await br.evaluate(`(() => {
                const p = document.getElementById('rm_extensions_block');
                const r = p ? p.getBoundingClientRect() : null;
                return {
                    opened: p ? !p.classList.contains('closedDrawer') : false,
                    right: r ? Math.round(r.right) : 9999,
                    height: r ? Math.round(r.height) : 0,
                };
            })()`);
            assert.equal(extCheck.opened, true, '#rm_extensions_block failed to open on mobile');
            assert.ok(extCheck.right <= 398, `#rm_extensions_block overflowed mobile viewport: right=${extCheck.right}`);
            await br.realClick('#extensions-settings-button .drawer-icon', { pauseMs: 220, label: 'Mobile Close Extensions Drawer' });

            // 3. Optional st-chatu8 bubble modal fit check if installed
            const hasChatu8 = await br.evaluate(`Boolean(document.getElementById('ch-bubble'))`);
            let chatu8Note = 'không cài ch-bubble';
            if (hasChatu8) {
                await br.realClick('#ch-bubble', { pauseMs: 300, label: 'Mobile Open ch-bubble' });
                const cu8 = await br.evaluate(`(() => {
                    const m = document.getElementById('ch-settings-modal') || document.getElementById('st-chatu8-settings');
                    const r = m ? m.getBoundingClientRect() : null;
                    const closeBtn = m ? (m.querySelector('#ch-close-btn, .ch-close, .close, [aria-label*="close" i]') || null) : null;
                    const cr = closeBtn ? closeBtn.getBoundingClientRect() : null;
                    return {
                        h: r ? Math.round(r.height) : 0,
                        right: r ? Math.round(r.right) : 9999,
                        closeRight: cr ? Math.round(cr.right) : null,
                    };
                })()`);
                assert.ok(cu8.h > 80, `ch-settings-modal failed to render on mobile (h=${cu8.h})`);
                assert.ok(cu8.right <= 406, `ch-settings-modal clipped horizontally on mobile (right=${cu8.right})`);
                if (cu8.closeRight !== null) {
                    assert.ok(cu8.closeRight <= 400, `ch-settings-modal close button clipped off-screen (right=${cu8.closeRight})`);
                }
                await br.evaluate(`document.querySelector('#ch-close-btn, #ch-settings-modal .ch-close')?.click?.()`);
                chatu8Note = `chatu8 h=${cu8.h}px vừa khung`;
            }

            // 4. LAN Zstd middleware check using X-Forwarded-For + Accept-Encoding: zstd
            const zstdRes = await requestLanZstd(srv.baseUrl, '/api/plugins/st-lagfix-server/extensions-bundle');
            assert.equal(zstdRes.status, 200, `LAN Zstd bundle request HTTP ${zstdRes.status}`);
            const ce = String(zstdRes.headers['content-encoding'] || '').toLowerCase();
            assert.equal(ce, 'zstd', `Expected Content-Encoding: zstd for simulated LAN request, got "${ce || 'none'}"`);
            const decoded = zlib.zstdDecompressSync(zstdRes.body);
            const parsed = JSON.parse(decoded.toString('utf8'));
            assert.ok(parsed && typeof parsed === 'object', 'Decompressed LAN Zstd JSON invalid');

            const fatal = filterFatalEvents(br.getEvents());
            assert.equal(fatal.js.length, 0, `JS exceptions during Mobile Drawers & LAN Zstd:\n${fatal.js.join('\n')}`);

            return `Mobile 390px: Right(${rightCheck.width}px) + Ext(${extCheck.height}px) + ${chatu8Note}; LAN Zstd giải nén ${zstdRes.body.length}B → ${decoded.length}B OK`;
        } finally {
            await br.setViewport({ width: 1366, height: 900, mobile: false, deviceScaleFactor: 1 }).catch(() => {});
        }
    },
};

export default {
    id: '10-st-live-browser-boot-and-card-list',
    title: 'Mở SillyTavern thật bằng Chrome/Edge (dữ liệu cách ly): 0 lỗi JS/route lõi & hiện danh sách thẻ',
    group: 'live-browser',
    requiresRealSt: true,
    requiresLiveServer: true,
    requiresBrowser: true,
    timeoutMs: 65000,
    async run(ctx) {
        const { assert, getLiveServer, getBrowser, ensurePageReady, filterFatalEvents, scaleTimeout } = ctx;
        const srv = await getLiveServer();
        const br = await getBrowser();
        if (!srv || !br) ctx.skip('Không có trình duyệt Chrome/Edge hoặc server sống');

        br.clearEvents();
        await ensurePageReady(br, srv);

        // Wait reliably until #right-nav-panel is genuinely opened using real mouse click first
        const deadline = Date.now() + scaleTimeout(16000);
        let stats = { cardCount: 0, blockHeight: 0, firstHeight: 0, panelDisplay: 'none', panelClosed: true, hasScrollHook: false };
        let attempts = 0;
        while (Date.now() < deadline) {
            attempts++;
            const panelState = await br.evaluate(`(() => {
                const icon = document.getElementById('rightNavDrawerIcon');
                const panel = document.getElementById('right-nav-panel');
                return Boolean(
                    (icon && icon.classList.contains('closedIcon')) ||
                    (panel && (panel.classList.contains('closedDrawer') || getComputedStyle(panel).display === 'none'))
                );
            })()`).catch(() => false);
            if (panelState && attempts === 1 && typeof br.realClick === 'function') {
                await br.realClick('#rightNavDrawerIcon', { pauseMs: 280, label: 'Mở danh sách thẻ' }).catch(() => {});
            }
            stats = await br.evaluate(`(() => {
                const icon = document.getElementById('rightNavDrawerIcon');
                const panel = document.getElementById('right-nav-panel');
                const needClick = Boolean(
                    (icon && icon.classList.contains('closedIcon')) ||
                    (panel && (panel.classList.contains('closedDrawer') || getComputedStyle(panel).display === 'none'))
                );
                if (needClick && icon) {
                    if (attemptsArg === 1 && typeof window.jQuery === 'function') {
                        window.jQuery(icon).trigger('click');
                    } else if (${attempts % 2 === 1}) {
                        icon.click();
                    }
                }
                const cards = document.querySelectorAll('#rm_print_characters_block .character_select');
                const block = document.getElementById('rm_print_characters_block');
                let firstHeight = 0;
                for (let i = 0; i < Math.min(cards.length, 5); i++) {
                    const h = Math.round(cards[i].getBoundingClientRect().height);
                    if (h > firstHeight) firstHeight = h;
                }
                return {
                    cardCount: cards.length,
                    blockHeight: block ? Math.round(block.getBoundingClientRect().height) : 0,
                    firstHeight,
                    panelDisplay: panel ? getComputedStyle(panel).display : 'missing',
                    panelClosed: panel ? panel.classList.contains('closedDrawer') : true,
                    hasScrollHook: typeof window.__ST_IS_SCROLLING__ !== 'undefined',
                };
            })()`.replace('attemptsArg === 1', String(attempts === 1)));

            if (stats.cardCount > 0 && stats.firstHeight > 10 && stats.panelDisplay !== 'none' && !stats.panelClosed) {
                break;
            }
            await new Promise((r) => setTimeout(r, 220));
        }

        assert.ok(stats.cardCount > 0, `Character list rendered 0 cards (panelDisplay=${stats.panelDisplay}, closed=${stats.panelClosed})`);
        assert.ok(
            stats.firstHeight > 10,
            `First character card height collapsed (${stats.firstHeight}px, panelDisplay=${stats.panelDisplay}, closed=${stats.panelClosed}, blockH=${stats.blockHeight}px)`,
        );
        assert.equal(stats.hasScrollHook, true, 'ST-SpeedBoost scroll hook missing');

        const fatal = filterFatalEvents(br.getEvents());
        assert.equal(fatal.js.length, 0, `Uncaught JS exceptions:\n${fatal.js.join('\n')}`);
        assert.equal(fatal.http.length, 0, `Core HTTP 4xx/5xx errors:\n${fatal.http.join('\n')}`);
        assert.equal(fatal.loadFails.length, 0, `Network load failures:\n${fatal.loadFails.join('\n')}`);

        return `Mở ST cách ly (${srv.isolated ? 'temp dataRoot' : 'root'}) OK: ${stats.cardCount} thẻ hiện rõ (h=${stats.firstHeight}px), 0 lỗi JS/HTTP`;
    },
};

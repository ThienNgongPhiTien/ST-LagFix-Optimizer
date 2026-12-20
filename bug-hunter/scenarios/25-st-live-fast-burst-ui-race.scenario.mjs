export default {
    id: '25-st-live-fast-burst-ui-race',
    title: 'Vòng 2 tốc độ tối đa (0ms nghỉ): Đổi thẻ liên hoàn, cuộn gắt, mở/đóng nhanh Extension & chatu8',
    group: 'live-browser',
    requiresRealSt: true,
    requiresLiveServer: true,
    requiresBrowser: true,
    timeoutMs: 45000,
    async run(ctx) {
        const { assert, getLiveServer, getBrowser, ensurePageReady, filterFatalEvents, scaleTimeout, reportProgress } = ctx;
        const srv = await getLiveServer();
        const br = await getBrowser();
        if (!srv || !br) ctx.skip('Không có trình duyệt Chrome/Edge hoặc server sống');

        await ensurePageReady(br, srv);
        br.clearEvents();
        reportProgress?.('Vòng 2 (Max-Speed 0ms): Thao tác dồn dập săn lỗi race UI...', 1, 4);

        // Open character drawer with 0ms pause
        if (typeof br.realClick === 'function') {
            await br.realClick('#rightNavDrawerIcon', { pauseMs: 0 }).catch(() => {});
        }
        await br.evaluate(`(() => {
            const icon = document.getElementById('rightNavDrawerIcon');
            const panel = document.getElementById('right-nav-panel');
            if (panel && (panel.classList.contains('closedDrawer') || getComputedStyle(panel).display === 'none') && icon) {
                icon.click();
            }
        })()`);

        const cardPick = await br.evaluate(`(() => {
            const stCtx = window.SillyTavern?.getContext?.();
            const chars = Array.isArray(stCtx?.characters) ? stCtx.characters : [];
            const rows = Array.from(document.querySelectorAll('#rm_print_characters_block .character_select'));
            const picks = [];
            for (let i = 0; i < Math.min(rows.length, 6) && picks.length < 3; i++) {
                const chid = Number(rows[i].getAttribute('data-chid'));
                const meta = Number.isFinite(chid) ? chars[chid] : null;
                if (meta && !/asmr/i.test(meta.name || '')) {
                    const attr = rows[i].getAttribute('data-chid');
                    picks.push({
                        chid,
                        selector: attr !== null ? '#rm_print_characters_block .character_select[data-chid="' + attr + '"]' : '',
                        name: meta.name || ('Card ' + chid),
                    });
                }
            }
            return picks;
        })()`, scaleTimeout(8000));

        reportProgress?.('Vòng 2: Đổi nhanh liên tiếp ' + cardPick.length + ' thẻ (0ms pause)...', 2, 4);
        for (const c of cardPick) {
            let clicked = false;
            if (c.selector && typeof br.realClick === 'function') {
                const res = await br.realClick(c.selector, { pauseMs: 0 }).catch(() => ({ ok: false }));
                clicked = Boolean(res?.ok);
            }
            if (!clicked) {
                await br.evaluate(`(() => {
                    const stCtx = window.SillyTavern?.getContext?.();
                    if (typeof stCtx?.selectCharacterById === 'function') stCtx.selectCharacterById(${c.chid});
                })()`).catch(() => {});
            }
        }

        // Wait briefly for the final switched card to settle so UI isn't blank after rapid switches
        await new Promise((r) => setTimeout(r, 650));

        // Burst varied up/down wheel scroll on #chat (6 cycles rapid alternating slow/fast, 0ms pause)
        reportProgress?.('Vòng 2: Cuộn lên xuống #chat đa tốc độ (6 lượt)...', 3, 4);
        if (typeof br.realVariedScroll === 'function') {
            await br.realVariedScroll('#chat', { cycles: 6, fastOnly: true }).catch(() => false);
        } else if (typeof br.realWheelScroll === 'function') {
            await br.realWheelScroll('#chat', { steps: 10, deltaY: -420, pauseMs: 0 }).catch(() => false);
            await br.realWheelScroll('#chat', { steps: 10, deltaY: 420, pauseMs: 0 }).catch(() => false);
        }

        // Burst open/close st-chatu8 modal & extension drawers at 0ms pause
        reportProgress?.('Vòng 2: Mở/đóng nhanh st-chatu8 & Extension drawers...', 4, 4);
        const burstCheck = await br.evaluate(`(async () => {
            const chModal = document.getElementById('ch-settings-modal');
            let modalFinalH = null;
            if (chModal && typeof window.showChatuSettingsPanel === 'function') {
                for (let k = 0; k < 3; k++) {
                    window.showChatuSettingsPanel();
                    const closeBtn = document.getElementById('ch-settings-modal-close');
                    if (k < 2) {
                        if (closeBtn) closeBtn.click();
                        else chModal.style.display = 'none';
                    }
                }
                await new Promise(r => requestAnimationFrame(r));
                await new Promise(r => setTimeout(r, 120));
                modalFinalH = Math.round(chModal.getBoundingClientRect().height);
                const closeBtn = document.getElementById('ch-settings-modal-close');
                if (closeBtn) closeBtn.click();
                else chModal.style.display = 'none';
            }

            const extIcon = document.querySelector('#extensions-settings-button .drawer-icon');
            if (extIcon && extIcon.classList.contains('closedIcon')) extIcon.click();
            const topDrawers = Array.from(document.querySelectorAll('#extensions_settings .inline-drawer, #extensions_settings2 .inline-drawer'))
                .filter(dr => !dr.parentElement?.closest('.inline-drawer'))
                .slice(0, 5);
            let toggled = 0;
            for (const dr of topDrawers) {
                const tg = dr.querySelector(':scope > .inline-drawer-toggle, :scope > .inline-drawer-header .inline-drawer-toggle') || dr.querySelector('.inline-drawer-toggle');
                if (tg && tg.offsetParent !== null) {
                    tg.click();
                    tg.click();
                    toggled++;
                }
            }
            if (extIcon && !extIcon.classList.contains('closedIcon')) extIcon.click();

            const mesCount = document.querySelectorAll('#chat .mes .mes_text').length;
            const toasts = Array.from(document.querySelectorAll('.toast-error .toast-message')).map(e => e.textContent.trim()).filter(Boolean);
            return { modalFinalH, toggled, mesCount, toasts };
        })()`, scaleTimeout(12000));

        const fatal = filterFatalEvents(br.getEvents());
        const fatalToasts = (burstCheck.toasts || []).filter((msg) => !/Mandatory prompts exceed the context size|Không tìm thấy Lorebook bảng|A greeting message is required to initialize variables/i.test(msg));
        if (burstCheck.modalFinalH !== null) {
            assert.ok(burstCheck.modalFinalH > 50, `st-chatu8 modal collapsed after rapid burst (h=${burstCheck.modalFinalH}px)`);
        }
        assert.equal(fatalToasts.length, 0, `Error toast(s) during fast burst: ${fatalToasts.join(' | ')}`);
        assert.equal(fatal.js.length, 0, `JS exceptions during fast burst:\n${fatal.js.join('\n')}`);
        assert.equal(fatal.http.length, 0, `Core HTTP errors during fast burst:\n${fatal.http.join('\n')}`);

        return `Vòng 2 tốc độ tối đa (0ms nghỉ): chuyển ${cardPick.length} thẻ + cuộn lên xuống 6 lượt + 3 chu kỳ chatu8 + ${burstCheck.toggled} ext drawers — 0 lỗi JS/kẹt UI`;
    },
};

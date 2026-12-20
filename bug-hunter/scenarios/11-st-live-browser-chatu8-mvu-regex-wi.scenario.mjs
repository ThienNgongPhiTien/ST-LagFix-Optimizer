export default {
    id: '11-st-live-browser-chatu8-mvu-regex-wi',
    title: 'Kiểm tra st-chatu8, MVU/Stop-Guard, cuộn Tab Regex & mở/tìm thật trong Worldbook Editor',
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

        await ensurePageReady(br, srv);
        br.clearEvents();

        // 1. Check st-chatu8 opening + #chat overflow-anchor + MVU Stop Guard
        const phase1 = await br.evaluate(`(async () => {
            const chat = document.getElementById('chat');
            let chatOverflow = '';
            // Isolate optional user-installed steady-read stylesheet so Scenario 11 verifies core ST / ST-SpeedBoost itself does not lock #chat overflow-anchor
            const userSteadyStyle = document.getElementById('st-stream-steady-read-css');
            const prevUserSteadyDisabled = userSteadyStyle ? userSteadyStyle.disabled : false;
            try {
                if (userSteadyStyle) userSteadyStyle.disabled = true;
                chatOverflow = chat ? getComputedStyle(chat).overflowAnchor : '';
            } finally {
                if (userSteadyStyle) userSteadyStyle.disabled = prevUserSteadyDisabled;
            }
            const chatu8 = document.getElementById('st-chatu8-settings');
            const chModal = document.getElementById('ch-settings-modal');

            let openModalQuarantined = false;
            let openModalHeight = null;
            let openModalDiag = '';
            const modalWaitDeadline = Date.now() + ${scaleTimeout(2000)};
            while (Date.now() < modalWaitDeadline) {
                if (document.getElementById('ch-settings-modal') && typeof window.showChatuSettingsPanel === 'function') break;
                await new Promise(r => setTimeout(r, 80));
            }
            const activeChModal = document.getElementById('ch-settings-modal') || chModal;
            if (activeChModal) {
                const prevDisplay = activeChModal.style.display;
                if (typeof window.showChatuSettingsPanel === 'function') window.showChatuSettingsPanel();
                else activeChModal.style.display = 'grid';
                const openDeadline = Date.now() + ${scaleTimeout(2000)};
                while (Date.now() < openDeadline) {
                    await new Promise(r => setTimeout(r, 60));
                    await new Promise(r => requestAnimationFrame(r));
                    const h = Math.round(activeChModal.getBoundingClientRect().height);
                    if (h > 50 && !activeChModal.classList.contains('st-v8-quarantined')) {
                        openModalHeight = h;
                        break;
                    }
                    openModalHeight = h;
                }
                openModalQuarantined = activeChModal.classList.contains('st-v8-quarantined');
                openModalDiag = 'display=' + getComputedStyle(activeChModal).display + ',cls=' + activeChModal.className + ',children=' + activeChModal.childNodes.length + ',hasFn=' + (typeof window.showChatuSettingsPanel === 'function');
                const closeBtn = document.getElementById('ch-settings-modal-close');
                if (closeBtn) closeBtn.click();
                else activeChModal.style.display = prevDisplay || 'none';
            }

            const hasMvuStopFn = typeof window.__ST_HAS_ACTIVE_TH_GEN__ === 'function';
            const hasStopBtn = Boolean(document.getElementById('mes_stop'));
            return {
                chatOverflow,
                chatu8Quarantined: chatu8 ? chatu8.classList.contains('st-v8-quarantined') : false,
                openModalQuarantined,
                openModalHeight,
                openModalDiag,
                hasMvuStopFn,
                hasStopBtn,
            };
        })()`, scaleTimeout(15000));

        // 2. Open Extensions drawer via real click -> inspect Regex container & wheel-scroll #saved_regex_scripts
        if (typeof br.realClick === 'function') {
            const extClosed = await br.evaluate(`Boolean(document.querySelector('#extensions-settings-button .drawer-icon.closedIcon'))`).catch(() => false);
            if (extClosed) {
                await br.realClick('#extensions-settings-button .drawer-icon', { pauseMs: 280, label: 'Mở Tab Extension & Regex' }).catch(() => {});
            }
            if (typeof br.realVariedScroll === 'function') {
                await br.realVariedScroll('#saved_regex_scripts', { cycles: 5, fastOnly: false }).catch(() => false);
            } else {
                await br.realWheelScroll('#saved_regex_scripts', { steps: 4, deltaY: 220, pauseMs: 35 }).catch(() => false);
            }
        }
        const regexRes = await br.evaluate(`(async () => {
            const extIcon = document.querySelector('#extensions-settings-button .drawer-icon');
            if (extIcon && extIcon.classList.contains('closedIcon')) {
                if (typeof window.jQuery === 'function') window.jQuery(extIcon).trigger('click');
                else extIcon.click();
            }
            await new Promise(r => setTimeout(r, 280));
            const regexContainer = document.getElementById('regex_container');
            const list = document.getElementById('saved_regex_scripts');
            if (list) {
                list.scrollTop = 200;
                list.dispatchEvent(new Event('scroll'));
                await new Promise(r => requestAnimationFrame(r));
                list.scrollTop = 0;
            }
            const regexRows = list ? list.querySelectorAll('.regex-script-label, .regex_script_name').length : 0;
            if (extIcon && !extIcon.classList.contains('closedIcon')) extIcon.click();
            return { hasRegexContainer: Boolean(regexContainer), regexRows };
        })()`);

        // 3. Open World Info drawer via real click -> select a real book via jQuery trigger('change') -> wait until DOM entries appear -> search
        if (typeof br.realClick === 'function') {
            const wiClosed = await br.evaluate(`(() => {
                const i = document.querySelector('#WI-SP-button .drawer-icon');
                const p = document.getElementById('WorldInfo');
                return Boolean((i && i.classList.contains('closedIcon')) || (p && p.classList.contains('closedDrawer')));
            })()`).catch(() => false);
            if (wiClosed) {
                await br.realClick('#WI-SP-button .drawer-icon', { pauseMs: 280, label: 'Mở Worldbook Editor' }).catch(() => {});
            }
        }
        const nonEmptyWorlds = srv.sandboxMeta?.nonEmptyWorlds || [];
        const wiRes = await br.evaluate(`(async () => {
            const preferredNonEmpty = ${JSON.stringify(nonEmptyWorlds)};
            const wiIcon = document.querySelector('#WI-SP-button .drawer-icon');
            const wiPanel = document.getElementById('WorldInfo');
            if (wiIcon && (wiIcon.classList.contains('closedIcon') || (wiPanel && wiPanel.classList.contains('closedDrawer')))) {
                if (typeof window.jQuery === 'function') window.jQuery(wiIcon).trigger('click');
                else wiIcon.click();
            }
            const selWaitEnd = Date.now() + ${scaleTimeout(4000)};
            while (Date.now() < selWaitEnd) {
                const s = document.getElementById('world_editor_select');
                if (s && s.options && s.options.length > 1) break;
                await new Promise(r => setTimeout(r, 120));
            }
            const sel = document.getElementById('world_editor_select');
            const optCount = sel ? sel.options.length : 0;
            let loadedEntries = 0;
            let afterSearchEntries = 0;
            let selectedName = '';

            if (sel && sel.options.length > 0) {
                let targetOpt = null;
                if (preferredNonEmpty.length > 0) {
                    for (let i = 0; i < sel.options.length; i++) {
                        const o = sel.options[i];
                        if (o && o.value !== '' && !o.disabled && preferredNonEmpty.includes(o.text || '')) {
                            targetOpt = o;
                            break;
                        }
                    }
                }
                if (!targetOpt) {
                    for (let i = 0; i < sel.options.length; i++) {
                        const o = sel.options[i];
                        if (o && o.value !== '' && !o.disabled) {
                            targetOpt = o;
                            break;
                        }
                    }
                }
                if (targetOpt) {
                    selectedName = targetOpt.text || '';
                    if (typeof window.jQuery === 'function') {
                        window.jQuery(sel).val(targetOpt.value).trigger('change');
                    } else {
                        sel.value = targetOpt.value;
                        sel.dispatchEvent(new Event('change', { bubbles: true }));
                    }
                    const loadDeadline = Date.now() + ${scaleTimeout(8000)};
                    while (Date.now() < loadDeadline) {
                        loadedEntries = document.querySelectorAll('#world_popup_entries_list .world_entry').length;
                        if (loadedEntries > 0) break;
                        await new Promise(r => setTimeout(r, 140));
                    }

                    const searchEl = document.getElementById('world_info_search');
                    if (searchEl) {
                        searchEl.value = 'a';
                        if (typeof window.jQuery === 'function') window.jQuery(searchEl).trigger('input');
                        else searchEl.dispatchEvent(new Event('input', { bubbles: true }));
                        await new Promise(r => setTimeout(r, 250));
                        searchEl.value = '';
                        if (typeof window.jQuery === 'function') window.jQuery(searchEl).trigger('input');
                        else searchEl.dispatchEvent(new Event('input', { bubbles: true }));
                        await new Promise(r => setTimeout(r, 200));
                    }
                    afterSearchEntries = document.querySelectorAll('#world_popup_entries_list .world_entry').length;
                    loadedEntries = Math.max(loadedEntries, afterSearchEntries);
                }
            }
            if (wiIcon && !wiIcon.classList.contains('closedIcon')) wiIcon.click();
            return { optCount, selectedName, loadedEntries };
        })()`, scaleTimeout(28000));

        const fatal = filterFatalEvents(br.getEvents());
        assert.notEqual(phase1.chatOverflow, 'none', '#chat must not set overflow-anchor: none');
        assert.equal(phase1.chatu8Quarantined, false, '#st-chatu8-settings must NEVER get st-v8-quarantined');
        assert.equal(phase1.openModalQuarantined, false, '#ch-settings-modal kept st-v8-quarantined when opened');
        if (phase1.openModalHeight !== null) {
            assert.ok(phase1.openModalHeight > 50, `#ch-settings-modal collapsed (${phase1.openModalHeight}px; ${phase1.openModalDiag})`);
        }
        assert.equal(phase1.hasStopBtn, true, '#mes_stop missing from DOM');
        assert.equal(phase1.hasMvuStopFn, true, '_stMvuStopGuardV906 missing from ST-SpeedBoost');
        assert.equal(regexRes.hasRegexContainer, true, '#regex_container missing');
        const sandboxWorlds = srv.sandboxMeta?.sampleWorlds || [];
        if (sandboxWorlds.length > 0 && wiRes.selectedName && nonEmptyWorlds.includes(wiRes.selectedName)) {
            assert.ok(wiRes.loadedEntries > 0, `Worldbook "${wiRes.selectedName}" failed to render entries into DOM (0 mục)`);
        }
        assert.equal(fatal.js.length, 0, `JS exceptions across chatu8/Regex/WI:\n${fatal.js.join('\n')}`);
        assert.equal(fatal.http.length, 0, `Core HTTP errors across chatu8/Regex/WI:\n${fatal.http.join('\n')}`);

        return `st-chatu8 OK (h=${phase1.openModalHeight ?? 'n/a'}px), MVU StopGuard OK, Regex cuộn OK, Worldbook mở "${wiRes.selectedName || 'trống'}" (${wiRes.loadedEntries} mục DOM), 0 lỗi JS`;
    },
};

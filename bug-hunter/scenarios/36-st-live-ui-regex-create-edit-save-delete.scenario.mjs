export default {
    id: '36-st-live-ui-regex-create-edit-save-delete',
    title: 'UI Thật: Tab Regex tạo quy tắc mới → Sửa → Lưu trên danh sách ảo hóa → F5 → Xóa sạch',
    group: 'live-browser',
    requiresRealSt: true,
    requiresLiveServer: true,
    requiresBrowser: true,
    timeoutMs: 90000,
    async run(ctx) {
        const { assert, getLiveServer, getBrowser, ensurePageReady, filterFatalEvents, scaleTimeout } = ctx;
        const _t = typeof scaleTimeout === 'function' ? scaleTimeout : (ms) => ms;
        const srv = await getLiveServer();
        const br = await getBrowser();
        if (!srv || !br) ctx.skip('Thiếu server sống hoặc trình duyệt thật');

        const ts = Date.now();
        const regexName = `BH_UI_Regex_${ts}`;
        const editedRegexName = `BH_UI_Regex_Edited_${ts}`;

        const openRegexPanel = async () => {
            await br.evaluate(`(() => {
                document.querySelectorAll('dialog.popup[open] .popup-button-cancel').forEach((b) => b.click());
                document.querySelectorAll('#toast-container .toast').forEach((t) => { t.style.pointerEvents = 'none'; });
            })()`).catch(() => {});
            const extClosed = await br.evaluate(`document.getElementById('rm_extensions_block')?.classList.contains('closedDrawer') === true`);
            if (extClosed) {
                await br.realClick('#extensions-settings-button .drawer-icon', { pauseMs: 320, label: 'Mở ngăn Extensions' });
                const stillClosed = await br.evaluate(`document.getElementById('rm_extensions_block')?.classList.contains('closedDrawer') === true`);
                if (stillClosed) {
                    await br.evaluate(`(() => {
                        const toggle = document.querySelector('#extensions-settings-button .drawer-toggle') || document.querySelector('#extensions-settings-button .drawer-icon');
                        if (window.jQuery && toggle) window.jQuery(toggle).trigger('click');
                        else toggle?.click?.();
                    })()`);
                }
            }
            await br.waitFor(`Boolean(document.getElementById('open_regex_editor'))`, _t(8000));
            await br.evaluate(`(() => {
                const drawer = document.querySelector('.regex_settings .inline-drawer');
                const content = drawer?.querySelector('.inline-drawer-content');
                const toggle = drawer?.querySelector('.inline-drawer-toggle');
                if (toggle && content && getComputedStyle(content).display === 'none') toggle.click();
                document.getElementById('open_regex_editor')?.scrollIntoView?.({ block: 'center', behavior: 'instant' });
            })()`);
            await new Promise((r) => setTimeout(r, 300));
        };

        try {
            await ensurePageReady(br, srv);
            br.clearEvents();
            await openRegexPanel();

            // 1. Click #open_regex_editor (+ Global), fill form, and click popup Save (.popup-button-ok)
            await br.realClick('#open_regex_editor', { pauseMs: 300, label: 'Mở tạo Regex mới' });
            await br.waitFor(`Boolean(document.querySelector('dialog.popup[open] .regex_script_name'))`, _t(6000));

            await br.evaluate(`(() => {
                const dlg = document.querySelector('dialog.popup[open]');
                const nameEl = dlg.querySelector('.regex_script_name');
                const findEl = dlg.querySelector('.find_regex');
                const repEl = dlg.querySelector('.regex_replace_string');
                nameEl.value = '${regexName}';
                findEl.value = '/bh_regex_probe_${ts}/g';
                repEl.value = 'Đã thay thế Tiếng Việt OK';
                for (const el of [nameEl, findEl, repEl]) {
                    el.dispatchEvent(new Event('input', { bubbles: true }));
                }
                const aiCb = dlg.querySelector('input[name="replace_position"][value="2"]');
                if (aiCb && !aiCb.checked) aiCb.checked = true;
            })()`);

            const createOkRc = await br.realClick('dialog.popup[open] .popup-button-ok', { pauseMs: 350, label: 'Lưu Regex mới' });
            if (createOkRc?.covered || (await br.evaluate(`Boolean(document.querySelector('dialog.popup[open] .regex_script_name'))`))) {
                await br.evaluate(`document.querySelector('dialog.popup[open] .popup-button-ok')?.click?.()`);
            }
            await br.waitFor(`!document.querySelector('dialog.popup[open] .regex_script_name')`, _t(4000)).catch(() => {});
            await new Promise((r) => setTimeout(r, 300));

            // 2. Verify created in extension_settings.regex AND edit its name via UI
            const createdCheck = await br.evaluate(`(() => {
                const list = window.SillyTavern?.getContext?.()?.extensionSettings?.regex || [];
                const hit = list.find((s) => s && s.scriptName === '${regexName}');
                return hit ? { found: true, id: hit.id } : { found: false };
            })()`);
            assert.equal(createdCheck.found, true, `Regex "${regexName}" missing after popup Save`);

            // Click edit button on the row (scroll virtualized #rm_extensions_block so the bottom of #saved_regex_scripts mounts)
            await br.evaluate(`(async () => {
                const root = document.getElementById('rm_extensions_block') || document.getElementById('regex_container');
                const list = document.getElementById('saved_regex_scripts');
                if (root && list) {
                    const rootRect = root.getBoundingClientRect();
                    const listRect = list.getBoundingClientRect();
                    const listBottomInRoot = root.scrollTop + (listRect.top - rootRect.top) + list.scrollHeight;
                    root.scrollTop = Math.max(0, listBottomInRoot - root.clientHeight + 80);
                    root.dispatchEvent(new Event('scroll'));
                    await new Promise((r) => requestAnimationFrame(r));
                    await new Promise((r) => requestAnimationFrame(r));
                    await new Promise((r) => setTimeout(r, 150));
                }
            })()`);

            const rowSelector = `#saved_regex_scripts [id="${createdCheck.id}"] .edit_existing_regex`;
            await br.waitFor(`Boolean(document.querySelector(${JSON.stringify(rowSelector)}))`, _t(8000));
            await br.realClick(rowSelector, { pauseMs: 300, label: 'Mở sửa Regex vừa tạo' });
            await br.waitFor(`Boolean(document.querySelector('dialog.popup[open] .regex_script_name'))`, _t(6000));
            await br.evaluate(`(() => {
                const nameEl = document.querySelector('dialog.popup[open] .regex_script_name');
                nameEl.value = '${editedRegexName}';
                nameEl.dispatchEvent(new Event('input', { bubbles: true }));
            })()`);
            const editOkRc = await br.realClick('dialog.popup[open] .popup-button-ok', { pauseMs: 350, label: 'Lưu sửa Regex' });
            if (editOkRc?.covered || (await br.evaluate(`Boolean(document.querySelector('dialog.popup[open] .regex_script_name'))`))) {
                await br.evaluate(`document.querySelector('dialog.popup[open] .popup-button-ok')?.click?.()`);
            }
            await br.waitFor(`!document.querySelector('dialog.popup[open] .regex_script_name')`, _t(4000)).catch(() => {});
            await br.evaluate(`window.SillyTavern?.getContext?.()?.saveSettingsDebounced?.()`, 5000).catch(() => {});

            const editPersistDeadline = Date.now() + _t(10000);
            while (Date.now() < editPersistDeadline) {
                const settingsRes = await srv.http.postJson('/api/settings/get', {}).then((r) => r.json()).catch(() => null);
                const parsed = typeof settingsRes?.settings === 'string'
                    ? (() => { try { return JSON.parse(settingsRes.settings); } catch { return {}; } })()
                    : (settingsRes?.settings || {});
                const list = parsed?.extension_settings?.regex;
                if (Array.isArray(list) && list.some((s) => s && s.id === createdCheck.id && s.scriptName === editedRegexName)) {
                    break;
                }
                await new Promise((r) => setTimeout(r, 250));
            }

            // 3. Reload F5 and verify edited Regex persisted cleanly
            await ensurePageReady(br, srv, { forceReload: true });
            await openRegexPanel();

            const afterF5 = await br.evaluate(`(() => {
                const list = window.SillyTavern?.getContext?.()?.extensionSettings?.regex || [];
                const hit = list.find((s) => s && (s.id === '${createdCheck.id}' || s.scriptName === '${editedRegexName}'));
                return hit ? { ok: true, name: hit.scriptName, id: hit.id } : { ok: false };
            })()`);
            assert.equal(afterF5.ok, true, `Regex edit "${editedRegexName}" did not survive F5`);
            assert.equal(afterF5.name, editedRegexName, `Expected "${editedRegexName}", got "${afterF5.name}"`);

            // 4. Delete the Regex via UI .delete_regex + confirm
            await br.evaluate(`(async () => {
                const root = document.getElementById('rm_extensions_block') || document.getElementById('regex_container');
                const list = document.getElementById('saved_regex_scripts');
                if (root && list) {
                    const rootRect = root.getBoundingClientRect();
                    const listRect = list.getBoundingClientRect();
                    const listBottomInRoot = root.scrollTop + (listRect.top - rootRect.top) + list.scrollHeight;
                    root.scrollTop = Math.max(0, listBottomInRoot - root.clientHeight + 80);
                    root.dispatchEvent(new Event('scroll'));
                    await new Promise((r) => requestAnimationFrame(r));
                    await new Promise((r) => requestAnimationFrame(r));
                    await new Promise((r) => setTimeout(r, 150));
                }
            })()`);
            const delBtnSel = `#saved_regex_scripts [id="${afterF5.id}"] .delete_regex`;
            await br.waitFor(`Boolean(document.querySelector(${JSON.stringify(delBtnSel)}))`, _t(8000));
            const delRc = await br.realClick(delBtnSel, { pauseMs: 300, label: 'Bấm Xóa Regex' });
            if (delRc?.covered || !(await br.evaluate(`Boolean(document.querySelector('dialog.popup[open] .popup-button-ok'))`))) {
                await br.evaluate(`document.querySelector(${JSON.stringify(delBtnSel)})?.click?.()`);
            }
            await br.waitFor(`Boolean(document.querySelector('dialog.popup[open] .popup-button-ok'))`, _t(6000));
            const delOkRc = await br.realClick('dialog.popup[open] .popup-button-ok', { pauseMs: 350, label: 'Xác nhận Xóa Regex' });
            if (delOkRc?.covered || (await br.evaluate(`Boolean(document.querySelector('dialog.popup[open] .popup-button-ok'))`))) {
                await br.evaluate(`document.querySelector('dialog.popup[open] .popup-button-ok')?.click?.()`);
            }
            await br.waitFor(`!document.querySelector('dialog.popup[open]')`, _t(4000)).catch(() => {});

            const delPersistDeadline = Date.now() + _t(8000);
            while (Date.now() < delPersistDeadline) {
                const settingsRes = await srv.http.postJson('/api/settings/get', {}).then((r) => r.json()).catch(() => null);
                const parsed = typeof settingsRes?.settings === 'string'
                    ? (() => { try { return JSON.parse(settingsRes.settings); } catch { return {}; } })()
                    : (settingsRes?.settings || {});
                const list = parsed?.extension_settings?.regex;
                if (Array.isArray(list) && !list.some((s) => s && (s.id === afterF5.id || s.scriptName === editedRegexName))) {
                    break;
                }
                await new Promise((r) => setTimeout(r, 250));
            }

            const deletedCheck = await br.evaluate(`(() => {
                const list = window.SillyTavern?.getContext?.()?.extensionSettings?.regex || [];
                return !list.some((s) => s && (s.id === '${afterF5.id}' || s.scriptName === '${editedRegexName}'));
            })()`);
            assert.equal(deletedCheck, true, 'Deleted Regex script still exists in extensionSettings.regex');

            // 5. Regression Check (_stRegexSectionVisFixV1121): Inside an active card with >=38 Global+Scoped scripts (>28 budget),
            //    scrolling down to Preset Scripts MUST mount visible Preset rows instead of starving #saved_preset_scripts to 0 rows.
            ctx.reportProgress?.('Step 5.1: selecting lightweight card...');
            const presetVisName = `BH_Preset_Vis_${ts}`;
            const charSelected = await br.evaluate(`(async () => {
                const ctx = window.SillyTavern?.getContext?.();
                if (!ctx || !Array.isArray(ctx.characters) || ctx.characters.length === 0) return false;
                if (ctx.characterId === undefined && typeof ctx.selectCharacterById === 'function') {
                    let pickIdx = ctx.characters.findIndex((c) => c && c.avatar === 'default_Assistant.png');
                    if (pickIdx < 0) {
                        let bestScore = Infinity;
                        for (let i = 0; i < ctx.characters.length; i++) {
                            const c = ctx.characters[i];
                            if (!c) continue;
                            const regLen = Array.isArray(c.data?.extensions?.regex_scripts) ? c.data.extensions.regex_scripts.length : 0;
                            const mesLen = String(c.data?.first_mes || '').length;
                            const score = regLen * 100000 + mesLen;
                            if (score < bestScore) {
                                bestScore = score;
                                pickIdx = i;
                            }
                        }
                    }
                    if (pickIdx < 0) pickIdx = 0;
                    await ctx.selectCharacterById(pickIdx, { switchMenu: false });
                }
                document.querySelectorAll('dialog.popup[open] .popup-button-cancel').forEach((b) => b.click());
                return ctx.characterId !== undefined;
            })()`, 25000);

            let presetVisChecked = false;
            let presetVisMounted = 0;
            let presetTotalDom = 0;
            if (charSelected) {
                await openRegexPanel();

                // Pad in-memory Global (>=24) + Scoped (>=14) BEFORE saving temp Preset via UI so saveRegexScript -> loadRegexScripts() loads all 3 sections naturally!
                const padOk = await br.evaluate(`(() => {
                    const ctx = window.SillyTavern?.getContext?.();
                    const gList = ctx?.extensionSettings?.regex;
                    const ch = ctx?.characters?.[ctx?.characterId];
                    if (!Array.isArray(gList) || !ch) return false;
                    if (!ch.data) ch.data = {};
                    if (!ch.data.extensions) ch.data.extensions = {};
                    const origScopedExisted = Array.isArray(ch.data.extensions.regex_scripts);
                    const origScoped = origScopedExisted ? [...ch.data.extensions.regex_scripts] : null;
                    if (!origScopedExisted) ch.data.extensions.regex_scripts = [];
                    const sList = ch.data.extensions.regex_scripts;
                    window.__bhRegexPadBackup = { origGlobalLen: gList.length, origScopedExisted, origScoped };
                    const makeDummy = (id, name) => ({
                        id, scriptName: name, findRegex: '', replaceString: '', trimStrings: [],
                        placement: [2], disabled: true, markdownOnly: false, promptOnly: false,
                        runOnEdit: false, substituteRegex: 0, minDepth: null, maxDepth: null,
                    });
                    for (let i = gList.length; i < 24; i++) gList.push(makeDummy('bh_g_pad_' + i, 'BH Global Pad ' + i));
                    for (let i = sList.length; i < 14; i++) sList.push(makeDummy('bh_s_pad_' + i, 'BH Scoped Pad ' + i));
                    return true;
                })()`);

                const hasOpenPresetBtn = await br.evaluate(`Boolean(document.getElementById('open_preset_editor'))`);
                let createdTempPreset = false;
                if (hasOpenPresetBtn) {
                    ctx.reportProgress?.('Step 5.2: create temp preset script...');
                    await br.realClick('#open_preset_editor', { pauseMs: 280, label: 'Tạo Preset Regex kiểm tra hiển thị' });
                    const dlgReady = await br.waitFor(`Boolean(document.querySelector('dialog.popup[open] .regex_script_name'))`, _t(4000)).then(() => true).catch(() => false);
                    if (dlgReady) {
                        await br.evaluate(`(() => {
                            const dlg = document.querySelector('dialog.popup[open]');
                            const nameEl = dlg.querySelector('.regex_script_name');
                            const findEl = dlg.querySelector('.find_regex');
                            const repEl = dlg.querySelector('.regex_replace_string');
                            nameEl.value = '${presetVisName}';
                            findEl.value = '/bh_preset_vis_${ts}/g';
                            repEl.value = 'Preset OK';
                            for (const el of [nameEl, findEl, repEl]) el.dispatchEvent(new Event('input', { bubbles: true }));
                        })()`);
                        const okRc = await br.realClick('dialog.popup[open] .popup-button-ok', { pauseMs: 300, label: 'Lưu Preset Regex tạm' });
                        if (okRc?.covered || (await br.evaluate(`Boolean(document.querySelector('dialog.popup[open] .regex_script_name'))`))) {
                            await br.evaluate(`document.querySelector('dialog.popup[open] .popup-button-ok')?.click?.()`);
                        }
                        await br.waitFor(`!document.querySelector('dialog.popup[open] .regex_script_name')`, _t(4000)).catch(() => {});
                        createdTempPreset = true;
                    }
                }

                await new Promise((r) => setTimeout(r, 250));
                ctx.reportProgress?.('Step 5.3: scroll to Preset Scripts & verify rows...');
                const visProbe = await br.evaluate(`(async () => {
                    const root = document.getElementById('rm_extensions_block') || document.getElementById('regex_container');
                    const presetEl = document.getElementById('saved_preset_scripts');
                    if (!root || !presetEl) return { skipped: true };
                    const totalPresetScripts = presetEl.style.minHeight ? parseInt(presetEl.style.minHeight, 10) : 0;
                    if (presetEl.children.length === 0 && totalPresetScripts === 0) {
                        return { skipped: true };
                    }
                    const rootRect = root.getBoundingClientRect();
                    const pRect = presetEl.getBoundingClientRect();
                    root.scrollTop = Math.max(0, root.scrollTop + (pRect.top - rootRect.top) - 40);
                    root.dispatchEvent(new Event('scroll'));
                    await new Promise((r) => setTimeout(r, 250));

                    const presetMounted = presetEl.querySelectorAll('.regex-script-label').length;
                    const totalDom = document.querySelectorAll('#regex_container .regex-script-label').length;
                    return { skipped: false, presetMounted, totalDom };
                })()`);

                if (padOk) {
                    await br.evaluate(`(() => {
                        const bk = window.__bhRegexPadBackup;
                        const ctx = window.SillyTavern?.getContext?.();
                        if (!bk || !ctx) return;
                        const gList = ctx.extensionSettings?.regex;
                        const ch = ctx.characters?.[ctx.characterId];
                        if (Array.isArray(gList)) gList.splice(bk.origGlobalLen);
                        if (ch?.data?.extensions) {
                            if (bk.origScopedExisted) ch.data.extensions.regex_scripts = bk.origScoped;
                            else delete ch.data.extensions.regex_scripts;
                        }
                        delete window.__bhRegexPadBackup;
                    })()`).catch(() => {});
                }

                if (createdTempPreset) {
                    const pDelSel = `#saved_preset_scripts .regex-script-label:has(.regex_script_name[title="${presetVisName}"]) .delete_regex`;
                    const hasDel = await br.waitFor(`Boolean(document.querySelector(${JSON.stringify(pDelSel)}))`, _t(4000)).then(() => true).catch(() => false);
                    if (hasDel) {
                        const pDelRc = await br.realClick(pDelSel, { pauseMs: 250, label: 'Xóa Preset Regex tạm' });
                        if (pDelRc?.covered || !(await br.evaluate(`Boolean(document.querySelector('dialog.popup[open] .popup-button-ok'))`))) {
                            await br.evaluate(`document.querySelector(${JSON.stringify(pDelSel)})?.click?.()`);
                        }
                        await br.waitFor(`Boolean(document.querySelector('dialog.popup[open] .popup-button-ok'))`, _t(4000)).catch(() => {});
                        await br.evaluate(`document.querySelector('dialog.popup[open] .popup-button-ok')?.click?.()`).catch(() => {});
                        await br.waitFor(`!document.querySelector('dialog.popup[open]')`, _t(4000)).catch(() => {});
                    }
                }

                if (visProbe && !visProbe.skipped) {
                    presetVisChecked = true;
                    presetVisMounted = visProbe.presetMounted;
                    presetTotalDom = visProbe.totalDom;
                    assert.ok(visProbe.presetMounted > 0, `Preset Regex Scripts hidden inside card when Global+Scoped >= 38 scripts (mounted=${visProbe.presetMounted})`);
                    assert.ok(visProbe.totalDom <= 28, `Regex total DOM exceeded 28 window budget (${visProbe.totalDom})`);
                }
            }

            const fatal = filterFatalEvents(br.getEvents());
            assert.equal(fatal.js.length, 0, `JS exceptions in UI Regex CRUD:\n${fatal.js.join('\n')}`);

            return `UI tạo "${regexName}" → sửa "${editedRegexName}" → F5 bền vững → Xóa sạch${presetVisChecked ? ` + Preset trong Card hiện ${presetVisMounted} dòng (tổng DOM ${presetTotalDom}<=28)` : ''}`;
        } finally {
            await br.evaluate(`(() => {
                const ctx = window.SillyTavern?.getContext?.();
                const list = ctx?.extensionSettings?.regex;
                if (Array.isArray(list)) {
                    const filtered = list.filter((s) => s && s.scriptName !== '${regexName}' && s.scriptName !== '${editedRegexName}');
                    if (filtered.length !== list.length) {
                        list.splice(0, list.length, ...filtered);
                        ctx.saveSettingsDebounced?.();
                    }
                }
            })()`).catch(() => {});
        }
    },
};

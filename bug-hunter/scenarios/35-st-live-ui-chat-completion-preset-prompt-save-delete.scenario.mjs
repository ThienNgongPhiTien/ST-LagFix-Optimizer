import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export default {
    id: '35-st-live-ui-chat-completion-preset-prompt-save-delete',
    title: 'UI Thật: Nhập Preset Chat Completion → Sửa Prompt + Bật/Tắt + Temperature → Ấn 💾 Lưu → F5 → Xóa Preset',
    group: 'crud',
    requiresRealSt: true,
    requiresLiveServer: true,
    requiresBrowser: true,
    timeoutMs: 65000,
    async run(ctx) {
        const { assert, getLiveServer, getBrowser, ensurePageReady, filterFatalEvents } = ctx;
        const srv = await getLiveServer();
        const br = await getBrowser();
        if (!srv || !br) ctx.skip('Thiếu server sống hoặc trình duyệt thật');

        const ts = Date.now();
        const presetName = `BH_UI_Preset_${ts}`;
        const tmpPresetPath = path.join(ctx.tempBaseDir || os.tmpdir(), `${presetName}.json`);
        const editedPromptText = `Prompt Chat Completion đã sửa & bấm Lưu 💾 tiếng Việt (${ts})`;
        let prevPresetName = null;
        let prevMainApi = null;

        const openLeftAiConfig = async () => {
            await br.evaluate(`(() => {
                document.querySelectorAll('dialog.popup[open] .popup-button-cancel').forEach((b) => b.click());
                document.querySelectorAll('#toast-container .toast').forEach((t) => { t.style.pointerEvents = 'none'; });
            })()`).catch(() => {});
            const closed = await br.evaluate(`document.getElementById('left-nav-panel')?.classList.contains('closedDrawer') === true`);
            if (closed) {
                await br.realClick('#ai-config-button .drawer-icon', { pauseMs: 350, label: 'Mở ngăn Chat Completion Preset' });
                const stillClosed = await br.evaluate(`document.getElementById('left-nav-panel')?.classList.contains('closedDrawer') === true`);
                if (stillClosed) {
                    await br.evaluate(`(() => {
                        const toggle = document.querySelector('#ai-config-button .drawer-toggle') || document.querySelector('#ai-config-button .drawer-icon');
                        if (window.jQuery && toggle) window.jQuery(toggle).trigger('click');
                        else toggle?.click?.();
                    })()`);
                }
            }
            await br.waitFor(`(() => {
                const p = document.getElementById('left-nav-panel');
                return Boolean(p && !p.classList.contains('closedDrawer') && document.getElementById('openai_preset_import_file'));
            })()`, 8000);
        };

        try {
            fs.writeFileSync(tmpPresetPath, JSON.stringify({
                temperature: 0.72,
                top_p: 0.9,
                openai_max_context: 16384,
                openai_max_tokens: 1024,
                prompts: [
                    {
                        identifier: 'main',
                        name: 'Main Prompt',
                        system_prompt: true,
                        role: 'system',
                        content: 'Default system marker.',
                    },
                    {
                        identifier: 'bh_main_prompt',
                        name: 'BH Main System Prompt',
                        system_prompt: false,
                        role: 'system',
                        content: 'Nội dung prompt ban đầu.',
                    },
                    {
                        identifier: 'bh_toggle_prompt',
                        name: 'BH Secondary Toggle Prompt',
                        system_prompt: false,
                        role: 'system',
                        content: 'Prompt phụ dùng để test bật/tắt.',
                    },
                    {
                        identifier: 'chatHistory',
                        name: 'Chat History',
                        system_prompt: false,
                        marker: true,
                    },
                ],
                prompt_order: [
                    {
                        character_id: 100000,
                        order: [
                            { identifier: 'main', enabled: true },
                            { identifier: 'bh_main_prompt', enabled: true },
                            { identifier: 'bh_toggle_prompt', enabled: true },
                            { identifier: 'chatHistory', enabled: true },
                        ],
                    },
                    {
                        character_id: 100001,
                        order: [
                            { identifier: 'main', enabled: true },
                            { identifier: 'bh_main_prompt', enabled: true },
                            { identifier: 'bh_toggle_prompt', enabled: true },
                            { identifier: 'chatHistory', enabled: true },
                        ],
                    },
                ],
            }, null, 2), 'utf8');

            await ensurePageReady(br, srv);
            br.clearEvents();
            await openLeftAiConfig();

            // Remember active API & OpenAI preset so sandbox stays clean
            const origState = await br.evaluate(`(() => {
                const apiSel = document.getElementById('main_api');
                const oaiSel = document.getElementById('settings_preset_openai');
                const prevApi = apiSel?.value || 'openai';
                const prevPreset = oaiSel?.selectedOptions?.[0]?.textContent || '';
                if (apiSel && apiSel.value !== 'openai') {
                    apiSel.value = 'openai';
                    if (window.jQuery) window.jQuery(apiSel).val('openai').trigger('change');
                    else apiSel.dispatchEvent(new Event('change', { bubbles: true }));
                }
                return { prevApi, prevPreset };
            })()`);
            prevMainApi = origState.prevApi;
            prevPresetName = origState.prevPreset;
            await br.waitFor(`Boolean(document.getElementById('settings_preset_openai'))`, 6000);

            // 1. Upload Preset JSON via real #openai_preset_import_file
            await br.uploadFile('#openai_preset_import_file', [tmpPresetPath]);
            await br.waitFor(`(() => {
                const sel = document.getElementById('settings_preset_openai');
                return Boolean(sel && Array.from(sel.options).some((o) => (o.textContent || o.text || '').includes('${presetName}')));
            })()`, 10000);

            // Select imported preset
            await br.evaluate(`(() => {
                const sel = document.getElementById('settings_preset_openai');
                const opt = Array.from(sel.options).find((o) => (o.textContent || o.text || '').includes('${presetName}'));
                if (opt) {
                    sel.value = opt.value;
                    if (window.jQuery) window.jQuery(sel).val(opt.value).trigger('change');
                    else sel.dispatchEvent(new Event('change', { bubbles: true }));
                }
            })()`);
            await br.waitFor(`Boolean(document.querySelector('#completion_prompt_manager [data-pm-identifier="bh_main_prompt"] .prompt-manager-edit-action'))`, 8000);

            // 2. Click Edit on bh_main_prompt -> change prompt content -> Save prompt popup
            const editBtnSel = '#completion_prompt_manager [data-pm-identifier="bh_main_prompt"] .prompt-manager-edit-action';
            await br.evaluate(`(() => {
                document.querySelector(${JSON.stringify(editBtnSel)})?.scrollIntoView?.({ block: 'center', behavior: 'instant' });
            })()`);
            await new Promise((r) => setTimeout(r, 150));
            const editRc = await br.realClick(editBtnSel, { pauseMs: 300, label: 'Mở sửa Prompt Preset' });
            const isPopupOpen = await br.evaluate(`(() => {
                const p = document.getElementById('completion_prompt_manager_popup');
                return Boolean(p && getComputedStyle(p).display !== 'none');
            })()`);
            if (!isPopupOpen || editRc?.covered) {
                await br.evaluate(`document.querySelector(${JSON.stringify(editBtnSel)})?.click?.()`);
            }
            await br.waitFor(`(() => {
                const p = document.getElementById('completion_prompt_manager_popup');
                const btn = document.getElementById('completion_prompt_manager_popup_entry_form_save');
                const ta = document.getElementById('completion_prompt_manager_popup_entry_form_prompt');
                return Boolean(p && getComputedStyle(p).display !== 'none' && ta && btn?.dataset?.pmPrompt === 'bh_main_prompt');
            })()`, 8000);

            await br.evaluate(`(() => {
                const ta = document.getElementById('completion_prompt_manager_popup_entry_form_prompt');
                ta.value = '${editedPromptText}';
                if (window.jQuery) window.jQuery(ta).val('${editedPromptText}').trigger('input').trigger('change');
                else {
                    ta.dispatchEvent(new Event('input', { bubbles: true }));
                    ta.dispatchEvent(new Event('change', { bubbles: true }));
                }
            })()`);
            await new Promise((r) => setTimeout(r, 150));
            await br.realClick('#completion_prompt_manager_popup_entry_form_save', { pauseMs: 300, label: 'Lưu chỉnh sửa Prompt' });
            const stillOpenPopup = await br.evaluate(`(() => {
                const p = document.getElementById('completion_prompt_manager_popup');
                return Boolean(p && p.classList.contains('openDrawer'));
            })()`);
            if (stillOpenPopup) {
                await br.evaluate(`document.getElementById('completion_prompt_manager_popup_entry_form_save')?.click?.()`);
            }
            await br.waitFor(`(() => {
                const p = document.getElementById('completion_prompt_manager_popup');
                return !p || (!p.classList.contains('openDrawer') && getComputedStyle(p).display === 'none');
            })()`, 6000);

            // 3. Toggle secondary prompt enabled->disabled & adjust temperature -> click real Save Preset button #update_oai_preset
            const toggleSel = '#completion_prompt_manager [data-pm-identifier="bh_toggle_prompt"] .prompt-manager-toggle-action';
            const toggleFlipped = async () => await br.evaluate(`(() => {
                const row = document.querySelector('#completion_prompt_manager [data-pm-identifier="bh_toggle_prompt"]');
                const btn = row?.querySelector('.prompt-manager-toggle-action');
                if (!row || !btn) return false;
                return btn.classList.contains('disabled')
                    || btn.getAttribute('aria-pressed') === 'false'
                    || row.classList.contains('disabled')
                    || btn.classList.contains('fa-toggle-off');
            })()`);
            await br.realClick(toggleSel, { pauseMs: 250, label: 'Tắt/bật 1 Prompt' });
            if (!(await toggleFlipped())) {
                await br.evaluate(`(() => {
                    const el = document.querySelector(${JSON.stringify(toggleSel)});
                    if (window.jQuery && el) window.jQuery(el).trigger('click');
                    else el?.click?.();
                })()`);
                await new Promise((r) => setTimeout(r, 200));
            }
            await br.evaluate(`(() => {
                const t = document.getElementById('temp_openai');
                if (t) {
                    t.value = '0.88';
                    if (window.jQuery) window.jQuery(t).val('0.88').trigger('input').trigger('change');
                    else {
                        t.dispatchEvent(new Event('input', { bubbles: true }));
                        t.dispatchEvent(new Event('change', { bubbles: true }));
                    }
                }
            })()`);
            await new Promise((r) => setTimeout(r, 350));

            await br.realClick('#update_oai_preset', { pauseMs: 350, label: 'Ấn nút 💾 Lưu Preset' });
            // Handle confirmation dialog if ST shows overwrite prompt
            const hasPopup = await br.evaluate(`Boolean(document.querySelector('dialog.popup[open] .popup-button-ok'))`);
            if (hasPopup) {
                await br.realClick('dialog.popup[open] .popup-button-ok', { pauseMs: 300, label: 'Xác nhận Lưu Preset' });
            }
            const _scaleTimeout = typeof ctx.scaleTimeout === 'function' ? ctx.scaleTimeout : (ms) => ms;
            const saveDeadline = Date.now() + _scaleTimeout(12000);
            while (Date.now() < saveDeadline) {
                const checkRes = await srv.http.postJson('/api/presets/st-get-openai', { name: presetName }).then((r) => r.json()).catch(() => null);
                const sd = checkRes?.data || checkRes?.preset || checkRes;
                const mp = (sd?.prompts || []).find((p) => p && p.identifier === 'bh_main_prompt');
                const ord1 = (sd?.prompt_order || []).find((p) => p && Number(p.character_id) === 100001)?.order;
                const ord0 = (sd?.prompt_order || []).find((p) => p && Number(p.character_id) === 100000)?.order;
                const actOrd = ord1 || ord0 || sd?.prompt_order?.[0]?.order || [];
                const tr = actOrd.find((o) => o && o.identifier === 'bh_toggle_prompt');
                if (mp?.content === editedPromptText && Number(sd?.temperature) === 0.88 && tr?.enabled === false) {
                    break;
                }
                await new Promise((r) => setTimeout(r, 250));
            }

            // 4. Reload F5 and verify saved preset retained prompt edit + toggle + temperature!
            await ensurePageReady(br, srv, { forceReload: true });
            await openLeftAiConfig();

            await br.evaluate(`(() => {
                const sel = document.getElementById('settings_preset_openai');
                const opt = Array.from(sel.options).find((o) => (o.textContent || o.text || '').includes('${presetName}'));
                if (opt) {
                    sel.value = opt.value;
                    if (window.jQuery) window.jQuery(sel).val(opt.value).trigger('change');
                    else sel.dispatchEvent(new Event('change', { bubbles: true }));
                }
            })()`);
            await new Promise((r) => setTimeout(r, 500));

            const verifyServer = await (await srv.http.postJson('/api/presets/st-get-openai', { name: presetName })).json();
            const savedData = verifyServer?.data || verifyServer?.preset || verifyServer;
            const mainPrompt = (savedData?.prompts || []).find((p) => p && p.identifier === 'bh_main_prompt');
            assert.equal(mainPrompt?.content, editedPromptText, `Prompt edited in UI did not persist after #update_oai_preset + F5 (got "${mainPrompt?.content}")`);
            assert.equal(Number(savedData?.temperature), 0.88, `Preset temperature did not persist after #update_oai_preset + F5 (got ${savedData?.temperature})`);
            const order100001 = (savedData?.prompt_order || []).find((p) => p && Number(p.character_id) === 100001)?.order;
            const order100000 = (savedData?.prompt_order || []).find((p) => p && Number(p.character_id) === 100000)?.order;
            const activeOrder = order100001 || order100000 || savedData?.prompt_order?.[0]?.order || [];
            const toggleRow = activeOrder.find((o) => o && o.identifier === 'bh_toggle_prompt');
            assert.equal(toggleRow?.enabled, false, `Prompt toggle state did not persist after #update_oai_preset + F5 (${JSON.stringify(toggleRow)})`);

            // 5. Click real #delete_oai_preset + confirm popup to delete Preset
            await br.realClick('#delete_oai_preset', { pauseMs: 250, label: 'Bấm Xóa Preset' });
            await br.waitFor(`Boolean(document.querySelector('dialog.popup[open] .popup-button-ok'))`, 6000);
            await br.realClick('dialog.popup[open] .popup-button-ok', { pauseMs: 350, label: 'Xác nhận Xóa Preset' });

            await br.waitFor(`(() => {
                const sel = document.getElementById('settings_preset_openai');
                return sel && !Array.from(sel.options).some((o) => (o.textContent || o.text || '').includes('${presetName}'));
            })()`, 8000);

            const fatal = filterFatalEvents(br.getEvents());
            assert.equal(fatal.js.length, 0, `JS exceptions in UI Preset CRUD:\n${fatal.js.join('\n')}`);

            return `UI nhập Preset "${presetName}", sửa Prompt + tắt mục + temp=0.88 → ấn 💾 Lưu → F5 khớp 100% & bấm Xóa sạch`;
        } finally {
            try { fs.unlinkSync(tmpPresetPath); } catch {}
            await srv.http.postJson('/api/presets/delete', { apiId: 'openai', name: presetName }).catch(() => {});
            await br.evaluate(`(() => {
                const oaiSel = document.getElementById('settings_preset_openai');
                if (oaiSel && ${JSON.stringify(prevPresetName || '')}) {
                    const opt = Array.from(oaiSel.options).find((o) => o.textContent === ${JSON.stringify(prevPresetName || '')});
                    if (opt) {
                        oaiSel.value = opt.value;
                        if (window.jQuery) window.jQuery(oaiSel).val(opt.value).trigger('change');
                    }
                }
                const apiSel = document.getElementById('main_api');
                if (apiSel && ${JSON.stringify(prevMainApi || '')} && apiSel.value !== ${JSON.stringify(prevMainApi || '')}) {
                    apiSel.value = ${JSON.stringify(prevMainApi || '')};
                    if (window.jQuery) window.jQuery(apiSel).val(apiSel.value).trigger('change');
                }
            })()`).catch(() => {});
            await ensurePageReady(br, srv, { forceReload: true }).catch(() => {});
        }
    },
};

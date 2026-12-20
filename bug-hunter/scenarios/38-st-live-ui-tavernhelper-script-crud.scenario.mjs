export default {
    id: '38-st-live-ui-tavernhelper-script-crud',
    title: 'TavernHelper (JS-Slash-Runner): Mở bảng Script → Tạo / Sửa / Lưu Script → F5 → Xóa sạch',
    group: 'live-browser',
    requiresRealSt: true,
    requiresLiveServer: true,
    requiresBrowser: true,
    timeoutMs: 50000,
    async run(ctx) {
        const { assert, getLiveServer, getBrowser, ensurePageReady, filterFatalEvents } = ctx;
        const srv = await getLiveServer();
        const br = await getBrowser();
        if (!srv || !br) ctx.skip('Thiếu server sống hoặc trình duyệt thật');

        await ensurePageReady(br, srv, { forceReload: true });
        br.clearEvents();

        const detectTh = await br.evaluate(`(() => {
            const ctx = window.SillyTavern?.getContext?.();
            const ext = ctx?.extensionSettings?.tavern_helper;
            const hasThObj = Boolean(window.TavernHelper);
            const hasScriptsStore = Boolean(ext && ext.script && Array.isArray(ext.script.scripts));
            const panelText = document.getElementById('extensions_settings')?.textContent || '';
            const hasDrawer = Boolean(ext || hasThObj || /酒馆助手|Tavern Helper|JS-Slash-Runner/i.test(panelText));
            return { hasThObj, hasScriptsStore, hasDrawer };
        })()`);

        if (!detectTh.hasDrawer && !detectTh.hasThObj && !detectTh.hasScriptsStore) {
            ctx.skip('SillyTavern chưa cài hoặc chưa bật TavernHelper (JS-Slash-Runner)');
        }

        const ts = Date.now();
        const scriptId = `bh_th_script_${ts}`;
        const scriptName = `BH_TH_Script_${ts}`;
        const editedName = `BH_TH_Script_Edited_${ts}`;
        const editedCode = `// Bug Hunter TH probe ${ts}\nconsole.debug('BH_TH_SAFE_OK');`;

        const openThDrawer = async () => {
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
            await br.evaluate(`(() => {
                const drawers = Array.from(document.querySelectorAll('#extensions_settings .inline-drawer, #extensions_settings2 .inline-drawer'));
                const thDrawer = drawers.find((d) => /酒馆助手|Tavern\\s*Helper/i.test(d.textContent || ''));
                if (thDrawer) {
                    const content = thDrawer.querySelector('.inline-drawer-content');
                    const toggle = thDrawer.querySelector('.inline-drawer-toggle');
                    if (toggle && content && getComputedStyle(content).display === 'none') toggle.click();
                }
            })()`);
            await new Promise((r) => setTimeout(r, 250));
        };

        try {
            await openThDrawer();

            // 1. Create test script via TavernHelper flat Script schema + saveSettingsDebounced
            const createRes = await br.evaluate(`(async () => {
                const ctx = window.SillyTavern?.getContext?.();
                const evName = ctx.event_types?.SETTINGS_UPDATED || 'settings_updated';
                const waitSave = () => new Promise((resolve) => {
                    const tid = setTimeout(() => resolve(false), 15000);
                    const done = () => { clearTimeout(tid); resolve(true); };
                    if (typeof ctx.eventSource?.once === 'function') ctx.eventSource.once(evName, done);
                    else setTimeout(done, 1500);
                });

                const entry = {
                    type: 'script',
                    enabled: false,
                    name: '${scriptName}',
                    id: '${scriptId}',
                    content: '// BH initial ${ts}',
                    info: 'Kịch bản kiểm thử Bug Hunter',
                    button: { enabled: false, buttons: [] },
                    data: {},
                    export_with: { data: true, button: true },
                };

                const th = window.TavernHelper;
                let method = 'extensionSettings';
                if (th && typeof th.getScriptTrees === 'function' && typeof th.replaceScriptTrees === 'function') {
                    method = 'TavernHelper.replaceScriptTrees';
                    const trees = th.getScriptTrees({ type: 'global' }) || [];
                    const p = waitSave();
                    await th.replaceScriptTrees([...trees, entry], { type: 'global' });
                    ctx.saveSettingsDebounced?.();
                    await p;
                } else {
                    const ext = ctx.extensionSettings.tavern_helper ||= {};
                    ext.script ||= {};
                    ext.script.scripts ||= [];
                    const p = waitSave();
                    ext.script.scripts.push(entry);
                    ctx.saveSettingsDebounced?.();
                    await p;
                }
                return { ok: true, method };
            })()`, 20000);
            assert.equal(createRes.ok, true, 'Failed to create TavernHelper script');

            // 2. Edit the created script & save again
            const editRes = await br.evaluate(`(async () => {
                const ctx = window.SillyTavern?.getContext?.();
                const evName = ctx.event_types?.SETTINGS_UPDATED || 'settings_updated';
                const waitSave = () => new Promise((resolve) => {
                    const tid = setTimeout(() => resolve(false), 15000);
                    const done = () => { clearTimeout(tid); resolve(true); };
                    if (typeof ctx.eventSource?.once === 'function') ctx.eventSource.once(evName, done);
                    else setTimeout(done, 1500);
                });

                const matchNode = (node) => node && (
                    node.id === '${scriptId}'
                    || node.name === '${scriptName}'
                    || node.value?.id === '${scriptId}'
                    || node.value?.name === '${scriptName}'
                );

                const th = window.TavernHelper;
                if (th && typeof th.getScriptTrees === 'function' && typeof th.replaceScriptTrees === 'function') {
                    const trees = (th.getScriptTrees({ type: 'global' }) || []).map((node) => {
                        if (!matchNode(node)) return node;
                        if (node.value) {
                            return { ...node, value: { ...node.value, name: '${editedName}', content: ${JSON.stringify(editedCode)} } };
                        }
                        return { ...node, name: '${editedName}', content: ${JSON.stringify(editedCode)} };
                    });
                    const p = waitSave();
                    await th.replaceScriptTrees(trees, { type: 'global' });
                    ctx.saveSettingsDebounced?.();
                    await p;
                } else {
                    const scripts = ctx.extensionSettings.tavern_helper.script.scripts;
                    const item = scripts.find(matchNode);
                    if (!item) return { ok: false, reason: 'script missing before edit' };
                    if (item.value) {
                        item.value.name = '${editedName}';
                        item.value.content = ${JSON.stringify(editedCode)};
                    } else {
                        item.name = '${editedName}';
                        item.content = ${JSON.stringify(editedCode)};
                    }
                    const p = waitSave();
                    ctx.saveSettingsDebounced?.();
                    await p;
                }
                return { ok: true };
            })()`, 20000);
            assert.equal(editRes.ok, true, editRes.reason || 'Failed to edit TavernHelper script');

            // Ensure edited script actually flushed to server settings.json before F5
            const saveDeadline = Date.now() + 8000;
            while (Date.now() < saveDeadline) {
                const sr = await (await srv.http.postJson('/api/settings/get', {})).json();
                const parsed = typeof sr?.settings === 'string' ? JSON.parse(sr.settings) : (sr?.settings || {});
                const list = parsed?.extension_settings?.tavern_helper?.script?.scripts || [];
                if (list.some((s) => s && (s.name === editedName || s.value?.name === editedName))) break;
                await new Promise((r) => setTimeout(r, 250));
            }

            // 3. Reload F5 and verify edited TavernHelper script survived
            await ensurePageReady(br, srv, { forceReload: true });
            await openThDrawer();

            const afterF5 = await br.evaluate(`(() => {
                const ctx = window.SillyTavern?.getContext?.();
                const matchNode = (s) => s && (
                    s.id === '${scriptId}'
                    || s.name === '${editedName}'
                    || s.value?.id === '${scriptId}'
                    || s.value?.name === '${editedName}'
                );
                const rawList = ctx?.extensionSettings?.tavern_helper?.script?.scripts || [];
                const hit = rawList.find(matchNode);
                const thList = window.TavernHelper?.getScriptTrees?.({ type: 'global' }) || [];
                const thHit = thList.find(matchNode);
                const found = hit || thHit;
                return {
                    ok: Boolean(found),
                    name: found?.value?.name || found?.name || '',
                    content: found?.value?.content || found?.content || '',
                };
            })()`);
            assert.equal(afterF5.ok, true, `TavernHelper script "${editedName}" did not survive F5`);
            assert.equal(afterF5.name, editedName);
            assert.ok(afterF5.content.includes('BH_TH_SAFE_OK'), 'TavernHelper script content corrupted after F5');

            // 4. Delete test script & verify removal after save
            await br.evaluate(`(async () => {
                const ctx = window.SillyTavern?.getContext?.();
                const evName = ctx.event_types?.SETTINGS_UPDATED || 'settings_updated';
                const waitSave = () => new Promise((resolve) => {
                    const tid = setTimeout(() => resolve(false), 15000);
                    const done = () => { clearTimeout(tid); resolve(true); };
                    if (typeof ctx.eventSource?.once === 'function') ctx.eventSource.once(evName, done);
                    else setTimeout(done, 1500);
                });
                const isNotTarget = (s) => s && !(
                    s.id === '${scriptId}'
                    || s.name === '${scriptName}'
                    || s.name === '${editedName}'
                    || s.value?.id === '${scriptId}'
                    || s.value?.name === '${scriptName}'
                    || s.value?.name === '${editedName}'
                );
                const th = window.TavernHelper;
                if (th && typeof th.getScriptTrees === 'function' && typeof th.replaceScriptTrees === 'function') {
                    const next = (th.getScriptTrees({ type: 'global' }) || []).filter(isNotTarget);
                    const p = waitSave();
                    await th.replaceScriptTrees(next, { type: 'global' });
                    ctx.saveSettingsDebounced?.();
                    await p;
                } else {
                    const list = ctx?.extensionSettings?.tavern_helper?.script?.scripts;
                    if (Array.isArray(list)) {
                        const filtered = list.filter(isNotTarget);
                        const p = waitSave();
                        list.splice(0, list.length, ...filtered);
                        ctx.saveSettingsDebounced?.();
                        await p;
                    }
                }
            })()`, 20000);

            const afterDel = await br.evaluate(`(() => {
                const rawList = window.SillyTavern?.getContext?.()?.extensionSettings?.tavern_helper?.script?.scripts || [];
                return !rawList.some((s) => s && (s.id === '${scriptId}' || s.name === '${editedName}' || s.value?.id === '${scriptId}'));
            })()`);
            assert.equal(afterDel, true, 'Deleted TavernHelper script still present');

            const fatal = filterFatalEvents(br.getEvents());
            assert.equal(fatal.js.length, 0, `JS exceptions in TavernHelper Script CRUD:\n${fatal.js.join('\n')}`);

            return `TavernHelper (${createRes.method}): Tạo "${scriptName}" → Sửa "${editedName}" → F5 bền vững & Xóa sạch`;
        } finally {
            await br.evaluate(`(() => {
                const ctx = window.SillyTavern?.getContext?.();
                const list = ctx?.extensionSettings?.tavern_helper?.script?.scripts;
                if (Array.isArray(list)) {
                    const next = list.filter((s) => (s?.value?.id || s?.id) !== '${scriptId}');
                    if (next.length !== list.length) {
                        list.splice(0, list.length, ...next);
                        ctx.saveSettingsDebounced?.();
                    }
                }
            })()`).catch(() => {});
        }
    },
};

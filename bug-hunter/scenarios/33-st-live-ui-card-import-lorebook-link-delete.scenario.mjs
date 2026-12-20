import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MINIMAL_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

export default {
    id: '33-st-live-ui-card-import-lorebook-link-delete',
    title: 'UI Thật: Nạp Card PNG qua nút chọn file → Gắn Primary & Additional Lorebooks → F5 → Bấm Xóa Card',
    group: 'crud',
    requiresRealSt: true,
    requiresLiveServer: true,
    requiresBrowser: true,
    timeoutMs: 60000,
    async run(ctx) {
        const { assert, repoRoot, getLiveServer, getBrowser, ensurePageReady, filterFatalEvents, scaleTimeout } = ctx;
        const srv = await getLiveServer();
        const br = await getBrowser();
        if (!srv || !br) ctx.skip('Thiếu server sống hoặc trình duyệt thật');

        const ensureRightPanelOpen = async () => {
            const isClosed = await br.evaluate(`(() => {
                const icon = document.getElementById('rightNavDrawerIcon');
                const panel = document.getElementById('right-nav-panel');
                return Boolean(!panel || panel.classList.contains('closedDrawer') || getComputedStyle(panel).display === 'none' || (icon && icon.classList.contains('closedIcon')));
            })()`, 4000).catch(() => false);
            if (!isClosed) return;
            await br.realClick('#rightNavDrawerIcon', { pauseMs: 280, label: 'Mở danh sách thẻ' }).catch(() => {});
            const stillClosed = await br.evaluate(`(() => {
                const panel = document.getElementById('right-nav-panel');
                return Boolean(!panel || panel.classList.contains('closedDrawer') || getComputedStyle(panel).display === 'none');
            })()`, 4000).catch(() => false);
            if (stillClosed) {
                await br.evaluate(`(() => {
                    const icon = document.getElementById('rightNavDrawerIcon');
                    if (window.jQuery && icon) window.jQuery(icon).trigger('click');
                    else icon?.click?.();
                })()`, 4000).catch(() => {});
            }
            await br.waitFor(`(() => {
                const panel = document.getElementById('right-nav-panel');
                return Boolean(panel && !panel.classList.contains('closedDrawer') && getComputedStyle(panel).display !== 'none');
            })()`, scaleTimeout(8000));
        };

        const { writeCardJsonToPng } = await import(
            pathToFileURL(path.join(repoRoot, 'modules/png-utils.mjs')).href
        );

        const ts = Date.now();
        const cardTitle = `BH_UICard_${ts}`;
        const priLore = `bh_ui_pri_lore_${ts}`;
        const extLore = `bh_ui_ext_lore_${ts}`;
        const tmpPngPath = path.join(ctx.tempBaseDir || os.tmpdir(), `${cardTitle}.png`);
        let avatarFile = null;

        try {
            // Seed 2 temp lorebooks in isolated sandbox for Primary + Additional linking
            for (const bookName of [priLore, extLore]) {
                const res = await srv.http.postJson('/api/worldinfo/edit', {
                    name: bookName,
                    data: {
                        entries: {
                            0: { uid: 0, key: ['ui_link_key'], content: `Lore ${bookName}`, enabled: true, order: 100 },
                        },
                    },
                });
                assert.equal(res.status, 200, `Seed lorebook ${bookName} HTTP ${res.status}`);
            }

            const cardV2 = {
                spec: 'chara_card_v2',
                spec_version: '2.0',
                data: {
                    name: cardTitle,
                    description: 'Thẻ kiểm thử UI Import + Primary/Additional Lorebooks + Delete',
                    first_mes: `Xin chào từ ${cardTitle}`,
                    tags: ['bug-hunter'],
                },
            };
            const pngBuf = writeCardJsonToPng(Buffer.from(MINIMAL_PNG_B64, 'base64'), JSON.stringify(cardV2));
            fs.writeFileSync(tmpPngPath, pngBuf);

            await ensurePageReady(br, srv, { forceReload: true });
            br.clearEvents();

            // 1. Open right nav panel and upload PNG file through real #character_import_file
            await ensureRightPanelOpen();
            await br.waitFor(`Boolean(document.getElementById('character_import_file'))`, scaleTimeout(6000));

            await br.uploadFile('#character_import_file', [tmpPngPath]);

            // Wait for card to appear in characters list
            await br.waitFor(`(() => {
                const ctx = window.SillyTavern?.getContext?.();
                return Boolean((ctx?.characters || []).some((c) => c && c.name === '${cardTitle}'));
            })()`, scaleTimeout(12000));

            // Find avatar filename & select card
            avatarFile = await br.evaluate(`(async () => {
                const ctx = window.SillyTavern?.getContext?.();
                const idx = (ctx.characters || []).findIndex((c) => c && c.name === '${cardTitle}');
                if (idx < 0) return null;
                const av = ctx.characters[idx].avatar;
                await ctx.selectCharacterById(idx, { switchMenu: true });
                return av;
            })()`, scaleTimeout(15000));
            assert.ok(avatarFile, `Không thấy ${cardTitle} sau khi nạp file qua #character_import_file`);

            await br.waitFor(`(() => {
                const delBtn = document.getElementById('delete_button');
                return Boolean(delBtn && getComputedStyle(delBtn).display !== 'none');
            })()`, scaleTimeout(8000));

            // 2. Open "Link to World Info" popup & link Primary + Additional Lorebooks
            await br.evaluate(`(() => {
                const sel = document.getElementById('char-management-dropdown');
                const opt = document.getElementById('set_character_world');
                if (sel && opt) {
                    opt.selected = true;
                    sel.value = opt.value;
                    if (window.jQuery) window.jQuery(sel).val(opt.value).trigger('change');
                    else sel.dispatchEvent(new Event('change', { bubbles: true }));
                }
            })()`);
            // Popup.show() binds onOpen (handlePrimaryWorldSelect) only after removing the [opening] attribute!
            await br.waitFor(`Boolean(document.querySelector('dialog.popup:has(.character_world_info_selector)[open]:not([opening])'))`, scaleTimeout(10000));
            await new Promise((r) => setTimeout(r, 120));

            const linked = await br.evaluate(`(async () => {
                const dlg = document.querySelector('dialog.popup:has(.character_world_info_selector)');
                const priSel = dlg?.querySelector('.character_world_info_selector');
                const extSel = dlg?.querySelector('.character_extra_world_info_selector');
                if (!priSel || !extSel) return { ok: false, reason: 'missing selectors' };
                const findVal = (sel, text) => Array.from(sel.options).find((o) => o.text === text || o.textContent === text)?.value ?? null;
                const priVal = findVal(priSel, '${priLore}');
                const extVal = findVal(extSel, '${extLore}');
                if (priVal === null || extVal === null) {
                    return { ok: false, reason: 'lore option missing', priVal, extVal };
                }
                priSel.value = priVal;
                if (window.jQuery) window.jQuery(priSel).val(priVal).trigger('change');
                else priSel.dispatchEvent(new Event('change', { bubbles: true }));

                for (const opt of extSel.options) {
                    opt.selected = (opt.value === extVal);
                }
                if (window.jQuery) window.jQuery(extSel).val([extVal]).trigger('change');
                else extSel.dispatchEvent(new Event('change', { bubbles: true }));

                await new Promise((r) => setTimeout(r, 150));
                return { ok: true, priVal, extVal };
            })()`);
            assert.equal(linked.ok, true, `Không gắn được Lorebook vào Card: ${JSON.stringify(linked)}`);

            // Click OK first, then wait for BOTH character PNG metadata (Primary Lorebook) & settings.json (charLore) to flush to disk
            const charFileKey = avatarFile.replace(/\.png$/i, '');
            const linkOkRc = await br.realClick('dialog.popup:has(.character_world_info_selector) .popup-button-ok', { pauseMs: 300, label: 'Lưu gắn Lorebook' });
            if (linkOkRc?.covered || (await br.evaluate(`Boolean(document.querySelector('dialog.popup:has(.character_world_info_selector)[open]'))`))) {
                await br.evaluate(`document.querySelector('dialog.popup:has(.character_world_info_selector) .popup-button-ok')?.click?.()`);
            }
            await br.waitFor(`!document.querySelector('dialog.popup:has(.character_world_info_selector)[open]')`, 4000).catch(() => {});
            await br.evaluate(`window.SillyTavern?.getContext?.()?.saveSettingsDebounced?.()`, 5000);

            const persistDeadline = Date.now() + scaleTimeout(12000);
            let lastPriSaved = false;
            let lastExtSaved = false;
            let lastServerWorld = '';
            while (Date.now() < persistDeadline) {
                const [charRes, settingsRes] = await Promise.all([
                    srv.http.postJson('/api/characters/get', { avatar_url: avatarFile }).then((r) => r.json()).catch(() => null),
                    srv.http.postJson('/api/settings/get', {}).then((r) => r.json()).catch(() => null),
                ]);
                lastServerWorld = String(charRes?.data?.extensions?.world || '');
                lastPriSaved = lastServerWorld === priLore;
                const parsed = typeof settingsRes?.settings === 'string'
                    ? (() => { try { return JSON.parse(settingsRes.settings); } catch { return {}; } })()
                    : (settingsRes?.settings || {});
                const charLoreEntryPre = (parsed?.world_info_settings?.world_info?.charLore || []).find((e) => e && e.name === charFileKey);
                lastExtSaved = Array.isArray(charLoreEntryPre?.extraBooks) && charLoreEntryPre.extraBooks.includes(extLore);
                if (lastPriSaved && lastExtSaved) break;
                await new Promise((r) => setTimeout(r, 250));
            }
            assert.equal(lastPriSaved, true, `Primary Lorebook did not flush to server PNG before F5 (expected "${priLore}", got "${lastServerWorld}")`);
            assert.equal(lastExtSaved, true, `Additional Lorebook "${extLore}" did not flush to settings.json before F5`);

            // 3. Reload F5 and verify both Primary & Additional Lorebooks persisted in UI popup AND server settings
            await ensurePageReady(br, srv, { forceReload: true });
            const persistedCard = await br.evaluate(`(async () => {
                const ctx = window.SillyTavern?.getContext?.();
                const idx = (ctx.characters || []).findIndex((c) => c && c.avatar === '${avatarFile}');
                if (idx < 0) return { ok: false, reason: 'card missing after F5' };
                await ctx.selectCharacterById(idx, { switchMenu: true });
                const primaryWorld = ctx.characters[idx]?.data?.extensions?.world || '';
                const sel = document.getElementById('char-management-dropdown');
                const opt = document.getElementById('set_character_world');
                if (sel && opt) {
                    opt.selected = true;
                    sel.value = opt.value;
                    if (window.jQuery) window.jQuery(sel).val(opt.value).trigger('change');
                    else sel.dispatchEvent(new Event('change', { bubbles: true }));
                }
                return { ok: true, primaryWorld };
            })()`, 15000);
            assert.equal(persistedCard.ok, true, persistedCard.reason || 'F5 verify failed');
            assert.equal(persistedCard.primaryWorld, priLore, `Primary Lorebook lost after F5 (got "${persistedCard.primaryWorld}")`);

            await br.waitFor(`Boolean(document.querySelector('dialog.popup:has(.character_world_info_selector)[open]:not([opening])'))`, scaleTimeout(10000));
            const uiBooks = await br.evaluate(`(() => {
                const dlg = document.querySelector('dialog.popup:has(.character_world_info_selector)');
                const priSel = dlg?.querySelector('.character_world_info_selector');
                const extSel = dlg?.querySelector('.character_extra_world_info_selector');
                const priText = priSel?.selectedOptions?.[0]?.textContent || '';
                const extTexts = Array.from(extSel?.selectedOptions || []).map((o) => o.textContent || o.text);
                dlg?.querySelector('.popup-button-ok')?.click?.();
                return { priText, extTexts };
            })()`);
            await br.waitFor(`!document.querySelector('dialog.popup:has(.character_world_info_selector)[open]')`, scaleTimeout(4000)).catch(() => {});
            await new Promise((r) => setTimeout(r, 200));

            assert.equal(uiBooks.priText, priLore, `UI popup Primary Lorebook mismatch after F5 (got "${uiBooks.priText}")`);
            assert.ok(uiBooks.extTexts.includes(extLore), `Additional Lorebook "${extLore}" lost in UI popup after F5 (${JSON.stringify(uiBooks.extTexts)})`);

            const settingsRes = await (await srv.http.postJson('/api/settings/get', {})).json();
            const parsedSettings = typeof settingsRes?.settings === 'string' ? JSON.parse(settingsRes.settings) : (settingsRes?.settings || {});
            const charLoreEntry = (parsedSettings?.world_info_settings?.world_info?.charLore || []).find((e) => e && e.name === charFileKey);
            const extraBooks = charLoreEntry?.extraBooks || [];
            assert.ok(extraBooks.includes(extLore), `Additional Lorebook "${extLore}" missing in server charLore after F5 (${JSON.stringify(extraBooks)})`);

            // 4. Reopen #right-nav-panel if unpinned, then click #delete_button + confirm popup
            await ensureRightPanelOpen();
            await br.waitFor(`(() => {
                const delBtn = document.getElementById('delete_button');
                if (!delBtn || getComputedStyle(delBtn).display === 'none') return false;
                const r = delBtn.getBoundingClientRect();
                return r.width > 0 && r.height > 0;
            })()`, scaleTimeout(8000));
            const delRc = await br.realClick('#delete_button', { pauseMs: 250, label: 'Bấm Xóa Card' });
            if (!delRc?.ok || delRc?.covered || !(await br.evaluate(`Boolean(document.querySelector('dialog.popup[open] .popup-button-ok'))`))) {
                await ensureRightPanelOpen();
                await br.evaluate(`document.getElementById('delete_button')?.click?.()`);
            }
            await br.waitFor(`Boolean(document.querySelector('dialog.popup[open] .popup-button-ok'))`, scaleTimeout(8000));
            const delOkRc = await br.realClick('dialog.popup[open] .popup-button-ok', { pauseMs: 300, label: 'Xác nhận Xóa Card' });
            if (delOkRc?.covered || (await br.evaluate(`Boolean(document.querySelector('dialog.popup[open] .popup-button-ok'))`))) {
                await br.evaluate(`document.querySelector('dialog.popup[open] .popup-button-ok')?.click?.()`);
            }

            await br.waitFor(`(() => {
                const ctx = window.SillyTavern?.getContext?.();
                return !(ctx?.characters || []).some((c) => c && c.avatar === '${avatarFile}');
            })()`, scaleTimeout(10000));
            avatarFile = null;

            const fatal = filterFatalEvents(br.getEvents());
            assert.equal(fatal.js.length, 0, `JS exceptions in UI Card+Lorebook CRUD:\n${fatal.js.join('\n')}`);

            return `UI nạp "${cardTitle}.png", gắn Primary ("${priLore}") + Additional ("${extLore}"), F5 bền vững & bấm nút Xóa sạch`;
        } finally {
            try { fs.unlinkSync(tmpPngPath); } catch {}
            if (avatarFile) {
                await srv.http.postJson('/api/characters/delete', { avatar_url: avatarFile, delete_chats: true }).catch(() => {});
            }
            for (const bookName of [priLore, extLore]) {
                await srv.http.postJson('/api/worldinfo/delete', { name: bookName }).catch(() => {});
            }
            await ensurePageReady(br, srv, { forceReload: true }).catch(() => {});
        }
    },
};

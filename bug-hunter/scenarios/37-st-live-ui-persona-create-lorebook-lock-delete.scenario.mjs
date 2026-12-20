import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MINIMAL_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

export default {
    id: '37-st-live-ui-persona-create-lorebook-lock-delete',
    title: 'UI Thật: Tạo Persona mới → Sửa mô tả → Gắn Lorebook & Khóa theo Card → F5 → Xóa Persona',
    group: 'live-browser',
    requiresRealSt: true,
    requiresLiveServer: true,
    requiresBrowser: true,
    timeoutMs: 60000,
    async run(ctx) {
        const { assert, repoRoot, getLiveServer, getBrowser, ensurePageReady, filterFatalEvents, scaleTimeout } = ctx;
        const srv = await getLiveServer();
        const br = await getBrowser();
        if (!srv || !br) ctx.skip('Thiếu server sống hoặc trình duyệt thật');

        const { writeCardJsonToPng } = await import(
            pathToFileURL(path.join(repoRoot, 'modules/png-utils.mjs')).href
        );

        const ts = Date.now();
        const personaName = `BH_Persona_${ts}`;
        const personaDesc = `Mô tả Persona Tiếng Việt bền vững ♥ (${ts})`;
        const personaLore = `bh_persona_lore_${ts}`;
        const tempCardName = `BH_PersonaHost_${ts}`;
        let tempCardAvatar = null;
        let prevUserAvatar = null;
        let createdAvatarId = null;

        const openPersonaDrawer = async () => {
            await br.evaluate(`(() => {
                document.querySelectorAll('dialog.popup[open] .popup-button-cancel').forEach((b) => b.click());
                document.querySelectorAll('#toast-container .toast').forEach((t) => { t.style.pointerEvents = 'none'; });
            })()`).catch(() => {});
            const closed = await br.evaluate(`document.getElementById('PersonaManagement')?.classList.contains('closedDrawer') === true`);
            if (closed) {
                await br.realClick('#persona-management-button .drawer-icon', { pauseMs: 320, label: 'Mở ngăn Persona' });
                const stillClosed = await br.evaluate(`document.getElementById('PersonaManagement')?.classList.contains('closedDrawer') === true`);
                if (stillClosed) {
                    await br.evaluate(`(() => {
                        const toggle = document.querySelector('#persona-management-button .drawer-toggle') || document.querySelector('#persona-management-button .drawer-icon');
                        if (window.jQuery && toggle) window.jQuery(toggle).trigger('click');
                        else toggle?.click?.();
                    })()`);
                }
            }
            await br.waitFor(`(() => {
                const p = document.getElementById('PersonaManagement');
                return Boolean(p && !p.classList.contains('closedDrawer') && document.getElementById('create_dummy_persona'));
            })()`, scaleTimeout(8000));
        };

        try {
            // Seed a temp lorebook + lightweight host card (so persona lock never touches user's real cards)
            const loreRes = await srv.http.postJson('/api/worldinfo/edit', {
                name: personaLore,
                data: { entries: { 0: { uid: 0, key: ['persona_key'], content: 'Persona lorebook content', enabled: true, order: 100 } } },
            });
            assert.equal(loreRes.status, 200);

            const pngBuf = writeCardJsonToPng(
                Buffer.from(MINIMAL_PNG_B64, 'base64'),
                JSON.stringify({ spec: 'chara_card_v2', spec_version: '2.0', data: { name: tempCardName, first_mes: 'Hello Persona host', tags: ['bug-hunter'] } }),
            );
            const form = new FormData();
            form.append('avatar', new Blob([pngBuf], { type: 'image/png' }), `${tempCardName}.png`);
            form.append('file_type', 'png');
            form.append('preserved_name', tempCardName);
            const impRes = await srv.http.postForm('/api/characters/import', form);
            assert.equal(impRes.status, 200);
            const impJson = await impRes.json();
            tempCardAvatar = `${impJson.file_name}.png`;

            await ensurePageReady(br, srv, { forceReload: true });
            br.clearEvents();

            prevUserAvatar = await br.evaluate(`(async () => {
                const ctx = window.SillyTavern?.getContext?.();
                const oldAv = ctx?.powerUserSettings?.default_persona || '';
                await ctx.getCharacters();
                const idx = (ctx.characters || []).findIndex((c) => c && c.avatar === '${tempCardAvatar}');
                if (idx >= 0) await ctx.selectCharacterById(idx, { switchMenu: false });
                return oldAv;
            })()`, scaleTimeout(15000));

            await openPersonaDrawer();

            // 1. Click #create_dummy_persona, enter name, confirm OK
            await br.realClick('#create_dummy_persona', { pauseMs: 280, label: 'Tạo Persona mới' });
            await br.waitFor(`Boolean(document.querySelector('dialog.popup[open] .popup-input'))`, scaleTimeout(6000));

            await br.evaluate(`(() => {
                const dlg = document.querySelector('dialog.popup[open]');
                const inp = dlg.querySelector('.popup-input');
                inp.value = '${personaName}';
                inp.dispatchEvent(new Event('input', { bubbles: true }));
            })()`);
            await br.realClick('dialog.popup[open] .popup-button-ok', { pauseMs: 400, label: 'Xác nhận Tạo Persona' });

            await br.waitFor(`(() => {
                const ctx = window.SillyTavern?.getContext?.();
                const personas = ctx?.powerUserSettings?.personas || {};
                return Object.values(personas).includes('${personaName}');
            })()`, scaleTimeout(10000));

            createdAvatarId = await br.evaluate(`(() => {
                const personas = window.SillyTavern?.getContext?.()?.powerUserSettings?.personas || {};
                for (const [k, v] of Object.entries(personas)) {
                    if (v === '${personaName}') return k;
                }
                return null;
            })()`);
            assert.ok(createdAvatarId, 'Created persona avatarId not found in powerUserSettings.personas');

            // Wait for uploadUserAvatar() to render the DOM tile, then select it and wait until .selected is applied
            await br.waitFor(`Boolean(document.querySelector('#user_avatar_block .avatar-container[data-avatar-id="' + '${createdAvatarId}' + '"]'))`, scaleTimeout(10000));
            await br.evaluate(`(() => {
                const tile = document.querySelector('#user_avatar_block .avatar-container[data-avatar-id="' + '${createdAvatarId}' + '"]');
                if (tile && !tile.classList.contains('selected')) tile.click();
            })()`);
            await br.waitFor(`document.querySelector('#user_avatar_block .avatar-container[data-avatar-id="' + '${createdAvatarId}' + '"]')?.classList.contains('selected') === true`, scaleTimeout(6000));
            await new Promise((r) => setTimeout(r, 150));

            // 2. Edit #persona_description
            await br.evaluate(`(() => {
                const ta = document.getElementById('persona_description');
                if (ta) {
                    ta.value = '${personaDesc}';
                    if (window.jQuery) window.jQuery(ta).val('${personaDesc}').trigger('input').trigger('change');
                    else ta.dispatchEvent(new Event('input', { bubbles: true }));
                }
            })()`);
            await new Promise((r) => setTimeout(r, 350));

            // 3. Link temp Lorebook via #persona_lore_button (shift/normal opens selector when unset)
            await br.realClick('#persona_lore_button', { pauseMs: 300, label: 'Gắn Lorebook vào Persona' });
            await br.waitFor(`Boolean(document.querySelector('dialog.popup[open] select'))`, scaleTimeout(6000));
            const loreAssigned = await br.evaluate(`(() => {
                const sel = document.querySelector('dialog.popup[open] select');
                if (!sel) return { ok: false, reason: 'missing select' };
                const opt = Array.from(sel.options).find((o) => o.value === '${personaLore}' || o.textContent === '${personaLore}');
                if (!opt) return { ok: false, reason: 'lore option missing in world_names', count: sel.options.length };
                opt.selected = true;
                sel.value = opt.value;
                if (window.jQuery) window.jQuery(sel).val(opt.value).trigger('change');
                else sel.dispatchEvent(new Event('change', { bubbles: true }));
                return { ok: true, val: sel.value };
            })()`);
            assert.equal(loreAssigned.ok, true, `Không chọn được Persona Lorebook: ${JSON.stringify(loreAssigned)}`);
            const loreOkRc = await br.realClick('dialog.popup[open] .popup-button-ok', { pauseMs: 300, label: 'Lưu Lorebook Persona' });
            if (loreOkRc?.covered || (await br.evaluate(`Boolean(document.querySelector('dialog.popup[open] select'))`))) {
                await br.evaluate(`document.querySelector('dialog.popup[open] .popup-button-ok')?.click?.()`);
            }
            await br.waitFor(`!document.querySelector('dialog.popup[open] select')`, 4000).catch(() => {});

            // 4. Lock Persona to host character card via #lock_persona_to_char and wait until server persists all fields
            await br.realClick('#lock_persona_to_char', { pauseMs: 300, label: 'Khóa Persona cho Card' });
            await br.evaluate(`window.SillyTavern?.getContext?.()?.saveSettingsDebounced?.()`, 5000).catch(() => {});

            const personaPersistDeadline = Date.now() + 10000;
            let personaPersisted = false;
            while (Date.now() < personaPersistDeadline) {
                const settingsRes = await srv.http.postJson('/api/settings/get', {}).then((r) => r.json()).catch(() => null);
                const parsed = typeof settingsRes?.settings === 'string'
                    ? (() => { try { return JSON.parse(settingsRes.settings); } catch { return {}; } })()
                    : (settingsRes?.settings || {});
                const pu = parsed?.power_user || {};
                const pd = pu?.persona_descriptions?.[createdAvatarId];
                const hasName = pu?.personas?.[createdAvatarId] === personaName;
                const hasDesc = String(pd?.description || '').includes(personaDesc);
                const hasLore = pd?.lorebook === personaLore;
                const hasConn = Array.isArray(pd?.connections) && pd.connections.some((c) => c && c.id === tempCardAvatar);
                if (hasName && hasDesc && hasLore && hasConn) {
                    personaPersisted = true;
                    break;
                }
                await new Promise((r) => setTimeout(r, 250));
            }
            assert.equal(personaPersisted, true, `Persona changes (desc/lore/lock) did not persist to server before F5 for ${createdAvatarId}`);

            // 5. Reload F5 and verify description, lorebook & character lock persisted!
            await ensurePageReady(br, srv, { forceReload: true });
            await openPersonaDrawer();
            const afterF5 = await br.evaluate(`(async () => {
                const ctx = window.SillyTavern?.getContext?.();
                const idx = (ctx.characters || []).findIndex((c) => c && c.avatar === '${tempCardAvatar}');
                if (idx >= 0) await ctx.selectCharacterById(idx, { switchMenu: false });
                const tile = document.querySelector('#user_avatar_block .avatar-container[data-avatar-id="' + '${createdAvatarId}' + '"]');
                if (tile && !tile.classList.contains('selected')) tile.click();
                await new Promise((r) => setTimeout(r, 250));
                const pu = ctx?.powerUserSettings || {};
                return {
                    hasName: pu.personas?.['${createdAvatarId}'] === '${personaName}',
                    desc: pu.persona_descriptions?.['${createdAvatarId}']?.description ?? document.getElementById('persona_description')?.value ?? '',
                    lore: pu.persona_descriptions?.['${createdAvatarId}']?.lorebook ?? pu.persona_description_lorebook ?? '',
                    lockedToChar: (pu.persona_descriptions?.['${createdAvatarId}']?.connections || []).some((c) => c && c.id === '${tempCardAvatar}'),
                    isLockIcon: document.getElementById('lock_persona_to_char')?.classList.contains('locked') || false,
                };
            })()`, scaleTimeout(15000));

            assert.equal(afterF5.hasName, true, `Persona "${personaName}" missing after F5`);
            assert.ok(String(afterF5.desc).includes(personaDesc), `Persona description lost after F5 (got "${afterF5.desc}")`);
            assert.equal(afterF5.lore, personaLore, `Persona lorebook link lost after F5 (got "${afterF5.lore}")`);
            assert.ok(afterF5.lockedToChar || afterF5.isLockIcon, `Persona lock to card did not persist after F5 (${JSON.stringify(afterF5)})`);

            // 6. Click #persona_delete_button + confirm OK to delete temp persona
            await br.realClick('#persona_delete_button', { pauseMs: 250, label: 'Bấm Xóa Persona' });
            await br.waitFor(`Boolean(document.querySelector('dialog.popup[open] .popup-button-ok'))`, scaleTimeout(6000));
            await br.realClick('dialog.popup[open] .popup-button-ok', { pauseMs: 400, label: 'Xác nhận Xóa Persona' });

            await br.waitFor(`(() => {
                const personas = window.SillyTavern?.getContext?.()?.powerUserSettings?.personas || {};
                return !Object.prototype.hasOwnProperty.call(personas, '${createdAvatarId}');
            })()`, scaleTimeout(8000));
            createdAvatarId = null;

            const fatal = filterFatalEvents(br.getEvents());
            assert.equal(fatal.js.length, 0, `JS exceptions in UI Persona CRUD:\n${fatal.js.join('\n')}`);

            return `UI tạo Persona "${personaName}", sửa mô tả, gắn Lorebook "${personaLore}", khóa Card → F5 còn nguyên & bấm Xóa sạch`;
        } finally {
            if (createdAvatarId) {
                await br.evaluate(`(() => {
                    const pu = window.SillyTavern?.getContext?.()?.powerUserSettings;
                    if (pu?.personas) delete pu.personas['${createdAvatarId}'];
                    if (pu?.persona_descriptions) delete pu.persona_descriptions['${createdAvatarId}'];
                    window.SillyTavern?.getContext?.()?.saveSettingsDebounced?.();
                })()`).catch(() => {});
            }
            if (tempCardAvatar) {
                await srv.http.postJson('/api/characters/delete', { avatar_url: tempCardAvatar, delete_chats: true }).catch(() => {});
            }
            await srv.http.postJson('/api/worldinfo/delete', { name: personaLore }).catch(() => {});
            await ensurePageReady(br, srv, { forceReload: true }).catch(() => {});
        }
    },
};

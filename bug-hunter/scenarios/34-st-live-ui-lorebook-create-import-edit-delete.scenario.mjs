import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export default {
    id: '34-st-live-ui-lorebook-create-import-edit-delete',
    title: 'UI Thật: Mở World Info → Nhập file Lorebook → Tạo & Sửa mục → F5 → Xóa mục & Bấm Xóa sách',
    group: 'crud',
    requiresRealSt: true,
    requiresLiveServer: true,
    requiresBrowser: true,
    timeoutMs: 60000,
    async run(ctx) {
        const { assert, getLiveServer, getBrowser, ensurePageReady, filterFatalEvents } = ctx;
        const srv = await getLiveServer();
        const br = await getBrowser();
        if (!srv || !br) ctx.skip('Thiếu server sống hoặc trình duyệt thật');

        const ts = Date.now();
        const bookName = `bh_ui_lorebook_${ts}`;
        const tmpLorePath = path.join(ctx.tempBaseDir || os.tmpdir(), `${bookName}.json`);
        const editedMarker = `Nội dung Lorebook tiếng Việt sau khi sửa (${ts})`;

        const openWiDrawer = async () => {
            await br.evaluate(`(() => {
                document.querySelectorAll('dialog.popup[open] .popup-button-cancel').forEach((b) => b.click());
                document.querySelectorAll('#toast-container .toast').forEach((t) => { t.style.pointerEvents = 'none'; });
            })()`).catch(() => {});
            const closed = await br.evaluate(`document.getElementById('WorldInfo')?.classList.contains('closedDrawer') === true`);
            if (closed) {
                await br.realClick('#WI-SP-button .drawer-icon', { pauseMs: 320, label: 'Mở ngăn World Info' });
                const stillClosed = await br.evaluate(`document.getElementById('WorldInfo')?.classList.contains('closedDrawer') === true`);
                if (stillClosed) {
                    await br.evaluate(`(() => {
                        const toggle = document.querySelector('#WI-SP-button .drawer-toggle') || document.querySelector('#WI-SP-button .drawer-icon');
                        if (window.jQuery && toggle) window.jQuery(toggle).trigger('click');
                        else toggle?.click?.();
                    })()`);
                }
            }
            await br.waitFor(`(() => {
                const p = document.getElementById('WorldInfo');
                return Boolean(p && !p.classList.contains('closedDrawer') && document.getElementById('world_import_file'));
            })()`, 8000);
        };

        try {
            fs.writeFileSync(tmpLorePath, JSON.stringify({
                entries: {
                    0: {
                        uid: 0,
                        key: ['từ_khóa_gốc'],
                        comment: 'Mục gốc nhập từ file',
                        content: 'Nội dung ban đầu của mục gốc.',
                        selective: true,
                        order: 100,
                    },
                },
            }, null, 2), 'utf8');

            await ensurePageReady(br, srv);
            br.clearEvents();

            // 1. Open World Info drawer and upload .json via real #world_import_file
            await openWiDrawer();
            await br.uploadFile('#world_import_file', [tmpLorePath]);

            await br.waitFor(`(() => {
                const sel = document.getElementById('world_editor_select');
                return Boolean(sel && Array.from(sel.options).some((o) => (o.textContent || o.text || '').includes('${bookName}')));
            })()`, 10000);

            // Select the imported book in #world_editor_select
            await br.evaluate(`(() => {
                const sel = document.getElementById('world_editor_select');
                const opt = Array.from(sel.options).find((o) => (o.textContent || o.text || '').includes('${bookName}'));
                if (opt) {
                    sel.value = opt.value;
                    if (window.jQuery) window.jQuery(sel).val(opt.value).trigger('change');
                    else sel.dispatchEvent(new Event('change', { bubbles: true }));
                }
            })()`);
            await br.waitFor(`document.querySelectorAll('#world_popup_entries_list .world_entry').length >= 1`, 8000);

            // 2. Click #world_popup_new to create a 2nd entry, edit its content & wait save
            await br.realClick('#world_popup_new', { pauseMs: 300, label: 'Tạo mục Lorebook mới' });
            await br.waitFor(`document.querySelectorAll('#world_popup_entries_list .world_entry').length >= 2`, 8000);

            await br.evaluate(`(async () => {
                const entries = Array.from(document.querySelectorAll('#world_popup_entries_list .world_entry'));
                const target = entries[entries.length - 1];
                const toggle = target.querySelector('.inline-drawer-toggle');
                const drawer = target.querySelector('.inline-drawer-content');
                if (toggle && drawer && getComputedStyle(drawer).display === 'none') {
                    toggle.click();
                    await new Promise((r) => setTimeout(r, 150));
                }
                const ta = target.querySelector('textarea[name="content"]');
                if (ta) {
                    ta.value = '${editedMarker}';
                    if (window.jQuery) window.jQuery(ta).val('${editedMarker}').trigger('input').trigger('change');
                    else {
                        ta.dispatchEvent(new Event('input', { bubbles: true }));
                        ta.dispatchEvent(new Event('change', { bubbles: true }));
                    }
                }
            })()`);
            const saveEditDeadline = Date.now() + 8000;
            while (Date.now() < saveEditDeadline) {
                const wiRes = await srv.http.postJson('/api/worldinfo/get', { name: bookName }).then((r) => r.json()).catch(() => null);
                const vals = Object.values(wiRes?.entries || {});
                if (vals.length >= 2 && vals.some((e) => e && e.content === editedMarker)) break;
                await new Promise((r) => setTimeout(r, 200));
            }

            // 3. Reload F5 and verify edited entry persisted on server/UI
            await ensurePageReady(br, srv, { forceReload: true });
            await openWiDrawer();

            await br.evaluate(`(() => {
                const sel = document.getElementById('world_editor_select');
                const opt = Array.from(sel.options).find((o) => (o.textContent || o.text || '').includes('${bookName}'));
                if (opt) {
                    sel.value = opt.value;
                    if (window.jQuery) window.jQuery(sel).val(opt.value).trigger('change');
                    else sel.dispatchEvent(new Event('change', { bubbles: true }));
                }
            })()`);
            await br.waitFor(`document.querySelectorAll('#world_popup_entries_list .world_entry').length >= 2`, 8000);

            const checkAfterF5 = await (await srv.http.postJson('/api/worldinfo/get', { name: bookName })).json();
            const vals = Object.values(checkAfterF5?.entries || {});
            assert.equal(vals.length, 2, `Expected 2 WI entries after F5, got ${vals.length}`);
            assert.ok(vals.some((e) => e && e.content === editedMarker), 'Edited Lorebook UI entry did not persist after F5');

            // 4. Delete one entry via UI .delete_entry_button + verify count drops on UI & server (wait debounced save before deleting whole book)
            await br.realClick('#world_popup_entries_list .world_entry:last-child .delete_entry_button', { pauseMs: 250, label: 'Xóa 1 mục Lorebook' });
            await br.waitFor(`Boolean(document.querySelector('dialog.popup[open] .popup-button-ok'))`, 4000).catch(() => false);
            await br.evaluate(`document.querySelector('dialog.popup[open] .popup-button-ok')?.click?.()`);
            await br.waitFor(`document.querySelectorAll('#world_popup_entries_list .world_entry').length === 1`, 8000);
            const delEntryDeadline = Date.now() + 8000;
            while (Date.now() < delEntryDeadline) {
                const wiRes = await srv.http.postJson('/api/worldinfo/get', { name: bookName }).then((r) => r.json()).catch(() => null);
                if (Object.keys(wiRes?.entries || {}).length === 1) break;
                await new Promise((r) => setTimeout(r, 200));
            }

            // 5. Delete the Lorebook itself via #world_popup_delete + confirm popup
            await br.realClick('#world_popup_delete', { pauseMs: 250, label: 'Bấm Xóa sách Lorebook' });
            await br.waitFor(`Boolean(document.querySelector('dialog.popup[open] .popup-button-ok'))`, 6000);
            await br.realClick('dialog.popup[open] .popup-button-ok', { pauseMs: 300, label: 'Xác nhận Xóa Lorebook' });

            await br.waitFor(`(() => {
                const sel = document.getElementById('world_editor_select');
                return sel && !Array.from(sel.options).some((o) => (o.textContent || o.text || '').includes('${bookName}'));
            })()`, 8000);

            const namesRes = await (await srv.http.postJson('/api/worldinfo/names', {})).json();
            const names = Array.isArray(namesRes) ? namesRes : (namesRes?.world_names || []);
            assert.equal(names.includes(bookName), false, `Deleted Lorebook ${bookName} still returned by /api/worldinfo/names`);

            const fatal = filterFatalEvents(br.getEvents());
            assert.equal(fatal.js.length, 0, `JS exceptions in UI Lorebook CRUD:\n${fatal.js.join('\n')}`);

            return `UI nhập "${bookName}.json", tạo mục + sửa nội dung, F5 còn nguyên (2 mục), xóa mục & bấm xóa sạch sách`;
        } finally {
            try { fs.unlinkSync(tmpLorePath); } catch {}
            await srv.http.postJson('/api/worldinfo/delete', { name: bookName }).catch(() => {});
        }
    },
};

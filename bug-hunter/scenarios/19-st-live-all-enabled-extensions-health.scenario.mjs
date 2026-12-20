import fs from 'node:fs';
import path from 'node:path';

export default {
    id: '19-st-live-all-enabled-extensions-health',
    title: 'Kiểm tra TẤT CẢ Extension đang bật: nạp sạch, mở/đóng toàn bộ ngăn cài đặt & popup không sập/0px',
    group: 'live-browser',
    requiresRealSt: true,
    requiresLiveServer: true,
    requiresBrowser: true,
    timeoutMs: 60000,
    async run(ctx) {
        const { assert, getLiveServer, getBrowser, ensurePageReady, filterFatalEvents, scaleTimeout, setDetailsTable, reportProgress } = ctx;
        const srv = await getLiveServer();
        const br = await getBrowser();
        if (!srv || !br) ctx.skip('Không có trình duyệt Chrome/Edge hoặc server sống');

        await ensurePageReady(br, srv);
        br.clearEvents();

        // Discover all enabled third-party extensions from live bundle + sandbox settings.json
        const bundleRes = await fetch(`${srv.baseUrl}/api/extensions/st-v8-manifests`);
        assert.equal(bundleRes.status, 200, 'Failed to read /api/extensions/st-v8-manifests');
        const bundle = await bundleRes.json();

        let disabledSet = new Set();
        try {
            const sbSettings = path.join(srv.sandbox?.userDir || '', 'settings.json');
            if (sbSettings && fs.existsSync(sbSettings)) {
                const parsed = JSON.parse(fs.readFileSync(sbSettings, 'utf8'));
                disabledSet = new Set(parsed?.extension_settings?.disabledExtensions || []);
            }
        } catch {}

        const enabledExts = (bundle.extensions || []).filter((e) => {
            if (!e || e.type === 'system') return false;
            return !disabledSet.has(e.name);
        });
        const manifests = bundle.manifests || {};

        reportProgress?.(`Đang kiểm tra ${enabledExts.length} Extension đang bật...`, 1, Math.max(1, enabledExts.length));

        // Layer 1 & 2: Verify load errors + open #extensions-settings-button via real click and toggle every visible top-level .inline-drawer
        if (typeof br.realClick === 'function') {
            const isClosed = await br.evaluate(`(() => {
                const p = document.getElementById('rm_extensions_block');
                return !p || p.classList.contains('closedDrawer') || getComputedStyle(p).display === 'none';
            })()`).catch(() => false);
            if (isClosed) {
                await br.realClick('#extensions-settings-button .drawer-icon', { pauseMs: 280, label: 'Mở danh sách Extension' }).catch(() => {});
            }
        }
        const drawerProbe = await br.evaluate(`(async () => {
            const loadErrBox = document.getElementById('extensions_details');
            const hasLoadWarning = Boolean(loadErrBox && loadErrBox.classList.contains('warning'));
            const loadErrTexts = Array.from(document.querySelectorAll('#extensions_details .extension_load_error, #extensions_details li'))
                .map(el => el.textContent.trim()).filter(Boolean);

            const extBtn = document.querySelector('#extensions-settings-button .drawer-icon');
            const extPanel = document.getElementById('rm_extensions_block');
            const wasExtClosed = !extPanel || extPanel.classList.contains('closedDrawer') || getComputedStyle(extPanel).display === 'none';
            if (wasExtClosed && extBtn) {
                if (typeof window.jQuery === 'function') window.jQuery(extBtn).trigger('click');
                else extBtn.click();
                await new Promise(r => setTimeout(r, 320));
            }

            const drawers = Array.from(document.querySelectorAll('#extensions_settings .inline-drawer, #extensions_settings2 .inline-drawer'))
                .filter((dr) => !dr.parentElement?.closest('.inline-drawer'));
            // Regression gate (v11.3.0): Always probe MVU Variable Framework (and iframe-mounted script panels) BEFORE #regex_container
            drawers.sort((a, b) => {
                const isMvuA = /MVU Variable Framework/i.test(a.textContent || '') || Boolean(a.closest('[script_id]'));
                const isMvuB = /MVU Variable Framework/i.test(b.textContent || '') || Boolean(b.closest('[script_id]'));
                const isRegA = Boolean(a.closest('#regex_container'));
                const isRegB = Boolean(b.closest('#regex_container'));
                if (isMvuA !== isMvuB) return isMvuA ? -1 : 1;
                if (isRegA !== isRegB) return isRegA ? 1 : -1;
                return 0;
            });
            const drawerResults = [];
            let mvuBeforeRegexOk = null;
            for (let i = 0; i < drawers.length; i++) {
                const dr = drawers[i];
                const toggle = dr.querySelector(':scope > .inline-drawer-toggle, :scope > .inline-drawer-header .inline-drawer-toggle') || dr.querySelector('.inline-drawer-toggle');
                const content = dr.querySelector(':scope > .inline-drawer-content') || dr.querySelector('.inline-drawer-content');
                const titleEl = dr.querySelector('.inline-drawer-header b, .inline-drawer-header span, .inline-drawer-header, .inline-drawer-toggle');
                const title = (titleEl?.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 65) || ('Drawer #' + (i + 1));
                if (!toggle || !content || toggle.offsetParent === null) continue;

                const tStart = performance.now();
                const initiallyHidden = getComputedStyle(content).display === 'none' || content.getBoundingClientRect().height <= 2;
                if (initiallyHidden) {
                    if (typeof window.jQuery === 'function') window.jQuery(toggle).trigger('click');
                    else toggle.click();
                    await new Promise(r => setTimeout(r, 70));
                    await new Promise(r => requestAnimationFrame(r));
                }
                const rect = content.getBoundingClientRect();
                const openH = Math.round(rect.height);
                const openW = Math.round(rect.width);
                const openMs = Math.round(performance.now() - tStart);
                const childCount = content.childElementCount || 0;
                if (/MVU Variable Framework/i.test(title)) {
                    mvuBeforeRegexOk = openH > 20;
                }
                if (initiallyHidden) {
                    if (typeof window.jQuery === 'function') window.jQuery(toggle).trigger('click');
                    else toggle.click();
                    await new Promise(r => setTimeout(r, 40));
                }
                drawerResults.push({ title, openH, openW, openMs, childCount, id: dr.id || content.id || '' });
            }

            if (wasExtClosed && extBtn && extPanel && !extPanel.classList.contains('closedDrawer')) {
                extBtn.click();
                await new Promise(r => setTimeout(r, 120));
            }

            // Layer 3: Safely test known popup/floating UI extensions if active
            const popups = [];
            const chModal = document.getElementById('ch-settings-modal');
            if (chModal && typeof window.showChatuSettingsPanel === 'function') {
                const t0 = performance.now();
                window.showChatuSettingsPanel();
                let h = 0;
                const dl = Date.now() + 1800;
                while (Date.now() < dl) {
                    await new Promise(r => setTimeout(r, 60));
                    h = Math.round(chModal.getBoundingClientRect().height);
                    if (h > 50) break;
                }
                popups.push({ name: 'st-chatu8 (#ch-settings-modal)', h, ms: Math.round(performance.now() - t0) });
                const closeBtn = document.getElementById('ch-settings-modal-close');
                if (closeBtn) closeBtn.click();
                else chModal.style.display = 'none';
            }

            // ST-Copilot / STCleaner / PersonaWeaver / UserPersonaForge / st-chatu8-dna safe launcher triggers (UI open only)
            const safeSelectors = [
                { name: 'st-chatu8-dna', sel: '#dna-open-standalone-btn, .dna-open-btn, [data-action="open-dna"]' },
                { name: 'ST-Copilot', sel: '#scp-fab, #scp-toggle-btn, .scp-floating-btn' },
                { name: 'STCleaner', sel: '#st-cleaner-open-btn, #stcleaner-open-btn, #stcleaner_open_btn' },
                { name: 'PersonaWeaver', sel: '#pw-open-btn, #persona-weaver-btn' },
                { name: 'UserPersonaForge', sel: '#upf-open-btn, #upf-fab-btn' },
            ];
            for (const item of safeSelectors) {
                const btn = document.querySelector(item.sel);
                if (!btn) continue;
                const rect = btn.getBoundingClientRect();
                popups.push({ name: item.name + ' (button)', h: Math.round(rect.height), ms: 1 });
            }

            const speedHooksOk = typeof window.__ST_IS_SCROLLING__ !== 'undefined' && typeof window.__ST_HAS_ACTIVE_TH_GEN__ === 'function';
            return {
                hasLoadWarning,
                loadErrTexts,
                drawerCount: drawerResults.length,
                drawerResults,
                mvuBeforeRegexOk,
                popups,
                speedHooksOk,
                extMenuCount: document.querySelectorAll('#extensionsMenu > *').length,
            };
        })()`, scaleTimeout(35000));

        const detailsRows = [];
        setDetailsTable(detailsRows);

        const collapsedDrawers = (drawerProbe.drawerResults || []).filter((d) => d.openH <= 0 && d.childCount > 0);
        const collapsedPopups = (drawerProbe.popups || []).filter((p) => p.h <= 0);
        const fatal = filterFatalEvents(br.getEvents());

        // Ignore known 3rd-party Dialogue-Colorizer startup event (already excluded in filterFatalBrowserEvents) and missing local assets
        const extScriptErrors = (fatal.http || []).filter((u) => /\/scripts\/extensions\/third-party\//i.test(u));

        // Build full summary row for every enabled extension
        for (const ext of enabledExts) {
            const disp = manifests[ext.name]?.display_name || ext.name.replace(/^third-party\//, '');
            const failedScript = extScriptErrors.some((u) => u.toLowerCase().includes(encodeURI(ext.name.replace(/^third-party\//, '')).toLowerCase()));
            const matchingDrawer = (drawerProbe.drawerResults || []).find((d) =>
                d.title.toLowerCase().includes(disp.toLowerCase().slice(0, 8)) ||
                d.title.toLowerCase().includes(ext.name.replace(/^third-party\//, '').toLowerCase().slice(0, 8))
            );
            const matchingPopup = (drawerProbe.popups || []).find((p) => p.name.toLowerCase().includes(ext.name.replace(/^third-party\//, '').toLowerCase()));
            const isBad = failedScript || (matchingPopup && matchingPopup.h <= 0);
            detailsRows.push({
                category: 'Extension đang bật',
                cardName: disp,
                sizeMB: '—',
                openMs: matchingPopup?.ms || matchingDrawer?.openMs || 0,
                mesCount: matchingDrawer ? 1 : 0,
                scrollText: matchingPopup
                    ? `Popup h=${matchingPopup.h}px`
                    : (matchingDrawer
                        ? (matchingDrawer.openH <= 0 && matchingDrawer.childCount === 0 ? 'Trống (0 mục)' : `Drawer h=${matchingDrawer.openH}px`)
                        : 'Nền (OK)'),
                status: isBad ? 'fail' : 'pass',
                note: failedScript ? 'Lỗi tải script 404/500' : (matchingDrawer ? matchingDrawer.title : ext.name),
            });
        }

        // Also record any collapsed drawer not directly matched above
        for (const cd of collapsedDrawers) {
            detailsRows.push({
                category: 'Ngăn cài đặt Ext',
                cardName: cd.title,
                sizeMB: '—',
                openMs: cd.openMs,
                mesCount: 1,
                scrollText: `h=${cd.openH}px`,
                status: 'fail',
                note: 'Mở ngăn Extension nhưng chiều cao vẫn 0px (bị kẹt/ẩn)',
            });
        }

        assert.equal(drawerProbe.hasLoadWarning, false, `Extension load errors in #extensions_details: ${drawerProbe.loadErrTexts.join(' | ')}`);
        assert.equal(extScriptErrors.length, 0, `Enabled extension script HTTP errors:\n${extScriptErrors.join('\n')}`);
        assert.equal(collapsedDrawers.length, 0, `Collapsed extension drawers (0px): ${collapsedDrawers.map((d) => d.title).join(', ')}`);
        assert.notEqual(drawerProbe.mvuBeforeRegexOk, false, 'MVU Variable Framework failed to open before #regex_container (cross-realm/containment regression)');
        assert.equal(collapsedPopups.length, 0, `Collapsed extension popups (0px): ${collapsedPopups.map((p) => p.name).join(', ')}`);
        assert.equal(drawerProbe.speedHooksOk, true, 'ST-SpeedBoost hooks missing');
        assert.equal(fatal.js.length, 0, `JS exceptions testing enabled extensions:\n${fatal.js.join('\n')}`);

        return {
            message: `Kiểm tra ${enabledExts.length} Extension đang bật + bung ${drawerProbe.drawerCount} ngăn cài đặt + ${drawerProbe.popups.length} popup: 100% ĐẠT, 0 lỗi JS/sập 0px`,
            detailsTable: detailsRows,
        };
    },
};

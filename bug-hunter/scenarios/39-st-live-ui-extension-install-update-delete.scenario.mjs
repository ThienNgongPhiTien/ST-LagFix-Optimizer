import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

async function findAllExtGitRepos(stPath) {
    const tpDir = path.join(stPath, 'public', 'scripts', 'extensions', 'third-party');
    if (!fs.existsSync(tpDir)) return [];
    const { execFileSync } = await import('node:child_process');
    const out = [];
    for (const entry of fs.readdirSync(tpDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const dirPath = path.join(tpDir, entry.name);
        if (!fs.existsSync(path.join(dirPath, '.git'))) continue;
        let remoteUrl = '';
        try {
            remoteUrl = execFileSync('git', ['-C', dirPath, 'remote', 'get-url', 'origin'], {
                encoding: 'utf8',
                windowsHide: true,
                timeout: 4000,
            }).trim();
        } catch {}
        out.push({ name: entry.name, dirPath, remoteUrl });
    }
    return out;
}

export default {
    id: '39-st-live-ui-extension-install-update-delete',
    title: 'UI Thật: Tải Extension từ Git cục bộ → Cập nhật v1→v2 → Xóa sạch (hỗ trợ quét toàn bộ kho máy)',
    group: 'live-browser',
    requiresRealSt: true,
    requiresLiveServer: true,
    requiresBrowser: true,
    timeoutMs: 90000,
    async run(ctx) {
        const { assert, stPath, repoRoot, getLiveServer, getBrowser, ensurePageReady, filterFatalEvents, reportProgress, setDetailsTable, isAborted, scaleTimeout } = ctx;
        const _t = (ms) => (typeof scaleTimeout === 'function' ? scaleTimeout(ms) : ms);
        const srv = await getLiveServer();
        const br = await getBrowser();
        if (!srv || !br) ctx.skip('Thiếu server sống hoặc trình duyệt thật');
        if (!srv.sandbox?.userDir) ctx.skip('Thiếu thư mục sandbox để đảm bảo an toàn khi cài/xóa extension');

        const { createLocalGitExtensionServer } = await import(
            pathToFileURL(path.join(repoRoot, 'bug-hunter', 'local-git-server.mjs')).href
        );

        const tmpGitRoot = fs.mkdtempSync(path.join(ctx.tempBaseDir || os.tmpdir(), 'bh-git-ext-'));
        const gitSrv = await createLocalGitExtensionServer({ tempRoot: tmpGitRoot, repoName: 'BH_Demo_Ext' });
        const sandboxExtDir = path.join(srv.sandbox.userDir, 'extensions');
        const demoInstalledDir = path.join(sandboxExtDir, 'BH_Demo_Ext');

        const openExtDrawer = async () => {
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
            await br.waitFor(`Boolean(document.getElementById('third_party_extension_button'))`, _t(8000));
        };

        try {
            await gitSrv.createV1();
            await ensurePageReady(br, srv);
            br.clearEvents();
            await openExtDrawer();

            // 1. Click #third_party_extension_button -> enter local git URL -> click "Install just for me" (.popup-button-ok)
            const thirdRc = await br.realClick('#third_party_extension_button', { pauseMs: 300, label: 'Mở tải Extension' });
            if (!thirdRc?.ok || thirdRc?.covered || !(await br.evaluate(`Boolean(document.querySelector('dialog.popup[open]:has(.popup-input)'))`).catch(() => false))) {
                await br.evaluate(`(() => {
                    const btn = document.getElementById('third_party_extension_button');
                    if (window.jQuery && btn) window.jQuery(btn).trigger('click');
                    else btn?.click?.();
                })()`);
            }
            await br.waitFor(`Boolean(document.querySelector('dialog.popup[open]:has(.popup-input) .popup-input'))`, _t(6000));

            await br.evaluate(`(() => {
                const inp = document.querySelector('dialog.popup[open]:has(.popup-input) .popup-input');
                inp.value = '${gitSrv.repoUrl}';
                inp.dispatchEvent(new Event('input', { bubbles: true }));
                inp.dispatchEvent(new Event('change', { bubbles: true }));
            })()`);
            const okRc = await br.realClick('dialog.popup[open]:has(.popup-input) .popup-button-ok', { pauseMs: 400, label: 'Cài Extension (v1)' });
            if (!okRc?.ok || okRc?.covered || (await br.evaluate(`Boolean(document.querySelector('dialog.popup[open]:has(.popup-input)'))`).catch(() => false))) {
                await br.evaluate(`document.querySelector('dialog.popup[open]:has(.popup-input) .popup-button-ok')?.click?.()`);
            }

            // Wait for v1 manifest inside sandbox user extensions dir
            const dl1 = Date.now() + _t(18000);
            let v1Ok = false;
            while (Date.now() < dl1) {
                const mf = path.join(demoInstalledDir, 'manifest.json');
                if (fs.existsSync(mf)) {
                    try {
                        const parsed = JSON.parse(fs.readFileSync(mf, 'utf8'));
                        if (parsed.version === '1.0.0') { v1Ok = true; break; }
                    } catch {}
                }
                await new Promise((r) => setTimeout(r, 250));
            }
            if (!v1Ok) {
                const instDiag = await br.evaluate(`({
                    toasts: Array.from(document.querySelectorAll('#toast-container .toast-message')).map((e) => (e.textContent || '').trim()),
                    dialogs: Array.from(document.querySelectorAll('dialog.popup[open]')).map((d) => (d.textContent || '').trim().slice(0, 120)),
                })`).catch(() => ({}));
                assert.equal(v1Ok, true, `Extension BH_Demo_Ext v1.0.0 did not install into sandbox (${demoInstalledDir}; diag=${JSON.stringify(instDiag)})`);
            }

            // 2. Bump local Git repo to v2.0.0 -> Open Manage Extensions (#extensions_details) -> Click Update -> Verify v2
            await gitSrv.bumpToV2();
            await br.realClick('#extensions_details', { pauseMs: 320, label: 'Mở Quản lý Extensions (Update)' });
            await br.waitFor(`Boolean(document.querySelector('dialog.popup[open] .extensions_info .extension_block'))`, _t(8000));

            const clickedUpdate = await br.evaluate(`(() => {
                const blocks = Array.from(document.querySelectorAll('dialog.popup[open] .extensions_info .extension_block'));
                const target = blocks.find((b) => (b.textContent || '').includes('BH_Demo_Ext') || b.querySelector('[data-name*="BH_Demo_Ext"]'));
                const upd = target?.querySelector('.btn_update');
                if (!upd) return false;
                upd.click();
                return true;
            })()`);
            assert.equal(clickedUpdate, true, 'Could not find .btn_update for BH_Demo_Ext in Manage Extensions dialog');

            const dl2 = Date.now() + _t(15000);
            let v2Ok = false;
            while (Date.now() < dl2) {
                const mf = path.join(demoInstalledDir, 'manifest.json');
                if (fs.existsSync(mf)) {
                    try {
                        const parsed = JSON.parse(fs.readFileSync(mf, 'utf8'));
                        if (parsed.version === '2.0.0') { v2Ok = true; break; }
                    } catch {}
                }
                await new Promise((r) => setTimeout(r, 250));
            }
            assert.equal(v2Ok, true, 'Extension BH_Demo_Ext did not update to 2.0.0 from local Git repo');
            // Let Windows git.exe / indexer release pack handles after pull
            await new Promise((r) => setTimeout(r, 450));

            // 3. Delete BH_Demo_Ext via .btn_delete + confirm popup -> Verify removed from sandbox disk
            const clickedDelete = await br.evaluate(`(() => {
                const blocks = Array.from(document.querySelectorAll('dialog.popup[open] .extensions_info .extension_block'));
                const target = blocks.find((b) => (b.textContent || '').includes('BH_Demo_Ext') || b.querySelector('[data-name*="BH_Demo_Ext"]'));
                const del = target?.querySelector('.btn_delete');
                if (!del) return false;
                del.click();
                return true;
            })()`);
            assert.equal(clickedDelete, true, 'Could not find .btn_delete for BH_Demo_Ext');

            // Wait for confirm popup ("Are you sure you want to delete...") & click OK
            await br.waitFor(`document.querySelectorAll('dialog.popup[open]').length >= 2`, _t(6000));
            await br.evaluate(`(() => {
                const dlgs = Array.from(document.querySelectorAll('dialog.popup[open]'));
                const topDlg = dlgs[dlgs.length - 1];
                const okBtn = topDlg?.querySelector('.popup-button-ok');
                okBtn?.click?.();
            })()`);

            const dl3 = Date.now() + _t(18000);
            while (Date.now() < dl3 && fs.existsSync(demoInstalledDir)) {
                await new Promise((r) => setTimeout(r, 250));
            }
            assert.equal(fs.existsSync(demoInstalledDir), false, `Extension folder ${demoInstalledDir} still exists after UI delete`);

            // Close any remaining Manage Extensions popup
            await br.evaluate(`(() => {
                for (const d of document.querySelectorAll('dialog.popup[open]')) {
                    d.querySelector('.popup-button-ok, .popup-button-cancel')?.click?.();
                }
            })()`).catch(() => {});

            // 4. Optional All-Extensions Sweep when enabled by user (--test-all-extensions / Web UI toggle)
            let sweepSummary = '';
            if (ctx.testAllExtensions) {
                const allRepos = await findAllExtGitRepos(stPath);
                const rows = [];
                setDetailsTable(rows);
                let okCount = 0;
                let failCount = 0;
                for (let i = 0; i < allRepos.length; i++) {
                    if (isAborted?.()) break;
                    const repo = allRepos[i];
                    reportProgress(`Cài/Update/Xóa kho ${i + 1}/${allRepos.length}: ${repo.name}`, i + 1, allRepos.length);
                    const extDir = path.join(sandboxExtDir, repo.name);
                    fs.rmSync(extDir, { recursive: true, force: true });
                    try {
                        const url = ctx.allExtSource === 'github' && /^https?:\/\//i.test(repo.remoteUrl)
                            ? repo.remoteUrl
                            : await gitSrv.addLocalMirrorRepo(repo.name, repo.dirPath);
                        const inst = await srv.http.postJson('/api/extensions/install', { url, global: false });
                        const upd = inst.ok ? await srv.http.postJson('/api/extensions/update', { extensionName: repo.name, global: false }) : { ok: false, status: inst.status };
                        const del = await srv.http.postJson('/api/extensions/delete', { extensionName: repo.name, global: false });
                        const passed = inst.ok && upd.ok && del.ok && !fs.existsSync(extDir);
                        if (passed) okCount++; else failCount++;
                        rows.push({
                            category: 'Kho Git Ext',
                            cardName: repo.name,
                            sizeMB: '—',
                            openMs: 0,
                            mesCount: 1,
                            scrollText: ctx.allExtSource === 'github' ? 'GitHub' : 'Local Mirror',
                            status: passed ? 'pass' : 'fail',
                            note: `install=${inst.status}, update=${upd.status}, delete=${del.status}`,
                        });
                    } catch (err) {
                        failCount++;
                        rows.push({
                            category: 'Kho Git Ext',
                            cardName: repo.name,
                            sizeMB: '—',
                            openMs: 0,
                            mesCount: 0,
                            scrollText: 'Error',
                            status: 'fail',
                            note: err?.message || String(err),
                        });
                    } finally {
                        fs.rmSync(extDir, { recursive: true, force: true });
                    }
                }
                assert.equal(failCount, 0, `${failCount}/${allRepos.length} kho Extension lỗi trong chu trình Cài→Update→Xóa`);
                sweepSummary = ` + Quét sạch ${okCount}/${allRepos.length} kho máy`;
            }

            const fatal = filterFatalEvents(br.getEvents());
            assert.equal(fatal.js.length, 0, `JS exceptions in UI Extension CRUD:\n${fatal.js.join('\n')}`);

            return `UI cài BH_Demo_Ext v1 → Update lên v2 → Xóa sạch trong sandbox${sweepSummary}`;
        } finally {
            fs.rmSync(demoInstalledDir, { recursive: true, force: true });
            await gitSrv.close().catch(() => {});
            if (!ctx.keepTemp) {
                fs.rmSync(tmpGitRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
            }
        }
    },
};

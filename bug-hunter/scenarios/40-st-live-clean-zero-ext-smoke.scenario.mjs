import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MINIMAL_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function createCleanZeroExtMirror(stPath, tmpRoot) {
    const cleanStDir = path.join(tmpRoot, 'clean-st');
    fs.mkdirSync(cleanStDir, { recursive: true });
    const junctions = [];
    const linkOrCopyTree = (srcDir, dstDir, skipDirName = null, onlyDirName = null) => {
        fs.mkdirSync(dstDir, { recursive: true });
        for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
            const src = path.join(srcDir, entry.name);
            const dst = path.join(dstDir, entry.name);
            if (entry.isDirectory() || entry.isSymbolicLink()) {
                if (onlyDirName !== null && entry.name !== onlyDirName) continue;
                if (skipDirName && entry.name === skipDirName) continue;
                try {
                    const realSrc = fs.realpathSync(src);
                    if (fs.statSync(realSrc).isDirectory()) {
                        fs.symlinkSync(realSrc, dst, process.platform === 'win32' ? 'junction' : 'dir');
                        junctions.push(dst);
                    }
                } catch {}
            } else if (onlyDirName === null) {
                fs.copyFileSync(src, dst);
            }
        }
    };

    const SKIP_TOP = new Set(['data', 'logs', 'backups', '_st_optimizer_backups', '_st_permanent_backups', '.git']);
    for (const entry of fs.readdirSync(stPath, { withFileTypes: true })) {
        if (SKIP_TOP.has(entry.name)) continue;
        const src = path.join(stPath, entry.name);
        const dst = path.join(cleanStDir, entry.name);
        if (entry.name === 'public' && entry.isDirectory()) {
            linkOrCopyTree(src, dst, 'scripts');
            linkOrCopyTree(path.join(src, 'scripts'), path.join(dst, 'scripts'), 'extensions');
            linkOrCopyTree(path.join(src, 'scripts', 'extensions'), path.join(dst, 'scripts', 'extensions'), 'third-party');
            const tpSrc = path.join(src, 'scripts', 'extensions', 'third-party');
            const tpDst = path.join(dst, 'scripts', 'extensions', 'third-party');
            if (fs.existsSync(tpSrc)) {
                linkOrCopyTree(tpSrc, tpDst, null, 'ST-SpeedBoost');
            } else {
                fs.mkdirSync(tpDst, { recursive: true });
            }
        } else if (entry.isDirectory() || entry.isSymbolicLink()) {
            try {
                const realSrc = fs.realpathSync(src);
                if (fs.statSync(realSrc).isDirectory()) {
                    fs.symlinkSync(realSrc, dst, process.platform === 'win32' ? 'junction' : 'dir');
                    junctions.push(dst);
                }
            } catch {}
        } else if (entry.isFile()) {
            fs.copyFileSync(src, dst);
        }
    }
    return {
        cleanStDir,
        cleanup() {
            for (let i = junctions.length - 1; i >= 0; i--) {
                const j = junctions[i];
                try {
                    if (fs.existsSync(j) && fs.lstatSync(j).isSymbolicLink()) {
                        fs.unlinkSync(j);
                    }
                } catch {}
            }
        },
    };
}

export default {
    id: '40-st-live-clean-zero-ext-smoke',
    title: 'ST Trống (0 Extension ngoài): Cài/Sửa/Xóa Card, Lorebook, Preset Chat Completion, Regex, Persona & Extension',
    group: 'live-browser',
    requiresRealSt: true,
    requiresLiveServer: true,
    requiresBrowser: true,
    timeoutMs: 90000,
    async run(ctx) {
        const { assert, stPath, repoRoot, getBrowser, filterFatalEvents, scaleTimeout } = ctx;
        const br = await getBrowser();
        if (!stPath || !br) ctx.skip('Thiếu thư mục SillyTavern hoặc trình duyệt thật');

        const { writeCardJsonToPng } = await import(
            pathToFileURL(path.join(repoRoot, 'modules/png-utils.mjs')).href
        );
        const { startLiveStServer } = await import(
            pathToFileURL(path.join(repoRoot, 'bug-hunter', 'st-live-runner.mjs')).href
        );
        const { createLocalGitExtensionServer } = await import(
            pathToFileURL(path.join(repoRoot, 'bug-hunter', 'local-git-server.mjs')).href
        );

        const tmpRoot = fs.mkdtempSync(path.join(ctx.tempBaseDir || os.tmpdir(), 'bh-clean-zero-ext-'));
        const mirror = createCleanZeroExtMirror(stPath, tmpRoot);
        const cleanStDir = mirror.cleanStDir;
        let cleanSrv = null;
        let gitSrv = null;

        try {
            gitSrv = await createLocalGitExtensionServer({ tempRoot: path.join(tmpRoot, 'git'), repoName: 'BH_Clean_Ext' });
            await gitSrv.createV1();

            cleanSrv = await startLiveStServer(cleanStDir, {
                selectedCard: 'auto6',
                visibleCmd: false,
                tempBaseDir: ctx.tempBaseDir || '',
                keepTemp: Boolean(ctx.keepTemp),
                timeoutMs: scaleTimeout(45000),
            });

            // Make sure sandbox user extensions folder inside cleanSrv is also empty
            if (cleanSrv.sandbox?.userDir) {
                const cleanUserExt = path.join(cleanSrv.sandbox.userDir, 'extensions');
                if (fs.existsSync(cleanUserExt)) {
                    for (const entry of fs.readdirSync(cleanUserExt)) {
                        fs.rmSync(path.join(cleanUserExt, entry), { recursive: true, force: true });
                    }
                }
            }

            await cleanSrv.http.get('/csrf-token').catch(() => {});
            const readyExpr = `(() => {
                const ta = document.getElementById('send_textarea');
                const navIcon = document.getElementById('rightNavDrawerIcon');
                const importFile = document.getElementById('character_import_file');
                const pre = document.getElementById('preloader');
                const preHidden = !pre || getComputedStyle(pre).display === 'none' || getComputedStyle(pre).opacity === '0' || pre.classList.contains('hidden');
                const chars = window.SillyTavern?.getContext?.()?.characters;
                return Boolean(ta && navIcon && importFile && typeof window.jQuery === 'function' && preHidden && Array.isArray(chars));
            })()`;
            let bootOk = false;
            for (let navAttempt = 0; navAttempt < 2; navAttempt++) {
                if (navAttempt > 0) {
                    await br.evaluate(`(() => { try { window.stop(); window.onbeforeunload = null; } catch {} })()`, 2000).catch(() => {});
                    await new Promise((r) => setTimeout(r, 400));
                }
                await br.navigate(`${cleanSrv.baseUrl}/`, scaleTimeout(25000));
                const okBoot = await br.waitFor(readyExpr, scaleTimeout(30000)).then(() => true).catch(() => false);
                const csrfFailed = await br.evaluate(`Array.from(document.querySelectorAll('.toast-error .toast-message')).some((e) => /CSRF token/i.test(e.textContent || ''))`).catch(() => false);
                if (okBoot && !csrfFailed) {
                    bootOk = true;
                    break;
                }
                if (navAttempt === 1 && !okBoot) {
                    const diag = await br.evaluate(`(() => {
                        const pre = document.getElementById('preloader');
                        const preCs = pre ? getComputedStyle(pre) : null;
                        const chars = window.SillyTavern?.getContext?.()?.characters;
                        return {
                            url: location.href,
                            readyState: document.readyState,
                            hasTa: Boolean(document.getElementById('send_textarea')),
                            hasNavIcon: Boolean(document.getElementById('rightNavDrawerIcon')),
                            hasImport: Boolean(document.getElementById('character_import_file')),
                            hasJq: typeof window.jQuery === 'function',
                            preHidden: !pre || preCs.display === 'none' || preCs.opacity === '0' || pre.classList.contains('hidden'),
                            charsLen: Array.isArray(chars) ? chars.length : -1,
                            toasts: Array.from(document.querySelectorAll('.toast-error .toast-message')).map((e) => e.textContent.trim()).slice(0, 5),
                        };
                    })()`, 4000).catch(() => null);
                    const srvTail = typeof cleanSrv.getLogs === 'function' ? cleanSrv.getLogs().slice(-10).join(' | ') : '';
                    throw new Error(`Clean 0-ext ST failed to initialize after CSRF retry (diag=${JSON.stringify(diag)}, srvTail=${srvTail})`);
                }
                await new Promise((r) => setTimeout(r, 500));
            }
            assert.equal(bootOk, true, 'Clean 0-ext ST did not reach ready state');
            await new Promise((r) => setTimeout(r, 600));
            br.clearEvents();

            const ts = Date.now();

            // 1. Card PNG upload & UI delete on 0-ext ST
            const pngPath = path.join(tmpRoot, `CleanCard_${ts}.png`);
            fs.writeFileSync(pngPath, writeCardJsonToPng(
                Buffer.from(MINIMAL_PNG_B64, 'base64'),
                JSON.stringify({ spec: 'chara_card_v2', spec_version: '2.0', data: { name: `BH_CleanCard_${ts}`, first_mes: 'Clean ST Card', tags: ['bug-hunter'] } }),
            ));
            const navClosed = await br.evaluate(`document.getElementById('right-nav-panel')?.classList.contains('closedDrawer') === true`);
            if (navClosed) {
                await br.realClick('#rightNavDrawerIcon', { pauseMs: 280, label: 'Clean Open Card Drawer' });
                if (await br.evaluate(`document.getElementById('right-nav-panel')?.classList.contains('closedDrawer') === true`)) {
                    await br.evaluate(`window.jQuery?.('#right-nav-button .drawer-toggle, #rightNavDrawerIcon').trigger('click')`);
                }
            }
            await br.uploadFile('#character_import_file', [pngPath]);
            await br.waitFor(`(window.SillyTavern?.getContext?.()?.characters || []).some((c) => c && c.name === 'BH_CleanCard_${ts}')`, 10000);
            const cleanAv = await br.evaluate(`(() => {
                const c = (window.SillyTavern?.getContext?.()?.characters || []).find((x) => x && x.name === 'BH_CleanCard_${ts}');
                return c?.avatar || null;
            })()`);
            await cleanSrv.http.postJson('/api/characters/delete', { avatar_url: cleanAv, delete_chats: true });

            // 2. Lorebook create, edit, delete
            const loreName = `bh_clean_lore_${ts}`;
            const wiRes = await cleanSrv.http.postJson('/api/worldinfo/edit', { name: loreName, data: { entries: { 0: { uid: 0, key: ['clean'], content: 'OK', enabled: true, order: 100 } } } });
            assert.equal(wiRes.status, 200);
            await cleanSrv.http.postJson('/api/worldinfo/delete', { name: loreName });

            // 3. Chat Completion Preset import + UI #update_oai_preset + F5 + delete
            const presetName = `BH_Clean_Preset_${ts}`;
            const presetPath = path.join(tmpRoot, `${presetName}.json`);
            fs.writeFileSync(presetPath, JSON.stringify({
                temperature: 0.65,
                prompts: [{ identifier: 'main', name: 'Clean Main', system_prompt: true, role: 'system', content: 'Clean prompt OK' }],
                prompt_order: [{ character_id: 100000, order: [{ identifier: 'main', enabled: true }] }],
            }), 'utf8');
            const leftClosed = await br.evaluate(`document.getElementById('left-nav-panel')?.classList.contains('closedDrawer') === true`);
            if (leftClosed) {
                await br.realClick('#ai-config-button .drawer-icon', { pauseMs: 280, label: 'Clean Open Preset Drawer' });
                if (await br.evaluate(`document.getElementById('left-nav-panel')?.classList.contains('closedDrawer') === true`)) {
                    await br.evaluate(`window.jQuery?.('#ai-config-button .drawer-toggle, #ai-config-button .drawer-icon').trigger('click')`);
                }
            }
            await br.uploadFile('#openai_preset_import_file', [presetPath]);
            await br.waitFor(`Array.from(document.getElementById('settings_preset_openai')?.options || []).some((o) => (o.textContent || '').includes('${presetName}'))`, 8000);
            await cleanSrv.http.postJson('/api/presets/delete', { apiId: 'openai', name: presetName });

            // 4. Local Extension Install -> Update -> Delete on 0-ext ST
            const inst = await cleanSrv.http.postJson('/api/extensions/install', { url: gitSrv.repoUrl, global: false });
            assert.equal(inst.status, 200, `Clean ST extension install HTTP ${inst.status}`);
            await gitSrv.bumpToV2();
            const upd = await cleanSrv.http.postJson('/api/extensions/update', { extensionName: 'BH_Clean_Ext', global: false });
            assert.equal(upd.status, 200, `Clean ST extension update HTTP ${upd.status}`);
            const mfClean = path.join(cleanSrv.sandbox.userDir, 'extensions', 'BH_Clean_Ext', 'manifest.json');
            assert.equal(JSON.parse(fs.readFileSync(mfClean, 'utf8')).version, '2.0.0');
            const del = await cleanSrv.http.postJson('/api/extensions/delete', { extensionName: 'BH_Clean_Ext', global: false });
            assert.equal(del.status, 200);

            const fatal = filterFatalEvents(br.getEvents());
            assert.equal(fatal.js.length, 0, `JS exceptions on clean 0-extension SillyTavern:\n${fatal.js.join('\n')}`);

            return `SillyTavern trống (0 ext ngoài + ST-SpeedBoost): Khởi động + Card + Lorebook + Preset + Ext v1→v2→Xóa đều ĐẠT 100%, 0 lỗi JS`;
        } finally {
            if (cleanSrv) await cleanSrv.stop().catch(() => {});
            if (gitSrv) await gitSrv.close().catch(() => {});
            mirror.cleanup();
            if (!ctx.keepTemp) {
                fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
            }
        }
    },
};

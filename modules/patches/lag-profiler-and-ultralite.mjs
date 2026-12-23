// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveStWorkspace } from '../st-workspace.mjs';
import { TOOL_VERSION } from '../logger.mjs';
import { updateConfigYamlText } from './config-and-settings.mjs';
import {
    readServerRamConfig,
    writeServerRamConfig,
    buildStartFastNodeBat,
    buildStartFastSh,
    buildStartBunSh,
    buildStartBunBat,
} from '../server-ram-policy.mjs';
import {
    BackupSession,
    assertInsideRoot,
    deploySpeedBoostFiles,
    writeFileAtomic,
} from '../patch-primitives.mjs';

/**
 * Installs or updates the unified ST-SpeedBoost & LagLog extension inside SillyTavern.
 * @param {string} rawStPath
 * @returns {Promise<{ ok: boolean, error?: string | null, backupId?: string | null, destDir?: string, message?: string }>}
 */
export async function installLagProfiler(rawStPath) {
    const stPath = path.resolve(String(rawStPath || '').trim());
    if (!fs.existsSync(path.join(stPath, 'server.js'))) {
        return { ok: false, error: 'Đường dẫn SillyTavern không hợp lệ.' };
    }
    const srcDir = fileURLToPath(new URL('../../extensions/ST-SpeedBoost', import.meta.url));
    const extBase = path.join(stPath, 'public', 'scripts', 'extensions', 'third-party');
    const destDir = path.join(extBase, 'ST-SpeedBoost');
    assertInsideRoot(stPath, destDir);

    const backup = new BackupSession(stPath, 'default-user', ['install_lag_profiler']);
    const deployRes = await deploySpeedBoostFiles(srcDir, destDir, { backup, requireAll: true });
    if (!deployRes.ok) {
        backup.saveManifest();
        return { ok: false, error: deployRes.error };
    }

    // Move legacy separate folders into backup snapshot so Manage Extensions shows only ONE clean entry
    const cleaned = [];
    for (const legacyName of ['ST-MobileBoost', 'ST-LagProfiler']) {
        const legacyDir = path.join(extBase, legacyName);
        if (fs.existsSync(legacyDir)) {
            assertInsideRoot(stPath, legacyDir);
            backup.moveToBackup(legacyDir);
            cleaned.push(legacyName);
        }
    }
    const backupId = backup.saveManifest();
    const cleanNote = cleaned.length ? ` Đã dời thư mục cũ vào backup (${cleaned.join(', ')}).` : '';

    return {
        ok: true,
        backupId,
        destDir,
        message: `Đã cài đặt gói gộp ST-SpeedBoost & LagLog (1 thư mục duy nhất)! Fast Plain-JSON Clone + Zero-Alloc getContext + World Info Aho-Corasick + Full-UI 60/120Hz Boost, nút ⚡ Import >500MB ngay trong Chat History, nút Bật/Tắt 1-Click Chế Độ Siêu Đơn Giản và LagLog Tắt mặc định (0 CPU nền) ngay trong Extensions → ⚡ ST-SpeedBoost.${cleanNote}`,
    };
}

/**
 * Updates Node/Bun launcher files inside ST root with the given RAM cap & UV threadpool size.
 * @param {import('../patch-primitives.mjs').BackupSession} backup
 * @param {string} stPath
 * @param {number} ramMB
 * @param {number} uvThreads
 * @param {{ platform?: string, isAndroid?: boolean, createNodeIfMissing?: boolean }} [opts]
 * @returns {string[]}
 */
function syncLaunchersForMode(backup, stPath, ramMB, uvThreads, opts = {}) {
    const platform = opts.platform || process.platform;
    const isAndroid = Boolean(opts.isAndroid);
    const isMac = !isAndroid && platform === 'darwin';
    const useUnix = isAndroid || platform !== 'win32';
    const createNodeIfMissing = Boolean(opts.createNodeIfMissing);
    const updated = [];

    if (useUnix) {
        const shPath = path.join(stPath, 'start-fast.sh');
        if (createNodeIfMissing || fs.existsSync(shPath)) {
            if (fs.existsSync(shPath)) backup.backupFile(shPath);
            else backup.recordCreated(shPath);
            writeFileAtomic(shPath, buildStartFastSh(ramMB, uvThreads, { isMac, isAndroid, isCommand: false }));
            try { fs.chmodSync(shPath, 0o755); } catch {}
            updated.push('start-fast.sh');
        }
        if (isMac) {
            const cmdPath = path.join(stPath, 'Start-Fast-Node.command');
            if (createNodeIfMissing || fs.existsSync(cmdPath)) {
                if (fs.existsSync(cmdPath)) backup.backupFile(cmdPath);
                else backup.recordCreated(cmdPath);
                writeFileAtomic(cmdPath, buildStartFastSh(ramMB, uvThreads, { isMac: true, isAndroid: false, isCommand: true }));
                try { fs.chmodSync(cmdPath, 0o755); } catch {}
                updated.push('Start-Fast-Node.command');
            }
        }
        if (!isAndroid) {
            const bunSh = path.join(stPath, 'start-bun.sh');
            if (fs.existsSync(bunSh)) {
                backup.backupFile(bunSh);
                writeFileAtomic(bunSh, buildStartBunSh(uvThreads, Math.max(1024, ramMB), { isMac, isCommand: false }));
                try { fs.chmodSync(bunSh, 0o755); } catch {}
                updated.push('start-bun.sh');
            }
            if (isMac) {
                const bunCmd = path.join(stPath, 'Start-Bun.command');
                if (fs.existsSync(bunCmd)) {
                    backup.backupFile(bunCmd);
                    writeFileAtomic(bunCmd, buildStartBunSh(uvThreads, Math.max(1024, ramMB), { isMac: true, isCommand: true }));
                    try { fs.chmodSync(bunCmd, 0o755); } catch {}
                    updated.push('Start-Bun.command');
                }
            }
        }
    } else {
        const batPath = path.join(stPath, 'Start-Fast-Node.bat');
        if (createNodeIfMissing || fs.existsSync(batPath)) {
            if (fs.existsSync(batPath)) backup.backupFile(batPath);
            else backup.recordCreated(batPath);
            writeFileAtomic(batPath, buildStartFastNodeBat(uvThreads, ramMB));
            updated.push('Start-Fast-Node.bat');
        }
        const bunBat = path.join(stPath, 'Start-Bun.bat');
        if (fs.existsSync(bunBat)) {
            backup.backupFile(bunBat);
            writeFileAtomic(bunBat, buildStartBunBat(uvThreads, Math.max(1024, ramMB)));
            updated.push('Start-Bun.bat');
        }
    }
    return updated;
}

/**
 * Toggles 1-Click Ultra-Lite ("Chế Độ Siêu Đơn Giản / Máy Cực Yếu") ON or OFF safely,
 * saving a reversible per-user snapshot and preserving all user chats, cards & Regex entries.
 * @param {string} rawStPath
 * @param {string} userHandle
 * @param {boolean} enabled
 * @param {{
 *   currentServerRamMB?: number | null,
 *   normalServerRamMB?: number | null,
 *   ultraLiteCache?: string,
 *   isAndroid?: boolean,
 *   ultraLiteRamMB?: number,
 *   platform?: string,
 *   normalMemoryCache?: string,
 *   normalThumbnailQuality?: number,
 *   normalUvThreads?: number,
 * }} [options]
 * @returns {Promise<{ ok: boolean, error?: string | null, backupId?: string | null, enabled?: boolean, changes?: string[], message?: string }>}
 */
export async function toggleUltraLiteMode(rawStPath, userHandle, enabled, options = {}) {
    let ws;
    try {
        ws = resolveStWorkspace(rawStPath, userHandle, { requireServerJs: true });
    } catch {
        return { ok: false, error: 'Đường dẫn SillyTavern không hợp lệ.' };
    }
    const enableFlag = Boolean(enabled);
    const { stPath, configPath, config, userHandle: targetUser, settingsPath } = ws;
    const serverRamCfgPath = path.join(stPath, 'st-server-ram.json');

    const backup = new BackupSession(stPath, targetUser, [enableFlag ? 'ultra_lite_on' : 'ultra_lite_off']);
    const changes = [];

    let settingsObj = null;
    let beforeRegexCount = -1;
    if (fs.existsSync(settingsPath)) {
        try {
            settingsObj = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
            beforeRegexCount = Array.isArray(settingsObj?.extension_settings?.regex)
                ? settingsObj.extension_settings.regex.length
                : -1;
        } catch (err) {
            return { ok: false, error: `Không đọc được settings.json: ${err.message}` };
        }
    }

    let savedPrevRamCfg = null;
    let savedPrevSnapshot = null;

    if (enableFlag) {
        const parsedRam = readServerRamConfig(stPath);
        const existingServerRamCfg = (parsedRam && !parsedRam.ultraLite) ? parsedRam : null;

        if (settingsObj) {
            settingsObj.power_user = settingsObj.power_user || {};
            settingsObj.extension_settings = settingsObj.extension_settings || {};
            const pu = settingsObj.power_user;
            const es = settingsObj.extension_settings;

            if (!es.st_speedboost_ultra_lite) {
                es.st_speedboost_ultra_lite_prev = {
                    fast_ui_mode: pu.fast_ui_mode ?? false,
                    blur_strength: pu.blur_strength ?? 10,
                    reduced_motion: pu.reduced_motion ?? false,
                    noShadows: pu.noShadows ?? false,
                    chat_truncation: typeof pu.chat_truncation === 'number' ? pu.chat_truncation : 50,
                    renderDepth: es?.tavern_helper?.render?.depth ?? null,
                    memoryCacheCapacity: config.memoryCacheCapacity || '512mb',
                    thumbnailQuality: config.thumbnailQuality || 95,
                    serverRamMB: options.currentServerRamMB || options.normalServerRamMB || null,
                    serverRamCfg: existingServerRamCfg,
                };
            }

            pu.fast_ui_mode = true;
            pu.blur_strength = 0;
            pu.reduced_motion = true;
            pu.noShadows = true;
            pu.chat_truncation = 12;
            changes.push('settings.json: fast_ui_mode=true, blur=0, reduced_motion=true, noShadows=true, chat_truncation=12');

            if (es?.tavern_helper?.render && typeof es.tavern_helper.render === 'object') {
                es.tavern_helper.render.depth = 1;
                changes.push('tavern_helper.render.depth=1');
            }
            if (es?.EjsTemplate && typeof es.EjsTemplate === 'object') {
                es.EjsTemplate.cache_enabled = 2;
                es.EjsTemplate.compile_workers = false;
                changes.push('EjsTemplate: cache_enabled=2, compile_workers=false');
            }
            es.st_speedboost_ultra_lite = true;

            const afterRegexCount = Array.isArray(es.regex) ? es.regex.length : -1;
            if (beforeRegexCount !== afterRegexCount) {
                return {
                    ok: false,
                    error: `Bảo vệ an toàn Regex: lệch số lượng Regex (${beforeRegexCount} → ${afterRegexCount}), đã hủy ghi settings.json!`,
                };
            }
            backup.backupFile(settingsPath);
            writeFileAtomic(settingsPath, JSON.stringify(settingsObj, null, 4));
        }

        const targetCache = options.ultraLiteCache || '128mb';
        if (fs.existsSync(configPath)) {
            const rawCfg = fs.readFileSync(configPath, 'utf8');
            const updCfg = updateConfigYamlText(rawCfg, {
                memoryCacheCapacity: targetCache,
                thumbnailQuality: 70,
                exactThumbnailQuality: true,
            });
            if (updCfg.changes.length > 0) {
                backup.backupFile(configPath);
                writeFileAtomic(configPath, updCfg.content);
                changes.push(`config.yaml: ${updCfg.changes.join(', ')}`);
            }
        }

        const targetRamMB = Math.max(
            options.isAndroid ? 512 : 1024,
            Math.round(Number(options.ultraLiteRamMB) || (options.isAndroid ? 768 : 1536)),
        );
        const leanRamCfg = {
            mode: 'custom',
            ultraLite: true,
            budgetMB: targetRamMB,
            caches: {
                chatsMB: 64,
                worldinfoBooks: 60,
                thumbnailsMB: 16,
                presetsMB: 32,
                tokenizersMax: 6000,
            },
        };
        if (fs.existsSync(serverRamCfgPath)) backup.backupFile(serverRamCfgPath);
        else backup.recordCreated(serverRamCfgPath);
        writeServerRamConfig(stPath, leanRamCfg);
        changes.push(`st-server-ram.json: trần ${targetRamMB} MB (chats 64MB, WB 60 cuốn, ảnh 16MB, preset 32MB)`);

        const updatedLaunchers = syncLaunchersForMode(backup, stPath, targetRamMB, 4, {
            platform: options.platform,
            isAndroid: options.isAndroid,
            createNodeIfMissing: true,
        });
        if (updatedLaunchers.length) {
            changes.push(`Cập nhật file chạy (${updatedLaunchers.join(', ')}) → ${targetRamMB} MB / 4 luồng I/O`);
        }

        // Install/update ST-SpeedBoost so live html.st-ultra-lite CSS & 1-iframe mode load immediately
        const srcDir = fileURLToPath(new URL('../../extensions/ST-SpeedBoost', import.meta.url));
        const extBase = path.join(stPath, 'public', 'scripts', 'extensions', 'third-party');
        const destDir = path.join(extBase, 'ST-SpeedBoost');
        assertInsideRoot(stPath, destDir);
        const deployRes = await deploySpeedBoostFiles(srcDir, destDir, { backup });
        if (!deployRes.ok) {
            const backupId = backup.saveManifest();
            return { ok: false, backupId, error: deployRes.error };
        }
        changes.push('Đã cài/đồng bộ ST-SpeedBoost (Full-UI 60/120Hz Boost + Chế Độ Siêu Đơn Giản)');
    } else {
        // Turn OFF Ultra-Lite cleanly and restore prior settings
        if (settingsObj) {
            settingsObj.power_user = settingsObj.power_user || {};
            settingsObj.extension_settings = settingsObj.extension_settings || {};
            const pu = settingsObj.power_user;
            const es = settingsObj.extension_settings;
            savedPrevSnapshot = (es.st_speedboost_ultra_lite_prev && typeof es.st_speedboost_ultra_lite_prev === 'object')
                ? es.st_speedboost_ultra_lite_prev
                : {};
            savedPrevRamCfg = savedPrevSnapshot.serverRamCfg || null;

            pu.fast_ui_mode = savedPrevSnapshot.fast_ui_mode !== undefined ? Boolean(savedPrevSnapshot.fast_ui_mode) : false;
            pu.blur_strength = savedPrevSnapshot.blur_strength !== undefined ? savedPrevSnapshot.blur_strength : 10;
            pu.reduced_motion = savedPrevSnapshot.reduced_motion !== undefined ? Boolean(savedPrevSnapshot.reduced_motion) : false;
            pu.noShadows = savedPrevSnapshot.noShadows !== undefined ? Boolean(savedPrevSnapshot.noShadows) : false;
            if (typeof savedPrevSnapshot.chat_truncation === 'number') {
                pu.chat_truncation = savedPrevSnapshot.chat_truncation;
            } else if (pu.chat_truncation === 12) {
                pu.chat_truncation = 50;
            }

            if (es?.tavern_helper?.render && typeof es.tavern_helper.render === 'object') {
                if (typeof savedPrevSnapshot.renderDepth === 'number') {
                    es.tavern_helper.render.depth = savedPrevSnapshot.renderDepth;
                } else if (es.tavern_helper.render.depth === 1) {
                    es.tavern_helper.render.depth = options.isAndroid ? 2 : 0;
                }
            }
            if (es?.EjsTemplate && typeof es.EjsTemplate === 'object') {
                es.EjsTemplate.cache_enabled = 2;
                es.EjsTemplate.compile_workers = false;
            }

            es.st_speedboost_ultra_lite = false;
            delete es.st_speedboost_ultra_lite_prev;

            const afterRegexCount = Array.isArray(es.regex) ? es.regex.length : -1;
            if (beforeRegexCount !== afterRegexCount) {
                return {
                    ok: false,
                    error: `Bảo vệ an toàn Regex: lệch số lượng Regex (${beforeRegexCount} → ${afterRegexCount}), đã hủy ghi settings.json!`,
                };
            }
            backup.backupFile(settingsPath);
            writeFileAtomic(settingsPath, JSON.stringify(settingsObj, null, 4));
            changes.push(`settings.json: đã khôi phục giao diện bình thường (chat_truncation=${pu.chat_truncation}, compile_workers=false)`);
        }

        const restoreCache = savedPrevSnapshot?.memoryCacheCapacity || options.normalMemoryCache || '512mb';
        const restoreThumbQ = Number(savedPrevSnapshot?.thumbnailQuality) || Number(options.normalThumbnailQuality) || (options.isAndroid ? 75 : 95);
        if (fs.existsSync(configPath)) {
            const rawCfg = fs.readFileSync(configPath, 'utf8');
            const updCfg = updateConfigYamlText(rawCfg, {
                memoryCacheCapacity: restoreCache,
                thumbnailQuality: restoreThumbQ,
                exactThumbnailQuality: true,
            });
            if (updCfg.changes.length > 0) {
                backup.backupFile(configPath);
                writeFileAtomic(configPath, updCfg.content);
                changes.push(`config.yaml: ${updCfg.changes.join(', ')}`);
            }
        }

        const curRamCfg = readServerRamConfig(stPath);
        if (curRamCfg?.ultraLite) {
            backup.backupFile(serverRamCfgPath);
            if (savedPrevRamCfg && typeof savedPrevRamCfg === 'object') {
                writeServerRamConfig(stPath, savedPrevRamCfg);
                changes.push('st-server-ram.json: đã khôi phục cấu hình cache riêng trước đó');
            } else {
                writeServerRamConfig(stPath, null);
                changes.push('st-server-ram.json: đã đưa về tự chia đều theo Trần RAM');
            }
        }

        const restoreRamMB = Number(savedPrevSnapshot?.serverRamMB) || Number(options.normalServerRamMB) || (options.isAndroid ? 1024 : 4096);
        const restoreThreads = Number(options.normalUvThreads) || (options.isAndroid ? 4 : 8);
        const updatedLaunchers = syncLaunchersForMode(backup, stPath, restoreRamMB, restoreThreads, {
            platform: options.platform,
            isAndroid: options.isAndroid,
            createNodeIfMissing: false,
        });
        if (updatedLaunchers.length) {
            changes.push(`Khôi phục file chạy (${updatedLaunchers.join(', ')}) → ${restoreRamMB} MB / ${restoreThreads} luồng I/O`);
        }
    }

    const backupId = backup.saveManifest();
    return {
        ok: true,
        enabled: enableFlag,
        backupId,
        changes,
        message: enableFlag
            ? 'Đã BẬT Chế Độ Siêu Đơn Giản (Máy Cực Yếu) + tắt EjsTemplate compile_workers chống treo 0% CPU!'
            : 'Đã TẮT Chế Độ Siêu Đơn Giản và khôi phục lại thiết lập bình thường!',
    };
}

/**
 * Removes the unified ST-SpeedBoost & LagLog extension (and any legacy folders) cleanly.
 * @param {string} rawStPath
 * @returns {{ ok: boolean, error?: string, removed?: boolean, message?: string }}
 */
export function removeLagProfiler(rawStPath) {
    const stPath = path.resolve(String(rawStPath || '').trim());
    if (!fs.existsSync(path.join(stPath, 'server.js'))) {
        return { ok: false, error: 'Đường dẫn SillyTavern không hợp lệ.' };
    }
    const extBase = path.join(stPath, 'public', 'scripts', 'extensions', 'third-party');
    const removed = [];
    for (const dirName of ['ST-SpeedBoost', 'ST-LagProfiler', 'ST-MobileBoost']) {
        const target = path.join(extBase, dirName);
        assertInsideRoot(stPath, target);
        if (fs.existsSync(target)) {
            fs.rmSync(target, { recursive: true, force: true });
            removed.push(dirName);
        }
    }
    if (removed.length > 0) {
        return { ok: true, removed: true, message: `Đã gỡ sạch extension (${removed.join(', ')}) khỏi SillyTavern.` };
    }
    return { ok: true, removed: false, message: 'ST-SpeedBoost & LagLog chưa được cài trong thư mục này.' };
}

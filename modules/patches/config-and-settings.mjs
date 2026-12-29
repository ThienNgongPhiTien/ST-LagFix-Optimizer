// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    walkTavernHelperScripts,
    getCardTavernHelperScripts,
    getWorldbookTavernHelperScripts,
    isUnpatchedCotRedos,
} from '../scanner.mjs';
import { resolveStWorkspace } from '../st-workspace.mjs';
import { TOOL_VERSION } from '../logger.mjs';
import { readCardJsonFast, writeCardJsonToPng } from '../png-utils.mjs';
import {
    readServerRamConfig,
    writeServerRamConfig,
    getSemiSpaceSizeMB,
    buildStartFastNodeBat,
    buildStartFastSh,
    buildStartBunSh,
    buildStartBunBat,
    buildUpdateStSafeBat,
    buildUpdateStSafeSh,
} from '../server-ram-policy.mjs';
import {
    BackupSession,
    assertInsideRoot,
    deploySpeedBoostFiles,
    writeFileAtomic,
} from '../patch-primitives.mjs';
import {
    findLeakedSettingsMobileRefs,
    recoverSettingsMobileRefsFromBackups,
} from '../settings-mobile-ref-recovery.mjs';

export { findLeakedSettingsMobileRefs, recoverSettingsMobileRefsFromBackups };

const MB = 1024 * 1024;
const KB = 1024;

/**
 * Patches extractAndSaveReasoning ReDoS bug inside a TavernHelper script string.
 * @param {string} content
 * @returns {string | null}
 */
function patchCotRedosContent(content) {
    if (!isUnpatchedCotRedos(content)) return null;
    const regex = /([ \t]*const\s+currentRegexStr\s*=\s*localStorage\.getItem\([^\n]+\n)/;
    const m = content.match(regex);
    if (!m) return null;
    const indent = (m[1].match(/^([ \t]*)/) || ['', '    '])[1];
    const guard =
        `\n${indent}// Chống ReDoS O(N^2): kiểm tra nhanh thẻ đóng trước khi chạy regex không neo đầu\n` +
        `${indent}if ((currentRegexStr === DEFAULT_REGEX_STR || currentRegexStr.includes("</(?:ECoT|think")) && !/<\\/(?:ECoT|think(?:ing)?)>/i.test(originalText)) return;\n`;
    return content.replace(regex, `$1${guard}`);
}

/**
 * Updates key/value pairs inside SillyTavern config.yaml while preserving all comments & structure.
 * @param {string} text
 * @param {{
 *   memoryCacheCapacity?: string,
 *   thumbnailQuality?: number,
 *   exactThumbnailQuality?: boolean,
 *   allowBackupLimitChange?: boolean,
 *   numberOfBackups?: number,
 *   maxTotalBackups?: number,
 *   enableServerPlugins?: boolean,
 *   enableKeepAlive?: boolean,
 *   disableKeepAlive?: boolean,
 * }} opts
 * @returns {{ changes: string[], content: string }}
 */
export function updateConfigYamlText(text, opts) {
    const usesCrlf = text.includes('\r\n');
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    let topSection = '';
    let subSection = '';
    let changes = [];

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        const stripped = raw.replace(/#.*$/, '');
        if (!stripped.trim()) continue;
        const prefix = (raw.match(/^(\s*)/) || ['', ''])[1];
        const indent = prefix.length;
        const m = stripped.trim().match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
        if (!m) continue;
        const key = m[1];
        const val = m[2].trim();
        const commentMatch = raw.match(/(\s+#.*)$/);
        const trailingComment = commentMatch ? commentMatch[1] : '';

        if (indent === 0) {
            topSection = key;
            subSection = '';
        } else if (indent <= 2) {
            if (!val) {
                subSection = key;
            } else if (topSection === 'performance') {
                if (key === 'memoryCacheCapacity' && opts.memoryCacheCapacity && val.replace(/^['"]|['"]$/g, '') !== opts.memoryCacheCapacity) {
                    changes.push(`memoryCacheCapacity: ${val} → ${opts.memoryCacheCapacity}`);
                    lines[i] = `${prefix}memoryCacheCapacity: ${opts.memoryCacheCapacity}${trailingComment}`;
                } else if (key === 'lazyLoadCharacters' && val !== 'true') {
                    changes.push(`lazyLoadCharacters: ${val} → true`);
                    lines[i] = `${prefix}lazyLoadCharacters: true${trailingComment}`;
                } else if (key === 'useDiskCache' && val !== 'true') {
                    changes.push(`useDiskCache: ${val} → true`);
                    lines[i] = `${prefix}useDiskCache: true${trailingComment}`;
                }
            } else if (topSection === 'thumbnails' && key === 'quality' && (opts.thumbnailQuality ?? 0) > 0) {
                const targetQuality = /** @type {number} */ (opts.thumbnailQuality);
                const cur = Number(val);
                const shouldUpdate = opts.exactThumbnailQuality
                    ? (cur !== targetQuality)
                    : (cur > targetQuality);
                if (shouldUpdate) {
                    changes.push(`thumbnails.quality: ${cur} → ${targetQuality}`);
                    lines[i] = `${prefix}quality: ${targetQuality}${trailingComment}`;
                }
            }
        } else if (opts.allowBackupLimitChange === true) {
            if (topSection === 'backups' && subSection === 'common' && key === 'numberOfBackups' && (opts.numberOfBackups ?? 0) > 0) {
                const cur = Number(val);
                if (cur !== opts.numberOfBackups) {
                    changes.push(`backups.common.numberOfBackups: ${cur} → ${opts.numberOfBackups}`);
                    lines[i] = `${prefix}numberOfBackups: ${opts.numberOfBackups}${trailingComment}`;
                }
            }
            if (topSection === 'backups' && subSection === 'chat' && key === 'maxTotalBackups' && (opts.maxTotalBackups ?? 0) > 0) {
                const cur = Number(val);
                if (cur !== opts.maxTotalBackups) {
                    changes.push(`backups.chat.maxTotalBackups: ${cur} → ${opts.maxTotalBackups}`);
                    lines[i] = `${prefix}maxTotalBackups: ${opts.maxTotalBackups}${trailingComment}`;
                }
            }
        }
    }

    if (opts.enableServerPlugins === true) {
        let foundPluginsFlag = false;
        for (let i = 0; i < lines.length; i++) {
            const m = lines[i].replace(/#.*$/, '').match(/^enableServerPlugins:\s*(.*)$/);
            if (m) {
                foundPluginsFlag = true;
                if (m[1].trim() !== 'true') {
                    const commentMatch = lines[i].match(/(\s+#.*)$/);
                    lines[i] = 'enableServerPlugins: true' + (commentMatch ? commentMatch[1] : '');
                    changes.push('enableServerPlugins: false → true');
                }
                break;
            }
        }
        if (!foundPluginsFlag) {
            if (lines.length && lines[lines.length - 1] !== '') lines.push('enableServerPlugins: true');
            else lines.splice(Math.max(0, lines.length - 1), 0, 'enableServerPlugins: true');
            changes.push('enableServerPlugins: true');
        }
    }

    if (
        opts.enableKeepAlive === true
        && opts.disableKeepAlive !== true
        && process.env.ST_LAGFIX_DISABLE_KEEPALIVE !== '1'
    ) {
        for (let i = 0; i < lines.length; i++) {
            const m = lines[i].replace(/#.*$/, '').match(/^enableKeepAlive:\s*(.*)$/);
            if (m) {
                if (m[1].trim() === 'false') {
                    const commentMatch = lines[i].match(/(\s+#.*)$/);
                    lines[i] = 'enableKeepAlive: true' + (commentMatch ? commentMatch[1] : '');
                    changes.push('enableKeepAlive: false → true');
                }
                break;
            }
        }
    }

    return {
        changes,
        content: lines.join(usesCrlf ? '\r\n' : '\n'),
    };
}

/**
 * Applies config.yaml, settings.json, preset/card/worldbook cleanup, launcher, and ST-SpeedBoost patches.
 * @param {{
 *   stPath: string,
 *   configPath: string,
 *   dataRootAbs?: string,
 *   targetUser?: string,
 *   userDir: string,
 *   settingsPath: string,
 *   presetsDir: string,
 *   charsDir: string,
 *   worldsDir: string,
 *   selected: Set<string>,
 *   backup: import('../patch-primitives.mjs').BackupSession,
 *   results: import('../patcher.mjs').PatchOutcome[],
 *   options: import('../patcher.mjs').ApplyOptimizationsOptions & {
 *     renderDepth?: number,
 *     memoryCacheCapacity?: string,
 *     uvThreadpoolSize?: number,
 *     v8MaxOldSpaceMB?: number,
 *     totalRamGB?: number,
 *     enableKeepAlive?: boolean,
 *     disableKeepAlive?: boolean,
 *   },
 * }} ctx
 * @returns {Promise<{ aborted: { ok: false, backupId?: string | null, error: string } } | null>}
 */
export async function applyConfigAndSettingsPatches(ctx) {
    const { stPath, configPath, dataRootAbs, targetUser, userDir, settingsPath, presetsDir, charsDir, worldsDir, selected, backup, results, options } = ctx;
    const needsSettings =
        selected.has('settings_dead_cache') || selected.has('cot_redos_fix') ||
        selected.has('opt_render_depth') || selected.has('opt_mobile_ui_lite') ||
        selected.has('duplicate_card_scripts') || selected.has('opt_disable_pipeline_profiler');
    let settingsObj = null;
    let settingsBeforeBytes = 0;
    let beforeRegexCount = -1;
    let settingsModified = false;
    if (needsSettings && fs.existsSync(settingsPath)) {
        try {
            settingsBeforeBytes = fs.statSync(settingsPath).size;
            settingsObj = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
            beforeRegexCount = Array.isArray(settingsObj?.extension_settings?.regex) ? settingsObj.extension_settings.regex.length : -1;
        } catch (err) {
            return { aborted: { ok: false, error: `Không đọc được settings.json: ${err.message}` } };
        }
    }
    // =========================================================================
    // 1. Tawa COT ReDoS Fix (settings.json + OpenAI Settings presets + cards)
    // =========================================================================
    if (selected.has('cot_redos_fix')) {
        try {
            let patchedSettings = 0;
            let patchedPresets = 0;
            let patchedCards = 0;

            if (settingsObj) {
                const trees = [
                    settingsObj?.extension_settings?.tavern_helper?.script?.scripts,
                    settingsObj?.oai_settings?.extensions?.tavern_helper?.scripts,
                ];
                for (const tree of trees) {
                    walkTavernHelperScripts(tree, (item) => {
                        if (isUnpatchedCotRedos(item.content)) {
                            const updated = patchCotRedosContent(item.content);
                            if (updated) {
                                item.content = updated;
                                patchedSettings++;
                                settingsModified = true;
                            }
                        }
                    });
                }
            }

            if (fs.existsSync(presetsDir)) {
                const files = fs.readdirSync(presetsDir).filter(f => f.toLowerCase().endsWith('.json'));
                for (const f of files) {
                    const fp = path.join(presetsDir, f);
                    try {
                        const raw = fs.readFileSync(fp, 'utf8');
                        if (!raw.includes('extractAndSaveReasoning')) continue;
                        const obj = JSON.parse(raw);
                        let changed = false;
                        walkTavernHelperScripts(obj?.extensions?.tavern_helper?.scripts, (item) => {
                            if (isUnpatchedCotRedos(item.content)) {
                                const updated = patchCotRedosContent(item.content);
                                if (updated) {
                                    item.content = updated;
                                    changed = true;
                                }
                            }
                        });
                        if (changed) {
                            backup.backupFile(fp);
                            writeFileAtomic(fp, JSON.stringify(obj, null, 4));
                            patchedPresets++;
                        }
                    } catch {}
                }
            }

            if (fs.existsSync(charsDir)) {
                const files = fs.readdirSync(charsDir).filter(f => f.toLowerCase().endsWith('.png'));
                for (const f of files) {
                    const fp = path.join(charsDir, f);
                    try {
                        const buf = fs.readFileSync(fp);
                        const card = readCardJsonFast(buf);
                        if (!card || !card.jsonText.includes('extractAndSaveReasoning')) continue;
                        const scripts = getCardTavernHelperScripts(card.parsed);
                        let changed = false;
                        walkTavernHelperScripts(scripts, (item) => {
                            if (isUnpatchedCotRedos(item.content)) {
                                const updated = patchCotRedosContent(item.content);
                                if (updated) {
                                    item.content = updated;
                                    changed = true;
                                }
                            }
                        });
                        if (changed) {
                            backup.backupFile(fp);
                            const newPng = writeCardJsonToPng(buf, JSON.stringify(card.parsed));
                            writeFileAtomic(fp, newPng);
                            patchedCards++;
                        }
                    } catch {}
                }
            }

            let patchedWorlds = 0;
            if (fs.existsSync(worldsDir)) {
                const wFiles = fs.readdirSync(worldsDir).filter(f => f.toLowerCase().endsWith('.json'));
                for (const f of wFiles) {
                    const fp = path.join(worldsDir, f);
                    try {
                        const raw = fs.readFileSync(fp, 'utf8');
                        if (!raw.includes('"tavern_helper"') || !raw.includes('extractAndSaveReasoning')) continue;
                        const obj = JSON.parse(raw);
                        const trees = getWorldbookTavernHelperScripts(obj);
                        let changed = false;
                        for (const tree of trees) {
                            walkTavernHelperScripts(tree, (item) => {
                                if (isUnpatchedCotRedos(item.content)) {
                                    const updated = patchCotRedosContent(item.content);
                                    if (updated) {
                                        item.content = updated;
                                        changed = true;
                                    }
                                }
                            });
                        }
                        if (changed) {
                            backup.backupFile(fp);
                            writeFileAtomic(fp, JSON.stringify(obj, null, 2));
                            patchedWorlds++;
                        }
                    } catch {}
                }
            }

            const total = patchedSettings + patchedPresets + patchedCards + patchedWorlds;
            results.push({
                id: 'cot_redos_fix',
                status: total > 0 ? 'applied' : 'skipped',
                message: total > 0
                    ? `Đã vá ReDoS trên ${patchedSettings} script trong settings.json, ${patchedPresets} preset, ${patchedCards} thẻ nhân vật và ${patchedWorlds} Worldbook.`
                    : 'Không tìm thấy script COT nào cần vá thêm.',
            });
        } catch (err) {
            results.push({ id: 'cot_redos_fix', status: 'failed', message: err.message });
        }
    }

    // =========================================================================
    // 2. Settings dead cache + orphan temp files + EjsTemplate optimization
    // =========================================================================
    if (selected.has('settings_dead_cache')) {
        try {
            const notes = [];
            let cleanedScripts = 0;
            let deadCacheModified = false;

            if (settingsObj) {
                const leakRes = recoverSettingsMobileRefsFromBackups(stPath, targetUser || 'default-user', settingsObj, {
                    dataRootAbs,
                    userDir,
                });
                if (leakRes.totalFound > 0) {
                    if (leakRes.recovered > 0) {
                        deadCacheModified = true;
                        notes.push(
                            leakRes.remaining > 0
                                ? `Khôi phục nguyên bản khớp SHA-256 cho ${leakRes.recovered}/${leakRes.totalFound} mã giữ chỗ mobile trong settings.json (còn ${leakRes.remaining} mục chưa có backup khớp SHA-256 — giữ nguyên)`
                                : `Khôi phục nguyên bản khớp SHA-256 cho toàn bộ ${leakRes.recovered} mã giữ chỗ mobile bị kẹt trong settings.json`,
                        );
                    } else {
                        notes.push(`Phát hiện ${leakRes.totalFound} mã giữ chỗ mobile bị kẹt trong settings.json nhưng chưa tìm thấy backup sạch khớp SHA-256 (giữ nguyên không xóa)`);
                    }
                }

                const trees = [
                    settingsObj?.extension_settings?.tavern_helper?.script?.scripts,
                    settingsObj?.oai_settings?.extensions?.tavern_helper?.scripts,
                ];
                for (const tree of trees) {
                    walkTavernHelperScripts(tree, (item) => {
                        if (item.enabled === false && item.data && typeof item.data === 'object') {
                            const mqznSize = item.data.mqzn_chat_data ? JSON.stringify(item.data.mqzn_chat_data).length : 0;
                            if (mqznSize > 100 * KB) {
                                item.data.mqzn_chat_data = {};
                                cleanedScripts++;
                                deadCacheModified = true;
                                notes.push(`Dọn ${(mqznSize / MB).toFixed(1)} MB mqzn_chat_data trong script đang tắt "${item.name}"`);
                            } else {
                                const dataSize = JSON.stringify(item.data).length;
                                if (dataSize > 2 * MB) {
                                    item.data = {};
                                    cleanedScripts++;
                                    deadCacheModified = true;
                                    notes.push(`Dọn ${(dataSize / MB).toFixed(1)} MB data chết trong script đang tắt "${item.name}"`);
                                }
                            }
                        }
                    });
                }

                const ejs = settingsObj?.extension_settings?.EjsTemplate;
                if (ejs && typeof ejs === 'object') {
                    if (ejs.cache_enabled !== 2 || ejs.compile_workers === true) {
                        ejs.cache_enabled = 2;
                        ejs.compile_workers = false;
                        deadCacheModified = true;
                        notes.push('EjsTemplate: bật cache_enabled = 2 & tắt compile_workers = false (chống treo 0% CPU trên card EJS)');
                    }
                }
            }

            // Clean duplicate & non-existent ghost third-party entries inside disabledExtensions (100% safe, zero extension data touched!)
            if (settingsObj?.extension_settings && Array.isArray(settingsObj.extension_settings.disabledExtensions)) {
                const origDisabled = settingsObj.extension_settings.disabledExtensions;
                const globalExtRoot = path.join(stPath, 'public', 'scripts', 'extensions', 'third-party');
                const userExtRoot = path.join(userDir, 'extensions');
                const seen = new Set();
                const cleaned = [];
                let removedDup = 0;
                let removedGhost = 0;
                for (const item of origDisabled) {
                    const key = String(item || '').trim();
                    if (!key) continue;
                    if (seen.has(key)) {
                        removedDup++;
                        continue;
                    }
                    if (key.startsWith('third-party/')) {
                        const folder = key.slice('third-party/'.length);
                        const existsGlobal = fs.existsSync(path.join(globalExtRoot, folder));
                        const existsUser = fs.existsSync(path.join(userExtRoot, folder));
                        if (!existsGlobal && !existsUser) {
                            removedGhost++;
                            continue;
                        }
                    }
                    seen.add(key);
                    cleaned.push(key);
                }
                if (removedDup > 0 || removedGhost > 0) {
                    settingsObj.extension_settings.disabledExtensions = cleaned;
                    deadCacheModified = true;
                    notes.push(`Dọn disabledExtensions: bỏ ${removedDup} mục trùng & ${removedGhost} extension cũ đã gỡ`);
                }
            }

            // Delete orphaned settings.json.* temp files
            let deletedOrphans = 0;
            let orphanMB = 0;
            if (fs.existsSync(userDir)) {
                for (const f of fs.readdirSync(userDir)) {
                    if (/^settings\.json\.\d+$/.test(f)) {
                        const fp = path.join(userDir, f);
                        try {
                            orphanMB += fs.statSync(fp).size / MB;
                            fs.unlinkSync(fp);
                            deletedOrphans++;
                        } catch {}
                    }
                }
            }
            if (deletedOrphans > 0) {
                notes.push(`Xóa ${deletedOrphans} file tạm settings.json.* (${orphanMB.toFixed(1)} MB)`);
            }
            if (deadCacheModified) settingsModified = true;

            const changedAny = deadCacheModified || deletedOrphans > 0;
            results.push({
                id: 'settings_dead_cache',
                status: changedAny ? 'applied' : 'skipped',
                message: notes.length > 0 ? notes.join('; ') : 'settings.json đã gọn sạch sẵn.',
            });
        } catch (err) {
            results.push({ id: 'settings_dead_cache', status: 'failed', message: err.message });
        }
    }

    // =========================================================================
    // 3. Optional: TavernHelper render depth = 3
    // =========================================================================
    if (selected.has('opt_render_depth')) {
        try {
            const targetDepth = Number(options.renderDepth) > 0 ? Number(options.renderDepth) : 3;
            const render = settingsObj?.extension_settings?.tavern_helper?.render;
            if (render && typeof render === 'object') {
                const prev = render.depth;
                if (prev !== targetDepth) {
                    render.depth = targetDepth;
                    settingsModified = true;
                    results.push({
                        id: 'opt_render_depth',
                        status: 'applied',
                        message: `Đã đặt tavern_helper.render.depth: ${prev} → ${targetDepth}`,
                    });
                } else {
                    results.push({ id: 'opt_render_depth', status: 'skipped', message: `render.depth đã là ${targetDepth}` });
                }
            } else {
                results.push({ id: 'opt_render_depth', status: 'skipped', message: 'Không tìm thấy cấu hình TavernHelper render' });
            }
        } catch (err) {
            results.push({ id: 'opt_render_depth', status: 'failed', message: err.message });
        }
    }

    // =========================================================================
    // 3b. Mobile / Low-End GPU Lite UI settings (settings.json + config.yaml thumbnails)
    // =========================================================================
    if (selected.has('opt_mobile_ui_lite')) {
        try {
            const notes = [];
            if (settingsObj) {
                settingsObj.power_user = settingsObj.power_user || {};
                const pu = settingsObj.power_user;
                if (!pu.fast_ui_mode) { pu.fast_ui_mode = true; settingsModified = true; notes.push('fast_ui_mode=true'); }
                if (pu.blur_strength !== 0) { pu.blur_strength = 0; settingsModified = true; notes.push('blur_strength=0'); }
                if (!pu.reduced_motion) { pu.reduced_motion = true; settingsModified = true; notes.push('reduced_motion=true'); }
                if (!pu.noShadows) { pu.noShadows = true; settingsModified = true; notes.push('noShadows=true'); }

                if (options.isAndroid && settingsObj?.extension_settings?.tavern_helper?.render) {
                    const targetDepth = Number(options.renderDepth) > 0 ? Number(options.renderDepth) : 2;
                    if (settingsObj.extension_settings.tavern_helper.render.depth !== targetDepth) {
                        settingsObj.extension_settings.tavern_helper.render.depth = targetDepth;
                        settingsModified = true;
                        notes.push(`render.depth=${targetDepth}`);
                    }
                }
            }
            if (options.isAndroid && fs.existsSync(configPath)) {
                const rawCfg = fs.readFileSync(configPath, 'utf8');
                const updCfg = updateConfigYamlText(rawCfg, { thumbnailQuality: 75 });
                if (updCfg.changes.length > 0) {
                    backup.backupFile(configPath);
                    writeFileAtomic(configPath, updCfg.content);
                    notes.push(...updCfg.changes);
                }
            }
            results.push({
                id: 'opt_mobile_ui_lite',
                status: notes.length > 0 ? 'applied' : 'skipped',
                message: notes.length > 0
                    ? `Đã bật chế độ giao diện siêu nhẹ: ${notes.join(', ')}.`
                    : 'Chế độ giao diện siêu nhẹ đã được bật sẵn.',
            });
        } catch (err) {
            results.push({ id: 'opt_mobile_ui_lite', status: 'failed', message: err.message });
        }
    }

    if (selected.has('opt_disable_pipeline_profiler') && settingsObj && typeof settingsObj === 'object') {
        try {
            if (!settingsObj.extension_settings || typeof settingsObj.extension_settings !== 'object') {
                settingsObj.extension_settings = {};
            }
            if (!Array.isArray(settingsObj.extension_settings.disabledExtensions)) {
                settingsObj.extension_settings.disabledExtensions = [];
            }
            const disabled = settingsObj.extension_settings.disabledExtensions;
            if (!disabled.includes('third-party/ST-Pipeline-Profiler')) {
                disabled.push('third-party/ST-Pipeline-Profiler');
                settingsModified = true;
                results.push({ id: 'opt_disable_pipeline_profiler', status: 'applied', message: 'Đã thêm third-party/ST-Pipeline-Profiler vào disabledExtensions (settings.json).' });
            } else {
                results.push({ id: 'opt_disable_pipeline_profiler', status: 'skipped', message: 'ST-Pipeline-Profiler đã được tắt sẵn.' });
            }
        } catch (err) {
            results.push({ id: 'opt_disable_pipeline_profiler', status: 'failed', message: err.message });
        }
    }

    // Flush settings.json once if modified (with strict Regex count integrity guard)
    if (settingsModified && settingsObj && fs.existsSync(settingsPath)) {
        const afterRegexCount = Array.isArray(settingsObj?.extension_settings?.regex)
            ? settingsObj.extension_settings.regex.length
            : -1;
        if (beforeRegexCount !== afterRegexCount) {
            const backupId = backup.saveManifest();
            return {
                aborted: {
                    ok: false,
                    backupId,
                    error: `Bảo vệ an toàn Regex: phát hiện lệch số lượng Regex (${beforeRegexCount} → ${afterRegexCount}), đã tự động hủy ghi settings.json để bảo toàn 100% dữ liệu!`,
                },
            };
        }
        backup.backupFile(settingsPath);
        const serialized = JSON.stringify(settingsObj, null, 4);
        writeFileAtomic(settingsPath, serialized);
        const afterBytes = fs.statSync(settingsPath).size;
        const settingsRes = results.find(r => r.id === 'settings_dead_cache');
        if (settingsRes && settingsRes.status === 'applied') {
            settingsRes.message += ` | settings.json: ${(settingsBeforeBytes / MB).toFixed(2)} MB → ${(afterBytes / MB).toFixed(2)} MB`;
        }
    }
    // =========================================================================
    // 4. Clean bloated mqzn_chat_data in OpenAI Settings presets
    // =========================================================================
    if (selected.has('preset_mqzn_cleanup')) {
        try {
            let cleanedCount = 0;
            let savedBytes = 0;
            if (fs.existsSync(presetsDir)) {
                const files = fs.readdirSync(presetsDir).filter(f => f.toLowerCase().endsWith('.json'));
                for (const f of files) {
                    const fp = path.join(presetsDir, f);
                    try {
                        const before = fs.statSync(fp).size;
                        if (before < 500 * KB) continue;
                        const raw = fs.readFileSync(fp, 'utf8');
                        if (!raw.includes('mqzn_chat_data')) continue;
                        const obj = JSON.parse(raw);
                        let changed = false;
                        walkTavernHelperScripts(obj?.extensions?.tavern_helper?.scripts, (item) => {
                            if (item.data?.mqzn_chat_data) {
                                const sz = JSON.stringify(item.data.mqzn_chat_data).length;
                                if (sz > 500 * KB) {
                                    item.data.mqzn_chat_data = {};
                                    changed = true;
                                }
                            }
                        });
                        if (changed) {
                            backup.backupFile(fp);
                            writeFileAtomic(fp, JSON.stringify(obj, null, 4));
                            const after = fs.statSync(fp).size;
                            savedBytes += Math.max(0, before - after);
                            cleanedCount++;
                        }
                    } catch {}
                }
            }
            if (fs.existsSync(worldsDir)) {
                const wFiles = fs.readdirSync(worldsDir).filter(f => f.toLowerCase().endsWith('.json'));
                for (const f of wFiles) {
                    const fp = path.join(worldsDir, f);
                    try {
                        const before = fs.statSync(fp).size;
                        if (before < 500 * KB) continue;
                        const raw = fs.readFileSync(fp, 'utf8');
                        if (!raw.includes('"tavern_helper"') || !raw.includes('mqzn_chat_data')) continue;
                        const obj = JSON.parse(raw);
                        const trees = getWorldbookTavernHelperScripts(obj);
                        let changed = false;
                        for (const tree of trees) {
                            walkTavernHelperScripts(tree, (item) => {
                                if (item.enabled === false && item.data?.mqzn_chat_data) {
                                    const sz = JSON.stringify(item.data.mqzn_chat_data).length;
                                    if (sz > 500 * KB) {
                                        item.data.mqzn_chat_data = {};
                                        changed = true;
                                    }
                                }
                            });
                        }
                        if (changed) {
                            backup.backupFile(fp);
                            writeFileAtomic(fp, JSON.stringify(obj, null, 2));
                            const after = fs.statSync(fp).size;
                            savedBytes += Math.max(0, before - after);
                            cleanedCount++;
                        }
                    } catch {}
                }
            }
            results.push({
                id: 'preset_mqzn_cleanup',
                status: cleanedCount > 0 ? 'applied' : 'skipped',
                message: cleanedCount > 0
                    ? `Đã làm sạch ${cleanedCount} preset/Worldbook phình to, tiết kiệm ${(savedBytes / MB).toFixed(2)} MB (giữ nguyên 100% prompt & lore).`
                    : 'Không có preset/Worldbook nào bị phình mqzn_chat_data.',
            });
        } catch (err) {
            results.push({ id: 'preset_mqzn_cleanup', status: 'failed', message: err.message });
        }
    }

    // =========================================================================
    // 5. Move duplicate case-colliding user extensions to backup
    // =========================================================================
    if (selected.has('duplicate_extensions')) {
        try {
            const userExtDir = path.join(userDir, 'extensions');
            const globalExtDir = path.join(stPath, 'public', 'scripts', 'extensions', 'third-party');
            const moved = [];
            if (fs.existsSync(userExtDir) && fs.existsSync(globalExtDir)) {
                const globalSet = new Set(
                    fs.readdirSync(globalExtDir, { withFileTypes: true })
                        .filter(e => e.isDirectory())
                        .map(e => e.name.toLowerCase()),
                );
                for (const e of fs.readdirSync(userExtDir, { withFileTypes: true })) {
                    if (e.isDirectory() && globalSet.has(e.name.toLowerCase())) {
                        backup.moveToBackup(path.join(userExtDir, e.name));
                        moved.push(e.name);
                    }
                }
            }
            results.push({
                id: 'duplicate_extensions',
                status: moved.length > 0 ? 'applied' : 'skipped',
                message: moved.length > 0
                    ? `Đã di chuyển ${moved.length} extension trùng vào backup: ${moved.join(', ')}`
                    : 'Không có extension trùng lặp.',
            });
        } catch (err) {
            results.push({ id: 'duplicate_extensions', status: 'failed', message: err.message });
        }
    }

    // =========================================================================
    // 6. Disable duplicate embedded TavernHelper scripts in PNG cards
    // =========================================================================
    if (selected.has('duplicate_card_scripts')) {
        try {
            const enabledGlobalNames = new Set();
            const enabledGlobalIds = new Set();
            walkTavernHelperScripts(settingsObj?.extension_settings?.tavern_helper?.script?.scripts, (item) => {
                if (item.enabled && item.name) enabledGlobalNames.add(String(item.name).trim());
                if (item.enabled && item.id) enabledGlobalIds.add(String(item.id).trim());
            });

            let cardsFixed = 0;
            let scriptsDisabled = 0;

            if (fs.existsSync(charsDir)) {
                const files = fs.readdirSync(charsDir).filter(f => f.toLowerCase().endsWith('.png'));
                for (const f of files) {
                    const fp = path.join(charsDir, f);
                    try {
                        const buf = fs.readFileSync(fp);
                        const card = readCardJsonFast(buf);
                        if (!card) continue;
                        const scripts = getCardTavernHelperScripts(card.parsed);
                        if (!scripts) continue;

                        const seenNames = new Set();
                        let changed = false;
                        walkTavernHelperScripts(scripts, (item) => {
                            if (!item.enabled || item.type === 'folder') return;
                            const normName = String(item.name || '').trim();
                            const normId = String(item.id || '').trim();
                            if (!normName) return;
                            if (seenNames.has(normName) || enabledGlobalNames.has(normName) || (normId && enabledGlobalIds.has(normId))) {
                                item.enabled = false;
                                changed = true;
                                scriptsDisabled++;
                            } else {
                                seenNames.add(normName);
                            }
                        });

                        if (changed) {
                            backup.backupFile(fp);
                            const newPng = writeCardJsonToPng(buf, JSON.stringify(card.parsed));
                            writeFileAtomic(fp, newPng);
                            cardsFixed++;
                        }
                    } catch {}
                }
            }

            results.push({
                id: 'duplicate_card_scripts',
                status: cardsFixed > 0 ? 'applied' : 'skipped',
                message: cardsFixed > 0
                    ? `Đã tắt ${scriptsDisabled} script chạy trùng trong ${cardsFixed} thẻ nhân vật.`
                    : 'Không có script trùng lặp trong thẻ nhân vật.',
            });
        } catch (err) {
            results.push({ id: 'duplicate_card_scripts', status: 'failed', message: err.message });
        }
    }

    // =========================================================================
    // 7. Hardware-aware config.yaml update
    // =========================================================================
    if (selected.has('config_cache_backups')) {
        try {
            if (!fs.existsSync(configPath)) {
                results.push({ id: 'config_cache_backups', status: 'skipped', message: 'Chưa có file config.yaml' });
            } else {
                const raw = fs.readFileSync(configPath, 'utf8');
                const updated = updateConfigYamlText(raw, {
                    memoryCacheCapacity: options.memoryCacheCapacity || '1gb',
                    enableKeepAlive: options.enableKeepAlive !== false && options.disableKeepAlive !== true && process.env.ST_LAGFIX_DISABLE_KEEPALIVE !== '1',
                    disableKeepAlive: options.disableKeepAlive === true,
                });
                if (updated.changes.length > 0) {
                    backup.backupFile(configPath);
                    writeFileAtomic(configPath, updated.content);
                    results.push({
                        id: 'config_cache_backups',
                        status: 'applied',
                        message: `Đã cập nhật config.yaml: ${updated.changes.join(', ')}`,
                    });
                } else {
                    results.push({ id: 'config_cache_backups', status: 'skipped', message: 'config.yaml đã tối ưu sẵn.' });
                }
            }
        } catch (err) {
            results.push({ id: 'config_cache_backups', status: 'failed', message: err.message });
        }
    }

    // =========================================================================
    // 8. Create Start-Fast launcher (Start-Fast-Node.bat on Windows, Start-Fast-Node.command + start-fast.sh on macOS, start-fast.sh on Android/Linux)
    // =========================================================================
    if (selected.has('create_start_fast')) {
        try {
            const platform = options.platform || process.platform;
            const isAndroid = Boolean(options.isAndroid);
            const isMac = !isAndroid && platform === 'darwin';
            const useUnix = isAndroid || platform !== 'win32';
            const forceLauncher = Boolean(options.forceUpdateLauncher || options.forceOverwrite || options.forceCleanReinstall);
            const uvThreads = Math.max(4, Math.min(16, Number(options.uvThreadpoolSize) || (isAndroid ? 4 : 8)));
            const ramMB = Math.max(512, Math.min(24576, Math.round(Number(options.v8MaxOldSpaceMB) || (isAndroid ? 1024 : 4096))));
            const semiSpaceMB = getSemiSpaceSizeMB({ totalRamGB: options.totalRamGB, maxRamMB: ramMB, isAndroid });
            const hasExpectedSemiSpace = (txt) => semiSpaceMB
                ? txt.includes(`--max-semi-space-size=${semiSpaceMB}`)
                : !txt.includes('--max-semi-space-size=');
            if (useUnix) {
                const shPath = path.join(stPath, 'start-fast.sh');
                const cmdPath = path.join(stPath, 'Start-Fast-Node.command');
                const existsSh = fs.existsSync(shPath);
                const existsCmd = isMac && fs.existsSync(cmdPath);
                const curSh = existsSh ? fs.readFileSync(shPath, 'utf8') : '';
                const curCmd = existsCmd ? fs.readFileSync(cmdPath, 'utf8') : '';
                const shFresh = existsSh && curSh.includes(`ST_SERVER_RAM_BUDGET_MB=${ramMB}`) && curSh.includes(`UV_THREADPOOL_SIZE=${uvThreads}`) && curSh.includes('NODE_COMPILE_CACHE=') && curSh.includes('/opt/homebrew/bin') && curSh.includes('BASH_SOURCE[0]') && hasExpectedSemiSpace(curSh);
                const cmdFresh = !isMac || (existsCmd && curCmd.includes(`ST_SERVER_RAM_BUDGET_MB=${ramMB}`) && curCmd.includes(`UV_THREADPOOL_SIZE=${uvThreads}`) && curCmd.includes('NODE_COMPILE_CACHE=') && curCmd.includes('/opt/homebrew/bin') && curCmd.includes('BASH_SOURCE[0]') && hasExpectedSemiSpace(curCmd));
                const safeShPath = path.join(stPath, 'update-st-safe.sh');
                const safeShExisted = fs.existsSync(safeShPath);
                if (!forceLauncher && shFresh && cmdFresh) {
                    if (!safeShExisted) {
                        backup.recordCreated(safeShPath);
                        writeFileAtomic(safeShPath, buildUpdateStSafeSh());
                        try { fs.chmodSync(safeShPath, 0o755); } catch {}
                    }
                    results.push({
                        id: 'create_start_fast',
                        status: safeShExisted ? 'skipped' : 'applied',
                        message: safeShExisted
                            ? (isMac
                                ? `Start-Fast-Node.command & start-fast.sh đã có bản mới nhất (UV_THREADPOOL_SIZE=${uvThreads}, Trần RAM ${ramMB} MB + V8 Compile Cache).`
                                : `start-fast.sh đã có bản mới nhất (UV_THREADPOOL_SIZE=${uvThreads}, Trần RAM ${ramMB} MB + V8 Compile Cache).`)
                            : 'Đã tạo update-st-safe.sh (cập nhật SillyTavern an toàn bằng git pull --ff-only).',
                    });
                } else {
                    if (existsSh) backup.backupFile(shPath);
                    else backup.recordCreated(shPath);
                    writeFileAtomic(shPath, buildStartFastSh(ramMB, uvThreads, { isMac, isAndroid, isCommand: false, totalRamGB: options.totalRamGB }));
                    try { fs.chmodSync(shPath, 0o755); } catch {}
                    if (safeShExisted) backup.backupFile(safeShPath);
                    else backup.recordCreated(safeShPath);
                    writeFileAtomic(safeShPath, buildUpdateStSafeSh());
                    try { fs.chmodSync(safeShPath, 0o755); } catch {}
                    if (isMac) {
                        if (existsCmd) backup.backupFile(cmdPath);
                        else backup.recordCreated(cmdPath);
                        writeFileAtomic(cmdPath, buildStartFastSh(ramMB, uvThreads, { isMac: true, isAndroid: false, isCommand: true, totalRamGB: options.totalRamGB }));
                        try { fs.chmodSync(cmdPath, 0o755); } catch {}
                    }
                    results.push({
                        id: 'create_start_fast',
                        status: 'applied',
                        message: isMac
                            ? `${(existsSh || existsCmd) ? 'Đã nâng cấp' : 'Đã tạo'} Start-Fast-Node.command (bấm đúp trên Finder) & start-fast.sh (tự nạp Homebrew/NVM PATH, NODE_ENV=production, NODE_COMPILE_CACHE, UV_THREADPOOL_SIZE=${uvThreads}, Trần RAM Server ${ramMB} MB / ${(ramMB / 1024).toFixed(1)} GB). Hãy luôn mở ST bằng file này!`
                            : (isAndroid
                                ? `${existsSh ? 'Đã cập nhật' : 'Đã tạo'} start-fast.sh (NODE_ENV=production, NODE_COMPILE_CACHE V8 bytecode, UV_THREADPOOL_SIZE=${uvThreads}, termux-wake-lock, Trần RAM Server ${ramMB} MB).`
                                : `${existsSh ? 'Đã cập nhật' : 'Đã tạo'} start-fast.sh (NODE_ENV=production, NODE_COMPILE_CACHE V8 bytecode, UV_THREADPOOL_SIZE=${uvThreads}, Trần RAM Server ${ramMB} MB).`),
                    });
                }
            } else {
                const batPath = path.join(stPath, 'Start-Fast-Node.bat');
                const exists = fs.existsSync(batPath);
                const cur = exists ? fs.readFileSync(batPath, 'utf8') : '';
                const safeBatPath = path.join(stPath, 'Update-ST-Safe.bat');
                const safeBatExisted = fs.existsSync(safeBatPath);
                const curSafeBat = safeBatExisted ? fs.readFileSync(safeBatPath, 'utf8') : '';
                const safeBatFresh = safeBatExisted && curSafeBat.includes('ST_LAGFIX_KEEP_QUICKEDIT');
                if (exists && !forceLauncher && cur.includes(`UV_THREADPOOL_SIZE=${uvThreads}`) && cur.includes(`ST_SERVER_RAM_BUDGET_MB=${ramMB}`) && cur.includes(`--max-old-space-size=${ramMB}`) && cur.includes('NODE_COMPILE_CACHE=') && cur.includes('ST_LAGFIX_KEEP_QUICKEDIT') && hasExpectedSemiSpace(cur)) {
                    if (!safeBatFresh) {
                        if (safeBatExisted) backup.backupFile(safeBatPath);
                        else backup.recordCreated(safeBatPath);
                        writeFileAtomic(safeBatPath, buildUpdateStSafeBat());
                    }
                    results.push({
                        id: 'create_start_fast',
                        status: safeBatFresh ? 'skipped' : 'applied',
                        message: safeBatFresh
                            ? `Start-Fast-Node.bat đã có bản mới nhất (UV_THREADPOOL_SIZE=${uvThreads}, Trần RAM ${ramMB} MB + V8 Compile Cache).`
                            : (safeBatExisted
                                ? 'Đã nâng cấp Update-ST-Safe.bat (tự động tắt QuickEdit CMD/PowerShell chống treo cửa sổ đen).'
                                : 'Đã tạo Update-ST-Safe.bat (cập nhật SillyTavern an toàn bằng git pull --ff-only).'),
                    });
                } else {
                    if (exists) backup.backupFile(batPath);
                    else backup.recordCreated(batPath);
                    writeFileAtomic(batPath, buildStartFastNodeBat(uvThreads, ramMB, { totalRamGB: options.totalRamGB }));
                    if (safeBatExisted) backup.backupFile(safeBatPath);
                    else backup.recordCreated(safeBatPath);
                    writeFileAtomic(safeBatPath, buildUpdateStSafeBat());
                    results.push({
                        id: 'create_start_fast',
                        status: 'applied',
                        message: exists
                            ? `Đã nâng cấp Start-Fast-Node.bat (NODE_COMPILE_CACHE V8 bytecode + UV_THREADPOOL_SIZE=${uvThreads} + Trần RAM Server ${ramMB} MB / ${(ramMB / 1024).toFixed(1)} GB). Hãy luôn mở ST bằng file này!`
                            : `Đã tạo Start-Fast-Node.bat (NODE_ENV=production + NODE_COMPILE_CACHE V8 bytecode + UV_THREADPOOL_SIZE=${uvThreads} + Trần RAM Server ${ramMB} MB / ${(ramMB / 1024).toFixed(1)} GB). Hãy luôn mở ST bằng file này!`,
                    });
                }
            }
        } catch (err) {
            results.push({ id: 'create_start_fast', status: 'failed', message: err.message });
        }
    }

    if (selected.has('opt_mobile_boost_ext')) {
        try {
            const forceOverwrite = Boolean(options.forceOverwrite || options.forceCleanReinstall);
            const srcDir = fileURLToPath(new URL('../../extensions/ST-SpeedBoost', import.meta.url));
            const extBase = path.join(stPath, 'public', 'scripts', 'extensions', 'third-party');
            const destDir = path.join(extBase, 'ST-SpeedBoost');
            assertInsideRoot(stPath, destDir);
            const deployRes = await deploySpeedBoostFiles(srcDir, destDir, { backup, forceOverwrite });

            // Automatically migrate/clean legacy separate folders (ST-MobileBoost & ST-LagProfiler) into backup!
            const migrated = [];
            for (const legacyName of ['ST-MobileBoost', 'ST-LagProfiler']) {
                const legacyDir = path.join(extBase, legacyName);
                if (fs.existsSync(legacyDir)) {
                    assertInsideRoot(stPath, legacyDir);
                    backup.moveToBackup(legacyDir);
                    migrated.push(legacyName);
                }
            }

            if (!deployRes.ok) {
                results.push({ id: 'opt_mobile_boost_ext', status: 'failed', message: deployRes.error || 'Deploy failed' });
            } else {
                const prunedFiles = Array.isArray(deployRes.pruned) ? deployRes.pruned : [];
                const migNote = migrated.length ? ` (đã tự gộp & dọn thư mục cũ: ${migrated.join(', ')})` : '';
                const pruneNote = prunedFiles.length ? ` (đã dọn file cũ: ${prunedFiles.join(', ')})` : '';
                results.push({
                    id: 'opt_mobile_boost_ext',
                    status: (deployRes.copied > 0 || prunedFiles.length > 0 || migrated.length > 0) ? 'applied' : 'skipped',
                    message: `Đã cài bộ gộp ST-SpeedBoost & LagLog v${TOOL_VERSION} vào 1 thư mục duy nhất (Hyper-Performance & 120Hz+ Edition: Scroll-Aware Scheduler + Hidden-Popper Guard + Regex Windowing + Safe Offscreen Iframe + Zero-Spawn .git + Fast Plain-JSON Clone + Zero-Alloc getContext + World Info Aho-Corasick + nút ⚡ Import >500MB + Virtualizer + SQLite L2)${migNote}${pruneNote}.`,
                });
            }
        } catch (err) {
            results.push({ id: 'opt_mobile_boost_ext', status: 'failed', message: err.message });
        }
    }

    if (selected.has('opt_create_start_bun')) {
        try {
            const platform = options.platform || process.platform;
            const isAndroid = Boolean(options.isAndroid);
            const isMac = !isAndroid && platform === 'darwin';
            const useUnix = isAndroid || platform !== 'win32';
            const forceLauncher = Boolean(options.forceUpdateLauncher || options.forceOverwrite || options.forceCleanReinstall);
            const uvThreads = Math.max(4, Math.min(16, Number(options.uvThreadpoolSize) || 8));
            const ramMB = Math.max(1024, Math.min(24576, Math.round(Number(options.v8MaxOldSpaceMB) || 4096)));
            const ramBytes = ramMB * 1048576;

            if (isAndroid) {
                results.push({ id: 'opt_create_start_bun', status: 'skipped', message: 'Bun chưa hỗ trợ ổn định trên Android Termux — hãy dùng start-fast.sh (Node.js LTS).' });
            } else if (useUnix) {
                const shPath = path.join(stPath, 'start-bun.sh');
                const cmdPath = path.join(stPath, 'Start-Bun.command');
                const existsSh = fs.existsSync(shPath);
                const existsCmd = isMac && fs.existsSync(cmdPath);
                const curSh = existsSh ? fs.readFileSync(shPath, 'utf8') : '';
                const curCmd = existsCmd ? fs.readFileSync(cmdPath, 'utf8') : '';
                const shFresh = existsSh && curSh.includes(`UV_THREADPOOL_SIZE=${uvThreads}`) && curSh.includes(`ST_SERVER_RAM_BUDGET_MB=${ramMB}`) && curSh.includes(`BUN_JSC_gcMaxHeapSize=${ramBytes}`) && curSh.includes('BASH_SOURCE[0]');
                const cmdFresh = !isMac || (existsCmd && curCmd.includes(`UV_THREADPOOL_SIZE=${uvThreads}`) && curCmd.includes(`ST_SERVER_RAM_BUDGET_MB=${ramMB}`) && curCmd.includes(`BUN_JSC_gcMaxHeapSize=${ramBytes}`) && curCmd.includes('BASH_SOURCE[0]'));
                if (!forceLauncher && shFresh && cmdFresh) {
                    results.push({
                        id: 'opt_create_start_bun',
                        status: 'skipped',
                        message: isMac
                            ? `Start-Bun.command & start-bun.sh đã là bản mới nhất (UV_THREADPOOL_SIZE=${uvThreads}, Trần RAM ${ramMB} MB).`
                            : `start-bun.sh đã là bản mới nhất (UV_THREADPOOL_SIZE=${uvThreads}, Trần RAM ${ramMB} MB).`,
                    });
                } else {
                    if (existsSh) backup.backupFile(shPath);
                    else backup.recordCreated(shPath);
                    writeFileAtomic(shPath, buildStartBunSh(uvThreads, ramMB, { isMac, isCommand: false }));
                    try { fs.chmodSync(shPath, 0o755); } catch {}
                    if (isMac) {
                        if (existsCmd) backup.backupFile(cmdPath);
                        else backup.recordCreated(cmdPath);
                        writeFileAtomic(cmdPath, buildStartBunSh(uvThreads, ramMB, { isMac: true, isCommand: true }));
                        try { fs.chmodSync(cmdPath, 0o755); } catch {}
                    }
                    results.push({
                        id: 'opt_create_start_bun',
                        status: 'applied',
                        message: isMac
                            ? `${(existsSh || existsCmd) ? 'Đã nâng cấp' : 'Đã tạo'} Start-Bun.command (bấm đúp trên Finder) & start-bun.sh (NODE_ENV=production + UV_THREADPOOL_SIZE=${uvThreads} + Trần RAM Bun ${ramMB} MB / BUN_JSC_gcMaxHeapSize đồng bộ 100% với Node.js).`
                            : `${existsSh ? 'Đã nâng cấp' : 'Đã tạo'} start-bun.sh (NODE_ENV=production + UV_THREADPOOL_SIZE=${uvThreads} + Trần RAM Bun ${ramMB} MB / BUN_JSC_gcMaxHeapSize).`,
                    });
                }
            } else {
                const batPath = path.join(stPath, 'Start-Bun.bat');
                const exists = fs.existsSync(batPath);
                const cur = exists ? fs.readFileSync(batPath, 'utf8') : '';
                if (exists && !forceLauncher && cur.includes(`UV_THREADPOOL_SIZE=${uvThreads}`) && cur.includes(`ST_SERVER_RAM_BUDGET_MB=${ramMB}`) && cur.includes(`BUN_JSC_gcMaxHeapSize=${ramBytes}`) && cur.includes('ST_LAGFIX_KEEP_QUICKEDIT')) {
                    results.push({ id: 'opt_create_start_bun', status: 'skipped', message: `Start-Bun.bat đã là bản mới nhất (UV_THREADPOOL_SIZE=${uvThreads}, Trần RAM ${ramMB} MB).` });
                } else {
                    if (exists) backup.backupFile(batPath);
                    else backup.recordCreated(batPath);
                    writeFileAtomic(batPath, buildStartBunBat(uvThreads, ramMB));
                    results.push({
                        id: 'opt_create_start_bun',
                        status: 'applied',
                        message: exists
                            ? `Đã nâng cấp Start-Bun.bat (UV_THREADPOOL_SIZE=${uvThreads} + Trần RAM Bun ${ramMB} MB / BUN_JSC_gcMaxHeapSize đồng bộ 100% với Start-Fast-Node.bat).`
                            : `Đã tạo Start-Bun.bat (NODE_ENV=production + UV_THREADPOOL_SIZE=${uvThreads} + Trần RAM Bun ${ramMB} MB / BUN_JSC_gcMaxHeapSize).`,
                    });
                }
            }
        } catch (err) {
            results.push({ id: 'opt_create_start_bun', status: 'failed', message: err.message });
        }
    }
    return null;
}

/**
 * Applies optional maintenance patches such as clearing regenerable character caches.
 * @param {{
 *   dataRootAbs: string,
 *   selected: Set<string>,
 *   results: import('../patcher.mjs').PatchOutcome[],
 * }} ctx
 * @returns {Promise<void>}
 */
export async function applyMaintenancePatches(ctx) {
    const { dataRootAbs, selected, results } = ctx;
    // =========================================================================
    // 16. Optional: Clear _cache/characters (regenerable disk cache)
    // =========================================================================
    if (selected.has('opt_clear_char_cache')) {
        try {
            const cacheDir = path.join(dataRootAbs, '_cache', 'characters');
            let removed = 0;
            let freedBytes = 0;
            if (fs.existsSync(cacheDir)) {
                for (const e of fs.readdirSync(cacheDir, { withFileTypes: true })) {
                    if (!e.isFile()) continue;
                    const fp = path.join(cacheDir, e.name);
                    try {
                        freedBytes += fs.statSync(fp).size;
                        fs.unlinkSync(fp);
                        removed++;
                    } catch {}
                }
            }
            results.push({
                id: 'opt_clear_char_cache',
                status: removed > 0 ? 'applied' : 'skipped',
                message: removed > 0
                    ? `Đã dọn ${removed} file cache cũ (giải phóng ${(freedBytes / MB).toFixed(1)} MB; ST sẽ tự tạo lại sạch).`
                    : 'Thư mục _cache/characters đã trống.',
            });
        } catch (err) {
            results.push({ id: 'opt_clear_char_cache', status: 'failed', message: err.message });
        }
    }

    // =========================================================================
    // 17. Optional: Prune old files in user backups/ safely (NEVER delete safety_chat_/chat_safety_; keep 15 settings + >=2/char & >=30 chat_*)
    // =========================================================================
    if (selected.has('opt_prune_backups')) {
        results.push({
            id: 'opt_prune_backups',
            status: 'skipped',
            message: '🛡️ Đã khóa vĩnh viễn tính năng xóa backup để bảo vệ 100% file sao lưu của bạn (0 file bị xóa).',
        });
    }
}

/**
 * Installs or updates the unified ST-SpeedBoost & LagLog v3.0.0 extension (single folder)
 * and automatically cleans up any legacy separate ST-LagProfiler / ST-MobileBoost folders.
 */

export { installLagProfiler, toggleUltraLiteMode, removeLagProfiler } from './lag-profiler-and-ultralite.mjs';

// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */

const KB = 1024;
const MB = 1024 * 1024;
const GB = 1024 * 1024 * 1024;

export const SAFE_CLEANUP_CHECK_IDS = Object.freeze([
    'opt_clear_char_cache',
    'settings_dead_cache',
    'preset_mqzn_cleanup',
    'duplicate_card_scripts',
    'duplicate_extensions',
]);

const ABS_PATH_FRAGMENT_RE = /(?:[A-Za-z]:[\\/][^\s"'`<>|]*|\\\\[^\s"'`<>|]*|\/(?:Users|home|var|tmp|mnt|sdcard|storage|data|opt|etc|root)\/[^\s"'`<>|]*)/gi;
const DRIVE_PREFIX_RE = /^[A-Za-z]:$/;
const BARE_UNIX_ROOT_RE = /^\/(?:Users|home|var|tmp|mnt|sdcard|storage|data|opt|etc|root)\/+$/i;

/**
 * @typedef {{
 *   name: string,
 *   sizeLabel: string,
 *   sizeBytes: number,
 * }} BloatOffenderPreview
 */

/**
 * @typedef {{
 *   id: string,
 *   checkId: string | null,
 *   title: string,
 *   detail: string,
 *   sizeBytes: number,
 *   sizeLabel: string,
 *   count: number,
 *   actionLabel?: string,
 *   safeToClean: boolean,
 *   advice?: string,
 *   topOffenders: BloatOffenderPreview[],
 * }} BloatItem
 */

/**
 * @typedef {{
 *   name: string,
 *   category: 'cleanable' | 'browserRam' | 'storageWatch',
 *   groupLabel: string,
 *   sizeBytes: number,
 *   sizeLabel: string,
 *   pctOfMax: number,
 *   checkId: string | null,
 * }} BloatTopOffender
 */

/**
 * @typedef {{
 *   summary: {
 *     cleanableMB: number,
 *     browserRamHeavyMB: number,
 *     storageWatchMB: number,
 *     cleanableActionCount: number,
 *     totalFindings: number,
 *   },
 *   categories: {
 *     cleanable: BloatItem[],
 *     browserRam: BloatItem[],
 *     storageWatch: BloatItem[],
 *   },
 *   topOffenders: BloatTopOffender[],
 * }} BloatReport
 */

/**
 * @param {unknown} val
 * @returns {number}
 */
function nonNegNum(val) {
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * @param {unknown} bytes
 * @returns {string}
 */
export function formatBloatSize(bytes) {
    const b = nonNegNum(bytes);
    if (b >= GB) return `${(b / GB).toFixed(2)} GB`;
    if (b >= MB) return `${(b / MB).toFixed(b >= 100 * MB ? 1 : 2)} MB`;
    if (b >= KB) return `${Math.round(b / KB)} KB`;
    return `${Math.round(b)} B`;
}

/**
 * Strips absolute filesystem path prefixes so only basenames/labels ever surface.
 * @param {unknown} raw
 * @param {string} [fallback]
 * @returns {string}
 */
function sanitizeLabel(raw, fallback = '(không tên)') {
    const s = String(raw ?? '').trim();
    if (!s) return fallback;
    const cleaned = s.replace(ABS_PATH_FRAGMENT_RE, (frag) => {
        if (BARE_UNIX_ROOT_RE.test(frag)) return '';
        const parts = frag.split(/[\\/]+/).filter(Boolean);
        const leaf = parts.length ? parts[parts.length - 1] : '';
        if (!leaf || DRIVE_PREFIX_RE.test(leaf)) return '';
        return leaf;
    }).replace(/\s{2,}/g, ' ').trim();
    if (!cleaned || DRIVE_PREFIX_RE.test(cleaned)) return fallback;
    if (cleaned.includes('\\')) {
        const parts = cleaned.split(/[\\/]+/).filter(Boolean);
        const leaf = parts.length ? parts[parts.length - 1] : '';
        return !leaf || DRIVE_PREFIX_RE.test(leaf) ? fallback : leaf;
    }
    return cleaned;
}

/**
 * Extracts a privacy-safe basename from a file or directory name.
 * @param {unknown} raw
 * @param {string} [fallback]
 * @returns {string}
 */
function sanitizeBasename(raw, fallback = '(không tên)') {
    const s = String(raw ?? '').trim();
    if (!s || BARE_UNIX_ROOT_RE.test(s)) return fallback;
    const parts = s.split(/[\\/]+/).filter(Boolean);
    const leaf = parts.length ? parts[parts.length - 1] : '';
    if (!leaf || DRIVE_PREFIX_RE.test(leaf)) return fallback;
    return sanitizeLabel(leaf, fallback);
}

/**
 * @param {number} bytes
 * @returns {number}
 */
function bytesToMB(bytes) {
    return +(nonNegNum(bytes) / MB).toFixed(2);
}

/**
 * Builds a privacy-safe, read-only Bloat & Heavy Culprit report from already-collected scanner facts.
 * Performs zero filesystem I/O and never leaks absolute paths.
 * @param {Record<string, any> | null | undefined} facts
 * @returns {BloatReport}
 */
export function buildBloatReport(facts) {
    const f = facts && typeof facts === 'object' ? facts : {};
    const settingsStats = f.settingsStats && typeof f.settingsStats === 'object' ? f.settingsStats : {};
    const presetsStats = f.presetsStats && typeof f.presetsStats === 'object' ? f.presetsStats : {};
    const worldsStats = f.worldsStats && typeof f.worldsStats === 'object' ? f.worldsStats : {};
    const cardStats = f.cardStats && typeof f.cardStats === 'object' ? f.cardStats : {};
    const duplicateExtensions = Array.isArray(f.duplicateExtensions) ? f.duplicateExtensions : [];
    const xray = f.xray && typeof f.xray === 'object' ? f.xray : {};
    const charCacheStats = f.charCacheStats && typeof f.charCacheStats === 'object' ? f.charCacheStats : {};
    const backupsStats = f.backupsStats && typeof f.backupsStats === 'object' ? f.backupsStats : {};

    /** @type {BloatItem[]} */
    const cleanable = [];
    /** @type {BloatItem[]} */
    const browserRam = [];
    /** @type {BloatItem[]} */
    const storageWatch = [];
    /** @type {Array<{ name: string, category: 'cleanable' | 'browserRam' | 'storageWatch', groupLabel: string, sizeBytes: number, checkId: string | null }>} */
    const offenderPool = [];

    // =========================================================================
    // 1. Cleanable (Safe 1-click actions backed by SAFE_CLEANUP_CHECK_IDS)
    // =========================================================================
    const charCacheBytes = nonNegNum(charCacheStats.totalBytes) || Math.round(nonNegNum(charCacheStats.totalMB) * MB);
    const charCacheCount = Math.floor(nonNegNum(charCacheStats.count));
    if (charCacheBytes > 0) {
        const sizeLabel = formatBloatSize(charCacheBytes);
        cleanable.push({
            id: 'char_disk_cache',
            checkId: 'opt_clear_char_cache',
            title: 'Thư mục cache nhân vật (_cache/characters)',
            detail: charCacheCount > 0
                ? `${charCacheCount.toLocaleString('vi-VN')} file cache cũ — SillyTavern sẽ tự tạo lại gọn gàng khi mở lại`
                : 'File cache nhân vật cũ có thể xóa an toàn — SillyTavern sẽ tự tạo lại',
            sizeBytes: charCacheBytes,
            sizeLabel,
            count: charCacheCount || 1,
            actionLabel: 'Dọn cache ngay',
            safeToClean: true,
            topOffenders: [{ name: '_cache/characters', sizeLabel, sizeBytes: charCacheBytes }],
        });
        offenderPool.push({
            name: '_cache/characters',
            category: 'cleanable',
            groupLabel: 'Cache nhân vật',
            sizeBytes: charCacheBytes,
            checkId: 'opt_clear_char_cache',
        });
    }

    const bloatedDisabledScripts = Array.isArray(settingsStats.bloatedDisabledScripts) ? settingsStats.bloatedDisabledScripts : [];
    const orphanTempFiles = Array.isArray(settingsStats.orphanTempFiles) ? settingsStats.orphanTempFiles : [];
    const disabledExtDupCount = Math.floor(nonNegNum(settingsStats.disabledExtDupCount));
    const disabledExtGhostCount = Math.floor(nonNegNum(settingsStats.disabledExtGhostCount));
    const dupGhostCount = disabledExtDupCount + disabledExtGhostCount;

    /** @type {BloatOffenderPreview[]} */
    const settingsCleanEntries = [];
    let deadScriptsBytes = 0;
    for (const bs of bloatedDisabledScripts) {
        if (!bs || typeof bs !== 'object') continue;
        const b = nonNegNum(bs.sizeBytes) || Math.round(nonNegNum(bs.sizeMB) * MB);
        deadScriptsBytes += b;
        settingsCleanEntries.push({
            name: sanitizeLabel(bs.name, '(script tắt)'),
            sizeBytes: b,
            sizeLabel: formatBloatSize(b),
        });
    }
    if (deadScriptsBytes === 0 && nonNegNum(settingsStats.bloatedDisabledMB) > 0) {
        deadScriptsBytes = Math.round(nonNegNum(settingsStats.bloatedDisabledMB) * MB);
    }
    let orphanBytes = 0;
    for (const ofile of orphanTempFiles) {
        if (!ofile || typeof ofile !== 'object') continue;
        const b = nonNegNum(ofile.sizeBytes) || Math.round(nonNegNum(ofile.sizeMB) * MB);
        orphanBytes += b;
        settingsCleanEntries.push({
            name: sanitizeBasename(ofile.name, 'settings.json.tmp'),
            sizeBytes: b,
            sizeLabel: formatBloatSize(b),
        });
    }
    const settingsDeadBytes = deadScriptsBytes + orphanBytes;
    if (bloatedDisabledScripts.length > 0 || orphanTempFiles.length > 0 || dupGhostCount > 0 || settingsDeadBytes > 0) {
        settingsCleanEntries.sort((a, b) => b.sizeBytes - a.sizeBytes || a.name.localeCompare(b.name));
        const topDead = settingsCleanEntries.slice(0, 5);
        /** @type {string[]} */
        const parts = [];
        if (bloatedDisabledScripts.length > 0) parts.push(`${bloatedDisabledScripts.length} script đang tắt ôm cache chết`);
        if (orphanTempFiles.length > 0) parts.push(`${orphanTempFiles.length} file rác tạm settings.json.*`);
        if (dupGhostCount > 0) parts.push(`${dupGhostCount} mục disabledExtensions trùng/đã gỡ`);
        cleanable.push({
            id: 'settings_dead_cache',
            checkId: 'settings_dead_cache',
            title: 'Cache chết & file rác tạm trong settings.json',
            detail: parts.length ? parts.join(' • ') : 'Dọn sạch dữ liệu rác trong settings.json (không đụng script đang bật)',
            sizeBytes: settingsDeadBytes,
            sizeLabel: settingsDeadBytes > 0 ? formatBloatSize(settingsDeadBytes) : `${dupGhostCount} mục thừa`,
            count: bloatedDisabledScripts.length + orphanTempFiles.length + (dupGhostCount > 0 ? 1 : 0),
            actionLabel: 'Dọn rác settings',
            safeToClean: true,
            topOffenders: topDead,
        });
        for (const item of topDead) {
            if (item.sizeBytes > 0) {
                offenderPool.push({
                    name: item.name,
                    category: 'cleanable',
                    groupLabel: 'Rác settings.json',
                    sizeBytes: item.sizeBytes,
                    checkId: 'settings_dead_cache',
                });
            }
        }
    }

    const bloatedPresets = Array.isArray(presetsStats.bloatedPresets) ? presetsStats.bloatedPresets : [];
    const bloatedWorlds = Array.isArray(worldsStats.bloatedWorlds) ? worldsStats.bloatedWorlds : [];
    /** @type {BloatOffenderPreview[]} */
    const mqznEntries = [];
    let mqznBytes = 0;
    for (const p of bloatedPresets) {
        if (!p || typeof p !== 'object') continue;
        const b = nonNegNum(p.mqznBytes) || Math.round(nonNegNum(p.mqznMB) * MB);
        mqznBytes += b;
        mqznEntries.push({
            name: sanitizeBasename(p.file, 'preset.json'),
            sizeBytes: b,
            sizeLabel: formatBloatSize(b),
        });
    }
    for (const w of bloatedWorlds) {
        if (!w || typeof w !== 'object') continue;
        const b = nonNegNum(w.mqznBytes) || Math.round(nonNegNum(w.mqznMB) * MB);
        mqznBytes += b;
        mqznEntries.push({
            name: sanitizeBasename(w.file, 'world.json'),
            sizeBytes: b,
            sizeLabel: formatBloatSize(b),
        });
    }
    if (mqznBytes === 0) {
        const fallbackMB = nonNegNum(presetsStats.bloatedTotalMB) + nonNegNum(worldsStats.bloatedTotalMB);
        if (fallbackMB > 0) mqznBytes = Math.round(fallbackMB * MB);
    }
    if (mqznEntries.length > 0 || mqznBytes > 0) {
        mqznEntries.sort((a, b) => b.sizeBytes - a.sizeBytes || a.name.localeCompare(b.name));
        const topMqzn = mqznEntries.slice(0, 5);
        /** @type {string[]} */
        const parts = [];
        if (bloatedPresets.length > 0) parts.push(`${bloatedPresets.length} Preset`);
        if (bloatedWorlds.length > 0) parts.push(`${bloatedWorlds.length} Worldbook`);
        cleanable.push({
            id: 'preset_world_mqzn',
            checkId: 'preset_mqzn_cleanup',
            title: 'Rác lịch sử chat (mqzn_chat_data) trong Preset & Worldbook',
            detail: `${parts.join(' & ') || 'Preset/Worldbook'} bị đóng gói thừa dữ liệu chat cũ (giữ nguyên 100% prompt, regex & mã lệnh)`,
            sizeBytes: mqznBytes,
            sizeLabel: formatBloatSize(mqznBytes),
            count: mqznEntries.length || 1,
            actionLabel: 'Dọn rác Preset',
            safeToClean: true,
            topOffenders: topMqzn,
        });
        for (const item of topMqzn) {
            if (item.sizeBytes > 0) {
                offenderPool.push({
                    name: item.name,
                    category: 'cleanable',
                    groupLabel: 'Rác Preset / WB',
                    sizeBytes: item.sizeBytes,
                    checkId: 'preset_mqzn_cleanup',
                });
            }
        }
    }

    const dupCardScripts = Array.isArray(cardStats.duplicateCardScripts) ? cardStats.duplicateCardScripts : [];
    if (dupCardScripts.length > 0) {
        let totalDupScripts = 0;
        /** @type {BloatOffenderPreview[]} */
        const topDupCards = dupCardScripts.slice(0, 5).map((c) => {
            const cnt = Array.isArray(c?.duplicates) && c.duplicates.length > 0 ? c.duplicates.length : 1;
            totalDupScripts += cnt;
            return {
                name: sanitizeBasename(c?.file, 'card.png'),
                sizeBytes: 0,
                sizeLabel: `${cnt} script trùng`,
            };
        });
        for (let i = 5; i < dupCardScripts.length; i++) {
            const c = dupCardScripts[i];
            totalDupScripts += Array.isArray(c?.duplicates) && c.duplicates.length > 0 ? c.duplicates.length : 1;
        }
        cleanable.push({
            id: 'duplicate_card_scripts',
            checkId: 'duplicate_card_scripts',
            title: 'Script nhúng bị chạy lặp trong thẻ nhân vật PNG',
            detail: `${dupCardScripts.length} thẻ có ${totalDupScripts} script lặp ngay trong thẻ hoặc đã bật sẵn ở Global Scripts (chỉ tắt bản trùng, không xóa code)`,
            sizeBytes: 0,
            sizeLabel: `${totalDupScripts} script trùng`,
            count: dupCardScripts.length,
            actionLabel: 'Tắt script trùng',
            safeToClean: true,
            topOffenders: topDupCards,
        });
    }

    if (duplicateExtensions.length > 0) {
        /** @type {BloatOffenderPreview[]} */
        const topDupExt = duplicateExtensions.slice(0, 5).map((d) => ({
            name: sanitizeBasename(d?.userFolder || d?.globalFolder, 'extension'),
            sizeBytes: 0,
            sizeLabel: `v${sanitizeLabel(d?.userVersion, '?')} vs v${sanitizeLabel(d?.globalVersion, '?')}`,
        }));
        cleanable.push({
            id: 'duplicate_extensions',
            checkId: 'duplicate_extensions',
            title: 'Extension cài trùng giữa thư mục user & third-party',
            detail: `${duplicateExtensions.length} extension bị tải kép do khác chữ hoa/thường (chuyển bản trùng vào backup an toàn)`,
            sizeBytes: 0,
            sizeLabel: `${duplicateExtensions.length} extension trùng`,
            count: duplicateExtensions.length,
            actionLabel: 'Gỡ bản trùng',
            safeToClean: true,
            topOffenders: topDupExt,
        });
    }

    // =========================================================================
    // 2. Browser RAM Culprits (Strictly Read-Only: safeToClean: false, checkId: null)
    // =========================================================================
    const heavyThObj = settingsStats.heavyEnabledThScripts || xray.heavyEnabledThScripts || null;
    const heavyThListRaw = Array.isArray(settingsStats.heavyEnabledThList) && settingsStats.heavyEnabledThList.length > 0
        ? settingsStats.heavyEnabledThList
        : (Array.isArray(heavyThObj?.topNames) ? heavyThObj.topNames : []);
    let heavyEnabledThBytes = nonNegNum(heavyThObj?.totalBytes) || Math.round(nonNegNum(heavyThObj?.totalMB) * MB);
    /** @type {BloatOffenderPreview[]} */
    const heavyThOffenders = heavyThListRaw
        .filter((x) => x && typeof x === 'object')
        .map((x) => {
            const b = nonNegNum(x.bytes ?? x.sizeBytes) || Math.round(nonNegNum(x.mb ?? x.sizeMB) * MB);
            return {
                name: sanitizeLabel(x.name, '(script TH)'),
                sizeBytes: b,
                sizeLabel: formatBloatSize(b),
            };
        })
        .filter((x) => x.sizeBytes > 0)
        .toSorted((a, b) => b.sizeBytes - a.sizeBytes || a.name.localeCompare(b.name))
        .slice(0, 5);
    if (heavyEnabledThBytes === 0 && heavyThOffenders.length > 0) {
        heavyEnabledThBytes = heavyThOffenders.reduce((acc, x) => acc + x.sizeBytes, 0);
    }
    let hasThScriptOffenders = false;
    if (heavyEnabledThBytes > 0) {
        hasThScriptOffenders = true;
        const thCount = Math.floor(nonNegNum(heavyThObj?.count)) || heavyThOffenders.length || 1;
        browserRam.push({
            id: 'heavy_enabled_th_scripts',
            checkId: null,
            title: 'Script TavernHelper toàn cục đang BẬT nặng',
            detail: `${thCount} script đang bật chiếm ${formatBloatSize(heavyEnabledThBytes)} mã JS — nạp thường trực vào RAM tab trình duyệt trên mọi thẻ`,
            sizeBytes: heavyEnabledThBytes,
            sizeLabel: formatBloatSize(heavyEnabledThBytes),
            count: thCount,
            safeToClean: false,
            advice: 'Mở SillyTavern → TavernHelper → Global Scripts và tắt các script nặng không dùng thường xuyên để giải phóng RAM tab trình duyệt (tool tuyệt đối không tự tắt/xóa).',
            topOffenders: heavyThOffenders,
        });
        for (const item of heavyThOffenders) {
            offenderPool.push({
                name: item.name,
                category: 'browserRam',
                groupLabel: 'TH Script (Đang bật)',
                sizeBytes: item.sizeBytes,
                checkId: null,
            });
        }
    }

    const heavyRxObj = settingsStats.heavyGlobalRegexes || xray.heavyGlobalRegexes || null;
    const heavyRxListRaw = Array.isArray(settingsStats.heavyGlobalRegexList) && settingsStats.heavyGlobalRegexList.length > 0
        ? settingsStats.heavyGlobalRegexList
        : (Array.isArray(heavyRxObj?.topNames) ? heavyRxObj.topNames : []);
    let heavyGlobalRxBytes = nonNegNum(heavyRxObj?.totalBytes) || Math.round(nonNegNum(heavyRxObj?.totalKB) * KB);
    /** @type {BloatOffenderPreview[]} */
    const heavyRxOffenders = heavyRxListRaw
        .filter((x) => x && typeof x === 'object')
        .map((x) => {
            const b = nonNegNum(x.bytes ?? x.sizeBytes) || Math.round(nonNegNum(x.kb) * KB);
            return {
                name: sanitizeLabel(x.name, '(global regex)'),
                sizeBytes: b,
                sizeLabel: formatBloatSize(b),
            };
        })
        .filter((x) => x.sizeBytes > 0)
        .toSorted((a, b) => b.sizeBytes - a.sizeBytes || a.name.localeCompare(b.name))
        .slice(0, 5);
    if (heavyGlobalRxBytes === 0 && heavyRxOffenders.length > 0) {
        heavyGlobalRxBytes = heavyRxOffenders.reduce((acc, x) => acc + x.sizeBytes, 0);
    }
    if (heavyGlobalRxBytes > 0) {
        const rxCount = Math.floor(nonNegNum(heavyRxObj?.count)) || heavyRxOffenders.length || 1;
        browserRam.push({
            id: 'heavy_global_regexes',
            checkId: null,
            title: 'Regex toàn cục chứa khung HTML nặng (>= 100 KB)',
            detail: `${rxCount} global regex đang bật (tổng ${formatBloatSize(heavyGlobalRxBytes)}) chạy lại trên mọi tin nhắn Markdown`,
            sizeBytes: heavyGlobalRxBytes,
            sizeLabel: formatBloatSize(heavyGlobalRxBytes),
            count: rxCount,
            safeToClean: false,
            advice: 'Chuyển regex nặng sang Scoped Regex (gắn riêng cho thẻ cần dùng) hoặc tắt bớt trong Extensions → Regex để giảm giật lúc cuộn và render.',
            topOffenders: heavyRxOffenders,
        });
        for (const item of heavyRxOffenders) {
            offenderPool.push({
                name: item.name,
                category: 'browserRam',
                groupLabel: 'Global Regex HTML',
                sizeBytes: item.sizeBytes,
                checkId: null,
            });
        }
    }

    const disabledThObj = settingsStats.disabledThScriptsBloat || xray.disabledThScriptsBloat || null;
    const disabledThListRaw = Array.isArray(settingsStats.disabledThBloatList) && settingsStats.disabledThBloatList.length > 0
        ? settingsStats.disabledThBloatList
        : (Array.isArray(disabledThObj?.topNames) ? disabledThObj.topNames : []);
    let disabledThBytes = nonNegNum(disabledThObj?.totalBytes) || Math.round(nonNegNum(disabledThObj?.totalMB) * MB);
    /** @type {BloatOffenderPreview[]} */
    const disabledThOffenders = disabledThListRaw
        .filter((x) => x && typeof x === 'object')
        .map((x) => {
            const b = nonNegNum(x.bytes ?? x.sizeBytes) || Math.round(nonNegNum(x.mb ?? x.sizeMB) * MB);
            return {
                name: sanitizeLabel(x.name, '(script tắt)'),
                sizeBytes: b,
                sizeLabel: formatBloatSize(b),
            };
        })
        .filter((x) => x.sizeBytes > 0)
        .toSorted((a, b) => b.sizeBytes - a.sizeBytes || a.name.localeCompare(b.name))
        .slice(0, 5);
    if (disabledThBytes === 0 && disabledThOffenders.length > 0) {
        disabledThBytes = disabledThOffenders.reduce((acc, x) => acc + x.sizeBytes, 0);
    }
    if (disabledThBytes > 0) {
        hasThScriptOffenders = true;
        const disCount = Math.floor(nonNegNum(disabledThObj?.count)) || disabledThOffenders.length || 1;
        browserRam.push({
            id: 'disabled_th_scripts_bloat',
            checkId: null,
            title: 'Script TavernHelper đang TẮT chiếm dung lượng lớn',
            detail: `${disCount} script đã tắt vẫn giữ ${formatBloatSize(disabledThBytes)} trong settings.json — làm chậm tải & lưu cài đặt`,
            sizeBytes: disabledThBytes,
            sizeLabel: formatBloatSize(disabledThBytes),
            count: disCount,
            safeToClean: false,
            advice: 'Tool chỉ báo để bạn biết, tuyệt đối không tự xóa script. Nếu không còn dùng tới, hãy xuất sao lưu rồi xóa thủ công trong TavernHelper.',
            topOffenders: disabledThOffenders,
        });
        for (const item of disabledThOffenders) {
            offenderPool.push({
                name: item.name,
                category: 'browserRam',
                groupLabel: 'TH Script (Đã tắt)',
                sizeBytes: item.sizeBytes,
                checkId: null,
            });
        }
    }

    const heavyKeysRaw = Array.isArray(settingsStats.heavyKeys) && settingsStats.heavyKeys.length > 0
        ? settingsStats.heavyKeys
        : (Array.isArray(xray.heavySettingsKeys) ? xray.heavySettingsKeys : []);
    /** @type {BloatOffenderPreview[]} */
    const heavyKeyOffenders = heavyKeysRaw
        .filter((k) => k && typeof k === 'object')
        .map((k) => {
            const b = nonNegNum(k.bytes ?? k.sizeBytes) || Math.round(nonNegNum(k.mb) * MB);
            const rawKey = k.key || k.shortKey || '(key)';
            const suffix = k.isDisabled ? ' [đã tắt]' : '';
            return {
                name: `${sanitizeLabel(rawKey, '(key)')}${suffix}`,
                sizeBytes: b,
                sizeLabel: formatBloatSize(b),
            };
        })
        .filter((x) => x.sizeBytes > 0)
        .toSorted((a, b) => b.sizeBytes - a.sizeBytes || a.name.localeCompare(b.name))
        .slice(0, 5);
    if (heavyKeyOffenders.length > 0) {
        const heavyKeysBytes = heavyKeyOffenders.reduce((acc, x) => acc + x.sizeBytes, 0);
        browserRam.push({
            id: 'heavy_settings_keys',
            checkId: null,
            title: 'Các mục chiếm dung lượng lớn trong settings.json',
            detail: `Top ${heavyKeyOffenders.length} nhánh nặng nhất tổng ${formatBloatSize(heavyKeysBytes)} (file settings.json tải toàn bộ vào RAM tab)`,
            sizeBytes: heavyKeysBytes,
            sizeLabel: formatBloatSize(heavyKeysBytes),
            count: heavyKeyOffenders.length,
            safeToClean: false,
            advice: 'Kiểm tra các nhánh đánh dấu [đã tắt] của extension không còn dùng. Không tự sửa tay settings.json khi SillyTavern đang chạy.',
            topOffenders: heavyKeyOffenders,
        });
        for (const item of heavyKeyOffenders) {
            // Avoid duplicating extension_settings.tavern_helper when individual TH script offenders are already charted.
            if (hasThScriptOffenders && item.name.startsWith('extension_settings.tavern_helper')) continue;
            offenderPool.push({
                name: item.name,
                category: 'browserRam',
                groupLabel: 'Nhánh settings.json',
                sizeBytes: item.sizeBytes,
                checkId: null,
            });
        }
    }

    // =========================================================================
    // 3. Storage Watch (Strictly Read-Only: safeToClean: false, checkId: null)
    // =========================================================================
    const cardDisabledRegexRaw = Array.isArray(cardStats.disabledRegexBloatCards) && cardStats.disabledRegexBloatCards.length > 0
        ? cardStats.disabledRegexBloatCards
        : (Array.isArray(xray.disabledCardRegexBloat) ? xray.disabledCardRegexBloat : []);
    /** @type {BloatOffenderPreview[]} */
    const cardDisabledRegexOffenders = cardDisabledRegexRaw
        .filter((c) => c && typeof c === 'object')
        .map((c) => {
            const b = nonNegNum(c.totalBytes ?? c.sizeBytes) || Math.round(nonNegNum(c.totalMB) * MB);
            return {
                name: sanitizeBasename(c.file, 'card.png'),
                sizeBytes: b,
                sizeLabel: formatBloatSize(b),
            };
        })
        .filter((x) => x.sizeBytes > 0)
        .toSorted((a, b) => b.sizeBytes - a.sizeBytes || a.name.localeCompare(b.name));
    const cardDisabledRegexBytes = cardDisabledRegexOffenders.reduce((acc, x) => acc + x.sizeBytes, 0);
    if (cardDisabledRegexBytes > 0) {
        const topCardRx = cardDisabledRegexOffenders.slice(0, 5);
        storageWatch.push({
            id: 'card_disabled_regex_bloat',
            checkId: null,
            title: 'Thẻ PNG chứa regex ĐÃ TẮT phình lớn (>= 500 KB)',
            detail: `${cardDisabledRegexOffenders.length} thẻ nhân vật giữ ${formatBloatSize(cardDisabledRegexBytes)} regex đã tắt trong metadata PNG`,
            sizeBytes: cardDisabledRegexBytes,
            sizeLabel: formatBloatSize(cardDisabledRegexBytes),
            count: cardDisabledRegexOffenders.length,
            safeToClean: false,
            advice: 'Chỉ xem — tool tuyệt đối không tự sửa file thẻ PNG gốc. Bạn có thể dọn bớt regex tắt thủ công trong trình sửa thẻ của SillyTavern.',
            topOffenders: topCardRx,
        });
        for (const item of topCardRx) {
            offenderPool.push({
                name: item.name,
                category: 'storageWatch',
                groupLabel: 'Regex tắt trong thẻ PNG',
                sizeBytes: item.sizeBytes,
                checkId: null,
            });
        }
    }

    const rawTopCards = Array.isArray(cardStats.topCards) && cardStats.topCards.length > 0
        ? cardStats.topCards
        : (Array.isArray(cardStats.largeCards) ? cardStats.largeCards : []);
    /** @type {BloatOffenderPreview[]} */
    const heavyCardOffenders = rawTopCards
        .filter((c) => c && typeof c === 'object')
        .map((c) => {
            const b = nonNegNum(c.pngBytes) || Math.round(nonNegNum(c.pngMB) * MB);
            const jsonMB = nonNegNum(c.jsonMB);
            return {
                name: sanitizeBasename(c.file, 'card.png'),
                sizeBytes: b,
                sizeLabel: formatBloatSize(b),
                isHeavy: b >= 5 * MB || jsonMB >= 5,
            };
        })
        .filter((x) => x.isHeavy && x.sizeBytes > 0)
        .toSorted((a, b) => b.sizeBytes - a.sizeBytes || a.name.localeCompare(b.name))
        .slice(0, 5)
        .map(({ name, sizeBytes, sizeLabel }) => ({ name, sizeBytes, sizeLabel }));
    if (heavyCardOffenders.length > 0) {
        const heavyCardsBytes = heavyCardOffenders.reduce((acc, x) => acc + x.sizeBytes, 0);
        storageWatch.push({
            id: 'largest_png_cards',
            checkId: null,
            title: 'Thẻ nhân vật PNG dung lượng lớn (>= 5 MB)',
            detail: `Top ${heavyCardOffenders.length} thẻ nặng nhất chiếm ${formatBloatSize(heavyCardsBytes)} — tiêu tốn RAM giải nén danh sách nhân vật`,
            sizeBytes: heavyCardsBytes,
            sizeLabel: formatBloatSize(heavyCardsBytes),
            count: heavyCardOffenders.length,
            safeToClean: false,
            advice: 'Chỉ xem — tuyệt đối không tự nén hoặc ghi đè thẻ PNG của bạn. Nên bật Lazy Load Characters và bộ đệm memoryCacheCapacity hợp lý.',
            topOffenders: heavyCardOffenders,
        });
        for (const item of heavyCardOffenders) {
            offenderPool.push({
                name: item.name,
                category: 'storageWatch',
                groupLabel: 'Thẻ PNG lớn',
                sizeBytes: item.sizeBytes,
                checkId: null,
            });
        }
    }

    const rawTopBigChats = Array.isArray(xray.topBigChats)
        ? xray.topBigChats
        : (Array.isArray(f.topBigChats) ? f.topBigChats : []);
    const rawBloatedChats = Array.isArray(xray.bloatedChats) ? xray.bloatedChats : [];
    /** @type {Map<string, BloatOffenderPreview>} */
    const chatMap = new Map();
    for (const c of [...rawTopBigChats, ...rawBloatedChats]) {
        if (!c || typeof c !== 'object') continue;
        const charName = sanitizeBasename(c.char, '(nhân vật)');
        const fileName = sanitizeBasename(c.file, 'chat.jsonl');
        const label = `${charName} • ${fileName}`;
        const b = nonNegNum(c.sizeBytes ?? c.sz) || Math.round(nonNegNum(c.fileMB ?? c.sizeMB) * MB);
        if (b <= 0) continue;
        const existing = chatMap.get(label);
        if (!existing || b > existing.sizeBytes) {
            chatMap.set(label, { name: label, sizeBytes: b, sizeLabel: formatBloatSize(b) });
        }
    }
    const heavyChatOffenders = [...chatMap.values()]
        .toSorted((a, b) => b.sizeBytes - a.sizeBytes || a.name.localeCompare(b.name))
        .slice(0, 5);
    const heavyChatsBytes = heavyChatOffenders.reduce((acc, x) => acc + x.sizeBytes, 0);
    if (heavyChatsBytes > 0) {
        storageWatch.push({
            id: 'largest_chats_readonly',
            checkId: null,
            title: 'File lịch sử chat nặng (>= 10 MB) — 🔒 Chỉ đọc',
            detail: `${heavyChatOffenders.length} file chat nặng nhất tổng ${formatBloatSize(heavyChatsBytes)} — tuyệt đối không tự sửa hay xóa`,
            sizeBytes: heavyChatsBytes,
            sizeLabel: formatBloatSize(heavyChatsBytes),
            count: heavyChatOffenders.length,
            safeToClean: false,
            advice: '🔒 Khóa bảo vệ chat: tool tuyệt đối không tự xóa lịch sử chat. Nếu chat bị chậm vì metadata phình lớn, chỉ dùng công cụ Dọn Chat Thủ Công (có sao lưu riêng).',
            topOffenders: heavyChatOffenders,
        });
        for (const item of heavyChatOffenders) {
            offenderPool.push({
                name: item.name,
                category: 'storageWatch',
                groupLabel: 'Chat nặng (Chỉ đọc)',
                sizeBytes: item.sizeBytes,
                checkId: null,
            });
        }
    }

    const backupBytes = nonNegNum(backupsStats.totalBytes) || Math.round(nonNegNum(backupsStats.totalMB) * MB);
    const backupCount = Math.floor(nonNegNum(backupsStats.count));
    if (backupBytes > 0) {
        const sizeLabel = formatBloatSize(backupBytes);
        storageWatch.push({
            id: 'backups_readonly',
            checkId: null,
            title: 'Thư mục sao lưu gốc backups/ — 🔒 Khóa bảo vệ 100%',
            detail: `${backupCount.toLocaleString('vi-VN')} file sao lưu gốc (${sizeLabel}) — luôn được giữ nguyên vẹn`,
            sizeBytes: backupBytes,
            sizeLabel,
            count: backupCount || 1,
            safeToClean: false,
            advice: '🔒 Khóa bảo vệ 100%: ST-LagFix Optimizer tuyệt đối không bao giờ xóa file trong backups/ hay hạ giới hạn sao lưu của SillyTavern.',
            topOffenders: [{ name: 'backups/', sizeLabel, sizeBytes: backupBytes }],
        });
        offenderPool.push({
            name: 'backups/',
            category: 'storageWatch',
            groupLabel: 'Backup gốc (Khóa)',
            sizeBytes: backupBytes,
            checkId: null,
        });
    }

    const userImages = xray.userImages && typeof xray.userImages === 'object' ? xray.userImages : null;
    const userImagesBytes = nonNegNum(userImages?.totalBytes) || Math.round(nonNegNum(userImages?.totalMB) * MB);
    const userImagesCount = Math.floor(nonNegNum(userImages?.count));
    if (userImagesBytes > 0) {
        const sizeLabel = formatBloatSize(userImagesBytes);
        storageWatch.push({
            id: 'user_images_readonly',
            checkId: null,
            title: 'Kho ảnh người dùng (user/images/) — 🔒 Chỉ đọc',
            detail: `${userImagesCount.toLocaleString('vi-VN')} ảnh (${sizeLabel}) — chỉ thống kê dung lượng lưu trữ`,
            sizeBytes: userImagesBytes,
            sizeLabel,
            count: userImagesCount || 1,
            safeToClean: false,
            advice: 'ST-SpeedBoost đã tự bật tải lười ảnh & HTTP cache 7 ngày để ảnh nhiều không làm giật chat. Tool tuyệt đối không tự xóa ảnh.',
            topOffenders: [{ name: 'user/images/', sizeLabel, sizeBytes: userImagesBytes }],
        });
        offenderPool.push({
            name: 'user/images/',
            category: 'storageWatch',
            groupLabel: 'Kho ảnh (Chỉ đọc)',
            sizeBytes: userImagesBytes,
            checkId: null,
        });
    }

    const topPresetsRaw = Array.isArray(presetsStats.topPresets) ? presetsStats.topPresets : [];
    const topWorldsRaw = Array.isArray(worldsStats.topWorlds) ? worldsStats.topWorlds : [];
    /** @type {BloatOffenderPreview[]} */
    const heavyPwOffenders = [...topPresetsRaw, ...topWorldsRaw]
        .filter((x) => x && typeof x === 'object' && nonNegNum(x.fileMB) >= 5 && nonNegNum(x.mqznMB) === 0)
        .map((x) => {
            const b = Math.round(nonNegNum(x.fileMB) * MB);
            return {
                name: sanitizeBasename(x.file, 'file.json'),
                sizeBytes: b,
                sizeLabel: formatBloatSize(b),
            };
        })
        .toSorted((a, b) => b.sizeBytes - a.sizeBytes || a.name.localeCompare(b.name))
        .slice(0, 5);
    if (heavyPwOffenders.length > 0) {
        const pwBytes = heavyPwOffenders.reduce((acc, x) => acc + x.sizeBytes, 0);
        storageWatch.push({
            id: 'heavy_presets_worlds_readonly',
            checkId: null,
            title: 'Preset / Worldbook dung lượng lớn (>= 5 MB) — 🔒 Chỉ đọc',
            detail: `${heavyPwOffenders.length} file Preset/Worldbook lớn (${formatBloatSize(pwBytes)}) không chứa rác mqzn_chat_data`,
            sizeBytes: pwBytes,
            sizeLabel: formatBloatSize(pwBytes),
            count: heavyPwOffenders.length,
            safeToClean: false,
            advice: 'Chỉ xem — file chứa nội dung thật (lore/prompt). Hạn chế bật cùng lúc nhiều Worldbook quá lớn ở Global World Info.',
            topOffenders: heavyPwOffenders,
        });
        for (const item of heavyPwOffenders) {
            offenderPool.push({
                name: item.name,
                category: 'storageWatch',
                groupLabel: 'Preset / WB lớn',
                sizeBytes: item.sizeBytes,
                checkId: null,
            });
        }
    }

    // =========================================================================
    // 4. Summary & Top 8 Proportional Offenders Bar Chart
    // =========================================================================
    const cleanableBytes = cleanable.reduce((acc, item) => acc + nonNegNum(item.sizeBytes), 0);
    const browserRamHeavyBytes = heavyEnabledThBytes + heavyGlobalRxBytes;
    const storageWatchBytes = cardDisabledRegexBytes + backupBytes + heavyChatsBytes + userImagesBytes;

    offenderPool.sort((a, b) => b.sizeBytes - a.sizeBytes || a.name.localeCompare(b.name));
    const slicedOffenders = offenderPool.slice(0, 8);
    const maxBytes = slicedOffenders[0]?.sizeBytes || 0;
    /** @type {BloatTopOffender[]} */
    const topOffenders = slicedOffenders.map((o) => ({
        name: o.name,
        category: o.category,
        groupLabel: o.groupLabel,
        sizeBytes: o.sizeBytes,
        sizeLabel: formatBloatSize(o.sizeBytes),
        pctOfMax: maxBytes > 0 ? Math.max(1, Math.min(100, Math.round((o.sizeBytes / maxBytes) * 100))) : 1,
        checkId: o.checkId,
    }));

    return {
        summary: {
            cleanableMB: bytesToMB(cleanableBytes),
            browserRamHeavyMB: bytesToMB(browserRamHeavyBytes),
            storageWatchMB: bytesToMB(storageWatchBytes),
            cleanableActionCount: cleanable.length,
            totalFindings: cleanable.length + browserRam.length + storageWatch.length,
        },
        categories: {
            cleanable,
            browserRam,
            storageWatch,
        },
        topOffenders,
    };
}

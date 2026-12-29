// @ts-check
import { TOOL_VERSION } from './logger.mjs';
import { evaluateNodeRuntimePolicy } from './system-info.mjs';

const MB = 1024 * 1024;

/**
 * @typedef {object} ScanCheckItem
 * @property {string} id
 * @property {'data'|'config'|'core'|'optional'} category
 * @property {'critical'|'high'|'medium'|'low'|'info'} severity
 * @property {'needs_patch'|'already_applied'|'not_applicable'|'incompatible'|'info'} status
 * @property {boolean} [defaultSelected]
 * @property {string} title
 * @property {string} [impact]
 * @property {string} [description]
 * @property {string[]} [details]
 */

/**
 * @typedef {object} WorkspaceFacts
 * @property {object} sysInfo
 * @property {boolean} isAndroid
 * @property {boolean} isMac
 * @property {string} platform
 * @property {object} config
 * @property {object} settingsStats
 * @property {object} presetsStats
 * @property {object} worldsStats
 * @property {object} cardStats
 * @property {Array<object>} duplicateExtensions
 * @property {object} charCacheStats
 * @property {object} backupsStats
 * @property {object} recommendations
 * @property {object} core
 * @property {{ count: number, files?: Array<{ relPath: string, markers?: boolean, unmerged?: boolean }> } | null} [gitConflicts]
 * @property {string} [stVersion]
 * @property {Record<string, any> | null} [xray]
 * @property {boolean} [hasStartBunPrimary]
 * @property {string} [toolVersion]
 */

/**
 * Parses a memory capacity string like "100mb", "2gb", "512mb" into megabytes.
 * @param {string|number|null|undefined} str
 * @returns {number}
 */
export function parseCapacityToMB(str) {
    if (!str) return 0;
    const m = String(str).trim().toLowerCase().match(/^([\d.]+)\s*(kb|mb|gb|tb|b)?$/);
    if (!m) return 0;
    const val = parseFloat(m[1]);
    switch (m[2]) {
        case 'tb': return val * 1024 * 1024;
        case 'gb': return val * 1024;
        case 'mb': return val;
        case 'kb': return val / 1024;
        default: return val / MB;
    }
}

/**
 * Computes the overall 5..100 installation health score from synthesized checklist items.
 * @param {ScanCheckItem[]} checks
 * @param {{ diskAdvice?: { severity?: string } | null, hasNativeCrc32?: boolean }} [options]
 * @returns {number}
 */
export function computeHealthScore(checks, { diskAdvice = null, hasNativeCrc32 = true } = {}) {
    let score = 100;
    if (diskAdvice?.severity === 'critical') score -= 18;
    if (!hasNativeCrc32) score -= 5;
    for (const c of checks || []) {
        if (c.category === 'optional' || c.status !== 'needs_patch') continue;
        if (c.severity === 'critical') score -= 18;
        else if (c.severity === 'high') score -= 8;
        else if (c.severity === 'medium') score -= 4;
        else score -= 1;
    }
    return Math.max(5, Math.min(100, Math.round(score)));
}

/**
 * Pure diagnostic checklist & health score synthesizer operating strictly on in-memory workspace facts.
 * @param {WorkspaceFacts} facts
 * @returns {{ checks: ScanCheckItem[], healthScore: number }}
 */
export function synthesizeScanChecklist(facts) {
    const {
        sysInfo,
        isAndroid,
        isMac,
        platform,
        config,
        settingsStats,
        presetsStats,
        worldsStats,
        cardStats,
        duplicateExtensions,
        charCacheStats,
        backupsStats,
        recommendations,
        core,
        gitConflicts = null,
        stVersion = '',
        xray = null,
        hasStartBunPrimary = false,
        toolVersion = TOOL_VERSION,
    } = facts;

    const effectiveRecCache = settingsStats.ultraLiteEnabled
        ? recommendations.ultraLiteCache
        : recommendations.memoryCacheCapacity;
    const currentCacheMB = parseCapacityToMB(config.memoryCacheCapacity);
    const recCacheMB = parseCapacityToMB(effectiveRecCache);
    const cacheMismatch = (isAndroid || settingsStats.ultraLiteEnabled)
        ? (currentCacheMB !== recCacheMB)
        : (currentCacheMB < recCacheMB);
    const keepAliveNeedsFix = config.enableKeepAlive === false && process.env.ST_LAGFIX_DISABLE_KEEPALIVE !== '1';
    const configNeedsFix =
        cacheMismatch ||
        !config.lazyLoadCharacters ||
        !config.useDiskCache ||
        keepAliveNeedsFix;

    const configDetails = [];
    if (cacheMismatch) {
        configDetails.push(`memoryCacheCapacity: ${config.memoryCacheCapacity} → ${effectiveRecCache}`);
    } else {
        configDetails.push(
            settingsStats.ultraLiteEnabled
                ? `memoryCacheCapacity: ${config.memoryCacheCapacity} (Chế Độ Siêu Đơn Giản)`
                : `memoryCacheCapacity: ${config.memoryCacheCapacity} (đã phù hợp)`,
        );
    }
    if (!config.lazyLoadCharacters) configDetails.push('lazyLoadCharacters: false → true');
    if (!config.useDiskCache) configDetails.push('useDiskCache: false → true');
    if (keepAliveNeedsFix) configDetails.push('enableKeepAlive: false → true (tái sử dụng kết nối TLS khi gọi API AI)');

    const mobileUiAlreadyLite =
        settingsStats.fastUiMode &&
        settingsStats.reducedMotion &&
        settingsStats.noShadows &&
        (settingsStats.blurStrength === null || settingsStats.blurStrength === 0) &&
        (!isAndroid || config.thumbnailQuality <= 80);
    const mobileUiStatus = mobileUiAlreadyLite ? 'already_applied' : 'needs_patch';
    const mobileUiDetails = mobileUiAlreadyLite
        ? ['Đã tắt hiệu ứng mờ/bóng đổ và bật Fast UI / Reduced Motion']
        : [
            `fast_ui_mode: ${settingsStats.fastUiMode} → true`,
            `blur_strength: ${settingsStats.blurStrength ?? 'mặc định'} → 0`,
            `reduced_motion & noShadows → true`,
            ...(isAndroid ? [`thumbnails.quality: ${config.thumbnailQuality} → 75`, `tavern_helper.render.depth → ${recommendations.renderDepth}`] : []),
        ];

    const totalOrphanMB = +settingsStats.orphanTempFiles.reduce((a, b) => a + b.sizeMB, 0).toFixed(2);
    const ejsNeedsFix = settingsStats.ejsPresent && (settingsStats.ejsCacheEnabled !== 2 || settingsStats.ejsCompileWorkers === true);
    const leakedMobileRefCount = Number(settingsStats.leakedMobileRefCount) || 0;
    const settingsCleanupNeeded =
        settingsStats.bloatedDisabledScripts.length > 0 ||
        settingsStats.orphanTempFiles.length > 0 ||
        (settingsStats.disabledExtDupCount || 0) > 0 ||
        (settingsStats.disabledExtGhostCount || 0) > 0 ||
        leakedMobileRefCount > 0 ||
        ejsNeedsFix;

    const settingsCleanupDetails = [];
    if (leakedMobileRefCount > 0) {
        settingsCleanupDetails.push(`Phát hiện ${leakedMobileRefCount} mã giữ chỗ mobile bị kẹt trong settings.json — sẽ tự khôi phục nguyên bản khớp SHA-256 từ backup`);
    }
    for (const bs of settingsStats.bloatedDisabledScripts) {
        settingsCleanupDetails.push(`Script đang tắt "${bs.name}" ôm ${bs.sizeMB} MB cache chết`);
    }
    for (const ofile of settingsStats.orphanTempFiles) {
        settingsCleanupDetails.push(`File rác tạm ${ofile.name} (${ofile.sizeMB} MB)`);
    }
    if ((settingsStats.disabledExtDupCount || 0) > 0 || (settingsStats.disabledExtGhostCount || 0) > 0) {
        settingsCleanupDetails.push(`disabledExtensions có ${settingsStats.disabledExtDupCount || 0} mục trùng & ${settingsStats.disabledExtGhostCount || 0} extension cũ đã gỡ (sẽ dọn sạch, không đụng dữ liệu)`);
    }
    if (ejsNeedsFix) {
        const parts = [];
        if (settingsStats.ejsCacheEnabled !== 2) parts.push(`cache_enabled (${settingsStats.ejsCacheEnabled} → 2)`);
        if (settingsStats.ejsCompileWorkers === true) parts.push('compile_workers (true → false để chống treo 0% CPU không gọi API trên card EJS)');
        settingsCleanupDetails.push(`EjsTemplate: ${parts.join(', ')}`);
    }
    if (!settingsCleanupNeeded) {
        settingsCleanupDetails.push(`settings.json (${settingsStats.sizeMB} MB), không có cache rác/file tạm`);
    }
    if (settingsStats.heavyKeys && settingsStats.heavyKeys.length > 0) {
        settingsCleanupDetails.push(`Top mục nặng nhất trong settings.json (${settingsStats.sizeMB} MB): ${settingsStats.heavyKeys.map(x => `${x.key} (${x.mb} MB)`).join(', ')}`);
    }

    const totalCotUnpatched = settingsStats.cotRedosCount + presetsStats.cotRedosPresets.length + cardStats.cotRedosCards.length + worldsStats.cotRedosWorlds.length;
    const totalCotPatched = settingsStats.cotPatchedCount + presetsStats.cotPatchedPresets + (cardStats.cotPatchedCards || 0) + worldsStats.cotPatchedWorlds;
    const cotStatus = totalCotUnpatched > 0
        ? 'needs_patch'
        : (totalCotPatched > 0 ? 'already_applied' : 'not_applicable');
    const cotDetails = [];
    if (settingsStats.cotRedosCount > 0) cotDetails.push(`settings.json: ${settingsStats.cotRedosCount} script COT dính lỗi ReDoS`);
    if (presetsStats.cotRedosPresets.length > 0) {
        cotDetails.push(`${presetsStats.cotRedosPresets.length} preset trong OpenAI Settings dính lỗi ReDoS`);
    }
    if (cardStats.cotRedosCards.length > 0) {
        cotDetails.push(`${cardStats.cotRedosCards.length} thẻ nhân vật chứa script COT dính lỗi ReDoS`);
    }
    if (worldsStats.cotRedosWorlds.length > 0) {
        cotDetails.push(`${worldsStats.cotRedosWorlds.length} Worldbook (TavernHelper v4.13+) chứa script COT dính lỗi ReDoS`);
    }
    if (cotStatus === 'already_applied') {
        cotDetails.push(`Đã vá chống ReDoS trên ${totalCotPatched} vị trí (settings/presets/cards/worlds)`);
    } else if (cotStatus === 'not_applicable') {
        cotDetails.push('Không phát hiện script Tawa COT dính lỗi ReDoS');
    }

    const totalBloatedPresetWorldMB = +(presetsStats.bloatedTotalMB + worldsStats.bloatedTotalMB).toFixed(2);
    const presetMqznStatus = (presetsStats.bloatedPresets.length > 0 || worldsStats.bloatedWorlds.length > 0) ? 'needs_patch' : 'already_applied';
    const presetMqznDetails = (presetsStats.bloatedPresets.length > 0 || worldsStats.bloatedWorlds.length > 0)
        ? [
            ...presetsStats.bloatedPresets.map(p => `Preset ${p.file} (${p.fileMB} MB, có ${p.mqznMB} MB mqzn_chat_data thừa)`),
            ...worldsStats.bloatedWorlds.map(w => `Worldbook ${w.file} (${w.fileMB} MB, có ${w.mqznMB} MB mqzn_chat_data trong script đang tắt)`),
        ]
        : [`Đã kiểm tra ${presetsStats.totalFiles} preset (${presetsStats.totalMB} MB) & ${worldsStats.totalFiles} Worldbook (${worldsStats.scriptBoundWorlds} cuốn có script TH v4.13+) — sạch`];

    const dupExtStatus = duplicateExtensions.length > 0 ? 'needs_patch' : 'already_applied';
    const dupExtDetails = duplicateExtensions.length > 0
        ? duplicateExtensions.map(d => `Trùng "${d.userFolder}" (v${d.userVersion}) vs third-party "${d.globalFolder}" (v${d.globalVersion})`)
        : ['Không có extension trùng lặp giữa thư mục user và third-party'];

    const dupCardStatus = cardStats.duplicateCardScripts.length > 0 ? 'needs_patch' : 'already_applied';
    const dupCardDetails = cardStats.duplicateCardScripts.length > 0
        ? cardStats.duplicateCardScripts.map(c => `${c.file}: ${c.duplicates.map(d => `"${d.name}" (${d.reason})`).join(', ')}`)
        : [`Đã quét ${cardStats.cardCount} thẻ — không có script nhúng chạy trùng`];

    /** @type {ScanCheckItem[]} */
    const checks = [
        ...(/** @type {ScanCheckItem[]} */ (gitConflicts && gitConflicts.count > 0 ? [{
            id: 'git_merge_conflicts',
            category: 'core',
            title: `Phát hiện ${gitConflicts.count} file lõi dính xung đột Git (<<<<<<<) — ST sẽ không khởi động được`,
            severity: 'critical',
            status: 'needs_patch',
            defaultSelected: false,
            impact: 'Sửa lỗi SyntaxError ngay',
            description: 'Dấu xung đột (<<<<<<< Updated upstream) thường xuất hiện khi chạy UpdateAndStart.bat (git pull --rebase --autostash) trên SillyTavern đã vá LagFix. Hãy bấm nút "Cứu xung đột Git & Cài lại LagFix sạch" ở banner đỏ phía trên — dữ liệu data/, chat, card, config.yaml được giữ nguyên 100%.',
            details: (gitConflicts.files || []).map((f) => `${f.relPath}${f.markers ? ' (dính <<<)' : ''}${f.unmerged ? ' (chưa gộp)' : ''}`),
        }] : [])),
        // --- CRITICAL DATA & REDOS FIXES ---
        {
            id: 'cot_redos_fix',
            category: 'data',
            title: 'Vá lỗi treo cứng 12.5s ReDoS trong script Tawa COT',
            severity: 'critical',
            status: cotStatus,
            defaultSelected: cotStatus === 'needs_patch',
            impact: '12.5s → 0.18ms (68,000x)',
            description: 'Thêm điều kiện kiểm tra nhanh thẻ đóng trước regex extractAndSaveReasoning để tránh treo 100% CPU trình duyệt mỗi lần mở thẻ nhân vật.',
            details: cotDetails,
        },
        {
            id: 'settings_dead_cache',
            category: 'data',
            title: 'Dọn cache chết trong settings.json, xóa file tạm & vá treo EjsTemplate Worker',
            severity: 'critical',
            status: settingsCleanupNeeded ? 'needs_patch' : 'already_applied',
            defaultSelected: settingsCleanupNeeded,
            impact: settingsCleanupNeeded
                ? (leakedMobileRefCount > 0
                    ? ((settingsStats.bloatedDisabledMB + totalOrphanMB) > 0
                        ? `Khôi phục ${leakedMobileRefCount} mục + Giảm ~${(settingsStats.bloatedDisabledMB + totalOrphanMB).toFixed(1)} MB`
                        : `Khôi phục ${leakedMobileRefCount} mục khớp SHA-256`)
                    : (ejsNeedsFix ? `Giảm ~${(settingsStats.bloatedDisabledMB + totalOrphanMB).toFixed(1)} MB + Hết treo EJS` : `Giảm ~${(settingsStats.bloatedDisabledMB + totalOrphanMB).toFixed(1)} MB`))
                : 'Đã sạch',
            description: 'Xóa sạch dữ liệu mqzn_chat_data trong các script ĐANG TẮT (không ảnh hưởng script đang dùng), xóa file rác settings.json.*, giữ EjsTemplate cache_enabled = 2 và TẮT compile_workers = false để chống treo 0% CPU không gọi API trên card EJS nặng (như Luân Hồi Lạc Viên).',
            details: settingsCleanupDetails,
        },
        {
            id: 'preset_mqzn_cleanup',
            category: 'data',
            title: 'Dọn rác lịch sử chat (mqzn_chat_data) phình to trong các Preset cũ',
            severity: 'high',
            status: presetMqznStatus,
            defaultSelected: presetMqznStatus === 'needs_patch',
            impact: totalBloatedPresetWorldMB > 0 ? `Giảm ~${totalBloatedPresetWorldMB} MB` : 'Đã sạch',
            description: 'Xóa cache lịch sử chat cũ bị đóng gói nhầm vào file preset OpenAI Settings (giữ nguyên 100% prompt, regex và mã lệnh của preset).',
            details: presetMqznDetails,
        },
        {
            id: 'duplicate_extensions',
            category: 'data',
            title: 'Gỡ Extension cài trùng (lỗi khác chữ hoa/thường trên Windows)',
            severity: 'high',
            status: dupExtStatus,
            defaultSelected: dupExtStatus === 'needs_patch',
            impact: 'Hết tải kép extension',
            description: 'Di chuyển bản extension cũ/trùng trong thư mục user vào backup, giữ lại bản chuẩn ở third-party để trình duyệt không tải đè 2 lần.',
            details: dupExtDetails,
        },
        {
            id: 'duplicate_card_scripts',
            category: 'data',
            title: 'Tắt script nhúng bị chạy lặp trong thẻ nhân vật PNG',
            severity: 'medium',
            status: dupCardStatus,
            defaultSelected: dupCardStatus === 'needs_patch',
            impact: 'Tránh chạy đè UI/script',
            description: 'Chỉ tắt (disabled) các script bị lặp tên ngay trong cùng thẻ hoặc đã bật sẵn ở Global Scripts — không xóa code của thẻ.',
            details: dupCardDetails,
        },

        // --- HARDWARE-AWARE CONFIG ---
        {
            id: 'config_cache_backups',
            category: 'config',
            title: 'Tối ưu config.yaml theo cấu hình phần cứng máy',
            severity: 'high',
            status: configNeedsFix ? 'needs_patch' : 'already_applied',
            defaultSelected: configNeedsFix,
            impact: `Cache → ${recommendations.memoryCacheCapacity}`,
            description: recommendations.cacheReason,
            details: configDetails,
        },
        {
            id: 'create_start_fast',
            category: 'config',
            title: isAndroid
                ? `Tạo script chạy nhanh Android (${core.startFastFile}: wake-lock + V8 Compile Cache + trần RAM chống văng Termux)`
                : (isMac
                    ? `Tạo / cập nhật ${core.startFastFile} cho macOS (bấm đúp Finder + tự nạp Homebrew/NVM PATH + V8 Compile Cache)`
                    : `Tạo / cập nhật ${core.startFastFile} (NODE_ENV=production + V8 Compile Cache + đa luồng UV_THREADPOOL_SIZE)`),
            severity: isAndroid ? 'high' : 'medium',
            status: core.startFastStatus,
            defaultSelected: core.startFastStatus === 'needs_patch',
            impact: isAndroid ? `Mở ST nhanh ~25% + V8 ${recommendations.v8MaxOldSpaceMB}MB` : `Mở ST nhanh ~24% + ${recommendations.uvThreadpoolSize} luồng I/O`,
            description: isAndroid
                ? `Tạo start-fast.sh tự bật termux-wake-lock (chống Android giết ngầm), NODE_COMPILE_CACHE (lưu bytecode V8 ra đĩa giúp mở ST nhanh hơn trên Node 22.8+/24/26), NODE_ENV=production, UV_THREADPOOL_SIZE=${recommendations.uvThreadpoolSize} và giới hạn trần RAM V8 chống Signal 9 / OOM.`
                : (isMac
                    ? `Tạo/nâng cấp Start-Fast-Node.command (bấm đúp trực tiếp trên Finder) và start-fast.sh (chạy Terminal): tự nạp PATH Homebrew Apple Silicon/Intel & NVM, bật NODE_ENV=production, NODE_COMPILE_CACHE, UV_THREADPOOL_SIZE=${recommendations.uvThreadpoolSize}, Trần RAM Server ${(recommendations.v8MaxOldSpaceMB / 1024).toFixed(1)} GB và bỏ qua bước npm install thừa mỗi lần mở của ./start.sh gốc!`
                    : `Tạo/nâng cấp ${core.startFastFile} bật NODE_ENV=production, NODE_COMPILE_CACHE (lưu bytecode V8 ra đĩa cắt ~20–24% thời gian mở ST trên Node 22.8+/24/26) và tự đặt UV_THREADPOOL_SIZE=${recommendations.uvThreadpoolSize}. Nên luôn mở ST bằng file này thay vì ${platform === 'win32' ? 'Start.bat' : './start.sh'} cũ!`),
            details: [core.startFastStatus === 'already_applied'
                ? `Đã có sẵn ${core.startFastFile} bản mới nhất (đủ NODE_COMPILE_CACHE + Trần RAM)`
                : `Sẽ tạo/nâng cấp file ${core.startFastFile} kèm NODE_COMPILE_CACHE tại thư mục gốc ST`],
        },
        {
            id: 'opt_mobile_boost_ext',
            category: 'config',
            title: `Cài bộ gộp ST-SpeedBoost & LagLog v${toolVersion} (Hyper 120Hz+ • Telemetry HUD • Scroll Scheduler • Guard Iframe/Popper)`,
            severity: isAndroid ? 'high' : 'medium',
            status: core.mobileBoostStatus,
            defaultSelected: core.mobileBoostStatus === 'needs_patch',
            impact: 'Đủ 100% PC & Android',
            description: 'Gộp cả ST-SpeedBoost và bộ ghi LagLog (Tắt mặc định 0 CPU nền) vào 1 thư mục duy nhất: đồng bộ trạng thái cuộn __ST_IS_SCROLLING__, vá Popper ẩn toàn cục, giữ nguyên @keyframes logo ngoài #chat đồng thời diệt 100% animation/box-shadow nặng trong #chat .mes, ngủ đông iframe trong #chat khi cuộn xa (giữ nguyên 100% 36 iframe nền Card), ảo hóa Tab Regex O(1), nút ⚡ Import >500MB, và gửi số liệu HUD về Optimizer.',
            details: [core.mobileBoostStatus === 'already_applied'
                ? `Đã cài gọn ST-SpeedBoost & LagLog v${toolVersion} (1 thư mục duy nhất trong Extensions)`
                : (core.legacyFoldersPresent?.length
                    ? `Phát hiện thư mục cũ tách rời (${core.legacyFoldersPresent.join(', ')}) → sẽ tự gộp thành 1 thư mục duy nhất ST-SpeedBoost v${toolVersion}!`
                    : (core.mobileBoostVersion
                        ? `Đang có bản cũ v${core.mobileBoostVersion} → sẽ nâng cấp lên ST-SpeedBoost & LagLog v${toolVersion}`
                        : 'Sẽ cài vào public/scripts/extensions/third-party/ST-SpeedBoost/'))],
        },
        {
            id: 'opt_mobile_ui_lite',
            category: isAndroid ? 'config' : 'optional',
            title: 'Bật chế độ giao diện siêu nhẹ (tắt Blur, giảm bóng đổ & giảm hiệu ứng động)',
            severity: isAndroid ? 'high' : 'info',
            status: mobileUiStatus,
            defaultSelected: isAndroid && mobileUiStatus === 'needs_patch',
            impact: 'Giảm mạnh giật GPU & RAM',
            description: 'Bật fast_ui_mode, reduced_motion, noShadows và tắt blur_strength = 0 trong settings.json (trên Android còn giảm thumbnail quality → 75 và render.depth → 2). Cực hiệu quả cho điện thoại và laptop yếu!',
            details: mobileUiDetails,
        },

        // --- CORE ENGINE SPEEDUP PATCHES ---
        {
            id: 'patch_png_simd',
            category: 'core',
            title: 'Tăng tốc đọc/ghi thẻ PNG bằng SIMD zlib.crc32 & Zero-Copy Buffer',
            severity: 'high',
            status: core.pngStatus,
            defaultSelected: core.pngStatus === 'needs_patch',
            impact: 'Đọc/ghi PNG nhanh 40–75x',
            description: 'Thay thế vòng lặp pure-JS cũ (png-chunks-extract/encode) bằng Buffer zero-copy + zlib.crc32 phần cứng (tự fallback nếu Node cũ). Cực mạnh với thẻ PNG 10–50 MB.',
            details: ['src/png/encode.js', 'src/character-card-parser.js'],
        },
        {
            id: 'patch_worldinfo_perf',
            category: 'core',
            title: 'Tối ưu World Info toàn diện (Cuộn ảo 500–1000/page + Mở Entry tức thì + Lưu Delta + Map O(1) + Cache RegExp)',
            severity: core.wiNeedsCollisionFix ? 'critical' : 'high',
            status: core.wiStatus,
            defaultSelected: core.wiStatus === 'needs_patch',
            impact: core.wiNeedsCollisionFix ? 'Sửa lỗi xóa Lorebook ẩn hết danh sách!' : '5.1s → <15ms mở Entry & 3 KB lưu Delta',
            description: 'Cuộn ảo Windowed Virtual List cho trang 50–1000 entry/page (giữ tối đa ~45 mục thật trong DOM, tự thu gọn mục xa màn hình không nhảy thanh cuộn), mở Entry tức thì (lười nạp Character Filter & Autocomplete, bỏ 500 timer layout thrash), xóa DOM O(1), sửa sự kiện cuộn #WorldInfo 475ms → 0.01ms, lưu delta /api/worldinfo/edit-entry (3 KB thay vì 26 MB, đồng bộ Node/Bun/Android), Map O(1) & Cache LRU RegExp từ khóa.',
            details: core.wiNeedsCollisionFix
                ? ['Phát hiện bản vá cũ dùng /api/worldinfo/list bị xung đột với ST v1.15+ (xóa 1 Lorebook ẩn toàn bộ danh sách) → sẽ tự sửa sang /api/worldinfo/names!', 'public/scripts/world-info.js', 'src/endpoints/worldinfo.js']
                : ['public/scripts/world-info.js', 'src/endpoints/worldinfo.js'],
        },
        {
            id: 'patch_quickreply_list',
            category: 'core',
            title: 'Dùng plugin quick-replies-list (bỏ tải lặp settings lần 2, không vá lõi server)',
            severity: 'high',
            status: core.qrStatus,
            defaultSelected: core.qrStatus === 'needs_patch',
            impact: 'Giảm 50% tải khởi động',
            description: 'Quick Reply v2 mặc định gọi lại toàn bộ /api/settings/get khi khởi động. Chuyển sang gọi trực tiếp plugin /api/plugins/st-lagfix-server/quick-replies-list (tự fallback về /api/settings/get khi tắt server plugin, không cần sửa src/endpoints/quick-replies.js).',
            details: ['public/scripts/extensions/quick-reply/index.js'],
        },
        {
            id: 'patch_characters_cache',
            category: 'core',
            title: 'Sửa rò rỉ DiskCache & bật RAM ShallowCache cho danh sách nhân vật',
            severity: 'high',
            status: core.charsStatus,
            defaultSelected: core.charsStatus === 'needs_patch',
            impact: 'Mở danh sách card tức thì',
            description: 'Nạp ngược vào RAM memoryCache khi hit DiskCache, cache dữ liệu rút gọn (shallowCache) và sửa lỗi DiskCache.verify() không xóa được file cache cũ (tránh phình nhiều GB).',
            details: ['src/endpoints/characters.js'],
        },
        {
            id: 'patch_png_workers',
            category: 'core',
            title: 'Đọc đa nhân thật (node:worker_threads) khi nạp danh sách thẻ PNG chưa cache',
            severity: 'high',
            status: core.pngWorkersStatus,
            defaultSelected: core.pngWorkersStatus === 'needs_patch',
            impact: 'Nạp lạnh PNG đa nhân 3–6x',
            description: 'Chia đều các thẻ PNG chưa có trong cache cho tối đa 8 luồng CPU worker chạy song song thật sự (nhanh hơn hẳn 1 luồng đơn nhân khi mở ST lần đầu, sau khi xóa cache hoặc vừa nhập nhiều thẻ mới; tự động fallback an toàn).',
            details: ['src/png/card-worker.js', 'src/endpoints/characters.js'],
        },
        {
            id: 'patch_chats_buffer',
            category: 'core',
            title: 'Lá chắn Chống Mất Save & Backup an toàn v9.0.9 + Nạp chat 13.5× (Không sửa dữ liệu Save)',
            severity: 'high',
            status: core.chatsStatus,
            defaultSelected: core.chatsStatus === 'needs_patch',
            impact: 'Bảo vệ 100% file save & backup',
            description: 'Streaming NDJSON Load lossless + Cổng ⚡ Import >500MB + Nâng trần lưu chuẩn lên 64 MB + Khóa cứng integrity & chống ghi đè khi mất kết nối / đang chuyển thẻ + Bảo vệ thư mục _safety_protected không bị dọn nhầm.',
            details: ['src/endpoints/chats.js', 'public/script.js'],
        },
        {
            id: 'patch_tokenizer_cache',
            category: 'core',
            title: 'Bật Cache LRU SHA-256 + Gộp Request Song Song + Cache Theo Đoạn cho Đếm Token',
            severity: 'high',
            status: core.tokStatus,
            defaultSelected: core.tokStatus === 'needs_patch',
            impact: '540ms → 0.2ms & cắt đơ 3x–15x',
            description: 'Lưu cache kết quả đếm token (Gemma/Gemini, GPT-4o, Llama 3, Qwen2...) theo mã băm SHA-256, gộp các request đếm trùng chạy song song thành 1 lần duy nhất, và cache theo từng đoạn \\n\\n cho Lorebook/Database dài (ACU v2). Giữ chuẩn tiếng Việt mà cắt mạnh đơ đếm token.',
            details: ['src/endpoints/tokenizers.js'],
        },
        {
            id: 'patch_ram_caches',
            category: 'core',
            title: 'Bật RAM Cache Server (Node/Bun) tự co giãn theo Trần RAM cho Worldbook, Preset & Thumbnail/Avatar (0 MB trình duyệt)',
            severity: 'high',
            status: core.ramCacheStatus,
            defaultSelected: core.ramCacheStatus === 'needs_patch',
            impact: 'Worldbook & Ảnh 0ms • 0 RAM tab',
            description: 'Tự động co giãn tỷ lệ theo Trần RAM Server (cả Node.js lẫn Bun) để giữ trọn hàng trăm đến 1.500 cuốn Worldbook (/get + /list metadata), thư mục Preset và ảnh Thumbnail/Avatar (tới 512 MB) ngay trong RAM thường của server ST (cập nhật tức thì theo mtimeMs, 0 MB ăn vào trình duyệt).',
            details: core.ramCacheDetails.length ? core.ramCacheDetails : ['src/endpoints/worldinfo.js', 'src/endpoints/settings.js', 'src/endpoints/thumbnails.js'],
        },
        {
            id: 'patch_openai_presets_lazy',
            category: 'core',
            title: 'Tải lười OpenAI Presets khi mở ST (chỉ tải 1 Preset đang dùng, tự nạp tức thì khi đổi)',
            severity: 'high',
            status: core.lazyOaiStatus,
            defaultSelected: core.lazyOaiStatus === 'needs_patch',
            impact: presetsStats.totalMB >= 10
                ? `Cắt ~${Math.max(1, Math.round(presetsStats.totalMB - 4))} MB / F5 & giảm RAM tab`
                : 'Cắt tải thừa & giảm RAM tab',
            description: 'Bình thường mỗi lần F5, ST tải & JSON.parse() toàn bộ 50–100+ file OpenAI Settings dù bạn chỉ dùng 1 preset (gây tải 100–170 MB & ăn hàng trăm MB RAM tab). Bản vá này chỉ gửi đúng 1 preset đang dùng khi mở trang, còn các preset khác tự động nạp trong ~2ms qua Proxy trong suốt ngay khi bạn chọn đổi (không xóa file nào, tương thích 100% PresetManager & extension).',
            details: core.lazyOaiDetails.length ? core.lazyOaiDetails : ['src/endpoints/presets.js', 'src/endpoints/settings.js', 'public/script.js', 'public/scripts/openai.js'],
        },
        ...(/** @type {ScanCheckItem[]} */ (core.macros2Status !== 'not_applicable' ? [{
            id: 'patch_macros2_perf',
            category: 'core',
            title: 'Tăng tốc Macros 2.0 (ST v1.15+): Fast-Skip {{ + Chống tràn stack văn bản 2–8 MB (O(N)) + LRU Cache cây CST',
            severity: 'high',
            status: core.macros2Status,
            defaultSelected: core.macros2Status === 'needs_patch',
            impact: 'Cắt CPU & chống RangeError',
            description: 'Bỏ qua Chevrotain Lexer/Parser khi chuỗi không có "{{", đổi regex Plaintext & {{trim}} sang quét tuyến tính O(N) (hết tràn ngăn xếp RangeError trên thẻ/chat 2–8 MB) và cache LRU 1.500 cây CST trong MacroParser (0 thay đổi kết quả macro).',
            details: core.macros2Details.length ? core.macros2Details : ['public/scripts/macros/engine/MacroEngine.js', 'public/scripts/macros/engine/MacroLexer.js', 'public/scripts/macros/engine/MacroParser.js'],
        }] : [])),
        {
            id: 'patch_frontend_render_perf',
            category: 'core',
            title: 'Tăng tốc Full-UI 60/120Hz Render, Drawer, Prompt, Stream & Regex (Mở tức thì + Prompt tại chỗ + Cuộn rAF + Stream thích ứng + Regex C++ + Cache SVG)',
            severity: 'high',
            status: core.frontendRenderStatus,
            defaultSelected: core.frontendRenderStatus === 'needs_patch',
            impact: 'Toàn giao diện 60/120Hz',
            description: 'Bỏ delay chuyển tab thanh trên & mở nút ... tức thì; gom DocumentFragment Chat History; bật/tắt công tắc Prompt tức thì tại chỗ; gom sự kiện cuộn vào rAF; tự điều tốc stream; cache SVG icon; fast-path C++ Regex Engine; depth O(N); HTML span O(N); bỏ gzip JS localhost.',
            details: core.frontendRenderDetails.length ? core.frontendRenderDetails : ['public/script.js', 'public/scripts/PromptManager.js', 'public/scripts/extensions.js', 'public/scripts/keyboard.js', 'public/scripts/extensions/regex/engine.js', 'public/scripts/util/showdown-patch.js', 'public/scripts/backgrounds.js', 'public/scripts/templates.js', 'public/scripts/request-compression.js'],
        },
        {
            id: 'patch_server_misc',
            category: 'core',
            title: 'Tắt gzip localhost, bật nén gốc zstd (LAN/từ xa), Buffer.equals & cache Webpack lib.js',
            severity: 'medium',
            status: core.miscStatus,
            defaultSelected: core.miscStatus === 'needs_patch',
            impact: 'Bật server 3x & LAN 2.6x',
            description: 'Bỏ nén gzip phí CPU trên 127.0.0.1, bật nén gốc Zstandard (zstd — nhanh hơn 2.6× & nhẹ hơn gzip 14% trên Node 22.15+/24/26) cho truy cập qua LAN/Tunnel, dùng Buffer.equals() cho backup settings, và dùng lại bundle lib.js đã biên dịch.',
            details: core.miscDetails,
        },
        {
            id: 'patch_sqlite_index',
            category: 'core',
            title: 'Bật Index SQLite L2 (node:sqlite / bun:sqlite 3.54.1) + Siêu Tìm Kiếm FTS5 + Lá Chắn Save',
            severity: 'high',
            status: core.sqliteStatus,
            defaultSelected: core.sqliteStatus === 'needs_patch',
            impact: 'Giảm mạnh tải lạnh & tìm nhanh',
            description: 'Tạo tầng Index SQLite bền vững (0 cài C++, dò động node:sqlite trên Node ≥ 22.13 / bun:sqlite trên Bun, tự lùi WAL→DELETE và tránh /sdcard FUSE trên Android): lưu metadata Chat/Worldbook/Thẻ & Cache Token định danh theo từng model; Lá chắn bảo vệ save hoạt động độc lập kể cả khi SQLite tắt; và Contentless FTS5 (PC bật sẵn, Android tắt mặc định, tự lùi sang chuỗi con khi 0 kết quả).',
            details: core.sqliteDetails,
        },
        {
            id: 'patch_v8_wave1_pipeline',
            category: 'core',
            title: 'v8.0.0 Đợt 1 (Sidecar): S1 World Info LRU + S2 Gom Lô/Tiền Nạp Token + A2 AI Stream O(T)',
            severity: 'high',
            status: core.wave1Status,
            defaultSelected: core.wave1Status === 'needs_patch',
            impact: 'Cắt >2.5s Send & Stream O(T)',
            description: 'Triển khai 4 module Sidecar độc lập (0 dependency, móc 1–3 dòng lõi ST): S1 Cache đa sách Aho-Corasick + ghi nhớ kết quả quét + getScore O(1); S2 Gom hàng loạt request đếm token (/api/tokenizers/st-v8-batch-count) + LRU liên chat 20k mục + tiền nạp nền lúc rảnh; A2 Render AI Streaming tăng dần theo khối đóng + rAF tránh vẽ lại DOM 250 lần.',
            details: core.wave1Details,
        },
        {
            id: 'patch_v8_wave2_storage',
            category: 'core',
            title: 'v8.0.0 Đợt 2 (Sidecar): S3 Lưu Chat Delta-Save + S4 Vá Từng Phần Settings (<=4ms Slice)',
            severity: 'high',
            status: core.wave2Status,
            defaultSelected: core.wave2Status === 'needs_patch',
            impact: 'Cắt lưu Chat 537ms→<2ms & Settings 273ms→<5ms',
            description: 'Triển khai 4 module Sidecar Đợt 2: S3 Delta-Save (chỉ append/replace đuôi hoặc noop 0B với Atomic Write .tmp xác thực header+tail+dòng, hết ghi lại cục 112 MB); S4 Settings Delta-Patch chia lát <=4ms chỉ gửi các key thay đổi tới /api/settings/st-v8-patch thay vì gửi lại toàn bộ 24 MB settings.json.',
            details: core.wave2Details,
        },
        {
            id: 'patch_v8_wave3_boot_ui',
            category: 'core',
            title: 'v8.0.0 Đợt 3 (Sidecar): S5 Boot Song Song + A4 World Info UI O(N) + A6 Media Blob LRU + B6 HTTP RAM Cache',
            severity: 'high',
            status: core.wave3Status,
            defaultSelected: core.wave3Status === 'needs_patch',
            impact: 'Tăng tốc APP_READY, World Info & giảm RAM ảnh chat',
            description: 'Triển khai 4 module Sidecar Đợt 3: S5 Gom toàn bộ manifest extension vào 1 request + khởi động song song; A4 Tìm kiếm World Info UI O(N) + gom DocumentFragment 228 sách; A6 Chuyển ảnh Base64 lớn sang Blob URL LRU giải phóng RAM khi đổi chat; B6 Cache RAM tĩnh/ETag 304 + nén sẵn LAN + HTTP 103 Early Hints.',
            details: core.wave3Details,
        },
        {
            id: 'patch_v8_wave4_final',
            category: 'core',
            title: 'v8.0.0 Đợt 4 (Final Sidecar): A1 DAG Ext + A3 Service Worker + A4 Cách ly DOM ẩn + A5 Event Lanes + A6 Intern RAM + B3 Hover Prewarm',
            severity: 'high',
            status: core.wave4Status,
            defaultSelected: core.wave4Status === 'needs_patch',
            impact: 'Hoàn thiện kiến trúc v8.0.0 toàn diện',
            description: 'Hoàn tất v8.0.0 với 6 module Sidecar cuối: A1 Nạp song song extension theo DAG; A3 Service Worker cache tài nguyên đổi theo mtimeHash; A4 Cách ly 11k DOM st-chatu8-settings/drawer đóng; A5 Event Lane tách listener phụ khi đổi thẻ; A6 Interning giảm phình Heap variables lặp; B3 Đọc trước chat khi rê chuột + S5 ảo hóa World Info ngay từ >8 mục/trang.',
            details: core.wave4Details,
        },
        {
            id: 'patch_v9_wave1_foundation',
            category: 'core',
            title: 'v9.0.0 Đợt 9.1 (Sidecar): P0.1 0-Layout + S1-v9 Tường Lửa Biến TMN + S2-v9 Cache CDN/HF + A2-v9 Switch Abort + B1-v9 HUD',
            severity: 'high',
            status: core.wave91Status,
            defaultSelected: core.wave91Status === 'needs_patch',
            impact: 'Cắt 680ms Layout + 2–4s Boot CDN + Chặn rò 1.64 GB save',
            description: 'Vá triệt để Forced Layout getClientRects của DOM Quarantine (P0.1), thêm Tường lửa chặn script TMN ghi chéo biến chat cũ sang save mới (S1-v9), Cache proxy cục bộ HTTPS whitelist cho HuggingFace/CDN/GitHub + ComfyUI Circuit Breaker (S2-v9), AbortController khi bấm đổi thẻ liên tục (A2-v9) và Native Perf HUD <0.3ms trong ST-SpeedBoost (B1-v9).',
            details: core.wave91Details,
        },
        {
            id: 'patch_v9_wave2_boot_dom',
            category: 'core',
            title: 'v9.0.0 Đợt 9.2 (Sidecar): S3-v9 Dàn Iframe TH & Cache Vibrant + S4-v9 Worldbook Server Pager + A3-v9 Lazy DOM + B2-v9 Selection',
            severity: 'high',
            status: core.wave92Status,
            defaultSelected: core.wave92Status === 'needs_patch',
            impact: 'Cắt 327ms Vibrant + Mở Worldbook tức thì + Hạ 42.9% DOM',
            description: 'Dàn đều nạp iframe TH-script--* nặng sau khung hình đầu + cache màu Vibrant (S3-v9), phân trang Worldbook từ Server + trì hoãn sắp xếp 13.051 keys tới khi focus (S4-v9), giải phóng 15.854 DOM nodes của #ch-settings-modal khi đóng & <select> >100 options (A3-v9), và tiết lưu selectionchange thừa lúc đổi thẻ (B2-v9).',
            details: core.wave92Details,
        },
        {
            id: 'patch_v9_wave3_final',
            category: 'core',
            title: 'v9.0.0 Đợt 9.3 (Final Sidecar): A1-v9 Settings Siêu Nhanh + A4-v9 Ảo Hóa Thẻ + A5-v9 LAN Zstd + A6-v9 Prompt Memo + B3/B4-v9',
            severity: 'high',
            status: core.wave93Status,
            defaultSelected: core.wave93Status === 'needs_patch',
            impact: 'Settings <2ms • Prompt nhanh hơn • 2000+ thẻ & Preset tức thì',
            description: 'Hoàn thiện v9.0.0: so sánh chuỗi === C++ + serialize JSON từng mảnh (A1-v9), Virtual Window danh sách thẻ >48 thẻ (A4-v9), Prewarm bất đồng bộ + LAN Zstd 2 tầng (A5-v9), memo hóa lịch sử Prompt tĩnh (A6-v9), V8 Compile Cache (B3-v9) và IndexedDB Warm Mirror cho OpenAI Presets (B4-v9).',
            details: core.wave93Details,
        },
        ...(/** @type {ScanCheckItem[]} */ (core.v10PluginStatus !== 'incompatible' ? [{
            id: 'patch_v10_server_plugin',
            category: 'core',
            title: 'v10.0.0 Plugin Server 0-Xung-Đột + Preload & Cầu Nối Đo Thực Tế (HUD Telemetry)',
            severity: 'medium',
            status: core.v10PluginStatus,
            defaultSelected: core.v10PluginStatus === 'needs_patch',
            impact: 'Ít đụng Git khi update ST + Đo Trước/Sau thật',
            description: 'Cài plugin chính chủ plugins/st-lagfix-server/index.mjs và bật enableServerPlugins: true trong config.yaml (giữ nguyên toàn bộ backup). Hỗ trợ fallback route plugin ít xung đột khi nâng cấp SillyTavern và gửi số liệu FPS/Boot thực tế về bảng điều khiển Optimizer.',
            details: core.v10PluginDetails,
        }] : [])),
        ...(/** @type {ScanCheckItem[]} */ (core.v14LazyRoutersStatus && core.v14LazyRoutersStatus !== 'incompatible' ? [{
            id: 'patch_v14_lazy_routers',
            category: 'core',
            title: 'v14.0.0 Nạp lười (lazy mount) 13 router lạnh trong server-startup.js',
            severity: 'medium',
            status: core.v14LazyRoutersStatus,
            defaultSelected: core.v14LazyRoutersStatus === 'needs_patch',
            impact: 'Giảm >100 MB RAM nền & tăng tốc mở server',
            description: 'Chỉ dynamic import() các router ít dùng (vectors, tokenizers, translate, TTS, ảnh...) khi có yêu cầu đầu tiên. Giữ nguyên 100% HTTP method/status/error forwarding và tương thích SillyTavern 1.18–1.20+.',
            details: core.v14LazyRoutersDetails || [],
        }] : [])),
        {
            id: 'patch_ext_fetch_hooks',
            category: 'core',
            title: 'Hoàn nguyên file extension bên thứ ba để Git Update bình thường (dùng runtime guard)',
            severity: 'medium',
            status: core.extHookStatus,
            defaultSelected: core.extHookStatus === 'needs_patch',
            impact: 'Không chặn git pull extension',
            description: 'Khôi phục sạch các repo extension bên thứ ba (PrefillCompatFix, RecentRequestLog, st-chatu8, st-chatu8-dna) nếu từng bị vá trực tiếp, đồng thời dùng runtime guard an toàn trong ST-SpeedBoost.',
            details: core.extHookDetails.length ? core.extHookDetails : ['Các repo extension bên thứ ba đã sạch'],
        },
        ...(/** @type {ScanCheckItem[]} */ (core.hasPipelineProfiler ? [{
            id: 'info_pipeline_profiler',
            category: 'optional',
            title: settingsStats.pipelineProfilerDisabled
                ? 'Lưu ý: Đang có extension ST-Pipeline-Profiler (đã tắt sẵn trong settings.json)'
                : 'Lưu ý: Đang cài extension ST-Pipeline-Profiler (tốn ~133ms+ CPU nếu bật thường trực)',
            severity: 'info',
            status: 'info',
            defaultSelected: false,
            impact: settingsStats.pipelineProfilerDisabled ? 'Đã tắt trong disabledExtensions' : 'Tắt trong Extensions khi không đo',
            description: 'ST-Pipeline-Profiler bọc toàn bộ JSON.stringify / JSON.parse / EventEmitter trên trình duyệt. Hãy tắt tạm hoặc chọn mục tắt nhanh bên dưới để tiết kiệm CPU (đã có HUD Native trong ST-SpeedBoost).',
            details: ['public/scripts/extensions/third-party/ST-Pipeline-Profiler/index.js'],
        }, {
            id: 'opt_disable_pipeline_profiler',
            category: 'optional',
            title: 'Tắt ST-Pipeline-Profiler trong settings.json (dùng HUD Native <0.3ms thay thế)',
            severity: 'info',
            status: settingsStats.pipelineProfilerDisabled ? 'already_applied' : 'needs_patch',
            defaultSelected: false,
            impact: settingsStats.pipelineProfilerDisabled ? 'Đã tắt sẵn' : 'Thu hồi ~133ms+ CPU',
            description: 'Thêm third-party/ST-Pipeline-Profiler vào extension_settings.disabledExtensions an toàn (không xóa file extension, bật lại bất cứ lúc nào trong Manage Extensions).',
            details: [
                settingsStats.pipelineProfilerDisabled
                    ? 'settings.json -> extension_settings.disabledExtensions đã có third-party/ST-Pipeline-Profiler'
                    : 'settings.json -> extension_settings.disabledExtensions',
            ],
        }] : [])),

        // --- OPTIONAL TWEAKS (UNCHECKED BY DEFAULT) ---
        ...(/** @type {ScanCheckItem[]} */ (!isAndroid ? [{
            id: 'opt_create_start_bun',
            category: 'optional',
            title: `Tạo / nâng cấp file chạy bằng Bun (${core.startBunFile}: đồng bộ 100% Trần RAM BUN_JSC + ST_SERVER_RAM_BUDGET_MB + đa luồng)`,
            severity: 'info',
            status: core.startBunStatus,
            defaultSelected: Boolean(hasStartBunPrimary) && core.startBunStatus === 'needs_patch',
            impact: `Bun + ${recommendations.uvThreadpoolSize} luồng + ${(recommendations.v8MaxOldSpaceMB / 1024).toFixed(1)} GB`,
            description: `Tạo/nâng cấp ${core.startBunFile} đồng bộ 100% với ${core.startFastFile}: bật NODE_ENV=production + UV_THREADPOOL_SIZE=${recommendations.uvThreadpoolSize} + ST_SERVER_RAM_BUDGET_MB=${recommendations.v8MaxOldSpaceMB} + trần Heap JavaScriptCore BUN_JSC_gcMaxHeapSize. Dùng chung 100% dữ liệu chat/card/preset và tự động co giãn cả 5 kho RAM Cache giống hệt Node.js!`,
            details: [
                core.startBunStatus === 'already_applied'
                    ? `Đã có sẵn ${core.startBunFile} bản mới nhất (đồng bộ 100% Trần RAM BUN_JSC + ST_SERVER_RAM_BUDGET_MB + UV_THREADPOOL_SIZE)`
                    : (hasStartBunPrimary
                        ? `${core.startBunFile} đang là bản cũ thiếu BUN_JSC_gcMaxHeapSize / ST_SERVER_RAM_BUDGET_MB → sẽ nâng cấp tự động để đồng bộ 100% với Node.js`
                        : (sysInfo?.bun?.installed
                            ? `Máy đã cài sẵn Bun v${sysInfo?.bun?.version} — chỉ cần tạo file ${core.startBunFile} (đồng bộ 100% tính năng mới)`
                            : 'Chưa cài Bun trên máy (bạn có thể bấm nút "Cài đặt Bun tự động" ở khung Node.js vs Bun bên trên)')),
            ],
        }] : [])),
        {
            id: 'opt_render_depth',
            category: 'optional',
            title: 'Giới hạn TavernHelper Render Depth = 3 tin nhắn gần nhất',
            severity: 'info',
            status: settingsStats.renderDepth === null
                ? 'not_applicable'
                : (settingsStats.renderDepth > 0 && settingsStats.renderDepth <= 5 ? 'already_applied' : 'needs_patch'),
            defaultSelected: false,
            impact: 'Cuộn chat dài mượt hơn nhiều',
            description: 'Mặc định depth = 0 render khung HTML/iframe cho TOÀN BỘ lịch sử chat. Đặt về 3 giúp giảm giật trên chat dài (tin nhắn cũ vẫn đọc bình thường).',
            details: [settingsStats.renderDepth === null
                ? 'Chưa cài TavernHelper'
                : `Hiện tại: render.depth = ${settingsStats.renderDepth}`],
        },
        {
            id: 'opt_clear_char_cache',
            category: 'optional',
            title: 'Dọn sạch thư mục _cache/characters cũ (sẽ tự tạo lại gọn gàng)',
            severity: 'info',
            status: charCacheStats.totalMB > 300 ? 'needs_patch' : 'already_applied',
            defaultSelected: false,
            impact: `Giải phóng ${charCacheStats.totalMB} MB`,
            description: 'Xóa toàn bộ file cache nhân vật cũ bị tích tụ do lỗi DiskCache.verify(). SillyTavern sẽ tự tạo lại cache mới sạch sẽ khi mở lại.',
            details: [`Hiện có ${charCacheStats.count} file (${charCacheStats.totalMB} MB) trong _cache/characters`],
        },
        {
            id: 'opt_prune_backups',
            category: 'optional',
            title: '🛡️ Bảo vệ 100% thư mục backups/ (đã khóa tính năng xóa backup)',
            severity: 'info',
            status: 'info',
            defaultSelected: false,
            impact: `Hiện có ${backupsStats.count} file (${backupsStats.totalMB} MB) được giữ nguyên`,
            description: 'Tool tuyệt đối không xóa file trong thư mục backups/ và không hạ giới hạn backup trong config.yaml để tránh mất bản sao lưu của bạn.',
            details: [`${backupsStats.count} file backup, tổng dung lượng ${backupsStats.totalMB} MB (an toàn nguyên vẹn)`],
        },
        ...(() => {
            /** @type {ScanCheckItem[]} */
            const extraHints = [];
            const vMatch = /^(\d+)\.(\d+)/.exec(String(stVersion || '').trim());
            const isSt120Plus = vMatch ? (Number(vMatch[1]) > 1 || (Number(vMatch[1]) === 1 && Number(vMatch[2]) >= 20)) : false;
            const wlMode = String(config?.privateAddressWhitelistMode || '').toLowerCase();
            if ((wlMode === 'auto' || wlMode === 'strict') && (config?.listen || config?.enableUserAccounts)) {
                extraHints.push({
                    id: 'info_st120_lan_whitelist',
                    category: 'optional',
                    title: 'Lưu ý ST 1.20+: Kiểm tra privateAddressWhitelist khi bật LAN / Tài khoản',
                    severity: 'info',
                    status: 'info',
                    defaultSelected: false,
                    impact: 'Tránh lỗi chặn Ollama / LMStudio / ComfyUI qua LAN',
                    description: 'ST 1.20+ tự động chặn truy cập dải IP nội bộ khi bật listen hoặc enableUserAccounts. Nếu bạn chạy AI/ComfyUI trên máy khác trong LAN, hãy thêm dải IP (ví dụ 192.168.1.0/24) vào privateAddressWhitelist.allowedRanges trong config.yaml.',
                    details: [`privateAddressWhitelist.mode = ${config.privateAddressWhitelistMode}`, `listen = ${Boolean(config.listen)}, enableUserAccounts = ${Boolean(config.enableUserAccounts)}`],
                });
            }
            const maxUploadMB = Number(config?.maxUploadFileSizeMb) || 0;
            const largestChatMB = Array.isArray(xray?.bloatedChats)
                ? xray.bloatedChats.reduce((mx, c) => Math.max(mx, Number(c?.fileMB ?? c?.sizeMB) || 0), 0)
                : 0;
            if (maxUploadMB > 0 && largestChatMB >= maxUploadMB * 0.8) {
                extraHints.push({
                    id: 'info_st120_large_upload_limit',
                    category: 'optional',
                    title: 'Lưu ý ST 1.20+: File chat gần/vượt trần upload mặc định',
                    severity: 'info',
                    status: 'info',
                    defaultSelected: false,
                    impact: 'Dùng nút Import >500MB của ST-SpeedBoost khi nhập lại chat lớn',
                    description: `File chat lớn nhất hiện khoảng ${largestChatMB.toFixed(1)} MB so với giới hạn uploads.maxFileSizeMb = ${maxUploadMB} MB. Khi cần import chat nặng, hãy dùng nút "⚡ Import >500MB" trong ST-SpeedBoost.`,
                    details: [`Chat lớn nhất: ${largestChatMB.toFixed(1)} MB / Giới hạn upload: ${maxUploadMB} MB`],
                });
            }
            if (isSt120Plus && (Number(worldsStats?.totalFiles) || 0) > 0) {
                extraHints.push({
                    id: 'info_st120_worldinfo_migration',
                    category: 'optional',
                    title: 'Lưu ý ST 1.20+: Định dạng characterFilter World Info nâng cấp 1 chiều',
                    severity: 'info',
                    status: 'info',
                    defaultSelected: false,
                    impact: 'Giữ backup Lorebook trước khi hạ phiên bản ST',
                    description: 'ST 1.20.0+ đổi characterFilter trong World Info từ object sang array (PR #5666). Hãy giữ bản sao lưu tại _st_permanent_backups/ nếu có ý định hạ ngược về ST <= 1.19.',
                    details: [`SillyTavern v${stVersion} • ${worldsStats.totalFiles} file World Info`],
                });
            }
            if (xray && xray.heavyEnabledThScripts?.totalMB >= 3) {
                const h = xray.heavyEnabledThScripts;
                const topList = Array.isArray(h.topNames) ? h.topNames.map((x) => `${x.name} (${x.mb} MB)`).join(', ') : '';
                extraHints.push({
                    id: 'info_heavy_global_th_scripts',
                    category: 'optional',
                    title: `Lưu ý RAM: ${h.count} script TavernHelper toàn cục đang BẬT nặng ${h.totalMB} MB`,
                    severity: 'info',
                    status: 'info',
                    defaultSelected: false,
                    impact: 'Giảm RAM nền trình duyệt khi tắt bớt script không dùng',
                    description: 'Tổng mã JS của các script toàn cục đang bật vượt 3 MB nên luôn chiếm RAM và CPU ở mọi thẻ. Tool chỉ báo để bạn biết, tuyệt đối không tự tắt/xóa.',
                    details: topList ? [`Nặng nhất: ${topList}`] : [`Tổng ${h.totalMB} MB`],
                });
            }
            if (xray && (xray.heavyGlobalRegexes?.count || 0) > 0) {
                const g = xray.heavyGlobalRegexes;
                const topList = Array.isArray(g.topNames)
                    ? g.topNames.map((x) => `${x.name} (${x.kb} KB${x.userInput ? ' • tin nhắn người dùng' : ''})`).join(', ')
                    : '';
                extraHints.push({
                    id: 'info_heavy_global_regex',
                    category: 'optional',
                    title: `Lưu ý Regex nặng: ${g.count} regex toàn cục có khung HTML >= 100 KB (${g.totalKB} KB)`,
                    severity: 'info',
                    status: 'info',
                    defaultSelected: false,
                    impact: 'Lá chắn v12.3.0 đã tự bảo vệ lúc mở chat',
                    description: 'Regex hiển thị dung lượng lớn (nhất là loại áp dụng cho tin nhắn người chơi) sẽ làm tăng số lượng iframe và RAM trên mỗi lượt chat. Tool chỉ báo, tuyệt đối không tự sửa.',
                    details: topList ? [`Nặng nhất: ${topList}`] : [`Tổng ${g.totalKB} KB`],
                });
            }
            if (Array.isArray(xray?.disabledCardRegexBloat) && xray.disabledCardRegexBloat.length > 0) {
                const list = xray.disabledCardRegexBloat;
                extraHints.push({
                    id: 'info_card_disabled_regex_bloat',
                    category: 'optional',
                    title: `Lưu ý dung lượng thẻ: ${list.length} thẻ chứa regex ĐÃ TẮT nặng >= 500 KB`,
                    severity: 'info',
                    status: 'info',
                    defaultSelected: false,
                    impact: 'Gọn file PNG & giảm RAM đọc thẻ (tự dọn trong ST)',
                    description: 'Các bản sao regex đã tắt trong thẻ vẫn bị lưu nhân đôi (chara + ccv3 Base64) khiến file PNG phình thêm nhiều MB. Tool chỉ báo, tuyệt đối không tự sửa file thẻ.',
                    details: list.slice(0, 4).map((c) => `${c.file}: ${c.count} regex tắt (${c.totalMB} MB)`),
                });
            }
            const nodePolicy = sysInfo?.node?.version
                ? evaluateNodeRuntimePolicy(sysInfo.node.version)
                : (sysInfo?.node?.isNode26Plus === true && sysInfo?.node?.hasNode26JsonParseFix === false
                    ? evaluateNodeRuntimePolicy('26.0.0')
                    : null);
            if (nodePolicy?.needsSecurityUpdate) {
                extraHints.push({
                    id: 'info_node26_security_update',
                    category: 'optional',
                    title: `Lưu ý bảo mật Node.js ${nodePolicy.version}: nên lên >= 26.15.1 (không chặn)`,
                    severity: 'info',
                    status: 'info',
                    defaultSelected: false,
                    impact: 'Vá lỗ hổng CVE-2026-143945 trong JSON.parse() của V8',
                    description: nodePolicy.message,
                    details: [
                        isAndroid
                            ? 'Android Termux: chạy "pkg upgrade nodejs-lts" khi thuận tiện.'
                            : 'Windows/macOS/Linux: tải Node.js >= 26.15.1 tại https://nodejs.org/.',
                    ],
                });
            }
            return extraHints;
        })(),
    ];

    const healthScore = computeHealthScore(checks, {
        diskAdvice: recommendations.diskAdvice,
        hasNativeCrc32: sysInfo?.node?.hasNativeCrc32,
    });

    return { checks, healthScore };
}

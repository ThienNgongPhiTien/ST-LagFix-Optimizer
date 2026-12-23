// @ts-check
import { esc } from './api-client.mjs';

/**
 * @typedef {object} PlatformUiInfo
 * @property {boolean} isAndroid
 * @property {boolean} isMac
 * @property {boolean} isWin
 * @property {string} osName
 * @property {string} osUpper
 * @property {string} nodeLauncher
 * @property {string} [nodeAlt]
 * @property {string} bunLauncher
 * @property {string} [bunAlt]
 * @property {string} oldLauncher
 * @property {string} reloadKey
 * @property {string} bunInstallCmd
 */

/**
 * Computes OS-specific launcher names, reload shortcuts, and Bun instructions.
 * @param {Partial<SystemInfoSnapshot> | null | undefined} sys
 * @returns {PlatformUiInfo}
 */
export function getPlatformUi(sys) {
    const isAndroid = Boolean(sys?.isAndroid);
    const plat = sys?.platform || 'win32';
    if (isAndroid) {
        return {
            isAndroid: true, isMac: false, isWin: false,
            osName: 'Android', osUpper: 'ANDROID',
            nodeLauncher: 'bash start-fast.sh',
            bunLauncher: 'start-fast.sh',
            oldLauncher: './start.sh',
            reloadKey: 'Tải lại trang',
            bunInstallCmd: '',
        };
    }
    if (plat === 'darwin') {
        return {
            isAndroid: false, isMac: true, isWin: false,
            osName: 'macOS', osUpper: 'macOS (MacBook)',
            nodeLauncher: 'Start-Fast-Node.command',
            nodeAlt: 'bash start-fast.sh',
            bunLauncher: 'Start-Bun.command',
            bunAlt: 'bash start-bun.sh',
            oldLauncher: './start.sh',
            reloadKey: 'Cmd + Shift + R',
            bunInstallCmd: 'curl -fsSL https://bun.sh/install | bash',
        };
    }
    if (plat !== 'win32') {
        return {
            isAndroid: false, isMac: false, isWin: false,
            osName: 'Linux', osUpper: 'LINUX',
            nodeLauncher: 'start-fast.sh',
            bunLauncher: 'start-bun.sh',
            oldLauncher: './start.sh',
            reloadKey: 'Ctrl + F5',
            bunInstallCmd: 'curl -fsSL https://bun.sh/install | bash',
        };
    }
    return {
        isAndroid: false, isMac: false, isWin: true,
        osName: 'Windows', osUpper: 'WINDOWS',
        nodeLauncher: 'Start-Fast-Node.bat',
        bunLauncher: 'Start-Bun.bat',
        oldLauncher: 'Start.bat',
        reloadKey: 'Ctrl + F5',
        bunInstallCmd: 'bun.sh/install.ps1',
    };
}

/** @type {{ android: Record<'chats'|'worldinfo'|'thumbnails'|'presets'|'tokenizers', [number, number, number]>, desktop: Record<'chats'|'worldinfo'|'thumbnails'|'presets'|'tokenizers', [number, number, number]> }} */
const DEFAULT_POLICY_TUPLES = {
    android: { chats: [0.12, 16, 256], worldinfo: [0.06, 30, 200], thumbnails: [0.03, 12, 64], presets: [0.04, 16, 96], tokenizers: [4, 3000, 16000] },
    desktop: { chats: [0.25, 64, 4096], worldinfo: [0.08, 60, 1500], thumbnails: [0.04, 16, 512], presets: [0.06, 32, 1024], tokenizers: [6, 4000, 100000] },
};

/**
 * Computes a clamped sub-cache cap from a Server RAM value and policy bounds.
 * @param {number} val
 * @param {number} ratio
 * @param {number} minCap
 * @param {number} maxCap
 * @returns {number}
 */
function computeCap(val, ratio, minCap, maxCap) {
    return Math.max(minCap, Math.min(maxCap, Math.round(val * ratio)));
}

/**
 * Formats the live sub-cache breakdown line under the Server RAM input.
 * @param {number|string} valMB
 * @param {{ v8MaxOldSpaceMB?: number, serverMaxRamSafeMB?: number, cachePolicy?: Partial<ServerRamPolicy> }} [recObj]
 * @param {number} [maxSafeMB]
 * @param {boolean} [isAndroid]
 * @returns {string}
 */
export function formatServerRamSub(valMB, recObj = {}, maxSafeMB = 8192, isAndroid = false) {
    const numVal = Number(valMB) || 4096;
    const recVal = Number(recObj?.v8MaxOldSpaceMB) || numVal;
    const maxVal = Number(maxSafeMB) || Number(recObj?.serverMaxRamSafeMB) || 8192;
    const pol = recObj?.cachePolicy;
    const fallback = isAndroid ? DEFAULT_POLICY_TUPLES.android : DEFAULT_POLICY_TUPLES.desktop;
    let chatMB, wiBooks, thumbMB, oaiMB, tokMax;
    if (pol?.ratios && pol.minCaps && pol.autoMaxCaps) {
        chatMB = computeCap(numVal, pol.ratios.chats, pol.minCaps.chatsMB, pol.autoMaxCaps.chatsMB);
        wiBooks = computeCap(numVal, pol.ratios.worldinfo, pol.minCaps.worldinfoBooks, pol.autoMaxCaps.worldinfoBooks);
        thumbMB = computeCap(numVal, pol.ratios.thumbnails, pol.minCaps.thumbnailsMB, pol.autoMaxCaps.thumbnailsMB);
        oaiMB = computeCap(numVal, pol.ratios.presets, pol.minCaps.presetsMB, pol.autoMaxCaps.presetsMB);
        tokMax = computeCap(numVal, pol.ratios.tokenizers, pol.minCaps.tokenizersMax, pol.autoMaxCaps.tokenizersMax);
    } else {
        chatMB = computeCap(numVal, ...fallback.chats);
        wiBooks = computeCap(numVal, ...fallback.worldinfo);
        thumbMB = computeCap(numVal, ...fallback.thumbnails);
        oaiMB = computeCap(numVal, ...fallback.presets);
        tokMax = computeCap(numVal, ...fallback.tokenizers);
    }
    return `≈ ${(numVal / 1024).toFixed(1)} GB (Đề xuất ${(recVal / 1024).toFixed(1)} GB • Tối đa ${(maxVal / 1024).toFixed(1)} GB) • Tự chia: Chat ${chatMB.toLocaleString('vi-VN')} MB • WB ${wiBooks.toLocaleString('vi-VN')} cuốn • Ảnh ${thumbMB} MB • Preset ${oaiMB} MB • Token ${tokMax.toLocaleString('vi-VN')}`;
}

/**
 * Clamps UI Server RAM input against hardware safety bounds and reports if min/max warning applies.
 * @param {number|string} rawVal
 * @param {{ serverMaxRamSafeMB?: number, serverMaxRamMinMB?: number }} [recObj]
 * @returns {{ valueMB: number, warnKind: 'min'|'max'|null, minSafe: number, maxSafe: number }}
 */
export function clampServerRamInput(rawVal, recObj = {}) {
    const maxSafe = Number(recObj?.serverMaxRamSafeMB) || 8192;
    const minSafe = Number(recObj?.serverMaxRamMinMB) || 512;
    const raw = Math.round(Number(rawVal));
    if (!Number.isFinite(raw) || raw < minSafe) {
        return { valueMB: minSafe, warnKind: 'min', minSafe, maxSafe };
    }
    if (raw > maxSafe) {
        return { valueMB: maxSafe, warnKind: 'max', minSafe, maxSafe };
    }
    return { valueMB: raw, warnKind: null, minSafe, maxSafe };
}

/**
 * Computes SVG stroke offset, color, and status label for a 0-100 health score.
 * @param {number} score
 * @returns {{ color: string, label: string, offset: number }}
 */
export function getScorePresentation(score) {
    const clamped = Math.max(0, Math.min(100, Number(score) || 0));
    const circum = 2 * Math.PI * 52;
    const offset = +(circum * (1 - clamped / 100)).toFixed(1);
    if (clamped < 50) {
        return { color: '#ef4444', label: 'Rất nặng — cần tối ưu ngay!', offset };
    }
    if (clamped < 80) {
        return { color: '#f59e0b', label: 'Còn nhiều điểm gây lag', offset };
    }
    return { color: '#10b981', label: 'Rất mượt & tối ưu tốt!', offset };
}

/**
 * Returns HTML badge markup for a diagnostic check status.
 * @param {ScanChecklistItem['status'] | string | undefined} status
 * @returns {string}
 */
export function statusBadge(status) {
    switch (status) {
        case 'needs_patch': return '<span class="pill pill-red">Cần tối ưu</span>';
        case 'already_applied': return '<span class="pill pill-green">Đã tối ưu ✓</span>';
        case 'not_applicable': return '<span class="pill pill-gray">Không cần / Chưa cài</span>';
        case 'incompatible': return '<span class="pill pill-amber">Khác phiên bản</span>';
        case 'info': return '<span class="pill pill-amber">Khuyến nghị</span>';
        default: return '';
    }
}

/**
 * Determines whether a diagnostic check checkbox is non-interactive.
 * @param {Partial<ScanChecklistItem> | null | undefined} check
 * @returns {boolean}
 */
export function isCheckDisabled(check) {
    const st = check?.status;
    return st === 'already_applied' || st === 'not_applicable' || st === 'incompatible' || st === 'info';
}

/**
 * Determines whether a diagnostic check should start checked by default.
 * @param {Partial<ScanChecklistItem> | null | undefined} check
 * @returns {boolean}
 */
export function isCheckDefaultChecked(check) {
    return Boolean(check?.defaultSelected) && !isCheckDisabled(check);
}

/**
 * Partitions scan checks into the three UI checklist groups.
 * @template {Partial<ScanChecklistItem>} T
 * @param {T[]} [checks]
 * @returns {Array<{ key: 'data'|'core'|'optional', title: string, items: T[] }>}
 */
export function groupScanChecks(checks = []) {
    const list = Array.isArray(checks) ? checks : [];
    return [
        { key: 'data', title: '🔥 1. Sửa Lỗi Dữ Liệu, Treo Cứng ReDoS & File Phình To', items: list.filter(c => c.category === 'data') },
        { key: 'core', title: '⚡ 2. Cấu Hình Phần Cứng & Tăng Tốc Lõi SillyTavern', items: list.filter(c => c.category === 'config' || c.category === 'core') },
        { key: 'optional', title: '🧹 3. Tùy Chọn Dọn Dẹp & Tinh Chỉnh Thêm (Không tự chọn — bạn tự tick nếu cần)', items: list.filter(c => c.category === 'optional') },
    ];
}

/**
 * Derives UI badges and suggested launcher flags from server classifyLiveBrowserProbe output.
 * @param {{ status?: string | number, gpuMode?: string, findings?: Array<{ code?: string }> }} [classification]
 * @param {{ browserName?: string }} [probe]
 * @returns {{ pillClass: string, pillText: string, gpuRoleLabel: string, suggestSkia: boolean, suggestSmooth: boolean }}
 */
export function getBrowserCompatPresentation(classification = {}, probe = {}) {
    const status = classification?.status || 'ok';
    const gpuMode = classification?.gpuMode || 'unknown';
    const findings = Array.isArray(classification?.findings) ? classification.findings : [];

    let pillClass = 'pill-green';
    let pillText = '✅ Tương thích tốt';
    if (status === 'critical') {
        pillClass = 'pill-red';
        pillText = '⚠️ Lỗi GPU nghiêm trọng';
    } else if (status === 'warning') {
        pillClass = 'pill-amber';
        pillText = '⚠️ Có cảnh báo tối ưu';
    }

    let gpuRoleLabel = 'ℹ️ Khác / Không rõ';
    if (gpuMode === 'software') gpuRoleLabel = '🔴 Software / CPU';
    else if (gpuMode === 'discrete') gpuRoleLabel = '🟢 GPU Rời';
    else if (gpuMode === 'integrated') gpuRoleLabel = '🟡 GPU Tích hợp';

    return {
        pillClass,
        pillText,
        gpuRoleLabel,
        suggestSkia: findings.some(f => f.code === 'SKIA_GRAPHITE_NVIDIA_ADVISORY' || f.code === 'EDGE_SKIA_GRAPHITE_ADVISORY'),
        suggestSmooth: /Edge/i.test(String(probe?.browserName || '')),
    };
}

/**
 * Builds the post-apply instruction message telling users which launcher & reload key to use.
 * @param {PlatformUiInfo} ui
 * @returns {string}
 */
export function buildLaunchHint(ui) {
    if (ui.isAndroid) {
        return '⚠️ <strong>BẮT BUỘC mở lại SillyTavern trong Termux bằng lệnh <code>bash start-fast.sh</code></strong> (KHÔNG dùng <code>./start.sh</code> cũ!) rồi tải lại trang trên Chrome/Edge! Thanh công tắc <strong>⚡ ST-SpeedBoost</strong> sẽ xuất hiện gọn trong mục <strong>Extensions</strong>.';
    }
    if (ui.isMac) {
        return '⚠️ <strong>LƯU Ý BẮT BUỘC TRÊN MACBOOK:</strong> Hãy luôn mở SillyTavern bằng cách bấm đúp <strong><code>Start-Fast-Node.command</code></strong> (hoặc chạy <code>bash start-fast.sh</code> — khuyên dùng Node.js <code>v26+</code>, nhanh hơn Bun &amp; tương thích 100%) hoặc <strong><code>Start-Bun.command</code></strong> / <code>bash start-bun.sh</code> (tùy chọn phụ — <strong>KHÔNG</strong> dùng <code>./start.sh</code> cũ!) và nhấn <strong>Cmd + Shift + R</strong> trên Safari/Chrome. Bạn có thể bật/tắt nhanh các tính năng mượt tại thanh <strong>⚡ ST-SpeedBoost</strong> ngay trong mục <strong>Extensions</strong>!';
    }
    return `⚠️ <strong>LƯU Ý BẮT BUỘC:</strong> Hãy luôn mở SillyTavern bằng <strong><code>${esc(ui.nodeLauncher)}</code></strong> (khuyên dùng Node.js <code>v26+</code> — nhanh hơn Bun &amp; tương thích 100%) hoặc <strong><code>${esc(ui.bunLauncher)}</code></strong> (tùy chọn phụ — <strong>KHÔNG</strong> dùng <code>${esc(ui.oldLauncher)}</code> cũ hay shortcut cũ!) và nhấn <strong>${esc(ui.reloadKey)}</strong> trên trình duyệt. Bạn có thể bật/tắt nhanh các tính năng mượt tại thanh <strong>⚡ ST-SpeedBoost</strong> ngay trong mục <strong>Extensions</strong>!`;
}

/**
 * Matches a dropped/picked .jsonl chat path prefix against available character directory names.
 * @param {string} filePath
 * @param {Array<{ dirName?: string }>} [characters]
 * @returns {string}
 */
export function guessCharacterDirFromPath(filePath, characters = []) {
    const trimmed = String(filePath || '').trim();
    if (!trimmed || !Array.isArray(characters)) return '';
    const base = trimmed.split(/[\\/]/).pop() || '';
    const guess = base.split(' - ')[0].trim().toLowerCase();
    if (!guess) return '';
    const hit = characters.find(c => String(c?.dirName || '').toLowerCase() === guess);
    return hit?.dirName || '';
}

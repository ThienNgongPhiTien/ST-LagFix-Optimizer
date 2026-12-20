import fs from 'node:fs';
import path from 'node:path';
import { scanForeignChatMetadata } from './chat-cleaner.mjs';
import { resolveStWorkspace } from './st-workspace.mjs';

const MB = 1024 * 1024;
const KB = 1024;

function measureDirJsonStats(dirPath, topLimit = 5) {
    if (!fs.existsSync(dirPath)) return { count: 0, totalBytes: 0, top: [] };
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    const list = [];
    let count = 0;
    let totalBytes = 0;
    for (const e of entries) {
        if (!e.isFile() || !e.name.toLowerCase().endsWith('.json')) continue;
        try {
            const st = fs.statSync(path.join(dirPath, e.name));
            count++;
            totalBytes += st.size;
            list.push({ name: path.parse(e.name).name, bytes: st.size, mb: +(st.size / MB).toFixed(2) });
        } catch {}
    }
    list.sort((a, b) => b.bytes - a.bytes);
    return { count, totalBytes, totalMB: +(totalBytes / MB).toFixed(2), top: list.slice(0, topLimit) };
}

function extractTavernHelperScripts(node, out = []) {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) {
        for (const item of node) {
            if (item && typeof item === 'object' && typeof item.content === 'string' && typeof item.name === 'string') {
                const bytes = Buffer.byteLength(item.content, 'utf8');
                out.push({
                    name: item.name,
                    enabled: item.enabled !== false,
                    bytes,
                    kb: +(bytes / KB).toFixed(1),
                    mb: +(bytes / MB).toFixed(2),
                });
            }
        }
        return out;
    }
    for (const val of Object.values(node)) {
        if (val && typeof val === 'object') extractTavernHelperScripts(val, out);
    }
    return out;
}

export async function scanHeavyCulprits(rawStPath, userHandle = 'default-user') {
    const startMs = Date.now();
    let ws;
    try {
        ws = resolveStWorkspace(rawStPath, userHandle, { requireServerJs: false });
    } catch (err) {
        return { ok: false, error: err.message };
    }
    const { stPath, dataRootAbs: dataRoot, userDir, userHandle: safeHandle } = ws;
    if (!fs.existsSync(userDir)) {
        return { ok: false, error: `Không tìm thấy hồ sơ người dùng: ${userDir}` };
    }

    const culprits = [];
    const settingsPath = path.join(userDir, 'settings.json');
    let settingsSizeMB = 0;
    const extSubtreeTop = [];
    const thScriptsTop = [];
    const disabledSet = new Set();
    let hasProfiler = false;
    let hasColorizer = false;
    let hasChatu8 = false;

    if (fs.existsSync(settingsPath)) {
        try {
            const st = fs.statSync(settingsPath);
            settingsSizeMB = +(st.size / MB).toFixed(2);
            const parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
            const ext = parsed?.extension_settings || {};
            const disabled = Array.isArray(ext.disabledExtensions) ? ext.disabledExtensions : [];
            for (const d of disabled) disabledSet.add(String(d));

            for (const [k, v] of Object.entries(ext)) {
                try {
                    const bytes = Buffer.byteLength(JSON.stringify(v) || '', 'utf8');
                    extSubtreeTop.push({ key: k, bytes, mb: +(bytes / MB).toFixed(2) });
                } catch {}
            }
            extSubtreeTop.sort((a, b) => b.bytes - a.bytes);

            if (ext.tavern_helper) {
                const scripts = extractTavernHelperScripts(ext.tavern_helper, []);
                scripts.sort((a, b) => b.bytes - a.bytes);
                thScriptsTop.push(...scripts.slice(0, 5));
            }
        } catch {}
    }

    const tpDir = path.join(stPath, 'public', 'scripts', 'extensions', 'third-party');
    const localTpDir = path.join(userDir, 'extensions');
    const hasThirdParty = (name) => fs.existsSync(path.join(tpDir, name)) || fs.existsSync(path.join(localTpDir, name));

    hasProfiler = hasThirdParty('ST-Pipeline-Profiler') && !disabledSet.has('third-party/ST-Pipeline-Profiler');
    hasColorizer = hasThirdParty('SillyTavern-Dialogue-Colorizer-Plus') && !disabledSet.has('third-party/SillyTavern-Dialogue-Colorizer-Plus');
    hasChatu8 = hasThirdParty('st-chatu8') && !disabledSet.has('third-party/st-chatu8');

    const worlds = measureDirJsonStats(path.join(userDir, 'worlds'), 5);
    const presets = measureDirJsonStats(path.join(userDir, 'OpenAI Settings'), 3);
    const foreignMeta = await scanForeignChatMetadata(stPath, safeHandle, { minFileBytes: 5 * MB });

    if (settingsSizeMB >= 10) {
        culprits.push({
            severity: settingsSizeMB >= 20 ? 'high' : 'medium',
            category: 'Settings',
            name: 'settings.json',
            metric: `${settingsSizeMB} MB`,
            detail: `Top nặng nhất: ${extSubtreeTop.slice(0, 3).map((x) => `${x.key} (${x.mb} MB)`).join(', ')}`,
            recommendation: 'Đã có S4 + A1-v9 Delta-Patch tách mảnh JSON & shadow blobs.',
        });
    }

    if (foreignMeta.ok && (foreignMeta.affectedFiles?.length || 0) > 0) {
        culprits.push({
            severity: 'high',
            category: 'Save Bloat (TMN)',
            name: `${foreignMeta.affectedFiles.length} file chat nhiễm khóa ngoại lai`,
            metric: `${foreignMeta.totalForeignMB} MB thừa`,
            detail: `Nặng nhất: ${foreignMeta.affectedFiles[0].fileName} (${foreignMeta.affectedFiles[0].foreignMB} MB / ${foreignMeta.affectedFiles[0].foreignPct}%)`,
            recommendation: 'Dùng nút Quét & Dọn Khóa Ngoại Lai (B7) ở trên và bật S1-v9 Firewall.',
        });
    }

    for (const sc of thScriptsTop) {
        if (!sc.enabled || sc.kb < 120) continue;
        culprits.push({
            severity: sc.mb >= 1 ? 'high' : 'medium',
            category: 'TavernHelper Script',
            name: sc.name,
            metric: sc.mb >= 1 ? `${sc.mb} MB` : `${sc.kb} KB`,
            detail: 'Nạp qua iframe TH-script--* mỗi lần mở trang.',
            recommendation: 'S3-v9 tự động giãn nạp theo từng khung hình (không chặn #chat đầu).',
        });
    }

    if (hasProfiler) {
        culprits.push({
            severity: 'high',
            category: 'Extension CPU',
            name: 'ST-Pipeline-Profiler',
            metric: '~133–227 ms CPU nền',
            detail: 'Bọc toàn bộ JSON.stringify / JSON.parse / EventEmitter.',
            recommendation: 'Tắt trong danh sách Extensions khi không debug (dùng Native Perf HUD trong ST-SpeedBoost thay thế).',
        });
    }

    if (hasChatu8) {
        culprits.push({
            severity: 'medium',
            category: 'Extension DOM',
            name: 'st-chatu8 (#ch-settings-modal)',
            metric: '~15,800–16,200 DOM nodes',
            detail: 'Bảng cài đặt lớn gắn sẵn trên DOM lúc khởi động.',
            recommendation: 'A3-v9 tự động cất ngoài DOM khi đóng và gắn lại tức thì khi mở.',
        });
    }

    if (hasColorizer) {
        culprits.push({
            severity: 'low',
            category: 'Extension Boot',
            name: 'Dialogue-Colorizer-Plus (Vibrant)',
            metric: '~174–327 ms Cold Boot',
            detail: 'Phân tích màu avatar qua canvas getImageData lúc mở trang.',
            recommendation: 'S3-v9 lưu cache màu vào localStorage (~1.5 ms từ lần mở thứ 2).',
        });
    }

    if (worlds.top.length > 0 && worlds.top[0].mb >= 5) {
        culprits.push({
            severity: worlds.top[0].mb >= 10 ? 'high' : 'medium',
            category: 'Worldbook',
            name: `${worlds.top[0].name} (${worlds.count} sách / ${worlds.totalMB} MB)`,
            metric: `${worlds.top[0].mb} MB`,
            detail: 'Worldbook lớn tốn băng thông & UI render nếu mở tất cả mục.',
            recommendation: 'S1 Aho-Corasick + S4-v9 phân trang từ Server (khuyên để 25 mục/trang).',
        });
    }

    return {
        ok: true,
        durationMs: Date.now() - startMs,
        userHandle: safeHandle,
        summary: {
            settingsSizeMB,
            worldbookCount: worlds.count,
            worldbookTotalMB: worlds.totalMB,
            presetCount: presets.count,
            presetTotalMB: presets.totalMB,
            foreignTmnFiles: foreignMeta.affectedFiles?.length || 0,
            foreignTmnMB: foreignMeta.totalForeignMB || 0,
            hasProfiler,
            hasChatu8,
            hasColorizer,
        },
        extSubtreeTop: extSubtreeTop.slice(0, 6),
        thScriptsTop,
        topWorldbooks: worlds.top,
        culprits,
    };
}

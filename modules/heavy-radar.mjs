// @ts-check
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

function extractTavernHelperScripts(node, out = [], folderName = '') {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) {
        for (const item of node) {
            if (!item || typeof item !== 'object') continue;
            if (typeof item.content === 'string' && typeof item.name === 'string') {
                const bytes = Buffer.byteLength(item.content, 'utf8');
                const itemFolder = typeof item.folder === 'string' ? item.folder : folderName;
                out.push({
                    name: item.name,
                    folderName: itemFolder,
                    enabled: item.enabled !== false,
                    bytes,
                    kb: +(bytes / KB).toFixed(1),
                    mb: +(bytes / MB).toFixed(2),
                    isConsoleLeaker: isDangerousConsoleInterceptor(item.name, item.content),
                });
            } else if (item.type === 'folder' || Array.isArray(item.scripts) || Array.isArray(item.value)) {
                const nextFolder = typeof item.name === 'string' ? item.name : folderName;
                if (Array.isArray(item.scripts)) extractTavernHelperScripts(item.scripts, out, nextFolder);
                if (Array.isArray(item.value)) extractTavernHelperScripts(item.value, out, nextFolder);
            }
        }
        return out;
    }
    for (const [k, val] of Object.entries(node)) {
        if (!val || typeof val !== 'object') continue;
        const nextFolder = (val.type === 'folder' && typeof val.name === 'string')
            ? val.name
            : (k !== 'scripts' && k !== 'script' && k !== 'trees' && k !== 'value' ? k : folderName);
        extractTavernHelperScripts(val, out, nextFolder);
    }
    return out;
}

function isDangerousConsoleInterceptor(name, content) {
    if (typeof content !== 'string' || !content) return false;
    if (content.includes('__ST_CONSOLE_LOG_GUARD__') || content.includes('_stChatu8LogFix')) return false;
    if (/app\s*terminal\s*debug/i.test(String(name || '')) || /DebugData\.consoleLogs/.test(content)) return true;
    const overridesConsoleLog = /\b(?:window\.(?:parent|top)\.)?console\.log\s*=/.test(content);
    if (!overridesConsoleLog) return false;
    return /\.join\(|\.toLowerCase\(|consoleLogs\.push|debugLogs\.push/.test(content);
}

function normalizeMatchToken(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function readExtManifestVersion(dirs, name) {
    for (const base of dirs) {
        const mf = path.join(base, name, 'manifest.json');
        if (!fs.existsSync(mf)) continue;
        try {
            const parsed = JSON.parse(fs.readFileSync(mf, 'utf8'));
            if (parsed?.version) return String(parsed.version);
        } catch {}
    }
    return '';
}

function hasChatu8WorldBookDump(dirs, name) {
    for (const base of dirs) {
        const idx = path.join(base, name, 'index.js');
        if (!fs.existsSync(idx)) continue;
        try {
            const st = fs.statSync(idx);
            if (st.size > 10 * MB) continue;
            const src = fs.readFileSync(idx, 'utf8');
            if (src.includes('Processed globalLore and charLore entries') && src.includes('JSON.stringify')) {
                return true;
            }
        } catch {}
    }
    return false;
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
    const allThScripts = [];
    const thScriptsTop = [];
    const disabledSet = new Set();
    let hasProfiler = false;
    let hasColorizer = false;
    let hasChatu8 = false;
    let hasChatu8Break = false;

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
                allThScripts.push(...scripts);
                thScriptsTop.push(...scripts.slice(0, 5).map(({ isConsoleLeaker: _omit, ...rest }) => rest));
            }
        } catch {}
    }

    const tpDir = path.join(stPath, 'public', 'scripts', 'extensions', 'third-party');
    const localTpDir = path.join(userDir, 'extensions');
    const extDirs = [tpDir, localTpDir];
    const hasThirdParty = (name) => fs.existsSync(path.join(tpDir, name)) || fs.existsSync(path.join(localTpDir, name));
    const isExtEnabled = (name) => hasThirdParty(name) && !disabledSet.has(`third-party/${name}`) && !disabledSet.has(name);

    hasProfiler = isExtEnabled('ST-Pipeline-Profiler');
    hasColorizer = isExtEnabled('SillyTavern-Dialogue-Colorizer-Plus');
    hasChatu8 = isExtEnabled('st-chatu8');
    hasChatu8Break = isExtEnabled('st-chatu8-BREAK');
    const hasKaizExt = isExtEnabled('kaiz-collection');

    const consoleLeakScripts = allThScripts.filter((sc) => sc.enabled && sc.isConsoleLeaker);
    const disabledHeavyScripts = allThScripts.filter((sc) => !sc.enabled && sc.bytes >= MB);

    const enabledFolders = new Map();
    for (const sc of allThScripts) {
        if (!sc.enabled || !sc.folderName) continue;
        enabledFolders.set(sc.folderName, (enabledFolders.get(sc.folderName) || 0) + 1);
    }

    const installedExtNames = new Set();
    for (const dir of extDirs) {
        if (!fs.existsSync(dir)) continue;
        try {
            for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
                if (ent.isDirectory() && isExtEnabled(ent.name)) installedExtNames.add(ent.name);
            }
        } catch {}
    }
    const duplicateExtFolders = [];
    for (const [folderName, count] of enabledFolders.entries()) {
        if (count < 2) continue;
        const normFolder = normalizeMatchToken(folderName);
        if (hasKaizExt && normFolder.includes('kaiz')) {
            duplicateExtFolders.push({ extName: 'kaiz-collection', folderName, count });
            continue;
        }
        for (const extName of installedExtNames) {
            const normExt = normalizeMatchToken(extName);
            if (normExt.length >= 6 && normFolder.includes(normExt)) {
                duplicateExtFolders.push({ extName, folderName, count });
                break;
            }
        }
    }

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

    if (hasChatu8Break) {
        const breakVer = readExtManifestVersion(extDirs, 'st-chatu8-BREAK');
        const newerVer = hasThirdParty('st-chatu8') ? readExtManifestVersion(extDirs, 'st-chatu8') : '';
        const dumpsWorldBook = hasChatu8WorldBookDump(extDirs, 'st-chatu8-BREAK');
        culprits.push({
            severity: 'high',
            category: 'OOM Risk (Extension)',
            name: `st-chatu8-BREAK${breakVer ? ` (v${breakVer})` : ''}`,
            metric: dumpsWorldBook ? 'JSON.stringify WorldBook -> console.log' : 'Bản cũ có nguy cơ rò rỉ RAM',
            detail: dumpsWorldBook
                ? 'Bản st-chatu8-BREAK in nguyên Worldbook qua JSON.stringify(data) vào console.log (9–18 MB mỗi lượt nạp), rất dễ làm sập trần 4 GB tab Edge/Chrome.'
                : 'Đang bật nhánh st-chatu8-BREAK cũ trong khi bản mới đã vá lỗi rò rỉ log.',
            recommendation: newerVer
                ? `Vào Extensions → Manage Extensions: tắt st-chatu8-BREAK và bật st-chatu8 (v${newerVer}) có sẵn.`
                : 'Tắt st-chatu8-BREAK hoặc cập nhật lên st-chatu8 bản mới; đồng thời giữ bật 🛡️ Chặn console.log trong ST-SpeedBoost.',
        });
    }

    for (const sc of consoleLeakScripts.slice(0, 5)) {
        culprits.push({
            severity: 'high',
            category: 'Console Leak Script',
            name: sc.name,
            metric: sc.mb >= 1 ? `${sc.mb} MB` : `${sc.kb} KB`,
            detail: 'Script đánh chặn console.log và giữ/nhân bản chuỗi lớn trong RAM (có thể khóa 2–3 GB gây lỗi Out of Memory trên tab trình duyệt).',
            recommendation: 'Tắt script này trong TavernHelper khi không cần debug; đồng thời giữ bật 🛡️ Chặn console.log trong ST-SpeedBoost.',
        });
    }

    for (const dup of duplicateExtFolders) {
        culprits.push({
            severity: 'high',
            category: 'Duplicate Extension/Script',
            name: `${dup.extName} ↔ ${dup.folderName}`,
            metric: `${dup.count} script trùng`,
            detail: `Đang bật song song extension "${dup.extName}" và thư mục Global Script "${dup.folderName}" trong TavernHelper — gây dư thừa iframe và nhân đôi bộ chặn console.log.`,
            recommendation: `Tắt thư mục Global Script "${dup.folderName}" trong TavernHelper (giữ lại extension "${dup.extName}") để giảm mạnh RAM/iframe.`,
        });
    }

    for (const sc of disabledHeavyScripts.slice(0, 5)) {
        culprits.push({
            severity: 'medium',
            category: 'Disabled Heavy Script',
            name: sc.name,
            metric: `${sc.mb} MB (đang tắt)`,
            detail: 'Script TavernHelper đã tắt nhưng vẫn nằm trong settings.json, làm tăng dung lượng mỗi lần đọc/lưu cài đặt.',
            recommendation: 'Nếu không còn dùng nữa, hãy sao lưu rồi xóa khỏi TavernHelper để làm nhẹ settings.json (tool không tự xóa).',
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
            hasChatu8Break,
            hasColorizer,
            consoleLeakScripts: consoleLeakScripts.length,
            duplicateExtFolders: duplicateExtFolders.length,
            disabledHeavyScripts: disabledHeavyScripts.length,
        },
        extSubtreeTop: extSubtreeTop.slice(0, 6),
        thScriptsTop,
        topWorldbooks: worlds.top,
        culprits,
    };
}

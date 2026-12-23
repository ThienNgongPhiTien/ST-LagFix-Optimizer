// @ts-check
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isAndroidEnv } from './system-info.mjs';
import { writeFileAtomic } from './patch-primitives.mjs';
import { resolveStWorkspace } from './st-workspace.mjs';

const ALLOWED_BROWSER_EXES = new Set([
    'chrome.exe',
    'msedge.exe',
    'brave.exe',
    'opera.exe',
    'vivaldi.exe',
    'firefox.exe',
    'chromium.exe',
    'arc.exe',
    'thorium.exe',
    'waterfox.exe',
    'librewolf.exe',
    'zen.exe',
]);

const execFileAsync = promisify(execFile);

const WIN_GPU_PREF_KEY = 'HKCU\\Software\\Microsoft\\DirectX\\UserGpuPreferences';
const BACKUP_DIR_NAME = '_st_optimizer_browser_backups';
const BACKUP_FILE_NAME = 'gpu-prefs-backups.json';

const ALLOWED_LAUNCHER_FLAGS = [
    '--disable-features=SkiaGraphite',
    '--disable-smooth-scrolling',
    '--disable-background-timer-throttling',
];

const DISCRETE_GPU_RE = /(?:NVIDIA|GeForce\s+(?:RTX|GTX|GT|MX|Quadro)|Radeon\s+(?:RX|PRO|R9|R7|R5|HD\s*[6-8]\d{3}|Vega)|Intel\(R\)\s*Arc\b)/i;
const INTEGRATED_GPU_RE = /(?:Intel\(R\)\s*(?:HD|UHD|Iris)|AMD\s+Radeon\(TM\)\s+Graphics|Radeon\s+Vega\s+\d+\s+Graphics|Apple\s+M\d)/i;
const SOFTWARE_RENDERER_RE = /(?:SwiftShader|Software\s+Render|llvmpipe|Microsoft\s+Basic\s+Render|WARP|Disabled\s+in\s+browser|WebGL\s+DISABLED)/i;

async function defaultRegRunner(args, timeoutMs = 4000) {
    const { stdout, stderr } = await execFileAsync('reg.exe', args, {
        encoding: 'utf8',
        timeout: timeoutMs,
        windowsHide: true,
    });
    return { stdout: stdout || '', stderr: stderr || '' };
}

/**
 * Merges a DirectX GpuPreference=<n> setting into an existing REG_SZ value while preserving
 * all unrelated tokens such as AppStatus=4096;.
 */
export function mergeGpuPreferenceValue(existingValue, preference = 2) {
    const prefNum = Number(preference);
    const cleanPref = Number.isFinite(prefNum) ? Math.max(0, Math.min(2, Math.round(prefNum))) : 2;
    const raw = existingValue == null ? '' : String(existingValue).trim();
    const parts = raw.split(';').map(s => s.trim()).filter(Boolean);
    const preserved = [];
    let replaced = false;
    for (const token of parts) {
        if (/^GpuPreference\s*=/i.test(token)) {
            if (!replaced) {
                preserved.push(`GpuPreference=${cleanPref}`);
                replaced = true;
            }
        } else {
            preserved.push(token);
        }
    }
    if (!replaced) preserved.unshift(`GpuPreference=${cleanPref}`);
    return `${preserved.join(';')};`;
}

/**
 * Parses output of `reg query HKCU\...\UserGpuPreferences`.
 */
export function parseRegistryGpuPreferencesOutput(stdout) {
    const map = {};
    const lines = String(stdout || '').split(/\r?\n/);
    for (const line of lines) {
        const m = line.match(/^\s*(.+?)\s{2,}REG_SZ\s{2,}(.+?)\s*$/i);
        if (!m) continue;
        const exe = m[1].trim();
        const val = m[2].trim();
        const gp = val.match(/GpuPreference\s*=\s*(\d+)/i);
        map[exe.toLowerCase()] = {
            exePath: exe,
            rawValue: val,
            gpuPreference: gp ? Number(gp[1]) : null,
        };
    }
    return map;
}

function readAllowlistedJsonFile(filePath, extractor) {
    if (!filePath || !fs.existsSync(filePath)) {
        return { exists: false, data: null, lockedByBrowser: false };
    }
    try {
        const raw = fs.readFileSync(filePath, 'utf8');
        const parsed = JSON.parse(raw);
        return { exists: true, data: extractor(parsed), lockedByBrowser: false };
    } catch (err) {
        const code = err?.code || '';
        const locked = code === 'EACCES' || code === 'EBUSY' || code === 'EPERM';
        return { exists: true, data: null, lockedByBrowser: locked, error: code || err?.message };
    }
}

function extractLocalStateAllowlisted(json) {
    if (!json || typeof json !== 'object') return null;
    const hwa = json.hardware_acceleration_mode;
    return {
        hardwareAccelerationEnabled: typeof hwa?.enabled === 'boolean' ? hwa.enabled : null,
        backgroundModeEnabled: typeof json.background_mode?.enabled === 'boolean' ? json.background_mode.enabled : null,
        enabledLabsExperiments: Array.isArray(json.browser?.enabled_labs_experiments)
            ? json.browser.enabled_labs_experiments.slice(0, 40).map(String)
            : [],
    };
}

function extractPreferencesAllowlisted(json) {
    if (!json || typeof json !== 'object') return null;
    const perf = json.performance_tuning || {};
    const edgeSleeping = json.edge?.sleeping_tabs || json.sleeping_tabs || null;
    const edgeEff = perf.efficiency_mode ?? json.edge?.efficiency_mode ?? null;
    return {
        sleepingTabsEnabled: typeof edgeSleeping?.enabled === 'boolean' ? edgeSleeping.enabled : null,
        sleepingTabsThresholdSec: typeof edgeSleeping?.threshold === 'number' ? edgeSleeping.threshold : null,
        efficiencyMode: edgeEff,
        highEfficiencyModeState: perf.high_efficiency_mode?.state ?? null,
        batterySaverModeState: perf.battery_saver_mode?.state ?? null,
    };
}

function loadBackupHistory(appRootDir) {
    if (!appRootDir) return [];
    const fp = path.join(appRootDir, BACKUP_DIR_NAME, BACKUP_FILE_NAME);
    if (!fs.existsSync(fp)) return [];
    try {
        const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function saveBackupHistory(appRootDir, records) {
    const dir = path.join(appRootDir, BACKUP_DIR_NAME);
    fs.mkdirSync(dir, { recursive: true });
    const fp = path.join(dir, BACKUP_FILE_NAME);
    writeFileAtomic(fp, JSON.stringify(records, null, 2));
    return fp;
}

function getWindowsBrowserDefinitions() {
    const localApp = process.env.LOCALAPPDATA || '';
    const prog = process.env.ProgramFiles || 'C:\\Program Files';
    const prog86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    return [
        {
            id: 'chrome',
            name: 'Google Chrome',
            chromium: true,
            exes: [
                path.join(prog, 'Google', 'Chrome', 'Application', 'chrome.exe'),
                path.join(prog86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
                path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe'),
            ],
            userDataDir: path.join(localApp, 'Google', 'Chrome', 'User Data'),
        },
        {
            id: 'edge',
            name: 'Microsoft Edge',
            chromium: true,
            exes: [
                path.join(prog86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
                path.join(prog, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
            ],
            userDataDir: path.join(localApp, 'Microsoft', 'Edge', 'User Data'),
        },
        {
            id: 'brave',
            name: 'Brave',
            chromium: true,
            exes: [
                path.join(prog, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
                path.join(localApp, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
            ],
            userDataDir: path.join(localApp, 'BraveSoftware', 'Brave-Browser', 'User Data'),
        },
        {
            id: 'coccoc',
            name: 'Cốc Cốc',
            chromium: true,
            exes: [
                path.join(localApp, 'CocCoc', 'Browser', 'Application', 'browser.exe'),
                path.join(prog, 'CocCoc', 'Browser', 'Application', 'browser.exe'),
            ],
            userDataDir: path.join(localApp, 'CocCoc', 'Browser', 'User Data'),
        },
        {
            id: 'opera',
            name: 'Opera',
            chromium: true,
            exes: [
                path.join(localApp, 'Programs', 'Opera', 'opera.exe'),
                path.join(localApp, 'Programs', 'Opera GX', 'opera.exe'),
            ],
            userDataDir: null,
        },
        {
            id: 'firefox',
            name: 'Mozilla Firefox',
            chromium: false,
            exes: [
                path.join(prog, 'Mozilla Firefox', 'firefox.exe'),
                path.join(prog86, 'Mozilla Firefox', 'firefox.exe'),
            ],
            userDataDir: null,
        },
    ];
}

function getMacBrowserDefinitions() {
    const home = os.homedir();
    return [
        {
            id: 'chrome',
            name: 'Google Chrome',
            chromium: true,
            exes: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
            userDataDir: path.join(home, 'Library', 'Application Support', 'Google', 'Chrome'),
        },
        {
            id: 'edge',
            name: 'Microsoft Edge',
            chromium: true,
            exes: ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
            userDataDir: path.join(home, 'Library', 'Application Support', 'Microsoft Edge'),
        },
        {
            id: 'brave',
            name: 'Brave',
            chromium: true,
            exes: ['/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'],
            userDataDir: path.join(home, 'Library', 'Application Support', 'BraveSoftware', 'Brave-Browser'),
        },
        {
            id: 'arc',
            name: 'Arc',
            chromium: true,
            exes: ['/Applications/Arc.app/Contents/MacOS/Arc'],
            userDataDir: path.join(home, 'Library', 'Application Support', 'Arc', 'User Data'),
        },
        {
            id: 'safari',
            name: 'Safari',
            chromium: false,
            exes: ['/Applications/Safari.app/Contents/MacOS/Safari'],
            userDataDir: null,
        },
        {
            id: 'firefox',
            name: 'Mozilla Firefox',
            chromium: false,
            exes: ['/Applications/Firefox.app/Contents/MacOS/firefox'],
            userDataDir: null,
        },
    ];
}

function getLinuxBrowserDefinitions() {
    const home = os.homedir();
    const configRoot = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
    return [
        {
            id: 'chrome',
            name: 'Google Chrome',
            chromium: true,
            exes: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'],
            userDataDir: path.join(configRoot, 'google-chrome'),
        },
        {
            id: 'chromium',
            name: 'Chromium',
            chromium: true,
            exes: ['/usr/bin/chromium', '/usr/bin/chromium-browser'],
            userDataDir: path.join(configRoot, 'chromium'),
        },
        {
            id: 'edge',
            name: 'Microsoft Edge',
            chromium: true,
            exes: ['/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable'],
            userDataDir: path.join(configRoot, 'microsoft-edge'),
        },
        {
            id: 'brave',
            name: 'Brave',
            chromium: true,
            exes: ['/usr/bin/brave-browser', '/usr/bin/brave'],
            userDataDir: path.join(configRoot, 'BraveSoftware', 'Brave-Browser'),
        },
        {
            id: 'firefox',
            name: 'Mozilla Firefox',
            chromium: false,
            exes: ['/usr/bin/firefox'],
            userDataDir: null,
        },
    ];
}

/**
 * Performs a read-only OS-level browser & GPU configuration audit (Windows, macOS, Linux, Android).
 * Only reads explicitly allowlisted GPU/performance settings; never accesses personal browser data.
 */
export async function auditBrowserEnvironment(sysInfo = {}, appRootDir = '', deps = {}) {
    const isAndroid = Boolean(sysInfo.isAndroid || isAndroidEnv());
    const platform = isAndroid ? 'android' : (sysInfo.platform || process.platform);
    const regRunner = deps.regRunner || defaultRegRunner;
    const existsSync = deps.existsSync || fs.existsSync;

    if (platform === 'android') {
        return {
            ok: true,
            platform: 'android',
            registrySupported: false,
            browsers: [],
            backups: [],
            notes: [
                'Trên Android không sử dụng Windows Registry hay đọc trực tiếp cấu hình nội bộ của app trình duyệt (Chrome/Edge/Kiwi/Firefox Mobile).',
                'Kiểm tra WebGL Renderer, giới hạn RAM tab và FPS thực tế ngay trong thẻ Live Probe phía trên.',
            ],
        };
    }

    let registryMap = {};
    let registryReadable = false;
    if (platform === 'win32') {
        try {
            const { stdout } = await regRunner(['query', WIN_GPU_PREF_KEY]);
            registryMap = parseRegistryGpuPreferencesOutput(stdout);
            registryReadable = true;
        } catch {
            registryMap = {};
            registryReadable = false;
        }
    }

    const defs = platform === 'darwin'
        ? getMacBrowserDefinitions()
        : (platform === 'win32' ? getWindowsBrowserDefinitions() : getLinuxBrowserDefinitions());
    const browsers = [];
    for (const def of defs) {
        const exePath = def.exes.find(p => existsSync(p));
        if (!exePath) continue;

        let localState = null;
        let preferences = null;
        if (def.userDataDir) {
            localState = readAllowlistedJsonFile(path.join(def.userDataDir, 'Local State'), extractLocalStateAllowlisted);
            preferences = readAllowlistedJsonFile(path.join(def.userDataDir, 'Default', 'Preferences'), extractPreferencesAllowlisted);
        }

        const regEntry = platform === 'win32' ? (registryMap[exePath.toLowerCase()] || null) : null;
        browsers.push({
            id: def.id,
            name: def.name,
            chromium: def.chromium,
            exePath,
            gpuPreference: regEntry ? regEntry.gpuPreference : null,
            gpuPreferenceRaw: regEntry ? regEntry.rawValue : null,
            hardwareAccelerationEnabled: localState?.data?.hardwareAccelerationEnabled ?? null,
            enabledLabsExperiments: localState?.data?.enabledLabsExperiments ?? [],
            sleepingTabsEnabled: preferences?.data?.sleepingTabsEnabled ?? null,
            efficiencyMode: preferences?.data?.efficiencyMode ?? null,
            highEfficiencyModeState: preferences?.data?.highEfficiencyModeState ?? null,
            lockedByBrowser: Boolean(localState?.lockedByBrowser || preferences?.lockedByBrowser),
        });
    }

    const backups = appRootDir ? loadBackupHistory(appRootDir) : [];
    return {
        ok: true,
        platform,
        registrySupported: platform === 'win32',
        registryReadable,
        browsers,
        backups,
        notes: platform === 'darwin'
            ? ['Trên macOS ưu tiên kiểm tra tăng tốc Metal/ANGLE qua WebGL Live Probe và hỗ trợ tạo Mo-ST-Web-Muot.command.']
            : (platform === 'linux'
                ? ['Trên Linux không sử dụng Windows Registry; ưu tiên kiểm tra WebGL/Vulkan qua Live Probe và hỗ trợ tạo Mo-ST-Web-Muot.sh.']
                : []),
    };
}

/**
 * Classifies browser + WebGL GPU compatibility against detected physical hardware.
 */
export function classifyBrowserCompatibility(input = {}) {
    const {
        browserName = 'Unknown Browser',
        osPlatform = 'win32',
        physicalGpus = [],
        webglVendor = '',
        webglRenderer = '',
        webglAvailable = true,
        heapLimitMB = null,
        bitness = null,
        userAgent = '',
        auditData = null,
    } = input || {};

    const rendererStr = String(webglRenderer || '');
    const vendorStr = String(webglVendor || '');
    const gpuList = Array.isArray(physicalGpus) ? physicalGpus : [];

    const discretePhysical = gpuList.filter(g => DISCRETE_GPU_RE.test(String(g?.name || g || '')));
    const integratedPhysical = gpuList.filter(g => INTEGRATED_GPU_RE.test(String(g?.name || g || '')));

    let gpuMode = 'unknown';
    if (!webglAvailable || SOFTWARE_RENDERER_RE.test(rendererStr)) {
        gpuMode = 'software';
    } else if (DISCRETE_GPU_RE.test(rendererStr) || /NVIDIA|AMD/i.test(vendorStr) && !INTEGRATED_GPU_RE.test(rendererStr)) {
        gpuMode = 'discrete';
    } else if (INTEGRATED_GPU_RE.test(rendererStr)) {
        gpuMode = 'integrated';
    } else if (osPlatform === 'darwin' && /Apple\s+M\d|Metal/i.test(rendererStr)) {
        gpuMode = 'integrated';
    }

    let bitnessEstimate = 'Không xác định';
    const is64Ua = /(?:Win64|x64|WOW64|x86_64|amd64|arm64|aarch64|Macintosh)/i.test(String(userAgent || ''));
    if (bitness === '64' || (is64Ua && (heapLimitMB === null || heapLimitMB >= 2000))) {
        bitnessEstimate = '64-bit (đa tín hiệu)';
    } else if (bitness === '32' && (heapLimitMB !== null && heapLimitMB <= 1500)) {
        bitnessEstimate = 'Có dấu hiệu giới hạn 32-bit / RAM tab thấp';
    } else if (heapLimitMB !== null) {
        bitnessEstimate = `Ước tính từ đa tín hiệu (heap limit ${heapLimitMB} MB)`;
    }

    const findings = [];

    if (!webglAvailable || gpuMode === 'software') {
        findings.push({
            severity: 'critical',
            code: 'SOFTWARE_RENDERING',
            title: 'Trình duyệt đang dựng hình bằng CPU (Software Rendering / WebGL tắt)',
            evidence: webglAvailable ? `WebGL Renderer: ${rendererStr || 'Unknown'}` : 'Không khởi tạo được ngữ cảnh WebGL',
            explanation: 'Khi không có tăng tốc phần cứng GPU, toàn bộ cuộn trang, hiệu ứng CSS và dựng bảng trạng thái SillyTavern bị đẩy sang CPU, gây giật khựng nặng.',
            actionHint: 'Bật lại Hardware Acceleration trong Cài đặt Hệ thống của trình duyệt, kiểm tra driver GPU hoặc ép chạy GPU rời (nếu có).',
        });
    }

    if (discretePhysical.length > 0 && gpuMode === 'integrated') {
        findings.push({
            severity: 'warning',
            code: 'DISCRETE_GPU_UNUSED',
            title: 'Máy có GPU rời nhưng trình duyệt đang dùng GPU tích hợp',
            evidence: `GPU rời trên máy: ${discretePhysical.map(g => g.name || g).join(', ')} | Trình duyệt đang dùng: ${rendererStr}`,
            explanation: 'Windows hoặc cấu hình đồ họa mặc định đang đẩy trình duyệt sang GPU tích hợp yếu hơn thay vì GPU rời.',
            actionHint: 'Dùng nút "⚡ Ép trình duyệt chạy GPU rời (High Performance)" bên dưới (chỉ chỉnh riêng file chạy trình duyệt, có backup hoàn tác) rồi khởi động lại trình duyệt.',
        });
    }

    if (auditData && auditData.hardwareAccelerationEnabled === false) {
        findings.push({
            severity: 'warning',
            code: 'HWA_DISABLED_PREF',
            title: 'Cấu hình trình duyệt đang TẮT tăng tốc phần cứng (Hardware Acceleration)',
            evidence: 'Local State: hardware_acceleration_mode.enabled = false',
            explanation: 'Trình duyệt bị tắt GPU compositing/rasterization trong cài đặt hệ thống.',
            actionHint: 'Mở chrome://settings/system hoặc edge://settings/system để bật lại và khởi động lại trình duyệt.',
        });
    }

    if (auditData && (auditData.sleepingTabsEnabled === true || auditData.efficiencyMode === true || Number(auditData.efficiencyMode) > 0 || Number(auditData.highEfficiencyModeState) > 0)) {
        findings.push({
            severity: 'warning',
            code: 'EFFICIENCY_OR_SLEEPING_TABS',
            title: 'Memory Saver / Efficiency Mode / Sleeping Tabs có thể reset hoặc bóp tab nền',
            evidence: `sleepingTabs=${auditData.sleepingTabsEnabled}, efficiencyMode=${auditData.efficiencyMode}, chromeMemorySaver=${auditData.highEfficiencyModeState ?? 'n/a'}`,
            explanation: 'Chế độ tiết kiệm RAM/điện của Chrome/Edge có thể làm tụt timer nền hoặc tự tải lại (discard/reset) tab SillyTavern khi bạn chuyển sang tab khác; khi RAM máy căng, Chrome vẫn có thể xả tab ngay cả khi đã thêm ngoại lệ nếu ghi sai định dạng.',
            actionHint: 'Trong chrome://settings/performance → mục "Always keep these sites active", hãy nhập đúng host kèm cổng như "127.0.0.1:8000" (hoặc "localhost:8000", KHÔNG ghi http://). Nếu vẫn bị reset, mở chrome://discards và bỏ tích Auto Discardable cho tab SillyTavern.',
        });
    }

    const pascalOrOlderNvidia = /GTX\s*(?:9\d{2}|10\d{2}|16\d{2})/i.test(rendererStr) || /GTX\s*(?:9\d{2}|10\d{2}|16\d{2})/i.test(discretePhysical.map(g => g.name || g).join(' '));
    const isEdgeOrChrome = /Edge|Chrome|Chromium|Brave|Cốc Cốc/i.test(browserName);
    if (pascalOrOlderNvidia && isEdgeOrChrome) {
        findings.push({
            severity: 'warning',
            code: 'SKIA_GRAPHITE_NVIDIA_ADVISORY',
            title: 'GPU NVIDIA thế hệ GTX 9xx/10xx/16xx: cân nhắc kiểm tra Skia Graphite',
            evidence: `GPU: ${rendererStr || discretePhysical[0]?.name} | Trình duyệt: ${browserName}`,
            explanation: 'Một số GPU NVIDIA đời Pascal/Maxwell khi chạy Chromium mới bật Skia Graphite D3D11 có thể gặp độ trễ cuộn trên nội dung HTML dài. Hãy dán edge://gpu / chrome://gpu vào mục phân tích bên dưới để xác minh trước khi tắt.',
            actionHint: 'Dán log chrome://gpu hoặc edge://gpu vào công cụ phân tích để kiểm tra mục Skia Graphite và disable_graphite_d3d11_delay_flush.',
        });
    }

    const isWindowsEdge = osPlatform === 'win32' && /Edge/i.test(String(browserName || ''));
    const labsList = Array.isArray(auditData?.enabledLabsExperiments) ? auditData.enabledLabsExperiments.map(String) : [];
    const hasSkiaGraphiteDisabled = labsList.some(f => /skia-graphite@(?:disabled|5|0)/i.test(f));
    const hasAngleD3d11 = labsList.some(f => /use-angle@(?:1|d3d11)/i.test(f));
    if (isWindowsEdge && !(hasSkiaGraphiteDisabled && hasAngleD3d11)) {
        findings.push({
            severity: 'warning',
            code: 'EDGE_SKIA_GRAPHITE_ADVISORY',
            title: 'Microsoft Edge trên Windows: nên tắt Skia Graphite & cố định ANGLE D3D11 để cuộn thẻ nặng mượt hơn',
            evidence: `Trình duyệt: ${browserName} | Flags: Skia Graphite Disabled=${hasSkiaGraphiteDisabled ? 'có' : 'chưa'}, ANGLE D3D11=${hasAngleD3d11 ? 'có' : 'chưa'}`,
            explanation: 'Trên một số phiên bản Microsoft Edge mới, backend Skia Graphite có thể gây khựng tiến trình GPU khi cuộn qua tin nhắn chứa nhiều filter drop-shadow, box-shadow hoặc iframe HTML nặng.',
            actionHint: 'Mở edge://flags → đặt "Choose ANGLE graphics backend" = D3D11 (KHÔNG chọn D3D11 WARP) và "Skia Graphite" = Disabled → bấm Relaunch. Nếu vẫn khựng, bạn có thể bật thêm "Chế độ Lite giảm tải GPU" trong Extensions → ST-SpeedBoost.',
        });
    }

    if (findings.length === 0) {
        findings.push({
            severity: 'info',
            code: 'GPU_HEALTHY',
            title: gpuMode === 'discrete'
                ? 'Trình duyệt đang dùng đúng GPU rời với tăng tốc phần cứng'
                : (gpuMode === 'integrated' && integratedPhysical.length > 0
                    ? 'Trình duyệt đang dùng GPU tích hợp ổn định (không phát hiện GPU rời bị bỏ rơi)'
                    : 'Không phát hiện lỗi tương thích trình duyệt / GPU nghiêm trọng'),
            evidence: `Renderer: ${rendererStr || 'N/A'} | Bit: ${bitnessEstimate}`,
            explanation: 'Tăng tốc phần cứng WebGL hoạt động bình thường.',
            actionHint: 'Nếu vẫn thấy khựng khi cuộn trên trình duyệt, hãy dán thêm log chrome://gpu hoặc edge://gpu vào bảng bên dưới để soi sâu Skia Graphite & Workarounds.',
        });
    }

    const hasCrit = findings.some(f => f.severity === 'critical');
    const hasWarn = findings.some(f => f.severity === 'warning');
    return {
        status: hasCrit ? 'critical' : (hasWarn ? 'warning' : 'ok'),
        gpuMode,
        bitnessEstimate,
        findings,
    };
}

/**
 * @param {Record<string, any>} [probe]
 * @param {Record<string, any>} [sysInfo]
 * @param {Record<string, any> | null} [audit]
 * @returns {Record<string, any>}
 */
export function classifyLiveBrowserProbe(probe = {}, sysInfo = {}, audit = null) {
    const browsers = Array.isArray(audit?.browsers) ? audit.browsers : [];
    const lowerName = String(probe?.browserName || '').toLowerCase();
    const matchedAudit = browsers.find(
        b => (b?.id && lowerName.includes(String(b.id).toLowerCase())) || b?.name === probe?.browserName,
    ) || browsers[0] || null;

    const classification = classifyBrowserCompatibility({
        browserName: probe?.browserName || 'Unknown Browser',
        osPlatform: sysInfo?.isAndroid ? 'android' : (sysInfo?.platform || audit?.platform || 'win32'),
        physicalGpus: sysInfo?.gpus || [],
        webglVendor: probe?.webglVendor || '',
        webglRenderer: probe?.webglRenderer || '',
        webglAvailable: probe?.webglAvailable !== false,
        heapLimitMB: probe?.heapLimitMB ?? null,
        bitness: probe?.bitness ?? null,
        userAgent: probe?.userAgent || '',
        auditData: matchedAudit,
    });

    return {
        ok: true,
        ...classification,
        matchedAudit,
    };
}

/**
 * Analyzes pasted chrome://gpu or edge://gpu plain text report into a structured 6-point report.
 */
export function analyzeGpuLog(rawText = '') {
    const text = String(rawText || '').slice(0, 2 * 1024 * 1024);
    const trimmed = text.trim();
    if (!trimmed) {
        return {
            ok: false,
            error: 'Vui lòng dán nội dung từ trang chrome://gpu hoặc edge://gpu trước.',
            summary: null,
            findings: [],
        };
    }

    const lines = trimmed.split(/\r?\n/);
    const features = {};
    const gpus = [];
    const workarounds = [];
    const problems = [];

    let section = '';
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const clean = line.trim();
        if (!clean) continue;

        if (/^Graphics Feature Status/i.test(clean)) { section = 'features'; continue; }
        if (/^Version Information/i.test(clean)) { section = 'version'; continue; }
        if (/^Driver Information/i.test(clean)) { section = 'driver'; continue; }
        if (/^Driver Bug Workarounds/i.test(clean)) { section = 'workarounds'; continue; }
        if (/^Problems Detected/i.test(clean)) { section = 'problems'; continue; }
        if (/^(?:Compositor Information|Tile Update|Memory|Dawn Info|Log Messages)/i.test(clean)) { section = 'other'; continue; }

        if (section === 'features' && clean.startsWith('*')) {
            const m = clean.match(/^\*\s+([^:]+):\s*(.+)$/);
            if (m) features[m[1].trim()] = m[2].trim();
        } else if (section === 'workarounds' && clean.startsWith('*')) {
            workarounds.push(clean.replace(/^\*\s+/, '').trim());
        } else if (section === 'problems' && clean.startsWith('*')) {
            problems.push(clean.replace(/^\*\s+/, '').trim());
        }

        const gpuMatch = clean.match(/^GPU(\d+)\s*:\s*(.+)$/i);
        if (gpuMatch) {
            const desc = gpuMatch[2].trim();
            gpus.push({ index: Number(gpuMatch[1]), raw: desc, active: /\*ACTIVE\*/i.test(desc) });
        }
    }

    const extractVal = (labelRe) => {
        const l = lines.find(row => labelRe.test(row));
        if (!l) return null;
        const idx = l.indexOf(':');
        return idx >= 0 ? l.slice(idx + 1).trim() : null;
    };

    const chromeVersion = extractVal(/^\s*Chrome version\s*:/i);
    const osVersion = extractVal(/^\s*Operating system\s*:/i);
    const commandLine = extractVal(/^\s*Command Line\s*:/i);
    const skiaBackend = extractVal(/^\s*Skia Backend\s*:/i);
    const glRenderer = extractVal(/^\s*GL_RENDERER\s*:/i);
    const displayType = extractVal(/^\s*Display type\s*:/i);
    const crashRaw = extractVal(/^\s*GPU process crash count\s*:/i);
    const crashCount = crashRaw !== null ? (Number.parseInt(crashRaw, 10) || 0) : null;
    const vulkanRaw = extractVal(/^\s*Driver Vulkan API version\s*:/i);

    const activeGpu = gpus.find(g => g.active) || gpus[0] || null;
    const looksLikeGpuReport = Boolean(
        Object.keys(features).length > 0 || chromeVersion || skiaBackend || glRenderer || gpus.length > 0,
    );

    const findings = [];
    if (!looksLikeGpuReport) {
        findings.push({
            what: 'Không nhận diện được định dạng log chuẩn của chrome://gpu hoặc edge://gpu',
            cause: 'Văn bản dán vào thiếu các mục tiêu chuẩn như Graphics Feature Status, Version Information hoặc Driver Information.',
            severity: 'warning',
            affectsSillyTavern: 'Chưa thể kết luận trạng thái GPU từ đoạn văn bản này.',
            howToFix: 'Mở tab mới, vào đúng chrome://gpu (Chrome) hoặc edge://gpu (Edge), bấm nút "Copy Report to Clipboard" ở góc trên rồi dán toàn bộ vào đây.',
            howToVerify: 'Sau khi dán đủ nội dung, bảng chẩn đoán sẽ hiển thị đầy đủ phiên bản trình duyệt, GPU Active và Skia Backend.',
        });
        return {
            ok: true,
            looksLikeGpuReport: false,
            summary: { chromeVersion, osVersion, skiaBackend, glRenderer, crashCount, activeGpu, gpus, features, workaroundsCount: workarounds.length },
            findings,
        };
    }

    const featureEntries = Object.entries(features);
    const swFeatures = featureEntries.filter(([k, v]) =>
        /(?:Canvas|Compositing|Rasterization|WebGL|Video Decode)/i.test(k) &&
        /(?:Software only|Unavailable|Disabled|Readback)/i.test(v),
    );
    const isSwiftShader = SOFTWARE_RENDERER_RE.test(String(glRenderer || '')) || SOFTWARE_RENDERER_RE.test(String(activeGpu?.raw || ''));

    if (swFeatures.length > 0 || isSwiftShader) {
        findings.push({
            what: `Dựng hình phần mềm (Software Rendering): ${swFeatures.map(([k, v]) => `${k}: ${v}`).join('; ') || glRenderer}`,
            cause: 'Tăng tốc phần cứng bị tắt trong Cài đặt trình duyệt, driver GPU lỗi/bị blocklist, hoặc flag --disable-gpu đang chạy.',
            severity: 'critical',
            affectsSillyTavern: 'Ảnh hưởng trực tiếp RẤT NẶNG: cuộn chat, render bảng trạng thái HTML và iframe card chạy hoàn toàn trên CPU, gây khựng/FPS thấp.',
            howToFix: '1) Vào edge://settings/system hoặc chrome://settings/system bật "Use hardware acceleration". 2) Nếu có GPU rời, bấm nút ép GPU rời. 3) Cập nhật driver NVIDIA/AMD/Intel chính hãng.',
            howToVerify: 'Khởi động lại trình duyệt, mở lại edge://gpu / chrome://gpu và kiểm tra Canvas, Compositing, Rasterization, WebGL đều chuyển sang "Hardware accelerated".',
        });
    }

    if (crashCount !== null && crashCount > 0) {
        findings.push({
            what: `GPU Process từng bị crash ${crashCount} lần (GPU process crash count: ${crashCount})`,
            cause: 'Xung đột driver đồ họa, tràn VRAM/RAM hệ thống hoặc lỗi backend Skia Graphite / ANGLE D3D11.',
            severity: crashCount >= 3 ? 'critical' : 'warning',
            affectsSillyTavern: 'Mỗi lần GPU process crash, màn hình sẽ nháy đen hoặc trình duyệt tự rớt về Software Rendering khiến SillyTavern lag đột ngột.',
            howToFix: 'Cập nhật driver GPU mới hơn, thử tắt Skia Graphite qua shortcut Mo-ST-Web-Muot (--disable-features=SkiaGraphite) và tránh mở quá nhiều tab/iframe nặng cùng lúc.',
            howToVerify: 'Khởi động lại trình duyệt, chơi SillyTavern 10–15 phút rồi kiểm tra lại GPU process crash count = 0.',
        });
    }

    const hasDelayFlushWorkaround = workarounds.includes('disable_graphite_d3d11_delay_flush');
    const graphiteEnabled = /Enabled/i.test(String(features['Skia Graphite'] || '')) || /Graphite/i.test(String(skiaBackend || ''));
    const hasNvidiaActive = /NVIDIA|0x10de/i.test(String(activeGpu?.raw || glRenderer || ''));

    if (hasDelayFlushWorkaround || (graphiteEnabled && hasNvidiaActive)) {
        findings.push({
            what: hasDelayFlushWorkaround
                ? `Phát hiện Driver Workaround "disable_graphite_d3d11_delay_flush" kèm Skia Backend: ${skiaBackend || 'GraphiteDawnD3D11'}`
                : `Đang bật Skia Graphite (${skiaBackend || 'Graphite'}) trên GPU NVIDIA`,
            cause: 'Đây là Driver Workaround tự động của Chromium (crbug.com/568041933) nhằm tránh nhấp nháy khi Skia Graphite chạy trên D3D11 với NVIDIA — KHÔNG phải lỗi hỏng GPU vật lý.',
            severity: 'warning',
            affectsSillyTavern: 'Có thể ảnh hưởng gián tiếp trên một số GPU NVIDIA đời cũ (GTX 9xx/10xx) hoặc Edge khi cuộn trang DOM lớn khiến cảm giác cuộn hơi sượng hoặc chậm khung.',
            howToFix: 'Tạo shortcut Mo-ST-Web-Muot và tick thử cờ --disable-features=SkiaGraphite (hoặc tắt flag edge://flags/#skia-graphite) để ép về backend Skia Ganesh D3D11 ổn định hơn.',
            howToVerify: 'Mở SillyTavern bằng shortcut vừa tạo, kiểm tra mục Skia Backend không còn GraphiteDawnD3D11 và tự cảm nhận độ mượt cuộn chuột.',
        });
    }

    const hasBlocklistIssue = problems.some(p => /blacklist|blocklist|GPU compositing has been disabled|WebGL.*disabled/i.test(p));
    if (hasBlocklistIssue) {
        findings.push({
            what: 'Trình duyệt áp dụng danh sách chặn Driver Blocklist lên GPU/Compositing',
            cause: 'Phiên bản driver GPU hiện tại nằm trong danh sách lỗi đã biết của Chromium.',
            severity: 'warning',
            affectsSillyTavern: 'Một số tác vụ vẽ đồ họa hoặc WebGL có thể bị hạ cấp.',
            howToFix: 'Cập nhật driver card màn hình từ trang chủ NVIDIA / AMD / Intel (tránh chỉ dùng driver mặc định quá cũ của Windows Update).',
            howToVerify: 'Mở lại chrome://gpu / edge://gpu sau khi cập nhật driver và khởi động lại máy để xem mục Problems Detected đã giảm cảnh báo blocklist chưa.',
        });
    }

    if (vulkanRaw && /Not supported/i.test(vulkanRaw) && !hasCritOrSoft(findings)) {
        findings.push({
            what: `Driver Vulkan API version: ${vulkanRaw} (GL Renderer: ${glRenderer || 'ANGLE D3D11'})`,
            cause: 'Driver Windows hoặc GPU đang dùng D3D11 ANGLE làm backend chính thay vì Vulkan.',
            severity: 'info',
            affectsSillyTavern: 'Không ảnh hưởng trực tiếp tới SillyTavern (SillyTavern chủ yếu dùng HTML/CSS/2D Compositing và ANGLE D3D11).',
            howToFix: 'Không cần can thiệp nếu mọi mục Canvas/Compositing/Rasterization/WebGL đã là Hardware accelerated.',
            howToVerify: 'Xác nhận trạng thái các mục chính ở phần tóm tắt phía trên đều báo Hardware accelerated.',
        });
    }

    if (findings.length === 0) {
        findings.push({
            what: `Toàn bộ pipeline đồ họa đang chạy Tăng tốc phần cứng (GPU: ${activeGpu?.raw || glRenderer || 'OK'})`,
            cause: 'Driver và cấu hình trình duyệt hợp lệ, GPU process crash count = 0.',
            severity: 'info',
            affectsSillyTavern: 'GPU không phải nguyên nhân gây nghẽn lúc này; nếu vẫn lag hãy kiểm tra RAM máy, extension nặng (ST-Pipeline-Profiler) hoặc số lượng iframe card.',
            howToFix: 'Không cần sửa cấu hình GPU của trình duyệt.',
            howToVerify: 'Giữ nguyên cấu hình hiện tại.',
        });
    }

    return {
        ok: true,
        looksLikeGpuReport: true,
        summary: {
            chromeVersion,
            osVersion,
            commandLine,
            skiaBackend,
            displayType,
            glRenderer,
            crashCount,
            activeGpu,
            gpus,
            features,
            workaroundsCount: workarounds.length,
            workarounds,
            problemsCount: problems.length,
        },
        findings,
    };
}

function hasCritOrSoft(findings) {
    return findings.some(f => f.severity === 'critical');
}

/**
 * @param {{ exePath?: string, browserName?: string, preference?: number, appRootDir?: string }} [target]
 * @param {Record<string, any>} [deps]
 * @returns {Promise<Record<string, any>>}
 */
export async function applyBrowserGpuPreference({
    exePath,
    browserName = '',
    preference = 2,
    appRootDir,
} = {}, deps = {}) {
    const platform = deps.platform || process.platform;
    if (platform !== 'win32') {
        return { ok: false, error: 'Chức năng Registry UserGpuPreferences chỉ áp dụng trên Windows.' };
    }
    const cleanExe = String(exePath || '').trim();
    const exeBase = path.win32.basename(cleanExe).toLowerCase();
    if (!cleanExe || !/\.exe$/i.test(cleanExe) || !ALLOWED_BROWSER_EXES.has(exeBase)) {
        return { ok: false, error: 'Đường dẫn file chạy trình duyệt (.exe) không hợp lệ.' };
    }
    const existsSync = deps.existsSync || fs.existsSync;
    if (!deps.skipExeExistsCheck && !existsSync(cleanExe)) {
        return { ok: false, error: `Không tìm thấy file trình duyệt tại: ${cleanExe}` };
    }
    if (!appRootDir) {
        return { ok: false, error: 'Thiếu thư mục lưu backup cấu hình trình duyệt.' };
    }

    const regRunner = deps.regRunner || defaultRegRunner;
    let existed = false;
    let previousValue = null;
    try {
        const { stdout } = await regRunner(['query', WIN_GPU_PREF_KEY, '/v', cleanExe]);
        const parsed = parseRegistryGpuPreferencesOutput(stdout);
        const hit = parsed[cleanExe.toLowerCase()];
        if (hit) {
            existed = true;
            previousValue = hit.rawValue;
        }
    } catch {
        existed = false;
        previousValue = null;
    }

    const newValue = mergeGpuPreferenceValue(previousValue, preference);
    const backupId = `gpu-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const record = {
        id: backupId,
        createdAt: new Date().toISOString(),
        browserName: browserName || path.basename(cleanExe),
        exePath: cleanExe,
        registryKey: WIN_GPU_PREF_KEY,
        existed,
        previousValue,
        newValue,
        restoredAt: null,
    };

    await regRunner(['add', WIN_GPU_PREF_KEY, '/v', cleanExe, '/t', 'REG_SZ', '/d', newValue, '/f']);

    const history = loadBackupHistory(appRootDir);
    history.unshift(record);
    saveBackupHistory(appRootDir, history.slice(0, 50));

    return {
        ok: true,
        backupId,
        browserName: record.browserName,
        exePath: cleanExe,
        existed,
        previousValue,
        newValue,
        needsBrowserRestart: true,
    };
}

/**
 * @param {{ backupId?: string, appRootDir?: string }} [target]
 * @param {Record<string, any>} [deps]
 * @returns {Promise<Record<string, any>>}
 */
export async function rollbackBrowserGpuPreference({ backupId, appRootDir } = {}, deps = {}) {
    const platform = deps.platform || process.platform;
    if (platform !== 'win32') {
        return { ok: false, error: 'Chức năng Rollback GPU Preference chỉ áp dụng trên Windows.' };
    }
    if (!backupId || !appRootDir) {
        return { ok: false, error: 'Thiếu backupId hoặc thư mục sao lưu.' };
    }
    const history = loadBackupHistory(appRootDir);
    const rec = history.find(h => h.id === backupId);
    if (!rec) {
        return { ok: false, error: `Không tìm thấy bản sao lưu GPU Preference: ${backupId}` };
    }

    const regRunner = deps.regRunner || defaultRegRunner;
    if (rec.existed && rec.previousValue !== null && rec.previousValue !== undefined) {
        await regRunner(['add', WIN_GPU_PREF_KEY, '/v', rec.exePath, '/t', 'REG_SZ', '/d', String(rec.previousValue), '/f']);
    } else {
        try {
            await regRunner(['delete', WIN_GPU_PREF_KEY, '/v', rec.exePath, '/f']);
        } catch (err) {
            if (!/unable to find/i.test(String(err?.stderr || err?.message || ''))) throw err;
        }
    }

    rec.restoredAt = new Date().toISOString();
    saveBackupHistory(appRootDir, history);

    return {
        ok: true,
        backupId: rec.id,
        exePath: rec.exePath,
        restoredExisted: rec.existed,
        restoredValue: rec.previousValue,
        needsBrowserRestart: true,
    };
}

/**
 * @param {{ platform?: string, browserExe?: string, port?: number, flags?: string[], isolatedProfile?: boolean }} [options]
 */
export function buildSmoothLauncherContent({
    platform = process.platform,
    browserExe = '',
    port = 8000,
    flags = [],
    isolatedProfile = true,
} = {}) {
    const cleanPort = Math.max(1, Math.min(65535, Math.round(Number(port) || 8000)));
    const safeUrl = `http://127.0.0.1:${cleanPort}`;
    const selectedFlags = [];
    for (const f of (Array.isArray(flags) ? flags : [])) {
        if (ALLOWED_LAUNCHER_FLAGS.includes(f) && !selectedFlags.includes(f)) {
            selectedFlags.push(f);
        }
    }

    const rawExe = String(browserExe || '').replace(/[\r\n"`$;|&><\0]/g, '').trim();
    if (platform === 'darwin') {
        const cleanBrowserExe = rawExe.replace(/\\/g, '');
        const exeArg = cleanBrowserExe ? `"${cleanBrowserExe}"` : 'open';
        const argsList = [];
        if (isolatedProfile) argsList.push('"--user-data-dir=$HOME/.st-lagfix-browser-profile"');
        for (const f of selectedFlags) argsList.push(`"${f}"`);
        argsList.push(`"${safeUrl}"`);

        const launchLine = cleanBrowserExe
            ? `${exeArg} ${argsList.join(' ')} >/dev/null 2>&1 &`
            : `open -na "Google Chrome" --args ${argsList.join(' ')}`;

        return {
            fileName: 'Mo-ST-Web-Muot.command',
            eol: '\n',
            appliedFlags: selectedFlags,
            content: [
                '#!/usr/bin/env bash',
                'set -uo pipefail',
                `# Created by ST-LagFix Optimizer (Author: Thien Ngong Phi Tien) -> ${safeUrl}`,
                launchLine,
                'echo "Da mo SillyTavern voi cau hinh toi uu rieng biet!"',
                '',
            ].join('\n'),
        };
    }

    if (platform === 'linux') {
        const cleanBrowserExe = rawExe.replace(/\\/g, '');
        const exeCmd = cleanBrowserExe ? `"${cleanBrowserExe}"` : 'google-chrome';
        const argsList = [];
        if (isolatedProfile) argsList.push('"--user-data-dir=$HOME/.st-lagfix-browser-profile"');
        for (const f of selectedFlags) argsList.push(`"${f}"`);
        argsList.push(`"${safeUrl}"`);

        return {
            fileName: 'Mo-ST-Web-Muot.sh',
            eol: '\n',
            appliedFlags: selectedFlags,
            content: [
                '#!/usr/bin/env bash',
                'set -uo pipefail',
                `# Created by ST-LagFix Optimizer (Author: Thien Ngong Phi Tien) -> ${safeUrl}`,
                `${exeCmd} ${argsList.join(' ')} >/dev/null 2>&1 &`,
                'echo "Da mo SillyTavern voi cau hinh toi uu rieng biet!"',
                '',
            ].join('\n'),
        };
    }

    const cleanWinExe = rawExe.replace(/[%^]/g, '');
    const exePath = cleanWinExe || 'msedge.exe';
    const argParts = [];
    if (isolatedProfile) argParts.push('"--user-data-dir=%LOCALAPPDATA%\\ST-LagFix-BrowserProfile"');
    for (const f of selectedFlags) argParts.push(f);
    argParts.push(`"${safeUrl}"`);

    return {
        fileName: 'Mo-ST-Web-Muot.bat',
        eol: '\r\n',
        appliedFlags: selectedFlags,
        content: [
            '@echo off',
            'chcp 65001 >nul',
            `REM Created by ST-LagFix Optimizer (Tac gia: Thien Ngong Phi Tien) -> ${safeUrl}`,
            `start "" "${exePath}" ${argParts.join(' ')}`,
            '',
        ].join('\r\n'),
    };
}

/**
 * @param {{ stPath?: string, browserExe?: string, port?: number, flags?: string[], isolatedProfile?: boolean, platform?: string }} [options]
 * @returns {Record<string, any>}
 */
export function createSmoothBrowserShortcut({
    stPath,
    browserExe = '',
    port = 8000,
    flags = [],
    isolatedProfile = true,
    platform = process.platform,
} = {}) {
    if (isAndroidEnv() || platform === 'android') {
        return { ok: false, error: 'Android sử dụng trực tiếp ứng dụng trình duyệt di động, không dùng file shortcut .bat/.command.' };
    }
    let workspace;
    try {
        workspace = resolveStWorkspace(stPath, 'default-user', { requireServerJs: true });
    } catch {
        return { ok: false, error: 'Đường dẫn SillyTavern không hợp lệ.' };
    }
    const cleanSt = workspace.stPath;
    const built = buildSmoothLauncherContent({ platform, browserExe, port, flags, isolatedProfile });
    const outPath = path.join(cleanSt, built.fileName);

    let backupPath = null;
    if (fs.existsSync(outPath)) {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const bkDir = path.join(cleanSt, '_st_optimizer_backups', `browser-shortcut-${stamp}`);
        fs.mkdirSync(bkDir, { recursive: true });
        backupPath = path.join(bkDir, built.fileName);
        fs.copyFileSync(outPath, backupPath);
    }

    fs.writeFileSync(outPath, built.content, 'utf8');
    if (platform === 'darwin' || platform === 'linux') {
        try { fs.chmodSync(outPath, 0o755); } catch {}
    }

    return {
        ok: true,
        fileName: built.fileName,
        filePath: outPath,
        appliedFlags: built.appliedFlags,
        isolatedProfile: Boolean(isolatedProfile),
        backupPath,
    };
}

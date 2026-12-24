// @ts-check
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { computeServerRamBounds, getServerCachePolicy } from './server-ram-policy.mjs';

const execFileAsync = promisify(execFile);

/**
 * Detects whether the current runtime is Android / Termux.
 */
export function isAndroidEnv() {
    if (process.platform === 'android') return true;
    if (process.env.TERMUX_VERSION || process.env.ANDROID_ROOT) return true;
    try {
        if (process.platform === 'linux' && fs.existsSync('/data/data/com.termux/files/home')) return true;
    } catch {}
    return false;
}

/**
 * Runs a PowerShell command safely and parses JSON output (Windows only).
 */
async function runPsJson(script) {
    if (process.platform !== 'win32') return null;
    try {
        const { stdout } = await execFileAsync(
            'powershell.exe',
            ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
            { timeout: 12000, maxBuffer: 4 * 1024 * 1024 },
        );
        const trimmed = stdout.trim();
        if (!trimmed) return null;
        return JSON.parse(trimmed);
    } catch {
        return null;
    }
}

async function runCmdText(cmd, args = [], timeout = 4000) {
    try {
        const { stdout } = await execFileAsync(cmd, args, { timeout, maxBuffer: 1024 * 1024 });
        return stdout.trim();
    } catch {
        return '';
    }
}

/**
 * Detects Android device info (phone model, SoC, Android version) inside Termux.
 */
async function detectAndroidDevice() {
    const [manufacturer, model, soc, hardware, androidVersion] = await Promise.all([
        runCmdText('getprop', ['ro.product.manufacturer']),
        runCmdText('getprop', ['ro.product.model']),
        runCmdText('getprop', ['ro.soc.model']),
        runCmdText('getprop', ['ro.hardware']),
        runCmdText('getprop', ['ro.build.version.release']),
    ]);

    let cpuInfoHardware = '';
    try {
        if (fs.existsSync('/proc/cpuinfo')) {
            const txt = fs.readFileSync('/proc/cpuinfo', 'utf8');
            const m = txt.match(/^(?:Hardware|model name)\s*:\s*(.+)$/mi);
            if (m) cpuInfoHardware = m[1].trim();
        }
    } catch {}

    const fullModel = [manufacturer, model].filter(Boolean).join(' ').trim() || 'Android Device';
    const chip = soc || cpuInfoHardware || hardware || 'ARM64 CPU';

    return {
        isTermux: Boolean(process.env.TERMUX_VERSION || fs.existsSync('/data/data/com.termux/files/home')),
        model: fullModel,
        soc: chip,
        androidVersion: androidVersion || 'Unknown',
    };
}

/**
 * Detects storage mounts on Android / Linux / macOS via `df -Pk`.
 */
async function detectUnixStorage(isAndroid) {
    const isMac = !isAndroid && process.platform === 'darwin';
    const homeDir = os.homedir();
    const probes = isAndroid
        ? [
            { label: '$HOME (Termux)', target: homeDir, isSdcard: false },
            { label: '/sdcard (Bộ nhớ chung)', target: '/sdcard', isSdcard: true },
        ]
        : (isMac
            ? [{ label: 'Macintosh HD', target: homeDir, isSdcard: false }]
            : [{ label: '$HOME', target: homeDir, isSdcard: false }]);

    const results = [];
    for (const p of probes) {
        if (!fs.existsSync(p.target)) continue;
        const out = await runCmdText('df', ['-Pk', p.target]);
        const lines = out.split(/\r?\n/).filter(Boolean);
        if (lines.length < 2) continue;
        const cols = lines[lines.length - 1].trim().split(/\s+/);
        if (cols.length < 4) continue;
        const sizeKB = Number(cols[1]) || 0;
        const availKB = Number(cols[3]) || 0;
        results.push({
            drive: p.label,
            mount: p.target,
            model: p.isSdcard
                ? 'Android Shared Storage (FUSE - chậm)'
                : (isAndroid ? 'Bộ nhớ trong Termux (Flash/UFS)' : (isMac ? 'Apple SSD (APFS)' : 'Local Storage')),
            mediaType: isMac ? 'SSD' : 'Flash',
            busType: p.isSdcard ? 'FUSE' : (isMac ? 'NVMe' : 'Internal'),
            isSSD: !p.isSdcard,
            isNVMe: isMac,
            isSdcard: p.isSdcard,
            sizeGB: +(sizeKB / 1024 / 1024).toFixed(1),
            freeGB: +(availKB / 1024 / 1024).toFixed(1),
        });
    }
    return results;
}

function normalizePsArray(value) {
    if (!value) return [];
    return Array.isArray(value) ? value : [value];
}

function buildWindowsHardwarePsScript({ includeGpus = true, includeDisks = true } = {}) {
    const parts = [];
    if (includeGpus) {
        parts.push(`
$regVram = @{}
Get-ItemProperty "HKLM:\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*" -ErrorAction SilentlyContinue | ForEach-Object {
    $desc = $_.'DriverDesc'
    $qw = $_.'HardwareInformation.qwMemorySize'
    if ($desc -and $qw) {
        try {
            $bytes = [uint64]$qw
            if ($bytes -gt 0) { $regVram[$desc] = [math]::Round($bytes / 1GB, 1) }
        } catch {}
    }
}
$gpus = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | ForEach-Object {
    $name = $_.Name
    $vram = $null
    if ($regVram.ContainsKey($name)) {
        $vram = $regVram[$name]
    } elseif ($_.AdapterRAM -and $_.AdapterRAM -gt 0) {
        $vram = [math]::Round($_.AdapterRAM / 1GB, 1)
    }
    $drvDate = $null
    if ($_.DriverDate) { try { $drvDate = $_.DriverDate.ToString('yyyy-MM-dd') } catch {} }
    [PSCustomObject]@{ name = $name; vramGB = $vram; driverVersion = $_.DriverVersion; driverDate = $drvDate; status = $_.Status; pnpDeviceId = $_.PNPDeviceID }
})`);
    }
    if (includeDisks) {
        parts.push(`
$phys = @{}
Get-PhysicalDisk -ErrorAction SilentlyContinue | ForEach-Object {
    $phys[[string]$_.DeviceId] = $_
}
$vols = @{}
Get-Volume -ErrorAction SilentlyContinue | Where-Object { $_.DriveLetter } | ForEach-Object {
    $vols[[string]$_.DriveLetter] = $_
}
$diskByNum = @{}
Get-Disk -ErrorAction SilentlyContinue | ForEach-Object {
    $diskByNum[[string]$_.Number] = $_
}
$disks = @(Get-Partition -ErrorAction SilentlyContinue | Where-Object { $_.DriveLetter } | ForEach-Object {
    $dl = [string]$_.DriveLetter
    $disk = $diskByNum[[string]$_.DiskNumber]
    $pd = if ($disk) { $phys[[string]$disk.Number] } else { $null }
    $vol = $vols[$dl]
    $media = if ($pd) { [string]$pd.MediaType } else { "Unknown" }
    $bus = if ($pd) { [string]$pd.BusType } else { "Unknown" }
    [PSCustomObject]@{
        drive = ($dl + ":")
        model = if ($pd) { $pd.FriendlyName } else { "Unknown" }
        mediaType = $media
        busType = $bus
        isSSD = ($media -eq "SSD" -or $bus -eq "NVMe")
        isNVMe = ($bus -eq "NVMe")
        sizeGB = if ($vol) { [math]::Round($vol.Size / 1GB, 1) } else { 0 }
        freeGB = if ($vol) { [math]::Round($vol.SizeRemaining / 1GB, 1) } else { 0 }
    }
} | Sort-Object drive)`);
    }
    if (includeGpus && includeDisks) {
        parts.push('[PSCustomObject]@{ gpus = $gpus; disks = $disks } | ConvertTo-Json -Depth 4 -Compress');
    } else if (includeGpus) {
        parts.push('$gpus | ConvertTo-Json -Compress');
    } else if (includeDisks) {
        parts.push('$disks | ConvertTo-Json -Compress');
    }
    return parts.join('\n');
}

function enrichGpuInfo(gpus) {
    const DISCRETE_RE = /(?:NVIDIA|GeForce\s+(?:RTX|GTX|GT|MX|Quadro)|Radeon\s+(?:RX|PRO|R9|R7|R5|HD\s*[6-8]\d{3}|Vega)|Intel\(R\)\s*Arc\b)/i;
    return (Array.isArray(gpus) ? gpus : []).map((g) => ({
        ...g,
        isDiscrete: DISCRETE_RE.test(String(g?.name || '')),
    }));
}

/**
 * Detects GPUs including true VRAM > 4GB on Windows and Apple Silicon / Intel GPUs on macOS.
 */
async function detectGpus(isAndroid) {
    if (isAndroid) {
        return [{ name: 'Mobile GPU (xem chi tiết WebGL trong ST-LagProfiler)', vramGB: null, isDiscrete: false }];
    }
    if (process.platform === 'darwin') {
        const out = await runCmdText('system_profiler', ['SPDisplaysDataType'], 6000);
        const gpus = [];
        if (out) {
            const blocks = out.split(/\n(?=\s{4}[^\s])/);
            for (const b of blocks) {
                const chipMatch = b.match(/Chipset Model:\s*(.+)/i);
                if (!chipMatch) continue;
                const chip = chipMatch[1].trim();
                const coresMatch = b.match(/Total Number of Cores:\s*(\d+)/i);
                const vramMatch = b.match(/VRAM[^:]*:\s*([\d.]+)\s*(GB|MB)/i);
                let vramGB = null;
                if (vramMatch) {
                    const num = parseFloat(vramMatch[1]);
                    vramGB = vramMatch[2].toUpperCase() === 'MB' ? +(num / 1024).toFixed(1) : num;
                }
                const isAppleSilicon = /^Apple\s+M/i.test(chip);
                const suffix = isAppleSilicon
                    ? ` (${coresMatch ? `${coresMatch[1]}-core GPU, ` : ''}Unified Memory)`
                    : (coresMatch ? ` (${coresMatch[1]}-core GPU)` : '');
                gpus.push({ name: `${chip}${suffix}`, vramGB, isDiscrete: !isAppleSilicon && /Radeon|NVIDIA|GeForce/i.test(chip) });
            }
        }
        if (gpus.length) return gpus;
        const brand = await runCmdText('sysctl', ['-n', 'machdep.cpu.brand_string']);
        if (brand) {
            return [{ name: /^Apple\s+M/i.test(brand) ? `${brand} GPU (Unified Memory)` : `${brand} Graphics`, vramGB: null, isDiscrete: false }];
        }
        return [{ name: 'macOS GPU (Metal)', vramGB: null, isDiscrete: false }];
    }
    if (process.platform !== 'win32') {
        return [{ name: 'Linux / Unix GPU', vramGB: null, isDiscrete: false }];
    }
    const res = await runPsJson(buildWindowsHardwarePsScript({ includeGpus: true, includeDisks: false }));
    if (!res) return [];
    return enrichGpuInfo(normalizePsArray(res));
}

/**
 * Detects all Windows drive letters with physical MediaType (SSD NVMe / SSD SATA / HDD).
 */
async function detectDisks(isAndroid) {
    if (process.platform !== 'win32') {
        return detectUnixStorage(isAndroid);
    }
    const res = await runPsJson(buildWindowsHardwarePsScript({ includeGpus: false, includeDisks: true }));
    if (!res) return [];
    return normalizePsArray(res);
}

/**
 * Detects whether Bun runtime is installed (checks PATH and default ~/.bun/bin/bun).
 */
export async function detectBun() {
    if (isAndroidEnv()) {
        return { installed: false, version: null, exePath: null, unsupportedOnAndroid: true };
    }
    const candidates = [];
    if (process.platform === 'win32') {
        const defaultExe = path.join(os.homedir(), '.bun', 'bin', 'bun.exe');
        if (fs.existsSync(defaultExe)) candidates.push(defaultExe);
        candidates.push('bun.exe');
    } else {
        const unixBins = [
            path.join(os.homedir(), '.bun', 'bin', 'bun'),
            '/opt/homebrew/bin/bun',
            '/usr/local/bin/bun',
        ];
        for (const p of unixBins) {
            if (fs.existsSync(p)) candidates.push(p);
        }
        candidates.push('bun');
    }

    for (const exe of candidates) {
        try {
            const { stdout } = await execFileAsync(exe, ['--version'], { timeout: 4000 });
            const ver = stdout.trim();
            if (ver) {
                return { installed: true, version: ver, exePath: exe, unsupportedOnAndroid: false };
            }
        } catch {}
    }
    return { installed: false, version: null, exePath: null, unsupportedOnAndroid: false };
}

/**
 * Installs Bun runtime via official installer (bun.sh/install.ps1 on Windows).
 */
export async function installBun() {
    if (isAndroidEnv()) {
        return {
            ok: false,
            error: 'Bun chưa hỗ trợ ổn định trên Android/Termux. Trên điện thoại hãy dùng Node.js LTS của Termux (pkg upgrade nodejs-lts) kết hợp start-fast.sh là tối ưu và ổn định nhất!',
        };
    }

    const existing = await detectBun();
    if (existing.installed) {
        return {
            ok: true,
            alreadyInstalled: true,
            bun: existing,
            output: `Bun v${existing.version} đã được cài đặt sẵn trên máy (${existing.exePath}).`,
        };
    }

    if (process.platform !== 'win32') {
        try {
            const { stdout, stderr } = await execFileAsync(
                'bash',
                ['-c', 'export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.bun/bin:$PATH"; curl -fsSL https://bun.sh/install | bash'],
                { timeout: 120000, maxBuffer: 4 * 1024 * 1024 },
            );
            const after = await detectBun();
            const combined = [stdout, stderr].filter(Boolean).join('\n').trim();
            if (after.installed) {
                return {
                    ok: true,
                    alreadyInstalled: false,
                    bun: after,
                    output: combined || `Đã cài đặt thành công Bun v${after.version}!`,
                };
            }
            return {
                ok: false,
                bun: after,
                output: combined,
                error: 'Trình cài đặt đã chạy nhưng chưa tìm thấy bun tại ~/.bun/bin/bun. Hãy kiểm tra kết nối mạng hoặc chạy trong Terminal: curl -fsSL https://bun.sh/install | bash',
            };
        } catch (err) {
            const combined = [err.stdout, err.stderr, err.message].filter(Boolean).join('\n').trim();
            return {
                ok: false,
                bun: await detectBun(),
                output: combined,
                error: `Không cài được Bun: ${err.message}`,
            };
        }
    }

    try {
        const { stdout, stderr } = await execFileAsync(
            'powershell.exe',
            ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm bun.sh/install.ps1 | iex'],
            { timeout: 120000, maxBuffer: 4 * 1024 * 1024 },
        );
        const after = await detectBun();
        const combined = [stdout, stderr].filter(Boolean).join('\n').trim();
        if (after.installed) {
            return {
                ok: true,
                alreadyInstalled: false,
                bun: after,
                output: combined || `Đã cài đặt thành công Bun v${after.version}!`,
            };
        }
        return {
            ok: false,
            bun: after,
            output: combined,
            error: 'Trình cài đặt đã chạy nhưng chưa tìm thấy bun.exe sau khi cài. Hãy kiểm tra kết nối mạng hoặc xem chi tiết trong Log.',
        };
    } catch (err) {
        const combined = [err.stdout, err.stderr, err.message].filter(Boolean).join('\n').trim();
        return {
            ok: false,
            bun: await detectBun(),
            output: combined,
            error: `Không cài được Bun: ${err.message}`,
        };
    }
}

async function detectWindowsHardwareBatch() {
    if (process.platform !== 'win32') return null;
    const res = await runPsJson(buildWindowsHardwarePsScript({ includeGpus: true, includeDisks: true }));
    if (!res) return null;
    return {
        gpus: enrichGpuInfo(normalizePsArray(res.gpus)),
        disks: normalizePsArray(res.disks),
    };
}

/**
 * Evaluates Node.js runtime policy for v14 (>= 26.0.0 hard gate, < 26.15.1 non-blocking security hint).
 * @param {string} [versionStr]
 * @returns {{ version: string, major: number, minor: number, patch: number, supported: boolean, needsSecurityUpdate: boolean, code: 'ok' | 'NODE_TOO_OLD' | 'NODE_SECURITY_HINT', message: string }}
 */
export function evaluateNodeRuntimePolicy(versionStr = process.version) {
    const raw = String(versionStr ?? process.version ?? '').trim();
    const clean = raw.replace(/^v/i, '');
    const parts = clean.split('.');
    const major = Number.parseInt(parts[0] || '0', 10) || 0;
    const minor = Number.parseInt(parts[1] || '0', 10) || 0;
    const patch = Number.parseInt(parts[2] || '0', 10) || 0;
    const normalized = clean ? `v${clean}` : 'unknown';
    const supported = major >= 26;
    const hasSecurityFix = major > 26 || (major === 26 && (minor > 15 || (minor === 15 && patch >= 1)));
    const needsSecurityUpdate = supported && !hasSecurityFix;

    if (!supported) {
        return {
            version: normalized,
            major,
            minor,
            patch,
            supported: false,
            needsSecurityUpdate: false,
            code: 'NODE_TOO_OLD',
            message: `ST-LagFix Optimizer v14 yêu cầu Node.js >= 26.0.0 (đang chạy ${normalized}). Hãy nâng cấp lên Node.js 26 LTS (>= 26.15.1 tại https://nodejs.org/, hoặc chạy "pkg upgrade nodejs-lts" trên Android Termux). Nếu cần giữ Node 22/24 cũ, hãy ở lại bản v13.1.1.`,
        };
    }

    if (needsSecurityUpdate) {
        return {
            version: normalized,
            major,
            minor,
            patch,
            supported: true,
            needsSecurityUpdate: true,
            code: 'NODE_SECURITY_HINT',
            message: `Node.js ${normalized} vẫn chạy bình thường với v14, nhưng bản 26.x < 26.15.1 dính lỗ hổng CVE-2026-143945 trong JSON.parse(). Khuyến nghị nâng nhẹ lên Node.js >= 26.15.1 khi thuận tiện (không chặn sử dụng).`,
        };
    }

    return {
        version: normalized,
        major,
        minor,
        patch,
        supported: true,
        needsSecurityUpdate: false,
        code: 'ok',
        message: `Node.js ${normalized} đáp ứng chuẩn v14 (>= 26.0.0) và đã có bản vá CVE-2026-143945.`,
    };
}

/**
 * Collects complete cross-platform hardware snapshot (Windows, Android Termux, Linux/macOS).
 */
export async function getSystemInfo() {
    const isAndroid = isAndroidEnv();
    const cpus = os.cpus() || [];
    const androidInfo = isAndroid ? await detectAndroidDevice() : null;
    const rawCpuModel = (cpus[0]?.model || '').replace(/\s+/g, ' ').trim();
    const cpuModel = isAndroid
        ? (androidInfo?.soc || rawCpuModel || 'ARM64 Mobile SoC')
        : (rawCpuModel || 'Unknown CPU');
    const cpuThreads = cpus.length;
    const totalRamGB = +(os.totalmem() / 1024 / 1024 / 1024).toFixed(1);
    const freeRamGB = +(os.freemem() / 1024 / 1024 / 1024).toFixed(1);

    let gpus;
    let disks;
    let bun;
    if (!isAndroid && process.platform === 'win32') {
        const [winHw, bunRes] = await Promise.all([detectWindowsHardwareBatch(), detectBun()]);
        bun = bunRes;
        if (winHw) {
            gpus = winHw.gpus;
            disks = winHw.disks;
        } else {
            [gpus, disks] = await Promise.all([detectGpus(false), detectDisks(false)]);
        }
    } else {
        [gpus, disks, bun] = await Promise.all([detectGpus(isAndroid), detectDisks(isAndroid), detectBun()]);
    }
    const nodeVersion = process.version;
    const nodePolicy = evaluateNodeRuntimePolicy(nodeVersion);
    const hasNativeCrc32 = typeof zlib.crc32 === 'function';
    const hasNativeZstd = typeof zlib.zstdCompressSync === 'function';

    return {
        platform: process.platform,
        osRelease: os.release(),
        isAndroid,
        android: androidInfo,
        hostname: os.hostname(),
        cpu: {
            model: cpuModel,
            threads: cpuThreads,
            speedMHz: cpus[0]?.speed || 0,
        },
        ram: {
            totalGB: totalRamGB,
            freeGB: freeRamGB,
        },
        gpus,
        disks,
        node: {
            version: nodeVersion,
            major: nodePolicy.major,
            minor: nodePolicy.minor,
            patch: nodePolicy.patch,
            isNode26Plus: nodePolicy.supported,
            hasNode26JsonParseFix: nodePolicy.supported && !nodePolicy.needsSecurityUpdate,
            policyCode: nodePolicy.code,
            policyMessage: nodePolicy.message,
            hasNativeCrc32,
            hasNativeZstd,
        },
        bun,
    };
}

/**
 * Checks whether a path resides on Android slow FUSE /sdcard/ shared storage.
 */
export function isAndroidSdcardPath(targetPath) {
    const norm = String(targetPath || '').replace(/\\/g, '/').toLowerCase();
    return (
        norm.startsWith('/sdcard/') ||
        norm === '/sdcard' ||
        norm.startsWith('/storage/emulated/') ||
        norm.startsWith('/storage/self/') ||
        norm.includes('/com.termux/files/home/storage/')
    );
}

/**
 * Calculates hardware-aware SillyTavern performance recommendations (Windows & Android).
 */
export function computeRecommendations(sysInfo = {}, scanStats = {}) {
    sysInfo = sysInfo && typeof sysInfo === 'object' ? sysInfo : {};
    scanStats = scanStats && typeof scanStats === 'object' ? scanStats : {};
    const rawRamGB = sysInfo.ram?.totalGB || 8;
    const cardsUtf16MB = scanStats.totalCardUtf16MB || 0;
    const isAndroid = Boolean(sysInfo.isAndroid);
    const bounds = computeServerRamBounds({ totalRamGB: rawRamGB, isAndroid });
    const ramGB = bounds.tierRamGB;
    const v8MaxOldSpaceMB = bounds.recMB;
    const serverMaxRamSafeMB = bounds.maxSafeMB;
    const serverMaxRamMinMB = bounds.minMB;

    const isMac = !isAndroid && (sysInfo.platform === 'darwin' || process.platform === 'darwin');
    const osName = isMac ? 'macOS' : (sysInfo.platform === 'linux' ? 'Linux' : 'Windows');

    let recommendedCache = '512mb';
    let cacheReason = '';

    if (isAndroid) {
        if (ramGB < 6) {
            recommendedCache = '64mb';
            cacheReason = `Điện thoại có ${rawRamGB} GB RAM → khuyến nghị cache 64mb + trần Server ST ${v8MaxOldSpaceMB} MB (kèm shallowCache siêu nhẹ) để tránh bị Android giết ngầm Termux (OOM).`;
        } else if (ramGB < 8) {
            recommendedCache = '128mb';
            cacheReason = `Điện thoại có ${rawRamGB} GB RAM → khuyến nghị cache 128mb + trần Server ST ${v8MaxOldSpaceMB} MB (kèm shallowCache) vừa mở danh sách thẻ tức thì vừa chống văng Termux.`;
        } else if (ramGB < 11) {
            recommendedCache = '256mb';
            cacheReason = `Điện thoại có ${rawRamGB} GB RAM → khuyến nghị cache 256mb + trần Server ST ${v8MaxOldSpaceMB} MB (kèm shallowCache) để mượt mà và an toàn RAM cho Chrome.`;
        } else {
            recommendedCache = '512mb';
            cacheReason = `Điện thoại có ${rawRamGB} GB RAM → khuyến nghị cache 512mb + trần Server ST ${v8MaxOldSpaceMB} MB (kèm shallowCache) để giữ card lớn mượt mà không bị Android kill nền.`;
        }
    } else if (ramGB < 8) {
        recommendedCache = '256mb';
        cacheReason = `Máy có ${rawRamGB} GB RAM → khuyến nghị cache 256mb + trần Server ST 1.5 GB (tối đa an toàn 2 GB) để chừa RAM cho ${osName} & trình duyệt.`;
    } else if (ramGB < 12) {
        recommendedCache = cardsUtf16MB > 350 ? '1gb' : '512mb';
        cacheReason = `Máy có ${rawRamGB} GB RAM (bộ card ~${Math.round(cardsUtf16MB)} MB) → khuyến nghị cache ${recommendedCache} + trần Server ST 2 GB (tối đa an toàn 3.5 GB).`;
    } else if (ramGB < 24) {
        recommendedCache = cardsUtf16MB > 700 ? '1536mb' : '1gb';
        cacheReason = `Máy có ${rawRamGB} GB RAM (bộ card ~${Math.round(cardsUtf16MB)} MB) → khuyến nghị cache ${recommendedCache} + trần Server ST 4 GB (tối đa an toàn 8 GB — 0 MB ăn vào trình duyệt!).`;
    } else if (ramGB < 48) {
        recommendedCache = '2gb';
        cacheReason = `Máy có ${rawRamGB} GB RAM (còn trống ${sysInfo.ram?.freeGB ?? '?'} GB, bộ card ~${Math.round(cardsUtf16MB)} MB) → khuyến nghị cache 2gb + trần Server ST 6 GB (6.144 MB, tối đa an toàn 16 GB) để ôm gọn toàn bộ Card, Worldbook, Chat & Thumbnail vào RAM thường Node.js (0 MB ăn vào trần 4 GB trình duyệt!).`;
    } else {
        recommendedCache = '3gb';
        cacheReason = `Máy có ${rawRamGB} GB RAM → khuyến nghị cache 3gb + trần Server ST 8 GB (tối đa an toàn 24 GB) tận dụng tối đa RAM thường Node.js mà 0 ăn RAM trình duyệt!`;
    }

    // Storage advice: Windows HDD→SSD vs Android /sdcard/ FUSE→$HOME
    let currentDisk = null;
    let diskAdvice = null;
    let lowSpaceAdvice = null;
    const hasAnySSD = (sysInfo.disks || []).some(d => d.isSSD);

    if (isAndroid) {
        const onSdcard = scanStats.stPath ? isAndroidSdcardPath(scanStats.stPath) : false;
        currentDisk = (sysInfo.disks || []).find(d => (onSdcard ? d.isSdcard : !d.isSdcard)) || (sysInfo.disks || [])[0] || null;
        if (onSdcard) {
            diskAdvice = {
                severity: 'critical',
                kind: 'android_sdcard_fuse',
                currentDisk,
                suggestedDisk: (sysInfo.disks || []).find(d => !d.isSdcard) || null,
                message: 'SillyTavern đang nằm trong bộ nhớ chung /sdcard/ (qua lớp giả lập FUSE chậm hơn 5–20 lần!). Hãy chuyển thư mục SillyTavern vào bộ nhớ gốc Termux (~/SillyTavern) để đọc/ghi nhanh hơn nhiều lần!',
            };
        }
        if (currentDisk && currentDisk.freeGB > 0 && currentDisk.freeGB < 8) {
            lowSpaceAdvice = {
                severity: 'warning',
                freeGB: currentDisk.freeGB,
                sizeGB: currentDisk.sizeGB,
                drive: currentDisk.drive,
                message: `Bộ nhớ điện thoại chỉ còn trống ${currentDisk.freeGB} GB / ${currentDisk.sizeGB} GB — nên dọn thư mục backups/ hoặc _cache/characters trong Tùy chọn nâng cao để máy đỡ giật!`,
            };
        }
    } else {
        const isWin = (sysInfo.platform || process.platform) === 'win32';
        const stDrive = (isWin && scanStats.stPath) ? path.parse(path.resolve(scanStats.stPath)).root.slice(0, 2).toUpperCase() : '';
        currentDisk = isWin
            ? ((sysInfo.disks || []).find(d => d.drive.toUpperCase() === stDrive) || null)
            : ((sysInfo.disks || [])[0] || null);
        const fasterDisks = isWin
            ? (sysInfo.disks || [])
                .filter(d => d.drive.toUpperCase() !== stDrive && d.isSSD && d.freeGB >= 15)
                .sort((a, b) => (b.isNVMe ? 1 : 0) - (a.isNVMe ? 1 : 0) || b.freeGB - a.freeGB)
            : [];

        if (currentDisk && !currentDisk.isSSD && fasterDisks.length > 0) {
            diskAdvice = {
                severity: 'critical',
                kind: 'windows_hdd_to_ssd',
                currentDisk,
                suggestedDisk: fasterDisks[0],
                message: `SillyTavern đang nằm trên ổ HDD cơ (${currentDisk.drive} ${currentDisk.model}) trong khi máy có ổ ${fasterDisks[0].isNVMe ? 'SSD NVMe' : 'SSD'} ${fasterDisks[0].drive} (${fasterDisks[0].model}, còn trống ${fasterDisks[0].freeGB} GB). Chuyển sang ${fasterDisks[0].drive} sẽ tăng tốc đọc/ghi đĩa 20–100x!`,
            };
        }

        if (currentDisk && currentDisk.freeGB > 0 && currentDisk.freeGB < 15) {
            lowSpaceAdvice = {
                severity: 'warning',
                freeGB: currentDisk.freeGB,
                sizeGB: currentDisk.sizeGB,
                drive: currentDisk.drive,
                message: `Ổ ${currentDisk.drive} chỉ còn trống ${currentDisk.freeGB} GB / ${currentDisk.sizeGB} GB (gần đầy >90%). SSD gần đầy sẽ bị tụt tốc độ ghi mạnh và nghẽn bộ nhớ ảo ${osName} — nên dọn thư mục backups/ hoặc _cache/characters trong mục Tùy chọn nâng cao!`,
            };
        }
    }

    const nodePolicy = sysInfo.node?.version ? evaluateNodeRuntimePolicy(sysInfo.node.version) : null;
    const nodeAdvice = !sysInfo.node?.hasNativeCrc32
        ? (isAndroid
            ? `Node.js ${sysInfo.node?.version} trên Termux chưa có zlib.crc32 SIMD. Hãy chạy "pkg upgrade nodejs-lts" trong Termux lên Node 26 LTS (>= 26.15.1) để tăng tốc đọc/ghi PNG 30–60x bằng phần cứng ARMv8, bật NODE_COMPILE_CACHE và nén gốc zstd!`
            : `Node.js ${sysInfo.node?.version} chưa có zlib.crc32 tăng tốc SIMD (có từ Node 22.2+). ST-LagFix v14 yêu cầu Node.js >= 26.0.0 (khuyên >= 26.15.1), hoặc ở lại v13.1.1!`)
        : (nodePolicy?.needsSecurityUpdate
            ? `${nodePolicy.message}${sysInfo.node?.hasNativeZstd ? ' (Đã bật SIMD + Zstandard (zstd) + V8 Compile Cache.)' : ''}`
            : `Node.js ${sysInfo.node?.version} hỗ trợ sẵn zlib.crc32 SIMD${sysInfo.node?.hasNativeZstd ? ' + Zstandard (zstd) + V8 Compile Cache' : ''} — tối ưu tối đa cho SillyTavern!`);

    const cpuThreads = sysInfo.cpu?.threads || 4;
    // Use ~65% of logical threads (clamped 4..16) so Node async I/O scales without starving browser/OS
    const uvThreadpoolSize = isAndroid
        ? Math.max(4, Math.min(8, Math.floor(cpuThreads * 0.5)))
        : Math.max(4, Math.min(16, Math.floor(cpuThreads * 0.65)));

    const gpuNames = (sysInfo.gpus || []).map(g => String(g?.name || '')).join(' ');
    const hasWeakIgpu = /UHD|HD Graphics|Iris|Vega [36]|Radeon\(TM\) Graphics|Basic Display/i.test(gpuNames)
        && !/RTX|GTX|RX [56789]|Arc A|Arc B|Apple M/i.test(gpuNames);
    const isWeakMachine = isAndroid
        ? (ramGB <= 6.5)
        : (ramGB <= 8.5 || cpuThreads <= 4 || (ramGB <= 10 && hasWeakIgpu));
    const ultraLiteRamMB = isAndroid ? (ramGB <= 5 ? 512 : 768) : (ramGB <= 5 ? 1024 : 1536);
    const ultraLiteCache = ramGB <= 5 ? '64mb' : '128mb';
    const weakMachineReason = isWeakMachine
        ? (isAndroid
            ? `Thiết bị có ${ramGB} GB RAM — bật Chế Độ Siêu Đơn Giản giúp cắt tải DOM/GPU/iframe nền để chơi card nặng mượt hơn và tránh bị Android kill nền.`
            : `Máy có ${ramGB} GB RAM${hasWeakIgpu ? ' (GPU tích hợp)' : ''}${cpuThreads <= 4 ? ` • ${cpuThreads} luồng` : ''} — bật Chế Độ Siêu Đơn Giản giúp cắt tải GPU/iframe/RAM nền để chơi mượt card siêu nặng (như Luân Hồi Lạc Viên) không tràn RAM.`)
        : '';

    return {
        isAndroid,
        memoryCacheCapacity: recommendedCache,
        cacheReason,
        v8MaxOldSpaceMB,
        serverMaxRamSafeMB,
        serverMaxRamMinMB,
        cachePolicy: getServerCachePolicy(isAndroid),
        uvThreadpoolSize,
        isWeakMachine,
        weakMachineReason,
        ultraLiteRamMB,
        ultraLiteCache,
        ultraLiteUvThreads: 4,
        numberOfBackups: isAndroid ? 10 : 15,
        maxTotalBackups: isAndroid ? 50 : 100,
        renderDepth: isAndroid ? 2 : 3,
        thumbnailQuality: isAndroid ? 75 : 95,
        currentDisk,
        hasAnySSD,
        diskAdvice,
        lowSpaceAdvice,
        nodeAdvice,
    };
}

/**
 * Opens native Windows FolderBrowserDialog to pick a SillyTavern folder (Windows only).
 */
export async function browseWindowsFolder() {
    if (process.platform !== 'win32') return null;
    const ps = `
Add-Type -AssemblyName System.Windows.Forms
$f = New-Object System.Windows.Forms.FolderBrowserDialog
$f.Description = "Chon thu muc goc SillyTavern (noi chua file server.js va config.yaml)"
$f.ShowNewFolderButton = $false
$top = New-Object System.Windows.Forms.Form
$top.TopMost = $true
$res = $f.ShowDialog($top)
$top.Dispose()
if ($res -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    Write-Output $f.SelectedPath
}
`;
    try {
        const { stdout } = await execFileAsync(
            'powershell.exe',
            ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', ps],
            { timeout: 120000 },
        );
        const p = stdout.trim();
        return p || null;
    } catch {
        return null;
    }
}

/**
 * Cross-platform directory listing for touch-friendly Web Folder Picker (Android Termux / Linux / Windows).
 */
export function listDirectoryChildren(rawDir = '') {
    const startDir = rawDir && fs.existsSync(rawDir) ? path.resolve(rawDir) : os.homedir();
    const parent = path.dirname(startDir);
    const dirs = [];
    try {
        const entries = fs.readdirSync(startDir, { withFileTypes: true });
        for (const e of entries) {
            if (!e.isDirectory() || e.name.startsWith('.')) continue;
            const full = path.join(startDir, e.name);
            let isST = false;
            try {
                isST = fs.existsSync(path.join(full, 'server.js')) && fs.existsSync(path.join(full, 'package.json'));
            } catch {}
            dirs.push({ name: e.name, path: full, isST });
        }
        dirs.sort((a, b) => (b.isST ? 1 : 0) - (a.isST ? 1 : 0) || a.name.localeCompare(b.name));
    } catch (err) {
        return { ok: false, current: startDir, parent: parent !== startDir ? parent : null, dirs: [], error: err.message };
    }

    const isCurrentST = fs.existsSync(path.join(startDir, 'server.js')) && fs.existsSync(path.join(startDir, 'package.json'));
    return {
        ok: true,
        current: startDir,
        parent: parent !== startDir ? parent : null,
        isCurrentST,
        dirs,
    };
}

/**
 * Auto-discovers SillyTavern installations across Windows drives or Android Termux / Linux dirs.
 */
export async function autoFindSillyTavern(disks = []) {
    const candidates = new Set();
    const home = os.homedir();

    if (process.platform === 'win32') {
        const drives = disks.length ? disks.map(d => d.drive) : ['C:', 'D:', 'E:', 'F:'];
        const subPatterns = [
            'SillyTavern',
            'ST\\SillyTavern',
            'ST',
            'SillyTavern-Launcher\\SillyTavern',
            'AI\\SillyTavern',
            'Games\\SillyTavern',
            'Apps\\SillyTavern',
        ];
        for (const drv of drives) {
            for (const sub of subPatterns) {
                candidates.add(`${drv}\\${sub}`);
            }
        }
        for (const sub of ['SillyTavern', 'Desktop\\SillyTavern', 'Documents\\SillyTavern', 'Downloads\\SillyTavern', 'ST\\SillyTavern']) {
            candidates.add(path.join(home, sub));
        }
    } else if (process.platform === 'darwin') {
        const macSubs = [
            'SillyTavern',
            'sillytavern',
            'Desktop/SillyTavern',
            'Documents/SillyTavern',
            'Downloads/SillyTavern',
            'Applications/SillyTavern',
            'Projects/SillyTavern',
            'Developer/SillyTavern',
            'ST',
            'ST/SillyTavern',
            'SillyTavern-Launcher/SillyTavern',
            'Desktop/SillyTavern-Launcher/SillyTavern',
            'Documents/SillyTavern-Launcher/SillyTavern',
        ];
        for (const sub of macSubs) {
            candidates.add(path.join(home, sub));
        }
        candidates.add('/Applications/SillyTavern');
        candidates.add(path.resolve(process.cwd(), '..', 'SillyTavern'));
    } else {
        const isAndroid = isAndroidEnv();
        const unixSubs = [
            'SillyTavern',
            'sillytavern',
            'ST',
            'ST/SillyTavern',
            'SillyTavern-Launcher/SillyTavern',
            ...(isAndroid
                ? ['storage/shared/SillyTavern', 'storage/downloads/SillyTavern']
                : ['Desktop/SillyTavern', 'Documents/SillyTavern', 'Downloads/SillyTavern']),
        ];
        for (const sub of unixSubs) {
            candidates.add(path.join(home, sub));
        }
        if (isAndroid) {
            for (const abs of ['/sdcard/SillyTavern', '/sdcard/ST/SillyTavern', '/sdcard/Download/SillyTavern']) {
                candidates.add(abs);
            }
        }
        // Also check parent directory of tool
        candidates.add(path.resolve(process.cwd(), '..', 'SillyTavern'));
    }

    const found = [];
    for (const dir of candidates) {
        try {
            if (fs.existsSync(path.join(dir, 'server.js')) && fs.existsSync(path.join(dir, 'package.json'))) {
                const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
                if ((pkg.name || '').toLowerCase() === 'sillytavern') {
                    found.push({ path: dir, version: pkg.version || 'unknown' });
                }
            }
        } catch {}
    }
    return found;
}

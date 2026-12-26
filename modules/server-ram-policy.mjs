// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import {
    clampCustomSubCacheCaps,
    computeServerRamBounds,
    computeSubCacheCaps,
    getServerCachePolicy,
    getSubCacheMaxLimits,
    SERVER_CACHE_POLICY_TABLE,
} from '../templates/st-server-ram-core.js';

export {
    clampCustomSubCacheCaps,
    computeServerRamBounds,
    computeSubCacheCaps,
    getServerCachePolicy,
    getSubCacheMaxLimits,
    SERVER_CACHE_POLICY_TABLE,
};

export const COMPILE_CACHE_DIR_NAME = 'v8_compile_cache';

export const WIN32_DISABLE_QUICKEDIT_PS =
    "try{$a=[AppDomain]::CurrentDomain.DefineDynamicAssembly((New-Object Reflection.AssemblyName 'Q'),[Reflection.Emit.AssemblyBuilderAccess]::Run).DefineDynamicModule('M').DefineType('K',[Reflection.TypeAttributes]::Public);$f=[Reflection.MethodAttributes]'Public,Static,PinvokeImpl';$cc=[Reflection.CallingConventions]::Standard;$nc=[Runtime.InteropServices.CallingConvention]::Winapi;$cs=[Runtime.InteropServices.CharSet]::Auto;$ps=[Reflection.MethodImplAttributes]::PreserveSig;$m1=$a.DefinePInvokeMethod('GetStdHandle','kernel32.dll',$f,$cc,[IntPtr],[type[]]@([int]),$nc,$cs);$m1.SetImplementationFlags($m1.GetMethodImplementationFlags() -bor $ps);$m2=$a.DefinePInvokeMethod('GetConsoleMode','kernel32.dll',$f,$cc,[bool],[type[]]@([IntPtr],[uint32].MakeByRefType()),$nc,$cs);$m2.SetImplementationFlags($m2.GetMethodImplementationFlags() -bor $ps);$m3=$a.DefinePInvokeMethod('SetConsoleMode','kernel32.dll',$f,$cc,[bool],[type[]]@([IntPtr],[uint32]),$nc,$cs);$m3.SetImplementationFlags($m3.GetMethodImplementationFlags() -bor $ps);$t=$a.CreateType();$h=$t::GetStdHandle(-10);[uint32]$m=0;if($t::GetConsoleMode($h,[ref]$m)){[void]$t::SetConsoleMode($h,[uint32](($m -band -bnot 64) -bor 128))}}catch{}";

/** @type {readonly [string]} */
export const WIN32_DISABLE_QUICKEDIT_BAT_LINES = Object.freeze([
    `if /i not "%ST_LAGFIX_KEEP_QUICKEDIT%"=="1" powershell -NoProfile -NonInteractive -Command "${WIN32_DISABLE_QUICKEDIT_PS}" >nul 2>&1`,
]);

/**
 * Resolves the shared V8 compile cache directory inside a SillyTavern installation.
 */
export function getCompileCacheDir(rootDir) {
    return path.join(path.resolve(String(rootDir || process.cwd())), 'data', '_cache', COMPILE_CACHE_DIR_NAME);
}

/**
 * Clamps requested Node/Bun heap ceiling strictly within safe hardware limits.
 */
export function clampServerRamMB(requestedMB, rec = {}, fallbackMB = 4096) {
    const maxSafeMB = Number(rec?.serverMaxRamSafeMB) || Number(rec?.maxSafeMB) || 8192;
    const minSafeMB = Number(rec?.serverMaxRamMinMB) || Number(rec?.minMB) || 512;
    const base = Number(requestedMB) || Number(rec?.v8MaxOldSpaceMB) || Number(rec?.recMB) || Number(fallbackMB) || 4096;
    const reqRam = Math.round(base);
    const clampedRamMB = Math.max(minSafeMB, Math.min(maxSafeMB, reqRam));
    return {
        clampedRamMB,
        wasClamped: reqRam > maxSafeMB,
        maxSafeMB,
        minSafeMB,
    };
}

/**
 * Reads persisted st-server-ram.json safely if present.
 */
export function readServerRamConfig(stPath) {
    try {
        const p = path.join(path.resolve(String(stPath || '')), 'st-server-ram.json');
        if (!fs.existsSync(p)) return null;
        return JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch {
        return null;
    }
}

/**
 * Atomically writes st-server-ram.json when mode === 'custom', or deletes it when reverting to auto mode.
 */
export function writeServerRamConfig(stPath, cfgObj) {
    const root = path.resolve(String(stPath || ''));
    if (!fs.existsSync(path.join(root, 'server.js'))) return false;
    const p = path.join(root, 'st-server-ram.json');
    try {
        if (!cfgObj || cfgObj.mode !== 'custom') {
            if (fs.existsSync(p)) fs.unlinkSync(p);
            return true;
        }
        const tmp = `${p}.tmp-${process.pid}-${Date.now()}`;
        fs.writeFileSync(tmp, JSON.stringify(cfgObj, null, 2), 'utf8');
        fs.renameSync(tmp, p);
        return true;
    } catch {
        return false;
    }
}

/**
 * Computes V8 young-gen semi-space size (MB) for PC Node launchers only; returns null on Android.
 * @param {{ totalRamGB?: number, maxRamMB?: number, isAndroid?: boolean }} [opts]
 * @returns {32 | 64 | null}
 */
export function getSemiSpaceSizeMB({ totalRamGB, maxRamMB = 4096, isAndroid = false } = {}) {
    if (isAndroid) return null;
    const ramGB = Number(totalRamGB);
    if (Number.isFinite(ramGB) && ramGB > 0) {
        return ramGB >= 16 ? 64 : 32;
    }
    return Number(maxRamMB) >= 4096 ? 64 : 32;
}

/**
 * Builds Start-Fast-Node.bat for Windows Node.js execution with V8 heap ceiling and compile cache.
 * @param {number} [uvThreads]
 * @param {number} [maxRamMB]
 * @param {{ totalRamGB?: number }} [opts]
 * @returns {string}
 */
export function buildStartFastNodeBat(uvThreads = 8, maxRamMB = 4096, opts = {}) {
    const n = Math.max(4, Math.min(16, Number(uvThreads) || 8));
    const ram = Math.max(1024, Math.min(24576, Math.round(Number(maxRamMB) || 4096)));
    const semiSpaceMB = getSemiSpaceSizeMB({ totalRamGB: opts.totalRamGB, maxRamMB: ram, isAndroid: false });
    const nodeOpts = semiSpaceMB
        ? `--max-old-space-size=${ram} --max-semi-space-size=${semiSpaceMB}`
        : `--max-old-space-size=${ram}`;
    return [
        '@echo off',
        'chcp 65001 >nul',
        `title SillyTavern (Fast Node ${ram}MB) - ST-LagFix by Thien Ngong Phi Tien`,
        'pushd "%~dp0"',
        ...WIN32_DISABLE_QUICKEDIT_BAT_LINES,
        'set NODE_ENV=production',
        `set UV_THREADPOOL_SIZE=${n}`,
        `set NODE_OPTIONS=${nodeOpts}`,
        `set ST_SERVER_RAM_BUDGET_MB=${ram}`,
        `set "NODE_COMPILE_CACHE=%~dp0data\\_cache\\${COMPILE_CACHE_DIR_NAME}"`,
        'echo ==============================================================',
        `echo   SillyTavern Fast Mode - Node.js + ${n} luong I/O + Tran RAM ${ram} MB + V8 Compile Cache`,
        'echo   ST-LagFix Optimizer - Tac gia: Thiên Ngỗng Phi Tiên',
        'echo   [Bao ve] Da tu dong tat QuickEdit CMD/PowerShell (chong treo khi bam cua so den)',
        'echo ==============================================================',
        'node server.js %*',
        'pause',
        'popd',
    ].join('\r\n') + '\r\n';
}

/**
 * @param {number | null} [v8MaxOldSpaceMB]
 * @param {number} [uvThreads]
 * @param {{ isMac?: boolean, isAndroid?: boolean, isCommand?: boolean, totalRamGB?: number }} [opts]
 * @returns {string}
 */
export function buildStartFastSh(v8MaxOldSpaceMB = null, uvThreads = 4, opts = {}) {
    const isMac = Boolean(opts.isMac);
    const isAndroid = Boolean(opts.isAndroid);
    const isCommand = Boolean(opts.isCommand);
    const n = Math.max(4, Math.min(16, Number(uvThreads) || (isAndroid ? 4 : 8)));
    const ram = (v8MaxOldSpaceMB && Number(v8MaxOldSpaceMB) >= 256) ? Math.round(Number(v8MaxOldSpaceMB)) : null;
    const semiSpaceMB = getSemiSpaceSizeMB({ totalRamGB: opts.totalRamGB, maxRamMB: ram ?? 4096, isAndroid });
    const lines = [
        '#!/usr/bin/env bash',
        '# ST-LagFix Optimizer — Tác giả: Thiên Ngỗng Phi Tiên',
        isMac
            ? '# Khoi dong nhanh SillyTavern cho macOS (Apple Silicon & Intel)'
            : '# Khoi dong nhanh SillyTavern cho Android Termux / Linux',
        'set -uo pipefail',
        'SCRIPT_DIR="$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)" || exit 1',
        'cd "$SCRIPT_DIR" || exit 1',
        'export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.bun/bin:$HOME/.volta/bin:$HOME/.fnm/current/bin:$HOME/.asdf/shims:$HOME/.local/share/mise/shims:$PATH"',
        'if ! command -v node >/dev/null 2>&1 && [ -s "$HOME/.nvm/nvm.sh" ]; then',
        '    export NVM_DIR="$HOME/.nvm"',
        '    . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1 || true',
        'fi',
        'if ! command -v node >/dev/null 2>&1; then',
        '    echo "=============================================================="',
        '    echo "[LOI] Khong tim thay Node.js!"',
        isMac
            ? '    echo "Hay cai Node.js v26.14.0+ tai https://nodejs.org/ hoac: brew install node"'
            : '    echo "Hay cai Node.js LTS (Termux: pkg install nodejs-lts -y)"',
        '    echo "=============================================================="',
        ...(isCommand ? ['    read -n 1 -s -r -p "Nhan phim bat ky de dong..."', '    echo ""'] : []),
        '    exit 1',
        'fi',
        'NODE_VER="$(node -v 2>/dev/null || echo unknown)"',
        'if [ ! -d "node_modules" ] && command -v npm >/dev/null 2>&1; then',
        '    echo "[ST-LagFix] Phat hien chua co node_modules — dang cai tu dong lan dau..."',
        '    NODE_ENV=production npm install --no-save --no-audit --no-fund --loglevel=error --no-progress --omit=dev --ignore-scripts',
        'fi',
        'export NODE_ENV=production',
        `export UV_THREADPOOL_SIZE=${n}`,
        `export NODE_COMPILE_CACHE="$PWD/data/_cache/${COMPILE_CACHE_DIR_NAME}"`,
    ];
    if (ram) {
        const nodeOpts = semiSpaceMB
            ? `--max-old-space-size=${ram} --max-semi-space-size=${semiSpaceMB}`
            : `--max-old-space-size=${ram}`;
        lines.push(`export NODE_OPTIONS="${nodeOpts}"`);
        lines.push(`export ST_SERVER_RAM_BUDGET_MB=${ram}`);
    } else if (semiSpaceMB) {
        lines.push(`export NODE_OPTIONS="--max-semi-space-size=${semiSpaceMB}"`);
    }
    if (!isMac) {
        lines.push(
            'if command -v termux-wake-lock >/dev/null 2>&1; then',
            '    termux-wake-lock',
            '    trap "termux-wake-unlock >/dev/null 2>&1 || true" EXIT INT TERM',
            '    echo "[ST-LagFix] Da bat termux-wake-lock chong Android tat ngam server."',
            'fi',
        );
    }
    lines.push(
        'echo "=============================================================="',
        `echo "  SillyTavern Fast Mode (${isMac ? 'macOS ' : ''}Node $NODE_VER, UV_THREADPOOL_SIZE=${n}${ram ? `, RAM ${ram}MB` : ''}, V8 Compile Cache)"`,
        'echo "  ST-LagFix Optimizer - Tac gia: Thiên Ngỗng Phi Tiên"',
        'echo "=============================================================="',
        'node server.js ${1+"$@"}',
    );
    if (isCommand) {
        lines.push(
            'EXIT_CODE=$?',
            'if [ "$EXIT_CODE" -ne 0 ]; then',
            '    echo ""',
            '    echo "[THONG BAO] SillyTavern da dung voi ma loi $EXIT_CODE."',
            '    read -n 1 -s -r -p "Nhan phim bat ky de dong..."',
            '    echo ""',
            'fi',
            'exit $EXIT_CODE',
        );
    }
    lines.push('');
    return lines.join('\n');
}

/**
 * Builds start-bun.sh / Start-Bun.command for macOS and Linux.
 */
export function buildStartBunSh(uvThreads = 8, maxRamMB = 4096, opts = {}) {
    const isMac = Boolean(opts.isMac);
    const isCommand = Boolean(opts.isCommand);
    const n = Math.max(4, Math.min(16, Number(uvThreads) || 8));
    const ram = Math.max(1024, Math.min(24576, Math.round(Number(maxRamMB) || 4096)));
    const ramBytes = ram * 1048576;
    const lines = [
        '#!/usr/bin/env bash',
        '# ST-LagFix Optimizer — Tác giả: Thiên Ngỗng Phi Tiên',
        isMac
            ? '# Khoi dong nhanh SillyTavern bang Bun cho macOS (Apple Silicon & Intel)'
            : '# Khoi dong nhanh SillyTavern bang Bun cho Linux / Unix',
        'set -uo pipefail',
        'SCRIPT_DIR="$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)" || exit 1',
        'cd "$SCRIPT_DIR" || exit 1',
        'export PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"',
        'export NODE_ENV=production',
        `export UV_THREADPOOL_SIZE=${n}`,
        `export ST_SERVER_RAM_BUDGET_MB=${ram}`,
        `export BUN_JSC_gcMaxHeapSize=${ramBytes}`,
        'BUN_BIN=""',
        'if [ -x "$HOME/.bun/bin/bun" ]; then BUN_BIN="$HOME/.bun/bin/bun";',
        'elif [ -x "/opt/homebrew/bin/bun" ]; then BUN_BIN="/opt/homebrew/bin/bun";',
        'elif [ -x "/usr/local/bin/bun" ]; then BUN_BIN="/usr/local/bin/bun";',
        'elif command -v bun >/dev/null 2>&1; then BUN_BIN="$(command -v bun)"; fi',
        'if [ -z "$BUN_BIN" ]; then',
        '    echo "=============================================================="',
        '    echo "[THONG BAO] May chua cai Bun!"',
        '    echo "Hay mo ST-LagFix Optimizer va bam \\"Cai dat Bun tu dong\\","',
        '    echo "hoac chay lenh trong Terminal: curl -fsSL https://bun.sh/install | bash"',
        isMac
            ? '    echo "Hoac dung Start-Fast-Node.command / start-fast.sh de chay bang Node.js nhe."'
            : '    echo "Hoac dung start-fast.sh de chay bang Node.js nhe."',
        '    echo "=============================================================="',
        ...(isCommand ? ['    read -n 1 -s -r -p "Nhan phim bat ky de dong..."', '    echo ""'] : []),
        '    exit 1',
        'fi',
        'BUN_VER="$("$BUN_BIN" --version 2>/dev/null || echo unknown)"',
        'if [ ! -d "node_modules" ]; then',
        '    echo "[ST-LagFix] Phat hien chua co node_modules — dang cai tu dong lan dau..."',
        '    "$BUN_BIN" install --production || npm install --no-save --no-audit --no-fund --loglevel=error --no-progress --omit=dev --ignore-scripts',
        'fi',
        'echo "=============================================================="',
        `echo "  SillyTavern Fast Mode (${isMac ? 'macOS ' : ''}Bun v$BUN_VER + ${n} luong I/O + Tran RAM ${ram} MB)"`,
        'echo "  ST-LagFix Optimizer - Tac gia: Thiên Ngỗng Phi Tiên"',
        'echo "=============================================================="',
        '"$BUN_BIN" server.js ${1+"$@"}',
    ];
    if (isCommand) {
        lines.push(
            'EXIT_CODE=$?',
            'if [ "$EXIT_CODE" -ne 0 ]; then',
            '    echo ""',
            '    echo "[THONG BAO] SillyTavern (Bun) da dung voi ma loi $EXIT_CODE."',
            '    read -n 1 -s -r -p "Nhan phim bat ky de dong..."',
            '    echo ""',
            'fi',
            'exit $EXIT_CODE',
        );
    }
    lines.push('');
    return lines.join('\n');
}

/**
 * Builds Start-Bun.bat for Windows Bun execution.
 */
export function buildStartBunBat(uvThreads = 8, maxRamMB = 4096) {
    const n = Math.max(4, Math.min(16, Number(uvThreads) || 8));
    const ram = Math.max(1024, Math.min(24576, Math.round(Number(maxRamMB) || 4096)));
    const ramBytes = ram * 1048576;
    return [
        '@echo off',
        'chcp 65001 >nul',
        `title SillyTavern (Fast Bun ${ram}MB) - ST-LagFix by Thien Ngong Phi Tien`,
        'pushd "%~dp0"',
        ...WIN32_DISABLE_QUICKEDIT_BAT_LINES,
        'set NODE_ENV=production',
        `set UV_THREADPOOL_SIZE=${n}`,
        `set ST_SERVER_RAM_BUDGET_MB=${ram}`,
        `set BUN_JSC_gcMaxHeapSize=${ramBytes}`,
        'echo ==============================================================',
        `echo   SillyTavern Fast Mode - Bun + ${n} luong I/O + Tran RAM ${ram} MB`,
        'echo   ST-LagFix Optimizer - Tac gia: Thiên Ngỗng Phi Tiên',
        'echo   [Bao ve] Da tu dong tat QuickEdit CMD/PowerShell (chong treo khi bam cua so den)',
        'echo ==============================================================',
        'set "BUN_EXE=%USERPROFILE%\\.bun\\bin\\bun.exe"',
        'if exist "%BUN_EXE%" goto :run_user_bun',
        'where bun >nul 2>nul',
        'if not errorlevel 1 goto :run_path_bun',
        'echo ==============================================================',
        'echo [THONG BAO] May chua cai Bun!',
        'echo Hay mo ST-LagFix Optimizer va bam "Cai dat Bun tu dong",',
        'echo hoac dung file Start-Fast-Node.bat de chay bang Node.js nhe.',
        'echo ==============================================================',
        'pause',
        'popd',
        'exit /b 1',
        ':run_user_bun',
        '"%BUN_EXE%" server.js %*',
        'pause',
        'popd',
        'exit /b 0',
        ':run_path_bun',
        'bun server.js %*',
        'pause',
        'popd',
        'exit /b 0',
    ].join('\r\n') + '\r\n';
}

export function buildUpdateStSafeBat() {
    return [
        '@echo off',
        'chcp 65001 >nul',
        'title Cap nhat SillyTavern An Toan - ST-LagFix by Thien Ngong Phi Tien',
        'pushd "%~dp0"',
        ...WIN32_DISABLE_QUICKEDIT_BAT_LINES,
        'if not exist ".git" (',
        '    echo [THONG BAO] Thu muc SillyTavern nay khong dung Git (.git).',
        '    echo Hay cap nhat thu cong roi chay lai ST-LagFix Optimizer.',
        '    pause',
        '    popd',
        '    exit /b 1',
        ')',
        'echo ==============================================================',
        'echo   Cap nhat SillyTavern An Toan (chi dung git pull --ff-only)',
        'echo   Chi tra sach file loi truoc khi cap nhat.',
        'echo   Tuyet doi KHONG dung vao data\\, chat, card, config.yaml!',
        'echo ==============================================================',
        'git checkout HEAD -- server.js src public/index.html public/script.js public/scripts ":(exclude)public/scripts/extensions/third-party"',
        'if errorlevel 1 (',
        '    echo [LOI] Khong tra sach duoc file loi tu HEAD. Hay dong ST va dung nut "Cuu xung dot Git" trong ST-LagFix Optimizer.',
        '    pause',
        '    popd',
        '    exit /b 1',
        ')',
        'git pull --ff-only',
        'if errorlevel 1 (',
        '    echo [LOI] git pull --ff-only that bai. Kiem tra mang hoac nhanh Git.',
        '    pause',
        '    popd',
        '    exit /b 1',
        ')',
        'set NODE_ENV=production',
        'call npm install --no-save --no-audit --no-fund --loglevel=error --no-progress --omit=dev --ignore-scripts',
        'echo ==============================================================',
        'echo [HOAN TAT] SillyTavern da cap nhat sach khong xung dot Git!',
        'echo Buoc tiep theo: mo ST-LagFix Optimizer -> Quet -> Ap Dung Toi Uu Ngay',
        'echo (de ap lai cac ban toi uu len phien ban SillyTavern moi).',
        'echo ==============================================================',
        'pause',
        'popd',
        'exit /b 0',
    ].join('\r\n') + '\r\n';
}

export function buildUpdateStSafeSh() {
    return [
        '#!/usr/bin/env bash',
        'set -euo pipefail',
        'cd "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
        'if [ ! -d .git ]; then',
        '    echo "[THONG BAO] Thu muc SillyTavern nay khong dung Git (.git)."',
        '    exit 1',
        'fi',
        'echo "=============================================================="',
        'echo "  Cap nhat SillyTavern An Toan (chi dung git pull --ff-only)"',
        'echo "  Chi tra sach file loi truoc khi cap nhat."',
        'echo "  Tuyet doi KHONG dung vao data/, chat, card, config.yaml!"',
        'echo "=============================================================="',
        'git checkout HEAD -- server.js src public/index.html public/script.js public/scripts ":(exclude)public/scripts/extensions/third-party"',
        'git pull --ff-only',
        'NODE_ENV=production npm install --no-save --no-audit --no-fund --loglevel=error --no-progress --omit=dev --ignore-scripts',
        'echo "[HOAN TAT] Hay mo ST-LagFix Optimizer -> Quet -> Ap Dung Toi Uu Ngay de ap lai ban toi uu!"',
        '',
    ].join('\n');
}

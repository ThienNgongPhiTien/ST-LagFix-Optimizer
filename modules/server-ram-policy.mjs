import fs from 'node:fs';
import path from 'node:path';

export const COMPILE_CACHE_DIR_NAME = 'v8_compile_cache';

/**
 * Resolves the shared V8 compile cache directory inside a SillyTavern installation.
 */
export function getCompileCacheDir(rootDir) {
    return path.join(path.resolve(String(rootDir || process.cwd())), 'data', '_cache', COMPILE_CACHE_DIR_NAME);
}

/**
 * Computes safe hardware-aware Server heap bounds & recommended ceiling using rounded GB tiers
 * so 7.8 GB laptops classify identically across Desktop scanner, live server, and launchers.
 */
export function computeServerRamBounds({ totalRamGB = 8, isAndroid = false } = {}) {
    const rawRamGB = Number(totalRamGB);
    const tierRamGB = Math.max(1, Math.round(Number.isFinite(rawRamGB) && rawRamGB > 0 ? rawRamGB : 8));
    const androidFlag = Boolean(isAndroid);
    const minMB = androidFlag ? 512 : 1024;
    const stepMB = androidFlag ? 128 : 512;

    let recMB = 4096;
    let maxSafeMB = 8192;

    if (androidFlag) {
        maxSafeMB = Math.max(512, Math.min(2048, Math.floor((tierRamGB * 1024 * 0.35) / 128) * 128));
        recMB = tierRamGB < 6 ? 512 : (tierRamGB < 8 ? 768 : (tierRamGB < 11 ? 1024 : 1536));
    } else if (tierRamGB < 8) {
        recMB = 1536;
        maxSafeMB = 2048;
    } else if (tierRamGB < 12) {
        recMB = 2048;
        maxSafeMB = 3584;
    } else if (tierRamGB < 24) {
        recMB = 4096;
        maxSafeMB = 8192;
    } else if (tierRamGB < 48) {
        recMB = 6144;
        maxSafeMB = 16384;
    } else {
        recMB = 8192;
        maxSafeMB = 24576;
    }

    recMB = Math.min(maxSafeMB, Math.max(minMB, recMB));

    return {
        isAndroid: androidFlag,
        totalRamGB: Number.isFinite(rawRamGB) && rawRamGB > 0 ? rawRamGB : tierRamGB,
        tierRamGB,
        minMB,
        recMB,
        maxSafeMB,
        stepMB,
    };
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

const SERVER_CACHE_POLICY_TABLE = Object.freeze({
    android: Object.freeze({
        isAndroid: true,
        ratios: Object.freeze({ chats: 0.12, worldinfo: 0.06, thumbnails: 0.03, presets: 0.04, tokenizers: 4 }),
        minCaps: Object.freeze({ chatsMB: 16, worldinfoBooks: 30, thumbnailsMB: 12, presetsMB: 16, tokenizersMax: 3000 }),
        maxCaps: Object.freeze({ chatsMB: 256, worldinfoBooks: 300, thumbnailsMB: 96, presetsMB: 128, tokenizersMax: 20000 }),
        autoMaxCaps: Object.freeze({ chatsMB: 256, worldinfoBooks: 200, thumbnailsMB: 64, presetsMB: 96, tokenizersMax: 16000 }),
        steps: Object.freeze({ chatsMB: 16, worldinfoBooks: 10, thumbnailsMB: 8, presetsMB: 16, tokenizersMax: 1000 }),
        chatsBudgetRatio: 0.35,
        chatsBudgetMinMB: 32,
        customHeadroomDivisor: 0.55,
    }),
    desktop: Object.freeze({
        isAndroid: false,
        ratios: Object.freeze({ chats: 0.25, worldinfo: 0.08, thumbnails: 0.04, presets: 0.06, tokenizers: 6 }),
        minCaps: Object.freeze({ chatsMB: 64, worldinfoBooks: 60, thumbnailsMB: 16, presetsMB: 32, tokenizersMax: 4000 }),
        maxCaps: Object.freeze({ chatsMB: 4096, worldinfoBooks: 1500, thumbnailsMB: 512, presetsMB: 1024, tokenizersMax: 100000 }),
        autoMaxCaps: Object.freeze({ chatsMB: 4096, worldinfoBooks: 1500, thumbnailsMB: 512, presetsMB: 1024, tokenizersMax: 100000 }),
        steps: Object.freeze({ chatsMB: 64, worldinfoBooks: 10, thumbnailsMB: 8, presetsMB: 16, tokenizersMax: 2000 }),
        chatsBudgetRatio: 0.65,
        chatsBudgetMinMB: 128,
        customHeadroomDivisor: 0.72,
    }),
});

/**
 * Returns the canonical 5-cache policy table for Android or Desktop ST servers.
 */
export function getServerCachePolicy(isAndroid = false) {
    return isAndroid ? SERVER_CACHE_POLICY_TABLE.android : SERVER_CACHE_POLICY_TABLE.desktop;
}

/**
 * Computes auto-proportioned per-subsystem RAM cache budgets for a given total server RAM ceiling.
 */
export function computeSubCacheCaps(budgetMB, isAndroid = false) {
    const b = Math.max(isAndroid ? 512 : 1024, Number(budgetMB) || (isAndroid ? 1024 : 4096));
    const pol = getServerCachePolicy(isAndroid);
    return {
        chatsMB: Math.max(pol.minCaps.chatsMB, Math.min(pol.autoMaxCaps.chatsMB, Math.round(b * pol.ratios.chats))),
        worldinfoBooks: Math.max(pol.minCaps.worldinfoBooks, Math.min(pol.autoMaxCaps.worldinfoBooks, Math.round(b * pol.ratios.worldinfo))),
        thumbnailsMB: Math.max(pol.minCaps.thumbnailsMB, Math.min(pol.autoMaxCaps.thumbnailsMB, Math.round(b * pol.ratios.thumbnails))),
        presetsMB: Math.max(pol.minCaps.presetsMB, Math.min(pol.autoMaxCaps.presetsMB, Math.round(b * pol.ratios.presets))),
        tokenizersMax: Math.max(pol.minCaps.tokenizersMax, Math.min(pol.autoMaxCaps.tokenizersMax, Math.round(b * pol.ratios.tokenizers))),
    };
}

/**
 * Returns maximum safe manual override bounds per subsystem cache for Android vs Desktop.
 */
export function getSubCacheMaxLimits(budgetMB, isAndroid = false) {
    const b = Math.max(512, Number(budgetMB) || (isAndroid ? 1024 : 4096));
    const pol = getServerCachePolicy(isAndroid);
    return {
        chatsMB: Math.min(pol.maxCaps.chatsMB, Math.max(pol.chatsBudgetMinMB, Math.floor(b * pol.chatsBudgetRatio))),
        worldinfoBooks: pol.maxCaps.worldinfoBooks,
        thumbnailsMB: pol.maxCaps.thumbnailsMB,
        presetsMB: pol.maxCaps.presetsMB,
        tokenizersMax: pol.maxCaps.tokenizersMax,
    };
}

/**
 * Clamps user-supplied custom sub-cache overrides strictly to platform safe limits.
 */
export function clampCustomSubCacheCaps(rawCaps = {}, budgetMB = 4096, isAndroid = false) {
    const limits = getSubCacheMaxLimits(budgetMB, isAndroid);
    const defaults = computeSubCacheCaps(budgetMB, isAndroid);
    const clampInt = (val, maxCap, fallback) => {
        const n = Math.round(Number(val));
        return Number.isFinite(n) ? Math.max(0, Math.min(maxCap, n)) : Math.min(maxCap, fallback);
    };
    return {
        chatsMB: clampInt(rawCaps?.chatsMB, limits.chatsMB, defaults.chatsMB),
        worldinfoBooks: clampInt(rawCaps?.worldinfoBooks, limits.worldinfoBooks, defaults.worldinfoBooks),
        thumbnailsMB: clampInt(rawCaps?.thumbnailsMB, limits.thumbnailsMB, defaults.thumbnailsMB),
        presetsMB: clampInt(rawCaps?.presetsMB, limits.presetsMB, defaults.presetsMB),
        tokenizersMax: clampInt(rawCaps?.tokenizersMax, limits.tokenizersMax, defaults.tokenizersMax),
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
 * Builds Start-Fast-Node.bat for Windows Node.js execution with V8 heap ceiling and compile cache.
 */
export function buildStartFastNodeBat(uvThreads = 8, maxRamMB = 4096) {
    const n = Math.max(4, Math.min(16, Number(uvThreads) || 8));
    const ram = Math.max(1024, Math.min(24576, Math.round(Number(maxRamMB) || 4096)));
    return [
        '@echo off',
        'chcp 65001 >nul',
        `title SillyTavern (Fast Node ${ram}MB) - ST-LagFix by Thien Ngong Phi Tien`,
        'pushd "%~dp0"',
        'set NODE_ENV=production',
        `set UV_THREADPOOL_SIZE=${n}`,
        `set NODE_OPTIONS=--max-old-space-size=${ram}`,
        `set ST_SERVER_RAM_BUDGET_MB=${ram}`,
        `set "NODE_COMPILE_CACHE=%~dp0data\\_cache\\${COMPILE_CACHE_DIR_NAME}"`,
        'echo ==============================================================',
        `echo   SillyTavern Fast Mode - Node.js + ${n} luong I/O + Tran RAM ${ram} MB + V8 Compile Cache`,
        'echo   ST-LagFix Optimizer - Tac gia: Thiên Ngỗng Phi Tiên',
        'echo   [Meo] Khong bam chon chu trong cua so den (tranh tam dung ST)',
        'echo ==============================================================',
        'node server.js %*',
        'pause',
        'popd',
    ].join('\r\n') + '\r\n';
}

/**
 * Builds start-fast.sh / Start-Fast-Node.command for macOS, Linux, and Android Termux.
 */
export function buildStartFastSh(v8MaxOldSpaceMB = null, uvThreads = 4, opts = {}) {
    const isMac = Boolean(opts.isMac);
    const isAndroid = Boolean(opts.isAndroid);
    const isCommand = Boolean(opts.isCommand);
    const n = Math.max(4, Math.min(16, Number(uvThreads) || (isAndroid ? 4 : 8)));
    const ram = (v8MaxOldSpaceMB && Number(v8MaxOldSpaceMB) >= 256) ? Math.round(Number(v8MaxOldSpaceMB)) : null;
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
        lines.push(`export NODE_OPTIONS="--max-old-space-size=${ram}"`);
        lines.push(`export ST_SERVER_RAM_BUDGET_MB=${ram}`);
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
        'set NODE_ENV=production',
        `set UV_THREADPOOL_SIZE=${n}`,
        `set ST_SERVER_RAM_BUDGET_MB=${ram}`,
        `set BUN_JSC_gcMaxHeapSize=${ramBytes}`,
        'echo ==============================================================',
        `echo   SillyTavern Fast Mode - Bun + ${n} luong I/O + Tran RAM ${ram} MB`,
        'echo   ST-LagFix Optimizer - Tac gia: Thiên Ngỗng Phi Tiên',
        'echo   [Meo] Khong bam chon chu trong cua so den (tranh tam dung ST)',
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

// @ts-check
import { PATCH_ANCHOR_MARKERS } from './shared-constants.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ST_SPEEDBOOST_FILES } from './st-workspace.mjs';
import { CORE_PATCH_UNITS } from './patch-units.mjs';
import { hasGitConflictMarkers } from './vanilla-baseline.mjs';

const OPT_ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const _shippedTemplateCache = new Map();

/**
 * @param {string} relPath
 * @returns {string | Buffer | null}
 */
function readShippedTemplate(relPath) {
    if (_shippedTemplateCache.has(relPath)) return _shippedTemplateCache.get(relPath);
    try {
        const abs = path.join(OPT_ROOT_DIR, relPath);
        const data = relPath.toLowerCase().endsWith('.wasm')
            ? fs.readFileSync(abs)
            : fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n');
        _shippedTemplateCache.set(relPath, data);
        return data;
    } catch {
        return null;
    }
}

/**
 * @param {string | Buffer | null | undefined} installedText
 * @param {string} templateRel
 * @returns {boolean}
 */
export function sidecarUpToDate(installedText, templateRel) {
    if (!installedText) return false;
    const expected = readShippedTemplate(templateRel);
    if (!expected) return true;
    if (templateRel.toLowerCase().endsWith('.wasm')) {
        if (!Buffer.isBuffer(installedText) || !Buffer.isBuffer(expected)) return false;
        return installedText.equals(expected);
    }
    return typeof installedText === 'string' && typeof expected === 'string'
        ? installedText.replace(/\r\n/g, '\n') === expected
        : false;
}

/**
 * @param {string} filePath
 * @returns {Buffer | null}
 */
function readBufferSafe(filePath) {
    try {
        if (!fs.existsSync(filePath)) return null;
        return fs.readFileSync(filePath);
    } catch {
        return null;
    }
}

/**
 * @param {string} filePath
 * @returns {string | null}
 */
export function readTextSafe(filePath) {
    try {
        if (!fs.existsSync(filePath)) return null;
        return fs.readFileSync(filePath, 'utf8');
    } catch {
        return null;
    }
}

function inspectLaunchers(stPath, isAndroid, platform) {
    const isMac = !isAndroid && platform === 'darwin';
    const useUnixLauncher = isAndroid || platform !== 'win32';
    const startFastFile = isMac ? 'Start-Fast-Node.command / start-fast.sh' : (useUnixLauncher ? 'start-fast.sh' : 'Start-Fast-Node.bat');
    const startFastPrimary = useUnixLauncher ? 'start-fast.sh' : 'Start-Fast-Node.bat';
    const startFastFull = path.join(stPath, startFastPrimary);
    const startFastCmdFull = path.join(stPath, 'Start-Fast-Node.command');
    let startFastStatus = 'needs_patch';
    let currentServerRamMB = null;
    if (fs.existsSync(startFastFull)) {
        const fastSrc = readTextSafe(startFastFull) || '';
        const ramMatch = fastSrc.match(/ST_SERVER_RAM_BUDGET_MB=(\d+)/) || fastSrc.match(/--max-old-space-size=(\d+)/);
        if (ramMatch) currentServerRamMB = Number(ramMatch[1]) || null;
        const semiSpaceOk = isAndroid || fastSrc.includes(PATCH_ANCHOR_MARKERS.LAUNCHER_MAX_SEMI_SPACE_FLAG);
        const primaryOk = fastSrc.includes(PATCH_ANCHOR_MARKERS.LAUNCHER_RAM_BUDGET_ENV) && fastSrc.includes(PATCH_ANCHOR_MARKERS.LAUNCHER_COMPILE_CACHE_ENV) &&
            semiSpaceOk &&
            (useUnixLauncher
                ? (fastSrc.includes('/opt/homebrew/bin') && fastSrc.includes('BASH_SOURCE[0]'))
                : (fastSrc.includes(PATCH_ANCHOR_MARKERS.LAUNCHER_UV_THREADPOOL_ENV) && fastSrc.includes(PATCH_ANCHOR_MARKERS.LAUNCHER_MAX_OLD_SPACE_FLAG) && fastSrc.includes(PATCH_ANCHOR_MARKERS.LAUNCHER_QUICKEDIT_GUARD)));
        let cmdOk = true;
        if (isMac) {
            const cmdSrc = readTextSafe(startFastCmdFull) || '';
            cmdOk = Boolean(cmdSrc && cmdSrc.includes(PATCH_ANCHOR_MARKERS.LAUNCHER_RAM_BUDGET_ENV) && cmdSrc.includes(PATCH_ANCHOR_MARKERS.LAUNCHER_COMPILE_CACHE_ENV) && cmdSrc.includes(PATCH_ANCHOR_MARKERS.LAUNCHER_MAX_SEMI_SPACE_FLAG) && cmdSrc.includes('/opt/homebrew/bin') && cmdSrc.includes('BASH_SOURCE[0]'));
        }
        startFastStatus = (primaryOk && cmdOk) ? 'already_applied' : 'needs_patch';
    }
    const startBunFile = isMac ? 'Start-Bun.command / start-bun.sh' : (useUnixLauncher ? 'start-bun.sh' : 'Start-Bun.bat');
    const startBunPrimary = useUnixLauncher ? 'start-bun.sh' : 'Start-Bun.bat';
    const startBunPath = path.join(stPath, startBunPrimary);
    const startBunCmdPath = path.join(stPath, 'Start-Bun.command');
    let startBunStatus = isAndroid ? 'not_applicable' : 'needs_patch';
    if (!isAndroid && fs.existsSync(startBunPath)) {
        const bunSrc = readTextSafe(startBunPath) || '';
        if (!currentServerRamMB) {
            const bunRamMatch = bunSrc.match(/ST_SERVER_RAM_BUDGET_MB=(\d+)/);
            if (bunRamMatch) currentServerRamMB = Number(bunRamMatch[1]) || null;
        }
        const bunPrimaryOk = bunSrc.includes(PATCH_ANCHOR_MARKERS.LAUNCHER_UV_THREADPOOL_ENV) && bunSrc.includes(PATCH_ANCHOR_MARKERS.LAUNCHER_RAM_BUDGET_ENV) && bunSrc.includes(PATCH_ANCHOR_MARKERS.LAUNCHER_BUN_HEAP_ENV) &&
            (useUnixLauncher ? bunSrc.includes('BASH_SOURCE[0]') : bunSrc.includes(PATCH_ANCHOR_MARKERS.LAUNCHER_QUICKEDIT_GUARD));
        let bunCmdOk = true;
        if (isMac) {
            const bunCmdSrc = readTextSafe(startBunCmdPath) || '';
            bunCmdOk = Boolean(bunCmdSrc && bunCmdSrc.includes(PATCH_ANCHOR_MARKERS.LAUNCHER_UV_THREADPOOL_ENV) && bunCmdSrc.includes(PATCH_ANCHOR_MARKERS.LAUNCHER_RAM_BUDGET_ENV) && bunCmdSrc.includes(PATCH_ANCHOR_MARKERS.LAUNCHER_BUN_HEAP_ENV) && bunCmdSrc.includes('BASH_SOURCE[0]'));
        }
        startBunStatus = (bunPrimaryOk && bunCmdOk) ? 'already_applied' : 'needs_patch';
    }
    return { startFastFile, startFastStatus, startBunFile, startBunPrimary, startBunStatus, currentServerRamMB };
}

function inspectSpeedBoostAndProfiler(stPath, read) {
    const extBase = path.join(stPath, 'public', 'scripts', 'extensions', 'third-party');
    const unifiedDir = path.join(extBase, 'ST-SpeedBoost');
    const legacyBoostDir = path.join(extBase, 'ST-MobileBoost');
    const legacyProfDir = path.join(extBase, 'ST-LagProfiler');
    const legacyFoldersPresent = [];
    if (fs.existsSync(legacyBoostDir)) legacyFoldersPresent.push('ST-MobileBoost');
    if (fs.existsSync(legacyProfDir)) legacyFoldersPresent.push('ST-LagProfiler');

    let mobileBoostVersion = null;
    let unifiedInstalled = false;
    if (ST_SPEEDBOOST_FILES.every((f) => fs.existsSync(path.join(unifiedDir, f)))) {
        unifiedInstalled = true;
        try { mobileBoostVersion = JSON.parse(fs.readFileSync(path.join(unifiedDir, 'manifest.json'), 'utf8')).version || '3.0.0'; } catch { mobileBoostVersion = '3.0.0'; }
    } else if (fs.existsSync(path.join(legacyBoostDir, 'index.js'))) {
        try { mobileBoostVersion = JSON.parse(fs.readFileSync(path.join(legacyBoostDir, 'manifest.json'), 'utf8')).version || '2.0.0'; } catch { mobileBoostVersion = '2.0.0'; }
    }

    const mobileBoostUpToDate = ST_SPEEDBOOST_FILES.every((f) => sidecarUpToDate(
        read(`public/scripts/extensions/third-party/ST-SpeedBoost/${f}`),
        `extensions/ST-SpeedBoost/${f}`,
    ));
    const expectedMobileBoostVer = (() => {
        const tpl = readShippedTemplate('extensions/ST-SpeedBoost/manifest.json');
        try { return JSON.parse(typeof tpl === 'string' ? tpl : '{}').version || '10.0.0'; } catch { return '10.0.0'; }
    })();
    const mobileBoostStatus = (unifiedInstalled && mobileBoostVersion === expectedMobileBoostVer && legacyFoldersPresent.length === 0 && mobileBoostUpToDate)
        ? 'already_applied'
        : 'needs_patch';

    let profilerInstalled = unifiedInstalled;
    let profilerVersion = unifiedInstalled ? mobileBoostVersion : null;
    if (!profilerInstalled && fs.existsSync(path.join(legacyProfDir, 'index.js'))) {
        profilerInstalled = true;
        try { profilerVersion = JSON.parse(fs.readFileSync(path.join(legacyProfDir, 'manifest.json'), 'utf8')).version || '1.2.0'; } catch { profilerVersion = '1.2.0'; }
    }
    const hasPipelineProfiler = fs.existsSync(path.join(stPath, 'public/scripts/extensions/third-party/ST-Pipeline-Profiler/index.js'));
    return {
        hasPipelineProfiler,
        mobileBoostStatus,
        mobileBoostVersion,
        legacyFoldersPresent,
        lagProfiler: { installed: profilerInstalled, version: profilerVersion, unified: unifiedInstalled, legacyFolders: legacyFoldersPresent },
    };
}

/**
 * @param {string} stPath
 * @param {boolean} [isAndroid]
 * @param {string} [platform]
 * @param {{ fileCache?: Map<string, any> | null }} [options]
 * @returns {Record<string, any>}
 */
export function inspectCorePatches(stPath, isAndroid = false, platform = process.platform, { fileCache = null } = {}) {
    const _fileCache = fileCache instanceof Map ? fileCache : new Map();
    const conflictCache = new Map();
    let unitConflictFiles = [];
    const read = (rel) => {
        const key = String(rel).replace(/\\/g, '/');
        let content;
        const isBinary = key.toLowerCase().endsWith('.wasm');
        if (_fileCache.has(key)) {
            content = _fileCache.get(key);
        } else {
            content = isBinary ? readBufferSafe(path.join(stPath, rel)) : readTextSafe(path.join(stPath, rel));
            _fileCache.set(key, content);
        }
        if (content !== null && !isBinary && !Buffer.isBuffer(content)) {
            let conflicted = conflictCache.get(key);
            if (conflicted === undefined) {
                conflicted = hasGitConflictMarkers(content);
                conflictCache.set(key, conflicted);
            }
            if (conflicted && !unitConflictFiles.includes(key)) unitConflictFiles.push(key);
        }
        return content;
    };
    const ctx = { stPath, isAndroid, platform, read, sidecarUpToDate };
    const out = {};
    for (const unit of CORE_PATCH_UNITS) {
        unitConflictFiles = [];
        const res = unit.evaluate(ctx);
        if (unitConflictFiles.length > 0) {
            out[unit.statusKey] = 'incompatible';
            if (unit.detailsKey) {
                out[unit.detailsKey] = [`Phát hiện dấu xung đột Git (<<<<<<<) trong ${unitConflictFiles.join(', ')} — cần Cứu xung đột Git 1-Click`];
            }
            continue;
        }
        out[unit.statusKey] = res.status;
        if (unit.detailsKey) out[unit.detailsKey] = Array.isArray(res.details) ? res.details : [];
        if (res.extra && typeof res.extra === 'object') Object.assign(out, res.extra);
    }
    Object.assign(out, inspectLaunchers(stPath, isAndroid, platform));
    Object.assign(out, inspectSpeedBoostAndProfiler(stPath, read));
    return out;
}

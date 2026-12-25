// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { assertInsideRoot, BACKUP_ROOT_NAME, writeFileAtomic } from './patch-primitives.mjs';

export const VANILLA_BASELINE_DIR = '_st_vanilla_baseline';
export const LAGFIX_STATE_FILE = '_st_lagfix_state.json';

const ST_LAGFIX_CORE_MARKER_RE = /ST-LagFix|_stLazyRouterV14|_st[A-Z][A-Za-z0-9_]*|st-v(?:8|9|10|12)-[a-z0-9-]+\.js|st-sqlite-store\.js|worldEntryKeyOptionsMap|extractChunksFast|prewarmCharactersMultiCore|TEMPLATE_INFLIGHT|__stWiVirtV47|content1\.equals\(content2\)|using cached bundle|fallbackCrc32|hasNativeCrc32|_macroCstCache|router\.post\(['"]\/st-list['"]|\/api\/quick-replies\/st-list|\/api\/plugins\/st-lagfix-server\/|let response = await fetch\(['"]\/api\/quick-replies\/list['"]/;
const GIT_CONFLICT_MARKER_RE = /^<{7}(?: [^\r\n]*)?\r?\n[\s\S]*?^={7}\r?\n[\s\S]*?^>{7}(?: [^\r\n]*)?/m;

export function hasGitConflictMarkers(text) {
    return GIT_CONFLICT_MARKER_RE.test(String(text || ''));
}

export function isRecoverableGitCorePath(relPath) {
    const norm = normalizeCoreRelPath(relPath);
    if (!norm) return false;
    return norm === 'public/index.html' || isSafeCoreCodeRelPath(norm);
}

export function normalizeCoreRelPath(relPath) {
    return String(relPath || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
}

/**
 * Allows ONLY SillyTavern core JS/MJS source files — never user `data/`, backups, logs, third-party extensions, or sidecars.
 */
export function isSafeCoreCodeRelPath(relPath) {
    const norm = normalizeCoreRelPath(relPath);
    if (!norm || norm.includes('..') || norm.includes('*')) return false;
    if (/^(?:data|_st_|backups|logs|plugins|cache|node_modules)\//i.test(norm)) return false;
    if (/^public\/scripts\/extensions\/third-party\//i.test(norm)) return false;
    const base = path.posix.basename(norm);
    if (/^st-(?:sqlite-store|v8-|v9-|v10-|v12-)/i.test(base)) return false;
    if (norm === 'src/png/card-worker.js') return false;
    if (norm === 'server.js') return true;
    return /^(?:src|public)\/.*\.(?:js|mjs)$/i.test(norm);
}

export function sha256Normalized(text) {
    const norm = String(text || '').replace(/\r\n/g, '\n');
    return typeof crypto.hash === 'function'
        ? crypto.hash('sha256', norm, 'hex')
        : crypto.createHash('sha256').update(norm, 'utf8').digest('hex');
}

export function isLikelyStLagFixModified(text) {
    return ST_LAGFIX_CORE_MARKER_RE.test(String(text || ''));
}

export function hasGitRepo(stPath) {
    try {
        return fs.existsSync(path.join(path.resolve(String(stPath || '')), '.git'));
    } catch {
        return false;
    }
}

export function readStPackageVersion(stPath) {
    try {
        const pkgPath = path.join(path.resolve(String(stPath || '')), 'package.json');
        if (!fs.existsSync(pkgPath)) return '';
        const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        return typeof parsed?.version === 'string' ? parsed.version.trim() : '';
    } catch {
        return '';
    }
}

export function readGitHeadFile(stPath, relPath) {
    const norm = normalizeCoreRelPath(relPath);
    if (!isSafeCoreCodeRelPath(norm) || !hasGitRepo(stPath)) return null;
    try {
        const out = execFileSync('git', ['show', `HEAD:${norm}`], {
            cwd: path.resolve(String(stPath)),
            encoding: 'utf8',
            maxBuffer: 32 * 1024 * 1024,
            timeout: 4000,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        return typeof out === 'string' && out.length > 0 ? out : null;
    } catch {
        return null;
    }
}

export function loadLagFixState(stPath) {
    const absRoot = path.resolve(String(stPath || ''));
    const statePath = path.join(absRoot, LAGFIX_STATE_FILE);
    try {
        if (!fs.existsSync(statePath)) return { version: 1, toolVersion: '', updatedAt: '', files: {} };
        const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
        return {
            version: 1,
            toolVersion: String(parsed?.toolVersion || ''),
            updatedAt: String(parsed?.updatedAt || ''),
            files: parsed?.files && typeof parsed.files === 'object' ? parsed.files : {},
        };
    } catch {
        return { version: 1, toolVersion: '', updatedAt: '', files: {} };
    }
}

export function saveLagFixState(stPath, nextState) {
    const absRoot = path.resolve(String(stPath || ''));
    const statePath = path.join(absRoot, LAGFIX_STATE_FILE);
    assertInsideRoot(absRoot, statePath);
    writeFileAtomic(statePath, JSON.stringify({
        version: 1,
        toolVersion: String(nextState?.toolVersion || ''),
        stVersion: String(nextState?.stVersion || readStPackageVersion(absRoot)),
        updatedAt: String(nextState?.updatedAt || new Date().toISOString()),
        files: nextState?.files && typeof nextState.files === 'object' ? nextState.files : {},
    }, null, 2));
    return statePath;
}

function loadVaultManifest(absRoot) {
    const manifestPath = path.join(absRoot, VANILLA_BASELINE_DIR, 'manifest.json');
    try {
        if (!fs.existsSync(manifestPath)) return { version: 1, stVersion: readStPackageVersion(absRoot), files: {} };
        const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        return {
            version: 1,
            stVersion: String(parsed?.stVersion || readStPackageVersion(absRoot)),
            files: parsed?.files && typeof parsed.files === 'object' ? parsed.files : {},
        };
    } catch {
        return { version: 1, stVersion: readStPackageVersion(absRoot), files: {} };
    }
}

export function captureVanillaBaseline(stPath, relPath, content, source = 'unknown') {
    const norm = normalizeCoreRelPath(relPath);
    if (!isSafeCoreCodeRelPath(norm) || typeof content !== 'string' || hasGitConflictMarkers(content)) return false;
    const absRoot = path.resolve(String(stPath || ''));
    const vaultRoot = path.join(absRoot, VANILLA_BASELINE_DIR);
    const dest = path.join(vaultRoot, 'files', norm);
    assertInsideRoot(absRoot, dest);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const normalizedText = content.replace(/\r\n/g, '\n');
    const hash = sha256Normalized(normalizedText);

    const manifest = loadVaultManifest(absRoot);
    const curStVer = readStPackageVersion(absRoot);
    const prevEntry = manifest.files[norm];
    if (prevEntry?.sha256 === hash && fs.existsSync(dest)) {
        return true;
    }

    writeFileAtomic(dest, normalizedText);
    manifest.stVersion = curStVer || manifest.stVersion;
    manifest.files[norm] = {
        sha256: hash,
        source,
        stVersion: curStVer,
        capturedAt: new Date().toISOString(),
    };
    writeFileAtomic(path.join(vaultRoot, 'manifest.json'), JSON.stringify(manifest, null, 2));
    return true;
}

export function readVanillaVaultFile(stPath, relPath) {
    const norm = normalizeCoreRelPath(relPath);
    if (!isSafeCoreCodeRelPath(norm)) return null;
    const absRoot = path.resolve(String(stPath || ''));
    const fileAbs = path.join(absRoot, VANILLA_BASELINE_DIR, 'files', norm);
    try {
        assertInsideRoot(absRoot, fileAbs);
        if (!fs.existsSync(fileAbs)) return null;
        return fs.readFileSync(fileAbs, 'utf8');
    } catch {
        return null;
    }
}

/**
 * Scans timestamped `_st_optimizer_backups/` snapshots oldest-first to find a clean pre-LagFix original copy.
 */
export function harvestOldestBackupCleanFile(stPath, relPath) {
    const norm = normalizeCoreRelPath(relPath);
    if (!isSafeCoreCodeRelPath(norm)) return null;
    const absRoot = path.resolve(String(stPath || ''));
    const bkRoot = path.join(absRoot, BACKUP_ROOT_NAME);
    if (!fs.existsSync(bkRoot)) return null;

    let dirs;
    try {
        dirs = fs.readdirSync(bkRoot, { withFileTypes: true })
            .filter((d) => d.isDirectory())
            .map((d) => d.name)
            .sort((a, b) => a.localeCompare(b));
    } catch {
        return null;
    }

    for (const id of dirs) {
        const candidate = path.join(bkRoot, id, 'files', norm);
        try {
            assertInsideRoot(absRoot, candidate);
            if (!fs.existsSync(candidate)) continue;
            const txt = fs.readFileSync(candidate, 'utf8');
            if (!isLikelyStLagFixModified(txt)) {
                return txt;
            }
        } catch {}
    }
    return null;
}

/**
 * Resolves the cleanest available untouched SillyTavern source for one core file:
 * git HEAD -> unpatched on-disk (including fresh ST .zip extracts) -> _st_vanilla_baseline -> oldest clean backup -> legacy fallback.
 */
export function resolveCleanCoreSource(stPath, relPath, { preferGitHead = true, readOnly = false } = {}) {
    const norm = normalizeCoreRelPath(relPath);
    if (!isSafeCoreCodeRelPath(norm)) {
        return { ok: false, source: 'unsafe_path', reason: `Excluded non-core path: ${norm}` };
    }
    const absRoot = path.resolve(String(stPath || ''));

    if (preferGitHead && hasGitRepo(absRoot)) {
        const gitText = readGitHeadFile(absRoot, norm);
        if (gitText !== null) {
            if (!readOnly) {
                try { captureVanillaBaseline(absRoot, norm, gitText, 'git_head'); } catch {}
            }
            return { ok: true, content: gitText, source: 'git_head', hash: sha256Normalized(gitText) };
        }
    }

    const diskAbs = path.join(absRoot, norm);
    let diskText = null;
    try {
        assertInsideRoot(absRoot, diskAbs);
        if (fs.existsSync(diskAbs)) {
            diskText = fs.readFileSync(diskAbs, 'utf8');
        }
    } catch {}

    if (diskText !== null && !isLikelyStLagFixModified(diskText) && !hasGitConflictMarkers(diskText)) {
        if (!readOnly) {
            try { captureVanillaBaseline(absRoot, norm, diskText, 'disk_unpatched'); } catch {}
        }
        return { ok: true, content: diskText, source: 'disk_unpatched', hash: sha256Normalized(diskText) };
    }

    const vaultText = readVanillaVaultFile(absRoot, norm);
    if (vaultText !== null && !isLikelyStLagFixModified(vaultText) && !hasGitConflictMarkers(vaultText)) {
        return { ok: true, content: vaultText, source: 'vanilla_vault', hash: sha256Normalized(vaultText) };
    }

    const oldestBkText = harvestOldestBackupCleanFile(absRoot, norm);
    if (oldestBkText !== null && !hasGitConflictMarkers(oldestBkText)) {
        if (!readOnly) {
            try { captureVanillaBaseline(absRoot, norm, oldestBkText, 'oldest_backup'); } catch {}
        }
        return { ok: true, content: oldestBkText, source: 'oldest_backup', hash: sha256Normalized(oldestBkText) };
    }

    return { ok: false, source: 'legacy_no_baseline', reason: 'no_clean_baseline' };
}

/**
 * @param {{
 *   targetRoot?: string,
 *   sourceStPath?: string,
 *   backup?: import('./patch-primitives.mjs').BackupSession | null,
 *   relPaths?: string[],
 *   readOnlySource?: boolean,
 *   forceReset?: boolean,
 * }} [options]
 */
export function prepareCleanCoreFiles({
    targetRoot,
    sourceStPath = targetRoot,
    backup,
    relPaths = [],
    readOnlySource = false,
    forceReset = false,
} = {}) {
    const absTarget = path.resolve(String(targetRoot || ''));
    const absSource = path.resolve(String(sourceStPath || absTarget));
    const resetFiles = [];
    const fallbackFiles = [];
    const alreadyCleanFiles = [];
    const seen = new Set();

    for (const rawRel of relPaths) {
        const norm = normalizeCoreRelPath(rawRel);
        if (!norm || seen.has(norm) || !isSafeCoreCodeRelPath(norm)) continue;
        seen.add(norm);

        const targetAbs = path.join(absTarget, norm);
        try { assertInsideRoot(absTarget, targetAbs); } catch { continue; }
        if (!fs.existsSync(targetAbs)) continue;

        const curText = fs.readFileSync(targetAbs, 'utf8');
        const usesCrlf = curText.includes('\r\n');
        const curModified = isLikelyStLagFixModified(curText);
        const curConflicted = hasGitConflictMarkers(curText);

        if (!forceReset && !curModified && !curConflicted) {
            if (!readOnlySource) {
                try { captureVanillaBaseline(absSource, norm, curText, 'disk_unpatched'); } catch {}
            }
            alreadyCleanFiles.push({ relPath: norm, hash: sha256Normalized(curText) });
            continue;
        }

        const resolved = resolveCleanCoreSource(absSource, norm, {
            preferGitHead: true,
            readOnly: readOnlySource,
        });
        if (!resolved.ok) {
            fallbackFiles.push({ relPath: norm, reason: resolved.reason || 'no_clean_baseline' });
            continue;
        }

        if (sha256Normalized(curText) === resolved.hash) {
            alreadyCleanFiles.push({ relPath: norm, hash: resolved.hash });
            continue;
        }

        if (backup) {
            backup.backupFile(targetAbs);
        }
        const normBody = String(resolved.content ?? '').replace(/\r\n/g, '\n');
        const outText = usesCrlf ? normBody.replace(/\n/g, '\r\n') : normBody;
        writeFileAtomic(targetAbs, outText);
        resetFiles.push({
            relPath: norm,
            source: resolved.source,
            vanillaHash: resolved.hash,
            reset: true,
        });
    }

    return {
        resetFiles,
        fallbackFiles,
        alreadyCleanFiles,
        counts: {
            reset: resetFiles.length,
            fallback: fallbackFiles.length,
            alreadyClean: alreadyCleanFiles.length,
        },
    };
}

const DEFAULT_CONFLICT_SCAN_FILES = [
    'server.js',
    'src/server-main.js',
    'src/util.js',
    'src/users.js',
    'src/middleware/webpack-serve.js',
    'src/endpoints/chats.js',
    'src/endpoints/worldinfo.js',
    'src/endpoints/tokenizers.js',
    'src/endpoints/characters.js',
    'src/endpoints/settings.js',
    'src/endpoints/presets.js',
    'src/endpoints/extensions.js',
    'src/endpoints/thumbnails.js',
    'src/endpoints/stats.js',
    'src/endpoints/assets.js',
    'public/index.html',
    'public/script.js',
    'public/scripts/world-info.js',
    'public/scripts/tokenizers.js',
    'public/scripts/extensions.js',
    'public/scripts/events.js',
    'public/scripts/filters.js',
    'public/scripts/chats.js',
    'public/scripts/openai.js',
    'public/scripts/st-context.js',
    'public/scripts/utils.js',
    'public/scripts/dom-handlers.js',
    'public/scripts/extensions/regex/index.js',
    'public/scripts/extensions/regex/engine.js',
];

function parseGitUnmergedPaths(porcelainOutput) {
    const out = new Set();
    const unmergedCodes = new Set(['UU', 'AA', 'DU', 'UD', 'DD', 'AU', 'UA']);
    for (const rawLine of String(porcelainOutput || '').split(/\r?\n/)) {
        if (rawLine.length < 4) continue;
        const code = rawLine.slice(0, 2);
        if (!unmergedCodes.has(code)) continue;
        let filePart = rawLine.slice(3).trim();
        if (filePart.startsWith('"') && filePart.endsWith('"')) filePart = filePart.slice(1, -1);
        const norm = normalizeCoreRelPath(filePart);
        if (isRecoverableGitCorePath(norm)) out.add(norm);
    }
    return out;
}

/**
 * @param {string} stPath
 * @param {{ fileCache?: Map<string, string | null> | null, extraRelPaths?: string[] }} [options]
 */
export function inspectGitConflicts(stPath, { fileCache = null, extraRelPaths = [] } = {}) {
    const absRoot = path.resolve(String(stPath || ''));
    const hasGit = hasGitRepo(absRoot);
    const gitDir = path.join(absRoot, '.git');
    const inProgressMerge = hasGit && fs.existsSync(path.join(gitDir, 'MERGE_HEAD'));
    const inProgressRebase = hasGit && (fs.existsSync(path.join(gitDir, 'rebase-merge')) || fs.existsSync(path.join(gitDir, 'rebase-apply')));

    let unmergedSet = new Set();
    if (hasGit) {
        try {
            const porcelain = execFileSync('git', ['status', '--porcelain=v1'], {
                cwd: absRoot,
                encoding: 'utf8',
                timeout: 3000,
                windowsHide: true,
                stdio: ['ignore', 'pipe', 'pipe'],
            });
            unmergedSet = parseGitUnmergedPaths(porcelain);
        } catch {}
    }

    const candidates = new Set([...DEFAULT_CONFLICT_SCAN_FILES, ...unmergedSet]);
    for (const r of extraRelPaths || []) {
        const norm = normalizeCoreRelPath(r);
        if (isRecoverableGitCorePath(norm)) candidates.add(norm);
    }

    const files = [];
    for (const rel of candidates) {
        if (!isRecoverableGitCorePath(rel)) continue;
        let txt = null;
        if (fileCache instanceof Map && fileCache.has(rel)) {
            txt = fileCache.get(rel);
        } else {
            const absF = path.join(absRoot, rel);
            try {
                assertInsideRoot(absRoot, absF);
                if (fs.existsSync(absF)) txt = fs.readFileSync(absF, 'utf8');
            } catch {}
        }
        const markers = txt !== null && hasGitConflictMarkers(txt);
        const unmerged = unmergedSet.has(rel);
        if (markers || unmerged) {
            files.push({ relPath: rel, markers, unmerged });
        }
    }
    files.sort((a, b) => a.relPath.localeCompare(b.relPath));

    return {
        hasGit,
        inProgressMerge,
        inProgressRebase,
        files,
        count: files.length,
    };
}

/**
 * @param {string} stPath
 * @param {import('./patch-primitives.mjs').BackupSession | null} [backup]
 * @param {string[]} [relPaths]
 */
export function recoverGitConflictedCoreFiles(stPath, backup = null, relPaths = []) {
    const absRoot = path.resolve(String(stPath || ''));
    const safeTargets = [];
    const seen = new Set();
    for (const r of relPaths || []) {
        const norm = normalizeCoreRelPath(r);
        if (!norm || seen.has(norm) || !isRecoverableGitCorePath(norm)) continue;
        seen.add(norm);
        safeTargets.push(norm);
    }

    const recovered = [];
    const failed = [];
    if (safeTargets.length === 0) {
        return { ok: true, recovered, failed };
    }

    for (const norm of safeTargets) {
        const absF = path.join(absRoot, norm);
        try {
            assertInsideRoot(absRoot, absF);
            if (backup && fs.existsSync(absF)) backup.backupFile(absF);
        } catch (err) {
            failed.push({ relPath: norm, error: err?.message || 'backup_failed' });
        }
    }

    const hasGit = hasGitRepo(absRoot);
    let gitCheckoutOk = false;
    if (hasGit) {
        try {
            execFileSync('git', ['checkout', 'HEAD', '--', ...safeTargets], {
                cwd: absRoot,
                encoding: 'utf8',
                timeout: 10000,
                windowsHide: true,
                stdio: ['ignore', 'pipe', 'pipe'],
            });
            gitCheckoutOk = true;
        } catch {}
    }

    if (gitCheckoutOk) {
        for (const norm of safeTargets) recovered.push({ relPath: norm, source: 'git_checkout_head' });
    } else {
        for (const norm of safeTargets) {
            const absF = path.join(absRoot, norm);
            try {
                assertInsideRoot(absRoot, absF);
                let cleanText = hasGit ? readGitHeadFile(absRoot, norm) : null;
                if (cleanText === null && norm === 'public/index.html' && hasGit) {
                    cleanText = execFileSync('git', ['show', `HEAD:${norm}`], {
                        cwd: absRoot,
                        encoding: 'utf8',
                        timeout: 4000,
                        windowsHide: true,
                        stdio: ['ignore', 'pipe', 'pipe'],
                    });
                }
                if (cleanText === null) {
                    const resolved = resolveCleanCoreSource(absRoot, norm, { preferGitHead: true, readOnly: true });
                    if (resolved.ok) cleanText = resolved.content ?? null;
                }
                if (cleanText === null || hasGitConflictMarkers(cleanText)) {
                    failed.push({ relPath: norm, error: 'no_clean_head' });
                    continue;
                }
                writeFileAtomic(absF, cleanText);
                recovered.push({ relPath: norm, source: hasGit ? 'git_show_head' : 'baseline' });
            } catch (err) {
                failed.push({ relPath: norm, error: err?.message || 'recover_failed' });
            }
        }
    }

    if (recovered.length > 0) {
        const statePath = path.join(absRoot, LAGFIX_STATE_FILE);
        try {
            if (fs.existsSync(statePath)) {
                if (backup) backup.backupFile(statePath);
                fs.rmSync(statePath, { force: true });
            }
        } catch {}
    }

    return {
        ok: failed.length === 0,
        recovered,
        failed,
    };
}

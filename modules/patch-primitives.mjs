// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { BACKUP_MANIFEST_KEYS } from './shared-constants.mjs';
import { ST_SPEEDBOOST_FILES } from './st-workspace.mjs';

const execFileAsync = promisify(execFile);
const OPT_ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BACKUP_ROOT_NAME = '_st_optimizer_backups';

/**
 * @param {string} templateRel
 * @param {string} [optRootDir]
 * @returns {string | null}
 */
export function readTemplateText(templateRel, optRootDir = OPT_ROOT_DIR) {
    try {
        const abs = path.join(optRootDir, templateRel);
        if (!fs.existsSync(abs)) return null;
        return fs.readFileSync(abs, 'utf8');
    } catch {
        return null;
    }
}

/** @returns {string} */
export function makeTimestampId() {
    const d = new Date();
    const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
    const ms = String(d.getMilliseconds()).padStart(3, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${ms}`;
}

let _atomicSeq = 0;

/**
 * @param {string} targetPath
 * @param {string | Uint8Array} data
 * @returns {void}
 */
export function writeFileAtomic(targetPath, data) {
    const tmpPath = `${targetPath}.stopt.${process.pid}.${Date.now()}.${++_atomicSeq}.tmp`;
    fs.writeFileSync(tmpPath, data);
    fs.renameSync(tmpPath, targetPath);
}

/**
 * @param {string} rootAbs
 * @param {string} targetAbs
 * @returns {void}
 */
export function assertInsideRoot(rootAbs, targetAbs) {
    const rel = path.relative(rootAbs, targetAbs);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
        throw new Error(`Unsafe path outside SillyTavern root: ${targetAbs}`);
    }
}

const SYNTAX_CHECK_CONCURRENCY = 4;

/**
 * @param {string} filePath
 * @returns {Promise<{ ok: true } | { ok: false, error: string }>}
 */
export async function syntaxCheckJs(filePath) {
    try {
        await execFileAsync(process.execPath, ['--check', filePath], { timeout: 15000 });
        return { ok: true };
    } catch (err) {
        return { ok: false, error: (err.stderr || err.message || 'Syntax error').trim() };
    }
}

/**
 * @template T
 * @param {T[]} items
 * @param {(item: T) => string} getPath
 * @param {number} [concurrency]
 * @returns {Promise<{ item: T, error: string } | null>}
 */
async function runBoundedSyntaxChecks(items, getPath, concurrency = SYNTAX_CHECK_CONCURRENCY) {
    if (!items.length) return null;
    const checks = new Array(items.length);
    let nextIdx = 0;
    let hasFailure = false;
    const workers = Math.min(concurrency, items.length);
    await Promise.all(Array.from({ length: workers }, async () => {
        while (!hasFailure && nextIdx < items.length) {
            const i = nextIdx++;
            const chk = await syntaxCheckJs(getPath(items[i]));
            checks[i] = chk;
            if (!chk.ok) hasFailure = true;
        }
    }));
    for (let i = 0; i < checks.length; i++) {
        if (checks[i] && !checks[i].ok) {
            return { item: items[i], error: checks[i].error };
        }
    }
    return null;
}

/**
 * @typedef {{ usesCrlf: boolean, original: string, current: string, dirty: boolean, forceWrite?: boolean }} StagedJsEntry
 */

export class BackupSession {
    /**
     * @param {string} stPath
     * @param {string} userHandle
     * @param {string[]} selectedIds
     */
    constructor(stPath, userHandle, selectedIds) {
        this.stPath = path.resolve(stPath);
        const baseId = makeTimestampId();
        let candidateId = baseId;
        let suffix = 2;
        while (fs.existsSync(path.join(this.stPath, BACKUP_ROOT_NAME, candidateId))) {
            candidateId = `${baseId}-${suffix++}`;
        }
        this.id = candidateId;
        this.dir = path.join(this.stPath, BACKUP_ROOT_NAME, this.id);
        this.filesDir = path.join(this.dir, 'files');
        this.movedDir = path.join(this.dir, 'moved');
        this.userHandle = userHandle;
        this.selectedIds = selectedIds;
        /** @type {BackupEntry[]} */
        this.entries = [];
        /** @type {Set<string>} */
        this.backedUpRelPaths = new Set();
        this.initialized = false;
        /** @type {Map<string, StagedJsEntry> | null} */
        this._jsBatch = null;
        /** @type {Map<string, string | null> | null} */
        this._jsSeedCache = null;
    }

    /**
     * @param {Map<string, string | null> | null} [seedFileCache]
     * @returns {void}
     */
    beginJsBatch(seedFileCache = null) {
        this._jsBatch = new Map();
        this._jsSeedCache = seedFileCache instanceof Map ? seedFileCache : null;
    }

    /**
     * @param {string} absPath
     * @returns {string | null}
     */
    _readSeededText(absPath) {
        if (!this._jsSeedCache) return null;
        const relKey = path.relative(this.stPath, absPath).replace(/\\/g, '/');
        if (this._jsSeedCache.has(relKey)) return this._jsSeedCache.get(relKey) ?? null;
        return null;
    }

    /**
     * @param {string} absPath
     * @returns {string}
     */
    readCurrentText(absPath) {
        const resolved = path.resolve(absPath);
        const entry = this._jsBatch?.get(resolved);
        if (entry) {
            return entry.usesCrlf ? entry.current.replace(/\n/g, '\r\n') : entry.current;
        }
        return fs.readFileSync(resolved, 'utf8');
    }

    /**
     * @param {string} absPath
     * @returns {void}
     */
    invalidateStagedJs(absPath) {
        if (this._jsBatch) this._jsBatch.delete(path.resolve(absPath));
    }

    /**
     * @returns {Promise<{ writtenCount: number, checkedCount: number, failedFiles: Array<{ absPath: string, relPath: string, error: string }> }>}
     */
    async commitJsBatch() {
        const batch = this._jsBatch;
        this._jsBatch = null;
        this._jsSeedCache = null;
        if (!batch || batch.size === 0) {
            return { writtenCount: 0, checkedCount: 0, failedFiles: [] };
        }
        /** @type {Array<{ absPath: string, relPath: string }>} */
        const dirtyEntries = [];
        for (const [absPath, entry] of batch.entries()) {
            if (!entry.dirty || (!entry.forceWrite && entry.current === entry.original)) continue;
            this.backupFile(absPath);
            const out = entry.usesCrlf ? entry.current.replace(/\n/g, '\r\n') : entry.current;
            writeFileAtomic(absPath, out);
            dirtyEntries.push({ absPath, relPath: path.relative(this.stPath, absPath).replace(/\\/g, '/') });
        }
        if (dirtyEntries.length === 0) {
            return { writtenCount: 0, checkedCount: 0, failedFiles: [] };
        }
        /** @type {Array<{ absPath: string, relPath: string, error: string }>} */
        const failedFiles = [];
        let nextIdx = 0;
        const workers = Math.min(SYNTAX_CHECK_CONCURRENCY, dirtyEntries.length);
        await Promise.all(Array.from({ length: workers }, async () => {
            while (nextIdx < dirtyEntries.length) {
                const item = dirtyEntries[nextIdx++];
                const chk = await syntaxCheckJs(item.absPath);
                if (!chk.ok) {
                    this.restoreSingleFile(item.absPath);
                    failedFiles.push({ absPath: item.absPath, relPath: item.relPath, error: chk.error });
                }
            }
        }));
        return {
            writtenCount: dirtyEntries.length,
            checkedCount: dirtyEntries.length,
            failedFiles,
        };
    }

    /** @returns {void} */
    ensureInit() {
        if (this.initialized) return;
        fs.mkdirSync(this.filesDir, { recursive: true });
        this.initialized = true;
    }

    /**
     * @param {string} absPath
     * @returns {string | null}
     */
    backupFile(absPath) {
        assertInsideRoot(this.stPath, absPath);
        const relPath = path.relative(this.stPath, absPath);
        if (this.backedUpRelPaths.has(relPath)) return path.join(this.filesDir, relPath);
        if (!fs.existsSync(absPath)) return null;
        this.ensureInit();
        const dest = path.join(this.filesDir, relPath);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(absPath, dest);
        this.backedUpRelPaths.add(relPath);
        this.entries.push({
            [BACKUP_MANIFEST_KEYS.ACTION]: 'modified',
            [BACKUP_MANIFEST_KEYS.REL_PATH]: relPath,
            [BACKUP_MANIFEST_KEYS.BACKUP_REL_PATH]: path.relative(this.dir, dest),
            [BACKUP_MANIFEST_KEYS.IS_DIR]: false,
        });
        return dest;
    }

    /**
     * @param {string} absPath
     * @returns {void}
     */
    recordCreated(absPath) {
        assertInsideRoot(this.stPath, absPath);
        const relPath = path.relative(this.stPath, absPath);
        if (this.backedUpRelPaths.has(relPath)) return;
        this.ensureInit();
        this.backedUpRelPaths.add(relPath);
        this.entries.push({
            [BACKUP_MANIFEST_KEYS.ACTION]: 'created',
            [BACKUP_MANIFEST_KEYS.REL_PATH]: relPath,
            [BACKUP_MANIFEST_KEYS.BACKUP_REL_PATH]: null,
            [BACKUP_MANIFEST_KEYS.IS_DIR]: false,
        });
    }

    /**
     * @param {string} absPath
     * @returns {string}
     */
    moveToBackup(absPath) {
        assertInsideRoot(this.stPath, absPath);
        const relPath = path.relative(this.stPath, absPath);
        this.ensureInit();
        const dest = path.join(this.movedDir, relPath);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
        const isDir = fs.statSync(absPath).isDirectory();
        try {
            fs.renameSync(absPath, dest);
        } catch {
            fs.cpSync(absPath, dest, { recursive: true });
            fs.rmSync(absPath, { recursive: true, force: true });
        }
        this.backedUpRelPaths.add(relPath);
        this.entries.push({
            [BACKUP_MANIFEST_KEYS.ACTION]: 'moved',
            [BACKUP_MANIFEST_KEYS.REL_PATH]: relPath,
            [BACKUP_MANIFEST_KEYS.BACKUP_REL_PATH]: path.relative(this.dir, dest),
            [BACKUP_MANIFEST_KEYS.IS_DIR]: isDir,
        });
        return dest;
    }

    /**
     * @param {string} absPath
     * @returns {void}
     */
    restoreSingleFile(absPath) {
        const relPath = path.relative(this.stPath, absPath);
        const bak = path.join(this.filesDir, relPath);
        if (fs.existsSync(bak)) {
            fs.copyFileSync(bak, absPath);
        }
    }

    /** @returns {string | null} */
    saveManifest() {
        if (!this.initialized || this.entries.length === 0) return null;
        /** @type {BackupManifest} */
        const manifest = {
            [BACKUP_MANIFEST_KEYS.ID]: this.id,
            [BACKUP_MANIFEST_KEYS.CREATED_AT]: new Date().toISOString(),
            [BACKUP_MANIFEST_KEYS.ST_PATH]: this.stPath,
            [BACKUP_MANIFEST_KEYS.USER_HANDLE]: this.userHandle,
            [BACKUP_MANIFEST_KEYS.SELECTED_IDS]: this.selectedIds,
            [BACKUP_MANIFEST_KEYS.ENTRIES]: this.entries,
        };
        writeFileAtomic(path.join(this.dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
        return this.id;
    }
}

/**
 * @param {BackupSession | null} backup
 * @param {string} absPath
 * @param {(content: string) => ({ status: 'applied', content: string } | { status: 'already_applied' } | { status: 'incompatible', reason?: string } | null | undefined)} transformFn
 * @param {{ forceWrite?: boolean }} [options]
 * @returns {Promise<{ changed: boolean, status: string, reason?: string }>}
 */
export async function patchJsFile(backup, absPath, transformFn, { forceWrite = false } = {}) {
    const resolved = path.resolve(absPath);
    if (backup && backup._jsBatch) {
        let entry = backup._jsBatch.get(resolved);
        if (!entry) {
            let raw = backup._readSeededText(resolved);
            if (raw === null || raw === undefined) {
                if (!fs.existsSync(resolved)) {
                    return { changed: false, status: 'skipped', reason: `Không tìm thấy file ${path.basename(resolved)}` };
                }
                raw = fs.readFileSync(resolved, 'utf8');
            }
            const usesCrlf = raw.includes('\r\n');
            const normalized = raw.replace(/\r\n/g, '\n');
            entry = { usesCrlf, original: normalized, current: normalized, dirty: false };
            backup._jsBatch.set(resolved, entry);
        }

        const res = transformFn(entry.current);
        if (!res || res.status === 'already_applied') {
            return { changed: false, status: 'already_applied' };
        }
        if (res.status === 'incompatible') {
            return { changed: false, status: 'incompatible', reason: res.reason || 'Cấu trúc code khác phiên bản chuẩn' };
        }
        if (!forceWrite && res.content === entry.current) {
            return { changed: false, status: 'already_applied' };
        }

        entry.current = res.content;
        entry.dirty = true;
        if (forceWrite) entry.forceWrite = true;
        return { changed: true, status: 'applied' };
    }

    if (!fs.existsSync(resolved)) {
        return { changed: false, status: 'skipped', reason: `Không tìm thấy file ${path.basename(resolved)}` };
    }
    const raw = fs.readFileSync(resolved, 'utf8');
    const usesCrlf = raw.includes('\r\n');
    const normalized = raw.replace(/\r\n/g, '\n');

    const res = transformFn(normalized);
    if (!res || res.status === 'already_applied') {
        return { changed: false, status: 'already_applied' };
    }
    if (res.status === 'incompatible') {
        return { changed: false, status: 'incompatible', reason: res.reason || 'Cấu trúc code khác phiên bản chuẩn' };
    }
    if (!forceWrite && res.content === normalized) {
        return { changed: false, status: 'already_applied' };
    }

    if (!backup) {
        return { changed: false, status: 'failed', reason: 'BackupSession required' };
    }
    backup.backupFile(resolved);
    const out = usesCrlf ? res.content.replace(/\n/g, '\r\n') : res.content;
    writeFileAtomic(resolved, out);

    const check = await syntaxCheckJs(resolved);
    if (!check.ok) {
        backup.restoreSingleFile(resolved);
        return { changed: false, status: 'failed', reason: `Lỗi kiểm tra cú pháp (đã tự hoàn tác): ${check.error}` };
    }
    return { changed: true, status: 'applied' };
}

/**
 * @param {string} rawStPath
 * @returns {Array<{ id: string, createdAt: string, userHandle: string, fileCount: number, selectedIds: string[] }>}
 */
export function listBackups(rawStPath) {
    const stPath = path.resolve(String(rawStPath || '').trim());
    const root = path.join(stPath, BACKUP_ROOT_NAME);
    if (!fs.existsSync(root)) return [];

    const backups = [];
    for (const e of fs.readdirSync(root, { withFileTypes: true })) {
        if (!e.isDirectory()) continue;
        const manifestPath = path.join(root, e.name, 'manifest.json');
        if (!fs.existsSync(manifestPath)) continue;
        try {
            const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
            backups.push({
                id: manifest.id || e.name,
                createdAt: manifest.createdAt,
                userHandle: manifest.userHandle,
                fileCount: (manifest.entries || []).length,
                selectedIds: manifest.selectedIds || [],
            });
        } catch {}
    }
    backups.sort((a, b) => String(b.id).localeCompare(String(a.id)));
    return backups;
}

/**
 * @param {string} rawStPath
 * @param {string} backupId
 * @returns {{ ok: boolean, error?: string, backupId?: string, restoredCount?: number, restored?: string[], errors?: string[] }}
 */
export function restoreBackup(rawStPath, backupId) {
    const stPath = path.resolve(String(rawStPath || '').trim());
    if (!backupId || /[\\/]/.test(backupId) || backupId.includes('..')) {
        return { ok: false, error: 'Backup ID không hợp lệ.' };
    }
    const backupDir = path.join(stPath, BACKUP_ROOT_NAME, backupId);
    const manifestPath = path.join(backupDir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
        return { ok: false, error: `Không tìm thấy bản sao lưu: ${backupId}` };
    }

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const restored = [];
    const errors = [];

    for (const entry of manifest.entries || []) {
        try {
            let targetAbs = path.resolve(stPath, entry.relPath);
            if (entry.targetAbs && typeof entry.targetAbs === 'string') {
                const candidateAbs = path.resolve(entry.targetAbs);
                const allowedDataRoot = manifest.dataRootAbs ? path.resolve(manifest.dataRootAbs) : null;
                let insideAllowed = false;
                try { assertInsideRoot(stPath, candidateAbs); insideAllowed = true; } catch {}
                if (!insideAllowed && allowedDataRoot) {
                    try { assertInsideRoot(allowedDataRoot, candidateAbs); insideAllowed = true; } catch {}
                }
                if (!insideAllowed && manifest.kind === 'pre_permanent_restore_snapshot' && entry.source && path.resolve(entry.source) === candidateAbs) {
                    insideAllowed = true;
                }
                if (!insideAllowed) {
                    errors.push(`${entry.relPath}: targetAbs ngoài phạm vi cho phép`);
                    continue;
                }
                targetAbs = candidateAbs;
            } else {
                assertInsideRoot(stPath, targetAbs);
            }

            if (entry.action === 'modified' && entry.backupRelPath) {
                const srcAbs = path.resolve(backupDir, entry.backupRelPath);
                if (!fs.existsSync(srcAbs)) {
                    errors.push(`Thiếu file backup: ${entry.relPath}`);
                    continue;
                }
                fs.mkdirSync(path.dirname(targetAbs), { recursive: true });
                fs.copyFileSync(srcAbs, targetAbs);
                restored.push(`Khôi phục ${entry.relPath}`);
            } else if (entry.action === 'moved' && entry.backupRelPath) {
                const srcAbs = path.resolve(backupDir, entry.backupRelPath);
                if (!fs.existsSync(srcAbs)) {
                    errors.push(`Thiếu thư mục/file backup: ${entry.relPath}`);
                    continue;
                }
                fs.mkdirSync(path.dirname(targetAbs), { recursive: true });
                if (fs.existsSync(targetAbs)) fs.rmSync(targetAbs, { recursive: true, force: true });
                fs.cpSync(srcAbs, targetAbs, { recursive: true });
                restored.push(`Khôi phục ${entry.relPath}`);
            } else if (entry.action === 'created') {
                if (fs.existsSync(targetAbs)) {
                    fs.unlinkSync(targetAbs);
                    restored.push(`Xóa file mới tạo ${entry.relPath}`);
                }
            }
        } catch (err) {
            errors.push(`${entry.relPath}: ${err.message}`);
        }
    }

    return {
        ok: errors.length === 0,
        backupId,
        restoredCount: restored.length,
        restored,
        errors,
    };
}

export const LEGACY_SPEEDBOOST_FILES = Object.freeze([
    'companion-host.js',
]);

/**
 * Backs up and removes obsolete sidecar files in `targetDir` without throwing on missing files.
 * @param {string} targetDir
 * @param {readonly string[]} legacyNames
 * @param {BackupSession | null} [backup]
 * @returns {{ pruned: string[], errors: string[] }}
 */
export function pruneLegacyFiles(targetDir, legacyNames, backup = null) {
    /** @type {string[]} */
    const pruned = [];
    /** @type {string[]} */
    const errors = [];
    for (const fileName of legacyNames || []) {
        if (!fileName || fileName.includes('/') || fileName.includes('\\') || fileName.includes('..')) continue;
        const absPath = path.join(targetDir, fileName);
        if (!fs.existsSync(absPath)) continue;
        try {
            if (backup && typeof backup.moveToBackup === 'function') {
                backup.moveToBackup(absPath);
            } else {
                backup?.backupFile?.(absPath);
                fs.rmSync(absPath, { force: true });
            }
            pruned.push(fileName);
        } catch (err) {
            errors.push(`${fileName}: ${err?.message || err}`);
        }
    }
    return { pruned, errors };
}

/**
 * @param {string} srcDir
 * @param {string} destDir
 * @param {{ backup?: BackupSession | null, requireAll?: boolean, forceOverwrite?: boolean }} [options]
 * @returns {Promise<{ ok: boolean, error?: string, copied: number, pruned?: string[], pruneErrors?: string[] }>}
 */
export async function deploySpeedBoostFiles(srcDir, destDir, { backup = null, requireAll = false, forceOverwrite = false } = {}) {
    if (requireAll) {
        for (const f of ST_SPEEDBOOST_FILES) {
            if (!fs.existsSync(path.join(srcDir, f))) {
                return { ok: false, error: `Thiếu file nguồn extensions/ST-SpeedBoost/${f} trong công cụ.`, copied: 0 };
            }
        }
    }
    fs.mkdirSync(destDir, { recursive: true });
    let copied = 0;
    const copiedJs = [];
    const touched = [];
    const rollbackAll = () => {
        for (let i = touched.length - 1; i >= 0; i--) {
            const t = touched[i];
            try {
                if (t.existed) {
                    if (backup) backup.restoreSingleFile(t.dst);
                    else if (t.prevBuf !== null) writeFileAtomic(t.dst, t.prevBuf);
                } else if (fs.existsSync(t.dst)) {
                    fs.unlinkSync(t.dst);
                }
            } catch {}
        }
    };
    try {
        for (const f of ST_SPEEDBOOST_FILES) {
            const src = path.join(srcDir, f);
            const dst = path.join(destDir, f);
            if (!fs.existsSync(src)) continue;
            const existed = fs.existsSync(dst);
            if (existed && !forceOverwrite) {
                const srcBuf = fs.readFileSync(src);
                const dstBuf = fs.readFileSync(dst);
                const isText = /\.(?:js|mjs|css|json|md|html|txt)$/i.test(f);
                const same = isText
                    ? dstBuf.toString('utf8').replace(/\r\n/g, '\n') === srcBuf.toString('utf8').replace(/\r\n/g, '\n')
                    : dstBuf.equals(srcBuf);
                if (same) continue;
            }
            const prevBuf = (existed && !backup) ? fs.readFileSync(dst) : null;
            if (backup) {
                if (existed) backup.backupFile(dst);
                else backup.recordCreated(dst);
            }
            fs.copyFileSync(src, dst);
            touched.push({ dst, existed, prevBuf });
            copied++;
            if (f.endsWith('.js')) copiedJs.push([f, dst]);
        }
        const failedChk = await runBoundedSyntaxChecks(copiedJs, ([, dst]) => dst);
        if (failedChk) {
            rollbackAll();
            return { ok: false, error: `Lỗi cú pháp ST-SpeedBoost (${failedChk.item[0]}): ${failedChk.error}`, copied: 0 };
        }
        const pruneRes = pruneLegacyFiles(destDir, LEGACY_SPEEDBOOST_FILES, backup);
        return {
            ok: true,
            copied,
            pruned: pruneRes.pruned,
            ...(pruneRes.errors.length > 0 ? { pruneErrors: pruneRes.errors } : {}),
        };
    } catch (err) {
        rollbackAll();
        return { ok: false, error: `Lỗi triển khai ST-SpeedBoost: ${err?.message || err}`, copied: 0 };
    }
}

/**
 * @param {string} stPath
 * @param {BackupSession | null} backup
 * @param {Array<readonly [string, string, string?]>} sidecarSpecs
 * @param {{ optRootDir?: string, forceOverwrite?: boolean }} [options]
 * @returns {Promise<{ ok: boolean, appliedLabels: string[], failedReasons: string[], changedCount: number }>}
 */
export async function deployTemplateSidecars(stPath, backup, sidecarSpecs, { optRootDir = OPT_ROOT_DIR, forceOverwrite = false } = {}) {
    const appliedLabels = [];
    const failedReasons = [];
    const touched = [];

    const rollbackTouched = () => {
        for (let i = touched.length - 1; i >= 0; i--) {
            const t = touched[i];
            try {
                if (t.exists) {
                    if (backup) backup.restoreSingleFile(t.dstAbs);
                    else if (t.prevBuf !== null) writeFileAtomic(t.dstAbs, t.prevBuf);
                } else if (fs.existsSync(t.dstAbs)) {
                    fs.unlinkSync(t.dstAbs);
                }
            } catch {}
        }
    };

    const pendingChecks = [];
    for (const [templateRel, targetRel, label] of (sidecarSpecs || [])) {
        const displayLabel = label || targetRel;
        const srcAbs = path.join(optRootDir, templateRel);
        const dstAbs = path.join(stPath, targetRel);
        try {
            assertInsideRoot(stPath, dstAbs);
            if (!fs.existsSync(srcAbs)) {
                failedReasons.push(`Thiếu file nguồn ${templateRel}`);
                continue;
            }
            const isBinarySidecar = templateRel.toLowerCase().endsWith('.wasm');
            if (isBinarySidecar) {
                const desiredBuf = fs.readFileSync(srcAbs);
                const exists = fs.existsSync(dstAbs);
                const curBuf = exists ? fs.readFileSync(dstAbs) : null;
                if (forceOverwrite || !exists || !curBuf || !curBuf.equals(desiredBuf)) {
                    const prevBuf = (exists && !backup) ? curBuf : null;
                    if (backup) {
                        if (exists) backup.backupFile(dstAbs);
                        else backup.recordCreated(dstAbs);
                    }
                    fs.mkdirSync(path.dirname(dstAbs), { recursive: true });
                    writeFileAtomic(dstAbs, desiredBuf);
                    touched.push({ dstAbs, exists, prevBuf, label: displayLabel });
                    appliedLabels.push(displayLabel);
                }
                continue;
            }
            const desired = fs.readFileSync(srcAbs, 'utf8');
            const exists = fs.existsSync(dstAbs);
            const cur = exists ? fs.readFileSync(dstAbs, 'utf8') : '';
            if (forceOverwrite || !exists || cur.replace(/\r\n/g, '\n') !== desired.replace(/\r\n/g, '\n')) {
                const prevBuf = (exists && !backup) ? fs.readFileSync(dstAbs) : null;
                if (backup) {
                    if (exists) backup.backupFile(dstAbs);
                    else backup.recordCreated(dstAbs);
                }
                fs.mkdirSync(path.dirname(dstAbs), { recursive: true });
                writeFileAtomic(dstAbs, desired);
                if (backup && typeof backup.invalidateStagedJs === 'function') {
                    backup.invalidateStagedJs(dstAbs);
                }
                touched.push({ dstAbs, exists, prevBuf, label: displayLabel });

                if (dstAbs.endsWith('.js') || dstAbs.endsWith('.mjs')) {
                    pendingChecks.push([dstAbs, displayLabel]);
                }
                appliedLabels.push(displayLabel);
            }
        } catch (err) {
            rollbackTouched();
            return {
                ok: false,
                appliedLabels: [],
                failedReasons: [`${targetRel}: ${err?.message || err}`],
                changedCount: 0,
            };
        }
    }

    const failedChk = await runBoundedSyntaxChecks(pendingChecks, ([dstAbs]) => dstAbs);
    if (failedChk) {
        rollbackTouched();
        return {
            ok: false,
            appliedLabels: [],
            failedReasons: [`${failedChk.item[1]} lỗi cú pháp: ${failedChk.error}`],
            changedCount: 0,
        };
    }

    return {
        ok: failedReasons.length === 0,
        appliedLabels,
        failedReasons,
        changedCount: appliedLabels.length,
    };
}

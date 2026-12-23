// @ts-check
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BACKUP_MANIFEST_KEYS } from './shared-constants.mjs';
import {
    BACKUP_ROOT_NAME,
    assertInsideRoot,
    makeTimestampId,
    writeFileAtomic,
} from './patch-primitives.mjs';
import { resolveStWorkspace } from './st-workspace.mjs';

export const PERMANENT_BACKUP_DIR_NAME = '_st_permanent_backups';
export const DEFAULT_PERMANENT_MAX_BYTES = 500 * 1024 * 1024;
export const DEFAULT_PERMANENT_MAX_MB = 500;
export const DEFAULT_PERMANENT_MAX_COUNT = 0;
export const MAX_SINGLE_EXTRA_FILE_BYTES = 80 * 1024 * 1024;

/**
 * @param {number | string | null | undefined} maxCount
 * @returns {{ unlimited: boolean, maxCount: number }}
 */
export function resolvePermanentBackupMaxCount(maxCount) {
    const rawStr = maxCount === undefined || maxCount === null ? '' : String(maxCount).trim().toLowerCase();
    if (
        rawStr === '' ||
        maxCount === 0 ||
        rawStr === '0' ||
        rawStr === 'unlimited' ||
        rawStr === 'infinity' ||
        maxCount === Infinity
    ) {
        return { unlimited: true, maxCount: 0 };
    }
    const n = Number(maxCount);
    if (!Number.isFinite(n) || n <= 0) {
        return { unlimited: true, maxCount: 0 };
    }
    return { unlimited: false, maxCount: Math.max(1, Math.floor(n)) };
}

/**
 * @param {string} rawStPath
 * @param {number | string | null | undefined} maxCount
 * @param {{ protectId?: string }} [options]
 * @returns {{ unlimited: boolean, maxCount: number, prunedIds: string[], keptCount: number }}
 */
export function prunePermanentBackupsByCount(rawStPath, maxCount, { protectId = '' } = {}) {
    const policy = resolvePermanentBackupMaxCount(maxCount);
    const all = listPermanentBackups(rawStPath);
    if (policy.unlimited || all.length <= policy.maxCount) {
        return { unlimited: policy.unlimited, maxCount: policy.maxCount, prunedIds: [], keptCount: all.length };
    }
    const stPath = path.resolve(String(rawStPath || '').trim());
    const vaultRoot = path.join(stPath, PERMANENT_BACKUP_DIR_NAME);
    const keep = [];
    const drop = [];
    for (const entry of all) {
        if (protectId && entry.id === protectId && !keep.some((k) => k.id === protectId)) {
            keep.push(entry);
        }
    }
    for (const entry of all) {
        if (protectId && entry.id === protectId) continue;
        if (keep.length < policy.maxCount) {
            keep.push(entry);
        } else {
            drop.push(entry);
        }
    }
    const prunedIds = [];
    for (const item of drop) {
        if (!item?.id || /[\\/]/.test(item.id) || item.id.includes('..')) continue;
        const snapDir = path.resolve(vaultRoot, item.id);
        try {
            assertInsideRoot(vaultRoot, snapDir);
            if (fs.existsSync(snapDir) && fs.existsSync(path.join(snapDir, 'manifest.json'))) {
                fs.rmSync(snapDir, { recursive: true, force: true });
                prunedIds.push(item.id);
            }
        } catch {}
    }
    return {
        unlimited: false,
        maxCount: policy.maxCount,
        prunedIds,
        keptCount: keep.length,
    };
}

/**
 * @param {number | string | null | undefined} [maxMB]
 * @param {number | null | undefined} [maxBytes]
 * @param {number | null | undefined} [maxSingleExtraBytes]
 * @returns {{ unlimited: boolean, capBytes: number, capMB: number, singleCapBytes: number }}
 */
export function resolvePermanentBackupCap(maxMB, maxBytes, maxSingleExtraBytes) {
    const rawMbStr = maxMB === undefined || maxMB === null ? '' : String(maxMB).trim().toLowerCase();
    const isUnlimited = (
        maxMB === 0 ||
        rawMbStr === '0' ||
        rawMbStr === 'unlimited' ||
        rawMbStr === 'infinity' ||
        maxBytes === 0 ||
        maxBytes === Infinity
    );
    if (isUnlimited) {
        return {
            unlimited: true,
            capBytes: Infinity,
            capMB: 0,
            singleCapBytes: Infinity,
        };
    }

    let capBytes = DEFAULT_PERMANENT_MAX_BYTES;
    const mbNum = Number(maxMB);
    if (rawMbStr !== '' && Number.isFinite(mbNum) && mbNum > 0) {
        capBytes = Math.round(mbNum * 1048576);
    } else if (maxBytes !== undefined && maxBytes !== null && Number.isFinite(Number(maxBytes)) && Number(maxBytes) > 0) {
        capBytes = Math.round(Number(maxBytes));
    }
    capBytes = Math.max(1024 * 1024, capBytes);
    const capMB = +(capBytes / 1048576).toFixed(1);

    let singleCapBytes;
    const rawSingle = Number(maxSingleExtraBytes);
    if (maxSingleExtraBytes !== undefined && maxSingleExtraBytes !== null && Number.isFinite(rawSingle) && rawSingle > 0) {
        singleCapBytes = Math.max(256 * 1024, Math.min(capBytes, Math.round(rawSingle)));
    } else {
        singleCapBytes = capBytes <= DEFAULT_PERMANENT_MAX_BYTES
            ? Math.min(capBytes, MAX_SINGLE_EXTRA_FILE_BYTES)
            : Math.min(capBytes, Math.max(MAX_SINGLE_EXTRA_FILE_BYTES, Math.floor(capBytes * 0.5)));
    }

    return {
        unlimited: false,
        capBytes,
        capMB,
        singleCapBytes,
    };
}

/**
 * @param {number} ms
 * @returns {void}
 */
function sleepSyncBrief(ms) {
    try {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(1, ms | 0));
    } catch {}
}

/**
 * @param {string} srcPath
 * @param {string} destPath
 * @param {number} [maxAttempts]
 * @returns {void}
 */
function renameSyncWithRetry(srcPath, destPath, maxAttempts = 6) {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
            fs.renameSync(srcPath, destPath);
            return;
        } catch (err) {
            const code = err?.code;
            if (attempt < maxAttempts - 1 && (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES')) {
                if (attempt === 1) {
                    try { fs.chmodSync(destPath, 0o666); } catch {}
                }
                sleepSyncBrief(40 * (attempt + 1));
                continue;
            }
            throw err;
        }
    }
}

/**
 * @param {string} stPath
 * @param {BackupManifest} manifest
 * @param {Array<{ entry: BackupEntry, srcAbs: string, dstAbs: string }>} targetPairs
 * @returns {{ id: string, dir: string, fileCount: number } | null}
 */
function createPreRestoreSafetySnapshot(stPath, manifest, targetPairs) {
    const existingPairs = targetPairs.filter((p) => fs.existsSync(p.dstAbs));
    if (existingPairs.length === 0) return null;

    const baseId = `pre-perm-restore-${makeTimestampId()}`;
    const backupsRoot = path.join(stPath, BACKUP_ROOT_NAME);
    let snapId = baseId;
    let suffix = 2;
    while (fs.existsSync(path.join(backupsRoot, snapId))) {
        snapId = `${baseId}-${suffix++}`;
    }

    const snapDir = path.join(backupsRoot, snapId);
    const filesDir = path.join(snapDir, 'files');
    /** @type {Array<BackupEntry & { source: string }>} */
    const entries = [];
    try {
        fs.mkdirSync(filesDir, { recursive: true });
        for (const pair of existingPairs) {
            const backupRelPath = path.posix.join('files', String(pair.entry.relPath).replace(/\\/g, '/'));
            const bakAbs = path.resolve(snapDir, backupRelPath);
            assertInsideRoot(filesDir, bakAbs);
            fs.mkdirSync(path.dirname(bakAbs), { recursive: true });
            fs.copyFileSync(pair.dstAbs, bakAbs);
            /** @type {BackupEntry & { source: string }} */
            const entry = {
                [BACKUP_MANIFEST_KEYS.ACTION]: 'modified',
                [BACKUP_MANIFEST_KEYS.REL_PATH]: pair.entry.relPath,
                [BACKUP_MANIFEST_KEYS.BACKUP_REL_PATH]: backupRelPath,
                [BACKUP_MANIFEST_KEYS.SOURCE]: pair.dstAbs,
            };
            const relToSt = path.relative(stPath, pair.dstAbs);
            if (!relToSt || relToSt.startsWith('..') || path.isAbsolute(relToSt)) {
                entry[BACKUP_MANIFEST_KEYS.TARGET_ABS] = pair.dstAbs;
            }
            entries.push(entry);
        }
        const snapManifest = {
            [BACKUP_MANIFEST_KEYS.ID]: snapId,
            [BACKUP_MANIFEST_KEYS.CREATED_AT]: new Date().toISOString(),
            [BACKUP_MANIFEST_KEYS.KIND]: 'pre_permanent_restore_snapshot',
            [BACKUP_MANIFEST_KEYS.RESTORING_FROM_BACKUP_ID]: manifest.id || null,
            [BACKUP_MANIFEST_KEYS.USER_HANDLE]: manifest.userHandle || 'default-user',
            [BACKUP_MANIFEST_KEYS.ENTRIES]: entries,
        };
        writeFileAtomic(path.join(snapDir, 'manifest.json'), JSON.stringify(snapManifest, null, 2));
        return { id: snapId, dir: snapDir, fileCount: entries.length };
    } catch (err) {
        try { fs.rmSync(snapDir, { recursive: true, force: true }); } catch {}
        throw err;
    }
}

/**
 * @param {string} rawStPath
 * @param {string} [userHandle]
 * @param {string} [dataRootOverride]
 * @returns {{ stPath: string, userHandle: string, dataRootAbs: string, userDir: string, vaultRoot: string }}
 */
function resolveVaultContext(rawStPath, userHandle = 'default-user', dataRootOverride = '') {
    const stPath = path.resolve(String(rawStPath || '').trim());
    if (!stPath || !fs.existsSync(stPath)) {
        throw new Error('Đường dẫn SillyTavern không tồn tại.');
    }
    const hasDataRootOverride = Boolean(dataRootOverride && String(dataRootOverride).trim());
    let resolvedUser = userHandle || 'default-user';
    let dataRootAbs = hasDataRootOverride
        ? path.resolve(String(dataRootOverride).trim())
        : path.join(stPath, 'data');
    try {
        const ws = resolveStWorkspace(stPath, resolvedUser, { requireServerJs: false, autoPickUser: true });
        if (!hasDataRootOverride) {
            if (ws?.dataRootAbs) dataRootAbs = ws.dataRootAbs;
            if (ws?.userHandle) resolvedUser = ws.userHandle;
        }
    } catch {}
    return {
        stPath,
        userHandle: resolvedUser,
        dataRootAbs,
        userDir: path.join(dataRootAbs, resolvedUser),
        vaultRoot: path.join(stPath, PERMANENT_BACKUP_DIR_NAME),
    };
}

/**
 * @param {string} dirAbs
 * @param {RegExp | null} extRe
 * @param {number} [maxDepth]
 * @returns {Array<{ abs: string, size: number, mtimeMs: number }>}
 */
function collectFilesRecursive(dirAbs, extRe, maxDepth = 3) {
    /** @type {Array<{ abs: string, size: number, mtimeMs: number }>} */
    const out = [];
    if (!dirAbs || !fs.existsSync(dirAbs)) return out;
    /**
     * @param {string} cur
     * @param {number} depth
     */
    const walk = (cur, depth) => {
        let entries = [];
        try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
            if (e.name.startsWith('.')) continue;
            const full = path.join(cur, e.name);
            if (e.isDirectory()) {
                if (depth < maxDepth) walk(full, depth + 1);
            } else if (e.isFile()) {
                if (extRe && !extRe.test(e.name)) continue;
                try {
                    const st = fs.statSync(full);
                    if (st.size > 0) {
                        out.push({ abs: full, size: st.size, mtimeMs: Math.round(st.mtimeMs) });
                    }
                } catch {}
            }
        }
    };
    walk(dirAbs, 0);
    out.sort((a, b) => (b.mtimeMs - a.mtimeMs) || a.abs.localeCompare(b.abs));
    return out;
}

/**
 * @typedef {object} CreatePermanentBackupOptions
 * @property {string} [userHandle]
 * @property {string} [source]
 * @property {number | string | null} [maxMB]
 * @property {number | null} [maxBytes]
 * @property {number | string | null} [maxCount]
 * @property {number | null} [maxSingleExtraBytes]
 * @property {boolean} [force]
 * @property {string} [dataRootAbs]
 */

/**
 * @param {string} rawStPath
 * @param {CreatePermanentBackupOptions} [options]
 * @returns {Record<string, any>}
 */
export function createPermanentBackup(
    rawStPath,
    {
        userHandle = 'default-user',
        source = 'manual',
        maxMB,
        maxBytes,
        maxCount,
        maxSingleExtraBytes,
        force = false,
        dataRootAbs = '',
    } = {},
) {
    let ctx;
    try {
        ctx = resolveVaultContext(rawStPath, userHandle, dataRootAbs);
    } catch (err) {
        return { ok: false, error: err?.message || 'Thư mục không hợp lệ.' };
    }

    const cap = resolvePermanentBackupCap(maxMB, maxBytes, maxSingleExtraBytes);
    const countPolicy = resolvePermanentBackupMaxCount(maxCount);
    const capBytes = cap.capBytes;
    const singleCap = cap.singleCapBytes;

    const candidates = [];
    const seenAbs = new Set();

    // Tier 1: Core configs & settings (highest priority)
    const addCoreFile = (absPath, relUnderSt) => {
        if (!absPath || !fs.existsSync(absPath) || seenAbs.has(absPath)) return;
        try {
            const st = fs.statSync(absPath);
            if (!st.isFile()) return;
            seenAbs.add(absPath);
            candidates.push({
                abs: absPath,
                relPath: relUnderSt,
                size: st.size,
                mtimeMs: Math.round(st.mtimeMs),
                tier: 1,
            });
        } catch {}
    };

    addCoreFile(path.join(ctx.stPath, 'config.yaml'), 'config.yaml');
    addCoreFile(path.join(ctx.userDir, 'settings.json'), `data/${ctx.userHandle}/settings.json`);
    addCoreFile(path.join(ctx.userDir, 'secrets.json'), `data/${ctx.userHandle}/secrets.json`);

    // Tier 2: Most recent chats (.jsonl)
    const chatFiles = collectFilesRecursive(path.join(ctx.userDir, 'chats'), /\.jsonl$/i, 2);
    for (const f of chatFiles) {
        if (seenAbs.has(f.abs)) continue;
        const subRel = path.relative(ctx.userDir, f.abs).replace(/\\/g, '/');
        candidates.push({
            abs: f.abs,
            relPath: `data/${ctx.userHandle}/${subRel}`,
            size: f.size,
            mtimeMs: f.mtimeMs,
            tier: 2,
        });
        seenAbs.add(f.abs);
    }

    // Tier 3: Recent OpenAI presets & Worldbooks
    const presetFiles = collectFilesRecursive(path.join(ctx.userDir, 'OpenAI Settings'), /\.json$/i, 1);
    const worldFiles = collectFilesRecursive(path.join(ctx.userDir, 'worlds'), /\.json$/i, 1);
    for (const f of [...presetFiles, ...worldFiles].sort((a, b) => (b.mtimeMs - a.mtimeMs) || a.abs.localeCompare(b.abs))) {
        if (seenAbs.has(f.abs)) continue;
        const subRel = path.relative(ctx.userDir, f.abs).replace(/\\/g, '/');
        candidates.push({
            abs: f.abs,
            relPath: `data/${ctx.userHandle}/${subRel}`,
            size: f.size,
            mtimeMs: f.mtimeMs,
            tier: 3,
        });
        seenAbs.add(f.abs);
    }

    const selected = [];
    let totalBytes = 0;
    let skippedOversizedCount = 0;

    for (const item of candidates) {
        if (item.tier > 1 && item.size > singleCap) {
            skippedOversizedCount++;
            continue;
        }
        if (totalBytes + item.size > capBytes) {
            if (item.tier === 1 && selected.length === 0 && item.size <= capBytes) {
                // Allow Tier 1 core file if alone it fits capBytes
            } else {
                skippedOversizedCount++;
                continue;
            }
        }
        selected.push(item);
        totalBytes += item.size;
    }

    if (selected.length === 0) {
        return {
            ok: false,
            error: cap.unlimited
                ? 'Không tìm thấy file cấu hình/save nào để sao lưu.'
                : `Không tìm thấy file cấu hình/save nào trong giới hạn ${cap.capMB} MB để sao lưu.`,
            capMB: cap.capMB,
            unlimited: cap.unlimited,
        };
    }

    const fpLines = [
        `cap:${cap.unlimited ? 'unlimited' : capBytes}`,
        ...selected
            .slice()
            .sort((a, b) => a.relPath.localeCompare(b.relPath))
            .map((e) => `${e.relPath}|${e.size}|${e.mtimeMs}`),
    ];
    const fingerprint = crypto.createHash('sha256').update(fpLines.join('\n')).digest('hex').slice(0, 24);

    if (!force) {
        const existing = listPermanentBackups(ctx.stPath);
        if (existing.length > 0 && existing[0].fingerprint === fingerprint) {
            const pruneRes = !countPolicy.unlimited
                ? prunePermanentBackupsByCount(ctx.stPath, countPolicy.maxCount, { protectId: existing[0].id })
                : { prunedIds: [] };
            return {
                ok: true,
                reused: true,
                permanent: true,
                id: existing[0].id,
                dir: path.join(ctx.vaultRoot, existing[0].id),
                fileCount: existing[0].fileCount,
                totalBytes: existing[0].totalBytes,
                totalMB: existing[0].totalMB,
                capMB: existing[0].capMB,
                maxCount: countPolicy.maxCount,
                unlimited: Boolean(existing[0].unlimited || existing[0].capMB === 0),
                skippedOversizedCount: existing[0].skippedOversizedCount || 0,
                prunedIds: pruneRes.prunedIds,
            };
        }
    }

    const baseId = makeTimestampId();
    let candidateId = baseId;
    let suffix = 2;
    while (fs.existsSync(path.join(ctx.vaultRoot, candidateId))) {
        candidateId = `${baseId}-${suffix++}`;
    }

    const snapDir = path.join(ctx.vaultRoot, candidateId);
    const filesDir = path.join(snapDir, 'files');
    /** @type {Array<{ relPath: string, size: number, mtimeMs: number }>} */
    const manifestEntries = [];
    const totalMB = +(totalBytes / 1048576).toFixed(2);
    const capMB = cap.capMB;
    let manifest;
    try {
        fs.mkdirSync(filesDir, { recursive: true });
        for (const item of selected) {
            const destAbs = path.resolve(filesDir, item.relPath);
            assertInsideRoot(filesDir, destAbs);
            fs.mkdirSync(path.dirname(destAbs), { recursive: true });
            fs.copyFileSync(item.abs, destAbs);
            manifestEntries.push({
                [BACKUP_MANIFEST_KEYS.REL_PATH]: item.relPath,
                [BACKUP_MANIFEST_KEYS.SIZE]: item.size,
                [BACKUP_MANIFEST_KEYS.MTIME_MS]: item.mtimeMs,
            });
        }
        manifest = {
            [BACKUP_MANIFEST_KEYS.ID]: candidateId,
            [BACKUP_MANIFEST_KEYS.PERMANENT]: true,
            [BACKUP_MANIFEST_KEYS.UNLIMITED]: cap.unlimited,
            [BACKUP_MANIFEST_KEYS.CREATED_AT]: new Date().toISOString(),
            [BACKUP_MANIFEST_KEYS.SOURCE]: String(source || 'manual'),
            [BACKUP_MANIFEST_KEYS.USER_HANDLE]: ctx.userHandle,
            [BACKUP_MANIFEST_KEYS.DATA_ROOT_ABS]: ctx.dataRootAbs,
            [BACKUP_MANIFEST_KEYS.FINGERPRINT]: fingerprint,
            [BACKUP_MANIFEST_KEYS.TOTAL_BYTES]: totalBytes,
            [BACKUP_MANIFEST_KEYS.TOTAL_MB]: totalMB,
            [BACKUP_MANIFEST_KEYS.CAP_MB]: capMB,
            [BACKUP_MANIFEST_KEYS.FILE_COUNT]: manifestEntries.length,
            [BACKUP_MANIFEST_KEYS.SKIPPED_OVERSIZED_COUNT]: skippedOversizedCount,
            [BACKUP_MANIFEST_KEYS.ENTRIES]: manifestEntries,
        };
        writeFileAtomic(path.join(snapDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    } catch (err) {
        try { fs.rmSync(snapDir, { recursive: true, force: true }); } catch {}
        return { ok: false, error: `Không thể tạo bản Backup Vĩnh Viễn: ${err?.message || err}` };
    }

    const pruneRes = !countPolicy.unlimited
        ? prunePermanentBackupsByCount(ctx.stPath, countPolicy.maxCount, { protectId: candidateId })
        : { prunedIds: [] };

    return {
        ok: true,
        reused: false,
        permanent: true,
        unlimited: cap.unlimited,
        id: candidateId,
        dir: snapDir,
        fileCount: manifest.fileCount,
        totalBytes,
        totalMB,
        capMB,
        maxCount: countPolicy.maxCount,
        skippedOversizedCount,
        prunedIds: pruneRes.prunedIds,
    };
}

/**
 * @param {string} rawStPath
 * @returns {Array<Record<string, any>>}
 */
export function listPermanentBackups(rawStPath) {
    const stPath = path.resolve(String(rawStPath || '').trim());
    const vaultRoot = path.join(stPath, PERMANENT_BACKUP_DIR_NAME);
    if (!fs.existsSync(vaultRoot)) return [];

    const out = [];
    for (const ent of fs.readdirSync(vaultRoot, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        const mf = path.join(vaultRoot, ent.name, 'manifest.json');
        if (!fs.existsSync(mf)) continue;
        try {
            const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
            const isUnlimited = Boolean(m.unlimited || m.capMB === 0);
            out.push({
                id: m.id || ent.name,
                permanent: true,
                unlimited: isUnlimited,
                createdAt: m.createdAt,
                source: m.source || 'manual',
                userHandle: m.userHandle || 'default-user',
                fingerprint: m.fingerprint || '',
                fileCount: Number(m.fileCount) || (m.entries || []).length,
                totalBytes: Number(m.totalBytes) || 0,
                totalMB: Number(m.totalMB) || 0,
                capMB: isUnlimited ? 0 : (Number(m.capMB) || DEFAULT_PERMANENT_MAX_MB),
                skippedOversizedCount: Number(m.skippedOversizedCount) || 0,
            });
        } catch {}
    }
    out.sort((a, b) => (
        String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
        || String(b.id).localeCompare(String(a.id), undefined, { numeric: true })
    ));
    return out;
}

/**
 * @param {string} rawStPath
 * @param {string} backupId
 * @param {{ isStRunning?: boolean, forceWhenRunning?: boolean, skipPreRestoreSnapshot?: boolean }} [options]
 * @returns {Record<string, any>}
 */
export function restorePermanentBackup(rawStPath, backupId, options = {}) {
    if (options?.isStRunning === true && !options?.forceWhenRunning) {
        return {
            ok: false,
            code: 'ST_RUNNING',
            error: 'SillyTavern đang chạy. Hãy tắt SillyTavern trước khi khôi phục Backup Vĩnh Viễn.',
        };
    }
    const stPath = path.resolve(String(rawStPath || '').trim());
    if (!backupId || /[\\/]/.test(backupId) || backupId.includes('..')) {
        return { ok: false, error: 'Backup ID không hợp lệ.' };
    }
    const vaultRoot = path.join(stPath, PERMANENT_BACKUP_DIR_NAME);
    const snapDir = path.resolve(vaultRoot, backupId);
    try {
        assertInsideRoot(vaultRoot, snapDir);
    } catch {
        return { ok: false, error: 'Backup ID nằm ngoài thư mục bảo vệ.' };
    }
    const mfPath = path.join(snapDir, 'manifest.json');
    if (!fs.existsSync(mfPath)) {
        return { ok: false, error: `Không tìm thấy bản Backup Vĩnh Viễn: ${backupId}` };
    }

    let manifest;
    try {
        manifest = JSON.parse(fs.readFileSync(mfPath, 'utf8'));
    } catch {
        return { ok: false, error: 'File manifest.json của Backup Vĩnh Viễn bị hỏng hoặc không hợp lệ.' };
    }
    if (!manifest || typeof manifest !== 'object' || !Array.isArray(manifest.entries)) {
        return { ok: false, error: 'File manifest.json của Backup Vĩnh Viễn bị hỏng hoặc không hợp lệ.' };
    }

    const filesDir = path.join(snapDir, 'files');
    const dataRootOverride = manifest.dataRootAbs || '';
    const customUserPrefix = `data/${manifest.userHandle || 'default-user'}/`;

    const pairs = [];
    const errors = [];
    for (const entry of manifest.entries) {
        try {
            if (!entry || typeof entry.relPath !== 'string' || !entry.relPath) {
                errors.push('Mục backup trong manifest không hợp lệ.');
                continue;
            }
            const srcAbs = path.resolve(filesDir, entry.relPath);
            assertInsideRoot(filesDir, srcAbs);
            if (!fs.existsSync(srcAbs)) {
                errors.push(`Thiếu file trong kho backup: ${entry.relPath}`);
                continue;
            }
            let dstAbs;
            if (dataRootOverride && entry.relPath.startsWith(customUserPrefix)) {
                const sub = entry.relPath.slice(customUserPrefix.length);
                dstAbs = path.resolve(dataRootOverride, manifest.userHandle || 'default-user', sub);
                assertInsideRoot(path.resolve(dataRootOverride), dstAbs);
            } else {
                dstAbs = path.resolve(stPath, entry.relPath);
                assertInsideRoot(stPath, dstAbs);
            }
            pairs.push({ entry, srcAbs, dstAbs });
        } catch (err) {
            errors.push(`${entry?.relPath || '?'}: ${err?.message || err}`);
        }
    }

    let preSnap = null;
    if (options?.skipPreRestoreSnapshot !== true && pairs.length > 0) {
        try {
            preSnap = createPreRestoreSafetySnapshot(stPath, manifest, pairs);
        } catch (err) {
            return {
                ok: false,
                backupId,
                restoredCount: 0,
                restored: [],
                errors: [`Không thể tạo snapshot cứu hộ trước khi khôi phục: ${err?.message || err}`],
                preRestoreBackupId: null,
                preRestoreBackupDir: null,
            };
        }
    }

    const restored = [];
    for (const { entry, srcAbs, dstAbs } of pairs) {
        let tmpDst = '';
        let renamed = false;
        try {
            fs.mkdirSync(path.dirname(dstAbs), { recursive: true });
            tmpDst = `${dstAbs}.stperm.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}.tmp`;
            fs.copyFileSync(srcAbs, tmpDst);
            renameSyncWithRetry(tmpDst, dstAbs);
            renamed = true;
            restored.push(entry.relPath);
        } catch (err) {
            errors.push(`${entry.relPath}: ${err?.message || err}`);
        } finally {
            if (!renamed && tmpDst) {
                try { if (fs.existsSync(tmpDst)) fs.unlinkSync(tmpDst); } catch {}
            }
        }
    }

    return {
        ok: errors.length === 0,
        backupId,
        restoredCount: restored.length,
        restored,
        errors,
        preRestoreBackupId: preSnap?.id || null,
        preRestoreBackupDir: preSnap?.dir || null,
    };
}

/**
 * @param {string} rawStPath
 * @param {string} backupId
 * @param {{ userConfirmed?: boolean }} [options]
 * @returns {{ ok: boolean, error?: string, deletedId?: string }}
 */
export function deletePermanentBackup(rawStPath, backupId, { userConfirmed = false } = {}) {
    if (userConfirmed !== true) {
        return { ok: false, error: 'Kho Backup Vĩnh Viễn không bao giờ tự xóa — cần người dùng chủ động xác nhận.' };
    }
    const stPath = path.resolve(String(rawStPath || '').trim());
    if (!backupId || /[\\/]/.test(backupId) || backupId.includes('..')) {
        return { ok: false, error: 'Backup ID không hợp lệ.' };
    }
    const vaultRoot = path.join(stPath, PERMANENT_BACKUP_DIR_NAME);
    const snapDir = path.resolve(vaultRoot, backupId);
    try {
        assertInsideRoot(vaultRoot, snapDir);
    } catch {
        return { ok: false, error: 'Backup ID nằm ngoài thư mục bảo vệ.' };
    }
    if (!fs.existsSync(snapDir) || !fs.existsSync(path.join(snapDir, 'manifest.json'))) {
        return { ok: false, error: `Không tìm thấy bản Backup Vĩnh Viễn: ${backupId}` };
    }
    fs.rmSync(snapDir, { recursive: true, force: true });
    return { ok: true, deletedId: backupId };
}

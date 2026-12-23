// @ts-check
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { resolveStWorkspace } from './st-workspace.mjs';
import { BackupSession } from './patch-primitives.mjs';
import { createPermanentBackup } from './permanent-backup.mjs';
import {
    hasGitRepo,
    inspectGitConflicts,
    isLikelyStLagFixModified,
    isRecoverableGitCorePath,
    normalizeCoreRelPath,
    readStPackageVersion,
    recoverGitConflictedCoreFiles,
    sha256Normalized,
} from './vanilla-baseline.mjs';
import { cleanReinstallOptimizations } from './patcher.mjs';
import { CORE_CLEAN_REINSTALL_IDS, PATCH_REGISTRY_MAP } from './patch-registry.mjs';

function defaultExecGit(cwd, args, timeout = 30000) {
    return execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        timeout,
        windowsHide: true,
        maxBuffer: 32 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
    });
}

function defaultExecNpm(cwd, args, timeout = 120000) {
    const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    return execFileSync(npmBin, args, {
        cwd,
        encoding: 'utf8',
        timeout,
        windowsHide: true,
        shell: process.platform === 'win32',
        maxBuffer: 32 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
    });
}

export function isTcpPortBusy(port, host = '127.0.0.1', timeoutMs = 450) {
    const p = Number(port) || 8000;
    return new Promise((resolve) => {
        const sock = new net.Socket();
        let done = false;
        const finish = (busy) => {
            if (done) return;
            done = true;
            try { sock.destroy(); } catch {}
            resolve(busy);
        };
        sock.setTimeout(timeoutMs);
        sock.once('connect', () => finish(true));
        sock.once('timeout', () => finish(false));
        sock.once('error', () => finish(false));
        try {
            sock.connect(p, host);
        } catch {
            finish(false);
        }
    });
}

function readPackageHash(stPath) {
    let combined = '';
    for (const f of ['package.json', 'package-lock.json']) {
        try {
            const abs = path.join(stPath, f);
            if (fs.existsSync(abs)) combined += fs.readFileSync(abs, 'utf8');
        } catch {}
    }
    return sha256Normalized(combined);
}

function collectTrackedLagFixCoreFiles(stPath, execGit) {
    const candidates = new Set();
    for (const id of CORE_CLEAN_REINSTALL_IDS) {
        const desc = PATCH_REGISTRY_MAP.get(id);
        for (const raw of desc?.targets || []) {
            const norm = normalizeCoreRelPath(raw);
            if (isRecoverableGitCorePath(norm)) candidates.add(norm);
        }
    }
    candidates.add('public/index.html');
    try {
        const diffOut = execGit(stPath, ['diff', '--name-only'], 10000);
        for (const line of String(diffOut || '').split(/\r?\n/)) {
            const norm = normalizeCoreRelPath(line);
            if (isRecoverableGitCorePath(norm)) candidates.add(norm);
        }
    } catch {}
    const existing = [];
    for (const norm of candidates) {
        const abs = path.join(stPath, norm);
        if (!fs.existsSync(abs)) continue;
        try {
            const txt = fs.readFileSync(abs, 'utf8');
            if (isLikelyStLagFixModified(txt)) existing.push(norm);
        } catch {}
    }
    return existing;
}

export async function recoverGitConflictsAndReapply(rawStPath, userHandle = '', options = {}) {
    let ws;
    try {
        ws = resolveStWorkspace(rawStPath, userHandle, { requireServerJs: true });
    } catch {
        return { ok: false, error: 'Đường dẫn SillyTavern không hợp lệ.' };
    }
    const { stPath, userHandle: targetUser } = ws;
    const conflicts = inspectGitConflicts(stPath);
    const conflictPaths = conflicts.files.map((f) => f.relPath);
    const backup = new BackupSession(stPath, targetUser, ['recover_git_conflicts']);
    const recovery = recoverGitConflictedCoreFiles(stPath, backup, conflictPaths);
    const backupId = backup.saveManifest();

    if (!recovery.ok) {
        return {
            ok: false,
            error: `Chưa thể khôi phục sạch toàn bộ file xung đột (${recovery.failed.map((f) => f.relPath).join(', ')}).`,
            backupId,
            conflictsBefore: conflicts,
            recovery,
        };
    }

    let applyResult = null;
    if (options.reapply !== false) {
        applyResult = await cleanReinstallOptimizations(stPath, targetUser, {
            ...options,
            cleanBaseUpgrade: true,
        });
    }

    const conflictsAfter = inspectGitConflicts(stPath);
    return {
        ok: (!applyResult || applyResult.ok !== false) && conflictsAfter.count === 0,
        backupId,
        recoveredFiles: recovery.recovered,
        conflictsBefore: conflicts,
        conflictsAfter,
        applyResult,
    };
}

export async function runSafeStUpdate(rawStPath, userHandle = '', options = {}) {
    let ws;
    try {
        ws = resolveStWorkspace(rawStPath, userHandle, { requireServerJs: true });
    } catch {
        return { ok: false, stage: 'validate', error: 'Đường dẫn SillyTavern không hợp lệ.' };
    }
    const { stPath, userHandle: targetUser, config, dataRootAbs } = ws;
    const execGit = options.execGit || defaultExecGit;
    const execNpm = options.execNpm || defaultExecNpm;
    const portBusyFn = options.isPortBusy || isTcpPortBusy;

    if (!hasGitRepo(stPath)) {
        return {
            ok: false,
            stage: 'no_git',
            error: 'Thư mục SillyTavern này không được cài qua Git (không có .git). Hãy tải bản mới thủ công rồi chạy lại ST-LagFix.',
        };
    }

    if (options.skipPortCheck !== true) {
        const port = Number(config?.port) || 8000;
        const busy = await portBusyFn(port);
        if (busy) {
            return {
                ok: false,
                stage: 'server_running',
                error: `SillyTavern đang chạy trên cổng ${port}. Hãy đóng hẳn cửa sổ SillyTavern trước khi cập nhật an toàn.`,
            };
        }
    }

    const beforeVersion = readStPackageVersion(stPath);
    const beforePkgHash = readPackageHash(stPath);
    let beforeHead = '';
    try {
        beforeHead = String(execGit(stPath, ['rev-parse', '--short', 'HEAD'], 5000) || '').trim();
    } catch (err) {
        return { ok: false, stage: 'git_head', error: `Không đọc được phiên bản Git hiện tại: ${err?.message || err}` };
    }

    const permanentBackup = options.skipPermanentBackup === true
        ? null
        : createPermanentBackup(stPath, {
            userHandle: targetUser,
            source: 'safe-st-update',
            dataRootAbs,
            ...(options.permanentBackupMaxMB !== undefined ? { maxMB: options.permanentBackupMaxMB } : {}),
            ...(options.permanentBackupMaxCount !== undefined ? { maxCount: options.permanentBackupMaxCount } : {}),
        });

    const conflicts = inspectGitConflicts(stPath);
    const lagFixFiles = collectTrackedLagFixCoreFiles(stPath, execGit);
    const resetTargets = [...new Set([...conflicts.files.map((f) => f.relPath), ...lagFixFiles])];
    const backup = new BackupSession(stPath, targetUser, ['safe_st_update']);
    if (resetTargets.length > 0) {
        const rec = recoverGitConflictedCoreFiles(stPath, backup, resetTargets);
        if (!rec.ok) {
            backup.saveManifest();
            return {
                ok: false,
                stage: 'reset_core',
                error: `Không trả sạch được file lõi trước khi cập nhật: ${rec.failed.map((f) => f.relPath).join(', ')}`,
                permanentBackup,
            };
        }
    }
    const backupId = backup.saveManifest();

    let pullOutput = '';
    try {
        pullOutput = String(execGit(stPath, ['pull', '--ff-only'], 60000) || '').trim();
    } catch (err) {
        const stderr = String(err?.stderr || err?.message || '').trim();
        return {
            ok: false,
            stage: 'git_pull',
            error: 'Không thể kéo bản cập nhật mới (kiểm tra mạng hoặc nhánh Git đã bị chỉnh sửa khác chuẩn). Dữ liệu data/ vẫn nguyên vẹn 100%.',
            stderr,
            backupId,
            permanentBackup,
            beforeVersion,
            beforeHead,
        };
    }

    let afterHead = beforeHead;
    try {
        afterHead = String(execGit(stPath, ['rev-parse', '--short', 'HEAD'], 5000) || '').trim() || beforeHead;
    } catch {}
    const afterVersion = readStPackageVersion(stPath);
    const afterPkgHash = readPackageHash(stPath);

    let npmRan = false;
    if (afterPkgHash !== beforePkgHash && options.skipNpmInstall !== true) {
        try {
            execNpm(stPath, ['install', '--no-save', '--no-audit', '--no-fund', '--loglevel=error', '--no-progress', '--omit=dev', '--ignore-scripts'], 180000);
            npmRan = true;
        } catch (err) {
            return {
                ok: false,
                stage: 'npm_install',
                error: 'Đã cập nhật mã nguồn ST nhưng bước npm install bị lỗi. Hãy kiểm tra kết nối mạng rồi thử lại.',
                stderr: String(err?.stderr || err?.message || '').trim(),
                backupId,
                permanentBackup,
                beforeVersion,
                afterVersion,
                beforeHead,
                afterHead,
            };
        }
    }

    let applyResult = null;
    if (options.reapply !== false) {
        applyResult = await cleanReinstallOptimizations(stPath, targetUser, {
            ...options,
            cleanBaseUpgrade: true,
        });
    }

    return {
        ok: !applyResult || applyResult.ok !== false,
        beforeVersion,
        afterVersion,
        beforeHead,
        afterHead,
        updated: beforeHead !== afterHead,
        resetCoreCount: resetTargets.length,
        npmRan,
        pullOutput,
        backupId,
        permanentBackup,
        applyResult,
    };
}

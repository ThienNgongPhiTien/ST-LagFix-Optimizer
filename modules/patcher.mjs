import fs from 'node:fs';
import path from 'node:path';
import { resolveStWorkspace } from './st-workspace.mjs';
import { BackupSession, listBackups, restoreBackup } from './patch-primitives.mjs';
import {
    createPermanentBackup,
    listPermanentBackups,
    restorePermanentBackup,
    deletePermanentBackup,
} from './permanent-backup.mjs';
import {
    PATCH_REGISTRY_MAP,
    PATCH_INSPECTOR_STATUS_KEY,
    CORE_CLEAN_REINSTALL_IDS,
    resolvePatchOrder,
} from './patch-registry.mjs';
import { inspectCorePatches } from './core-patch-inspector.mjs';
import { TOOL_VERSION } from './logger.mjs';
import {
    captureVanillaBaseline,
    hasGitRepo,
    isLikelyStLagFixModified,
    isSafeCoreCodeRelPath,
    loadLagFixState,
    normalizeCoreRelPath,
    prepareCleanCoreFiles,
    readStPackageVersion,
    resolveCleanCoreSource,
    saveLagFixState,
    sha256Normalized,
} from './vanilla-baseline.mjs';
import {
    applyConfigAndSettingsPatches,
    applyMaintenancePatches,
    installLagProfiler,
    removeLagProfiler,
    toggleUltraLiteMode,
} from './patches/config-and-settings.mjs';
import { applyPngAndCharsPatches } from './patches/png-and-chars.mjs';
import { applyWorldInfoPatches } from './patches/worldinfo-patches.mjs';
import { applyChatsAndTokensPatches } from './patches/chats-and-tokens.mjs';
import { applyFrontendAndServerPatches } from './patches/frontend-and-server.mjs';
import { applyWavePatches } from './patches/waves-v8-v9-v10.mjs';

export {
    listBackups,
    restoreBackup,
    createPermanentBackup,
    listPermanentBackups,
    restorePermanentBackup,
    deletePermanentBackup,
    installLagProfiler,
    removeLagProfiler,
    toggleUltraLiteMode,
};

function collectCoreTargetsForPatch(id) {
    const desc = PATCH_REGISTRY_MAP.get(id);
    if (!desc) return [];
    const out = [];
    for (const raw of desc.targets || []) {
        if (isSafeCoreCodeRelPath(raw)) out.push(raw);
    }
    return out;
}

/**
 * @typedef {object} PatchOutcome
 * @property {string} id
 * @property {'applied'|'skipped'|'already_applied'|'incompatible'|'failed'} status
 * @property {string} message
 */

/**
 * @typedef {object} IncompatibleHookInfo
 * @property {string} checkId
 * @property {string} rel
 * @property {string} needle
 */

/**
 * @typedef {object} ApplyOptimizationsOptions
 * @property {boolean} [forceCleanReinstall]
 * @property {boolean} [cleanBaseUpgrade]
 * @property {string} [sourceStPath]
 * @property {boolean} [isAndroid]
 * @property {string} [platform]
 * @property {boolean} [dryRunPreflight]
 * @property {boolean} [skipPermanentBackup]
 * @property {number} [permanentBackupMaxMB]
 * @property {number} [permanentBackupMaxCount]
 * @property {number} [ramMB]
 */

/**
 * @typedef {object} ApplyOptimizationsResult
 * @property {boolean} ok
 * @property {string} [error]
 * @property {string|null} [backupId]
 * @property {string|null} [backupDir]
 * @property {Array<{action: string, relPath: string}>} [backedUpFiles]
 * @property {IncompatibleHookInfo[]} [incompatibleFiles]
 * @property {object} [cleanBaseReport]
 * @property {{applied: number, skipped: number, incompatible: number, failed: number}} [summary]
 * @property {PatchOutcome[]} [results]
 * @property {object} [permanentBackup]
 */

/**
 * Applies selected optimization fixes safely with automatic backup, Clean-Base Re-Apply, and syntax verification.
 * @param {string} rawStPath
 * @param {string} userHandle
 * @param {string[]} [selectedIds]
 * @param {ApplyOptimizationsOptions} [options]
 * @returns {Promise<ApplyOptimizationsResult>}
 */
export async function applyOptimizations(rawStPath, userHandle, selectedIds = [], options = {}) {
    let ws;
    try {
        ws = resolveStWorkspace(rawStPath, userHandle, { requireServerJs: true });
    } catch {
        return { ok: false, error: 'Đường dẫn SillyTavern không hợp lệ.' };
    }

    const {
        stPath,
        configPath,
        config,
        dataRootAbs,
        userHandle: targetUser,
        userDir,
        settingsPath,
        presetsDir,
        charsDir,
        worldsDir,
    } = ws;

    const orderedRequested = resolvePatchOrder(selectedIds);
    const forceCleanReinstall = options.forceCleanReinstall === true;
    const useCleanBase = options.cleanBaseUpgrade !== false;
    const sourceStPath = options.sourceStPath ? path.resolve(String(options.sourceStPath)) : stPath;
    const isAndroid = Boolean(options.isAndroid);
    const platform = options.platform || process.platform;

    const preFileCache = new Map();
    const readPreCached = (rel) => {
        const key = String(rel).replace(/\\/g, '/');
        if (preFileCache.has(key)) return preFileCache.get(key);
        const absF = path.join(stPath, rel);
        const txt = fs.existsSync(absF) ? fs.readFileSync(absF, 'utf8') : null;
        preFileCache.set(key, txt);
        return txt;
    };
    const preInspect = inspectCorePatches(stPath, isAndroid, platform, { fileCache: preFileCache });
    const preModifiedFiles = new Set();
    for (const id of orderedRequested) {
        for (const rel of collectCoreTargetsForPatch(id)) {
            if (preModifiedFiles.has(rel)) continue;
            try {
                const txt = readPreCached(rel);
                if (txt !== null && isLikelyStLagFixModified(txt)) {
                    preModifiedFiles.add(rel);
                }
            } catch {}
        }
    }
    const markBatchSyntaxFailures = (failedFiles, targetResults) => {
        if (!failedFiles || failedFiles.length === 0) return;
        const failByRel = new Map(failedFiles.map((f) => [normalizeCoreRelPath(f.relPath), f.error]));
        for (let i = 0; i < targetResults.length; i++) {
            const r = targetResults[i];
            if (!r || r.status !== 'applied') continue;
            const hitRel = collectCoreTargetsForPatch(r.id).find((rel) => failByRel.has(normalizeCoreRelPath(rel)));
            if (hitRel) {
                targetResults[i] = {
                    ...r,
                    status: 'failed',
                    message: `Lỗi kiểm tra cú pháp ${hitRel} (đã tự hoàn tác): ${failByRel.get(normalizeCoreRelPath(hitRel))}`,
                };
            }
        }
    };
    const runGroups = async (runCtx) => {
        const cfgRes = await applyConfigAndSettingsPatches(runCtx);
        if (cfgRes?.aborted) return cfgRes.aborted;
        await applyPngAndCharsPatches(runCtx);
        await applyWorldInfoPatches(runCtx);
        await applyChatsAndTokensPatches(runCtx);
        await applyFrontendAndServerPatches(runCtx);
        await applyWavePatches(runCtx);
        await applyMaintenancePatches(runCtx);
        return null;
    };

    const permanentBackup = (options.dryRunPreflight === true || options.skipPermanentBackup === true)
        ? null
        : createPermanentBackup(stPath, {
            userHandle: targetUser,
            source: forceCleanReinstall ? 'clean-reinstall' : 'optimizer',
            dataRootAbs,
            ...(options.permanentBackupMaxMB !== undefined ? { maxMB: options.permanentBackupMaxMB } : {}),
            ...(options.permanentBackupMaxCount !== undefined ? { maxCount: options.permanentBackupMaxCount } : {}),
        });

    let cleanBaseReport = { resetFiles: [], fallbackFiles: [], alreadyCleanFiles: [], counts: { reset: 0, fallback: 0, alreadyClean: 0 } };
    const restoredOnFailure = [];
    const effectiveSet = new Set(orderedRequested);
    let orderedEffective = [...orderedRequested];
    let backup = new BackupSession(stPath, targetUser, orderedRequested);
    let results = [];
    let incompatibleFiles = [];

    if (forceCleanReinstall) {
        const filesToReset = new Set();
        for (const id of orderedRequested) {
            for (const rel of collectCoreTargetsForPatch(id)) filesToReset.add(rel);
        }
        for (const [id, statusKey] of Object.entries(PATCH_INSPECTOR_STATUS_KEY)) {
            if (effectiveSet.has(id)) continue;
            if (preInspect[statusKey] !== 'already_applied') continue;
            if (collectCoreTargetsForPatch(id).some((rel) => filesToReset.has(rel))) {
                effectiveSet.add(id);
            }
        }
        orderedEffective = resolvePatchOrder([...effectiveSet]);
        backup = new BackupSession(stPath, targetUser, orderedEffective);
        if (filesToReset.size > 0) {
            cleanBaseReport = prepareCleanCoreFiles({
                targetRoot: stPath,
                sourceStPath,
                backup,
                relPaths: [...filesToReset],
                readOnlySource: Boolean(options.dryRunPreflight),
                forceReset: true,
            });
        }
        const recordHookOutcome = (checkId, relPath, resObj, label, appliedParts, failedParts) => {
            if (resObj.changed) appliedParts.push(label);
            if (resObj.status === 'incompatible') {
                incompatibleFiles.push({ checkId, rel: relPath, needle: label });
                failedParts.push(`hook ${relPath} không khớp anchor (${resObj.reason || label})`);
            }
            if (resObj.status === 'failed') failedParts.push(resObj.reason);
        };
        backup.beginJsBatch();
        const aborted = await runGroups({
            stPath, configPath, config, dataRootAbs, targetUser, userDir, settingsPath, presetsDir, charsDir, worldsDir,
            selected: new Set(orderedEffective), backup, results, incompatibleFiles, options, recordHookOutcome,
        });
        const cleanCommit = await backup.commitJsBatch();
        markBatchSyntaxFailures(cleanCommit.failedFiles, results);
        if (aborted) return aborted;
    } else {
        // Pre-capture untouched vanilla baselines before first-time patching so non-git .zip installs build their vault cleanly
        if (useCleanBase && options.dryRunPreflight !== true) {
            const baselineSource = hasGitRepo(stPath) ? 'git_head' : 'disk_unpatched';
            const seenCap = new Set();
            for (const id of orderedRequested) {
                for (const rel of collectCoreTargetsForPatch(id)) {
                    if (seenCap.has(rel)) continue;
                    seenCap.add(rel);
                    try {
                        const txt = readPreCached(rel);
                        if (txt !== null && !isLikelyStLagFixModified(txt)) {
                            captureVanillaBaseline(stPath, rel, txt, baselineSource);
                        }
                    } catch {}
                }
            }
        }

        const recordHookOutcome = (checkId, relPath, resObj, label, appliedParts, failedParts) => {
            if (resObj.changed) appliedParts.push(label);
            if (resObj.status === 'incompatible') {
                incompatibleFiles.push({ checkId, rel: relPath, needle: label });
                failedParts.push(`hook ${relPath} không khớp anchor (${resObj.reason || label})`);
            }
            if (resObj.status === 'failed') failedParts.push(resObj.reason);
        };
        backup.beginJsBatch(preFileCache);
        const aborted = await runGroups({
            stPath, configPath, config, dataRootAbs, targetUser, userDir, settingsPath, presetsDir, charsDir, worldsDir,
            selected: new Set(orderedRequested), backup, results, incompatibleFiles, options, recordHookOutcome,
        });
        const firstCommit = await backup.commitJsBatch();
        markBatchSyntaxFailures(firstCommit.failedFiles, results);
        if (aborted) return aborted;

        // Clean-Base Recovery: only when an incremental pass hit incompatible OR silent skipped-loop on a previously LagFix-patched file
        if (useCleanBase && orderedRequested.length > 0) {
            const candidateFiles = new Set();
            for (const inc of incompatibleFiles) {
                const norm = normalizeCoreRelPath(inc.rel);
                if (isSafeCoreCodeRelPath(norm) && preModifiedFiles.has(norm)) {
                    candidateFiles.add(norm);
                }
            }
            const resultStatusById = new Map(results.map((r) => [r.id, r.status]));
            const skippedWithStatus = orderedRequested.filter((id) => PATCH_INSPECTOR_STATUS_KEY[id] && resultStatusById.get(id) === 'skipped');
            if (skippedWithStatus.length > 0) {
                const midInspect = inspectCorePatches(stPath, isAndroid, platform);
                for (const id of skippedWithStatus) {
                    const statusKey = PATCH_INSPECTOR_STATUS_KEY[id];
                    if (midInspect[statusKey] === 'needs_patch' || midInspect[statusKey] === 'incompatible') {
                        for (const rel of collectCoreTargetsForPatch(id)) {
                            if (preModifiedFiles.has(rel)) candidateFiles.add(rel);
                        }
                    }
                }
            }
            const recoverableFiles = [];
            for (const rel of candidateFiles) {
                const absF = path.join(stPath, rel);
                if (!fs.existsSync(absF)) continue;
                const probe = resolveCleanCoreSource(sourceStPath, rel, { preferGitHead: true, readOnly: true });
                if (probe.ok) recoverableFiles.push(rel);
            }

            if (recoverableFiles.length > 0) {
                const recSet = new Set(recoverableFiles);
                for (const [id, statusKey] of Object.entries(PATCH_INSPECTOR_STATUS_KEY)) {
                    if (effectiveSet.has(id)) continue;
                    if (preInspect[statusKey] !== 'already_applied') continue;
                    if (collectCoreTargetsForPatch(id).some((rel) => recSet.has(rel))) {
                        effectiveSet.add(id);
                    }
                }
                orderedEffective = resolvePatchOrder([...effectiveSet]);
                cleanBaseReport = prepareCleanCoreFiles({
                    targetRoot: stPath,
                    sourceStPath,
                    backup,
                    relPaths: recoverableFiles,
                    readOnlySource: Boolean(options.dryRunPreflight),
                    forceReset: true,
                });

                const recResults = [];
                const recIncomp = [];
                const recHookOutcome = (checkId, relPath, resObj, label, appliedParts, failedParts) => {
                    if (resObj.changed) appliedParts.push(label);
                    if (resObj.status === 'incompatible') {
                        recIncomp.push({ checkId, rel: relPath, needle: label });
                        failedParts.push(`hook ${relPath} không khớp anchor (${resObj.reason || label})`);
                    }
                    if (resObj.status === 'failed') failedParts.push(resObj.reason);
                };
                backup.beginJsBatch();
                const recAborted = await runGroups({
                    stPath, configPath, config, dataRootAbs, targetUser, userDir, settingsPath, presetsDir, charsDir, worldsDir,
                    selected: new Set(orderedEffective), backup, results: recResults, incompatibleFiles: recIncomp, options, recordHookOutcome: recHookOutcome,
                });
                const recCommit = await backup.commitJsBatch();
                markBatchSyntaxFailures(recCommit.failedFiles, recResults);
                if (recAborted) return recAborted;

                const recById = new Map(recResults.map((r) => [r.id, r]));
                results = results.map((r) => recById.get(r.id) || r);
                for (const r of recResults) {
                    if (!results.some((x) => x.id === r.id)) results.push(r);
                }
                incompatibleFiles = recIncomp;
            }
        }
    }

    // Roll back any individual file that was reset to vanilla but ended up incompatible/failed afterwards
    if (cleanBaseReport.resetFiles.length > 0 && incompatibleFiles.length > 0) {
        const incompRelSet = new Set(incompatibleFiles.map((f) => normalizeCoreRelPath(f.rel)));
        for (const rf of cleanBaseReport.resetFiles) {
            if (incompRelSet.has(rf.relPath)) {
                const absFile = path.join(stPath, rf.relPath);
                backup.restoreSingleFile(absFile);
                restoredOnFailure.push(rf.relPath);
            }
        }
    }

    if (options.dryRunPreflight !== true) {
        try {
            const state = loadLagFixState(stPath);
            const resetMetaByRel = new Map(cleanBaseReport.resetFiles.map((rf) => [rf.relPath, rf]));
            const touchedCore = new Set();
            for (const id of orderedEffective) {
                for (const rel of collectCoreTargetsForPatch(id)) touchedCore.add(rel);
            }
            for (const rel of touchedCore) {
                const absFile = path.join(stPath, rel);
                if (!fs.existsSync(absFile)) continue;
                const curHash = sha256Normalized(fs.readFileSync(absFile, 'utf8'));
                const rf = resetMetaByRel.get(rel);
                const prev = state.files[rel] || {};
                state.files[rel] = {
                    vanillaHash: rf?.vanillaHash || prev.vanillaHash || '',
                    source: rf?.source || prev.source || 'legacy_incremental',
                    patchedHash: curHash,
                    toolVersion: TOOL_VERSION,
                };
            }
            state.toolVersion = TOOL_VERSION;
            state.stVersion = readStPackageVersion(stPath);
            state.updatedAt = new Date().toISOString();
            saveLagFixState(stPath, state);
        } catch {}
    }

    const backupId = backup.saveManifest();
    const summary = {
        applied: results.filter(r => r.status === 'applied').length,
        skipped: results.filter(r => r.status === 'skipped').length,
        incompatible: results.filter(r => r.status === 'incompatible').length,
        failed: results.filter(r => r.status === 'failed').length,
    };

    return {
        ok: true,
        backupId,
        backupDir: backupId ? backup.dir : null,
        backedUpFiles: backup.entries.map(e => ({ action: e.action, relPath: e.relPath })),
        incompatibleFiles,
        cleanBaseReport: {
            ...cleanBaseReport,
            restoredOnFailure,
            reappliedIds: orderedEffective.filter((id) => !orderedRequested.includes(id)),
        },
        summary,
        results,
        ...(permanentBackup ? { permanentBackup } : {}),
    };
}

/**
 * Resets SillyTavern core code files back to pristine vanilla source (without touching `data/`)
 * and re-applies the latest optimization suite cleanly in one pass.
 * @param {string} rawStPath
 * @param {string} [userHandle]
 * @param {ApplyOptimizationsOptions & { selectedIds?: string[] }} [options]
 * @returns {Promise<ApplyOptimizationsResult>}
 */
export async function cleanReinstallOptimizations(rawStPath, userHandle = 'default-user', options = {}) {
    const requested = Array.isArray(options.selectedIds) && options.selectedIds.length > 0
        ? options.selectedIds
        : CORE_CLEAN_REINSTALL_IDS;
    return applyOptimizations(rawStPath, userHandle, requested, {
        ...options,
        cleanBaseUpgrade: true,
        forceCleanReinstall: true,
    });
}

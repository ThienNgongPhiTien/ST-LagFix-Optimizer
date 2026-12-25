// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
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
    findMissingDependencies,
} from './patch-registry.mjs';
import { hasCoreHookPredicate, isCoreHookApplied } from './core-patch-specs.mjs';
import { verifyCommittedPatchPostConditions } from './core-file-pipeline.mjs';
import { inspectCorePatches } from './core-patch-inspector.mjs';
import { TOOL_VERSION } from './logger.mjs';
import {
    captureVanillaBaseline,
    hasGitRepo,
    hasGitConflictMarkers,
    isLikelyStLagFixModified,
    isSafeCoreCodeRelPath,
    loadLagFixState,
    normalizeCoreRelPath,
    prepareCleanCoreFiles,
    readStPackageVersion,
    recoverGitConflictedCoreFiles,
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
import { patchWorldInfoServer } from './patches/worldinfo-server-patch.mjs';
import { patchWorldInfoClient } from './patches/worldinfo-client-patch.mjs';
import { patchChatsBufferServer } from './patches/chats-buffer-server-patch.mjs';
import { patchChatsBufferClient } from './patches/chats-buffer-client-patch.mjs';
import {
    applyTokenizerCachePatch,
    applyRamCachesPatch,
    applyOpenAiPresetsLazyPatch,
    applyMacros2PerfPatch,
} from './patches/ram-caches-and-tokens-patch.mjs';
import { applyFrontendRenderPatch } from './patches/frontend-render-patch.mjs';
import { applyServerMiscPatch, applyExtFetchHooksPatch } from './patches/server-misc-patch.mjs';
import { patchServerStartupLazyRouters } from './patches/server-startup-patch.mjs';
import { applySqliteIndexPatch } from './patches/sqlite-index-patch.mjs';
import { applyWave8Patches } from './patches/wave-http-boot-patch.mjs';
import { applyWave9And10Patches } from './patches/wave-network-plugin-patch.mjs';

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
 * @property {boolean} [forceOverwrite]
 * @property {boolean} [cleanBaseUpgrade]
 * @property {string} [sourceStPath]
 * @property {boolean} [isAndroid]
 * @property {string} [platform]
 * @property {boolean} [dryRunPreflight]
 * @property {boolean} [skipPermanentBackup]
 * @property {number} [permanentBackupMaxMB]
 * @property {number} [permanentBackupMaxCount]
 * @property {number} [ramMB]
 * @property {number} [totalRamGB]
 * @property {boolean} [includeDependencies]
 * @property {boolean} [strictPostConditions]
 * @property {boolean} [forceUpdateLauncher]
 */

/**
 * @typedef {object} ApplyOptimizationsResult
 * @property {boolean} ok
 * @property {string} [error]
 * @property {string|null} [backupId]
 * @property {string|null} [backupDir]
 * @property {Array<{action?: string, relPath: string}>} [backedUpFiles]
 * @property {IncompatibleHookInfo[]} [incompatibleFiles]
 * @property {object} [cleanBaseReport]
 * @property {{applied: number, skipped: number, incompatible: number, failed: number}} [summary]
 * @property {PatchOutcome[]} [results]
 * @property {object | null} [postConditionReport]
 * @property {string[]} [warnings]
 * @property {Array<{id: string, missingHooks: string[]}>} [postConditionFailures]
 * @property {{missing: string[], autoIncluded: string[]}} [dependencyReport]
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

    let orderedRequested = resolvePatchOrder(selectedIds);
    const forceCleanReinstall = options.forceCleanReinstall === true;
    const forceOverwrite = options.forceOverwrite === true || forceCleanReinstall;
    const useCleanBase = options.cleanBaseUpgrade !== false;
    const sourceStPath = options.sourceStPath ? path.resolve(String(options.sourceStPath)) : stPath;
    const isAndroid = Boolean(options.isAndroid);
    const platform = options.platform || process.platform;

    /** @type {Map<string, string | null>} */
    const preFileCache = new Map();
    /** @param {string} rel */
    const readPreCached = (rel) => {
        const key = String(rel).replace(/\\/g, '/');
        if (preFileCache.has(key)) return preFileCache.get(key);
        const absF = path.join(stPath, rel);
        const txt = fs.existsSync(absF) ? fs.readFileSync(absF, 'utf8') : null;
        preFileCache.set(key, txt);
        return txt;
    };
    const preInspect = inspectCorePatches(stPath, isAndroid, platform, { fileCache: preFileCache });
    /** @type {Map<string, string>} */
    const preStatusById = new Map();
    for (const [id, statusKey] of Object.entries(PATCH_INSPECTOR_STATUS_KEY)) {
        if (preInspect[statusKey]) preStatusById.set(id, preInspect[statusKey]);
    }
    let missingDependencies = findMissingDependencies(orderedRequested, preStatusById);
    const autoIncludedDependencies = [];
    const warnings = [];
    if (options.includeDependencies === true && missingDependencies.length > 0) {
        autoIncludedDependencies.push(...missingDependencies);
        orderedRequested = resolvePatchOrder([...new Set([...orderedRequested, ...missingDependencies])]);
        missingDependencies = [];
    } else if (missingDependencies.length > 0) {
        warnings.push(`Thiếu patch phụ thuộc bắt buộc chưa áp dụng: ${missingDependencies.join(', ')}.`);
    }
    const toPostConditionFailures = (report) => {
        const mismatches = report?.meta?.mismatches;
        if (!Array.isArray(mismatches) || mismatches.length === 0) return [];
        const byId = new Map();
        for (const m of mismatches) {
            if (!byId.has(m.patchId)) byId.set(m.patchId, []);
            const list = byId.get(m.patchId);
            if (!list.includes(m.rel)) list.push(m.rel);
        }
        return [...byId.entries()].map(([id, missingHooks]) => ({ id, missingHooks }));
    };
    const runPostConditionCheck = (orderedIds, targetResults, targetIncompatible) => verifyCommittedPatchPostConditions({
        stPath,
        orderedPatchIds: orderedIds,
        results: targetResults,
        incompatibleFiles: targetIncompatible,
        patchRegistryMap: PATCH_REGISTRY_MAP,
        hasCoreHookPredicateFn: hasCoreHookPredicate,
        isCoreHookAppliedFn: isCoreHookApplied,
        isSafeCoreCodeRelPathFn: isSafeCoreCodeRelPath,
        downgradeResults: options.strictPostConditions !== false,
    });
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
        if (runCtx.selected.has('patch_worldinfo_perf')) {
            const rSrv = await patchWorldInfoServer(runCtx);
            const wiServerReady = ('changed' in rSrv && rSrv.changed) || rSrv.status === 'already_applied';
            if (rSrv.status === 'incompatible') runCtx.incompatibleFiles.push({ checkId: 'patch_worldinfo_perf', rel: 'src/endpoints/worldinfo.js', needle: 'Router' });
            const rCli = await patchWorldInfoClient(runCtx, wiServerReady);
            const failed = [rSrv, rCli].find((r) => r.status === 'failed');
            if (rCli.status === 'incompatible') runCtx.incompatibleFiles.push({ checkId: 'patch_worldinfo_perf', rel: 'public/scripts/world-info.js', needle: 'worldInfoCache / displayWorldEntries' });
            if (failed) runCtx.results.push({ id: 'patch_worldinfo_perf', status: 'failed', message: failed.reason });
            else if (rSrv.status === 'incompatible' || rCli.status === 'incompatible') runCtx.results.push({ id: 'patch_worldinfo_perf', status: 'incompatible', message: 'Phiên bản World Info khác chuẩn — cần đưa về bản gốc ST hoặc dùng nút Cài lại sạch.' });
            else if (('changed' in rSrv && rSrv.changed) || rCli.changed) runCtx.results.push({ id: 'patch_worldinfo_perf', status: 'applied', message: 'Đã vá World Info v6.3.0: Aho-Corasick O(Haystack) + Chống tải trùng song song loadWorldInfo() + Fast Clone & Cache Hash getSortedEntries() + Tách warmup + Quiet Hot-Loop Log + Virtualizer v4.7.' });
            else runCtx.results.push({ id: 'patch_worldinfo_perf', status: 'skipped', message: 'World Info đã được cập nhật lên bản tối ưu mới nhất sẵn rồi.' });
        }
        if (runCtx.selected.has('patch_chats_buffer')) {
            const r = await patchChatsBufferServer(runCtx);
            const rChatClient = await patchChatsBufferClient(runCtx);
            if (r.status === 'incompatible') runCtx.incompatibleFiles.push({ checkId: 'patch_chats_buffer', rel: 'src/endpoints/chats.js', needle: 'getChatInfo' });
            const chatCombinedOk = (r.changed || rChatClient.changed);
            const chatIncompatParts = [];
            if (r.status === 'incompatible') chatIncompatParts.push('src/endpoints/chats.js');
            if (rChatClient.status === 'incompatible') chatIncompatParts.push('public/script.js');
            const chatCombinedFail = (r.status === 'failed'
                ? r.reason
                : (rChatClient.status === 'failed'
                    ? rChatClient.reason
                    : (chatIncompatParts.length > 0
                        ? `${chatIncompatParts.join(' & ')} không khớp anchor (cấu trúc phiên bản ST khác chuẩn)`
                        : null)));
            runCtx.results.push({
                id: 'patch_chats_buffer',
                status: chatCombinedFail ? 'failed' : (chatCombinedOk ? 'applied' : 'skipped'),
                message: chatCombinedFail || (chatCombinedOk
                    ? 'Đã bật Streaming Load/Save giữ nguyên vẹn (>500 MB) + Gộp lưu chat v9.1.1 + Quét Buffer 1 MB + Hot Chat RAM Cache.'
                    : 'chats.js & script.js đã bật tối ưu Streaming >500 MB & Lá chắn an toàn save v9.1.1.'),
            });
        }
        await applyTokenizerCachePatch(runCtx);
        await applyRamCachesPatch(runCtx);
        await applyOpenAiPresetsLazyPatch(runCtx);
        await applyMacros2PerfPatch(runCtx);
        await applyFrontendRenderPatch(runCtx);
        await applyServerMiscPatch(runCtx);
        if (runCtx.selected.has('patch_v14_lazy_routers')) {
            const rLazy = await patchServerStartupLazyRouters(runCtx);
            if (rLazy.status === 'incompatible') {
                runCtx.incompatibleFiles.push({ checkId: 'patch_v14_lazy_routers', rel: 'src/server-startup.js', needle: 'setupPrivateEndpoints' });
                runCtx.results.push({ id: 'patch_v14_lazy_routers', status: 'incompatible', message: rLazy.reason || 'src/server-startup.js không khớp cấu trúc router chuẩn.' });
            } else if (rLazy.status === 'failed') {
                runCtx.results.push({ id: 'patch_v14_lazy_routers', status: 'failed', message: rLazy.reason || 'Không thể vá src/server-startup.js.' });
            } else if (rLazy.changed) {
                runCtx.results.push({ id: 'patch_v14_lazy_routers', status: 'applied', message: 'Đã bật nạp lười (lazy mount) các router lạnh trong src/server-startup.js.' });
            } else {
                runCtx.results.push({ id: 'patch_v14_lazy_routers', status: rLazy.status === 'already_applied' ? 'already_applied' : 'skipped', message: rLazy.status === 'already_applied' ? 'src/server-startup.js đã bật lazy mount router lạnh sẵn rồi.' : (rLazy.reason || 'Bỏ qua src/server-startup.js.') });
            }
        }
        await applyExtFetchHooksPatch(runCtx);
        await applySqliteIndexPatch(runCtx);
        await applyWave8Patches(runCtx);
        await applyWave9And10Patches(runCtx);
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

    /** @type {{ resetFiles: Array<{ relPath: string, source: string, vanillaHash: any, reset: boolean }>, fallbackFiles: Array<{ relPath: string, reason: string }>, alreadyCleanFiles: Array<{ relPath: string, hash: any }>, counts: { reset: number, fallback: number, alreadyClean: number } }} */
    let cleanBaseReport = { resetFiles: [], fallbackFiles: [], alreadyCleanFiles: [], counts: { reset: 0, fallback: 0, alreadyClean: 0 } };
    const restoredOnFailure = [];
    const effectiveSet = new Set(orderedRequested);
    let orderedEffective = [...orderedRequested];
    let backup = new BackupSession(stPath, targetUser, orderedRequested);
    /** @type {PatchOutcome[]} */
    let results = [];
    let postConditionReport = null;
    /** @type {IncompatibleHookInfo[]} */
    let incompatibleFiles = [];
    let postConditionFailures = [];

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
            selected: new Set(orderedEffective), backup, results, incompatibleFiles, options: { ...options, forceOverwrite }, recordHookOutcome,
        });
        const cleanCommit = await backup.commitJsBatch();
        markBatchSyntaxFailures(cleanCommit.failedFiles, results);
        postConditionReport = runPostConditionCheck(orderedEffective, results, incompatibleFiles);
        postConditionFailures = toPostConditionFailures(postConditionReport);
        if (aborted) return aborted;
    } else {
        // Pre-capture untouched vanilla baselines before first-time patching so non-git .zip installs build their vault cleanly
        if (useCleanBase && options.dryRunPreflight !== true) {
            const baselineSource = hasGitRepo(stPath) ? 'git_head' : 'disk_unpatched';
            const seenCap = new Set();
            const conflictedTargets = [];
            for (const id of orderedRequested) {
                for (const rel of collectCoreTargetsForPatch(id)) {
                    if (seenCap.has(rel)) continue;
                    seenCap.add(rel);
                    try {
                        const txt = readPreCached(rel);
                        if (txt === null) continue;
                        if (hasGitConflictMarkers(txt)) {
                            conflictedTargets.push(rel);
                        } else if (!isLikelyStLagFixModified(txt)) {
                            captureVanillaBaseline(stPath, rel, txt, baselineSource);
                        }
                    } catch {}
                }
            }
            if (conflictedTargets.length > 0) {
                recoverGitConflictedCoreFiles(stPath, backup, conflictedTargets);
                for (const rel of conflictedTargets) preFileCache.delete(rel);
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
            selected: new Set(orderedRequested), backup, results, incompatibleFiles, options: { ...options, forceOverwrite }, recordHookOutcome,
        });
        const firstCommit = await backup.commitJsBatch();
        markBatchSyntaxFailures(firstCommit.failedFiles, results);
        postConditionReport = runPostConditionCheck(orderedRequested, results, incompatibleFiles);
        postConditionFailures = toPostConditionFailures(postConditionReport);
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
            const skippedWithStatus = orderedRequested.filter((id) => PATCH_INSPECTOR_STATUS_KEY[id] && (resultStatusById.get(id) === 'skipped' || (forceOverwrite && resultStatusById.get(id) === 'already_applied')));
            if (skippedWithStatus.length > 0) {
                const midInspect = inspectCorePatches(stPath, isAndroid, platform);
                for (const id of skippedWithStatus) {
                    const statusKey = PATCH_INSPECTOR_STATUS_KEY[id];
                    if (midInspect[statusKey] === 'needs_patch' || midInspect[statusKey] === 'incompatible' || (forceOverwrite && midInspect[statusKey] === 'already_applied')) {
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

                /** @type {PatchOutcome[]} */
                const recResults = [];
                /** @type {IncompatibleHookInfo[]} */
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
                    selected: new Set(orderedEffective), backup, results: recResults, incompatibleFiles: recIncomp, options: { ...options, forceOverwrite }, recordHookOutcome: recHookOutcome,
                });
                const recCommit = await backup.commitJsBatch();
                markBatchSyntaxFailures(recCommit.failedFiles, recResults);
                postConditionReport = runPostConditionCheck(orderedEffective, recResults, recIncomp);
                postConditionFailures = toPostConditionFailures(postConditionReport);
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
        postConditionReport,
        ...(warnings.length > 0 ? { warnings } : {}),
        ...(postConditionFailures.length > 0 ? { postConditionFailures } : {}),
        ...(missingDependencies.length > 0 || autoIncludedDependencies.length > 0
            ? { dependencyReport: { missing: missingDependencies, autoIncluded: autoIncludedDependencies } }
            : {}),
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

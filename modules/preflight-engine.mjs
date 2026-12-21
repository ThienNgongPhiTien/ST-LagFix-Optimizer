import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveStWorkspace } from './st-workspace.mjs';
import { collectTargetFiles, getPatchDescriptor, PATCH_INSPECTOR_STATUS_KEY, resolvePatchOrder } from './patch-registry.mjs';
import { collectAllShippedSidecarTargets } from './core-patch-specs.mjs';
import { applyOptimizations } from './patcher.mjs';
import { inspectCorePatches } from './core-patch-inspector.mjs';

const MAX_PREFLIGHT_SETTINGS_BYTES = 32 * 1024 * 1024;
const PREFLIGHT_COPY_CONCURRENCY = 12;

async function copyFileToSandbox(srcAbs, dstAbs, isSettingsJson) {
    try {
        const st = await fs.promises.stat(srcAbs);
        if (!st.isFile()) return false;
        await fs.promises.mkdir(path.dirname(dstAbs), { recursive: true });
        if (isSettingsJson && st.size > MAX_PREFLIGHT_SETTINGS_BYTES) {
            await fs.promises.writeFile(dstAbs, JSON.stringify({ extension_settings: { disabledExtensions: [] } }), 'utf8');
        } else {
            await fs.promises.copyFile(srcAbs, dstAbs);
        }
        return true;
    } catch {
        return false;
    }
}

async function runCopyPool(items, concurrency = PREFLIGHT_COPY_CONCURRENCY) {
    if (!items.length) return;
    let nextIdx = 0;
    const workers = Math.min(concurrency, items.length);
    await Promise.all(Array.from({ length: workers }, async () => {
        while (nextIdx < items.length) {
            const job = items[nextIdx++];
            await copyFileToSandbox(job.srcAbs, job.dstAbs, job.isSettingsJson);
        }
    }));
}

/**
 * Simulates the full patch set inside an isolated ephemeral sandbox (0 byte writes to the real ST folder),
 * verifying patch compatibility, ordering, and `node --check` syntax before committing any change to disk.
 */
export async function runDryRunPreflight(rawStPath, requestedUser = 'default-user', selectedIds = [], options = {}) {
    const t0 = Date.now();
    let workspace;
    try {
        workspace = resolveStWorkspace(rawStPath, requestedUser, { requireServerJs: true, autoPickUser: true });
    } catch (err) {
        return {
            ok: false,
            status: 'red',
            durationMs: Date.now() - t0,
            zeroDiskWrites: true,
            error: err.message,
            summary: { total: 0, ready: 0, alreadyApplied: 0, skipped: 0, incompatible: 0, failed: 0 },
            items: [],
            incompatibleFiles: [],
        };
    }

    const { stPath, userHandle, dataRootAbs } = workspace;
    const orderedIds = resolvePatchOrder(selectedIds);
    const tmpSandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v10-preflight-'));

    try {
        const targets = collectTargetFiles(orderedIds, userHandle);
        const queuedDsts = new Set();
        const copyJobs = [];
        const enqueueCopy = (srcAbs, relPath, isSettingsJson) => {
            const normKey = String(relPath).replace(/\\/g, '/');
            if (queuedDsts.has(normKey)) return;
            queuedDsts.add(normKey);
            copyJobs.push({ srcAbs, dstAbs: path.join(tmpSandbox, relPath), isSettingsJson });
        };

        for (const rel of targets) {
            if (rel.startsWith(`data/${userHandle}/`)) {
                const subRel = rel.slice(`data/${userHandle}/`.length);
                enqueueCopy(path.join(dataRootAbs, userHandle, subRel), rel, subRel === 'settings.json');
                continue;
            }
            enqueueCopy(path.join(stPath, rel), rel, rel.endsWith('settings.json'));
        }
        for (const rel of collectAllShippedSidecarTargets()) {
            enqueueCopy(path.join(stPath, rel), rel, rel.endsWith('settings.json'));
        }
        await runCopyPool(copyJobs);

        // Normalize config.yaml dataRoot inside ephemeral sandbox so settings resolve consistently
        const sbConfigPath = path.join(tmpSandbox, 'config.yaml');
        if (fs.existsSync(sbConfigPath)) {
            const rawCfg = fs.readFileSync(sbConfigPath, 'utf8');
            if (/^dataRoot:/m.test(rawCfg)) {
                fs.writeFileSync(sbConfigPath, rawCfg.replace(/^dataRoot:.*$/m, 'dataRoot: ./data'), 'utf8');
            }
        }

        const applyRes = await applyOptimizations(tmpSandbox, userHandle, orderedIds, {
            ...options,
            sourceStPath: stPath,
            dryRunPreflight: true,
        });
        const postInspector = inspectCorePatches(
            tmpSandbox,
            Boolean(options.isAndroid),
            options.platform || process.platform,
        );

        const parityFailures = [];
        for (const id of orderedIds) {
            const statusKey = PATCH_INSPECTOR_STATUS_KEY[id];
            if (!statusKey) continue;
            const actualStatus = postInspector[statusKey];
            if (actualStatus === 'needs_patch' || actualStatus === 'incompatible') {
                const desc = getPatchDescriptor(id);
                parityFailures.push({
                    id,
                    title: desc?.title || id,
                    statusKey,
                    expected: 'already_applied',
                    actual: actualStatus,
                });
            }
        }

        const summary = {
            total: applyRes.results?.length || 0,
            ready: 0,
            alreadyApplied: 0,
            skipped: 0,
            incompatible: 0,
            failed: 0,
            parityFailures: parityFailures.length,
        };

        const items = (applyRes.results || []).map((r) => {
            const st = String(r.status || 'skipped');
            if (st === 'applied') summary.ready++;
            else if (st === 'already_applied') summary.alreadyApplied++;
            else if (st === 'incompatible') summary.incompatible++;
            else if (st === 'failed') summary.failed++;
            else summary.skipped++;

            const desc = getPatchDescriptor(r.id);
            return {
                id: r.id,
                title: desc?.title || r.id,
                status: st,
                message: r.message || '',
                targets: desc?.targets || [],
            };
        });

        const incompatList = Array.isArray(applyRes.incompatibleFiles) ? applyRes.incompatibleFiles : [];
        summary.incompatible = Math.max(summary.incompatible, incompatList.length);
        let status = 'green';
        if (summary.failed > 0 || !applyRes.ok) {
            status = 'red';
        } else if (summary.incompatible > 0 || incompatList.length > 0 || parityFailures.length > 0) {
            status = 'yellow';
        }

        return {
            ok: Boolean(applyRes.ok) && summary.failed === 0,
            status,
            durationMs: Date.now() - t0,
            zeroDiskWrites: true,
            stPath,
            userHandle,
            orderedIds,
            summary,
            items,
            incompatibleFiles: incompatList,
            parityFailures,
            cleanBaseReport: applyRes.cleanBaseReport || null,
            postInspectorSummary: {
                chatsStatus: postInspector.chatsStatus,
                wiStatus: postInspector.wiStatus,
                v10PluginStatus: postInspector.v10PluginStatus || null,
                frontendRenderStatus: postInspector.frontendRenderStatus || null,
                wave1Status: postInspector.wave1Status || null,
            },
        };
    } catch (err) {
        return {
            ok: false,
            status: 'red',
            durationMs: Date.now() - t0,
            zeroDiskWrites: true,
            error: err?.message || String(err),
            summary: { total: 0, ready: 0, alreadyApplied: 0, skipped: 0, incompatible: 0, failed: 1 },
            items: [],
            incompatibleFiles: [],
        };
    } finally {
        try {
            fs.rmSync(tmpSandbox, { recursive: true, force: true });
        } catch {}
    }
}

// @ts-check
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveStWorkspace } from './st-workspace.mjs';
import { collectTargetFiles, getPatchDescriptor, PATCH_INSPECTOR_STATUS_KEY, resolvePatchOrder } from './patch-registry.mjs';
import { collectAllShippedSidecarTargets, getRuntimeSidecarSpecs } from './core-patch-specs.mjs';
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

const STATIC_IMPORT_SPEC_RE = /(?:^|\n)[ \t]*(?:import|export)(?:[ \t]+[\s\S]*?[ \t]+from)?[ \t]+['"](\.[^'"]+)['"]/g;

/**
 * Checks that every relative static ES import/export inside deployed sidecars and patched
 * JS/MJS targets resolves cleanly in the preflight sandbox (catching missing sidecar deps).
 */
export function verifyRelativeStaticImports(sandboxRoot, realStRoot, orderedIds = []) {
    const shippedSidecars = new Set(collectAllShippedSidecarTargets().map((p) => p.replace(/\\/g, '/')));
    const filesToCheck = new Set();
    for (const id of orderedIds) {
        for (const [, targetRel] of getRuntimeSidecarSpecs(id)) {
            if (/\.(?:js|mjs)$/i.test(targetRel)) filesToCheck.add(targetRel.replace(/\\/g, '/'));
        }
        const desc = getPatchDescriptor(id);
        for (const t of desc?.targets || []) {
            if (t && !t.includes('*') && !t.startsWith('data/') && /\.(?:js|mjs)$/i.test(t)) {
                filesToCheck.add(t.replace(/\\/g, '/'));
            }
        }
    }
    const missing = [];
    const seen = new Set();
    for (const relFile of filesToCheck) {
        const absFile = path.join(sandboxRoot, relFile);
        if (!fs.existsSync(absFile)) continue;
        let text;
        try {
            text = fs.readFileSync(absFile, 'utf8');
        } catch {
            continue;
        }
        const stripped = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');
        STATIC_IMPORT_SPEC_RE.lastIndex = 0;
        let m;
        while ((m = STATIC_IMPORT_SPEC_RE.exec(stripped)) !== null) {
            const rawSpec = m[1].split(/[?#]/)[0];
            if (!rawSpec || (!/\.(?:js|mjs|cjs|json)$/i.test(rawSpec) && !rawSpec.endsWith('/'))) continue;
            const resolvedAbs = path.resolve(path.dirname(absFile), rawSpec);
            const relResolved = path.relative(sandboxRoot, resolvedAbs).replace(/\\/g, '/');
            if (relResolved.startsWith('..')) continue;
            const key = `${relFile}->${relResolved}`;
            if (seen.has(key)) continue;
            const inSandbox = fs.existsSync(resolvedAbs);
            if (inSandbox) continue;
            const isSidecar = shippedSidecars.has(relResolved);
            const inRealSt = !isSidecar && realStRoot && fs.existsSync(path.join(realStRoot, relResolved));
            if (!inRealSt) {
                seen.add(key);
                missing.push({ file: relFile, specifier: m[1], resolved: relResolved });
            }
        }
    }
    return missing;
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

        const missingImports = verifyRelativeStaticImports(tmpSandbox, stPath, orderedIds);

        const incompatList = Array.isArray(applyRes.incompatibleFiles) ? applyRes.incompatibleFiles : [];
        summary.incompatible = Math.max(summary.incompatible, incompatList.length);
        summary.failed += missingImports.length;
        summary.missingImports = missingImports.length;
        let status = 'green';
        if (summary.failed > 0 || !applyRes.ok || missingImports.length > 0) {
            status = 'red';
        } else if (summary.incompatible > 0 || incompatList.length > 0 || parityFailures.length > 0) {
            status = 'yellow';
        }

        return {
            ok: Boolean(applyRes.ok) && summary.failed === 0 && missingImports.length === 0,
            status,
            durationMs: Date.now() - t0,
            zeroDiskWrites: true,
            stPath,
            userHandle,
            orderedIds,
            summary,
            items,
            incompatibleFiles: incompatList,
            missingImports,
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

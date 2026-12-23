// @ts-check
import fs from 'node:fs';
import path from 'node:path';

/**
 * @template T
 * @param {T} value
 * @returns {{ ok: true, value: T }}
 */
export function ok(value) {
    return { ok: true, value };
}

/**
 * @param {string} code
 * @param {string} message
 * @param {any} [meta]
 * @returns {{ ok: false, code: string, message: string, meta: any }}
 */
export function err(code, message, meta = null) {
    return { ok: false, code, message, meta };
}

/**
 * @param {string[]} orderedPatchIds
 * @param {Map<string, { targets?: string[] }>} patchRegistryMap
 * @param {(rel: string) => boolean} [isSafeCoreCodeRelPathFn]
 * @returns {CoreFileOwnershipPlan}
 */
export function buildFileOwnershipPlan(orderedPatchIds, patchRegistryMap, isSafeCoreCodeRelPathFn) {
    const ownersByFile = new Map();
    const isSafe = typeof isSafeCoreCodeRelPathFn === 'function'
        ? isSafeCoreCodeRelPathFn
        : (rel) => typeof rel === 'string' && rel.length > 0 && !rel.startsWith('data/');
    for (const patchId of orderedPatchIds || []) {
        const desc = patchRegistryMap?.get?.(patchId);
        if (!desc) continue;
        for (const rawRel of desc.targets || []) {
            if (!isSafe(rawRel)) continue;
            const norm = String(rawRel).replace(/\\/g, '/');
            if (!ownersByFile.has(norm)) ownersByFile.set(norm, []);
            const list = ownersByFile.get(norm);
            if (!list.includes(patchId)) list.push(patchId);
        }
    }
    return ownersByFile;
}

/**
 * @param {{
 *   stPath: string,
 *   orderedPatchIds: string[],
 *   results: PatchResult[],
 *   incompatibleFiles: Array<{ checkId: string, rel: string, needle: string }>,
 *   patchRegistryMap: Map<string, { targets?: string[] }>,
 *   hasCoreHookPredicateFn?: (patchId: string, relPath: string) => boolean,
 *   isCoreHookAppliedFn?: (patchId: string, relPath: string, src: string) => boolean,
 *   isSafeCoreCodeRelPathFn?: (relPath: string) => boolean,
 *   readFileFn?: (absPath: string) => string | null,
 *   downgradeResults?: boolean,
 * }} options
 * @returns {{ ok: true, value: { verifiedCount: number, checkedFiles: number, mismatches: Array<{ patchId: string, rel: string }> } } | { ok: false, code: string, message: string, meta: { verifiedCount: number, checkedFiles: number, mismatches: Array<{ patchId: string, rel: string }> } }}
 */
export function verifyCommittedPatchPostConditions({
    stPath,
    orderedPatchIds,
    results,
    incompatibleFiles,
    patchRegistryMap,
    hasCoreHookPredicateFn,
    isCoreHookAppliedFn,
    isSafeCoreCodeRelPathFn,
    readFileFn,
    downgradeResults = true,
}) {
    if (!stPath || !Array.isArray(orderedPatchIds) || !Array.isArray(results)) {
        return ok({ verifiedCount: 0, checkedFiles: 0, mismatches: [] });
    }
    const readText = typeof readFileFn === 'function'
        ? readFileFn
        : (abs) => (fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null);
    const hasPred = typeof hasCoreHookPredicateFn === 'function' ? hasCoreHookPredicateFn : () => false;
    const isApplied = typeof isCoreHookAppliedFn === 'function' ? isCoreHookAppliedFn : () => true;
    const isSafe = typeof isSafeCoreCodeRelPathFn === 'function' ? isSafeCoreCodeRelPathFn : () => true;

    const resultById = new Map(results.map((r) => [r.id, r]));
    const textCache = new Map();
    const mismatches = [];
    let verifiedCount = 0;

    for (const patchId of orderedPatchIds) {
        const r = resultById.get(patchId);
        if (!r || (r.status !== 'applied' && r.status !== 'skipped')) continue;
        const desc = patchRegistryMap?.get?.(patchId);
        if (!desc || !Array.isArray(desc.targets)) continue;

        const patchFails = [];
        for (const rawRel of desc.targets) {
            if (!isSafe(rawRel)) continue;
            const rel = String(rawRel).replace(/\\/g, '/');
            if (!hasPred(patchId, rel)) continue;

            if (!textCache.has(rel)) {
                const abs = path.join(stPath, rel);
                textCache.set(rel, readText(abs));
            }
            const content = textCache.get(rel);
            if (content === null || content === undefined) continue;

            if (isApplied(patchId, rel, content)) {
                verifiedCount++;
            } else {
                patchFails.push(rel);
                mismatches.push({ patchId, rel });
                if (downgradeResults && Array.isArray(incompatibleFiles) && !incompatibleFiles.some((f) => f.checkId === patchId && String(f.rel).replace(/\\/g, '/') === rel)) {
                    incompatibleFiles.push({ checkId: patchId, rel, needle: 'post_condition_check' });
                }
            }
        }

        if (downgradeResults && patchFails.length > 0) {
            r.status = 'failed';
            r.message = `Hậu kiểm thất bại (chưa đủ neo vá trên: ${patchFails.join(', ')}).`;
        }
    }

    if (mismatches.length > 0) {
        return err(
            'POST_CONDITION_MISMATCH',
            `Phát hiện ${mismatches.length} file lõi chưa thỏa hậu điều kiện sau khi ghi.`,
            { verifiedCount, checkedFiles: textCache.size, mismatches },
        );
    }
    return ok({ verifiedCount, checkedFiles: textCache.size, mismatches: [] });
}

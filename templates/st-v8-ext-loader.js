// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import { fetchPluginFirst } from './st-v10-plugin-client.js';

export const SERIAL_SENSITIVE_EXT_RE = /(?:^|\/)(?:JS-Slash-Runner|TavernHelper|LittleWhiteBox|ST-Prompt-template|st-memory-enhancement)$/i;

/**
 * @param {any} item
 * @returns {boolean}
 */
export function isSerialSensitiveExtension(item) {
    const name = String(item?.name || '').trim();
    if (!name) return false;
    return SERIAL_SENSITIVE_EXT_RE.test(name);
}

/**
 * @param {any} manifest
 * @returns {number}
 */
function sortOrderValue(manifest) {
    const n = Number.parseInt(manifest?.loading_order, 10);
    return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
}

/**
 * @param {any[]} candidates
 * @returns {any[][]}
 */
export function planExtensionActivationTiers(candidates) {
    const list = Array.isArray(candidates) ? [...candidates] : [];
    list.sort((a, b) => {
        const diff = sortOrderValue(a?.manifest) - sortOrderValue(b?.manifest);
        if (diff !== 0) return diff;
        const an = String(a?.manifest?.display_name || a?.name || '');
        const bn = String(b?.manifest?.display_name || b?.name || '');
        return an.localeCompare(bn);
    });

    const byName = new Map(list.map(item => [item.name, item]));
    const inDegree = new Map();
    const dependents = new Map();

    for (const item of list) {
        const deps = Array.isArray(item?.manifest?.dependencies) ? item.manifest.dependencies : [];
        const validDeps = deps.filter(d => d !== item.name && byName.has(d));
        inDegree.set(item.name, validDeps.length);
        for (const dep of validDeps) {
            if (!dependents.has(dep)) dependents.set(dep, []);
            dependents.get(dep).push(item.name);
        }
    }

    const tiers = [];
    const placed = new Set();

    while (placed.size < list.length) {
        const ready = [];
        for (const item of list) {
            if (!placed.has(item.name) && (inDegree.get(item.name) || 0) === 0) {
                ready.push(item);
            }
        }
        if (ready.length === 0) {
            // Break any dependency cycle cleanly without deadlock
            const fallback = list.find(item => !placed.has(item.name));
            if (!fallback) break;
            ready.push(fallback);
        }

        const groupsByOrder = new Map();
        for (const item of ready) {
            const ord = sortOrderValue(item.manifest);
            if (!groupsByOrder.has(ord)) groupsByOrder.set(ord, []);
            groupsByOrder.get(ord).push(item);
        }
        const sortedOrders = [...groupsByOrder.keys()].sort((a, b) => a - b);
        const firstOrderGroup = groupsByOrder.get(sortedOrders[0]);
        let parallelBatch = [];
        for (const item of firstOrderGroup) {
            if (isSerialSensitiveExtension(item)) {
                if (parallelBatch.length > 0) {
                    tiers.push(parallelBatch);
                    parallelBatch = [];
                }
                tiers.push([item]);
            } else {
                parallelBatch.push(item);
            }
        }
        if (parallelBatch.length > 0) {
            tiers.push(parallelBatch);
        }

        for (const done of firstOrderGroup) {
            placed.add(done.name);
            for (const depName of (dependents.get(done.name) || [])) {
                inDegree.set(depName, Math.max(0, (inDegree.get(depName) || 0) - 1));
            }
        }
    }

    return tiers;
}

/**
 * @param {any[]} candidates
 * @param {(item: any) => Promise<any>} activateOneFn
 * @param {{ concurrency?: number }} [options]
 * @returns {Promise<any[]>}
 */
export async function activateExtensionsParallel(candidates, activateOneFn, { concurrency = 6 } = {}) {
    const list = Array.isArray(candidates) ? candidates : [];
    if (list.length === 0) return [];

    if (globalThis.__ST_V8_DISABLE_EXT_PARALLEL__ === true) {
        const out = [];
        for (const item of list) {
            out.push(await activateOneFn(item));
        }
        return out;
    }

    const tiers = planExtensionActivationTiers(list);
    const limit = Math.max(1, Math.min(12, Number(concurrency) || 6));
    const allResults = [];

    for (const tier of tiers) {
        if (tier.length <= 1 || limit === 1) {
            for (const item of tier) {
                allResults.push(await activateOneFn(item));
            }
            continue;
        }
        const tierResults = new Array(tier.length);
        let cursor = 0;
        const workerCount = Math.min(limit, tier.length);
        const workers = Array.from({ length: workerCount }, async () => {
            while (cursor < tier.length) {
                const idx = cursor++;
                tierResults[idx] = await activateOneFn(tier[idx]);
            }
        });
        await Promise.all(workers);
        for (let i = 0; i < tierResults.length; i++) {
            allResults.push(tierResults[i]);
        }
    }

    return allResults;
}

/**
 * Fetches bundled extension manifests from v10 server plugin first with core route fallback.
 * @param {typeof fetch} [fetchFn]
 * @param {HeadersInit} [headers]
 * @param {string} [fallbackUrl]
 * @returns {Promise<any>}
 */
export async function fetchExtensionsBundleWithFallback(fetchFn = globalThis.fetch, headers = {}, fallbackUrl = '/api/extensions/st-v8-manifests') {
    if (typeof fetchFn !== 'function') return null;
    try {
        const res = await fetchPluginFirst(
            '/api/plugins/st-lagfix-server/extensions-bundle',
            fallbackUrl,
            { method: 'GET', headers, cache: 'no-cache' },
            { fetchFn, checkOk: (r) => Boolean(r && r.ok) },
        );
        if (res && res.ok) return await res.json();
    } catch {}
    return null;
}

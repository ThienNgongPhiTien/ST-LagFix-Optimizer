// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import { fetchPluginFirst } from './st-v10-plugin-client.js';

export const LOCAL_EXT_FILTER_STORAGE_KEY = 'st_sb_local_ext_filter_v1';

export const PROTECTED_CORE_EXT_SLUGS = new Set([
    'st-speedboost',
    'js-slash-runner',
    'tavernhelper',
    'st-prompt-template',
    'littlewhitebox',
    'st-memory-database',
    'st-memory-enhancement',
    'prefillcompatfix',
    'sillytavern-custommodels',
]);

/**
 * @param {unknown} name
 * @returns {string}
 */
export function normalizeExtensionSlug(name) {
    const trimmed = (name == null ? '' : String(name)).trim().toLowerCase();
    return trimmed.startsWith('third-party/') ? trimmed.slice('third-party/'.length).trim() : trimmed;
}

/**
 * @param {unknown} name
 * @returns {boolean}
 */
export function isBuiltInExtensionName(name) {
    const trimmed = (name == null ? '' : String(name)).trim().toLowerCase();
    return trimmed.length > 0 && !trimmed.startsWith('third-party/');
}

/**
 * @param {any} candidate
 * @returns {boolean}
 */
export function isProtectedExtensionCandidate(candidate) {
    if (isBuiltInExtensionName(candidate?.name)) return true;
    if (PROTECTED_CORE_EXT_SLUGS.has(normalizeExtensionSlug(candidate?.name))) return true;
    return Boolean(candidate?.manifest?.generate_interceptor);
}

/**
 * @param {{ getItem?: (key: string) => string | null } | null} [storage]
 * @returns {{ version: 1, preset: 'off' | 'mobile_slim' | 'custom', disabled: string[] } | null}
 */
export function readLocalExtFilterConfig(storage) {
    try {
        const store = storage === undefined ? globalThis.localStorage : storage;
        if (!store || typeof store.getItem !== 'function') return null;
        const raw = store.getItem(LOCAL_EXT_FILTER_STORAGE_KEY);
        if (!raw || typeof raw !== 'string') return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
        if (parsed.version !== 1) return null;
        const preset = parsed.preset;
        if (preset !== 'off' && preset !== 'mobile_slim' && preset !== 'custom') return null;
        const disabled = Array.isArray(parsed.disabled)
            ? parsed.disabled.filter((x) => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim())
            : [];
        return { version: 1, preset, disabled };
    } catch {
        return null;
    }
}

/**
 * @param {unknown} hostname
 * @returns {boolean}
 */
function isLoopbackHost(hostname) {
    const h = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
    if (!h) return false;
    return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h.endsWith('.localhost');
}

/**
 * @param {any} env
 * @param {any} nav
 * @returns {boolean}
 */
function isAndroidDesktopModeClient(env, nav) {
    const ua = String(nav?.userAgent || '');
    const platform = String(nav?.platform || '');
    const maxTouch = Number(nav?.maxTouchPoints) || 0;
    if (/Windows|Macintosh|Mac OS X|CrOS|iPhone|iPad|iPod|Android|Mobile/i.test(ua)) return false;
    if (platform === 'MacIntel' || /^Win/i.test(platform)) return false;
    if (!/\bLinux\b/i.test(ua) && !/^Linux/i.test(platform)) return false;
    if (maxTouch <= 0) return false;
    if (nav?.userAgentData?.mobile === true) return true;
    const rawW = Number(env?.screen?.width) || 0;
    const rawH = Number(env?.screen?.height) || 0;
    const minScreenDim = Math.min(rawW > 0 ? rawW : 0, rawH > 0 ? rawH : 0);
    if (minScreenDim > 0 && minScreenDim <= 600) return true;
    const rawDpr = Number(env?.devicePixelRatio);
    const dpr = (Number.isFinite(rawDpr) && rawDpr > 0) ? rawDpr : 1;
    let isCoarseNoHover = false;
    try {
        isCoarseNoHover = typeof env?.matchMedia === 'function'
            && Boolean(env.matchMedia('(pointer: coarse)')?.matches)
            && Boolean(env.matchMedia('(hover: none)')?.matches);
    } catch {
        isCoarseNoHover = false;
    }
    return minScreenDim > 0 && minScreenDim <= 900 && dpr >= 2.25 && isCoarseNoHover;
}

/**
 * @param {any} [env]
 * @returns {boolean}
 */
export function detectAutoMobileSlimClient(env = globalThis) {
    if (!env || typeof env !== 'object') return false;
    if (env.__ST_IOS_THIN_CLIENT__ === true) return true;
    const nav = env.navigator || {};
    const ua = String(nav.userAgent || '');
    const platform = String(nav.platform || '');
    const maxTouchPoints = Number(nav.maxTouchPoints || 0);
    if (/iPhone|iPad|iPod/i.test(ua)) return true;
    if ((platform === 'MacIntel' || /Macintosh/i.test(ua)) && maxTouchPoints > 1) return true;
    if (!/Android|webOS|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua) && !isAndroidDesktopModeClient(env, nav)) return false;
    const host = String(env.location?.hostname || '').trim();
    return host.length > 0 && !isLoopbackHost(host);
}

/**
 * @param {{ getItem?: (key: string) => string | null } | null | undefined} [storage]
 * @param {any} [env]
 * @returns {{ config: { version: 1, preset: 'off' | 'mobile_slim' | 'custom', disabled: string[] } | null, autoActivated: boolean }}
 */
export function resolveAutoLocalExtFilterConfig(storage, env = globalThis) {
    const storeArg = storage !== undefined
        ? storage
        : (env && env !== globalThis ? (env.localStorage ?? null) : undefined);
    const stored = readLocalExtFilterConfig(storeArg);
    if (stored !== null) {
        return { config: stored, autoActivated: false };
    }
    return { config: null, autoActivated: false };
}

/**
 * @param {any[]} candidates
 * @param {{ version?: number, preset?: string, disabled?: string[] } | null | undefined} config
 * @returns {{ kept: any[], skipped: Array<{ name: string, displayName: string, reason: string, hasInterceptor: boolean }> }}
 */
export function filterCandidatesByLocalConfig(candidates, config) {
    const list = Array.isArray(candidates) ? candidates : [];
    const preset = config && typeof config === 'object' ? config.preset : 'off';
    if (preset !== 'mobile_slim' && preset !== 'custom') {
        return { kept: [...list], skipped: [] };
    }

    const disabledExact = new Set();
    const disabledSlugs = new Set();
    if (preset === 'custom' && Array.isArray(config?.disabled)) {
        for (const entry of config.disabled) {
            if (typeof entry !== 'string') continue;
            const trimmedLower = entry.trim().toLowerCase();
            if (!trimmedLower) continue;
            disabledExact.add(trimmedLower);
            disabledSlugs.add(normalizeExtensionSlug(trimmedLower));
        }
    }

    /** @type {Set<number>} */
    const keptIndices = new Set();
    /** @type {Map<string, number[]>} */
    const byExactLower = new Map();
    /** @type {Map<string, number[]>} */
    const bySlug = new Map();

    for (let i = 0; i < list.length; i++) {
        const item = list[i];
        const rawLower = (item?.name == null ? '' : String(item.name)).trim().toLowerCase();
        const slug = normalizeExtensionSlug(rawLower);
        if (rawLower) {
            const exactArr = byExactLower.get(rawLower);
            if (exactArr) exactArr.push(i);
            else byExactLower.set(rawLower, [i]);
        }
        if (slug) {
            const slugArr = bySlug.get(slug);
            if (slugArr) slugArr.push(i);
            else bySlug.set(slug, [i]);
        }

        const alwaysProtected = isBuiltInExtensionName(item?.name) || slug === 'st-speedboost';
        if (alwaysProtected) {
            keptIndices.add(i);
            continue;
        }
        if (preset === 'mobile_slim') {
            if (isProtectedExtensionCandidate(item)) {
                keptIndices.add(i);
            }
        } else if (!disabledExact.has(rawLower) && !disabledSlugs.has(slug)) {
            keptIndices.add(i);
        }
    }

    const queue = [...keptIndices];
    while (queue.length > 0) {
        const idx = /** @type {number} */ (queue.shift());
        const item = list[idx];
        const deps = Array.isArray(item?.manifest?.dependencies) ? item.manifest.dependencies : [];
        for (const dep of deps) {
            if (typeof dep !== 'string') continue;
            const depLower = dep.trim().toLowerCase();
            if (!depLower) continue;
            const depSlug = normalizeExtensionSlug(depLower);
            const matched = byExactLower.get(depLower) || bySlug.get(depSlug);
            if (!matched) continue;
            for (const depIdx of matched) {
                if (!keptIndices.has(depIdx)) {
                    keptIndices.add(depIdx);
                    queue.push(depIdx);
                }
            }
        }
    }

    const kept = [];
    const skipped = [];
    for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (keptIndices.has(i)) {
            kept.push(item);
        } else {
            const name = (item?.name == null ? '' : String(item.name)).trim();
            const displayName = (item?.manifest?.display_name == null ? name : String(item.manifest.display_name)).trim() || name;
            skipped.push({
                name,
                displayName,
                reason: preset,
                hasInterceptor: Boolean(item?.manifest?.generate_interceptor),
            });
        }
    }
    return { kept, skipped };
}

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
 * Partitions kept extensions into Phase 1 (core/protected + transitive dependencies)
 * and Phase 2 (remaining third-party UI extensions) for non-destructive mobile staggered boot.
 * @param {any[]} candidates
 * @returns {{ phase1: any[], phase2: any[] }}
 */
export function partitionMobileStaggerPhases(candidates) {
    const list = Array.isArray(candidates) ? candidates : [];
    if (list.length === 0) return { phase1: [], phase2: [] };
    const { kept: phase1 } = filterCandidatesByLocalConfig(list, { version: 1, preset: 'mobile_slim', disabled: [] });
    const phase1Set = new Set(phase1);
    const phase2 = list.filter((item) => !phase1Set.has(item));
    return { phase1, phase2 };
}

/**
 * @param {number} [ms]
 * @returns {Promise<void>}
 */
function yieldFrame(ms = 16) {
    return new Promise((resolve) => {
        if (typeof requestAnimationFrame === 'function') {
            let settled = false;
            const done = () => {
                if (settled) return;
                settled = true;
                resolve(undefined);
            };
            const guard = setTimeout(done, Math.max(ms, 34));
            /** @type {any} */ (guard)?.unref?.();
            requestAnimationFrame(() => {
                clearTimeout(guard);
                done();
            });
            return;
        }
        const t = setTimeout(resolve, ms);
        /** @type {any} */ (t)?.unref?.();
    });
}

/**
 * @param {number} [ms]
 * @returns {Promise<void>}
 */
function yieldBetweenTiers(ms = 16) {
    return new Promise((resolve) => {
        const t = setTimeout(resolve, ms);
        /** @type {any} */ (t)?.unref?.();
    });
}

/**
 * @param {any[][]} tiers
 * @param {number} limit
 * @param {(item: any) => Promise<any>} activateOneFn
 * @param {any[]} allResults
 * @param {(() => Promise<void>) | null} [betweenTierYieldFn]
 */
async function runActivationTiers(tiers, limit, activateOneFn, allResults, betweenTierYieldFn = null) {
    for (let tIdx = 0; tIdx < tiers.length; tIdx++) {
        if (tIdx > 0 && typeof betweenTierYieldFn === 'function') {
            await betweenTierYieldFn();
        }
        const tier = tiers[tIdx];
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
}

/**
 * @param {any[]} candidates
 * @param {(item: any) => Promise<any>} activateOneFn
 * @param {{
 *   concurrency?: number,
 *   localFilterConfig?: { version?: number, preset?: string, disabled?: string[] } | null,
 *   staggerMobile?: boolean,
 *   yieldFrameFn?: (() => Promise<void>) | null,
 *   yieldTierFn?: (() => Promise<void>) | null,
 * }} [options]
 * @returns {Promise<any[]>}
 */
export async function activateExtensionsParallel(candidates, activateOneFn, options = {}) {
    const {
        concurrency = 6,
        localFilterConfig,
        staggerMobile,
        yieldFrameFn = null,
        yieldTierFn = null,
    } = options || {};
    const list = Array.isArray(candidates) ? candidates : [];
    globalThis.__ST_V8_EXT_LOADER_FILTER_ACTIVE__ = true;
    let filterCfg = null;
    let autoActivated = false;
    if (localFilterConfig !== undefined) {
        filterCfg = localFilterConfig;
    } else {
        const resolved = resolveAutoLocalExtFilterConfig(undefined, globalThis);
        filterCfg = resolved.config;
        autoActivated = resolved.autoActivated;
    }
    globalThis.__ST_LOCAL_EXT_AUTO_SLIM__ = autoActivated;
    const { kept, skipped } = filterCandidatesByLocalConfig(list, filterCfg);
    globalThis.__ST_LOCAL_EXT_SKIPPED__ = skipped;
    globalThis.__ST_LOCAL_EXT_STAGGERED__ = 0;
    if (kept.length === 0) return [];

    if (globalThis.__ST_V8_DISABLE_EXT_PARALLEL__ === true) {
        const out = [];
        for (const item of kept) {
            out.push(await activateOneFn(item));
        }
        return out;
    }

    const limit = Math.max(1, Math.min(12, Number(concurrency) || 6));
    const allResults = [];
    const isMobileClient = staggerMobile === true
        || (staggerMobile !== false && detectAutoMobileSlimClient(globalThis));
    const useMobileStagger = isMobileClient && globalThis.__ST_V8_DISABLE_MOBILE_EXT_STAGGER__ !== true;

    if (useMobileStagger) {
        const { phase1, phase2 } = partitionMobileStaggerPhases(kept);
        globalThis.__ST_LOCAL_EXT_STAGGERED__ = phase2.length;

        if (phase1.length > 0) {
            const phase1Tiers = planExtensionActivationTiers(phase1);
            await runActivationTiers(phase1Tiers, limit, activateOneFn, allResults, null);
        }

        if (phase2.length > 0) {
            const frameWait = typeof yieldFrameFn === 'function' ? yieldFrameFn : () => yieldFrame(16);
            const tierWait = typeof yieldTierFn === 'function' ? yieldTierFn : () => yieldBetweenTiers(16);
            await frameWait();

            const phase2Limit = Math.min(2, limit);
            /** @type {any[][]} */
            const phase2Tiers = [];
            for (const tier of planExtensionActivationTiers(phase2)) {
                if (tier.length <= phase2Limit) {
                    phase2Tiers.push(tier);
                } else {
                    for (let i = 0; i < tier.length; i += phase2Limit) {
                        phase2Tiers.push(tier.slice(i, i + phase2Limit));
                    }
                }
            }
            await runActivationTiers(phase2Tiers, phase2Limit, activateOneFn, allResults, tierWait);
        }

        return allResults;
    }

    const tiers = planExtensionActivationTiers(kept);
    await runActivationTiers(tiers, limit, activateOneFn, allResults, null);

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

// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import { fetchPluginFirst } from './st-v10-plugin-client.js';

const PROXY_RULES = [
    /^https:\/\/huggingface\.co\/Xenova\//i,
    /^https:\/\/(?:cdn|fastly|testingcf)\.jsdelivr\.net\/npm\//i,
    /^https:\/\/(?:cdn|fastly|testingcf)\.jsdelivr\.net\/gh\/Adidadad\/lhnv-remote-scripts(?:@[^/]+)?\//i,
    /^https:\/\/(?:cdn|fastly|testingcf)\.jsdelivr\.net\/gh\/[^/]+\/[^/]+(?:@[^/]+)?\/(?:manifest|channels)\.json(?:\?.*)?$/i,
    /^https:\/\/raw\.githubusercontent\.com\/Adidadad\/lhnv-remote-scripts\//i,
    /^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/[^/]+\/(?:manifest|channels)\.json(?:\?.*)?$/i,
    /^https:\/\/gitlab\.com\/api\/v4\/projects\/[^/]+\/repository\/files\/manifest\.json\/raw/i,
];

export const ALLOWED_CDN_HOSTS = new Set([
    'huggingface.co',
    'cdn.jsdelivr.net',
    'fastly.jsdelivr.net',
    'testingcf.jsdelivr.net',
    'raw.githubusercontent.com',
    'gitlab.com',
    'auto-database.pages.dev',
    'unpkg.com',
    'cdnjs.cloudflare.com',
]);

const CACHE_BUSTER_PARAMS = new Set(['t', '_', 'cb', 'ts', 'rand', 'nocache', 'cachebust']);

/**
 * @param {string} rawUrl
 * @returns {string}
 */
export function normalizeCdnCacheUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.includes('?')) return rawUrl;
    try {
        const u = new URL(rawUrl);
        if (!/(?:\/|^)(?:manifest|channels)\.json(?:\/raw)?$/i.test(u.pathname)) {
            return rawUrl;
        }
        let changed = false;
        for (const [k, v] of Array.from(u.searchParams.entries())) {
            const lk = k.toLowerCase();
            if (CACHE_BUSTER_PARAMS.has(lk) && (v === '' || /^[0-9a-f]{4,}$/i.test(v) || /^\d+$/.test(v))) {
                u.searchParams.delete(k);
                changed = true;
            }
        }
        return changed ? u.toString() : rawUrl;
    } catch {
        return rawUrl;
    }
}

export const normalizeCacheUrl = normalizeCdnCacheUrl;

/**
 * @param {string} urlStr
 * @param {string} [method]
 * @returns {boolean}
 */
export function shouldProxyExternalGet(urlStr, method = 'GET') {
    if (String(method || 'GET').toUpperCase() !== 'GET') return false;
    if (typeof urlStr !== 'string' || !urlStr.startsWith('https://')) return false;
    for (let i = 0; i < PROXY_RULES.length; i++) {
        if (PROXY_RULES[i].test(urlStr)) return true;
    }
    return false;
}

let shieldInstalled = false;

/**
 * @returns {boolean}
 */
export function installV9FetchShield() {
    if (typeof window === 'undefined' || typeof window.fetch !== 'function' || shieldInstalled) {
        return false;
    }
    shieldInstalled = true;

    const telemetry = (globalThis.__ST_V9_TELEMETRY__ ||= {
        cdnHits: 0,
        cdnDedups: 0,
        cdnFallbacks: 0,
        abortedSwitches: 0,
    });

    const origFetch = window.fetch.bind(window);
    /** @type {Map<string, Promise<Response>>} */
    const inFlight = new Map();

    /**
     * @param {RequestInfo | URL} input
     * @param {RequestInit | undefined} init
     * @param {string} urlStr
     * @returns {Promise<Response>}
     */
    const proxyCdnFetch = async (input, init, urlStr) => {
        const canonicalUrl = normalizeCacheUrl(urlStr);
        const dedupKey = canonicalUrl;
        const existing = inFlight.get(dedupKey);
        if (existing) {
            telemetry.cdnDedups++;
            const shared = await existing;
            return shared.clone();
        }

        const job = (async () => {
            const encodedUrl = encodeURIComponent(canonicalUrl);
            try {
                const res = await fetchPluginFirst(
                    `/api/plugins/st-lagfix-server/ext-cache?url=${encodedUrl}`,
                    `/api/st-v9/ext-cache?url=${encodedUrl}`,
                    { method: 'GET' },
                    { fetchFn: origFetch, checkOk: (r) => Boolean(r && r.ok) },
                );
                if (res && res.ok) {
                    telemetry.cdnHits++;
                    return res;
                }
            } catch {}
            telemetry.cdnFallbacks++;
            return origFetch(input, init);
        })().finally(() => {
            if (inFlight.get(dedupKey) === job) {
                inFlight.delete(dedupKey);
            }
        });

        inFlight.set(dedupKey, job);
        const result = await job;
        return result.clone();
    };

    window.fetch = function stV9FetchShield(input, init) {
        if (globalThis.__ST_V9_DISABLE_FETCH_SHIELD__ === true) {
            return origFetch(input, init);
        }
        const urlStr = typeof input === 'string' ? input : (/** @type {any} */ (input)?.url || '');
        if (!urlStr || urlStr.charCodeAt(0) !== 104 || !urlStr.startsWith('https://')) {
            return origFetch(input, init);
        }
        const method = init?.method || (typeof input === 'object' && /** @type {any} */ (input)?.method) || 'GET';
        if (!shouldProxyExternalGet(urlStr, method)) {
            return origFetch(input, init);
        }
        return proxyCdnFetch(input, init, urlStr);
    };

    return true;
}

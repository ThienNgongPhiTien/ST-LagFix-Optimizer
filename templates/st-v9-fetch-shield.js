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
const MUTABLE_MANIFEST_PATH_RE = /(?:\/|^)(?:channels|manifest|release|releases|version|versions|latest|update|updates)\.json(?:\/raw)?$/i;
const COMMIT_SHA_40_RE = /^[0-9a-f]{40}$/i;
const COMMIT_SHA_SHORT_RE = /^[0-9a-f]{7,40}$/i;
const SEMVER_TAG_RE = /^v?\d+\.\d+(?:\.\d+)?(?:[-+][0-9a-z.-]+)?$/i;
const BYPASS_CACHE_MODES = new Set(['no-store', 'no-cache', 'reload']);
const BYPASS_CACHE_CTRL_RE = /\b(?:no-store|no-cache|max-age=0)\b/i;
const BYPASS_PRAGMA_RE = /\bno-cache\b/i;

/**
 * @param {unknown} rawHeaders
 * @param {string} targetName
 * @returns {string}
 */
function readHeaderValue(rawHeaders, targetName) {
    if (!rawHeaders || typeof rawHeaders !== 'object') return '';
    const lower = targetName.toLowerCase();
    if (typeof /** @type {any} */ (rawHeaders).get === 'function') {
        try {
            return String(/** @type {any} */ (rawHeaders).get(lower) || '');
        } catch {
            return '';
        }
    }
    if (Array.isArray(rawHeaders)) {
        for (const pair of rawHeaders) {
            if (Array.isArray(pair) && pair.length >= 2 && String(pair[0] || '').toLowerCase() === lower) {
                return String(pair[1] || '');
            }
        }
        return '';
    }
    for (const [k, v] of Object.entries(rawHeaders)) {
        if (String(k || '').toLowerCase() === lower) {
            return String(v ?? '');
        }
    }
    return '';
}

/**
 * Classifies whether an upstream CDN URL points to a mutable manifest, version file, or moving branch ref.
 * HuggingFace model/tokenizer assets remain immutable to preserve large offline cache hits.
 * @param {string} rawUrl
 * @returns {boolean}
 */
export function isMutableCdnUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl) return false;
    try {
        const u = new URL(rawUrl);
        const host = u.hostname.toLowerCase();
        if (host === 'huggingface.co') return false;
        if (MUTABLE_MANIFEST_PATH_RE.test(u.pathname)) return true;

        if (host === 'raw.githubusercontent.com') {
            const parts = u.pathname.split('/').filter(Boolean);
            const ref = parts[2] || '';
            if (!ref) return true;
            return !COMMIT_SHA_40_RE.test(ref) && !SEMVER_TAG_RE.test(ref);
        }

        if (host.endsWith('.jsdelivr.net') && u.pathname.startsWith('/gh/')) {
            const parts = u.pathname.split('/').filter(Boolean);
            const repoSpec = parts[2] || '';
            const atIdx = repoSpec.indexOf('@');
            if (atIdx < 0) return true;
            const ref = repoSpec.slice(atIdx + 1);
            if (!ref) return true;
            return !SEMVER_TAG_RE.test(ref) && !COMMIT_SHA_SHORT_RE.test(ref);
        }

        return false;
    } catch {
        return false;
    }
}

/**
 * @param {string} urlStr
 * @param {RequestInit | undefined} [init]
 * @param {RequestInfo | URL | undefined} [input]
 * @returns {boolean}
 */
export function shouldBypassCdnProxy(urlStr, init = undefined, input = undefined) {
    const reqObj = (input && typeof input === 'object' && !(input instanceof URL)) ? /** @type {any} */ (input) : null;
    const cacheMode = String(init?.cache || reqObj?.cache || '').trim().toLowerCase();
    if (BYPASS_CACHE_MODES.has(cacheMode)) return true;

    const cc = readHeaderValue(init?.headers, 'cache-control') || readHeaderValue(reqObj?.headers, 'cache-control');
    if (cc && BYPASS_CACHE_CTRL_RE.test(cc)) return true;
    const pragma = readHeaderValue(init?.headers, 'pragma') || readHeaderValue(reqObj?.headers, 'pragma');
    if (pragma && BYPASS_PRAGMA_RE.test(pragma)) return true;

    if (typeof urlStr === 'string' && urlStr.includes('?')) {
        try {
            const u = new URL(urlStr);
            for (const k of u.searchParams.keys()) {
                if (CACHE_BUSTER_PARAMS.has(k.toLowerCase())) return true;
            }
        } catch {}
    }

    return false;
}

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
 * @param {RequestInit | undefined} [init]
 * @param {RequestInfo | URL | undefined} [input]
 * @returns {boolean}
 */
export function shouldProxyExternalGet(urlStr, method = 'GET', init = undefined, input = undefined) {
    if (String(method || 'GET').toUpperCase() !== 'GET') return false;
    if (typeof urlStr !== 'string' || !urlStr.startsWith('https://')) return false;
    if (shouldBypassCdnProxy(urlStr, init, input)) return false;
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
            const reqOpts = isMutableCdnUrl(canonicalUrl)
                ? { method: 'GET', cache: /** @type {RequestCache} */ ('no-store') }
                : { method: 'GET' };
            try {
                const res = await fetchPluginFirst(
                    `/api/plugins/st-lagfix-server/ext-cache?url=${encodedUrl}`,
                    `/api/st-v9/ext-cache?url=${encodedUrl}`,
                    reqOpts,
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
        if (!shouldProxyExternalGet(urlStr, method, init, input)) {
            return origFetch(input, init);
        }
        return proxyCdnFetch(input, init, urlStr);
    };

    return true;
}

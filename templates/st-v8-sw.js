// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
const CACHE_PREFIX = 'st-v9-assets-';
const LEGACY_PREFIX = 'st-v8-assets-';
const META_URL = '/__st_v9_sw_meta__';
const SW_REV = 'v11.5.2-nav-sync';
const MANIFEST_FRESH_MS = 15000;
let activeBucket = `${CACHE_PREFIX}init`;
/** @type {Set<string>} */
let manifestSet = new Set();
/** @type {Promise<void> | null} */
let hydratePromise = null;
let lastManifestSyncAt = 0;
/** @type {Promise<boolean> | null} */
let manifestSyncPromise = null;
let manifestVerified = false;

/**
 * @param {string} key
 * @returns {boolean}
 */
function isOldOrForeignCache(key) {
    return (key.startsWith(CACHE_PREFIX) || key.startsWith(LEGACY_PREFIX)) && key !== activeBucket;
}

/**
 * @param {string} bucketName
 * @param {string} versionHash
 * @param {string[]} filePaths
 * @returns {Promise<void>}
 */
async function persistManifestMeta(bucketName, versionHash, filePaths) {
    try {
        const cache = await caches.open(bucketName);
        await cache.put(
            META_URL,
            new Response(JSON.stringify({ versionHash, files: filePaths, swRev: SW_REV }), {
                headers: { 'Content-Type': 'application/json' },
            }),
        );
    } catch {}
}

/**
 * @param {string} versionHash
 * @param {Record<string, any>} filesObj
 * @returns {Promise<void>}
 */
async function applyManifestUpdate(versionHash, filesObj) {
    const nextBucket = `${CACHE_PREFIX}${versionHash}`;
    const fileList = Object.keys(filesObj);
    manifestSet = new Set(fileList);
    activeBucket = nextBucket;
    lastManifestSyncAt = Date.now();
    manifestVerified = true;
    await persistManifestMeta(nextBucket, versionHash, fileList);
    const keys = await caches.keys();
    await Promise.all(
        keys.filter(isOldOrForeignCache).map((k) => caches.delete(k)),
    );
}

/**
 * @returns {Promise<boolean>}
 */
function syncManifestFromServer() {
    if (manifestSyncPromise) return manifestSyncPromise;
    manifestSyncPromise = (async () => {
        const endpoints = [
            '/api/plugins/st-lagfix-server/asset-manifest',
            '/api/st-v8/asset-manifest',
        ];
        for (const ep of endpoints) {
            try {
                /** @type {RequestInit} */
                const init = { cache: 'no-store' };
                if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
                    init.signal = AbortSignal.timeout(2500);
                }
                const res = await fetch(ep, init);
                if (!res || !res.ok) continue;
                const m = await res.json().catch(() => null);
                if (m && m.ok && m.versionHash && m.files && typeof m.files === 'object') {
                    await applyManifestUpdate(m.versionHash, m.files);
                    return true;
                }
            } catch {}
        }
        manifestVerified = false;
        return false;
    })().finally(() => {
        manifestSyncPromise = null;
    });
    return manifestSyncPromise;
}

function ensureHydrated() {
    if (manifestSet.size > 0) return Promise.resolve();
    if (hydratePromise) return hydratePromise;
    hydratePromise = (async () => {
        try {
            const keys = await caches.keys();
            const buckets = keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== `${CACHE_PREFIX}init`);
            const candidates = buckets.length > 0 ? buckets : keys.filter((k) => k.startsWith(CACHE_PREFIX));
            for (const bucketName of candidates) {
                const cache = await caches.open(bucketName);
                const metaRes = await cache.match(META_URL);
                if (!metaRes) continue;
                const meta = await metaRes.json().catch(() => null);
                if (meta && Array.isArray(meta.files) && meta.files.length > 0) {
                    activeBucket = bucketName;
                    manifestSet = new Set(meta.files);
                    break;
                }
            }
        } catch {}
    })().finally(() => {
        hydratePromise = null;
    });
    return hydratePromise;
}

self.addEventListener('install', (event) => {
    const ev = /** @type {ExtendableEvent} */ (event);
    ev.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
    const ev = /** @type {ExtendableEvent} */ (event);
    ev.waitUntil((async () => {
        await ensureHydrated();
        if (lastManifestSyncAt === 0) {
            try { await syncManifestFromServer(); } catch {}
        }
        const keys = await caches.keys();
        await Promise.all(
            keys.filter(isOldOrForeignCache).map((k) => caches.delete(k)),
        );
        await self.clients.claim();
    })());
});

self.addEventListener('message', (event) => {
    const ev = /** @type {ExtendableMessageEvent} */ (event);
    const msg = ev?.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'ST_V8_SYNC_MANIFEST' && msg.versionHash && msg.files) {
        ev.waitUntil(applyManifestUpdate(msg.versionHash, msg.files));
    } else if (msg.type === 'ST_V8_CLEAR_CACHE') {
        manifestSet = new Set();
        activeBucket = `${CACHE_PREFIX}init`;
        lastManifestSyncAt = 0;
        manifestVerified = false;
        ev.waitUntil((async () => {
            const keys = await caches.keys();
            await Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) || k.startsWith(LEGACY_PREFIX)).map((k) => caches.delete(k)));
        })());
    }
});

const CACHE_BUSTER_PARAMS = new Set(['t', '_', 'cb', 'ts', 'rand', 'nocache', 'cachebust', '_dc']);

/**
 * Strips volatile cache-busting query params so V8 keeps its bytecode cache across reloads.
 * @param {Request} req
 * @param {URL} url
 * @returns {Request}
 */
function toStableAssetCacheKey(req, url) {
    if (!url.search) return req;
    const stableUrl = new URL(url.href);
    let stripped = false;
    for (const k of Array.from(stableUrl.searchParams.keys())) {
        if (CACHE_BUSTER_PARAMS.has(k.toLowerCase())) {
            stableUrl.searchParams.delete(k);
            stripped = true;
        }
    }
    if (!stripped) return req;
    const nextHref = stableUrl.toString();
    if (nextHref === req.url) return req;
    return typeof Request === 'function'
        ? new Request(nextHref, { method: 'GET' })
        : /** @type {any} */ ({ url: nextHref, method: 'GET' });
}

self.addEventListener('fetch', (event) => {
    const ev = /** @type {FetchEvent} */ (event);
    const rawReq = ev.request;
    if (!rawReq || rawReq.method !== 'GET') return;
    if (rawReq.mode === 'navigate' || rawReq.destination === 'document') {
        if (Date.now() - lastManifestSyncAt > MANIFEST_FRESH_MS) {
            const syncJob = syncManifestFromServer();
            if (typeof ev.waitUntil === 'function') {
                ev.waitUntil(syncJob);
            }
        }
        return;
    }

    let url;
    try {
        url = new URL(rawReq.url);
    } catch {
        return;
    }
    if (url.origin !== self.location.origin) return;
    const p = url.pathname;
    if (
        p === '/' ||
        p === '/index.html' ||
        p.startsWith('/api/') ||
        p === '/st-v8-sw.js' ||
        p === META_URL ||
        p === '/script.js' ||
        /^\/scripts\/st-v[89]-/i.test(p) ||
        /^\/scripts\/st-v1\d-/i.test(p) ||
        p === '/scripts/st-lagfix-core.wasm' ||
        p.startsWith('/scripts/extensions/') ||
        !/\.(?:js|mjs|css|woff2?|svg)$/i.test(p)
    ) return;
    if (manifestSet.size > 0 && !manifestSet.has(p)) return;

    const req = toStableAssetCacheKey(rawReq, url);

    ev.respondWith((async () => {
        try {
            if (manifestVerified && manifestSet.has(p) && lastManifestSyncAt > 0 && (Date.now() - lastManifestSyncAt) < MANIFEST_FRESH_MS) {
                const fastCache = await caches.open(activeBucket);
                const fastHit = await fastCache.match(req);
                if (fastHit) return fastHit;
            }
            if (manifestSyncPromise) await manifestSyncPromise;
            await ensureHydrated();
            if (lastManifestSyncAt === 0) {
                await syncManifestFromServer();
            }
            if (!manifestVerified || !manifestSet.has(p)) {
                return fetch(rawReq);
            }
            const cache = await caches.open(activeBucket);
            const cached = await cache.match(req);
            if (cached) return cached;
            const netRes = await fetch(req);
            if (netRes && netRes.ok && netRes.type === 'basic') {
                try { await cache.put(req, netRes.clone()); } catch {}
            }
            return netRes;
        } catch {
            return fetch(rawReq);
        }
    })());
});

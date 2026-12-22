const CACHE_PREFIX = 'st-v9-assets-';
const LEGACY_PREFIX = 'st-v8-assets-';
const META_URL = '/__st_v9_sw_meta__';
const SW_REV = 'v11.5.2-nav-sync';
const MANIFEST_FRESH_MS = 15000;
let activeBucket = `${CACHE_PREFIX}init`;
let manifestSet = new Set();
let hydratePromise = null;
let lastManifestSyncAt = 0;
let manifestSyncPromise = null;
let manifestVerified = false;

function isOldOrForeignCache(key) {
    return (key.startsWith(CACHE_PREFIX) || key.startsWith(LEGACY_PREFIX)) && key !== activeBucket;
}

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

function syncManifestFromServer() {
    if (manifestSyncPromise) return manifestSyncPromise;
    manifestSyncPromise = (async () => {
        const endpoints = [
            '/api/plugins/st-lagfix-server/asset-manifest',
            '/api/st-v8/asset-manifest',
        ];
        for (const ep of endpoints) {
            try {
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
    event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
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
    const msg = event?.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'ST_V8_SYNC_MANIFEST' && msg.versionHash && msg.files) {
        event.waitUntil(applyManifestUpdate(msg.versionHash, msg.files));
    } else if (msg.type === 'ST_V8_CLEAR_CACHE') {
        manifestSet = new Set();
        activeBucket = `${CACHE_PREFIX}init`;
        lastManifestSyncAt = 0;
        manifestVerified = false;
        event.waitUntil((async () => {
            const keys = await caches.keys();
            await Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) || k.startsWith(LEGACY_PREFIX)).map((k) => caches.delete(k)));
        })());
    }
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (!req || req.method !== 'GET') return;
    if (req.mode === 'navigate' || req.destination === 'document') {
        if (Date.now() - lastManifestSyncAt > MANIFEST_FRESH_MS) {
            const syncJob = syncManifestFromServer();
            if (typeof event.waitUntil === 'function') {
                event.waitUntil(syncJob);
            }
        }
        return;
    }

    let url;
    try {
        url = new URL(req.url);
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

    event.respondWith((async () => {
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
                return fetch(req);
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
            return fetch(req);
        }
    })());
});

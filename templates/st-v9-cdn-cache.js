// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const sharedCdnUrlMod = await (async () => {
    for (const rel of ['../public/scripts/st-v9-fetch-shield.js', './st-v9-fetch-shield.js']) {
        try {
            const mod = await import(rel);
            if (typeof mod?.normalizeCdnCacheUrl === 'function' && mod?.ALLOWED_CDN_HOSTS instanceof Set) {
                return mod;
            }
        } catch {}
    }
    throw new Error('Missing shared st-v9-fetch-shield.js module');
})();

/** @type {Set<string>} */
export const ALLOWED_CDN_HOSTS = sharedCdnUrlMod.ALLOWED_CDN_HOSTS;
/** @type {(rawUrl: string) => string} */
export const normalizeCdnCacheUrl = sharedCdnUrlMod.normalizeCdnCacheUrl;
/** @type {(rawUrl: string) => boolean} */
export const isMutableCdnUrl = typeof sharedCdnUrlMod.isMutableCdnUrl === 'function'
    ? sharedCdnUrlMod.isMutableCdnUrl
    : () => false;

const MAX_REDIRECT_HOPS = 5;
const SAFE_PROXY_MIME_SET = new Set([
    'application/javascript',
    'text/javascript',
    'application/json',
    'text/css',
    'text/plain',
    'application/octet-stream',
    'application/wasm',
]);
let _cdnTmpSeq = 0;

/**
 * @param {string} rawType
 * @returns {string}
 */
export function sanitizeProxyContentType(rawType) {
    const base = String(rawType || '').split(';')[0].trim().toLowerCase();
    if (!base) return 'application/octet-stream';
    if (SAFE_PROXY_MIME_SET.has(base)) return String(rawType);
    if (base.startsWith('font/')) return String(rawType);
    if (base.startsWith('image/') && base !== 'image/svg+xml') return String(rawType);
    return 'application/octet-stream';
}

/**
 * @param {Response} res
 * @param {number} maxFileBytes
 * @returns {Promise<Buffer>}
 */
async function readResponseWithLimit(res, maxFileBytes) {
    const clHeader = res.headers?.get?.('content-length');
    if (clHeader !== null && clHeader !== undefined && clHeader !== '') {
        const cl = Number(clHeader);
        if (Number.isFinite(cl) && cl > maxFileBytes) {
            try { await res.body?.cancel?.(); } catch {}
            throw new Error('Cached asset exceeds limit');
        }
    }
    if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const chunks = [];
        let total = 0;
        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
                total += chunk.byteLength;
                if (total > maxFileBytes) {
                    try { await reader.cancel(); } catch {}
                    throw new Error('Cached asset exceeds limit');
                }
                chunks.push(chunk);
            }
        } finally {
            try { reader.releaseLock(); } catch {}
        }
        return Buffer.concat(chunks, total);
    }
    const ab = await res.arrayBuffer();
    const buf = Buffer.from(ab);
    if (buf.length > maxFileBytes) {
        throw new Error('Cached asset exceeds limit');
    }
    return buf;
}

/**
 * @param {string} rawUrl
 * @returns {string | null}
 */
export function validateCacheableUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl || rawUrl.length > 1024) return null;
    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch {
        return null;
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_CDN_HOSTS.has(host)) return null;
    return parsed.toString();
}

/**
 * @param {{
 *   cacheDir?: string,
 *   maxRamBytes?: number,
 *   maxDiskBytes?: number,
 *   maxFileBytes?: number,
 *   ttlMs?: number,
 *   mutableTtlMs?: number,
 *   fetchTimeoutMs?: number,
 * }} [options]
 */
export function createCdnCacheStore({
    cacheDir,
    maxRamBytes = 32 * 1024 * 1024,
    maxDiskBytes = 128 * 1024 * 1024,
    maxFileBytes = 16 * 1024 * 1024,
    ttlMs = 24 * 3600 * 1000,
    mutableTtlMs = 30 * 1000,
    fetchTimeoutMs = 15000,
} = {}) {
    const ram = new Map();
    const inFlight = new Map();
    let ramBytes = 0;
    let diskPruneInFlight = false;

    function evictRamIfNeeded() {
        while (ramBytes > maxRamBytes && ram.size > 0) {
            const oldest = ram.keys().next().value;
            const entry = ram.get(oldest);
            ram.delete(oldest);
            if (entry) ramBytes = Math.max(0, ramBytes - entry.buf.length);
        }
    }

    function putRam(key, entry) {
        if (ram.has(key)) {
            const old = ram.get(key);
            ram.delete(key);
            ramBytes = Math.max(0, ramBytes - old.buf.length);
        }
        if (entry.buf.length <= maxFileBytes && entry.buf.length <= maxRamBytes * 0.5) {
            ram.set(key, entry);
            ramBytes += entry.buf.length;
            evictRamIfNeeded();
        }
    }

    async function pruneDiskIfNeeded() {
        if (!cacheDir || !Number.isFinite(maxDiskBytes) || maxDiskBytes <= 0 || diskPruneInFlight) return;
        diskPruneInFlight = true;
        try {
            const ents = await fs.promises.readdir(cacheDir, { withFileTypes: true }).catch(() => []);
            const bins = [];
            let total = 0;
            for (const ent of ents) {
                if (!ent.isFile() || !ent.name.endsWith('.bin')) continue;
                const binPath = path.join(cacheDir, ent.name);
                try {
                    const st = await fs.promises.stat(binPath);
                    total += st.size;
                    bins.push({ key: ent.name.slice(0, -4), binPath, size: st.size, mtimeMs: st.mtimeMs });
                } catch {}
            }
            if (total <= maxDiskBytes) return;
            bins.sort((a, b) => a.mtimeMs - b.mtimeMs);
            for (const item of bins) {
                if (total <= maxDiskBytes) break;
                try { await fs.promises.unlink(item.binPath); } catch {}
                try { await fs.promises.unlink(path.join(cacheDir, `${item.key}.meta.json`)); } catch {}
                total -= item.size;
            }
        } finally {
            diskPruneInFlight = false;
        }
    }

    async function writeDiskAsync(key, entry) {
        if (!cacheDir) return;
        const suffix = `${process.pid}.${Date.now()}.${++_cdnTmpSeq}`;
        const binPath = path.join(cacheDir, `${key}.bin`);
        const metaPath = path.join(cacheDir, `${key}.meta.json`);
        const tmpBin = `${binPath}.tmp.${suffix}`;
        const tmpMeta = `${metaPath}.tmp.${suffix}`;
        try {
            await fs.promises.mkdir(cacheDir, { recursive: true });
            await fs.promises.writeFile(tmpBin, entry.buf);
            await fs.promises.rename(tmpBin, binPath);
            await fs.promises.writeFile(tmpMeta, JSON.stringify({
                url: entry.url,
                contentType: entry.contentType,
                fetchedAt: entry.fetchedAt,
                size: entry.buf.length,
            }), 'utf8');
            await fs.promises.rename(tmpMeta, metaPath);
            await pruneDiskIfNeeded();
        } catch {
            try { await fs.promises.unlink(tmpBin); } catch {}
            try { await fs.promises.unlink(tmpMeta); } catch {}
        }
    }

    async function readDiskAsync(key) {
        if (!cacheDir) return null;
        try {
            const metaPath = path.join(cacheDir, `${key}.meta.json`);
            const binPath = path.join(cacheDir, `${key}.bin`);
            const [metaRaw, buf] = await Promise.all([
                fs.promises.readFile(metaPath, 'utf8'),
                fs.promises.readFile(binPath),
            ]);
            const meta = JSON.parse(metaRaw);
            if (!buf || buf.length === 0 || buf.length > maxFileBytes) return null;
            return {
                url: meta.url || '',
                contentType: meta.contentType || 'application/octet-stream',
                fetchedAt: Number(meta.fetchedAt) || 0,
                buf,
            };
        } catch {
            return null;
        }
    }

    async function fetchAndStore(safeUrl, key, fetchFn) {
        let currentUrl = safeUrl;
        let res = null;
        for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
            const reqInit = { redirect: 'manual' };
            if (Number.isFinite(fetchTimeoutMs) && fetchTimeoutMs > 0 && typeof AbortSignal?.timeout === 'function') {
                reqInit.signal = AbortSignal.timeout(fetchTimeoutMs);
            }
            res = await fetchFn(currentUrl, reqInit);
            if (!res) throw new Error('Upstream HTTP ERR');
            if (res.status >= 300 && res.status < 400) {
                if (hop === MAX_REDIRECT_HOPS) {
                    throw new Error('Too many redirects');
                }
                const loc = res.headers?.get?.('location');
                if (!loc) throw new Error('Redirect without Location header');
                const resolvedNext = new URL(loc, currentUrl).toString();
                const validatedNext = validateCacheableUrl(resolvedNext);
                if (!validatedNext) {
                    throw new Error('Redirect target host not allowlisted');
                }
                try { await res.body?.cancel?.(); } catch {}
                currentUrl = validatedNext;
                continue;
            }
            break;
        }
        if (!res || !res.ok) {
            throw new Error(`Upstream HTTP ${res?.status || 'ERR'}`);
        }
        if (res.url) {
            const finalValid = validateCacheableUrl(res.url);
            if (!finalValid) {
                try { await res.body?.cancel?.(); } catch {}
                throw new Error('Final host not allowlisted');
            }
        }
        const buf = await readResponseWithLimit(res, maxFileBytes);
        const contentType = sanitizeProxyContentType(res.headers?.get?.('content-type') || 'application/octet-stream');
        const entry = { url: currentUrl, contentType, fetchedAt: Date.now(), buf };
        putRam(key, entry);
        await writeDiskAsync(key, entry);
        return entry;
    }

    async function getOrFetch(rawUrl, fetchFn = globalThis.fetch, opts = {}) {
        const safeUrl = validateCacheableUrl(rawUrl);
        if (!safeUrl) return { ok: false, status: 400, error: 'Host not allowlisted' };

        const canonicalUrl = normalizeCdnCacheUrl(safeUrl);
        const mutable = isMutableCdnUrl(canonicalUrl);
        const forceRefresh = Boolean(opts?.forceRefresh);
        const key = typeof crypto.hash === 'function'
            ? crypto.hash('sha1', canonicalUrl, 'hex')
            : crypto.createHash('sha1').update(canonicalUrl, 'utf8').digest('hex');
        const now = Date.now();

        if (mutable) {
            const ramHit = ram.get(key);
            if (!forceRefresh && ramHit && (now - ramHit.fetchedAt) < mutableTtlMs) {
                ram.delete(key);
                ram.set(key, ramHit);
                return { ok: true, source: 'ram', contentType: ramHit.contentType, buf: ramHit.buf, mutable: true };
            }
            let job = inFlight.get(key);
            if (!job) {
                job = fetchAndStore(safeUrl, key, fetchFn).finally(() => {
                    if (inFlight.get(key) === job) inFlight.delete(key);
                });
                inFlight.set(key, job);
            }
            try {
                const fresh = await job;
                return { ok: true, source: 'network', contentType: fresh.contentType, buf: fresh.buf, mutable: true };
            } catch (err) {
                const fallback = ramHit || await readDiskAsync(key);
                if (fallback) {
                    return { ok: true, source: 'stale-fallback', contentType: fallback.contentType, buf: fallback.buf, mutable: true };
                }
                throw err;
            }
        }

        const ramHit = ram.get(key);
        if (ramHit) {
            ram.delete(key);
            ram.set(key, ramHit);
            if ((now - ramHit.fetchedAt) >= ttlMs && !inFlight.has(key)) {
                const bg = fetchAndStore(safeUrl, key, fetchFn).catch(() => {}).finally(() => inFlight.delete(key));
                inFlight.set(key, bg);
            }
            return { ok: true, source: 'ram', contentType: ramHit.contentType, buf: ramHit.buf, mutable: false };
        }

        const diskHit = await readDiskAsync(key);
        if (diskHit) {
            putRam(key, diskHit);
            if ((now - diskHit.fetchedAt) >= ttlMs && !inFlight.has(key)) {
                const bg = fetchAndStore(safeUrl, key, fetchFn).catch(() => {}).finally(() => inFlight.delete(key));
                inFlight.set(key, bg);
            }
            return { ok: true, source: 'disk', contentType: diskHit.contentType, buf: diskHit.buf, mutable: false };
        }

        let job = inFlight.get(key);
        if (!job) {
            job = fetchAndStore(safeUrl, key, fetchFn).finally(() => {
                if (inFlight.get(key) === job) inFlight.delete(key);
            });
            inFlight.set(key, job);
        }
        const fresh = await job;
        return { ok: true, source: 'network', contentType: fresh.contentType, buf: fresh.buf, mutable: false };
    }

    return {
        getOrFetch,
        stats: () => ({ ramEntries: ram.size, ramBytes, inFlight: inFlight.size }),
        clear: () => { ram.clear(); ramBytes = 0; },
    };
}

/**
 * @param {{ cooldownMs?: number }} [options]
 */
export function createComfyCircuitBreaker({ cooldownMs = 45000 } = {}) {
    let trippedUrl = null;
    let trippedAt = 0;
    let hinted403 = false;

    return {
        reset() {
            trippedUrl = null;
            trippedAt = 0;
        },
        getState() {
            return { trippedUrl, trippedAt };
        },
        middleware(req, res, next) {
            if (process.env.ST_V9_DISABLE_COMFY_BREAKER === '1') return next();
            const comfyUrl = String(req.body?.comfy_url || '');
            const forceRetry = req.headers?.['x-st-comfy-retry'] === '1' || String(req.query?.force || '') === '1';
            if (forceRetry) {
                trippedUrl = null;
                trippedAt = 0;
            }
            const now = Date.now();
            if (!forceRetry && trippedUrl !== null && comfyUrl === trippedUrl && (now - trippedAt) < cooldownMs) {
                return res.status(500).json({ error: 'ComfyUI ping circuit-breaker active (cached cooldown)' });
            }
            const origEnd = res.end.bind(res);
            res.end = function wrappedComfyEnd(...args) {
                if (res.statusCode === 403) {
                    if (trippedUrl === comfyUrl) {
                        trippedUrl = null;
                        trippedAt = 0;
                    }
                    if (!hinted403) {
                        hinted403 = true;
                        console.warn('[ST-LagFix] ComfyUI ping returned HTTP 403 — check privateAddressWhitelist.allowedRanges in config.yaml (ST 1.20+).');
                    }
                } else if (res.statusCode >= 500) {
                    trippedUrl = comfyUrl;
                    trippedAt = Date.now();
                } else if (res.statusCode >= 200 && res.statusCode < 400) {
                    trippedUrl = null;
                    trippedAt = 0;
                }
                return origEnd(...args);
            };
            return next();
        },
    };
}

/**
 * @param {{
 *   cacheDir?: string,
 *   maxRamBytes?: number,
 *   maxDiskBytes?: number,
 *   maxFileBytes?: number,
 *   ttlMs?: number,
 *   fetchTimeoutMs?: number,
 * }} [opts]
 */
export function getSharedCdnCacheStore(opts = {}) {
    const key = opts?.cacheDir ? path.resolve(opts.cacheDir) : '__default__';
    const registry = (globalThis.__ST_V9_SHARED_CDN_STORES__ ||= new Map());
    if (!registry.has(key)) {
        registry.set(key, createCdnCacheStore(opts));
    }
    return registry.get(key);
}

/**
 * @param {{ getOrFetch: (rawUrl: string, fetchFn?: any, opts?: { forceRefresh?: boolean }) => Promise<Record<string, any>> }} store
 * @param {{ cacheHeader?: string, parseBody?: ((req: any) => Promise<Record<string, any>>) | null }} [options]
 * @returns {(req: any, res: any, _next?: any) => Promise<any>}
 */
export function createCdnCacheRequestHandler(store, { cacheHeader = 'X-ST-V9-Cache', parseBody = null } = {}) {
    return async (req, res, _next) => {
        try {
            let rawUrl = String(req.query?.url || '');
            if (!rawUrl && req.method === 'POST' && typeof parseBody === 'function') {
                const body = await parseBody(req);
                rawUrl = String(body?.url || '');
            }
            const forceRefresh = req.query?.nocache === '1'
                || req.query?.refresh === '1'
                || /\b(?:no-store|no-cache|max-age=0)\b/i.test(String(req.headers?.['cache-control'] || ''));
            const out = forceRefresh
                ? await store.getOrFetch(rawUrl, globalThis.fetch, { forceRefresh: true })
                : await store.getOrFetch(rawUrl);
            if (!out.ok) {
                return res.status(out.status || 400).json({ error: out.error });
            }
            const isNoStore = Boolean(out.mutable) || isMutableCdnUrl(rawUrl) || forceRefresh;
            res.setHeader?.('Content-Type', sanitizeProxyContentType(out.contentType));
            res.setHeader?.('X-Content-Type-Options', 'nosniff');
            res.setHeader?.('Content-Security-Policy', 'sandbox');
            res.setHeader?.('Cache-Control', isNoStore ? 'no-store' : 'public, max-age=86400');
            res.setHeader?.(cacheHeader, out.source);
            return res.status(200).end(out.buf);
        } catch (err) {
            return res.status(502).json({ error: err?.message || 'CDN proxy error' });
        }
    };
}

/**
 * @param {any} app
 * @param {{ serverDirectory?: string, dataRoot?: string }} [options]
 */
export function registerV9CdnCacheRoutes(app, { serverDirectory, dataRoot } = {}) {
    if (!app || typeof app.get !== 'function') return null;

    const baseData = dataRoot || path.join(serverDirectory || process.cwd(), 'data');
    const cacheDir = path.join(baseData, '_cache', 'v9_cdn');
    const store = getSharedCdnCacheStore({ cacheDir });
    const comfyBreaker = createComfyCircuitBreaker({ cooldownMs: 45000 });

    let _cachedAccountsEnabled = null;
    const isMultiUserAccountsEnabled = () => {
        if (typeof globalThis.__ST_ENABLE_USER_ACCOUNTS__ === 'boolean') {
            return globalThis.__ST_ENABLE_USER_ACCOUNTS__;
        }
        if (_cachedAccountsEnabled !== null) return _cachedAccountsEnabled;
        try {
            const cfgPath = path.join(serverDirectory || process.cwd(), 'config.yaml');
            if (fs.existsSync(cfgPath)) {
                const cfgText = fs.readFileSync(cfgPath, 'utf8');
                _cachedAccountsEnabled = /^enableUserAccounts:\s*true\b/m.test(cfgText);
                return _cachedAccountsEnabled;
            }
        } catch {}
        _cachedAccountsEnabled = false;
        return false;
    };

    const extCacheHandler = createCdnCacheRequestHandler(store, { cacheHeader: 'X-ST-V9-Cache' });
    app.get('/api/st-v9/ext-cache', (req, res, next) => {
        if (isMultiUserAccountsEnabled() && !req.user?.profile?.handle) {
            return res.status(401).json({ ok: false, error: 'Authentication required' });
        }
        return extCacheHandler(req, res, next);
    });

    if (typeof app.use === 'function') {
        app.use('/api/sd/comfy/ping', (req, res, next) => comfyBreaker.middleware(req, res, next));
    }

    return { store, comfyBreaker };
}

// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

/**
 * @typedef {object} StaticRamCacheEntry
 * @property {string} rel
 * @property {string} ext
 * @property {string} contentType
 * @property {Buffer} rawBuf
 * @property {number} size
 * @property {number} mtimeMs
 * @property {string} etag
 * @property {number} checkedAt
 * @property {Buffer | false | null} zstdBuf
 * @property {Promise<{ encoding: 'zstd', buf: Buffer } | null> | null} zstdPromise
 * @property {Buffer | false | null} gzipBuf
 * @property {Promise<{ encoding: 'gzip', buf: Buffer } | null> | null} gzipPromise
 * @property {number} memBytes
 * @property {false} [compressedOnly]
 */

/**
 * @typedef {object} LargeCompressedCacheEntry
 * @property {string} rel
 * @property {string} absPath
 * @property {string} ext
 * @property {string} contentType
 * @property {number} size
 * @property {number} mtimeMs
 * @property {string} etag
 * @property {number} checkedAt
 * @property {Buffer | false | null} zstdBuf
 * @property {Promise<{ encoding: 'zstd', buf: Buffer } | null> | null} zstdPromise
 * @property {Buffer | false | null} gzipBuf
 * @property {Promise<{ encoding: 'gzip', buf: Buffer } | null> | null} gzipPromise
 * @property {number} memBytes
 * @property {true} compressedOnly
 */

/** @type {Record<string, string>} */
const MIME_MAP = {
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.wasm': 'application/wasm',
    '.woff2': 'font/woff2',
    '.svg': 'image/svg+xml; charset=utf-8',
};

/** @type {Record<string, string>} */
const IMG_ONLY_MIME_MAP = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.ico': 'image/x-icon',
    '.avif': 'image/avif',
};

const SKIP_COMPRESSED_EXT = new Set(['.woff2', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.avif']);
const DEFAULT_MAX_FILE_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_LARGE_FILE_BYTES = 16 * 1024 * 1024;
const DEFAULT_MAX_LARGE_COMPRESSED_BYTES = 24 * 1024 * 1024;
const MAX_LARGE_META_ENTRIES = 256;
const HAS_ZSTD = typeof zlib.zstdCompressSync === 'function';
const ZSTD_OPTS = HAS_ZSTD && zlib.constants?.ZSTD_c_compressionLevel !== undefined
    ? { params: { [zlib.constants.ZSTD_c_compressionLevel]: 1 } }
    : undefined;
const NEVER_CACHE_MANIFEST_RE = /(?:^|\/)(?:asset-manifest(?:\.json)?|manifest\.json)$/i;
const IMMUTABLE_PREFIX_RE = /^\/(?:webfonts|lib|img)\//i;
const VERSIONED_QUERY_RE = /(?:^|&)(?:v|ver|t)=[^&]+/i;
const LAN_SHORT_TTL_ASSET_RE = /^\/(?:scripts|css)\/.*\.(?:m?js|css|wasm|svg)$/i;
const DEFAULT_LAN_STATIC_MAX_AGE = 300;
const MAX_LAN_STATIC_MAX_AGE = 3600;

/**
 * @param {string | string[] | undefined} acceptEncoding
 * @param {string} token
 * @returns {boolean}
 */
function hasAcceptedEncoding(acceptEncoding, token) {
    const raw = (Array.isArray(acceptEncoding) ? acceptEncoding.join(',') : String(acceptEncoding || '')).toLowerCase();
    if (!raw) return false;
    for (const part of raw.split(',')) {
        const [name, ...params] = part.trim().split(';');
        if (name.trim() !== token) continue;
        const qParam = params.find((p) => /^q\s*=/.test(p.trim()));
        if (qParam) {
            const qVal = Number(qParam.split('=')[1]);
            if (!Number.isFinite(qVal) || qVal <= 0) return false;
        }
        return true;
    }
    return false;
}

/**
 * @param {string | undefined} reqPath
 * @param {string | undefined} queryStr
 * @param {boolean} isLoopback
 * @param {string | number | undefined} [envMaxAge]
 * @returns {string}
 */
export function computeStaticCacheControl(
    reqPath,
    queryStr,
    isLoopback,
    envMaxAge = process.env.ST_LAN_STATIC_MAX_AGE,
) {
    const rawPath = String(reqPath || '');
    const qIdx = rawPath.indexOf('?');
    const normalizedPath = (qIdx >= 0 ? rawPath.slice(0, qIdx) : rawPath).trim().toLowerCase();
    const rawQuery = (queryStr !== undefined && queryStr !== null && String(queryStr) !== '')
        ? String(queryStr)
        : (qIdx >= 0 ? rawPath.slice(qIdx + 1) : '');
    const effectiveQuery = rawQuery.replace(/^\?/, '');

    if (
        normalizedPath === '/'
        || normalizedPath === '/index.html'
        || NEVER_CACHE_MANIFEST_RE.test(normalizedPath)
    ) {
        return 'no-cache';
    }

    if (IMMUTABLE_PREFIX_RE.test(normalizedPath) || VERSIONED_QUERY_RE.test(effectiveQuery)) {
        return 'public, max-age=86400';
    }

    let lanMaxAge = DEFAULT_LAN_STATIC_MAX_AGE;
    if (envMaxAge !== undefined && envMaxAge !== null && String(envMaxAge).trim() !== '') {
        const parsed = Number(envMaxAge);
        if (Number.isFinite(parsed) && parsed >= 0) {
            lanMaxAge = Math.min(MAX_LAN_STATIC_MAX_AGE, Math.floor(parsed));
        }
    }

    if (!isLoopback && lanMaxAge > 0 && LAN_SHORT_TTL_ASSET_RE.test(normalizedPath)) {
        return `public, max-age=${lanMaxAge}`;
    }

    return 'no-cache';
}

/**
 * @param {string | undefined} ip
 * @param {string | string[] | undefined} xForwardedFor
 * @returns {boolean}
 */
export function isLoopbackIp(ip, xForwardedFor) {
    if (xForwardedFor) return false;
    const raw = String(ip || '');
    return raw === '127.0.0.1' || raw === '::1' || raw === '::ffff:127.0.0.1';
}

/**
 * @param {Buffer} rawBuf
 * @param {boolean} isZstd
 * @returns {Promise<Buffer | null>}
 */
function compressBufAsync(rawBuf, isZstd) {
    return new Promise((resolve) => {
        const cb = (err, out) => resolve(err || !out ? null : out);
        try {
            if (isZstd) {
                if (ZSTD_OPTS) zlib.zstdCompress(rawBuf, ZSTD_OPTS, cb);
                else zlib.zstdCompress(rawBuf, cb);
            } else {
                zlib.gzip(rawBuf, { level: 1 }, cb);
            }
        } catch {
            resolve(null);
        }
    });
}

/**
 * @param {number} size
 * @param {number} mtimeMs
 * @returns {string}
 */
export function buildWeakEtag(size, mtimeMs) {
    const sHex = Math.max(0, Math.trunc(Number(size) || 0)).toString(16);
    const mHex = Math.max(0, Math.trunc(Number(mtimeMs) || 0)).toString(16);
    return `W/"${sHex}-${mHex}"`;
}

/**
 * @param {{
 *   publicRoot: string,
 *   maxBytes?: number,
 *   statTtlMs?: number,
 *   maxFileBytes?: number,
 *   maxLargeFileBytes?: number,
 *   maxLargeCompressedBytes?: number,
 * }} options
 */
export function createStaticRamCache({
    publicRoot,
    maxBytes = 32 * 1024 * 1024,
    statTtlMs = 1500,
    maxFileBytes = DEFAULT_MAX_FILE_BYTES,
    maxLargeFileBytes = DEFAULT_MAX_LARGE_FILE_BYTES,
    maxLargeCompressedBytes = DEFAULT_MAX_LARGE_COMPRESSED_BYTES,
} = /** @type {any} */ ({})) {
    const resolvedRoot = path.resolve(publicRoot);
    const rootPrefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : resolvedRoot + path.sep;
    /** @type {Map<string, StaticRamCacheEntry>} */
    const cache = new Map();
    let totalBytes = 0;
    /** @type {Map<string, LargeCompressedCacheEntry>} */
    const largeCache = new Map();
    let largeTotalBytes = 0;

    /**
     * @param {string} relKey
     * @returns {void}
     */
    function deleteEntry(relKey) {
        const hit = cache.get(relKey);
        if (!hit) return;
        totalBytes = Math.max(0, totalBytes - hit.memBytes);
        cache.delete(relKey);
    }

    /**
     * @param {string} relKey
     * @returns {void}
     */
    function deleteLargeEntry(relKey) {
        const hit = largeCache.get(relKey);
        if (!hit) return;
        largeTotalBytes = Math.max(0, largeTotalBytes - hit.memBytes);
        largeCache.delete(relKey);
    }

    function evictToBudget() {
        while (totalBytes > maxBytes && cache.size > 0) {
            const oldestKey = cache.keys().next().value;
            if (oldestKey === undefined) break;
            deleteEntry(oldestKey);
        }
    }

    function evictLargeToBudget() {
        while ((largeTotalBytes > maxLargeCompressedBytes || largeCache.size > MAX_LARGE_META_ENTRIES) && largeCache.size > 0) {
            const oldestKey = largeCache.keys().next().value;
            if (oldestKey === undefined) break;
            deleteLargeEntry(oldestKey);
        }
    }

    /**
     * @param {string | undefined} rawUrlPath
     * @param {boolean} allowImgOnly
     * @returns {{ rel: string, ext: string, contentType: string, absPath: string } | null}
     */
    function parseSafeAssetPath(rawUrlPath, allowImgOnly) {
        if (typeof rawUrlPath !== 'string' || !rawUrlPath.startsWith('/')) return null;
        if (rawUrlPath.includes('\0')) return null;

        let decoded;
        try {
            decoded = decodeURIComponent(rawUrlPath.split('?')[0]);
        } catch {
            return null;
        }
        if (decoded.includes('\0') || decoded.includes('..')) return null;

        const ext = path.extname(decoded).toLowerCase();
        const contentType = MIME_MAP[ext] || (allowImgOnly && /^\/img\//i.test(decoded) ? IMG_ONLY_MIME_MAP[ext] : undefined);
        if (!contentType) return null;

        const rel = decoded.replace(/^\/+/, '');
        if (!rel) return null;
        const absPath = path.resolve(resolvedRoot, rel);
        if (!absPath.startsWith(rootPrefix)) return null;

        return { rel, ext, contentType, absPath };
    }

    /**
     * @param {string | undefined} rawUrlPath
     * @returns {StaticRamCacheEntry | null}
     */
    function resolveAsset(rawUrlPath) {
        const parsed = parseSafeAssetPath(rawUrlPath, true);
        if (!parsed) return null;
        const { rel, ext, contentType, absPath } = parsed;

        const now = Date.now();
        let hit = cache.get(rel);
        if (hit && (now - hit.checkedAt) < statTtlMs) {
            cache.delete(rel);
            cache.set(rel, hit);
            return hit;
        }

        let st;
        try {
            st = fs.statSync(absPath);
            if (!st.isFile() || st.size > maxFileBytes) {
                if (hit) deleteEntry(rel);
                return null;
            }
        } catch {
            if (hit) deleteEntry(rel);
            return null;
        }

        deleteLargeEntry(rel);
        if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
            hit.checkedAt = now;
            cache.delete(rel);
            cache.set(rel, hit);
            return hit;
        }

        const rawBuf = fs.readFileSync(absPath);
        /** @type {StaticRamCacheEntry} */
        const entry = {
            rel,
            ext,
            contentType,
            rawBuf,
            size: st.size,
            mtimeMs: st.mtimeMs,
            etag: buildWeakEtag(st.size, st.mtimeMs),
            checkedAt: now,
            zstdBuf: null,
            zstdPromise: null,
            gzipBuf: null,
            gzipPromise: null,
            memBytes: rawBuf.length,
        };
        if (hit) deleteEntry(rel);
        cache.set(rel, entry);
        totalBytes += entry.memBytes;
        evictToBudget();
        return entry;
    }

    /**
     * Resolves a large compressible text/code asset (`maxFileBytes < size <= maxLargeFileBytes`) for LAN clients only.
     * Never pins raw uncompressed bytes in RAM and always returns `null` for loopback clients.
     * @param {string | undefined} rawUrlPath
     * @param {{ isLoopback?: boolean }} [opts]
     * @returns {LargeCompressedCacheEntry | null}
     */
    function resolveLargeLanAsset(rawUrlPath, { isLoopback = false } = {}) {
        if (isLoopback || maxLargeFileBytes <= maxFileBytes || maxLargeCompressedBytes <= 0) return null;
        const parsed = parseSafeAssetPath(rawUrlPath, false);
        if (!parsed || SKIP_COMPRESSED_EXT.has(parsed.ext)) return null;
        const { rel, ext, contentType, absPath } = parsed;

        const now = Date.now();
        const hit = largeCache.get(rel);
        if (hit && (now - hit.checkedAt) < statTtlMs) {
            largeCache.delete(rel);
            largeCache.set(rel, hit);
            return hit;
        }

        let st;
        try {
            st = fs.statSync(absPath);
            if (!st.isFile() || st.size <= maxFileBytes || st.size > maxLargeFileBytes) {
                if (hit) deleteLargeEntry(rel);
                return null;
            }
        } catch {
            if (hit) deleteLargeEntry(rel);
            return null;
        }

        if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
            hit.checkedAt = now;
            largeCache.delete(rel);
            largeCache.set(rel, hit);
            return hit;
        }

        if (hit) deleteLargeEntry(rel);
        /** @type {LargeCompressedCacheEntry} */
        const entry = {
            rel,
            absPath,
            ext,
            contentType,
            size: st.size,
            mtimeMs: st.mtimeMs,
            etag: buildWeakEtag(st.size, st.mtimeMs),
            checkedAt: now,
            zstdBuf: null,
            zstdPromise: null,
            gzipBuf: null,
            gzipPromise: null,
            memBytes: 0,
            compressedOnly: true,
        };
        largeCache.set(rel, entry);
        evictLargeToBudget();
        return entry;
    }

    /**
     * Reads a large asset once, compresses asynchronously, immediately discards the raw buffer, and caches only the compressed bytes.
     * @param {LargeCompressedCacheEntry} entry
     * @param {'zstd' | 'gzip'} encoding
     * @returns {Promise<{ encoding: 'zstd' | 'gzip', buf: Buffer } | null>}
     */
    function compressLargeEntryOnce(entry, encoding) {
        const isZstd = encoding === 'zstd';
        const existingBuf = isZstd ? entry.zstdBuf : entry.gzipBuf;
        if (existingBuf) return Promise.resolve({ encoding, buf: existingBuf });
        if (existingBuf === false) return Promise.resolve(null);
        const existingPromise = isZstd ? entry.zstdPromise : entry.gzipPromise;
        if (existingPromise) return existingPromise;

        const job = (async () => {
            try {
                const st = await fs.promises.stat(entry.absPath);
                if (!st.isFile() || st.size > maxLargeFileBytes || st.mtimeMs !== entry.mtimeMs || st.size !== entry.size) {
                    if (largeCache.get(entry.rel) === entry) deleteLargeEntry(entry.rel);
                    return null;
                }
                const rawBuf = await fs.promises.readFile(entry.absPath);
                const rawLen = rawBuf.length;
                if (rawLen === 0 || rawLen > maxLargeFileBytes) {
                    return null;
                }
                const compressed = await compressBufAsync(rawBuf, isZstd);
                if (!Buffer.isBuffer(compressed) || compressed.length === 0 || compressed.length >= rawLen) {
                    if (isZstd) entry.zstdBuf = false;
                    else entry.gzipBuf = false;
                    return null;
                }
                if (largeCache.get(entry.rel) === entry && compressed.length <= maxLargeCompressedBytes) {
                    if (isZstd) entry.zstdBuf = compressed;
                    else entry.gzipBuf = compressed;
                    largeTotalBytes += compressed.length;
                    entry.memBytes += compressed.length;
                    largeCache.delete(entry.rel);
                    largeCache.set(entry.rel, entry);
                    evictLargeToBudget();
                }
                return { encoding, buf: compressed };
            } catch {
                if (isZstd) entry.zstdBuf = false;
                else entry.gzipBuf = false;
                return null;
            } finally {
                if (isZstd) entry.zstdPromise = null;
                else entry.gzipPromise = null;
            }
        })();

        if (isZstd) entry.zstdPromise = /** @type {Promise<{ encoding: 'zstd', buf: Buffer } | null>} */ (job);
        else entry.gzipPromise = /** @type {Promise<{ encoding: 'gzip', buf: Buffer } | null>} */ (job);
        return job;
    }

    /**
     * @param {LargeCompressedCacheEntry | null} entry
     * @param {string | string[] | undefined} acceptEncoding
     * @returns {Promise<{ encoding: 'zstd' | 'gzip', buf: Buffer } | null>}
     */
    async function getLargeCompressedBufferAsync(entry, acceptEncoding) {
        if (!entry || SKIP_COMPRESSED_EXT.has(entry.ext) || entry.size < 1024) return null;
        if (HAS_ZSTD && typeof zlib.zstdCompress === 'function' && hasAcceptedEncoding(acceptEncoding, 'zstd')) {
            const zstdRes = await compressLargeEntryOnce(entry, 'zstd');
            if (zstdRes) return zstdRes;
        }
        if (typeof zlib.gzip === 'function' && hasAcceptedEncoding(acceptEncoding, 'gzip')) {
            const gzipRes = await compressLargeEntryOnce(entry, 'gzip');
            if (gzipRes) return gzipRes;
        }
        return null;
    }

    /**
     * @param {StaticRamCacheEntry | null} entry
     * @param {string | string[] | undefined} acceptEncoding
     * @returns {{ encoding: 'zstd' | 'gzip', buf: Buffer } | null}
     */
    function getCompressedBuffer(entry, acceptEncoding) {
        if (!entry || SKIP_COMPRESSED_EXT.has(entry.ext) || entry.size < 1024) return null;
        if (HAS_ZSTD && hasAcceptedEncoding(acceptEncoding, 'zstd')) {
            if (entry.zstdBuf === null) {
                try {
                    const out = zlib.zstdCompressSync(entry.rawBuf, ZSTD_OPTS);
                    entry.zstdBuf = out.length < entry.rawBuf.length ? out : false;
                    if (entry.zstdBuf && cache.get(entry.rel) === entry) {
                        totalBytes += entry.zstdBuf.length;
                        entry.memBytes += entry.zstdBuf.length;
                        evictToBudget();
                    }
                } catch {
                    entry.zstdBuf = false;
                }
            }
            if (entry.zstdBuf) return { encoding: 'zstd', buf: entry.zstdBuf };
        }
        if (hasAcceptedEncoding(acceptEncoding, 'gzip')) {
            if (entry.gzipBuf === null) {
                try {
                    const out = zlib.gzipSync(entry.rawBuf, { level: 1 });
                    entry.gzipBuf = out.length < entry.rawBuf.length ? out : false;
                    if (entry.gzipBuf && cache.get(entry.rel) === entry) {
                        totalBytes += entry.gzipBuf.length;
                        entry.memBytes += entry.gzipBuf.length;
                        evictToBudget();
                    }
                } catch {
                    entry.gzipBuf = false;
                }
            }
            if (entry.gzipBuf) return { encoding: 'gzip', buf: entry.gzipBuf };
        }
        return null;
    }

    /**
     * @param {StaticRamCacheEntry | LargeCompressedCacheEntry | null} entry
     * @param {string | string[] | undefined} acceptEncoding
     * @returns {Promise<{ encoding: 'zstd' | 'gzip', buf: Buffer } | null>}
     */
    function getCompressedBufferAsync(entry, acceptEncoding) {
        if (!entry || SKIP_COMPRESSED_EXT.has(entry.ext) || entry.size < 1024) return Promise.resolve(null);
        if (entry.compressedOnly) return getLargeCompressedBufferAsync(entry, acceptEncoding);
        if (HAS_ZSTD && typeof zlib.zstdCompress === 'function' && hasAcceptedEncoding(acceptEncoding, 'zstd')) {
            if (entry.zstdBuf) return Promise.resolve({ encoding: 'zstd', buf: entry.zstdBuf });
            if (entry.zstdBuf !== false) {
                if (!entry.zstdPromise) {
                    entry.zstdPromise = new Promise((resolve) => {
                        try {
                            const cb = (err, out) => {
                                entry.zstdPromise = null;
                                if (err || !out || out.length >= entry.rawBuf.length) {
                                    entry.zstdBuf = false;
                                    return resolve(null);
                                }
                                entry.zstdBuf = out;
                                if (cache.get(entry.rel) === entry) {
                                    totalBytes += out.length;
                                    entry.memBytes += out.length;
                                    evictToBudget();
                                }
                                return resolve({ encoding: 'zstd', buf: out });
                            };
                            if (ZSTD_OPTS) zlib.zstdCompress(entry.rawBuf, ZSTD_OPTS, cb);
                            else zlib.zstdCompress(entry.rawBuf, cb);
                        } catch {
                            entry.zstdPromise = null;
                            entry.zstdBuf = false;
                            resolve(null);
                        }
                    });
                }
                return entry.zstdPromise;
            }
        }
        if (typeof zlib.gzip === 'function' && hasAcceptedEncoding(acceptEncoding, 'gzip')) {
            if (entry.gzipBuf) return Promise.resolve({ encoding: 'gzip', buf: entry.gzipBuf });
            if (entry.gzipBuf === false) return Promise.resolve(null);
            if (!entry.gzipPromise) {
                entry.gzipPromise = new Promise((resolve) => {
                    try {
                        zlib.gzip(entry.rawBuf, { level: 1 }, (err, out) => {
                            entry.gzipPromise = null;
                            if (err || !out || out.length >= entry.rawBuf.length) {
                                entry.gzipBuf = false;
                                return resolve(null);
                            }
                            entry.gzipBuf = out;
                            if (cache.get(entry.rel) === entry) {
                                totalBytes += out.length;
                                entry.memBytes += out.length;
                                evictToBudget();
                            }
                            return resolve({ encoding: 'gzip', buf: out });
                        });
                    } catch {
                        entry.gzipPromise = null;
                        entry.gzipBuf = false;
                        resolve(null);
                    }
                });
            }
            return entry.gzipPromise;
        }
        return Promise.resolve(null);
    }

    return {
        resolveAsset,
        resolveLargeLanAsset,
        getCompressedBuffer,
        getCompressedBufferAsync,
        getLargeCompressedBufferAsync,
        clear: () => { cache.clear(); totalBytes = 0; largeCache.clear(); largeTotalBytes = 0; },
        stats: () => ({ entries: cache.size, totalBytes, largeEntries: largeCache.size, largeTotalBytes }),
    };
}

/** @type {{ publicRoot: string, data: { versionHash: string, count: number, files: Record<string, string> } } | null} */
let cachedManifest = null;
let cachedManifestAt = 0;

/**
 * @param {string} publicRoot
 * @param {{ statTtlMs?: number }} [options]
 * @returns {{ versionHash: string, count: number, files: Record<string, string> }}
 */
export function buildAssetManifest(publicRoot, { statTtlMs = 1500 } = {}) {
    const now = Date.now();
    if (cachedManifest && statTtlMs > 0 && (now - cachedManifestAt) < statTtlMs && cachedManifest.publicRoot === publicRoot) {
        return cachedManifest.data;
    }

    const files = Object.create(null);
    const rootsToAdd = ['/script.js', '/style.css', '/lib.js'];
    for (const relUrl of rootsToAdd) {
        const abs = path.join(publicRoot, relUrl.slice(1));
        try {
            const st = fs.statSync(abs);
            if (st.isFile()) files[relUrl] = `${st.size}-${Math.trunc(st.mtimeMs)}`;
        } catch {}
    }

    const scanDirs = ['scripts', 'css'];
    for (const dirName of scanDirs) {
        const baseDir = path.join(publicRoot, dirName);
        if (!fs.existsSync(baseDir)) continue;
        try {
            const ents = fs.readdirSync(baseDir, { withFileTypes: true });
            for (const ent of ents) {
                if (ent.isFile() && /\.(?:js|mjs|css)$/i.test(ent.name)) {
                    const abs = path.join(baseDir, ent.name);
                    try {
                        const st = fs.statSync(abs);
                        if (st.isFile()) files[`/${dirName}/${ent.name}`] = `${st.size}-${Math.trunc(st.mtimeMs)}`;
                    } catch {}
                } else if (ent.isDirectory() && ent.name !== 'extensions') {
                    const subDir = path.join(baseDir, ent.name);
                    try {
                        for (const sub of fs.readdirSync(subDir, { withFileTypes: true })) {
                            if (!sub.isFile() || !/\.(?:js|mjs|css)$/i.test(sub.name)) continue;
                            const abs = path.join(subDir, sub.name);
                            try {
                                const st = fs.statSync(abs);
                                if (st.isFile()) files[`/${dirName}/${ent.name}/${sub.name}`] = `${st.size}-${Math.trunc(st.mtimeMs)}`;
                            } catch {}
                        }
                    } catch {}
                }
            }
        } catch {}
    }

    const sortedKeys = Object.keys(files).sort();
    let payload = '';
    for (let i = 0; i < sortedKeys.length; i++) {
        payload += `${sortedKeys[i]}=${files[sortedKeys[i]]}\n`;
    }
    const versionHash = (typeof crypto.hash === 'function'
        ? crypto.hash('sha1', payload, 'hex')
        : crypto.createHash('sha1').update(payload, 'utf8').digest('hex')).slice(0, 16);
    const data = { versionHash, count: sortedKeys.length, files };
    cachedManifest = { publicRoot, data };
    cachedManifestAt = now;
    return data;
}

/**
 * @param {string} publicRoot
 * @returns {(req: any, res: any) => any}
 */
export function createAssetManifestHandler(publicRoot) {
    return (_req, res) => {
        try {
            const manifest = buildAssetManifest(publicRoot);
            res.setHeader?.('Cache-Control', 'no-cache');
            return res.json({ ok: true, ...manifest });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'Asset manifest failed' });
        }
    };
}

/**
 * @param {any} app
 * @param {{ serverDirectory?: string }} [options]
 * @returns {void}
 */
export function registerV8HttpOptimizer(app, { serverDirectory } = {}) {
    if (!app || typeof app.use !== 'function' || !serverDirectory) return;
    if (process.env.ST_V8_DISABLE_HTTP_OPT === '1') return;

    const publicRoot = path.join(serverDirectory, 'public');
    const ramCache = createStaticRamCache({ publicRoot });

    if (typeof app.get === 'function') {
        app.get('/st-v8-sw.js', (req, res) => {
            const swPath = path.join(publicRoot, 'st-v8-sw.js');
            if (!fs.existsSync(swPath)) return res.sendStatus(404);
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            res.setHeader('Service-Worker-Allowed', '/');
            res.setHeader('Cache-Control', 'no-cache');
            return res.sendFile(swPath);
        });
        app.get('/api/st-v8/asset-manifest', createAssetManifestHandler(publicRoot));
    }

    app.use((req, res, next) => {
        if (req.method === 'GET' && req.path === '/' && typeof res.writeEarlyHints === 'function') {
            const accept = String(req.headers.accept || '');
            if (accept.includes('text/html')) {
                try {
                    res.writeEarlyHints({
                        link: [
                            '</script.js>; rel=modulepreload',
                            '</style.css>; rel=preload; as=style',
                            '</lib.js>; rel=preload; as=script',
                        ],
                    });
                } catch {}
            }
        }
        return next();
    });

    app.use(async (req, res, next) => {
        if (process.env.ST_V8_DISABLE_HTTP_OPT === '1') return next();
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        const rawUrl = String(req.originalUrl || req.url || req.path || '');
        const qIdx = rawUrl.indexOf('?');
        const reqPath = req.path || (qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl);
        const queryStr = qIdx >= 0 ? rawUrl.slice(qIdx + 1) : '';
        const loopback = isLoopbackIp(req.socket?.remoteAddress, req.headers['x-forwarded-for']);

        const entry = ramCache.resolveAsset(req.originalUrl || req.url);
        if (entry) {
            res.setHeader('Cache-Control', computeStaticCacheControl(reqPath, queryStr, loopback));
            res.setHeader('ETag', entry.etag);

            const inm = String(req.headers['if-none-match'] || '').trim();
            if (inm && (inm === entry.etag || inm === '*')) {
                res.statusCode = 304;
                return res.end();
            }

            res.setHeader('Content-Type', entry.contentType);
            let body = entry.rawBuf;

            if (!loopback) {
                try {
                    const comp = await ramCache.getCompressedBufferAsync(entry, req.headers['accept-encoding']);
                    if (comp) {
                        res.setHeader('Content-Encoding', comp.encoding);
                        if (typeof res.vary === 'function') res.vary('Accept-Encoding');
                        else res.setHeader('Vary', 'Accept-Encoding');
                        body = comp.buf;
                    }
                } catch {}
            }

            res.setHeader('Content-Length', body.length);
            if (req.method === 'HEAD') {
                res.statusCode = 200;
                return res.end();
            }
            return res.status(200).end(body);
        }

        if (loopback) return next();
        const largeEntry = ramCache.resolveLargeLanAsset(req.originalUrl || req.url, { isLoopback: false });
        if (!largeEntry) return next();

        const cacheControl = computeStaticCacheControl(reqPath, queryStr, false);
        const inm = String(req.headers['if-none-match'] || '').trim();
        if (inm && (inm === largeEntry.etag || inm === '*')) {
            res.setHeader('Cache-Control', cacheControl);
            res.setHeader('ETag', largeEntry.etag);
            if (typeof res.vary === 'function') res.vary('Accept-Encoding');
            else res.setHeader('Vary', 'Accept-Encoding');
            res.statusCode = 304;
            return res.end();
        }

        let comp = null;
        try {
            comp = await ramCache.getLargeCompressedBufferAsync(largeEntry, req.headers['accept-encoding']);
        } catch {}
        if (!comp) return next();

        res.setHeader('Cache-Control', cacheControl);
        res.setHeader('ETag', largeEntry.etag);
        res.setHeader('Content-Type', largeEntry.contentType);
        res.setHeader('Content-Encoding', comp.encoding);
        if (typeof res.vary === 'function') res.vary('Accept-Encoding');
        else res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Length', comp.buf.length);
        if (req.method === 'HEAD') {
            res.statusCode = 200;
            return res.end();
        }
        return res.status(200).end(comp.buf);
    });
}

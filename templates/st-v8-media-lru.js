// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import { getHashBackend, hashStrPair as bridgeHashStrPair, isWasmCoreReady } from './st-v12-wasm-bridge.js';

const DATA_IMG_RX = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i;
const IOS_MEDIA_MAX_ENTRIES = 8;
const IOS_MEDIA_MAX_BYTES = 8 * 1024 * 1024;
const IOS_MEDIA_MAX_DIM_PX = 1024;
const ULTRA_MEDIA_MAX_ENTRIES = 4;
const ULTRA_MEDIA_MAX_BYTES = 4 * 1024 * 1024;
const ULTRA_MEDIA_MAX_DIM_PX = 768;

/**
 * Checks whether decoded image bytes represent an animated GIF/WebP/APNG or vector SVG that must skip canvas downscale.
 * @param {string} mime
 * @param {Uint8Array} bytes
 * @returns {boolean}
 */
export function isAnimatedDataImage(mime, bytes) {
    const m = String(mime || '').toLowerCase();
    if (m === 'image/gif' || m === 'image/svg+xml') return true;
    if (!bytes || bytes.byteLength < 12) return false;
    if (m === 'image/png') {
        if (
            bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4E || bytes[3] !== 0x47
            || bytes[4] !== 0x0D || bytes[5] !== 0x0A || bytes[6] !== 0x1A || bytes[7] !== 0x0A
        ) {
            return false;
        }
        let off = 8;
        while (off + 8 <= bytes.byteLength) {
            const len = ((bytes[off] << 24) | (bytes[off + 1] << 16) | (bytes[off + 2] << 8) | bytes[off + 3]) >>> 0;
            const c0 = bytes[off + 4];
            const c1 = bytes[off + 5];
            const c2 = bytes[off + 6];
            const c3 = bytes[off + 7];
            if (c0 === 0x61 && c1 === 0x63 && c2 === 0x54 && c3 === 0x4C) return true; // acTL
            if (c0 === 0x49 && c1 === 0x44 && c2 === 0x41 && c3 === 0x54) return false; // IDAT
            const nextOff = off + 12 + len;
            if (nextOff <= off) break;
            off = nextOff;
        }
        return false;
    }
    if (m === 'image/webp') {
        if (
            bytes[0] !== 0x52 || bytes[1] !== 0x49 || bytes[2] !== 0x46 || bytes[3] !== 0x46
            || bytes[8] !== 0x57 || bytes[9] !== 0x45 || bytes[10] !== 0x42 || bytes[11] !== 0x50
        ) {
            return false;
        }
        let off = 12;
        while (off + 8 <= bytes.byteLength) {
            const c0 = bytes[off];
            const c1 = bytes[off + 1];
            const c2 = bytes[off + 2];
            const c3 = bytes[off + 3];
            const len = (bytes[off + 4] | (bytes[off + 5] << 8) | (bytes[off + 6] << 16) | (bytes[off + 7] << 24)) >>> 0;
            if (c0 === 0x56 && c1 === 0x50 && c2 === 0x38 && c3 === 0x58 && off + 8 < bytes.byteLength) {
                if ((bytes[off + 8] & 0x02) !== 0) return true; // VP8X animation bit
            }
            if (c0 === 0x41 && c1 === 0x4E && c2 === 0x49 && c3 === 0x4D) return true; // ANIM
            if (c0 === 0x41 && c1 === 0x4E && c2 === 0x4D && c3 === 0x46) return true; // ANMF
            const padded = len + (len & 1);
            const nextOff = off + 8 + padded;
            if (nextOff <= off) break;
            off = nextOff;
        }
    }
    return false;
}

/**
 * @param {string} s
 * @returns {string}
 */
function jsSampledHashPair(s) {
    const len = s.length;
    let h1 = (2166136261 ^ len) | 0;
    let h2 = Math.imul(3735928559 ^ len, 2654435761) | 0;
    const step = len > 4096 ? (len >> 9) : 1;
    for (let i = 0; i < len; i += step) {
        const c = s.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 16777619);
        h2 = Math.imul(h2 ^ ((c << 5) ^ i), 2246822519);
    }
    return `${len}:${h1 >>> 0}:${h2 >>> 0}`;
}

/**
 * @param {string} b64Clean
 * @returns {Uint8Array}
 */
function decodeBase64ToBytes(b64Clean) {
    if (typeof atob === 'function') {
        const bin = atob(b64Clean);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) {
            bytes[i] = bin.charCodeAt(i);
        }
        return bytes;
    }
    const buf = Buffer.from(b64Clean, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

/**
 * @param {unknown} dataUri
 * @returns {{ mime: string, bytes: Uint8Array } | null}
 */
export function decodeDataImageUri(dataUri) {
    if (typeof dataUri !== 'string' || !dataUri.startsWith('data:image/')) return null;
    const m = DATA_IMG_RX.exec(dataUri);
    if (!m) return null;
    const mime = m[1].toLowerCase();
    const b64 = m[2].replace(/\s+/g, '');
    if (b64.length < 4 || b64.length % 4 === 1) return null;
    try {
        const bytes = decodeBase64ToBytes(b64);
        if (!bytes.length) return null;
        return { mime, bytes };
    } catch {
        return null;
    }
}

/**
 * @param {any} img
 * @returns {boolean}
 */
export function isChatu8ManagedImage(img) {
    if (!img || typeof img !== 'object') return false;
    if (typeof img.hasAttribute === 'function' && img.hasAttribute('data-full-src')) return true;
    if (img.dataset && Object.prototype.hasOwnProperty.call(img.dataset, 'fullSrc')) return true;
    if (typeof img.closest === 'function' && img.closest('.st-chatu8-image-container, .chatu8-image-container, [data-chatu8-img]')) {
        return true;
    }
    return false;
}

/**
 * @returns {Set<string>}
 */
function collectConnectedBlobKeys() {
    /** @type {Set<string>} */
    const live = new Set();
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return live;
    const imgs = document.querySelectorAll('#chat img[data-st-v8-blob-key]');
    for (let i = 0; i < imgs.length; i++) {
        const img = /** @type {HTMLImageElement} */ (imgs[i]);
        const k = img?.dataset?.stV8BlobKey;
        if (k && img.isConnected !== false) live.add(k);
    }
    return live;
}

export class MediaBlobLru {
    /**
     * @param {{
     *   maxEntries?: number,
     *   maxBytes?: number,
     *   minBase64Chars?: number,
     *   getProtectedKeysFn?: (() => Set<string> | null) | null,
     * }} [options]
     */
    constructor({ maxEntries = 48, maxBytes = 64 * 1024 * 1024, minBase64Chars = 16384, getProtectedKeysFn = null } = {}) {
        this.maxEntries = maxEntries;
        this.maxBytes = maxBytes;
        this.minBase64Chars = minBase64Chars;
        this.getProtectedKeysFn = typeof getProtectedKeysFn === 'function' ? getProtectedKeysFn : null;
        /** @type {Map<string, { key: string, url: string, mime: string, size: number, refCount: number, animated?: boolean, downscaled?: boolean }>} */
        this.entries = new Map();
        this.totalBytes = 0;
        /** @type {'wasm' | 'js' | null} */
        this._keyBackend = null;
    }

    /**
     * @param {Set<string> | null} [extraSet]
     * @returns {Set<string> | null}
     */
    _resolveProtectedKeys(extraSet = null) {
        const base = this.getProtectedKeysFn ? this.getProtectedKeysFn() : null;
        if (!base && !extraSet) return null;
        if (!extraSet) return base;
        if (!base) return extraSet;
        const merged = new Set(base);
        for (const k of extraSet) merged.add(k);
        return merged;
    }

    /**
     * @param {string} dataUri
     * @param {(bytes: Uint8Array, mime: string) => string | null} createUrlFn
     * @param {((url: string) => void) | null | undefined} [revokeUrlFn]
     * @returns {{ key: string, url: string, size: number, reused: boolean, animated: boolean } | null}
     */
    acquire(dataUri, createUrlFn, revokeUrlFn) {
        if (typeof dataUri !== 'string' || dataUri.length < this.minBase64Chars) return null;
        if (this.entries.size === 0) {
            this._keyBackend = getHashBackend();
        }
        const key = (this._keyBackend === 'wasm' && isWasmCoreReady())
            ? bridgeHashStrPair(dataUri)
            : jsSampledHashPair(dataUri);
        const existing = this.entries.get(key);
        if (existing) {
            this.entries.delete(key);
            existing.refCount++;
            this.entries.set(key, existing);
            return { key, url: existing.url, size: existing.size, reused: true, animated: Boolean(existing.animated) };
        }

        const decoded = decodeDataImageUri(dataUri);
        if (!decoded) return null;
        const url = createUrlFn(decoded.bytes, decoded.mime);
        if (!url) return null;

        const animated = isAnimatedDataImage(decoded.mime, decoded.bytes);
        const entry = {
            key,
            url,
            mime: decoded.mime,
            size: decoded.bytes.byteLength,
            refCount: 1,
            animated,
            downscaled: false,
        };
        this.entries.set(key, entry);
        this.totalBytes += entry.size;
        this.evictIfNeeded(revokeUrlFn, key);
        return { key, url: entry.url, size: entry.size, reused: false, animated };
    }

    /**
     * @param {string} key
     * @param {((url: string) => void) | null | undefined} [revokeUrlFn]
     * @returns {boolean}
     */
    release(key, revokeUrlFn) {
        const entry = this.entries.get(key);
        if (!entry) return false;
        entry.refCount = Math.max(0, entry.refCount - 1);
        if (entry.refCount === 0 && (this.entries.size > this.maxEntries || this.totalBytes > this.maxBytes)) {
            const prot = this._resolveProtectedKeys();
            if (!prot || !prot.has(entry.key)) {
                this.deleteEntry(entry, revokeUrlFn);
            }
        }
        return true;
    }

    /**
     * @param {((url: string) => void) | null | undefined} revokeUrlFn
     * @param {Set<string> | null} [protectedKeys]
     * @returns {number}
     */
    clearUnused(revokeUrlFn, protectedKeys = null) {
        const prot = this._resolveProtectedKeys(protectedKeys);
        let removed = 0;
        for (const entry of [...this.entries.values()]) {
            if (prot && prot.has(entry.key)) continue;
            if (entry.refCount <= 0) {
                this.deleteEntry(entry, revokeUrlFn);
                removed++;
            }
        }
        return removed;
    }

    /**
     * @param {{ key: string, url: string, mime: string, size: number, refCount: number }} entry
     * @param {((url: string) => void) | null | undefined} revokeUrlFn
     * @returns {void}
     */
    deleteEntry(entry, revokeUrlFn) {
        this.entries.delete(entry.key);
        this.totalBytes = Math.max(0, this.totalBytes - entry.size);
        try { revokeUrlFn?.(entry.url); } catch {}
    }

    /**
     * @param {((url: string) => void) | null | undefined} revokeUrlFn
     * @param {string | null} [protectedKey]
     * @param {Set<string> | null} [protectedKeys]
     * @returns {void}
     */
    evictIfNeeded(revokeUrlFn, protectedKey = null, protectedKeys = null) {
        const prot = this._resolveProtectedKeys(protectedKeys);
        for (const entry of [...this.entries.values()]) {
            if (this.entries.size <= this.maxEntries && this.totalBytes <= this.maxBytes) break;
            if (entry.key === protectedKey || entry.refCount > 0 || (prot && prot.has(entry.key))) continue;
            this.deleteEntry(entry, revokeUrlFn);
        }
    }

    stats() {
        return {
            entries: this.entries.size,
            totalBytes: this.totalBytes,
        };
    }
}

/** @type {MediaBlobLru | null} */
let installedMediaLru = null;
/** @type {MutationObserver | null} */
let installedObserver = null;
let installedChatChangedHook = false;

/**
 * @param {{ global?: any, navigator?: any } | null} [env]
 * @returns {{ maxEntries: number, maxBytes: number, maxDim: number, minBase64Chars: number, isIosThin: boolean, isUltra: boolean, isLowRam: boolean }}
 */
export function resolveMediaLruLimits(env = null) {
    const g = env?.global ?? globalThis;
    const nav = env?.navigator ?? (typeof navigator !== 'undefined' ? navigator : null);
    const mem = nav ? Number(nav.deviceMemory) : 0;
    const ua = nav ? String(nav.userAgent || '') : '';
    const platform = nav ? String(nav.platform || '') : '';
    const maxTouch = nav ? (Number(nav.maxTouchPoints) || 0) : 0;
    const isIPadOs = platform === 'MacIntel' && maxTouch > 1;
    const isUltra = g?.__ST_IOS_THIN_TIER__ === 'ultra';
    const isIosThin = isUltra || g?.__ST_IOS_THIN_CLIENT__ === true || g?.__ST_IOS_THIN_TIER__ === 'standard';
    const isLowRam = isIosThin || (mem > 0 && mem <= 6) || /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || isIPadOs;
    if (isUltra) {
        return {
            maxEntries: ULTRA_MEDIA_MAX_ENTRIES,
            maxBytes: ULTRA_MEDIA_MAX_BYTES,
            maxDim: ULTRA_MEDIA_MAX_DIM_PX,
            minBase64Chars: 16384,
            isIosThin: true,
            isUltra: true,
            isLowRam: true,
        };
    }
    if (isIosThin) {
        return {
            maxEntries: IOS_MEDIA_MAX_ENTRIES,
            maxBytes: IOS_MEDIA_MAX_BYTES,
            maxDim: IOS_MEDIA_MAX_DIM_PX,
            minBase64Chars: 16384,
            isIosThin: true,
            isUltra: false,
            isLowRam: true,
        };
    }
    if (isLowRam) {
        return {
            maxEntries: 20,
            maxBytes: 24 * 1024 * 1024,
            maxDim: IOS_MEDIA_MAX_DIM_PX,
            minBase64Chars: 16384,
            isIosThin: false,
            isUltra: false,
            isLowRam: true,
        };
    }
    return {
        maxEntries: 48,
        maxBytes: 64 * 1024 * 1024,
        maxDim: 0,
        minBase64Chars: 16384,
        isIosThin: false,
        isUltra: false,
        isLowRam: false,
    };
}

/**
 * Tightens an existing MediaBlobLru instance when mobile Thin-Client activates after initial boot.
 * @param {MediaBlobLru | null | undefined} targetLru
 * @param {((url: string) => void) | null | undefined} [revokeUrlFn]
 * @returns {void}
 */
function syncIosThinLruCap(targetLru, revokeUrlFn = defaultRevokeBlobUrl) {
    if (!targetLru) return;
    const isUltra = globalThis.__ST_IOS_THIN_TIER__ === 'ultra';
    const isIosThin = isUltra || globalThis.__ST_IOS_THIN_CLIENT__ === true || globalThis.__ST_IOS_THIN_TIER__ === 'standard';
    if (!isIosThin) return;
    const capEntries = isUltra ? ULTRA_MEDIA_MAX_ENTRIES : IOS_MEDIA_MAX_ENTRIES;
    const capBytes = isUltra ? ULTRA_MEDIA_MAX_BYTES : IOS_MEDIA_MAX_BYTES;
    const tightened = targetLru.maxEntries > capEntries || targetLru.maxBytes > capBytes;
    if (targetLru.maxEntries > capEntries) targetLru.maxEntries = capEntries;
    if (targetLru.maxBytes > capBytes) targetLru.maxBytes = capBytes;
    if (tightened && (targetLru.entries.size > targetLru.maxEntries || targetLru.totalBytes > targetLru.maxBytes)) {
        targetLru.evictIfNeeded?.(revokeUrlFn);
    }
}

/**
 * @returns {MediaBlobLru}
 */
export function getMediaBlobLruInstance() {
    const limits = resolveMediaLruLimits();
    if (!installedMediaLru) {
        installedMediaLru = new MediaBlobLru({
            maxEntries: limits.maxEntries,
            maxBytes: limits.maxBytes,
            minBase64Chars: limits.minBase64Chars,
            getProtectedKeysFn: collectConnectedBlobKeys,
        });
    } else {
        syncIosThinLruCap(installedMediaLru, defaultRevokeBlobUrl);
    }
    return installedMediaLru;
}

/**
 * @param {Uint8Array} bytes
 * @param {string} mime
 * @returns {string}
 */
const defaultCreateBlobUrl = (bytes, mime) => URL.createObjectURL(new Blob([/** @type {BlobPart} */ (bytes)], { type: mime }));
/**
 * @param {string} u
 * @returns {void}
 */
const defaultRevokeBlobUrl = (u) => URL.revokeObjectURL(u);

/**
 * Immediately revokes all unreferenced (`refCount <= 0`) media blob URLs.
 * @param {((url: string) => void) | null | undefined} [revokeUrlFn]
 * @param {MediaBlobLru | null} [targetLru]
 * @returns {number}
 */
export function trimMediaBlobLru(revokeUrlFn = defaultRevokeBlobUrl, targetLru = installedMediaLru) {
    if (!targetLru) return 0;
    syncIosThinLruCap(targetLru, revokeUrlFn);
    const hasDomChat = typeof document !== 'undefined'
        && typeof document.querySelectorAll === 'function'
        && Boolean(document.getElementById?.('chat'));
    if (hasDomChat) {
        const liveKeys = collectConnectedBlobKeys();
        for (const entry of targetLru.entries.values()) {
            entry.refCount = liveKeys.has(entry.key) ? Math.max(1, entry.refCount) : 0;
        }
        return targetLru.clearUnused(revokeUrlFn, liveKeys);
    }
    return targetLru.clearUnused(revokeUrlFn);
}

if (typeof globalThis !== 'undefined') {
    globalThis.__ST_V8_TRIM_MEDIA_LRU__ = () => trimMediaBlobLru(defaultRevokeBlobUrl, installedMediaLru);
}

/**
 * Downscales an oversized static `<img>` (`> maxDim`) onto a temporary `<canvas>` and replaces its blob URL in-place.
 * Never mutates `chat[i].mes`; skips Chatu8-managed images and animated images.
 * @param {any} img
 * @param {string} key
 * @param {MediaBlobLru} lru
 * @param {((url: string) => void) | null | undefined} revokeUrl
 * @param {Document | null | undefined} targetDoc
 * @param {any} [rootScope]
 * @param {number} [maxDim]
 * @returns {void}
 */
function scheduleIosCanvasDownscale(img, key, lru, revokeUrl, targetDoc, rootScope = null, maxDim = IOS_MEDIA_MAX_DIM_PX) {
    if (!img || !targetDoc || typeof targetDoc.createElement !== 'function') return;
    if (isChatu8ManagedImage(img)) return;
    const runDownscale = () => {
        /** @type {HTMLCanvasElement | null} */
        let canvas = null;
        let blobCallbackScheduled = false;
        const clearCanvas = () => {
            if (!canvas) return;
            try {
                canvas.width = 0;
                canvas.height = 0;
            } catch {}
        };
        try {
            if (img.isConnected === false || isChatu8ManagedImage(img)) return;
            if (img.dataset?.stV8BlobKey !== key) return;
            const entry = lru.entries.get(key);
            if (!entry || entry.animated || entry.downscaled) return;
            const w = Number(img.naturalWidth) || 0;
            const h = Number(img.naturalHeight) || 0;
            if (w <= maxDim && h <= maxDim) return;
            if (w <= 0 || h <= 0) return;

            const scale = maxDim / Math.max(w, h);
            const targetW = Math.max(1, Math.round(w * scale));
            const targetH = Math.max(1, Math.round(h * scale));
            canvas = /** @type {HTMLCanvasElement | null} */ (targetDoc.createElement('canvas'));
            if (!canvas || typeof canvas.getContext !== 'function') return;
            canvas.width = targetW;
            canvas.height = targetH;
            const ctx = canvas.getContext('2d');
            if (!ctx || typeof ctx.drawImage !== 'function') return;
            ctx.drawImage(img, 0, 0, targetW, targetH);

            const finishWithBlob = (/** @type {Blob | null} */ blob) => {
                clearCanvas();
                if (!blob || blob.size <= 0 || typeof URL?.createObjectURL !== 'function') return;
                const liveEntry = lru.entries.get(key);
                if (!liveEntry || liveEntry.downscaled) return;
                let nextUrl = '';
                try {
                    nextUrl = URL.createObjectURL(blob);
                } catch {
                    return;
                }
                if (!nextUrl) return;
                const oldUrl = liveEntry.url;
                const oldSize = liveEntry.size;
                liveEntry.url = nextUrl;
                liveEntry.size = blob.size;
                liveEntry.downscaled = true;
                lru.totalBytes = Math.max(0, lru.totalBytes - oldSize) + blob.size;

                /** @type {Set<any>} */
                const targets = new Set();
                if (typeof targetDoc.querySelectorAll === 'function') {
                    try {
                        const docTagged = targetDoc.querySelectorAll('img[data-st-v8-blob-key]');
                        for (let i = 0; i < docTagged.length; i++) targets.add(docTagged[i]);
                    } catch {}
                }
                if (rootScope && rootScope !== targetDoc && typeof rootScope.querySelectorAll === 'function') {
                    try {
                        const rootTagged = rootScope.querySelectorAll('img[data-st-v8-blob-key]');
                        for (let i = 0; i < rootTagged.length; i++) targets.add(rootTagged[i]);
                    } catch {}
                }
                targets.add(img);
                for (const el of targets) {
                    if (!el || el.isConnected === false || isChatu8ManagedImage(el)) continue;
                    if (el.dataset?.stV8BlobKey !== key) continue;
                    el.setAttribute('src', nextUrl);
                }

                if (oldUrl && oldUrl !== nextUrl) {
                    try { revokeUrl?.(oldUrl); } catch {}
                }
            };

            if (typeof canvas.toBlob === 'function') {
                const outMime = (entry.mime === 'image/png' || entry.mime === 'image/webp')
                    ? 'image/webp'
                    : 'image/jpeg';
                blobCallbackScheduled = true;
                canvas.toBlob(finishWithBlob, outMime, 0.85);
            }
        } catch {} finally {
            if (!blobCallbackScheduled) clearCanvas();
        }
    };

    if (img.complete && (Number(img.naturalWidth) > 0 || Number(img.naturalHeight) > 0)) {
        runDownscale();
    } else if (typeof img.addEventListener === 'function') {
        img.addEventListener('load', runDownscale, { once: true });
    }
}

/**
 * @param {Element | Document | null | undefined} [rootEl]
 * @param {{ lru?: MediaBlobLru, createUrl?: typeof defaultCreateBlobUrl, revokeUrl?: typeof defaultRevokeBlobUrl, applyLazyAttrs?: boolean, doc?: Document | null }} [options]
 * @returns {number}
 */
export function sweepChatMediaBlobs(
    rootEl,
    {
        lru = getMediaBlobLruInstance(),
        createUrl = defaultCreateBlobUrl,
        revokeUrl = defaultRevokeBlobUrl,
        applyLazyAttrs = true,
        doc = typeof document !== 'undefined' ? document : null,
    } = {},
) {
    if (globalThis.__ST_V8_DISABLE_MEDIA_LRU__ === true || globalThis.__ST_STREAM_ACTIVE__ === true) {
        return 0;
    }
    syncIosThinLruCap(lru, revokeUrl);
    const chatEl = rootEl || (doc ? doc.getElementById('chat') : null);
    if (!chatEl || typeof chatEl.querySelectorAll !== 'function') return 0;

    let eager1 = null;
    let eager2 = null;
    if (applyLazyAttrs) {
        const allMes = chatEl.querySelectorAll('.mes');
        eager1 = allMes.length > 0 ? allMes[allMes.length - 1] : null;
        eager2 = allMes.length > 1 ? allMes[allMes.length - 2] : null;
    }
    const imgs = chatEl.querySelectorAll('img');
    const isUltra = globalThis.__ST_IOS_THIN_TIER__ === 'ultra';
    const isIosThin = isUltra || globalThis.__ST_IOS_THIN_CLIENT__ === true || globalThis.__ST_IOS_THIN_TIER__ === 'standard';
    const downscaleMaxDim = isUltra ? ULTRA_MEDIA_MAX_DIM_PX : IOS_MEDIA_MAX_DIM_PX;
    let converted = 0;

    for (let i = 0; i < imgs.length; i++) {
        const img = imgs[i];
        if (applyLazyAttrs) {
            if (img.decoding !== 'async') img.decoding = 'async';
            const parentMes = img.closest?.('.mes');
            if (!parentMes || (parentMes !== eager1 && parentMes !== eager2)) {
                if (!img.getAttribute('loading')) img.setAttribute('loading', 'lazy');
            }
        }
        if (isChatu8ManagedImage(img)) continue;
        const src = img.getAttribute('src') || '';
        if (!img.dataset?.stV8BlobKey && src.startsWith('data:image/') && src.length >= lru.minBase64Chars) {
            const acquired = lru.acquire(src, createUrl, revokeUrl);
            if (acquired?.url) {
                img.dataset.stV8BlobKey = acquired.key;
                img.setAttribute('src', acquired.url);
                converted++;
                if (isIosThin && !acquired.animated) {
                    scheduleIosCanvasDownscale(img, acquired.key, lru, revokeUrl, doc, chatEl, downscaleMaxDim);
                }
            }
        }
    }
    return converted;
}

/**
 * @returns {boolean}
 */
export function detachChatMediaObserver() {
    if (!installedObserver) return false;
    try { installedObserver.disconnect(); } catch {}
    installedObserver = null;
    return true;
}

/**
 * @param {{ eventSource?: any, event_types?: Record<string, any> }} [options]
 * @returns {MediaBlobLru | null}
 */
export function installChatMediaBlobLru({ eventSource, event_types } = {}) {
    if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof Blob === 'undefined') {
        return null;
    }

    const lru = getMediaBlobLruInstance();
    let scheduled = false;
    let pendingAfterStream = false;

    const sweepChatMedia = () => {
        scheduled = false;
        if (typeof document === 'undefined') return;
        if (globalThis.__ST_V8_DISABLE_MEDIA_LRU__ === true) return;
        if (globalThis.__ST_STREAM_ACTIVE__ === true) {
            pendingAfterStream = true;
            return;
        }
        pendingAfterStream = false;
        sweepChatMediaBlobs(document.getElementById('chat'), {
            lru,
            applyLazyAttrs: globalThis.__ST_CHAT_DOM_OWNER__ !== 'ST-SpeedBoost',
        });
    };

    const scheduleSweep = () => {
        if (globalThis.__ST_V8_DISABLE_MEDIA_LRU__ === true) return;
        if (globalThis.__ST_STREAM_ACTIVE__ === true) {
            pendingAfterStream = true;
            return;
        }
        if (scheduled) return;
        scheduled = true;
        if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(sweepChatMedia);
        } else {
            setTimeout(sweepChatMedia, 16);
        }
    };

    if (typeof globalThis !== 'undefined') {
        globalThis.__ST_V8_TRIM_MEDIA_LRU__ = () => trimMediaBlobLru(defaultRevokeBlobUrl, lru);
        globalThis.__ST_V8_SWEEP_MEDIA_BLOBS__ = (rootEl, opts = {}) =>
            sweepChatMediaBlobs(rootEl, { lru, ...opts });
        globalThis.__ST_V8_DETACH_MEDIA_OBSERVER__ = detachChatMediaObserver;
        const hooks = (globalThis.__ST_STREAM_SETTLED_HOOKS__ ||= new Set());
        hooks.add(() => {
            if (pendingAfterStream) scheduleSweep();
        });
    }

    const chatRoot = document.getElementById('chat');
    if (chatRoot) {
        if (globalThis.__ST_CHAT_DOM_OWNER__ === 'ST-SpeedBoost') {
            detachChatMediaObserver();
            sweepChatMediaBlobs(chatRoot, { lru, applyLazyAttrs: false });
        } else if (!installedObserver) {
            installedObserver = new MutationObserver(() => scheduleSweep());
            installedObserver.observe(chatRoot, { childList: true, subtree: true });
            scheduleSweep();
        }
    }

    if (!installedChatChangedHook && eventSource && event_types?.CHAT_CHANGED) {
        installedChatChangedHook = true;
        eventSource.on(event_types.CHAT_CHANGED, () => {
            const cleanup = () => {
                const liveKeys = collectConnectedBlobKeys();
                for (const entry of lru.entries.values()) {
                    entry.refCount = liveKeys.has(entry.key) ? Math.max(1, entry.refCount) : 0;
                }
                lru.clearUnused(defaultRevokeBlobUrl, liveKeys);
                if (globalThis.__ST_CHAT_DOM_OWNER__ !== 'ST-SpeedBoost') {
                    scheduleSweep();
                }
            };
            if (typeof requestAnimationFrame === 'function') requestAnimationFrame(cleanup);
            else setTimeout(cleanup, 32);
        });
    }

    return lru;
}

// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import { getHashBackend, hashStrPair as bridgeHashStrPair, isWasmCoreReady } from './st-v12-wasm-bridge.js';

const DATA_IMG_RX = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i;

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
        /** @type {Map<string, { key: string, url: string, mime: string, size: number, refCount: number }>} */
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
     * @returns {{ key: string, url: string, size: number, reused: boolean } | null}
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
            return { key, url: existing.url, size: existing.size, reused: true };
        }

        const decoded = decodeDataImageUri(dataUri);
        if (!decoded) return null;
        const url = createUrlFn(decoded.bytes, decoded.mime);
        if (!url) return null;

        const entry = {
            key,
            url,
            mime: decoded.mime,
            size: decoded.bytes.byteLength,
            refCount: 1,
        };
        this.entries.set(key, entry);
        this.totalBytes += entry.size;
        this.evictIfNeeded(revokeUrlFn, key);
        return { key, url: entry.url, size: entry.size, reused: false };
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
 * @returns {MediaBlobLru}
 */
export function getMediaBlobLruInstance() {
    if (!installedMediaLru) {
        const mem = typeof navigator !== 'undefined' ? Number(navigator.deviceMemory) : 0;
        const ua = typeof navigator !== 'undefined' ? String(navigator.userAgent || '') : '';
        const isLowRam = (mem > 0 && mem <= 6) || /Android|iPhone|iPad|Mobile/i.test(ua);
        installedMediaLru = new MediaBlobLru({
            ...(isLowRam
                ? { maxEntries: 20, maxBytes: 24 * 1024 * 1024, minBase64Chars: 16384 }
                : { maxEntries: 48, maxBytes: 64 * 1024 * 1024, minBase64Chars: 16384 }),
            getProtectedKeysFn: collectConnectedBlobKeys,
        });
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
 * @param {Element | Document | null | undefined} [rootEl]
 * @param {{ lru?: MediaBlobLru, createUrl?: typeof defaultCreateBlobUrl, revokeUrl?: typeof defaultRevokeBlobUrl, applyLazyAttrs?: boolean }} [options]
 * @returns {number}
 */
export function sweepChatMediaBlobs(
    rootEl,
    {
        lru = getMediaBlobLruInstance(),
        createUrl = defaultCreateBlobUrl,
        revokeUrl = defaultRevokeBlobUrl,
        applyLazyAttrs = true,
    } = {},
) {
    if (globalThis.__ST_V8_DISABLE_MEDIA_LRU__ === true || globalThis.__ST_STREAM_ACTIVE__ === true) {
        return 0;
    }
    const chatEl = rootEl || (typeof document !== 'undefined' ? document.getElementById('chat') : null);
    if (!chatEl || typeof chatEl.querySelectorAll !== 'function') return 0;

    let eager1 = null;
    let eager2 = null;
    if (applyLazyAttrs) {
        const allMes = chatEl.querySelectorAll('.mes');
        eager1 = allMes.length > 0 ? allMes[allMes.length - 1] : null;
        eager2 = allMes.length > 1 ? allMes[allMes.length - 2] : null;
    }
    const imgs = chatEl.querySelectorAll('img');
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
        globalThis.__ST_V8_TRIM_MEDIA_LRU__ = () => {
            const liveKeys = collectConnectedBlobKeys();
            for (const entry of lru.entries.values()) {
                entry.refCount = liveKeys.has(entry.key) ? Math.max(1, entry.refCount) : 0;
            }
            return lru.clearUnused(defaultRevokeBlobUrl, liveKeys);
        };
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

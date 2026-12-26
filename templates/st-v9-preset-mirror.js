// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import { fetchPluginFirst } from './st-v10-plugin-client.js';

const IDB_NAME = 'st_v9_preset_mirror_v1';
const IDB_STORE = 'presets';

/**
 * @typedef {{ getAll: () => Promise<any[]>, put: (rec: any) => Promise<boolean>, del: (name: string) => Promise<boolean> }} PresetIdbBackend
 */

/**
 * @template T
 * @param {T} data
 * @returns {T}
 */
function clonePresetData(data) {
    if (!data || typeof data !== 'object') return data;
    try {
        if (typeof structuredClone === 'function') return structuredClone(data);
        return JSON.parse(JSON.stringify(data));
    } catch {
        return data;
    }
}

/**
 * @param {{ maxEntries?: number, idbBackend?: PresetIdbBackend | null, targetGlobal?: any }} [options]
 */
export function createPresetMirrorStore({ maxEntries, idbBackend = null, targetGlobal = globalThis } = {}) {
    const explicitMax = Number.isFinite(Number(maxEntries)) && Number(maxEntries) > 0
        ? Math.floor(Number(maxEntries))
        : null;
    const getEffectiveMaxEntries = () => {
        const isIosThin = targetGlobal?.__ST_IOS_THIN_CLIENT__ === true;
        if (explicitMax !== null) return isIosThin ? Math.min(explicitMax, 4) : explicitMax;
        return isIosThin ? 4 : 24;
    };
    /** @type {Map<string, { etag: string, data: any }>} */
    const ramMap = new Map();
    /** @type {Map<string, string>} */
    const etagIndex = new Map();
    const stats = {
        ramHits: 0,
        idbWarms: 0,
        misses: 0,
        puts: 0,
        invalidations: 0,
        etagSyncRuns: 0,
    };

    /**
     * @param {string} name
     * @param {{ etag: string, data: any }} entry
     */
    const touch = (name, entry) => {
        const cap = getEffectiveMaxEntries();
        if (ramMap.has(name)) ramMap.delete(name);
        while (ramMap.size >= cap && ramMap.size > 0) {
            const oldestKey = ramMap.keys().next().value;
            if (oldestKey === undefined) break;
            ramMap.delete(oldestKey);
        }
        ramMap.set(name, entry);
    };

    const emitPresetSync = (name, etag) => {
        try {
            targetGlobal?.__ST_MULTITAB_SYNC__?.broadcast?.({ type: 'preset', key: name, etag });
        } catch {}
    };

    const runWithPresetLock = (name, writeFn) => {
        const locker = targetGlobal?.__ST_MULTITAB_SYNC__?.withWriteLock;
        if (typeof locker === 'function') {
            return Promise.resolve(locker(`preset:${name}`, writeFn)).catch(() => {});
        }
        return Promise.resolve(writeFn()).catch(() => {});
    };

    /**
     * @param {string} name
     * @param {{ remote?: boolean }} [opts]
     * @returns {boolean}
     */
    const invalidateEntry = (name, { remote = false } = {}) => {
        if (!name) return false;
        ramMap.delete(name);
        etagIndex.delete(name);
        stats.invalidations++;
        if (!remote) {
            if (idbBackend && typeof idbBackend.del === 'function') {
                runWithPresetLock(name, () => idbBackend.del(name));
            }
            emitPresetSync(name, undefined);
        }
        return true;
    };

    const onRemotePreset = (/** @type {string | undefined} */ key) => {
        if (key) invalidateEntry(key, { remote: true });
    };

    if (targetGlobal && typeof targetGlobal === 'object') {
        const mt = (targetGlobal.__ST_MULTITAB_SYNC__ ||= {});
        if (!(mt.onPreset instanceof Set)) mt.onPreset = new Set();
        mt.onPreset.add(onRemotePreset);
    }

    return {
        /**
         * @param {string} name
         * @returns {any}
         */
        getSync(name) {
            if (!name || (typeof globalThis !== 'undefined' && globalThis.__ST_V9_DISABLE_PRESET_MIRROR__ === true)) {
                return null;
            }
            const entry = ramMap.get(name);
            if (!entry) {
                stats.misses++;
                return null;
            }
            const knownEtag = etagIndex.get(name);
            if (knownEtag && entry.etag && knownEtag !== entry.etag) {
                ramMap.delete(name);
                stats.invalidations++;
                stats.misses++;
                return null;
            }
            touch(name, entry);
            stats.ramHits++;
            return clonePresetData(entry.data);
        },
        put(name, etag, data, { fromIdb = false, remote = false } = {}) {
            if (!name || !data || typeof data !== 'object') return false;
            const normTag = String(etag || etagIndex.get(name) || '');
            const cloned = clonePresetData(data);
            touch(name, { etag: normTag, data: cloned });
            if (normTag) etagIndex.set(name, normTag);
            if (fromIdb) stats.idbWarms++;
            else stats.puts++;
            if (!fromIdb && !remote) {
                if (idbBackend && typeof idbBackend.put === 'function') {
                    runWithPresetLock(name, () => idbBackend.put({ name, etag: normTag, data: cloned, ts: Date.now() }));
                }
                emitPresetSync(name, normTag);
            }
            return true;
        },
        invalidate: invalidateEntry,
        destroy() {
            try { targetGlobal?.__ST_MULTITAB_SYNC__?.onPreset?.delete?.(onRemotePreset); } catch {}
        },
        async syncWithEtags(serverEtags) {
            if (!serverEtags || typeof serverEtags !== 'object') return 0;
            stats.etagSyncRuns++;
            for (const [name, tag] of Object.entries(serverEtags)) {
                etagIndex.set(name, String(tag));
                const cur = ramMap.get(name);
                if (cur && cur.etag && cur.etag !== String(tag)) {
                    ramMap.delete(name);
                    stats.invalidations++;
                }
            }
            if (!idbBackend || typeof idbBackend.getAll !== 'function') return ramMap.size;
            try {
                const records = await idbBackend.getAll();
                if (!Array.isArray(records)) return ramMap.size;
                records.sort((a, b) => (b.ts || 0) - (a.ts || 0));
                const cap = getEffectiveMaxEntries();
                for (let i = 0; i < records.length && ramMap.size < cap; i++) {
                    const rec = records[i];
                    if (!rec || !rec.name || !rec.data) continue;
                    const expected = etagIndex.get(rec.name);
                    if (expected && rec.etag && expected !== rec.etag) {
                        idbBackend.del?.(rec.name).catch?.(() => {});
                        continue;
                    }
                    if (!ramMap.has(rec.name)) {
                        touch(rec.name, { etag: rec.etag || expected || '', data: rec.data });
                        stats.idbWarms++;
                    }
                }
            } catch {}
            return ramMap.size;
        },
        getStats: () => ({ ...stats, ramSize: ramMap.size, knownEtags: etagIndex.size, maxEntries: getEffectiveMaxEntries() }),
    };
}

/**
 * @returns {PresetIdbBackend | null}
 */
function openIdbBackend() {
    if (typeof indexedDB === 'undefined') return null;
    /** @type {Promise<IDBDatabase> | null} */
    let dbPromise = null;
    const getDb = () => {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise((resolve, reject) => {
            try {
                const req = indexedDB.open(IDB_NAME, 1);
                req.onupgradeneeded = () => {
                    const db = req.result;
                    if (!db.objectStoreNames.contains(IDB_STORE)) {
                        db.createObjectStore(IDB_STORE, { keyPath: 'name' });
                    }
                };
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            } catch (err) {
                reject(err);
            }
        });
        return dbPromise;
    };
    return {
        async getAll() {
            const db = await getDb();
            return await new Promise((resolve) => {
                try {
                    const tx = db.transaction(IDB_STORE, 'readonly');
                    const req = tx.objectStore(IDB_STORE).getAll();
                    req.onsuccess = () => resolve(req.result || []);
                    req.onerror = () => resolve([]);
                } catch {
                    resolve([]);
                }
            });
        },
        async put(rec) {
            const db = await getDb();
            return await new Promise((resolve) => {
                try {
                    const tx = db.transaction(IDB_STORE, 'readwrite');
                    tx.objectStore(IDB_STORE).put(rec);
                    tx.oncomplete = () => resolve(true);
                    tx.onerror = () => resolve(false);
                } catch {
                    resolve(false);
                }
            });
        },
        async del(name) {
            const db = await getDb();
            return await new Promise((resolve) => {
                try {
                    const tx = db.transaction(IDB_STORE, 'readwrite');
                    tx.objectStore(IDB_STORE).delete(name);
                    tx.oncomplete = () => resolve(true);
                    tx.onerror = () => resolve(false);
                } catch {
                    resolve(false);
                }
            });
        },
    };
}

/** @type {Record<string, any> | null} */
let singletonMirror = null;

export function installV9PresetMirror() {
    if (singletonMirror) return singletonMirror;
    const idb = openIdbBackend();
    const store = createPresetMirrorStore({ idbBackend: idb });
    let eventSourceAttached = false;
    /**
     * @param {any} eventSource
     * @param {Record<string, any>} eventTypes
     * @returns {boolean}
     */
    const attachEventSource = (eventSource, eventTypes) => {
        if (eventSourceAttached || !eventSource || typeof eventSource.on !== 'function' || !eventTypes) return false;
        const evNames = [eventTypes.OAI_PRESET_SAVED, eventTypes.OAI_PRESET_CHANGED_AFTER].filter(Boolean);
        if (evNames.length === 0) return false;
        eventSourceAttached = true;
        for (const ev of evNames) {
            try {
                eventSource.on(ev, (payload) => {
                    const name = typeof payload === 'string' ? payload : (payload?.name || payload?.presetName || '');
                    if (name) store.invalidate(name);
                });
            } catch {}
        }
        return true;
    };

    singletonMirror = {
        getSync: (name) => store.getSync(name),
        put: (name, etag, data, opts) => store.put(name, etag, data, opts),
        invalidate: (name, opts) => store.invalidate(name, opts),
        getStats: () => store.getStats(),
        attachEventSource,
        /**
         * @param {(() => Record<string, string>) | null} [getHeadersFn]
         * @returns {Promise<number>}
         */
        async warmFromServer(getHeadersFn) {
            try {
                const ctx = globalThis.SillyTavern?.getContext?.();
                if (ctx?.eventSource && ctx?.eventTypes) attachEventSource(ctx.eventSource, ctx.eventTypes);
            } catch {}
            if (globalThis.__ST_V9_DISABLE_PRESET_MIRROR__ === true) return 0;
            try {
                const headers = typeof getHeadersFn === 'function' ? getHeadersFn() : {};
                /** @type {RequestInit} */
                const reqInit = {
                    method: 'POST',
                    headers: { ...headers, 'Content-Type': 'application/json' },
                    body: '{}',
                };
                const res = await fetchPluginFirst(
                    '/api/plugins/st-lagfix-server/presets-etags',
                    '/api/presets/st-v9-etags',
                    reqInit,
                );
                if (!res || !res.ok) return 0;
                const payload = await res.json();
                if (!payload?.ok || !payload.etags) return 0;
                return await store.syncWithEtags(payload.etags);
            } catch {
                return 0;
            }
        },
    };
    if (typeof globalThis !== 'undefined') {
        globalThis.__ST_V9_PRESET_MIRROR__ = singletonMirror;
    }
    return singletonMirror;
}

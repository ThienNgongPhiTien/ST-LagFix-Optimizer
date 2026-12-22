import { fetchPluginFirst } from './st-v10-plugin-client.js';

const IDB_NAME = 'st_v9_preset_mirror_v1';
const IDB_STORE = 'presets';

function clonePresetData(data) {
    if (!data || typeof data !== 'object') return data;
    try {
        if (typeof structuredClone === 'function') return structuredClone(data);
        return JSON.parse(JSON.stringify(data));
    } catch {
        return data;
    }
}

export function createPresetMirrorStore({ maxEntries = 24, idbBackend = null } = {}) {
    const ramMap = new Map();
    const etagIndex = new Map();
    const stats = {
        ramHits: 0,
        idbWarms: 0,
        misses: 0,
        puts: 0,
        invalidations: 0,
        etagSyncRuns: 0,
    };

    const touch = (name, entry) => {
        if (ramMap.has(name)) ramMap.delete(name);
        while (ramMap.size >= maxEntries && ramMap.size > 0) {
            ramMap.delete(ramMap.keys().next().value);
        }
        ramMap.set(name, entry);
    };

    return {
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
        put(name, etag, data, { fromIdb = false } = {}) {
            if (!name || !data || typeof data !== 'object') return false;
            const normTag = String(etag || etagIndex.get(name) || '');
            const cloned = clonePresetData(data);
            touch(name, { etag: normTag, data: cloned });
            if (normTag) etagIndex.set(name, normTag);
            if (fromIdb) stats.idbWarms++;
            else stats.puts++;
            if (!fromIdb && idbBackend && typeof idbBackend.put === 'function') {
                Promise.resolve(idbBackend.put({ name, etag: normTag, data: cloned, ts: Date.now() })).catch(() => {});
            }
            return true;
        },
        invalidate(name) {
            if (!name) return false;
            ramMap.delete(name);
            etagIndex.delete(name);
            stats.invalidations++;
            if (idbBackend && typeof idbBackend.del === 'function') {
                Promise.resolve(idbBackend.del(name)).catch(() => {});
            }
            return true;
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
                for (let i = 0; i < records.length && ramMap.size < maxEntries; i++) {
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
        getStats: () => ({ ...stats, ramSize: ramMap.size, knownEtags: etagIndex.size }),
    };
}

function openIdbBackend() {
    if (typeof indexedDB === 'undefined') return null;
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

let singletonMirror = null;

export function installV9PresetMirror() {
    if (singletonMirror) return singletonMirror;
    const idb = openIdbBackend();
    const store = createPresetMirrorStore({ maxEntries: 24, idbBackend: idb });
    let eventSourceAttached = false;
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
        put: (name, etag, data) => store.put(name, etag, data),
        invalidate: (name) => store.invalidate(name),
        getStats: () => store.getStats(),
        attachEventSource,
        async warmFromServer(getHeadersFn) {
            try {
                const ctx = globalThis.SillyTavern?.getContext?.();
                if (ctx?.eventSource && ctx?.eventTypes) attachEventSource(ctx.eventSource, ctx.eventTypes);
            } catch {}
            if (globalThis.__ST_V9_DISABLE_PRESET_MIRROR__ === true) return 0;
            try {
                const headers = typeof getHeadersFn === 'function' ? getHeadersFn() : {};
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

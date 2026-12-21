import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import { fileURLToPath } from 'node:url';

export const info = {
    id: 'st-lagfix-server',
    name: 'ST-LagFix v10 Server Engine',
    description: 'Zero-core-edit server sidecars, telemetry bridge & static/worldinfo/CDN acceleration',
};

const TELEMETRY_MAX = 60;
const AUTO_BASELINE_MAX_BOOT_MS = 30000;
const WI_INDEX_CACHE_MAX = 8;
let _atomicSeq = 0;

const NUMERIC_FIELDS = [
    'bootMs',
    'appReadyMs',
    'avgFps',
    'p95FrameMs',
    'maxLongTaskMs',
    'domNodes',
    'jsHeapMB',
    'avgSaveMs',
    'cdnHits',
    'cdnDedups',
    'abortedSwitches',
    'blockedDupSaves',
];

function toNonNegFinite(rawVal) {
    if (rawVal === null || rawVal === undefined || rawVal === '' || typeof rawVal === 'boolean') return null;
    const val = Number(rawVal);
    return Number.isFinite(val) && val >= 0 ? val : null;
}

export function sanitizeTelemetrySnapshot(raw = {}) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const tsVal = toNonNegFinite(src.timestamp);
    const rawSurface = typeof src.surface === 'string' ? src.surface.trim().toLowerCase() : '';
    const out = {
        timestamp: tsVal !== null && tsVal > 0 ? Math.round(tsVal) : Date.now(),
        surface: rawSurface === 'chat' || rawSurface === 'home' ? rawSurface : '',
        toolVersion: typeof src.toolVersion === 'string'
            ? src.toolVersion.replace(/[^0-9a-zA-Z._-]/g, '').slice(0, 24)
            : '',
        stVersion: typeof src.stVersion === 'string'
            ? src.stVersion.replace(/[^0-9a-zA-Z._-]/g, '').slice(0, 24)
            : '',
    };
    for (const key of NUMERIC_FIELDS) {
        const val = toNonNegFinite(src[key]);
        if (val !== null) {
            out[key] = (key === 'avgFps' || key === 'p95FrameMs' || key === 'jsHeapMB' || key === 'avgSaveMs')
                ? +val.toFixed(1)
                : Math.round(val);
        } else {
            out[key] = null;
        }
    }
    return out;
}

async function importOptionalSidecar(relFromPluginsDir) {
    try {
        return await import(new URL(relFromPluginsDir, import.meta.url).href);
    } catch {
        return null;
    }
}

async function ensureBodyParsed(req) {
    if (req.body && typeof req.body === 'object') return req.body;
    if (typeof req.on !== 'function') return {};
    return await new Promise((resolve) => {
        const chunks = [];
        let size = 0;
        let settled = false;
        const done = (val) => {
            if (!settled) {
                settled = true;
                resolve(val);
            }
        };
        req.on('data', (c) => {
            size += c.length;
            if (size > 512 * 1024) {
                done({});
                return;
            }
            chunks.push(c);
        });
        req.on('end', () => {
            try {
                const raw = Buffer.concat(chunks).toString('utf8').trim();
                done(raw ? JSON.parse(raw) : {});
            } catch {
                done({});
            }
        });
        req.on('error', () => done({}));
    });
}

function readJsonSafe(filePath, fallback) {
    try {
        if (!fs.existsSync(filePath)) return fallback;
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
        return fallback;
    }
}

function writeJsonAtomic(filePath, doc) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.${++_atomicSeq}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
}

function collectFallbackManifests(publicRoot, userExtDir = null) {
    const extRoot = path.join(publicRoot, 'scripts', 'extensions');
    const globalExtDir = path.join(extRoot, 'third-party');
    const manifests = Object.create(null);
    const extensions = [];
    const seenThirdParty = new Set();

    if (fs.existsSync(extRoot)) {
        for (const e of fs.readdirSync(extRoot, { withFileTypes: true })) {
            if (!e.isDirectory() || e.name === 'third-party') continue;
            const parsed = readJsonSafe(path.join(extRoot, e.name, 'manifest.json'), null);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
            extensions.push({ type: 'system', name: e.name });
            manifests[e.name] = parsed;
        }
    }

    if (userExtDir && fs.existsSync(userExtDir)) {
        for (const e of fs.readdirSync(userExtDir, { withFileTypes: true })) {
            if (!e.isDirectory()) continue;
            const parsed = readJsonSafe(path.join(userExtDir, e.name, 'manifest.json'), null);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
            const key = `third-party/${e.name}`;
            seenThirdParty.add(key);
            extensions.push({ type: 'local', name: key });
            manifests[key] = parsed;
        }
    }

    if (fs.existsSync(globalExtDir)) {
        for (const e of fs.readdirSync(globalExtDir, { withFileTypes: true })) {
            if (!e.isDirectory()) continue;
            const key = `third-party/${e.name}`;
            if (seenThirdParty.has(key)) continue;
            const parsed = readJsonSafe(path.join(globalExtDir, e.name, 'manifest.json'), null);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
            extensions.push({ type: 'global', name: key });
            manifests[key] = parsed;
        }
    }

    return { extensions, manifests };
}

function resolveDefaultServerDir() {
    try {
        return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    } catch {
        return process.cwd();
    }
}

function resolveTelemetryPath(serverDirectory, deps = {}) {
    if (deps.telemetryPath) return path.resolve(deps.telemetryPath);
    const baseData = deps.dataRoot || globalThis.DATA_ROOT || path.join(serverDirectory, 'data');
    return path.join(path.resolve(baseData), '_cache', 'st-v10-telemetry.json');
}

/**
 * Initializes the zero-core-edit SillyTavern server plugin routes under /api/plugins/st-lagfix-server.
 */
export async function init(router, deps = {}) {
    if (!router || typeof router.get !== 'function' || typeof router.post !== 'function') {
        return false;
    }

    const serverDirectory = path.resolve(deps.serverDirectory || resolveDefaultServerDir());
    const publicRoot = path.resolve(deps.publicRoot || path.join(serverDirectory, 'public'));
    const telemetryPath = resolveTelemetryPath(serverDirectory, deps);

    const bootEngine = deps.bootEngine || await importOptionalSidecar('../../src/st-v8-boot-engine.js');
    const httpEngine = deps.httpEngine || await importOptionalSidecar('../../src/st-v8-http-engine.js');
    const cdnCacheMod = deps.cdnCacheMod || await importOptionalSidecar('../../src/st-v9-cdn-cache.js');
    const wiPagerMod = deps.wiPagerMod || await importOptionalSidecar('../../src/st-v9-wi-pager.js');
    const sqliteMod = deps.sqliteMod || await importOptionalSidecar('../../src/st-sqlite-store.js');
    const sqliteStore = deps.sqliteStore || sqliteMod?.stSqliteStore || null;

    const getServerRamBounds = () => {
        const isAndroid = process.platform === 'android';
        const totalRamGB = Math.max(1, Math.round(os.totalmem() / 1073741824));
        const freeRamGB = +(os.freemem() / 1073741824).toFixed(1);
        const minMB = isAndroid ? 512 : 1024;
        let recMB = 4096;
        let maxSafeMB = 8192;
        if (isAndroid) {
            maxSafeMB = Math.max(512, Math.min(2048, Math.floor((totalRamGB * 1024 * 0.35) / 128) * 128));
            recMB = totalRamGB < 6 ? 512 : (totalRamGB < 8 ? 768 : (totalRamGB < 11 ? 1024 : 1536));
        } else if (totalRamGB < 8) {
            recMB = 1536; maxSafeMB = 2048;
        } else if (totalRamGB < 12) {
            recMB = 2048; maxSafeMB = 3584;
        } else if (totalRamGB < 24) {
            recMB = 4096; maxSafeMB = 8192;
        } else if (totalRamGB < 48) {
            recMB = 6144; maxSafeMB = 16384;
        } else {
            recMB = 8192; maxSafeMB = 24576;
        }
        recMB = Math.min(maxSafeMB, Math.max(minMB, recMB));
        return { isAndroid, totalRamGB, freeRamGB, minMB, recMB, maxSafeMB };
    };

    const getServerCachePolicy = (isAndroid = false) => (isAndroid ? {
        isAndroid: true,
        ratios: { chats: 0.12, worldinfo: 0.06, thumbnails: 0.03, presets: 0.04, tokenizers: 4 },
        minCaps: { chatsMB: 16, worldinfoBooks: 30, thumbnailsMB: 12, presetsMB: 16, tokenizersMax: 3000 },
        maxCaps: { chatsMB: 256, worldinfoBooks: 300, thumbnailsMB: 96, presetsMB: 128, tokenizersMax: 20000 },
        autoMaxCaps: { chatsMB: 256, worldinfoBooks: 200, thumbnailsMB: 64, presetsMB: 96, tokenizersMax: 16000 },
        steps: { chatsMB: 16, worldinfoBooks: 10, thumbnailsMB: 8, presetsMB: 16, tokenizersMax: 1000 },
        chatsBudgetRatio: 0.35,
        chatsBudgetMinMB: 32,
        customHeadroomDivisor: 0.55,
    } : {
        isAndroid: false,
        ratios: { chats: 0.25, worldinfo: 0.08, thumbnails: 0.04, presets: 0.06, tokenizers: 6 },
        minCaps: { chatsMB: 64, worldinfoBooks: 60, thumbnailsMB: 16, presetsMB: 32, tokenizersMax: 4000 },
        maxCaps: { chatsMB: 4096, worldinfoBooks: 1500, thumbnailsMB: 512, presetsMB: 1024, tokenizersMax: 100000 },
        autoMaxCaps: { chatsMB: 4096, worldinfoBooks: 1500, thumbnailsMB: 512, presetsMB: 1024, tokenizersMax: 100000 },
        steps: { chatsMB: 64, worldinfoBooks: 10, thumbnailsMB: 8, presetsMB: 16, tokenizersMax: 2000 },
        chatsBudgetRatio: 0.65,
        chatsBudgetMinMB: 128,
        customHeadroomDivisor: 0.72,
    });

    const loadSavedRamCfg = () => {
        if (globalThis.__ST_SERVER_RAM_CFG__ !== undefined) return globalThis.__ST_SERVER_RAM_CFG__;
        try {
            const p = path.join(serverDirectory, 'st-server-ram.json');
            globalThis.__ST_SERVER_RAM_CFG__ = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
        } catch {
            globalThis.__ST_SERVER_RAM_CFG__ = null;
        }
        return globalThis.__ST_SERVER_RAM_CFG__;
    };

    const buildServerRamPayload = () => {
        const mem = process.memoryUsage();
        const isBun = typeof process.versions?.bun === 'string';
        const serverRuntime = isBun ? `Bun v${process.versions.bun}` : `Node ${process.version}`;
        const bounds = getServerRamBounds();
        const envBudget = Number(process.env.ST_SERVER_RAM_BUDGET_MB);
        let heapLimitMB = bounds.recMB;
        if (!isBun) {
            try {
                const hs = v8.getHeapStatistics();
                if (hs?.heap_size_limit > 0) heapLimitMB = Math.round(hs.heap_size_limit / 1048576);
            } catch {}
        }
        const startupCeilingMB = (Number.isFinite(envBudget) && envBudget > 0) ? Math.round(envBudget) : heapLimitMB;
        const saved = loadSavedRamCfg();
        const bus = (globalThis.__ST_SERVER_RAM_BUS__ ||= { caches: {} });
        const budgetMB = (Number.isFinite(bus.budgetMB) && bus.budgetMB > 0) ? bus.budgetMB : startupCeilingMB;
        const cacheMode = bus.mode || (saved?.mode === 'custom' ? 'custom' : 'auto');
        const caches = {};
        if (bus && bus.caches) {
            for (const [k, ctrl] of Object.entries(bus.caches)) {
                try { if (typeof ctrl?.getStats === 'function') caches[k] = ctrl.getStats(); } catch {}
            }
        }
        return {
            host_ram_gb: bounds.totalRamGB,
            host_free_gb: bounds.freeRamGB,
            server_is_android: bounds.isAndroid,
            server_runtime: serverRuntime,
            server_rss_mb: Math.round(mem.rss / 1048576),
            server_heap_mb: Math.round(mem.heapUsed / 1048576),
            server_heap_limit_mb: isBun ? startupCeilingMB : heapLimitMB,
            server_startup_ceiling_mb: startupCeilingMB,
            server_budget_mb: budgetMB,
            server_min_mb: bounds.minMB,
            server_rec_mb: bounds.recMB,
            server_max_safe_mb: bounds.maxSafeMB,
            cache_mode: cacheMode,
            cache_policy: getServerCachePolicy(bounds.isAndroid),
            caches,
            sqlite: bus.sqlite?.getStats?.() || sqliteStore?.getStats?.() || null,
        };
    };

    let cdnStore = null;
    if (cdnCacheMod && typeof cdnCacheMod.createCdnCacheStore === 'function') {
        const cacheDir = path.join(path.dirname(telemetryPath), 'v9_cdn');
        cdnStore = cdnCacheMod.createCdnCacheStore({ cacheDir });
    }

    const wiBookCache = new Map();
    const getCachedWorldBook = (fp) => {
        const st = fs.statSync(fp);
        const cached = wiBookCache.get(fp);
        if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
            wiBookCache.delete(fp);
            wiBookCache.set(fp, cached);
            return cached;
        }
        const rawText = fs.readFileSync(fp, 'utf8');
        const book = JSON.parse(rawText);
        if (!book || typeof book !== 'object' || Array.isArray(book)) {
            throw new Error('Corrupt or non-object world info JSON');
        }
        const index = (wiPagerMod && typeof wiPagerMod.buildBookIndex === 'function')
            ? wiPagerMod.buildBookIndex(book)
            : null;
        const entry = { mtimeMs: st.mtimeMs, size: st.size, book, index };
        if (wiBookCache.size >= WI_INDEX_CACHE_MAX) {
            wiBookCache.delete(wiBookCache.keys().next().value);
        }
        wiBookCache.set(fp, entry);
        return entry;
    };

    router.get('/health', (_req, res) => {
        const ramBudgetMB = Number(process.env.ST_SERVER_RAM_BUDGET_MB) || null;
        return res.json({
            ok: true,
            plugin: info.id,
            version: '11.7.4',
            node: process.version,
            uptimeSec: Math.round(process.uptime()),
            ramBudgetMB,
            preloadCacheEnabled: Boolean(globalThis.__ST_V10_PRELOAD_CACHE__?.enabled || process.env.NODE_COMPILE_CACHE),
            routes: [
                '/health',
                '/extensions-bundle',
                '/asset-manifest',
                '/ext-cache',
                '/wi-page',
                '/wi-keys',
                '/presets-etags',
                '/quick-replies-list',
                '/worldinfo-names',
                '/host-ram',
                '/server-ram-clear',
                '/sqlite-clear',
                '/sqlite-fts',
                '/sqlite-vault-list',
                '/sqlite-vault-restore',
                '/telemetry',
            ],
        });
    });

    router.get('/extensions-bundle', (req, res) => {
        try {
            const extRoot = path.join(publicRoot, 'scripts', 'extensions');
            const userExtDir = req.user?.directories?.extensions || deps.userExtDir || null;
            const globalExtDir = path.join(extRoot, 'third-party');
            if (bootEngine && typeof bootEngine.collectExtensionManifests === 'function') {
                const data = bootEngine.collectExtensionManifests({
                    builtInDir: extRoot,
                    userExtDir,
                    globalExtDir,
                });
                return res.json({ ok: true, ...data });
            }
            return res.json({ ok: true, ...collectFallbackManifests(publicRoot, userExtDir) });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'Bundle failed' });
        }
    });

    const assetManifestHandler = (httpEngine && typeof httpEngine.createAssetManifestHandler === 'function')
        ? httpEngine.createAssetManifestHandler(publicRoot)
        : (_req, res) => {
            try {
                if (httpEngine && typeof httpEngine.buildAssetManifest === 'function') {
                    res.setHeader?.('Cache-Control', 'no-cache');
                    return res.json({ ok: true, ...httpEngine.buildAssetManifest(publicRoot) });
                }
                return res.json({ ok: true, versionHash: '', count: 0, files: {} });
            } catch (err) {
                return res.status(500).json({ ok: false, error: err?.message || 'Asset manifest failed' });
            }
        };
    router.get('/asset-manifest', assetManifestHandler);

    const handleCdnRequest = (cdnStore && cdnCacheMod && typeof cdnCacheMod.createCdnCacheRequestHandler === 'function')
        ? cdnCacheMod.createCdnCacheRequestHandler(cdnStore, {
            cacheHeader: 'X-ST-V10-Plugin-Cache',
            parseBody: ensureBodyParsed,
        })
        : async (req, res) => {
            if (!cdnStore) {
                return res.status(404).json({ ok: false, error: 'CDN cache module unavailable' });
            }
            try {
                let rawUrl = String(req.query?.url || '');
                if (!rawUrl && req.method === 'POST') {
                    const body = await ensureBodyParsed(req);
                    rawUrl = String(body?.url || '');
                }
                const out = await cdnStore.getOrFetch(rawUrl);
                if (!out.ok) {
                    return res.status(out.status || 400).json({ error: out.error });
                }
                res.setHeader?.('Content-Type', out.contentType);
                res.setHeader?.('Cache-Control', 'public, max-age=86400');
                res.setHeader?.('X-ST-V10-Plugin-Cache', out.source);
                return res.status(200).end(out.buf);
            } catch (err) {
                return res.status(502).json({ error: err?.message || 'CDN proxy error' });
            }
        };

    router.get('/ext-cache', handleCdnRequest);
    router.post('/ext-cache', handleCdnRequest);

    router.post('/wi-page', async (req, res) => {
        try {
            if (!wiPagerMod || typeof wiPagerMod.queryWorldInfoPage !== 'function') {
                return res.status(404).json({ ok: false, error: 'World info pager module unavailable' });
            }
            const body = await ensureBodyParsed(req);
            const name = String(body?.name || '').trim();
            const worldsDir = deps.worldsDir || req.user?.directories?.worlds;
            if (!name || !worldsDir || name.includes('..') || /[\\/]/.test(name)) {
                return res.status(400).json({ ok: false, error: 'Invalid world info book name or directory' });
            }
            const fp = path.join(worldsDir, `${name}.json`);
            if (!fs.existsSync(fp)) {
                return res.status(404).json({ ok: false, error: 'World file not found' });
            }
            const cached = getCachedWorldBook(fp);
            const paged = cached.index
                ? wiPagerMod.queryWorldInfoPage(null, body, cached.index)
                : wiPagerMod.queryWorldInfoPage(cached.book, body);
            const keyCount = cached.index?.sortedKeys?.length ?? paged?.keyCount ?? 0;
            return res.json({
                ok: true,
                name,
                mtimeMs: cached.mtimeMs,
                keyCount,
                ...paged,
            });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'World info page failed' });
        }
    });

    router.post('/wi-keys', async (req, res) => {
        try {
            if (!wiPagerMod || typeof wiPagerMod.queryWorldInfoKeys !== 'function') {
                return res.status(404).json({ ok: false, error: 'World info pager module unavailable' });
            }
            const body = await ensureBodyParsed(req);
            const name = String(body?.name || '').trim();
            const worldsDir = deps.worldsDir || req.user?.directories?.worlds;
            if (!name || !worldsDir || name.includes('..') || /[\\/]/.test(name)) {
                return res.status(400).json({ ok: false, error: 'Invalid world info book name or directory' });
            }
            const fp = path.join(worldsDir, `${name}.json`);
            if (!fs.existsSync(fp)) {
                return res.status(404).json({ ok: false, error: 'World file not found' });
            }
            const cached = getCachedWorldBook(fp);
            const keysRes = cached.index
                ? wiPagerMod.queryWorldInfoKeys(null, body, cached.index)
                : wiPagerMod.queryWorldInfoKeys(cached.book, body);
            return res.json({ ok: true, name, ...keysRes });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'World info keys failed' });
        }
    });

    router.post('/presets-etags', (req, res) => {
        try {
            const oaiDir = deps.openAiSettingsDir || req.user?.directories?.openAI_Settings;
            if (!oaiDir || !fs.existsSync(oaiDir)) return res.json({ ok: true, etags: {} });
            const etags = {};
            for (const e of fs.readdirSync(oaiDir, { withFileTypes: true })) {
                if (!e.isFile() || !e.name.toLowerCase().endsWith('.json')) continue;
                try {
                    const st = fs.statSync(path.join(oaiDir, e.name));
                    etags[path.parse(e.name).name] = `${st.size}-${Math.trunc(st.mtimeMs)}`;
                } catch {}
            }
            return res.json({ ok: true, etags });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'ETag scan failed' });
        }
    });

    router.post('/quick-replies-list', (req, res) => {
        try {
            const dir = deps.quickRepliesDir || req.user?.directories?.quickreplies;
            if (!dir || !fs.existsSync(dir)) return res.json({ quickReplyPresets: [] });
            const files = fs
                .readdirSync(dir)
                .filter((x) => path.parse(x).ext === '.json')
                .sort();
            const quickReplyPresets = [];
            for (const item of files) {
                try {
                    quickReplyPresets.push(JSON.parse(fs.readFileSync(path.join(dir, item), 'utf8')));
                } catch {
                    // skip invalid files
                }
            }
            return res.json({ quickReplyPresets });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'Quick reply list failed' });
        }
    });

    router.post('/worldinfo-names', (req, res) => {
        try {
            const dir = deps.worldsDir || req.user?.directories?.worlds;
            if (!dir || !fs.existsSync(dir)) return res.json({ world_names: [] });
            const worldFiles = fs
                .readdirSync(dir)
                .filter((file) => path.extname(file).toLowerCase() === '.json')
                .sort((a, b) => a.localeCompare(b));
            const world_names = worldFiles.map((item) => path.parse(item).name);
            return res.json({ world_names });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'World info names failed' });
        }
    });

    router.get('/host-ram', (_req, res) => {
        return res.json(buildServerRamPayload());
    });

    router.post('/server-ram-clear', (_req, res) => {
        const bus = globalThis.__ST_SERVER_RAM_BUS__;
        if (bus && bus.caches) {
            for (const ctrl of Object.values(bus.caches)) {
                try { if (typeof ctrl?.clear === 'function') ctrl.clear(); } catch {}
            }
        }
        return res.json({ ok: true, ...buildServerRamPayload() });
    });

    router.post('/sqlite-clear', (_req, res) => {
        const bus = globalThis.__ST_SERVER_RAM_BUS__;
        try { (bus?.sqlite || sqliteStore)?.clear?.(); } catch {}
        return res.json({ ok: true, ...buildServerRamPayload() });
    });

    router.post('/sqlite-fts', async (req, res) => {
        const body = await ensureBodyParsed(req);
        const mode = String(body?.mode || 'auto');
        const bus = globalThis.__ST_SERVER_RAM_BUS__;
        try { (bus?.sqlite || sqliteStore)?.setFts5Mode?.(mode); } catch {}
        return res.json({ ok: true, ...buildServerRamPayload() });
    });

    router.post('/sqlite-vault-list', async (req, res) => {
        if (!sqliteStore || typeof sqliteStore.listVaultSnapshots !== 'function') {
            return res.status(404).json({ ok: false, error: 'SQLite vault unavailable', snapshots: [] });
        }
        try {
            const body = await ensureBodyParsed(req);
            const limit = Number(body?.limit) || 30;
            return res.json({ ok: true, snapshots: sqliteStore.listVaultSnapshots(limit), vault: sqliteStore.getStats?.()?.vault });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'Vault list failed', snapshots: [] });
        }
    });

    router.post('/sqlite-vault-restore', async (req, res) => {
        if (!sqliteStore || typeof sqliteStore.restoreVaultSnapshotToBackupDir !== 'function') {
            return res.status(404).json({ ok: false, error: 'SQLite vault unavailable' });
        }
        try {
            const body = await ensureBodyParsed(req);
            const id = Number(body?.id);
            if (!Number.isFinite(id) || id <= 0) {
                return res.status(400).json({ ok: false, error: 'ID mốc backup không hợp lệ.' });
            }
            const backupsDir = deps.backupsDir || req.user?.directories?.backups;
            const out = sqliteStore.restoreVaultSnapshotToBackupDir(id, backupsDir);
            return res.status(out.ok ? 200 : 400).json(out);
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'Vault restore failed' });
        }
    });

    router.post('/telemetry', async (req, res) => {
        try {
            const body = await ensureBodyParsed(req);
            const snap = sanitizeTelemetrySnapshot(body);
            const doc = readJsonSafe(telemetryPath, { version: 1, baseline: null, history: [] });
            const history = Array.isArray(doc?.history) ? doc.history.map(sanitizeTelemetrySnapshot) : [];
            const isCleanBaseline = snap.bootMs === null || snap.bootMs <= AUTO_BASELINE_MAX_BOOT_MS;
            const baseline = doc?.baseline && typeof doc.baseline === 'object'
                ? sanitizeTelemetrySnapshot(doc.baseline)
                : (isCleanBaseline ? snap : null);
            history.push(snap);
            const trimmed = history.slice(-TELEMETRY_MAX);
            writeJsonAtomic(telemetryPath, { version: 1, baseline, history: trimmed });
            return res.json({ ok: true, count: trimmed.length, latest: snap });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'Telemetry write failed' });
        }
    });

    router.get('/telemetry', (_req, res) => {
        const doc = readJsonSafe(telemetryPath, { version: 1, baseline: null, history: [] });
        const history = Array.isArray(doc?.history) ? doc.history.map(sanitizeTelemetrySnapshot) : [];
        const baseline = doc?.baseline && typeof doc.baseline === 'object' ? sanitizeTelemetrySnapshot(doc.baseline) : null;
        return res.json({ ok: true, count: history.length, version: 1, baseline, history });
    });

    return true;
}

export async function exit() {
    return true;
}

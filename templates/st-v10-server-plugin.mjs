// @ts-check
import fs from 'node:fs';
import path from 'node:path';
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

const TOKENIZER_ASSET_MAP = new Map([
    ['tiktoken_bg.wasm', { rel: ['node_modules', 'tiktoken', 'lite', 'tiktoken_bg.wasm'], contentType: 'application/wasm' }],
    ['tiktoken_bg.js', { rel: ['node_modules', 'tiktoken', 'lite', 'tiktoken_bg.js'], contentType: 'application/javascript; charset=utf-8' }],
    ['cl100k_base.json', { rel: ['node_modules', 'tiktoken', 'encoders', 'cl100k_base.json'], contentType: 'application/json; charset=utf-8' }],
    ['o200k_base.json', { rel: ['node_modules', 'tiktoken', 'encoders', 'o200k_base.json'], contentType: 'application/json; charset=utf-8' }],
    ['p50k_base.json', { rel: ['node_modules', 'tiktoken', 'encoders', 'p50k_base.json'], contentType: 'application/json; charset=utf-8' }],
    ['p50k_edit.json', { rel: ['node_modules', 'tiktoken', 'encoders', 'p50k_edit.json'], contentType: 'application/json; charset=utf-8' }],
    ['r50k_base.json', { rel: ['node_modules', 'tiktoken', 'encoders', 'r50k_base.json'], contentType: 'application/json; charset=utf-8' }],
    ['gpt2.json', { rel: ['node_modules', 'tiktoken', 'encoders', 'gpt2.json'], contentType: 'application/json; charset=utf-8' }],
    ['model_to_encoding.json', { rel: ['node_modules', 'tiktoken', 'model_to_encoding.json'], contentType: 'application/json; charset=utf-8' }],
    ['web-tokenizers.js', { rel: ['node_modules', '@agnai', 'web-tokenizers', 'lib', 'index.js'], contentType: 'application/javascript; charset=utf-8' }],
    ['claude.json', { rel: ['src', 'tokenizers', 'claude.json'], contentType: 'application/json; charset=utf-8' }],
    ['llama3.json', { rel: ['src', 'tokenizers', 'llama3.json'], contentType: 'application/json; charset=utf-8' }],
    ['gemma.model', { rel: ['src', 'tokenizers', 'gemma.model'], contentType: 'application/octet-stream' }],
    ['llama.model', { rel: ['src', 'tokenizers', 'llama.model'], contentType: 'application/octet-stream' }],
    ['mistral.model', { rel: ['src', 'tokenizers', 'mistral.model'], contentType: 'application/octet-stream' }],
    ['yi.model', { rel: ['src', 'tokenizers', 'yi.model'], contentType: 'application/octet-stream' }],
    ['jamba.model', { rel: ['src', 'tokenizers', 'jamba.model'], contentType: 'application/octet-stream' }],
    ['nerdstash.model', { rel: ['src', 'tokenizers', 'nerdstash.model'], contentType: 'application/octet-stream' }],
    ['nerdstash_v2.model', { rel: ['src', 'tokenizers', 'nerdstash_v2.model'], contentType: 'application/octet-stream' }],
    ['deepseek.json', { cacheFile: 'deepseek.json', fromDataCache: true, contentType: 'application/json; charset=utf-8' }],
    ['qwen2.json', { cacheFile: 'qwen2.json', fromDataCache: true, contentType: 'application/json; charset=utf-8' }],
    ['command-r.json', { cacheFile: 'command-r.json', fromDataCache: true, contentType: 'application/json; charset=utf-8' }],
    ['command-a.json', { cacheFile: 'command-a.json', fromDataCache: true, contentType: 'application/json; charset=utf-8' }],
    ['nemo.json', { cacheFile: 'nemo.json', fromDataCache: true, contentType: 'application/json; charset=utf-8' }],
]);

/**
 * @param {string} serverDirectory
 * @param {string | null} [explicitDataRoot]
 * @returns {string}
 */
function resolveStDataCacheDir(serverDirectory, explicitDataRoot = null) {
    if (explicitDataRoot) {
        return path.resolve(explicitDataRoot, '_cache');
    }
    if (typeof globalThis.DATA_ROOT === 'string' && globalThis.DATA_ROOT.trim()) {
        return path.resolve(serverDirectory, globalThis.DATA_ROOT.trim(), '_cache');
    }
    let dataRoot = './data';
    try {
        const cfgPath = path.join(serverDirectory, 'config.yaml');
        if (fs.existsSync(cfgPath)) {
            const raw = fs.readFileSync(cfgPath, 'utf8');
            const m = raw.match(/^dataRoot:\s*['"]?([^'"#\r\n]+)['"]?/m);
            if (m && m[1]?.trim()) dataRoot = m[1].trim();
        }
    } catch {}
    return path.resolve(serverDirectory, dataRoot, '_cache');
}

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

/**
 * @param {any} rawVal
 * @returns {number | null}
 */
function toNonNegFinite(rawVal) {
    if (rawVal === null || rawVal === undefined || rawVal === '' || typeof rawVal === 'boolean') return null;
    const val = Number(rawVal);
    return Number.isFinite(val) && val >= 0 ? val : null;
}

/**
 * @param {Record<string, any>} [raw]
 * @returns {Record<string, any>}
 */
export function sanitizeTelemetrySnapshot(raw = {}) {
    /** @type {Record<string, any>} */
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

/**
 * @param {string} relFromPluginsDir
 * @returns {Promise<any>}
 */
async function importOptionalSidecar(relFromPluginsDir) {
    try {
        return await import(new URL(relFromPluginsDir, import.meta.url).href);
    } catch {
        return null;
    }
}

/**
 * @param {any} req
 * @returns {Promise<Record<string, any>>}
 */
async function ensureBodyParsed(req) {
    if (req.body && typeof req.body === 'object') return req.body;
    if (typeof req.on !== 'function') return {};
    return await new Promise((resolve) => {
        /** @type {Buffer[]} */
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

/**
 * @param {string} filePath
 * @param {any} fallback
 * @returns {any}
 */
function readJsonSafe(filePath, fallback) {
    try {
        if (!fs.existsSync(filePath)) return fallback;
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
        return fallback;
    }
}

/**
 * @param {string} filePath
 * @param {any} doc
 */
function writeJsonAtomic(filePath, doc) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.${++_atomicSeq}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
}

/**
 * @param {string} publicRoot
 * @param {string | null} [userExtDir]
 * @returns {{ extensions: Array<{ type: string, name: string }>, manifests: Record<string, any> }}
 */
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

/**
 * @returns {string}
 */
function resolveDefaultServerDir() {
    try {
        return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    } catch {
        return process.cwd();
    }
}

/**
 * @param {string} serverDirectory
 * @param {Record<string, any>} [deps]
 * @returns {boolean}
 */
function resolveEnableUserAccounts(serverDirectory, deps = {}) {
    if (typeof deps.enableUserAccounts === 'boolean') return deps.enableUserAccounts;
    if (typeof globalThis.__ST_ENABLE_USER_ACCOUNTS__ === 'boolean') return globalThis.__ST_ENABLE_USER_ACCOUNTS__;
    try {
        const cfgPath = path.join(serverDirectory, 'config.yaml');
        if (fs.existsSync(cfgPath)) {
            const raw = fs.readFileSync(cfgPath, 'utf8');
            return /^enableUserAccounts:\s*true\b/m.test(raw);
        }
    } catch {}
    return false;
}

/**
 * @param {string} serverDirectory
 * @param {Record<string, any>} [deps]
 * @returns {string}
 */
function resolveTelemetryPath(serverDirectory, deps = {}) {
    if (deps.telemetryPath) return path.resolve(deps.telemetryPath);
    const baseData = deps.dataRoot || globalThis.DATA_ROOT || path.join(serverDirectory, 'data');
    return path.join(path.resolve(baseData), '_cache', 'st-v10-telemetry.json');
}

/**
 * Initializes the zero-core-edit SillyTavern server plugin routes under /api/plugins/st-lagfix-server.
 * @param {{ get: Function, post: Function }} router
 * @param {Record<string, any>} [deps]
 * @returns {Promise<boolean>}
 */
export async function init(router, deps = {}) {
    if (!router || typeof router.get !== 'function' || typeof router.post !== 'function') {
        return false;
    }

    const serverDirectory = path.resolve(deps.serverDirectory || resolveDefaultServerDir());
    const publicRoot = path.resolve(deps.publicRoot || path.join(serverDirectory, 'public'));
    const telemetryPath = resolveTelemetryPath(serverDirectory, deps);
    const isMultiUser = resolveEnableUserAccounts(serverDirectory, deps);
    const requireMultiUserAdmin = (req, res) => {
        if (!isMultiUser || req?.user?.profile?.admin === true) return true;
        res.status(403).json({ ok: false, error: 'Admin privileges required' });
        return false;
    };
    const requireMultiUserSession = (req, res) => {
        if (!isMultiUser || Boolean(req?.user?.profile?.handle)) return true;
        res.status(403).json({ ok: false, error: 'Authentication required' });
        return false;
    };

    const bootEngine = deps.bootEngine || await importOptionalSidecar('../../src/st-v8-boot-engine.js');
    const httpEngine = deps.httpEngine || await importOptionalSidecar('../../src/st-v8-http-engine.js');
    const cdnCacheMod = deps.cdnCacheMod || await importOptionalSidecar('../../src/st-v9-cdn-cache.js');
    const wiPagerMod = deps.wiPagerMod || await importOptionalSidecar('../../src/st-v9-wi-pager.js');
    const sqliteMod = deps.sqliteMod || await importOptionalSidecar('../../src/st-sqlite-store.js');
    const sqliteStore = deps.sqliteStore || sqliteMod?.stSqliteStore || null;
    const ramCoreMod = deps.ramCoreMod
        || await importOptionalSidecar('../../src/st-server-ram-core.js')
        || await importOptionalSidecar('./st-server-ram-core.js');

    const buildServerRamPayload = () => {
        if (ramCoreMod && typeof ramCoreMod.buildServerRamPayload === 'function') {
            return ramCoreMod.buildServerRamPayload({ stRoot: serverDirectory, sqliteStore });
        }
        return { ok: false, error: 'Server RAM core module unavailable' };
    };

    let cdnStore = null;
    if (cdnCacheMod && typeof cdnCacheMod.createCdnCacheStore === 'function') {
        const cacheDir = path.join(path.dirname(telemetryPath), 'v9_cdn');
        cdnStore = typeof cdnCacheMod.getSharedCdnCacheStore === 'function'
            ? cdnCacheMod.getSharedCdnCacheStore({ cacheDir })
            : cdnCacheMod.createCdnCacheStore({ cacheDir });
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
            version: '12.5.0',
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
                '/server-ram',
                '/server-ram-scan',
                '/server-ram-clear',
                '/sqlite-clear',
                '/sqlite-fts',
                '/sqlite-vault-list',
                '/sqlite-vault-restore',
                '/tokenizer-asset/:assetId',
                '/telemetry',
            ],
        });
    });

    router.get('/tokenizer-asset/:assetId', (req, res) => {
        const assetId = typeof req.params?.assetId === 'string' ? req.params.assetId : '';
        const spec = TOKENIZER_ASSET_MAP.get(assetId);
        if (!spec) {
            return res.status(404).json({ ok: false, error: 'Tokenizer asset not found' });
        }
        let absPath;
        let cacheControl;
        if (spec.fromDataCache) {
            const cacheDir = resolveStDataCacheDir(serverDirectory, deps.dataRoot || null);
            absPath = path.resolve(cacheDir, spec.cacheFile);
            const prefix = cacheDir.endsWith(path.sep) ? cacheDir : `${cacheDir}${path.sep}`;
            if (!absPath.startsWith(prefix)) {
                return res.status(404).json({ ok: false, error: 'Tokenizer asset not found' });
            }
            cacheControl = 'public, max-age=86400';
        } else {
            absPath = path.resolve(serverDirectory, ...(spec.rel || []));
            cacheControl = 'public, max-age=31536000, immutable';
        }
        if (!fs.existsSync(absPath)) {
            return res.status(404).json({ ok: false, error: 'Tokenizer asset unavailable on server' });
        }
        try {
            const buf = fs.readFileSync(absPath);
            res.setHeader?.('Content-Type', spec.contentType);
            res.setHeader?.('Cache-Control', cacheControl);
            res.setHeader?.('X-Content-Type-Options', 'nosniff');
            return res.status(200).end(buf);
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'Tokenizer asset read failed' });
        }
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
                const safeMime = typeof cdnCacheMod?.sanitizeProxyContentType === 'function'
                    ? cdnCacheMod.sanitizeProxyContentType(out.contentType)
                    : 'application/octet-stream';
                res.setHeader?.('Content-Type', safeMime);
                res.setHeader?.('X-Content-Type-Options', 'nosniff');
                res.setHeader?.('Content-Security-Policy', 'sandbox');
                res.setHeader?.('Cache-Control', 'public, max-age=86400');
                res.setHeader?.('X-ST-V10-Plugin-Cache', out.source);
                return res.status(200).end(out.buf);
            } catch (err) {
                return res.status(502).json({ error: err?.message || 'CDN proxy error' });
            }
        };

    const guardedCdnRequest = (req, res) => {
        if (!requireMultiUserSession(req, res)) return;
        return handleCdnRequest(req, res);
    };
    router.get('/ext-cache', guardedCdnRequest);
    router.post('/ext-cache', guardedCdnRequest);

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

    router.get('/host-ram', (req, res) => {
        if (!requireMultiUserSession(req, res)) return;
        return res.json(buildServerRamPayload());
    });

    router.post('/server-ram', async (req, res) => {
        if (!requireMultiUserAdmin(req, res)) return;
        if (!ramCoreMod || typeof ramCoreMod.applyServerRamUpdate !== 'function') {
            return res.status(404).json({ ok: false, error: 'Server RAM core module unavailable' });
        }
        try {
            const body = await ensureBodyParsed(req);
            const out = ramCoreMod.applyServerRamUpdate(body, { stRoot: serverDirectory, sqliteStore });
            return res.status(out.status).json(out.body);
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'Server RAM update failed' });
        }
    });

    router.post('/server-ram-scan', async (req, res) => {
        if (!requireMultiUserAdmin(req, res)) return;
        if (!ramCoreMod || typeof ramCoreMod.scanServerRamDirs !== 'function') {
            return res.status(404).json({ ok: false, error: 'Server RAM core module unavailable' });
        }
        try {
            const dirs = deps.userDirs || req.user?.directories || {};
            const out = await ramCoreMod.scanServerRamDirs(dirs);
            return res.json(out);
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'Scan failed' });
        }
    });

    router.post('/server-ram-clear', (req, res) => {
        if (!requireMultiUserAdmin(req, res)) return;
        if (ramCoreMod && typeof ramCoreMod.clearServerRamCaches === 'function') {
            return res.json(ramCoreMod.clearServerRamCaches({ stRoot: serverDirectory, sqliteStore }));
        }
        const bus = globalThis.__ST_SERVER_RAM_BUS__;
        if (bus && bus.caches) {
            for (const ctrl of Object.values(bus.caches)) {
                try { if (typeof ctrl?.clear === 'function') ctrl.clear(); } catch {}
            }
        }
        return res.json({ ok: true, ...buildServerRamPayload() });
    });

    router.post('/sqlite-clear', (req, res) => {
        if (!requireMultiUserAdmin(req, res)) return;
        const bus = globalThis.__ST_SERVER_RAM_BUS__;
        try { (bus?.sqlite || sqliteStore)?.clear?.(); } catch {}
        return res.json({ ok: true, ...buildServerRamPayload() });
    });

    router.post('/sqlite-fts', async (req, res) => {
        if (!requireMultiUserAdmin(req, res)) return;
        const body = await ensureBodyParsed(req);
        const mode = String(body?.mode || 'auto');
        const bus = globalThis.__ST_SERVER_RAM_BUS__;
        try { (bus?.sqlite || sqliteStore)?.setFts5Mode?.(mode); } catch {}
        return res.json({ ok: true, ...buildServerRamPayload() });
    });

    router.post('/sqlite-vault-list', async (req, res) => {
        if (!requireMultiUserSession(req, res)) return;
        if (!sqliteStore || typeof sqliteStore.listVaultSnapshots !== 'function') {
            return res.status(404).json({ ok: false, error: 'SQLite vault unavailable', snapshots: [] });
        }
        try {
            const body = await ensureBodyParsed(req);
            const limit = Number(body?.limit) || 30;
            const vaultUserHandle = (isMultiUser && req.user?.profile?.admin !== true)
                ? String(req.user?.profile?.handle || '')
                : null;
            return res.json({ ok: true, snapshots: sqliteStore.listVaultSnapshots(limit, vaultUserHandle), vault: sqliteStore.getStats?.()?.vault });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'Vault list failed', snapshots: [] });
        }
    });

    router.post('/sqlite-vault-restore', async (req, res) => {
        if (!requireMultiUserSession(req, res)) return;
        if (!sqliteStore || typeof sqliteStore.restoreVaultSnapshotToBackupDir !== 'function') {
            return res.status(404).json({ ok: false, error: 'SQLite vault unavailable' });
        }
        try {
            const body = await ensureBodyParsed(req);
            const id = Number(body?.id);
            if (!Number.isFinite(id) || id <= 0) {
                return res.status(400).json({ ok: false, error: 'ID mốc backup không hợp lệ.' });
            }
            const vaultUserHandle = (isMultiUser && req.user?.profile?.admin !== true)
                ? String(req.user?.profile?.handle || '')
                : null;
            const backupsDir = deps.backupsDir || req.user?.directories?.backups;
            const out = sqliteStore.restoreVaultSnapshotToBackupDir(id, backupsDir, vaultUserHandle);
            return res.status(out.ok ? 200 : (out.status || 400)).json(out);
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'Vault restore failed' });
        }
    });

    router.post('/telemetry', async (req, res) => {
        if (!requireMultiUserSession(req, res)) return;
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

    router.get('/telemetry', (req, res) => {
        if (!requireMultiUserSession(req, res)) return;
        const doc = readJsonSafe(telemetryPath, { version: 1, baseline: null, history: [] });
        const history = Array.isArray(doc?.history) ? doc.history.map(sanitizeTelemetrySnapshot) : [];
        const baseline = doc?.baseline && typeof doc.baseline === 'object' ? sanitizeTelemetrySnapshot(doc.baseline) : null;
        return res.json({ ok: true, count: history.length, version: 1, baseline, history });
    });

    return true;
}

/**
 * @returns {Promise<boolean>}
 */
export async function exit() {
    return true;
}

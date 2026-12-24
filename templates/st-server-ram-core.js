// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';

/** @type {Readonly<{ android: ServerRamPolicy, desktop: ServerRamPolicy }>} */
export const SERVER_CACHE_POLICY_TABLE = Object.freeze({
    android: Object.freeze({
        isAndroid: true,
        ratios: Object.freeze({ chats: 0.12, worldinfo: 0.06, thumbnails: 0.03, presets: 0.04, tokenizers: 4 }),
        minCaps: Object.freeze({ chatsMB: 16, worldinfoBooks: 30, thumbnailsMB: 12, presetsMB: 16, tokenizersMax: 3000 }),
        maxCaps: Object.freeze({ chatsMB: 256, worldinfoBooks: 300, thumbnailsMB: 96, presetsMB: 128, tokenizersMax: 20000 }),
        autoMaxCaps: Object.freeze({ chatsMB: 256, worldinfoBooks: 200, thumbnailsMB: 64, presetsMB: 96, tokenizersMax: 16000 }),
        steps: Object.freeze({ chatsMB: 16, worldinfoBooks: 10, thumbnailsMB: 8, presetsMB: 16, tokenizersMax: 1000 }),
        chatsBudgetRatio: 0.35,
        chatsBudgetMinMB: 32,
        customHeadroomDivisor: 0.55,
    }),
    desktop: Object.freeze({
        isAndroid: false,
        ratios: Object.freeze({ chats: 0.25, worldinfo: 0.08, thumbnails: 0.04, presets: 0.06, tokenizers: 6 }),
        minCaps: Object.freeze({ chatsMB: 64, worldinfoBooks: 60, thumbnailsMB: 16, presetsMB: 32, tokenizersMax: 4000 }),
        maxCaps: Object.freeze({ chatsMB: 4096, worldinfoBooks: 1500, thumbnailsMB: 512, presetsMB: 1024, tokenizersMax: 100000 }),
        autoMaxCaps: Object.freeze({ chatsMB: 4096, worldinfoBooks: 1500, thumbnailsMB: 512, presetsMB: 1024, tokenizersMax: 100000 }),
        steps: Object.freeze({ chatsMB: 64, worldinfoBooks: 10, thumbnailsMB: 8, presetsMB: 16, tokenizersMax: 2000 }),
        chatsBudgetRatio: 0.65,
        chatsBudgetMinMB: 128,
        customHeadroomDivisor: 0.72,
    }),
});

/**
 * @param {boolean} [isAndroid]
 * @returns {ServerRamPolicy}
 */
export function getServerCachePolicy(isAndroid = false) {
    return isAndroid ? SERVER_CACHE_POLICY_TABLE.android : SERVER_CACHE_POLICY_TABLE.desktop;
}

/**
 * @param {{ totalRamGB?: number, isAndroid?: boolean }} [options]
 * @returns {{ isAndroid: boolean, totalRamGB: number, tierRamGB: number, minMB: number, recMB: number, maxSafeMB: number, stepMB: number }}
 */
export function computeServerRamBounds({ totalRamGB = 8, isAndroid = false } = {}) {
    const rawRamGB = Number(totalRamGB);
    const tierRamGB = Math.max(1, Math.round(Number.isFinite(rawRamGB) && rawRamGB > 0 ? rawRamGB : 8));
    const androidFlag = Boolean(isAndroid);
    const minMB = androidFlag ? 512 : 1024;
    const stepMB = androidFlag ? 128 : 512;

    let recMB = 4096;
    let maxSafeMB = 8192;

    if (androidFlag) {
        maxSafeMB = Math.max(512, Math.min(2048, Math.floor((tierRamGB * 1024 * 0.35) / 128) * 128));
        recMB = tierRamGB < 6 ? 512 : (tierRamGB < 8 ? 768 : (tierRamGB < 11 ? 1024 : 1536));
    } else if (tierRamGB < 8) {
        recMB = 1536;
        maxSafeMB = 2048;
    } else if (tierRamGB < 12) {
        recMB = 2048;
        maxSafeMB = 3584;
    } else if (tierRamGB < 24) {
        recMB = 4096;
        maxSafeMB = 8192;
    } else if (tierRamGB < 48) {
        recMB = 6144;
        maxSafeMB = 16384;
    } else {
        recMB = 8192;
        maxSafeMB = 24576;
    }

    recMB = Math.min(maxSafeMB, Math.max(minMB, recMB));

    return {
        isAndroid: androidFlag,
        totalRamGB: Number.isFinite(rawRamGB) && rawRamGB > 0 ? rawRamGB : tierRamGB,
        tierRamGB,
        minMB,
        recMB,
        maxSafeMB,
        stepMB,
    };
}

/**
 * @returns {{ isAndroid: boolean, totalRamGB: number, freeRamGB: number, minMB: number, recMB: number, maxSafeMB: number, stepMB: number }}
 */
export function getLiveServerRamBounds() {
    const isAndroid = process.platform === 'android';
    const totalRamGB = Math.max(1, Math.round(os.totalmem() / 1073741824));
    const freeRamGB = +(os.freemem() / 1073741824).toFixed(1);
    const bounds = computeServerRamBounds({ totalRamGB, isAndroid });
    return {
        isAndroid: bounds.isAndroid,
        totalRamGB: bounds.tierRamGB,
        freeRamGB,
        minMB: bounds.minMB,
        recMB: bounds.recMB,
        maxSafeMB: bounds.maxSafeMB,
        stepMB: bounds.stepMB,
    };
}

/**
 * @param {number} budgetMB
 * @param {boolean} [isAndroid]
 * @returns {{ chatsMB: number, worldinfoBooks: number, thumbnailsMB: number, presetsMB: number, tokenizersMax: number }}
 */
export function computeSubCacheCaps(budgetMB, isAndroid = false) {
    const b = Math.max(isAndroid ? 512 : 1024, Number(budgetMB) || (isAndroid ? 1024 : 4096));
    const pol = getServerCachePolicy(isAndroid);
    return {
        chatsMB: Math.max(pol.minCaps.chatsMB, Math.min(pol.autoMaxCaps.chatsMB, Math.round(b * pol.ratios.chats))),
        worldinfoBooks: Math.max(pol.minCaps.worldinfoBooks, Math.min(pol.autoMaxCaps.worldinfoBooks, Math.round(b * pol.ratios.worldinfo))),
        thumbnailsMB: Math.max(pol.minCaps.thumbnailsMB, Math.min(pol.autoMaxCaps.thumbnailsMB, Math.round(b * pol.ratios.thumbnails))),
        presetsMB: Math.max(pol.minCaps.presetsMB, Math.min(pol.autoMaxCaps.presetsMB, Math.round(b * pol.ratios.presets))),
        tokenizersMax: Math.max(pol.minCaps.tokenizersMax, Math.min(pol.autoMaxCaps.tokenizersMax, Math.round(b * pol.ratios.tokenizers))),
    };
}

/**
 * @param {number} budgetMB
 * @param {boolean} [isAndroid]
 * @returns {{ chatsMB: number, worldinfoBooks: number, thumbnailsMB: number, presetsMB: number, tokenizersMax: number }}
 */
export function getSubCacheMaxLimits(budgetMB, isAndroid = false) {
    const b = Math.max(512, Number(budgetMB) || (isAndroid ? 1024 : 4096));
    const pol = getServerCachePolicy(isAndroid);
    return {
        chatsMB: Math.min(pol.maxCaps.chatsMB, Math.max(pol.chatsBudgetMinMB, Math.floor(b * pol.chatsBudgetRatio))),
        worldinfoBooks: pol.maxCaps.worldinfoBooks,
        thumbnailsMB: pol.maxCaps.thumbnailsMB,
        presetsMB: pol.maxCaps.presetsMB,
        tokenizersMax: pol.maxCaps.tokenizersMax,
    };
}

/**
 * @param {Record<string, any>} [rawCaps]
 * @param {number} [budgetMB]
 * @param {boolean} [isAndroid]
 * @returns {{ chatsMB: number, worldinfoBooks: number, thumbnailsMB: number, presetsMB: number, tokenizersMax: number }}
 */
export function clampCustomSubCacheCaps(rawCaps = {}, budgetMB = 4096, isAndroid = false) {
    const limits = getSubCacheMaxLimits(budgetMB, isAndroid);
    const defaults = computeSubCacheCaps(budgetMB, isAndroid);
    /**
     * @param {any} val
     * @param {number} maxCap
     * @param {number} fallback
     * @returns {number}
     */
    const clampInt = (val, maxCap, fallback) => {
        const n = Math.round(Number(val));
        return Number.isFinite(n) ? Math.max(0, Math.min(maxCap, n)) : Math.min(maxCap, fallback);
    };
    return {
        chatsMB: clampInt(rawCaps?.chatsMB, limits.chatsMB, defaults.chatsMB),
        worldinfoBooks: clampInt(rawCaps?.worldinfoBooks, limits.worldinfoBooks, defaults.worldinfoBooks),
        thumbnailsMB: clampInt(rawCaps?.thumbnailsMB, limits.thumbnailsMB, defaults.thumbnailsMB),
        presetsMB: clampInt(rawCaps?.presetsMB, limits.presetsMB, defaults.presetsMB),
        tokenizersMax: clampInt(rawCaps?.tokenizersMax, limits.tokenizersMax, defaults.tokenizersMax),
    };
}

/**
 * @param {string} filePath
 * @param {string} content
 */
function defaultWriteAtomic(filePath, content) {
    const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    fs.writeFileSync(tmp, content, 'utf8');
    fs.renameSync(tmp, filePath);
}

/**
 * @param {string} [stRoot]
 * @returns {Record<string, any> | null | undefined}
 */
export function loadSavedServerRamConfig(stRoot = process.cwd()) {
    if (globalThis.__ST_SERVER_RAM_CFG__ !== undefined) return globalThis.__ST_SERVER_RAM_CFG__;
    try {
        const p = path.join(path.resolve(String(stRoot || process.cwd())), 'st-server-ram.json');
        globalThis.__ST_SERVER_RAM_CFG__ = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
    } catch {
        globalThis.__ST_SERVER_RAM_CFG__ = null;
    }
    return globalThis.__ST_SERVER_RAM_CFG__;
}

/**
 * @param {any} cfgObj
 * @param {string} [stRoot]
 * @param {{ writeAtomicFn?: ((p: string, data: string, encoding?: string) => void) | null }} [options]
 * @returns {boolean}
 */
export function saveServerRamConfig(cfgObj, stRoot = process.cwd(), { writeAtomicFn = null } = {}) {
    const root = path.resolve(String(stRoot || process.cwd()));
    if (!fs.existsSync(path.join(root, 'server.js'))) return false;
    const p = path.join(root, 'st-server-ram.json');
    try {
        if (!cfgObj || cfgObj.mode !== 'custom') {
            if (fs.existsSync(p)) fs.unlinkSync(p);
            globalThis.__ST_SERVER_RAM_CFG__ = null;
            return true;
        }
        const writeFn = typeof writeAtomicFn === 'function' ? writeAtomicFn : defaultWriteAtomic;
        writeFn(p, JSON.stringify(cfgObj, null, 2), 'utf8');
        globalThis.__ST_SERVER_RAM_CFG__ = cfgObj;
        return true;
    } catch {
        return false;
    }
}

/**
 * @returns {number}
 */
export function getStartupCeilingMB() {
    const isBun = typeof process.versions?.bun === 'string';
    const envBudget = Number(process.env.ST_SERVER_RAM_BUDGET_MB);
    if (Number.isFinite(envBudget) && envBudget > 0) return Math.round(envBudget);
    if (!isBun) {
        try {
            const hs = v8.getHeapStatistics();
            if (hs?.heap_size_limit > 0) return Math.round(hs.heap_size_limit / 1048576);
        } catch {}
    }
    return getLiveServerRamBounds().recMB;
}

/**
 * @returns {Record<string, any>}
 */
export function snapshotServerCaches() {
    const bus = globalThis.__ST_SERVER_RAM_BUS__;
    /** @type {Record<string, any>} */
    const out = {};
    if (bus && bus.caches) {
        for (const [k, ctrl] of Object.entries(bus.caches)) {
            try { if (typeof ctrl?.getStats === 'function') out[k] = ctrl.getStats(); } catch {}
        }
    }
    return out;
}

/**
 * @param {{ stRoot?: string, sqliteStore?: { getStats?: () => any } | null }} [options]
 * @returns {Record<string, any>}
 */
export function buildServerRamPayload({ stRoot = process.cwd(), sqliteStore = null } = {}) {
    const mem = process.memoryUsage();
    const isBun = typeof process.versions?.bun === 'string';
    const serverRuntime = isBun ? `Bun v${process.versions.bun}` : `Node ${process.version}`;
    const bounds = getLiveServerRamBounds();
    const startupCeilingMB = getStartupCeilingMB();
    const saved = loadSavedServerRamConfig(stRoot);
    const bus = (globalThis.__ST_SERVER_RAM_BUS__ ||= { caches: {} });
    const budgetMB = (Number.isFinite(bus.budgetMB) && bus.budgetMB > 0) ? bus.budgetMB : startupCeilingMB;
    const cacheMode = bus.mode || (saved?.mode === 'custom' ? 'custom' : 'auto');
    let heapLimitMB = startupCeilingMB;
    if (!isBun) {
        try {
            const hs = v8.getHeapStatistics();
            if (hs?.heap_size_limit > 0) heapLimitMB = Math.round(hs.heap_size_limit / 1048576);
        } catch {}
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
        caches: snapshotServerCaches(),
        sqlite: bus.sqlite?.getStats?.() || sqliteStore?.getStats?.() || null,
    };
}

/**
 * @param {number} budgetMB
 * @param {string} [stRoot]
 * @param {{ writeAtomicFn?: ((p: string, data: string, encoding?: string) => void) | null }} [options]
 * @returns {string[]}
 */
export function syncLauncherRamFiles(budgetMB, stRoot = process.cwd(), { writeAtomicFn = null } = {}) {
    const updated = [];
    const root = path.resolve(String(stRoot || process.cwd()));
    if (!fs.existsSync(path.join(root, 'server.js'))) return updated;
    const ramBytes = Math.round(budgetMB * 1048576);
    const writeFn = typeof writeAtomicFn === 'function' ? writeAtomicFn : defaultWriteAtomic;
    for (const fileName of ['Start-Fast-Node.bat', 'Start-Bun.bat', 'start-fast.sh', 'Start-Fast-Node.command', 'start-bun.sh', 'Start-Bun.command']) {
        const full = path.join(root, fileName);
        if (!fs.existsSync(full)) continue;
        try {
            const orig = fs.readFileSync(full, 'utf8');
            if (!orig.includes('ST_SERVER_RAM_BUDGET_MB=')) continue;
            const next = orig
                .replace(/ST_SERVER_RAM_BUDGET_MB=\d+/g, `ST_SERVER_RAM_BUDGET_MB=${budgetMB}`)
                .replace(/--max-old-space-size=\d+/g, `--max-old-space-size=${budgetMB}`)
                .replace(/BUN_JSC_gcMaxHeapSize=\d+/g, `BUN_JSC_gcMaxHeapSize=${ramBytes}`)
                .replace(/(Fast (?:Node|Bun) )\d+MB/g, `$1${budgetMB}MB`)
                .replace(/(Tran RAM )\d+( MB)/g, `$1${budgetMB}$2`)
                .replace(/(, RAM )\d+(MB)/g, `$1${budgetMB}$2`);
            if (next !== orig) writeFn(full, next, 'utf8');
            updated.push(fileName);
        } catch {}
    }
    return updated;
}

/**
 * @param {Record<string, any>} body
 * @param {{ stRoot?: string, sqliteStore?: { getStats?: () => any } | null, writeAtomicFn?: ((p: string, data: string, encoding?: string) => void) | null }} [options]
 * @returns {{ status: number, body: Record<string, any> }}
 */
export function applyServerRamUpdate(body, { stRoot = process.cwd(), sqliteStore = null, writeAtomicFn = null } = {}) {
    const bounds = getLiveServerRamBounds();
    const raw = Math.round(Number(body?.budget_mb));
    if (!Number.isFinite(raw) || raw <= 0) {
        return { status: 400, body: { ok: false, error: 'Giá trị Trần RAM không hợp lệ.' } };
    }
    const wasClamped = raw > bounds.maxSafeMB || raw < bounds.minMB;
    const clampedMB = Math.max(bounds.minMB, Math.min(bounds.maxSafeMB, raw));
    const bus = (globalThis.__ST_SERVER_RAM_BUS__ ||= { caches: {} });
    bus.budgetMB = clampedMB;
    const reqMode = body?.mode === 'custom' && body?.caches && typeof body.caches === 'object' ? 'custom' : 'auto';
    bus.mode = reqMode;
    let savedCustom = false;
    if (reqMode === 'custom') {
        const customCaps = clampCustomSubCacheCaps(body.caches, clampedMB, bounds.isAndroid);
        try { bus.caches?.chats?.setDirectCap?.(customCaps.chatsMB); } catch {}
        try { bus.caches?.worldinfo?.setDirectCap?.(customCaps.worldinfoBooks); } catch {}
        try { bus.caches?.thumbnails?.setDirectCap?.(customCaps.thumbnailsMB); } catch {}
        try { bus.caches?.presets?.setDirectCap?.(customCaps.presetsMB); } catch {}
        try { bus.caches?.tokenizers?.setDirectCap?.(customCaps.tokenizersMax); } catch {}
        savedCustom = saveServerRamConfig({ mode: 'custom', budgetMB: clampedMB, caches: customCaps }, stRoot, { writeAtomicFn });
    } else {
        if (bus.caches) {
            for (const ctrl of Object.values(bus.caches)) {
                try { if (typeof ctrl?.setBudgetMB === 'function') ctrl.setBudgetMB(clampedMB); } catch {}
            }
        }
        saveServerRamConfig(null, stRoot, { writeAtomicFn });
    }
    const updatedLaunchers = syncLauncherRamFiles(clampedMB, stRoot, { writeAtomicFn });
    const payload = buildServerRamPayload({ stRoot, sqliteStore });
    return {
        status: 200,
        body: {
            ok: true,
            ...payload,
            was_clamped: wasClamped,
            saved_custom_file: savedCustom,
            needs_restart_for_hard_cap: clampedMB > payload.server_startup_ceiling_mb,
            updated_launchers: updatedLaunchers,
        },
    };
}

/**
 * @param {string} dirPath
 * @param {number} [maxDepth]
 * @param {Set<string> | null} [extFilter]
 * @returns {Promise<{ count: number, bytes: number, mb: number }>}
 */
export async function statDirRecursive(dirPath, maxDepth = 2, extFilter = null) {
    let count = 0;
    let bytes = 0;
    if (!dirPath || !fs.existsSync(dirPath)) return { count: 0, bytes: 0, mb: 0 };
    const walk = async (cur, depth) => {
        let entries;
        try { entries = await fs.promises.readdir(cur, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
            const full = path.join(cur, e.name);
            if (e.isDirectory()) {
                if (depth < maxDepth) await walk(full, depth + 1);
            } else if (e.isFile()) {
                if (extFilter && !extFilter.has(path.extname(e.name).toLowerCase())) continue;
                try {
                    const st = await fs.promises.stat(full);
                    count++;
                    bytes += st.size;
                } catch {}
            }
        }
    };
    await walk(dirPath, 0);
    return { count, bytes, mb: +(bytes / 1048576).toFixed(2) };
}

/**
 * @param {Record<string, any>} [dirs]
 * @returns {Promise<Record<string, any>>}
 */
export async function scanServerRamDirs(dirs = {}) {
    const bounds = getLiveServerRamBounds();
    const pol = getServerCachePolicy(bounds.isAndroid);
    const [chatsRes, groupChatsRes, worldsRes, thumbsRes, presetsRes, charsRes] = await Promise.all([
        statDirRecursive(dirs.chats, 2, new Set(['.jsonl'])),
        statDirRecursive(dirs.groupChats, 1, new Set(['.jsonl'])),
        statDirRecursive(dirs.worlds, 1, new Set(['.json'])),
        statDirRecursive(dirs.thumbnails, 2, new Set(['.jpg', '.jpeg', '.png', '.webp'])),
        statDirRecursive(dirs.openAI_Settings, 1, new Set(['.json'])),
        statDirRecursive(dirs.characters, 1, new Set(['.png'])),
    ]);
    const chats = { count: chatsRes.count + groupChatsRes.count, mb: +(chatsRes.mb + groupChatsRes.mb).toFixed(2) };
    const needChats = Math.min(bounds.maxSafeMB, Math.ceil((chats.mb * 1.15) / pol.ratios.chats));
    const needWorlds = Math.min(bounds.maxSafeMB, Math.ceil((worldsRes.count * 1.15) / pol.ratios.worldinfo));
    const needThumbs = Math.min(bounds.maxSafeMB, Math.ceil((thumbsRes.mb * 1.15) / pol.ratios.thumbnails));
    const needPresets = Math.min(bounds.maxSafeMB, Math.ceil((presetsRes.mb * 1.15) / pol.ratios.presets));
    const step = bounds.stepMB;
    const rawSuggested = Math.max(bounds.recMB, needChats, needWorlds, needThumbs, needPresets);
    const suggestedMB = Math.max(bounds.minMB, Math.min(bounds.maxSafeMB, Math.ceil(rawSuggested / step) * step));
    const chatStep = pol.steps.chatsMB;
    const suggestedCustom = {
        chatsMB: Math.min(pol.maxCaps.chatsMB, Math.max(pol.minCaps.chatsMB, Math.ceil((chats.mb * 1.15) / chatStep) * chatStep)),
        worldinfoBooks: Math.min(pol.maxCaps.worldinfoBooks, Math.max(pol.minCaps.worldinfoBooks, Math.ceil((worldsRes.count * 1.15) / pol.steps.worldinfoBooks) * pol.steps.worldinfoBooks)),
        thumbnailsMB: Math.min(pol.maxCaps.thumbnailsMB, Math.max(pol.minCaps.thumbnailsMB, Math.ceil((thumbsRes.mb * 1.15) / pol.steps.thumbnailsMB) * pol.steps.thumbnailsMB)),
        presetsMB: Math.min(pol.maxCaps.presetsMB, Math.max(pol.minCaps.presetsMB, Math.ceil((presetsRes.mb * 1.15) / pol.steps.presetsMB) * pol.steps.presetsMB)),
        tokenizersMax: pol.isAndroid ? Math.min(pol.autoMaxCaps.tokenizersMax, Math.max(4000, Math.round(bounds.recMB * pol.ratios.tokenizers))) : 36000,
    };
    const estCustomMB = suggestedCustom.chatsMB + Math.ceil(worldsRes.mb * 1.15) + suggestedCustom.thumbnailsMB + suggestedCustom.presetsMB + Math.ceil((suggestedCustom.tokenizersMax * 180) / 1048576);
    const minBudgetForCustom = Math.ceil((estCustomMB / pol.customHeadroomDivisor) / step) * step;
    const suggestedCustomBudgetMB = Math.max(bounds.minMB, Math.min(bounds.maxSafeMB, Math.max(bounds.recMB, minBudgetForCustom)));
    const maxChatAtCustomBudget = Math.min(pol.maxCaps.chatsMB, Math.max(pol.chatsBudgetMinMB, Math.floor(suggestedCustomBudgetMB * pol.chatsBudgetRatio)));
    if (suggestedCustom.chatsMB > maxChatAtCustomBudget) suggestedCustom.chatsMB = Math.floor(maxChatAtCustomBudget / chatStep) * chatStep;
    return {
        ok: true,
        chats,
        worlds: { count: worldsRes.count, mb: worldsRes.mb },
        thumbnails: { count: thumbsRes.count, mb: thumbsRes.mb },
        presets: { count: presetsRes.count, mb: presetsRes.mb },
        characters: { count: charsRes.count, mb: charsRes.mb },
        total_cacheable_mb: +(chats.mb + worldsRes.mb + thumbsRes.mb + presetsRes.mb).toFixed(2),
        suggested_budget_mb: suggestedMB,
        suggested_custom: suggestedCustom,
        suggested_custom_budget_mb: suggestedCustomBudgetMB,
        max_safe_mb: bounds.maxSafeMB,
    };
}

/**
 * @param {{ stRoot?: string, sqliteStore?: { getStats?: () => any } | null }} [options]
 * @returns {Record<string, any>}
 */
export function clearServerRamCaches({ stRoot = process.cwd(), sqliteStore = null } = {}) {
    const bus = globalThis.__ST_SERVER_RAM_BUS__;
    if (bus && bus.caches) {
        for (const ctrl of Object.values(bus.caches)) {
            try { if (typeof ctrl?.clear === 'function') ctrl.clear(); } catch {}
        }
    }
    return { ok: true, ...buildServerRamPayload({ stRoot, sqliteStore }) };
}

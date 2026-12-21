import path from 'node:path';
import { patchJsFile } from '../patch-primitives.mjs';
import { isCoreHookApplied } from '../core-patch-specs.mjs';

export async function patchWorldInfoServer(ctx) {
    const { stPath, backup } = ctx;
    const wiSrvPath = path.join(stPath, 'src/endpoints/worldinfo.js');
        const rSrv = await patchJsFile(backup, wiSrvPath, (src) => {
            let out = src;
            let didChange = false;

            const namesRoute = `router.post('/names', (request, response) => {\n    const worldFiles = fs\n        .readdirSync(request.user.directories.worlds)\n        .filter(file => path.extname(file).toLowerCase() === '.json')\n        .sort((a, b) => a.localeCompare(b));\n    const world_names = worldFiles.map(item => path.parse(item).name);\n\n    return response.send({ world_names });\n});`;
            const hostRamRouteV151 = `router.get('/host-ram', (_request, response) => {\n    const mem = process.memoryUsage();\n    const isBun = typeof process.versions?.bun === 'string';\n    const serverRuntime = isBun ? \`Bun v\${process.versions.bun}\` : \`Node \${process.version}\`;\n    const hostRamGB = Math.max(1, Math.round(os.totalmem() / 1073741824));\n    let heapLimitMB = Math.round(os.totalmem() / 1048576 / 2);\n    if (!isBun) {\n        try {\n            const hs = v8.getHeapStatistics();\n            if (hs?.heap_size_limit > 0) heapLimitMB = Math.round(hs.heap_size_limit / 1048576);\n        } catch {}\n    }\n    const budgetMB = Number(process.env.ST_SERVER_RAM_BUDGET_MB) || heapLimitMB;\n    return response.send({\n        host_ram_gb: hostRamGB,\n        server_runtime: serverRuntime,\n        server_rss_mb: Math.round(mem.rss / 1048576),\n        server_heap_mb: Math.round(mem.heapUsed / 1048576),\n        server_heap_limit_mb: isBun ? budgetMB : heapLimitMB,\n        server_budget_mb: budgetMB,\n    });\n});`;
            const hostRamRoute = `function _stGetServerRamBounds() {\n    const isAndroid = process.platform === 'android';\n    const totalRamGB = Math.max(1, Math.round(os.totalmem() / 1073741824));\n    const freeRamGB = +(os.freemem() / 1073741824).toFixed(1);\n    const minMB = isAndroid ? 512 : 1024;\n    let recMB = 4096;\n    let maxSafeMB = 8192;\n    if (isAndroid) {\n        maxSafeMB = Math.max(512, Math.min(2048, Math.floor((totalRamGB * 1024 * 0.35) / 128) * 128));\n        recMB = totalRamGB < 6 ? 512 : (totalRamGB < 8 ? 768 : (totalRamGB < 11 ? 1024 : 1536));\n    } else if (totalRamGB < 8) {\n        recMB = 1536; maxSafeMB = 2048;\n    } else if (totalRamGB < 12) {\n        recMB = 2048; maxSafeMB = 3584;\n    } else if (totalRamGB < 24) {\n        recMB = 4096; maxSafeMB = 8192;\n    } else if (totalRamGB < 48) {\n        recMB = 6144; maxSafeMB = 16384;\n    } else {\n        recMB = 8192; maxSafeMB = 24576;\n    }\n    recMB = Math.min(maxSafeMB, Math.max(minMB, recMB));\n    return { isAndroid, totalRamGB, freeRamGB, minMB, recMB, maxSafeMB };\n}\nfunction _stGetServerCachePolicy(isAndroid = false) {\n    if (isAndroid) {\n        return {\n            isAndroid: true,\n            ratios: { chats: 0.12, worldinfo: 0.06, thumbnails: 0.03, presets: 0.04, tokenizers: 4 },\n            minCaps: { chatsMB: 16, worldinfoBooks: 30, thumbnailsMB: 12, presetsMB: 16, tokenizersMax: 3000 },\n            maxCaps: { chatsMB: 256, worldinfoBooks: 300, thumbnailsMB: 96, presetsMB: 128, tokenizersMax: 20000 },\n            autoMaxCaps: { chatsMB: 256, worldinfoBooks: 200, thumbnailsMB: 64, presetsMB: 96, tokenizersMax: 16000 },\n            steps: { chatsMB: 16, worldinfoBooks: 10, thumbnailsMB: 8, presetsMB: 16, tokenizersMax: 1000 },\n            chatsBudgetRatio: 0.35,\n            chatsBudgetMinMB: 32,\n            customHeadroomDivisor: 0.55,\n        };\n    }\n    return {\n        isAndroid: false,\n        ratios: { chats: 0.25, worldinfo: 0.08, thumbnails: 0.04, presets: 0.06, tokenizers: 6 },\n        minCaps: { chatsMB: 64, worldinfoBooks: 60, thumbnailsMB: 16, presetsMB: 32, tokenizersMax: 4000 },\n        maxCaps: { chatsMB: 4096, worldinfoBooks: 1500, thumbnailsMB: 512, presetsMB: 1024, tokenizersMax: 100000 },\n        autoMaxCaps: { chatsMB: 4096, worldinfoBooks: 1500, thumbnailsMB: 512, presetsMB: 1024, tokenizersMax: 100000 },\n        steps: { chatsMB: 64, worldinfoBooks: 10, thumbnailsMB: 8, presetsMB: 16, tokenizersMax: 2000 },\n        chatsBudgetRatio: 0.65,\n        chatsBudgetMinMB: 128,\n        customHeadroomDivisor: 0.72,\n    };\n}\nfunction _stLoadSavedRamCfg() {\n    if (globalThis.__ST_SERVER_RAM_CFG__ !== undefined) return globalThis.__ST_SERVER_RAM_CFG__;\n    try {\n        const p = path.join(process.cwd(), 'st-server-ram.json');\n        globalThis.__ST_SERVER_RAM_CFG__ = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;\n    } catch {\n        globalThis.__ST_SERVER_RAM_CFG__ = null;\n    }\n    return globalThis.__ST_SERVER_RAM_CFG__;\n}\nfunction _stSaveRamCfgFile(cfgObj) {\n    const stRoot = process.cwd();\n    if (!fs.existsSync(path.join(stRoot, 'server.js'))) return false;\n    const p = path.join(stRoot, 'st-server-ram.json');\n    try {\n        if (!cfgObj || cfgObj.mode !== 'custom') {\n            if (fs.existsSync(p)) fs.unlinkSync(p);\n            globalThis.__ST_SERVER_RAM_CFG__ = null;\n            return true;\n        }\n        writeFileAtomicSync(p, JSON.stringify(cfgObj, null, 2), 'utf8');\n        globalThis.__ST_SERVER_RAM_CFG__ = cfgObj;\n        return true;\n    } catch {\n        return false;\n    }\n}\nfunction _stGetStartupCeilingMB() {\n    const isBun = typeof process.versions?.bun === 'string';\n    const envBudget = Number(process.env.ST_SERVER_RAM_BUDGET_MB);\n    if (Number.isFinite(envBudget) && envBudget > 0) return Math.round(envBudget);\n    if (!isBun) {\n        try {\n            const hs = v8.getHeapStatistics();\n            if (hs?.heap_size_limit > 0) return Math.round(hs.heap_size_limit / 1048576);\n        } catch {}\n    }\n    return _stGetServerRamBounds().recMB;\n}\nfunction _stSnapshotServerCaches() {\n    const bus = globalThis.__ST_SERVER_RAM_BUS__;\n    const out = {};\n    if (bus && bus.caches) {\n        for (const [k, ctrl] of Object.entries(bus.caches)) {\n            try { if (typeof ctrl?.getStats === 'function') out[k] = ctrl.getStats(); } catch {}\n        }\n    }\n    return out;\n}\nfunction _stBuildServerRamPayload() {\n    const mem = process.memoryUsage();\n    const isBun = typeof process.versions?.bun === 'string';\n    const serverRuntime = isBun ? \`Bun v\${process.versions.bun}\` : \`Node \${process.version}\`;\n    const bounds = _stGetServerRamBounds();\n    const startupCeilingMB = _stGetStartupCeilingMB();\n    const saved = _stLoadSavedRamCfg();\n    const bus = (globalThis.__ST_SERVER_RAM_BUS__ ||= { caches: {} });\n    const budgetMB = (Number.isFinite(bus.budgetMB) && bus.budgetMB > 0) ? bus.budgetMB : startupCeilingMB;\n    const cacheMode = bus.mode || (saved?.mode === 'custom' ? 'custom' : 'auto');\n    let heapLimitMB = startupCeilingMB;\n    if (!isBun) {\n        try {\n            const hs = v8.getHeapStatistics();\n            if (hs?.heap_size_limit > 0) heapLimitMB = Math.round(hs.heap_size_limit / 1048576);\n        } catch {}\n    }\n    return {\n        host_ram_gb: bounds.totalRamGB,\n        host_free_gb: bounds.freeRamGB,\n        server_is_android: bounds.isAndroid,\n        server_runtime: serverRuntime,\n        server_rss_mb: Math.round(mem.rss / 1048576),\n        server_heap_mb: Math.round(mem.heapUsed / 1048576),\n        server_heap_limit_mb: isBun ? startupCeilingMB : heapLimitMB,\n        server_startup_ceiling_mb: startupCeilingMB,\n        server_budget_mb: budgetMB,\n        server_min_mb: bounds.minMB,\n        server_rec_mb: bounds.recMB,\n        server_max_safe_mb: bounds.maxSafeMB,\n        cache_mode: cacheMode,\n        cache_policy: _stGetServerCachePolicy(bounds.isAndroid),\n        caches: _stSnapshotServerCaches(),\n    };\n}\nfunction _stSyncLauncherRamFiles(budgetMB) {\n    const updated = [];\n    const stRoot = process.cwd();\n    if (!fs.existsSync(path.join(stRoot, 'server.js'))) return updated;\n    const ramBytes = Math.round(budgetMB * 1048576);\n    for (const fileName of ['Start-Fast-Node.bat', 'Start-Bun.bat', 'start-fast.sh', 'Start-Fast-Node.command', 'start-bun.sh', 'Start-Bun.command']) {\n        const full = path.join(stRoot, fileName);\n        if (!fs.existsSync(full)) continue;\n        try {\n            const orig = fs.readFileSync(full, 'utf8');\n            if (!orig.includes('ST_SERVER_RAM_BUDGET_MB=')) continue;\n            let next = orig\n                .replace(/ST_SERVER_RAM_BUDGET_MB=\\d+/g, \`ST_SERVER_RAM_BUDGET_MB=\${budgetMB}\`)\n                .replace(/--max-old-space-size=\\d+/g, \`--max-old-space-size=\${budgetMB}\`)\n                .replace(/BUN_JSC_gcMaxHeapSize=\\d+/g, \`BUN_JSC_gcMaxHeapSize=\${ramBytes}\`)\n                .replace(/(Fast (?:Node|Bun) )\\d+MB/g, \`$1\${budgetMB}MB\`)\n                .replace(/(Tran RAM )\\d+( MB)/g, \`$1\${budgetMB}$2\`)\n                .replace(/(, RAM )\\d+(MB)/g, \`$1\${budgetMB}$2\`);\n            if (next !== orig) {\n                writeFileAtomicSync(full, next, 'utf8');\n            }\n            updated.push(fileName);\n        } catch {}\n    }\n    return updated;\n}\nasync function _stStatDirRecursive(dirPath, maxDepth = 2, extFilter = null) {\n    let count = 0;\n    let bytes = 0;\n    if (!dirPath || !fs.existsSync(dirPath)) return { count: 0, bytes: 0, mb: 0 };\n    const walk = async (cur, depth) => {\n        let entries;\n        try { entries = await fs.promises.readdir(cur, { withFileTypes: true }); } catch { return; }\n        for (const e of entries) {\n            const full = path.join(cur, e.name);\n            if (e.isDirectory()) {\n                if (depth < maxDepth) await walk(full, depth + 1);\n            } else if (e.isFile()) {\n                if (extFilter && !extFilter.has(path.extname(e.name).toLowerCase())) continue;\n                try {\n                    const st = await fs.promises.stat(full);\n                    count++;\n                    bytes += st.size;\n                } catch {}\n            }\n        }\n    };\n    await walk(dirPath, 0);\n    return { count, bytes, mb: +(bytes / 1048576).toFixed(2) };\n}\n\nrouter.get('/host-ram', (_request, response) => {\n    return response.send(_stBuildServerRamPayload());\n});\n\nrouter.post('/server-ram', (request, response) => {\n    const bounds = _stGetServerRamBounds();\n    const pol = _stGetServerCachePolicy(bounds.isAndroid);\n    const raw = Math.round(Number(request.body?.budget_mb));\n    if (!Number.isFinite(raw) || raw <= 0) {\n        return response.status(400).send({ ok: false, error: 'Giá trị Trần RAM không hợp lệ.' });\n    }\n    const wasClamped = raw > bounds.maxSafeMB || raw < bounds.minMB;\n    const clampedMB = Math.max(bounds.minMB, Math.min(bounds.maxSafeMB, raw));\n    const bus = (globalThis.__ST_SERVER_RAM_BUS__ ||= { caches: {} });\n    bus.budgetMB = clampedMB;\n    const reqMode = request.body?.mode === 'custom' && request.body?.caches && typeof request.body.caches === 'object' ? 'custom' : 'auto';\n    bus.mode = reqMode;\n    let savedCustom = false;\n    if (reqMode === 'custom') {\n        const c = request.body.caches;\n        const clampInt = (v, lo, hi, fallback) => {\n            const n = Math.round(Number(v));\n            return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;\n        };\n        const maxChatCap = Math.min(pol.maxCaps.chatsMB, Math.max(pol.chatsBudgetMinMB, Math.floor(clampedMB * pol.chatsBudgetRatio)));\n        const customCaps = {\n            chatsMB: clampInt(c.chatsMB, 0, maxChatCap, Math.min(maxChatCap, Math.round(clampedMB * pol.ratios.chats))),\n            worldinfoBooks: clampInt(c.worldinfoBooks, 0, pol.maxCaps.worldinfoBooks, Math.min(pol.maxCaps.worldinfoBooks, Math.round(clampedMB * pol.ratios.worldinfo))),\n            thumbnailsMB: clampInt(c.thumbnailsMB, 0, pol.maxCaps.thumbnailsMB, Math.min(pol.maxCaps.thumbnailsMB, Math.round(clampedMB * pol.ratios.thumbnails))),\n            presetsMB: clampInt(c.presetsMB, 0, pol.maxCaps.presetsMB, Math.min(pol.maxCaps.presetsMB, Math.round(clampedMB * pol.ratios.presets))),\n            tokenizersMax: clampInt(c.tokenizersMax, 0, pol.maxCaps.tokenizersMax, Math.min(pol.maxCaps.tokenizersMax, Math.round(clampedMB * pol.ratios.tokenizers))),\n        };\n        try { bus.caches?.chats?.setDirectCap?.(customCaps.chatsMB); } catch {}\n        try { bus.caches?.worldinfo?.setDirectCap?.(customCaps.worldinfoBooks); } catch {}\n        try { bus.caches?.thumbnails?.setDirectCap?.(customCaps.thumbnailsMB); } catch {}\n        try { bus.caches?.presets?.setDirectCap?.(customCaps.presetsMB); } catch {}\n        try { bus.caches?.tokenizers?.setDirectCap?.(customCaps.tokenizersMax); } catch {}\n        savedCustom = _stSaveRamCfgFile({ mode: 'custom', budgetMB: clampedMB, caches: customCaps });\n    } else {\n        if (bus.caches) {\n            for (const ctrl of Object.values(bus.caches)) {\n                try { if (typeof ctrl?.setBudgetMB === 'function') ctrl.setBudgetMB(clampedMB); } catch {}\n            }\n        }\n        _stSaveRamCfgFile(null);\n    }\n    const updatedLaunchers = _stSyncLauncherRamFiles(clampedMB);\n    const payload = _stBuildServerRamPayload();\n    return response.send({\n        ok: true,\n        ...payload,\n        was_clamped: wasClamped,\n        saved_custom_file: savedCustom,\n        needs_restart_for_hard_cap: clampedMB > payload.server_startup_ceiling_mb,\n        updated_launchers: updatedLaunchers,\n    });\n});\n\nrouter.post('/server-ram-scan', async (request, response) => {\n    try {\n        const dirs = request.user?.directories || {};\n        const bounds = _stGetServerRamBounds();\n        const pol = _stGetServerCachePolicy(bounds.isAndroid);\n        const [chatsRes, groupChatsRes, worldsRes, thumbsRes, presetsRes, charsRes] = await Promise.all([\n            _stStatDirRecursive(dirs.chats, 2, new Set(['.jsonl'])),\n            _stStatDirRecursive(dirs.groupChats, 1, new Set(['.jsonl'])),\n            _stStatDirRecursive(dirs.worlds, 1, new Set(['.json'])),\n            _stStatDirRecursive(dirs.thumbnails, 2, new Set(['.jpg', '.jpeg', '.png', '.webp'])),\n            _stStatDirRecursive(dirs.openAI_Settings, 1, new Set(['.json'])),\n            _stStatDirRecursive(dirs.characters, 1, new Set(['.png'])),\n        ]);\n        const chats = { count: chatsRes.count + groupChatsRes.count, mb: +(chatsRes.mb + groupChatsRes.mb).toFixed(2) };\n        const needChats = Math.min(bounds.maxSafeMB, Math.ceil((chats.mb * 1.15) / pol.ratios.chats));\n        const needWorlds = Math.min(bounds.maxSafeMB, Math.ceil((worldsRes.count * 1.15) / pol.ratios.worldinfo));\n        const needThumbs = Math.min(bounds.maxSafeMB, Math.ceil((thumbsRes.mb * 1.15) / pol.ratios.thumbnails));\n        const needPresets = Math.min(bounds.maxSafeMB, Math.ceil((presetsRes.mb * 1.15) / pol.ratios.presets));\n        const step = bounds.isAndroid ? 128 : 512;\n        const rawSuggested = Math.max(bounds.recMB, needChats, needWorlds, needThumbs, needPresets);\n        const suggestedMB = Math.max(bounds.minMB, Math.min(bounds.maxSafeMB, Math.ceil(rawSuggested / step) * step));\n        const chatStep = pol.steps.chatsMB;\n        const suggestedCustom = {\n            chatsMB: Math.min(pol.maxCaps.chatsMB, Math.max(pol.minCaps.chatsMB, Math.ceil((chats.mb * 1.15) / chatStep) * chatStep)),\n            worldinfoBooks: Math.min(pol.maxCaps.worldinfoBooks, Math.max(pol.minCaps.worldinfoBooks, Math.ceil((worldsRes.count * 1.15) / pol.steps.worldinfoBooks) * pol.steps.worldinfoBooks)),\n            thumbnailsMB: Math.min(pol.maxCaps.thumbnailsMB, Math.max(pol.minCaps.thumbnailsMB, Math.ceil((thumbsRes.mb * 1.15) / pol.steps.thumbnailsMB) * pol.steps.thumbnailsMB)),\n            presetsMB: Math.min(pol.maxCaps.presetsMB, Math.max(pol.minCaps.presetsMB, Math.ceil((presetsRes.mb * 1.15) / pol.steps.presetsMB) * pol.steps.presetsMB)),\n            tokenizersMax: pol.isAndroid ? Math.min(pol.autoMaxCaps.tokenizersMax, Math.max(4000, Math.round(bounds.recMB * pol.ratios.tokenizers))) : 36000,\n        };\n        const estCustomMB = suggestedCustom.chatsMB + Math.ceil(worldsRes.mb * 1.15) + suggestedCustom.thumbnailsMB + suggestedCustom.presetsMB + Math.ceil((suggestedCustom.tokenizersMax * 180) / 1048576);\n        const minBudgetForCustom = Math.ceil((estCustomMB / pol.customHeadroomDivisor) / step) * step;\n        const suggestedCustomBudgetMB = Math.max(bounds.minMB, Math.min(bounds.maxSafeMB, Math.max(bounds.recMB, minBudgetForCustom)));\n        const maxChatAtCustomBudget = Math.min(pol.maxCaps.chatsMB, Math.max(pol.chatsBudgetMinMB, Math.floor(suggestedCustomBudgetMB * pol.chatsBudgetRatio)));\n        if (suggestedCustom.chatsMB > maxChatAtCustomBudget) suggestedCustom.chatsMB = Math.floor(maxChatAtCustomBudget / chatStep) * chatStep;\n        return response.send({\n            ok: true,\n            chats,\n            worlds: { count: worldsRes.count, mb: worldsRes.mb },\n            thumbnails: { count: thumbsRes.count, mb: thumbsRes.mb },\n            presets: { count: presetsRes.count, mb: presetsRes.mb },\n            characters: { count: charsRes.count, mb: charsRes.mb },\n            total_cacheable_mb: +(chats.mb + worldsRes.mb + thumbsRes.mb + presetsRes.mb).toFixed(2),\n            suggested_budget_mb: suggestedMB,\n            suggested_custom: suggestedCustom,\n            suggested_custom_budget_mb: suggestedCustomBudgetMB,\n            max_safe_mb: bounds.maxSafeMB,\n        });\n    } catch (err) {\n        return response.status(500).send({ ok: false, error: err?.message || 'Scan failed' });\n    }\n});\n\nrouter.post('/server-ram-clear', (_request, response) => {\n    const bus = globalThis.__ST_SERVER_RAM_BUS__;\n    if (bus && bus.caches) {\n        for (const ctrl of Object.values(bus.caches)) {\n            try { if (typeof ctrl?.clear === 'function') ctrl.clear(); } catch {}\n        }\n    }\n    return response.send({ ok: true, ..._stBuildServerRamPayload() });\n});`;

            if (!out.includes("router.post('/names'")) {
                // Upgrade our older v1.0/v1.1 custom /list route cleanly to /names (never touches ST v1.15+ native async /list)
                const oldCustomListRoute = `router.post('/list', (request, response) => {\n    const worldFiles = fs\n        .readdirSync(request.user.directories.worlds)\n        .filter(file => path.extname(file).toLowerCase() === '.json')\n        .sort((a, b) => a.localeCompare(b));\n    const world_names = worldFiles.map(item => path.parse(item).name);\n\n    return response.send({ world_names });\n});`;
                if (out.includes(oldCustomListRoute)) {
                    out = out.replace(oldCustomListRoute, namesRoute);
                    didChange = true;
                } else {
                    const anchor = 'export const router = express.Router();';
                    if (!out.includes(anchor)) return { status: 'incompatible' };
                    out = out.replace(anchor, `${anchor}\n\n${namesRoute}`);
                    didChange = true;
                }
            }

            if (!out.includes('server_is_android')) {
                if (!out.includes("import os from 'node:os';") && !out.includes("import os from 'os';")) {
                    const fsImport = "import fs from 'node:fs';";
                    if (out.includes(fsImport)) {
                        out = out.replace(fsImport, `${fsImport}\nimport os from 'node:os';`);
                    } else {
                        out = `import os from 'node:os';\n${out}`;
                    }
                }
                if (!out.includes("import v8 from 'node:v8';") && !out.includes("import v8 from 'v8';")) {
                    const osImport = "import os from 'node:os';";
                    if (out.includes(osImport)) {
                        out = out.replace(osImport, `${osImport}\nimport v8 from 'node:v8';`);
                    } else {
                        out = `import v8 from 'node:v8';\n${out}`;
                    }
                }
                const oldHostRamRouteV1 = `router.get('/host-ram', (_request, response) => {\n    return response.send({ host_ram_gb: Math.max(1, Math.round(os.totalmem() / 1073741824)) });\n});`;
                const oldHostRamRouteV2 = `router.get('/host-ram', (_request, response) => {\n    const mem = process.memoryUsage();\n    const heapStats = v8.getHeapStatistics();\n    const hostRamGB = Math.max(1, Math.round(os.totalmem() / 1073741824));\n    return response.send({\n        host_ram_gb: hostRamGB,\n        server_rss_mb: Math.round(mem.rss / 1048576),\n        server_heap_mb: Math.round(mem.heapUsed / 1048576),\n        server_heap_limit_mb: Math.round(heapStats.heap_size_limit / 1048576),\n        server_budget_mb: Number(process.env.ST_SERVER_RAM_BUDGET_MB) || Math.round(heapStats.heap_size_limit / 1048576),\n    });\n});`;
                if (out.includes('function _stGetServerRamBounds()') && out.includes("router.post('/names'")) {
                    const sIdx = out.indexOf('function _stGetServerRamBounds()');
                    const eIdx = out.indexOf("router.post('/names'", sIdx);
                    if (sIdx >= 0 && eIdx > sIdx) {
                        out = out.slice(0, sIdx) + hostRamRoute + '\n\n' + out.slice(eIdx);
                        didChange = true;
                    }
                } else if (out.includes(hostRamRouteV151)) {
                    out = out.replace(hostRamRouteV151, hostRamRoute);
                    didChange = true;
                } else if (out.includes(oldHostRamRouteV2)) {
                    out = out.replace(oldHostRamRouteV2, hostRamRoute);
                    didChange = true;
                } else if (out.includes(oldHostRamRouteV1)) {
                    out = out.replace(oldHostRamRouteV1, hostRamRoute);
                    didChange = true;
                } else {
                    const anchor = 'export const router = express.Router();';
                    if (out.includes(anchor)) {
                        out = out.replace(anchor, `${anchor}\n\n${hostRamRoute}`);
                        didChange = true;
                    }
                }
            } else if (out.includes('function _stGetServerRamBounds()') && out.includes("router.post('/server-ram-clear'") && !out.includes('cache_policy:')) {
                const sIdx = out.indexOf('function _stGetServerRamBounds()');
                const clearStart = out.indexOf("router.post('/server-ram-clear'", sIdx);
                const clearEndMarker = "return response.send({ ok: true, ..._stBuildServerRamPayload() });\n});";
                const clearEnd = clearStart >= 0 ? out.indexOf(clearEndMarker, clearStart) : -1;
                if (sIdx >= 0 && clearEnd > sIdx) {
                    const oldSlice = out.slice(sIdx, clearEnd + clearEndMarker.length);
                    let upgradedBlock = hostRamRoute;
                    if (oldSlice.includes('sqlite: bus.sqlite?.getStats?.()')) {
                        upgradedBlock = upgradedBlock.replace(
                            '        caches: _stSnapshotServerCaches(),',
                            '        caches: _stSnapshotServerCaches(),\n        sqlite: bus.sqlite?.getStats?.() || null,',
                        );
                    }
                    out = out.slice(0, sIdx) + upgradedBlock + out.slice(clearEnd + clearEndMarker.length);
                    didChange = true;
                }
            }

            // Clean up any stray worldInfoMetaCache.delete inside getWorldInfoRawCached from earlier patch
            const strayMetaDel = '        worldInfoRawCache.delete(pathToWorldInfo);\n    worldInfoMetaCache.delete(pathToWorldInfo);\n        worldInfoRawCache.set(pathToWorldInfo, hit);';
            if (out.includes(strayMetaDel)) {
                out = out.replace(strayMetaDel, '        worldInfoRawCache.delete(pathToWorldInfo);\n        worldInfoRawCache.set(pathToWorldInfo, hit);');
                didChange = true;
            }
            const delRawOnly = '    fs.unlinkSync(pathToWorldInfo);\n    worldInfoRawCache.delete(pathToWorldInfo);\n\n    return response.sendStatus(200);';
            if (out.includes('const worldInfoMetaCache = new Map()') && out.includes(delRawOnly)) {
                out = out.replace(delRawOnly, '    fs.unlinkSync(pathToWorldInfo);\n    worldInfoRawCache.delete(pathToWorldInfo);\n    worldInfoMetaCache.delete(pathToWorldInfo);\n\n    return response.sendStatus(200);');
                didChange = true;
            }

            // Part S2: Async atomic save + cache pre-warm + compact large-book JSON + /api/worldinfo/edit-entry Delta Save (Node/Bun/Android)
            if (!out.includes("router.post('/edit-entry'")) {
                const editRouteStart = out.indexOf("router.post('/edit',");
                if (editRouteStart >= 0) {
                    const editRouteEndMarker = 'return response.send({ ok: true });\n});';
                    const editRouteEnd = out.indexOf(editRouteEndMarker, editRouteStart);
                    if (editRouteEnd >= 0) {
                        const enhancedEditRoutes = `const _stWiWriteQueues = new Map();
const _stWiParsedCache = new Map();
function _stWiGetParsedBook(pathToFile) {
    let st = null;
    try { st = fs.statSync(pathToFile); } catch {}
    const hit = st ? _stWiParsedCache.get(pathToFile) : null;
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size && hit.book) {
        _stWiParsedCache.delete(pathToFile);
        _stWiParsedCache.set(pathToFile, hit);
        return hit.book;
    }
    const rawText = typeof getWorldInfoRawCached === 'function'
        ? getWorldInfoRawCached(pathToFile)
        : fs.readFileSync(pathToFile, 'utf8');
    const book = JSON.parse(rawText);
    if (st) {
        if (_stWiParsedCache.size >= 2) _stWiParsedCache.delete(_stWiParsedCache.keys().next().value);
        _stWiParsedCache.set(pathToFile, { mtimeMs: st.mtimeMs, size: st.size, book });
    }
    return book;
}
function _stWiUpdateParsedMeta(pathToFile, st, book) {
    if (!st || !book) return;
    if (_stWiParsedCache.has(pathToFile)) {
        _stWiParsedCache.delete(pathToFile);
    } else if (_stWiParsedCache.size >= 2) {
        _stWiParsedCache.delete(_stWiParsedCache.keys().next().value);
    }
    _stWiParsedCache.set(pathToFile, { mtimeMs: st.mtimeMs, size: st.size, book });
}
function _stSerializeWorldInfo(data) {
    const cnt = data && data.entries && typeof data.entries === 'object' ? Object.keys(data.entries).length : 0;
    return cnt >= 250 ? JSON.stringify(data) : JSON.stringify(data, null, 2);
}
function _stPrewarmWorldInfoCache(pathToFile, jsonText, st) {
    try {
        if (typeof worldInfoRawCache !== 'undefined' && typeof _deleteWorldInfoRaw === 'function' && typeof worldInfoCacheMax !== 'undefined' && worldInfoCacheMax > 0) {
            const bytes = Buffer.byteLength(jsonText, 'utf8');
            _deleteWorldInfoRaw(pathToFile);
            while (worldInfoRawCache.size >= worldInfoCacheMax && worldInfoRawCache.size > 0) {
                _deleteWorldInfoRaw(worldInfoRawCache.keys().next().value);
            }
            worldInfoRawCache.set(pathToFile, { mtimeMs: st.mtimeMs, size: st.size, bytes, rawBytes: bytes, zstd: false, rawBuf: Buffer.from(jsonText, 'utf8'), zBuf: null });
            if (typeof worldInfoRawBytes === 'number') worldInfoRawBytes += bytes;
            if (typeof _compressColdWorldInfo === 'function') _compressColdWorldInfo();
        }
    } catch {}
}
function _stWriteWorldInfoAtomic(pathToFile, jsonText, bookObj) {
    const prev = _stWiWriteQueues.get(pathToFile) || Promise.resolve();
    const next = prev.catch(() => {}).then(async () => {
        const tmpPath = \`\${pathToFile}.sttmp.\${process.pid}.\${Date.now()}.\${Math.random().toString(36).slice(2, 7)}\`;
        try {
            await fs.promises.writeFile(tmpPath, jsonText, 'utf8');
            await fs.promises.rename(tmpPath, pathToFile);
        } catch {
            try { await fs.promises.unlink(tmpPath); } catch {}
            writeFileAtomicSync(pathToFile, jsonText);
        }
        try {
            const st = await fs.promises.stat(pathToFile);
            _stPrewarmWorldInfoCache(pathToFile, jsonText, st);
            if (bookObj) _stWiUpdateParsedMeta(pathToFile, st, bookObj);
            else _stWiParsedCache.delete(pathToFile);
        } catch {
            if (typeof _deleteWorldInfoRaw === 'function') _deleteWorldInfoRaw(pathToFile);
            _stWiParsedCache.delete(pathToFile);
        }
        if (typeof worldInfoMetaCache !== 'undefined') worldInfoMetaCache.delete(pathToFile);
        try { globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__?.(); } catch {}
    });
    _stWiWriteQueues.set(pathToFile, next);
    next.finally(() => {
        if (_stWiWriteQueues.get(pathToFile) === next) _stWiWriteQueues.delete(pathToFile);
    }).catch(() => {});
    return next;
}

router.post('/edit-entry', async (request, response) => {
    try {
        if (!request.body || !request.body.name || !request.body.patches || typeof request.body.patches !== 'object') {
            return response.status(400).send({ ok: false, error: 'Invalid delta payload' });
        }
        const filename = sanitize(\`\${request.body.name}.json\`);
        const pathToFile = path.join(request.user.directories.worlds, filename);
        if (!fs.existsSync(pathToFile)) {
            return response.status(404).send({ ok: false, error: 'World file not found' });
        }
        const book = _stWiGetParsedBook(pathToFile);
        if (!book || !book.entries || typeof book.entries !== 'object') {
            return response.status(400).send({ ok: false, error: 'Invalid world book on disk' });
        }
        const _stPatchHasArrayFilter = Object.values(request.body.patches).some(
            (e) => e && typeof e === 'object' && Array.isArray(e.characterFilter),
        );
        if (_stPatchHasArrayFilter) {
            const _stHasLegacyFilterOnDisk = Object.values(book.entries).some(
                (e) => e && typeof e === 'object' && e.characterFilter && typeof e.characterFilter === 'object' && !Array.isArray(e.characterFilter),
            );
            if (_stHasLegacyFilterOnDisk) {
                return response.status(409).send({ ok: false, fallbackFullSave: true, reason: 'characterFilter_schema_migration' });
            }
        }
        let patchedCount = 0;
        for (const [uid, entryObj] of Object.entries(request.body.patches)) {
            if (entryObj && typeof entryObj === 'object') {
                book.entries[uid] = entryObj;
                patchedCount++;
            }
        }
        if (request.body.originalPatches && typeof request.body.originalPatches === 'object' && Array.isArray(book.originalData?.entries)) {
            const origMap = new Map();
            for (let i = 0; i < book.originalData.entries.length; i++) {
                const item = book.originalData.entries[i];
                if (item && item.uid !== undefined) origMap.set(String(item.uid), i);
            }
            for (const [uid, origObj] of Object.entries(request.body.originalPatches)) {
                const idx = origMap.get(String(uid));
                if (idx !== undefined && origObj && typeof origObj === 'object') {
                    book.originalData.entries[idx] = origObj;
                }
            }
        }
        const serialized = _stSerializeWorldInfo(book);
        await _stWriteWorldInfoAtomic(pathToFile, serialized, book);
        return response.send({ ok: true, patched: patchedCount });
    } catch (err) {
        console.error('[ST-LagFix] /api/worldinfo/edit-entry error:', err);
        return response.status(500).send({ ok: false, error: err?.message || 'Delta save failed' });
    }
});

router.post('/edit', async (request, response) => {
    if (!request.body) {
        return response.sendStatus(400);
    }

    if (!request.body.name) {
        return response.status(400).send('World file must have a name');
    }

    try {
        if (!('entries' in request.body.data)) {
            throw new Error('World info must contain an entries list');
        }
    } catch (err) {
        return response.status(400).send('Is not a valid world info file');
    }

    const filename = sanitize(\`\${request.body.name}.json\`);
    const pathToFile = path.join(request.user.directories.worlds, filename);

    try {
        const serialized = _stSerializeWorldInfo(request.body.data);
        await _stWriteWorldInfoAtomic(pathToFile, serialized, request.body.data);
    } catch (err) {
        console.error('[ST-LagFix] /api/worldinfo/edit error:', err);
        return response.status(500).send({ ok: false, error: err?.message || 'Save failed' });
    }

    return response.send({ ok: true });
});`;
                        out = out.slice(0, editRouteStart) + enhancedEditRoutes + out.slice(editRouteEnd + editRouteEndMarker.length);
                        didChange = true;
                    }
                }
            } else if (!out.includes('_stWiParsedCache')) {
                const oldWiQueuesDecl = 'const _stWiWriteQueues = new Map();';
                const newWiParsedDecls = `const _stWiWriteQueues = new Map();\nconst _stWiParsedCache = new Map();\nfunction _stWiGetParsedBook(pathToFile) {\n    let st = null;\n    try { st = fs.statSync(pathToFile); } catch {}\n    const hit = st ? _stWiParsedCache.get(pathToFile) : null;\n    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size && hit.book) {\n        _stWiParsedCache.delete(pathToFile);\n        _stWiParsedCache.set(pathToFile, hit);\n        return hit.book;\n    }\n    const rawText = typeof getWorldInfoRawCached === 'function'\n        ? getWorldInfoRawCached(pathToFile)\n        : fs.readFileSync(pathToFile, 'utf8');\n    const book = JSON.parse(rawText);\n    if (st) {\n        if (_stWiParsedCache.size >= 2) _stWiParsedCache.delete(_stWiParsedCache.keys().next().value);\n        _stWiParsedCache.set(pathToFile, { mtimeMs: st.mtimeMs, size: st.size, book });\n    }\n    return book;\n}\nfunction _stWiUpdateParsedMeta(pathToFile, st, book) {\n    if (!st || !book) return;\n    if (_stWiParsedCache.has(pathToFile)) {\n        _stWiParsedCache.delete(pathToFile);\n    } else if (_stWiParsedCache.size >= 2) {\n        _stWiParsedCache.delete(_stWiParsedCache.keys().next().value);\n    }\n    _stWiParsedCache.set(pathToFile, { mtimeMs: st.mtimeMs, size: st.size, book });\n}`;
                if (out.includes(oldWiQueuesDecl)) {
                    out = out.replace(oldWiQueuesDecl, newWiParsedDecls);
                    didChange = true;
                }
                const oldPrewarmRow = `            worldInfoRawCache.set(pathToFile, { mtimeMs: st.mtimeMs, size: st.size, bytes, raw: jsonText });\n            if (typeof worldInfoRawBytes === 'number') worldInfoRawBytes += bytes;`;
                const newPrewarmRow = `            worldInfoRawCache.set(pathToFile, { mtimeMs: st.mtimeMs, size: st.size, bytes, rawBytes: bytes, zstd: false, raw: jsonText, buf: null });\n            if (typeof worldInfoRawBytes === 'number') worldInfoRawBytes += bytes;\n            if (typeof _compressColdWorldInfo === 'function') _compressColdWorldInfo();`;
                if (out.includes(oldPrewarmRow)) {
                    out = out.replace(oldPrewarmRow, newPrewarmRow);
                    didChange = true;
                }
                const oldWriteFnSig = `function _stWriteWorldInfoAtomic(pathToFile, jsonText) {`;
                if (out.includes(oldWriteFnSig)) {
                    out = out
                        .replace(oldWriteFnSig, `function _stWriteWorldInfoAtomic(pathToFile, jsonText, bookObj) {`)
                        .replace(
                            `            _stPrewarmWorldInfoCache(pathToFile, jsonText, st);\n        } catch {\n            if (typeof _deleteWorldInfoRaw === 'function') _deleteWorldInfoRaw(pathToFile);\n        }`,
                            `            _stPrewarmWorldInfoCache(pathToFile, jsonText, st);\n            if (bookObj) _stWiUpdateParsedMeta(pathToFile, st, bookObj);\n            else _stWiParsedCache.delete(pathToFile);\n        } catch {\n            if (typeof _deleteWorldInfoRaw === 'function') _deleteWorldInfoRaw(pathToFile);\n            _stWiParsedCache.delete(pathToFile);\n        }`,
                        )
                        .replace(
                            `        const rawText = typeof getWorldInfoRawCached === 'function'\n            ? getWorldInfoRawCached(pathToFile)\n            : await fs.promises.readFile(pathToFile, 'utf8');\n        const book = JSON.parse(rawText);`,
                            `        const book = _stWiGetParsedBook(pathToFile);`,
                        )
                        .replace(`await _stWriteWorldInfoAtomic(pathToFile, serialized);`, `await _stWriteWorldInfoAtomic(pathToFile, serialized, book);`)
                        .replace(`await _stWriteWorldInfoAtomic(pathToFile, serialized);`, `await _stWriteWorldInfoAtomic(pathToFile, serialized, request.body.data);`);
                    didChange = true;
                }
            }
            if (out.includes('_stWiParsedCache') && !out.includes('_stWiParsedCache.delete(pathToWorldInfo)')) {
                out = out.replace('    _deleteWorldInfoRaw(pathToWorldInfo);', '    _deleteWorldInfoRaw(pathToWorldInfo);\n    _stWiParsedCache.delete(pathToWorldInfo);');
                out = out.replace('    _deleteWorldInfoRaw(pathToNewFile);', '    _deleteWorldInfoRaw(pathToNewFile);\n    _stWiParsedCache.delete(pathToNewFile);');
                didChange = true;
            }
            if (out.includes("raw: jsonText, buf: null")) {
                out = out.replace(
                    "worldInfoRawCache.set(pathToFile, { mtimeMs: st.mtimeMs, size: st.size, bytes, rawBytes: bytes, zstd: false, raw: jsonText, buf: null });",
                    "worldInfoRawCache.set(pathToFile, { mtimeMs: st.mtimeMs, size: st.size, bytes, rawBytes: bytes, zstd: false, rawBuf: Buffer.from(jsonText, 'utf8'), zBuf: null });",
                );
                didChange = true;
            }
            if (out.includes("if (typeof worldInfoMetaCache !== 'undefined') worldInfoMetaCache.delete(pathToFile);") && !out.includes("__ST_INVALIDATE_SETTINGS_RESP_CACHE__")) {
                out = out.replace(
                    "        if (typeof worldInfoMetaCache !== 'undefined') worldInfoMetaCache.delete(pathToFile);",
                    "        if (typeof worldInfoMetaCache !== 'undefined') worldInfoMetaCache.delete(pathToFile);\n        try { globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__?.(); } catch {}",
                );
                didChange = true;
            }
            const oldWiQueueCleanup = "    next.finally(() => {\n        if (_stWiWriteQueues.get(pathToFile) === next) _stWiWriteQueues.delete(pathToFile);\n    });";
            if (out.includes(oldWiQueueCleanup)) {
                out = out.replace(oldWiQueueCleanup, () => "    next.finally(() => {\n        if (_stWiWriteQueues.get(pathToFile) === next) _stWiWriteQueues.delete(pathToFile);\n    }).catch(() => {});");
                didChange = true;
            }

            if (didChange) return { status: 'applied', content: out };
            if (isCoreHookApplied('patch_worldinfo_perf', 'src/endpoints/worldinfo.js', src)) return { status: 'already_applied' };
            return { status: 'incompatible' };
        });
    return rSrv;
}

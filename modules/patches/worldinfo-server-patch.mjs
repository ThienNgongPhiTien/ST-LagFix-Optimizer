// @ts-check
import path from 'node:path';
import { deployTemplateSidecars, patchJsFile } from '../patch-primitives.mjs';
import { CORE_PATCH_SIDECARS, isCoreHookApplied } from '../core-patch-specs.mjs';

/**
 * Patches `src/endpoints/worldinfo.js` with `/names`, server-ram endpoints, and atomic delta saves.
 * @param {{
 *   stPath: string,
 *   backup: import('../patch-primitives.mjs').BackupSession,
 *   options?: import('../patcher.mjs').ApplyOptimizationsOptions,
 * }} ctx
 * @returns {Promise<{ changed?: boolean, status: string, reason?: string }>}
 */
export async function patchWorldInfoServer(ctx) {
    const { stPath, backup } = ctx;
    const forceOverwrite = Boolean(ctx.options?.forceOverwrite || ctx.options?.forceCleanReinstall);
    const sidecarRes = await deployTemplateSidecars(stPath, backup, CORE_PATCH_SIDECARS.patch_worldinfo_perf, { forceOverwrite });
    if (!sidecarRes.ok) {
        return { status: 'failed', reason: sidecarRes.failedReasons.join('; ') || 'Failed to deploy st-server-ram-core.js' };
    }
    const wiSrvPath = path.join(stPath, 'src/endpoints/worldinfo.js');
    const rSrv = await patchJsFile(backup, wiSrvPath, (src) => {
            let out = src;
            let didChange = false;

            const namesRoute = `router.post('/names', (request, response) => {\n    const worldFiles = fs\n        .readdirSync(request.user.directories.worlds)\n        .filter(file => path.extname(file).toLowerCase() === '.json')\n        .sort((a, b) => a.localeCompare(b));\n    const world_names = worldFiles.map(item => path.parse(item).name);\n\n    return response.send({ world_names });\n});`;
            const hostRamRouteV151 = `router.get('/host-ram', (_request, response) => {\n    const mem = process.memoryUsage();\n    const isBun = typeof process.versions?.bun === 'string';\n    const serverRuntime = isBun ? \`Bun v\${process.versions.bun}\` : \`Node \${process.version}\`;\n    const hostRamGB = Math.max(1, Math.round(os.totalmem() / 1073741824));\n    let heapLimitMB = Math.round(os.totalmem() / 1048576 / 2);\n    if (!isBun) {\n        try {\n            const hs = v8.getHeapStatistics();\n            if (hs?.heap_size_limit > 0) heapLimitMB = Math.round(hs.heap_size_limit / 1048576);\n        } catch {}\n    }\n    const budgetMB = Number(process.env.ST_SERVER_RAM_BUDGET_MB) || heapLimitMB;\n    return response.send({\n        host_ram_gb: hostRamGB,\n        server_runtime: serverRuntime,\n        server_rss_mb: Math.round(mem.rss / 1048576),\n        server_heap_mb: Math.round(mem.heapUsed / 1048576),\n        server_heap_limit_mb: isBun ? budgetMB : heapLimitMB,\n        server_budget_mb: budgetMB,\n    });\n});`;
            const ramCoreImport = `import { applyServerRamUpdate, buildServerRamPayload, clearServerRamCaches, scanServerRamDirs } from '../st-server-ram-core.js';`;
            const hostRamRoute = [
                `const _stMultiUserEnabled = typeof globalThis.__ST_ENABLE_USER_ACCOUNTS__ === 'boolean' ? globalThis.__ST_ENABLE_USER_ACCOUNTS__ : (() => { try { const cfgPath = path.join(process.cwd(), 'config.yaml'); return fs.existsSync(cfgPath) && /^enableUserAccounts:\\s*true\\b/m.test(fs.readFileSync(cfgPath, 'utf8')); } catch { return false; } })();`,
                `const _stRequireMultiUserAdmin = (request, response) => {`,
                `    if (!_stMultiUserEnabled || request?.user?.profile?.admin === true) return true;`,
                `    response.status(403).send({ ok: false, error: 'Admin privileges required' });`,
                `    return false;`,
                `};`,
                `const _stBuildServerRamPayload = () => buildServerRamPayload({ stRoot: process.cwd(), sqliteStore: typeof stSqliteStore !== 'undefined' ? stSqliteStore : null });`,
                ``,
                `router.get('/host-ram', (_request, response) => response.send(_stBuildServerRamPayload()));`,
                ``,
                `router.post('/server-ram', (request, response) => {`,
                `    if (!_stRequireMultiUserAdmin(request, response)) return;`,
                `    const out = applyServerRamUpdate(request.body, { stRoot: process.cwd(), sqliteStore: typeof stSqliteStore !== 'undefined' ? stSqliteStore : null, writeAtomicFn: typeof writeFileAtomicSync === 'function' ? writeFileAtomicSync : null });`,
                `    return response.status(out.status).send(out.body);`,
                `});`,
                ``,
                `router.post('/server-ram-scan', async (request, response) => {`,
                `    if (!_stRequireMultiUserAdmin(request, response)) return;`,
                `    try {`,
                `        return response.send(await scanServerRamDirs(request.user?.directories || {}));`,
                `    } catch (err) {`,
                `        return response.status(500).send({ ok: false, error: err?.message || 'Scan failed' });`,
                `    }`,
                `});`,
                ``,
                `router.post('/server-ram-clear', (request, response) => {`,
                `    if (!_stRequireMultiUserAdmin(request, response)) return;`,
                `    return response.send(clearServerRamCaches({ stRoot: process.cwd(), sqliteStore: typeof stSqliteStore !== 'undefined' ? stSqliteStore : null }));`,
                `});`,
            ].join('\n');

            const ensureRamCoreImport = () => {
                if (out.includes('../st-server-ram-core.js')) return;
                const fsImport = "import fs from 'node:fs';";
                if (out.includes(fsImport)) out = out.replace(fsImport, `${fsImport}\n${ramCoreImport}`);
                else out = `${ramCoreImport}\n${out}`;
                didChange = true;
            };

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

            if (!out.includes('../st-server-ram-core.js')) {
                const legacyClearEndMarker = "return response.send({ ok: true, ..._stBuildServerRamPayload() });\n});";
                const oldHostRamRouteV1 = `router.get('/host-ram', (_request, response) => {\n    return response.send({ host_ram_gb: Math.max(1, Math.round(os.totalmem() / 1073741824)) });\n});`;
                const oldHostRamRouteV2 = `router.get('/host-ram', (_request, response) => {\n    const mem = process.memoryUsage();\n    const heapStats = v8.getHeapStatistics();\n    const hostRamGB = Math.max(1, Math.round(os.totalmem() / 1073741824));\n    return response.send({\n        host_ram_gb: hostRamGB,\n        server_rss_mb: Math.round(mem.rss / 1048576),\n        server_heap_mb: Math.round(mem.heapUsed / 1048576),\n        server_heap_limit_mb: Math.round(heapStats.heap_size_limit / 1048576),\n        server_budget_mb: Number(process.env.ST_SERVER_RAM_BUDGET_MB) || Math.round(heapStats.heap_size_limit / 1048576),\n    });\n});`;
                if (out.includes('function _stGetServerRamBounds()') && out.includes("router.post('/server-ram-clear'")) {
                    const sIdx = out.indexOf('function _stGetServerRamBounds()');
                    const clearStart = out.indexOf("router.post('/server-ram-clear'", sIdx);
                    const clearEnd = clearStart >= 0 ? out.indexOf(legacyClearEndMarker, clearStart) : -1;
                    if (sIdx >= 0 && clearEnd > sIdx) {
                        out = out.slice(0, sIdx) + hostRamRoute + out.slice(clearEnd + legacyClearEndMarker.length);
                        didChange = true;
                    }
                } else if (out.includes('function _stGetServerRamBounds()') && out.includes("router.post('/names'")) {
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
                if (didChange) ensureRamCoreImport();
            } else if (!out.includes('_stRequireMultiUserAdmin')) {
                const legacyCoreHostRamRe = /const _stBuildServerRamPayload = \(\) => buildServerRamPayload\(\{ stRoot: process\.cwd\(\), sqliteStore: typeof stSqliteStore !== 'undefined' \? stSqliteStore : null \}\);\s*router\.get\('\/host-ram', \(_request, response\) => response\.send\(_stBuildServerRamPayload\(\)\)\);\s*router\.post\('\/server-ram', \(request, response\) => \{\s*const out = applyServerRamUpdate\(request\.body, \{ stRoot: process\.cwd\(\), sqliteStore: typeof stSqliteStore !== 'undefined' \? stSqliteStore : null, writeAtomicFn: typeof writeFileAtomicSync === 'function' \? writeFileAtomicSync : null \}\);\s*return response\.status\(out\.status\)\.send\(out\.body\);\s*\}\);\s*router\.post\('\/server-ram-scan', async \(request, response\) => \{\s*try \{\s*return response\.send\(await scanServerRamDirs\(request\.user\?\.directories \|\| \{\}\)\);\s*\} catch \(err\) \{\s*return response\.status\(500\)\.send\(\{ ok: false, error: err\?\.message \|\| 'Scan failed' \}\);\s*\}\s*\}\);\s*router\.post\('\/server-ram-clear', \(_request, response\) => \{\s*return response\.send\(clearServerRamCaches\(\{ stRoot: process\.cwd\(\), sqliteStore: typeof stSqliteStore !== 'undefined' \? stSqliteStore : null \}\)\);\s*\}\);/;
                if (legacyCoreHostRamRe.test(out)) {
                    out = out.replace(legacyCoreHostRamRe, () => hostRamRoute);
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
const _stWiForbiddenKeys = new Set(['__proto__', 'constructor', 'prototype']);
function _stEnqueueWiOp(pathToFile, fn) {
    const prev = _stWiWriteQueues.get(pathToFile) || Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    _stWiWriteQueues.set(pathToFile, next);
    next.finally(() => {
        if (_stWiWriteQueues.get(pathToFile) === next) _stWiWriteQueues.delete(pathToFile);
    }).catch(() => {});
    return next;
}
async function _stWriteWorldInfoAtomicDirect(pathToFile, jsonText, bookObj) {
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
    try { globalThis.__ST_INVALIDATE_WI_PLUGIN_CACHE__?.(pathToFile); } catch {}
}
function _stWriteWorldInfoAtomic(pathToFile, jsonText, bookObj) {
    return _stEnqueueWiOp(pathToFile, () => _stWriteWorldInfoAtomicDirect(pathToFile, jsonText, bookObj));
}

router.post('/edit-entry', async (request, response) => {
    try {
        if (!request.body || !request.body.name || !request.body.patches || typeof request.body.patches !== 'object' || Array.isArray(request.body.patches)) {
            return response.status(400).send({ ok: false, error: 'Invalid delta payload' });
        }
        const filename = sanitize(\`\${request.body.name}.json\`);
        const pathToFile = path.join(request.user.directories.worlds, filename);
        const out = await _stEnqueueWiOp(pathToFile, async () => {
            if (!fs.existsSync(pathToFile)) {
                return { status: 404, body: { ok: false, error: 'World file not found' } };
            }
            const book = _stWiGetParsedBook(pathToFile);
            if (!book || !book.entries || typeof book.entries !== 'object') {
                return { status: 400, body: { ok: false, error: 'Invalid world book on disk' } };
            }
            const _stPatchHasArrayFilter = Object.values(request.body.patches).some(
                (e) => e && typeof e === 'object' && Array.isArray(e.characterFilter),
            );
            if (_stPatchHasArrayFilter) {
                const _stHasLegacyFilterOnDisk = Object.values(book.entries).some(
                    (e) => e && typeof e === 'object' && e.characterFilter && typeof e.characterFilter === 'object' && !Array.isArray(e.characterFilter),
                );
                if (_stHasLegacyFilterOnDisk) {
                    return { status: 409, body: { ok: false, fallbackFullSave: true, reason: 'characterFilter_schema_migration' } };
                }
            }
            const nextEntries = { ...book.entries };
            let patchedCount = 0;
            for (const [uid, entryObj] of Object.entries(request.body.patches)) {
                if (_stWiForbiddenKeys.has(uid)) continue;
                if (entryObj && typeof entryObj === 'object' && !Array.isArray(entryObj)) {
                    nextEntries[uid] = entryObj;
                    patchedCount++;
                }
            }
            const nextBook = { ...book, entries: nextEntries };
            if (request.body.originalPatches && typeof request.body.originalPatches === 'object' && !Array.isArray(request.body.originalPatches) && Array.isArray(book.originalData?.entries)) {
                const nextOrigEntries = book.originalData.entries.slice();
                const origMap = new Map();
                for (let i = 0; i < nextOrigEntries.length; i++) {
                    const item = nextOrigEntries[i];
                    if (item && item.uid !== undefined) origMap.set(String(item.uid), i);
                }
                for (const [uid, origObj] of Object.entries(request.body.originalPatches)) {
                    if (_stWiForbiddenKeys.has(uid)) continue;
                    const idx = origMap.get(String(uid));
                    if (idx !== undefined && origObj && typeof origObj === 'object' && !Array.isArray(origObj)) {
                        nextOrigEntries[idx] = origObj;
                    }
                }
                nextBook.originalData = { ...book.originalData, entries: nextOrigEntries };
            }
            const serialized = _stSerializeWorldInfo(nextBook);
            await _stWriteWorldInfoAtomicDirect(pathToFile, serialized, nextBook);
            return { status: 200, body: { ok: true, patched: patchedCount } };
        });
        return response.status(out.status).send(out.body);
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
            if (out.includes('_stWiParsedCache') && out.includes('function _deleteWorldInfoRaw(p) {') && !out.includes('_stWiParsedCache.delete(p);')) {
                const next = out.replace(
                    '        worldInfoRawCache.delete(p);\n    }',
                    '        worldInfoRawCache.delete(p);\n    }\n    if (typeof _stWiParsedCache !== \'undefined\') _stWiParsedCache.delete(p);',
                );
                if (next !== out) {
                    out = next;
                    didChange = true;
                }
            }
            if (out.includes('_stWiParsedCache') && !out.includes('_stWiParsedCache.delete(p);') && !out.includes('_stWiParsedCache.delete(pathToWorldInfo)')) {
                const next = out
                    .replace('    _deleteWorldInfoRaw(pathToWorldInfo);', '    _deleteWorldInfoRaw(pathToWorldInfo);\n    _stWiParsedCache.delete(pathToWorldInfo);')
                    .replace('    _deleteWorldInfoRaw(pathToNewFile);', '    _deleteWorldInfoRaw(pathToNewFile);\n    _stWiParsedCache.delete(pathToNewFile);');
                if (next !== out) {
                    out = next;
                    didChange = true;
                }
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
            if (out.includes("router.post('/edit-entry'") && !out.includes('characterFilter_schema_migration')) {
                const invRe = /([ \t]*return response\.status\(400\)\.send\(\{ ok: false, error: 'Invalid world book on disk' \}\);\n[ \t]*\})/;
                const migrationGuard = `        const _stPatchHasArrayFilter = Object.values(request.body.patches).some(\n            (e) => e && typeof e === 'object' && Array.isArray(e.characterFilter),\n        );\n        if (_stPatchHasArrayFilter) {\n            const _stHasLegacyFilterOnDisk = Object.values(book.entries).some(\n                (e) => e && typeof e === 'object' && e.characterFilter && typeof e.characterFilter === 'object' && !Array.isArray(e.characterFilter),\n            );\n            if (_stHasLegacyFilterOnDisk) {\n                return response.status(409).send({ ok: false, fallbackFullSave: true, reason: 'characterFilter_schema_migration' });\n            }\n        }`;
                if (invRe.test(out)) {
                    out = out.replace(invRe, `$1\n${migrationGuard}`);
                    didChange = true;
                }
            }

            if (out.includes('function _stWriteWorldInfoAtomic(') && !out.includes('_stEnqueueWiOp')) {
                const oldWiWriteBlock = [
                    'function _stWriteWorldInfoAtomic(pathToFile, jsonText, bookObj) {',
                    '    const prev = _stWiWriteQueues.get(pathToFile) || Promise.resolve();',
                    '    const next = prev.catch(() => {}).then(async () => {',
                    '        const tmpPath = `${pathToFile}.sttmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}`;',
                    '        try {',
                    "            await fs.promises.writeFile(tmpPath, jsonText, 'utf8');",
                    '            await fs.promises.rename(tmpPath, pathToFile);',
                    '        } catch {',
                    '            try { await fs.promises.unlink(tmpPath); } catch {}',
                    '            writeFileAtomicSync(pathToFile, jsonText);',
                    '        }',
                    '        try {',
                    '            const st = await fs.promises.stat(pathToFile);',
                    '            _stPrewarmWorldInfoCache(pathToFile, jsonText, st);',
                    '            if (bookObj) _stWiUpdateParsedMeta(pathToFile, st, bookObj);',
                    '            else _stWiParsedCache.delete(pathToFile);',
                    '        } catch {',
                    "            if (typeof _deleteWorldInfoRaw === 'function') _deleteWorldInfoRaw(pathToFile);",
                    '            _stWiParsedCache.delete(pathToFile);',
                    '        }',
                    "        if (typeof worldInfoMetaCache !== 'undefined') worldInfoMetaCache.delete(pathToFile);",
                    '        try { globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__?.(); } catch {}',
                    '    });',
                    '    _stWiWriteQueues.set(pathToFile, next);',
                    '    next.finally(() => {',
                    '        if (_stWiWriteQueues.get(pathToFile) === next) _stWiWriteQueues.delete(pathToFile);',
                    '    }).catch(() => {});',
                    '    return next;',
                    '}',
                ].join('\n');
                const newWiWriteBlock = [
                    "const _stWiForbiddenKeys = new Set(['__proto__', 'constructor', 'prototype']);",
                    'function _stEnqueueWiOp(pathToFile, fn) {',
                    '    const prev = _stWiWriteQueues.get(pathToFile) || Promise.resolve();',
                    '    const next = prev.catch(() => {}).then(fn);',
                    '    _stWiWriteQueues.set(pathToFile, next);',
                    '    next.finally(() => {',
                    '        if (_stWiWriteQueues.get(pathToFile) === next) _stWiWriteQueues.delete(pathToFile);',
                    '    }).catch(() => {});',
                    '    return next;',
                    '}',
                    'async function _stWriteWorldInfoAtomicDirect(pathToFile, jsonText, bookObj) {',
                    '    const tmpPath = `${pathToFile}.sttmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}`;',
                    '    try {',
                    "        await fs.promises.writeFile(tmpPath, jsonText, 'utf8');",
                    '        await fs.promises.rename(tmpPath, pathToFile);',
                    '    } catch {',
                    '        try { await fs.promises.unlink(tmpPath); } catch {}',
                    '        writeFileAtomicSync(pathToFile, jsonText);',
                    '    }',
                    '    try {',
                    '        const st = await fs.promises.stat(pathToFile);',
                    '        _stPrewarmWorldInfoCache(pathToFile, jsonText, st);',
                    '        if (bookObj) _stWiUpdateParsedMeta(pathToFile, st, bookObj);',
                    '        else _stWiParsedCache.delete(pathToFile);',
                    '    } catch {',
                    "        if (typeof _deleteWorldInfoRaw === 'function') _deleteWorldInfoRaw(pathToFile);",
                    '        _stWiParsedCache.delete(pathToFile);',
                    '    }',
                    "    if (typeof worldInfoMetaCache !== 'undefined') worldInfoMetaCache.delete(pathToFile);",
                    '    try { globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__?.(); } catch {}',
                    '}',
                    'function _stWriteWorldInfoAtomic(pathToFile, jsonText, bookObj) {',
                    '    return _stEnqueueWiOp(pathToFile, () => _stWriteWorldInfoAtomicDirect(pathToFile, jsonText, bookObj));',
                    '}',
                ].join('\n');
                if (out.includes(oldWiWriteBlock)) {
                    out = out.replace(oldWiWriteBlock, () => newWiWriteBlock);
                    didChange = true;
                }
            }

            if (out.includes('function _stEnqueueWiOp(') && !out.includes('_stWiIoQueueV1401')) {
                const delRouteRe = /router\.post\('\/delete',\s*(?:async\s*)?\(request,\s*response\)\s*=>\s*\{([\s\S]*?)if\s*\(!fs\.existsSync\(pathToWorldInfo\)\)\s*\{\s*throw new Error\(`World info file \$\{filename\} doesn't exist\.`\);\s*\}\s*fs\.unlinkSync\(pathToWorldInfo\);([\s\S]*?)return response\.sendStatus\(200\);\s*\}\);/;
                if (delRouteRe.test(out)) {
                    out = out.replace(delRouteRe, (_m, head, tailInv) => {
                        const invLines = String(tailInv || '').trim().split('\n').map((l) => `            ${l.trim()}`).join('\n');
                        return [
                            "router.post('/delete', async (request, response) => { /* _stWiIoQueueV1401 */",
                            head.replace(/^\n/, '').replace(/\s+$/, ''),
                            '',
                            '    try {',
                            '        await _stEnqueueWiOp(pathToWorldInfo, () => {',
                            '            if (!fs.existsSync(pathToWorldInfo)) {',
                            "                throw new Error(`World info file ${filename} doesn't exist.`);",
                            '            }',
                            '            fs.unlinkSync(pathToWorldInfo);',
                            invLines,
                            '            try { globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__?.(); } catch {}',
                            '            try { globalThis.__ST_INVALIDATE_WI_PLUGIN_CACHE__?.(pathToWorldInfo); } catch {}',
                            '        });',
                            '    } catch (err) {',
                            "        console.error('[ST-LagFix] /api/worldinfo/delete error:', err);",
                            '        return response.sendStatus(500);',
                            '    }',
                            '',
                            '    return response.sendStatus(200);',
                            '});',
                        ].join('\n');
                    });
                    didChange = true;
                }

                const impRouteRe = /router\.post\('\/import',\s*(?:async\s*)?\(request,\s*response\)\s*=>\s*\{([\s\S]*?)writeFileAtomicSync\(pathToNewFile,\s*fileContents\);([\s\S]*?)return response\.send\(\{\s*name:\s*worldName\s*\}\);\s*\}\);/;
                if (impRouteRe.test(out)) {
                    out = out.replace(impRouteRe, (_m, head, tailInv) => {
                        const invLines = String(tailInv || '').trim().split('\n').map((l) => `            ${l.trim()}`).join('\n');
                        return [
                            "router.post('/import', async (request, response) => { /* _stWiIoQueueV1401 */",
                            head.replace(/^\n/, '').replace(/\s+$/, ''),
                            '    try {',
                            '        await _stEnqueueWiOp(pathToNewFile, () => {',
                            '            writeFileAtomicSync(pathToNewFile, fileContents);',
                            invLines,
                            '            try { globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__?.(); } catch {}',
                            '            try { globalThis.__ST_INVALIDATE_WI_PLUGIN_CACHE__?.(pathToNewFile); } catch {}',
                            '        });',
                            '    } catch (err) {',
                            "        console.error('[ST-LagFix] /api/worldinfo/import error:', err);",
                            '        return response.sendStatus(500);',
                            '    }',
                            '    return response.send({ name: worldName });',
                            '});',
                        ].join('\n');
                    });
                    didChange = true;
                }
            }

            if (out.includes('async function _stWriteWorldInfoAtomicDirect(') && !out.includes('__ST_INVALIDATE_WI_PLUGIN_CACHE__?.(pathToFile)')) {
                const atomicCacheAnchor = '    try { globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__?.(); } catch {}\n}';
                if (out.includes(atomicCacheAnchor)) {
                    out = out.replace(atomicCacheAnchor, '    try { globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__?.(); } catch {}\n    try { globalThis.__ST_INVALIDATE_WI_PLUGIN_CACHE__?.(pathToFile); } catch {}\n}');
                    didChange = true;
                }
            }

            const settingsRespInvStmt = 'try { globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__?.(); } catch {}';
            for (const targetVar of ['pathToWorldInfo', 'pathToNewFile']) {
                const pluginInvStmt = `try { globalThis.__ST_INVALIDATE_WI_PLUGIN_CACHE__?.(${targetVar}); } catch {}`;
                const idx = out.indexOf(pluginInvStmt);
                if (idx < 0) continue;
                const lineStart = out.lastIndexOf('\n', idx) + 1;
                const prevLineEnd = lineStart > 0 ? lineStart - 1 : 0;
                const prevLineStart = prevLineEnd > 0 ? out.lastIndexOf('\n', prevLineEnd - 1) + 1 : 0;
                const prevLine = out.slice(prevLineStart, prevLineEnd);
                if (!prevLine.includes('__ST_INVALIDATE_SETTINGS_RESP_CACHE__')) {
                    const indent = out.slice(lineStart, idx);
                    out = out.slice(0, lineStart) + `${indent}${settingsRespInvStmt}\n` + out.slice(lineStart);
                    didChange = true;
                }
            }

            if (didChange) return { status: 'applied', content: out };
            if (isCoreHookApplied('patch_worldinfo_perf', 'src/endpoints/worldinfo.js', src)) return { status: 'already_applied' };
            return { status: 'incompatible' };
        });
    if (rSrv.status !== 'failed' && rSrv.status !== 'incompatible' && sidecarRes.changedCount > 0 && !rSrv.changed) {
        return { ...rSrv, changed: true, status: 'applied' };
    }
    return rSrv;
}

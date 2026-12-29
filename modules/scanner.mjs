// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { computeRecommendations } from './system-info.mjs';
import { readCardJsonFastFromFileAsync } from './png-utils.mjs';
import { parseConfigYaml, listUserHandles, resolveStWorkspace } from './st-workspace.mjs';
import { sidecarUpToDate, inspectCorePatches } from './core-patch-inspector.mjs';
import { inspectGitConflicts } from './vanilla-baseline.mjs';
import { parseCapacityToMB, synthesizeScanChecklist, computeHealthScore } from './scan-checklist.mjs';
import { buildBloatReport } from './bloat-inspector.mjs';
import { findLeakedSettingsMobileRefs, rawSettingsMayContainMobileRef } from './settings-mobile-ref-recovery.mjs';

export { parseConfigYaml, listUserHandles, sidecarUpToDate, parseCapacityToMB, synthesizeScanChecklist, computeHealthScore };

const MB = 1024 * 1024;
const KB = 1024;
const SCAN_CACHE_VERSION = 'v15.5.2';
const SCAN_CACHE_MAX_FILES = 4000;
const SCAN_STAT_CONCURRENCY = 10;
const _memScanCaches = new Map();

function loadPersistentScanCache(cacheFile) {
    let mem = _memScanCaches.get(cacheFile);
    if (mem) return mem;
    try {
        if (fs.existsSync(cacheFile)) {
            const parsed = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
            if (parsed && parsed.version === SCAN_CACHE_VERSION && parsed.files && typeof parsed.files === 'object') {
                mem = { version: SCAN_CACHE_VERSION, files: parsed.files, dirty: false };
                _memScanCaches.set(cacheFile, mem);
                return mem;
            }
        }
    } catch {}
    mem = { version: SCAN_CACHE_VERSION, files: Object.create(null), dirty: false };
    _memScanCaches.set(cacheFile, mem);
    return mem;
}

function getScanCacheEntry(cache, key, mtimeMs, size) {
    const e = cache.files[key];
    if (e && e.mtimeMs === mtimeMs && e.size === size) return e.data;
    return null;
}

function setScanCacheEntry(cache, key, mtimeMs, size, data) {
    const keys = Object.keys(cache.files);
    if (keys.length >= SCAN_CACHE_MAX_FILES) {
        const dropCount = Math.max(1, Math.floor(SCAN_CACHE_MAX_FILES * 0.2));
        for (let i = 0; i < dropCount; i++) delete cache.files[keys[i]];
    }
    cache.files[key] = { mtimeMs, size, data };
    cache.dirty = true;
}

async function savePersistentScanCache(cacheFile, cache) {
    if (!cache || !cache.dirty) return;
    cache.dirty = false;
    let tmp = '';
    try {
        await fs.promises.mkdir(path.dirname(cacheFile), { recursive: true });
        tmp = `${cacheFile}.tmp.${process.pid}.${Date.now()}`;
        await fs.promises.writeFile(tmp, JSON.stringify({ version: SCAN_CACHE_VERSION, files: cache.files }), 'utf8');
        await fs.promises.rename(tmp, cacheFile);
    } catch {
        if (tmp) await fs.promises.unlink(tmp).catch(() => {});
    }
}

async function runPool(items, concurrency, fn) {
    if (!items.length) return [];
    const results = new Array(items.length);
    let idx = 0;
    const workers = Math.min(concurrency, items.length);
    await Promise.all(Array.from({ length: workers }, async () => {
        while (idx < items.length) {
            const i = idx++;
            results[i] = await fn(items[i], i);
        }
    }));
    return results;
}

/**
 * Single-pass O(N) JSON UTF-8 Buffer scanner to find the largest direct child key under "chat_metadata"
 * without allocating any JS objects via JSON.parse(160 MB) + JSON.stringify().
 */
export function findLargestChatMetadataKey(buf) {
    if (!Buffer.isBuffer(buf) || buf.length === 0) return null;
    if (buf.length < 4 * MB) {
        try {
            const hdr = JSON.parse(buf.toString('utf8'));
            const meta = hdr?.chat_metadata;
            let topKey = 'chat_metadata';
            let topKeyMB = +(buf.length / MB).toFixed(1);
            if (meta && typeof meta === 'object') {
                let maxB = 0;
                for (const [mk, mv] of Object.entries(meta)) {
                    const b = JSON.stringify(mv || '').length;
                    if (b > maxB) { maxB = b; topKey = `chat_metadata.${mk}`; topKeyMB = +(b / MB).toFixed(1); }
                }
            }
            return { topKey, topKeyMB };
        } catch {
            return null;
        }
    }

    const len = buf.length;
    const skipWsAt = (p) => {
        while (p < len && (buf[p] === 0x20 || buf[p] === 0x09 || buf[p] === 0x0D || buf[p] === 0x0A)) p++;
        return p;
    };
    const readJsonStringEnd = (startQuotePos) => {
        let i = startQuotePos + 1;
        while (i < len) {
            const b = buf[i];
            if (b === 0x5C) { i += 2; continue; } // '\\'
            if (b === 0x22) return i; // '"'
            i++;
        }
        return len - 1;
    };
    const skipJsonValueAt = (p) => {
        const first = buf[p];
        if (first === 0x7B || first === 0x5B) { // '{' or '['
            let depth = 0;
            while (p < len) {
                const c = buf[p];
                if (c === 0x22) {
                    p = readJsonStringEnd(p) + 1;
                    continue;
                }
                if (c === 0x7B || c === 0x5B) depth++;
                else if (c === 0x7D || c === 0x5D) {
                    depth--;
                    if (depth === 0) return p + 1;
                }
                p++;
            }
            return p;
        }
        if (first === 0x22) {
            return readJsonStringEnd(p) + 1;
        }
        while (p < len && buf[p] !== 0x2C && buf[p] !== 0x7D && buf[p] !== 0x20 && buf[p] !== 0x09 && buf[p] !== 0x0D && buf[p] !== 0x0A) {
            p++;
        }
        return p;
    };

    // Strictly walk top-level JSON object keys so "chat_metadata" inside string values is never matched.
    let rootPos = skipWsAt(0);
    if (rootPos >= len || buf[rootPos] !== 0x7B) return null;
    rootPos++;
    let objStart = -1;
    while (rootPos < len) {
        rootPos = skipWsAt(rootPos);
        if (rootPos >= len || buf[rootPos] === 0x7D) break;
        if (buf[rootPos] === 0x2C) { rootPos++; continue; }
        if (buf[rootPos] !== 0x22) break;
        const kEnd = readJsonStringEnd(rootPos);
        const kName = buf.toString('utf8', rootPos + 1, kEnd);
        rootPos = skipWsAt(kEnd + 1);
        if (buf[rootPos] !== 0x3A) break;
        rootPos = skipWsAt(rootPos + 1);
        if (kName === 'chat_metadata' && buf[rootPos] === 0x7B) {
            objStart = rootPos;
            break;
        }
        rootPos = skipJsonValueAt(rootPos);
    }
    if (objStart === -1) return null;

    let pos = objStart + 1;
    let maxKey = 'chat_metadata';
    let maxBytes = 0;
    const skipWs = () => {
        pos = skipWsAt(pos);
    };

    while (pos < len) {
        skipWs();
        if (pos >= len || buf[pos] === 0x7D) break; // '}'
        if (buf[pos] === 0x2C) { pos++; continue; } // ','
        if (buf[pos] !== 0x22) break; // expect '"' key
        const keyEnd = readJsonStringEnd(pos);
        const keyName = buf.toString('utf8', pos + 1, keyEnd);
        pos = keyEnd + 1;
        skipWs();
        if (buf[pos] !== 0x3A) break; // expect ':'
        pos++;
        skipWs();
        const valStart = pos;
        const first = buf[pos];
        if (first === 0x7B || first === 0x5B) { // '{' or '['
            let depth = 0;
            while (pos < len) {
                const c = buf[pos];
                if (c === 0x22) {
                    pos = readJsonStringEnd(pos) + 1;
                    continue;
                }
                if (c === 0x7B || c === 0x5B) depth++;
                else if (c === 0x7D || c === 0x5D) {
                    depth--;
                    if (depth === 0) { pos++; break; }
                }
                pos++;
            }
        } else if (first === 0x22) {
            pos = readJsonStringEnd(pos) + 1;
        } else {
            while (pos < len && buf[pos] !== 0x2C && buf[pos] !== 0x7D && buf[pos] !== 0x20 && buf[pos] !== 0x09 && buf[pos] !== 0x0D && buf[pos] !== 0x0A) {
                pos++;
            }
        }
        const valBytes = pos - valStart;
        if (valBytes > maxBytes) {
            maxBytes = valBytes;
            maxKey = `chat_metadata.${keyName}`;
        }
    }
    return { topKey: maxKey, topKeyMB: +(maxBytes / MB).toFixed(1) };
}

/**
 * Checks whether a local TCP port is actively listening (e.g. SillyTavern running).
 */
function checkPortOpen(port, timeoutMs = 300) {
    return new Promise((resolve) => {
        if (!port || port <= 0) return resolve(false);
        const socket = new net.Socket();
        let settled = false;
        const finish = (isOpen) => {
            if (settled) return;
            settled = true;
            socket.destroy();
            resolve(isOpen);
        };
        socket.setTimeout(timeoutMs);
        socket.once('connect', () => finish(true));
        socket.once('timeout', () => finish(false));
        socket.once('error', () => finish(false));
        socket.connect(port, '127.0.0.1');
    });
}

/**
 * Recursively walks TavernHelper scripts array (handles both flat scripts and folders).
 */
export function walkTavernHelperScripts(scripts, visitor, trail = '') {
    if (!Array.isArray(scripts)) return;
    for (let i = 0; i < scripts.length; i++) {
        const item = scripts[i];
        if (!item || typeof item !== 'object') continue;
        const curPath = `${trail}[${i}]`;
        visitor(item, curPath, scripts, i);
        if (Array.isArray(item.scripts)) {
            walkTavernHelperScripts(item.scripts, visitor, `${curPath}.scripts`);
        }
    }
}

/**
 * Extracts the TavernHelper scripts array from a parsed character card (handles object & tuple formats).
 */
export function getCardTavernHelperScripts(cardObj) {
    const th = cardObj?.data?.extensions?.tavern_helper;
    if (!th) return null;
    if (Array.isArray(th)) {
        const entry = th.find(x => Array.isArray(x) && x[0] === 'scripts' && Array.isArray(x[1]));
        return entry ? entry[1] : null;
    }
    if (typeof th === 'object' && Array.isArray(th.scripts)) {
        return th.scripts;
    }
    return null;
}

/**
 * Extracts all TavernHelper v4.13+ Worldbook-bound scripts arrays from a parsed Worldbook JSON object.
 * @param {object} bookObj Parsed Worldbook JSON
 * @returns {Array<Array<object>>}
 */
export function getWorldbookTavernHelperScripts(bookObj) {
    const out = [];
    const entries = bookObj?.entries;
    if (!entries || typeof entries !== 'object') return out;
    const list = Array.isArray(entries) ? entries : Object.values(entries);
    for (const entry of list) {
        const scripts = entry?.extra?.tavern_helper?.scripts;
        if (Array.isArray(scripts) && scripts.length > 0) {
            out.push(scripts);
        }
    }
    return out;
}

/**
 * Checks whether a TavernHelper script string contains the unpatched Tawa COT ReDoS bug.
 */
export function isUnpatchedCotRedos(content) {
    if (typeof content !== 'string') return false;
    if (!content.includes('extractAndSaveReasoning')) return false;
    // Already patched markers
    if (content.includes('Chống ReDoS') || content.includes('!<\\/(?:ECoT|think') || content.includes('!</(?:ECoT|think')) {
        return false;
    }
    // Check vulnerable pattern: createRegexFromInput or DEFAULT_REGEX_STR inside extractAndSaveReasoning
    return content.includes('DEFAULT_REGEX_STR') && content.includes('createRegexFromInput');
}

/**
 * Checks whether a TavernHelper script already has the ReDoS patch applied.
 */
export function isPatchedCotRedos(content) {
    if (typeof content !== 'string') return false;
    return content.includes('extractAndSaveReasoning') &&
        (content.includes('Chống ReDoS') || content.includes('!</(?:ECoT|think'));
}

async function getDirSizeStats(dirPath, maxFiles = 50000) {
    let count = 0;
    let totalBytes = 0;
    try {
        const entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
        const fileEntries = [];
        for (const e of entries) {
            if (fileEntries.length >= maxFiles) break;
            if (e.isFile()) fileEntries.push(e);
        }
        await runPool(fileEntries, SCAN_STAT_CONCURRENCY, async (e) => {
            try {
                const st = await fs.promises.stat(path.join(dirPath, e.name));
                count++;
                totalBytes += st.size;
            } catch {}
        });
    } catch {}
    return { count, totalBytes, totalMB: +(totalBytes / MB).toFixed(2) };
}

/**
 * Collects raw workspace facts (filesystem, caches, config, core hooks) without building UI checklist items.
 * NEVER reads or modifies secrets.json.
 * @param {string} rawStPath
 * @param {Record<string, any>} [sysInfo]
 * @param {string} [requestedUser]
 * @returns {Promise<({ ok: true } & Record<string, any>) | { ok: false, error: string }>}
 */
export async function collectWorkspaceFacts(rawStPath, sysInfo, requestedUser = '') {
    const startTime = Date.now();
    const stPath = path.resolve(String(rawStPath || '').trim());

    if (!stPath || !fs.existsSync(stPath)) {
        return { ok: false, error: `Không tìm thấy thư mục: ${stPath}` };
    }
    const serverJsPath = path.join(stPath, 'server.js');
    const pkgPath = path.join(stPath, 'package.json');
    if (!fs.existsSync(serverJsPath) || !fs.existsSync(pkgPath)) {
        return {
            ok: false,
            error: 'Thư mục này không phải thư mục gốc SillyTavern (thiếu file server.js hoặc package.json).',
        };
    }

    let stVersion = 'unknown';
    try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        stVersion = pkg.version || 'unknown';
        if (pkg.name && pkg.name.toLowerCase() !== 'sillytavern') {
            return { ok: false, error: `package.json là "${pkg.name}", không phải SillyTavern.` };
        }
    } catch {
        return { ok: false, error: 'Không đọc được package.json của SillyTavern.' };
    }

    const {
        config,
        dataRootAbs,
        userHandles,
        userHandle,
        userDir,
        backupsDir,
        settingsPath,
        cacheDir,
    } = resolveStWorkspace(stPath, requestedUser, { autoPickUser: true });

    const charCacheDir = path.join(cacheDir, 'characters');
    const scanCachePath = path.join(cacheDir, 'st-optimizer-scan-cache.json');
    const scanCache = loadPersistentScanCache(scanCachePath);

    // Check if SillyTavern is currently running on its configured port
    const stRunningPromise = checkPortOpen(config.port);

    // --- Scan settings.json (NEVER touch secrets.json) ---
    /** @type {Record<string, any>} */
    const settingsStats = {
        exists: fs.existsSync(settingsPath),
        sizeBytes: 0,
        sizeMB: 0,
        orphanTempFiles: [],
        bloatedDisabledScripts: [],
        bloatedDisabledMB: 0,
        leakedMobileRefCount: 0,
        disabledThScriptsBloat: null,
        heavyEnabledThScripts: null,
        heavyGlobalRegexes: null,
        heavyEnabledThList: [],
        heavyGlobalRegexList: [],
        disabledThBloatList: [],
        cotRedosCount: 0,
        cotPatchedCount: 0,
        ejsPresent: false,
        ejsCacheEnabled: null,
        ejsCompileWorkers: null,
        renderDepth: null,
        chatTruncation: null,
        ultraLiteEnabled: false,
        globalLorebooksCount: 0,
        fastUiMode: false,
        blurStrength: null,
        reducedMotion: false,
        noShadows: false,
        pipelineProfilerDisabled: false,
    };

    const enabledGlobalScriptNames = new Set();
    const enabledGlobalScriptIds = new Set();

    // Find orphaned settings.json.* atomic temp files
    if (fs.existsSync(userDir)) {
        try {
            for (const f of fs.readdirSync(userDir)) {
                if (/^settings\.json\.\d+$/.test(f)) {
                    const st = fs.statSync(path.join(userDir, f));
                    settingsStats.orphanTempFiles.push({ name: f, sizeBytes: st.size, sizeMB: +(st.size / MB).toFixed(2) });
                }
            }
        } catch {}
    }

    if (settingsStats.exists) {
        try {
            const st = fs.statSync(settingsPath);
            settingsStats.sizeBytes = st.size;
            settingsStats.sizeMB = +(st.size / MB).toFixed(2);
            const cachedSettings = getScanCacheEntry(scanCache, settingsPath, st.mtimeMs, st.size);
            if (
                cachedSettings
                && cachedSettings.stats
                && typeof cachedSettings.stats.leakedMobileRefCount === 'number'
                && Array.isArray(cachedSettings.scriptNames)
                && Array.isArray(cachedSettings.scriptIds)
            ) {
                Object.assign(settingsStats, cachedSettings.stats, { orphanTempFiles: settingsStats.orphanTempFiles });
                for (const n of cachedSettings.scriptNames) enabledGlobalScriptNames.add(n);
                for (const id of cachedSettings.scriptIds) enabledGlobalScriptIds.add(id);
            } else {
                const rawSettings = await fs.promises.readFile(settingsPath, 'utf8');
                const settingsObj = JSON.parse(rawSettings);
                if (rawSettingsMayContainMobileRef(rawSettings)) {
                    settingsStats.leakedMobileRefCount = findLeakedSettingsMobileRefs(settingsObj).length;
                }

                const ejs = settingsObj?.extension_settings?.EjsTemplate;
                if (ejs && typeof ejs === 'object') {
                    settingsStats.ejsPresent = true;
                    settingsStats.ejsCacheEnabled = ejs.cache_enabled ?? 0;
                    settingsStats.ejsCompileWorkers = !!ejs.compile_workers;
                }

                const render = settingsObj?.extension_settings?.tavern_helper?.render;
                if (render && typeof render === 'object') {
                    settingsStats.renderDepth = render.depth ?? 0;
                }

                if (Array.isArray(settingsObj?.world_info?.globalSelect)) {
                    settingsStats.globalLorebooksCount = settingsObj.world_info.globalSelect.length;
                }

                const pu = settingsObj?.power_user;
                if (pu && typeof pu === 'object') {
                    settingsStats.fastUiMode = !!pu.fast_ui_mode;
                    settingsStats.blurStrength = pu.blur_strength ?? null;
                    settingsStats.reducedMotion = !!pu.reduced_motion;
                    settingsStats.noShadows = !!pu.noShadows;
                    settingsStats.chatTruncation = typeof pu.chat_truncation === 'number' ? pu.chat_truncation : null;
                }
                settingsStats.ultraLiteEnabled = Boolean(settingsObj?.extension_settings?.st_speedboost_ultra_lite);

                const globalScripts = settingsObj?.extension_settings?.tavern_helper?.script?.scripts;
                const thEnabledMap = settingsObj?.extension_settings?.tavern_helper?.script?.enabled;
                let disabledThBytes = 0;
                let disabledThCount = 0;
                const disabledThItems = [];
                let enabledThBytes = 0;
                let enabledThCount = 0;
                const enabledThItems = [];
                walkTavernHelperScripts(globalScripts, (item) => {
                    const isDisabledTh = item.enabled === false || (item.id && thEnabledMap && typeof thEnabledMap === 'object' && thEnabledMap[item.id] === false);
                    if (isDisabledTh) {
                        const itemBytes = JSON.stringify(item).length;
                        disabledThBytes += itemBytes;
                        disabledThCount++;
                        disabledThItems.push({ name: item.name || '(không tên)', mb: +(itemBytes / MB).toFixed(2), bytes: itemBytes });
                    } else if (item.enabled && item.type !== 'folder') {
                        const itemBytes = Buffer.byteLength(String(item.content || ''), 'utf8');
                        enabledThBytes += itemBytes;
                        enabledThCount++;
                        enabledThItems.push({ name: item.name || '(không tên)', mb: +(itemBytes / MB).toFixed(2), bytes: itemBytes });
                    }
                    if (!isDisabledTh && item.enabled && item.name) {
                        enabledGlobalScriptNames.add(String(item.name).trim());
                    }
                    if (!isDisabledTh && item.enabled && item.id) {
                        enabledGlobalScriptIds.add(String(item.id).trim());
                    }
                    if (item.enabled === false && item.data && typeof item.data === 'object') {
                        const mqznSize = item.data.mqzn_chat_data ? JSON.stringify(item.data.mqzn_chat_data).length : 0;
                        const dataSize = JSON.stringify(item.data).length;
                        if (mqznSize > 100 * KB || dataSize > 2 * MB) {
                            const mb = +((mqznSize > 100 * KB ? mqznSize : dataSize) / MB).toFixed(2);
                            settingsStats.bloatedDisabledScripts.push({
                                location: 'global',
                                name: item.name || '(unnamed)',
                                sizeMB: mb,
                                hasMqzn: mqznSize > 100 * KB,
                            });
                            settingsStats.bloatedDisabledMB = +(settingsStats.bloatedDisabledMB + mb).toFixed(2);
                        }
                    }
                    if (isUnpatchedCotRedos(item.content)) settingsStats.cotRedosCount++;
                    else if (isPatchedCotRedos(item.content)) settingsStats.cotPatchedCount++;
                });
                if (disabledThBytes >= 6 * MB) {
                    disabledThItems.sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));
                    settingsStats.disabledThScriptsBloat = {
                        count: disabledThCount,
                        totalMB: +(disabledThBytes / MB).toFixed(2),
                        topNames: disabledThItems.slice(0, 3).map((x) => ({ name: x.name, mb: x.mb })),
                    };
                    settingsStats.disabledThBloatList = disabledThItems.slice(0, 5).map(({ name, bytes, mb }) => ({ name, bytes, mb }));
                }
                if (enabledThBytes >= 3 * MB) {
                    enabledThItems.sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));
                    settingsStats.heavyEnabledThScripts = {
                        count: enabledThCount,
                        totalMB: +(enabledThBytes / MB).toFixed(2),
                        topNames: enabledThItems.slice(0, 3).map((x) => ({ name: x.name, mb: x.mb })),
                    };
                    settingsStats.heavyEnabledThList = enabledThItems.slice(0, 5).map(({ name, bytes, mb }) => ({ name, bytes, mb }));
                }
                const globalRegexList = settingsObj?.extension_settings?.regex;
                if (Array.isArray(globalRegexList)) {
                    const heavyRx = [];
                    let heavyRxBytes = 0;
                    for (const rx of globalRegexList) {
                        if (!rx || rx.disabled || !rx.markdownOnly) continue;
                        const replLen = Buffer.byteLength(String(rx.replaceString || ''), 'utf8');
                        if (replLen >= 100 * KB) {
                            heavyRxBytes += replLen;
                            heavyRx.push({
                                name: rx.scriptName || '(không tên)',
                                kb: Math.round(replLen / KB),
                                bytes: replLen,
                                userInput: Array.isArray(rx.placement) && rx.placement.includes(1),
                            });
                        }
                    }
                    if (heavyRx.length > 0) {
                        heavyRx.sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));
                        settingsStats.heavyGlobalRegexes = {
                            count: heavyRx.length,
                            totalKB: Math.round(heavyRxBytes / KB),
                            topNames: heavyRx.slice(0, 3).map(({ name, kb, userInput }) => ({ name, kb, userInput })),
                        };
                        settingsStats.heavyGlobalRegexList = heavyRx.slice(0, 5).map(({ name, bytes, kb, userInput }) => ({ name, bytes, kb, userInput }));
                    }
                }

                const oaiScripts = settingsObj?.oai_settings?.extensions?.tavern_helper?.scripts;
                walkTavernHelperScripts(oaiScripts, (item) => {
                    if (item.enabled === false && item.data && typeof item.data === 'object') {
                        const mqznSize = item.data.mqzn_chat_data ? JSON.stringify(item.data.mqzn_chat_data).length : 0;
                        if (mqznSize > 100 * KB) {
                            const mb = +(mqznSize / MB).toFixed(2);
                            settingsStats.bloatedDisabledScripts.push({
                                location: 'oai_preset_active',
                                name: item.name || '(unnamed)',
                                sizeMB: mb,
                                hasMqzn: true,
                            });
                            settingsStats.bloatedDisabledMB = +(settingsStats.bloatedDisabledMB + mb).toFixed(2);
                        }
                    }
                    if (isUnpatchedCotRedos(item.content)) settingsStats.cotRedosCount++;
                    else if (isPatchedCotRedos(item.content)) settingsStats.cotPatchedCount++;
                });

                settingsStats.heavyKeys = [];
                settingsStats.disabledExtDupCount = 0;
                settingsStats.disabledExtGhostCount = 0;
                const disabledThirdPartySet = new Set();
                const rawDisabledArr = settingsObj?.extension_settings?.disabledExtensions;
                if (Array.isArray(rawDisabledArr)) {
                    const seenDis = new Set();
                    const globalExtRoot = path.join(stPath, 'public', 'scripts', 'extensions', 'third-party');
                    const userExtRoot = path.join(userDir, 'extensions');
                    for (const item of rawDisabledArr) {
                        const key = String(item || '').trim();
                        if (!key) continue;
                        if (key === 'third-party/ST-Pipeline-Profiler') {
                            settingsStats.pipelineProfilerDisabled = true;
                        }
                        if (seenDis.has(key)) { settingsStats.disabledExtDupCount++; continue; }
                        seenDis.add(key);
                        if (key.startsWith('third-party/')) {
                            const folder = key.slice('third-party/'.length);
                            disabledThirdPartySet.add(folder.toLowerCase());
                            if (!fs.existsSync(path.join(globalExtRoot, folder)) && !fs.existsSync(path.join(userExtRoot, folder))) {
                                settingsStats.disabledExtGhostCount++;
                            }
                        }
                    }
                }
                if (settingsStats.sizeMB >= 2) {
                    const keySizes = [];
                    for (const [k, v] of Object.entries(settingsObj || {})) {
                        if (k === 'extension_settings' && v && typeof v === 'object') {
                            for (const [ek, ev] of Object.entries(v)) {
                                const bytes = JSON.stringify(ev || '').length;
                                if (bytes >= 150 * KB) {
                                    const isDisabled = disabledThirdPartySet.has(ek.toLowerCase());
                                    keySizes.push({ key: `extension_settings.${ek}`, shortKey: ek, mb: +(bytes / MB).toFixed(2), isDisabled });
                                }
                            }
                        } else {
                            const bytes = JSON.stringify(v || '').length;
                            if (bytes >= 150 * KB) keySizes.push({ key: k, shortKey: k, mb: +(bytes / MB).toFixed(2), isDisabled: false });
                        }
                    }
                    keySizes.sort((a, b) => b.mb - a.mb);
                    settingsStats.heavyKeys = keySizes.slice(0, 8);
                }

                setScanCacheEntry(scanCache, settingsPath, st.mtimeMs, st.size, {
                    stats: { ...settingsStats, orphanTempFiles: [] },
                    scriptNames: [...enabledGlobalScriptNames],
                    scriptIds: [...enabledGlobalScriptIds],
                });
            }
        } catch (err) {
            settingsStats.parseError = err.message;
        }
    }

    // --- Concurrent Scanners: Presets, Worldbooks, Character Cards, Duplicate Extensions, Disk Stats & X-Ray ---
    const presetsDir = path.join(userDir, 'OpenAI Settings');
    const worldsDir = path.join(userDir, 'worlds');
    const charsDir = path.join(userDir, 'characters');
    const userExtDir = path.join(userDir, 'extensions');
    const globalExtDir = path.join(stPath, 'public', 'scripts', 'extensions', 'third-party');

    const scanPresetsAsync = async () => {
        /** @type {{ totalFiles: number, totalMB: number, bloatedPresets: Array<Record<string, any>>, bloatedTotalMB: number, cotRedosPresets: string[], cotPatchedPresets: number, topPresets: Array<{ file: string, fileMB: number, mqznMB: number }> }} */
        const stats = {
            totalFiles: 0,
            totalMB: 0,
            bloatedPresets: [],
            bloatedTotalMB: 0,
            cotRedosPresets: [],
            cotPatchedPresets: 0,
            topPresets: [],
        };
        if (!fs.existsSync(presetsDir)) return stats;
        try {
            const files = (await fs.promises.readdir(presetsDir)).filter(f => f.toLowerCase().endsWith('.json'));
            stats.totalFiles = files.length;
            let totalBytes = 0;
            const mqznNeedle = Buffer.from('mqzn_chat_data');
            const cotNeedle = Buffer.from('extractAndSaveReasoning');

            const perFile = await runPool(files, 16, async (f) => {
                const fp = path.join(presetsDir, f);
                try {
                    const st = await fs.promises.stat(fp);
                    totalBytes += st.size;
                    const cached = getScanCacheEntry(scanCache, fp, st.mtimeMs, st.size);
                    if (cached) return cached;

                    const buf = await fs.promises.readFile(fp);
                    const mayHaveMqzn = st.size > 500 * KB && buf.includes(mqznNeedle);
                    const mayHaveCot = buf.includes(cotNeedle);
                    let res;
                    if (!mayHaveMqzn && !mayHaveCot) {
                        res = { mqznMB: 0, fileMB: +(st.size / MB).toFixed(2), hasUnpatchedCot: false, hasPatchedCot: false };
                    } else {
                        const obj = JSON.parse(buf.toString('utf8'));
                        const pScripts = obj?.extensions?.tavern_helper?.scripts;
                        let mqznBytes = 0;
                        let hasUnpatchedCot = false;
                        let hasPatchedCot = false;
                        walkTavernHelperScripts(pScripts, (item) => {
                            if (item.data?.mqzn_chat_data) {
                                const sz = JSON.stringify(item.data.mqzn_chat_data).length;
                                if (sz > 500 * KB) mqznBytes += sz;
                            }
                            if (isUnpatchedCotRedos(item.content)) hasUnpatchedCot = true;
                            else if (isPatchedCotRedos(item.content)) hasPatchedCot = true;
                        });
                        res = {
                            mqznMB: mqznBytes > 500 * KB ? +(mqznBytes / MB).toFixed(2) : 0,
                            fileMB: +(st.size / MB).toFixed(2),
                            hasUnpatchedCot,
                            hasPatchedCot,
                        };
                    }
                    setScanCacheEntry(scanCache, fp, st.mtimeMs, st.size, res);
                    return res;
                } catch {
                    return null;
                }
            });

            /** @type {Array<{ file: string, fileMB: number, mqznMB: number }>} */
            const allPresets = [];
            for (let i = 0; i < files.length; i++) {
                const r = perFile[i];
                if (!r) continue;
                allPresets.push({ file: files[i], fileMB: r.fileMB, mqznMB: r.mqznMB });
                if (r.mqznMB > 0) {
                    stats.bloatedPresets.push({ file: files[i], fileMB: r.fileMB, mqznMB: r.mqznMB });
                    stats.bloatedTotalMB = +(stats.bloatedTotalMB + r.mqznMB).toFixed(2);
                }
                if (r.hasUnpatchedCot) stats.cotRedosPresets.push(files[i]);
                else if (r.hasPatchedCot) stats.cotPatchedPresets++;
            }
            stats.totalMB = +(totalBytes / MB).toFixed(2);
            allPresets.sort((a, b) => b.fileMB - a.fileMB || a.file.localeCompare(b.file));
            stats.topPresets = allPresets.slice(0, 5);
        } catch {}
        return stats;
    };

    const scanWorldsAsync = async () => {
        /** @type {{ totalFiles: number, totalMB: number, scriptBoundWorlds: number, cotRedosWorlds: string[], cotPatchedWorlds: number, bloatedWorlds: Array<Record<string, any>>, bloatedTotalMB: number, topWorlds: Array<{ file: string, fileMB: number, mqznMB: number }> }} */
        const stats = {
            totalFiles: 0,
            totalMB: 0,
            scriptBoundWorlds: 0,
            cotRedosWorlds: [],
            cotPatchedWorlds: 0,
            bloatedWorlds: [],
            bloatedTotalMB: 0,
            topWorlds: [],
        };
        if (!fs.existsSync(worldsDir)) return stats;
        try {
            const wFiles = (await fs.promises.readdir(worldsDir)).filter(f => f.toLowerCase().endsWith('.json'));
            stats.totalFiles = wFiles.length;
            let totalBytes = 0;
            const thNeedle = Buffer.from('"tavern_helper"');
            const cotNeedle = Buffer.from('extractAndSaveReasoning');
            const mqznNeedle = Buffer.from('mqzn_chat_data');

            const perWorld = await runPool(wFiles, 16, async (f) => {
                const fp = path.join(worldsDir, f);
                try {
                    const st = await fs.promises.stat(fp);
                    totalBytes += st.size;
                    if (st.size < 256) return null;
                    const cached = getScanCacheEntry(scanCache, fp, st.mtimeMs, st.size);
                    if (cached) return cached;

                    const buf = await fs.promises.readFile(fp);
                    let res;
                    if (!buf.includes(thNeedle)) {
                        res = { scriptBound: false, mqznMB: 0, fileMB: +(st.size / MB).toFixed(2), hasUnpatchedCot: false, hasPatchedCot: false };
                    } else {
                        const mayHaveCot = buf.includes(cotNeedle);
                        const mayHaveMqzn = st.size > 500 * KB && buf.includes(mqznNeedle);
                        const obj = JSON.parse(buf.toString('utf8'));
                        const scriptTrees = getWorldbookTavernHelperScripts(obj);
                        if (scriptTrees.length === 0) {
                            res = { scriptBound: false, mqznMB: 0, fileMB: +(st.size / MB).toFixed(2), hasUnpatchedCot: false, hasPatchedCot: false };
                        } else if (!mayHaveCot && !mayHaveMqzn) {
                            res = { scriptBound: true, mqznMB: 0, fileMB: +(st.size / MB).toFixed(2), hasUnpatchedCot: false, hasPatchedCot: false };
                        } else {
                            let mqznBytes = 0;
                            let hasUnpatchedCot = false;
                            let hasPatchedCot = false;
                            for (const tree of scriptTrees) {
                                walkTavernHelperScripts(tree, (item) => {
                                    if (item.enabled === false && item.data?.mqzn_chat_data) {
                                        const sz = JSON.stringify(item.data.mqzn_chat_data).length;
                                        if (sz > 500 * KB) mqznBytes += sz;
                                    }
                                    if (isUnpatchedCotRedos(item.content)) hasUnpatchedCot = true;
                                    else if (isPatchedCotRedos(item.content)) hasPatchedCot = true;
                                });
                            }
                            res = {
                                scriptBound: true,
                                mqznMB: mqznBytes > 500 * KB ? +(mqznBytes / MB).toFixed(2) : 0,
                                fileMB: +(st.size / MB).toFixed(2),
                                hasUnpatchedCot,
                                hasPatchedCot,
                            };
                        }
                    }
                    setScanCacheEntry(scanCache, fp, st.mtimeMs, st.size, res);
                    return res;
                } catch {
                    return null;
                }
            });

            /** @type {Array<{ file: string, fileMB: number, mqznMB: number }>} */
            const allWorlds = [];
            for (let i = 0; i < wFiles.length; i++) {
                const r = perWorld[i];
                if (!r) continue;
                allWorlds.push({ file: wFiles[i], fileMB: r.fileMB, mqznMB: r.mqznMB });
                if (r.scriptBound) stats.scriptBoundWorlds++;
                if (r.mqznMB > 0) {
                    stats.bloatedWorlds.push({ file: wFiles[i], fileMB: r.fileMB, mqznMB: r.mqznMB });
                    stats.bloatedTotalMB = +(stats.bloatedTotalMB + r.mqznMB).toFixed(2);
                }
                if (r.hasUnpatchedCot) stats.cotRedosWorlds.push(wFiles[i]);
                else if (r.hasPatchedCot) stats.cotPatchedWorlds++;
            }
            stats.totalMB = +(totalBytes / MB).toFixed(2);
            allWorlds.sort((a, b) => b.fileMB - a.fileMB || a.file.localeCompare(b.file));
            stats.topWorlds = allWorlds.slice(0, 5);
        } catch {}
        return stats;
    };

    const scanCardsAsync = async () => {
        /** @type {{ cardCount: number, totalPngMB: number, totalJsonMB: number, totalCardUtf16MB: number, largeCards: Array<{ file: string, pngMB: number, jsonMB: number }>, topCards: Array<{ file: string, pngBytes: number, pngMB: number, jsonMB: number }>, duplicateCardScripts: Array<Record<string, any>>, cotRedosCards: string[], cotPatchedCards: number, disabledRegexBloatCards: Array<{ file: string, count: number, totalMB: number }> }} */
        const stats = {
            cardCount: 0,
            totalPngMB: 0,
            totalJsonMB: 0,
            totalCardUtf16MB: 0,
            largeCards: [],
            topCards: [],
            duplicateCardScripts: [],
            cotRedosCards: [],
            cotPatchedCards: 0,
            disabledRegexBloatCards: [],
        };
        if (!fs.existsSync(charsDir)) return stats;
        try {
            const files = (await fs.promises.readdir(charsDir)).filter(f => f.toLowerCase().endsWith('.png'));
            stats.cardCount = files.length;
            let totalPngBytes = 0;
            let totalJsonBytes = 0;
            let totalJsonChars = 0;

            const perCard = await runPool(files, 16, async (f) => {
                const fp = path.join(charsDir, f);
                try {
                    const st = await fs.promises.stat(fp);
                    totalPngBytes += st.size;
                    const cached = getScanCacheEntry(scanCache, fp, st.mtimeMs, st.size);
                    if (cached && typeof cached.hasPatchedCot === 'boolean') return cached;

                    const card = await readCardJsonFastFromFileAsync(fp);
                    if (!card) {
                        const emptyRes = { pngBytes: st.size, pngMB: +(st.size / MB).toFixed(2), jsonBytes: 0, jsonMB: 0, jsonChars: 0, isLarge: false, scripts: [], hasCot: false, hasPatchedCot: false, disabledRegexBloat: null };
                        setScanCacheEntry(scanCache, fp, st.mtimeMs, st.size, emptyRes);
                        return emptyRes;
                    }
                    const jsonBytes = Buffer.byteLength(card.jsonText, 'utf8');
                    const jsonChars = card.jsonText.length;
                    const isLarge = st.size >= 10 * MB || jsonBytes >= 5 * MB;
                    const cardScripts = getCardTavernHelperScripts(card.parsed);
                    const extractedScripts = [];
                    let hasCot = false;
                    let hasPatchedCot = false;
                    if (cardScripts) {
                        walkTavernHelperScripts(cardScripts, (item) => {
                            if (isUnpatchedCotRedos(item.content)) hasCot = true;
                            else if (isPatchedCotRedos(item.content)) hasPatchedCot = true;
                            if (!item.enabled || item.type === 'folder') return;
                            const normName = String(item.name || '').trim();
                            const normId = String(item.id || '').trim();
                            if (normName) extractedScripts.push({ name: normName, id: normId });
                        });
                    }
                    let disabledRegexBloat = null;
                    const cardRegexList = card.parsed?.data?.extensions?.regex_scripts;
                    if (Array.isArray(cardRegexList)) {
                        let disCount = 0;
                        let disBytes = 0;
                        for (const rx of cardRegexList) {
                            if (rx && rx.disabled === true) {
                                disCount++;
                                disBytes += Buffer.byteLength(String(rx.replaceString || ''), 'utf8');
                            }
                        }
                        if (disBytes >= 500 * KB) {
                            disabledRegexBloat = { count: disCount, totalMB: +(disBytes / MB).toFixed(2) };
                        }
                    }
                    const res = {
                        pngBytes: st.size,
                        jsonBytes,
                        jsonChars,
                        isLarge,
                        pngMB: +(st.size / MB).toFixed(2),
                        jsonMB: +(jsonBytes / MB).toFixed(2),
                        scripts: extractedScripts,
                        hasCot,
                        hasPatchedCot,
                        disabledRegexBloat,
                    };
                    setScanCacheEntry(scanCache, fp, st.mtimeMs, st.size, res);
                    return res;
                } catch {
                    return null;
                }
            });

            /** @type {Array<{ file: string, pngBytes: number, pngMB: number, jsonMB: number }>} */
            const allCards = [];
            for (let i = 0; i < files.length; i++) {
                const r = perCard[i];
                if (!r) continue;
                const pngBytes = r.pngBytes || 0;
                const pngMB = r.pngMB ?? +(pngBytes / MB).toFixed(2);
                const jsonMB = r.jsonMB || 0;
                allCards.push({ file: files[i], pngBytes, pngMB, jsonMB });
                totalJsonBytes += r.jsonBytes || 0;
                totalJsonChars += r.jsonChars || 0;
                if (r.isLarge) {
                    stats.largeCards.push({ file: files[i], pngMB, jsonMB });
                }
                if (r.hasCot) stats.cotRedosCards.push(files[i]);
                else if (r.hasPatchedCot) stats.cotPatchedCards++;
                if (Array.isArray(r.scripts) && r.scripts.length > 0) {
                    const seenNamesInCard = new Set();
                    const dupEntries = [];
                    for (const sc of r.scripts) {
                        if (seenNamesInCard.has(sc.name)) {
                            dupEntries.push({ name: sc.name, id: sc.id, reason: 'Trùng lặp ngay trong cùng thẻ' });
                        } else if (enabledGlobalScriptNames.has(sc.name) || (sc.id && enabledGlobalScriptIds.has(sc.id))) {
                            dupEntries.push({ name: sc.name, id: sc.id, reason: 'Đã bật sẵn ở Global Scripts' });
                        } else {
                            seenNamesInCard.add(sc.name);
                        }
                    }
                    if (dupEntries.length > 0) {
                        stats.duplicateCardScripts.push({ file: files[i], duplicates: dupEntries });
                    }
                }
                if (r.disabledRegexBloat) {
                    stats.disabledRegexBloatCards.push({
                        file: files[i],
                        count: r.disabledRegexBloat.count,
                        totalMB: r.disabledRegexBloat.totalMB,
                    });
                }
            }
            stats.totalPngMB = +(totalPngBytes / MB).toFixed(2);
            stats.totalJsonMB = +(totalJsonBytes / MB).toFixed(2);
            stats.totalCardUtf16MB = +((totalJsonChars * 2) / MB).toFixed(2);
            stats.largeCards.sort((a, b) => b.pngMB - a.pngMB);
            allCards.sort((a, b) => b.pngBytes - a.pngBytes || a.file.localeCompare(b.file));
            stats.topCards = allCards.slice(0, 5);
            stats.disabledRegexBloatCards.sort((a, b) => b.totalMB - a.totalMB);
            stats.disabledRegexBloatCards = stats.disabledRegexBloatCards.slice(0, 8);
        } catch {}
        return stats;
    };

    const scanDupExtAsync = async () => {
        const duplicateExtensions = [];
        if (fs.existsSync(userExtDir) && fs.existsSync(globalExtDir)) {
            try {
                const globalMap = new Map();
                for (const e of await fs.promises.readdir(globalExtDir, { withFileTypes: true })) {
                    if (e.isDirectory()) globalMap.set(e.name.toLowerCase(), e.name);
                }
                for (const e of await fs.promises.readdir(userExtDir, { withFileTypes: true })) {
                    if (!e.isDirectory()) continue;
                    const match = globalMap.get(e.name.toLowerCase());
                    if (match) {
                        let userVer = 'unknown';
                        let globalVer = 'unknown';
                        try {
                            userVer = JSON.parse(await fs.promises.readFile(path.join(userExtDir, e.name, 'manifest.json'), 'utf8')).version || 'unknown';
                        } catch {}
                        try {
                            globalVer = JSON.parse(await fs.promises.readFile(path.join(globalExtDir, match, 'manifest.json'), 'utf8')).version || 'unknown';
                        } catch {}
                        duplicateExtensions.push({
                            userFolder: e.name,
                            globalFolder: match,
                            userVersion: userVer,
                            globalVersion: globalVer,
                            caseMismatch: e.name !== match,
                        });
                    }
                }
            } catch {}
        }
        return duplicateExtensions;
    };

    const scanXrayAsync = async () => {
        /** @type {Record<string, any>} */
        const xray = {
            settingsMB: settingsStats.sizeMB,
            orphanedSettingsKeys: (settingsStats.heavyKeys || []).filter(k => k.isDisabled),
            disabledThScriptsBloat: settingsStats.disabledThScriptsBloat || null,
            heavyEnabledThScripts: settingsStats.heavyEnabledThScripts || null,
            heavyGlobalRegexes: settingsStats.heavyGlobalRegexes || null,
            disabledCardRegexBloat: [],
            heavySettingsKeys: (settingsStats.heavyKeys || []).slice(0, 6),
            bloatedChats: [],
            topBigChats: [],
            noManifestExtFolders: [],
            userImages: { count: 0, totalMB: 0 },
        };
        try {
            if (fs.existsSync(globalExtDir)) {
                for (const d of await fs.promises.readdir(globalExtDir, { withFileTypes: true })) {
                    if (!d.isDirectory() || d.name.startsWith('.')) continue;
                    if (!fs.existsSync(path.join(globalExtDir, d.name, 'manifest.json'))) {
                        xray.noManifestExtFolders.push(d.name);
                    }
                }
            }
            const uImgDir = path.join(userDir, 'user', 'images');
            try {
                const imgFiles = [];
                const walkImgAsync = async (p, dep) => {
                    let entries;
                    try {
                        entries = await fs.promises.readdir(p, { withFileTypes: true });
                    } catch {
                        return;
                    }
                    const subDirs = [];
                    for (const e of entries) {
                        const fp = path.join(p, e.name);
                        if (e.isDirectory() && dep < 3) subDirs.push(walkImgAsync(fp, dep + 1));
                        else if (e.isFile()) imgFiles.push(fp);
                    }
                    if (subDirs.length) await Promise.all(subDirs);
                };
                await walkImgAsync(uImgDir, 0);
                let ic = imgFiles.length;
                let ib = 0;
                await runPool(imgFiles, SCAN_STAT_CONCURRENCY, async (fp) => {
                    try {
                        const st = await fs.promises.stat(fp);
                        ib += st.size;
                    } catch {}
                });
                xray.userImages = { count: ic, totalMB: +(ib / MB).toFixed(1) };
            } catch {}
            const chatsRoot = path.join(userDir, 'chats');
            if (fs.existsSync(chatsRoot)) {
                const chatDirs = (await fs.promises.readdir(chatsRoot, { withFileTypes: true }))
                    .filter((d) => d.isDirectory())
                    .map((d) => ({ name: d.name, cd: path.join(chatsRoot, d.name) }));
                const chatCandidates = [];
                await runPool(chatDirs, SCAN_STAT_CONCURRENCY, async ({ name, cd }) => {
                    try {
                        for (const f of await fs.promises.readdir(cd)) {
                            if (f.endsWith('.jsonl')) {
                                chatCandidates.push({ char: name, file: f, fp: path.join(cd, f) });
                            }
                        }
                    } catch {}
                });
                const bigChats = [];
                await runPool(chatCandidates, SCAN_STAT_CONCURRENCY, async (c) => {
                    try {
                        const st = await fs.promises.stat(c.fp);
                        if (st.size >= 10 * MB) {
                            bigChats.push({ char: c.char, file: c.file, fp: c.fp, sz: st.size, mtimeMs: st.mtimeMs });
                        }
                    } catch {}
                });
                bigChats.sort((a, b) => b.sz - a.sz || a.file.localeCompare(b.file));
                xray.topBigChats = bigChats.slice(0, 5).map((c) => ({
                    char: c.char,
                    file: c.file,
                    fileMB: +(c.sz / MB).toFixed(1),
                    sizeBytes: c.sz,
                }));
                const top8 = bigChats.slice(0, 8);
                const topRes = await runPool(top8, 4, async (c) => {
                    try {
                        const cached = getScanCacheEntry(scanCache, `xray:${c.fp}`, c.mtimeMs, c.sz);
                        if (cached) return cached;
                        const fh = await fs.promises.open(c.fp, 'r');
                        const chunk = Buffer.allocUnsafe(262144);
                        let pos = 0;
                        const maxHeader = Math.min(c.sz, 180 * MB);
                        const chunks = [];
                        let foundNl = false;
                        try {
                            while (pos < maxHeader) {
                                const { bytesRead: n } = await fh.read(chunk, 0, chunk.length, pos);
                                if (n <= 0) break;
                                const nlIdx = chunk.indexOf(0x0A, 0);
                                if (nlIdx !== -1 && nlIdx < n) {
                                    chunks.push(Buffer.from(chunk.subarray(0, nlIdx)));
                                    foundNl = true;
                                    break;
                                }
                                chunks.push(Buffer.from(chunk.subarray(0, n)));
                                pos += n;
                            }
                        } finally {
                            await fh.close();
                        }
                        let item = null;
                        if (foundNl && chunks.length) {
                            const line0Buf = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
                            const headerMB = +(line0Buf.length / MB).toFixed(1);
                            if (headerMB >= 5) {
                                const top = findLargestChatMetadataKey(line0Buf);
                                item = {
                                    char: c.char,
                                    file: c.file,
                                    fileMB: +(c.sz / MB).toFixed(1),
                                    headerMB,
                                    topKey: top?.topKey || 'chat_metadata',
                                    topKeyMB: top?.topKeyMB ?? headerMB,
                                };
                            }
                        }
                        setScanCacheEntry(scanCache, `xray:${c.fp}`, c.mtimeMs, c.sz, item || { skip: true });
                        return item;
                    } catch {
                        return null;
                    }
                });
                for (const it of topRes) {
                    if (it && !it.skip) xray.bloatedChats.push(it);
                }
            }
        } catch {}
        return xray;
    };

    const isAndroid = Boolean(sysInfo?.isAndroid);
    const platform = sysInfo?.platform || process.platform;
    const isMac = !isAndroid && platform === 'darwin';

    const [stRunning, presetsStats, worldsStats, cardStats, duplicateExtensions, xray, charCacheStats, backupsStats] = await Promise.all([
        stRunningPromise,
        scanPresetsAsync(),
        scanWorldsAsync(),
        scanCardsAsync(),
        scanDupExtAsync(),
        scanXrayAsync(),
        getDirSizeStats(charCacheDir),
        getDirSizeStats(backupsDir),
    ]);
    xray.disabledCardRegexBloat = cardStats.disabledRegexBloatCards || [];
    await savePersistentScanCache(scanCachePath, scanCache);

    // --- Compute Hardware-Aware Recommendations ---
    const recommendations = computeRecommendations(sysInfo, {
        stPath,
        totalCardUtf16MB: cardStats.totalCardUtf16MB,
        cardCount: cardStats.cardCount,
    });

    // --- Inspect Core Code Patches & Git Conflicts ---
    /** @type {Map<string, string | null>} */
    const coreFileCache = new Map();
    const core = inspectCorePatches(stPath, isAndroid, platform, { fileCache: coreFileCache });
    const gitConflicts = inspectGitConflicts(stPath, { fileCache: coreFileCache });
    const hasStartBunPrimary = Boolean(core.startBunPrimary && fs.existsSync(path.join(stPath, core.startBunPrimary)));

    return {
        ok: true,
        startTime,
        stPath,
        stVersion,
        dataRootAbs,
        userHandles,
        userHandle,
        stRunning,
        config,
        settingsStats,
        presetsStats,
        worldsStats,
        cardStats,
        duplicateExtensions,
        xray,
        charCacheStats,
        backupsStats,
        recommendations,
        core,
        hasGit: gitConflicts.hasGit,
        gitConflicts,
        isAndroid,
        isMac,
        platform,
        hasStartBunPrimary,
    };
}

/**
 * Performs a comprehensive, strictly read-only diagnostic scan of a SillyTavern installation.
 * NEVER reads or modifies secrets.json.
 * @param {string} rawStPath Path to SillyTavern root folder
 * @param {object} [sysInfo] Output of getSystemInfo()
 * @param {string} [requestedUser] Optional user handle
 * @returns {Promise<{ ok: boolean, error?: string, scanMs?: number, stPath?: string, stVersion?: string, dataRoot?: string, userHandles?: string[], userHandle?: string, stRunning?: boolean, hasGit?: boolean, gitConflicts?: object, config?: object, recommendations?: object, currentServerRamMB?: number, healthScore?: number, lagProfiler?: object, ultraLite?: object, xray?: object, bloatReport?: import('./bloat-inspector.mjs').BloatReport, stats?: object, checks?: import('./scan-checklist.mjs').ScanCheckItem[] }>}
 */
export async function scanSillyTavern(rawStPath, sysInfo, requestedUser = '') {
    const facts = await collectWorkspaceFacts(rawStPath, sysInfo, requestedUser);
    if (!facts.ok) return facts;

    const { checks, healthScore } = synthesizeScanChecklist(/** @type {any} */ ({
        ...facts,
        sysInfo,
    }));
    const bloatReport = buildBloatReport(facts);

    return {
        ok: true,
        scanMs: Date.now() - facts.startTime,
        stPath: facts.stPath,
        stVersion: facts.stVersion,
        dataRoot: facts.dataRootAbs,
        userHandles: facts.userHandles,
        userHandle: facts.userHandle,
        stRunning: facts.stRunning,
        hasGit: Boolean(facts.hasGit),
        gitConflicts: facts.gitConflicts || { hasGit: false, inProgressMerge: false, inProgressRebase: false, files: [], count: 0 },
        config: facts.config,
        recommendations: facts.recommendations,
        currentServerRamMB: facts.core.currentServerRamMB,
        healthScore,
        lagProfiler: facts.core.lagProfiler,
        ultraLite: {
            enabled: facts.settingsStats.ultraLiteEnabled,
            recommendedForHardware: Boolean(facts.recommendations.isWeakMachine),
            reason: facts.recommendations.weakMachineReason || '',
            ultraRamMB: facts.recommendations.ultraLiteRamMB,
            ultraCache: facts.recommendations.ultraLiteCache,
            chatTruncation: facts.settingsStats.chatTruncation,
            renderDepth: facts.settingsStats.renderDepth,
        },
        xray: facts.xray,
        bloatReport,
        stats: {
            settings: facts.settingsStats,
            presets: facts.presetsStats,
            cards: facts.cardStats,
            duplicateExtensions: facts.duplicateExtensions,
            charCache: facts.charCacheStats,
            backups: facts.backupsStats,
        },
        checks,
    };
}

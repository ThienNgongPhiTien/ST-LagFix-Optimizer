// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import {
    MobileRehydrateError,
    hasAnyMobileRefFast,
    rehydrateSettingsDeltaPatch,
} from './st-v15-mobile-hydrate.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_PARSED_SETTINGS_CACHE = 8;
const parsedSettingsCache = new Map();
const SHADOW_BLOB_THRESHOLD_BYTES = 512 * 1024;
const prettyFragCache = new WeakMap();
let _settingsTmpSeq = 0;

function getSharedSettingsQueues() {
    if (typeof globalThis !== 'undefined') {
        globalThis.__ST_SETTINGS_FILE_QUEUES__ ||= new Map();
        return globalThis.__ST_SETTINGS_FILE_QUEUES__;
    }
    return new Map();
}

function isPlainSettingsObj(val) {
    return Boolean(
        val
        && typeof val === 'object'
        && !Array.isArray(val)
        && Object.getPrototypeOf(val) === Object.prototype
        && typeof val.toJSON !== 'function',
    );
}

function indentPrettyBlock(jsonStr, indentStr) {
    if (!jsonStr.includes('\n')) return jsonStr;
    return jsonStr.replace(/\n/g, `\n${indentStr}`);
}

function formatPrettyValue(val, indentDepth) {
    if (val === null || typeof val !== 'object' || typeof val.toJSON === 'function') {
        return JSON.stringify(val, null, 4);
    }
    if (indentDepth <= 3 && (Array.isArray(val) || isPlainSettingsObj(val))) {
        let depthMap = prettyFragCache.get(val);
        const cached = depthMap?.get(indentDepth);
        if (cached !== undefined) return cached;

        let out;
        if (isPlainSettingsObj(val) && indentDepth < 3) {
            const keys = Object.keys(val);
            if (keys.length === 0) {
                out = '{}';
            } else {
                const indentStr = '    '.repeat(indentDepth + 1);
                const closeIndent = '    '.repeat(indentDepth);
                const lines = [];
                for (let i = 0; i < keys.length; i++) {
                    const k = keys[i];
                    const fv = formatPrettyValue(val[k], indentDepth + 1);
                    if (fv === undefined) continue;
                    lines.push(`${indentStr}${JSON.stringify(k)}: ${fv}`);
                }
                out = lines.length === 0 ? '{}' : `{\n${lines.join(',\n')}\n${closeIndent}}`;
            }
        } else {
            const raw = JSON.stringify(val, null, 4);
            if (raw === undefined) return undefined;
            const indentStr = indentDepth > 0 ? '    '.repeat(indentDepth) : '';
            out = indentDepth > 0 ? indentPrettyBlock(raw, indentStr) : raw;
        }
        if (!depthMap) {
            depthMap = new Map();
            prettyFragCache.set(val, depthMap);
        }
        depthMap.set(indentDepth, out);
        return out;
    }
    const raw = JSON.stringify(val, null, 4);
    if (raw === undefined) return undefined;
    return indentDepth > 0 ? indentPrettyBlock(raw, '    '.repeat(indentDepth)) : raw;
}

function formatEntryLine(key, val, indentStr, indentDepth = 1) {
    const rawVal = formatPrettyValue(val, indentDepth);
    if (rawVal === undefined) return null;
    return `${indentStr}${JSON.stringify(key)}: ${rawVal}`;
}

function validateExtPath(rawPath) {
    if (!Array.isArray(rawPath) || rawPath.length < 2 || rawPath.length > 4) return null;
    const clean = new Array(rawPath.length);
    for (let i = 0; i < rawPath.length; i++) {
        const seg = String(rawPath[i]);
        if (!seg || FORBIDDEN_KEYS.has(seg)) return null;
        clean[i] = seg;
    }
    return clean;
}

function mutatePlainPath(rootObj, segs, value, isDelete) {
    if (!rootObj || typeof rootObj !== 'object' || Array.isArray(rootObj)) return;
    let cur = rootObj;
    const chain = [];
    for (let i = 0; i < segs.length - 1; i++) {
        const k = segs[i];
        const nextVal = Object.prototype.hasOwnProperty.call(cur, k) ? cur[k] : undefined;
        if (!isPlainSettingsObj(nextVal)) {
            if (isDelete) return;
            cur[k] = {};
        } else {
            cur[k] = { ...nextVal };
        }
        cur = cur[k];
        chain.push(cur);
    }
    const leafKey = segs[segs.length - 1];
    if (isDelete || value === undefined) {
        delete cur[leafKey];
    } else {
        cur[leafKey] = value;
    }
}

/**
 * @param {Record<string, any>} baseObj
 * @param {Record<string, any>} patch
 * @returns {Record<string, any>}
 */
export function applySettingsDeltaPatch(baseObj, patch) {
    if (!baseObj || typeof baseObj !== 'object' || Array.isArray(baseObj)) {
        throw new Error('Invalid base settings object');
    }
    const next = { ...baseObj };
    const p = patch && typeof patch === 'object' ? patch : {};

    if (Array.isArray(p.del)) {
        for (let i = 0; i < p.del.length; i++) {
            const k = String(p.del[i]);
            if (FORBIDDEN_KEYS.has(k) || k === 'extension_settings') continue;
            delete next[k];
        }
    }
    if (p.set && typeof p.set === 'object' && !Array.isArray(p.set)) {
        for (const [k, v] of Object.entries(p.set)) {
            if (FORBIDDEN_KEYS.has(k) || k === 'extension_settings') continue;
            if (v !== undefined) next[k] = v;
        }
    }

    const hasExtDel = Array.isArray(p.extDel) && p.extDel.length > 0;
    const hasExtSet = p.extSet && typeof p.extSet === 'object' && !Array.isArray(p.extSet) && Object.keys(p.extSet).length > 0;
    const hasExtPathsDel = Array.isArray(p.extPathsDel) && p.extPathsDel.length > 0;
    const hasExtPathsSet = Array.isArray(p.extPathsSet) && p.extPathsSet.length > 0;
    if (hasExtDel || hasExtSet || hasExtPathsDel || hasExtPathsSet) {
        const baseExt = isPlainSettingsObj(next.extension_settings)
            ? { ...next.extension_settings }
            : {};
        if (hasExtDel) {
            for (let i = 0; i < p.extDel.length; i++) {
                const k = String(p.extDel[i]);
                if (FORBIDDEN_KEYS.has(k)) continue;
                delete baseExt[k];
            }
        }
        if (hasExtSet) {
            for (const [k, v] of Object.entries(p.extSet)) {
                if (FORBIDDEN_KEYS.has(k)) continue;
                if (v !== undefined) baseExt[k] = v;
            }
        }
        if (hasExtPathsDel) {
            for (let i = 0; i < p.extPathsDel.length; i++) {
                const segs = validateExtPath(p.extPathsDel[i]);
                if (segs) mutatePlainPath(baseExt, segs, undefined, true);
            }
        }
        if (hasExtPathsSet) {
            for (let i = 0; i < p.extPathsSet.length; i++) {
                const pair = p.extPathsSet[i];
                if (!Array.isArray(pair) || pair.length < 2) continue;
                const segs = validateExtPath(pair[0]);
                if (segs) mutatePlainPath(baseExt, segs, pair[1], false);
            }
        }
        next.extension_settings = baseExt;
    }

    return next;
}

/**
 * @param {Record<string, any>} initialObj
 */
export function createIncrementalSettingsSerializer(initialObj) {
    let curObj = applySettingsDeltaPatch(initialObj, {});
    const topFrags = new Map();
    const extFrags = new Map();
    let hasExtensionSettings = false;

    const rebuildTopFrag = (k, v) => {
        const line = formatEntryLine(k, v, '    ', 1);
        if (line === null) topFrags.delete(k);
        else topFrags.set(k, line);
    };

    const rebuildExtFrag = (ek, ev) => {
        const line = formatEntryLine(ek, ev, '        ', 2);
        if (line === null) extFrags.delete(ek);
        else extFrags.set(ek, line);
    };

    for (const [k, v] of Object.entries(curObj)) {
        if (k === 'extension_settings' && v && typeof v === 'object' && !Array.isArray(v)) {
            hasExtensionSettings = true;
            for (const [ek, ev] of Object.entries(v)) {
                rebuildExtFrag(ek, ev);
            }
        } else {
            rebuildTopFrag(k, v);
        }
    }

    const renderExtensionSettingsBlock = () => {
        if (extFrags.size === 0) return '    "extension_settings": {}';
        return `    "extension_settings": {\n${Array.from(extFrags.values()).join(',\n')}\n    }`;
    };

    const stitchFullJson = () => {
        const blocks = [];
        for (const k of Object.keys(curObj)) {
            if (k === 'extension_settings' && hasExtensionSettings) {
                blocks.push(renderExtensionSettingsBlock());
            } else {
                const line = topFrags.get(k);
                if (line !== undefined) blocks.push(line);
            }
        }
        if (blocks.length === 0) return '{}';
        return `{\n${blocks.join(',\n')}\n}`;
    };

    return {
        getObject: () => curObj,
        applyPatchAndSerialize(patch) {
            const p = patch && typeof patch === 'object' ? patch : {};
            const nextObj = applySettingsDeltaPatch(curObj, p);
            let patchedKeys = 0;
            const heavyChangedKeys = [];
            const touchedExtKeys = new Set();

            if (Array.isArray(p.del)) {
                for (let i = 0; i < p.del.length; i++) {
                    const k = String(p.del[i]);
                    if (FORBIDDEN_KEYS.has(k) || k === 'extension_settings') continue;
                    topFrags.delete(k);
                    patchedKeys++;
                }
            }
            if (p.set && typeof p.set === 'object' && !Array.isArray(p.set)) {
                for (const [k, v] of Object.entries(p.set)) {
                    if (FORBIDDEN_KEYS.has(k) || k === 'extension_settings' || v === undefined) continue;
                    rebuildTopFrag(k, v);
                    patchedKeys++;
                }
            }

            const hasExtDel = Array.isArray(p.extDel) && p.extDel.length > 0;
            const hasExtSet = p.extSet && typeof p.extSet === 'object' && !Array.isArray(p.extSet) && Object.keys(p.extSet).length > 0;
            const hasExtPathsDel = Array.isArray(p.extPathsDel) && p.extPathsDel.length > 0;
            const hasExtPathsSet = Array.isArray(p.extPathsSet) && p.extPathsSet.length > 0;
            if (hasExtDel || hasExtSet || hasExtPathsDel || hasExtPathsSet) {
                hasExtensionSettings = true;
                if (hasExtDel) {
                    for (let i = 0; i < p.extDel.length; i++) {
                        const ek = String(p.extDel[i]);
                        if (FORBIDDEN_KEYS.has(ek)) continue;
                        extFrags.delete(ek);
                        patchedKeys++;
                    }
                }
                if (hasExtSet) {
                    for (const [ek, ev] of Object.entries(p.extSet)) {
                        if (FORBIDDEN_KEYS.has(ek) || ev === undefined) continue;
                        rebuildExtFrag(ek, ev);
                        const frag = extFrags.get(ek);
                        if (frag && frag.length >= SHADOW_BLOB_THRESHOLD_BYTES) {
                            heavyChangedKeys.push(ek);
                        }
                        patchedKeys++;
                    }
                }
                if (hasExtPathsDel) {
                    for (let i = 0; i < p.extPathsDel.length; i++) {
                        const segs = validateExtPath(p.extPathsDel[i]);
                        if (segs) {
                            touchedExtKeys.add(segs[0]);
                            patchedKeys++;
                        }
                    }
                }
                if (hasExtPathsSet) {
                    for (let i = 0; i < p.extPathsSet.length; i++) {
                        const pair = p.extPathsSet[i];
                        const segs = Array.isArray(pair) ? validateExtPath(pair[0]) : null;
                        if (segs) {
                            touchedExtKeys.add(segs[0]);
                            patchedKeys++;
                        }
                    }
                }
                for (const ek of touchedExtKeys) {
                    const nextExtVal = nextObj.extension_settings?.[ek];
                    if (nextExtVal === undefined) {
                        extFrags.delete(ek);
                    } else {
                        rebuildExtFrag(ek, nextExtVal);
                        const frag = extFrags.get(ek);
                        if (frag && frag.length >= SHADOW_BLOB_THRESHOLD_BYTES && !heavyChangedKeys.includes(ek)) {
                            heavyChangedKeys.push(ek);
                        }
                    }
                }
            }

            curObj = nextObj;
            return {
                obj: curObj,
                serialized: stitchFullJson(),
                patchedKeys,
                heavyChangedKeys,
            };
        },
    };
}

function mirrorHeavySettingsBlobsAsync(userRoot, extSettings, heavyKeys) {
    if (!userRoot || !extSettings || !Array.isArray(heavyKeys) || heavyKeys.length === 0) return;
    setImmediate(async () => {
        const blobDir = path.join(userRoot, '_v9_settings_blobs');
        try {
            await fs.promises.mkdir(blobDir, { recursive: true });
            for (const key of heavyKeys) {
                const safe = String(key).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64);
                const val = extSettings[key];
                if (!safe || val === undefined) continue;
                const target = path.join(blobDir, `${safe}.json`);
                const tmp = `${target}.${process.pid}.${Date.now()}.${++_settingsTmpSeq}.tmp`;
                try {
                    await fs.promises.writeFile(tmp, JSON.stringify(val), 'utf8');
                    await fs.promises.rename(tmp, target);
                } catch {
                    try { await fs.promises.unlink(tmp); } catch {}
                }
            }
        } catch {}
    });
}

/**
 * @param {{ post?: Function }} router
 * @param {Record<string, any>} deps
 */
export function registerV8SettingsPatchRoute(router, deps) {
    if (!router || typeof router.post !== 'function') return;
    router.post('/st-v8-patch', async function (request, response) {
        try {
            const patch = request.body;
            if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
                return response.status(400).json({ error: 'Invalid settings delta patch' });
            }

            const pathToSettings = path.join(request.user.directories.root, deps.SETTINGS_FILE);
            const sharedQueues = getSharedSettingsQueues();
            const prevQueue = sharedQueues.get(pathToSettings) || Promise.resolve();
            const runTask = prevQueue.then(async () => {
                const isMobilePatch = hasAnyMobileRefFast(patch);
                let entry;
                let parsed;
                try {
                    entry = deps.readSettingsCached(pathToSettings);
                } catch (readErr) {
                    if (isMobilePatch) {
                        parsedSettingsCache.delete(pathToSettings);
                        throw new MobileRehydrateError(`Missing or unreadable settings file for mobile delta rehydration: ${readErr?.message || readErr}`);
                    }
                    throw readErr;
                }
                let cached = parsedSettingsCache.get(pathToSettings);
                if (!cached || cached.mtimeMs !== entry.mtimeMs || cached.size !== entry.size) {
                    try {
                        parsed = JSON.parse(entry.raw);
                    } catch (parseErr) {
                        if (isMobilePatch) {
                            parsedSettingsCache.delete(pathToSettings);
                            throw new MobileRehydrateError(`Corrupt settings file for mobile delta rehydration: ${parseErr?.message || parseErr}`);
                        }
                        throw parseErr;
                    }
                    cached = {
                        mtimeMs: entry.mtimeMs,
                        size: entry.size,
                        serializer: createIncrementalSettingsSerializer(parsed),
                    };
                    if (parsedSettingsCache.has(pathToSettings)) {
                        parsedSettingsCache.delete(pathToSettings);
                    } else if (parsedSettingsCache.size >= MAX_PARSED_SETTINGS_CACHE) {
                        parsedSettingsCache.delete(parsedSettingsCache.keys().next().value);
                    }
                    parsedSettingsCache.set(pathToSettings, cached);
                } else {
                    parsedSettingsCache.delete(pathToSettings);
                    parsedSettingsCache.set(pathToSettings, cached);
                }

                let effectivePatch = patch;
                if (isMobilePatch) {
                    try {
                        const rehydrated = rehydrateSettingsDeltaPatch(patch, cached.serializer.getObject());
                        effectivePatch = rehydrated.patch;
                    } catch (rehydErr) {
                        if (rehydErr instanceof MobileRehydrateError || rehydErr?.statusCode === 409) {
                            parsedSettingsCache.delete(pathToSettings);
                        }
                        throw rehydErr;
                    }
                }

                const tSer0 = performance.now();
                const { obj: merged, serialized, patchedKeys, heavyChangedKeys } = cached.serializer.applyPatchAndSerialize(effectivePatch);
                const serializeMs = +(performance.now() - tSer0).toFixed(2);

                try {
                    await deps.writeSettingsCoalesced(pathToSettings, serialized);
                    const updatedEntry = deps.readSettingsCached(pathToSettings);
                    cached.mtimeMs = updatedEntry.mtimeMs;
                    cached.size = updatedEntry.size;
                } catch (writeErr) {
                    parsedSettingsCache.delete(pathToSettings);
                    throw writeErr;
                }

                if (heavyChangedKeys.length > 0 && process.env.ST_V9_DISABLE_SETTINGS_BLOBS !== '1') {
                    mirrorHeavySettingsBlobsAsync(request.user.directories.root, merged.extension_settings, heavyChangedKeys);
                }
                deps.triggerAutoSave?.(request.user.profile.handle);
                return {
                    result: 'ok',
                    patchedKeys,
                    rawBytes: serialized.length,
                    serializeMs,
                };
            });
            const safeTail = runTask.catch(() => {}).finally(() => {
                if (sharedQueues.get(pathToSettings) === safeTail) {
                    sharedQueues.delete(pathToSettings);
                }
            });
            sharedQueues.set(pathToSettings, safeTail);
            const outcome = await runTask;
            return response.json(outcome);
        } catch (err) {
            if (err instanceof MobileRehydrateError || err?.statusCode === 409) {
                return response.status(409).json({
                    error: err.message,
                    code: err.code || 'MOBILE_REHYDRATE_CONFLICT',
                });
            }
            console.error('[ST-LagFix v8 settings patch]', err);
            return response.status(500).json({ error: err?.message || 'Settings patch error' });
        }
    });
}

/**
 * @param {any} req
 * @param {any} res
 * @param {Buffer} buf
 */
export function sendJsonBufFast(req, res, buf) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const ip = req.socket?.remoteAddress || '';
    const isLoopback = !req.headers['x-forwarded-for'] && (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1');
    if (isLoopback) {
        res.statusCode = 200;
        res.setHeader('Content-Length', buf.length);
        return res.end(buf);
    }
    return res.send(buf);
}

/**
 * @returns {Record<string, any> | null | undefined}
 */
export function getSavedServerRamCfg() {
    if (globalThis.__ST_SERVER_RAM_CFG__ !== undefined) return globalThis.__ST_SERVER_RAM_CFG__;
    try {
        const cfgPath = path.join(process.cwd(), 'st-server-ram.json');
        globalThis.__ST_SERVER_RAM_CFG__ = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, 'utf8')) : null;
    } catch {
        globalThis.__ST_SERVER_RAM_CFG__ = null;
    }
    return globalThis.__ST_SERVER_RAM_CFG__;
}

/**
 * @param {string} str
 * @param {number} [minSplitLen]
 * @param {number} [maxChunkLen]
 * @returns {string[] | null}
 */
export function splitTextByParagraphChunks(str, minSplitLen = 8192, maxChunkLen = 3500) {
    if (!str || str.length <= minSplitLen || !str.includes('\n\n')) return null;
    const rawParts = str.split('\n\n');
    if (rawParts.length <= 2) return null;
    const chunks = [];
    let cur = '';
    for (let i = 0; i < rawParts.length; i++) {
        const seg = rawParts[i];
        if (!cur.length) {
            cur = seg;
        } else if (cur.length + 2 + seg.length <= maxChunkLen) {
            cur += '\n\n' + seg;
        } else {
            chunks.push(cur);
            cur = seg;
        }
    }
    if (cur.length || chunks.length === 0) chunks.push(cur);
    return chunks.length > 1 ? chunks : null;
}

/**
 * @param {Map<string, any>} cache
 * @param {{
 *   hasZstd?: boolean,
 *   zstdOpts?: any,
 *   currentBytes?: number,
 *   thresholdBytes?: number,
 *   keepHot?: number,
 *   minEntryBytes?: number,
 * }} [options]
 * @returns {{ totalBytes: number, compressedCount: number, savedBytes: number }}
 */
export function compressColdLruEntries(cache, {
    hasZstd,
    zstdOpts,
    currentBytes = 0,
    thresholdBytes = 0,
    keepHot = 3,
    minEntryBytes = 524288,
} = {}) {
    let totalBytes = currentBytes;
    let compressedCount = 0;
    let savedBytes = 0;
    if (!hasZstd || totalBytes <= thresholdBytes || cache.size <= keepHot) {
        return { totalBytes, compressedCount, savedBytes };
    }
    const limitIdx = cache.size - keepHot;
    let idx = 0;
    for (const [, entry] of cache) {
        if (totalBytes <= thresholdBytes || idx >= limitIdx) break;
        idx++;
        if (!entry || entry.zstd || entry.bytes < minEntryBytes) continue;
        const srcBuf = entry.rawBuf || (typeof entry.raw === 'string' ? Buffer.from(entry.raw, 'utf8') : null);
        if (!srcBuf) continue;
        try {
            const zBuf = zlib.zstdCompressSync(srcBuf, zstdOpts);
            if (zBuf && zBuf.length > 0 && zBuf.length < entry.bytes * 0.72) {
                const saved = entry.bytes - zBuf.length;
                entry.rawBytes = entry.bytes;
                entry.bytes = zBuf.length;
                entry.zstd = true;
                entry.zBuf = zBuf;
                entry.buf = zBuf;
                entry.rawBuf = null;
                entry.raw = null;
                totalBytes = Math.max(0, totalBytes - saved);
                compressedCount++;
                savedBytes += saved;
            }
        } catch {}
    }
    return { totalBytes, compressedCount, savedBytes };
}

/**
 * @param {Buffer} buf
 * @returns {Buffer}
 */
export function stripBomBuf(buf) {
    if (buf && buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) {
        return buf.subarray(3);
    }
    return buf;
}

/**
 * @param {Buffer} buf
 * @returns {string}
 */
export function extractActiveOpenAINameFromBuf(buf) {
    if (!Buffer.isBuffer(buf) || buf.length === 0) return '';
    try {
        const s = stripBomBuf(buf).toString('utf8');
        const len = s.length;
        const skipWs = (i) => {
            while (i < len) {
                const c = s.charCodeAt(i);
                if (c === 32 || c === 9 || c === 10 || c === 13) i++;
                else break;
            }
            return i;
        };
        const readStrEnd = (i) => {
            if (s.charCodeAt(i) !== 34) return -1;
            i++;
            while (i < len) {
                const c = s.charCodeAt(i);
                if (c === 92) {
                    i += 2;
                    continue;
                }
                if (c === 34) return i + 1;
                i++;
            }
            return -1;
        };
        const skipVal = (i) => {
            i = skipWs(i);
            if (i >= len) return -1;
            const c = s.charCodeAt(i);
            if (c === 34) return readStrEnd(i);
            if (c === 123 || c === 91) {
                let depth = 1;
                i++;
                while (i < len && depth > 0) {
                    const ch = s.charCodeAt(i);
                    if (ch === 34) {
                        i = readStrEnd(i);
                        if (i < 0) return -1;
                    } else if (ch === 123 || ch === 91) {
                        depth++;
                        i++;
                    } else if (ch === 125 || ch === 93) {
                        depth--;
                        i++;
                    } else {
                        i++;
                    }
                }
                return depth === 0 ? i : -1;
            }
            while (i < len) {
                const ch = s.charCodeAt(i);
                if (ch === 44 || ch === 125 || ch === 93 || ch === 32 || ch === 9 || ch === 10 || ch === 13) break;
                i++;
            }
            return i;
        };
        const findPropValStart = (objStart, targetKey) => {
            const targetJson = JSON.stringify(targetKey);
            let i = skipWs(objStart);
            if (i >= len || s.charCodeAt(i) !== 123) return -1;
            i = skipWs(i + 1);
            while (i < len) {
                if (s.charCodeAt(i) === 125) return -1;
                if (s.charCodeAt(i) !== 34) return -1;
                const keyEnd = readStrEnd(i);
                if (keyEnd < 0) return -1;
                const rawKey = s.slice(i, keyEnd);
                const isMatch = rawKey === targetJson || (rawKey.includes('\\') && JSON.parse(rawKey) === targetKey);
                i = skipWs(keyEnd);
                if (s.charCodeAt(i) !== 58) return -1;
                const valStart = skipWs(i + 1);
                if (isMatch) return valStart;
                i = skipVal(valStart);
                if (i < 0) return -1;
                i = skipWs(i);
                const sep = s.charCodeAt(i);
                if (sep === 44) {
                    i = skipWs(i + 1);
                    continue;
                }
                return -1;
            }
            return -1;
        };
        const oaiStart = findPropValStart(0, 'oai_settings');
        if (oaiStart < 0) return '';
        const presetStart = findPropValStart(oaiStart, 'preset_settings_openai');
        if (presetStart < 0 || s.charCodeAt(presetStart) !== 34) return '';
        const presetEnd = readStrEnd(presetStart);
        if (presetEnd < 0) return '';
        const parsed = JSON.parse(s.slice(presetStart, presetEnd));
        return typeof parsed === 'string' ? parsed : '';
    } catch {}
    return '';
}

/**
 * @param {string} raw
 * @returns {string}
 */
export function extractActiveOpenAIName(raw) {
    if (typeof raw !== 'string' || !raw) return '';
    return extractActiveOpenAINameFromBuf(Buffer.from(raw, 'utf8'));
}

function getSettingsEntryRawStr(entry) {
    if (typeof entry._raw === 'string') return entry._raw;
    entry._raw = entry.rawBuf.toString('utf8');
    return entry._raw;
}

function getSettingsEntryEscapedBuf(entry) {
    if (entry._escapedBuf) return entry._escapedBuf;
    entry._escapedBuf = Buffer.from(JSON.stringify(getSettingsEntryRawStr(entry)), 'utf8');
    return entry._escapedBuf;
}

function getSettingsEntrySha256(entry) {
    if (entry._sha256) return entry._sha256;
    entry._sha256 = typeof crypto.hash === 'function'
        ? crypto.hash('sha256', entry.rawBuf, 'hex')
        : crypto.createHash('sha256').update(entry.rawBuf).digest('hex');
    return entry._sha256;
}

function buildSettingsDirsSig(dirs, isLazy, activeOpenAIName) {
    const dirPaths = [
        dirs.novelAI_Settings, dirs.openAI_Settings, dirs.textGen_Settings, dirs.koboldAI_Settings,
        dirs.worlds, dirs.themes, dirs.movingUI, dirs.quickreplies,
        dirs.instruct, dirs.context, dirs.sysprompt, dirs.reasoning,
    ];
    let sig = '';
    for (let i = 0; i < dirPaths.length; i++) {
        try { sig += '|' + fs.statSync(dirPaths[i]).mtimeMs; } catch { sig += '|0'; }
    }
    if (isLazy && activeOpenAIName) {
        try {
            const oaiFile = path.join(dirs.openAI_Settings, `${activeOpenAIName}.json`);
            const ost = fs.statSync(oaiFile);
            sig += `|oai:${ost.mtimeMs}:${ost.size}`;
        } catch {
            sig += '|oai:0';
        }
    }
    return sig;
}

/**
 * @param {{
 *   writeFileAtomicSync?: any,
 *   getUserDirectories?: any,
 *   getSettingsBackupFilePrefix?: any,
 *   generateTimestamp?: any,
 *   removeOldBackups?: any,
 *   settingsFile?: string,
 * }} [options]
 */
export function createSettingsBufferStore({
    writeFileAtomicSync,
    getUserDirectories,
    getSettingsBackupFilePrefix,
    generateTimestamp,
    removeOldBackups,
    settingsFile,
} = {}) {
    const ramCache = new Map();
    const restBufCache = new Map();
    const respBufCache = new Map();
    const backupHashCache = new Map();
    const writeState = new Map();

    globalThis.__ST_SETTINGS_RESP_EPOCH__ = (globalThis.__ST_SETTINGS_RESP_EPOCH__ || 0);
    globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__ = () => {
        globalThis.__ST_SETTINGS_RESP_EPOCH__ = (globalThis.__ST_SETTINGS_RESP_EPOCH__ || 0) + 1;
        restBufCache.clear();
        respBufCache.clear();
    };

    const getRawStr = getSettingsEntryRawStr;
    const getEscapedBuf = getSettingsEntryEscapedBuf;
    const getSha256 = getSettingsEntrySha256;
    const buildDirsSig = buildSettingsDirsSig;

    const evictRespForPath = (filePath) => {
        for (const k of respBufCache.keys()) {
            if (k.startsWith(filePath + '|')) respBufCache.delete(k);
        }
    };

    const readCached = (filePath) => {
        const st = fs.statSync(filePath);
        const hit = ramCache.get(filePath);
        if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size && hit.rawBuf) {
            return hit;
        }
        const rawBuf = fs.readFileSync(filePath);
        let isValidJson = false;
        let activeOpenAIName = '';
        try {
            const cleanRaw = stripBomBuf(rawBuf).toString('utf8');
            const parsedCheck = JSON.parse(cleanRaw);
            isValidJson = Boolean(parsedCheck && typeof parsedCheck === 'object' && !Array.isArray(parsedCheck));
            if (isValidJson && typeof parsedCheck.oai_settings?.preset_settings_openai === 'string') {
                activeOpenAIName = parsedCheck.oai_settings.preset_settings_openai;
            }
        } catch {
            isValidJson = false;
        }
        const entry = {
            mtimeMs: st.mtimeMs,
            size: st.size,
            rawBuf,
            isValidJson,
            _raw: null,
            _escapedBuf: null,
            _sha256: null,
            activeOpenAIName,
            get raw() { return getRawStr(this); },
            get sha256() { return getSha256(this); },
        };
        ramCache.set(filePath, entry);
        evictRespForPath(filePath);
        return entry;
    };

    const writeCoalesced = (filePath, bodyOrRaw) => {
        let state = writeState.get(filePath);
        if (!state) {
            state = { running: false, latestBody: null, waiters: [] };
            writeState.set(filePath, state);
        }
        state.latestBody = bodyOrRaw;
        return new Promise((resolve, reject) => {
            state.waiters.push({ resolve, reject });
            if (state.running) return;
            state.running = true;
            (async () => {
                try {
                    while (state.latestBody !== null) {
                        const curBody = state.latestBody;
                        state.latestBody = null;
                        const curWaiters = state.waiters;
                        state.waiters = [];
                        try {
                            const rawBuf = Buffer.isBuffer(curBody)
                                ? curBody
                                : Buffer.from(typeof curBody === 'string' ? curBody : JSON.stringify(curBody, null, 4), 'utf8');
                            try {
                                const checkObj = JSON.parse(stripBomBuf(rawBuf).toString('utf8'));
                                if (!checkObj || typeof checkObj !== 'object' || Array.isArray(checkObj)) {
                                    throw new Error('Settings payload must be a JSON object');
                                }
                                if (hasAnyMobileRefFast(checkObj)) {
                                    throw new MobileRehydrateError('Refusing to persist unresolved mobile reference to settings.json');
                                }
                            } catch (parseErr) {
                                for (let i = 0; i < curWaiters.length; i++) curWaiters[i].reject(parseErr);
                                continue;
                            }
                            const existingCached = ramCache.get(filePath);
                            if (existingCached && existingCached.rawBuf && existingCached.rawBuf.equals(rawBuf)) {
                                for (let i = 0; i < curWaiters.length; i++) curWaiters[i].resolve();
                                continue;
                            }
                            const tmpPath = `${filePath}.sttmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}`;
                            try {
                                await fs.promises.writeFile(tmpPath, rawBuf);
                                await fs.promises.rename(tmpPath, filePath);
                            } catch {
                                try { await fs.promises.unlink(tmpPath); } catch {}
                                writeFileAtomicSync(filePath, rawBuf);
                            }
                            try {
                                const fst = await fs.promises.stat(filePath);
                                const activeOpenAIName = (typeof curBody === 'object' && !Buffer.isBuffer(curBody) && curBody ? curBody?.oai_settings?.preset_settings_openai : '') || extractActiveOpenAINameFromBuf(rawBuf);
                                ramCache.set(filePath, {
                                    mtimeMs: fst.mtimeMs,
                                    size: fst.size,
                                    rawBuf,
                                    isValidJson: true,
                                    _raw: typeof curBody === 'string' ? curBody : null,
                                    _escapedBuf: null,
                                    _sha256: null,
                                    activeOpenAIName,
                                    get raw() { return getRawStr(this); },
                                    get sha256() { return getSha256(this); },
                                });
                                evictRespForPath(filePath);
                            } catch {
                                ramCache.delete(filePath);
                                evictRespForPath(filePath);
                            }
                            for (let i = 0; i < curWaiters.length; i++) curWaiters[i].resolve();
                        } catch (writeErr) {
                            for (let i = 0; i < curWaiters.length; i++) curWaiters[i].reject(writeErr);
                        }
                    }
                } finally {
                    state.running = false;
                    if (state.latestBody === null && state.waiters.length === 0) {
                        writeState.delete(filePath);
                    }
                }
            })();
        });
    };

    const getFileSha256Cached = async (filePath, st) => {
        const ramHit = ramCache.get(filePath);
        if (ramHit && ramHit.mtimeMs === st.mtimeMs && ramHit.size === st.size) {
            return ramHit.sha256;
        }
        const hit = backupHashCache.get(filePath);
        if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
            return hit.sha256;
        }
        const sha256 = await new Promise((resolve, reject) => {
            const h = crypto.createHash('sha256');
            const rs = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 });
            rs.on('data', (chunk) => h.update(chunk));
            rs.on('error', reject);
            rs.on('end', () => resolve(h.digest('hex')));
        });
        if (backupHashCache.size >= 64) backupHashCache.delete(backupHashCache.keys().next().value);
        backupHashCache.set(filePath, { mtimeMs: st.mtimeMs, size: st.size, sha256 });
        return sha256;
    };

    const backupUserSettingsAsync = async (handle, shouldPreventDuplicates) => {
        const userDirectories = getUserDirectories(handle);
        try { await fs.promises.access(userDirectories.root); } catch { return; }
        const sourceFile = path.join(userDirectories.root, /** @type {string} */ (settingsFile));
        let srcStat;
        try { srcStat = await fs.promises.stat(sourceFile); } catch { return; }
        if (shouldPreventDuplicates) {
            try {
                const prefix = getSettingsBackupFilePrefix(handle);
                const entries = await fs.promises.readdir(userDirectories.backups);
                let latestName = null;
                for (let i = 0; i < entries.length; i++) {
                    const name = entries[i];
                    if (name.startsWith(prefix) && (latestName === null || name > latestName)) {
                        latestName = name;
                    }
                }
                if (latestName) {
                    const latestFull = path.join(userDirectories.backups, latestName);
                    const latestStat = await fs.promises.stat(latestFull);
                    if (latestStat.size === srcStat.size) {
                        const [h1, h2] = await Promise.all([
                            getFileSha256Cached(latestFull, latestStat),
                            getFileSha256Cached(sourceFile, srcStat),
                        ]);
                        if (h1 === h2) return;
                    }
                }
            } catch {}
        }
        const backupFile = path.join(userDirectories.backups, `${getSettingsBackupFilePrefix(handle)}${generateTimestamp()}.json`);
        await fs.promises.mkdir(userDirectories.backups, { recursive: true });
        await fs.promises.copyFile(sourceFile, backupFile);
        removeOldBackups(userDirectories.backups, `settings_${handle}`);
    };

    return {
        ramCache,
        restBufCache,
        respBufCache,
        getRawStr,
        getEscapedBuf,
        buildDirsSig,
        evictRespForPath,
        readCached,
        writeCoalesced,
        backupUserSettingsAsync,
    };
}

function detectThumbContentType(buf) {
    const isPng = buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50;
    const isWebp = buf.length >= 12 && buf[0] === 0x52 && buf[8] === 0x57;
    return isPng ? 'image/png' : (isWebp ? 'image/webp' : 'image/jpeg');
}

const THUMB_WEBP_MIN_BYTES = 6144;
const THUMB_WEBP_MAX_ENTRIES = 192;
const THUMB_WEBP_MAX_BYTES = 8 * 1024 * 1024;
const THUMB_WEBP_RATIO_CAP = 0.88;
const THUMB_WEBP_QUALITY = 82;
const THUMB_WEBP_MAX_CONCURRENT = 2;

/** @type {Map<string, { buf: Buffer | null, bytes: number, etag: string, filePath: string }>} */
const thumbWebpCache = new Map();
/** @type {Map<string, Promise<{ buf: Buffer, contentType: string, etag: string, isWebp: boolean, varyAccept: boolean }>>} */
const thumbWebpInFlight = new Map();
let thumbWebpUsedBytes = 0;
let thumbWebpHits = 0;
let thumbWebpMisses = 0;
let thumbWebpActiveJobs = 0;
let thumbWebpEpoch = 0;
/** @type {Promise<any> | null} */
let defaultThumbJimpPromise = null;

/**
 * @param {string | undefined} [filePath]
 * @returns {void}
 */
export function clearThumbWebpCache(filePath) {
    thumbWebpEpoch++;
    if (!filePath) {
        thumbWebpCache.clear();
        thumbWebpUsedBytes = 0;
        thumbWebpHits = 0;
        thumbWebpMisses = 0;
        return;
    }
    const prefix = `${filePath}:`;
    for (const [key, val] of thumbWebpCache) {
        if (val.filePath === filePath || key.startsWith(prefix)) {
            thumbWebpUsedBytes = Math.max(0, thumbWebpUsedBytes - val.bytes);
            thumbWebpCache.delete(key);
        }
    }
}

/**
 * @returns {{ entries: number, usedBytes: number, maxEntries: number, maxBytes: number, hits: number, misses: number }}
 */
export function getThumbWebpCacheStats() {
    return {
        entries: thumbWebpCache.size,
        usedBytes: thumbWebpUsedBytes,
        maxEntries: THUMB_WEBP_MAX_ENTRIES,
        maxBytes: THUMB_WEBP_MAX_BYTES,
        hits: thumbWebpHits,
        misses: thumbWebpMisses,
    };
}

/**
 * @param {string | string[] | undefined} acceptHeader
 * @returns {boolean}
 */
function acceptsWebpHeader(acceptHeader) {
    const raw = (Array.isArray(acceptHeader) ? acceptHeader.join(',') : String(acceptHeader || '')).toLowerCase();
    if (!raw || !raw.includes('image/webp')) return false;
    for (const part of raw.split(',')) {
        const [mime, ...params] = part.trim().split(';');
        if (mime.trim() !== 'image/webp') continue;
        const qParam = params.find((p) => /^q\s*=/.test(p.trim()));
        if (qParam) {
            const qVal = Number(qParam.split('=')[1]);
            if (!Number.isFinite(qVal) || qVal <= 0) return false;
        }
        return true;
    }
    return false;
}

/**
 * @param {Buffer} buf
 * @returns {boolean}
 */
function isAnimatedPngThumb(buf) {
    if (
        !Buffer.isBuffer(buf)
        || buf.length < 24
        || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47
        || buf[4] !== 0x0d || buf[5] !== 0x0a || buf[6] !== 0x1a || buf[7] !== 0x0a
    ) {
        return false;
    }
    let offset = 8;
    while (offset + 8 <= buf.length) {
        const chunkLen = buf.readUInt32BE(offset);
        const chunkType = buf.subarray(offset + 4, offset + 8).toString('latin1');
        if (chunkType === 'acTL') return true;
        if (chunkType === 'IDAT' || chunkType === 'IEND') break;
        const nextOffset = offset + 12 + chunkLen;
        if (chunkLen > buf.length || nextOffset <= offset) break;
        offset = nextOffset;
    }
    return false;
}

/**
 * @param {string | undefined} baseEtag
 * @returns {string}
 */
function buildThumbWebpEtag(baseEtag) {
    const raw = String(baseEtag || '');
    if (!raw) return '';
    if (raw.endsWith('"')) return `${raw.slice(0, -1)}-w"`;
    return `${raw}-w`;
}

/**
 * @param {string} key
 * @param {Buffer | null} buf
 * @param {string} etag
 * @param {string} filePath
 */
function putThumbWebpCache(key, buf, etag, filePath) {
    const bytes = buf ? buf.length : 0;
    if (bytes > THUMB_WEBP_MAX_BYTES) return;
    const prev = thumbWebpCache.get(key);
    if (prev) {
        thumbWebpUsedBytes = Math.max(0, thumbWebpUsedBytes - prev.bytes);
        thumbWebpCache.delete(key);
    }
    while (
        thumbWebpCache.size > 0
        && (thumbWebpCache.size >= THUMB_WEBP_MAX_ENTRIES || (thumbWebpUsedBytes + bytes) > THUMB_WEBP_MAX_BYTES)
    ) {
        const oldestKey = thumbWebpCache.keys().next().value;
        if (oldestKey === undefined) break;
        const oldest = thumbWebpCache.get(oldestKey);
        thumbWebpUsedBytes = Math.max(0, thumbWebpUsedBytes - (oldest?.bytes || 0));
        thumbWebpCache.delete(oldestKey);
    }
    thumbWebpCache.set(key, { buf, bytes, etag, filePath });
    thumbWebpUsedBytes += bytes;
}

/**
 * @returns {Promise<any>}
 */
function loadDefaultThumbJimp() {
    if (defaultThumbJimpPromise) return defaultThumbJimpPromise;
    defaultThumbJimpPromise = (async () => {
        const candidates = [
            new URL('./jimp.js', import.meta.url).href,
            pathToFileURL(path.join(process.cwd(), 'src', 'jimp.js')).href,
        ];
        for (const href of candidates) {
            try {
                const mod = await import(href);
                const Jimp = mod?.Jimp || mod?.default;
                if (Jimp && typeof Jimp.read === 'function') return Jimp;
            } catch {}
        }
        return null;
    })();
    return defaultThumbJimpPromise;
}

/**
 * Lazily transcodes eligible `/thumbnail` PNG/JPEG buffers to in-memory WebP for non-loopback LAN clients.
 * Bypasses PC loopback with 0 overhead and never mutates any disk file.
 * @param {{ buf: Buffer, contentType?: string, etag?: string, path?: string, mtimeMs?: number, size?: number } | null | undefined} entry
 * @param {any} req
 * @param {(() => Promise<any>) | null} [jimpLoader]
 * @returns {Promise<{ buf: Buffer, contentType: string, etag: string, isWebp: boolean, varyAccept: boolean }>}
 */
export async function maybeEncodeThumbWebp(entry, req, jimpLoader = null) {
    const origBuf = entry?.buf;
    const origContentType = String(entry?.contentType || (Buffer.isBuffer(origBuf) ? detectThumbContentType(origBuf) : 'application/octet-stream'));
    const origEtag = String(entry?.etag || '');
    const passthrough = (varyAccept = false) => ({
        buf: /** @type {Buffer} */ (origBuf),
        contentType: origContentType,
        etag: origEtag,
        isWebp: false,
        varyAccept,
    });

    if (process.env.ST_V8_DISABLE_THUMB_WEBP === '1') return passthrough(false);
    if (!entry || !Buffer.isBuffer(origBuf) || origBuf.length < THUMB_WEBP_MIN_BYTES) return passthrough(false);

    const ip = String(req?.socket?.remoteAddress || req?.ip || '');
    const isLoopback = !req?.headers?.['x-forwarded-for']
        && (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1');
    if (isLoopback) return passthrough(false);

    const ct = origContentType.toLowerCase();
    if (ct !== 'image/png' && ct !== 'image/jpeg') return passthrough(false);
    if (ct === 'image/png' && isAnimatedPngThumb(origBuf)) return passthrough(false);
    if (!acceptsWebpHeader(req?.headers?.accept ?? req?.headers?.Accept)) return passthrough(true);

    const filePath = String(entry.path || '');
    const keyBase = filePath || origEtag || 'thumb';
    const cacheKey = `${keyBase}:${entry.mtimeMs ?? 0}:${entry.size ?? origBuf.length}`;

    const cached = thumbWebpCache.get(cacheKey);
    if (cached) {
        thumbWebpCache.delete(cacheKey);
        thumbWebpCache.set(cacheKey, cached);
        thumbWebpHits++;
        if (cached.buf) {
            return {
                buf: cached.buf,
                contentType: 'image/webp',
                etag: cached.etag || buildThumbWebpEtag(origEtag),
                isWebp: true,
                varyAccept: true,
            };
        }
        return passthrough(true);
    }

    const shared = thumbWebpInFlight.get(cacheKey);
    if (shared) return shared;
    if (thumbWebpActiveJobs >= THUMB_WEBP_MAX_CONCURRENT) return passthrough(true);

    thumbWebpMisses++;
    thumbWebpActiveJobs++;
    const epoch = thumbWebpEpoch;
    const job = (async () => {
        try {
            const Jimp = typeof jimpLoader === 'function' ? await jimpLoader() : await loadDefaultThumbJimp();
            if (!Jimp || typeof Jimp.read !== 'function') return passthrough(false);
            const image = await Jimp.read(origBuf);
            const webpBuf = await image.getBuffer('image/webp', { quality: THUMB_WEBP_QUALITY });
            if (!Buffer.isBuffer(webpBuf) || webpBuf.length === 0 || webpBuf.length >= origBuf.length * THUMB_WEBP_RATIO_CAP) {
                if (epoch === thumbWebpEpoch) putThumbWebpCache(cacheKey, null, origEtag, filePath);
                return passthrough(true);
            }
            const webpEtag = buildThumbWebpEtag(origEtag);
            if (epoch === thumbWebpEpoch) putThumbWebpCache(cacheKey, webpBuf, webpEtag, filePath);
            return {
                buf: webpBuf,
                contentType: 'image/webp',
                etag: webpEtag,
                isWebp: true,
                varyAccept: true,
            };
        } catch {
            if (epoch === thumbWebpEpoch) putThumbWebpCache(cacheKey, null, origEtag, filePath);
            return passthrough(true);
        } finally {
            thumbWebpActiveJobs = Math.max(0, thumbWebpActiveJobs - 1);
            thumbWebpInFlight.delete(cacheKey);
        }
    })();

    thumbWebpInFlight.set(cacheKey, job);
    return job;
}

/**
 * @param {{ cache?: Map<string, any>, calcMaxBytes?: ((mb: number) => number) | null }} [options]
 */
export function createThumbRamCache({ cache = new Map(), calcMaxBytes } = {}) {
    const missingCache = new Map();
    const resolveMaxBytes = typeof calcMaxBytes === 'function'
        ? calcMaxBytes
        : (mb) => (process.platform === 'android'
            ? Math.max(12, Math.min(64, Math.round(mb * 0.03)))
            : Math.max(16, Math.min(512, Math.round(mb * 0.04)))) * 1024 * 1024;
    const capMbLimit = process.platform === 'android' ? 96 : 512;

    let usedBytes = 0;
    let hits = 0;
    let misses = 0;
    let maxBytes = (() => {
        const cfg = getSavedServerRamCfg();
        if (cfg?.mode === 'custom' && Number.isFinite(Number(cfg.caches?.thumbnailsMB))) {
            return Math.max(0, Math.min(capMbLimit, Math.round(Number(cfg.caches.thumbnailsMB)))) * 1024 * 1024;
        }
        const defaultBudget = Number(process.env.ST_SERVER_RAM_BUDGET_MB) || Math.round((os.totalmem() / 1048576) * 0.25);
        return resolveMaxBytes(defaultBudget);
    })();

    const evictToCap = () => {
        if (maxBytes <= 0) {
            cache.clear();
            usedBytes = 0;
            return;
        }
        while (usedBytes > maxBytes && cache.size > 0) {
            const k = cache.keys().next().value;
            const prev = cache.get(k);
            usedBytes = Math.max(0, usedBytes - (prev?.size || 0));
            cache.delete(k);
        }
    };

    const invalidate = (p) => {
        missingCache.clear();
        clearThumbWebpCache(p);
        const prev = cache.get(p);
        if (prev) {
            usedBytes = Math.max(0, usedBytes - prev.size);
            cache.delete(p);
        }
    };

    const readEntry = (filePath) => {
        const st = fs.statSync(filePath);
        const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
        if (maxBytes <= 0) {
            const buf = fs.readFileSync(filePath);
            return { path: filePath, mtimeMs: st.mtimeMs, size: buf.length, buf, etag, contentType: detectThumbContentType(buf) };
        }
        const hit = cache.get(filePath);
        if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
            cache.delete(filePath);
            cache.set(filePath, hit);
            hits++;
            return hit;
        }
        misses++;
        const buf = fs.readFileSync(filePath);
        const contentType = detectThumbContentType(buf);
        const entry = { path: filePath, mtimeMs: st.mtimeMs, size: buf.length, buf, etag, contentType };
        if (buf.length > 0 && buf.length <= Math.min(2 * 1024 * 1024, maxBytes)) {
            if (hit) {
                usedBytes = Math.max(0, usedBytes - hit.size);
                cache.delete(filePath);
            }
            while (usedBytes + buf.length > maxBytes && cache.size > 0) {
                const k = cache.keys().next().value;
                const prev = cache.get(k);
                usedBytes = Math.max(0, usedBytes - (prev?.size || 0));
                cache.delete(k);
            }
            cache.set(filePath, entry);
            usedBytes += buf.length;
        }
        return entry;
    };

    const readBuffer = (filePath) => readEntry(filePath).buf;

    const bus = {
        getStats: () => ({
            usedBytes,
            maxBytes,
            entries: cache.size,
            hits,
            misses,
        }),
        setBudgetMB: (mb) => {
            maxBytes = resolveMaxBytes(mb);
            evictToCap();
        },
        setDirectCap: (mb) => {
            maxBytes = Math.max(0, Math.min(capMbLimit, Math.round(Number(mb) || 0))) * 1024 * 1024;
            evictToCap();
        },
        clear: () => {
            cache.clear();
            missingCache.clear();
            clearThumbWebpCache();
            usedBytes = 0;
            hits = 0;
            misses = 0;
        },
    };

    return {
        cache,
        missingCache,
        invalidate,
        readEntry,
        readBuffer,
        bus,
    };
}

/**
 * @param {{ calcMaxBytes?: ((mb: number) => number) | null, writeFileAtomicSync?: any }} [options]
 */
export function createOaiPresetRamCache({ calcMaxBytes, writeFileAtomicSync } = {}) {
    const cache = new Map();
    const writeQueues = new Map();
    const resolveMaxBytes = typeof calcMaxBytes === 'function'
        ? calcMaxBytes
        : (mb) => (process.platform === 'android'
            ? Math.max(16, Math.min(96, Math.round(mb * 0.04)))
            : Math.max(32, Math.min(1024, Math.round(mb * 0.06)))) * 1024 * 1024;
    const capMbLimit = process.platform === 'android' ? 128 : 1024;

    let usedBytes = 0;
    let hits = 0;
    let misses = 0;
    let maxBytes = (() => {
        const cfg = getSavedServerRamCfg();
        if (cfg?.mode === 'custom' && Number.isFinite(Number(cfg.caches?.presetsMB))) {
            return Math.max(0, Math.min(capMbLimit, Math.round(Number(cfg.caches.presetsMB)))) * 1024 * 1024;
        }
        const defaultBudget = Number(process.env.ST_SERVER_RAM_BUDGET_MB) || Math.round((os.totalmem() / 1048576) * 0.25);
        return resolveMaxBytes(defaultBudget);
    })();

    const invalidate = (p) => {
        const prev = cache.get(p);
        if (prev) {
            usedBytes = Math.max(0, usedBytes - prev.bytes);
            cache.delete(p);
        }
        try { globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__?.(); } catch {}
    };

    const readCached = (fullpath, st) => {
        if (maxBytes <= 0) {
            return fs.readFileSync(fullpath);
        }
        const stat = st || fs.statSync(fullpath);
        const hit = cache.get(fullpath);
        if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) {
            cache.delete(fullpath);
            cache.set(fullpath, hit);
            hits++;
            return hit.rawBuf || Buffer.from(hit.raw, 'utf8');
        }
        misses++;
        const rawBuf = fs.readFileSync(fullpath);
        const bytes = rawBuf.length;
        if (bytes > 0 && bytes <= maxBytes * 0.65) {
            invalidate(fullpath);
            while (usedBytes + bytes > maxBytes && cache.size > 0) {
                invalidate(cache.keys().next().value);
            }
            cache.set(fullpath, { mtimeMs: stat.mtimeMs, size: stat.size, bytes, rawBuf });
            usedBytes += bytes;
        }
        return rawBuf;
    };

    const writeAtomic = (fullpath, jsonStr) => {
        const prev = writeQueues.get(fullpath) || Promise.resolve();
        const next = prev.catch(() => {}).then(async () => {
            const tmpPath = `${fullpath}.sttmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}`;
            try {
                await fs.promises.writeFile(tmpPath, jsonStr, 'utf-8');
                await fs.promises.rename(tmpPath, fullpath);
            } catch {
                try { await fs.promises.unlink(tmpPath); } catch {}
                writeFileAtomicSync(fullpath, jsonStr, 'utf-8');
            }
        });
        writeQueues.set(fullpath, next);
        next.finally(() => {
            if (writeQueues.get(fullpath) === next) writeQueues.delete(fullpath);
        }).catch(() => {});
        return next;
    };

    const updateAfterSave = async (resolved, fullpath, isOpenAiDir, rawBuf) => {
        if (isOpenAiDir && maxBytes > 0) {
            try {
                const st = await fs.promises.stat(fullpath);
                const bytes = rawBuf.length;
                if (bytes > 0 && bytes <= maxBytes * 0.65) {
                    invalidate(resolved);
                    while (usedBytes + bytes > maxBytes && cache.size > 0) {
                        invalidate(cache.keys().next().value);
                    }
                    cache.set(resolved, { mtimeMs: st.mtimeMs, size: st.size, bytes, rawBuf });
                    usedBytes += bytes;
                } else {
                    invalidate(resolved);
                }
            } catch {
                invalidate(resolved);
            }
        } else {
            invalidate(resolved);
        }
    };

    const bus = {
        getStats: () => ({
            usedBytes,
            maxBytes,
            entries: cache.size,
            hits,
            misses,
        }),
        setBudgetMB: (mb) => {
            maxBytes = resolveMaxBytes(mb);
            while (usedBytes > maxBytes && cache.size > 0) {
                invalidate(cache.keys().next().value);
            }
        },
        setDirectCap: (mb) => {
            maxBytes = Math.max(0, Math.min(capMbLimit, Math.round(Number(mb) || 0))) * 1024 * 1024;
            if (maxBytes <= 0) {
                cache.clear();
                usedBytes = 0;
                return;
            }
            while (usedBytes > maxBytes && cache.size > 0) {
                invalidate(cache.keys().next().value);
            }
        },
        clear: () => {
            cache.clear();
            usedBytes = 0;
            hits = 0;
            misses = 0;
        },
    };

    return {
        cache,
        writeQueues,
        bus,
        invalidate,
        readCached,
        writeAtomic,
        updateAfterSave,
    };
}

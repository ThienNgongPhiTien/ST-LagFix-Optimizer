import fs from 'node:fs';
import path from 'node:path';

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
                const entry = deps.readSettingsCached(pathToSettings);
                let cached = parsedSettingsCache.get(pathToSettings);
                if (!cached || cached.mtimeMs !== entry.mtimeMs || cached.size !== entry.size) {
                    const parsed = JSON.parse(entry.raw);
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

                const tSer0 = performance.now();
                const { obj: merged, serialized, patchedKeys, heavyChangedKeys } = cached.serializer.applyPatchAndSerialize(patch);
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
            console.error('[ST-LagFix v8 settings patch]', err);
            return response.status(500).json({ error: err?.message || 'Settings patch error' });
        }
    });
}

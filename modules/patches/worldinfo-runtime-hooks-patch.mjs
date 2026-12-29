// @ts-check
import { findFunctionBlock } from '../structural-patcher.mjs';

/**
 * Applies World Info client runtime hooks (in-flight deduplication, cache poisoning guards, overwrite race fix, fast clone/sort, quiet hot-loop log, scroller cache, batch token warmup).
 * @param {string} out
 * @returns {{ content: string, didChange: boolean }}
 */
export function applyWorldInfoRuntimeHooks(out) {
    let didChange = false;
        // Part M (v6.1.0 / v14.0.1): In-flight deduplication + missing-file/generation guards in loadWorldInfo()
        const makeWiLoadNew = (/** @type {boolean} */ withMigrate) => `// [ST-LagFix v6.1.0 / v14.0.1] _stWiInFlightV61 _stWiSafeCacheV1401
const _stWiInFlight = new Map();
const _stWiCacheGen = new Map();
function _stBumpWiCacheGen(name) {
    if (!name) return;
    _stWiCacheGen.set(name, (_stWiCacheGen.get(name) || 0) + 1);
    _stWiInFlight.delete(name);
}
export async function loadWorldInfo(name) {
    if (!name) {
        return;
    }

    if (worldInfoCache.has(name)) {
        return worldInfoCache.get(name);
    }

    const _pending = _stWiInFlight.get(name);
    if (_pending) {
        const _res = await _pending;
        if (_res?.cached && worldInfoCache.has(name)) return worldInfoCache.get(name);
        if (_res?.ok && _res.data) return { ..._res.data, entries: { ...(_res.data.entries || {}) } };
        return null;
    }

    const _startGen = _stWiCacheGen.get(name) || 0;
    const _req = (async () => {
        const response = await fetch('/api/worldinfo/get', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({ name: name }),
            cache: 'no-cache',
        });

        if (response.ok) {
            const _isMissing = response.headers?.get?.('X-ST-WI-Missing') === '1';
            const data = await response.json();
            const _entryCount = data?.entries && typeof data.entries === 'object' ? Object.keys(data.entries).length : 0;
            const _unlistedEmpty = _entryCount === 0 && Array.isArray(world_names) && !world_names.includes(name);
            if (_isMissing || _unlistedEmpty) {
                return { ok: true, cached: false, data };
            }
            if ((_stWiCacheGen.get(name) || 0) !== _startGen) {
                return { ok: true, cached: worldInfoCache.has(name), data: worldInfoCache.has(name) ? worldInfoCache.get(name) : data };
            }
${withMigrate ? '            migrateWorldInfoData(name, data);\n' : ''}            worldInfoCache.set(name, data);
            return { ok: true, cached: true, data };
        }
        return { ok: false, cached: false, data: null };
    })();
    _stWiInFlight.set(name, _req);
    try {
        const _res = await _req;
        if (!_res?.ok) return null;
        if (_res.cached && worldInfoCache.has(name)) return worldInfoCache.get(name);
        return _res.data;
    } finally {
        if (_stWiInFlight.get(name) === _req) _stWiInFlight.delete(name);
    }
}`;
        if (!out.includes('_stWiInFlightV61')) {
            const wiLoadOld = `export async function loadWorldInfo(name) {
    if (!name) {
        return;
    }

    if (worldInfoCache.has(name)) {
        return worldInfoCache.get(name);
    }

    const response = await fetch('/api/worldinfo/get', {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify({ name: name }),
        cache: 'no-cache',
    });

    if (response.ok) {
        const data = await response.json();
        worldInfoCache.set(name, data);
        return data;
    }

    return null;
}`;
            const wiLoadOldV120 = `export async function loadWorldInfo(name) {
    if (!name) {
        return;
    }

    if (worldInfoCache.has(name)) {
        return worldInfoCache.get(name);
    }

    const response = await fetch('/api/worldinfo/get', {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify({ name: name }),
        cache: 'no-cache',
    });

    if (response.ok) {
        const data = await response.json();
        migrateWorldInfoData(name, data);
        worldInfoCache.set(name, data);
        return data;
    }

    return null;
}`;
            if (out.includes(wiLoadOldV120)) {
                out = out.replace(wiLoadOldV120, makeWiLoadNew(true));
                didChange = true;
            } else if (out.includes(wiLoadOld)) {
                out = out.replace(wiLoadOld, makeWiLoadNew(false));
                didChange = true;
            }
        } else if (!out.includes('_stWiSafeCacheV1401')) {
            const oldHdr = '// [ST-LagFix v6.1.0] _stWiInFlightV61\nconst _stWiInFlight = new Map();\n';
            const fnLoad = findFunctionBlock(out, 'loadWorldInfo');
            if (fnLoad) {
                const withMigrate = fnLoad.bodyText.includes('migrateWorldInfoData(name, data);');
                let nextOut = out.slice(0, fnLoad.start) + makeWiLoadNew(withMigrate) + out.slice(fnLoad.end);
                nextOut = nextOut.replace(oldHdr, '');
                out = nextOut;
                didChange = true;
            }
        }

        // Part M2 (v14.0.1): Guard saveWorldInfo/deleteWorldInfo/importWorldInfo/createNewWorldInfo/importEmbeddedWorldInfo against stale cache & un-awaited overwrite races
        const fnSaveWi = findFunctionBlock(out, 'saveWorldInfo');
        if (fnSaveWi && !fnSaveWi.bodyText.includes('_stBumpWiCacheGen(name)')) {
            const updatedSave = fnSaveWi.fullText.replace(
                /([ \t]*)(if \(!data\.__stV9PagedPartial\) worldInfoCache\.set\(name, data\);|worldInfoCache\.set\(name, data\);)/,
                (_m, ind, stmt) => `${ind}if (typeof _stBumpWiCacheGen === 'function') _stBumpWiCacheGen(name);\n${ind}${stmt}`,
            );
            if (updatedSave !== fnSaveWi.fullText) {
                out = out.slice(0, fnSaveWi.start) + updatedSave + out.slice(fnSaveWi.end);
                didChange = true;
            }
        }

        const fnDelWi = findFunctionBlock(out, 'deleteWorldInfo');
        if (fnDelWi && !fnDelWi.bodyText.includes('_stBumpWiCacheGen(worldInfoName)')) {
            const updatedDel = fnDelWi.fullText.replace(
                /([ \t]*)(if \(worldInfoCache\.has\(worldInfoName\)\))/,
                (_m, ind, stmt) => `${ind}if (typeof _stBumpWiCacheGen === 'function') _stBumpWiCacheGen(worldInfoName);\n${ind}${stmt}`,
            );
            if (updatedDel !== fnDelWi.fullText) {
                out = out.slice(0, fnDelWi.start) + updatedDel + out.slice(fnDelWi.end);
                didChange = true;
            }
        }

        const patchOverwriteAwait = (/** @type {string} */ fnName, /** @type {string} */ actionName, /** @type {boolean} */ withMarker) => {
            const fnBlock = findFunctionBlock(out, fnName);
            if (!fnBlock || fnBlock.bodyText.includes('_stPendingWiDel')) return;
            const target = `    const allowed = await checkOverwriteExistingData('World Info', world_names, sanitizedWorldName, { interactive: ${actionName === 'Import' ? 'true' : 'interactive'}, actionName: '${actionName}', deleteAction: (existingName) => deleteWorldInfo(existingName) });\n    if (!allowed) {\n        return false;\n    }`;
            if (!fnBlock.fullText.includes(target)) return;
            const repl = [
                withMarker ? '    /* _stWiImportRaceFixV1401 */' : '',
                '    let _stPendingWiDel = null;',
                `    const allowed = await checkOverwriteExistingData('World Info', world_names, sanitizedWorldName, {`,
                `        interactive: ${actionName === 'Import' ? 'true' : 'interactive'},`,
                `        actionName: '${actionName}',`,
                '        deleteAction: (existingName) => {',
                '            _stPendingWiDel = deleteWorldInfo(existingName);',
                '            return _stPendingWiDel;',
                '        },',
                '    });',
                '    if (!allowed) {',
                '        return false;',
                '    }',
                '    if (_stPendingWiDel) {',
                '        await _stPendingWiDel;',
                '    }',
            ].filter(Boolean).join('\n');
            let updated = fnBlock.fullText.replace(target, () => repl);
            if (actionName === 'Import') {
                const postNameAnchor = '        if (data.name) {\n';
                if (updated.includes(postNameAnchor) && !updated.includes('worldInfoCache.delete(data.name);')) {
                    updated = updated.replace(
                        postNameAnchor,
                        () => `${postNameAnchor}            if (typeof _stBumpWiCacheGen === 'function') _stBumpWiCacheGen(data.name);\n            worldInfoCache.delete(data.name);\n`,
                    );
                }
            }
            if (updated !== fnBlock.fullText) {
                out = out.slice(0, fnBlock.start) + updated + out.slice(fnBlock.end);
                didChange = true;
            }
        };
        patchOverwriteAwait('importWorldInfo', 'Import', true);
        patchOverwriteAwait('createNewWorldInfo', 'Create', false);

        const fnImportEmbed = findFunctionBlock(out, 'importEmbeddedWorldInfo');
        const embedEol = fnImportEmbed?.fullText.includes('\r\n') ? '\r\n' : '\n';
        const embedSyncBlock = [
            '    /* _stWiEmbedSyncV1553 */',
            "    try { if (typeof characters !== 'undefined' && typeof chid !== 'undefined' && characters?.[chid]?.data) {",
            '        characters[chid].data.extensions = characters[chid].data.extensions || {};',
            '        characters[chid].data.extensions.world = _resolvedBookName;',
            '    } } catch {}',
            "    try { if (typeof eventSource !== 'undefined' && typeof event_types !== 'undefined' && event_types?.WORLDINFO_UPDATED) await eventSource.emit(event_types.WORLDINFO_UPDATED, _resolvedBookName, convertedBook); } catch {}",
        ].join(embedEol);
        if (fnImportEmbed && !fnImportEmbed.bodyText.includes('_resolvedBookName')) {
            const oldTail = [
                '    await updateWorldInfoList();',
                "    $('#character_world').val(bookName).trigger('change');",
                '',
                "    toastr.success(t`The world '${bookName}' has been imported and linked to the character successfully.`, t`World/Lorebook imported`);",
                '',
                '    const newIndex = world_names.indexOf(bookName);',
            ].join(embedEol);
            const newTail = [
                '    await updateWorldInfoList();',
                '    let _resolvedBookName = bookName;',
                "    if (!world_names.includes(_resolvedBookName) && typeof getSanitizedFilename === 'function') {",
                '        const _sanBook = await getSanitizedFilename(bookName);',
                '        if (_sanBook && world_names.includes(_sanBook)) {',
                '            _resolvedBookName = _sanBook;',
                "            if (typeof _stBumpWiCacheGen === 'function') _stBumpWiCacheGen(_resolvedBookName);",
                '            worldInfoCache.delete(_resolvedBookName);',
                '        }',
                '    }',
                "    $('#character_world').val(_resolvedBookName).trigger('change');",
                embedSyncBlock,
                '',
                "    toastr.success(t`The world '${_resolvedBookName}' has been imported and linked to the character successfully.`, t`World/Lorebook imported`);",
                '',
                '    const newIndex = world_names.indexOf(_resolvedBookName);',
            ].join(embedEol);
            if (fnImportEmbed.fullText.includes(oldTail)) {
                const updatedEmbed = fnImportEmbed.fullText.replace(oldTail, () => newTail);
                out = out.slice(0, fnImportEmbed.start) + updatedEmbed + out.slice(fnImportEmbed.end);
                didChange = true;
            }
        } else if (fnImportEmbed && fnImportEmbed.bodyText.includes('_resolvedBookName') && !fnImportEmbed.bodyText.includes('_stWiEmbedSyncV1553')) {
            const embedAnchor = "    $('#character_world').val(_resolvedBookName).trigger('change');";
            if (fnImportEmbed.fullText.includes(embedAnchor)) {
                const updatedEmbed = fnImportEmbed.fullText.replace(embedAnchor, () => `${embedAnchor}${embedEol}${embedSyncBlock}`);
                out = out.slice(0, fnImportEmbed.start) + updatedEmbed + out.slice(fnImportEmbed.end);
                didChange = true;
            }
        }

        // Part N (v6.2.0): Non-blocking CHAT_CHANGED worldinfo warmup + _stFastCloneWi & exact entry hash cache in getSortedEntries()
        if (!out.includes('_stWiFastSortedV62')) {
            const wiWarmOld = `    eventSource.on(event_types.CHAT_CHANGED, async () => {
        const hasWorldInfo = !!chat_metadata[METADATA_KEY] && world_names.includes(chat_metadata[METADATA_KEY]);
        $('.chat_lorebook_button').toggleClass('world_set', hasWorldInfo);
        // Pre-cache the world info data for the chat for quicker first prompt generation
        await getSortedEntries();
    });`;
            const wiWarmNew = `    eventSource.on(event_types.CHAT_CHANGED, () => {
        const hasWorldInfo = !!chat_metadata[METADATA_KEY] && world_names.includes(chat_metadata[METADATA_KEY]);
        $('.chat_lorebook_button').toggleClass('world_set', hasWorldInfo);
        // [ST-LagFix v6.2.0] _stWiFastSortedV62: defer warmup off critical chat-open path
        clearTimeout(window.__stWiWarmTimer);
        window.__stWiWarmTimer = setTimeout(() => { getSortedEntries().catch(() => {}); }, 350);
    });`;
            if (out.includes(wiWarmOld)) {
                out = out.replace(wiWarmOld, () => wiWarmNew);
                didChange = true;
            }

            const wiSortTailOld = `        // Calculate hash and parse decorators. Split maps to preserve old hashes.
        entries = entries.map((entry) => {
            const [decorators, content] = parseDecorators(entry.content || '');
            return { ...entry, decorators, content };
        }).map((entry) => {
            const hash = getStringHash(JSON.stringify(entry));
            return { ...entry, hash };
        });

        console.debug(\`[WI] Found \${entries.length} world lore entries. Sorted by strategy\`, Object.entries(world_info_insertion_strategy).find((x) => x[1] === world_info_character_strategy));

        // Need to deep clone the entries to avoid modifying the cached data
        return structuredClone(entries);`;
            const wiSortTailNew = `        entries = _stMapSortedEntriesFast(entries);

        console.debug(\`[WI] Found \${entries.length} world lore entries. Sorted by strategy\`, Object.entries(world_info_insertion_strategy).find((x) => x[1] === world_info_character_strategy));

        return _stFastCloneWi(entries);`;
            const wiSortedHelpers = `// [ST-LagFix v6.2.0] Fast plain-JSON clone + exact entry metadata/hash cache for getSortedEntries()
const _stWiEntryMetaCache = new Map();
function _stArrShallowEq(a, b) {
    if (a === b) return true;
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}
function _stWiSnapMatch(snap, entry, snapKeyCount) {
    let kCount = 0;
    for (const k in entry) {
        if (!Object.hasOwn(entry, k)) continue;
        kCount++;
        const v = entry[k];
        const sv = snap[k];
        if (v === sv) continue;
        if (Array.isArray(v) && Array.isArray(sv) && _stArrShallowEq(v, sv)) continue;
        return false;
    }
    return kCount === snapKeyCount;
}
function _stFastCloneWi(val, depth = 0) {
    if (val === null || typeof val !== 'object') return val;
    if (depth > 48) return structuredClone(val);
    if (Array.isArray(val)) {
        const len = val.length;
        const out = new Array(len);
        for (let i = 0; i < len; i++) {
            const v = val[i];
            out[i] = (v !== null && typeof v === 'object') ? _stFastCloneWi(v, depth + 1) : v;
        }
        return out;
    }
    const proto = Object.getPrototypeOf(val);
    if (proto !== Object.prototype && proto !== null) return structuredClone(val);
    const out = {};
    for (const k in val) {
        if (Object.hasOwn(val, k)) {
            const v = val[k];
            out[k] = (v !== null && typeof v === 'object') ? _stFastCloneWi(v, depth + 1) : v;
        }
    }
    return out;
}
function _stMapSortedEntriesFast(entries) {
    const out = new Array(entries.length);
    for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const ck = String(entry.world || '') + '\\x01' + String(entry.uid ?? i);
        const hit = _stWiEntryMetaCache.get(ck);
        if (hit && _stWiSnapMatch(hit.snap, entry, hit.kCount)) {
            out[i] = { ...entry, decorators: hit.decorators.slice(), content: hit.cleanContent, hash: hit.hash };
            continue;
        }
        const [decorators, content] = parseDecorators(entry.content || '');
        const withDeco = { ...entry, decorators, content };
        const hash = getStringHash(JSON.stringify(withDeco));
        let kCount = 0;
        const snap = {};
        for (const k in entry) {
            if (!Object.hasOwn(entry, k)) continue;
            kCount++;
            const v = entry[k];
            snap[k] = Array.isArray(v) ? v.slice() : v;
        }
        if (_stWiEntryMetaCache.size >= 10000) _stWiEntryMetaCache.delete(_stWiEntryMetaCache.keys().next().value);
        _stWiEntryMetaCache.set(ck, { snap, kCount, decorators: decorators.slice(), cleanContent: content, hash });
        withDeco.hash = hash;
        out[i] = withDeco;
    }
    return out;
}
const _stDecoCache = new Map();`;

            if (out.includes(wiSortTailOld) && out.includes('const _stDecoCache = new Map();')) {
                out = out.replace('const _stDecoCache = new Map();', () => wiSortedHelpers);
                out = out.replace(wiSortTailOld, () => wiSortTailNew);
                didChange = true;
            }
        }

        // Part O (v6.3.0): Eliminate hot-loop per-entry log closure & console.debug(entry) calls unless __ST_WI_VERBOSE_LOG__ is enabled
        if (!out.includes('_stWiQuietLogV63')) {
            const wiLogOld = `        for (let _stEntryIdx = 0; _stEntryIdx < sortedEntries.length; _stEntryIdx++) {
            const entry = sortedEntries[_stEntryIdx];
            // Logging preparation
            let headerLogged = false;
            function log(...args) {
                if (!headerLogged) {
                    console.debug(\`[WI] Entry \${entry.uid}\`, \`from '\${entry.world}' processing\`, entry);
                    headerLogged = true;
                }
                console.debug(\`[WI] Entry \${entry.uid}\`, ...args);
            }`;
            const wiLogNew = `        // [ST-LagFix v6.3.0] _stWiQuietLogV63: zero-alloc noop logger in hot loop (set window.__ST_WI_VERBOSE_LOG__ = true to debug)
        const _stWiNoopLog = () => {};
        for (let _stEntryIdx = 0; _stEntryIdx < sortedEntries.length; _stEntryIdx++) {
            const entry = sortedEntries[_stEntryIdx];
            const log = window.__ST_WI_VERBOSE_LOG__
                ? (() => {
                    let headerLogged = false;
                    return function log(...args) {
                        if (!headerLogged) {
                            console.debug(\`[WI] Entry \${entry.uid}\`, \`from '\${entry.world}' processing\`, entry);
                            headerLogged = true;
                        }
                        console.debug(\`[WI] Entry \${entry.uid}\`, ...args);
                    };
                })()
                : _stWiNoopLog;`;
            if (out.includes(wiLogOld)) {
                out = out.replace(wiLogOld, () => wiLogNew);
                didChange = true;
            }
        }

        // Part P (v10.7.1): Guard undefined extensionPrompts[NOTE_MODULE_NAME] when switching chats rapidly while async checkWorldInfo is in-flight
        const wiAnOld = 'const originalAN = context.extensionPrompts[NOTE_MODULE_NAME].value;';
        if (out.includes(wiAnOld)) {
            out = out.replace(wiAnOld, () => "const originalAN = context.extensionPrompts?.[NOTE_MODULE_NAME]?.value ?? ''; /* _stWiSafeAnV1071 */");
            didChange = true;
        }

        // Part Q (v11.4.0): Cache connected detectScroller() across search renders to avoid repeated getComputedStyle/scrollHeight reflows
        if (!out.includes('_stWiScrollerCacheV114')) {
            const oldDetectScroller = `    detectScroller() {\n        const isScrollable = (el) => {\n            if (!el || el.clientHeight <= 80 || el.scrollHeight <= el.clientHeight + 20) return false;\n            const ov = getComputedStyle(el).overflowY;\n            return ov === 'auto' || ov === 'scroll' || ov === 'overlay';\n        };\n        const wiEl = document.getElementById('WorldInfo');\n        const popupEl = document.getElementById('world_popup');\n        const listEl = this.listEl;\n        if (isScrollable(wiEl)) return wiEl;\n        if (isScrollable(popupEl)) return popupEl;\n        if (isScrollable(listEl)) return listEl;\n        return wiEl || popupEl || document.documentElement;\n    },`;
            const newDetectScroller = `    detectScroller() {\n        // [ST-LagFix v11.4.0] _stWiScrollerCacheV114\n        if (this._cachedScroller && this._cachedScroller.isConnected && this._cachedScroller.clientHeight > 80) {\n            return this._cachedScroller;\n        }\n        const isScrollable = (el) => {\n            if (!el || el.clientHeight <= 80 || el.scrollHeight <= el.clientHeight + 20) return false;\n            const ov = getComputedStyle(el).overflowY;\n            return ov === 'auto' || ov === 'scroll' || ov === 'overlay';\n        };\n        const wiEl = document.getElementById('WorldInfo');\n        const popupEl = document.getElementById('world_popup');\n        const listEl = this.listEl;\n        const chosen = isScrollable(wiEl)\n            ? wiEl\n            : (isScrollable(popupEl) ? popupEl : (isScrollable(listEl) ? listEl : (wiEl || popupEl || document.documentElement)));\n        if (chosen && chosen !== document.documentElement && chosen.clientHeight > 80) {\n            this._cachedScroller = chosen;\n        }\n        return chosen;\n    },`;
            if (out.includes(oldDetectScroller)) {
                out = out.replace(oldDetectScroller, () => newDetectScroller);
                out = out.replace('                this.listEl = null;\n        this.scrollerEl = null;', '                this.listEl = null;\n        this.scrollerEl = null;\n        this._cachedScroller = null;');
                out = out.replace('        this.listEl = null;\n        this.scrollerEl = null;', '        this.listEl = null;\n        this.scrollerEl = null;\n        this._cachedScroller = null;');
                out = out.replace('                _stWiVirtualCtrl.resizeHandler = () => { _stWiVirtualCtrl._cachedViewH = 0; };', '                _stWiVirtualCtrl.resizeHandler = () => { _stWiVirtualCtrl._cachedViewH = 0; _stWiVirtualCtrl._cachedScroller = null; _stWiVirtualCtrl.scrollerEl = null; };');
                didChange = true;
            }
        }
        // Part R (v11.9.1): Pre-batch World Info token warm-up (up to 500 static entries, zero double substituteParams, skips side-effect/random/time macros)
        if (!out.includes('_stWiBatchTokV1191')) {
            const wiLoopAnchor = '        let ignoresBudget = newEntries.filter(e => e.ignoreBudget).length;\n\n        for (const entry of newEntries) {';
            const wiLoopAnchorV119 = [
                '        // [ST-LagFix v11.9.0] _stWiBatchTokV119: warm batch token cache in 1 microtask burst',
                '        let ignoresBudget = newEntries.filter(e => e.ignoreBudget).length;',
                '        if (newEntries.length > 1 && typeof getTokenCountAsync === \'function\') {',
                '            const _stWiWarm = [];',
                '            const _stWiMax = Math.min(newEntries.length, 64);',
                '            for (let _wi = 0; _wi < _stWiMax; _wi++) {',
                '                const _we = newEntries[_wi];',
                '                if (!_we || _we.ignoreBudget || !_we.content) continue;',
                '                _stWiWarm.push(getTokenCountAsync(`${substituteParams(_we.content)}\\n`));',
                '            }',
                '            if (_stWiWarm.length > 0) await Promise.all(_stWiWarm).catch(() => {});',
                '        }',
                '',
                '        for (const entry of newEntries) {',
            ].join('\n');
            const wiLoopBatched = [
                '        // [ST-LagFix v11.9.1] _stWiBatchTokV1191: warm up to 500 static entries; skip side-effect/random/time macros',
                '        let ignoresBudget = newEntries.filter(e => e.ignoreBudget).length;',
                '        const _stWiSubCache = new Map();',
                '        const _stUnsafeWiMacroRe = /\\{\\{\\s*(?:setvar|addvar|incvar|decvar|setglobalvar|addglobalvar|incglobalvar|decglobalvar|flushvar|flushglobalvar|random|pick|roll|time|date|weekday|isotime|isodate|idle_duration)\\b/i;',
                '        if (newEntries.length > 1 && typeof getTokenCountAsync === \'function\') {',
                '            const _stWiWarm = [];',
                '            const _stWiMax = Math.min(newEntries.length, 500);',
                '            for (let _wi = 0; _wi < _stWiMax; _wi++) {',
                '                const _we = newEntries[_wi];',
                '                if (!_we || _we.ignoreBudget || !_we.content) continue;',
                '                if (_stUnsafeWiMacroRe.test(_we.content)) continue;',
                '                const _sub = substituteParams(_we.content);',
                '                _stWiSubCache.set(_we, _sub);',
                '                _stWiWarm.push(getTokenCountAsync(`${_sub}\\n`));',
                '            }',
                '            if (_stWiWarm.length > 0) await Promise.all(_stWiWarm).catch(() => {});',
                '        }',
                '',
                '        for (const entry of newEntries) {',
            ].join('\n');
            const oldSubLine = '            entry.content = substituteParams(entry.content);';
            const newSubLine = '            entry.content = _stWiSubCache.has(entry) ? _stWiSubCache.get(entry) : substituteParams(entry.content);';
            if (out.includes(wiLoopAnchorV119)) {
                out = out.replace(wiLoopAnchorV119, () => wiLoopBatched);
                if (out.includes(oldSubLine)) {
                    out = out.replace(oldSubLine, () => newSubLine);
                }
                didChange = true;
            } else if (out.includes(wiLoopAnchor)) {
                out = out.replace(wiLoopAnchor, () => wiLoopBatched);
                if (out.includes(oldSubLine)) {
                    out = out.replace(oldSubLine, () => newSubLine);
                }
                didChange = true;
            }
        }
    return { content: out, didChange };
}

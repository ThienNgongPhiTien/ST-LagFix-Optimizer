// @ts-check
import path from 'node:path';
import { applyWorldInfoRuntimeHooks } from './worldinfo-runtime-hooks-patch.mjs';
import { deployTemplateSidecars, patchJsFile } from '../patch-primitives.mjs';
import { getRuntimeSidecarSpecs, isCoreHookApplied } from '../core-patch-specs.mjs';
import { applyAnchorReplacements } from '../structural-patcher.mjs';

/** @type {ReadonlyArray<readonly [string, string]>} */
const WI_ENGINE_IMPORTS = [
    ['getOrBuildWiIndex', '_stGetOrBuildWiIndexV8'],
    ['hasWholeWordAscii', '_stHasWholeWord'],
    ['createWiRegexCacheController', '_stCreateWiRegexCacheV12'],
];

/** @type {ReadonlyArray<readonly [string, string]>} */
const WI_VIRT_IMPORTS = [
    ['createWiVirtualController', '_stCreateWiVirtualCtrlV12'],
    ['mountWiVirtualWindow', '_stMountWiVirtualWindowV12'],
    ['detectWiScrollerCached', '_stDetectWiScrollerV12'],
];

const FUSE_IMPORT_ANCHOR = "import { Fuse } from '../lib.js';";

/**
 * @param {import('../patch-primitives.mjs').BackupSession | null} backup
 * @returns {import('../patch-primitives.mjs').BackupSession | null}
 */
function createSafeBackupAdapter(backup) {
    if (!backup) return null;
    return /** @type {import('../patch-primitives.mjs').BackupSession} */ (/** @type {unknown} */ ({
        ...backup,
        backupFile: typeof backup.backupFile === 'function' ? backup.backupFile.bind(backup) : () => {},
        recordCreated: typeof backup.recordCreated === 'function' ? backup.recordCreated.bind(backup) : () => {},
        restoreSingleFile: typeof backup.restoreSingleFile === 'function' ? backup.restoreSingleFile.bind(backup) : () => {},
    }));
}

/**
 * @param {string} src
 * @param {ReadonlyArray<readonly [string, string]>} specifiers
 * @param {string} modulePath
 * @returns {string}
 */
function buildMissingImportBlock(src, specifiers, modulePath) {
    const needed = specifiers.filter(([, alias]) => {
        if (!src.includes(alias)) return false;
        if (new RegExp(`(?:function|const|let|var|class)\\s+${alias}\\b`).test(src)) return false;
        if (new RegExp(`\\bas\\s+${alias}\\b`).test(src)) return false;
        return true;
    });
    if (needed.length === 0) return '';
    return [
        'import {',
        ...needed.map(([exp, alias]) => `    ${exp} as ${alias},`),
        `} from '${modulePath}';`,
    ].join('\n');
}

/**
 * @param {string} src
 * @returns {string}
 */
function ensureWiSidecarImports(src) {
    const blocks = [
        buildMissingImportBlock(src, WI_ENGINE_IMPORTS, './st-v8-wi-engine.js'),
        buildMissingImportBlock(src, WI_VIRT_IMPORTS, './st-v12-wi-virtualizer.js'),
    ].filter(Boolean);
    if (blocks.length === 0) return src;
    const joined = blocks.join('\n');
    if (src.includes(FUSE_IMPORT_ANCHOR)) {
        return src.replace(FUSE_IMPORT_ANCHOR, () => `${FUSE_IMPORT_ANCHOR}\n${joined}`);
    }
    return `${joined}\n${src}`;
}

/**
 * @param {string} src
 * @param {boolean} wiServerReady
 * @returns {{ content: string, didChange: boolean }}
 */
function patchWorldInfoNamesList(src, wiServerReady) {
    if (!wiServerReady || src.includes('/api/worldinfo/names')) {
        return { content: src, didChange: false };
    }
    const oldStockFetch = `export async function updateWorldInfoList() {\n    const result = await fetch('/api/settings/get', {\n        method: 'POST',\n        headers: getRequestHeaders(),\n        body: JSON.stringify({}),\n    });\n\n    if (result.ok) {\n        const data = await result.json();`;
    const newFetch = `export async function updateWorldInfoList() {\n    let result = null;\n    let data = null;\n    for (const _stWiNamesEp of ['/api/plugins/st-lagfix-server/worldinfo-names', '/api/worldinfo/names', '/api/settings/get']) {\n        try {\n            result = await fetch(_stWiNamesEp, {\n                method: 'POST',\n                headers: getRequestHeaders(),\n                body: JSON.stringify({}),\n            });\n            data = result && result.ok ? await result.json().catch(() => null) : null;\n            if (data && Array.isArray(data.world_names)) break;\n        } catch {}\n    }\n\n    if (result && result.ok && data) {`;

    if (src.includes(oldStockFetch)) {
        return { content: src.replace(oldStockFetch, () => newFetch), didChange: true };
    }
    const patched = applyAnchorReplacements(src, [[oldStockFetch, () => newFetch]]);
    return patched ? { content: patched, didChange: true } : { content: src, didChange: false };
}

/**
 * @param {string} src
 * @returns {{ content: string, didChange: boolean }}
 */
function patchWorldInfoKeyOptionsIndex(src) {
    if (src.includes('worldEntryKeyOptionsMap')) {
        return { content: src, didChange: false };
    }
    const cacheDecl = 'const worldEntryKeyOptionsCache = [];';
    const oldLoop = `    /** @type {Select2Option[]} */\n    const options = keyOptions.map(x => typeof x === 'string' ? { id: getSelect2OptionId(x), text: x } : x);\n    if (reset) worldEntryKeyOptionsCache.length = 0;\n    options.forEach(option => {\n        // Update the cache list\n        let cachedEntry = worldEntryKeyOptionsCache.find(x => x.id == option.id);\n        if (cachedEntry) {\n            cachedEntry.count += !remove ? 1 : -1;\n        } else if (!remove) {\n            worldEntryKeyOptionsCache.push(option);\n            cachedEntry = option;\n            cachedEntry.count = 1;\n        }\n    });`;
    const newLoop = `    if (reset) {\n        worldEntryKeyOptionsCache.length = 0;\n        worldEntryKeyOptionsMap.clear();\n    }\n    for (let i = 0; i < keyOptions.length; i++) {\n        const raw = keyOptions[i];\n        /** @type {Select2Option} */\n        const option = typeof raw === 'string' ? { id: getSelect2OptionId(raw), text: raw } : raw;\n        const idKey = String(option.id);\n        const cachedEntry = worldEntryKeyOptionsMap.get(idKey);\n        if (cachedEntry) {\n            cachedEntry.count += !remove ? 1 : -1;\n        } else if (!remove) {\n            option.count = 1;\n            worldEntryKeyOptionsCache.push(option);\n            worldEntryKeyOptionsMap.set(idKey, option);\n        }\n    }`;
    const oldSort = 'worldEntryKeyOptionsCache.sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));';
    const newSort = 'worldEntryKeyOptionsCache.sort((a, b) => b.count - a.count || worldEntryKeyCollator.compare(a.text, b.text));';

    if (!src.includes(cacheDecl) || !src.includes(oldLoop)) {
        return { content: src, didChange: false };
    }
    let out = src.replace(
        cacheDecl,
        () => `${cacheDecl}\nconst worldEntryKeyOptionsMap = new Map();\nconst worldEntryKeyCollator = new Intl.Collator();`,
    );
    out = out.replace(oldLoop, () => newLoop);
    if (out.includes(oldSort)) out = out.replace(oldSort, () => newSort);
    return { content: out, didChange: true };
}

/**
 * @param {string} src
 * @returns {{ content: string, didChange: boolean }}
 */
function patchWorldInfoRegexCache(src) {
    if (src.includes('async scanActiveKeywords()')) {
        return { content: src, didChange: false };
    }
    const parseFnAnchor = 'export function parseRegexFromString(input) {';
    const oldMatchKeys = `        // If the needle is a regex, we do regex pattern matching and override all the other options\n        const keyRegex = parseRegexFromString(needle);\n        if (keyRegex) {\n            return keyRegex.test(haystack);\n        }\n\n        // Otherwise we do normal matching of plaintext with the chosen entry settings\n        haystack = this.#transformString(haystack, entry);\n        const transformedString = this.#transformString(needle, entry);\n        const matchWholeWords = entry.matchWholeWords ?? world_info_match_whole_words;\n\n        if (matchWholeWords) {\n            const keyWords = transformedString.split(/\\s+/);\n\n            if (keyWords.length > 1) {\n                return haystack.includes(transformedString);\n            } else {\n                // Use custom boundaries to include punctuation and other non-alphanumeric characters\n                const regex = new RegExp(\`(?:^|\\\\W)(\${escapeRegex(transformedString)})(?:\$|\\\\W)\`);\n                if (regex.test(haystack)) {\n                    return true;\n                }\n            }\n        }`;
    const newMatchKeys = `        const keyRegex = _wiGetCachedParsedRegex(needle);\n        if (keyRegex) {\n            return keyRegex.test(haystack);\n        }\n\n        haystack = this.#transformString(haystack, entry);\n        const transformedString = this.#transformString(needle, entry);\n        const matchWholeWords = entry.matchWholeWords ?? world_info_match_whole_words;\n\n        if (matchWholeWords) {\n            const keyWords = transformedString.split(/\\s+/);\n\n            if (keyWords.length > 1) {\n                return haystack.includes(transformedString);\n            } else {\n                const regex = _wiGetCachedWholeWordRegex(transformedString);\n                if (regex.test(haystack)) {\n                    return true;\n                }\n            }\n        }`;

    const wrapperBlock = `const _stWiRegexCtrl = _stCreateWiRegexCacheV12({\n    parseRegexFromString,\n    escapeRegex,\n    loadWorldInfo,\n    getContext: () => ({\n        selectedWorldInfo: typeof selected_world_info !== 'undefined' ? selected_world_info : [],\n        characters: typeof characters !== 'undefined' ? characters : [],\n        thisChid: typeof this_chid !== 'undefined' ? this_chid : undefined,\n        getCharaFilename: typeof getCharaFilename === 'function' ? getCharaFilename : null,\n        worldInfo: typeof world_info !== 'undefined' ? world_info : null,\n        chatMetadata: typeof chat_metadata !== 'undefined' ? chat_metadata : null,\n        metadataKey: typeof METADATA_KEY !== 'undefined' ? METADATA_KEY : '',\n        powerUser: typeof power_user !== 'undefined' ? power_user : null,\n    }),\n});\nconst _wiGetCachedParsedRegex = _stWiRegexCtrl.getCachedParsedRegex;\nconst _wiGetCachedWholeWordRegex = _stWiRegexCtrl.getCachedWholeWordRegex;\nif (typeof window !== 'undefined') {\n    window.__ST_WI_REGEX_CACHE__ = {\n        ..._stWiRegexCtrl.api,\n        async scanActiveKeywords() {\n            return _stWiRegexCtrl.api.scanActiveKeywords();\n        },\n    };\n    try { window.dispatchEvent(new CustomEvent('st-wi-cache-ready')); } catch {}\n}\n\n`;

    if (!src.includes(parseFnAnchor) || !src.includes(oldMatchKeys)) {
        return { content: src, didChange: false };
    }
    let out = src.replace(parseFnAnchor, () => wrapperBlock + parseFnAnchor);
    out = out.replace(oldMatchKeys, () => newMatchKeys);
    return { content: out, didChange: true };
}

/**
 * @param {string} src
 * @returns {{ content: string, didChange: boolean }}
 */
function patchWorldInfoVirtualizerAndEditor(src) {
    let out = src;
    let didChange = false;

    if (!out.includes('_stWiVirtualCtrl')) {
        const oldClearFn = `function clearEntryList($list) {\n    console.time('clearEntryList');\n\n    // List already empty, skipping cleanup\n    if (!$list.children().length) {\n        console.timeEnd('clearEntryList');\n        return;\n    }\n\n    // Unsubscribe from toggle events, so that mass open won't create new drawers\n    $list.find('.inline-drawer').off('inline-drawer-toggle');\n\n    // Step 1: Clean all <option> elements within <select>\n    $list.find('option').each(function () {\n        const $option = $(this);\n        $option.off();\n        $.cleanData([$option[0]]);\n        $option.remove();\n    });\n\n    // Step 2: Clean all <select> elements\n    $list.find('select').each(function () {\n        const $select = $(this);\n        // Remove Select2-related data and container if present\n        if ($select.data('select2')) {\n            try {\n                $select.select2('destroy');\n            } catch (e) {\n                console.debug('Select2 destroy failed:', e);\n            }\n        }\n        const $container = $select.parent();\n        if ($container.length) {\n            $container.find('*').off();\n            $.cleanData($container.find('*').get());\n            $container.remove();\n        }\n\n        $select.off();\n        $.cleanData([$select[0]]);\n    });\n\n    // Step 3: Clean <div>, <span>, <input>\n    $list.find('div, span, input').each(function () {\n        const $elem = $(this);\n        $elem.off();\n        $.cleanData([$elem[0]]);\n        $elem.remove();\n    });\n\n    const totalElementsOfAnyKindLeftInList = $list.children().length;\n\n    // Final cleanup\n    if (totalElementsOfAnyKindLeftInList) {\n        console.time('empty');\n        $list.empty();\n        console.timeEnd('empty');\n    }\n\n    console.timeEnd('clearEntryList');\n}`;

        const newClearAndVirtualBlock = `const _stWiVirtualCtrl = _stCreateWiVirtualCtrlV12({
    getHeaderTemplate: () => (WI_ENTRY_HEADER_TEMPLATE && WI_ENTRY_HEADER_TEMPLATE[0]) || null,
    getWorldEntry,
    getJQuery: () => $,
    detectScroller: (ctrl) => _stDetectWiScrollerV12(ctrl, document),
    scrollerCacheTag: '_stWiScrollerCacheV114',
});
if (typeof window !== 'undefined') {
    window.__ST_WI_VIRTUAL__ = _stWiVirtualCtrl;
}

let _stWiHydratingDepth = 0;
const _stWiDirtyMap = new WeakMap();
function _stGetWiDirty(data, initCount) {
    if (!data || typeof data !== 'object') return null;
    let rec = _stWiDirtyMap.get(data);
    if (!rec) {
        const cnt = typeof initCount === 'number'
            ? initCount
            : (data.entries && typeof data.entries === 'object' ? Object.keys(data.entries).length : 0);
        rec = { uids: new Set(), entryCount: cnt, fullRequired: false };
        _stWiDirtyMap.set(data, rec);
    }
    return rec;
}
function _stMarkWiDirty(data, uid, forceFull = false) {
    if (_stWiHydratingDepth > 0 || !data) return;
    const rec = _stGetWiDirty(data);
    if (!rec) return;
    if (forceFull) {
        rec.fullRequired = true;
    } else if (uid !== undefined && uid !== null) {
        rec.uids.add(String(uid));
    }
}

function clearEntryList($list) {
    const el = $list && $list[0];
    if (!el || !el.childNodes.length) return;
    if (el.id === 'world_popup_entries_list') {
        _stWiVirtualCtrl.teardown();
    }
    const s2Nodes = el.querySelectorAll('select.select2-hidden-accessible');
    for (let i = 0; i < s2Nodes.length; i++) {
        try { $(s2Nodes[i]).select2('destroy'); } catch {}
    }
    try {
        const all = el.getElementsByTagName('*');
        if (all.length) $.cleanData(all);
    } catch {}
    el.replaceChildren();
}`;

        if (out.includes(oldClearFn)) {
            out = out.replace(oldClearFn, () => newClearAndVirtualBlock);
            didChange = true;
        }

        const oldPagCallback = `        callback: async function (/** @type {object[]} */ page) {\n            try {\n                clearEntryList(worldEntriesList);\n\n                const keywordHeaders = await renderTemplateAsync('worldInfoKeywordHeaders');\n                const blocks = [];\n\n                for (const entry of page) {\n                    try {\n                        const block = await getWorldEntry(name, data, entry);\n                        if (block) {\n                            blocks.push(block);\n                        }\n                    } catch (error) {\n                        console.error(\`Error while processing entry \${entry.uid}:\`, error);\n                    }\n                }\n\n                const isCustomOrder = $('#world_info_sort_order').find(':selected').data('rule') === 'custom';\n                if (!isCustomOrder) {\n                    blocks.forEach(block => {\n                        block.find('.drag-handle').remove();\n                    });\n                }\n\n                worldEntriesList.append(keywordHeaders);\n                worldEntriesList.append(blocks);\n            } catch (error) {\n                console.error('Error while rendering WI entries:', error);\n            }\n        },\n        afterSizeSelectorChange: function (e) {\n            accountStorage.setItem(storageKey, e.target.value);\n        },\n        afterPaging: function () {\n            $('#world_popup_entries_list textarea[name="comment"]').each(function () {\n                initScrollHeight($(this));\n            });\n        },`;

        const newPagCallback = `        callback: async function (/** @type {object[]} */ page) {
            try {
                clearEntryList(worldEntriesList);
                _stGetWiDirty(data, data?.entries ? Object.keys(data.entries).length : 0);

                const keywordHeaders = await renderTemplateAsync('worldInfoKeywordHeaders');
                const isCustomOrder = $('#world_info_sort_order').find(':selected').data('rule') === 'custom';
                const listEl = worldEntriesList[0];

                if (page.length <= 35) {
                    const frag = document.createDocumentFragment();
                    for (const entry of page) {
                        try {
                            const block = await getWorldEntry(name, data, entry);
                            if (block && block[0]) {
                                if (!isCustomOrder) block.find('.drag-handle').remove();
                                frag.appendChild(block[0]);
                            }
                        } catch (error) {
                            console.error(\`Error while processing entry \${entry.uid}:\`, error);
                        }
                    }
                    worldEntriesList.append(keywordHeaders);
                    listEl.appendChild(frag);
                    _stWiVirtualCtrl.totalPage = page.length;
                    _stWiVirtualCtrl.pageSize = page.length;
                    return;
                }

                await _stMountWiVirtualWindowV12(_stWiVirtualCtrl, {
                    page,
                    name,
                    data,
                    isCustomOrder,
                    storageKey,
                    accountStorage,
                    worldEntriesList,
                    listEl,
                    keywordHeaders,
                    navigation,
                    getJQuery: () => $,
                });
            } catch (error) {
                console.error('Error while rendering WI entries:', error);
            }
        },
        afterSizeSelectorChange: function (e) {
            accountStorage.setItem(storageKey, e.target.value);
        },
        afterPaging: function () {
            if (CSS.supports('field-sizing', 'content') && document.documentElement.classList.contains('st-wb-ui-boost')) {
                return;
            }
            requestAnimationFrame(() => {
                const tas = document.querySelectorAll('#world_popup_entries_list .world_entry:not(.st-wi-placeholder) textarea[name="comment"]');
                if (!tas.length) return;
                const writes = [];
                for (let i = 0; i < tas.length; i++) {
                    const ta = tas[i];
                    const h = ta.clientHeight;
                    const sh = ta.scrollHeight;
                    if (sh - h >= 3) writes.push([ta, sh + 3]);
                }
                for (let i = 0; i < writes.length; i++) {
                    writes[i][0].style.height = writes[i][1] + 'px';
                }
            });
        },`;

        if (out.includes(oldPagCallback)) {
            out = out.replace(oldPagCallback, () => newPagCallback);
            didChange = true;
        }

        const oldFillCharV120 = `function fillCharacterFilterOptionsHelper({ characterFilter, entry }) {
    const filterItems = Array.isArray(entry.characterFilter) ? entry.characterFilter : [];

    /**
     * Adds selected options for filter items whose character, tag or persona no longer exists.
     * Without them the item would be invisible, and the next change to the filter would drop it silently.
     * @param {HTMLOptGroupElement} group Option group of the type
     * @param {string} type One of CHARACTER_FILTER_TYPES
     */
    const appendMissingItems = (group, type) => {
        const known = new Set([...group.children].map(option => /** @type {HTMLOptionElement} */(option).value));
        for (const item of filterItems) {
            if (item.type !== type || known.has(item.name)) continue;
            const option = document.createElement('option');
            option.innerText = t\`\${item.name} (missing)\`;
            option.value = item.name;
            option.selected = true;
            option.setAttribute('data-type', type);
            option.setAttribute('data-missing', 'true');
            group.append(option);
            known.add(item.name);
        }
    };

    // Characters optgroup
    const charGroup = document.createElement('optgroup');
    charGroup.label = t\`Characters\`;
    const characters = getContext().characters;
    characters.forEach((character) => {
        const option = document.createElement('option');
        const name = character.avatar.replace(/\\.[^/.]+$/, '') ?? character.name;
        option.innerText = name;
        option.value = name;
        option.selected = filterItems.some(f => f.type === CHARACTER_FILTER_TYPES.CHARACTER && f.name === name);
        option.setAttribute('data-type', CHARACTER_FILTER_TYPES.CHARACTER);
        charGroup.append(option);
    });
    appendMissingItems(charGroup, CHARACTER_FILTER_TYPES.CHARACTER);
    characterFilter.append(charGroup);

    // Tags optgroup
    const tagGroup = document.createElement('optgroup');
    tagGroup.label = t\`Tags\`;
    const tags = getContext().tags;
    tags.forEach((tag) => {
        const option = document.createElement('option');
        option.innerText = tag.name;
        option.value = tag.id;
        option.selected = filterItems.some(f => f.type === CHARACTER_FILTER_TYPES.TAG && f.name === tag.id);
        option.setAttribute('data-type', CHARACTER_FILTER_TYPES.TAG);
        tagGroup.append(option);
    });
    appendMissingItems(tagGroup, CHARACTER_FILTER_TYPES.TAG);
    characterFilter.append(tagGroup);

    // Personas optgroup
    const personaGroup = document.createElement('optgroup');
    personaGroup.label = t\`Personas\`;
    const personas = power_user.personas;
    Object.entries(personas).forEach(([avatarId, personaName]) => {
        const option = document.createElement('option');
        option.innerText = personaName;
        option.value = avatarId;
        option.selected = filterItems.some(f => f.type === CHARACTER_FILTER_TYPES.PERSONA && f.name === avatarId);
        option.setAttribute('data-type', CHARACTER_FILTER_TYPES.PERSONA);
        personaGroup.append(option);
    });
    appendMissingItems(personaGroup, CHARACTER_FILTER_TYPES.PERSONA);
    characterFilter.append(personaGroup);
}`;
        const newFillCharV120 = `function fillCharacterFilterOptionsHelper({ characterFilter, entry }) {
    const selEl = characterFilter[0];
    if (!selEl) return;
    const filterItems = Array.isArray(entry.characterFilter) ? entry.characterFilter : [];
    const selectedChars = new Set();
    const selectedTags = new Set();
    const selectedPersonas = new Set();
    for (let i = 0; i < filterItems.length; i++) {
        const item = filterItems[i];
        if (!item) continue;
        if (item.type === CHARACTER_FILTER_TYPES.CHARACTER) selectedChars.add(item.name);
        else if (item.type === CHARACTER_FILTER_TYPES.TAG) selectedTags.add(item.name);
        else if (item.type === CHARACTER_FILTER_TYPES.PERSONA) selectedPersonas.add(item.name);
    }

    const appendMissingItems = (group, type, known) => {
        for (let i = 0; i < filterItems.length; i++) {
            const item = filterItems[i];
            if (!item || item.type !== type || known.has(item.name)) continue;
            const option = document.createElement('option');
            option.textContent = t\`\${item.name} (missing)\`;
            option.value = item.name;
            option.selected = true;
            option.setAttribute('data-type', type);
            option.setAttribute('data-missing', 'true');
            group.appendChild(option);
            known.add(item.name);
        }
    };

    const charGroup = document.createElement('optgroup');
    charGroup.label = t\`Characters\`;
    const tagGroup = document.createElement('optgroup');
    tagGroup.label = t\`Tags\`;
    const personaGroup = document.createElement('optgroup');
    personaGroup.label = t\`Personas\`;

    const knownChars = new Set();
    const knownTags = new Set();
    const knownPersonas = new Set();
    const chars = getContext().characters || [];
    const tags = getContext().tags || [];
    const personas = power_user.personas || {};

    if (selectedChars.size) {
        for (let i = 0; i < chars.length; i++) {
            const c = chars[i];
            const name = c.avatar.replace(/\\.[^/.]+$/, '') ?? c.name;
            if (!selectedChars.has(name)) continue;
            const opt = document.createElement('option');
            opt.textContent = name;
            opt.value = name;
            opt.selected = true;
            opt.setAttribute('data-type', CHARACTER_FILTER_TYPES.CHARACTER);
            charGroup.appendChild(opt);
            knownChars.add(name);
        }
        appendMissingItems(charGroup, CHARACTER_FILTER_TYPES.CHARACTER, knownChars);
    }
    if (selectedTags.size) {
        for (let i = 0; i < tags.length; i++) {
            const tag = tags[i];
            if (!selectedTags.has(tag.id)) continue;
            const opt = document.createElement('option');
            opt.textContent = tag.name;
            opt.value = tag.id;
            opt.selected = true;
            opt.setAttribute('data-type', CHARACTER_FILTER_TYPES.TAG);
            tagGroup.appendChild(opt);
            knownTags.add(tag.id);
        }
        appendMissingItems(tagGroup, CHARACTER_FILTER_TYPES.TAG, knownTags);
    }
    if (selectedPersonas.size) {
        for (const [avatarId, personaName] of Object.entries(personas)) {
            if (!selectedPersonas.has(avatarId)) continue;
            const opt = document.createElement('option');
            opt.textContent = personaName;
            opt.value = avatarId;
            opt.selected = true;
            opt.setAttribute('data-type', CHARACTER_FILTER_TYPES.PERSONA);
            personaGroup.appendChild(opt);
            knownPersonas.add(avatarId);
        }
        appendMissingItems(personaGroup, CHARACTER_FILTER_TYPES.PERSONA, knownPersonas);
    }

    const initFrag = document.createDocumentFragment();
    initFrag.appendChild(charGroup);
    initFrag.appendChild(tagGroup);
    initFrag.appendChild(personaGroup);
    selEl.appendChild(initFrag);

    let fullPopulated = false;
    const populateAll = () => {
        if (fullPopulated) return;
        fullPopulated = true;
        const cFrag = document.createDocumentFragment();
        const curChars = getContext().characters || [];
        for (let i = 0; i < curChars.length; i++) {
            const c = curChars[i];
            const name = c.avatar.replace(/\\.[^/.]+$/, '') ?? c.name;
            if (knownChars.has(name)) continue;
            const opt = document.createElement('option');
            opt.textContent = name;
            opt.value = name;
            opt.setAttribute('data-type', CHARACTER_FILTER_TYPES.CHARACTER);
            cFrag.appendChild(opt);
            knownChars.add(name);
        }
        charGroup.appendChild(cFrag);

        const tFrag = document.createDocumentFragment();
        const curTags = getContext().tags || [];
        for (let i = 0; i < curTags.length; i++) {
            const tag = curTags[i];
            if (knownTags.has(tag.id)) continue;
            const opt = document.createElement('option');
            opt.textContent = tag.name;
            opt.value = tag.id;
            opt.setAttribute('data-type', CHARACTER_FILTER_TYPES.TAG);
            tFrag.appendChild(opt);
            knownTags.add(tag.id);
        }
        tagGroup.appendChild(tFrag);

        const pFrag = document.createDocumentFragment();
        for (const [avatarId, personaName] of Object.entries(power_user.personas || {})) {
            if (knownPersonas.has(avatarId)) continue;
            const opt = document.createElement('option');
            opt.textContent = personaName;
            opt.value = avatarId;
            opt.setAttribute('data-type', CHARACTER_FILTER_TYPES.PERSONA);
            pFrag.appendChild(opt);
            knownPersonas.add(avatarId);
        }
        personaGroup.appendChild(pFrag);
    };
    characterFilter.one('focus mousedown pointerdown touchstart select2:opening', populateAll);
}`;

        const oldFillCharPre120 = `function fillCharacterAndTagOptionsHelper({ characterFilter, entry }) {\n    const characters = getContext().characters;\n    characters.forEach((character) => {\n        const option = document.createElement('option');\n        const name = character.avatar.replace(/\\.[^/.]+$/, '') ?? character.name;\n        option.innerText = name;\n        option.selected = entry.characterFilter?.names?.includes(name);\n        option.setAttribute('data-type', 'character');\n        characterFilter.append(option);\n    });\n    const tags = getContext().tags;\n    tags.forEach((tag) => {\n        const option = document.createElement('option');\n        option.innerText = \`[Tag] \${tag.name}\`;\n        option.selected = entry.characterFilter?.tags?.includes(tag.id);\n        option.value = tag.id;\n        option.setAttribute('data-type', 'tag');\n        characterFilter.append(option);\n    });\n}`;
        const newFillCharPre120 = `function fillCharacterAndTagOptionsHelper({ characterFilter, entry }) {
    const selEl = characterFilter[0];
    if (!selEl) return;
    const selectedNames = new Set(Array.isArray(entry.characterFilter?.names) ? entry.characterFilter.names : []);
    const selectedTags = new Set(Array.isArray(entry.characterFilter?.tags) ? entry.characterFilter.tags : []);
    if (selectedNames.size || selectedTags.size) {
        const initFrag = document.createDocumentFragment();
        const chars = getContext().characters || [];
        for (let i = 0; i < chars.length; i++) {
            const c = chars[i];
            const cname = c.avatar.replace(/\\.[^/.]+$/, '') ?? c.name;
            if (!selectedNames.has(cname)) continue;
            const opt = document.createElement('option');
            opt.textContent = cname;
            opt.selected = true;
            opt.setAttribute('data-type', 'character');
            initFrag.appendChild(opt);
        }
        const tags = getContext().tags || [];
        for (let i = 0; i < tags.length; i++) {
            const tag = tags[i];
            if (!selectedTags.has(tag.id)) continue;
            const opt = document.createElement('option');
            opt.textContent = \`[Tag] \${tag.name}\`;
            opt.selected = true;
            opt.value = tag.id;
            opt.setAttribute('data-type', 'tag');
            initFrag.appendChild(opt);
        }
        selEl.appendChild(initFrag);
    }
    let fullPopulated = false;
    const populateAll = () => {
        if (fullPopulated) return;
        fullPopulated = true;
        const frag = document.createDocumentFragment();
        const chars = getContext().characters || [];
        for (let i = 0; i < chars.length; i++) {
            const c = chars[i];
            const cname = c.avatar.replace(/\\.[^/.]+$/, '') ?? c.name;
            if (selectedNames.has(cname)) continue;
            const opt = document.createElement('option');
            opt.textContent = cname;
            opt.setAttribute('data-type', 'character');
            frag.appendChild(opt);
        }
        const tags = getContext().tags || [];
        for (let i = 0; i < tags.length; i++) {
            const tag = tags[i];
            if (selectedTags.has(tag.id)) continue;
            const opt = document.createElement('option');
            opt.textContent = \`[Tag] \${tag.name}\`;
            opt.value = tag.id;
            opt.setAttribute('data-type', 'tag');
            frag.appendChild(opt);
        }
        selEl.appendChild(frag);
    };
    characterFilter.one('focus mousedown pointerdown touchstart select2:opening', populateAll);
}`;
        if (out.includes(oldFillCharV120)) {
            out = out.replace(oldFillCharV120, () => newFillCharV120);
            didChange = true;
        } else if (out.includes(oldFillCharPre120)) {
            out = out.replace(oldFillCharPre120, () => newFillCharPre120);
            didChange = true;
        }

        const singleReplacements = [
            [
                `            const keyprimaryselect = $(this).closest('.world_entry').find('.keyprimaryselect');\n            const keyprimaryHeight = keyprimaryselect.outerHeight();\n            keysecondarytextpole.css('height', keyprimaryHeight + 'px');`,
                `            if (!noSave) {\n                const keyprimaryselect = $(this).closest('.world_entry').find('.keyprimaryselect');\n                const keyprimaryHeight = keyprimaryselect.outerHeight();\n                if (keyprimaryHeight > 0) keysecondarytextpole.css('height', keyprimaryHeight + 'px');\n            }`,
            ],
            [
                `setTimeout(() => createEntryInputAutocomplete(outletNameInput, getOutletNameCallback(data), { allowMultiple: true }), 1);`,
                `outletNameInput.one('focus', () => createEntryInputAutocomplete(outletNameInput, getOutletNameCallback(data), { allowMultiple: true }));`,
            ],
            [
                `setTimeout(() => createEntryInputAutocomplete(groupInput, getInclusionGroupCallback(data), { allowMultiple: true }), 1);`,
                `groupInput.one('focus', () => createEntryInputAutocomplete(groupInput, getInclusionGroupCallback(data), { allowMultiple: true }));`,
            ],
            [
                `setTimeout(() => createEntryInputAutocomplete(automationIdInput, getAutomationIdCallback(data)), 1);`,
                `automationIdInput.one('focus', () => createEntryInputAutocomplete(automationIdInput, getAutomationIdCallback(data)));`,
            ],
            [
                `    $('#WorldInfo').on('scroll', () => {\n        $('.world_entry input[name="group"], .world_entry input[name="automationId"]').each((_, el) => {\n            const instance = $(el).autocomplete('instance');\n\n            if (instance !== undefined) {\n                $(el).autocomplete('close');\n            }\n        });\n    });`,
                `    const _stWiScrollHost = document.getElementById('WorldInfo');\n    if (_stWiScrollHost) {\n        _stWiScrollHost.addEventListener('scroll', () => {\n            const openMenus = document.querySelectorAll('ul.ui-autocomplete');\n            if (!openMenus.length) return;\n            let anyOpen = false;\n            for (let i = 0; i < openMenus.length; i++) {\n                if (openMenus[i].style.display && openMenus[i].style.display !== 'none') { anyOpen = true; break; }\n            }\n            if (!anyOpen) return;\n            const active = document.activeElement;\n            if (active && active.matches?.('.world_entry input[name="group"], .world_entry input[name="automationId"], .world_entry input[name="outletName"]')) {\n                try { if ($(active).autocomplete('instance')) $(active).autocomplete('close'); } catch {}\n            }\n        }, { passive: true });\n    }`,
            ],
            [
                `export function setWIOriginalDataValue(data, uid, key, value) {\n    if (data.originalData && Array.isArray(data.originalData.entries)) {\n        let originalEntry = data.originalData.entries.find(x => x.uid === uid);`,
                `export function setWIOriginalDataValue(data, uid, key, value) {\n    _stMarkWiDirty(data, uid, false);\n    if (data.originalData && Array.isArray(data.originalData.entries)) {\n        let originalEntry = data.originalData.entries.find(x => x.uid === uid);`,
            ],
            [
                `export function deleteWIOriginalDataValue(data, uid) {\n    if (data.originalData && Array.isArray(data.originalData.entries)) {`,
                `export function deleteWIOriginalDataValue(data, uid) {\n    _stMarkWiDirty(data, uid, true);\n    if (data.originalData && Array.isArray(data.originalData.entries)) {`,
            ],
            [
                `    const newEntry = { uid: newUid, ...structuredClone(newWorldInfoEntryTemplate) };\n    data.entries[newUid] = newEntry;`,
                `    const newEntry = { uid: newUid, ...structuredClone(newWorldInfoEntryTemplate) };\n    data.entries[newUid] = newEntry;\n    _stMarkWiDirty(data, newUid, true);`,
            ],
            [
                `async function _save(name, data) {\n    // Prevent double saving if both immediate and debounced save are called\n    cancelDebounce(saveWorldDebounced);\n\n    await fetch('/api/worldinfo/edit', {\n        method: 'POST',\n        headers: getRequestHeaders(),\n        body: JSON.stringify({ name: name, data: data }),\n    });\n    await eventSource.emit(event_types.WORLDINFO_UPDATED, name, data);\n}`,
                `async function _save(name, data) {
    cancelDebounce(saveWorldDebounced);

    const entryKeys = data?.entries && typeof data.entries === 'object' ? Object.keys(data.entries) : [];
    const dirty = _stWiDirtyMap.get(data);
    let savedDelta = false;
    if (
        entryKeys.length >= 80 &&
        dirty &&
        !dirty.fullRequired &&
        dirty.uids.size > 0 &&
        dirty.uids.size <= 25 &&
        entryKeys.length === dirty.entryCount
    ) {
        const patches = {};
        const originalPatches = {};
        let hasOrig = false;
        const origArr = Array.isArray(data.originalData?.entries) ? data.originalData.entries : null;
        for (const uid of dirty.uids) {
            if (data.entries[uid]) {
                patches[uid] = data.entries[uid];
                if (origArr) {
                    const oe = origArr.find(x => String(x?.uid) === String(uid));
                    if (oe) {
                        originalPatches[uid] = oe;
                        hasOrig = true;
                    }
                }
            }
        }
        if (Object.keys(patches).length > 0) {
            try {
                const resp = await fetch('/api/worldinfo/edit-entry', {
                    method: 'POST',
                    headers: getRequestHeaders(),
                    body: JSON.stringify({ name, patches, originalPatches: hasOrig ? originalPatches : undefined }),
                });
                if (resp.ok) {
                    savedDelta = true;
                    dirty.uids.clear();
                }
            } catch {}
        }
    }

    if (!savedDelta) {
        await fetch('/api/worldinfo/edit', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({ name: name, data: data }),
        });
        if (dirty) {
            dirty.uids.clear();
            dirty.fullRequired = false;
            dirty.entryCount = entryKeys.length;
        }
    }
    await eventSource.emit(event_types.WORLDINFO_UPDATED, name, data);
}`,
            ],
        ];
        for (const [needle, repl] of singleReplacements) {
            if (out.includes(needle)) {
                out = out.replace(needle, () => repl);
                didChange = true;
            }
        }

        const oldGetEntryStart = `export async function getWorldEntry(name, data, entry) {\n    if (!data.entries[entry.uid]) return;`;
        const oldGetEntryEnd = `    headerTemplate.find('.inline-drawer-content').css('display', 'none');\n\n    return headerTemplate;\n}`;
        if (out.includes(oldGetEntryStart) && out.includes(oldGetEntryEnd)) {
            out = out.replace(oldGetEntryStart, () => `export async function getWorldEntry(name, data, entry) {\n    if (!data.entries[entry.uid]) return;\n    _stWiHydratingDepth++;\n    try {`);
            out = out.replace(oldGetEntryEnd, () => `    headerTemplate.find('.inline-drawer-content').css('display', 'none');\n\n    return headerTemplate;\n    } finally { _stWiHydratingDepth = Math.max(0, _stWiHydratingDepth - 1); }\n}`);
            didChange = true;
        }

        const oldAddDrawerStart = `    function addEditorDrawerContent() {\n        const editTemplate = WI_ENTRY_EDIT_TEMPLATE.clone();`;
        const oldAddDrawerEnd = `        editTemplate.find('.inline-drawer-content').css('display', 'none');\n        editOutlet.append(editTemplate);\n    }`;
        if (out.includes(oldAddDrawerStart) && out.includes(oldAddDrawerEnd)) {
            out = out.replace(oldAddDrawerStart, () => `    function addEditorDrawerContent() {\n        _stWiHydratingDepth++;\n        try {\n        const editTemplate = WI_ENTRY_EDIT_TEMPLATE.clone();`);
            out = out.replace(oldAddDrawerEnd, () => `        editTemplate.find('.inline-drawer-content').css('display', 'none');\n        editOutlet.append(editTemplate);\n        } finally { _stWiHydratingDepth = Math.max(0, _stWiHydratingDepth - 1); }\n    }`);
            didChange = true;
        }
    }

    const oldKeyScrollInit = `        if (!keyInput.isFancy) initScrollHeight(keyInput.control);\n        if (!keySecondaryInput.isFancy) initScrollHeight(keySecondaryInput.control);`;
    if (out.includes(oldKeyScrollInit)) {
        out = out.replace(oldKeyScrollInit, () => `        if (!(CSS.supports('field-sizing', 'content') && document.documentElement.classList.contains('st-wb-ui-boost'))) {\n            if (!keyInput.isFancy) initScrollHeight(keyInput.control);\n            if (!keySecondaryInput.isFancy) initScrollHeight(keySecondaryInput.control);\n        }`);
        didChange = true;
    }

    if (!out.includes('_stWiSortableFixV1557')) {
        const sortableBlockRe = /^[ \t]*(?:if \(\$\('#world_info_sort_order'\)\.find\(':selected'\)\.data\('rule'\) === 'custom'\) )?worldEntriesList\.sortable\(\{\r?\n        items: '\.world_entry',\r?\n        delay: getSortableDelay\(\),\r?\n        handle: '\.drag-handle',[\s\S]*?await saveWorldInfo\(name, data\);\r?\n        \},\r?\n    \}\);/m;
        const newSortableBlock = [
            '    /* _stWiSortableFixV1557 */',
            "    if ($('#world_info_sort_order').find(':selected').data('rule') === 'custom') worldEntriesList.sortable({",
            "        items: '.world_entry',",
            '        delay: getSortableDelay(),',
            "        handle: '.drag-handle',",
            '        start: function () {',
            "            if (typeof _stWiVirtualCtrl !== 'undefined' && _stWiVirtualCtrl?.active) _stWiVirtualCtrl.beginDrag();",
            '        },',
            '        stop: async function (_event, _ui) {',
            "            const activeData = (typeof _stWiVirtualCtrl !== 'undefined' && _stWiVirtualCtrl?.active && _stWiVirtualCtrl.name === name && _stWiVirtualCtrl.data) ? _stWiVirtualCtrl.data : data;",
            "            if (typeof _stWiVirtualCtrl !== 'undefined' && _stWiVirtualCtrl?.active) {",
            '                if (_stWiVirtualCtrl.listEl === worldEntriesList[0]) {',
            '                    _stWiVirtualCtrl.commitDragOrder({',
            '                        listEl: worldEntriesList[0],',
            '                        data: activeData,',
            "                        setOriginalDisplayIndex: (uid, val) => setWIOriginalDataValue(activeData, uid, 'extensions.display_index', val),",
            '                    });',
            '                    if (typeof requestAnimationFrame === \'function\') {',
            '                        const _curSess = _stWiVirtualCtrl.sessionId;',
            '                        requestAnimationFrame(() => {',
            '                            if (_stWiVirtualCtrl?.active && !_stWiVirtualCtrl.isDragging && _stWiVirtualCtrl.sessionId === _curSess) {',
            '                                _stWiVirtualCtrl.renderWindow(_curSess, false);',
            '                                _stWiVirtualCtrl.fillViewportBottomGap(_stWiVirtualCtrl.page.length);',
            '                            }',
            '                        });',
            '                    }',
            '                    await saveWorldInfo(name, activeData);',
            '                    return;',
            '                }',
            '                _stWiVirtualCtrl.isDragging = false;',
            '            }',
            "            const rows = $('#world_popup_entries_list .world_entry').not('.ui-sortable-placeholder, .ui-sortable-helper').get();",
            "            const parseFinite = (v) => { if (v === '' || v === null || v === undefined) return NaN; const n = Number(v); return Number.isFinite(n) ? n : NaN; };",
            '            let minDisplayIndex = Infinity;',
            '            for (const row of rows) {',
            "                const rowUid = $(row).data('uid') ?? $(row).attr('uid');",
            '                const rowItem = activeData?.entries?.[rowUid];',
            '                if (!rowItem) continue;',
            '                const d1 = parseFinite(rowItem.displayIndex);',
            '                const d2 = parseFinite(rowItem.uid);',
            '                const dIdx = Number.isFinite(d1) ? d1 : d2;',
            '                if (Number.isFinite(dIdx) && dIdx < minDisplayIndex) minDisplayIndex = dIdx;',
            '            }',
            '            if (!Number.isFinite(minDisplayIndex)) minDisplayIndex = 0;',
            '            rows.forEach((row, index) => {',
            "                const uid = $(row).data('uid') ?? $(row).attr('uid');",
            '                const item = activeData?.entries?.[uid];',
            '                if (!item) {',
            '                    console.debug(`Could not find entry with uid ${uid}`);',
            '                    return;',
            '                }',
            '                item.displayIndex = minDisplayIndex + index;',
            "                setWIOriginalDataValue(activeData, uid, 'extensions.display_index', item.displayIndex);",
            '            });',
            '            await saveWorldInfo(name, activeData);',
            '        },',
            '    });',
        ].join('\n');
        if (sortableBlockRe.test(out)) {
            out = out.replace(sortableBlockRe, () => newSortableBlock);
            didChange = true;
        }
    }

    const oldWiBusyCheck = "const isBusy = Boolean(listEl && (listEl.querySelector('.world_entry.st-wi-open') || listEl.contains(document.activeElement) || document.querySelector('.select2-container--open')));";
    const newWiBusyCheck = "const isBusy = Boolean(listEl && (_stWiVirtualCtrl?.isDragging || listEl.querySelector('.world_entry.st-wi-open, .ui-sortable-helper') || listEl.contains(document.activeElement) || document.querySelector('.select2-container--open')));";
    if (out.includes(oldWiBusyCheck)) {
        out = out.replace(oldWiBusyCheck, () => newWiBusyCheck);
        didChange = true;
    }

    const oldSaveImm = `    if (immediately) {\n        return await _save(name, data);\n    }`;
    if (out.includes(oldSaveImm) && !out.includes('_stMarkWiDirty(data, 0, true);')) {
        out = out.replace(oldSaveImm, () => `    if (immediately) {\n        _stMarkWiDirty(data, 0, true);\n        return await _save(name, data);\n    }`);
        didChange = true;
    }

    const oldAddMemo = `            data.entries[uid].addMemo = value;\n            !noSave && await saveWorldInfo(name, data);`;
    if (out.includes(oldAddMemo)) {
        out = out.replace(oldAddMemo, () => `            data.entries[uid].addMemo = value;\n            _stMarkWiDirty(data, uid, false);\n            !noSave && await saveWorldInfo(name, data);`);
        didChange = true;
    }

    return { content: out, didChange };
}

/**
 * @param {string} src
 * @returns {{ content: string, didChange: boolean }}
 */
function patchWorldInfoLruAndDecorators(src) {
    let out = src;
    let didChange = false;

    const wiCacheDecl = `export const worldInfoCache = new StructuredCloneMap({ cloneOnGet: true, cloneOnSet: false });`;
    const wiCacheSmartLru = `${wiCacheDecl}\nconst _stWiTouchTimes = new Map();\nlet _stWiEvictedCount = 0;\nconst _stWiMaxBooks = (typeof window !== 'undefined' && (navigator.maxTouchPoints > 0 && window.innerWidth <= 1024)) ? 10 : 20;\nfunction _stGetPinnedWorldBooks() {\n    const pinned = new Set();\n    try {\n        if (Array.isArray(selected_world_info)) { for (const n of selected_world_info) if (n) pinned.add(n); }\n    } catch {}\n    try {\n        const ch = characters?.[this_chid];\n        if (ch?.data?.extensions?.world) pinned.add(ch.data.extensions.world);\n        const fn = typeof getCharaFilename === 'function' ? getCharaFilename(this_chid) : null;\n        const ex = fn && world_info?.charLore?.find?.((e) => e.name === fn);\n        if (ex && Array.isArray(ex.extraBooks)) { for (const n of ex.extraBooks) if (n) pinned.add(n); }\n    } catch {}\n    try { if (chat_metadata?.[METADATA_KEY]) pinned.add(chat_metadata[METADATA_KEY]); } catch {}\n    try { if (power_user?.persona_description_lorebook) pinned.add(power_user.persona_description_lorebook); } catch {}\n    return pinned;\n}\n(function _stWrapWorldInfoCacheLru() {\n    const _origGet = worldInfoCache.get.bind(worldInfoCache);\n    const _origSet = worldInfoCache.set.bind(worldInfoCache);\n    const _origDel = worldInfoCache.delete.bind(worldInfoCache);\n    const _origClr = worldInfoCache.clear.bind(worldInfoCache);\n    worldInfoCache.get = function (k) {\n        const v = _origGet(k);\n        if (v !== undefined) { _stWiTouchTimes.delete(k); _stWiTouchTimes.set(k, Date.now()); }\n        return v;\n    };\n    worldInfoCache.set = function (k, v) {\n        const res = _origSet(k, v);\n        _stWiTouchTimes.delete(k);\n        _stWiTouchTimes.set(k, Date.now());\n        if (worldInfoCache.size > _stWiMaxBooks) {\n            const pinned = _stGetPinnedWorldBooks();\n            const now = Date.now();\n            for (const [cand, ts] of _stWiTouchTimes) {\n                if (worldInfoCache.size <= _stWiMaxBooks) break;\n                if (cand === k || pinned.has(cand) || (now - ts) < 300000) continue;\n                if (_origDel(cand)) { _stWiTouchTimes.delete(cand); _stWiEvictedCount++; }\n            }\n        }\n        return res;\n    };\n    worldInfoCache.delete = function (k) { _stWiTouchTimes.delete(k); return _origDel(k); };\n    worldInfoCache.clear = function () { _stWiTouchTimes.clear(); return _origClr(); };\n    if (typeof window !== 'undefined') {\n        window.__ST_WI_LRU_STATS__ = () => ({ size: worldInfoCache.size, maxBooks: _stWiMaxBooks, evicted: _stWiEvictedCount, pinnedCount: _stGetPinnedWorldBooks().size });\n    }\n})();`;
    if (out.includes(wiCacheDecl) && !out.includes('window.__ST_WI_LRU_STATS__')) {
        out = out.replace(wiCacheDecl, () => wiCacheSmartLru);
        didChange = true;
    }

    const parseDecoAnchor = `function parseDecorators(content) {\n    /**`;
    const parseDecoCached = `const _stDecoCache = new Map();\nfunction parseDecorators(content) {\n    if (typeof content !== 'string' || !content.startsWith('@@')) return [[], content];\n    const _canCache = content.length <= 32768;\n    if (_canCache && _stDecoCache.has(content)) {\n        const _hit = _stDecoCache.get(content);\n        return [_hit[0].slice(), _hit[1]];\n    }\n    const _res = _stParseDecoratorsRaw(content);\n    if (_canCache) {\n        if (_stDecoCache.size >= 3000) _stDecoCache.delete(_stDecoCache.keys().next().value);\n        _stDecoCache.set(content, [_res[0].slice(), _res[1]]);\n    }\n    return _res;\n}\nfunction _stParseDecoratorsRaw(content) {\n    /**`;
    if (out.includes(parseDecoAnchor) && !out.includes('_stParseDecoratorsRaw')) {
        out = out.replace(parseDecoAnchor, () => parseDecoCached);
        didChange = true;
    }

    return { content: out, didChange };
}

/**
 * @param {string} src
 * @returns {{ content: string, didChange: boolean }}
 */
function patchWorldInfoHyperEngine(src) {
    if (src.includes('_stWiHyperEngineV6')) {
        return { content: src, didChange: false };
    }
    const wiAcHelpers = `const _stWiHyperEngineV6 = true;
function _stGetWiAutomaton(sortedEntries) {
    const defCs = !!world_info_case_sensitive;
    return _stGetOrBuildWiIndexV8(sortedEntries, defCs, !!world_info_match_whole_words, _wiGetCachedParsedRegex);
}
`;
    const wiClassAnchor = `/**\n * Represents a scanning buffer for one evaluation of World Info.\n */\nclass WorldInfoBuffer {`;
    const wiSkewDecl = `    #startDepth = 0;`;
    const wiSkewWithCache = `    #startDepth = 0;\n    #bundleCache = new Map();\n    #depthBaseCache = new Map();\n    #warnedInvalidDepths = new Set();`;
    const wiGetStart = `    get(entry, scanState) {`;
    const wiGetBundleMethod = `    getBundle(entry, scanState) {
        let depth = entry.scanDepth ?? this.getDepth();
        if (depth <= this.#startDepth || depth < 0) {
            if (depth < 0 && !this.#warnedInvalidDepths.has(depth)) {
                this.#warnedInvalidDepths.add(depth);
                console.error(\`[WI] Invalid WI scan depth \${depth}. Must be >= 0\`);
            }
            return { key: '__EMPTY__', text: '', lower: '', empty: true };
        }
        if (depth > MAX_SCAN_DEPTH) {
            if (!this.#warnedInvalidDepths.has(depth)) {
                this.#warnedInvalidDepths.add(depth);
                console.warn(\`[WI] Invalid WI scan depth \${depth}. Truncating to \${MAX_SCAN_DEPTH}\`);
            }
            depth = MAX_SCAN_DEPTH;
        }
        const g = this.#globalScanData;
        const flags =
            ((entry.matchPersonaDescription && g.personaDescription) ? 1 : 0) |
            ((entry.matchCharacterDescription && g.characterDescription) ? 2 : 0) |
            ((entry.matchCharacterPersonality && g.characterPersonality) ? 4 : 0) |
            ((entry.matchCharacterDepthPrompt && g.characterDepthPrompt) ? 8 : 0) |
            ((entry.matchScenario && g.scenario) ? 16 : 0) |
            ((entry.matchCreatorNotes && g.creatorNotes) ? 32 : 0);
        const recLen = (this.#recurseBuffer.length > 0 && scanState !== scan_state.MIN_ACTIVATIONS) ? this.#recurseBuffer.length : 0;
        const injLen = this.#injectBuffer.length;
        const bKey = \`\${depth}:\${this.#startDepth}:\${flags}:\${injLen}:\${recLen}\`;
        let cached = this.#bundleCache.get(bKey);
        if (cached) return cached;
        const MATCHER = '\\x01';
        const JOINER = '\\n' + MATCHER;
        let base = this.#depthBaseCache.get(depth);
        if (base === undefined) {
            base = MATCHER + this.#depthBuffer.slice(this.#startDepth, depth).join(JOINER);
            this.#depthBaseCache.set(depth, base);
        }
        let result = base;
        if (flags & 1) result += JOINER + g.personaDescription;
        if (flags & 2) result += JOINER + g.characterDescription;
        if (flags & 4) result += JOINER + g.characterPersonality;
        if (flags & 8) result += JOINER + g.characterDepthPrompt;
        if (flags & 16) result += JOINER + g.scenario;
        if (flags & 32) result += JOINER + g.creatorNotes;
        if (injLen > 0) result += JOINER + this.#injectBuffer.join(JOINER);
        if (recLen > 0) result += JOINER + this.#recurseBuffer.join(JOINER);
        cached = { key: bKey, text: result, lower: result.toLowerCase(), empty: false };
        this.#bundleCache.set(bKey, cached);
        return cached;
    }
    get(entry, scanState) {`;
    const wiOldPlainMatch = `        if (matchWholeWords) {\n            const keyWords = transformedString.split(/\\s+/);\n\n            if (keyWords.length > 1) {\n                return haystack.includes(transformedString);\n            } else {\n                // Use custom boundaries to include punctuation and other non-alphanumeric characters\n                const regex = _wiGetCachedWholeWordRegex(transformedString);\n                if (regex.test(haystack)) {\n                    return true;\n                }\n            }\n        } else {\n            return haystack.includes(transformedString);\n        }`;
    const wiNewPlainMatch = `        if (matchWholeWords && transformedString.length > 0 && !/\\s/.test(transformedString)) {\n            return _stHasWholeWord(haystack, transformedString);\n        }\n        return haystack.includes(transformedString);`;
    const wiAddRecOld = `    addRecurse(message) {\n        this.#recurseBuffer.push(message);\n    }`;
    const wiAddRecNew = `    addRecurse(message) {\n        this.#recurseBuffer.push(message);\n        this.#bundleCache.clear();\n    }`;
    const wiAddInjOld = `    addInject(message) {\n        this.#injectBuffer.push(message);\n    }`;
    const wiAddInjNew = `    addInject(message) {\n        this.#injectBuffer.push(message);\n        this.#bundleCache.clear();\n    }`;
    const wiOldSearchLoopHead = `    console.debug(\`[WI] --- SEARCHING ENTRIES (on \${sortedEntries.length} entries) ---\`);\n\n    while (scanState) {`;
    const wiNewSearchLoopHead = `    console.debug(\`[WI] --- SEARCHING ENTRIES (on \${sortedEntries.length} entries) ---\`);\n    const _stWiAutoInit = _stGetWiAutomaton(sortedEntries);\n    const _stPassScanCache = new Map();\n\n    while (scanState) {\n        const _stWiAuto = (count === 0 && sortedEntries.length === _stWiAutoInit.n) ? _stWiAutoInit : _stGetWiAutomaton(sortedEntries);\n        _stPassScanCache.clear();`;
    const wiOldForEntry = `        for (const entry of sortedEntries) {`;
    const wiNewForEntry = `        for (let _stEntryIdx = 0; _stEntryIdx < sortedEntries.length; _stEntryIdx++) {\n            const entry = sortedEntries[_stEntryIdx];`;
    const wiOldKeyEval = `            // Cache the text to scan before the loop, it won't change its content\n            const textToScan = buffer.get(entry, scanState);\n\n            // PRIMARY KEYWORDS\n            let primaryKeyMatch = entry.key.find(key => {\n                const substituted = substituteParams(key);\n                return substituted && buffer.matchKeys(textToScan, substituted.trim(), entry);\n            });\n\n            if (!primaryKeyMatch) {\n                // Don't write logs for simple no-matches\n                continue;\n            }\n\n            const hasSecondaryKeywords = (\n                entry.selective && //all entries are selective now\n                Array.isArray(entry.keysecondary) && //always true\n                entry.keysecondary.length //ignore empties\n            );\n\n            if (!hasSecondaryKeywords) {\n                // Handle cases where secondary is empty\n                log('activated by primary key match', primaryKeyMatch);\n                activatedNow.add(entry);\n                continue;\n            }\n\n\n            // SECONDARY KEYWORDS\n            const selectiveLogic = entry.selectiveLogic ?? 0; // If selectiveLogic isn't found, assume it's AND, only do this once per entry\n            log('Entry with primary key match', primaryKeyMatch, 'has secondary keywords. Checking with logic logic', Object.entries(world_info_logic).find(x => x[1] === entry.selectiveLogic));\n\n            /** @type {() => boolean} */\n            function matchSecondaryKeys() {\n                let hasAnyMatch = false;\n                let hasAllMatch = true;\n                for (let keysecondary of entry.keysecondary) {\n                    const secondarySubstituted = substituteParams(keysecondary);\n                    const hasSecondaryMatch = secondarySubstituted && buffer.matchKeys(textToScan, secondarySubstituted.trim(), entry);\n\n                    if (hasSecondaryMatch) hasAnyMatch = true;\n                    if (!hasSecondaryMatch) hasAllMatch = false;\n\n                    // Simplified AND ANY / NOT ALL if statement. (Proper fix for PR#1356 by Bronya)\n                    // If AND ANY logic and the main checks pass OR if NOT ALL logic and the main checks do not pass\n                    if (selectiveLogic === world_info_logic.AND_ANY && hasSecondaryMatch) {\n                        log('activated. (AND ANY) Found match secondary keyword', secondarySubstituted);\n                        return true;\n                    }\n                    if (selectiveLogic === world_info_logic.NOT_ALL && !hasSecondaryMatch) {\n                        log('activated. (NOT ALL) Found not matching secondary keyword', secondarySubstituted);\n                        return true;\n                    }\n                }\n\n                // Handle NOT ANY logic\n                if (selectiveLogic === world_info_logic.NOT_ANY && !hasAnyMatch) {\n                    log('activated. (NOT ANY) No secondary keywords found', entry.keysecondary);\n                    return true;\n                }\n\n                // Handle AND ALL logic\n                if (selectiveLogic === world_info_logic.AND_ALL && hasAllMatch) {\n                    log('activated. (AND ALL) All secondary keywords found', entry.keysecondary);\n                    return true;\n                }\n\n                return false;\n            }\n\n            const matched = matchSecondaryKeys();\n            if (!matched) {\n                log('skipped. Secondary keywords not satisfied', entry.keysecondary);\n                continue;\n            }`;
    const wiNewKeyEval = `            const _stBundle = buffer.getBundle(entry, scanState);\n            const textToScan = _stBundle.text;\n            const _stEm = _stWiAuto.entryMeta[_stEntryIdx];\n            const _stScanVec = _stWiAuto.scanBundle(_stBundle, _stPassScanCache);\n\n            let primaryKeyMatch = null;\n            if (_stEm) {\n                if (_stScanVec.priHit[_stEntryIdx]) {\n                    primaryKeyMatch = _stEm.firstAcPri || true;\n                } else if (_stEm.dynPri) {\n                    for (let _di = 0; _di < _stEm.dynPri.length; _di++) {\n                        const _dk = _stEm.dynPri[_di];\n                        const _sub = substituteParams(_dk);\n                        if (_sub && buffer.matchKeys(textToScan, _sub.trim(), entry)) {\n                            primaryKeyMatch = _dk;\n                            break;\n                        }\n                    }\n                }\n            } else {\n                primaryKeyMatch = entry.key.find(key => {\n                    const substituted = substituteParams(key);\n                    return substituted && buffer.matchKeys(textToScan, substituted.trim(), entry);\n                });\n            }\n\n            if (!primaryKeyMatch) {\n                continue;\n            }\n\n            const hasSecondaryKeywords = (\n                entry.selective &&\n                Array.isArray(entry.keysecondary) &&\n                entry.keysecondary.length\n            );\n\n            if (!hasSecondaryKeywords) {\n                log('activated by primary key match', primaryKeyMatch);\n                activatedNow.add(entry);\n                continue;\n            }\n\n            const selectiveLogic = entry.selectiveLogic ?? 0;\n            let matched = false;\n            if (_stEm && !_stEm.dynSec) {\n                const totalSec = entry.keysecondary.length;\n                const hits = _stScanVec.secCount[_stEntryIdx];\n                if (selectiveLogic === world_info_logic.AND_ANY) matched = hits > 0;\n                else if (selectiveLogic === world_info_logic.NOT_ALL) matched = hits < totalSec;\n                else if (selectiveLogic === world_info_logic.NOT_ANY) matched = hits === 0;\n                else if (selectiveLogic === world_info_logic.AND_ALL) matched = hits === totalSec;\n            } else if (_stEm) {\n                let hits = _stScanVec.secCount[_stEntryIdx];\n                const totalSec = entry.keysecondary.length;\n                if (selectiveLogic === world_info_logic.AND_ANY && hits > 0) {\n                    matched = true;\n                } else if (selectiveLogic === world_info_logic.NOT_ALL && hits < _stEm.acSecCount) {\n                    matched = true;\n                } else {\n                    let earlyDone = false;\n                    for (let _si = 0; _si < _stEm.dynSec.length; _si++) {\n                        const secondarySubstituted = substituteParams(_stEm.dynSec[_si]);\n                        const hasSecondaryMatch = Boolean(secondarySubstituted && buffer.matchKeys(textToScan, secondarySubstituted.trim(), entry));\n                        if (hasSecondaryMatch) hits++;\n                        if (selectiveLogic === world_info_logic.AND_ANY && hasSecondaryMatch) { matched = true; earlyDone = true; break; }\n                        if (selectiveLogic === world_info_logic.NOT_ALL && !hasSecondaryMatch) { matched = true; earlyDone = true; break; }\n                    }\n                    if (!earlyDone) {\n                        if (selectiveLogic === world_info_logic.NOT_ALL) matched = hits < totalSec;\n                        else if (selectiveLogic === world_info_logic.NOT_ANY) matched = hits === 0;\n                        else if (selectiveLogic === world_info_logic.AND_ALL) matched = hits === totalSec;\n                    }\n                }\n            } else {\n                let hasAnyMatch = false;\n                let hasAllMatch = true;\n                for (let keysecondary of entry.keysecondary) {\n                    const secondarySubstituted = substituteParams(keysecondary);\n                    const hasSecondaryMatch = secondarySubstituted && buffer.matchKeys(textToScan, secondarySubstituted.trim(), entry);\n                    if (hasSecondaryMatch) hasAnyMatch = true;\n                    if (!hasSecondaryMatch) hasAllMatch = false;\n                    if (selectiveLogic === world_info_logic.AND_ANY && hasSecondaryMatch) { matched = true; break; }\n                    if (selectiveLogic === world_info_logic.NOT_ALL && !hasSecondaryMatch) { matched = true; break; }\n                }\n                if (!matched) {\n                    if (selectiveLogic === world_info_logic.NOT_ANY && !hasAnyMatch) matched = true;\n                    else if (selectiveLogic === world_info_logic.AND_ALL && hasAllMatch) matched = true;\n                }\n            }\n            if (!matched) {\n                log('skipped. Secondary keywords not satisfied', entry.keysecondary);\n                continue;\n            }`;
    const wiOldBudgetInit = `        let newContent = '';\n        const textToScanTokens = await getTokenCountAsync(allActivatedText);`;
    const wiNewBudgetInit = `        let _stPendingTokenText = '';\n        let _stAccNewTokens = 0;\n        const textToScanTokens = allActivatedText ? (await getTokenCountAsync(allActivatedText)) : 0;`;
    const wiOldBudgetStep = `            // Substitute macros inline, for both this checking and also future processing\n            entry.content = substituteParams(entry.content);\n            newContent += \`\${entry.content}\\n\`;\n\n            if (!entry.ignoreBudget && (textToScanTokens + (await getTokenCountAsync(newContent))) >= budget) {`;
    const wiNewBudgetStep = `            entry.content = substituteParams(entry.content);\n            _stPendingTokenText += \`\${entry.content}\\n\`;\n\n            let _stOverBudget = false;\n            if (!entry.ignoreBudget) {\n                if (_stPendingTokenText) {\n                    _stAccNewTokens += await getTokenCountAsync(_stPendingTokenText);\n                    _stPendingTokenText = '';\n                }\n                _stOverBudget = (textToScanTokens + _stAccNewTokens) >= budget;\n            }\n            if (_stOverBudget) {`;

    if (!src.includes(wiClassAnchor) || !src.includes(wiOldKeyEval) || !src.includes(wiOldBudgetStep)) {
        return { content: src, didChange: false };
    }
    let out = src;
    out = out.replace(wiClassAnchor, () => wiAcHelpers + wiClassAnchor);
    out = out.replace(wiSkewDecl, () => wiSkewWithCache);
    out = out.replace(wiGetStart, () => wiGetBundleMethod);
    out = out.replace(wiOldPlainMatch, () => wiNewPlainMatch);
    out = out.replace(wiAddRecOld, () => wiAddRecNew);
    out = out.replace(wiAddInjOld, () => wiAddInjNew);
    out = out.replace(wiOldSearchLoopHead, () => wiNewSearchLoopHead);
    out = out.replace(wiOldForEntry, () => wiNewForEntry);
    out = out.replace(wiOldKeyEval, () => wiNewKeyEval);
    out = out.replace(wiOldBudgetInit, () => wiNewBudgetInit);
    out = out.replace(wiOldBudgetStep, () => wiNewBudgetStep);
    return { content: out, didChange: true };
}

/**
 * Patches `public/scripts/world-info.js` with Aho-Corasick scan, virtualizer, LRU, and runtime hooks.
 * @param {{
 *   stPath: string,
 *   backup: import('../patch-primitives.mjs').BackupSession,
 *   options?: import('../patcher.mjs').ApplyOptimizationsOptions,
 * }} ctx
 * @param {boolean} wiServerReady
 * @returns {Promise<{ changed: boolean, status: string, reason?: string }>}
 */
export async function patchWorldInfoClient(ctx, wiServerReady) {
    const { stPath, backup } = ctx;
    const forceOverwrite = Boolean(ctx.options?.forceOverwrite || ctx.options?.forceCleanReinstall);
    const safeBackup = createSafeBackupAdapter(backup);
    const sidecarRes = await deployTemplateSidecars(stPath, safeBackup, getRuntimeSidecarSpecs('patch_worldinfo_perf'), { forceOverwrite });
    if (!sidecarRes.ok) {
        return { status: 'failed', changed: false, reason: sidecarRes.failedReasons.join('; ') };
    }

    const wiCliPath = path.join(stPath, 'public/scripts/world-info.js');
    const rCli = await patchJsFile(backup, wiCliPath, (src) => {
        const rNames = patchWorldInfoNamesList(src, wiServerReady);
        let out = rNames.content;
        let didChange = rNames.didChange;

        const rKeys = patchWorldInfoKeyOptionsIndex(out);
        out = rKeys.content;
        if (rKeys.didChange) didChange = true;

        const rRegex = patchWorldInfoRegexCache(out);
        out = rRegex.content;
        if (rRegex.didChange) didChange = true;

        const rVirt = patchWorldInfoVirtualizerAndEditor(out);
        out = rVirt.content;
        if (rVirt.didChange) didChange = true;

        const rLru = patchWorldInfoLruAndDecorators(out);
        out = rLru.content;
        if (rLru.didChange) didChange = true;

        const rHyper = patchWorldInfoHyperEngine(out);
        out = rHyper.content;
        if (rHyper.didChange) didChange = true;

        const wiRt = applyWorldInfoRuntimeHooks(out);
        if (wiRt.didChange) {
            out = wiRt.content;
            didChange = true;
        }

        const withImports = ensureWiSidecarImports(out);
        if (withImports !== out) {
            out = withImports;
            didChange = true;
        }

        if (didChange) return { status: 'applied', content: out };
        if (isCoreHookApplied('patch_worldinfo_perf', 'public/scripts/world-info.js', src)) return { status: 'already_applied' };
        return { status: 'incompatible' };
    });
    if (rCli.status !== 'failed' && rCli.status !== 'incompatible' && sidecarRes.changedCount > 0 && !rCli.changed) {
        return { ...rCli, changed: true, status: 'applied' };
    }
    return rCli;
}

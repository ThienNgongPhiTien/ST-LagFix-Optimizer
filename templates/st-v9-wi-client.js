// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import {
    buildWiSearchRecord,
    countWiEntryKeys,
    scoreWiSearchTokens,
    tokenizeWiQuery,
} from './st-v9-wi-shared.js';
import { fetchPluginFirst } from './st-v10-plugin-client.js';
import { scheduleCharIndexBuild, getReadyCharIndex } from './st-v12-worker-client.js';

const stats = typeof globalThis !== 'undefined'
    ? (globalThis.__ST_V9_WI_PAGER_STATS__ ||= {
        pageHits: 0,
        pageBytes: 0,
        lazyKeyBuilds: 0,
        lazyKeySkips: 0,
        bgHydrations: 0,
    })
    : { pageHits: 0, pageBytes: 0, lazyKeyBuilds: 0, lazyKeySkips: 0, bgHydrations: 0 };

/**
 * @typedef {import('./st-v9-wi-shared.js').WiSearchRecord & {
 *   _rawUid?: string,
 *   _rawComment?: string,
 *   _rawGroup?: string,
 *   _rawContent?: string,
 *   _rawAutoId?: string,
 *   _rawKeySnap?: string[] | string,
 *   _rawSecSnap?: string[] | string,
 * }} CachedWiSearchRecord
 */

/** @type {WeakMap<object, CachedWiSearchRecord>} */
const entryIndexCache = new WeakMap();
/** @type {Record<string, any> | null} */
let cachedTemplateRef = null;
/** @type {Array<[string, any, boolean]> | null} */
let cachedTemplateCols = null;
/** @type {any[] | null} */
let pendingEntriesRef = null;
let keyCacheDirty = false;
/** @type {string | null} */
let lastWorldNamesSig = null;

/**
 * @returns {void}
 */
export function resetWorldNamesNotifyState() {
    lastWorldNamesSig = null;
}

/**
 * @param {string[] | string | undefined} snap
 * @param {any} raw
 * @returns {boolean}
 */
function sameKeyValues(snap, raw) {
    if (!Array.isArray(raw)) return snap === String(raw || '');
    if (!Array.isArray(snap) || snap.length !== raw.length) return false;
    for (let i = 0; i < raw.length; i++) {
        if (snap[i] !== raw[i]) return false;
    }
    return true;
}

/**
 * @param {Record<string, any>} entry
 * @returns {CachedWiSearchRecord}
 */
function getCachedEntryRecord(entry) {
    const prev = entryIndexCache.get(entry);
    const comment = String(entry.comment || '');
    const group = String(entry.group || '');
    const content = String(entry.content || '');
    const uid = String(entry.uid ?? '');
    const autoId = String(entry.automationId || '');
    if (
        prev &&
        prev._rawUid === uid &&
        prev._rawComment === comment &&
        prev._rawGroup === group &&
        prev._rawContent === content &&
        prev._rawAutoId === autoId &&
        sameKeyValues(prev._rawKeySnap, entry.key) &&
        sameKeyValues(prev._rawSecSnap, entry.keysecondary)
    ) {
        return prev;
    }
    /** @type {CachedWiSearchRecord} */
    const rec = buildWiSearchRecord(entry);
    rec._rawUid = uid;
    rec._rawComment = comment;
    rec._rawGroup = group;
    rec._rawContent = content;
    rec._rawAutoId = autoId;
    rec._rawKeySnap = Array.isArray(entry.key) ? entry.key.slice() : String(entry.key || '');
    rec._rawSecSnap = Array.isArray(entry.keysecondary) ? entry.keysecondary.slice() : String(entry.keysecondary || '');
    entryIndexCache.set(entry, rec);
    return rec;
}

/**
 * @returns {void}
 */
export function clearWiUiSearchCache() {
    cachedTemplateRef = null;
    cachedTemplateCols = null;
}

/**
 * @param {any[]} entries
 * @param {unknown} rawTerm
 * @param {((list: any[], term: any) => Array<{ item: any, score: number }>) | null} [fallbackFuzzyFn]
 * @returns {{ filteredData: any[], scoreMap: Map<any, number> }}
 */
export function fastSearchWorldInfoUI(entries, rawTerm, fallbackFuzzyFn = null) {
    const list = Array.isArray(entries) ? entries : [];
    const term = String(rawTerm || '').trim();
    if (!term) {
        return { filteredData: list, scoreMap: new Map() };
    }

    if (globalThis.__ST_V8_DISABLE_WI_UI__ === true) {
        if (typeof fallbackFuzzyFn === 'function') {
            const fuzzy = fallbackFuzzyFn(list, rawTerm) || [];
            const scoreMap = new Map(fuzzy.map(i => [i.item?.uid, i.score]));
            const hitSet = new Set(fuzzy.map(i => i.item));
            return { filteredData: list.filter(e => hitSet.has(e)), scoreMap };
        }
        return { filteredData: list, scoreMap: new Map() };
    }

    const tokens = tokenizeWiQuery(term);
    const filteredData = [];
    const scoreMap = new Map();

    for (let i = 0; i < list.length; i++) {
        const entry = list[i];
        if (!entry || typeof entry !== 'object') continue;
        const rec = getCachedEntryRecord(entry);
        const normScore = scoreWiSearchTokens(rec, tokens);
        if (normScore !== null) {
            filteredData.push(entry);
            scoreMap.set(entry.uid, normScore);
        }
    }

    if (filteredData.length > 0 || typeof fallbackFuzzyFn !== 'function') {
        return { filteredData, scoreMap };
    }

    const fuzzyResults = fallbackFuzzyFn(list, rawTerm) || [];
    const fuzzyScores = new Map();
    const fuzzySet = new Set();
    for (let i = 0; i < fuzzyResults.length; i++) {
        const res = fuzzyResults[i];
        if (res?.item) {
            fuzzySet.add(res.item);
            fuzzyScores.set(res.item.uid, res.score);
        }
    }
    return {
        filteredData: list.filter(e => fuzzySet.has(e)),
        scoreMap: fuzzyScores,
    };
}

/**
 * @param {{
 *   worldNames: string[],
 *   selectedWorldInfo?: string[],
 *   editorSelected?: string,
 *   worldInfoEl?: HTMLSelectElement | null,
 *   worldEditorEl?: HTMLSelectElement | null,
 * }} options
 * @returns {void}
 */
export function batchPopulateWorldInfoSelects({
    worldNames,
    selectedWorldInfo,
    editorSelected,
    worldInfoEl,
    worldEditorEl,
}) {
    const names = Array.isArray(worldNames) ? worldNames : [];
    const selectedSet = new Set(Array.isArray(selectedWorldInfo) ? selectedWorldInfo : []);

    const clearNonEmpty = (selEl) => {
        if (!selEl) return;
        const opts = selEl.querySelectorAll('option:not([value=""])');
        for (let i = 0; i < opts.length; i++) opts[i].remove();
    };

    clearNonEmpty(worldInfoEl);
    clearNonEmpty(worldEditorEl);

    const fragGlobal = worldInfoEl ? document.createDocumentFragment() : null;
    const fragEditor = worldEditorEl ? document.createDocumentFragment() : null;

    for (let i = 0; i < names.length; i++) {
        const item = names[i];
        const val = String(i);
        if (fragGlobal) {
            const opt = new Option(item, val);
            opt.selected = selectedSet.has(item);
            fragGlobal.appendChild(opt);
        }
        if (fragEditor) {
            const opt = new Option(item, val);
            opt.selected = editorSelected === item;
            fragEditor.appendChild(opt);
        }
    }

    if (worldInfoEl && fragGlobal) worldInfoEl.appendChild(fragGlobal);
    if (worldEditorEl && fragEditor) worldEditorEl.appendChild(fragEditor);

    try {
        if (typeof globalThis !== 'undefined') {
            const g = /** @type {any} */ (globalThis);
            if (g.world_names === undefined || Array.isArray(g.world_names)) {
                g.world_names = names.slice();
            }
        }
    } catch {}

    const sig = names.join('\x00');
    const changed = lastWorldNamesSig === null ? true : lastWorldNamesSig !== sig;
    lastWorldNamesSig = sig;

    try {
        const target = (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function')
            ? window
            : ((typeof globalThis !== 'undefined' && typeof globalThis.dispatchEvent === 'function') ? globalThis : null);
        if (target) {
            const detail = { worldNames: names.slice(), changed };
            const ev = typeof CustomEvent === 'function'
                ? new CustomEvent('st-worldinfo-list-updated', { detail })
                : /** @type {any} */ ({ type: 'st-worldinfo-list-updated', detail });
            target.dispatchEvent(ev);
        }
    } catch {}
}

function cloneDefaultVal(v) {
    if (v === null || typeof v !== 'object') return v;
    return Array.isArray(v) ? [] : { ...v };
}

/**
 * @param {any[]} entries
 * @param {Record<string, any> | null | undefined} template
 * @param {((entry: any) => void) | null} [migrateCfFn]
 * @returns {any[]}
 */
export function fastBackfillWorldInfoFields(entries, template, migrateCfFn = null) {
    if (!Array.isArray(entries)) return entries;
    if (template && template !== cachedTemplateRef) {
        cachedTemplateRef = template;
        cachedTemplateCols = Object.entries(template).map(([k, v]) => [
            k,
            v,
            v !== null && typeof v === 'object',
        ]);
    }
    const cols = cachedTemplateCols || [];

    for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        if (!entry || typeof entry !== 'object') continue;
        for (let j = 0; j < cols.length; j++) {
            const [k, v, isObj] = cols[j];
            if (!Object.hasOwn(entry, k)) {
                entry[k] = isObj ? (typeof structuredClone === 'function' ? structuredClone(v) : cloneDefaultVal(v)) : v;
            }
        }
        if (!Array.isArray(entry.key)) entry.key = [];
        if (!Array.isArray(entry.keysecondary)) entry.keysecondary = [];
        if (typeof migrateCfFn === 'function') {
            migrateCfFn(entry);
        } else if (entry.characterFilter === null || entry.characterFilter === undefined || typeof entry.characterFilter !== 'object') {
            const tplCf = template ? template.characterFilter : cachedTemplateRef?.characterFilter;
            entry.characterFilter = Array.isArray(tplCf)
                ? []
                : { isExclude: false, names: [], tags: [] };
        }
    }
    return entries;
}

/**
 * @param {any[]} entriesArray
 * @returns {void}
 */
export function markWorldEntryKeyOptionsPending(entriesArray) {
    pendingEntriesRef = Array.isArray(entriesArray) ? entriesArray : [];
    keyCacheDirty = true;
    stats.lazyKeySkips++;
}

/**
 * @returns {boolean}
 */
export function isWorldEntryKeyOptionsPending() {
    return keyCacheDirty;
}

/**
 * @param {Array<{ id: string, text: string, count: number }>} cacheArr
 * @param {Map<string, { id: string, text: string, count: number }>} cacheMap
 * @param {Intl.Collator | null} [collator]
 * @param {((x: any) => string) | null} [getOptionId]
 * @returns {Array<{ id: string, text: string, count: number }>}
 */
export function ensureWorldEntryKeyOptionsCache(cacheArr, cacheMap, collator, getOptionId) {
    if (!keyCacheDirty || !pendingEntriesRef) return cacheArr;
    keyCacheDirty = false;
    const entries = pendingEntriesRef;
    pendingEntriesRef = null;
    countWiEntryKeys(entries, cacheArr, cacheMap, collator, getOptionId);
    stats.lazyKeyBuilds++;
    return cacheArr;
}

/**
 * @param {Record<string, any> | null | undefined} partialData
 * @param {Record<string, any>} fullData
 * @param {Set<any> | null} [dirtyUids]
 * @param {Iterable<any> | null} [deletedUids]
 * @returns {Record<string, any>}
 */
export function mergePartialWorldEditsIntoFull(partialData, fullData, dirtyUids = null, deletedUids = null) {
    if (!fullData || typeof fullData !== 'object') return fullData;
    if (!fullData.entries || typeof fullData.entries !== 'object') fullData.entries = {};
    const partialEntries = partialData?.entries;
    if (!partialEntries || typeof partialEntries !== 'object') return fullData;

    const uids = dirtyUids && dirtyUids.size > 0
        ? Array.from(dirtyUids)
        : Object.keys(partialEntries).filter((uid) => partialEntries[uid]?.__stV9Edited);

    for (let i = 0; i < uids.length; i++) {
        const uid = String(uids[i]);
        const edited = partialEntries[uid];
        if (edited && typeof edited === 'object') {
            fullData.entries[uid] = edited;
        } else {
            delete fullData.entries[uid];
        }
    }
    const explicitDeleted = deletedUids || partialData?.__stV9DeletedUids;
    if (explicitDeleted && typeof explicitDeleted[Symbol.iterator] === 'function') {
        for (const uid of explicitDeleted) {
            delete fullData.entries[String(uid)];
        }
    }
    return fullData;
}

/**
 * @param {string} name
 * @param {Record<string, any> | null | undefined} data
 * @param {Set<any> | null | undefined} dirtyUids
 * @param {((name: string) => Promise<any>) | null | undefined} loadFullFn
 * @returns {Promise<{ mode: 'full', data: any } | { mode: 'delta', patches: Record<string, any> }>}
 */
export async function guardPartialWorldSave(name, data, dirtyUids, loadFullFn) {
    if (!data || data.__stV9PagedPartial !== true) {
        return { mode: 'full', data };
    }
    const hasDeleted = data.__stV9DeletedUids && (data.__stV9DeletedUids.size > 0 || data.__stV9DeletedUids.length > 0);
    const uidList = dirtyUids ? Array.from(dirtyUids) : [];
    if (!hasDeleted && uidList.length > 0 && uidList.length <= 25 && data.entries) {
        /** @type {Record<string, any>} */
        const patches = {};
        let missing = false;
        for (let i = 0; i < uidList.length; i++) {
            const uid = String(uidList[i]);
            if (data.entries[uid]) patches[uid] = data.entries[uid];
            else missing = true;
        }
        if (!missing && Object.keys(patches).length > 0) {
            return { mode: 'delta', patches };
        }
    }
    const fullData = typeof loadFullFn === 'function' ? await loadFullFn(name) : null;
    if (!fullData || typeof fullData !== 'object') {
        throw new Error(`Cannot save partial worldinfo "${name}" without full data`);
    }
    return {
        mode: 'full',
        data: mergePartialWorldEditsIntoFull(data, fullData, dirtyUids, data.__stV9DeletedUids),
    };
}

/**
 * @param {string} name
 * @param {Record<string, string>} [headers]
 * @param {{ page?: number, pageSize?: number, search?: string, sortField?: string, sortOrder?: string, sortRule?: string }} [opts]
 * @returns {Promise<{ ok: boolean, pagedData?: Record<string, any>, meta?: Record<string, any>, payloadBytes?: number }>}
 */
export async function fetchWorldInfoPage(name, headers, opts = {}) {
    if (!name) return { ok: false };
    try {
        const payload = JSON.stringify({
            name,
            page: opts.page || 1,
            pageSize: opts.pageSize || 25,
            search: opts.search || '',
            sortField: opts.sortField || 'uid',
            sortOrder: opts.sortOrder || 'desc',
            sortRule: opts.sortRule || '',
        });
        /** @type {RequestInit} */
        const reqInit = {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: payload,
            cache: 'no-cache',
        };
        const res = await fetchPluginFirst(
            '/api/plugins/st-lagfix-server/wi-page',
            '/api/worldinfo/st-v9-page',
            reqInit,
        );
        if (!res || !res.ok) return { ok: false };
        const text = await res.text();
        const json = JSON.parse(text);
        if (!json?.ok || !Array.isArray(json.entries)) return { ok: false };

        stats.pageHits++;
        stats.pageBytes += text.length;

        const entriesMap = {};
        for (let i = 0; i < json.entries.length; i++) {
            const e = json.entries[i];
            if (!e || typeof e !== 'object') continue;
            const uidKey = (e.uid !== undefined && e.uid !== null) ? String(e.uid) : String(i);
            entriesMap[uidKey] = e;
        }
        const hasSearch = Boolean(String(opts.search || '').trim());
        const mappedCount = Object.keys(entriesMap).length;
        if (!hasSearch && mappedCount === 0) {
            return { ok: false };
        }
        const pagedData = {
            entries: entriesMap,
            __stV9PagedPartial: true,
            __stV9BookName: name,
            __stV9TotalEntries: json.totalEntries,
            __stV9PageMeta: {
                page: json.page,
                pageSize: json.pageSize,
                totalPages: json.totalPages,
                filteredCount: json.filteredCount,
                totalEntries: json.totalEntries,
                keyCount: json.keyCount,
            },
        };
        return { ok: true, pagedData, meta: pagedData.__stV9PageMeta, payloadBytes: text.length };
    } catch {
        return { ok: false };
    }
}

/**
 * @returns {void}
 */
export function recordV9BgHydration() {
    stats.bgHydrations++;
}

const charSearchRecordCache = new WeakMap();
const FUSE_EXTENDED_OP_RE = /(?:^|\s)['^$=!|]|\|/;
const DIACRITICS_RE = /[\u0300-\u036f]/g;
const VIET_D_RE = /[đĐ]/g;

function foldSearchText(raw) {
    if (!raw) return '';
    return String(raw).normalize('NFD').replace(DIACRITICS_RE, '').replace(VIET_D_RE, 'd').toLowerCase();
}

function capText(raw, limit) {
    if (!raw) return '';
    const s = String(raw);
    return s.length > limit ? s.slice(0, limit) : s;
}

function capAltGreetings(arr, limit = 2048) {
    if (!Array.isArray(arr) || arr.length === 0) return '';
    let out = '';
    for (let i = 0; i < arr.length && out.length < limit; i++) {
        const item = arr[i];
        if (!item) continue;
        const part = String(item);
        const rem = limit - out.length;
        out += (out ? ' ' : '') + (part.length > rem ? part.slice(0, rem) : part);
    }
    return out;
}

function extractWords(foldedText, maxWords = 40) {
    if (!foldedText) return [];
    const raw = foldedText.split(/[^a-z0-9\u4e00-\u9fff]+/);
    const out = [];
    for (let i = 0; i < raw.length && out.length < maxWords; i++) {
        const w = raw[i];
        if (w.length >= 2) out.push(w);
    }
    return out;
}

function boundedLevenshtein(a, b, maxDist) {
    const la = a.length;
    const lb = b.length;
    if (Math.abs(la - lb) > maxDist) return maxDist + 1;
    if (la === 0) return lb;
    if (lb === 0) return la;
    const prev = new Int32Array(lb + 1);
    const curr = new Int32Array(lb + 1);
    for (let j = 0; j <= lb; j++) prev[j] = j;
    for (let i = 1; i <= la; i++) {
        curr[0] = i;
        let rowMin = curr[0];
        const ca = a.charCodeAt(i - 1);
        for (let j = 1; j <= lb; j++) {
            const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
            let best = prev[j] + 1;
            const ins = curr[j - 1] + 1;
            if (ins < best) best = ins;
            const sub = prev[j - 1] + cost;
            if (sub < best) best = sub;
            curr[j] = best;
            if (best < rowMin) rowMin = best;
        }
        if (rowMin > maxDist) return maxDist + 1;
        prev.set(curr);
    }
    return prev[lb];
}

function getCachedEntitySearchRecord(entity, getTagNamesFn) {
    const item = entity?.item;
    if (!item || typeof item !== 'object') return null;
    const type = entity.type || 'character';
    const d = item.data && typeof item.data === 'object' ? item.data : null;

    let rawTags = '';
    if (typeof getTagNamesFn === 'function') {
        const list = getTagNamesFn(entity);
        if (Array.isArray(list) && list.length > 0) rawTags = list.join('||');
    }

    const rawName = String(d?.name || item.name || '');
    const rawCreator = type === 'character' ? String(d?.creator || '') : '';
    const rawNotes = type === 'character' ? (d?.creator_notes || '') : '';
    const rawDesc = type === 'character' ? (d?.description || '') : '';
    const rawScen = type === 'character' ? (d?.scenario || '') : '';
    const rawPers = type === 'character' ? (d?.personality || '') : '';
    const rawEx = type === 'character' ? (d?.mes_example || '') : '';
    const rawFirst = type === 'character' ? (d?.first_mes || '') : '';
    const rawDataTags = type === 'character' && Array.isArray(d?.tags) ? d.tags : null;
    const rawAlt = type === 'character' && Array.isArray(d?.alternate_greetings) ? d.alternate_greetings : null;
    const rawAlt0 = rawAlt ? rawAlt[0] : '';
    const rawAltLen = rawAlt ? rawAlt.length : 0;
    const rawMembers = type === 'group' && Array.isArray(item.members) ? item.members : null;
    const rawId = type === 'group' ? String(item.id || '') : '';

    const prev = charSearchRecordCache.get(item);
    if (
        prev &&
        prev.type === type &&
        prev.rawName === rawName &&
        prev.rawTags === rawTags &&
        prev.rawCreator === rawCreator &&
        prev.rawNotes === rawNotes &&
        prev.rawDesc === rawDesc &&
        prev.rawScen === rawScen &&
        prev.rawPers === rawPers &&
        prev.rawEx === rawEx &&
        prev.rawFirst === rawFirst &&
        prev.rawDataTags === rawDataTags &&
        prev.rawAltLen === rawAltLen &&
        prev.rawAlt0 === rawAlt0 &&
        prev.rawMembers === rawMembers &&
        prev.rawId === rawId
    ) {
        return prev;
    }

    const nameFold = foldSearchText(rawName);
    const dataTagsText = rawDataTags ? rawDataTags.join(' ') : '';
    const tagsFold = foldSearchText(rawTags + (dataTagsText ? ' ' + dataTagsText : ''));
    const highMetaFold = type === 'group'
        ? foldSearchText((rawMembers ? rawMembers.join(' ') : '') + ' ' + rawId)
        : foldSearchText(
            rawCreator + '\n' +
            capText(rawNotes, 4096) + '\n' +
            capText(rawDesc, 4096),
        );
    const bodyFold = type === 'character'
        ? foldSearchText(
            capText(rawScen, 2048) + '\n' +
            capText(rawPers, 2048) + '\n' +
            capText(rawEx, 2048) + '\n' +
            capText(rawFirst, 4096) + '\n' +
            capAltGreetings(rawAlt, 2048),
        )
        : '';
    const combinedFold = `${nameFold}\n${tagsFold}\n${highMetaFold}\n${bodyFold}`;

    const rec = {
        type,
        rawName,
        rawTags,
        rawCreator,
        rawNotes,
        rawDesc,
        rawScen,
        rawPers,
        rawEx,
        rawFirst,
        rawDataTags,
        rawAltLen,
        rawAlt0,
        rawMembers,
        rawId,
        nameFold,
        tagsFold,
        highMetaFold,
        bodyFold,
        combinedFold,
        words: null,
    };
    charSearchRecordCache.set(item, rec);
    return rec;
}

/**
 * O(N) accent-folded character/group/tag search with WeakMap caching, field caps, and bounded typo fallback.
 * Falls back to Fuse.js only when explicitly disabled or when Fuse extended-search operators are used.
 * @param {any[]} entities
 * @param {unknown} rawTerm
 * @param {{ getTagNamesFn?: ((entity: any) => string[]) | null, fallbackFuzzyFn?: (() => { filteredData: any[], scoreMap: Map<any, number> }) | null }} [options]
 * @returns {{ filteredData: any[], scoreMap: Map<any, number> }}
 */
export function fastSearchEntitiesUI(entities, rawTerm, { getTagNamesFn = null, fallbackFuzzyFn = null } = {}) {
    const list = Array.isArray(entities) ? entities : [];
    const term = String(rawTerm || '').trim();
    if (!term) {
        return { filteredData: list, scoreMap: new Map() };
    }

    if (
        (globalThis.__ST_V8_DISABLE_CHAR_SEARCH__ === true || FUSE_EXTENDED_OP_RE.test(term)) &&
        typeof fallbackFuzzyFn === 'function'
    ) {
        return fallbackFuzzyFn();
    }

    const qFold = foldSearchText(term);
    if (!qFold) {
        return { filteredData: list, scoreMap: new Map() };
    }
    const tokens = qFold.split(/\s+/).filter(Boolean);
    const filteredData = [];
    const scoreMap = new Map();

    // v12.0.0: synchronously read worker-built normalized index when ready; schedule background rebuild on list change
    let workerIdx = null;
    if (globalThis.__ST_V12_DISABLE_COMPUTE_WORKER__ !== true && list.length >= 64) {
        const listSig = `${list.length}:${list[0]?.id ?? ''}:${list[list.length - 1]?.id ?? ''}`;
        workerIdx = getReadyCharIndex(listSig);
        if (!workerIdx) {
            const descriptors = [];
            for (let i = 0; i < list.length; i++) {
                const ent = list[i];
                const it = ent?.item;
                if (!it) continue;
                const d = it.data || it;
                descriptors.push({
                    key: `${ent.type}.${ent.id}`,
                    name: it.name || '',
                    tags: typeof getTagNamesFn === 'function' ? getTagNamesFn(ent) : [],
                    highMeta: `${d.creator || ''} ${d.creator_notes || ''}`,
                    body: `${d.description || ''} ${d.personality || ''} ${d.scenario || ''}`.slice(0, 600),
                });
            }
            scheduleCharIndexBuild(listSig, descriptors);
        }
    }

    for (let i = 0; i < list.length; i++) {
        const entity = list[i];
        const wKey = `${entity?.type}.${entity?.id}`;
        const rec = (workerIdx && workerIdx.get(wKey)) || getCachedEntitySearchRecord(entity, getTagNamesFn);
        if (!rec) continue;

        let allIn = true;
        let inName = 0;
        let inTags = 0;
        let inMeta = 0;
        for (let t = 0; t < tokens.length; t++) {
            const tok = tokens[t];
            if (rec.combinedFold.indexOf(tok) === -1) {
                allIn = false;
                break;
            }
            if (rec.nameFold.indexOf(tok) !== -1) inName++;
            else if (rec.tagsFold.indexOf(tok) !== -1) inTags++;
            else if (rec.highMetaFold.indexOf(tok) !== -1) inMeta++;
        }
        if (!allIn) continue;

        let score;
        if (rec.nameFold === qFold) {
            score = 0.001;
        } else if (rec.nameFold.startsWith(qFold)) {
            score = 0.02;
        } else if (rec.nameFold.indexOf(qFold) !== -1) {
            score = 0.05;
        } else if (inName === tokens.length) {
            score = 0.08;
        } else if (inName > 0 && inName + inTags === tokens.length) {
            score = 0.14;
        } else if (inTags === tokens.length) {
            score = 0.2;
        } else if (inName + inTags + inMeta === tokens.length) {
            score = inName > 0 ? 0.26 : (inTags > 0 ? 0.34 : 0.42);
        } else {
            score = inName > 0 ? 0.5 : (inTags > 0 ? 0.58 : 0.68);
        }

        filteredData.push(entity);
        scoreMap.set(`${entity.type}.${entity.id}`, score);
    }

    if (filteredData.length > 0 || qFold.length < 2) {
        return { filteredData, scoreMap };
    }

    // Bounded typo fallback on name + tag words only (avoids multi-hundred-ms Fuse Bitap scan)
    for (let i = 0; i < list.length; i++) {
        const entity = list[i];
        const rec = getCachedEntitySearchRecord(entity, getTagNamesFn);
        if (!rec) continue;
        if (rec.words === null) {
            rec.words = extractWords(rec.nameFold + ' ' + rec.tagsFold, 40);
        }
        const words = rec.words;
        if (words.length === 0) continue;

        let totalDist = 0;
        let matched = true;
        for (let t = 0; t < tokens.length; t++) {
            const tok = tokens[t];
            if (tok.length < 3) {
                if (rec.nameFold.indexOf(tok) === -1 && rec.tagsFold.indexOf(tok) === -1) {
                    matched = false;
                    break;
                }
                continue;
            }
            const maxDist = tok.length >= 6 ? 2 : 1;
            let bestDist = maxDist + 1;
            for (let w = 0; w < words.length; w++) {
                const word = words[w];
                if (word.indexOf(tok) !== -1) {
                    bestDist = 0;
                    break;
                }
                const dist = boundedLevenshtein(tok, word, maxDist);
                if (dist < bestDist) {
                    bestDist = dist;
                    if (bestDist === 0) break;
                }
            }
            if (bestDist > maxDist) {
                matched = false;
                break;
            }
            totalDist += bestDist;
        }
        if (matched) {
            filteredData.push(entity);
            scoreMap.set(`${entity.type}.${entity.id}`, Math.min(0.89, 0.62 + totalDist * 0.08));
        }
    }

    return { filteredData, scoreMap };
}

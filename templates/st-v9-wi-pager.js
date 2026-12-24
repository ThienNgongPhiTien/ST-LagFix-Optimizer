// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import fs from 'node:fs';
import path from 'node:path';

let wiShared;
try {
    wiShared = await import('./st-v9-wi-shared.js');
} catch {
    // @ts-ignore Fallback path when deployed inside SillyTavern src/
    wiShared = await import('../public/scripts/st-v9-wi-shared.js');
}
const { buildWiSearchRecord, countWiEntryKeys, scoreWiSearchTokens, tokenizeWiQuery } = wiShared;

const DEFAULT_FIELDS = {
    key: [],
    keysecondary: [],
    comment: '',
    content: '',
    constant: false,
    vectorized: false,
    selective: true,
    selectiveLogic: 0,
    addMemo: false,
    order: 100,
    position: 0,
    disable: false,
    ignoreBudget: false,
    excludeRecursion: false,
    preventRecursion: false,
    matchPersonaDescription: false,
    matchCharacterDescription: false,
    matchCharacterPersonality: false,
    matchCharacterDepthPrompt: false,
    matchScenario: false,
    matchCreatorNotes: false,
    delayUntilRecursion: 0,
    probability: 100,
    useProbability: true,
    depth: 4,
    group: '',
    groupOverride: false,
    groupWeight: 100,
    scanDepth: null,
    caseSensitive: null,
    matchWholeWords: null,
    useGroupScoring: null,
    automationId: '',
    outletName: '',
    role: 0,
    sticky: null,
    cooldown: null,
    delay: null,
    triggers: [],
    characterFilter: null,
};

/**
 * @param {Record<string, any>} raw
 * @param {(() => any) | null} [defaultFilterFactory]
 * @returns {Record<string, any>}
 */
function normalizeEntry(raw, defaultFilterFactory = null) {
    /** @type {Record<string, any>} */
    const e = { ...raw };
    for (const [k, def] of /** @type {Array<[string, any]>} */ (Object.entries(DEFAULT_FIELDS))) {
        if (k === 'characterFilter') {
            // Preserve ST 1.20.0 Array ([{type,name,state}]) and ST <=1.19 Object ({isExclude,names,tags}) intact
            if (e.characterFilter === undefined || e.characterFilter === null || typeof e.characterFilter !== 'object') {
                e.characterFilter = defaultFilterFactory ? defaultFilterFactory() : [];
            }
            continue;
        }
        if (e[k] === undefined) {
            if (Array.isArray(def)) e[k] = [];
            else if (def && typeof def === 'object') e[k] = { ...def };
            else e[k] = def;
        }
    }
    if (!Array.isArray(e.key)) e.key = [];
    if (!Array.isArray(e.keysecondary)) e.keysecondary = [];
    e.displayIndex = e.displayIndex ?? e.uid;
    return e;
}

/**
 * @param {any} book
 * @returns {{ entries: Array<Record<string, any>>, searchRecs: any[], sortedKeys: Array<{ id: string, text: string, count: number }> }}
 */
export function buildBookIndex(book) {
    const rawEntries = book?.entries && typeof book.entries === 'object' ? book.entries : {};
    /** @type {Array<Record<string, any>>} */
    const entries = [];
    /** @type {any[]} */
    const searchRecs = [];
    let hasObjectFilter = false;
    let hasArrayFilter = false;
    for (const uid of Object.keys(rawEntries)) {
        const cf = rawEntries[uid]?.characterFilter;
        if (Array.isArray(cf)) { hasArrayFilter = true; break; }
        if (cf && typeof cf === 'object') hasObjectFilter = true;
    }
    const defaultFilterFactory = (hasArrayFilter || !hasObjectFilter)
        ? () => []
        : () => ({ isExclude: false, names: [], tags: [] });

    for (const uid of Object.keys(rawEntries)) {
        const raw = rawEntries[uid];
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const entry = normalizeEntry(raw, defaultFilterFactory);
        if (entry.uid === undefined || entry.uid === null) {
            entry.uid = /^\d+$/.test(uid) ? Number(uid) : uid;
            if (entry.displayIndex === undefined || entry.displayIndex === null) entry.displayIndex = entry.uid;
        }
        entries.push(entry);
        searchRecs.push(buildWiSearchRecord(entry));
    }

    const sortedKeys = countWiEntryKeys(entries, [], new Map(), new Intl.Collator());
    return { entries, searchRecs, sortedKeys };
}

/**
 * @param {any} book
 * @param {{ pageSize?: number, search?: string, sortField?: string, sortOrder?: string, sortRule?: string, page?: number }} [options]
 * @param {ReturnType<typeof buildBookIndex> | null} [prebuiltIndex]
 * @returns {{ totalEntries: number, filteredCount: number, page: number, pageSize: number, totalPages: number, entries: Array<Record<string, any>> }}
 */
export function queryWorldInfoPage(book, options = {}, prebuiltIndex = null) {
    const index = prebuiltIndex || buildBookIndex(book);
    const pageSize = Math.max(1, Math.min(1000, Number(options.pageSize) || 25));
    const search = String(options.search || '').trim();
    const sortField = String(options.sortField || 'uid');
    const sortOrder = String(options.sortOrder || 'desc') === 'asc' ? 'asc' : 'desc';
    const sortRule = String(options.sortRule || '');

    /** @type {Array<Record<string, any>>} */
    let working = [];
    /** @type {Map<any, number> | null} */
    let scoreMap = null;

    if (!search) {
        working = index.entries.slice();
    } else {
        scoreMap = new Map();
        const tokens = tokenizeWiQuery(search);
        for (let i = 0; i < index.entries.length; i++) {
            const entry = index.entries[i];
            const score = scoreWiSearchTokens(index.searchRecs[i], tokens);
            if (score !== null) {
                working.push(entry);
                scoreMap.set(entry.uid, score);
            }
        }
    }

    const orderSign = sortOrder === 'asc' ? 1 : -1;
    if (working.length > 1) {
        /** @type {(a: Record<string, any>, b: Record<string, any>) => number} */
        let primarySort;
        if (sortRule === 'search' && scoreMap) {
            primarySort = (a, b) => (scoreMap.get(a.uid) ?? 1) - (scoreMap.get(b.uid) ?? 1);
        } else if (sortRule === 'custom') {
            primarySort = (a, b) => Number(a.displayIndex ?? 0) - Number(b.displayIndex ?? 0);
        } else if (sortRule === 'priority') {
            primarySort = (a, b) => (a.disable ? 2 : a.constant ? 0 : 1) - (b.disable ? 2 : b.constant ? 0 : 1);
        } else {
            primarySort = (a, b) => {
                const av = a[sortField];
                const bv = b[sortField];
                if (typeof av === 'string' && typeof bv === 'string') {
                    return sortRule === 'length'
                        ? orderSign * (av.length - bv.length)
                        : orderSign * av.localeCompare(bv);
                }
                return orderSign * (Number(av) - Number(bv));
            };
        }
        working.sort((a, b) => primarySort(a, b) || (b.order - a.order) || (a.uid - b.uid));
    }

    const filteredCount = working.length;
    const totalPages = Math.max(1, Math.ceil(filteredCount / pageSize));
    const page = Math.max(1, Math.min(totalPages, Number(options.page) || 1));
    const start = (page - 1) * pageSize;
    const entries = working.slice(start, start + pageSize);

    return {
        totalEntries: index.entries.length,
        filteredCount,
        page,
        pageSize,
        totalPages,
        entries,
    };
}

/**
 * @param {any} book
 * @param {{ query?: string, limit?: number }} [options]
 * @param {ReturnType<typeof buildBookIndex> | null} [prebuiltIndex]
 * @returns {{ totalUniqueKeys: number, keys: Array<{ id: string, text: string, count: number }> }}
 */
export function queryWorldInfoKeys(book, options = {}, prebuiltIndex = null) {
    const index = prebuiltIndex || buildBookIndex(book);
    const query = String(options.query || '').trim().toLowerCase();
    const limit = Math.max(1, Math.min(1000, Number(options.limit) || 100));
    const filtered = query
        ? index.sortedKeys.filter((item) => item.text.toLowerCase().includes(query))
        : index.sortedKeys;
    return {
        totalUniqueKeys: index.sortedKeys.length,
        keys: filtered.slice(0, limit),
    };
}

/**
 * @param {any} router
 * @param {{ getParsedBook?: ((pathToFile: string) => any) | null, sanitize?: ((filename: string) => string) | null, worldsDirOf?: ((req: any) => string | undefined) | null }} [deps]
 * @returns {boolean}
 */
export function registerV9WorldInfoPagerRoutes(router, { getParsedBook, sanitize, worldsDirOf } = {}) {
    if (!router || typeof router.post !== 'function' || router.__stV9PagerMounted) return false;
    router.__stV9PagerMounted = true;

    /** @type {Map<string, { mtimeMs: number, size: number, index: ReturnType<typeof buildBookIndex> }>} */
    const indexCache = new Map();
    const MAX_INDEX_CACHE = 8;

    const invalidatePagerIndex = (filePath) => {
        if (filePath) indexCache.delete(path.resolve(String(filePath)));
        else indexCache.clear();
    };
    const prevInv = globalThis.__ST_INVALIDATE_WI_PLUGIN_CACHE__;
    const wiInvalidators = (prevInv && /** @type {any} */ (prevInv)._stListeners instanceof Set)
        ? /** @type {Set<(filePath?: string) => void>} */ (/** @type {any} */ (prevInv)._stListeners)
        : new Set(typeof prevInv === 'function' ? [prevInv] : []);
    wiInvalidators.add(invalidatePagerIndex);
    if (!prevInv || !(/** @type {any} */ (prevInv)._stListeners instanceof Set)) {
        /** @param {string} [filePath] */
        const dispatch = (filePath) => {
            for (const fn of wiInvalidators) {
                try { fn(filePath); } catch {}
            }
        };
        dispatch._stListeners = wiInvalidators;
        globalThis.__ST_INVALIDATE_WI_PLUGIN_CACHE__ = dispatch;
    }

    /**
     * @param {string} pathToFile
     * @returns {{ st: import('node:fs').Stats, index: ReturnType<typeof buildBookIndex> }}
     */
    const getBookAndIndex = (pathToFile) => {
        const resolvedPath = path.resolve(pathToFile);
        const st = fs.statSync(resolvedPath);
        const cached = indexCache.get(resolvedPath);
        if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
            indexCache.delete(resolvedPath);
            indexCache.set(resolvedPath, cached);
            return { st, index: cached.index };
        }
        const book = typeof getParsedBook === 'function'
            ? getParsedBook(resolvedPath)
            : JSON.parse(fs.readFileSync(resolvedPath, 'utf8'));
        const index = buildBookIndex(book);
        if (indexCache.size >= MAX_INDEX_CACHE) {
            const oldestKey = indexCache.keys().next().value;
            if (oldestKey !== undefined) indexCache.delete(oldestKey);
        }
        indexCache.set(resolvedPath, { mtimeMs: st.mtimeMs, size: st.size, index });
        return { st, index };
    };

    /**
     * @param {any} req
     * @returns {{ name: string, pathToFile: string } | null}
     */
    const resolveBookPath = (req) => {
        const name = String(req.body?.name || '').trim();
        if (!name || name.includes('..') || /[\\/]/.test(name)) return null;
        const dirs = worldsDirOf ? worldsDirOf(req) : req.user?.directories?.worlds;
        if (!dirs) return null;
        const resolvedDirs = path.resolve(dirs);
        const filename = sanitize ? sanitize(`${name}.json`) : `${path.basename(name)}.json`;
        if (!filename || filename === '.json') return null;
        const resolvedTarget = path.resolve(resolvedDirs, filename);
        if (!resolvedTarget.startsWith(resolvedDirs + path.sep)) return null;
        return { name, pathToFile: resolvedTarget };
    };

    router.post('/st-v9-page', (req, res) => {
        try {
            const target = resolveBookPath(req);
            if (!target) return res.status(400).json({ ok: false, error: 'Missing world info name' });
            if (!fs.existsSync(target.pathToFile)) {
                return res.status(404).json({ ok: false, error: 'World file not found' });
            }
            const { st, index } = getBookAndIndex(target.pathToFile);
            const result = queryWorldInfoPage(null, req.body || {}, index);
            return res.json({
                ok: true,
                name: target.name,
                mtimeMs: st.mtimeMs,
                keyCount: index.sortedKeys.length,
                ...result,
            });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'World info page failed' });
        }
    });

    router.post('/st-v9-keys', (req, res) => {
        try {
            const target = resolveBookPath(req);
            if (!target) return res.status(400).json({ ok: false, error: 'Missing world info name' });
            if (!fs.existsSync(target.pathToFile)) {
                return res.status(404).json({ ok: false, error: 'World file not found' });
            }
            const { index } = getBookAndIndex(target.pathToFile);
            const result = queryWorldInfoKeys(null, req.body || {}, index);
            return res.json({
                ok: true,
                name: target.name,
                ...result,
            });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'World info keys failed' });
        }
    });

    return true;
}

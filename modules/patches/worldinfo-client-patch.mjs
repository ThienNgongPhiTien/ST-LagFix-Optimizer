import path from 'node:path';
import { patchJsFile } from '../patch-primitives.mjs';
import { isCoreHookApplied } from '../core-patch-specs.mjs';

export async function patchWorldInfoClient(ctx, wiServerReady) {
    const { stPath, backup } = ctx;
    const wiCliPath = path.join(stPath, 'public/scripts/world-info.js');
    const rCli = await patchJsFile(backup, wiCliPath, (src) => {
        let out = src;
        let didChange = false;

        // Part A: /api/worldinfo/names with response-shape guard (also auto-repairs old /api/worldinfo/list collision!)
        if (wiServerReady && !out.includes('/api/worldinfo/names')) {
            const newFetch = `export async function updateWorldInfoList() {\n    let result = null;\n    let data = null;\n    for (const _stWiNamesEp of ['/api/plugins/st-lagfix-server/worldinfo-names', '/api/worldinfo/names', '/api/settings/get']) {\n        try {\n            result = await fetch(_stWiNamesEp, {\n                method: 'POST',\n                headers: getRequestHeaders(),\n                body: JSON.stringify({}),\n            });\n            data = result && result.ok ? await result.json().catch(() => null) : null;\n            if (data && Array.isArray(data.world_names)) break;\n        } catch {}\n    }\n\n    if (result && result.ok && data) {`;

            const oldStockFetch = `export async function updateWorldInfoList() {\n    const result = await fetch('/api/settings/get', {\n        method: 'POST',\n        headers: getRequestHeaders(),\n        body: JSON.stringify({}),\n    });\n\n    if (result.ok) {\n        const data = await result.json();`;

            const oldPatchedListFetch = `export async function updateWorldInfoList() {\n    let result = await fetch('/api/worldinfo/list', {\n        method: 'POST',\n        headers: getRequestHeaders(),\n        body: JSON.stringify({}),\n    });\n\n    if (!result.ok) {\n        result = await fetch('/api/settings/get', {\n            method: 'POST',\n            headers: getRequestHeaders(),\n            body: JSON.stringify({}),\n        });\n    }\n\n    if (result.ok) {\n        const data = await result.json();`;

            if (out.includes(oldPatchedListFetch)) {
                out = out.replace(oldPatchedListFetch, newFetch);
                didChange = true;
            } else if (out.includes(oldStockFetch)) {
                out = out.replace(oldStockFetch, newFetch);
                didChange = true;
            }
        }

        // Part B: O(1) Map + Intl.Collator for worldEntryKeyOptionsCache
        if (!out.includes('worldEntryKeyOptionsMap')) {
            const cacheDecl = 'const worldEntryKeyOptionsCache = [];';
            const oldLoop = `    /** @type {Select2Option[]} */\n    const options = keyOptions.map(x => typeof x === 'string' ? { id: getSelect2OptionId(x), text: x } : x);\n    if (reset) worldEntryKeyOptionsCache.length = 0;\n    options.forEach(option => {\n        // Update the cache list\n        let cachedEntry = worldEntryKeyOptionsCache.find(x => x.id == option.id);\n        if (cachedEntry) {\n            cachedEntry.count += !remove ? 1 : -1;\n        } else if (!remove) {\n            worldEntryKeyOptionsCache.push(option);\n            cachedEntry = option;\n            cachedEntry.count = 1;\n        }\n    });`;
            const newLoop = `    if (reset) {\n        worldEntryKeyOptionsCache.length = 0;\n        worldEntryKeyOptionsMap.clear();\n    }\n    for (let i = 0; i < keyOptions.length; i++) {\n        const raw = keyOptions[i];\n        /** @type {Select2Option} */\n        const option = typeof raw === 'string' ? { id: getSelect2OptionId(raw), text: raw } : raw;\n        const idKey = String(option.id);\n        const cachedEntry = worldEntryKeyOptionsMap.get(idKey);\n        if (cachedEntry) {\n            cachedEntry.count += !remove ? 1 : -1;\n        } else if (!remove) {\n            option.count = 1;\n            worldEntryKeyOptionsCache.push(option);\n            worldEntryKeyOptionsMap.set(idKey, option);\n        }\n    }`;
            const oldSort = 'worldEntryKeyOptionsCache.sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));';
            const newSort = 'worldEntryKeyOptionsCache.sort((a, b) => b.count - a.count || worldEntryKeyCollator.compare(a.text, b.text));';

            if (out.includes(cacheDecl) && out.includes(oldLoop)) {
                out = out.replace(
                    cacheDecl,
                    `${cacheDecl}\n/** @type {Map<string, Select2Option>} O(1) lookup index for worldEntryKeyOptionsCache */\nconst worldEntryKeyOptionsMap = new Map();\nconst worldEntryKeyCollator = new Intl.Collator();`,
                );
                out = out.replace(oldLoop, newLoop);
                if (out.includes(oldSort)) out = out.replace(oldSort, newSort);
                didChange = true;
            }
        }

        // Part C: Hardware-aware LRU RegExp cache + Active Worldbook/Card Keyword Counter for World Info
        if (!out.includes('async scanActiveKeywords()')) {
            const parseFnAnchor = 'export function parseRegexFromString(input) {';
            const oldMatchKeys = `        // If the needle is a regex, we do regex pattern matching and override all the other options\n        const keyRegex = parseRegexFromString(needle);\n        if (keyRegex) {\n            return keyRegex.test(haystack);\n        }\n\n        // Otherwise we do normal matching of plaintext with the chosen entry settings\n        haystack = this.#transformString(haystack, entry);\n        const transformedString = this.#transformString(needle, entry);\n        const matchWholeWords = entry.matchWholeWords ?? world_info_match_whole_words;\n\n        if (matchWholeWords) {\n            const keyWords = transformedString.split(/\\s+/);\n\n            if (keyWords.length > 1) {\n                return haystack.includes(transformedString);\n            } else {\n                // Use custom boundaries to include punctuation and other non-alphanumeric characters\n                const regex = new RegExp(\`(?:^|\\\\W)(\${escapeRegex(transformedString)})(?:\$|\\\\W)\`);\n                if (regex.test(haystack)) {\n                    return true;\n                }\n            }\n        }`;
            const newMatchKeys = `        // If the needle is a regex, we do regex pattern matching and override all the other options\n        const keyRegex = _wiGetCachedParsedRegex(needle);\n        if (keyRegex) {\n            return keyRegex.test(haystack);\n        }\n\n        // Otherwise we do normal matching of plaintext with the chosen entry settings\n        haystack = this.#transformString(haystack, entry);\n        const transformedString = this.#transformString(needle, entry);\n        const matchWholeWords = entry.matchWholeWords ?? world_info_match_whole_words;\n\n        if (matchWholeWords) {\n            const keyWords = transformedString.split(/\\s+/);\n\n            if (keyWords.length > 1) {\n                return haystack.includes(transformedString);\n            } else {\n                // Use custom boundaries to include punctuation and other non-alphanumeric characters\n                const regex = _wiGetCachedWholeWordRegex(transformedString);\n                if (regex.test(haystack)) {\n                    return true;\n                }\n            }\n        }`;

            const cacheBlock = `const _wiRegexCache = new Map();\nfunction _wiComputeHw(hostRamGB = null) {\n    const isMob = typeof navigator !== 'undefined' && /Android|webOS|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');\n    const devMemGB = (typeof navigator !== 'undefined' && Number(navigator.deviceMemory)) || (isMob ? 4 : 8);\n    const cpuCores = (typeof navigator !== 'undefined' && Number(navigator.hardwareConcurrency)) || 4;\n    const heapLimitMB = (typeof performance !== 'undefined' && performance.memory?.jsHeapSizeLimit)\n        ? Math.round(performance.memory.jsHeapSizeLimit / 1048576)\n        : (isMob ? 1024 : 4096);\n    const effRamGB = (typeof hostRamGB === 'number' && Number.isFinite(hostRamGB) && hostRamGB > 0) ? Math.round(hostRamGB) : null;\n    if (isMob && ((effRamGB ? effRamGB <= 4 : devMemGB <= 4) || heapLimitMB <= 1200)) {\n        return { tier: effRamGB ? \`Điện thoại \${effRamGB} GB RAM\` : 'Điện thoại / RAM thấp (≤4 GB)', recommended: 2500, maxSafe: 6000, hostRamGB: effRamGB, devMemGB, heapLimitMB, isMob: true };\n    }\n    if (isMob || (effRamGB ? effRamGB <= 6 : devMemGB <= 6) || heapLimitMB <= 2200) {\n        return { tier: isMob ? (effRamGB ? \`Điện thoại \${effRamGB} GB RAM\` : 'Điện thoại tầm trung (6–8 GB)') : (effRamGB ? \`Laptop / PC \${effRamGB} GB RAM\` : 'Laptop / PC RAM vừa (≤6 GB)'), recommended: 4000, maxSafe: 12000, hostRamGB: effRamGB, devMemGB, heapLimitMB, isMob };\n    }\n    if (effRamGB && effRamGB >= 24) {\n        return { tier: \`PC \${effRamGB} GB RAM (64-bit)\`, recommended: 10000, maxSafe: 80000, hostRamGB: effRamGB, devMemGB, heapLimitMB, isMob: false };\n    }\n    if ((effRamGB && effRamGB >= 12) || (!effRamGB && cpuCores >= 12 && heapLimitMB >= 3500)) {\n        return { tier: effRamGB ? \`PC \${effRamGB} GB RAM (64-bit)\` : 'PC 64-bit (Đa nhân • trình duyệt ẩn RAM >8 GB)', recommended: 5000, maxSafe: 50000, hostRamGB: effRamGB, devMemGB, heapLimitMB, isMob: false };\n    }\n    return { tier: effRamGB ? \`PC / Laptop \${effRamGB} GB RAM (64-bit)\` : 'PC / Laptop (≥8 GB RAM, 64-bit)', recommended: 5000, maxSafe: 25000, hostRamGB: effRamGB, devMemGB, heapLimitMB, isMob: false };\n}\nlet _wiRegexHw = _wiComputeHw((() => {\n    try {\n        const v = Number(sessionStorage.getItem('st_speedboost_host_ram_gb'));\n        return Number.isFinite(v) && v > 0 ? v : null;\n    } catch { return null; }\n})());\nlet _wiRegexCacheMax = _wiRegexHw.recommended;\nlet _wiRegexCacheHits = 0;\nlet _wiRegexCacheMisses = 0;\ntry {\n    const saved = JSON.parse(localStorage.getItem('st_speedboost_prefs_v2') || '{}');\n    if (typeof saved.wiRegexCacheMax === 'number' && Number.isFinite(saved.wiRegexCacheMax)) {\n        _wiRegexCacheMax = Math.max(0, Math.min(_wiRegexHw.maxSafe, Math.round(saved.wiRegexCacheMax)));\n    }\n} catch {}\nfunction _wiTrimRegexCache() {\n    if (_wiRegexCacheMax <= 0) {\n        _wiRegexCache.clear();\n        return;\n    }\n    while (_wiRegexCache.size > _wiRegexCacheMax) {\n        _wiRegexCache.delete(_wiRegexCache.keys().next().value);\n    }\n}\nfunction _wiGetCachedParsedRegex(needle) {\n    if (typeof needle !== 'string' || needle.length < 2 || needle.charCodeAt(0) !== 47) return null;\n    if (_wiRegexCacheMax <= 0) return parseRegexFromString(needle);\n    const k = 'r:' + needle;\n    if (_wiRegexCache.has(k)) {\n        const re = _wiRegexCache.get(k);\n        if (_wiRegexCache.size >= _wiRegexCacheMax * 0.9) {\n            _wiRegexCache.delete(k);\n            _wiRegexCache.set(k, re);\n        }\n        _wiRegexCacheHits++;\n        if (re) re.lastIndex = 0;\n        return re;\n    }\n    _wiRegexCacheMisses++;\n    const re = parseRegexFromString(needle);\n    _wiRegexCache.set(k, re);\n    _wiTrimRegexCache();\n    return re;\n}\nfunction _wiGetCachedWholeWordRegex(transformedString) {\n    if (_wiRegexCacheMax <= 0) {\n        return new RegExp(\`(?:^|\\\\W)(\${escapeRegex(transformedString)})(?:\$|\\\\W)\`);\n    }\n    const k = 'w:' + transformedString;\n    if (_wiRegexCache.has(k)) {\n        const re = _wiRegexCache.get(k);\n        if (_wiRegexCache.size >= _wiRegexCacheMax * 0.9) {\n            _wiRegexCache.delete(k);\n            _wiRegexCache.set(k, re);\n        }\n        _wiRegexCacheHits++;\n        re.lastIndex = 0;\n        return re;\n    }\n    _wiRegexCacheMisses++;\n    const re = new RegExp(\`(?:^|\\\\W)(\${escapeRegex(transformedString)})(?:\$|\\\\W)\`);\n    _wiRegexCache.set(k, re);\n    _wiTrimRegexCache();\n    return re;\n}\nif (typeof window !== 'undefined') {\n    window.__ST_WI_REGEX_CACHE__ = {\n        getHardwareProfile: () => ({ ..._wiRegexHw }),\n        setHostRamGB(gb) {\n            const n = Number(gb);\n            if (!Number.isFinite(n) || n <= 0) return { ..._wiRegexHw };\n            _wiRegexHw = _wiComputeHw(n);\n            try {\n                const saved = JSON.parse(localStorage.getItem('st_speedboost_prefs_v2') || '{}');\n                if (typeof saved.wiRegexCacheMax === 'number' && Number.isFinite(saved.wiRegexCacheMax)) {\n                    _wiRegexCacheMax = Math.max(0, Math.min(_wiRegexHw.maxSafe, Math.round(saved.wiRegexCacheMax)));\n                } else {\n                    _wiRegexCacheMax = Math.max(0, Math.min(_wiRegexHw.maxSafe, _wiRegexCacheMax));\n                }\n            } catch {\n                _wiRegexCacheMax = Math.max(0, Math.min(_wiRegexHw.maxSafe, _wiRegexCacheMax));\n            }\n            _wiTrimRegexCache();\n            return { ..._wiRegexHw };\n        },\n        getLimit: () => _wiRegexCacheMax,\n        setLimit(val) {\n            const num = Number(val);\n            const raw = Number.isFinite(num) ? Math.round(num) : _wiRegexHw.recommended;\n            const clamped = raw > _wiRegexHw.maxSafe;\n            _wiRegexCacheMax = Math.max(0, Math.min(_wiRegexHw.maxSafe, raw));\n            _wiTrimRegexCache();\n            return { applied: _wiRegexCacheMax, clamped, maxSafe: _wiRegexHw.maxSafe };\n        },\n        getStats() {\n            return {\n                size: _wiRegexCache.size,\n                limit: _wiRegexCacheMax,\n                hits: _wiRegexCacheHits,\n                misses: _wiRegexCacheMisses,\n                maxSafe: _wiRegexHw.maxSafe,\n                recommended: _wiRegexHw.recommended,\n                tier: _wiRegexHw.tier,\n                hostRamGB: _wiRegexHw.hostRamGB,\n                heapLimitMB: _wiRegexHw.heapLimitMB,\n                estCurrentMB: +((_wiRegexCache.size * 0.9) / 1024).toFixed(2),\n                estLimitMB: +((_wiRegexCacheMax * 0.9) / 1024).toFixed(2),\n            };\n        },\n        clear() {\n            _wiRegexCache.clear();\n            _wiRegexCacheHits = 0;\n            _wiRegexCacheMisses = 0;\n        },\n        async scanActiveKeywords() {\n            const countBook = async (worldName) => {\n                const data = await loadWorldInfo(worldName).catch(() => null);\n                if (!data || !data.entries) return { name: worldName, enabledEntries: 0, keys: 0, regexKeys: 0, uniqueSet: new Set() };\n                const list = Object.values(data.entries);\n                let enabledEntries = 0, keys = 0, regexKeys = 0;\n                const uniqueSet = new Set();\n                for (const e of list) {\n                    if (!e || e.disable) continue;\n                    enabledEntries++;\n                    const allKeys = [\n                        ...(Array.isArray(e.key) ? e.key : []),\n                        ...(Array.isArray(e.keysecondary) ? e.keysecondary : []),\n                    ];\n                    for (const rawK of allKeys) {\n                        if (typeof rawK !== 'string') continue;\n                        const k = rawK.trim();\n                        if (!k) continue;\n                        keys++;\n                        const isRegex = k.length >= 2 && k.charCodeAt(0) === 47 && parseRegexFromString(k) !== null;\n                        if (isRegex) regexKeys++;\n                        uniqueSet.add(isRegex ? ('r:' + k) : ('w:' + k.toLowerCase()));\n                    }\n                }\n                return { name: worldName, enabledEntries, keys, regexKeys, uniqueSet };\n            };\n            const globalNames = Array.isArray(selected_world_info) ? [...new Set(selected_world_info.filter(Boolean))] : [];\n            const globalSeen = new Set(globalNames);\n            const character = (typeof this_chid !== 'undefined' && characters?.[this_chid]) ? characters[this_chid] : null;\n            const cardName = character?.name || '';\n            const cardWorldSet = new Set();\n            const baseWorld = character?.data?.extensions?.world;\n            if (baseWorld) cardWorldSet.add(baseWorld);\n            try {\n                if (character) {\n                    const fileName = getCharaFilename(this_chid);\n                    const extraCharLore = world_info?.charLore?.find((e) => e.name === fileName);\n                    if (extraCharLore && Array.isArray(extraCharLore.extraBooks)) {\n                        for (const b of extraCharLore.extraBooks) if (b) cardWorldSet.add(b);\n                    }\n                }\n            } catch {}\n            const cardNames = [...cardWorldSet];\n            const extraNames = [];\n            const chatWorld = chat_metadata?.[METADATA_KEY];\n            if (chatWorld && !globalSeen.has(chatWorld) && !cardWorldSet.has(chatWorld)) extraNames.push(chatWorld);\n            const personaWorld = power_user?.persona_description_lorebook;\n            if (personaWorld && !globalSeen.has(personaWorld) && !cardWorldSet.has(personaWorld) && personaWorld !== chatWorld) extraNames.push(personaWorld);\n            const [globalRes, cardRes, extraRes] = await Promise.all([\n                Promise.all(globalNames.map(countBook)),\n                Promise.all(cardNames.map(countBook)),\n                Promise.all(extraNames.map(countBook)),\n            ]);\n            let embEntries = 0, embKeys = 0, embRegex = 0;\n            const embSet = new Set();\n            if (cardNames.length === 0 && character?.data?.character_book?.entries) {\n                const embList = Array.isArray(character.data.character_book.entries)\n                    ? character.data.character_book.entries\n                    : Object.values(character.data.character_book.entries);\n                for (const e of embList) {\n                    if (!e || e.enabled === false || e.disable === true) continue;\n                    embEntries++;\n                    const ks = [\n                        ...(Array.isArray(e.keys) ? e.keys : (Array.isArray(e.key) ? e.key : [])),\n                        ...(Array.isArray(e.secondary_keys) ? e.secondary_keys : (Array.isArray(e.keysecondary) ? e.keysecondary : [])),\n                    ];\n                    for (const rawK of ks) {\n                        if (typeof rawK !== 'string') continue;\n                        const k = rawK.trim();\n                        if (!k) continue;\n                        embKeys++;\n                        const isRegex = k.length >= 2 && k.charCodeAt(0) === 47 && parseRegexFromString(k) !== null;\n                        if (isRegex) embRegex++;\n                        embSet.add(isRegex ? ('r:' + k) : ('w:' + k.toLowerCase()));\n                    }\n                }\n            }\n            const summarize = (arr) => {\n                const u = new Set();\n                let enabledEntries = 0, keys = 0, regexKeys = 0;\n                const books = [];\n                for (const r of arr) {\n                    enabledEntries += r.enabledEntries;\n                    keys += r.keys;\n                    regexKeys += r.regexKeys;\n                    for (const x of r.uniqueSet) u.add(x);\n                    books.push({ name: r.name, enabledEntries: r.enabledEntries, keys: r.keys, uniqueKeys: r.uniqueSet.size, regexKeys: r.regexKeys });\n                }\n                return { books, enabledEntries, keys, uniqueKeys: u.size, regexKeys, uniqueSet: u };\n            };\n            const gSum = summarize(globalRes);\n            const cSum = summarize(cardRes);\n            const eSum = summarize(extraRes);\n            const allUnique = new Set([...gSum.uniqueSet, ...cSum.uniqueSet, ...eSum.uniqueSet, ...embSet]);\n            const cardOnlyBooks = cardRes.filter((r) => !globalSeen.has(r.name));\n            const totalEntries = gSum.enabledEntries + cardOnlyBooks.reduce((a, r) => a + r.enabledEntries, 0) + eSum.enabledEntries + embEntries;\n            const totalKeys = gSum.keys + cardOnlyBooks.reduce((a, r) => a + r.keys, 0) + eSum.keys + embKeys;\n            const totalRegexKeys = gSum.regexKeys + cardOnlyBooks.reduce((a, r) => a + r.regexKeys, 0) + eSum.regexKeys + embRegex;\n            const uniqueKeys = allUnique.size;\n            const estMB = +((uniqueKeys * 0.9) / 1024).toFixed(2);\n            const suggestedLimit = Math.min(_wiRegexHw.maxSafe, Math.max(500, Math.ceil((uniqueKeys * 1.25) / 500) * 500));\n            return {\n                cardName,\n                global: { books: gSum.books, enabledEntries: gSum.enabledEntries, keys: gSum.keys, uniqueKeys: gSum.uniqueKeys, regexKeys: gSum.regexKeys },\n                card: { books: cSum.books, enabledEntries: cSum.enabledEntries + embEntries, keys: cSum.keys + embKeys, uniqueKeys: new Set([...cSum.uniqueSet, ...embSet]).size, regexKeys: cSum.regexKeys + embRegex, embeddedOnly: embEntries > 0 },\n                extra: { books: eSum.books, enabledEntries: eSum.enabledEntries, keys: eSum.keys, uniqueKeys: eSum.uniqueKeys },\n                total: { enabledEntries: totalEntries, keys: totalKeys, uniqueKeys, regexKeys: totalRegexKeys, estMB, suggestedLimit },\n            };\n        },\n    };\n    try { window.dispatchEvent(new CustomEvent('st-wi-cache-ready')); } catch {}\n}\n\n`;

            if (out.includes('const _wiRegexCache = new Map();') && out.includes(parseFnAnchor)) {
                // Upgrade existing v1.3.1/v1.3.2 cache block cleanly in place
                const startIdx = out.indexOf('const _wiRegexCache = new Map();');
                const endIdx = out.indexOf(parseFnAnchor, startIdx);
                if (startIdx >= 0 && endIdx > startIdx) {
                    out = out.slice(0, startIdx) + cacheBlock + out.slice(endIdx);
                    didChange = true;
                }
            } else if (out.includes(parseFnAnchor) && out.includes(oldMatchKeys)) {
                out = out.replace(parseFnAnchor, cacheBlock + parseFnAnchor);
                out = out.replace(oldMatchKeys, newMatchKeys);
                didChange = true;
            }
        }

        // Part D: Worldbook 500-1000/page Virtualizer v4.2 (True Real-Template Pool keeping ALL real <select> options -> 0.00px shift in EVERY language/theme + In-Place Recycling + Virtualized Open-All 100% + Lazy Select2 + Zero-Layout Search/Sort + Delta Save)
        const newVirtualCtrlBlock = `let _stWiRealDormantTpl = null;
let _stWiStateIdxMap = null;
let _stWiPosIdxMap = null;
let _stWiDefaultCommentPh = 'Entry Title/Memo';
let _stWiDormantLangSig = '';
function _stWiBuildRealDormantTpl() {
    const src = WI_ENTRY_HEADER_TEMPLATE && WI_ENTRY_HEADER_TEMPLATE[0];
    if (!src) return null;
    const firstPosOpt = src.querySelector('select[name="position"] option');
    const langSig = firstPosOpt ? (firstPosOpt.textContent || '').trim() : '';
    if (_stWiRealDormantTpl && _stWiDormantLangSig === langSig) return _stWiRealDormantTpl;
    const clone = src.cloneNode(true);
    clone.classList.add('st-wi-dormant');
    const body = clone.querySelector('.inline-drawer-content');
    if (body) body.remove();
    // KEEP ALL REAL <option>s inside entryStateSelector (3 opts) & position (10 opts)!
    // Because ST's .widthNatural forces width: unset !important, keeping all real options guarantees
    // 0.00px Horizontal Layout Shift in EVERY language (EN/VI/ZH/JP) and EVERY custom theme!
    _stWiStateIdxMap = new Map();
    const stSel = clone.querySelector('select[name="entryStateSelector"]');
    if (stSel) {
        for (let i = 0; i < stSel.options.length; i++) {
            _stWiStateIdxMap.set(String(stSel.options[i].value || ''), i);
        }
    }
    _stWiPosIdxMap = new Map();
    const posSel = clone.querySelector('select[name="position"]');
    if (posSel) {
        for (let i = 0; i < posSel.options.length; i++) {
            const o = posSel.options[i];
            _stWiPosIdxMap.set(String(o.value ?? '') + ':' + String(o.getAttribute('data-role') ?? ''), i);
        }
    }
    const ta = clone.querySelector('textarea[name="comment"]');
    if (ta) {
        _stWiDefaultCommentPh = ta.getAttribute('placeholder') || 'Entry Title/Memo';
        ta.readOnly = true;
    }
    clone.querySelectorAll('input').forEach((inp) => { inp.readOnly = true; });
    _stWiRealDormantTpl = clone;
    _stWiDormantLangSig = langSig;
    return clone;
}

const _stWiVirtualCtrl = {
    __stWiVirtV47: true,
    sessionId: 0,
    active: false,
    page: [],
    name: '',
    data: null,
    isCustomOrder: false,
    listEl: null,
    scrollerEl: null,
    topSpacer: null,
    bottomSpacer: null,
    scrollTargets: [],
    scrollHandler: null,
    resizeHandler: null,
    interactHandler: null,
    toggleBound: false,
    scrollRafId: 0,
    hydrateRafId: 0,
    settleTimer: null,
    isScrolling: false,
    _lastScrollTop: -1,
    _cachedListOffsetTop: 0,
    _cachedViewH: 0,
    _hydratingNow: false,
    allExpanded: false,
    expandedUids: new Set(),
    collapsedUids: new Set(),
    measuredClosed: new Map(),
    measuredOpen: new Map(),
    estClosedH: 45,
    estOpenH: 460,
    estOpenCalibrated: false,
    _lockedTotalH: 0,
    _headerOffsetH: 0,
    winStart: -1,
    winEnd: -1,
    mountedMap: new Map(),
    dormantPool: [],
    metaMap: new WeakMap(),
    hydratedSet: new Set(),
    peakHydrated: 0,
    pageSize: 0,
    totalPage: 0,
    teardown() {
        this.sessionId++;
        this.active = false;
        this.isScrolling = false;
        this.allExpanded = false;
        if (this.scrollRafId) {
            cancelAnimationFrame(this.scrollRafId);
            this.scrollRafId = 0;
        }
        if (this.hydrateRafId) {
            cancelAnimationFrame(this.hydrateRafId);
            this.hydrateRafId = 0;
        }
        if (this.settleTimer) {
            clearTimeout(this.settleTimer);
            this.settleTimer = null;
        }
        if (this.scrollHandler && this.scrollTargets.length) {
            for (let i = 0; i < this.scrollTargets.length; i++) {
                try { this.scrollTargets[i].removeEventListener('scroll', this.scrollHandler); } catch {}
            }
        }
        if (this.resizeHandler) {
            try { window.removeEventListener('resize', this.resizeHandler); } catch {}
        }
        if (this.scrollerEl) {
            try { this.scrollerEl.style.overflowAnchor = ''; } catch {}
        }
        if (this.listEl) {
            try {
                this.listEl.removeAttribute('data-st-virtual');
                this.listEl.style.contain = '';
                this.listEl.style.height = '';
            } catch {}
            if (this.interactHandler) {
                this.listEl.removeEventListener('pointerdown', this.interactHandler, true);
                this.listEl.removeEventListener('focusin', this.interactHandler, true);
                this.listEl.removeEventListener('click', this.interactHandler, true);
            }
            if (this.toggleBound) {
                try { $(this.listEl).off('inline-drawer-toggle.stWiVirt'); } catch {}
            }
        }
        this.page = [];
        this.name = '';
        this.data = null;
        this.listEl = null;
        this.scrollerEl = null;
        this._cachedScroller = null;
        this.topSpacer = null;
        this.bottomSpacer = null;
        this.scrollTargets = [];
        this.scrollHandler = null;
        this.resizeHandler = null;
        this.interactHandler = null;
        this._cachedListOffsetTop = 0;
        this._cachedViewH = 0;
        this.toggleBound = false;
        this.winStart = -1;
        this.winEnd = -1;
        this.mountedMap.clear();
        this.hydratedSet.clear();
        this.expandedUids.clear();
        this.collapsedUids.clear();
        this.measuredClosed.clear();
        this.measuredOpen.clear();
        this.estOpenCalibrated = false;
        this._lockedTotalH = 0;
        this._headerOffsetH = 0;
        this.peakHydrated = 0;
        this.pageSize = 0;
        this.totalPage = 0;
    },
    isEntryExpanded(uid) {
        const key = String(uid);
        return this.allExpanded ? !this.collapsedUids.has(key) : this.expandedUids.has(key);
    },
    getRowHeight(uid, expanded) {
        const key = String(uid);
        if (expanded) return this.measuredOpen.get(key) || this.estOpenH;
        return this.measuredClosed.get(key) || this.estClosedH;
    },
    sumHeights(fromIdx, toIdx) {
        let sum = 0;
        const len = this.page.length;
        const hi = Math.min(toIdx, len);
        for (let i = Math.max(0, fromIdx); i < hi; i++) {
            const e = this.page[i];
            if (!e) continue;
            sum += this.getRowHeight(e.uid, this.isEntryExpanded(e.uid));
        }
        return sum;
    },
    syncMetricsFromReal(realRows, listEl) {
        if (!listEl) return;
        try {
            const arr = Array.isArray(realRows) ? realRows : (realRows ? [realRows] : []);
            let sumH = 0;
            let cnt = 0;
            let sampleEl = null;
            for (let i = 0; i < arr.length; i++) {
                const el = arr[i];
                if (!el || !el.isConnected) continue;
                if (!sampleEl) sampleEl = el;
                const h = Math.round(el.getBoundingClientRect().height);
                if (h >= 28 && h <= 360) {
                    const uid = el.getAttribute('uid');
                    if (uid != null && !el.classList.contains('st-wi-open')) {
                        this.measuredClosed.set(String(uid), h);
                    }
                    sumH += h;
                    cnt++;
                }
            }
            if (cnt > 0) this.estClosedH = Math.round(sumH / cnt);
            if (!sampleEl) return;
            const st = listEl.style;
            const mW = (sel) => {
                const el = sampleEl.querySelector(sel);
                if (!el) return 0;
                const w = Math.round(el.getBoundingClientRect().width);
                return w > 12 ? w : 0;
            };
            const sW = mW('select[name="entryStateSelector"]');
            const pW = mW('select[name="position"]');
            if (sW) st.setProperty('--st-wi-state-w', sW + 'px');
            if (pW) st.setProperty('--st-wi-pos-w', pW + 'px');
        } catch {}
    },
    syncContainerSize(force = false) {
        // v4.7: keep natural height (no contain:size!), preserve contain:layout style to isolate 40k+ background DOM/iframes,
        // and disable browser overflow-anchor so in-place dormant row recycling NEVER triggers Chrome's scroll-anchoring jump loop!
        if (!this.listEl || !this.active) return;
        const ls = this.listEl.style;
        if (ls.height) ls.height = '';
        if (ls.contain !== 'layout style') ls.contain = 'layout style';
        if (ls.overflowAnchor !== 'none') ls.overflowAnchor = 'none';
        const sc = this.scrollerEl;
        if (sc && sc.style && sc.style.overflowAnchor !== 'none') sc.style.overflowAnchor = 'none';
    },
    refreshViewportCache() {
        const sc = this.scrollerEl || this.detectScroller();
        this.scrollerEl = sc;
        const vh = window.innerHeight || 900;
        if (sc && sc !== document.documentElement) {
            const scRect = sc.getBoundingClientRect();
            const visTop = Math.max(0, scRect.top);
            const visBottom = Math.min(vh, scRect.bottom > 0 ? scRect.bottom : vh);
            this._cachedViewH = Math.max(260, visBottom - visTop);
            if (this.topSpacer) {
                const topRect = this.topSpacer.getBoundingClientRect();
                this._cachedListOffsetTop = Math.max(0, Math.round((topRect.top - scRect.top) + sc.scrollTop));
            }
        } else {
            this._cachedViewH = Math.max(260, vh);
            this._cachedListOffsetTop = 0;
        }
    },
    fillDormantRow(el, entry, isExpanded) {
        const r = el._stRefs;
        if (!r) return el;
        el.setAttribute('uid', String(entry.uid));
        el.classList.toggle('disabledWIEntry', !!entry.disable);
        el.classList.toggle('st-wi-dormant-open', !!isExpanded);
        if (r.drag) r.drag.style.display = this.isCustomOrder ? '' : 'none';
        if (r.icon) {
            r.icon.classList.toggle('up', !!isExpanded);
            r.icon.classList.toggle('down', !isExpanded);
            r.icon.classList.toggle('fa-circle-chevron-up', !!isExpanded);
            r.icon.classList.toggle('fa-circle-chevron-down', !isExpanded);
        }
        if (r.kill) {
            r.kill.classList.toggle('fa-toggle-on', !entry.disable);
            r.kill.classList.toggle('fa-toggle-off', !!entry.disable);
        }
        if (r.comment) {
            const nextVal = entry.comment || '';
            if (r.comment.value !== nextVal) r.comment.value = nextVal;
            if (!nextVal) {
                const nextPh = (Array.isArray(entry.key) && entry.key.length) ? entry.key.join(', ').slice(0, 100) : _stWiDefaultCommentPh;
                if (r.comment.placeholder !== nextPh) r.comment.placeholder = nextPh;
            }
            el.classList.toggle('st-wi-multiline', nextVal.length > 44 || nextVal.indexOf('\\n') !== -1);
        }
        if (r.stateSel) {
            const stKey = entry.constant ? 'constant' : (entry.vectorized ? 'vectorized' : 'normal');
            const stIdx = _stWiStateIdxMap?.get(stKey) ?? 1;
            if (r.stateSel.selectedIndex !== stIdx) r.stateSel.selectedIndex = stIdx;
        }
        const posVal = Number(entry.position ?? 0);
        if (r.posSel) {
            const roleKey = posVal === 4 ? String(entry.role ?? 0) : '';
            const posIdx = _stWiPosIdxMap?.get(String(posVal) + ':' + roleKey) ?? _stWiPosIdxMap?.get(String(posVal) + ':') ?? 0;
            if (r.posSel.selectedIndex !== posIdx) r.posSel.selectedIndex = posIdx;
        }
        if (r.depth) {
            if (r.depth.style.width !== 'calc(3em + 15px)') r.depth.style.width = 'calc(3em + 15px)';
            if (posVal === 4) {
                const dv = String(entry.depth ?? 4);
                if (r.depth.value !== dv) r.depth.value = dv;
                if (r.depth.disabled) r.depth.disabled = false;
                if (r.depth.style.visibility !== 'visible') r.depth.style.visibility = 'visible';
            } else {
                if (r.depth.value !== '') r.depth.value = '';
                if (!r.depth.disabled) r.depth.disabled = true;
                if (r.depth.style.visibility !== 'hidden') r.depth.style.visibility = 'hidden';
            }
        }
        if (r.order) {
            const ov = String(entry.order ?? 100);
            if (r.order.value !== ov) r.order.value = ov;
            if (r.order.style.width !== 'calc(3em + 15px)') r.order.style.width = 'calc(3em + 15px)';
        }
        if (r.prob) {
            const pv = String(entry.probability ?? 100);
            if (r.prob.value !== pv) r.prob.value = pv;
            if (r.prob.style.width !== 'calc(3em + 15px)') r.prob.style.width = 'calc(3em + 15px)';
        }
        const nextMinH = isExpanded ? (this.getRowHeight(entry.uid, true) + 'px') : '';
        if (el.style.minHeight !== nextMinH) el.style.minHeight = nextMinH;
        this.metaMap.set(el, { entry });
        return el;
    },
    acquireDormant(entry, isExpanded) {
        let el = this.dormantPool.pop();
        if (!el) {
            const tpl = _stWiBuildRealDormantTpl();
            if (!tpl) return null;
            el = tpl.cloneNode(true);
            el._stRefs = {
                drag: el.querySelector('.drag-handle'),
                icon: el.querySelector('.inline-drawer-icon'),
                kill: el.querySelector('.killSwitch'),
                comment: el.querySelector('textarea[name="comment"]'),
                stateSel: el.querySelector('select[name="entryStateSelector"]'),
                posSel: el.querySelector('select[name="position"]'),
                depth: el.querySelector('input[name="depth"]'),
                order: el.querySelector('input[name="order"]'),
                prob: el.querySelector('input[name="probability"]'),
            };
        }
        return this.fillDormantRow(el, entry, isExpanded);
    },
    releaseRow(el, idx) {
        if (!el) return;
        if (el.classList.contains('st-wi-dormant')) {
            el.remove();
            if (this.dormantPool.length < 48) {
                el.style.minHeight = '';
                this.dormantPool.push(el);
            }
            return;
        }
        try {
            const $s2 = $(el).find('select.select2-hidden-accessible');
            if ($s2.length) $s2.each((_, s) => { try { $(s).select2('destroy'); } catch {} });
            $.cleanData(el.getElementsByTagName('*'));
            $.cleanData([el]);
        } catch {}
        el.remove();
        this.hydratedSet.delete(el);
    },
    expandHydratedRowInstant(realEl, uid) {
        const drawer = realEl.querySelector('.inline-drawer');
        if (!drawer) return;
        const content = drawer.querySelector(':scope > .inline-drawer-content');
        const icon = drawer.querySelector(':scope > .inline-drawer-header .inline-drawer-icon');
        if (content && content.style.display === 'block' && realEl.classList.contains('st-wi-open')) return;
        if (icon) {
            icon.classList.remove('down', 'fa-circle-chevron-down');
            icon.classList.add('up', 'fa-circle-chevron-up');
        }
        if (content) {
            content.style.display = 'block';
            content.style.height = '';
            content.style.overflow = '';
        }
        realEl.classList.add('st-wi-open');
        try { $(drawer).trigger('inline-drawer-toggle'); } catch {}
    },
    collapseHydratedRowInstant(realEl) {
        const drawer = realEl.querySelector('.inline-drawer');
        if (!drawer) return;
        const content = drawer.querySelector(':scope > .inline-drawer-content');
        const icon = drawer.querySelector(':scope > .inline-drawer-header .inline-drawer-icon');
        if (content && content.style.display === 'none' && !realEl.classList.contains('st-wi-open')) return;
        if (icon) {
            icon.classList.remove('up', 'fa-circle-chevron-up');
            icon.classList.add('down', 'fa-circle-chevron-down');
        }
        if (content) {
            content.style.display = 'none';
            content.style.height = '';
        }
        realEl.classList.remove('st-wi-open');
        try { $(drawer).trigger('inline-drawer-toggle'); } catch {}
    },
    async hydrateIndex(idx, expectedSession) {
        if (!this.active || (expectedSession !== undefined && expectedSession !== this.sessionId)) return null;
        const curEl = this.mountedMap.get(idx);
        const entry = this.page[idx];
        if (!curEl || !entry || !curEl.isConnected) return null;
        const wantOpen = this.isEntryExpanded(entry.uid);
        if (!curEl.classList.contains('st-wi-dormant')) {
            if (wantOpen && !curEl.classList.contains('st-wi-open')) {
                this.expandHydratedRowInstant(curEl, entry.uid);
                this.recordExpandedHeight(curEl, entry.uid);
            }
            return curEl;
        }
        try {
            const $block = await getWorldEntry(this.name, this.data, entry);
            if (!$block || !$block.length) return null;
            if (!this.active || (expectedSession !== undefined && expectedSession !== this.sessionId)) return null;
            if (!curEl.isConnected) return null;
            if (!this.isCustomOrder) $block.find('.drag-handle').remove();
            const realEl = $block[0];
            this.metaMap.set(realEl, { entry });
            curEl.replaceWith(realEl);
            if (this.dormantPool.length < 48) {
                curEl.style.minHeight = '';
                this.dormantPool.push(curEl);
            }
            this.mountedMap.set(idx, realEl);
            this.hydratedSet.add(realEl);
            if (this.hydratedSet.size > this.peakHydrated) this.peakHydrated = this.hydratedSet.size;
            if (wantOpen) {
                this.expandHydratedRowInstant(realEl, entry.uid);
                this.recordExpandedHeight(realEl, entry.uid);
            }
            return realEl;
        } catch (err) {
            console.error('[ST-LagFix] Hydrate WI entry failed:', entry?.uid, err);
            return null;
        }
    },
    recordExpandedHeight(realEl, uid) {
        if (!realEl || !realEl.isConnected) return;
        requestAnimationFrame(() => {
            if (!realEl.isConnected || !realEl.classList.contains('st-wi-open')) return;
            const h = Math.round(realEl.getBoundingClientRect().height);
            if (h > 140) {
                this.measuredOpen.set(String(uid), h);
                if (!this.estOpenCalibrated) {
                    this.estOpenH = h;
                    this.estOpenCalibrated = true;
                    if (this.bottomSpacer && this.winEnd >= 0) {
                        this.bottomSpacer.style.height = this.sumHeights(this.winEnd + 1, this.page.length) + 'px';
                    }
                    this.syncContainerSize(true);
                }
            }
        });
    },
    detectScroller() {
        // [ST-LagFix v11.4.0] _stWiScrollerCacheV114
        if (this._cachedScroller && this._cachedScroller.isConnected && this._cachedScroller.clientHeight > 80) {
            return this._cachedScroller;
        }
        const isScrollable = (el) => {
            if (!el || el.clientHeight <= 80 || el.scrollHeight <= el.clientHeight + 20) return false;
            const ov = getComputedStyle(el).overflowY;
            return ov === 'auto' || ov === 'scroll' || ov === 'overlay';
        };
        const wiEl = document.getElementById('WorldInfo');
        const popupEl = document.getElementById('world_popup');
        const listEl = this.listEl;
        const chosen = isScrollable(wiEl)
            ? wiEl
            : (isScrollable(popupEl) ? popupEl : (isScrollable(listEl) ? listEl : (wiEl || popupEl || document.documentElement)));
        if (chosen && chosen !== document.documentElement && chosen.clientHeight > 80) {
            this._cachedScroller = chosen;
        }
        return chosen;
    },
    getVisibleRange() {
        const len = this.page.length;
        const { viewH, relTop } = this.getViewportMetrics();
        let cumY = 0;
        let firstVis = 0;
        let lastVis = len - 1;
        let foundFirst = false;
        let foundLast = false;
        for (let i = 0; i < len; i++) {
            const e = this.page[i];
            const h = this.getRowHeight(e.uid, this.isEntryExpanded(e.uid));
            if (!foundFirst && cumY + h > relTop) {
                firstVis = i;
                foundFirst = true;
            }
            cumY += h;
            if (cumY >= relTop + viewH) {
                lastVis = i;
                foundLast = true;
                break;
            }
        }
        // Scrolled to/below the very end (relTop >= total): never fall back to firstVis=0 / lastVis=len-1 (that mounted ALL rows -> black screen)
        if (!foundFirst) {
            firstVis = Math.max(0, len - 1);
            lastVis = firstVis;
        } else if (!foundLast) {
            lastVis = Math.max(firstVis, len - 1);
        }
        return { firstVis, lastVis };
    },
    getViewportMetrics() {
        const sc = this.scrollerEl || this.detectScroller();
        this.scrollerEl = sc;
        // Fast path during active scroll: ZERO getBoundingClientRect() forced layout!
        if (this.isScrolling && this._cachedViewH > 0 && sc && sc !== document.documentElement) {
            const relTop = Math.max(0, sc.scrollTop - this._cachedListOffsetTop);
            return { sc, visTop: 0, visBottom: this._cachedViewH, viewH: this._cachedViewH, relTop };
        }
        const vh = window.innerHeight || 900;
        const scRect = (sc && sc !== document.documentElement)
            ? sc.getBoundingClientRect()
            : { top: 0, bottom: vh };
        const visTop = Math.max(0, scRect.top);
        const visBottom = Math.min(vh, scRect.bottom > 0 ? scRect.bottom : vh);
        const viewH = Math.max(260, visBottom - visTop);
        const topRect = this.topSpacer ? this.topSpacer.getBoundingClientRect() : { top: visTop };
        const relTop = Math.max(0, visTop - topRect.top);
        if (sc && sc !== document.documentElement && scRect.bottom > scRect.top) {
            this._cachedViewH = viewH;
            this._cachedListOffsetTop = Math.max(0, Math.round((topRect.top - scRect.top) + sc.scrollTop));
        }
        return { sc, visTop, visBottom, viewH, relTop };
    },
    renderWindow(session, force = false) {
        if (!this.active || session !== this.sessionId || !this.topSpacer || !this.bottomSpacer) return;
        const len = this.page.length;
        if (!len) return;

        const { firstVis, lastVis } = this.getVisibleRange();
        const overscan = this.allExpanded ? 2 : 10;
        const margin = this.allExpanded ? 1 : 3;
        // v4.5 Hysteresis deadzone: skip DOM mutations on ~7/8 scroll frames -> locked 60 FPS!
        if (!force && this.winStart >= 0 && this.winEnd >= this.winStart) {
            const topSafe = (this.winStart === 0) || (firstVis >= this.winStart + margin);
            const botSafe = (this.winEnd >= len - 1) || (lastVis <= this.winEnd - margin);
            if (topSafe && botSafe) return;
        }
        const newStart = Math.max(0, firstVis - overscan);
        // Safety fuse: never mount more than 60 rows in one frame
        const newEnd = Math.min(len - 1, lastVis + overscan, newStart + 59);
        if (!force && newStart === this.winStart && newEnd === this.winEnd) return;

        const hasOverlap = this.winStart >= 0 && !(newEnd < this.winStart || newStart > this.winEnd);
        const allDormantFast = !this.allExpanded && this.hydratedSet.size === 0 && this.mountedMap.size > 0;

        // 1. Measure REAL height only for variable-height rows (hydrated / open / multiline) BEFORE DOM mutation (0 forced layout during pure dormant scroll!)
        if (!allDormantFast) {
            for (const [idx, el] of this.mountedMap) {
                if (idx >= newStart && idx <= newEnd) continue;
                if (!el.isConnected) continue;
                const isDormant = el.classList.contains('st-wi-dormant');
                if (isDormant && !el.classList.contains('st-wi-multiline') && !el.classList.contains('st-wi-dormant-open')) continue;
                const e = this.page[idx];
                if (!e) continue;
                const h = Math.round(el.getBoundingClientRect().height);
                if (h > 28) {
                    if (el.classList.contains('st-wi-open') || el.classList.contains('st-wi-dormant-open')) this.measuredOpen.set(String(e.uid), h);
                    else this.measuredClosed.set(String(e.uid), h);
                }
            }
        }

        // 2. v4.6 ZERO-DOM-CHURN In-Place Recycling (used on BOTH far jumps AND normal scrolling when all mounted rows are dormant -> ZERO remove()/insertBefore(), 4x faster Blink frame!)
        if ((!hasOverlap && this.mountedMap.size > 0) || allDormantFast) {
            const orderedKeys = [...this.mountedMap.keys()].sort((a, b) => a - b);
            const reusableDormant = [];
            for (let k = 0; k < orderedKeys.length; k++) {
                const idx = orderedKeys[k];
                const el = this.mountedMap.get(idx);
                if (!el || !el.isConnected) continue;
                if (el.classList.contains('st-wi-dormant')) reusableDormant.push(el);
                else this.releaseRow(el, idx);
            }
            this.mountedMap.clear();

            const neededCount = newEnd - newStart + 1;
            let reuseIdx = 0;
            const extraFrag = neededCount > reusableDormant.length ? document.createDocumentFragment() : null;
            for (let i = newStart; i <= newEnd; i++) {
                const e = this.page[i];
                const exp = this.isEntryExpanded(e.uid);
                let el;
                if (reuseIdx < reusableDormant.length) {
                    el = reusableDormant[reuseIdx++];
                    this.fillDormantRow(el, e, exp);
                } else {
                    el = this.acquireDormant(e, exp);
                    if (!el) continue;
                    extraFrag.appendChild(el);
                }
                this.mountedMap.set(i, el);
            }
            if (extraFrag && extraFrag.childNodes.length) {
                this.listEl.insertBefore(extraFrag, this.bottomSpacer);
            }
            for (let j = reuseIdx; j < reusableDormant.length; j++) {
                this.releaseRow(reusableDormant[j], -1);
            }
            this.topSpacer.style.height = this.sumHeights(0, newStart) + 'px';
            this.bottomSpacer.style.height = this.sumHeights(newEnd + 1, len) + 'px';
            this.winStart = newStart;
            this.winEnd = newEnd;
            if (!this.isScrolling) this.fillViewportBottomGap(len);
            return;
        }

        // 3. Normal scroll (overlap): ALWAYS remove every row outside [newStart..newEnd] (even a focused one) so DOM order can never get out of sync with the spacers
        const leavingDormant = [];
        for (const [idx, el] of [...this.mountedMap.entries()]) {
            if (idx >= newStart && idx <= newEnd) continue;
            this.mountedMap.delete(idx);
            if (el.classList.contains('st-wi-dormant')) {
                el.remove();
                leavingDormant.push(el);
            } else {
                this.releaseRow(el, idx);
            }
        }
        const takeDormant = (entry, exp) => {
            const recycled = leavingDormant.pop();
            if (recycled) return this.fillDormantRow(recycled, entry, exp);
            return this.acquireDormant(entry, exp);
        };

        const overlapStart = Math.max(newStart, this.winStart);
        const overlapEnd = Math.min(newEnd, this.winEnd);
        if (newStart < overlapStart) {
            const fragTop = document.createDocumentFragment();
            const firstExisting = this.mountedMap.get(overlapStart) || this.bottomSpacer;
            for (let i = newStart; i < overlapStart; i++) {
                if (this.mountedMap.has(i)) continue;
                const e = this.page[i];
                const el = takeDormant(e, this.isEntryExpanded(e.uid));
                if (!el) continue;
                this.mountedMap.set(i, el);
                fragTop.appendChild(el);
            }
            this.listEl.insertBefore(fragTop, firstExisting);
        }
        if (newEnd > overlapEnd) {
            const fragBot = document.createDocumentFragment();
            for (let i = overlapEnd + 1; i <= newEnd; i++) {
                if (this.mountedMap.has(i)) continue;
                const e = this.page[i];
                const el = takeDormant(e, this.isEntryExpanded(e.uid));
                if (!el) continue;
                this.mountedMap.set(i, el);
                fragBot.appendChild(el);
            }
            this.listEl.insertBefore(fragBot, this.bottomSpacer);
        }
        for (let j = 0; j < leavingDormant.length; j++) {
            if (this.dormantPool.length < 48) {
                leavingDormant[j].style.minHeight = '';
                this.dormantPool.push(leavingDormant[j]);
            }
        }

        this.topSpacer.style.height = this.sumHeights(0, newStart) + 'px';
        this.bottomSpacer.style.height = this.sumHeights(newEnd + 1, len) + 'px';
        this.winStart = newStart;
        this.winEnd = newEnd;
        if (!this.isScrolling) this.fillViewportBottomGap(len);
    },
    fillViewportBottomGap(len) {
        if (!this.active || !this.bottomSpacer || this.winEnd >= len - 1) return;
        const { visBottom } = this.getViewportMetrics();
        const botTop = this.bottomSpacer.getBoundingClientRect().top;
        if (botTop >= visBottom + 120) return;
        const deficitPx = (visBottom + 240) - botTop;
        const estH = Math.max(40, Math.min(this.estClosedH, 90));
        const extraNeed = Math.min(20, Math.max(4, Math.ceil(deficitPx / estH)));
        const maxEnd = Math.min(len - 1, this.winEnd + extraNeed, this.winStart + 59);
        if (maxEnd <= this.winEnd) return;
        const frag = document.createDocumentFragment();
        for (let i = this.winEnd + 1; i <= maxEnd; i++) {
            if (this.mountedMap.has(i)) continue;
            const e = this.page[i];
            const el = this.acquireDormant(e, this.isEntryExpanded(e.uid));
            if (!el) continue;
            this.mountedMap.set(i, el);
            frag.appendChild(el);
        }
        if (frag.childNodes.length) {
            this.listEl.insertBefore(frag, this.bottomSpacer);
            this.winEnd = maxEnd;
            this.bottomSpacer.style.height = this.sumHeights(this.winEnd + 1, len) + 'px';
        }
    },
    onScroll(session) {
        if (!this.active || session !== this.sessionId || this._hydratingNow) return;
        const sc = this.scrollerEl || this.detectScroller();
        const curTop = sc ? Math.round(sc.scrollTop) : 0;
        const deltaTop = this._lastScrollTop >= 0 ? Math.abs(curTop - this._lastScrollTop) : 999;
        if (this._lastScrollTop >= 0 && deltaTop < 3) return;
        this._lastScrollTop = curTop;
        this.isScrolling = true;
        if (this.hydrateRafId) {
            cancelAnimationFrame(this.hydrateRafId);
            this.hydrateRafId = 0;
        }
        // v4.5: ALWAYS coalesce scroll updates into requestAnimationFrame (never double-render synchronously inside raw scroll events!)
        if (!this.scrollRafId) {
            this.scrollRafId = requestAnimationFrame(() => {
                this.scrollRafId = 0;
                this.renderWindow(session, false);
            });
        }
        if (this.settleTimer) clearTimeout(this.settleTimer);
        this.settleTimer = setTimeout(() => {
            this.settleTimer = null;
            if (!this.active || session !== this.sessionId) return;
            this.isScrolling = false;
            this.renderWindow(session, false);
            this.fillViewportBottomGap(this.page.length);
            this.scheduleHydrateVisible(session);
        }, 160);
    },
    scheduleHydrateVisible(session) {
        if (!this.active || this.isScrolling || this.hydrateRafId || session !== this.sessionId) return;
        this.hydrateRafId = requestAnimationFrame(async () => {
            this.hydrateRafId = 0;
            if (!this.active || this.isScrolling || session !== this.sessionId) return;
            // v4.6: ONLY background-hydrate rows that are actually expanded (never background-hydrate closed rows even in custom order -> keeps hydratedSet empty so 100% of scroll frames use ZERO-DOM-CHURN in-place recycling!)
            const needed = [];
            const vr = this.getVisibleRange();
            const hyLo = Math.max(this.winStart, vr.firstVis - 1);
            const hyHi = Math.min(this.winEnd, vr.lastVis + 1);
            for (let i = hyLo; i <= hyHi; i++) {
                const el = this.mountedMap.get(i);
                const e = this.page[i];
                if (!el || !e) continue;
                const needExpand = this.isEntryExpanded(e.uid) && !el.classList.contains('st-wi-open');
                if (needExpand) needed.push({ i, needExpand: true });
            }
            if (!needed.length) return;
            // Hydrate rows closest to the visible viewport center FIRST so the user's sightline becomes live in <100ms!
            const midIdx = (vr.firstVis + vr.lastVis) * 0.5;
            needed.sort((a, b) => Math.abs(a.i - midIdx) - Math.abs(b.i - midIdx));
            const start = performance.now();
            const maxPerFrame = this.allExpanded ? 2 : 4;
            let done = 0;
            this._hydratingNow = true;
            try {
                for (let k = 0; k < needed.length && done < maxPerFrame; k++) {
                    if (this.isScrolling || session !== this.sessionId) return;
                    await this.hydrateIndex(needed[k].i, session);
                    done++;
                    if (performance.now() - start >= 8) break;
                }
            } finally {
                this._hydratingNow = false;
                if (this.scrollerEl) this._lastScrollTop = Math.round(this.scrollerEl.scrollTop);
            }
            if (!this.isScrolling && session === this.sessionId && done < needed.length) {
                this.scheduleHydrateVisible(session);
            }
        });
    },
    setAllExpanded(expand) {
        if (!this.active || !this.page.length) return false;
        const session = this.sessionId;
        const { sc, visTop } = this.getViewportMetrics();
        // Find topmost visible mounted entry to keep scroll position anchored!
        let anchorIdx = Math.max(0, this.winStart);
        let anchorScreenDelta = 0;
        for (let i = this.winStart; i <= this.winEnd; i++) {
            const el = this.mountedMap.get(i);
            if (!el || !el.isConnected) continue;
            const r = el.getBoundingClientRect();
            if (r.bottom > visTop + 4) {
                anchorIdx = i;
                anchorScreenDelta = r.top - visTop;
                break;
            }
        }
        const oldTopBefore = this.sumHeights(0, anchorIdx);

        if (expand) {
            this.allExpanded = true;
            this.collapsedUids.clear();
        } else {
            this.allExpanded = false;
            this.expandedUids.clear();
            this.collapsedUids.clear();
            // Collapse any currently open hydrated drawers immediately (0 animation!)
            for (const [, el] of this.mountedMap) {
                if (el && !el.classList.contains('st-wi-dormant')) {
                    this.collapseHydratedRowInstant(el);
                }
            }
        }

        const newTopBefore = this.sumHeights(0, anchorIdx);
        // Re-sync window around anchorIdx with zero jump!
        if (sc && sc !== document.documentElement) {
            const delta = newTopBefore - oldTopBefore;
            if (delta !== 0) {
                sc.scrollTop = Math.max(0, sc.scrollTop + delta);
            }
        }
        this.isScrolling = false;
        this.syncContainerSize(true);
        this.renderWindow(session, true);
        this.scheduleHydrateVisible(session);
        return true;
    },
    getStats() {
        let openCount = 0;
        for (const el of this.hydratedSet) {
            if (el?.isConnected && el.classList.contains('st-wi-open')) openCount++;
        }
        return {
            hydrated: this.hydratedSet.size,
            mounted: this.mountedMap.size,
            peakHydrated: this.peakHydrated,
            total: this.totalPage,
            openCount: this.allExpanded ? Math.max(0, this.totalPage - this.collapsedUids.size) : openCount,
            domOpenCount: openCount,
            allExpanded: this.allExpanded,
            pageSize: this.pageSize,
        };
    },
};
if (typeof window !== 'undefined') {
    window.__ST_WI_VIRTUAL__ = _stWiVirtualCtrl;
}`;

        const newVirtualWiringBlock = `// Virtual Windowed Mode v4 — True Real-Template Pool (100% real WI_ENTRY_HEADER_TEMPLATE, DOM <=34 rows even on 1000/page + Virtualized Open-All 100%!)
                const session = ++_stWiVirtualCtrl.sessionId;
                _stWiVirtualCtrl.active = true;
                _stWiVirtualCtrl.page = page;
                _stWiVirtualCtrl.name = name;
                _stWiVirtualCtrl.data = data;
                _stWiVirtualCtrl.isCustomOrder = isCustomOrder;
                _stWiVirtualCtrl.totalPage = page.length;
                _stWiVirtualCtrl.pageSize = Number(accountStorage.getItem(storageKey)) || page.length;
                _stWiVirtualCtrl.listEl = listEl;
                _stWiVirtualCtrl.estClosedH = window.innerWidth <= 1000 ? 118 : 45;
                _stWiVirtualCtrl.estOpenH = window.innerWidth <= 1000 ? 580 : 460;
                listEl.setAttribute('data-st-virtual', '1');

                worldEntriesList.append(keywordHeaders);
                const topSpacer = document.createElement('div');
                topSpacer.className = 'st-wi-spacer-top';
                topSpacer.style.height = '0px';
                const bottomSpacer = document.createElement('div');
                bottomSpacer.className = 'st-wi-spacer-bottom';
                bottomSpacer.style.height = '0px';
                listEl.appendChild(topSpacer);
                listEl.appendChild(bottomSpacer);
                _stWiVirtualCtrl.topSpacer = topSpacer;
                _stWiVirtualCtrl.bottomSpacer = bottomSpacer;

                // Pick initial focus index (0 or navigation target uid) and mount initial real-template window
                let focusIdx = 0;
                if (typeof navigation === 'number' && Number(navigation) >= 0) {
                    const foundIdx = page.findIndex(x => x && x.uid === navigation);
                    if (foundIdx >= 0) focusIdx = foundIdx;
                }
                const initStart = Math.max(0, focusIdx - 4);
                const initEnd = Math.min(page.length - 1, focusIdx + 24);
                const initFrag = document.createDocumentFragment();
                for (let i = initStart; i <= initEnd; i++) {
                    const el = _stWiVirtualCtrl.acquireDormant(page[i], false);
                    if (!el) continue;
                    _stWiVirtualCtrl.mountedMap.set(i, el);
                    initFrag.appendChild(el);
                }
                listEl.insertBefore(initFrag, bottomSpacer);
                _stWiVirtualCtrl.winStart = initStart;
                _stWiVirtualCtrl.winEnd = initEnd;
                topSpacer.style.height = _stWiVirtualCtrl.sumHeights(0, initStart) + 'px';
                bottomSpacer.style.height = _stWiVirtualCtrl.sumHeights(initEnd + 1, page.length) + 'px';

                // v4.5: Hydrate only 1 calibration sample row on open (instant open + 0 $.cleanData() teardown lag on first scroll!)
                await _stWiVirtualCtrl.hydrateIndex(focusIdx, session);
                if (session !== _stWiVirtualCtrl.sessionId) return;
                const _stSampleReal = [..._stWiVirtualCtrl.hydratedSet];
                if (_stSampleReal.length) {
                    _stWiVirtualCtrl.syncMetricsFromReal(_stSampleReal, listEl);
                    topSpacer.style.height = _stWiVirtualCtrl.sumHeights(0, _stWiVirtualCtrl.winStart) + 'px';
                    bottomSpacer.style.height = _stWiVirtualCtrl.sumHeights(_stWiVirtualCtrl.winEnd + 1, page.length) + 'px';
                }

                // Detect scroll container, cache viewport geometry & bind passive scroll listener across Desktop & Mobile candidates
                const wiEl = document.getElementById('WorldInfo');
                const popupEl = document.getElementById('world_popup');
                _stWiVirtualCtrl.scrollerEl = _stWiVirtualCtrl.detectScroller();
                _stWiVirtualCtrl.syncContainerSize(true);
                _stWiVirtualCtrl.refreshViewportCache();
                const targets = [...new Set([listEl, popupEl, wiEl].filter(Boolean))];
                _stWiVirtualCtrl.scrollTargets = targets;
                _stWiVirtualCtrl.scrollHandler = () => _stWiVirtualCtrl.onScroll(session);
                for (let i = 0; i < targets.length; i++) {
                    targets[i].addEventListener('scroll', _stWiVirtualCtrl.scrollHandler, { passive: true });
                }
                _stWiVirtualCtrl.resizeHandler = () => { _stWiVirtualCtrl._cachedViewH = 0; _stWiVirtualCtrl._cachedScroller = null; _stWiVirtualCtrl.scrollerEl = null; };
                window.addEventListener('resize', _stWiVirtualCtrl.resizeHandler, { passive: true });

                // Track individual drawer open/close state so scrolling away & back remembers open entries cleanly
                $(listEl).off('inline-drawer-toggle.stWiVirt').on('inline-drawer-toggle.stWiVirt', '.world_entry', function () {
                    const entryEl = this;
                    const uid = entryEl.getAttribute('uid');
                    if (uid == null) return;
                    requestAnimationFrame(() => {
                        if (!entryEl.isConnected || session !== _stWiVirtualCtrl.sessionId) return;
                        const content = entryEl.querySelector('.inline-drawer-content');
                        const isOpen = !!(content && content.style.display && content.style.display !== 'none');
                        entryEl.classList.toggle('st-wi-open', isOpen);
                        if (_stWiVirtualCtrl.allExpanded) {
                            if (isOpen) _stWiVirtualCtrl.collapsedUids.delete(uid);
                            else _stWiVirtualCtrl.collapsedUids.add(uid);
                        } else {
                            if (isOpen) _stWiVirtualCtrl.expandedUids.add(uid);
                            else _stWiVirtualCtrl.expandedUids.delete(uid);
                        }
                        const h = Math.round(entryEl.getBoundingClientRect().height);
                        if (h > 28) {
                            if (isOpen) _stWiVirtualCtrl.measuredOpen.set(uid, h);
                            else _stWiVirtualCtrl.measuredClosed.set(uid, h);
                            _stWiVirtualCtrl.syncContainerSize(true);
                        }
                    });
                });
                _stWiVirtualCtrl.toggleBound = true;

                // Instant zero-latency hydrate + forward on first pointerdown / focusin / click on any dormant real-template row!
                let _stHydratingClick = false;
                _stWiVirtualCtrl.interactHandler = async (ev) => {
                    if (_stHydratingClick) return;
                    const row = ev.target instanceof Element ? ev.target.closest('.st-wi-dormant') : null;
                    if (!row) return;
                    let idx = -1;
                    for (const [k, v] of _stWiVirtualCtrl.mountedMap) {
                        if (v === row) { idx = k; break; }
                    }
                    if (idx < 0) return;
                    const srcTarget = ev.target instanceof Element ? ev.target : null;
                    let selector = '.inline-drawer-toggle';
                    let mode = 'click';
                    if (srcTarget?.closest('.killSwitch')) selector = '.killSwitch';
                    else if (srcTarget?.closest('.move_entry_button')) selector = '.move_entry_button';
                    else if (srcTarget?.closest('.duplicate_entry_button')) selector = '.duplicate_entry_button';
                    else if (srcTarget?.closest('.delete_entry_button')) selector = '.delete_entry_button';
                    else if (srcTarget?.closest('textarea[name="comment"]')) { selector = 'textarea[name="comment"]'; mode = 'focus'; }
                    else if (srcTarget?.closest('select[name="entryStateSelector"]')) { selector = 'select[name="entryStateSelector"]'; mode = 'picker'; }
                    else if (srcTarget?.closest('select[name="position"]')) { selector = 'select[name="position"]'; mode = 'picker'; }
                    else if (srcTarget?.closest('input[name="depth"]')) { selector = 'input[name="depth"]'; mode = 'focus'; }
                    else if (srcTarget?.closest('input[name="order"]')) { selector = 'input[name="order"]'; mode = 'focus'; }
                    else if (srcTarget?.closest('input[name="probability"]')) { selector = 'input[name="probability"]'; mode = 'focus'; }
                    else if (!srcTarget?.closest('.inline-drawer-toggle')) {
                        if (ev.type === 'pointerdown') return;
                    }
                    // For click actions, intercept click (not pointerdown) so click isn't doubled; for focus/picker intercept pointerdown!
                    // click-actions: only on click. selects (picker): pointerdown/focusin, so the dormant native picker never opens first.
                    // title/inputs (focus): focusin/click only -> pointerdown is NEVER blocked, touch-scroll starting on a title stays native.
                    if (mode === 'click' && ev.type !== 'click') return;
                    if (mode === 'picker' && ev.type === 'click') return;
                    if (mode === 'focus' && ev.type === 'pointerdown') return;
                    ev.preventDefault();
                    ev.stopPropagation();
                    _stHydratingClick = true;
                    try {
                        const realEl = await _stWiVirtualCtrl.hydrateIndex(idx, session);
                        if (realEl && realEl.isConnected) {
                            const dest = realEl.querySelector(selector);
                            if (dest instanceof HTMLElement) {
                                if (mode === 'focus') dest.focus();
                                else if (mode === 'picker') {
                                    dest.focus();
                                    try { dest.showPicker?.(); } catch {}
                                } else {
                                    dest.click();
                                }
                            }
                        }
                    } finally {
                        _stHydratingClick = false;
                    }
                };
                listEl.addEventListener('pointerdown', _stWiVirtualCtrl.interactHandler, true);
                listEl.addEventListener('focusin', _stWiVirtualCtrl.interactHandler, true);
                listEl.addEventListener('click', _stWiVirtualCtrl.interactHandler, true);
                _stWiVirtualCtrl.scheduleHydrateVisible(session);`;

        if (!out.includes('_stWiVirtualCtrl')) {
            // D1: O(1) Fast clearEntryList + Virtualizer Controller v2
            const oldClearFn = `function clearEntryList($list) {\n    console.time('clearEntryList');\n\n    // List already empty, skipping cleanup\n    if (!$list.children().length) {\n        console.timeEnd('clearEntryList');\n        return;\n    }\n\n    // Unsubscribe from toggle events, so that mass open won't create new drawers\n    $list.find('.inline-drawer').off('inline-drawer-toggle');\n\n    // Step 1: Clean all <option> elements within <select>\n    $list.find('option').each(function () {\n        const $option = $(this);\n        $option.off();\n        $.cleanData([$option[0]]);\n        $option.remove();\n    });\n\n    // Step 2: Clean all <select> elements\n    $list.find('select').each(function () {\n        const $select = $(this);\n        // Remove Select2-related data and container if present\n        if ($select.data('select2')) {\n            try {\n                $select.select2('destroy');\n            } catch (e) {\n                console.debug('Select2 destroy failed:', e);\n            }\n        }\n        const $container = $select.parent();\n        if ($container.length) {\n            $container.find('*').off();\n            $.cleanData($container.find('*').get());\n            $container.remove();\n        }\n\n        $select.off();\n        $.cleanData([$select[0]]);\n    });\n\n    // Step 3: Clean <div>, <span>, <input>\n    $list.find('div, span, input').each(function () {\n        const $elem = $(this);\n        $elem.off();\n        $.cleanData([$elem[0]]);\n        $elem.remove();\n    });\n\n    const totalElementsOfAnyKindLeftInList = $list.children().length;\n\n    // Final cleanup\n    if (totalElementsOfAnyKindLeftInList) {\n        console.time('empty');\n        $list.empty();\n        console.timeEnd('empty');\n    }\n\n    console.timeEnd('clearEntryList');\n}`;

            const newClearAndVirtualBlock = `${newVirtualCtrlBlock}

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
    // Destroy ONLY active Select2 instances (typically 0-2 instead of scanning 1500+ selects)
    const s2Nodes = el.querySelectorAll('select.select2-hidden-accessible');
    for (let i = 0; i < s2Nodes.length; i++) {
        try { $(s2Nodes[i]).select2('destroy'); } catch {}
    }
    // Clean jQuery caches in one flat batch and wipe DOM in ONE single native call
    try {
        const all = el.getElementsByTagName('*');
        if (all.length) $.cleanData(all);
    } catch {}
    el.replaceChildren();
}`;

            if (out.includes(oldClearFn)) {
                out = out.replace(oldClearFn, newClearAndVirtualBlock);
                didChange = true;
            }

            // D2: Virtual Windowed displayWorldEntries pagination callback + Zero-Thrash afterPaging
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

                ${newVirtualWiringBlock}
            } catch (error) {
                console.error('Error while rendering WI entries:', error);
            }
        },
        afterSizeSelectorChange: function (e) {
            accountStorage.setItem(storageKey, e.target.value);
        },
        afterPaging: function () {
            // Skip 500-1000 forced-layout initScrollHeight timers when modern CSS field-sizing: content is active
            if (CSS.supports('field-sizing', 'content') && document.documentElement.classList.contains('st-wb-ui-boost')) {
                return;
            }
            // Otherwise batch layout reads before writes in ONE single animation frame (0 thrashing!)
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
                out = out.replace(oldPagCallback, newPagCallback);
                didChange = true;
            }

            // D3: Lazy Character Filter options (0 DOM nodes on entry open instead of 300-1000 innerText options!)
            const oldFillChar = `function fillCharacterAndTagOptionsHelper({ characterFilter, entry }) {\n    const characters = getContext().characters;\n    characters.forEach((character) => {\n        const option = document.createElement('option');\n        const name = character.avatar.replace(/\\.[^/.]+$/, '') ?? character.name;\n        option.innerText = name;\n        option.selected = entry.characterFilter?.names?.includes(name);\n        option.setAttribute('data-type', 'character');\n        characterFilter.append(option);\n    });\n    const tags = getContext().tags;\n    tags.forEach((tag) => {\n        const option = document.createElement('option');\n        option.innerText = \`[Tag] \${tag.name}\`;\n        option.selected = entry.characterFilter?.tags?.includes(tag.id);\n        option.value = tag.id;\n        option.setAttribute('data-type', 'tag');\n        characterFilter.append(option);\n    });\n}`;

            const newFillChar = `function fillCharacterAndTagOptionsHelper({ characterFilter, entry }) {
    const selEl = characterFilter[0];
    if (!selEl) return;
    const selectedNames = new Set(Array.isArray(entry.characterFilter?.names) ? entry.characterFilter.names : []);
    const selectedTags = new Set(Array.isArray(entry.characterFilter?.tags) ? entry.characterFilter.tags : []);
    // Pre-render ONLY currently selected options on entry open (0-2 nodes instead of 300-1000!)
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

            if (out.includes(oldFillChar)) {
                out = out.replace(oldFillChar, newFillChar);
                didChange = true;
            }
            // D3b (ST 1.20.0+ PR #5666): Lazy 3-state Character/Tag/Persona Filter options (preserves optgroups & missing items!)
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

            if (out.includes(oldFillChar)) {
                out = out.replace(oldFillChar, newFillChar);
                didChange = true;
            } else if (out.includes(oldFillCharV120)) {
                out = out.replace(oldFillCharV120, newFillCharV120);
                didChange = true;
            }

            // D4a: Skip forced layout keyprimaryselect.outerHeight() on initial entry open
            const oldKeyHeight = `            const keyprimaryselect = $(this).closest('.world_entry').find('.keyprimaryselect');\n            const keyprimaryHeight = keyprimaryselect.outerHeight();\n            keysecondarytextpole.css('height', keyprimaryHeight + 'px');`;
            const newKeyHeight = `            if (!noSave) {\n                const keyprimaryselect = $(this).closest('.world_entry').find('.keyprimaryselect');\n                const keyprimaryHeight = keyprimaryselect.outerHeight();\n                if (keyprimaryHeight > 0) keysecondarytextpole.css('height', keyprimaryHeight + 'px');\n            }`;
            if (out.includes(oldKeyHeight)) {
                out = out.replace(oldKeyHeight, newKeyHeight);
                didChange = true;
            }

            // D4b: Lazy-attach autocomplete on first focus instead of 3x setTimeout on every entry open
            const oldAc1 = `setTimeout(() => createEntryInputAutocomplete(outletNameInput, getOutletNameCallback(data), { allowMultiple: true }), 1);`;
            const newAc1 = `outletNameInput.one('focus', () => createEntryInputAutocomplete(outletNameInput, getOutletNameCallback(data), { allowMultiple: true }));`;
            const oldAc2 = `setTimeout(() => createEntryInputAutocomplete(groupInput, getInclusionGroupCallback(data), { allowMultiple: true }), 1);`;
            const newAc2 = `groupInput.one('focus', () => createEntryInputAutocomplete(groupInput, getInclusionGroupCallback(data), { allowMultiple: true }));`;
            const oldAc3 = `setTimeout(() => createEntryInputAutocomplete(automationIdInput, getAutomationIdCallback(data)), 1);`;
            const newAc3 = `automationIdInput.one('focus', () => createEntryInputAutocomplete(automationIdInput, getAutomationIdCallback(data)));`;
            if (out.includes(oldAc1)) { out = out.replace(oldAc1, newAc1); didChange = true; }
            if (out.includes(oldAc2)) { out = out.replace(oldAc2, newAc2); didChange = true; }
            if (out.includes(oldAc3)) { out = out.replace(oldAc3, newAc3); didChange = true; }

            // D4c: Wrap getWorldEntry & addEditorDrawerContent with hydration depth counter so init events don't mark entries dirty
            const oldGetEntryStart = `export async function getWorldEntry(name, data, entry) {\n    if (!data.entries[entry.uid]) return;`;
            const newGetEntryStart = `export async function getWorldEntry(name, data, entry) {\n    if (!data.entries[entry.uid]) return;\n    _stWiHydratingDepth++;\n    try {`;
            const oldGetEntryEnd = `    headerTemplate.find('.inline-drawer-content').css('display', 'none');\n\n    return headerTemplate;\n}`;
            const newGetEntryEnd = `    headerTemplate.find('.inline-drawer-content').css('display', 'none');\n\n    return headerTemplate;\n    } finally { _stWiHydratingDepth = Math.max(0, _stWiHydratingDepth - 1); }\n}`;
            const oldAddDrawerStart = `    function addEditorDrawerContent() {\n        const editTemplate = WI_ENTRY_EDIT_TEMPLATE.clone();`;
            const newAddDrawerStart = `    function addEditorDrawerContent() {\n        _stWiHydratingDepth++;\n        try {\n        const editTemplate = WI_ENTRY_EDIT_TEMPLATE.clone();`;
            const oldAddDrawerEnd = `        editTemplate.find('.inline-drawer-content').css('display', 'none');\n        editOutlet.append(editTemplate);\n    }`;
            const newAddDrawerEnd = `        editTemplate.find('.inline-drawer-content').css('display', 'none');\n        editOutlet.append(editTemplate);\n        } finally { _stWiHydratingDepth = Math.max(0, _stWiHydratingDepth - 1); }\n    }`;
            if (out.includes(oldGetEntryStart) && out.includes(oldGetEntryEnd)) {
                out = out.replace(oldGetEntryStart, newGetEntryStart);
                out = out.replace(oldGetEntryEnd, newGetEntryEnd);
                didChange = true;
            }
            if (out.includes(oldAddDrawerStart) && out.includes(oldAddDrawerEnd)) {
                out = out.replace(oldAddDrawerStart, newAddDrawerStart);
                out = out.replace(oldAddDrawerEnd, newAddDrawerEnd);
                didChange = true;
            }

            // D5: Replace 475ms forced-layout #WorldInfo scroll listener with O(1) passive zero-layout closer
            const oldScrollListener = `    $('#WorldInfo').on('scroll', () => {\n        $('.world_entry input[name="group"], .world_entry input[name="automationId"]').each((_, el) => {\n            const instance = $(el).autocomplete('instance');\n\n            if (instance !== undefined) {\n                $(el).autocomplete('close');\n            }\n        });\n    });`;
            const newScrollListener = `    const _stWiScrollHost = document.getElementById('WorldInfo');\n    if (_stWiScrollHost) {\n        _stWiScrollHost.addEventListener('scroll', () => {\n            const openMenus = document.querySelectorAll('ul.ui-autocomplete');\n            if (!openMenus.length) return;\n            let anyOpen = false;\n            for (let i = 0; i < openMenus.length; i++) {\n                if (openMenus[i].style.display && openMenus[i].style.display !== 'none') { anyOpen = true; break; }\n            }\n            if (!anyOpen) return;\n            const active = document.activeElement;\n            if (active && active.matches?.('.world_entry input[name="group"], .world_entry input[name="automationId"], .world_entry input[name="outletName"]')) {\n                try { if ($(active).autocomplete('instance')) $(active).autocomplete('close'); } catch {}\n            }\n        }, { passive: true });\n    }`;
            if (out.includes(oldScrollListener)) {
                out = out.replace(oldScrollListener, newScrollListener);
                didChange = true;
            }

            // D6: Dirty UID tracker + Smart Delta Save (/api/worldinfo/edit-entry) for large lorebooks (>= 80 entries)
            const oldSetOrig = `export function setWIOriginalDataValue(data, uid, key, value) {\n    if (data.originalData && Array.isArray(data.originalData.entries)) {\n        let originalEntry = data.originalData.entries.find(x => x.uid === uid);`;
            const newSetOrig = `export function setWIOriginalDataValue(data, uid, key, value) {\n    _stMarkWiDirty(data, uid, false);\n    if (data.originalData && Array.isArray(data.originalData.entries)) {\n        let originalEntry = data.originalData.entries.find(x => x.uid === uid);`;
            const oldDelOrig = `export function deleteWIOriginalDataValue(data, uid) {\n    if (data.originalData && Array.isArray(data.originalData.entries)) {`;
            const newDelOrig = `export function deleteWIOriginalDataValue(data, uid) {\n    _stMarkWiDirty(data, uid, true);\n    if (data.originalData && Array.isArray(data.originalData.entries)) {`;
            const oldCreateEntry = `    const newEntry = { uid: newUid, ...structuredClone(newWorldInfoEntryTemplate) };\n    data.entries[newUid] = newEntry;`;
            const newCreateEntry = `    const newEntry = { uid: newUid, ...structuredClone(newWorldInfoEntryTemplate) };\n    data.entries[newUid] = newEntry;\n    _stMarkWiDirty(data, newUid, true);`;
            const oldSaveFn = `async function _save(name, data) {\n    // Prevent double saving if both immediate and debounced save are called\n    cancelDebounce(saveWorldDebounced);\n\n    await fetch('/api/worldinfo/edit', {\n        method: 'POST',\n        headers: getRequestHeaders(),\n        body: JSON.stringify({ name: name, data: data }),\n    });\n    await eventSource.emit(event_types.WORLDINFO_UPDATED, name, data);\n}`;
            const newSaveFn = `async function _save(name, data) {
    // Prevent double saving if both immediate and debounced save are called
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
}`;

            if (out.includes(oldSetOrig)) { out = out.replace(oldSetOrig, newSetOrig); didChange = true; }
            if (out.includes(oldDelOrig)) { out = out.replace(oldDelOrig, newDelOrig); didChange = true; }
            if (out.includes(oldCreateEntry)) { out = out.replace(oldCreateEntry, newCreateEntry); didChange = true; }
            if (out.includes(oldSaveFn)) { out = out.replace(oldSaveFn, newSaveFn); didChange = true; }
        } else if (!out.includes("_stWiPosIdxMap") || !out.includes('__stWiVirtV47') || !out.includes("h <= 360") || !out.includes("fillDormantRow(el, entry, isExpanded)") || !out.includes("r.prob.style.width = 'calc(3em + 15px)';")) {
            // Seamless in-place upgrade from v1.7.x / v1.8.0-1.8.2 -> v1.8.3 Virtualizer v4.2 (real <select> options -> 0.00px horizontal shift in all languages/themes!)
            let v1CtrlStart = out.indexOf('let _stWiPosLabelMap = null;');
            if (v1CtrlStart < 0) v1CtrlStart = out.indexOf('let _stWiRealDormantTpl = null;');
            if (v1CtrlStart < 0) v1CtrlStart = out.indexOf('function _stWiPosLabel(');
            if (v1CtrlStart < 0) v1CtrlStart = out.indexOf('const _stWiVirtualCtrl = {');
            const v1CtrlEndAnchor = "if (typeof window !== 'undefined') {\n    window.__ST_WI_VIRTUAL__ = _stWiVirtualCtrl;\n}";
            const v1CtrlEndIdx = v1CtrlStart >= 0 ? out.indexOf(v1CtrlEndAnchor, v1CtrlStart) : -1;
            if (v1CtrlStart >= 0 && v1CtrlEndIdx > v1CtrlStart) {
                out = out.slice(0, v1CtrlStart) + newVirtualCtrlBlock + out.slice(v1CtrlEndIdx + v1CtrlEndAnchor.length);
                didChange = true;
            }
            const v1WireStart = out.indexOf('// Virtual Windowed Mode');
            let v1WireEndAnchor = "_stWiVirtualCtrl.scheduleHydrateVisible(session);";
            let v1WireEndIdx = v1WireStart >= 0 ? out.indexOf(v1WireEndAnchor, v1WireStart) : -1;
            if (v1WireEndIdx < 0) {
                v1WireEndAnchor = "listEl.addEventListener('click', _stWiVirtualCtrl.clickHandler, true);";
                v1WireEndIdx = v1WireStart >= 0 ? out.indexOf(v1WireEndAnchor, v1WireStart) : -1;
            }
            if (v1WireStart >= 0 && v1WireEndIdx > v1WireStart) {
                out = out.slice(0, v1WireStart) + newVirtualWiringBlock + out.slice(v1WireEndIdx + v1WireEndAnchor.length);
                didChange = true;
            }
        }

        // D7: Keep native Select2 look for Character Filter (fixes "-- Characters not found --" box!) while options stay lazy (0 DOM options until dropdown opened!), skip initScrollHeight when CSS field-sizing active & skip sortable when not custom order
        const v180LazySelect2Block = `        const characterFilter = editTemplate.find('select[name="characterFilter"]');\n        characterFilter.data('uid', entry.uid);\n        fillCharacterAndTagOptionsHelper({ characterFilter, entry });\n        handleCharacterFilterChangeHelper({ characterFilter, data, entry, name });\n        const _stHasCharFilterSel = (entry.characterFilter?.names?.length > 0) || (entry.characterFilter?.tags?.length > 0);\n        if (_stHasCharFilterSel) {\n            initCharacterFilterSelect2Helper(characterFilter);\n        } else {\n            characterFilter.one('focus mousedown pointerdown touchstart', () => {\n                if (!characterFilter.data('select2')) {\n                    initCharacterFilterSelect2Helper(characterFilter);\n                    try { if (characterFilter.data('select2')) characterFilter.select2('open'); } catch {}\n                }\n            });\n        }`;
        const stockSelect2Block = `        const characterFilter = editTemplate.find('select[name="characterFilter"]');\n        characterFilter.data('uid', entry.uid);\n        initCharacterFilterSelect2Helper(characterFilter);\n        fillCharacterAndTagOptionsHelper({ characterFilter, entry });\n        handleCharacterFilterChangeHelper({ characterFilter, data, entry, name });`;
        if (out.includes(v180LazySelect2Block)) {
            out = out.replace(v180LazySelect2Block, stockSelect2Block);
            didChange = true;
        }
        const oldKeyScrollInit = `        if (!keyInput.isFancy) initScrollHeight(keyInput.control);\n        if (!keySecondaryInput.isFancy) initScrollHeight(keySecondaryInput.control);`;
        const newKeyScrollInit = `        if (!(CSS.supports('field-sizing', 'content') && document.documentElement.classList.contains('st-wb-ui-boost'))) {\n            if (!keyInput.isFancy) initScrollHeight(keyInput.control);\n            if (!keySecondaryInput.isFancy) initScrollHeight(keySecondaryInput.control);\n        }`;
        if (out.includes(oldKeyScrollInit)) {
            out = out.replace(oldKeyScrollInit, newKeyScrollInit);
            didChange = true;
        }
        const oldSortableBlock = `    worldEntriesList.sortable({\n        items: '.world_entry',\n        delay: getSortableDelay(),\n        handle: '.drag-handle',`;
        const newSortableBlock = `    if ($('#world_info_sort_order').find(':selected').data('rule') === 'custom') worldEntriesList.sortable({\n        items: '.world_entry',\n        delay: getSortableDelay(),\n        handle: '.drag-handle',`;
        if (out.includes(oldSortableBlock) && !out.includes("if ($('#world_info_sort_order').find(':selected').data('rule') === 'custom') worldEntriesList.sortable({")) {
            out = out.replace(oldSortableBlock, newSortableBlock);
            didChange = true;
        }

        // D8: Harden saveWorldInfo immediate bulk saves & addMemo dirty tracking so zero edge-case edits can ever be skipped by delta-save
        const oldSaveImm = `    if (immediately) {\n        return await _save(name, data);\n    }`;
        const newSaveImm = `    if (immediately) {\n        _stMarkWiDirty(data, 0, true);\n        return await _save(name, data);\n    }`;
        if (out.includes(oldSaveImm) && !out.includes('_stMarkWiDirty(data, 0, true);')) {
            out = out.replace(oldSaveImm, newSaveImm);
            didChange = true;
        }
        const oldAddMemo = `            data.entries[uid].addMemo = value;\n            !noSave && await saveWorldInfo(name, data);`;
        const newAddMemo = `            data.entries[uid].addMemo = value;\n            _stMarkWiDirty(data, uid, false);\n            !noSave && await saveWorldInfo(name, data);`;
        if (out.includes(oldAddMemo)) {
            out = out.replace(oldAddMemo, newAddMemo);
            didChange = true;
        }

        // D9 (Phase 4A v4.3.1): Smart-Pin LRU for browser worldInfoCache (relaxed 20 books / 5-min window, zero DOM queries in .set) + Memoized parseDecorators
        const wiCacheDecl = `export const worldInfoCache = new StructuredCloneMap({ cloneOnGet: true, cloneOnSet: false });`;
        const wiCacheSmartLru = `${wiCacheDecl}\n// [ST-LagFix Phase 4A v4.3.1] Smart-Pin LRU for browser worldInfoCache (pins active Global/Char/Chat/Persona & recent 5-min books; zero DOM queries in .set)\nconst _stWiTouchTimes = new Map();\nlet _stWiEvictedCount = 0;\nconst _stWiMaxBooks = (typeof window !== 'undefined' && (navigator.maxTouchPoints > 0 && window.innerWidth <= 1024)) ? 10 : 20;\nfunction _stGetPinnedWorldBooks() {\n    const pinned = new Set();\n    try {\n        if (Array.isArray(selected_world_info)) { for (const n of selected_world_info) if (n) pinned.add(n); }\n    } catch {}\n    try {\n        const ch = characters?.[this_chid];\n        if (ch?.data?.extensions?.world) pinned.add(ch.data.extensions.world);\n        const fn = typeof getCharaFilename === 'function' ? getCharaFilename(this_chid) : null;\n        const ex = fn && world_info?.charLore?.find?.((e) => e.name === fn);\n        if (ex && Array.isArray(ex.extraBooks)) { for (const n of ex.extraBooks) if (n) pinned.add(n); }\n    } catch {}\n    try { if (chat_metadata?.[METADATA_KEY]) pinned.add(chat_metadata[METADATA_KEY]); } catch {}\n    try { if (power_user?.persona_description_lorebook) pinned.add(power_user.persona_description_lorebook); } catch {}\n    return pinned;\n}\n(function _stWrapWorldInfoCacheLru() {\n    const _origGet = worldInfoCache.get.bind(worldInfoCache);\n    const _origSet = worldInfoCache.set.bind(worldInfoCache);\n    const _origDel = worldInfoCache.delete.bind(worldInfoCache);\n    const _origClr = worldInfoCache.clear.bind(worldInfoCache);\n    worldInfoCache.get = function (k) {\n        const v = _origGet(k);\n        if (v !== undefined) { _stWiTouchTimes.delete(k); _stWiTouchTimes.set(k, Date.now()); }\n        return v;\n    };\n    worldInfoCache.set = function (k, v) {\n        const res = _origSet(k, v);\n        _stWiTouchTimes.delete(k);\n        _stWiTouchTimes.set(k, Date.now());\n        if (worldInfoCache.size > _stWiMaxBooks) {\n            const pinned = _stGetPinnedWorldBooks();\n            const now = Date.now();\n            for (const [cand, ts] of _stWiTouchTimes) {\n                if (worldInfoCache.size <= _stWiMaxBooks) break;\n                if (cand === k || pinned.has(cand) || (now - ts) < 300000) continue;\n                if (_origDel(cand)) { _stWiTouchTimes.delete(cand); _stWiEvictedCount++; }\n            }\n        }\n        return res;\n    };\n    worldInfoCache.delete = function (k) { _stWiTouchTimes.delete(k); return _origDel(k); };\n    worldInfoCache.clear = function () { _stWiTouchTimes.clear(); return _origClr(); };\n    if (typeof window !== 'undefined') {\n        window.__ST_WI_LRU_STATS__ = () => ({ size: worldInfoCache.size, maxBooks: _stWiMaxBooks, evicted: _stWiEvictedCount, pinnedCount: _stGetPinnedWorldBooks().size });\n    }\n})();`;
        if (out.includes(wiCacheDecl) && !out.includes('window.__ST_WI_LRU_STATS__')) {
            out = out.replace(wiCacheDecl, wiCacheSmartLru);
            didChange = true;
        } else if (out.includes('(now - ts) < 30000)') || out.includes('(now - ts) < 3000000)')) {
            out = out
                .replace('? 6 : 12;', '? 10 : 20;')
                .replace("    try {\n        const selTxt = document.querySelector('#world_editor_select option:checked')?.textContent?.trim();\n        if (selTxt) pinned.add(selTxt);\n    } catch {}\n", '')
                .replace('(now - ts) < 3000000)', '(now - ts) < 300000)')
                .replace('(now - ts) < 30000)', '(now - ts) < 300000)');
            didChange = true;
        }

        const parseDecoAnchor = `function parseDecorators(content) {\n    /**`;
        const parseDecoCached = `const _stDecoCache = new Map();\nfunction parseDecorators(content) {\n    if (typeof content !== 'string' || !content.startsWith('@@')) return [[], content];\n    const _canCache = content.length <= 32768;\n    if (_canCache && _stDecoCache.has(content)) {\n        const _hit = _stDecoCache.get(content);\n        return [_hit[0].slice(), _hit[1]];\n    }\n    const _res = _stParseDecoratorsRaw(content);\n    if (_canCache) {\n        if (_stDecoCache.size >= 3000) _stDecoCache.delete(_stDecoCache.keys().next().value);\n        _stDecoCache.set(content, [_res[0].slice(), _res[1]]);\n    }\n    return _res;\n}\nfunction _stParseDecoratorsRaw(content) {\n    /**`;
        if (out.includes(parseDecoAnchor) && !out.includes('_stParseDecoratorsRaw')) {
            out = out.replace(parseDecoAnchor, parseDecoCached);
            didChange = true;
        }

        // D10 (v6.0.0): O(Haystack) Aho-Corasick Multi-Pattern Keyword Engine + Bundle Caching + O(K) Incremental Token Budget
        if (!out.includes('_stWiHyperEngineV6')) {
            const wiAcHelpers = `// [ST-LagFix v6.0.0 _stWiHyperEngineV6]
function _stIsAsciiWord(ch) {
    return (ch >= 48 && ch <= 57) || (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || ch === 95;
}
function _stHasWholeWord(haystack, needle) {
    const nLen = needle.length;
    if (nLen === 0) return true;
    const hLen = haystack.length;
    let pos = haystack.indexOf(needle, 0);
    while (pos !== -1) {
        const end = pos + nLen;
        if ((pos === 0 || !_stIsAsciiWord(haystack.charCodeAt(pos - 1))) &&
            (end === hLen || !_stIsAsciiWord(haystack.charCodeAt(end)))) {
            return true;
        }
        pos = haystack.indexOf(needle, pos + 1);
    }
    return false;
}
class _StAhoCorasick {
    constructor() {
        this.rootLut = new Int32Array(65536);
        this.firstChar = [-1];
        this.firstChild = [0];
        this.multiMap = [null];
        this.fail = [0];
        this.outPat = [-1];
        this.dictFail = [-1];
        this.patLens = [];
        this.subTargets = [];
        this.wordTargets = [];
        this._patMap = new Map();
        this.built = false;
    }
    get patternCount() {
        return this.patLens.length;
    }
    addPattern(pat, slotCode, isWholeWord) {
        this.built = false;
        let pid = this._patMap.get(pat);
        if (pid === undefined) {
            pid = this.patLens.length;
            this._patMap.set(pat, pid);
            this.patLens.push(pat.length);
            this.subTargets.push(null);
            this.wordTargets.push(null);
            let node = 0;
            for (let i = 0; i < pat.length; i++) {
                const ch = pat.charCodeAt(i);
                let next = 0;
                if (node === 0) {
                    next = this.rootLut[ch];
                    if (next === 0) {
                        next = this.firstChar.length;
                        this.firstChar.push(-1);
                        this.firstChild.push(0);
                        this.multiMap.push(null);
                        this.fail.push(0);
                        this.outPat.push(-1);
                        this.dictFail.push(-1);
                        this.rootLut[ch] = next;
                    }
                } else {
                    const fc = this.firstChar[node];
                    if (fc === -1) {
                        next = this.firstChar.length;
                        this.firstChar.push(-1);
                        this.firstChild.push(0);
                        this.multiMap.push(null);
                        this.fail.push(0);
                        this.outPat.push(-1);
                        this.dictFail.push(-1);
                        this.firstChar[node] = ch;
                        this.firstChild[node] = next;
                    } else if (fc === ch) {
                        next = this.firstChild[node];
                    } else if (fc >= 0) {
                        const m = new Map();
                        m.set(fc, this.firstChild[node]);
                        next = this.firstChar.length;
                        this.firstChar.push(-1);
                        this.firstChild.push(0);
                        this.multiMap.push(null);
                        this.fail.push(0);
                        this.outPat.push(-1);
                        this.dictFail.push(-1);
                        m.set(ch, next);
                        this.firstChar[node] = -2;
                        this.multiMap[node] = m;
                    } else {
                        const m = this.multiMap[node];
                        next = m.get(ch) || 0;
                        if (next === 0) {
                            next = this.firstChar.length;
                            this.firstChar.push(-1);
                            this.firstChild.push(0);
                            this.multiMap.push(null);
                            this.fail.push(0);
                            this.outPat.push(-1);
                            this.dictFail.push(-1);
                            m.set(ch, next);
                        }
                    }
                }
                node = next;
            }
            this.outPat[node] = pid;
        }
        if (isWholeWord) {
            if (!this.wordTargets[pid]) this.wordTargets[pid] = [];
            this.wordTargets[pid].push(slotCode);
        } else {
            if (!this.subTargets[pid]) this.subTargets[pid] = [];
            this.subTargets[pid].push(slotCode);
        }
    }
    build() {
        if (this.built) return;
        const nNodes = this.firstChar.length;
        const q = new Int32Array(nNodes);
        let head = 0, tail = 0;
        const rl = this.rootLut;
        for (let c = 0; c < 65536; c++) {
            const child = rl[c];
            if (child !== 0) {
                this.fail[child] = 0;
                this.dictFail[child] = -1;
                q[tail++] = child;
            }
        }
        const fcArr = this.firstChar;
        const fnArr = this.firstChild;
        const mmArr = this.multiMap;
        const failArr = this.fail;
        const outArr = this.outPat;
        const dfArr = this.dictFail;
        const step = (state, ch) => {
            while (state !== 0) {
                const fc = fcArr[state];
                if (fc === ch) return fnArr[state];
                if (fc === -2) {
                    const nxt = mmArr[state].get(ch);
                    if (nxt !== undefined) return nxt;
                }
                state = failArr[state];
            }
            return rl[ch];
        };
        while (head < tail) {
            const u = q[head++];
            const fc = fcArr[u];
            if (fc >= 0) {
                const v = fnArr[u];
                const f = step(failArr[u], fc);
                failArr[v] = f;
                dfArr[v] = outArr[f] !== -1 ? f : dfArr[f];
                q[tail++] = v;
            } else if (fc === -2) {
                for (const [ch, v] of mmArr[u]) {
                    const f = step(failArr[u], ch);
                    failArr[v] = f;
                    dfArr[v] = outArr[f] !== -1 ? f : dfArr[f];
                    q[tail++] = v;
                }
            }
        }
        this._patMap.clear();
        this.built = true;
    }
    scan(text, priHit, secCount) {
        if (!this.built) this.build();
        const patCount = this.patLens.length;
        if (patCount === 0 || !text) return;
        const seen = new Uint8Array(patCount);
        const rl = this.rootLut;
        const fcArr = this.firstChar;
        const fnArr = this.firstChild;
        const mmArr = this.multiMap;
        const failArr = this.fail;
        const outArr = this.outPat;
        const dfArr = this.dictFail;
        const lenArr = this.patLens;
        const subArr = this.subTargets;
        const wordArr = this.wordTargets;
        const textLen = text.length;
        let state = 0;
        for (let i = 0; i < textLen; i++) {
            const ch = text.charCodeAt(i);
            if (state === 0) {
                state = rl[ch];
                if (state === 0) continue;
            } else {
                let s = state;
                let next = 0;
                while (s !== 0) {
                    const fc = fcArr[s];
                    if (fc === ch) { next = fnArr[s]; break; }
                    if (fc === -2) {
                        const hit = mmArr[s].get(ch);
                        if (hit !== undefined) { next = hit; break; }
                    }
                    s = failArr[s];
                }
                state = s === 0 ? rl[ch] : next;
                if (state === 0) continue;
            }
            for (let cur = outArr[state] !== -1 ? state : dfArr[state]; cur !== -1; cur = dfArr[cur]) {
                const pid = outArr[cur];
                let mask = seen[pid];
                if (mask === 3) continue;
                const sList = subArr[pid];
                if (sList && !(mask & 1)) {
                    mask |= 1;
                    for (let k = 0; k < sList.length; k++) {
                        const code = sList[k];
                        const eIdx = code >>> 1;
                        if (code & 1) secCount[eIdx]++;
                        else priHit[eIdx] = 1;
                    }
                }
                const wList = wordArr[pid];
                if (wList && !(mask & 2)) {
                    const end = i + 1;
                    const pos = end - lenArr[pid];
                    if ((pos === 0 || !_stIsAsciiWord(text.charCodeAt(pos - 1))) &&
                        (end === textLen || !_stIsAsciiWord(text.charCodeAt(end)))) {
                        mask |= 2;
                        for (let k = 0; k < wList.length; k++) {
                            const code = wList[k];
                            const eIdx = code >>> 1;
                            if (code & 1) secCount[eIdx]++;
                            else priHit[eIdx] = 1;
                        }
                    }
                }
                seen[pid] = mask;
            }
        }
    }
}
let _stWiCachedAutomaton = null;
function _stHashStr(h, s) {
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h | 0;
}
function _stGetWiAutomaton(sortedEntries) {
    const defCs = !!world_info_case_sensitive;
    const defWw = !!world_info_match_whole_words;
    const n = sortedEntries.length;
    let h1 = 2166136261 | 0;
    let h2 = 3735928559 | 0;
    h1 = (h1 ^ n ^ (defCs ? 0x101 : 0) ^ (defWw ? 0x202 : 0)) | 0;
    h2 = Math.imul(h2 ^ n, 2654435761) | 0;
    for (let i = 0; i < n; i++) {
        const e = sortedEntries[i];
        const cs = (e.caseSensitive ?? defCs) ? 1 : 0;
        const ww = (e.matchWholeWords ?? defWw) ? 2 : 0;
        h1 = Math.imul(h1 ^ (Number(e.uid) || i) ^ cs ^ ww, 16777619);
        if (e.world) { h1 = _stHashStr(h1, String(e.world)); h2 ^= String(e.world).length; }
        if (Array.isArray(e.key)) {
            h2 = Math.imul(h2 ^ e.key.length, 2246822519);
            for (let j = 0; j < e.key.length; j++) {
                const k = e.key[j];
                if (typeof k === 'string') { h1 = _stHashStr(h1, k); h2 = Math.imul(h2 ^ k.length, 3266489917); }
            }
        }
        if (Array.isArray(e.keysecondary)) {
            h2 = Math.imul(h2 ^ e.keysecondary.length, 3266489917);
            for (let j = 0; j < e.keysecondary.length; j++) {
                const k = e.keysecondary[j];
                if (typeof k === 'string') { h1 = _stHashStr(h1, k); h2 = Math.imul(h2 ^ k.length, 2246822519); }
            }
        }
    }
    if (_stWiCachedAutomaton &&
        _stWiCachedAutomaton.n === n &&
        _stWiCachedAutomaton.h1 === h1 &&
        _stWiCachedAutomaton.h2 === h2 &&
        _stWiCachedAutomaton.defCs === defCs &&
        _stWiCachedAutomaton.defWw === defWw) {
        return _stWiCachedAutomaton;
    }
    const acLower = new _StAhoCorasick();
    const acExact = new _StAhoCorasick();
    const entryMeta = new Array(n);
    for (let i = 0; i < n; i++) {
        const e = sortedEntries[i];
        const cs = e.caseSensitive ?? defCs;
        const ww = e.matchWholeWords ?? defWw;
        const ac = cs ? acExact : acLower;
        let dynPri = null;
        let firstAcPri = null;
        if (Array.isArray(e.key)) {
            const pSlot = (i << 1);
            for (let j = 0; j < e.key.length; j++) {
                const rawK = e.key[j];
                if (typeof rawK !== 'string' || rawK.length === 0) continue;
                if (rawK.includes('{{')) {
                    if (!dynPri) dynPri = [];
                    dynPri.push(rawK);
                    continue;
                }
                const trimmed = rawK.trim();
                if (!trimmed) {
                    if (!dynPri) dynPri = [];
                    dynPri.push(rawK);
                    continue;
                }
                if (trimmed.length >= 2 && trimmed.charCodeAt(0) === 47 && _wiGetCachedParsedRegex(trimmed)) {
                    if (!dynPri) dynPri = [];
                    dynPri.push(rawK);
                    continue;
                }
                const pat = cs ? trimmed : trimmed.toLowerCase();
                const needWord = ww && !/\\s/.test(pat);
                ac.addPattern(pat, pSlot, needWord);
                if (firstAcPri === null) firstAcPri = trimmed;
            }
        }
        let dynSec = null;
        let acSecCount = 0;
        if (Array.isArray(e.keysecondary)) {
            const sSlot = (i << 1) | 1;
            for (let j = 0; j < e.keysecondary.length; j++) {
                const rawK = e.keysecondary[j];
                if (typeof rawK !== 'string' || rawK.length === 0) continue;
                if (rawK.includes('{{')) {
                    if (!dynSec) dynSec = [];
                    dynSec.push(rawK);
                    continue;
                }
                const trimmed = rawK.trim();
                if (!trimmed) {
                    if (!dynSec) dynSec = [];
                    dynSec.push(rawK);
                    continue;
                }
                if (trimmed.length >= 2 && trimmed.charCodeAt(0) === 47 && _wiGetCachedParsedRegex(trimmed)) {
                    if (!dynSec) dynSec = [];
                    dynSec.push(rawK);
                    continue;
                }
                const pat = cs ? trimmed : trimmed.toLowerCase();
                const needWord = ww && !/\\s/.test(pat);
                ac.addPattern(pat, sSlot, needWord);
                acSecCount++;
            }
        }
        entryMeta[i] = { dynPri, dynSec, firstAcPri, acSecCount };
    }
    acLower.build();
    if (acExact.patternCount > 0) acExact.build();
    const res = {
        n, h1, h2, defCs, defWw,
        acLower, acExact, entryMeta,
        scanBundle(bundle, passCache) {
            let hit = passCache.get(bundle.key);
            if (hit) return hit;
            const priHit = new Uint8Array(n);
            const secCount = new Int32Array(n);
            if (!bundle.empty) {
                if (acLower.patternCount > 0) acLower.scan(bundle.lower, priHit, secCount);
                if (acExact.patternCount > 0) acExact.scan(bundle.text, priHit, secCount);
            }
            hit = { priHit, secCount };
            passCache.set(bundle.key, hit);
            return hit;
        },
    };
    _stWiCachedAutomaton = res;
    return res;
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
            const wiNewKeyEval = `            const _stBundle = buffer.getBundle(entry, scanState);\n            const textToScan = _stBundle.text;\n            const _stEm = _stWiAuto.entryMeta[_stEntryIdx];\n            const _stScanVec = _stWiAuto.scanBundle(_stBundle, _stPassScanCache);\n\n            // PRIMARY KEYWORDS (O(1) Aho-Corasick + dynamic macro/regex fallback)\n            let primaryKeyMatch = null;\n            if (_stEm) {\n                if (_stScanVec.priHit[_stEntryIdx]) {\n                    primaryKeyMatch = _stEm.firstAcPri || true;\n                } else if (_stEm.dynPri) {\n                    for (let _di = 0; _di < _stEm.dynPri.length; _di++) {\n                        const _dk = _stEm.dynPri[_di];\n                        const _sub = substituteParams(_dk);\n                        if (_sub && buffer.matchKeys(textToScan, _sub.trim(), entry)) {\n                            primaryKeyMatch = _dk;\n                            break;\n                        }\n                    }\n                }\n            } else {\n                primaryKeyMatch = entry.key.find(key => {\n                    const substituted = substituteParams(key);\n                    return substituted && buffer.matchKeys(textToScan, substituted.trim(), entry);\n                });\n            }\n\n            if (!primaryKeyMatch) {\n                continue;\n            }\n\n            const hasSecondaryKeywords = (\n                entry.selective && //all entries are selective now\n                Array.isArray(entry.keysecondary) && //always true\n                entry.keysecondary.length //ignore empties\n            );\n\n            if (!hasSecondaryKeywords) {\n                log('activated by primary key match', primaryKeyMatch);\n                activatedNow.add(entry);\n                continue;\n            }\n\n            // SECONDARY KEYWORDS\n            const selectiveLogic = entry.selectiveLogic ?? 0;\n            let matched = false;\n            if (_stEm && !_stEm.dynSec) {\n                const totalSec = entry.keysecondary.length;\n                const hits = _stScanVec.secCount[_stEntryIdx];\n                if (selectiveLogic === world_info_logic.AND_ANY) matched = hits > 0;\n                else if (selectiveLogic === world_info_logic.NOT_ALL) matched = hits < totalSec;\n                else if (selectiveLogic === world_info_logic.NOT_ANY) matched = hits === 0;\n                else if (selectiveLogic === world_info_logic.AND_ALL) matched = hits === totalSec;\n            } else if (_stEm) {\n                let hits = _stScanVec.secCount[_stEntryIdx];\n                const totalSec = entry.keysecondary.length;\n                if (selectiveLogic === world_info_logic.AND_ANY && hits > 0) {\n                    matched = true;\n                } else if (selectiveLogic === world_info_logic.NOT_ALL && hits < _stEm.acSecCount) {\n                    matched = true;\n                } else {\n                    let earlyDone = false;\n                    for (let _si = 0; _si < _stEm.dynSec.length; _si++) {\n                        const secondarySubstituted = substituteParams(_stEm.dynSec[_si]);\n                        const hasSecondaryMatch = Boolean(secondarySubstituted && buffer.matchKeys(textToScan, secondarySubstituted.trim(), entry));\n                        if (hasSecondaryMatch) hits++;\n                        if (selectiveLogic === world_info_logic.AND_ANY && hasSecondaryMatch) { matched = true; earlyDone = true; break; }\n                        if (selectiveLogic === world_info_logic.NOT_ALL && !hasSecondaryMatch) { matched = true; earlyDone = true; break; }\n                    }\n                    if (!earlyDone) {\n                        if (selectiveLogic === world_info_logic.NOT_ALL) matched = hits < totalSec;\n                        else if (selectiveLogic === world_info_logic.NOT_ANY) matched = hits === 0;\n                        else if (selectiveLogic === world_info_logic.AND_ALL) matched = hits === totalSec;\n                    }\n                }\n            } else {\n                let hasAnyMatch = false;\n                let hasAllMatch = true;\n                for (let keysecondary of entry.keysecondary) {\n                    const secondarySubstituted = substituteParams(keysecondary);\n                    const hasSecondaryMatch = secondarySubstituted && buffer.matchKeys(textToScan, secondarySubstituted.trim(), entry);\n                    if (hasSecondaryMatch) hasAnyMatch = true;\n                    if (!hasSecondaryMatch) hasAllMatch = false;\n                    if (selectiveLogic === world_info_logic.AND_ANY && hasSecondaryMatch) { matched = true; break; }\n                    if (selectiveLogic === world_info_logic.NOT_ALL && !hasSecondaryMatch) { matched = true; break; }\n                }\n                if (!matched) {\n                    if (selectiveLogic === world_info_logic.NOT_ANY && !hasAnyMatch) matched = true;\n                    else if (selectiveLogic === world_info_logic.AND_ALL && hasAllMatch) matched = true;\n                }\n            }\n            if (!matched) {\n                log('skipped. Secondary keywords not satisfied', entry.keysecondary);\n                continue;\n            }`;

            const wiOldBudgetInit = `        let newContent = '';\n        const textToScanTokens = await getTokenCountAsync(allActivatedText);`;
            const wiNewBudgetInit = `        let _stPendingTokenText = '';\n        let _stAccNewTokens = 0;\n        const textToScanTokens = allActivatedText ? (await getTokenCountAsync(allActivatedText)) : 0;`;
            const wiOldBudgetStep = `            // Substitute macros inline, for both this checking and also future processing\n            entry.content = substituteParams(entry.content);\n            newContent += \`\${entry.content}\\n\`;\n\n            if (!entry.ignoreBudget && (textToScanTokens + (await getTokenCountAsync(newContent))) >= budget) {`;
            const wiNewBudgetStep = `            // Substitute macros inline, for both this checking and also future processing\n            entry.content = substituteParams(entry.content);\n            _stPendingTokenText += \`\${entry.content}\\n\`;\n\n            let _stOverBudget = false;\n            if (!entry.ignoreBudget) {\n                if (_stPendingTokenText) {\n                    _stAccNewTokens += await getTokenCountAsync(_stPendingTokenText);\n                    _stPendingTokenText = '';\n                }\n                _stOverBudget = (textToScanTokens + _stAccNewTokens) >= budget;\n            }\n            if (_stOverBudget) {`;

            if (out.includes(wiClassAnchor) && out.includes(wiOldKeyEval) && out.includes(wiOldBudgetStep)) {
                out = out.replace(wiClassAnchor, wiAcHelpers + wiClassAnchor);
                out = out.replace(wiSkewDecl, wiSkewWithCache);
                out = out.replace(wiGetStart, wiGetBundleMethod);
                out = out.replace(wiOldPlainMatch, wiNewPlainMatch);
                out = out.replace(wiAddRecOld, wiAddRecNew);
                out = out.replace(wiAddInjOld, wiAddInjNew);
                out = out.replace(wiOldSearchLoopHead, wiNewSearchLoopHead);
                out = out.replace(wiOldForEntry, wiNewForEntry);
                out = out.replace(wiOldKeyEval, wiNewKeyEval);
                out = out.replace(wiOldBudgetInit, wiNewBudgetInit);
                out = out.replace(wiOldBudgetStep, wiNewBudgetStep);
                didChange = true;
            }
        }

        // Part M (v6.1.0): In-flight deduplication in loadWorldInfo() so concurrent CHAT_CHANGED callers share 1 fetch + parse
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
            const wiLoadNew = `// [ST-LagFix v6.1.0] _stWiInFlightV61
const _stWiInFlight = new Map();
export async function loadWorldInfo(name) {
    if (!name) {
        return;
    }

    if (worldInfoCache.has(name)) {
        return worldInfoCache.get(name);
    }

    const _pending = _stWiInFlight.get(name);
    if (_pending) {
        const _ok = await _pending;
        return (_ok && worldInfoCache.has(name)) ? worldInfoCache.get(name) : null;
    }

    let _primaryData = null;
    const _req = (async () => {
        const response = await fetch('/api/worldinfo/get', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({ name: name }),
            cache: 'no-cache',
        });

        if (response.ok) {
            const data = await response.json();
            _primaryData = data;
            worldInfoCache.set(name, data);
            return true;
        }
        return false;
    })();
    _stWiInFlight.set(name, _req);
    try {
        const _ok = await _req;
        return _ok ? _primaryData : null;
    } finally {
        if (_stWiInFlight.get(name) === _req) _stWiInFlight.delete(name);
    }
}`;
            if (out.includes(wiLoadOld)) {
                out = out.replace(wiLoadOld, wiLoadNew);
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

        if (didChange) return { status: 'applied', content: out };
        if (isCoreHookApplied('patch_worldinfo_perf', 'public/scripts/world-info.js', src)) return { status: 'already_applied' };
        return { status: 'incompatible' };
    });
    return rCli;
}

// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
const MAX_WI_SEARCH_WEIGHT = 60;

/**
 * @typedef {{
 *   uid: any,
 *   sig: string,
 *   comment: string,
 *   group: string,
 *   keyLower: string,
 *   secLower: string,
 *   commentLower: string,
 *   groupLower: string,
 *   contentLower: string,
 *   uidLower: string,
 *   autoLower: string,
 * }} WiSearchRecord
 */

/**
 * @param {Record<string, any>} entry
 * @returns {WiSearchRecord}
 */
export function buildWiSearchRecord(entry) {
    const keyStr = Array.isArray(entry.key) ? entry.key.join('\n') : String(entry.key || '');
    const secStr = Array.isArray(entry.keysecondary) ? entry.keysecondary.join('\n') : String(entry.keysecondary || '');
    const comment = String(entry.comment || '');
    const group = String(entry.group || '');
    const content = String(entry.content || '');
    const uid = String(entry.uid ?? '');
    const autoId = String(entry.automationId || '');
    return {
        uid: entry.uid,
        sig: `${uid}|${keyStr.length}|${secStr.length}|${comment.length}|${group.length}|${content.length}|${autoId.length}`,
        comment,
        group,
        keyLower: keyStr.toLowerCase(),
        secLower: secStr.toLowerCase(),
        commentLower: comment.toLowerCase(),
        groupLower: group.toLowerCase(),
        contentLower: content.toLowerCase(),
        uidLower: uid.toLowerCase(),
        autoLower: autoId.toLowerCase(),
    };
}

/**
 * @param {unknown} rawTerm
 * @returns {string[]}
 */
export function tokenizeWiQuery(rawTerm) {
    return String(rawTerm || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
}

/**
 * @param {WiSearchRecord | null | undefined} rec
 * @param {string[]} tokens
 * @param {number} [maxWeight]
 * @returns {number | null}
 */
export function scoreWiSearchTokens(rec, tokens, maxWeight = MAX_WI_SEARCH_WEIGHT) {
    if (!rec) return null;
    let weighted = 0;
    for (let t = 0; t < tokens.length; t++) {
        const tok = tokens[t];
        let tokenWeight = 0;
        if (rec.keyLower.includes(tok)) tokenWeight = Math.max(tokenWeight, 20);
        if (rec.groupLower.includes(tok)) tokenWeight = Math.max(tokenWeight, 15);
        if (rec.commentLower.includes(tok)) tokenWeight = Math.max(tokenWeight, 10);
        if (rec.secLower.includes(tok)) tokenWeight = Math.max(tokenWeight, 10);
        if (rec.contentLower.includes(tok)) tokenWeight = Math.max(tokenWeight, 3);
        if (rec.uidLower.includes(tok) || rec.autoLower.includes(tok)) tokenWeight = Math.max(tokenWeight, 1);
        if (tokenWeight === 0) return null;
        weighted += tokenWeight;
    }
    return Math.max(0.001, 1 - Math.min(maxWeight, weighted) / (maxWeight + 1));
}

/**
 * @param {any[]} entries
 * @param {Array<{ id: string, text: string, count: number }>} [cacheArr]
 * @param {Map<string, { id: string, text: string, count: number }>} [cacheMap]
 * @param {Intl.Collator | null} [collator]
 * @param {((x: any) => string) | null} [getOptionId]
 * @returns {Array<{ id: string, text: string, count: number }>}
 */
export function countWiEntryKeys(entries, cacheArr = [], cacheMap = new Map(), collator = null, getOptionId = null) {
    cacheArr.length = 0;
    cacheMap.clear();
    const idFn = typeof getOptionId === 'function' ? getOptionId : (x) => String(x ?? '');

    for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        if (!entry || typeof entry !== 'object') continue;
        const primary = Array.isArray(entry.key) ? entry.key : [];
        const secondary = Array.isArray(entry.keysecondary) ? entry.keysecondary : [];
        const total = primary.length + secondary.length;
        for (let j = 0; j < total; j++) {
            const raw = j < primary.length ? primary[j] : secondary[j - primary.length];
            const idKey = String(idFn(raw));
            const existing = cacheMap.get(idKey);
            if (existing) {
                existing.count += 1;
            } else {
                const opt = { id: idKey, text: String(raw ?? ''), count: 1 };
                cacheArr.push(opt);
                cacheMap.set(idKey, opt);
            }
        }
    }

    const cmp = collator && typeof collator.compare === 'function'
        ? (a, b) => collator.compare(a, b)
        : (a, b) => String(a).localeCompare(String(b));
    cacheArr.sort((a, b) => b.count - a.count || cmp(a.text, b.text));
    return cacheArr;
}

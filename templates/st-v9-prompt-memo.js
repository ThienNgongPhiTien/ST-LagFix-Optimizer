// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
const DYNAMIC_MACRO_RE = /(?:\{\{\s*(?:time|time_UTC|date|isodate|isotime|weekday|random|roll|pick|getvar|getglobalvar|setvar|setglobalvar|incvar|decvar|addvar|subvar|idle_duration|lastmessage|lastUserMessage|lastCharMessage|lastMessageId|lastSwipeId|currentSwipeId|outlet)\b|<%)/i;

/**
 * @param {string} s
 * @returns {string}
 */
function fastHashStr(s) {
    const len = s.length;
    let h1 = (2166136261 ^ len) | 0;
    let h2 = Math.imul(3735928559 ^ len, 2654435761) | 0;
    for (let i = 0; i < len; i++) {
        const c = s.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 16777619);
        h2 = Math.imul(h2 ^ ((c << 5) ^ i), 2246822519);
    }
    return `${h1 >>> 0}:${h2 >>> 0}`;
}

/**
 * @param {unknown} text
 * @returns {boolean}
 */
export function hasDynamicPromptMacro(text) {
    if (typeof text !== 'string' || !text) return false;
    return DYNAMIC_MACRO_RE.test(text);
}

/**
 * @param {any[] | null | undefined} scripts
 * @param {number | string} regexType
 * @param {number} depth
 * @returns {boolean}
 */
export function hasDynamicScriptMacro(scripts, regexType, depth) {
    if (!Array.isArray(scripts)) return false;
    for (let i = 0; i < scripts.length; i++) {
        const s = scripts[i];
        if (!s || s.disabled || s.markdownOnly) continue;
        if (!Array.isArray(s.placement) || !s.placement.includes(regexType)) continue;
        const minD = s.minDepth ?? -1;
        const maxD = s.maxDepth ?? Infinity;
        if (minD !== null && minD >= 0 && depth < minD) continue;
        if (maxD !== null && maxD >= 0 && depth > maxD) continue;
        if (hasDynamicPromptMacro(s.findRegex) || hasDynamicPromptMacro(s.replaceString)) {
            return true;
        }
    }
    return false;
}

/**
 * @param {any[] | null | undefined} scripts
 * @param {number | string} regexType
 * @param {number} depth
 * @param {string} [charKey]
 * @param {string} [personaKey]
 * @returns {string}
 */
export function buildPromptRegexSignature(scripts, regexType, depth, charKey = '', personaKey = '') {
    const activeParts = [`t=${regexType}`, `c=${charKey}`, `p=${personaKey}`];
    if (Array.isArray(scripts)) {
        for (let i = 0; i < scripts.length; i++) {
            const s = scripts[i];
            if (!s || s.disabled || s.markdownOnly) continue;
            if (!Array.isArray(s.placement) || !s.placement.includes(regexType)) continue;
            const minD = s.minDepth ?? -1;
            const maxD = s.maxDepth ?? Infinity;
            if (minD !== null && minD >= 0 && depth < minD) continue;
            if (maxD !== null && maxD >= 0 && depth > maxD) continue;
            const subMode = Number(s.substituteRegex || 0);
            const trimContent = Array.isArray(s.trimStrings) ? s.trimStrings.join('\u0002') : '';
            activeParts.push(`${s.id ?? i}:${s.findRegex ?? ''}=>${s.replaceString ?? ''}:${subMode}:${trimContent}`);
        }
    }
    return fastHashStr(activeParts.join('\u0001'));
}

/**
 * @param {{ maxEntries?: number, recentSkipCount?: number, maxTotalChars?: number }} [options]
 */
export function createPromptTurnMemoizer({ maxEntries = 256, recentSkipCount = 3, maxTotalChars = 6 * 1024 * 1024 } = {}) {
    /** @type {Map<string, { raw: string, out: any, chars: number }>} */
    const cache = new Map();
    let totalChars = 0;
    const stats = {
        hits: 0,
        misses: 0,
        skippedDynamic: 0,
        skippedRecent: 0,
    };

    const evictOldest = () => {
        const oldestKey = cache.keys().next().value;
        if (oldestKey === undefined) return false;
        const old = cache.get(oldestKey);
        cache.delete(oldestKey);
        if (old) totalChars = Math.max(0, totalChars - (old.chars || 0));
        return true;
    };

    return {
        /**
         * @param {{
         *   message: string,
         *   regexType: number | string,
         *   depth: number,
         *   index?: number,
         *   totalLen?: number,
         *   scripts?: any[] | null,
         *   charKey?: string,
         *   personaKey?: string,
         *   computeFn: () => any,
         * }} params
         * @returns {any}
         */
        run({
            message,
            regexType,
            depth,
            index = 0,
            totalLen = 0,
            scripts = null,
            charKey = '',
            personaKey = '',
            computeFn,
        }) {
            if (
                (typeof globalThis !== 'undefined' && globalThis.__ST_V9_DISABLE_PROMPT_MEMO__ === true) ||
                typeof message !== 'string' ||
                message.length === 0
            ) {
                return computeFn();
            }

            if (depth < recentSkipCount || (totalLen > 0 && index >= totalLen - recentSkipCount)) {
                stats.skippedRecent++;
                return computeFn();
            }

            if (hasDynamicPromptMacro(message) || hasDynamicScriptMacro(scripts, regexType, depth)) {
                stats.skippedDynamic++;
                return computeFn();
            }

            const sig = buildPromptRegexSignature(scripts, regexType, depth, charKey, personaKey);
            const msgHash = fastHashStr(message);
            const key = `${regexType}|${sig}|${message.length}|${msgHash}`;
            const hit = cache.get(key);
            if (hit && hit.raw === message) {
                cache.delete(key);
                cache.set(key, hit);
                stats.hits++;
                return hit.out;
            }

            stats.misses++;
            const out = computeFn();
            const outLen = typeof out === 'string' ? out.length : 0;
            const entryChars = message.length + outLen;
            if (maxTotalChars > 0 && entryChars <= Math.floor(maxTotalChars / 2)) {
                while ((cache.size >= maxEntries || (totalChars + entryChars) > maxTotalChars) && cache.size > 0) {
                    if (!evictOldest()) break;
                }
                if ((totalChars + entryChars) <= maxTotalChars && cache.size < maxEntries) {
                    cache.set(key, { raw: message, out, chars: entryChars });
                    totalChars += entryChars;
                }
            } else if (!(maxTotalChars > 0)) {
                while (cache.size >= maxEntries && cache.size > 0) {
                    if (!evictOldest()) break;
                }
                cache.set(key, { raw: message, out, chars: entryChars });
                totalChars += entryChars;
            }
            return out;
        },
        clear() {
            cache.clear();
            totalChars = 0;
        },
        getStats: () => ({ ...stats, size: cache.size, totalChars }),
    };
}

const isLowRamMemoHost = typeof navigator !== 'undefined' && (
    (Number(navigator.deviceMemory) > 0 && Number(navigator.deviceMemory) <= 6) ||
    /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent || '')
);
const singletonMemo = createPromptTurnMemoizer(
    isLowRamMemoHost
        ? { maxEntries: 128, recentSkipCount: 3, maxTotalChars: 2 * 1024 * 1024 }
        : { maxEntries: 256, recentSkipCount: 3, maxTotalChars: 6 * 1024 * 1024 },
);

if (typeof globalThis !== 'undefined') {
    globalThis.__ST_V9_PROMPT_MEMO_STATS__ = () => singletonMemo.getStats();
    globalThis.__ST_V9_TRIM_PROMPT_MEMO__ = () => singletonMemo.clear();
}

/**
 * @param {Parameters<ReturnType<typeof createPromptTurnMemoizer>['run']>[0]} params
 * @returns {any}
 */
export function memoizePromptRegexTurn(params) {
    return singletonMemo.run(params);
}

/**
 * @returns {void}
 */
export function clearPromptTurnMemo() {
    singletonMemo.clear();
}

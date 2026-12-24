// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
/**
 * @param {any} v
 * @returns {boolean}
 */
function isPlainObjOrArr(v) {
    if (!v || typeof v !== 'object') return false;
    if (Array.isArray(v)) return true;
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
}

/**
 * @param {string} s
 * @returns {string}
 */
function hashStrPair(s) {
    const len = s.length;
    let h1 = (2166136261 ^ len) | 0;
    let h2 = Math.imul(3735928559 ^ len, 2654435761) | 0;
    for (let i = 0; i < len; i++) {
        const c = s.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 16777619);
        h2 = Math.imul(h2 ^ ((c << 5) ^ i), 2246822519);
    }
    return `${len}:${h1 >>> 0}:${h2 >>> 0}`;
}

/**
 * @param {any[]} chatData
 * @param {{ keepMutableTail?: number, minSubtreeChars?: number, maxPoolEntries?: number, forceEnable?: boolean }} [options]
 * @returns {{ scannedKeys: number, internedKeys: number, savedChars: number }}
 */
export function internChatVariables(chatData, { keepMutableTail = 5, minSubtreeChars = 512, maxPoolEntries = 4096, forceEnable = false } = {}) {
    const stats = { scannedKeys: 0, internedKeys: 0, savedChars: 0 };
    if (!Array.isArray(chatData) || (!forceEnable && globalThis.__ST_V8_ENABLE_VARS_INTERN__ !== true) || globalThis.__ST_V8_DISABLE_VARS_INTERN__ === true) {
        return stats;
    }

    const tailKeep = Math.max(1, Number(keepMutableTail) || 5);
    const endIdx = chatData.length - tailKeep;
    // Skip index 0 (chat metadata header) and index 1 (first greeting message)
    if (endIdx <= 2) return stats;

    const pool = new Map();

    for (let i = 2; i < endIdx; i++) {
        const msg = chatData[i];
        if (!msg || !Array.isArray(msg.variables)) continue;
        for (let s = 0; s < msg.variables.length; s++) {
            const slot = msg.variables[s];
            if (!slot || typeof slot !== 'object' || Array.isArray(slot)) continue;
            const keys = Object.keys(slot);
            for (let k = 0; k < keys.length; k++) {
                const subKey = keys[k];
                const val = slot[subKey];
                if (!isPlainObjOrArr(val)) continue;
                stats.scannedKeys++;

                let json;
                try {
                    json = JSON.stringify(val);
                } catch {
                    continue;
                }
                if (!json || json.length < minSubtreeChars) continue;

                const hash = hashStrPair(json);
                const bucket = pool.get(hash);
                if (bucket && bucket.json === json) {
                    if (slot[subKey] !== bucket.ref) {
                        slot[subKey] = bucket.ref;
                        stats.internedKeys++;
                        stats.savedChars += json.length;
                    }
                } else if (!bucket && pool.size < maxPoolEntries) {
                    pool.set(hash, { json, ref: val });
                }
            }
        }
    }

    return stats;
}

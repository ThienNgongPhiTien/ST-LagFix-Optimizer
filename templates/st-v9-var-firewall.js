// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const FOREIGN_CHAT_TS_BROAD_RE = /\d{4}-\d{1,2}-\d{1,2}\s*@\s*\d{1,2}h\s*\d{1,2}m\s*\d{1,2}s/i;

/**
 * @param {any} val
 * @returns {boolean}
 */
export function hasForeignTmnSchema(val) {
    return Boolean(
        val &&
        typeof val === 'object' &&
        !Array.isArray(val) &&
        ('dreamtalkHistory' in val || 'capturedContents' in val || 'dynamicProfiles' in val),
    );
}

/**
 * @param {string} key
 * @param {any} val
 * @param {string} currentChatStem
 * @param {{ minTimestampBytes?: number }} [options]
 * @returns {{ isForeign: boolean, reason: 'tmn_foreign_chat_dump' | 'foreign_chat_timestamp' | null, bytes: number }}
 */
export function classifyForeignChatVarKey(key, val, currentChatStem, { minTimestampBytes = 16384 } = {}) {
    const k = String(key ?? '');
    if (!k || k === currentChatStem) {
        return { isForeign: false, reason: null, bytes: 0 };
    }
    if (hasForeignTmnSchema(val)) {
        let bytes = 0;
        try {
            bytes = Buffer.byteLength(JSON.stringify(val), 'utf8');
        } catch {}
        return { isForeign: true, reason: 'tmn_foreign_chat_dump', bytes };
    }
    if (FOREIGN_CHAT_TS_BROAD_RE.test(k) && val && typeof val === 'object') {
        try {
            const bytes = Buffer.byteLength(JSON.stringify(val), 'utf8');
            if (bytes >= minTimestampBytes) {
                return { isForeign: true, reason: 'foreign_chat_timestamp', bytes };
            }
        } catch {}
    }
    return { isForeign: false, reason: null, bytes: 0 };
}

/**
 * @param {string} key
 * @param {any} val
 * @param {string} currentChatStem
 * @param {{ minTimestampBytes?: number }} [opts]
 * @returns {boolean}
 */
export function isForeignChatVarKey(key, val, currentChatStem, opts = {}) {
    return classifyForeignChatVarKey(key, val, currentChatStem, opts).isForeign;
}

/**
 * @param {string} quarantineDir
 * @param {string} currentChatStem
 * @param {string} key
 * @param {string} serializedJson
 * @returns {void}
 */
function writeQuarantineCopyOnce(quarantineDir, currentChatStem, key, serializedJson) {
    if (!quarantineDir || !serializedJson) return;
    try {
        if (!fs.existsSync(quarantineDir)) fs.mkdirSync(quarantineDir, { recursive: true });
        const safePrefix = `${String(currentChatStem || 'chat').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32)}_${String(key).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32)}`;
        const digest = (typeof crypto.hash === 'function'
            ? crypto.hash('sha1', serializedJson, 'hex')
            : crypto.createHash('sha1').update(serializedJson, 'utf8').digest('hex')).slice(0, 10);
        const dest = path.join(quarantineDir, `${safePrefix}_${digest}.json`);
        if (fs.existsSync(dest)) return;
        const tmp = `${dest}.tmp.${process.pid}`;
        fs.writeFileSync(tmp, serializedJson, 'utf8');
        fs.renameSync(tmp, dest);
    } catch {}
}

/**
 * @param {any} headerObj
 * @param {string} currentChatStem
 * @param {{ quarantineDir?: string | null, forceEnable?: boolean }} [options]
 * @returns {{ strippedKeys: string[], strippedBytes: number }}
 */
export function sanitizeChatHeaderVariables(headerObj, currentChatStem, { quarantineDir = null, forceEnable = false } = {}) {
    if (!forceEnable && process.env.ST_V9_ENABLE_VAR_FIREWALL !== '1') {
        return { strippedKeys: [], strippedBytes: 0 };
    }
    if (process.env.ST_V9_DISABLE_VAR_FIREWALL === '1') {
        return { strippedKeys: [], strippedBytes: 0 };
    }
    const vars = headerObj?.chat_metadata?.variables;
    if (!vars || typeof vars !== 'object' || Array.isArray(vars)) {
        return { strippedKeys: [], strippedBytes: 0 };
    }

    /** @type {string[]} */
    const strippedKeys = [];
    let strippedBytes = 0;

    for (const [k, v] of Object.entries(vars)) {
        if (!isForeignChatVarKey(k, v, currentChatStem)) continue;
        let jsonStr = '';
        try {
            jsonStr = JSON.stringify(v);
        } catch {}
        const bytes = jsonStr ? Buffer.byteLength(jsonStr, 'utf8') : 0;
        if (quarantineDir && jsonStr) {
            writeQuarantineCopyOnce(quarantineDir, currentChatStem, k, jsonStr);
        }
        delete vars[k];
        strippedKeys.push(k);
        strippedBytes += bytes;
    }

    return { strippedKeys, strippedBytes };
}

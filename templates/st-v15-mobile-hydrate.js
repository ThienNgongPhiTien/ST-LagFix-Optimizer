// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import crypto from 'node:crypto';
import fs from 'node:fs';
import readline from 'node:readline';

export const MOBILE_HYDRATE_HEADER = 'x-st-mobile-hydrate';
export const MOBILE_REF_KEY = '__st_m_ref';
export const MOBILE_STR_REF_PREFIX = '__ST_M_REF_V1__:';

export const DEFAULT_HEADER_META_THRESHOLD_BYTES = 256 * 1024;
export const DEFAULT_OLD_MSG_FIELD_THRESHOLD_BYTES = 64 * 1024;
export const DEFAULT_KEEP_RECENT_MSGS = 15;
export const DEFAULT_DISABLED_SCRIPT_THRESHOLD_BYTES = 16 * 1024;
export const DEFAULT_DISABLED_EXT_THRESHOLD_BYTES = 256 * 1024;

export const CORE_CHAT_META_KEYS = new Set([
    'integrity',
    'tainted',
    'note_prompt',
    'timedWorldInfo',
    'chat_id_hash',
    'extensions',
    'variables',
]);

export const CORE_MSG_KEYS = new Set([
    'name',
    'is_user',
    'is_system',
    'send_date',
    'force_avatar',
    'swipe_id',
    'mes',
    'gen_started',
    'gen_finished',
]);

export const PROTECTED_SETTINGS_EXT_KEYS = new Set([
    'tavern_helper',
    'regex',
    'variables',
    'disabledExtensions',
    'disabled_extensions',
    'memory',
    'st-speedboost',
    'quickReply',
    'quick_reply',
    'character_allowed_regex',
]);

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MOBILE_STR_REF_RE = /^__ST_M_REF_V1__:([0-9a-f]{64}):(\d+)$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const MAX_REF_SCAN_DEPTH = 64;

export class MobileRehydrateError extends Error {
    /**
     * @param {string} message
     */
    constructor(message) {
        super(message);
        this.name = 'MobileRehydrateError';
        this.statusCode = 409;
        this.code = 'MOBILE_REHYDRATE_CONFLICT';
    }
}

/**
 * @param {any} val
 * @returns {boolean}
 */
function isPlainObject(val) {
    if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
    const proto = Object.getPrototypeOf(val);
    return proto === Object.prototype || proto === null;
}

/**
 * @param {any} obj
 * @param {string} key
 * @returns {boolean}
 */
function hasOwn(obj, key) {
    return Boolean(obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key));
}

/**
 * @param {string} str
 * @returns {string}
 */
function stripBomStr(str) {
    return str.charCodeAt(0) === 0xFEFF ? str.slice(1) : str;
}

/**
 * @param {any} req
 * @returns {boolean}
 */
export function isMobileHydrateRequest(req) {
    return String(req?.headers?.[MOBILE_HYDRATE_HEADER] || '').trim() === '1';
}

/**
 * @param {string} str
 * @returns {string}
 */
export function sha256Utf8(str) {
    const text = typeof str === 'string' ? str : String(str ?? '');
    return typeof crypto.hash === 'function'
        ? crypto.hash('sha256', text, 'hex')
        : crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * @param {any} val
 * @returns {string}
 */
export function sha256JsonValue(val) {
    const serialized = JSON.stringify(val);
    return sha256Utf8(serialized === undefined ? 'undefined' : serialized);
}

/**
 * @param {any} val
 * @returns {boolean}
 */
export function isMobileRefObj(val) {
    return isPlainObject(val)
        && val[MOBILE_REF_KEY] === 'v1'
        && typeof val.kind === 'string'
        && typeof val.sha256 === 'string'
        && SHA256_HEX_RE.test(val.sha256);
}

/**
 * @param {any} val
 * @returns {{ sha256: string, bytes: number } | null}
 */
export function parseMobileStrRef(val) {
    if (typeof val !== 'string' || !val.startsWith(MOBILE_STR_REF_PREFIX)) return null;
    const match = MOBILE_STR_REF_RE.exec(val);
    if (!match) return null;
    return { sha256: match[1], bytes: Number(match[2]) };
}

/**
 * @param {any} input
 * @returns {boolean}
 */
export function hasAnyMobileRefFast(input) {
    if (typeof input === 'string') {
        return input.includes(MOBILE_REF_KEY) || input.includes(MOBILE_STR_REF_PREFIX);
    }
    if (!input || typeof input !== 'object') return false;

    const seen = new WeakSet();
    /** @type {Array<{ node: any, depth: number }>} */
    const stack = [{ node: input, depth: 0 }];

    while (stack.length > 0) {
        const cur = stack.pop();
        if (!cur) continue;
        const { node, depth } = cur;
        if (!node || typeof node !== 'object') continue;
        if (seen.has(node)) continue;
        seen.add(node);

        if (Array.isArray(node)) {
            if (depth >= MAX_REF_SCAN_DEPTH) return true;
            for (let i = 0; i < node.length; i++) {
                const item = node[i];
                if (typeof item === 'string') {
                    if (item.includes(MOBILE_STR_REF_PREFIX)) return true;
                } else if (item && typeof item === 'object') {
                    stack.push({ node: item, depth: depth + 1 });
                }
            }
            continue;
        }

        if (hasOwn(node, MOBILE_REF_KEY) || isMobileRefObj(node)) {
            return true;
        }
        if (depth >= MAX_REF_SCAN_DEPTH) return true;

        const vals = Object.values(node);
        for (let i = 0; i < vals.length; i++) {
            const v = vals[i];
            if (typeof v === 'string') {
                if (v.includes(MOBILE_STR_REF_PREFIX)) return true;
            } else if (v && typeof v === 'object') {
                stack.push({ node: v, depth: depth + 1 });
            }
        }
    }
    return false;
}

/**
 * @param {any} headerObj
 * @param {{ headerThresholdBytes?: number }} [opts]
 * @returns {{ obj: any, dehydratedCount: number, savedBytes: number }}
 */
export function dehydrateChatHeaderForMobile(headerObj, opts = {}) {
    if (!isPlainObject(headerObj) || !isPlainObject(headerObj.chat_metadata)) {
        return { obj: headerObj, dehydratedCount: 0, savedBytes: 0 };
    }
    const threshold = Number.isFinite(Number(opts.headerThresholdBytes))
        ? Math.max(1024, Number(opts.headerThresholdBytes))
        : DEFAULT_HEADER_META_THRESHOLD_BYTES;

    const meta = headerObj.chat_metadata;
    let nextMeta = null;
    let nextVars = null;
    let dehydratedCount = 0;
    let savedBytes = 0;

    for (const [k, v] of Object.entries(meta)) {
        if (CORE_CHAT_META_KEYS.has(k) || v === undefined || isMobileRefObj(v)) continue;
        const serialized = JSON.stringify(v);
        if (serialized === undefined) continue;
        const bytes = Buffer.byteLength(serialized, 'utf8');
        if (bytes >= threshold) {
            if (!nextMeta) nextMeta = { ...meta };
            const ref = {
                [MOBILE_REF_KEY]: 'v1',
                kind: 'hdr_meta',
                key: k,
                sha256: sha256Utf8(serialized),
                bytes,
            };
            nextMeta[k] = ref;
            dehydratedCount++;
            savedBytes += Math.max(0, bytes - Buffer.byteLength(JSON.stringify(ref), 'utf8'));
        }
    }

    if (isPlainObject(meta.variables)) {
        const vars = meta.variables;
        for (const [vk, vv] of Object.entries(vars)) {
            if (vk === 'stat_data' || vv === undefined || isMobileRefObj(vv)) continue;
            const serialized = JSON.stringify(vv);
            if (serialized === undefined) continue;
            const bytes = Buffer.byteLength(serialized, 'utf8');
            if (bytes >= threshold) {
                if (!nextVars) nextVars = { ...vars };
                const ref = {
                    [MOBILE_REF_KEY]: 'v1',
                    kind: 'hdr_var',
                    key: vk,
                    sha256: sha256Utf8(serialized),
                    bytes,
                };
                nextVars[vk] = ref;
                dehydratedCount++;
                savedBytes += Math.max(0, bytes - Buffer.byteLength(JSON.stringify(ref), 'utf8'));
            }
        }
    }

    if (dehydratedCount === 0) {
        return { obj: headerObj, dehydratedCount: 0, savedBytes: 0 };
    }
    const finalMeta = nextMeta || { ...meta };
    if (nextVars) finalMeta.variables = nextVars;
    return {
        obj: { ...headerObj, chat_metadata: finalMeta },
        dehydratedCount,
        savedBytes,
    };
}

/**
 * @param {any} msgObj
 * @param {number} msgIdx
 * @param {{ oldMsgThresholdBytes?: number }} [opts]
 * @returns {{ obj: any, dehydratedCount: number, savedBytes: number }}
 */
export function dehydrateOldChatMessageForMobile(msgObj, msgIdx, opts = {}) {
    if (!isPlainObject(msgObj)) {
        return { obj: msgObj, dehydratedCount: 0, savedBytes: 0 };
    }
    const threshold = Number.isFinite(Number(opts.oldMsgThresholdBytes))
        ? Math.max(1024, Number(opts.oldMsgThresholdBytes))
        : DEFAULT_OLD_MSG_FIELD_THRESHOLD_BYTES;

    let nextMsg = null;
    let dehydratedCount = 0;
    let savedBytes = 0;

    for (const [field, val] of Object.entries(msgObj)) {
        if (CORE_MSG_KEYS.has(field) || val === undefined || isMobileRefObj(val)) continue;
        const serialized = JSON.stringify(val);
        if (serialized === undefined) continue;
        const bytes = Buffer.byteLength(serialized, 'utf8');
        if (bytes >= threshold) {
            if (!nextMsg) nextMsg = { ...msgObj };
            const ref = {
                [MOBILE_REF_KEY]: 'v1',
                kind: 'msg_field',
                idx: msgIdx,
                field,
                sha256: sha256Utf8(serialized),
                bytes,
            };
            nextMsg[field] = ref;
            dehydratedCount++;
            savedBytes += Math.max(0, bytes - Buffer.byteLength(JSON.stringify(ref), 'utf8'));
        }
    }

    if (dehydratedCount === 0) {
        return { obj: msgObj, dehydratedCount: 0, savedBytes: 0 };
    }
    return { obj: nextMsg, dehydratedCount, savedBytes };
}

/**
 * @param {Buffer} fullJsonBuf
 * @param {{ headerThresholdBytes?: number, oldMsgThresholdBytes?: number, keepRecent?: number }} [opts]
 * @returns {{ buf: Buffer, dehydratedCount: number, savedBytes: number }}
 */
export function dehydrateChatJsonBufferForMobile(fullJsonBuf, opts = {}) {
    if (!Buffer.isBuffer(fullJsonBuf) || fullJsonBuf.length <= 2) {
        return { buf: fullJsonBuf, dehydratedCount: 0, savedBytes: 0 };
    }
    let arr;
    try {
        arr = JSON.parse(stripBomStr(fullJsonBuf.toString('utf8')));
    } catch {
        return { buf: fullJsonBuf, dehydratedCount: 0, savedBytes: 0 };
    }
    if (!Array.isArray(arr) || arr.length === 0) {
        return { buf: fullJsonBuf, dehydratedCount: 0, savedBytes: 0 };
    }

    const keepRecent = Number.isInteger(opts.keepRecent) && Number(opts.keepRecent) >= 0
        ? Number(opts.keepRecent)
        : DEFAULT_KEEP_RECENT_MSGS;

    let nextArr = null;
    let totalDehydrated = 0;
    let totalSaved = 0;

    const hdrRes = dehydrateChatHeaderForMobile(arr[0], opts);
    if (hdrRes.dehydratedCount > 0) {
        nextArr = arr.slice();
        nextArr[0] = hdrRes.obj;
        totalDehydrated += hdrRes.dehydratedCount;
        totalSaved += hdrRes.savedBytes;
    }

    const totalMsgs = Math.max(0, arr.length - 1);
    const msgCutoff = totalMsgs - keepRecent;
    for (let msgIdx = 0; msgIdx < msgCutoff; msgIdx++) {
        const arrIdx = msgIdx + 1;
        const msgRes = dehydrateOldChatMessageForMobile(arr[arrIdx], msgIdx, opts);
        if (msgRes.dehydratedCount > 0) {
            if (!nextArr) nextArr = arr.slice();
            nextArr[arrIdx] = msgRes.obj;
            totalDehydrated += msgRes.dehydratedCount;
            totalSaved += msgRes.savedBytes;
        }
    }

    if (totalDehydrated === 0 || !nextArr) {
        return { buf: fullJsonBuf, dehydratedCount: 0, savedBytes: 0 };
    }
    return {
        buf: Buffer.from(JSON.stringify(nextArr), 'utf8'),
        dehydratedCount: totalDehydrated,
        savedBytes: totalSaved,
    };
}

/**
 * @param {any} headerObj
 * @param {any} diskHeaderObj
 * @returns {{ obj: any, rehydratedCount: number }}
 */
function rehydrateChatHeaderObj(headerObj, diskHeaderObj) {
    if (!isPlainObject(headerObj)) {
        throw new MobileRehydrateError('Invalid chat header object for mobile rehydration');
    }
    if (!isPlainObject(diskHeaderObj) || !isPlainObject(diskHeaderObj.chat_metadata)) {
        throw new MobileRehydrateError('Missing disk chat header metadata for mobile rehydration');
    }
    if (!isPlainObject(headerObj.chat_metadata)) {
        throw new MobileRehydrateError('Missing incoming chat_metadata for mobile rehydration');
    }

    const meta = headerObj.chat_metadata;
    const diskMeta = diskHeaderObj.chat_metadata;
    let nextMeta = null;
    let nextVars = null;
    let rehydratedCount = 0;

    for (const [k, v] of Object.entries(meta)) {
        if (!isMobileRefObj(v)) {
            if (isPlainObject(v) && hasOwn(v, MOBILE_REF_KEY)) {
                throw new MobileRehydrateError(`Malformed mobile reference at chat_metadata.${k}`);
            }
            continue;
        }
        if (FORBIDDEN_KEYS.has(k) || v.kind !== 'hdr_meta' || v.key !== k) {
            throw new MobileRehydrateError(`Mismatched hdr_meta reference for key "${k}"`);
        }
        if (!hasOwn(diskMeta, k) || diskMeta[k] === undefined) {
            throw new MobileRehydrateError(`Missing disk target for chat_metadata.${k}`);
        }
        const diskVal = diskMeta[k];
        if (sha256JsonValue(diskVal) !== v.sha256) {
            throw new MobileRehydrateError(`SHA-256 mismatch rehydrating chat_metadata.${k}`);
        }
        if (!nextMeta) nextMeta = { ...meta };
        nextMeta[k] = structuredClone(diskVal);
        rehydratedCount++;
    }

    if (isPlainObject(meta.variables)) {
        const vars = meta.variables;
        const diskVars = isPlainObject(diskMeta.variables) ? diskMeta.variables : null;
        for (const [vk, vv] of Object.entries(vars)) {
            if (!isMobileRefObj(vv)) {
                if (isPlainObject(vv) && hasOwn(vv, MOBILE_REF_KEY)) {
                    throw new MobileRehydrateError(`Malformed mobile reference at chat_metadata.variables.${vk}`);
                }
                continue;
            }
            if (FORBIDDEN_KEYS.has(vk) || vv.kind !== 'hdr_var' || vv.key !== vk) {
                throw new MobileRehydrateError(`Mismatched hdr_var reference for key "${vk}"`);
            }
            if (!diskVars || !hasOwn(diskVars, vk) || diskVars[vk] === undefined) {
                throw new MobileRehydrateError(`Missing disk target for chat_metadata.variables.${vk}`);
            }
            const diskVal = diskVars[vk];
            if (sha256JsonValue(diskVal) !== vv.sha256) {
                throw new MobileRehydrateError(`SHA-256 mismatch rehydrating chat_metadata.variables.${vk}`);
            }
            if (!nextVars) nextVars = { ...vars };
            nextVars[vk] = structuredClone(diskVal);
            rehydratedCount++;
        }
    }

    let outHeader = headerObj;
    if (nextMeta || nextVars) {
        const finalMeta = nextMeta || { ...meta };
        if (nextVars) finalMeta.variables = nextVars;
        outHeader = { ...headerObj, chat_metadata: finalMeta };
    }
    if (hasAnyMobileRefFast(outHeader)) {
        throw new MobileRehydrateError('Unresolved mobile reference remains in chat header');
    }
    return { obj: outHeader, rehydratedCount };
}

/**
 * @param {any} msgObj
 * @param {number} lineIdx
 * @param {(idx: number) => any} getDiskLineObj
 * @param {boolean} allowRefIdxFallback
 * @returns {{ obj: any, rehydratedCount: number }}
 */
function rehydrateChatMessageObj(msgObj, lineIdx, getDiskLineObj, allowRefIdxFallback) {
    if (!isPlainObject(msgObj)) {
        return { obj: msgObj, rehydratedCount: 0 };
    }
    let nextMsg = null;
    let rehydratedCount = 0;

    for (const [field, val] of Object.entries(msgObj)) {
        if (!isMobileRefObj(val)) {
            if (isPlainObject(val) && hasOwn(val, MOBILE_REF_KEY)) {
                throw new MobileRehydrateError(`Malformed mobile reference at message[${lineIdx}].${field}`);
            }
            continue;
        }
        if (FORBIDDEN_KEYS.has(field) || val.kind !== 'msg_field' || val.field !== field) {
            throw new MobileRehydrateError(`Mismatched msg_field reference at message[${lineIdx}].${field}`);
        }

        let matchedVal;
        let matched = false;
        const primaryDisk = getDiskLineObj(lineIdx);
        if (isPlainObject(primaryDisk) && hasOwn(primaryDisk, field) && primaryDisk[field] !== undefined) {
            if (sha256JsonValue(primaryDisk[field]) === val.sha256) {
                matchedVal = primaryDisk[field];
                matched = true;
            }
        }

        if (!matched && allowRefIdxFallback && Number.isInteger(val.idx) && val.idx >= 0) {
            const fallbackIdx = val.idx + 1;
            if (fallbackIdx !== lineIdx) {
                const fallbackDisk = getDiskLineObj(fallbackIdx);
                if (isPlainObject(fallbackDisk) && hasOwn(fallbackDisk, field) && fallbackDisk[field] !== undefined) {
                    if (sha256JsonValue(fallbackDisk[field]) === val.sha256) {
                        matchedVal = fallbackDisk[field];
                        matched = true;
                    }
                }
            }
        }

        if (!matched) {
            throw new MobileRehydrateError(`Missing or SHA-256 mismatched disk field for message[${lineIdx}].${field}`);
        }
        if (!nextMsg) nextMsg = { ...msgObj };
        nextMsg[field] = structuredClone(matchedVal);
        rehydratedCount++;
    }

    const outMsg = nextMsg || msgObj;
    if (hasAnyMobileRefFast(outMsg)) {
        throw new MobileRehydrateError(`Unresolved mobile reference remains in message[${lineIdx}]`);
    }
    return { obj: outMsg, rehydratedCount };
}

/**
 * @param {string} diskFilePath
 * @returns {string[]}
 */
function readDiskJsonlRawLinesSync(diskFilePath) {
    if (!diskFilePath) {
        throw new MobileRehydrateError('Missing disk chat path for mobile rehydration');
    }
    let raw;
    try {
        raw = fs.readFileSync(diskFilePath, 'utf8');
    } catch {
        throw new MobileRehydrateError('Missing or unreadable disk chat file for mobile rehydration');
    }
    const rawLines = raw.split('\n');
    const lines = [];
    for (let i = 0; i < rawLines.length; i++) {
        const tr = stripBomStr(rawLines[i]).trim();
        if (tr) lines.push(tr);
    }
    if (lines.length === 0) {
        throw new MobileRehydrateError('Empty disk chat file cannot rehydrate mobile references');
    }
    return lines;
}

/**
 * @param {string} diskFilePath
 * @returns {Promise<string[]>}
 */
async function readDiskJsonlRawLinesAsync(diskFilePath) {
    if (!diskFilePath) {
        throw new MobileRehydrateError('Missing disk chat path for mobile rehydration');
    }
    try {
        const st = await fs.promises.stat(diskFilePath);
        if (!st.isFile() || st.size <= 0) {
            throw new MobileRehydrateError('Missing or empty disk chat file for mobile rehydration');
        }
    } catch (err) {
        if (err instanceof MobileRehydrateError) throw err;
        throw new MobileRehydrateError('Missing or unreadable disk chat file for mobile rehydration');
    }

    const lines = [];
    const rs = fs.createReadStream(diskFilePath, { encoding: 'utf8', highWaterMark: 1024 * 1024 });
    const rl = readline.createInterface({ input: rs, crlfDelay: Infinity });
    try {
        for await (const line of rl) {
            const tr = stripBomStr(line).trim();
            if (tr) lines.push(tr);
        }
    } catch {
        throw new MobileRehydrateError('Failed reading disk chat file for mobile rehydration');
    } finally {
        try { rl.close(); } catch {}
        try { rs.destroy(); } catch {}
    }
    if (lines.length === 0) {
        throw new MobileRehydrateError('Empty disk chat file cannot rehydrate mobile references');
    }
    return lines;
}

/**
 * @param {string[]} rawLines
 * @returns {(idx: number) => any}
 */
function createDiskLineParser(rawLines) {
    const parsedCache = new Map();
    return (idx) => {
        if (!Number.isInteger(idx) || idx < 0 || idx >= rawLines.length) return null;
        if (parsedCache.has(idx)) return parsedCache.get(idx);
        let obj;
        try {
            obj = JSON.parse(rawLines[idx]);
        } catch {
            throw new MobileRehydrateError(`Corrupt JSON on disk chat line ${idx}`);
        }
        parsedCache.set(idx, obj);
        return obj;
    };
}

/**
 * @param {any[]} chatData
 * @param {string} diskFilePath
 * @returns {{ chatData: any[], rehydratedCount: number }}
 */
export function rehydrateChatArrayFromDisk(chatData, diskFilePath) {
    if (!Array.isArray(chatData) || !hasAnyMobileRefFast(chatData)) {
        return { chatData, rehydratedCount: 0 };
    }
    if (chatData.length === 0) {
        throw new MobileRehydrateError('Empty chatData cannot rehydrate mobile references');
    }

    const rawLines = readDiskJsonlRawLinesSync(diskFilePath);
    const getDiskLineObj = createDiskLineParser(rawLines);

    const out = chatData.slice();
    let rehydratedCount = 0;

    if (hasAnyMobileRefFast(out[0])) {
        const hdrRes = rehydrateChatHeaderObj(out[0], getDiskLineObj(0));
        out[0] = hdrRes.obj;
        rehydratedCount += hdrRes.rehydratedCount;
    }

    for (let i = 1; i < out.length; i++) {
        if (!hasAnyMobileRefFast(out[i])) continue;
        const msgRes = rehydrateChatMessageObj(out[i], i, getDiskLineObj, true);
        out[i] = msgRes.obj;
        rehydratedCount += msgRes.rehydratedCount;
    }

    if (hasAnyMobileRefFast(out)) {
        throw new MobileRehydrateError('Unresolved mobile reference remains in chat payload');
    }
    return { chatData: out, rehydratedCount };
}

/**
 * @param {any} fh
 * @param {Buffer[]} chunks
 */
async function flushWriteChunks(fh, chunks) {
    if (!fh || chunks.length === 0) return;
    const buf = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
    chunks.length = 0;
    let offset = 0;
    while (offset < buf.length) {
        const { bytesWritten } = await fh.write(buf, offset, buf.length - offset);
        if (bytesWritten <= 0) {
            throw new Error('Short write while rehydrating JSONL file');
        }
        offset += bytesWritten;
    }
}

/**
 * @param {string} tmpFilePath
 * @param {string} diskFilePath
 * @param {string} outFilePath
 * @returns {Promise<{ writtenBytes: number, rehydratedCount: number, savedHeaderObj: any, savedHeaderRawBytes: number }>}
 */
export async function rehydrateJsonlFileFromDisk(tmpFilePath, diskFilePath, outFilePath) {
    const diskRawLines = await readDiskJsonlRawLinesAsync(diskFilePath);
    const getDiskLineObj = createDiskLineParser(diskRawLines);

    const outFh = await fs.promises.open(outFilePath, 'w');
    /** @type {ReturnType<typeof fs.createReadStream> | null} */
    let rs = null;
    /** @type {ReturnType<typeof readline.createInterface> | null} */
    let rl = null;

    let lineIdx = 0;
    let writtenBytes = 0;
    let rehydratedCount = 0;
    let savedHeaderObj = null;
    let savedHeaderRawBytes = 0;
    let completed = false;
    let outClosed = false;
    /** @type {Buffer[]} */
    const writeChunks = [];
    let pendingBytes = 0;

    try {
        rs = fs.createReadStream(tmpFilePath, { encoding: 'utf8', highWaterMark: 1024 * 1024 });
        rl = readline.createInterface({ input: rs, crlfDelay: Infinity });
        for await (const line of rl) {
            const tr = stripBomStr(line).trim();
            if (!tr) continue;

            let obj;
            try {
                obj = JSON.parse(tr);
            } catch {
                throw new MobileRehydrateError(`Invalid JSON line ${lineIdx} in streamed save`);
            }
            if (!isPlainObject(obj)) {
                throw new MobileRehydrateError(`Invalid JSON object at line ${lineIdx} in streamed save`);
            }

            let outLine = tr;
            if (hasAnyMobileRefFast(obj)) {
                if (lineIdx === 0) {
                    const hdrRes = rehydrateChatHeaderObj(obj, getDiskLineObj(0));
                    obj = hdrRes.obj;
                    rehydratedCount += hdrRes.rehydratedCount;
                } else {
                    const msgRes = rehydrateChatMessageObj(obj, lineIdx, getDiskLineObj, true);
                    obj = msgRes.obj;
                    rehydratedCount += msgRes.rehydratedCount;
                }
                if (hasAnyMobileRefFast(obj)) {
                    throw new MobileRehydrateError(`Unresolved mobile reference remains at line ${lineIdx}`);
                }
                outLine = JSON.stringify(obj);
            }

            if (lineIdx === 0) {
                savedHeaderObj = obj;
                savedHeaderRawBytes = Buffer.byteLength(outLine, 'utf8');
            }

            const chunkBuf = Buffer.from((lineIdx === 0 ? '' : '\n') + outLine, 'utf8');
            writtenBytes += chunkBuf.length;
            writeChunks.push(chunkBuf);
            pendingBytes += chunkBuf.length;
            if (pendingBytes >= 1024 * 1024) {
                await flushWriteChunks(outFh, writeChunks);
                pendingBytes = 0;
            }
            lineIdx++;
        }

        if (lineIdx === 0) {
            throw new MobileRehydrateError('Empty streamed chat cannot rehydrate mobile references');
        }

        await flushWriteChunks(outFh, writeChunks);
        await outFh.sync();
        await outFh.close();
        outClosed = true;
        completed = true;
        return { writtenBytes, rehydratedCount, savedHeaderObj, savedHeaderRawBytes };
    } finally {
        try { if (rl) rl.close(); } catch {}
        try { if (rs) rs.destroy(); } catch {}
        if (!outClosed) {
            try { await outFh.close(); } catch {}
        }
        if (!completed) {
            try {
                if (outFilePath && fs.existsSync(outFilePath)) await fs.promises.unlink(outFilePath);
            } catch {}
        }
    }
}

/**
 * @param {string[]} validLines
 * @param {number} fromLine
 * @param {string} diskFilePath
 * @returns {Promise<{ lines: string[], rehydratedCount: number }>}
 */
export async function rehydrateDeltaTailLinesFromDisk(validLines, fromLine, diskFilePath) {
    if (!Array.isArray(validLines) || !validLines.some((ln) => hasAnyMobileRefFast(ln))) {
        return { lines: validLines, rehydratedCount: 0 };
    }
    if (!Number.isInteger(fromLine) || fromLine < 1) {
        throw new MobileRehydrateError('Delta replace_tail cannot rehydrate line 0 or invalid fromLine');
    }

    const diskRawLines = await readDiskJsonlRawLinesAsync(diskFilePath);
    const getDiskLineObj = createDiskLineParser(diskRawLines);

    const outLines = validLines.slice();
    let rehydratedCount = 0;

    for (let i = 0; i < outLines.length; i++) {
        const rawLine = outLines[i];
        if (!hasAnyMobileRefFast(rawLine)) continue;

        let obj;
        try {
            obj = JSON.parse(rawLine);
        } catch {
            throw new MobileRehydrateError(`Invalid JSON in delta tail line ${i}`);
        }
        if (!isPlainObject(obj)) {
            throw new MobileRehydrateError(`Delta tail line ${i} must be a JSON object`);
        }

        if (hasAnyMobileRefFast(obj)) {
            const diskIdx = fromLine + i;
            if (diskIdx >= diskRawLines.length) {
                throw new MobileRehydrateError(`Missing disk line ${diskIdx} for delta tail rehydration`);
            }
            const msgRes = rehydrateChatMessageObj(obj, diskIdx, getDiskLineObj, false);
            if (hasAnyMobileRefFast(msgRes.obj)) {
                throw new MobileRehydrateError(`Unresolved mobile reference remains in delta tail line ${i}`);
            }
            rehydratedCount += msgRes.rehydratedCount;
            outLines[i] = JSON.stringify(msgRes.obj);
        }
    }

    return { lines: outLines, rehydratedCount };
}

/**
 * @param {Set<string>} set
 * @param {string} rawName
 */
function addNormalizedExtSlug(set, rawName) {
    if (typeof rawName !== 'string') return;
    const lower = rawName.trim().toLowerCase();
    if (!lower) return;
    set.add(lower);
    const stripped = lower.replace(/^third-party\//, '');
    set.add(stripped);
    set.add(stripped.replace(/-/g, '_'));
    set.add(stripped.replace(/_/g, '-'));
    set.add(stripped.replace(/[-_]/g, ''));
}

/**
 * @param {Record<string, any>} extSettings
 * @returns {Set<string>}
 */
function buildDisabledExtSlugSet(extSettings) {
    const disabled = new Set();
    for (const listKey of ['disabledExtensions', 'disabled_extensions']) {
        const list = extSettings[listKey];
        if (!Array.isArray(list)) continue;
        for (let i = 0; i < list.length; i++) {
            addNormalizedExtSlug(disabled, list[i]);
        }
    }
    return disabled;
}

/**
 * @param {string} key
 * @param {Set<string>} disabledSlugs
 * @returns {boolean}
 */
function isDisabledExtKey(key, disabledSlugs) {
    if (disabledSlugs.size === 0 || typeof key !== 'string') return false;
    const lower = key.trim().toLowerCase();
    if (!lower) return false;
    const stripped = lower.replace(/^third-party\//, '');
    return disabledSlugs.has(lower)
        || disabledSlugs.has(stripped)
        || disabledSlugs.has(stripped.replace(/-/g, '_'))
        || disabledSlugs.has(stripped.replace(/_/g, '-'))
        || disabledSlugs.has(stripped.replace(/[-_]/g, ''));
}

/**
 * @param {any} settingsObj
 * @param {{ disabledScriptThresholdBytes?: number, disabledExtThresholdBytes?: number }} [opts]
 * @returns {{ obj: any, dehydratedCount: number, savedBytes: number }}
 */
export function dehydrateSettingsForMobile(settingsObj, opts = {}) {
    if (!isPlainObject(settingsObj) || !isPlainObject(settingsObj.extension_settings)) {
        return { obj: settingsObj, dehydratedCount: 0, savedBytes: 0 };
    }

    const scriptThreshold = Number.isFinite(Number(opts.disabledScriptThresholdBytes))
        ? Math.max(512, Number(opts.disabledScriptThresholdBytes))
        : DEFAULT_DISABLED_SCRIPT_THRESHOLD_BYTES;
    const extThreshold = Number.isFinite(Number(opts.disabledExtThresholdBytes))
        ? Math.max(1024, Number(opts.disabledExtThresholdBytes))
        : DEFAULT_DISABLED_EXT_THRESHOLD_BYTES;

    const extSettings = settingsObj.extension_settings;
    const disabledSlugs = buildDisabledExtSlugSet(extSettings);

    let nextExt = null;
    let dehydratedCount = 0;
    let savedBytes = 0;

    const th = extSettings.tavern_helper;
    const scripts = isPlainObject(th) && isPlainObject(th.script) && Array.isArray(th.script.scripts)
        ? th.script.scripts
        : null;
    if (scripts) {
        let nextScripts = null;
        for (let i = 0; i < scripts.length; i++) {
            const s = scripts[i];
            if (!isPlainObject(s) || s.enabled !== false || typeof s.content !== 'string') continue;
            if (parseMobileStrRef(s.content)) continue;
            const bytes = Buffer.byteLength(s.content, 'utf8');
            if (bytes >= scriptThreshold) {
                if (!nextScripts) nextScripts = scripts.slice();
                const refStr = `${MOBILE_STR_REF_PREFIX}${sha256Utf8(s.content)}:${bytes}`;
                nextScripts[i] = { ...s, content: refStr };
                dehydratedCount++;
                savedBytes += Math.max(0, bytes - Buffer.byteLength(refStr, 'utf8'));
            }
        }
        if (nextScripts) {
            nextExt = { ...extSettings };
            nextExt.tavern_helper = {
                ...th,
                script: {
                    ...th.script,
                    scripts: nextScripts,
                },
            };
        }
    }

    for (const [key, val] of Object.entries(extSettings)) {
        if (PROTECTED_SETTINGS_EXT_KEYS.has(key) || val === undefined || isMobileRefObj(val)) continue;
        if (!isDisabledExtKey(key, disabledSlugs)) continue;
        const serialized = JSON.stringify(val);
        if (serialized === undefined) continue;
        const bytes = Buffer.byteLength(serialized, 'utf8');
        if (bytes >= extThreshold) {
            if (!nextExt) nextExt = { ...extSettings };
            const ref = {
                [MOBILE_REF_KEY]: 'v1',
                kind: 'set_ext',
                key,
                sha256: sha256Utf8(serialized),
                bytes,
            };
            nextExt[key] = ref;
            dehydratedCount++;
            savedBytes += Math.max(0, bytes - Buffer.byteLength(JSON.stringify(ref), 'utf8'));
        }
    }

    if (dehydratedCount === 0 || !nextExt) {
        return { obj: settingsObj, dehydratedCount: 0, savedBytes: 0 };
    }
    return {
        obj: { ...settingsObj, extension_settings: nextExt },
        dehydratedCount,
        savedBytes,
    };
}

/**
 * @param {any[]} diskScripts
 * @returns {{ byId: Map<string, any>, byName: Map<string, any> }}
 */
function buildDiskScriptIndex(diskScripts) {
    const byId = new Map();
    const byName = new Map();
    for (let i = 0; i < diskScripts.length; i++) {
        const s = diskScripts[i];
        if (!isPlainObject(s)) continue;
        if (typeof s.id === 'string' && s.id && !byId.has(s.id)) {
            byId.set(s.id, s);
        }
        if (typeof s.name === 'string' && s.name && !byName.has(s.name)) {
            byName.set(s.name, s);
        }
    }
    return { byId, byName };
}

/**
 * @param {any} script
 * @param {number} idx
 * @param {any[] | null} diskScripts
 * @param {{ byId: Map<string, any>, byName: Map<string, any> } | null} diskIdx
 * @returns {{ script: any, rehydrated: boolean }}
 */
function rehydrateSingleThScript(script, idx, diskScripts, diskIdx) {
    if (!isPlainObject(script) || typeof script.content !== 'string') {
        return { script, rehydrated: false };
    }
    const parsed = parseMobileStrRef(script.content);
    if (!parsed) return { script, rehydrated: false };

    if (!Array.isArray(diskScripts) || !diskIdx) {
        throw new MobileRehydrateError('Missing disk tavern_helper scripts for mobile rehydration');
    }

    let diskScript = null;
    if (typeof script.id === 'string' && script.id) {
        diskScript = diskIdx.byId.get(script.id) || null;
    } else if (typeof script.name === 'string' && script.name) {
        diskScript = diskIdx.byName.get(script.name) || null;
    } else if (idx >= 0 && idx < diskScripts.length) {
        diskScript = diskScripts[idx] || null;
    }

    if (!diskScript && typeof script.name === 'string' && script.name && !script.id) {
        diskScript = diskIdx.byName.get(script.name) || null;
    }
    if (!diskScript && typeof script.id === 'string' && script.id && !diskIdx.byId.has(script.id)) {
        if (typeof script.name === 'string' && script.name) {
            diskScript = diskIdx.byName.get(script.name) || null;
        }
        if (!diskScript && idx >= 0 && idx < diskScripts.length) {
            diskScript = diskScripts[idx] || null;
        }
    }

    if (!isPlainObject(diskScript) || typeof diskScript.content !== 'string') {
        throw new MobileRehydrateError(`Missing disk script target for "${script.id || script.name || idx}"`);
    }
    if (sha256Utf8(diskScript.content) !== parsed.sha256) {
        throw new MobileRehydrateError(`SHA-256 mismatch rehydrating script "${script.id || script.name || idx}"`);
    }
    return {
        script: { ...script, content: diskScript.content },
        rehydrated: true,
    };
}

/**
 * @param {any[]} scripts
 * @param {any[] | null} diskScripts
 * @returns {{ scripts: any[], rehydratedCount: number }}
 */
function rehydrateThScriptsArray(scripts, diskScripts) {
    const diskIdx = Array.isArray(diskScripts) ? buildDiskScriptIndex(diskScripts) : null;
    let nextScripts = null;
    let rehydratedCount = 0;
    for (let i = 0; i < scripts.length; i++) {
        const res = rehydrateSingleThScript(scripts[i], i, diskScripts, diskIdx);
        if (res.rehydrated) {
            if (!nextScripts) nextScripts = scripts.slice();
            nextScripts[i] = res.script;
            rehydratedCount++;
        }
    }
    return { scripts: nextScripts || scripts, rehydratedCount };
}

/**
 * @param {any} incomingObj
 * @param {any} diskObj
 * @returns {{ obj: any, rehydratedCount: number }}
 */
export function rehydrateSettingsObjectFromDisk(incomingObj, diskObj) {
    if (!hasAnyMobileRefFast(incomingObj)) {
        return { obj: incomingObj, rehydratedCount: 0 };
    }
    if (!isPlainObject(incomingObj) || !isPlainObject(diskObj)) {
        throw new MobileRehydrateError('Missing or invalid settings object for mobile rehydration');
    }

    const ext = incomingObj.extension_settings;
    const diskExt = isPlainObject(diskObj.extension_settings) ? diskObj.extension_settings : null;
    if (!isPlainObject(ext) || !diskExt) {
        throw new MobileRehydrateError('Missing extension_settings for mobile rehydration');
    }

    let nextExt = null;
    let rehydratedCount = 0;

    const th = ext.tavern_helper;
    if (isPlainObject(th) && isPlainObject(th.script) && Array.isArray(th.script.scripts)) {
        const diskScripts = isPlainObject(diskExt.tavern_helper) && isPlainObject(diskExt.tavern_helper.script) && Array.isArray(diskExt.tavern_helper.script.scripts)
            ? diskExt.tavern_helper.script.scripts
            : null;
        const scriptRes = rehydrateThScriptsArray(th.script.scripts, diskScripts);
        if (scriptRes.rehydratedCount > 0) {
            nextExt = { ...ext };
            nextExt.tavern_helper = {
                ...th,
                script: {
                    ...th.script,
                    scripts: scriptRes.scripts,
                },
            };
            rehydratedCount += scriptRes.rehydratedCount;
        }
    }

    for (const [key, val] of Object.entries(ext)) {
        if (!isMobileRefObj(val)) {
            if (isPlainObject(val) && hasOwn(val, MOBILE_REF_KEY)) {
                throw new MobileRehydrateError(`Malformed mobile reference at extension_settings.${key}`);
            }
            continue;
        }
        if (FORBIDDEN_KEYS.has(key) || val.kind !== 'set_ext' || val.key !== key) {
            throw new MobileRehydrateError(`Mismatched set_ext reference for key "${key}"`);
        }
        if (!hasOwn(diskExt, key) || diskExt[key] === undefined) {
            throw new MobileRehydrateError(`Missing disk target for extension_settings.${key}`);
        }
        const diskVal = diskExt[key];
        if (sha256JsonValue(diskVal) !== val.sha256) {
            throw new MobileRehydrateError(`SHA-256 mismatch rehydrating extension_settings.${key}`);
        }
        if (!nextExt) nextExt = { ...ext };
        nextExt[key] = structuredClone(diskVal);
        rehydratedCount++;
    }

    const out = nextExt ? { ...incomingObj, extension_settings: nextExt } : incomingObj;
    if (hasAnyMobileRefFast(out)) {
        throw new MobileRehydrateError('Unresolved mobile reference remains in settings payload');
    }
    return { obj: out, rehydratedCount };
}

/**
 * @param {any} root
 * @param {string[]} segs
 * @returns {any}
 */
function readPlainPath(root, segs) {
    let cur = root;
    for (let i = 0; i < segs.length; i++) {
        const k = String(segs[i]);
        if (!cur || typeof cur !== 'object' || FORBIDDEN_KEYS.has(k) || !hasOwn(cur, k)) {
            return undefined;
        }
        cur = cur[k];
    }
    return cur;
}

/**
 * @param {any} patch
 * @param {any} curDiskObj
 * @returns {{ patch: any, rehydratedCount: number }}
 */
export function rehydrateSettingsDeltaPatch(patch, curDiskObj) {
    if (!hasAnyMobileRefFast(patch)) {
        return { patch, rehydratedCount: 0 };
    }
    if (!isPlainObject(patch) || !isPlainObject(curDiskObj) || !isPlainObject(curDiskObj.extension_settings)) {
        throw new MobileRehydrateError('Missing or invalid settings state for delta patch rehydration');
    }

    const diskExt = curDiskObj.extension_settings;
    const diskScripts = isPlainObject(diskExt.tavern_helper) && isPlainObject(diskExt.tavern_helper.script) && Array.isArray(diskExt.tavern_helper.script.scripts)
        ? diskExt.tavern_helper.script.scripts
        : null;
    const diskIdx = diskScripts ? buildDiskScriptIndex(diskScripts) : null;

    let nextPatch = { ...patch };
    let rehydratedCount = 0;

    if (isPlainObject(patch.extSet)) {
        let nextExtSet = null;
        for (const [key, val] of Object.entries(patch.extSet)) {
            if (FORBIDDEN_KEYS.has(key)) continue;
            if (isMobileRefObj(val)) {
                if (val.kind !== 'set_ext' || val.key !== key) {
                    throw new MobileRehydrateError(`Mismatched set_ext reference in patch.extSet.${key}`);
                }
                if (!hasOwn(diskExt, key) || diskExt[key] === undefined) {
                    throw new MobileRehydrateError(`Missing disk target for patch.extSet.${key}`);
                }
                if (sha256JsonValue(diskExt[key]) !== val.sha256) {
                    throw new MobileRehydrateError(`SHA-256 mismatch in patch.extSet.${key}`);
                }
                if (!nextExtSet) nextExtSet = { ...patch.extSet };
                nextExtSet[key] = structuredClone(diskExt[key]);
                rehydratedCount++;
            } else if (key === 'tavern_helper' && isPlainObject(val) && isPlainObject(val.script) && Array.isArray(val.script.scripts)) {
                const scriptRes = rehydrateThScriptsArray(val.script.scripts, diskScripts);
                if (scriptRes.rehydratedCount > 0) {
                    if (!nextExtSet) nextExtSet = { ...patch.extSet };
                    nextExtSet.tavern_helper = {
                        ...val,
                        script: { ...val.script, scripts: scriptRes.scripts },
                    };
                    rehydratedCount += scriptRes.rehydratedCount;
                }
            }
        }
        if (nextExtSet) nextPatch.extSet = nextExtSet;
    }

    if (Array.isArray(patch.extPathsSet)) {
        let nextPathsSet = null;
        for (let i = 0; i < patch.extPathsSet.length; i++) {
            const pair = patch.extPathsSet[i];
            if (!Array.isArray(pair) || pair.length < 2 || !Array.isArray(pair[0])) continue;
            const segs = pair[0].map((s) => String(s));
            if (segs.some((s) => FORBIDDEN_KEYS.has(s))) continue;
            const val = pair[1];
            if (!hasAnyMobileRefFast(val)) continue;

            let nextVal = val;
            let changed = false;

            if (segs.length === 3 && segs[0] === 'tavern_helper' && segs[1] === 'script' && segs[2] === 'scripts' && Array.isArray(val)) {
                const scriptRes = rehydrateThScriptsArray(val, diskScripts);
                if (scriptRes.rehydratedCount > 0) {
                    nextVal = scriptRes.scripts;
                    rehydratedCount += scriptRes.rehydratedCount;
                    changed = true;
                }
            } else if (segs.length === 2 && segs[0] === 'tavern_helper' && segs[1] === 'script' && isPlainObject(val) && Array.isArray(val.scripts)) {
                const scriptRes = rehydrateThScriptsArray(val.scripts, diskScripts);
                if (scriptRes.rehydratedCount > 0) {
                    nextVal = { ...val, scripts: scriptRes.scripts };
                    rehydratedCount += scriptRes.rehydratedCount;
                    changed = true;
                }
            } else if (segs.length === 4 && segs[0] === 'tavern_helper' && segs[1] === 'script' && segs[2] === 'scripts' && isPlainObject(val)) {
                const idxNum = Number(segs[3]);
                const scriptRes = rehydrateSingleThScript(val, Number.isInteger(idxNum) ? idxNum : -1, diskScripts, diskIdx);
                if (scriptRes.rehydrated) {
                    nextVal = scriptRes.script;
                    rehydratedCount++;
                    changed = true;
                }
            } else if (typeof val === 'string') {
                const parsedStr = parseMobileStrRef(val);
                if (parsedStr) {
                    const diskAt = readPlainPath(diskExt, segs);
                    if (typeof diskAt !== 'string' || sha256Utf8(diskAt) !== parsedStr.sha256) {
                        throw new MobileRehydrateError(`SHA-256 mismatch rehydrating string at ${segs.join('.')}`);
                    }
                    nextVal = diskAt;
                    rehydratedCount++;
                    changed = true;
                }
            } else if (isMobileRefObj(val)) {
                const diskAt = readPlainPath(diskExt, segs);
                if (diskAt === undefined || sha256JsonValue(diskAt) !== val.sha256) {
                    throw new MobileRehydrateError(`SHA-256 mismatch rehydrating object at ${segs.join('.')}`);
                }
                nextVal = structuredClone(diskAt);
                rehydratedCount++;
                changed = true;
            }

            if (changed) {
                if (!nextPathsSet) nextPathsSet = patch.extPathsSet.slice();
                nextPathsSet[i] = [pair[0], nextVal];
            }
        }
        if (nextPathsSet) nextPatch.extPathsSet = nextPathsSet;
    }

    if (hasAnyMobileRefFast(nextPatch)) {
        throw new MobileRehydrateError('Unresolved mobile reference remains in settings delta patch');
    }
    return { patch: nextPatch, rehydratedCount };
}

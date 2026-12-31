// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// ST-LagFix v8.0.0 Sidecar (S3 Frontend): Chat Delta-Save Tracker (Noop / Append / Replace-Tail)
import { getHashBackend, hashStrPair } from './st-v12-wasm-bridge.js';

/**
 * @typedef {{
 *   chatKey: string | null,
 *   diskSize: number,
 *   totalLines: number,
 *   headerSig: string | null,
 *   hashBackend: 'wasm' | 'js' | null,
 *   lineSigs: string[],
 *   lineMeta: Array<Record<string, any> | null>,
 * }} DeltaChatState
 */

/** @type {DeltaChatState} */
const state = {
    chatKey: null,
    diskSize: -1,
    totalLines: -1,
    headerSig: null,
    hashBackend: null,
    lineSigs: [],
    lineMeta: [],
};

/**
 * @returns {Promise<void>}
 */
function yieldFallback() {
    if (typeof MessageChannel === 'function') {
        try {
            const ch = new MessageChannel();
            return new Promise((resolve) => {
                ch.port1.onmessage = () => {
                    ch.port1.onmessage = null;
                    try { ch.port1.close(); } catch {}
                    try { ch.port2.close(); } catch {}
                    resolve(undefined);
                };
                try {
                    ch.port2.postMessage(null);
                } catch {
                    ch.port1.onmessage = null;
                    try { ch.port1.close(); } catch {}
                    try { ch.port2.close(); } catch {}
                    setTimeout(resolve, 0);
                }
            });
        } catch {}
    }
    return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * @returns {Promise<void>}
 */
export function yieldToMain() {
    const sch = /** @type {any} */ (globalThis).scheduler;
    if (sch && typeof sch.yield === 'function') {
        try {
            return Promise.resolve(sch.yield()).catch(() => yieldFallback());
        } catch {}
    }
    return yieldFallback();
}

/**
 * @param {any} metadata
 * @param {{ forceJs?: boolean } | null} [hashOpts]
 * @returns {string}
 */
function computeMetadataSigFast(metadata, hashOpts = null) {
    if (!metadata || typeof metadata !== 'object') return 'empty';
    try {
        return hashStrPair(JSON.stringify(metadata), hashOpts);
    } catch {
        return `unhashable:${Date.now()}:${Math.random()}`;
    }
}

/**
 * @param {any} msg
 * @param {string | null} [sig]
 * @returns {Record<string, any> | null}
 */
function makeMsgMeta(msg, sig = null) {
    if (!msg || typeof msg !== 'object') return null;
    return {
        ref: msg,
        keysCount: Object.keys(msg).length,
        mes: msg.mes,
        name: msg.name,
        isUser: msg.is_user,
        isSystem: msg.is_system,
        sendDate: msg.send_date,
        swipeId: msg.swipe_id,
        swipesRef: msg.swipes,
        swipesLen: Array.isArray(msg.swipes) ? msg.swipes.length : -1,
        swipeInfoRef: msg.swipe_info,
        swipeInfoLen: Array.isArray(msg.swipe_info) ? msg.swipe_info.length : -1,
        varsRef: msg.variables,
        varsLen: Array.isArray(msg.variables) ? msg.variables.length : -1,
        extraRef: msg.extra,
        hashSheetsRef: msg.hash_sheets,
        tableEditRef: msg.tableEditMatches,
        sig,
    };
}

/**
 * @param {any} msg
 * @param {Record<string, any> | null | undefined} meta
 * @param {{ forceJs?: boolean } | null} [hashOpts]
 * @returns {boolean}
 */
function canSkipStringifyOldMsg(msg, meta, hashOpts = null) {
    if (!msg || !meta || msg !== meta.ref) return false;
    const shallowMatch = (
        Object.keys(msg).length === meta.keysCount &&
        msg.mes === meta.mes &&
        msg.name === meta.name &&
        msg.is_user === meta.isUser &&
        msg.is_system === meta.isSystem &&
        msg.send_date === meta.sendDate &&
        msg.swipe_id === meta.swipeId &&
        msg.swipes === meta.swipesRef &&
        (Array.isArray(msg.swipes) ? msg.swipes.length : -1) === meta.swipesLen &&
        msg.swipe_info === meta.swipeInfoRef &&
        (Array.isArray(msg.swipe_info) ? msg.swipe_info.length : -1) === meta.swipeInfoLen &&
        msg.variables === meta.varsRef &&
        (Array.isArray(msg.variables) ? msg.variables.length : -1) === meta.varsLen &&
        msg.extra === meta.extraRef &&
        msg.hash_sheets === meta.hashSheetsRef &&
        msg.tableEditMatches === meta.tableEditRef
    );
    if (!shallowMatch) return false;
    if (meta.sig === null) return true;
    try {
        return hashStrPair(JSON.stringify(msg), hashOpts) === meta.sig;
    } catch {
        return false;
    }
}

let syncEpoch = 0;
/** @type {Promise<void> | null} */
let pendingSyncPromise = null;

/**
 * @returns {void}
 */
export function invalidateDeltaChatState() {
    syncEpoch++;
    pendingSyncPromise = null;
    state.chatKey = null;
    state.diskSize = -1;
    state.totalLines = -1;
    state.headerSig = null;
    state.hashBackend = null;
    state.lineSigs = [];
    state.lineMeta = [];
}

/**
 * @param {{
 *   avatarUrl: string,
 *   fileName: string,
 *   metadata: any,
 *   trimmedChat: any[],
 *   diskSize?: number | null,
 *   totalLines?: number | null,
 *   getHeadersFn?: (() => Record<string, string>) | null,
 * }} options
 * @returns {Promise<void>}
 */
export async function recordFullChatSynced({
    avatarUrl,
    fileName,
    metadata,
    trimmedChat,
    diskSize = null,
    totalLines = null,
    getHeadersFn,
}) {
    if (globalThis.__ST_V8_ENABLE_DELTA_SAVE__ !== true || globalThis.__ST_V8_DISABLE_DELTA_SAVE__ === true) {
        invalidateDeltaChatState();
        return;
    }
    if (!avatarUrl || !fileName || !Array.isArray(trimmedChat)) {
        invalidateDeltaChatState();
        return;
    }
    const myEpoch = ++syncEpoch;
    const backend = getHashBackend();
    const hashOpts = { forceJs: backend === 'js' };
    const initialMetaSig = computeMetadataSigFast(metadata, hashOpts);
    const snapshotMsgs = trimmedChat.slice();
    const initialLen = snapshotMsgs.length;
    const preTailStart = Math.max(0, initialLen - 6);
    const sigs = new Array(initialLen);
    const metas = new Array(initialLen);
    for (let i = 0; i < initialLen; i++) {
        const m = snapshotMsgs[i];
        sigs[i] = hashStrPair(JSON.stringify(m), hashOpts);
        metas[i] = makeMsgMeta(m, sigs[i]);
    }
    const work = (async () => {
        const key = `${avatarUrl}|${fileName}`;
        let dSize = Number(diskSize);
        let dLines = Number(totalLines);

        if (!Number.isFinite(dSize) || dSize <= 0 || !Number.isFinite(dLines) || dLines <= 0) {
            try {
                const res = await fetch('/api/chats/st-v8-delta', {
                    method: 'POST',
                    headers: typeof getHeadersFn === 'function' ? getHeadersFn() : { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ op: 'stat', avatar_url: avatarUrl, file_name: fileName }),
                });
                if (myEpoch !== syncEpoch) return;
                if (res.ok) {
                    const st = await res.json();
                    if (myEpoch !== syncEpoch) return;
                    if (st?.ok && st.exists) {
                        dSize = Number(st.diskSize);
                        dLines = Number(st.totalLines);
                    }
                }
            } catch {}
        }

        if (myEpoch !== syncEpoch) return;
        if (backend === 'wasm' && getHashBackend() !== 'wasm') {
            invalidateDeltaChatState();
            return;
        }
        if (!Number.isFinite(dSize) || dSize <= 0 || dLines !== initialLen + 1) {
            invalidateDeltaChatState();
            return;
        }
        if (trimmedChat.length !== initialLen || computeMetadataSigFast(metadata, hashOpts) !== initialMetaSig) {
            invalidateDeltaChatState();
            return;
        }
        for (let i = 0; i < initialLen; i++) {
            if (trimmedChat[i] !== snapshotMsgs[i]) {
                invalidateDeltaChatState();
                return;
            }
            if ((i === 0 || i >= preTailStart) && hashStrPair(JSON.stringify(trimmedChat[i]), hashOpts) !== sigs[i]) {
                invalidateDeltaChatState();
                return;
            }
        }

        state.chatKey = key;
        state.diskSize = dSize;
        state.totalLines = dLines;
        state.headerSig = initialMetaSig;
        state.hashBackend = backend;
        state.lineSigs = sigs;
        state.lineMeta = metas;
    })();
    pendingSyncPromise = work;
    try {
        await work;
    } finally {
        if (pendingSyncPromise === work) pendingSyncPromise = null;
    }
}

/**
 * @param {{
 *   avatarUrl: string,
 *   fileName: string,
 *   metadata: any,
 *   trimmedChat: any[],
 *   force?: boolean,
 *   getHeadersFn?: (() => Record<string, string>) | null,
 * }} options
 * @returns {Promise<{ handled: boolean, op?: string, linesSent?: number, integrityError?: boolean }>}
 */
export async function tryDeltaSaveChat({
    avatarUrl,
    fileName,
    metadata,
    trimmedChat,
    force = false,
    getHeadersFn,
}) {
    if (globalThis.__ST_V8_ENABLE_DELTA_SAVE__ !== true || globalThis.__ST_V8_DISABLE_DELTA_SAVE__ === true || force) {
        return { handled: false };
    }
    if (pendingSyncPromise) {
        try { await pendingSyncPromise; } catch {}
    }
    if (!avatarUrl || !fileName || !Array.isArray(trimmedChat) || trimmedChat.length === 0) {
        return { handled: false };
    }

    const key = `${avatarUrl}|${fileName}`;
    if (state.chatKey !== key || state.diskSize <= 0 || state.totalLines !== state.lineSigs.length + 1) {
        return { handled: false };
    }
    if (state.hashBackend === 'wasm' && getHashBackend() !== 'wasm') {
        invalidateDeltaChatState();
        return { handled: false };
    }
    const hashOpts = { forceJs: state.hashBackend === 'js' };

    const curHeaderSig = computeMetadataSigFast(metadata, hashOpts);
    if (curHeaderSig !== state.headerSig) {
        return { handled: false };
    }

    const prevLen = state.lineSigs.length;
    const newLen = trimmedChat.length;

    // Crossing the compaction cutoff (>60 messages) strips old message fields on full save
    if (prevLen <= 60 && newLen > 60) {
        return { handled: false };
    }

    const tailCheckStart = Math.max(0, prevLen - 5);
    let firstDiff = -1;
    const newTailSigs = new Map();

    // Always verify Msg #0 + older turns (1..tailCheckStart-1)
    if (newLen > 0 && state.lineSigs[0] !== null) {
        const msg0Sig = hashStrPair(JSON.stringify(trimmedChat[0]), hashOpts);
        newTailSigs.set(0, msg0Sig);
        if (msg0Sig !== state.lineSigs[0]) {
            return { handled: false };
        }
    }
    for (let i = 1; i < Math.min(tailCheckStart, newLen); i++) {
        if (!canSkipStringifyOldMsg(trimmedChat[i], state.lineMeta[i], hashOpts)) {
            firstDiff = i;
            break;
        }
    }

    if (firstDiff !== -1) {
        // Mutation inside older history triggers safe full atomic save
        return { handled: false };
    }

    // Check last few turns via exact JSON hash
    const checkEnd = Math.min(prevLen, newLen);
    for (let i = tailCheckStart; i < checkEnd; i++) {
        const curStr = JSON.stringify(trimmedChat[i]);
        const curSig = hashStrPair(curStr, hashOpts);
        newTailSigs.set(i, curSig);
        if (state.lineSigs[i] !== curSig) {
            firstDiff = i;
            break;
        }
    }

    if (firstDiff === -1 && newLen === prevLen) {
        return { handled: true, op: 'noop' };
    }

    if (firstDiff === -1 && newLen > prevLen) {
        // Pure append at end
        const appendLines = [];
        const appendSigs = [];
        const appendMetas = [];
        for (let i = prevLen; i < newLen; i++) {
            const s = JSON.stringify(trimmedChat[i]);
            const sig = hashStrPair(s, hashOpts);
            appendLines.push(s);
            appendSigs.push(sig);
            appendMetas.push(makeMsgMeta(trimmedChat[i], sig));
        }
        try {
            const res = await fetch('/api/chats/st-v8-delta', {
                method: 'POST',
                headers: typeof getHeadersFn === 'function' ? getHeadersFn() : { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    op: 'append',
                    avatar_url: avatarUrl,
                    file_name: fileName,
                    integrity: metadata?.integrity,
                    expected_size: state.diskSize,
                    expected_lines: state.totalLines,
                    lines: appendLines,
                }),
            });
            if (res.ok) {
                const data = await res.json();
                if (data?.ok) {
                    state.diskSize = Number(data.diskSize);
                    state.totalLines = Number(data.totalLines);
                    for (let k = 0; k < appendSigs.length; k++) {
                        state.lineSigs.push(appendSigs[k]);
                        state.lineMeta.push(appendMetas[k]);
                    }
                    return { handled: true, op: 'append', linesSent: appendLines.length };
                }
            }
            if (res.status === 400) {
                const err = await res.json().catch(() => null);
                if (err?.error === 'integrity') return { handled: false, integrityError: true };
            }
        } catch {}
        invalidateDeltaChatState();
        return { handled: false };
    }

    // Tail replacement (swipe, edit/delete last few messages, regenerate)
    const startIdx = firstDiff !== -1 ? firstDiff : Math.max(0, newLen - 1);
    if (startIdx < Math.max(0, prevLen - 5) || newLen === 0 || startIdx === 0 && newLen > 6) {
        return { handled: false };
    }

    const repLines = [];
    const repSigs = [];
    const repMetas = [];
    for (let i = startIdx; i < newLen; i++) {
        const s = JSON.stringify(trimmedChat[i]);
        const sig = newTailSigs.get(i) || hashStrPair(s, hashOpts);
        repLines.push(s);
        repSigs.push(sig);
        repMetas.push(makeMsgMeta(trimmedChat[i], sig));
    }
    if (repLines.length === 0) {
        return { handled: false };
    }

    try {
        const res = await fetch('/api/chats/st-v8-delta', {
            method: 'POST',
            headers: typeof getHeadersFn === 'function' ? getHeadersFn() : { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                op: 'replace_tail',
                avatar_url: avatarUrl,
                file_name: fileName,
                integrity: metadata?.integrity,
                expected_size: state.diskSize,
                expected_lines: state.totalLines,
                from_line: startIdx + 1, // Line 0 is header
                lines: repLines,
            }),
        });
        if (res.ok) {
            const data = await res.json();
            if (data?.ok) {
                state.diskSize = Number(data.diskSize);
                state.totalLines = Number(data.totalLines);
                state.lineSigs.length = startIdx;
                state.lineMeta.length = startIdx;
                for (let k = 0; k < repSigs.length; k++) {
                    state.lineSigs.push(repSigs[k]);
                    state.lineMeta.push(repMetas[k]);
                }
                return { handled: true, op: 'replace_tail', linesSent: repLines.length };
            }
        }
        if (res.status === 400) {
            const err = await res.json().catch(() => null);
            if (err?.error === 'integrity') return { handled: false, integrityError: true };
        }
    } catch {}

    invalidateDeltaChatState();
    return { handled: false };
}

/** @type {Map<string, number>} */
const loadedChatBytesByFile = new Map();
/** @type {Map<string, Promise<any>>} */
const clientSaveQueues = new Map();
/** @type {string | null} */
let lastSaveFingerprint = null;
let lastSaveCompletedAt = 0;
/** @type {string | null} */
let inFlightSaveFingerprint = null;
/** @type {Promise<any> | null} */
let inFlightSavePromise = null;
let activeCoalescedCount = 0;

/**
 * @param {string} fileKey
 * @param {number} bytes
 * @returns {void}
 */
export function recordLoadedChatBytes(fileKey, bytes) {
    const key = String(fileKey || '');
    const count = Number(bytes) || 0;
    if (!key || count <= 0) return;
    if (loadedChatBytesByFile.has(key)) loadedChatBytesByFile.delete(key);
    else if (loadedChatBytesByFile.size >= 32) {
        const oldest = loadedChatBytesByFile.keys().next().value;
        if (oldest !== undefined) loadedChatBytesByFile.delete(oldest);
    }
    loadedChatBytesByFile.set(key, count);
}

/**
 * @param {string} fileKey
 * @returns {number}
 */
export function getLoadedChatBytes(fileKey) {
    return loadedChatBytesByFile.get(String(fileKey || '')) || 0;
}

/**
 * @param {any} root
 * @param {number} [limit]
 * @param {number} [maxNodes]
 * @returns {number}
 */
export function estimateJsonBytes(root, limit = 12 * 1024 * 1024, maxNodes = 6000) {
    if (root == null) return 4;
    const rt = typeof root;
    if (rt === 'string') return root.length + 2;
    if (rt !== 'object') return 12;
    const stack = [root];
    let bytes = 0;
    let nodes = 0;
    while (stack.length > 0 && bytes < limit && nodes < maxNodes) {
        const cur = stack.pop();
        nodes++;
        if (cur == null) {
            bytes += 4;
            continue;
        }
        const t = typeof cur;
        if (t === 'string') {
            bytes += cur.length + 2;
            continue;
        }
        if (t !== 'object') {
            bytes += 12;
            continue;
        }
        if (Array.isArray(cur)) {
            bytes += 2 + cur.length;
            for (let i = cur.length - 1; i >= 0; i--) {
                const el = cur[i];
                if (el != null && typeof el === 'object') stack.push(el);
                else if (typeof el === 'string') bytes += el.length + 3;
                else bytes += 12;
                if (bytes >= limit) return bytes;
            }
        } else {
            const keys = Object.keys(cur);
            bytes += 2;
            for (let i = keys.length - 1; i >= 0; i--) {
                const k = keys[i];
                const v = cur[k];
                if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
                bytes += k.length + 4;
                if (v != null && typeof v === 'object') stack.push(v);
                else if (typeof v === 'string') bytes += v.length + 2;
                else bytes += 12;
                if (bytes >= limit) return bytes;
            }
        }
    }
    return bytes;
}

/**
 * @param {string} fileName
 * @param {any} chatHeader
 * @param {any[]} trimmedChat
 * @returns {number}
 */
export function estimateChatSaveBytes(fileName, chatHeader, trimmedChat) {
    let approxBytes = getLoadedChatBytes(fileName);
    if (approxBytes >= 12 * 1024 * 1024) return approxBytes;
    const list = Array.isArray(trimmedChat) ? trimmedChat : [];
    if (list.length > 0) {
        const estimateMsg = (m) => {
            if (!m) return 0;
            let sz = m.mes?.length || 0;
            if (Array.isArray(m.variables) && m.variables.length > 0) {
                sz += estimateJsonBytes(m.variables, 4 * 1024 * 1024, 1500);
            }
            return sz;
        };
        const len = list.length;
        const indices = [...new Set([0, len >> 2, len >> 1, (len * 3) >> 2, len - 1])];
        let sum = 0;
        for (let i = 0; i < indices.length; i++) {
            sum += estimateMsg(list[indices[i]]);
        }
        approxBytes = Math.round((sum / indices.length) * len * 1.35);
    }
    if (approxBytes < 12 * 1024 * 1024 && chatHeader?.chat_metadata && typeof chatHeader.chat_metadata === 'object') {
        approxBytes += estimateJsonBytes(chatHeader.chat_metadata, 12 * 1024 * 1024, 6000);
    }
    return approxBytes;
}

/**
 * @param {string} key
 * @param {() => Promise<any> | any} taskFn
 * @returns {Promise<any>}
 */
export function enqueueClientChatSave(key, taskFn) {
    const prev = clientSaveQueues.get(key) || Promise.resolve();
    const next = prev.catch(() => {}).then(taskFn);
    clientSaveQueues.set(key, next);
    next.finally(() => {
        if (clientSaveQueues.get(key) === next) clientSaveQueues.delete(key);
    }).catch(() => {});
    return next;
}

/**
 * @param {Response} response
 * @param {string} [fileKey]
 * @returns {Promise<any>}
 */
export async function readNdjsonChatResponse(response, fileKey = '') {
    const ct = (response.headers?.get?.('content-type') || '').toLowerCase();
    if (!ct.includes('application/x-ndjson') || !response.body?.getReader) {
        return await response.json();
    }
    /** @type {any[]} */
    const items = [];
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    /** @type {string[]} */
    const pendingParts = [];
    let readBytes = 0;
    let t0 = performance.now();
    /**
     * @param {string} rawLine
     */
    const pushLine = (rawLine) => {
        const trimmed = rawLine.trim();
        if (!trimmed) return;
        items.push(JSON.parse(trimmed));
    };
    for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        readBytes += value?.byteLength || 0;
        const chunkText = decoder.decode(value, { stream: true });
        if (!chunkText) continue;
        const firstNl = chunkText.indexOf('\n');
        if (firstNl === -1) {
            pendingParts.push(chunkText);
            continue;
        }
        const firstLine = pendingParts.length ? (pendingParts.join('') + chunkText.slice(0, firstNl)) : chunkText.slice(0, firstNl);
        pendingParts.length = 0;
        if (firstLine) pushLine(firstLine);
        let searchFrom = firstNl + 1;
        let nlIdx = chunkText.indexOf('\n', searchFrom);
        while (nlIdx !== -1) {
            const line = chunkText.slice(searchFrom, nlIdx);
            searchFrom = nlIdx + 1;
            if (line) pushLine(line);
            if (performance.now() - t0 > 12) {
                await yieldToMain();
                t0 = performance.now();
            }
            nlIdx = chunkText.indexOf('\n', searchFrom);
        }
        if (searchFrom < chunkText.length) pendingParts.push(chunkText.slice(searchFrom));
        if (performance.now() - t0 > 12) {
            await yieldToMain();
            t0 = performance.now();
        }
    }
    const tail = (pendingParts.length ? pendingParts.join('') : '') + decoder.decode();
    pendingParts.length = 0;
    if (tail.trim()) {
        for (const ln of tail.trim().split('\n')) {
            if (ln.trim()) pushLine(ln);
        }
    }
    recordLoadedChatBytes(fileKey, readBytes);
    return items;
}

/**
 * @param {any[]} items
 * @param {{ BlobCtor?: typeof Blob }} [options]
 * @returns {Promise<Blob>}
 */
export async function buildCooperativeNdjsonBlob(items, { BlobCtor = globalThis.Blob } = {}) {
    const allItems = Array.isArray(items) ? items : [];
    /** @type {Blob[]} */
    const blobParts = [];
    /** @type {string[]} */
    let chunkParts = [];
    let chunkChars = 0;
    /** @type {string[]} */
    let smallParts = [];
    let smallChars = 0;
    let t0 = performance.now();
    let scrollWaitUsedMs = 0;

    const flushSmall = () => {
        if (smallParts.length > 0) {
            const joined = smallParts.length === 1 ? smallParts[0] : smallParts.join('');
            chunkParts.push(joined);
            chunkChars += joined.length;
            smallParts = [];
            smallChars = 0;
        }
    };
    const flushChunk = () => {
        flushSmall();
        if (chunkParts.length > 0) {
            blobParts.push(new BlobCtor(chunkParts));
            chunkParts = [];
            chunkChars = 0;
        }
    };
    const pushStr = (s) => {
        if (!s) return;
        if (s.length >= 65536) {
            flushSmall();
            chunkParts.push(s);
            chunkChars += s.length;
            if (chunkChars >= 1048576) flushChunk();
            return;
        }
        smallParts.push(s);
        smallChars += s.length;
        if (smallChars >= 65536) flushSmall();
        if (chunkChars + smallChars >= 1048576) flushChunk();
    };
    const yieldSlice = async () => {
        if (chunkChars + smallChars >= 524288) flushChunk();
        const win = typeof window !== 'undefined' ? window : null;
        if (win?.__ST_IS_SCROLLING__ && typeof win.__ST_WAIT_SCROLL_IDLE__ === 'function' && scrollWaitUsedMs < 300) {
            const w0 = performance.now();
            await win.__ST_WAIT_SCROLL_IDLE__(150);
            scrollWaitUsedMs += Math.max(0, performance.now() - w0);
        } else {
            await yieldToMain();
        }
        t0 = performance.now();
    };
    const appendJson = async (val, depth) => {
        if (val === null) {
            pushStr('null');
            return;
        }
        const t = typeof val;
        if (t === 'string' || t === 'number' || t === 'boolean') {
            pushStr(JSON.stringify(val));
            return;
        }
        if (t !== 'object') {
            pushStr('null');
            return;
        }
        if (typeof val.toJSON === 'function' || depth >= 8) {
            pushStr(JSON.stringify(val));
            return;
        }
        if (Array.isArray(val)) {
            pushStr('[');
            for (let i = 0; i < val.length; i++) {
                if (i > 0) pushStr(',');
                const el = val[i];
                if (el === undefined || typeof el === 'function' || typeof el === 'symbol') {
                    pushStr('null');
                } else if (el !== null && typeof el === 'object' && typeof el.toJSON === 'function') {
                    const s = JSON.stringify(el);
                    pushStr(s === undefined ? 'null' : s);
                } else {
                    await appendJson(el, depth + 1);
                }
                if (performance.now() - t0 > 4 || (typeof window !== 'undefined' && window.__ST_IS_SCROLLING__ && scrollWaitUsedMs < 300)) {
                    await yieldSlice();
                }
            }
            pushStr(']');
            return;
        }
        const proto = Object.getPrototypeOf(val);
        if (proto !== Object.prototype && proto !== null) {
            pushStr(JSON.stringify(val));
            return;
        }
        const keys = Object.keys(val);
        pushStr('{');
        let isFirst = true;
        for (let i = 0; i < keys.length; i++) {
            const k = keys[i];
            const v = val[k];
            if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
            if (v !== null && typeof v === 'object' && typeof v.toJSON === 'function') {
                const s = JSON.stringify(v);
                if (s === undefined) continue;
                if (!isFirst) pushStr(',');
                isFirst = false;
                pushStr(JSON.stringify(k));
                pushStr(':');
                pushStr(s);
            } else {
                if (!isFirst) pushStr(',');
                isFirst = false;
                pushStr(JSON.stringify(k));
                pushStr(':');
                await appendJson(v, depth + 1);
            }
            if (performance.now() - t0 > 4 || (typeof window !== 'undefined' && window.__ST_IS_SCROLLING__ && scrollWaitUsedMs < 300)) {
                await yieldSlice();
            }
        }
        pushStr('}');
    };

    for (let i = 0; i < allItems.length; i++) {
        if (i > 0) pushStr('\n');
        const entry = allItems[i];
        if (estimateJsonBytes(entry, 524288, 1200) >= 524288) {
            flushChunk();
            const savedBlobLen = blobParts.length;
            try {
                await appendJson(entry, 0);
            } catch {
                blobParts.length = savedBlobLen;
                chunkParts = [];
                chunkChars = 0;
                smallParts = [];
                smallChars = 0;
                pushStr(JSON.stringify(entry));
            }
        } else {
            pushStr(JSON.stringify(entry));
        }
        if (chunkChars + smallChars >= 1048576 || performance.now() - t0 > 4 || (typeof window !== 'undefined' && window.__ST_IS_SCROLLING__ && scrollWaitUsedMs < 300)) {
            await yieldSlice();
        }
    }
    if (typeof window !== 'undefined' && window.__ST_IS_SCROLLING__ && typeof window.__ST_WAIT_SCROLL_IDLE__ === 'function' && scrollWaitUsedMs < 300) {
        await window.__ST_WAIT_SCROLL_IDLE__(150);
    }
    flushChunk();
    return new BlobCtor(blobParts, { type: 'application/x-ndjson; charset=utf-8' });
}

/**
 * @param {number[]} h
 * @param {string} s
 * @returns {number[]}
 */
function updateFingerprintHash(h, s) {
    if (typeof s !== 'string') return h;
    let a = h[0];
    let b = h[1];
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        a = Math.imul(a ^ c, 16777619) >>> 0;
        b = Math.imul(b ^ (c + (i & 255)), 2246822507) >>> 0;
    }
    h[0] = Math.imul(a ^ s.length, 2654435761) >>> 0;
    h[1] = Math.imul(b ^ s.length, 3266489909) >>> 0;
    return h;
}

/**
 * @param {any[] | null | undefined} messages
 * @param {any} chatMetadata
 * @param {any} chatId
 * @param {any} characterId
 * @param {any} groupId
 * @returns {string | null}
 */
export function computeLosslessSaveFingerprint(messages, chatMetadata, chatId, characterId, groupId) {
    try {
        const len = Array.isArray(messages) ? messages.length : 0;
        const h = [2166136261, 0x9e3779b9];
        for (let i = 0; i < len; i++) {
            const msg = /** @type {any[]} */ (messages)[i];
            if (!msg) {
                updateFingerprintHash(h, '\0');
                continue;
            }
            const serialized = JSON.stringify(msg);
            updateFingerprintHash(h, `|${i}:${typeof serialized === 'string' ? serialized.length : 0}:`);
            updateFingerprintHash(h, typeof serialized === 'string' ? serialized : '');
        }
        return `${chatId ?? ''}|${characterId ?? ''}|${groupId ?? ''}|${len}|${h[0].toString(16)}:${h[1].toString(16)}|${JSON.stringify(chatMetadata ?? null)}`;
    } catch {
        return null;
    }
}

/**
 * @returns {void}
 */
export function resetCoalescedChatSaveState() {
    inFlightSavePromise = null;
    inFlightSaveFingerprint = null;
    lastSaveFingerprint = null;
    lastSaveCompletedAt = 0;
    activeCoalescedCount = 0;
}

/**
 * @param {number} [timeoutMs]
 * @returns {Promise<void>}
 */
export async function awaitCoalescedChatSaveIdle(timeoutMs = 15000) {
    const deadline = Date.now() + Math.max(0, timeoutMs);
    let idleMicrotasks = 0;
    while ((inFlightSavePromise || activeCoalescedCount > 0) && Date.now() < deadline) {
        const prev = inFlightSavePromise;
        if (!prev) {
            if (idleMicrotasks < 4) {
                idleMicrotasks++;
                await Promise.resolve();
            } else {
                await new Promise((r) => setTimeout(r, 1));
            }
            continue;
        }
        idleMicrotasks = 0;
        const remaining = Math.max(1, deadline - Date.now());
        let timer;
        try {
            await Promise.race([
                prev.catch(() => {}),
                new Promise((resolve) => {
                    timer = setTimeout(resolve, remaining);
                }),
            ]);
        } finally {
            if (timer !== undefined) clearTimeout(timer);
        }
    }
}

/**
 * @param {{
 *   newChat?: boolean,
 *   isChatLoading?: boolean,
 *   isChatSaving?: boolean,
 *   getChatLoadFailed?: () => boolean,
 *   getState: () => { hasChatId?: boolean, messages?: any[], chatMetadata?: any, chatId?: any, characterId?: any, groupId?: any } | null,
 *   coreSaveFn: () => Promise<any>,
 * }} options
 * @returns {Promise<any>}
 */
export async function runCoalescedChatSave({
    newChat = false,
    isChatLoading = false,
    isChatSaving = false,
    getChatLoadFailed = () => false,
    getState,
    coreSaveFn,
}) {
    const readFp = () => {
        const cur = getState();
        if (!cur || !cur.hasChatId) return null;
        return computeLosslessSaveFingerprint(cur.messages, cur.chatMetadata, cur.chatId, cur.characterId, cur.groupId);
    };
    activeCoalescedCount++;
    try {
        while (inFlightSavePromise) {
            const prevPromise = inFlightSavePromise;
            const prevFp = inFlightSaveFingerprint;
            try { await prevPromise; } catch {}
            const curFp = (!newChat && !isChatLoading) ? readFp() : null;
            if (curFp && prevFp && curFp === prevFp && lastSaveFingerprint === curFp) {
                return true;
            }
        }
        const fp = (!newChat && !isChatLoading) ? readFp() : null;
        if (fp && lastSaveFingerprint === fp && (Date.now() - lastSaveCompletedAt) < 12000 && !isChatSaving) {
            return true;
        }
        const runPromise = coreSaveFn();
        inFlightSavePromise = runPromise;
        inFlightSaveFingerprint = fp;
        let res;
        try {
            res = await runPromise;
        } catch (err) {
            lastSaveFingerprint = null;
            lastSaveCompletedAt = 0;
            throw err;
        } finally {
            if (inFlightSavePromise === runPromise) {
                inFlightSavePromise = null;
                inFlightSaveFingerprint = null;
            }
        }
        const didSave = res !== false && !(res && typeof res === 'object' && res.saved === false);
        if (!didSave) {
            lastSaveFingerprint = null;
            lastSaveCompletedAt = 0;
        } else if (fp && !getChatLoadFailed()) {
            if (readFp() === fp) {
                lastSaveFingerprint = fp;
                lastSaveCompletedAt = Date.now();
            } else {
                lastSaveFingerprint = null;
                lastSaveCompletedAt = 0;
            }
        } else {
            lastSaveFingerprint = null;
            lastSaveCompletedAt = 0;
        }
        return res;
    } finally {
        activeCoalescedCount = Math.max(0, activeCoalescedCount - 1);
    }
}

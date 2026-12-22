// ST-LagFix v8.0.0 Sidecar (S3 Frontend): Chat Delta-Save Tracker (Noop / Append / Replace-Tail)
import { getHashBackend, hashStrPair } from './st-v12-wasm-bridge.js';

const state = {
    chatKey: null,
    diskSize: -1,
    totalLines: -1,
    headerSig: null,
    hashBackend: null,
    lineSigs: [],
    lineMeta: [],
};

function computeMetadataSigFast(metadata, hashOpts = null) {
    if (!metadata || typeof metadata !== 'object') return 'empty';
    try {
        return hashStrPair(JSON.stringify(metadata), hashOpts);
    } catch {
        return `unhashable:${Date.now()}:${Math.random()}`;
    }
}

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
let pendingSyncPromise = null;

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

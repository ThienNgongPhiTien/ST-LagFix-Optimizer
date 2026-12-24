// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */

export const CHANNEL_NAME = 'st-lagfix-sync-v14';
export const MAX_PAYLOAD_BYTES = 200;
const DEFAULT_CLAIM_TIMEOUT_MS = 150;
const MAX_KEY_CHARS = 72;
const MAX_ETAG_CHARS = 32;

const ALLOWED_TYPES = new Set([
    'preset',
    'wi',
    'settings',
    'token',
    'chat_claim',
    'chat_ack',
]);

/** @type {TextEncoder | null} */
const utf8Encoder = typeof TextEncoder === 'function' ? new TextEncoder() : null;

/**
 * @param {string} str
 * @returns {number}
 */
function utf8ByteLength(str) {
    if (utf8Encoder) return utf8Encoder.encode(str).byteLength;
    let bytes = 0;
    for (let i = 0; i < str.length; i++) {
        const code = str.charCodeAt(i);
        if (code < 0x80) bytes += 1;
        else if (code < 0x800) bytes += 2;
        else if (code >= 0xd800 && code <= 0xdbff) {
            bytes += 4;
            i++;
        } else bytes += 3;
    }
    return bytes;
}

/**
 * @param {string} input
 * @returns {string}
 */
function compactHash(input) {
    const len = input.length;
    let h1 = (2166136261 ^ len) | 0;
    let h2 = Math.imul(3735928559 ^ len, 2654435761) | 0;
    for (let i = 0; i < len; i++) {
        const c = input.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 16777619);
        h2 = Math.imul(h2 ^ ((c << 5) ^ i), 2246822519);
    }
    return `h:${len}:${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}`;
}

/**
 * @param {unknown} raw
 * @param {number} maxChars
 * @returns {string | undefined}
 */
function normalizeCompactToken(raw, maxChars) {
    if (raw === undefined || raw === null) return undefined;
    const str = String(raw).trim();
    if (!str) return undefined;
    if (str.length <= maxChars && utf8ByteLength(str) <= maxChars) return str;
    return compactHash(str);
}

/**
 * @returns {string}
 */
function generateTabId() {
    const t = Date.now().toString(36);
    const r = Math.random().toString(36).slice(2, 8);
    return `t_${t}_${r}`;
}

/**
 * Builds a strictly whitelisted, < 200 B payload with zero chat content.
 * @param {{ type: string, key?: unknown, etag?: unknown, tabId: string, ts?: number }} input
 * @returns {{ type: string, key?: string, etag?: string, tabId: string, ts: number } | null}
 */
export function buildSyncPayload(input) {
    if (!input || typeof input !== 'object') return null;
    const type = String(input.type || '');
    if (!ALLOWED_TYPES.has(type)) return null;

    const tabId = normalizeCompactToken(input.tabId, 28) || 't_0';
    const ts = typeof input.ts === 'number' && Number.isFinite(input.ts) ? Math.floor(input.ts) : Date.now();
    let key = normalizeCompactToken(input.key, MAX_KEY_CHARS);
    let etag = normalizeCompactToken(input.etag, MAX_ETAG_CHARS);

    /** @type {{ type: string, key?: string, etag?: string, tabId: string, ts: number }} */
    const msg = { type, tabId, ts };
    if (key !== undefined) msg.key = key;
    if (etag !== undefined) msg.etag = etag;

    if (utf8ByteLength(JSON.stringify(msg)) >= MAX_PAYLOAD_BYTES) {
        if (key !== undefined) {
            key = compactHash(String(input.key ?? key));
            msg.key = key;
        }
        if (etag !== undefined && utf8ByteLength(JSON.stringify(msg)) >= MAX_PAYLOAD_BYTES) {
            etag = compactHash(String(input.etag ?? etag)).slice(0, 24);
            msg.etag = etag;
        }
        if (utf8ByteLength(JSON.stringify(msg)) >= MAX_PAYLOAD_BYTES) {
            delete msg.etag;
        }
        if (utf8ByteLength(JSON.stringify(msg)) >= MAX_PAYLOAD_BYTES) {
            return null;
        }
    }
    return msg;
}

/**
 * @param {any} targetWindow
 * @returns {Record<string, any>}
 */
function ensureSyncBus(targetWindow) {
    const existing = targetWindow.__ST_MULTITAB_SYNC__;
    if (existing && typeof existing === 'object') {
        if (!(existing.onPreset instanceof Set)) existing.onPreset = new Set();
        if (!(existing.onWi instanceof Set)) existing.onWi = new Set();
        if (!(existing.onSettings instanceof Set)) existing.onSettings = new Set();
        if (!(existing.onToken instanceof Set)) existing.onToken = new Set();
        return existing;
    }
    const bus = {
        active: false,
        tabId: '',
        onPreset: new Set(),
        onWi: new Set(),
        onSettings: new Set(),
        onToken: new Set(),
    };
    targetWindow.__ST_MULTITAB_SYNC__ = bus;
    return bus;
}

/**
 * @param {string} tabId
 */
function createDisabledHandle(tabId) {
    return {
        installed: false,
        disabled: true,
        tabId,
        broadcast: () => false,
        claimChat: async () => ({ claimed: false, conflict: false, peers: /** @type {string[]} */ ([]), timedOut: false, elapsedMs: 0 }),
        releaseChat() {},
        /**
         * @template T
         * @param {string} _lockName
         * @param {(ctx: { locked: boolean, mode: string }) => Promise<T> | T} fn
         * @returns {Promise<T>}
         */
        withWriteLock: async (_lockName, fn) => await fn({ locked: false, mode: 'disabled' }),
        onPageHide() {},
        onPageShow() {},
        onVisibilityChange() {},
        revalidate() {},
        getStats: () => ({
            sent: 0,
            received: 0,
            revalidations: 0,
            locksAcquired: 0,
            locksBypassed: 0,
            conflicts: 0,
            channelOpen: false,
        }),
        destroy() {},
    };
}

/**
 * Installs HTTP-LAN-safe 2-tier multi-tab sync:
 * Tier 1: BroadcastChannel('st-lagfix-sync-v14') (< 200 B invalidations + 150 ms chat claim/ack)
 * Tier 2: Optional navigator.locks ({ ifAvailable: true }) for short write guards with bfcache release
 * @param {{
 *   targetWindow?: (Window & typeof globalThis & Record<string, any>) | null,
 *   targetDocument?: Document | null,
 *   prefs?: Record<string, any> | null,
 *   BroadcastChannelCtor?: typeof BroadcastChannel | null,
 *   worldInfoCache?: { delete?: (key: string) => any, clear?: () => any } | null,
 *   claimTimeoutMs?: number,
 *   bindLifecycle?: boolean,
 *   onInvalidatePreset?: ((key: string | undefined, etag: string | undefined) => void) | null,
 *   onInvalidateWorldInfo?: ((key: string | undefined, etag: string | undefined) => void) | null,
 *   onInvalidateSettings?: ((key: string | undefined, etag: string | undefined) => void) | null,
 *   onInvalidateToken?: ((key: string | undefined, etag: string | undefined) => void) | null,
 *   onDuplicateChatWarning?: ((info: { chatKey: string, peerTabId: string }) => void) | null,
 *   onRevalidate?: ((info: { reason: string, persisted: boolean, remoteEtags: Record<string, string> }) => void) | null,
 * }} [options]
 */
export function installMultiTabSync({
    targetWindow = typeof window !== 'undefined' ? window : null,
    targetDocument = typeof document !== 'undefined' ? document : null,
    prefs = null,
    BroadcastChannelCtor = null,
    worldInfoCache = null,
    claimTimeoutMs = DEFAULT_CLAIM_TIMEOUT_MS,
    bindLifecycle = true,
    onInvalidatePreset = null,
    onInvalidateWorldInfo = null,
    onInvalidateSettings = null,
    onInvalidateToken = null,
    onDuplicateChatWarning = null,
    onRevalidate = null,
} = {}) {
    const tabId = generateTabId();
    if (!targetWindow || prefs?.v9CompatMode === true || targetWindow.__ST_V9_COMPAT_MODE__ === true) {
        return createDisabledHandle(tabId);
    }
    const win = targetWindow;

    const effectiveClaimTimeoutMs = Math.max(10, Math.min(DEFAULT_CLAIM_TIMEOUT_MS, Number(claimTimeoutMs) || DEFAULT_CLAIM_TIMEOUT_MS));
    const BcCtor = BroadcastChannelCtor
        || (typeof win.BroadcastChannel === 'function' ? win.BroadcastChannel : null)
        || (typeof globalThis.BroadcastChannel === 'function' ? globalThis.BroadcastChannel : null);

    const bus = ensureSyncBus(win);
    /** @type {BroadcastChannel | null} */
    let channel = null;
    let destroyed = false;
    let applyingRemote = false;
    let dirtyWhileHidden = false;
    /** @type {string | null} */
    let activeChatKey = null;

    /** @type {Map<string, string>} */
    const remoteEtags = new Map();
    /** @type {Set<() => void>} */
    const activeLockReleasers = new Set();
    /** @type {Map<string, { peers: Set<string>, resolveEarly: () => void }>} */
    const pendingClaims = new Map();

    const stats = {
        sent: 0,
        received: 0,
        revalidations: 0,
        locksAcquired: 0,
        locksBypassed: 0,
        conflicts: 0,
    };

    const isCompatDisabled = () => destroyed || prefs?.v9CompatMode === true || win.__ST_V9_COMPAT_MODE__ === true;

    /**
     * @param {{ type: string, key?: unknown, etag?: unknown }} evt
     * @returns {boolean}
     */
    function broadcast(evt) {
        if (isCompatDisabled() || applyingRemote || !channel) return false;
        const payload = buildSyncPayload({
            type: evt?.type,
            key: evt?.key,
            etag: evt?.etag,
            tabId,
            ts: Date.now(),
        });
        if (!payload) return false;
        try {
            channel.postMessage(payload);
            stats.sent++;
            return true;
        } catch {
            return false;
        }
    }

    /**
     * @param {string} reason
     * @param {boolean} persisted
     */
    function runRevalidation(reason, persisted) {
        if (isCompatDisabled()) return;
        stats.revalidations++;
        const snapshot = Object.fromEntries(remoteEtags);
        if (persisted) {
            applyingRemote = true;
            try {
                for (const fn of bus.onSettings) {
                    try { fn(); } catch {}
                }
                if (typeof onInvalidateSettings === 'function') {
                    try { onInvalidateSettings(undefined, undefined); } catch {}
                }
                if (activeChatKey) {
                    for (const fn of bus.onToken) {
                        try { fn(activeChatKey); } catch {}
                    }
                }
            } finally {
                applyingRemote = false;
            }
        }
        if (typeof onRevalidate === 'function') {
            try { onRevalidate({ reason, persisted, remoteEtags: snapshot }); } catch {}
        }
    }

    /**
     * @param {{ data?: any }} ev
     */
    function handleMessage(ev) {
        if (isCompatDisabled()) return;
        const msg = ev?.data;
        if (!msg || typeof msg !== 'object') return;
        const type = typeof msg.type === 'string' ? msg.type : '';
        if (!ALLOWED_TYPES.has(type)) return;
        if (!msg.tabId || msg.tabId === tabId) return;

        stats.received++;
        const key = typeof msg.key === 'string' ? msg.key : undefined;
        const etag = typeof msg.etag === 'string' ? msg.etag : undefined;
        if (etag) remoteEtags.set(`${type}:${key || '*'}`, etag);
        if (targetDocument?.visibilityState === 'hidden') {
            dirtyWhileHidden = true;
        }

        if (type === 'chat_claim') {
            if (key && activeChatKey && key === activeChatKey) {
                broadcast({ type: 'chat_ack', key, etag: String(msg.tabId) });
            }
            return;
        }

        if (type === 'chat_ack') {
            if (!key) return;
            const waiter = pendingClaims.get(key);
            if (waiter) {
                const peerId = String(msg.tabId);
                waiter.peers.add(peerId);
                stats.conflicts++;
                if (typeof onDuplicateChatWarning === 'function') {
                    try { onDuplicateChatWarning({ chatKey: key, peerTabId: peerId }); } catch {}
                }
                waiter.resolveEarly();
            }
            return;
        }

        applyingRemote = true;
        try {
            if (type === 'preset') {
                if (typeof onInvalidatePreset === 'function') {
                    try { onInvalidatePreset(key, etag); } catch {}
                }
                let handledByBus = false;
                for (const fn of bus.onPreset) {
                    handledByBus = true;
                    try { fn(key, etag); } catch {}
                }
                if (!handledByBus && key) {
                    try { win.__ST_V9_PRESET_MIRROR__?.invalidate?.(key, { remote: true }); } catch {}
                }
            } else if (type === 'wi') {
                if (typeof onInvalidateWorldInfo === 'function') {
                    try { onInvalidateWorldInfo(key, etag); } catch {}
                }
                for (const fn of bus.onWi) {
                    try { fn(key, etag); } catch {}
                }
                const caches = [
                    worldInfoCache,
                    win.worldInfoCache,
                    win.SillyTavern?.getContext?.()?.worldInfoCache,
                ];
                for (const c of caches) {
                    if (!c || typeof c !== 'object') continue;
                    try {
                        if (key && typeof c.delete === 'function') c.delete(key);
                        else if (!key && typeof c.clear === 'function') c.clear();
                    } catch {}
                }
            } else if (type === 'settings') {
                if (typeof onInvalidateSettings === 'function') {
                    try { onInvalidateSettings(key, etag); } catch {}
                }
                for (const fn of bus.onSettings) {
                    try { fn(key, etag); } catch {}
                }
            } else if (type === 'token') {
                if (typeof onInvalidateToken === 'function') {
                    try { onInvalidateToken(key, etag); } catch {}
                }
                for (const fn of bus.onToken) {
                    try { fn(key, etag); } catch {}
                }
            }
        } finally {
            applyingRemote = false;
        }
    }

    function openChannel() {
        if (channel || isCompatDisabled() || !BcCtor) return;
        try {
            const ch = new BcCtor(CHANNEL_NAME);
            ch.onmessage = handleMessage;
            channel = ch;
        } catch {
            channel = null;
        }
    }

    function closeChannel() {
        if (!channel) return;
        try {
            channel.onmessage = null;
            channel.close();
        } catch {}
        channel = null;
    }

    function releaseAllWriteLocks() {
        for (const release of [...activeLockReleasers]) {
            activeLockReleasers.delete(release);
            try { release(); } catch {}
        }
    }

    /**
     * Tier 2 short write guard using navigator.locks({ ifAvailable: true }) when present;
     * completely safe no-op on HTTP LAN where navigator.locks is undefined.
     * @template T
     * @param {string} lockName
     * @param {(ctx: { locked: boolean, mode: string }) => Promise<T> | T} fn
     * @returns {Promise<T>}
     */
    async function withWriteLock(lockName, fn) {
        if (isCompatDisabled()) {
            return await fn({ locked: false, mode: 'disabled' });
        }
        const locks = win.navigator?.locks;
        if (!locks || typeof locks.request !== 'function') {
            stats.locksBypassed++;
            return await fn({ locked: false, mode: 'noop' });
        }
        const safeName = `st_lagfix_v14_${normalizeCompactToken(lockName, 48) || 'write'}`;
        /** @type {Promise<T> | null} */
        let workPromise = null;

        try {
            await locks.request(safeName, { ifAvailable: true }, (lock) => {
                if (!lock) {
                    stats.locksBypassed++;
                    workPromise = Promise.resolve().then(() => fn({ locked: false, mode: 'busy' }));
                    return workPromise.then(() => undefined, () => undefined);
                }
                stats.locksAcquired++;
                return new Promise((releaseLock) => {
                    let released = false;
                    const releaseNow = () => {
                        if (released) return;
                        released = true;
                        activeLockReleasers.delete(releaseNow);
                        releaseLock(undefined);
                    };
                    activeLockReleasers.add(releaseNow);
                    const runWork = async () => {
                        try {
                            return await fn({ locked: true, mode: 'lock' });
                        } finally {
                            releaseNow();
                        }
                    };
                    workPromise = runWork();
                    workPromise.catch(() => {});
                });
            });
        } catch {
            if (!workPromise) {
                stats.locksBypassed++;
                return await fn({ locked: false, mode: 'fallback' });
            }
        }
        if (workPromise) return await workPromise;
        return await fn({ locked: false, mode: 'fallback' });
    }

    /**
     * Announces an active chat claim and resolves within <= 150 ms without ever blocking chat open.
     * @param {string | null | undefined} rawChatKey
     * @returns {Promise<{ claimed: boolean, conflict: boolean, peers: string[], timedOut: boolean, elapsedMs: number }>}
     */
    async function claimChat(rawChatKey) {
        if (isCompatDisabled()) {
            return { claimed: false, conflict: false, peers: [], timedOut: false, elapsedMs: 0 };
        }
        const chatKey = normalizeCompactToken(rawChatKey, MAX_KEY_CHARS);
        if (!chatKey) {
            activeChatKey = null;
            return { claimed: false, conflict: false, peers: [], timedOut: false, elapsedMs: 0 };
        }
        activeChatKey = chatKey;
        if (!channel) openChannel();
        if (!channel) {
            return { claimed: true, conflict: false, peers: [], timedOut: false, elapsedMs: 0 };
        }

        const t0 = Date.now();
        /** @type {Set<string>} */
        const peers = new Set();
        return await new Promise((resolve) => {
            let settled = false;
            /** @type {any} */
            let timer = null;

            /** @param {boolean} timedOut */
            const finish = (timedOut) => {
                if (settled) return;
                settled = true;
                if (timer !== null) {
                    clearTimeout(timer);
                    timer = null;
                }
                if (pendingClaims.get(chatKey) === entry) {
                    pendingClaims.delete(chatKey);
                }
                resolve({
                    claimed: true,
                    conflict: peers.size > 0,
                    peers: [...peers],
                    timedOut,
                    elapsedMs: Date.now() - t0,
                });
            };

            const entry = {
                peers,
                resolveEarly: () => finish(false),
            };
            pendingClaims.set(chatKey, entry);
            broadcast({ type: 'chat_claim', key: chatKey });

            timer = setTimeout(() => finish(true), effectiveClaimTimeoutMs);
            if (typeof timer?.unref === 'function') timer.unref();
        });
    }

    function releaseChat() {
        activeChatKey = null;
    }

    function onPageHide() {
        releaseAllWriteLocks();
        closeChannel();
    }

    /** @param {any} [ev] */
    function onPageShow(ev) {
        if (isCompatDisabled()) return;
        openChannel();
        if (ev?.persisted === true) {
            dirtyWhileHidden = false;
            runRevalidation('pageshow', true);
        }
    }

    function onVisibilityChange() {
        if (isCompatDisabled()) return;
        if (targetDocument?.visibilityState === 'visible' && dirtyWhileHidden) {
            dirtyWhileHidden = false;
            runRevalidation('visibilitychange', false);
        }
    }

    openChannel();
    if (bindLifecycle) {
        try { win.addEventListener?.('pagehide', onPageHide); } catch {}
        try { win.addEventListener?.('pageshow', onPageShow); } catch {}
        try { targetDocument?.addEventListener?.('visibilitychange', onVisibilityChange); } catch {}
    }

    const api = {
        installed: true,
        disabled: false,
        tabId,
        broadcast,
        claimChat,
        releaseChat,
        withWriteLock,
        onPageHide,
        onPageShow,
        onVisibilityChange,
        revalidate: () => runRevalidation('manual', false),
        getStats: () => ({ ...stats, channelOpen: Boolean(channel) }),
        destroy() {
            if (destroyed) return;
            destroyed = true;
            activeChatKey = null;
            for (const entry of pendingClaims.values()) {
                try { entry.resolveEarly(); } catch {}
            }
            pendingClaims.clear();
            releaseAllWriteLocks();
            closeChannel();
            if (bindLifecycle) {
                try { win.removeEventListener?.('pagehide', onPageHide); } catch {}
                try { win.removeEventListener?.('pageshow', onPageShow); } catch {}
                try { targetDocument?.removeEventListener?.('visibilitychange', onVisibilityChange); } catch {}
            }
            if (bus.tabId === tabId) {
                bus.active = false;
                delete bus.broadcast;
                delete bus.claimChat;
                delete bus.releaseChat;
                delete bus.withWriteLock;
                delete bus.destroy;
            }
        },
    };

    bus.active = true;
    bus.tabId = tabId;
    bus.broadcast = broadcast;
    bus.claimChat = claimChat;
    bus.releaseChat = releaseChat;
    bus.withWriteLock = withWriteLock;
    bus.destroy = api.destroy;

    return api;
}

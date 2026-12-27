// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import crypto from 'node:crypto';
import zlib from 'node:zlib';

export const LITE_COMPANION_ROUTES = Object.freeze([
    'lite',
    'lite-pair',
    'lite-stream',
    'lite-cmd',
    'lite-media',
    'lite-host-register',
    'lite-host-events',
    'lite-host-state',
    'lite-host-delta',
    'lite-host-media',
    'lite-host-rotate',
    'lite-host-revoke',
]);

const COOKIE_PATH = '/api/plugins/st-lagfix-server';
const CLIENT_COOKIE_NAME = 'st_lf_comp';
const HOST_COOKIE_NAME = 'st_lf_host';
const SESSION_MAX_AGE_SEC = 43200;
const SESSION_MAX_AGE_MS = SESSION_MAX_AGE_SEC * 1000;
const PAIR_TOKEN_TTL_MS = 5 * 60 * 1000;
const HOST_LIVENESS_MS = 45_000;
const SSE_HEARTBEAT_MS = 20_000;
const IDLE_ROOM_TTL_MS = 15 * 60_000;
const IDLE_GC_INTERVAL_MS = 60_000;

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_FAILS = 5;
const RATE_LIMIT_MAX_IPS = 256;
const PIN_ROOM_MAX_FAILS = 5;

const MAX_CONCURRENT_CLIENTS = 4;
const MAX_SESSIONS_PER_ROOM = 16;
const MAX_SMALL_BODY_BYTES = 16 * 1024;
const MAX_STATE_BODY_BYTES = 2 * 1024 * 1024;
const MAX_SNAPSHOT_BYTES = 1536 * 1024;
const MAX_MIRROR_RESP_BYTES = 512 * 1024;
const MAX_DELTA_BODY_BYTES = 256 * 1024;
const DELTA_RING_MAX_ENTRIES = 32;
const DELTA_RING_MAX_BYTES = 256 * 1024;
const CLIENT_BACKPRESSURE_BYTES = 256 * 1024;
const MAX_CMD_BODY_BYTES = 64 * 1024;
const MAX_MEDIA_DECODED_BYTES = 8 * 1024 * 1024;
const MAX_MEDIA_RAW_BODY_BYTES = 12 * 1024 * 1024;
const MEDIA_RESIZE_MIN_BYTES = 100 * 1024;
const MEDIA_RESIZE_MAX_WIDTH = 768;
const MEDIA_WEBP_QUALITY = 84;
const MEDIA_LRU_MAX_ENTRIES = 32;
const MEDIA_LRU_MAX_BYTES = 16 * 1024 * 1024;

const ALLOWED_STATE_FORWARD_KINDS = new Set([
    'page_resp',
    'chars_resp',
    'chats_resp',
    'cmd_ack',
    'mirror_resp',
]);

const ALLOWED_CMD_TYPES = new Set([
    'send',
    'stop',
    'swipe',
    'regenerate',
    'qr_click',
    'choice_click',
    'edit_last',
    'delete_last',
    'load_older',
    'switch_char',
    'switch_chat',
    'list_chars',
    'list_chats',
    'ping',
    'mirror_open',
    'mirror_act',
    'mirror_close',
    'new_chat',
]);

/**
 * @typedef {{
 *   clientId: string,
 *   tokenHash: Buffer,
 *   epoch: number,
 *   createdAt: number,
 *   lastSeenAt: number,
 * }} ClientSession
 */

/**
 * @typedef {{
 *   connId: string,
 *   clientId: string,
 *   res: any,
 *   connectedAt: number,
 *   lastActiveAt: number,
 *   hbTimer: ReturnType<typeof setInterval> | null,
 * }} SseClientConn
 */

/**
 * @typedef {{
 *   id: string,
 *   seq: number,
 *   dataJson: string,
 *   bytes: number,
 * }} DeltaEntry
 */

/**
 * @typedef {{
 *   buf: Buffer,
 *   mime: string,
 *   etag: string,
 *   bytes: number,
 * }} MediaEntry
 */

/**
 * @typedef {{
 *   userHandle: string,
 *   epoch: number,
 *   seq: number,
 *   snapshotSeq: number,
 *   snapshotJson: string | null,
 *   hostId: string | null,
 *   hostTokenHash: Buffer | null,
 *   hostRes: any | null,
 *   hostHbTimer: ReturnType<typeof setInterval> | null,
 *   hostConnected: boolean,
 *   hostLastSeenAt: number,
 *   lastActivityAt: number,
 *   pairTokenHash: Buffer | null,
 *   pairTokenExpiresAt: number,
 *   pinHash: Buffer | null,
 *   pinRequired: boolean,
 *   pinFailCount: number,
 *   sessions: Map<string, ClientSession>,
 *   sseClients: Map<string, SseClientConn>,
 *   deltas: DeltaEntry[],
 *   deltaBytes: number,
 *   mediaLru: Map<string, MediaEntry>,
 *   mediaBytes: number,
 * }} CompanionRoom
 */

/**
 * @param {unknown} rawAddr
 * @returns {boolean}
 */
function isLoopbackAddress(rawAddr) {
    const clean = String(rawAddr ?? '').trim().toLowerCase();
    return clean === '127.0.0.1' || clean === '::1' || clean === '::ffff:127.0.0.1';
}

/**
 * @param {Record<string, unknown> | null | undefined} headers
 * @returns {boolean}
 */
function hasProxyForwardHeaders(headers) {
    if (!headers || typeof headers !== 'object') return false;
    for (const [key, val] of Object.entries(headers)) {
        const lower = key.toLowerCase();
        if (lower !== 'x-forwarded-for' && lower !== 'x-real-ip' && lower !== 'forwarded') continue;
        if (Array.isArray(val)) {
            if (val.some((item) => String(item ?? '').trim().length > 0)) return true;
        } else if (String(val ?? '').trim().length > 0) {
            return true;
        }
    }
    return false;
}

/**
 * @param {any} req
 * @returns {boolean}
 */
function isLoopbackRequest(req) {
    if (!req || typeof req !== 'object') return false;
    if (hasProxyForwardHeaders(req.headers)) return false;
    const socketAddr = String(req.socket?.remoteAddress || req.connection?.remoteAddress || '').trim();
    const reqIp = String(req.ip || '').trim();
    if (!socketAddr && !reqIp) return false;
    if (socketAddr && !isLoopbackAddress(socketAddr)) return false;
    if (reqIp && !isLoopbackAddress(reqIp)) return false;
    return true;
}

/**
 * @param {string} val
 * @returns {Buffer}
 */
function sha256Buf(val) {
    return crypto.createHash('sha256').update(val, 'utf8').digest();
}

/**
 * @param {Buffer | null | undefined} a
 * @param {Buffer | null | undefined} b
 * @returns {boolean}
 */
function timingSafeHashEqual(a, b) {
    if (!Buffer.isBuffer(a) || !Buffer.isBuffer(b) || a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
}

/**
 * @param {number} byteLen
 * @returns {string}
 */
function randomBase64Url(byteLen) {
    return crypto.randomBytes(byteLen).toString('base64url');
}

/**
 * @returns {string}
 */
function generateSixDigitPin() {
    const val = /** @type {(min: number, max: number) => number} */ (/** @type {any} */ (crypto).randomInt)(0, 1_000_000);
    return String(val).padStart(6, '0');
}

/**
 * @param {string} raw
 * @returns {string}
 */
function escapeHtml(raw) {
    return String(raw)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * @param {any} req
 * @param {string} name
 * @returns {string}
 */
function getCookie(req, name) {
    const rawHeader = req?.headers?.cookie;
    const headerText = Array.isArray(rawHeader) ? rawHeader.join('; ') : String(rawHeader || '');
    if (headerText) {
        const parts = headerText.split(';');
        for (const part of parts) {
            const eqIdx = part.indexOf('=');
            if (eqIdx === -1) continue;
            const k = part.slice(0, eqIdx).trim();
            if (k === name) {
                return part.slice(eqIdx + 1).trim();
            }
        }
    }
    const parsedVal = req?.cookies?.[name];
    return typeof parsedVal === 'string' ? parsedVal.trim() : '';
}

/**
 * @param {any} res
 * @param {string} name
 * @param {string} value
 */
function setSessionCookie(res, name, value) {
    const cookieStr = `${name}=${value}; HttpOnly; SameSite=Strict; Path=${COOKIE_PATH}; Max-Age=${SESSION_MAX_AGE_SEC}`;
    const prev = typeof res.getHeader === 'function' ? res.getHeader('Set-Cookie') : undefined;
    if (Array.isArray(prev)) {
        res.setHeader?.('Set-Cookie', [...prev, cookieStr]);
    } else if (typeof prev === 'string' && prev.length > 0) {
        res.setHeader?.('Set-Cookie', [prev, cookieStr]);
    } else {
        res.setHeader?.('Set-Cookie', cookieStr);
    }
}

/**
 * @param {any} req
 * @param {number} maxBytes
 * @returns {Promise<{ ok: true, body: Record<string, any> } | { ok: false, status: number, error: string }>}
 */
async function readJsonBody(req, maxBytes) {
    const clRaw = req?.headers?.['content-length'];
    if (clRaw !== undefined) {
        const cl = Number(clRaw);
        if (Number.isFinite(cl) && cl > maxBytes) {
            return { ok: false, status: 413, error: 'Payload too large' };
        }
    }

    if (req?.body !== undefined && req.body !== null) {
        if (typeof req.body === 'string' || Buffer.isBuffer(req.body)) {
            const bytes = Buffer.byteLength(req.body, 'utf8');
            if (bytes > maxBytes) {
                return { ok: false, status: 413, error: 'Payload too large' };
            }
            const text = Buffer.isBuffer(req.body) ? req.body.toString('utf8').trim() : req.body.trim();
            if (!text) return { ok: true, body: {} };
            try {
                const parsed = JSON.parse(text);
                return { ok: true, body: parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {} };
            } catch {
                return { ok: false, status: 400, error: 'Invalid JSON body' };
            }
        }
        if (typeof req.body === 'object' && !Array.isArray(req.body)) {
            let bytes = 0;
            try {
                bytes = Buffer.byteLength(JSON.stringify(req.body), 'utf8');
            } catch {
                return { ok: false, status: 400, error: 'Unserializable JSON body' };
            }
            if (bytes > maxBytes) {
                return { ok: false, status: 413, error: 'Payload too large' };
            }
            return { ok: true, body: req.body };
        }
        return { ok: false, status: 400, error: 'JSON object body required' };
    }

    if (typeof req?.on !== 'function') {
        return { ok: true, body: {} };
    }

    return await new Promise((resolve) => {
        /** @type {Buffer[]} */
        const chunks = [];
        let size = 0;
        let settled = false;
        /** @param {{ ok: true, body: Record<string, any> } | { ok: false, status: number, error: string }} out */
        const done = (out) => {
            if (!settled) {
                settled = true;
                resolve(out);
            }
        };
        req.on('data', (/** @type {Buffer | string} */ chunk) => {
            if (settled) return;
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
            size += buf.length;
            if (size > maxBytes) {
                done({ ok: false, status: 413, error: 'Payload too large' });
                return;
            }
            chunks.push(buf);
        });
        req.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8').trim();
            if (!raw) {
                done({ ok: true, body: {} });
                return;
            }
            try {
                const parsed = JSON.parse(raw);
                done({ ok: true, body: parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {} });
            } catch {
                done({ ok: false, status: 400, error: 'Invalid JSON body' });
            }
        });
        req.on('error', () => done({ ok: false, status: 400, error: 'Request stream error' }));
    });
}

/**
 * Validates actual raster magic bytes (PNG, JPEG, WebP, GIF). Rejects SVG/HTML/unknown.
 * @param {Buffer} buf
 * @returns {string | null}
 */
function detectRasterMime(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 4) return null;
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
        return 'image/png';
    }
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
        return 'image/jpeg';
    }
    if (
        buf.length >= 12
        && buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46
        && buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
    ) {
        return 'image/webp';
    }
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) {
        return 'image/gif';
    }
    return null;
}

/**
 * Detects animated GIF, APNG (acTL chunk before IDAT), or animated WebP (ANIM/ANMF/VP8X animation bit).
 * @param {Buffer} buf
 * @param {string} mime
 * @returns {boolean}
 */
function isAnimatedRaster(buf, mime) {
    if (mime === 'image/gif') return true;
    if (mime === 'image/webp' && buf.length >= 12) {
        let offset = 12;
        while (offset + 8 <= buf.length) {
            const chunkType = buf.subarray(offset, offset + 4).toString('latin1');
            const chunkSize = buf.readUInt32LE(offset + 4);
            if (chunkType === 'ANIM' || chunkType === 'ANMF') return true;
            if (chunkType === 'VP8X' && chunkSize >= 1 && offset + 8 < buf.length) {
                if ((buf[offset + 8] & 0x02) !== 0) return true;
            }
            const nextOffset = offset + 8 + chunkSize + (chunkSize & 1);
            if (nextOffset <= offset || nextOffset > buf.length) break;
            offset = nextOffset;
        }
        return false;
    }
    if (mime === 'image/png' && buf.length >= 8) {
        let offset = 8;
        while (offset + 8 <= buf.length) {
            const chunkLen = buf.readUInt32BE(offset);
            const chunkType = buf.subarray(offset + 4, offset + 8).toString('latin1');
            if (chunkType === 'acTL') return true;
            if (chunkType === 'IDAT' || chunkType === 'IEND') break;
            const nextOffset = offset + 12 + chunkLen;
            if (chunkLen > buf.length || nextOffset <= offset) break;
            offset = nextOffset;
        }
        return false;
    }
    return false;
}

/**
 * @param {any} req
 * @param {any} res
 */
function configureSseHeadersAndSocket(req, res) {
    res.setHeader?.('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader?.('Cache-Control', 'no-cache, no-store, no-transform');
    res.setHeader?.('Connection', 'keep-alive');
    res.setHeader?.('X-Accel-Buffering', 'no');
    res.setHeader?.('X-Content-Type-Options', 'nosniff');
    req.socket?.setTimeout?.(0);
    req.socket?.setNoDelay?.(true);
    req.socket?.setKeepAlive?.(true, 15000);
    res.flushHeaders?.();
}

/**
 * @param {any} res
 * @param {string} chunk
 * @returns {boolean}
 */
function safeWriteSse(res, chunk) {
    if (!res || res.writableEnded || res.destroyed) return false;
    try {
        res.write(chunk);
        return true;
    } catch {
        return false;
    }
}

/**
 * @param {any} res
 */
function safeEndSse(res) {
    if (!res || res.writableEnded || res.destroyed) return;
    try {
        res.end();
    } catch {
        // ignore close race
    }
}

/**
 * @param {{ nonce: string, version: string }} opts
 * @returns {string}
 */
function defaultRenderLitePage({ nonce, version }) {
    const safeVersion = escapeHtml(version);
    const safeNonce = escapeHtml(nonce);
    const safeVersionJson = JSON.stringify(String(version)).replace(/</g, '\\u003c');
    return [
        '<!doctype html>',
        '<html lang="en">',
        '<head>',
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">',
        '<title>ST-LagFix Lite Companion</title>',
        `<style nonce="${safeNonce}">body{margin:0;background:#0f1117;color:#eef2f7;font-family:system-ui,-apple-system,sans-serif;padding:16px;}</style>`,
        '</head>',
        `<body><main id="app">ST-LagFix Lite Companion v${safeVersion}</main><script nonce="${safeNonce}">document.documentElement.dataset.liteVersion=${safeVersionJson};</script></body>`,
        '</html>',
    ].join('');
}

/**
 * @param {any} req
 * @returns {string}
 */
function resolveClientIp(req) {
    return String(req?.socket?.remoteAddress || req?.connection?.remoteAddress || req?.ip || 'unknown').trim() || 'unknown';
}

/**
 * @param {CompanionRoom} room
 * @param {number} now
 * @returns {{ pairToken: string, pin: string, expiresAt: number }}
 */
function mintPairCredentials(room, now) {
    const pairToken = randomBase64Url(16);
    const pin = generateSixDigitPin();
    const expiresAt = now + PAIR_TOKEN_TTL_MS;
    room.pairTokenHash = sha256Buf(pairToken);
    room.pinHash = sha256Buf(pin);
    room.pairTokenExpiresAt = expiresAt;
    room.pinFailCount = 0;
    return { pairToken, pin, expiresAt };
}

/**
 * @param {CompanionRoom} room
 * @param {number} now
 * @returns {boolean}
 */
function isHostAlive(room, now) {
    return Boolean(
        room.hostConnected
        && room.hostRes
        && !room.hostRes.writableEnded
        && !room.hostRes.destroyed
        && (now - room.hostLastSeenAt) <= HOST_LIVENESS_MS,
    );
}

/**
 * @param {CompanionRoom} room
 */
function notifyHostClientCount(room) {
    if (room.hostRes && !room.hostRes.writableEnded && !room.hostRes.destroyed) {
        safeWriteSse(room.hostRes, `event: clients\ndata: ${JSON.stringify({ count: room.sseClients.size })}\n\n`);
    }
}

/**
 * @param {CompanionRoom} room
 * @param {boolean} online
 */
function broadcastHostStatus(room, online) {
    const frame = `event: host_status\ndata: ${JSON.stringify({ online })}\n\n`;
    for (const conn of room.sseClients.values()) {
        safeWriteSse(conn.res, frame);
    }
}

/**
 * @param {CompanionRoom} room
 * @param {boolean} emitReplaced
 */
function closeHostSse(room, emitReplaced) {
    if (room.hostHbTimer) {
        clearInterval(room.hostHbTimer);
        room.hostHbTimer = null;
    }
    const prevRes = room.hostRes;
    room.hostRes = null;
    room.hostConnected = false;
    if (prevRes) {
        if (emitReplaced) {
            safeWriteSse(prevRes, 'event: host_replaced\ndata: {"reason":"superseded"}\n\n');
        }
        safeEndSse(prevRes);
    }
}

/**
 * @param {CompanionRoom} room
 * @param {SseClientConn} conn
 * @param {string | null} [finalFrame]
 */
function closeClientSse(room, conn, finalFrame = null) {
    if (conn.hbTimer) {
        clearInterval(conn.hbTimer);
        conn.hbTimer = null;
    }
    room.sseClients.delete(conn.connId);
    if (finalFrame) {
        safeWriteSse(conn.res, finalFrame);
    }
    safeEndSse(conn.res);
}

/**
 * @param {CompanionRoom} room
 * @param {string} hash
 * @param {Buffer} buf
 * @param {string} mime
 */
function putRoomMedia(room, hash, buf, mime) {
    const existing = room.mediaLru.get(hash);
    if (existing) {
        room.mediaBytes = Math.max(0, room.mediaBytes - existing.bytes);
        room.mediaLru.delete(hash);
    }
    while (
        room.mediaLru.size > 0
        && (room.mediaLru.size >= MEDIA_LRU_MAX_ENTRIES || (room.mediaBytes + buf.length) > MEDIA_LRU_MAX_BYTES)
    ) {
        const oldestHash = room.mediaLru.keys().next().value;
        if (oldestHash === undefined) break;
        const oldestEntry = room.mediaLru.get(oldestHash);
        room.mediaBytes = Math.max(0, room.mediaBytes - (oldestEntry?.bytes || 0));
        room.mediaLru.delete(oldestHash);
    }
    room.mediaLru.set(hash, {
        buf,
        mime,
        etag: `"${hash}"`,
        bytes: buf.length,
    });
    room.mediaBytes += buf.length;
}

/**
 * Wraps an async Express route handler so rejected promises never leak unhandled rejections.
 * @param {(req: any, res: any, next?: any) => Promise<any>} fn
 * @returns {(req: any, res: any, next?: any) => Promise<any>}
 */
function wrapAsyncHandler(fn) {
    return (req, res, next) => {
        const onError = typeof next === 'function'
            ? next
            : () => {
                if (!res?.writableEnded && !res?.destroyed && typeof res?.status === 'function') {
                    res.status(500).json({ ok: false, error: 'Internal relay error' });
                }
            };
        return Promise.resolve(fn(req, res)).catch(onError);
    };
}

/**
 * Creates the pure in-memory Lite Companion Server Plugin Relay.
 * @param {{
 *   isMultiUser?: boolean,
 *   loadJimp?: (() => Promise<any>) | null,
 *   renderLitePage?: ((opts: { nonce: string, version: string }) => string) | null,
 *   nowFn?: () => number,
 *   version?: string,
 * }} [options]
 */
export function createCompanionRelay({
    isMultiUser = false,
    loadJimp = null,
    renderLitePage = null,
    nowFn = () => Date.now(),
    version = '15.0.0',
} = {}) {
    /** @type {Map<string, CompanionRoom>} */
    const rooms = new Map();
    /** @type {Map<string, number[]>} */
    const ipFailures = new Map();
    let droppedDeltas = 0;
    let seqCounter = 0;

    /**
     * @param {number} [now]
     */
    function sweepIdleRooms(now = nowFn()) {
        for (const [handle, room] of rooms.entries()) {
            if (!room.hostConnected && room.sseClients.size === 0 && (now - room.lastActivityAt) > IDLE_ROOM_TTL_MS) {
                closeHostSse(room, false);
                room.sessions.clear();
                room.deltas = [];
                room.deltaBytes = 0;
                room.mediaLru.clear();
                room.mediaBytes = 0;
                room.snapshotJson = null;
                rooms.delete(handle);
            }
        }
    }

    /** @type {ReturnType<typeof setInterval> | null} */
    let idleGcTimer = setInterval(() => {
        sweepIdleRooms();
    }, IDLE_GC_INTERVAL_MS);
    /** @type {any} */ (idleGcTimer).unref?.();

    /**
     * @param {any} req
     * @returns {string | null}
     */
    function resolveUserHandle(req) {
        if (!isMultiUser) return 'default-user';
        const raw = req?.user?.profile?.handle;
        if (typeof raw !== 'string') return null;
        const clean = raw.trim();
        return clean.length > 0 ? clean : null;
    }

    /**
     * @param {string} userHandle
     * @returns {CompanionRoom}
     */
    function getOrCreateRoom(userHandle) {
        const now = nowFn();
        sweepIdleRooms(now);
        let room = rooms.get(userHandle);
        if (!room) {
            room = {
                userHandle,
                epoch: 0,
                seq: 0,
                snapshotSeq: 0,
                snapshotJson: null,
                hostId: null,
                hostTokenHash: null,
                hostRes: null,
                hostHbTimer: null,
                hostConnected: false,
                hostLastSeenAt: 0,
                lastActivityAt: now,
                pairTokenHash: null,
                pairTokenExpiresAt: 0,
                pinHash: null,
                pinRequired: false,
                pinFailCount: 0,
                sessions: new Map(),
                sseClients: new Map(),
                deltas: [],
                deltaBytes: 0,
                mediaLru: new Map(),
                mediaBytes: 0,
            };
            rooms.set(userHandle, room);
        }
        return room;
    }

    /**
     * @param {any} req
     * @param {any} res
     * @returns {CompanionRoom | null}
     */
    function authenticateHost(req, res) {
        if (!isLoopbackRequest(req)) {
            res.status(403).json({ ok: false, error: 'Loopback only' });
            return null;
        }
        const userHandle = resolveUserHandle(req);
        if (!userHandle) {
            res.status(401).json({ ok: false, error: 'Authentication required' });
            return null;
        }
        sweepIdleRooms();
        const room = rooms.get(userHandle);
        const rawCookie = getCookie(req, HOST_COOKIE_NAME);
        if (!room || !room.hostTokenHash || !rawCookie || !timingSafeHashEqual(sha256Buf(rawCookie), room.hostTokenHash)) {
            res.status(401).json({ ok: false, error: 'Invalid host session' });
            return null;
        }
        return room;
    }

    /**
     * @param {any} req
     * @param {any} res
     * @returns {{ room: CompanionRoom, session: ClientSession } | null}
     */
    function authenticateClient(req, res) {
        const userHandle = resolveUserHandle(req);
        if (!userHandle) {
            res.status(401).json({ ok: false, error: 'Authentication required' });
            return null;
        }
        const now = nowFn();
        sweepIdleRooms(now);
        const room = rooms.get(userHandle);
        const rawCookie = getCookie(req, CLIENT_COOKIE_NAME);
        if (!room || !rawCookie || room.sessions.size === 0) {
            res.status(401).json({ ok: false, error: 'Companion session required' });
            return null;
        }
        const incomingHash = sha256Buf(rawCookie);
        /** @type {ClientSession | null} */
        let matched = null;
        /** @type {string[]} */
        const expiredIds = [];
        for (const [id, sess] of room.sessions.entries()) {
            if (sess.epoch !== room.epoch || (now - sess.createdAt) > SESSION_MAX_AGE_MS) {
                expiredIds.push(id);
                continue;
            }
            if (timingSafeHashEqual(incomingHash, sess.tokenHash)) {
                matched = sess;
            }
        }
        for (const id of expiredIds) {
            room.sessions.delete(id);
        }
        if (!matched) {
            res.status(401).json({ ok: false, error: 'Invalid or expired companion session' });
            return null;
        }
        matched.lastSeenAt = now;
        return { room, session: matched };
    }

    /**
     * @param {string} ip
     * @param {number} now
     * @returns {number} retryAfterSec (0 if allowed)
     */
    function checkIpRateLimit(ip, now) {
        const list = ipFailures.get(ip);
        if (!list || list.length === 0) return 0;
        const cutoff = now - RATE_LIMIT_WINDOW_MS;
        let firstValid = 0;
        while (firstValid < list.length && list[firstValid] <= cutoff) {
            firstValid++;
        }
        if (firstValid > 0) {
            list.splice(0, firstValid);
        }
        if (list.length === 0) {
            ipFailures.delete(ip);
            return 0;
        }
        if (list.length >= RATE_LIMIT_MAX_FAILS) {
            return Math.max(1, Math.ceil((list[0] + RATE_LIMIT_WINDOW_MS - now) / 1000));
        }
        return 0;
    }

    /**
     * @param {string} ip
     * @param {number} now
     */
    function recordIpFailure(ip, now) {
        let list = ipFailures.get(ip);
        if (!list) {
            if (ipFailures.size >= RATE_LIMIT_MAX_IPS) {
                const oldestIp = ipFailures.keys().next().value;
                if (oldestIp !== undefined) ipFailures.delete(oldestIp);
            }
            list = [];
            ipFailures.set(ip, list);
        } else {
            ipFailures.delete(ip);
            ipFailures.set(ip, list);
        }
        const cutoff = now - RATE_LIMIT_WINDOW_MS;
        while (list.length > 0 && list[0] <= cutoff) {
            list.shift();
        }
        list.push(now);
    }

    /**
     * @param {{ get: Function, post: Function }} router
     */
    function mount(router) {
        router.get('/lite', (req, res) => {
            try {
                if (typeof req?.csrfToken === 'function') {
                    req.csrfToken();
                }
            } catch {
                // ignore optional csrf hook error
            }
            const nonce = crypto.randomBytes(16).toString('base64');
            const csp = [
                "default-src 'none'",
                `script-src 'nonce-${nonce}'`,
                `style-src 'nonce-${nonce}' 'unsafe-inline'`,
                "img-src 'self' https: data: blob:",
                "connect-src 'self'",
                "font-src 'self'",
                "object-src 'none'",
                "frame-src 'none'",
                "base-uri 'none'",
                "form-action 'none'",
                "frame-ancestors 'none'",
            ].join('; ');
            res.setHeader?.('Content-Type', 'text/html; charset=utf-8');
            res.setHeader?.('Cache-Control', 'no-store');
            res.setHeader?.('X-Content-Type-Options', 'nosniff');
            res.setHeader?.('Content-Security-Policy', csp);
            const html = typeof renderLitePage === 'function'
                ? renderLitePage({ nonce, version })
                : defaultRenderLitePage({ nonce, version });
            const rawAe = req?.headers?.['accept-encoding'];
            const acceptEncoding = Array.isArray(rawAe) ? rawAe.join(', ') : String(rawAe || '');
            if (/\bgzip\b(?!\s*;\s*q\s*=\s*0(?:\.0+)?\b)/i.test(acceptEncoding) && typeof res?.end === 'function') {
                const gz = zlib.gzipSync(Buffer.from(html, 'utf8'), { level: 6 });
                res.setHeader?.('Vary', 'Accept-Encoding');
                res.setHeader?.('Content-Encoding', 'gzip');
                res.setHeader?.('Content-Length', String(gz.length));
                return res.status(200).end(gz);
            }
            return res.status(200).end(html);
        });

        router.post('/lite-host-register', wrapAsyncHandler(async (req, res) => {
            if (!isLoopbackRequest(req)) {
                return res.status(403).json({ ok: false, error: 'Loopback only' });
            }
            const userHandle = resolveUserHandle(req);
            if (!userHandle) {
                return res.status(401).json({ ok: false, error: 'Authentication required' });
            }
            const parsed = await readJsonBody(req, MAX_SMALL_BODY_BYTES);
            if (!parsed.ok) {
                return res.status(parsed.status).json({ ok: false, error: parsed.error });
            }

            const now = nowFn();
            const room = getOrCreateRoom(userHandle);
            if (room.hostRes) {
                closeHostSse(room, true);
            }
            if (room.epoch === 0) {
                room.epoch = 1;
            }
            if (typeof parsed.body.pinRequired === 'boolean') {
                room.pinRequired = parsed.body.pinRequired;
            }

            const hostId = randomBase64Url(12);
            const hostToken = randomBase64Url(32);
            room.hostId = hostId;
            room.hostTokenHash = sha256Buf(hostToken);
            room.hostLastSeenAt = now;
            room.lastActivityAt = now;

            const { pairToken, pin, expiresAt } = mintPairCredentials(room, now);
            setSessionCookie(res, HOST_COOKIE_NAME, hostToken);

            return res.status(200).json({
                ok: true,
                hostId,
                pairToken,
                pin,
                pinRequired: room.pinRequired,
                expiresAt,
                epoch: room.epoch,
                clientCount: room.sseClients.size,
            });
        }));

        router.get('/lite-host-events', (req, res) => {
            const room = authenticateHost(req, res);
            if (!room) return;

            if (room.hostRes && room.hostRes !== res) {
                closeHostSse(room, true);
            }

            const now = nowFn();
            configureSseHeadersAndSocket(req, res);
            room.hostRes = res;
            room.hostConnected = true;
            room.hostLastSeenAt = now;
            room.lastActivityAt = now;

            safeWriteSse(res, 'retry: 2500\n\n');
            safeWriteSse(res, `event: clients\ndata: ${JSON.stringify({ count: room.sseClients.size })}\n\n`);
            broadcastHostStatus(room, true);

            const hbTimer = setInterval(() => {
                if (room.hostRes !== res || res.writableEnded || res.destroyed) {
                    clearInterval(hbTimer);
                    return;
                }
                safeWriteSse(res, `: hb ${nowFn()}\n\n`);
            }, SSE_HEARTBEAT_MS);
            /** @type {any} */ (hbTimer).unref?.();
            room.hostHbTimer = hbTimer;

            let cleaned = false;
            const onDisconnect = () => {
                if (cleaned) return;
                cleaned = true;
                clearInterval(hbTimer);
                if (room.hostHbTimer === hbTimer) {
                    room.hostHbTimer = null;
                }
                if (room.hostRes === res) {
                    room.hostRes = null;
                    room.hostConnected = false;
                    room.lastActivityAt = nowFn();
                    broadcastHostStatus(room, false);
                }
            };
            req.on?.('close', onDisconnect);
            res.on?.('close', onDisconnect);
        });

        router.post('/lite-host-state', wrapAsyncHandler(async (req, res) => {
            const room = authenticateHost(req, res);
            if (!room) return;

            const parsed = await readJsonBody(req, MAX_STATE_BODY_BYTES);
            if (!parsed.ok) {
                return res.status(parsed.status).json({ ok: false, error: parsed.error });
            }

            const now = nowFn();
            room.hostLastSeenAt = now;
            room.lastActivityAt = now;
            const body = parsed.body;
            const kind = typeof body.kind === 'string' ? body.kind : '';

            if (kind === 'heartbeat') {
                return res.status(200).json({ ok: true, kind: 'heartbeat' });
            }

            if (kind === 'snapshot') {
                const serialized = JSON.stringify(body);
                if (Buffer.byteLength(serialized, 'utf8') > MAX_SNAPSHOT_BYTES) {
                    return res.status(413).json({ ok: false, error: 'Snapshot exceeds 1.5 MB limit' });
                }
                room.seq += 1;
                room.snapshotSeq = room.seq;
                room.snapshotJson = serialized;
                room.deltas = [];
                room.deltaBytes = 0;

                const frame = `id: ${room.epoch}:${room.seq}\nevent: snapshot\ndata: ${serialized}\n\n`;
                let delivered = 0;
                for (const conn of room.sseClients.values()) {
                    if (safeWriteSse(conn.res, frame)) delivered++;
                }
                return res.status(200).json({ ok: true, epoch: room.epoch, seq: room.seq, delivered });
            }

            if (ALLOWED_STATE_FORWARD_KINDS.has(kind)) {
                const serialized = JSON.stringify(body);
                if (kind === 'mirror_resp' && Buffer.byteLength(serialized, 'utf8') > MAX_MIRROR_RESP_BYTES) {
                    return res.status(413).json({ ok: false, error: 'Mirror response exceeds 512 KB limit' });
                }
                const targetClientId = typeof body.targetClientId === 'string' && body.targetClientId
                    ? body.targetClientId
                    : (typeof body.clientId === 'string' && body.clientId ? body.clientId : '');
                const frame = `event: ${kind}\ndata: ${serialized}\n\n`;
                let delivered = 0;
                for (const conn of room.sseClients.values()) {
                    if (targetClientId && conn.clientId !== targetClientId) continue;
                    if (safeWriteSse(conn.res, frame)) delivered++;
                }
                return res.status(200).json({ ok: true, kind, delivered });
            }

            return res.status(400).json({ ok: false, error: 'Unsupported state kind' });
        }));

        router.post('/lite-host-delta', wrapAsyncHandler(async (req, res) => {
            const room = authenticateHost(req, res);
            if (!room) return;

            const parsed = await readJsonBody(req, MAX_DELTA_BODY_BYTES);
            if (!parsed.ok) {
                return res.status(parsed.status).json({ ok: false, error: parsed.error });
            }

            const now = nowFn();
            room.hostLastSeenAt = now;
            room.lastActivityAt = now;
            room.seq += 1;
            const eventId = `${room.epoch}:${room.seq}`;
            const dataJson = JSON.stringify(parsed.body);
            const entryBytes = Buffer.byteLength(dataJson, 'utf8');

            room.deltas.push({ id: eventId, seq: room.seq, dataJson, bytes: entryBytes });
            room.deltaBytes += entryBytes;
            while (room.deltas.length > DELTA_RING_MAX_ENTRIES || room.deltaBytes > DELTA_RING_MAX_BYTES) {
                const evicted = room.deltas.shift();
                if (!evicted) break;
                room.deltaBytes = Math.max(0, room.deltaBytes - evicted.bytes);
            }

            const frame = `id: ${eventId}\nevent: delta\ndata: ${dataJson}\n\n`;
            let delivered = 0;
            let dropped = 0;
            for (const conn of room.sseClients.values()) {
                if ((conn.res?.writableLength || 0) > CLIENT_BACKPRESSURE_BYTES) {
                    dropped++;
                    droppedDeltas++;
                    continue;
                }
                if (safeWriteSse(conn.res, frame)) {
                    conn.lastActiveAt = room.hostLastSeenAt;
                    delivered++;
                }
            }

            return res.status(200).json({ ok: true, id: eventId, seq: room.seq, delivered, dropped });
        }));

        router.post('/lite-host-media', wrapAsyncHandler(async (req, res) => {
            const room = authenticateHost(req, res);
            if (!room) return;

            const parsed = await readJsonBody(req, MAX_MEDIA_RAW_BODY_BYTES);
            if (!parsed.ok) {
                return res.status(parsed.status).json({ ok: false, error: parsed.error });
            }

            const now = nowFn();
            room.hostLastSeenAt = now;
            room.lastActivityAt = now;
            const rawInput = typeof parsed.body.base64 === 'string'
                ? parsed.body.base64
                : (typeof parsed.body.dataUri === 'string' ? parsed.body.dataUri : '');
            if (!rawInput.trim()) {
                return res.status(400).json({ ok: false, error: 'Missing base64 media payload' });
            }

            let b64 = rawInput.trim();
            const dataUriMatch = b64.match(/^data:[^;,]+;base64,([\s\S]*)$/i);
            if (dataUriMatch) {
                b64 = dataUriMatch[1];
            }
            const cleanB64 = b64.replace(/\s+/g, '');
            if (!cleanB64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleanB64)) {
                return res.status(400).json({ ok: false, error: 'Invalid base64 encoding' });
            }
            const approxDecoded = Math.floor((cleanB64.length * 3) / 4);
            if (approxDecoded > MAX_MEDIA_DECODED_BYTES + 3) {
                return res.status(413).json({ ok: false, error: 'Media exceeds 8 MB limit' });
            }

            let buf = Buffer.from(cleanB64, 'base64');
            if (buf.length === 0) {
                return res.status(400).json({ ok: false, error: 'Empty media payload' });
            }
            if (buf.length > MAX_MEDIA_DECODED_BYTES) {
                return res.status(413).json({ ok: false, error: 'Media exceeds 8 MB limit' });
            }

            let mime = detectRasterMime(buf);
            if (!mime) {
                return res.status(415).json({ ok: false, error: 'Unsupported media format' });
            }

            if (buf.length > MEDIA_RESIZE_MIN_BYTES && !isAnimatedRaster(buf, mime) && typeof loadJimp === 'function') {
                try {
                    const Jimp = await loadJimp();
                    if (Jimp && typeof Jimp.read === 'function') {
                        const image = await Jimp.read(buf);
                        const origW = Number(image?.bitmap?.width) || 0;
                        if (origW > MEDIA_RESIZE_MAX_WIDTH && typeof image.resize === 'function') {
                            image.resize({ w: MEDIA_RESIZE_MAX_WIDTH });
                        }
                        if (typeof image.getBuffer === 'function') {
                            const webpBuf = await image.getBuffer('image/webp', { quality: MEDIA_WEBP_QUALITY });
                            if (Buffer.isBuffer(webpBuf) && webpBuf.length > 0 && webpBuf.length < buf.length && detectRasterMime(webpBuf) === 'image/webp') {
                                buf = webpBuf;
                                mime = 'image/webp';
                            }
                        }
                    }
                } catch {
                    // Fall back to validated original raster bytes
                }
            }

            const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32);
            putRoomMedia(room, hash, buf, mime);

            return res.status(200).json({
                ok: true,
                hash,
                url: `/api/plugins/st-lagfix-server/lite-media?h=${hash}`,
                bytes: buf.length,
            });
        }));

        router.post('/lite-host-rotate', wrapAsyncHandler(async (req, res) => {
            const room = authenticateHost(req, res);
            if (!room) return;

            const parsed = await readJsonBody(req, MAX_SMALL_BODY_BYTES);
            if (!parsed.ok) {
                return res.status(parsed.status).json({ ok: false, error: parsed.error });
            }

            const now = nowFn();
            room.hostLastSeenAt = now;
            room.lastActivityAt = now;
            if (typeof parsed.body.pinRequired === 'boolean') {
                room.pinRequired = parsed.body.pinRequired;
            }
            const { pairToken, pin, expiresAt } = mintPairCredentials(room, now);
            return res.status(200).json({
                ok: true,
                pairToken,
                pin,
                pinRequired: room.pinRequired,
                expiresAt,
            });
        }));

        router.post('/lite-host-revoke', wrapAsyncHandler(async (req, res) => {
            const room = authenticateHost(req, res);
            if (!room) return;

            const parsed = await readJsonBody(req, MAX_SMALL_BODY_BYTES);
            if (!parsed.ok) {
                return res.status(parsed.status).json({ ok: false, error: parsed.error });
            }

            const now = nowFn();
            room.hostLastSeenAt = now;
            room.lastActivityAt = now;
            room.epoch += 1;
            room.sessions.clear();

            for (const conn of room.sseClients.values()) {
                closeClientSse(room, conn, 'event: revoked\ndata: {"reason":"revoked"}\n\n');
            }
            room.sseClients.clear();
            notifyHostClientCount(room);

            const { pairToken, pin, expiresAt } = mintPairCredentials(room, now);
            return res.status(200).json({
                ok: true,
                epoch: room.epoch,
                pairToken,
                pin,
                pinRequired: room.pinRequired,
                expiresAt,
            });
        }));

        router.post('/lite-pair', wrapAsyncHandler(async (req, res) => {
            const userHandle = resolveUserHandle(req);
            if (!userHandle) {
                return res.status(401).json({ ok: false, error: 'Authentication required' });
            }

            const now = nowFn();
            sweepIdleRooms(now);
            const ip = resolveClientIp(req);
            const retryAfter = checkIpRateLimit(ip, now);
            if (retryAfter > 0) {
                res.setHeader?.('Retry-After', String(retryAfter));
                return res.status(429).json({ ok: false, error: 'Too many pairing attempts', retryAfter });
            }

            const parsed = await readJsonBody(req, MAX_SMALL_BODY_BYTES);
            if (!parsed.ok) {
                return res.status(parsed.status).json({ ok: false, error: parsed.error });
            }

            const room = rooms.get(userHandle);
            const rawPairToken = typeof parsed.body.pairToken === 'string' ? parsed.body.pairToken.trim() : '';
            if (
                !room
                || !room.pairTokenHash
                || now >= room.pairTokenExpiresAt
                || !rawPairToken
                || !timingSafeHashEqual(sha256Buf(rawPairToken), room.pairTokenHash)
            ) {
                recordIpFailure(ip, now);
                return res.status(401).json({ ok: false, error: 'Invalid or expired pairing token' });
            }

            if (room.pinRequired) {
                const rawPin = typeof parsed.body.pin === 'string' ? parsed.body.pin.trim() : '';
                if (!rawPin) {
                    return res.status(401).json({ ok: false, error: 'PIN_REQUIRED', pinRequired: true });
                }
                if (!room.pinHash || !timingSafeHashEqual(sha256Buf(rawPin), room.pinHash)) {
                    recordIpFailure(ip, now);
                    room.pinFailCount += 1;
                    if (room.pinFailCount >= PIN_ROOM_MAX_FAILS) {
                        mintPairCredentials(room, now);
                        if (room.hostRes && !room.hostRes.writableEnded && !room.hostRes.destroyed) {
                            safeWriteSse(room.hostRes, 'event: pair_burned\ndata: {"reason":"pin_attempts_exceeded"}\n\n');
                        }
                    }
                    return res.status(401).json({ ok: false, error: 'Invalid PIN', pinRequired: true });
                }
            }

            room.lastActivityAt = now;

            const clientToken = randomBase64Url(32);
            const clientId = randomBase64Url(12);
            while (room.sessions.size >= MAX_SESSIONS_PER_ROOM) {
                const oldestKey = room.sessions.keys().next().value;
                if (oldestKey === undefined) break;
                room.sessions.delete(oldestKey);
            }
            room.sessions.set(clientId, {
                clientId,
                tokenHash: sha256Buf(clientToken),
                epoch: room.epoch,
                createdAt: now,
                lastSeenAt: now,
            });
            room.pinFailCount = 0;

            setSessionCookie(res, CLIENT_COOKIE_NAME, clientToken);
            return res.status(200).json({
                ok: true,
                epoch: room.epoch,
                hostOnline: isHostAlive(room, now),
            });
        }));

        router.get('/lite-stream', (req, res) => {
            const auth = authenticateClient(req, res);
            if (!auth) return;
            const { room, session } = auth;
            const now = nowFn();
            room.lastActivityAt = now;

            for (const existing of room.sseClients.values()) {
                if (existing.clientId === session.clientId) {
                    closeClientSse(room, existing);
                }
            }

            while (room.sseClients.size >= MAX_CONCURRENT_CLIENTS) {
                /** @type {SseClientConn | null} */
                let stalest = null;
                for (const candidate of room.sseClients.values()) {
                    if (!stalest || candidate.lastActiveAt < stalest.lastActiveAt || (candidate.lastActiveAt === stalest.lastActiveAt && candidate.connectedAt < stalest.connectedAt)) {
                        stalest = candidate;
                    }
                }
                if (!stalest) break;
                closeClientSse(room, stalest);
            }

            configureSseHeadersAndSocket(req, res);
            const connId = `${session.clientId}:${++seqCounter}`;
            /** @type {SseClientConn} */
            const conn = {
                connId,
                clientId: session.clientId,
                res,
                connectedAt: now,
                lastActiveAt: now,
                hbTimer: null,
            };
            room.sseClients.set(connId, conn);

            safeWriteSse(res, 'retry: 2500\n\n');

            const lastEventIdRaw = String(req?.headers?.['last-event-id'] || req?.query?.lastEventId || '').trim();
            let replayedDelta = false;
            const idMatch = lastEventIdRaw.match(/^(\d+):(\d+)$/);
            if (idMatch) {
                const parsedEpoch = Number(idMatch[1]);
                const parsedSeq = Number(idMatch[2]);
                if (parsedEpoch === room.epoch && Number.isInteger(parsedSeq) && parsedSeq >= room.snapshotSeq && parsedSeq <= room.seq) {
                    if (parsedSeq === room.seq) {
                        replayedDelta = true;
                    } else if (room.deltas.length > 0 && room.deltas[0].seq <= parsedSeq + 1) {
                        for (const entry of room.deltas) {
                            if (entry.seq > parsedSeq) {
                                safeWriteSse(res, `id: ${entry.id}\nevent: delta\ndata: ${entry.dataJson}\n\n`);
                            }
                        }
                        replayedDelta = true;
                    }
                }
            }

            if (!replayedDelta && room.snapshotJson !== null) {
                safeWriteSse(res, `id: ${room.epoch}:${room.snapshotSeq}\nevent: snapshot\ndata: ${room.snapshotJson}\n\n`);
            }

            safeWriteSse(res, `event: host_status\ndata: ${JSON.stringify({ online: isHostAlive(room, now) })}\n\n`);
            notifyHostClientCount(room);

            const hbTimer = setInterval(() => {
                if (!room.sseClients.has(connId) || res.writableEnded || res.destroyed) {
                    clearInterval(hbTimer);
                    return;
                }
                safeWriteSse(res, `: hb ${nowFn()}\n\n`);
            }, SSE_HEARTBEAT_MS);
            /** @type {any} */ (hbTimer).unref?.();
            conn.hbTimer = hbTimer;

            let cleaned = false;
            const onDisconnect = () => {
                if (cleaned) return;
                cleaned = true;
                clearInterval(hbTimer);
                conn.hbTimer = null;
                if (room.sseClients.delete(connId)) {
                    room.lastActivityAt = nowFn();
                    notifyHostClientCount(room);
                }
            };
            req.on?.('close', onDisconnect);
            res.on?.('close', onDisconnect);
        });

        router.post('/lite-cmd', wrapAsyncHandler(async (req, res) => {
            const auth = authenticateClient(req, res);
            if (!auth) return;
            const { room, session } = auth;

            const parsed = await readJsonBody(req, MAX_CMD_BODY_BYTES);
            if (!parsed.ok) {
                return res.status(parsed.status).json({ ok: false, error: parsed.error });
            }

            const now = nowFn();
            room.lastActivityAt = now;
            if (!isHostAlive(room, now)) {
                return res.status(503).json({ ok: false, error: 'HOST_OFFLINE' });
            }

            const cmdType = typeof parsed.body.type === 'string' ? parsed.body.type : '';
            if (!ALLOWED_CMD_TYPES.has(cmdType)) {
                return res.status(400).json({ ok: false, error: 'Invalid command type' });
            }

            const rawReqId = typeof parsed.body.reqId === 'string' ? parsed.body.reqId : '';
            const reqId = /^[a-zA-Z0-9_-]{1,64}$/.test(rawReqId) ? rawReqId : randomBase64Url(12);
            const cmdEnvelope = {
                reqId,
                clientId: session.clientId,
                type: cmdType,
                payload: parsed.body.payload ?? null,
            };

            const delivered = safeWriteSse(room.hostRes, `event: cmd\ndata: ${JSON.stringify(cmdEnvelope)}\n\n`);
            if (!delivered) {
                return res.status(503).json({ ok: false, error: 'HOST_OFFLINE' });
            }

            return res.status(202).json({ ok: true, reqId });
        }));

        router.get('/lite-media', (req, res) => {
            const auth = authenticateClient(req, res);
            if (!auth) return;
            const { room } = auth;
            room.lastActivityAt = nowFn();

            let hash = typeof req?.query?.h === 'string' ? req.query.h.trim() : '';
            if (!hash && typeof req?.url === 'string' && req.url.includes('?')) {
                try {
                    const parsedUrl = new URL(req.url, 'http://localhost');
                    hash = String(parsedUrl.searchParams.get('h') || '').trim();
                } catch {
                    hash = '';
                }
            }

            if (!/^[a-f0-9]{16,64}$/.test(hash)) {
                return res.status(400).json({ ok: false, error: 'Invalid media hash' });
            }

            const entry = room.mediaLru.get(hash);
            if (!entry) {
                return res.status(404).json({ ok: false, error: 'Media not found' });
            }

            room.mediaLru.delete(hash);
            room.mediaLru.set(hash, entry);

            res.setHeader?.('ETag', entry.etag);
            res.setHeader?.('Cache-Control', 'private, max-age=3600');
            res.setHeader?.('X-Content-Type-Options', 'nosniff');

            const inm = req?.headers?.['if-none-match'];
            if (typeof inm === 'string' && inm.trim() === entry.etag) {
                return res.status(304).end();
            }

            res.setHeader?.('Content-Type', entry.mime);
            return res.status(200).end(entry.buf);
        });
    }

    function dispose() {
        if (idleGcTimer) {
            clearInterval(idleGcTimer);
            idleGcTimer = null;
        }
        for (const room of rooms.values()) {
            closeHostSse(room, false);
            for (const conn of room.sseClients.values()) {
                closeClientSse(room, conn);
            }
            room.sessions.clear();
            room.sseClients.clear();
            room.deltas = [];
            room.deltaBytes = 0;
            room.mediaLru.clear();
            room.mediaBytes = 0;
            room.snapshotJson = null;
        }
        rooms.clear();
        ipFailures.clear();
    }

    function getStats() {
        const now = nowFn();
        sweepIdleRooms(now);
        let activeHostCount = 0;
        let activeClientCount = 0;
        let totalMediaEntries = 0;
        let totalMediaBytes = 0;
        for (const room of rooms.values()) {
            if (isHostAlive(room, now)) activeHostCount++;
            activeClientCount += room.sseClients.size;
            totalMediaEntries += room.mediaLru.size;
            totalMediaBytes += room.mediaBytes;
        }
        return {
            roomCount: rooms.size,
            activeHostCount,
            activeClientCount,
            totalMediaEntries,
            totalMediaBytes,
            droppedDeltas,
        };
    }

    return { mount, dispose, getStats };
}

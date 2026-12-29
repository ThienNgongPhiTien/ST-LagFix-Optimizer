// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// ST-LagFix v8.0.0 Sidecar (S3 Backend): Chat Delta-Save (Append / Replace-Tail / Stat) + Verified Atomic Write

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import zlib from 'node:zlib';
import {
    DEFAULT_KEEP_RECENT_MSGS,
    MobileRehydrateError,
    dehydrateChatHeaderForMobile,
    dehydrateOldChatMessageForMobile,
    hasAnyMobileRefFast,
    isMobileHydrateRequest,
    rehydrateDeltaTailLinesFromDisk,
} from './st-v15-mobile-hydrate.js';

const EMPTY_ARRAY_BUF = Buffer.from('[]', 'utf8');
const OPEN_BUF = Buffer.from('[', 'utf8');
const COMMA_BUF = Buffer.from(',', 'utf8');
const CLOSE_BUF = Buffer.from(']', 'utf8');

function sleepBriefSync(ms) {
    try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(1, ms | 0)); } catch {}
}

const fileWriteQueues = new Map();

function enqueueFileOp(filePath, taskFn) {
    const prev = fileWriteQueues.get(filePath) || Promise.resolve();
    const next = prev.catch(() => { }).then(taskFn);
    fileWriteQueues.set(filePath, next);
    next.finally(() => {
        if (fileWriteQueues.get(filePath) === next) {
            fileWriteQueues.delete(filePath);
        }
    }).catch(() => { });
    return next;
}

async function countNonEmptyJsonlLines(filePath) {
    const fd = await fs.promises.open(filePath, 'r');
    try {
        const buf = Buffer.allocUnsafe(1024 * 1024);
        let count = 0;
        let hasContentOnLine = false;
        for (; ;) {
            const { bytesRead } = await fd.read(buf, 0, buf.length, null);
            if (bytesRead <= 0) break;
            for (let i = 0; i < bytesRead; i++) {
                const b = buf[i];
                if (b === 0x0A) {
                    if (hasContentOnLine) count++;
                    hasContentOnLine = false;
                } else if (b !== 0x20 && b !== 0x09 && b !== 0x0D) {
                    hasContentOnLine = true;
                }
            }
        }
        if (hasContentOnLine) count++;
        return count;
    } finally {
        await fd.close();
    }
}

function validateJsonlLineObject(rawLine) {
    if (typeof rawLine !== 'string') return null;
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.includes('\n') || trimmed.includes('\r')) return null;
    try {
        const parsed = JSON.parse(trimmed);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
        return trimmed;
    } catch {
        return null;
    }
}

/**
 * @param {any} rl
 * @param {any} rs
 * @returns {Promise<void>}
 */
export async function closeReadStreamAndWait(rl, rs) {
    try { rl?.close(); } catch {}
    if (!rs || rs.closed) return;
    await /** @type {Promise<void>} */ (new Promise((resolve) => {
        let done = false;
        const finish = () => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            rs.off?.('close', finish);
            rs.off?.('error', finish);
            resolve();
        };
        const timer = setTimeout(finish, 2000);
        /** @type {any} */ (timer).unref?.();
        rs.once('close', finish);
        rs.once('error', finish);
        try { rs.destroy(); } catch { finish(); }
    }));
}

async function verifyAtomicChatTmp(tmpPath, expectedLines) {
    const st = await fs.promises.stat(tmpPath);
    if (!st.isFile() || st.size <= 0) {
        throw new Error('Atomic validation failed: empty temp file');
    }
    const rs = fs.createReadStream(tmpPath, { encoding: 'utf8', highWaterMark: 1024 * 1024 });
    const rl = readline.createInterface({
        input: rs,
        crlfDelay: Infinity,
    });
    let lineCount = 0;
    let firstLine = null;
    let lastLine = null;
    try {
        for await (const line of rl) {
            const tr = line.trim();
            if (!tr) continue;
            if (lineCount === 0) firstLine = tr;
            lastLine = tr;
            lineCount++;
        }
    } finally {
        await closeReadStreamAndWait(rl, rs);
    }
    if (lineCount !== expectedLines) {
        throw new Error(`Atomic validation failed: line count mismatch (${lineCount} !== ${expectedLines})`);
    }
    const hdr = JSON.parse(firstLine);
    if (!hdr || typeof hdr !== 'object' || (!hdr.chat_metadata && hdr.user_name === undefined)) {
        throw new Error('Atomic validation failed: invalid header line 0');
    }
    const tailObj = JSON.parse(lastLine);
    if (!tailObj || typeof tailObj !== 'object' || Array.isArray(tailObj)) {
        throw new Error('Atomic validation failed: invalid trailing line');
    }
    return st.size;
}

async function renameWithRetry(tmpPath, destPath, maxAttempts = 8) {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
            await fs.promises.rename(tmpPath, destPath);
            return;
        } catch (rnErr) {
            const code = rnErr?.code;
            if (attempt < maxAttempts - 1 && (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES')) {
                if (attempt === 1) {
                    await fs.promises.chmod(destPath, 0o666).catch(() => {});
                }
                await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));
                continue;
            }
            throw rnErr;
        }
    }
}

/**
 * @param {Record<string, any>} params
 * @param {Record<string, any>} deps
 * @returns {Promise<{ status: number, payload: Record<string, any> }>}
 */
export async function processChatDeltaSave(params, deps) {
    const {
        op,
        chatFilePath,
        cardName,
        backupDirectory,
        integritySlug,
        force = false,
        expectedSize,
        expectedLines,
        fromLine,
        lines,
    } = params;

    if (op === 'stat') {
        if (!fs.existsSync(chatFilePath)) {
            return { status: 200, payload: { ok: true, exists: false, diskSize: 0, totalLines: 0 } };
        }
        const st = await fs.promises.stat(chatFilePath);
        const totalLines = await countNonEmptyJsonlLines(chatFilePath);
        return { status: 200, payload: { ok: true, exists: true, diskSize: st.size, totalLines } };
    }

    if (op !== 'append' && op !== 'replace_tail') {
        return { status: 400, payload: { error: 'Unsupported delta op' } };
    }

    if (!Array.isArray(lines) || lines.length === 0) {
        return { status: 400, payload: { error: 'Delta lines must be a non-empty array' } };
    }

    const validLines = [];
    for (let i = 0; i < lines.length; i++) {
        const clean = validateJsonlLineObject(lines[i]);
        if (!clean) {
            return { status: 400, payload: { error: `Invalid JSONL object at delta index ${i}` } };
        }
        validLines.push(clean);
    }

    const runQueued = typeof deps.enqueueFileOp === 'function' ? deps.enqueueFileOp : enqueueFileOp;
    return await runQueued(chatFilePath, async () => {
        const hasMobileRefs = validLines.some((ln) => hasAnyMobileRefFast(ln));
        if (op === 'append' && hasMobileRefs) {
            return {
                status: 409,
                payload: { error: 'Cannot append dehydrated mobile references', code: 'MOBILE_REHYDRATE_CONFLICT' },
            };
        }

        if (!fs.existsSync(chatFilePath)) {
            return {
                status: 409,
                payload: {
                    ok: false,
                    needFullSave: true,
                    reason: 'missing_file',
                    ...(hasMobileRefs ? { code: 'MOBILE_REHYDRATE_CONFLICT' } : {}),
                },
            };
        }

        let effectiveLines = validLines;
        if (op === 'replace_tail' && hasMobileRefs) {
            try {
                const rehydrated = await rehydrateDeltaTailLinesFromDisk(validLines, fromLine, chatFilePath);
                effectiveLines = rehydrated.lines;
            } catch (err) {
                if (err instanceof MobileRehydrateError || err?.statusCode === 409) {
                    return {
                        status: 409,
                        payload: { error: err.message, code: err.code || 'MOBILE_REHYDRATE_CONFLICT' },
                    };
                }
                throw err;
            }
        }

        if (!force && typeof deps.checkChatIntegrity === 'function') {
            let okIntegrity = false;
            if (deps.checkChatIntegrity.length >= 3) {
                const before = fs.statSync(chatFilePath, { bigint: true, throwIfNoEntry: false });
                const valid = await deps.checkChatIntegrity(chatFilePath, integritySlug, before);
                const after = fs.statSync(chatFilePath, { bigint: true, throwIfNoEntry: false });
                okIntegrity = Boolean(
                    valid &&
                    before?.ino === after?.ino &&
                    before?.mtimeNs === after?.mtimeNs &&
                    before?.size === after?.size,
                );
            } else {
                okIntegrity = Boolean(await deps.checkChatIntegrity(chatFilePath, integritySlug));
            }
            if (!okIntegrity) {
                return { status: 400, payload: { error: 'integrity' } };
            }
        }

        const st = await fs.promises.stat(chatFilePath);
        if (!Number.isFinite(expectedSize) || st.size !== expectedSize) {
            return {
                status: 409,
                payload: { ok: false, needFullSave: true, reason: 'size_mismatch', actualSize: st.size },
            };
        }

        if (op === 'append') {
            if (!Number.isInteger(expectedLines) || expectedLines < 1) {
                return { status: 409, payload: { ok: false, needFullSave: true, reason: 'invalid_expected_lines' } };
            }
            const tmpPath = `${chatFilePath}.st8.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}.tmp`;
            let fh = null;
            let renamed = false;
            try {
                await fs.promises.copyFile(chatFilePath, tmpPath);
                fh = await fs.promises.open(tmpPath, 'r+');
                let needsNl = false;
                if (st.size > 0) {
                    const tailByte = Buffer.allocUnsafe(1);
                    await fh.read(tailByte, 0, 1, st.size - 1);
                    needsNl = tailByte[0] !== 0x0A;
                }
                const payloadBuf = Buffer.from((needsNl ? '\n' : '') + validLines.join('\n'), 'utf8');
                await fh.write(payloadBuf, 0, payloadBuf.length, st.size);
                await fh.sync();
                await fh.close();
                fh = null;
                const tmpSt = await fs.promises.stat(tmpPath);
                if (tmpSt.size !== st.size + payloadBuf.length) {
                    throw new Error(`Atomic append size mismatch (${tmpSt.size} !== ${st.size + payloadBuf.length})`);
                }
                await renameWithRetry(tmpPath, chatFilePath);
                renamed = true;
                const totalLines = expectedLines + validLines.length;
                deps.invalidateChatRamCaches?.(chatFilePath);
                deps.backupLargeChatAsync?.(
                    backupDirectory,
                    cardName,
                    chatFilePath,
                    tmpSt.size > 48 * 1024 * 1024 ? 30000 : (deps.throttleInterval || 10000),
                );
                return {
                    status: 200,
                    payload: { ok: true, op: 'append', diskSize: tmpSt.size, totalLines },
                };
            } finally {
                if (fh) {
                    try { await fh.close(); } catch { }
                }
                if (!renamed) {
                    try {
                        if (fs.existsSync(tmpPath)) await fs.promises.unlink(tmpPath);
                    } catch { }
                }
            }
        }

        // op === 'replace_tail'
        if (!Number.isInteger(fromLine) || fromLine < 1 || !Number.isInteger(expectedLines) || fromLine > expectedLines) {
            return { status: 409, payload: { ok: false, needFullSave: true, reason: 'invalid_from_line' } };
        }

        const tmpPath = `${chatFilePath}.st8.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}.tmp`;
        const outFh = await fs.promises.open(tmpPath, 'w');
        let rs = null;
        let rl = null;
        let preserved = 0;
        let outClosed = false;
        let renamed = false;
        try {
            rs = fs.createReadStream(chatFilePath, { encoding: 'utf8', highWaterMark: 1024 * 1024 });
            rl = readline.createInterface({
                input: rs,
                crlfDelay: Infinity,
            });
            let needSep = false;
            for await (const line of rl) {
                const tr = line.trim();
                if (!tr) continue;
                if (preserved >= fromLine) break;
                const chunk = (needSep ? '\n' : '') + tr;
                await outFh.write(chunk, null, 'utf8');
                needSep = true;
                preserved++;
            }
            await closeReadStreamAndWait(rl, rs);
            rl = null;
            rs = null;
            if (preserved !== fromLine) {
                await outFh.close();
                outClosed = true;
                return { status: 409, payload: { ok: false, needFullSave: true, reason: 'line_count_mismatch' } };
            }
            const tailChunk = (needSep ? '\n' : '') + effectiveLines.join('\n');
            await outFh.write(tailChunk, null, 'utf8');
            await outFh.sync();
            await outFh.close();
            outClosed = true;

            const targetLines = fromLine + effectiveLines.length;
            const validatedBytes = await verifyAtomicChatTmp(tmpPath, targetLines);
            if (!force && st.size >= 4096 && expectedLines >= 4 && targetLines <= 2 && validatedBytes < st.size * 0.4) {
                if (deps.guardChatSizeDrop) {
                    const safeKey = typeof deps.getBackupKey === 'function' ? deps.getBackupKey(cardName) : cardName;
                    deps.guardChatSizeDrop(chatFilePath, '', new Array(targetLines), backupDirectory, safeKey, deps.generateTimestamp?.() || String(Date.now()), { newBytes: validatedBytes });
                }
                return { status: 400, payload: { error: 'integrity' } };
            }
            if (st.size >= 4096 && validatedBytes < st.size * 0.4 && deps.guardChatSizeDrop) {
                const safeKey = typeof deps.getBackupKey === 'function' ? deps.getBackupKey(cardName) : cardName;
                deps.guardChatSizeDrop(chatFilePath, '', new Array(targetLines), backupDirectory, safeKey, deps.generateTimestamp?.() || String(Date.now()), { newBytes: validatedBytes });
            }
            await renameWithRetry(tmpPath, chatFilePath);
            renamed = true;
            deps.invalidateChatRamCaches?.(chatFilePath);
            deps.backupLargeChatAsync?.(
                backupDirectory,
                cardName,
                chatFilePath,
                validatedBytes > 48 * 1024 * 1024 ? 30000 : (deps.throttleInterval || 10000),
            );
            return {
                status: 200,
                payload: { ok: true, op: 'replace_tail', diskSize: validatedBytes, totalLines: targetLines },
            };
        } finally {
            await closeReadStreamAndWait(rl, rs);
            if (!outClosed) {
                try { await outFh.close(); } catch { }
            }
            if (!renamed) {
                try {
                    if (fs.existsSync(tmpPath)) await fs.promises.unlink(tmpPath);
                } catch { }
            }
        }
    });
}

const activePrewarmByUser = new Set();

/**
 * @param {{ post?: Function }} router
 * @param {Record<string, any>} deps
 */
export function registerV8ChatDeltaRoute(router, deps) {
    if (!router || typeof router.post !== 'function') return;
    router.post('/st-v8-prewarm', async function (request, response) {
        const handle = String(request.user?.profile?.handle || 'default');
        if (activePrewarmByUser.has(handle)) {
            return response.json({ ok: true, prewarmed: false, busy: true });
        }
        activePrewarmByUser.add(handle);
        try {
            const rawAvatar = String(request.body?.avatar_url || '').trim();
            if (!rawAvatar || rawAvatar.includes('..') || rawAvatar.includes('/') || rawAvatar.includes('\\') || path.basename(rawAvatar) !== rawAvatar) {
                return response.status(400).json({ error: 'Invalid avatar_url' });
            }
            const cardName = rawAvatar.replace(/\.png$/i, '');
            const rawFile = String(request.body?.file_name || '').trim();
            const safeFile = deps.sanitize(rawFile.replace(/\.jsonl$/i, '') + '.jsonl');
            if (!cardName || !safeFile) {
                return response.status(400).json({ error: 'Invalid file_name' });
            }
            const chatFilePath = path.join(request.user.directories.chats, cardName, safeFile);
            if (!deps.isPathUnderParent(request.user.directories.chats, chatFilePath)) {
                return response.sendStatus(400);
            }
            if (!fs.existsSync(chatFilePath)) {
                return response.json({ ok: true, prewarmed: false, missing: true });
            }
            const st = await fs.promises.stat(chatFilePath);
            if (!st.isFile() || st.size === 0 || st.size > 64 * 1024 * 1024) {
                return response.json({ ok: true, prewarmed: false, skippedSize: st.size });
            }
            if (typeof deps.prewarmChatAsync === 'function') {
                await deps.prewarmChatAsync(chatFilePath);
            } else {
                deps.getChatJsonBufCached?.(chatFilePath);
            }
            return response.json({ ok: true, prewarmed: true, bytes: st.size });
        } catch (err) {
            return response.status(500).json({ error: err?.message || 'Prewarm error' });
        } finally {
            activePrewarmByUser.delete(handle);
        }
    });
    router.post('/st-v8-delta', async function (request, response) {
        try {
            const rawAvatar = String(request.body?.avatar_url || '').trim();
            if (!rawAvatar || rawAvatar.includes('..') || rawAvatar.includes('/') || rawAvatar.includes('\\') || path.basename(rawAvatar) !== rawAvatar) {
                return response.status(400).json({ error: 'Invalid avatar_url' });
            }
            const cardName = rawAvatar.replace(/\.png$/i, '');
            const rawFile = String(request.body?.file_name || '').trim();
            const safeFile = deps.sanitize(rawFile.replace(/\.jsonl$/i, '') + '.jsonl');
            if (!cardName || !safeFile) {
                return response.status(400).json({ error: 'Invalid file_name' });
            }
            const dirPath = path.join(request.user.directories.chats, cardName);
            const chatFilePath = path.join(dirPath, safeFile);
            if (!deps.isPathUnderParent(request.user.directories.chats, chatFilePath)) {
                return response.sendStatus(400);
            }

            const res = await processChatDeltaSave({
                op: request.body?.op,
                chatFilePath,
                cardName,
                backupDirectory: request.user.directories.backups,
                integritySlug: request.body?.integrity,
                force: Boolean(request.body?.force),
                expectedSize: Number(request.body?.expected_size),
                expectedLines: Number(request.body?.expected_lines),
                fromLine: Number(request.body?.from_line),
                lines: request.body?.lines,
            }, deps);

            return response.status(res.status).json(res.payload);
        } catch (err) {
            console.error('[ST-LagFix v8 chat delta]', err);
            return response.status(500).json({ error: err?.message || 'Chat delta save error' });
        }
    });
}

/**
 * @returns {Record<string, any> | null | undefined}
 */
export function getSavedServerRamCfg() {
    if (globalThis.__ST_SERVER_RAM_CFG__ !== undefined) return globalThis.__ST_SERVER_RAM_CFG__;
    try {
        const cfgPath = path.join(process.cwd(), 'st-server-ram.json');
        globalThis.__ST_SERVER_RAM_CFG__ = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, 'utf8')) : null;
    } catch {
        globalThis.__ST_SERVER_RAM_CFG__ = null;
    }
    return globalThis.__ST_SERVER_RAM_CFG__;
}

/**
 * @param {Map<string, any>} cache
 * @param {{
 *   hasZstd?: boolean,
 *   zstdOpts?: any,
 *   currentBytes?: number,
 *   targetMaxBytes?: number,
 *   keepHot?: number,
 *   minEntryBytes?: number,
 * }} [options]
 * @returns {{ totalBytes: number, compressedCount: number, savedBytes: number }}
 */
export function compressColdHotChatEntries(cache, {
    hasZstd,
    zstdOpts,
    currentBytes = 0,
    targetMaxBytes = 0,
    keepHot = 1,
    minEntryBytes = 131072,
} = {}) {
    let totalBytes = currentBytes;
    let compressedCount = 0;
    let savedBytes = 0;
    if (!hasZstd || cache.size <= keepHot) {
        return { totalBytes, compressedCount, savedBytes };
    }
    let idx = 0;
    const limitIdx = cache.size - keepHot;
    for (const [, entry] of cache) {
        if (totalBytes <= targetMaxBytes || idx >= limitIdx) break;
        idx++;
        if (!entry || entry.zstd || entry.bytes < minEntryBytes) continue;
        const srcBuf = entry.jsonBuf || (typeof entry.json === 'string' ? Buffer.from(entry.json, 'utf8') : null);
        if (!srcBuf) continue;
        try {
            const zBuf = zlib.zstdCompressSync(srcBuf, zstdOpts);
            if (zBuf && zBuf.length > 0 && zBuf.length < entry.bytes * 0.72) {
                const saved = entry.bytes - zBuf.length;
                entry.rawBytes = entry.bytes;
                entry.bytes = zBuf.length;
                entry.zstd = true;
                entry.zBuf = zBuf;
                entry.buf = zBuf;
                entry.jsonBuf = null;
                entry.json = null;
                totalBytes = Math.max(0, totalBytes - saved);
                compressedCount++;
                savedBytes += saved;
            }
        } catch {}
    }
    return { totalBytes, compressedCount, savedBytes };
}

/**
 * @param {Buffer} rawBuf
 * @returns {Buffer | null}
 */
export function jsonlBufToJsonArrayBuf(rawBuf) {
    if (!Buffer.isBuffer(rawBuf) || rawBuf.length === 0) return EMPTY_ARRAY_BUF;
    const parts = [OPEN_BUF];
    const len = rawBuf.length;
    let pos = (len >= 3 && rawBuf[0] === 0xEF && rawBuf[1] === 0xBB && rawBuf[2] === 0xBF) ? 3 : 0;
    let hasAny = false;
    while (pos < len) {
        let nl = rawBuf.indexOf(0x0A, pos);
        if (nl === -1) nl = len;
        let s = pos;
        let e = nl;
        while (s < e && (rawBuf[s] === 0x20 || rawBuf[s] === 0x09 || rawBuf[s] === 0x0D)) s++;
        while (e > s && (rawBuf[e - 1] === 0x20 || rawBuf[e - 1] === 0x09 || rawBuf[e - 1] === 0x0D)) e--;
        if (e > s) {
            if (rawBuf[s] !== 0x7B || rawBuf[e - 1] !== 0x7D) return null;
            if (hasAny) parts.push(COMMA_BUF);
            parts.push(rawBuf.subarray(s, e));
            hasAny = true;
        }
        pos = nl + 1;
    }
    if (!hasAny) return EMPTY_ARRAY_BUF;
    parts.push(CLOSE_BUF);
    return Buffer.concat(parts);
}

/**
 * @param {string} rawText
 * @returns {string | null}
 */
export function jsonlTextToJsonArray(rawText) {
    if (!rawText) return null;
    const rawLines = rawText.split('\n');
    const parts = [];
    for (let i = 0; i < rawLines.length; i++) {
        let ln = rawLines[i];
        if (ln.endsWith('\r')) ln = ln.slice(0, -1);
        const tr = ln.trim();
        if (!tr) continue;
        if (!tr.startsWith('{') || !tr.endsWith('}')) return null;
        parts.push(tr);
    }
    return '[' + parts.join(',') + ']';
}

/**
 * @param {string} chatFilePath
 * @param {((line: string) => any) | null} [tryParseFn]
 * @returns {Buffer}
 */
export function jsonlFileToJsonArrayBuf(chatFilePath, tryParseFn = null) {
    let rawBuf;
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            rawBuf = fs.readFileSync(chatFilePath);
            break;
        } catch (readErr) {
            if (readErr?.code === 'ENOENT') return EMPTY_ARRAY_BUF;
            const isRetryable = readErr?.code === 'EBUSY' || readErr?.code === 'EPERM' || readErr?.code === 'EACCES' || readErr?.code === 'EMFILE';
            if (attempt < 2 && isRetryable) {
                sleepBriefSync(15 * (attempt + 1));
                continue;
            }
            throw readErr;
        }
    }
    if (!rawBuf || rawBuf.length === 0) return EMPTY_ARRAY_BUF;
    const fast = jsonlBufToJsonArrayBuf(rawBuf);
    if (fast !== null) return fast;
    const parsedLines = rawBuf.toString('utf8').split('\n');
    const outArr = [];
    const parse = typeof tryParseFn === 'function' ? tryParseFn : JSON.parse;
    for (let i = 0; i < parsedLines.length; i++) {
        const ln = parsedLines[i].trim();
        if (!ln) continue;
        try {
            const obj = parse(ln);
            if (obj) outArr.push(obj);
        } catch {}
    }
    return Buffer.from(JSON.stringify(outArr), 'utf8');
}

/**
 * @param {string} pathToFile
 * @param {number} fileSize
 * @param {boolean} withMetadata
 * @returns {Promise<{ itemCounter: number, firstLine: string, lastLine: string } | null>}
 */
export async function scanLargeChatFile(pathToFile, fileSize, withMetadata) {
    const CHUNK_SIZE = 1024 * 1024;
    let fh;
    try {
        fh = await fs.promises.open(pathToFile, 'r');
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
    try {
        const tailLen = Math.min(64, fileSize);
        const tailBuf = Buffer.allocUnsafe(tailLen);
        const tailRes = await fh.read(tailBuf, 0, tailLen, fileSize - tailLen);
        let end = fileSize;
        let tPos = tailRes.bytesRead;
        while (tPos > 0 && (tailBuf[tPos - 1] === 0x0A || tailBuf[tPos - 1] === 0x0D)) {
            tPos--;
            end--;
        }
        if (end <= 0) return null;
        const chunk = Buffer.allocUnsafe(CHUNK_SIZE);
        let offset = 0;
        let itemCounter = 1;
        let firstNl = -1;
        let lastNl = -1;
        while (offset < end) {
            const toRead = Math.min(CHUNK_SIZE, end - offset);
            const rd = await fh.read(chunk, 0, toRead, offset);
            if (rd.bytesRead <= 0) break;
            let p = 0;
            while ((p = chunk.indexOf(0x0A, p)) !== -1 && p < rd.bytesRead) {
                const absPos = offset + p;
                if (firstNl === -1) firstNl = absPos;
                lastNl = absPos;
                itemCounter++;
                p++;
            }
            offset += rd.bytesRead;
        }
        let firstLine = '';
        if (withMetadata) {
            const firstEnd = firstNl === -1 ? end : firstNl;
            const fBuf = Buffer.allocUnsafe(Math.min(firstEnd, end));
            if (fBuf.length > 0) {
                let fRead = 0;
                while (fRead < fBuf.length) {
                    const r = await fh.read(fBuf, fRead, fBuf.length - fRead, fRead);
                    if (r.bytesRead <= 0) break;
                    fRead += r.bytesRead;
                }
                if (fRead > 0 && fBuf[fRead - 1] === 0x0D) fRead--;
                firstLine = fBuf.toString('utf8', 0, fRead);
            }
        }
        const lastStart = lastNl === -1 ? 0 : lastNl + 1;
        const lastLen = Math.max(0, end - lastStart);
        let lastLine = '';
        if (lastLen > 0) {
            const lBuf = Buffer.allocUnsafe(lastLen);
            let lRead = 0;
            while (lRead < lastLen) {
                const r = await fh.read(lBuf, lRead, lastLen - lRead, lastStart + lRead);
                if (r.bytesRead <= 0) break;
                lRead += r.bytesRead;
            }
            lastLine = lBuf.toString('utf8', 0, lRead);
        }
        return { itemCounter, firstLine, lastLine };
    } finally {
        try { await fh.close(); } catch {}
    }
}

/**
 * @param {any} ws
 * @param {string | Uint8Array} chunk
 * @returns {Promise<void>}
 */
export function streamWriteChunk(ws, chunk) {
    if (!ws || ws.destroyed) return Promise.resolve();
    if (ws.write(chunk)) return Promise.resolve();
    if (ws.destroyed) return Promise.resolve();
    return /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
        const onDrain = () => { cleanup(); resolve(); };
        const onClose = () => { cleanup(); resolve(); };
        const onErr = (err) => { cleanup(); reject(err); };
        const cleanup = () => {
            ws.off?.('drain', onDrain);
            ws.off?.('close', onClose);
            ws.off?.('error', onErr);
        };
        ws.once('drain', onDrain);
        ws.once('close', onClose);
        ws.once('error', onErr);
    }));
}

/**
 * @param {any} ws
 * @returns {Promise<void>}
 */
export async function closeWriteStreamAndWait(ws) {
    if (!ws) return;
    if (!ws.writableEnded) {
        await /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
            const onErr = (err) => { ws.off?.('finish', onFinish); reject(err); };
            const onFinish = () => { ws.off?.('error', onErr); resolve(); };
            ws.once('error', onErr);
            ws.once('finish', onFinish);
            ws.end();
        }));
    }
    if (!ws.closed) {
        await /** @type {Promise<void>} */ (new Promise((resolve) => {
            const done = () => { clearTimeout(timer); resolve(); };
            const timer = setTimeout(done, 2000);
            /** @type {any} */ (timer).unref?.();
            ws.once('close', done);
        }));
    }
}

/**
 * @param {any} request
 * @returns {boolean}
 */
function isLoopbackRequest(request) {
    if (!request) return true;
    const hostHdr = String(request.headers?.host || '').trim().toLowerCase();
    let hostName = '';
    if (hostHdr.startsWith('[')) {
        const bracketEnd = hostHdr.indexOf(']');
        hostName = bracketEnd > 0 ? hostHdr.slice(0, bracketEnd + 1) : hostHdr;
    } else {
        hostName = hostHdr.split(':')[0];
    }
    const remoteAddr = String(request.ip || request.socket?.remoteAddress || request.connection?.remoteAddress || '').trim().toLowerCase();
    const isLoopHost = hostName === '127.0.0.1' || hostName === 'localhost' || hostName === '[::1]' || hostName === '::1';
    const isLoopIp = !remoteAddr || remoteAddr === '127.0.0.1' || remoteAddr === '::1' || remoteAddr === '::ffff:127.0.0.1';
    if (hostName && !isLoopHost) return false;
    return isLoopIp;
}

/**
 * @param {any} request
 * @param {string} targetToken
 * @returns {boolean}
 */
function acceptsEncoding(request, targetToken) {
    const hdr = request?.headers?.['accept-encoding'];
    const raw = (Array.isArray(hdr) ? hdr.join(',') : String(hdr || '')).toLowerCase();
    if (!raw) return false;
    for (const part of raw.split(',')) {
        const [token, ...params] = part.trim().split(';');
        if (token.trim() !== targetToken) continue;
        const qParam = params.find((p) => /^q\s*=/.test(p.trim()));
        if (qParam) {
            const qVal = Number(qParam.split('=')[1]);
            if (!Number.isFinite(qVal) || qVal <= 0) return false;
        }
        return true;
    }
    return false;
}

/**
 * @param {any} request
 * @returns {boolean}
 */
function acceptsZstdEncoding(request) {
    return acceptsEncoding(request, 'zstd');
}

/**
 * @param {any} request
 * @returns {boolean}
 */
export function acceptsGzipEncoding(request) {
    return acceptsEncoding(request, 'gzip');
}

/**
 * @param {any} response
 * @param {string} headerName
 * @param {string} token
 */
function appendVaryHeader(response, headerName, token) {
    const existing = typeof response.getHeader === 'function' ? String(response.getHeader(headerName) || '') : '';
    if (!existing) {
        response.setHeader(headerName, token);
        return;
    }
    if (!existing.toLowerCase().split(',').map((s) => s.trim()).includes(token.toLowerCase())) {
        response.setHeader(headerName, `${existing}, ${token}`);
    }
}

/**
 * @param {any} response
 * @param {string} chatFilePath
 * @param {number} fileSize
 * @param {{ request?: any, disableZstd?: boolean }} [options]
 * @returns {Promise<void>}
 */
export async function streamNdjsonChatResponse(response, chatFilePath, fileSize, options = {}) {
    try { response.setTimeout(0); } catch {}
    response.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    response.setHeader('X-ST-Chat-Bytes', String(fileSize));

    const req = options?.request;
    const disableZstd = Boolean(options?.disableZstd) || process.env.ST_LAGFIX_DISABLE_LAN_ZSTD === '1';
    const isLan = !isLoopbackRequest(req);
    const useZstd = !disableZstd
        && typeof zlib.createZstdCompress === 'function'
        && isLan
        && acceptsZstdEncoding(req);
    const useGzip = !disableZstd
        && !useZstd
        && typeof zlib.createGzip === 'function'
        && isLan
        && acceptsGzipEncoding(req);

    let isAborted = false;
    let compressor = null;
    let compressorEnded = false;
    /** @type {any} */
    let compressorError = null;
    /** @type {any} */
    let readError = null;
    let waitingForDrain = false;
    /** @type {Promise<void> | null} */
    let compressorDone = null;

    const destroyCompressor = () => {
        if (!compressor) return;
        const active = compressor;
        compressor = null;
        try { active.unpipe?.(response); } catch {}
        try { if (!active.destroyed) active.destroy(); } catch {}
    };

    const encoding = useZstd ? 'zstd' : (useGzip ? 'gzip' : '');
    if (encoding) {
        try {
            if (useZstd) {
                const zstdOpts = zlib.constants?.ZSTD_c_compressionLevel !== undefined
                    ? { params: { [zlib.constants.ZSTD_c_compressionLevel]: 1 } }
                    : undefined;
                compressor = zlib.createZstdCompress(zstdOpts);
            } else {
                compressor = zlib.createGzip({ level: 1 });
            }
        } catch (err) {
            compressorError = err;
            compressor = null;
        }
        if (compressor) {
            response.setHeader('Content-Encoding', encoding);
            appendVaryHeader(response, 'Vary', 'Accept-Encoding');
        }
    }

    if (compressorError) {
        if (!response.headersSent && !response.writableEnded) {
            try { response.removeHeader?.('Content-Encoding'); } catch {}
            try { response.removeHeader?.('Vary'); } catch {}
            try { response.setHeader('Content-Type', 'application/json; charset=utf-8'); } catch {}
            if (typeof response.status === 'function' && typeof response.json === 'function') {
                response.status(503).json({ error: 'Temporary chat read error' });
            } else {
                response.statusCode = 503;
                response.end(JSON.stringify({ error: 'Temporary chat read error' }));
            }
        } else if (!response.destroyed && !response.writableEnded) {
            try { response.destroy?.(compressorError); } catch {}
        }
        return;
    }

    /** @type {any} */
    let rs = null;
    /** @type {any} */
    let rl = null;
    const onClose = () => {
        isAborted = true;
        try { rl?.close(); } catch {}
        try { rs?.destroy(); } catch {}
        destroyCompressor();
    };
    const onDrain = () => {
        waitingForDrain = false;
        try { compressor?.resume?.(); } catch {}
    };

    try {
        const useMobileHydrate = isMobileHydrateRequest(req);
        let dehydrateMsgCutoff = -1;
        if (useMobileHydrate) {
            const totalLines = await countNonEmptyJsonlLines(chatFilePath);
            dehydrateMsgCutoff = Math.max(0, totalLines - 1) - DEFAULT_KEEP_RECENT_MSGS;
        }
        rs = fs.createReadStream(chatFilePath, { encoding: 'utf8', highWaterMark: 1024 * 1024 });
        rl = readline.createInterface({ input: rs, crlfDelay: Infinity });
        response.once('close', onClose);
        rs.on('error', (err) => {
            readError = err;
            isAborted = true;
            try { rl?.close(); } catch {}
            destroyCompressor();
        });

        if (compressor) {
            compressorDone = new Promise((resolve) => {
                const done = () => resolve();
                compressor.once('end', done);
                compressor.once('close', done);
            });
            compressor.on('error', (err) => {
                compressorError = err;
                isAborted = true;
                try { rl?.close(); } catch {}
                try { rs?.destroy(); } catch {}
                destroyCompressor();
            });
            compressor.on('data', (chunk) => {
                if (isAborted || response.destroyed || response.writableEnded) {
                    isAborted = true;
                    destroyCompressor();
                    return;
                }
                try {
                    const ok = response.write(chunk);
                    if (ok === false && !isAborted && compressor && !compressor.destroyed) {
                        compressor.pause();
                        if (!waitingForDrain) {
                            waitingForDrain = true;
                            response.once('drain', onDrain);
                        }
                    }
                } catch {
                    isAborted = true;
                    destroyCompressor();
                }
            });
        }

        let lineIdx = 0;
        for await (const line of rl) {
            if (isAborted || response.destroyed || response.writableEnded) break;
            const tr = line.trim();
            if (!tr) continue;
            let outLine = tr;
            if (useMobileHydrate) {
                try {
                    if (lineIdx === 0) {
                        const hdrObj = JSON.parse(tr);
                        const res = dehydrateChatHeaderForMobile(hdrObj);
                        if (res.dehydratedCount > 0) outLine = JSON.stringify(res.obj);
                    } else {
                        const msgIdx = lineIdx - 1;
                        if (msgIdx < dehydrateMsgCutoff) {
                            const msgObj = JSON.parse(tr);
                            const res = dehydrateOldChatMessageForMobile(msgObj, msgIdx);
                            if (res.dehydratedCount > 0) outLine = JSON.stringify(res.obj);
                        }
                    }
                } catch {}
            }
            lineIdx++;
            const payload = outLine + '\n';
            if (compressor) {
                if (compressor.destroyed) break;
                await streamWriteChunk(compressor, payload);
            } else {
                await streamWriteChunk(response, payload);
            }
        }
        if (compressor && !isAborted && !readError && !compressorError && !compressor.destroyed) {
            compressorEnded = true;
            compressor.end();
            await compressorDone;
        }
    } catch (err) {
        if (!readError && !compressorError) {
            readError = err;
        }
        isAborted = true;
    } finally {
        waitingForDrain = false;
        response.off?.('close', onClose);
        response.off?.('drain', onDrain);
        try { rl?.close(); } catch {}
        try { rs?.destroy(); } catch {}
        if (isAborted || !compressorEnded || readError || compressorError) {
            destroyCompressor();
        }
    }

    const streamErr = readError || compressorError;
    if (streamErr) {
        if (!response.headersSent && !response.writableEnded) {
            try { response.removeHeader?.('Content-Encoding'); } catch {}
            try { response.removeHeader?.('Vary'); } catch {}
            try { response.setHeader('Content-Type', 'application/json; charset=utf-8'); } catch {}
            if (typeof response.status === 'function' && typeof response.json === 'function') {
                response.status(503).json({ error: 'Temporary chat read error' });
            } else {
                response.statusCode = 503;
                response.end(JSON.stringify({ error: 'Temporary chat read error' }));
            }
        } else if (!response.destroyed && !response.writableEnded) {
            try { response.destroy?.(streamErr); } catch {}
        }
        return;
    }

    if (!isAborted && !response.destroyed && !response.writableEnded) {
        response.end();
    }
}

/**
 * @param {{
 *   lastAtMap?: Map<string, number>,
 *   enqueueChatFileOp?: ((filePath: string, taskFn: () => Promise<any>) => Promise<any>) | null,
 *   getBackupKey?: any,
 *   generateTimestamp?: any,
 *   removeOldBackups?: any,
 *   getIsBackupEnabled?: any,
 *   getMaxTotalChatBackups?: any,
 *   getChatBackupsPrefix?: any,
 *   getIsProcessExiting?: any,
 * }} [options]
 */
export function createLargeChatBackupController({
    lastAtMap = new Map(),
    enqueueChatFileOp,
    getBackupKey,
    generateTimestamp,
    removeOldBackups,
    getIsBackupEnabled,
    getMaxTotalChatBackups,
    getChatBackupsPrefix,
    getIsProcessExiting,
} = {}) {
    const timers = new Map();
    const pendingMeta = new Map();
    const runQueued = typeof enqueueChatFileOp === 'function' ? enqueueChatFileOp : enqueueFileOp;

    const runCopy = (directory, name, sourceFilePath) => {
        const safeName = getBackupKey(name);
        const prefix = getChatBackupsPrefix();
        const key = `${directory}|${name}`;
        const backupFile = path.join(directory, `${prefix}${safeName}_${generateTimestamp()}.jsonl`);
        pendingMeta.delete(key);
        runQueued(sourceFilePath, async () => {
            if (!fs.existsSync(sourceFilePath)) return;
            await fs.promises.mkdir(directory, { recursive: true });
            const tmpBk = `${backupFile}.sttmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}`;
            try {
                await fs.promises.copyFile(sourceFilePath, tmpBk);
                await fs.promises.rename(tmpBk, backupFile);
            } catch (bkErr) {
                try { if (fs.existsSync(tmpBk)) await fs.promises.unlink(tmpBk); } catch {}
                throw bkErr;
            }
            try { removeOldBackups(directory, `${prefix}${safeName}_`); } catch {}
            const maxTotal = getMaxTotalChatBackups();
            if (!isNaN(maxTotal) && maxTotal >= 0) {
                try { removeOldBackups(directory, prefix, maxTotal); } catch {}
            }
        }).catch((err) => {
            console.warn('[ST-LagFix Backup] Large chat backup retry scheduled:', err?.message || err);
            lastAtMap.delete(key);
            if (!getIsProcessExiting()) {
                pendingMeta.set(key, { directory, name, sourceFilePath });
                if (!timers.has(key)) {
                    const retryT = setTimeout(() => {
                        timers.delete(key);
                        const meta = pendingMeta.get(key);
                        if (meta) runCopy(meta.directory, meta.name, meta.sourceFilePath);
                    }, 2500);
                    /** @type {any} */ (retryT).unref?.();
                    timers.set(key, retryT);
                }
            }
        });
    };

    const backupLargeChatAsync = (directory, name, sourceFilePath, minIntervalMs = 30000) => {
        try {
            if (!getIsBackupEnabled() || !directory || !sourceFilePath) return;
            const interval = Math.max(Number(minIntervalMs) || 30000, 10000);
            const key = `${directory}|${name}`;
            const now = Date.now();
            const prev = lastAtMap.get(key) || 0;
            if ((now - prev) < interval) {
                pendingMeta.set(key, { directory, name, sourceFilePath });
                if (!timers.has(key)) {
                    const waitMs = Math.max(250, interval - (now - prev));
                    const t = setTimeout(() => {
                        timers.delete(key);
                        const meta = pendingMeta.get(key);
                        if (meta) {
                            lastAtMap.set(key, Date.now());
                            runCopy(meta.directory, meta.name, meta.sourceFilePath);
                        }
                    }, waitMs);
                    /** @type {any} */ (t).unref?.();
                    timers.set(key, t);
                }
                return;
            }
            const existingTimer = timers.get(key);
            if (existingTimer) {
                clearTimeout(existingTimer);
                timers.delete(key);
            }
            lastAtMap.set(key, now);
            runCopy(directory, name, sourceFilePath);
        } catch {}
    };

    const flushLargeChatBackupsSync = () => {
        for (const t of timers.values()) { try { clearTimeout(t); } catch {} }
        timers.clear();
        const prefix = getChatBackupsPrefix();
        const maxTotal = getMaxTotalChatBackups();
        for (const meta of pendingMeta.values()) {
            try {
                if (!meta?.sourceFilePath || !fs.existsSync(meta.sourceFilePath)) continue;
                const safeName = getBackupKey(meta.name);
                fs.mkdirSync(meta.directory, { recursive: true });
                const backupFile = path.join(meta.directory, `${prefix}${safeName}_${generateTimestamp()}.jsonl`);
                fs.copyFileSync(meta.sourceFilePath, backupFile);
                try { removeOldBackups(meta.directory, `${prefix}${safeName}_`); } catch {}
                if (!isNaN(maxTotal) && maxTotal >= 0) {
                    try { removeOldBackups(meta.directory, prefix, maxTotal); } catch {}
                }
            } catch {}
        }
        pendingMeta.clear();
    };

    return { backupLargeChatAsync, flushLargeChatBackupsSync };
}

function collectGrid(grid, targetSet) {
    if (!Array.isArray(grid)) return;
    for (let r = 0; r < grid.length; r++) {
        const row = grid[r];
        if (!Array.isArray(row)) continue;
        for (let c = 0; c < row.length; c++) {
            if (typeof row[c] === 'string' && row[c]) targetSet.add(row[c]);
        }
    }
}

function collectHashSheets(hashSheets, targetSet) {
    if (!hashSheets || typeof hashSheets !== 'object') return;
    for (const grid of Object.values(hashSheets)) {
        collectGrid(grid, targetSet);
    }
}

/**
 * @param {any} request
 * @param {any} response
 * @param {Record<string, any>} deps
 * @returns {Promise<any>}
 */
export async function handleLargeChatImportRequest(request, response, deps) {
    const startMs = Date.now();
    const {
        sanitize,
        isPathUnderParent,
        humanizedDateTime,
        renameFileWindowsSafe,
        invalidateChatRamCaches,
        closeReadStream = closeReadStreamAndWait,
        closeWriteStream = closeWriteStreamAndWait,
        maxImportBytes = Math.max(64 * 1024 * 1024, Number(process.env.ST_MAX_LARGE_IMPORT_BYTES) || (4 * 1024 * 1024 * 1024)),
    } = deps;

    const declaredLen = Number(request.headers?.['content-length']);
    if (Number.isFinite(declaredLen) && declaredLen > maxImportBytes) {
        return response.status(413).json({ ok: false, error: `File vượt quá giới hạn dung lượng nhập (${Math.round(maxImportBytes / (1024 * 1024))} MB).` });
    }
    const rawAvatar = String(request.query.avatar_url || '').trim();
    if (!rawAvatar || rawAvatar.includes('..') || rawAvatar.includes('/') || rawAvatar.includes('\\') || path.basename(rawAvatar) !== rawAvatar) {
        return response.status(400).json({ ok: false, error: 'Thiếu hoặc sai avatar_url nhân vật.' });
    }
    const avatarFolder = sanitize(rawAvatar.replace(/\.png$/i, ''));
    if (!avatarFolder) {
        return response.status(400).json({ ok: false, error: 'Tên thư mục nhân vật không hợp lệ.' });
    }
    const directoryPath = path.join(request.user.directories.chats, avatarFolder);
    if (!isPathUnderParent(request.user.directories.chats, directoryPath)) {
        return response.status(400).json({ ok: false, error: 'Đường dẫn thư mục chat không hợp lệ.' });
    }
    fs.mkdirSync(directoryPath, { recursive: true });
    const rawFileName = String(request.query.file_name || '').trim();
    const mode = request.query.mode === 'raw' ? 'raw' : 'smart';
    const shouldKeepLine0Tmn = request.query.keep_tmn !== '0';
    const keepRecent = Math.max(5, Math.min(100, Number(request.query.keep_recent) || 20));
    let tmpUpload = path.join(directoryPath, `_st_imp_${process.pid}_${Date.now()}.jsonl.tmp`);
    let tmpOut = '';
    try {
        let receivedBytes = 0;
        await /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
            const uploadWs = fs.createWriteStream(tmpUpload, { highWaterMark: 1024 * 1024 });
            let isSettled = false;
            const done = (err) => {
                if (isSettled) return;
                isSettled = true;
                if (err) {
                    try { request.unpipe?.(uploadWs); } catch {}
                    try { request.resume?.(); } catch {}
                    try { uploadWs.destroy(); } catch {}
                    reject(err);
                } else {
                    resolve();
                }
            };
            request.on('data', (chunk) => {
                receivedBytes += chunk.length;
                if (receivedBytes > maxImportBytes) {
                    const err = /** @type {Error & { statusCode?: number }} */ (new Error(`File vượt quá giới hạn dung lượng nhập (${Math.round(maxImportBytes / (1024 * 1024))} MB).`));
                    err.statusCode = 413;
                    done(err);
                }
            });
            request.on('aborted', () => done(new Error('Quá trình truyền file bị ngắt giữa chừng.')));
            request.on('error', done);
            uploadWs.on('error', done);
            uploadWs.on('close', () => { if (!isSettled) done(null); });
            uploadWs.on('finish', () => { if (uploadWs.closed) done(null); });
            request.pipe(uploadWs);
        }));
        if (receivedBytes === 0) {
            return response.status(400).json({ ok: false, error: 'File trống hoặc quá trình tải lên bị gián đoạn.' });
        }
        let totalLines = 0;
        const referencedCellUids = new Set();
        const recentUidRing = [];
        const rs1 = fs.createReadStream(tmpUpload, { encoding: 'utf8', highWaterMark: 1024 * 1024 });
        const rl1 = readline.createInterface({ input: rs1, crlfDelay: Infinity });
        try {
            for await (const line of rl1) {
                if (!line.trim()) continue;
                let obj;
                try {
                    obj = JSON.parse(line);
                } catch (err) {
                    return response.status(400).json({ ok: false, error: `Lỗi đọc JSON ở dòng ${totalLines + 1}: ${err.message}` });
                }
                if (totalLines === 0) {
                    if (!obj || (obj.user_name === undefined && obj.name === undefined && obj.chat_metadata === undefined)) {
                        return response.status(400).json({ ok: false, error: 'File không đúng định dạng chat .jsonl của SillyTavern.' });
                    }
                    if (Array.isArray(obj?.chat_metadata?.sheets)) {
                        for (const sh of obj.chat_metadata.sheets) {
                            collectGrid(sh?.hashSheet, referencedCellUids);
                        }
                    }
                } else {
                    const uidSet = new Set();
                    collectHashSheets(obj?.hash_sheets, uidSet);
                    recentUidRing.push(uidSet);
                    if (recentUidRing.length > keepRecent) recentUidRing.shift();
                }
                totalLines++;
            }
        } finally {
            await closeReadStream(rl1, rs1);
        }
        if (totalLines === 0) {
            return response.status(400).json({ ok: false, error: 'File .jsonl không có dữ liệu chat hợp lệ.' });
        }
        for (const s of recentUidRing) {
            for (const u of s) referencedCellUids.add(u);
        }
        recentUidRing.length = 0;
        const strippedName = rawFileName.replace(/\.jsonl$/i, '').trim();
        let baseName = sanitize(strippedName) || sanitize(`${avatarFolder} - ${humanizedDateTime()}`);
        if (!baseName) baseName = `imported_${Date.now()}`;
        if (mode === 'smart' && !baseName.endsWith('[DA-TOI-UU]')) {
            baseName += ' [DA-TOI-UU]';
        }
        let destFileName = `${baseName}.jsonl`;
        let destPath = path.join(directoryPath, destFileName);
        let suffixNum = 2;
        while (fs.existsSync(destPath)) {
            destFileName = `${baseName} (${suffixNum}).jsonl`;
            destPath = path.join(directoryPath, destFileName);
            suffixNum++;
        }
        let mqznRemovedSlots = 0;
        let deadCellsRemoved = 0;
        if (mode === 'raw') {
            if (typeof renameFileWindowsSafe === 'function') {
                await renameFileWindowsSafe(tmpUpload, destPath);
            } else {
                await fs.promises.rename(tmpUpload, destPath);
            }
            tmpUpload = '';
        } else {
            const recentStart = Math.max(1, totalLines - keepRecent);
            tmpOut = `${destPath}.sttmp.${process.pid}.${Date.now()}`;
            const rs2 = fs.createReadStream(tmpUpload, { encoding: 'utf8', highWaterMark: 1024 * 1024 });
            const rl2 = readline.createInterface({ input: rs2, crlfDelay: Infinity });
            const outWs = fs.createWriteStream(tmpOut, { encoding: 'utf8', highWaterMark: 1024 * 1024 });
            let lineIdx = 0;
            try {
                for await (const line of rl2) {
                    if (!line.trim()) continue;
                    const obj = JSON.parse(line);
                    if (lineIdx === 0) {
                        if (!shouldKeepLine0Tmn && obj?.chat_metadata?.variables && 'mqzn_chat_data' in obj.chat_metadata.variables) {
                            delete obj.chat_metadata.variables.mqzn_chat_data;
                            mqznRemovedSlots++;
                        }
                        if (Array.isArray(obj?.chat_metadata?.sheets)) {
                            for (const sh of obj.chat_metadata.sheets) {
                                if (!Array.isArray(sh?.cellHistory)) continue;
                                const beforeLen = sh.cellHistory.length;
                                sh.cellHistory = sh.cellHistory.filter((cell) => !cell || typeof cell.uid !== 'string' || referencedCellUids.has(cell.uid));
                                deadCellsRemoved += Math.max(0, beforeLen - sh.cellHistory.length);
                            }
                        }
                    } else {
                        if (Array.isArray(obj.variables)) {
                            for (const sl of obj.variables) {
                                if (sl && typeof sl === 'object' && 'mqzn_chat_data' in sl) {
                                    delete sl.mqzn_chat_data;
                                    mqznRemovedSlots++;
                                }
                            }
                        }
                        if (lineIdx < recentStart) {
                            if (obj.extra && typeof obj.extra === 'object' && 'reasoning_signature' in obj.extra) {
                                delete obj.extra.reasoning_signature;
                            }
                            if (Array.isArray(obj.swipe_info)) {
                                for (const si of obj.swipe_info) {
                                    if (si?.extra && typeof si.extra === 'object' && 'reasoning_signature' in si.extra) {
                                        delete si.extra.reasoning_signature;
                                    }
                                }
                            }
                            if ('hash_sheets' in obj) delete obj.hash_sheets;
                            if ('tableEditMatches' in obj) delete obj.tableEditMatches;
                            if (lineIdx > 1 && 'variables' in obj) delete obj.variables;
                            if ('swipes' in obj) delete obj.swipes;
                            if ('swipe_id' in obj) delete obj.swipe_id;
                            if ('swipe_info' in obj) delete obj.swipe_info;
                        }
                    }
                    await streamWriteChunk(outWs, (lineIdx === 0 ? '' : '\n') + JSON.stringify(obj));
                    lineIdx++;
                }
                await closeReadStream(rl2, rs2);
                await closeWriteStream(outWs);
            } finally {
                await closeReadStream(rl2, rs2);
                if (!outWs.closed) { try { outWs.destroy(); } catch {} }
            }
            if (typeof renameFileWindowsSafe === 'function') {
                await renameFileWindowsSafe(tmpOut, destPath);
            } else {
                await fs.promises.rename(tmpOut, destPath);
            }
            tmpOut = '';
        }
        invalidateChatRamCaches?.(destPath);
        const afterBytes = fs.statSync(destPath).size;
        const mbDiv = 1024 * 1024;
        const beforeMB = +(receivedBytes / mbDiv).toFixed(2);
        const afterMB = +(afterBytes / mbDiv).toFixed(2);
        const savedMB = +((receivedBytes - afterBytes) / mbDiv).toFixed(2);
        const savedPct = receivedBytes > 0 ? +(((receivedBytes - afterBytes) / receivedBytes) * 100).toFixed(1) : 0;
        return response.json({
            ok: true,
            fileName: path.basename(destPath),
            beforeMB,
            afterMB,
            savedMB,
            savedPct,
            totalMessages: Math.max(0, totalLines - 1),
            keptLine0Tmn: shouldKeepLine0Tmn,
            mqznRemovedSlots,
            deadCellsRemoved,
            elapsedMs: Date.now() - startMs,
            v8Warning: afterBytes > 500 * mbDiv,
        });
    } catch (err) {
        console.error('[ST-LagFix st-import-large]', err);
        return response.status(err?.statusCode === 413 ? 413 : 500).json({ ok: false, error: err.message || 'Lỗi streaming nhập save lớn.' });
    } finally {
        for (const p of [tmpUpload, tmpOut]) {
            if (p) { try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch {} }
        }
    }
}

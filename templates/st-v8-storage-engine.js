// ST-LagFix v8.0.0 Sidecar (S3 Backend): Chat Delta-Save (Append / Replace-Tail / Stat) + Verified Atomic Write

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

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

async function verifyAtomicChatTmp(tmpPath, expectedLines) {
    const st = await fs.promises.stat(tmpPath);
    if (!st.isFile() || st.size <= 0) {
        throw new Error('Atomic validation failed: empty temp file');
    }
    const rl = readline.createInterface({
        input: fs.createReadStream(tmpPath, { encoding: 'utf8', highWaterMark: 1024 * 1024 }),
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
        rl.close();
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

async function renameWithRetry(tmpPath, destPath) {
    for (let attempt = 0; attempt < 5; attempt++) {
        try {
            await fs.promises.rename(tmpPath, destPath);
            return;
        } catch (rnErr) {
            if (attempt < 4 && (rnErr?.code === 'EPERM' || rnErr?.code === 'EBUSY')) {
                await new Promise((r) => setTimeout(r, 30 * (attempt + 1)));
                continue;
            }
            throw rnErr;
        }
    }
}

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
        if (!fs.existsSync(chatFilePath)) {
            return { status: 409, payload: { ok: false, needFullSave: true, reason: 'missing_file' } };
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
                    before?.ctimeNs === after?.ctimeNs &&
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
            const fh = await fs.promises.open(chatFilePath, 'r+');
            try {
                let needsNl = false;
                if (st.size > 0) {
                    const tailByte = Buffer.allocUnsafe(1);
                    await fh.read(tailByte, 0, 1, st.size - 1);
                    needsNl = tailByte[0] !== 0x0A;
                }
                const payloadBuf = Buffer.from((needsNl ? '\n' : '') + validLines.join('\n'), 'utf8');
                await fh.write(payloadBuf, 0, payloadBuf.length, st.size);
                await fh.sync();
            } finally {
                await fh.close();
            }
            const newSt = await fs.promises.stat(chatFilePath);
            const totalLines = expectedLines + validLines.length;
            deps.invalidateChatRamCaches?.(chatFilePath);
            deps.backupLargeChatAsync?.(
                backupDirectory,
                cardName,
                chatFilePath,
                newSt.size > 48 * 1024 * 1024 ? 30000 : (deps.throttleInterval || 10000),
            );
            return {
                status: 200,
                payload: { ok: true, op: 'append', diskSize: newSt.size, totalLines },
            };
        }

        // op === 'replace_tail'
        if (!Number.isInteger(fromLine) || fromLine < 1 || !Number.isInteger(expectedLines) || fromLine > expectedLines) {
            return { status: 409, payload: { ok: false, needFullSave: true, reason: 'invalid_from_line' } };
        }

        const tmpPath = `${chatFilePath}.st8.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}.tmp`;
        const outFh = await fs.promises.open(tmpPath, 'w');
        let rl = null;
        let preserved = 0;
        let aborted = false;
        try {
            rl = readline.createInterface({
                input: fs.createReadStream(chatFilePath, { encoding: 'utf8', highWaterMark: 1024 * 1024 }),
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
            if (preserved !== fromLine) {
                aborted = true;
                await outFh.close();
                return { status: 409, payload: { ok: false, needFullSave: true, reason: 'line_count_mismatch' } };
            }
            const tailChunk = (needSep ? '\n' : '') + validLines.join('\n');
            await outFh.write(tailChunk, null, 'utf8');
            await outFh.sync();
            await outFh.close();

            const targetLines = fromLine + validLines.length;
            const validatedBytes = await verifyAtomicChatTmp(tmpPath, targetLines);
            if (!force && st.size >= 4096 && expectedLines >= 4 && targetLines <= 2 && validatedBytes < st.size * 0.4) {
                if (deps.guardChatSizeDrop) {
                    const safeKey = typeof deps.getBackupKey === 'function' ? deps.getBackupKey(cardName) : cardName;
                    deps.guardChatSizeDrop(chatFilePath, '', new Array(targetLines), backupDirectory, safeKey, deps.generateTimestamp?.() || String(Date.now()));
                }
                return { status: 400, payload: { error: 'integrity' } };
            }
            if (st.size >= 4096 && validatedBytes < st.size * 0.4 && deps.guardChatSizeDrop) {
                const safeKey = typeof deps.getBackupKey === 'function' ? deps.getBackupKey(cardName) : cardName;
                deps.guardChatSizeDrop(chatFilePath, '', new Array(targetLines), backupDirectory, safeKey, deps.generateTimestamp?.() || String(Date.now()));
            }
            await renameWithRetry(tmpPath, chatFilePath);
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
            try { rl?.close(); } catch { }
            if (!aborted) {
                try { await outFh.close(); } catch { }
            }
            try {
                if (fs.existsSync(tmpPath)) await fs.promises.unlink(tmpPath);
            } catch { }
        }
    });
}

const activePrewarmByUser = new Set();

export function registerV8ChatDeltaRoute(router, deps) {
    if (!router || typeof router.post !== 'function') return;
    router.post('/st-v8-prewarm', async function (request, response) {
        const handle = String(request.user?.profile?.handle || 'default');
        if (activePrewarmByUser.has(handle)) {
            return response.json({ ok: true, prewarmed: false, busy: true });
        }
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
            activePrewarmByUser.add(handle);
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

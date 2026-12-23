// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveStWorkspace } from './st-workspace.mjs';
import { classifyForeignChatVarKey } from './foreign-var-classifier.mjs';

const execFileAsync = promisify(execFile);
const MB = 1024 * 1024;
const V8_STRING_WARN_BYTES = 500 * MB;

const CLEAN_STREAM_HWM = 4 * 1024 * 1024;

function jsonBytes(val) {
    if (val === undefined || val === null) return 0;
    return Buffer.byteLength(JSON.stringify(val), 'utf8');
}

function collectGridUids(grid, targetSet) {
    if (!Array.isArray(grid)) return;
    for (const row of grid) {
        if (!Array.isArray(row)) continue;
        for (const uid of row) {
            if (typeof uid === 'string' && uid) targetSet.add(uid);
        }
    }
}

function collectHashSheetsUids(hashSheets, targetSet) {
    if (!hashSheets || typeof hashSheets !== 'object') return;
    for (const grid of Object.values(hashSheets)) {
        collectGridUids(grid, targetSet);
    }
}

/**
 * @param {any} rl
 * @param {any} rs
 * @returns {Promise<void>}
 */
async function closeReadStreamAndWait(rl, rs) {
    try { rl?.close(); } catch {}
    if (!rs || rs.closed) return;
    await new Promise(/** @param {(value?: void) => void} resolve */ (resolve) => {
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
    });
}

async function closeWriteStreamAndWait(ws) {
    if (!ws) return;
    if (!ws.writableEnded) {
        ws.end();
        await once(ws, 'finish');
    }
    if (!ws.closed) {
        await once(ws, 'close');
    }
}

async function renameWithRetry(srcPath, destPath, maxAttempts = 8) {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
            await fs.promises.rename(srcPath, destPath);
            return;
        } catch (err) {
            const code = err?.code;
            if (attempt < maxAttempts - 1 && (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES')) {
                if (attempt === 2) {
                    await fs.promises.chmod(destPath, 0o666).catch(() => {});
                }
                await new Promise((r) => setTimeout(r, 60 * (attempt + 1)));
                continue;
            }
            throw err;
        }
    }
}

function hasJsonlExtension(filePath) {
    return typeof filePath === 'string' && filePath.toLowerCase().endsWith('.jsonl');
}

function validateChatFileScope(filePath, { stPath = '', userHandle = 'default-user', allowOutsideWorkspace = false } = {}) {
    const trimmedSt = String(stPath || '').trim();
    if (!trimmedSt || allowOutsideWorkspace === true) return { ok: true };
    try {
        const { chatsRoot } = resolveUserChatsRoot(trimmedSt, userHandle || 'default-user');
        const resolvedChats = path.resolve(chatsRoot);
        const resolvedFile = path.resolve(filePath);
        const rel = path.relative(resolvedChats, resolvedFile);
        if (rel.startsWith('..') || path.isAbsolute(rel)) {
            return { ok: false, error: 'Đường dẫn file nằm ngoài thư mục chats của SillyTavern.' };
        }
        return { ok: true };
    } catch (err) {
        return { ok: false, error: err?.message || 'Không xác thực được phạm vi thư mục chats.' };
    }
}

/**
 * Inspects a SillyTavern .jsonl chat save via line-by-line streaming (<50 MB RAM even on 500 MB–2 GB files).
 */
export async function inspectChatJsonl(rawFilePath, { keepRecent = 20, keepLine0Tmn = true, stPath = '', userHandle = 'default-user', allowOutsideWorkspace = false, allowAnyExt = false } = {}) {
    const filePath = path.resolve(String(rawFilePath || '').trim().replace(/^"(.*)"$/, '$1'));
    if (!filePath || !fs.existsSync(filePath)) {
        return { ok: false, error: `Không tìm thấy file: ${filePath || '(trống)'}` };
    }
    if (!allowAnyExt && !hasJsonlExtension(filePath)) {
        return { ok: false, error: 'Chỉ hỗ trợ đọc file save .jsonl của SillyTavern.' };
    }
    const scope = validateChatFileScope(filePath, { stPath, userHandle, allowOutsideWorkspace });
    if (!scope.ok) return scope;
    let st;
    try {
        st = fs.statSync(filePath);
        if (!st.isFile()) return { ok: false, error: 'Đường dẫn phải trỏ tới một file .jsonl.' };
    } catch (err) {
        return { ok: false, error: `Không đọc được file: ${err.message}` };
    }

    const keep = Math.max(5, Math.min(100, Number(keepRecent) || 20));
    const rs = fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: CLEAN_STREAM_HWM });
    const rl = readline.createInterface({
        input: rs,
        crlfDelay: Infinity,
    });

    const shouldKeepLine0Tmn = keepLine0Tmn !== false;
    let lineIdx = 0;
    let totalMessages = 0;
    let line0Bytes = 0;
    let line0MqznBytes = 0;
    let mqznBytes = 0;
    let mqznSlots = 0;
    let hashSheetsBytes = 0;
    let tableEditBytes = 0;
    let swipesDupBytes = 0;
    let swipesAllBytes = 0;
    let swipeInfoBytes = 0;
    let reasoningSigBytes = 0;
    let varsMinusMqznBytes = 0;
    let mesBytes = 0;

    const line0SheetUids = new Set();
    const sheetCells = []; // { uid, bytes }
    const recentBuf = [];  // last `keep` message snapshots for subtracting kept bytes & referenced UIDs
    let firstMsgVarsBytes = 0;

    try {
        for await (const line of rl) {
            if (!line.trim()) continue;
            const bLine = Buffer.byteLength(line, 'utf8');
            let obj;
            try {
                obj = JSON.parse(line);
            } catch (err) {
                return { ok: false, error: `Lỗi đọc JSON ở dòng ${lineIdx + 1}: ${err.message}` };
            }

            if (lineIdx === 0) {
                line0Bytes = bLine;
                if (obj?.chat_metadata?.variables?.mqzn_chat_data !== undefined) {
                    line0MqznBytes = jsonBytes(obj.chat_metadata.variables.mqzn_chat_data);
                    mqznBytes += line0MqznBytes;
                    mqznSlots++;
                }
                if (Array.isArray(obj?.chat_metadata?.sheets)) {
                    for (const sh of obj.chat_metadata.sheets) {
                        collectGridUids(sh?.hashSheet, line0SheetUids);
                        if (Array.isArray(sh?.cellHistory)) {
                            for (const c of sh.cellHistory) {
                                sheetCells.push({ uid: c?.uid, bytes: jsonBytes(c) });
                            }
                        }
                    }
                }
            } else {
                totalMessages++;
                mesBytes += jsonBytes(obj.mes);

                let msgMqzn = 0;
                let msgVarsOther = 0;
                if (Array.isArray(obj.variables)) {
                    for (const sl of obj.variables) {
                        if (!sl || typeof sl !== 'object') continue;
                        for (const [vk, vv] of Object.entries(sl)) {
                            const vb = jsonBytes(vv) + Buffer.byteLength(vk, 'utf8') + 4;
                            if (vk === 'mqzn_chat_data') {
                                msgMqzn += vb;
                                mqznSlots++;
                            } else {
                                msgVarsOther += vb;
                            }
                        }
                    }
                }
                mqznBytes += msgMqzn;
                varsMinusMqznBytes += msgVarsOther;
                if (lineIdx === 1) firstMsgVarsBytes = msgVarsOther;

                const hsB = jsonBytes(obj.hash_sheets);
                const teB = jsonBytes(obj.tableEditMatches);
                hashSheetsBytes += hsB;
                tableEditBytes += teB;

                let swB = 0;
                let swDupB = 0;
                if (Array.isArray(obj.swipes)) {
                    swB = jsonBytes(obj.swipes);
                    if (obj.swipes.length === 1 && obj.swipes[0] === obj.mes) {
                        swDupB = swB;
                    }
                }
                swipesAllBytes += swB;
                swipesDupBytes += swDupB;

                const siB = jsonBytes(obj.swipe_info);
                swipeInfoBytes += siB;

                let sigB = 0;
                if (obj.extra?.reasoning_signature !== undefined) sigB += jsonBytes(obj.extra.reasoning_signature);
                if (Array.isArray(obj.swipe_info)) {
                    for (const si of obj.swipe_info) {
                        if (si?.extra?.reasoning_signature !== undefined) sigB += jsonBytes(si.extra.reasoning_signature);
                    }
                }
                reasoningSigBytes += sigB;

                const uids = new Set();
                collectHashSheetsUids(obj.hash_sheets, uids);
                recentBuf.push({
                    isFirst: lineIdx === 1,
                    hsB,
                    teB,
                    swB,
                    swDupB,
                    siB,
                    sigB,
                    varsOtherB: msgVarsOther,
                    uids,
                });
                if (recentBuf.length > keep) recentBuf.shift();
            }
            lineIdx++;
        }
    } finally {
        await closeReadStreamAndWait(rl, rs);
    }

    const refUids = new Set(line0SheetUids);
    let keptHs = 0, keptTe = 0, keptSw = 0, keptSwDup = 0, keptSi = 0, keptSig = 0, keptVars = firstMsgVarsBytes;
    for (const r of recentBuf) {
        for (const u of r.uids) refUids.add(u);
        keptHs += r.hsB;
        keptTe += r.teB;
        keptSw += r.swB;
        keptSwDup += r.swDupB;
        keptSi += r.siB;
        keptSig += r.sigB;
        if (!r.isFirst) keptVars += r.varsOtherB;
    }

    let cellHistoryTotalBytes = 0;
    let cellHistoryDeadBytes = 0;
    for (const c of sheetCells) {
        cellHistoryTotalBytes += c.bytes;
        if (typeof c.uid === 'string' && !refUids.has(c.uid)) {
            cellHistoryDeadBytes += c.bytes;
        }
    }

    const oldSig = Math.max(0, reasoningSigBytes - keptSig);
    const oldSwDup = Math.max(0, swipesDupBytes - keptSwDup);
    const oldSwAll = Math.max(0, swipesAllBytes - keptSw);
    const oldSi = Math.max(0, swipeInfoBytes - keptSi);
    const oldHs = Math.max(0, hashSheetsBytes - keptHs);
    const oldTe = Math.max(0, tableEditBytes - keptTe);
    const oldVars = Math.max(0, varsMinusMqznBytes - keptVars);

    const removableMqznBytes = shouldKeepLine0Tmn ? Math.max(0, mqznBytes - line0MqznBytes) : mqznBytes;
    const estLosslessBytes = Math.max(1024, st.size - removableMqznBytes - oldSig - oldSwDup);
    const estSmartBytes = Math.max(1024, st.size - removableMqznBytes - cellHistoryDeadBytes - oldHs - oldTe - oldSwAll - oldSi - oldSig - oldVars);

    return {
        ok: true,
        filePath,
        fileName: path.basename(filePath),
        sizeBytes: st.size,
        sizeMB: +(st.size / MB).toFixed(2),
        totalMessages,
        keepRecent: keep,
        keepLine0Tmn: shouldKeepLine0Tmn,
        line0MB: +(line0Bytes / MB).toFixed(2),
        exceedsV8Limit: st.size > V8_STRING_WARN_BYTES,
        breakdown: {
            mqznMB: +(mqznBytes / MB).toFixed(2),
            line0MqznMB: +(line0MqznBytes / MB).toFixed(2),
            mqznSlots,
            hashSheetsMB: +(hashSheetsBytes / MB).toFixed(2),
            tableEditMB: +(tableEditBytes / MB).toFixed(2),
            cellHistoryTotalMB: +(cellHistoryTotalBytes / MB).toFixed(2),
            cellHistoryDeadMB: +(cellHistoryDeadBytes / MB).toFixed(2),
            swipesDupMB: +(swipesDupBytes / MB).toFixed(2),
            swipesTotalMB: +(swipesAllBytes / MB).toFixed(2),
            swipeInfoMB: +(swipeInfoBytes / MB).toFixed(2),
            reasoningSigMB: +(reasoningSigBytes / MB).toFixed(2),
            oldVarsMB: +(varsMinusMqznBytes / MB).toFixed(2),
            mesMB: +(mesBytes / MB).toFixed(2),
        },
        estimatedLosslessMB: +(estLosslessBytes / MB).toFixed(2),
        estimatedSmartMB: +(estSmartBytes / MB).toFixed(2),
    };
}

/**
 * 2-Pass streaming .jsonl cleaner: handles 500 MB–2 GB saves in <50 MB RAM without ever modifying the original file.
 * Modes:
 *   - 'smart' (default): deletes mqzn_chat_data + dead cellHistory + historical snapshots older than keepRecent turns;
 *     keeps 100% of ALL messages' `mes`, `extra.reasoning`, Line 0 sheets & stat_data, Msg #0 vars, and full state/swipes/tables of the newest `keepRecent` turns.
 *   - 'lossless': deletes ONLY mqzn_chat_data + old reasoning_signature + exact 1-item duplicate swipes[0] === mes.
 */
export async function cleanChatJsonl(rawFilePath, { mode = 'smart', keepRecent = 20, keepLine0Tmn = true, outputPath = '', stPath = '', userHandle = 'default-user', allowOutsideWorkspace = false, allowAnyExt = false } = {}) {
    const startMs = Date.now();
    const inputPath = path.resolve(String(rawFilePath || '').trim().replace(/^"(.*)"$/, '$1'));
    if (!inputPath || !fs.existsSync(inputPath)) {
        return { ok: false, error: `Không tìm thấy file: ${inputPath || '(trống)'}` };
    }
    if (!allowAnyExt && !hasJsonlExtension(inputPath)) {
        return { ok: false, error: 'Chỉ hỗ trợ tối ưu file save .jsonl của SillyTavern.' };
    }
    const inScope = validateChatFileScope(inputPath, { stPath, userHandle, allowOutsideWorkspace });
    if (!inScope.ok) return inScope;
    let stIn;
    try {
        stIn = fs.statSync(inputPath);
        if (!stIn.isFile()) return { ok: false, error: 'Đường dẫn phải trỏ tới một file .jsonl.' };
    } catch (err) {
        return { ok: false, error: `Không đọc được file: ${err.message}` };
    }

    const cleanMode = mode === 'lossless' ? 'lossless' : 'smart';
    const keep = Math.max(5, Math.min(100, Number(keepRecent) || 20));

    let targetOut = String(outputPath || '').trim();
    if (!targetOut) {
        const parsed = path.parse(inputPath);
        targetOut = path.join(parsed.dir, `${parsed.name} [DA-TOI-UU].jsonl`);
    } else {
        targetOut = path.resolve(targetOut);
        if (!allowAnyExt && !hasJsonlExtension(targetOut)) {
            return { ok: false, error: 'Đường dẫn file xuất phải có đuôi .jsonl.' };
        }
        const outScope = validateChatFileScope(targetOut, { stPath, userHandle, allowOutsideWorkspace });
        if (!outScope.ok) return outScope;
    }
    if (targetOut === inputPath) {
        const parsed = path.parse(inputPath);
        targetOut = path.join(parsed.dir, `${parsed.name} [DA-TOI-UU].jsonl`);
    }
    fs.mkdirSync(path.dirname(targetOut), { recursive: true });

    // --- Pass 1: count lines + gather referenced cellHistory UIDs from line 0 and last `keep` turns ---
    let totalLines = 0;
    const referencedCellUids = new Set();
    const recentUidRing = [];

    const rs1 = fs.createReadStream(inputPath, { encoding: 'utf8', highWaterMark: CLEAN_STREAM_HWM });
    const rl1 = readline.createInterface({
        input: rs1,
        crlfDelay: Infinity,
    });
    try {
        for await (const line of rl1) {
            if (!line.trim()) continue;
            let obj;
            try {
                obj = JSON.parse(line);
            } catch (err) {
                return { ok: false, error: `Lỗi đọc JSON ở dòng ${totalLines + 1}: ${err.message}` };
            }
            if (totalLines === 0) {
                if (Array.isArray(obj?.chat_metadata?.sheets)) {
                    for (const sh of obj.chat_metadata.sheets) {
                        collectGridUids(sh?.hashSheet, referencedCellUids);
                    }
                }
            } else {
                const uidSet = new Set();
                collectHashSheetsUids(obj?.hash_sheets, uidSet);
                recentUidRing.push(uidSet);
                if (recentUidRing.length > keep) recentUidRing.shift();
            }
            totalLines++;
        }
    } finally {
        await closeReadStreamAndWait(rl1, rs1);
    }

    for (const s of recentUidRing) {
        for (const u of s) referencedCellUids.add(u);
    }
    recentUidRing.length = 0;

    const recentStart = Math.max(1, totalLines - keep);
    const tmpOut = `${targetOut}.stopt.${process.pid}.${Date.now()}.tmp`;

    const stats = {
        mqznRemovedSlots: 0,
        deadCellsRemoved: 0,
        oldHashSheetsRemoved: 0,
        oldTableEditsRemoved: 0,
        oldVarsRemoved: 0,
        oldSwipesRemoved: 0,
        oldReasoningSigRemoved: 0,
    };

    const rs2 = fs.createReadStream(inputPath, { encoding: 'utf8', highWaterMark: CLEAN_STREAM_HWM });
    const rl2 = readline.createInterface({
        input: rs2,
        crlfDelay: Infinity,
    });
    const ws = fs.createWriteStream(tmpOut, { encoding: 'utf8', highWaterMark: CLEAN_STREAM_HWM });

    let lineIdx = 0;
    try {
        for await (const line of rl2) {
            if (!line.trim()) continue;
            const obj = JSON.parse(line);

            if (lineIdx === 0) {
                if (!keepLine0Tmn && obj?.chat_metadata?.variables && 'mqzn_chat_data' in obj.chat_metadata.variables) {
                    delete obj.chat_metadata.variables.mqzn_chat_data;
                    stats.mqznRemovedSlots++;
                }
                if (cleanMode === 'smart' && Array.isArray(obj?.chat_metadata?.sheets)) {
                    for (const sh of obj.chat_metadata.sheets) {
                        if (!Array.isArray(sh?.cellHistory)) continue;
                        const beforeLen = sh.cellHistory.length;
                        sh.cellHistory = sh.cellHistory.filter((cell) => (
                            !cell || typeof cell.uid !== 'string' || referencedCellUids.has(cell.uid)
                        ));
                        stats.deadCellsRemoved += Math.max(0, beforeLen - sh.cellHistory.length);
                    }
                }
            } else {
                const isFirstMsg = lineIdx === 1;
                const isOld = lineIdx < recentStart;

                if (Array.isArray(obj.variables)) {
                    for (const sl of obj.variables) {
                        if (sl && typeof sl === 'object' && 'mqzn_chat_data' in sl) {
                            delete sl.mqzn_chat_data;
                            stats.mqznRemovedSlots++;
                        }
                    }
                }

                if (isOld) {
                    if (obj.extra && typeof obj.extra === 'object' && 'reasoning_signature' in obj.extra) {
                        delete obj.extra.reasoning_signature;
                        stats.oldReasoningSigRemoved++;
                    }
                    if (Array.isArray(obj.swipe_info)) {
                        for (const si of obj.swipe_info) {
                            if (si?.extra && typeof si.extra === 'object' && 'reasoning_signature' in si.extra) {
                                delete si.extra.reasoning_signature;
                                stats.oldReasoningSigRemoved++;
                            }
                        }
                    }

                    if (cleanMode === 'smart') {
                        if ('hash_sheets' in obj) {
                            delete obj.hash_sheets;
                            stats.oldHashSheetsRemoved++;
                        }
                        if ('tableEditMatches' in obj) {
                            delete obj.tableEditMatches;
                            stats.oldTableEditsRemoved++;
                        }
                        if (!isFirstMsg && 'variables' in obj) {
                            delete obj.variables;
                            stats.oldVarsRemoved++;
                        }
                        if ('swipes' in obj) {
                            delete obj.swipes;
                            stats.oldSwipesRemoved++;
                        }
                        if ('swipe_id' in obj) delete obj.swipe_id;
                        if ('swipe_info' in obj) delete obj.swipe_info;
                    } else if (Array.isArray(obj.swipes) && obj.swipes.length === 1 && obj.swipes[0] === obj.mes) {
                        delete obj.swipes;
                        delete obj.swipe_id;
                        stats.oldSwipesRemoved++;
                    }
                }
            }

            const chunk = `${JSON.stringify(obj)}\n`;
            if (!ws.write(chunk)) {
                await once(ws, 'drain');
            }
            lineIdx++;
        }

        await closeReadStreamAndWait(rl2, rs2);
        await closeWriteStreamAndWait(ws);
        await renameWithRetry(tmpOut, targetOut);
    } catch (err) {
        await closeReadStreamAndWait(rl2, rs2);
        try { ws.destroy(); } catch {}
        try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut); } catch {}
        return { ok: false, error: `Lỗi khi tối ưu file save: ${err.message}` };
    } finally {
        await closeReadStreamAndWait(rl2, rs2);
    }

    const stOut = fs.statSync(targetOut);
    const beforeMB = +(stIn.size / MB).toFixed(2);
    const afterMB = +(stOut.size / MB).toFixed(2);
    const savedMB = +(Math.max(0, stIn.size - stOut.size) / MB).toFixed(2);
    const savedPct = stIn.size > 0 ? +(((stIn.size - stOut.size) / stIn.size) * 100).toFixed(1) : 0;

    return {
        ok: true,
        inputPath,
        outputPath: targetOut,
        outputFileName: path.basename(targetOut),
        mode: cleanMode,
        keepRecent: keep,
        keptLine0Tmn: Boolean(keepLine0Tmn),
        totalMessages: Math.max(0, totalLines - 1),
        beforeBytes: stIn.size,
        afterBytes: stOut.size,
        beforeMB,
        afterMB,
        savedMB,
        savedPct,
        durationMs: Date.now() - startMs,
        stats,
    };
}

/**
 * Opens native Windows file dialog to pick a .jsonl chat save (Windows only).
 */
export async function browseJsonlWindowsFile() {
    if (process.platform !== 'win32') return null;
    const ps = `
Add-Type -AssemblyName System.Windows.Forms
$f = New-Object System.Windows.Forms.OpenFileDialog
$f.Title = "Chon file save chat SillyTavern (.jsonl)"
$f.Filter = "SillyTavern Chat (*.jsonl)|*.jsonl|All files (*.*)|*.*"
$top = New-Object System.Windows.Forms.Form
$top.TopMost = $true
$res = $f.ShowDialog($top)
$top.Dispose()
if ($res -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    Write-Output $f.FileName
}
`;
    try {
        const { stdout } = await execFileAsync(
            'powershell.exe',
            ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', ps],
            { timeout: 120000 },
        );
        const p = stdout.trim();
        return p || null;
    } catch {
        return null;
    }
}

function resolveUserChatsRoot(rawStPath, userHandle = 'default-user') {
    const ws = resolveStWorkspace(rawStPath, userHandle, { requireServerJs: true });
    return {
        stPath: ws.stPath,
        userDir: ws.userDir,
        chatsRoot: ws.chatsDir,
        charsRoot: ws.charsDir,
    };
}

/**
 * Lists all character chat directories (from data/<user>/chats and characters/*.png) for 1-Click Local Import.
 */
export function listCharactersForLocalImport(rawStPath, userHandle = 'default-user') {
    try {
        const { chatsRoot, charsRoot } = resolveUserChatsRoot(rawStPath, userHandle);
        const charMap = new Map();

        if (fs.existsSync(chatsRoot)) {
            for (const d of fs.readdirSync(chatsRoot, { withFileTypes: true })) {
                if (!d.isDirectory() || d.name.startsWith('.')) continue;
                let chatCount = 0;
                try {
                    chatCount = fs.readdirSync(path.join(chatsRoot, d.name)).filter(f => f.toLowerCase().endsWith('.jsonl')).length;
                } catch {}
                charMap.set(d.name, { dirName: d.name, chatCount });
            }
        }
        if (fs.existsSync(charsRoot)) {
            for (const f of fs.readdirSync(charsRoot)) {
                if (!f.toLowerCase().endsWith('.png')) continue;
                const dirName = f.slice(0, -4);
                if (!charMap.has(dirName)) {
                    charMap.set(dirName, { dirName, chatCount: 0 });
                }
            }
        }

        const characters = [...charMap.values()].sort((a, b) => a.dirName.localeCompare(b.dirName, 'vi'));
        return { ok: true, characters };
    } catch (err) {
        return { ok: false, error: err.message, characters: [] };
    }
}

function makeUniqueDestPath(dirPath, baseName, suffixTag) {
    let candidate = path.join(dirPath, `${baseName} ${suffixTag}.jsonl`);
    let n = 2;
    while (fs.existsSync(candidate)) {
        candidate = path.join(dirPath, `${baseName} ${suffixTag}-${n}.jsonl`);
        n++;
    }
    return candidate;
}

/**
 * 1-Click Local Chat Import (bypasses ST's 500 MB browser upload limit; works for 500 MB - 5 GB .jsonl saves).
 */
export async function importChatLocal(rawFilePath, rawStPath, userHandle, charDirName, { mode = 'smart', keepRecent = 20, keepLine0Tmn = true, allowAnyExt = false } = {}) {
    const startMs = Date.now();
    const inputPath = path.resolve(String(rawFilePath || '').trim().replace(/^"(.*)"$/, '$1'));
    if (!inputPath || !fs.existsSync(inputPath)) {
        return { ok: false, error: `Không tìm thấy file: ${inputPath || '(trống)'}` };
    }
    if (!allowAnyExt && !hasJsonlExtension(inputPath)) {
        return { ok: false, error: 'Chỉ hỗ trợ nhập file save .jsonl của SillyTavern.' };
    }
    const stIn = fs.statSync(inputPath);
    if (!stIn.isFile()) {
        return { ok: false, error: 'Đường dẫn phải trỏ tới một file .jsonl.' };
    }

    const cleanCharDir = String(charDirName || '').trim();
    if (!cleanCharDir || /[\\/]/.test(cleanCharDir) || cleanCharDir.includes('..')) {
        return { ok: false, error: 'Tên thư mục nhân vật không hợp lệ.' };
    }

    let chatsRoot;
    try {
        ({ chatsRoot } = resolveUserChatsRoot(rawStPath, userHandle));
    } catch (err) {
        return { ok: false, error: err.message };
    }
    const targetCharDir = path.resolve(chatsRoot, cleanCharDir);
    const rel = path.relative(chatsRoot, targetCharDir);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
        return { ok: false, error: 'Đường dẫn đích nằm ngoài thư mục chats.' };
    }

    // Stream-check only first line of input file to confirm valid SillyTavern .jsonl header (0 RAM!)
    try {
        const fd = fs.openSync(inputPath, 'r');
        const chunk = Buffer.alloc(65536);
        const bytesRead = fs.readSync(fd, chunk, 0, chunk.length, 0);
        fs.closeSync(fd);
        const head = chunk.toString('utf8', 0, bytesRead).trimStart();
        if (!head.startsWith('{')) {
            return { ok: false, error: 'File không đúng định dạng save SillyTavern (.jsonl dòng đầu phải là JSON object).' };
        }
    } catch (err) {
        return { ok: false, error: `Không đọc được phần đầu file: ${err.message}` };
    }

    fs.mkdirSync(targetCharDir, { recursive: true });
    const baseName = path.parse(inputPath).name.replace(/\s+\[(?:DA-TOI-UU|LOCAL-IMPORT)(?:-\d+)?\]$/i, '');
    const importMode = mode === 'raw' ? 'raw' : (mode === 'lossless' ? 'lossless' : 'smart');

    if (importMode === 'raw') {
        const destPath = makeUniqueDestPath(targetCharDir, baseName, '[LOCAL-IMPORT]');
        await fs.promises.copyFile(inputPath, destPath);
        const stOut = await fs.promises.stat(destPath);
        const mb = +(stOut.size / MB).toFixed(2);
        return {
            ok: true,
            mode: 'raw',
            destPath,
            destFileName: path.basename(destPath),
            charDirName: cleanCharDir,
            beforeMB: +(stIn.size / MB).toFixed(2),
            afterMB: mb,
            savedMB: 0,
            savedPct: 0,
            totalMessages: null,
            v8Warning: stOut.size > 490 * MB,
            durationMs: Date.now() - startMs,
            stats: {},
        };
    }

    const destPath = makeUniqueDestPath(targetCharDir, baseName, '[DA-TOI-UU]');
    const cleanRes = await cleanChatJsonl(inputPath, {
        mode: importMode,
        keepRecent,
        keepLine0Tmn,
        outputPath: destPath,
        allowOutsideWorkspace: true,
        allowAnyExt,
    });
    if (!cleanRes.ok) return cleanRes;

    return {
        ...cleanRes,
        destPath: cleanRes.outputPath,
        destFileName: cleanRes.outputFileName,
        charDirName: cleanCharDir,
        v8Warning: cleanRes.afterBytes > 490 * MB,
    };
}

function readFirstLineBounded(filePath) {
    const fd = fs.openSync(filePath, 'r');
    const chunkSize = 1024 * 1024;
    const chunks = [];
    let totalRead = 0;
    let newlinePos = -1;
    try {
        while (true) {
            const buf = Buffer.allocUnsafe(chunkSize);
            const n = fs.readSync(fd, buf, 0, chunkSize, totalRead);
            if (n <= 0) break;
            const slice = n === chunkSize ? buf : buf.subarray(0, n);
            const nl = slice.indexOf(10);
            if (nl !== -1) {
                chunks.push(slice.subarray(0, nl));
                newlinePos = totalRead + nl;
                break;
            }
            chunks.push(slice);
            totalRead += n;
        }
    } finally {
        fs.closeSync(fd);
    }
    const lineRaw = Buffer.concat(chunks).toString('utf8').replace(/\r$/, '');
    return { lineRaw, newlineOffset: newlinePos };
}

function hashFileSha256Stream(filePath) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        const rs = fs.createReadStream(filePath, { highWaterMark: CLEAN_STREAM_HWM });
        rs.on('data', chunk => hash.update(chunk));
        rs.on('error', reject);
        rs.on('end', () => resolve(hash.digest('hex')));
    });
}

/**
 * Scans `.jsonl` saves (`>= minFileBytes`) for foreign timestamped keys bloated inside `chat_metadata.variables`.
 */
export async function scanForeignChatMetadata(rawStPath, userHandle = 'default-user', opts = {}) {
    const startMs = Date.now();
    const minFileBytes = Number.isFinite(opts.minFileBytes) ? opts.minFileBytes : 10 * MB;
    const minKeyBytes = Number.isFinite(opts.minKeyBytes) ? opts.minKeyBytes : 16 * 1024;
    try {
        const { chatsRoot } = resolveUserChatsRoot(rawStPath, userHandle);
        if (!fs.existsSync(chatsRoot)) {
            return { ok: true, scannedFiles: 0, affectedFiles: [], totalForeignBytes: 0, totalForeignMB: 0, durationMs: Date.now() - startMs };
        }

        let scannedFiles = 0;
        const affectedFiles = [];
        let totalForeignBytes = 0;

        const charDirs = fs.readdirSync(chatsRoot, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.'));
        for (const d of charDirs) {
            const charDirPath = path.join(chatsRoot, d.name);
            let files;
            try {
                files = fs.readdirSync(charDirPath, { withFileTypes: true });
            } catch {
                continue;
            }
            for (const f of files) {
                if (!f.isFile() || !f.name.toLowerCase().endsWith('.jsonl')) continue;
                const fp = path.join(charDirPath, f.name);
                let st;
                try {
                    st = fs.statSync(fp);
                } catch {
                    continue;
                }
                if (st.size < minFileBytes) continue;
                scannedFiles++;

                let line0;
                let line0Bytes = 0;
                try {
                    const { lineRaw } = readFirstLineBounded(fp);
                    if (!lineRaw) continue;
                    line0Bytes = Buffer.byteLength(lineRaw, 'utf8');
                    line0 = JSON.parse(lineRaw);
                } catch {
                    continue;
                }

                const vars = line0?.chat_metadata?.variables;
                if (!vars || typeof vars !== 'object' || Array.isArray(vars)) continue;

                const fileStem = path.basename(f.name, '.jsonl');
                const foreignKeys = [];
                let fileForeignBytes = 0;

                for (const [k, v] of Object.entries(vars)) {
                    const cls = classifyForeignChatVarKey(k, v, fileStem, { minTimestampBytes: minKeyBytes });
                    if (!cls.isForeign) continue;
                    const valBytes = cls.bytes;
                    fileForeignBytes += valBytes;
                    foreignKeys.push({
                        key: k,
                        bytes: valBytes,
                        mb: +(valBytes / MB).toFixed(2),
                        kb: +(valBytes / 1024).toFixed(1),
                        valueType: Array.isArray(v) ? 'array' : typeof v,
                        reason: cls.reason,
                    });
                }

                if (foreignKeys.length > 0) {
                    foreignKeys.sort((a, b) => b.bytes - a.bytes);
                    totalForeignBytes += fileForeignBytes;
                    affectedFiles.push({
                        character: d.name,
                        fileName: f.name,
                        filePath: fp,
                        fileBytes: st.size,
                        fileMB: +(st.size / MB).toFixed(2),
                        line0Bytes,
                        line0MB: +(line0Bytes / MB).toFixed(2),
                        foreignBytes: fileForeignBytes,
                        foreignMB: +(fileForeignBytes / MB).toFixed(2),
                        foreignPct: st.size > 0 ? +((fileForeignBytes / st.size) * 100).toFixed(1) : 0,
                        totalVariableKeys: Object.keys(vars).length,
                        foreignKeys,
                    });
                }
            }
        }

        affectedFiles.sort((a, b) => b.foreignBytes - a.foreignBytes);
        return {
            ok: true,
            scannedFiles,
            affectedFiles,
            totalForeignBytes,
            totalForeignMB: +(totalForeignBytes / MB).toFixed(2),
            durationMs: Date.now() - startMs,
        };
    } catch (err) {
        return { ok: false, error: err.message, scannedFiles: 0, affectedFiles: [] };
    }
}

/**
 * Removes ONLY the explicitly confirmed foreign keys from Line 0 `chat_metadata.variables`
 * after creating and SHA-256 verifying a full backup copy, preserving Lines 1..EOF byte-for-byte.
 */
export async function cleanForeignChatMetadata(rawFilePath, keysToRemove, opts = {}) {
    const startMs = Date.now();
    const filePath = path.resolve(String(rawFilePath || '').trim().replace(/^"(.*)"$/, '$1'));
    if (!filePath || !fs.existsSync(filePath)) {
        return { ok: false, error: `Không tìm thấy file: ${filePath || '(trống)'}` };
    }
    if (!opts.allowAnyExt && !hasJsonlExtension(filePath)) {
        return { ok: false, error: 'Chỉ hỗ trợ dọn metadata trên file save .jsonl của SillyTavern.' };
    }
    const scope = validateChatFileScope(filePath, {
        stPath: opts.stPath || '',
        userHandle: opts.userHandle || 'default-user',
        allowOutsideWorkspace: opts.allowOutsideWorkspace === true,
    });
    if (!scope.ok) return scope;
    if (!Array.isArray(keysToRemove) || keysToRemove.length === 0) {
        return { ok: false, error: 'Chưa chọn key ngoại lai nào để dọn.' };
    }

    let stIn;
    try {
        stIn = fs.statSync(filePath);
        if (!stIn.isFile() || stIn.size <= 0) return { ok: false, error: 'File save rỗng hoặc không hợp lệ.' };
    } catch (err) {
        return { ok: false, error: `Không đọc được file: ${err.message}` };
    }

    const { lineRaw, newlineOffset } = readFirstLineBounded(filePath);
    if (!lineRaw) return { ok: false, error: 'Dòng 0 (metadata) bị rỗng.' };

    let line0;
    try {
        line0 = JSON.parse(lineRaw);
    } catch (err) {
        return { ok: false, error: `Lỗi JSON dòng 0: ${err.message}` };
    }

    const vars = line0?.chat_metadata?.variables;
    if (!vars || typeof vars !== 'object' || Array.isArray(vars)) {
        return { ok: false, error: 'Không tìm thấy chat_metadata.variables ở dòng 0.' };
    }

    const selectedSet = new Set(keysToRemove.map(k => String(k)));
    const removedKeys = [];
    for (const k of selectedSet) {
        if (Object.prototype.hasOwnProperty.call(vars, k)) {
            removedKeys.push(k);
        }
    }
    if (removedKeys.length === 0) {
        return { ok: false, error: 'Các key đã chọn không còn tồn tại trong file save.' };
    }

    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const backupDir = opts.backupDir ? path.resolve(String(opts.backupDir)) : null;
    if (backupDir && !fs.existsSync(backupDir)) {
        fs.mkdirSync(backupDir, { recursive: true });
    }
    const backupPath = backupDir
        ? path.join(backupDir, `${path.basename(filePath)}.bak-v8-${ts}`)
        : `${filePath}.bak-v8-${ts}`;

    try {
        const srcHash = await hashFileSha256Stream(filePath);
        fs.copyFileSync(filePath, backupPath);
        const stBak = fs.statSync(backupPath);
        const bakHash = await hashFileSha256Stream(backupPath);
        if (stBak.size !== stIn.size || bakHash !== srcHash) {
            try { fs.unlinkSync(backupPath); } catch {}
            return { ok: false, error: 'Sao lưu thất bại: checksum bản backup không khớp bản gốc, đã hủy thao tác!' };
        }
    } catch (err) {
        return { ok: false, error: `Không thể tạo bản backup an toàn: ${err.message}` };
    }

    for (const k of removedKeys) {
        delete vars[k];
    }

    const updatedLine0Str = JSON.stringify(line0) + (newlineOffset >= 0 ? '\n' : '');
    const expectedTailBytes = newlineOffset >= 0 ? (stIn.size - (newlineOffset + 1)) : 0;
    const tmpOut = `${filePath}.tmp-v8clean-${process.pid}-${Date.now()}`;
    const ws = fs.createWriteStream(tmpOut, { encoding: 'utf8', highWaterMark: CLEAN_STREAM_HWM });

    try {
        if (!ws.write(updatedLine0Str, 'utf8')) {
            await once(ws, 'drain');
        }
        if (newlineOffset >= 0 && expectedTailBytes > 0) {
            await new Promise(/** @param {(value?: void) => void} resolve */ (resolve, reject) => {
                const rsTail = fs.createReadStream(filePath, { start: newlineOffset + 1, highWaterMark: CLEAN_STREAM_HWM });
                let settled = false;
                const cleanup = () => {
                    ws.off('error', fail);
                };
                const fail = (err) => {
                    if (settled) return;
                    settled = true;
                    cleanup();
                    try { rsTail.destroy(); } catch {}
                    reject(err);
                };
                rsTail.on('error', fail);
                ws.on('error', fail);
                rsTail.on('close', () => {
                    if (settled) return;
                    settled = true;
                    cleanup();
                    resolve();
                });
                rsTail.pipe(ws, { end: false });
            });
        }
        await closeWriteStreamAndWait(ws);

        const stTmp = fs.statSync(tmpOut);
        const newLine0Bytes = Buffer.byteLength(updatedLine0Str, 'utf8');
        if (stTmp.size !== newLine0Bytes + expectedTailBytes) {
            throw new Error(`Kích thước file .tmp (${stTmp.size}) không khớp dự kiến (${newLine0Bytes + expectedTailBytes})`);
        }
        const { lineRaw: checkLine0Raw } = readFirstLineBounded(tmpOut);
        const checkLine0 = JSON.parse(checkLine0Raw);
        const checkVars = checkLine0?.chat_metadata?.variables || {};
        for (const rk of removedKeys) {
            if (Object.prototype.hasOwnProperty.call(checkVars, rk)) {
                throw new Error(`Xác thực .tmp thất bại: key "${rk}" vẫn còn tồn tại`);
            }
        }
        await renameWithRetry(tmpOut, filePath);
    } catch (err) {
        try { ws.destroy(); } catch {}
        try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut); } catch {}
        return { ok: false, error: `Lỗi ghi Atomic Write (file gốc vẫn nguyên vẹn): ${err.message}`, backupPath };
    }

    const stOut = fs.statSync(filePath);
    const savedBytes = Math.max(0, stIn.size - stOut.size);
    return {
        ok: true,
        filePath,
        fileName: path.basename(filePath),
        backupPath,
        removedKeys,
        keptKeysCount: Object.keys(vars).length,
        beforeBytes: stIn.size,
        afterBytes: stOut.size,
        savedBytes,
        beforeMB: +(stIn.size / MB).toFixed(2),
        afterMB: +(stOut.size / MB).toFixed(2),
        savedMB: +(savedBytes / MB).toFixed(2),
        savedPct: stIn.size > 0 ? +((savedBytes / stIn.size) * 100).toFixed(1) : 0,
        durationMs: Date.now() - startMs,
    };
}

/**
 * Safely repairs malformed .jsonl chat files (BOM, CRLF, JSON array wrapper, missing Line 0 header/integrity,
 * NUL bytes, or truncated corrupt lines rescued to a sidecar log). ALWAYS creates an untouched backup first.
 */
export async function repairChatJsonlFormat(rawFilePath, options = {}) {
    const startMs = Date.now();
    const inputPath = path.resolve(String(rawFilePath || '').trim().replace(/^"(.*)"$/, '$1'));
    if (!inputPath || !fs.existsSync(inputPath)) {
        return { ok: false, error: `Không tìm thấy file: ${inputPath || '(trống)'}` };
    }
    let stIn;
    try {
        stIn = fs.statSync(inputPath);
        if (!stIn.isFile()) {
            return { ok: false, error: 'Đường dẫn phải trỏ tới một file .jsonl.' };
        }
    } catch (err) {
        return { ok: false, error: `Không đọc được file: ${err.message}` };
    }
    if (!options.allowAnyExt && !hasJsonlExtension(inputPath)) {
        return { ok: false, error: 'Chỉ hỗ trợ sửa định dạng file save .jsonl của SillyTavern.' };
    }
    const scope = validateChatFileScope(inputPath, {
        stPath: options.stPath || '',
        userHandle: options.userHandle || 'default-user',
        allowOutsideWorkspace: options.allowOutsideWorkspace === true,
    });
    if (!scope.ok) return scope;
    if (stIn.size === 0) {
        return { ok: false, error: 'File save đang trống 0 byte — không thể khôi phục nội dung.' };
    }

    const dir = path.dirname(inputPath);
    const parsed = path.parse(inputPath);
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const ts = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    const backupPath = path.join(dir, `${parsed.name}.backup_before_repair_${ts}.jsonl`);
    try {
        await fs.promises.copyFile(inputPath, backupPath);
        const stBak = await fs.promises.stat(backupPath);
        if (stBak.size !== stIn.size) {
            throw new Error(`Kích thước bản backup (${stBak.size}) không khớp bản gốc (${stIn.size})`);
        }
    } catch (err) {
        return { ok: false, error: `Không thể tạo bản backup an toàn trước khi sửa: ${err.message}` };
    }

    const repairedIssues = [];
    const issueSet = new Set();
    const addIssue = (msg) => {
        if (!issueSet.has(msg)) {
            issueSet.add(msg);
            repairedIssues.push(msg);
        }
    };

    const outputPath = options.inPlace === true
        ? inputPath
        : makeUniqueDestPath(dir, parsed.name.replace(/\s+\[DA-SUA-DINH-DANG\](?:-\d+)?$/i, ''), '[DA-SUA-DINH-DANG]');
    const tmpOut = path.join(dir, `.${parsed.name}.strepair.${process.pid}.${Date.now()}.tmp`);
    const corruptEntries = [];
    let validMessages = 0;
    let outLineCount = 0;
    let hadBom = false;
    let hadCrlf = false;
    let hadBlankLines = false;
    let nulRepairedCount = 0;

    // Peek head bytes to detect UTF-8 BOM or accidental JSON Array export ([{...}, ...])
    let headText = '';
    try {
        const fd = fs.openSync(inputPath, 'r');
        try {
            const hBuf = Buffer.alloc(Math.min(4096, stIn.size));
            const n = fs.readSync(fd, hBuf, 0, hBuf.length, 0);
            if (n >= 3 && hBuf[0] === 0xEF && hBuf[1] === 0xBB && hBuf[2] === 0xBF) {
                hadBom = true;
            }
            headText = hBuf.toString('utf8', 0, n).replace(/^\uFEFF/, '').trimStart();
        } finally {
            fs.closeSync(fd);
        }
    } catch (err) {
        return { ok: false, error: `Không đọc được phần đầu file: ${err.message}`, backupPath };
    }

    if (hadBom) {
        addIssue('Đã gỡ bỏ ký tự ẩn UTF-8 BOM ở đầu file');
    }

    const guessedCharName = parsed.name.split(' - ')[0]?.trim() || path.basename(dir) || 'Character';
    const ws = fs.createWriteStream(tmpOut, { encoding: 'utf8', highWaterMark: CLEAN_STREAM_HWM });

    const writeOutLine = async (str) => {
        const payload = (outLineCount === 0 ? '' : '\n') + str;
        outLineCount++;
        if (!ws.write(payload, 'utf8')) {
            await once(ws, 'drain');
        }
    };

    const emitValidObject = async (obj, rawTrimmed, modifiedObj) => {
        if (outLineCount === 0) {
            const isHeader = obj.chat_metadata !== undefined
                || (obj.user_name !== undefined && obj.character_name !== undefined && obj.mes === undefined);
            if (!isHeader && (obj.mes !== undefined || obj.is_user !== undefined)) {
                const header = {
                    user_name: 'User',
                    character_name: guessedCharName,
                    create_date: new Date().toISOString(),
                    chat_metadata: { integrity: crypto.randomUUID() },
                };
                addIssue('Đã tạo lại dòng đầu (Header & chat_metadata.integrity) bị thiếu mà vẫn giữ nguyên tin nhắn #1');
                await writeOutLine(JSON.stringify(header));
                validMessages++;
                await writeOutLine(modifiedObj ? JSON.stringify(obj) : rawTrimmed);
                return;
            }
            let headerChanged = modifiedObj;
            if (!obj.chat_metadata || typeof obj.chat_metadata !== 'object' || Array.isArray(obj.chat_metadata)) {
                obj.chat_metadata = { integrity: crypto.randomUUID() };
                headerChanged = true;
                addIssue('Đã bổ sung chat_metadata.integrity bị thiếu ở dòng đầu');
            } else if (!obj.chat_metadata.integrity) {
                obj.chat_metadata.integrity = crypto.randomUUID();
                headerChanged = true;
                addIssue('Đã bổ sung chat_metadata.integrity bị thiếu ở dòng đầu');
            }
            await writeOutLine(headerChanged ? JSON.stringify(obj) : rawTrimmed);
            return;
        }
        validMessages++;
        await writeOutLine(modifiedObj ? JSON.stringify(obj) : rawTrimmed);
    };

    try {
        if (headText.startsWith('[') && stIn.size <= 64 * MB) {
            let rawAll = await fs.promises.readFile(inputPath, 'utf8');
            if (rawAll.includes('\r')) hadCrlf = true;
            if (rawAll.charCodeAt(0) === 0xFEFF) rawAll = rawAll.slice(1);
            let parsedArr = null;
            try {
                const candidate = JSON.parse(rawAll);
                if (Array.isArray(candidate)) parsedArr = candidate;
            } catch {}
            if (parsedArr) {
                addIssue(`Đã chuyển đổi định dạng JSON Array (${parsedArr.length} phần tử) sang chuẩn NDJSON từng dòng của SillyTavern`);
                for (let i = 0; i < parsedArr.length; i++) {
                    const item = parsedArr[i];
                    if (item && typeof item === 'object' && !Array.isArray(item)) {
                        await emitValidObject(item, JSON.stringify(item), true);
                    } else {
                        corruptEntries.push(`Phần tử #${i + 1}: ${JSON.stringify(item)}`);
                    }
                }
            } else {
                // Fall back to line-by-line streaming if array parse failed
                headText = '';
            }
        }

        if (outLineCount === 0 && !headText.startsWith('[')) {
            const rs = fs.createReadStream(inputPath, { encoding: 'utf8', highWaterMark: CLEAN_STREAM_HWM });
            rs.on('data', (chunk) => {
                if (!hadCrlf && typeof chunk === 'string' && chunk.includes('\r')) hadCrlf = true;
            });
            const rl = readline.createInterface({ input: rs, crlfDelay: Infinity });
            let rawLineNum = 0;
            try {
                for await (const rawLine of rl) {
                    rawLineNum++;
                    let line = rawLine;
                    if (rawLineNum === 1 && line.charCodeAt(0) === 0xFEFF) {
                        hadBom = true;
                        line = line.slice(1);
                    }
                    const trimmed = line.trim();
                    if (!trimmed) {
                        hadBlankLines = true;
                        continue;
                    }
                    let obj = null;
                    let modifiedObj = false;
                    let cleanStr = trimmed;
                    try {
                        obj = JSON.parse(cleanStr);
                    } catch {
                        if (cleanStr.includes('\0')) {
                            const strippedNul = cleanStr.replace(/\0+/g, '').trim();
                            try {
                                obj = JSON.parse(strippedNul);
                                cleanStr = strippedNul;
                                nulRepairedCount++;
                            } catch {}
                        }
                    }
                    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
                        corruptEntries.push(`Dòng ${rawLineNum}: ${trimmed}`);
                        continue;
                    }
                    await emitValidObject(obj, cleanStr, modifiedObj);
                }
            } finally {
                await closeReadStreamAndWait(rl, rs);
            }
        }

        if (hadCrlf) addIssue('Đã chuẩn hóa dấu xuống dòng Windows (CRLF) về chuẩn LF (.jsonl)');
        if (hadBlankLines) addIssue('Đã dọn bỏ các dòng trống dư thừa giữa file');
        if (nulRepairedCount > 0) addIssue(`Đã gỡ ký tự NUL (\\0) ở ${nulRepairedCount} dòng bị kẹt do ngắt đột ngột`);
        if (corruptEntries.length > 0) {
            addIssue(`Đã tách ${corruptEntries.length} dòng JSON bị cắt cụt/hỏng ra file log riêng để không chặn tải save`);
        }

        await closeWriteStreamAndWait(ws);

        if (outLineCount === 0) {
            throw new Error('Không tìm thấy dòng JSON hợp lệ nào để tạo lại file save.');
        }

        await renameWithRetry(tmpOut, outputPath);
    } catch (err) {
        try { ws.destroy(); } catch {}
        try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut); } catch {}
        return { ok: false, error: `Sửa định dạng thất bại (file gốc nguyên vẹn): ${err.message}`, backupPath };
    }

    let corruptLogPath = null;
    if (corruptEntries.length > 0) {
        corruptLogPath = path.join(dir, `${parsed.name}.corrupt_lines_${ts}.txt`);
        try {
            await fs.promises.writeFile(corruptLogPath, corruptEntries.join('\n') + '\n', 'utf8');
        } catch {}
    }

    const stOut = fs.statSync(outputPath);
    return {
        ok: true,
        inputPath,
        outputPath,
        outputFileName: path.basename(outputPath),
        backupPath,
        corruptLogPath,
        validMessages,
        totalLines: outLineCount,
        corruptLinesCount: corruptEntries.length,
        repairedIssues,
        hadChanges: repairedIssues.length > 0,
        beforeMB: +(stIn.size / MB).toFixed(2),
        afterMB: +(stOut.size / MB).toFixed(2),
        durationMs: Date.now() - startMs,
    };
}

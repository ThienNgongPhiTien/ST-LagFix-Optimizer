// @ts-check
import path from 'node:path';
import { deployTemplateSidecars, patchJsFile } from '../patch-primitives.mjs';
import { getRuntimeSidecarSpecs, isCoreHookApplied } from '../core-patch-specs.mjs';
import { applyAnchorReplacements } from '../structural-patcher.mjs';

const STORAGE_ENGINE_IMPORTS = [
    ['getSavedServerRamCfg', '_stGetChatSavedCfg'],
    ['compressColdHotChatEntries', '_stCompressColdHotChatEntries'],
    ['jsonlBufToJsonArrayBuf', '_stJsonlBufToJsonArrayBuf'],
    ['jsonlTextToJsonArray', '_stJsonlTextToJsonArray'],
    ['jsonlFileToJsonArrayBuf', '_stJsonlFileToJsonArrayBuf'],
    ['scanLargeChatFile', '_stScanLargeChatFile'],
    ['streamWriteChunk', '_stStreamWriteChunk'],
    ['streamNdjsonChatResponse', '_stStreamNdjsonChatResponse'],
    ['closeReadStreamAndWait', '_stCloseReadStreamAndWait'],
    ['closeWriteStreamAndWait', '_stCloseWriteStreamAndWait'],
    ['createLargeChatBackupController', '_stCreateLargeChatBackupController'],
    ['handleLargeChatImportRequest', '_stHandleLargeChatImportRequest'],
];

const MOBILE_HYDRATE_CHATS_IMPORTS = [
    ['MobileRehydrateError', '_stMobileRehydrateError'],
    ['isMobileHydrateRequest', '_stIsMobileHydrateRequest'],
    ['dehydrateChatJsonBufferForMobile', '_stDehydrateChatJsonBufferForMobile'],
    ['hasAnyMobileRefFast', '_stHasAnyMobileRefFast'],
    ['rehydrateChatArrayFromDisk', '_stRehydrateChatArrayFromDisk'],
    ['rehydrateJsonlFileFromDisk', '_stRehydrateJsonlFileFromDisk'],
];

/**
 * @param {import('../patch-primitives.mjs').BackupSession | null} backup
 * @returns {import('../patch-primitives.mjs').BackupSession | null}
 */
function createSafeBackupAdapter(backup) {
    if (!backup) return null;
    return /** @type {import('../patch-primitives.mjs').BackupSession} */ (/** @type {unknown} */ ({
        ...backup,
        backupFile: typeof backup.backupFile === 'function' ? backup.backupFile.bind(backup) : () => {},
        recordCreated: typeof backup.recordCreated === 'function' ? backup.recordCreated.bind(backup) : () => {},
        restoreSingleFile: typeof backup.restoreSingleFile === 'function' ? backup.restoreSingleFile.bind(backup) : () => {},
    }));
}

/**
 * @param {string} src
 * @param {string} modName
 * @param {string} varName
 * @returns {string}
 */
function ensureNodeBuiltinImport(src, modName, varName) {
    if (src.includes(`from 'node:${modName}'`) || src.includes(`from "${modName}"`) || src.includes(`from '${modName}'`) || src.includes(`from "node:${modName}"`)) {
        return src;
    }
    const line = `import ${varName} from 'node:${modName}';`;
    const fsImp = "import fs from 'node:fs';";
    return src.includes(fsImp) ? src.replace(fsImp, `${fsImp}\n${line}`) : `${line}\n${src}`;
}

/**
 * @param {string} src
 * @returns {string}
 */
function ensureStorageEngineImport(src) {
    const needed = STORAGE_ENGINE_IMPORTS.filter(([, alias]) => {
        if (!src.includes(alias)) return false;
        if (new RegExp(`(?:function|const|let|var)\\s+${alias}\\b`).test(src)) return false;
        if (new RegExp(`\\bas\\s+${alias}\\b`).test(src)) return false;
        return true;
    });
    if (needed.length === 0) return src;
    const importBlock = [
        'import {',
        ...needed.map(([exp, alias]) => `    ${exp} as ${alias},`),
        "} from '../st-v8-storage-engine.js';",
    ].join('\n');
    const fsImp = "import fs from 'node:fs';";
    return src.includes(fsImp) ? src.replace(fsImp, `${fsImp}\n${importBlock}`) : `${importBlock}\n${src}`;
}

/**
 * @param {string} src
 * @returns {string}
 */
function ensureMobileHydrateChatsImport(src) {
    const needed = MOBILE_HYDRATE_CHATS_IMPORTS.filter(([, alias]) => {
        if (!src.includes(alias)) return false;
        if (new RegExp(`(?:function|const|let|var)\\s+${alias}\\b`).test(src)) return false;
        if (new RegExp(`\\bas\\s+${alias}\\b`).test(src)) return false;
        return true;
    });
    if (needed.length === 0) return src;
    const importBlock = [
        'import {',
        ...needed.map(([exp, alias]) => `    ${exp} as ${alias},`),
        "} from '../st-v15-mobile-hydrate.js';",
    ].join('\n');
    const fsImp = "import fs from 'node:fs';";
    return src.includes(fsImp) ? src.replace(fsImp, `${fsImp}\n${importBlock}`) : `${importBlock}\n${src}`;
}

const WIN_SAFE_RENAME_HELPER_V112 = [
    '// [ST-LagFix v11.2.0] _stWinSafeRenameV112: Windows-safe rename (12 retries ~2.8s + chmod + verified copyFile fallback)',
    'async function _stRenameFileWindowsSafe(srcPath, destPath) {',
    '    let lastErr = null;',
    '    for (let attempt = 0; attempt < 12; attempt++) {',
    '        try {',
    '            await fs.promises.rename(srcPath, destPath);',
    "            return { ok: true, method: 'rename', srcRemoved: true };",
    '        } catch (rnErr) {',
    '            lastErr = rnErr;',
    '            const code = rnErr?.code;',
    "            if (code === 'EXDEV') break;",
    "            if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') throw rnErr;",
    '            if (attempt === 2 || attempt === 6) {',
    '                await fs.promises.chmod(destPath, 0o666).catch(() => {});',
    '            }',
    '            if (attempt < 11) {',
    '                await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));',
    '            }',
    '        }',
    '    }',
    '    const srcStat = await fs.promises.stat(srcPath);',
    '    if (!srcStat || !srcStat.isFile() || srcStat.size <= 0) {',
    "        throw lastErr || new Error('Source file invalid during Windows-safe rename fallback');",
    '    }',
    '    await fs.promises.chmod(destPath, 0o666).catch(() => {});',
    '    for (let c = 0; c < 4; c++) {',
    '        try {',
    '            await fs.promises.copyFile(srcPath, destPath);',
    '            break;',
    '        } catch (cpErr) {',
    '            const code = cpErr?.code;',
    "            if (c < 3 && (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES')) {",
    '                await new Promise((r) => setTimeout(r, 80 * (c + 1)));',
    '                continue;',
    '            }',
    '            throw cpErr;',
    '        }',
    '    }',
    '    const destStat = await fs.promises.stat(destPath);',
    '    if (!destStat || destStat.size !== srcStat.size || destStat.size <= 0) {',
    "        throw new Error('Verified copy fallback failed: size mismatch');",
    '    }',
    '    let srcRemoved = false;',
    '    for (let u = 0; u < 4; u++) {',
    '        try {',
    '            await fs.promises.unlink(srcPath);',
    '            srcRemoved = true;',
    '            break;',
    '        } catch (uErr) {',
    '            const code = uErr?.code;',
    "            if (code === 'ENOENT') { srcRemoved = true; break; }",
    "            if (u < 3 && (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES')) {",
    '                await new Promise((r) => setTimeout(r, 50 * (u + 1)));',
    '                continue;',
    '            }',
    '            break;',
    '        }',
    '    }',
    "    return { ok: true, method: 'copy', srcRemoved };",
    '}',
    'function _stWriteChatAtomic(filePath, jsonlData) {',
    '    return _stEnqueueChatFileOp(filePath, () => _stWriteChatAtomicDirect(filePath, jsonlData));',
    '}',
    'async function _stWriteChatAtomicDirect(filePath, jsonlData) {',
    "    if (typeof jsonlData !== 'string' || !jsonlData.trim()) {",
    "        throw new Error('Refusing to overwrite chat with empty data');",
    '    }',
    '    const dir = path.dirname(filePath);',
    '    await fs.promises.mkdir(dir, { recursive: true });',
    "    const tmpPath = filePath + '.sttmp.' + process.pid + '.' + Date.now() + '.' + Math.random().toString(36).slice(2, 7);",
    '    let keepTmpCleaned = false;',
    '    try {',
    "        await fs.promises.writeFile(tmpPath, jsonlData, 'utf8');",
    '        const rnRes = await _stRenameFileWindowsSafe(tmpPath, filePath);',
    '        keepTmpCleaned = Boolean(rnRes?.srcRemoved);',
    '    } finally {',
    '        if (!keepTmpCleaned) {',
    '            try { if (fs.existsSync(tmpPath)) await fs.promises.unlink(tmpPath); } catch {}',
    '        }',
    '    }',
    '    try { globalThis.__ST_INVALIDATE_CHAR_CHAT_STATS__?.(dir); } catch {}',
    '}',
].join('\n');

const WRITE_ATOMIC_BLOCK_V908 = [
    'const _stSaveSafetyShieldV908 = true;',
    'const _stChatWriteQueues = new Map();',
    'function _stEnqueueChatFileOp(filePath, taskFn) {',
    '    const prev = _stChatWriteQueues.get(filePath) || Promise.resolve();',
    '    const next = prev.catch(() => {}).then(taskFn);',
    '    _stChatWriteQueues.set(filePath, next);',
    '    next.finally(() => {',
    '        if (_stChatWriteQueues.get(filePath) === next) _stChatWriteQueues.delete(filePath);',
    '    }).catch(() => {});',
    '    return next;',
    '}',
    WIN_SAFE_RENAME_HELPER_V112,
].join('\n');

const SAFETY_AND_GET_BLOCK_V908 = [
    'function _stStripMqznOnMsg() {}',
    'function _stCompactOldMsgFields() {}',
    'function _stCompactChatArrayInPlace() {}',
    'function _stSleepBriefSync(ms) {',
    '    try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(1, ms | 0)); } catch {}',
    '}',
    'function _stInspectDiskChatHead(filePath) {',
    '    const out = { size: 0, lineCount: 0, integrity: null, firstSendDate: null };',
    '    let fd;',
    '    try {',
    '        const st = fs.statSync(filePath);',
    '        out.size = st.size;',
    '        if (st.size <= 0) return out;',
    '        for (let oa = 0; oa < 4; oa++) {',
    '            try {',
    "                fd = fs.openSync(filePath, 'r');",
    '                break;',
    '            } catch (oErr) {',
    '                const c = oErr?.code;',
    "                if (oa < 3 && (c === 'EBUSY' || c === 'EPERM' || c === 'EACCES')) {",
    '                    _stSleepBriefSync(15 * (oa + 1));',
    '                    continue;',
    '                }',
    '                throw oErr;',
    '            }',
    '        }',
    '        if (fd === undefined) return out;',
    '        const chunk = Buffer.allocUnsafe(65536);',
    '        const line0Parts = [];',
    '        let line0Bytes = 0;',
    '        let line0TooLarge = false;',
    '        const line1Parts = [];',
    '        let line1Bytes = 0;',
    '        let line1TooLarge = false;',
    '        let currentLineHasData = false;',
    '        let lineIdx = 0;',
    '        let pos = 0;',
    '        while (pos < st.size && lineIdx < 5) {',
    '            const n = fs.readSync(fd, chunk, 0, Math.min(chunk.length, st.size - pos), pos);',
    '            if (n <= 0) break;',
    '            pos += n;',
    '            let off = 0;',
    '            while (off < n && lineIdx < 5) {',
    '                const nl = chunk.indexOf(0x0A, off);',
    '                const segEnd = (nl !== -1 && nl < n) ? nl : n;',
    '                if (segEnd > off) {',
    '                    const sub = chunk.subarray(off, segEnd);',
    '                    if (!currentLineHasData) {',
    '                        for (let k = 0; k < sub.length; k++) {',
    '                            const b = sub[k];',
    '                            if (b !== 0x20 && b !== 0x09 && b !== 0x0D) { currentLineHasData = true; break; }',
    '                        }',
    '                    }',
    '                    if (lineIdx === 0 && !line0TooLarge) {',
    '                        if (line0Bytes + sub.length <= 64 * 1024 * 1024) {',
    '                            line0Parts.push(Buffer.from(sub));',
    '                            line0Bytes += sub.length;',
    '                        } else {',
    '                            line0TooLarge = true;',
    '                            line0Parts.length = 0;',
    '                        }',
    '                    } else if (lineIdx === 1 && !line1TooLarge) {',
    '                        if (line1Bytes + sub.length <= 4 * 1024 * 1024) {',
    '                            line1Parts.push(Buffer.from(sub));',
    '                            line1Bytes += sub.length;',
    '                        } else {',
    '                            line1TooLarge = true;',
    '                            line1Parts.length = 0;',
    '                        }',
    '                    }',
    '                }',
    '                if (nl !== -1 && nl < n) {',
    '                    if (currentLineHasData) {',
    '                        lineIdx++;',
    '                        currentLineHasData = false;',
    '                    }',
    '                    off = nl + 1;',
    '                } else {',
    '                    off = n;',
    '                }',
    '            }',
    '        }',
    '        if (currentLineHasData && lineIdx < 5) lineIdx++;',
    '        out.lineCount = lineIdx;',
    '        if (!line0TooLarge && line0Parts.length > 0) {',
    '            try {',
    "                const l0 = Buffer.concat(line0Parts).toString('utf8').replace(/^\\uFEFF/, '').trim();",
    '                if (l0) {',
    '                    const h = JSON.parse(l0);',
    '                    out.integrity = h?.chat_metadata?.integrity || null;',
    '                }',
    '            } catch {}',
    '        }',
    '        if (!line1TooLarge && line1Parts.length > 0) {',
    '            try {',
    "                const l1 = Buffer.concat(line1Parts).toString('utf8').trim();",
    '                if (l1) {',
    '                    const m1 = JSON.parse(l1);',
    '                    out.firstSendDate = m1?.send_date || null;',
    '                }',
    '            } catch {}',
    '        }',
    '    } catch {} finally {',
    '        if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }',
    '    }',
    '    return out;',
    '}',
    'function _stLogIntegrityReject(stage, filePath, incomingSlug, headerObj, newLines, newBytes, preDisk) {',
    '    try {',
    '        const d = preDisk || _stInspectDiskChatHead(filePath);',
    "        console.warn('[ST-LagFix Integrity] Rejected save at ' + stage + ':', JSON.stringify({",
    "            file: path.basename(String(filePath || '')),",
    '            diskIntegrity: d?.integrity || null,',
    '            incomingIntegrity: incomingSlug || null,',
    '            diskLines: d?.lineCount ?? null,',
    '            newLines: Number(newLines) || 0,',
    '            diskBytes: d?.size ?? null,',
    '            newBytes: Number(newBytes) || 0,',
    '            tainted: Boolean(headerObj?.chat_metadata?.tainted),',
    '        }));',
    '    } catch {}',
    '}',
    'function _stTryHealMissingIntegritySlug(filePath, headerObj, newLines, newFirstMsg) {',
    '    try {',
    "        if (!filePath || !headerObj || typeof headerObj !== 'object' || !fs.existsSync(filePath)) return null;",
    '        const disk = _stInspectDiskChatHead(filePath);',
    '        if (!disk.integrity || disk.size <= 0) return null;',
    '        if (newLines < 2 || newLines < Math.min(disk.lineCount, 5)) return null;',
    "        if (!newFirstMsg || !newFirstMsg.name || newFirstMsg.mes === '...') return null;",
    '        if (!disk.firstSendDate || newFirstMsg.send_date !== disk.firstSendDate) return null;',
    "        if (!headerObj.chat_metadata || typeof headerObj.chat_metadata !== 'object') headerObj.chat_metadata = {};",
    '        headerObj.chat_metadata.integrity = disk.integrity;',
    "        console.warn('[ST-LagFix Integrity] Auto-preserved missing integrity slug on non-destructive save:', path.basename(filePath));",
    '        return disk.integrity;',
    '    } catch { return null; }',
    '}',
    '// [ST-LagFix v11.5.1] _stCheckChatIntegritySafeV1151',
    'async function _stCheckChatIntegritySafe(filePath, integritySlug) {',
    "    if (typeof checkChatIntegrity !== 'function') return true;",
    '    const before = fs.statSync(filePath, { bigint: true, throwIfNoEntry: false });',
    '    const valid = await checkChatIntegrity(filePath, integritySlug, before);',
    '    const after = fs.statSync(filePath, { bigint: true, throwIfNoEntry: false });',
    '    return Boolean(',
    '        valid &&',
    '        before?.ino === after?.ino &&',
    '        before?.mtimeNs === after?.mtimeNs &&',
    '        before?.size === after?.size,',
    '    );',
    '}',
    'function _stWriteSafetyBackupCopy(filePath, backupDirectory, cardName) {',
    '    try {',
    '        if (!filePath || !backupDirectory || !fs.existsSync(filePath)) return null;',
    "        const safeBase = typeof getBackupKey === 'function' ? getBackupKey(cardName || 'chat') : String(cardName || 'chat');",
    "        const safeKey = String(safeBase).replace(/[^a-z0-9_-]/gi, '_').slice(0, 64);",
    "        const ts = typeof generateTimestamp === 'function' ? generateTimestamp() : String(Date.now());",
    "        const protectedDir = path.join(backupDirectory, '_safety_protected');",
    '        fs.mkdirSync(protectedDir, { recursive: true });',
    "        const protectedPath = path.join(protectedDir, 'safety_chat_' + safeKey + '_' + ts + '.jsonl');",
    '        fs.copyFileSync(filePath, protectedPath);',
    "        try { fs.copyFileSync(filePath, path.join(backupDirectory, 'chat_safety_' + safeKey + '_' + ts + '.jsonl')); } catch {}",
    '        return protectedPath;',
    '    } catch { return null; }',
    '}',
    'function _stGuardDestructiveChatSave({ filePath, newLines, newFirstMsg, newBytes, force, backupDirectory, cardName, chatData, jsonlData, headerObj }) {',
    '    if (!filePath || !fs.existsSync(filePath)) return;',
    '    const disk = _stInspectDiskChatHead(filePath);',
    '    if (disk.size <= 0) return;',
    '    if (disk.size >= 4096 && newLines <= 2 && (newBytes < disk.size * 0.4 || disk.lineCount >= 4)) {',
    "        const bkKey = typeof getBackupKey === 'function' ? getBackupKey(cardName || 'chat') : cardName;",
    "        const ts = typeof generateTimestamp === 'function' ? generateTimestamp() : String(Date.now());",
    "        const savedByStore = (typeof stSqliteStore !== 'undefined' && typeof stSqliteStore?.guardChatSizeDrop === 'function')",
    "            ? stSqliteStore.guardChatSizeDrop(filePath, jsonlData || '', Array.isArray(chatData) ? chatData : new Array(newLines), backupDirectory, bkKey, ts, { newBytes })",
    '            : null;',
    '        if (!savedByStore) _stWriteSafetyBackupCopy(filePath, backupDirectory, cardName);',
    '    }',
    '    if (force) return;',
    '    const hdr = headerObj || (Array.isArray(chatData) ? chatData[0] : null);',
    '    const incomingSlug = hdr?.chat_metadata?.integrity || null;',
    '    const isTaintedWithMatchingSlug = Boolean(hdr?.chat_metadata?.tainted === true && disk.integrity && incomingSlug === disk.integrity);',
    '    if (newLines <= 1 && disk.lineCount >= 2) {',
    '        if (isTaintedWithMatchingSlug) return;',
    "        _stLogIntegrityReject('guard:0-msg', filePath, incomingSlug, hdr, newLines, newBytes, disk);",
    '        throw new IntegrityMismatchError(\'Blocked 0-message overwrite of existing chat "\' + filePath + \'"\');',
    '    }',
    "    if (newLines === 2 && disk.lineCount >= 3 && (!newFirstMsg?.name || newFirstMsg?.mes === '...')) {",
    '        if (isTaintedWithMatchingSlug && newFirstMsg?.name && disk.firstSendDate && newFirstMsg?.send_date === disk.firstSendDate) return;',
    "        _stLogIntegrityReject('guard:placeholder', filePath, incomingSlug, hdr, newLines, newBytes, disk);",
    '        throw new IntegrityMismatchError(\'Blocked placeholder overwrite of existing chat "\' + filePath + \'"\');',
    '    }',
    '    if (disk.lineCount >= 4 && disk.size >= 4096 && newLines <= 2 && newBytes < disk.size * 0.4 && !disk.integrity && newFirstMsg?.send_date !== disk.firstSendDate) {',
    "        _stLogIntegrityReject('guard:legacy-truncation', filePath, incomingSlug, hdr, newLines, newBytes, disk);",
    '        throw new IntegrityMismatchError(\'Blocked catastrophic save truncation of legacy chat "\' + filePath + \'"\');',
    '    }',
    '}',
    'const _stLargeBackupLastAt = new Map();',
    'const {',
    '    backupLargeChatAsync: _stBackupLargeChatAsync,',
    '    flushLargeChatBackupsSync: _stFlushLargeChatBackupsSync,',
    '} = _stCreateLargeChatBackupController({',
    '    lastAtMap: _stLargeBackupLastAt,',
    '    enqueueChatFileOp: _stEnqueueChatFileOp,',
    '    getBackupKey,',
    '    generateTimestamp,',
    '    removeOldBackups,',
    '    getIsBackupEnabled: () => isBackupEnabled,',
    '    getMaxTotalChatBackups: () => maxTotalChatBackups,',
    '    getChatBackupsPrefix: () => CHAT_BACKUPS_PREFIX,',
    "    getIsProcessExiting: () => typeof _stProcessExiting !== 'undefined' && _stProcessExiting,",
    '});',
    'async function _stStreamChatGetResponse(request, response, chatFilePath) {',
    '    // [ST-LagFix v11.3.1] _stIntegrityRaceFixV1131',
    '    const _pendingWrite = _stChatWriteQueues.get(chatFilePath);',
    '    if (_pendingWrite) {',
    '        await _pendingWrite.catch(() => {});',
    '    }',
    '    let st = null;',
    '    let statErr = null;',
    '    for (let attempt = 0; attempt < 3; attempt++) {',
    '        try {',
    '            st = fs.statSync(chatFilePath);',
    '            statErr = null;',
    '            break;',
    '        } catch (err) {',
    '            statErr = err;',
    "            if (err?.code === 'ENOENT') {",
    "                response.setHeader('Content-Type', 'application/json; charset=utf-8');",
    "                response.setHeader('X-ST-Chat-Status', 'missing');",
    "                return response.send('[]');",
    '            }',
    '            if (attempt < 2) await new Promise((r) => setTimeout(r, 40));',
    '        }',
    '    }',
    '    if (!st) {',
    "        console.error('[ST-LagFix getChat] Temporary stat error:', chatFilePath, statErr?.message || statErr);",
    "        return response.status(503).json({ error: 'Temporary chat read error' });",
    '    }',
    '    if (st.size === 0) {',
    "        response.setHeader('Content-Type', 'application/json; charset=utf-8');",
    "        return response.send('[]');",
    '    }',
    "    const ndjsonHdr = String(request.headers['x-st-ndjson'] || '');",
    "    const _stUa = String(request.headers['user-agent'] || '');",
    "    const _stDevMem = Number(request.headers['sec-ch-device-memory'] || request.headers['device-memory'] || 0);",
    "    const _stIsLowRamOrAndroid = /android/i.test(_stUa) || (_stDevMem > 0 && _stDevMem <= 6) || process.platform === 'android';",
    "    const _stIsIosOrThin = /iPhone|iPad|iPod/i.test(_stUa) || String(request.headers?.['x-st-thin'] || '') === '1';",
    '    const _stNdjsonThresholdBytes = _stIsIosOrThin ? 4 * 1024 * 1024 : (_stIsLowRamOrAndroid ? 8 * 1024 * 1024 : 24 * 1024 * 1024);',
    "    if ((st.size >= _stNdjsonThresholdBytes && ndjsonHdr === '1') || ndjsonHdr === 'force') {",
    '        // [ST-LagFix v9.0.8 / v14.0.0 / v14.1.0] _stNdjsonStripStream _stDynamicNdjsonV14 _stIosThinNdjsonV141',
    '        await _stStreamNdjsonChatResponse(response, chatFilePath, st.size, { request });',
    '        return;',
    '    }',
].join('\n');

const GET_CHAT_BUF_CACHED_V909 = [
    '// [ST-LagFix v6.0.0 / v9.0.9] _stChatBufSendV6 _stReadIoStrictV909',
    'function getChatJsonBufCached(chatFilePath) {',
    '    try {',
    '        const st = fs.statSync(chatFilePath);',
    '        if (st.size === 0) return _ST_B_EMPTY;',
    "        const _tp = typeof tryParse === 'function' ? tryParse : null;",
    '        if (hotChatRamMaxBytes <= 0) return _stJsonlFileToJsonArrayBuf(chatFilePath, _tp);',
    '        const hit = hotChatJsonCache.get(chatFilePath);',
    '        if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {',
    '            hotChatJsonCache.delete(chatFilePath);',
    '            hotChatJsonCache.set(chatFilePath, hit);',
    '            hotChatHits++;',
    '            if (hit.zstd) return zlib.zstdDecompressSync(hit.zBuf || hit.buf);',
    '            if (hit.jsonBuf) return hit.jsonBuf;',
    "            if (typeof hit.json === 'string') {",
    "                hit.jsonBuf = Buffer.from(hit.json, 'utf8');",
    '                hit.json = null;',
    '                return hit.jsonBuf;',
    '            }',
    '        }',
    '        hotChatMisses++;',
    '        const jsonBuf = _stJsonlFileToJsonArrayBuf(chatFilePath, _tp);',
    '        const bytes = jsonBuf.length;',
    '        if (bytes > 2 && bytes <= hotChatRamMaxBytes * 0.65) {',
    '            _deleteHotChatEntry(chatFilePath);',
    '            _evictHotChatsToCap(bytes);',
    '            hotChatJsonCache.set(chatFilePath, { mtimeMs: st.mtimeMs, size: st.size, bytes, rawBytes: bytes, zstd: false, jsonBuf, zBuf: null });',
    '            hotChatJsonBytes += bytes;',
    '        }',
    '        return jsonBuf;',
    '    } catch (err) {',
    "        if (err?.code === 'ENOENT') return _ST_B_EMPTY;",
    '        throw err;',
    '    }',
    '}',
].join('\n');

const READ_IO_STRICT_GUARD_V909 = [
    '    if (st.size > 0 && (!_cachedChatBuf || _cachedChatBuf.length <= 2)) {',
    "        console.error('[ST-LagFix getChat] Non-empty chat produced empty buffer — returning 503:', chatFilePath, st.size);",
    "        return response.status(503).json({ error: 'Temporary chat read error' });",
    '    }',
].join('\n');

const BIG_STREAM_BLOCK_V123 = [
    '    if (st.size > 450 * 1024 * 1024) {',
    '        try { response.setTimeout(0); } catch {}',
    "        response.setHeader('Content-Type', 'application/json; charset=utf-8');",
    '        let _stClientClosed = false;',
    "        const _stRsBig = fs.createReadStream(chatFilePath, { encoding: 'utf8', highWaterMark: 1024 * 1024 });",
    '        const _stRlBig = readline.createInterface({',
    '            input: _stRsBig,',
    '            crlfDelay: Infinity,',
    '        });',
    '        const _stOnResClose = () => {',
    '            if (!response.writableEnded) {',
    '                _stClientClosed = true;',
    '                try { _stRlBig.close(); } catch {}',
    '                try { _stRsBig.destroy(); } catch {}',
    '            }',
    '        };',
    "        response.once?.('close', _stOnResClose);",
    '        let first = true;',
    '        try {',
    "            await _stStreamWriteChunk(response, '[');",
    '            for await (const line of _stRlBig) {',
    '                if (_stClientClosed || response.destroyed) break;',
    '                const tr = line.trim();',
    '                if (!tr) continue;',
    "                await _stStreamWriteChunk(response, (first ? '' : ',') + tr);",
    '                first = false;',
    '            }',
    '        } finally {',
    '            response.off?.(\'close\', _stOnResClose);',
    '            try { _stRlBig.close(); } catch {}',
    '            try { _stRsBig.destroy(); } catch {}',
    '        }',
    '        if (!_stClientClosed && !response.destroyed && !response.writableEnded) {',
    "            await _stStreamWriteChunk(response, ']');",
    '            response.end();',
    '        }',
    '        return;',
    '    }',
].join('\n');

const LIVE_CHAT_CACHE_DECLS = `const chatInfoRamCache = new Map();
const CHAT_INFO_CACHE_MAX = 4000;
const hotChatJsonCache = new Map();
const _stHasChatZstd = typeof zlib.zstdCompressSync === 'function' && typeof zlib.zstdDecompressSync === 'function';
const _stChatZstdOpts = _stHasChatZstd && zlib.constants?.ZSTD_c_compressionLevel !== undefined ? { params: { [zlib.constants.ZSTD_c_compressionLevel]: 1 } } : undefined;
let hotChatJsonBytes = 0;
let hotChatZstdEntries = 0;
let hotChatZstdSavedBytes = 0;
let hotChatHits = 0;
let hotChatMisses = 0;
function _calcHotChatMaxBytes(budgetMB) {
    if (process.platform === 'android') return Math.max(16, Math.min(256, Math.round(budgetMB * 0.12))) * 1024 * 1024;
    return Math.max(64, Math.min(4096, Math.round(budgetMB * 0.25))) * 1024 * 1024;
}
let hotChatRamMaxBytes = (() => {
    const cfg = _stGetChatSavedCfg();
    const _chatMax = process.platform === 'android' ? 256 : 4096;
    if (cfg?.mode === 'custom' && Number.isFinite(Number(cfg.caches?.chatsMB))) {
        return Math.max(0, Math.min(_chatMax, Math.round(Number(cfg.caches.chatsMB)))) * 1024 * 1024;
    }
    return _calcHotChatMaxBytes(Number(process.env.ST_SERVER_RAM_BUDGET_MB) || Math.round((os.totalmem() / 1048576) * 0.25));
})();
function _deleteHotChatEntry(k) {
    const old = hotChatJsonCache.get(k);
    if (!old) return;
    hotChatJsonBytes = Math.max(0, hotChatJsonBytes - (old.bytes || 0));
    if (old.zstd) {
        hotChatZstdEntries = Math.max(0, hotChatZstdEntries - 1);
        hotChatZstdSavedBytes = Math.max(0, hotChatZstdSavedBytes - Math.max(0, (old.rawBytes || old.bytes) - old.bytes));
    }
    hotChatJsonCache.delete(k);
}
function _compressColdHotChats(targetMaxBytes, keepHot = 1) {
    const res = _stCompressColdHotChatEntries(hotChatJsonCache, {
        hasZstd: _stHasChatZstd,
        zstdOpts: _stChatZstdOpts,
        currentBytes: hotChatJsonBytes,
        targetMaxBytes,
        keepHot,
        minEntryBytes: 131072,
    });
    hotChatJsonBytes = res.totalBytes;
    hotChatZstdEntries += res.compressedCount;
    hotChatZstdSavedBytes += res.savedBytes;
}
function _evictHotChatsToCap(reserveBytes = 0) {
    if (hotChatRamMaxBytes <= 0) {
        hotChatJsonCache.clear();
        hotChatJsonBytes = 0;
        hotChatZstdEntries = 0;
        hotChatZstdSavedBytes = 0;
        return;
    }
    const target = Math.max(0, hotChatRamMaxBytes - reserveBytes);
    if (hotChatJsonBytes > target) _compressColdHotChats(target, reserveBytes > 0 ? 1 : 2);
    while (hotChatJsonBytes > target && hotChatJsonCache.size > 0) {
        _deleteHotChatEntry(hotChatJsonCache.keys().next().value);
    }
}
(globalThis.__ST_SERVER_RAM_BUS__ ||= { caches: {} }).caches.chats = {
    getStats: () => ({
        usedBytes: hotChatJsonBytes,
        maxBytes: hotChatRamMaxBytes,
        entries: hotChatJsonCache.size,
        metaEntries: chatInfoRamCache.size,
        zstdEntries: hotChatZstdEntries,
        zstdSavedBytes: hotChatZstdSavedBytes,
        hits: hotChatHits,
        misses: hotChatMisses,
    }),
    setBudgetMB: (mb) => {
        hotChatRamMaxBytes = _calcHotChatMaxBytes(mb);
        _evictHotChatsToCap();
    },
    setDirectCap: (mb) => {
        const _chatMax = process.platform === 'android' ? 256 : 4096;
        hotChatRamMaxBytes = Math.max(0, Math.min(_chatMax, Math.round(Number(mb) || 0))) * 1024 * 1024;
        _evictHotChatsToCap();
    },
    clear: () => {
        hotChatJsonCache.clear();
        chatInfoRamCache.clear();
        hotChatJsonBytes = 0;
        hotChatZstdEntries = 0;
        hotChatZstdSavedBytes = 0;
        hotChatHits = 0;
        hotChatMisses = 0;
    },
};
function invalidateChatRamCaches(chatFilePath) {
    if (!chatFilePath) return;
    if (typeof stSqliteStore !== 'undefined' && stSqliteStore?.deleteChatMeta) stSqliteStore.deleteChatMeta(chatFilePath);
    try { globalThis.__ST_INVALIDATE_CHAR_CHAT_STATS__?.(path.dirname(chatFilePath)); } catch {}
    chatInfoRamCache.delete(chatFilePath + '|0');
    chatInfoRamCache.delete(chatFilePath + '|1');
    const hit = hotChatJsonCache.get(chatFilePath);
    if (!hit) return;
    try {
        const st = fs.statSync(chatFilePath);
        if (hit.mtimeMs === st.mtimeMs && hit.size === st.size) return;
    } catch {}
    _deleteHotChatEntry(chatFilePath);
}
${WRITE_ATOMIC_BLOCK_V908}
function _stSendChatJsonBufFast(req, res, buf) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const ip = req.socket?.remoteAddress || '';
    const isLoopback = !req.headers['x-forwarded-for'] && (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1');
    if (isLoopback) {
        res.statusCode = 200;
        res.setHeader('Content-Length', buf.length);
        return res.end(buf);
    }
    return res.send(buf);
}
const _ST_B_EMPTY = Buffer.from('[]', 'utf8');
function _stJsonlFileToJsonArray(chatFilePath) {
    return _stJsonlFileToJsonArrayBuf(chatFilePath, typeof tryParse === 'function' ? tryParse : null).toString('utf8');
}
function _stPrewarmHotChatFromJsonl(chatFilePath, jsonlData) {
    try {
        if (!chatFilePath || !jsonlData || hotChatRamMaxBytes <= 0) return;
        const raw = _stJsonlTextToJsonArray(jsonlData);
        if (!raw || raw === '[]') return;
        const jsonBuf = Buffer.from(raw, 'utf8');
        const bytes = jsonBuf.length;
        if (bytes <= 2 || bytes > hotChatRamMaxBytes * 0.65) return;
        const st = fs.statSync(chatFilePath);
        _deleteHotChatEntry(chatFilePath);
        _evictHotChatsToCap(bytes);
        hotChatJsonCache.set(chatFilePath, { mtimeMs: st.mtimeMs, size: st.size, bytes, rawBytes: bytes, zstd: false, jsonBuf, zBuf: null });
        hotChatJsonBytes += bytes;
    } catch {}
}
${GET_CHAT_BUF_CACHED_V909}
function getChatJsonArrayCached(chatFilePath) {
    return getChatJsonBufCached(chatFilePath).toString('utf8');
}
${SAFETY_AND_GET_BLOCK_V908}
${BIG_STREAM_BLOCK_V123}
    const _cachedChatBuf = getChatJsonBufCached(chatFilePath);
${READ_IO_STRICT_GUARD_V909}
    if (_stIsMobileHydrateRequest(request)) {
        const _stMobBuf = _stDehydrateChatJsonBufferForMobile(_cachedChatBuf).buf;
        return await _stSendChatJsonBufFast(request, response, _stMobBuf);
    }
    return _stSendChatJsonBufFast(request, response, _cachedChatBuf);
}

`;

const IMP_STREAM_WRAPPERS = [
    'async function _stImpCloseReadStream(rl, rs) {',
    '    return await _stCloseReadStreamAndWait(rl, rs);',
    '}',
    'async function _stImpCloseWriteStream(ws) {',
    '    return await _stCloseWriteStreamAndWait(ws);',
    '}',
].join('\n');

const IMP_ROUTE_CODE = [
    '// _stImportLargeHardenedV123',
    "router.post('/st-import-large', async function (request, response) {",
    '    try { request.setTimeout(0); } catch {}',
    '    try { response.setTimeout(0); } catch {}',
    '    const maxImportBytes = Math.max(64 * 1024 * 1024, Number(process.env.ST_MAX_LARGE_IMPORT_BYTES) || (4 * 1024 * 1024 * 1024));',
    "    const declaredLen = Number(request.headers?.['content-length']);",
    '    if (Number.isFinite(declaredLen) && declaredLen > maxImportBytes) {',
    "        return response.status(413).json({ ok: false, error: 'File vượt quá giới hạn dung lượng nhập (' + Math.round(maxImportBytes / (1024 * 1024)) + ' MB).' });",
    '    }',
    '    return await _stHandleLargeChatImportRequest(request, response, {',
    '        sanitize,',
    '        isPathUnderParent,',
    '        humanizedDateTime,',
    "        renameFileWindowsSafe: typeof _stRenameFileWindowsSafe === 'function' ? _stRenameFileWindowsSafe : null,",
    '        invalidateChatRamCaches,',
    '        closeReadStream: _stImpCloseReadStream,',
    '        closeWriteStream: _stImpCloseWriteStream,',
    '        maxImportBytes,',
    '    });',
    '});',
    '',
].join('\n');

const SIGNAL_EXIT_BLOCK_V1095 = [
    'let _stProcessExiting = false;',
    'function _stFlushAllChatBackupsSync() {',
    '    _stProcessExiting = true;',
    '    for (const func of backupFunctions.values()) {',
    '        try { func.flush(); } catch {}',
    '    }',
    "    if (typeof _stFlushLargeChatBackupsSync === 'function') _stFlushLargeChatBackupsSync();",
    '}',
    "process.on('exit', _stFlushAllChatBackupsSync);",
    "process.prependListener('SIGINT', _stFlushAllChatBackupsSync);",
    "process.prependListener('SIGTERM', _stFlushAllChatBackupsSync);",
].join('\n');

const STREAM_SAVE_CODE = [
    '// [ST-LagFix v11.3.1] Lossless streaming NDJSON save route (_stSaveSafetyShieldV908 _stSaveSafetyShieldV909 _stStreamCompleteFixV112 _stIntegrityRaceFixV1131 _stSaveReliabilityV1556)',
    "router.post('/st-save-stream', async function (request, response) {",
    '    try { request.setTimeout(0); } catch {}',
    '    try { response.setTimeout(0); } catch {}',
    "    const rawAvatar = String(request.query.avatar_url || '').trim();",
    "    if (!rawAvatar || rawAvatar.includes('..') || rawAvatar.includes('/') || rawAvatar.includes('\\\\') || path.basename(rawAvatar) !== rawAvatar) {",
    "        return response.status(400).json({ error: 'Invalid avatar_url' });",
    '    }',
    "    const cardName = rawAvatar.replace(/\\.png$/i, '');",
    "    const rawFile = String(request.query.file_name || '').trim();",
    "    const safeFile = sanitize(rawFile.replace(/\\.jsonl$/i, '') + '.jsonl');",
    '    if (!cardName || !safeFile) {',
    "        return response.status(400).json({ error: 'Invalid file_name' });",
    '    }',
    '    const dirPath = path.join(request.user.directories.chats, cardName);',
    '    const chatFilePath = path.join(dirPath, safeFile);',
    '    if (!isPathUnderParent(request.user.directories.chats, chatFilePath)) {',
    '        return response.sendStatus(400);',
    '    }',
    '    fs.mkdirSync(dirPath, { recursive: true });',
    "    const force = request.query.force === '1' || request.query.force === 'true';",
    "    const isNewChat = request.query.new_chat === '1' || request.query.new_chat === 'true';",
    "    let tmpSave = chatFilePath + '.stsave.' + process.pid + '.' + Date.now() + '.' + Math.random().toString(36).slice(2, 7) + '.tmp';",
    "    let rehydratedTmp = '';",
    '    let rl = null;',
    '    let fh = null;',
    '    const writeBuf = [];',
    '    let writeBufBytes = 0;',
    '    const flushBuf = async () => {',
    '        if (!fh || writeBuf.length === 0) return;',
    '        const data = Buffer.concat(writeBuf);',
    '        writeBuf.length = 0;',
    '        writeBufBytes = 0;',
    '        let offset = 0;',
    '        while (offset < data.length) {',
    '            const { bytesWritten } = await fh.write(data, offset, data.length - offset);',
    "            if (bytesWritten <= 0) throw new Error('Short write to temp chat file');",
    '            offset += bytesWritten;',
    '        }',
    '    };',
    '    let lineIdx = 0;',
    '    let writtenBytes = 0;',
    '    let firstMsgObj = null;',
    '    let savedHeaderSlug;',
    '    let savedHeaderObj = null;',
    '    let savedHeaderRawBytes = 0;',
    '    let hasMobileRefs = false;',
    '    let clientAborted = false;',
    '    const onReqAbort = () => { clientAborted = true; };',
    '    const onReqClose = () => { if (!request.complete) clientAborted = true; };',
    "    request.on('aborted', onReqAbort);",
    "    request.on('close', onReqClose);",
    '    try {',
    "        fh = await fs.promises.open(tmpSave, 'w');",
    '        if (clientAborted || request.aborted || (request.destroyed && !request.complete)) {',
    '            if (!response.headersSent && !response.writableEnded) {',
    "                try { response.status(499).json({ error: 'Client aborted chat stream' }); } catch {}",
    '            }',
    '            return;',
    '        }',
    '        rl = readline.createInterface({ input: request, crlfDelay: Infinity });',
    '        for await (const line of rl) {',
    '            if (!line || !line.trim()) continue;',
    '            let outLine = line;',
    '            if (lineIdx === 0) {',
    '                let headerObj;',
    '                try {',
    '                    headerObj = JSON.parse(line);',
    '                } catch {',
    "                    return response.status(400).json({ error: 'Invalid JSON chat header' });",
    '                }',
    '                savedHeaderSlug = headerObj?.chat_metadata?.integrity;',
    "                if (!hasMobileRefs && (typeof _stHasAnyMobileRefFast === 'function' ? _stHasAnyMobileRefFast(headerObj) : (line.includes('__st_m_ref') || line.includes('__ST_M_REF_' + 'V1__:')))) hasMobileRefs = true;",
    '                savedHeaderObj = headerObj;',
    '            } else {',
    '                let msgObj;',
    '                try {',
    '                    msgObj = JSON.parse(line);',
    '                } catch {',
    "                    return response.status(400).json({ error: 'Invalid JSON chat message at line ' + lineIdx });",
    '                }',
    "                if (!msgObj || typeof msgObj !== 'object' || Array.isArray(msgObj)) {",
    "                    return response.status(400).json({ error: 'Invalid chat message object at line ' + lineIdx });",
    '                }',
    "                if (!hasMobileRefs && (typeof _stHasAnyMobileRefFast === 'function' ? _stHasAnyMobileRefFast(msgObj) : (line.includes('__st_m_ref') || line.includes('__ST_M_REF_' + 'V1__:')))) hasMobileRefs = true;",
    '                if (lineIdx === 1) {',
    '                    firstMsgObj = msgObj;',
    '                }',
    '            }',
    "            const chunk = (lineIdx === 0 ? '' : '\\n') + outLine;",
    "            const chunkBuf = Buffer.from(chunk, 'utf8');",
    '            if (lineIdx === 0) savedHeaderRawBytes = chunkBuf.length;',
    '            writtenBytes += chunkBuf.length;',
    '            writeBuf.push(chunkBuf);',
    '            writeBufBytes += chunkBuf.length;',
    '            if (writeBufBytes >= 1024 * 1024) {',
    '                await flushBuf();',
    '            }',
    '            lineIdx++;',
    '        }',
    '        if (clientAborted || request.aborted || !request.complete) {',
    '            if (!response.headersSent && !response.writableEnded) {',
    "                try { response.status(499).json({ error: 'Client aborted chat stream' }); } catch {}",
    '            }',
    '            return;',
    '        }',
    '        await flushBuf();',
    '        await fh.close();',
    '        fh = null;',
    '        if (lineIdx === 0) {',
    "            return response.status(400).json({ error: 'Empty chat stream.' });",
    '        }',
    '        await _stEnqueueChatFileOp(chatFilePath, async () => {',
    '            if (hasMobileRefs) {',
    "                if (typeof _stRehydrateJsonlFileFromDisk !== 'function') {",
    "                    const _err = new Error('Mobile rehydration engine unavailable');",
    '                    _err.statusCode = 409;',
    "                    _err.code = 'MOBILE_REHYDRATE_CONFLICT';",
    '                    throw _err;',
    '                }',
    "                rehydratedTmp = tmpSave + '.rehydrated';",
    '                const _rehydRes = await _stRehydrateJsonlFileFromDisk(tmpSave, chatFilePath, rehydratedTmp);',
    '                const _oldTmp = tmpSave;',
    '                tmpSave = rehydratedTmp;',
    "                rehydratedTmp = '';",
    '                writtenBytes = _rehydRes.writtenBytes;',
    '                if (_rehydRes.savedHeaderObj) {',
    '                    savedHeaderObj = _rehydRes.savedHeaderObj;',
    '                    savedHeaderSlug = savedHeaderObj?.chat_metadata?.integrity;',
    "                    savedHeaderRawBytes = Number.isFinite(_rehydRes.savedHeaderRawBytes) ? _rehydRes.savedHeaderRawBytes : Buffer.byteLength(JSON.stringify(savedHeaderObj), 'utf8');",
    '                }',
    '                try { if (fs.existsSync(_oldTmp)) await fs.promises.unlink(_oldTmp); } catch {}',
    '            }',
    '            if (checkIntegrity && !force && !(await _stCheckChatIntegritySafe(chatFilePath, savedHeaderSlug))) {',
    '                const _healed = (!savedHeaderSlug && lineIdx >= 2 && savedHeaderObj)',
    '                    ? _stTryHealMissingIntegritySlug(chatFilePath, savedHeaderObj, lineIdx, firstMsgObj)',
    '                    : null;',
    '                if (_healed) {',
    '                    savedHeaderSlug = _healed;',
    "                    const _newHdrBuf = Buffer.from(JSON.stringify(savedHeaderObj), 'utf8');",
    "                    const _healedTmp = tmpSave + '.heal';",
    '                    const _ws = fs.createWriteStream(_healedTmp, { highWaterMark: 1024 * 1024 });',
    '                    try {',
    '                        await _stStreamWriteChunk(_ws, _newHdrBuf);',
    '                        await new Promise((resolve, reject) => {',
    '                            const _rs = fs.createReadStream(tmpSave, { start: savedHeaderRawBytes, highWaterMark: 1024 * 1024 });',
    "                            _rs.on('error', reject);",
    "                            _ws.on('error', reject);",
    "                            _ws.on('finish', resolve);",
    '                            _rs.pipe(_ws);',
    '                        });',
    '                        writtenBytes = writtenBytes - savedHeaderRawBytes + _newHdrBuf.length;',
    '                        const _oldTmp = tmpSave;',
    '                        tmpSave = _healedTmp;',
    '                        try { await fs.promises.unlink(_oldTmp); } catch {}',
    '                    } catch (_healErr) {',
    '                        try { _ws.destroy(); } catch {}',
    '                        try { if (fs.existsSync(_healedTmp)) await fs.promises.unlink(_healedTmp); } catch {}',
    '                        throw _healErr;',
    '                    }',
    '                } else {',
    "                    _stLogIntegrityReject('st-save-stream', chatFilePath, savedHeaderSlug, savedHeaderObj, lineIdx, writtenBytes);",
    '                    throw new IntegrityMismatchError(\'Chat integrity check failed for "\' + chatFilePath + \'"\');',
    '                }',
    '            }',
    '            if (checkIntegrity && !force && isNewChat && _stInspectDiskChatHead(chatFilePath).lineCount > 1) {',
    '                throw new IntegrityMismatchError(\'Chat integrity check failed for "\' + chatFilePath + \'". A new chat would replace an existing chat.\');',
    '            }',
    '            if (force && fs.existsSync(chatFilePath)) {',
    '                try {',
    '                    const _preStat = fs.statSync(chatFilePath);',
    '                    if (_preStat.size > 0) {',
    "                        const _safePre = typeof getBackupKey === 'function' ? getBackupKey(cardName) : cardName;",
    '                        fs.mkdirSync(request.user.directories.backups, { recursive: true });',
    "                        fs.copyFileSync(chatFilePath, path.join(request.user.directories.backups, 'chat_pre_overwrite_' + _safePre + '_' + generateTimestamp() + '.jsonl'));",
    '                    }',
    '                } catch {}',
    '            }',
    '            _stGuardDestructiveChatSave({',
    '                filePath: chatFilePath,',
    '                newLines: lineIdx,',
    '                newFirstMsg: firstMsgObj,',
    '                newBytes: writtenBytes,',
    '                force,',
    '                backupDirectory: request.user.directories.backups,',
    '                cardName,',
    '                chatData: new Array(lineIdx),',
    "                jsonlData: '',",
    '                headerObj: savedHeaderObj,',
    '            });',
    '            const rnRes = await _stRenameFileWindowsSafe(tmpSave, chatFilePath);',
    "            if (rnRes?.srcRemoved) tmpSave = '';",
    '            /* _stSaveReliabilityV1556 */',
    '            invalidateChatRamCaches(chatFilePath);',
    '        });',
    '        _stBackupLargeChatAsync(request.user.directories.backups, cardName, chatFilePath, writtenBytes > 48 * 1024 * 1024 ? 30000 : throttleInterval);',
    '        return response.json({ ok: true, streamed: true, bytes: writtenBytes, lines: lineIdx });',
    '    } catch (err) {',
    "        if ((typeof _stMobileRehydrateError === 'function' && err instanceof _stMobileRehydrateError) || err?.statusCode === 409) {",
    "            return response.status(409).json({ error: err.message, code: err.code || 'MOBILE_REHYDRATE_CONFLICT' });",
    '        }',
    '        if (err instanceof IntegrityMismatchError) {',
    "            return response.status(400).json({ error: 'integrity' });",
    '        }',
    "        console.error('[ST-LagFix st-save-stream]', err);",
    "        return response.status(500).json({ error: err.message || 'Streaming save error' });",
    '    } finally {',
    '        // _stSafeCleanupTmpFileV104 _stSafeCleanupTmpFileV104c _stSafeCleanupTmpFileV1092',
    "        try { request.off('aborted', onReqAbort); } catch {}",
    "        try { request.off('close', onReqClose); } catch {}",
    '        if (rl) { try { rl.close(); } catch {} }',
    '        if (fh) {',
    '            try { await fh.close(); } catch {}',
    '            fh = null;',
    '        }',
    '        if (tmpSave) {',
    '            for (let u = 0; u < 6; u++) {',
    '                try {',
    '                    if (!fs.existsSync(tmpSave)) break;',
    '                    await fs.promises.unlink(tmpSave);',
    '                    break;',
    '                } catch (uErr) {',
    "                    if (u < 5 && (uErr?.code === 'EBUSY' || uErr?.code === 'EPERM')) {",
    '                        await new Promise((r) => setTimeout(r, 40 * (u + 1)));',
    '                        continue;',
    '                    }',
    '                    break;',
    '                }',
    '            }',
    '        }',
    '        if (rehydratedTmp) {',
    '            try { if (fs.existsSync(rehydratedTmp)) await fs.promises.unlink(rehydratedTmp); } catch {}',
    '        }',
    '    }',
    '});',
    '',
].join('\n');

/**
 * @param {string} indent
 * @returns {string}
 */
function buildNdjsonBlockV141(indent) {
    return [
        `${indent}const ndjsonHdr = String(request.headers['x-st-ndjson'] || '');`,
        `${indent}const _stUa = String(request.headers['user-agent'] || '');`,
        `${indent}const _stDevMem = Number(request.headers['sec-ch-device-memory'] || request.headers['device-memory'] || 0);`,
        `${indent}const _stIsLowRamOrAndroid = /android/i.test(_stUa) || (_stDevMem > 0 && _stDevMem <= 6) || process.platform === 'android';`,
        `${indent}const _stIsIosOrThin = /iPhone|iPad|iPod/i.test(_stUa) || String(request.headers?.['x-st-thin'] || '') === '1';`,
        `${indent}const _stNdjsonThresholdBytes = _stIsIosOrThin ? 4 * 1024 * 1024 : (_stIsLowRamOrAndroid ? 8 * 1024 * 1024 : 24 * 1024 * 1024);`,
        `${indent}if ((st.size >= _stNdjsonThresholdBytes && ndjsonHdr === '1') || ndjsonHdr === 'force') {`,
        `${indent}    // [ST-LagFix v9.0.8 / v14.0.0 / v14.1.0] _stNdjsonStripStream _stDynamicNdjsonV14 _stIosThinNdjsonV141`,
        `${indent}    await _stStreamNdjsonChatResponse(response, chatFilePath, st.size, { request });`,
        `${indent}    return;`,
        `${indent}}`,
    ].join('\n');
}

/**
 * @param {string} src
 * @param {ReturnType<typeof inspectChatsServerFlags>} flags
 * @returns {{ incompatible: true } | { incompatible?: false, content: string, changed: boolean }}
 */
function patchFastBufAndSafetyBlocks(src, flags) {
    let out = src;
    let didChange = false;

    if (!flags.hasBuf) {
        const v19Anchor = `    if (stats.size === 0) {\n        return chatData;\n    }\n\n    return new Promise((res, rej) => {`;
        const v16Anchor = `        if (stats.size === 0) {\n            res(chatData);\n            return;\n        }\n\n        const fileStream = fs.createReadStream(pathToFile);`;
        const v16AnchorNoBlank = `        if (stats.size === 0) {\n            res(chatData);\n            return;\n        }\n        const fileStream = fs.createReadStream(pathToFile);`;
        const matchedV16Anchor = out.includes(v16Anchor) ? v16Anchor : (out.includes(v16AnchorNoBlank) ? v16AnchorNoBlank : null);
        if (out.includes("const hasMatcher = (typeof matcher === 'function');") && out.includes(v19Anchor)) {
            const v19Fast = `    if (stats.size === 0) {\n        return chatData;\n    }\n\n    if (!hasMatcher) {\n        let buf;\n        try {\n            buf = await fs.promises.readFile(pathToFile);\n        } catch (error) {\n            if (error.code === 'ENOENT') {\n                return chatVanished();\n            }\n            throw error;\n        }\n        let end = buf.length;\n        while (end > 0 && (buf[end - 1] === 0x0A || buf[end - 1] === 0x0D)) {\n            end--;\n        }\n        if (end === 0) {\n            return chatVanished();\n        }\n        let itemCounter = 1;\n        let firstNl = -1;\n        let lastNl = -1;\n        let pos = 0;\n        while ((pos = buf.indexOf(0x0A, pos)) !== -1 && pos < end) {\n            if (firstNl === -1) firstNl = pos;\n            lastNl = pos;\n            itemCounter++;\n            pos++;\n        }\n        if (withMetadata) {\n            let firstEnd = firstNl === -1 ? end : firstNl;\n            if (firstEnd > 0 && buf[firstEnd - 1] === 0x0D) firstEnd--;\n            const firstLine = buf.toString('utf8', 0, firstEnd);\n            const jsonData = tryParse(firstLine);\n            if (jsonData && _.isObjectLike(jsonData.chat_metadata)) {\n                chatData.chat_metadata = jsonData.chat_metadata;\n            }\n        }\n        const lastStart = lastNl === -1 ? 0 : lastNl + 1;\n        const lastLine = buf.toString('utf8', lastStart, end);\n        if (lastLine) {\n            const jsonData = tryParse(lastLine);\n            if (jsonData && (jsonData.name || jsonData.character_name || jsonData.chat_metadata)) {\n                chatData.chat_items = (itemCounter - 1);\n                // [ST-LagFix v11.5.1] Preserve ST 1.20.0 PR #6484 is_empty semantics\n                chatData.is_empty = itemCounter === 1 && jsonData.mes === undefined;\n                chatData.mes = chatData.is_empty ? chatData.mes : (jsonData.mes || '[The message is empty]');\n                chatData.last_mes = jsonData.send_date || new Date(Math.round(stats.mtimeMs)).toISOString();\n                chatData.match = true;\n                return chatData;\n            } else {\n                console.warn('Found an invalid or corrupted last line in a chat file:', pathToFile);\n                chatData.chat_items = Math.max(itemCounter - 2, 0);\n                chatData.is_empty = false;\n                chatData.mes = '[The message is empty]';\n                chatData.match = true;\n                return chatData;\n            }\n        }\n        return chatVanished();\n    }\n\n    return new Promise((res, rej) => {`;
            out = out.replace(v19Anchor, v19Fast);
            didChange = true;
        } else if (out.includes("const hasMatcher = (typeof matcher === 'function');") && matchedV16Anchor) {
            const v16Fast = `        if (stats.size === 0) {\n            res(chatData);\n            return;\n        }\n\n        if (!hasMatcher) {\n            let buf;\n            try {\n                buf = await fs.promises.readFile(pathToFile);\n            } catch (error) {\n                if (error.code === 'ENOENT') {\n                    res({});\n                    return;\n                }\n                throw error;\n            }\n            let end = buf.length;\n            while (end > 0 && (buf[end - 1] === 0x0A || buf[end - 1] === 0x0D)) {\n                end--;\n            }\n            if (end === 0) {\n                res({});\n                return;\n            }\n            let itemCounter = 1;\n            let firstNl = -1;\n            let lastNl = -1;\n            let pos = 0;\n            while ((pos = buf.indexOf(0x0A, pos)) !== -1 && pos < end) {\n                if (firstNl === -1) firstNl = pos;\n                lastNl = pos;\n                itemCounter++;\n                pos++;\n            }\n            if (withMetadata) {\n                let firstEnd = firstNl === -1 ? end : firstNl;\n                if (firstEnd > 0 && buf[firstEnd - 1] === 0x0D) firstEnd--;\n                const firstLine = buf.toString('utf8', 0, firstEnd);\n                const jsonData = tryParse(firstLine);\n                if (jsonData && _.isObjectLike(jsonData.chat_metadata)) {\n                    chatData.chat_metadata = jsonData.chat_metadata;\n                }\n            }\n            const lastStart = lastNl === -1 ? 0 : lastNl + 1;\n            const lastLine = buf.toString('utf8', lastStart, end);\n            if (lastLine) {\n                const jsonData = tryParse(lastLine);\n                if (jsonData && (jsonData.name || jsonData.character_name || jsonData.chat_metadata)) {\n                    chatData.chat_items = (itemCounter - 1);\n                    chatData.mes = jsonData.mes || '[The message is empty]';\n                    chatData.last_mes = jsonData.send_date || new Date(Math.round(stats.mtimeMs)).toISOString();\n                    chatData.match = true;\n                    res(chatData);\n                    return;\n                } else {\n                    console.warn('Found an invalid or corrupted last line in a chat file:', pathToFile);\n                    chatData.chat_items = Math.max(itemCounter - 2, 0);\n                    chatData.mes = '[The message is empty]';\n                    chatData.match = true;\n                    res(chatData);\n                    return;\n                }\n            }\n            res({});\n            return;\n        }\n\n        const fileStream = fs.createReadStream(pathToFile);`;
            out = out.replace(matchedV16Anchor, () => v16Fast);
            didChange = true;
        } else {
            return { incompatible: true };
        }
    }

    const withZlib = ensureNodeBuiltinImport(out, 'zlib', 'zlib');
    const withReadline = ensureNodeBuiltinImport(withZlib, 'readline', 'readline');
    if (withReadline !== out) {
        out = withReadline;
        didChange = true;
    }

    if (flags.hasRamCaches && (!flags.hasLiveBus || !flags.hasZstdTier || !flags.hasChatBufV6 || !out.includes('_stJsonlFileToJsonArray') || !out.includes('_stScanLargeChatFile') || !out.includes('_stStreamChatGetResponse') || !out.includes('_stCompactChatArrayInPlace') || !out.includes('_stBackupLargeChatAsync') || !out.includes('_stNdjsonStripStream') || !out.includes('_stWriteChatAtomic'))) {
        const startIdx = out.indexOf('const chatInfoRamCache = new Map();');
        const endIdx = out.indexOf('export async function getChatInfo(', startIdx);
        if (startIdx >= 0 && endIdx > startIdx) {
            out = out.slice(0, startIdx) + LIVE_CHAT_CACHE_DECLS + out.slice(endIdx);
            didChange = true;
        }
    } else if (flags.hasRamCaches && !out.includes('_stSaveSafetyShieldV908')) {
        const qIdx = out.indexOf('const _stChatWriteQueues = new Map();');
        const sendIdx = out.indexOf('function _stSendChatJsonBufFast(', qIdx);
        const sendAsyncIdx = out.indexOf('async function _stSendChatJsonBufFast(', qIdx);
        const wEndIdx = sendIdx >= 0 && (sendAsyncIdx < 0 || sendIdx < sendAsyncIdx) ? sendIdx : sendAsyncIdx;
        if (qIdx >= 0 && wEndIdx > qIdx) {
            out = out.slice(0, qIdx) + WRITE_ATOMIC_BLOCK_V908 + '\n' + out.slice(wEndIdx);
            didChange = true;
        }
        const sIdx = out.indexOf('function _stStripMqznOnMsg(');
        const tailIdx = out.indexOf('    if (st.size > 450 * 1024 * 1024) {', sIdx);
        if (sIdx >= 0 && tailIdx > sIdx) {
            out = out.slice(0, sIdx) + SAFETY_AND_GET_BLOCK_V908 + '\n' + out.slice(tailIdx);
            didChange = true;
        }
    }

    if (flags.hasRamCaches && !out.includes('_stReadIoStrictV909')) {
        const bufStart = out.indexOf('function _stJsonlBufToJsonArrayBuf(');
        const bufEnd = out.indexOf('function _stJsonlFileToJsonArray(', bufStart);
        if (bufStart >= 0 && bufEnd > bufStart) {
            out = out.slice(0, bufStart) + out.slice(bufEnd);
            didChange = true;
        }
        const gStart = out.indexOf('// [ST-LagFix v6.0.0] _stChatBufSendV6');
        const gFallbackStart = gStart >= 0 ? gStart : out.indexOf('function getChatJsonBufCached(');
        const gEnd = out.indexOf('function getChatJsonArrayCached(', gFallbackStart);
        if (gFallbackStart >= 0 && gEnd > gFallbackStart) {
            out = out.slice(0, gFallbackStart) + GET_CHAT_BUF_CACHED_V909 + '\n' + out.slice(gEnd);
            didChange = true;
        }
        const cachedCallAnchor = '    const _cachedChatBuf = getChatJsonBufCached(chatFilePath);\n';
        if (out.includes(cachedCallAnchor) && !out.includes('Non-empty chat produced empty buffer')) {
            out = out.replace(cachedCallAnchor, () => cachedCallAnchor + READ_IO_STRICT_GUARD_V909 + '\n');
            didChange = true;
        }
    }

    const oldUncaughtQueueCleanup = "    next.finally(() => {\n        if (_stChatWriteQueues.get(filePath) === next) _stChatWriteQueues.delete(filePath);\n    });";
    if (out.includes(oldUncaughtQueueCleanup)) {
        out = out.replace(oldUncaughtQueueCleanup, () => "    next.finally(() => {\n        if (_stChatWriteQueues.get(filePath) === next) _stChatWriteQueues.delete(filePath);\n    }).catch(() => {});");
        didChange = true;
    }

    if (flags.hasRamCaches && (!out.includes('_stWinSafeRenameV112') || !out.includes('async function _stRenameFileWindowsSafe(') || !out.includes('async function _stWriteChatAtomicDirect('))) {
        const wrIdx = out.indexOf('async function _stRenameFileWindowsSafe(');
        const wrStart = wrIdx >= 0 ? out.lastIndexOf('// [ST-LagFix', wrIdx) : out.indexOf('function _stWriteChatAtomic(filePath, jsonlData) {');
        const safeWrStart = wrStart >= 0 ? wrStart : (wrIdx >= 0 ? wrIdx : out.indexOf('function _stWriteChatAtomic(filePath, jsonlData) {'));
        const sendIdx = out.indexOf('function _stSendChatJsonBufFast(', safeWrStart);
        const sendAsyncIdx = out.indexOf('async function _stSendChatJsonBufFast(', safeWrStart);
        const wrEndIdx = sendIdx >= 0 && (sendAsyncIdx < 0 || sendIdx < sendAsyncIdx) ? sendIdx : sendAsyncIdx;
        if (safeWrStart >= 0 && wrEndIdx > safeWrStart) {
            out = out.slice(0, safeWrStart) + WIN_SAFE_RENAME_HELPER_V112 + '\n' + out.slice(wrEndIdx);
            didChange = true;
        }
    }

    if (flags.hasRamCaches && !out.includes('function _stTryHealMissingIntegritySlug(') && out.includes('function _stInspectDiskChatHead(')) {
        const iIdx = out.indexOf('function _stInspectDiskChatHead(');
        const bIdx = out.indexOf('const _stLargeBackupLastAt = new Map();', iIdx);
        const newHeadAndGuard = SAFETY_AND_GET_BLOCK_V908.slice(
            SAFETY_AND_GET_BLOCK_V908.indexOf('function _stInspectDiskChatHead('),
            SAFETY_AND_GET_BLOCK_V908.indexOf('const _stLargeBackupLastAt = new Map();'),
        );
        if (iIdx >= 0 && bIdx > iIdx && newHeadAndGuard) {
            out = out.slice(0, iIdx) + newHeadAndGuard + out.slice(bIdx);
            didChange = true;
        }
    }

    if (flags.hasRamCaches && out.includes('async function _stStreamChatGetResponse(request, response, chatFilePath) {') && !out.includes('const _pendingWrite = _stChatWriteQueues.get(chatFilePath);')) {
        const getRespHdr = 'async function _stStreamChatGetResponse(request, response, chatFilePath) {';
        out = out.replace(
            getRespHdr,
            () => [
                getRespHdr,
                '    // [ST-LagFix v11.3.1] _stIntegrityRaceFixV1131',
                '    const _pendingWrite = _stChatWriteQueues.get(chatFilePath);',
                '    if (_pendingWrite) {',
                '        await _pendingWrite.catch(() => {});',
                '    }',
            ].join('\n'),
        );
        didChange = true;
    }

    const oldBigStreamBlock = [
        '    if (st.size > 450 * 1024 * 1024) {',
        '        try { response.setTimeout(0); } catch {}',
        "        response.setHeader('Content-Type', 'application/json; charset=utf-8');",
        "        await _stStreamWriteChunk(response, '[');",
        '        const rl = readline.createInterface({',
        "            input: fs.createReadStream(chatFilePath, { encoding: 'utf8', highWaterMark: 1024 * 1024 }),",
        '            crlfDelay: Infinity,',
        '        });',
        '        let first = true;',
        '        try {',
        '            for await (const line of rl) {',
        '                const tr = line.trim();',
        '                if (!tr) continue;',
        "                await _stStreamWriteChunk(response, (first ? '' : ',') + tr);",
        '                first = false;',
        '            }',
        '        } finally {',
        '            rl.close();',
        '        }',
        "        await _stStreamWriteChunk(response, ']');",
        '        response.end();',
        '        return;',
        '    }',
    ].join('\n');
    if (out.includes(oldBigStreamBlock) && !out.includes('_stOnResClose')) {
        out = out.replace(oldBigStreamBlock, () => BIG_STREAM_BLOCK_V123);
        didChange = true;
    }

    const oldNdjsonBlockRe = /^([ \t]*)const ndjsonHdr = String\(request\.headers\['x-st-ndjson'\] \|\| ''\);\s*\n\1if \(\(st\.size > 128 \* 1024 \* 1024 && ndjsonHdr === '1'\) \|\| ndjsonHdr === 'force'\) \{\s*\n(?:\1[ \t]*\/\/[^\n]*\n)?\1[ \t]*await _stStreamNdjsonChatResponse\(response, chatFilePath, st\.size\);\s*\n\1[ \t]*return;\s*\n\1\}/m;
    const v140NdjsonBlockRe = /^([ \t]*)const ndjsonHdr = String\(request\.headers\['x-st-ndjson'\] \|\| ''\);\s*\n\1const _stUa = String\(request\.headers\['user-agent'\] \|\| ''\);\s*\n\1const _stDevMem = Number\(request\.headers\['sec-ch-device-memory'\] \|\| request\.headers\['device-memory'\] \|\| 0\);\s*\n\1const _stIsLowRamOrAndroid = \/android\/i\.test\(_stUa\) \|\| \(_stDevMem > 0 && _stDevMem <= 6\) \|\| process\.platform === 'android';\s*\n\1const _stNdjsonThresholdBytes = _stIsLowRamOrAndroid \? 8 \* 1024 \* 1024 : 24 \* 1024 \* 1024;\s*\n\1if \(\(st\.size >= _stNdjsonThresholdBytes && ndjsonHdr === '1'\) \|\| ndjsonHdr === 'force'\) \{\s*\n(?:\1[ \t]*\/\/[^\n]*\n)?\1[ \t]*await _stStreamNdjsonChatResponse\(response, chatFilePath, st\.size, \{ request \}\);\s*\n\1[ \t]*return;\s*\n\1\}/m;
    if (oldNdjsonBlockRe.test(out)) {
        out = out.replace(oldNdjsonBlockRe, (_match, indent) => buildNdjsonBlockV141(indent));
        didChange = true;
    } else if (!out.includes('_stIosThinNdjsonV141') && v140NdjsonBlockRe.test(out)) {
        out = out.replace(v140NdjsonBlockRe, (_match, indent) => buildNdjsonBlockV141(indent));
        didChange = true;
    }

    if (flags.hasRamCaches && !out.includes('_stDehydrateChatJsonBufferForMobile(')) {
        const mobSendCallA = '    return _stSendChatJsonBufFast(request, response, _cachedChatBuf);';
        const mobSendCallB = '    return await _stSendChatJsonBufFast(request, response, _cachedChatBuf, chatFilePath);';
        const mobHydrateGuard = [
            '    if (_stIsMobileHydrateRequest(request)) {',
            '        const _stMobBuf = _stDehydrateChatJsonBufferForMobile(_cachedChatBuf).buf;',
            '        return await _stSendChatJsonBufFast(request, response, _stMobBuf);',
            '    }',
        ].join('\n');
        if (out.includes(mobSendCallB)) {
            out = out.replace(mobSendCallB, () => `${mobHydrateGuard}\n${mobSendCallB}`);
            didChange = true;
        } else if (out.includes(mobSendCallA)) {
            out = out.replace(mobSendCallA, () => `${mobHydrateGuard}\n${mobSendCallA}`);
            didChange = true;
        }
    }

    return { content: out, changed: didChange };
}

/**
 * @param {string} src
 * @param {boolean} hasRamCaches
 * @returns {{ content: string, changed: boolean }}
 */
function patchRamCachesAndGetInfo(src, hasRamCaches) {
    let out = src;
    let didChange = false;

    if (!hasRamCaches) {
        out = ensureNodeBuiltinImport(out, 'os', 'os');
        const getInfoFnAnchor = 'export async function getChatInfo(';
        if (out.includes(getInfoFnAnchor)) {
            out = out.replace(getInfoFnAnchor, LIVE_CHAT_CACHE_DECLS + getInfoFnAnchor);
            didChange = true;
        }

        const fastStart = `    if (!hasMatcher) {\n        let buf;`;
        const fastStartCached = `    if (!hasMatcher) {\n        const _ciKey = pathToFile + '|' + (withMetadata ? 1 : 0);\n        const _ciHit = chatInfoRamCache.get(_ciKey);\n        if (_ciHit && _ciHit.mtimeMs === stats.mtimeMs && _ciHit.size === stats.size) {\n            chatInfoRamCache.delete(_ciKey);\n            chatInfoRamCache.set(_ciKey, _ciHit);\n            return { ..._ciHit.base, ...additionalData };\n        }\n        let buf;`;
        const fastReturnOk = `                chatData.match = true;\n                return chatData;\n            } else {\n                console.warn('Found an invalid or corrupted last line in a chat file:', pathToFile);`;
        const fastReturnOkCached = `                chatData.match = true;\n                if (chatInfoRamCache.size >= CHAT_INFO_CACHE_MAX) chatInfoRamCache.delete(chatInfoRamCache.keys().next().value);\n                const _ciBase = { match: true, file_id: chatData.file_id, file_name: chatData.file_name, file_size: chatData.file_size, chat_items: chatData.chat_items, ...(chatData.is_empty !== undefined ? { is_empty: chatData.is_empty } : {}), mes: chatData.mes, last_mes: chatData.last_mes, ...(chatData.chat_metadata ? { chat_metadata: chatData.chat_metadata } : {}) };\n                chatInfoRamCache.set(_ciKey, { mtimeMs: stats.mtimeMs, size: stats.size, base: _ciBase });\n                return chatData;\n            } else {\n                console.warn('Found an invalid or corrupted last line in a chat file:', pathToFile);`;
        const fastStartV16 = `        if (!hasMatcher) {\n            let buf;`;
        const fastStartV16Cached = `        if (!hasMatcher) {\n            const _ciKey = pathToFile + '|' + (withMetadata ? 1 : 0);\n            const _ciHit = chatInfoRamCache.get(_ciKey);\n            if (_ciHit && _ciHit.mtimeMs === stats.mtimeMs && _ciHit.size === stats.size) {\n                chatInfoRamCache.delete(_ciKey);\n                chatInfoRamCache.set(_ciKey, _ciHit);\n                res({ ..._ciHit.base, ...additionalData });\n                return;\n            }\n            let buf;`;
        const fastReturnOkV16 = `                    chatData.match = true;\n                    res(chatData);\n                    return;\n                } else {\n                    console.warn('Found an invalid or corrupted last line in a chat file:', pathToFile);`;
        const fastReturnOkV16Cached = `                    chatData.match = true;\n                    if (chatInfoRamCache.size >= CHAT_INFO_CACHE_MAX) chatInfoRamCache.delete(chatInfoRamCache.keys().next().value);\n                    const _ciBase = { match: true, file_id: chatData.file_id, file_name: chatData.file_name, file_size: chatData.file_size, chat_items: chatData.chat_items, mes: chatData.mes, last_mes: chatData.last_mes, ...(chatData.chat_metadata ? { chat_metadata: chatData.chat_metadata } : {}) };\n                    chatInfoRamCache.set(_ciKey, { mtimeMs: stats.mtimeMs, size: stats.size, base: _ciBase });\n                    res(chatData);\n                    return;\n                } else {\n                    console.warn('Found an invalid or corrupted last line in a chat file:', pathToFile);`;

        const v19Patched = applyAnchorReplacements(out, [
            [fastStart, () => fastStartCached],
            [fastReturnOk, () => fastReturnOkCached],
        ]);
        if (v19Patched) {
            out = v19Patched;
            didChange = true;
        } else {
            const v16Patched = applyAnchorReplacements(out, [
                [fastStartV16, () => fastStartV16Cached],
                [fastReturnOkV16, () => fastReturnOkV16Cached],
            ]);
            if (v16Patched) {
                out = v16Patched;
                didChange = true;
            }
        }

        const oldGetSend = '        return response.send(getChatData(chatFilePath));';
        const newGetSend = `        const _cachedChatJson = getChatJsonArrayCached(chatFilePath);\n        response.setHeader('Content-Type', 'application/json; charset=utf-8');\n        return response.send(_cachedChatJson);`;
        if (out.includes(oldGetSend)) {
            out = out.replace(oldGetSend, newGetSend);
            didChange = true;
        }
        const oldSave = '            await trySaveChat(chatData, chatFilePath, request.body.force, handle, cardName, request.user.directories.backups);';
        if (out.includes(oldSave)) {
            out = out.replace(oldSave, `${oldSave}\n            invalidateChatRamCaches(chatFilePath);`);
        } else {
            out = out.replace(/(await trySaveChat\(chatData,\s*chatFilePath[^;]*;)(?!\s*invalidateChatRamCaches)/, '$1\n            invalidateChatRamCaches(chatFilePath);');
        }
        const oldRename = '        fs.unlinkSync(pathToOriginalFile);';
        if (out.includes(oldRename)) {
            out = out.replace(oldRename, `${oldRename}\n        invalidateChatRamCaches(pathToOriginalFile);\n        invalidateChatRamCaches(pathToRenamedFile);`);
        }
        const oldDelete = '        if (tryDeleteFile(chatFilePath)) {\n            return response.send({ ok: true });';
        if (out.includes(oldDelete)) {
            out = out.replace(oldDelete, '        if (tryDeleteFile(chatFilePath)) {\n            invalidateChatRamCaches(chatFilePath);\n            return response.send({ ok: true });');
        }
    }

    if (!out.includes('await _stScanLargeChatFile(pathToFile')) {
        const readBufBlock = `        let buf;\n        try {\n            buf = await fs.promises.readFile(pathToFile);\n        } catch (error) {\n            if (error.code === 'ENOENT') {\n                return chatVanished();\n            }\n            throw error;\n        }\n        let end = buf.length;\n        while (end > 0 && (buf[end - 1] === 0x0A || buf[end - 1] === 0x0D)) {\n            end--;\n        }\n        if (end === 0) {\n            return chatVanished();\n        }\n        let itemCounter = 1;\n        let firstNl = -1;\n        let lastNl = -1;\n        let pos = 0;\n        while ((pos = buf.indexOf(0x0A, pos)) !== -1 && pos < end) {\n            if (firstNl === -1) firstNl = pos;\n            lastNl = pos;\n            itemCounter++;\n            pos++;\n        }\n        if (withMetadata) {\n            let firstEnd = firstNl === -1 ? end : firstNl;\n            if (firstEnd > 0 && buf[firstEnd - 1] === 0x0D) firstEnd--;\n            const firstLine = buf.toString('utf8', 0, firstEnd);\n            const jsonData = tryParse(firstLine);\n            if (jsonData && _.isObjectLike(jsonData.chat_metadata)) {\n                chatData.chat_metadata = jsonData.chat_metadata;\n            }\n        }\n        const lastStart = lastNl === -1 ? 0 : lastNl + 1;\n        const lastLine = buf.toString('utf8', lastStart, end);`;
        const readChunkedBlock = `        let firstLine = '';\n        let lastLine = '';\n        let itemCounter = 1;\n        if (stats.size > 8 * 1024 * 1024) {\n            const _big = await _stScanLargeChatFile(pathToFile, stats.size, withMetadata);\n            if (!_big) {\n                return chatVanished();\n            }\n            itemCounter = _big.itemCounter;\n            firstLine = _big.firstLine;\n            lastLine = _big.lastLine;\n        } else {\n            let buf;\n            try {\n                buf = await fs.promises.readFile(pathToFile);\n            } catch (error) {\n                if (error.code === 'ENOENT') {\n                    return chatVanished();\n                }\n                throw error;\n            }\n            let end = buf.length;\n            while (end > 0 && (buf[end - 1] === 0x0A || buf[end - 1] === 0x0D)) {\n                end--;\n            }\n            if (end === 0) {\n                return chatVanished();\n            }\n            let firstNl = -1;\n            let lastNl = -1;\n            let pos = 0;\n            while ((pos = buf.indexOf(0x0A, pos)) !== -1 && pos < end) {\n                if (firstNl === -1) firstNl = pos;\n                lastNl = pos;\n                itemCounter++;\n                pos++;\n            }\n            if (withMetadata) {\n                let firstEnd = firstNl === -1 ? end : firstNl;\n                if (firstEnd > 0 && buf[firstEnd - 1] === 0x0D) firstEnd--;\n                firstLine = buf.toString('utf8', 0, firstEnd);\n            }\n            const lastStart = lastNl === -1 ? 0 : lastNl + 1;\n            lastLine = buf.toString('utf8', lastStart, end);\n        }\n        if (withMetadata && firstLine) {\n            const jsonData = tryParse(firstLine);\n            if (jsonData && _.isObjectLike(jsonData.chat_metadata)) {\n                chatData.chat_metadata = jsonData.chat_metadata;\n            }\n        }`;
        if (out.includes(readBufBlock)) {
            out = out.replace(readBufBlock, () => readChunkedBlock);
            didChange = true;
        } else {
            const readBufBlockV16 = `            let buf;\n            try {\n                buf = await fs.promises.readFile(pathToFile);\n            } catch (error) {\n                if (error.code === 'ENOENT') {\n                    res({});\n                    return;\n                }\n                throw error;\n            }\n            let end = buf.length;\n            while (end > 0 && (buf[end - 1] === 0x0A || buf[end - 1] === 0x0D)) {\n                end--;\n            }\n            if (end === 0) {\n                res({});\n                return;\n            }\n            let itemCounter = 1;\n            let firstNl = -1;\n            let lastNl = -1;\n            let pos = 0;\n            while ((pos = buf.indexOf(0x0A, pos)) !== -1 && pos < end) {\n                if (firstNl === -1) firstNl = pos;\n                lastNl = pos;\n                itemCounter++;\n                pos++;\n            }\n            if (withMetadata) {\n                let firstEnd = firstNl === -1 ? end : firstNl;\n                if (firstEnd > 0 && buf[firstEnd - 1] === 0x0D) firstEnd--;\n                const firstLine = buf.toString('utf8', 0, firstEnd);\n                const jsonData = tryParse(firstLine);\n                if (jsonData && _.isObjectLike(jsonData.chat_metadata)) {\n                    chatData.chat_metadata = jsonData.chat_metadata;\n                }\n            }\n            const lastStart = lastNl === -1 ? 0 : lastNl + 1;\n            const lastLine = buf.toString('utf8', lastStart, end);`;
            const readChunkedBlockV16 = `            let firstLine = '';\n            let lastLine = '';\n            let itemCounter = 1;\n            if (stats.size > 8 * 1024 * 1024) {\n                const _big = await _stScanLargeChatFile(pathToFile, stats.size, withMetadata);\n                if (!_big) {\n                    res({});\n                    return;\n                }\n                itemCounter = _big.itemCounter;\n                firstLine = _big.firstLine;\n                lastLine = _big.lastLine;\n            } else {\n                let buf;\n                try {\n                    buf = await fs.promises.readFile(pathToFile);\n                } catch (error) {\n                    if (error.code === 'ENOENT') {\n                        res({});\n                        return;\n                    }\n                    throw error;\n                }\n                let end = buf.length;\n                while (end > 0 && (buf[end - 1] === 0x0A || buf[end - 1] === 0x0D)) {\n                    end--;\n                }\n                if (end === 0) {\n                    res({});\n                    return;\n                }\n                let firstNl = -1;\n                let lastNl = -1;\n                let pos = 0;\n                while ((pos = buf.indexOf(0x0A, pos)) !== -1 && pos < end) {\n                    if (firstNl === -1) firstNl = pos;\n                    lastNl = pos;\n                    itemCounter++;\n                    pos++;\n                }\n                if (withMetadata) {\n                    let firstEnd = firstNl === -1 ? end : firstNl;\n                    if (firstEnd > 0 && buf[firstEnd - 1] === 0x0D) firstEnd--;\n                    firstLine = buf.toString('utf8', 0, firstEnd);\n                }\n                const lastStart = lastNl === -1 ? 0 : lastNl + 1;\n                lastLine = buf.toString('utf8', lastStart, end);\n            }\n            if (withMetadata && firstLine) {\n                const jsonData = tryParse(firstLine);\n                if (jsonData && _.isObjectLike(jsonData.chat_metadata)) {\n                    chatData.chat_metadata = jsonData.chat_metadata;\n                }\n            }`;
            if (out.includes(readBufBlockV16)) {
                out = out.replace(readBufBlockV16, () => readChunkedBlockV16);
                didChange = true;
            }
        }
    }

    const getRouteIdx = out.indexOf("router.post('/get',");
    if (getRouteIdx >= 0) {
        const getRouteEnd = out.indexOf('\n});', getRouteIdx);
        const sliceEnd = getRouteEnd >= 0 ? getRouteEnd + 4 : out.length;
        const getRouteSeg = out.slice(getRouteIdx, sliceEnd);
        if (!getRouteSeg.includes('_stStreamChatGetResponse(request, response, chatFilePath)')) {
            let nextSeg = getRouteSeg;
            if (nextSeg.includes("router.post('/get', validateAvatarUrlMiddleware, function (request, response) {")) {
                nextSeg = nextSeg.replace(
                    "router.post('/get', validateAvatarUrlMiddleware, function (request, response) {",
                    "router.post('/get', validateAvatarUrlMiddleware, async function (request, response) {",
                );
            }
            const getCachedBlock = `        const _cachedChatJson = getChatJsonArrayCached(chatFilePath);\n        response.setHeader('Content-Type', 'application/json; charset=utf-8');\n        return response.send(_cachedChatJson);`;
            const getStockBlock = `        return response.send(getChatData(chatFilePath));`;
            if (nextSeg.includes(getCachedBlock)) {
                nextSeg = nextSeg.replace(getCachedBlock, () => '        return await _stStreamChatGetResponse(request, response, chatFilePath);');
            } else if (nextSeg.includes(getStockBlock)) {
                nextSeg = nextSeg.replace(getStockBlock, () => '        return await _stStreamChatGetResponse(request, response, chatFilePath);');
            }
            if (nextSeg !== getRouteSeg) {
                out = out.slice(0, getRouteIdx) + nextSeg + out.slice(sliceEnd);
                didChange = true;
            }
        }
    }

    const compactCallLine = `    _stCompactChatArrayInPlace(chatData, 30);\n    const jsonlData = chatData?.map(m => JSON.stringify(m)).join('\\n');`;
    if (!out.includes('_stCompactChatArrayInPlace(chatData, 30);')) {
        const trySaveAnchor = `    const jsonlData = chatData?.map(m => JSON.stringify(m)).join('\\n');`;
        if (out.includes(trySaveAnchor)) {
            out = out.replace(trySaveAnchor, () => compactCallLine);
            didChange = true;
        }
    }
    if (!out.includes('_stPrewarmHotChatFromJsonl(filePath, jsonlData)')) {
        const writeAnchor = `    tryWriteFileSync(filePath, jsonlData);`;
        if (out.includes(writeAnchor)) {
            out = out.replace(writeAnchor, () => `    await _stWriteChatAtomic(filePath, jsonlData);\n    _stPrewarmHotChatFromJsonl(filePath, jsonlData);`);
            didChange = true;
        }
    } else if (out.includes('    tryWriteFileSync(filePath, jsonlData);\n    _stPrewarmHotChatFromJsonl(filePath, jsonlData);')) {
        out = out.replace('    tryWriteFileSync(filePath, jsonlData);\n    _stPrewarmHotChatFromJsonl(filePath, jsonlData);', '    await _stWriteChatAtomic(filePath, jsonlData);\n    _stPrewarmHotChatFromJsonl(filePath, jsonlData);');
        didChange = true;
    }

    const syncBkAnchor = '    getBackupFunction(handle, cardName)(backupDirectory, cardName, jsonlData);';
    if (out.includes(syncBkAnchor) && !out.includes('_stBackupLargeChatAsync(backupDirectory, cardName, filePath')) {
        out = out.replace(
            syncBkAnchor,
            () => `    if (jsonlData && jsonlData.length > 48 * 1024 * 1024) {\n        _stBackupLargeChatAsync(backupDirectory, cardName, filePath, 30000);\n    } else {\n        getBackupFunction(handle, cardName)(backupDirectory, cardName, jsonlData);\n    }`,
        );
        didChange = true;
    } else if (out.includes('    if (jsonlData && jsonlData.length > 24 * 1024 * 1024) {\n        _stBackupLargeChatAsync(backupDirectory, cardName, filePath, 180000);')) {
        out = out.replace(
            '    if (jsonlData && jsonlData.length > 24 * 1024 * 1024) {\n        _stBackupLargeChatAsync(backupDirectory, cardName, filePath, 180000);',
            '    if (jsonlData && jsonlData.length > 48 * 1024 * 1024) {\n        _stBackupLargeChatAsync(backupDirectory, cardName, filePath, 30000);',
        );
        didChange = true;
    }

    if (!out.includes('await _stWriteChatAtomicDirect(filePath, _stFinalJsonl);')) {
        const trySaveCriticalRe = /    (?:const|let) chatIntegritySlug = doIntegrityCheck \? chatData\?\.\[0\]\?\.chat_metadata\?\.integrity : undefined;[\s\S]{0,2800}?    await _stWriteChatAtomic\(filePath, jsonlData\);/;
        const hasNewChatParam = /export async function trySaveChat\([^)]*isNewChat/.test(out);
        const trySaveSerializedV1131 = [
            '    let chatIntegritySlug = doIntegrityCheck ? chatData?.[0]?.chat_metadata?.integrity : undefined;',
            "    let _stFinalJsonl = typeof jsonlData === 'string' ? jsonlData : '';",
            '    // [ST-LagFix v11.3.1 / v11.5.1] _stIntegrityRaceFixV1131',
            '    await _stEnqueueChatFileOp(filePath, async () => {',
            '        if (Array.isArray(chatData) && _stHasAnyMobileRefFast(chatData)) {',
            '            const _rehyd = _stRehydrateChatArrayFromDisk(chatData, filePath);',
            '            chatData = _rehyd.chatData;',
            "            _stFinalJsonl = chatData.map(m => JSON.stringify(m)).join('\\n');",
            '            if (doIntegrityCheck) {',
            '                chatIntegritySlug = chatData?.[0]?.chat_metadata?.integrity;',
            '            }',
            '        }',
            '        if (doIntegrityCheck && !chatIntegritySlug && Array.isArray(chatData) && chatData.length >= 2) {',
            '            const _healed = _stTryHealMissingIntegritySlug(filePath, chatData[0], chatData.length, chatData[1]);',
            '            if (_healed) {',
            '                chatIntegritySlug = _healed;',
            "                _stFinalJsonl = chatData.map(m => JSON.stringify(m)).join('\\n');",
            '            }',
            '        }',
            '        if (doIntegrityCheck && !await _stCheckChatIntegritySafe(filePath, chatIntegritySlug)) {',
            "            _stLogIntegrityReject('trySaveChat', filePath, chatIntegritySlug, chatData?.[0], Array.isArray(chatData) ? chatData.length : 0, Buffer.byteLength(_stFinalJsonl, 'utf8'));",
            '            throw new IntegrityMismatchError(`Chat integrity check failed for "${filePath}". The expected integrity slug was "${chatIntegritySlug}".`);',
            '        }',
            ...(hasNewChatParam ? [
                '        if (doIntegrityCheck && isNewChat && _stInspectDiskChatHead(filePath).lineCount > 1) {',
                '            throw new IntegrityMismatchError(`Chat integrity check failed for "${filePath}". A new chat would replace an existing chat.`);',
                '        }',
            ] : []),
            '        if (skipIntegrityCheck && fs.existsSync(filePath)) {',
            '            try {',
            '                const _preStat = fs.statSync(filePath);',
            '                if (_preStat.size > 48 * 1024 * 1024) {',
            "                    const _safePre = typeof getBackupKey === 'function' ? getBackupKey(cardName) : cardName;",
            '                    fs.mkdirSync(backupDirectory, { recursive: true });',
            "                    fs.copyFileSync(filePath, path.join(backupDirectory, 'chat_pre_overwrite_' + _safePre + '_' + generateTimestamp() + '.jsonl'));",
            "                } else if (_preStat.size > 0 && typeof backupChat === 'function') {",
            '                    const _prevContent = tryReadFileSync(filePath);',
            "                    if (_prevContent) backupChat(backupDirectory, cardName, _prevContent, 'chat_pre_overwrite_');",
            '                }',
            '            } catch {}',
            '        }',
            "    _stGuardDestructiveChatSave({ filePath, newLines: Array.isArray(chatData) ? chatData.length : 0, newFirstMsg: Array.isArray(chatData) ? chatData[1] : null, newBytes: Buffer.byteLength(_stFinalJsonl, 'utf8'), force: Boolean(skipIntegrityCheck), backupDirectory, cardName, chatData, jsonlData: _stFinalJsonl, headerObj: chatData?.[0] });",
            '        await _stWriteChatAtomicDirect(filePath, _stFinalJsonl);',
            '        /* _stSaveReliabilityV1556 */',
            '        _stPrewarmHotChatFromJsonl(filePath, _stFinalJsonl);',
            '    });',
        ].join('\n');
        if (trySaveCriticalRe.test(out)) {
            out = out.replace(trySaveCriticalRe, () => trySaveSerializedV1131);
            didChange = true;
        } else if (!/^    _stGuardDestructiveChatSave\(\{/m.test(out)) {
            const guardAnchorA = '    stSqliteStore.guardChatSizeDrop(';
            const guardAnchorB = '    await _stWriteChatAtomic(filePath, jsonlData);';
            const guardCall = `    _stGuardDestructiveChatSave({ filePath, newLines: Array.isArray(chatData) ? chatData.length : 0, newFirstMsg: Array.isArray(chatData) ? chatData[1] : null, newBytes: Buffer.byteLength(String(typeof jsonlData === 'string' ? jsonlData : ''), 'utf8'), force: Boolean(skipIntegrityCheck), backupDirectory, cardName, chatData, jsonlData: typeof jsonlData === 'string' ? jsonlData : '', headerObj: chatData?.[0] });\n`;
            if (out.includes(guardAnchorA)) {
                out = out.replace(guardAnchorA, () => guardCall + guardAnchorA);
                didChange = true;
            } else if (out.includes(guardAnchorB)) {
                out = out.replace(guardAnchorB, () => guardCall + guardAnchorB);
                didChange = true;
            }
        }
    }

    if (out.includes('await _stWriteChatAtomicDirect(filePath, _stFinalJsonl);')) {
        const enqueueTrySaveAnchor = '    await _stEnqueueChatFileOp(filePath, async () => {\n';
        if (out.includes(enqueueTrySaveAnchor) && !out.includes('_stRehydrateChatArrayFromDisk(')) {
            out = out.replace(
                enqueueTrySaveAnchor,
                () => [
                    enqueueTrySaveAnchor.trimEnd(),
                    '        if (Array.isArray(chatData) && _stHasAnyMobileRefFast(chatData)) {',
                    '            const _rehyd = _stRehydrateChatArrayFromDisk(chatData, filePath);',
                    '            chatData = _rehyd.chatData;',
                    "            _stFinalJsonl = chatData.map(m => JSON.stringify(m)).join('\\n');",
                    '            if (doIntegrityCheck) {',
                    '                chatIntegritySlug = chatData?.[0]?.chat_metadata?.integrity;',
                    '            }',
                    '        }',
                    '',
                ].join('\n'),
            );
            didChange = true;
        }
        if (out.includes('_stPrewarmHotChatFromJsonl(filePath, jsonlData);')) {
            out = out.replace('_stPrewarmHotChatFromJsonl(filePath, jsonlData);', '_stPrewarmHotChatFromJsonl(filePath, _stFinalJsonl);');
            didChange = true;
        }
        const prewarmAfterLockRe = /(await _stWriteChatAtomicDirect\(filePath, _stFinalJsonl\);)([\s\S]{0,120}?\r?\n[ \t]*\}\);)([\s\S]{0,1200}?)([ \t]*_stPrewarmHotChatFromJsonl\(filePath, _stFinalJsonl\);\r?\n?)/;
        if (prewarmAfterLockRe.test(out)) {
            out = out.replace(prewarmAfterLockRe, (_m, writeLine, closeBlock, between) => {
                if (closeBlock.includes('_stPrewarmHotChatFromJsonl(')) {
                    return `${writeLine}${closeBlock}${between}`;
                }
                return `${writeLine}\n        /* _stSaveReliabilityV1556 */\n        _stPrewarmHotChatFromJsonl(filePath, _stFinalJsonl);${closeBlock}${between}`;
            });
            didChange = true;
        }
        const oldVaultLine = "stSqliteStore.saveVaultSnapshotAsync(filePath, typeof getBackupKey === 'function' ? getBackupKey(cardName) : cardName, jsonlData,";
        if (out.includes(oldVaultLine)) {
            out = out.replace(oldVaultLine, "stSqliteStore.saveVaultSnapshotAsync(filePath, typeof getBackupKey === 'function' ? getBackupKey(cardName) : cardName, _stFinalJsonl,");
            didChange = true;
        }
        const oldBkThreshold = 'if (jsonlData && jsonlData.length > 48 * 1024 * 1024) {';
        if (out.includes(oldBkThreshold)) {
            out = out.replace(oldBkThreshold, 'if (_stFinalJsonl && _stFinalJsonl.length > 48 * 1024 * 1024) {');
            didChange = true;
        }
        const oldBkLine1 = 'getBackupFunction(handle, cardName)(backupDirectory, cardName, jsonlData);';
        if (out.includes(oldBkLine1)) {
            out = out.replace(oldBkLine1, 'getBackupFunction(handle, cardName)(backupDirectory, cardName, _stFinalJsonl);');
            didChange = true;
        }
        const oldBkLine2 = 'getBackupFunction(handle)(backupDirectory, cardName, jsonlData);';
        if (out.includes(oldBkLine2)) {
            out = out.replace(oldBkLine2, 'getBackupFunction(handle)(backupDirectory, cardName, _stFinalJsonl);');
            didChange = true;
        }
    }

    return { content: out, changed: didChange };
}

/**
 * @param {string} src
 * @returns {{ content: string, changed: boolean }}
 */
function patchBackupsSearchAndRoutes(src) {
    let out = src;
    let didChange = false;

    if (!out.includes('let _stProcessExiting = false;')) {
        const exitHookAnchor = `process.on('exit', () => {\n    for (const func of backupFunctions.values()) {\n        func.flush();\n    }\n});`;
        if (out.includes(exitHookAnchor)) {
            out = out.replace(exitHookAnchor, () => SIGNAL_EXIT_BLOCK_V1095);
            didChange = true;
        }
        const oldBackupWrite = `        tryWriteFileSync(backupFile, data);\n        removeOldBackups(directory, \`\${backupPrefix}\${name}_\`);\n        if (isNaN(maxTotalChatBackups) || maxTotalChatBackups < 0) {\n            return;\n        }\n        removeOldBackups(directory, backupPrefix, maxTotalChatBackups);`;
        const newBackupWrite = `        // [ST-LagFix v10.9.5] _stAtomicBackupV1095\n        if (_stProcessExiting) {\n            tryWriteFileSync(backupFile, data);\n            removeOldBackups(directory, \`\${backupPrefix}\${name}_\`);\n            if (!isNaN(maxTotalChatBackups) && maxTotalChatBackups >= 0) {\n                removeOldBackups(directory, backupPrefix, maxTotalChatBackups);\n            }\n        } else {\n            const tmpBk = \`\${backupFile}.sttmp.\${process.pid}.\${Date.now()}.\${Math.random().toString(36).slice(2, 7)}\`;\n            fs.promises.mkdir(directory, { recursive: true })\n                .then(() => fs.promises.writeFile(tmpBk, data, 'utf8'))\n                .then(() => fs.promises.rename(tmpBk, backupFile))\n                .then(() => {\n                    try { removeOldBackups(directory, \`\${backupPrefix}\${name}_\`); } catch {}\n                    if (!isNaN(maxTotalChatBackups) && maxTotalChatBackups >= 0) {\n                        try { removeOldBackups(directory, backupPrefix, maxTotalChatBackups); } catch {}\n                    }\n                })\n                .catch((bkErr) => {\n                    try { if (fs.existsSync(tmpBk)) fs.unlinkSync(tmpBk); } catch {}\n                    console.error(\`Could not backup chat for \${name}\`, bkErr);\n                });\n        }`;
        if (out.includes(oldBackupWrite)) {
            out = out.replace(oldBackupWrite, () => newBackupWrite);
            didChange = true;
        }
    }

    if (!out.includes("process.prependListener('SIGINT', _stFlushAllChatBackupsSync)")) {
        const legacyExitRe = /let _stProcessExiting = false;\r?\nprocess\.on\('exit', \(\) => \{\r?\n    _stProcessExiting = true;\r?\n    for \(const func of backupFunctions\.values\(\)\) \{\r?\n        func\.flush\(\);\r?\n    \}(?:\r?\n    if \(typeof _stFlushLargeChatBackupsSync === 'function'\) _stFlushLargeChatBackupsSync\(\);)?\r?\n\}\);/;
        if (legacyExitRe.test(out)) {
            out = out.replace(legacyExitRe, () => SIGNAL_EXIT_BLOCK_V1095);
            didChange = true;
        }
    }

    const legacyAsyncBackupWriteRe = /            fs\.promises\.mkdir\(directory, \{ recursive: true \}\)\r?\n                \.then\(\(\) => fs\.promises\.writeFile\(backupFile, data, 'utf8'\)\)\r?\n                \.then\(\(\) => \{\r?\n                    try \{ removeOldBackups\(directory, `\$\{backupPrefix\}\$\{name\}_`\); \} catch \{\}\r?\n                    if \(!isNaN\(maxTotalChatBackups\) && maxTotalChatBackups >= 0\) \{\r?\n                        try \{ removeOldBackups\(directory, backupPrefix, maxTotalChatBackups\); \} catch \{\}\r?\n                    \}\r?\n                \}\)\r?\n                \.catch\(\(bkErr\) => console\.error\(`Could not backup chat for \$\{name\}`, bkErr\)\);/;
    if (legacyAsyncBackupWriteRe.test(out)) {
        out = out.replace(legacyAsyncBackupWriteRe, () => `            // [ST-LagFix v10.9.5] _stAtomicBackupV1095\n            const tmpBk = \`\${backupFile}.sttmp.\${process.pid}.\${Date.now()}.\${Math.random().toString(36).slice(2, 7)}\`;\n            fs.promises.mkdir(directory, { recursive: true })\n                .then(() => fs.promises.writeFile(tmpBk, data, 'utf8'))\n                .then(() => fs.promises.rename(tmpBk, backupFile))\n                .then(() => {\n                    try { removeOldBackups(directory, \`\${backupPrefix}\${name}_\`); } catch {}\n                    if (!isNaN(maxTotalChatBackups) && maxTotalChatBackups >= 0) {\n                        try { removeOldBackups(directory, backupPrefix, maxTotalChatBackups); } catch {}\n                    }\n                })\n                .catch((bkErr) => {\n                    try { if (fs.existsSync(tmpBk)) fs.unlinkSync(tmpBk); } catch {}\n                    console.error(\`Could not backup chat for \${name}\`, bkErr);\n                });`);
        didChange = true;
    }

    const legacyLargeBackupCopyRe = /        await fs\.promises\.mkdir\(directory, \{ recursive: true \}\);\r?\n        await fs\.promises\.copyFile\(sourceFilePath, backupFile\);/;
    if (legacyLargeBackupCopyRe.test(out)) {
        out = out.replace(legacyLargeBackupCopyRe, () => [
            '        await fs.promises.mkdir(directory, { recursive: true });',
            "        const tmpBk = backupFile + '.sttmp.' + process.pid + '.' + Date.now() + '.' + Math.random().toString(36).slice(2, 7);",
            '        try {',
            '            await fs.promises.copyFile(sourceFilePath, tmpBk);',
            '            await fs.promises.rename(tmpBk, backupFile);',
            '        } catch (bkErr) {',
            '            try { if (fs.existsSync(tmpBk)) await fs.promises.unlink(tmpBk); } catch {}',
            '            throw bkErr;',
            '        }',
        ].join('\n'));
        didChange = true;
    }

    if (!out.includes('_stFastRenameV52')) {
        const oldRenameCopy = `        fs.copyFileSync(pathToOriginalFile, pathToRenamedFile);\n        fs.unlinkSync(pathToOriginalFile);`;
        const newRenameMove = `        // [ST-LagFix v5.2.0 / v11.3.1] _stFastRenameV52\n        await _stEnqueueChatFileOp(pathToOriginalFile, () => _stRenameFileWindowsSafe(pathToOriginalFile, pathToRenamedFile));`;
        if (out.includes(oldRenameCopy)) {
            out = out.replace(oldRenameCopy, () => newRenameMove);
            didChange = true;
        }
    } else if (!out.includes('await _stEnqueueChatFileOp(pathToOriginalFile, () => _stRenameFileWindowsSafe(pathToOriginalFile, pathToRenamedFile));')) {
        const v112RenameLine = '        await _stRenameFileWindowsSafe(pathToOriginalFile, pathToRenamedFile);';
        const legacyRenameBlockRe = /        \/\/ \[ST-LagFix v5\.2\.0\] _stFastRenameV52\r?\n        try \{\r?\n            await fs\.promises\.rename\(pathToOriginalFile, pathToRenamedFile\);\r?\n        \} catch \(_rnErr\) \{\r?\n            if \(_rnErr && _rnErr\.code === 'EXDEV'\) \{\r?\n                await fs\.promises\.copyFile\(pathToOriginalFile, pathToRenamedFile\);\r?\n                await fs\.promises\.unlink\(pathToOriginalFile\);\r?\n            \} else \{\r?\n                throw _rnErr;\r?\n            \}\r?\n        \}/;
        if (out.includes(v112RenameLine)) {
            out = out.replace(v112RenameLine, () => '        await _stEnqueueChatFileOp(pathToOriginalFile, () => _stRenameFileWindowsSafe(pathToOriginalFile, pathToRenamedFile));');
            didChange = true;
        } else if (legacyRenameBlockRe.test(out)) {
            out = out.replace(legacyRenameBlockRe, () => '        // [ST-LagFix v5.2.0 / v11.3.1] _stFastRenameV52\n        await _stEnqueueChatFileOp(pathToOriginalFile, () => _stRenameFileWindowsSafe(pathToOriginalFile, pathToRenamedFile));');
            didChange = true;
        }
    }

    if (!out.includes('_stExportPartsV52')) {
        const oldExpJsonl = `            try {\n                const rawFile = fs.readFileSync(filename, 'utf8');`;
        if (out.includes(oldExpJsonl)) {
            out = out.replace(oldExpJsonl, `            // [ST-LagFix v5.2.0] _stExportPartsV52\n            try {\n                const rawFile = await fs.promises.readFile(filename, 'utf8');`);
            didChange = true;
        }
        const oldExpTxt = `        let buffer = '';\n        rl.on('line', (line) => {\n            const data = JSON.parse(line);\n            // Skip non-printable/prompt-hidden messages\n            if (data.is_system) {\n                return;\n            }\n            if (data.mes) {\n                const name = data.name;\n                const message = (data?.extra?.display_text || data?.mes || '').replace(/\\r?\\n/g, '\\n');\n                buffer += (\`\${name}: \${message}\\n\\n\`);\n            }\n        });\n        rl.on('close', () => {\n            const successMessage = {\n                message: \`Chat saved to \${exportfilename}\`,\n                result: buffer,\n            };`;
        const newExpTxt = `        const _expParts = [];\n        rl.on('line', (line) => {\n            const data = JSON.parse(line);\n            // Skip non-printable/prompt-hidden messages\n            if (data.is_system) {\n                return;\n            }\n            if (data.mes) {\n                const name = data.name;\n                const message = (data?.extra?.display_text || data?.mes || '').replace(/\\r?\\n/g, '\\n');\n                _expParts.push(\`\${name}: \${message}\\n\\n\`);\n            }\n        });\n        rl.on('close', () => {\n            const successMessage = {\n                message: \`Chat saved to \${exportfilename}\`,\n                result: _expParts.join(''),\n            };`;
        if (out.includes(oldExpTxt)) {
            out = out.replace(oldExpTxt, () => newExpTxt);
            didChange = true;
        }
    }

    if (!out.includes('_stFastSearchV52')) {
        const oldRlDecl = `        let lastLine;\n        let itemCounter = 0;\n        let hasAnyMatch = false;\n        let matchBuffer = [];`;
        const newRlDecl = `        let lastLine;\n        let itemCounter = 0;\n        let hasAnyMatch = false;\n        let matchBuffer = [];\n        const _stRemainingFrags = (hasMatcher && Array.isArray(matcher._stFragments) && matcher._stFragments.length > 0) ? new Set(matcher._stFragments) : null;`;
        const oldRlMatch = `            // Skip matching if any match was already found\n            if (hasMatcher && !hasAnyMatch && itemCounter > 0) {\n                const jsonData = tryParse(line);\n                if (jsonData) {\n                    matchBuffer.push(jsonData.mes || '');\n                    if (matcher(matchBuffer)) {\n                        hasAnyMatch = true;\n                        matchBuffer = [];\n                    }\n                }\n            }`;
        const newRlMatch = `            // Skip matching if any match was already found\n            if (hasMatcher && !hasAnyMatch && itemCounter > 0) {\n                const jsonData = tryParse(line);\n                if (jsonData) {\n                    if (_stRemainingFrags) {\n                        const _mesLower = String(jsonData.mes || '').toLowerCase();\n                        for (const _frag of _stRemainingFrags) {\n                            if (_mesLower.includes(_frag)) _stRemainingFrags.delete(_frag);\n                        }\n                        if (_stRemainingFrags.size === 0) hasAnyMatch = true;\n                    } else {\n                        matchBuffer.push(jsonData.mes || '');\n                        if (matcher(matchBuffer)) {\n                            hasAnyMatch = true;\n                            matchBuffer = [];\n                        }\n                    }\n                }\n            }`;
        if (out.includes(oldRlDecl) && out.includes(oldRlMatch)) {
            out = out.replace(oldRlDecl, () => newRlDecl).replace(oldRlMatch, () => newRlMatch);
            didChange = true;
        }
        const searchFragAnchor = `        /** @type {ChatMatchFunction} */\n        const hasTextMatch = (textArray) => {\n            if (fragments.length === 0) {\n                return true;\n            }\n            return fragments.every(fragment => textArray.some(text => String(text ?? '').toLowerCase().includes(fragment)));\n        };`;
        if (out.includes(searchFragAnchor)) {
            out = out.replace(
                searchFragAnchor,
                () => `${searchFragAnchor}\n        // [ST-LagFix v5.2.0] _stFastSearchV52\n        hasTextMatch._stFragments = fragments;`,
            );
            didChange = true;
        }

        const oldVanillaSearchLoop = `        for (const chatFile of chatFiles) {\n            const matcher = query ? hasTextMatch : null;\n            const chatInfo = await getChatInfo(chatFile, {}, false, matcher);\n            const hasMatch = chatInfo.match || hasTextMatch([chatInfo.file_id ?? '']);\n\n            // Skip corrupted or invalid chat files\n            if (!chatInfo.file_name) {\n                continue;\n            }\n\n            // Empty chats without a file name match are skipped when searching with a query\n            if (query && chatInfo.chat_items === 0 && !hasMatch) {\n                continue;\n            }\n\n            // If no search query or a match was found, include the chat in results\n            if (!query || hasMatch) {\n                results.push({\n                    file_name: chatInfo.file_id,\n                    file_size: chatInfo.file_size,\n                    message_count: chatInfo.chat_items,\n                    last_mes: chatInfo.last_mes,\n                    preview_message: getPreviewMessage(chatInfo.mes),\n                });\n            }\n        }`;
        const oldFtsSearchLoop = `        for (const chatFile of chatFiles) {\n            let chatInfo;\n            let hasMatch;\n            if (_ftsMatches !== null) {\n                const _fileId = path.parse(chatFile).name;\n                const _nameHit = hasTextMatch([_fileId]);\n                if (!_ftsMatches.has(chatFile) && !_nameHit) {\n                    continue;\n                }\n                chatInfo = await getChatInfo(chatFile, {}, false, null);\n                hasMatch = true;\n            } else {\n                const matcher = query ? hasTextMatch : null;\n                chatInfo = await getChatInfo(chatFile, {}, false, matcher);\n                hasMatch = chatInfo.match || hasTextMatch([chatInfo.file_id ?? '']);\n            }\n\n            // Skip corrupted or invalid chat files\n            if (!chatInfo.file_name) {\n                continue;\n            }\n\n            // Empty chats without a file name match are skipped when searching with a query\n            if (query && chatInfo.chat_items === 0 && !hasMatch) {\n                continue;\n            }\n\n            // If no search query or a match was found, include the chat in results\n            if (!query || hasMatch) {\n                results.push({\n                    file_name: chatInfo.file_id,\n                    file_size: chatInfo.file_size,\n                    message_count: chatInfo.chat_items,\n                    last_mes: chatInfo.last_mes,\n                    preview_message: getPreviewMessage(chatInfo.mes),\n                });\n            }\n        }`;
        const newParFtsSearchLoop = `        // _stSearchPoolV52\n        const _stSearchOut = new Array(chatFiles.length);\n        let _stSearchIdx = 0;\n        const _stSearchWorkers = Math.min(8, Math.max(1, chatFiles.length));\n        await Promise.all(Array.from({ length: _stSearchWorkers }, async () => {\n            while (_stSearchIdx < chatFiles.length) {\n                const i = _stSearchIdx++;\n                const chatFile = chatFiles[i];\n                let chatInfo;\n                let hasMatch;\n                if (_ftsMatches !== null) {\n                    const _fileId = path.parse(chatFile).name;\n                    const _nameHit = hasTextMatch([_fileId]);\n                    if (!_ftsMatches.has(chatFile) && !_nameHit) {\n                        continue;\n                    }\n                    chatInfo = await getChatInfo(chatFile, {}, false, null);\n                    hasMatch = true;\n                } else {\n                    const matcher = query ? hasTextMatch : null;\n                    chatInfo = await getChatInfo(chatFile, {}, false, matcher);\n                    hasMatch = chatInfo.match || hasTextMatch([chatInfo.file_id ?? '']);\n                }\n                if (!chatInfo.file_name) continue;\n                if (query && chatInfo.chat_items === 0 && !hasMatch) continue;\n                if (!query || hasMatch) {\n                    _stSearchOut[i] = {\n                        file_name: chatInfo.file_id,\n                        file_size: chatInfo.file_size,\n                        message_count: chatInfo.chat_items,\n                        last_mes: chatInfo.last_mes,\n                        preview_message: getPreviewMessage(chatInfo.mes),\n                    };\n                }\n            }\n        }));\n        for (let i = 0; i < _stSearchOut.length; i++) {\n            if (_stSearchOut[i]) results.push(_stSearchOut[i]);\n        }`;
        const newParVanillaSearchLoop = `        // _stSearchPoolV52\n        const _stSearchOut = new Array(chatFiles.length);\n        let _stSearchIdx = 0;\n        const _stSearchWorkers = Math.min(8, Math.max(1, chatFiles.length));\n        await Promise.all(Array.from({ length: _stSearchWorkers }, async () => {\n            while (_stSearchIdx < chatFiles.length) {\n                const i = _stSearchIdx++;\n                const chatFile = chatFiles[i];\n                const matcher = query ? hasTextMatch : null;\n                const chatInfo = await getChatInfo(chatFile, {}, false, matcher);\n                const hasMatch = chatInfo.match || hasTextMatch([chatInfo.file_id ?? '']);\n                if (!chatInfo.file_name) continue;\n                if (query && chatInfo.chat_items === 0 && !hasMatch) continue;\n                if (!query || hasMatch) {\n                    _stSearchOut[i] = {\n                        file_name: chatInfo.file_id,\n                        file_size: chatInfo.file_size,\n                        message_count: chatInfo.chat_items,\n                        last_mes: chatInfo.last_mes,\n                        preview_message: getPreviewMessage(chatInfo.mes),\n                    };\n                }\n            }\n        }));\n        for (let i = 0; i < _stSearchOut.length; i++) {\n            if (_stSearchOut[i]) results.push(_stSearchOut[i]);\n        }`;
        const oldVanillaSearchLoopV120 = `        for (const { filePath, pngFile, groupId } of chatFiles) {\n            if (results.length >= limit) {\n                break;\n            }\n\n            const matcher = query ? createTextMatcher() : null;\n            const chatInfo = await getChatInfo(filePath, {}, false, matcher);\n            const hasMatch = chatInfo.match || createTextMatcher()([chatInfo.file_id ?? '']);\n\n            // Skip corrupted or invalid chat files\n            if (!chatInfo.file_name) {\n                continue;\n            }\n\n            // Empty chats without a file name match are skipped when searching with a query\n            if (query && chatInfo.chat_items === 0 && !hasMatch) {\n                continue;\n            }\n\n            // If no search query or a match was found, include the chat in results\n            if (!query || hasMatch) {\n                results.push({\n                    file_name: chatInfo.file_id,\n                    file_size: chatInfo.file_size,\n                    message_count: chatInfo.chat_items,\n                    is_empty: chatInfo.is_empty,\n                    last_mes: chatInfo.last_mes,\n                    preview_message: getPreviewMessage(chatInfo.mes),\n                    match_message: chatInfo.match_message ? getMatchPreview(chatInfo.match_message, fragments) : undefined,\n                    avatar: pngFile,\n                    group: groupId,\n                });\n            }\n        }`;
        const newParVanillaSearchLoopV120 = `        // _stSearchPoolV120\n        const _stBatchSize = 8;\n        for (let _stBase = 0; _stBase < chatFiles.length && results.length < limit; _stBase += _stBatchSize) {\n            const _stSlice = chatFiles.slice(_stBase, _stBase + _stBatchSize);\n            const _stBatchRes = await Promise.all(_stSlice.map(async ({ filePath, pngFile, groupId }) => {\n                const matcher = query ? createTextMatcher() : null;\n                const chatInfo = await getChatInfo(filePath, {}, false, matcher);\n                const hasMatch = chatInfo.match || createTextMatcher()([chatInfo.file_id ?? '']);\n                if (!chatInfo.file_name) return null;\n                if (query && chatInfo.chat_items === 0 && !hasMatch) return null;\n                if (!query || hasMatch) {\n                    return {\n                        file_name: chatInfo.file_id,\n                        file_size: chatInfo.file_size,\n                        message_count: chatInfo.chat_items,\n                        is_empty: chatInfo.is_empty,\n                        last_mes: chatInfo.last_mes,\n                        preview_message: getPreviewMessage(chatInfo.mes),\n                        match_message: chatInfo.match_message ? getMatchPreview(chatInfo.match_message, fragments) : undefined,\n                        avatar: pngFile,\n                        group: groupId,\n                    };\n                }\n                return null;\n            }));\n            for (let _bi = 0; _bi < _stBatchRes.length && results.length < limit; _bi++) {\n                if (_stBatchRes[_bi]) results.push(_stBatchRes[_bi]);\n            }\n        }`;
        if (out.includes(oldFtsSearchLoop)) {
            out = out.replace(oldFtsSearchLoop, () => newParFtsSearchLoop);
            didChange = true;
        } else if (out.includes(oldVanillaSearchLoop)) {
            out = out.replace(oldVanillaSearchLoop, () => newParVanillaSearchLoop);
            didChange = true;
        } else if (out.includes(oldVanillaSearchLoopV120)) {
            out = out.replace(oldVanillaSearchLoopV120, () => newParVanillaSearchLoopV120);
            didChange = true;
        }
    }

    if (!out.includes('_stRecentParallelV52')) {
        const oldRecentLoop = `            for (const pngFile of pngFiles) {\n                const chatsDirectory = pngFile.replace('.png', '');\n                const pathToChats = path.join(request.user.directories.chats, chatsDirectory);\n                if (!fs.existsSync(pathToChats)) {\n                    continue;\n                }\n                const pathStats = await fs.promises.stat(pathToChats);\n                if (pathStats.isDirectory()) {\n                    const chatFiles = await fs.promises.readdir(pathToChats);\n                    const jsonlFiles = chatFiles.filter(file => path.extname(file) === '.jsonl');\n\n                    for (const file of jsonlFiles) {\n                        const filePath = path.join(pathToChats, file);\n                        const stats = await fs.promises.stat(filePath);\n                        allChatFiles.push({ pngFile, filePath, mtime: stats.mtimeMs });\n                    }\n                }\n            }`;
        const newRecentLoop = `            // [ST-LagFix v5.2.0] _stRecentParallelV52\n            let _stRecIdx = 0;\n            const _stRecWorkers = Math.min(16, Math.max(1, pngFiles.length));\n            await Promise.all(Array.from({ length: _stRecWorkers }, async () => {\n                while (_stRecIdx < pngFiles.length) {\n                    const pngFile = pngFiles[_stRecIdx++];\n                    const pathToChats = path.join(request.user.directories.chats, pngFile.replace('.png', ''));\n                    let chatDirents;\n                    try {\n                        chatDirents = await fs.promises.readdir(pathToChats, { withFileTypes: true });\n                    } catch { continue; }\n                    const jsonls = chatDirents.filter(e => e.isFile() && path.extname(e.name) === '.jsonl');\n                    if (jsonls.length === 0) continue;\n                    await Promise.all(jsonls.map(async (e) => {\n                        const filePath = path.join(pathToChats, e.name);\n                        try {\n                            const stats = await fs.promises.stat(filePath);\n                            allChatFiles.push({ pngFile, filePath, mtime: stats.mtimeMs });\n                        } catch {}\n                    }));\n                }\n            }));`;
        const oldIsPinned = `        const isPinned = (/** @type {ChatFile} */ chatFile) => pinnedChats.some(p => p.file_name === path.basename(chatFile.filePath) && (p.avatar === chatFile.pngFile || p.group === chatFile.groupId));`;
        const newIsPinned = `        const _stPinnedAvatar = new Set();\n        const _stPinnedGroup = new Set();\n        for (let i = 0; i < pinnedChats.length; i++) {\n            const p = pinnedChats[i];\n            if (!p || !p.file_name) continue;\n            if (p.avatar) _stPinnedAvatar.add(p.file_name + '\\0' + p.avatar);\n            if (p.group) _stPinnedGroup.add(p.file_name + '\\0' + p.group);\n        }\n        const isPinned = (/** @type {ChatFile} */ chatFile) => {\n            const base = path.basename(chatFile.filePath);\n            return (chatFile.pngFile ? _stPinnedAvatar.has(base + '\\0' + chatFile.pngFile) : false) || (chatFile.groupId ? _stPinnedGroup.has(base + '\\0' + chatFile.groupId) : false);\n        };`;
        if (out.includes(oldRecentLoop)) {
            out = out.replace(oldRecentLoop, () => newRecentLoop);
            didChange = true;
        }
        if (out.includes(oldIsPinned)) {
            out = out.replace(oldIsPinned, () => newIsPinned);
            didChange = true;
        }
    }

    if (!out.includes("router.post('/st-import-large'")) {
        const importRouteAnchor = "router.post('/import', validateAvatarUrlMiddleware, function (request, response) {";
        const importRouteFallbackRe = /router\.post\(['"]\/import['"],/;
        const largeImportCode = `${IMP_STREAM_WRAPPERS}\n${IMP_ROUTE_CODE}`;
        if (out.includes(importRouteAnchor)) {
            out = out.replace(importRouteAnchor, () => largeImportCode + importRouteAnchor);
            didChange = true;
        } else if (importRouteFallbackRe.test(out)) {
            out = out.replace(importRouteFallbackRe, (m) => largeImportCode + m);
            didChange = true;
        }
    } else if (!out.includes('_stImportLargeHardenedV123')) {
        const impRouteStartRe = /(?:\/\/ _stImportLargeHardenedV123\n)?^router\.post\(['"]\/st-import-large['"],\s*async function \(request, response\) \{[\s\S]*?\n\}\);\n/m;
        if (impRouteStartRe.test(out)) {
            if (!out.includes('async function _stImpCloseReadStream(')) {
                const oldImpWriteFnRe = /^function _stImpWriteChunk\(ws, chunk\) \{[\s\S]*?\n\}/m;
                if (oldImpWriteFnRe.test(out)) {
                    out = out.replace(oldImpWriteFnRe, () => IMP_STREAM_WRAPPERS);
                } else {
                    out = out.replace(/^router\.post\(['"]\/st-import-large['"],\s*async function \(request, response\) \{/m, (m) => `${IMP_STREAM_WRAPPERS}\n${m}`);
                }
            }
            out = out.replace(impRouteStartRe, () => IMP_ROUTE_CODE);
            didChange = true;
        }
    }

    const prevExitHook = "process.on('exit', () => {\n    _stProcessExiting = true;\n    for (const func of backupFunctions.values()) {\n        func.flush();\n    }\n});";
    if (out.includes(prevExitHook)) {
        out = out.replace(
            prevExitHook,
            "process.on('exit', () => {\n    _stProcessExiting = true;\n    for (const func of backupFunctions.values()) {\n        func.flush();\n    }\n    if (typeof _stFlushLargeChatBackupsSync === 'function') _stFlushLargeChatBackupsSync();\n});",
        );
        didChange = true;
    }

    const getCatchOld = `        return await _stStreamChatGetResponse(request, response, chatFilePath);\n    } catch (error) {\n        console.error(error);\n        return response.send({});`;
    if (out.includes(getCatchOld)) {
        out = out.replace(getCatchOld, `        return await _stStreamChatGetResponse(request, response, chatFilePath);\n    } catch (error) {\n        console.error(error);\n        return response.status(503).json({ error: 'Temporary chat read error' });`);
        didChange = true;
    }

    if (!out.includes("router.post('/st-save-stream'")) {
        const saveRouteAnchor = "router.post('/save', validateAvatarUrlMiddleware, async function (request, response) {";
        const saveRouteFallbackRe = /router\.post\(['"]\/save['"],/;
        if (out.includes(saveRouteAnchor)) {
            out = out.replace(saveRouteAnchor, () => STREAM_SAVE_CODE + saveRouteAnchor);
            didChange = true;
        } else if (saveRouteFallbackRe.test(out)) {
            out = out.replace(saveRouteFallbackRe, (m) => STREAM_SAVE_CODE + m);
            didChange = true;
        }
    } else {
        const streamRouteStartRe = /(?:\/\/ \[ST-LagFix[^\n]*\n)?router\.post\(['"]\/st-save-stream['"][\s\S]*?\n\}\);\n/;
        const existingMatch = out.match(streamRouteStartRe);
        if (existingMatch && (
            !existingMatch[0].includes('_stSafeCleanupTmpFileV1092')
            || existingMatch[0].includes('const outLine = line;')
            || !existingMatch[0].includes('_stStreamCompleteFixV112')
            || existingMatch[0].includes('clientAborted || request.aborted || request.destroyed || !request.complete')
            || !existingMatch[0].includes('_stRenameFileWindowsSafe(')
            || existingMatch[0].includes('let abortedIntegrity = false;')
            || !existingMatch[0].includes('_stIntegrityRaceFixV1131')
            || !existingMatch[0].includes('_stSaveReliabilityV1556')
            || !existingMatch[0].includes('_stRehydrateJsonlFileFromDisk(')
        )) {
            let nextStreamCode = STREAM_SAVE_CODE;
            if (existingMatch[0].includes('sanitizeChatHeaderVariables(')) {
                nextStreamCode = nextStreamCode.replace(
                    '                savedHeaderObj = headerObj;\n',
                    "                savedHeaderObj = headerObj;\n                const _stVarFw = sanitizeChatHeaderVariables(headerObj, path.basename(chatFilePath, '.jsonl'), { quarantineDir: path.join(request.user.directories.backups || dirPath, '_v9_tmn_quarantine') });\n                if (_stVarFw?.strippedKeys?.length > 0) outLine = JSON.stringify(headerObj);\n",
                );
            }
            out = out.replace(streamRouteStartRe, () => nextStreamCode);
            didChange = true;
        }
    }

    if (!out.includes('async function _stCheckChatIntegritySafe(') && out.includes('function _stTryHealMissingIntegritySlug(')) {
        const healEndAnchor = '        return disk.integrity;\n    } catch { return null; }\n}';
        if (out.includes(healEndAnchor)) {
            const safeCheckHelper = [
                '',
                '// [ST-LagFix v11.5.1] _stCheckChatIntegritySafeV1151',
                'async function _stCheckChatIntegritySafe(filePath, integritySlug) {',
                "    if (typeof checkChatIntegrity !== 'function') return true;",
                '    const before = fs.statSync(filePath, { bigint: true, throwIfNoEntry: false });',
                '    const valid = await checkChatIntegrity(filePath, integritySlug, before);',
                '    const after = fs.statSync(filePath, { bigint: true, throwIfNoEntry: false });',
                '    return Boolean(',
                '        valid &&',
                '        before?.ino === after?.ino &&',
                '        before?.mtimeNs === after?.mtimeNs &&',
                '        before?.size === after?.size,',
                '    );',
                '}',
            ].join('\n');
            out = out.replace(healEndAnchor, () => healEndAnchor + safeCheckHelper);
            didChange = true;
        }
    }

    if (out.includes('async function _stCheckChatIntegritySafe(')) {
        out = out.replace(
            /async function _stCheckChatIntegritySafe\(filePath, integritySlug\) \{[\s\S]*?\n\}/,
            (fnSrc) => {
                if (!fnSrc.includes('before?.ctimeNs === after?.ctimeNs')) return fnSrc;
                didChange = true;
                return fnSrc.replaceAll('before?.ctimeNs === after?.ctimeNs', 'before?.mtimeNs === after?.mtimeNs');
            },
        );
        if (out.includes('if (doIntegrityCheck && !await checkChatIntegrity(filePath, chatIntegritySlug)) {')) {
            out = out.replace(
                'if (doIntegrityCheck && !await checkChatIntegrity(filePath, chatIntegritySlug)) {',
                'if (doIntegrityCheck && !await _stCheckChatIntegritySafe(filePath, chatIntegritySlug)) {',
            );
            didChange = true;
        }
        if (out.includes('if (checkIntegrity && !force && !(await checkChatIntegrity(chatFilePath, savedHeaderSlug))) {')) {
            out = out.replace(
                'if (checkIntegrity && !force && !(await checkChatIntegrity(chatFilePath, savedHeaderSlug))) {',
                'if (checkIntegrity && !force && !(await _stCheckChatIntegritySafe(chatFilePath, savedHeaderSlug))) {',
            );
            didChange = true;
        }
    }

    if (out.includes('        if (error instanceof IntegrityMismatchError) {') && !out.includes('if (error instanceof _stMobileRehydrateError || error?.statusCode === 409) {')) {
        out = out.replaceAll(
            '        if (error instanceof IntegrityMismatchError) {',
            [
                '        if (error instanceof _stMobileRehydrateError || error?.statusCode === 409) {',
                "            return response.status(409).send({ error: error.message, code: error.code || 'MOBILE_REHYDRATE_CONFLICT' });",
                '        }',
                '        if (error instanceof IntegrityMismatchError) {',
            ].join('\n'),
        );
        didChange = true;
    }

    const recentRouteRe = /router\.post\(['"]\/recent['"],\s*async\s+(?:function\s*\([^)]*\)|\([^)]*\)\s*=>)\s*\{/;
    const recentMatch = out.match(recentRouteRe);
    if (recentMatch && recentMatch.index !== undefined) {
        const recentEnd = out.indexOf('\n});', recentMatch.index);
        const recentSeg = out.slice(recentMatch.index, recentEnd >= 0 ? recentEnd + 4 : out.length);
        if (!recentSeg.includes('_stSaveReliabilityV1556')) {
            const insertAt = recentMatch.index + recentMatch[0].length;
            const drainBlock = [
                '',
                '    /* _stSaveReliabilityV1556 */',
                "    if (typeof _stChatWriteQueues !== 'undefined' && _stChatWriteQueues.size > 0) {",
                '        let _stDrainT;',
                '        try {',
                '            await Promise.race([',
                '                Promise.allSettled(Array.from(_stChatWriteQueues.values())),',
                '                new Promise((r) => { _stDrainT = setTimeout(r, 2000); }),',
                '            ]).finally(() => {',
                '                if (_stDrainT !== undefined) clearTimeout(_stDrainT);',
                '            });',
                '        } catch {}',
                '    }',
            ].join('\n');
            out = out.slice(0, insertAt) + drainBlock + out.slice(insertAt);
            didChange = true;
        }
    }

    return { content: out, changed: didChange };
}

/**
 * @param {string} src
 * @returns {{
 *   hasBuf: boolean,
 *   hasRamCaches: boolean,
 *   hasLiveBus: boolean,
 *   hasZstdTier: boolean,
 *   hasChatBufV6: boolean,
 *   hasQueueSafeV101: boolean,
 *   hasStreamAbortSafeV104: boolean,
 *   hasImportLargeHardenedV123: boolean,
 *   hasBigStreamAbortV123: boolean,
 *   hasMtimeIntegrityV1551: boolean,
 *   hasSaveReliabilityV1556: boolean,
 * }}
 */
function inspectChatsServerFlags(src) {
    const hasPrewarmOutsideLock = /await _stWriteChatAtomicDirect\(filePath, _stFinalJsonl\);[\s\S]{0,120}?\r?\n[ \t]*\}\);[\s\S]{0,1200}?_stPrewarmHotChatFromJsonl\(filePath, _stFinalJsonl\);/.test(src)
        || /(?:stSqliteStore\.saveVaultSnapshotAsync[^\n]*\r?\n[ \t]*)_stPrewarmHotChatFromJsonl\(filePath, _stFinalJsonl\);/.test(src);
    const hasStreamInvOutsideLock = /if \(rnRes\?\.srcRemoved\) tmpSave = '';\r?\n[ \t]*\}\);\r?\n[ \t]*invalidateChatRamCaches\(chatFilePath\);/.test(src);
    const recentIdx = src.indexOf("router.post('/recent',");
    const hasRecentDrainV1556 = recentIdx < 0 || (() => {
        const recentEnd = src.indexOf('\n});', recentIdx);
        return src.slice(recentIdx, recentEnd >= 0 ? recentEnd + 4 : src.length).includes('_stSaveReliabilityV1556');
    })();
    return {
        hasBuf: src.includes('buf.indexOf(0x0A, pos)'),
        hasRamCaches: src.includes('const chatInfoRamCache = new Map()') && src.includes('const hotChatJsonCache = new Map()'),
        hasLiveBus: src.includes('caches.chats') && src.includes('Math.round(budgetMB * 0.12)'),
        hasZstdTier: src.includes('_stHasChatZstd'),
        hasChatBufV6: src.includes('_stChatBufSendV6') && src.includes('getChatJsonBufCached'),
        hasQueueSafeV101: !src.includes('if (_stChatWriteQueues.get(filePath) === next) _stChatWriteQueues.delete(filePath);\n    });'),
        hasStreamAbortSafeV104: src.includes('_stSafeCleanupTmpFileV1092') && !src.includes('const outLine = line;'),
        hasImportLargeHardenedV123: !/^router\.post\(['"]\/st-import-large['"],\s*async function \(request, response\) \{/m.test(src) || src.includes('_stImportLargeHardenedV123'),
        hasBigStreamAbortV123: !src.includes('if (st.size > 450 * 1024 * 1024) {') || src.includes('_stOnResClose'),
        hasMtimeIntegrityV1551: !src.includes('before?.ctimeNs === after?.ctimeNs'),
        hasSaveReliabilityV1556: !hasPrewarmOutsideLock && !hasStreamInvOutsideLock && hasRecentDrainV1556,
    };
}

/**
 * Patches `src/endpoints/chats.js` with streaming reads/writes, hot RAM cache, and save safety guards.
 * @param {{
 *   stPath: string,
 *   backup: import('../patch-primitives.mjs').BackupSession,
 *   options?: import('../patcher.mjs').ApplyOptimizationsOptions,
 * }} ctx
 * @returns {Promise<{ changed: boolean, status: string, reason?: string }>}
 */
export async function patchChatsBufferServer(ctx) {
    const { stPath, backup } = ctx;
    const forceOverwrite = Boolean(ctx.options?.forceOverwrite || ctx.options?.forceCleanReinstall);
    const serverSidecars = getRuntimeSidecarSpecs('patch_chats_buffer')
        .filter(([, dst]) => dst.startsWith('src/'));
    const sidecarRes = await deployTemplateSidecars(
        stPath,
        createSafeBackupAdapter(backup),
        serverSidecars,
        { forceOverwrite },
    );
    if (!sidecarRes.ok) {
        return { status: 'failed', changed: false, reason: sidecarRes.failedReasons.join('; ') };
    }

    const chatsPath = path.join(stPath, 'src/endpoints/chats.js');
    const rSrv = await patchJsFile(backup, chatsPath, (src) => {
        const flags = inspectChatsServerFlags(src);
        if (
            flags.hasQueueSafeV101
            && flags.hasStreamAbortSafeV104
            && flags.hasImportLargeHardenedV123
            && flags.hasBigStreamAbortV123
            && flags.hasMtimeIntegrityV1551
            && flags.hasSaveReliabilityV1556
            && isCoreHookApplied('patch_chats_buffer', 'src/endpoints/chats.js', src)
        ) {
            return { status: 'already_applied' };
        }

        const step1 = patchFastBufAndSafetyBlocks(src, flags);
        if (step1.incompatible) return { status: 'incompatible' };
        const step2 = patchRamCachesAndGetInfo(step1.content, flags.hasRamCaches);
        const step3 = patchBackupsSearchAndRoutes(step2.content);

        let out = step3.content;
        const didChange = step1.changed || step2.changed || step3.changed;
        if (!didChange) return { status: 'already_applied' };

        out = ensureStorageEngineImport(out);
        out = ensureMobileHydrateChatsImport(out);
        return { status: 'applied', content: out };
    });
    if (rSrv.status !== 'failed' && rSrv.status !== 'incompatible' && sidecarRes.changedCount > 0 && !rSrv.changed) {
        return { ...rSrv, changed: true, status: 'applied' };
    }
    return rSrv;
}

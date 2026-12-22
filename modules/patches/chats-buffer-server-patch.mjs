import path from 'node:path';
import { patchJsFile } from '../patch-primitives.mjs';
import { isCoreHookApplied } from '../core-patch-specs.mjs';
import { applyAnchorReplacements } from '../structural-patcher.mjs';

export async function patchChatsBufferServer(ctx) {
    const { stPath, backup } = ctx;
        const chatsPath = path.join(stPath, 'src/endpoints/chats.js');
        const r = await patchJsFile(backup, chatsPath, (src) => {
            const hasBuf = src.includes('buf.indexOf(0x0A, pos)');
            const hasRamCaches = src.includes('const chatInfoRamCache = new Map()') && src.includes('const hotChatJsonCache = new Map()');
            const hasLiveBus = src.includes('caches.chats') && src.includes('Math.round(budgetMB * 0.12)');
            const hasZstdTier = src.includes('_stHasChatZstd');
            const hasV470ChatFast = src.includes('_stJsonlFileToJsonArray') && (src.includes('_stStripMsgMqznClones') || src.includes('_stStripMqznOnMsg'));
            const hasLargeImport = src.includes("router.post('/st-import-large'");
            const hasV480Unlimited = src.includes("router.post('/st-save-stream'") && src.includes('_stScanLargeChatFile') && src.includes('_stStreamChatGetResponse') && src.includes('_stCompactChatArrayInPlace');
            const hasV510NdjsonStrip = src.includes('_stNdjsonStripStream');
            const hasV520Chats = src.includes('await _stScanLargeChatFile(pathToFile')
                && src.includes('_stWriteChatAtomic')
                && src.includes('_stFastSearchV52')
                && src.includes('_stRecentParallelV52')
                && src.includes('_stFastRenameV52');
            const hasChatBufV6 = src.includes('_stChatBufSendV6') && src.includes('getChatJsonBufCached');
            const hasSaveShieldV908 = src.includes('_stSaveSafetyShieldV908');
            const hasSaveShieldV909 = src.includes('_stSaveSafetyShieldV909')
                && src.includes('_stReadIoStrictV909')
                && /^\s{4,8}_stGuardDestructiveChatSave\(\{/m.test(src);
            const hasQueueSafeV101 = !src.includes("if (_stChatWriteQueues.get(filePath) === next) _stChatWriteQueues.delete(filePath);\n    });");
            const hasStreamAbortSafeV104 = src.includes('_stSafeCleanupTmpFileV1092') && !src.includes('const outLine = line;');
            const hasAtomicBackupV1095 = (
                !src.includes("fs.promises.writeFile(backupFile, data, 'utf8')") &&
                !src.includes('await fs.promises.copyFile(sourceFilePath, backupFile);') &&
                (!src.includes('let _stProcessExiting = false;') || src.includes("process.prependListener('SIGINT', _stFlushAllChatBackupsSync)"))
            );
            const hasStreamCompleteFixV112 = (!src.includes("router.post('/st-save-stream',") || src.includes('_stStreamCompleteFixV112'))
                && !src.includes('clientAborted || request.aborted || request.destroyed || !request.complete')
                && !src.includes('clientAborted || request.aborted || request.destroyed)');
            const hasWinSafeRenameV112 = (!src.includes('function _stWriteChatAtomic(filePath, jsonlData) {') || (src.includes('_stWinSafeRenameV112') && src.includes('async function _stRenameFileWindowsSafe(')))
                && !src.includes('await fs.promises.rename(pathToOriginalFile, pathToRenamedFile);');
            const hasIntegrityRaceFixV1131 = (
                (!src.includes('function _stWriteChatAtomic(filePath, jsonlData) {') || src.includes('async function _stWriteChatAtomicDirect(')) &&
                (!src.includes('function _stInspectDiskChatHead(') || src.includes('function _stTryHealMissingIntegritySlug(')) &&
                (!src.includes('async function _stStreamChatGetResponse(') || src.includes('_stIntegrityRaceFixV1131')) &&
                (!src.includes("router.post('/st-save-stream',") || (!src.includes('let abortedIntegrity = false;') && src.includes('_stIntegrityRaceFixV1131'))) &&
                (!src.includes('const chatIntegritySlug = doIntegrityCheck') || !src.includes('await _stWriteChatAtomic(filePath, jsonlData);') || src.includes('await _stWriteChatAtomicDirect(filePath, _stFinalJsonl);')) &&
                (!src.includes('await _stWriteChatAtomicDirect(filePath, _stFinalJsonl);') || !src.includes('_stPrewarmHotChatFromJsonl(filePath, jsonlData);')) &&
                !src.includes('        await _stRenameFileWindowsSafe(pathToOriginalFile, pathToRenamedFile);')
            );
            const hasImportLargeHardenedV123 = !/^router\.post\(['"]\/st-import-large['"],\s*async function \(request, response\) \{/m.test(src) || src.includes('_stImportLargeHardenedV123');
            const hasBigStreamAbortV123 = !src.includes('if (st.size > 450 * 1024 * 1024) {') || src.includes('_stOnResClose');
            if (hasQueueSafeV101 && hasStreamAbortSafeV104 && hasImportLargeHardenedV123 && hasBigStreamAbortV123 && isCoreHookApplied('patch_chats_buffer', 'src/endpoints/chats.js', src)) return { status: 'already_applied' };

            let out = src;
            let didChange = false;

            if (!hasBuf) {
                // Variant A: ST v1.14
                const oldBlockV14 = `        const fileStream = fs.createReadStream(pathToFile);\n        const rl = readline.createInterface({\n            input: fileStream,\n            crlfDelay: Infinity,\n        });\n\n        let lastLine;\n        let itemCounter = 0;\n        rl.on('line', (line) => {\n            if (withMetadata && itemCounter === 0) {\n                const jsonData = tryParse(line);\n                if (jsonData && _.isObject(jsonData.chat_metadata)) {\n                    chatData.chat_metadata = jsonData.chat_metadata;\n                }\n            }\n            itemCounter++;\n            lastLine = line;\n        });\n        rl.on('close', () => {\n            rl.close();\n\n            if (lastLine) {\n                const jsonData = tryParse(lastLine);\n                if (jsonData && (jsonData.name || jsonData.character_name || jsonData.chat_metadata)) {\n                    chatData.chat_items = isGroup ? itemCounter : (itemCounter - 1);\n                    chatData.mes = jsonData['mes'] || '[The message is empty]';\n                    chatData.last_mes = jsonData['send_date'] || stats.mtimeMs;\n\n                    res(chatData);\n                } else {\n                    console.warn('Found an invalid or corrupted chat file:', pathToFile);\n                    res({});\n                }\n            }\n        });`;
                const newBlockV14 = `        const buf = await fs.promises.readFile(pathToFile);\n        let end = buf.length;\n        while (end > 0 && (buf[end - 1] === 0x0A || buf[end - 1] === 0x0D)) {\n            end--;\n        }\n\n        if (end === 0) {\n            res({});\n            return;\n        }\n\n        let itemCounter = 1;\n        let firstNl = -1;\n        let lastNl = -1;\n        let pos = 0;\n        while ((pos = buf.indexOf(0x0A, pos)) !== -1 && pos < end) {\n            if (firstNl === -1) firstNl = pos;\n            lastNl = pos;\n            itemCounter++;\n            pos++;\n        }\n\n        if (withMetadata) {\n            let firstEnd = firstNl === -1 ? end : firstNl;\n            if (firstEnd > 0 && buf[firstEnd - 1] === 0x0D) firstEnd--;\n            const firstLine = buf.toString('utf8', 0, firstEnd);\n            const jsonData = tryParse(firstLine);\n            if (jsonData && _.isObject(jsonData.chat_metadata)) {\n                chatData.chat_metadata = jsonData.chat_metadata;\n            }\n        }\n\n        const lastStart = lastNl === -1 ? 0 : lastNl + 1;\n        const lastLine = buf.toString('utf8', lastStart, end);\n\n        if (lastLine) {\n            const jsonData = tryParse(lastLine);\n            if (jsonData && (jsonData.name || jsonData.character_name || jsonData.chat_metadata)) {\n                chatData.chat_items = isGroup ? itemCounter : (itemCounter - 1);\n                chatData.mes = jsonData['mes'] || '[The message is empty]';\n                chatData.last_mes = jsonData['send_date'] || stats.mtimeMs;\n\n                res(chatData);\n                return;\n            } else {\n                console.warn('Found an invalid or corrupted chat file:', pathToFile);\n                res({});\n                return;\n            }\n        }\n        res({});`;

                // Variant B: ST v1.15–v1.19+
                const v19Anchor = `    if (stats.size === 0) {\n        return chatData;\n    }\n\n    return new Promise((res, rej) => {`;
                // Variant C: ST v1.16–v1.18 (outer Promise wrapper)
                const v16Anchor = `        if (stats.size === 0) {\n            res(chatData);\n            return;\n        }\n\n        const fileStream = fs.createReadStream(pathToFile);`;
                const v16AnchorNoBlank = `        if (stats.size === 0) {\n            res(chatData);\n            return;\n        }\n        const fileStream = fs.createReadStream(pathToFile);`;
                const matchedV16Anchor = out.includes(v16Anchor) ? v16Anchor : (out.includes(v16AnchorNoBlank) ? v16AnchorNoBlank : null);
                if (out.includes(oldBlockV14)) {
                    out = out.replace(oldBlockV14, newBlockV14);
                    didChange = true;
                } else if (applyAnchorReplacements(out, [[oldBlockV14, () => newBlockV14]])) {
                    out = applyAnchorReplacements(out, [[oldBlockV14, () => newBlockV14]]);
                    didChange = true;
                } else if (out.includes('const hasMatcher = (typeof matcher === \'function\');') && out.includes(v19Anchor)) {
                    const v19Fast = `    if (stats.size === 0) {\n        return chatData;\n    }\n\n    if (!hasMatcher) {\n        let buf;\n        try {\n            buf = await fs.promises.readFile(pathToFile);\n        } catch (error) {\n            if (error.code === 'ENOENT') {\n                return chatVanished();\n            }\n            throw error;\n        }\n        let end = buf.length;\n        while (end > 0 && (buf[end - 1] === 0x0A || buf[end - 1] === 0x0D)) {\n            end--;\n        }\n        if (end === 0) {\n            return chatVanished();\n        }\n        let itemCounter = 1;\n        let firstNl = -1;\n        let lastNl = -1;\n        let pos = 0;\n        while ((pos = buf.indexOf(0x0A, pos)) !== -1 && pos < end) {\n            if (firstNl === -1) firstNl = pos;\n            lastNl = pos;\n            itemCounter++;\n            pos++;\n        }\n        if (withMetadata) {\n            let firstEnd = firstNl === -1 ? end : firstNl;\n            if (firstEnd > 0 && buf[firstEnd - 1] === 0x0D) firstEnd--;\n            const firstLine = buf.toString('utf8', 0, firstEnd);\n            const jsonData = tryParse(firstLine);\n            if (jsonData && _.isObjectLike(jsonData.chat_metadata)) {\n                chatData.chat_metadata = jsonData.chat_metadata;\n            }\n        }\n        const lastStart = lastNl === -1 ? 0 : lastNl + 1;\n        const lastLine = buf.toString('utf8', lastStart, end);\n        if (lastLine) {\n            const jsonData = tryParse(lastLine);\n            if (jsonData && (jsonData.name || jsonData.character_name || jsonData.chat_metadata)) {\n                chatData.chat_items = (itemCounter - 1);\n                // [ST-LagFix v11.5.1] Preserve ST 1.20.0 PR #6484 is_empty semantics\n                chatData.is_empty = itemCounter === 1 && jsonData.mes === undefined;\n                chatData.mes = chatData.is_empty ? chatData.mes : (jsonData.mes || '[The message is empty]');\n                chatData.last_mes = jsonData.send_date || new Date(Math.round(stats.mtimeMs)).toISOString();\n                chatData.match = true;\n                return chatData;\n            } else {\n                console.warn('Found an invalid or corrupted last line in a chat file:', pathToFile);\n                chatData.chat_items = Math.max(itemCounter - 2, 0);\n                chatData.is_empty = false;\n                chatData.mes = '[The message is empty]';\n                chatData.match = true;\n                return chatData;\n            }\n        }\n        return chatVanished();\n    }\n\n    return new Promise((res, rej) => {`;
                    out = out.replace(v19Anchor, v19Fast);
                    didChange = true;
                } else if (out.includes('const hasMatcher = (typeof matcher === \'function\');') && matchedV16Anchor) {
                    const v16Fast = `        if (stats.size === 0) {\n            res(chatData);\n            return;\n        }\n\n        if (!hasMatcher) {\n            let buf;\n            try {\n                buf = await fs.promises.readFile(pathToFile);\n            } catch (error) {\n                if (error.code === 'ENOENT') {\n                    res({});\n                    return;\n                }\n                throw error;\n            }\n            let end = buf.length;\n            while (end > 0 && (buf[end - 1] === 0x0A || buf[end - 1] === 0x0D)) {\n                end--;\n            }\n            if (end === 0) {\n                res({});\n                return;\n            }\n            let itemCounter = 1;\n            let firstNl = -1;\n            let lastNl = -1;\n            let pos = 0;\n            while ((pos = buf.indexOf(0x0A, pos)) !== -1 && pos < end) {\n                if (firstNl === -1) firstNl = pos;\n                lastNl = pos;\n                itemCounter++;\n                pos++;\n            }\n            if (withMetadata) {\n                let firstEnd = firstNl === -1 ? end : firstNl;\n                if (firstEnd > 0 && buf[firstEnd - 1] === 0x0D) firstEnd--;\n                const firstLine = buf.toString('utf8', 0, firstEnd);\n                const jsonData = tryParse(firstLine);\n                if (jsonData && _.isObjectLike(jsonData.chat_metadata)) {\n                    chatData.chat_metadata = jsonData.chat_metadata;\n                }\n            }\n            const lastStart = lastNl === -1 ? 0 : lastNl + 1;\n            const lastLine = buf.toString('utf8', lastStart, end);\n            if (lastLine) {\n                const jsonData = tryParse(lastLine);\n                if (jsonData && (jsonData.name || jsonData.character_name || jsonData.chat_metadata)) {\n                    chatData.chat_items = (itemCounter - 1);\n                    chatData.mes = jsonData.mes || '[The message is empty]';\n                    chatData.last_mes = jsonData.send_date || new Date(Math.round(stats.mtimeMs)).toISOString();\n                    chatData.match = true;\n                    res(chatData);\n                    return;\n                } else {\n                    console.warn('Found an invalid or corrupted last line in a chat file:', pathToFile);\n                    chatData.chat_items = Math.max(itemCounter - 2, 0);\n                    chatData.mes = '[The message is empty]';\n                    chatData.match = true;\n                    res(chatData);\n                    return;\n                }\n            }\n            res({});\n            return;\n        }\n\n        const fileStream = fs.createReadStream(pathToFile);`;
                    out = out.replace(matchedV16Anchor, () => v16Fast);
                    didChange = true;
                } else {
                    return { status: 'incompatible' };
                }
            }

            const _stWinSafeRenameHelperV112 = [
                '// [ST-LagFix v11.2.0] _stWinSafeRenameV112: Windows-safe rename (12 retries ~2.8s + chmod + verified copyFile fallback)',
                'async function _stRenameFileWindowsSafe(srcPath, destPath) {',
                '    let lastErr = null;',
                '    for (let attempt = 0; attempt < 12; attempt++) {',
                '        try {',
                '            await fs.promises.rename(srcPath, destPath);',
                '            return { ok: true, method: \'rename\', srcRemoved: true };',
                '        } catch (rnErr) {',
                '            lastErr = rnErr;',
                '            const code = rnErr?.code;',
                '            if (code === \'EXDEV\') break;',
                '            if (code !== \'EPERM\' && code !== \'EBUSY\' && code !== \'EACCES\') throw rnErr;',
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
                '        throw lastErr || new Error(\'Source file invalid during Windows-safe rename fallback\');',
                '    }',
                '    await fs.promises.chmod(destPath, 0o666).catch(() => {});',
                '    for (let c = 0; c < 4; c++) {',
                '        try {',
                '            await fs.promises.copyFile(srcPath, destPath);',
                '            break;',
                '        } catch (cpErr) {',
                '            const code = cpErr?.code;',
                '            if (c < 3 && (code === \'EPERM\' || code === \'EBUSY\' || code === \'EACCES\')) {',
                '                await new Promise((r) => setTimeout(r, 80 * (c + 1)));',
                '                continue;',
                '            }',
                '            throw cpErr;',
                '        }',
                '    }',
                '    const destStat = await fs.promises.stat(destPath);',
                '    if (!destStat || destStat.size !== srcStat.size || destStat.size <= 0) {',
                '        throw new Error(\'Verified copy fallback failed: size mismatch\');',
                '    }',
                '    let srcRemoved = false;',
                '    for (let u = 0; u < 4; u++) {',
                '        try {',
                '            await fs.promises.unlink(srcPath);',
                '            srcRemoved = true;',
                '            break;',
                '        } catch (uErr) {',
                '            const code = uErr?.code;',
                '            if (code === \'ENOENT\') { srcRemoved = true; break; }',
                '            if (u < 3 && (code === \'EBUSY\' || code === \'EPERM\' || code === \'EACCES\')) {',
                '                await new Promise((r) => setTimeout(r, 50 * (u + 1)));',
                '                continue;',
                '            }',
                '            break;',
                '        }',
                '    }',
                '    return { ok: true, method: \'copy\', srcRemoved };',
                '}',
                'function _stWriteChatAtomic(filePath, jsonlData) {',
                '    return _stEnqueueChatFileOp(filePath, () => _stWriteChatAtomicDirect(filePath, jsonlData));',
                '}',
                'async function _stWriteChatAtomicDirect(filePath, jsonlData) {',
                '    if (typeof jsonlData !== \'string\' || !jsonlData.trim()) {',
                '        throw new Error(\'Refusing to overwrite chat with empty data\');',
                '    }',
                '    const dir = path.dirname(filePath);',
                '    await fs.promises.mkdir(dir, { recursive: true });',
                '    const tmpPath = filePath + \'.sttmp.\' + process.pid + \'.\' + Date.now() + \'.\' + Math.random().toString(36).slice(2, 7);',
                '    let keepTmpCleaned = false;',
                '    try {',
                '        await fs.promises.writeFile(tmpPath, jsonlData, \'utf8\');',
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
            const _stWriteAtomicBlockV908 = [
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
                _stWinSafeRenameHelperV112,
            ].join('\n');
            const _stSafetyAndGetBlockV908 = [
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
                '                fd = fs.openSync(filePath, \'r\');',
                '                break;',
                '            } catch (oErr) {',
                '                const c = oErr?.code;',
                '                if (oa < 3 && (c === \'EBUSY\' || c === \'EPERM\' || c === \'EACCES\')) {',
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
                '                const l0 = Buffer.concat(line0Parts).toString(\'utf8\').replace(/^\\uFEFF/, \'\').trim();',
                '                if (l0) {',
                '                    const h = JSON.parse(l0);',
                '                    out.integrity = h?.chat_metadata?.integrity || null;',
                '                }',
                '            } catch {}',
                '        }',
                '        if (!line1TooLarge && line1Parts.length > 0) {',
                '            try {',
                '                const l1 = Buffer.concat(line1Parts).toString(\'utf8\').trim();',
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
                '        console.warn(\'[ST-LagFix Integrity] Rejected save at \' + stage + \':\', JSON.stringify({',
                '            file: path.basename(String(filePath || \'\')),',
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
                '        if (!filePath || !headerObj || typeof headerObj !== \'object\' || !fs.existsSync(filePath)) return null;',
                '        const disk = _stInspectDiskChatHead(filePath);',
                '        if (!disk.integrity || disk.size <= 0) return null;',
                '        if (newLines < 2 || newLines < Math.min(disk.lineCount, 5)) return null;',
                '        if (!newFirstMsg || !newFirstMsg.name || newFirstMsg.mes === \'...\') return null;',
                '        if (!disk.firstSendDate || newFirstMsg.send_date !== disk.firstSendDate) return null;',
                '        if (!headerObj.chat_metadata || typeof headerObj.chat_metadata !== \'object\') headerObj.chat_metadata = {};',
                '        headerObj.chat_metadata.integrity = disk.integrity;',
                '        console.warn(\'[ST-LagFix Integrity] Auto-preserved missing integrity slug on non-destructive save:\', path.basename(filePath));',
                '        return disk.integrity;',
                '    } catch { return null; }',
                '}',
                '// [ST-LagFix v11.5.1] _stCheckChatIntegritySafeV1151: supports ST <=1.19 (2-arg) AND ST 1.20.0+ PR #6389 (3-arg BigIntStats race check)',
                'async function _stCheckChatIntegritySafe(filePath, integritySlug) {',
                '    if (typeof checkChatIntegrity !== \'function\') return true;',
                '    if (checkChatIntegrity.length >= 3) {',
                '        const before = fs.statSync(filePath, { bigint: true, throwIfNoEntry: false });',
                '        const valid = await checkChatIntegrity(filePath, integritySlug, before);',
                '        const after = fs.statSync(filePath, { bigint: true, throwIfNoEntry: false });',
                '        return Boolean(',
                '            valid &&',
                '            before?.ino === after?.ino &&',
                '            before?.ctimeNs === after?.ctimeNs &&',
                '            before?.size === after?.size,',
                '        );',
                '    }',
                '    return Boolean(await checkChatIntegrity(filePath, integritySlug));',
                '}',
                'function _stWriteSafetyBackupCopy(filePath, backupDirectory, cardName) {',
                '    try {',
                '        if (!filePath || !backupDirectory || !fs.existsSync(filePath)) return null;',
                '        const safeBase = typeof getBackupKey === \'function\' ? getBackupKey(cardName || \'chat\') : String(cardName || \'chat\');',
                '        const safeKey = String(safeBase).replace(/[^a-z0-9_-]/gi, \'_\').slice(0, 64);',
                '        const ts = typeof generateTimestamp === \'function\' ? generateTimestamp() : String(Date.now());',
                '        const protectedDir = path.join(backupDirectory, \'_safety_protected\');',
                '        fs.mkdirSync(protectedDir, { recursive: true });',
                '        const protectedPath = path.join(protectedDir, \'safety_chat_\' + safeKey + \'_\' + ts + \'.jsonl\');',
                '        fs.copyFileSync(filePath, protectedPath);',
                '        try { fs.copyFileSync(filePath, path.join(backupDirectory, \'chat_safety_\' + safeKey + \'_\' + ts + \'.jsonl\')); } catch {}',
                '        return protectedPath;',
                '    } catch { return null; }',
                '}',
                'function _stGuardDestructiveChatSave({ filePath, newLines, newFirstMsg, newBytes, force, backupDirectory, cardName, chatData, jsonlData, headerObj }) {',
                '    if (!filePath || !fs.existsSync(filePath)) return;',
                '    const disk = _stInspectDiskChatHead(filePath);',
                '    if (disk.size <= 0) return;',
                '    if (disk.size >= 4096 && newLines <= 2 && (newBytes < disk.size * 0.4 || disk.lineCount >= 4)) {',
                '        const bkKey = typeof getBackupKey === \'function\' ? getBackupKey(cardName || \'chat\') : cardName;',
                '        const ts = typeof generateTimestamp === \'function\' ? generateTimestamp() : String(Date.now());',
                '        const savedByStore = (typeof stSqliteStore !== \'undefined\' && typeof stSqliteStore?.guardChatSizeDrop === \'function\')',
                '            ? stSqliteStore.guardChatSizeDrop(filePath, jsonlData || \'\', Array.isArray(chatData) ? chatData : new Array(newLines), backupDirectory, bkKey, ts, { newBytes })',
                '            : null;',
                '        if (!savedByStore) _stWriteSafetyBackupCopy(filePath, backupDirectory, cardName);',
                '    }',
                '    if (force) return;',
                '    const hdr = headerObj || (Array.isArray(chatData) ? chatData[0] : null);',
                '    const incomingSlug = hdr?.chat_metadata?.integrity || null;',
                '    const isTaintedWithMatchingSlug = Boolean(hdr?.chat_metadata?.tainted === true && disk.integrity && incomingSlug === disk.integrity);',
                '    if (newLines <= 1 && disk.lineCount >= 2) {',
                '        if (isTaintedWithMatchingSlug) return;',
                '        _stLogIntegrityReject(\'guard:0-msg\', filePath, incomingSlug, hdr, newLines, newBytes, disk);',
                '        throw new IntegrityMismatchError(\'Blocked 0-message overwrite of existing chat "\' + filePath + \'"\');',
                '    }',
                '    if (newLines === 2 && disk.lineCount >= 3 && (!newFirstMsg?.name || newFirstMsg?.mes === \'...\')) {',
                '        if (isTaintedWithMatchingSlug && newFirstMsg?.name && disk.firstSendDate && newFirstMsg?.send_date === disk.firstSendDate) return;',
                '        _stLogIntegrityReject(\'guard:placeholder\', filePath, incomingSlug, hdr, newLines, newBytes, disk);',
                '        throw new IntegrityMismatchError(\'Blocked placeholder overwrite of existing chat "\' + filePath + \'"\');',
                '    }',
                '    if (disk.lineCount >= 4 && disk.size >= 4096 && newLines <= 2 && newBytes < disk.size * 0.4 && !disk.integrity && newFirstMsg?.send_date !== disk.firstSendDate) {',
                '        _stLogIntegrityReject(\'guard:legacy-truncation\', filePath, incomingSlug, hdr, newLines, newBytes, disk);',
                '        throw new IntegrityMismatchError(\'Blocked catastrophic save truncation of legacy chat "\' + filePath + \'"\');',
                '    }',
                '}',
                'const _stLargeBackupLastAt = new Map();',
                'const _stLargeBackupTimers = new Map();',
                'const _stLargeBackupPendingMeta = new Map();',
                'function _stRunLargeBackupCopy(directory, name, sourceFilePath) {',
                '    const safeName = getBackupKey(name);',
                '    const key = directory + \'|\' + name;',
                '    const backupFile = path.join(directory, CHAT_BACKUPS_PREFIX + safeName + \'_\' + generateTimestamp() + \'.jsonl\');',
                '    _stLargeBackupPendingMeta.delete(key);',
                '    _stEnqueueChatFileOp(sourceFilePath, async () => {',
                '        if (!fs.existsSync(sourceFilePath)) return;',
                '        await fs.promises.mkdir(directory, { recursive: true });',
                '        const tmpBk = backupFile + \'.sttmp.\' + process.pid + \'.\' + Date.now() + \'.\' + Math.random().toString(36).slice(2, 7);',
                '        try {',
                '            await fs.promises.copyFile(sourceFilePath, tmpBk);',
                '            await fs.promises.rename(tmpBk, backupFile);',
                '        } catch (bkErr) {',
                '            try { if (fs.existsSync(tmpBk)) await fs.promises.unlink(tmpBk); } catch {}',
                '            throw bkErr;',
                '        }',
                '        try { removeOldBackups(directory, CHAT_BACKUPS_PREFIX + safeName + \'_\'); } catch {}',
                '        if (!isNaN(maxTotalChatBackups) && maxTotalChatBackups >= 0) {',
                '            try { removeOldBackups(directory, CHAT_BACKUPS_PREFIX, maxTotalChatBackups); } catch {}',
                '        }',
                '    }).catch((err) => {',
                '        console.warn(\'[ST-LagFix Backup] Large chat backup retry scheduled:\', err?.message || err);',
                '        _stLargeBackupLastAt.delete(key);',
                '        if (!_stProcessExiting) {',
                '            _stLargeBackupPendingMeta.set(key, { directory, name, sourceFilePath });',
                '            if (!_stLargeBackupTimers.has(key)) {',
                '                const retryT = setTimeout(() => {',
                '                    _stLargeBackupTimers.delete(key);',
                '                    const meta = _stLargeBackupPendingMeta.get(key);',
                '                    if (meta) _stRunLargeBackupCopy(meta.directory, meta.name, meta.sourceFilePath);',
                '                }, 2500);',
                '                retryT.unref?.();',
                '                _stLargeBackupTimers.set(key, retryT);',
                '            }',
                '        }',
                '    });',
                '}',
                'function _stBackupLargeChatAsync(directory, name, sourceFilePath, minIntervalMs = 30000) {',
                '    try {',
                '        if (!isBackupEnabled || !directory || !sourceFilePath) return;',
                '        const interval = Math.max(Number(minIntervalMs) || 30000, 10000);',
                '        const key = directory + \'|\' + name;',
                '        const now = Date.now();',
                '        const prev = _stLargeBackupLastAt.get(key) || 0;',
                '        if ((now - prev) < interval) {',
                '            _stLargeBackupPendingMeta.set(key, { directory, name, sourceFilePath });',
                '            if (!_stLargeBackupTimers.has(key)) {',
                '                const waitMs = Math.max(250, interval - (now - prev));',
                '                const t = setTimeout(() => {',
                '                    _stLargeBackupTimers.delete(key);',
                '                    const meta = _stLargeBackupPendingMeta.get(key);',
                '                    if (meta) {',
                '                        _stLargeBackupLastAt.set(key, Date.now());',
                '                        _stRunLargeBackupCopy(meta.directory, meta.name, meta.sourceFilePath);',
                '                    }',
                '                }, waitMs);',
                '                t.unref?.();',
                '                _stLargeBackupTimers.set(key, t);',
                '            }',
                '            return;',
                '        }',
                '        const existingTimer = _stLargeBackupTimers.get(key);',
                '        if (existingTimer) {',
                '            clearTimeout(existingTimer);',
                '            _stLargeBackupTimers.delete(key);',
                '        }',
                '        _stLargeBackupLastAt.set(key, now);',
                '        _stRunLargeBackupCopy(directory, name, sourceFilePath);',
                '    } catch {}',
                '}',
                'function _stFlushLargeChatBackupsSync() {',
                '    for (const t of _stLargeBackupTimers.values()) { try { clearTimeout(t); } catch {} }',
                '    _stLargeBackupTimers.clear();',
                '    for (const meta of _stLargeBackupPendingMeta.values()) {',
                '        try {',
                '            if (!meta?.sourceFilePath || !fs.existsSync(meta.sourceFilePath)) continue;',
                '            const safeName = getBackupKey(meta.name);',
                '            fs.mkdirSync(meta.directory, { recursive: true });',
                '            const backupFile = path.join(meta.directory, CHAT_BACKUPS_PREFIX + safeName + \'_\' + generateTimestamp() + \'.jsonl\');',
                '            fs.copyFileSync(meta.sourceFilePath, backupFile);',
                '            try { removeOldBackups(meta.directory, CHAT_BACKUPS_PREFIX + safeName + \'_\'); } catch {}',
                '            if (!isNaN(maxTotalChatBackups) && maxTotalChatBackups >= 0) {',
                '                try { removeOldBackups(meta.directory, CHAT_BACKUPS_PREFIX, maxTotalChatBackups); } catch {}',
                '            }',
                '        } catch {}',
                '    }',
                '    _stLargeBackupPendingMeta.clear();',
                '}',
                'function _stStreamWriteChunk(ws, chunk) {',
                '    if (ws.write(chunk)) return Promise.resolve();',
                '    return new Promise((resolve, reject) => {',
                '        const onDrain = () => { cleanup(); resolve(); };',
                '        const onErr = (err) => { cleanup(); reject(err); };',
                '        const cleanup = () => { ws.off(\'drain\', onDrain); ws.off(\'error\', onErr); };',
                '        ws.once(\'drain\', onDrain);',
                '        ws.once(\'error\', onErr);',
                '    });',
                '}',
                'async function _stStreamChatGetResponse(request, response, chatFilePath) {',
                '    // [ST-LagFix v11.3.1] _stIntegrityRaceFixV1131: wait for any in-flight write on this file before reading',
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
                '            if (err?.code === \'ENOENT\') {',
                '                response.setHeader(\'Content-Type\', \'application/json; charset=utf-8\');',
                '                response.setHeader(\'X-ST-Chat-Status\', \'missing\');',
                '                return response.send(\'[]\');',
                '            }',
                '            if (attempt < 2) await new Promise((r) => setTimeout(r, 40));',
                '        }',
                '    }',
                '    if (!st) {',
                '        console.error(\'[ST-LagFix getChat] Temporary stat error:\', chatFilePath, statErr?.message || statErr);',
                '        return response.status(503).json({ error: \'Temporary chat read error\' });',
                '    }',
                '    if (st.size === 0) {',
                '        response.setHeader(\'Content-Type\', \'application/json; charset=utf-8\');',
                '        return response.send(\'[]\');',
                '    }',
                '    const ndjsonHdr = String(request.headers[\'x-st-ndjson\'] || \'\');',
                '    if ((st.size > 128 * 1024 * 1024 && ndjsonHdr === \'1\') || ndjsonHdr === \'force\') {',
                '        try { response.setTimeout(0); } catch {}',
                '        response.setHeader(\'Content-Type\', \'application/x-ndjson; charset=utf-8\');',
                '        response.setHeader(\'X-ST-Chat-Bytes\', String(st.size));',
                '        // [ST-LagFix v9.0.8] _stNdjsonStripStream (verbatim lossless stream — zero save content mutation)',
                '        let aborted = false;',
                '        const rs = fs.createReadStream(chatFilePath, { encoding: \'utf8\', highWaterMark: 1024 * 1024 });',
                '        const rl = readline.createInterface({ input: rs, crlfDelay: Infinity });',
                '        const onClose = () => {',
                '            aborted = true;',
                '            try { rl.close(); } catch {}',
                '            try { rs.destroy(); } catch {}',
                '        };',
                '        response.once(\'close\', onClose);',
                '        try {',
                '            for await (const line of rl) {',
                '                if (aborted) break;',
                '                const tr = line.trim();',
                '                if (!tr) continue;',
                '                await _stStreamWriteChunk(response, tr + \'\\n\');',
                '            }',
                '        } finally {',
                '            response.off(\'close\', onClose);',
                '            try { rl.close(); } catch {}',
                '            try { rs.destroy(); } catch {}',
                '        }',
                '        if (!aborted && !response.writableEnded) response.end();',
                '        return;',
                '    }',
            ].join('\n');
            const _stJsonlBufHelpersV909 = [
                'function _stJsonlBufToJsonArrayBuf(rawBuf) {',
                '    if (!Buffer.isBuffer(rawBuf) || rawBuf.length === 0) return _ST_B_EMPTY;',
                '    const parts = [_ST_B_OPEN];',
                '    const len = rawBuf.length;',
                '    let pos = (len >= 3 && rawBuf[0] === 0xEF && rawBuf[1] === 0xBB && rawBuf[2] === 0xBF) ? 3 : 0;',
                '    let any = false;',
                '    while (pos < len) {',
                '        let nl = rawBuf.indexOf(0x0A, pos);',
                '        if (nl === -1) nl = len;',
                '        let s = pos;',
                '        let e = nl;',
                '        while (s < e && (rawBuf[s] === 0x20 || rawBuf[s] === 0x09 || rawBuf[s] === 0x0D)) s++;',
                '        while (e > s && (rawBuf[e - 1] === 0x20 || rawBuf[e - 1] === 0x09 || rawBuf[e - 1] === 0x0D)) e--;',
                '        if (e > s) {',
                '            if (rawBuf[s] !== 0x7B || rawBuf[e - 1] !== 0x7D) return null;',
                '            if (any) parts.push(_ST_B_COMMA);',
                '            parts.push(rawBuf.subarray(s, e));',
                '            any = true;',
                '        }',
                '        pos = nl + 1;',
                '    }',
                '    if (!any) return _ST_B_EMPTY;',
                '    parts.push(_ST_B_CLOSE);',
                '    return Buffer.concat(parts);',
                '}',
                'function _stJsonlTextToJsonArray(rawText) {',
                '    if (!rawText) return null;',
                '    const rawLines = rawText.split(\'\\n\');',
                '    const parts = [];',
                '    for (let i = 0; i < rawLines.length; i++) {',
                '        let ln = rawLines[i];',
                '        if (ln.endsWith(\'\\r\')) ln = ln.slice(0, -1);',
                '        const tr = ln.trim();',
                '        if (!tr) continue;',
                '        if (!tr.startsWith(\'{\') || !tr.endsWith(\'}\')) return null;',
                '        parts.push(tr);',
                '    }',
                '    return \'[\' + parts.join(\',\') + \']\';',
                '}',
                'function _stJsonlFileToJsonArrayBuf(chatFilePath) {',
                '    let rawBuf;',
                '    for (let attempt = 0; attempt < 3; attempt++) {',
                '        try {',
                '            rawBuf = fs.readFileSync(chatFilePath);',
                '            break;',
                '        } catch (readErr) {',
                '            if (readErr?.code === \'ENOENT\') return _ST_B_EMPTY;',
                '            const retryable = readErr?.code === \'EBUSY\' || readErr?.code === \'EPERM\' || readErr?.code === \'EACCES\' || readErr?.code === \'EMFILE\';',
                '            if (attempt < 2 && retryable) {',
                '                _stSleepBriefSync(15 * (attempt + 1));',
                '                continue;',
                '            }',
                '            throw readErr;',
                '        }',
                '    }',
                '    if (!rawBuf || rawBuf.length === 0) return _ST_B_EMPTY;',
                '    const fast = _stJsonlBufToJsonArrayBuf(rawBuf);',
                '    if (fast !== null) return fast;',
                '    const parsedLines = rawBuf.toString(\'utf8\').split(\'\\n\');',
                '    const outArr = [];',
                '    for (let i = 0; i < parsedLines.length; i++) {',
                '        const ln = parsedLines[i].trim();',
                '        if (!ln) continue;',
                '        try {',
                '            const obj = typeof tryParse === \'function\' ? tryParse(ln) : JSON.parse(ln);',
                '            if (obj) outArr.push(obj);',
                '        } catch {}',
                '    }',
                '    return Buffer.from(JSON.stringify(outArr), \'utf8\');',
                '}',
            ].join('\n');
            const _stGetChatBufCachedV909 = [
                '// [ST-LagFix v6.0.0 / v9.0.9] _stChatBufSendV6 _stReadIoStrictV909',
                'function getChatJsonBufCached(chatFilePath) {',
                '    try {',
                '        const st = fs.statSync(chatFilePath);',
                '        if (st.size === 0) return _ST_B_EMPTY;',
                '        if (hotChatRamMaxBytes <= 0) return _stJsonlFileToJsonArrayBuf(chatFilePath);',
                '        const hit = hotChatJsonCache.get(chatFilePath);',
                '        if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {',
                '            hotChatJsonCache.delete(chatFilePath);',
                '            hotChatJsonCache.set(chatFilePath, hit);',
                '            hotChatHits++;',
                '            if (hit.zstd) return zlib.zstdDecompressSync(hit.zBuf || hit.buf);',
                '            if (hit.jsonBuf) return hit.jsonBuf;',
                '            if (typeof hit.json === \'string\') {',
                '                hit.jsonBuf = Buffer.from(hit.json, \'utf8\');',
                '                hit.json = null;',
                '                return hit.jsonBuf;',
                '            }',
                '        }',
                '        hotChatMisses++;',
                '        const jsonBuf = _stJsonlFileToJsonArrayBuf(chatFilePath);',
                '        const bytes = jsonBuf.length;',
                '        if (bytes > 2 && bytes <= hotChatRamMaxBytes * 0.65) {',
                '            _deleteHotChatEntry(chatFilePath);',
                '            _evictHotChatsToCap(bytes);',
                '            hotChatJsonCache.set(chatFilePath, { mtimeMs: st.mtimeMs, size: st.size, bytes, rawBytes: bytes, zstd: false, jsonBuf, zBuf: null });',
                '            hotChatJsonBytes += bytes;',
                '        }',
                '        return jsonBuf;',
                '    } catch (err) {',
                '        if (err?.code === \'ENOENT\') return _ST_B_EMPTY;',
                '        throw err;',
                '    }',
                '}',
            ].join('\n');
            const _stReadIoStrictGuardV909 = [
                '    if (st.size > 0 && (!_cachedChatBuf || _cachedChatBuf.length <= 2)) {',
                '        console.error(\'[ST-LagFix getChat] Non-empty chat produced empty buffer — returning 503:\', chatFilePath, st.size);',
                '        return response.status(503).json({ error: \'Temporary chat read error\' });',
                '    }',
            ].join('\n');
            const liveChatCacheDecls = `const chatInfoRamCache = new Map();\nconst CHAT_INFO_CACHE_MAX = 4000;\nconst hotChatJsonCache = new Map();\nconst _stHasChatZstd = typeof zlib.zstdCompressSync === 'function' && typeof zlib.zstdDecompressSync === 'function';\nconst _stChatZstdOpts = _stHasChatZstd && zlib.constants?.ZSTD_c_compressionLevel !== undefined ? { params: { [zlib.constants.ZSTD_c_compressionLevel]: 1 } } : undefined;\nlet hotChatJsonBytes = 0;\nlet hotChatZstdEntries = 0;\nlet hotChatZstdSavedBytes = 0;\nlet hotChatHits = 0;\nlet hotChatMisses = 0;\nfunction _stGetChatSavedCfg() {\n    if (globalThis.__ST_SERVER_RAM_CFG__ !== undefined) return globalThis.__ST_SERVER_RAM_CFG__;\n    try {\n        const p = path.join(process.cwd(), 'st-server-ram.json');\n        globalThis.__ST_SERVER_RAM_CFG__ = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;\n    } catch {\n        globalThis.__ST_SERVER_RAM_CFG__ = null;\n    }\n    return globalThis.__ST_SERVER_RAM_CFG__;\n}\nfunction _calcHotChatMaxBytes(budgetMB) {\n    if (process.platform === 'android') return Math.max(16, Math.min(256, Math.round(budgetMB * 0.12))) * 1024 * 1024;\n    return Math.max(64, Math.min(4096, Math.round(budgetMB * 0.25))) * 1024 * 1024;\n}\nlet hotChatRamMaxBytes = (() => {\n    const cfg = _stGetChatSavedCfg();\n    const _chatMax = process.platform === 'android' ? 256 : 4096;\n    if (cfg?.mode === 'custom' && Number.isFinite(Number(cfg.caches?.chatsMB))) {\n        return Math.max(0, Math.min(_chatMax, Math.round(Number(cfg.caches.chatsMB)))) * 1024 * 1024;\n    }\n    return _calcHotChatMaxBytes(Number(process.env.ST_SERVER_RAM_BUDGET_MB) || Math.round((os.totalmem() / 1048576) * 0.25));\n})();\nfunction _deleteHotChatEntry(k) {\n    const old = hotChatJsonCache.get(k);\n    if (!old) return;\n    hotChatJsonBytes = Math.max(0, hotChatJsonBytes - (old.bytes || 0));\n    if (old.zstd) {\n        hotChatZstdEntries = Math.max(0, hotChatZstdEntries - 1);\n        hotChatZstdSavedBytes = Math.max(0, hotChatZstdSavedBytes - Math.max(0, (old.rawBytes || old.bytes) - old.bytes));\n    }\n    hotChatJsonCache.delete(k);\n}\nfunction _compressColdHotChats(targetMaxBytes, keepHot = 1) {\n    if (!_stHasChatZstd || hotChatJsonCache.size <= keepHot) return;\n    let idx = 0;\n    const limitIdx = hotChatJsonCache.size - keepHot;\n    for (const [k, entry] of hotChatJsonCache) {\n        if (hotChatJsonBytes <= targetMaxBytes || idx >= limitIdx) break;\n        idx++;\n        if (!entry || entry.zstd || entry.bytes < 131072) continue;\n        const srcBuf = entry.jsonBuf || (typeof entry.json === 'string' ? Buffer.from(entry.json, 'utf8') : null);\n        if (!srcBuf) continue;\n        try {\n            const zBuf = zlib.zstdCompressSync(srcBuf, _stChatZstdOpts);\n            if (zBuf && zBuf.length > 0 && zBuf.length < entry.bytes * 0.72) {\n                const saved = entry.bytes - zBuf.length;\n                entry.rawBytes = entry.bytes;\n                entry.bytes = zBuf.length;\n                entry.zstd = true;\n                entry.zBuf = zBuf;\n                entry.buf = zBuf;\n                entry.jsonBuf = null;\n                entry.json = null;\n                hotChatJsonBytes = Math.max(0, hotChatJsonBytes - saved);\n                hotChatZstdEntries++;\n                hotChatZstdSavedBytes += saved;\n            }\n        } catch {}\n    }\n}\nfunction _evictHotChatsToCap(reserveBytes = 0) {\n    if (hotChatRamMaxBytes <= 0) {\n        hotChatJsonCache.clear();\n        hotChatJsonBytes = 0;\n        hotChatZstdEntries = 0;\n        hotChatZstdSavedBytes = 0;\n        return;\n    }\n    const target = Math.max(0, hotChatRamMaxBytes - reserveBytes);\n    if (hotChatJsonBytes > target) _compressColdHotChats(target, reserveBytes > 0 ? 1 : 2);\n    while (hotChatJsonBytes > target && hotChatJsonCache.size > 0) {\n        _deleteHotChatEntry(hotChatJsonCache.keys().next().value);\n    }\n}\n(globalThis.__ST_SERVER_RAM_BUS__ ||= { caches: {} }).caches.chats = {\n    getStats: () => ({\n        usedBytes: hotChatJsonBytes,\n        maxBytes: hotChatRamMaxBytes,\n        entries: hotChatJsonCache.size,\n        metaEntries: chatInfoRamCache.size,\n        zstdEntries: hotChatZstdEntries,\n        zstdSavedBytes: hotChatZstdSavedBytes,\n        hits: hotChatHits,\n        misses: hotChatMisses,\n    }),\n    setBudgetMB: (mb) => {\n        hotChatRamMaxBytes = _calcHotChatMaxBytes(mb);\n        _evictHotChatsToCap();\n    },\n    setDirectCap: (mb) => {\n        const _chatMax = process.platform === 'android' ? 256 : 4096;\n        hotChatRamMaxBytes = Math.max(0, Math.min(_chatMax, Math.round(Number(mb) || 0))) * 1024 * 1024;\n        _evictHotChatsToCap();\n    },\n    clear: () => {\n        hotChatJsonCache.clear();\n        chatInfoRamCache.clear();\n        hotChatJsonBytes = 0;\n        hotChatZstdEntries = 0;\n        hotChatZstdSavedBytes = 0;\n        hotChatHits = 0;\n        hotChatMisses = 0;\n    },\n};\nfunction invalidateChatRamCaches(chatFilePath) {\n    if (!chatFilePath) return;\n    if (typeof stSqliteStore !== 'undefined' && stSqliteStore?.deleteChatMeta) stSqliteStore.deleteChatMeta(chatFilePath);\n    try { globalThis.__ST_INVALIDATE_CHAR_CHAT_STATS__?.(path.dirname(chatFilePath)); } catch {}\n    chatInfoRamCache.delete(chatFilePath + '|0');\n    chatInfoRamCache.delete(chatFilePath + '|1');\n    const hit = hotChatJsonCache.get(chatFilePath);\n    if (!hit) return;\n    try {\n        const st = fs.statSync(chatFilePath);\n        if (hit.mtimeMs === st.mtimeMs && hit.size === st.size) return;\n    } catch {}\n    _deleteHotChatEntry(chatFilePath);\n}\n${_stWriteAtomicBlockV908}\nfunction _stSendChatJsonBufFast(req, res, buf) {\n    res.setHeader('Content-Type', 'application/json; charset=utf-8');\n    const ip = req.socket?.remoteAddress || '';\n    const isLoopback = !req.headers['x-forwarded-for'] && (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1');\n    if (isLoopback) {\n        res.statusCode = 200;\n        res.setHeader('Content-Length', buf.length);\n        return res.end(buf);\n    }\n    return res.send(buf);\n}\nconst _ST_B_OPEN = Buffer.from('[', 'utf8');\nconst _ST_B_COMMA = Buffer.from(',', 'utf8');\nconst _ST_B_CLOSE = Buffer.from(']', 'utf8');\nconst _ST_B_EMPTY = Buffer.from('[]', 'utf8');\n${_stJsonlBufHelpersV909}\nfunction _stJsonlFileToJsonArray(chatFilePath) {\n    return _stJsonlFileToJsonArrayBuf(chatFilePath).toString('utf8');\n}\nfunction _stPrewarmHotChatFromJsonl(chatFilePath, jsonlData) {\n    try {\n        if (!chatFilePath || !jsonlData || hotChatRamMaxBytes <= 0) return;\n        const raw = _stJsonlTextToJsonArray(jsonlData);\n        if (!raw || raw === '[]') return;\n        const jsonBuf = Buffer.from(raw, 'utf8');\n        const bytes = jsonBuf.length;\n        if (bytes <= 2 || bytes > hotChatRamMaxBytes * 0.65) return;\n        const st = fs.statSync(chatFilePath);\n        _deleteHotChatEntry(chatFilePath);\n        _evictHotChatsToCap(bytes);\n        hotChatJsonCache.set(chatFilePath, { mtimeMs: st.mtimeMs, size: st.size, bytes, rawBytes: bytes, zstd: false, jsonBuf, zBuf: null });\n        hotChatJsonBytes += bytes;\n    } catch {}\n}\n${_stGetChatBufCachedV909}\nfunction getChatJsonArrayCached(chatFilePath) {\n    return getChatJsonBufCached(chatFilePath).toString('utf8');\n}\nasync function _stScanLargeChatFile(pathToFile, fileSize, withMetadata) {\n    const CHUNK_SIZE = 1024 * 1024;\n    let fh;\n    try {\n        fh = await fs.promises.open(pathToFile, 'r');\n    } catch (error) {\n        if (error.code === 'ENOENT') return null;\n        throw error;\n    }\n    try {\n        const tailLen = Math.min(64, fileSize);\n        const tailBuf = Buffer.allocUnsafe(tailLen);\n        const tailRes = await fh.read(tailBuf, 0, tailLen, fileSize - tailLen);\n        let end = fileSize;\n        let tPos = tailRes.bytesRead;\n        while (tPos > 0 && (tailBuf[tPos - 1] === 0x0A || tailBuf[tPos - 1] === 0x0D)) {\n            tPos--;\n            end--;\n        }\n        if (end <= 0) return null;\n        const chunk = Buffer.allocUnsafe(CHUNK_SIZE);\n        let offset = 0;\n        let itemCounter = 1;\n        let firstNl = -1;\n        let lastNl = -1;\n        while (offset < end) {\n            const toRead = Math.min(CHUNK_SIZE, end - offset);\n            const rd = await fh.read(chunk, 0, toRead, offset);\n            if (rd.bytesRead <= 0) break;\n            let p = 0;\n            while ((p = chunk.indexOf(0x0A, p)) !== -1 && p < rd.bytesRead) {\n                const absPos = offset + p;\n                if (firstNl === -1) firstNl = absPos;\n                lastNl = absPos;\n                itemCounter++;\n                p++;\n            }\n            offset += rd.bytesRead;\n        }\n        let firstLine = '';\n        if (withMetadata) {\n            let firstEnd = firstNl === -1 ? end : firstNl;\n            const fBuf = Buffer.allocUnsafe(Math.min(firstEnd, end));\n            if (fBuf.length > 0) {\n                let fRead = 0;\n                while (fRead < fBuf.length) {\n                    const r = await fh.read(fBuf, fRead, fBuf.length - fRead, fRead);\n                    if (r.bytesRead <= 0) break;\n                    fRead += r.bytesRead;\n                }\n                if (fRead > 0 && fBuf[fRead - 1] === 0x0D) fRead--;\n                firstLine = fBuf.toString('utf8', 0, fRead);\n            }\n        }\n        const lastStart = lastNl === -1 ? 0 : lastNl + 1;\n        const lastLen = Math.max(0, end - lastStart);\n        let lastLine = '';\n        if (lastLen > 0) {\n            const lBuf = Buffer.allocUnsafe(lastLen);\n            let lRead = 0;\n            while (lRead < lastLen) {\n                const r = await fh.read(lBuf, lRead, lastLen - lRead, lastStart + lRead);\n                if (r.bytesRead <= 0) break;\n                lRead += r.bytesRead;\n            }\n            lastLine = lBuf.toString('utf8', 0, lRead);\n        }\n        return { itemCounter, firstLine, lastLine };\n    } finally {\n        try { await fh.close(); } catch {}\n    }\n}\n${_stSafetyAndGetBlockV908}\n    if (st.size > 450 * 1024 * 1024) {\n        try { response.setTimeout(0); } catch {}\n        response.setHeader('Content-Type', 'application/json; charset=utf-8');\n        let _stClientClosed = false;\n        const _stRsBig = fs.createReadStream(chatFilePath, { encoding: 'utf8', highWaterMark: 1024 * 1024 });\n        const _stRlBig = readline.createInterface({\n            input: _stRsBig,\n            crlfDelay: Infinity,\n        });\n        const _stOnResClose = () => {\n            if (!response.writableEnded) {\n                _stClientClosed = true;\n                try { _stRlBig.close(); } catch {}\n                try { _stRsBig.destroy(); } catch {}\n            }\n        };\n        response.once?.('close', _stOnResClose);\n        let first = true;\n        try {\n            await _stStreamWriteChunk(response, '[');\n            for await (const line of _stRlBig) {\n                if (_stClientClosed || response.destroyed) break;\n                const tr = line.trim();\n                if (!tr) continue;\n                await _stStreamWriteChunk(response, (first ? '' : ',') + tr);\n                first = false;\n            }\n        } finally {\n            response.off?.('close', _stOnResClose);\n            try { _stRlBig.close(); } catch {}\n            try { _stRsBig.destroy(); } catch {}\n        }\n        if (!_stClientClosed && !response.destroyed && !response.writableEnded) {\n            await _stStreamWriteChunk(response, ']');\n            response.end();\n        }\n        return;\n    }\n    const _cachedChatBuf = getChatJsonBufCached(chatFilePath);\n${_stReadIoStrictGuardV909}\n    return _stSendChatJsonBufFast(request, response, _cachedChatBuf);\n}\n\n`;

            if (!out.includes("import zlib from 'node:zlib';") && !out.includes("import zlib from 'zlib';")) {
                const fsImp = "import fs from 'node:fs';";
                if (out.includes(fsImp)) out = out.replace(fsImp, `${fsImp}\nimport zlib from 'node:zlib';`);
                else out = `import zlib from 'node:zlib';\n${out}`;
            }

            if (!out.includes("from 'node:readline'") && !out.includes('from "node:readline"')) {
                const fsImp = "import fs from 'node:fs';";
                if (out.includes(fsImp)) out = out.replace(fsImp, `${fsImp}\nimport readline from 'node:readline';`);
                else out = `import readline from 'node:readline';\n${out}`;
            }

            if (hasRamCaches && (!hasLiveBus || !hasZstdTier || !hasChatBufV6 || !out.includes('_stJsonlFileToJsonArray') || !out.includes('_stScanLargeChatFile') || !out.includes('_stStreamChatGetResponse') || !out.includes('_stCompactChatArrayInPlace') || !out.includes('_stBackupLargeChatAsync') || !out.includes('_stNdjsonStripStream') || !out.includes('_stWriteChatAtomic'))) {
                const startIdx = out.indexOf('const chatInfoRamCache = new Map();');
                const endIdx = out.indexOf('export async function getChatInfo(', startIdx);
                if (startIdx >= 0 && endIdx > startIdx) {
                    out = out.slice(0, startIdx) + liveChatCacheDecls + out.slice(endIdx);
                    didChange = true;
                }
            } else if (hasRamCaches && !out.includes('_stSaveSafetyShieldV908')) {
                // Surgical upgrade preserving stSqliteStore + Wave 9.3 (_v9Prewarm / LAN Zstd _stSendChatJsonBufFast)
                const qIdx = out.indexOf('const _stChatWriteQueues = new Map();');
                const sendIdx = out.indexOf('function _stSendChatJsonBufFast(', qIdx);
                const sendAsyncIdx = out.indexOf('async function _stSendChatJsonBufFast(', qIdx);
                const wEndIdx = sendIdx >= 0 && (sendAsyncIdx < 0 || sendIdx < sendAsyncIdx) ? sendIdx : sendAsyncIdx;
                if (qIdx >= 0 && wEndIdx > qIdx) {
                    out = out.slice(0, qIdx) + _stWriteAtomicBlockV908 + '\n' + out.slice(wEndIdx);
                    didChange = true;
                }
                const sIdx = out.indexOf('function _stStripMqznOnMsg(');
                const tailIdx = out.indexOf('    if (st.size > 450 * 1024 * 1024) {', sIdx);
                if (sIdx >= 0 && tailIdx > sIdx) {
                    out = out.slice(0, sIdx) + _stSafetyAndGetBlockV908 + '\n' + out.slice(tailIdx);
                    didChange = true;
                }
            }
            if (hasRamCaches && !out.includes('_stReadIoStrictV909')) {
                const bufStart = out.indexOf('function _stJsonlBufToJsonArrayBuf(');
                const bufEnd = out.indexOf('function _stJsonlFileToJsonArray(', bufStart);
                if (bufStart >= 0 && bufEnd > bufStart) {
                    out = out.slice(0, bufStart) + _stJsonlBufHelpersV909 + '\n' + out.slice(bufEnd);
                    didChange = true;
                }
                const gStart = out.indexOf('// [ST-LagFix v6.0.0] _stChatBufSendV6');
                const gFallbackStart = gStart >= 0 ? gStart : out.indexOf('function getChatJsonBufCached(');
                const gEnd = out.indexOf('function getChatJsonArrayCached(', gFallbackStart);
                if (gFallbackStart >= 0 && gEnd > gFallbackStart) {
                    out = out.slice(0, gFallbackStart) + _stGetChatBufCachedV909 + '\n' + out.slice(gEnd);
                    didChange = true;
                }
                const cachedCallAnchor = '    const _cachedChatBuf = getChatJsonBufCached(chatFilePath);\n';
                if (out.includes(cachedCallAnchor) && !out.includes('Non-empty chat produced empty buffer')) {
                    out = out.replace(cachedCallAnchor, () => cachedCallAnchor + _stReadIoStrictGuardV909 + '\n');
                    didChange = true;
                }
            }
            const oldUncaughtQueueCleanup = "    next.finally(() => {\n        if (_stChatWriteQueues.get(filePath) === next) _stChatWriteQueues.delete(filePath);\n    });";
            if (out.includes(oldUncaughtQueueCleanup)) {
                out = out.replace(oldUncaughtQueueCleanup, () => "    next.finally(() => {\n        if (_stChatWriteQueues.get(filePath) === next) _stChatWriteQueues.delete(filePath);\n    }).catch(() => {});");
                didChange = true;
            }
            if (hasRamCaches && (!out.includes('_stWinSafeRenameV112') || !out.includes('async function _stRenameFileWindowsSafe(') || !out.includes('async function _stWriteChatAtomicDirect('))) {
                const wrIdx = out.indexOf('async function _stRenameFileWindowsSafe(');
                const wrStart = wrIdx >= 0 ? out.lastIndexOf('// [ST-LagFix', wrIdx) : out.indexOf('function _stWriteChatAtomic(filePath, jsonlData) {');
                const safeWrStart = wrStart >= 0 ? wrStart : (wrIdx >= 0 ? wrIdx : out.indexOf('function _stWriteChatAtomic(filePath, jsonlData) {'));
                const sendIdx = out.indexOf('function _stSendChatJsonBufFast(', safeWrStart);
                const sendAsyncIdx = out.indexOf('async function _stSendChatJsonBufFast(', safeWrStart);
                const wrEndIdx = sendIdx >= 0 && (sendAsyncIdx < 0 || sendIdx < sendAsyncIdx) ? sendIdx : sendAsyncIdx;
                if (safeWrStart >= 0 && wrEndIdx > safeWrStart) {
                    out = out.slice(0, safeWrStart) + _stWinSafeRenameHelperV112 + '\n' + out.slice(wrEndIdx);
                    didChange = true;
                }
            }
            if (hasRamCaches && !out.includes('function _stTryHealMissingIntegritySlug(') && out.includes('function _stInspectDiskChatHead(')) {
                const iIdx = out.indexOf('function _stInspectDiskChatHead(');
                const bIdx = out.indexOf('const _stLargeBackupLastAt = new Map();', iIdx);
                const newHeadAndGuard = _stSafetyAndGetBlockV908.slice(
                    _stSafetyAndGetBlockV908.indexOf('function _stInspectDiskChatHead('),
                    _stSafetyAndGetBlockV908.indexOf('const _stLargeBackupLastAt = new Map();'),
                );
                if (iIdx >= 0 && bIdx > iIdx && newHeadAndGuard) {
                    out = out.slice(0, iIdx) + newHeadAndGuard + out.slice(bIdx);
                    didChange = true;
                }
            }
            if (hasRamCaches && out.includes('async function _stStreamChatGetResponse(request, response, chatFilePath) {') && !out.includes('const _pendingWrite = _stChatWriteQueues.get(chatFilePath);')) {
                const getRespHdr = 'async function _stStreamChatGetResponse(request, response, chatFilePath) {';
                out = out.replace(
                    getRespHdr,
                    () => [
                        getRespHdr,
                        '    // [ST-LagFix v11.3.1] _stIntegrityRaceFixV1131: wait for any in-flight write on this file before reading',
                        '    const _pendingWrite = _stChatWriteQueues.get(chatFilePath);',
                        '    if (_pendingWrite) {',
                        '        await _pendingWrite.catch(() => {});',
                        '    }',
                    ].join('\n'),
                );
                didChange = true;
            }
            const _stOldBigStreamBlock = [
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
            const _stNewBigStreamBlock = [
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
                "            response.off?.('close', _stOnResClose);",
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
            if (out.includes(_stOldBigStreamBlock) && !out.includes('_stOnResClose')) {
                out = out.replace(_stOldBigStreamBlock, () => _stNewBigStreamBlock);
                didChange = true;
            }

            // Part B: Auto-scaled Node.js/Bun RAM Caches for Chat Info Metadata + Pre-Serialized Hot Chat JSON (/api/chats/get)
            if (!hasRamCaches) {
                if (!out.includes("import os from 'node:os';") && !out.includes("import os from 'os';")) {
                    const fsImp = "import fs from 'node:fs';";
                    if (out.includes(fsImp)) out = out.replace(fsImp, `${fsImp}\nimport os from 'node:os';`);
                    else out = `import os from 'node:os';\n${out}`;
                }

                const getInfoFnAnchor = 'export async function getChatInfo(';
                if (out.includes(getInfoFnAnchor)) {
                    out = out.replace(getInfoFnAnchor, liveChatCacheDecls + getInfoFnAnchor);
                    didChange = true;
                }

                // Wire chatInfoRamCache inside v19 or v16-18 !hasMatcher fast path
                const fastStart = `    if (!hasMatcher) {\n        let buf;`;
                const fastStartCached = `    if (!hasMatcher) {\n        const _ciKey = pathToFile + '|' + (withMetadata ? 1 : 0);\n        const _ciHit = chatInfoRamCache.get(_ciKey);\n        if (_ciHit && _ciHit.mtimeMs === stats.mtimeMs && _ciHit.size === stats.size) {\n            chatInfoRamCache.delete(_ciKey);\n            chatInfoRamCache.set(_ciKey, _ciHit);\n            return { ..._ciHit.base, ...additionalData };\n        }\n        let buf;`;
                const fastReturnOk = `                chatData.match = true;\n                return chatData;\n            } else {\n                console.warn('Found an invalid or corrupted last line in a chat file:', pathToFile);`;
                const fastReturnOkCached = `                chatData.match = true;\n                if (chatInfoRamCache.size >= CHAT_INFO_CACHE_MAX) chatInfoRamCache.delete(chatInfoRamCache.keys().next().value);\n                const _ciBase = { match: true, file_id: chatData.file_id, file_name: chatData.file_name, file_size: chatData.file_size, chat_items: chatData.chat_items, ...(chatData.is_empty !== undefined ? { is_empty: chatData.is_empty } : {}), mes: chatData.mes, last_mes: chatData.last_mes, ...(chatData.chat_metadata ? { chat_metadata: chatData.chat_metadata } : {}) };\n                chatInfoRamCache.set(_ciKey, { mtimeMs: stats.mtimeMs, size: stats.size, base: _ciBase });\n                return chatData;\n            } else {\n                console.warn('Found an invalid or corrupted last line in a chat file:', pathToFile);`;
                const fastStartV16 = `        if (!hasMatcher) {\n            let buf;`;
                const fastStartV16Cached = `        if (!hasMatcher) {\n            const _ciKey = pathToFile + '|' + (withMetadata ? 1 : 0);\n            const _ciHit = chatInfoRamCache.get(_ciKey);\n            if (_ciHit && _ciHit.mtimeMs === stats.mtimeMs && _ciHit.size === stats.size) {\n                chatInfoRamCache.delete(_ciKey);\n                chatInfoRamCache.set(_ciKey, _ciHit);\n                res({ ..._ciHit.base, ...additionalData });\n                return;\n            }\n            let buf;`;
                const fastReturnOkV16 = `                    chatData.match = true;\n                    res(chatData);\n                    return;\n                } else {\n                    console.warn('Found an invalid or corrupted last line in a chat file:', pathToFile);`;
                const fastReturnOkV16Cached = `                    chatData.match = true;\n                    if (chatInfoRamCache.size >= CHAT_INFO_CACHE_MAX) chatInfoRamCache.delete(chatInfoRamCache.keys().next().value);\n                    const _ciBase = { match: true, file_id: chatData.file_id, file_name: chatData.file_name, file_size: chatData.file_size, chat_items: chatData.chat_items, mes: chatData.mes, last_mes: chatData.last_mes, ...(chatData.chat_metadata ? { chat_metadata: chatData.chat_metadata } : {}) };\n                    chatInfoRamCache.set(_ciKey, { mtimeMs: stats.mtimeMs, size: stats.size, base: _ciBase });\n                    res(chatData);\n                    return;\n                } else {\n                    console.warn('Found an invalid or corrupted last line in a chat file:', pathToFile);`;
                if (out.includes(fastStart) && out.includes(fastReturnOk)) {
                    out = out.replace(fastStart, fastStartCached);
                    out = out.replace(fastReturnOk, fastReturnOkCached);
                    didChange = true;
                } else if (out.includes(fastStartV16) && out.includes(fastReturnOkV16)) {
                    out = out.replace(fastStartV16, () => fastStartV16Cached);
                    out = out.replace(fastReturnOkV16, () => fastReturnOkV16Cached);
                    didChange = true;
                }

                // Wire hotChatJsonCache in POST /api/chats/get & invalidate on /save, /rename, /delete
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

            // Part C (v4.8.0 / v5.2.0): Streaming chunked getChatInfo (>8MB), streaming /get (>128MB NDJSON / >450MB JSON),
            // Live auto-rolling compaction (_stCompactChatArrayInPlace), async backups & atomic writes (_stWriteChatAtomic)
            if (!out.includes('await _stScanLargeChatFile(pathToFile')) {
                const readBufBlock = `        let buf;\n        try {\n            buf = await fs.promises.readFile(pathToFile);\n        } catch (error) {\n            if (error.code === 'ENOENT') {\n                return chatVanished();\n            }\n            throw error;\n        }\n        let end = buf.length;\n        while (end > 0 && (buf[end - 1] === 0x0A || buf[end - 1] === 0x0D)) {\n            end--;\n        }\n        if (end === 0) {\n            return chatVanished();\n        }\n        let itemCounter = 1;\n        let firstNl = -1;\n        let lastNl = -1;\n        let pos = 0;\n        while ((pos = buf.indexOf(0x0A, pos)) !== -1 && pos < end) {\n            if (firstNl === -1) firstNl = pos;\n            lastNl = pos;\n            itemCounter++;\n            pos++;\n        }\n        if (withMetadata) {\n            let firstEnd = firstNl === -1 ? end : firstNl;\n            if (firstEnd > 0 && buf[firstEnd - 1] === 0x0D) firstEnd--;\n            const firstLine = buf.toString('utf8', 0, firstEnd);\n            const jsonData = tryParse(firstLine);\n            if (jsonData && _.isObjectLike(jsonData.chat_metadata)) {\n                chatData.chat_metadata = jsonData.chat_metadata;\n            }\n        }\n        const lastStart = lastNl === -1 ? 0 : lastNl + 1;\n        const lastLine = buf.toString('utf8', lastStart, end);`;
                const readChunkedBlock = `        let firstLine = '';\n        let lastLine = '';\n        let itemCounter = 1;\n        if (stats.size > 8 * 1024 * 1024) {\n            const _big = await _stScanLargeChatFile(pathToFile, stats.size, withMetadata);\n            if (!_big) {\n                return chatVanished();\n            }\n            itemCounter = _big.itemCounter;\n            firstLine = _big.firstLine;\n            lastLine = _big.lastLine;\n        } else {\n            let buf;\n            try {\n                buf = await fs.promises.readFile(pathToFile);\n            } catch (error) {\n                if (error.code === 'ENOENT') {\n                    return chatVanished();\n                }\n                throw error;\n            }\n            let end = buf.length;\n            while (end > 0 && (buf[end - 1] === 0x0A || buf[end - 1] === 0x0D)) {\n                end--;\n            }\n            if (end === 0) {\n                return chatVanished();\n            }\n            let firstNl = -1;\n            let lastNl = -1;\n            let pos = 0;\n            while ((pos = buf.indexOf(0x0A, pos)) !== -1 && pos < end) {\n                if (firstNl === -1) firstNl = pos;\n                lastNl = pos;\n                itemCounter++;\n                pos++;\n            }\n            if (withMetadata) {\n                let firstEnd = firstNl === -1 ? end : firstNl;\n                if (firstEnd > 0 && buf[firstEnd - 1] === 0x0D) firstEnd--;\n                firstLine = buf.toString('utf8', 0, firstEnd);\n            }\n            const lastStart = lastNl === -1 ? 0 : lastNl + 1;\n            lastLine = buf.toString('utf8', lastStart, end);\n        }\n        if (withMetadata && firstLine) {\n            const jsonData = tryParse(firstLine);\n            if (jsonData && _.isObjectLike(jsonData.chat_metadata)) {\n                chatData.chat_metadata = jsonData.chat_metadata;\n            }\n        }`;
                const readBufBlockV16 = `            let buf;\n            try {\n                buf = await fs.promises.readFile(pathToFile);\n            } catch (error) {\n                if (error.code === 'ENOENT') {\n                    res({});\n                    return;\n                }\n                throw error;\n            }\n            let end = buf.length;\n            while (end > 0 && (buf[end - 1] === 0x0A || buf[end - 1] === 0x0D)) {\n                end--;\n            }\n            if (end === 0) {\n                res({});\n                return;\n            }\n            let itemCounter = 1;\n            let firstNl = -1;\n            let lastNl = -1;\n            let pos = 0;\n            while ((pos = buf.indexOf(0x0A, pos)) !== -1 && pos < end) {\n                if (firstNl === -1) firstNl = pos;\n                lastNl = pos;\n                itemCounter++;\n                pos++;\n            }\n            if (withMetadata) {\n                let firstEnd = firstNl === -1 ? end : firstNl;\n                if (firstEnd > 0 && buf[firstEnd - 1] === 0x0D) firstEnd--;\n                const firstLine = buf.toString('utf8', 0, firstEnd);\n                const jsonData = tryParse(firstLine);\n                if (jsonData && _.isObjectLike(jsonData.chat_metadata)) {\n                    chatData.chat_metadata = jsonData.chat_metadata;\n                }\n            }\n            const lastStart = lastNl === -1 ? 0 : lastNl + 1;\n            const lastLine = buf.toString('utf8', lastStart, end);`;
                const readChunkedBlockV16 = `            let firstLine = '';\n            let lastLine = '';\n            let itemCounter = 1;\n            if (stats.size > 8 * 1024 * 1024) {\n                const _big = await _stScanLargeChatFile(pathToFile, stats.size, withMetadata);\n                if (!_big) {\n                    res({});\n                    return;\n                }\n                itemCounter = _big.itemCounter;\n                firstLine = _big.firstLine;\n                lastLine = _big.lastLine;\n            } else {\n                let buf;\n                try {\n                    buf = await fs.promises.readFile(pathToFile);\n                } catch (error) {\n                    if (error.code === 'ENOENT') {\n                        res({});\n                        return;\n                    }\n                    throw error;\n                }\n                let end = buf.length;\n                while (end > 0 && (buf[end - 1] === 0x0A || buf[end - 1] === 0x0D)) {\n                    end--;\n                }\n                if (end === 0) {\n                    res({});\n                    return;\n                }\n                let firstNl = -1;\n                let lastNl = -1;\n                let pos = 0;\n                while ((pos = buf.indexOf(0x0A, pos)) !== -1 && pos < end) {\n                    if (firstNl === -1) firstNl = pos;\n                    lastNl = pos;\n                    itemCounter++;\n                    pos++;\n                }\n                if (withMetadata) {\n                    let firstEnd = firstNl === -1 ? end : firstNl;\n                    if (firstEnd > 0 && buf[firstEnd - 1] === 0x0D) firstEnd--;\n                    firstLine = buf.toString('utf8', 0, firstEnd);\n                }\n                const lastStart = lastNl === -1 ? 0 : lastNl + 1;\n                lastLine = buf.toString('utf8', lastStart, end);\n            }\n            if (withMetadata && firstLine) {\n                const jsonData = tryParse(firstLine);\n                if (jsonData && _.isObjectLike(jsonData.chat_metadata)) {\n                    chatData.chat_metadata = jsonData.chat_metadata;\n                }\n            }`;
                if (out.includes(readBufBlock)) {
                    out = out.replace(readBufBlock, () => readChunkedBlock);
                    didChange = true;
                } else if (out.includes(readBufBlockV16)) {
                    out = out.replace(readBufBlockV16, () => readChunkedBlockV16);
                    didChange = true;
                }
            } else if (out.includes('if (stats.size > 32 * 1024 * 1024) {')) {
                out = out.replace('if (stats.size > 32 * 1024 * 1024) {', 'if (stats.size > 8 * 1024 * 1024) {');
                didChange = true;
            }

            if (out.includes("router.post('/get', validateAvatarUrlMiddleware, function (request, response) {")) {
                out = out.replace(
                    "router.post('/get', validateAvatarUrlMiddleware, function (request, response) {",
                    "router.post('/get', validateAvatarUrlMiddleware, async function (request, response) {",
                );
                didChange = true;
            }
            const getCachedBlock = `        const _cachedChatJson = getChatJsonArrayCached(chatFilePath);\n        response.setHeader('Content-Type', 'application/json; charset=utf-8');\n        return response.send(_cachedChatJson);`;
            const getStockBlock = `        return response.send(getChatData(chatFilePath));`;
            if (out.includes(getCachedBlock)) {
                out = out.replace(getCachedBlock, () => '        return await _stStreamChatGetResponse(request, response, chatFilePath);');
                didChange = true;
            } else if (out.includes(getStockBlock)) {
                out = out.replace(getStockBlock, () => '        return await _stStreamChatGetResponse(request, response, chatFilePath);');
                didChange = true;
            }

            // Upgrade trySaveChat with full live compaction + non-blocking async huge backups
            const oldAntiCloneBlock = `    // [ST-LagFix v4.7.0] _stStripMsgMqznClones: strip accidental MVU clones on message slots (keeps Line 0 chat_metadata.variables intact for Minh Nguyet Thu Thanh!)\n    if (Array.isArray(chatData)) {\n        for (let _i = 1; _i < chatData.length; _i++) {\n            const _vars = chatData[_i]?.variables;\n            if (Array.isArray(_vars)) {\n                for (let _j = 0; _j < _vars.length; _j++) {\n                    if (_vars[_j] && typeof _vars[_j] === 'object' && 'mqzn_chat_data' in _vars[_j]) {\n                        delete _vars[_j].mqzn_chat_data;\n                    }\n                }\n            }\n        }\n    }\n    const jsonlData = chatData?.map(m => JSON.stringify(m)).join('\\n');`;
            const compactCallLine = `    // [ST-LagFix v4.8.0] Live rolling compaction + anti-clone guard (keeps 100% story, multi-swipes, Msg #0, Line 0 TMN & newest 30 turns!)\n    _stCompactChatArrayInPlace(chatData, 30);\n    const jsonlData = chatData?.map(m => JSON.stringify(m)).join('\\n');`;
            if (!out.includes('_stCompactChatArrayInPlace(chatData, 30);')) {
                if (out.includes(oldAntiCloneBlock)) {
                    out = out.replace(oldAntiCloneBlock, () => compactCallLine);
                    didChange = true;
                } else {
                    const trySaveAnchor = `    const jsonlData = chatData?.map(m => JSON.stringify(m)).join('\\n');`;
                    if (out.includes(trySaveAnchor)) {
                        out = out.replace(trySaveAnchor, () => compactCallLine);
                        didChange = true;
                    }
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
            const syncBkAnchorV16 = '    getBackupFunction(handle)(backupDirectory, cardName, jsonlData);';
            if (out.includes(syncBkAnchor) && !out.includes('_stBackupLargeChatAsync(backupDirectory, cardName, filePath')) {
                out = out.replace(
                    syncBkAnchor,
                    () => `    if (jsonlData && jsonlData.length > 48 * 1024 * 1024) {\n        _stBackupLargeChatAsync(backupDirectory, cardName, filePath, 30000);\n    } else {\n        getBackupFunction(handle, cardName)(backupDirectory, cardName, jsonlData);\n    }`,
                );
                didChange = true;
            } else if (out.includes(syncBkAnchorV16) && !out.includes('_stBackupLargeChatAsync(backupDirectory, cardName, filePath')) {
                out = out.replace(
                    syncBkAnchorV16,
                    () => `    if (jsonlData && jsonlData.length > 48 * 1024 * 1024) {\n        _stBackupLargeChatAsync(backupDirectory, cardName, filePath, 30000);\n    } else {\n        getBackupFunction(handle)(backupDirectory, cardName, jsonlData);\n    }`,
                );
                didChange = true;
            } else if (out.includes('    if (jsonlData && jsonlData.length > 24 * 1024 * 1024) {\n        _stBackupLargeChatAsync(backupDirectory, cardName, filePath, 180000);')) {
                out = out.replace(
                    '    if (jsonlData && jsonlData.length > 24 * 1024 * 1024) {\n        _stBackupLargeChatAsync(backupDirectory, cardName, filePath, 180000);',
                    '    if (jsonlData && jsonlData.length > 48 * 1024 * 1024) {\n        _stBackupLargeChatAsync(backupDirectory, cardName, filePath, 30000);',
                );
                didChange = true;
            }

            // Fix missing-integrity bypass, destructive overwrite block, & concurrent save integrity race in trySaveChat (v11.3.1 / v11.5.1 ST 1.20.0 compat)
            const integrityOldBypass = '    if (chatIntegritySlug && !await checkChatIntegrity(filePath, chatIntegritySlug)) {';
            const integrityFixedCheck = '    if (doIntegrityCheck && !await _stCheckChatIntegritySafe(filePath, chatIntegritySlug)) {';
            if (out.includes(integrityOldBypass)) {
                out = out.replace(integrityOldBypass, integrityFixedCheck);
                didChange = true;
            }
            if (!out.includes('await _stWriteChatAtomicDirect(filePath, _stFinalJsonl);')) {
                const trySaveCriticalRe = /    (?:const|let) chatIntegritySlug = doIntegrityCheck \? chatData\?\.\[0\]\?\.chat_metadata\?\.integrity : undefined;[\s\S]{0,2800}?    await _stWriteChatAtomic\(filePath, jsonlData\);/;
                const hasNewChatParam = /export async function trySaveChat\([^)]*isNewChat/.test(out);
                const trySaveSerializedV1131 = [
                    '    let chatIntegritySlug = doIntegrityCheck ? chatData?.[0]?.chat_metadata?.integrity : undefined;',
                    '    let _stFinalJsonl = typeof jsonlData === \'string\' ? jsonlData : \'\';',
                    '    // [ST-LagFix v11.3.1 / v11.5.1] _stIntegrityRaceFixV1131: serialize _stCheckChatIntegritySafe + isNewChat + pre-overwrite snapshot + destructiveGuard + atomic write per filePath',
                    '    await _stEnqueueChatFileOp(filePath, async () => {',
                    '        if (doIntegrityCheck && !chatIntegritySlug && Array.isArray(chatData) && chatData.length >= 2) {',
                    '            const _healed = _stTryHealMissingIntegritySlug(filePath, chatData[0], chatData.length, chatData[1]);',
                    '            if (_healed) {',
                    '                chatIntegritySlug = _healed;',
                    '                _stFinalJsonl = chatData.map(m => JSON.stringify(m)).join(\'\\n\');',
                    '            }',
                    '        }',
                    '        if (doIntegrityCheck && !await _stCheckChatIntegritySafe(filePath, chatIntegritySlug)) {',
                    '            _stLogIntegrityReject(\'trySaveChat\', filePath, chatIntegritySlug, chatData?.[0], Array.isArray(chatData) ? chatData.length : 0, Buffer.byteLength(_stFinalJsonl, \'utf8\'));',
                    '            throw new IntegrityMismatchError(`Chat integrity check failed for "${filePath}". The expected integrity slug was "${chatIntegritySlug}".`);',
                    '        }',
                    ...(hasNewChatParam ? [
                        '        // [ST-LagFix v11.5.1] Preserve ST 1.20.0 PR #6330 new_chat guard without reading huge files into RAM',
                        '        if (doIntegrityCheck && isNewChat && _stInspectDiskChatHead(filePath).lineCount > 1) {',
                        '            throw new IntegrityMismatchError(`Chat integrity check failed for "${filePath}". A new chat would replace an existing chat.`);',
                        '        }',
                    ] : []),
                    '        // [ST-LagFix v11.5.1] Preserve ST 1.20.0 PR #5980 synchronous pre-overwrite snapshot (copyFileSync avoids OOM on >48MB chats)',
                    '        if (skipIntegrityCheck && fs.existsSync(filePath)) {',
                    '            try {',
                    '                const _preStat = fs.statSync(filePath);',
                    '                if (_preStat.size > 48 * 1024 * 1024) {',
                    '                    const _safePre = typeof getBackupKey === \'function\' ? getBackupKey(cardName) : cardName;',
                    '                    fs.mkdirSync(backupDirectory, { recursive: true });',
                    '                    fs.copyFileSync(filePath, path.join(backupDirectory, \'chat_pre_overwrite_\' + _safePre + \'_\' + generateTimestamp() + \'.jsonl\'));',
                    '                } else if (_preStat.size > 0 && typeof backupChat === \'function\') {',
                    '                    const _prevContent = tryReadFileSync(filePath);',
                    '                    if (_prevContent) backupChat(backupDirectory, cardName, _prevContent, \'chat_pre_overwrite_\');',
                    '                }',
                    '            } catch {}',
                    '        }',
                    '    _stGuardDestructiveChatSave({ filePath, newLines: Array.isArray(chatData) ? chatData.length : 0, newFirstMsg: Array.isArray(chatData) ? chatData[1] : null, newBytes: Buffer.byteLength(_stFinalJsonl, \'utf8\'), force: Boolean(skipIntegrityCheck), backupDirectory, cardName, chatData, jsonlData: _stFinalJsonl, headerObj: chatData?.[0] });',
                    '        await _stWriteChatAtomicDirect(filePath, _stFinalJsonl);',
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
                if (out.includes('_stPrewarmHotChatFromJsonl(filePath, jsonlData);')) {
                    out = out.replace('_stPrewarmHotChatFromJsonl(filePath, jsonlData);', '_stPrewarmHotChatFromJsonl(filePath, _stFinalJsonl);');
                    didChange = true;
                }
                const oldVaultLine = "stSqliteStore.saveVaultSnapshotAsync(filePath, typeof getBackupKey === 'function' ? getBackupKey(cardName) : cardName, jsonlData,";
                if (out.includes(oldVaultLine)) {
                    out = out.replace(oldVaultLine, "stSqliteStore.saveVaultSnapshotAsync(filePath, typeof getBackupKey === 'function' ? getBackupKey(cardName) : cardName, _stFinalJsonl,");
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

            // Part C2 (v5.2.0 / v10.9.5): Atomic chat backups, flush on SIGINT/SIGTERM/exit, instant rename, O(M) linear search
            const _stSignalExitBlockV1095 = [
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
            if (!out.includes('let _stProcessExiting = false;')) {
                const exitHookAnchor = `process.on('exit', () => {\n    for (const func of backupFunctions.values()) {\n        func.flush();\n    }\n});`;
                if (out.includes(exitHookAnchor)) {
                    out = out.replace(exitHookAnchor, () => _stSignalExitBlockV1095);
                    didChange = true;
                }
                const oldBackupWrite = `        tryWriteFileSync(backupFile, data);\n        removeOldBackups(directory, \`\${backupPrefix}\${name}_\`);\n        if (isNaN(maxTotalChatBackups) || maxTotalChatBackups < 0) {\n            return;\n        }\n        removeOldBackups(directory, backupPrefix, maxTotalChatBackups);`;
                const newBackupWrite = `        // [ST-LagFix v10.9.5] _stAtomicBackupV1095\n        if (_stProcessExiting) {\n            tryWriteFileSync(backupFile, data);\n            removeOldBackups(directory, \`\${backupPrefix}\${name}_\`);\n            if (!isNaN(maxTotalChatBackups) && maxTotalChatBackups >= 0) {\n                removeOldBackups(directory, backupPrefix, maxTotalChatBackups);\n            }\n        } else {\n            const tmpBk = \`\${backupFile}.sttmp.\${process.pid}.\${Date.now()}.\${Math.random().toString(36).slice(2, 7)}\`;\n            fs.promises.mkdir(directory, { recursive: true })\n                .then(() => fs.promises.writeFile(tmpBk, data, 'utf8'))\n                .then(() => fs.promises.rename(tmpBk, backupFile))\n                .then(() => {\n                    try { removeOldBackups(directory, \`\${backupPrefix}\${name}_\`); } catch {}\n                    if (!isNaN(maxTotalChatBackups) && maxTotalChatBackups >= 0) {\n                        try { removeOldBackups(directory, backupPrefix, maxTotalChatBackups); } catch {}\n                    }\n                })\n                .catch((bkErr) => {\n                    try { if (fs.existsSync(tmpBk)) fs.unlinkSync(tmpBk); } catch {}\n                    console.error(\`Could not backup chat for \${name}\`, bkErr);\n                });\n        }`;
                if (out.includes(oldBackupWrite)) {
                    out = out.replace(oldBackupWrite, () => newBackupWrite);
                    didChange = true;
                }
            }

            // v10.9.5 Idempotent upgrade for existing chats.js installs -> atomic .tmp->rename backups & SIGINT/SIGTERM flush
            if (!out.includes("process.prependListener('SIGINT', _stFlushAllChatBackupsSync)")) {
                const legacyExitRe = /let _stProcessExiting = false;\r?\nprocess\.on\('exit', \(\) => \{\r?\n    _stProcessExiting = true;\r?\n    for \(const func of backupFunctions\.values\(\)\) \{\r?\n        func\.flush\(\);\r?\n    \}(?:\r?\n    if \(typeof _stFlushLargeChatBackupsSync === 'function'\) _stFlushLargeChatBackupsSync\(\);)?\r?\n\}\);/;
                if (legacyExitRe.test(out)) {
                    out = out.replace(legacyExitRe, () => _stSignalExitBlockV1095);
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
                // Parallel bounded search worker pool (works on both vanilla & FTS5-patched /search)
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

            // Part D (v4.7.1 / v12.3.0): Streaming binary upload POST /api/chats/st-import-large (bypasses bodyParser 500MB, multer 500MB & V8 readFileSync 512MiB)
            const _stImpStreamHelpers = [
                "function _stImpWriteChunk(ws, chunk) {",
                "    if (ws.write(chunk)) return Promise.resolve();",
                "    return new Promise((resolve, reject) => {",
                "        const onDrain = () => { cleanup(); resolve(); };",
                "        const onErr = (err) => { cleanup(); reject(err); };",
                "        const cleanup = () => { ws.off('drain', onDrain); ws.off('error', onErr); };",
                "        ws.once('drain', onDrain);",
                "        ws.once('error', onErr);",
                "    });",
                "}",
                "async function _stImpCloseReadStream(rl, rs) {",
                "    try { rl?.close(); } catch {}",
                "    if (!rs || rs.closed) return;",
                "    await new Promise((resolve) => {",
                "        let done = false;",
                "        const finish = () => {",
                "            if (done) return;",
                "            done = true;",
                "            clearTimeout(timer);",
                "            rs.off?.('close', finish);",
                "            rs.off?.('error', finish);",
                "            resolve();",
                "        };",
                "        const timer = setTimeout(finish, 2000);",
                "        timer.unref?.();",
                "        rs.once('close', finish);",
                "        rs.once('error', finish);",
                "        try { rs.destroy(); } catch { finish(); }",
                "    });",
                "}",
                "async function _stImpCloseWriteStream(ws) {",
                "    if (!ws) return;",
                "    if (!ws.writableEnded) {",
                "        await new Promise((resolve, reject) => {",
                "            const onErr = (err) => { ws.off?.('finish', onFinish); reject(err); };",
                "            const onFinish = () => { ws.off?.('error', onErr); resolve(); };",
                "            ws.once('error', onErr);",
                "            ws.once('finish', onFinish);",
                "            ws.end();",
                "        });",
                "    }",
                "    if (!ws.closed) {",
                "        await new Promise((resolve) => {",
                "            const done = () => { clearTimeout(timer); resolve(); };",
                "            const timer = setTimeout(done, 2000);",
                "            timer.unref?.();",
                "            ws.once('close', done);",
                "        });",
                "    }",
                "}",
            ].join('\n');
            const _stImpRouteCode = [
                "// _stImportLargeHardenedV123",
                "router.post('/st-import-large', async function (request, response) {",
                "    const startMs = Date.now();",
                "    try { request.setTimeout(0); } catch {}",
                "    try { response.setTimeout(0); } catch {}",
                "    const maxImportBytes = Math.max(64 * 1024 * 1024, Number(process.env.ST_MAX_LARGE_IMPORT_BYTES) || (4 * 1024 * 1024 * 1024));",
                "    const declaredLen = Number(request.headers?.['content-length']);",
                "    if (Number.isFinite(declaredLen) && declaredLen > maxImportBytes) {",
                "        return response.status(413).json({ ok: false, error: 'File vượt quá giới hạn dung lượng nhập (' + Math.round(maxImportBytes / (1024 * 1024)) + ' MB).' });",
                "    }",
                "    const rawAvatar = String(request.query.avatar_url || '').trim();",
                "    if (!rawAvatar || rawAvatar.includes('..') || rawAvatar.includes('/') || rawAvatar.includes('\\\\') || path.basename(rawAvatar) !== rawAvatar) {",
                "        return response.status(400).json({ ok: false, error: 'Thiếu hoặc sai avatar_url nhân vật.' });",
                "    }",
                "    const avatarFolder = sanitize(rawAvatar.replace(/\\.png$/i, ''));",
                "    if (!avatarFolder) {",
                "        return response.status(400).json({ ok: false, error: 'Tên thư mục nhân vật không hợp lệ.' });",
                "    }",
                "    const directoryPath = path.join(request.user.directories.chats, avatarFolder);",
                "    if (!isPathUnderParent(request.user.directories.chats, directoryPath)) {",
                "        return response.status(400).json({ ok: false, error: 'Đường dẫn thư mục chat không hợp lệ.' });",
                "    }",
                "    fs.mkdirSync(directoryPath, { recursive: true });",
                "    const rawFileName = String(request.query.file_name || '').trim();",
                "    const mode = request.query.mode === 'raw' ? 'raw' : 'smart';",
                "    const keepLine0Tmn = request.query.keep_tmn !== '0';",
                "    const keepRecent = Math.max(5, Math.min(100, Number(request.query.keep_recent) || 20));",
                "    let tmpUpload = path.join(directoryPath, '_st_imp_' + process.pid + '_' + Date.now() + '.jsonl.tmp');",
                "    let tmpOut = '';",
                "    try {",
                "        let receivedBytes = 0;",
                "        await new Promise((resolve, reject) => {",
                "            const uploadWs = fs.createWriteStream(tmpUpload, { highWaterMark: 1024 * 1024 });",
                "            let settled = false;",
                "            const done = (err) => {",
                "                if (settled) return;",
                "                settled = true;",
                "                if (err) {",
                "                    try { request.unpipe?.(uploadWs); } catch {}",
                "                    try { request.resume?.(); } catch {}",
                "                    try { uploadWs.destroy(); } catch {}",
                "                    reject(err);",
                "                } else {",
                "                    resolve();",
                "                }",
                "            };",
                "            request.on('data', (chunk) => {",
                "                receivedBytes += chunk.length;",
                "                if (receivedBytes > maxImportBytes) {",
                "                    const err = new Error('File vượt quá giới hạn dung lượng nhập (' + Math.round(maxImportBytes / (1024 * 1024)) + ' MB).');",
                "                    err.statusCode = 413;",
                "                    done(err);",
                "                }",
                "            });",
                "            request.on('aborted', () => done(new Error('Quá trình truyền file bị ngắt giữa chừng.')));",
                "            request.on('error', done);",
                "            uploadWs.on('error', done);",
                "            uploadWs.on('close', () => { if (!settled) done(null); });",
                "            uploadWs.on('finish', () => { if (uploadWs.closed) done(null); });",
                "            request.pipe(uploadWs);",
                "        });",
                "        if (receivedBytes === 0) {",
                "            return response.status(400).json({ ok: false, error: 'File trống hoặc quá trình tải lên bị gián đoạn.' });",
                "        }",
                "        let totalLines = 0;",
                "        const referencedCellUids = new Set();",
                "        const recentUidRing = [];",
                "        const rs1 = fs.createReadStream(tmpUpload, { encoding: 'utf8', highWaterMark: 1024 * 1024 });",
                "        const rl1 = readline.createInterface({",
                "            input: rs1,",
                "            crlfDelay: Infinity,",
                "        });",
                "        try {",
                "            for await (const line of rl1) {",
                "                if (!line.trim()) continue;",
                "                let obj;",
                "                try {",
                "                    obj = JSON.parse(line);",
                "                } catch (err) {",
                "                    return response.status(400).json({ ok: false, error: 'Lỗi đọc JSON ở dòng ' + (totalLines + 1) + ': ' + err.message });",
                "                }",
                "                if (totalLines === 0) {",
                "                    if (!obj || (obj.user_name === undefined && obj.name === undefined && obj.chat_metadata === undefined)) {",
                "                        return response.status(400).json({ ok: false, error: 'File không đúng định dạng chat .jsonl của SillyTavern.' });",
                "                    }",
                "                    if (Array.isArray(obj?.chat_metadata?.sheets)) {",
                "                        for (const sh of obj.chat_metadata.sheets) {",
                "                            _stImpCollectGrid(sh?.hashSheet, referencedCellUids);",
                "                        }",
                "                    }",
                "                } else {",
                "                    const uidSet = new Set();",
                "                    _stImpCollectHashSheets(obj?.hash_sheets, uidSet);",
                "                    recentUidRing.push(uidSet);",
                "                    if (recentUidRing.length > keepRecent) recentUidRing.shift();",
                "                }",
                "                totalLines++;",
                "            }",
                "        } finally {",
                "            await _stImpCloseReadStream(rl1, rs1);",
                "        }",
                "        if (totalLines === 0) {",
                "            return response.status(400).json({ ok: false, error: 'File .jsonl không có dữ liệu chat hợp lệ.' });",
                "        }",
                "        for (const s of recentUidRing) {",
                "            for (const u of s) referencedCellUids.add(u);",
                "        }",
                "        recentUidRing.length = 0;",
                "        const strippedName = rawFileName.replace(/\\.jsonl$/i, '').trim();",
                "        let baseName = sanitize(strippedName) || sanitize(avatarFolder + ' - ' + humanizedDateTime());",
                "        if (!baseName) baseName = 'imported_' + Date.now();",
                "        if (mode === 'smart' && !baseName.endsWith('[DA-TOI-UU]')) {",
                "            baseName += ' [DA-TOI-UU]';",
                "        }",
                "        let destFileName = baseName + '.jsonl';",
                "        let destPath = path.join(directoryPath, destFileName);",
                "        let suffixNum = 2;",
                "        while (fs.existsSync(destPath)) {",
                "            destFileName = baseName + ' (' + suffixNum + ').jsonl';",
                "            destPath = path.join(directoryPath, destFileName);",
                "            suffixNum++;",
                "        }",
                "        let mqznRemovedSlots = 0;",
                "        let deadCellsRemoved = 0;",
                "        if (mode === 'raw') {",
                "            if (typeof _stRenameFileWindowsSafe === 'function') {",
                "                await _stRenameFileWindowsSafe(tmpUpload, destPath);",
                "            } else {",
                "                await fs.promises.rename(tmpUpload, destPath);",
                "            }",
                "            tmpUpload = '';",
                "        } else {",
                "            const recentStart = Math.max(1, totalLines - keepRecent);",
                "            tmpOut = destPath + '.sttmp.' + process.pid + '.' + Date.now();",
                "            const rs2 = fs.createReadStream(tmpUpload, { encoding: 'utf8', highWaterMark: 1024 * 1024 });",
                "            const rl2 = readline.createInterface({",
                "                input: rs2,",
                "                crlfDelay: Infinity,",
                "            });",
                "            const outWs = fs.createWriteStream(tmpOut, { encoding: 'utf8', highWaterMark: 1024 * 1024 });",
                "            let lineIdx = 0;",
                "            try {",
                "                for await (const line of rl2) {",
                "                    if (!line.trim()) continue;",
                "                    const obj = JSON.parse(line);",
                "                    if (lineIdx === 0) {",
                "                        if (!keepLine0Tmn && obj?.chat_metadata?.variables && 'mqzn_chat_data' in obj.chat_metadata.variables) {",
                "                            delete obj.chat_metadata.variables.mqzn_chat_data;",
                "                            mqznRemovedSlots++;",
                "                        }",
                "                        if (Array.isArray(obj?.chat_metadata?.sheets)) {",
                "                            for (const sh of obj.chat_metadata.sheets) {",
                "                                if (!Array.isArray(sh?.cellHistory)) continue;",
                "                                const beforeLen = sh.cellHistory.length;",
                "                                sh.cellHistory = sh.cellHistory.filter((cell) => !cell || typeof cell.uid !== 'string' || referencedCellUids.has(cell.uid));",
                "                                deadCellsRemoved += Math.max(0, beforeLen - sh.cellHistory.length);",
                "                            }",
                "                        }",
                "                    } else {",
                "                        if (Array.isArray(obj.variables)) {",
                "                            for (const sl of obj.variables) {",
                "                                if (sl && typeof sl === 'object' && 'mqzn_chat_data' in sl) {",
                "                                    delete sl.mqzn_chat_data;",
                "                                    mqznRemovedSlots++;",
                "                                }",
                "                            }",
                "                        }",
                "                        if (lineIdx < recentStart) {",
                "                            if (obj.extra && typeof obj.extra === 'object' && 'reasoning_signature' in obj.extra) {",
                "                                delete obj.extra.reasoning_signature;",
                "                            }",
                "                            if (Array.isArray(obj.swipe_info)) {",
                "                                for (const si of obj.swipe_info) {",
                "                                    if (si?.extra && typeof si.extra === 'object' && 'reasoning_signature' in si.extra) {",
                "                                        delete si.extra.reasoning_signature;",
                "                                    }",
                "                                }",
                "                            }",
                "                            if ('hash_sheets' in obj) delete obj.hash_sheets;",
                "                            if ('tableEditMatches' in obj) delete obj.tableEditMatches;",
                "                            if (lineIdx > 1 && 'variables' in obj) delete obj.variables;",
                "                            if ('swipes' in obj) delete obj.swipes;",
                "                            if ('swipe_id' in obj) delete obj.swipe_id;",
                "                            if ('swipe_info' in obj) delete obj.swipe_info;",
                "                        }",
                "                    }",
                "                    await _stImpWriteChunk(outWs, (lineIdx === 0 ? '' : '\\n') + JSON.stringify(obj));",
                "                    lineIdx++;",
                "                }",
                "                await _stImpCloseReadStream(rl2, rs2);",
                "                await _stImpCloseWriteStream(outWs);",
                "            } finally {",
                "                await _stImpCloseReadStream(rl2, rs2);",
                "                if (!outWs.closed) { try { outWs.destroy(); } catch {} }",
                "            }",
                "            if (typeof _stRenameFileWindowsSafe === 'function') {",
                "                await _stRenameFileWindowsSafe(tmpOut, destPath);",
                "            } else {",
                "                await fs.promises.rename(tmpOut, destPath);",
                "            }",
                "            tmpOut = '';",
                "        }",
                "        invalidateChatRamCaches(destPath);",
                "        const afterBytes = fs.statSync(destPath).size;",
                "        const mbDiv = 1024 * 1024;",
                "        const beforeMB = +(receivedBytes / mbDiv).toFixed(2);",
                "        const afterMB = +(afterBytes / mbDiv).toFixed(2);",
                "        const savedMB = +((receivedBytes - afterBytes) / mbDiv).toFixed(2);",
                "        const savedPct = receivedBytes > 0 ? +(((receivedBytes - afterBytes) / receivedBytes) * 100).toFixed(1) : 0;",
                "        return response.json({",
                "            ok: true,",
                "            fileName: path.basename(destPath),",
                "            beforeMB,",
                "            afterMB,",
                "            savedMB,",
                "            savedPct,",
                "            totalMessages: Math.max(0, totalLines - 1),",
                "            keptLine0Tmn: keepLine0Tmn,",
                "            mqznRemovedSlots,",
                "            deadCellsRemoved,",
                "            elapsedMs: Date.now() - startMs,",
                "            v8Warning: afterBytes > 500 * mbDiv,",
                "        });",
                "    } catch (err) {",
                "        console.error('[ST-LagFix st-import-large]', err);",
                "        return response.status(err?.statusCode === 413 ? 413 : 500).json({ ok: false, error: err.message || 'Lỗi streaming nhập save lớn.' });",
                "    } finally {",
                "        for (const p of [tmpUpload, tmpOut]) {",
                "            if (p) { try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch {} }",
                "        }",
                "    }",
                "});",
                "",
            ].join('\n');
            if (!out.includes("router.post('/st-import-large'")) {
                const importRouteAnchor = "router.post('/import', validateAvatarUrlMiddleware, function (request, response) {";
                const importRouteFallbackRe = /router\.post\(['"]\/import['"],/;
                const largeImportCode = [
                    "// [ST-LagFix v4.7.1] Streaming binary upload route for >500 MB .jsonl saves (0 MB browser/server RAM spike)",
                    "function _stImpCollectGrid(grid, targetSet) {",
                    "    if (!Array.isArray(grid)) return;",
                    "    for (let r = 0; r < grid.length; r++) {",
                    "        const row = grid[r];",
                    "        if (!Array.isArray(row)) continue;",
                    "        for (let c = 0; c < row.length; c++) {",
                    "            if (typeof row[c] === 'string' && row[c]) targetSet.add(row[c]);",
                    "        }",
                    "    }",
                    "}",
                    "function _stImpCollectHashSheets(hashSheets, targetSet) {",
                    "    if (!hashSheets || typeof hashSheets !== 'object') return;",
                    "    for (const grid of Object.values(hashSheets)) {",
                    "        _stImpCollectGrid(grid, targetSet);",
                    "    }",
                    "}",
                    _stImpStreamHelpers,
                    _stImpRouteCode,
                ].join('\n');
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
                            out = out.replace(oldImpWriteFnRe, () => _stImpStreamHelpers);
                        } else {
                            out = out.replace(/^router\.post\(['"]\/st-import-large['"],\s*async function \(request, response\) \{/m, (m) => `${_stImpStreamHelpers}\n${m}`);
                        }
                    }
                    out = out.replace(impRouteStartRe, () => _stImpRouteCode);
                    didChange = true;
                }
            }

            // Upgrade existing process.on('exit') to also flush pending large backups
            const prevExitHook = "process.on('exit', () => {\n    _stProcessExiting = true;\n    for (const func of backupFunctions.values()) {\n        func.flush();\n    }\n});";
            if (out.includes(prevExitHook)) {
                out = out.replace(
                    prevExitHook,
                    "process.on('exit', () => {\n    _stProcessExiting = true;\n    for (const func of backupFunctions.values()) {\n        func.flush();\n    }\n    if (typeof _stFlushLargeChatBackupsSync === 'function') _stFlushLargeChatBackupsSync();\n});",
                );
                didChange = true;
            }

            // Upgrade POST /api/chats/get error handler: return 503 instead of HTTP 200 {} (prevents false empty-chat overwrite)
            const getCatchOld = `        return await _stStreamChatGetResponse(request, response, chatFilePath);\n    } catch (error) {\n        console.error(error);\n        return response.send({});`;
            if (out.includes(getCatchOld)) {
                out = out.replace(getCatchOld, `        return await _stStreamChatGetResponse(request, response, chatFilePath);\n    } catch (error) {\n        console.error(error);\n        return response.status(503).json({ error: 'Temporary chat read error' });`);
                didChange = true;
            }

            // Part E (v11.3.1 lossless): Streaming NDJSON Save POST /api/chats/st-save-stream (verbatim lines, serialized integrity inside per-file mutex, collision-free tmpSave)
            const streamSaveCode = [
                "// [ST-LagFix v11.3.1] Lossless streaming NDJSON save route (_stSaveSafetyShieldV908 _stSaveSafetyShieldV909 _stStreamCompleteFixV112 _stIntegrityRaceFixV1131)",
                "router.post('/st-save-stream', async function (request, response) {",
                "    try { request.setTimeout(0); } catch {}",
                "    try { response.setTimeout(0); } catch {}",
                "    const rawAvatar = String(request.query.avatar_url || '').trim();",
                "    if (!rawAvatar || rawAvatar.includes('..') || rawAvatar.includes('/') || rawAvatar.includes('\\\\') || path.basename(rawAvatar) !== rawAvatar) {",
                "        return response.status(400).json({ error: 'Invalid avatar_url' });",
                "    }",
                "    const cardName = rawAvatar.replace(/\\.png$/i, '');",
                "    const rawFile = String(request.query.file_name || '').trim();",
                "    const safeFile = sanitize(rawFile.replace(/\\.jsonl$/i, '') + '.jsonl');",
                "    if (!cardName || !safeFile) {",
                "        return response.status(400).json({ error: 'Invalid file_name' });",
                "    }",
                "    const dirPath = path.join(request.user.directories.chats, cardName);",
                "    const chatFilePath = path.join(dirPath, safeFile);",
                "    if (!isPathUnderParent(request.user.directories.chats, chatFilePath)) {",
                "        return response.sendStatus(400);",
                "    }",
                "    fs.mkdirSync(dirPath, { recursive: true });",
                "    const force = request.query.force === '1' || request.query.force === 'true';",
                "    const isNewChat = request.query.new_chat === '1' || request.query.new_chat === 'true';",
                "    let tmpSave = chatFilePath + '.stsave.' + process.pid + '.' + Date.now() + '.' + Math.random().toString(36).slice(2, 7) + '.tmp';",
                "    let rl = null;",
                "    let fh = null;",
                "    const writeBuf = [];",
                "    let writeBufBytes = 0;",
                "    const flushBuf = async () => {",
                "        if (!fh || writeBuf.length === 0) return;",
                "        const data = Buffer.concat(writeBuf);",
                "        writeBuf.length = 0;",
                "        writeBufBytes = 0;",
                "        let offset = 0;",
                "        while (offset < data.length) {",
                "            const { bytesWritten } = await fh.write(data, offset, data.length - offset);",
                "            if (bytesWritten <= 0) throw new Error('Short write to temp chat file');",
                "            offset += bytesWritten;",
                "        }",
                "    };",
                "    let lineIdx = 0;",
                "    let writtenBytes = 0;",
                "    let firstMsgObj = null;",
                "    let savedHeaderSlug;",
                "    let savedHeaderObj = null;",
                "    let savedHeaderRawBytes = 0;",
                "    let clientAborted = false;",
                "    const onReqAbort = () => { clientAborted = true; };",
                "    const onReqClose = () => { if (!request.complete) clientAborted = true; };",
                "    request.on('aborted', onReqAbort);",
                "    request.on('close', onReqClose);",
                "    try {",
                "        fh = await fs.promises.open(tmpSave, 'w');",
                "        if (clientAborted || request.aborted || (request.destroyed && !request.complete)) {",
                "            if (!response.headersSent && !response.writableEnded) {",
                "                try { response.status(499).json({ error: 'Client aborted chat stream' }); } catch {}",
                "            }",
                "            return;",
                "        }",
                "        rl = readline.createInterface({ input: request, crlfDelay: Infinity });",
                "        for await (const line of rl) {",
                "            if (!line || !line.trim()) continue;",
                "            let outLine = line;",
                "            if (lineIdx === 0) {",
                "                let headerObj;",
                "                try {",
                "                    headerObj = JSON.parse(line);",
                "                } catch {",
                "                    return response.status(400).json({ error: 'Invalid JSON chat header' });",
                "                }",
                "                savedHeaderSlug = headerObj?.chat_metadata?.integrity;",
                "                savedHeaderObj = headerObj;",
                "            } else {",
                "                let msgObj;",
                "                try {",
                "                    msgObj = JSON.parse(line);",
                "                } catch {",
                "                    return response.status(400).json({ error: 'Invalid JSON chat message at line ' + lineIdx });",
                "                }",
                "                if (!msgObj || typeof msgObj !== 'object' || Array.isArray(msgObj)) {",
                "                    return response.status(400).json({ error: 'Invalid chat message object at line ' + lineIdx });",
                "                }",
                "                if (lineIdx === 1) {",
                "                    firstMsgObj = msgObj;",
                "                }",
                "            }",
                "            const chunk = (lineIdx === 0 ? '' : '\\n') + outLine;",
                "            const chunkBuf = Buffer.from(chunk, 'utf8');",
                "            if (lineIdx === 0) savedHeaderRawBytes = chunkBuf.length;",
                "            writtenBytes += chunkBuf.length;",
                "            writeBuf.push(chunkBuf);",
                "            writeBufBytes += chunkBuf.length;",
                "            if (writeBufBytes >= 1024 * 1024) {",
                "                await flushBuf();",
                "            }",
                "            lineIdx++;",
                "        }",
                "        if (clientAborted || request.aborted || !request.complete) {",
                "            if (!response.headersSent && !response.writableEnded) {",
                "                try { response.status(499).json({ error: 'Client aborted chat stream' }); } catch {}",
                "            }",
                "            return;",
                "        }",
                "        await flushBuf();",
                "        await fh.close();",
                "        fh = null;",
                "        if (lineIdx === 0) {",
                "            return response.status(400).json({ error: 'Empty chat stream.' });",
                "        }",
                "        await _stEnqueueChatFileOp(chatFilePath, async () => {",
                "            if (checkIntegrity && !force && !(await _stCheckChatIntegritySafe(chatFilePath, savedHeaderSlug))) {",
                "                const _healed = (!savedHeaderSlug && lineIdx >= 2 && savedHeaderObj)",
                "                    ? _stTryHealMissingIntegritySlug(chatFilePath, savedHeaderObj, lineIdx, firstMsgObj)",
                "                    : null;",
                "                if (_healed) {",
                "                    savedHeaderSlug = _healed;",
                "                    const _newHdrBuf = Buffer.from(JSON.stringify(savedHeaderObj), 'utf8');",
                "                    const _healedTmp = tmpSave + '.heal';",
                "                    const _ws = fs.createWriteStream(_healedTmp, { highWaterMark: 1024 * 1024 });",
                "                    try {",
                "                        await _stStreamWriteChunk(_ws, _newHdrBuf);",
                "                        await new Promise((resolve, reject) => {",
                "                            const _rs = fs.createReadStream(tmpSave, { start: savedHeaderRawBytes, highWaterMark: 1024 * 1024 });",
                "                            _rs.on('error', reject);",
                "                            _ws.on('error', reject);",
                "                            _ws.on('finish', resolve);",
                "                            _rs.pipe(_ws);",
                "                        });",
                "                        writtenBytes = writtenBytes - savedHeaderRawBytes + _newHdrBuf.length;",
                "                        const _oldTmp = tmpSave;",
                "                        tmpSave = _healedTmp;",
                "                        try { await fs.promises.unlink(_oldTmp); } catch {}",
                "                    } catch (_healErr) {",
                "                        try { _ws.destroy(); } catch {}",
                "                        try { if (fs.existsSync(_healedTmp)) await fs.promises.unlink(_healedTmp); } catch {}",
                "                        throw _healErr;",
                "                    }",
                "                } else {",
                "                    _stLogIntegrityReject('st-save-stream', chatFilePath, savedHeaderSlug, savedHeaderObj, lineIdx, writtenBytes);",
                "                    throw new IntegrityMismatchError('Chat integrity check failed for \"' + chatFilePath + '\"');",
                "                }",
                "            }",
                "            if (checkIntegrity && !force && isNewChat && _stInspectDiskChatHead(chatFilePath).lineCount > 1) {",
                "                throw new IntegrityMismatchError('Chat integrity check failed for \"' + chatFilePath + '\". A new chat would replace an existing chat.');",
                "            }",
                "            if (force && fs.existsSync(chatFilePath)) {",
                "                try {",
                "                    const _preStat = fs.statSync(chatFilePath);",
                "                    if (_preStat.size > 0) {",
                "                        const _safePre = typeof getBackupKey === 'function' ? getBackupKey(cardName) : cardName;",
                "                        fs.mkdirSync(request.user.directories.backups, { recursive: true });",
                "                        fs.copyFileSync(chatFilePath, path.join(request.user.directories.backups, 'chat_pre_overwrite_' + _safePre + '_' + generateTimestamp() + '.jsonl'));",
                "                    }",
                "                } catch {}",
                "            }",
                "            _stGuardDestructiveChatSave({",
                "                filePath: chatFilePath,",
                "                newLines: lineIdx,",
                "                newFirstMsg: firstMsgObj,",
                "                newBytes: writtenBytes,",
                "                force,",
                "                backupDirectory: request.user.directories.backups,",
                "                cardName,",
                "                chatData: new Array(lineIdx),",
                "                jsonlData: '',",
                "                headerObj: savedHeaderObj,",
                "            });",
                "            const rnRes = await _stRenameFileWindowsSafe(tmpSave, chatFilePath);",
                "            if (rnRes?.srcRemoved) tmpSave = '';",
                "        });",
                "        invalidateChatRamCaches(chatFilePath);",
                "        _stBackupLargeChatAsync(request.user.directories.backups, cardName, chatFilePath, writtenBytes > 48 * 1024 * 1024 ? 30000 : throttleInterval);",
                "        return response.json({ ok: true, streamed: true, bytes: writtenBytes, lines: lineIdx });",
                "    } catch (err) {",
                "        if (err instanceof IntegrityMismatchError) {",
                "            return response.status(400).json({ error: 'integrity' });",
                "        }",
                "        console.error('[ST-LagFix st-save-stream]', err);",
                "        return response.status(500).json({ error: err.message || 'Streaming save error' });",
                "    } finally {",
                "        // _stSafeCleanupTmpFileV104 _stSafeCleanupTmpFileV104c _stSafeCleanupTmpFileV1092",
                "        try { request.off('aborted', onReqAbort); } catch {}",
                "        try { request.off('close', onReqClose); } catch {}",
                "        if (rl) { try { rl.close(); } catch {} }",
                "        if (fh) {",
                "            try { await fh.close(); } catch {}",
                "            fh = null;",
                "        }",
                "        if (tmpSave) {",
                "            for (let u = 0; u < 6; u++) {",
                "                try {",
                "                    if (!fs.existsSync(tmpSave)) break;",
                "                    await fs.promises.unlink(tmpSave);",
                "                    break;",
                "                } catch (uErr) {",
                "                    if (u < 5 && (uErr?.code === 'EBUSY' || uErr?.code === 'EPERM')) {",
                "                        await new Promise((r) => setTimeout(r, 40 * (u + 1)));",
                "                        continue;",
                "                    }",
                "                    break;",
                "                }",
                "            }",
                "        }",
                "    }",
                "});",
                "",
            ].join('\n');
            if (!out.includes("router.post('/st-save-stream'")) {
                const saveRouteAnchor = "router.post('/save', validateAvatarUrlMiddleware, async function (request, response) {";
                const saveRouteFallbackRe = /router\.post\(['"]\/save['"],/;
                if (out.includes(saveRouteAnchor)) {
                    out = out.replace(saveRouteAnchor, () => streamSaveCode + saveRouteAnchor);
                    didChange = true;
                } else if (saveRouteFallbackRe.test(out)) {
                    out = out.replace(saveRouteFallbackRe, (m) => streamSaveCode + m);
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
                )) {
                    let nextStreamCode = streamSaveCode;
                    if (existingMatch[0].includes('sanitizeChatHeaderVariables(')) {
                        nextStreamCode = nextStreamCode.replace(
                            "                savedHeaderObj = headerObj;\n            } else {",
                            "                savedHeaderObj = headerObj;\n                const _stVarFw = sanitizeChatHeaderVariables(headerObj, path.basename(chatFilePath, '.jsonl'), { quarantineDir: path.join(request.user.directories.backups || dirPath, '_v9_tmn_quarantine') });\n                if (_stVarFw?.strippedKeys?.length > 0) outLine = JSON.stringify(headerObj);\n            } else {",
                        );
                    }
                    out = out.replace(streamRouteStartRe, () => nextStreamCode);
                    didChange = true;
                }
            }

            // v11.5.1 In-place upgrade: inject & wrap existing 2-arg checkChatIntegrity() calls with _stCheckChatIntegritySafe() for ST 1.20.0 PR #6389
            if (!out.includes('async function _stCheckChatIntegritySafe(') && out.includes('function _stTryHealMissingIntegritySlug(')) {
                const healEndAnchor = '        return disk.integrity;\n    } catch { return null; }\n}';
                if (out.includes(healEndAnchor)) {
                    const safeCheckHelper = [
                        '',
                        '// [ST-LagFix v11.5.1] _stCheckChatIntegritySafeV1151: supports ST <=1.19 (2-arg) AND ST 1.20.0+ PR #6389 (3-arg BigIntStats race check)',
                        'async function _stCheckChatIntegritySafe(filePath, integritySlug) {',
                        '    if (typeof checkChatIntegrity !== \'function\') return true;',
                        '    if (checkChatIntegrity.length >= 3) {',
                        '        const before = fs.statSync(filePath, { bigint: true, throwIfNoEntry: false });',
                        '        const valid = await checkChatIntegrity(filePath, integritySlug, before);',
                        '        const after = fs.statSync(filePath, { bigint: true, throwIfNoEntry: false });',
                        '        return Boolean(',
                        '            valid &&',
                        '            before?.ino === after?.ino &&',
                        '            before?.ctimeNs === after?.ctimeNs &&',
                        '            before?.size === after?.size,',
                        '        );',
                        '    }',
                        '    return Boolean(await checkChatIntegrity(filePath, integritySlug));',
                        '}',
                    ].join('\n');
                    out = out.replace(healEndAnchor, () => healEndAnchor + safeCheckHelper);
                    didChange = true;
                }
            }
            if (out.includes('async function _stCheckChatIntegritySafe(')) {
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

            return didChange ? { status: 'applied', content: out } : { status: 'already_applied' };
        });
    return r;
}

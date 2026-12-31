// @ts-check
import path from 'node:path';
import { deployTemplateSidecars, patchJsFile } from '../patch-primitives.mjs';
import { CORE_PATCH_SIDECARS, isCoreHookApplied } from '../core-patch-specs.mjs';

/**
 * Applies the SQLite L2 persistent index, vault backup guard, and FTS5 search patch across ST endpoints.
 * @param {{
 *   stPath: string,
 *   selected: Set<string>,
 *   backup: import('../patch-primitives.mjs').BackupSession,
 *   results: import('../patcher.mjs').PatchOutcome[],
 *   incompatibleFiles?: import('../patcher.mjs').IncompatibleHookInfo[],
 *   options?: import('../patcher.mjs').ApplyOptimizationsOptions,
 *   recordHookOutcome: (checkId: string, relPath: string, resObj: { changed: boolean, status: string, reason?: string }, label: string, appliedParts: string[], failedParts: string[]) => void,
 * }} ctx
 * @returns {Promise<void>}
 */
export async function applySqliteIndexPatch(ctx) {
    const { stPath, selected, backup, results, incompatibleFiles, recordHookOutcome } = ctx;
    if (selected.has('patch_sqlite_index')) {
        const forceOverwrite = Boolean(ctx.options?.forceOverwrite || ctx.options?.forceCleanReinstall);
        const appliedParts = [];
        const failedParts = [];

        // A. Install / update src/st-sqlite-store.js from templates/st-sqlite-store.js
        const sqlDeploy = await deployTemplateSidecars(stPath, backup, CORE_PATCH_SIDECARS.patch_sqlite_index, { forceOverwrite });
        const storeReady = sqlDeploy.ok;
        if (sqlDeploy.appliedLabels.length > 0) appliedParts.push(...sqlDeploy.appliedLabels);
        if (sqlDeploy.failedReasons.length > 0) failedParts.push(...sqlDeploy.failedReasons);

        if (storeReady) {
            // B. src/endpoints/chats.js — chat_meta L2 persistent index + Safety Guard + zstd Backup Vault + Group Chat cache sync + FTS5 Search (0-hit substring fallback)
            const chatsPath = path.join(stPath, 'src/endpoints/chats.js');
            const rChats = await patchJsFile(backup, chatsPath, (src) => {
                if (isCoreHookApplied('patch_sqlite_index', 'src/endpoints/chats.js', src)) {
                    return { status: 'already_applied' };
                }
                if (!src.includes('chatInfoRamCache.get(_ciKey)')) {
                    return { status: 'incompatible' };
                }
                let out = src;
                let changed = false;

                if (!out.includes("from '../st-sqlite-store.js'")) {
                    out = out.replace("import fs from 'node:fs';", "import fs from 'node:fs';\nimport { stSqliteStore } from '../st-sqlite-store.js';");
                    changed = true;
                }

                // Invalidate SQLite chat_meta whenever RAM cache invalidates
                const invAnchor = 'function invalidateChatRamCaches(chatFilePath) {\n    if (!chatFilePath) return;';
                if (out.includes(invAnchor) && !out.includes('stSqliteStore.deleteChatMeta(chatFilePath)')) {
                    out = out.replace(invAnchor, `${invAnchor}\n    stSqliteStore.deleteChatMeta(chatFilePath);`);
                    changed = true;
                }

                // L2 SQLite lookup in getChatInfo(!hasMatcher) — supports ST 1.19+ and ST 1.16–1.18 Promise wrapper
                const l1MissHasChunked = out.includes("let firstLine = '';");
                const l1MissHasChunkedV16 = out.includes("            let firstLine = '';");
                const l1MissTail = l1MissHasChunked ? "\n        let firstLine = '';" : '\n        let buf;';
                const l1MissAnchor = `        if (_ciHit && _ciHit.mtimeMs === stats.mtimeMs && _ciHit.size === stats.size) {\n            chatInfoRamCache.delete(_ciKey);\n            chatInfoRamCache.set(_ciKey, _ciHit);\n            return { ..._ciHit.base, ...additionalData };\n        }${l1MissTail}`;
                const l2Lookup = `        if (_ciHit && _ciHit.mtimeMs === stats.mtimeMs && _ciHit.size === stats.size) {\n            chatInfoRamCache.delete(_ciKey);\n            chatInfoRamCache.set(_ciKey, _ciHit);\n            return { ..._ciHit.base, ...additionalData };\n        }\n        const _sqlChatHit = stSqliteStore.getChatMeta(pathToFile, stats.mtimeMs, stats.size, withMetadata);\n        if (_sqlChatHit) {\n            chatData.chat_items = _sqlChatHit.chat_items;\n            chatData.mes = _sqlChatHit.mes || '[The message is empty]';\n            chatData.is_empty = _sqlChatHit.chat_items === 0 && chatData.mes === '[The chat is empty]';\n            chatData.last_mes = _sqlChatHit.last_mes || new Date(Math.round(stats.mtimeMs)).toISOString();\n            if (withMetadata && _sqlChatHit.chat_metadata) chatData.chat_metadata = _sqlChatHit.chat_metadata;\n            chatData.match = true;\n            if (chatInfoRamCache.size >= CHAT_INFO_CACHE_MAX) chatInfoRamCache.delete(chatInfoRamCache.keys().next().value);\n            const _ciBase = { match: true, file_id: chatData.file_id, file_name: chatData.file_name, file_size: chatData.file_size, chat_items: chatData.chat_items, is_empty: chatData.is_empty, mes: chatData.mes, last_mes: chatData.last_mes, ...(chatData.chat_metadata ? { chat_metadata: chatData.chat_metadata } : {}) };\n            chatInfoRamCache.set(_ciKey, { mtimeMs: stats.mtimeMs, size: stats.size, base: _ciBase });\n            return chatData;\n        }${l1MissTail}`;
                const l1MissTailV16 = l1MissHasChunkedV16 ? "\n            let firstLine = '';" : '\n            let buf;';
                const l1MissAnchorV16 = `            if (_ciHit && _ciHit.mtimeMs === stats.mtimeMs && _ciHit.size === stats.size) {\n                chatInfoRamCache.delete(_ciKey);\n                chatInfoRamCache.set(_ciKey, _ciHit);\n                res({ ..._ciHit.base, ...additionalData });\n                return;\n            }${l1MissTailV16}`;
                const l2LookupV16 = `            if (_ciHit && _ciHit.mtimeMs === stats.mtimeMs && _ciHit.size === stats.size) {\n                chatInfoRamCache.delete(_ciKey);\n                chatInfoRamCache.set(_ciKey, _ciHit);\n                res({ ..._ciHit.base, ...additionalData });\n                return;\n            }\n            const _sqlChatHit = stSqliteStore.getChatMeta(pathToFile, stats.mtimeMs, stats.size, withMetadata);\n            if (_sqlChatHit) {\n                chatData.chat_items = _sqlChatHit.chat_items;\n                chatData.mes = _sqlChatHit.mes || '[The message is empty]';\n                chatData.last_mes = _sqlChatHit.last_mes || new Date(Math.round(stats.mtimeMs)).toISOString();\n                if (withMetadata && _sqlChatHit.chat_metadata) chatData.chat_metadata = _sqlChatHit.chat_metadata;\n                chatData.match = true;\n                if (chatInfoRamCache.size >= CHAT_INFO_CACHE_MAX) chatInfoRamCache.delete(chatInfoRamCache.keys().next().value);\n                const _ciBase = { match: true, file_id: chatData.file_id, file_name: chatData.file_name, file_size: chatData.file_size, chat_items: chatData.chat_items, mes: chatData.mes, last_mes: chatData.last_mes, ...(chatData.chat_metadata ? { chat_metadata: chatData.chat_metadata } : {}) };\n                chatInfoRamCache.set(_ciKey, { mtimeMs: stats.mtimeMs, size: stats.size, base: _ciBase });\n                res(chatData);\n                return;\n            }${l1MissTailV16}`;
                if (out.includes(l1MissAnchor) && !out.includes('stSqliteStore.getChatMeta(')) {
                    out = out.replace(l1MissAnchor, l2Lookup);
                    changed = true;
                } else if (out.includes(l1MissAnchorV16) && !out.includes('stSqliteStore.getChatMeta(')) {
                    out = out.replace(l1MissAnchorV16, () => l2LookupV16);
                    changed = true;
                }

                // Store into SQLite after disk read
                const l1SetAnchor = `                chatInfoRamCache.set(_ciKey, { mtimeMs: stats.mtimeMs, size: stats.size, base: _ciBase });\n                return chatData;`;
                const l1SetAnchorV16 = `                    chatInfoRamCache.set(_ciKey, { mtimeMs: stats.mtimeMs, size: stats.size, base: _ciBase });\n                    res(chatData);\n                    return;`;
                if (out.includes(l1SetAnchor) && !out.includes('stSqliteStore.putChatMeta(')) {
                    out = out.replace(l1SetAnchor, `                chatInfoRamCache.set(_ciKey, { mtimeMs: stats.mtimeMs, size: stats.size, base: _ciBase });\n                stSqliteStore.putChatMeta(pathToFile, stats.mtimeMs, stats.size, chatData, withMetadata);\n                return chatData;`);
                    changed = true;
                } else if (out.includes(l1SetAnchorV16) && !out.includes('stSqliteStore.putChatMeta(')) {
                    out = out.replace(l1SetAnchorV16, () => `                    chatInfoRamCache.set(_ciKey, { mtimeMs: stats.mtimeMs, size: stats.size, base: _ciBase });\n                    stSqliteStore.putChatMeta(pathToFile, stats.mtimeMs, stats.size, chatData, withMetadata);\n                    res(chatData);\n                    return;`);
                    changed = true;
                }

                // Phase 2 + 4B: Chat Size-Drop Safety Backup Guard & zstd Vault Snapshot in trySaveChat
                const saveWriteAnchor = out.includes('    tryWriteFileSync(filePath, jsonlData);\n    getBackupFunction(handle, cardName)(backupDirectory, cardName, jsonlData);')
                    ? '    tryWriteFileSync(filePath, jsonlData);\n    getBackupFunction(handle, cardName)(backupDirectory, cardName, jsonlData);'
                    : (out.includes('    tryWriteFileSync(filePath, jsonlData);\n    getBackupFunction(handle)(backupDirectory, cardName, jsonlData);')
                        ? '    tryWriteFileSync(filePath, jsonlData);\n    getBackupFunction(handle)(backupDirectory, cardName, jsonlData);'
                        : (out.includes('        await _stWriteChatAtomicDirect(filePath, _stFinalJsonl);\n        /* _stSaveReliabilityV1556 */\n        _stPrewarmHotChatFromJsonl(filePath, _stFinalJsonl);\n    });')
                            ? '        await _stWriteChatAtomicDirect(filePath, _stFinalJsonl);\n        /* _stSaveReliabilityV1556 */\n        _stPrewarmHotChatFromJsonl(filePath, _stFinalJsonl);\n    });'
                            : (out.includes('        await _stWriteChatAtomicDirect(filePath, _stFinalJsonl);\n    });')
                                ? '        await _stWriteChatAtomicDirect(filePath, _stFinalJsonl);\n    });'
                                : (out.includes('    await _stWriteChatAtomic(filePath, jsonlData);')
                                    ? '    await _stWriteChatAtomic(filePath, jsonlData);'
                                    : '    tryWriteFileSync(filePath, jsonlData);'))));
                if (out.includes(saveWriteAnchor) && !out.includes('stSqliteStore.guardChatSizeDrop(')) {
                    out = out.replace(
                        saveWriteAnchor,
                        `    stSqliteStore.guardChatSizeDrop(filePath, jsonlData, chatData, backupDirectory, typeof getBackupKey === 'function' ? getBackupKey(cardName) : cardName, generateTimestamp());\n${saveWriteAnchor}`,
                    );
                    changed = true;
                }
                if (out.includes(saveWriteAnchor) && !out.includes('stSqliteStore.saveVaultSnapshotAsync(')) {
                    if (out.includes('stSqliteStore.saveVaultSnapshot(')) {
                        out = out.replace('stSqliteStore.saveVaultSnapshot(', 'stSqliteStore.saveVaultSnapshotAsync(');
                    } else {
                        out = out.replace(
                            saveWriteAnchor,
                            `${saveWriteAnchor}\n    stSqliteStore.saveVaultSnapshotAsync(filePath, typeof getBackupKey === 'function' ? getBackupKey(cardName) : cardName, typeof _stFinalJsonl === 'string' ? _stFinalJsonl : jsonlData, Math.max(0, Array.isArray(chatData) ? chatData.length - 1 : 0), 'auto', typeof handle === 'string' ? handle : '');`,
                        );
                    }
                    changed = true;
                }

                // Phase 4B: Close Group Chat cache invalidation gaps (/group/delete & /group/save)
                const grpDelAnchor = `        if (tryDeleteFile(chatFilePath)) {\n            return response.send({ ok: true });`;
                const grpDelFixed = `        if (tryDeleteFile(chatFilePath)) {\n            invalidateChatRamCaches(chatFilePath);\n            return response.send({ ok: true });`;
                if (out.includes(grpDelAnchor)) {
                    out = out.replace(grpDelAnchor, grpDelFixed);
                    changed = true;
                }
                const grpSaveAnchor = `            await trySaveChat(chatData, chatFilePath, request.body.force, handle, String(id), request.user.directories.backups);\n            return response.send({ ok: true });`;
                const grpSaveFixed = `            await trySaveChat(chatData, chatFilePath, request.body.force, handle, String(id), request.user.directories.backups);\n            invalidateChatRamCaches(chatFilePath);\n            return response.send({ ok: true });`;
                const grpSaveAnchorV120 = `            await trySaveChat(chatData, chatFilePath, request.body.force, handle, String(id), request.user.directories.backups, request.body.new_chat);\n            return response.send({ ok: true });`;
                const grpSaveFixedV120 = `            await trySaveChat(chatData, chatFilePath, request.body.force, handle, String(id), request.user.directories.backups, request.body.new_chat);\n            invalidateChatRamCaches(chatFilePath);\n            return response.send({ ok: true });`;
                if (out.includes(grpSaveAnchorV120)) {
                    out = out.replace(grpSaveAnchorV120, grpSaveFixedV120);
                    changed = true;
                } else if (out.includes(grpSaveAnchor)) {
                    out = out.replace(grpSaveAnchor, grpSaveFixed);
                    changed = true;
                }

                // Phase 3 (v4.2.0 hardened): Contentless FTS5 fast-path in POST /api/chats/search
                // with automatic 0-hit fallback to exact substring scan (so mid-word queries never miss!)
                const searchLoopAnchor = `        for (const chatFile of chatFiles) {\n            const matcher = query ? hasTextMatch : null;\n            const chatInfo = await getChatInfo(chatFile, {}, false, matcher);\n            const hasMatch = chatInfo.match || hasTextMatch([chatInfo.file_id ?? '']);`;
                const searchLoopFts5Old = `        const _ftsMatches = (query && fragments.length > 0)\n            ? stSqliteStore.syncAndSearchChats(chatFiles, fragments)\n            : null;`;
                const searchLoopFts5New = `        const _rawFtsMatches = (query && fragments.length > 0)\n            ? stSqliteStore.syncAndSearchChats(chatFiles, fragments)\n            : null;\n        const _ftsMatches = (_rawFtsMatches !== null && _rawFtsMatches.size > 0) ? _rawFtsMatches : null;`;
                const searchLoopFts5 = `${searchLoopFts5New}\n        for (const chatFile of chatFiles) {\n            let chatInfo;\n            let hasMatch;\n            if (_ftsMatches !== null) {\n                const _fileId = path.parse(chatFile).name;\n                const _nameHit = hasTextMatch([_fileId]);\n                if (!_ftsMatches.has(chatFile) && !_nameHit) {\n                    continue;\n                }\n                const matcher = query ? hasTextMatch : null;\n                chatInfo = await getChatInfo(chatFile, {}, false, matcher);\n                hasMatch = true;\n            } else {\n                const matcher = query ? hasTextMatch : null;\n                chatInfo = await getChatInfo(chatFile, {}, false, matcher);\n                hasMatch = chatInfo.match || hasTextMatch([chatInfo.file_id ?? '']);\n            }`;
                const searchPoolAnchor = `        // _stSearchPoolV52\n        const _stSearchOut = new Array(chatFiles.length);\n        let _stSearchIdx = 0;\n        const _stSearchWorkers = Math.min(8, Math.max(1, chatFiles.length));\n        await Promise.all(Array.from({ length: _stSearchWorkers }, async () => {\n            while (_stSearchIdx < chatFiles.length) {\n                const i = _stSearchIdx++;\n                const chatFile = chatFiles[i];\n                const matcher = query ? hasTextMatch : null;\n                const chatInfo = await getChatInfo(chatFile, {}, false, matcher);\n                const hasMatch = chatInfo.match || hasTextMatch([chatInfo.file_id ?? '']);\n                if (!chatInfo.file_name) continue;\n                if (query && chatInfo.chat_items === 0 && !hasMatch) continue;\n                if (!query || hasMatch) {\n                    _stSearchOut[i] = {\n                        file_name: chatInfo.file_id,\n                        file_size: chatInfo.file_size,\n                        message_count: chatInfo.chat_items,\n                        last_mes: chatInfo.last_mes,\n                        preview_message: getPreviewMessage(chatInfo.mes),\n                    };\n                }\n            }\n        }));`;
                const searchPoolFts = `${searchLoopFts5New}\n        // _stSearchPoolV52\n        const _stSearchOut = new Array(chatFiles.length);\n        let _stSearchIdx = 0;\n        const _stSearchWorkers = Math.min(8, Math.max(1, chatFiles.length));\n        await Promise.all(Array.from({ length: _stSearchWorkers }, async () => {\n            while (_stSearchIdx < chatFiles.length) {\n                const i = _stSearchIdx++;\n                const chatFile = chatFiles[i];\n                let chatInfo;\n                let hasMatch;\n                if (_ftsMatches !== null) {\n                    const _fileId = path.parse(chatFile).name;\n                    const _nameHit = hasTextMatch([_fileId]);\n                    if (!_ftsMatches.has(chatFile) && !_nameHit) {\n                        continue;\n                    }\n                    chatInfo = await getChatInfo(chatFile, {}, false, null);\n                    hasMatch = true;\n                } else {\n                    const matcher = query ? hasTextMatch : null;\n                    chatInfo = await getChatInfo(chatFile, {}, false, matcher);\n                    hasMatch = chatInfo.match || hasTextMatch([chatInfo.file_id ?? '']);\n                }\n                if (!chatInfo.file_name) continue;\n                if (query && chatInfo.chat_items === 0 && !hasMatch) continue;\n                if (!query || hasMatch) {\n                    _stSearchOut[i] = {\n                        file_name: chatInfo.file_id,\n                        file_size: chatInfo.file_size,\n                        message_count: chatInfo.chat_items,\n                        last_mes: chatInfo.last_mes,\n                        preview_message: getPreviewMessage(chatInfo.mes),\n                    };\n                }\n            }\n        }));`;
                const searchLoopAnchorV120Full = `        for (const { filePath, pngFile, groupId } of chatFiles) {\n            if (results.length >= limit) {\n                break;\n            }\n\n            const matcher = query ? createTextMatcher() : null;\n            const chatInfo = await getChatInfo(filePath, {}, false, matcher);\n            const hasMatch = chatInfo.match || createTextMatcher()([chatInfo.file_id ?? '']);\n\n            // Skip corrupted or invalid chat files\n            if (!chatInfo.file_name) {\n                continue;\n            }\n\n            // Empty chats without a file name match are skipped when searching with a query\n            if (query && chatInfo.chat_items === 0 && !hasMatch) {\n                continue;\n            }\n\n            // If no search query or a match was found, include the chat in results\n            if (!query || hasMatch) {\n                results.push({\n                    file_name: chatInfo.file_id,\n                    file_size: chatInfo.file_size,\n                    message_count: chatInfo.chat_items,\n                    is_empty: chatInfo.is_empty,\n                    last_mes: chatInfo.last_mes,\n                    preview_message: getPreviewMessage(chatInfo.mes),\n                    match_message: chatInfo.match_message ? getMatchPreview(chatInfo.match_message, fragments) : undefined,\n                    avatar: pngFile,\n                    group: groupId,\n                });\n            }\n        }`;
                const searchLoopFts5V120Parallel = `${searchLoopFts5New.replace('syncAndSearchChats(chatFiles, fragments)', 'syncAndSearchChats(chatFiles.map(c => c.filePath), fragments)')}\n        // _stSearchPoolV120\n        const _stBatchSize = 8;\n        for (let _stBase = 0; _stBase < chatFiles.length && results.length < limit; _stBase += _stBatchSize) {\n            const _stSlice = chatFiles.slice(_stBase, _stBase + _stBatchSize);\n            const _stBatchRes = await Promise.all(_stSlice.map(async ({ filePath, pngFile, groupId }) => {\n                let chatInfo;\n                let hasMatch;\n                if (_ftsMatches !== null) {\n                    const _fileId = path.parse(filePath).name;\n                    const _nameHit = createTextMatcher()([_fileId]);\n                    if (!_ftsMatches.has(filePath) && !_nameHit) return null;\n                    const matcher = query ? createTextMatcher() : null;\n                    chatInfo = await getChatInfo(filePath, {}, false, matcher);\n                    hasMatch = true;\n                } else {\n                    const matcher = query ? createTextMatcher() : null;\n                    chatInfo = await getChatInfo(filePath, {}, false, matcher);\n                    hasMatch = chatInfo.match || createTextMatcher()([chatInfo.file_id ?? '']);\n                }\n                if (!chatInfo.file_name) return null;\n                if (query && chatInfo.chat_items === 0 && !hasMatch) return null;\n                if (!query || hasMatch) {\n                    return {\n                        file_name: chatInfo.file_id,\n                        file_size: chatInfo.file_size,\n                        message_count: chatInfo.chat_items,\n                        is_empty: chatInfo.is_empty,\n                        last_mes: chatInfo.last_mes,\n                        preview_message: getPreviewMessage(chatInfo.mes),\n                        match_message: chatInfo.match_message ? getMatchPreview(chatInfo.match_message, fragments) : undefined,\n                        avatar: pngFile,\n                        group: groupId,\n                    };\n                }\n                return null;\n            }));\n            for (let _bi = 0; _bi < _stBatchRes.length && results.length < limit; _bi++) {\n                if (_stBatchRes[_bi]) results.push(_stBatchRes[_bi]);\n            }\n        }`;
                const searchLoopAnchorV120 = `        for (const { filePath, pngFile, groupId } of chatFiles) {\n            if (results.length >= limit) {\n                break;\n            }\n\n            const matcher = query ? createTextMatcher() : null;\n            const chatInfo = await getChatInfo(filePath, {}, false, matcher);\n            const hasMatch = chatInfo.match || createTextMatcher()([chatInfo.file_id ?? '']);`;
                const searchLoopFts5V120 = `${searchLoopFts5New.replace('syncAndSearchChats(chatFiles, fragments)', "syncAndSearchChats(chatFiles.map(c => c.filePath), fragments)")}\n        for (const { filePath, pngFile, groupId } of chatFiles) {\n            if (results.length >= limit) {\n                break;\n            }\n\n            let chatInfo;\n            let hasMatch;\n            if (_ftsMatches !== null) {\n                const _fileId = path.parse(filePath).name;\n                const _nameHit = createTextMatcher()([_fileId]);\n                if (!_ftsMatches.has(filePath) && !_nameHit) {\n                    continue;\n                }\n                const matcher = query ? createTextMatcher() : null;\n                chatInfo = await getChatInfo(filePath, {}, false, matcher);\n                hasMatch = true;\n            } else {\n                const matcher = query ? createTextMatcher() : null;\n                chatInfo = await getChatInfo(filePath, {}, false, matcher);\n                hasMatch = chatInfo.match || createTextMatcher()([chatInfo.file_id ?? '']);\n            }`;
                const searchPoolAnchorV120 = `        // _stSearchPoolV120\n        const _stBatchSize = 8;\n        for (let _stBase = 0; _stBase < chatFiles.length && results.length < limit; _stBase += _stBatchSize) {\n            const _stSlice = chatFiles.slice(_stBase, _stBase + _stBatchSize);\n            const _stBatchRes = await Promise.all(_stSlice.map(async ({ filePath, pngFile, groupId }) => {\n                const matcher = query ? createTextMatcher() : null;\n                const chatInfo = await getChatInfo(filePath, {}, false, matcher);\n                const hasMatch = chatInfo.match || createTextMatcher()([chatInfo.file_id ?? '']);\n                if (!chatInfo.file_name) return null;\n                if (query && chatInfo.chat_items === 0 && !hasMatch) return null;\n                if (!query || hasMatch) {\n                    return {\n                        file_name: chatInfo.file_id,\n                        file_size: chatInfo.file_size,\n                        message_count: chatInfo.chat_items,\n                        is_empty: chatInfo.is_empty,\n                        last_mes: chatInfo.last_mes,\n                        preview_message: getPreviewMessage(chatInfo.mes),\n                        match_message: chatInfo.match_message ? getMatchPreview(chatInfo.match_message, fragments) : undefined,\n                        avatar: pngFile,\n                        group: groupId,\n                    };\n                }\n                return null;\n            }));\n            for (let _bi = 0; _bi < _stBatchRes.length && results.length < limit; _bi++) {\n                if (_stBatchRes[_bi]) results.push(_stBatchRes[_bi]);\n            }\n        }`;
                if (out.includes(searchLoopAnchor) && !out.includes('stSqliteStore.syncAndSearchChats(')) {
                    out = out.replace(searchLoopAnchor, searchLoopFts5);
                    changed = true;
                } else if (out.includes(searchLoopAnchorV120Full) && !out.includes('stSqliteStore.syncAndSearchChats(')) {
                    out = out.replace(searchLoopAnchorV120Full, searchLoopFts5V120Parallel);
                    changed = true;
                } else if (out.includes(searchPoolAnchorV120) && !out.includes('stSqliteStore.syncAndSearchChats(')) {
                    out = out.replace(searchPoolAnchorV120, searchLoopFts5V120Parallel);
                    changed = true;
                } else if (out.includes(searchLoopAnchorV120) && !out.includes('stSqliteStore.syncAndSearchChats(')) {
                    out = out.replace(searchLoopAnchorV120, searchLoopFts5V120);
                    changed = true;
                } else if (out.includes(searchPoolAnchor) && !out.includes('stSqliteStore.syncAndSearchChats(')) {
                    out = out.replace(searchPoolAnchor, searchPoolFts);
                    changed = true;
                } else if (out.includes(searchLoopFts5Old) && !out.includes('const _rawFtsMatches =')) {
                    out = out.replace(searchLoopFts5Old, searchLoopFts5New);
                    changed = true;
                }

                if (!changed) return { status: 'incompatible' };
                if (!isCoreHookApplied('patch_sqlite_index', 'src/endpoints/chats.js', out)) {
                    return { status: 'incompatible', reason: 'Thiếu sub-hook bắt buộc trong src/endpoints/chats.js' };
                }
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_sqlite_index', 'src/endpoints/chats.js', rChats, 'chats.js (chat_meta + Lá chắn bảo vệ save + FTS5 Search)', appliedParts, failedParts);

            // C. src/endpoints/worldinfo.js — worldinfo_meta L2 index + /host-ram sqlite stats + /sqlite-clear + /sqlite-fts + /st-search + /sqlite-vault-*
            const wiPath = path.join(stPath, 'src/endpoints/worldinfo.js');
            const rWi = await patchJsFile(backup, wiPath, (src) => {
                if (isCoreHookApplied('patch_sqlite_index', 'src/endpoints/worldinfo.js', src)) {
                    return { status: 'already_applied' };
                }
                if (!src.includes('worldInfoMetaCache.get(filePath)') || !src.includes("router.post('/server-ram-clear'")) {
                    return { status: 'incompatible' };
                }
                let out = src;
                let changed = false;

                if (!out.includes("from '../st-sqlite-store.js'")) {
                    out = out.replace("import fs from 'node:fs';", "import fs from 'node:fs';\nimport { stSqliteStore } from '../st-sqlite-store.js';");
                    changed = true;
                }

                // Expose sqlite stats on /host-ram & /server-ram
                const ramPayloadAnchor = '        caches: _stSnapshotServerCaches(),';
                if (out.includes(ramPayloadAnchor) && !out.includes('sqlite: bus.sqlite?.getStats?.()')) {
                    out = out.replace(ramPayloadAnchor, `${ramPayloadAnchor}\n        sqlite: bus.sqlite?.getStats?.() || null,`);
                    changed = true;
                }

                const clearAnchorLegacy = `router.post('/server-ram-clear', (_request, response) => {\n    const bus = globalThis.__ST_SERVER_RAM_BUS__;\n    if (bus && bus.caches) {\n        for (const ctrl of Object.values(bus.caches)) {\n            try { if (typeof ctrl?.clear === 'function') ctrl.clear(); } catch {}\n        }\n    }\n    return response.send({ ok: true, ..._stBuildServerRamPayload() });\n});`;
                const clearAnchorCore = `router.post('/server-ram-clear', (_request, response) => {\n    return response.send(clearServerRamCaches({ stRoot: process.cwd(), sqliteStore: typeof stSqliteStore !== 'undefined' ? stSqliteStore : null }));\n});`;
                const clearAnchorGuarded = `router.post('/server-ram-clear', (request, response) => {\n    if (!_stRequireMultiUserAdmin(request, response)) return;\n    return response.send(clearServerRamCaches({ stRoot: process.cwd(), sqliteStore: typeof stSqliteStore !== 'undefined' ? stSqliteStore : null }));\n});`;
                const clearAnchor = out.includes(clearAnchorGuarded)
                    ? clearAnchorGuarded
                    : (out.includes(clearAnchorCore) ? clearAnchorCore : clearAnchorLegacy);
                const sqliteClearRoute = `router.post('/sqlite-clear', (request, response) => {\n    if (typeof _stRequireMultiUserAdmin === 'function' && !_stRequireMultiUserAdmin(request, response)) return;\n    const bus = globalThis.__ST_SERVER_RAM_BUS__;\n    try { bus?.sqlite?.clear?.(); } catch {}\n    return response.send({ ok: true, ..._stBuildServerRamPayload() });\n});`;
                const legacySqliteClearRoute = `router.post('/sqlite-clear', (_request, response) => {\n    const bus = globalThis.__ST_SERVER_RAM_BUS__;\n    try { bus?.sqlite?.clear?.(); } catch {}\n    return response.send({ ok: true, ..._stBuildServerRamPayload() });\n});`;
                if (out.includes(clearAnchor) && !out.includes("router.post('/sqlite-clear'")) {
                    out = out.replace(clearAnchor, `${clearAnchor}\n\n${sqliteClearRoute}`);
                    changed = true;
                } else if (out.includes(legacySqliteClearRoute)) {
                    out = out.replace(legacySqliteClearRoute, () => sqliteClearRoute);
                    changed = true;
                }

                const ftsRoutes = `router.post('/sqlite-fts', (request, response) => {\n    if (typeof _stRequireMultiUserAdmin === 'function' && !_stRequireMultiUserAdmin(request, response)) return;\n    const mode = String(request.body?.mode || 'auto');\n    const bus = globalThis.__ST_SERVER_RAM_BUS__;\n    try { bus?.sqlite?.setFts5Mode?.(mode); } catch {}\n    return response.send({ ok: true, ..._stBuildServerRamPayload() });\n});\n\nrouter.post('/st-search', (request, response) => {\n    try {\n        const q = String(request.body?.query || '').trim();\n        const limit = Number(request.body?.limit) || 40;\n        const res = stSqliteStore.syncAndSearchWorldbooks(request.user.directories.worlds, q, limit);\n        return response.send(res);\n    } catch (err) {\n        return response.status(500).send({ ok: false, error: err?.message || 'Worldbook search failed', results: [] });\n    }\n});`;
                const legacyFtsRoute = `router.post('/sqlite-fts', (request, response) => {\n    const mode = String(request.body?.mode || 'auto');\n    const bus = globalThis.__ST_SERVER_RAM_BUS__;\n    try { bus?.sqlite?.setFts5Mode?.(mode); } catch {}\n    return response.send({ ok: true, ..._stBuildServerRamPayload() });\n});`;
                if (out.includes(sqliteClearRoute) && !out.includes("router.post('/sqlite-fts'")) {
                    out = out.replace(sqliteClearRoute, `${sqliteClearRoute}\n\n${ftsRoutes}`);
                    changed = true;
                } else if (out.includes(legacyFtsRoute)) {
                    out = out.replace(legacyFtsRoute, () => `router.post('/sqlite-fts', (request, response) => {\n    if (typeof _stRequireMultiUserAdmin === 'function' && !_stRequireMultiUserAdmin(request, response)) return;\n    const mode = String(request.body?.mode || 'auto');\n    const bus = globalThis.__ST_SERVER_RAM_BUS__;\n    try { bus?.sqlite?.setFts5Mode?.(mode); } catch {}\n    return response.send({ ok: true, ..._stBuildServerRamPayload() });\n});`);
                    changed = true;
                }

                const vaultRoutes = `router.post('/sqlite-vault-list', (request, response) => {\n    if (typeof _stMultiUserEnabled !== 'undefined' && _stMultiUserEnabled && !request?.user?.profile?.handle) {\n        return response.status(403).send({ ok: false, error: 'Authentication required', snapshots: [] });\n    }\n    try {\n        const limit = Number(request.body?.limit) || 30;\n        const vaultUser = (typeof _stMultiUserEnabled !== 'undefined' && _stMultiUserEnabled && request?.user?.profile?.admin !== true) ? String(request?.user?.profile?.handle || '') : null;\n        return response.send({ ok: true, snapshots: stSqliteStore.listVaultSnapshots(limit, vaultUser), vault: stSqliteStore.getStats().vault });\n    } catch (err) {\n        return response.status(500).send({ ok: false, error: err?.message || 'Vault list failed', snapshots: [] });\n    }\n});\n\nrouter.post('/sqlite-vault-restore', (request, response) => {\n    if (typeof _stMultiUserEnabled !== 'undefined' && _stMultiUserEnabled && !request?.user?.profile?.handle) {\n        return response.status(403).send({ ok: false, error: 'Authentication required' });\n    }\n    try {\n        const id = Number(request.body?.id);\n        if (!Number.isFinite(id) || id <= 0) return response.status(400).send({ ok: false, error: 'ID mốc backup không hợp lệ.' });\n        const vaultUser = (typeof _stMultiUserEnabled !== 'undefined' && _stMultiUserEnabled && request?.user?.profile?.admin !== true) ? String(request?.user?.profile?.handle || '') : null;\n        const res = stSqliteStore.restoreVaultSnapshotToBackupDir(id, request.user.directories.backups, vaultUser);\n        return response.status(res.ok ? 200 : (res.status || 400)).send(res);\n    } catch (err) {\n        return response.status(500).send({ ok: false, error: err?.message || 'Vault restore failed' });\n    }\n});`;
                const legacyVaultRoutes = `router.post('/sqlite-vault-list', (request, response) => {\n    try {\n        const limit = Number(request.body?.limit) || 30;\n        return response.send({ ok: true, snapshots: stSqliteStore.listVaultSnapshots(limit), vault: stSqliteStore.getStats().vault });\n    } catch (err) {\n        return response.status(500).send({ ok: false, error: err?.message || 'Vault list failed', snapshots: [] });\n    }\n});\n\nrouter.post('/sqlite-vault-restore', (request, response) => {\n    try {\n        const id = Number(request.body?.id);\n        if (!Number.isFinite(id) || id <= 0) return response.status(400).send({ ok: false, error: 'ID mốc backup không hợp lệ.' });\n        const res = stSqliteStore.restoreVaultSnapshotToBackupDir(id, request.user.directories.backups);\n        return response.status(res.ok ? 200 : 400).send(res);\n    } catch (err) {\n        return response.status(500).send({ ok: false, error: err?.message || 'Vault restore failed' });\n    }\n});`;
                const stSearchEndAnchor = `        return response.status(500).send({ ok: false, error: err?.message || 'Worldbook search failed', results: [] });\n    }\n});`;
                if (out.includes(stSearchEndAnchor) && !out.includes("router.post('/sqlite-vault-list'")) {
                    out = out.replace(stSearchEndAnchor, `${stSearchEndAnchor}\n\n${vaultRoutes}`);
                    changed = true;
                } else if (out.includes(legacyVaultRoutes)) {
                    out = out.replace(legacyVaultRoutes, () => vaultRoutes);
                    changed = true;
                }

                // L2 SQLite lookup in /list
                const wiListHitAnchor = `                if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {\n                    return cached.meta;\n                }\n                const fileContents = await fs.promises.readFile(filePath, 'utf8');`;
                const wiListL2 = `                if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {\n                    return cached.meta;\n                }\n                const _sqlWiHit = stSqliteStore.getWorldInfoMeta(filePath, st.mtimeMs, st.size);\n                if (_sqlWiHit) {\n                    if (worldInfoMetaCache.size >= WORLD_INFO_META_MAX) {\n                        worldInfoMetaCache.delete(worldInfoMetaCache.keys().next().value);\n                    }\n                    worldInfoMetaCache.set(filePath, { mtimeMs: st.mtimeMs, size: st.size, meta: _sqlWiHit });\n                    return _sqlWiHit;\n                }\n                const fileContents = await fs.promises.readFile(filePath, 'utf8');`;
                if (out.includes(wiListHitAnchor) && !out.includes('stSqliteStore.getWorldInfoMeta(')) {
                    out = out.replace(wiListHitAnchor, wiListL2);
                    changed = true;
                }

                const wiListSetAnchor = `                worldInfoMetaCache.set(filePath, { mtimeMs: st.mtimeMs, size: st.size, meta: fileData });\n                return fileData;`;
                if (out.includes(wiListSetAnchor) && !out.includes('stSqliteStore.putWorldInfoMeta(')) {
                    out = out.replace(
                        wiListSetAnchor,
                        `                worldInfoMetaCache.set(filePath, { mtimeMs: st.mtimeMs, size: st.size, meta: fileData });\n                const _hasThScript = fileContents.includes('"tavern_helper"') && fileContents.includes('"scripts"');\n                stSqliteStore.putWorldInfoMeta(filePath, st.mtimeMs, st.size, fileData, _hasThScript);\n                return fileData;`,
                    );
                    changed = true;
                }

                // Sync deletes whenever worldInfoMetaCache.delete(...) runs
                const beforeDel = out;
                out = out.replace(/worldInfoMetaCache\.delete\(([^)]+)\);(?!\s*stSqliteStore)/g, (m, arg) => {
                    if (arg.includes('.keys().next()')) return m;
                    return `worldInfoMetaCache.delete(${arg}); stSqliteStore.deleteWorldInfoMeta(${arg});`;
                });
                if (out !== beforeDel) changed = true;

                if (!changed) return { status: 'incompatible' };
                if (!isCoreHookApplied('patch_sqlite_index', 'src/endpoints/worldinfo.js', out)) {
                    return { status: 'incompatible', reason: 'Thiếu sub-hook bắt buộc trong src/endpoints/worldinfo.js' };
                }
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_sqlite_index', 'src/endpoints/worldinfo.js', rWi, 'worldinfo.js (worldinfo_meta + FTS5 Cross-Search + API SQLite)', appliedParts, failedParts);

            // D. src/endpoints/tokenizers.js — token_cache L2 persistent index (with stable per-model IDs across reboots!)
            const tokPath = path.join(stPath, 'src/endpoints/tokenizers.js');
            const rTok = await patchJsFile(backup, tokPath, (src) => {
                if (isCoreHookApplied('patch_sqlite_index', 'src/endpoints/tokenizers.js', src)) {
                    return { status: 'already_applied' };
                }
                if (!src.includes('function getTokenCache(key)')) {
                    return { status: 'incompatible' };
                }
                let out = src;
                let changed = false;

                if (!out.includes("from '../st-sqlite-store.js'")) {
                    out = out.replace("import fs from 'node:fs';", "import fs from 'node:fs';\nimport { stSqliteStore } from '../st-sqlite-store.js';");
                    changed = true;
                }

                // 1. Attach stable cross-reboot model identifier on SentencePieceTokenizer & WebTokenizer
                const tokCtorOld = `    constructor(model, fallbackModel) {\n        this.#model = model;\n        this.#fallbackModel = fallbackModel;\n    }`;
                const tokCtorNew = `    constructor(model, fallbackModel) {\n        this.#model = model;\n        this.#fallbackModel = fallbackModel;\n        this._stTokModel = (this.constructor?.name || 'tok') + ':' + path.basename(String(model || 'unknown'));\n    }`;
                if (out.includes(tokCtorOld) && !out.includes('this._stTokModel')) {
                    out = out.replaceAll(tokCtorOld, tokCtorNew);
                    changed = true;
                }

                // 2. Make getSpTokenizerId return stable _stTokModel (or ephemeral 'mem:' prefix that never touches SQLite)
                const oldGetSpId = `function getSpTokenizerId(tok) {\n    if (!tok || typeof tok !== 'object') return 0;\n    let id = spTokenizerIds.get(tok);\n    if (!id) { id = spTokenizerSeq++; spTokenizerIds.set(tok, id); }\n    return id;\n}`;
                const newGetSpId = `function getSpTokenizerId(tok) {\n    if (!tok || typeof tok !== 'object') return 'mem:0';\n    if (typeof tok._stTokModel === 'string' && tok._stTokModel.length > 0) return tok._stTokModel;\n    let id = spTokenizerIds.get(tok);\n    if (!id) { id = 'mem:' + (spTokenizerSeq++); spTokenizerIds.set(tok, id); }\n    return id;\n}`;
                if (out.includes(oldGetSpId)) {
                    out = out.replace(oldGetSpId, newGetSpId);
                    changed = true;
                }

                // 3. Use stable spId directly instead of 'sp' + spId
                if (out.includes("makeTokenCacheKey('sp' + spId,")) {
                    out = out.replaceAll("makeTokenCacheKey('sp' + spId,", 'makeTokenCacheKey(String(spId),');
                    changed = true;
                }

                // 4. Guard SQLite reads/writes so ephemeral 'mem:' keys stay RAM-only
                const oldGetTokRam = `function getTokenCache(key) {\n    if (tokenCountLruMax <= 0) return undefined;\n    if (!tokenCountLruCache.has(key)) {\n        tokCacheMisses++;\n        return undefined;\n    }\n    tokCacheHits++;\n    const val = tokenCountLruCache.get(key);\n    tokenCountLruCache.delete(key);\n    tokenCountLruCache.set(key, val);\n    return val;\n}`;
                const oldGetTokSqlV1 = `    const _sqlTok = stSqliteStore.getTokenCount(key);\n    if (_sqlTok !== undefined) {`;
                const newGetTok = `function getTokenCache(key) {\n    if (tokenCountLruMax <= 0) return undefined;\n    if (tokenCountLruCache.has(key)) {\n        tokCacheHits++;\n        const val = tokenCountLruCache.get(key);\n        tokenCountLruCache.delete(key);\n        tokenCountLruCache.set(key, val);\n        return val;\n    }\n    const _sqlTok = !String(key).startsWith('mem:') ? stSqliteStore.getTokenCount(key) : undefined;\n    if (_sqlTok !== undefined) {\n        tokCacheHits++;\n        while (tokenCountLruCache.size >= tokenCountLruMax && tokenCountLruCache.size > 0) {\n            tokenCountLruCache.delete(tokenCountLruCache.keys().next().value);\n        }\n        tokenCountLruCache.set(key, _sqlTok);\n        return _sqlTok;\n    }\n    tokCacheMisses++;\n    return undefined;\n}`;
                if (out.includes(oldGetTokRam)) {
                    out = out.replace(oldGetTokRam, newGetTok);
                    changed = true;
                } else if (out.includes(oldGetTokSqlV1)) {
                    out = out.replace(oldGetTokSqlV1, `    const _sqlTok = !String(key).startsWith('mem:') ? stSqliteStore.getTokenCount(key) : undefined;\n    if (_sqlTok !== undefined) {`);
                    changed = true;
                }

                const oldSetTokRam = `function setTokenCache(key, val) {\n    if (tokenCountLruMax <= 0) return;\n    while (tokenCountLruCache.size >= tokenCountLruMax && tokenCountLruCache.size > 0) {\n        tokenCountLruCache.delete(tokenCountLruCache.keys().next().value);\n    }\n    tokenCountLruCache.set(key, val);\n}`;
                const oldSetTokSqlV1 = `    tokenCountLruCache.set(key, val);\n    stSqliteStore.putTokenCount(key, val);\n}`;
                const newSetTok = `function setTokenCache(key, val) {\n    if (tokenCountLruMax <= 0) return;\n    while (tokenCountLruCache.size >= tokenCountLruMax && tokenCountLruCache.size > 0) {\n        tokenCountLruCache.delete(tokenCountLruCache.keys().next().value);\n    }\n    tokenCountLruCache.set(key, val);\n    if (!String(key).startsWith('mem:')) stSqliteStore.putTokenCount(key, val);\n}`;
                if (out.includes(oldSetTokRam)) {
                    out = out.replace(oldSetTokRam, newSetTok);
                    changed = true;
                } else if (out.includes(oldSetTokSqlV1)) {
                    out = out.replace(oldSetTokSqlV1, `    tokenCountLruCache.set(key, val);\n    if (!String(key).startsWith('mem:')) stSqliteStore.putTokenCount(key, val);\n}`);
                    changed = true;
                }

                if (!changed) return { status: 'incompatible' };
                if (!isCoreHookApplied('patch_sqlite_index', 'src/endpoints/tokenizers.js', out)) {
                    return { status: 'incompatible', reason: 'Thiếu sub-hook bắt buộc trong src/endpoints/tokenizers.js' };
                }
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_sqlite_index', 'src/endpoints/tokenizers.js', rTok, 'tokenizers.js (token_cache bền vững định danh chuẩn theo model)', appliedParts, failedParts);

            // E. src/endpoints/characters.js — Phase 2 char_shallow persistent index
            const charsPath = path.join(stPath, 'src/endpoints/characters.js');
            const rChars = await patchJsFile(backup, charsPath, (src) => {
                if (isCoreHookApplied('patch_sqlite_index', 'src/endpoints/characters.js', src)) {
                    return { status: 'already_applied' };
                }
                if (!src.includes('if (shallow && shallowCache.has(cacheKey))')) {
                    return { status: 'incompatible' };
                }
                let out = src;
                let changed = false;

                if (!out.includes("from '../st-sqlite-store.js'")) {
                    out = out.replace("import fs from 'node:fs';", "import fs from 'node:fs';\nimport { stSqliteStore } from '../st-sqlite-store.js';");
                    changed = true;
                }

                const l1CharAnchor = `        if (shallow && shallowCache.has(cacheKey)) {\n            const cachedShallow = shallowCache.get(cacheKey);\n            const { chatSize, dateLastChat } = calculateChatSize(chatsDirectory);\n            return {\n                ...cachedShallow,\n                chat_size: chatSize,\n                date_last_chat: dateLastChat,\n            };\n        }\n\n        const imgData = await readCharacterData(imgFile);`;
                const l2CharBlock = `        if (shallow && shallowCache.has(cacheKey)) {\n            const cachedShallow = shallowCache.get(cacheKey);\n            const { chatSize, dateLastChat } = calculateChatSize(chatsDirectory);\n            return {\n                ...cachedShallow,\n                chat_size: chatSize,\n                date_last_chat: dateLastChat,\n            };\n        }\n        if (shallow && stSqliteStore.available) {\n            try {\n                const _cs = fs.statSync(imgFile);\n                const _sqlChar = stSqliteStore.getCharShallow(imgFile, _cs.mtimeMs, _cs.size);\n                if (_sqlChar) {\n                    shallowCache.set(cacheKey, _sqlChar);\n                    const { chatSize, dateLastChat } = calculateChatSize(chatsDirectory);\n                    return {\n                        ..._sqlChar,\n                        chat_size: chatSize,\n                        date_last_chat: dateLastChat,\n                    };\n                }\n            } catch {}\n        }\n\n        const imgData = await readCharacterData(imgFile);`;
                if (out.includes(l1CharAnchor) && !out.includes('stSqliteStore.getCharShallow(')) {
                    out = out.replace(l1CharAnchor, l2CharBlock);
                    changed = true;
                }

                const setCharAnchor = `        const shallowObj = toShallow(character);\n        shallowCache.set(cacheKey, shallowObj);\n        return shallow ? shallowObj : character;`;
                if (out.includes(setCharAnchor) && !out.includes('stSqliteStore.putCharShallow(')) {
                    out = out.replace(
                        setCharAnchor,
                        `        const shallowObj = toShallow(character);\n        shallowCache.set(cacheKey, shallowObj);\n        stSqliteStore.putCharShallow(imgFile, charStat.mtimeMs, charStat.size, shallowObj);\n        return shallow ? shallowObj : character;`,
                    );
                    changed = true;
                }

                // v13.0.0: Skip redundant node-persist disk reads/writes when SQLite L2 is ready (preserving fallback)
                if (!out.includes('_stSkipDiskCacheWhenSqlV13')) {
                    const oldReadFn = `async function readCharacterData(inputFile, inputFormat = 'png') {\n    const cacheKey = getCacheKey(inputFile);\n    if (memoryCache.has(cacheKey)) {\n        return memoryCache.get(cacheKey);\n    }\n    if (useDiskCache) {\n        try {\n            const cache = await diskCache.instance();\n            const cachedData = await cache.getItem(cacheKey);\n            if (cachedData) {\n                memoryCache.set(cacheKey, cachedData);\n                return cachedData;\n            }\n        } catch (error) {\n            console.warn('Error while reading from disk cache:', error);\n        }\n    }\n\n    const result = await parse(inputFile, inputFormat);\n    !isAndroid && memoryCache.set(cacheKey, result);\n    if (useDiskCache) {`;
                    const oldReadFnNoGuard = oldReadFn.replace('!isAndroid && memoryCache.set', 'memoryCache.set');
                    const newReadFn = `// [ST-LagFix v13.0.0] _stSkipDiskCacheWhenSqlV13\nasync function readCharacterData(inputFile, inputFormat = 'png', skipDiskCache = false) {\n    const cacheKey = getCacheKey(inputFile);\n    if (memoryCache.has(cacheKey)) {\n        return memoryCache.get(cacheKey);\n    }\n    if (useDiskCache && !skipDiskCache) {\n        try {\n            const cache = await diskCache.instance();\n            const cachedData = await cache.getItem(cacheKey);\n            if (cachedData) {\n                memoryCache.set(cacheKey, cachedData);\n                return cachedData;\n            }\n        } catch (error) {\n            console.warn('Error while reading from disk cache:', error);\n        }\n    }\n\n    const result = await parse(inputFile, inputFormat);\n    !isAndroid && memoryCache.set(cacheKey, result);\n    if (useDiskCache && !skipDiskCache) {`;
                    const newReadFnNoGuard = newReadFn.replace(
                        '!isAndroid && memoryCache.set(cacheKey, result);',
                        "(typeof isAndroid === 'undefined' ? process.platform !== 'android' : !isAndroid) && memoryCache.set(cacheKey, result);",
                    );
                    if (out.includes(oldReadFn)) {
                        out = out.replace(oldReadFn, () => newReadFn);
                        changed = true;
                    } else if (out.includes(oldReadFnNoGuard)) {
                        out = out.replace(oldReadFnNoGuard, () => newReadFnNoGuard);
                        changed = true;
                    }
                    const oldProcRead = `        const imgData = await readCharacterData(imgFile);\n        if (imgData === undefined) throw new Error('Failed to read character file');`;
                    const newProcRead = `        const imgData = await readCharacterData(imgFile, 'png', Boolean(shallow && stSqliteStore?.available));\n        if (imgData === undefined) throw new Error('Failed to read character file');`;
                    if (out.includes(oldProcRead)) {
                        out = out.replace(oldProcRead, () => newProcRead);
                        changed = true;
                    }
                }

                const delCharBlock = `            for (const key of shallowCache.keys()) {\n                if (key.startsWith(inputFile)) {\n                    shallowCache.delete(key);\n                }\n            }`;
                if (out.includes(delCharBlock) && !out.includes('stSqliteStore.deleteCharShallow(inputFile)')) {
                    out = out.replace(delCharBlock, `${delCharBlock}\n            stSqliteStore.deleteCharShallow(inputFile);`);
                    changed = true;
                }

                // Skip redundant node-persist init/checks/writes in prewarmCharactersMultiCore when SQLite L2 is ready
                const oldPrewarmCache = `        const cache = useDiskCache ? await diskCache.instance() : null;`;
                const newPrewarmCache = `        const _stSqlCharReady = typeof stSqliteStore !== 'undefined' && stSqliteStore?.available;\n        const cache = (useDiskCache && !_stSqlCharReady) ? await diskCache.instance() : null;`;
                if (out.includes(oldPrewarmCache) && !out.includes('const _stSqlCharReady =')) {
                    out = out.replace(oldPrewarmCache, () => newPrewarmCache);
                    changed = true;
                }

                // Also skip already-indexed cards in prewarmCharactersMultiCore when useShallowCharacters is active
                const prewarmSkipAnchor = `            if (typeof shallowCache !== 'undefined' && useShallowCharacters && shallowCache.has(cacheKey)) continue;`;
                if (out.includes(prewarmSkipAnchor) && !out.includes('stSqliteStore.getCharShallow(filePath')) {
                    out = out.replace(
                        prewarmSkipAnchor,
                        `${prewarmSkipAnchor}\n            if (useShallowCharacters && stSqliteStore.available) {\n                try {\n                    const _ps = fs.statSync(filePath);\n                    if (stSqliteStore.getCharShallow(filePath, _ps.mtimeMs, _ps.size)) continue;\n                } catch {}\n            }`,
                    );
                    changed = true;
                }

                if (!changed) return { status: 'incompatible' };
                if (!isCoreHookApplied('patch_sqlite_index', 'src/endpoints/characters.js', out)) {
                    return { status: 'incompatible', reason: 'Thiếu sub-hook bắt buộc trong src/endpoints/characters.js' };
                }
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_sqlite_index', 'src/endpoints/characters.js', rChars, 'characters.js (char_shallow bền vững)', appliedParts, failedParts);

            // F. src/endpoints/settings.js & presets.js — Phase 4B preset_meta persistent validation cache
            const settingsEpPath = path.join(stPath, 'src/endpoints/settings.js');
            const rSetSql = await patchJsFile(backup, settingsEpPath, (src) => {
                if (src.includes('stSqliteStore.putPresetMeta(')) return { status: 'already_applied' };
                const presetCacheAnchor = `                            raw = fs.readFileSync(fullPath, 'utf-8');\n                            JSON.parse(raw);\n                            setCappedMap(presetFileCache, fullPath, { mtimeMs: st.mtimeMs, size: st.size, raw });`;
                if (!src.includes(presetCacheAnchor)) return { status: 'incompatible' };
                let out = src;
                if (!out.includes("from '../st-sqlite-store.js'")) {
                    out = out.replace("import fs from 'node:fs';", "import fs from 'node:fs';\nimport { stSqliteStore } from '../st-sqlite-store.js';");
                }
                out = out.replace(
                    presetCacheAnchor,
                    `                            raw = fs.readFileSync(fullPath, 'utf-8');\n                            if (!stSqliteStore.getPresetMeta(fullPath, st.mtimeMs, st.size)) {\n                                JSON.parse(raw);\n                                stSqliteStore.putPresetMeta(fullPath, st.mtimeMs, st.size, name, true);\n                            }\n                            setCappedMap(presetFileCache, fullPath, { mtimeMs: st.mtimeMs, size: st.size, raw });`,
                );
                return { status: 'applied', content: out };
            });
            recordHookOutcome('patch_sqlite_index', 'src/endpoints/settings.js', rSetSql, 'settings.js (preset_meta bền vững)', appliedParts, failedParts);
        }

        if (failedParts.length > 0) {
            results.push({ id: 'patch_sqlite_index', status: 'failed', message: failedParts.join('; ') });
        } else if (appliedParts.length > 0) {
            results.push({ id: 'patch_sqlite_index', status: 'applied', message: `Đã bật Index SQLite L2 + Vault zstd + FTS5 (GĐ 1–4): ${appliedParts.join(', ')}.` });
        } else {
            results.push({ id: 'patch_sqlite_index', status: 'skipped', message: 'Index SQLite L2 đã được bật sẵn hoặc file khác chuẩn.' });
        }
    }
}

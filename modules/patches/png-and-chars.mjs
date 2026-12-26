// @ts-check
import path from 'node:path';
import { deployTemplateSidecars, patchJsFile, readTemplateText } from '../patch-primitives.mjs';
import { CORE_PATCH_SIDECARS, isCoreHookApplied } from '../core-patch-specs.mjs';
import { findFunctionBlock, tokenizeJs } from '../structural-patcher.mjs';

/**
 * Applies PNG SIMD encoder/parser, Quick Replies st-list, character caches, and multi-core PNG card worker patches.
 * @param {{
 *   stPath: string,
 *   selected: Set<string>,
 *   backup: import('../patch-primitives.mjs').BackupSession,
 *   results: import('../patcher.mjs').PatchOutcome[],
 *   incompatibleFiles: import('../patcher.mjs').IncompatibleHookInfo[],
 *   options?: import('../patcher.mjs').ApplyOptimizationsOptions,
 * }} ctx
 * @returns {Promise<void>}
 */
export async function applyPngAndCharsPatches(ctx) {
    const { stPath, selected, backup, results, incompatibleFiles } = ctx;
    const forceOverwrite = Boolean(ctx.options?.forceOverwrite || ctx.options?.forceCleanReinstall);
    // =========================================================================
    // 9. Core Patch: PNG SIMD zlib.crc32 + Zero-Copy Buffer
    // =========================================================================
    if (selected.has('patch_png_simd')) {
        const encTpl = readTemplateText('templates/st-png-encode.js');
        const prsTpl = readTemplateText('templates/st-character-card-parser.js');
        if (!encTpl || !prsTpl) {
            results.push({ id: 'patch_png_simd', status: 'failed', message: 'Thiếu template templates/st-png-encode.js hoặc templates/st-character-card-parser.js.' });
        } else {
            const encPath = path.join(stPath, 'src/png/encode.js');
            const prsPath = path.join(stPath, 'src/character-card-parser.js');
            const encNorm = encTpl.replace(/\r\n/g, '\n');
            const prsNorm = prsTpl.replace(/\r\n/g, '\n');
            const r1 = await patchJsFile(backup, encPath, (src) => {
                if (!forceOverwrite && isCoreHookApplied('patch_png_simd', 'src/png/encode.js', src) && src.replace(/\r\n/g, '\n') === encNorm) {
                    return { status: 'already_applied' };
                }
                if (!src.includes('export default function encode')) return { status: 'incompatible' };
                return { status: 'applied', content: encTpl };
            }, { forceWrite: forceOverwrite });
            const r2 = await patchJsFile(backup, prsPath, (src) => {
                if (!forceOverwrite && isCoreHookApplied('patch_png_simd', 'src/character-card-parser.js', src) && src.replace(/\r\n/g, '\n') === prsNorm) {
                    return { status: 'already_applied' };
                }
                if (!src.includes('export const read') || !src.includes('export const write')) return { status: 'incompatible' };
                return { status: 'applied', content: prsTpl };
            }, { forceWrite: forceOverwrite });
            const failed = [r1, r2].find(r => r.status === 'failed');
            if (r1.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_png_simd', rel: 'src/png/encode.js', needle: 'export default function encode' });
            if (r2.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_png_simd', rel: 'src/character-card-parser.js', needle: 'export const read / write' });
            if (failed) {
                results.push({ id: 'patch_png_simd', status: 'failed', message: failed.reason || 'Patch failed' });
            } else if (r1.changed || r2.changed) {
                results.push({ id: 'patch_png_simd', status: 'applied', message: 'Đã nâng cấp PNG encoder & parser sang SIMD zlib.crc32 + zero-copy Buffer.' });
            } else if (r1.status === 'incompatible' || r2.status === 'incompatible') {
                results.push({ id: 'patch_png_simd', status: 'skipped', message: 'Phiên bản file PNG khác chuẩn — bỏ qua để đảm bảo an toàn.' });
            } else {
                results.push({ id: 'patch_png_simd', status: 'skipped', message: 'Bản vá PNG SIMD đã được áp dụng trước đó.' });
            }
        }
    }
    // =========================================================================
    // 11. Core Patch: Quick Replies plugin-first /api/plugins/st-lagfix-server/quick-replies-list + native fallback
    // =========================================================================
    if (selected.has('patch_quickreply_list')) {
        const qrCliPath = path.join(stPath, 'public/scripts/extensions/quick-reply/index.js');

        const rCli = await patchJsFile(backup, qrCliPath, (src) => {
            if (isCoreHookApplied('patch_quickreply_list', 'public/scripts/extensions/quick-reply/index.js', src)) return { status: 'already_applied' };

            const newBodyPrefix = `\n    let response = null;\n    let payload = null;\n    for (const _stQrEp of ['/api/plugins/st-lagfix-server/quick-replies-list', '/api/settings/get']) {\n        try {\n            response = await fetch(_stQrEp, {\n                method: 'POST',\n                headers: getRequestHeaders(),\n                body: JSON.stringify({}),\n            });\n            payload = response && response.ok ? await response.json().catch(() => null) : null;\n            if (payload && Array.isArray(payload.quickReplyPresets)) break;\n        } catch {}\n    }\n\n    if (response && response.ok && payload) {\n        const setList = payload.quickReplyPresets ?? [];`;
            const newBlock = `const loadSets = async () => {${newBodyPrefix}`;

            const oldV13Block = `const loadSets = async () => {\n    let response = null;\n    let payload = null;\n    for (const _stQrEp of ['/api/plugins/st-lagfix-server/quick-replies-list', '/api/quick-replies/st-list', '/api/settings/get']) {\n        try {\n            response = await fetch(_stQrEp, {\n                method: 'POST',\n                headers: getRequestHeaders(),\n                body: JSON.stringify({}),\n            });\n            payload = response && response.ok ? await response.json().catch(() => null) : null;\n            if (payload && Array.isArray(payload.quickReplyPresets)) break;\n        } catch {}\n    }\n\n    if (response && response.ok && payload) {\n        const setList = payload.quickReplyPresets ?? [];`;

            const oldV11Block = `const loadSets = async () => {\n    let response = await fetch('/api/quick-replies/st-list', {\n        method: 'POST',\n        headers: getRequestHeaders(),\n        body: JSON.stringify({}),\n    });\n    let payload = response.ok ? await response.json().catch(() => null) : null;\n\n    if (!payload || !Array.isArray(payload.quickReplyPresets)) {\n        response = await fetch('/api/settings/get', {\n            method: 'POST',\n            headers: getRequestHeaders(),\n            body: JSON.stringify({}),\n        });\n        payload = response.ok ? await response.json().catch(() => null) : null;\n    }\n\n    if (response.ok && payload) {\n        const setList = payload.quickReplyPresets ?? [];`;

            const oldStockBlock = `const loadSets = async () => {\n    const response = await fetch('/api/settings/get', {\n        method: 'POST',\n        headers: getRequestHeaders(),\n        body: JSON.stringify({}),\n    });\n\n    if (response.ok) {\n        const setList = (await response.json()).quickReplyPresets ?? [];`;

            const oldPatchedBlock = `const loadSets = async () => {\n    let response = await fetch('/api/quick-replies/list', {\n        method: 'POST',\n        headers: getRequestHeaders(),\n        body: JSON.stringify({}),\n    });\n\n    if (!response.ok) {\n        response = await fetch('/api/settings/get', {\n            method: 'POST',\n            headers: getRequestHeaders(),\n            body: JSON.stringify({}),\n        });\n    }\n\n    if (response.ok) {\n        const setList = (await response.json()).quickReplyPresets ?? [];`;

            if (src.includes(oldV13Block)) {
                return { status: 'applied', content: src.replace(oldV13Block, newBlock) };
            }
            if (src.includes(oldV11Block)) {
                return { status: 'applied', content: src.replace(oldV11Block, newBlock) };
            }
            if (src.includes(oldPatchedBlock)) {
                return { status: 'applied', content: src.replace(oldPatchedBlock, newBlock) };
            }
            if (src.includes(oldStockBlock)) {
                return { status: 'applied', content: src.replace(oldStockBlock, newBlock) };
            }

            const fn = findFunctionBlock(src, 'loadSets');
            if (fn && fn.isAsync) {
                const setListMatch = /const\s+setList\s*=\s*(?:payload|\(\s*await\s+response\.json\(\s*\)\s*\))\.quickReplyPresets\s*\?\?\s*\[\]\s*;/.exec(fn.bodyText);
                if (setListMatch && setListMatch.index < 1500) {
                    const prefixInBody = fn.bodyText.slice(0, setListMatch.index + setListMatch[0].length);
                    if (/['"]\/api\/(?:settings\/get|quick-replies\/(?:st-)?list|plugins\/st-lagfix-server\/quick-replies-list)['"]/.test(prefixInBody)) {
                        const tokens = tokenizeJs(prefixInBody);
                        let depth = 0;
                        let balanced = true;
                        for (const tok of tokens) {
                            if (tok.type === 'punct') {
                                if (tok.value === '{') depth++;
                                else if (tok.value === '}') {
                                    depth--;
                                    if (depth < 0) {
                                        balanced = false;
                                        break;
                                    }
                                }
                            }
                        }
                        if (balanced && depth === 1) {
                            return {
                                status: 'applied',
                                content: src.slice(0, fn.bodyStart) + newBodyPrefix + src.slice(fn.bodyStart + prefixInBody.length),
                            };
                        }
                    }
                }
            }
            return { status: 'incompatible' };
        });

        if (rCli.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_quickreply_list', rel: 'public/scripts/extensions/quick-reply/index.js', needle: 'loadSets' });
        if (rCli.status === 'failed') results.push({ id: 'patch_quickreply_list', status: 'failed', message: rCli.reason || 'Patch failed' });
        else if (rCli.changed) results.push({ id: 'patch_quickreply_list', status: 'applied', message: 'Đã chuyển Quick Reply sang plugin quick-replies-list (tự fallback /api/settings/get, không vá lõi server).' });
        else results.push({ id: 'patch_quickreply_list', status: 'skipped', message: 'Quick Reply list đã tối ưu sẵn hoặc phiên bản khác chuẩn.' });
    }

    // =========================================================================
    // 12. Core Patch: Characters memoryCache + shallowCache + DiskCache.verify fix
    // =========================================================================
    if (selected.has('patch_characters_cache')) {
        const charsPath = path.join(stPath, 'src/endpoints/characters.js');
        const r = await patchJsFile(backup, charsPath, (src) => {
            let out = src;
            let didChange = false;

            // 1. Add shallowCache declaration & v5.2.0 _stCharChatCacheV52 (30s safety TTL chat size cache)
            if (!out.includes('const shallowCache = new Map();')) {
                const decl = 'const memoryCache = new MemoryLimitedMap(memoryCacheCapacity);';
                if (out.includes(decl)) {
                    out = out.replace(decl, `${decl}\nconst shallowCache = new Map();`);
                    didChange = true;
                }
            }
            if (!out.includes('_stCharChatCacheV52')) {
                const oldGetCacheKey = `function getCacheKey(inputFile) {\n    if (fs.existsSync(inputFile)) {\n        const stat = fs.statSync(inputFile);\n        return \`\${inputFile}-\${stat.mtimeMs}\`;\n    }\n\n    return inputFile;\n}`;
                const newGetCacheKey = `// [ST-LagFix v5.2.0] _stCharChatCacheV52\nfunction getCacheKey(inputFile) {\n    try {\n        const stat = fs.statSync(inputFile);\n        return \`\${inputFile}-\${stat.mtimeMs}\`;\n    } catch {\n        return inputFile;\n    }\n}`;
                if (out.includes(oldGetCacheKey)) {
                    out = out.replace(oldGetCacheKey, newGetCacheKey);
                    didChange = true;
                }

                const oldCalcChatSize = `const calculateChatSize = (charDir) => {\n    let chatSize = 0;\n    let dateLastChat = 0;\n\n    if (fs.existsSync(charDir)) {\n        const chats = fs.readdirSync(charDir);\n        if (Array.isArray(chats) && chats.length) {\n            for (const chat of chats) {\n                const chatStat = fs.statSync(path.join(charDir, chat));\n                chatSize += chatStat.size;\n                dateLastChat = Math.max(dateLastChat, chatStat.mtimeMs);\n            }\n        }\n    }\n\n    return { chatSize, dateLastChat };\n};`;
                const newCalcChatSize = `// [ST-LagFix v13.0.0] _stChatDirStatsV13\nconst _stChatDirStatsCache = new Map();\nconst _ST_CHAT_DIR_CACHE_TTL_MS = 30000;\nglobalThis.__ST_INVALIDATE_CHAR_CHAT_STATS__ = (d) => {\n    if (d) {\n        const _resolved = path.resolve(String(d));\n        _stChatDirStatsCache.delete(_resolved);\n        if (typeof stSqliteStore !== 'undefined' && stSqliteStore?.invalidateChatDirStats) {\n            try { stSqliteStore.invalidateChatDirStats(_resolved); } catch {}\n        }\n    }\n    if (typeof _stInvalidateCharAllCache === 'function') _stInvalidateCharAllCache();\n};\nconst calculateChatSize = (charDir) => {\n    const resolved = path.resolve(charDir);\n    const now = Date.now();\n    const hit = _stChatDirStatsCache.get(resolved);\n    if (hit && (now - hit.ts) < _ST_CHAT_DIR_CACHE_TTL_MS) {\n        return hit.val;\n    }\n    let dirMtimeMs = 0;\n    let dirExists = false;\n    try {\n        const dirStat = fs.statSync(resolved);\n        dirMtimeMs = dirStat.mtimeMs;\n        dirExists = dirStat.isDirectory();\n    } catch {}\n    if (dirExists && typeof stSqliteStore !== 'undefined' && stSqliteStore?.available && typeof stSqliteStore.getChatDirStats === 'function') {\n        try {\n            const sqlHit = stSqliteStore.getChatDirStats(resolved);\n            if (sqlHit && sqlHit.dir_mtime_ms === dirMtimeMs) {\n                const val = { chatSize: sqlHit.total_bytes, dateLastChat: sqlHit.date_last_chat };\n                if (_stChatDirStatsCache.size >= 4000) _stChatDirStatsCache.delete(_stChatDirStatsCache.keys().next().value);\n                _stChatDirStatsCache.set(resolved, { ts: now, val });\n                return val;\n            }\n        } catch {}\n    }\n    let chatSize = 0;\n    let dateLastChat = 0;\n    let fileCount = 0;\n    if (dirExists) {\n        try {\n            const chats = fs.readdirSync(resolved);\n            fileCount = chats.length;\n            for (let i = 0; i < chats.length; i++) {\n                try {\n                    const chatStat = fs.statSync(path.join(resolved, chats[i]));\n                    chatSize += chatStat.size;\n                    dateLastChat = Math.max(dateLastChat, chatStat.mtimeMs);\n                } catch {}\n            }\n            if (typeof stSqliteStore !== 'undefined' && stSqliteStore?.available && typeof stSqliteStore.setChatDirStats === 'function') {\n                try { stSqliteStore.setChatDirStats(resolved, dirMtimeMs, chatSize, fileCount, dateLastChat); } catch {}\n            }\n        } catch {}\n    }\n    const val = { chatSize, dateLastChat };\n    if (_stChatDirStatsCache.size >= 4000) _stChatDirStatsCache.delete(_stChatDirStatsCache.keys().next().value);\n    _stChatDirStatsCache.set(resolved, { ts: now, val });\n    return val;\n};`;
                if (out.includes(oldCalcChatSize)) {
                    out = out.replace(oldCalcChatSize, newCalcChatSize);
                    didChange = true;
                }

                const oldCharRename = `            fs.cpSync(oldChatsPath, newChatsPath, { recursive: true, filter: () => true });\n            fs.rmSync(oldChatsPath, { recursive: true, force: true });`;
                const newCharRename = `            try {\n                fs.renameSync(oldChatsPath, newChatsPath);\n            } catch {\n                fs.cpSync(oldChatsPath, newChatsPath, { recursive: true, filter: () => true });\n                fs.rmSync(oldChatsPath, { recursive: true, force: true });\n            }\n            globalThis.__ST_INVALIDATE_CHAR_CHAT_STATS__?.(oldChatsPath);\n            globalThis.__ST_INVALIDATE_CHAR_CHAT_STATS__?.(newChatsPath);`;
                if (out.includes(oldCharRename)) {
                    out = out.replace(oldCharRename, newCharRename);
                    didChange = true;
                }
            }

            if (!out.includes('_stCharAllBufCacheV6')) {
                const allHelpers = `// [ST-LagFix v6.0.0] _stCharAllBufCacheV6\nconst _stCharAllRespCache = new Map();\nlet _stCharAllEpoch = 0;\nfunction _stInvalidateCharAllCache() {\n    _stCharAllEpoch++;\n    _stCharAllRespCache.clear();\n}\nfunction _stSendCharAllBufFast(req, res, buf) {\n    res.setHeader('Content-Type', 'application/json; charset=utf-8');\n    const ip = req.socket?.remoteAddress || '';\n    const isLoopback = !req.headers['x-forwarded-for'] && (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1');\n    if (isLoopback) {\n        res.statusCode = 200;\n        res.setHeader('Content-Length', buf.length);\n        return res.end(buf);\n    }\n    return res.send(buf);\n}\n`;
                const shallowAnchor = 'const shallowCache = new Map();';
                if (out.includes(shallowAnchor)) {
                    out = out.replace(shallowAnchor, shallowAnchor + '\n' + allHelpers);
                    didChange = true;
                }
                const oldStatsInv = `globalThis.__ST_INVALIDATE_CHAR_CHAT_STATS__ = (d) => {\n    if (d) _stChatDirStatsCache.delete(path.resolve(String(d)));\n};`;
                const newStatsInv = `globalThis.__ST_INVALIDATE_CHAR_CHAT_STATS__ = (d) => {\n    if (d) _stChatDirStatsCache.delete(path.resolve(String(d)));\n    if (typeof _stInvalidateCharAllCache === 'function') _stInvalidateCharAllCache();\n};`;
                if (out.includes(oldStatsInv)) {
                    out = out.replace(oldStatsInv, newStatsInv);
                    didChange = true;
                }
                const writeAnchor = `        // Reset the cache\n        for (const key of memoryCache.keys()) {`;
                if (out.includes(writeAnchor) && !out.includes(`_stInvalidateCharAllCache();\n${writeAnchor}`)) {
                    out = out.replace(writeAnchor, `        _stInvalidateCharAllCache();\n${writeAnchor}`);
                    didChange = true;
                }
                const delUnlinkAnchor = '    fs.unlinkSync(avatarPath);\n    invalidateThumbnail(';
                if (out.includes(delUnlinkAnchor)) {
                    out = out.replace(delUnlinkAnchor, '    fs.unlinkSync(avatarPath);\n    _stInvalidateCharAllCache();\n    invalidateThumbnail(');
                    didChange = true;
                }
                const dupCopyAnchor = '        fs.copyFileSync(filename, newFilename);';
                if (out.includes(dupCopyAnchor)) {
                    out = out.replace(dupCopyAnchor, '        fs.copyFileSync(filename, newFilename);\n        _stInvalidateCharAllCache();');
                    didChange = true;
                }
                const allRouteTopOld = `router.post('/all', async function (request, response) {\n    try {\n        const files = fs.readdirSync(request.user.directories.characters);`;
                const allRouteTopNew = `router.post('/all', async function (request, response) {\n    try {\n        const _stCharDir = request.user.directories.characters;\n        let _stCharDirMtime = 0;\n        try { _stCharDirMtime = fs.statSync(_stCharDir).mtimeMs; } catch {}\n        const _stAllCacheKey = \`\${request.user?.profile?.handle || 'default'}|\${_stCharDir}|\${useShallowCharacters ? 1 : 0}|\${_stCharDirMtime}|\${_stCharAllEpoch}\`;\n        const _stAllHit = _stCharAllRespCache.get(_stAllCacheKey);\n        if (_stAllHit) {\n            return _stSendCharAllBufFast(request, response, _stAllHit);\n        }\n        const files = fs.readdirSync(_stCharDir);`;
                const allRouteBotOld = `        const data = (await Promise.all(processingPromises)).filter(c => c.name);\n        return response.send(data);`;
                const allRouteBotNew = `        const data = (await Promise.all(processingPromises)).filter(c => c.name);\n        const _stAllBuf = Buffer.from(JSON.stringify(data), 'utf8');\n        if (_stCharAllRespCache.size >= 4) _stCharAllRespCache.delete(_stCharAllRespCache.keys().next().value);\n        _stCharAllRespCache.set(_stAllCacheKey, _stAllBuf);\n        return _stSendCharAllBufFast(request, response, _stAllBuf);`;
                if (out.includes(allRouteTopOld) && out.includes(allRouteBotOld)) {
                    out = out.replace(allRouteTopOld, allRouteTopNew).replace(allRouteBotOld, allRouteBotNew);
                    didChange = true;
                }
            }

            // 3. Populate memoryCache on diskCache hit (MemoryLimitedMap strictly enforces capacity, safe on Android too)
            const oldDiskHit = `            if (cachedData) {\n                return cachedData;\n            }`;
            const newDiskHit = `            if (cachedData) {\n                memoryCache.set(cacheKey, cachedData);\n                return cachedData;\n            }`;
            if (out.includes(oldDiskHit)) {
                out = out.replace(oldDiskHit, newDiskHit);
                didChange = true;
            }

            // 4. Invalidate shallowCache inside writeCharacterData
            if (!out.includes('shallowCache.delete(key)')) {
                const anchor = `        if (useDiskCache && !Buffer.isBuffer(inputFile)) {\n            diskCache.syncQueue.add(request.user.profile.handle);\n        }`;
                const replacement = `        if (!Buffer.isBuffer(inputFile)) {\n            for (const key of shallowCache.keys()) {\n                if (key.startsWith(inputFile)) {\n                    shallowCache.delete(key);\n                }\n            }\n        }\n        ${anchor.trimStart()}`;
                if (out.includes(anchor)) {
                    out = out.replace(anchor, replacement);
                    didChange = true;
                }
            }

            // 5. Use shallowCache in processCharacter (supports BOTH ST v1.14 bracket notation and ST v1.15–v1.19+ dot notation)
            if (!out.includes('if (shallow && shallowCache.has(cacheKey))')) {
                const oldProcV14 = `const processCharacter = async (item, directories, { shallow }) => {\n    try {\n        const imgFile = path.join(directories.characters, item);\n        const imgData = await readCharacterData(imgFile);\n        if (imgData === undefined) throw new Error('Failed to read character file');\n\n        let jsonObject = getCharaCardV2(JSON.parse(imgData), directories, false);\n        jsonObject.avatar = item;\n        const character = jsonObject;\n        character['json_data'] = imgData;\n        const charStat = fs.statSync(path.join(directories.characters, item));\n        character['date_added'] = charStat.ctimeMs;\n        character['create_date'] = jsonObject['create_date'] || humanizedISO8601DateTime(charStat.ctimeMs);\n        const chatsDirectory = path.join(directories.chats, item.replace('.png', ''));\n\n        const { chatSize, dateLastChat } = calculateChatSize(chatsDirectory);\n        character['chat_size'] = chatSize;\n        character['date_last_chat'] = dateLastChat;\n        character['data_size'] = calculateDataSize(jsonObject?.data);\n        return shallow ? toShallow(character) : character;\n    }`;
                const newProcV14 = `const processCharacter = async (item, directories, { shallow }) => {\n    try {\n        const imgFile = path.join(directories.characters, item);\n        const cacheKey = getCacheKey(imgFile);\n        const chatsDirectory = path.join(directories.chats, item.replace('.png', ''));\n\n        if (shallow && shallowCache.has(cacheKey)) {\n            const cachedShallow = shallowCache.get(cacheKey);\n            const { chatSize, dateLastChat } = calculateChatSize(chatsDirectory);\n            return {\n                ...cachedShallow,\n                chat_size: chatSize,\n                date_last_chat: dateLastChat,\n            };\n        }\n\n        const imgData = await readCharacterData(imgFile);\n        if (imgData === undefined) throw new Error('Failed to read character file');\n\n        let jsonObject = getCharaCardV2(JSON.parse(imgData), directories, false);\n        jsonObject.avatar = item;\n        const character = jsonObject;\n        character['json_data'] = imgData;\n        const charStat = fs.statSync(imgFile);\n        character['date_added'] = charStat.ctimeMs;\n        character['create_date'] = jsonObject['create_date'] || humanizedISO8601DateTime(charStat.ctimeMs);\n\n        const { chatSize, dateLastChat } = calculateChatSize(chatsDirectory);\n        character['chat_size'] = chatSize;\n        character['date_last_chat'] = dateLastChat;\n        character['data_size'] = calculateDataSize(jsonObject?.data);\n        const shallowObj = toShallow(character);\n        shallowCache.set(cacheKey, shallowObj);\n        return shallow ? shallowObj : character;\n    }`;

                const oldProcV19 = `const processCharacter = async (item, directories, { shallow }) => {\n    try {\n        const imgFile = path.join(directories.characters, item);\n        const imgData = await readCharacterData(imgFile);\n        if (imgData === undefined) throw new Error('Failed to read character file');\n\n        let jsonObject = getCharaCardV2(JSON.parse(imgData), directories, false);\n        jsonObject.avatar = item;\n        const character = jsonObject;\n        character.json_data = imgData;\n        const charStat = fs.statSync(path.join(directories.characters, item));\n        character.date_added = charStat.ctimeMs;\n        character.create_date = jsonObject.create_date || new Date(Math.round(charStat.ctimeMs)).toISOString();\n        const chatsDirectory = path.join(directories.chats, item.replace('.png', ''));\n\n        const { chatSize, dateLastChat } = calculateChatSize(chatsDirectory);\n        character.chat_size = chatSize;\n        character.date_last_chat = dateLastChat;\n        character.data_size = calculateDataSize(jsonObject?.data);\n        return shallow ? toShallow(character) : character;\n    }`;
                const newProcV19 = `const processCharacter = async (item, directories, { shallow }) => {\n    try {\n        const imgFile = path.join(directories.characters, item);\n        const cacheKey = getCacheKey(imgFile);\n        const chatsDirectory = path.join(directories.chats, item.replace('.png', ''));\n\n        if (shallow && shallowCache.has(cacheKey)) {\n            const cachedShallow = shallowCache.get(cacheKey);\n            const { chatSize, dateLastChat } = calculateChatSize(chatsDirectory);\n            return {\n                ...cachedShallow,\n                chat_size: chatSize,\n                date_last_chat: dateLastChat,\n            };\n        }\n\n        const imgData = await readCharacterData(imgFile);\n        if (imgData === undefined) throw new Error('Failed to read character file');\n\n        let jsonObject = getCharaCardV2(JSON.parse(imgData), directories, false);\n        jsonObject.avatar = item;\n        const character = jsonObject;\n        character.json_data = imgData;\n        const charStat = fs.statSync(imgFile);\n        character.date_added = charStat.ctimeMs;\n        character.create_date = jsonObject.create_date || new Date(Math.round(charStat.ctimeMs)).toISOString();\n\n        const { chatSize, dateLastChat } = calculateChatSize(chatsDirectory);\n        character.chat_size = chatSize;\n        character.date_last_chat = dateLastChat;\n        character.data_size = calculateDataSize(jsonObject?.data);\n        const shallowObj = toShallow(character);\n        shallowCache.set(cacheKey, shallowObj);\n        return shallow ? shallowObj : character;\n    }`;

                if (out.includes(oldProcV14)) {
                    out = out.replace(oldProcV14, newProcV14);
                    didChange = true;
                } else if (out.includes(oldProcV19)) {
                    out = out.replace(oldProcV19, newProcV19);
                    didChange = true;
                }
            }

            // 6. v11.4.0: Single character cache invalidation seam across writeCharacterData, /delete, /duplicate & /rename
            if (!out.includes('_stInvalidateCharCachesV114')) {
                const invFnAnchor = `function _stInvalidateCharAllCache() {\n    _stCharAllEpoch++;\n    _stCharAllRespCache.clear();\n}`;
                const invFnBlock = `${invFnAnchor}\n// [ST-LagFix v11.4.0] _stInvalidateCharCachesV114\nfunction _stInvalidateCharacterCaches(filePath, { removeDisk = false } = {}) {\n    _stInvalidateCharAllCache();\n    const target = filePath ? String(filePath) : '';\n    if (target) {\n        for (const key of memoryCache.keys()) {\n            if (key.startsWith(target)) memoryCache.delete(key);\n        }\n        for (const key of shallowCache.keys()) {\n            if (key.startsWith(target)) shallowCache.delete(key);\n        }\n        if (typeof stSqliteStore !== 'undefined' && stSqliteStore?.deleteCharShallow) {\n            try { stSqliteStore.deleteCharShallow(target); } catch {}\n        }\n        if (removeDisk && typeof useDiskCache !== 'undefined' && useDiskCache && typeof diskCache?.instance === 'function') {\n            return diskCache.instance()\n                .then((_dc) => _dc.removeItem(getCacheKey(target)).catch(() => {}))\n                .catch(() => {});\n        }\n    }\n    return undefined;\n}`;
                if (out.includes(invFnAnchor) && !out.includes('function _stInvalidateCharacterCaches(')) {
                    out = out.replace(invFnAnchor, invFnBlock);
                    didChange = true;
                }

                const delOld = '    fs.unlinkSync(avatarPath);\n    _stInvalidateCharAllCache();\n    invalidateThumbnail(';
                const delVanilla = '    fs.unlinkSync(avatarPath);\n    invalidateThumbnail(';
                const delNew = '    fs.unlinkSync(avatarPath);\n    _stInvalidateCharacterCaches(avatarPath);\n    invalidateThumbnail(';
                if (out.includes(delOld)) {
                    out = out.replace(delOld, delNew);
                    didChange = true;
                } else if (out.includes(delVanilla)) {
                    out = out.replace(delVanilla, delNew);
                    didChange = true;
                }

                const dupOld = '        fs.copyFileSync(filename, newFilename);\n        _stInvalidateCharAllCache();';
                const dupVanilla = '        fs.copyFileSync(filename, newFilename);';
                const dupNew = '        fs.copyFileSync(filename, newFilename);\n        _stInvalidateCharacterCaches(newFilename);';
                if (out.includes(dupOld)) {
                    out = out.replace(dupOld, dupNew);
                    didChange = true;
                } else if (out.includes(dupVanilla)) {
                    out = out.replace(dupVanilla, dupNew);
                    didChange = true;
                }

                const renOld = '        fs.unlinkSync(oldAvatarPath);';
                const renNew = '        fs.unlinkSync(oldAvatarPath);\n        _stInvalidateCharacterCaches(oldAvatarPath);\n        _stInvalidateCharacterCaches(newAvatarPath);';
                if (out.includes(renOld) && !out.includes('_stInvalidateCharacterCaches(oldAvatarPath)')) {
                    out = out.replace(renOld, renNew);
                    didChange = true;
                }

                const postWriteRepl = `        writeFileAtomicSync(outputImagePath, outputImage);\n        // [ST-LagFix v11.4.0] _stWriteCharAllInvV1122 _stWriteCharAllInvV113 _stInvalidateCharCachesV114\n        await _stInvalidateCharacterCaches(outputImagePath, { removeDisk: true });\n        return true;`;
                const oldV113Re = /        writeFileAtomicSync\(outputImagePath, outputImage\);\r?\n        \/\/ \[ST-LagFix v11\.(?:2\.2|3\.0)\] _stWriteCharAllInvV1122[\s\S]*?        return true;/;
                const postWriteAnchor = '        writeFileAtomicSync(outputImagePath, outputImage);\n        return true;';
                if (oldV113Re.test(out)) {
                    out = out.replace(oldV113Re, () => postWriteRepl);
                    didChange = true;
                } else if (out.includes(postWriteAnchor)) {
                    out = out.replace(postWriteAnchor, () => postWriteRepl);
                    didChange = true;
                }
            }

            // 7. v13.0.0: Upgrade calculateChatSize / __ST_INVALIDATE_CHAR_CHAT_STATS__ to chat_dir_stats L2
            if (!out.includes('_stChatDirStatsV13')) {
                const legacyDirStatsRe = /const _stChatDirStatsCache = new Map\(\);[\s\S]*?const calculateChatSize = \(charDir\) => \{[\s\S]*?    return val;\n\};/;
                const v13DirStatsBlock = `// [ST-LagFix v13.0.0] _stChatDirStatsV13\nconst _stChatDirStatsCache = new Map();\nconst _ST_CHAT_DIR_CACHE_TTL_MS = 30000;\nglobalThis.__ST_INVALIDATE_CHAR_CHAT_STATS__ = (d) => {\n    if (d) {\n        const _resolved = path.resolve(String(d));\n        _stChatDirStatsCache.delete(_resolved);\n        if (typeof stSqliteStore !== 'undefined' && stSqliteStore?.invalidateChatDirStats) {\n            try { stSqliteStore.invalidateChatDirStats(_resolved); } catch {}\n        }\n    }\n    if (typeof _stInvalidateCharAllCache === 'function') _stInvalidateCharAllCache();\n};\nconst calculateChatSize = (charDir) => {\n    const resolved = path.resolve(charDir);\n    const now = Date.now();\n    const hit = _stChatDirStatsCache.get(resolved);\n    if (hit && (now - hit.ts) < _ST_CHAT_DIR_CACHE_TTL_MS) {\n        return hit.val;\n    }\n    let dirMtimeMs = 0;\n    let dirExists = false;\n    try {\n        const dirStat = fs.statSync(resolved);\n        dirMtimeMs = dirStat.mtimeMs;\n        dirExists = dirStat.isDirectory();\n    } catch {}\n    if (dirExists && typeof stSqliteStore !== 'undefined' && stSqliteStore?.available && typeof stSqliteStore.getChatDirStats === 'function') {\n        try {\n            const sqlHit = stSqliteStore.getChatDirStats(resolved);\n            if (sqlHit && sqlHit.dir_mtime_ms === dirMtimeMs) {\n                const val = { chatSize: sqlHit.total_bytes, dateLastChat: sqlHit.date_last_chat };\n                if (_stChatDirStatsCache.size >= 4000) _stChatDirStatsCache.delete(_stChatDirStatsCache.keys().next().value);\n                _stChatDirStatsCache.set(resolved, { ts: now, val });\n                return val;\n            }\n        } catch {}\n    }\n    let chatSize = 0;\n    let dateLastChat = 0;\n    let fileCount = 0;\n    if (dirExists) {\n        try {\n            const chats = fs.readdirSync(resolved);\n            fileCount = chats.length;\n            for (let i = 0; i < chats.length; i++) {\n                try {\n                    const chatStat = fs.statSync(path.join(resolved, chats[i]));\n                    chatSize += chatStat.size;\n                    dateLastChat = Math.max(dateLastChat, chatStat.mtimeMs);\n                } catch {}\n            }\n            if (typeof stSqliteStore !== 'undefined' && stSqliteStore?.available && typeof stSqliteStore.setChatDirStats === 'function') {\n                try { stSqliteStore.setChatDirStats(resolved, dirMtimeMs, chatSize, fileCount, dateLastChat); } catch {}\n            }\n        } catch {}\n    }\n    const val = { chatSize, dateLastChat };\n    if (_stChatDirStatsCache.size >= 4000) _stChatDirStatsCache.delete(_stChatDirStatsCache.keys().next().value);\n    _stChatDirStatsCache.set(resolved, { ts: now, val });\n    return val;\n};`;
                if (legacyDirStatsRe.test(out)) {
                    out = out.replace(legacyDirStatsRe, () => v13DirStatsBlock);
                    didChange = true;
                }
            }

            // 8. v13.0.0: Bulk SQLite shallow lookup + bounded fsp.stat + zero-parse JSON array assembly for cold /api/characters/all
            if (!out.includes('_stCharAllBulkV13')) {
                const bulkHelpers = [
                    '// [ST-LagFix v13.0.0] _stCharAllBulkV13',
                    'function _stAssembleShallowCharJson(rawJson, chatSize, dateLastChat) {',
                    '    if (typeof rawJson !== \'string\' || rawJson.length < 2 || rawJson.charCodeAt(0) !== 123) return null;',
                    '    if (!Number.isFinite(chatSize) || !Number.isFinite(dateLastChat)) return null;',
                    '    const len = rawJson.length;',
                    '    let i = 1;',
                    '    let nameSeen = false;',
                    '    let nameTruthy = false;',
                    '    let dlcStart = -1;',
                    '    let dlcEnd = -1;',
                    '    let csStart = -1;',
                    '    let csEnd = -1;',
                    '    const skipWs = () => {',
                    '        while (i < len) {',
                    '            const c = rawJson.charCodeAt(i);',
                    '            if (c === 32 || c === 9 || c === 10 || c === 13) i++;',
                    '            else break;',
                    '        }',
                    '    };',
                    '    const scanStringEnd = () => {',
                    '        i++;',
                    '        while (i < len) {',
                    '            const c = rawJson.charCodeAt(i);',
                    '            if (c === 92) { i += 2; continue; }',
                    '            if (c === 34) return i++;',
                    '            i++;',
                    '        }',
                    '        return -1;',
                    '    };',
                    '    const scanValueSpan = () => {',
                    '        skipWs();',
                    '        const start = i;',
                    '        if (i >= len) return null;',
                    '        const c = rawJson.charCodeAt(i);',
                    '        if (c === 34) {',
                    '            if (scanStringEnd() < 0) return null;',
                    '            return { kind: \'str\', start, end: i };',
                    '        }',
                    '        if (c === 123 || c === 91) {',
                    '            const open = c;',
                    '            let localDepth = 1;',
                    '            i++;',
                    '            while (i < len && localDepth > 0) {',
                    '                const ch = rawJson.charCodeAt(i);',
                    '                if (ch === 34) { if (scanStringEnd() < 0) return null; continue; }',
                    '                if (ch === 123 || ch === 91) localDepth++;',
                    '                else if (ch === 125 || ch === 93) localDepth--;',
                    '                i++;',
                    '            }',
                    '            if (localDepth !== 0) return null;',
                    '            return { kind: open === 123 ? \'obj\' : \'arr\', start, end: i };',
                    '        }',
                    '        while (i < len) {',
                    '            const ch = rawJson.charCodeAt(i);',
                    '            if (ch === 44 || ch === 125 || ch === 93 || ch === 32 || ch === 9 || ch === 10 || ch === 13) break;',
                    '            i++;',
                    '        }',
                    '        if (i === start) return null;',
                    '        return { kind: \'prim\', start, end: i };',
                    '    };',
                    '    while (i < len) {',
                    '        skipWs();',
                    '        if (i >= len) return null;',
                    '        if (rawJson.charCodeAt(i) === 125) break;',
                    '        if (rawJson.charCodeAt(i) !== 34) return null;',
                    '        const keyStart = i + 1;',
                    '        const keyEndQuote = scanStringEnd();',
                    '        if (keyEndQuote < 0) return null;',
                    '        const key = rawJson.slice(keyStart, keyEndQuote);',
                    '        if (key.includes(\'\\\\\')) return null;',
                    '        skipWs();',
                    '        if (i >= len || rawJson.charCodeAt(i) !== 58) return null;',
                    '        i++;',
                    '        const span = scanValueSpan();',
                    '        if (!span) return null;',
                    '        if (key === \'name\') {',
                    '            nameSeen = true;',
                    '            if (span.kind === \'str\') nameTruthy = (span.end - span.start) > 2;',
                    '            else if (span.kind === \'prim\') {',
                    '                const tok = rawJson.slice(span.start, span.end);',
                    '                nameTruthy = tok !== \'null\' && tok !== \'false\' && tok !== \'0\' && tok !== \'NaN\';',
                    '            } else {',
                    '                nameTruthy = true;',
                    '            }',
                    '            if (!nameTruthy) return \'__SKIP__\';',
                    '        } else if (key === \'date_last_chat\') {',
                    '            if (span.kind !== \'prim\') return null;',
                    '            dlcStart = span.start;',
                    '            dlcEnd = span.end;',
                    '        } else if (key === \'chat_size\') {',
                    '            if (span.kind !== \'prim\') return null;',
                    '            csStart = span.start;',
                    '            csEnd = span.end;',
                    '        }',
                    '        if (nameSeen && dlcStart !== -1 && csStart !== -1) break;',
                    '        skipWs();',
                    '        if (i < len && rawJson.charCodeAt(i) === 44) i++;',
                    '        else if (i < len && rawJson.charCodeAt(i) === 125) break;',
                    '        else return null;',
                    '    }',
                    '    if (!nameSeen) return null;',
                    '    if (!nameTruthy) return \'__SKIP__\';',
                    '    if (dlcStart === -1 || csStart === -1) return null;',
                    '    const dlcStr = String(dateLastChat);',
                    '    const csStr = String(chatSize);',
                    '    const dlcSame = rawJson.slice(dlcStart, dlcEnd) === dlcStr;',
                    '    const csSame = rawJson.slice(csStart, csEnd) === csStr;',
                    '    if (dlcSame && csSame) return rawJson;',
                    '    if (dlcStart < csStart) {',
                    '        const afterCs = csSame ? rawJson : rawJson.slice(0, csStart) + csStr + rawJson.slice(csEnd);',
                    '        return dlcSame ? afterCs : afterCs.slice(0, dlcStart) + dlcStr + afterCs.slice(dlcEnd);',
                    '    }',
                    '    const afterDlc = dlcSame ? rawJson : rawJson.slice(0, dlcStart) + dlcStr + rawJson.slice(dlcEnd);',
                    '    return csSame ? afterDlc : afterDlc.slice(0, csStart) + csStr + afterDlc.slice(csEnd);',
                    '}',
                    'async function _stLoadCharsAllBulkV13(files, directories, wantThin = false) {',
                    '    if (wantThin || !useShallowCharacters || typeof stSqliteStore === \'undefined\' || !stSqliteStore?.available || typeof stSqliteStore.getAllCharShallowBulk !== \'function\') {',
                    '        return null;',
                    '    }',
                    '    try {',
                    '        const bulkChars = stSqliteStore.getAllCharShallowBulk();',
                    '        if (!bulkChars || bulkChars.size === 0) return null;',
                    '        const bulkDirs = typeof stSqliteStore.getAllChatDirStatsBulk === \'function\' ? stSqliteStore.getAllChatDirStatsBulk() : new Map();',
                    '        const pngFiles = files.filter(file => file.endsWith(\'.png\'));',
                    '        if (pngFiles.length === 0) return Buffer.from(\'[]\', \'utf8\');',
                    '        const jsonParts = new Array(pngFiles.length).fill(null);',
                    '        const concurrency = Math.min(16, Math.max(2, pngFiles.length));',
                    '        let nextIdx = 0;',
                    '        const now = Date.now();',
                    '        const worker = async () => {',
                    '            while (nextIdx < pngFiles.length) {',
                    '                const i = nextIdx++;',
                    '                const file = pngFiles[i];',
                    '                const imgFile = path.join(directories.characters, file);',
                    '                const row = bulkChars.get(imgFile);',
                    '                if (row && typeof row.shallow_json === \'string\') {',
                    '                    let st = null;',
                    '                    try { st = await fs.promises.stat(imgFile); } catch {}',
                    '                    if (st && row.mtime_ms === st.mtimeMs && row.size === st.size) {',
                    '                        const resolvedDir = path.resolve(path.join(directories.chats, file.replace(\'.png\', \'\')));',
                    '                        let stats = null;',
                    '                        const memHit = _stChatDirStatsCache.get(resolvedDir);',
                    '                        if (memHit && (now - memHit.ts) < _ST_CHAT_DIR_CACHE_TTL_MS) {',
                    '                            stats = memHit.val;',
                    '                        } else {',
                    '                            let dirSt = null;',
                    '                            try { dirSt = await fs.promises.stat(resolvedDir); } catch (e) {',
                    '                                if (e && e.code === \'ENOENT\') {',
                    '                                    stats = { chatSize: 0, dateLastChat: 0 };',
                    '                                    if (_stChatDirStatsCache.size >= 4000) _stChatDirStatsCache.delete(_stChatDirStatsCache.keys().next().value);',
                    '                                    _stChatDirStatsCache.set(resolvedDir, { ts: now, val: stats });',
                    '                                }',
                    '                            }',
                    '                            if (!stats && dirSt && dirSt.isDirectory()) {',
                    '                                const dRow = bulkDirs.get(resolvedDir);',
                    '                                if (dRow && dRow.dir_mtime_ms === dirSt.mtimeMs) {',
                    '                                    stats = { chatSize: dRow.total_bytes, dateLastChat: dRow.date_last_chat };',
                    '                                    if (_stChatDirStatsCache.size >= 4000) _stChatDirStatsCache.delete(_stChatDirStatsCache.keys().next().value);',
                    '                                    _stChatDirStatsCache.set(resolvedDir, { ts: now, val: stats });',
                    '                                } else {',
                    '                                    stats = calculateChatSize(resolvedDir);',
                    '                                }',
                    '                            } else if (!stats) {',
                    '                                stats = { chatSize: 0, dateLastChat: 0 };',
                    '                            }',
                    '                        }',
                    '                        const assembled = _stAssembleShallowCharJson(row.shallow_json, stats.chatSize, stats.dateLastChat);',
                    '                        if (assembled === \'__SKIP__\') { jsonParts[i] = null; continue; }',
                    '                        if (typeof assembled === \'string\') { jsonParts[i] = assembled; continue; }',
                    '                    }',
                    '                }',
                    '                const charObj = await processCharacter(file, directories, { shallow: true });',
                    '                if (charObj && charObj.name) jsonParts[i] = JSON.stringify(charObj);',
                    '            }',
                    '        };',
                    '        await Promise.all(Array.from({ length: concurrency }, worker));',
                    '        const outParts = [];',
                    '        for (let i = 0; i < jsonParts.length; i++) {',
                    '            if (jsonParts[i] !== null) outParts.push(jsonParts[i]);',
                    '        }',
                    '        return Buffer.from(\'[\' + outParts.join(\',\') + \']\', \'utf8\');',
                    '    } catch {',
                    '        return null;',
                    '    }',
                    '}\n',
                ].join('\n');
                const routeAnchorBulk = `        const files = fs.readdirSync(_stCharDir);`;
                const routeBulkCall = `${routeAnchorBulk}\n        const _stBulkBuf = await _stLoadCharsAllBulkV13(files, request.user.directories, typeof _stWantThinChars !== 'undefined' && _stWantThinChars);\n        if (_stBulkBuf) {\n            if (_stCharAllRespCache.size >= 4) _stCharAllRespCache.delete(_stCharAllRespCache.keys().next().value);\n            _stCharAllRespCache.set(_stAllCacheKey, _stBulkBuf);\n            return _stSendCharAllBufFast(request, response, _stBulkBuf);\n        }`;
                const allRouteHdr = `router.post('/all', async function (request, response) {`;
                const workerMarker = `const CARD_WORKER_URL =`;
                if (out.includes(routeAnchorBulk) && (out.includes(workerMarker) || out.includes(allRouteHdr))) {
                    if (out.includes(workerMarker)) {
                        out = out.replace(workerMarker, () => `${bulkHelpers}${workerMarker}`);
                    } else {
                        out = out.replace(allRouteHdr, () => `${bulkHelpers}${allRouteHdr}`);
                    }
                    out = out.replace(routeAnchorBulk, () => routeBulkCall);
                    didChange = true;
                }
            }

            if (!out.includes('_stCharAllThinV141')) {
                const oldCacheKeyLine = "        const _stAllCacheKey = `${request.user?.profile?.handle || 'default'}|${_stCharDir}|${useShallowCharacters ? 1 : 0}|${_stCharDirMtime}|${_stCharAllEpoch}`;";
                const oldDataLine = '        const data = (await Promise.all(processingPromises)).filter(c => c.name);\n        const _stAllBuf = Buffer.from(JSON.stringify(data), \'utf8\');';
                const sendFastTail = "    if (isLoopback) {\n        res.statusCode = 200;\n        res.setHeader('Content-Length', buf.length);\n        return res.end(buf);\n    }\n    return res.send(buf);\n}";
                if (out.includes(oldCacheKeyLine) && out.includes(oldDataLine) && out.includes(sendFastTail)) {
                    const thinHelpers = [
                        '',
                        '// [ST-LagFix v14.1.0] _stCharAllThinV141',
                        'function _stSlimCreatorNotes(raw) {',
                        "    if (typeof raw !== 'string' || !raw) return '';",
                        '    let s = raw;',
                        '    if (/<style/i.test(s)) {',
                        "        s = s.replace(/<style\\b[^>]*>[\\s\\S]*?<\\/style>/gi, ' ');",
                        '    }',
                        '    if (/data:image\\//i.test(s)) {',
                        "        s = s.replace(/data:image\\/[^\"'\\s)>]+/gi, '');",
                        '    }',
                        "    if (s.includes('<')) {",
                        "        s = s.replace(/<[^>]+>/g, ' ');",
                        '    }',
                        "    const cleaned = s.replace(/\\s+/g, ' ').trim();",
                        "    return cleaned.length > 280 ? `${cleaned.slice(0, 279).trimEnd()}…` : cleaned;",
                        '}',
                        'function _stSlimThinCharacter(ch) {',
                        "    if (!ch || typeof ch !== 'object') return ch;",
                        "    const base = typeof toShallow === 'function'",
                        '        ? toShallow(ch)',
                        '        : {',
                        '            shallow: true,',
                        '            name: ch.name,',
                        '            avatar: ch.avatar,',
                        '            chat: ch.chat,',
                        '            fav: ch.fav,',
                        '            date_added: ch.date_added,',
                        '            create_date: ch.create_date,',
                        '            date_last_chat: ch.date_last_chat,',
                        '            chat_size: ch.chat_size,',
                        '            data_size: ch.data_size,',
                        '            tags: ch.tags,',
                        '            data: {',
                        "                name: ch.data?.name ?? '',",
                        "                character_version: ch.data?.character_version ?? '',",
                        "                creator: ch.data?.creator ?? '',",
                        "                creator_notes: ch.data?.creator_notes ?? '',",
                        '                tags: ch.data?.tags ?? [],',
                        '                extensions: {',
                        '                    fav: ch.data?.extensions?.fav ?? false,',
                        "                    world: ch.data?.extensions?.world ?? '',",
                        '                },',
                        '            },',
                        '        };',
                        "    const baseData = (base.data && typeof base.data === 'object') ? base.data : {};",
                        "    const baseExt = (baseData.extensions && typeof baseData.extensions === 'object') ? baseData.extensions : {};",
                        '    const out = {',
                        '        ...base,',
                        '        shallow: true,',
                        '        tags: Array.isArray(base.tags) ? [...base.tags] : base.tags,',
                        '        data: {',
                        '            ...baseData,',
                        '            tags: Array.isArray(baseData.tags) ? [...baseData.tags] : baseData.tags,',
                        "            creator_notes: _stSlimCreatorNotes(baseData.creator_notes ?? ch.data?.creator_notes ?? ''),",
                        '            extensions: {',
                        '                fav: baseExt.fav ?? ch.data?.extensions?.fav ?? false,',
                        "                world: baseExt.world ?? ch.data?.extensions?.world ?? '',",
                        '            },',
                        '        },',
                        '    };',
                        "    if (ch.extensions && typeof ch.extensions === 'object') {",
                        '        const topExt = {};',
                        '        if (ch.extensions.fav !== undefined) topExt.fav = ch.extensions.fav;',
                        '        if (ch.extensions.world !== undefined) topExt.world = ch.extensions.world;',
                        '        if (Object.keys(topExt).length > 0) out.extensions = topExt;',
                        '    }',
                        "    if (typeof ch.creator_notes === 'string') {",
                        '        out.creator_notes = _stSlimCreatorNotes(ch.creator_notes);',
                        '    }',
                        '    return out;',
                        '}',
                    ].join('\n');
                    out = out.replace(sendFastTail, () => `${sendFastTail}${thinHelpers}`);
                    out = out.replace(
                        oldCacheKeyLine,
                        () => [
                            "        const _stWantThinChars = request.body?.st_shallow === true || String(request.headers?.['x-st-thin-chars'] || '') === '1';",
                            "        const _stAllCacheKey = `${request.user?.profile?.handle || 'default'}|${_stCharDir}|${useShallowCharacters ? 1 : 0}|${_stCharDirMtime}|${_stCharAllEpoch}${_stWantThinChars ? ':thin' : ''}`;",
                        ].join('\n'),
                    );
                    const oldBulkSig = 'async function _stLoadCharsAllBulkV13(files, directories) {\n    if (!useShallowCharacters || typeof stSqliteStore === \'undefined\' || !stSqliteStore?.available || typeof stSqliteStore.getAllCharShallowBulk !== \'function\') {';
                    if (out.includes(oldBulkSig)) {
                        out = out.replace(
                            oldBulkSig,
                            () => 'async function _stLoadCharsAllBulkV13(files, directories, wantThin = false) {\n    if (wantThin || !useShallowCharacters || typeof stSqliteStore === \'undefined\' || !stSqliteStore?.available || typeof stSqliteStore.getAllCharShallowBulk !== \'function\') {',
                        );
                    }
                    const oldBulkCall = '        const _stBulkBuf = await _stLoadCharsAllBulkV13(files, request.user.directories);';
                    if (out.includes(oldBulkCall)) {
                        out = out.replace(
                            oldBulkCall,
                            () => "        const _stBulkBuf = await _stLoadCharsAllBulkV13(files, request.user.directories, typeof _stWantThinChars !== 'undefined' && _stWantThinChars);",
                        );
                    }
                    const oldProcCall = '        const processingPromises = pngFiles.map(file => processCharacter(file, request.user.directories, { shallow: useShallowCharacters }));';
                    if (out.includes(oldProcCall)) {
                        out = out.replace(
                            oldProcCall,
                            () => '        const processingPromises = pngFiles.map(file => processCharacter(file, request.user.directories, { shallow: useShallowCharacters || _stWantThinChars }));',
                        );
                    }
                    out = out.replace(
                        oldDataLine,
                        () => [
                            '        const _stAllRaw = (await Promise.all(processingPromises)).filter(c => c.name);',
                            '        const data = _stWantThinChars ? _stAllRaw.map(_stSlimThinCharacter) : _stAllRaw;',
                            "        const _stAllBuf = Buffer.from(JSON.stringify(data), 'utf8');",
                        ].join('\n'),
                    );
                    didChange = true;
                }
            }

            if (didChange) return { status: 'applied', content: out };
            if (isCoreHookApplied('patch_characters_cache', 'src/endpoints/characters.js', src)) {
                return { status: 'already_applied' };
            }
            return { status: 'incompatible' };
        });

        if (r.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_characters_cache', rel: 'src/endpoints/characters.js', needle: 'memoryCache / DiskCache' });
        results.push({
            id: 'patch_characters_cache',
            status: r.status === 'failed' ? 'failed' : (r.changed ? 'applied' : 'skipped'),
            message: r.status === 'failed'
                ? (r.reason || 'Patch failed')
                : (r.changed ? 'Đã vá memoryCache và shallowCache trong characters.js.' : 'characters.js đã tối ưu sẵn hoặc phiên bản khác chuẩn.'),
        });
    }

    // =========================================================================
    // 12b. Core Patch: Multi-core node:worker_threads PNG cold-read pool
    // =========================================================================
    if (selected.has('patch_png_workers')) {
        try {
            const charsPath = path.join(stPath, 'src/endpoints/characters.js');
            const workerDeploy = await deployTemplateSidecars(stPath, backup, CORE_PATCH_SIDECARS.patch_png_workers, { forceOverwrite });
            const workerChanged = workerDeploy.changedCount > 0;
            const workerFailed = !workerDeploy.ok ? workerDeploy.failedReasons.join('; ') : null;

            if (workerFailed) {
                results.push({ id: 'patch_png_workers', status: 'failed', message: workerFailed });
            } else {
                const rChars = await patchJsFile(backup, charsPath, (src) => {
                    if (isCoreHookApplied('patch_png_workers', 'src/endpoints/characters.js', src)) return { status: 'already_applied' };
                    const routeAnchorVanilla = `        const pngFiles = files.filter(file => file.endsWith('.png'));\n        const processingPromises = pngFiles.map(file => processCharacter(file, request.user.directories, { shallow: useShallowCharacters }));`;
                    const routeAnchorThin = `        const pngFiles = files.filter(file => file.endsWith('.png'));\n        const processingPromises = pngFiles.map(file => processCharacter(file, request.user.directories, { shallow: useShallowCharacters || _stWantThinChars }));`;
                    const routeAnchor = src.includes(routeAnchorThin)
                        ? routeAnchorThin
                        : (src.includes(routeAnchorVanilla) ? routeAnchorVanilla : null);
                    if (!routeAnchor) return { status: 'incompatible' };
                    const shallowExpr = routeAnchor === routeAnchorThin
                        ? 'useShallowCharacters || _stWantThinChars'
                        : 'useShallowCharacters';

                    let out = src;
                    const firstImport = `import path from 'node:path';`;
                    if (!out.includes("from 'node:worker_threads'") && !out.includes('from "node:worker_threads"')) {
                        const addImports = [
                            !out.includes("from 'node:os'") && !out.includes('from "node:os"') ? `import os from 'node:os';` : null,
                            `import { Worker } from 'node:worker_threads';`,
                        ].filter(Boolean).join('\n');
                        if (out.includes(firstImport)) {
                            out = out.replace(firstImport, `${firstImport}\n${addImports}`);
                        } else {
                            out = `${addImports}\n${out}`;
                        }
                    }

                    const helperBlock = `const CARD_WORKER_URL = new URL('../png/card-worker.js', import.meta.url);\n\n/**\n * Multi-core PNG card pre-warmer using node:worker_threads.\n * Decodes uncached PNG cards in parallel across multiple CPU cores\n * with automatic single-thread fallback on any error.\n */\nasync function prewarmCharactersMultiCore(pngFiles, directories) {\n    if (!Array.isArray(pngFiles) || pngFiles.length < 8) return;\n    try {\n        const cache = useDiskCache ? await diskCache.instance() : null;\n        const missing = [];\n        for (const file of pngFiles) {\n            const filePath = path.join(directories.characters, file);\n            const cacheKey = getCacheKey(filePath);\n            if (typeof shallowCache !== 'undefined' && useShallowCharacters && shallowCache.has(cacheKey)) continue;\n            if (memoryCache.has(cacheKey)) continue;\n            if (cache) {\n                try {\n                    if (fs.existsSync(cache.getDatumPath(cacheKey))) continue;\n                } catch {}\n            }\n            missing.push({ filePath, cacheKey });\n        }\n        if (missing.length < 8) return;\n\n        const cpuCount = Math.max(1, (os.cpus() || []).length);\n        const maxWorkers = process.platform === 'android' ? 4 : 8;\n        const workerCount = Math.min(Math.max(2, Math.floor(cpuCount / 2)), maxWorkers, missing.length);\n        const buckets = Array.from({ length: workerCount }, () => []);\n        for (let i = 0; i < missing.length; i++) {\n            buckets[i % workerCount].push(missing[i]);\n        }\n\n        const workerResults = await Promise.all(\n            buckets.filter(b => b.length > 0).map(items => new Promise((resolve) => {\n                let settled = false;\n                const done = (val) => {\n                    if (settled) return;\n                    settled = true;\n                    resolve(val);\n                };\n                try {\n                    const worker = new Worker(CARD_WORKER_URL, { workerData: { items } });\n                    worker.once('message', (msg) => {\n                        done(Array.isArray(msg) ? msg : []);\n                        worker.terminate().catch(() => {});\n                    });\n                    worker.once('error', () => done([]));\n                    worker.once('exit', () => done([]));\n                } catch {\n                    done([]);\n                }\n            })),\n        );\n\n        const diskWrites = [];\n        for (const list of workerResults) {\n            for (const item of list) {\n                if (!item || typeof item.json !== 'string') continue;\n                memoryCache.set(item.cacheKey, item.json);\n                if (cache) {\n                    diskWrites.push(cache.setItem(item.cacheKey, item.json).catch(() => {}));\n                }\n            }\n        }\n        if (diskWrites.length > 0) {\n            Promise.allSettled(diskWrites).catch(() => {});\n        }\n    } catch {\n        // Safe fallback to normal processCharacter\n    }\n}\n\n`;

                    const allRouteLine = `router.post('/all', async function (request, response) {`;
                    if (out.includes(allRouteLine)) {
                        out = out.replace(allRouteLine, `${helperBlock}${allRouteLine}`);
                    } else {
                        const exportRouter = `export const router = express.Router();`;
                        if (!out.includes(exportRouter)) return { status: 'incompatible' };
                        out = out.replace(exportRouter, `${helperBlock}${exportRouter}`);
                    }

                    const routeReplacement = `        const pngFiles = files.filter(file => file.endsWith('.png'));\n        await prewarmCharactersMultiCore(pngFiles, request.user.directories);\n        const processingPromises = pngFiles.map(file => processCharacter(file, request.user.directories, { shallow: ${shallowExpr} }));`;
                    out = out.replace(routeAnchor, () => routeReplacement);
                    return { status: 'applied', content: out };
                });

                if (rChars.status === 'incompatible') {
                    incompatibleFiles.push({ checkId: 'patch_png_workers', rel: 'src/endpoints/characters.js', needle: "router.post('/all'" });
                }
                if (rChars.status === 'failed') {
                    results.push({ id: 'patch_png_workers', status: 'failed', message: rChars.reason || 'Patch failed' });
                } else if (rChars.status === 'incompatible') {
                    results.push({ id: 'patch_png_workers', status: 'incompatible', message: 'src/endpoints/characters.js khác phiên bản — cần đưa về bản gốc ST hoặc Cài lại sạch.' });
                } else if (workerChanged || rChars.changed) {
                    results.push({
                        id: 'patch_png_workers',
                        status: 'applied',
                        message: 'Đã bật đọc đa nhân thật (node:worker_threads) trong src/png/card-worker.js & characters.js (/all).',
                    });
                } else {
                    results.push({
                        id: 'patch_png_workers',
                        status: 'skipped',
                        message: 'Đọc đa nhân PNG worker_threads đã được bật trước đó hoặc file khác phiên bản.',
                    });
                }
            }
        } catch (err) {
            results.push({ id: 'patch_png_workers', status: 'failed', message: err.message });
        }
    }
}

import fs from 'node:fs';
import path from 'node:path';
import { patchJsFile } from '../patch-primitives.mjs';
import { isCoreHookApplied } from '../core-patch-specs.mjs';
import { replaceTokenSequence } from '../structural-patcher.mjs';

export async function patchChatsBufferClient(ctx) {
    const { stPath, backup, incompatibleFiles } = ctx;
        const chatScriptPath = path.join(stPath, 'public/script.js');
        let rChatClient = { status: 'skipped', changed: false };
        if (fs.existsSync(chatScriptPath)) {
            const oldSelectCharOrder = `        if (!is_send_press) {\n            setCharacterId(undefined);\n            setCharacterName('');\n            resetSelectedGroup();\n            await clearChat({ clearData: true });`;
            const preResultAnchor = `        if (!chat_metadata.integrity) {\n            chat_metadata.integrity = uuidv4();\n        }\n        await getChatResult();`;
            const oldSaveDispatchV908 = [
                '        if (_stApproxBytes > 64 * 1024 * 1024) {',
                '            result = await _stSendStreamSave();',
                '            if (result.status === 404) {',
                '                result = await _stLegacySave();',
                '            }',
                '        } else {',
                '            try {',
                '                result = await _stLegacySave();',
                '            } catch {',
                '                result = await _stSendStreamSave();',
                '            }',
                '        }',
            ].join('\n');
            const newSaveDispatchV1095 = [
                '        if (_stApproxBytes >= 12 * 1024 * 1024) {',
                '            result = await _stSendStreamSave();',
                '            if (result && (result.status === 404 || result.status === 499 || result.status >= 500)) {',
                '                try {',
                '                    const _fb = await _stLegacySave();',
                '                    if (_fb && (_fb.ok || _fb.status === 400)) result = _fb;',
                '                } catch {}',
                '            }',
                '        } else {',
                '            try {',
                '                result = await _stLegacySave();',
                '                if (result && (result.status === 413 || result.status >= 500)) {',
                '                    try {',
                '                        const _fb = await _stSendStreamSave();',
                '                        if (_fb && (_fb.ok || _fb.status === 400)) result = _fb;',
                '                    } catch {}',
                '                }',
                '            } catch {',
                '                result = await _stSendStreamSave();',
                '            }',
                '        }',
            ].join('\n');
            const mvuApproxBlockV113 = [
                '        // [ST-LagFix v11.3.0] _stMvuSaveEstV113: lossless MVU/metadata-aware size estimate (0 skipped saves, >=12MB cooperative stream)',
                '        let _stApproxBytes = 0;',
                '        if (trimmedChat.length >= 200) _stApproxBytes = 16 * 1024 * 1024;',
                '        else if (trimmedChat.length > 0) {',
                '            const _stEstMsg = (m) => {',
                '                if (!m) return 0;',
                '                let sz = m.mes?.length || 0;',
                '                if (Array.isArray(m.variables) && m.variables.length > 0) {',
                '                    try { sz += JSON.stringify(m.variables).length; } catch { sz += 512 * 1024; }',
                '                }',
                '                return sz;',
                '            };',
                '            const _m0 = _stEstMsg(trimmedChat[0]);',
                '            const _mm = _stEstMsg(trimmedChat[trimmedChat.length >> 1]);',
                '            const _ml = _stEstMsg(trimmedChat[trimmedChat.length - 1]);',
                '            _stApproxBytes = Math.round(((_m0 + _mm + _ml) / 3) * trimmedChat.length * 1.35);',
                '            if (_stApproxBytes < 12 * 1024 * 1024 && chatHeader?.chat_metadata && typeof chatHeader.chat_metadata === \'object\') {',
                '                const _metaVars = chatHeader.chat_metadata.variables;',
                '                if (_metaVars && typeof _metaVars === \'object\') {',
                '                    try { _stApproxBytes += JSON.stringify(_metaVars).length; } catch {}',
                '                }',
                '            }',
                '        }',
            ].join('\n');
            const mvuApproxBlockV1132 = [
                '        // [ST-LagFix v11.3.2] _stMvuSaveEstV113 _stMvuSaveEstV1132: O(1) loaded-byte + metadata-complete zero-stringify estimate (>=12MB cooperative stream)',
                '        let _stApproxBytes = 0;',
                '        if (typeof _stLoadedChatBytesByFile !== \'undefined\') {',
                '            _stApproxBytes = _stLoadedChatBytesByFile.get(String(fileName || \'\')) || 0;',
                '        }',
                '        if (_stApproxBytes < 12 * 1024 * 1024) {',
                '            if (trimmedChat.length >= 200) _stApproxBytes = 16 * 1024 * 1024;',
                '            else if (trimmedChat.length > 0) {',
                '                const _stEstMsg = (m) => {',
                '                    if (!m) return 0;',
                '                    let sz = m.mes?.length || 0;',
                '                    if (Array.isArray(m.variables) && m.variables.length > 0) {',
                '                        sz += (typeof _stEstJsonBytes === \'function\')',
                '                            ? _stEstJsonBytes(m.variables, 4 * 1024 * 1024, 1500)',
                '                            : 512 * 1024;',
                '                    }',
                '                    return sz;',
                '                };',
                '                const _m0 = _stEstMsg(trimmedChat[0]);',
                '                const _mm = _stEstMsg(trimmedChat[trimmedChat.length >> 1]);',
                '                const _ml = _stEstMsg(trimmedChat[trimmedChat.length - 1]);',
                '                _stApproxBytes = Math.round(((_m0 + _mm + _ml) / 3) * trimmedChat.length * 1.35);',
                '            }',
                '            if (_stApproxBytes < 12 * 1024 * 1024 && chatHeader?.chat_metadata && typeof chatHeader.chat_metadata === \'object\') {',
                '                _stApproxBytes += (typeof _stEstJsonBytes === \'function\')',
                '                    ? _stEstJsonBytes(chatHeader.chat_metadata, 12 * 1024 * 1024, 6000)',
                '                    : 0;',
                '            }',
                '        }',
            ].join('\n');
            const newStreamHdrV1132 = [
                '        const _stSendStreamSave = async () => {',
                '            // [ST-LagFix v11.3.2] _stStreamSaveScrollAwareV7 _stChunkedBlobSaveV113 _stChunkedBlobSaveV1132',
                '            const allItems = [chatHeader, ...trimmedChat];',
                '            const blobParts = [];',
                '            let chunkParts = [];',
                '            let chunkChars = 0;',
                '            let smallParts = [];',
                '            let smallChars = 0;',
                '            let t0 = performance.now();',
                '            let scrollWaitUsedMs = 0;',
                '            const _flushSmall = () => {',
                '                if (smallParts.length > 0) {',
                '                    const joined = smallParts.length === 1 ? smallParts[0] : smallParts.join(\'\');',
                '                    chunkParts.push(joined);',
                '                    chunkChars += joined.length;',
                '                    smallParts = [];',
                '                    smallChars = 0;',
                '                }',
                '            };',
                '            const _flushChunk = () => {',
                '                _flushSmall();',
                '                if (chunkParts.length > 0) {',
                '                    blobParts.push(new Blob(chunkParts));',
                '                    chunkParts = [];',
                '                    chunkChars = 0;',
                '                }',
                '            };',
                '            const _pushStr = (s) => {',
                '                if (!s) return;',
                '                if (s.length >= 65536) {',
                '                    _flushSmall();',
                '                    chunkParts.push(s);',
                '                    chunkChars += s.length;',
                '                    if (chunkChars >= 1048576) _flushChunk();',
                '                    return;',
                '                }',
                '                smallParts.push(s);',
                '                smallChars += s.length;',
                '                if (smallChars >= 65536) _flushSmall();',
                '                if (chunkChars + smallChars >= 1048576) _flushChunk();',
                '            };',
                '            const _yieldSlice = async () => {',
                '                if (chunkChars + smallChars >= 524288) _flushChunk();',
                '                if (typeof window !== \'undefined\' && window.__ST_IS_SCROLLING__ && typeof window.__ST_WAIT_SCROLL_IDLE__ === \'function\' && scrollWaitUsedMs < 1500) {',
                '                    const w0 = performance.now();',
                '                    await window.__ST_WAIT_SCROLL_IDLE__(350);',
                '                    scrollWaitUsedMs += Math.max(0, performance.now() - w0);',
                '                } else if (typeof window !== \'undefined\' && window.__ST_STREAM_ACTIVE__ === true) {',
                '                    await new Promise((r) => setTimeout(r, 12));',
                '                } else {',
                '                    await new Promise((r) => setTimeout(r, 0));',
                '                }',
                '                t0 = performance.now();',
                '            };',
                '            const _appendJson = async (val, depth) => {',
                '                if (val === null) { _pushStr(\'null\'); return; }',
                '                const t = typeof val;',
                '                if (t === \'string\' || t === \'number\' || t === \'boolean\') {',
                '                    _pushStr(JSON.stringify(val));',
                '                    return;',
                '                }',
                '                if (t !== \'object\') { _pushStr(\'null\'); return; }',
                '                if (typeof val.toJSON === \'function\' || depth >= 8) {',
                '                    _pushStr(JSON.stringify(val));',
                '                    return;',
                '                }',
                '                if (Array.isArray(val)) {',
                '                    _pushStr(\'[\');',
                '                    for (let i = 0; i < val.length; i++) {',
                '                        if (i > 0) _pushStr(\',\');',
                '                        const el = val[i];',
                '                        if (el === undefined || typeof el === \'function\' || typeof el === \'symbol\') {',
                '                            _pushStr(\'null\');',
                '                        } else if (el !== null && typeof el === \'object\' && typeof el.toJSON === \'function\') {',
                '                            const s = JSON.stringify(el);',
                '                            _pushStr(s === undefined ? \'null\' : s);',
                '                        } else {',
                '                            await _appendJson(el, depth + 1);',
                '                        }',
                '                        if (performance.now() - t0 > 4 || (typeof window !== \'undefined\' && window.__ST_IS_SCROLLING__ && scrollWaitUsedMs < 1500)) {',
                '                            await _yieldSlice();',
                '                        }',
                '                    }',
                '                    _pushStr(\']\');',
                '                    return;',
                '                }',
                '                const proto = Object.getPrototypeOf(val);',
                '                if (proto !== Object.prototype && proto !== null) {',
                '                    _pushStr(JSON.stringify(val));',
                '                    return;',
                '                }',
                '                const ks = Object.keys(val);',
                '                _pushStr(\'{\');',
                '                let first = true;',
                '                for (let i = 0; i < ks.length; i++) {',
                '                    const k = ks[i];',
                '                    const v = val[k];',
                '                    if (v === undefined || typeof v === \'function\' || typeof v === \'symbol\') continue;',
                '                    if (v !== null && typeof v === \'object\' && typeof v.toJSON === \'function\') {',
                '                        const s = JSON.stringify(v);',
                '                        if (s === undefined) continue;',
                '                        if (!first) _pushStr(\',\');',
                '                        first = false;',
                '                        _pushStr(JSON.stringify(k));',
                '                        _pushStr(\':\');',
                '                        _pushStr(s);',
                '                    } else {',
                '                        if (!first) _pushStr(\',\');',
                '                        first = false;',
                '                        _pushStr(JSON.stringify(k));',
                '                        _pushStr(\':\');',
                '                        await _appendJson(v, depth + 1);',
                '                    }',
                '                    if (performance.now() - t0 > 4 || (typeof window !== \'undefined\' && window.__ST_IS_SCROLLING__ && scrollWaitUsedMs < 1500)) {',
                '                        await _yieldSlice();',
                '                    }',
                '                }',
                '                _pushStr(\'}\');',
                '            };',
                '            for (let idx = 0; idx < allItems.length; idx++) {',
                '                if (idx > 0) _pushStr(\'\\n\');',
                '                const item = allItems[idx];',
                '                const isHeavyItem = typeof _stEstJsonBytes === \'function\' && _stEstJsonBytes(item, 524288, 1200) >= 524288;',
                '                if (isHeavyItem) {',
                '                    _flushChunk();',
                '                    const savedBlobLen = blobParts.length;',
                '                    try {',
                '                        await _appendJson(item, 0);',
                '                    } catch {',
                '                        blobParts.length = savedBlobLen;',
                '                        chunkParts = []; chunkChars = 0;',
                '                        smallParts = []; smallChars = 0;',
                '                        _pushStr(JSON.stringify(item));',
                '                    }',
                '                } else {',
                '                    _pushStr(JSON.stringify(item));',
                '                }',
                '                if (chunkChars + smallChars >= 1048576 || performance.now() - t0 > 4 || (typeof window !== \'undefined\' && window.__ST_IS_SCROLLING__ && scrollWaitUsedMs < 1500)) {',
                '                    await _yieldSlice();',
                '                }',
                '            }',
                '            if (typeof window !== \'undefined\' && window.__ST_IS_SCROLLING__ && typeof window.__ST_WAIT_SCROLL_IDLE__ === \'function\' && scrollWaitUsedMs < 1500) {',
                '                await window.__ST_WAIT_SCROLL_IDLE__(350);',
                '            }',
                '            _flushChunk();',
                '            const blob = new Blob(blobParts, { type: \'application/x-ndjson; charset=utf-8\' });',
            ].join('\n');
            rChatClient = await patchJsFile(backup, chatScriptPath, (src) => {
                if (isCoreHookApplied('patch_chats_buffer', 'public/script.js', src)) {
                    return { status: 'already_applied' };
                }
                let out = src;
                let changed = false;

                // 1a. Upgrade stock OR v4.8/v5.0 getChat() NDJSON Reader to O(N) pendingParts + in-flight clone strip
                const v510GetChatReader = `        // [ST-LagFix v5.1.0 / v11.3.2] _stO1NdjsonRead: O(N) NDJSON line parser + loaded-byte tracker
        let data;
        let _stReadBytes = 0;
        const _stCt = (response.headers.get('content-type') || '').toLowerCase();
        if (_stCt.includes('application/x-ndjson') && response.body?.getReader) {
            data = [];
            const reader = response.body.getReader();
            const decoder = new TextDecoder('utf-8');
            let pendingParts = [];
            let t0 = performance.now();
            const _stPushLine = (rawLine) => {
                const tr = rawLine.trim();
                if (!tr) return;
                const obj = JSON.parse(tr);
                data.push(obj);
            };
            for (;;) {
                const { value, done } = await reader.read();
                if (done) break;
                _stReadBytes += value?.byteLength || 0;
                const chunkText = decoder.decode(value, { stream: true });
                if (!chunkText) continue;
                let firstNl = chunkText.indexOf('\\n');
                if (firstNl === -1) {
                    pendingParts.push(chunkText);
                    continue;
                }
                const firstLine = pendingParts.length ? (pendingParts.join('') + chunkText.slice(0, firstNl)) : chunkText.slice(0, firstNl);
                pendingParts.length = 0;
                if (firstLine) _stPushLine(firstLine);
                let searchFrom = firstNl + 1;
                let nlIdx = chunkText.indexOf('\\n', searchFrom);
                while (nlIdx !== -1) {
                    const line = chunkText.slice(searchFrom, nlIdx);
                    searchFrom = nlIdx + 1;
                    if (line) _stPushLine(line);
                    if (performance.now() - t0 > 12) {
                        await new Promise((r) => setTimeout(r, 0));
                        t0 = performance.now();
                    }
                    nlIdx = chunkText.indexOf('\\n', searchFrom);
                }
                if (searchFrom < chunkText.length) pendingParts.push(chunkText.slice(searchFrom));
                if (performance.now() - t0 > 12) {
                    await new Promise((r) => setTimeout(r, 0));
                    t0 = performance.now();
                }
            }
            const tail = (pendingParts.length ? pendingParts.join('') : '') + decoder.decode();
            pendingParts.length = 0;
            if (tail.trim()) {
                for (const ln of tail.trim().split('\\n')) {
                    if (ln.trim()) _stPushLine(ln);
                }
            }
            if (typeof _stRecordLoadedChatBytes === 'function') _stRecordLoadedChatBytes(characters[this_chid]?.chat, _stReadBytes);
        } else {
            data = await response.json();
        }`;

                if (!out.includes('_stO1NdjsonRead')) {
                    const oldStockGetChat = `        const response = await fetch('/api/chats/get', {\n            method: 'POST',\n            headers: getRequestHeaders(),\n            cache: 'no-cache',\n            body: JSON.stringify({\n                ch_name: characters[this_chid].name,\n                file_name: characters[this_chid].chat,\n                avatar_url: characters[this_chid].avatar,\n            }),\n        });\n\n        if (!response.ok) {\n            throw new Error('Chat could not be loaded');\n        }\n\n        const data = await response.json();`;
                    const oldStockGetChatV120 = `        const response = await fetch('/api/chats/get', {\n            method: 'POST',\n            headers: getRequestHeaders(),\n            cache: 'no-cache',\n            body: JSON.stringify({\n                ch_name: characters[characterId].name,\n                file_name: chatName,\n                avatar_url: characters[characterId].avatar,\n            }),\n        });\n\n        if (!response.ok) {\n            throw new Error('Chat could not be loaded');\n        }\n\n        data = await response.json();`;
                    const v510GetChatReaderV120 = v510GetChatReader
                        .replace('        let data;\n', '')
                        .replace('characters[this_chid]?.chat', 'chatName');
                    const oldV480Reader = `        // [ST-LagFix v4.8.0] Streaming NDJSON line-by-line parser for >128 MB saves (bypasses V8 512 MiB string ceiling!)\n        let data;\n        const _stCt = (response.headers.get('content-type') || '').toLowerCase();\n        if (_stCt.includes('application/x-ndjson') && response.body?.getReader) {\n            data = [];\n            const reader = response.body.getReader();\n            const decoder = new TextDecoder('utf-8');\n            let leftover = '';\n            let t0 = performance.now();\n            for (;;) {\n                const { value, done } = await reader.read();\n                if (done) break;\n                leftover += decoder.decode(value, { stream: true });\n                let searchFrom = 0;\n                let nlIdx = leftover.indexOf('\\n', searchFrom);\n                while (nlIdx !== -1) {\n                    const line = leftover.slice(searchFrom, nlIdx).trim();\n                    searchFrom = nlIdx + 1;\n                    if (line) data.push(JSON.parse(line));\n                    if (performance.now() - t0 > 14) {\n                        await new Promise((r) => setTimeout(r, 0));\n                        t0 = performance.now();\n                    }\n                    nlIdx = leftover.indexOf('\\n', searchFrom);\n                }\n                if (searchFrom > 0) leftover = leftover.slice(searchFrom);\n            }\n            leftover += decoder.decode();\n            if (leftover.trim()) {\n                for (const ln of leftover.trim().split('\\n')) {\n                    if (ln.trim()) data.push(JSON.parse(ln.trim()));\n                }\n            }\n        } else {\n            data = await response.json();\n        }`;
                    if (out.includes(oldV480Reader)) {
                        out = out.replace(oldV480Reader, () => v510GetChatReader);
                        changed = true;
                    } else if (out.includes(oldStockGetChatV120)) {
                        const newGetChatFullV120 = `        const response = await fetch('/api/chats/get', {\n            method: 'POST',\n            headers: { ...getRequestHeaders(), 'X-ST-NDJSON': '1' },\n            cache: 'no-cache',\n            body: JSON.stringify({\n                ch_name: characters[characterId].name,\n                file_name: chatName,\n                avatar_url: characters[characterId].avatar,\n            }),\n        });\n\n        if (!response.ok) {\n            throw new Error('Chat could not be loaded');\n        }\n\n${v510GetChatReaderV120}`;
                        out = out.replace(oldStockGetChatV120, () => newGetChatFullV120);
                        changed = true;
                    } else if (out.includes(oldStockGetChat)) {
                        const newGetChatFull = `        const response = await fetch('/api/chats/get', {\n            method: 'POST',\n            headers: { ...getRequestHeaders(), 'X-ST-NDJSON': '1' },\n            cache: 'no-cache',\n            body: JSON.stringify({\n                ch_name: characters[this_chid].name,\n                file_name: characters[this_chid].chat,\n                avatar_url: characters[this_chid].avatar,\n            }),\n        });\n\n        if (!response.ok) {\n            throw new Error('Chat could not be loaded');\n        }\n\n${v510GetChatReader}`;
                        out = out.replace(oldStockGetChat, () => newGetChatFull);
                        changed = true;
                    }
                } else if (!out.includes('let _stReadBytes = 0;')) {
                    const existingV510ReaderRe = /        \/\/ \[ST-LagFix v5\.1\.0[^\n]*\r?\n        let data;\r?\n        const _stCt = \(response\.headers\.get\('content-type'\) \|\| ''\)\.toLowerCase\(\);[\s\S]*?        \} else \{\r?\n            data = await response\.json\(\);\r?\n        \}/;
                    if (existingV510ReaderRe.test(out)) {
                        out = out.replace(existingV510ReaderRe, () => v510GetChatReader);
                        changed = true;
                    }
                }

                // 1b. Loop push (prevents spread call-stack overflow) + Anti-Overwrite Guard in getChat() catch
                if (!out.includes('_stSafeGetChatGuard')) {
                    const oldTail = `            /** @type {ChatHeader} */\n            const chatHeader = data.shift();\n            chat_metadata = chatHeader?.chat_metadata ?? {};\n            chat.splice(0, chat.length, ...data);\n            chat.forEach(ensureMessageMediaIsArray);\n        } else {\n            // An empty/corrupted chat file\n            chat.splice(0, chat.length);\n            chat_metadata = {};\n        }\n        if (!chat_metadata.integrity) {\n            chat_metadata.integrity = uuidv4();\n        }\n        await getChatResult();\n        eventSource.emit(event_types.CHAT_LOADED, { detail: { id: this_chid, character: characters[this_chid] } });\n\n        // Focus on the textarea if not already focused on a visible text input\n        delay(debounce_timeout.short).then(() => {\n            if ($(document.activeElement).is('input:visible, textarea:visible')) {\n                return;\n            }\n            $('#send_textarea').trigger('click').trigger('focus');\n        });\n    } catch (error) {\n        await getChatResult();\n        console.log(error);\n    }`;
                    const newTail = `            /** @type {ChatHeader} */\n            const chatHeader = data.shift();\n            chat_metadata = chatHeader?.chat_metadata ?? {};\n            chat.length = 0;\n            for (let _di = 0; _di < data.length; _di++) {\n                chat.push(data[_di]);\n            }\n            chat.forEach(ensureMessageMediaIsArray);\n        } else {\n            // An empty/corrupted chat file\n            chat.length = 0;\n            chat_metadata = {};\n        }\n        if (!chat_metadata.integrity) {\n            chat_metadata.integrity = uuidv4();\n        }\n        await getChatResult();\n        eventSource.emit(event_types.CHAT_LOADED, { detail: { id: this_chid, character: characters[this_chid] } });\n\n        // Focus on the textarea if not already focused on a visible text input\n        delay(debounce_timeout.short).then(() => {\n            if ($(document.activeElement).is('input:visible, textarea:visible')) {\n                return;\n            }\n            $('#send_textarea').trigger('click').trigger('focus');\n        });\n    } catch (error) {\n        // [ST-LagFix v5.1.0] _stSafeGetChatGuard: never overwrite existing chat save on disk with fallback greeting when load fails\n        console.error('[ST-LagFix] getChat load failed — aborted safely without overwriting save:', error);\n        if (characters[this_chid]?.chat) {\n            try { toastr?.error?.('Không thể tải file chat (đã chặn ghi đè để bảo vệ file save!). Hãy thử lại hoặc dùng ⚡ Import >500MB.'); } catch {}\n            return;\n        }\n        await getChatResult();\n    }`;
                    const oldTailV120 = `            /** @type {ChatHeader} */\n            const chatHeader = data.shift();\n            chat_metadata = chatHeader?.chat_metadata ?? {};\n            chat.splice(0, chat.length, ...data);\n            chat.forEach(ensureMessageMediaIsArray);\n        } else {\n            // An empty chat file\n            chat.splice(0, chat.length);\n            chat_metadata = {};\n        }`;
                    const newTailV120 = `            /** @type {ChatHeader} */\n            const chatHeader = data.shift();\n            chat_metadata = chatHeader?.chat_metadata ?? {};\n            // [ST-LagFix v11.5.1] _stSafeGetChatGuard: loop push avoids call-stack overflow while preserving ST 1.20.0 reloadAfterChatLoadError\n            chat.length = 0;\n            for (let _di = 0; _di < data.length; _di++) {\n                chat.push(data[_di]);\n            }\n            chat.forEach(ensureMessageMediaIsArray);\n        } else {\n            // An empty chat file\n            chat.length = 0;\n            chat_metadata = {};\n        }`;
                    if (out.includes(oldTailV120)) {
                        out = out.replace(oldTailV120, () => newTailV120);
                        changed = true;
                    } else if (out.includes(oldTail)) {
                        out = out.replace(oldTail, () => newTail);
                        changed = true;
                    }
                }

                // 2. Client rolling compaction + zero-longtask time-sliced NDJSON Blob streaming save in saveChat()
                if (!out.includes('/api/chats/st-save-stream')) {
                    const oldSaveChat = `    try {\n        const saveChatRequest = await compressRequest({\n            method: 'POST',\n            cache: 'no-cache',\n            headers: getRequestHeaders(),\n            body: JSON.stringify({\n                ch_name: characters[this_chid].name,\n                file_name: fileName,\n                chat: [chatHeader, ...trimmedChat],\n                avatar_url: characters[this_chid].avatar,\n                force: force,\n            }),\n        });\n        const result = await fetch('/api/chats/save', saveChatRequest);\n\n        if (result.ok) {\n            return;\n        }`;
                    const oldSaveChatV120 = `    try {\n        const saveChatRequest = await compressRequest({\n            method: 'POST',\n            cache: 'no-cache',\n            headers: getRequestHeaders(),\n            body: JSON.stringify({\n                ch_name: characters[this_chid].name,\n                file_name: fileName,\n                chat: [chatHeader, ...trimmedChat],\n                avatar_url: characters[this_chid].avatar,\n                force: force,\n                new_chat: newChat,\n            }),\n        });\n        const result = await fetch('/api/chats/save', saveChatRequest);\n\n        if (result.ok) {\n            return;\n        }`;
                    const newSaveChat = `    try {\n        // [ST-LagFix v9.0.8] _stSaveSafetyShieldV908: lossless NDJSON Blob streaming save (>=12MB or serialization fallback)\n${newStreamHdrV1132}\n            const rawHeaders = getRequestHeaders() || {};\n            const headers = { ...rawHeaders };\n            delete headers['content-type'];\n            delete headers['Content-Type'];\n            headers['Content-Type'] = 'application/x-ndjson; charset=utf-8';\n            const qs = new URLSearchParams({\n                avatar_url: String((typeof _stSnapAvatar !== 'undefined' && _stSnapAvatar) ? _stSnapAvatar : (characters[this_chid]?.avatar || '')),\n                file_name: String(fileName || ''),\n                force: force ? '1' : '0',\n                total_lines: String(allItems.length),\n                ...(typeof newChat !== 'undefined' && newChat ? { new_chat: '1' } : {}),\n            });\n            return await fetch('/api/chats/st-save-stream?' + qs.toString(), {\n                method: 'POST',\n                cache: 'no-cache',\n                credentials: 'same-origin',\n                headers,\n                body: blob,\n            });\n        };\n        const _stLegacySave = async () => {\n            const saveChatRequest = await compressRequest({\n                method: 'POST',\n                cache: 'no-cache',\n                headers: getRequestHeaders(),\n                body: JSON.stringify({\n                    ch_name: (typeof _stSnapCharName !== 'undefined' && _stSnapCharName) ? _stSnapCharName : characters[this_chid]?.name,\n                    file_name: fileName,\n                    chat: [chatHeader, ...trimmedChat],\n                    avatar_url: (typeof _stSnapAvatar !== 'undefined' && _stSnapAvatar) ? _stSnapAvatar : characters[this_chid]?.avatar,\n                    force: force,\n                    ...(typeof newChat !== 'undefined' ? { new_chat: newChat } : {}),\n                }),\n            });\n            return await fetch('/api/chats/save', saveChatRequest);\n        };\n${mvuApproxBlockV1132}\n        let result;\n${newSaveDispatchV1095}\n\n        if (result.ok) {\n            if (typeof _stSnapChatSynced === 'function') setTimeout(_stSnapChatSynced, 0);\n            return;\n        }`;
                    if (out.includes(oldSaveChatV120)) {
                        out = out.replace(oldSaveChatV120, () => newSaveChat);
                        changed = true;
                    } else if (out.includes(oldSaveChat)) {
                        out = out.replace(oldSaveChat, () => newSaveChat);
                        changed = true;
                    }
                } else if (out.includes('(idx & 63) === 63')) {
                    const oldSliceLoop = `            for (let idx = 0; idx < allItems.length; idx++) {\n                if (idx > 0) parts.push('\\n');\n                parts.push(JSON.stringify(allItems[idx]));\n                if (allItems.length >= 200 && (idx & 63) === 63 && performance.now() - t0 > 14) {\n                    await new Promise((r) => setTimeout(r, 0));\n                    t0 = performance.now();\n                }\n            }`;
                    const newSliceLoop = `            for (let idx = 0; idx < allItems.length; idx++) {\n                if (idx > 0) parts.push('\\n');\n                parts.push(JSON.stringify(allItems[idx]));\n                if (performance.now() - t0 > 12) {\n                    await new Promise((r) => setTimeout(r, 0));\n                    t0 = performance.now();\n                }\n            }`;
                    if (out.includes(oldSliceLoop)) {
                        out = out.replace(oldSliceLoop, () => newSliceLoop);
                        changed = true;
                    }
                    const oldDispatch = `        let result;\n        if (trimmedChat.length >= 120) {`;
                    const newDispatch = `        let _stEstHeavy = trimmedChat.length >= 120;\n        if (!_stEstHeavy && trimmedChat.length > 0) {\n            const _s0 = trimmedChat[0]?.mes?.length || 0;\n            const _sm = trimmedChat[trimmedChat.length >> 1]?.mes?.length || 0;\n            const _sl = trimmedChat[trimmedChat.length - 1]?.mes?.length || 0;\n            if ((_s0 + _sm + _sl) / 3 * trimmedChat.length > 8 * 1024 * 1024) _stEstHeavy = true;\n        }\n        let result;\n        if (_stEstHeavy) {`;
                    if (out.includes(oldDispatch)) {
                        out = out.replace(oldDispatch, () => newDispatch);
                        changed = true;
                    }
                }

                // 3. v6.1.0/v6.2.0 Upgrade: CHAT_CHANGED save coalescer, saveMetadata no-op guard, async _stSnapChatSynced, and heavy-variables _stEstHeavy
                if (out.includes('_stSaveChatCoalesceV61') && !out.includes('setTimeout(_stSnapChatSynced, 0)')) {
                    const syncOk = `        if (result.ok) {\n            if (typeof _stSnapChatSynced === 'function') _stSnapChatSynced();\n            return;\n        }`;
                    const asyncOk = `        if (result.ok) {\n            if (typeof _stSnapChatSynced === 'function') setTimeout(_stSnapChatSynced, 0);\n            return;\n        }`;
                    if (out.includes(syncOk)) {
                        out = out.replace(syncOk, () => asyncOk);
                        changed = true;
                    }
                }
                if (!out.includes('_stSaveChatCoalesceV61')) {
                    const oldEstHeavyOnly = `        let _stEstHeavy = trimmedChat.length >= 120;\n        if (!_stEstHeavy && trimmedChat.length > 0) {\n            const _s0 = trimmedChat[0]?.mes?.length || 0;\n            const _sm = trimmedChat[trimmedChat.length >> 1]?.mes?.length || 0;\n            const _sl = trimmedChat[trimmedChat.length - 1]?.mes?.length || 0;\n            if ((_s0 + _sm + _sl) / 3 * trimmedChat.length > 8 * 1024 * 1024) _stEstHeavy = true;\n        }`;
                    const newEstHeavyOnly = `        let _stEstHeavy = trimmedChat.length >= 120;\n        if (!_stEstHeavy && trimmedChat.length > 0) {\n            const _lastM = trimmedChat[trimmedChat.length - 1];\n            const _midM = trimmedChat[trimmedChat.length >> 1];\n            const _s0 = trimmedChat[0]?.mes?.length || 0;\n            const _sm = _midM?.mes?.length || 0;\n            const _sl = _lastM?.mes?.length || 0;\n            if ((_s0 + _sm + _sl) / 3 * trimmedChat.length > 4 * 1024 * 1024) _stEstHeavy = true;\n            else if (trimmedChat.length >= 10 && (Array.isArray(_lastM?.variables) || Array.isArray(_midM?.variables))) _stEstHeavy = true;\n            else if (trimmedChat.length >= 15 && metadata && typeof metadata === 'object' && (_lastM?.variables || metadata.variables)) _stEstHeavy = true;\n        }`;
                    if (out.includes(oldEstHeavyOnly)) {
                        out = out.replace(oldEstHeavyOnly, () => newEstHeavyOnly);
                        changed = true;
                    }

                    const oldResultOk = `        if (result.ok) {\n            return;\n        }\n\n        const errorData = await result.json();`;
                    const newResultOk = `        if (result.ok) {\n            if (typeof _stSnapChatSynced === 'function') setTimeout(_stSnapChatSynced, 0);\n            return;\n        }\n\n        const errorData = await result.json();`;
                    if (out.includes(oldResultOk)) {
                        out = out.replace(oldResultOk, () => newResultOk);
                        changed = true;
                    }

                    const oldSaveMeta = `export async function saveMetadata() {\n    return await saveChatConditional();\n}\n\nexport async function saveChatConditional() {\n    try {\n        await waitUntilCondition(() => !isChatSaving, DEFAULT_SAVE_EDIT_TIMEOUT, 100);\n    } catch {\n        console.warn('Timeout waiting for chat to save');\n        return;\n    }\n\n    try {\n        cancelDebouncedChatSave();\n\n        isChatSaving = true;\n\n        if (selected_group) {\n            await saveGroupChat(selected_group, true);\n        } else {\n            await saveChat();\n        }\n\n        // Save token and prompts cache to IndexedDB storage\n        saveTokenCache();\n        saveItemizedPrompts(getCurrentChatId());\n    } catch (error) {\n        console.error('Error saving chat', error);\n    } finally {\n        isChatSaving = false;\n    }\n}`;
                    const oldSaveMetaV120 = `export async function saveMetadata() {\n    return await saveChatConditional();\n}\n\n/**\n * Hard ceiling on how long saveChatConditional() will hold the save lock, in ms.\n * Guards against an await inside saveChat() that never settles.\n * @type {number}\n */\nconst SAVE_CHAT_HARD_TIMEOUT = 60000;\n\nexport async function saveChatConditional() {\n    try {\n        await waitUntilCondition(() => !isChatSaving, DEFAULT_SAVE_EDIT_TIMEOUT, 100);\n    } catch {\n        console.warn('Timeout waiting for chat to save');\n        return;\n    }\n\n    try {\n        cancelDebouncedChatSave();\n\n        isChatSaving = true;\n\n        // saveChat() can await a promise that never settles - notably the chat\n        // integrity Popup.show.input(), which waits on user input with no timeout.\n        // If that never resolves, the finally block below never runs, isChatSaving\n        // stays true for the life of the page, and every subsequent call bails out\n        // at the guard above and silently returns without saving. Race it so the\n        // lock is always released.\n        const savePromise = selected_group ? saveGroupChat(selected_group, true) : saveChat();\n        let saveTimer;\n        const saveTimeout = new Promise((_, reject) => {\n            saveTimer = setTimeout(() => reject(new Error('saveChat did not settle within the timeout; releasing the save lock')), SAVE_CHAT_HARD_TIMEOUT);\n        });\n        try {\n            await Promise.race([savePromise, saveTimeout]);\n        } finally {\n            clearTimeout(saveTimer);\n        }\n\n        // Save token and prompts cache to IndexedDB storage\n        saveTokenCache();\n        saveItemizedPrompts(getCurrentChatId());\n    } catch (error) {\n        console.error('Error saving chat', error);\n    } finally {\n        isChatSaving = false;\n    }\n}`;
                    const newSaveMeta = `// [ST-LagFix v9.0.9] _stSaveChatCoalesceV61 _stSaveSafetyShieldV909 (pass-through lossless — zero deferred/skipped saves)\nconst _stDeferredMetaOnly = false;\nconst _stDeferredFullSave = false;\nconst _stDeferredSaveTimer = null;\nfunction _stSnapChatSynced() {}\nasync function _stFlushDeferredChatSave() {}\n\nexport async function saveMetadata() {\n    return await saveChatConditional();\n}\n\nexport async function saveChatConditional() {\n    return await _stSaveChatConditionalCore();\n}\n\nasync function _stSaveChatConditionalCore() {\n    try {\n        await waitUntilCondition(() => !isChatSaving, DEFAULT_SAVE_EDIT_TIMEOUT, 100);\n    } catch {\n        console.warn('Timeout waiting for chat to save');\n        return;\n    }\n\n    try {\n        cancelDebouncedChatSave();\n\n        isChatSaving = true;\n\n        if (selected_group) {\n            await saveGroupChat(selected_group, true);\n        } else {\n            await saveChat();\n        }\n\n        // Save token and prompts cache to IndexedDB storage\n        saveTokenCache();\n        saveItemizedPrompts(getCurrentChatId());\n    } catch (error) {\n        console.error('Error saving chat', error);\n    } finally {\n        isChatSaving = false;\n    }\n}`;
                    const newSaveMetaV120 = `// [ST-LagFix v9.0.9 / v11.5.1] _stSaveChatCoalesceV61 _stSaveSafetyShieldV909 (pass-through lossless + preserves ST 1.20.0 PR #5983 SAVE_CHAT_HARD_TIMEOUT)\nconst _stDeferredMetaOnly = false;\nconst _stDeferredFullSave = false;\nconst _stDeferredSaveTimer = null;\nfunction _stSnapChatSynced() {}\nasync function _stFlushDeferredChatSave() {}\nconst SAVE_CHAT_HARD_TIMEOUT = 60000;\n\nexport async function saveMetadata() {\n    return await saveChatConditional();\n}\n\nexport async function saveChatConditional() {\n    return await _stSaveChatConditionalCore();\n}\n\nasync function _stSaveChatConditionalCore() {\n    try {\n        await waitUntilCondition(() => !isChatSaving, DEFAULT_SAVE_EDIT_TIMEOUT, 100);\n    } catch {\n        console.warn('Timeout waiting for chat to save');\n        return;\n    }\n\n    try {\n        cancelDebouncedChatSave();\n\n        isChatSaving = true;\n\n        const savePromise = selected_group ? saveGroupChat(selected_group, true) : saveChat();\n        let saveTimer;\n        const saveTimeout = new Promise((_, reject) => {\n            saveTimer = setTimeout(() => reject(new Error('saveChat did not settle within the timeout; releasing the save lock')), SAVE_CHAT_HARD_TIMEOUT);\n        });\n        try {\n            await Promise.race([savePromise, saveTimeout]);\n        } finally {\n            clearTimeout(saveTimer);\n        }\n\n        // Save token and prompts cache to IndexedDB storage\n        saveTokenCache();\n        saveItemizedPrompts(getCurrentChatId());\n    } catch (error) {\n        console.error('Error saving chat', error);\n    } finally {\n        isChatSaving = false;\n    }\n}`;

                    const oldSaveMetaV1201 = `export async function saveMetadata() {\n    return await saveChatConditional();\n}\n\n/**\n * Hard ceiling on how long saveChatConditional() will hold the save lock, in ms.\n * Guards against an await inside saveChat() that never settles.\n * @type {number}\n */\nconst SAVE_CHAT_HARD_TIMEOUT = 60000;\n\n/**\n * Saves the current chat after any save in progress has finished.\n * After a chat failed to load, it saves nothing and never settles, so that the caller doesn't go on with that chat.\n * @param {object} [options] Additional options\n * @param {boolean} [options.newChat] The chat was just started, so it must not replace a chat file that has messages\n */\nexport async function saveChatConditional({ newChat = false } = {}) {\n    const chatId = getCurrentChatId();\n    const characterId = this_chid;\n    const groupId = selected_group;\n    const isSameChat = () => getCurrentChatId() === chatId && this_chid === characterId && selected_group === groupId;\n    try {\n        // A chat that fails to load ends the wait, since nothing is saved after that.\n        await waitUntilCondition(() => !isChatSaving || chatLoadFailed, DEFAULT_SAVE_EDIT_TIMEOUT, 100);\n    } catch {\n        if (!chatLoadFailed) {\n            console.warn('Timeout waiting for chat to save');\n            return;\n        }\n    }\n\n    if (chatLoadFailed) {\n        return new Promise(() => { });\n    }\n\n    // A save is only for the chat it was asked for. Another chat may have been opened while it waited.\n    if (!isSameChat()) {\n        return;\n    }\n\n    try {\n        cancelDebouncedChatSave();\n\n        isChatSaving = true;\n\n        // saveChat() can await a promise that never settles - notably the chat\n        // integrity Popup.show.input(), which waits on user input with no timeout.\n        // If that never resolves, the finally block below never runs, isChatSaving\n        // stays true for the life of the page, and every subsequent call bails out\n        // at the guard above and silently returns without saving. Race it so the\n        // lock is always released.\n        const savePromise = selected_group ? saveGroupChat(selected_group, true, false, newChat) : saveChat({ newChat });\n        let saveTimer;\n        const saveTimeout = new Promise((_, reject) => {\n            saveTimer = setTimeout(() => reject(new Error('saveChat did not settle within the timeout; releasing the save lock')), SAVE_CHAT_HARD_TIMEOUT);\n        });\n        try {\n            await Promise.race([savePromise, saveTimeout]);\n        } finally {\n            clearTimeout(saveTimer);\n        }\n\n        // Save token and prompts cache to IndexedDB storage, but not under another chat or while a chat loads\n        if (isSameChat() && !isChatLoading) {\n            saveTokenCache();\n            saveItemizedPrompts(chatId);\n        }\n    } catch (error) {\n        console.error('Error saving chat', error);\n    } finally {\n        isChatSaving = false;\n    }\n\n    // The save can end in a load error, whose popup can outlast the timeout above.\n    if (chatLoadFailed) {\n        return new Promise(() => { });\n    }\n}`;
                    const newSaveMetaV1201 = `// [ST-LagFix v9.0.9 / v11.5.1] _stSaveChatCoalesceV61 _stSaveSafetyShieldV909 (pass-through lossless + preserves ST 1.20.1 saveChatConditional guards)\nconst _stDeferredMetaOnly = false;\nconst _stDeferredFullSave = false;\nconst _stDeferredSaveTimer = null;\nfunction _stSnapChatSynced() {}\nasync function _stFlushDeferredChatSave() {}\nconst SAVE_CHAT_HARD_TIMEOUT = 60000;\n\nexport async function saveMetadata() {\n    return await saveChatConditional();\n}\n\nexport async function saveChatConditional({ newChat = false } = {}) {\n    return await _stSaveChatConditionalCore({ newChat });\n}\n\nasync function _stSaveChatConditionalCore({ newChat = false } = {}) {\n    const chatId = getCurrentChatId();\n    const characterId = this_chid;\n    const groupId = selected_group;\n    const isSameChat = () => getCurrentChatId() === chatId && this_chid === characterId && selected_group === groupId;\n    try {\n        await waitUntilCondition(() => !isChatSaving || chatLoadFailed, DEFAULT_SAVE_EDIT_TIMEOUT, 100);\n    } catch {\n        if (!chatLoadFailed) {\n            console.warn('Timeout waiting for chat to save');\n            return;\n        }\n    }\n\n    if (chatLoadFailed) {\n        return new Promise(() => { });\n    }\n\n    if (!isSameChat()) {\n        return;\n    }\n\n    try {\n        cancelDebouncedChatSave();\n\n        isChatSaving = true;\n\n        const savePromise = selected_group ? saveGroupChat(selected_group, true, false, newChat) : saveChat({ newChat });\n        let saveTimer;\n        const saveTimeout = new Promise((_, reject) => {\n            saveTimer = setTimeout(() => reject(new Error('saveChat did not settle within the timeout; releasing the save lock')), SAVE_CHAT_HARD_TIMEOUT);\n        });\n        try {\n            await Promise.race([savePromise, saveTimeout]);\n        } finally {\n            clearTimeout(saveTimer);\n        }\n\n        if (isSameChat() && !isChatLoading) {\n            saveTokenCache();\n            saveItemizedPrompts(chatId);\n        }\n    } catch (error) {\n        console.error('Error saving chat', error);\n    } finally {\n        isChatSaving = false;\n    }\n\n    if (chatLoadFailed) {\n        return new Promise(() => { });\n    }\n}`;
                    if (out.includes(oldSaveMetaV1201)) {
                        out = out.replace(oldSaveMetaV1201, () => newSaveMetaV1201);
                        changed = true;
                    } else if (out.includes(oldSaveMetaV120)) {
                        out = out.replace(oldSaveMetaV120, () => newSaveMetaV120);
                        changed = true;
                    } else if (out.includes(oldSaveMeta)) {
                        out = out.replace(oldSaveMeta, () => newSaveMeta);
                        changed = true;
                    }
                }

                // 4. v7.0.0 / v11.3.2 Upgrade: Scroll-aware cooperative streaming save with bounded 4ms JSON-to-Blob time-slicing
                if (!out.includes('_stStreamSaveScrollAwareV7') || (out.includes('const _stSendStreamSave = async () => {') && !out.includes('_stChunkedBlobSaveV1132'))) {
                    const fallbackStreamRe = /        const _stSendStreamSave = async \(\) => \{\r?\n[\s\S]*?const blob = new Blob\((?:parts|blobParts), \{ type: 'application\/x-ndjson; charset=utf-8' \}\);/;
                    if (fallbackStreamRe.test(out)) {
                        out = out.replace(fallbackStreamRe, () => newStreamHdrV1132);
                        changed = true;
                    }
                }

                // 5. v7.0.0 Upgrade: Block spurious 0-message saveChat() during clearChat -> getChat() switch window (_stChatLoadSaveGuardV7)
                if (!out.includes('_stChatLoadSaveGuardV7')) {
                    const oldGetChatHdr = `export async function getChat() {\n    try {`;
                    const oldGetChatTail = `        console.error('[ST-LagFix] getChat load failed — aborted safely without overwriting save:', error);\n        if (characters[this_chid]?.chat) {\n            try { toastr?.error?.('Không thể tải file chat (đã chặn ghi đè để bảo vệ file save!). Hãy thử lại hoặc dùng ⚡ Import >500MB.'); } catch {}\n            return;\n        }\n        await getChatResult();\n    }\n}`;
                    const oldTrimmed = `    const trimmedChat = Array.isArray(chatData)\n        ? chatData\n        : (mesId !== undefined && mesId >= 0 && mesId < chat.length)\n            ? chat.slice(0, Number(mesId) + 1)\n            : chat.slice();\n\n    /** @type {ChatHeader} */\n    const chatHeader = {`;
                    if (!out.includes('let _stIsChatLoading') && out.includes(oldGetChatHdr) && out.includes(oldGetChatTail)) {
                        out = out
                            .replace(oldGetChatHdr, () => `let _stIsChatLoading = false;\nexport async function getChat() {\n    _stIsChatLoading = true;\n    try {`)
                            .replace(oldGetChatTail, () => `        console.error('[ST-LagFix] getChat load failed — aborted safely without overwriting save:', error);\n        if (characters[this_chid]?.chat) {\n            try { toastr?.error?.('Không thể tải file chat (đã chặn ghi đè để bảo vệ file save!). Hãy thử lại hoặc dùng ⚡ Import >500MB.'); } catch {}\n            return;\n        }\n        await getChatResult();\n    } finally {\n        _stIsChatLoading = false;\n    }\n}`);
                        changed = true;
                    }
                    if (out.includes(oldTrimmed)) {
                        out = out.replace(oldTrimmed, () => `    const trimmedChat = Array.isArray(chatData)\n        ? chatData\n        : (mesId !== undefined && mesId >= 0 && mesId < chat.length)\n            ? chat.slice(0, Number(mesId) + 1)\n            : chat.slice();\n\n    // [ST-LagFix v9.0.8] _stSaveSafetyShieldV908 (_stChatLoadSaveGuardV7): block unsafe saveChat() while loading/uninitialized\n    if (!force && chatData === undefined && (\n        (typeof _stIsChatLoading !== 'undefined' && _stIsChatLoading) ||\n        (trimmedChat.length === 0 && (!metadata?.integrity || !chat_metadata?.integrity)) ||\n        (trimmedChat.length === 1 && !metadata?.integrity && (trimmedChat[0]?.mes === '...' || !trimmedChat[0]?.name))\n    )) {\n        console.warn('[ST-LagFix] Blocked unsafe saveChat() while loading/uninitialized to protect save:', fileName);\n        return;\n    }\n\n    /** @type {ChatHeader} */\n    const chatHeader = {`);
                        changed = true;
                    }
                }

                // 6. v9.0.8 / v10.9.2 Upgrade: Remove client compaction, disable save deferral, fix selectCharacterById order, clear _stIsChatLoading before getChatResult, 64MB legacy-first dispatch
                //    Must also run when upgrading v5.x/v6.x where Step 5 planted _stSaveSafetyShieldV908 before Step 6 ran!
                if (!out.includes('_stSaveSafetyShieldV908') || out.includes('const _stKeepRecent = 30;') || out.includes('let _stEstHeavy =') || out.includes('// [ST-LagFix v6.1.0] _stSaveChatCoalesceV61') || out.includes('_stInChatChanged = true') || out.includes("'mqzn_chat_data' in obj.extra")) {
                    // 6a. Strip client NDJSON mqzn removal
                    const oldPushLineStrip = `                const obj = JSON.parse(tr);\n                if (data.length >= 1 && obj && typeof obj === 'object') {\n                    if (obj.extra && typeof obj.extra === 'object' && 'mqzn_chat_data' in obj.extra) delete obj.extra.mqzn_chat_data;\n                    if ('mqzn_chat_data' in obj) delete obj.mqzn_chat_data;\n                    if (Array.isArray(obj.variables)) {\n                        for (let _vi = 0; _vi < obj.variables.length; _vi++) {\n                            const _vsl = obj.variables[_vi];\n                            if (_vsl && typeof _vsl === 'object' && 'mqzn_chat_data' in _vsl) delete _vsl.mqzn_chat_data;\n                        }\n                    }\n                }\n                data.push(obj);`;
                    if (out.includes(oldPushLineStrip)) {
                        out = out.replace(oldPushLineStrip, () => '                const obj = JSON.parse(tr);\n                data.push(obj);');
                        changed = true;
                    }
                    // 6b. Strip client rolling compaction loop inside saveChat()
                    const compactRe = /(?:        \/\/ \[ST-LagFix[^\n]*\n)?        const _stKeepRecent = 30;[\s\S]*?(?=        const _stSendStreamSave = async \(\) => \{)/;
                    if (compactRe.test(out)) {
                        out = out.replace(compactRe, () => '        // [ST-LagFix v9.0.8] _stSaveSafetyShieldV908: lossless client save\n');
                        changed = true;
                    }
                    // 6c. Upgrade _stEstHeavy dispatch to v11.3.0 lossless MVU-aware >=12MB stream dispatch
                    const oldHeavyDispRe = /        let _stEstHeavy = trimmedChat\.length >= 120;[\s\S]*?        \}\s*\n        if \(result\.ok\)/;
                    if (oldHeavyDispRe.test(out)) {
                        out = out.replace(oldHeavyDispRe, () => `${mvuApproxBlockV1132}\n        let result;\n${newSaveDispatchV1095}\n        if (result.ok)`);
                        changed = true;
                    }
                    // 6d. Remove deferred CHAT_CHANGED cooldown & shallow metadata noop check
                    const oldCoalesceRe = /\/\/ \[ST-LagFix v6\.1\.0\] _stSaveChatCoalesceV61[\s\S]*?async function _stSaveChatConditionalCore\(\)/;
                    if (oldCoalesceRe.test(out)) {
                        out = out.replace(oldCoalesceRe, () => `// [ST-LagFix v9.0.9] _stSaveChatCoalesceV61 _stSaveSafetyShieldV909 (pass-through lossless — zero deferred/skipped saves)\nconst _stDeferredMetaOnly = false;\nconst _stDeferredFullSave = false;\nconst _stDeferredSaveTimer = null;\nfunction _stSnapChatSynced() {}\nasync function _stFlushDeferredChatSave() {}\n\nexport async function saveMetadata() {\n    return await saveChatConditional();\n}\n\nexport async function saveChatConditional() {\n    return await _stSaveChatConditionalCore();\n}\n\nasync function _stSaveChatConditionalCore()`);
                        changed = true;
                    }
                    const oldChatChangedWrap = `    _stSnapChatSynced();\n    _stInChatChanged = true;\n    try {\n        await eventSource.emit(event_types.CHAT_CHANGED, (getCurrentChatId()));\n    } finally {\n        _stInChatChanged = false;\n        _stFlushDeferredChatSave(false);\n    }`;
                    if (out.includes(oldChatChangedWrap)) {
                        out = out.replace(oldChatChangedWrap, () => '    await eventSource.emit(event_types.CHAT_CHANGED, (getCurrentChatId()));');
                        changed = true;
                    }
                }

                // 6e/6f/6g run idempotently even on fresh installs where Steps 2/5 already placed _stSaveSafetyShieldV908
                const oldSelectCharOrderV120 = `        if (!is_send_press) {\n            const isOpenOutdated = startChatOpen();\n            setCharacterId(undefined);\n            setCharacterName('');\n            resetSelectedGroup();\n            await clearChat({ clearData: true });\n            if (isOpenOutdated()) {\n                return;\n            }`;
                const newSelectCharOrderV120 = `        if (!is_send_press) {\n            const isOpenOutdated = startChatOpen();\n            await clearChat({ clearData: true });\n            if (isOpenOutdated()) {\n                return;\n            }\n            setCharacterId(undefined);\n            setCharacterName('');\n            resetSelectedGroup();`;
                const newSelectCharOrder = `        if (!is_send_press) {\n            await clearChat({ clearData: true });\n            setCharacterId(undefined);\n            setCharacterName('');\n            resetSelectedGroup();`;
                const hasFixedSelectOrder = /await\s+clearChat\s*\(\s*\{\s*clearData\s*:\s*true\s*\}\s*\)\s*;(?:\s*if\s*\(\s*isOpenOutdated\s*\(\s*\)\s*\)\s*\{\s*return;\s*\})?\s*setCharacterId\s*\(\s*undefined\s*\)/.test(out);
                if (!hasFixedSelectOrder) {
                    if (out.includes(oldSelectCharOrderV120)) {
                        out = out.replace(oldSelectCharOrderV120, () => newSelectCharOrderV120);
                        changed = true;
                    } else if (out.includes(oldSelectCharOrder)) {
                        out = out.replace(oldSelectCharOrder, () => newSelectCharOrder);
                        changed = true;
                    } else {
                        const stFlex = replaceTokenSequence(out, oldSelectCharOrder, null, newSelectCharOrder);
                        if (stFlex.ok && stFlex.content !== out) {
                            out = stFlex.content;
                            changed = true;
                        }
                    }
                }
                const newPreResult = `        if (!chat_metadata.integrity) {\n            chat_metadata.integrity = uuidv4();\n        }\n        _stIsChatLoading = false;\n        await getChatResult();`;
                const hasFixedPreResult = /_stIsChatLoading\s*=\s*false\s*;\s*await\s+getChatResult\s*\(\s*\)/.test(out);
                if (!hasFixedPreResult) {
                    if (out.includes(preResultAnchor)) {
                        out = out.replace(preResultAnchor, () => newPreResult);
                        changed = true;
                    } else {
                        const stPreRes = replaceTokenSequence(out, preResultAnchor, null, newPreResult);
                        if (stPreRes.ok && stPreRes.content !== out) {
                            out = stPreRes.content;
                            changed = true;
                        }
                    }
                }
                const oldGuard0Only = `    if (!force && chatData === undefined && (\n        (typeof _stIsChatLoading !== 'undefined' && _stIsChatLoading) ||\n        (trimmedChat.length === 0 && !metadata?.integrity) ||\n        (trimmedChat.length === 1 && !metadata?.integrity && (trimmedChat[0]?.mes === '...' || !trimmedChat[0]?.name))\n    )) {`;
                if (out.includes(oldGuard0Only)) {
                    out = out.replace(oldGuard0Only, () => `    if (!force && chatData === undefined && (\n        (typeof _stIsChatLoading !== 'undefined' && _stIsChatLoading) ||\n        (trimmedChat.length === 0 && (!metadata?.integrity || !chat_metadata?.integrity)) ||\n        (trimmedChat.length === 1 && !metadata?.integrity && (trimmedChat[0]?.mes === '...' || !trimmedChat[0]?.name))\n    )) {`);
                    changed = true;
                } else if (out.includes('(trimmedChat.length === 0 && !metadata?.integrity)')) {
                    out = out.replaceAll(
                        '(trimmedChat.length === 0 && !metadata?.integrity)',
                        '(trimmedChat.length === 0 && (!metadata?.integrity || !chat_metadata?.integrity))',
                    );
                    changed = true;
                }
                const oldGuardBlockRe = /    \/\/ \[ST-LagFix[^\n]*_stChatLoadSaveGuardV7\r?\n    if \(!force && chatData === undefined && trimmedChat\.length === 0 && \(_stIsChatLoading \|\| !chat_metadata\?\.integrity\)\) \{\r?\n[\s\S]*?        return;\r?\n    \}/;
                const newGuardBlock = `    // [ST-LagFix v9.0.8] _stSaveSafetyShieldV908 (_stChatLoadSaveGuardV7): block unsafe saveChat() during load/uninitialized window\n    if (!force && chatData === undefined && (\n        (typeof _stIsChatLoading !== 'undefined' && _stIsChatLoading) ||\n        (trimmedChat.length === 0 && (!metadata?.integrity || !chat_metadata?.integrity)) ||\n        (trimmedChat.length === 1 && !metadata?.integrity && (trimmedChat[0]?.mes === '...' || !trimmedChat[0]?.name))\n    )) {\n        console.warn('[ST-LagFix] Blocked unsafe saveChat() while loading/uninitialized to protect save:', fileName);\n        return;\n    }`;
                if (oldGuardBlockRe.test(out)) {
                    out = out.replace(oldGuardBlockRe, () => newGuardBlock);
                    changed = true;
                }
                if (!out.includes('_stSaveSafetyShieldV908')) {
                    const v8DeltaLine = "import { tryDeltaSaveChat, recordFullChatSynced, invalidateDeltaChatState } from './scripts/st-v8-chat-io.js';";
                    if (out.includes(v8DeltaLine)) {
                        out = out.replace(v8DeltaLine, () => `${v8DeltaLine}\n// _stSaveSafetyShieldV908`);
                        changed = true;
                    } else if (out.includes('export async function saveChat(')) {
                        out = `// _stSaveSafetyShieldV908\n${out}`;
                        changed = true;
                    }
                }

                // 7. v9.0.9 Upgrade: Remove undeclared _stDeferredMetaOnly/_stInChatChanged traps from clearChat/getChatResult
                if (out.includes('_stDeferredMetaOnly || _stDeferredFullSave') || out.includes('_stInChatChanged = true') || !out.includes('_stSaveSafetyShieldV909')) {
                    const brokenClearChatRe = /    if \(clearData && typeof _stFlushDeferredChatSave === 'function' && \(_stDeferredMetaOnly \|\| _stDeferredFullSave \|\| _stDeferredSaveTimer\)\) \{\r?\n        await _stFlushDeferredChatSave\(true\);\r?\n    \}\r?\n/g;
                    if (brokenClearChatRe.test(out)) {
                        out = out.replace(brokenClearChatRe, '');
                        changed = true;
                    }
                    const brokenChatChangedRe = /    _stSnapChatSynced\(\);\r?\n    _stInChatChanged = true;\r?\n    try \{\r?\n        (await eventSource\.emit\(event_types\.CHAT_CHANGED, \(getCurrentChatId\(\)\)\);)\r?\n    \} finally \{\r?\n        _stInChatChanged = false;\r?\n        _stFlushDeferredChatSave\(false\);\r?\n    \}/g;
                    if (brokenChatChangedRe.test(out)) {
                        out = out.replace(brokenChatChangedRe, '    $1');
                        changed = true;
                    }
                    const v908CoalesceHdr = `// [ST-LagFix v9.0.8] _stSaveChatCoalesceV61 (pass-through lossless — zero deferred/skipped saves)\nfunction _stSnapChatSynced() {}\nasync function _stFlushDeferredChatSave() {}`;
                    const v909CoalesceHdr = `// [ST-LagFix v9.0.9] _stSaveChatCoalesceV61 _stSaveSafetyShieldV909 (pass-through lossless — zero deferred/skipped saves)\nconst _stDeferredMetaOnly = false;\nconst _stDeferredFullSave = false;\nconst _stDeferredSaveTimer = null;\nfunction _stSnapChatSynced() {}\nasync function _stFlushDeferredChatSave() {}`;
                    if (out.includes(v908CoalesceHdr)) {
                        out = out.replace(v908CoalesceHdr, () => v909CoalesceHdr);
                        changed = true;
                    } else if (!out.includes('_stSaveSafetyShieldV909')) {
                        const v8DeltaLine = "import { tryDeltaSaveChat, recordFullChatSynced, invalidateDeltaChatState } from './scripts/st-v8-chat-io.js';";
                        if (out.includes(v8DeltaLine)) {
                            out = out.replace(v8DeltaLine, () => `${v8DeltaLine}\n// _stSaveSafetyShieldV909`);
                            changed = true;
                        } else if (out.includes('export async function saveChat(')) {
                            out = `// _stSaveSafetyShieldV909\n${out}`;
                            changed = true;
                        }
                    }
                }

                // 8. v10.9.5 / v11.2.0 / v11.3.2 Upgrade: Bidirectional 404/413/499/5xx save fallback + metadata-complete zero-stringify size estimate
                if (!out.includes('_stMvuSaveEstV1132')) {
                    if (out.includes(mvuApproxBlockV113)) {
                        out = out.replace(mvuApproxBlockV113, () => mvuApproxBlockV1132);
                        changed = true;
                    } else {
                        const oldApproxRe = /        let _stApproxBytes = 0;\r?\n        if \(trimmedChat\.length >= 400\) _stApproxBytes = 65 \* 1024 \* 1024;\r?\n        else if \(trimmedChat\.length > 0\) \{\r?\n            const _m0 = trimmedChat\[0\]\?\.mes\?\.length \|\| 0;\r?\n            const _mm = trimmedChat\[trimmedChat\.length >> 1\]\?\.mes\?\.length \|\| 0;\r?\n            const _ml = trimmedChat\[trimmedChat\.length - 1\]\?\.mes\?\.length \|\| 0;\r?\n            _stApproxBytes = Math\.round\(\(\(_m0 \+ _mm \+ _ml\) \/ 3\) \* trimmedChat\.length \* 1\.4\);\r?\n        \}/;
                        if (oldApproxRe.test(out)) {
                            out = out.replace(oldApproxRe, () => mvuApproxBlockV1132);
                            changed = true;
                        }
                    }
                }
                if (out.includes(oldSaveDispatchV908)) {
                    out = out.replace(oldSaveDispatchV908, () => newSaveDispatchV1095);
                    changed = true;
                } else if (out.includes('if (_stApproxBytes > 64 * 1024 * 1024) {') || !out.includes('result.status === 499')) {
                    const v1095DispatchRe = /        if \(_stApproxBytes > 64 \* 1024 \* 1024\) \{\r?\n            result = await _stSendStreamSave\(\);\r?\n            if \(result && \(result\.status === 404 \|\| (?:result\.status === 499 \|\| )?result\.status >= 500\)\) \{[\s\S]*?            \} catch \{\r?\n                result = await _stSendStreamSave\(\);\r?\n            \}\r?\n        \}/;
                    if (v1095DispatchRe.test(out)) {
                        out = out.replace(v1095DispatchRe, () => newSaveDispatchV1095);
                        changed = true;
                    } else {
                        const stDisp = replaceTokenSequence(out, oldSaveDispatchV908, null, newSaveDispatchV1095);
                        if (stDisp.ok && stDisp.content !== out) {
                            out = stDisp.content;
                            changed = true;
                        }
                    }
                }

                // 9. v11.3.1 / v11.3.2 Upgrade (_stSaveIntegrityGuardV1131 _stSaveIntegrityGuardV1132): Snapshot character target before async yields,
                //    track loaded bytes & _stActiveChatSaves, serialize overlapping saveChat() per file, guard clearChat() window, and backup BEFORE clearChat in doNewChat.
                if (!out.includes('_stSaveIntegrityGuardV1132') || !out.includes('_stSaveIntegrityGuardV1131') || out.includes('avatar_url: String(characters[this_chid].avatar') || out.includes('                    ch_name: characters[this_chid].name,')) {
                    const saveFnDeclRe = /export async function saveChat\([^\n]*\)\s*\{/;
                    const saveFnMatch = out.match(saveFnDeclRe);
                    const saveFnDecl = saveFnMatch ? saveFnMatch[0] : '';
                    const saveGuardHelpersV1131 = [
                        '// [ST-LagFix v11.3.1] _stSaveIntegrityGuardV1131: synchronous target snapshot, active-save tracking & per-file FIFO save queue',
                        'let _stActiveChatSaves = 0;',
                        'let _stIsClearingChat = false;',
                        'const _stClientSaveQueues = new Map();',
                        'function _stEnqueueClientChatSave(key, taskFn) {',
                        '    const prev = _stClientSaveQueues.get(key) || Promise.resolve();',
                        '    const next = prev.catch(() => {}).then(taskFn);',
                        '    _stClientSaveQueues.set(key, next);',
                        '    next.finally(() => {',
                        '        if (_stClientSaveQueues.get(key) === next) _stClientSaveQueues.delete(key);',
                        '    }).catch(() => {});',
                        '    return next;',
                        '}',
                    ].join('\n');
                    const saveGuardHelpersV1132 = [
                        '// [ST-LagFix v11.3.1 / v11.3.2] _stSaveIntegrityGuardV1131 _stSaveIntegrityGuardV1132: synchronous target snapshot, active-save tracking, loaded-byte tracker & bounded estimator',
                        'let _stActiveChatSaves = 0;',
                        'let _stIsClearingChat = false;',
                        'const _stClientSaveQueues = new Map();',
                        'const _stLoadedChatBytesByFile = new Map();',
                        'function _stRecordLoadedChatBytes(fileKey, bytes) {',
                        '    const k = String(fileKey || \'\');',
                        '    const n = Number(bytes) || 0;',
                        '    if (!k || n <= 0) return;',
                        '    if (_stLoadedChatBytesByFile.has(k)) _stLoadedChatBytesByFile.delete(k);',
                        '    else if (_stLoadedChatBytesByFile.size >= 32) {',
                        '        const oldest = _stLoadedChatBytesByFile.keys().next().value;',
                        '        if (oldest !== undefined) _stLoadedChatBytesByFile.delete(oldest);',
                        '    }',
                        '    _stLoadedChatBytesByFile.set(k, n);',
                        '}',
                        'function _stEstJsonBytes(root, limit = 12 * 1024 * 1024, maxNodes = 6000) {',
                        '    if (root == null) return 4;',
                        '    const rt = typeof root;',
                        '    if (rt === \'string\') return root.length + 2;',
                        '    if (rt !== \'object\') return 12;',
                        '    const stack = [root];',
                        '    let bytes = 0;',
                        '    let nodes = 0;',
                        '    while (stack.length > 0 && bytes < limit && nodes < maxNodes) {',
                        '        const cur = stack.pop();',
                        '        nodes++;',
                        '        if (cur == null) { bytes += 4; continue; }',
                        '        const t = typeof cur;',
                        '        if (t === \'string\') { bytes += cur.length + 2; continue; }',
                        '        if (t !== \'object\') { bytes += 12; continue; }',
                        '        if (Array.isArray(cur)) {',
                        '            bytes += 2 + cur.length;',
                        '            for (let i = cur.length - 1; i >= 0; i--) {',
                        '                const el = cur[i];',
                        '                if (el != null && typeof el === \'object\') stack.push(el);',
                        '                else if (typeof el === \'string\') bytes += el.length + 3;',
                        '                else bytes += 12;',
                        '                if (bytes >= limit) return bytes;',
                        '            }',
                        '        } else {',
                        '            const ks = Object.keys(cur);',
                        '            bytes += 2;',
                        '            for (let i = ks.length - 1; i >= 0; i--) {',
                        '                const k = ks[i];',
                        '                const v = cur[k];',
                        '                if (v === undefined || typeof v === \'function\' || typeof v === \'symbol\') continue;',
                        '                bytes += k.length + 4;',
                        '                if (v != null && typeof v === \'object\') stack.push(v);',
                        '                else if (typeof v === \'string\') bytes += v.length + 2;',
                        '                else bytes += 12;',
                        '                if (bytes >= limit) return bytes;',
                        '            }',
                        '        }',
                        '    }',
                        '    return bytes;',
                        '}',
                        'function _stEnqueueClientChatSave(key, taskFn) {',
                        '    const prev = _stClientSaveQueues.get(key) || Promise.resolve();',
                        '    const next = prev.catch(() => {}).then(taskFn);',
                        '    _stClientSaveQueues.set(key, next);',
                        '    next.finally(() => {',
                        '        if (_stClientSaveQueues.get(key) === next) _stClientSaveQueues.delete(key);',
                        '    }).catch(() => {});',
                        '    return next;',
                        '}',
                    ].join('\n');
                    if (out.includes(saveGuardHelpersV1131)) {
                        out = out.replace(saveGuardHelpersV1131, () => saveGuardHelpersV1132);
                        changed = true;
                    } else if (!out.includes('_stSaveIntegrityGuardV1132') && saveFnDecl) {
                        out = out.replace(saveFnDecl, () => `${saveGuardHelpersV1132}\n${saveFnDecl}`);
                        changed = true;
                    }

                    // 9a. Snapshot character avatar & name synchronously at top of saveChat()
                    const oldSnapBlock = [
                        '    const metadata = { ...chat_metadata, ...(withMetadata || {}) };',
                        '    const fileName = chatName ?? characters[this_chid]?.chat;',
                        '',
                        '    if (!fileName && name2 === neutralCharacterName) {',
                        '        // TODO: Do something for a temporary chat with no character.',
                        '        return;',
                        '    }',
                        '',
                        '    if (!fileName) {',
                        '        console.warn(\'saveChat called without chat_name and no chat file found\');',
                        '        return;',
                        '    }',
                        '',
                        '    characters[this_chid].date_last_chat = Date.now();',
                    ].join('\n');
                    const newSnapBlock = [
                        '    const _stSnapChar = characters[this_chid];',
                        '    const _stSnapAvatar = String(_stSnapChar?.avatar || \'\');',
                        '    const _stSnapCharName = String(_stSnapChar?.name || \'\');',
                        '    const metadata = { ...chat_metadata, ...(withMetadata || {}) };',
                        '    const fileName = chatName ?? _stSnapChar?.chat;',
                        '',
                        '    if (!fileName && name2 === neutralCharacterName) {',
                        '        // TODO: Do something for a temporary chat with no character.',
                        '        return;',
                        '    }',
                        '',
                        '    if (!fileName || !_stSnapAvatar) {',
                        '        console.warn(\'saveChat called without chat_name or character snapshot\');',
                        '        return;',
                        '    }',
                        '',
                        '    if (_stSnapChar) _stSnapChar.date_last_chat = Date.now();',
                    ].join('\n');
                    const oldSnapBlockV1201 = [
                        '    const metadata = { ...chat_metadata, ...(withMetadata || {}) };',
                        '    const fileName = chatName ?? characters[this_chid]?.chat;',
                        '    const characterId = this_chid;',
                        '    const chatId = getCurrentChatId();',
                        '    const isLoadStarted = watchChatLoads();',
                        '',
                        '    if (!fileName && name2 === neutralCharacterName) {',
                        '        // TODO: Do something for a temporary chat with no character.',
                        '        return;',
                        '    }',
                        '',
                        '    if (!fileName) {',
                        '        console.warn(\'saveChat called without chat_name and no chat file found\');',
                        '        return;',
                        '    }',
                        '',
                        '    // A chat snapshot passed in is saved as given. The chat in memory is incomplete while a chat loads.',
                        '    if (isChatLoading && !Array.isArray(chatData)) {',
                        '        console.warn(\'saveChat skipped: the chat is still loading\');',
                        '        return;',
                        '    }',
                        '',
                        '    characters[this_chid].date_last_chat = Date.now();',
                    ].join('\n');
                    const newSnapBlockV1201 = [
                        '    const _stSnapChar = characters[this_chid];',
                        '    const _stSnapAvatar = String(_stSnapChar?.avatar || \'\');',
                        '    const _stSnapCharName = String(_stSnapChar?.name || \'\');',
                        '    const metadata = { ...chat_metadata, ...(withMetadata || {}) };',
                        '    const fileName = chatName ?? _stSnapChar?.chat;',
                        '    const characterId = this_chid;',
                        '    const chatId = getCurrentChatId();',
                        '    const isLoadStarted = watchChatLoads();',
                        '',
                        '    if (!fileName && name2 === neutralCharacterName) {',
                        '        // TODO: Do something for a temporary chat with no character.',
                        '        return;',
                        '    }',
                        '',
                        '    if (!fileName || !_stSnapAvatar) {',
                        '        console.warn(\'saveChat called without chat_name or character snapshot\');',
                        '        return;',
                        '    }',
                        '',
                        '    // A chat snapshot passed in is saved as given. The chat in memory is incomplete while a chat loads.',
                        '    if (isChatLoading && !Array.isArray(chatData)) {',
                        '        console.warn(\'saveChat skipped: the chat is still loading\');',
                        '        return;',
                        '    }',
                        '',
                        '    if (_stSnapChar) _stSnapChar.date_last_chat = Date.now();',
                    ].join('\n');
                    if (out.includes(oldSnapBlockV1201)) {
                        out = out.replace(oldSnapBlockV1201, () => newSnapBlockV1201);
                        changed = true;
                    } else if (out.includes(oldSnapBlock)) {
                        out = out.replace(oldSnapBlock, () => newSnapBlock);
                        changed = true;
                    }

                    // Replace post-yield live characters[this_chid] lookups inside saveChat() with snapshotted _stSnapAvatar / _stSnapCharName
                    if (out.includes('const _stSnapAvatar = String(_stSnapChar?.avatar || \'\');')) {
                        const liveStreamAvatar = "avatar_url: String(characters[this_chid].avatar || ''),";
                        if (out.includes(liveStreamAvatar)) {
                            out = out.replace(liveStreamAvatar, 'avatar_url: _stSnapAvatar,');
                            changed = true;
                        }
                        const liveLegacyName = '                    ch_name: characters[this_chid].name,';
                        if (out.includes(liveLegacyName)) {
                            out = out.replace(liveLegacyName, '                    ch_name: _stSnapCharName,');
                            changed = true;
                        }
                        const liveLegacyAvatar = '                    avatar_url: characters[this_chid].avatar,';
                        if (out.includes(liveLegacyAvatar)) {
                            out = out.replace(liveLegacyAvatar, '                    avatar_url: _stSnapAvatar,');
                            changed = true;
                        }
                        const liveDeltaAvatar = '            const _v8Delta = await tryDeltaSaveChat({\n                avatarUrl: characters[this_chid]?.avatar,';
                        if (out.includes(liveDeltaAvatar)) {
                            out = out.replace(liveDeltaAvatar, '            const _v8Delta = await tryDeltaSaveChat({\n                avatarUrl: _stSnapAvatar,');
                            changed = true;
                        }
                        const liveSyncedAvatar = '                void recordFullChatSynced({\n                    avatarUrl: characters[this_chid]?.avatar,';
                        if (out.includes(liveSyncedAvatar)) {
                            out = out.replace(liveSyncedAvatar, '                void recordFullChatSynced({\n                    avatarUrl: _stSnapAvatar,');
                            changed = true;
                        }
                    }

                    // 9b. Add _stIsClearingChat to unsafe-window saveChat() guard
                    const loadingCheckLine = "        (typeof _stIsChatLoading !== 'undefined' && _stIsChatLoading) ||";
                    if (out.includes(loadingCheckLine) && !out.includes('_stIsClearingChat')) {
                        out = out.replace(
                            loadingCheckLine,
                            `${loadingCheckLine}\n        (typeof _stIsClearingChat !== 'undefined' && _stIsClearingChat) ||`,
                        );
                        changed = true;
                    } else if (out.includes(loadingCheckLine) && !out.includes("(typeof _stIsClearingChat !== 'undefined' && _stIsClearingChat)")) {
                        out = out.replace(
                            loadingCheckLine,
                            `${loadingCheckLine}\n        (typeof _stIsClearingChat !== 'undefined' && _stIsClearingChat) ||`,
                        );
                        changed = true;
                    }

                    // 9c. Wrap saveChat() network I/O inside _stActiveChatSaves + per-file _stEnqueueClientChatSave (releasing queue BEFORE Popup / force retry)
                    if (!out.includes('_stEnqueueClientChatSave(_stSaveQueueKey,')) {
                        const saveTryOpenRe = /    try \{\r?\n        \/\/ \[ST-LagFix[^\n]*\r?\n        const _stSendStreamSave = async \(\) => \{/;
                        const saveErrJsonAnchor = '\n\n        const errorData = await result.json();';
                        const saveCatchTail = [
                            '    } catch (error) {',
                            '        console.error(error);',
                            '        toastr.error(t`Check the server connection and reload the page to prevent data loss.`, t`Chat could not be saved`);',
                            '    }',
                        ].join('\n');
                        const saveFnStart = saveFnDecl ? out.indexOf(saveFnDecl) : -1;
                        if (saveFnStart >= 0) {
                            const errJsonIdx = out.indexOf(saveErrJsonAnchor, saveFnStart);
                            const catchTailIdx = errJsonIdx >= 0 ? out.indexOf(saveCatchTail, errJsonIdx) : -1;
                            const saveTryMatch = out.slice(saveFnStart, errJsonIdx >= 0 ? errJsonIdx : saveFnStart + 6000).match(saveTryOpenRe);
                            if (saveTryMatch && errJsonIdx > saveFnStart && catchTailIdx > errJsonIdx) {
                                const tryStartAbs = saveFnStart + saveTryMatch.index;
                                const tryOpenReplaced = saveTryMatch[0].replace(
                                    /^    try \{/,
                                    "    const _stSaveQueueKey = `${typeof _stSnapAvatar !== 'undefined' ? _stSnapAvatar : ''}|${fileName}`;\n    _stActiveChatSaves++;\n    try {\n        const _stFailedResult = await _stEnqueueClientChatSave(_stSaveQueueKey, async () => {",
                                );
                                const beforeErr = out.slice(0, tryStartAbs) + tryOpenReplaced + out.slice(tryStartAbs + saveTryMatch[0].length, errJsonIdx);
                                const queueCloseAndErr = '\n        return result;\n        });\n        if (!_stFailedResult) return;\n        const result = _stFailedResult;' + saveErrJsonAnchor;
                                const afterErrToCatchEnd = out.slice(errJsonIdx + saveErrJsonAnchor.length, catchTailIdx)
                                    + saveCatchTail
                                    + ' finally {\n        _stActiveChatSaves = Math.max(0, _stActiveChatSaves - 1);\n    }'
                                    + out.slice(catchTailIdx + saveCatchTail.length);
                                out = beforeErr + queueCloseAndErr + afterErrToCatchEnd;
                                changed = true;
                            }
                        }
                    }

                    // 9d. Guard clearChat({ clearData = false }) async window with _stIsClearingChat
                    const clearChatAnchor = 'export async function clearChat({ clearData = false } = {}) {\n    cancelDebouncedChatSave();\n    cancelDebouncedMetadataSave();';
                    const clearChatEndAnchor = '    if (clearData) chat.length = 0;\n}';
                    const clearChatAnchorV1201 = 'export async function clearChat({ clearData = false } = {}) {\n    // Before any wait, so that a clear that finishes late can\'t empty a chat that was opened in the meantime.';
                    const clearChatEndAnchorV1201 = '    await saveItemizedPrompts(getCurrentChatId());\n    itemizedPrompts.length = 0;\n}';
                    if (out.includes(clearChatAnchor) && !out.includes('if (clearData && typeof _stIsClearingChat !== \'undefined\') _stIsClearingChat = true;')) {
                        const ccStart = out.indexOf(clearChatAnchor);
                        const ccEnd = out.indexOf(clearChatEndAnchor, ccStart);
                        if (ccEnd > ccStart && (ccEnd - ccStart) < 2500) {
                            const ccBody = out.slice(ccStart + 'export async function clearChat({ clearData = false } = {}) {\n'.length, ccEnd);
                            const ccWrapped = [
                                'export async function clearChat({ clearData = false } = {}) {',
                                '    if (clearData && typeof _stIsClearingChat !== \'undefined\') _stIsClearingChat = true;',
                                '    try {',
                                ccBody + '    if (clearData) chat.length = 0;',
                                '    } finally {',
                                '        if (clearData && typeof _stIsClearingChat !== \'undefined\') _stIsClearingChat = false;',
                                '    }',
                                '}',
                            ].join('\n');
                            out = out.slice(0, ccStart) + ccWrapped + out.slice(ccEnd + clearChatEndAnchor.length);
                            changed = true;
                        }
                    } else if (out.includes(clearChatAnchorV1201) && !out.includes('if (clearData && typeof _stIsClearingChat !== \'undefined\') _stIsClearingChat = true;')) {
                        const ccStart = out.indexOf(clearChatAnchorV1201);
                        const ccEnd = out.indexOf(clearChatEndAnchorV1201, ccStart);
                        if (ccEnd > ccStart && (ccEnd - ccStart) < 2500) {
                            const ccBody = out.slice(ccStart + 'export async function clearChat({ clearData = false } = {}) {\n'.length, ccEnd);
                            const ccWrapped = [
                                'export async function clearChat({ clearData = false } = {}) {',
                                '    if (clearData && typeof _stIsClearingChat !== \'undefined\') _stIsClearingChat = true;',
                                '    try {',
                                ccBody + '    await saveItemizedPrompts(getCurrentChatId());\n    itemizedPrompts.length = 0;',
                                '    } finally {',
                                '        if (clearData && typeof _stIsClearingChat !== \'undefined\') _stIsClearingChat = false;',
                                '    }',
                                '}',
                            ].join('\n');
                            out = out.slice(0, ccStart) + ccWrapped + out.slice(ccEnd + clearChatEndAnchorV1201.length);
                            changed = true;
                        }
                    }

                    // 9e. Wait for both !isChatSaving AND _stActiveChatSaves === 0 across selectCharacterById / openCharacterChat / doNewChat / closeCurrentChat / reloadCurrentChatUnsafe
                    const waitBothCond = '!isChatSaving && (typeof _stActiveChatSaves === \'undefined\' || _stActiveChatSaves === 0)';
                    const selGuardV7 = `    if (isChatSaving) {\n        await waitUntilCondition(() => !isChatSaving, 1800, 15).catch(() => {});\n    }\n    if (isChatSaving) {\n        toastr.info(t\`Please wait until the chat is saved before switching characters.\`, t\`Your chat is still saving...\`);\n        return;\n    }`;
                    const selGuardStock = `    if (isChatSaving) {\n        toastr.info(t\`Please wait until the chat is saved before switching characters.\`, t\`Your chat is still saving...\`);\n        return;\n    }`;
                    const selGuardV1131 = `    if (isChatSaving || (typeof _stActiveChatSaves !== 'undefined' && _stActiveChatSaves > 0)) {\n        await waitUntilCondition(() => ${waitBothCond}, 5000, 15).catch(() => {});\n    }\n    if (isChatSaving || (typeof _stActiveChatSaves !== 'undefined' && _stActiveChatSaves > 0)) {\n        toastr.info(t\`Please wait until the chat is saved before switching characters.\`, t\`Your chat is still saving...\`);\n        return;\n    }`;
                    if (out.includes(selGuardV7)) {
                        out = out.replace(selGuardV7, () => selGuardV1131);
                        changed = true;
                    } else if (out.includes(selGuardStock)) {
                        out = out.replace(selGuardStock, () => selGuardV1131);
                        changed = true;
                    }

                    const doNewChatOld = [
                        '    await waitUntilCondition(() => !isChatSaving, debounce_timeout.extended, 10);',
                        '    await clearChat({ clearData: true });',
                        '',
                        '    chat_file_for_del = getCurrentChatDetails()?.sessionName;',
                        '',
                        '    // Make it easier to find in backups',
                        '    if (deleteCurrentChat) {',
                        '        await saveChatConditional();',
                        '    }',
                    ].join('\n');
                    const doNewChatNew = [
                        `    await waitUntilCondition(() => ${waitBothCond}, debounce_timeout.extended, 10).catch(() => {});`,
                        '    chat_file_for_del = getCurrentChatDetails()?.sessionName;',
                        '',
                        '    // [ST-LagFix v11.3.1] Backup full chat BEFORE clearChat({ clearData: true }) to avoid 0-message overwrite popup',
                        '    if (deleteCurrentChat && chat.length > 0) {',
                        '        await saveChatConditional();',
                        '    }',
                        '    await clearChat({ clearData: true });',
                    ].join('\n');
                    const doNewChatOldV120 = [
                        '    await waitUntilCondition(() => !isChatSaving, debounce_timeout.extended, 10);',
                        '    if (isOpenOutdated()) {',
                        '        return;',
                        '    }',
                        '    await clearChat({ clearData: true });',
                        '',
                        '    chat_file_for_del = getCurrentChatDetails()?.sessionName;',
                        '',
                        '    // Make it easier to find in backups',
                        '    if (deleteCurrentChat) {',
                        '        await saveChatConditional();',
                        '    }',
                    ].join('\n');
                    const doNewChatNewV120 = [
                        `    await waitUntilCondition(() => ${waitBothCond}, debounce_timeout.extended, 10).catch(() => {});`,
                        '    if (isOpenOutdated()) {',
                        '        return;',
                        '    }',
                        '    chat_file_for_del = getCurrentChatDetails()?.sessionName;',
                        '',
                        '    // [ST-LagFix v11.3.1] Backup full chat BEFORE clearChat({ clearData: true }) to avoid 0-message overwrite popup',
                        '    if (deleteCurrentChat && chat.length > 0) {',
                        '        await saveChatConditional();',
                        '    }',
                        '    await clearChat({ clearData: true });',
                    ].join('\n');
                    if (out.includes(doNewChatOldV120)) {
                        out = out.replace(doNewChatOldV120, () => doNewChatNewV120);
                        changed = true;
                    } else if (out.includes(doNewChatOld)) {
                        out = out.replace(doNewChatOld, () => doNewChatNew);
                        changed = true;
                    }

                    const plainWaitLine = '    await waitUntilCondition(() => !isChatSaving, debounce_timeout.extended, 10);';
                    const upgradedWaitLine = `    await waitUntilCondition(() => ${waitBothCond}, debounce_timeout.extended, 10).catch(() => {});`;
                    if (out.includes(plainWaitLine)) {
                        out = out.replaceAll(plainWaitLine, upgradedWaitLine);
                        changed = true;
                    }
                    const plainWaitLine8 = '        await waitUntilCondition(() => !isChatSaving, debounce_timeout.extended, 10);';
                    const upgradedWaitLine8 = `        await waitUntilCondition(() => ${waitBothCond}, debounce_timeout.extended, 10).catch(() => {});`;
                    if (out.includes(plainWaitLine8)) {
                        out = out.replaceAll(plainWaitLine8, upgradedWaitLine8);
                        changed = true;
                    }

                    const reloadOld = 'export async function reloadCurrentChatUnsafe() {\n    preserveNeutralChat();\n    await clearChat({ clearData: true });';
                    const reloadNew = `export async function reloadCurrentChatUnsafe() {\n    preserveNeutralChat();\n    await waitUntilCondition(() => ${waitBothCond}, debounce_timeout.extended, 10).catch(() => {});\n    await clearChat({ clearData: true });`;
                    if (out.includes(reloadOld)) {
                        out = out.replace(reloadOld, () => reloadNew);
                        changed = true;
                    }
                }

                // 7. v11.9.0 Pre-Send speedups: substituteParamsLegacy fast-skip, OpenAI shadow token skip & lossless saveChatConditional dedup + parallel send save
                if (!out.includes('_stSubParamsFastSkipV119')) {
                    const oldSubHdr = 'export function substituteParamsLegacy(content, _name1, _name2, _original, _group, _replaceCharacterCard = true, additionalMacro = {}, postProcessFn = (x) => x) {\n    if (!content) {\n        return \'\';\n    }';
                    const newSubHdr = `${oldSubHdr}\n    // [ST-LagFix v11.9.0] _stSubParamsFastSkipV119\n    if (typeof content === 'string' && !content.includes('{{')) return content;`;
                    if (out.includes(oldSubHdr)) {
                        out = out.replace(oldSubHdr, () => newSubHdr);
                        changed = true;
                    }
                }
                if (!out.includes('_stSkipOaiShadowTokV119')) {
                    const oldTok1 = '    let tokenCount = await getMessagesTokenCount();';
                    const newTok1 = "    // [ST-LagFix v11.9.0] _stSkipOaiShadowTokV119\n    let tokenCount = main_api === 'openai' ? 0 : await getMessagesTokenCount();";
                    const oldTok2 = '    tokenCount = await getMessagesTokenCount();\n    let count_exm_add = 0;\n    if (!power_user.pin_examples) {';
                    const newTok2 = "    tokenCount = main_api === 'openai' ? 0 : await getMessagesTokenCount();\n    let count_exm_add = 0;\n    if (main_api !== 'openai' && !power_user.pin_examples) {";
                    if (out.includes(oldTok1)) {
                        out = out.replace(oldTok1, () => newTok1);
                        changed = true;
                    }
                    if (out.includes(oldTok2)) {
                        out = out.replace(oldTok2, () => newTok2);
                        changed = true;
                    }
                }
                if (!out.includes('_stPreSendSaveOptV119')) {
                    const saveHelperAnchorV120 = 'async function _stSaveChatConditionalCore({ newChat = false } = {}) {';
                    const saveHelperAnchorV119 = 'async function _stSaveChatConditionalCore() {';
                    const activeHelperAnchor = out.includes(saveHelperAnchorV120)
                        ? saveHelperAnchorV120
                        : (out.includes(saveHelperAnchorV119) ? saveHelperAnchorV119 : null);
                    const saveWrapAnchorV120 = 'export async function saveChatConditional({ newChat = false } = {}) {\n    return await _stSaveChatConditionalCore({ newChat });\n}';
                    const saveWrapAnchorV119 = 'export async function saveChatConditional() {\n    return await _stSaveChatConditionalCore();\n}';
                    const activeWrapAnchor = out.includes(saveWrapAnchorV120)
                        ? saveWrapAnchorV120
                        : (out.includes(saveWrapAnchorV119) ? saveWrapAnchorV119 : null);
                    const isV120 = activeHelperAnchor === saveHelperAnchorV120;
                    const saveDedupHelper = [
                        '// [ST-LagFix v11.9.0] _stPreSendSaveOptV119: lossless full-chat fingerprint dedup + in-flight coalescing',
                        'let _stLastSaveFingerprint = null;',
                        'let _stLastSaveCompletedAt = 0;',
                        'let _stInFlightSaveFingerprint = null;',
                        'let _stInFlightSavePromise = null;',
                        'function _stHashStrUpdate(h, s) {',
                        '    if (typeof s !== \'string\') return h;',
                        '    let a = h[0], b = h[1];',
                        '    for (let i = 0; i < s.length; i++) {',
                        '        const c = s.charCodeAt(i);',
                        '        a = Math.imul(a ^ c, 16777619) >>> 0;',
                        '        b = Math.imul(b ^ (c + (i & 255)), 2246822507) >>> 0;',
                        '    }',
                        '    h[0] = Math.imul(a ^ s.length, 2654435761) >>> 0;',
                        '    h[1] = Math.imul(b ^ s.length, 3266489909) >>> 0;',
                        '    return h;',
                        '}',
                        'function _stComputeLosslessSaveFingerprint(chatId, characterId, groupId) {',
                        '    try {',
                        '        const len = Array.isArray(chat) ? chat.length : 0;',
                        '        const h = [2166136261, 0x9e3779b9];',
                        '        for (let i = 0; i < len; i++) {',
                        '            const m = chat[i];',
                        '            if (!m) { _stHashStrUpdate(h, \'\\0\'); continue; }',
                        '            _stHashStrUpdate(h, `|${i}:${m.is_user ? 1 : 0}${m.is_system ? 1 : 0}:${m.swipe_id ?? \'\'}:${m.name ?? \'\'}:${m.send_date ?? \'\'}:${m.force_avatar ?? \'\'}`);',
                        '            _stHashStrUpdate(h, m.mes);',
                        '            if (Array.isArray(m.swipes)) {',
                        '                _stHashStrUpdate(h, `S${m.swipes.length}`);',
                        '                for (let j = 0; j < m.swipes.length; j++) _stHashStrUpdate(h, typeof m.swipes[j] === \'string\' ? m.swipes[j] : JSON.stringify(m.swipes[j] ?? \'\'));',
                        '            }',
                        '            if (m.variables !== undefined) _stHashStrUpdate(h, `V${JSON.stringify(m.variables)}`);',
                        '            if (m.extra !== undefined) _stHashStrUpdate(h, `E${JSON.stringify(m.extra)}`);',
                        '        }',
                        '        return `${chatId ?? \'\'}|${characterId ?? \'\'}|${groupId ?? \'\'}|${len}|${h[0].toString(16)}:${h[1].toString(16)}|${JSON.stringify(chat_metadata ?? null)}`;',
                        '    } catch {',
                        '        return null;',
                        '    }',
                        '}',
                        activeHelperAnchor,
                    ].join('\n');
                    const fnSig = isV120 ? 'export async function saveChatConditional({ newChat = false } = {}) {' : 'export async function saveChatConditional() {';
                    const newChatCheck = isV120 ? '!newChat && ' : '';
                    const coreCall = isV120 ? '_stSaveChatConditionalCore({ newChat })' : '_stSaveChatConditionalCore()';
                    const saveWrapNew = [
                        fnSig,
                        `    const _stFp = ${newChatCheck}!isChatLoading && typeof getCurrentChatId === 'function'`,
                        '        ? _stComputeLosslessSaveFingerprint(getCurrentChatId(), this_chid, selected_group)',
                        '        : null;',
                        '    if (_stFp && _stInFlightSavePromise && _stInFlightSaveFingerprint === _stFp) {',
                        '        await _stInFlightSavePromise;',
                        '        const _stAfterCoalesce = _stComputeLosslessSaveFingerprint(getCurrentChatId(), this_chid, selected_group);',
                        '        if (_stAfterCoalesce === _stFp) return;',
                        '    }',
                        '    if (_stFp && _stLastSaveFingerprint === _stFp && (Date.now() - _stLastSaveCompletedAt) < 12000 && !isChatSaving) {',
                        '        return;',
                        '    }',
                        `    const _runP = ${coreCall};`,
                        '    if (_stFp) {',
                        '        _stInFlightSaveFingerprint = _stFp;',
                        '        _stInFlightSavePromise = _runP;',
                        '    }',
                        '    let _res;',
                        '    try {',
                        '        _res = await _runP;',
                        '    } finally {',
                        '        if (_stInFlightSavePromise === _runP) {',
                        '            _stInFlightSavePromise = null;',
                        '            _stInFlightSaveFingerprint = null;',
                        '        }',
                        '    }',
                        '    if (_stFp && !chatLoadFailed) {',
                        '        const _afterFp = _stComputeLosslessSaveFingerprint(getCurrentChatId(), this_chid, selected_group);',
                        '        if (_afterFp === _stFp) {',
                        '            _stLastSaveFingerprint = _stFp;',
                        '            _stLastSaveCompletedAt = Date.now();',
                        '        } else {',
                        '            _stLastSaveFingerprint = null;',
                        '        }',
                        '    }',
                        '    return _res;',
                        '}',
                    ].join('\n');
                    if (activeHelperAnchor && activeWrapAnchor) {
                        out = out
                            .replace(activeHelperAnchor, () => saveDedupHelper)
                            .replace(activeWrapAnchor, () => saveWrapNew);
                        changed = true;
                    }
                    const oldPushSave = '        chat.push(message);\n        await saveChatConditional();\n        const chat_id = (chat.length - 1);';
                    const newPushSave = '        chat.push(message);\n        const _stPreSendSaveP = saveChatConditional().catch((err) => { console.warn(\'[ST-LagFix] pre-send save error:\', err); });\n        if (typeof window !== \'undefined\') window.__ST_ACTIVE_PRESEND_SAVE__ = _stPreSendSaveP;\n        const chat_id = (chat.length - 1);';
                    if (out.includes(oldPushSave)) {
                        out = out.replace(oldPushSave, () => newPushSave);
                        changed = true;
                    }
                }

                if (changed) return { status: 'applied', content: out };
                return isCoreHookApplied('patch_chats_buffer', 'public/script.js', out)
                    ? { status: 'already_applied' }
                    : { status: 'incompatible' };
            });
            if (rChatClient.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_chats_buffer', rel: 'public/script.js', needle: 'export async function getChat' });
        }
    return rChatClient;
}

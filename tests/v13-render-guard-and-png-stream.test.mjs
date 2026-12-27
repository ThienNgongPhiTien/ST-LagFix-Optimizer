// @ts-check
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';

import { BackupSession } from '../modules/patch-primitives.mjs';
import { applyFrontendRenderPatch } from '../modules/patches/frontend-render-patch.mjs';
import { inspectCorePatches } from '../modules/core-patch-inspector.mjs';
import { isCoreHookApplied } from '../modules/core-patch-specs.mjs';
import encode, { fallbackCrc32 } from '../templates/st-png-encode.js';
import { readPngCardJson } from '../templates/st-card-worker.js';

const ROOT_DIR = path.resolve('.');
const MB = 1024 * 1024;

function makeTmpDir(prefix) {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeIhdr() {
    const b = Buffer.alloc(13);
    b.writeUInt32BE(16, 0);
    b.writeUInt32BE(16, 4);
    b[8] = 8;
    b[9] = 6;
    b[10] = 0;
    b[11] = 0;
    b[12] = 0;
    return b;
}

function makeTextChunkData(kw, val) {
    const kb = Buffer.from(kw, 'latin1');
    const vb = Buffer.from(val, 'latin1');
    const out = Buffer.allocUnsafe(kb.length + 1 + vb.length);
    kb.copy(out, 0);
    out[kb.length] = 0;
    vb.copy(out, kb.length + 1);
    return out;
}

async function loadCardParserSandbox() {
    const tmpDir = makeTmpDir('st-v131-parser-');
    const pngDir = path.join(tmpDir, 'png');
    fs.mkdirSync(pngDir, { recursive: true });
    fs.copyFileSync(path.join(ROOT_DIR, 'templates/st-png-encode.js'), path.join(pngDir, 'encode.js'));
    fs.copyFileSync(path.join(ROOT_DIR, 'templates/st-character-card-parser.js'), path.join(tmpDir, 'character-card-parser.js'));
    const mod = await import(pathToFileURL(path.join(tmpDir, 'character-card-parser.js')).href);
    return {
        mod,
        cleanup: () => fs.rmSync(tmpDir, { recursive: true, force: true }),
    };
}

function buildVanillaScriptFixture() {
    return [
        'const _stMid = Number(messageId);',
        'const _stChatScrollRafHandler = null;',
        'const _stBaseStreamInterval = 0;',
        'const _stSvgTextCache = new Map();',
        'const _stInstantDrawerSwitch = true;',
        'const _stInstantExtraBtns = true;',
        'const _stChatFrag = true;',
        'const _stPopperNoScroll = true;',
        '// _stRawSettingsObjV6 _stFastMsgFmtV6 _stCharFragV6 _stHyperV7',
        'export async function redisplayChat({ targetChat = chat, startIndex = 0, fade = true } = {}) {',
        '    const messageElements = chatElement.find(\'.mes\');',
        '    messageElements.removeClass(\'last_mes\');',
        '    const messages = targetChat.slice(startIndex);',
        '    if (messages.length > 0) {',
        '        const newMessageElements = messages.map((message, offset) => {',
        '            const i = startIndex + offset;',
        '            const messageElement = updateMessageElement(message, { messageId: i });',
        '',
        '            return messageElement[0];',
        '        });',
        '        newMessageElements.at(-1).classList.add(\'last_mes\');',
        '        chatElement.append(newMessageElements);',
        '    }',
        '}',
        'export async function showMoreMessages(messagesToLoad = null) {',
        '    const firstDisplayedMesId = chatElement.children(\'.mes\').first().attr(\'mesid\');',
        '    let messageId = Number(firstDisplayedMesId);',
        '    let count = messagesToLoad || power_user.chat_truncation || Number.MAX_SAFE_INTEGER;',
        '',
        '    // If there are no messages displayed, or the message somehow has no mesid, we default to one higher than last message id,',
        '    // so the first "new" message being shown will be the last available message',
        '    if (isNaN(messageId)) {',
        '        messageId = getLastMessageId() + 1;',
        '    }',
        '',
        '    console.debug(\'Inserting messages before\', messageId, \'count\', count, \'chat length\', chat.length);',
        '    const prevHeight = chatElement.prop(\'scrollHeight\');',
        '    const showMoreButton = $(\'#show_more_messages\');',
        '    const isButtonInView = isElementInViewport(showMoreButton[0]);',
        '',
        '    const firstId = clamp(messageId - count, 0, Infinity);',
        '    const messageElements = [];',
        '    chat.slice(firstId, messageId).forEach((message, id) => {',
        '        messageElements.push(updateMessageElement(message, { messageId: firstId + id }));',
        '    });',
        '    // This could be faster: https://developer.mozilla.org/en-US/docs/Web/API/Element/insertAdjacentElement',
        '    // Fallback to chatElement if the button isn\'t where it\'s expected to be.',
        '    if (showMoreButton[0]) {',
        '        showMoreButton.after(messageElements);',
        '    } else {',
        '        chatElement.prepend(messageElements);',
        '    }',
        '',
        '    refreshSwipeButtons();',
        '',
        '    if (firstId === 0) {',
        '        showMoreButton.remove();',
        '    }',
        '',
        '    if (isButtonInView) {',
        '        const newHeight = chatElement.prop(\'scrollHeight\');',
        '        chatElement.scrollTop(newHeight - prevHeight);',
        '    }',
        '',
        '    applyStylePins();',
        '    await eventSource.emit(event_types.MORE_MESSAGES_LOADED);',
        '}',
        '',
    ].join('\n');
}

function buildV125ScriptFixture() {
    return [
        'const _stMid = Number(messageId);',
        'const _stChatScrollRafHandler = null;',
        'const _stBaseStreamInterval = 0;',
        'const _stSvgTextCache = new Map();',
        'const _stInstantDrawerSwitch = true;',
        'const _stInstantExtraBtns = true;',
        'const _stChatFrag = true;',
        'const _stPopperNoScroll = true;',
        '// _stRawSettingsObjV6 _stFastMsgFmtV6 _stCharFragV6 _stHyperV7',
        'export async function redisplayChat({ targetChat = chat, startIndex = 0, fade = true } = {}) {',
        '    const messages = targetChat.slice(startIndex);',
        '    if (messages.length > 0) {',
        '        // [ST-LagFix v7.0.0] _stProgressivePrintV7 + _stProgressivePrintV62',
        '        const newMessageElements = new Array(messages.length);',
        '        let _stPrT0 = performance.now();',
        "        const _stYield = typeof scheduler !== 'undefined' && typeof scheduler.yield === 'function' ? () => scheduler.yield() : () => new Promise((r) => setTimeout(r, 0));",
        '        for (let offset = 0; offset < messages.length; offset++) {',
        '            const i = startIndex + offset;',
        '            const messageElement = updateMessageElement(messages[offset], { messageId: i });',
        '            newMessageElements[offset] = messageElement[0];',
        '            if (messages.length > 2 && offset + 1 < messages.length && performance.now() - _stPrT0 > 6) {',
        '                await _stYield();',
        '                _stPrT0 = performance.now();',
        '            }',
        '        }',
        '        newMessageElements.at(-1).classList.add(\'last_mes\');',
        '        chatElement.append(newMessageElements);',
        '    }',
        '}',
        'let _stShowMoreBusy = false;',
        'export async function showMoreMessages(messagesToLoad = null) {',
        '    // [ST-LagFix v11.4.0] _stSlicedShowMoreV114',
        '    if (_stShowMoreBusy) return;',
        '    _stShowMoreBusy = true;',
        '    try {',
        '        const _stChatRef = chat;',
        '        const firstDisplayedMesId = chatElement.children(\'.mes\').first().attr(\'mesid\');',
        '        let messageId = Number(firstDisplayedMesId);',
        '        let count = messagesToLoad || power_user.chat_truncation || Number.MAX_SAFE_INTEGER;',
        '        if (isNaN(messageId)) messageId = getLastMessageId() + 1;',
        '        const showMoreButton = $(\'#show_more_messages\');',
        '        const isButtonInView = isElementInViewport(showMoreButton[0]);',
        '        const firstId = clamp(messageId - count, 0, Infinity);',
        '        const slice = chat.slice(firstId, messageId);',
        '        const frag = document.createDocumentFragment();',
        "        const _stYield = typeof scheduler !== 'undefined' && typeof scheduler.yield === 'function'",
        '            ? () => scheduler.yield()',
        '            : () => new Promise((r) => setTimeout(r, 0));',
        '        let _stSliceT0 = performance.now();',
        '        for (let id = 0; id < slice.length; id++) {',
        '            const $el = updateMessageElement(slice[id], { messageId: firstId + id });',
        '            const node = $el?.[0] || ($el instanceof HTMLElement ? $el : null);',
        '            if (node) frag.appendChild(node);',
        '            if (id + 1 < slice.length && performance.now() - _stSliceT0 > 4) {',
        '                await _stYield();',
        '                if (_stChatRef !== chat) return;',
        '                _stSliceT0 = performance.now();',
        '            }',
        '        }',
        '        if (_stChatRef !== chat) return;',
        '        const btnEl = document.getElementById(\'show_more_messages\') || showMoreButton[0];',
        '        if (btnEl && btnEl.isConnected) btnEl.after(frag);',
        '        else if (chatElement[0]) chatElement[0].prepend(frag);',
        '    } finally {',
        '        _stShowMoreBusy = false;',
        '    }',
        '}',
        '',
    ].join('\n');
}

function createRuntimeSandbox(patchedSrc, { withChatLoadCount = true } = {}) {
    const appended = [];
    const prepended = [];
    const domNodes = [];
    const chat = [];
    let yieldHook = null;
    let fakeNow = 0;
    const makeNode = (msg, mesId) => ({
        mesId,
        card: msg.card,
        classes: new Set(),
        classList: {
            add(c) { this._owner.classes.add(c); },
        },
    });
    const fakeChatEl = {
        find() { return { removeClass() {} }; },
        children() { return { first() { return { attr() { return domNodes.length ? String(domNodes[0].mesId) : undefined; } }; } }; },
        append(els) {
            for (const el of els) {
                appended.push(el);
                domNodes.push(el);
            }
        },
        prop() { return 0; },
        scrollTop() { return 0; },
        0: {
            prepend(frag) {
                for (const el of frag.items) prepended.push(el);
                domNodes.unshift(...frag.items);
            },
        },
    };
    const sandbox = {
        globalThis: /** @type {any} */ ({}),
        messageId: 0,
        chat,
        this_chid: '1',
        selected_group: null,
        power_user: { chat_truncation: 10 },
        chatElement: fakeChatEl,
        performance: { now: () => fakeNow },
        scheduler: {
            yield: () => {
                if (yieldHook) {
                    const fn = yieldHook;
                    yieldHook = null;
                    fn();
                }
                return Promise.resolve();
            },
        },
        MessageChannel: undefined,
        setTimeout,
        HTMLElement: class FakeHTMLElement {},
        document: {
            createDocumentFragment() {
                const items = [];
                return { items, appendChild(n) { items.push(n); } };
            },
            getElementById() { return null; },
        },
        $: () => ({ 0: null }),
        isElementInViewport: () => false,
        getLastMessageId: () => chat.length - 1,
        clamp: (n, lo, hi) => Math.max(lo, Math.min(hi, n)),
        refreshSwipeButtons: () => {},
        applyStylePins: () => {},
        eventSource: { emit: async () => {} },
        event_types: { MORE_MESSAGES_LOADED: 'MORE_MESSAGES_LOADED' },
        console: { debug() {} },
        updateMessageElement(msg, { messageId }) {
            fakeNow += 8;
            const node = makeNode(msg, messageId);
            node.classList._owner = node;
            return [node];
        },
    };
    if (withChatLoadCount) sandbox.chatLoadCount = 0;

    const code = `${patchedSrc.replace(/^export /gm, '')}\n;({ redisplayChat, showMoreMessages, isBusy: () => _stShowMoreBusy });`;
    const api = vm.runInNewContext(code, sandbox);
    return {
        api,
        sandbox,
        appended,
        prepended,
        domNodes,
        setYieldHook(fn) { yieldHook = fn; },
        resetTime() { fakeNow = 0; },
        clearInPlace(newCardId, count) {
            chat.length = 0;
            if (withChatLoadCount) sandbox.chatLoadCount++;
            sandbox.this_chid = String(newCardId);
            domNodes.length = 0;
            appended.length = 0;
            prepended.length = 0;
            for (let i = 0; i < count; i++) chat.push({ card: newCardId, text: `${newCardId}-${i}` });
        },
    };
}

test('A1: patcher installs & upgrades _stRenderGenGuardV131 and _stShowMoreGenGuardV131 cleanly (LF, CRLF, v12.5, v13.0)', async () => {
    const vanilla = buildVanillaScriptFixture();
    const v125 = buildV125ScriptFixture();
    const v130 = v125
        .replace(
            "        const _stYield = typeof scheduler !== 'undefined' && typeof scheduler.yield === 'function' ? () => scheduler.yield() : () => new Promise((r) => setTimeout(r, 0));",
            "        // [ST-LagFix v13.0.0] _stProgressivePrintYieldV13\n        const _stYieldFallback = () => new Promise((r) => setTimeout(r, 0));\n        const _stYield = () => _stYieldFallback();",
        )
        .replace(
            "        const _stYield = typeof scheduler !== 'undefined' && typeof scheduler.yield === 'function'\n            ? () => scheduler.yield()\n            : () => new Promise((r) => setTimeout(r, 0));",
            '        const _stYieldFallback = () => new Promise((r) => setTimeout(r, 0));\n        const _stYield = () => _stYieldFallback();',
        );

    for (const [label, baseSrc, eol] of [
        ['vanilla-LF', vanilla, '\n'],
        ['vanilla-CRLF', vanilla.replace(/\n/g, '\r\n'), '\r\n'],
        ['v12.5-LF', v125, '\n'],
        ['v12.5-CRLF', v125.replace(/\n/g, '\r\n'), '\r\n'],
        ['v13.0-LF', v130, '\n'],
    ]) {
        const dir = makeTmpDir(`st-v131-a1-${label}-`);
        try {
            const scriptAbs = path.join(dir, 'public/script.js');
            fs.mkdirSync(path.dirname(scriptAbs), { recursive: true });
            fs.writeFileSync(scriptAbs, baseSrc, 'utf8');

            const before = inspectCorePatches(dir, false, process.platform);
            assert.equal(before.frontendRenderStatus, 'needs_patch', `${label}: expected needs_patch before`);

            const runPatch = async () => {
                const backup = new BackupSession(dir, 'test', ['patch_frontend_render_perf']);
                const results = [];
                await applyFrontendRenderPatch({
                    stPath: dir,
                    selected: new Set(['patch_frontend_render_perf']),
                    backup,
                    results,
                    incompatibleFiles: [],
                });
                await backup.commitJsBatch();
                return results;
            };

            await runPatch();
            const patched = fs.readFileSync(scriptAbs, 'utf8');
            assert.ok(patched.includes('_stRenderGenGuardV131'), `${label}: missing _stRenderGenGuardV131`);
            assert.ok(patched.includes('_stShowMoreGenGuardV131'), `${label}: missing _stShowMoreGenGuardV131`);
            assert.ok(!patched.includes('if (_stChatRef !== chat) return;'), `${label}: broken _stChatRef guard must be gone`);
            assert.equal(patched.includes('\r\n'), eol === '\r\n', `${label}: EOL must be preserved`);
            assert.equal(isCoreHookApplied('patch_frontend_render_perf', 'public/script.js', patched), true, `${label}: core predicate must pass`);

            const after = inspectCorePatches(dir, false, process.platform);
            assert.equal(after.frontendRenderStatus, 'already_applied', `${label}: expected already_applied after`);

            const tmpMjs = path.join(dir, 'check.mjs');
            fs.writeFileSync(tmpMjs, patched, 'utf8');
            execFileSync(process.execPath, ['--check', tmpMjs]);

            await runPatch();
            assert.equal(fs.readFileSync(scriptAbs, 'utf8'), patched, `${label}: second pass must be byte-identical`);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }
});

test('A1 runtime: generation guard cancels stale redisplayChat & showMoreMessages on in-place chat.length=0 and without chatLoadCount', async () => {
    const dir = makeTmpDir('st-v131-a1-rt-');
    try {
        const scriptAbs = path.join(dir, 'public/script.js');
        fs.mkdirSync(path.dirname(scriptAbs), { recursive: true });
        fs.writeFileSync(scriptAbs, buildVanillaScriptFixture(), 'utf8');
        const backup = new BackupSession(dir, 'test', ['patch_frontend_render_perf']);
        await applyFrontendRenderPatch({
            stPath: dir,
            selected: new Set(['patch_frontend_render_perf']),
            backup,
            results: [],
            incompatibleFiles: [],
        });
        await backup.commitJsBatch();
        const patched = fs.readFileSync(scriptAbs, 'utf8');

        for (const withChatLoadCount of [true, false]) {
            const env = createRuntimeSandbox(patched, { withChatLoadCount });

            // 1. Rapid card switch during redisplayChat yield
            env.clearInPlace(1, 5);
            env.resetTime();
            let card2Promise = null;
            env.setYieldHook(() => {
                env.clearInPlace(2, 3);
                env.resetTime();
                card2Promise = env.api.redisplayChat({ targetChat: env.sandbox.chat, startIndex: 0 });
            });
            await env.api.redisplayChat({ targetChat: env.sandbox.chat, startIndex: 0 });
            await card2Promise;
            assert.equal(env.domNodes.length, 3, `withChatLoadCount=${withChatLoadCount}: stale card 1 must not append`);
            assert.ok(env.domNodes.every((n) => n.card === 2), 'only card 2 nodes may exist');

            // 2. showMoreMessages interrupted by clearChat({ clearData: true }) in-place mutation
            env.clearInPlace(10, 6);
            env.domNodes.push({ mesId: 4, card: 10, classes: new Set(), classList: { add() {} } });
            env.resetTime();
            env.setYieldHook(() => {
                env.clearInPlace(20, 2);
                env.resetTime();
            });
            await env.api.showMoreMessages(4);
            assert.equal(env.prepended.length, 0, `withChatLoadCount=${withChatLoadCount}: stale showMore must not prepend`);
            assert.equal(env.api.isBusy(), false, '_stShowMoreBusy must reset in finally');

            // 3. Legitimate same-chat redisplayChat with mid-render tail push
            env.clearInPlace(30, 4);
            env.resetTime();
            env.setYieldHook(() => {
                env.sandbox.chat.push({ card: 30, text: 'tail-appended' });
            });
            await env.api.redisplayChat({ targetChat: env.sandbox.chat, startIndex: 0 });
            assert.equal(env.domNodes.length, 4, 'legitimate same-chat redisplay must not false-cancel');
            assert.equal(env.domNodes.at(-1).classes.has('last_mes'), true);

            // 4. Legitimate showMoreMessages
            env.clearInPlace(40, 5);
            env.domNodes.push({ mesId: 3, card: 40, classes: new Set(), classList: { add() {} } });
            env.resetTime();
            await env.api.showMoreMessages(3);
            assert.equal(env.prepended.length, 3, 'legitimate showMore must prepend exact count');
            assert.equal(env.domNodes.length, 4);
        }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('A2: fallbackCrc32 rolling chunks match native zlib.crc32 and keep 1-arg compatibility', () => {
    const sample = crypto.randomBytes(512 * 1024 + 17);
    const nativeFull = zlib.crc32(sample) >>> 0;
    assert.equal(fallbackCrc32(sample), nativeFull);

    let rolling = 0;
    const step = 65536;
    for (let off = 0; off < sample.length; off += step) {
        rolling = fallbackCrc32(sample.subarray(off, Math.min(off + step, sample.length)), rolling);
    }
    assert.equal(rolling, nativeFull);
});

test('A2: streaming PNG reader matches buffer parser byte-for-byte on <4MB, >=4MB, worker_threads, and all edge cases', async () => {
    const tmpDir = makeTmpDir('st-v131-png-');
    const parserEnv = await loadCardParserSandbox();
    try {
        const makeCard = (name, idatBytes, { ccv3 = true, chara = true, payloadName = name } = {}) => {
            const chunks = [{ name: 'IHDR', data: makeIhdr() }];
            let rem = idatBytes;
            while (rem > 0) {
                const len = Math.min(2 * MB, rem);
                chunks.push({ name: 'IDAT', data: crypto.randomBytes(len) });
                rem -= len;
            }
            if (chara) {
                const v2 = JSON.stringify({ spec: 'chara_card_v2', name: `${payloadName}_V2`, desc: 'Tiếng Việt 剑法' });
                chunks.push({ name: 'tEXt', data: makeTextChunkData('chara', Buffer.from(v2).toString('base64')) });
            }
            if (ccv3) {
                const v3 = JSON.stringify({ spec: 'chara_card_v3', spec_version: '3.0', name: `${payloadName}_V3`, desc: 'Tiếng Việt có dấu 剑法' });
                chunks.push({ name: 'tEXt', data: makeTextChunkData('ccv3', Buffer.from(v3).toString('base64')) });
            }
            chunks.push({ name: 'IEND', data: Buffer.alloc(0) });
            return encode(chunks);
        };

        const smallPath = path.join(tmpDir, 'small.png');
        const heavyPath = path.join(tmpDir, 'heavy.png');
        const charaOnlyPath = path.join(tmpDir, 'chara_only.png');
        fs.writeFileSync(smallPath, makeCard('Small', 128 * 1024));
        fs.writeFileSync(heavyPath, makeCard('Heavy', 4 * MB + 256 * 1024));
        fs.writeFileSync(charaOnlyPath, makeCard('CharaOnly', 4 * MB + 64 * 1024, { ccv3: false, chara: true }));

        const scratch = Buffer.allocUnsafe(256 * 1024);
        for (const fp of [smallPath, heavyPath, charaOnlyPath]) {
            const ref = parserEnv.mod.read(fs.readFileSync(fp));
            const streamed = await parserEnv.mod.parse(fp, 'png');
            const workerRead = readPngCardJson(fp, scratch);
            assert.equal(streamed, ref, `parse() parity failed for ${path.basename(fp)}`);
            assert.equal(workerRead, ref, `readPngCardJson() parity failed for ${path.basename(fp)}`);
        }

        // Verify worker_threads entry point returns exact JSON for both <4MB and >=4MB
        const workerOut = await new Promise((resolve, reject) => {
            const w = new Worker(path.join(ROOT_DIR, 'templates/st-card-worker.js'), {
                workerData: {
                    items: [
                        { cacheKey: 'small', filePath: smallPath },
                        { cacheKey: 'heavy', filePath: heavyPath },
                    ],
                },
            });
            w.once('message', resolve);
            w.once('error', reject);
            w.once('exit', (code) => { if (code !== 0) reject(new Error(`worker exit ${code}`)); });
        });
        assert.equal(workerOut.length, 2);
        assert.equal(workerOut.find((x) => x.cacheKey === 'small')?.json, parserEnv.mod.read(fs.readFileSync(smallPath)));
        assert.equal(workerOut.find((x) => x.cacheKey === 'heavy')?.json, parserEnv.mod.read(fs.readFileSync(heavyPath)));

        // Edge cases (>= 4 MB so streaming path is exercised)
        const padIdat = () => crypto.randomBytes(4 * MB + 64 * 1024);

        const badCrc = encode([
            { name: 'IHDR', data: makeIhdr() },
            { name: 'IDAT', data: padIdat() },
            { name: 'tEXt', data: makeTextChunkData('ccv3', Buffer.from('{"name":"bad"}').toString('base64')) },
            { name: 'IEND', data: Buffer.alloc(0) },
        ]);
        badCrc[80] ^= 0xFF;

        const noIend = encode([
            { name: 'IHDR', data: makeIhdr() },
            { name: 'IDAT', data: padIdat() },
            { name: 'tEXt', data: makeTextChunkData('ccv3', Buffer.from('{"name":"no_iend"}').toString('base64')) },
        ]);

        const noIhdr = encode([
            { name: 'IDAT', data: padIdat() },
            { name: 'tEXt', data: makeTextChunkData('ccv3', Buffer.from('{"name":"no_ihdr"}').toString('base64')) },
            { name: 'IEND', data: Buffer.alloc(0) },
        ]);

        const nulVal = makeTextChunkData('ccv3', Buffer.from('{"name":"nul"}').toString('base64'));
        nulVal[nulVal.length - 2] = 0;
        const extraNul = encode([
            { name: 'IHDR', data: makeIhdr() },
            { name: 'IDAT', data: padIdat() },
            { name: 'tEXt', data: nulVal },
            { name: 'IEND', data: Buffer.alloc(0) },
        ]);

        const noText = encode([
            { name: 'IHDR', data: makeIhdr() },
            { name: 'IDAT', data: padIdat() },
            { name: 'IEND', data: Buffer.alloc(0) },
        ]);

        for (const [name, buf, expectedErr] of [
            ['bad_crc', badCrc, /CRC for "IDAT" header is invalid/],
            ['missing_iend', noIend, /no IEND header was found/],
            ['missing_ihdr', noIhdr, /IHDR header missing/],
            ['extra_nul', extraNul, /Invalid NULL character found/],
            ['no_text', noText, /No PNG metadata\./],
        ]) {
            const fp = path.join(tmpDir, `${name}.png`);
            fs.writeFileSync(fp, buf);
            assert.equal(readPngCardJson(fp, scratch), null, `worker must return null for ${name}`);
            await assert.rejects(() => parserEnv.mod.parse(fp, 'png'), expectedErr, `parse() error mismatch for ${name}`);
        }
    } finally {
        parserEnv.cleanup();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('A2 regression (v14.4.1): streaming PNG reader & card worker handle >32MB chara/ccv3 tEXt chunks with 100% parity', async () => {
    const tmpDir = makeTmpDir('st-v1441-png-');
    const parserEnv = await loadCardParserSandbox();
    try {
        const scratch = Buffer.allocUnsafe(256 * 1024);
        const hugePad = 'A'.repeat(25 * 1024 * 1024);
        const makeHeavyCard = ({ ccv3 = true, chara = true, label = 'Heavy', corruptCrc = false, embedNul = false } = {}) => {
            const chunks = [{ name: 'IHDR', data: makeIhdr() }];
            chunks.push({ name: 'IDAT', data: crypto.randomBytes(64 * 1024) });
            if (chara) {
                const v2 = JSON.stringify({ spec: 'chara_card_v2', name: `${label}_V2`, data: { note: hugePad } });
                chunks.push({ name: 'tEXt', data: makeTextChunkData('chara', Buffer.from(v2).toString('base64')) });
            }
            if (ccv3) {
                const v3 = JSON.stringify({ spec: 'chara_card_v3', spec_version: '3.0', name: `${label}_V3`, data: { note: hugePad } });
                const td = makeTextChunkData('ccv3', Buffer.from(v3).toString('base64'));
                if (embedNul) td[td.length - 4] = 0;
                chunks.push({ name: 'tEXt', data: td });
            }
            chunks.push({ name: 'IEND', data: Buffer.alloc(0) });
            const buf = encode(chunks);
            if (corruptCrc) {
                buf[buf.length - 30] ^= 0xFF;
            }
            return buf;
        };

        const dualPath = path.join(tmpDir, 'dual_over_32mb.png');
        const dualBuf = makeHeavyCard({ ccv3: true, chara: true, label: 'Dual' });
        assert.ok(dualBuf.length > 64 * MB, `Expected dual PNG > 64MB, got ${dualBuf.length}`);
        fs.writeFileSync(dualPath, dualBuf);
        const dualRef = parserEnv.mod.read(dualBuf);
        assert.equal(await parserEnv.mod.parse(dualPath, 'png'), dualRef);
        assert.equal(readPngCardJson(dualPath, scratch), dualRef);
        const workerOut = await new Promise((resolve, reject) => {
            const w = new Worker(path.join(ROOT_DIR, 'templates/st-card-worker.js'), {
                workerData: { items: [{ cacheKey: 'dual', filePath: dualPath }] },
            });
            w.once('message', resolve);
            w.once('error', reject);
            w.once('exit', (code) => { if (code !== 0) reject(new Error(`worker exit ${code}`)); });
        });
        assert.equal(workerOut.length, 1);
        assert.equal(workerOut[0].json, dualRef);

        const charaOnlyPath = path.join(tmpDir, 'chara_only_over_32mb.png');
        const charaBuf = makeHeavyCard({ ccv3: false, chara: true, label: 'CharaOnly' });
        fs.writeFileSync(charaOnlyPath, charaBuf);
        const charaRef = parserEnv.mod.read(charaBuf);
        assert.equal(await parserEnv.mod.parse(charaOnlyPath, 'png'), charaRef);
        assert.equal(readPngCardJson(charaOnlyPath, scratch), charaRef);

        const nulPath = path.join(tmpDir, 'ccv3_nul_over_32mb.png');
        fs.writeFileSync(nulPath, makeHeavyCard({ ccv3: true, chara: false, label: 'Nul', embedNul: true }));
        assert.equal(readPngCardJson(nulPath, scratch), null);
        await assert.rejects(() => parserEnv.mod.parse(nulPath, 'png'), /Invalid NULL character found/);

        const crcPath = path.join(tmpDir, 'ccv3_badcrc_over_32mb.png');
        fs.writeFileSync(crcPath, makeHeavyCard({ ccv3: true, chara: false, label: 'BadCrc', corruptCrc: true }));
        assert.equal(readPngCardJson(crcPath, scratch), null);
        await assert.rejects(() => parserEnv.mod.parse(crcPath, 'png'), /CRC for "tEXt" header is invalid/);
    } finally {
        parserEnv.cleanup();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('A2 standalone boundary: PNG templates never import modules/shared-constants.mjs', () => {
    for (const rel of ['templates/st-png-encode.js', 'templates/st-card-worker.js', 'templates/st-character-card-parser.js']) {
        const src = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
        assert.ok(!src.includes('shared-constants'), `${rel} must remain standalone`);
    }
});

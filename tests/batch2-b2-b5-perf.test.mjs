import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function withTempDir(prefix, fn) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    try {
        return await fn(dir);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

test('B2: st-v9-prompt-memo detects ST 1.20.1 dynamic macros, trimStrings content & script macros', async () => {
    const {
        hasDynamicPromptMacro,
        hasDynamicScriptMacro,
        buildPromptRegexSignature,
        createPromptTurnMemoizer,
    } = await import('../templates/st-v9-prompt-memo.js');

    for (const m of [
        '{{addvar::x::1}}',
        '{{subvar::x::1}}',
        '{{setglobalvar::g::1}}',
        '{{lastUserMessage}}',
        '{{lastCharMessage}}',
        '{{lastMessageId}}',
        '{{lastSwipeId}}',
        '{{currentSwipeId}}',
        '{{time_UTC}}',
        '{{weekday}}',
    ]) {
        assert.equal(hasDynamicPromptMacro(m), true, `expected dynamic macro detection for ${m}`);
    }

    const s1 = [{ id: 'r1', disabled: false, markdownOnly: false, placement: [2], findRegex: '/foo/', replaceString: 'bar', trimStrings: ['abc'] }];
    const s2 = [{ id: 'r1', disabled: false, markdownOnly: false, placement: [2], findRegex: '/foo/', replaceString: 'bar', trimStrings: ['xyz'] }];
    assert.notEqual(
        buildPromptRegexSignature(s1, 2, 10),
        buildPromptRegexSignature(s2, 2, 10),
        'same-length trimStrings with different contents must produce different signature',
    );

    const dynScript = [{ id: 'r2', disabled: false, markdownOnly: false, placement: [2], findRegex: '/foo/', replaceString: '{{lastUserMessage}}' }];
    assert.equal(hasDynamicScriptMacro(dynScript, 2, 10), true);

    const memo = createPromptTurnMemoizer();
    let calls = 0;
    const out1 = memo.run({ message: 'static text', regexType: 2, depth: 10, scripts: dynScript, computeFn: () => `v${++calls}` });
    const out2 = memo.run({ message: 'static text', regexType: 2, depth: 10, scripts: dynScript, computeFn: () => `v${++calls}` });
    assert.equal(out1, 'v1');
    assert.equal(out2, 'v2', 'turns using a script with dynamic macros must never be memoized');
    assert.equal(memo.getStats().skippedDynamic, 2);
});

test('B2: dedupeChatMessageStyles hoists duplicate stable <style> tags, skips newest 2, and restores losslessly', async () => {
    const {
        createChatStyleDedupeState,
        dedupeChatMessageStyles,
        restoreChatMessageStyles,
    } = await import('../extensions/ST-SpeedBoost/chat-viewport.js');

    const makeClassList = (init = []) => {
        const s = new Set(init);
        return {
            add: (...a) => a.forEach((x) => s.add(x)),
            remove: (...a) => a.forEach((x) => s.delete(x)),
            contains: (x) => s.has(x),
        };
    };
    const makeStyleEl = (css) => ({
        tagName: 'STYLE',
        textContent: css,
        dataset: {},
        disabled: false,
        isConnected: true,
        closest: () => null,
        setAttribute() {},
        remove() { this.removed = true; },
    });
    const headChildren = [];
    const doc = {
        head: {
            appendChild(el) { headChildren.push(el); },
        },
        getElementById: (id) => headChildren.find((c) => c.id === id) || null,
        createElement: (tag) => {
            const kids = [];
            return {
                id: '',
                tagName: tag.toUpperCase(),
                style: {},
                textContent: '',
                children: kids,
                appendChild(c) { kids.push(c); },
                setAttribute() {},
                remove() {
                    const idx = headChildren.indexOf(this);
                    if (idx !== -1) headChildren.splice(idx, 1);
                },
            };
        },
    };
    const cssA = '.rp-card { background: #123456; padding: 12px; border-radius: 8px; } '.repeat(4).trim();
    const makeMes = (styleEls) => {
        const mesText = { querySelectorAll: (sel) => (sel === 'style' ? styleEls : []) };
        return {
            classList: makeClassList(['mes']),
            querySelector: (sel) => (sel === '.mes_text' ? mesText : null),
        };
    };
    const st0 = makeStyleEl(cssA);
    const st1 = makeStyleEl(cssA);
    const stRecent = makeStyleEl(cssA);
    const chatEl = {
        ownerDocument: doc,
        children: [makeMes([st0]), makeMes([st1]), makeMes([]), makeMes([stRecent])],
    };

    const state = createChatStyleDedupeState();
    const count = dedupeChatMessageStyles(chatEl, state, { keepRecent: 2 });
    assert.equal(count, 2, 'must dedupe the 2 identical older stable <style> tags');
    assert.equal(st0.textContent, '');
    assert.equal(st0.disabled, true);
    assert.equal(st1.textContent, '');
    assert.equal(stRecent.textContent, cssA, 'newest 2 messages must remain untouched');
    assert.equal(headChildren.length, 1);
    assert.equal(headChildren[0].children.length, 1);
    assert.equal(headChildren[0].children[0].textContent, cssA);

    const restored = restoreChatMessageStyles(chatEl, state);
    assert.equal(restored, 2);
    assert.equal(st0.textContent, cssA);
    assert.equal(st0.disabled, false);
    assert.equal(st1.textContent, cssA);
    assert.equal(headChildren.length, 0);
});

test('B3: streaming nodeKey, Popper guard, shadow scan, and RAM slider avoid layout thrashing', () => {
    const streamSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/stream-steady-read.js'), 'utf8');
    assert.equal(streamSrc.includes('return n.outerHTML;'), false, 'nodeKey must not serialize full outerHTML');
    assert.ok(streamSrc.includes('fastNodeKey('));

    const guardsSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/runtime-guards.js'), 'utf8');
    assert.equal(guardsSrc.includes('getClientRects()'), false, 'Popper guard must not trigger sync reflow via getClientRects');
    assert.equal(guardsSrc.includes('scroll: false, resize: false'), false, 'Popper guard must keep active popovers responsive');

    const vpSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/chat-viewport.js'), 'utf8');
    assert.ok(vpSrc.includes('scheduleShadowHostScanIdle()'));
    assert.ok(vpSrc.includes('if (heavyScrolling || uiChatScrolling)'));

    const ramSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/server-ram-panel.js'), 'utf8');
    assert.ok(ramSrc.includes('scheduleSliderRefresh('));
    assert.ok(ramSrc.includes("addEventListener('change', (e) => updateServerRamDraft(e.target.value, false, false))"));

    const cssSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    assert.ok(cssSrc.includes('.st-heavy-regex-mes'));
});

test('B4: preset mirror isolates clones, wave-boot avoids blocking await, no spin-wait, async PNG reader & safe metadata scan', async () => {
    // 1. Preset mirror clone isolation
    const { createPresetMirrorStore } = await import('../templates/st-v9-preset-mirror.js');
    const store = createPresetMirrorStore({ maxEntries: 4 });
    const srcPreset = { temp: 0.7, nested: { arr: [1, 2] } };
    store.put('Demo', '1-1', srcPreset);
    srcPreset.nested.arr.push(999);
    const got1 = store.getSync('Demo');
    assert.deepEqual(got1.nested.arr, [1, 2], 'mutating input after put must not pollute cache');
    got1.temp = 9.9;
    assert.equal(store.getSync('Demo').temp, 0.7, 'mutating returned object must not pollute cache');

    // 2. Non-blocking primeSettingsBaseline & no spin-wait loops
    const bootSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules/patches/wave-http-boot-patch.mjs'), 'utf8');
    assert.equal(bootSrc.includes('await primeSettingsBaseline(settings).catch(() => {});\n        }`'), false);
    assert.ok(bootSrc.includes('void primeSettingsBaseline(settings).catch(() => {});'));

    const srvPatchSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules/patches/chats-buffer-server-patch.mjs'), 'utf8');
    assert.equal(/while\s*\(\s*Date\.now\(\)\s*</.test(srvPatchSrc), false, 'no busy-wait Date.now() loops allowed');

    const ramTokSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules/patches/ram-caches-and-tokens-patch.mjs'), 'utf8');
    assert.ok(ramTokSrc.includes('_stSpSepCache'));

    // 3. Async PNG reader parity
    const { readCardJsonFastFromFile, readCardJsonFastFromFileAsync } = await import('../modules/png-utils.mjs');
    const makeChunk = (type, data) => {
        const typeBuf = Buffer.from(type, 'ascii');
        const lenBuf = Buffer.alloc(4);
        lenBuf.writeUInt32BE(data.length, 0);
        const crc = zlib.crc32(Buffer.concat([typeBuf, data])) >>> 0;
        const crcBuf = Buffer.alloc(4);
        crcBuf.writeUInt32BE(crc, 0);
        return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
    };
    await withTempDir('st-b4-png-', async (tmp) => {
        const fp = path.join(tmp, 'card.png');
        const sig = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
        const ihdr = Buffer.alloc(13);
        ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
        const obj = { spec: 'chara_card_v2', data: { name: 'AsyncCard' } };
        const b64 = Buffer.from(JSON.stringify(obj), 'utf8').toString('base64');
        const textData = Buffer.concat([Buffer.from('chara\0', 'latin1'), Buffer.from(b64, 'ascii')]);
        fs.writeFileSync(fp, Buffer.concat([sig, makeChunk('IHDR', ihdr), makeChunk('tEXt', textData), makeChunk('IEND', Buffer.alloc(0))]));
        assert.deepEqual(await readCardJsonFastFromFileAsync(fp), readCardJsonFastFromFile(fp));
    });

    // 4. findLargestChatMetadataKey ignores fake "chat_metadata" inside a string value on >=4MB buffer
    const { findLargestChatMetadataKey } = await import('../modules/scanner.mjs');
    const decoy = 'x'.repeat(4 * 1024 * 1024) + ' \\"chat_metadata\\": { \\"fake\\": 1 } ';
    const headerBuf = Buffer.from(JSON.stringify({
        note: decoy,
        chat_metadata: { realKey: 'r'.repeat(2048), tiny: '1' },
    }), 'utf8');
    assert.ok(headerBuf.length >= 4 * 1024 * 1024);
    const largest = findLargestChatMetadataKey(headerBuf);
    assert.equal(largest?.topKey, 'chat_metadata.realKey');

    // 5. SW MANIFEST_FRESH_MS = 15000 and fast cache hit path
    const swSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v8-sw.js'), 'utf8');
    assert.ok(swSrc.includes('const MANIFEST_FRESH_MS = 15000;'));
    assert.ok(swSrc.includes('const fastHit = await fastCache.match(req);'));
});

test('B5: _stComputeLosslessSaveFingerprint detects mutations in arbitrary 3rd-party message fields', () => {
    const cliSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules/patches/chats-buffer-client-patch.mjs'), 'utf8');
    const marker = "'function _stComputeLosslessSaveFingerprint(chatId, characterId, groupId) {'";
    const startIdx = cliSrc.indexOf(marker);
    assert.ok(startIdx !== -1, 'expected _stComputeLosslessSaveFingerprint in chats-buffer-client-patch.mjs');
    const fnHashStart = cliSrc.indexOf("'function _stHashStrUpdate(h, s) {'");
    const endIdx = cliSrc.indexOf("activeHelperAnchor", startIdx);
    const snippetLines = cliSrc.slice(fnHashStart, endIdx).trim().replace(/,$/, '');
    const code = vm.runInNewContext(`[${snippetLines}].join('\\n')`);

    const makeCtx = (chat) => {
        const ctx = { chat, chat_metadata: { k: 'v' } };
        vm.runInNewContext(code, ctx);
        return ctx._stComputeLosslessSaveFingerprint('chat1', 0, null);
    };

    const mBase = { is_user: false, mes: 'Hi', name: 'A', swipe_info: [{ note: 'a' }], tableEditMatches: [1], mqzn_chat_data: { v: 1 } };
    const fpBase = makeCtx([mBase]);
    assert.notEqual(makeCtx([{ ...mBase, swipe_info: [{ note: 'b' }] }]), fpBase, 'must detect swipe_info mutation');
    assert.notEqual(makeCtx([{ ...mBase, tableEditMatches: [2] }]), fpBase, 'must detect tableEditMatches mutation');
    assert.notEqual(makeCtx([{ ...mBase, mqzn_chat_data: { v: 2 } }]), fpBase, 'must detect mqzn_chat_data mutation');
});

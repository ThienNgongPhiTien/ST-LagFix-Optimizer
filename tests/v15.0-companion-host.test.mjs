// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import EventEmitter from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ST_SPEEDBOOST_FILES } from '../modules/st-workspace.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOST_MODULE_PATH = path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/companion-host.js');

/**
 * Minimal deterministic mock EventSource for testing Host SSE consumption.
 */
class MockEventSource {
    /** @type {MockEventSource[]} */
    static instances = [];
    /** @param {string} url */
    constructor(url) {
        this.url = url;
        this.readyState = 1;
        this.closed = false;
        /** @type {Map<string, Set<Function>>} */
        this._listeners = new Map();
        MockEventSource.instances.push(this);
    }
    /**
     * @param {string} type
     * @param {Function} fn
     */
    addEventListener(type, fn) {
        if (!this._listeners.has(type)) this._listeners.set(type, new Set());
        this._listeners.get(type)?.add(fn);
    }
    /**
     * @param {string} type
     * @param {Function} fn
     */
    removeEventListener(type, fn) {
        this._listeners.get(type)?.delete(fn);
    }
    /**
     * @param {string} type
     * @param {any} data
     */
    emit(type, data) {
        if (this.closed) return;
        const payload = typeof data === 'string' ? data : JSON.stringify(data);
        const set = this._listeners.get(type);
        if (set) for (const fn of Array.from(set)) fn({ type, data: payload });
    }
    close() {
        this.closed = true;
        this.readyState = 2;
    }
}

async function flushMicrotasks(rounds = 32) {
    for (let i = 0; i < rounds; i++) {
        await Promise.resolve();
    }
}

/**
 * @param {string | Buffer} chunk
 * @param {(ev: string, data: string) => void} onEvent
 */
function parseSseChunk(chunk, onEvent) {
    const blocks = String(chunk).split('\n\n').filter(Boolean);
    for (const blk of blocks) {
        let ev = 'message';
        let data = '';
        for (const line of blk.split('\n')) {
            if (line.startsWith('event:')) ev = line.slice(6).trim();
            else if (line.startsWith('data:')) data += line.slice(5).trim();
        }
        if (data) onEvent(ev, data);
    }
}

function makeFakeButton({ text = '', title = '', hidden = false, classNames = [], display = '' } = {}) {
    let clicks = 0;
    const classes = new Set(classNames);
    return {
        tagName: 'BUTTON',
        textContent: text,
        hidden,
        style: { display, visibility: '' },
        classList: {
            contains: (c) => classes.has(c),
        },
        getAttribute: (attr) => {
            if (attr === 'title') return title || null;
            if (attr === 'class') return [...classes].join(' ') || null;
            return null;
        },
        closest: () => null,
        click() {
            clicks += 1;
        },
        getClicks: () => clicks,
    };
}

function makeFakeContext(overrides = {}) {
    const emitter = new EventEmitter();
    const attached = new Map();
    const eventSource = {
        on(ev, fn) {
            emitter.on(ev, fn);
            if (!attached.has(ev)) attached.set(ev, new Set());
            attached.get(ev).add(fn);
        },
        off(ev, fn) {
            emitter.off(ev, fn);
            attached.get(ev)?.delete(fn);
        },
        removeListener(ev, fn) {
            emitter.removeListener(ev, fn);
            attached.get(ev)?.delete(fn);
        },
        emit(ev, ...args) {
            emitter.emit(ev, ...args);
        },
        listenerCount(ev) {
            return emitter.listenerCount(ev);
        },
        totalListenerCount() {
            let total = 0;
            for (const set of attached.values()) total += set.size;
            return total;
        },
    };

    const eventTypes = {
        STREAM_TOKEN_RECEIVED: 'stream_token_received',
        MESSAGE_RECEIVED: 'message_received',
        MESSAGE_SENT: 'message_sent',
        CHARACTER_MESSAGE_RENDERED: 'character_message_rendered',
        USER_MESSAGE_RENDERED: 'user_message_rendered',
        MESSAGE_SWIPED: 'message_swiped',
        MESSAGE_EDITED: 'message_edited',
        MESSAGE_UPDATED: 'message_updated',
        MESSAGE_DELETED: 'message_deleted',
        CHAT_CHANGED: 'chat_changed',
        GENERATION_STARTED: 'generation_started',
        GENERATION_STOPPED: 'generation_stopped',
        GENERATION_ENDED: 'generation_ended',
    };

    const calls = {
        send: [],
        stopGeneration: 0,
        swipeLeft: 0,
        swipeRight: 0,
        generate: [],
        deleteMessage: [],
        deleteLastMessage: 0,
        saveChat: 0,
        selectCharacterById: [],
        openCharacterChat: [],
        messageFormatting: [],
    };

    const ctx = {
        chat: [
            { name: 'Alice', is_user: false, is_system: false, mes: 'Hello traveler', send_date: '10:00', swipe_id: 0, swipes: ['Hello traveler', 'Greetings'] },
            { name: 'User', is_user: true, is_system: false, mes: 'Hi Alice!', send_date: '10:01', swipe_id: 0, swipes: ['Hi Alice!'] },
        ],
        chatMetadata: {},
        chatId: 'chat-demo-1',
        characterId: 0,
        characters: [
            { name: 'Alice', avatar: 'alice.png', tags: ['fantasy', 'guide'] },
            { name: 'Bob', avatar: 'bob.gif', tags: ['sci-fi'] },
        ],
        getCurrentChatId: () => ctx.chatId,
        getRequestHeaders: () => ({ 'Content-Type': 'application/json', 'X-CSRF-Token': 'csrf-hdr-1' }),
        eventSource,
        eventTypes,
        messageFormatting(text, name, isSystem, isUser, idx, _extra, isReasoning) {
            calls.messageFormatting.push({ text, name, isSystem, isUser, idx, isReasoning });
            return isReasoning ? `<p class="reason">${text}</p>` : `<p>${text}</p>`;
        },
        chatInput: {
            async send(text) {
                calls.send.push(text);
            },
        },
        stopGeneration() {
            calls.stopGeneration += 1;
        },
        swipe: {
            isAllowed: () => true,
            async left() {
                calls.swipeLeft += 1;
            },
            async right() {
                calls.swipeRight += 1;
            },
        },
        async generate(mode) {
            calls.generate.push(mode);
        },
        async deleteMessage(id, a, b, c) {
            calls.deleteMessage.push([id, a, b, c]);
        },
        async deleteLastMessage() {
            calls.deleteLastMessage += 1;
            throw new Error('FORBIDDEN: deleteLastMessage must never be called');
        },
        async saveChat() {
            calls.saveChat += 1;
        },
        async selectCharacterById(id, opts) {
            calls.selectCharacterById.push([id, opts]);
        },
        async openCharacterChat(fileName) {
            calls.openCharacterChat.push(fileName);
        },
        _calls: calls,
        ...overrides,
    };
    return ctx;
}

test('V15.0-HOST-1: Exports, license header, standalone invariants & ST_SPEEDBOOST_FILES registration', async () => {
    assert.ok(ST_SPEEDBOOST_FILES.includes('companion-host.js'), 'ST_SPEEDBOOST_FILES must include companion-host.js');
    assert.ok(fs.existsSync(HOST_MODULE_PATH), 'extensions/ST-SpeedBoost/companion-host.js must exist');

    const src = fs.readFileSync(HOST_MODULE_PATH, 'utf8');
    assert.ok(src.startsWith('// @ts-check'), 'Must start with // @ts-check');
    assert.ok(src.includes('PolyForm Strict License 1.0.0'), 'Must carry PolyForm license header');
    assert.equal(/(?:import|from)\s+['"`][^'"`]*(?:modules\/|public\/|shared-constants\.mjs)['"`]/.test(src), false, 'Must be standalone with zero repo imports');
    assert.equal(/\beval\s*\(/.test(src), false, 'Must have 0 eval');
    assert.equal(/\bnew\s+Function\b/.test(src), false, 'Must have 0 new Function');
    assert.equal(/\brequestAnimationFrame\b/.test(src), false, 'Must have 0 requestAnimationFrame (hidden-tab safe)');
    assert.equal(/\/api\/settings\/save/.test(src), false, 'Must never POST /api/settings/save');
    assert.equal(/\bdeleteLastMessage\b/.test(src), false, 'Must never reference deleteLastMessage');
    assert.equal(/__ST_[A-Z0-9_]+__/.test(src), false, 'Must not introduce undeclared __ST_*__ globals');

    const mod = await import('../extensions/ST-SpeedBoost/companion-host.js');
    assert.equal(mod.COMPANION_WINDOW_SIZE, 20);
    assert.equal(mod.COMPANION_STREAM_INTERVAL_MS, 180);
    assert.equal(typeof mod.sanitizeForLite, 'function');
    assert.equal(typeof mod.extractMvuSnapshot, 'function');
    assert.equal(typeof mod.extractQuickRepliesAndChoices, 'function');
    assert.equal(typeof mod.createCompanionHost, 'function');
});

test('V15.0-HOST-2: sanitizeForLite strips dangerous tags/attrs, replaces iframes, rewrites 4 ST image roots, blocks SVG data URI, and splits >24KB raster base64', async () => {
    const { sanitizeForLite } = await import('../extensions/ST-SpeedBoost/companion-host.js');

    const smallPng = 'data:image/png;base64,' + Buffer.alloc(64, 0x41).toString('base64');
    const largePng = 'data:image/png;base64,' + Buffer.alloc(30 * 1024, 0x42).toString('base64');

    const hostile = [
        '<p onclick="alert(1)" data-ok="1">Safe <strong>bold</strong></p>',
        '<script>evil()</script>',
        '<style>body{display:none}</style>',
        '<svg><onload>bad</onload></svg>',
        '<math><mi>x</mi></math>',
        '<object data="x"></object><embed src="y"><applet></applet>',
        '<frame src="a"><frameset></frameset><base href="/x"><meta charset="utf-8"><link rel="stylesheet" href="x"><noscript>no</noscript>',
        '<form action="/x"><input type="text"><textarea>t</textarea><select><option>o</option></select></form>',
        '<a href="javascript:alert(1)" formaction="javascript:evil()">bad-js</a>',
        '<a href="vbscript:msgbox(1)">bad-vbs</a>',
        '<a href="data:text/html;base64,PHNjcmlwdD4=">bad-data</a>',
        '<a href="https://example.com/ok">good-link</a>',
        '<iframe src="https://heavy.app" srcdoc="<script>1</script>"></iframe>',
        '<iframe src="/embed2"></iframe>',
        '<img src="/user/images/scene 1.png" onerror="xss()" alt="s1">',
        '<img src="/backgrounds/castle.jpg">',
        '<img src="/characters/hero.webp">',
        '<img src="/User Avatars/me.png">',
        '<img src="/User%20Avatars/me2.png">',
        '<img src="/user/images/anim.gif">',
        '<img src="/user/images/anim.apng">',
        '<img src="/user/images/clip.webm">',
        '<img src="/user/images/icon.svg">',
        '<img src="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=">',
        `<img src="${smallPng}" alt="tiny">`,
        `<img src="${largePng}" alt="huge">`,
    ].join('');

    const out = sanitizeForLite(hostile);
    assert.equal(out.strippedIframes, 2);
    assert.equal(out.base64Candidates.length, 1);
    assert.equal(out.base64Candidates[0].mime, 'image/png');
    assert.equal(out.base64Candidates[0].dataUri, largePng);

    assert.ok(out.html.includes('<strong>bold</strong>'));
    assert.equal(/<script|<style|<svg|<math|<object|<embed|<applet|<frame|<base|<meta|<link|<noscript|<form|<input|<textarea|<select/i.test(out.html), false);
    assert.equal(/onclick|onerror|srcdoc|formaction|javascript:|vbscript:|data:text\/html/i.test(out.html), false);
    assert.ok(out.html.includes('href="https://example.com/ok"'));

    const iframeChips = out.html.match(/data-st-lite-stripped="iframe"/g) || [];
    assert.equal(iframeChips.length, 2);
    assert.ok(out.html.includes('Khung tương tác nặng — mở trên PC hoặc ST đầy đủ'));

    assert.ok(out.html.includes('/api/plugins/st-lagfix-server/img-proxy?src=%2Fuser%2Fimages%2Fscene%201.png&amp;w=768') || out.html.includes('/api/plugins/st-lagfix-server/img-proxy?src=%2Fuser%2Fimages%2Fscene%201.png&w=768'));
    assert.ok(out.html.includes('/api/plugins/st-lagfix-server/img-proxy?src=%2Fbackgrounds%2Fcastle.jpg'));
    assert.ok(out.html.includes('/api/plugins/st-lagfix-server/img-proxy?src=%2Fcharacters%2Fhero.webp'));
    assert.ok(out.html.includes('/api/plugins/st-lagfix-server/img-proxy?src=%2FUser%20Avatars%2Fme.png'));
    assert.ok(out.html.includes('/api/plugins/st-lagfix-server/img-proxy?src=%2FUser%2520Avatars%2Fme2.png'));

    assert.ok(out.html.includes('src="/user/images/anim.gif"'));
    assert.ok(out.html.includes('src="/user/images/anim.apng"'));
    assert.ok(out.html.includes('src="/user/images/clip.webm"'));
    assert.ok(out.html.includes('src="/user/images/icon.svg"'));

    assert.equal(out.html.includes('data:image/svg+xml'), false);
    assert.ok(out.html.includes('[Ảnh SVG bị chặn]'));

    assert.ok(out.html.includes(smallPng), '<=24KB raster base64 stays inline');
    assert.equal(out.html.includes(largePng), false, '>24KB raster base64 must be swapped to placeholder');
    assert.ok(out.html.includes(`data-st-b64-slot="${out.base64Candidates[0].placeholderId}"`));

    let purifyCalled = 0;
    const purifyRes = sanitizeForLite('<p>Hi</p>', {
        DOMPurify: {
            sanitize(s) {
                purifyCalled += 1;
                return s;
            },
        },
    });
    assert.equal(purifyCalled, 1);
    assert.ok(purifyRes.html.includes('Hi'));

    // DOMParser code path + custom rewriteImgSrc override (still rejects javascript:)
    const fakeDomDoc = {
        defaultView: {
            DOMParser: class {
                parseFromString() {
                    return {
                        body: {
                            childNodes: [
                                {
                                    nodeType: 1,
                                    tagName: 'IFRAME',
                                    attributes: [{ name: 'src', value: 'https://heavy.invalid' }],
                                    childNodes: [],
                                },
                                {
                                    nodeType: 1,
                                    tagName: 'IMG',
                                    attributes: [
                                        { name: 'src', value: '/user/images/dom.png' },
                                        { name: 'onerror', value: 'alert(1)' },
                                    ],
                                    childNodes: [],
                                },
                                {
                                    nodeType: 1,
                                    tagName: 'IMG',
                                    attributes: [{ name: 'src', value: 'https://cdn.example/a.png' }],
                                    childNodes: [],
                                },
                            ],
                        },
                    };
                }
            },
        },
    };
    const domRes = sanitizeForLite('ignored-by-mock', {
        doc: fakeDomDoc,
        rewriteImgSrc: (src, def) => (src.includes('cdn.example') ? 'javascript:evil()' : `${def}&custom=1`),
    });
    assert.equal(domRes.strippedIframes, 1);
    assert.equal(domRes.html.includes('onerror'), false);
    assert.equal(domRes.html.includes('javascript:'), false);
    assert.ok(domRes.html.includes('custom=1'));

    // Important #4 & Minor #3: block data: URIs on non-<img> URL attributes and strip img srcset in both paths (without DOMPurify)
    const nonImgDataHostile = [
        '<a href="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=">svg-link</a>',
        '<a href="data:image/png;base64,iVBORw0KGgo=">png-link</a>',
        '<img src="/user/images/pic.png" srcset="https://evil.example/leak.png 2x">',
    ].join('');
    const fallbackDataOut = sanitizeForLite(nonImgDataHostile);
    assert.equal(fallbackDataOut.html.includes('data:image/svg+xml'), false);
    assert.equal(fallbackDataOut.html.includes('data:image/png'), false);
    assert.equal(fallbackDataOut.html.includes('srcset'), false);

    const fakeDomWithDataAndSrcset = {
        defaultView: {
            DOMParser: class {
                parseFromString() {
                    return {
                        body: {
                            childNodes: [
                                {
                                    nodeType: 1,
                                    tagName: 'A',
                                    attributes: [{ name: 'href', value: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' }],
                                    childNodes: [{ nodeType: 3, nodeValue: 'svg-link' }],
                                },
                                {
                                    nodeType: 1,
                                    tagName: 'IMG',
                                    attributes: [
                                        { name: 'src', value: '/user/images/dom2.png' },
                                        { name: 'srcset', value: 'https://evil.example/leak2.png 2x' },
                                    ],
                                    childNodes: [],
                                },
                            ],
                        },
                    };
                }
            },
        },
    };
    const domDataOut = sanitizeForLite('ignored', { doc: fakeDomWithDataAndSrcset });
    assert.equal(domDataOut.html.includes('data:image/svg+xml'), false);
    assert.equal(domDataOut.html.includes('srcset'), false);
});

test('V15.0-HOST-3: extractMvuSnapshot scans newest swipe, falls back to chatMetadata, prunes internal keys, caps depth <=5 & JSON <=32KB', async () => {
    const { extractMvuSnapshot } = await import('../extensions/ST-SpeedBoost/companion-host.js');

    assert.equal(extractMvuSnapshot([], {}), null);

    const chat = [
        { swipe_id: 0, variables: [{ stat_data: { hp: '50/100', $meta: { hidden: true }, _internal: 1, mqzn_chat_data: { x: 1 } } }] },
        {
            swipe_id: 1,
            variables: [
                { stat_data: { hp: '10/100' } },
                {
                    stat_data: {
                        hp: '85/100',
                        $meta: { version: 2 },
                        $dollar: 'drop',
                        _under: 'drop',
                        mqzn_chat_data: { big: true },
                        nested: { d2: { d3: { d4: { d5: 'kept', deepObj: { d6: 'dropped' } } } } },
                    },
                },
            ],
        },
        { swipe_id: 0, variables: [{ stat_data: {} }] },
    ];

    const snap = extractMvuSnapshot(chat, {});
    assert.ok(snap);
    assert.equal(snap.floorIndex, 1);
    assert.equal(snap.data.hp, '85/100');
    assert.equal('$meta' in snap.data, false);
    assert.equal('$dollar' in snap.data, false);
    assert.equal('_under' in snap.data, false);
    assert.equal('mqzn_chat_data' in snap.data, false);
    assert.equal(snap.data.nested.d2.d3.d4.d5, 'kept');
    assert.equal(snap.data.nested.d2.d3.d4.deepObj, undefined);

    // Fallback to chatMetadata.variables.stat_data then chatMetadata.variables
    const fromMetaStat = extractMvuSnapshot([], { variables: { stat_data: { mood: 'calm', _secret: 1 } } });
    assert.ok(fromMetaStat);
    assert.equal(fromMetaStat.data.mood, 'calm');
    assert.equal('_secret' in fromMetaStat.data, false);

    const fromMetaVars = extractMvuSnapshot([], { variables: { gold: 120, $internal: true } });
    assert.ok(fromMetaVars);
    assert.equal(fromMetaVars.data.gold, 120);
    assert.equal('$internal' in fromMetaVars.data, false);

    // 32 KB cap enforcement
    /** @type {Record<string, any>} */
    const huge = {};
    for (let i = 0; i < 60; i++) {
        huge[`entry_${i}`] = 'X'.repeat(1200);
    }
    const capped = extractMvuSnapshot([{ swipe_id: 0, variables: [{ stat_data: huge }] }], {});
    assert.ok(capped);
    const bytes = Buffer.byteLength(JSON.stringify(capped.data), 'utf8');
    assert.ok(bytes <= 32 * 1024, `MVU snapshot exceeded 32 KB: ${bytes}`);
    assert.ok(Object.keys(capped.data).length > 0, 'Capped MVU snapshot should still retain usable keys');
});

test('V15.0-HOST-4: extractQuickRepliesAndChoices reads visible QR buttons and last-message interactive choices while skipping hidden/copy/mes_buttons', async () => {
    const { extractQuickRepliesAndChoices } = await import('../extensions/ST-SpeedBoost/companion-host.js');

    const qr1 = makeFakeButton({ text: 'Continue', title: 'Continue story' });
    const qrHidden = makeFakeButton({ text: 'HiddenQR', classNames: ['qr--hidden'] });
    const qr2 = makeFakeButton({ text: 'Status', title: 'Show status' });

    const choice1 = makeFakeButton({ text: 'Go left' });
    const copyBtn = {
        ...makeFakeButton({ text: 'Copy', classNames: ['code-copy'] }),
        closest: (sel) => (sel.includes('copy') ? {} : null),
    };
    const mesActionBtn = {
        ...makeFakeButton({ text: 'Edit' }),
        closest: (sel) => (sel.includes('.mes_buttons') ? {} : null),
    };
    const choice2 = makeFakeButton({ text: 'Open chest' });

    const lastMes = {
        querySelector(sel) {
            if (sel === '.mes_text') {
                return {
                    querySelectorAll() {
                        return [choice1, copyBtn, mesActionBtn, choice2];
                    },
                };
            }
            return null;
        },
    };

    const doc = {
        querySelectorAll(sel) {
            if (sel.includes('#qr--bar')) return [qr1, qrHidden, qr2];
            if (sel === '#chat > .mes') return [{ querySelector: () => null }, lastMes];
            return [];
        },
    };

    const { quickReplies, choices } = extractQuickRepliesAndChoices(doc);
    assert.deepEqual(quickReplies, [
        { idx: 0, label: 'Continue', title: 'Continue story' },
        { idx: 1, label: 'Status', title: 'Show status' },
    ]);
    assert.deepEqual(choices, [
        { idx: 0, label: 'Go left' },
        { idx: 1, label: 'Open chest' },
    ]);
});

test('V15.0-HOST-5: Zero-cost idle, exclusive Web Lock (other_tab), standby -> active listener attach -> grace detach', async () => {
    const { createCompanionHost } = await import('../extensions/ST-SpeedBoost/companion-host.js');
    MockEventSource.instances = [];

    const fetchCalls = [];
    let lockHeldByOther = true;
    let lockReleased = 0;
    const win = {
        navigator: {
            locks: {
                async request(_name, opts, cb) {
                    if (lockHeldByOther && opts?.ifAvailable) {
                        return cb(null);
                    }
                    const res = cb({ name: 'st_lagfix_companion_host' });
                    if (res && typeof res.then === 'function') {
                        res.then(() => { lockReleased += 1; return undefined; });
                    }
                    return res;
                },
            },
        },
    };
    const ctx = makeFakeContext();
    const fetchFn = async (url, init) => {
        fetchCalls.push({ url, init, body: init?.body ? JSON.parse(init.body) : null });
        if (url === '/api/plugins/st-lagfix-server/lite-host-register') {
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    ok: true,
                    hostId: 'host-1',
                    pairToken: 'tok-abc',
                    pin: '123456',
                    pinRequired: false,
                    expiresAt: 2_000_000,
                    epoch: 1,
                    clientCount: 0,
                }),
            };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };

    const host = createCompanionHost({
        win,
        doc: { visibilityState: 'visible', querySelector: () => null, querySelectorAll: () => [] },
        fetchFn,
        EventSourceCtor: MockEventSource,
        getContextFn: () => ctx,
        graceDisconnectMs: 30,
        heartbeatMs: 60_000,
    });

    // Zero-cost idle guarantee
    assert.equal(host.isRunning(), false);
    assert.equal(fetchCalls.length, 0);
    assert.equal(MockEventSource.instances.length, 0);
    assert.equal(ctx.eventSource.totalListenerCount(), 0);

    // Another tab holds Web Lock -> status 'other_tab', 0 network calls
    const blockedStatus = await host.start();
    assert.equal(blockedStatus.state, 'other_tab');
    assert.equal(host.isRunning(), false);
    assert.equal(fetchCalls.length, 0);

    // Release lock -> start enters standby with 0 ST listeners
    lockHeldByOther = false;
    const statusUpdates = [];
    const unsub = host.subscribeStatus((s) => statusUpdates.push(s.state));
    const started = await host.start({ pinRequired: true });
    assert.equal(started.state, 'standby');
    assert.equal(host.isRunning(), true);
    assert.equal(started.pairToken, 'tok-abc');
    assert.equal(started.pin, '123456');
    assert.equal(ctx.eventSource.totalListenerCount(), 0, 'Standby must keep 0 ST listeners attached');

    const regCall = fetchCalls.find((c) => c.url === '/api/plugins/st-lagfix-server/lite-host-register');
    assert.ok(regCall);
    assert.equal(regCall.init.credentials, 'same-origin');
    assert.equal(regCall.init.headers['X-CSRF-Token'], 'csrf-hdr-1');
    assert.equal(regCall.body.pinRequired, true);

    const es = MockEventSource.instances[0];
    assert.equal(es.url, '/api/plugins/st-lagfix-server/lite-host-events');

    // Client connects -> attaches 13 ST listeners & pushes initial snapshot
    es.emit('clients', { count: 1 });
    await flushMicrotasks();
    assert.equal(host.getStatus().state, 'active');
    assert.equal(ctx.eventSource.totalListenerCount(), 13, 'Must attach all 13 ST event listeners when active');
    const snapCall = fetchCalls.find((c) => c.url === '/api/plugins/st-lagfix-server/lite-host-state' && c.body?.kind === 'snapshot');
    assert.ok(snapCall, 'Must push initial snapshot when client connects');
    assert.equal(snapCall.body.chatId, 'chat-demo-1');
    assert.equal(snapCall.body.charName, 'Alice');
    assert.equal(snapCall.body.messages.length, 2);

    // Client disconnects -> stays attached during grace window, detaches after grace
    es.emit('clients', { count: 0 });
    assert.equal(host.getStatus().state, 'standby');
    assert.equal(ctx.eventSource.totalListenerCount(), 13, 'Must wait grace period before detaching');
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(ctx.eventSource.totalListenerCount(), 0, 'Must detach all ST listeners after grace period');

    unsub();
    host.stop();
    await flushMicrotasks();
    assert.equal(es.closed, true);
    assert.ok(lockReleased >= 1, 'stop() must release Web Lock');
    assert.ok(statusUpdates.includes('active'));
});

test('V15.0-HOST-6: Hybrid DOM-first vs dehydrated fallback, hidden-tab 180ms delta gating, large base64 upload/fallback', async () => {
    const { createCompanionHost } = await import('../extensions/ST-SpeedBoost/companion-host.js');
    MockEventSource.instances = [];

    let now = 1_000_000;
    const largePng = 'data:image/png;base64,' + Buffer.alloc(30 * 1024, 0x55).toString('base64');
    const failPng = 'data:image/png;base64,' + Buffer.alloc(30 * 1024, 0x66).toString('base64');

    let mediaCallCount = 0;
    const fetchCalls = [];
    const fetchFn = async (url, init) => {
        const body = init?.body ? JSON.parse(init.body) : null;
        fetchCalls.push({ url, init, body });
        if (url === '/api/plugins/st-lagfix-server/lite-host-register') {
            return { ok: true, status: 200, json: async () => ({ ok: true, hostId: 'h2', pairToken: 'p2', pin: '222222', pinRequired: false, expiresAt: now + 300_000, epoch: 1, clientCount: 0 }) };
        }
        if (url === '/api/plugins/st-lagfix-server/lite-host-media') {
            mediaCallCount += 1;
            if (mediaCallCount === 1) {
                return { ok: true, status: 200, json: async () => ({ ok: true, hash: 'abcd1234abcd1234', url: '/api/plugins/st-lagfix-server/lite-media?h=abcd1234abcd1234', bytes: 1234 }) };
            }
            return { ok: false, status: 500, json: async () => ({ ok: false, error: 'upload failed' }) };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };

    const hydratedEl = {
        dataset: {},
        getAttribute: () => null,
        querySelector: (sel) => (sel === '.mes_text' ? { innerHTML: `<p>DOM Rendered</p><img src="${largePng}">` } : null),
    };
    const dehydratedEl = {
        dataset: { stDehydrated: 'true' },
        getAttribute: (a) => (a === 'data-st-dehydrated' ? 'true' : null),
        querySelector: () => ({ innerHTML: '<p>STUB</p>' }),
    };

    const doc = {
        visibilityState: 'hidden',
        querySelector(sel) {
            if (sel === '#chat > .mes[mesid="0"]') return dehydratedEl;
            if (sel === '#chat > .mes[mesid="1"]') return hydratedEl;
            return null;
        },
        querySelectorAll: () => [],
    };

    const ctx = makeFakeContext({
        chat: [
            { name: 'Alice', is_user: false, is_system: false, mes: 'Raw msg 0', extra: { reasoning: 'Thinking step 1' }, swipe_id: 0, swipes: ['Raw msg 0'] },
            { name: 'Alice', is_user: false, is_system: false, mes: 'Raw msg 1', swipe_id: 0, swipes: ['Raw msg 1'] },
            { name: 'Alice', is_user: false, is_system: false, mes: `<img src="${failPng}">`, swipe_id: 0, swipes: [`<img src="${failPng}">`] },
        ],
    });

    const host = createCompanionHost({
        win: {},
        doc,
        fetchFn,
        EventSourceCtor: MockEventSource,
        getContextFn: () => ctx,
        nowFn: () => now,
        streamIntervalMs: 180,
        heartbeatMs: 60_000,
    });

    await host.start();
    const es = MockEventSource.instances[0];
    es.emit('clients', { count: 1 });
    await flushMicrotasks();

    // Dehydrated msg 0 must use messageFormatting (not DOM stub) + reasoning formatted with isReasoning=true
    const snap = fetchCalls.find((c) => c.url === '/api/plugins/st-lagfix-server/lite-host-state' && c.body?.kind === 'snapshot');
    assert.ok(snap);
    assert.equal(snap.body.messages[0].html, '<p>Raw msg 0</p>');
    assert.equal(snap.body.messages[0].reasoningHtml, '<p class="reason">Thinking step 1</p>');
    assert.equal(dehydratedEl.dataset.stDehydrated, 'true', 'Must NEVER rehydrate PC DOM');
    // Hydrated msg 1 read from DOM + large base64 replaced by uploaded lite-media URL
    assert.ok(snap.body.messages[1].html.includes('/api/plugins/st-lagfix-server/lite-media?h=abcd1234abcd1234'));
    // Failed upload on msg 2 replaced by fallback note
    assert.ok(snap.body.messages[2].html.includes('[Ảnh nhúng lớn — xem trên PC]'));

    // Hidden-tab streaming: 180ms throttle gate with monotonic seq
    ctx.eventSource.emit(ctx.eventTypes.GENERATION_STARTED);
    await flushMicrotasks();

    now += 200;
    ctx.eventSource.emit(ctx.eventTypes.STREAM_TOKEN_RECEIVED, 'Hello ');
    await flushMicrotasks();
    now += 50; // throttled (< 180ms)
    ctx.eventSource.emit(ctx.eventTypes.STREAM_TOKEN_RECEIVED, 'Hello wor');
    await flushMicrotasks();
    now += 200; // allowed (>= 180ms)
    ctx.eventSource.emit(ctx.eventTypes.STREAM_TOKEN_RECEIVED, 'Hello world!');
    await flushMicrotasks();

    const deltas = fetchCalls.filter((c) => c.url === '/api/plugins/st-lagfix-server/lite-host-delta');
    assert.equal(deltas.length, 2, 'Must throttle streaming deltas to >=180ms even when doc is hidden');
    assert.equal(deltas[0].body.seq, 1);
    assert.equal(deltas[1].body.seq, 2);
    assert.ok(deltas[1].body.html.includes('Hello world!'));
    assert.equal(deltas[1].body.isStreaming, true);

    // GENERATION_ENDED flushes final snapshot
    const snapsBeforeEnd = fetchCalls.filter((c) => c.body?.kind === 'snapshot').length;
    ctx.eventSource.emit(ctx.eventTypes.GENERATION_ENDED);
    await flushMicrotasks();
    const snapsAfterEnd = fetchCalls.filter((c) => c.body?.kind === 'snapshot').length;
    assert.ok(snapsAfterEnd > snapsBeforeEnd, 'GENERATION_ENDED must flush final snapshot');

    host.destroy();
});

test('V15.0-HOST-7: All 14 native ST commands execute accurately, emit cmd_ack, and delete_last calls deleteMessage (never deleteLastMessage)', async () => {
    const { createCompanionHost } = await import('../extensions/ST-SpeedBoost/companion-host.js');
    MockEventSource.instances = [];

    const fetchCalls = [];
    const fetchFn = async (url, init) => {
        const body = init?.body ? JSON.parse(init.body) : null;
        fetchCalls.push({ url, init, body });
        if (url === '/api/plugins/st-lagfix-server/lite-host-register') {
            return { ok: true, status: 200, json: async () => ({ ok: true, hostId: 'h3', pairToken: 'p3', pin: '333333', pinRequired: false, expiresAt: 9_999_999, epoch: 1, clientCount: 0 }) };
        }
        if (url === '/api/characters/chats') {
            return {
                ok: true,
                status: 200,
                json: async () => ([
                    { file_name: 'Alice - 2026-01-01.jsonl', chat_items: 42, mes: 'Latest line' },
                ]),
            };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };

    let stopClicks = 0;
    let regenClicks = 0;
    let editBtnClicks = 0;
    let editDoneClicks = 0;
    let editInputEvents = 0;
    const editTextarea = {
        value: '',
        dispatchEvent() { editInputEvents += 1; return true; },
    };
    const qrBtn = makeFakeButton({ text: 'Ask', title: 'Ask NPC' });
    const choiceBtn = makeFakeButton({ text: 'Accept quest' });

    let stopVisible = true;
    let lastMesHydrated = true;

    const lastMesEl = {
        get dataset() {
            return lastMesHydrated ? {} : { stDehydrated: 'true' };
        },
        getAttribute: (a) => (!lastMesHydrated && a === 'data-st-dehydrated' ? 'true' : null),
        querySelector(sel) {
            if (sel === '.mes_edit') return { click: () => { editBtnClicks += 1; } };
            if (sel === '.edit_textarea') return editTextarea;
            if (sel === '.mes_edit_done') return { click: () => { editDoneClicks += 1; } };
            if (sel === '.mes_text') return { innerHTML: '<p>Hi</p>', querySelectorAll: () => [choiceBtn] };
            return null;
        },
    };

    const doc = {
        visibilityState: 'visible',
        querySelector(sel) {
            if (sel === '#mes_stop') return stopVisible ? { hidden: false, style: { display: '' }, click: () => { stopClicks += 1; } } : null;
            if (sel === '#option_regenerate') return { hidden: false, style: { display: '' }, click: () => { regenClicks += 1; } };
            if (sel === '#chat > .mes[mesid="24"]') return lastMesEl;
            return null;
        },
        querySelectorAll(sel) {
            if (sel.includes('#qr--bar')) return [qrBtn];
            if (sel === '#chat > .mes') return [lastMesEl];
            return [];
        },
    };

    const chat = [];
    for (let i = 0; i < 25; i++) {
        chat.push({ name: i % 2 === 0 ? 'Alice' : 'User', is_user: i % 2 === 1, is_system: false, mes: `Msg ${i}`, swipe_id: 0, swipes: [`Msg ${i}`] });
    }
    const ctx = makeFakeContext({ chat });

    const host = createCompanionHost({
        win: {},
        doc,
        fetchFn,
        EventSourceCtor: MockEventSource,
        getContextFn: () => ctx,
        heartbeatMs: 60_000,
    });

    await host.start();
    const es = MockEventSource.instances[0];
    es.emit('clients', { count: 1 });
    await flushMicrotasks(12);

    const dispatchCmd = async (reqId, type, payload = {}) => {
        es.emit('cmd', { reqId, clientId: 'cli-1', type, payload });
        await flushMicrotasks(12);
        return fetchCalls.find((c) => c.body?.kind === 'cmd_ack' && c.body?.reqId === reqId)?.body;
    };

    assert.equal((await dispatchCmd('r1', 'ping')).ok, true);
    assert.equal((await dispatchCmd('r2', 'send', { text: 'Hello PC' })).ok, true);
    assert.deepEqual(ctx._calls.send, ['Hello PC']);

    assert.equal((await dispatchCmd('r3', 'stop')).ok, true);
    assert.equal(stopClicks, 1);
    stopVisible = false;
    assert.equal((await dispatchCmd('r3b', 'stop')).ok, true);
    assert.equal(ctx._calls.stopGeneration, 1);

    assert.equal((await dispatchCmd('r4', 'swipe', { dir: 'left' })).ok, true);
    assert.equal((await dispatchCmd('r5', 'swipe', { direction: 'right' })).ok, true);
    assert.equal(ctx._calls.swipeLeft, 1);
    assert.equal(ctx._calls.swipeRight, 1);

    assert.equal((await dispatchCmd('r6', 'regenerate')).ok, true);
    assert.equal(regenClicks, 1);

    // edit_last via native DOM
    assert.equal((await dispatchCmd('r7', 'edit_last', { id: 24, text: 'Edited DOM' })).ok, true);
    assert.equal(editBtnClicks, 1);
    assert.equal(editTextarea.value, 'Edited DOM');
    assert.equal(editInputEvents, 1);
    assert.equal(editDoneClicks, 1);

    // edit_last fallback when off-DOM/dehydrated (also clears msg.extra.display_text)
    lastMesHydrated = false;
    ctx.chat[24].extra = { display_text: 'Stale formatted override' };
    let editedEvents = 0;
    ctx.eventSource.on(ctx.eventTypes.MESSAGE_EDITED, () => { editedEvents += 1; });
    assert.equal((await dispatchCmd('r7b', 'edit_last', { id: 24, text: 'Edited Fallback' })).ok, true);
    assert.equal(ctx.chat[24].mes, 'Edited Fallback');
    assert.equal(ctx.chat[24].extra.display_text, undefined);
    assert.equal(ctx.chat[24].swipes[0], 'Edited Fallback');
    assert.equal(ctx._calls.saveChat, 1);
    assert.ok(editedEvents >= 1);

    // Reject stale/non-latest delete_last without calling deleteMessage
    const staleDelAck = await dispatchCmd('r8_stale', 'delete_last', { id: 23 });
    assert.equal(staleDelAck.ok, false);
    assert.equal(ctx._calls.deleteMessage.length, 0);

    // delete_last MUST call deleteMessage(targetId, undefined, false, true)
    assert.equal((await dispatchCmd('r8', 'delete_last', { id: 24 })).ok, true);
    assert.deepEqual(ctx._calls.deleteMessage, [[24, undefined, false, true]]);
    assert.equal(ctx._calls.deleteLastMessage, 0);

    // qr_click & choice_click
    assert.equal((await dispatchCmd('r9', 'qr_click', { idx: 0, label: 'Ask' })).ok, true);
    assert.equal(qrBtn.getClicks(), 1);
    assert.equal((await dispatchCmd('r10', 'choice_click', { idx: 0, label: 'Accept quest' })).ok, true);
    assert.equal(choiceBtn.getClicks(), 1);

    // load_older -> page_resp
    assert.equal((await dispatchCmd('r11', 'load_older', { beforeId: 5 })).ok, true);
    const pageResp = fetchCalls.find((c) => c.body?.kind === 'page_resp' && c.body?.reqId === 'r11')?.body;
    assert.ok(pageResp);
    assert.equal(pageResp.clientId, 'cli-1');
    assert.equal(pageResp.messages.length, 5);
    assert.equal(pageResp.hasOlder, false);
    assert.equal(pageResp.oldestId, 0);

    // list_chars -> chars_resp + switch_char
    assert.equal((await dispatchCmd('r12', 'list_chars')).ok, true);
    const charsResp = fetchCalls.find((c) => c.body?.kind === 'chars_resp' && c.body?.reqId === 'r12')?.body;
    assert.ok(charsResp);
    assert.equal(charsResp.items.length, 2);
    assert.ok(charsResp.items[0].avatar.includes('/api/plugins/st-lagfix-server/img-proxy?src=%2Fcharacters%2Falice.png&w=128'));
    assert.equal(charsResp.items[1].avatar, '/characters/bob.gif', 'Animated gif avatar skips proxy');
    assert.equal((await dispatchCmd('r13', 'switch_char', { charId: 1 })).ok, true);
    assert.deepEqual(ctx._calls.selectCharacterById, [[1, { switchMenu: false }]]);

    // list_chats -> chats_resp + switch_chat
    assert.equal((await dispatchCmd('r14', 'list_chats')).ok, true);
    const chatsResp = fetchCalls.find((c) => c.body?.kind === 'chats_resp' && c.body?.reqId === 'r14')?.body;
    assert.ok(chatsResp);
    assert.deepEqual(chatsResp.items, [{ fileName: 'Alice - 2026-01-01.jsonl', mesCount: 42, lastMes: 'Latest line' }]);
    assert.equal((await dispatchCmd('r15', 'switch_chat', { fileName: 'Alice - 2026-01-01.jsonl' })).ok, true);
    assert.deepEqual(ctx._calls.openCharacterChat, ['Alice - 2026-01-01.jsonl']);

    // Reject send while generating (both is_send_press and ctx.isGenerating()) & reject swipe when isAllowed() === false
    ctx.is_send_press = true;
    const busyAck = await dispatchCmd('r16', 'send', { text: 'Blocked' });
    assert.equal(busyAck.ok, false);
    assert.ok(busyAck.error);
    ctx.is_send_press = false;

    ctx.isGenerating = () => true;
    const busyFnAck = await dispatchCmd('r16b', 'send', { text: 'Blocked by fn' });
    assert.equal(busyFnAck.ok, false);
    delete ctx.isGenerating;

    ctx.swipe.isAllowed = () => false;
    const swipeDenied = await dispatchCmd('r17', 'swipe', { dir: 'left' });
    assert.equal(swipeDenied.ok, false);
    ctx.swipe.isAllowed = () => true;

    host.destroy();
});

test('V15.0-HOST-10: CSRF fallback GET /csrf-token + 403 retry, and >8MB base64 skips upload with fallback badge', async () => {
    const { createCompanionHost } = await import('../extensions/ST-SpeedBoost/companion-host.js');
    MockEventSource.instances = [];

    let csrfFetchCount = 0;
    let registerAttempts = 0;
    let mediaUploads = 0;
    const fetchCalls = [];
    const fetchFn = async (url, init) => {
        fetchCalls.push({ url, init, body: init?.body ? JSON.parse(init.body) : null });
        if (url === '/csrf-token') {
            csrfFetchCount += 1;
            return { ok: true, status: 200, json: async () => ({ token: `fresh-csrf-${csrfFetchCount}` }) };
        }
        if (url === '/api/plugins/st-lagfix-server/lite-host-register') {
            registerAttempts += 1;
            if (registerAttempts === 1) {
                return { ok: false, status: 403, json: async () => ({ ok: false, error: 'EBADCSRFTOKEN' }) };
            }
            return { ok: true, status: 200, json: async () => ({ ok: true, hostId: 'h5', pairToken: 'p5', pin: '555555', pinRequired: false, expiresAt: 9_999_999, epoch: 1, clientCount: 0 }) };
        }
        if (url === '/api/plugins/st-lagfix-server/lite-host-media') {
            mediaUploads += 1;
            return { ok: true, status: 200, json: async () => ({ ok: true, url: '/api/plugins/st-lagfix-server/lite-media?h=0000' }) };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };

    const hugeOver8Mb = 'data:image/png;base64,' + 'A'.repeat(11_200_000);
    const ctx = makeFakeContext({
        getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
        chat: [{ name: 'Alice', is_user: false, is_system: false, mes: `<img src="${hugeOver8Mb}">`, swipe_id: 0, swipes: [] }],
    });

    const host = createCompanionHost({
        win: {},
        doc: { visibilityState: 'visible', querySelector: () => null, querySelectorAll: () => [] },
        fetchFn,
        EventSourceCtor: MockEventSource,
        getContextFn: () => ctx,
        heartbeatMs: 60_000,
    });

    const st = await host.start();
    assert.equal(st.state, 'standby');
    assert.equal(registerAttempts, 2, 'Must retry POST once after refreshing CSRF token on 403');
    assert.equal(csrfFetchCount, 2);

    const es = MockEventSource.instances[0];
    es.emit('clients', { count: 1 });
    await flushMicrotasks();

    assert.equal(mediaUploads, 0, '>8MB base64 image must skip upload completely');
    const snap = fetchCalls.find((c) => c.body?.kind === 'snapshot')?.body;
    assert.ok(snap);
    assert.ok(snap.messages[0].html.includes('[Ảnh nhúng lớn — xem trên PC]'));

    host.destroy();
});

test('V15.0-HOST-11: Stale ctx CSRF 403 retry, concurrent start coalescing, force Web Lock takeover, same-size base64 cache hash & heartbeat 401 stop', async () => {
    const { createCompanionHost } = await import('../extensions/ST-SpeedBoost/companion-host.js');
    MockEventSource.instances = [];

    // 1. Stale ctx.getRequestHeaders() CSRF token on 403 retry + same-size middle-byte different PNG upload cache
    const midA = 'data:image/png;base64,' + 'A'.repeat(18_000) + 'BBBBBBBB' + 'A'.repeat(18_000);
    const midB = 'data:image/png;base64,' + 'A'.repeat(18_000) + 'CCCCCCCC' + 'A'.repeat(18_000);
    assert.equal(midA.length, midB.length);

    let csrfCalls = 0;
    let regCalls = 0;
    let uploadCalls = 0;
    let now = 1_000_000;
    let heartbeat401 = false;
    const registerHeadersSent = [];
    const uploadedUrls = [];

    const ctx1 = makeFakeContext({
        getRequestHeaders: () => ({ 'Content-Type': 'application/json', 'x-csrf-token': 'stale-ctx-token' }),
        chat: [
            { name: 'Alice', is_user: false, is_system: false, mes: `<img src="${midA}"><img src="${midB}">`, swipe_id: 0, swipes: [] },
        ],
    });

    const host1 = createCompanionHost({
        win: {},
        doc: { visibilityState: 'visible', querySelector: () => null, querySelectorAll: () => [] },
        fetchFn: async (url, init) => {
            const body = init?.body ? JSON.parse(init.body) : null;
            if (url === '/csrf-token') {
                csrfCalls += 1;
                return { ok: true, status: 200, json: async () => ({ token: `fresh-tok-${csrfCalls}` }) };
            }
            if (url === '/api/plugins/st-lagfix-server/lite-host-register') {
                regCalls += 1;
                registerHeadersSent.push({ ...init.headers });
                if (regCalls === 1) {
                    return { ok: false, status: 403, json: async () => ({ ok: false, error: 'EBADCSRFTOKEN' }) };
                }
                return { ok: true, status: 200, json: async () => ({ ok: true, hostId: 'h11', pairToken: 'p11', pin: '111111', pinRequired: false, expiresAt: now + 300_000, epoch: 1, clientCount: 0 }) };
            }
            if (url === '/api/plugins/st-lagfix-server/lite-host-media') {
                uploadCalls += 1;
                const u = `/api/plugins/st-lagfix-server/lite-media?h=u${uploadCalls}`;
                uploadedUrls.push(u);
                return { ok: true, status: 200, json: async () => ({ ok: true, url: u }) };
            }
            if (url === '/api/plugins/st-lagfix-server/lite-host-state' && body?.kind === 'heartbeat' && heartbeat401) {
                return { ok: false, status: 401, json: async () => ({ ok: false, error: 'Unauthorized' }) };
            }
            return { ok: true, status: 200, json: async () => ({ ok: true }) };
        },
        EventSourceCtor: MockEventSource,
        getContextFn: () => ctx1,
        nowFn: () => now,
        heartbeatMs: 25,
    });

    // Concurrent start() coalescing: only 1 initial attempt (plus its single 403 retry = 2 total)
    const [stA, stB] = await Promise.all([host1.start(), host1.start()]);
    assert.equal(stA.state, 'standby');
    assert.equal(stB.state, 'standby');
    assert.equal(regCalls, 2);
    assert.equal(registerHeadersSent[0]['x-csrf-token'], 'stale-ctx-token');
    assert.equal(registerHeadersSent[1]['X-CSRF-Token'], 'fresh-tok-1');
    assert.equal(registerHeadersSent[1]['x-csrf-token'], undefined);

    const es1 = MockEventSource.instances[0];
    es1.emit('clients', { count: 1 });
    await flushMicrotasks();
    assert.equal(uploadCalls, 2, 'Same-size PNGs with different middle bytes must not collide in cache');
    assert.equal(uploadedUrls.length, 2);

    // Heartbeat receiving 401 must cleanly stop host with error state
    heartbeat401 = true;
    now += 100;
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(host1.isRunning(), false);
    assert.equal(host1.getStatus().state, 'error');
    assert.equal(host1.getStatus().connected, false);
    host1.destroy();

    // 2. start({ force: true }) Web Lock takeover (both steal-unsupported fallback & steal-supported)
    MockEventSource.instances = [];
    let otherHeld = true;
    let lockHolders = 0;
    const lockOptsSeen = [];
    const stealFallbackWin = {
        navigator: {
            locks: {
                async request(_name, opts, cb) {
                    lockOptsSeen.push(opts);
                    if (opts?.steal) {
                        throw new Error('steal unsupported');
                    }
                    if (otherHeld && opts?.ifAvailable) {
                        return cb(null);
                    }
                    lockHolders += 1;
                    const res = cb({ name: 'st_lagfix_companion_host' });
                    if (res && typeof res.then === 'function') {
                        res.then(() => { lockHolders -= 1; return undefined; });
                    }
                    return res;
                },
            },
        },
    };
    const host2 = createCompanionHost({
        win: stealFallbackWin,
        doc: { visibilityState: 'visible', querySelector: () => null, querySelectorAll: () => [] },
        fetchFn: async (url) => {
            if (url === '/api/plugins/st-lagfix-server/lite-host-register') {
                // Simulate previous host releasing lock upon host_replaced during register
                otherHeld = false;
                return { ok: true, status: 200, json: async () => ({ ok: true, hostId: 'h12', pairToken: 'p12', pin: '121212', pinRequired: false, expiresAt: 9_999_999, epoch: 1, clientCount: 0 }) };
            }
            return { ok: true, status: 200, json: async () => ({ ok: true }) };
        },
        EventSourceCtor: MockEventSource,
        getContextFn: () => makeFakeContext(),
        heartbeatMs: 60_000,
    });
    const forcedSt = await host2.start({ force: true });
    assert.equal(forcedSt.state, 'standby');
    assert.equal(lockOptsSeen[0].steal, true);
    assert.equal(lockOptsSeen[1].ifAvailable, true);
    assert.equal(lockHolders, 1, 'Forced host must acquire the singleton lock after register fallback');
    host2.stop();
    await flushMicrotasks();
    assert.equal(lockHolders, 0, 'stop() must release the acquired lock');
});

test('V15.0-HOST-8: host_replaced stops without reconnect, pair_burned updates/rotates, rotatePairing/revokeAll & idle heartbeat', async () => {
    const { createCompanionHost } = await import('../extensions/ST-SpeedBoost/companion-host.js');
    MockEventSource.instances = [];

    let now = 5_000_000;
    const fetchCalls = [];
    const fetchFn = async (url, init) => {
        const body = init?.body ? JSON.parse(init.body) : null;
        fetchCalls.push({ url, init, body });
        if (url === '/api/plugins/st-lagfix-server/lite-host-register') {
            return { ok: true, status: 200, json: async () => ({ ok: true, hostId: 'h4', pairToken: 'tok-1', pin: '111111', pinRequired: false, expiresAt: now + 300_000, epoch: 1, clientCount: 0 }) };
        }
        if (url === '/api/plugins/st-lagfix-server/lite-host-rotate') {
            return { ok: true, status: 200, json: async () => ({ ok: true, pairToken: 'tok-rot', pin: '654321', pinRequired: true, expiresAt: now + 300_000 }) };
        }
        if (url === '/api/plugins/st-lagfix-server/lite-host-revoke') {
            return { ok: true, status: 200, json: async () => ({ ok: true, epoch: 2, pairToken: 'tok-rev', pin: '999999', pinRequired: true, expiresAt: now + 300_000 }) };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };

    const ctx = makeFakeContext();
    const host = createCompanionHost({
        win: {},
        doc: { visibilityState: 'visible', querySelector: () => null, querySelectorAll: () => [] },
        fetchFn,
        EventSourceCtor: MockEventSource,
        getContextFn: () => ctx,
        nowFn: () => now,
        heartbeatMs: 25,
    });

    await host.start();
    const es = MockEventSource.instances[0];

    // pair_burned with inline credentials updates status immediately
    const seenTokens = [];
    host.subscribeStatus((st) => {
        if (st.pairToken) seenTokens.push(st.pairToken);
    });
    es.emit('pair_burned', { pairToken: 'tok-inline', pin: '777777', expiresAt: now + 200_000 });
    assert.equal(host.getStatus().pairToken, 'tok-inline');
    assert.equal(host.getStatus().pin, '777777');

    // pair_burned without credentials (relay pin_attempts_exceeded) auto-rotates
    es.emit('pair_burned', { reason: 'pin_attempts_exceeded' });
    await flushMicrotasks();
    assert.equal(host.getStatus().pairToken, 'tok-rot');
    assert.equal(host.getStatus().pin, '654321');

    // revokeAll updates epoch & pairToken
    await host.revokeAll();
    assert.equal(host.getStatus().epoch, 2);
    assert.equal(host.getStatus().pairToken, 'tok-rev');

    // Idle heartbeat fires once clock advances past idle window
    now += 25_000;
    await new Promise((r) => setTimeout(r, 45));
    const hbs = fetchCalls.filter((c) => c.url === '/api/plugins/st-lagfix-server/lite-host-state' && c.body?.kind === 'heartbeat');
    assert.ok(hbs.length >= 1, 'Heartbeat must keep host liveness fresh when idle');

    // host_replaced cleanly stops host and never opens a second EventSource
    es.emit('host_replaced', { reason: 'superseded' });
    assert.equal(host.getStatus().state, 'replaced');
    assert.equal(host.isRunning(), false);
    assert.equal(es.closed, true);
    assert.equal(MockEventSource.instances.length, 1, 'Must never reconnect after host_replaced');
    assert.ok(seenTokens.includes('tok-inline'));
});

test('V15.0-HOST-9: End-to-end integration with real st-companion-relay.mjs verifies exact wire contract', async () => {
    const { createCompanionRelay } = await import('../templates/st-companion-relay.mjs');
    const { createCompanionHost } = await import('../extensions/ST-SpeedBoost/companion-host.js');

    const getRoutes = new Map();
    const postRoutes = new Map();
    const router = {
        get: (p, h) => getRoutes.set(p, h),
        post: (p, h) => postRoutes.set(p, h),
    };
    const relay = createCompanionRelay({ version: '15.0.0' });
    relay.mount(router);

    let hostCookie = '';
    /** @type {any} */
    let hostEsInstance = null;

    const invokeRelayPost = async (subpath, bodyObj, cookieStr, remoteAddress = '127.0.0.1') => {
        const handler = postRoutes.get(subpath);
        const req = /** @type {any} */ (new EventEmitter());
        req.method = 'POST';
        req.headers = cookieStr ? { cookie: cookieStr } : {};
        req.body = bodyObj;
        req.ip = remoteAddress;
        req.socket = { remoteAddress, localPort: 8000, setTimeout() {}, setNoDelay() {}, setKeepAlive() {} };
        const res = /** @type {any} */ (new EventEmitter());
        res.statusCode = 200;
        res._headers = new Map();
        res.setHeader = (k, v) => res._headers.set(String(k).toLowerCase(), v);
        res.getHeader = (k) => res._headers.get(String(k).toLowerCase());
        res.status = (c) => { res.statusCode = c; return res; };
        res.json = (obj) => { res.jsonBody = obj; res.writableEnded = true; return res; };
        await handler(req, res);
        return res;
    };

    class RelayHostEventSource {
        constructor(url) {
            this.url = url;
            this.readyState = 1;
            this._listeners = new Map();
            hostEsInstance = this;
            const req = /** @type {any} */ (new EventEmitter());
            req.headers = { cookie: hostCookie };
            req.ip = '127.0.0.1';
            req.socket = { remoteAddress: '127.0.0.1', localPort: 8000, setTimeout() {}, setNoDelay() {}, setKeepAlive() {} };
            const res = /** @type {any} */ (new EventEmitter());
            res.writableEnded = false;
            res.destroyed = false;
            res.setHeader = () => {};
            res.flushHeaders = () => {};
            res.write = (chunk) => {
                parseSseChunk(chunk, (ev, data) => {
                    const set = this._listeners.get(ev);
                    if (set) for (const fn of Array.from(set)) fn({ type: ev, data });
                });
                return true;
            };
            res.end = () => { res.writableEnded = true; };
            this._req = req;
            this._res = res;
            queueMicrotask(() => {
                getRoutes.get('/lite-host-events')(req, res);
            });
        }
        addEventListener(type, fn) {
            if (!this._listeners.has(type)) this._listeners.set(type, new Set());
            this._listeners.get(type).add(fn);
        }
        close() {
            this.readyState = 2;
            this._req.emit('close');
        }
    }

    const fetchFn = async (url, init) => {
        const subpath = url.replace('/api/plugins/st-lagfix-server', '');
        const body = init?.body ? JSON.parse(init.body) : {};
        const res = await invokeRelayPost(subpath, body, hostCookie, '127.0.0.1');
        const setCookie = res.getHeader('set-cookie');
        if (typeof setCookie === 'string' && setCookie.startsWith('st_lf_host=')) {
            hostCookie = setCookie.split(';')[0];
        }
        return { ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, json: async () => res.jsonBody };
    };

    const ctx = makeFakeContext();
    const host = createCompanionHost({
        win: {},
        doc: { visibilityState: 'visible', querySelector: () => null, querySelectorAll: () => [] },
        fetchFn,
        EventSourceCtor: RelayHostEventSource,
        getContextFn: () => ctx,
        heartbeatMs: 60_000,
    });

    try {
        const st = await host.start();
        await flushMicrotasks(8);
        assert.ok(hostEsInstance);
        assert.ok(st.pairToken);

        // Mobile client pairs via real relay
        const pairRes = await invokeRelayPost('/lite-pair', { pairToken: st.pairToken }, '', '192.168.1.44');
        assert.equal(pairRes.statusCode, 200);
        const clientCookie = String(pairRes.getHeader('set-cookie')).split(';')[0];

        // Mobile client opens /lite-stream
        const clientEvents = [];
        const cReq = /** @type {any} */ (new EventEmitter());
        cReq.headers = { cookie: clientCookie };
        cReq.ip = '192.168.1.44';
        cReq.socket = { remoteAddress: '192.168.1.44', localPort: 8000, setTimeout() {}, setNoDelay() {}, setKeepAlive() {} };
        const cRes = /** @type {any} */ (new EventEmitter());
        cRes.writableEnded = false;
        cRes.destroyed = false;
        cRes.writableLength = 0;
        cRes.setHeader = () => {};
        cRes.flushHeaders = () => {};
        cRes.write = (chunk) => {
            parseSseChunk(chunk, (ev, data) => {
                clientEvents.push({ ev, data: JSON.parse(data) });
            });
            return true;
        };
        cRes.end = () => { cRes.writableEnded = true; };

        getRoutes.get('/lite-stream')(cReq, cRes);
        await flushMicrotasks(16);

        const snapEv = clientEvents.find((e) => e.ev === 'snapshot');
        assert.ok(snapEv, 'Mobile client must receive snapshot over real relay');
        assert.equal(snapEv.data.chatId, 'chat-demo-1');
        assert.equal(snapEv.data.charName, 'Alice');
        assert.equal(snapEv.data.messages.length, 2);

        // Mobile sends command via real /lite-cmd -> relay -> Host SSE -> ctx.chatInput.send -> cmd_ack back to mobile
        const cmdRes = await invokeRelayPost('/lite-cmd', { reqId: 'e2e_1', type: 'send', payload: { text: 'From phone!' } }, clientCookie, '192.168.1.44');
        assert.equal(cmdRes.statusCode, 202);
        await flushMicrotasks(16);

        assert.deepEqual(ctx._calls.send, ['From phone!']);
        const ackEv = clientEvents.find((e) => e.ev === 'cmd_ack' && e.data.reqId === 'e2e_1');
        assert.ok(ackEv, 'Mobile client must receive cmd_ack over real relay');
        assert.equal(ackEv.data.ok, true);
    } finally {
        host.destroy();
        relay.dispose();
    }
});

test('V15.0-HOST-12: edit_last fallback updates hydrated DOM .mes_text so next snapshot never serves stale pre-edit HTML', async () => {
    const { createCompanionHost } = await import('../extensions/ST-SpeedBoost/companion-host.js');
    MockEventSource.instances = [];
    const ctx = makeFakeContext();
    const mesTextEl = { innerHTML: '<p>Old DOM content</p>' };
    const doc = {
        visibilityState: 'visible',
        querySelector(sel) {
            if (sel === '#chat > .mes[mesid="1"]') {
                return {
                    dataset: {},
                    getAttribute: () => null,
                    querySelector(sub) {
                        if (sub === '.mes_text') return mesTextEl;
                        return null;
                    },
                };
            }
            return null;
        },
        querySelectorAll: () => [],
    };

    const postedStates = [];
    const fetchFn = async (url, init) => {
        const body = init?.body ? JSON.parse(init.body) : {};
        if (url === '/api/plugins/st-lagfix-server/lite-host-register') {
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    ok: true,
                    hostId: 'h-edit',
                    pairToken: 'tok-edit',
                    pin: '112233',
                    pinRequired: false,
                    expiresAt: 2_000_000,
                    epoch: 1,
                    clientCount: 0,
                }),
            };
        }
        if (url === '/api/plugins/st-lagfix-server/lite-host-state') {
            postedStates.push(body);
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };

    const host = createCompanionHost({
        win: {},
        doc,
        fetchFn,
        EventSourceCtor: MockEventSource,
        getContextFn: () => ctx,
        heartbeatMs: 60_000,
    });

    try {
        await host.start();
        const es = MockEventSource.instances[0];
        es.emit('clients', { count: 1 });
        await flushMicrotasks(8);
        postedStates.length = 0;

        es.emit('cmd', { reqId: 'edit_fallback_1', clientId: 'c1', type: 'edit_last', payload: { id: 1, text: 'Freshly edited text' } });
        await flushMicrotasks(12);

        const snap = postedStates.find((s) => s.kind === 'snapshot');
        assert.ok(snap, 'Snapshot must flush after edit_last fallback');
        const lastMsg = snap.messages[snap.messages.length - 1];
        assert.ok(lastMsg.html.includes('Freshly edited text'), `Snapshot must contain edited text, got: ${lastMsg.html}`);
        assert.ok(mesTextEl.innerHTML.includes('Freshly edited text'), 'Hydrated DOM .mes_text must stay synchronized');
    } finally {
        host.destroy();
    }
});

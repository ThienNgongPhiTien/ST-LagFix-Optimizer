// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ST_GLOBAL_KEYS } from '../modules/shared-constants.mjs';
import * as streamRenderer from '../templates/st-v8-stream-renderer.js';
import { installObserverCoalescer } from '../extensions/ST-SpeedBoost/observer-coalescer.js';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'area', 'base', 'col', 'embed', 'param', 'source', 'track', 'wbr']);

function escapeHtml(s) {
    return String(s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function escapeAttr(s) {
    return escapeHtml(s).replace(/"/g, '&quot;');
}

function formatParagraph(t) {
    return `<p>${escapeHtml(t)}</p>`;
}

function dataAttrToCamel(attrName) {
    return attrName
        .slice(5)
        .replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
}

function parseAttrs(raw) {
    const attrs = new Map();
    const re = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let m;
    while ((m = re.exec(raw)) !== null) {
        attrs.set(m[1].toLowerCase(), m[2] ?? m[3] ?? m[4] ?? '');
    }
    return attrs;
}

function parseHtmlInto(parent, html, doc) {
    const stack = [parent];
    const tokenRe = /<!--[\s\S]*?-->|<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)(\s[^<>]*?)?\s*(\/?)>|([^<]+)/g;
    let m;
    while ((m = tokenRe.exec(html)) !== null) {
        const cur = stack[stack.length - 1];
        if (m[0].startsWith('<!--')) continue;
        if (m[1]) {
            const closeName = m[1].toLowerCase();
            for (let i = stack.length - 1; i >= 1; i--) {
                if (stack[i].tagName.toLowerCase() === closeName) {
                    stack.length = i;
                    break;
                }
            }
        } else if (m[2]) {
            const tag = m[2].toLowerCase();
            const el = doc.createElement(tag);
            if (m[3]) {
                for (const [k, v] of parseAttrs(m[3])) el.setAttribute(k, v);
            }
            cur.appendChild(el);
            if (!m[4] && !VOID_TAGS.has(tag)) stack.push(el);
        } else if (m[5]) {
            const decoded = m[5]
                .replace(/&lt;/g, '<')
                .replace(/&gt;/g, '>')
                .replace(/&quot;/g, '"')
                .replace(/&amp;/g, '&');
            cur.appendChild(doc.createTextNode(decoded));
        }
    }
}

function matchesSimpleSelector(el, rawSelector) {
    if (!el || el.nodeType !== 1) return false;
    const sel = rawSelector.trim();
    if (!sel) return false;
    if (sel.startsWith('.')) {
        return el.classList.contains(sel.slice(1));
    }
    const attrMatch = sel.match(/^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/);
    if (attrMatch) {
        const attrKey = attrMatch[1].toLowerCase();
        if (!el.attributes.has(attrKey)) return false;
        return attrMatch[2] === undefined ? true : el.attributes.get(attrKey) === attrMatch[2];
    }
    return el.tagName.toLowerCase() === sel.toLowerCase();
}

function matchesSelectorList(el, selectorList) {
    const parts = String(selectorList).split(',');
    for (const part of parts) {
        if (matchesSimpleSelector(el, part)) return true;
    }
    return false;
}

class MockNode {
    constructor(nodeType, ownerDocument) {
        this.nodeType = nodeType;
        this.ownerDocument = ownerDocument;
        this.parentNode = null;
        /** @type {any[]} */
        this.childNodes = [];
    }
    appendChild(child) {
        if (!child) return child;
        if (child.parentNode) {
            const idx = child.parentNode.childNodes.indexOf(child);
            if (idx !== -1) child.parentNode.childNodes.splice(idx, 1);
        }
        child.parentNode = this;
        this.childNodes.push(child);
        return child;
    }
    insertBefore(newChild, refChild) {
        if (!refChild) return this.appendChild(newChild);
        const idx = this.childNodes.indexOf(refChild);
        if (idx === -1) return this.appendChild(newChild);
        if (newChild.parentNode) {
            const oldIdx = newChild.parentNode.childNodes.indexOf(newChild);
            if (oldIdx !== -1) newChild.parentNode.childNodes.splice(oldIdx, 1);
        }
        newChild.parentNode = this;
        this.childNodes.splice(idx, 0, newChild);
        return newChild;
    }
    replaceChildren(...nodes) {
        for (const old of this.childNodes) old.parentNode = null;
        this.childNodes.length = 0;
        for (const n of nodes) this.appendChild(n);
    }
    get textContent() {
        return this.childNodes.map((c) => c.textContent).join('');
    }
    set textContent(val) {
        for (const old of this.childNodes) old.parentNode = null;
        this.childNodes.length = 0;
        if (val !== undefined && val !== null && String(val).length > 0) {
            const t = this.ownerDocument.createTextNode(String(val));
            t.parentNode = this;
            this.childNodes.push(t);
        }
    }
}

class MockText extends MockNode {
    constructor(data, doc) {
        super(3, doc);
        this.nodeName = '#text';
        this.data = String(data);
        this.appendCalls = 0;
    }
    appendData(delta) {
        this.appendCalls++;
        this.data += String(delta);
    }
    get textContent() {
        return this.data;
    }
    toHtml() {
        return escapeHtml(this.data);
    }
}

class MockElement extends MockNode {
    constructor(tagName, doc) {
        super(1, doc);
        this.tagName = String(tagName).toUpperCase();
        this.nodeName = this.tagName;
        /** @type {Map<string, string>} */
        this.attributes = new Map();
        /** @type {Record<string, string>} */
        this.dataset = {};
        this._className = '';
        this.innerHtmlSetCount = 0;
        this.classList = {
            contains: (token) => this._className.trim().split(/\s+/).filter(Boolean).includes(token),
            add: (...tokens) => {
                const set = new Set(this._className.trim().split(/\s+/).filter(Boolean));
                for (const t of tokens) if (t) set.add(t);
                this.className = [...set].join(' ');
            },
            remove: (...tokens) => {
                const set = new Set(this._className.trim().split(/\s+/).filter(Boolean));
                for (const t of tokens) set.delete(t);
                this.className = [...set].join(' ');
            },
        };
    }
    get children() {
        return this.childNodes.filter((n) => n.nodeType === 1);
    }
    get className() {
        return this._className;
    }
    set className(val) {
        this._className = String(val ?? '');
        if (this._className) this.attributes.set('class', this._className);
        else this.attributes.delete('class');
    }
    setAttribute(k, v) {
        const key = String(k).toLowerCase();
        const val = String(v);
        this.attributes.set(key, val);
        if (key === 'class') this._className = val;
        if (key.startsWith('data-')) this.dataset[dataAttrToCamel(key)] = val;
    }
    getAttribute(k) {
        return this.attributes.get(String(k).toLowerCase()) ?? null;
    }
    removeAttribute(k) {
        const key = String(k).toLowerCase();
        this.attributes.delete(key);
        if (key === 'class') this._className = '';
        if (key.startsWith('data-')) delete this.dataset[dataAttrToCamel(key)];
    }
    querySelector(sel) {
        for (const c of this.childNodes) {
            if (c.nodeType !== 1) continue;
            if (matchesSelectorList(c, sel)) return c;
            const nested = c.querySelector(sel);
            if (nested) return nested;
        }
        return null;
    }
    closest(sel) {
        let cur = this;
        while (cur && cur.nodeType === 1) {
            if (matchesSelectorList(cur, sel)) return cur;
            cur = cur.parentNode;
        }
        return null;
    }
    get innerHTML() {
        return this.childNodes.map((c) => c.toHtml()).join('');
    }
    set innerHTML(html) {
        this.innerHtmlSetCount++;
        for (const old of this.childNodes) old.parentNode = null;
        this.childNodes.length = 0;
        if (html) parseHtmlInto(this, String(html), this.ownerDocument);
    }
    toHtml() {
        const tag = this.tagName.toLowerCase();
        const sortedAttrs = [...this.attributes.entries()].toSorted((a, b) => a[0].localeCompare(b[0]));
        const attrStr = sortedAttrs.map(([k, v]) => ` ${k}="${escapeAttr(v)}"`).join('');
        if (VOID_TAGS.has(tag)) return `<${tag}${attrStr}>`;
        return `<${tag}${attrStr}>${this.innerHTML}</${tag}>`;
    }
}

function createMockDoc() {
    const head = {
        /** @type {any[]} */
        children: [],
        appendChild(el) {
            if (el.id) doc._styles.set(el.id, el);
            this.children.push(el);
        },
    };
    const doc = {
        head,
        _styles: new Map(),
        getElementById(id) { return this._styles.get(id) ?? null; },
        createElement(tag) { return new MockElement(tag, doc); },
        createTextNode(data) { return new MockText(data, doc); },
    };
    return doc;
}

function createMessageDom(doc) {
    const mes = doc.createElement('div');
    mes.className = 'mes';
    const mesText = doc.createElement('div');
    mesText.className = 'mes_text';
    mes.appendChild(mesText);
    return { mes, mesText };
}

function withMockRaf(fn) {
    const origRaf = globalThis.requestAnimationFrame;
    const origCancelRaf = globalThis.cancelAnimationFrame;
    let nextId = 1;
    let rendererRafCount = 0;
    /** @type {Array<{ id: number, source: 'renderer' | 'external', cb: () => void }>} */
    let queue = [];

    globalThis.requestAnimationFrame = (cb) => {
        const id = nextId++;
        rendererRafCount++;
        queue.push({ id, source: 'renderer', cb: /** @type {() => void} */ (cb) });
        return id;
    };
    globalThis.cancelAnimationFrame = (id) => {
        queue = queue.filter((item) => item.id !== id);
    };

    const scheduleExternalRaf = (cb) => {
        const id = nextId++;
        queue.push({ id, source: 'external', cb });
        return id;
    };

    const runAnimationFrame = () => {
        const batch = queue;
        queue = [];
        for (const item of batch) item.cb();
        return batch.length;
    };

    try {
        return fn({
            get rendererRafCount() { return rendererRafCount; },
            get pendingCount() { return queue.length; },
            scheduleExternalRaf,
            runAnimationFrame,
        });
    } finally {
        globalThis.requestAnimationFrame = origRaf;
        globalThis.cancelAnimationFrame = origCancelRaf;
    }
}

function createFakeObserverEnv() {
    /** @type {Map<string, Array<{ fn: (ev: any) => void, opts?: any }>>} */
    const docListeners = new Map();
    const doc = {
        nodeType: 9,
        documentElement: { nodeType: 1, tagName: 'HTML', id: '' },
        body: { nodeType: 1, tagName: 'BODY', id: '' },
        addEventListener(type, fn, opts) {
            const list = docListeners.get(type) || [];
            list.push({ fn, opts });
            docListeners.set(type, list);
        },
        removeEventListener(type, fn) {
            const list = docListeners.get(type) || [];
            docListeners.set(type, list.filter((e) => e.fn !== fn));
        },
    };
    const chatEl = { nodeType: 1, tagName: 'DIV', id: 'chat' };

    let fakeNow = 1000;
    let nextTimerId = 1;
    /** @type {Map<number, { fn: () => void, at: number }>} */
    const timers = new Map();

    const setTimeoutFake = (fn, delay = 0) => {
        const id = nextTimerId++;
        timers.set(id, { fn, at: fakeNow + Number(delay || 0) });
        return id;
    };
    const clearTimeoutFake = (id) => {
        timers.delete(id);
    };
    const advanceTime = (ms) => {
        const target = fakeNow + ms;
        while (true) {
            let earliest = null;
            let earliestId = null;
            for (const [id, t] of timers.entries()) {
                if (t.at <= target && (earliest === null || t.at < earliest.at)) {
                    earliest = t;
                    earliestId = id;
                }
            }
            if (!earliest || earliestId === null) break;
            fakeNow = earliest.at;
            timers.delete(earliestId);
            earliest.fn();
        }
        fakeNow = target;
    };

    /** @type {Array<{ cb: MutationCallback, inst: MockMutationObserver }>} */
    const createdObservers = [];

    class MockMutationObserver {
        /** @param {MutationCallback} cb */
        constructor(cb) {
            this.cb = cb;
            createdObservers.push({ cb, inst: this });
        }
        observe() {}
        disconnect() {}
        takeRecords() { return []; }
        /** @param {any[]} records */
        trigger(records) {
            this.cb(records, /** @type {any} */ (this));
        }
    }

    /** @type {any} */
    const win = {
        document: doc,
        MutationObserver: MockMutationObserver,
        __ST_STREAM_ACTIVE__: false,
        __ST_STREAM_EXTERNAL_DOM_COMPAT__: false,
        __ST_IS_SCROLLING__: false,
        __ST_STREAM_SETTLED_HOOKS__: new Set(),
        setTimeout: setTimeoutFake,
        clearTimeout: clearTimeoutFake,
        performance: { now: () => fakeNow },
    };

    return { win, chatEl, createdObservers, advanceTime };
}

function makeChildListRecord(target, addedNodes) {
    return {
        type: 'childList',
        target,
        addedNodes,
        removedNodes: [],
        previousSibling: null,
        nextSibling: null,
        attributeName: null,
        attributeNamespace: null,
        oldValue: null,
    };
}

test('V14.3.1-SB0: constants, exports, standalone boundaries, and index.js line budget', () => {
    assert.equal(ST_GLOBAL_KEYS.STREAM_EXTERNAL_DOM_COMPAT, '__ST_STREAM_EXTERNAL_DOM_COMPAT__');
    assert.equal(typeof /** @type {any} */ (streamRenderer).detectExternalStreamingDomRewrite, 'function');

    const rendererSrc = fs.readFileSync(path.join(REPO_ROOT, 'templates/st-v8-stream-renderer.js'), 'utf8');
    const coalescerSrc = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/observer-coalescer.js'), 'utf8');
    assert.equal(/^\s*import\s+/m.test(rendererSrc), false);
    assert.equal(/from\s+['"][^'"]*modules\//.test(coalescerSrc), false);
    assert.equal(coalescerSrc.includes('shared-constants'), false);

    const indexLines = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    assert.ok(indexLines < 650, `Expected ST-SpeedBoost/index.js < 650 lines, got ${indexLines}`);
});

test('V14.3.1-SB1: early <600 -> >=600 transition with .vn-block / data-vn-processed switches immediately to external_compat_sync with zero rAF tug-of-war', () => {
    const msgId = 'vn-early-transition';

    withMockRaf((raf) => {
        const doc = createMockDoc();
        const { mes, mesText } = createMessageDom(doc);

        const beautifierTransform = (text) => {
            mesText.innerHTML = `<div class="vn-block" data-vn-processed="1"><p>${escapeHtml(text)}</p></div>`;
            mes.dataset.vnProcessed = '1';
        };

        try {
            const shortText = 'Opening dialogue line before 600 chars. '.repeat(8);
            assert.ok(shortText.length < 600);

            raf.scheduleExternalRaf(() => beautifierTransform(shortText));
            const rShort = streamRenderer.renderStreamIncremental({
                dom: mesText,
                messageId: msgId,
                processedText: shortText,
                formatFn: formatParagraph,
                syncFlush: false,
            });
            assert.equal(rShort?.mode, 'full');
            assert.equal(raf.rendererRafCount, 0);

            raf.runAnimationFrame();
            assert.ok(mesText.querySelector('.vn-block'), 'painted frame must show .vn-block');

            const longText1 = shortText + 'Expanded narrative crossing 600 characters smoothly. '.repeat(10);
            assert.ok(longText1.length >= 600);

            raf.scheduleExternalRaf(() => beautifierTransform(longText1));
            const rCross = streamRenderer.renderStreamIncremental({
                dom: mesText,
                messageId: msgId,
                processedText: longText1,
                formatFn: formatParagraph,
                syncFlush: false,
            });

            assert.equal(rCross?.mode, 'external_compat_sync');
            assert.equal(rCross?.cooldownMs, 0);
            assert.equal(rCross?.formattedChars, longText1.length);
            assert.equal(raf.rendererRafCount, 0, 'renderer must queue zero rAFs in external_compat_sync');
            assert.equal(globalThis.__ST_STREAM_ACTIVE__, true);
            assert.equal(globalThis.__ST_STREAM_EXTERNAL_DOM_COMPAT__, true);

            raf.runAnimationFrame();
            assert.ok(mesText.querySelector('.vn-block'), 'beautifier rAF runs last before paint with zero raw collapse');
            assert.equal(mesText.querySelector('.st-v8-stream-block'), null);
            assert.equal(mesText.querySelector('.st-v8-stream-tail'), null);

            const longText2 = longText1 + 'Next streaming token arrives cleanly.';
            raf.scheduleExternalRaf(() => beautifierTransform(longText2));
            const rNext = streamRenderer.renderStreamIncremental({
                dom: mesText,
                messageId: msgId,
                processedText: longText2,
                formatFn: formatParagraph,
                syncFlush: false,
            });
            assert.equal(rNext?.mode, 'external_compat_sync');
            assert.equal(raf.rendererRafCount, 0);

            raf.runAnimationFrame();
            assert.ok(mesText.querySelector('.vn-block'));
            assert.ok(mesText.textContent.includes('Next streaming token arrives cleanly.'));
        } finally {
            streamRenderer.clearStreamState(msgId);
        }

        const docDatasetOnly = createMockDoc();
        const { mes: mes2, mesText: mesText2 } = createMessageDom(docDatasetOnly);
        mes2.dataset.vnProcessed = '1';
        const msgId2 = 'vn-dataset-only';
        try {
            const text650 = 'Dialogue token '.repeat(45);
            const r = streamRenderer.renderStreamIncremental({
                dom: mesText2,
                messageId: msgId2,
                processedText: text650,
                formatFn: formatParagraph,
                syncFlush: false,
            });
            assert.equal(r?.mode, 'external_compat_sync');
            assert.equal(raf.rendererRafCount, 0);
            assert.equal(globalThis.__ST_STREAM_EXTERNAL_DOM_COMPAT__, true);
        } finally {
            streamRenderer.clearStreamState(msgId2);
        }

        const docAttrOnly = createMockDoc();
        const { mesText: mesText3 } = createMessageDom(docAttrOnly);
        mesText3.innerHTML = '<section data-vn-processed="1"><p>Processed</p></section>';
        const msgId3 = 'vn-attr-only';
        try {
            const text650 = 'Dialogue token '.repeat(45);
            const r = streamRenderer.renderStreamIncremental({
                dom: mesText3,
                messageId: msgId3,
                processedText: text650,
                formatFn: formatParagraph,
                syncFlush: false,
            });
            assert.equal(r?.mode, 'external_compat_sync');
            assert.equal(raf.rendererRafCount, 0);
            assert.equal(globalThis.__ST_STREAM_EXTERNAL_DOM_COMPAT__, true);
        } finally {
            streamRenderer.clearStreamState(msgId3);
        }
    });
});

test('V14.3.1-SB2: mid-stream generic rewriter detaching st.tailEl immediately flips to external_compat_sync without 6 prefixResets or delayed rAF', () => {
    const msgId = 'generic-mid-stream';

    withMockRaf((raf) => {
        const doc = createMockDoc();
        const { mesText } = createMessageDom(doc);
        const text600 = 'Paragraph one prose text. '.repeat(24);
        assert.ok(text600.length >= 600);

        try {
            const rQueued = streamRenderer.renderStreamIncremental({
                dom: mesText,
                messageId: msgId,
                processedText: text600,
                formatFn: formatParagraph,
                syncFlush: false,
            });
            assert.equal(rQueued?.mode, 'incremental_queued');
            assert.equal(raf.rendererRafCount, 1);
            assert.equal(globalThis.__ST_STREAM_ACTIVE__, true);
            assert.equal(globalThis.__ST_STREAM_EXTERNAL_DOM_COMPAT__, false);

            raf.runAnimationFrame();
            assert.ok(mesText.querySelector('.st-v8-stream-tail'), 'initial incremental flush creates stream tail');
            assert.equal(globalThis.__ST_STREAM_EXTERNAL_DOM_COMPAT__, false);

            mesText.innerHTML = `<div class="custom-dialogue-box"><span>${escapeHtml(text600)}</span></div>`;

            const text700 = text600 + 'A generic beautifier replaced the DOM mid-stream. '.repeat(3);
            const rImmediate = streamRenderer.renderStreamIncremental({
                dom: mesText,
                messageId: msgId,
                processedText: text700,
                formatFn: formatParagraph,
                syncFlush: false,
            });
            assert.equal(rImmediate?.mode, 'external_compat_sync');
            assert.equal(rImmediate?.cooldownMs, 0);
            assert.equal(raf.rendererRafCount, 1, 'must NOT queue a delayed rAF once external rewrite is detected');
            assert.equal(globalThis.__ST_STREAM_EXTERNAL_DOM_COMPAT__, true);

            const textWithUnclosedStyle = text700 + '<style>.card { color: red;';
            const rHold1 = streamRenderer.renderStreamIncremental({
                dom: mesText,
                messageId: msgId,
                processedText: textWithUnclosedStyle,
                formatFn: formatParagraph,
                syncFlush: false,
            });
            assert.equal(rHold1?.mode, 'external_compat_sync');
            assert.equal(rHold1?.holdingTag, 'style');
            assert.ok(mesText.innerHTML.includes('st-v12-stream-hold'));
            const setsAfterFirstHold = mesText.innerHtmlSetCount;

            const rHold2 = streamRenderer.renderStreamIncremental({
                dom: mesText,
                messageId: msgId,
                processedText: textWithUnclosedStyle + ' background: blue;',
                formatFn: formatParagraph,
                syncFlush: false,
            });
            assert.equal(rHold2?.mode, 'external_compat_sync');
            assert.equal(rHold2?.holdingTag, 'style');
            assert.equal(mesText.innerHtmlSetCount, setsAfterFirstHold, 'unchanged heldKey must skip redundant DOM write');
        } finally {
            streamRenderer.clearStreamState(msgId);
        }
    });

    withMockRaf((raf) => {
        const doc = createMockDoc();
        const { mesText } = createMessageDom(doc);
        const msgIdQueued = 'generic-mid-raf';
        const base = 'Mid-frame rewrite sentence. '.repeat(24);
        try {
            streamRenderer.renderStreamIncremental({
                dom: mesText,
                messageId: msgIdQueued,
                processedText: base,
                formatFn: formatParagraph,
                syncFlush: true,
            });
            assert.equal(globalThis.__ST_STREAM_EXTERNAL_DOM_COMPAT__, false);

            const queued = streamRenderer.renderStreamIncremental({
                dom: mesText,
                messageId: msgIdQueued,
                processedText: base + ' More tokens arriving.',
                formatFn: formatParagraph,
                syncFlush: false,
            });
            assert.equal(queued?.mode, 'incremental_queued');

            mesText.innerHTML = '<article class="third-party-card"><p>Styled</p></article>';
            const flushed = streamRenderer.flushStreamStateNow(msgIdQueued);
            assert.equal(flushed?.mode, 'external_compat_sync');
            assert.equal(flushed?.cooldownMs, 0);
            assert.equal(globalThis.__ST_STREAM_EXTERNAL_DOM_COMPAT__, true);
            assert.equal(raf.pendingCount, 0);
        } finally {
            streamRenderer.clearStreamState(msgIdQueued);
        }
    });
});

test('V14.3.1-SB3: detectExternalStreamingDomRewrite never false-positives on empty/cleared DOM or stream-owned nodes', () => {
    const detect = /** @type {any} */ (streamRenderer).detectExternalStreamingDomRewrite;
    assert.equal(typeof detect, 'function');

    const doc = createMockDoc();
    const { mesText } = createMessageDom(doc);
    const detachedTail = doc.createElement('div');
    detachedTail.className = 'st-v8-stream-tail';

    assert.equal(detect(null, null), false);
    assert.equal(detect(undefined, { dom: mesText, tailEl: detachedTail }), false);

    assert.equal(detect(mesText, { dom: mesText, tailEl: detachedTail }), false, 'empty DOM must not false-positive');

    mesText.appendChild(doc.createTextNode('bare text node only'));
    assert.equal(detect(mesText, { dom: mesText, tailEl: detachedTail }), false, 'text-only DOM must not false-positive');

    mesText.innerHTML = '';
    const block = doc.createElement('div');
    block.className = 'st-v8-stream-block';
    const liveTail = doc.createElement('div');
    liveTail.className = 'st-v8-stream-tail';
    mesText.appendChild(block);
    mesText.appendChild(liveTail);
    assert.equal(detect(mesText, { dom: mesText, tailEl: liveTail }), false, 'attached tailEl must not false-positive');
    assert.equal(detect(mesText, { dom: mesText, tailEl: detachedTail }), false, 'only stream-owned children must not false-positive');

    const plainMockDom = {
        childNodes: [
            { nodeType: 3, data: 'text' },
            { nodeType: 1, className: 'st-v8-stream-block extra' },
            { nodeType: 1, className: 'st-v8-stream-tail' },
        ],
    };
    assert.equal(detect(plainMockDom, { dom: plainMockDom, tailEl: { parentNode: null } }), false, 'className-only stream children must not false-positive');

    const plainMockRewritten = {
        childNodes: [
            { nodeType: 1, className: 'custom-dialogue-box' },
        ],
    };
    assert.equal(detect(plainMockRewritten, { dom: plainMockRewritten, tailEl: { parentNode: null } }), true, 'className-only non-stream child must detect rewrite');

    const childrenOnlyStream = {
        children: [
            { className: 'st-v8-stream-block' },
            { className: 'st-v8-stream-tail' },
        ],
    };
    assert.equal(detect(childrenOnlyStream, { dom: childrenOnlyStream, tailEl: { parentNode: null } }), false, 'children-only stream nodes must not false-positive');

    const childrenOnlyPrefixTrap = {
        children: [
            { className: 'st-v8-stream-block-wrapper' },
        ],
    };
    assert.equal(detect(childrenOnlyPrefixTrap, { dom: childrenOnlyPrefixTrap, tailEl: { parentNode: null } }), true, 'similar class prefix must not be treated as stream-owned');

    const freshDom = doc.createElement('div');
    freshDom.innerHTML = '<p>Normal under-600 full mode output</p>';
    assert.equal(detect(freshDom, { dom: null, tailEl: null }), false, 'pre-incremental <600 <p> must not trigger Condition A');
});

test('V14.3.1-SB4: isFinal and clearStreamState reset __ST_STREAM_ACTIVE__ and __ST_STREAM_EXTERNAL_DOM_COMPAT__ to false', () => {
    const doc = createMockDoc();
    const { mes, mesText } = createMessageDom(doc);
    mes.dataset.vnProcessed = '1';
    const longText = 'Streaming content for finalization reset test. '.repeat(15);

    try {
        const rActive = streamRenderer.renderStreamIncremental({
            dom: mesText,
            messageId: 'final-reset-1',
            processedText: longText,
            formatFn: formatParagraph,
            syncFlush: false,
        });
        assert.equal(rActive?.mode, 'external_compat_sync');
        assert.equal(globalThis.__ST_STREAM_ACTIVE__, true);
        assert.equal(globalThis.__ST_STREAM_EXTERNAL_DOM_COMPAT__, true);

        const rFinal = streamRenderer.renderStreamIncremental({
            dom: mesText,
            messageId: 'final-reset-1',
            processedText: longText + ' Done.',
            isFinal: true,
            formatFn: formatParagraph,
            syncFlush: false,
        });
        assert.equal(rFinal?.mode, 'full');
        assert.equal(globalThis.__ST_STREAM_ACTIVE__, false);
        assert.equal(globalThis.__ST_STREAM_EXTERNAL_DOM_COMPAT__, false);

        const { mesText: normalDom } = createMessageDom(doc);
        streamRenderer.renderStreamIncremental({
            dom: mesText,
            messageId: 'multi-compat',
            processedText: longText,
            formatFn: formatParagraph,
            syncFlush: false,
        });
        streamRenderer.renderStreamIncremental({
            dom: normalDom,
            messageId: 'multi-normal',
            processedText: longText,
            formatFn: formatParagraph,
            syncFlush: true,
        });
        assert.equal(globalThis.__ST_STREAM_ACTIVE__, true);
        assert.equal(globalThis.__ST_STREAM_EXTERNAL_DOM_COMPAT__, true);

        streamRenderer.clearStreamState('multi-compat');
        assert.equal(globalThis.__ST_STREAM_ACTIVE__, true, 'other normal stream still active');
        assert.equal(globalThis.__ST_STREAM_EXTERNAL_DOM_COMPAT__, false, 'compat flag clears once last compat stream ends');

        streamRenderer.clearStreamState('multi-normal');
        assert.equal(globalThis.__ST_STREAM_ACTIVE__, false);
        assert.equal(globalThis.__ST_STREAM_EXTERNAL_DOM_COMPAT__, false);
    } finally {
        streamRenderer.clearStreamState('final-reset-1');
        streamRenderer.clearStreamState('multi-compat');
        streamRenderer.clearStreamState('multi-normal');
    }
});

test('V14.3.1-SB5: normal streaming without external rewriter stays on incremental/Tier-1 path with __ST_STREAM_EXTERNAL_DOM_COMPAT__ === false', () => {
    const doc = createMockDoc();
    const { mesText } = createMessageDom(doc);
    const msgId = 'normal-tier1-path';
    let fmtCalls = 0;
    const formatFn = (t) => {
        fmtCalls++;
        return `<p>${escapeHtml(t)}</p>`;
    };

    withMockRaf((raf) => {
        try {
            const shortText = 'Plain narrative opening without beautifier. '.repeat(8);
            const rShort = streamRenderer.renderStreamIncremental({
                dom: mesText,
                messageId: msgId,
                processedText: shortText,
                formatFn,
                syncFlush: false,
            });
            assert.equal(rShort?.mode, 'full');

            const longText = shortText + 'Continuing plain prose past six hundred characters cleanly. '.repeat(10);
            assert.ok(longText.length >= 600);
            const rCross = streamRenderer.renderStreamIncremental({
                dom: mesText,
                messageId: msgId,
                processedText: longText,
                formatFn,
                syncFlush: false,
            });
            assert.equal(rCross?.mode, 'incremental_queued');
            assert.equal(raf.rendererRafCount, 1);
            assert.equal(globalThis.__ST_STREAM_ACTIVE__, true);
            assert.equal(globalThis.__ST_STREAM_EXTERNAL_DOM_COMPAT__, false);

            raf.runAnimationFrame();
            const tailEl = mesText.querySelector('.st-v8-stream-tail');
            assert.ok(tailEl);
            const textNode = tailEl.childNodes[0].childNodes[0];
            assert.equal(textNode.nodeType, 3);
            const fmtCallsBeforeTier1 = fmtCalls;

            const rTier1 = streamRenderer.renderStreamIncremental({
                dom: mesText,
                messageId: msgId,
                processedText: longText + ' Gentle wind blows across the quiet courtyard.',
                formatFn,
                syncFlush: true,
            });
            assert.equal(rTier1?.mode, 'incremental');
            assert.equal(rTier1?.tier, 1);
            assert.equal(fmtCalls, fmtCallsBeforeTier1);
            assert.equal(textNode.appendCalls, 1);
            assert.equal(globalThis.__ST_STREAM_EXTERNAL_DOM_COMPAT__, false);
        } finally {
            streamRenderer.clearStreamState(msgId);
        }
    });
});

test('V14.3.1-SB6: observer-coalescer bypasses #chat coalescing in externalDomCompat stream mode, still coalesces on scroll and normal stream', () => {
    const env = createFakeObserverEnv();
    const api = installObserverCoalescer(env.win, { v9CompatMode: false });

    /** @type {any[][]} */
    const received = [];
    const obs = new env.win.MutationObserver((muts) => received.push(muts));
    obs.observe(env.chatEl, { childList: true, subtree: true });
    const rawObs = env.createdObservers[0].inst;

    const prevGlobalActive = globalThis.__ST_STREAM_ACTIVE__;
    const prevGlobalCompat = globalThis.__ST_STREAM_EXTERNAL_DOM_COMPAT__;
    const prevGlobalScroll = globalThis.__ST_IS_SCROLLING__;

    try {
        globalThis.__ST_STREAM_ACTIVE__ = false;
        globalThis.__ST_STREAM_EXTERNAL_DOM_COMPAT__ = false;
        globalThis.__ST_IS_SCROLLING__ = false;

        env.win.__ST_STREAM_ACTIVE__ = true;
        env.win.__ST_STREAM_EXTERNAL_DOM_COMPAT__ = true;
        env.win.__ST_IS_SCROLLING__ = false;

        const n1 = { nodeType: 1, tagName: 'DIV', isConnected: true };
        rawObs.trigger([makeChildListRecord(env.chatEl, [n1])]);
        assert.equal(received.length, 1, 'externalDomCompat stream must fire #chat MutationObserver immediately');
        assert.equal(api.getStats().coalesced, 0, 'zero mutations should be coalesced in externalDomCompat mode');

        env.win.__ST_STREAM_EXTERNAL_DOM_COMPAT__ = false;
        globalThis.__ST_STREAM_EXTERNAL_DOM_COMPAT__ = true;
        const n2 = { nodeType: 1, tagName: 'DIV', isConnected: true };
        rawObs.trigger([makeChildListRecord(env.chatEl, [n2])]);
        assert.equal(received.length, 2, 'globalThis.__ST_STREAM_EXTERNAL_DOM_COMPAT__ must also disable stream coalescing');
        assert.equal(api.getStats().coalesced, 0);

        env.win.__ST_IS_SCROLLING__ = true;
        const n3 = { nodeType: 1, tagName: 'DIV', isConnected: true };
        rawObs.trigger([makeChildListRecord(env.chatEl, [n3])]);
        assert.equal(received.length, 2, 'active scrolling must STILL coalesce even in externalDomCompat mode');
        env.advanceTime(180);
        assert.equal(received.length, 3, 'scroll-coalesced batch flushes after scroll window');

        env.win.__ST_IS_SCROLLING__ = false;
        globalThis.__ST_STREAM_EXTERNAL_DOM_COMPAT__ = false;
        env.win.__ST_STREAM_EXTERNAL_DOM_COMPAT__ = false;
        const n4 = { nodeType: 1, tagName: 'DIV', isConnected: true };
        rawObs.trigger([makeChildListRecord(env.chatEl, [n4])]);
        assert.equal(received.length, 3, 'normal streaming without externalDomCompat must STILL coalesce');
        env.advanceTime(120);
        assert.equal(received.length, 4, 'normal stream coalesced batch flushes after 100ms window');

        const n5 = { nodeType: 1, tagName: 'DIV', isConnected: true };
        const n6 = { nodeType: 1, tagName: 'DIV', isConnected: true };
        rawObs.trigger([makeChildListRecord(env.chatEl, [n5])]);
        assert.equal(received.length, 4, 'queued during normal stream');
        env.win.__ST_STREAM_EXTERNAL_DOM_COMPAT__ = true;
        rawObs.trigger([makeChildListRecord(env.chatEl, [n6])]);
        assert.equal(received.length, 5, 'flipping externalDomCompat mid-stream flushes pending + incoming immediately');
        assert.deepEqual(received[4].flatMap((r) => r.addedNodes), [n5, n6]);
    } finally {
        globalThis.__ST_STREAM_ACTIVE__ = prevGlobalActive;
        globalThis.__ST_STREAM_EXTERNAL_DOM_COMPAT__ = prevGlobalCompat;
        globalThis.__ST_IS_SCROLLING__ = prevGlobalScroll;
        api.destroy();
    }
});

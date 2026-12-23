import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import {
    renderStreamIncremental,
    clearStreamState,
    isPlainTextAppendSafe,
    isCleanMarkdownForSetHtml,
    hasThirdPartyDomPurifyHooks,
} from '../templates/st-v8-stream-renderer.js';
import { BackupSession } from '../modules/patch-primitives.mjs';
import { applyFrontendRenderPatch } from '../modules/patches/frontend-render-patch.mjs';
import { applyWave8Patches } from '../modules/patches/wave-http-boot-patch.mjs';
import { isCoreHookApplied } from '../modules/core-patch-specs.mjs';
import { inspectCorePatches } from '../modules/core-patch-inspector.mjs';

const ROOT_DIR = path.resolve('.');

function makeTmpDir(prefix = 'st-v13-stream-') {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function escapeHtml(s) {
    return String(s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function escapeAttr(s) {
    return escapeHtml(s).replace(/"/g, '&quot;');
}

class MockNode {
    constructor(nodeType, ownerDocument) {
        this.nodeType = nodeType;
        this.ownerDocument = ownerDocument;
        this.parentNode = null;
        this.childNodes = [];
    }
    appendChild(child) {
        if (!child) return child;
        if (child.nodeType === 11) {
            const items = child.childNodes.slice();
            child.childNodes.length = 0;
            for (const c of items) {
                c.parentNode = this;
                this.childNodes.push(c);
            }
            return child;
        }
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
    querySelector(sel) {
        const lower = String(sel).toLowerCase();
        for (const c of this.childNodes) {
            if (c.nodeType === 1) {
                if (c.tagName.toLowerCase() === lower) return c;
                const hit = c.querySelector(lower);
                if (hit) return hit;
            }
        }
        return null;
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

class MockFragment extends MockNode {
    constructor(doc) {
        super(11, doc);
        this.nodeName = '#document-fragment';
    }
    toHtml() {
        return this.childNodes.map((c) => c.toHtml()).join('');
    }
}

const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'area', 'base', 'col', 'embed', 'param', 'source', 'track', 'wbr']);
const KNOWN_HTML_TAGS = new Set([
    'p', 'div', 'span', 'strong', 'em', 'b', 'i', 'u', 's', 'q', 'code', 'pre',
    'br', 'hr', 'ul', 'ol', 'li', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'a', 'img', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'details', 'summary',
    'section', 'article', 'main', 'button', 'style', 'script', 'svg', 'iframe', 'image',
]);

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

class MockElement extends MockNode {
    constructor(tagName, doc, { withSetHtml = false, setHtmlThrows = false } = {}) {
        super(1, doc);
        this.tagName = String(tagName).toUpperCase();
        this.nodeName = this.tagName;
        this.isUnknown = !KNOWN_HTML_TAGS.has(this.tagName.toLowerCase());
        this.attributes = new Map();
        this.dataset = {};
        this.className = '';
        this.innerHtmlSetCount = 0;
        this.setHtmlCallCount = 0;
        this.replaceChildrenCallCount = 0;
        if (withSetHtml) {
            this.setHTML = (html) => {
                this.setHtmlCallCount++;
                if (setHtmlThrows) throw new Error('setHTML failed');
                this.replaceChildren();
                parseHtmlInto(this, String(html ?? ''), this.ownerDocument);
            };
        }
    }
    setAttribute(k, v) {
        const key = String(k).toLowerCase();
        const val = String(v);
        this.attributes.set(key, val);
        if (key === 'class') this.className = val;
    }
    getAttribute(k) {
        return this.attributes.get(String(k).toLowerCase()) ?? null;
    }
    removeAttribute(k) {
        const key = String(k).toLowerCase();
        this.attributes.delete(key);
        if (key === 'class') this.className = '';
    }
    replaceChildren(...nodes) {
        this.replaceChildrenCallCount++;
        super.replaceChildren(...nodes);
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
        const sortedAttrs = [...this.attributes.entries()].sort((a, b) => a[0].localeCompare(b[0]));
        const attrStr = sortedAttrs.map(([k, v]) => ` ${k}="${escapeAttr(v)}"`).join('');
        if (VOID_TAGS.has(tag)) return `<${tag}${attrStr}>`;
        return `<${tag}${attrStr}>${this.innerHTML}</${tag}>`;
    }
}

function createMockDoc({ withSetHtml = false, setHtmlThrows = false } = {}) {
    const head = { children: [], appendChild(el) { this.children.push(el); } };
    const doc = {
        head,
        _styles: new Map(),
        getElementById(id) { return this._styles.get(id) ?? null; },
        createElement(tag) {
            const el = new MockElement(tag, doc, { withSetHtml, setHtmlThrows });
            return el;
        },
        createTextNode(data) { return new MockText(data, doc); },
        createDocumentFragment() { return new MockFragment(doc); },
    };
    const origAppend = head.appendChild.bind(head);
    head.appendChild = (el) => {
        if (el.id) doc._styles.set(el.id, el);
        origAppend(el);
    };
    return doc;
}

function createStDomPurify(doc, { externalMediaAllowed = false } = {}) {
    const isExternalUrl = (val) => /^https?:\/\//i.test(String(val).trim());
    const hasExternalCssReference = (val) => /url\s*\(\s*['"]?https?:\/\//i.test(String(val));

    function sanitizeNode(node, parentIsPre, cfg) {
        if (node.nodeType === 3) {
            if (parentIsPre) return;
            return;
        }
        if (node.nodeType !== 1) return;
        const tag = node.tagName.toLowerCase();
        if (tag === 'script' || tag === 'iframe') {
            node._remove = true;
            return;
        }
        if (tag === 'img' && !externalMediaAllowed && isExternalUrl(node.getAttribute('src') || '')) {
            node._remove = true;
            return;
        }
        // Hook 1: afterSanitizeAttributes (links get target/rel)
        if (tag === 'a') {
            node.setAttribute('target', '_blank');
            node.setAttribute('rel', 'noopener');
        }
        // Hook 2: uponSanitizeAttribute (custom-* classes, block external media attrs)
        if (cfg.MESSAGE_SANITIZE) {
            for (const [attr, rawVal] of [...node.attributes.entries()]) {
                if (/^on/i.test(attr)) {
                    node.removeAttribute(attr);
                } else if (attr === 'class' && rawVal) {
                    const prefixed = rawVal.split(' ').map((v) => {
                        if (v.startsWith('fa-') || v.startsWith('note-') || v === 'monospace') return v;
                        return 'custom-' + v;
                    }).join(' ');
                    node.setAttribute('class', prefixed);
                } else if (attr === 'style' && rawVal && !externalMediaAllowed && hasExternalCssReference(rawVal)) {
                    node.removeAttribute('style');
                } else if ((attr === 'background' || attr === 'poster') && rawVal && !externalMediaAllowed && isExternalUrl(rawVal)) {
                    node.removeAttribute(attr);
                } else if ((attr === 'src' || attr === 'href' || attr === 'xlink:href') && ['image', 'feimage', 'use', 'input'].includes(tag) && !externalMediaAllowed && isExternalUrl(rawVal)) {
                    node.removeAttribute(attr);
                }
            }
            // Hook 3: uponSanitizeElement (HTMLUnknownElement \n -> <br> outside <pre>)
            if (node.isUnknown) {
                const walkAndBreak = (el, inPre) => {
                    const nextInPre = inPre || el.tagName.toLowerCase() === 'pre';
                    const rebuilt = [];
                    for (const child of el.childNodes) {
                        if (child.nodeType === 3 && !nextInPre && child.data.includes('\n')) {
                            const parts = child.data.split('\n');
                            for (let i = 0; i < parts.length; i++) {
                                if (parts[i].length) rebuilt.push(doc.createTextNode(parts[i]));
                                if (i < parts.length - 1) rebuilt.push(doc.createElement('br'));
                            }
                        } else {
                            if (child.nodeType === 1) walkAndBreak(child, nextInPre);
                            rebuilt.push(child);
                        }
                    }
                    el.replaceChildren(...rebuilt);
                };
                walkAndBreak(node, parentIsPre);
            }
        }
        const nextPre = parentIsPre || tag === 'pre';
        const kept = [];
        for (const child of node.childNodes) {
            sanitizeNode(child, nextPre, cfg);
            if (!child._remove) kept.push(child);
        }
        node.replaceChildren(...kept);
    }

    return {
        hooks: {
            afterSanitizeAttributes: [() => {}],
            uponSanitizeAttribute: [() => {}],
            uponSanitizeElement: [() => {}],
        },
        sanitize(html, cfg = {}) {
            const frag = doc.createDocumentFragment();
            parseHtmlInto(frag, String(html ?? ''), doc);
            const kept = [];
            for (const child of frag.childNodes) {
                sanitizeNode(child, false, cfg);
                if (!child._remove) kept.push(child);
            }
            frag.replaceChildren(...kept);
            if (cfg.RETURN_DOM_FRAGMENT) return frag;
            return frag.toHtml();
        },
    };
}

function makeSimpleMarkdownFormatter(doc, purify, cfg = { MESSAGE_SANITIZE: true, ADD_TAGS: ['custom-style'] }) {
    const mdToHtml = (text) => {
        if (!text) return '';
        if (text.includes('<')) return text;
        return `<p>${escapeHtml(text)}</p>`;
    };
    return {
        formatFn: (text) => purify.sanitize(mdToHtml(text), { ...cfg, RETURN_DOM: false, RETURN_DOM_FRAGMENT: false }),
        formatFragmentFn: (text) => purify.sanitize(mdToHtml(text), { ...cfg, RETURN_DOM: false, RETURN_DOM_FRAGMENT: true }),
    };
}

test('standalone boundary: templates/st-v8-stream-renderer.js never imports shared-constants', () => {
    const src = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v8-stream-renderer.js'), 'utf8');
    assert.doesNotMatch(src, /shared-constants/);
    assert.doesNotMatch(src, /^\s*import\s+/m);
});

test('Tier 1: plain-text Text.appendData engages on safe appends and bails out on triggers/guards', () => {
    const doc = createMockDoc({ withSetHtml: false });
    const dom = doc.createElement('div');
    const msgId = 'v13-tier1';
    let fmtCalls = 0;
    let fragCalls = 0;
    const formatFn = (t) => { fmtCalls++; return `<p>${escapeHtml(t)}</p>`; };
    const formatFragmentFn = (t) => {
        fragCalls++;
        const f = doc.createDocumentFragment();
        const p = doc.createElement('p');
        p.appendChild(doc.createTextNode(t));
        f.appendChild(p);
        return f;
    };

    try {
        // Seed stream state (>600 chars)
        const base = 'Một ngày đẹp trời tại thành phố cũ. 中文テスト 🔥 '.repeat(18);
        const r1 = renderStreamIncremental({
            dom,
            messageId: msgId,
            processedText: base,
            formatFn,
            formatFragmentFn,
            syncFlush: true,
        });
        assert.equal(r1.mode, 'incremental');
        assert.equal(r1.tier, 3);
        const tailEl = dom.childNodes[dom.childNodes.length - 1];
        const pEl = tailEl.childNodes[0];
        const textNode = pEl.childNodes[0];
        assert.equal(textNode.nodeType, 3);
        const callsAfterSeed = fragCalls;

        // Safe plain-text append with Vietnamese diacritics, CJK, emoji, punctuation
        const delta1 = 'Đường phố yên bình; gió nhẹ thổi qua. 桜🌸';
        const r2 = renderStreamIncremental({
            dom,
            messageId: msgId,
            processedText: base + delta1,
            formatFn,
            formatFragmentFn,
            syncFlush: true,
        });
        assert.equal(r2.mode, 'incremental');
        assert.equal(r2.tier, 1);
        assert.equal(fragCalls, callsAfterSeed, 'Tier 1 must skip formatFragmentFn');
        assert.equal(fmtCalls, 0, 'Tier 1 must skip formatFn');
        assert.equal(textNode.appendCalls, 1);
        assert.equal(textNode.data, base + delta1);

        // Every trigger character must bail out of Tier 1
        const triggers = ['*', '_', '`', '~', '[', ']', '(', ')', '<', '>', '&', '\\', '#', '-', '+', '=', '|', '!', '"', "'", ':', '\n', '\r', '{', '}', '“', '」'];
        for (const ch of triggers) {
            assert.equal(isPlainTextAppendSafe(`safe${ch}tail`), false, `Trigger char ${JSON.stringify(ch)} must fail guard`);
        }
        assert.equal(isPlainTextAppendSafe('Xin chào 世界 🌍, ổn chứ?'), true);

        const rTrigger = renderStreamIncremental({
            dom,
            messageId: msgId,
            processedText: base + delta1 + ' *bold*',
            formatFn,
            formatFragmentFn,
            syncFlush: true,
        });
        assert.equal(rTrigger.tier, 3);
        assert.equal(fragCalls, callsAfterSeed + 1);

        // canPlainTextAppend: false must bail out even for pure plain text
        const pure2 = 'Plain text segment '.repeat(40);
        clearStreamState(msgId);
        renderStreamIncremental({ dom, messageId: msgId, processedText: pure2, formatFn, formatFragmentFn, canPlainTextAppend: false, syncFlush: true });
        const beforeNoAppend = fragCalls;
        const rDisabled = renderStreamIncremental({ dom, messageId: msgId, processedText: pure2 + ' more', formatFn, formatFragmentFn, canPlainTextAppend: false, syncFlush: true });
        assert.equal(rDisabled.tier, 3);
        assert.equal(fragCalls, beforeNoAppend + 1);

        // Prefix mismatch must bail out
        clearStreamState(msgId);
        renderStreamIncremental({ dom, messageId: msgId, processedText: pure2, formatFn, formatFragmentFn, syncFlush: true });
        const beforeMismatch = fragCalls;
        const rMismatch = renderStreamIncremental({ dom, messageId: msgId, processedText: 'X' + pure2.slice(1) + ' tail', formatFn, formatFragmentFn, syncFlush: true });
        assert.equal(rMismatch.tier, 3);
        assert.equal(fragCalls, beforeMismatch + 1);

        // External mutation of textNode.data must bail out
        clearStreamState(msgId);
        renderStreamIncremental({ dom, messageId: msgId, processedText: pure2, formatFn, formatFragmentFn, syncFlush: true });
        const tNode2 = dom.childNodes[dom.childNodes.length - 1].childNodes[0].childNodes[0];
        tNode2.data = 'MUTATED';
        const beforeMut = fragCalls;
        const rMut = renderStreamIncremental({ dom, messageId: msgId, processedText: pure2 + ' ok', formatFn, formatFragmentFn, syncFlush: true });
        assert.equal(rMut.tier, 3);
        assert.equal(fragCalls, beforeMut + 1);

        // streamFadeIn: true must bypass Tier 1
        clearStreamState(msgId);
        let fadeCalls = 0;
        renderStreamIncremental({
            dom,
            messageId: msgId,
            processedText: pure2,
            streamFadeIn: true,
            formatFn,
            formatFragmentFn,
            applyFadeInFn: (el, html) => { fadeCalls++; el.innerHTML = html; },
            syncFlush: true,
        });
        const fadeBefore = fadeCalls;
        const rFade = renderStreamIncremental({
            dom,
            messageId: msgId,
            processedText: pure2 + ' next',
            streamFadeIn: true,
            formatFn,
            formatFragmentFn,
            applyFadeInFn: (el, html) => { fadeCalls++; el.innerHTML = html; },
            syncFlush: true,
        });
        assert.equal(rFade.tier, 3);
        assert.equal(fadeCalls, fadeBefore + 1);

        // Formatter rewriting plain text must NOT arm Tier 1
        clearStreamState(msgId);
        let rewriteCalls = 0;
        const rewriteFmt = (t) => { rewriteCalls++; return `<p>${escapeHtml(t.toUpperCase())}</p>`; };
        renderStreamIncremental({ dom, messageId: msgId, processedText: pure2, formatFn: rewriteFmt, syncFlush: true });
        const rwBefore = rewriteCalls;
        const rRw = renderStreamIncremental({ dom, messageId: msgId, processedText: pure2 + ' extra', formatFn: rewriteFmt, syncFlush: true });
        assert.equal(rRw.tier, 3);
        assert.equal(rewriteCalls, rwBefore + 1);

        // isFinal: true always reconciles canonically and clears dataset flag
        const rFinal = renderStreamIncremental({
            dom,
            messageId: msgId,
            processedText: pure2 + ' done',
            isFinal: true,
            formatFn,
            formatFragmentFn,
            syncFlush: true,
        });
        assert.equal(rFinal.mode, 'full');
        assert.equal(dom.dataset.stStreamActive, undefined);
    } finally {
        clearStreamState(msgId);
    }
});

test('Tier 2: isCleanMarkdownForSetHtml allowlist, attribute/tag rejections, hooks, and runtime fallback', () => {
    // Allowlisted clean Markdown HTML
    assert.equal(
        isCleanMarkdownForSetHtml('<h1>Title</h1><p>Hi <strong>bold</strong> <em>em</em> <q>"q"</q> <code>a &lt; b</code><br/><hr /></p><blockquote><ul><li>One</li><li>Two</li></ul></blockquote>'),
        true,
    );
    assert.equal(isCleanMarkdownForSetHtml('<h2>H2</h2><h3>H3</h3><h4>H4</h4><h5>H5</h5><h6>H6</h6><ol><li>1</li></ol>'), true);
    assert.equal(isCleanMarkdownForSetHtml('<p>Hello<br>World</p>'), true);

    // Rejections
    const rejected = [
        '',
        '<p class="custom-a">Hi</p>',
        '<p style="color:red">Hi</p>',
        '<p id="x">Hi</p>',
        '<p data-test="1">Hi</p>',
        '<p onclick="alert(1)">Hi</p>',
        '<p hidden>Hi</p>',
        '<style>.a{color:red}</style><p>Hi</p>',
        '<script>alert(1)</script>',
        '<a href="https://example.com">link</a>',
        '<a>link</a>',
        '<img src="https://example.com/a.png">',
        '<svg></svg>',
        '<iframe></iframe>',
        '<status>HP: 100</status>',
        '<thinking>hmm</thinking>',
        '<!-- comment --><p>Hi</p>',
        '<![CDATA[foo]]><p>Hi</p>',
        '<?xml version="1.0"?><p>Hi</p>',
        '<p>a < b</p>',
        '<p/>',
    ];
    for (const html of rejected) {
        assert.equal(isCleanMarkdownForSetHtml(html), false, `Expected rejection for: ${html}`);
    }

    assert.equal(isCleanMarkdownForSetHtml('<p>ok</p>', { sanitizerOverrides: { ADD_TAGS: ['x'] } }), false);
    assert.equal(isCleanMarkdownForSetHtml('<p>ok</p>', { sanitizerOverrides: {} }), true);
    assert.equal(isCleanMarkdownForSetHtml('<p>ok</p>', { hasThirdPartyHooks: true }), false);

    // ST's baseline 3 hooks must NOT trigger 3P hook detection
    const stHooks = {
        afterSanitizeAttributes: [() => {}],
        uponSanitizeAttribute: [() => {}],
        uponSanitizeElement: [() => {}],
    };
    assert.equal(hasThirdPartyDomPurifyHooks({ domPurify: { hooks: stHooks } }), false);
    assert.equal(hasThirdPartyDomPurifyHooks({ domPurify: { hooks: { ...stHooks, uponSanitizeAttribute: [() => {}, () => {}] } } }), true);
    assert.equal(hasThirdPartyDomPurifyHooks({ domPurify: { hooks: { ...stHooks, afterSanitizeElements: [() => {}] } } }), true);

    const prevDisable = globalThis.__ST_V13_DISABLE_SETHTML__;
    const prev3p = globalThis.__ST_HAS_3P_PURIFY_HOOKS__;
    try {
        globalThis.__ST_V13_DISABLE_SETHTML__ = true;
        assert.equal(isCleanMarkdownForSetHtml('<p>ok</p>'), false);
        globalThis.__ST_V13_DISABLE_SETHTML__ = false;
        globalThis.__ST_HAS_3P_PURIFY_HOOKS__ = true;
        assert.equal(isCleanMarkdownForSetHtml('<p>ok</p>'), false);
    } finally {
        globalThis.__ST_V13_DISABLE_SETHTML__ = prevDisable;
        globalThis.__ST_HAS_3P_PURIFY_HOOKS__ = prev3p;
    }

    // Runtime Tier 2 engage & parity
    const docOk = createMockDoc({ withSetHtml: true });
    const domOk = docOk.createElement('div');
    const cleanMd = 'Hello **world** '.repeat(45);
    const fmtClean = (t) => `<p>${escapeHtml(t).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')}</p>`;
    try {
        const res = renderStreamIncremental({ dom: domOk, messageId: 't2-ok', processedText: cleanMd, formatFn: fmtClean, syncFlush: true });
        assert.equal(res.tier, 2);
        const tailEl = domOk.childNodes[domOk.childNodes.length - 1];
        assert.equal(tailEl.setHtmlCallCount, 1);
        assert.equal(tailEl.innerHTML, fmtClean(cleanMd));
    } finally {
        clearStreamState('t2-ok');
    }

    // Runtime Tier 2 throwing falls back to innerHTML cleanly
    const docThrow = createMockDoc({ withSetHtml: true, setHtmlThrows: true });
    const domThrow = docThrow.createElement('div');
    try {
        const res = renderStreamIncremental({ dom: domThrow, messageId: 't2-throw', processedText: cleanMd, formatFn: fmtClean, syncFlush: true });
        assert.equal(res.tier, 3);
        const tailEl = domThrow.childNodes[domThrow.childNodes.length - 1];
        assert.equal(tailEl.setHtmlCallCount, 1);
        assert.equal(tailEl.innerHTML, fmtClean(cleanMd));
    } finally {
        clearStreamState('t2-throw');
    }

    // Runtime Tier 2 skipped when hasThirdPartyHooks: true (0 setHTML calls, uses formatFragmentFn)
    const doc3p = createMockDoc({ withSetHtml: true });
    const dom3p = doc3p.createElement('div');
    let fragCount = 0;
    let strCount = 0;
    try {
        const res = renderStreamIncremental({
            dom: dom3p,
            messageId: 't2-3p',
            processedText: cleanMd,
            hasThirdPartyHooks: true,
            formatFn: (t) => { strCount++; return fmtClean(t); },
            formatFragmentFn: (t) => {
                fragCount++;
                const f = doc3p.createDocumentFragment();
                const p = doc3p.createElement('p');
                p.innerHTML = escapeHtml(t);
                f.appendChild(p);
                return f;
            },
            syncFlush: true,
        });
        assert.equal(res.tier, 3);
        assert.equal(fragCount, 1);
        assert.equal(strCount, 0);
        assert.equal(dom3p.childNodes[0].setHtmlCallCount, 0);
    } finally {
        clearStreamState('t2-3p');
    }
});

test('Tier 3: 200-sample DOM parity (innerHTML vs RETURN_DOM_FRAGMENT + replaceChildren) and fallback', () => {
    const doc = createMockDoc({ withSetHtml: false });
    const purify = createStDomPurify(doc, { externalMediaAllowed: false });
    const { formatFn, formatFragmentFn } = makeSimpleMarkdownFormatter(doc, purify);

    const locales = [
        'Xin chào thế giới! Đường đến thành công đ/Đ ăâêôơư.',
        '中文测试：江湖风云录，剑气纵横三万里。',
        '日本語テスト：静かな夜に桜が舞う。',
        '한국어 테스트: 새로운 모험이 시작됩니다.',
        'Emoji test 🔥⚔️🛡️✨🎭🐉',
    ];
    const snippets = [
        (i, loc) => `<div class="card fa-solid note-info monospace"><p>${loc} #${i}</p></div>`,
        (i, loc) => `<status>HP: ${100 - (i % 50)}\nMP: ${50 + (i % 20)}\nNote: ${loc}</status>`,
        (i, loc) => `<thinking>Line 1 ${loc}\n<pre>keep\nnewline\n#${i}</pre>\nAfter</thinking>`,
        (i, loc) => `<div class="wrap" style="background:url(https://evil.example/${i}.png);color:red"><img src="https://evil.example/img-${i}.png"><p>${loc}</p></div>`,
        (i, loc) => `<div class="outer"><section class="inner"><a href="https://example.com/${i}">${loc}</a><image href="https://evil.example/x.svg"></image></section></div>`,
        (i, loc) => `<p><strong>Bold ${i}</strong> <em>${loc}</em> <code>const x = ${i} &amp; 1;</code></p>`,
    ];

    for (let i = 0; i < 200; i++) {
        const loc = locales[i % locales.length];
        const html = snippets[i % snippets.length](i, loc);
        const targetStr = doc.createElement('div');
        const targetFrag = doc.createElement('div');
        targetStr.innerHTML = formatFn(html);
        targetFrag.replaceChildren(formatFragmentFn(html));
        assert.equal(targetFrag.innerHTML, targetStr.innerHTML, `Parity mismatch at sample ${i}`);
    }

    // formatFragmentFn returning null or throwing must fall back to formatFn + innerHTML
    const domFallback = doc.createElement('div');
    const longText = 'Fallback prose '.repeat(50);
    let fallbackFmtCalls = 0;
    try {
        const rNull = renderStreamIncremental({
            dom: domFallback,
            messageId: 't3-null',
            processedText: longText,
            formatFn: (t) => { fallbackFmtCalls++; return `<p>${escapeHtml(t)}</p>`; },
            formatFragmentFn: () => null,
            syncFlush: true,
        });
        assert.equal(rNull.tier, 3);
        assert.equal(fallbackFmtCalls, 1);
        assert.equal(domFallback.childNodes[0].innerHTML, `<p>${escapeHtml(longText)}</p>`);

        const rThrow = renderStreamIncremental({
            dom: domFallback,
            messageId: 't3-throw',
            processedText: longText,
            formatFn: (t) => { fallbackFmtCalls++; return `<p>${escapeHtml(t)}</p>`; },
            formatFragmentFn: () => { throw new Error('boom'); },
            syncFlush: true,
        });
        assert.equal(rThrow.tier, 3);
        assert.equal(fallbackFmtCalls, 2);
        assert.equal(domFallback.childNodes[0].innerHTML, `<p>${escapeHtml(longText)}</p>`);
    } finally {
        clearStreamState('t3-null');
        clearStreamState('t3-throw');
    }
});

test('frontend-render-patch adds _stMessageFormattingToFragment, preserves string messageFormatting, and upgrades legacy _stProgressivePrintV7 (LF & CRLF)', async () => {
    const vanillaScript = [
        'export async function redisplayMessages(targetChat, startIndex, fade) {',
        '    const messages = targetChat.slice(startIndex);',
        '    if (messages.length > 0) {',
        '        const newMessageElements = messages.map((message, offset) => {',
        '            const i = startIndex + offset;',
        '            const messageElement = updateMessageElement(message, { messageId: i });',
        '',
        '            return messageElement[0];',
        '        });',
        '    }',
        '}',
        'export function messageFormatting(mes, ch_name, isSystem, isUser, messageId, sanitizerOverrides = {}, isReasoning = false) {',
        "    if (!mes) return '';",
        '    const config = {',
        '        RETURN_DOM: false,',
        '        RETURN_DOM_FRAGMENT: false,',
        '        RETURN_TRUSTED_TYPE: false,',
        '        MESSAGE_SANITIZE: true,',
        "        ADD_TAGS: ['custom-style'],",
        '        ...sanitizerOverrides,',
        '    };',
        '    mes = encodeStyleTags(mes);',
        '    mes = DOMPurify.sanitize(mes, config);',
        "    mes = decodeStyleTags(mes, { prefix: '.mes_text ' });",
        '    return mes;',
        '}',
        '',
    ].join('\n');

    const legacyV125Script = [
        'export async function redisplayMessages(targetChat, startIndex, fade) {',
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
        '    }',
        '}',
        'const _ST_QUOTE_TEST_RE = /["\\u201C\\u00AB\\u300C\\u300E\\uFF02]/;',
        'export function messageFormatting(mes, ch_name, isSystem, isUser, messageId, sanitizerOverrides = {}, isReasoning = false) {',
        "    if (!mes) return '';",
        '    const config = {',
        '        RETURN_DOM: false,',
        '        RETURN_DOM_FRAGMENT: false,',
        '        RETURN_TRUSTED_TYPE: false,',
        '        MESSAGE_SANITIZE: true,',
        "        ADD_TAGS: ['custom-style'],",
        '        ...sanitizerOverrides,',
        '    };',
        '    const _stHasStyle = /<style/i.test(mes);',
        '    if (_stHasStyle) mes = encodeStyleTags(mes);',
        '    mes = DOMPurify.sanitize(mes, config);',
        "    if (_stHasStyle || /<custom-style/i.test(mes)) mes = decodeStyleTags(mes, { prefix: '.mes_text ' });",
        '    return mes;',
        '}',
        '',
    ].join('\n');

    for (const [label, baseSrc, eol] of [
        ['vanilla-LF', vanillaScript, '\n'],
        ['vanilla-CRLF', vanillaScript.replace(/\n/g, '\r\n'), '\r\n'],
        ['legacy-v12.5-LF', legacyV125Script, '\n'],
        ['legacy-v12.5-CRLF', legacyV125Script.replace(/\n/g, '\r\n'), '\r\n'],
    ]) {
        const dir = makeTmpDir(`st-v13-fe-${label}-`);
        try {
            const scriptAbs = path.join(dir, 'public/script.js');
            fs.mkdirSync(path.dirname(scriptAbs), { recursive: true });
            fs.writeFileSync(scriptAbs, baseSrc, 'utf8');

            const runPatch = async () => {
                const ctx = {
                    stPath: dir,
                    backup: new BackupSession(dir, 'test', ['patch_frontend_render_perf']),
                    selected: new Set(['patch_frontend_render_perf']),
                    results: [],
                    incompatibleFiles: [],
                };
                await applyFrontendRenderPatch(ctx);
                await ctx.backup.commitJsBatch();
                return ctx;
            };

            const c1 = await runPatch();
            const patched = fs.readFileSync(scriptAbs, 'utf8');
            assert.ok(patched.includes('_stFormatFragmentV13'), `${label}: missing _stFormatFragmentV13`);
            assert.ok(patched.includes('export function _stMessageFormattingToFragment('), `${label}: missing fragment helper`);
            assert.ok(patched.includes('_stProgressivePrintYieldV13'), `${label}: missing yield upgrade marker`);
            assert.ok(patched.includes('new MessageChannel()'), `${label}: missing MessageChannel fallback`);
            assert.ok(patched.includes('.catch(() => _stYieldFallback())'), `${label}: missing .catch fallback`);
            assert.equal(patched.includes('\r\n'), eol === '\r\n', `${label}: must preserve EOL`);
            assert.equal(c1.results[0].status, 'applied', `${label}: first pass should apply`);

            // Syntax check with node --check
            const tmpMjs = path.join(dir, 'check.mjs');
            fs.writeFileSync(tmpMjs, patched, 'utf8');
            execFileSync(process.execPath, ['--check', tmpMjs]);

            // Idempotency
            await runPatch();
            const patchedAgain = fs.readFileSync(scriptAbs, 'utf8');
            assert.equal(patchedAgain, patched, `${label}: second pass must be byte-identical`);
            assert.equal((patchedAgain.match(/_stFormatFragmentV13/g) || []).length, 1, `${label}: _stFormatFragmentV13 must appear once`);
            assert.equal((patchedAgain.match(/_stProgressivePrintYieldV13/g) || []).length, 1, `${label}: _stProgressivePrintYieldV13 must appear once`);

            // Runtime contract check on patched messageFormatting
            const doc = createMockDoc();
            const purify = createStDomPurify(doc);
            const mod = new Function('DOMPurify', 'encodeStyleTags', 'decodeStyleTags', `${patched.replace(/export /g, '')}\nreturn { messageFormatting, _stMessageFormattingToFragment };`);
            const { messageFormatting, _stMessageFormattingToFragment } = mod(
                purify,
                (s) => s.replace(/<style>/gi, '<custom-style>').replace(/<\/style>/gi, '</custom-style>'),
                (s) => s.replace(/<custom-style>/gi, '<style>').replace(/<\/custom-style>/gi, '</style>'),
            );
            const strRes = messageFormatting('<p>Hello</p>', 'Alice', false, false, 1);
            assert.equal(typeof strRes, 'string', `${label}: public messageFormatting must return string`);
            const fragRes = _stMessageFormattingToFragment('<p>Hello</p>', 'Alice', false, false, 1);
            assert.equal(fragRes?.nodeType, 11, `${label}: fragment helper must return DocumentFragment`);
            assert.equal(fragRes.toHtml(), strRes, `${label}: fragment helper DOM parity`);
            // <style> messages return null from fragment helper
            assert.equal(_stMessageFormattingToFragment('<style>.x{}</style><p>Hi</p>', 'Alice', false, false, 1), null);
            // Public messageFormatting still returns string afterward
            assert.equal(typeof messageFormatting('<p>After</p>', 'Alice', false, false, 1), 'string');
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }
});

test('Task 6 Fix Round 1: RPG HTML routes to Tier 3 fragment on setHTML browsers, <style> runs once, re-entrancy stays string, Tier 1 bails out on holdingHeavyTag/newlyCommitted, and module-scoped domPurify hook disables Tier 2', () => {
    // 1. withSetHtml: true + formatFragmentFn + RPG HTML takes Tier 3 fragment (NOT formatFn -> innerHTML), while clean Markdown takes Tier 2 setHTML
    const doc = createMockDoc({ withSetHtml: true });
    const purify = createStDomPurify(doc);
    const dom = doc.createElement('div');
    let strCalls = 0;
    let fragCalls = 0;
    const baseFmt = makeSimpleMarkdownFormatter(doc, purify);
    const trackedFmt = (t) => { strCalls++; return baseFmt.formatFn(t); };
    const trackedFrag = (t) => { fragCalls++; return baseFmt.formatFragmentFn(t); };

    try {
        const rpgText = '<div class="rpg-box"><p>HP: 120/120 MP: 80/80</p></div>'.repeat(16);
        const rRpg = renderStreamIncremental({
            dom,
            messageId: 'fix1-rpg',
            processedText: rpgText,
            formatFn: trackedFmt,
            formatFragmentFn: trackedFrag,
            syncFlush: true,
        });
        assert.equal(rRpg.tier, 3);
        assert.equal(fragCalls, 1, 'RPG HTML must route directly to Tier 3 formatFragmentFn on Chrome/Edge 159');
        assert.equal(strCalls, 0, 'RPG HTML must not run string formatFn first when fragment path applies');
        const rpgTail = dom.childNodes[dom.childNodes.length - 1];
        assert.equal(rpgTail.setHtmlCallCount, 0);
        assert.ok(rpgTail.replaceChildrenCallCount >= 1);

        const cleanMd = 'Hello **world** '.repeat(45);
        const rMd = renderStreamIncremental({
            dom,
            messageId: 'fix1-md',
            processedText: cleanMd,
            formatFn: (t) => { strCalls++; return `<p>${escapeHtml(t).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')}</p>`; },
            formatFragmentFn: trackedFrag,
            syncFlush: true,
        });
        assert.equal(rMd.tier, 2);
        assert.equal(strCalls, 1);
        assert.equal(fragCalls, 1, 'Clean Markdown without non-setHTML triggers must stay on Tier 2 setHTML');

        // 2. <style> and <custom-style> invoke formatFn ONLY once (skip formatFragmentFn)
        let styleStrCalls = 0;
        let styleFragCalls = 0;
        const styleMsg = '<style>.box{color:red}</style><p>' + 'A'.repeat(650) + '</p>';
        renderStreamIncremental({
            dom,
            messageId: 'fix1-style',
            processedText: styleMsg,
            formatFn: (t) => { styleStrCalls++; return t; },
            formatFragmentFn: (t) => { styleFragCalls++; return baseFmt.formatFragmentFn(t); },
            syncFlush: true,
        });
        assert.equal(styleStrCalls, 1, '<style> message must format once');
        assert.equal(styleFragCalls, 0, '<style> message must skip formatFragmentFn');

        styleStrCalls = 0;
        styleFragCalls = 0;
        const cStyleMsg = '<custom-style>.box{color:red}</custom-style><p>' + 'B'.repeat(650) + '</p>';
        renderStreamIncremental({
            dom,
            messageId: 'fix1-cstyle',
            processedText: cStyleMsg,
            formatFn: (t) => { styleStrCalls++; return t; },
            formatFragmentFn: (t) => { styleFragCalls++; return baseFmt.formatFragmentFn(t); },
            syncFlush: true,
        });
        assert.equal(styleStrCalls, 1, '<custom-style> message must format once');
        assert.equal(styleFragCalls, 0, '<custom-style> message must skip formatFragmentFn');

        // 3. Module-scoped DOMPurify passed via domPurify option with extra hook disables Tier 2 setHTML
        const domHook = doc.createElement('div');
        const customPurify = {
            hooks: {
                afterSanitizeAttributes: [() => {}, () => {}],
                uponSanitizeAttribute: [() => {}],
                uponSanitizeElement: [() => {}],
            },
        };
        let hookStrCalls = 0;
        let hookFragCalls = 0;
        const rHook = renderStreamIncremental({
            dom: domHook,
            messageId: 'fix1-3p-local',
            processedText: cleanMd,
            domPurify: customPurify,
            formatFn: (t) => { hookStrCalls++; return `<p>${escapeHtml(t)}</p>`; },
            formatFragmentFn: (t) => { hookFragCalls++; return baseFmt.formatFragmentFn(t); },
            syncFlush: true,
        });
        assert.equal(rHook.tier, 3);
        assert.equal(hookFragCalls, 1);
        assert.equal(hookStrCalls, 0);

        // 4. Tier 1 bails out on newlyCommitted > 0 and holdingHeavyTag
        const domT1 = doc.createElement('div');
        let t1FmtCalls = 0;
        const t1Fmt = (t) => { t1FmtCalls++; return `<p>${escapeHtml(t)}</p>`; };
        const plainBase = 'Safe plain prose words '.repeat(35);
        renderStreamIncremental({ dom: domT1, messageId: 'fix1-t1', processedText: plainBase, formatFn: t1Fmt, syncFlush: true });
        assert.equal(t1FmtCalls, 1);
        const rNewBlock = renderStreamIncremental({ dom: domT1, messageId: 'fix1-t1', processedText: plainBase + '\n\nNext paragraph', formatFn: t1Fmt, syncFlush: true });
        assert.equal(rNewBlock.newlyCommitted, 1);
        assert.equal(rNewBlock.tier, 2);
        assert.ok(t1FmtCalls >= 3);
        const rHold = renderStreamIncremental({ dom: domT1, messageId: 'fix1-t1', processedText: plainBase + '\n\nNext paragraph <style>.a{color:blue}', formatFn: t1Fmt, syncFlush: true });
        assert.equal(rHold.holdingTag, 'style');
        const beforeHoldAppend = t1FmtCalls;
        const rHoldMore = renderStreamIncremental({ dom: domT1, messageId: 'fix1-t1', processedText: plainBase + '\n\nNext paragraph <style>.a{color:blue} more', formatFn: t1Fmt, syncFlush: true });
        assert.notEqual(rHoldMore.tier, 1);
        assert.equal(t1FmtCalls, beforeHoldAppend);
    } finally {
        clearStreamState('fix1-rpg');
        clearStreamState('fix1-md');
        clearStreamState('fix1-style');
        clearStreamState('fix1-cstyle');
        clearStreamState('fix1-3p-local');
        clearStreamState('fix1-t1');
    }
});

test('Task 6 Fix Round 1: re-entrant messageFormatting inside _stMessageFormattingToFragment returns string and <style> skips inner call', async () => {
    const src = [
        'export async function redisplayMessages(targetChat, startIndex) {',
        '    const messages = targetChat.slice(startIndex);',
        '    if (messages.length > 0) {',
        '        const newMessageElements = messages.map((message, offset) => {',
        '            const i = startIndex + offset;',
        '            const messageElement = updateMessageElement(message, { messageId: i });',
        '',
        '            return messageElement[0];',
        '        });',
        '    }',
        '}',
        'export function messageFormatting(mes, ch_name, isSystem, isUser, messageId, sanitizerOverrides = {}, isReasoning = false) {',
        "    if (!mes) return '';",
        '    globalThis.__fmtCalls = (globalThis.__fmtCalls || 0) + 1;',
        "    if (mes === 'OUTER') { globalThis.__innerType = typeof messageFormatting('INNER', ch_name, isSystem, isUser, messageId); }",
        '    const config = { RETURN_DOM: false, RETURN_DOM_FRAGMENT: false, RETURN_TRUSTED_TYPE: false, MESSAGE_SANITIZE: true, ...sanitizerOverrides };',
        '    mes = encodeStyleTags(mes);',
        '    mes = DOMPurify.sanitize(mes, config);',
        "    mes = decodeStyleTags(mes, { prefix: '.mes_text ' });",
        '    return mes;',
        '}',
        '',
    ].join('\n');
    const dir = makeTmpDir('st-v13-reentrant-');
    try {
        const scriptAbs = path.join(dir, 'public/script.js');
        fs.mkdirSync(path.dirname(scriptAbs), { recursive: true });
        fs.writeFileSync(scriptAbs, src, 'utf8');
        const ctx = {
            stPath: dir,
            backup: new BackupSession(dir, 'test', ['patch_frontend_render_perf']),
            selected: new Set(['patch_frontend_render_perf']),
            results: [],
            incompatibleFiles: [],
        };
        await applyFrontendRenderPatch(ctx);
        await ctx.backup.commitJsBatch();
        const patched = fs.readFileSync(scriptAbs, 'utf8');
        const doc = createMockDoc();
        const purify = createStDomPurify(doc);
        const mod = new Function('DOMPurify', 'encodeStyleTags', 'decodeStyleTags', `${patched.replace(/export /g, '')}\nreturn { messageFormatting, _stMessageFormattingToFragment };`);
        const { _stMessageFormattingToFragment } = mod(purify, (s) => s, (s) => s);

        globalThis.__fmtCalls = 0;
        globalThis.__innerType = '';
        const frag = _stMessageFormattingToFragment('OUTER', 'Alice', false, false, 1);
        assert.equal(frag?.nodeType, 11);
        assert.equal(globalThis.__innerType, 'string', 're-entrant messageFormatting must always return string');

        globalThis.__fmtCalls = 0;
        assert.equal(_stMessageFormattingToFragment('<style>.x{}</style><p>hi</p>', 'Alice', false, false, 1), null);
        assert.equal(globalThis.__fmtCalls, 0, '_stMessageFormattingToFragment must short-circuit <style> before calling messageFormatting');
    } finally {
        delete globalThis.__fmtCalls;
        delete globalThis.__innerType;
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('wave-http-boot-patch wires formatFragmentFn on vanilla & v12.5.0 upgrades (LF & CRLF) idempotently', async () => {
    const vanillaScript = [
        "import { humanizedDateTime, favsToHotswap, getMessageTimeStamp, dragElement, isMobile, initRossMods } from './scripts/RossAscends-mods.js';",
        'class StreamingProcessor {',
        '    onProgressStreaming(messageId, processedText, isFinal) {',
        '        if (true) {',
        '            const formattedText = messageFormatting(',
        '                processedText,',
        '                chat[messageId].name,',
        '                chat[messageId].is_system,',
        '                chat[messageId].is_user,',
        '                messageId,',
        '                {},',
        '                false,',
        '            );',
        '            if (this.messageTextDom instanceof HTMLElement) {',
        '                if (power_user.stream_fade_in) {',
        '                    applyStreamFadeIn(this.messageTextDom, formattedText);',
        '                } else {',
        '                    this.messageTextDom.innerHTML = formattedText;',
        '                }',
        '            }',
        '        }',
        '    }',
        '}',
        '',
    ].join('\n');

    const v125Script = [
        "import { humanizedDateTime, favsToHotswap, getMessageTimeStamp, dragElement, isMobile, initRossMods } from './scripts/RossAscends-mods.js';",
        "import { renderStreamIncremental } from './scripts/st-v8-stream-renderer.js';",
        'class StreamingProcessor {',
        '    onProgressStreaming(messageId, processedText, isFinal) {',
        '        if (true) {',
        '            if (this.messageTextDom instanceof HTMLElement) {',
        '                renderStreamIncremental({',
        '                    dom: this.messageTextDom,',
        '                    messageId,',
        '                    processedText,',
        '                    isFinal: Boolean(isFinal),',
        '                    streamFadeIn: Boolean(power_user.stream_fade_in),',
        '                    formatFn: (chunkText) => messageFormatting(',
        '                        chunkText,',
        '                        chat[messageId].name,',
        '                        chat[messageId].is_system,',
        '                        chat[messageId].is_user,',
        '                        messageId,',
        '                        {},',
        '                        false,',
        '                    ),',
        '                    applyFadeInFn: applyStreamFadeIn,',
        '                    syncFlush: false,',
        '                });',
        '            }',
        '        }',
        '    }',
        '}',
        '',
    ].join('\n');

    const prevV13Script = v125Script.replace(
        '                    applyFadeInFn: applyStreamFadeIn,',
        "                    formatFragmentFn: typeof _stMessageFormattingToFragment === 'function' ? () => null : null,\n                    applyFadeInFn: applyStreamFadeIn,",
    );

    assert.equal(isCoreHookApplied('patch_v8_wave1_pipeline', 'public/script.js', v125Script), false);
    assert.equal(isCoreHookApplied('patch_v8_wave1_pipeline', 'public/script.js', prevV13Script), false);

    for (const [label, baseSrc, eol] of [
        ['vanilla-LF', vanillaScript, '\n'],
        ['vanilla-CRLF', vanillaScript.replace(/\n/g, '\r\n'), '\r\n'],
        ['v12.5-LF', v125Script, '\n'],
        ['v12.5-CRLF', v125Script.replace(/\n/g, '\r\n'), '\r\n'],
        ['prev-v13-LF', prevV13Script, '\n'],
    ]) {
        const dir = makeTmpDir(`st-v13-w1-${label}-`);
        try {
            const scriptAbs = path.join(dir, 'public/script.js');
            fs.mkdirSync(path.dirname(scriptAbs), { recursive: true });
            fs.writeFileSync(scriptAbs, baseSrc, 'utf8');

            const runWave1 = async () => {
                const backup = new BackupSession(dir, 'test', ['patch_v8_wave1_pipeline']);
                const results = [];
                await applyWave8Patches({
                    stPath: dir,
                    selected: new Set(['patch_v8_wave1_pipeline']),
                    backup,
                    results,
                    recordHookOutcome: (_id, _rel, r, l, a, f) => {
                        if (r.changed) a.push(l);
                        if (r.status === 'failed' || r.status === 'incompatible') f.push(r.reason || r.status);
                    },
                });
                await backup.commitJsBatch();
                return results;
            };

            const r1 = await runWave1();
            assert.equal(r1[0].status, 'applied', `${label}: ${r1[0].message}`);
            const patched = fs.readFileSync(scriptAbs, 'utf8');
            assert.ok(patched.includes('formatFragmentFn:'), `${label}: missing formatFragmentFn`);
            assert.ok(patched.includes('domPurify:'), `${label}: missing domPurify guard`);
            assert.ok(patched.includes('canPlainTextAppend:'), `${label}: missing canPlainTextAppend guard`);
            assert.ok(patched.includes('typeof _stMessageFormattingToFragment'), `${label}: missing safe typeof guard`);
            assert.ok(patched.includes('syncFlush: false'), `${label}: missing syncFlush: false`);
            assert.equal(isCoreHookApplied('patch_v8_wave1_pipeline', 'public/script.js', patched), true, `${label}: core hook predicate must be true`);
            assert.equal(patched.includes('\r\n'), eol === '\r\n', `${label}: must preserve EOL`);

            const tmpMjs = path.join(dir, 'check.mjs');
            fs.writeFileSync(tmpMjs, patched, 'utf8');
            execFileSync(process.execPath, ['--check', tmpMjs]);

            const r2 = await runWave1();
            assert.equal(fs.readFileSync(scriptAbs, 'utf8'), patched, `${label}: second pass must be byte-identical`);
            assert.equal(r2[0].status, 'skipped', `${label}: second pass must skip`);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }
});

test('inspectCorePatches flags v12.5 public/script.js missing _stFormatFragmentV13 or legacy _stYield and clears after applyFrontendRenderPatch', async () => {
    const legacyYieldLine = "        const _stYield = typeof scheduler !== 'undefined' && typeof scheduler.yield === 'function' ? () => scheduler.yield() : () => new Promise((r) => setTimeout(r, 0));";
    const v125Base = [
        'const _stMid = Number(messageId);',
        'const _stChatScrollRafHandler = null;',
        'const _stBaseStreamInterval = 0;',
        'const _stSvgTextCache = new Map();',
        'const _stInstantDrawerSwitch = true;',
        'const _stInstantExtraBtns = true;',
        'const _stChatFrag = true;',
        'const _stPopperNoScroll = true;',
        '// _stRawSettingsObjV6 _stFastMsgFmtV6 _stCharFragV6 _stProgressivePrintV7 _stHyperV7 _stSlicedShowMoreV114',
        'export function messageFormatting(mes, ch_name, isSystem, isUser, messageId, sanitizerOverrides = {}, isReasoning = false) {',
        '    const config = { RETURN_DOM: false, RETURN_DOM_FRAGMENT: false, RETURN_TRUSTED_TYPE: false };',
        '    const _stHasStyle = /<style/i.test(mes);',
        '    if (_stHasStyle) mes = encodeStyleTags(mes);',
        '    mes = DOMPurify.sanitize(mes, config);',
        "    if (_stHasStyle || /<custom-style/i.test(mes)) mes = decodeStyleTags(mes, { prefix: '.mes_text ' });",
        '    return mes;',
        '}',
        'export async function redisplay() {',
        legacyYieldLine,
        '    await _stYield();',
        '}',
        '',
    ].join('\n');

    const cases = [
        ['missing-fragment-and-legacy-yield', v125Base],
        ['missing-fragment-only', v125Base.replace(legacyYieldLine, '        // _stProgressivePrintYieldV13')],
        ['legacy-yield-only', v125Base.replace('export function messageFormatting(', '// _stFormatFragmentV13\nexport function messageFormatting(')],
    ];

    for (const [label, src] of cases) {
        const dir = makeTmpDir(`st-v13-fe-insp-${label}-`);
        try {
            const scriptAbs = path.join(dir, 'public/script.js');
            fs.mkdirSync(path.dirname(scriptAbs), { recursive: true });
            fs.writeFileSync(scriptAbs, src, 'utf8');

            const before = inspectCorePatches(dir, false, process.platform);
            assert.equal(before.frontendRenderStatus, 'needs_patch', `${label}: expected needs_patch before upgrade`);

            if (label === 'missing-fragment-and-legacy-yield') {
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

                const after = inspectCorePatches(dir, false, process.platform);
                assert.equal(after.frontendRenderStatus, 'already_applied', `${label}: expected already_applied after upgrade`);
                const patched = fs.readFileSync(scriptAbs, 'utf8');
                assert.ok(patched.includes('_stFormatFragmentV13'));
                assert.ok(patched.includes('_stMessageFormattingToFragment'));
                assert.ok(patched.includes('_stProgressivePrintYieldV13'));
                assert.ok(!patched.includes(legacyYieldLine));
            }
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }
});

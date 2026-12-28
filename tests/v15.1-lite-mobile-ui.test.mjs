// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import zlib from 'node:zlib';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

class MockClassList {
    /** @param {MockElement} el */
    constructor(el) {
        this._el = el;
    }
    _tokens() {
        return String(this._el._attrs.get('class') || '').split(/\s+/).filter(Boolean);
    }
    /** @param {string[]} list */
    _save(list) {
        if (list.length === 0) this._el._attrs.delete('class');
        else this._el._attrs.set('class', list.join(' '));
    }
    /** @param {string} cls */
    contains(cls) {
        return this._tokens().includes(cls);
    }
    /** @param {...string} names */
    add(...names) {
        const set = new Set(this._tokens());
        for (const n of names) if (n) set.add(n);
        this._save([...set]);
    }
    /** @param {...string} names */
    remove(...names) {
        const drop = new Set(names);
        this._save(this._tokens().filter((t) => !drop.has(t)));
    }
    /**
     * @param {string} cls
     * @param {boolean} [force]
     */
    toggle(cls, force) {
        const has = this.contains(cls);
        const want = force === undefined ? !has : Boolean(force);
        if (want) this.add(cls);
        else this.remove(cls);
        return want;
    }
}

class MockNode {
    /** @param {number} nodeType */
    constructor(nodeType) {
        this.nodeType = nodeType;
        /** @type {MockNode | null} */
        this.parentNode = null;
        /** @type {MockNode[]} */
        this.childNodes = [];
    }
    get firstChild() {
        return this.childNodes[0] || null;
    }
    get lastChild() {
        return this.childNodes[this.childNodes.length - 1] || null;
    }
    /** @param {MockNode} child */
    appendChild(child) {
        if (child.nodeType === 11) {
            const items = [...child.childNodes];
            for (const c of items) this.appendChild(c);
            return child;
        }
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = this;
        this.childNodes.push(child);
        return child;
    }
    /**
     * @param {MockNode} child
     * @param {MockNode | null} ref
     */
    insertBefore(child, ref) {
        if (!ref) return this.appendChild(child);
        if (child.nodeType === 11) {
            const items = [...child.childNodes];
            for (const c of items) this.insertBefore(c, ref);
            return child;
        }
        if (child.parentNode) child.parentNode.removeChild(child);
        const idx = this.childNodes.indexOf(ref);
        child.parentNode = this;
        if (idx === -1) this.childNodes.push(child);
        else this.childNodes.splice(idx, 0, child);
        return child;
    }
    /** @param {MockNode} child */
    removeChild(child) {
        const idx = this.childNodes.indexOf(child);
        if (idx !== -1) {
            this.childNodes.splice(idx, 1);
            child.parentNode = null;
        }
        return child;
    }
    remove() {
        if (this.parentNode) this.parentNode.removeChild(this);
    }
    get textContent() {
        if (this.nodeType === 3) return /** @type {any} */ (this).nodeValue || '';
        return this.childNodes.map((c) => c.textContent).join('');
    }
    set textContent(val) {
        if (this.nodeType === 3) {
            /** @type {any} */ (this).nodeValue = String(val ?? '');
            return;
        }
        for (const c of this.childNodes) c.parentNode = null;
        this.childNodes = [];
        const str = String(val ?? '');
        if (str.length > 0) {
            this.appendChild(new MockText(str));
        }
    }
}

class MockText extends MockNode {
    /** @param {string} value */
    constructor(value) {
        super(3);
        this.nodeValue = String(value ?? '');
    }
}

class MockFragment extends MockNode {
    constructor() {
        super(11);
    }
}

class MockElement extends MockNode {
    /** @param {string} tagName */
    constructor(tagName) {
        super(1);
        this.tagName = String(tagName || 'div').toUpperCase();
        /** @type {Map<string, string>} */
        this._attrs = new Map();
        /** @type {Map<string, Set<Function>>} */
        this._listeners = new Map();
        /** @type {Record<string, string>} */
        this._styleMap = {};
        const styleMap = this._styleMap;
        this.style = new Proxy(styleMap, {
            get(target, prop) {
                if (prop === 'setProperty') return (k, v) => { target[String(k)] = String(v); };
                if (prop === 'removeProperty') return (k) => { delete target[String(k)]; };
                if (prop === 'getPropertyValue') return (k) => target[String(k)] || '';
                return target[String(prop)] || '';
            },
            set(target, prop, val) {
                target[String(prop)] = String(val ?? '');
                return true;
            },
        });
        this.classList = new MockClassList(this);
        this.value = '';
        this.checked = false;
        this.selected = false;
        this.disabled = false;
        this.open = false;
        this.scrollTop = 0;
        this.scrollHeight = 400;
        this.clientHeight = 400;
        const self = this;
        this.dataset = new Proxy(/** @type {Record<string, string>} */ ({}), {
            get(_t, prop) {
                const attr = 'data-' + String(prop).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
                return self._attrs.get(attr);
            },
            set(_t, prop, val) {
                const attr = 'data-' + String(prop).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
                self._attrs.set(attr, String(val));
                return true;
            },
            deleteProperty(_t, prop) {
                const attr = 'data-' + String(prop).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
                self._attrs.delete(attr);
                return true;
            },
        });
    }
    get id() { return this._attrs.get('id') || ''; }
    set id(v) { this._attrs.set('id', String(v)); }
    get className() { return this._attrs.get('class') || ''; }
    set className(v) {
        if (!v) this._attrs.delete('class');
        else this._attrs.set('class', String(v));
    }
    get hidden() { return this._attrs.has('hidden'); }
    set hidden(v) {
        if (v) this._attrs.set('hidden', '');
        else this._attrs.delete('hidden');
    }
    get href() { return this._attrs.get('href') || ''; }
    set href(v) { this._attrs.set('href', String(v)); }
    get src() { return this._attrs.get('src') || ''; }
    set src(v) { this._attrs.set('src', String(v)); }
    get alt() { return this._attrs.get('alt') || ''; }
    set alt(v) { this._attrs.set('alt', String(v)); }
    get type() { return this._attrs.get('type') || ''; }
    set type(v) { this._attrs.set('type', String(v)); }
    get attributes() {
        return [...this._attrs.entries()].map(([name, value]) => ({ name, value }));
    }
    get children() {
        return this.childNodes.filter((n) => n.nodeType === 1);
    }
    get innerHTML() { return serializeChildren(this); }
    set innerHTML(_v) {
        throw new Error('SECURITY VIOLATION: untrusted innerHTML assignment is forbidden in /lite client');
    }
    /** @param {string} name */
    getAttribute(name) {
        const key = String(name).toLowerCase();
        return this._attrs.has(key) ? this._attrs.get(key) : null;
    }
    /**
     * @param {string} name
     * @param {string} val
     */
    setAttribute(name, val) {
        const key = String(name).toLowerCase();
        this._attrs.set(key, String(val));
        if (key === 'open') this.open = true;
        if (key === 'checked') this.checked = true;
        if (key === 'selected') this.selected = true;
        if (key === 'disabled') this.disabled = true;
        if (key === 'value') this.value = String(val);
    }
    /** @param {string} name */
    removeAttribute(name) {
        const key = String(name).toLowerCase();
        this._attrs.delete(key);
        if (key === 'open') this.open = false;
        if (key === 'checked') this.checked = false;
        if (key === 'selected') this.selected = false;
        if (key === 'disabled') this.disabled = false;
    }
    /** @param {string} name */
    hasAttribute(name) {
        return this._attrs.has(String(name).toLowerCase());
    }
    /**
     * @param {string} type
     * @param {Function} fn
     */
    addEventListener(type, fn) {
        let set = this._listeners.get(type);
        if (!set) {
            set = new Set();
            this._listeners.set(type, set);
        }
        set.add(fn);
    }
    /**
     * @param {string} type
     * @param {Function} fn
     */
    removeEventListener(type, fn) {
        this._listeners.get(type)?.delete(fn);
    }
    /** @param {any} evt */
    dispatchEvent(evt) {
        const event = evt && typeof evt === 'object' ? evt : { type: String(evt) };
        if (!event.target) event.target = this;
        event.currentTarget = this;
        if (typeof event.preventDefault !== 'function') {
            event.defaultPrevented = false;
            event.preventDefault = () => { event.defaultPrevented = true; };
        }
        if (typeof event.stopPropagation !== 'function') {
            event.stopPropagation = () => { event._stopped = true; };
        }
        const listeners = this._listeners.get(event.type);
        if (listeners) {
            for (const fn of Array.from(listeners)) fn.call(this, event);
        }
        if (!event._stopped && event.bubbles !== false && this.parentNode && /** @type {any} */ (this.parentNode).dispatchEvent) {
            /** @type {any} */ (this.parentNode).dispatchEvent(event);
        }
        return !event.defaultPrevented;
    }
    click() {
        if (this.disabled) return;
        this.dispatchEvent({ type: 'click', bubbles: true });
    }
    focus() {}
    /** @param {string} sel */
    matches(sel) { return matchesSimpleSelector(this, sel); }
    /** @param {string} sel */
    closest(sel) {
        /** @type {MockNode | null} */
        let cur = this;
        while (cur && cur.nodeType === 1) {
            if (matchesSimpleSelector(/** @type {MockElement} */ (cur), sel)) return /** @type {MockElement} */ (cur);
            cur = cur.parentNode;
        }
        return null;
    }
    /** @param {string} sel */
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    /** @param {string} sel */
    querySelectorAll(sel) {
        /** @type {MockElement[]} */
        const out = [];
        const parts = sel.split(',').map((s) => s.trim()).filter(Boolean);
        /** @param {MockNode} node */
        const walk = (node) => {
            for (const c of node.childNodes) {
                if (c.nodeType === 1) {
                    const el = /** @type {MockElement} */ (c);
                    if (parts.some((p) => matchesSelectorChain(el, p))) out.push(el);
                    walk(el);
                }
            }
        };
        walk(this);
        return out;
    }
    replaceChildren(...nodes) {
        for (const c of this.childNodes) c.parentNode = null;
        this.childNodes = [];
        for (const n of nodes) {
            this.appendChild(typeof n === 'string' ? new MockText(n) : n);
        }
    }
}

/** @param {MockNode} node */
function serializeChildren(node) {
    let out = '';
    for (const c of node.childNodes) {
        if (c.nodeType === 3) {
            out += /** @type {MockText} */ (c).nodeValue;
        } else if (c.nodeType === 1) {
            const el = /** @type {MockElement} */ (c);
            const tag = el.tagName.toLowerCase();
            const attrs = [...el._attrs.entries()].map(([k, v]) => ` ${k}="${v}"`).join('');
            out += `<${tag}${attrs}>${serializeChildren(el)}</${tag}>`;
        }
    }
    return out;
}

/**
 * @param {MockElement} el
 * @param {string} sel
 */
function matchesSimpleSelector(el, sel) {
    let rest = sel.trim();
    if (!rest) return false;
    const attrMatches = [];
    rest = rest.replace(/\[([^\]=]+)(?:="([^"]*)"|='([^']*)'|=([^\]]*))?\]/g, (_m, k, v1, v2, v3) => {
        const val = v1 ?? v2 ?? v3;
        attrMatches.push([k.trim().toLowerCase(), val]);
        return '';
    });
    const idMatch = rest.match(/#([a-zA-Z0-9_-]+)/);
    const idNeed = idMatch ? idMatch[1] : null;
    if (idMatch) rest = rest.replace(idMatch[0], '');
    const classes = [];
    rest = rest.replace(/\.([a-zA-Z0-9_-]+)/g, (_m, c) => {
        classes.push(c);
        return '';
    });
    const tagNeed = rest.trim().toLowerCase();
    if (tagNeed && tagNeed !== '*' && el.tagName.toLowerCase() !== tagNeed) return false;
    if (idNeed && el.id !== idNeed) return false;
    for (const cls of classes) {
        if (!el.classList.contains(cls)) return false;
    }
    for (const [k, v] of attrMatches) {
        if (!el.hasAttribute(k)) return false;
        if (v !== undefined && el.getAttribute(k) !== v) return false;
    }
    return true;
}

/**
 * @param {MockElement} el
 * @param {string} chain
 */
function matchesSelectorChain(el, chain) {
    const tokens = chain.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return false;
    if (!matchesSimpleSelector(el, tokens[tokens.length - 1])) return false;
    if (tokens.length === 1) return true;
    let cur = el.parentNode;
    let idx = tokens.length - 2;
    while (cur && cur.nodeType === 1 && idx >= 0) {
        if (matchesSimpleSelector(/** @type {MockElement} */ (cur), tokens[idx])) {
            idx--;
        }
        cur = cur.parentNode;
    }
    return idx < 0;
}

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW_TEXT_TAGS = new Set(['script', 'style']);

/** @param {string} raw */
function decodeHtmlEntities(raw) {
    return raw
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, '&');
}

async function flushMicrotasks() {
    for (let i = 0; i < 12; i++) {
        await new Promise((r) => setImmediate(r));
    }
}

/** @param {string} html */
function parseHtmlToElement(html) {
    const root = new MockElement('root');
    const stack = [root];
    const s = String(html || '');
    let i = 0;
    const len = s.length;

    while (i < len) {
        const lt = s.indexOf('<', i);
        if (lt === -1) {
            if (i < len) stack[stack.length - 1].appendChild(new MockText(decodeHtmlEntities(s.slice(i))));
            break;
        }
        if (lt > i) {
            stack[stack.length - 1].appendChild(new MockText(decodeHtmlEntities(s.slice(i, lt))));
        }
        if (s.startsWith('<!--', lt)) {
            const endC = s.indexOf('-->', lt + 4);
            i = endC === -1 ? len : endC + 3;
            continue;
        }
        if (s.startsWith('<!', lt) || s.startsWith('<?', lt)) {
            const endD = s.indexOf('>', lt + 2);
            i = endD === -1 ? len : endD + 1;
            continue;
        }
        if (s[lt + 1] === '/') {
            const gt = s.indexOf('>', lt + 2);
            const closeTag = (gt === -1 ? s.slice(lt + 2) : s.slice(lt + 2, gt)).trim().toLowerCase();
            for (let k = stack.length - 1; k >= 1; k--) {
                if (stack[k].tagName.toLowerCase() === closeTag) {
                    stack.length = k;
                    break;
                }
            }
            i = gt === -1 ? len : gt + 1;
            continue;
        }

        let pos = lt + 1;
        while (pos < len && /[a-zA-Z0-9:-]/.test(s[pos])) pos++;
        const tag = s.slice(lt + 1, pos).toLowerCase();
        if (!tag) {
            stack[stack.length - 1].appendChild(new MockText('<'));
            i = lt + 1;
            continue;
        }
        const el = new MockElement(tag);
        let selfClosing = false;
        while (pos < len) {
            while (pos < len && /\s/.test(s[pos])) pos++;
            if (pos >= len) break;
            if (s[pos] === '>') { pos++; break; }
            if (s[pos] === '/' && s[pos + 1] === '>') { selfClosing = true; pos += 2; break; }
            const aStart = pos;
            while (pos < len && !/[\s=/>]/.test(s[pos])) pos++;
            const aName = s.slice(aStart, pos).toLowerCase();
            if (!aName) { pos++; continue; }
            while (pos < len && /\s/.test(s[pos])) pos++;
            let aVal = '';
            if (s[pos] === '=') {
                pos++;
                while (pos < len && /\s/.test(s[pos])) pos++;
                const q = s[pos];
                if (q === '"' || q === "'") {
                    pos++;
                    const vStart = pos;
                    while (pos < len && s[pos] !== q) pos++;
                    aVal = decodeHtmlEntities(s.slice(vStart, pos));
                    if (s[pos] === q) pos++;
                } else {
                    const vStart = pos;
                    while (pos < len && !/[\s>]/.test(s[pos])) pos++;
                    aVal = decodeHtmlEntities(s.slice(vStart, pos));
                }
            }
            el.setAttribute(aName, aVal);
        }
        stack[stack.length - 1].appendChild(el);
        i = pos;
        if (RAW_TEXT_TAGS.has(tag) && !selfClosing) {
            const closeRe = new RegExp(`</${tag}\\s*>`, 'i');
            const restStr = s.slice(i);
            const m = closeRe.exec(restStr);
            if (m) {
                el.appendChild(new MockText(restStr.slice(0, m.index)));
                i += m.index + m[0].length;
            } else {
                el.appendChild(new MockText(restStr));
                i = len;
            }
        } else if (!selfClosing && !VOID_TAGS.has(tag)) {
            stack.push(el);
        }
    }
    return root;
}

class MockDOMParser {
    /**
     * @param {string} html
     * @param {string} _mime
     */
    parseFromString(html, _mime) {
        const parsed = parseHtmlToElement(html);
        const body = new MockElement('body');
        for (const c of Array.from(parsed.childNodes)) {
            if (c.nodeType === 1 && /** @type {MockElement} */ (c).tagName === 'HTML') {
                const b = /** @type {MockElement} */ (c).querySelector('body');
                if (b) return { body: b };
            }
            body.appendChild(c);
        }
        return { body };
    }
}

/**
 * @param {{
 *   html: string,
 *   scriptSource: string,
 *   storageInit?: Record<string, string>,
 *   fetchImpl?: (url: string, init?: any) => Promise<any>,
 * }} opts
 */
function createLiteHarness({ html, scriptSource, storageInit = {}, fetchImpl }) {
    const parsedShell = parseHtmlToElement(html);
    const htmlEl = parsedShell.querySelector('html') || new MockElement('html');
    const bodyEl = parsedShell.querySelector('body') || new MockElement('body');
    const docListeners = new Map();
    const winListeners = new Map();

    const document = {
        documentElement: htmlEl,
        body: bodyEl,
        visibilityState: 'visible',
        createElement: (tag) => new MockElement(tag),
        createTextNode: (text) => new MockText(text),
        createDocumentFragment: () => new MockFragment(),
        getElementById: (id) => htmlEl.querySelector(`#${id}`),
        querySelector: (sel) => htmlEl.querySelector(sel),
        querySelectorAll: (sel) => htmlEl.querySelectorAll(sel),
        addEventListener: (t, fn) => {
            if (!docListeners.has(t)) docListeners.set(t, new Set());
            docListeners.get(t).add(fn);
        },
        removeEventListener: (t, fn) => docListeners.get(t)?.delete(fn),
        dispatchEvent: (evt) => {
            const set = docListeners.get(evt.type);
            if (set) for (const fn of Array.from(set)) fn(evt);
        },
    };

    const store = new Map(Object.entries(storageInit));
    const localStorage = {
        getItem: (k) => (store.has(String(k)) ? store.get(String(k)) : null),
        setItem: (k, v) => { store.set(String(k), String(v)); },
        removeItem: (k) => { store.delete(String(k)); },
        clear: () => { store.clear(); },
    };

    /** @type {Array<{ url: string, closed: boolean, readyState: number, emit: (type: string, data: any) => void }>} */
    const eventSources = [];
    class MockEventSource {
        /** @param {string} url */
        constructor(url) {
            this.url = url;
            this.closed = false;
            this.readyState = 1;
            /** @type {Map<string, Set<Function>>} */
            this._listeners = new Map();
            eventSources.push(this);
        }
        /**
         * @param {string} type
         * @param {Function} fn
         */
        addEventListener(type, fn) {
            if (!this._listeners.has(type)) this._listeners.set(type, new Set());
            this._listeners.get(type).add(fn);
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

    /** @type {string[]} */
    const copiedTexts = [];
    const navigatorObj = {
        clipboard: {
            writeText: async (txt) => {
                copiedTexts.push(String(txt));
            },
        },
    };

    /** @type {Array<{ url: string, init: any }>} */
    const fetchCalls = [];
    const defaultFetch = async (url, init) => {
        fetchCalls.push({ url, init });
        if (fetchImpl) return await fetchImpl(url, init);
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };

    /** @type {Map<number, { fn: Function, ms: number }>} */
    const pendingTimers = new Map();
    let timerId = 1;

    const windowObj = {
        document,
        localStorage,
        navigator: navigatorObj,
        location: {
            pathname: '/api/plugins/st-lagfix-server/lite',
            hash: '',
            href: 'http://192.168.1.10:8000/api/plugins/st-lagfix-server/lite',
            origin: 'http://192.168.1.10:8000',
        },
        history: { replaceState() {} },
        EventSource: MockEventSource,
        DOMParser: MockDOMParser,
        URL,
        fetch: defaultFetch,
        visualViewport: {
            height: 844,
            offsetTop: 0,
            addEventListener() {},
        },
        Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
        addEventListener: (t, fn) => {
            if (!winListeners.has(t)) winListeners.set(t, new Set());
            winListeners.get(t).add(fn);
        },
        removeEventListener: (t, fn) => winListeners.get(t)?.delete(fn),
        requestAnimationFrame: (fn) => { fn(16); return 1; },
        setTimeout: (fn, ms) => {
            const id = timerId++;
            pendingTimers.set(id, { fn, ms: Number(ms) || 0 });
            return id;
        },
        clearTimeout: (id) => { pendingTimers.delete(id); },
        setInterval: () => { throw new Error('IDLE TIMER VIOLATION: setInterval is forbidden'); },
        clearInterval: () => {},
    };
    windowObj.window = windowObj;
    windowObj.self = windowObj;
    windowObj.globalThis = windowObj;

    const sandbox = vm.createContext(windowObj);
    vm.runInContext(scriptSource, sandbox);

    const flushTimers = () => {
        const list = [...pendingTimers.entries()];
        pendingTimers.clear();
        for (const [, entry] of list) entry.fn();
    };

    return {
        document,
        window: windowObj,
        localStorage,
        store,
        eventSources,
        fetchCalls,
        copiedTexts,
        flushMicrotasks,
        flushTimers,
        getPendingTimerCount: () => pendingTimers.size,
    };
}

test('V15.1-W2-1 (Budget, CSP Nonce Style Slots & Zero Prohibitions)', async () => {
    const uiMod = await import('../templates/st-lite-companion-ui.mjs');
    assert.equal(uiMod.LITE_UI_MAX_BYTES, 72 * 1024, 'LITE_UI_MAX_BYTES must be 72 * 1024');

    const assetBytes = uiMod.getLiteCompanionAssetBytes();
    assert.ok(assetBytes > 20 * 1024, `Asset suspiciously small (${assetBytes} B)`);
    assert.ok(assetBytes < uiMod.LITE_UI_MAX_BYTES, `Asset exceeds 72 KB cap: ${assetBytes} B`);

    const html = uiMod.renderLiteCompanionPage({ nonce: 'NonceW2+/=', version: '15.1.0' });
    const gzBytes = zlib.gzipSync(Buffer.from(html, 'utf8'), { level: 6 }).length;
    assert.ok(gzBytes < 26 * 1024, `Gzipped /lite unexpectedly large: ${gzBytes} B`);

    // 3 CSP-nonce-tagged <style> slots immediately after main <style>
    assert.ok(html.includes('<style id="lt_theme_css" nonce="NonceW2+/="></style>'), 'Missing #lt_theme_css nonce style slot');
    assert.ok(html.includes('<style id="lt_card_css" nonce="NonceW2+/="></style>'), 'Missing #lt_card_css nonce style slot');
    assert.ok(html.includes('<style id="lt_mirror_css" nonce="NonceW2+/="></style>'), 'Missing #lt_mirror_css nonce style slot');

    // Never dynamically creates <style> elements
    const scriptSrc = uiMod.getLiteClientScriptSource();
    assert.ok(new vm.Script(scriptSrc));
    assert.equal(/createElement\s*\(\s*['"]style['"]\s*\)/i.test(scriptSrc), false, 'Must never create dynamic <style> elements');
    assert.equal(/\bsetInterval\s*\(/.test(scriptSrc), false, 'Zero setInterval');
    assert.equal(/\beval\s*\(/.test(scriptSrc), false, 'Zero eval');
    assert.equal(/\bnew\s+Function\b/.test(scriptSrc), false, 'Zero new Function');
    assert.equal(/\.innerHTML\s*=/.test(scriptSrc), false, 'Zero innerHTML =');
    assert.equal(/__ST_[A-Z0-9_]+__/.test(scriptSrc), false, 'Zero __ST_*__ globals');

    // Zero forbidden CSS / viewport / external URLs
    assert.equal(/backdrop-filter/i.test(html), false, 'Zero backdrop-filter');
    assert.equal(/transition\s*:\s*all\b/i.test(html), false, 'Zero transition: all');
    assert.equal(/user-scalable\s*=\s*no|maximum-scale\s*=\s*1/i.test(html), false, 'Must not block pinch-zoom');
    assert.equal(/<(?:script|link)\b[^>]+(?:https?:)?\/\//i.test(html), false, 'Zero external script/stylesheet URLs');
    assert.equal(/@import\s+/i.test(html), false, 'Zero @import');

    // Required touch target rules >= 44px, narrow-screen sheet title shrink & 16px composer
    assert.ok(html.includes('min-width:44px;min-height:44px;'));
    assert.ok(/\.lt-sheet-title\{[^}]*min-width:0;[^}]*flex:1;/.test(html), '.lt-sheet-title must include min-width:0;flex:1;');
    assert.ok(html.includes('id="lt_toast"') && html.includes('role="status"') && html.includes('aria-live="polite"'));
    assert.ok(html.includes('id="lt_mirror_sheet"') && html.includes('role="dialog"'));
    assert.ok(html.includes('id="lt_btn_new_chat"'));

    const src = fs.readFileSync(path.join(REPO_ROOT, 'templates/st-lite-companion-ui.mjs'), 'utf8');
    assert.ok(src.startsWith('// @ts-check'));
    assert.ok(src.includes('PolyForm Strict License 1.0.0'));
});

test('V15.1-W2-2 (Live PC Theme, Scoped Card CSS, Avatar, #floor, Copy & +Chat mới)', async () => {
    const uiMod = await import('../templates/st-lite-companion-ui.mjs');
    const html = uiMod.renderLiteCompanionPage({ nonce: 'n-w2-2', version: '15.1.0' });
    const scriptSource = uiMod.getLiteClientScriptSource();

    /** @type {any[]} */
    const sentCmds = [];
    const h = createLiteHarness({
        html,
        scriptSource,
        fetchImpl: async (url, init) => {
            if (url === '/csrf-token') return { ok: true, status: 200, json: async () => ({ token: 'csrf-w2' }) };
            if (url === '/api/plugins/st-lagfix-server/lite-cmd') {
                const body = JSON.parse(String(init?.body || '{}'));
                sentCmds.push(body);
                return { ok: true, status: 202, json: async () => ({ ok: true, reqId: body.reqId }) };
            }
            return { ok: true, status: 200, json: async () => ({ ok: true }) };
        },
    });
    await h.flushMicrotasks();
    const es = h.eventSources[0];

    // Snapshot with valid PC theme + scoped card CSS + avatars
    es.emit('snapshot', {
        chatId: 'chat-parity',
        charId: 3,
        charName: 'Seraphina',
        charAvatar: '/api/plugins/st-lagfix-server/img-proxy?src=%2Fcharacters%2Fsera.png&w=128',
        totalMessages: 2,
        hasOlder: false,
        oldestId: 0,
        isGenerating: false,
        theme: {
            bodyColor: '#f8fafc',
            emColor: '#93c5fd',
            underlineColor: '#86efac',
            quoteColor: '#fbbf24',
            surfaceBg: 'rgba(18, 24, 38, 0.94)',
            chatTint: 'rgba(10, 14, 24, 0.56)',
            botBg: 'rgba(20, 28, 44, 0.86)',
            userBg: 'rgba(30, 41, 59, 0.86)',
            borderColor: 'rgba(148, 163, 184, 0.22)',
            fontFamily: '"Noto Sans", "Segoe UI", "Helvetica Neue", "Liberation Sans", "DejaVu Sans", "PingFang SC", "Hiragino Sans", "Microsoft YaHei", "Source Han Sans", Inter, system-ui, sans-serif',
            fontSizePx: 16,
            bubblechat: true,
            bgUrl: '/api/plugins/st-lagfix-server/img-proxy?src=%2Fbackgrounds%2Fcastle.png&w=960',
            bgFit: 'contain',
            isLight: false,
            scrimAlpha: 0.56,
        },
        messages: [
            {
                id: 0,
                name: 'Bạn',
                avatar: '/api/plugins/st-lagfix-server/img-proxy?src=%2FUser%20Avatars%2Fu.png&w=128',
                isUser: true,
                isSystem: false,
                sendDate: '14:01',
                swipeId: 0,
                swipeCount: 1,
                html: '<p>Xin chào!</p>',
                scopedCss: '',
                reasoningHtml: '',
                strippedIframes: 0,
            },
            {
                id: 1,
                name: 'Seraphina',
                avatar: '/api/plugins/st-lagfix-server/img-proxy?src=%2Fcharacters%2Fsera.png&w=128',
                isUser: false,
                isSystem: false,
                sendDate: '14:02',
                swipeId: 0,
                swipeCount: 2,
                html: '<div class="rp-card"><p><q>Xin chào</q> <em>lữ khách</em> <u>từ xa</u>.</p></div>',
                scopedCss: '.lt-msg[data-mes-id="1"] .rp-card{border:1px solid #fbbf24;padding:8px}',
                reasoningHtml: '',
                strippedIframes: 0,
            },
        ],
        mvu: null,
        quickReplies: [],
        choices: [],
    });

    // Live PC Theme applied to #lt_theme_css with :root[data-theme]{ specificity + bubblechat + #lt_bg_layer
    const themeCssEl = h.document.getElementById('lt_theme_css');
    assert.ok(themeCssEl);
    const cssTxt = themeCssEl.textContent;
    assert.ok(cssTxt.includes(':root[data-theme]{'), `Expected :root[data-theme]{ selector in: ${cssTxt}`);
    assert.ok(cssTxt.includes('--lt-font:"Noto Sans"'), 'Font family up to 200 chars must be preserved');
    assert.ok(cssTxt.includes('--lt-text:#f8fafc'), `Expected --lt-text in: ${cssTxt}`);
    assert.ok(cssTxt.includes('--lt-em:#93c5fd'));
    assert.ok(cssTxt.includes('--lt-quote:#fbbf24'));
    assert.ok(cssTxt.includes('--lt-underline:#86efac'));
    assert.ok(cssTxt.includes('--lt-bot-bg:rgba(20, 28, 44, 0.86)'));
    assert.ok(cssTxt.includes('--lt-bot-solid:rgb('), 'Compact 60-FPS mode must emit pre-blended --lt-bot-solid');
    assert.ok(cssTxt.includes('--lt-user-bg:rgba(30, 41, 59, 0.86)'));
    assert.ok(cssTxt.includes('--lt-user-solid:rgb('), 'Compact 60-FPS mode must emit pre-blended --lt-user-solid');
    assert.ok(cssTxt.includes('--lt-border:rgb('), 'Alpha borderColor must pre-blend to opaque rgb() for 60-FPS WebKit scroll');
    assert.ok(cssTxt.includes('--lt-font-size:16px'));
    assert.ok(cssTxt.includes('/api/plugins/st-lagfix-server/img-proxy?src=%2Fbackgrounds%2Fcastle.png&w=960'));
    assert.ok(cssTxt.includes('background-size:contain'));
    assert.equal(/backdrop-filter/i.test(cssTxt), false);
    assert.equal(h.document.body.dataset.bubblechat, '1');
    assert.equal(h.document.body.dataset.hasBg, '1');
    assert.equal(h.document.body.dataset.fullBg, undefined, 'Full-screen wallpaper defaults off for 60 FPS');

    // Toggle full-screen PC wallpaper on & off via #lt_toggle_full_bg
    const fullBgBtn = h.document.getElementById('lt_toggle_full_bg');
    assert.ok(fullBgBtn);
    fullBgBtn.click();
    assert.equal(h.document.body.dataset.fullBg, '1');
    assert.equal(h.localStorage.getItem('st_lite_full_bg'), '1');
    assert.ok(fullBgBtn.textContent.includes('Đầy màn hình'));
    fullBgBtn.click();
    assert.equal(h.document.body.dataset.fullBg, undefined);
    assert.equal(h.localStorage.getItem('st_lite_full_bg'), '0');
    assert.ok(fullBgBtn.textContent.includes('Gọn (60 FPS)'));

    // Scoped Card CSS populated into #lt_card_css
    const cardCssEl = h.document.getElementById('lt_card_css');
    assert.ok(cardCssEl);
    assert.ok(cardCssEl.textContent.includes('.lt-msg[data-mes-id="1"] .rp-card'));

    // Circular per-message avatars + #floor badge + Copy button on EVERY non-optimistic message
    const feed = h.document.getElementById('lt_feed');
    assert.ok(feed);
    const avatars = feed.querySelectorAll('.lt-msg-avatar');
    assert.equal(avatars.length, 2, 'Both messages should render circular avatar');
    assert.equal(avatars[0].getAttribute('loading'), 'lazy');
    assert.equal(avatars[0].getAttribute('decoding'), 'async');
    // Avatar hides cleanly on load error
    avatars[0].dispatchEvent({ type: 'error', bubbles: false });
    assert.equal(avatars[0].hidden, true);

    const floors = feed.querySelectorAll('.lt-msg-floor');
    assert.equal(floors.length, 2);
    assert.equal(floors[0].textContent, '#0');
    assert.equal(floors[1].textContent, '#1');

    const copyBtns = feed.querySelectorAll('[data-act="copy"]');
    assert.equal(copyBtns.length, 2, 'Copy button must appear on EVERY non-optimistic message');
    copyBtns[1].click();
    await h.flushMicrotasks();
    assert.equal(h.copiedTexts.length, 1);
    assert.ok(h.copiedTexts[0].includes('Xin chào') && h.copiedTexts[0].includes('lữ khách'));
    const toast = h.document.getElementById('lt_toast');
    assert.ok(toast && !toast.hidden && toast.textContent.includes('Đã sao chép tin nhắn'));

    // Menu theme cycle: st -> light -> dark -> st
    const themeBtn = h.document.getElementById('lt_toggle_theme');
    assert.ok(themeBtn);
    themeBtn.click();
    assert.equal(h.localStorage.getItem('st_lite_theme_mode'), 'light');
    assert.equal(h.document.documentElement.dataset.theme, 'light');
    assert.equal(h.document.body.dataset.hasBg, undefined, 'Light override must clear data-has-bg so topbar is not transparent');
    assert.equal(themeCssEl.textContent, '', 'Light override must clear #lt_theme_css');
    themeBtn.click();
    assert.equal(h.localStorage.getItem('st_lite_theme_mode'), 'dark');
    assert.equal(h.document.documentElement.dataset.theme, 'dark');
    themeBtn.click();
    assert.equal(h.localStorage.getItem('st_lite_theme_mode'), 'st');
    assert.ok(themeCssEl.textContent.includes('--lt-quote:#fbbf24'), 'Switching back to PC mode re-applies live PC theme');

    // Layer-2 client CSS defense rejects hostile theme & scopedCss injections
    es.emit('snapshot', {
        chatId: 'chat-parity',
        charId: 3,
        charName: 'Seraphina',
        charAvatar: '',
        totalMessages: 1,
        hasOlder: false,
        oldestId: 0,
        isGenerating: false,
        theme: {
            bodyColor: 'red; @import url(https://evil.test/x.css)',
            emColor: 'javascript:alert(1)',
            underlineColor: 'expression(alert(1))',
            quoteColor: '#ffaa00}body{backdrop-filter:blur(9px)}',
            surfaceBg: '#111827',
            chatTint: 'rgba(0,0,0,0.5)',
            botBg: '#1f2937',
            userBg: '#374151',
            borderColor: '#4b5563',
            fontFamily: 'Arial; @import url(evil);',
            fontSizePx: 15,
            bubblechat: false,
            bgUrl: 'javascript:alert(1)',
            bgFit: 'cover',
            isLight: false,
        },
        messages: [{
            id: 0,
            name: 'Seraphina',
            avatar: '',
            isUser: false,
            isSystem: false,
            sendDate: '14:05',
            swipeId: 0,
            swipeCount: 1,
            html: '<p>Safe</p>',
            scopedCss: '@import url(https://evil.test/pwn.css); body{display:none} .lt-app{display:none} .lt-msg[data-mes-id="0"] + .lt-msg{display:none} .lt-msg[data-mes-id="0"] .bad{position:fixed;backdrop-filter:blur(10px);background:url(javascript:alert(1))} .lt-msg[data-mes-id="0"] .good{color:#38bdf8}',
            reasoningHtml: '',
            strippedIframes: 0,
        }],
        mvu: null,
        quickReplies: [],
        choices: [],
    });

    assert.equal(h.document.body.dataset.bubblechat, '0');
    const secThemeCss = themeCssEl.textContent;
    assert.equal(/@import|javascript:|expression|backdrop-filter|evil\.test/i.test(secThemeCss), false, `Hostile theme CSS leaked: ${secThemeCss}`);
    const secCardCss = cardCssEl.textContent;
    assert.equal(/@import|javascript:|expression|backdrop-filter|position\s*:\s*fixed|evil\.test|body\{|\.lt-app\{|\+\s*\.lt-msg/i.test(secCardCss), false, `Hostile card CSS leaked: ${secCardCss}`);
    assert.ok(secCardCss.includes('.lt-msg[data-mes-id="0"] .good'), 'Safe scoped card CSS must be preserved');

    // + Chat mới button in Switcher Sheet dispatches new_chat, closes sheet, shows toast
    h.document.getElementById('lt_btn_switch')?.click();
    h.document.getElementById('lt_tab_chats')?.click();
    const newChatBtn = h.document.getElementById('lt_btn_new_chat');
    assert.ok(newChatBtn);
    newChatBtn.click();
    await h.flushMicrotasks();
    assert.equal(sentCmds[sentCmds.length - 1].type, 'new_chat');
    assert.equal(h.document.getElementById('lt_switch_sheet')?.classList.contains('is-open'), false);
    assert.ok(toast && !toast.hidden && toast.textContent.includes('Đang tạo đoạn chat mới'));
});

test('V15.1-W2-3 (Optimistic UI Frame-0 & Rollback)', async () => {
    const uiMod = await import('../templates/st-lite-companion-ui.mjs');
    const html = uiMod.renderLiteCompanionPage({ nonce: 'n-w2-3', version: '15.1.0' });
    const scriptSource = uiMod.getLiteClientScriptSource();

    /** @type {any[]} */
    const sentCmds = [];
    /** @type {Array<(res: any) => void>} */
    const pendingFetchResolvers = [];
    let forceNextStatus = 202;

    const h = createLiteHarness({
        html,
        scriptSource,
        fetchImpl: async (url, init) => {
            if (url === '/csrf-token') return { ok: true, status: 200, json: async () => ({ token: 'csrf-opt' }) };
            if (url === '/api/plugins/st-lagfix-server/lite-cmd') {
                const body = JSON.parse(String(init?.body || '{}'));
                sentCmds.push(body);
                const status = forceNextStatus;
                forceNextStatus = 202;
                return await new Promise((resolve) => {
                    pendingFetchResolvers.push(() => resolve({
                        ok: status >= 200 && status < 300,
                        status,
                        json: async () => ({ ok: status >= 200 && status < 300, reqId: body.reqId }),
                    }));
                });
            }
            return { ok: true, status: 200, json: async () => ({ ok: true }) };
        },
    });
    await h.flushMicrotasks();
    const es = h.eventSources[0];

    const emitBaseSnapshot = () => {
        es.emit('snapshot', {
            chatId: 'chat-opt',
            charId: 1,
            charName: 'Iris',
            charAvatar: '',
            totalMessages: 2,
            hasOlder: false,
            oldestId: 0,
            isGenerating: false,
            theme: null,
            messages: [
                { id: 0, name: 'Bạn', avatar: '', isUser: true, isSystem: false, sendDate: '10:00', swipeId: 0, swipeCount: 1, html: '<p>Hi</p>', scopedCss: '', reasoningHtml: '', strippedIframes: 0 },
                { id: 1, name: 'Iris', avatar: '', isUser: false, isSystem: false, sendDate: '10:01', swipeId: 1, swipeCount: 2, html: '<p>Original AI reply</p>', scopedCss: '', reasoningHtml: '', strippedIframes: 0 },
            ],
            mvu: null,
            quickReplies: [{ idx: 0, label: 'Next', title: 'Next' }],
            choices: [{ idx: 0, label: 'Attack' }],
        });
    };
    emitBaseSnapshot();

    const feed = h.document.getElementById('lt_feed');
    const inp = h.document.getElementById('lt_input');
    const sendBtn = h.document.getElementById('lt_send_btn');
    const toast = h.document.getElementById('lt_toast');
    assert.ok(feed && inp && sendBtn && toast);

    // 1) send: Frame-0 optimistic append + safe textContent + input/draft cleared BEFORE fetch settles!
    inp.value = 'Hello <script>alert(1)</script>\nLine 2';
    h.localStorage.setItem('st_lite_draft:chat-opt', inp.value);
    sendBtn.click();

    // Synchronous Frame-0 assertions (before pendingFetchResolvers runs!)
    assert.equal(inp.value, '', 'Frame-0 send must clear #lt_input immediately');
    assert.equal(h.localStorage.getItem('st_lite_draft:chat-opt'), null, 'Frame-0 send must clear draft immediately');
    const optCard = feed.querySelector('[data-optimistic="1"]');
    assert.ok(optCard, 'Frame-0 send must append data-optimistic="1" card immediately');
    assert.ok(optCard.textContent.includes('Đang gửi...'));
    assert.ok(optCard.textContent.includes('<script>alert(1)</script>'));
    assert.equal(optCard.querySelectorAll('script').length, 0, 'Optimistic text must use textContent only');

    // Resolve HTTP 202, then simulate PC cmd_ack failure -> rollback restores text + shows toast!
    const sendReqId1 = sentCmds[sentCmds.length - 1].reqId;
    pendingFetchResolvers.shift()?.();
    await h.flushMicrotasks();
    es.emit('cmd_ack', { reqId: sendReqId1, ok: false, error: 'Host busy' });
    assert.equal(feed.querySelector('[data-optimistic="1"]'), null, 'Rollback must remove optimistic bubble');
    assert.equal(inp.value, 'Hello <script>alert(1)</script>\nLine 2', 'Rollback must restore text to #lt_input');
    assert.equal(h.localStorage.getItem('st_lite_draft:chat-opt'), 'Hello <script>alert(1)</script>\nLine 2');
    assert.ok(!toast.hidden && toast.textContent.includes('Host busy'));

    // Test HTTP 503 rollback too
    forceNextStatus = 503;
    inp.value = 'Offline text';
    sendBtn.click();
    assert.equal(inp.value, '');
    assert.ok(feed.querySelector('[data-optimistic="1"]'));
    pendingFetchResolvers.shift()?.();
    await h.flushMicrotasks();
    assert.equal(feed.querySelector('[data-optimistic="1"]'), null, '503 rollback removes optimistic bubble');
    assert.equal(inp.value, 'Offline text', '503 rollback restores text to #lt_input');
    assert.ok(!toast.hidden && toast.textContent.length > 0);

    // Test successful send reconciles seamlessly on snapshot, while interleaved snapshot before cmd_ack failure still rolls back!
    inp.value = 'Confirmed message';
    sendBtn.click();
    const confirmedReqId = sentCmds[sentCmds.length - 1].reqId;
    assert.ok(feed.querySelector('[data-optimistic="1"]'));
    pendingFetchResolvers.shift()?.();
    await h.flushMicrotasks();
    emitBaseSnapshot();
    assert.equal(feed.querySelector('[data-optimistic="1"]'), null, 'Snapshot reconciles optimistic state');
    es.emit('cmd_ack', { reqId: confirmedReqId, ok: true });

    inp.value = 'Must survive interleaved snapshot';
    sendBtn.click();
    const interleavedReqId = sentCmds[sentCmds.length - 1].reqId;
    assert.equal(inp.value, '');
    pendingFetchResolvers.shift()?.();
    await h.flushMicrotasks();
    emitBaseSnapshot();
    es.emit('cmd_ack', { reqId: interleavedReqId, ok: false, error: 'Interleaved send rejected' });
    assert.equal(inp.value, 'Must survive interleaved snapshot', 'Interleaved snapshot must not wipe in-flight send rollback');
    assert.equal(h.localStorage.getItem('st_lite_draft:chat-opt'), 'Must survive interleaved snapshot');
    assert.ok(!toast.hidden && toast.textContent.includes('Interleaved send rejected'));
    inp.value = '';
    h.localStorage.removeItem('st_lite_draft:chat-opt');

    // 2) swipe: Frame-0 data-busy + in-place counter update + duplicate-click guard + rollback on cmd_ack error
    const swipeNext = feed.querySelector('[data-act="swipe-next"]');
    const latestCard = feed.querySelector('[data-mes-id="1"]');
    assert.ok(swipeNext && latestCard);
    const cmdsBeforeSwipe = sentCmds.length;
    swipeNext.click();
    assert.equal(latestCard.dataset.busy, '1');
    assert.equal(latestCard.querySelector('.lt-swipe-counter')?.textContent, 'Đang tạo...');
    swipeNext.click();
    assert.equal(sentCmds.length, cmdsBeforeSwipe + 1, 'optSwipe must ignore clicks while card is busy');
    const swipeReqId = sentCmds[sentCmds.length - 1].reqId;
    pendingFetchResolvers.shift()?.();
    await h.flushMicrotasks();
    es.emit('cmd_ack', { reqId: swipeReqId, ok: false, error: 'Swipe blocked' });
    assert.equal(latestCard.dataset.busy, undefined);
    assert.equal(latestCard.querySelector('.lt-swipe-counter')?.textContent, '2/2');
    assert.ok(!toast.hidden && toast.textContent.includes('Swipe blocked'));

    // 3) choice_click & qr_click: Frame-0 disabled + busy + rollback on error
    const choiceChip = h.document.querySelector('[data-chip="choice"]');
    const qrChip = h.document.querySelector('[data-chip="qr"]');
    assert.ok(choiceChip && qrChip);
    choiceChip.click();
    assert.equal(choiceChip.disabled, true);
    assert.equal(choiceChip.dataset.busy, '1');
    const choiceReqId = sentCmds[sentCmds.length - 1].reqId;
    pendingFetchResolvers.shift()?.();
    await h.flushMicrotasks();
    es.emit('cmd_ack', { reqId: choiceReqId, ok: false, error: 'Choice gone' });
    assert.equal(choiceChip.disabled, false);
    assert.equal(choiceChip.dataset.busy, undefined);
    assert.ok(!toast.hidden && toast.textContent.includes('Choice gone'));

    qrChip.click();
    assert.equal(qrChip.disabled, true);
    assert.equal(qrChip.dataset.busy, '1');
    const qrReqId = sentCmds[sentCmds.length - 1].reqId;
    pendingFetchResolvers.shift()?.();
    await h.flushMicrotasks();
    es.emit('cmd_ack', { reqId: qrReqId, ok: false, error: 'QR unavailable' });
    assert.equal(qrChip.disabled, false);
    assert.equal(qrChip.dataset.busy, undefined);
    assert.ok(!toast.hidden && toast.textContent.includes('QR unavailable'));

    // 4) edit_last: Frame-0 safe textContent preview + exits edit mode + rollback restores original HTML
    feed.querySelector('[data-act="edit"]')?.click();
    const editArea = feed.querySelector('.lt-edit-area');
    const editSave = feed.querySelector('[data-act="edit-save"]');
    assert.ok(editArea && editSave);
    editArea.value = 'Optimistic edit <img onerror=alert(1)>';
    editSave.click();
    assert.equal(feed.querySelector('.lt-edit-area'), null, 'Edit save exits edit mode at frame 0');
    const editedCard = feed.querySelector('[data-mes-id="1"]');
    assert.ok(editedCard && editedCard.dataset.optimistic === '1');
    const optActionBtns = editedCard.querySelectorAll('.lt-msg-actions .lt-btn');
    assert.ok(optActionBtns.length > 0 && optActionBtns.every((b) => b.disabled), '.lt-msg-actions buttons must be disabled while isOpt is true');
    assert.ok(editedCard.textContent.includes('Optimistic edit <img onerror=alert(1)>'));
    assert.equal(editedCard.querySelectorAll('img').length, 0, 'Optimistic edit uses safe textContent');
    const editReqId = sentCmds[sentCmds.length - 1].reqId;
    pendingFetchResolvers.shift()?.();
    await h.flushMicrotasks();
    es.emit('cmd_ack', { reqId: editReqId, ok: false, error: 'Edit rejected' });
    const restoredCard = feed.querySelector('[data-mes-id="1"]');
    assert.ok(restoredCard && restoredCard.textContent.includes('Original AI reply'));
    assert.equal(restoredCard.dataset.optimistic, undefined);
    assert.ok(!toast.hidden && toast.textContent.includes('Edit rejected'));

    // 5) delete_last: 2-step confirm -> Frame-0 pending-delete + disabled buttons + rollback on error
    const delBtn = feed.querySelector('[data-act="delete"]');
    assert.ok(delBtn);
    delBtn.click(); // step 1: arm confirm
    delBtn.click(); // step 2: execute optimistic delete
    const delCard = feed.querySelector('[data-mes-id="1"]');
    assert.ok(delCard && delCard.dataset.pendingDelete === '1');
    assert.equal(delBtn.disabled, true);
    const delReqId = sentCmds[sentCmds.length - 1].reqId;
    pendingFetchResolvers.shift()?.();
    await h.flushMicrotasks();
    es.emit('cmd_ack', { reqId: delReqId, ok: false, error: 'Delete failed' });
    assert.equal(delCard.dataset.pendingDelete, undefined);
    assert.equal(delBtn.disabled, false);
    assert.ok(!toast.hidden && toast.textContent.includes('Delete failed'));
});

test('V15.1-W2-4 (Interactive Mirror Sheet + Layer-2 Mirror XSS Defense)', async () => {
    const uiMod = await import('../templates/st-lite-companion-ui.mjs');
    const html = uiMod.renderLiteCompanionPage({ nonce: 'n-w2-4', version: '15.1.0' });
    const scriptSource = uiMod.getLiteClientScriptSource();

    /** @type {any[]} */
    const sentCmds = [];
    let nextCmdStatus = 202;
    const h = createLiteHarness({
        html,
        scriptSource,
        fetchImpl: async (url, init) => {
            if (url === '/csrf-token') return { ok: true, status: 200, json: async () => ({ token: 'csrf-mir' }) };
            if (url === '/api/plugins/st-lagfix-server/lite-cmd') {
                const body = JSON.parse(String(init?.body || '{}'));
                sentCmds.push(body);
                const st = nextCmdStatus;
                nextCmdStatus = 202;
                return { ok: st >= 200 && st < 300, status: st, json: async () => ({ ok: st >= 200 && st < 300, reqId: body.reqId }) };
            }
            return { ok: true, status: 200, json: async () => ({ ok: true }) };
        },
    });
    await h.flushMicrotasks();
    const es = h.eventSources[0];

    es.emit('snapshot', {
        chatId: 'chat-mir',
        charId: 1,
        charName: 'HUD Bot',
        charAvatar: '',
        totalMessages: 1,
        hasOlder: false,
        oldestId: 0,
        isGenerating: false,
        theme: null,
        messages: [{
            id: 5,
            name: 'HUD Bot',
            avatar: '',
            isUser: false,
            isSystem: false,
            sendDate: '15:00',
            swipeId: 0,
            swipeCount: 1,
            html: '<p>Status panel:</p><div data-st-lite-stripped="iframe" data-st-iframe-mes="5" data-st-iframe-idx="0" data-st-iframe-title="Quest HUD" data-st-iframe-h="360">Khung tương tác nặng</div>',
            scopedCss: '',
            reasoningHtml: '',
            strippedIframes: 1,
        }],
        mvu: null,
        quickReplies: [],
        choices: [],
    });

    const chip = h.document.querySelector('button.lt-iframe-chip[data-act="mirror-open"]');
    assert.ok(chip, 'Iframe placeholder with mesId/idx must render mirror-open button');
    assert.equal(chip.getAttribute('data-mes-id'), '5');
    assert.equal(chip.getAttribute('data-iframe-idx'), '0');
    assert.ok(chip.textContent.includes('Quest HUD'));

    // Tap chip -> opens #lt_mirror_sheet & sends mirror_open
    chip.click();
    await h.flushMicrotasks();
    const mirrorSheet = h.document.getElementById('lt_mirror_sheet');
    const mirrorStatus = h.document.getElementById('lt_mirror_status');
    const mirrorRoot = h.document.getElementById('lt_mirror_root');
    const mirrorCss = h.document.getElementById('lt_mirror_css');
    assert.ok(mirrorSheet && mirrorStatus && mirrorRoot && mirrorCss);
    assert.equal(mirrorSheet.classList.contains('is-open'), true);
    assert.equal(sentCmds[sentCmds.length - 1].type, 'mirror_open');
    assert.deepEqual(sentCmds[sentCmds.length - 1].payload, { mesId: 5, iframeIdx: 0 });

    // Receive Wave 1 wrapped mirror_resp containing both legitimate interactive controls AND hostile XSS payloads
    const mirrorReqId = sentCmds[sentCmds.length - 1].reqId;
    es.emit('mirror_resp', {
        kind: 'mirror_resp',
        clientId: 'cli-1',
        data: {
            reqId: mirrorReqId,
            mesId: 5,
            iframeIdx: 0,
            title: 'Quest HUD',
            mode: 'dom',
            interactiveCount: 4,
            css: '@import url(https://evil.test/x.css); body{display:none} .lt-app{opacity:0} #lt_mirror_root .hud-bad{position:fixed;backdrop-filter:blur(8px)} #lt_mirror_root .hud-ok{color:#38bdf8;padding:6px}',
            html: [
                '<div class="hud-ok">',
                '<button data-st-m-id="m0" onclick="alert(1)" formaction="javascript:alert(2)">Heal</button>',
                '<input data-st-m-id="m1" type="checkbox" checked>',
                '<select data-st-m-id="m2"><option value="a">A</option><option value="b" selected>B</option></select>',
                '<input data-st-m-id="m3" type="text" value="hero" placeholder="Name">',
                '<input data-st-m-id="m4" type="password" value="secret">',
                '<input data-st-m-id="m5" type="file">',
                '<script>window.pwned=1</script>',
                '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
                '<svg onload="alert(1)"><circle r="10"/></svg>',
                '<form action="https://evil.test"><button formaction="javascript:alert(3)">EvilForm</button></form>',
                '<a href="javascript:alert(4)">BadLink</a>',
                '</div>',
            ].join(''),
        },
    });

    assert.ok(mirrorStatus.textContent.includes('4'), `Status must display interactive count: ${mirrorStatus.textContent}`);
    assert.equal(mirrorRoot.querySelectorAll('iframe').length, 0, '0 <iframe> inside mirror');
    assert.equal(mirrorRoot.querySelectorAll('script').length, 0, '0 <script> inside mirror');
    assert.equal(mirrorRoot.querySelectorAll('svg').length, 0, '0 <svg> inside mirror');
    assert.equal(mirrorRoot.querySelectorAll('form').length, 0, '0 <form> inside mirror');
    assert.equal(mirrorRoot.querySelectorAll('input[type="password"]').length, 0, '0 password inputs inside mirror');
    assert.equal(mirrorRoot.querySelectorAll('input[type="file"]').length, 0, '0 file inputs inside mirror');

    // Verify no on*, formaction, srcdoc, javascript: anywhere in #lt_mirror_root
    for (const el of [mirrorRoot, ...mirrorRoot.querySelectorAll('*')]) {
        for (const attr of el.attributes) {
            assert.equal(/^on/i.test(attr.name), false, `Forbidden attr in mirror: ${attr.name}`);
            assert.notEqual(attr.name, 'formaction');
            assert.notEqual(attr.name, 'srcdoc');
            assert.equal(/javascript:|vbscript:|data:text\/html/i.test(attr.value), false, `Forbidden URI in mirror: ${attr.value}`);
        }
    }

    // Layer-2 mirror CSS strips @import / backdrop-filter / position:fixed / unscoped shell rules while keeping safe rules
    assert.equal(/@import|backdrop-filter|position\s*:\s*fixed|evil\.test|body\{|\.lt-app\{/i.test(mirrorCss.textContent), false);
    assert.ok(mirrorCss.textContent.includes('#lt_mirror_root .hud-ok'));

    // Click button -> sends mirror_act click
    const mBtn = mirrorRoot.querySelector('button[data-st-m-id="m0"]');
    assert.ok(mBtn);
    mBtn.click();
    await h.flushMicrotasks();
    assert.equal(sentCmds[sentCmds.length - 1].type, 'mirror_act');
    assert.deepEqual(sentCmds[sentCmds.length - 1].payload, { mesId: 5, iframeIdx: 0, targetId: 'm0', action: 'click' });

    // Change checkbox -> sends mirror_act change
    const mChk = mirrorRoot.querySelector('input[data-st-m-id="m1"]');
    assert.ok(mChk);
    mChk.checked = false;
    mChk.dispatchEvent({ type: 'change', bubbles: true });
    await h.flushMicrotasks();
    assert.equal(sentCmds[sentCmds.length - 1].type, 'mirror_act');
    assert.deepEqual(sentCmds[sentCmds.length - 1].payload, { mesId: 5, iframeIdx: 0, targetId: 'm1', action: 'change', value: false });

    // Change select -> sends mirror_act change
    const mSel = mirrorRoot.querySelector('select[data-st-m-id="m2"]');
    assert.ok(mSel);
    mSel.value = 'a';
    mSel.dispatchEvent({ type: 'change', bubbles: true });
    await h.flushMicrotasks();
    assert.deepEqual(sentCmds[sentCmds.length - 1].payload, { mesId: 5, iframeIdx: 0, targetId: 'm2', action: 'change', value: 'a' });

    // Input text -> respects isComposing, debounces 180ms, then sends mirror_act input
    const mTxt = mirrorRoot.querySelector('input[data-st-m-id="m3"]');
    assert.ok(mTxt);
    const cmdsBeforeInput = sentCmds.length;
    mTxt.value = 'đang gõ';
    mTxt.dispatchEvent({ type: 'input', bubbles: true, isComposing: true });
    h.flushTimers();
    await h.flushMicrotasks();
    assert.equal(sentCmds.length, cmdsBeforeInput, 'Must ignore mirror input during IME composition');

    mTxt.value = 'Aria';
    mTxt.dispatchEvent({ type: 'input', bubbles: true, isComposing: false });
    assert.equal(sentCmds.length, cmdsBeforeInput, 'Mirror input must debounce before sending');
    h.flushTimers();
    await h.flushMicrotasks();
    assert.equal(sentCmds[sentCmds.length - 1].type, 'mirror_act');
    assert.deepEqual(sentCmds[sentCmds.length - 1].payload, { mesId: 5, iframeIdx: 0, targetId: 'm3', action: 'input', value: 'Aria' });

    // Refresh button sends mirror_open again and handles 503 error status cleanly
    nextCmdStatus = 503;
    h.document.getElementById('lt_mirror_refresh')?.click();
    await h.flushMicrotasks();
    assert.equal(sentCmds[sentCmds.length - 1].type, 'mirror_open');
    assert.ok(mirrorStatus.textContent.includes('HOST_OFFLINE'), `Refresh 503 must update #lt_mirror_status: ${mirrorStatus.textContent}`);
    assert.equal(mirrorStatus.dataset.tone, 'danger');

    h.document.getElementById('lt_mirror_refresh')?.click();
    await h.flushMicrotasks();
    assert.equal(sentCmds[sentCmds.length - 1].type, 'mirror_open');

    // CROSS_ORIGIN_IFRAME error displays helpful error message
    es.emit('mirror_resp', {
        reqId: sentCmds[sentCmds.length - 1].reqId,
        mesId: 5,
        iframeIdx: 0,
        ok: false,
        error: 'CROSS_ORIGIN_IFRAME',
    });
    assert.ok(mirrorStatus.textContent.includes('CROSS_ORIGIN_IFRAME'));

    // Close button sends mirror_close and clears #lt_mirror_css
    h.document.getElementById('lt_mirror_close')?.click();
    await h.flushMicrotasks();
    assert.equal(sentCmds[sentCmds.length - 1].type, 'mirror_close');
    assert.deepEqual(sentCmds[sentCmds.length - 1].payload, { mesId: 5, iframeIdx: 0 });
    assert.equal(mirrorSheet.classList.contains('is-open'), false);
    assert.equal(mirrorCss.textContent, '');
});

test('V15.2-W3: legacy st_lite_theme="dark" migrates to "st" when st_lite_theme_mode is absent while explicit "light" stays "light"', async () => {
    const uiMod = await import('../templates/st-lite-companion-ui.mjs');
    const html = uiMod.renderLiteCompanionPage({ nonce: 'n-mig', version: '15.2.0' });
    const scriptSource = uiMod.getLiteClientScriptSource();

    const hDark = createLiteHarness({
        html,
        scriptSource,
        storageInit: { st_lite_theme: 'dark' },
        fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ token: 'csrf-1' }) }),
    });
    await hDark.flushMicrotasks();
    assert.equal(hDark.document.documentElement.dataset.themeMode, 'st');
    assert.equal(hDark.localStorage.getItem('st_lite_theme_mode'), 'st');

    const hLight = createLiteHarness({
        html,
        scriptSource,
        storageInit: { st_lite_theme: 'light' },
        fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ token: 'csrf-1' }) }),
    });
    await hLight.flushMicrotasks();
    assert.equal(hLight.document.documentElement.dataset.themeMode, 'light');
    assert.equal(hLight.document.documentElement.dataset.theme, 'light');
});

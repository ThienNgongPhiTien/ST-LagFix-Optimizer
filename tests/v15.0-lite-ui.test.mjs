// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import EventEmitter from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { CORE_PATCH_SIDECARS } from '../modules/core-patch-specs.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Lightweight deterministic DOM + HTML5-subset DOMParser harness for testing the real shipped /lite client script.
 */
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
                if (prop === 'setProperty') {
                    return (k, v) => { target[String(k)] = String(v); };
                }
                if (prop === 'removeProperty') {
                    return (k) => { delete target[String(k)]; };
                }
                if (prop === 'getPropertyValue') {
                    return (k) => target[String(k)] || '';
                }
                return target[String(prop)] || '';
            },
            set(target, prop, val) {
                target[String(prop)] = String(val ?? '');
                return true;
            },
        });
        this.classList = new MockClassList(this);
        this.value = '';
        this.disabled = false;
        this.open = false;
        this.scrollTop = 0;
        this.scrollHeight = 400;
        this.clientHeight = 400;
        this._innerHtmlAssigns = 0;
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
    get id() {
        return this._attrs.get('id') || '';
    }
    set id(v) {
        this._attrs.set('id', String(v));
    }
    get className() {
        return this._attrs.get('class') || '';
    }
    set className(v) {
        if (!v) this._attrs.delete('class');
        else this._attrs.set('class', String(v));
    }
    get hidden() {
        return this._attrs.has('hidden');
    }
    set hidden(v) {
        if (v) this._attrs.set('hidden', '');
        else this._attrs.delete('hidden');
    }
    get href() {
        return this._attrs.get('href') || '';
    }
    set href(v) {
        this._attrs.set('href', String(v));
    }
    get src() {
        return this._attrs.get('src') || '';
    }
    set src(v) {
        this._attrs.set('src', String(v));
    }
    get alt() {
        return this._attrs.get('alt') || '';
    }
    set alt(v) {
        this._attrs.set('alt', String(v));
    }
    get type() {
        return this._attrs.get('type') || '';
    }
    set type(v) {
        this._attrs.set('type', String(v));
    }
    get attributes() {
        return [...this._attrs.entries()].map(([name, value]) => ({ name, value }));
    }
    get children() {
        return this.childNodes.filter((n) => n.nodeType === 1);
    }
    get innerHTML() {
        return serializeChildren(this);
    }
    set innerHTML(_v) {
        this._innerHtmlAssigns++;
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
    }
    /** @param {string} name */
    removeAttribute(name) {
        const key = String(name).toLowerCase();
        this._attrs.delete(key);
        if (key === 'open') this.open = false;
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
    matches(sel) {
        return matchesSimpleSelector(this, sel);
    }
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
    querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
    }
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

/**
 * Minimal faithful HTML parser for MockDOMParser and booting rendered HTML shell.
 * @param {string} html
 * @returns {MockElement}
 */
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
 * Boots the real rendered /lite HTML and client script in an isolated vm sandbox.
 * @param {{
 *   html: string,
 *   scriptSource: string,
 *   hash?: string,
 *   storageInit?: Record<string, string>,
 *   fetchImpl?: (url: string, init?: any) => Promise<any>,
 * }} opts
 */
function createLiteHarness({ html, scriptSource, hash = '', storageInit = {}, fetchImpl }) {
    const parsedShell = parseHtmlToElement(html);
    const htmlEl = parsedShell.querySelector('html') || new MockElement('html');
    const bodyEl = parsedShell.querySelector('body') || new MockElement('body');
    const docListeners = new Map();
    const winListeners = new Map();
    let visibilityState = 'visible';

    const document = {
        documentElement: htmlEl,
        body: bodyEl,
        get visibilityState() { return visibilityState; },
        set visibilityState(v) { visibilityState = v; },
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

    /** @type {Array<{ url: string, closed: boolean, readyState: number, emit: (type: string, data: any) => void, triggerError: () => void }>} */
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
        triggerError() {
            if (this.closed) return;
            const set = this._listeners.get('error');
            if (set) for (const fn of Array.from(set)) fn({ type: 'error' });
        }
        close() {
            this.closed = true;
            this.readyState = 2;
        }
    }
    MockEventSource.CONNECTING = 0;
    MockEventSource.OPEN = 1;
    MockEventSource.CLOSED = 2;

    /** @type {Array<{ url: string, init: any }>} */
    const fetchCalls = [];
    const defaultFetch = async (url, init) => {
        fetchCalls.push({ url, init });
        if (fetchImpl) return await fetchImpl(url, init);
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };

    /** @type {Array<{ state: any, title: string, url: string }>} */
    const replaceStateCalls = [];
    const locationObj = {
        pathname: '/api/plugins/st-lagfix-server/lite',
        hash,
        href: `http://192.168.1.10:8000/api/plugins/st-lagfix-server/lite${hash}`,
        origin: 'http://192.168.1.10:8000',
    };
    const historyObj = {
        replaceState(state, title, url) {
            replaceStateCalls.push({ state, title, url });
            const str = String(url || '');
            const hashIdx = str.indexOf('#');
            locationObj.hash = hashIdx === -1 ? '' : str.slice(hashIdx);
            locationObj.pathname = hashIdx === -1 ? str : str.slice(0, hashIdx);
        },
    };

    const vvListeners = new Map();
    const visualViewport = {
        height: 844,
        offsetTop: 0,
        addEventListener(t, fn) {
            if (!vvListeners.has(t)) vvListeners.set(t, new Set());
            vvListeners.get(t).add(fn);
        },
        dispatch(t) {
            const set = vvListeners.get(t);
            if (set) for (const fn of Array.from(set)) fn({ type: t });
        },
    };

    let setIntervalCalls = 0;
    let rafCalls = 0;
    /** @type {Map<number, Function>} */
    const pendingTimers = new Map();
    let timerId = 1;

    const windowObj = {
        document,
        localStorage,
        location: locationObj,
        history: historyObj,
        EventSource: MockEventSource,
        DOMParser: MockDOMParser,
        URL,
        fetch: defaultFetch,
        visualViewport,
        Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
        addEventListener: (t, fn) => {
            if (!winListeners.has(t)) winListeners.set(t, new Set());
            winListeners.get(t).add(fn);
        },
        removeEventListener: (t, fn) => winListeners.get(t)?.delete(fn),
        dispatchEvent: (evt) => {
            const set = winListeners.get(evt.type);
            if (set) for (const fn of Array.from(set)) fn(evt);
        },
        requestAnimationFrame: (fn) => {
            rafCalls++;
            fn(16);
            return rafCalls;
        },
        setTimeout: (fn, _ms) => {
            const id = timerId++;
            pendingTimers.set(id, fn);
            return id;
        },
        clearTimeout: (id) => {
            pendingTimers.delete(id);
        },
        setInterval: () => {
            setIntervalCalls++;
            throw new Error('IDLE TIMER VIOLATION: setInterval is forbidden in /lite');
        },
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
        for (const [, fn] of list) fn();
    };

    return {
        document,
        window: windowObj,
        localStorage,
        store,
        eventSources,
        fetchCalls,
        replaceStateCalls,
        visualViewport,
        getSetIntervalCalls: () => setIntervalCalls,
        getRafCalls: () => rafCalls,
        flushMicrotasks,
        flushTimers,
    };
}

test('V15.0-UI-1: Exports, PolyForm header, <72 KB asset budget, CSP nonce escaping, zero forbidden CSS/globals, sidecar/jsconfig/plugin wiring', async () => {
    const uiMod = await import('../templates/st-lite-companion-ui.mjs');
    assert.equal(uiMod.LITE_UI_MAX_BYTES, 72 * 1024);
    assert.equal(typeof uiMod.renderLiteCompanionPage, 'function');
    assert.equal(typeof uiMod.getLiteCompanionAssetBytes, 'function');
    assert.equal(typeof uiMod.getLiteClientScriptSource, 'function');

    const src = fs.readFileSync(path.join(REPO_ROOT, 'templates/st-lite-companion-ui.mjs'), 'utf8');
    assert.ok(src.startsWith('// @ts-check'), 'Must start with // @ts-check');
    assert.ok(src.includes('PolyForm Strict License 1.0.0'), 'Must carry PolyForm header');

    const assetBytes = uiMod.getLiteCompanionAssetBytes();
    assert.ok(assetBytes > 8 * 1024, `Asset suspiciously small (${assetBytes} B)`);
    assert.ok(assetBytes < uiMod.LITE_UI_MAX_BYTES, `Asset exceeds 72 KB hard cap: ${assetBytes} B`);

    const scriptSrc = uiMod.getLiteClientScriptSource();
    const parsedScript = new vm.Script(scriptSrc);
    assert.ok(parsedScript);
    assert.equal(/\bsetInterval\s*\(/.test(scriptSrc), false, 'Client script must have 0 setInterval');
    assert.equal(/\beval\s*\(/.test(scriptSrc), false, 'Client script must have 0 eval');
    assert.equal(/\bnew\s+Function\b/.test(scriptSrc), false, 'Client script must have 0 new Function');
    assert.equal(/__ST_[A-Z0-9_]+__/.test(scriptSrc), false, 'Client script must have 0 __ST_*__ globals');
    assert.equal(/\.innerHTML\s*=/.test(scriptSrc), false, 'Client script must never assign .innerHTML');

    const html = uiMod.renderLiteCompanionPage({ nonce: 'TestNonce123+/=', version: '15.0.0' });
    assert.ok(html.includes('<style nonce="TestNonce123+/=">'));
    assert.ok(html.includes('<script nonce="TestNonce123+/=">'));
    assert.equal(/backdrop-filter/i.test(html), false, 'Must have 0 backdrop-filter');
    assert.equal(/transition\s*:\s*all\b/i.test(html), false, 'Must have 0 transition: all');
    assert.equal(/user-scalable\s*=\s*no|maximum-scale\s*=\s*1/i.test(html), false, 'Must not block pinch-zoom');
    assert.ok(html.includes('viewport-fit=cover'));
    assert.ok(html.includes('prefers-reduced-motion'));
    assert.ok(html.includes('safe-area-inset-top'));
    assert.ok(html.includes('safe-area-inset-bottom'));
    assert.ok(html.includes('--lt-vv-height'));
    assert.ok(html.includes('.lt-reasoning summary{cursor:pointer;font-weight:600;min-height:44px;'));
    assert.ok(html.includes('.lt-qr-toggle{min-height:44px;'));
    assert.ok(html.includes('.lt-mvu-group summary{cursor:pointer;font-weight:600;font-size:14px;min-height:44px;'));
    assert.ok(html.includes('id="lt_avatar" class="lt-avatar" width="32" height="32" loading="lazy" decoding="async"'));
    assert.ok(html.includes('#0b111c') && html.includes('#121a29') && html.includes('#182336') && html.includes('#38bdf8'));
    assert.ok(html.includes('#f1f5f9') && html.includes('#0284c7'));
    assert.equal(/<(?:script|link)\b[^>]+(?:https?:)?\/\//i.test(html), false, 'Zero external script/stylesheet URLs');
    assert.equal(/@import\s+/i.test(html), false, 'Zero CSS @import');

    // Escapes hostile nonce and version without </script> breakout
    const hostileHtml = uiMod.renderLiteCompanionPage({
        nonce: 'abc"><script>alert(1)</script>',
        version: '15.0.0</script><img src=x>',
    });
    assert.equal(hostileHtml.includes('abc"><script>'), false);
    assert.equal(hostileHtml.includes('15.0.0</script>'), false);

    // Sidecar spec & jsconfig.json wiring
    const pluginSidecars = CORE_PATCH_SIDECARS.patch_v10_server_plugin;
    assert.ok(
        pluginSidecars.some(([tpl, dst]) => tpl === 'templates/st-lite-companion-ui.mjs' && dst === 'plugins/st-lagfix-server/st-lite-companion-ui.mjs'),
        'CORE_PATCH_SIDECARS.patch_v10_server_plugin must deploy st-lite-companion-ui.mjs',
    );
    const jsconfig = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'jsconfig.json'), 'utf8'));
    assert.ok(jsconfig.include.includes('templates/st-lite-companion-ui.mjs'), 'jsconfig.json must include templates/st-lite-companion-ui.mjs');

    // Server plugin wires renderLiteCompanionPage into GET /lite by default
    const pluginMod = await import('../templates/st-v10-server-plugin.mjs');
    const getRoutes = new Map();
    const postRoutes = new Map();
    const router = {
        get: (p, h) => getRoutes.set(p, h),
        post: (p, h) => postRoutes.set(p, h),
    };
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-lite-ui-plugin-'));
    try {
        await pluginMod.init(router, { serverDirectory: tmpDir });
        const liteHandler = getRoutes.get('/lite');
        assert.ok(liteHandler, 'Plugin must mount GET /lite');
        const req = /** @type {any} */ (new EventEmitter());
        req.headers = {};
        req.socket = { remoteAddress: '192.168.1.25', localPort: 8000 };
        const resHeaders = new Map();
        let bodyText = '';
        const res = {
            statusCode: 200,
            setHeader: (k, v) => resHeaders.set(String(k).toLowerCase(), v),
            getHeader: (k) => resHeaders.get(String(k).toLowerCase()),
            status(c) { this.statusCode = c; return this; },
            end(chunk) { bodyText += String(chunk || ''); return this; },
        };
        await liteHandler(req, res);
        assert.equal(res.statusCode, 200);
        const csp = String(resHeaders.get('content-security-policy') || '');
        const m = csp.match(/script-src 'nonce-([^']+)'/);
        assert.ok(m, 'CSP must include nonce');
        assert.ok(bodyText.includes(`<script nonce="${m[1]}">`), 'GET /lite must render full companion page with matching nonce');
        assert.ok(bodyText.includes('id="lt_input"'), 'GET /lite must serve the real Lite Companion UI, not the minimal fallback');
    } finally {
        await pluginMod.exit();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('V15.0-UI-2: Layer 2 DOMParser XSS sanitizer neutralizes all 12 vectors, wraps tables, preserves details, renders stripped iframe chip, external image toggle & safe MVU tree', async () => {
    const uiMod = await import('../templates/st-lite-companion-ui.mjs');
    const html = uiMod.renderLiteCompanionPage({ nonce: 'n1', version: '15.0.0' });
    const scriptSource = uiMod.getLiteClientScriptSource();

    const h = createLiteHarness({
        html,
        scriptSource,
        fetchImpl: async (url) => {
            if (url === '/csrf-token') return { ok: true, status: 200, json: async () => ({ token: 'csrf-1' }) };
            return { ok: true, status: 200, json: async () => ({ ok: true }) };
        },
    });
    await h.flushMicrotasks();
    assert.equal(h.eventSources.length, 1);

    const hostileHtml = [
        '<p style="color:#38bdf8; position:fixed; background-color:/*comment*/blue; font-size:\\65xpression(1); opacity:1}body{display:none; background-image:url(javascript:alert(1)); width:expression(alert(1))">SafeText</p>',
        '<script>window.pwn=1</script>',
        '<img src="https://cdn.example.com/ext.jpg" onerror="alert(1)" alt="ext">',
        '<img src="/api/plugins/st-lagfix-server/img-proxy?src=%2Fuser%2Fimages%2Fa.png&w=768" alt="local-proxy">',
        '<img src="/api/plugins/st-lagfix-server/lite-media?h=0123456789abcdef0123456789abcdef" alt="local-media">',
        '<img src="/thumbnail?type=avatar&file=a.png" alt="local-thumb">',
        '<img src="/characters/a.png" alt="local-char">',
        '<img src="/user/images/a.png" alt="local-user">',
        '<img src="/User%20Avatars/u.png" alt="local-avatar">',
        '<img src="data:text/html,<script>alert(1)</script>" alt="bad-data">',
        '<svg onload="alert(1)"><script>alert(2)</script></svg>',
        '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
        '<div data-st-lite-stripped="iframe">heavy</div>',
        '<a href="javascript:alert(1)">BadJsLink</a>',
        '<a href="data:text/html,<script>alert(1)</script>">BadDataLink</a>',
        '<a href="/\\evil.example/phish">BadBackslashLink</a>',
        '<a href="https://example.com/ok">GoodLink</a>',
        '<style>@import url(https://evil.test/x.css); body{display:none}</style>',
        '<math><mtext><img src="x" onerror="alert(1)"></mtext></math>',
        '<form action="https://evil.test"><button formaction="javascript:alert(1)">Submit</button></form>',
        '<table><thead><tr><th>Col</th></tr></thead><tbody><tr><td>Val</td></tr></tbody></table>',
        '<details><summary>More</summary><p>DetailBody</p></details>',
    ].join('');

    const mvuData = Object.create(null);
    mvuData.HP = { current: 75, max: 100 };
    mvuData.MP = '40/80';
    mvuData.Trust = 88;
    mvuData.Bio = '<script>alert("mvu")</script>';
    mvuData.toString = 'LegitimateToStringValue';
    mvuData.Inventory = [{ Name: 'Sword', Qty: 1 }, { Name: 'Potion', Qty: 3 }];
    mvuData.Nested = { Mood: 'Calm' };
    Object.defineProperty(mvuData, '__proto__', { value: { polluted: true }, enumerable: true });
    Object.defineProperty(mvuData, 'constructor', { value: 'evil', enumerable: true });
    Object.defineProperty(mvuData, 'prototype', { value: 'evil2', enumerable: true });

    h.eventSources[0].emit('snapshot', {
        chatId: 'chat-1',
        charId: 1,
        charName: 'Aria',
        charAvatar: '/api/plugins/st-lagfix-server/img-proxy?src=%2Fcharacters%2Faria.png&w=128',
        totalMessages: 1,
        hasOlder: false,
        oldestId: 0,
        isGenerating: false,
        messages: [{
            id: 0,
            name: 'Aria',
            isUser: false,
            isSystem: false,
            sendDate: '12:00',
            swipeId: 0,
            swipeCount: 2,
            html: hostileHtml,
            reasoningHtml: '<p>Step 1</p><script>alert(9)</script>',
            strippedIframes: 1,
        }],
        mvu: { floorIndex: 0, data: mvuData },
        quickReplies: [],
        choices: [],
    });

    const feed = h.document.getElementById('lt_feed');
    assert.ok(feed);
    assert.equal(feed.querySelectorAll('script').length, 0, '0 <script> in feed');
    assert.equal(feed.querySelectorAll('iframe').length, 0, '0 live <iframe> in feed');
    assert.equal(feed.querySelectorAll('svg').length, 0, '0 <svg> in feed');
    assert.equal(feed.querySelectorAll('math').length, 0, '0 <math> in feed');
    assert.equal(feed.querySelectorAll('style').length, 0, '0 <style> in feed');
    assert.equal(feed.querySelectorAll('form').length, 0, '0 <form> in feed');

    // No on*, formaction, srcdoc, javascript:, data:text/html anywhere in message body
    const msgBody = feed.querySelector('.lt-msg-body');
    assert.ok(msgBody);
    const allEls = [msgBody, ...msgBody.querySelectorAll('*')];
    for (const el of allEls) {
        for (const attr of el.attributes) {
            assert.equal(/^on/i.test(attr.name), false, `Disallowed event attr: ${attr.name}`);
            assert.notEqual(attr.name, 'formaction');
            assert.notEqual(attr.name, 'srcdoc');
            assert.equal(/javascript:/i.test(attr.value), false, `Disallowed javascript: in ${attr.name}=${attr.value}`);
            assert.equal(/data:text\/html/i.test(attr.value), false, `Disallowed data:text/html in ${attr.name}=${attr.value}`);
            assert.equal(/expression\s*\(/i.test(attr.value), false, `Disallowed CSS expression in ${attr.value}`);
            assert.equal(/position\s*:/i.test(attr.value), false, `Disallowed CSS position in ${attr.value}`);
        }
    }

    // Safe inline style preserved while CSS escape/comment/brace/dangerous declarations stripped
    const safeP = msgBody.querySelector('p');
    assert.ok(safeP && safeP.textContent.includes('SafeText'));
    const safeStyle = String(safeP.getAttribute('style') || '');
    assert.ok(safeStyle.includes('color:#38bdf8'));
    assert.equal(/\/\*|\\|\{|\}|background-color|font-size|opacity/i.test(safeStyle), false, `CSS bypass must be stripped: ${safeStyle}`);

    // Safe link kept with rel=noopener noreferrer; /\ relative-host bypass stripped
    const goodLink = msgBody.querySelectorAll('a').find((a) => a.getAttribute('href') === 'https://example.com/ok');
    assert.ok(goodLink);
    assert.ok(String(goodLink.getAttribute('rel') || '').includes('noopener'));
    const badSlashLink = msgBody.querySelectorAll('a').find((a) => a.textContent.includes('BadBackslashLink'));
    assert.ok(badSlashLink && badSlashLink.getAttribute('href') === null, '/\\ href must be stripped');

    // Table wrapped in .lt-table-scroll
    const scrollWrap = msgBody.querySelector('.lt-table-scroll');
    assert.ok(scrollWrap && scrollWrap.querySelector('table'), 'Tables must be wrapped in .lt-table-scroll');

    // Details & collapsed reasoning preserved
    assert.ok(msgBody.querySelector('details summary')?.textContent.includes('More'));
    const reasoning = feed.querySelector('details.lt-reasoning');
    assert.ok(reasoning && reasoning.textContent.includes('Suy luận') && reasoning.textContent.includes('Step 1'));
    assert.equal(reasoning.querySelectorAll('script').length, 0);

    // Stripped iframe chip present
    const iframeChip = msgBody.querySelector('.lt-iframe-chip');
    assert.ok(iframeChip && iframeChip.textContent.includes('Khung tương tác nặng'));
    assert.ok(iframeChip.querySelector('a[href="/"]'));

    // Images have loading="lazy" decoding="async", bad data:text/html img rejected
    const imgsBefore = msgBody.querySelectorAll('img');
    assert.equal(imgsBefore.length, 7, '6 local images + 1 external https image kept when hideExternalImages is off');
    for (const img of imgsBefore) {
        assert.equal(img.getAttribute('loading'), 'lazy');
        assert.equal(img.getAttribute('decoding'), 'async');
    }

    // Toggle hideExternalImages -> replaces external https:// img with clickable badge, keeps all 6 local images
    const hideExtBtn = h.document.getElementById('lt_toggle_ext_img');
    assert.ok(hideExtBtn);
    hideExtBtn.click();
    assert.equal(h.localStorage.getItem('st_lite_hide_ext_img'), '1');

    const msgBodyAfter = feed.querySelector('.lt-msg-body');
    assert.ok(msgBodyAfter);
    const imgsAfter = msgBodyAfter.querySelectorAll('img');
    assert.equal(imgsAfter.length, 6, 'All 6 local image roots must remain as <img>');
    const extBadge = msgBodyAfter.querySelector('.lt-ext-img-badge');
    assert.ok(extBadge && extBadge.textContent.includes('[Ảnh ngoài — chạm để mở]'));
    assert.equal(extBadge.getAttribute('href'), 'https://cdn.example.com/ext.jpg');

    // Open MVU Sheet & verify textContent-only safe rendering + prototype key skip + progress bars + table + search
    const mvuBtn = h.document.getElementById('lt_btn_mvu');
    assert.ok(mvuBtn);
    mvuBtn.click();
    const mvuBody = h.document.getElementById('lt_mvu_body');
    assert.ok(mvuBody);
    assert.equal(mvuBody.querySelectorAll('script').length, 0);
    assert.ok(mvuBody.textContent.includes('<script>alert("mvu")</script>'), 'Raw script in MVU must render harmlessly as textContent');
    assert.ok(mvuBody.textContent.includes('LegitimateToStringValue'), 'Legitimate MVU key named toString must be preserved');
    assert.equal(mvuBody.textContent.includes('__proto__'), false);
    assert.equal(mvuBody.textContent.includes('constructor'), false);
    assert.equal(mvuBody.textContent.includes('prototype'), false);
    assert.ok(mvuBody.querySelectorAll('.lt-mvu-bar').length >= 3, 'Should render progress bars for cur/max, "40/80", and 0..100');
    assert.ok(mvuBody.querySelector('table'), 'Should render compact table for array of objects');

    // MVU search filter
    const mvuSearch = h.document.getElementById('lt_mvu_search');
    assert.ok(mvuSearch);
    mvuSearch.value = 'Sword';
    mvuSearch.dispatchEvent({ type: 'input' });
    assert.ok(mvuBody.textContent.includes('Sword'));
    assert.equal(mvuBody.textContent.includes('Calm'), false);
});

test('V15.0-UI-3: Pairing flow (#t= strip, PIN_REQUIRED preserving pairToken, 401/429 inline Vietnamese errors, revoked & host_status)', async () => {
    const uiMod = await import('../templates/st-lite-companion-ui.mjs');
    const html = uiMod.renderLiteCompanionPage({ nonce: 'n2', version: '15.0.0' });
    const scriptSource = uiMod.getLiteClientScriptSource();

    let csrfCallCount = 0;
    let pairAttempt = 0;
    /** @type {any[]} */
    const pairBodies = [];
    /** @type {string[]} */
    const pairCsrfHeaders = [];
    const h = createLiteHarness({
        html,
        scriptSource,
        hash: '#t=secretPairToken99',
        fetchImpl: async (url, init) => {
            if (url === '/csrf-token') {
                csrfCallCount++;
                return { ok: true, status: 200, json: async () => ({ token: `csrf-pair-${csrfCallCount}` }) };
            }
            if (url === '/api/plugins/st-lagfix-server/lite-pair') {
                pairAttempt++;
                const body = JSON.parse(String(init?.body || '{}'));
                pairBodies.push(body);
                pairCsrfHeaders.push(String(init?.headers?.['X-CSRF-Token'] || ''));
                if (pairAttempt === 1) {
                    return { ok: false, status: 403, json: async () => ({ ok: false, error: 'CSRF mismatch' }) };
                }
                if (pairAttempt === 2) {
                    return { ok: false, status: 401, json: async () => ({ ok: false, error: 'PIN_REQUIRED', pinRequired: true }) };
                }
                if (pairAttempt === 3) {
                    return { ok: false, status: 401, json: async () => ({ ok: false, error: 'Invalid PIN', pinRequired: true }) };
                }
                if (pairAttempt === 4) {
                    return { ok: false, status: 429, json: async () => ({ ok: false, error: 'Too many pairing attempts', retryAfter: 30 }) };
                }
                return { ok: true, status: 200, json: async () => ({ ok: true, epoch: 1, hostOnline: true }) };
            }
            return { ok: true, status: 200, json: async () => ({ ok: true }) };
        },
    });
    await h.flushMicrotasks();

    // Token stripped from URL bar immediately
    assert.equal(h.replaceStateCalls.length, 1);
    assert.equal(h.replaceStateCalls[0].url, '/api/plugins/st-lagfix-server/lite');
    assert.equal(h.window.location.hash, '');

    // First pair got 403 CSRF -> refreshed CSRF and retried once preserving pairToken, then got PIN_REQUIRED
    assert.deepEqual(pairBodies[0], { pairToken: 'secretPairToken99' });
    assert.deepEqual(pairBodies[1], { pairToken: 'secretPairToken99' });
    assert.equal(pairCsrfHeaders[0], 'csrf-pair-1');
    assert.equal(pairCsrfHeaders[1], 'csrf-pair-2');
    const pairSheet = h.document.getElementById('lt_pair_sheet');
    assert.ok(pairSheet && pairSheet.classList.contains('is-open'), 'PIN_REQUIRED must open Pairing sheet');
    const pairCloseBtn = h.document.getElementById('lt_pair_close');
    assert.ok(pairCloseBtn && pairCloseBtn.hidden, 'Pairing sheet close button must be hidden while needsPairing');
    pairCloseBtn.click();
    assert.equal(pairSheet.classList.contains('is-open'), true, 'Cannot dismiss Pairing sheet while needsPairing');
    assert.equal(h.eventSources.length, 0, 'Must not open EventSource before pairing succeeds');

    const pinInput = h.document.getElementById('lt_pin_input');
    const pairSubmit = h.document.getElementById('lt_pair_submit');
    const pairError = h.document.getElementById('lt_pair_error');
    assert.ok(pinInput && pairSubmit && pairError);
    assert.equal(pinInput.getAttribute('inputmode'), 'numeric');
    assert.equal(pinInput.getAttribute('autocomplete'), 'one-time-code');

    // Wrong PIN -> inline Vietnamese error
    pinInput.value = '000000';
    pairSubmit.click();
    await h.flushMicrotasks();
    assert.deepEqual(pairBodies[2], { pairToken: 'secretPairToken99', pin: '000000' });
    assert.ok(pairError.textContent.length > 0 && /PIN/i.test(pairError.textContent));

    // 429 rate limit -> inline Vietnamese error
    pinInput.value = '111111';
    pairSubmit.click();
    await h.flushMicrotasks();
    assert.ok(pairError.textContent.length > 0 && /thử lại|nhiều/i.test(pairError.textContent));

    // Correct PIN -> succeeds, closes sheet, opens EventSource
    pinInput.value = '123456';
    pairSubmit.click();
    await h.flushMicrotasks();
    assert.deepEqual(pairBodies[4], { pairToken: 'secretPairToken99', pin: '123456' });
    assert.equal(pairSheet.classList.contains('is-open'), false);
    assert.equal(h.eventSources.length, 1);

    // host_status offline updates banner
    h.eventSources[0].emit('host_status', { online: false });
    const banner = h.document.getElementById('lt_banner');
    assert.ok(banner && !banner.hidden && banner.textContent.includes('ngoại tuyến'));

    // event: revoked closes EventSource and opens Pairing sheet with required Vietnamese text
    h.eventSources[0].emit('revoked', { reason: 'revoked' });
    assert.equal(h.eventSources[0].closed, true);
    assert.equal(pairSheet.classList.contains('is-open'), true);
    assert.ok(pairError.textContent.includes('Phiên đã bị ngắt từ PC — quét lại mã QR'));
});

test('V15.0-UI-4: Streaming delta, load_older pagination, swipe/regen/inline-edit/2-step delete, QR/choices & Card/Chat switcher', async () => {
    const uiMod = await import('../templates/st-lite-companion-ui.mjs');
    const html = uiMod.renderLiteCompanionPage({ nonce: 'n3', version: '15.0.0' });
    const scriptSource = uiMod.getLiteClientScriptSource();

    /** @type {any[]} */
    const sentCmds = [];
    const h = createLiteHarness({
        html,
        scriptSource,
        fetchImpl: async (url, init) => {
            if (url === '/csrf-token') return { ok: true, status: 200, json: async () => ({ token: 'csrf-cmd' }) };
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
    es.emit('snapshot', {
        chatId: 'c1',
        charId: 2,
        charName: 'Nova',
        charAvatar: '',
        totalMessages: 5,
        hasOlder: true,
        oldestId: 3,
        isGenerating: false,
        messages: [
            { id: 3, name: 'You', isUser: true, isSystem: false, sendDate: '10:00', swipeId: 0, swipeCount: 1, html: '<p>Hi</p>', reasoningHtml: '', strippedIframes: 0 },
            { id: 4, name: 'Nova', isUser: false, isSystem: false, sendDate: '10:01', swipeId: 1, swipeCount: 3, html: '<p>Hello</p>', reasoningHtml: '', strippedIframes: 0 },
        ],
        mvu: { floorIndex: 4, data: { HP: 50 } },
        quickReplies: [{ idx: 0, label: 'Continue', title: 'Continue story' }],
        choices: [{ idx: 0, label: 'Open Door' }],
    });

    // Load older
    const olderBtn = h.document.getElementById('lt_load_older');
    assert.ok(olderBtn && !olderBtn.hidden);
    olderBtn.click();
    await h.flushMicrotasks();
    assert.equal(sentCmds[sentCmds.length - 1].type, 'load_older');
    assert.equal(sentCmds[sentCmds.length - 1].payload.beforeId, 3);

    es.emit('page_resp', {
        reqId: sentCmds[sentCmds.length - 1].reqId,
        chatId: 'c1',
        hasOlder: false,
        oldestId: 2,
        messages: [
            { id: 2, name: 'Nova', isUser: false, isSystem: false, sendDate: '09:59', swipeId: 0, swipeCount: 1, html: '<p>OlderMsg</p>', reasoningHtml: '', strippedIframes: 0 },
        ],
    });
    assert.ok(h.document.getElementById('lt_feed')?.textContent.includes('OlderMsg'));
    assert.equal(olderBtn.hidden, true);

    // In-place delta streaming updates ONLY target message card without rebuilding sibling DOM nodes
    const feedBeforeDelta = h.document.getElementById('lt_feed');
    assert.ok(feedBeforeDelta);
    const siblingCardBefore = feedBeforeDelta.querySelector('[data-mes-id="3"]');
    const targetCardBefore = feedBeforeDelta.querySelector('[data-mes-id="4"]');
    assert.ok(siblingCardBefore && targetCardBefore);

    es.emit('delta', {
        chatId: 'c1',
        mesId: 4,
        seq: 10,
        html: '<p>Streaming...</p>',
        reasoningHtml: '<p>Thinking...</p>',
        isStreaming: true,
        mvuPatch: { HP: 90, __proto__: { bad: 1 } },
    });
    assert.strictEqual(feedBeforeDelta.querySelector('[data-mes-id="3"]'), siblingCardBefore, 'In-place delta must NOT rebuild sibling message cards');
    assert.strictEqual(feedBeforeDelta.querySelector('[data-mes-id="4"]'), targetCardBefore, 'In-place delta must reuse target message card');
    assert.ok(targetCardBefore.textContent.includes('Streaming...'));
    assert.ok(targetCardBefore.querySelector('details.lt-reasoning')?.textContent.includes('Thinking...'));
    const sendBtn = h.document.getElementById('lt_send_btn');
    assert.ok(sendBtn && sendBtn.dataset.mode === 'stop');
    sendBtn.click();
    await h.flushMicrotasks();
    assert.equal(sentCmds[sentCmds.length - 1].type, 'stop');

    // Out-of-order lower seq delta ignored
    es.emit('delta', { chatId: 'c1', mesId: 4, seq: 5, html: '<p>StaleText</p>', isStreaming: false });
    assert.equal(h.document.getElementById('lt_feed')?.textContent.includes('StaleText'), false);

    // Finish streaming
    es.emit('delta', { chatId: 'c1', mesId: 4, seq: 11, html: '<p>FinalReply</p>', isStreaming: false });
    assert.equal(sendBtn.dataset.mode, 'send');

    // Swipe prev / next & counter display (2/3)
    const feed = h.document.getElementById('lt_feed');
    assert.ok(feed && feed.textContent.includes('2/3'));
    feed.querySelector('[data-act="swipe-prev"]')?.click();
    await h.flushMicrotasks();
    assert.equal(sentCmds[sentCmds.length - 1].type, 'swipe');
    assert.equal(sentCmds[sentCmds.length - 1].payload.direction, 'left');

    feed.querySelector('[data-act="swipe-next"]')?.click();
    await h.flushMicrotasks();
    assert.equal(sentCmds[sentCmds.length - 1].payload.direction, 'right');

    // Regenerate
    feed.querySelector('[data-act="regen"]')?.click();
    await h.flushMicrotasks();
    assert.equal(sentCmds[sentCmds.length - 1].type, 'regenerate');

    // Inline edit
    feed.querySelector('[data-act="edit"]')?.click();
    const editArea = feed.querySelector('.lt-edit-area');
    const editSave = feed.querySelector('[data-act="edit-save"]');
    assert.ok(editArea && editSave);
    editArea.value = 'Edited reply text';
    editSave.click();
    await h.flushMicrotasks();
    assert.equal(sentCmds[sentCmds.length - 1].type, 'edit_last');
    assert.equal(sentCmds[sentCmds.length - 1].payload.text, 'Edited reply text');

    // 2-step inline delete confirmation (NEVER delete on 1st tap!)
    const cmdsBeforeDel = sentCmds.length;
    const delBtn = feed.querySelector('[data-act="delete"]');
    assert.ok(delBtn);
    delBtn.click();
    await h.flushMicrotasks();
    assert.equal(sentCmds.length, cmdsBeforeDel, 'First tap on Delete must NOT send delete_last');
    assert.ok(delBtn.textContent.includes('Xác nhận xóa?'));
    delBtn.click();
    await h.flushMicrotasks();
    assert.equal(sentCmds.length, cmdsBeforeDel + 1);
    assert.equal(sentCmds[sentCmds.length - 1].type, 'delete_last');

    // Quick Reply & Choice chips + collapsible toggle
    const strip = h.document.getElementById('lt_qr_strip');
    const qrToggle = h.document.getElementById('lt_qr_toggle');
    assert.ok(strip && qrToggle);
    assert.equal(strip.hidden, false);
    qrToggle.click();
    assert.equal(strip.hidden, true, 'QR strip must collapse when toggled');
    qrToggle.click();
    assert.equal(strip.hidden, false, 'QR strip must expand when toggled again');
    const choiceChip = strip.querySelector('[data-chip="choice"]');
    const qrChip = strip.querySelector('[data-chip="qr"]');
    assert.ok(choiceChip && qrChip);
    choiceChip.click();
    await h.flushMicrotasks();
    assert.equal(sentCmds[sentCmds.length - 1].type, 'choice_click');
    qrChip.click();
    await h.flushMicrotasks();
    assert.equal(sentCmds[sentCmds.length - 1].type, 'qr_click');

    // Card & Chat Switcher Sheet
    h.document.getElementById('lt_btn_switch')?.click();
    await h.flushMicrotasks();
    assert.ok(sentCmds.some((c) => c.type === 'list_chars'));
    es.emit('chars_resp', {
        reqId: 'r1',
        items: [
            { id: 10, name: 'Elena', avatar: '/characters/elena.png', tags: ['fantasy'] },
            { id: 11, name: 'Marcus', avatar: '/characters/marcus.png', tags: ['scifi'] },
        ],
    });
    const switchList = h.document.getElementById('lt_switch_list');
    assert.ok(switchList && switchList.textContent.includes('Elena') && switchList.textContent.includes('Marcus'));
    const switchSearch = h.document.getElementById('lt_switch_search');
    assert.ok(switchSearch);
    switchSearch.value = 'Elena';
    switchSearch.dispatchEvent({ type: 'input' });
    assert.equal(switchList.textContent.includes('Marcus'), false);
    switchList.querySelector('.lt-switch-item')?.click();
    await h.flushMicrotasks();
    assert.equal(sentCmds[sentCmds.length - 1].type, 'switch_char');
    assert.equal(sentCmds[sentCmds.length - 1].payload.charId, 10);

    // Switch to Chats tab
    h.document.getElementById('lt_btn_switch')?.click();
    h.document.getElementById('lt_tab_chats')?.click();
    await h.flushMicrotasks();
    assert.ok(sentCmds.some((c) => c.type === 'list_chats'));
    es.emit('chats_resp', {
        reqId: 'r2',
        items: [{ fileName: '2026-01-01.jsonl', lastMes: 'Goodbye', mesCount: 42 }],
    });
    switchSearch.value = '';
    switchSearch.dispatchEvent({ type: 'input' });
    switchList.querySelector('.lt-switch-item')?.click();
    await h.flushMicrotasks();
    assert.equal(sentCmds[sentCmds.length - 1].type, 'switch_chat');
    assert.equal(sentCmds[sentCmds.length - 1].payload.fileName, '2026-01-01.jsonl');
});

test('V15.0-UI-5: CSRF 403 auto-retry once, 503 offline, 401 session expired, IME composition + draft persistence, theme toggle, visualViewport & Safari wake reconnect (0 idle timers)', async () => {
    const uiMod = await import('../templates/st-lite-companion-ui.mjs');
    const html = uiMod.renderLiteCompanionPage({ nonce: 'n4', version: '15.0.0' });
    const scriptSource = uiMod.getLiteClientScriptSource();

    let csrfCounter = 0;
    let cmdCall = 0;
    /** @type {string[]} */
    const seenCsrfHeaders = [];
    const h = createLiteHarness({
        html,
        scriptSource,
        storageInit: {
            st_lite_theme: 'light',
            'st_lite_draft:chat-ime': 'Xin chào Tiếng Việt',
        },
        fetchImpl: async (url, init) => {
            if (url === '/csrf-token') {
                csrfCounter++;
                return { ok: true, status: 200, json: async () => ({ token: `csrf-${csrfCounter}` }) };
            }
            if (url === '/api/plugins/st-lagfix-server/lite-cmd') {
                cmdCall++;
                seenCsrfHeaders.push(String(init?.headers?.['X-CSRF-Token'] || ''));
                if (cmdCall === 1) {
                    return { ok: false, status: 403, json: async () => ({ ok: false, error: 'CSRF mismatch' }) };
                }
                if (cmdCall === 2) {
                    return { ok: true, status: 202, json: async () => ({ ok: true, reqId: 'ok1' }) };
                }
                if (cmdCall === 3) {
                    return { ok: false, status: 503, json: async () => ({ ok: false, error: 'HOST_OFFLINE' }) };
                }
                return { ok: false, status: 401, json: async () => ({ ok: false, error: 'Unauthorized' }) };
            }
            return { ok: true, status: 200, json: async () => ({ ok: true }) };
        },
    });
    await h.flushMicrotasks();

    // Theme restored from localStorage and toggles cleanly
    assert.equal(h.document.documentElement.dataset.theme, 'light');
    h.document.getElementById('lt_toggle_theme')?.click();
    assert.equal(h.document.documentElement.dataset.theme, 'dark');
    assert.equal(h.localStorage.getItem('st_lite_theme'), 'dark');

    // Snapshot restores saved draft for chat-ime
    h.eventSources[0].emit('snapshot', {
        chatId: 'chat-ime',
        charId: 1,
        charName: 'Linh',
        charAvatar: '',
        totalMessages: 0,
        hasOlder: false,
        oldestId: 0,
        isGenerating: false,
        messages: [],
        mvu: null,
        quickReplies: [],
        choices: [],
    });
    const input = h.document.getElementById('lt_input');
    assert.ok(input);
    assert.equal(input.value, 'Xin chào Tiếng Việt', 'Draft must restore from localStorage');

    // IME composition protection: Enter during compositionstart must NOT submit or overwrite .value
    input.dispatchEvent({ type: 'compositionstart' });
    input.value = 'Xin chào Tiếng Việt đang gõ';
    input.dispatchEvent({ type: 'input', isComposing: true });
    input.dispatchEvent({ type: 'keydown', key: 'Enter', shiftKey: false, isComposing: true });
    await h.flushMicrotasks();
    assert.equal(cmdCall, 0, 'Must never submit during IME composition');
    assert.equal(input.value, 'Xin chào Tiếng Việt đang gõ', 'Must never overwrite textarea value during composition');

    input.dispatchEvent({ type: 'compositionend' });
    input.dispatchEvent({ type: 'input', isComposing: false });
    h.flushTimers();
    assert.equal(h.localStorage.getItem('st_lite_draft:chat-ime'), 'Xin chào Tiếng Việt đang gõ');

    // Send triggers 403 -> automatic single /csrf-token refresh -> retry succeeds -> draft cleared!
    h.document.getElementById('lt_send_btn')?.click();
    await h.flushMicrotasks();
    assert.equal(cmdCall, 2, '403 must retry POST /lite-cmd once after refreshing CSRF token');
    assert.equal(seenCsrfHeaders[0], 'csrf-1');
    assert.equal(seenCsrfHeaders[1], 'csrf-2');
    assert.equal(input.value, '', 'Confirmed send clears input');
    assert.equal(h.localStorage.getItem('st_lite_draft:chat-ime'), null, 'Confirmed send clears saved draft');

    // 503 HOST_OFFLINE -> offline status banner
    input.value = 'Ping offline';
    h.document.getElementById('lt_send_btn')?.click();
    await h.flushMicrotasks();
    assert.equal(cmdCall, 3);
    assert.ok(h.document.getElementById('lt_banner')?.textContent.includes('Tab SillyTavern trên PC đang ngoại tuyến'));

    // visualViewport syncs --lt-vv-height cleanly with single rAF (no continuous loop)
    const rafBefore = h.getRafCalls();
    h.visualViewport.height = 512;
    h.visualViewport.dispatch('resize');
    assert.equal(h.document.documentElement.style.getPropertyValue('--lt-vv-height'), '512px');
    assert.equal(h.getRafCalls(), rafBefore + 1);

    // Safari lock/wake reconnect while authenticated: visibilitychange + pageshow reopens a single fresh EventSource (never duplicates!)
    h.eventSources[0].close();
    h.document.visibilityState = 'visible';
    h.document.dispatchEvent({ type: 'visibilitychange' });
    assert.equal(h.eventSources.length, 2, 'Should reopen EventSource when waking with closed stream');
    h.window.dispatchEvent({ type: 'pageshow', persisted: true });
    assert.equal(h.eventSources.filter((s) => !s.closed).length, 1, 'Must maintain at most 1 live EventSource after wake/pageshow');

    // Post-connectedOnce EventSource error with readyState === 2 probes auth via ping -> 401 opens Pairing sheet!
    const liveEs = h.eventSources[h.eventSources.length - 1];
    liveEs.readyState = 2;
    liveEs.triggerError();
    await h.flushMicrotasks();
    assert.equal(cmdCall, 4, 'Post-auth closed EventSource error must probe /lite-cmd ping');
    assert.equal(h.document.getElementById('lt_pair_sheet')?.classList.contains('is-open'), true);
    assert.ok(h.document.getElementById('lt_pair_error')?.textContent.includes('Phiên đã hết hạn — quét lại mã QR trên PC'));
    const countAfter401 = h.eventSources.length;
    h.document.dispatchEvent({ type: 'visibilitychange' });
    assert.equal(h.eventSources.length, countAfter401, 'Must not spam unauthenticated EventSource while Pairing sheet is active');
    assert.equal(h.getSetIntervalCalls(), 0, 'Zero setInterval calls');
});

test('V15.0-UI-6: revoked SSE event transitions status dot to offline alongside opening Pairing sheet', async () => {
    const uiMod = await import('../templates/st-lite-companion-ui.mjs');
    const html = uiMod.renderLiteCompanionPage({ nonce: 'n6', version: '15.0.0' });
    const scriptSource = uiMod.getLiteClientScriptSource();

    const h = createLiteHarness({
        html,
        scriptSource,
        fetchImpl: async (url) => {
            if (url === '/csrf-token') return { ok: true, status: 200, json: async () => ({ token: 'csrf-rev' }) };
            return { ok: true, status: 200, json: async () => ({ ok: true }) };
        },
    });
    await h.flushMicrotasks();
    assert.equal(h.eventSources.length, 1);
    h.eventSources[0].emit('host_status', { online: true });
    assert.equal(h.document.getElementById('lt_status_dot')?.dataset.state, 'online');

    h.eventSources[0].emit('revoked', { reason: 'revoked' });
    assert.equal(h.document.getElementById('lt_status_dot')?.dataset.state, 'offline');
    assert.equal(h.document.getElementById('lt_pair_sheet')?.classList.contains('is-open'), true);
});

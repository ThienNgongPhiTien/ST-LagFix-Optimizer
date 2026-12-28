// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ST_SPEEDBOOST_FILES } from '../modules/st-workspace.mjs';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));
const PICKER_MODULE_PATH = path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/dock-picker.js');
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

function camelToKebab(prop) {
    return prop.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
}

function kebabToCamel(prop) {
    return prop.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
}

function createMockStyle(initial = {}) {
    /** @type {Map<string, { value: string, priority: string }>} */
    const map = new Map();
    for (const [k, rawVal] of Object.entries(initial)) {
        const prop = camelToKebab(k);
        if (typeof rawVal === 'string') {
            const m = rawVal.match(/^(.*?)\s*!\s*important\s*$/i);
            if (m) map.set(prop, { value: m[1].trim(), priority: 'important' });
            else if (rawVal !== '') map.set(prop, { value: rawVal.trim(), priority: '' });
        } else if (rawVal && typeof rawVal === 'object') {
            map.set(prop, { value: String(rawVal.value || ''), priority: String(rawVal.priority || '') });
        }
    }
    const target = {
        getPropertyValue(prop) {
            return map.get(camelToKebab(prop))?.value || '';
        },
        getPropertyPriority(prop) {
            return map.get(camelToKebab(prop))?.priority || '';
        },
        setProperty(prop, value, priority = '') {
            const key = camelToKebab(prop);
            const strVal = value == null ? '' : String(value).trim();
            if (strVal === '') {
                map.delete(key);
                return;
            }
            map.set(key, { value: strVal, priority: priority === 'important' ? 'important' : '' });
        },
        removeProperty(prop) {
            const key = camelToKebab(prop);
            const prev = map.get(key)?.value || '';
            map.delete(key);
            return prev;
        },
    };
    return new Proxy(target, {
        get(obj, prop) {
            if (typeof prop === 'string' && !(prop in obj)) {
                return map.get(camelToKebab(prop))?.value || '';
            }
            return obj[prop];
        },
        set(obj, prop, value) {
            if (typeof prop === 'string' && !(prop in obj)) {
                obj.setProperty(prop, value, '');
                return true;
            }
            obj[prop] = value;
            return true;
        },
    });
}

function matchesSimple(el, sel) {
    if (!el || !sel) return false;
    if (sel === '*') return true;
    if (sel.startsWith('#')) return el.id === sel.slice(1);
    if (sel.startsWith('.')) return el.classList.contains(sel.slice(1));
    const attrEq = sel.match(/^([a-z0-9_-]*)\[([a-z0-9_-]+)(?:([*^]?=)["']?([^"'\]]*)["']?)?\]$/i);
    if (attrEq) {
        const [, tag, attrName, op, expected] = attrEq;
        if (tag && el.tagName !== tag.toUpperCase()) return false;
        const val = el.getAttribute(attrName);
        if (!op) return val !== null;
        if (val === null) return false;
        if (op === '^=') return val.startsWith(expected);
        if (op === '*=') return val.includes(expected);
        return val === expected;
    }
    return el.tagName === sel.toUpperCase();
}

function createMockElement(tagName, opts = {}) {
    const tag = String(tagName || 'div').toUpperCase();
    /** @type {Map<string, string>} */
    const attrs = new Map();
    if (opts.id) attrs.set('id', opts.id);
    if (opts.attrs) {
        for (const [k, v] of Object.entries(opts.attrs)) {
            if (v !== undefined && v !== null) attrs.set(k, String(v));
        }
    }
    /** @type {Set<string>} */
    const classes = new Set(
        Array.isArray(opts.classes)
            ? opts.classes
            : String(opts.className || '').split(/\s+/).filter(Boolean),
    );
    /** @type {Map<string, Set<Function>>} */
    const listeners = new Map();
    const style = createMockStyle(opts.inlineStyle || {});
    let rect = opts.rect
        ? {
            left: opts.rect.left ?? 0,
            top: opts.rect.top ?? 0,
            width: opts.rect.width ?? 0,
            height: opts.rect.height ?? 0,
            right: (opts.rect.left ?? 0) + (opts.rect.width ?? 0),
            bottom: (opts.rect.top ?? 0) + (opts.rect.height ?? 0),
        }
        : { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };

    const el = {
        nodeType: 1,
        tagName: tag,
        style,
        baseComputed: {
            position: 'static',
            display: 'block',
            visibility: 'visible',
            opacity: '1',
            pointerEvents: 'auto',
            transform: 'none',
            filter: 'none',
            perspective: 'none',
            backdropFilter: 'none',
            contain: 'none',
            willChange: 'auto',
            ...opts.computed,
        },
        children: /** @type {any[]} */ ([]),
        parentElement: null,
        parentNode: null,
        shadowRoot: null,
        isConnected: false,
        hidden: Boolean(opts.hidden),
        disabled: Boolean(opts.disabled),
        _textContent: opts.textContent ?? '',
        _innerHTML: '',
        get id() {
            return attrs.get('id') || '';
        },
        set id(v) {
            if (!v) attrs.delete('id');
            else attrs.set('id', String(v));
        },
        get className() {
            return [...classes].join(' ');
        },
        set className(v) {
            classes.clear();
            for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c);
        },
        classList: {
            add(...names) {
                for (const n of names) if (n) classes.add(n);
            },
            remove(...names) {
                for (const n of names) classes.delete(n);
            },
            contains(name) {
                return classes.has(name);
            },
        },
        get textContent() {
            if (el._textContent) return el._textContent;
            return Array.from(el.children || []).map((c) => c.textContent || '').join('');
        },
        set textContent(v) {
            el._textContent = v == null ? '' : String(v);
        },
        get innerHTML() {
            return el._innerHTML;
        },
        set innerHTML(v) {
            el._innerHTML = String(v ?? '');
        },
        getAttribute(name) {
            return attrs.has(name) ? attrs.get(name) : null;
        },
        setAttribute(name, value) {
            attrs.set(name, String(value));
            if (name === 'class') el.className = String(value);
        },
        removeAttribute(name) {
            attrs.delete(name);
        },
        hasAttribute(name) {
            return attrs.has(name);
        },
        appendChild(child) {
            if (child.parentElement) child.parentElement.removeChild(child);
            child.parentElement = el;
            child.parentNode = el;
            el.children.push(child);
            const markConnected = (node, connected) => {
                node.isConnected = connected;
                for (const c of node.children || []) markConnected(c, connected);
            };
            markConnected(child, el.isConnected);
            return child;
        },
        removeChild(child) {
            const idx = el.children.indexOf(child);
            if (idx >= 0) el.children.splice(idx, 1);
            child.parentElement = null;
            child.parentNode = null;
            const markDisconnected = (node) => {
                node.isConnected = false;
                for (const c of node.children || []) markDisconnected(c);
            };
            markDisconnected(child);
            return child;
        },
        remove() {
            if (el.parentElement) el.parentElement.removeChild(el);
        },
        contains(other) {
            if (other === el) return true;
            for (const c of el.children) {
                if (c.contains(other)) return true;
            }
            return false;
        },
        getBoundingClientRect() {
            return { ...rect };
        },
        querySelector(sel) {
            return el.querySelectorAll(sel)[0] || null;
        },
        querySelectorAll(sel) {
            const parts = String(sel).split(',').map((s) => s.trim()).filter(Boolean);
            /** @type {any[]} */
            const out = [];
            const visit = (node) => {
                for (const c of node.children) {
                    if (parts.some((p) => matchesSimple(c, p))) out.push(c);
                    visit(c);
                }
            };
            visit(el);
            return out;
        },
        matches(sel) {
            return String(sel).split(',').map((s) => s.trim()).some((p) => matchesSimple(el, p));
        },
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, new Set());
            listeners.get(type).add(fn);
        },
        removeEventListener(type, fn) {
            listeners.get(type)?.delete(fn);
        },
        dispatchEvent(ev) {
            const set = listeners.get(ev.type);
            if (set) {
                for (const fn of Array.from(set)) {
                    if (ev._immediateStopped) break;
                    fn.call(el, ev);
                }
            }
            return !ev.defaultPrevented;
        },
        attachShadow({ mode = 'open' } = {}) {
            const shadow = {
                nodeType: 11,
                mode,
                host: el,
                children: /** @type {any[]} */ ([]),
                appendChild(child) {
                    child.parentNode = shadow;
                    child.parentElement = null;
                    shadow.children.push(child);
                    child.isConnected = el.isConnected;
                    return child;
                },
            };
            el.shadowRoot = shadow;
            return shadow;
        },
    };

    if (opts.type) attrs.set('type', opts.type);
    if (opts.alt) attrs.set('alt', opts.alt);
    if (opts.title) attrs.set('title', opts.title);

    return el;
}

function mockGetComputedStyle(el) {
    const base = el?.baseComputed || {};
    const style = el?.style;
    const getVal = (camel, kebab) => {
        const inlineVal = style?.getPropertyValue?.(kebab) || '';
        if (inlineVal) return inlineVal;
        return base[camel] ?? base[kebab] ?? '';
    };
    return {
        get position() { return getVal('position', 'position'); },
        get display() { return getVal('display', 'display'); },
        get visibility() { return getVal('visibility', 'visibility'); },
        get opacity() { return getVal('opacity', 'opacity'); },
        get pointerEvents() { return getVal('pointerEvents', 'pointer-events'); },
        get transform() { return getVal('transform', 'transform'); },
        get filter() { return getVal('filter', 'filter'); },
        get perspective() { return getVal('perspective', 'perspective'); },
        get backdropFilter() { return getVal('backdropFilter', 'backdrop-filter'); },
        get contain() { return getVal('contain', 'contain'); },
        get willChange() { return getVal('willChange', 'will-change'); },
        get zIndex() { return getVal('zIndex', 'z-index'); },
        getPropertyValue(prop) {
            return getVal(kebabToCamel(prop), prop);
        },
    };
}

function buildComposedPath(target, doc) {
    const composed = [];
    let cur = target;
    let guard = 0;
    while (cur && guard < 64) {
        guard++;
        composed.push(cur);
        if (cur.nodeType === 11 && cur.host) {
            cur = cur.host;
        } else {
            cur = cur.parentElement ?? cur.parentNode ?? null;
        }
    }
    if (doc) composed.push(doc);
    return composed;
}

function createPickerMockEnv({ viewportW = 1280, viewportH = 800, isMobile = false } = {}) {
    const htmlStyleWrites = [];
    const docElStyle = new Proxy(createMockStyle(), {
        get(target, prop) {
            if (prop === 'setProperty') {
                return (...args) => {
                    htmlStyleWrites.push(['setProperty', ...args]);
                    return target.setProperty(...args);
                };
            }
            return target[prop];
        },
        set(target, prop, val) {
            htmlStyleWrites.push(['set', prop, val]);
            target[prop] = val;
            return true;
        },
    });
    const documentElement = createMockElement('html');
    documentElement.style = docElStyle;
    documentElement.isConnected = true;

    const body = createMockElement('body');
    body.isConnected = true;
    documentElement.appendChild(body);

    /** @type {Array<{ type: string, fn: Function, capture: boolean }>} */
    const docListenerList = [];
    const doc = {
        nodeType: 9,
        documentElement,
        body,
        createElement(tag) {
            return createMockElement(tag);
        },
        getElementById(id) {
            return body.querySelector(`#${id}`);
        },
        querySelector(sel) {
            return body.querySelector(sel);
        },
        addEventListener(type, fn, opts) {
            const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
            const exists = docListenerList.some((l) => l.type === type && l.fn === fn && l.capture === capture);
            if (!exists) docListenerList.push({ type, fn, capture });
        },
        removeEventListener(type, fn, opts) {
            const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
            const idx = docListenerList.findIndex((l) => l.type === type && l.fn === fn && l.capture === capture);
            if (idx >= 0) docListenerList.splice(idx, 1);
        },
        getDocListenerCount() {
            return docListenerList.length;
        },
        dispatchAt(type, targetEl, extra = {}) {
            const composed = buildComposedPath(targetEl, doc);
            let defaultPrevented = false;
            let propagationStopped = false;
            let immediateStopped = false;
            let preventCalls = 0;
            let stopPropCalls = 0;
            let stopImmCalls = 0;

            const ev = {
                type,
                target: targetEl,
                currentTarget: doc,
                ...extra,
                composedPath: () => composed,
                get defaultPrevented() { return defaultPrevented; },
                get _immediateStopped() { return immediateStopped; },
                preventDefault() {
                    defaultPrevented = true;
                    preventCalls++;
                },
                stopPropagation() {
                    propagationStopped = true;
                    stopPropCalls++;
                },
                stopImmediatePropagation() {
                    propagationStopped = true;
                    immediateStopped = true;
                    stopImmCalls++;
                },
            };

            const captures = docListenerList.filter((l) => l.type === type && l.capture);
            for (const l of captures) {
                if (immediateStopped) break;
                l.fn.call(doc, ev);
            }

            if (!propagationStopped) {
                for (let i = 0; i < composed.length - 1; i++) {
                    const node = composed[i];
                    if (typeof node.dispatchEvent === 'function') {
                        ev.currentTarget = node;
                        node.dispatchEvent(ev);
                        if (propagationStopped || immediateStopped) break;
                    }
                }
            }

            if (!propagationStopped) {
                const bubbles = docListenerList.filter((l) => l.type === type && !l.capture);
                for (const l of bubbles) {
                    if (immediateStopped) break;
                    ev.currentTarget = doc;
                    l.fn.call(doc, ev);
                }
            }

            return {
                ev,
                defaultPrevented,
                propagationStopped,
                immediateStopped,
                preventCalls,
                stopPropCalls,
                stopImmCalls,
            };
        },
    };

    class MockMutationObserver {
        constructor(cb) {
            this.cb = cb;
            this.targets = [];
        }
        observe(target, opts) {
            this.targets.push({ target, opts });
        }
        disconnect() {
            this.targets.length = 0;
        }
        takeRecords() {
            return [];
        }
    }

    /** @type {Array<{ id: number, cb: Function }>} */
    const rafQueue = [];
    let nextRafId = 1;
    const store = new Map();
    const storage = {
        getItem(k) { return store.has(k) ? store.get(k) : null; },
        setItem(k, v) { store.set(k, String(v)); },
        removeItem(k) { store.delete(k); },
    };

    const win = {
        innerWidth: viewportW,
        innerHeight: viewportH,
        document: doc,
        localStorage: storage,
        navigator: { userAgent: isMobile ? 'Mozilla/5.0 (Linux; Android 14; Mobile)' : 'Mozilla/5.0 (Windows NT 10.0)' },
        getComputedStyle: mockGetComputedStyle,
        MutationObserver: MockMutationObserver,
        requestAnimationFrame(cb) {
            const id = nextRafId++;
            rafQueue.push({ id, cb });
            return id;
        },
        cancelAnimationFrame(id) {
            const idx = rafQueue.findIndex((r) => r.id === id);
            if (idx >= 0) rafQueue.splice(idx, 1);
        },
        setTimeout,
        clearTimeout,
        addEventListener() {},
        removeEventListener() {},
    };

    return {
        win,
        doc,
        body,
        storage,
        store,
        htmlStyleWrites,
        getComputedStyleFn: mockGetComputedStyle,
        getPendingRafCount: () => rafQueue.length,
        flushRaf() {
            const batch = rafQueue.splice(0, rafQueue.length);
            for (const item of batch) item.cb(performance.now());
        },
    };
}

function makeFixedWidget({
    id = '',
    tag = 'div',
    left = 20,
    top = 120,
    width = 48,
    height = 48,
    title = '',
    classes = [],
    attrs = {},
    inlineStyle = {},
    computed = {},
    textContent = '',
} = {}) {
    return createMockElement(tag, {
        id,
        title,
        classes,
        attrs,
        textContent,
        inlineStyle,
        rect: { left, top, width, height },
        computed: {
            position: 'fixed',
            display: 'flex',
            visibility: 'visible',
            opacity: '1',
            pointerEvents: 'auto',
            ...computed,
        },
    });
}

// ---------------------------------------------------------------------------
// 1. Registration & static hygiene invariants
// ---------------------------------------------------------------------------
test('V15.4-1.1: ST_SPEEDBOOST_FILES registers dock-picker.js and static hygiene holds', () => {
    assert.equal(ST_SPEEDBOOST_FILES.includes('dock-picker.js'), true, 'ST_SPEEDBOOST_FILES must include dock-picker.js');
    assert.equal(fs.existsSync(PICKER_MODULE_PATH), true, 'extensions/ST-SpeedBoost/dock-picker.js must exist');

    const src = fs.readFileSync(PICKER_MODULE_PATH, 'utf8');
    assert.match(src, /\/\/\s*@ts-check/);
    assert.match(src, /PolyForm Strict License 1\.0\.0/);
    assert.equal(/(?:from|import)\s+['"`][^'"`]*modules\//.test(src), false, 'dock-picker.js must never import modules/*');
    assert.equal(/shared-constants\.mjs/.test(src), false, 'dock-picker.js must never reference shared-constants.mjs');
    assert.equal(/\beval\s*\(|\bnew\s+Function\s*\(/.test(src), false, 'dock-picker.js must not use eval or new Function');
    assert.equal(/__ST_[A-Z0-9_]+__/.test(src), false, 'dock-picker.js must not reference any __ST_*__ global');
    assert.equal(/html\[style|documentElement\.style/i.test(src), false, 'dock-picker.js must never touch html[style or documentElement.style');
    assert.equal(/\/api\/settings\/save/.test(src), false, 'dock-picker.js must never call /api/settings/save');
    assert.equal(EMOJI_RE.test(src), false, 'dock-picker.js must have 0 emoji in UI chrome');
});

// ---------------------------------------------------------------------------
// 2. deriveSafePickerRule
// ---------------------------------------------------------------------------
test('V15.4-1.2: deriveSafePickerRule prefers stable #id, skips hashed/st_sb_/numeric ids and dynamic classes, supports shadow host & keyword fallback', async () => {
    const { deriveSafePickerRule } = await import('../extensions/ST-SpeedBoost/dock-picker.js');

    const stableIdEl = createMockElement('button', { id: 'my-ext-fab', classes: ['active', 'ext-fab'] });
    assert.equal(deriveSafePickerRule(stableIdEl), '#my-ext-fab');

    const stSbIdEl = createMockElement('button', { id: 'st_sb_internal', classes: ['my-stable-cls'] });
    assert.equal(deriveSafePickerRule(stSbIdEl), '.my-stable-cls');

    const numericIdEl = createMockElement('button', { id: '987654', classes: ['widget-btn'] });
    assert.equal(deriveSafePickerRule(numericIdEl), '.widget-btn');

    const hashedHexEl = createMockElement('button', { id: 'ext-btn-a1b2c3d4', classes: ['open', 'is-active', 'st-helper', 'ext-pill'] });
    assert.equal(deriveSafePickerRule(hashedHexEl), '.ext-pill');

    const hashedNumSuffixEl = createMockElement('button', { id: 'fab_123456', classes: ['dragging', 'tucked', 'untucked', 'pinned-btn'] });
    assert.equal(deriveSafePickerRule(hashedNumSuffixEl), '.pinned-btn');

    // Shadow host fallback when element only has dynamic classes and no id
    const shadowHost = createMockElement('div', { id: 'shadow-ext-host' });
    const shadow = shadowHost.attachShadow({ mode: 'open' });
    const shadowInnerBtn = createMockElement('button', { classes: ['active', 'hover', 'animating', 'is-open'] });
    shadow.appendChild(shadowInnerBtn);
    assert.equal(deriveSafePickerRule(shadowInnerBtn), '#shadow-ext-host');

    // Keyword fallbacks: title -> aria-label -> trimmed textContent (2..48 chars), or ''
    const titleFallback = createMockElement('button', { classes: ['selected', 'disabled'], title: '  Quick   Helper  ' });
    assert.equal(deriveSafePickerRule(titleFallback), 'Quick Helper');

    const ariaFallback = createMockElement('button', { classes: ['expanded'], attrs: { 'aria-label': 'Open Panel' }, textContent: 'Ignored' });
    assert.equal(deriveSafePickerRule(ariaFallback), 'Open Panel');

    const textFallback = createMockElement('button', { classes: ['collapsed'], textContent: '  Memory  HUD  ' });
    assert.equal(deriveSafePickerRule(textFallback), 'Memory HUD');

    const singleChar = createMockElement('button', { textContent: 'X' });
    assert.equal(deriveSafePickerRule(singleChar), '');
    assert.equal(deriveSafePickerRule(null), '');
});

// ---------------------------------------------------------------------------
// 3. findPickableFloatingTarget
// ---------------------------------------------------------------------------
test('V15.4-1.3: findPickableFloatingTarget picks FAB, slim 18x64 tab, nested child & fallback fixed widget while rejecting ST core & blocked roots', async () => {
    const { findPickableFloatingTarget } = await import('../extensions/ST-SpeedBoost/dock-picker.js');

    const env = createPickerMockEnv({ viewportW: 1280, viewportH: 800 });
    const opts = { body: env.body, rootEl: null, viewportW: 1280, viewportH: 800, getComputedStyleFn: env.getComputedStyleFn };

    // 1. Fixed FAB with nested child
    const fab = makeFixedWidget({ id: 'ext-fab-btn', left: 1180, top: 600, width: 48, height: 48, title: 'Ext FAB' });
    const iconSpan = createMockElement('span', { classes: ['ext-icon'] });
    fab.appendChild(iconSpan);
    env.body.appendChild(fab);

    const directHit = findPickableFloatingTarget(fab, opts);
    assert.equal(directHit?.el, fab);
    assert.equal(directHit?.rule, '#ext-fab-btn');
    assert.equal(directHit?.fingerprint, 'id:ext-fab-btn');

    const nestedHit = findPickableFloatingTarget(iconSpan, opts);
    assert.equal(nestedHit?.el, fab);

    // 2. Slim 18x64 edge tab
    const slimTab = makeFixedWidget({ id: 'edge-tab', left: 1262, top: 300, width: 18, height: 64, title: 'Edge Tab' });
    env.body.appendChild(slimTab);
    const slimHit = findPickableFloatingTarget(slimTab, opts);
    assert.equal(slimHit?.el, slimTab);
    assert.equal(slimHit?.rule, '#edge-tab');

    // 3. Slightly larger fixed widget (210x60) accepted via picker fallback
    const wideWidget = makeFixedWidget({ id: 'mini-tracker', left: 20, top: 200, width: 210, height: 60, title: 'Mini Tracker' });
    env.body.appendChild(wideWidget);
    assert.equal(findPickableFloatingTarget(wideWidget, opts)?.el, wideWidget);

    // 4. Reject ST core elements, blocked roots, and visible <input>
    const chat = createMockElement('div', { id: 'chat', rect: { left: 0, top: 0, width: 800, height: 600 } });
    const mes = createMockElement('div', { classes: ['mes'] });
    chat.appendChild(mes);
    env.body.appendChild(chat);
    assert.equal(findPickableFloatingTarget(mes, opts), null);

    const sendForm = createMockElement('div', { id: 'send_form', rect: { left: 0, top: 700, width: 800, height: 80 } });
    env.body.appendChild(sendForm);
    assert.equal(findPickableFloatingTarget(sendForm, opts), null);

    const pickerRoot = createMockElement('div', { id: 'st_sb_dock_picker_root' });
    const pickerInner = makeFixedWidget({ id: 'inside-picker', left: 10, top: 10, width: 40, height: 40 });
    pickerRoot.appendChild(pickerInner);
    env.body.appendChild(pickerRoot);
    assert.equal(findPickableFloatingTarget(pickerInner, { ...opts, rootEl: pickerRoot }), null);

    const floatingDock = createMockElement('div', { id: 'st_sb_floating_dock' });
    const dockTrigger = makeFixedWidget({ id: 'st_sb_dock_trigger', left: 1200, top: 400, width: 48, height: 48 });
    floatingDock.appendChild(dockTrigger);
    env.body.appendChild(floatingDock);
    assert.equal(findPickableFloatingTarget(dockTrigger, opts), null);

    const centerBackdrop = createMockElement('div', { id: 'st_sb_center_backdrop' });
    const modalBtn = makeFixedWidget({ id: 'fake-fixed-in-modal', left: 100, top: 100, width: 48, height: 48 });
    centerBackdrop.appendChild(modalBtn);
    env.body.appendChild(centerBackdrop);
    assert.equal(findPickableFloatingTarget(modalBtn, opts), null);

    const visibleInput = makeFixedWidget({ id: 'floating-input', tag: 'input', type: 'text', left: 10, top: 10, width: 120, height: 32 });
    env.body.appendChild(visibleInput);
    assert.equal(findPickableFloatingTarget(visibleInput, opts), null);
});

// ---------------------------------------------------------------------------
// 4. Full createDockElementPicker lifecycle: exclude, dock opt-in, Escape, destroy
// ---------------------------------------------------------------------------
test('V15.4-1.4: createDockElementPicker lifecycle intercepts clicks, excludes via localStorage, docks #lhlv-fab, and cleans up on Escape/destroy', async () => {
    const { createFloatingDockController, FLOATING_DOCK_STORAGE_KEY } = await import('../extensions/ST-SpeedBoost/floating-dock.js');
    const { createDockElementPicker } = await import('../extensions/ST-SpeedBoost/dock-picker.js');

    const env = createPickerMockEnv({ viewportW: 1280, viewportH: 800, isMobile: false });
    const fab = makeFixedWidget({ id: 'ext-custom-fab', left: 1180, top: 520, width: 48, height: 48, title: 'Custom FAB' });
    const lhlvFab = makeFixedWidget({ id: 'lhlv-fab', left: 1180, top: 600, width: 48, height: 48, title: 'LHLV' });
    const bgChat = createMockElement('div', { id: 'chat', rect: { left: 0, top: 0, width: 900, height: 700 } });
    env.body.appendChild(bgChat);
    env.body.appendChild(fab);
    env.body.appendChild(lhlvFab);

    let thirdPartyClicks = 0;
    fab.addEventListener('click', () => { thirdPartyClicks++; });

    const dock = createFloatingDockController({
        win: env.win,
        doc: env.doc,
        storage: env.storage,
        isMobile: false,
        isLan: false,
    });
    dock.setEnabled(true);
    assert.equal(fab.getAttribute('data-st-dock'), 'parked');
    assert.equal(lhlvFab.getAttribute('data-st-dock'), null);

    let beforeStartCalls = 0;
    /** @type {any[]} */
    const completions = [];
    let cancelCalls = 0;

    const picker = createDockElementPicker({
        win: env.win,
        doc: env.doc,
        floatingDock: dock,
        onBeforeStart: () => { beforeStartCalls++; },
        onComplete: (payload) => { completions.push(payload); },
        onCancel: () => { cancelCalls++; },
    });

    // 0 DOM & 0 doc listeners while inactive
    assert.equal(picker.isActive(), false);
    assert.equal(picker.getLockedTarget(), null);
    assert.equal(env.doc.getElementById('st_sb_dock_picker_root'), null);
    assert.equal(env.doc.getDocListenerCount(), 0);

    // Start picker
    picker.start();
    picker.start(); // idempotent
    assert.equal(beforeStartCalls, 1);
    assert.equal(picker.isActive(), true);
    assert.equal(env.doc.getDocListenerCount(), 9);

    const pickerRoot = env.doc.getElementById('st_sb_dock_picker_root');
    const pickerBar = env.doc.getElementById('st_sb_picker_bar');
    const statusEl = env.doc.getElementById('st_sb_picker_status');
    const highlightEl = env.doc.getElementById('st_sb_picker_highlight');
    const excludeBtn = env.doc.getElementById('st_sb_picker_exclude_btn');
    const dockBtn = env.doc.getElementById('st_sb_picker_dock_btn');
    const cancelBtn = env.doc.getElementById('st_sb_picker_cancel_btn');

    assert.ok(pickerRoot);
    assert.equal(pickerBar.getAttribute('role'), 'dialog');
    assert.equal(pickerBar.getAttribute('aria-label'), 'Chọn nút nổi trên màn hình');
    assert.equal(statusEl.getAttribute('aria-live'), 'polite');
    assert.equal(highlightEl.hidden, true);
    assert.equal(highlightEl.style.getPropertyValue('pointer-events'), 'none');
    assert.equal(excludeBtn.disabled, true);
    assert.equal(dockBtn.disabled, true);
    assert.equal(cancelBtn.disabled, false);

    // Hover highlight over lhlvFab
    env.doc.dispatchAt('pointermove', lhlvFab);
    env.flushRaf();
    assert.equal(highlightEl.hidden, false);
    assert.equal(highlightEl.style.getPropertyValue('transform'), 'translate3d(1180px, 600px, 0)');

    // Clicking non-pickable background shows friendly hint
    const bgRes = env.doc.dispatchAt('click', bgChat);
    assert.equal(bgRes.defaultPrevented, true);
    assert.equal(bgRes.immediateStopped, true);
    assert.equal(statusEl.textContent, 'Không phải nút nổi hợp lệ — hãy chạm trực tiếp vào nút nổi.');
    assert.equal(highlightEl.hidden, true);
    assert.equal(excludeBtn.disabled, true);

    // Clicking fab intercepts 3rd-party click and locks target
    // Temporarily restore fab visibility as if user clicked it while visible/projected
    dock.setWidgetExcluded('id:ext-custom-fab', true);
    const pdRes = env.doc.dispatchAt('pointerdown', fab);
    const ckRes = env.doc.dispatchAt('click', fab);
    assert.equal(pdRes.immediateStopped, true);
    assert.equal(ckRes.immediateStopped, true);
    assert.equal(thirdPartyClicks, 0, '3rd-party click listener must NOT fire during picker interception');
    assert.equal(picker.getLockedTarget()?.el, fab);
    assert.equal(highlightEl.hidden, false);
    assert.equal(highlightEl.style.getPropertyValue('transform'), 'translate3d(1180px, 520px, 0)');
    assert.equal(excludeBtn.disabled, false);
    assert.equal(dockBtn.disabled, false);

    // Click "Giữ nổi (Loại trừ)" -> persists rule in localStorage and keeps widget excluded
    env.doc.dispatchAt('click', excludeBtn);
    assert.equal(picker.isActive(), false);
    assert.equal(env.doc.getElementById('st_sb_dock_picker_root'), null);
    assert.equal(env.doc.getDocListenerCount(), 0);
    assert.equal(completions.length, 1);
    assert.equal(completions[0].action, 'exclude');
    assert.equal(completions[0].rule, '#ext-custom-fab');

    const savedAfterExclude = JSON.parse(env.store.get(FLOATING_DOCK_STORAGE_KEY));
    assert.equal(savedAfterExclude.customExcluded.includes('#ext-custom-fab'), true);
    assert.equal(fab.getAttribute('data-st-dock'), null);

    // Now test "Gom vào khay" on default-excluded #lhlv-fab (starting with dock disabled!)
    dock.setEnabled(false);
    assert.equal(dock.getState().config.enabled, false);

    picker.start();
    env.doc.dispatchAt('click', lhlvFab);
    assert.equal(picker.getLockedTarget()?.el, lhlvFab);
    const dockBtn2 = env.doc.getElementById('st_sb_picker_dock_btn');
    env.doc.dispatchAt('click', dockBtn2);

    assert.equal(picker.isActive(), false);
    assert.equal(dock.getState().config.enabled, true);
    assert.equal(lhlvFab.getAttribute('data-st-dock'), 'parked');
    assert.equal(completions.length, 2);
    assert.equal(completions[1].action, 'dock');

    const savedAfterDock = JSON.parse(env.store.get(FLOATING_DOCK_STORAGE_KEY));
    assert.equal(savedAfterDock.includedDefaults.includes('#lhlv-fab'), true);

    // Also test "Gom vào khay" removes previously customExcluded rule (#ext-custom-fab)
    picker.start();
    env.doc.dispatchAt('click', fab);
    env.doc.dispatchAt('click', env.doc.getElementById('st_sb_picker_dock_btn'));
    const savedAfterReDock = JSON.parse(env.store.get(FLOATING_DOCK_STORAGE_KEY));
    assert.equal(savedAfterReDock.customExcluded.includes('#ext-custom-fab'), false);
    assert.equal(fab.getAttribute('data-st-dock'), 'parked');

    // Escape cancels cleanly & cancels pending rAF
    picker.start();
    env.doc.dispatchAt('pointermove', lhlvFab);
    assert.equal(env.getPendingRafCount(), 1);
    env.doc.dispatchAt('keydown', env.body, { key: 'Escape' });
    assert.equal(picker.isActive(), false);
    assert.equal(cancelCalls, 1);
    assert.equal(env.getPendingRafCount(), 0);
    assert.equal(env.doc.getElementById('st_sb_dock_picker_root'), null);
    assert.equal(env.doc.getDocListenerCount(), 0);

    // Cancel button cancels cleanly
    picker.start();
    env.doc.dispatchAt('click', env.doc.getElementById('st_sb_picker_cancel_btn'));
    assert.equal(picker.isActive(), false);
    assert.equal(cancelCalls, 2);

    // destroy() cleans up active picker & prevents restart
    picker.start();
    assert.equal(picker.isActive(), true);
    picker.destroy();
    assert.equal(picker.isActive(), false);
    assert.equal(env.doc.getElementById('st_sb_dock_picker_root'), null);
    assert.equal(env.doc.getDocListenerCount(), 0);
    picker.start();
    assert.equal(picker.isActive(), false);
    assert.equal(env.htmlStyleWrites.length, 0);

    dock.destroy();
});

test('V15.4-1.5: picker supports Shadow DOM composedPath, absolute-in-fixed fallback, .acu-desk-pet opt-in, and pure custom-rule re-dock', async () => {
    const { createFloatingDockController, FLOATING_DOCK_STORAGE_KEY } = await import('../extensions/ST-SpeedBoost/floating-dock.js');
    const { createDockElementPicker, findPickableFloatingTarget } = await import('../extensions/ST-SpeedBoost/dock-picker.js');

    const env = createPickerMockEnv({ viewportW: 1280, viewportH: 800 });

    // Shadow DOM widget
    const shadowHost = createMockElement('div', { id: 'shadow-widget-host' });
    const shadowRoot = shadowHost.attachShadow({ mode: 'open' });
    const shadowFab = makeFixedWidget({ classes: ['shadow-fab-btn'], left: 1120, top: 440, width: 44, height: 44, title: 'Shadow FAB' });
    shadowRoot.appendChild(shadowFab);
    env.body.appendChild(shadowHost);

    // Absolute child inside fixed wrapper (215x64 -> fallback range)
    const fixedWrap = makeFixedWidget({ id: 'fixed-wrap', left: 30, top: 300, width: 220, height: 70 });
    const absChild = createMockElement('div', {
        id: 'abs-floating-pill',
        rect: { left: 32, top: 304, width: 215, height: 64 },
        computed: { position: 'absolute', display: 'flex', visibility: 'visible', opacity: '1', pointerEvents: 'auto' },
    });
    fixedWrap.appendChild(absChild);
    env.body.appendChild(fixedWrap);

    const absHit = findPickableFloatingTarget(absChild, {
        body: env.body,
        viewportW: 1280,
        viewportH: 800,
        getComputedStyleFn: env.getComputedStyleFn,
    });
    assert.equal(absHit?.el, absChild);
    assert.equal(absHit?.rule, '#abs-floating-pill');

    // Default-excluded .acu-desk-pet and custom-excluded .solo-custom-fab
    const deskPet = makeFixedWidget({ classes: ['acu-desk-pet'], left: 1180, top: 680, width: 56, height: 64, title: 'Desk Pet' });
    const customFab = makeFixedWidget({ classes: ['solo-custom-fab'], left: 1180, top: 360, width: 44, height: 44, title: 'Solo Custom' });
    env.body.appendChild(deskPet);
    env.body.appendChild(customFab);

    const dock = createFloatingDockController({
        win: env.win,
        doc: env.doc,
        storage: env.storage,
        isMobile: false,
        isLan: false,
    });

    const picker = createDockElementPicker({
        win: env.win,
        doc: env.doc,
        floatingDock: dock,
    });

    // Pick visible Shadow DOM child while dock is disabled -> locks shadowFab and excludes via .shadow-fab-btn
    picker.start();
    env.doc.dispatchAt('click', shadowFab);
    assert.equal(picker.getLockedTarget()?.el, shadowFab);
    assert.equal(picker.getLockedTarget()?.rule, '.shadow-fab-btn');
    env.doc.dispatchAt('click', env.doc.getElementById('st_sb_picker_exclude_btn'));

    // Now enable dock & add custom exclusion for .solo-custom-fab
    dock.setEnabled(true);
    dock.addCustomExclusion('.solo-custom-fab');
    assert.equal(shadowFab.getAttribute('data-st-dock'), null);
    assert.equal(deskPet.getAttribute('data-st-dock'), null);
    assert.equal(customFab.getAttribute('data-st-dock'), null);

    // Opt-in .acu-desk-pet via picker Dock button
    picker.start();
    env.doc.dispatchAt('click', deskPet);
    assert.equal(picker.getLockedTarget()?.el, deskPet);
    env.doc.dispatchAt('click', env.doc.getElementById('st_sb_picker_dock_btn'));
    assert.equal(deskPet.getAttribute('data-st-dock'), 'parked');

    // Re-dock .solo-custom-fab (pure custom rule removal)
    picker.start();
    env.doc.dispatchAt('click', customFab);
    env.doc.dispatchAt('click', env.doc.getElementById('st_sb_picker_dock_btn'));
    assert.equal(customFab.getAttribute('data-st-dock'), 'parked');

    const saved = JSON.parse(env.store.get(FLOATING_DOCK_STORAGE_KEY));
    assert.equal(saved.includedDefaults.includes('.acu-desk-pet'), true);
    assert.equal(saved.customExcluded.includes('.solo-custom-fab'), false);
    assert.equal(saved.customExcluded.includes('.shadow-fab-btn'), true);

    picker.destroy();
    dock.destroy();
});

// ---------------------------------------------------------------------------
// 5. Review regressions: untracked 210x60 safety, full event suppression, Tailwind/special-char rules
// ---------------------------------------------------------------------------
test('V15.4-1.6: review regressions — untracked 210x60 never mutates widgets[0], pointer/mouse/touch release preserves lock, and special-char IDs/classes are skipped', async () => {
    const { createFloatingDockController } = await import('../extensions/ST-SpeedBoost/floating-dock.js');
    const { createDockElementPicker, deriveSafePickerRule } = await import('../extensions/ST-SpeedBoost/dock-picker.js');

    // 1. Tailwind/colon utility classes & CSS-metachar IDs are skipped in deriveSafePickerRule
    const tailwindEl = createMockElement('button', {
        id: 'ext:fab',
        classes: ['hover:bg-slate-800', 'w-1/2', 'bg-[#123456]', 'semantic-pill'],
        title: 'Fallback Title',
    });
    assert.equal(deriveSafePickerRule(tailwindEl), '.semantic-pill');

    const tailwindOnlyEl = createMockElement('button', {
        id: 'ns.bad[id]',
        classes: ['hover:bg-slate-800', 'bg-[#123456]', 'focus:ring-2'],
        title: 'Tailwind Widget',
    });
    assert.equal(deriveSafePickerRule(tailwindOnlyEl), 'Tailwind Widget');

    // 2. Unrelated widgets[0] is never mutated when picking an untracked 210x60 widget, and Dock reports docked: false
    const env = createPickerMockEnv({ viewportW: 1280, viewportH: 800 });
    const trackedFab = makeFixedWidget({ id: 'tracked-first-fab', left: 1180, top: 520, width: 48, height: 48, title: 'Tracked First' });
    const oversizedWidget = makeFixedWidget({
        id: 'oversized-mini-panel',
        classes: ['hover:bg-slate-800', 'mini-panel-box'],
        left: 20,
        top: 220,
        width: 210,
        height: 60,
        title: 'Oversized Panel',
    });
    const bgChat = createMockElement('div', { id: 'chat', rect: { left: 0, top: 0, width: 900, height: 700 } });
    env.body.appendChild(bgChat);
    env.body.appendChild(trackedFab);
    env.body.appendChild(oversizedWidget);

    const thirdPartyLog = [];
    for (const evType of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'click']) {
        oversizedWidget.addEventListener(evType, () => { thirdPartyLog.push(evType); });
    }

    const dock = createFloatingDockController({
        win: env.win,
        doc: env.doc,
        storage: env.storage,
        isMobile: false,
        isLan: false,
    });
    dock.setEnabled(true);
    assert.equal(dock.getState().widgets[0]?.fingerprint, 'id:tracked-first-fab');
    assert.equal(trackedFab.getAttribute('data-st-dock'), 'parked');

    /** @type {any[]} */
    const completions = [];
    const picker = createDockElementPicker({
        win: env.win,
        doc: env.doc,
        floatingDock: dock,
        onComplete: (payload) => { completions.push(payload); },
    });

    // Full pointer + mouse + touch gesture with slight finger drift onto bgChat on release must keep lock and block all 3rd-party handlers
    picker.start();
    const pd = env.doc.dispatchAt('pointerdown', oversizedWidget);
    const md = env.doc.dispatchAt('mousedown', oversizedWidget);
    const pu = env.doc.dispatchAt('pointerup', bgChat);
    const mu = env.doc.dispatchAt('mouseup', bgChat);
    const ck = env.doc.dispatchAt('click', bgChat);
    assert.equal(pd.immediateStopped, true);
    assert.equal(md.immediateStopped, true);
    assert.equal(pu.immediateStopped, true);
    assert.equal(mu.immediateStopped, true);
    assert.equal(ck.immediateStopped, true);
    assert.equal(picker.getLockedTarget()?.el, oversizedWidget);

    // Exclude action on oversized widget must NOT exclude widgets[0]
    env.doc.dispatchAt('click', env.doc.getElementById('st_sb_picker_exclude_btn'));
    assert.equal(completions.length, 1);
    assert.equal(completions[0].action, 'exclude');
    assert.equal(dock.getState().widgets[0].excluded, false);
    assert.equal(trackedFab.getAttribute('data-st-dock'), 'parked');

    // Touch-only gesture (touchstart -> touchend -> click) without pointerdown
    picker.start();
    const ts = env.doc.dispatchAt('touchstart', oversizedWidget);
    const te = env.doc.dispatchAt('touchend', bgChat);
    const tck = env.doc.dispatchAt('click', bgChat);
    assert.equal(ts.immediateStopped, true);
    assert.equal(te.immediateStopped, true);
    assert.equal(tck.immediateStopped, true);
    assert.equal(thirdPartyLog.length, 0);
    assert.equal(picker.getLockedTarget()?.el, oversizedWidget);

    // Mark trackedFab excluded manually first to ensure Dock on untracked widget does NOT un-exclude widgets[0]
    dock.setWidgetExcluded('id:tracked-first-fab', true);
    assert.equal(dock.getState().widgets[0].excluded, true);

    env.doc.dispatchAt('click', env.doc.getElementById('st_sb_picker_dock_btn'));
    assert.equal(completions.length, 2);
    assert.equal(completions[1].action, 'dock');
    assert.equal(completions[1].docked, false);
    assert.match(completions[1].message, /lớn hơn chuẩn khay/);
    assert.equal(dock.getState().widgets[0].excluded, true, 'Unrelated widgets[0] must remain untouched');

    picker.destroy();
    dock.destroy();
});

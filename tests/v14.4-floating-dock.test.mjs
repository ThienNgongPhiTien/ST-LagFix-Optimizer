// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ST_SPEEDBOOST_FILES } from '../modules/st-workspace.mjs';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));
const DOCK_MODULE_PATH = path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/floating-dock.js');

function kebabToCamel(prop) {
    return prop.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
}

function camelToKebab(prop) {
    return prop.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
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
        get cssText() {
            return [...map.entries()]
                .map(([k, v]) => `${k}: ${v.value}${v.priority ? ' !important' : ''};`)
                .join(' ');
        },
        _entries() {
            return new Map(map);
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
        isConnected: false,
        hidden: Boolean(opts.hidden),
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
            toggle(name, force) {
                if (force === undefined) {
                    if (classes.has(name)) { classes.delete(name); return false; }
                    classes.add(name); return true;
                }
                if (force) classes.add(name);
                else classes.delete(name);
                return Boolean(force);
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
        setRect(nextRect) {
            rect = {
                left: nextRect.left ?? rect.left,
                top: nextRect.top ?? rect.top,
                width: nextRect.width ?? rect.width,
                height: nextRect.height ?? rect.height,
                right: (nextRect.left ?? rect.left) + (nextRect.width ?? rect.width),
                bottom: (nextRect.top ?? rect.top) + (nextRect.height ?? rect.height),
            };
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
            const event = { target: el, currentTarget: el, preventDefault() {}, stopPropagation() {}, ...ev };
            const set = listeners.get(event.type);
            if (set) {
                for (const fn of Array.from(set)) {
                    fn.call(el, event);
                }
            }
            return true;
        },
        click() {
            el.dispatchEvent({ type: 'click', target: el });
        },
    };

    if (opts.type) attrs.set('type', opts.type);
    if (opts.alt) attrs.set('alt', opts.alt);
    if (opts.title) attrs.set('title', opts.title);

    return el;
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

function createMockEnv({ viewportW = 1280, viewportH = 800, isMobile = false } = {}) {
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

    /** @type {Map<string, Set<Function>>} */
    const docListeners = new Map();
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
        addEventListener(type, fn) {
            if (!docListeners.has(type)) docListeners.set(type, new Set());
            docListeners.get(type).add(fn);
        },
        removeEventListener(type, fn) {
            docListeners.get(type)?.delete(fn);
        },
        dispatchEvent(ev) {
            const set = docListeners.get(ev.type);
            if (set) {
                for (const fn of Array.from(set)) fn(ev);
            }
        },
    };

    const getComputedStyleFn = mockGetComputedStyle;

    /** @type {Array<{ cb: Function, targets: Array<{ target: any, opts: any }>, disconnected: boolean, trigger: (records: any[]) => void }>} */
    const observers = [];
    class MockMutationObserver {
        constructor(cb) {
            this.cb = cb;
            this.targets = [];
            this.disconnected = false;
            this.rec = {
                cb,
                targets: this.targets,
                disconnected: false,
                trigger: (records) => {
                    if (!this.disconnected) this.cb(records, this);
                },
            };
            observers.push(this.rec);
        }
        observe(target, opts) {
            this.disconnected = false;
            this.rec.disconnected = false;
            this.targets.push({ target, opts });
        }
        disconnect() {
            this.disconnected = true;
            this.rec.disconnected = true;
            this.targets.length = 0;
        }
        takeRecords() {
            return [];
        }
    }

    /** @type {Map<string, Set<Function>>} */
    const winListeners = new Map();
    /** @type {Array<{ id: number, cb: Function }>} */
    const rafQueue = [];
    let nextRafId = 1;
    /** @type {Array<{ id: number, cb: Function }>} */
    const idleQueue = [];
    let nextIdleId = 1;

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
        getComputedStyle: getComputedStyleFn,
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
        requestIdleCallback(cb) {
            const id = nextIdleId++;
            idleQueue.push({ id, cb });
            return id;
        },
        cancelIdleCallback(id) {
            const idx = idleQueue.findIndex((r) => r.id === id);
            if (idx >= 0) idleQueue.splice(idx, 1);
        },
        setTimeout,
        clearTimeout,
        addEventListener(type, fn) {
            if (!winListeners.has(type)) winListeners.set(type, new Set());
            winListeners.get(type).add(fn);
        },
        removeEventListener(type, fn) {
            winListeners.get(type)?.delete(fn);
        },
        dispatchEvent(ev) {
            const set = winListeners.get(ev.type);
            if (set) {
                for (const fn of Array.from(set)) fn(ev);
            }
        },
    };

    return {
        win,
        doc,
        body,
        storage,
        store,
        observers,
        htmlStyleWrites,
        getComputedStyleFn,
        flushRaf() {
            const batch = rafQueue.splice(0, rafQueue.length);
            for (const item of batch) item.cb(performance.now());
        },
        flushIdle() {
            const batch = idleQueue.splice(0, idleQueue.length);
            for (const item of batch) item.cb({ didTimeout: false, timeRemaining: () => 16 });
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
        computed: { position: 'fixed', display: 'flex', visibility: 'visible', opacity: '1', pointerEvents: 'auto' },
    });
}

// ---------------------------------------------------------------------------
// 1. Registration & static hygiene invariants
// ---------------------------------------------------------------------------
test('V14.4-1.1: ST_SPEEDBOOST_FILES registers floating-dock.js and static hygiene holds', async () => {
    assert.equal(ST_SPEEDBOOST_FILES.includes('floating-dock.js'), true, 'ST_SPEEDBOOST_FILES must include floating-dock.js');
    assert.equal(fs.existsSync(DOCK_MODULE_PATH), true, 'extensions/ST-SpeedBoost/floating-dock.js must exist');

    const src = fs.readFileSync(DOCK_MODULE_PATH, 'utf8');
    assert.match(src, /\/\/\s*@ts-check/);
    assert.match(src, /PolyForm Strict License 1\.0\.0/);
    assert.equal(/(?:from|import)\s+['"`][^'"`]*modules\//.test(src), false, 'floating-dock.js must never import modules/*');
    assert.equal(/shared-constants\.mjs/.test(src), false, 'floating-dock.js must never reference shared-constants.mjs');
    assert.equal(/\beval\s*\(|\bnew\s+Function\s*\(/.test(src), false, 'floating-dock.js must not use eval or new Function');
    assert.equal(/__ST_[A-Z0-9_]+__\s*=(?!=)/.test(src), false, 'floating-dock.js must not assign any __ST_*__ global');
    assert.equal(/html\[style/i.test(src), false, 'floating-dock.js must never reference html[style');
    assert.equal(/\/api\/settings\/save/.test(src), false, 'floating-dock.js must never call /api/settings/save');

    const mod = await import('../extensions/ST-SpeedBoost/floating-dock.js');
    assert.equal(mod.FLOATING_DOCK_STORAGE_KEY, 'st_sb_floating_dock_v1');
    assert.equal(Object.isFrozen(mod.DOCK_STYLE_PROPS), true);
    assert.deepEqual([...mod.DOCK_STYLE_PROPS], [
        'top',
        'right',
        'bottom',
        'left',
        'transform',
        'transform-origin',
        'visibility',
        'pointer-events',
        'z-index',
        'margin',
        'transition',
    ]);
});

// ---------------------------------------------------------------------------
// 2. Discovery & 6 archetypes + deny-list + containing-block filter (FM1)
// ---------------------------------------------------------------------------
test('V14.4-1.2: Discovery classifies icons, pills, edge-peeking mascots & depth-2 wrappers while rejecting containing-block ancestors, deny-list & modals (FM1)', async () => {
    const {
        classifyFloatingWidget,
        computeDockProjectionLayout,
        hasFixedContainingBlockAncestor,
        isDenyListedElement,
        createFloatingDockController,
    } = await import('../extensions/ST-SpeedBoost/floating-dock.js');

    const env = createMockEnv({ viewportW: 390, viewportH: 844, isMobile: true });
    const opts = { body: env.body, viewportW: 390, viewportH: 844, getComputedStyleFn: env.getComputedStyleFn };

    // Archetype 1: Round icon 48x48
    const roundIcon = makeFixedWidget({ id: 'ext-round-fab', left: 320, top: 300, width: 48, height: 48, title: 'Round FAB' });
    env.body.appendChild(roundIcon);
    const c1 = classifyFloatingWidget(roundIcon, opts);
    assert.equal(c1?.kind, 'icon');
    assert.equal(c1?.label, 'Round FAB');

    // Archetype 2: Wide pill 140x34
    const widePill = makeFixedWidget({ id: 'ext-pill-bar', left: 220, top: 420, width: 140, height: 34, textContent: 'Quick Panel' });
    env.body.appendChild(widePill);
    const c2 = classifyFloatingWidget(widePill, opts);
    assert.equal(c2?.kind, 'pill');
    assert.equal(c2?.label, 'Quick Panel');

    // Archetype 3: Edge-peeking tall mascot (left: -18, width: 64, height: 80 => visible 46px >= 12px)
    const mascot = makeFixedWidget({ id: 'ext-mascot', left: -18, top: 200, width: 64, height: 80, attrs: { 'aria-label': 'Mascot Pet' } });
    env.body.appendChild(mascot);
    const c3 = classifyFloatingWidget(mascot, opts);
    assert.equal(c3?.kind, 'icon');
    const mascotLayout = computeDockProjectionLayout(
        [{ id: c3.fingerprint, kind: c3.kind, width: c3.rect.width, height: c3.rect.height }],
        { viewportW: 390, viewportH: 844, edge: 'right', page: 0 },
    );
    assert.equal(mascotLayout.slots[0].scale, 46 / 80);

    // Archetype 4: Depth-2 widgets inside 0x0 wrapper and pointer-events: none wrapper
    const zeroWrapper = createMockElement('div', {
        id: 'ext-zero-root',
        rect: { left: 0, top: 0, width: 0, height: 0 },
        computed: { position: 'static', display: 'block', pointerEvents: 'auto' },
    });
    const nestedIconA = makeFixedWidget({ id: 'ext-nested-zero', left: 310, top: 500, width: 44, height: 44, title: 'Nested Zero' });
    zeroWrapper.appendChild(nestedIconA);
    env.body.appendChild(zeroWrapper);

    const peNoneWrapper = createMockElement('div', {
        id: 'ext-pe-none-root',
        rect: { left: 0, top: 0, width: 390, height: 844 },
        computed: { position: 'fixed', display: 'block', pointerEvents: 'none' },
    });
    const nestedIconB = makeFixedWidget({ id: 'ext-nested-pe', left: 310, top: 560, width: 44, height: 44, title: 'Nested PE' });
    peNoneWrapper.appendChild(nestedIconB);
    env.body.appendChild(peNoneWrapper);

    // Archetype 5: Containing-block ancestors MUST be rejected
    for (const [name, badStyle] of [
        ['transform', { transform: 'translateZ(0)' }],
        ['contain', { contain: 'layout' }],
        ['filter', { filter: 'blur(1px)' }],
        ['perspective', { perspective: '600px' }],
        ['backdropFilter', { backdropFilter: 'blur(4px)' }],
        ['willChange', { willChange: 'transform' }],
    ]) {
        const ancestor = createMockElement('div', {
            id: `bad-cb-${name}`,
            rect: { left: 0, top: 0, width: 0, height: 0 },
            computed: { position: 'static', ...badStyle },
        });
        const trapped = makeFixedWidget({ id: `trapped-${name}`, left: 20, top: 200, width: 48, height: 48 });
        ancestor.appendChild(trapped);
        env.body.appendChild(ancestor);
        assert.equal(hasFixedContainingBlockAncestor(trapped, env.body, env.getComputedStyleFn), true, `Must detect ${name} ancestor`);
        assert.equal(classifyFloatingWidget(trapped, opts), null, `Must reject widget inside ${name} ancestor`);
    }

    // Hard deny-list checks
    const denyCases = [
        createMockElement('script'),
        createMockElement('style'),
        createMockElement('link'),
        createMockElement('meta'),
        createMockElement('template'),
        createMockElement('dialog'),
        createMockElement('iframe', { rect: { left: 20, top: 20, width: 48, height: 48 }, computed: { position: 'fixed' } }),
        createMockElement('noscript'),
        makeFixedWidget({ id: 'top-bar' }),
        makeFixedWidget({ id: 'top-settings-holder' }),
        makeFixedWidget({ id: 'sheld' }),
        makeFixedWidget({ id: 'chat' }),
        makeFixedWidget({ id: 'send_form' }),
        makeFixedWidget({ id: 'form_sheld' }),
        makeFixedWidget({ id: 'qr--bar' }),
        makeFixedWidget({ id: 'qr--popoutTrigger' }),
        makeFixedWidget({ id: 'custom-qr-launcher' }),
        makeFixedWidget({ classes: ['qr--button'] }),
        makeFixedWidget({ id: 'left-nav-panel' }),
        makeFixedWidget({ id: 'right-nav-panel' }),
        makeFixedWidget({ id: 'movingDivs' }),
        makeFixedWidget({ id: 'bg1' }),
        makeFixedWidget({ id: 'bg_custom' }),
        makeFixedWidget({ id: 'dialogue_popup' }),
        makeFixedWidget({ id: 'shadow_popup' }),
        makeFixedWidget({ id: 'toast-container' }),
        makeFixedWidget({ classes: ['drawer'] }),
        makeFixedWidget({ classes: ['drawer-content'] }),
        makeFixedWidget({ classes: ['popup'] }),
        makeFixedWidget({ classes: ['TH-popup'] }),
        makeFixedWidget({ classes: ['vfm'] }),
        makeFixedWidget({ classes: ['select2-container'] }),
        makeFixedWidget({ attrs: { 'data-tippy-root': '' } }),
        makeFixedWidget({ classes: ['tippy-box'] }),
        makeFixedWidget({ attrs: { role: 'dialog' } }),
        makeFixedWidget({ attrs: { 'aria-modal': 'true' } }),
        makeFixedWidget({ id: 'st_sb_floating_dock' }),
        makeFixedWidget({ classes: ['st-speedboost-box'] }),
        makeFixedWidget({ id: 'st-steady-read-pill' }),
        makeFixedWidget({ id: 'st-v9-perf-hud' }),
        makeFixedWidget({ id: 'st-lag-profiler-host' }),
    ];
    for (const denied of denyCases) {
        assert.equal(isDenyListedElement(denied), true, `Must deny ${denied.tagName}#${denied.id}.${denied.className}`);
        assert.equal(classifyFloatingWidget(denied, opts), null);
    }

    // Container holding a visible <textarea> MUST be rejected
    const withTextarea = makeFixedWidget({ id: 'ext-input-box', width: 90, height: 60 });
    withTextarea.appendChild(createMockElement('textarea', { rect: { left: 20, top: 120, width: 80, height: 40 } }));
    assert.equal(isDenyListedElement(withTextarea), true);
    assert.equal(classifyFloatingWidget(withTextarea, opts), null);

    // Oversized modal 320x260 MUST be rejected
    const modal = makeFixedWidget({ id: 'ext-big-modal', left: 30, top: 120, width: 320, height: 260 });
    env.body.appendChild(modal);
    assert.equal(classifyFloatingWidget(modal, opts), null);

    // Controller scan finds the exact 5 valid widgets (3 depth-1 + 2 depth-2)
    const ctrl = createFloatingDockController({ win: env.win, doc: env.doc, storage: env.storage, isMobile: true });
    const snap = ctrl.rescan();
    assert.equal(snap.totalDetected, 5);
    assert.deepEqual(
        snap.widgets.map((w) => w.fingerprint).toSorted(),
        ['id:ext-mascot', 'id:ext-nested-pe', 'id:ext-nested-zero', 'id:ext-pill-bar', 'id:ext-round-fab'],
    );
    ctrl.destroy();
});

// ---------------------------------------------------------------------------
// 3. Zero-reparenting, StyleSnapshot, park/project, pagination > 12,
//    probeAfterTap auto-release, full restore on disable (FM1)
// ---------------------------------------------------------------------------
test('V14.4-1.3: Zero-reparenting, lossless StyleSnapshot, park/project, pagination > 12, auto-release & full restore (FM1)', async () => {
    const {
        captureStyleSnapshot,
        restoreStyleSnapshot,
        createFloatingDockController,
    } = await import('../extensions/ST-SpeedBoost/floating-dock.js');

    const env = createMockEnv({ viewportW: 1280, viewportH: 800, isMobile: false });

    // Standalone lossless StyleSnapshot unit check (preserves !important and clears originally unset)
    const snapEl = makeFixedWidget({
        id: 'snap-target',
        inlineStyle: {
            top: '24px !important',
            left: '16px',
            zIndex: '4500 !important',
        },
    });
    const savedSnap = captureStyleSnapshot(snapEl);
    assert.deepEqual(savedSnap.top, { value: '24px', priority: 'important' });
    assert.deepEqual(savedSnap.left, { value: '16px', priority: '' });
    assert.deepEqual(savedSnap['z-index'], { value: '4500', priority: 'important' });
    assert.deepEqual(savedSnap.visibility, { value: '', priority: '' });

    snapEl.style.setProperty('top', '300px', 'important');
    snapEl.style.setProperty('left', '400px', 'important');
    snapEl.style.setProperty('visibility', 'hidden', 'important');
    snapEl.style.setProperty('pointer-events', 'none', 'important');
    snapEl.style.setProperty('z-index', '9997', 'important');

    restoreStyleSnapshot(snapEl, savedSnap);
    assert.equal(snapEl.style.getPropertyValue('top'), '24px');
    assert.equal(snapEl.style.getPropertyPriority('top'), 'important');
    assert.equal(snapEl.style.getPropertyValue('left'), '16px');
    assert.equal(snapEl.style.getPropertyPriority('left'), '');
    assert.equal(snapEl.style.getPropertyValue('z-index'), '4500');
    assert.equal(snapEl.style.getPropertyPriority('z-index'), 'important');
    assert.equal(snapEl.style.getPropertyValue('visibility'), '');
    assert.equal(snapEl.style.getPropertyValue('pointer-events'), '');

    // Populate 15 widgets (13 icons + 2 pills) to test pagination > 12
    const widgets = [];
    for (let i = 0; i < 15; i++) {
        const isPill = i >= 13;
        const el = makeFixedWidget({
            id: `ext-widget-${i}`,
            left: 20 + (i % 5) * 60,
            top: 80 + Math.floor(i / 5) * 60,
            width: isPill ? 140 : 48,
            height: isPill ? 34 : 48,
            inlineStyle: i === 0
                ? { top: '80px !important', left: '20px', transform: 'translateY(-4px)' }
                : {},
        });
        env.body.appendChild(el);
        widgets.push(el);
    }

    const ctrl = createFloatingDockController({ win: env.win, doc: env.doc, storage: env.storage, isMobile: false });
    ctrl.setEnabled(true);

    // Park check: ONLY visibility: hidden !important & pointer-events: none !important; never display:none / opacity:0; parent unchanged
    for (const el of widgets) {
        assert.equal(el.parentNode, env.body, 'Zero-reparenting violated on park');
        assert.equal(el.getAttribute('data-st-dock'), 'parked');
        assert.equal(el.style.getPropertyValue('visibility'), 'hidden');
        assert.equal(el.style.getPropertyPriority('visibility'), 'important');
        assert.equal(el.style.getPropertyValue('pointer-events'), 'none');
        assert.equal(el.style.getPropertyPriority('pointer-events'), 'important');
        assert.notEqual(el.style.getPropertyValue('display'), 'none');
        assert.notEqual(el.style.getPropertyValue('opacity'), '0');
    }

    // Open check: page 0 projects 12 widgets with z-index 9997; remaining 3 stay parked
    ctrl.open();
    const sOpen = ctrl.getState();
    assert.equal(sOpen.isOpen, true);
    assert.equal(sOpen.totalPages, 2);
    assert.equal(sOpen.page, 0);
    assert.equal(widgets.filter((el) => el.getAttribute('data-st-dock') === 'projected').length, 12);
    assert.equal(widgets.filter((el) => el.getAttribute('data-st-dock') === 'parked').length, 3);
    for (const el of widgets.slice(0, 12)) {
        assert.equal(el.parentNode, env.body, 'Zero-reparenting violated on project');
        assert.equal(el.style.getPropertyValue('z-index'), '9997');
        assert.equal(el.style.getPropertyPriority('z-index'), 'important');
        assert.equal(el.style.getPropertyValue('transform-origin'), 'top left');
        assert.equal(el.style.getPropertyValue('visibility'), 'visible');
        assert.equal(el.style.getPropertyValue('pointer-events'), 'auto');
    }

    // Switch to page 1: 3 projected (1 icon + 2 pills with scale(1)/none), first 12 parked cleanly without stale z-index
    ctrl.setPage(1);
    assert.equal(ctrl.getState().page, 1);
    assert.equal(widgets.filter((el) => el.getAttribute('data-st-dock') === 'projected').length, 3);
    assert.equal(widgets.filter((el) => el.getAttribute('data-st-dock') === 'parked').length, 12);
    assert.equal(widgets[1].style.getPropertyValue('z-index'), '', 'Off-page parked widget must not retain projection z-index');
    assert.equal(widgets[13].style.getPropertyValue('transform'), 'none', 'Pill widget must project unscaled (scale=1)');

    // Unexpanded pill must NOT be falsely released by probeAfterTap
    assert.equal(ctrl.probeAfterTap(widgets[13]), false);
    assert.equal(widgets[13].getAttribute('data-st-dock'), 'projected');

    // Back to page 0, simulate widget[0] expanding in-place to 180x220px -> auto-release restores exact StyleSnapshot
    ctrl.setPage(0);
    widgets[0].setRect({ left: 20, top: 80, width: 180, height: 220 });
    assert.equal(ctrl.probeAfterTap(widgets[0]), true);
    assert.equal(widgets[0].getAttribute('data-st-dock'), 'released');
    assert.equal(widgets[0].style.getPropertyValue('top'), '80px');
    assert.equal(widgets[0].style.getPropertyPriority('top'), 'important');
    assert.equal(widgets[0].style.getPropertyValue('left'), '20px');
    assert.equal(widgets[0].style.getPropertyValue('transform'), 'translateY(-4px)');
    assert.equal(widgets[0].style.getPropertyValue('z-index'), '');
    assert.equal(widgets[0].style.getPropertyValue('visibility'), '');

    // Closing dock leaves released widget restored
    ctrl.close();
    assert.equal(widgets[0].getAttribute('data-st-dock'), 'released');
    assert.equal(widgets[0].style.getPropertyValue('visibility'), '');

    // Disabling dock restores 100% of widgets & clears data-st-dock
    ctrl.setEnabled(false);
    assert.equal(ctrl.getState().dockedCount, 0);
    assert.equal(widgets[0].getAttribute('data-st-dock'), null);
    assert.equal(widgets[0].style.getPropertyValue('top'), '80px');
    assert.equal(widgets[0].style.getPropertyPriority('top'), 'important');
    assert.equal(widgets[0].style.getPropertyValue('left'), '20px');
    assert.equal(widgets[0].style.getPropertyPriority('left'), '');
    assert.equal(widgets[0].style.getPropertyValue('transform'), 'translateY(-4px)');
    for (const el of widgets.slice(1)) {
        assert.equal(el.getAttribute('data-st-dock'), null);
        assert.equal(el.style.getPropertyValue('visibility'), '');
        assert.equal(el.style.getPropertyValue('pointer-events'), '');
        assert.equal(el.style.getPropertyValue('z-index'), '');
    }
    ctrl.destroy();
});

// ---------------------------------------------------------------------------
// 4. Defaults, first-enable, mobile banner, mutual exclusion (FM2), clamping,
//    drag translate3d, exclude/restore, fingerprint, MutationObserver, mock DOM
// ---------------------------------------------------------------------------
test('V14.4-1.4: Defaults, first-enable style, mobile banner, onBeforeEnable (FM2), drag, exclude, fingerprint, observer & minimal mock DOM', async () => {
    const {
        FLOATING_DOCK_STORAGE_KEY,
        readFloatingDockConfig,
        writeFloatingDockConfig,
        computeWidgetFingerprint,
        createFloatingDockController,
    } = await import('../extensions/ST-SpeedBoost/floating-dock.js');

    // Corrupted JSON & throwing storage resilience
    const badStorage = {
        getItem() { return '{corrupted'; },
        setItem() { throw new Error('quota'); },
    };
    const fallbackDesktop = readFloatingDockConfig(badStorage, { isMobile: false });
    assert.equal(fallbackDesktop.enabled, false);
    assert.equal(fallbackDesktop.style, 'fab');
    assert.equal(fallbackDesktop.edge, 'right');
    assert.equal(fallbackDesktop.edgeYPercent, 56);
    assert.equal(fallbackDesktop.autoCollapseAfterTap, true);

    const fallbackMobile = readFloatingDockConfig({ getItem() { throw new Error('blocked'); } }, { isMobile: true });
    assert.equal(fallbackMobile.style, 'handle');
    assert.doesNotThrow(() => writeFloatingDockConfig(fallbackMobile, badStorage));

    // Fingerprint priority & stability
    const elNamed = createMockElement('div', { id: 'my-helper-btn', classes: ['btn', 'active'] });
    assert.equal(computeWidgetFingerprint(elNamed), 'id:my-helper-btn');

    const elHashed1 = createMockElement('div', {
        id: 'widget-a1b2c3d4',
        attrs: { 'data-extension': 'Memory Helper' },
    });
    assert.equal(computeWidgetFingerprint(elHashed1), 'attr:div:memory helper');

    const elHashed2 = createMockElement('button', {
        id: 'fab_12345678',
        classes: ['open', 'st-temp', 'zeta-btn', 'alpha-fab', 'active', 'hover'],
        textContent: '  Hello   World  ',
    });
    const fpBefore = computeWidgetFingerprint(elHashed2);
    assert.equal(fpBefore, 'cls:button:alpha-fab.zeta-btn:hello world');
    elHashed2.classList.remove('open', 'active');
    elHashed2.classList.add('focus', 'show');
    assert.equal(computeWidgetFingerprint(elHashed2), fpBefore, 'Fingerprint must ignore dynamic state classes');

    // Mobile banner (>= 3 widgets), first-enable mobile handle + right, onBeforeEnable order (FM2)
    const env = createMockEnv({ viewportW: 390, viewportH: 844, isMobile: true });
    const w1 = makeFixedWidget({ id: 'ext-one', left: 320, top: 140, width: 48, height: 48 });
    const w2 = makeFixedWidget({ id: 'ext-two', left: 320, top: 210, width: 48, height: 48 });
    const w3 = makeFixedWidget({ id: 'ext-three', left: 320, top: 280, width: 48, height: 48 });
    env.body.appendChild(w1);
    env.body.appendChild(w2);
    env.body.appendChild(w3);

    // Simulate legacy st-hide-floating-widgets hiding widgets until onBeforeEnable clears it
    let legacyHideActive = true;
    const origGetCS = env.win.getComputedStyle;
    env.win.getComputedStyle = (el) => {
        const cs = origGetCS(el);
        if (legacyHideActive && el?.id?.startsWith('ext-')) {
            return { ...cs, visibility: 'hidden', pointerEvents: 'none' };
        }
        return cs;
    };

    const callOrder = [];
    const ctrl = createFloatingDockController({
        win: env.win,
        doc: env.doc,
        storage: env.storage,
        isMobile: true,
        onBeforeEnable() {
            callOrder.push('onBeforeEnable');
            legacyHideActive = false;
        },
        onStateChange(snap) {
            if (snap.config.enabled) callOrder.push(`enabled:${snap.dockedCount}`);
        },
    });

    // Clear legacy flag momentarily to inspect initial banner state before enabling
    legacyHideActive = false;
    assert.equal(ctrl.rescan().shouldShowMobileBanner, true, 'Mobile banner must appear when >= 3 widgets and disabled');
    ctrl.dismissMobileBanner();
    assert.equal(ctrl.getState().shouldShowMobileBanner, false);

    // Re-activate legacy hide to verify FM2 mutual exclusion runs BEFORE scan & park
    legacyHideActive = true;
    ctrl.setEnabled(true);
    assert.equal(callOrder[0], 'onBeforeEnable');
    assert.equal(ctrl.getConfig().style, 'handle');
    assert.equal(ctrl.getConfig().edge, 'right');
    assert.equal(ctrl.getConfig().hasConfiguredOnce, true);
    assert.equal(ctrl.getState().dockedCount, 3, 'All 3 widgets must be discovered & parked after onBeforeEnable clears legacy hide');
    assert.ok(env.store.has(FLOATING_DOCK_STORAGE_KEY));

    // Clamping [12, 82]
    ctrl.setEdgeYPercent(2);
    assert.equal(ctrl.getConfig().edgeYPercent, 12);
    ctrl.setEdgeYPercent(99);
    assert.equal(ctrl.getConfig().edgeYPercent, 82);

    // Vertical drag uses translate3d without touching document.documentElement.style
    const trigger = env.doc.getElementById('st_sb_dock_trigger');
    assert.ok(trigger, 'Trigger button #st_sb_dock_trigger must be mounted');
    ctrl.setEdgeYPercent(50);
    env.htmlStyleWrites.length = 0;

    trigger.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 1, clientX: 380, clientY: 422 });
    trigger.dispatchEvent({ type: 'pointermove', pointerId: 1, clientX: 380, clientY: 322 });
    env.flushRaf();
    assert.match(trigger.style.getPropertyValue('transform'), /^translate3d\(0,\s*\d+px,\s*0\)$/);
    trigger.dispatchEvent({ type: 'pointerup', pointerId: 1, clientX: 380, clientY: 322 });
    assert.equal(ctrl.getState().isOpen, false, 'Dragging >= 8px must not open dock');
    assert.ok(ctrl.getConfig().edgeYPercent < 50 && ctrl.getConfig().edgeYPercent >= 12);
    assert.equal(env.htmlStyleWrites.length, 0, 'Drag must never write document.documentElement.style');

    // Short tap (< 8px) opens dock
    trigger.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 2, clientX: 380, clientY: 300 });
    trigger.dispatchEvent({ type: 'pointerup', pointerId: 2, clientX: 381, clientY: 302 });
    assert.equal(ctrl.getState().isOpen, true);
    ctrl.close();

    // Per-widget exclude immediately restores only that widget
    ctrl.setWidgetExcluded('id:ext-two', true);
    assert.equal(w2.getAttribute('data-st-dock'), null);
    assert.equal(w2.style.getPropertyValue('visibility'), '');
    assert.equal(w1.getAttribute('data-st-dock'), 'parked');
    assert.equal(w3.getAttribute('data-st-dock'), 'parked');
    assert.equal(ctrl.getState().dockedCount, 2);

    ctrl.resetExcluded();
    assert.equal(w2.getAttribute('data-st-dock'), 'parked');
    assert.equal(ctrl.getState().dockedCount, 3);

    // Late-widget MutationObserver: __stBypassCoalescer === true & paused during __ST_IS_SCROLLING__
    assert.ok(env.observers.length >= 1, 'MutationObserver must be attached while enabled');
    const activeObs = env.observers[env.observers.length - 1];
    assert.equal(/** @type {any} */ (activeObs.cb).__stBypassCoalescer, true);

    const lateWidget = makeFixedWidget({ id: 'ext-late-arrival', left: 320, top: 360, width: 48, height: 48 });
    env.body.appendChild(lateWidget);

    const prevScrolling = globalThis.__ST_IS_SCROLLING__;
    try {
        globalThis.__ST_IS_SCROLLING__ = true;
        activeObs.trigger([{ addedNodes: [lateWidget], removedNodes: [] }]);
        env.flushIdle();
        assert.equal(ctrl.getState().totalDetected, 3, 'Scan must stay paused while __ST_IS_SCROLLING__ === true');

        globalThis.__ST_IS_SCROLLING__ = false;
        await new Promise((r) => setTimeout(r, 290));
        env.flushIdle();
        assert.equal(ctrl.getState().totalDetected, 4, 'Late widget must be picked up once scrolling ends');
        assert.equal(lateWidget.getAttribute('data-st-dock'), 'parked');
    } finally {
        if (prevScrolling === undefined) delete globalThis.__ST_IS_SCROLLING__;
        else globalThis.__ST_IS_SCROLLING__ = prevScrolling;
    }

    // Desktop first-enable chooses 'fab'
    const envDesktop = createMockEnv({ viewportW: 1366, viewportH: 900, isMobile: false });
    const desktopCtrl = createFloatingDockController({ win: envDesktop.win, doc: envDesktop.doc, storage: envDesktop.storage, isMobile: false });
    desktopCtrl.setEnabled(true);
    assert.equal(desktopCtrl.getConfig().style, 'fab');
    assert.equal(desktopCtrl.getConfig().edge, 'right');
    desktopCtrl.destroy();

    ctrl.destroy();

    // Minimal mock DOM resilience (missing body, MutationObserver, getComputedStyle, addEventListener)
    assert.doesNotThrow(() => {
        const minCtrl = createFloatingDockController({
            win: {},
            doc: { createElement: () => ({ style: {} }) },
            storage: null,
        });
        minCtrl.rescan();
        minCtrl.setEnabled(true);
        minCtrl.open();
        minCtrl.close();
        minCtrl.setEnabled(false);
        minCtrl.destroy();
    });
});

// ---------------------------------------------------------------------------
// 5. Auto-collapse after tap, child popup auto-release & re-dock, layout clamp,
//    Phase 1/Phase 2 batching order & cold-boot persistence
// ---------------------------------------------------------------------------
test('V14.4-1.5: Auto-collapse, child-popup release & shrink re-dock, layout viewport clamp, batched read/write & cold-boot', async () => {
    const {
        FLOATING_DOCK_STORAGE_KEY,
        computeDockProjectionLayout,
        createFloatingDockController,
    } = await import('../extensions/ST-SpeedBoost/floating-dock.js');

    // Layout viewport clamping across mobile/desktop & left/right edges
    const items = [
        { id: 'i1', kind: /** @type {'icon'} */ ('icon'), width: 48, height: 48 },
        { id: 'i2', kind: /** @type {'icon'} */ ('icon'), width: 48, height: 48 },
        { id: 'i3', kind: /** @type {'icon'} */ ('icon'), width: 48, height: 48 },
        { id: 'i4', kind: /** @type {'icon'} */ ('icon'), width: 48, height: 48 },
        { id: 'p1', kind: /** @type {'pill'} */ ('pill'), width: 160, height: 34 },
    ];
    for (const [vw, vh, edge] of [
        [390, 844, 'right'],
        [390, 844, 'left'],
        [1366, 900, 'right'],
        [1366, 900, 'left'],
    ]) {
        const lay = computeDockProjectionLayout(items, {
            viewportW: Number(vw),
            viewportH: Number(vh),
            edge: /** @type {'left' | 'right'} */ (edge),
            page: 0,
        });
        assert.ok(lay.panelRect.left >= 8, 'panelRect.left must stay >= 8');
        assert.ok(lay.panelRect.left + lay.panelRect.width <= Number(vw) - 8, 'panelRect must stay within viewportW - 8');
        assert.ok(lay.panelRect.top >= 8, 'panelRect.top must stay >= 8');
        assert.ok(lay.panelRect.top + lay.panelRect.height <= Number(vh) - 8, 'panelRect must stay within viewportH - 8');
        const pillSlot = lay.slots.find((s) => s.id === 'p1');
        assert.equal(pillSlot?.scale, 1);
    }

    const env = createMockEnv({ viewportW: 390, viewportH: 844, isMobile: true });
    const iconA = makeFixedWidget({ id: 'ext-tap-a', left: 320, top: 200, width: 48, height: 48 });
    const iconB = makeFixedWidget({ id: 'ext-tap-b', left: 320, top: 260, width: 48, height: 48 });
    env.body.appendChild(iconA);
    env.body.appendChild(iconB);

    // Track read vs write ordering during rescan()
    const ops = [];
    const origGetCS = env.win.getComputedStyle;
    env.win.getComputedStyle = (el) => {
        if (el === iconA || el === iconB) ops.push('read');
        return origGetCS(el);
    };
    const origSetPropA = iconA.style.setProperty.bind(iconA.style);
    iconA.style.setProperty = (...args) => {
        ops.push('write');
        return origSetPropA(...args);
    };
    const origSetPropB = iconB.style.setProperty.bind(iconB.style);
    iconB.style.setProperty = (...args) => {
        ops.push('write');
        return origSetPropB(...args);
    };

    const ctrl = createFloatingDockController({ win: env.win, doc: env.doc, storage: env.storage, isMobile: true });
    ops.length = 0;
    ctrl.setEnabled(true);
    const firstWriteIdx = ops.indexOf('write');
    const lastReadIdx = ops.lastIndexOf('read');
    assert.ok(firstWriteIdx > 0 && lastReadIdx < firstWriteIdx, `Expected all Phase 1 reads before Phase 2 writes, got: ${ops.join(',')}`);

    // Child popup expansion (> 120px) inside 48x48 widget triggers auto-release; shrinking re-docks on next rescan
    ctrl.open();
    const childMenu = createMockElement('div', {
        rect: { left: 100, top: 200, width: 160, height: 180 },
        computed: { display: 'block', visibility: 'visible' },
    });
    iconA.appendChild(childMenu);
    assert.equal(ctrl.probeAfterTap(iconA), true);
    assert.equal(iconA.getAttribute('data-st-dock'), 'released');

    iconA.removeChild(childMenu);
    ctrl.rescan();
    assert.equal(iconA.getAttribute('data-st-dock'), 'projected', 'Shrunk released widget must re-dock cleanly on rescan');

    // Auto-collapse after 80ms when autoCollapseAfterTap is true
    env.doc.dispatchEvent({ type: 'click', target: iconB });
    await new Promise((r) => setTimeout(r, 110));
    assert.equal(ctrl.getState().isOpen, false, 'Dock must auto-collapse after tapping widget');

    // Stay open when autoCollapseAfterTap is false; Escape & scrim close cleanly
    ctrl.setAutoCollapseAfterTap(false);
    ctrl.open();
    env.doc.dispatchEvent({ type: 'click', target: iconB });
    await new Promise((r) => setTimeout(r, 110));
    assert.equal(ctrl.getState().isOpen, true, 'Dock must stay open when autoCollapseAfterTap is false');

    env.doc.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault() {} });
    assert.equal(ctrl.getState().isOpen, false, 'Escape key must close open dock');

    ctrl.open();
    env.doc.getElementById('st_sb_dock_scrim')?.click();
    assert.equal(ctrl.getState().isOpen, false, 'Clicking scrim must close open dock');

    ctrl.setStyle('fab');
    ctrl.setEdge('left');
    assert.equal(ctrl.getConfig().style, 'fab');
    assert.equal(ctrl.getConfig().edge, 'left');
    ctrl.destroy();

    // Cold-boot when storage already has enabled: true runs onBeforeEnable & parks widgets immediately
    assert.ok(env.storage.getItem(FLOATING_DOCK_STORAGE_KEY));
    let coldBeforeEnableCalls = 0;
    const coldCtrl = createFloatingDockController({
        win: env.win,
        doc: env.doc,
        storage: env.storage,
        isMobile: true,
        onBeforeEnable() { coldBeforeEnableCalls++; },
    });
    assert.equal(coldBeforeEnableCalls, 1);
    assert.equal(coldCtrl.getState().dockedCount, 2);
    assert.equal(iconA.getAttribute('data-st-dock'), 'parked');
    coldCtrl.destroy();
});

// ---------------------------------------------------------------------------
// 6. Additive: customExcluded rules (matchesCustomExclusionRule, add/remove/reset,
//    malformed selectors, live restore & late-widget skip)
// ---------------------------------------------------------------------------
test('V14.4-1.6: customExcluded rules match #id/.class/keyword safely, restore live parked widgets & skip late widgets', async () => {
    const {
        FLOATING_DOCK_STORAGE_KEY,
        readFloatingDockConfig,
        writeFloatingDockConfig,
        matchesCustomExclusionRule,
        createFloatingDockController,
    } = await import('../extensions/ST-SpeedBoost/floating-dock.js');

    // Config defaults, trimming, case-insensitive dedupe, 120-char & 100-entry caps
    const emptyCfg = readFloatingDockConfig(null, { isMobile: false });
    assert.deepEqual(emptyCfg.customExcluded, []);

    const manyRules = ['  #Alpha  ', '#alpha', '', '   ', '.BetaBtn', '.betabtn', 'x'.repeat(160)];
    for (let i = 0; i < 120; i++) manyRules.push(`rule-${i}`);
    const sanitized = writeFloatingDockConfig({ customExcluded: manyRules }, null);
    assert.equal(sanitized.customExcluded.length, 100);
    assert.equal(sanitized.customExcluded[0], '#Alpha');
    assert.equal(sanitized.customExcluded[1], '.BetaBtn');
    assert.equal(sanitized.customExcluded[2].length, 120);

    // matchesCustomExclusionRule: #id, .class, plain keyword & malformed selectors throwing SyntaxError
    const pgWidget = makeFixedWidget({
        id: 'PgQuotaBtn',
        classes: ['pg-quota-pill', 'ext-pill'],
        title: 'PG Quota Monitor',
        textContent: 'PG Quota 80%',
        attrs: { 'data-ext': 'pg-quota' },
    });
    // Simulate real browser Element.prototype.matches throwing SyntaxError on malformed selectors
    const origMatches = pgWidget.matches.bind(pgWidget);
    pgWidget.matches = (sel) => {
        if (sel.includes('===') || sel.includes('###') || sel.includes(':bad(')) {
            throw new SyntaxError(`Invalid selector: ${sel}`);
        }
        return origMatches(sel);
    };

    assert.equal(matchesCustomExclusionRule(pgWidget, '#pgquotabtn'), true);
    assert.equal(matchesCustomExclusionRule(pgWidget, '#PgQuotaBtn'), true);
    assert.equal(matchesCustomExclusionRule(pgWidget, '#other-id'), false);
    assert.equal(matchesCustomExclusionRule(pgWidget, '.PG-QUOTA-PILL'), true);
    assert.equal(matchesCustomExclusionRule(pgWidget, '.pg-quota'), false);
    assert.equal(matchesCustomExclusionRule(pgWidget, '[data-ext="pg-quota"]'), true);
    assert.equal(matchesCustomExclusionRule(pgWidget, 'pg quota'), true);
    assert.equal(matchesCustomExclusionRule(pgWidget, 'monitor', { label: 'PG Quota Monitor' }), true);
    assert.equal(matchesCustomExclusionRule(pgWidget, 'id:pgquotabtn', { fingerprint: 'id:PgQuotaBtn' }), true);
    assert.equal(matchesCustomExclusionRule(pgWidget, '   '), false);
    assert.doesNotThrow(() => {
        assert.equal(matchesCustomExclusionRule(pgWidget, '[invalid==='), false);
        assert.equal(matchesCustomExclusionRule(pgWidget, '###???'), false);
        assert.equal(matchesCustomExclusionRule(pgWidget, '.foo:bad('), false);
    });

    // Live controller integration: add/dedupe/restore/remove/reset + widget metadata + late-widget skip
    const env = createMockEnv({ viewportW: 1280, viewportH: 800, isMobile: false });
    const wKeep = makeFixedWidget({
        id: 'ext-keep',
        classes: ['keep-fab'],
        left: 20,
        top: 100,
        width: 48,
        height: 48,
        title: 'Keep Widget',
    });
    const wTarget = makeFixedWidget({
        id: 'PgQuotaTrigger',
        classes: ['quota-badge', 'floating-chip'],
        left: 20,
        top: 180,
        width: 140,
        height: 34,
        textContent: 'PG Quota',
        inlineStyle: { top: '180px !important', left: '20px' },
    });
    const wManual = makeFixedWidget({
        id: 'ext-manual',
        classes: ['manual-fab'],
        left: 20,
        top: 240,
        width: 48,
        height: 48,
        title: 'Manual Pin',
    });
    env.body.appendChild(wKeep);
    env.body.appendChild(wTarget);
    env.body.appendChild(wManual);

    const ctrl = createFloatingDockController({ win: env.win, doc: env.doc, storage: env.storage, isMobile: false });
    ctrl.setEnabled(true);
    assert.equal(wKeep.getAttribute('data-st-dock'), 'parked');
    assert.equal(wTarget.getAttribute('data-st-dock'), 'parked');
    assert.equal(wManual.getAttribute('data-st-dock'), 'parked');

    // Reject empty/whitespace rules
    assert.deepEqual(ctrl.addCustomExclusion('   '), { added: false, normalized: '' });

    // Exclude wManual via 1-tap toggle and wTarget via custom keyword rule
    ctrl.setWidgetExcluded('id:ext-manual', true);
    const addRes = ctrl.addCustomExclusion('  PG Quota  ');
    assert.deepEqual(addRes, { added: true, normalized: 'PG Quota' });
    assert.deepEqual(ctrl.addCustomExclusion('pg quota'), { added: false, normalized: 'pg quota' });

    // Persisted in localStorage
    const savedRaw = env.storage.getItem(FLOATING_DOCK_STORAGE_KEY);
    assert.ok(savedRaw && JSON.parse(savedRaw).customExcluded.includes('PG Quota'));

    // wTarget immediately restored to exact StyleSnapshot; wKeep stays parked
    assert.equal(wTarget.getAttribute('data-st-dock'), null);
    assert.equal(wTarget.style.getPropertyValue('top'), '180px');
    assert.equal(wTarget.style.getPropertyPriority('top'), 'important');
    assert.equal(wTarget.style.getPropertyValue('left'), '20px');
    assert.equal(wTarget.style.getPropertyValue('visibility'), '');
    assert.equal(wTarget.style.getPropertyValue('pointer-events'), '');
    assert.equal(wKeep.getAttribute('data-st-dock'), 'parked');

    // getState().widgets exposes id, className, excludedBy, matchedRule
    const snapAfterRule = ctrl.getState();
    assert.equal(snapAfterRule.dockedCount, 1);
    const keepInfo = snapAfterRule.widgets.find((w) => w.fingerprint === 'id:ext-keep');
    const targetInfo = snapAfterRule.widgets.find((w) => w.fingerprint === 'id:PgQuotaTrigger');
    const manualInfo = snapAfterRule.widgets.find((w) => w.fingerprint === 'id:ext-manual');
    assert.equal(keepInfo?.id, 'ext-keep');
    assert.equal(keepInfo?.className, 'keep-fab');
    assert.equal(keepInfo?.excluded, false);
    assert.equal(keepInfo?.excludedBy, null);
    assert.equal(keepInfo?.matchedRule, null);
    assert.equal(targetInfo?.id, 'PgQuotaTrigger');
    assert.equal(targetInfo?.className, 'quota-badge floating-chip');
    assert.equal(targetInfo?.excluded, true);
    assert.equal(targetInfo?.excludedBy, 'rule');
    assert.equal(targetInfo?.matchedRule, 'PG Quota');
    assert.equal(manualInfo?.excluded, true);
    assert.equal(manualInfo?.excludedBy, 'manual');
    assert.equal(manualInfo?.matchedRule, null);

    // Late-injected widget matching an existing customExcluded rule is immediately skipped (never parked!)
    assert.deepEqual(ctrl.addCustomExclusion('.card-pet-fab'), { added: true, normalized: '.card-pet-fab' });
    const lateExcluded = makeFixedWidget({
        id: 'ext-late-pet',
        classes: ['card-pet-fab'],
        left: 20,
        top: 320,
        width: 48,
        height: 48,
    });
    let lateSetPropCalls = 0;
    const origLateSetProp = lateExcluded.style.setProperty.bind(lateExcluded.style);
    lateExcluded.style.setProperty = (...args) => {
        lateSetPropCalls++;
        return origLateSetProp(...args);
    };
    env.body.appendChild(lateExcluded);
    const activeObs = env.observers[env.observers.length - 1];
    activeObs.trigger([{ addedNodes: [lateExcluded], removedNodes: [] }]);
    env.flushIdle();

    assert.equal(lateSetPropCalls, 0, 'Late widget matching customExcluded must NEVER be parked/mutated');
    assert.equal(lateExcluded.getAttribute('data-st-dock'), null);
    const lateInfo = ctrl.getState().widgets.find((w) => w.fingerprint === 'id:ext-late-pet');
    assert.equal(lateInfo?.excluded, true);
    assert.equal(lateInfo?.excludedBy, 'rule');
    assert.equal(lateInfo?.matchedRule, '.card-pet-fab');

    // Removing a rule re-parks the matching widget; removing non-existent rule returns false
    assert.equal(ctrl.removeCustomExclusion('non-existent'), false);
    assert.equal(ctrl.removeCustomExclusion('pg quota'), true);
    assert.equal(wTarget.getAttribute('data-st-dock'), 'parked');
    assert.equal(ctrl.getState().dockedCount, 2);

    // resetExcluded clears BOTH excluded and customExcluded and re-parks all widgets
    ctrl.resetExcluded();
    assert.deepEqual(ctrl.getConfig().excluded, []);
    assert.deepEqual(ctrl.getConfig().customExcluded, []);
    assert.equal(wManual.getAttribute('data-st-dock'), 'parked');
    assert.equal(lateExcluded.getAttribute('data-st-dock'), 'parked');
    assert.equal(ctrl.getState().dockedCount, 4);

    ctrl.destroy();
});

function attachStrictMatches(el) {
    const orig = el.matches.bind(el);
    el.matches = (sel) => {
        if (/^\[[^\]]*\s[^\]]*\]$|^#\d|\s#|^\[invalid|###|:bad\(/.test(sel)) {
            throw new SyntaxError(`Invalid selector: ${sel}`);
        }
        return orig(sel);
    };
}

// ---------------------------------------------------------------------------
// 7. Review Fix Round 1 regressions:
//    - Critical FM1: released child-popup survives rescan/close/open until popup closes
//    - Important #1: restoreElement deletes snapshotMap entry (no stale clobber)
//    - Important #2: invalid CSS selectors ([RP Mode], #1 Helper) fall back to haystack
//    - Minor: null/''/boolean edgeYPercent uses default 56 instead of clamping 0 -> 12
// ---------------------------------------------------------------------------
test('V14.4-1.7: Review regressions — released child popup survives rescan/open/close, restored snapshots cleared & invalid selectors fall back cleanly', async () => {
    const {
        writeFloatingDockConfig,
        matchesCustomExclusionRule,
        createFloatingDockController,
    } = await import('../extensions/ST-SpeedBoost/floating-dock.js');

    // Minor: null / '' / boolean edgeYPercent must fall back to default 56, not clamp 0 -> 12
    assert.equal(writeFloatingDockConfig({ edgeYPercent: /** @type {any} */ (null) }, null).edgeYPercent, 56);
    assert.equal(writeFloatingDockConfig({ edgeYPercent: /** @type {any} */ ('') }, null).edgeYPercent, 56);
    assert.equal(writeFloatingDockConfig({ edgeYPercent: /** @type {any} */ (false) }, null).edgeYPercent, 56);
    assert.equal(writeFloatingDockConfig({ edgeYPercent: /** @type {any} */ (true) }, null).edgeYPercent, 56);

    // Important #2: invalid CSS selectors fall back to case-insensitive haystack; valid non-matching selectors stay strict
    const rpWidget = makeFixedWidget({
        id: 'ext-rp-toggle',
        classes: ['pg-quota-pill'],
        textContent: '[RP Mode] Toggle',
        attrs: { 'data-ext': 'rp-suite' },
    });
    const helperWidget = makeFixedWidget({
        id: 'ext-helper-top',
        textContent: '#1 Helper',
    });
    attachStrictMatches(rpWidget);
    attachStrictMatches(helperWidget);

    assert.equal(matchesCustomExclusionRule(rpWidget, '[RP Mode]'), true, 'Invalid [RP Mode] must fall back to haystack');
    assert.equal(matchesCustomExclusionRule(helperWidget, '#1 Helper'), true, 'Invalid #1 Helper must fall back to haystack');
    assert.equal(matchesCustomExclusionRule(rpWidget, '[data-ext="other"]'), false, 'Valid non-matching [attr] must stay false');
    assert.equal(matchesCustomExclusionRule(rpWidget, '.pg-quota'), false, 'Valid .pg-quota must not substring-match .pg-quota-pill');

    // Critical FM1: released child-popup widget stays released across rescan(), close(), and open()
    const env = createMockEnv({ viewportW: 1280, viewportH: 800, isMobile: false });
    const popupWidget = makeFixedWidget({
        id: 'ext-popup-owner',
        left: 20,
        top: 120,
        width: 48,
        height: 48,
        inlineStyle: { top: '120px', left: '20px' },
    });
    const excludedWidget = makeFixedWidget({
        id: 'ext-later-moved',
        left: 20,
        top: 200,
        width: 48,
        height: 48,
        inlineStyle: { top: '200px', left: '20px' },
    });
    env.body.appendChild(popupWidget);
    env.body.appendChild(excludedWidget);

    const ctrl = createFloatingDockController({ win: env.win, doc: env.doc, storage: env.storage, isMobile: false });
    ctrl.setEnabled(true);
    ctrl.open();

    const childMenu = createMockElement('div', {
        rect: { left: 72, top: 120, width: 160, height: 180 },
        computed: { display: 'block', visibility: 'visible' },
    });
    popupWidget.appendChild(childMenu);
    assert.equal(ctrl.probeAfterTap(popupWidget), true);
    assert.equal(popupWidget.getAttribute('data-st-dock'), 'released');

    // rescan(), close(), open(), rescan() while childMenu is open MUST keep popupWidget released & visible
    ctrl.rescan();
    assert.equal(popupWidget.getAttribute('data-st-dock'), 'released', 'rescan() while open must not re-trap released child popup');
    assert.equal(popupWidget.style.getPropertyValue('visibility'), '');
    assert.equal(popupWidget.style.getPropertyValue('pointer-events'), '');

    ctrl.close();
    assert.equal(popupWidget.getAttribute('data-st-dock'), 'released');
    assert.equal(popupWidget.style.getPropertyValue('visibility'), '');

    ctrl.rescan();
    assert.equal(popupWidget.getAttribute('data-st-dock'), 'released', 'rescan() while closed must not re-park released child popup');
    assert.equal(popupWidget.style.getPropertyValue('visibility'), '');

    ctrl.open();
    assert.equal(popupWidget.getAttribute('data-st-dock'), 'released', 'open() must not re-project released child popup');
    assert.equal(popupWidget.style.getPropertyValue('visibility'), '');

    // Once childMenu closes, rescan() cleanly re-docks popupWidget
    popupWidget.removeChild(childMenu);
    ctrl.rescan();
    assert.equal(popupWidget.getAttribute('data-st-dock'), 'projected', 'Closing child popup must allow re-docking on rescan');

    // Important #1: excluding a widget clears its snapshot so newer native styles are NEVER clobbered by disable/destroy
    ctrl.setWidgetExcluded('id:ext-later-moved', true);
    excludedWidget.style.setProperty('top', '360px', 'important');
    excludedWidget.style.setProperty('left', '240px', '');

    ctrl.setEnabled(false);
    assert.equal(excludedWidget.style.getPropertyValue('top'), '360px', 'setEnabled(false) must not clobber excluded widget newer top');
    assert.equal(excludedWidget.style.getPropertyPriority('top'), 'important');
    assert.equal(excludedWidget.style.getPropertyValue('left'), '240px', 'setEnabled(false) must not clobber excluded widget newer left');

    // Re-enabling after native move captures the fresh style, not a stale snapshot
    ctrl.setWidgetExcluded('id:ext-later-moved', false);
    ctrl.setEnabled(true);
    assert.equal(excludedWidget.getAttribute('data-st-dock'), 'parked');
    ctrl.destroy();
    assert.equal(excludedWidget.style.getPropertyValue('top'), '360px', 'destroy() must restore fresh post-move snapshot');
    assert.equal(excludedWidget.style.getPropertyPriority('top'), 'important');
    assert.equal(excludedWidget.style.getPropertyValue('left'), '240px');
});

function makeHtmlCollection(items) {
    /** @type {any} */
    const col = {
        length: items.length,
        item(index) {
            return index >= 0 && index < items.length ? items[index] : null;
        },
        [Symbol.iterator]() {
            let idx = 0;
            return {
                next() {
                    if (idx < items.length) return { value: items[idx++], done: false };
                    return { value: undefined, done: true };
                },
            };
        },
    };
    for (let i = 0; i < items.length; i++) col[i] = items[i];
    return col;
}

// ---------------------------------------------------------------------------
// 8. Live-Browser Regressions (V14.4-6):
//    - Bug 1: Mobile touch tap on #st_sb_dock_trigger -> synthesized click on
//      #st_sb_dock_scrim must NOT immediately close the dock; later scrim click closes.
//    - Bug 2: Non-Array HTMLCollection `.children` traversal in hasExpandedContent /
//      probeAfterTap, containsVisibleEditable & findImgAlt.
// ---------------------------------------------------------------------------
test('V14.4-1.8: Live-browser regressions — scrim touch click-through guard and HTMLCollection children traversal', async () => {
    const {
        computeWidgetFingerprint,
        isDenyListedElement,
        createFloatingDockController,
    } = await import('../extensions/ST-SpeedBoost/floating-dock.js');

    // Bug 2a: findImgAlt traverses non-Array HTMLCollection children (even without querySelector)
    const nestedImg = createMockElement('img', { alt: 'Pet Mascot Icon' });
    const imgWrap = createMockElement('span');
    imgWrap.children = makeHtmlCollection([nestedImg]);
    const mascotBtn = createMockElement('div', { id: 'fab-12345678' });
    mascotBtn.querySelector = undefined;
    mascotBtn.children = makeHtmlCollection([imgWrap]);
    assert.equal(Array.isArray(mascotBtn.children), false);
    assert.equal(computeWidgetFingerprint(mascotBtn), 'attr:div:pet mascot icon');

    // Bug 2b: containsVisibleEditable traverses non-Array HTMLCollection children (even without querySelectorAll)
    const visibleTextarea = createMockElement('textarea', {
        rect: { left: 10, top: 10, width: 60, height: 32 },
    });
    const innerBox = createMockElement('div');
    innerBox.children = makeHtmlCollection([visibleTextarea]);
    const inputHost = makeFixedWidget({ id: 'ext-htmlcol-editable', width: 80, height: 48 });
    inputHost.querySelectorAll = undefined;
    inputHost.children = makeHtmlCollection([innerBox]);
    assert.equal(Array.isArray(inputHost.children), false);
    assert.equal(isDenyListedElement(inputHost), true);

    // Bug 1 + Bug 2c: Mobile touch tap on trigger + immediate synthesized click on scrim,
    // and probeAfterTap auto-release with real-browser HTMLCollection `.children`
    const env = createMockEnv({ viewportW: 390, viewportH: 844, isMobile: true });
    const inlinePopupHost = makeFixedWidget({
        id: 'ext-inline-menu-host',
        left: 310,
        top: 320,
        width: 48,
        height: 48,
        inlineStyle: { top: '320px', left: '310px' },
    });
    inlinePopupHost.children = makeHtmlCollection([]);
    env.body.appendChild(inlinePopupHost);

    const ctrl = createFloatingDockController({ win: env.win, doc: env.doc, storage: env.storage, isMobile: true });
    ctrl.setEnabled(true);

    const root = env.doc.getElementById('st_sb_floating_dock');
    const trigger = env.doc.getElementById('st_sb_dock_trigger');
    const scrim = env.doc.getElementById('st_sb_dock_scrim');
    assert.ok(root && trigger && scrim);

    // Simulate Blink/WebKit Mobile touch sequence: pointerdown -> pointerup -> synthesized click on scrim
    trigger.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 7, clientX: 382, clientY: 470 });
    trigger.dispatchEvent({ type: 'pointerup', pointerId: 7, clientX: 382, clientY: 470 });
    assert.equal(ctrl.getState().isOpen, true);
    assert.equal(root.getAttribute('data-open'), '1');

    scrim.dispatchEvent({ type: 'click', target: scrim });
    assert.equal(ctrl.getState().isOpen, true, 'Synthesized touch click on scrim right after trigger pointerup must NOT close dock');
    assert.equal(root.getAttribute('data-open'), '1');

    // Attach 180x200 child menu inside non-Array HTMLCollection `.children` -> probeAfterTap MUST auto-release
    const inlineMenuPopup = createMockElement('div', {
        id: 'ext-inline-menu-popup',
        rect: { left: 120, top: 320, width: 180, height: 200 },
        computed: { display: 'block', visibility: 'visible' },
    });
    inlineMenuPopup.children = makeHtmlCollection([]);
    inlinePopupHost.children = makeHtmlCollection([inlineMenuPopup]);
    assert.equal(Array.isArray(inlinePopupHost.children), false);

    assert.equal(ctrl.probeAfterTap(inlinePopupHost), true, 'probeAfterTap must traverse HTMLCollection children and auto-release');
    assert.equal(inlinePopupHost.getAttribute('data-st-dock'), 'released');

    // Subsequent rescan while child menu stays inside HTMLCollection must keep it released
    ctrl.rescan();
    assert.equal(inlinePopupHost.getAttribute('data-st-dock'), 'released');

    // After the 350ms touch click suppression window expires, clicking scrim closes cleanly
    await new Promise((r) => setTimeout(r, 370));
    scrim.dispatchEvent({ type: 'click', target: scrim });
    assert.equal(ctrl.getState().isOpen, false, 'Clicking scrim after suppression window must close dock');
    assert.equal(root.getAttribute('data-open'), '0');

    ctrl.destroy();
});

function createMockShadowRoot(host) {
    /** @type {any} */
    const sr = {
        nodeType: 11,
        host,
        children: [],
        get isConnected() { return Boolean(host.isConnected); },
        appendChild(child) {
            child.parentElement = null;
            child.parentNode = sr;
            child.getRootNode = () => sr;
            sr.children.push(child);
            const markConnected = (node, connected) => {
                node.isConnected = connected;
                for (const c of node.children || []) markConnected(c, connected);
            };
            markConnected(child, host.isConnected);
            return child;
        },
        contains(other) {
            for (const c of sr.children) {
                if (c === other || c.contains?.(other)) return true;
            }
            return false;
        },
    };
    host.shadowRoot = sr;
    return sr;
}

// ---------------------------------------------------------------------------
// 9. V14.4.2 Regressions:
//    - Multi-level zero-height block wrappers (e.g. body > div(1280x0) > div(1280x0) > fixed button)
//    - Open Shadow DOM widgets: fixed button inside full-viewport pointer-events:none shadow host,
//      AND position:absolute button inside 0x0 fixed shadow host (with z-index boost & composedPath tap)
//    - Open-only projected style guard: reactive inline transform/style rewrite on hover must NEVER
//      teleport/hide a projected widget, and must preserve latest external state for restore
//    - Built-in default exclusion for .acu-desk-pet with persistent 1-click user opt-in
// ---------------------------------------------------------------------------
test('V14.4.2-1: discovers nested zero-height wrappers & open Shadow DOM fixed/absolute widgets with host z-index boost and composedPath tap', async () => {
    const { createFloatingDockController } = await import('../extensions/ST-SpeedBoost/floating-dock.js');
    const env = createMockEnv({ viewportW: 1280, viewportH: 800, isMobile: false });

    // 1. Nested zero-height block wrappers: body > div(1280x0) > div.app-root(1280x0) > button.nested-fab(fixed, 44x44)
    const outerWrap = createMockElement('div', {
        rect: { left: 0, top: 0, width: 1280, height: 0 },
        computed: { position: 'static', display: 'block', pointerEvents: 'auto' },
    });
    const innerWrap = createMockElement('div', {
        className: 'nested-app-root',
        rect: { left: 0, top: 0, width: 1280, height: 0 },
        computed: { position: 'relative', display: 'block', pointerEvents: 'auto' },
    });
    const nestedFab = makeFixedWidget({
        classes: ['nested-clock-fab'],
        left: 1210,
        top: 280,
        width: 44,
        height: 44,
        inlineStyle: { left: '1210px', top: '280px' },
    });
    innerWrap.appendChild(nestedFab);
    outerWrap.appendChild(innerWrap);
    env.body.appendChild(outerWrap);

    // 2. Open Shadow DOM: fixed button inside full-viewport pointer-events:none host (high z-index)
    const shadowHostHigh = createMockElement('div', {
        id: 'ext-shadow-launcher',
        rect: { left: 0, top: 0, width: 1280, height: 800 },
        computed: { position: 'fixed', display: 'block', pointerEvents: 'none', zIndex: '2147483000' },
    });
    const srHigh = createMockShadowRoot(shadowHostHigh);
    const shadowFixedBtn = makeFixedWidget({
        tag: 'button',
        classes: ['ball', 'launcher-art'],
        title: 'Shadow Launcher',
        left: 1210,
        top: 470,
        width: 44,
        height: 44,
        inlineStyle: { left: '1210px', top: '470px' },
    });
    srHigh.appendChild(shadowFixedBtn);
    env.body.appendChild(shadowHostHigh);

    // 3. Open Shadow DOM: position:absolute ball inside 0x0 fixed host with low z-index (5000 < 9996)
    const shadowHostLow = createMockElement('div', {
        id: 'ext-shadow-heart-host',
        rect: { left: 0, top: 0, width: 0, height: 0 },
        computed: { position: 'fixed', display: 'block', pointerEvents: 'none', zIndex: '5000' },
        inlineStyle: { position: 'fixed', top: '0px', left: '0px', width: '0px', height: '0px', 'z-index': '5000' },
    });
    const srLow = createMockShadowRoot(shadowHostLow);
    const shadowAbsBall = createMockElement('div', {
        className: 'float-ball',
        rect: { left: 1200, top: 560, width: 52, height: 52 },
        computed: { position: 'absolute', display: 'flex', visibility: 'visible', opacity: '1', pointerEvents: 'auto' },
        inlineStyle: { left: '1200px', top: '560px', 'pointer-events': 'auto' },
    });
    srLow.appendChild(shadowAbsBall);
    env.body.appendChild(shadowHostLow);

    // 4. Open Shadow DOM: position:fixed shadow host with z-index: auto (creates stacking context at 0!)
    const shadowHostAutoZ = createMockElement('div', {
        id: 'ext-shadow-autoz-host',
        rect: { left: 0, top: 0, width: 1280, height: 800 },
        computed: { position: 'fixed', display: 'block', pointerEvents: 'none', zIndex: 'auto' },
    });
    const srAutoZ = createMockShadowRoot(shadowHostAutoZ);
    const shadowAutoZBtn = makeFixedWidget({
        tag: 'button',
        classes: ['autoz-fab'],
        left: 1180,
        top: 630,
        width: 44,
        height: 44,
        inlineStyle: { left: '1180px', top: '630px' },
    });
    srAutoZ.appendChild(shadowAutoZBtn);
    env.body.appendChild(shadowHostAutoZ);

    // 5. Status notice bubble (role="status") must NEVER be docked
    const statusToast = makeFixedWidget({
        classes: ['ext-status-toast'],
        left: 900,
        top: 120,
        width: 140,
        height: 36,
        attrs: { role: 'status' },
    });
    env.body.appendChild(statusToast);

    const ctrl = createFloatingDockController({ win: env.win, doc: env.doc, storage: env.storage, isMobile: false });
    ctrl.setEnabled(true);

    const parkedState = ctrl.getState();
    assert.equal(parkedState.dockedCount, 4, 'All 4 nested/shadow widgets must be docked (and status toast ignored)');
    assert.equal(nestedFab.getAttribute('data-st-dock'), 'parked');
    assert.equal(shadowFixedBtn.getAttribute('data-st-dock'), 'parked');
    assert.equal(shadowAbsBall.getAttribute('data-st-dock'), 'parked');
    assert.equal(shadowAutoZBtn.getAttribute('data-st-dock'), 'parked');
    assert.equal(statusToast.getAttribute('data-st-dock'), null);

    // Open dock -> all 4 projected; low-z and auto-z fixed shadow hosts must be temporarily boosted >= 9997
    ctrl.open();
    assert.equal(nestedFab.getAttribute('data-st-dock'), 'projected');
    assert.equal(shadowFixedBtn.getAttribute('data-st-dock'), 'projected');
    assert.equal(shadowAbsBall.getAttribute('data-st-dock'), 'projected');
    assert.equal(shadowAutoZBtn.getAttribute('data-st-dock'), 'projected');
    assert.equal(shadowHostLow.style.getPropertyValue('z-index'), '9997', 'Low z-index shadow host must be boosted above dock panel while open');
    assert.equal(shadowHostLow.style.getPropertyPriority('z-index'), 'important');
    assert.equal(shadowHostAutoZ.style.getPropertyValue('z-index'), '9997', 'Fixed z-index:auto shadow host must be boosted above dock panel while open');
    assert.equal(shadowHostHigh.style.getPropertyValue('z-index'), '', 'High z-index shadow host should not be needlessly mutated');

    // Shadow DOM click retargeting (event.target = shadowHost, composedPath = [shadowAbsBall, srLow, shadowHostLow])
    env.doc.dispatchEvent({
        type: 'click',
        target: shadowHostLow,
        composedPath: () => [shadowAbsBall, srLow, shadowHostLow, env.body],
    });
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(ctrl.getState().isOpen, false, 'Clicking projected Shadow DOM widget must trigger auto-collapse via composedPath');

    // Low z-index and auto-z shadow hosts must be restored cleanly when dock closes
    assert.equal(shadowHostLow.style.getPropertyValue('z-index'), '5000', 'Shadow host z-index must restore to original 5000 on close');
    assert.equal(shadowHostLow.style.getPropertyPriority('z-index'), '');
    assert.equal(shadowHostAutoZ.style.getPropertyValue('z-index'), '', 'Auto-z shadow host must remove boosted inline z-index on close');

    ctrl.setEnabled(false);
    assert.equal(nestedFab.style.getPropertyValue('left'), '1210px');
    assert.equal(shadowFixedBtn.style.getPropertyValue('left'), '1210px');
    assert.equal(shadowAbsBall.style.getPropertyValue('left'), '1200px');
    assert.equal(shadowHostLow.style.getPropertyValue('z-index'), '5000');

    ctrl.destroy();
});

test('V14.4.2-2: reactive widget inline transform rewrite on hover never teleports/hides projected widget, and restores latest transform on close', async () => {
    const { createFloatingDockController } = await import('../extensions/ST-SpeedBoost/floating-dock.js');
    const env = createMockEnv({ viewportW: 1280, viewportH: 800, isMobile: false });

    const petWrap = createMockElement('div', {
        className: 'acu-desk-pet-layer',
        rect: { left: 0, top: 0, width: 0, height: 0 },
        computed: { position: 'static', display: 'block', pointerEvents: 'auto' },
    });
    const pet = makeFixedWidget({
        classes: ['acu-desk-pet', 'is-tucked', 'is-animated'],
        title: 'Desktop Pet',
        left: 1230,
        top: 192,
        width: 49,
        height: 88,
        inlineStyle: { width: '49px', height: '88px', transform: 'translate3d(1230px, 192px, 0px)' },
    });
    petWrap.appendChild(pet);
    env.body.appendChild(petWrap);

    const ctrl = createFloatingDockController({ win: env.win, doc: env.doc, storage: env.storage, isMobile: false });
    ctrl.setEnabled(true);

    // 1. Default exclusion: .acu-desk-pet is excluded by default!
    const stateDefault = ctrl.getState();
    assert.equal(stateDefault.dockedCount, 0, '.acu-desk-pet must be excluded by default');
    assert.equal(pet.getAttribute('data-st-dock'), null);
    const petInfoDefault = stateDefault.widgets.find((w) => w.className.includes('acu-desk-pet'));
    assert.ok(petInfoDefault);
    assert.equal(petInfoDefault.excluded, true);
    assert.equal(petInfoDefault.excludedBy, 'default');
    assert.equal(petInfoDefault.matchedRule, '.acu-desk-pet');

    // 2. User opts-in to dock .acu-desk-pet (persists across reload!)
    ctrl.setWidgetExcluded(petInfoDefault.fingerprint, false);
    assert.equal(ctrl.getState().dockedCount, 1, 'Opting in must dock .acu-desk-pet immediately');
    assert.equal(pet.getAttribute('data-st-dock'), 'parked');
    const persisted = JSON.parse(env.storage.getItem('st_sb_floating_dock_v1') || '{}');
    assert.ok(Array.isArray(persisted.includedDefaults) && persisted.includedDefaults.includes('.acu-desk-pet'));

    // 3. Open dock -> simulate Vue reactive :style rewrite on pointerenter (untuck + translate3d)
    ctrl.open();
    assert.equal(pet.getAttribute('data-st-dock'), 'projected');
    const projectedLeftBefore = pet.style.getPropertyValue('left');
    const projectedTransformBefore = pet.style.getPropertyValue('transform');
    assert.match(projectedTransformBefore, /^scale\(/);

    // Find the open-only style guard MutationObserver watching `pet`
    const styleObserver = env.observers.find((obs) => !obs.disconnected && obs.targets.some((t) => t.target === pet && t.opts?.attributes === true));
    assert.ok(styleObserver, 'An open-only style attribute MutationObserver must guard projected elements');

    // Simulate Vue rewriting inline width/height/transform WITHOUT !important on hover
    pet.style.setProperty('width', '88px', '');
    pet.style.setProperty('height', '88px', '');
    pet.style.setProperty('transform', 'translate3d(1190px, 192px, 0px)', '');
    pet.setRect({ left: 1190, top: 192, width: 88, height: 88 });
    styleObserver.trigger([{ type: 'attributes', attributeName: 'style', target: pet }]);

    // Style guard MUST immediately re-assert scale(...) !important so pet never teleports off-screen!
    assert.match(pet.style.getPropertyValue('transform'), /^scale\(/, 'Style guard must re-assert projected scale transform after hover rewrite');
    assert.equal(pet.style.getPropertyPriority('transform'), 'important');
    assert.equal(pet.style.getPropertyValue('visibility'), 'visible');
    assert.equal(pet.style.getPropertyPriority('visibility'), 'important');
    assert.ok(pet.style.getPropertyValue('left') && projectedLeftBefore);

    // 4. Closing dock must restore the latest untucked transform while keeping parked visibility guarded!
    ctrl.close();
    assert.equal(pet.style.getPropertyValue('transform'), 'translate3d(1190px, 192px, 0px)', 'Latest external transform must be preserved in snapshot');
    assert.equal(pet.style.getPropertyValue('visibility'), 'hidden');
    assert.equal(pet.style.getPropertyPriority('visibility'), 'important');

    // 5. Re-instantiating controller keeps user opt-in persisted; resetExcluded restores default exclusion
    ctrl.destroy();
    assert.equal(styleObserver.disconnected, true, 'Observer must disconnect completely on destroy()');
    const ctrl2 = createFloatingDockController({ win: env.win, doc: env.doc, storage: env.storage, isMobile: false });
    ctrl2.setEnabled(true);
    assert.equal(ctrl2.getState().dockedCount, 1, 'User opt-in for .acu-desk-pet must persist across reloads');

    ctrl2.resetExcluded();
    assert.equal(ctrl2.getState().dockedCount, 0, 'resetExcluded() must restore default exclusion for .acu-desk-pet');
    assert.equal(pet.getAttribute('data-st-dock'), null);
    assert.equal(pet.style.getPropertyValue('transform'), 'translate3d(1190px, 192px, 0px)');

    ctrl2.destroy();
});

// ---------------------------------------------------------------------------
// 10. V14.5.1 Regressions — Closing third-party panels must NEVER leave parked
//     widgets stuck visible on screen until the user re-opens/closes the dock:
//     (A) Shadow DOM widget clearing inline `visibility = ''` on panel close
//     (B) Light DOM widget toggling `display: none` while panel open + `cssText`
//         rewrite restoring `display: flex` on panel close (dormant parked guard)
//     (C) Framework `v-if` unmount & remount inside a wrapper whose height
//         temporarily expanded while its modal was open (known wrapper tracking)
// ---------------------------------------------------------------------------
test('V14.5.1: parked widgets stay hidden after closing panels (visibility reset, dormant display:none -> cssText, and v-if remount)', async () => {
    const { createFloatingDockController } = await import('../extensions/ST-SpeedBoost/floating-dock.js');
    const env = createMockEnv({ viewportW: 1280, viewportH: 800, isMobile: false });

    // (A) Shadow DOM launcher button that wipes `ball.style.visibility = ''` & updates left/top when its panel closes
    const shadowHost = createMockElement('div', {
        id: 'ext-panel-shadow-host',
        rect: { left: 0, top: 0, width: 1280, height: 800 },
        computed: { position: 'fixed', display: 'block', pointerEvents: 'none', zIndex: '2147483000' },
    });
    const sr = createMockShadowRoot(shadowHost);
    const shadowBall = makeFixedWidget({
        tag: 'button',
        classes: ['ball'],
        title: 'Shadow Panel Launcher',
        left: 1210,
        top: 470,
        width: 44,
        height: 44,
        inlineStyle: { left: '1210px', top: '470px' },
    });
    sr.appendChild(shadowBall);
    env.body.appendChild(shadowHost);

    // (B) Light DOM pill that hides with `display: none` while its modal is open, then rewrites inline style to `display: flex` on close
    const pillBtn = makeFixedWidget({
        tag: 'button',
        id: 'ext-guard-pill',
        left: 1220,
        top: 260,
        width: 38,
        height: 38,
        inlineStyle: { left: '1220px', top: '260px', display: 'flex' },
    });
    env.body.appendChild(pillBtn);

    // (C) Framework `v-if` button inside nested zero-height wrapper whose height expands while modal is open
    const outerWrap = createMockElement('div', {
        rect: { left: 0, top: 0, width: 1280, height: 0 },
        computed: { position: 'static', display: 'block', pointerEvents: 'auto' },
    });
    const innerWrap = createMockElement('div', {
        className: 'app-panel-root',
        rect: { left: 0, top: 0, width: 1280, height: 0 },
        computed: { position: 'relative', display: 'block', pointerEvents: 'auto' },
    });
    const vifFab1 = makeFixedWidget({
        tag: 'button',
        classes: ['app-clock-fab'],
        left: 1210,
        top: 680,
        width: 44,
        height: 44,
        inlineStyle: { left: '1210px', top: '680px' },
    });
    innerWrap.appendChild(vifFab1);
    outerWrap.appendChild(innerWrap);
    env.body.appendChild(outerWrap);

    const ctrl = createFloatingDockController({ win: env.win, doc: env.doc, storage: env.storage, isMobile: false });
    ctrl.setEnabled(true);
    assert.equal(ctrl.getState().dockedCount, 3);

    const obs = env.observers.find((o) => !o.disconnected);
    assert.ok(obs, 'Active MutationObserver must exist while dock is enabled');

    // --- Scenario A: Shadow DOM panel closes and clears `ball.style.visibility = ''` & updates position ---
    shadowBall.style.removeProperty('visibility');
    shadowBall.style.setProperty('left', '1180px', '');
    shadowBall.style.setProperty('top', '510px', '');
    obs.trigger([{ type: 'attributes', attributeName: 'style', target: shadowBall }]);

    assert.equal(shadowBall.style.getPropertyValue('visibility'), 'hidden', 'Parked Shadow DOM widget must immediately re-hide after visibility reset');
    assert.equal(shadowBall.style.getPropertyPriority('visibility'), 'important');
    assert.equal(shadowBall.style.getPropertyValue('pointer-events'), 'none');
    assert.equal(shadowBall.getAttribute('data-st-dock'), 'parked');

    // --- Scenario B: Pill hides with `display: none` while modal open, `rescan()` runs, then modal closes & restores `display: flex` ---
    pillBtn.style.setProperty('display', 'none', '');
    ctrl.rescan();
    assert.equal(ctrl.getState().dockedCount, 2, 'Temporarily display:none pill leaves active dockable count while modal is open');

    // Modal closes and rewrites inline style (simulating `o.style.cssText = f` wiping visibility/pointer-events)
    pillBtn.style.setProperty('display', 'flex', '');
    pillBtn.style.removeProperty('visibility');
    pillBtn.style.removeProperty('pointer-events');
    pillBtn.style.setProperty('left', '1200px', '');
    obs.trigger([{ type: 'attributes', attributeName: 'style', target: pillBtn }]);

    assert.equal(pillBtn.style.getPropertyValue('visibility'), 'hidden', 'Dormant pill returning from display:none must re-park immediately before paint');
    assert.equal(pillBtn.style.getPropertyPriority('visibility'), 'important');
    assert.equal(pillBtn.style.getPropertyValue('pointer-events'), 'none');
    assert.equal(pillBtn.getAttribute('data-st-dock'), 'parked');

    env.flushIdle();
    assert.equal(ctrl.getState().dockedCount, 3, 'Deferred rescan must restore dormant pill back into dockedCount');

    // --- Scenario C: `v-if` unmounts button while wrapper temporarily expands to 1280x500, rescan runs, then modal closes & mounts new button ---
    innerWrap.removeChild(vifFab1);
    innerWrap.setRect({ left: 0, top: 0, width: 1280, height: 500 });
    outerWrap.setRect({ left: 0, top: 0, width: 1280, height: 500 });
    ctrl.rescan();
    assert.equal(ctrl.getState().dockedCount, 2);
    assert.equal(
        obs.targets.some((t) => t.target === innerWrap && t.opts?.childList === true),
        true,
        'Known widget wrapper must remain observed even while its modal temporarily expands its height',
    );

    const vifFab2 = makeFixedWidget({
        tag: 'button',
        classes: ['app-clock-fab'],
        left: 1210,
        top: 680,
        width: 44,
        height: 44,
        inlineStyle: { left: '1210px', top: '680px' },
    });
    innerWrap.appendChild(vifFab2);
    obs.trigger([{ type: 'childList', target: innerWrap, addedNodes: [vifFab2], removedNodes: [] }]);
    env.flushIdle();

    assert.equal(vifFab2.getAttribute('data-st-dock'), 'parked', 'Remounted v-if button must be discovered & parked automatically');
    assert.equal(vifFab2.style.getPropertyValue('visibility'), 'hidden');
    assert.equal(ctrl.getState().dockedCount, 3);

    // Disable dock -> all widgets (including updated positions) restore losslessly
    ctrl.setEnabled(false);
    assert.equal(shadowBall.style.getPropertyValue('visibility'), '');
    assert.equal(shadowBall.style.getPropertyValue('left'), '1180px', 'Updated Shadow DOM widget position must be preserved on disable');
    assert.equal(shadowBall.style.getPropertyValue('top'), '510px');
    assert.equal(pillBtn.style.getPropertyValue('visibility'), '');
    assert.equal(pillBtn.style.getPropertyValue('left'), '1200px', 'Updated pill position must be preserved on disable');
    assert.equal(vifFab2.style.getPropertyValue('visibility'), '');

    ctrl.destroy();
});

// ---------------------------------------------------------------------------
// 11. V15.3.1 Regressions — Default exclusion for #lhlv-fab main emblem FAB
//     + slim vertical edge tabs (18x64) inside pointer-events:none roots
// ---------------------------------------------------------------------------
test('V15.3.1-1: #lhlv-fab is excluded by default like .acu-desk-pet with persistent 1-click opt-in and reset', async () => {
    const { DEFAULT_EXCLUDED_RULES, createFloatingDockController } = await import('../extensions/ST-SpeedBoost/floating-dock.js');
    assert.equal(DEFAULT_EXCLUDED_RULES.includes('#lhlv-fab'), true, 'DEFAULT_EXCLUDED_RULES must include #lhlv-fab');

    const env = createMockEnv({ viewportW: 1280, viewportH: 800, isMobile: false });
    const mainFab = makeFixedWidget({
        id: 'lhlv-fab',
        title: 'Main Card Dashboard',
        left: 24,
        top: 260,
        width: 60,
        height: 60,
        inlineStyle: { left: '24px', top: '260px' },
    });
    env.body.appendChild(mainFab);

    const ctrl = createFloatingDockController({ win: env.win, doc: env.doc, storage: env.storage, isMobile: false });
    ctrl.setEnabled(true);

    const stateDefault = ctrl.getState();
    assert.equal(stateDefault.dockedCount, 0, '#lhlv-fab must stay outside the dock by default');
    assert.equal(mainFab.getAttribute('data-st-dock'), null);
    const fabInfo = stateDefault.widgets.find((w) => w.id === 'lhlv-fab');
    assert.ok(fabInfo);
    assert.equal(fabInfo.excluded, true);
    assert.equal(fabInfo.excludedBy, 'default');
    assert.equal(fabInfo.matchedRule, '#lhlv-fab');

    ctrl.setWidgetExcluded(fabInfo.fingerprint, false);
    assert.equal(ctrl.getState().dockedCount, 1, '1-click opt-in must dock #lhlv-fab immediately');
    assert.equal(mainFab.getAttribute('data-st-dock'), 'parked');
    const persisted = JSON.parse(env.storage.getItem('st_sb_floating_dock_v1') || '{}');
    assert.ok(Array.isArray(persisted.includedDefaults) && persisted.includedDefaults.includes('#lhlv-fab'));

    ctrl.destroy();
    const ctrl2 = createFloatingDockController({ win: env.win, doc: env.doc, storage: env.storage, isMobile: false });
    ctrl2.setEnabled(true);
    assert.equal(ctrl2.getState().dockedCount, 1, 'Opt-in for #lhlv-fab must persist across reload');

    ctrl2.resetExcluded();
    assert.equal(ctrl2.getState().dockedCount, 0, 'resetExcluded() must restore default exclusion for #lhlv-fab');
    assert.equal(mainFab.getAttribute('data-st-dock'), null);
    assert.equal(mainFab.style.getPropertyValue('left'), '24px');

    ctrl2.destroy();
});

test('V15.5.6-1: #gcba-fab is excluded by default like .acu-desk-pet and #lhlv-fab with persistent 1-click opt-in and reset', async () => {
    const { DEFAULT_EXCLUDED_RULES, createFloatingDockController } = await import('../extensions/ST-SpeedBoost/floating-dock.js');
    assert.equal(DEFAULT_EXCLUDED_RULES.includes('#gcba-fab'), true, 'DEFAULT_EXCLUDED_RULES must include #gcba-fab');

    const env = createMockEnv({ viewportW: 1280, viewportH: 800, isMobile: false });
    const mainFab = makeFixedWidget({
        id: 'gcba-fab',
        title: 'Main Card Panel',
        left: 24,
        top: 260,
        width: 54,
        height: 54,
        inlineStyle: { left: '24px', top: '260px' },
    });
    env.body.appendChild(mainFab);

    const ctrl = createFloatingDockController({ win: env.win, doc: env.doc, storage: env.storage, isMobile: false });
    ctrl.setEnabled(true);

    const stateDefault = ctrl.getState();
    assert.equal(stateDefault.dockedCount, 0, '#gcba-fab must stay outside the dock by default');
    assert.equal(mainFab.getAttribute('data-st-dock'), null);
    const fabInfo = stateDefault.widgets.find((w) => w.id === 'gcba-fab');
    assert.ok(fabInfo);
    assert.equal(fabInfo.excluded, true);
    assert.equal(fabInfo.excludedBy, 'default');
    assert.equal(fabInfo.matchedRule, '#gcba-fab');

    ctrl.setWidgetExcluded(fabInfo.fingerprint, false);
    assert.equal(ctrl.getState().dockedCount, 1, '1-click opt-in must dock #gcba-fab immediately');
    assert.equal(mainFab.getAttribute('data-st-dock'), 'parked');
    const persisted = JSON.parse(env.storage.getItem('st_sb_floating_dock_v1') || '{}');
    assert.ok(Array.isArray(persisted.includedDefaults) && persisted.includedDefaults.includes('#gcba-fab'));

    ctrl.destroy();
    const ctrl2 = createFloatingDockController({ win: env.win, doc: env.doc, storage: env.storage, isMobile: false });
    ctrl2.setEnabled(true);
    assert.equal(ctrl2.getState().dockedCount, 1, 'Opt-in for #gcba-fab must persist across reload');

    ctrl2.resetExcluded();
    assert.equal(ctrl2.getState().dockedCount, 0, 'resetExcluded() must restore default exclusion for #gcba-fab');
    assert.equal(mainFab.getAttribute('data-st-dock'), null);
    assert.equal(mainFab.style.getPropertyValue('left'), '24px');

    ctrl2.destroy();
});

test('V15.3.1-2: slim vertical edge tabs (18x64) dock cleanly even beside an open sibling modal while tiny dots & tall sidebars stay rejected', async () => {
    const {
        classifyFloatingWidget,
        createFloatingDockController,
    } = await import('../extensions/ST-SpeedBoost/floating-dock.js');

    const env = createMockEnv({ viewportW: 1280, viewportH: 800, isMobile: false });
    const opts = { body: env.body, viewportW: 1280, viewportH: 800, getComputedStyleFn: env.getComputedStyleFn };

    // Positive slim vertical edge tabs
    const edgeTab = makeFixedWidget({
        id: 'sfn-edge-bar',
        classes: ['sfn-edge-bar'],
        title: 'Edge Forum Tab',
        left: 1262,
        top: 200,
        width: 18,
        height: 64,
        textContent: 'Forum',
    });
    const tallerTab = makeFixedWidget({
        id: 'ext-tall-edge-tab',
        left: 1256,
        top: 320,
        width: 24,
        height: 110,
        title: 'Side Tab',
    });

    // Negative controls that must STILL be rejected
    const tinyDot = makeFixedWidget({ id: 'tiny-dot', left: 1260, top: 40, width: 16, height: 16 });
    const smallBadge = makeFixedWidget({ id: 'small-badge', left: 1260, top: 80, width: 18, height: 28 });
    const thinSplitter = makeFixedWidget({ id: 'thin-splitter', left: 1270, top: 120, width: 10, height: 80 });
    const tallSidebar = makeFixedWidget({ id: 'tall-sidebar', left: 1260, top: 100, width: 18, height: 300 });

    assert.equal(classifyFloatingWidget(edgeTab, opts)?.kind, 'icon');
    assert.equal(classifyFloatingWidget(tallerTab, opts)?.kind, 'icon');
    assert.equal(classifyFloatingWidget(tinyDot, opts), null, '16x16 tiny dot must stay rejected');
    assert.equal(classifyFloatingWidget(smallBadge, opts), null, '18x28 small badge must stay rejected');
    assert.equal(classifyFloatingWidget(thinSplitter, opts), null, '10x80 ultra-thin splitter must stay rejected');
    assert.equal(classifyFloatingWidget(tallSidebar, opts), null, '18x300 tall sidebar must stay rejected');

    // Mount #sfn-edge-bar inside a pointer-events:none fixed root alongside an open modal containing a visible <textarea>
    const forumRoot = createMockElement('div', {
        id: 'ext-forum-root',
        rect: { left: 0, top: 0, width: 0, height: 0 },
        computed: { position: 'fixed', display: 'inline', pointerEvents: 'none', zIndex: '2147483646' },
    });
    const siblingModal = makeFixedWidget({
        tag: 'section',
        classes: ['sfn-phone'],
        left: 820,
        top: 32,
        width: 440,
        height: 700,
    });
    siblingModal.appendChild(createMockElement('textarea', {
        id: 'sfn-reply-content',
        rect: { left: 840, top: 500, width: 380, height: 80 },
    }));
    forumRoot.appendChild(edgeTab);
    forumRoot.appendChild(siblingModal);
    env.body.appendChild(forumRoot);

    let clicks = 0;
    edgeTab.addEventListener('click', () => { clicks++; });

    const ctrl = createFloatingDockController({ win: env.win, doc: env.doc, storage: env.storage, isMobile: false });
    ctrl.setEnabled(true);

    const parked = ctrl.getState();
    assert.equal(parked.dockedCount, 1, 'Slim vertical edge tab must be docked while sibling modal with textarea is ignored');
    assert.equal(edgeTab.getAttribute('data-st-dock'), 'parked');
    assert.equal(edgeTab.style.getPropertyValue('visibility'), 'hidden');
    assert.equal(edgeTab.style.getPropertyPriority('visibility'), 'important');
    assert.equal(edgeTab.style.getPropertyValue('pointer-events'), 'none');
    assert.equal(edgeTab.style.getPropertyPriority('pointer-events'), 'important');
    assert.equal(siblingModal.getAttribute('data-st-dock'), null);

    // Open dock -> projects edgeTab with right:auto !important and sensible icon scale (46/64)
    ctrl.open();
    assert.equal(edgeTab.getAttribute('data-st-dock'), 'projected');
    assert.equal(edgeTab.style.getPropertyValue('right'), 'auto');
    assert.equal(edgeTab.style.getPropertyPriority('right'), 'important');
    assert.equal(edgeTab.style.getPropertyValue('visibility'), 'visible');
    assert.equal(edgeTab.style.getPropertyValue('pointer-events'), 'auto');
    assert.equal(edgeTab.style.getPropertyValue('transform'), `scale(${46 / 64})`);

    // Click inside dock -> original click listener fires and dock auto-collapses
    edgeTab.click();
    env.doc.dispatchEvent({ type: 'click', target: edgeTab, composedPath: () => [edgeTab, forumRoot, env.body] });
    assert.equal(clicks, 1);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(ctrl.getState().isOpen, false);
    assert.equal(edgeTab.getAttribute('data-st-dock'), 'parked');

    // Disable dock -> lossless restore
    ctrl.setEnabled(false);
    assert.equal(edgeTab.getAttribute('data-st-dock'), null);
    assert.equal(edgeTab.style.getPropertyValue('right'), '');
    assert.equal(edgeTab.style.getPropertyValue('left'), '');
    assert.equal(edgeTab.style.getPropertyValue('visibility'), '');
    assert.equal(edgeTab.style.getPropertyValue('pointer-events'), '');

    ctrl.destroy();
});

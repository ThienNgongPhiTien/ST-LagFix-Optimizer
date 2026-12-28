// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));
const V14_4_MARKER = '/* === ST-LagFix v14.4 Control Center & Floating Dock === */';

/**
 * @param {string} css
 * @returns {string}
 */
function extractV144Section(css) {
    const idx = css.indexOf(V14_4_MARKER);
    assert.ok(idx >= 0, `style.css must contain delimiter ${V14_4_MARKER}`);
    return css.slice(idx);
}

test('V14.4-4: style.css defines Dark Telemetry Cockpit tokens, Control Center, Floating Dock & mobile full-sheet rules', () => {
    const css = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    const section = extractV144Section(css);

    for (const tokenValue of [
        '#0b111c',
        '#121a29',
        '#182336',
        '#24344d',
        '#edf2f9',
        '#94a6bf',
        '#38bdf8',
        '#10b981',
        '#f59e0b',
        '#ef4444',
    ]) {
        assert.ok(section.includes(tokenValue), `v14.4 CSS section must define palette token ${tokenValue}`);
    }

    for (const selector of [
        '.st-cc-summary',
        '.st-cc-mobile-banner',
        '.st-cc-quick-list',
        '.st-cc-quick-row',
        '.st-cc-switch',
        '.st-cc-open-cta',
        '.st-cc-backdrop',
        '.st-cc-modal',
        '.st-cc-header',
        '.st-cc-body',
        '.st-cc-rail',
        '.st-cc-tablist',
        '.st-cc-tab',
        '.st-cc-panels',
        '.st-cc-panel',
        '.st-cc-card',
        '.st-cc-help-grid',
        '.st-cc-seg-group',
        '.st-cc-exclude-list',
        '.st-dock-trigger',
        '.st-dock-scrim',
        '.st-dock-panel',
        '.st-dock-pagination',
        '.st-dock-badge',
    ]) {
        assert.ok(section.includes(selector), `v14.4 CSS section must style ${selector}`);
    }

    assert.match(section, /body\.st-cc-open\s*\{[^}]*overflow:\s*hidden/);
    assert.match(section, /\.st-cc-modal\s+select[\s\S]*color-scheme:\s*dark/);
    assert.match(section, /@media\s*\(\s*max-width:\s*768px\s*\)/);
    assert.ok(section.includes('var(--st-vv-height, 100dvh)'), 'Mobile full-sheet must use var(--st-vv-height, 100dvh)');
    assert.ok(section.includes('env(safe-area-inset-bottom'), 'Mobile full-sheet must honor env(safe-area-inset-bottom)');
    assert.match(section, /min-height:\s*44px/);
    assert.match(section, /@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/);
    assert.ok(section.includes('html.st-ultra-lite'), 'v14.4 CSS must disable transitions under html.st-ultra-lite');
    assert.ok(section.includes('html.st-ios-ultra-lite'), 'v14.4 CSS must disable transitions under html.st-ios-ultra-lite');

    const mobileBlockMatch = section.match(/@media\s*\(\s*max-width:\s*768px\s*\)\s*\{([\s\S]*?)\n\}/);
    assert.ok(mobileBlockMatch, 'v14.4 CSS must define @media (max-width: 768px) block');
    const mobileBlock = mobileBlockMatch[1];
    assert.match(mobileBlock, /\.st-dock-panel-header\s*\{[^}]*height:\s*45px[^}]*padding:\s*0\s+4px\s+0\s+12px/s);
    assert.match(mobileBlock, /\.st-dock-pagination[\s\S]*?\.st-dock-pager\s*\{[^}]*height:\s*48px[^}]*padding:\s*0\s+10px/s);
    assert.ok(
        section.includes('.st-cc-backdrop *::after'),
        'reduced-motion / ultra-lite rules must also cover *::before and *::after pseudo-elements',
    );
});

test('V14.4-4: FM5 & D3e strict CSS prohibitions hold across v14.4 section and entire style.css', () => {
    const fullCss = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    const section = extractV144Section(fullCss);

    assert.equal(/backdrop-filter/i.test(section), false, 'v14.4 CSS section must have ZERO backdrop-filter');
    assert.equal(/transition\s*:\s*all\b/i.test(section), false, 'v14.4 CSS section must have ZERO transition: all');
    assert.equal(/html\s*\[style/i.test(section), false, 'v14.4 CSS section must have ZERO html[style*=...]');
    assert.equal(/:has\(/i.test(section), false, 'v14.4 CSS section must have ZERO :has(');
    assert.equal(/\.menu_button\b/.test(section), false, 'v14.4 CSS section must not use .menu_button chrome rules');

    assert.equal(/html[^\s,{]*\[style[*$^]?=/.test(fullCss), false, 'entire style.css must have ZERO html[style*=...]');
    for (const line of fullCss.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed.startsWith('/*') || trimmed.startsWith('*')) continue;
        if (trimmed.includes(':has(')) {
            assert.ok(
                trimmed.includes(':not(.st-v9-compat)'),
                `D3e invariant violated: :has( line missing :not(.st-v9-compat): ${trimmed}`,
            );
        }
    }
});

test('V14.4-4: exact z-index ladder and line-cap invariants hold', () => {
    const fullCss = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    const section = extractV144Section(fullCss);

    assert.match(section, /\.st-dock-trigger[^{]*\{[^}]*position:\s*fixed[^}]*z-index:\s*9990\b/s);
    assert.match(section, /\.st-dock-scrim[^{]*\{[^}]*position:\s*fixed[^}]*z-index:\s*9995\b/s);
    assert.match(section, /\.st-dock-panel[^{]*\{[^}]*position:\s*fixed[^}]*z-index:\s*9996\b/s);
    assert.match(section, /\.st-cc-backdrop[^{]*\{[^}]*position:\s*fixed[^}]*z-index:\s*10050\b/s);

    const indexLines = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    const patcherLines = fs.readFileSync(path.join(REPO_ROOT, 'modules/patcher.mjs'), 'utf8').split(/\r?\n/).length;
    assert.ok(indexLines < 650, `index.js must stay < 650 lines (got ${indexLines})`);
    assert.ok(patcherLines < 600, `patcher.mjs must stay < 600 lines (got ${patcherLines})`);
});

// ---------------------------------------------------------------------------
// V14.4-5: Compact Drawer, 3 Quick Toggles, Mobile Banner & 6-Tab Control Center
// ---------------------------------------------------------------------------

const VOID_HTML_TAGS = new Set(['AREA', 'BASE', 'BR', 'COL', 'EMBED', 'HR', 'IMG', 'INPUT', 'LINK', 'META', 'PARAM', 'SOURCE', 'TRACK', 'WBR']);

/** @param {string} key */
function camelToKebab(key) {
    return key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
}

/**
 * Lightweight mock CSSStyleDeclaration supporting setProperty/getPropertyValue/removeProperty.
 */
function createMockStyle() {
    /** @type {Map<string, { value: string, priority: string }>} */
    const props = new Map();

    const raw = {
        get cssText() {
            return [...props.entries()]
                .map(([k, v]) => `${k}: ${v.value}${v.priority ? ` !${v.priority}` : ''};`)
                .join(' ');
        },
        set cssText(val) {
            props.clear();
            for (const part of String(val ?? '').split(';')) {
                const idx = part.indexOf(':');
                if (idx <= 0) continue;
                const k = part.slice(0, idx).trim().toLowerCase();
                let v = part.slice(idx + 1).trim();
                let p = '';
                if (/!important$/i.test(v)) {
                    v = v.replace(/!important$/i, '').trim();
                    p = 'important';
                }
                if (k && v) props.set(k, { value: v, priority: p });
            }
        },
        setProperty(name, value, priority = '') {
            const k = String(name).trim().toLowerCase();
            if (value == null || value === '') {
                props.delete(k);
                return;
            }
            props.set(k, { value: String(value), priority: String(priority || '') });
        },
        getPropertyValue(name) {
            return props.get(String(name).trim().toLowerCase())?.value || '';
        },
        getPropertyPriority(name) {
            return props.get(String(name).trim().toLowerCase())?.priority || '';
        },
        removeProperty(name) {
            const k = String(name).trim().toLowerCase();
            const prev = props.get(k)?.value || '';
            props.delete(k);
            return prev;
        },
    };

    return new Proxy(raw, {
        get(target, prop, receiver) {
            if (typeof prop === 'string' && !(prop in target)) {
                return props.get(camelToKebab(prop))?.value || '';
            }
            return Reflect.get(target, prop, receiver);
        },
        set(target, prop, value, receiver) {
            if (typeof prop === 'string' && !(prop in target)) {
                const k = camelToKebab(prop);
                if (value == null || value === '') props.delete(k);
                else props.set(k, { value: String(value), priority: '' });
                return true;
            }
            return Reflect.set(target, prop, value, receiver);
        },
    });
}

/**
 * Matches a single simple selector token (e.g. `#id`, `.cls`, `div.cls`, `[data-foo="bar"]`, `input[type="checkbox"]`).
 * @param {any} el
 * @param {string} simpleSel
 * @returns {boolean}
 */
function matchesSimpleSelector(el, simpleSel) {
    if (!el || el.nodeType !== 1) return false;
    const s = simpleSel.trim();
    if (!s || s === '*') return true;
    let rest = s;

    const tagMatch = rest.match(/^[a-zA-Z][a-zA-Z0-9_-]*/);
    if (tagMatch) {
        if (String(el.tagName || '').toUpperCase() !== tagMatch[0].toUpperCase()) return false;
        rest = rest.slice(tagMatch[0].length);
    }

    while (rest.length > 0) {
        if (rest.startsWith('#')) {
            const m = rest.match(/^#([^\s.#[\]:>+~]+)/);
            if (!m) return false;
            if (el.id !== m[1]) return false;
            rest = rest.slice(m[0].length);
        } else if (rest.startsWith('.')) {
            const m = rest.match(/^\.([^\s.#[\]:>+~]+)/);
            if (!m) return false;
            if (!el.classList.contains(m[1])) return false;
            rest = rest.slice(m[0].length);
        } else if (rest.startsWith('[')) {
            const m = rest.match(/^\[([^\]=~|^$*]+)(?:([~|^$*]?=)(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/);
            if (!m) return false;
            const attrName = m[1].trim();
            const op = m[2] || '';
            const expected = m[3] ?? m[4] ?? m[5] ?? '';
            if (!op) {
                if (!el.hasAttribute(attrName)) return false;
            } else {
                const actual = el.getAttribute(attrName);
                if (actual === null) return false;
                if (op === '=' && actual !== expected) return false;
                if (op === '*=' && !actual.includes(expected)) return false;
                if (op === '^=' && !actual.startsWith(expected)) return false;
                if (op === '$=' && !actual.endsWith(expected)) return false;
            }
            rest = rest.slice(m[0].length);
        } else {
            return false;
        }
    }
    return true;
}

/**
 * Matches comma-separated descendant selectors.
 * @param {any} el
 * @param {string} selector
 * @returns {boolean}
 */
function matchesSelector(el, selector) {
    for (const group of String(selector || '').split(',')) {
        const parts = group.trim().split(/\s+/).filter(Boolean);
        if (parts.length === 0) continue;
        if (!matchesSimpleSelector(el, parts[parts.length - 1])) continue;
        let ok = true;
        let cur = el.parentElement;
        for (let i = parts.length - 2; i >= 0; i--) {
            let found = false;
            while (cur) {
                if (matchesSimpleSelector(cur, parts[i])) {
                    found = true;
                    cur = cur.parentElement;
                    break;
                }
                cur = cur.parentElement;
            }
            if (!found) {
                ok = false;
                break;
            }
        }
        if (ok) return true;
    }
    return false;
}

/**
 * @param {any} node
 * @param {boolean} connected
 */
function markConnected(node, connected) {
    node.isConnected = connected;
    for (const c of node.children || []) markConnected(c, connected);
}

/**
 * @param {any} root
 * @param {(n: any) => void} visitor
 */
function walkDescendants(root, visitor) {
    for (const c of root?.children || []) {
        visitor(c);
        walkDescendants(c, visitor);
    }
}

/**
 * @param {any} root
 * @param {string} sel
 * @returns {any}
 */
function findFirst(root, sel) {
    let found = null;
    const walk = (/** @type {any} */ node) => {
        for (const c of node?.children || []) {
            if (found) return;
            if (matchesSelector(c, sel)) {
                found = c;
                return;
            }
            walk(c);
        }
    };
    walk(root);
    return found;
}

/**
 * @param {any} root
 * @param {string} sel
 * @returns {any[]}
 */
function findAll(root, sel) {
    /** @type {any[]} */
    const out = [];
    walkDescendants(root, (c) => {
        if (matchesSelector(c, sel)) out.push(c);
    });
    return out;
}

/**
 * @param {any} el
 */
function mockGetComputedStyle(el) {
    const extra = el?._getMockComputed?.() || {};
    const style = el?.style;
    const read = (/** @type {string} */ k, /** @type {string} */ def) => style?.getPropertyValue?.(k) || extra[k] || def;
    return {
        position: read('position', 'static'),
        display: read('display', 'block'),
        visibility: read('visibility', 'visible'),
        opacity: read('opacity', '1'),
        pointerEvents: read('pointer-events', 'auto'),
        transform: read('transform', 'none'),
        filter: read('filter', 'none'),
        perspective: read('perspective', 'none'),
        backdropFilter: read('backdrop-filter', 'none'),
        contain: read('contain', 'none'),
        willChange: read('will-change', 'auto'),
        getPropertyValue(prop) {
            return read(prop, '');
        },
    };
}

/**
 * Lightweight mock DOM environment that parses HTML templates into real queryable child nodes
 * and supports event bubbling, style snapshots, and getBoundingClientRect for Floating Dock.
 * @param {{ isMobileUa?: boolean, hostname?: string, viewportW?: number, viewportH?: number }} [envOpts]
 */
function createIntegrationEnv(envOpts = {}) {
    const viewportW = envOpts.viewportW ?? (envOpts.isMobileUa ? 390 : 1366);
    const viewportH = envOpts.viewportH ?? (envOpts.isMobileUa ? 844 : 900);
    const hostname = envOpts.hostname ?? '127.0.0.1';
    const isMobileUa = Boolean(envOpts.isMobileUa);

    /** @type {Map<string, string>} */
    const storageMap = new Map();
    /** @type {Map<string, string>} */
    const sessionStorageMap = new Map();
    let localStorageScanCalls = 0;
    let sessionStorageScanCalls = 0;
    const localStorage = {
        get length() { return storageMap.size; },
        key: (/** @type {number} */ i) => {
            localStorageScanCalls++;
            const keys = Array.from(storageMap.keys());
            return i >= 0 && i < keys.length ? keys[i] : null;
        },
        getItem: (k) => (storageMap.has(String(k)) ? /** @type {string} */ (storageMap.get(String(k))) : null),
        setItem: (k, v) => { storageMap.set(String(k), String(v)); },
        removeItem: (k) => { storageMap.delete(String(k)); },
        clear: () => { storageMap.clear(); },
    };
    const sessionStorage = {
        get length() { return sessionStorageMap.size; },
        key: (/** @type {number} */ i) => {
            sessionStorageScanCalls++;
            const keys = Array.from(sessionStorageMap.keys());
            return i >= 0 && i < keys.length ? keys[i] : null;
        },
        getItem: (k) => (sessionStorageMap.has(String(k)) ? /** @type {string} */ (sessionStorageMap.get(String(k))) : null),
        setItem: (k, v) => { sessionStorageMap.set(String(k), String(v)); },
        removeItem: (k) => { sessionStorageMap.delete(String(k)); },
        clear: () => { sessionStorageMap.clear(); },
    };

    /** @type {Map<string, Set<Function>>} */
    const docListeners = new Map();
    /** @type {Map<string, Set<Function>>} */
    const winListeners = new Map();

    /** @type {any} */
    let activeElement = null;

    /**
     * @param {string} tagName
     */
    function createEl(tagName) {
        const tag = String(tagName || 'div').toUpperCase();
        /** @type {Map<string, string>} */
        const attrs = new Map();
        /** @type {Set<string>} */
        const classes = new Set();
        /** @type {Map<string, Array<{ fn: Function, capture: boolean }>>} */
        const listeners = new Map();
        /** @type {any[]} */
        const children = [];
        const style = createMockStyle();
        const dataset = new Proxy(/** @type {Record<string, string>} */ ({}), {
            get(_t, prop) {
                const k = `data-${String(prop).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
                return attrs.get(k);
            },
            set(_t, prop, val) {
                const k = `data-${String(prop).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
                attrs.set(k, String(val));
                return true;
            },
        });

        let idVal = '';
        let hiddenVal = false;
        let checkedVal = false;
        let valueVal = '';
        let textVal = '';
        let rawHtmlVal = '';
        let rectVal = { left: 0, top: 0, width: 0, height: 0 };
        /** @type {Record<string, string>} */
        let computedExtra = {};

        /** @type {any} */
        const el = {
            nodeType: 1,
            tagName: tag,
            style,
            dataset,
            children,
            parentNode: null,
            parentElement: null,
            isConnected: false,
            disabled: false,
            type: '',
            title: '',
            get ownerDocument() { return doc; },
            get firstElementChild() { return children[0] || null; },
            get options() {
                return el.querySelectorAll('option');
            },
            get id() { return idVal; },
            set id(v) {
                idVal = String(v ?? '');
                if (idVal) attrs.set('id', idVal);
                else attrs.delete('id');
            },
            get hidden() { return hiddenVal; },
            set hidden(v) {
                hiddenVal = Boolean(v);
                if (hiddenVal) attrs.set('hidden', '');
                else attrs.delete('hidden');
            },
            get checked() { return checkedVal; },
            set checked(v) { checkedVal = Boolean(v); },
            get value() {
                if (tag === 'SELECT' && !valueVal) {
                    const opts = el.querySelectorAll('option');
                    const selOpt = opts.find((/** @type {any} */ o) => o.hasAttribute('selected')) || opts[0];
                    return selOpt ? selOpt.value : '';
                }
                return valueVal;
            },
            set value(v) { valueVal = String(v ?? ''); },
            get className() { return [...classes].join(' '); },
            set className(v) {
                classes.clear();
                for (const c of String(v ?? '').split(/\s+/).filter(Boolean)) classes.add(c);
            },
            classList: {
                add(...names) { for (const n of names) if (n) classes.add(n); },
                remove(...names) { for (const n of names) classes.delete(n); },
                contains(name) { return classes.has(name); },
                toggle(name, force) {
                    if (force === true) { classes.add(name); return true; }
                    if (force === false) { classes.delete(name); return false; }
                    if (classes.has(name)) { classes.delete(name); return false; }
                    classes.add(name);
                    return true;
                },
            },
            get textContent() {
                if (children.length === 0) return textVal;
                return textVal + children.map((c) => c.textContent || '').join('');
            },
            set textContent(v) {
                for (const c of children) { c.parentNode = null; c.parentElement = null; c.isConnected = false; }
                children.length = 0;
                rawHtmlVal = '';
                textVal = String(v ?? '');
            },
            get innerHTML() { return rawHtmlVal; },
            set innerHTML(html) {
                for (const c of children) { c.parentNode = null; c.parentElement = null; c.isConnected = false; }
                children.length = 0;
                textVal = '';
                rawHtmlVal = String(html ?? '');
                parseHtmlInto(el, rawHtmlVal);
            },
            setAttribute(name, val) {
                const k = String(name);
                const s = String(val);
                attrs.set(k, s);
                if (k === 'id') idVal = s;
                else if (k === 'class') el.className = s;
                else if (k === 'hidden') hiddenVal = true;
                else if (k === 'style') style.cssText = s;
                else if (k === 'value') valueVal = s;
                else if (k === 'checked') checkedVal = true;
                else if (k === 'type') el.type = s;
                else if (k === 'title') el.title = s;
            },
            getAttribute(name) {
                const k = String(name);
                if (k === 'class') return el.className || null;
                if (k === 'id') return idVal || null;
                return attrs.has(k) ? /** @type {string} */ (attrs.get(k)) : null;
            },
            hasAttribute(name) {
                const k = String(name);
                if (k === 'id') return Boolean(idVal);
                if (k === 'hidden') return hiddenVal || attrs.has('hidden');
                return attrs.has(k);
            },
            removeAttribute(name) {
                const k = String(name);
                attrs.delete(k);
                if (k === 'id') idVal = '';
                if (k === 'hidden') hiddenVal = false;
            },
            appendChild(child) {
                if (!child) return child;
                if (child.parentNode && child.parentNode !== el) child.parentNode.removeChild?.(child);
                child.parentNode = el;
                child.parentElement = el;
                markConnected(child, el.isConnected);
                children.push(child);
                return child;
            },
            removeChild(child) {
                const idx = children.indexOf(child);
                if (idx >= 0) {
                    children.splice(idx, 1);
                    child.parentNode = null;
                    child.parentElement = null;
                    markConnected(child, false);
                }
                return child;
            },
            remove() {
                el.parentNode?.removeChild?.(el);
            },
            contains(node) {
                let cur = node;
                while (cur) {
                    if (cur === el) return true;
                    cur = cur.parentNode;
                }
                return false;
            },
            matches(sel) {
                return matchesSelector(el, sel);
            },
            querySelector(sel) {
                return findFirst(el, sel);
            },
            querySelectorAll(sel) {
                return findAll(el, sel);
            },
            getElementsByTagName(t) {
                const upper = String(t || '').toUpperCase();
                /** @type {any[]} */
                const out = [];
                walkDescendants(el, (n) => {
                    if (upper === '*' || n.tagName === upper) out.push(n);
                });
                return out;
            },
            addEventListener(type, fn, opts) {
                if (typeof fn !== 'function') return;
                const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
                const list = listeners.get(type) || [];
                list.push({ fn, capture });
                listeners.set(type, list);
            },
            removeEventListener(type, fn) {
                const list = listeners.get(type);
                if (!list) return;
                const next = list.filter((item) => item.fn !== fn);
                listeners.set(type, next);
            },
            dispatchEvent(evOrType) {
                const ev = typeof evOrType === 'string'
                    ? { type: evOrType, bubbles: true, target: el, currentTarget: el, preventDefault() {}, stopPropagation() {} }
                    : { bubbles: true, preventDefault() {}, stopPropagation() {}, ...evOrType };
                ev.target = ev.target || el;
                let stopped = false;
                const origStop = ev.stopPropagation;
                ev.stopPropagation = () => { stopped = true; origStop?.(); };

                /** @type {any[]} */
                const chain = [];
                let cur = el;
                while (cur) {
                    chain.push(cur);
                    cur = cur.parentNode;
                }
                // Bubble from target up to root (enough for click/change/keydown delegation)
                for (const node of chain) {
                    if (stopped) break;
                    const list = node._listeners?.get(ev.type) || [];
                    ev.currentTarget = node;
                    for (const item of list.slice()) {
                        item.fn(ev);
                        if (stopped) break;
                    }
                    if (!ev.bubbles) break;
                }
                if (!stopped && ev.bubbles) {
                    const docSet = docListeners.get(ev.type);
                    if (docSet) {
                        ev.currentTarget = doc;
                        for (const fn of Array.from(docSet)) fn(ev);
                    }
                }
                return true;
            },
            click() {
                if (el.disabled) return;
                if (tag === 'INPUT' && el.type === 'checkbox') {
                    el.checked = !el.checked;
                    el.dispatchEvent({ type: 'change', bubbles: true });
                }
                el.dispatchEvent({ type: 'click', bubbles: true });
            },
            focus() {
                activeElement = el;
            },
            getBoundingClientRect() {
                const left = style.getPropertyValue('left');
                const top = style.getPropertyValue('top');
                return {
                    left: left && left.endsWith('px') ? Number.parseFloat(left) : rectVal.left,
                    top: top && top.endsWith('px') ? Number.parseFloat(top) : rectVal.top,
                    width: rectVal.width,
                    height: rectVal.height,
                    right: (left && left.endsWith('px') ? Number.parseFloat(left) : rectVal.left) + rectVal.width,
                    bottom: (top && top.endsWith('px') ? Number.parseFloat(top) : rectVal.top) + rectVal.height,
                };
            },
            _setMockRect(r) { rectVal = { ...rectVal, ...r }; },
            _setMockComputed(c) { computedExtra = { ...computedExtra, ...c }; },
            _getMockComputed() { return computedExtra; },
            _listeners: listeners,
        };

        return el;
    }

    const HTML_ENTITY_MAP = Object.freeze({
        '&amp;': '&',
        '&lt;': '<',
        '&gt;': '>',
        '&quot;': '"',
        '&#39;': "'",
    });

    /**
     * @param {string} str
     * @returns {string}
     */
    function decodeHtmlEntities(str) {
        return String(str).replace(/&(?:amp|lt|gt|quot|#39);/g, (m) => HTML_ENTITY_MAP[m] ?? m);
    }

    /**
     * @param {string} ch
     * @returns {boolean}
     */
    function isHtmlWs(ch) {
        return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';
    }

    /**
     * @param {string} ch
     * @returns {boolean}
     */
    function isTagNameChar(ch) {
        const code = ch.charCodeAt(0);
        return (code >= 65 && code <= 90)
            || (code >= 97 && code <= 122)
            || (code >= 48 && code <= 57)
            || ch === ':'
            || ch === '-';
    }

    /**
     * @param {any} node
     * @param {string} attrStr
     */
    function applyRawAttrs(node, attrStr) {
        let i = 0;
        const n = attrStr.length;
        while (i < n) {
            while (i < n && isHtmlWs(attrStr[i])) i++;
            if (i >= n) break;
            if (attrStr[i] === '/' || attrStr[i] === '>') break;
            const nameStart = i;
            while (i < n && !isHtmlWs(attrStr[i]) && attrStr[i] !== '=' && attrStr[i] !== '/' && attrStr[i] !== '>') i++;
            const aName = attrStr.slice(nameStart, i);
            while (i < n && isHtmlWs(attrStr[i])) i++;
            let aVal = '';
            if (i < n && attrStr[i] === '=') {
                i++;
                while (i < n && isHtmlWs(attrStr[i])) i++;
                if (i < n && (attrStr[i] === '"' || attrStr[i] === "'")) {
                    const quote = attrStr[i++];
                    const valStart = i;
                    while (i < n && attrStr[i] !== quote) i++;
                    aVal = attrStr.slice(valStart, i);
                    if (i < n) i++;
                } else {
                    const valStart = i;
                    while (i < n && !isHtmlWs(attrStr[i]) && attrStr[i] !== '>') i++;
                    aVal = attrStr.slice(valStart, i);
                }
            }
            if (aName) node.setAttribute(aName, decodeHtmlEntities(aVal));
        }
    }

    /**
     * @param {any} parent
     * @param {string} html
     */
    function parseHtmlInto(parent, html) {
        const stack = [parent];
        const len = html.length;
        let pos = 0;
        while (pos < len) {
            if (html.startsWith('<!--', pos)) {
                const end = html.indexOf('-->', pos + 4);
                pos = end === -1 ? len : end + 3;
                continue;
            }
            if (html[pos] === '<') {
                if (html[pos + 1] === '/') {
                    const nameStart = pos + 2;
                    let i = nameStart;
                    while (i < len && isTagNameChar(html[i])) i++;
                    const closeTag = html.slice(nameStart, i);
                    const end = html.indexOf('>', i);
                    pos = end === -1 ? len : end + 1;
                    if (closeTag) {
                        const upper = closeTag.toUpperCase();
                        for (let s = stack.length - 1; s >= 1; s--) {
                            if (stack[s].tagName === upper) {
                                stack.length = s;
                                break;
                            }
                        }
                    }
                    continue;
                }
                const nextCh = pos + 1 < len ? html[pos + 1] : '';
                if (nextCh && ((nextCh >= 'a' && nextCh <= 'z') || (nextCh >= 'A' && nextCh <= 'Z'))) {
                    const nameStart = pos + 1;
                    let i = nameStart;
                    while (i < len && isTagNameChar(html[i])) i++;
                    const openTag = html.slice(nameStart, i);
                    const attrStart = i;
                    let quote = '';
                    while (i < len) {
                        const ch = html[i];
                        if (quote) {
                            if (ch === quote) quote = '';
                        } else if (ch === '"' || ch === "'") {
                            quote = ch;
                        } else if (ch === '>') {
                            break;
                        }
                        i++;
                    }
                    let rawAttrs = html.slice(attrStart, i);
                    let selfClose = false;
                    const trimmedAttrs = rawAttrs.trimEnd();
                    if (trimmedAttrs.endsWith('/')) {
                        selfClose = true;
                        rawAttrs = trimmedAttrs.slice(0, -1);
                    }
                    pos = i < len ? i + 1 : len;
                    const node = createEl(openTag);
                    if (rawAttrs) applyRawAttrs(node, rawAttrs);
                    stack[stack.length - 1].appendChild(node);
                    if (!selfClose && !VOID_HTML_TAGS.has(node.tagName)) {
                        stack.push(node);
                    }
                    continue;
                }
            }
            const nextLt = html.indexOf('<', pos === 0 || html[pos] !== '<' ? pos : pos + 1);
            const textEnd = nextLt === -1 ? len : nextLt;
            const textChunk = html.slice(pos, textEnd);
            pos = textEnd;
            if (textChunk) {
                const cur = stack[stack.length - 1];
                if (cur && cur !== parent && cur.children.length === 0) {
                    cur.textContent = (cur.textContent || '') + decodeHtmlEntities(textChunk);
                }
            }
        }
    }

    const docEl = createEl('html');
    docEl.isConnected = true;
    const body = createEl('body');
    docEl.appendChild(body);
    const extContainer = createEl('div');
    extContainer.id = 'extensions_settings2';
    body.appendChild(extContainer);

    const doc = {
        documentElement: docEl,
        body,
        get activeElement() { return activeElement; },
        createElement: createEl,
        createElementNS: (/** @type {string} */ _ns, /** @type {string} */ tag) => createEl(tag),
        getElementById(id) {
            const target = String(id || '');
            if (!target) return null;
            let found = null;
            walkDescendants(docEl, (n) => {
                if (!found && n.id === target) found = n;
            });
            return found;
        },
        querySelector: (sel) => findFirst(docEl, sel),
        querySelectorAll: (sel) => findAll(docEl, sel),
        getElementsByTagName: (tag) => docEl.getElementsByTagName(tag),
        addEventListener(type, fn) {
            if (typeof fn !== 'function') return;
            const s = docListeners.get(type) || new Set();
            s.add(fn);
            docListeners.set(type, s);
        },
        removeEventListener(type, fn) {
            docListeners.get(type)?.delete(fn);
        },
    };

    /** @type {Array<{ url: string, init?: any }>} */
    const fetchCalls = [];
    let saveSettingsCalls = 0;

    const win = {
        innerWidth: viewportW,
        innerHeight: viewportH,
        location: { hostname, origin: `http://${hostname}:8000` },
        navigator: { userAgent: isMobileUa ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile' : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
        localStorage,
        sessionStorage,
        document: doc,
        getComputedStyle: mockGetComputedStyle,
        matchMedia: (q) => ({ matches: isMobileUa && String(q).includes('coarse') }),
        addEventListener(type, fn) {
            if (typeof fn !== 'function') return;
            const s = winListeners.get(type) || new Set();
            s.add(fn);
            winListeners.set(type, s);
        },
        removeEventListener(type, fn) {
            winListeners.get(type)?.delete(fn);
        },
        setTimeout,
        clearTimeout,
        SillyTavern: {
            getContext: () => ({
                extensionSettings: {},
                powerUserSettings: {},
                saveSettingsDebounced() { saveSettingsCalls++; },
            }),
        },
    };

    /**
     * Appends a mock third-party floating widget directly under `doc.body`.
     * @param {{ id?: string, className?: string, title?: string, text?: string, width?: number, height?: number, left?: number, top?: number }} wOpts
     */
    function addFloatingWidget(wOpts) {
        const w = createEl('div');
        if (wOpts.id) w.id = wOpts.id;
        if (wOpts.className) w.className = wOpts.className;
        if (wOpts.title) w.setAttribute('title', wOpts.title);
        if (wOpts.text) w.textContent = wOpts.text;
        w._setMockComputed({ position: 'fixed', display: 'block', visibility: 'visible', opacity: '1', 'pointer-events': 'auto' });
        w._setMockRect({
            left: wOpts.left ?? 16,
            top: wOpts.top ?? 120,
            width: wOpts.width ?? 44,
            height: wOpts.height ?? 44,
        });
        body.appendChild(w);
        return w;
    }

    const fetchMock = async (url, init) => {
        fetchCalls.push({ url: String(url), init });
        if (String(url).includes('host-ram')) {
            return {
                ok: true,
                status: 200,
                headers: { get: () => 'application/json' },
                json: async () => ({ ok: true, host_ram_gb: 16, server_rss_mb: 120, server_budget_mb: 4096 }),
            };
        }
        if (String(url).includes('server-ram-scan')) {
            return {
                ok: true,
                status: 200,
                headers: { get: () => 'application/json' },
                json: async () => ({
                    ok: true,
                    chats: { count: 2, mb: 10 },
                    worlds: { count: 1, mb: 1 },
                    thumbnails: { count: 5, mb: 2 },
                    presets: { count: 2, mb: 1 },
                    total_cacheable_mb: 14,
                    suggested_budget_mb: 2048,
                }),
            };
        }
        return {
            ok: true,
            status: 200,
            headers: { get: () => 'application/json' },
            json: async () => ({}),
        };
    };

    return {
        doc,
        docEl,
        body,
        win,
        localStorage,
        storageMap,
        sessionStorage,
        sessionStorageMap,
        addFloatingWidget,
        fetchMock,
        fetchCalls,
        getSaveSettingsCalls: () => saveSettingsCalls,
        getStorageScanCalls: () => ({ local: localStorageScanCalls, session: sessionStorageScanCalls }),
    };
}

/**
 * Runs a callback with mocked globals cleanly restored afterwards.
 * @param {ReturnType<typeof createIntegrationEnv>} env
 * @param {(helpers: any) => Promise<void> | void} fn
 */
async function withIntegrationGlobals(env, fn) {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevStorage = globalThis.localStorage;
    const prevSessionStorage = globalThis.sessionStorage;
    const prevFetch = globalThis.fetch;
    const prevGetCs = globalThis.getComputedStyle;
    const prevIos = globalThis.__ST_IOS_THIN_CLIENT__;
    const prevTier = globalThis.__ST_IOS_THIN_TIER__;
    const prevThinCtrl = globalThis.__ST_IOS_THIN_CONTROLLER__;
    const prevWiCache = globalThis.__ST_WI_REGEX_CACHE__;
    try {
        globalThis.document = /** @type {any} */ (env.doc);
        globalThis.window = /** @type {any} */ (env.win);
        globalThis.localStorage = /** @type {any} */ (env.localStorage);
        globalThis.sessionStorage = /** @type {any} */ (env.sessionStorage);
        globalThis.fetch = /** @type {any} */ (env.fetchMock);
        globalThis.getComputedStyle = /** @type {any} */ (env.win.getComputedStyle);
        delete globalThis.__ST_IOS_THIN_CLIENT__;
        delete globalThis.__ST_IOS_THIN_TIER__;
        delete globalThis.__ST_IOS_THIN_CONTROLLER__;
        delete globalThis.__ST_WI_REGEX_CACHE__;
        await fn(env);
    } finally {
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.localStorage = prevStorage;
        if (prevSessionStorage === undefined) delete globalThis.sessionStorage;
        else globalThis.sessionStorage = prevSessionStorage;
        globalThis.fetch = prevFetch;
        globalThis.getComputedStyle = prevGetCs;
        if (prevIos === undefined) delete globalThis.__ST_IOS_THIN_CLIENT__;
        else globalThis.__ST_IOS_THIN_CLIENT__ = prevIos;
        if (prevTier === undefined) delete globalThis.__ST_IOS_THIN_TIER__;
        else globalThis.__ST_IOS_THIN_TIER__ = prevTier;
        if (prevThinCtrl === undefined) delete globalThis.__ST_IOS_THIN_CONTROLLER__;
        else globalThis.__ST_IOS_THIN_CONTROLLER__ = prevThinCtrl;
        if (prevWiCache === undefined) delete globalThis.__ST_WI_REGEX_CACHE__;
        else globalThis.__ST_WI_REGEX_CACHE__ = prevWiCache;
    }
}

function makeDefaultDrawerHandle(env, overrides = {}) {
    let savePrefsCalls = 0;
    let steadySyncCalls = 0;
    /** @type {Array<{ enable: boolean, opts: any }>} */
    const ultraLiteCalls = [];
    const prefs = {
        contentVisibility: true,
        smoothGpuBoost: true,
        lazyIframes: true,
        offscreenDehydration: true,
        iosThinClient: 'auto',
        displayImageProxy: 'auto',
        streamSteadyRead: false,
        ultraLiteMode: false,
        ...overrides.prefs,
    };
    const handle = {
        prefs,
        stats: {},
        env: { isMobileUa: Boolean(overrides.isMobileUa), hostRamCacheKey: 'k', toolVersion: overrides.toolVersion || '15.4.0' },
        hostRam: {
            detectWiCacheHardware: () => ({ tier: 'PC', recommended: 5000, maxSafe: 25000, heapLimitMB: 4096 }),
            getHostRamGB: () => null,
            setHostRamGB() {},
            getServerRam: () => null,
            setServerRam() {},
        },
        forensics: { getReport: () => null, clearReport() {}, formatLine: () => '' },
        actions: {
            savePrefs: () => {
                savePrefsCalls++;
                env.localStorage.setItem('st_speedboost_prefs_v2', JSON.stringify(prefs));
            },
            applyCssModes() {},
            syncPerfHud() {},
            syncV9CompatMode() {},
            syncRegexEditorObserver() {},
            syncLazyIframeObservers() {},
            syncOffscreenDehydration() {},
            syncStreamSteadyRead: () => { steadySyncCalls++; },
            installFreeCropHook() {},
            syncMobileWorldSelect2() {},
            setUltraLiteMode: (enable, opts) => {
                ultraLiteCalls.push({ enable: Boolean(enable), opts });
                prefs.ultraLiteMode = Boolean(enable);
            },
            updateStatsUi() {},
        },
        ...overrides.extra,
    };
    return {
        handle,
        prefs,
        getSavePrefsCalls: () => savePrefsCalls,
        getSteadySyncCalls: () => steadySyncCalls,
        getUltraLiteCalls: () => ultraLiteCalls,
    };
}

test('V14.4-5: resolveQuickThinToggleTarget handles Mobile, LAN, and PC loopback ON/OFF', async () => {
    const drawerMod = await import('../extensions/ST-SpeedBoost/drawer-ui.js');
    assert.equal(typeof drawerMod.resolveQuickThinToggleTarget, 'function', 'resolveQuickThinToggleTarget must be exported');

    assert.equal(drawerMod.resolveQuickThinToggleTarget(false, { isMobileUa: true, hostname: '192.168.1.10' }), 'off');
    assert.equal(drawerMod.resolveQuickThinToggleTarget(false, { isMobileUa: false, hostname: '127.0.0.1' }), 'off');
    assert.equal(drawerMod.resolveQuickThinToggleTarget(true, { isMobileUa: true, hostname: '192.168.1.10' }), 'auto');
    assert.equal(drawerMod.resolveQuickThinToggleTarget(true, { isMobileUa: true, hostname: '127.0.0.1' }), 'auto');
    assert.equal(drawerMod.resolveQuickThinToggleTarget(true, { isMobileUa: false, hostname: '192.168.1.10' }), 'auto');
    assert.equal(drawerMod.resolveQuickThinToggleTarget(true, { isMobileUa: false, hostname: '127.0.0.1' }), 'standard');
    assert.equal(drawerMod.resolveQuickThinToggleTarget(true, { isMobileUa: false, hostname: 'localhost' }), 'standard');
});

test('V14.4-5 / V15.4-W2: Bento outer controls stay 2-way synced with Tab 1/2/3/4 controls with 0 saveSettingsDebounced', async () => {
    const { createDrawerUi } = await import('../extensions/ST-SpeedBoost/drawer-ui.js');
    const { FLOATING_DOCK_STORAGE_KEY } = await import('../extensions/ST-SpeedBoost/floating-dock.js');

    const pcEnv = createIntegrationEnv({ isMobileUa: false, hostname: '127.0.0.1' });
    pcEnv.addFloatingWidget({ id: 'ext_bento_w1', title: 'Bento Widget 1', left: 16, top: 140 });
    await withIntegrationGlobals(pcEnv, () => {
        const setModeCalls = [];
        globalThis.__ST_IOS_THIN_CONTROLLER__ = {
            setMode(m) {
                setModeCalls.push(m);
                if (m === 'ultra') {
                    globalThis.__ST_IOS_THIN_CLIENT__ = true;
                    globalThis.__ST_IOS_THIN_TIER__ = 'ultra';
                } else if (m === 'standard') {
                    globalThis.__ST_IOS_THIN_CLIENT__ = true;
                    globalThis.__ST_IOS_THIN_TIER__ = 'standard';
                } else {
                    delete globalThis.__ST_IOS_THIN_CLIENT__;
                    globalThis.__ST_IOS_THIN_TIER__ = 'off';
                }
            },
        };
        const ctx = makeDefaultDrawerHandle(pcEnv, { isMobileUa: false, toolVersion: '15.4.0' });
        const ui = createDrawerUi(ctx.handle);
        assert.equal(ui.mountNativeDrawer(), true);

        const hdrTitle = pcEnv.doc.querySelector('#st_speedboost_drawer .inline-drawer-header b');
        const verEl = pcEnv.doc.getElementById('st_sb_summary_ver');
        const quickDock = pcEnv.doc.getElementById('st_sb_quick_dock');
        const quickDockBadge = pcEnv.doc.getElementById('st_sb_quick_dock_badge');
        const tabDock = pcEnv.doc.getElementById('st_sb_dock_enabled');
        const quickPickerBtn = pcEnv.doc.getElementById('st_sb_quick_picker_btn');
        const quickUl = pcEnv.doc.getElementById('st_sb_quick_ultralite');
        const quickUlSub = pcEnv.doc.getElementById('st_sb_quick_ultralite_sub');
        const tabUlBtn = pcEnv.doc.getElementById('st_sb_ul_toggle');
        const tabUlPill = pcEnv.doc.getElementById('st_sb_ul_pill');
        const tabThinSel = pcEnv.doc.getElementById('st_sb_ios_thin_mode');
        const tabSteady = pcEnv.doc.getElementById('st_sb_stream_steady_read');

        assert.ok(
            hdrTitle && verEl && quickDock && quickDockBadge && tabDock
            && quickPickerBtn && quickUl && quickUlSub && tabUlBtn && tabUlPill
            && tabThinSel && tabSteady,
        );
        assert.equal(hdrTitle.textContent, '⚡ ST-SpeedBoost');
        assert.ok(pcEnv.doc.getElementById('st_sb_hdr_badge'), '#st_sb_hdr_badge must remain mounted inside header <b>');
        assert.equal(verEl.textContent, 'v15.4.0');

        // 1) Quick Dock <-> Tab 2 Dock + pill badge
        assert.equal(quickDockBadge.textContent, 'Tắt');
        quickDock.checked = true;
        quickDock.dispatchEvent('change');
        assert.equal(tabDock.checked, true);
        assert.equal(quickDockBadge.textContent, '1 nút');
        assert.equal(JSON.parse(pcEnv.storageMap.get(FLOATING_DOCK_STORAGE_KEY) || '{}').enabled, true);

        tabDock.checked = false;
        tabDock.dispatchEvent('change');
        assert.equal(quickDock.checked, false);
        assert.equal(quickDockBadge.textContent, 'Tắt');
        assert.equal(JSON.parse(pcEnv.storageMap.get(FLOATING_DOCK_STORAGE_KEY) || '{}').enabled, false);

        // 2) Quick Ultra-Lite <-> prefs.ultraLiteMode <-> Tab 1 #st_sb_ul_toggle
        assert.equal(quickUl.checked, false);
        assert.equal(quickUlSub.textContent, 'Cứu lag 1 chạm');
        quickUl.checked = true;
        quickUl.dispatchEvent('change');
        assert.equal(ctx.prefs.ultraLiteMode, true);
        assert.equal(ctx.getUltraLiteCalls().length, 1);
        assert.deepEqual(ctx.getUltraLiteCalls()[0], { enable: true, opts: { syncStSettings: true } });
        assert.equal(quickUlSub.textContent, 'Đang bật • 12 tin');
        assert.equal(tabUlPill.textContent, 'ĐANG BẬT');

        tabUlBtn.click();
        assert.equal(ctx.prefs.ultraLiteMode, false);
        assert.equal(quickUl.checked, false);
        assert.equal(quickUlSub.textContent, 'Cứu lag 1 chạm');
        assert.equal(tabUlPill.textContent, 'ĐANG TẮT');

        // 3) Tab 3 Thin-Client & Tab 4 Steady-Read still work with 0 saveSettingsDebounced
        tabThinSel.value = 'ultra';
        tabThinSel.dispatchEvent({ type: 'change', currentTarget: tabThinSel });
        assert.equal(ctx.prefs.iosThinClient, 'ultra');
        assert.deepEqual(setModeCalls, ['ultra']);

        tabSteady.checked = true;
        tabSteady.dispatchEvent('change');
        assert.equal(ctx.prefs.streamSteadyRead, true);
        assert.equal(ctx.getSteadySyncCalls(), 1);

        assert.equal(pcEnv.getSaveSettingsCalls(), 0, 'Bento and tab controls must never call saveSettingsDebounced directly');
        /** @type {any} */ (ui).destroy?.();
    });
});

test('V14.4-5 (A1): mobile suggestion banner appears when >= 3 floating widgets and 1-tap button enables right-edge handle dock', async () => {
    const { createDrawerUi } = await import('../extensions/ST-SpeedBoost/drawer-ui.js');
    const { FLOATING_DOCK_STORAGE_KEY } = await import('../extensions/ST-SpeedBoost/floating-dock.js');

    const env = createIntegrationEnv({ isMobileUa: true, hostname: '127.0.0.1' });
    env.addFloatingWidget({ id: 'ext_fab_1', title: 'Widget 1', left: 10, top: 100 });
    env.addFloatingWidget({ id: 'ext_fab_2', title: 'Widget 2', left: 10, top: 170 });
    env.addFloatingWidget({ id: 'ext_fab_3', title: 'Widget 3', left: 10, top: 240 });

    await withIntegrationGlobals(env, () => {
        const ctx = makeDefaultDrawerHandle(env, { isMobileUa: true });
        const ui = createDrawerUi(ctx.handle);
        assert.equal(ui.mountNativeDrawer(), true);

        const banner = env.doc.getElementById('st_sb_mobile_dock_banner');
        const enableBtn = env.doc.getElementById('st_sb_mobile_dock_enable_btn');
        assert.ok(banner && enableBtn);
        assert.notEqual(banner.style.display, 'none', 'Mobile banner must be visible when >= 3 floating widgets and dock is off');
        assert.match(banner.textContent, /3/);

        enableBtn.click();
        assert.equal(banner.style.display, 'none', 'Mobile banner must hide after enabling dock');
        const saved = JSON.parse(env.storageMap.get(FLOATING_DOCK_STORAGE_KEY) || '{}');
        assert.equal(saved.enabled, true);
        assert.equal(saved.style, 'handle');
        assert.equal(saved.edge, 'right');
        assert.equal(env.doc.getElementById('st_sb_quick_dock').checked, true);
        assert.equal(env.doc.getElementById('st_sb_dock_enabled').checked, true);
        assert.equal(env.getSaveSettingsCalls(), 0);
        /** @type {any} */ (ui).destroy?.();
    });

    // Dismissing mobile banner hides it and persists bannerDismissed: true
    const dismissEnv = createIntegrationEnv({ isMobileUa: true, hostname: '127.0.0.1' });
    dismissEnv.addFloatingWidget({ id: 'ext_d_1', title: 'W1', left: 10, top: 100 });
    dismissEnv.addFloatingWidget({ id: 'ext_d_2', title: 'W2', left: 10, top: 170 });
    dismissEnv.addFloatingWidget({ id: 'ext_d_3', title: 'W3', left: 10, top: 240 });
    await withIntegrationGlobals(dismissEnv, () => {
        const ctx = makeDefaultDrawerHandle(dismissEnv, { isMobileUa: true });
        const ui = createDrawerUi(ctx.handle);
        assert.equal(ui.mountNativeDrawer(), true);
        const banner = dismissEnv.doc.getElementById('st_sb_mobile_dock_banner');
        const dismissBtn = dismissEnv.doc.getElementById('st_sb_mobile_dock_dismiss_btn');
        assert.notEqual(banner.style.display, 'none');
        dismissBtn.click();
        assert.equal(banner.style.display, 'none');
        const saved = JSON.parse(dismissEnv.storageMap.get(FLOATING_DOCK_STORAGE_KEY) || '{}');
        assert.equal(saved.bannerDismissed, true);
        assert.equal(saved.enabled, false);
        assert.equal(dismissEnv.getSaveSettingsCalls(), 0);
        /** @type {any} */ (ui).destroy?.();
    });
});

test('V14.4-5 (A2 / FM2): Floating Dock and #st_sb_hide_floating_widgets are mutually exclusive including on cold boot', async () => {
    const { createDrawerUi, HIDE_FLOATING_WIDGETS_STORAGE_KEY } = await import('../extensions/ST-SpeedBoost/drawer-ui.js');
    const { FLOATING_DOCK_STORAGE_KEY } = await import('../extensions/ST-SpeedBoost/floating-dock.js');

    // Runtime mutual exclusion
    const env = createIntegrationEnv({ isMobileUa: false, hostname: '127.0.0.1' });
    const w1 = env.addFloatingWidget({ id: 'ext_mutex_w', title: 'Mutex Widget' });
    await withIntegrationGlobals(env, () => {
        env.localStorage.setItem(HIDE_FLOATING_WIDGETS_STORAGE_KEY, '1');
        const ctx = makeDefaultDrawerHandle(env, { isMobileUa: false });
        const ui = createDrawerUi(ctx.handle);
        assert.equal(env.docEl.classList.contains('st-hide-floating-widgets'), true);
        assert.equal(ui.mountNativeDrawer(), true);

        const quickDock = env.doc.getElementById('st_sb_quick_dock');
        const hideCb = env.doc.getElementById('st_sb_hide_floating_widgets');
        assert.equal(hideCb.checked, true);

        // Enabling Floating Dock disables hide-all & removes class from <html>
        quickDock.checked = true;
        quickDock.dispatchEvent('change');
        assert.equal(hideCb.checked, false);
        assert.equal(env.docEl.classList.contains('st-hide-floating-widgets'), false);
        assert.equal(env.storageMap.get(HIDE_FLOATING_WIDGETS_STORAGE_KEY), '0');
        assert.equal(w1.getAttribute('data-st-dock'), 'parked');

        // Enabling #st_sb_hide_floating_widgets disables Floating Dock & restores widget styles
        hideCb.checked = true;
        hideCb.dispatchEvent('change');
        assert.equal(env.docEl.classList.contains('st-hide-floating-widgets'), true);
        assert.equal(quickDock.checked, false);
        assert.equal(env.doc.getElementById('st_sb_dock_enabled').checked, false);
        assert.equal(JSON.parse(env.storageMap.get(FLOATING_DOCK_STORAGE_KEY) || '{}').enabled, false);
        assert.equal(w1.getAttribute('data-st-dock'), null);
        assert.equal(env.getSaveSettingsCalls(), 0);
        /** @type {any} */ (ui).destroy?.();
    });

    // Cold-boot conflict guard: both enabled in storage -> Floating Dock wins, hide-all OFF
    const bootEnv = createIntegrationEnv({ isMobileUa: false, hostname: '127.0.0.1' });
    bootEnv.addFloatingWidget({ id: 'ext_boot_w', title: 'Boot Widget' });
    await withIntegrationGlobals(bootEnv, () => {
        bootEnv.localStorage.setItem(HIDE_FLOATING_WIDGETS_STORAGE_KEY, '1');
        bootEnv.localStorage.setItem(FLOATING_DOCK_STORAGE_KEY, JSON.stringify({
            version: 1,
            enabled: true,
            style: 'fab',
            edge: 'right',
            edgeYPercent: 56,
            autoCollapseAfterTap: true,
            excluded: [],
            customExcluded: [],
            bannerDismissed: false,
            hasConfiguredOnce: true,
        }));
        const ctx = makeDefaultDrawerHandle(bootEnv, { isMobileUa: false });
        const ui = createDrawerUi(ctx.handle);
        assert.equal(bootEnv.docEl.classList.contains('st-hide-floating-widgets'), false, 'Cold boot must clear st-hide-floating-widgets when Floating Dock is enabled');
        assert.equal(ui.mountNativeDrawer(), true);
        assert.equal(bootEnv.doc.getElementById('st_sb_hide_floating_widgets').checked, false);
        assert.equal(bootEnv.doc.getElementById('st_sb_dock_enabled').checked, true);
        assert.equal(bootEnv.storageMap.get(HIDE_FLOATING_WIDGETS_STORAGE_KEY), '0');
        /** @type {any} */ (ui).destroy?.();
    });
});

test('V14.4-5: Tab 2 custom exclusion UI adds, removes, resets customExcluded rules and restores matching parked widgets', async () => {
    const { createDrawerUi } = await import('../extensions/ST-SpeedBoost/drawer-ui.js');
    const { FLOATING_DOCK_STORAGE_KEY } = await import('../extensions/ST-SpeedBoost/floating-dock.js');

    const env = createIntegrationEnv({ isMobileUa: false, hostname: '127.0.0.1' });
    const quotaWidget = env.addFloatingWidget({ id: 'pg-quota', className: 'pg-badge', title: 'API Quota' });
    const otherWidget = env.addFloatingWidget({ id: 'other-fab', title: 'Other Tool', top: 200 });

    await withIntegrationGlobals(env, () => {
        const ctx = makeDefaultDrawerHandle(env, { isMobileUa: false });
        const ui = createDrawerUi(ctx.handle);
        assert.equal(ui.mountNativeDrawer(), true);

        // Enable dock -> both widgets parked
        const dockCb = env.doc.getElementById('st_sb_dock_enabled');
        dockCb.checked = true;
        dockCb.dispatchEvent('change');
        assert.equal(quotaWidget.getAttribute('data-st-dock'), 'parked');
        assert.equal(otherWidget.getAttribute('data-st-dock'), 'parked');

        // Enter '#pg-quota' in manual exclusion input & click add
        const input = env.doc.getElementById('st_sb_dock_custom_exclude_input');
        const addBtn = env.doc.getElementById('st_sb_dock_custom_exclude_add');
        const tagsBox = env.doc.getElementById('st_sb_dock_excluded_tags');
        const resetBtn = env.doc.getElementById('st_sb_dock_reset_excluded');
        assert.ok(input && addBtn && tagsBox && resetBtn);

        input.value = '#pg-quota';
        addBtn.click();

        const savedAfterAdd = JSON.parse(env.storageMap.get(FLOATING_DOCK_STORAGE_KEY) || '{}');
        assert.deepEqual(savedAfterAdd.customExcluded, ['#pg-quota']);
        assert.equal(quotaWidget.getAttribute('data-st-dock'), null, 'Excluded widget #pg-quota must be restored');
        assert.equal(otherWidget.getAttribute('data-st-dock'), 'parked', 'Non-excluded widget stays parked');
        assert.match(tagsBox.textContent, /#pg-quota/);

        // Click × remove button on tag -> removes rule and re-parks #pg-quota
        const removeBtn = tagsBox.querySelector('[data-remove-rule="#pg-quota"]');
        assert.ok(removeBtn, 'Tag must expose removable × button with data-remove-rule');
        removeBtn.click();
        const savedAfterRemove = JSON.parse(env.storageMap.get(FLOATING_DOCK_STORAGE_KEY) || '{}');
        assert.deepEqual(savedAfterRemove.customExcluded, []);
        assert.equal(quotaWidget.getAttribute('data-st-dock'), 'parked');

        // Add rule again + exclude other widget via 1-tap list, then Reset all
        input.value = '.pg-badge';
        addBtn.click();
        const listToggleBtn = env.doc.getElementById('st_sb_dock_widget_list').querySelector('[data-toggle-fp="id:other-fab"]');
        assert.ok(listToggleBtn);
        listToggleBtn.click();
        assert.equal(otherWidget.getAttribute('data-st-dock'), null);

        resetBtn.click();
        const savedAfterReset = JSON.parse(env.storageMap.get(FLOATING_DOCK_STORAGE_KEY) || '{}');
        assert.deepEqual(savedAfterReset.customExcluded, []);
        assert.deepEqual(savedAfterReset.excluded, []);
        assert.equal(quotaWidget.getAttribute('data-st-dock'), 'parked');
        assert.equal(otherWidget.getAttribute('data-st-dock'), 'parked');

        // Enter key adds rule, and Tab 2 style/edge/y/keepOpen controls persist cleanly
        input.value = 'Quota';
        input.dispatchEvent({ type: 'keydown', key: 'Enter' });
        assert.deepEqual(JSON.parse(env.storageMap.get(FLOATING_DOCK_STORAGE_KEY) || '{}').customExcluded, ['Quota']);

        env.doc.getElementById('st_sb_dock_style_handle').click();
        env.doc.getElementById('st_sb_dock_edge_left').click();
        env.doc.getElementById('st_sb_dock_y_up').click();
        const keepOpenCb = env.doc.getElementById('st_sb_dock_keep_open');
        keepOpenCb.checked = true;
        keepOpenCb.dispatchEvent('change');
        const cfgFinal = JSON.parse(env.storageMap.get(FLOATING_DOCK_STORAGE_KEY) || '{}');
        assert.equal(cfgFinal.style, 'handle');
        assert.equal(cfgFinal.edge, 'left');
        assert.equal(cfgFinal.edgeYPercent, 51);
        assert.equal(cfgFinal.autoCollapseAfterTap, false);
        assert.equal(env.doc.getElementById('st_sb_dock_y_val').textContent, '51%');

        assert.equal(env.getSaveSettingsCalls(), 0);
        /** @type {any} */ (ui).destroy?.();
    });
});

test('V14.4-5 fix-round-1: external prefs sync on drawer/Control Center open and max-limit vs duplicate exclusion messages differ', async () => {
    const { createDrawerUi } = await import('../extensions/ST-SpeedBoost/drawer-ui.js');
    const { FLOATING_DOCK_STORAGE_KEY } = await import('../extensions/ST-SpeedBoost/floating-dock.js');

    const env = createIntegrationEnv({ isMobileUa: false, hostname: '127.0.0.1' });
    await withIntegrationGlobals(env, async () => {
        const ctx = makeDefaultDrawerHandle(env, { isMobileUa: false, prefs: { streamSteadyRead: false, ultraLiteMode: false } });
        const ui = createDrawerUi(ctx.handle);
        assert.equal(ui.mountNativeDrawer(), true);

        const quickUl = env.doc.getElementById('st_sb_quick_ultralite');
        const tabSteady = env.doc.getElementById('st_sb_stream_steady_read');
        const toggleEl = env.doc.querySelector('#st_speedboost_drawer .inline-drawer-toggle');
        const iconEl = env.doc.querySelector('#st_speedboost_drawer .inline-drawer-icon');
        assert.ok(quickUl && tabSteady && toggleEl && iconEl);
        assert.equal(quickUl.checked, false);
        assert.equal(tabSteady.checked, false);

        // Simulate external prefs mutations (e.g. #st-steady-read-pill or ST settings sync)
        ctx.prefs.streamSteadyRead = true;
        ctx.prefs.ultraLiteMode = true;
        assert.equal(quickUl.checked, false, 'Precondition: outer Ultra-Lite checkbox is stale before drawer opens');
        assert.equal(tabSteady.checked, false, 'Precondition: Tab 4 Steady checkbox is stale before drawer opens');

        iconEl.classList.add('up');
        toggleEl.click();
        await Promise.resolve();
        await Promise.resolve();
        assert.equal(quickUl.checked, true, 'Opening Extensions drawer must sync #st_sb_quick_ultralite from prefs.ultraLiteMode');
        assert.equal(tabSteady.checked, true, 'Opening Extensions drawer must sync #st_sb_stream_steady_read from prefs.streamSteadyRead');

        // External flip back to false + opening Control Center Tab 4 (render) syncs both
        ctx.prefs.streamSteadyRead = false;
        ctx.prefs.ultraLiteMode = false;
        env.doc.getElementById('st_sb_open_center_btn').click();
        env.doc.getElementById('st_sb_cc_tab_render').click();
        assert.equal(quickUl.checked, false, 'Opening Control Center must sync #st_sb_quick_ultralite');
        assert.equal(tabSteady.checked, false, 'Opening Control Center Tab 4 must sync #st_sb_stream_steady_read');

        // Duplicate vs max-limit (100 rules) distinction in #st_sb_dock_custom_exclude_msg
        const input = env.doc.getElementById('st_sb_dock_custom_exclude_input');
        const addBtn = env.doc.getElementById('st_sb_dock_custom_exclude_add');
        const msgEl = env.doc.getElementById('st_sb_dock_custom_exclude_msg');
        input.value = '#dup-rule';
        addBtn.click();
        input.value = '#dup-rule';
        addBtn.click();
        assert.match(msgEl.textContent, /đã có trong danh sách/i);

        // Seed 100 distinct rules and attempt adding a 101st non-duplicate rule
        const maxRules = Array.from({ length: 100 }, (_, i) => `#rule-${i}`);
        /** @type {any} */ (ui).destroy?.();
        env.doc.getElementById('st_speedboost_drawer')?.remove?.();
        env.localStorage.setItem(FLOATING_DOCK_STORAGE_KEY, JSON.stringify({
            version: 1,
            enabled: false,
            style: 'fab',
            edge: 'right',
            edgeYPercent: 56,
            autoCollapseAfterTap: true,
            excluded: [],
            customExcluded: maxRules,
            bannerDismissed: false,
            hasConfiguredOnce: true,
        }));

        const ui2 = createDrawerUi(ctx.handle);
        assert.equal(ui2.mountNativeDrawer(), true);
        const input2 = env.doc.getElementById('st_sb_dock_custom_exclude_input');
        const addBtn2 = env.doc.getElementById('st_sb_dock_custom_exclude_add');
        const msgEl2 = env.doc.getElementById('st_sb_dock_custom_exclude_msg');
        input2.value = '#rule-overflow-101';
        addBtn2.click();
        assert.match(msgEl2.textContent, /tối đa\s+100/i, 'Max-limit rejection must not be mislabeled as duplicate');
        assert.equal(/đã có trong danh sách/i.test(msgEl2.textContent), false);

        /** @type {any} */ (ui2).destroy?.();
    });
});

test('V14.4-5: lazy tab scans (0 heavy scan on drawer open; Tab 3 triggers localExtFilter, Tab 5 triggers RAM/WI) & cached health badge', async () => {
    const { createDrawerUi } = await import('../extensions/ST-SpeedBoost/drawer-ui.js');
    const { writeCachedDiagScore } = await import('../extensions/ST-SpeedBoost/browser-doctor.js');

    const env = createIntegrationEnv({ isMobileUa: false, hostname: '127.0.0.1' });
    await withIntegrationGlobals(env, async () => {
        writeCachedDiagScore({ score: 91, grade: 'ok' }, env.localStorage, Date.now());
        let wiScanCalls = 0;
        const wiCacheStub = {
            setLimit() {},
            getStats: () => ({ size: 10, limit: 5000, hits: 5, misses: 1, estCurrentMB: 0.1 }),
            scanActiveKeywords: async () => {
                wiScanCalls++;
                return {
                    global: { books: [], keys: 0, enabledEntries: 0 },
                    card: { books: [], keys: 0, enabledEntries: 0 },
                    extra: { books: [], keys: 0, enabledEntries: 0 },
                    total: { keys: 0, uniqueKeys: 0, regexKeys: 0, estMB: 0, suggestedLimit: 500 },
                };
            },
        };
        globalThis.__ST_WI_REGEX_CACHE__ = wiCacheStub;
        /** @type {any} */ (env.win).__ST_WI_REGEX_CACHE__ = wiCacheStub;

        const ctx = makeDefaultDrawerHandle(env, { isMobileUa: false });
        const ui = createDrawerUi(ctx.handle);
        assert.equal(ui.mountNativeDrawer(), true);

        // Cached score reflected in compact summary and Control Center header badge
        assert.equal(env.doc.getElementById('st_sb_summary_health').textContent, '91/100');
        assert.equal(env.doc.getElementById('st_sb_cc_health_badge').textContent, '91/100');

        // Clicking native drawer toggle MUST NOT trigger RAM/WI/localExtFilter scans
        const toggleEl = env.doc.querySelector('#st_speedboost_drawer .inline-drawer-toggle');
        const iconEl = env.doc.querySelector('#st_speedboost_drawer .inline-drawer-icon');
        assert.ok(toggleEl && iconEl);
        iconEl.classList.add('up');
        toggleEl.click();
        await Promise.resolve();
        await Promise.resolve();

        assert.equal(env.fetchCalls.length, 0, 'Opening compact drawer must not trigger network scans');
        assert.equal(wiScanCalls, 0, 'Opening compact drawer must not trigger WI keyword scan');

        // Open Control Center (defaults to Tab 1 overview) -> still 0 heavy scans
        env.doc.getElementById('st_sb_open_center_btn').click();
        await Promise.resolve();
        assert.equal(env.doc.getElementById('st_sb_center_backdrop').getAttribute('data-open'), '1');
        assert.equal(env.fetchCalls.length, 0);
        assert.equal(wiScanCalls, 0);

        // Activate Tab 3 (mobile) -> triggers localExtFilter catalog fetch
        env.doc.getElementById('st_sb_cc_tab_mobile').click();
        await new Promise((r) => setTimeout(r, 15));
        assert.ok(
            env.fetchCalls.some((c) => c.url.includes('ext-bundle') || c.url.includes('extensions')),
            'Activating Tab 3 must refresh local extension filter catalog',
        );
        const ramBeforeTab5 = env.fetchCalls.filter((c) => c.url.includes('host-ram') || c.url.includes('server-ram-scan')).length;
        assert.equal(ramBeforeTab5, 0, 'Tab 3 must not trigger server RAM scans');

        // Activate Tab 5 (ram) -> triggers host-ram, server-ram-scan & WI keyword scan
        env.doc.getElementById('st_sb_cc_tab_ram').click();
        await new Promise((r) => setTimeout(r, 15));
        assert.ok(env.fetchCalls.some((c) => c.url.includes('host-ram')), 'Tab 5 must call syncHostRam');
        assert.ok(env.fetchCalls.some((c) => c.url.includes('server-ram-scan')), 'Tab 5 must call runServerRamScan');
        assert.equal(wiScanCalls, 1, 'Tab 5 must call runWiKeywordScan');
        /** @type {any} */ (ui).destroy?.();
    });
});

test('V14.4-5 (FM4): clicking a Worldbook FTS5 jump item inside #st_sb_wi_fts_res auto-closes Control Center', async () => {
    const { createDrawerUi } = await import('../extensions/ST-SpeedBoost/drawer-ui.js');

    const env = createIntegrationEnv({ isMobileUa: false, hostname: '127.0.0.1' });
    await withIntegrationGlobals(env, () => {
        const ctx = makeDefaultDrawerHandle(env, { isMobileUa: false });
        const ui = createDrawerUi(ctx.handle);
        assert.equal(ui.mountNativeDrawer(), true);

        const openBtn = env.doc.getElementById('st_sb_open_center_btn');
        const backdrop = env.doc.getElementById('st_sb_center_backdrop');
        openBtn.click();
        env.doc.getElementById('st_sb_cc_tab_ram').click();
        assert.equal(backdrop.getAttribute('data-open'), '1');
        assert.equal(/** @type {any} */ (ui).getControlCenter?.().isOpen(), true);

        const ftsRes = env.doc.getElementById('st_sb_wi_fts_res');
        assert.ok(ftsRes);
        const ftsItem = env.doc.createElement('div');
        ftsItem.className = 'st-sb-wi-fts-item';
        ftsItem.setAttribute('data-book', 'SampleBook');
        const innerLabel = env.doc.createElement('b');
        innerLabel.textContent = 'SampleBook';
        ftsItem.appendChild(innerLabel);
        ftsRes.appendChild(ftsItem);

        innerLabel.click();
        assert.equal(backdrop.getAttribute('data-open'), '0', 'Clicking FTS5 result item must close Control Center');
        assert.equal(/** @type {any} */ (ui).getControlCenter?.().isOpen(), false);
        /** @type {any} */ (ui).destroy?.();
    });
});

test('V14.4-5 (FM3 & contracts): minimal mock DOM safety, static contracts, and protected file caps', async () => {
    const { createDrawerUi } = await import('../extensions/ST-SpeedBoost/drawer-ui.js');
    const drawerSrc = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/drawer-ui.js'), 'utf8');

    assert.equal(/from\s+['"][^'"]*(?:modules\/|shared-constants\.mjs)/.test(drawerSrc), false, 'drawer-ui.js must not import modules/*');
    assert.equal(/\beval\s*\(|\bnew\s+Function\s*\(/.test(drawerSrc), false, 'drawer-ui.js must not use eval or new Function');
    assert.equal(drawerSrc.includes('}, 40);'), false);
    assert.equal(drawerSrc.includes('normalizeDrawerHandle'), false);
    assert.equal(drawerSrc.includes('enforceIosIframeCap'), false);
    assert.ok(drawerSrc.includes('queueMicrotask('));

    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevStorage = globalThis.localStorage;
    try {
        const fakeMount = { children: [], appendChild(el) { this.children.push(el); } };
        globalThis.document = /** @type {any} */ ({
            documentElement: { classList: { toggle() {} } },
            getElementById(id) {
                return id === 'extensions_settings2' ? fakeMount : null;
            },
            createElement() {
                return { id: '', className: '', innerHTML: '', style: {}, appendChild() {}, querySelector: () => null };
            },
            querySelector: () => null,
            querySelectorAll: () => [],
        });
        globalThis.window = /** @type {any} */ ({
            addEventListener() {},
            location: { hostname: '127.0.0.1' },
        });
        globalThis.localStorage = /** @type {any} */ ({ getItem: () => null, setItem() {} });

        const ui = createDrawerUi({
            prefs: { iosThinClient: 'auto', displayImageProxy: 'auto' },
            stats: {},
            env: { isMobileUa: false, hostRamCacheKey: 'k' },
            hostRam: {
                detectWiCacheHardware: () => ({ tier: 'PC', recommended: 5000, maxSafe: 25000, heapLimitMB: 4096 }),
                getHostRamGB: () => null,
                setHostRamGB() {},
                getServerRam: () => null,
                setServerRam() {},
            },
            forensics: { getReport: () => null, clearReport() {}, formatLine: () => '' },
            actions: {
                savePrefs() {},
                applyCssModes() {},
                syncPerfHud() {},
                syncV9CompatMode() {},
                syncRegexEditorObserver() {},
                syncLazyIframeObservers() {},
                syncOffscreenDehydration() {},
                syncStreamSteadyRead() {},
                installFreeCropHook() {},
                syncMobileWorldSelect2() {},
                setUltraLiteMode() {},
                updateStatsUi() {},
            },
        });
        assert.doesNotThrow(() => {
            assert.equal(ui.mountNativeDrawer(), true);
            ui.refreshDrawerAllUi();
        });
    } finally {
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.localStorage = prevStorage;
    }

    const indexLines = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    const patcherLines = fs.readFileSync(path.join(REPO_ROOT, 'modules/patcher.mjs'), 'utf8').split(/\r?\n/).length;
    assert.ok(indexLines < 650, `index.js must stay < 650 lines (got ${indexLines})`);
    assert.ok(patcherLines < 600, `patcher.mjs must stay < 600 lines (got ${patcherLines})`);
});

test('V14.4.2: Tab 2 shows default-excluded .acu-desk-pet with 1-click "Gom vào khay" opt-in button', async () => {
    const { createDrawerUi } = await import('../extensions/ST-SpeedBoost/drawer-ui.js');

    const env = createIntegrationEnv({ isMobileUa: false, hostname: '127.0.0.1' });
    await withIntegrationGlobals(env, async () => {
        const pet = env.doc.createElement('div');
        pet.className = 'acu-desk-pet';
        pet.setAttribute('title', 'Desktop Pet');
        pet.style.position = 'fixed';
        pet.style.left = '1180px';
        pet.style.top = '200px';
        pet.getBoundingClientRect = () => ({ left: 1180, top: 200, width: 88, height: 88, right: 1268, bottom: 288 });
        env.body.appendChild(pet);

        const ctx = makeDefaultDrawerHandle(env, { isMobileUa: false });
        const ui = createDrawerUi(ctx.handle);
        assert.equal(ui.mountNativeDrawer(), true);

        const dockToggle = env.doc.getElementById('st_sb_dock_enabled');
        dockToggle.checked = true;
        dockToggle.dispatchEvent({ type: 'change', target: dockToggle });

        const optInBtn = env.doc.querySelector('[data-default-excluded="1"]');
        assert.ok(optInBtn, 'Tab 2 must render default-excluded widget row with data-default-excluded="1"');
        assert.match(optInBtn.textContent, /Gom vào khay/i);
        assert.equal(pet.getAttribute('data-st-dock'), null, '.acu-desk-pet stays free until user opts in');

        optInBtn.click();
        assert.equal(pet.getAttribute('data-st-dock'), 'parked', 'Clicking "Gom vào khay" must dock .acu-desk-pet immediately');
        assert.equal(env.doc.querySelector('[data-default-excluded="1"]'), null);

        /** @type {any} */ (ui).destroy?.();
    });
});

test('V15.3.1: Tab 2 shows default-excluded #lhlv-fab with 1-click "Gom vào khay" opt-in button', async () => {
    const { createDrawerUi } = await import('../extensions/ST-SpeedBoost/drawer-ui.js');

    const env = createIntegrationEnv({ isMobileUa: false, hostname: '127.0.0.1' });
    await withIntegrationGlobals(env, async () => {
        const fab = env.doc.createElement('div');
        fab.id = 'lhlv-fab';
        fab.setAttribute('title', 'Main Card Dashboard');
        fab.style.position = 'fixed';
        fab.style.left = '24px';
        fab.style.top = '260px';
        fab.getBoundingClientRect = () => ({ left: 24, top: 260, width: 60, height: 60, right: 84, bottom: 320 });
        env.body.appendChild(fab);

        const ctx = makeDefaultDrawerHandle(env, { isMobileUa: false });
        const ui = createDrawerUi(ctx.handle);
        assert.equal(ui.mountNativeDrawer(), true);

        const dockToggle = env.doc.getElementById('st_sb_dock_enabled');
        dockToggle.checked = true;
        dockToggle.dispatchEvent({ type: 'change', target: dockToggle });

        const optInBtn = env.doc.querySelector('[data-default-excluded="1"]');
        assert.ok(optInBtn, 'Tab 2 must render default-excluded #lhlv-fab row with data-default-excluded="1"');
        assert.match(optInBtn.textContent, /Gom vào khay/i);
        assert.equal(fab.getAttribute('data-st-dock'), null, '#lhlv-fab stays free until user opts in');

        optInBtn.click();
        assert.equal(fab.getAttribute('data-st-dock'), 'parked', 'Clicking "Gom vào khay" must dock #lhlv-fab immediately');
        assert.equal(env.doc.querySelector('[data-default-excluded="1"]'), null);

        /** @type {any} */ (ui).destroy?.();
    });
});

test('V14.4.2-Theme: Control Center header shortcut, Tab 2 Theme Studio live preview & dock border re-sync on toggle', async () => {
    const { createDrawerUi } = await import('../extensions/ST-SpeedBoost/drawer-ui.js');

    const env = createIntegrationEnv({ isMobileUa: false, hostname: '127.0.0.1' });
    await withIntegrationGlobals(env, async () => {
        const ctx = makeDefaultDrawerHandle(env, { isMobileUa: false });
        const ui = createDrawerUi(ctx.handle);
        assert.equal(ui.mountNativeDrawer(), true);

        const openBtn = env.doc.getElementById('st_sb_open_center_btn');
        const themeShortcut = env.doc.getElementById('st_sb_cc_theme_btn');
        const studioMount = env.doc.getElementById('st_sb_theme_studio_mount');
        const previewStage = env.doc.getElementById('st_sb_theme_preview');
        assert.ok(openBtn && themeShortcut && studioMount && previewStage);

        openBtn.click();
        themeShortcut.click();
        assert.equal(ui.getControlCenter()?.getActiveTab(), 'dock', 'Header Giao diện button must jump to Tab 2');

        // Enable Floating Dock so #st_sb_floating_dock mounts
        const dockToggle = env.doc.getElementById('st_sb_dock_enabled');
        dockToggle.checked = true;
        dockToggle.dispatchEvent({ type: 'change', target: dockToggle });

        // Click Violet Nebula preset, Sharp UI style, custom Gold dock swatch, Neon Glow style, 2.5px border
        studioMount.querySelector('[data-st-preset-id="violet-nebula"]')?.click();
        studioMount.querySelector('[data-st-ui-style-opt="sharp"]')?.click();
        studioMount.querySelector('[data-st-dock-swatch="#facc15"]')?.click();
        studioMount.querySelector('[data-st-dock-border-style="glow"]')?.click();
        studioMount.querySelector('[data-st-dock-border-width="2.5"]')?.click();

        const backdrop = env.doc.getElementById('st_sb_center_backdrop');
        const dockRoot = env.doc.getElementById('st_sb_floating_dock');
        assert.equal(backdrop.getAttribute('data-st-theme'), 'violet-nebula');
        assert.equal(backdrop.getAttribute('data-st-ui-style'), 'sharp');
        assert.equal(dockRoot.getAttribute('data-st-dock-style'), 'glow');
        assert.equal(dockRoot.style.getPropertyValue('--st-dock-accent'), '#facc15');
        assert.equal(dockRoot.style.getPropertyValue('--st-dock-border-w'), '2.5px');
        assert.equal(previewStage.getAttribute('data-st-theme'), 'violet-nebula');

        // Toggle Floating Dock OFF then back ON -> new #st_sb_floating_dock must immediately receive saved dock border/color!
        dockToggle.checked = false;
        dockToggle.dispatchEvent({ type: 'change', target: dockToggle });
        dockToggle.checked = true;
        dockToggle.dispatchEvent({ type: 'change', target: dockToggle });

        const remountedDock = env.doc.getElementById('st_sb_floating_dock');
        assert.ok(remountedDock);
        assert.equal(remountedDock.getAttribute('data-st-dock-style'), 'glow');
        assert.equal(remountedDock.style.getPropertyValue('--st-dock-accent'), '#facc15');
        assert.equal(remountedDock.style.getPropertyValue('--st-dock-border-w'), '2.5px');
        assert.equal(env.getSaveSettingsCalls(), 0);

        /** @type {any} */ (ui).destroy?.();
    });
});

test('V15.0-T5: Compact drawer renders 1-tap #st_sb_open_qr_modal_btn on PC loopback only, opens 1-mode Real ST LAN QR modal cleanly, and preserves index.js < 650 & CSS prohibitions', async () => {
    const { createDrawerUi } = await import('../extensions/ST-SpeedBoost/drawer-ui.js');

    // 1. PC loopback (127.0.0.1)
    const envPc = createIntegrationEnv({ isMobileUa: false, hostname: '127.0.0.1' });
    const baseFetchPc = envPc.fetchMock;
    envPc.fetchMock = async (url, init) => {
        const u = String(url);
        if (u.includes('/api/plugins/st-lagfix-server/lan-info')) {
            envPc.fetchCalls.push({ url: u, init });
            return {
                ok: true,
                status: 200,
                headers: { get: () => 'application/json' },
                json: async () => ({
                    ok: true,
                    listen: true,
                    whitelistMode: false,
                    port: 8000,
                    recommendedIp: '198.51.100.50',
                    primary: { name: 'Wi-Fi', address: '198.51.100.50', subnetCidr: '198.51.100.0/24' },
                    urls: [{ name: 'Wi-Fi', address: '198.51.100.50', url: 'http://198.51.100.50:8000' }],
                }),
            };
        }
        return baseFetchPc(url, init);
    };

    await withIntegrationGlobals(envPc, async () => {
        const ctx = makeDefaultDrawerHandle(envPc, { isMobileUa: false });
        const ui = createDrawerUi(ctx.handle);
        assert.equal(ui.mountNativeDrawer(), true);

        const openCenterBtn = envPc.doc.getElementById('st_sb_open_center_btn');
        const qrBtn = envPc.doc.getElementById('st_sb_open_qr_modal_btn');
        const tab3QrBtn = envPc.doc.getElementById('st_sb_tab3_open_qr_modal_btn');
        const lanQrMount = envPc.doc.getElementById('st_sb_lan_qr_mount');
        assert.ok(openCenterBtn, '#st_sb_open_center_btn must exist');
        assert.match(openCenterBtn.textContent, /Trung Tâm Điều Khiển/);
        assert.ok(qrBtn, '#st_sb_open_qr_modal_btn must render on PC loopback');
        assert.match(qrBtn.textContent, /QR LAN/);
        assert.ok(qrBtn.querySelector('svg'), '#st_sb_open_qr_modal_btn must use inline SVG icon');
        assert.ok(openCenterBtn.parentElement?.classList?.contains('st-cc-cta-row'), '#st_sb_open_center_btn must be wrapped in .st-cc-cta-row');
        assert.equal(qrBtn.parentElement, openCenterBtn.parentElement, '#st_sb_open_qr_modal_btn must sit beside #st_sb_open_center_btn inside .st-cc-cta-row');
        assert.ok(tab3QrBtn, 'Tab 3 must render #st_sb_tab3_open_qr_modal_btn on PC loopback');
        assert.ok(lanQrMount, 'Tab 3 must preserve #st_sb_lan_qr_mount for backward compatibility');

        assert.equal(
            envPc.doc.getElementById('st_sb_lan_qr_modal_backdrop'),
            null,
            'QR modal must not mount before user click',
        );

        qrBtn.click();
        await new Promise((r) => setTimeout(r, 30));

        const qrBackdrop = envPc.doc.getElementById('st_sb_lan_qr_modal_backdrop');
        assert.ok(qrBackdrop, 'Clicking #st_sb_open_qr_modal_btn must mount #st_sb_lan_qr_modal_backdrop');
        assert.equal(qrBackdrop.style.display, 'flex', 'QR modal backdrop must open visibly');
        assert.equal(envPc.doc.getElementById('st_sb_qr_tab_lite'), null, 'Simplified QR modal must not render Lite tab');
        assert.equal(envPc.doc.getElementById('st_sb_qr_url_code')?.textContent, 'http://198.51.100.50:8000');

        envPc.doc.getElementById('st_sb_qr_modal_close')?.click();
        assert.equal(qrBackdrop.style.display, 'none', 'Closing QR modal hides backdrop');

        tab3QrBtn.click();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(qrBackdrop.style.display, 'flex', 'Tab 3 shortcut button must also open Real ST LAN QR modal');
        assert.equal(envPc.doc.getElementById('st_sb_qr_url_code')?.textContent, 'http://198.51.100.50:8000');

        /** @type {any} */ (ui).destroy?.();
        assert.equal(envPc.doc.getElementById('st_sb_lan_qr_modal_backdrop'), null, 'destroy() must tear down QR modal');
    });

    // 2. Non-loopback LAN mobile (198.51.100.50)
    const envLan = createIntegrationEnv({ isMobileUa: true, hostname: '198.51.100.50' });
    await withIntegrationGlobals(envLan, async () => {
        const ctx = makeDefaultDrawerHandle(envLan, { isMobileUa: true });
        const ui = createDrawerUi(ctx.handle);
        assert.equal(ui.mountNativeDrawer(), true);

        assert.ok(envLan.doc.getElementById('st_sb_open_center_btn'), '#st_sb_open_center_btn must still exist on LAN mobile');
        assert.equal(envLan.doc.getElementById('st_sb_open_qr_modal_btn'), null, '#st_sb_open_qr_modal_btn must NOT render on LAN mobile');
        assert.equal(envLan.doc.getElementById('st_sb_tab3_open_qr_modal_btn'), null, '#st_sb_tab3_open_qr_modal_btn must NOT render on LAN mobile');

        /** @type {any} */ (ui).destroy?.();
    });

    // 3. Static contracts & CSS prohibitions (0 companion-host references)
    const drawerSrc = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/drawer-ui.js'), 'utf8');
    assert.equal(drawerSrc.includes('companion-host.js'), false, 'drawer-ui.js must not reference deleted companion-host.js');

    const fullCss = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    const section = extractV144Section(fullCss);
    assert.ok(section.includes('#st_sb_lan_qr_modal_backdrop'), 'v14.4+ CSS token block must include #st_sb_lan_qr_modal_backdrop');
    assert.ok(section.includes('.st-cc-cta-row'), 'style.css must style .st-cc-cta-row');
    assert.ok(section.includes('.st-cc-qr-btn'), 'style.css must style .st-cc-qr-btn');
    assert.match(section, /\.st-qr-modal-backdrop[^{]*\{[^}]*position:\s*fixed[^}]*z-index:\s*10060\b/s);
    assert.equal(/backdrop-filter/i.test(section), false);
    assert.equal(/transition\s*:\s*all\b/i.test(section), false);
    assert.equal(/html\s*\[style/i.test(section), false);
    assert.equal(/:has\(/i.test(section), false);
    assert.equal(/\.menu_button\b/.test(section), false);

    const indexLines = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    const patcherLines = fs.readFileSync(path.join(REPO_ROOT, 'modules/patcher.mjs'), 'utf8').split(/\r?\n/).length;
    assert.ok(indexLines < 650, `index.js must stay < 650 lines (got ${indexLines})`);
    assert.ok(patcherLines < 600, `patcher.mjs must stay < 600 lines (got ${patcherLines})`);
});

test('V15.4-W2: Bento Cockpit outer tooltips, health click-to-diag, SVG ring, KPIs, live tab badges, Element Picker wiring & Tab 3 help box', async () => {
    const { createDrawerUi } = await import('../extensions/ST-SpeedBoost/drawer-ui.js');
    const { writeCachedDiagScore } = await import('../extensions/ST-SpeedBoost/browser-doctor.js');
    const { FLOATING_DOCK_STORAGE_KEY } = await import('../extensions/ST-SpeedBoost/floating-dock.js');

    const env = createIntegrationEnv({ isMobileUa: false, hostname: '127.0.0.1' });
    const targetWidget = env.addFloatingWidget({ id: 'ext_pick_target', title: 'Target Widget', left: 20, top: 200 });

    await withIntegrationGlobals(env, async () => {
        writeCachedDiagScore({ score: 91, grade: 'ok' }, env.localStorage, Date.now());
        let lagEnabled = true;
        /** @type {any} */ (env.win).__ST_LAG_PROFILER__ = {
            isEnabled: () => lagEnabled,
            getSummary: () => ({ version: '1.2', realFreezeCount: 0, maxFreezeMs: 0, slowApiCount: 0, heapMB: 120, reloadCount: 0 }),
            getPreSendTraces: () => [],
        };

        const ctx = makeDefaultDrawerHandle(env, { isMobileUa: false, toolVersion: '15.4.0' });
        const ui = createDrawerUi(ctx.handle);
        assert.equal(ui.mountNativeDrawer(), true);

        // 1) All 6 outer Bento controls carry crisp data-tip + title tooltips
        for (const id of [
            'st_sb_summary_health',
            'st_sb_quick_dock_tile',
            'st_sb_quick_picker_btn',
            'st_sb_quick_ultralite_tile',
            'st_sb_open_center_btn',
            'st_sb_open_qr_modal_btn',
        ]) {
            const el = env.doc.getElementById(id);
            assert.ok(el, `Outer control #${id} must exist`);
            assert.ok(el.classList.contains('st-sb-tip'), `#${id} must carry .st-sb-tip class`);
            assert.ok(String(el.getAttribute('data-tip') || '').trim().length >= 12, `#${id} must carry non-empty data-tip`);
            assert.ok(String(el.getAttribute('title') || '').trim().length >= 12, `#${id} must carry non-empty title`);
        }

        // 2) Health progress bar, SVG circular ring & live tab badges sync with cached score + Dock + LagLog
        const healthBtn = env.doc.getElementById('st_sb_summary_health');
        const barFill = env.doc.getElementById('st_sb_summary_bar_fill');
        const ringProg = env.doc.getElementById('st_sb_cc_ring_prog');
        const ringVal = env.doc.getElementById('st_sb_cc_ring_val');
        assert.equal(healthBtn.tagName, 'BUTTON');
        assert.equal(healthBtn.classList.contains('st-sb-tip--bottom'), true, '#st_sb_summary_health must open tooltip downward inside drawer');
        assert.equal(env.doc.getElementById('st_sb_open_qr_modal_btn')?.classList.contains('st-sb-tip--right'), false, '#st_sb_open_qr_modal_btn must not use right-anchored tooltip when flex-wrapping');
        assert.equal(healthBtn.textContent, '91/100');
        assert.equal(barFill.style.width, '91%');
        assert.equal(ringVal.textContent, '91');
        assert.ok(Number(ringProg.getAttribute('stroke-dashoffset')) < 30, 'SVG ring dashoffset must reflect 91/100');
        assert.equal(ringProg.classList.contains('is-ok'), true);

        const overviewBadge = env.doc.getElementById('st_sb_cc_tab_overview')?.querySelector('.st-cc-tab-badge');
        const dockBadge = env.doc.getElementById('st_sb_cc_tab_dock')?.querySelector('.st-cc-tab-badge');
        const advBadge = env.doc.getElementById('st_sb_cc_tab_advanced')?.querySelector('.st-cc-tab-badge');
        assert.equal(overviewBadge?.textContent, '91/100');
        assert.equal(dockBadge?.textContent, 'Tắt');
        assert.equal(advBadge?.textContent, 'REC');

        // KPI cells exist inside Bento Overview hero
        assert.ok(env.doc.querySelector('.st-cc-bento-hero'), 'Control Center overview must render .st-cc-bento-hero');
        assert.ok(env.doc.getElementById('st_sb_cc_kpi_fps'));
        assert.ok(env.doc.getElementById('st_sb_cc_kpi_dom'));
        assert.ok(env.doc.getElementById('st_sb_cc_kpi_heap'));
        assert.notEqual(env.doc.getElementById('st_sb_cc_kpi_dom')?.textContent, '--');

        // 3) Clicking #st_sb_summary_health opens Control Center 'overview' & triggers #st_sb_full_diag_btn click
        let diagTriggered = 0;
        env.doc.getElementById('st_sb_full_diag_btn')?.addEventListener('click', () => { diagTriggered++; });
        healthBtn.click();
        assert.equal(ui.getControlCenter()?.isOpen(), true);
        assert.equal(ui.getControlCenter()?.getActiveTab(), 'overview');
        assert.equal(diagTriggered, 1, 'Clicking #st_sb_summary_health must trigger #st_sb_full_diag_btn for 1-tap diagnosis');
        ui.getControlCenter()?.close();

        // 4) Outer Bento #st_sb_quick_picker_btn launches Element Picker, applies theme, excludes widget & updates #st_sb_dock_picker_msg
        env.doc.getElementById('st_sb_quick_picker_btn')?.click();
        assert.equal(ui.getDockPicker()?.isActive(), true, 'Clicking #st_sb_quick_picker_btn must start dockPicker');
        const pickerRoot = env.doc.getElementById('st_sb_dock_picker_root');
        assert.ok(pickerRoot, '#st_sb_dock_picker_root must mount when picker starts');
        assert.ok(pickerRoot.getAttribute('data-st-theme'), '#st_sb_dock_picker_root must receive theme attributes');

        targetWidget.click();
        env.doc.getElementById('st_sb_picker_exclude_btn')?.click();
        assert.equal(ui.getDockPicker()?.isActive(), false);
        assert.equal(ui.getControlCenter()?.isOpen(), false, 'Outer picker must not pop open Control Center on completion');
        const savedAfterOuterPick = JSON.parse(env.storageMap.get(FLOATING_DOCK_STORAGE_KEY) || '{}');
        assert.ok(savedAfterOuterPick.customExcluded?.includes('#ext_pick_target'), 'Picker must persist #ext_pick_target');
        const pickerMsg = env.doc.getElementById('st_sb_dock_picker_msg');
        assert.match(pickerMsg?.textContent || '', /#ext_pick_target/);

        // 5) Tab 2 #st_sb_dock_picker_btn closes Control Center temporarily & re-opens 'dock' tab on completion/cancel
        ui.getControlCenter()?.open('dock');
        assert.equal(ui.getControlCenter()?.isOpen(), true);
        env.doc.getElementById('st_sb_dock_picker_btn')?.click();
        assert.equal(ui.getControlCenter()?.isOpen(), false, 'Launching picker from Tab 2 must temporarily close Control Center');
        assert.equal(ui.getDockPicker()?.isActive(), true);

        env.doc.getElementById('st_sb_picker_cancel_btn')?.click();
        assert.equal(ui.getDockPicker()?.isActive(), false);
        assert.equal(ui.getControlCenter()?.isOpen(), true, 'Cancelling Tab 2 picker must re-open Control Center');
        assert.equal(ui.getControlCenter()?.getActiveTab(), 'dock');

        // Closing Control Center after Tab 2 picker restores focus to external opener (#st_sb_open_center_btn), not hidden modal button
        ui.getControlCenter()?.close();
        assert.equal(env.doc.activeElement, env.doc.getElementById('st_sb_open_center_btn'));

        // 6) Tab 3 explicit 3-line Vietnamese help box under #st_sb_ios_thin_mode
        const thinHelp = env.doc.getElementById('st_sb_ios_thin_help');
        assert.ok(thinHelp, 'Tab 3 must render #st_sb_ios_thin_help 3-line help box');
        const helpRows = thinHelp.querySelectorAll('.st-cc-help-row');
        assert.equal(helpRows.length, 3);
        assert.match(thinHelp.textContent, /Tác dụng:/);
        assert.match(thinHelp.textContent, /Khi nào nên bật:/);
        assert.match(thinHelp.textContent, /Ảnh hưởng giao diện:/);

        // 7) Disabling LagLog clears REC badge; destroy() cleans up active picker
        lagEnabled = false;
        ui.refreshDrawerAllUi();
        assert.equal(advBadge?.hidden, true);
        env.doc.getElementById('st_sb_quick_picker_btn')?.click();
        assert.equal(ui.getDockPicker()?.isActive(), true);
        /** @type {any} */ (ui).destroy?.();
        assert.equal(env.doc.getElementById('st_sb_dock_picker_root'), null, 'destroy() must tear down active picker');
        assert.equal(env.getSaveSettingsCalls(), 0);
    });

    // 8) Static CSS checks for Wave 2 Bento, pure CSS tooltip, picker z-index 10070 & zero title clipping
    const fullCss = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    const section = extractV144Section(fullCss);
    assert.ok(section.includes('.st-cc-bento-grid'), 'style.css must style .st-cc-bento-grid');
    assert.ok(section.includes('.st-cc-bento-hero'), 'style.css must style .st-cc-bento-hero');
    assert.ok(section.includes('.st-sb-tip[data-tip]'), 'style.css must style .st-sb-tip[data-tip]');
    assert.match(section, /\.st-sb-tip\[data-tip\]::after\s*\{[^}]*visibility:\s*hidden/s, 'Idle tooltips must set visibility: hidden');
    assert.match(section, /\.st-sb-tip\[data-tip\]::after\s*\{[^}]*max-width:\s*min\(215px,\s*72vw\)/s, 'Tooltips must clamp max-width to min(215px, 72vw)');
    assert.match(section, /\.st-sb-tip--bottom\[data-tip\]::after\s*\{[^}]*top:\s*calc\(100%\s*\+\s*8px\)/s, 'Downward tooltip modifier must position below element');
    assert.match(section, /\.st-sb-tip\[data-tip\]:focus-within::after\s*\{[^}]*visibility:\s*visible/s, 'Keyboard focus-within must reveal label Bento tooltips');
    assert.match(section, /@media\s*\(\s*hover:\s*none\s*\)/, 'style.css must disable hover tooltips on touch devices');
    assert.match(section, /\.st-picker-root[^{]*\{[^}]*position:\s*fixed[^}]*z-index:\s*10070\b/s, '.st-picker-root must sit at z-index 10070');

    for (const bentoSel of ['.st-cc-card-title', '.st-cc-card-desc', '.st-cc-quick-title', '.st-cc-quick-sub', '.st-cc-bento-tile']) {
        const re = new RegExp(`\\${bentoSel}\\s*\\{([^}]*)\\}`, 'g');
        for (const m of section.matchAll(re)) {
            assert.equal(/text-overflow\s*:\s*ellipsis/i.test(m[1]), false, `${bentoSel} must NEVER clip text with ellipsis`);
            assert.equal(/white-space\s*:\s*nowrap/i.test(m[1]), false, `${bentoSel} must NEVER force nowrap clipping`);
        }
    }
});

// ---------------------------------------------------------------------------
// V15.5-W3: Tab 2 Visual Icon Previews + Tab 5 Lazy Browser Cache Manager & Bento CSS
// ---------------------------------------------------------------------------

test('V15.5-W3: Tab 2 renders visual icon previews without reparenting & Tab 5 lazily mounts Browser Cache Manager with Undo and clean teardown', async () => {
    const { createDrawerUi } = await import('../extensions/ST-SpeedBoost/drawer-ui.js');
    const { writeCachedDiagScore } = await import('../extensions/ST-SpeedBoost/browser-doctor.js');

    const env = createIntegrationEnv({ isMobileUa: false, hostname: '127.0.0.1' });
    await withIntegrationGlobals(env, async () => {
        // Seed localStorage with protected config, cached diag score, and grouped card keys
        env.localStorage.setItem('st_speedboost_prefs_v2', JSON.stringify({ contentVisibility: true }));
        env.localStorage.setItem('cardui_theme', 'midnight');
        env.localStorage.setItem('cardui_pos', '{"x":12,"y":24}');
        env.localStorage.setItem('cardui_font', 'serif');
        env.sessionStorage.setItem('session_card_state', 'open');
        writeCachedDiagScore({ score: 88, grade: 'ok' }, env.localStorage, Date.now());

        // Add 3 floating widgets covering <img>, inline <svg> with <defs>, and emoji glyph
        const imgWidget = env.addFloatingWidget({
            id: 'ext_img_fab',
            className: 'ext-img-btn',
            title: 'Image Widget',
            left: 20,
            top: 120,
        });
        const imgEl = env.doc.createElement('img');
        imgEl.setAttribute('src', 'https://example.invalid/widget-icon.png');
        imgEl._setMockRect({ width: 32, height: 32 });
        imgWidget.appendChild(imgEl);

        const svgWidget = env.addFloatingWidget({
            id: 'ext_svg_fab',
            className: 'ext-svg-btn',
            title: 'SVG Widget',
            left: 20,
            top: 180,
        });
        const svgEl = env.doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svgEl.setAttribute('viewBox', '0 0 24 24');
        svgEl.setAttribute('width', '24');
        svgEl.setAttribute('height', '24');
        svgEl._setMockRect({ width: 24, height: 24 });
        const defsEl = env.doc.createElementNS('http://www.w3.org/2000/svg', 'defs');
        const gradEl = env.doc.createElementNS('http://www.w3.org/2000/svg', 'linearGradient');
        gradEl.setAttribute('id', 'rimGrad');
        const stopEl = env.doc.createElementNS('http://www.w3.org/2000/svg', 'stop');
        stopEl.setAttribute('offset', '0%');
        stopEl.setAttribute('stop-color', '#38bdf8');
        gradEl.appendChild(stopEl);
        defsEl.appendChild(gradEl);
        const pathEl = env.doc.createElementNS('http://www.w3.org/2000/svg', 'path');
        pathEl.setAttribute('d', 'M4 4h16v16H4z');
        pathEl.setAttribute('fill', 'url(#rimGrad)');
        svgEl.appendChild(defsEl);
        svgEl.appendChild(pathEl);
        svgWidget.appendChild(svgEl);

        const emojiWidget = env.addFloatingWidget({
            id: 'ext_emoji_fab',
            className: 'ext-emoji-btn',
            title: 'Emoji Widget',
            text: '🐾',
            left: 20,
            top: 240,
        });
        emojiWidget._setMockComputed({
            position: 'fixed',
            display: 'block',
            visibility: 'visible',
            opacity: '1',
            'pointer-events': 'auto',
            'background-color': '#1e293b',
            color: '#f8fafc',
        });

        const ctx = makeDefaultDrawerHandle(env, { isMobileUa: false, toolVersion: '15.5.0' });
        const ui = createDrawerUi(ctx.handle);
        assert.equal(ui.mountNativeDrawer(), true);

        // 0 storage scans on boot, compact drawer open, Overview tab, or Dock tab
        const mountEl = env.doc.getElementById('st_sb_browser_cache_mount');
        assert.ok(mountEl, 'Tab 5 must include #st_sb_browser_cache_mount container');
        assert.equal(mountEl.children.length, 0, '#st_sb_browser_cache_mount must remain empty before Tab 5 opens');
        assert.equal(ui.getBrowserCacheManager?.(), null, 'Browser Cache Manager must not mount on boot');
        assert.deepEqual(env.getStorageScanCalls(), { local: 0, session: 0 }, '0 storage scans on boot');

        // Open compact drawer
        const toggleEl = env.doc.querySelector('#st_speedboost_drawer .inline-drawer-toggle');
        const iconEl = env.doc.querySelector('#st_speedboost_drawer .inline-drawer-icon');
        assert.ok(toggleEl && iconEl);
        iconEl.classList.add('up');
        toggleEl.click();
        await Promise.resolve();
        await Promise.resolve();
        assert.equal(mountEl.children.length, 0, 'Opening compact drawer must not mount Tab 5 cache manager');
        assert.deepEqual(env.getStorageScanCalls(), { local: 0, session: 0 }, '0 storage scans on compact drawer open');

        // Open Control Center (defaults to Overview)
        env.doc.getElementById('st_sb_open_center_btn').click();
        await Promise.resolve();
        assert.equal(mountEl.children.length, 0, 'Overview tab must not mount Tab 5 cache manager');
        assert.deepEqual(env.getStorageScanCalls(), { local: 0, session: 0 }, '0 storage scans on Overview tab');

        // Switch to Tab 2 (dock) -> renders visual previews for <img>, <svg>, and emoji without reparenting
        env.doc.getElementById('st_sb_cc_tab_dock').click();
        await Promise.resolve();
        assert.equal(mountEl.children.length, 0, 'Dock tab must not mount Tab 5 cache manager');
        assert.deepEqual(env.getStorageScanCalls(), { local: 0, session: 0 }, '0 storage scans on Dock tab');

        const widgetList = env.doc.getElementById('st_sb_dock_widget_list');
        assert.ok(widgetList, '#st_sb_dock_widget_list must exist');
        const thumbs = widgetList.querySelectorAll('.st-cc-exclude-thumb');
        assert.equal(thumbs.length, 3, 'All 3 floating widgets must render .st-cc-exclude-thumb previews');

        const thumbImg = widgetList.querySelector('.st-cc-exclude-thumb img');
        assert.ok(thumbImg, 'Image floating widget must render an <img> thumbnail');
        assert.equal(thumbImg.getAttribute('src'), 'https://example.invalid/widget-icon.png');

        const thumbSvg = widgetList.querySelector('.st-cc-exclude-thumb svg');
        assert.ok(thumbSvg, 'SVG floating widget must render a sanitized <svg> thumbnail');
        const thumbGrad = thumbSvg.querySelector('linearGradient');
        const thumbPath = thumbSvg.querySelector('path');
        assert.ok(thumbGrad && thumbPath, 'SVG thumbnail must preserve allowlisted gradient & path');
        assert.match(thumbGrad.getAttribute('id') || '', /^st_pv_\d+_rimGrad$/, 'SVG thumbnail gradient ID must be uniquely prefixed');
        assert.equal(thumbPath.getAttribute('fill'), `url(#${thumbGrad.getAttribute('id')})`);

        const hasEmojiThumb = thumbs.some((/** @type {any} */ t) => String(t.textContent || '').includes('🐾'));
        assert.equal(hasEmojiThumb, true, 'Emoji floating widget must render 🐾 thumbnail');

        assert.equal(imgWidget.parentNode, env.body, 'Image widget must never be reparented');
        assert.equal(svgWidget.parentNode, env.body, 'SVG widget must never be reparented');
        assert.equal(emojiWidget.parentNode, env.body, 'Emoji widget must never be reparented');

        // Switch to Tab 5 (ram) -> lazily mounts Browser Cache Manager and renders quota bar + grouped entries
        env.doc.getElementById('st_sb_cc_tab_ram').click();
        await new Promise((r) => setTimeout(r, 15));

        const mgr = ui.getBrowserCacheManager?.();
        assert.ok(mgr, 'Activating Tab 5 must mount Browser Cache Manager');
        assert.ok(mountEl.children.length > 0, '#st_sb_browser_cache_mount must render Browser Cache Manager UI');
        assert.ok(env.getStorageScanCalls().local > 0, 'Activating Tab 5 must scan localStorage');

        const quotaText = env.doc.getElementById('st_bc_quota_text');
        const quotaFill = env.doc.getElementById('st_bc_quota_fill');
        assert.ok(quotaText && quotaFill, 'Tab 5 must render quota text and quota bar');
        assert.match(quotaText.textContent || '', /localStorage:/);
        assert.ok(String(quotaFill.style.width || '').endsWith('%'), 'Quota fill bar must set percentage width');

        const cardGroup = mountEl.querySelector('[data-group-id="prefix:cardui"]');
        assert.ok(cardGroup, 'cardui_* keys must be grouped under prefix:cardui');
        assert.match(cardGroup.textContent || '', /3 khóa/);

        const protectedDelBtn = mountEl.querySelector('[data-delete-group="protected:st-lagfix"]');
        assert.ok(protectedDelBtn, 'Protected ST-LagFix group must render delete button');
        assert.equal(protectedDelBtn.disabled, true, 'Protected ST-LagFix group must stay locked by default');

        // Delete cardui group -> removes only cardui_* keys, leaves protected key intact, enables 1-click Undo
        const delCardGroupBtn = mountEl.querySelector('[data-delete-group="prefix:cardui"]');
        assert.ok(delCardGroupBtn);
        delCardGroupBtn.click();
        assert.equal(env.localStorage.getItem('cardui_theme'), null);
        assert.equal(env.localStorage.getItem('cardui_pos'), null);
        assert.equal(env.localStorage.getItem('cardui_font'), null);
        assert.ok(env.localStorage.getItem('st_speedboost_prefs_v2'), 'Protected key must stay intact');

        const undoBar = env.doc.getElementById('st_bc_undo_bar');
        const undoBtn = env.doc.getElementById('st_bc_undo_btn');
        assert.ok(undoBar && undoBtn);
        assert.equal(undoBar.hidden, false, 'Deleting group must show 1-click Undo bar');

        undoBtn.click();
        assert.equal(env.localStorage.getItem('cardui_theme'), 'midnight');
        assert.equal(env.localStorage.getItem('cardui_pos'), '{"x":12,"y":24}');
        assert.equal(env.localStorage.getItem('cardui_font'), 'serif');
        assert.equal(undoBar.hidden, true, 'Undo bar must hide after restoring all keys');

        // Clean safe ST-LagFix cache triggers onMutate -> refreshCachedHealthUi()
        assert.equal(env.doc.getElementById('st_sb_summary_health').textContent, '88/100');
        env.doc.getElementById('st_bc_clean_safe_btn').click();
        assert.equal(env.localStorage.getItem('st_sb_last_diag_score_v1'), null);
        assert.equal(env.doc.getElementById('st_sb_summary_health').textContent, 'Chưa đo', 'onMutate must refresh cached health badge');
        env.doc.getElementById('st_bc_undo_btn').click();
        assert.equal(env.doc.getElementById('st_sb_summary_health').textContent, '88/100', 'Undo must restore cached health badge via onMutate');

        // Re-activating Tab 5 refreshes live state without double-mounting
        const scansBeforeReopen = env.getStorageScanCalls().local;
        env.doc.getElementById('st_sb_cc_tab_overview').click();
        env.doc.getElementById('st_sb_cc_tab_ram').click();
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(ui.getBrowserCacheManager?.(), mgr, 'Re-activating Tab 5 must reuse existing mounted controller');
        assert.ok(env.getStorageScanCalls().local > scansBeforeReopen, 'Re-activating Tab 5 must refresh storage inventory');

        // Teardown cleans up Browser Cache Manager and leaves 0 save calls
        ui.destroy();
        assert.equal(ui.getBrowserCacheManager?.(), null, 'destroy() must tear down Browser Cache Manager');
        assert.equal(env.doc.getElementById('st_sb_center_backdrop'), null, 'destroy() must remove Control Center modal');
        assert.equal(env.getSaveSettingsCalls(), 0, '0 POST /api/settings/save calls allowed');
    });

    // Static CSS & protected cap checks for v15.5 Wave 3
    const fullCss = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    const section = extractV144Section(fullCss);

    for (const sel of [
        '.st-cc-exclude-thumb',
        '.st-bc-root',
        '.st-bc-header',
        '.st-bc-help-box',
        '.st-bc-quota-card',
        '.st-bc-quota-track',
        '.st-bc-quota-fill',
        '.st-bc-subtabs',
        '.st-bc-subtab.is-active',
        '.st-bc-toolbar',
        '.st-bc-search',
        '.st-bc-chips',
        '.st-bc-chip.is-active',
        '.st-bc-actions',
        '.st-bc-undo-bar',
        '.st-bc-status',
        '.st-bc-list',
        '.st-bc-group',
        '.st-bc-group-head',
        '.st-bc-group-body',
        '.st-bc-item',
        '.st-bc-preview',
        '.st-bc-btn',
        '.st-bc-badge',
        '.st-bc-notice',
        '.st-bc-empty',
    ]) {
        assert.ok(section.includes(sel), `v14.4 CSS section must define ${sel}`);
    }

    assert.equal(/backdrop-filter/i.test(section), false, 'style.css v14.4 section must have 0 backdrop-filter');
    assert.equal(/transition\s*:\s*all\b/i.test(section), false, 'style.css v14.4 section must have 0 transition: all');
    assert.equal(/html\s*\[style/i.test(section), false, 'style.css v14.4 section must have 0 html[style*=]');
    assert.equal(/:has\(/i.test(section), false, 'style.css v14.4 section must have 0 :has(');
    assert.equal(/\.menu_button\b/.test(section), false, 'style.css v14.4 section must have 0 .menu_button');

    for (const titleSel of ['.st-cc-card-title', '.st-cc-card-desc', '.st-bc-title', '.st-bc-subtitle']) {
        const re = new RegExp(`\\${titleSel}\\s*\\{([^}]*)\\}`, 'g');
        for (const m of section.matchAll(re)) {
            assert.equal(/text-overflow\s*:\s*ellipsis/i.test(m[1]), false, `${titleSel} must NEVER clip text with ellipsis`);
            assert.equal(/white-space\s*:\s*nowrap/i.test(m[1]), false, `${titleSel} must NEVER force nowrap clipping`);
        }
    }

    const mobileBlockMatch = section.match(/@media\s*\(\s*max-width:\s*768px\s*\)\s*\{([\s\S]*?)\n\}/);
    assert.ok(mobileBlockMatch, 'v14.4 CSS must keep @media (max-width: 768px) block');
    assert.ok(mobileBlockMatch[1].includes('.st-bc-btn'), 'Mobile @media block must size .st-bc-btn touch targets');
    assert.ok(mobileBlockMatch[1].includes('.st-bc-subtab'), 'Mobile @media block must size .st-bc-subtab touch targets');

    const indexLines = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    const patcherLines = fs.readFileSync(path.join(REPO_ROOT, 'modules/patcher.mjs'), 'utf8').split(/\r?\n/).length;
    assert.ok(indexLines < 650, `index.js must stay < 650 lines (got ${indexLines})`);
    assert.ok(patcherLines < 600, `patcher.mjs must stay < 600 lines (got ${patcherLines})`);
});

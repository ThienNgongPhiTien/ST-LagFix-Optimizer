// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ST_SPEEDBOOST_FILES } from '../modules/st-workspace.mjs';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));
const PREVIEW_MODULE_PATH = path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/widget-icon-preview.js');

function camelToKebab(prop) {
    return prop.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
}

function createMockStyle(initial = {}) {
    /** @type {Map<string, { value: string, priority: string }>} */
    const map = new Map();
    for (const [k, rawVal] of Object.entries(initial)) {
        const prop = camelToKebab(k);
        if (typeof rawVal === 'string' && rawVal !== '') {
            const m = rawVal.match(/^(.*?)\s*!\s*important\s*$/i);
            if (m) map.set(prop, { value: m[1].trim(), priority: 'important' });
            else map.set(prop, { value: rawVal.trim(), priority: '' });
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
                .map(([k, v]) => `${k}: ${v.value}${v.priority ? ` !${v.priority}` : ''};`)
                .join(' ');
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

function createMockNode(tagName, opts = {}) {
    const tag = String(tagName || 'div');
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
        : null;

    /** @type {any} */
    const el = {
        nodeType: 1,
        tagName: opts.preserveTagCase ? tag : tag.toUpperCase(),
        namespaceURI: opts.namespaceURI || 'http://www.w3.org/1999/xhtml',
        style,
        baseComputed: {
            position: 'static',
            display: 'block',
            visibility: 'visible',
            opacity: '1',
            pointerEvents: 'auto',
            ...opts.computed,
        },
        parentNode: null,
        parentElement: null,
        children: [],
        shadowRoot: null,
        hidden: Boolean(opts.hidden),
        isConnected: true,
        _textContent: opts.textContent ?? '',
        _innerHtmlCalls: 0,
        _innerHtmlVal: '',
        get innerHTML() { return el._innerHtmlVal; },
        set innerHTML(v) {
            el._innerHtmlCalls++;
            el._innerHtmlVal = String(v ?? '');
        },
        get id() { return attrs.get('id') || ''; },
        set id(v) {
            if (!v) attrs.delete('id');
            else attrs.set('id', String(v));
        },
        get className() { return [...classes].join(' '); },
        set className(v) {
            classes.clear();
            for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c);
        },
        classList: {
            add(...names) { for (const n of names) if (n) classes.add(n); },
            remove(...names) { for (const n of names) classes.delete(n); },
            contains(n) { return classes.has(n); },
            toggle(n, force) {
                const next = force === undefined ? !classes.has(n) : Boolean(force);
                if (next) classes.add(n); else classes.delete(n);
                return next;
            },
        },
        get attributes() {
            return [...attrs.entries()].map(([name, value]) => ({ name, value }));
        },
        get textContent() {
            if (el._textContent) return el._textContent;
            return el.children.map((c) => c.textContent || '').join('');
        },
        set textContent(v) {
            el._textContent = String(v ?? '');
            el.children = [];
        },
        getAttribute(name) {
            if (name === 'class') return el.className || null;
            return attrs.has(name) ? attrs.get(name) ?? null : null;
        },
        setAttribute(name, val) {
            if (name === 'class') {
                el.className = String(val);
                return;
            }
            attrs.set(name, String(val));
        },
        removeAttribute(name) {
            if (name === 'class') classes.clear();
            else attrs.delete(name);
        },
        hasAttribute(name) {
            if (name === 'class') return classes.size > 0;
            return attrs.has(name);
        },
        appendChild(child) {
            if (!child) return child;
            if (child.parentNode && Array.isArray(child.parentNode.children)) {
                const idx = child.parentNode.children.indexOf(child);
                if (idx >= 0) child.parentNode.children.splice(idx, 1);
            }
            child.parentNode = el;
            child.parentElement = el;
            el.children.push(child);
            return child;
        },
        removeChild(child) {
            const idx = el.children.indexOf(child);
            if (idx >= 0) el.children.splice(idx, 1);
            if (child) {
                child.parentNode = null;
                child.parentElement = null;
            }
            return child;
        },
        contains(other) {
            if (other === el) return true;
            for (const c of el.children) {
                if (c === other || c.contains?.(other)) return true;
            }
            return false;
        },
        addEventListener() {},
        removeEventListener() {},
        matches(sel) {
            const s = String(sel || '').trim();
            if (s.startsWith('#')) return el.id === s.slice(1);
            if (s.startsWith('.')) return classes.has(s.slice(1));
            return false;
        },
        querySelector(sel) {
            for (const c of el.children) {
                if (c.matches?.(sel) || c.tagName.toLowerCase() === sel.toLowerCase()) return c;
                const found = c.querySelector?.(sel);
                if (found) return found;
            }
            return null;
        },
        getBoundingClientRect() {
            if (rect) return { ...rect };
            return { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };
        },
        _setRect(next) {
            rect = {
                left: next.left ?? 0,
                top: next.top ?? 0,
                width: next.width ?? 0,
                height: next.height ?? 0,
                right: (next.left ?? 0) + (next.width ?? 0),
                bottom: (next.top ?? 0) + (next.height ?? 0),
            };
        },
    };

    if (opts.noGetBoundingClientRect) {
        delete el.getBoundingClientRect;
    }
    if (opts.extraProps) {
        Object.assign(el, opts.extraProps);
    }
    if (Array.isArray(opts.children)) {
        for (const c of opts.children) el.appendChild(c);
    }
    return el;
}

function mockGetCS(el) {
    const base = el?.baseComputed || {};
    const merged = { ...base };
    for (const prop of [
        'position', 'display', 'visibility', 'opacity', 'pointer-events',
        'background-color', 'background-image', 'background', 'color', 'border-radius',
        'width', 'height', 'transform', 'filter', 'perspective', 'backdrop-filter', 'contain', 'will-change',
    ]) {
        const inline = el?.style?.getPropertyValue?.(prop);
        if (inline) {
            const camel = prop.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
            merged[camel] = inline;
            merged[prop] = inline;
        }
    }
    return {
        ...merged,
        getPropertyValue(prop) {
            const camel = prop.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
            return merged[prop] ?? merged[camel] ?? '';
        },
    };
}

function createMockDoc() {
    const body = createMockNode('body');
    const doc = {
        body,
        createElement(tag) {
            return createMockNode(tag);
        },
        createElementNS(ns, tag) {
            return createMockNode(tag, { namespaceURI: ns, preserveTagCase: true });
        },
        getElementById(id) {
            const walk = (n) => {
                if (n.id === id) return n;
                for (const c of n.children || []) {
                    const hit = walk(c);
                    if (hit) return hit;
                }
                return null;
            };
            return walk(body);
        },
        addEventListener() {},
        removeEventListener() {},
    };
    return doc;
}

function collectSvgNodes(ast, out = []) {
    if (!ast) return out;
    out.push(ast);
    for (const c of ast.children || []) collectSvgNodes(c, out);
    return out;
}

// ---------------------------------------------------------------------------
// 1. Static hygiene & ST_SPEEDBOOST_FILES registration
// ---------------------------------------------------------------------------
test('V15.5-1.1: ST_SPEEDBOOST_FILES registers widget-icon-preview.js and static hygiene holds', () => {
    assert.equal(
        ST_SPEEDBOOST_FILES.includes('widget-icon-preview.js'),
        true,
        'ST_SPEEDBOOST_FILES must include widget-icon-preview.js',
    );
    const src = fs.readFileSync(PREVIEW_MODULE_PATH, 'utf8');
    assert.match(src, /^\/\/ @ts-check\r?\n/);
    assert.ok(
        src.includes('/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */'),
        'Missing PolyForm Strict License 1.0.0 header',
    );
    assert.equal(/from\s+['"][^'"]*modules\//.test(src), false, 'Must never import from modules/');
    assert.equal(/shared-constants/.test(src), false, 'Must never import shared-constants');
    assert.equal(/\beval\s*\(|new\s+Function\b/.test(src), false, 'Must never use eval or new Function');
    assert.equal(/\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b/.test(src), false, 'Must never use innerHTML/outerHTML/insertAdjacentHTML');
    assert.equal(/__ST_[A-Z0-9_]+__/.test(src), false, 'Must never touch __ST_*__ globals');
    assert.equal(/document\.documentElement\.style/.test(src), false, 'Must never write document.documentElement.style');
    assert.equal(/\/api\/settings\/save/.test(src), false, 'Must never call /api/settings/save');
    assert.equal(/document\.cookie/.test(src), false, 'Must never touch document.cookie');
});

// ---------------------------------------------------------------------------
// 2. Archetype 1: <img> extraction, URL validation, XSS blocking & imgPending
// ---------------------------------------------------------------------------
test('V15.5-1.2: <img> extraction validates safe URLs, blocks dangerous schemes, and tracks imgPending', async () => {
    const { extractWidgetIconPreview } = await import('../extensions/ST-SpeedBoost/widget-icon-preview.js');

    // Valid relative path & currentSrc precedence + imgPending=false
    const imgValid = createMockNode('img', {
        attrs: { src: '/fallback.png' },
        extraProps: { currentSrc: '/scripts/extensions/sample/icon.webp', complete: true },
    });
    const hostValid = createMockNode('div', {
        computed: { backgroundColor: 'rgb(20, 30, 45)', borderRadius: '50%' },
        children: [imgValid],
    });
    const pvValid = extractWidgetIconPreview(hostValid, { getComputedStyleFn: mockGetCS, label: 'Sample' });
    assert.equal(pvValid.kind, 'img');
    assert.equal(pvValid.src, '/scripts/extensions/sample/icon.webp');
    assert.equal(Boolean(pvValid.imgPending), false);
    assert.equal(pvValid.bgColor, 'rgb(20, 30, 45)');
    assert.equal(pvValid.borderRadius, '50%');

    // Pending image sets imgPending: true
    const imgPending = createMockNode('img', {
        attrs: { src: 'https://cdn.example.invalid/avatar.png' },
        extraProps: { currentSrc: '', complete: false },
    });
    const pvPending = extractWidgetIconPreview(
        createMockNode('button', { children: [imgPending] }),
        { getComputedStyleFn: mockGetCS, label: 'Pending' },
    );
    assert.equal(pvPending.kind, 'img');
    assert.equal(pvPending.src, 'https://cdn.example.invalid/avatar.png');
    assert.equal(pvPending.imgPending, true);

    // Safe raster data URL & blob URL accepted
    for (const safeUrl of [
        'data:image/png;base64,iVBORw0KGgo=',
        'data:image/jpeg;base64,/9j/4AAQ=',
        'data:image/webp;base64,UklGRg==',
        'data:image/gif;base64,R0lGODlh',
        'data:image/avif;base64,AAAA',
        'data:image/bmp;base64,Qk0=',
        'data:image/ico;base64,AAAB',
        'blob:http://127.0.0.1:8000/abc-123',
        './assets/btn.png',
    ]) {
        const img = createMockNode('img', { attrs: { src: safeUrl }, extraProps: { complete: true } });
        const pv = extractWidgetIconPreview(img, { getComputedStyleFn: mockGetCS, label: 'Safe' });
        assert.equal(pv.kind, 'img', `Expected safe URL to be accepted: ${safeUrl}`);
        assert.equal(pv.src, safeUrl);
    }

    // Dangerous schemes & SVG data URLs strictly blocked
    for (const badUrl of [
        'javascript:alert(1)',
        '  JaVaScRiPt:alert(1)',
        'java\tscript:alert(1)',
        'vbscript:msgbox(1)',
        'data:text/html,<script>alert(1)</script>',
        'data:text/html;base64,PHNjcmlwdD4=',
        'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+',
        'data:image/svg+xml,<svg onload=alert(1)>',
    ]) {
        const img = createMockNode('img', { attrs: { src: badUrl }, extraProps: { complete: true } });
        const pv = extractWidgetIconPreview(img, { getComputedStyleFn: mockGetCS, label: 'Blocked' });
        assert.notEqual(pv.kind, 'img', `Dangerous URL must be rejected: ${badUrl}`);
        assert.equal(pv.src, undefined);
    }
});

// ---------------------------------------------------------------------------
// 3. Archetype 2: Inline <svg> allowlist, XSS stripping, two-pass <defs> ID prefixing, viewBox & 0x0 skip
// ---------------------------------------------------------------------------
test('V15.5-1.3: Inline <svg> strips XSS, prefixes <defs> IDs uniquely across calls, captures color & viewBox, skips 0x0', async () => {
    const { extractWidgetIconPreview } = await import('../extensions/ST-SpeedBoost/widget-icon-preview.js');

    function buildComplexSvgWidget() {
        const stop1 = createMockNode('stop', { attrs: { offset: '0%', 'stop-color': '#38bdf8' } });
        const stop2 = createMockNode('stop', { attrs: { offset: '100%', 'stop-color': '#10b981' } });
        const grad = createMockNode('linearGradient', {
            preserveTagCase: true,
            attrs: { id: 'rim', x1: '0', y1: '0', x2: '1', y2: '1' },
            children: [stop1, stop2],
        });
        const clipRect = createMockNode('rect', { attrs: { x: '0', y: '0', width: '24', height: '24', rx: '4' } });
        const clip = createMockNode('clipPath', {
            preserveTagCase: true,
            attrs: { id: 'clipBox' },
            children: [clipRect],
        });
        const defs = createMockNode('defs', { children: [grad, clip] });

        const pathNode = createMockNode('path', {
            attrs: {
                id: 'glyphShape',
                d: 'M4 12h16',
                fill: 'url(#rim)',
                'clip-path': 'url(#clipBox)',
                stroke: 'currentColor',
                onclick: 'alert(1)',
                style: 'background:url(javascript:alert(1))',
            },
        });
        const externalPaintPath = createMockNode('circle', {
            attrs: {
                cx: '12',
                cy: '12',
                r: '4',
                fill: 'url(https://evil.invalid/x.svg#p)',
                mask: 'url(#missingMask)',
            },
        });
        const goodUse = createMockNode('use', { attrs: { href: '#glyphShape' } });
        const badUseUnmapped = createMockNode('use', { attrs: { href: '#doesNotExist' } });
        const badUseExternal = createMockNode('use', { attrs: { 'xlink:href': 'https://evil.invalid/s.svg#x' } });

        // Disallowed / XSS tags that MUST be completely stripped
        const scriptTag = createMockNode('script', { textContent: 'alert(1)' });
        const foreignObj = createMockNode('foreignObject', {
            children: [createMockNode('div', { textContent: 'evil' })],
        });
        const iframeTag = createMockNode('iframe', { attrs: { src: 'https://evil.invalid' } });
        const styleTag = createMockNode('style', { textContent: 'body { display: none }' });
        const animateTag = createMockNode('animate', { attrs: { attributeName: 'x', to: '10' } });
        const setTag = createMockNode('set', { attrs: { attributeName: 'href', to: 'javascript:alert(1)' } });
        const linkTag = createMockNode('a', {
            attrs: { href: 'javascript:alert(1)' },
            children: [createMockNode('rect', { attrs: { width: '10', height: '10' } })],
        });

        const svg = createMockNode('svg', {
            rect: { width: 24, height: 24 },
            computed: { color: 'rgb(56, 189, 248)' },
            attrs: {
                width: '24',
                height: '24',
                onload: 'alert(1)',
                style: 'width:24px',
            },
            children: [
                defs,
                pathNode,
                externalPaintPath,
                goodUse,
                badUseUnmapped,
                badUseExternal,
                scriptTag,
                foreignObj,
                iframeTag,
                styleTag,
                animateTag,
                setTag,
                linkTag,
            ],
        });
        return createMockNode('button', { children: [svg] });
    }

    const pv1 = extractWidgetIconPreview(buildComplexSvgWidget(), { getComputedStyleFn: mockGetCS, label: 'Svg1' });
    const pv2 = extractWidgetIconPreview(buildComplexSvgWidget(), { getComputedStyleFn: mockGetCS, label: 'Svg2' });

    assert.equal(pv1.kind, 'svg');
    assert.ok(pv1.svgTree);
    assert.equal(pv1.color, 'rgb(56, 189, 248)', 'Resolved color must be captured for currentColor SVGs');
    assert.equal(pv1.svgTree.attrs.viewBox, '0 0 24 24', 'Missing viewBox must synthesize from numeric width/height');

    const nodes1 = collectSvgNodes(pv1.svgTree);
    const tags1 = new Set(nodes1.map((n) => n.tag));
    for (const forbidden of ['script', 'foreignObject', 'iframe', 'style', 'animate', 'set', 'a']) {
        assert.equal(tags1.has(forbidden), false, `Forbidden tag <${forbidden}> must be stripped`);
    }
    assert.equal(tags1.has('linearGradient'), true, 'Canonical camelCase linearGradient tag must be preserved');
    assert.equal(tags1.has('clipPath'), true, 'Canonical camelCase clipPath tag must be preserved');

    // No on* or style attributes anywhere
    for (const n of nodes1) {
        for (const attrName of Object.keys(n.attrs)) {
            assert.equal(/^on/i.test(attrName), false, `Event handler ${attrName} must be stripped`);
            assert.notEqual(attrName.toLowerCase(), 'style', 'style attribute must be stripped');
        }
    }

    // Check <defs> ID prefixing & reference rewriting
    const grad1 = nodes1.find((n) => n.tag === 'linearGradient');
    const clip1 = nodes1.find((n) => n.tag === 'clipPath');
    const path1 = nodes1.find((n) => n.tag === 'path');
    const circle1 = nodes1.find((n) => n.tag === 'circle');
    const uses1 = nodes1.filter((n) => n.tag === 'use');

    assert.ok(grad1 && /^st_pv_\d+_rim$/.test(grad1.attrs.id), `Expected prefixed gradient id, got ${grad1?.attrs.id}`);
    assert.ok(clip1 && /^st_pv_\d+_clipBox$/.test(clip1.attrs.id), `Expected prefixed clipPath id, got ${clip1?.attrs.id}`);
    assert.equal(path1?.attrs.fill, `url(#${grad1.attrs.id})`, 'fill url(#rim) must be rewritten to prefixed ID');
    assert.equal(path1?.attrs['clip-path'], `url(#${clip1.attrs.id})`, 'clip-path url(#clipBox) must be rewritten');
    assert.equal(circle1?.attrs.fill, undefined, 'External url(...) fill must be dropped');
    assert.equal(circle1?.attrs.mask, undefined, 'Unmapped url(#missingMask) must be dropped');
    assert.equal(uses1.length, 1, 'Only mapped local <use> must remain; unmapped and external <use> must be dropped');
    assert.equal(uses1[0].attrs.href, `#${path1?.attrs.id}`, '<use> href must point to prefixed local ID');

    // Second extraction must get strictly distinct IDs (zero collision)
    const nodes2 = collectSvgNodes(pv2.svgTree);
    const grad2 = nodes2.find((n) => n.tag === 'linearGradient');
    assert.ok(grad2 && grad2.attrs.id !== grad1.attrs.id, 'Repeated extractions must generate unique st_pv_* prefixes');

    // 0x0 SVG sprite sheet must be skipped
    const zeroSvg = createMockNode('svg', {
        rect: { width: 0, height: 0 },
        attrs: { width: '0', height: '0' },
        children: [createMockNode('path', { attrs: { d: 'M0 0h10' } })],
    });
    const hostWithZeroSvg = createMockNode('div', {
        children: [zeroSvg],
        textContent: '⚙',
    });
    const pvZero = extractWidgetIconPreview(hostWithZeroSvg, { getComputedStyleFn: mockGetCS, label: 'ZeroSvg' });
    assert.equal(pvZero.kind, 'glyph');
    assert.equal(pvZero.glyph, '⚙');
});

// ---------------------------------------------------------------------------
// 4. Archetype 3: FontAwesome allowlist
// ---------------------------------------------------------------------------
test('V15.5-1.4: FontAwesome allowlist keeps prefix + glyph classes and strips animation/size/unknown classes', async () => {
    const { extractWidgetIconPreview } = await import('../extensions/ST-SpeedBoost/widget-icon-preview.js');

    const faIcon = createMockNode('i', {
        className: 'fa-solid fa-gear fa-spin fa-2x fa-fw custom-evil-cls',
        computed: { color: '#f59e0b' },
    });
    const pv = extractWidgetIconPreview(
        createMockNode('button', { children: [faIcon] }),
        { getComputedStyleFn: mockGetCS, label: 'Settings' },
    );
    assert.equal(pv.kind, 'fa');
    assert.equal(pv.faClass, 'fa-solid fa-gear');
    assert.equal(pv.color, '#f59e0b');

    const faSpan = createMockNode('span', {
        className: 'fas fa-heart fa-beat fa-lg fa-bounce fa-pulse fa-fade fa-flip fa-shake',
    });
    const pvSpan = extractWidgetIconPreview(faSpan, { getComputedStyleFn: mockGetCS, label: 'Heart' });
    assert.equal(pvSpan.kind, 'fa');
    assert.equal(pvSpan.faClass, 'fas fa-heart');

    // Prefix-only without glyph class must NOT classify as 'fa'
    const prefixOnly = createMockNode('i', { className: 'fa-solid fa-spin fa-2xs' });
    const pvPrefixOnly = extractWidgetIconPreview(prefixOnly, { getComputedStyleFn: mockGetCS, label: 'NoGlyph' });
    assert.notEqual(pvPrefixOnly.kind, 'fa');
});

// ---------------------------------------------------------------------------
// 5. Archetype 4: <canvas> extraction, 32x32 downsampling & tainted canvas resilience
// ---------------------------------------------------------------------------
test('V15.5-1.5: <canvas> captures small dataURL, downsamples >64px via 32x32 scratch canvas, and survives tainted canvas', async () => {
    const { extractWidgetIconPreview } = await import('../extensions/ST-SpeedBoost/widget-icon-preview.js');

    // Small canvas (<= 64px) calls direct toDataURL
    const smallCanvas = createMockNode('canvas', {
        extraProps: {
            width: 48,
            height: 48,
            toDataURL: () => 'data:image/png;base64,U01BTEw=',
        },
    });
    const pvSmall = extractWidgetIconPreview(smallCanvas, { getComputedStyleFn: mockGetCS, label: 'CanvasSmall' });
    assert.equal(pvSmall.kind, 'img');
    assert.equal(pvSmall.src, 'data:image/png;base64,U01BTEw=');

    // Large canvas (> 64px) downsamples onto 32x32 scratch canvas
    let drawnSize = null;
    const mockDoc = {
        createElement(tag) {
            assert.equal(tag, 'canvas');
            const scratch = {
                width: 0,
                height: 0,
                getContext(kind) {
                    if (kind !== '2d') return null;
                    return {
                        drawImage(_src, _x, _y, w, h) {
                            drawnSize = [w, h];
                        },
                    };
                },
                toDataURL() {
                    return 'data:image/png;base64,RE9XTlNBTVBMRUQ=';
                },
            };
            return scratch;
        },
    };
    const bigCanvas = createMockNode('canvas', {
        extraProps: {
            width: 256,
            height: 256,
            toDataURL: () => 'data:image/png;base64,U0hPVUxETk9UVVNF',
        },
    });
    const pvBig = extractWidgetIconPreview(bigCanvas, { doc: mockDoc, getComputedStyleFn: mockGetCS, label: 'CanvasBig' });
    assert.equal(pvBig.kind, 'img');
    assert.deepEqual(drawnSize, [32, 32]);
    assert.equal(pvBig.src, 'data:image/png;base64,RE9XTlNBTVBMRUQ=');

    // Tainted canvas throwing SecurityError falls back safely without throwing
    const taintedCanvas = createMockNode('canvas', {
        extraProps: {
            width: 48,
            height: 48,
            toDataURL() {
                throw new Error('SecurityError: Tainted canvases may not be exported.');
            },
        },
    });
    const pvTainted = extractWidgetIconPreview(taintedCanvas, { getComputedStyleFn: mockGetCS, label: 'CanvasTainted' });
    assert.equal(pvTainted.kind, 'fallback');
    assert.equal(pvTainted.glyph, 'C');
});

// ---------------------------------------------------------------------------
// 6. Archetypes 5 & 6: CSS bgImage, unsafe CSS rejection, emoji/surrogate pair, Shadow DOM, hidden skip & BFS cap
// ---------------------------------------------------------------------------
test('V15.5-1.6: CSS surface sanitization, gradient+glyph pill, emoji/surrogate pair, Shadow DOM & hidden/BFS guards', async () => {
    const { extractWidgetIconPreview } = await import('../extensions/ST-SpeedBoost/widget-icon-preview.js');

    // Gradient edge-bar with short glyph
    const gradBar = createMockNode('div', {
        computed: {
            backgroundImage: 'linear-gradient(135deg, #38bdf8, #10b981)',
            borderRadius: '10px',
            color: '#ffffff',
            backgroundColor: 'rgba(0, 0, 0, 0)',
        },
        textContent: 'AI',
    });
    const pvGrad = extractWidgetIconPreview(gradBar, { getComputedStyleFn: mockGetCS, label: 'AI Bar' });
    assert.equal(pvGrad.kind, 'bg');
    assert.equal(pvGrad.bgImage, 'linear-gradient(135deg, #38bdf8, #10b981)');
    assert.equal(pvGrad.glyph, 'AI');
    assert.equal(pvGrad.bgColor, undefined, 'Transparent rgba(0, 0, 0, 0) must be omitted');
    assert.equal(pvGrad.borderRadius, '10px');
    assert.equal(pvGrad.color, '#ffffff');

    // Unsafe CSS surface properties must be rejected
    const evilSurface = createMockNode('div', {
        computed: {
            backgroundImage: 'url("javascript:alert(1)")',
            backgroundColor: 'red; position: fixed',
            color: 'expression(alert(1))',
            borderRadius: '8px; } body { display: none',
        },
    });
    const pvEvil = extractWidgetIconPreview(evilSurface, { getComputedStyleFn: mockGetCS, label: 'Evil' });
    assert.equal(pvEvil.kind, 'fallback');
    assert.equal(pvEvil.bgImage, undefined);
    assert.equal(pvEvil.bgColor, undefined);
    assert.equal(pvEvil.color, undefined);
    assert.equal(pvEvil.borderRadius, undefined);
    assert.equal(pvEvil.glyph, 'E');

    // Surrogate-pair emoji + colored circle
    const emojiBtn = createMockNode('button', {
        computed: { backgroundColor: '#ec4899', borderRadius: '50%', color: '#ffffff' },
        textContent: '🐾',
    });
    const pvEmoji = extractWidgetIconPreview(emojiBtn, { getComputedStyleFn: mockGetCS, label: 'Pet' });
    assert.equal(pvEmoji.kind, 'glyph');
    assert.equal(pvEmoji.glyph, '🐾');
    assert.equal(pvEmoji.bgColor, '#ec4899');
    assert.equal(pvEmoji.borderRadius, '50%');

    // Open Shadow DOM icon discovery
    const shadowHost = createMockNode('div', { id: 'shadow-widget' });
    const shadowImg = createMockNode('img', {
        attrs: { src: '/extensions/shadow/icon.png' },
        extraProps: { complete: true },
    });
    shadowHost.shadowRoot = { children: [shadowImg] };
    const pvShadow = extractWidgetIconPreview(shadowHost, { getComputedStyleFn: mockGetCS, label: 'Shadow' });
    assert.equal(pvShadow.kind, 'img');
    assert.equal(pvShadow.src, '/extensions/shadow/icon.png');

    // Hidden / display:none / <script> / <style> descendants are skipped
    const hiddenImg = createMockNode('img', {
        hidden: true,
        attrs: { src: '/hidden.png' },
        extraProps: { complete: true },
    });
    const noneImg = createMockNode('img', {
        computed: { display: 'none' },
        attrs: { src: '/none.png' },
        extraProps: { complete: true },
    });
    const scriptNode = createMockNode('script', { textContent: '💗' });
    const visibleImg = createMockNode('img', {
        attrs: { src: '/visible.png' },
        extraProps: { complete: true },
    });
    const hostWithHidden = createMockNode('div', {
        children: [hiddenImg, noneImg, scriptNode, visibleImg],
    });
    const pvVis = extractWidgetIconPreview(hostWithHidden, { getComputedStyleFn: mockGetCS, label: 'Vis' });
    assert.equal(pvVis.kind, 'img');
    assert.equal(pvVis.src, '/visible.png');

    // BFS 32-node cap: node #40 beyond 32 siblings is not visited
    const manyKids = [];
    for (let i = 0; i < 40; i++) {
        manyKids.push(createMockNode('span'));
    }
    manyKids.push(createMockNode('img', { attrs: { src: '/beyond-cap.png' }, extraProps: { complete: true } }));
    const bigHost = createMockNode('div', { children: manyKids });
    const pvCap = extractWidgetIconPreview(bigHost, { getComputedStyleFn: mockGetCS, label: 'CapTest' });
    assert.equal(pvCap.kind, 'fallback');
    assert.equal(pvCap.glyph, 'C');
});

// ---------------------------------------------------------------------------
// 7. buildWidgetPreviewEl: XSS-safe DOM construction & minimal mock DOM safety
// ---------------------------------------------------------------------------
test('V15.5-1.7: buildWidgetPreviewEl renders all archetypes with zero innerHTML and survives minimal mock DOMs', async () => {
    const { extractWidgetIconPreview, buildWidgetPreviewEl } = await import('../extensions/ST-SpeedBoost/widget-icon-preview.js');
    const doc = createMockDoc();

    // 1) img
    const imgThumb = buildWidgetPreviewEl(doc, {
        kind: 'img',
        src: '/icons/app.png',
        bgColor: '#1e293b',
        borderRadius: '50%',
    }, 'App');
    assert.ok(imgThumb);
    assert.equal(imgThumb.className, 'st-cc-exclude-thumb');
    assert.equal(imgThumb.getAttribute('aria-hidden'), 'true');
    assert.equal(imgThumb.style.getPropertyValue('background-color'), '#1e293b');
    assert.equal(imgThumb.style.getPropertyValue('border-radius'), '50%');
    assert.equal(imgThumb.children.length, 1);
    const imgChild = imgThumb.children[0];
    assert.equal(imgChild.tagName, 'IMG');
    assert.equal(imgChild.getAttribute('src'), '/icons/app.png');
    assert.equal(imgChild.getAttribute('alt'), '');
    assert.equal(imgChild.getAttribute('decoding'), 'async');
    assert.equal(imgChild.draggable, false);
    assert.equal(imgThumb._innerHtmlCalls, 0);

    // 2) svg via createElementNS (zero innerHTML)
    const svgSrc = createMockNode('svg', {
        rect: { width: 24, height: 24 },
        attrs: { viewBox: '0 0 24 24' },
        computed: { color: '#38bdf8' },
        children: [
            createMockNode('defs', {
                children: [
                    createMockNode('linearGradient', {
                        preserveTagCase: true,
                        attrs: { id: 'g1' },
                        children: [createMockNode('stop', { attrs: { offset: '0%', 'stop-color': '#fff' } })],
                    }),
                ],
            }),
            createMockNode('path', { attrs: { d: 'M0 0h24', fill: 'url(#g1)' } }),
        ],
    });
    const svgPv = extractWidgetIconPreview(svgSrc, { getComputedStyleFn: mockGetCS, label: 'Svg' });
    const svgThumb = buildWidgetPreviewEl(doc, svgPv, 'Svg');
    assert.ok(svgThumb);
    assert.equal(svgThumb.children.length, 1);
    const builtSvg = svgThumb.children[0];
    assert.equal(builtSvg.namespaceURI, 'http://www.w3.org/2000/svg');
    assert.equal(builtSvg.tagName, 'svg');
    assert.equal(builtSvg.getAttribute('viewBox'), '0 0 24 24');
    assert.equal(builtSvg.children[0].children[0].tagName, 'linearGradient');
    assert.equal(svgThumb._innerHtmlCalls, 0);

    // 3) FontAwesome
    const faThumb = buildWidgetPreviewEl(doc, { kind: 'fa', faClass: 'fa-solid fa-star', color: '#facc15' }, 'Star');
    assert.ok(faThumb);
    assert.equal(faThumb.children[0].tagName, 'I');
    assert.equal(faThumb.children[0].className, 'fa-solid fa-star');
    assert.equal(faThumb.style.getPropertyValue('color'), '#facc15');

    // 4) bg + glyph
    const bgThumb = buildWidgetPreviewEl(doc, {
        kind: 'bg',
        bgImage: 'linear-gradient(90deg, #38bdf8, #818cf8)',
        glyph: '⚡',
    }, 'Fast');
    assert.ok(bgThumb);
    assert.equal(bgThumb.style.getPropertyValue('background-image'), 'linear-gradient(90deg, #38bdf8, #818cf8)');
    assert.equal(bgThumb.textContent, '⚡');

    // 5) Defense-in-depth against forged untrusted preview objects
    const forgedImg = buildWidgetPreviewEl(doc, { kind: 'img', src: 'javascript:alert(1)' }, 'SafeLabel');
    assert.ok(forgedImg);
    assert.equal(forgedImg.children.length, 0, 'Forged javascript: src must fall back to safe monogram');
    assert.equal(forgedImg.textContent, 'S');

    const forgedSvg = buildWidgetPreviewEl(doc, {
        kind: 'svg',
        svgTree: {
            tag: 'svg',
            attrs: { viewBox: '0 0 24 24', onload: 'alert(1)' },
            children: [{ tag: 'script', attrs: {}, children: [], text: 'alert(1)' }],
        },
    }, 'SafeSvg');
    assert.ok(forgedSvg);
    const builtForgedSvg = forgedSvg.children[0];
    assert.equal(builtForgedSvg.getAttribute('onload'), null);
    assert.equal(builtForgedSvg.children.length, 0);

    // 6) Minimal mock DOM without createElementNS, style.setProperty, or classList
    const minimalDoc = {
        createElement(tag) {
            return {
                tagName: tag.toUpperCase(),
                className: '',
                style: {},
                children: [],
                textContent: '',
                appendChild(c) { this.children.push(c); return c; },
            };
        },
    };
    assert.doesNotThrow(() => {
        const t1 = buildWidgetPreviewEl(minimalDoc, svgPv, 'Mini');
        assert.ok(t1 && t1.children.length === 1);
        assert.equal(t1.style.color, '#38bdf8');
        const t2 = buildWidgetPreviewEl(minimalDoc, null, 'Fallback');
        assert.ok(t2 && t2.textContent === 'F');
    });
});

// ---------------------------------------------------------------------------
// 8. floating-dock.js integration: Phase-1 read/write ordering, WeakMap cache, imgPending refresh & zero reparenting
// ---------------------------------------------------------------------------
test('V15.5-1.8: floating-dock Phase-1 WeakMap cache preserves read/write ordering, refreshes imgPending, and never reparents', async () => {
    const { createFloatingDockController } = await import('../extensions/ST-SpeedBoost/floating-dock.js');

    const doc = createMockDoc();
    const ops = [];
    let innerReads = 0;

    const imgEl = createMockNode('img', {
        attrs: { src: '/icons/pet-loading.png' },
        extraProps: { currentSrc: '', complete: false },
    });
    const widgetA = createMockNode('div', {
        id: 'ext-preview-a',
        rect: { left: 20, top: 100, width: 48, height: 48 },
        computed: { position: 'fixed', display: 'flex', backgroundColor: '#1e293b', borderRadius: '50%' },
        children: [imgEl],
    });

    const faEl = createMockNode('i', {
        className: 'fa-solid fa-wand-magic-sparkles fa-spin',
        computed: { color: '#38bdf8' },
    });
    const widgetB = createMockNode('button', {
        id: 'ext-preview-b',
        rect: { left: 20, top: 180, width: 48, height: 48 },
        computed: { position: 'fixed', display: 'flex', backgroundColor: '#0f172a', borderRadius: '12px' },
        children: [faEl],
    });

    doc.body.appendChild(widgetA);
    doc.body.appendChild(widgetB);

    const origSetA = widgetA.style.setProperty.bind(widgetA.style);
    widgetA.style.setProperty = (...args) => {
        ops.push('write');
        return origSetA(...args);
    };
    const origSetB = widgetB.style.setProperty.bind(widgetB.style);
    widgetB.style.setProperty = (...args) => {
        ops.push('write');
        return origSetB(...args);
    };

    const win = {
        innerWidth: 1280,
        innerHeight: 800,
        location: { hostname: '127.0.0.1' },
        navigator: { userAgent: 'Mozilla/5.0' },
        getComputedStyle(el) {
            if (el === widgetA || el === widgetB) ops.push('read');
            if (el === faEl) innerReads++;
            return mockGetCS(el);
        },
        addEventListener() {},
        removeEventListener() {},
    };
    const storageMap = new Map();
    const storage = {
        getItem: (k) => storageMap.get(k) ?? null,
        setItem: (k, v) => storageMap.set(k, String(v)),
        removeItem: (k) => storageMap.delete(k),
    };

    const ctrl = createFloatingDockController({ win, doc, storage, isMobile: false });
    ops.length = 0;
    ctrl.setEnabled(true);

    const firstWriteIdx = ops.indexOf('write');
    const lastReadIdx = ops.lastIndexOf('read');
    assert.ok(
        firstWriteIdx > 0 && lastReadIdx < firstWriteIdx,
        `Expected all Phase 1 reads before Phase 2 writes, got: ${ops.join(',')}`,
    );

    const st1 = ctrl.getState();
    const wA1 = st1.widgets.find((w) => w.id === 'ext-preview-a');
    const wB1 = st1.widgets.find((w) => w.id === 'ext-preview-b');
    assert.equal(wA1?.preview?.kind, 'img');
    assert.equal(wA1?.preview?.src, '/icons/pet-loading.png');
    assert.equal(wA1?.preview?.imgPending, true);
    assert.equal(wB1?.preview?.kind, 'fa');
    assert.equal(wB1?.preview?.faClass, 'fa-solid fa-wand-magic-sparkles');

    // Zero reparenting
    assert.equal(widgetA.parentNode, doc.body);
    assert.equal(widgetB.parentNode, doc.body);
    assert.equal(imgEl.parentNode, widgetA);
    assert.equal(faEl.parentNode, widgetB);

    // WeakMap cache hit: open()/close()/setEdgeYPercent()/rescan() do NOT re-read widgetB's inner faEl
    const readsAfterFirstScan = innerReads;
    ctrl.open();
    ctrl.setEdgeYPercent(42);
    ctrl.close();
    ctrl.rescan();
    assert.equal(innerReads, readsAfterFirstScan, 'Cached non-pending widget preview must reuse WeakMap without re-reading inner DOM');

    // imgPending refresh: once img completes with final currentSrc, next rescan updates preview cleanly
    imgEl.complete = true;
    imgEl.currentSrc = '/icons/pet-loaded.webp';
    ctrl.rescan();
    const wA2 = ctrl.getState().widgets.find((w) => w.id === 'ext-preview-a');
    assert.equal(wA2?.preview?.kind, 'img');
    assert.equal(wA2?.preview?.src, '/icons/pet-loaded.webp');
    assert.equal(Boolean(wA2?.preview?.imgPending), false);

    ctrl.destroy();
});

// ---------------------------------------------------------------------------
// 9. style.css & drawer-ui.js Tab 2 thumbnail wiring verification
// ---------------------------------------------------------------------------
test('V15.5-1.9: style.css defines .st-cc-exclude-thumb safely and drawer-ui.js prepends preview thumbnails in Tab 2', () => {
    const css = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    const marker = '/* === ST-LagFix v14.4 Control Center & Floating Dock === */';
    const v144Idx = css.indexOf(marker);
    assert.ok(v144Idx >= 0, 'style.css must contain v14.4 section marker');
    const section = css.slice(v144Idx);

    assert.match(section, /\.st-cc-exclude-thumb\s*\{[^}]*width:\s*36px[^}]*height:\s*36px[^}]*flex-shrink:\s*0/s);
    assert.match(section, /\.st-cc-exclude-thumb\s+img,\s*\.st-cc-exclude-thumb\s+svg\s*\{[^}]*max-width:\s*28px[^}]*max-height:\s*28px[^}]*object-fit:\s*contain/s);
    assert.equal(/backdrop-filter/i.test(section), false, 'v14.4 CSS must have zero backdrop-filter');
    assert.equal(/transition\s*:\s*all\b/i.test(section), false, 'v14.4 CSS must have zero transition: all');
    assert.equal(/html\s*\[style/i.test(section), false, 'v14.4 CSS must have zero html[style*=]');
    assert.equal(/:has\(/i.test(section), false, 'v14.4 CSS must have zero :has(');
    assert.equal(/\.menu_button\b/.test(section), false, 'v14.4 CSS must have zero .menu_button');

    const drawerSrc = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/drawer-ui.js'), 'utf8');
    assert.match(drawerSrc, /import\s*\{\s*buildWidgetPreviewEl\s*\}\s*from\s*'\.\/widget-icon-preview\.js';/);
    const thumbCallIdx = drawerSrc.indexOf('buildWidgetPreviewEl(document, w.preview');
    const infoWrapIdx = drawerSrc.indexOf('row.appendChild(infoWrap);');
    assert.ok(thumbCallIdx > 0 && infoWrapIdx > thumbCallIdx, 'drawer-ui.js must prepend preview thumb before infoWrap');
});


// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */

/**
 * @typedef {{
 *   tag: string,
 *   attrs: Record<string, string>,
 *   children: SvgAstNode[],
 *   text?: string,
 * }} SvgAstNode
 *
 * @typedef {{
 *   kind: 'img' | 'svg' | 'fa' | 'bg' | 'glyph' | 'fallback',
 *   src?: string,
 *   svgTree?: SvgAstNode,
 *   faClass?: string,
 *   glyph?: string,
 *   bgImage?: string,
 *   bgColor?: string,
 *   color?: string,
 *   borderRadius?: string,
 *   imgPending?: boolean,
 * }} WidgetIconPreview
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const MAX_BFS_NODES = 32;
const MAX_SVG_NODES = 128;
const MAX_SVG_DEPTH = 12;
const MAX_DATA_URL_LEN = 524288;
const MAX_NORMAL_URL_LEN = 4096;

const SKIP_TAGS = new Set([
    'SCRIPT',
    'STYLE',
    'NOSCRIPT',
    'TEMPLATE',
    'META',
    'LINK',
    'IFRAME',
]);

/** @type {Map<string, string>} */
const ALLOWED_SVG_TAGS = new Map([
    ['svg', 'svg'],
    ['g', 'g'],
    ['path', 'path'],
    ['circle', 'circle'],
    ['rect', 'rect'],
    ['line', 'line'],
    ['polyline', 'polyline'],
    ['polygon', 'polygon'],
    ['ellipse', 'ellipse'],
    ['defs', 'defs'],
    ['lineargradient', 'linearGradient'],
    ['radialgradient', 'radialGradient'],
    ['stop', 'stop'],
    ['clippath', 'clipPath'],
    ['mask', 'mask'],
    ['pattern', 'pattern'],
    ['use', 'use'],
    ['title', 'title'],
]);

const RENDERABLE_SVG_TAGS = new Set([
    'path',
    'circle',
    'rect',
    'line',
    'polyline',
    'polygon',
    'ellipse',
    'use',
]);

/** @type {Map<string, string>} */
const ALLOWED_SVG_ATTRS = new Map([
    ['id', 'id'],
    ['viewbox', 'viewBox'],
    ['preserveaspectratio', 'preserveAspectRatio'],
    ['width', 'width'],
    ['height', 'height'],
    ['x', 'x'],
    ['y', 'y'],
    ['x1', 'x1'],
    ['y1', 'y1'],
    ['x2', 'x2'],
    ['y2', 'y2'],
    ['cx', 'cx'],
    ['cy', 'cy'],
    ['r', 'r'],
    ['rx', 'rx'],
    ['ry', 'ry'],
    ['d', 'd'],
    ['points', 'points'],
    ['transform', 'transform'],
    ['opacity', 'opacity'],
    ['fill', 'fill'],
    ['fill-opacity', 'fill-opacity'],
    ['fill-rule', 'fill-rule'],
    ['stroke', 'stroke'],
    ['stroke-width', 'stroke-width'],
    ['stroke-linecap', 'stroke-linecap'],
    ['stroke-linejoin', 'stroke-linejoin'],
    ['stroke-miterlimit', 'stroke-miterlimit'],
    ['stroke-dasharray', 'stroke-dasharray'],
    ['stroke-dashoffset', 'stroke-dashoffset'],
    ['stroke-opacity', 'stroke-opacity'],
    ['color', 'color'],
    ['vector-effect', 'vector-effect'],
    ['paint-order', 'paint-order'],
    ['clip-path', 'clip-path'],
    ['clip-rule', 'clip-rule'],
    ['mask', 'mask'],
    ['offset', 'offset'],
    ['stop-color', 'stop-color'],
    ['stop-opacity', 'stop-opacity'],
    ['gradientunits', 'gradientUnits'],
    ['gradienttransform', 'gradientTransform'],
    ['spreadmethod', 'spreadMethod'],
    ['fx', 'fx'],
    ['fy', 'fy'],
    ['fr', 'fr'],
    ['patternunits', 'patternUnits'],
    ['patterncontentunits', 'patternContentUnits'],
    ['patterntransform', 'patternTransform'],
    ['clippathunits', 'clipPathUnits'],
    ['maskunits', 'maskUnits'],
    ['maskcontentunits', 'maskContentUnits'],
    ['href', 'href'],
    ['xlink:href', 'xlink:href'],
]);

const SVG_URL_REF_ATTRS = new Set(['fill', 'stroke', 'clip-path', 'mask']);
const SVG_HREF_TAGS = new Set(['use', 'linearGradient', 'radialGradient', 'pattern']);

const FA_PREFIX_CLASSES = new Set([
    'fa',
    'fas',
    'far',
    'fal',
    'fad',
    'fab',
    'fa-solid',
    'fa-regular',
    'fa-light',
    'fa-thin',
    'fa-duotone',
    'fa-brands',
]);

const FA_EXCLUDED_MODIFIERS = new Set([
    'fa-spin',
    'fa-spin-reverse',
    'fa-spin-pulse',
    'fa-pulse',
    'fa-beat',
    'fa-beat-fade',
    'fa-bounce',
    'fa-fade',
    'fa-flip',
    'fa-shake',
    'fa-fw',
    'fa-2xs',
    'fa-xs',
    'fa-sm',
    'fa-lg',
    'fa-xl',
    'fa-2xl',
    'fa-1x',
    'fa-2x',
    'fa-3x',
    'fa-4x',
    'fa-5x',
    'fa-6x',
    'fa-7x',
    'fa-8x',
    'fa-9x',
    'fa-10x',
    'fa-ul',
    'fa-li',
    'fa-border',
    'fa-pull-left',
    'fa-pull-right',
    'fa-stack',
    'fa-stack-1x',
    'fa-stack-2x',
    'fa-inverse',
    'fa-rotate-90',
    'fa-rotate-180',
    'fa-rotate-270',
    'fa-flip-horizontal',
    'fa-flip-vertical',
    'fa-flip-both',
    'fa-sr-only',
    'fa-sr-only-focusable',
]);

const FA_TOKEN_RE = /^(?:fa|fas|far|fal|fad|fab|fa-solid|fa-regular|fa-light|fa-thin|fa-duotone|fa-brands|fa-[a-z0-9-]+)$/i;
const UNSAFE_CSS_RE = /[;{}<>]|expression\s*\(|@import|behavior\s*:|-moz-binding|javascript\s*:|vbscript\s*:/i;
const DATA_IMAGE_RE = /^data:image\/(?:png|jpe?g|webp|gif|avif|bmp|ico|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/=\s]+$/i;
const SCHEME_PREFIX_RE = /^[a-z][a-z0-9+.-]*:/i;
const ZERO_LEN_RE = /^0+(?:\.0+)?(?:px|em|rem|%|pt|cm|mm|in)?$/i;
const BORDER_RADIUS_RE = /^(?:\d+(?:\.\d+)?(?:px|%|em|rem|vw|vh)?(?:\s+\d+(?:\.\d+)?(?:px|%|em|rem|vw|vh)?){0,3})(?:\s*\/\s*\d+(?:\.\d+)?(?:px|%|em|rem|vw|vh)?(?:\s+\d+(?:\.\d+)?(?:px|%|em|rem|vw|vh)?){0,3})?$/i;

/** @type {any} */
const GRAPHEME_SEGMENTER = (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function')
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

let svgIdSeq = 0;

/**
 * @param {any} el
 * @param {string} name
 * @returns {string | null}
 */
function safeGetAttr(el, name) {
    try {
        if (typeof el?.getAttribute === 'function') {
            return el.getAttribute(name);
        }
    } catch {}
    return null;
}

/**
 * @param {any} el
 * @param {string} name
 * @param {string} value
 */
function safeSetAttr(el, name, value) {
    try {
        if (typeof el?.setAttribute === 'function') {
            el.setAttribute(name, value);
        }
    } catch {}
}

/**
 * @param {any} el
 * @param {string} kebabProp
 * @param {string} camelProp
 * @param {string} value
 */
function safeSetStyle(el, kebabProp, camelProp, value) {
    if (!el?.style || !value) return;
    try {
        if (typeof el.style.setProperty === 'function') {
            el.style.setProperty(kebabProp, value);
            return;
        }
    } catch {}
    try {
        el.style[camelProp] = value;
    } catch {}
}

/**
 * @param {any} el
 * @param {((node: any) => any) | null | undefined} getCS
 * @returns {any}
 */
function safeGetComputedStyle(el, getCS) {
    try {
        if (typeof getCS === 'function') return getCS(el);
        if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
            return window.getComputedStyle(el);
        }
    } catch {}
    return null;
}

/**
 * @param {any} cs
 * @param {string} camel
 * @param {string} kebab
 * @returns {string}
 */
function readCssProp(cs, camel, kebab) {
    if (!cs) return '';
    try {
        const direct = cs[camel];
        if (typeof direct === 'string' && direct.trim() !== '') return direct.trim();
        if (typeof cs.getPropertyValue === 'function') {
            const val = cs.getPropertyValue(kebab);
            if (typeof val === 'string' && val.trim() !== '') return val.trim();
        }
        const byKebab = cs[kebab];
        if (typeof byKebab === 'string' && byKebab.trim() !== '') return byKebab.trim();
    } catch {}
    return '';
}

/**
 * @param {any} el
 * @returns {{ width: number, height: number } | null}
 */
function safeGetRect(el) {
    try {
        if (typeof el?.getBoundingClientRect === 'function') {
            const r = el.getBoundingClientRect();
            if (r && Number.isFinite(r.width) && Number.isFinite(r.height)) {
                return { width: r.width, height: r.height };
            }
        }
    } catch {}
    return null;
}

/**
 * @param {any} el
 * @returns {string[]}
 */
function getElementClasses(el) {
    try {
        const raw = typeof el?.className === 'string'
            ? el.className
            : (typeof el?.className?.baseVal === 'string' ? el.className.baseVal : '');
        if (raw) return raw.trim().split(/\s+/).filter(Boolean);
    } catch {}
    const attrCls = safeGetAttr(el, 'class');
    return attrCls ? attrCls.trim().split(/\s+/).filter(Boolean) : [];
}

/**
 * @param {any} node
 * @returns {any[]}
 */
function getDirectChildren(node) {
    /** @type {any[]} */
    const out = [];
    const light = node?.children;
    if (light && typeof light.length === 'number' && light.length > 0) {
        for (let i = 0; i < light.length; i++) {
            if (light[i]) out.push(light[i]);
        }
    }
    const shadow = node?.shadowRoot?.children;
    if (shadow && typeof shadow.length === 'number' && shadow.length > 0) {
        for (let i = 0; i < shadow.length; i++) {
            if (shadow[i]) out.push(shadow[i]);
        }
    }
    return out;
}

/**
 * @param {string} str
 * @returns {boolean}
 */
function hasBalancedParens(str) {
    let depth = 0;
    for (let i = 0; i < str.length; i++) {
        const ch = str[i];
        if (ch === '(') depth++;
        else if (ch === ')') {
            depth--;
            if (depth < 0) return false;
        }
    }
    return depth === 0;
}

/**
 * @param {string} str
 * @returns {boolean}
 */
function hasControlChars(str) {
    for (let i = 0; i < str.length; i++) {
        const code = str.charCodeAt(i);
        if (code <= 0x1F || code === 0x7F) return true;
    }
    return false;
}

/**
 * @param {string} str
 * @returns {boolean}
 */
function hasUnsafeCss(str) {
    return hasControlChars(str) || UNSAFE_CSS_RE.test(str);
}

/**
 * Validates image src / CSS url() values; blocks javascript:, vbscript:, data:text/html, data:image/svg+xml.
 * @param {string} raw
 * @returns {string}
 */
function sanitizeImageUrl(raw) {
    if (typeof raw !== 'string') return '';
    if (hasControlChars(raw)) return '';
    const trimmed = raw.trim();
    if (!trimmed) return '';
    const lc = trimmed.toLowerCase();

    if (lc.startsWith('data:')) {
        if (trimmed.length > MAX_DATA_URL_LEN) return '';
        return DATA_IMAGE_RE.test(trimmed) ? trimmed : '';
    }

    if (trimmed.length > MAX_NORMAL_URL_LEN) return '';

    if (lc.startsWith('http://') || lc.startsWith('https://')) {
        return trimmed;
    }

    if (lc.startsWith('blob:')) {
        return /^blob:(?:https?:\/\/|null\/)[^\s<>]+$/i.test(trimmed) ? trimmed : '';
    }

    if (trimmed.startsWith('//') || SCHEME_PREFIX_RE.test(trimmed)) {
        return '';
    }

    return trimmed;
}

/**
 * @param {string} raw
 * @returns {string}
 */
function sanitizeCssColor(raw) {
    if (typeof raw !== 'string') return '';
    const s = raw.trim();
    if (!s || s.length > 96 || hasUnsafeCss(s)) return '';
    const lc = s.toLowerCase();
    if (
        lc === 'transparent'
        || lc === 'none'
        || lc === 'initial'
        || lc === 'inherit'
        || lc === 'unset'
        || lc === 'revert'
        || lc === 'revert-layer'
        || lc === 'currentcolor'
    ) {
        return '';
    }
    if (/^#(?:[0-9a-f]{3}0|[0-9a-f]{6}00)$/i.test(lc)) return '';
    if (/^(?:rgba|hsla)\([^)]*,\s*0(?:\.0+)?%?\s*\)$/i.test(lc)) return '';
    if (/^(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch)\([^)]*\/\s*0(?:\.0+)?%?\s*\)$/i.test(lc)) return '';

    if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(s)) return s;
    if (/^[a-z]{3,24}$/i.test(s)) return s;
    if (
        /^(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch)\(\s*[0-9a-z.%+,\s/-]+\s*\)$/i.test(s)
        && hasBalancedParens(s)
    ) {
        return s;
    }
    return '';
}

/**
 * @param {string} raw
 * @returns {string}
 */
function sanitizeBorderRadius(raw) {
    if (typeof raw !== 'string') return '';
    const s = raw.trim();
    if (!s || s.length > 64 || hasUnsafeCss(s)) return '';
    if (!BORDER_RADIUS_RE.test(s)) return '';
    const nums = s.match(/\d+(?:\.\d+)?/g) || [];
    if (!nums.some((n) => Number.parseFloat(n) > 0)) return '';
    return s;
}

/**
 * Splits a CSS value by top-level commas while respecting parenthesis nesting.
 * @param {string} value
 * @returns {string[] | null}
 */
function splitTopLevelCommas(value) {
    /** @type {string[]} */
    const parts = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < value.length; i++) {
        const ch = value[i];
        if (ch === '(') depth++;
        else if (ch === ')') {
            depth--;
            if (depth < 0) return null;
        } else if (ch === ',' && depth === 0) {
            parts.push(value.slice(start, i).trim());
            start = i + 1;
        }
    }
    if (depth !== 0) return null;
    parts.push(value.slice(start).trim());
    return parts.filter(Boolean);
}

/**
 * @param {string} raw
 * @returns {string}
 */
function sanitizeCssBgImage(raw) {
    if (typeof raw !== 'string') return '';
    const s = raw.trim();
    if (!s || s.length > MAX_DATA_URL_LEN + 64 || hasUnsafeCss(s)) return '';
    const lc = s.toLowerCase();
    if (lc === 'none' || lc === 'initial' || lc === 'inherit' || lc === 'unset' || lc === 'revert') {
        return '';
    }

    const layers = splitTopLevelCommas(s);
    if (!layers || layers.length === 0 || layers.length > 4) return '';

    /** @type {string[]} */
    const safeLayers = [];
    for (const layer of layers) {
        const urlMatch = layer.match(/^url\(\s*(?:"([^"]*)"|'([^']*)'|([^'"\s)]+))\s*\)$/i);
        if (urlMatch) {
            const inner = (urlMatch[1] ?? urlMatch[2] ?? urlMatch[3] ?? '').trim();
            if (!inner || /["'()\\]/.test(inner)) return '';
            const safeUrl = sanitizeImageUrl(inner);
            if (!safeUrl) return '';
            safeLayers.push(`url("${safeUrl}")`);
            continue;
        }

        const gradMatch = layer.match(/^(?:repeating-)?(?:linear|radial|conic)-gradient\(([\s\S]+)\)$/i);
        if (gradMatch) {
            const inner = gradMatch[1];
            if (/url\s*\(/i.test(inner) || !hasBalancedParens(layer)) return '';
            if (!/^[0-9a-zA-Z#%,.()/+\s-]+$/.test(inner)) return '';
            safeLayers.push(layer);
            continue;
        }

        return '';
    }

    return safeLayers.join(', ');
}

/**
 * @param {any} cs
 * @returns {{ bgImage: string, bgColor: string, color: string, borderRadius: string }}
 */
function extractSurfaceFromComputed(cs) {
    let bgImage = sanitizeCssBgImage(readCssProp(cs, 'backgroundImage', 'background-image'));
    let bgColor = sanitizeCssColor(readCssProp(cs, 'backgroundColor', 'background-color'));
    if (!bgImage && !bgColor) {
        const bgShorthand = readCssProp(cs, 'background', 'background');
        if (bgShorthand) {
            bgImage = sanitizeCssBgImage(bgShorthand);
            if (!bgImage) bgColor = sanitizeCssColor(bgShorthand);
        }
    }
    const color = sanitizeCssColor(readCssProp(cs, 'color', 'color'));
    const borderRadius = sanitizeBorderRadius(readCssProp(cs, 'borderRadius', 'border-radius'));
    return { bgImage, bgColor, color, borderRadius };
}

/**
 * @param {string} text
 * @returns {string[]}
 */
function splitGraphemes(text) {
    if (!text) return [];
    if (GRAPHEME_SEGMENTER) {
        /** @type {string[]} */
        const out = [];
        for (const seg of GRAPHEME_SEGMENTER.segment(text)) {
            if (seg?.segment) out.push(seg.segment);
        }
        return out;
    }
    return [...text];
}

/**
 * @param {string} raw
 * @returns {string}
 */
function extractShortGlyph(raw) {
    const cleaned = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!cleaned) return '';
    const graphemes = splitGraphemes(cleaned);
    if (graphemes.length >= 1 && graphemes.length <= 2) {
        return graphemes.join('');
    }
    const first = graphemes[0] || '';
    try {
        if (/\p{Extended_Pictographic}/u.test(first)) {
            return first;
        }
    } catch {}
    return '';
}

/**
 * @param {string} label
 * @returns {string}
 */
function extractMonogram(label) {
    const cleaned = String(label || '').replace(/^[\s#.\-_:[\]()]+/, '').trim();
    if (!cleaned) return '?';
    const graphemes = splitGraphemes(cleaned);
    for (const g of graphemes) {
        const trimmed = g.trim();
        if (!trimmed || /^[#.\-_:[\]()/\\]+$/.test(trimmed)) continue;
        return trimmed.toUpperCase();
    }
    return '?';
}

/**
 * @param {any} node
 * @param {((n: any) => any) | null | undefined} getCS
 * @param {boolean} isRoot
 * @returns {{ skip: boolean, cs: any }}
 */
function inspectNodeVisibility(node, getCS, isRoot) {
    const tag = String(node?.tagName || '').toUpperCase();
    if (!tag || SKIP_TAGS.has(tag)) return { skip: true, cs: null };

    if (!isRoot) {
        if (node.hidden === true || safeGetAttr(node, 'hidden') !== null) {
            return { skip: true, cs: null };
        }
        try {
            if (String(node?.style?.display || '').trim().toLowerCase() === 'none') {
                return { skip: true, cs: null };
            }
        } catch {}
    }

    const cs = safeGetComputedStyle(node, getCS);
    if (!isRoot && readCssProp(cs, 'display', 'display').toLowerCase() === 'none') {
        return { skip: true, cs };
    }
    return { skip: false, cs };
}

/**
 * Collects visible text inside an element while excluding hidden/script/style descendants.
 * @param {any} rootEl
 * @param {((n: any) => any) | null | undefined} getCS
 * @returns {string}
 */
function collectVisibleText(rootEl, getCS) {
    /** @type {string[]} */
    const chunks = [];
    let visited = 0;

    /** @param {any} node @param {boolean} isRoot */
    function walk(node, isRoot) {
        if (!node || visited >= MAX_BFS_NODES) return;
        visited++;

        const { skip } = inspectNodeVisibility(node, getCS, isRoot);
        if (skip) return;

        const childNodes = node.childNodes;
        if (childNodes && typeof childNodes.length === 'number' && childNodes.length > 0) {
            for (let i = 0; i < childNodes.length; i++) {
                const c = childNodes[i];
                if (!c) continue;
                if (c.nodeType === 3) {
                    const txt = String(c.nodeValue ?? c.textContent ?? '').trim();
                    if (txt) chunks.push(txt);
                } else if (c.nodeType === 1) {
                    walk(c, false);
                }
            }
            if (node.shadowRoot) {
                for (const sChild of getDirectChildren(node.shadowRoot)) {
                    walk(sChild, false);
                }
            }
            return;
        }

        const kids = getDirectChildren(node);
        if (kids.length === 0) {
            const own = String(node.textContent || '').trim();
            if (own) chunks.push(own);
            return;
        }

        const beforeLen = chunks.length;
        for (const kid of kids) {
            walk(kid, false);
        }
        if (chunks.length === beforeLen) {
            const allKidsText = kids.map((k) => String(k?.textContent || '')).join('').trim();
            const fullText = String(node.textContent || '').trim();
            if (fullText && fullText !== allKidsText) {
                chunks.push(fullText);
            }
        }
    }

    walk(rootEl, true);
    return chunks.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * @param {any} el
 * @returns {Array<{ name: string, value: string }>}
 */
function readElementAttributes(el) {
    /** @type {Array<{ name: string, value: string }>} */
    const out = [];
    try {
        const rawAttrs = el?.attributes;
        if (rawAttrs && typeof rawAttrs.length === 'number' && rawAttrs.length > 0) {
            for (let i = 0; i < rawAttrs.length; i++) {
                const a = rawAttrs[i];
                if (a && typeof a.name === 'string') {
                    out.push({ name: a.name, value: String(a.value ?? '') });
                }
            }
            return out;
        }
    } catch {}

    for (const [lcName, canonical] of ALLOWED_SVG_ATTRS.entries()) {
        const v = safeGetAttr(el, canonical) ?? (lcName !== canonical ? safeGetAttr(el, lcName) : null);
        if (v !== null) out.push({ name: canonical, value: v });
    }
    return out;
}

/**
 * @param {any} svgEl
 * @param {any} cs
 * @returns {boolean}
 */
function isZeroSizedSvg(svgEl, cs) {
    const wAttr = safeGetAttr(svgEl, 'width') || '';
    const hAttr = safeGetAttr(svgEl, 'height') || '';
    const csW = readCssProp(cs, 'width', 'width');
    const csH = readCssProp(cs, 'height', 'height');
    let inW = '';
    let inH = '';
    try {
        inW = String(svgEl?.style?.width || '').trim();
        inH = String(svgEl?.style?.height || '').trim();
    } catch {}

    if (
        ZERO_LEN_RE.test(wAttr.trim())
        || ZERO_LEN_RE.test(hAttr.trim())
        || ZERO_LEN_RE.test(csW)
        || ZERO_LEN_RE.test(csH)
        || ZERO_LEN_RE.test(inW)
        || ZERO_LEN_RE.test(inH)
    ) {
        return true;
    }

    const rect = safeGetRect(svgEl);
    if (rect && (rect.width <= 0 || rect.height <= 0)) {
        const numW = Number.parseFloat(wAttr);
        const numH = Number.parseFloat(hAttr);
        if (!(Number.isFinite(numW) && numW > 0 && Number.isFinite(numH) && numH > 0)) {
            return true;
        }
    }

    return false;
}

/**
 * @param {string} rawVal
 * @param {Map<string, string>} idMap
 * @returns {string}
 */
function sanitizeSvgUrlRefAttr(rawVal, idMap) {
    const trimmed = String(rawVal || '').trim();
    if (!trimmed || hasUnsafeCss(trimmed)) return '';

    if (/url\s*\(/i.test(trimmed)) {
        const m = trimmed.match(/^url\(\s*['"]?#([^'"\s)#]+)['"]?\s*\)(?:\s+(.+))?$/i);
        if (!m) return '';
        const origId = m[1];
        const mapped = idMap.get(origId);
        if (!mapped) {
            return m[2] ? sanitizeCssColor(m[2]) : '';
        }
        const fallback = m[2] ? sanitizeCssColor(m[2]) : '';
        return fallback ? `url(#${mapped}) ${fallback}` : `url(#${mapped})`;
    }

    return trimmed;
}

/**
 * @param {string} rawVal
 * @returns {boolean}
 */
function isSafeSvgAttrValue(attrName, rawVal) {
    if (typeof rawVal !== 'string') return false;
    const trimmed = rawVal.trim();
    if (!trimmed || trimmed.length > 8192 || hasUnsafeCss(trimmed)) return false;
    if (/url\s*\(/i.test(trimmed) && !SVG_URL_REF_ATTRS.has(attrName)) return false;
    if (attrName === 'transform' && !/^[a-zA-Z0-9.,\s()+-]+$/.test(trimmed)) return false;
    return true;
}

/**
 * @param {SvgAstNode} node
 * @returns {boolean}
 */
function hasRenderableSvgNode(node) {
    if (RENDERABLE_SVG_TAGS.has(node.tag)) return true;
    for (const child of node.children) {
        if (hasRenderableSvgNode(child)) return true;
    }
    return false;
}

/**
 * Sanitizes an inline <svg> DOM element into an allowlisted AST with two-pass <defs> ID prefixing.
 * @param {any} svgEl
 * @param {any} cs
 * @returns {SvgAstNode | null}
 */
function sanitizeSvgElementToAst(svgEl, cs) {
    if (!svgEl || isZeroSizedSvg(svgEl, cs)) return null;

    /** @type {Map<string, string>} */
    const idMap = new Map();
    let pass1Nodes = 0;

    // Pass 1: collect every id in the allowed SVG subtree and allocate unique st_pv_<seq>_<id> names
    /** @param {any} node @param {number} depth */
    function collectIds(node, depth) {
        if (!node || depth > MAX_SVG_DEPTH || pass1Nodes >= MAX_SVG_NODES) return;
        const canonicalTag = ALLOWED_SVG_TAGS.get(String(node.tagName || '').toLowerCase());
        if (!canonicalTag) return;
        pass1Nodes++;

        const rawId = (safeGetAttr(node, 'id') ?? (typeof node.id === 'string' ? node.id : '')).trim();
        if (rawId && !idMap.has(rawId)) {
            const safeSuffix = rawId.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 48) || 'id';
            idMap.set(rawId, `st_pv_${++svgIdSeq}_${safeSuffix}`);
        }

        for (const child of getDirectChildren(node)) {
            collectIds(child, depth + 1);
        }
    }

    collectIds(svgEl, 0);

    let pass2Nodes = 0;

    // Pass 2: build sanitized AST, stripping disallowed tags/attrs and rewriting ID/url(#...)/href references
    /** @param {any} node @param {number} depth @returns {SvgAstNode | null} */
    function buildAst(node, depth) {
        if (!node || depth > MAX_SVG_DEPTH || pass2Nodes >= MAX_SVG_NODES) return null;
        const canonicalTag = ALLOWED_SVG_TAGS.get(String(node.tagName || '').toLowerCase());
        if (!canonicalTag) return null;
        pass2Nodes++;

        /** @type {Record<string, string>} */
        const attrs = {};
        const rawAttrs = readElementAttributes(node);
        for (const { name, value } of rawAttrs) {
            const lcName = name.toLowerCase();
            if (lcName.startsWith('on') || lcName === 'style' || lcName === 'class') continue;
            const canonicalAttr = ALLOWED_SVG_ATTRS.get(lcName);
            if (!canonicalAttr) continue;

            if (canonicalAttr === 'id') {
                const mapped = idMap.get(value.trim());
                if (mapped) attrs.id = mapped;
                continue;
            }

            if (canonicalAttr === 'href' || canonicalAttr === 'xlink:href') {
                if (!SVG_HREF_TAGS.has(canonicalTag)) continue;
                const refMatch = value.trim().match(/^#([^\s#]+)$/);
                if (!refMatch) continue;
                const mappedRef = idMap.get(refMatch[1]);
                if (!mappedRef) continue;
                attrs.href = `#${mappedRef}`;
                continue;
            }

            if (SVG_URL_REF_ATTRS.has(canonicalAttr)) {
                const safePaint = sanitizeSvgUrlRefAttr(value, idMap);
                if (safePaint) attrs[canonicalAttr] = safePaint;
                continue;
            }

            if (isSafeSvgAttrValue(canonicalAttr, value)) {
                attrs[canonicalAttr] = value.trim();
            }
        }

        if (canonicalTag === 'use' && !attrs.href) {
            return null;
        }

        /** @type {SvgAstNode[]} */
        const children = [];
        for (const child of getDirectChildren(node)) {
            const childAst = buildAst(child, depth + 1);
            if (childAst) children.push(childAst);
        }

        /** @type {SvgAstNode} */
        const astNode = { tag: canonicalTag, attrs, children };
        if (canonicalTag === 'title') {
            const titleText = String(node.textContent || '').trim().slice(0, 64);
            if (titleText) astNode.text = titleText;
        }
        return astNode;
    }

    const rootAst = buildAst(svgEl, 0);
    if (!rootAst || rootAst.tag !== 'svg' || !hasRenderableSvgNode(rootAst)) {
        return null;
    }

    if (!rootAst.attrs.viewBox) {
        const wNum = Number.parseFloat(rootAst.attrs.width || safeGetAttr(svgEl, 'width') || '');
        const hNum = Number.parseFloat(rootAst.attrs.height || safeGetAttr(svgEl, 'height') || '');
        if (Number.isFinite(wNum) && wNum > 0 && Number.isFinite(hNum) && hNum > 0) {
            rootAst.attrs.viewBox = `0 0 ${wNum} ${hNum}`;
        } else {
            const rect = safeGetRect(svgEl);
            if (rect && rect.width > 0 && rect.height > 0) {
                rootAst.attrs.viewBox = `0 0 ${Math.round(rect.width)} ${Math.round(rect.height)}`;
            }
        }
    }

    return rootAst;
}

/**
 * Extracts allowlisted FontAwesome classes (requires >= 1 prefix class and >= 1 glyph class).
 * @param {string[]} classes
 * @returns {string}
 */
function sanitizeFaClasses(classes) {
    /** @type {string[]} */
    const kept = [];
    let hasPrefix = false;
    let hasGlyph = false;

    for (const rawToken of classes) {
        const token = String(rawToken || '').trim();
        if (!token || !FA_TOKEN_RE.test(token)) continue;
        const lc = token.toLowerCase();
        if (FA_EXCLUDED_MODIFIERS.has(lc)) continue;
        if (FA_PREFIX_CLASSES.has(lc)) {
            hasPrefix = true;
            kept.push(token);
        } else if (lc.startsWith('fa-')) {
            hasGlyph = true;
            kept.push(token);
        }
    }

    if (!hasPrefix || !hasGlyph) return '';
    return kept.join(' ');
}

/**
 * Safely captures a <canvas> preview (downsampling > 64px onto a 32x32 scratch canvas).
 * @param {any} canvasEl
 * @param {any} doc
 * @returns {string}
 */
function extractCanvasDataUrl(canvasEl, doc) {
    try {
        const w = Number(canvasEl?.width);
        const h = Number(canvasEl?.height);
        if (!(w > 0 && h > 0 && typeof canvasEl?.toDataURL === 'function')) return '';

        let rawUrl = '';
        if ((w > 64 || h > 64) && typeof doc?.createElement === 'function') {
            try {
                const scratch = doc.createElement('canvas');
                if (scratch) {
                    scratch.width = 32;
                    scratch.height = 32;
                    const ctx = typeof scratch.getContext === 'function' ? scratch.getContext('2d') : null;
                    if (ctx && typeof ctx.drawImage === 'function' && typeof scratch.toDataURL === 'function') {
                        ctx.drawImage(canvasEl, 0, 0, 32, 32);
                        rawUrl = String(scratch.toDataURL('image/png') || '');
                    }
                }
            } catch {
                rawUrl = '';
            }
        }
        if (!rawUrl) {
            rawUrl = String(canvasEl.toDataURL('image/png') || '');
        }
        return sanitizeImageUrl(rawUrl);
    } catch {
        return '';
    }
}

/**
 * Applies optional non-empty surface fields onto a WidgetIconPreview object.
 * @param {WidgetIconPreview} target
 * @param {{ bgImage: string, bgColor: string, color: string, borderRadius: string }} surface
 * @param {boolean} [includeBgImage]
 * @returns {WidgetIconPreview}
 */
function attachSurface(target, surface, includeBgImage = false) {
    if (includeBgImage && surface.bgImage) target.bgImage = surface.bgImage;
    if (surface.bgColor) target.bgColor = surface.bgColor;
    if (surface.color) target.color = surface.color;
    if (surface.borderRadius) target.borderRadius = surface.borderRadius;
    return target;
}

/**
 * Extracts a serializable, XSS-safe visual icon preview from a floating widget element without mutating DOM.
 * @param {any} el
 * @param {{
 *   doc?: any,
 *   getComputedStyleFn?: ((node: any) => any) | null,
 *   label?: string,
 * }} [opts]
 * @returns {WidgetIconPreview}
 */
export function extractWidgetIconPreview(el, opts = {}) {
    const label = String(opts.label || '').trim();
    if (!el || typeof el !== 'object') {
        return { kind: 'fallback', glyph: extractMonogram(label) };
    }

    const doc = opts.doc ?? (typeof document !== 'undefined' ? document : null);
    const getCS = opts.getComputedStyleFn ?? null;

    const rootCS = safeGetComputedStyle(el, getCS);
    const surface = extractSurfaceFromComputed(rootCS);

    /** @type {WidgetIconPreview | null} */
    let svgMatch = null;
    /** @type {WidgetIconPreview | null} */
    let faMatch = null;
    /** @type {WidgetIconPreview | null} */
    let canvasMatch = null;
    let sawPendingImg = false;

    /** @type {any[]} */
    const queue = [el];
    /** @type {Set<any>} */
    const seen = new Set([el]);
    let visited = 0;

    while (queue.length > 0 && visited < MAX_BFS_NODES) {
        const node = queue.shift();
        if (!node) continue;
        const isRoot = node === el;
        visited++;

        let cs = rootCS;
        if (!isRoot) {
            const vis = inspectNodeVisibility(node, getCS, false);
            if (vis.skip) continue;
            cs = vis.cs;
            const childSurface = extractSurfaceFromComputed(cs);
            if (!surface.bgImage && childSurface.bgImage) surface.bgImage = childSurface.bgImage;
            if (!surface.bgColor && childSurface.bgColor) surface.bgColor = childSurface.bgColor;
            if (!surface.color && childSurface.color) surface.color = childSurface.color;
            if (!surface.borderRadius && childSurface.borderRadius) surface.borderRadius = childSurface.borderRadius;
        }

        const tag = String(node.tagName || '').toUpperCase();

        if (tag === 'IMG') {
            const rawSrc = String(node.currentSrc || safeGetAttr(node, 'src') || node.src || '').trim();
            const safeSrc = sanitizeImageUrl(rawSrc);
            const imgPending = node.complete === false;
            if (imgPending) sawPendingImg = true;
            if (safeSrc) {
                /** @type {WidgetIconPreview} */
                const out = { kind: 'img', src: safeSrc };
                if (imgPending) out.imgPending = true;
                return attachSurface(out, surface, false);
            }
            continue;
        }

        if (tag === 'SVG') {
            if (!svgMatch) {
                const svgTree = sanitizeSvgElementToAst(node, cs);
                if (svgTree) {
                    const svgColor = sanitizeCssColor(readCssProp(cs, 'color', 'color')) || surface.color;
                    /** @type {WidgetIconPreview} */
                    const candidate = { kind: 'svg', svgTree };
                    const hasGradientBg = /^(?:repeating-)?(?:linear|radial|conic)-gradient\(/i.test(surface.bgImage);
                    attachSurface(candidate, surface, hasGradientBg);
                    if (svgColor) candidate.color = svgColor;
                    svgMatch = candidate;
                }
            }
            continue;
        }

        if ((tag === 'I' || tag === 'SPAN') && !faMatch) {
            const faClass = sanitizeFaClasses(getElementClasses(node));
            if (faClass) {
                const faColor = sanitizeCssColor(readCssProp(cs, 'color', 'color')) || surface.color;
                /** @type {WidgetIconPreview} */
                const candidate = { kind: 'fa', faClass };
                const hasGradientBg = /^(?:repeating-)?(?:linear|radial|conic)-gradient\(/i.test(surface.bgImage);
                attachSurface(candidate, surface, hasGradientBg);
                if (faColor) candidate.color = faColor;
                faMatch = candidate;
            }
        }

        if (tag === 'CANVAS' && !canvasMatch) {
            const dataUrl = extractCanvasDataUrl(node, doc);
            if (dataUrl) {
                canvasMatch = attachSurface({ kind: 'img', src: dataUrl }, surface, false);
            }
            continue;
        }

        const children = getDirectChildren(node);
        for (const child of children) {
            if (child && !seen.has(child)) {
                seen.add(child);
                queue.push(child);
            }
        }
    }

    if (svgMatch) {
        if (sawPendingImg) svgMatch.imgPending = true;
        return svgMatch;
    }
    if (faMatch) {
        if (sawPendingImg) faMatch.imgPending = true;
        return faMatch;
    }
    if (canvasMatch) {
        if (sawPendingImg) canvasMatch.imgPending = true;
        return canvasMatch;
    }

    const visibleText = collectVisibleText(el, getCS);
    const shortGlyph = extractShortGlyph(visibleText);

    if (surface.bgImage) {
        /** @type {WidgetIconPreview} */
        const bgOut = { kind: 'bg', bgImage: surface.bgImage };
        if (shortGlyph) bgOut.glyph = shortGlyph;
        if (sawPendingImg) bgOut.imgPending = true;
        return attachSurface(bgOut, surface, true);
    }

    if (shortGlyph) {
        /** @type {WidgetIconPreview} */
        const glyphOut = { kind: 'glyph', glyph: shortGlyph };
        if (sawPendingImg) glyphOut.imgPending = true;
        return attachSurface(glyphOut, surface, false);
    }

    /** @type {WidgetIconPreview} */
    const fallbackOut = { kind: 'fallback', glyph: extractMonogram(label || visibleText || String(el.id || '')) };
    if (sawPendingImg) fallbackOut.imgPending = true;
    return attachSurface(fallbackOut, surface, false);
}

/**
 * Recursively renders a sanitized SvgAstNode via createElementNS without HTML parsing.
 * @param {any} doc
 * @param {SvgAstNode} ast
 * @param {number} depth
 * @returns {any}
 */
function buildSvgDomFromAst(doc, ast, depth) {
    if (!ast || typeof ast !== 'object' || depth > MAX_SVG_DEPTH) return null;
    const canonicalTag = ALLOWED_SVG_TAGS.get(String(ast.tag || '').toLowerCase());
    if (!canonicalTag) return null;

    const node = typeof doc.createElementNS === 'function'
        ? doc.createElementNS(SVG_NS, canonicalTag)
        : doc.createElement(canonicalTag);
    if (!node) return null;

    if (ast.attrs && typeof ast.attrs === 'object') {
        for (const [rawName, rawValue] of Object.entries(ast.attrs)) {
            const lcName = String(rawName || '').toLowerCase();
            if (lcName.startsWith('on') || lcName === 'style' || lcName === 'class') continue;
            const canonicalAttr = ALLOWED_SVG_ATTRS.get(lcName);
            if (!canonicalAttr) continue;

            const val = String(rawValue ?? '').trim();
            if (!val) continue;

            if (canonicalAttr === 'href' || canonicalAttr === 'xlink:href') {
                if (!SVG_HREF_TAGS.has(canonicalTag) || !/^#[^\s#]+$/.test(val)) continue;
                safeSetAttr(node, 'href', val);
                continue;
            }
            if (SVG_URL_REF_ATTRS.has(canonicalAttr)) {
                if (/url\s*\(/i.test(val) && !/^url\(#[^'"\s)#]+\)(?:\s+[#a-z0-9.,()\s/%-]+)?$/i.test(val)) {
                    continue;
                }
                if (hasUnsafeCss(val)) continue;
                safeSetAttr(node, canonicalAttr, val);
                continue;
            }
            if (!isSafeSvgAttrValue(canonicalAttr, val)) continue;
            safeSetAttr(node, canonicalAttr, val);
        }
    }

    if (canonicalTag === 'title' && typeof ast.text === 'string' && ast.text) {
        try {
            node.textContent = ast.text.slice(0, 64);
        } catch {}
    }

    if (Array.isArray(ast.children)) {
        for (const childAst of ast.children) {
            const childEl = buildSvgDomFromAst(doc, childAst, depth + 1);
            if (childEl && typeof node.appendChild === 'function') {
                node.appendChild(childEl);
            }
        }
    }

    return node;
}

/**
 * Builds an XSS-safe `<span class="st-cc-exclude-thumb" aria-hidden="true">` preview element.
 * Uses strict DOM node construction and degrades cleanly on minimal mock DOMs.
 * @param {any} doc
 * @param {WidgetIconPreview | null | undefined} preview
 * @param {string} [fallbackLabel]
 * @returns {any}
 */
export function buildWidgetPreviewEl(doc, preview, fallbackLabel = '') {
    if (!doc || typeof doc.createElement !== 'function') return null;

    const wrap = doc.createElement('span');
    if (!wrap) return null;

    try {
        wrap.className = 'st-cc-exclude-thumb';
    } catch {}
    safeSetAttr(wrap, 'aria-hidden', 'true');

    const pv = preview && typeof preview === 'object' ? preview : null;
    const safeBgColor = pv?.bgColor ? sanitizeCssColor(pv.bgColor) : '';
    const safeBgImage = pv?.bgImage ? sanitizeCssBgImage(pv.bgImage) : '';
    const safeColor = pv?.color ? sanitizeCssColor(pv.color) : '';
    const safeRadius = pv?.borderRadius ? sanitizeBorderRadius(pv.borderRadius) : '';

    if (safeBgColor) safeSetStyle(wrap, 'background-color', 'backgroundColor', safeBgColor);
    if (safeBgImage) safeSetStyle(wrap, 'background-image', 'backgroundImage', safeBgImage);
    if (safeColor) safeSetStyle(wrap, 'color', 'color', safeColor);
    if (safeRadius) safeSetStyle(wrap, 'border-radius', 'borderRadius', safeRadius);

    if (pv?.kind === 'img') {
        const safeSrc = sanitizeImageUrl(pv.src || '');
        if (safeSrc) {
            const img = doc.createElement('img');
            if (img) {
                safeSetAttr(img, 'src', safeSrc);
                safeSetAttr(img, 'alt', '');
                safeSetAttr(img, 'decoding', 'async');
                safeSetAttr(img, 'draggable', 'false');
                try {
                    img.draggable = false;
                } catch {}
                if (typeof wrap.appendChild === 'function') wrap.appendChild(img);
                return wrap;
            }
        }
    }

    if (pv?.kind === 'svg' && pv.svgTree) {
        const svgEl = buildSvgDomFromAst(doc, pv.svgTree, 0);
        if (svgEl) {
            safeSetAttr(svgEl, 'aria-hidden', 'true');
            safeSetAttr(svgEl, 'focusable', 'false');
            if (typeof wrap.appendChild === 'function') wrap.appendChild(svgEl);
            return wrap;
        }
    }

    if (pv?.kind === 'fa' && pv.faClass) {
        const safeFa = sanitizeFaClasses(String(pv.faClass).split(/\s+/));
        if (safeFa) {
            const icon = doc.createElement('i');
            if (icon) {
                try {
                    icon.className = safeFa;
                } catch {}
                safeSetAttr(icon, 'aria-hidden', 'true');
                if (typeof wrap.appendChild === 'function') wrap.appendChild(icon);
                return wrap;
            }
        }
    }

    if (pv?.kind === 'bg' && safeBgImage) {
        if (typeof pv.glyph === 'string' && pv.glyph.trim()) {
            try {
                wrap.textContent = pv.glyph.trim();
            } catch {}
        }
        return wrap;
    }

    const glyph = (typeof pv?.glyph === 'string' && pv.glyph.trim())
        ? pv.glyph.trim()
        : extractMonogram(fallbackLabel);
    try {
        wrap.textContent = glyph;
    } catch {}
    return wrap;
}

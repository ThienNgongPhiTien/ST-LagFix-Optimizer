// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */

export const COMPANION_WINDOW_SIZE = 20;
export const COMPANION_STREAM_INTERVAL_MS = 180;

const ROUTE_LITE_PAGE = '/api/plugins/st-lagfix-server/lite';
const ROUTE_IMG_PROXY = '/api/plugins/st-lagfix-server/img-proxy';
const ROUTE_LITE_HOST_REGISTER = '/api/plugins/st-lagfix-server/lite-host-register';
const ROUTE_LITE_HOST_EVENTS = '/api/plugins/st-lagfix-server/lite-host-events';
const ROUTE_LITE_HOST_STATE = '/api/plugins/st-lagfix-server/lite-host-state';
const ROUTE_LITE_HOST_DELTA = '/api/plugins/st-lagfix-server/lite-host-delta';
const ROUTE_LITE_HOST_MEDIA = '/api/plugins/st-lagfix-server/lite-host-media';
const ROUTE_LITE_HOST_ROTATE = '/api/plugins/st-lagfix-server/lite-host-rotate';
const ROUTE_LITE_HOST_REVOKE = '/api/plugins/st-lagfix-server/lite-host-revoke';

const LOCK_NAME = 'st_lagfix_companion_host';
const INLINE_BASE64_MAX_BYTES = 24 * 1024;
const MAX_UPLOAD_BASE64_BYTES = 8 * 1024 * 1024;
const MVU_MAX_DEPTH = 5;
const MVU_MAX_BYTES = 32 * 1024;
const MAX_CHARS_LIST = 300;
const MAX_QR_ITEMS = 40;
const MAX_CHOICE_ITEMS = 24;
const MEDIA_CACHE_MAX_ENTRIES = 32;
const CANVAS_MAX_WIDTH = 768;

const IFRAME_PLACEHOLDER_TEXT = 'Khung tương tác nặng — mở trên PC hoặc ST đầy đủ';
const SVG_BLOCKED_BADGE_HTML = '<span class="lt-img-note">[Ảnh SVG bị chặn]</span>';
const LARGE_IMG_FALLBACK_HTML = '<span class="lt-img-note">[Ảnh nhúng lớn — xem trên PC]</span>';

const LOCAL_IMG_ROOTS = Object.freeze([
    '/user/images/',
    '/backgrounds/',
    '/characters/',
    '/User Avatars/',
    '/User%20Avatars/',
]);

const SKIP_PROXY_EXT_RE = /\.(?:gif|apng|mp4|webm|svg|svgz)(?:[?#].*)?$/i;
const RASTER_DATA_URI_RE = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([\s\S]+)$/i;
const SVG_DATA_URI_RE = /^data:image\/svg\+xml\b/i;

const FORBIDDEN_SUBTREE_TAGS = new Set([
    'script',
    'object',
    'embed',
    'frame',
    'frameset',
    'applet',
    'base',
    'meta',
    'link',
    'noscript',
    'style',
    'svg',
    'math',
    'form',
    'input',
    'textarea',
    'select',
]);

const VOID_HTML_TAGS = new Set([
    'area',
    'base',
    'br',
    'col',
    'embed',
    'frame',
    'hr',
    'img',
    'input',
    'link',
    'meta',
    'param',
    'source',
    'track',
    'wbr',
]);

const HOST_POST_ROUTES = new Set([
    ROUTE_LITE_HOST_REGISTER,
    ROUTE_LITE_HOST_STATE,
    ROUTE_LITE_HOST_DELTA,
    ROUTE_LITE_HOST_MEDIA,
    ROUTE_LITE_HOST_ROTATE,
    ROUTE_LITE_HOST_REVOKE,
]);

const URL_ATTRS = new Set([
    'href',
    'src',
    'xlink:href',
    'action',
    'poster',
    'background',
    'cite',
    'data',
]);

const BLOCKED_MVU_KEYS = new Set([
    '$meta',
    '__proto__',
    'constructor',
    'prototype',
    'mqzn_chat_data',
]);

const ST_HOST_EVENTS = Object.freeze([
    'STREAM_TOKEN_RECEIVED',
    'MESSAGE_RECEIVED',
    'MESSAGE_SENT',
    'CHARACTER_MESSAGE_RENDERED',
    'USER_MESSAGE_RENDERED',
    'MESSAGE_SWIPED',
    'MESSAGE_EDITED',
    'MESSAGE_UPDATED',
    'MESSAGE_DELETED',
    'CHAT_CHANGED',
    'GENERATION_STARTED',
    'GENERATION_STOPPED',
    'GENERATION_ENDED',
]);

/**
 * @typedef {{ placeholderId: string, dataUri: string, mime: string }} Base64Candidate
 */

/**
 * @typedef {{ html: string, strippedIframes: number, base64Candidates: Base64Candidate[] }} SanitizeResult
 */

/**
 * @typedef {{
 *   state: 'idle' | 'starting' | 'standby' | 'active' | 'other_tab' | 'replaced' | 'error',
 *   running: boolean,
 *   connected: boolean,
 *   clientCount: number,
 *   hostId: string | null,
 *   pairToken: string | null,
 *   pin: string | null,
 *   pinRequired: boolean,
 *   expiresAt: number,
 *   epoch: number,
 *   litePath: string,
 *   listenersAttached: boolean,
 *   lastError: string | null,
 * }} CompanionHostStatus
 */

const utf8Encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

/**
 * Computes UTF-8 byte length in both browser and Node environments.
 * @param {string} str
 * @returns {number}
 */
function utf8ByteLength(str) {
    if (utf8Encoder) return utf8Encoder.encode(str).byteLength;
    return unescape(encodeURIComponent(str)).length;
}

/**
 * Strips ASCII control characters (0x00-0x1F, 0x7F) and trims whitespace.
 * @param {unknown} raw
 * @returns {string}
 */
function stripControlChars(raw) {
    const str = String(raw ?? '');
    let out = '';
    for (let i = 0; i < str.length; i++) {
        const code = str.charCodeAt(i);
        if (code > 31 && code !== 127) out += str[i];
    }
    return out.trim();
}

/**
 * @param {unknown} raw
 * @returns {string}
 */
function escapeHtmlText(raw) {
    return String(raw ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

/**
 * @param {unknown} raw
 * @returns {string}
 */
function escapeHtmlAttr(raw) {
    return String(raw ?? '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

/**
 * @param {string} str
 * @returns {string}
 */
function decodeBasicEntities(str) {
    return str
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&amp;/gi, '&');
}

/**
 * @param {string} rawUrl
 * @param {boolean} [allowData]
 * @returns {boolean}
 */
function isDangerousUrl(rawUrl, allowData = false) {
    const clean = stripControlChars(rawUrl).toLowerCase();
    if (clean.startsWith('javascript:') || clean.startsWith('vbscript:')) return true;
    if (!allowData && clean.startsWith('data:')) return true;
    return clean.startsWith('data:text/html');
}

/**
 * @param {string} rawStyle
 * @returns {string}
 */
function sanitizeInlineStyle(rawStyle) {
    const parts = String(rawStyle || '').split(';');
    /** @type {string[]} */
    const kept = [];
    for (const part of parts) {
        const idx = part.indexOf(':');
        if (idx === -1) continue;
        const prop = part.slice(0, idx).trim().toLowerCase();
        const val = part.slice(idx + 1).trim();
        if (!prop || !val) continue;
        if (/expression\s*\(|javascript:|vbscript:|data:|url\s*\(|@import|behavior\s*:|-moz-binding|[\\{}<>]|\/\*/i.test(val)) {
            continue;
        }
        kept.push(`${prop}:${val}`);
    }
    return kept.join(';');
}

/**
 * Computes a fast 32-bit FNV-1a hash string over the full input.
 * @param {string} str
 * @returns {string}
 */
function fnv1aHash(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(36);
}

/**
 * @param {string} b64Body
 * @returns {number}
 */
function estimateBase64DecodedBytes(b64Body) {
    const clean = b64Body.replace(/\s+/g, '');
    if (!clean) return 0;
    const pad = clean.endsWith('==') ? 2 : (clean.endsWith('=') ? 1 : 0);
    return Math.max(0, Math.floor((clean.length * 3) / 4) - pad);
}

/**
 * Rewrites eligible local SillyTavern image paths to the v10 img-proxy endpoint.
 * @param {string} rawSrc
 * @param {number} [width]
 * @returns {string}
 */
function rewriteLocalStImageUrl(rawSrc, width = 768) {
    const trimmed = stripControlChars(rawSrc);
    if (!trimmed) return '';
    if (trimmed.startsWith(`${ROUTE_IMG_PROXY}?`)) return trimmed;
    const pathOnly = trimmed.split(/[?#]/, 1)[0];
    if (SKIP_PROXY_EXT_RE.test(pathOnly)) return trimmed;
    for (const root of LOCAL_IMG_ROOTS) {
        if (pathOnly.startsWith(root)) {
            return `${ROUTE_IMG_PROXY}?src=${encodeURIComponent(pathOnly)}&w=${width}`;
        }
    }
    return trimmed;
}

/**
 * Builds a character avatar URL routed through img-proxy for static rasters.
 * @param {string} avatarName
 * @returns {string}
 */
function buildCharAvatarUrl(avatarName) {
    const clean = stripControlChars(avatarName);
    if (!clean) return '';
    const relPath = clean.startsWith('/characters/') ? clean : `/characters/${clean}`;
    return rewriteLocalStImageUrl(relPath, 128);
}

/**
 * Classifies an <img> src attribute into keep/placeholder/svg-blocked/drop.
 * @param {string} rawSrc
 * @param {Base64Candidate[]} candidates
 * @param {((src: string, defaultRewritten: string) => string | null | undefined) | undefined} rewriteImgSrc
 * @returns {{ action: 'keep', src: string } | { action: 'placeholder', placeholderId: string } | { action: 'svg_blocked' } | { action: 'drop' }}
 */
function classifyImgSrc(rawSrc, candidates, rewriteImgSrc) {
    const clean = stripControlChars(rawSrc);
    if (!clean) return { action: 'drop' };
    if (isDangerousUrl(clean, true)) return { action: 'drop' };
    if (SVG_DATA_URI_RE.test(clean)) return { action: 'svg_blocked' };

    const rasterMatch = clean.match(RASTER_DATA_URI_RE);
    if (rasterMatch) {
        const mime = rasterMatch[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : rasterMatch[1].toLowerCase();
        const decodedBytes = estimateBase64DecodedBytes(rasterMatch[2]);
        if (decodedBytes <= INLINE_BASE64_MAX_BYTES) {
            return { action: 'keep', src: clean };
        }
        const placeholderId = `b64_${candidates.length + 1}`;
        candidates.push({ placeholderId, dataUri: clean, mime });
        return { action: 'placeholder', placeholderId };
    }

    if (/^data:/i.test(clean)) {
        return { action: 'drop' };
    }

    let finalSrc = rewriteLocalStImageUrl(clean, 768);
    if (typeof rewriteImgSrc === 'function') {
        const custom = rewriteImgSrc(clean, finalSrc);
        if (typeof custom === 'string' && custom.trim() && !isDangerousUrl(custom, true)) {
            finalSrc = custom.trim();
        }
    }
    return { action: 'keep', src: finalSrc };
}

/**
 * Sanitizes parsed DOM nodes recursively and emits clean HTML.
 * @param {ArrayLike<any>} nodes
 * @param {{ strippedIframes: number, base64Candidates: Base64Candidate[], rewriteImgSrc?: ((src: string, defaultRewritten: string) => string | null | undefined) }} state
 * @param {number} depth
 * @returns {string}
 */
function serializeSanitizedDomNodes(nodes, state, depth) {
    if (!nodes || depth > 48) return '';
    let out = '';
    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        if (!node) continue;
        if (node.nodeType === 3) {
            out += escapeHtmlText(node.nodeValue || '');
            continue;
        }
        if (node.nodeType !== 1) continue;
        const tag = String(node.tagName || '').toLowerCase();
        if (!tag) continue;
        if (tag === 'iframe') {
            state.strippedIframes += 1;
            out += `<div data-st-lite-stripped="iframe">${IFRAME_PLACEHOLDER_TEXT}</div>`;
            continue;
        }
        if (FORBIDDEN_SUBTREE_TAGS.has(tag)) continue;

        /** @type {Array<[string, string]>} */
        const attrs = [];
        const rawAttrs = node.attributes || [];
        let imgSrc = '';
        for (let a = 0; a < rawAttrs.length; a++) {
            const attrObj = rawAttrs[a];
            if (!attrObj) continue;
            const name = String(attrObj.name || '').toLowerCase();
            const val = String(attrObj.value ?? '');
            if (!name || name.startsWith('on') || name === 'srcdoc' || name === 'formaction') continue;
            if (tag === 'img' && name === 'src') {
                imgSrc = val;
                continue;
            }
            if (tag === 'img' && name === 'srcset') continue;
            if (URL_ATTRS.has(name) && isDangerousUrl(val)) continue;
            if (name === 'style') {
                const safeCss = sanitizeInlineStyle(val);
                if (safeCss) attrs.push(['style', safeCss]);
                continue;
            }
            attrs.push([name, val]);
        }

        if (tag === 'img') {
            const verdict = classifyImgSrc(imgSrc, state.base64Candidates, state.rewriteImgSrc);
            if (verdict.action === 'drop') continue;
            if (verdict.action === 'svg_blocked') {
                out += SVG_BLOCKED_BADGE_HTML;
                continue;
            }
            if (verdict.action === 'placeholder') {
                attrs.push(['data-st-b64-slot', verdict.placeholderId]);
            } else {
                attrs.unshift(['src', verdict.src]);
            }
        }

        const attrStr = attrs.length > 0
            ? ' ' + attrs.map(([k, v]) => `${k}="${escapeHtmlAttr(v)}"`).join(' ')
            : '';
        if (VOID_HTML_TAGS.has(tag)) {
            out += `<${tag}${attrStr}>`;
        } else {
            out += `<${tag}${attrStr}>${serializeSanitizedDomNodes(node.childNodes || [], state, depth + 1)}</${tag}>`;
        }
    }
    return out;
}

/**
 * Parses attributes from a raw HTML start-tag body.
 * @param {string} rawAttrStr
 * @returns {Array<[string, string]>}
 */
function parseTagAttributes(rawAttrStr) {
    /** @type {Array<[string, string]>} */
    const attrs = [];
    const attrRe = /([^\s"'=<>`/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let m;
    while ((m = attrRe.exec(rawAttrStr)) !== null) {
        const name = m[1].toLowerCase();
        const rawVal = m[2] ?? m[3] ?? m[4] ?? '';
        attrs.push([name, decodeBasicEntities(rawVal)]);
    }
    return attrs;
}

/**
 * Pure-JS fallback HTML sanitizer for headless environments without DOMParser.
 * @param {string} html
 * @param {{ strippedIframes: number, base64Candidates: Base64Candidate[], rewriteImgSrc?: ((src: string, defaultRewritten: string) => string | null | undefined) }} state
 * @returns {string}
 */
function sanitizeHtmlStringFallback(html, state) {
    let out = '';
    let idx = 0;
    const len = html.length;
    /** @type {string[]} */
    const dropStack = [];
    let insideIframeDepth = 0;

    while (idx < len) {
        const lt = html.indexOf('<', idx);
        if (lt === -1) {
            if (dropStack.length === 0 && insideIframeDepth === 0) {
                out += html.slice(idx);
            }
            break;
        }
        if (lt > idx && dropStack.length === 0 && insideIframeDepth === 0) {
            out += html.slice(idx, lt);
        }

        if (html.startsWith('<!--', lt)) {
            const endComment = html.indexOf('-->', lt + 4);
            idx = endComment === -1 ? len : endComment + 3;
            continue;
        }

        let gt = -1;
        let quote = '';
        for (let p = lt + 1; p < len; p++) {
            const ch = html[p];
            if (quote) {
                if (ch === quote) quote = '';
            } else if (ch === '"' || ch === "'") {
                quote = ch;
            } else if (ch === '>') {
                gt = p;
                break;
            }
        }
        if (gt === -1) {
            if (dropStack.length === 0 && insideIframeDepth === 0) {
                out += escapeHtmlText(html.slice(lt));
            }
            break;
        }

        const token = html.slice(lt + 1, gt).trim();
        idx = gt + 1;
        if (!token || token.startsWith('!') || token.startsWith('?')) continue;

        const isClosing = token.startsWith('/');
        const cleanToken = isClosing ? token.slice(1).trim() : token;
        const nameMatch = cleanToken.match(/^([a-zA-Z][a-zA-Z0-9:-]*)/);
        if (!nameMatch) continue;
        const tag = nameMatch[1].toLowerCase();
        const rest = cleanToken.slice(nameMatch[0].length);
        const selfClosing = !isClosing && /\/\s*$/.test(rest);
        const attrBody = selfClosing ? rest.replace(/\/\s*$/, '') : rest;

        if (isClosing) {
            if (tag === 'iframe' && insideIframeDepth > 0) {
                insideIframeDepth -= 1;
                continue;
            }
            if (dropStack.length > 0) {
                const topIdx = dropStack.lastIndexOf(tag);
                if (topIdx !== -1) dropStack.splice(topIdx);
                continue;
            }
            if (insideIframeDepth === 0 && !FORBIDDEN_SUBTREE_TAGS.has(tag) && !VOID_HTML_TAGS.has(tag)) {
                out += `</${tag}>`;
            }
            continue;
        }

        if (dropStack.length > 0) {
            if (FORBIDDEN_SUBTREE_TAGS.has(tag) && !selfClosing && !VOID_HTML_TAGS.has(tag)) {
                dropStack.push(tag);
            }
            continue;
        }

        if (insideIframeDepth > 0) {
            if (tag === 'iframe' && !selfClosing) insideIframeDepth += 1;
            continue;
        }

        if (tag === 'iframe') {
            state.strippedIframes += 1;
            out += `<div data-st-lite-stripped="iframe">${IFRAME_PLACEHOLDER_TEXT}</div>`;
            if (!selfClosing) insideIframeDepth += 1;
            continue;
        }

        if (FORBIDDEN_SUBTREE_TAGS.has(tag)) {
            if (!selfClosing && !VOID_HTML_TAGS.has(tag)) {
                dropStack.push(tag);
            }
            continue;
        }

        const rawAttrs = parseTagAttributes(attrBody);
        /** @type {Array<[string, string]>} */
        const keptAttrs = [];
        let imgSrc = '';
        for (const [name, val] of rawAttrs) {
            if (!name || name.startsWith('on') || name === 'srcdoc' || name === 'formaction') continue;
            if (tag === 'img' && name === 'src') {
                imgSrc = val;
                continue;
            }
            if (tag === 'img' && name === 'srcset') continue;
            if (URL_ATTRS.has(name) && isDangerousUrl(val)) continue;
            if (name === 'style') {
                const safeCss = sanitizeInlineStyle(val);
                if (safeCss) keptAttrs.push(['style', safeCss]);
                continue;
            }
            keptAttrs.push([name, val]);
        }

        if (tag === 'img') {
            const verdict = classifyImgSrc(imgSrc, state.base64Candidates, state.rewriteImgSrc);
            if (verdict.action === 'drop') continue;
            if (verdict.action === 'svg_blocked') {
                out += SVG_BLOCKED_BADGE_HTML;
                continue;
            }
            if (verdict.action === 'placeholder') {
                keptAttrs.push(['data-st-b64-slot', verdict.placeholderId]);
            } else {
                keptAttrs.unshift(['src', verdict.src]);
            }
        }

        const attrStr = keptAttrs.length > 0
            ? ' ' + keptAttrs.map(([k, v]) => `${k}="${escapeHtmlAttr(v)}"`).join(' ')
            : '';
        out += `<${tag}${attrStr}>`;
    }

    return out;
}

/**
 * Layer-1 PC sanitizer for Lite Companion messages: strips scripts/forms/SVGs/event handlers,
 * replaces iframes with lightweight chips, proxies local ST images, blocks SVG data URIs,
 * and splits raster base64 images > 24 KB into async upload placeholders.
 * @param {unknown} rawHtml
 * @param {{
 *   doc?: any,
 *   DOMPurify?: any,
 *   rewriteImgSrc?: (src: string, defaultRewritten: string) => string | null | undefined,
 * }} [options]
 * @returns {SanitizeResult}
 */
export function sanitizeForLite(rawHtml, { doc, DOMPurify, rewriteImgSrc } = {}) {
    if (rawHtml === null || rawHtml === undefined) {
        return { html: '', strippedIframes: 0, base64Candidates: [] };
    }
    let input = String(rawHtml);
    if (!input) {
        return { html: '', strippedIframes: 0, base64Candidates: [] };
    }

    if (DOMPurify && typeof DOMPurify.sanitize === 'function') {
        input = String(DOMPurify.sanitize(input, {
            ADD_TAGS: ['iframe'],
            FORBID_TAGS: [...FORBIDDEN_SUBTREE_TAGS],
            FORBID_ATTR: ['srcdoc', 'formaction'],
        }) ?? '');
    }

    const state = {
        strippedIframes: 0,
        /** @type {Base64Candidate[]} */
        base64Candidates: [],
        rewriteImgSrc,
    };

    const ParserCtor = doc?.defaultView?.DOMParser
        ?? (typeof globalThis !== 'undefined' ? /** @type {any} */ (globalThis).DOMParser : undefined);

    if (typeof ParserCtor === 'function') {
        try {
            const parsedDoc = new ParserCtor().parseFromString(input, 'text/html');
            if (parsedDoc?.body?.childNodes) {
                const html = serializeSanitizedDomNodes(parsedDoc.body.childNodes, state, 0);
                return { html, strippedIframes: state.strippedIframes, base64Candidates: state.base64Candidates };
            }
        } catch {
            // Fall through to template/string sanitizer
        }
    }

    if (doc && typeof doc.createElement === 'function') {
        try {
            const tpl = doc.createElement('template');
            if (tpl && tpl.content && 'innerHTML' in tpl) {
                tpl.innerHTML = input;
                const html = serializeSanitizedDomNodes(tpl.content.childNodes || [], state, 0);
                return { html, strippedIframes: state.strippedIframes, base64Candidates: state.base64Candidates };
            }
        } catch {
            // Fall through to string sanitizer
        }
    }

    const html = sanitizeHtmlStringFallback(input, state);
    return { html, strippedIframes: state.strippedIframes, base64Candidates: state.base64Candidates };
}

/**
 * Recursively prunes internal/prototype keys and caps nesting depth.
 * @param {any} value
 * @param {number} depth
 * @param {number} maxDepth
 * @param {WeakSet<object>} seen
 * @returns {any}
 */
function pruneMvuValue(value, depth, maxDepth, seen) {
    if (value === null || value === undefined) return value;
    const t = typeof value;
    if (t === 'string' || t === 'number' || t === 'boolean') return value;
    if (t !== 'object') return undefined;
    if (depth >= maxDepth) return undefined;
    if (seen.has(value)) return undefined;
    seen.add(value);

    try {
        if (Array.isArray(value)) {
            /** @type {any[]} */
            const arrOut = [];
            for (let i = 0; i < value.length; i++) {
                const item = pruneMvuValue(value[i], depth + 1, maxDepth, seen);
                if (item !== undefined) arrOut.push(item);
            }
            return arrOut;
        }

        /** @type {Record<string, any>} */
        const objOut = {};
        for (const key of Object.keys(value)) {
            if (!key || key.startsWith('$') || key.startsWith('_') || BLOCKED_MVU_KEYS.has(key)) {
                continue;
            }
            const cleaned = pruneMvuValue(value[key], depth + 1, maxDepth, seen);
            if (cleaned !== undefined) {
                objOut[key] = cleaned;
            }
        }
        return objOut;
    } finally {
        seen.delete(value);
    }
}

/**
 * Truncates oversized strings/arrays in-place when MVU data exceeds the byte cap.
 * @param {any} node
 * @param {number} maxStrLen
 * @param {number} maxArrLen
 * @returns {any}
 */
function shrinkMvuStringsAndArrays(node, maxStrLen, maxArrLen) {
    if (typeof node === 'string') {
        return node.length > maxStrLen ? `${node.slice(0, maxStrLen)}…` : node;
    }
    if (Array.isArray(node)) {
        return node.slice(0, maxArrLen).map((item) => shrinkMvuStringsAndArrays(item, maxStrLen, maxArrLen));
    }
    if (node && typeof node === 'object') {
        /** @type {Record<string, any>} */
        const out = {};
        for (const k of Object.keys(node)) {
            out[k] = shrinkMvuStringsAndArrays(node[k], maxStrLen, maxArrLen);
        }
        return out;
    }
    return node;
}

/**
 * Progressively trims MVU object so its UTF-8 JSON serialization stays <= MVU_MAX_BYTES.
 * @param {Record<string, any>} rawObj
 * @returns {Record<string, any>}
 */
function capMvuPayloadBytes(rawObj) {
    let current = pruneMvuValue(rawObj, 0, MVU_MAX_DEPTH, new WeakSet()) || {};
    if (utf8ByteLength(JSON.stringify(current)) <= MVU_MAX_BYTES) {
        return current;
    }

    for (let depth = MVU_MAX_DEPTH - 1; depth >= 1; depth--) {
        const shallow = pruneMvuValue(rawObj, 0, depth, new WeakSet()) || {};
        if (Object.keys(shallow).length > 0 && utf8ByteLength(JSON.stringify(shallow)) <= MVU_MAX_BYTES) {
            return shallow;
        }
    }

    current = shrinkMvuStringsAndArrays(current, 256, 32);
    if (utf8ByteLength(JSON.stringify(current)) <= MVU_MAX_BYTES) {
        return current;
    }

    const keys = Object.keys(current);
    while (keys.length > 0 && utf8ByteLength(JSON.stringify(current)) > MVU_MAX_BYTES) {
        let largestKey = keys[0];
        let largestSize = -1;
        for (const k of keys) {
            const sz = utf8ByteLength(JSON.stringify(current[k]));
            if (sz > largestSize) {
                largestSize = sz;
                largestKey = k;
            }
        }
        delete current[largestKey];
        const idx = keys.indexOf(largestKey);
        if (idx !== -1) keys.splice(idx, 1);
    }
    return current;
}

/**
 * Scans chat backwards for the newest non-empty MVU stat_data (with chatMetadata fallback),
 * pruning internal keys and capping depth <= 5 and serialized size <= 32 KB.
 * @param {any[] | null | undefined} chat
 * @param {Record<string, any> | null | undefined} chatMetadata
 * @returns {{ floorIndex: number, data: Record<string, any> } | null}
 */
export function extractMvuSnapshot(chat, chatMetadata) {
    if (Array.isArray(chat)) {
        for (let i = chat.length - 1; i >= 0; i--) {
            const msg = chat[i];
            if (!msg || typeof msg !== 'object') continue;
            const swipeId = Number.isInteger(msg.swipe_id) ? msg.swipe_id : 0;
            const candidate = msg.variables?.[swipeId]?.stat_data;
            if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
                const capped = capMvuPayloadBytes(candidate);
                if (Object.keys(capped).length > 0) {
                    return { floorIndex: i, data: capped };
                }
            }
        }
    }

    const metaStat = chatMetadata?.variables?.stat_data;
    if (metaStat && typeof metaStat === 'object' && !Array.isArray(metaStat)) {
        const capped = capMvuPayloadBytes(metaStat);
        if (Object.keys(capped).length > 0) {
            return { floorIndex: -1, data: capped };
        }
    }

    const metaVars = chatMetadata?.variables;
    if (metaVars && typeof metaVars === 'object' && !Array.isArray(metaVars)) {
        const capped = capMvuPayloadBytes(metaVars);
        if (Object.keys(capped).length > 0) {
            return { floorIndex: -1, data: capped };
        }
    }

    return null;
}

/**
 * @param {any} el
 * @returns {boolean}
 */
function isElementVisible(el) {
    if (!el) return false;
    if (el.hidden) return false;
    if (el.classList?.contains?.('qr--hidden')) return false;
    if (el.style?.display === 'none' || el.style?.visibility === 'hidden') return false;
    return true;
}

/**
 * @param {any} el
 * @returns {boolean}
 */
function isIgnoredChoiceElement(el) {
    if (!isElementVisible(el)) return true;
    if (typeof el.closest === 'function') {
        if (el.closest('.mes_buttons') || el.closest('.code-copy') || el.closest('.code-copy-btn')) {
            return true;
        }
    }
    const cls = String(el.getAttribute?.('class') || el.className || '').toLowerCase();
    if (cls.includes('copy') || cls.includes('mes_button')) return true;
    const action = String(el.getAttribute?.('data-action') || '').toLowerCase();
    if (action === 'copy') return true;
    return false;
}

/**
 * @param {any} doc
 * @returns {any[]}
 */
function queryVisibleQrElements(doc) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return [];
    const raw = doc.querySelectorAll('#qr--bar .qr--button:not(.qr--hidden), #qr--popout .qr--button:not(.qr--hidden)');
    /** @type {any[]} */
    const visible = [];
    for (let i = 0; i < raw.length && visible.length < MAX_QR_ITEMS; i++) {
        const btn = raw[i];
        if (!isElementVisible(btn)) continue;
        const label = String(btn.textContent || '').trim();
        const title = String(btn.getAttribute?.('title') || '').trim();
        if (!label && !title) continue;
        visible.push(btn);
    }
    return visible;
}

/**
 * @param {any} doc
 * @returns {any[]}
 */
function queryLastMessageChoiceElements(doc) {
    if (!doc) return [];
    let mesText = null;
    if (typeof doc.querySelectorAll === 'function') {
        const allMes = doc.querySelectorAll('#chat > .mes');
        if (allMes && allMes.length > 0) {
            const lastMes = allMes[allMes.length - 1];
            mesText = lastMes?.querySelector?.('.mes_text') || null;
        }
    }
    if (!mesText && typeof doc.querySelector === 'function') {
        mesText = doc.querySelector('#chat > .mes:last-of-type .mes_text');
    }
    if (!mesText || typeof mesText.querySelectorAll !== 'function') return [];

    const raw = mesText.querySelectorAll('button, [data-choice], [role="button"]');
    /** @type {any[]} */
    const out = [];
    for (let i = 0; i < raw.length && out.length < MAX_CHOICE_ITEMS; i++) {
        const el = raw[i];
        if (isIgnoredChoiceElement(el)) continue;
        const label = String(el.textContent || '').trim();
        if (!label) continue;
        out.push(el);
    }
    return out;
}

/**
 * Reads visible Quick Reply buttons and interactive choice buttons from the latest message.
 * @param {any} doc
 * @returns {{ quickReplies: Array<{ idx: number, label: string, title: string }>, choices: Array<{ idx: number, label: string }> }}
 */
export function extractQuickRepliesAndChoices(doc) {
    const qrEls = queryVisibleQrElements(doc);
    const quickReplies = qrEls.map((btn, idx) => {
        const title = String(btn.getAttribute?.('title') || '').trim();
        const label = String(btn.textContent || '').trim() || title;
        return { idx, label, title };
    });

    const choiceEls = queryLastMessageChoiceElements(doc);
    const choices = choiceEls.map((el, idx) => ({
        idx,
        label: String(el.textContent || '').trim(),
    }));

    return { quickReplies, choices };
}

/**
 * Attempts optional browser-side canvas WebP downscale for large static raster data URIs.
 * @param {string} dataUri
 * @param {string} mime
 * @param {any} win
 * @param {any} doc
 * @returns {Promise<{ base64: string, mime: string }>}
 */
async function maybeDownscaleBase64InBrowser(dataUri, mime, win, doc) {
    if (mime === 'image/gif' || !win?.Image || !doc?.createElement) {
        return { base64: dataUri, mime };
    }
    try {
        /** @type {any} */
        const img = await new Promise((resolve, reject) => {
            const el = new win.Image();
            el.addEventListener('load', () => resolve(el), { once: true });
            el.addEventListener('error', () => reject(new Error('Image decode failed')), { once: true });
            el.src = dataUri;
        });
        const origW = Number(img.naturalWidth || img.width) || 0;
        const origH = Number(img.naturalHeight || img.height) || 0;
        if (origW <= 0 || origH <= 0) return { base64: dataUri, mime };
        const scale = origW > CANVAS_MAX_WIDTH ? (CANVAS_MAX_WIDTH / origW) : 1;
        const targetW = Math.max(1, Math.round(origW * scale));
        const targetH = Math.max(1, Math.round(origH * scale));
        const canvas = doc.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx2d = canvas.getContext?.('2d');
        if (!ctx2d || typeof canvas.toDataURL !== 'function') return { base64: dataUri, mime };
        ctx2d.drawImage(img, 0, 0, targetW, targetH);
        const webpUri = String(canvas.toDataURL('image/webp', 0.84) || '');
        if (webpUri.startsWith('data:image/webp;base64,') && webpUri.length < dataUri.length) {
            return { base64: webpUri, mime: 'image/webp' };
        }
    } catch {
        // Fallback to original raster bytes
    }
    return { base64: dataUri, mime };
}

/**
 * Replaces a base64 placeholder slot in sanitized HTML with either an uploaded URL or fallback badge.
 * @param {string} html
 * @param {string} placeholderId
 * @param {string | null} resolvedUrl
 * @returns {string}
 */
function replaceBase64Placeholder(html, placeholderId, resolvedUrl) {
    const escapedId = placeholderId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (resolvedUrl) {
        const attrRe = new RegExp(`data-st-b64-slot="${escapedId}"`, 'g');
        return html.replace(attrRe, () => `src="${escapeHtmlAttr(resolvedUrl)}"`);
    }
    const imgTagRe = new RegExp(`<img\\b[^>]*\\bdata-st-b64-slot="${escapedId}"[^>]*\\/?>`, 'gi');
    return html.replace(imgTagRe, LARGE_IMG_FALLBACK_HTML);
}

/**
 * Formats message text via ST's messageFormatting when available, escaping HTML otherwise.
 * @param {any} ctx
 * @param {string} text
 * @param {string} name
 * @param {boolean} isSystem
 * @param {boolean} isUser
 * @param {number} idx
 * @param {boolean} isReasoning
 * @returns {string}
 */
function formatViaSt(ctx, text, name, isSystem, isUser, idx, isReasoning) {
    if (typeof ctx?.messageFormatting === 'function') {
        try {
            return String(ctx.messageFormatting(text, name, isSystem, isUser, idx, {}, isReasoning) ?? '');
        } catch {
            // Fallback to escaped text
        }
    }
    return `<p>${escapeHtmlText(text)}</p>`;
}

/**
 * @param {any} ctx
 * @returns {string}
 */
function getChatId(ctx) {
    return String(ctx?.getCurrentChatId?.() ?? ctx?.chatId ?? '');
}

/**
 * Creates the PC Host Bridge controller for Lite Companion.
 * Creating the controller has zero side effects (0 network calls, 0 timers, 0 locks, 0 ST listeners).
 * @param {{
 *   win?: any,
 *   doc?: any,
 *   fetchFn?: Function,
 *   EventSourceCtor?: any,
 *   getContextFn?: () => any,
 *   nowFn?: () => number,
 *   streamIntervalMs?: number,
 *   graceDisconnectMs?: number,
 *   heartbeatMs?: number,
 * }} [options]
 */
export function createCompanionHost({
    win = typeof window !== 'undefined' ? window : undefined,
    doc = typeof document !== 'undefined' ? document : undefined,
    fetchFn = typeof fetch !== 'undefined' ? fetch : undefined,
    EventSourceCtor = typeof EventSource !== 'undefined' ? EventSource : undefined,
    getContextFn = undefined,
    nowFn = () => Date.now(),
    streamIntervalMs = COMPANION_STREAM_INTERVAL_MS,
    graceDisconnectMs = 15_000,
    heartbeatMs = 20_000,
} = {}) {
    /** @type {CompanionHostStatus} */
    const status = {
        state: 'idle',
        running: false,
        connected: false,
        clientCount: 0,
        hostId: null,
        pairToken: null,
        pin: null,
        pinRequired: false,
        expiresAt: 0,
        epoch: 0,
        litePath: ROUTE_LITE_PAGE,
        listenersAttached: false,
        lastError: null,
    };

    /** @type {Set<(st: CompanionHostStatus) => void>} */
    const subscribers = new Set();
    /** @type {Array<{ eventName: string, handler: Function }>} */
    let attachedStListeners = [];
    /** @type {any} */
    let hostEs = null;
    /** @type {(() => void) | null} */
    let releaseWebLock = null;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let graceTimer = null;
    /** @type {ReturnType<typeof setInterval> | null} */
    let heartbeatTimer = null;
    /** @type {Map<string, string>} */
    const uploadedMediaCache = new Map();

    let cachedCsrfToken = '';
    let lastHostPostAt = 0;
    let isGeneratingLocal = false;
    let streamSeq = 0;
    let lastDeltaAt = 0;
    let lastMvuJson = '';
    let snapshotFlushQueued = false;
    let runGeneration = 0;
    /** @type {Promise<CompanionHostStatus> | null} */
    let startPromise = null;

    /** @returns {any} */
    function resolveContext() {
        if (typeof getContextFn === 'function') return getContextFn();
        return win?.SillyTavern?.getContext?.() ?? /** @type {any} */ (globalThis)?.SillyTavern?.getContext?.() ?? null;
    }

    /** @returns {any} */
    function resolveDOMPurify() {
        return win?.DOMPurify ?? /** @type {any} */ (globalThis)?.DOMPurify ?? undefined;
    }

    /** @returns {CompanionHostStatus} */
    function getStatus() {
        return { ...status };
    }

    function notifySubscribers() {
        const snap = getStatus();
        for (const cb of Array.from(subscribers)) {
            try {
                cb(snap);
            } catch {
                // Keep status bus isolated from subscriber errors
            }
        }
    }

    /**
     * @param {any} ctx
     * @param {boolean} [preferCachedCsrf]
     * @returns {Promise<Record<string, string>>}
     */
    async function buildPostHeaders(ctx, preferCachedCsrf = false) {
        /** @type {Record<string, string>} */
        const headers = { 'Content-Type': 'application/json' };
        let hasCsrf = false;
        const fromCtx = ctx?.getRequestHeaders?.();
        if (fromCtx && typeof fromCtx === 'object') {
            for (const [k, v] of Object.entries(fromCtx)) {
                if (typeof v !== 'string') continue;
                if (k.toLowerCase() === 'x-csrf-token') {
                    if (preferCachedCsrf && cachedCsrfToken) continue;
                    headers[k] = v;
                    if (v.trim()) {
                        hasCsrf = true;
                        cachedCsrfToken = v.trim();
                    }
                } else {
                    headers[k] = v;
                }
            }
        }
        if (preferCachedCsrf && cachedCsrfToken) {
            for (const k of Object.keys(headers)) {
                if (k.toLowerCase() === 'x-csrf-token') delete headers[k];
            }
            headers['X-CSRF-Token'] = cachedCsrfToken;
            hasCsrf = true;
        }
        if (!hasCsrf) {
            if (!cachedCsrfToken && typeof fetchFn === 'function') {
                await refreshCsrfToken();
            }
            if (cachedCsrfToken) {
                headers['X-CSRF-Token'] = cachedCsrfToken;
            }
        }
        return headers;
    }

    async function refreshCsrfToken() {
        if (typeof fetchFn !== 'function') return '';
        try {
            const res = await fetchFn('/csrf-token', { credentials: 'same-origin', cache: 'no-store' });
            if (res?.ok) {
                const data = await res.json().catch(() => ({}));
                if (data && typeof data.token === 'string') {
                    cachedCsrfToken = data.token;
                }
            }
        } catch {
            // Ignore optional csrf fetch error
        }
        return cachedCsrfToken;
    }

    /**
     * @param {string} url
     * @param {Record<string, any>} bodyObj
     * @param {boolean} [isRetry]
     * @returns {Promise<{ ok: boolean, status: number, data: any }>}
     */
    async function postJson(url, bodyObj, isRetry = false) {
        if (typeof fetchFn !== 'function') {
            return { ok: false, status: 0, data: { ok: false, error: 'fetch unavailable' } };
        }
        const ctx = resolveContext();
        const headers = await buildPostHeaders(ctx, isRetry);
        try {
            const res = await fetchFn(url, {
                method: 'POST',
                credentials: 'same-origin',
                headers,
                body: JSON.stringify(bodyObj),
            });
            if (res?.status === 403 && !isRetry) {
                await refreshCsrfToken();
                return await postJson(url, bodyObj, true);
            }
            if (res?.ok && HOST_POST_ROUTES.has(url)) {
                lastHostPostAt = nowFn();
            }
            const data = await res.json().catch(() => ({}));
            return { ok: Boolean(res?.ok), status: Number(res?.status) || 0, data };
        } catch (err) {
            return { ok: false, status: 0, data: { ok: false, error: err?.message || 'Network error' } };
        }
    }

    /**
     * @param {string} dataUri
     * @param {string} mime
     * @returns {Promise<string | null>}
     */
    async function uploadBase64Candidate(dataUri, mime) {
        const commaIdx = dataUri.indexOf(',');
        const b64Part = commaIdx === -1 ? dataUri : dataUri.slice(commaIdx + 1);
        const decodedBytes = estimateBase64DecodedBytes(b64Part);
        if (decodedBytes <= 0 || decodedBytes > MAX_UPLOAD_BASE64_BYTES) {
            return null;
        }
        const cacheKey = `${dataUri.length}:${fnv1aHash(dataUri)}:${dataUri.slice(0, 32)}:${dataUri.slice(-32)}`;
        const cached = uploadedMediaCache.get(cacheKey);
        if (cached) {
            uploadedMediaCache.delete(cacheKey);
            uploadedMediaCache.set(cacheKey, cached);
            return cached;
        }

        const prepared = await maybeDownscaleBase64InBrowser(dataUri, mime, win, doc);
        const res = await postJson(ROUTE_LITE_HOST_MEDIA, {
            base64: prepared.base64,
            mime: prepared.mime,
        });
        if (res.ok && res.data?.ok && typeof res.data.url === 'string' && res.data.url) {
            while (uploadedMediaCache.size >= MEDIA_CACHE_MAX_ENTRIES) {
                const oldest = uploadedMediaCache.keys().next().value;
                if (oldest === undefined) break;
                uploadedMediaCache.delete(oldest);
            }
            uploadedMediaCache.set(cacheKey, res.data.url);
            return res.data.url;
        }
        return null;
    }

    /**
     * Sanitizes raw HTML and resolves all >24 KB base64 candidates via /lite-host-media.
     * @param {unknown} rawHtml
     * @returns {Promise<{ html: string, strippedIframes: number }>}
     */
    async function sanitizeAndResolveHtml(rawHtml) {
        const sanitized = sanitizeForLite(rawHtml, { doc, DOMPurify: resolveDOMPurify() });
        let finalHtml = sanitized.html;
        for (const cand of sanitized.base64Candidates) {
            const url = await uploadBase64Candidate(cand.dataUri, cand.mime);
            finalHtml = replaceBase64Placeholder(finalHtml, cand.placeholderId, url);
        }
        return { html: finalHtml, strippedIframes: sanitized.strippedIframes };
    }

    /**
     * Hybrid post-Regex extraction: reads hydrated PC DOM when available and NOT dehydrated,
     * otherwise falls back to ctx.messageFormatting() without ever triggering PC rehydration.
     * @param {any} ctx
     * @param {number} startIdx
     * @param {number} endIdx
     * @returns {Promise<Array<Record<string, any>>>}
     */
    async function extractMessageRange(ctx, startIdx, endIdx) {
        const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
        /** @type {Array<Record<string, any>>} */
        const out = [];
        for (let idx = startIdx; idx < endIdx; idx++) {
            const msg = chat[idx];
            if (!msg || typeof msg !== 'object') continue;
            const name = String(msg.name ?? '');
            const isUser = Boolean(msg.is_user);
            const isSystem = Boolean(msg.is_system);

            let rawHtml = '';
            const domEl = doc?.querySelector?.(`#chat > .mes[mesid="${idx}"]`);
            const isDehydrated = Boolean(
                domEl?.dataset?.stDehydrated
                || domEl?.getAttribute?.('data-st-dehydrated') === 'true'
                || domEl?.getAttribute?.('data-st-dehydrated') === '1',
            );
            if (domEl && !isDehydrated) {
                const mesTextEl = domEl.querySelector?.('.mes_text');
                if (mesTextEl && typeof mesTextEl.innerHTML === 'string') {
                    rawHtml = mesTextEl.innerHTML;
                }
            }
            if (!rawHtml) {
                const srcText = String(msg.extra?.display_text ?? msg.mes ?? '');
                rawHtml = formatViaSt(ctx, srcText, name, isSystem, isUser, idx, false);
            }

            const bodyClean = await sanitizeAndResolveHtml(rawHtml);

            let reasoningHtml = '';
            const rawReasoning = msg.extra?.reasoning;
            if (typeof rawReasoning === 'string' && rawReasoning.trim()) {
                const formattedReason = formatViaSt(ctx, rawReasoning, name, isSystem, isUser, idx, true);
                const reasonClean = await sanitizeAndResolveHtml(formattedReason);
                reasoningHtml = reasonClean.html;
            }

            out.push({
                id: idx,
                name,
                isUser,
                isSystem,
                sendDate: String(msg.send_date ?? ''),
                swipeId: Number.isInteger(msg.swipe_id) ? msg.swipe_id : 0,
                swipeCount: Array.isArray(msg.swipes) ? Math.max(1, msg.swipes.length) : 1,
                html: bodyClean.html,
                reasoningHtml,
                strippedIframes: bodyClean.strippedIframes,
            });
        }
        return out;
    }

    /**
     * @param {any} ctx
     * @returns {boolean}
     */
    function isGeneratingNow(ctx) {
        if (isGeneratingLocal) return true;
        if (typeof ctx?.isGenerating === 'function' && ctx.isGenerating()) return true;
        if (ctx?.streamingProcessor && ctx.streamingProcessor.isFinished === false) return true;
        if (typeof ctx?.is_send_press === 'boolean' && ctx.is_send_press) return true;
        return false;
    }

    async function pushSnapshot() {
        const gen = runGeneration;
        if (!status.running || status.clientCount <= 0) return;
        const ctx = resolveContext();
        if (!ctx) return;

        const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
        const totalMessages = chat.length;
        const startIdx = Math.max(0, totalMessages - COMPANION_WINDOW_SIZE);
        const messages = await extractMessageRange(ctx, startIdx, totalMessages);
        if (!status.running || gen !== runGeneration) return;

        const charId = ctx.characterId ?? null;
        const activeChar = (charId !== null && Array.isArray(ctx.characters)) ? ctx.characters[charId] : null;
        const charName = String(activeChar?.name ?? ctx.name2 ?? 'SillyTavern');
        const charAvatar = activeChar?.avatar ? buildCharAvatarUrl(activeChar.avatar) : '';
        const { quickReplies, choices } = extractQuickRepliesAndChoices(doc);
        const mvu = extractMvuSnapshot(chat, ctx.chatMetadata);
        lastMvuJson = mvu ? JSON.stringify(mvu.data) : '';

        await postJson(ROUTE_LITE_HOST_STATE, {
            kind: 'snapshot',
            chatId: getChatId(ctx),
            charId,
            charName,
            charAvatar,
            totalMessages,
            hasOlder: startIdx > 0,
            oldestId: startIdx,
            isGenerating: isGeneratingNow(ctx),
            messages,
            mvu,
            quickReplies,
            choices,
        });
    }

    function scheduleSnapshotFlush() {
        if (snapshotFlushQueued || !status.running || status.clientCount <= 0) return;
        snapshotFlushQueued = true;
        const gen = runGeneration;
        queueMicrotask(() => {
            snapshotFlushQueued = false;
            if (!status.running || gen !== runGeneration || status.clientCount <= 0) return;
            void pushSnapshot();
        });
    }

    /**
     * Hidden-tab safe streaming delta push gated strictly by elapsed wall time (no rAF).
     * @param {unknown} rawText
     */
    async function handleStreamToken(rawText) {
        const gen = runGeneration;
        if (!status.running || status.clientCount <= 0) return;
        isGeneratingLocal = true;
        const now = nowFn();
        if (lastDeltaAt > 0 && (now - lastDeltaAt) < streamIntervalMs) {
            return;
        }
        lastDeltaAt = now;
        streamSeq += 1;
        const seq = streamSeq;

        const ctx = resolveContext();
        if (!ctx) return;
        const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
        const lastMsg = chat.length > 0 ? chat[chat.length - 1] : null;
        const mesId = (lastMsg && !lastMsg.is_user) ? (chat.length - 1) : chat.length;
        const activeChar = (ctx.characterId !== null && ctx.characterId !== undefined && Array.isArray(ctx.characters))
            ? ctx.characters[ctx.characterId]
            : null;
        const name = String(lastMsg?.name ?? activeChar?.name ?? ctx.name2 ?? 'AI');

        const formatted = formatViaSt(ctx, String(rawText ?? ''), name, false, false, mesId, false);
        const cleanBody = await sanitizeAndResolveHtml(formatted);

        let reasoningHtml = '';
        const rawReasoning = lastMsg?.extra?.reasoning;
        if (typeof rawReasoning === 'string' && rawReasoning.trim()) {
            const formattedReason = formatViaSt(ctx, rawReasoning, name, false, false, mesId, true);
            const cleanReason = await sanitizeAndResolveHtml(formattedReason);
            reasoningHtml = cleanReason.html;
        }
        if (!status.running || gen !== runGeneration) return;

        /** @type {Record<string, any>} */
        const deltaBody = {
            chatId: getChatId(ctx),
            mesId,
            seq,
            html: cleanBody.html,
            reasoningHtml,
            isStreaming: true,
        };
        const currentMvu = extractMvuSnapshot(chat, ctx.chatMetadata);
        const currentMvuJson = currentMvu ? JSON.stringify(currentMvu.data) : '';
        if (currentMvu && currentMvuJson !== lastMvuJson) {
            lastMvuJson = currentMvuJson;
            deltaBody.mvuPatch = currentMvu.data;
        }

        await postJson(ROUTE_LITE_HOST_DELTA, deltaBody);
    }

    function attachStListeners() {
        if (status.listenersAttached) return;
        const ctx = resolveContext();
        const evSource = ctx?.eventSource;
        if (!evSource || typeof evSource.on !== 'function') return;

        const evTypes = ctx.eventTypes || ctx.event_types || {};
        /** @type {Array<{ eventName: string, handler: Function }>} */
        const bound = [];

        for (const key of ST_HOST_EVENTS) {
            const eventName = String(evTypes[key] || key);
            /** @type {Function} */
            let handler;
            if (key === 'STREAM_TOKEN_RECEIVED') {
                handler = (/** @type {unknown} */ rawText) => {
                    void handleStreamToken(rawText);
                };
            } else if (key === 'GENERATION_STARTED') {
                handler = () => {
                    isGeneratingLocal = true;
                    streamSeq = 0;
                    lastDeltaAt = 0;
                    scheduleSnapshotFlush();
                };
            } else if (key === 'GENERATION_STOPPED' || key === 'GENERATION_ENDED') {
                handler = () => {
                    isGeneratingLocal = false;
                    scheduleSnapshotFlush();
                };
            } else if (key === 'CHARACTER_MESSAGE_RENDERED') {
                handler = () => {
                    isGeneratingLocal = false;
                    scheduleSnapshotFlush();
                };
            } else {
                handler = () => {
                    scheduleSnapshotFlush();
                };
            }
            evSource.on(eventName, handler);
            bound.push({ eventName, handler });
        }

        attachedStListeners = bound;
        status.listenersAttached = true;
    }

    function detachStListeners() {
        if (graceTimer) {
            clearTimeout(graceTimer);
            graceTimer = null;
        }
        if (attachedStListeners.length === 0) {
            status.listenersAttached = false;
            return;
        }
        const ctx = resolveContext();
        const evSource = ctx?.eventSource;
        for (const { eventName, handler } of attachedStListeners) {
            try {
                if (typeof evSource?.removeListener === 'function') {
                    evSource.removeListener(eventName, handler);
                } else if (typeof evSource?.off === 'function') {
                    evSource.off(eventName, handler);
                }
            } catch {
                // Ignore detach races
            }
        }
        attachedStListeners = [];
        status.listenersAttached = false;
    }

    /**
     * @param {string} clientId
     * @param {string} reqId
     * @param {boolean} ok
     * @param {string} [error]
     */
    async function sendCmdAck(clientId, reqId, ok, error) {
        await postJson(ROUTE_LITE_HOST_STATE, {
            kind: 'cmd_ack',
            clientId,
            reqId,
            ok,
            ...(error ? { error } : {}),
        });
    }

    /**
     * Executes a native SillyTavern command delivered over Host SSE and replies with cmd_ack.
     * @param {{ reqId?: string, clientId?: string, type?: string, payload?: any }} envelope
     */
    async function handleCommand(envelope) {
        const reqId = String(envelope?.reqId || '');
        const clientId = String(envelope?.clientId || '');
        const type = String(envelope?.type || '');
        const payload = envelope?.payload && typeof envelope.payload === 'object' ? envelope.payload : {};

        try {
            if (type === 'ping') {
                await sendCmdAck(clientId, reqId, true);
                return;
            }

            const ctx = resolveContext();
            if (!ctx) throw new Error('SillyTavern context unavailable');

            if (type === 'send') {
                if (isGeneratingNow(ctx) || ctx.isSwiping || ctx.swipe?.isSwiping?.()) {
                    throw new Error('Generation or swipe already in progress');
                }
                const text = String(payload.text ?? '');
                if (!text.trim()) throw new Error('Empty message');
                if (typeof ctx.chatInput?.send !== 'function') {
                    throw new Error('chatInput.send unavailable');
                }
                await ctx.chatInput.send(text);
                await sendCmdAck(clientId, reqId, true);
                return;
            }

            if (type === 'stop') {
                const stopBtn = doc?.querySelector?.('#mes_stop');
                if (stopBtn && isElementVisible(stopBtn) && typeof stopBtn.click === 'function') {
                    stopBtn.click();
                } else if (typeof ctx.stopGeneration === 'function') {
                    await ctx.stopGeneration();
                } else {
                    throw new Error('Stop handler unavailable');
                }
                await sendCmdAck(clientId, reqId, true);
                return;
            }

            if (type === 'swipe') {
                if (isGeneratingNow(ctx)) throw new Error('Cannot swipe while generating');
                if (typeof ctx.swipe?.isAllowed === 'function' && !ctx.swipe.isAllowed()) {
                    throw new Error('Swipe not allowed right now');
                }
                const dir = String(payload.dir ?? payload.direction ?? '').toLowerCase();
                if (dir === 'left' && typeof ctx.swipe?.left === 'function') {
                    await ctx.swipe.left();
                } else if (dir === 'right' && typeof ctx.swipe?.right === 'function') {
                    await ctx.swipe.right();
                } else {
                    throw new Error('Invalid swipe direction');
                }
                await sendCmdAck(clientId, reqId, true);
                return;
            }

            if (type === 'regenerate') {
                if (isGeneratingNow(ctx)) throw new Error('Generation already in progress');
                const regenBtn = doc?.querySelector?.('#option_regenerate');
                if (regenBtn && typeof regenBtn.click === 'function') {
                    regenBtn.click();
                } else if (typeof ctx.generate === 'function') {
                    await ctx.generate('regenerate');
                } else {
                    throw new Error('Regenerate handler unavailable');
                }
                await sendCmdAck(clientId, reqId, true);
                return;
            }

            if (type === 'edit_last') {
                if (isGeneratingNow(ctx)) throw new Error('Cannot edit while generating');
                const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
                const lastId = chat.length - 1;
                const rawId = payload.id ?? payload.mesId;
                const targetId = (rawId !== undefined && rawId !== null) ? Number(rawId) : lastId;
                if (!Number.isInteger(targetId) || targetId < 0 || targetId !== lastId) {
                    throw new Error('Target message is not the latest message');
                }
                const nextText = String(payload.text ?? '');

                const mesEl = doc?.querySelector?.(`#chat > .mes[mesid="${targetId}"]`);
                const isDehydrated = Boolean(
                    mesEl?.dataset?.stDehydrated
                    || mesEl?.getAttribute?.('data-st-dehydrated') === 'true'
                    || mesEl?.getAttribute?.('data-st-dehydrated') === '1',
                );
                let editedViaDom = false;
                if (mesEl && !isDehydrated) {
                    const editBtn = mesEl.querySelector?.('.mes_edit');
                    if (editBtn && typeof editBtn.click === 'function') {
                        editBtn.click();
                        const ta = mesEl.querySelector?.('.edit_textarea');
                        const doneBtn = mesEl.querySelector?.('.mes_edit_done');
                        if (ta && doneBtn && typeof doneBtn.click === 'function') {
                            ta.value = nextText;
                            if (typeof ta.dispatchEvent === 'function') {
                                const EvCtor = win?.Event ?? (typeof Event !== 'undefined' ? Event : null);
                                const inputEv = EvCtor ? new EvCtor('input', { bubbles: true }) : { type: 'input', bubbles: true };
                                ta.dispatchEvent(inputEv);
                            }
                            doneBtn.click();
                            editedViaDom = true;
                        }
                    }
                }
                if (!editedViaDom) {
                    const msg = chat[targetId];
                    msg.mes = nextText;
                    if (msg.extra && typeof msg.extra === 'object' && 'display_text' in msg.extra) {
                        delete msg.extra.display_text;
                    }
                    if (Array.isArray(msg.swipes)) {
                        const sid = Number.isInteger(msg.swipe_id) ? msg.swipe_id : 0;
                        msg.swipes[sid] = nextText;
                    }
                    if (typeof ctx.updateMessageBlock === 'function') {
                        ctx.updateMessageBlock(targetId, msg);
                    } else if (mesEl && !isDehydrated) {
                        const mesTextEl = mesEl.querySelector?.('.mes_text');
                        if (mesTextEl && typeof mesTextEl.innerHTML === 'string') {
                            mesTextEl.innerHTML = formatViaSt(
                                ctx,
                                nextText,
                                String(msg.name ?? ''),
                                Boolean(msg.is_system),
                                Boolean(msg.is_user),
                                targetId,
                                false,
                            );
                        }
                    }
                    const evTypes = ctx.eventTypes || ctx.event_types || {};
                    ctx.eventSource?.emit?.(evTypes.MESSAGE_EDITED || 'MESSAGE_EDITED', targetId);
                    ctx.eventSource?.emit?.(evTypes.MESSAGE_UPDATED || 'MESSAGE_UPDATED', targetId);
                    if (typeof ctx.saveChat === 'function') {
                        await ctx.saveChat();
                    }
                    scheduleSnapshotFlush();
                }
                await sendCmdAck(clientId, reqId, true);
                return;
            }

            if (type === 'delete_last') {
                if (isGeneratingNow(ctx)) throw new Error('Cannot delete while generating');
                const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
                const lastId = chat.length - 1;
                const rawId = payload.id ?? payload.mesId;
                const targetId = (rawId !== undefined && rawId !== null) ? Number(rawId) : lastId;
                if (!Number.isInteger(targetId) || targetId < 0 || targetId !== lastId) {
                    throw new Error('Target message is not the latest message');
                }
                if (typeof ctx.deleteMessage !== 'function') {
                    throw new Error('deleteMessage unavailable');
                }
                await ctx.deleteMessage(targetId, undefined, false, true);
                await sendCmdAck(clientId, reqId, true);
                return;
            }

            if (type === 'qr_click') {
                const buttons = queryVisibleQrElements(doc);
                const idx = Number.isInteger(payload.idx) ? payload.idx : -1;
                const label = typeof payload.label === 'string' ? payload.label.trim() : '';
                let target = (idx >= 0 && idx < buttons.length) ? buttons[idx] : null;
                if (target && label) {
                    const curLabel = String(target.textContent || target.getAttribute?.('title') || '').trim();
                    if (curLabel !== label) {
                        const byLabel = buttons.find((b) => String(b.textContent || b.getAttribute?.('title') || '').trim() === label);
                        if (byLabel) target = byLabel;
                    }
                } else if (!target && label) {
                    target = buttons.find((b) => String(b.textContent || b.getAttribute?.('title') || '').trim() === label) || null;
                }
                if (!target || typeof target.click !== 'function') {
                    throw new Error('Quick Reply not found');
                }
                target.click();
                await sendCmdAck(clientId, reqId, true);
                return;
            }

            if (type === 'choice_click') {
                const buttons = queryLastMessageChoiceElements(doc);
                const idx = Number.isInteger(payload.idx) ? payload.idx : -1;
                const label = typeof payload.label === 'string' ? payload.label.trim() : '';
                let target = (idx >= 0 && idx < buttons.length) ? buttons[idx] : null;
                if (target && label) {
                    const curLabel = String(target.textContent || '').trim();
                    if (curLabel !== label) {
                        const byLabel = buttons.find((b) => String(b.textContent || '').trim() === label);
                        if (byLabel) target = byLabel;
                    }
                } else if (!target && label) {
                    target = buttons.find((b) => String(b.textContent || '').trim() === label) || null;
                }
                if (!target || typeof target.click !== 'function') {
                    throw new Error('Choice button not found');
                }
                target.click();
                await sendCmdAck(clientId, reqId, true);
                return;
            }

            if (type === 'load_older') {
                const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
                const beforeId = Math.max(0, Math.min(chat.length, Number(payload.beforeId) || 0));
                const startIdx = Math.max(0, beforeId - COMPANION_WINDOW_SIZE);
                const messages = await extractMessageRange(ctx, startIdx, beforeId);
                await postJson(ROUTE_LITE_HOST_STATE, {
                    kind: 'page_resp',
                    clientId,
                    reqId,
                    chatId: getChatId(ctx),
                    messages,
                    hasOlder: startIdx > 0,
                    oldestId: startIdx,
                });
                await sendCmdAck(clientId, reqId, true);
                return;
            }

            if (type === 'list_chars') {
                const chars = Array.isArray(ctx.characters) ? ctx.characters : [];
                const limit = Math.min(chars.length, MAX_CHARS_LIST);
                /** @type {Array<{ id: number, name: string, avatar: string, tags: string[] }>} */
                const items = [];
                for (let i = 0; i < limit; i++) {
                    const ch = chars[i];
                    if (!ch) continue;
                    items.push({
                        id: i,
                        name: String(ch.name ?? ''),
                        avatar: ch.avatar ? buildCharAvatarUrl(ch.avatar) : '',
                        tags: Array.isArray(ch.tags) ? ch.tags.slice(0, 12).map(String) : [],
                    });
                }
                await postJson(ROUTE_LITE_HOST_STATE, {
                    kind: 'chars_resp',
                    clientId,
                    reqId,
                    items,
                });
                await sendCmdAck(clientId, reqId, true);
                return;
            }

            if (type === 'switch_char') {
                if (isGeneratingNow(ctx)) throw new Error('Cannot switch character while generating');
                const charId = Number(payload.charId);
                if (!Number.isInteger(charId) || charId < 0) {
                    throw new Error('Invalid character id');
                }
                if (typeof ctx.selectCharacterById !== 'function') {
                    throw new Error('selectCharacterById unavailable');
                }
                await ctx.selectCharacterById(charId, { switchMenu: false });
                await sendCmdAck(clientId, reqId, true);
                return;
            }

            if (type === 'list_chats') {
                const charId = ctx.characterId;
                const activeChar = (charId !== null && charId !== undefined && Array.isArray(ctx.characters))
                    ? ctx.characters[charId]
                    : null;
                const avatarUrl = activeChar?.avatar ? String(activeChar.avatar) : '';
                /** @type {Array<{ fileName: string, mesCount: number, lastMes: string }>} */
                let items = [];
                if (avatarUrl) {
                    const resp = await postJson('/api/characters/chats', { avatar_url: avatarUrl });
                    if (resp.ok && resp.data) {
                        const rawList = Array.isArray(resp.data) ? resp.data : Object.values(resp.data);
                        items = rawList
                            .filter((entry) => entry && typeof entry === 'object' && entry.file_name)
                            .map((entry) => ({
                                fileName: String(entry.file_name),
                                mesCount: Number(entry.chat_items ?? entry.mes_count ?? 0) || 0,
                                lastMes: String(entry.mes ?? entry.last_mes ?? '').slice(0, 160),
                            }));
                    }
                }
                await postJson(ROUTE_LITE_HOST_STATE, {
                    kind: 'chats_resp',
                    clientId,
                    reqId,
                    items,
                });
                await sendCmdAck(clientId, reqId, true);
                return;
            }

            if (type === 'switch_chat') {
                if (isGeneratingNow(ctx)) throw new Error('Cannot switch chat while generating');
                const fileName = String(payload.fileName ?? '').trim();
                if (!fileName) throw new Error('Missing chat fileName');
                if (typeof ctx.openCharacterChat !== 'function') {
                    throw new Error('openCharacterChat unavailable');
                }
                await ctx.openCharacterChat(fileName);
                await sendCmdAck(clientId, reqId, true);
                return;
            }

            throw new Error(`Unsupported command: ${type}`);
        } catch (err) {
            await sendCmdAck(clientId, reqId, false, err?.message || 'Command failed');
        }
    }

    function releaseLockIfHeld() {
        if (releaseWebLock) {
            const rel = releaseWebLock;
            releaseWebLock = null;
            try {
                rel();
            } catch {
                // ignore
            }
        }
    }

    function stopTimersAndStream() {
        if (heartbeatTimer) {
            clearInterval(heartbeatTimer);
            heartbeatTimer = null;
        }
        if (graceTimer) {
            clearTimeout(graceTimer);
            graceTimer = null;
        }
        if (hostEs) {
            const es = hostEs;
            hostEs = null;
            try {
                es.close();
            } catch {
                // ignore
            }
        }
    }

    /**
     * @param {'idle' | 'replaced' | 'error'} nextState
     * @param {string | null} [errMsg]
     */
    function teardownInternal(nextState, errMsg = null) {
        runGeneration += 1;
        startPromise = null;
        stopTimersAndStream();
        detachStListeners();
        releaseLockIfHeld();
        isGeneratingLocal = false;
        snapshotFlushQueued = false;
        status.state = nextState;
        status.running = false;
        status.connected = false;
        status.clientCount = 0;
        status.lastError = errMsg;
        notifySubscribers();
    }

    /**
     * @param {{ steal?: boolean }} [lockArg]
     * @returns {Promise<boolean>}
     */
    async function tryAcquireWebLock({ steal = false } = {}) {
        const locks = win?.navigator?.locks;
        if (!locks || typeof locks.request !== 'function') {
            return true;
        }
        if (releaseWebLock) return true;

        return await new Promise((resolve) => {
            let settled = false;
            /** @param {boolean} ok */
            const finish = (ok) => {
                if (!settled) {
                    settled = true;
                    resolve(ok);
                }
            };
            try {
                const lockOpts = steal ? { steal: true } : { ifAvailable: true };
                const reqPromise = locks.request(LOCK_NAME, lockOpts, (/** @type {any} */ lock) => {
                    if (!lock) {
                        finish(false);
                        return;
                    }
                    return new Promise((rel) => {
                        releaseWebLock = () => rel(undefined);
                        finish(true);
                    });
                });
                Promise.resolve(reqPromise).catch(() => finish(!steal));
            } catch {
                finish(!steal);
            }
        });
    }

    function startHeartbeatLoop() {
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        const idleThreshold = heartbeatMs >= 20_000 ? 18_000 : Math.floor(heartbeatMs * 0.9);
        heartbeatTimer = setInterval(() => {
            if (!status.running) return;
            if ((nowFn() - lastHostPostAt) >= idleThreshold) {
                const gen = runGeneration;
                void postJson(ROUTE_LITE_HOST_STATE, { kind: 'heartbeat' }).then((res) => {
                    if (gen !== runGeneration || !status.running) return undefined;
                    if (res.status === 401) {
                        teardownInternal('error', String(res.data?.error || 'Host session expired'));
                    }
                    return undefined;
                });
            }
        }, heartbeatMs);
        /** @type {any} */ (heartbeatTimer).unref?.();
    }

    /**
     * @param {{ pinRequired?: boolean, force?: boolean }} [opts]
     * @returns {Promise<CompanionHostStatus>}
     */
    async function start(opts = {}) {
        if (status.running) {
            return getStatus();
        }
        if (startPromise) {
            return startPromise;
        }

        const p = (async () => {
            const force = Boolean(opts.force);
            const gen = ++runGeneration;
            status.state = 'starting';
            status.lastError = null;
            notifySubscribers();

            if (!force) {
                const acquired = await tryAcquireWebLock({ steal: false });
                if (gen !== runGeneration) {
                    return getStatus();
                }
                if (!acquired) {
                    status.state = 'other_tab';
                    status.running = false;
                    status.lastError = null;
                    notifySubscribers();
                    return getStatus();
                }
            } else {
                await tryAcquireWebLock({ steal: true });
                if (gen !== runGeneration) {
                    return getStatus();
                }
            }

            const regBody = typeof opts.pinRequired === 'boolean' ? { pinRequired: opts.pinRequired } : {};
            const regRes = await postJson(ROUTE_LITE_HOST_REGISTER, regBody);
            if (gen !== runGeneration) {
                return getStatus();
            }
            if (!regRes.ok || !regRes.data?.ok) {
                teardownInternal('error', String(regRes.data?.error || 'Host registration failed'));
                return getStatus();
            }

            if (force && !releaseWebLock) {
                await tryAcquireWebLock({ steal: false });
                if (gen !== runGeneration) {
                    return getStatus();
                }
            }

        status.hostId = String(regRes.data.hostId || '');
        status.pairToken = String(regRes.data.pairToken || '');
        status.pin = String(regRes.data.pin || '');
        status.pinRequired = Boolean(regRes.data.pinRequired);
        status.expiresAt = Number(regRes.data.expiresAt) || 0;
        status.epoch = Number(regRes.data.epoch) || 1;
        status.clientCount = Math.max(0, Number(regRes.data.clientCount) || 0);
        status.running = true;
        status.state = status.clientCount > 0 ? 'active' : 'standby';

        if (typeof EventSourceCtor === 'function') {
            const es = new EventSourceCtor(ROUTE_LITE_HOST_EVENTS);
            hostEs = es;
            status.connected = true;

            es.addEventListener('open', () => {
                if (hostEs !== es || gen !== runGeneration) return;
                status.connected = true;
                notifySubscribers();
            });

            es.addEventListener('error', () => {
                if (hostEs !== es || gen !== runGeneration) return;
                if (es.readyState === 2) {
                    status.connected = false;
                    notifySubscribers();
                }
            });

            es.addEventListener('clients', (/** @type {any} */ ev) => {
                if (hostEs !== es || gen !== runGeneration) return;
                let data;
                try {
                    data = JSON.parse(String(ev?.data || '{}'));
                } catch {
                    return;
                }
                const nextCount = Math.max(0, Number(data?.count) || 0);
                status.clientCount = nextCount;
                if (nextCount > 0) {
                    if (graceTimer) {
                        clearTimeout(graceTimer);
                        graceTimer = null;
                    }
                    status.state = 'active';
                    attachStListeners();
                    notifySubscribers();
                    void pushSnapshot();
                } else {
                    status.state = 'standby';
                    notifySubscribers();
                    if (status.listenersAttached && !graceTimer) {
                        graceTimer = setTimeout(() => {
                            graceTimer = null;
                            if (gen === runGeneration && status.clientCount === 0) {
                                detachStListeners();
                                notifySubscribers();
                            }
                        }, graceDisconnectMs);
                        /** @type {any} */ (graceTimer).unref?.();
                    }
                }
            });

            es.addEventListener('cmd', (/** @type {any} */ ev) => {
                if (hostEs !== es || gen !== runGeneration) return;
                let data;
                try {
                    data = JSON.parse(String(ev?.data || '{}'));
                } catch {
                    return;
                }
                void handleCommand(data);
            });

            es.addEventListener('host_replaced', () => {
                if (hostEs !== es || gen !== runGeneration) return;
                teardownInternal('replaced', null);
            });

            es.addEventListener('pair_burned', (/** @type {any} */ ev) => {
                if (hostEs !== es || gen !== runGeneration) return;
                let data = {};
                try {
                    data = JSON.parse(String(ev?.data || '{}'));
                } catch {
                    data = {};
                }
                if (data && typeof data.pairToken === 'string' && data.pairToken) {
                    status.pairToken = data.pairToken;
                    if (typeof data.pin === 'string') status.pin = data.pin;
                    if (typeof data.expiresAt === 'number') status.expiresAt = data.expiresAt;
                    if (typeof data.pinRequired === 'boolean') status.pinRequired = data.pinRequired;
                    notifySubscribers();
                } else {
                    void rotatePairing();
                }
            });
        }

        startHeartbeatLoop();
        notifySubscribers();
        return getStatus();
        })().finally(() => {
            if (startPromise === p) startPromise = null;
        });

        startPromise = p;
        return p;
    }

    /**
     * @param {{ pinRequired?: boolean }} [opts]
     * @returns {Promise<{ ok: boolean, pairToken?: string, pin?: string, pinRequired?: boolean, expiresAt?: number, error?: string }>}
     */
    async function rotatePairing(opts = {}) {
        const body = typeof opts.pinRequired === 'boolean' ? { pinRequired: opts.pinRequired } : {};
        const res = await postJson(ROUTE_LITE_HOST_ROTATE, body);
        if (res.ok && res.data?.ok) {
            status.pairToken = String(res.data.pairToken || '');
            status.pin = String(res.data.pin || '');
            status.pinRequired = Boolean(res.data.pinRequired);
            status.expiresAt = Number(res.data.expiresAt) || 0;
            notifySubscribers();
            return res.data;
        }
        return { ok: false, error: String(res.data?.error || 'Rotate failed') };
    }

    /**
     * @returns {Promise<{ ok: boolean, epoch?: number, pairToken?: string, pin?: string, pinRequired?: boolean, expiresAt?: number, error?: string }>}
     */
    async function revokeAll() {
        const res = await postJson(ROUTE_LITE_HOST_REVOKE, {});
        if (res.ok && res.data?.ok) {
            status.epoch = Number(res.data.epoch) || status.epoch;
            status.pairToken = String(res.data.pairToken || '');
            status.pin = String(res.data.pin || '');
            status.pinRequired = Boolean(res.data.pinRequired);
            status.expiresAt = Number(res.data.expiresAt) || 0;
            status.clientCount = 0;
            if (status.running) status.state = 'standby';
            detachStListeners();
            notifySubscribers();
            return res.data;
        }
        return { ok: false, error: String(res.data?.error || 'Revoke failed') };
    }

    function stop() {
        teardownInternal('idle', null);
    }

    function destroy() {
        teardownInternal('idle', null);
        subscribers.clear();
        uploadedMediaCache.clear();
    }

    /**
     * @param {(st: CompanionHostStatus) => void} cb
     * @returns {() => void}
     */
    function subscribeStatus(cb) {
        if (typeof cb !== 'function') return () => {};
        subscribers.add(cb);
        return () => {
            subscribers.delete(cb);
        };
    }

    return {
        start,
        stop,
        isRunning: () => status.running,
        getStatus,
        subscribeStatus,
        rotatePairing,
        revokeAll,
        destroy,
    };
}

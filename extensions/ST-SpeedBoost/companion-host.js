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
const MAX_CARD_CSS_PER_MSG = 8 * 1024;
const MAX_CARD_CSS_SNAPSHOT = 24 * 1024;
const MAX_MIRROR_CSS_BYTES = 32 * 1024;
const MAX_MIRROR_HTML_BYTES = 256 * 1024;
const MAX_MIRROR_CONTROLS = 160;
const MAX_MIRROR_CANVASES = 4;
const MIRROR_SETTLE_MS_DEFAULT = 120;

const SAFE_CSS_URL_ROOTS = Object.freeze([
    '/backgrounds/',
    '/user/images/',
    '/characters/',
]);

const WELCOME_MES_TYPES = new Set([
    'welcome',
    'welcome_prompt',
    'assistant_message',
    'assistant_note',
    'help',
    'slash_commands',
    'formatting',
    'hotkeys',
    'macros',
]);

const IGNORED_CHOICE_CLASSES = new Set([
    'menu_button',
    'drawer-opener',
    'opentemporarychat',
    'open_characters_library',
    'external_import_button',
    'recentchat',
    'pinchat',
    'renamechat',
    'deletechat',
]);

const IGNORED_CHOICE_CLOSEST = '.welcomePanel, .mes_buttons, .mes_edit_buttons, .mes_reasoning_actions, .code-copy, .code-copy-btn, .mes_media_wrapper, .mes_file_wrapper';

const MIRROR_FORBIDDEN_SUBTREE_TAGS = new Set([
    'script',
    'iframe',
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
]);

const MIRROR_ALLOWED_ATTRS = new Set([
    'type',
    'value',
    'checked',
    'selected',
    'disabled',
    'readonly',
    'placeholder',
    'min',
    'max',
    'step',
    'rows',
    'cols',
    'name',
    'for',
    'id',
    'aria-label',
    'aria-pressed',
    'aria-expanded',
    'aria-selected',
    'aria-checked',
    'aria-hidden',
    'role',
    'title',
    'alt',
    'colspan',
    'rowspan',
    'open',
    'href',
    'class',
    'style',
]);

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
 * @typedef {{ html: string, strippedIframes: number, base64Candidates: Base64Candidate[], scopedCss: string }} SanitizeResult
 */

/**
 * @typedef {{ r: number, g: number, b: number, a: number }} RgbaColor
 */

/**
 * @typedef {{
 *   bodyColor: string,
 *   emColor: string,
 *   underlineColor: string,
 *   quoteColor: string,
 *   surfaceBg: string,
 *   chatTint: string,
 *   botBg: string,
 *   userBg: string,
 *   borderColor: string,
 *   fontFamily: string,
 *   fontSizePx: number,
 *   bubblechat: boolean,
 *   bgUrl: string,
 *   bgFit: 'cover' | 'contain' | 'stretch' | 'center',
 *   isLight: boolean,
 *   scrimAlpha: number,
 * }} PcThemeSnapshot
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
        if (
            prop === 'behavior'
            || prop === '-moz-binding'
            || prop === 'backdrop-filter'
            || prop === '-webkit-backdrop-filter'
            || prop === 'animation'
            || prop === 'animation-name'
            || prop.startsWith('animation-')
        ) {
            continue;
        }
        if (/expression\s*\(|javascript:|vbscript:|data:|url\s*\(|@import|behavior\s*:|-moz-binding|[\\{}<>]|\/\*|backdrop-filter|-webkit-backdrop-filter/i.test(val)) {
            continue;
        }
        if (prop === 'position') {
            const posVal = val.replace(/\s*!important\s*$/i, '').trim().toLowerCase();
            if (posVal === 'fixed' || posVal === 'sticky') continue;
        }
        kept.push(`${prop}:${val}`);
    }
    return kept.join(';');
}

/**
 * Normalizes a local or relative avatar URL, preserving /thumbnail?... as-is and
 * proxying static rasters under local SillyTavern image roots at w=128.
 * @param {string} rawSrc
 * @param {any} [win]
 * @returns {string}
 */
function normalizeAvatarUrl(rawSrc, win) {
    const clean = stripControlChars(rawSrc);
    if (!clean || isDangerousUrl(clean, false)) return '';
    if (clean.startsWith('/thumbnail?')) return clean;
    if (clean.startsWith('thumbnail?')) return `/${clean}`;

    let candidate = clean;
    if (/^https?:\/\//i.test(clean)) {
        try {
            const baseHref = String(win?.location?.href || 'http://127.0.0.1:8000/');
            const baseUrl = new URL(baseHref);
            const parsed = new URL(clean, baseUrl);
            if (parsed.origin === baseUrl.origin) {
                if (parsed.pathname === '/thumbnail') {
                    return `${parsed.pathname}${parsed.search}`;
                }
                candidate = parsed.pathname;
            } else {
                return clean;
            }
        } catch {
            return '';
        }
    } else if (!clean.startsWith('/')) {
        const lower = clean.toLowerCase();
        if (
            lower.startsWith('characters/')
            || lower.startsWith('user avatars/')
            || lower.startsWith('user%20avatars/')
            || lower.startsWith('user/images/')
            || lower.startsWith('backgrounds/')
        ) {
            candidate = `/${clean}`;
        }
    }

    return rewriteLocalStImageUrl(candidate, 128);
}

/**
 * Strips CSS comments outside single/double quoted strings.
 * @param {string} css
 * @returns {string}
 */
function stripCssComments(css) {
    let out = '';
    let i = 0;
    const len = css.length;
    let quote = '';
    while (i < len) {
        const ch = css[i];
        if (quote) {
            out += ch;
            if (ch === '\\' && i + 1 < len) {
                out += css[i + 1];
                i += 2;
                continue;
            }
            if (ch === quote) quote = '';
            i += 1;
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            out += ch;
            i += 1;
            continue;
        }
        if (ch === '/' && css[i + 1] === '*') {
            const end = css.indexOf('*/', i + 2);
            if (end === -1) break;
            out += ' ';
            i = end + 2;
            continue;
        }
        out += ch;
        i += 1;
    }
    return out;
}

/**
 * Splits a string on a single separator character at nesting depth 0, respecting quotes and () / [].
 * @param {string} str
 * @param {string} sep
 * @returns {string[]}
 */
function splitCssTopLevel(str, sep) {
    /** @type {string[]} */
    const out = [];
    let start = 0;
    let paren = 0;
    let bracket = 0;
    let quote = '';
    for (let i = 0; i < str.length; i++) {
        const ch = str[i];
        if (quote) {
            if (ch === '\\') {
                i += 1;
                continue;
            }
            if (ch === quote) quote = '';
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
        } else if (ch === '(') {
            paren += 1;
        } else if (ch === ')') {
            paren = Math.max(0, paren - 1);
        } else if (ch === '[') {
            bracket += 1;
        } else if (ch === ']') {
            bracket = Math.max(0, bracket - 1);
        } else if (ch === sep && paren === 0 && bracket === 0) {
            out.push(str.slice(start, i));
            start = i + 1;
        }
    }
    out.push(str.slice(start));
    return out;
}

/**
 * Checks whether parentheses and brackets are balanced outside quotes.
 * @param {string} str
 * @returns {boolean}
 */
function hasBalancedCssDelims(str) {
    let paren = 0;
    let bracket = 0;
    let quote = '';
    for (let i = 0; i < str.length; i++) {
        const ch = str[i];
        if (quote) {
            if (ch === '\\') {
                i += 1;
                continue;
            }
            if (ch === quote) quote = '';
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
        } else if (ch === '(') {
            paren += 1;
        } else if (ch === ')') {
            paren -= 1;
            if (paren < 0) return false;
        } else if (ch === '[') {
            bracket += 1;
        } else if (ch === ']') {
            bracket -= 1;
            if (bracket < 0) return false;
        }
    }
    return !quote && paren === 0 && bracket === 0;
}

/**
 * Parses top-level brace-balanced CSS rule/at-rule blocks (statement at-rules ending in ';' are skipped).
 * @param {string} css
 * @returns {Array<{ isAtRule: boolean, prelude: string, body: string, raw: string }>}
 */
function parseCssBlocks(css) {
    /** @type {Array<{ isAtRule: boolean, prelude: string, body: string, raw: string }>} */
    const blocks = [];
    const len = css.length;
    let i = 0;

    while (i < len) {
        while (i < len && /\s/.test(css[i])) i += 1;
        if (i >= len) break;

        const preludeStart = i;
        let quote = '';
        let paren = 0;
        let openBrace = -1;
        let semiStop = -1;

        while (i < len) {
            const ch = css[i];
            if (quote) {
                if (ch === '\\') {
                    i += 2;
                    continue;
                }
                if (ch === quote) quote = '';
                i += 1;
                continue;
            }
            if (ch === '"' || ch === "'") {
                quote = ch;
            } else if (ch === '(') {
                paren += 1;
            } else if (ch === ')') {
                paren = Math.max(0, paren - 1);
            } else if (ch === ';' && paren === 0) {
                semiStop = i;
                break;
            } else if (ch === '{' && paren === 0) {
                openBrace = i;
                break;
            } else if (ch === '}' && paren === 0) {
                semiStop = i;
                break;
            }
            i += 1;
        }

        if (semiStop !== -1) {
            i = semiStop + 1;
            continue;
        }
        if (openBrace === -1) break;

        let braceDepth = 1;
        let j = openBrace + 1;
        quote = '';
        while (j < len && braceDepth > 0) {
            const ch = css[j];
            if (quote) {
                if (ch === '\\') {
                    j += 2;
                    continue;
                }
                if (ch === quote) quote = '';
                j += 1;
                continue;
            }
            if (ch === '"' || ch === "'") {
                quote = ch;
            } else if (ch === '{') {
                braceDepth += 1;
            } else if (ch === '}') {
                braceDepth -= 1;
            }
            j += 1;
        }

        if (braceDepth !== 0) break;
        const closeBrace = j - 1;
        const prelude = css.slice(preludeStart, openBrace).trim();
        const body = css.slice(openBrace + 1, closeBrace);
        if (prelude) {
            blocks.push({
                isAtRule: prelude.startsWith('@'),
                prelude,
                body,
                raw: css.slice(preludeStart, closeBrace + 1),
            });
        }
        i = closeBrace + 1;
    }

    return blocks;
}

/**
 * Scopes a single CSS selector under `scopeSelector` while rejecting global/internal/unsafe selectors.
 * @param {string} rawSel
 * @param {string} scopeSelector
 * @returns {string | null}
 */
function scopeSingleCssSelector(rawSel, scopeSelector) {
    let s = stripControlChars(rawSel);
    if (!s) return null;
    if (/[\\{}<>@]/.test(s)) return null;
    if (/\.lt-/i.test(s)) return null;
    if (!hasBalancedCssDelims(s)) return null;

    while (/^(?:html|body|:root)\s+/i.test(s)) {
        s = s.replace(/^(?:html|body|:root)\s+/i, '').trim();
    }
    if (!s) return null;
    if (/^[+~]/.test(s)) return null;
    if (/^(?:html|body|:root)(?:$|[.:#[>+~])/i.test(s)) return null;
    if (/(?:^|[\s>+~,(])(?:html|body|:root)(?:$|[\s>+~,:.)[#])/i.test(s)) return null;
    if (/^\*(?:$|:{1,2}[a-z-]+$)/i.test(s)) return null;
    if (/^:(?:where|is)\s*\(\s*(?:[^)]*\b(?:html|body)\b|[^)]*:root|[^)]*\*)/i.test(s)) return null;
    if (/^:(?:is|where)\s*$/i.test(s)) return null;

    return `${scopeSelector} ${s}`;
}

/**
 * Sanitizes a single CSS declaration (`prop: val`).
 * @param {string} rawDecl
 * @returns {string | null}
 */
function sanitizeCssDeclaration(rawDecl) {
    const colonIdx = rawDecl.indexOf(':');
    if (colonIdx === -1) return null;
    const prop = rawDecl.slice(0, colonIdx).trim().toLowerCase();
    const rawVal = rawDecl.slice(colonIdx + 1).trim();
    if (!prop || !rawVal) return null;
    if (!/^(?:--[a-zA-Z0-9_-]+|-?[a-z][a-z0-9-]*)$/.test(prop)) return null;
    if (prop.startsWith('--smarttheme')) return null;
    if (
        prop === 'behavior'
        || prop === '-moz-binding'
        || prop === 'backdrop-filter'
        || prop === '-webkit-backdrop-filter'
        || prop === 'animation'
        || prop === 'animation-name'
        || prop.startsWith('animation-')
    ) {
        return null;
    }

    const dangerousRe = /expression\s*\(|javascript:|vbscript:|data:|behavior\b|-moz-binding|@import|[\\<>]|backdrop-filter|-webkit-backdrop-filter|\banimation(?:-name)?\b/i;
    if (dangerousRe.test(prop) || dangerousRe.test(rawVal)) return null;

    const impMatch = rawVal.match(/\s*!important\s*$/i);
    const isImportant = Boolean(impMatch);
    const valCore = impMatch ? rawVal.slice(0, impMatch.index).trim() : rawVal;
    if (!valCore || !hasBalancedCssDelims(valCore)) return null;

    if (prop === 'position') {
        const lowerPos = valCore.toLowerCase();
        if (lowerPos !== 'static' && lowerPos !== 'relative' && lowerPos !== 'absolute') {
            return null;
        }
        return `position:${lowerPos}${isImportant ? ' !important' : ''}`;
    }

    if (prop === 'z-index') {
        if (!/^-?\d+$/.test(valCore)) return null;
        const parsedZ = Number.parseInt(valCore, 10);
        if (!Number.isFinite(parsedZ)) return null;
        const clampedZ = Math.min(20, parsedZ);
        return `z-index:${clampedZ}${isImportant ? ' !important' : ''}`;
    }

    let finalVal = valCore;
    if (/\b(?:url|image-set)\s*\(/i.test(valCore)) {
        if (/\bimage-set\s*\(/i.test(valCore)) return null;
        const totalUrlCalls = (valCore.match(/\burl\s*\(/gi) || []).length;
        let replacedCount = 0;
        let unsafeUrl = false;
        finalVal = valCore.replace(/\burl\(\s*(?:"([^"]*)"|'([^']*)'|([^)"']*))\s*\)/gi, (_m, q1, q2, q3) => {
            replacedCount += 1;
            const rawU = stripControlChars(q1 ?? q2 ?? q3 ?? '');
            if (!rawU) {
                unsafeUrl = true;
                return '';
            }
            const lowerU = rawU.toLowerCase();
            if (
                lowerU.startsWith('data:')
                || lowerU.startsWith('http:')
                || lowerU.startsWith('https:')
                || lowerU.startsWith('//')
                || lowerU.startsWith('javascript:')
                || lowerU.startsWith('vbscript:')
                || lowerU.startsWith('blob:')
            ) {
                unsafeUrl = true;
                return '';
            }
            const pathOnly = rawU.split(/[?#]/, 1)[0];
            let decodedPath = '';
            try {
                decodedPath = decodeURIComponent(pathOnly);
            } catch {
                unsafeUrl = true;
                return '';
            }
            if (
                pathOnly.includes('..')
                || decodedPath.includes('..')
                || /[\\<>'")]/.test(pathOnly)
                || /[\\<>'")]/.test(decodedPath)
                || /\.(?:svg|svgz)$/i.test(decodedPath)
            ) {
                unsafeUrl = true;
                return '';
            }
            if (!SAFE_CSS_URL_ROOTS.some((root) => pathOnly.startsWith(root))) {
                unsafeUrl = true;
                return '';
            }
            const proxied = rewriteLocalStImageUrl(pathOnly, 768);
            return `url("${proxied}")`;
        });
        if (unsafeUrl || replacedCount !== totalUrlCalls) return null;
    }

    return `${prop}:${finalVal}${isImportant ? ' !important' : ''}`;
}

/**
 * Recursively sanitizes CSS rule blocks under a byte budget.
 * @param {string} css
 * @param {string} scopeSelector
 * @param {number} depth
 * @param {{ used: number, max: number }} budget
 * @returns {string}
 */
function sanitizeCssBlockList(css, scopeSelector, depth, budget) {
    if (depth > 3 || budget.used >= budget.max) return '';
    const blocks = parseCssBlocks(css);
    /** @type {string[]} */
    const outParts = [];

    for (const block of blocks) {
        if (budget.used >= budget.max) break;

        if (block.isAtRule) {
            const atMatch = block.prelude.match(/^@([a-zA-Z0-9_-]+)/);
            const atName = atMatch ? atMatch[1].toLowerCase() : '';
            if (atName !== 'media' || depth >= 3) continue;
            const cond = block.prelude.slice(atMatch ? atMatch[0].length : 0).trim();
            if (!cond || !/^[a-zA-Z0-9\s(),.:-]+$/.test(cond) || !hasBalancedCssDelims(cond)) continue;
            if (/url\s*\(|javascript:|vbscript:|data:|expression/i.test(cond)) continue;

            const wrapperOverhead = utf8ByteLength(`@media ${cond}{}`);
            if (budget.used + wrapperOverhead >= budget.max) break;
            const innerBudget = { used: 0, max: budget.max - budget.used - wrapperOverhead };
            const innerCss = sanitizeCssBlockList(block.body, scopeSelector, depth + 1, innerBudget);
            if (!innerCss) continue;

            const emitted = `@media ${cond}{${innerCss}}`;
            const bytes = utf8ByteLength(emitted);
            if (budget.used + bytes > budget.max) break;
            outParts.push(emitted);
            budget.used += bytes;
            continue;
        }

        const rawSelectors = splitCssTopLevel(block.prelude, ',');
        /** @type {string[]} */
        const scopedSelectors = [];
        for (const rawSel of rawSelectors) {
            const scoped = scopeSingleCssSelector(rawSel, scopeSelector);
            if (scoped) scopedSelectors.push(scoped);
        }
        if (scopedSelectors.length === 0) continue;

        const rawDecls = splitCssTopLevel(block.body, ';');
        /** @type {string[]} */
        const cleanDecls = [];
        for (const rawDecl of rawDecls) {
            const clean = sanitizeCssDeclaration(rawDecl);
            if (clean) cleanDecls.push(clean);
        }
        if (cleanDecls.length === 0) continue;

        const emitted = `${scopedSelectors.join(',')}{${cleanDecls.join(';')}}`;
        const bytes = utf8ByteLength(emitted);
        if (budget.used + bytes > budget.max) break;
        outParts.push(emitted);
        budget.used += bytes;
    }

    return outParts.join('');
}

/**
 * Zero-dep brace-balanced scoped CSS sanitizer for card `<style>` blocks and iframe mirror CSS.
 * @param {unknown} rawCss
 * @param {string} scopeSelector
 * @param {number} [maxBytes]
 * @returns {string}
 */
export function sanitizeScopedCardCss(rawCss, scopeSelector, maxBytes = MAX_CARD_CSS_PER_MSG) {
    const cleanScope = stripControlChars(scopeSelector);
    if (!cleanScope || /[\\{}<>@;]/.test(cleanScope)) return '';
    const input = String(rawCss ?? '');
    if (!input.trim()) return '';
    const cap = Math.max(0, Number(maxBytes) || 0);
    if (cap <= 0) return '';

    const uncommented = stripCssComments(input);
    const budget = { used: 0, max: cap };
    return sanitizeCssBlockList(uncommented, cleanScope, 0, budget);
}

/**
 * Trims already-sanitized scoped CSS on complete top-level block boundaries to fit `maxBytes`.
 * @param {string} scopedCss
 * @param {number} maxBytes
 * @returns {string}
 */
function trimScopedCssToBudget(scopedCss, maxBytes) {
    if (!scopedCss || maxBytes <= 0) return '';
    if (utf8ByteLength(scopedCss) <= maxBytes) return scopedCss;
    const blocks = parseCssBlocks(scopedCss);
    let out = '';
    let used = 0;
    for (const blk of blocks) {
        const b = utf8ByteLength(blk.raw);
        if (used + b > maxBytes) break;
        out += blk.raw;
        used += b;
    }
    return out;
}

/**
 * Extracts `<style>` inner text from raw HTML while skipping anything inside `<script>`, `<iframe>`, or `<noscript>`.
 * @param {string} rawHtml
 * @returns {string}
 */
function extractTopLevelStyleBlocks(rawHtml) {
    if (!rawHtml || !/<style\b/i.test(rawHtml)) return '';
    /** @type {string[]} */
    const chunks = [];
    const len = rawHtml.length;
    let idx = 0;

    while (idx < len) {
        const lt = rawHtml.indexOf('<', idx);
        if (lt === -1) break;

        if (rawHtml.startsWith('<!--', lt)) {
            const endComment = rawHtml.indexOf('-->', lt + 4);
            idx = endComment === -1 ? len : endComment + 3;
            continue;
        }

        let gt = -1;
        let quote = '';
        for (let p = lt + 1; p < len; p++) {
            const ch = rawHtml[p];
            if (quote) {
                if (ch === quote) quote = '';
            } else if (ch === '"' || ch === "'") {
                quote = ch;
            } else if (ch === '>') {
                gt = p;
                break;
            }
        }
        if (gt === -1) break;

        const token = rawHtml.slice(lt + 1, gt).trim();
        idx = gt + 1;
        if (!token || token.startsWith('/') || token.startsWith('!') || token.startsWith('?')) continue;

        const nameMatch = token.match(/^([a-zA-Z][a-zA-Z0-9:-]*)/);
        if (!nameMatch) continue;
        const tag = nameMatch[1].toLowerCase();
        const selfClosing = /\/\s*$/.test(token);
        if (selfClosing) continue;

        if (tag === 'script' || tag === 'iframe' || tag === 'noscript') {
            const closeRe = new RegExp(`<\\/${tag}\\s*>`, 'i');
            const m = closeRe.exec(rawHtml.slice(idx));
            if (!m) break;
            idx += m.index + m[0].length;
            continue;
        }

        if (tag === 'style') {
            const closeRe = /<\/style\s*>/i;
            const m = closeRe.exec(rawHtml.slice(idx));
            if (!m) {
                chunks.push(rawHtml.slice(idx));
                break;
            }
            chunks.push(rawHtml.slice(idx, idx + m.index));
            idx += m.index + m[0].length;
        }
    }

    return chunks.join('\n');
}

/**
 * Builds the stripped iframe chip HTML with message/index/title/height metadata.
 * @param {string} rawTitle
 * @param {string} rawHeight
 * @param {string} rawStyle
 * @param {string} mesIdStr
 * @param {number} idx
 * @returns {string}
 */
function buildStrippedIframeChip(rawTitle, rawHeight, rawStyle, mesIdStr, idx) {
    const title = stripControlChars(rawTitle).slice(0, 60);
    let heightNum = Number.NaN;
    if (rawHeight) {
        const m = String(rawHeight).trim().match(/^(\d+(?:\.\d+)?)(?:px)?$/i);
        if (m) heightNum = Number(m[1]);
    }
    if (!Number.isFinite(heightNum) && rawStyle) {
        const sm = String(rawStyle).match(/(?:^|;)\s*(?:min-)?height\s*:\s*(\d+(?:\.\d+)?)\s*px/i);
        if (sm) heightNum = Number(sm[1]);
    }
    const clampedHeight = (Number.isFinite(heightNum) && heightNum > 0)
        ? String(Math.min(900, Math.max(120, Math.round(heightNum))))
        : '';
    return `<div data-st-lite-stripped="iframe" data-st-iframe-mes="${escapeHtmlAttr(mesIdStr)}" data-st-iframe-idx="${idx}" data-st-iframe-title="${escapeHtmlAttr(title)}" data-st-iframe-h="${clampedHeight}">${IFRAME_PLACEHOLDER_TEXT}</div>`;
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
 * @param {{ strippedIframes: number, mesIdStr: string, base64Candidates: Base64Candidate[], rewriteImgSrc?: ((src: string, defaultRewritten: string) => string | null | undefined) }} state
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
            const iframeIdx = state.strippedIframes;
            state.strippedIframes += 1;
            const rawAttrs = node.attributes || [];
            let iframeTitle = '';
            let iframeAria = '';
            let iframeHeight = '';
            let iframeStyle = '';
            for (let a = 0; a < rawAttrs.length; a++) {
                const attrObj = rawAttrs[a];
                if (!attrObj) continue;
                const an = String(attrObj.name || '').toLowerCase();
                const av = String(attrObj.value ?? '');
                if (an === 'title') iframeTitle = av;
                else if (an === 'aria-label') iframeAria = av;
                else if (an === 'height') iframeHeight = av;
                else if (an === 'style') iframeStyle = av;
            }
            out += buildStrippedIframeChip(iframeTitle || iframeAria, iframeHeight, iframeStyle, state.mesIdStr, iframeIdx);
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
 * @param {{ strippedIframes: number, mesIdStr: string, base64Candidates: Base64Candidate[], rewriteImgSrc?: ((src: string, defaultRewritten: string) => string | null | undefined) }} state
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
            const iframeIdx = state.strippedIframes;
            state.strippedIframes += 1;
            const rawIframeAttrs = parseTagAttributes(attrBody);
            let iframeTitle = '';
            let iframeAria = '';
            let iframeHeight = '';
            let iframeStyle = '';
            for (const [an, av] of rawIframeAttrs) {
                if (an === 'title') iframeTitle = av;
                else if (an === 'aria-label') iframeAria = av;
                else if (an === 'height') iframeHeight = av;
                else if (an === 'style') iframeStyle = av;
            }
            out += buildStrippedIframeChip(iframeTitle || iframeAria, iframeHeight, iframeStyle, state.mesIdStr, iframeIdx);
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
 * collects & scopes card `<style>` blocks, replaces iframes with metadata chips, proxies local ST images,
 * blocks SVG data URIs, and splits raster base64 images > 24 KB into async upload placeholders.
 * @param {unknown} rawHtml
 * @param {{
 *   doc?: any,
 *   DOMPurify?: any,
 *   rewriteImgSrc?: (src: string, defaultRewritten: string) => string | null | undefined,
 *   mesId?: number | string | null,
 * }} [options]
 * @returns {SanitizeResult}
 */
export function sanitizeForLite(rawHtml, { doc, DOMPurify, rewriteImgSrc, mesId } = {}) {
    if (rawHtml === null || rawHtml === undefined) {
        return { html: '', strippedIframes: 0, base64Candidates: [], scopedCss: '' };
    }
    let input = String(rawHtml);
    if (!input) {
        return { html: '', strippedIframes: 0, base64Candidates: [], scopedCss: '' };
    }

    const hasNumericMesId = mesId !== undefined && mesId !== null && mesId !== '' && Number.isFinite(Number(mesId)) && Number(mesId) >= 0;
    const mesIdStr = hasNumericMesId ? String(Math.trunc(Number(mesId))) : '';
    const scopeSelector = hasNumericMesId ? `.lt-msg[data-mes-id="${mesIdStr}"]` : '';
    const rawStyleCss = scopeSelector ? extractTopLevelStyleBlocks(input) : '';
    const scopedCss = rawStyleCss ? sanitizeScopedCardCss(rawStyleCss, scopeSelector, MAX_CARD_CSS_PER_MSG) : '';

    if (DOMPurify && typeof DOMPurify.sanitize === 'function') {
        input = String(DOMPurify.sanitize(input, {
            ADD_TAGS: ['iframe'],
            FORBID_TAGS: [...FORBIDDEN_SUBTREE_TAGS],
            FORBID_ATTR: ['srcdoc', 'formaction'],
        }) ?? '');
    }

    const state = {
        strippedIframes: 0,
        mesIdStr,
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
                return { html, strippedIframes: state.strippedIframes, base64Candidates: state.base64Candidates, scopedCss };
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
                return { html, strippedIframes: state.strippedIframes, base64Candidates: state.base64Candidates, scopedCss };
            }
        } catch {
            // Fall through to string sanitizer
        }
    }

    const html = sanitizeHtmlStringFallback(input, state);
    return { html, strippedIframes: state.strippedIframes, base64Candidates: state.base64Candidates, scopedCss };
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
        if (el.closest(IGNORED_CHOICE_CLOSEST)) {
            return true;
        }
    }
    if (el.hasAttribute?.('data-target') === true) return true;
    if (typeof el.getAttribute === 'function') {
        const dt = el.getAttribute('data-target');
        if (dt !== null && dt !== undefined) return true;
    }
    const rawCls = String(el.getAttribute?.('class') || el.className || '');
    const lowerCls = rawCls.toLowerCase();
    if (lowerCls.includes('copy') || lowerCls.includes('mes_button')) return true;
    const tokens = lowerCls.split(/\s+/).filter(Boolean);
    for (const tok of tokens) {
        if (IGNORED_CHOICE_CLASSES.has(tok)) return true;
    }
    if (typeof el.classList?.contains === 'function') {
        for (const clsName of [
            'menu_button',
            'drawer-opener',
            'openTemporaryChat',
            'open_characters_library',
            'external_import_button',
            'recentChat',
            'pinChat',
            'renameChat',
            'deleteChat',
        ]) {
            if (el.classList.contains(clsName)) return true;
        }
    }
    const action = String(el.getAttribute?.('data-action') || '').toLowerCase();
    if (action === 'copy') return true;
    return false;
}

/**
 * Checks whether a message DOM element represents a system/welcome panel whose buttons must never leak as choices.
 * @param {any} mesEl
 * @returns {boolean}
 */
function isWelcomeOrSystemMessageEl(mesEl) {
    if (!mesEl) return true;
    if (mesEl.getAttribute?.('is_system') === 'true') return true;
    if (mesEl.classList?.contains?.('smallSysMes')) return true;
    const mesType = String(mesEl.getAttribute?.('type') || '').trim().toLowerCase();
    if (mesType && WELCOME_MES_TYPES.has(mesType)) return true;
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
    let lastMes = null;
    let hasAllMesQuery = false;
    if (typeof doc.querySelectorAll === 'function') {
        const allMes = doc.querySelectorAll('#chat > .mes');
        if (allMes && allMes.length > 0) {
            hasAllMesQuery = true;
            lastMes = allMes[allMes.length - 1];
        }
    }
    if (!hasAllMesQuery && typeof doc.querySelector === 'function') {
        lastMes = doc.querySelector('#chat > .mes:last-of-type');
    }
    if (isWelcomeOrSystemMessageEl(lastMes)) return [];
    const mesText = lastMes?.querySelector?.('.mes_text') || null;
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
 * Reads a CSS property from a computed style object safely.
 * @param {any} styleObj
 * @param {string} prop
 * @returns {string}
 */
function readComputedProp(styleObj, prop) {
    if (!styleObj) return '';
    if (typeof styleObj.getPropertyValue === 'function') {
        const val = styleObj.getPropertyValue(prop);
        if (typeof val === 'string' && val.trim()) return val.trim();
    }
    const direct = styleObj[prop];
    return typeof direct === 'string' ? direct.trim() : '';
}

const CSS_NUM_RE = '(?:[0-9]+(?:\\.[0-9]+)?|\\.[0-9]+)';
const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB_COLOR_RE = new RegExp(`^rgba?\\(\\s*${CSS_NUM_RE}%?(?:\\s*,\\s*|\\s+)${CSS_NUM_RE}%?(?:\\s*,\\s*|\\s+)${CSS_NUM_RE}%?(?:(?:\\s*,\\s*|\\s*\\/\\s*)${CSS_NUM_RE}%?)?\\s*\\)$`, 'i');
const HSL_COLOR_RE = new RegExp(`^hsla?\\(\\s*${CSS_NUM_RE}(?:deg|rad|grad|turn)?(?:\\s*,\\s*|\\s+)${CSS_NUM_RE}%(?:\\s*,\\s*|\\s+)${CSS_NUM_RE}%(?:(?:\\s*,\\s*|\\s*\\/\\s*)${CSS_NUM_RE}%?)?\\s*\\)$`, 'i');

/**
 * Validates and sanitizes a CSS color string, allowing only #hex, rgb/rgba, hsl/hsla.
 * @param {unknown} raw
 * @returns {string}
 */
function sanitizeCssColor(raw) {
    const clean = stripControlChars(raw);
    if (!clean) return '';
    if (/[;{}\\<>]|url\b|expression\b/i.test(clean)) return '';
    if (HEX_COLOR_RE.test(clean) || RGB_COLOR_RE.test(clean) || HSL_COLOR_RE.test(clean)) {
        return clean;
    }
    return '';
}

/**
 * Sanitizes `--mainFontFamily` to strip dangerous CSS syntax and URL references.
 * @param {unknown} raw
 * @returns {string}
 */
function sanitizeFontFamily(raw) {
    let clean = stripControlChars(raw);
    if (!clean) return '';
    clean = clean.split(';', 1)[0];
    clean = clean.replace(/url\s*\([^)]*\)/gi, '').replace(/url\s*\(/gi, '');
    clean = clean.replace(/expression\s*\([^)]*\)/gi, '').replace(/(?:javascript|vbscript|data):/gi, '');
    clean = clean.replace(/[;{}()<>\\]/g, '').trim();
    return clean.slice(0, 200);
}

/**
 * Converts HSL (h in degrees, s/l in 0..1) to RGB (0..255).
 * @param {number} hDeg
 * @param {number} s
 * @param {number} l
 * @returns {{ r: number, g: number, b: number }}
 */
function hslToRgb(hDeg, s, l) {
    const h = ((hDeg % 360) + 360) % 360;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;
    let r1 = 0;
    let g1 = 0;
    let b1 = 0;
    if (h < 60) [r1, g1, b1] = [c, x, 0];
    else if (h < 120) [r1, g1, b1] = [x, c, 0];
    else if (h < 180) [r1, g1, b1] = [0, c, x];
    else if (h < 240) [r1, g1, b1] = [0, x, c];
    else if (h < 300) [r1, g1, b1] = [x, 0, c];
    else [r1, g1, b1] = [c, 0, x];
    return {
        r: Math.round((r1 + m) * 255),
        g: Math.round((g1 + m) * 255),
        b: Math.round((b1 + m) * 255),
    };
}

/**
 * @param {string | undefined} tok
 * @returns {number}
 */
function parseCssAlphaToken(tok) {
    if (!tok) return 1;
    const val = tok.endsWith('%') ? Number.parseFloat(tok) / 100 : Number.parseFloat(tok);
    return Number.isFinite(val) ? Math.min(1, Math.max(0, val)) : 1;
}

/**
 * @param {string} tok
 * @returns {number}
 */
function parseCssRgbChannelToken(tok) {
    const val = tok.endsWith('%') ? (Number.parseFloat(tok) / 100) * 255 : Number.parseFloat(tok);
    return Number.isFinite(val) ? Math.min(255, Math.max(0, val)) : 0;
}

/**
 * Parses a validated CSS color (#hex, rgb/rgba, hsl/hsla) into RGBA.
 * @param {string} colorStr
 * @returns {RgbaColor | null}
 */
function parseCssColorToRgba(colorStr) {
    const clean = sanitizeCssColor(colorStr);
    if (!clean) return null;

    if (clean.startsWith('#')) {
        const hex = clean.slice(1);
        if (hex.length === 3 || hex.length === 4) {
            const r = Number.parseInt(hex[0] + hex[0], 16);
            const g = Number.parseInt(hex[1] + hex[1], 16);
            const b = Number.parseInt(hex[2] + hex[2], 16);
            const a = hex.length === 4 ? Number.parseInt(hex[3] + hex[3], 16) / 255 : 1;
            return { r, g, b, a };
        }
        if (hex.length === 6 || hex.length === 8) {
            const r = Number.parseInt(hex.slice(0, 2), 16);
            const g = Number.parseInt(hex.slice(2, 4), 16);
            const b = Number.parseInt(hex.slice(4, 6), 16);
            const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1;
            return { r, g, b, a };
        }
        return null;
    }

    const innerMatch = clean.match(/^(rgba?|hsla?)\(([^)]+)\)$/i);
    if (!innerMatch) return null;
    const fn = innerMatch[1].toLowerCase();
    const tokens = innerMatch[2].replace(/\//g, ' ').replace(/,/g, ' ').trim().split(/\s+/).filter(Boolean);
    if (tokens.length < 3) return null;

    if (fn === 'rgb' || fn === 'rgba') {
        return {
            r: parseCssRgbChannelToken(tokens[0]),
            g: parseCssRgbChannelToken(tokens[1]),
            b: parseCssRgbChannelToken(tokens[2]),
            a: parseCssAlphaToken(tokens[3]),
        };
    }

    let hue = Number.parseFloat(tokens[0]);
    if (!Number.isFinite(hue)) return null;
    const hTok = tokens[0].toLowerCase();
    if (hTok.endsWith('rad')) hue = (hue * 180) / Math.PI;
    else if (hTok.endsWith('grad')) hue *= 0.9;
    else if (hTok.endsWith('turn')) hue *= 360;
    const sat = Math.min(1, Math.max(0, Number.parseFloat(tokens[1]) / 100));
    const lig = Math.min(1, Math.max(0, Number.parseFloat(tokens[2]) / 100));
    const rgb = hslToRgb(hue, sat, lig);
    return { ...rgb, a: parseCssAlphaToken(tokens[3]) };
}

/**
 * Formats an RGBA color cleanly as `rgba(r, g, b, a)` or `rgb(r, g, b)`.
 * @param {RgbaColor} c
 * @returns {string}
 */
function formatRgbaColor(c) {
    const r = Math.min(255, Math.max(0, Math.round(c.r)));
    const g = Math.min(255, Math.max(0, Math.round(c.g)));
    const b = Math.min(255, Math.max(0, Math.round(c.b)));
    const a = Math.min(1, Math.max(0, Math.round(c.a * 1000) / 1000));
    return a >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${a})`;
}

/**
 * Composites foreground RGBA over background RGBA using source-over blending.
 * @param {RgbaColor} fg
 * @param {RgbaColor} bg
 * @returns {RgbaColor}
 */
function compositeRgbaOver(fg, bg) {
    const outA = fg.a + bg.a * (1 - fg.a);
    if (outA <= 0) return { r: 0, g: 0, b: 0, a: 0 };
    return {
        r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / outA,
        g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / outA,
        b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / outA,
        a: outA,
    };
}

/**
 * @param {number} c255
 * @returns {number}
 */
function srgbToLinear(c255) {
    const s = Math.min(255, Math.max(0, c255)) / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/**
 * Computes WCAG 2.1 relative luminance for an RGB color.
 * @param {{ r: number, g: number, b: number }} rgb
 * @returns {number}
 */
function relativeLuminance(rgb) {
    return 0.2126 * srgbToLinear(rgb.r)
        + 0.7152 * srgbToLinear(rgb.g)
        + 0.0722 * srgbToLinear(rgb.b);
}

/**
 * Computes WCAG 2.1 contrast ratio between two opaque RGB colors.
 * @param {{ r: number, g: number, b: number }} c1
 * @param {{ r: number, g: number, b: number }} c2
 * @returns {number}
 */
function wcagContrastRatio(c1, c2) {
    const l1 = relativeLuminance(c1);
    const l2 = relativeLuminance(c2);
    const lighter = Math.max(l1, l2);
    const darker = Math.min(l1, l2);
    return (lighter + 0.05) / (darker + 0.05);
}

/**
 * @param {RgbaColor} color
 * @param {number} minAlpha
 * @returns {RgbaColor}
 */
function clampMinAlpha(color, minAlpha) {
    return color.a < minAlpha ? { ...color, a: minAlpha } : color;
}

/**
 * Extracts a safe same-origin background URL and fit mode from `#bg1`.
 * @param {any} doc
 * @param {any} win
 * @param {(el: any) => any} getCS
 * @returns {{ bgUrl: string, bgFit: 'cover' | 'contain' | 'stretch' | 'center' }}
 */
function extractBg1Info(doc, win, getCS) {
    const bg1 = typeof doc?.querySelector === 'function'
        ? doc.querySelector('#bg1')
        : (typeof doc?.getElementById === 'function' ? doc.getElementById('bg1') : null);
    if (!bg1) return { bgUrl: '', bgFit: 'cover' };

    let bgStyle = null;
    try {
        bgStyle = getCS(bg1);
    } catch {
        bgStyle = null;
    }

    const csBgImg = readComputedProp(bgStyle, 'background-image') || String(bgStyle?.backgroundImage || '');
    const rawBgImg = (csBgImg && csBgImg.toLowerCase() !== 'none')
        ? csBgImg
        : String(bg1?.style?.backgroundImage || '');
    const rawBgSize = (
        readComputedProp(bgStyle, 'background-size')
        || String(bgStyle?.backgroundSize || '')
        || String(bg1?.style?.backgroundSize || '')
    ).trim().toLowerCase();

    /** @type {'cover' | 'contain' | 'stretch' | 'center'} */
    let bgFit = 'cover';
    if (bg1.classList?.contains?.('bg_contain') || bg1.classList?.contains?.('contain') || rawBgSize === 'contain') {
        bgFit = 'contain';
    } else if (bg1.classList?.contains?.('bg_stretch') || bg1.classList?.contains?.('stretch') || rawBgSize === '100% 100%') {
        bgFit = 'stretch';
    } else if (bg1.classList?.contains?.('bg_center') || bg1.classList?.contains?.('center') || rawBgSize === 'auto') {
        bgFit = 'center';
    }

    let bgUrl = '';
    const urlMatch = rawBgImg.match(/url\(\s*(?:"([^"]+)"|'([^']+)'|([^)"']+))\s*\)/i);
    if (urlMatch) {
        const rawUrl = stripControlChars(urlMatch[1] ?? urlMatch[2] ?? urlMatch[3] ?? '');
        if (rawUrl && !isDangerousUrl(rawUrl, false)) {
            try {
                const baseHref = String(win?.location?.href || doc?.defaultView?.location?.href || 'http://127.0.0.1:8000/');
                const baseUrl = new URL(baseHref);
                const resolved = new URL(rawUrl, baseUrl);
                if (
                    resolved.origin === baseUrl.origin
                    && (resolved.protocol === 'http:' || resolved.protocol === 'https:')
                ) {
                    const pathname = resolved.pathname;
                    let decodedPath = pathname;
                    try {
                        decodedPath = decodeURIComponent(pathname);
                    } catch {
                        // Keep raw pathname when percent-encoding is malformed
                    }
                    if (!/\.(?:svg|svgz)$/i.test(pathname) && !/\.(?:svg|svgz)$/i.test(decodedPath)) {
                        if (pathname.startsWith(`${ROUTE_IMG_PROXY}`)) {
                            bgUrl = `${pathname}${resolved.search}`;
                        } else if (LOCAL_IMG_ROOTS.some((root) => pathname.startsWith(root))) {
                            bgUrl = rewriteLocalStImageUrl(pathname, 960);
                        } else {
                            bgUrl = `${pathname}${resolved.search}`;
                        }
                    }
                }
            } catch {
                bgUrl = '';
            }
        }
    }

    return { bgUrl, bgFit };
}

/**
 * Extracts live PC `--SmartTheme*` CSS variables & `#bg1` wallpaper with no-blur alpha clamping
 * and WCAG contrast verification so Lite Companion mirrors the desktop theme cleanly.
 * @param {any} doc
 * @param {any} [win]
 * @returns {PcThemeSnapshot | null}
 */
export function extractPcThemeSnapshot(doc, win) {
    if (!doc || !doc.documentElement) return null;
    const getCS = typeof win?.getComputedStyle === 'function'
        ? win.getComputedStyle.bind(win)
        : (typeof doc?.defaultView?.getComputedStyle === 'function'
            ? doc.defaultView.getComputedStyle.bind(doc.defaultView)
            : (typeof globalThis !== 'undefined' && typeof /** @type {any} */ (globalThis).getComputedStyle === 'function'
                ? /** @type {any} */ (globalThis).getComputedStyle.bind(globalThis)
                : null));
    if (!getCS) return null;

    let rootStyle = null;
    try {
        rootStyle = getCS(doc.documentElement);
    } catch {
        return null;
    }
    if (!rootStyle) return null;

    const rawVars = {
        body: readComputedProp(rootStyle, '--SmartThemeBodyColor'),
        em: readComputedProp(rootStyle, '--SmartThemeEmColor'),
        underline: readComputedProp(rootStyle, '--SmartThemeUnderlineColor'),
        quote: readComputedProp(rootStyle, '--SmartThemeQuoteColor'),
        blurTint: readComputedProp(rootStyle, '--SmartThemeBlurTintColor'),
        chatTint: readComputedProp(rootStyle, '--SmartThemeChatTintColor'),
        userBg: readComputedProp(rootStyle, '--SmartThemeUserMesBlurTintColor'),
        botBg: readComputedProp(rootStyle, '--SmartThemeBotMesBlurTintColor'),
        border: readComputedProp(rootStyle, '--SmartThemeBorderColor'),
    };
    const hasAnySmartThemeVar = Object.values(rawVars).some((v) => v.length > 0);
    if (!hasAnySmartThemeVar) return null;

    const { bgUrl, bgFit } = extractBg1Info(doc, win, getCS);
    const bubblechat = Boolean(doc.body?.classList?.contains?.('bubblechat'));
    const fontFamily = sanitizeFontFamily(readComputedProp(rootStyle, '--mainFontFamily'));

    let rawFontSize = readComputedProp(rootStyle, '--mainFontSize');
    if (!rawFontSize && doc.body) {
        try {
            const bodyStyle = getCS(doc.body);
            rawFontSize = readComputedProp(bodyStyle, 'font-size') || String(bodyStyle?.fontSize || '');
        } catch {
            rawFontSize = '';
        }
    }
    let fontSizePx = 15;
    if (rawFontSize) {
        const lowerFs = rawFontSize.trim().toLowerCase();
        const parsedFs = Number.parseFloat(lowerFs);
        if (Number.isFinite(parsedFs) && parsedFs > 0) {
            const px = (lowerFs.endsWith('rem') || lowerFs.endsWith('em')) ? parsedFs * 16 : parsedFs;
            fontSizePx = Math.min(18, Math.max(13, Math.round(px * 10) / 10));
        }
    }

    const parsedSurface = parseCssColorToRgba(rawVars.blurTint);
    const parsedChatTint = parseCssColorToRgba(rawVars.chatTint);
    const parsedBotBg = parseCssColorToRgba(rawVars.botBg);
    const parsedUserBg = parseCssColorToRgba(rawVars.userBg);

    const hintBg = parsedSurface || parsedBotBg || parsedChatTint;
    const baseBackdrop = (hintBg && relativeLuminance(hintBg) > 0.5)
        ? { r: 245, g: 247, b: 250, a: 1 }
        : { r: 15, g: 17, b: 23, a: 1 };

    let surfaceRgba = parsedSurface || { ...baseBackdrop, a: 0.92 };
    let chatTintRgba = parsedChatTint || { ...surfaceRgba, a: bgUrl ? 0.52 : surfaceRgba.a };
    let botRgba = parsedBotBg || { ...surfaceRgba, a: bgUrl ? 0.84 : surfaceRgba.a };
    let userRgba = parsedUserBg || { ...botRgba };

    if (bgUrl) {
        surfaceRgba = clampMinAlpha(surfaceRgba, 0.92);
        chatTintRgba = clampMinAlpha(chatTintRgba, 0.45);
        botRgba = clampMinAlpha(botRgba, 0.78);
        userRgba = clampMinAlpha(userRgba, 0.78);
    }

    const effChatBg = compositeRgbaOver(chatTintRgba, baseBackdrop);
    const effCardBg = compositeRgbaOver(botRgba, effChatBg);
    const lightTextRgb = { r: 237, g: 242, b: 249 };
    const darkTextRgb = { r: 15, g: 23, b: 42 };
    const isLight = wcagContrastRatio(effCardBg, darkTextRgb) > wcagContrastRatio(effCardBg, lightTextRgb);

    const safeBodyFallback = isLight ? '#0f172a' : '#edf2f9';
    let bodyColor = sanitizeCssColor(rawVars.body);
    const bodyRgba = bodyColor ? parseCssColorToRgba(bodyColor) : null;
    if (!bodyRgba || wcagContrastRatio(compositeRgbaOver(bodyRgba, effCardBg), effCardBg) < 4.5) {
        bodyColor = safeBodyFallback;
    }

    /**
     * @param {string} rawVal
     * @param {string} fallbackHex
     * @returns {string}
     */
    const ensureReadableAccent = (rawVal, fallbackHex) => {
        const clean = sanitizeCssColor(rawVal);
        const parsed = clean ? parseCssColorToRgba(clean) : null;
        if (parsed && wcagContrastRatio(compositeRgbaOver(parsed, effCardBg), effCardBg) >= 3.0) {
            return clean;
        }
        const fbRgba = parseCssColorToRgba(fallbackHex);
        if (fbRgba && wcagContrastRatio(fbRgba, effCardBg) >= 3.0) {
            return fallbackHex;
        }
        return bodyColor;
    };

    const emColor = ensureReadableAccent(rawVars.em, isLight ? '#475569' : '#cbd5e1');
    const quoteColor = ensureReadableAccent(rawVars.quote, isLight ? '#b45309' : '#f59e0b');
    const underlineColor = ensureReadableAccent(rawVars.underline, isLight ? '#1d4ed8' : '#7dd3fc');
    const borderColor = sanitizeCssColor(rawVars.border) || (isLight ? 'rgba(15, 23, 42, 0.14)' : 'rgba(255, 255, 255, 0.14)');

    return {
        bodyColor,
        emColor,
        underlineColor,
        quoteColor,
        surfaceBg: formatRgbaColor(surfaceRgba),
        chatTint: formatRgbaColor(chatTintRgba),
        botBg: formatRgbaColor(botRgba),
        userBg: formatRgbaColor(userRgba),
        borderColor,
        fontFamily,
        fontSizePx,
        bubblechat,
        bgUrl,
        bgFit,
        isLight,
        scrimAlpha: bgUrl ? Math.max(0.45, Math.round(chatTintRgba.a * 1000) / 1000) : 0,
    };
}

/**
 * Reads an attribute value from a live DOM element or mock node safely.
 * @param {any} node
 * @param {string} attrName
 * @returns {string | null}
 */
function readDomAttr(node, attrName) {
    if (!node) return null;
    if (typeof node.getAttribute === 'function') {
        const v = node.getAttribute(attrName);
        if (v !== null && v !== undefined) return String(v);
    }
    const rawAttrs = node.attributes || [];
    const target = attrName.toLowerCase();
    for (let i = 0; i < rawAttrs.length; i++) {
        const a = rawAttrs[i];
        if (a && String(a.name || '').toLowerCase() === target) {
            return String(a.value ?? '');
        }
    }
    return null;
}

/**
 * @param {any} node
 * @param {string} attrName
 * @returns {boolean}
 */
function hasDomAttr(node, attrName) {
    if (!node) return false;
    if (typeof node.hasAttribute === 'function') {
        if (node.hasAttribute(attrName)) return true;
    }
    return readDomAttr(node, attrName) !== null;
}

/**
 * Filters out internal `lt-*` / `lt_*` class tokens from card or mirror elements.
 * @param {string} rawClass
 * @returns {string}
 */
function sanitizeMirrorClassList(rawClass) {
    return String(rawClass || '')
        .split(/\s+/)
        .filter((tok) => tok && !/^lt[-_]/i.test(tok))
        .join(' ');
}

/**
 * Serializes live same-origin iframe DOM nodes for interactive mirror transport while
 * assigning deterministic `data-st-m-id` handles onto live interactive controls.
 * @param {ArrayLike<any>} nodes
 * @param {{
 *   interactiveCount: number,
 *   canvasCount: number,
 *   bytes: number,
 *   base64Candidates: Base64Candidate[],
 *   rewriteImgSrc?: ((src: string, defaultRewritten: string) => string | null | undefined),
 * }} state
 * @param {number} depth
 * @param {string | null} activeSelectVal
 * @returns {string}
 */
function serializeMirrorDomNodes(nodes, state, depth, activeSelectVal) {
    if (!nodes || depth > 48 || state.bytes >= MAX_MIRROR_HTML_BYTES) return '';
    let out = '';

    for (let i = 0; i < nodes.length; i++) {
        if (state.bytes >= MAX_MIRROR_HTML_BYTES) break;
        const node = nodes[i];
        if (!node) continue;

        if (node.nodeType === 3) {
            const escaped = escapeHtmlText(node.nodeValue || '');
            const b = utf8ByteLength(escaped);
            if (state.bytes + b <= MAX_MIRROR_HTML_BYTES) {
                out += escaped;
                state.bytes += b;
            }
            continue;
        }
        if (node.nodeType !== 1) continue;

        const tag = String(node.tagName || '').toLowerCase();
        if (!tag || MIRROR_FORBIDDEN_SUBTREE_TAGS.has(tag)) continue;

        if (tag === 'canvas') {
            if (state.canvasCount < MAX_MIRROR_CANVASES) {
                const w = Number(node.width) || 0;
                const h = Number(node.height) || 0;
                if (w > 0 && h > 0 && typeof node.toDataURL === 'function') {
                    let dataUri = '';
                    try {
                        dataUri = String(node.toDataURL('image/webp', 0.82) || '');
                        if (!RASTER_DATA_URI_RE.test(dataUri)) {
                            dataUri = String(node.toDataURL('image/png') || '');
                        }
                    } catch {
                        dataUri = '';
                    }
                    const rasterMatch = dataUri.match(RASTER_DATA_URI_RE);
                    if (rasterMatch) {
                        const mime = rasterMatch[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : rasterMatch[1].toLowerCase();
                        const placeholderId = `b64_${state.base64Candidates.length + 1}`;
                        state.base64Candidates.push({ placeholderId, dataUri, mime });
                        state.canvasCount += 1;
                        const imgTag = `<img data-st-b64-slot="${placeholderId}" alt="Canvas preview">`;
                        const b = utf8ByteLength(imgTag);
                        if (state.bytes + b <= MAX_MIRROR_HTML_BYTES) {
                            out += imgTag;
                            state.bytes += b;
                        }
                    }
                }
            }
            continue;
        }

        const inputType = tag === 'input'
            ? String(readDomAttr(node, 'type') || node.type || 'text').trim().toLowerCase()
            : '';
        if (tag === 'input' && (inputType === 'file' || inputType === 'password')) {
            continue;
        }

        const rawHref = tag === 'a' ? (readDomAttr(node, 'href') || '') : '';
        const hasSafeHref = Boolean(rawHref && !isDangerousUrl(rawHref, false));
        const roleAttr = String(readDomAttr(node, 'role') || '').trim().toLowerCase();
        const tabIndexAttr = readDomAttr(node, 'tabindex');
        const isInteractive = (
            tag === 'button'
            || tag === 'summary'
            || tag === 'select'
            || tag === 'textarea'
            || (tag === 'input' && inputType !== 'hidden')
            || (tag === 'a' && hasSafeHref)
            || roleAttr === 'button'
            || hasDomAttr(node, 'onclick')
            || (tabIndexAttr !== null && tabIndexAttr.trim() !== '' && tabIndexAttr.trim() !== '-1')
        );

        let assignedMid = '';
        if (isInteractive && state.interactiveCount < MAX_MIRROR_CONTROLS) {
            assignedMid = `m${state.interactiveCount}`;
            state.interactiveCount += 1;
            try {
                node.setAttribute?.('data-st-m-id', assignedMid);
            } catch {
                // Ignore read-only mock node
            }
        }

        const emitTag = tag === 'form' ? 'div' : tag;
        /** @type {Array<[string, string]>} */
        const attrs = [];
        let imgSrc = '';
        const rawAttrs = node.attributes || [];
        for (let a = 0; a < rawAttrs.length; a++) {
            const attrObj = rawAttrs[a];
            if (!attrObj) continue;
            const name = String(attrObj.name || '').toLowerCase();
            const val = String(attrObj.value ?? '');
            if (!name || name.startsWith('on') || name === 'srcdoc' || name === 'formaction' || name === 'srcset') continue;
            if (name === 'data-st-m-id') continue;
            if (tag === 'img' && name === 'src') {
                imgSrc = val;
                continue;
            }
            if (tag === 'input' && (name === 'value' || name === 'checked')) continue;
            if (tag === 'option' && (name === 'value' || name === 'selected')) continue;
            if (name === 'disabled') continue;

            const isSafeDataAttr = name.startsWith('data-') && !name.startsWith('data-st-');
            if (!MIRROR_ALLOWED_ATTRS.has(name) && !isSafeDataAttr) continue;
            if (name === 'href' && isDangerousUrl(val, false)) continue;
            if (name === 'id' && /^lt[-_]/i.test(val.trim())) continue;
            if (name === 'class') {
                const cleanCls = sanitizeMirrorClassList(val);
                if (cleanCls) attrs.push(['class', cleanCls]);
                continue;
            }
            if (name === 'style') {
                const safeCss = sanitizeInlineStyle(val);
                if (safeCss) attrs.push(['style', safeCss]);
                continue;
            }
            attrs.push([name, val]);
        }

        if (assignedMid) {
            attrs.unshift(['data-st-m-id', assignedMid]);
        }

        const isDisabled = typeof node.disabled === 'boolean' ? node.disabled : hasDomAttr(node, 'disabled');
        if (isDisabled) {
            attrs.push(['disabled', 'disabled']);
        }

        if (tag === 'input') {
            const liveVal = (typeof node.value === 'string' || typeof node.value === 'number')
                ? String(node.value)
                : (readDomAttr(node, 'value') ?? '');
            if (inputType === 'checkbox' || inputType === 'radio') {
                const isChecked = typeof node.checked === 'boolean' ? node.checked : hasDomAttr(node, 'checked');
                if (isChecked) attrs.push(['checked', 'checked']);
                if (liveVal) attrs.push(['value', liveVal]);
            } else if (liveVal !== '') {
                attrs.push(['value', liveVal]);
            }
        } else if (tag === 'option') {
            const optVal = typeof node.value === 'string'
                ? node.value
                : (readDomAttr(node, 'value') ?? String(node.textContent || ''));
            attrs.push(['value', optVal]);
            const isSelected = typeof node.selected === 'boolean'
                ? node.selected
                : (activeSelectVal !== null ? optVal === activeSelectVal : hasDomAttr(node, 'selected'));
            if (isSelected) attrs.push(['selected', 'selected']);
        }

        if (tag === 'img') {
            const verdict = classifyImgSrc(imgSrc, state.base64Candidates, state.rewriteImgSrc);
            if (verdict.action === 'drop') continue;
            if (verdict.action === 'svg_blocked') {
                const b = utf8ByteLength(SVG_BLOCKED_BADGE_HTML);
                if (state.bytes + b <= MAX_MIRROR_HTML_BYTES) {
                    out += SVG_BLOCKED_BADGE_HTML;
                    state.bytes += b;
                }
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

        if (VOID_HTML_TAGS.has(emitTag)) {
            const openTag = `<${emitTag}${attrStr}>`;
            const b = utf8ByteLength(openTag);
            if (state.bytes + b <= MAX_MIRROR_HTML_BYTES) {
                out += openTag;
                state.bytes += b;
            }
            continue;
        }

        const openTag = `<${emitTag}${attrStr}>`;
        const closeTag = `</${emitTag}>`;
        const tagBytes = utf8ByteLength(openTag) + utf8ByteLength(closeTag);
        if (state.bytes + tagBytes > MAX_MIRROR_HTML_BYTES) break;
        state.bytes += tagBytes;

        let innerHtml = '';
        if (tag === 'textarea') {
            const liveText = typeof node.value === 'string' ? node.value : String(node.textContent || '');
            const escaped = escapeHtmlText(liveText);
            const b = utf8ByteLength(escaped);
            if (state.bytes + b <= MAX_MIRROR_HTML_BYTES) {
                innerHtml = escaped;
                state.bytes += b;
            }
        } else {
            const nextSelectVal = tag === 'select' && typeof node.value === 'string' ? node.value : activeSelectVal;
            if (node.childNodes && node.childNodes.length > 0) {
                innerHtml = serializeMirrorDomNodes(node.childNodes, state, depth + 1, nextSelectVal);
            } else if (typeof node.textContent === 'string' && node.textContent.length > 0) {
                const escaped = escapeHtmlText(node.textContent);
                const b = utf8ByteLength(escaped);
                if (state.bytes + b <= MAX_MIRROR_HTML_BYTES) {
                    innerHtml = escaped;
                    state.bytes += b;
                }
            }
        }

        out += `${openTag}${innerHtml}${closeTag}`;
    }

    return out;
}

/**
 * Collects `<style>` block text from an iframe's document head and body.
 * @param {any} iDoc
 * @returns {string}
 */
function collectIframeStyleText(iDoc) {
    /** @type {string[]} */
    const chunks = [];
    if (typeof iDoc?.querySelectorAll === 'function') {
        const styleEls = iDoc.querySelectorAll('style') || [];
        for (let i = 0; i < styleEls.length; i++) {
            const txt = String(styleEls[i]?.textContent ?? styleEls[i]?.innerHTML ?? '');
            if (txt.trim()) chunks.push(txt);
        }
        return chunks.join('\n');
    }
    const scanNodes = (/** @type {ArrayLike<any> | undefined} */ nodes) => {
        if (!nodes) return;
        for (let i = 0; i < nodes.length; i++) {
            const n = nodes[i];
            if (!n || n.nodeType !== 1) continue;
            if (String(n.tagName || '').toLowerCase() === 'style') {
                const txt = String(n.textContent ?? n.innerHTML ?? '');
                if (txt.trim()) chunks.push(txt);
            }
            if (n.childNodes && n.childNodes.length > 0) scanNodes(n.childNodes);
        }
    };
    scanNodes(iDoc?.head?.childNodes);
    scanNodes(iDoc?.body?.childNodes);
    return chunks.join('\n');
}

/**
 * Extracts a sanitized interactive DOM + scoped CSS + canvas mirror from a live same-origin `<iframe>`.
 * @param {any} iframeEl
 * @param {{
 *   mesId?: number,
 *   iframeIdx?: number,
 *   rewriteImgSrc?: (src: string, defaultRewritten: string) => string | null | undefined,
 * }} [options]
 * @returns {{
 *   ok: true,
 *   mesId: number,
 *   iframeIdx: number,
 *   title: string,
 *   mode: 'dom',
 *   html: string,
 *   css: string,
 *   interactiveCount: number,
 *   base64Candidates: Base64Candidate[],
 * } | { ok: false, error: 'CROSS_ORIGIN_IFRAME' }}
 */
export function extractInteractiveIframeMirror(iframeEl, { mesId = 0, iframeIdx = 0, rewriteImgSrc } = {}) {
    let iDoc = null;
    let iBody = null;
    try {
        iDoc = iframeEl?.contentDocument ?? null;
        iBody = iDoc?.body ?? null;
    } catch {
        return { ok: false, error: 'CROSS_ORIGIN_IFRAME' };
    }
    if (!iDoc || !iBody) {
        return { ok: false, error: 'CROSS_ORIGIN_IFRAME' };
    }

    if (typeof iDoc.querySelectorAll === 'function') {
        try {
            const prevTagged = iDoc.querySelectorAll('[data-st-m-id]') || [];
            for (let i = 0; i < prevTagged.length; i++) {
                prevTagged[i]?.removeAttribute?.('data-st-m-id');
            }
        } catch {
            // Ignore minimal mock errors
        }
    }

    const title = stripControlChars(
        readDomAttr(iframeEl, 'title')
        || readDomAttr(iframeEl, 'aria-label')
        || String(iDoc.title || ''),
    ).slice(0, 60);

    const rawCss = collectIframeStyleText(iDoc);
    const css = rawCss ? sanitizeScopedCardCss(rawCss, '#lt_mirror_root', MAX_MIRROR_CSS_BYTES) : '';

    const state = {
        interactiveCount: 0,
        canvasCount: 0,
        bytes: 0,
        /** @type {Base64Candidate[]} */
        base64Candidates: [],
        rewriteImgSrc,
    };

    const html = serializeMirrorDomNodes(iBody.childNodes || [], state, 0, null);
    return {
        ok: true,
        mesId: Number.isFinite(Number(mesId)) ? Math.trunc(Number(mesId)) : 0,
        iframeIdx: Number.isFinite(Number(iframeIdx)) ? Math.trunc(Number(iframeIdx)) : 0,
        title,
        mode: 'dom',
        html,
        css,
        interactiveCount: state.interactiveCount,
        base64Candidates: state.base64Candidates,
    };
}

/**
 * Locates a live `<iframe>` inside `#chat > .mes[mesid="${mesId}"] .mes_text`.
 * @param {any} doc
 * @param {number} mesId
 * @param {number} iframeIdx
 * @returns {any | null}
 */
function findMessageIframe(doc, mesId, iframeIdx) {
    if (!doc || !Number.isInteger(mesId) || mesId < 0 || !Number.isInteger(iframeIdx) || iframeIdx < 0) {
        return null;
    }
    const mesEl = doc.querySelector?.(`#chat > .mes[mesid="${mesId}"]`);
    if (!mesEl) return null;
    let iframes = mesEl.querySelectorAll?.('.mes_text iframe');
    if (!iframes || iframes.length === 0) {
        const mesText = mesEl.querySelector?.('.mes_text');
        iframes = mesText?.querySelectorAll?.('iframe');
    }
    if (!iframes || iframeIdx >= iframes.length) return null;
    return iframes[iframeIdx] || null;
}

/**
 * Finds an element by `data-st-m-id` inside an iframe document (with tree-walk fallback for minimal mock DOMs).
 * @param {any} iDoc
 * @param {string} targetId
 * @returns {any | null}
 */
function findMirrorTargetById(iDoc, targetId) {
    if (!iDoc || !/^m\d{1,3}$/.test(targetId)) return null;
    if (typeof iDoc.querySelector === 'function') {
        const direct = iDoc.querySelector(`[data-st-m-id="${targetId}"]`);
        if (direct) return direct;
    }
    /**
     * @param {ArrayLike<any> | undefined} nodes
     * @returns {any | null}
     */
    const walk = (nodes) => {
        if (!nodes) return null;
        for (let i = 0; i < nodes.length; i++) {
            const n = nodes[i];
            if (!n || n.nodeType !== 1) continue;
            if (readDomAttr(n, 'data-st-m-id') === targetId) return n;
            const found = walk(n.childNodes);
            if (found) return found;
        }
        return null;
    };
    return walk(iDoc.body?.childNodes);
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
 *   mirrorSettleMs?: number,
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
    mirrorSettleMs = MIRROR_SETTLE_MS_DEFAULT,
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
     * @param {number | null} [mesId]
     * @returns {Promise<{ html: string, strippedIframes: number, scopedCss: string }>}
     */
    async function sanitizeAndResolveHtml(rawHtml, mesId = null) {
        const sanitized = sanitizeForLite(rawHtml, { doc, DOMPurify: resolveDOMPurify(), mesId });
        let finalHtml = sanitized.html;
        for (const cand of sanitized.base64Candidates) {
            const url = await uploadBase64Candidate(cand.dataUri, cand.mime);
            finalHtml = replaceBase64Placeholder(finalHtml, cand.placeholderId, url);
        }
        return { html: finalHtml, strippedIframes: sanitized.strippedIframes, scopedCss: sanitized.scopedCss };
    }

    /**
     * Resolves a per-message circular avatar URL (DOM-first, fallback character/user avatar).
     * @param {any} domEl
     * @param {boolean} isDehydrated
     * @param {Record<string, any>} msg
     * @param {any} ctx
     * @returns {string}
     */
    function resolveMessageAvatarUrl(domEl, isDehydrated, msg, ctx) {
        if (msg.is_system) return '';
        if (domEl && !isDehydrated) {
            const imgEl = domEl.querySelector?.('.avatar img');
            const domSrc = String(imgEl?.getAttribute?.('src') || imgEl?.src || '').trim();
            if (domSrc) return normalizeAvatarUrl(domSrc, win);
        }
        if (msg.is_user) {
            const userImg = doc?.querySelector?.('#user_avatar_block .avatar.selected img');
            const userSrc = String(userImg?.getAttribute?.('src') || userImg?.src || '').trim();
            return userSrc ? normalizeAvatarUrl(userSrc, win) : '';
        }
        if (typeof msg.force_avatar === 'string' && msg.force_avatar.trim()) {
            return normalizeAvatarUrl(msg.force_avatar, win);
        }
        if (typeof msg.original_avatar === 'string' && msg.original_avatar.trim()) {
            return buildCharAvatarUrl(msg.original_avatar);
        }
        const charId = ctx?.characterId;
        const activeChar = (charId !== null && charId !== undefined && Array.isArray(ctx?.characters))
            ? ctx.characters[charId]
            : null;
        return activeChar?.avatar ? buildCharAvatarUrl(activeChar.avatar) : '';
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

            const bodyClean = await sanitizeAndResolveHtml(rawHtml, idx);

            let reasoningHtml = '';
            const rawReasoning = msg.extra?.reasoning;
            if (typeof rawReasoning === 'string' && rawReasoning.trim()) {
                const formattedReason = formatViaSt(ctx, rawReasoning, name, isSystem, isUser, idx, true);
                const reasonClean = await sanitizeAndResolveHtml(formattedReason, null);
                reasoningHtml = reasonClean.html;
            }

            out.push({
                id: idx,
                name,
                avatar: resolveMessageAvatarUrl(domEl, isDehydrated, msg, ctx),
                isUser,
                isSystem,
                sendDate: String(msg.send_date ?? ''),
                swipeId: Number.isInteger(msg.swipe_id) ? msg.swipe_id : 0,
                swipeCount: Array.isArray(msg.swipes) ? Math.max(1, msg.swipes.length) : 1,
                html: bodyClean.html,
                scopedCss: bodyClean.scopedCss,
                reasoningHtml,
                strippedIframes: bodyClean.strippedIframes,
            });
        }

        let totalCssBytes = 0;
        for (let i = out.length - 1; i >= 0; i--) {
            const css = typeof out[i].scopedCss === 'string' ? out[i].scopedCss : '';
            if (!css) {
                out[i].scopedCss = '';
                continue;
            }
            const bytes = utf8ByteLength(css);
            if (totalCssBytes + bytes <= MAX_CARD_CSS_SNAPSHOT) {
                totalCssBytes += bytes;
            } else {
                const remaining = MAX_CARD_CSS_SNAPSHOT - totalCssBytes;
                const trimmed = remaining > 0 ? trimScopedCssToBudget(css, remaining) : '';
                out[i].scopedCss = trimmed;
                totalCssBytes += utf8ByteLength(trimmed);
            }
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
        const theme = extractPcThemeSnapshot(doc, win);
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
            theme,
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
            if (type === 'ping' || type === 'mirror_close') {
                await sendCmdAck(clientId, reqId, true);
                return;
            }

            const ctx = resolveContext();
            if (!ctx) throw new Error('SillyTavern context unavailable');

            /**
             * Extracts mirror snapshot, uploads canvas/base64 media, and posts `mirror_resp`.
             * @param {any} iframeEl
             * @param {number} mesId
             * @param {number} iframeIdx
             * @returns {Promise<{ ok: true } | { ok: false, error: string }>}
             */
            const postMirrorFromIframe = async (iframeEl, mesId, iframeIdx) => {
                const mirror = extractInteractiveIframeMirror(iframeEl, { mesId, iframeIdx });
                if (!mirror.ok) {
                    await postJson(ROUTE_LITE_HOST_STATE, {
                        kind: 'mirror_resp',
                        clientId,
                        data: { reqId, mesId, iframeIdx, ok: false, error: mirror.error },
                    });
                    return { ok: false, error: mirror.error };
                }
                let finalHtml = mirror.html;
                for (const cand of mirror.base64Candidates) {
                    const url = await uploadBase64Candidate(cand.dataUri, cand.mime);
                    finalHtml = replaceBase64Placeholder(finalHtml, cand.placeholderId, url);
                }
                const postRes = await postJson(ROUTE_LITE_HOST_STATE, {
                    kind: 'mirror_resp',
                    clientId,
                    data: {
                        reqId,
                        mesId: mirror.mesId,
                        iframeIdx: mirror.iframeIdx,
                        title: mirror.title,
                        mode: mirror.mode,
                        html: finalHtml,
                        css: mirror.css,
                        interactiveCount: mirror.interactiveCount,
                    },
                });
                if (!postRes.ok) {
                    return { ok: false, error: String(postRes.data?.error || 'Mirror post failed') };
                }
                return { ok: true };
            };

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

            if (type === 'new_chat') {
                if (isGeneratingNow(ctx)) throw new Error('Cannot start new chat while generating');
                const newChatBtn = doc?.querySelector?.('#newChatFromManageScreenButton');
                if (newChatBtn && typeof newChatBtn.click === 'function') {
                    newChatBtn.click();
                } else if (typeof ctx.doNewChat === 'function') {
                    await ctx.doNewChat({ deleteCurrentChat: false });
                } else {
                    throw new Error('Không tìm thấy nút tạo chat mới');
                }
                scheduleSnapshotFlush();
                await sendCmdAck(clientId, reqId, true);
                return;
            }

            if (type === 'mirror_open') {
                if (
                    payload.mesId === undefined
                    || payload.mesId === null
                    || payload.mesId === ''
                    || typeof payload.mesId === 'boolean'
                ) {
                    throw new Error('Invalid mesId');
                }
                const mesId = Number(payload.mesId);
                const iframeIdx = Number(payload.iframeIdx ?? 0);
                if (!Number.isInteger(mesId) || mesId < 0 || !Number.isInteger(iframeIdx) || iframeIdx < 0) {
                    throw new Error('Invalid mesId or iframeIdx');
                }
                const iframeEl = findMessageIframe(doc, mesId, iframeIdx);
                if (!iframeEl) throw new Error('IFRAME_NOT_FOUND');
                const res = await postMirrorFromIframe(iframeEl, mesId, iframeIdx);
                if (!res.ok) {
                    await sendCmdAck(clientId, reqId, false, res.error);
                    return;
                }
                await sendCmdAck(clientId, reqId, true);
                return;
            }

            if (type === 'mirror_act') {
                if (
                    payload.mesId === undefined
                    || payload.mesId === null
                    || payload.mesId === ''
                    || typeof payload.mesId === 'boolean'
                ) {
                    throw new Error('Invalid mesId');
                }
                const mesId = Number(payload.mesId);
                const iframeIdx = Number(payload.iframeIdx ?? 0);
                if (!Number.isInteger(mesId) || mesId < 0 || !Number.isInteger(iframeIdx) || iframeIdx < 0) {
                    throw new Error('Invalid mesId or iframeIdx');
                }
                const targetId = String(payload.targetId ?? '').trim();
                const action = String(payload.action ?? '').trim().toLowerCase();
                if (!/^m\d{1,3}$/.test(targetId)) throw new Error('Invalid mirror targetId');
                if (action !== 'click' && action !== 'input' && action !== 'change') {
                    throw new Error('Invalid mirror action');
                }
                const iframeEl = findMessageIframe(doc, mesId, iframeIdx);
                if (!iframeEl) throw new Error('IFRAME_NOT_FOUND');

                let iDoc = null;
                try {
                    iDoc = iframeEl.contentDocument ?? null;
                } catch {
                    throw new Error('CROSS_ORIGIN_IFRAME');
                }
                if (!iDoc) throw new Error('CROSS_ORIGIN_IFRAME');

                const targetEl = findMirrorTargetById(iDoc, targetId);
                if (!targetEl) throw new Error('Mirror control not found');

                const isDisabled = typeof targetEl.disabled === 'boolean' ? targetEl.disabled : hasDomAttr(targetEl, 'disabled');
                if (isDisabled) throw new Error('Mirror control is disabled');

                const targetTag = String(targetEl.tagName || '').toLowerCase();
                const targetType = targetTag === 'input'
                    ? String(readDomAttr(targetEl, 'type') || targetEl.type || 'text').trim().toLowerCase()
                    : '';
                if (targetTag === 'input' && (targetType === 'file' || targetType === 'password')) {
                    throw new Error('Blocked mirror input type');
                }

                const iWin = iframeEl.contentWindow || iDoc.defaultView || win;
                const EvCtor = iWin?.Event ?? (typeof Event !== 'undefined' ? Event : null);
                const makeEv = (/** @type {string} */ evName) => (
                    EvCtor ? new EvCtor(evName, { bubbles: true }) : { type: evName, bubbles: true }
                );

                if (action === 'click') {
                    if (typeof targetEl.click === 'function') {
                        targetEl.click();
                    } else if (typeof targetEl.dispatchEvent === 'function') {
                        targetEl.dispatchEvent(makeEv('click'));
                    }
                } else {
                    if (targetTag === 'input' && (targetType === 'checkbox' || targetType === 'radio')) {
                        targetEl.checked = Boolean(payload.checked ?? payload.value);
                    } else {
                        targetEl.value = String(payload.value ?? '');
                        if (targetTag === 'select' && targetEl.options) {
                            for (let k = 0; k < targetEl.options.length; k++) {
                                const opt = targetEl.options[k];
                                if (opt) opt.selected = String(opt.value) === targetEl.value;
                            }
                        }
                    }
                    if (typeof targetEl.dispatchEvent === 'function') {
                        targetEl.dispatchEvent(makeEv('input'));
                        targetEl.dispatchEvent(makeEv('change'));
                    }
                }

                if (mirrorSettleMs > 0) {
                    await new Promise((r) => setTimeout(r, mirrorSettleMs));
                } else {
                    await Promise.resolve();
                }

                const res = await postMirrorFromIframe(iframeEl, mesId, iframeIdx);
                scheduleSnapshotFlush();
                if (!res.ok) {
                    await sendCmdAck(clientId, reqId, false, res.error);
                    return;
                }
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

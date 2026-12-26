// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// ST-LagFix v8.0.0 Sidecar (A2): O(T) Incremental Block + rAF-Coalesced AI Stream Renderer

const VOID_HTML_TAGS = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
    'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

// Top-level RPG/LLM prose wrapper tags that wrap an entire streaming response:
// allowing blank-line block commits when only one of these tags is open keeps formatting O(tail)
// while finalization still runs canonical full formatFn(processedText).
const STREAM_OUTER_PROSE_TAGS = new Set([
    'content', 'maintext', 'story', 'response', 'prose',
]);

const STREAM_SAFE_BLOCK_WRAPPERS = new Set([
    'content', 'maintext', 'story', 'response', 'prose',
    'div', 'section', 'article', 'main', 'blockquote',
]);

const STREAM_INNER_PROSE_TAGS = new Set([
    'div', 'section', 'article', 'main', 'blockquote',
]);

const HEAVY_HOLD_TAGS = new Set([
    'style', 'script', 'iframe', 'svg', 'html', 'head',
]);

const HTML_FADE_BYPASS_RE = /<(?:style|script|iframe|svg|div|section|article|details|table|link|form|canvas)\b/i;
const STYLE_TAG_RE = /<style\b|<custom-style\b/i;
const LIKELY_NON_SETHTML_RE = /<[a-zA-Z!/]|\]\(|!\[|\||```|~~~/;
const PLAIN_TEXT_UNSAFE_RE = /[*_`~[\]()<>&\\#\-+=|!"':\r\n{}\u201C\u201D\u00AB\u00BB\u300C\u300D\u300E\u300F\uFF02]/;
const SET_HTML_ALLOWED_TAGS = new Set([
    'p', 'strong', 'em', 'q', 'code', 'br', 'ul', 'ol', 'li',
    'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr',
]);
const SET_HTML_VOID_SLASH_TAGS = new Set(['br', 'hr']);
const ST_BASELINE_DOMPURIFY_HOOKS = {
    afterSanitizeAttributes: 1,
    uponSanitizeAttribute: 1,
    uponSanitizeElement: 1,
};

/**
 * Returns true when text contains no Markdown, HTML, escape, macro, regex, quote, or newline triggers.
 * @param {unknown} text
 * @returns {boolean}
 */
export function isPlainTextAppendSafe(text) {
    return typeof text === 'string' && text.length > 0 && !PLAIN_TEXT_UNSAFE_RE.test(text);
}

/**
 * @param {unknown} overrides
 * @returns {boolean}
 */
function hasNonEmptySanitizerOverrides(overrides) {
    return Boolean(overrides && typeof overrides === 'object' && Object.keys(overrides).length > 0);
}

/**
 * Detects whether third-party DOMPurify hooks or opt-out flags disable native `Element.setHTML()`.
 * @param {{ hasThirdPartyHooks?: boolean, domPurify?: any }} [options]
 * @returns {boolean}
 */
export function hasThirdPartyDomPurifyHooks(options = {}) {
    if (options && options.hasThirdPartyHooks === true) return true;
    const g = typeof globalThis !== 'undefined' ? /** @type {any} */ (globalThis) : null;
    if (g && (g.__ST_V13_DISABLE_SETHTML__ === true || g.__ST_HAS_3P_PURIFY_HOOKS__ === true)) return true;
    const purify = options?.domPurify ?? (g ? g.DOMPurify : null);
    const hooks = purify && typeof purify.hooks === 'object' && purify.hooks !== null ? purify.hooks : null;
    if (hooks) {
        for (const key of Object.keys(hooks)) {
            const list = hooks[key];
            if (!Array.isArray(list)) continue;
            const baseline = Object.prototype.hasOwnProperty.call(ST_BASELINE_DOMPURIFY_HOOKS, key)
                ? ST_BASELINE_DOMPURIFY_HOOKS[key]
                : 0;
            if (list.length > baseline) return true;
        }
    }
    return false;
}

/**
 * Pure guard allowing native `Element.setHTML()` only for attribute-free clean Markdown HTML.
 * @param {unknown} html
 * @param {{ hasThirdPartyHooks?: boolean, sanitizerOverrides?: Record<string, any> | null, domPurify?: any }} [options]
 * @returns {boolean}
 */
export function isCleanMarkdownForSetHtml(html, options = {}) {
    if (typeof html !== 'string' || html.length === 0) return false;
    if (hasNonEmptySanitizerOverrides(options?.sanitizerOverrides)) return false;
    if (hasThirdPartyDomPurifyHooks(options)) return false;
    if (html.includes('<!--') || html.includes('<?') || html.includes('<!')) return false;

    let idx = html.indexOf('<');
    while (idx !== -1) {
        const gt = html.indexOf('>', idx + 1);
        if (gt === -1) return false;
        const inner = html.slice(idx + 1, gt);
        const match = inner.match(/^(\/?)([a-zA-Z][a-zA-Z0-9]*)(\s*\/)?\s*$/);
        if (!match) return false;
        const isClosing = match[1] === '/';
        const tag = match[2].toLowerCase();
        const isSelfClosing = Boolean(match[3]);
        if (!SET_HTML_ALLOWED_TAGS.has(tag)) return false;
        if (isClosing && isSelfClosing) return false;
        if (isSelfClosing && !SET_HTML_VOID_SLASH_TAGS.has(tag)) return false;
        idx = html.indexOf('<', gt + 1);
    }
    return true;
}

function getPlainTailTextNode(tailEl) {
    if (!tailEl || !tailEl.childNodes || tailEl.childNodes.length !== 1) return null;
    const p = tailEl.childNodes[0];
    if (!p || p.nodeType !== 1 || String(p.tagName || p.nodeName || '').toUpperCase() !== 'P') return null;
    if (!p.childNodes || p.childNodes.length !== 1) return null;
    const textNode = p.childNodes[0];
    if (!textNode || textNode.nodeType !== 3 || typeof textNode.appendData !== 'function') return null;
    return textNode;
}

function shieldHeavyPreIfNeeded(dom, hasPreHint) {
    if (typeof globalThis === 'undefined' || typeof globalThis.__ST_SHIELD_HEAVY_PRE__ !== 'function') return;
    const hasPre = hasPreHint === true
        ? true
        : (hasPreHint === false ? false : Boolean(typeof dom.querySelector === 'function' && dom.querySelector('pre')));
    if (!hasPre) return;
    try { globalThis.__ST_SHIELD_HEAVY_PRE__(dom); } catch {}
}

/**
 * @param {any} el
 * @returns {boolean}
 */
function isStreamManagedElement(el) {
    if (!el || typeof el !== 'object') return false;
    if (el.classList && typeof el.classList.contains === 'function') {
        return el.classList.contains('st-v8-stream-block') || el.classList.contains('st-v8-stream-tail');
    }
    const cls = typeof el.className === 'string'
        ? el.className
        : (typeof el.getAttribute === 'function' ? String(el.getAttribute('class') || '') : '');
    if (!cls) return false;
    const tokens = cls.trim().split(/\s+/);
    return tokens.includes('st-v8-stream-block') || tokens.includes('st-v8-stream-tail');
}

/**
 * @param {any} dom
 * @returns {boolean}
 */
function hasLiveNonStreamDomChildren(dom) {
    if (!dom || typeof dom !== 'object') return false;
    /** @type {any[]} */
    const elements = [];
    if (dom.children && typeof dom.children.length === 'number') {
        for (let i = 0; i < dom.children.length; i++) {
            const child = dom.children[i];
            if (child && (child.nodeType === undefined || child.nodeType === 1)) {
                elements.push(child);
            }
        }
    } else if (dom.childNodes && typeof dom.childNodes.length === 'number') {
        for (let i = 0; i < dom.childNodes.length; i++) {
            const child = dom.childNodes[i];
            if (child && child.nodeType === 1) {
                elements.push(child);
            }
        }
    }
    if (elements.length === 0) return false;
    for (let i = 0; i < elements.length; i++) {
        if (!isStreamManagedElement(elements[i])) return true;
    }
    return false;
}

/**
 * Detects whether an external rewriter has taken over `.mes_text` during streaming.
 * @param {any} dom
 * @param {any} [st]
 * @returns {boolean}
 */
export function detectExternalStreamingDomRewrite(dom, st = null) {
    if (!dom) return false;
    if (st && st.dom === dom && st.tailEl && st.tailEl.parentNode !== dom && hasLiveNonStreamDomChildren(dom)) {
        return true;
    }
    try {
        if (typeof dom.querySelector === 'function' && dom.querySelector('.vn-block, [data-vn-processed]')) {
            return true;
        }
    } catch {}
    try {
        if (typeof dom.closest === 'function' && dom.closest('.mes')?.dataset?.vnProcessed === '1') {
            return true;
        }
    } catch {}
    return false;
}

/** @type {Map<string, any>} */
const streamStates = new Map();

function syncGlobalStreamActiveFlag() {
    if (typeof globalThis === 'undefined') return;
    const active = streamStates.size > 0;
    const prev = Boolean(globalThis.__ST_STREAM_ACTIVE__);
    let hasExternalCompat = false;
    for (const entry of streamStates.values()) {
        if (entry?.externalDomCompat === true) {
            hasExternalCompat = true;
            break;
        }
    }
    globalThis.__ST_STREAM_ACTIVE__ = active;
    globalThis.__ST_STREAM_EXTERNAL_DOM_COMPAT__ = hasExternalCompat;
    if (prev && !active && globalThis.__ST_STREAM_SETTLED_HOOKS__ instanceof Set) {
        for (const fn of globalThis.__ST_STREAM_SETTLED_HOOKS__) {
            try { fn(); } catch {}
        }
    }
}

function isTagNameStart(ch) {
    return (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122);
}

function isTagNameChar(ch) {
    return (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || (ch >= 48 && ch <= 57) || ch === 45 || ch === 95 || ch === 58;
}

/**
 * Splits streaming markdown/HTML text into frozen top-level blocks + active tail.
 * Never splits inside open code fences (``` / ~~~) or unclosed HTML/RPG tags.
 * @param {unknown} text
 * @returns {{ committed: Array<{ start: number, end: number, sep: string, text: string }>, tail: string, tailStart: number }}
 */
export function splitSafeStreamBlocks(text) {
    if (typeof text !== 'string' || text.length === 0) {
        return { committed: [], tail: '', tailStart: 0 };
    }

    const len = text.length;
    const tagStack = [];
    let fenceChar = 0; // 96 (`) or 126 (~)
    let fenceLen = 0;

    const committed = [];
    let blockStart = 0;
    let i = 0;
    let atLineStart = true;

    while (i < len) {
        if (atLineStart) {
            // Check code fence at line start (up to 3 leading spaces per CommonMark)
            let p = i;
            let spaces = 0;
            while (p < len && text.charCodeAt(p) === 32 && spaces < 3) {
                p++;
                spaces++;
            }
            const fc = p < len ? text.charCodeAt(p) : 0;
            if (fc === 96 || fc === 126) {
                let run = 0;
                while (p + run < len && text.charCodeAt(p + run) === fc) run++;
                if (run >= 3) {
                    const lineEnd = text.indexOf('\n', p + run);
                    const eol = lineEnd === -1 ? len : lineEnd;
                    if (fenceChar === 0) {
                        if (fc !== 96 || !text.slice(p + run, eol).includes('`')) {
                            fenceChar = fc;
                            fenceLen = run;
                            i = lineEnd === -1 ? len : lineEnd + 1;
                            atLineStart = true;
                            continue;
                        }
                    } else if (fc === fenceChar && run >= fenceLen) {
                        let q = p + run;
                        while (q < len && (text.charCodeAt(q) === 32 || text.charCodeAt(q) === 9)) q++;
                        if (q >= len || text.charCodeAt(q) === 10 || text.charCodeAt(q) === 13) {
                            fenceChar = 0;
                            fenceLen = 0;
                            if (lineEnd === -1) {
                                i = len;
                                atLineStart = true;
                            } else {
                                // Step back onto EOL (\r or \n) so a blank line right after the closing fence can commit.
                                i = (lineEnd > 0 && text.charCodeAt(lineEnd - 1) === 13) ? lineEnd - 1 : lineEnd;
                                atLineStart = false;
                            }
                            continue;
                        }
                    }
                }
            }
            atLineStart = false;
        }

        const ch = text.charCodeAt(i);

        // Inside fenced code block: only advance to next newline
        if (fenceChar !== 0) {
            if (ch === 10) atLineStart = true;
            i++;
            continue;
        }

        // Skip inline backtick code spans cleanly so `<T>` inside code doesn't push tagStack
        if (ch === 96) {
            let run = 1;
            while (i + run < len && text.charCodeAt(i + run) === 96) run++;
            const closeIdx = text.indexOf('`'.repeat(run), i + run);
            if (closeIdx !== -1) {
                const lfBlank = text.indexOf('\n\n', i + run);
                const crlfBlank = text.indexOf('\r\n\r\n', i + run);
                const blankIdx = lfBlank === -1 ? crlfBlank : (crlfBlank === -1 ? lfBlank : Math.min(lfBlank, crlfBlank));
                if (blankIdx === -1 || closeIdx < blankIdx) {
                    i = closeIdx + run;
                    continue;
                }
            }
            i += run;
            continue;
        }

        // Track balanced HTML / custom XML tags
        if (ch === 60) { // '<'
            if (text.startsWith('<!--', i)) {
                const endComment = text.indexOf('-->', i + 4);
                if (endComment === -1) {
                    // Unclosed HTML comment: do not split after this point
                    break;
                }
                i = endComment + 3;
                continue;
            }
            const nextCh = i + 1 < len ? text.charCodeAt(i + 1) : 0;
            if (nextCh === 47) { // '</'
                let p = i + 2;
                if (p < len && isTagNameStart(text.charCodeAt(p))) {
                    const nameStart = p;
                    while (p < len && isTagNameChar(text.charCodeAt(p))) p++;
                    const closeGt = text.indexOf('>', p);
                    if (closeGt !== -1) {
                        const tagName = text.slice(nameStart, p).toLowerCase();
                        const stackIdx = tagStack.lastIndexOf(tagName);
                        if (stackIdx !== -1) {
                            tagStack.length = stackIdx;
                        }
                        i = closeGt + 1;
                        continue;
                    }
                }
            } else if (isTagNameStart(nextCh)) {
                let p = i + 1;
                while (p < len && isTagNameChar(text.charCodeAt(p))) p++;
                const afterName = p < len ? text.charCodeAt(p) : 0;
                if (afterName === 62 || afterName === 32 || afterName === 9 || afterName === 10 || afterName === 13 || afterName === 47) {
                    let q = p;
                    let inQuote = 0;
                    while (q < len) {
                        const qc = text.charCodeAt(q);
                        if (inQuote) {
                            if (qc === inQuote) inQuote = 0;
                        } else if (qc === 34 || qc === 39) {
                            inQuote = qc;
                        } else if (qc === 62) {
                            break;
                        }
                        q++;
                    }
                    if (q >= len) {
                        // Incomplete opening tag currently streaming
                        break;
                    }
                    const tagName = text.slice(i + 1, p).toLowerCase();
                    const selfClosing = text.charCodeAt(q - 1) === 47;
                    if (!selfClosing && !VOID_HTML_TAGS.has(tagName)) {
                        tagStack.push(tagName);
                    }
                    i = q + 1;
                    continue;
                }
            }
        }

        // Check blank line boundary `\n\n` (or `\r\n\r\n`) when stack & fence are empty
        // (or when only a single top-level outer prose wrapper like <content> is open)
        const stackSafeToSplit = tagStack.length === 0
            || (tagStack.length === 1 && STREAM_SAFE_BLOCK_WRAPPERS.has(tagStack[0]))
            || (tagStack.length === 2 && STREAM_OUTER_PROSE_TAGS.has(tagStack[0]) && STREAM_INNER_PROSE_TAGS.has(tagStack[1]));
        if (stackSafeToSplit && fenceChar === 0) {
            let sepLen = 0;
            if (ch === 10 && i + 1 < len && text.charCodeAt(i + 1) === 10) {
                sepLen = 2;
                while (i + sepLen < len && text.charCodeAt(i + sepLen) === 10) sepLen++;
            } else if (ch === 13 && text.startsWith('\r\n\r\n', i)) {
                sepLen = 4;
                while (i + sepLen + 1 < len && text.charCodeAt(i + sepLen) === 13 && text.charCodeAt(i + sepLen + 1) === 10) {
                    sepLen += 2;
                }
            }
            if (sepLen > 0) {
                const sliceText = text.slice(blockStart, i);
                // Guard against cutting inside reference-style link definitions or unfinished markdown tables
                const trimmedTail = sliceText.trimEnd();
                if (trimmedTail.length > 0 && i + sepLen < len) {
                    committed.push({
                        start: blockStart,
                        end: i,
                        sep: text.slice(i, i + sepLen),
                        text: sliceText,
                    });
                    blockStart = i + sepLen;
                    i = blockStart;
                    atLineStart = true;
                    continue;
                }
            }
        }

        if (ch === 10) atLineStart = true;
        i++;
    }

    return {
        committed,
        tail: text.slice(blockStart),
        tailStart: blockStart,
    };
}

function scheduleFrame(fn) {
    if (typeof globalThis.requestAnimationFrame === 'function') {
        return { kind: 'raf', id: globalThis.requestAnimationFrame(fn) };
    }
    return { kind: 'timer', id: setTimeout(fn, 16) };
}

function cancelScheduledFrame(handle) {
    if (!handle) return;
    if (handle.kind === 'raf' && typeof globalThis.cancelAnimationFrame === 'function') {
        globalThis.cancelAnimationFrame(handle.id);
    } else {
        clearTimeout(handle.id);
    }
}

const HEAVY_HTML_DEDUP_BYTES = 131072;
const STREAM_SPACING_STYLE_ID = 'st-v8-stream-spacing-css';

/**
 * @param {unknown} text
 * @returns {{ index: number, tag: string } | null}
 */
export function detectUnclosedHeavyHtmlStart(text) {
    if (typeof text !== 'string' || text.length === 0) return null;
    if (text.indexOf('<') === -1) return null;
    const len = text.length;
    let fenceChar = 0;
    let fenceLen = 0;
    let atLineStart = true;
    const openStack = [];
    let i = 0;

    while (i < len) {
        if (atLineStart) {
            let p = i;
            let spaces = 0;
            while (p < len && text.charCodeAt(p) === 32 && spaces < 3) {
                p++;
                spaces++;
            }
            const fc = p < len ? text.charCodeAt(p) : 0;
            if (fc === 96 || fc === 126) {
                let run = 0;
                while (p + run < len && text.charCodeAt(p + run) === fc) run++;
                if (run >= 3) {
                    const lineEnd = text.indexOf('\n', p + run);
                    const eol = lineEnd === -1 ? len : lineEnd;
                    if (fenceChar === 0) {
                        if (fc !== 96 || !text.slice(p + run, eol).includes('`')) {
                            fenceChar = fc;
                            fenceLen = run;
                            i = lineEnd === -1 ? len : lineEnd + 1;
                            atLineStart = true;
                            continue;
                        }
                    } else if (fc === fenceChar && run >= fenceLen) {
                        let q = p + run;
                        while (q < len && (text.charCodeAt(q) === 32 || text.charCodeAt(q) === 9)) q++;
                        if (q >= len || text.charCodeAt(q) === 10 || text.charCodeAt(q) === 13) {
                            fenceChar = 0;
                            fenceLen = 0;
                            i = lineEnd === -1 ? len : lineEnd + 1;
                            atLineStart = true;
                            continue;
                        }
                    }
                }
            }
            atLineStart = false;
        }

        const ch = text.charCodeAt(i);
        if (fenceChar !== 0) {
            if (ch === 10) atLineStart = true;
            i++;
            continue;
        }

        if (ch === 96) {
            let run = 1;
            while (i + run < len && text.charCodeAt(i + run) === 96) run++;
            const closeIdx = text.indexOf('`'.repeat(run), i + run);
            if (closeIdx !== -1) {
                const nl = text.indexOf('\n', i + run);
                if (nl === -1 || closeIdx < nl) {
                    i = closeIdx + run;
                    continue;
                }
            }
            i += run;
            continue;
        }

        if (ch === 60) {
            if (text.startsWith('<!--', i)) {
                const endComment = text.indexOf('-->', i + 4);
                if (endComment === -1) {
                    return openStack.length > 0 ? openStack[0] : { index: i, tag: 'comment' };
                }
                i = endComment + 3;
                continue;
            }
            const nextCh = i + 1 < len ? text.charCodeAt(i + 1) : 0;
            if (nextCh === 33) {
                const sliceLower = text.slice(i, i + 10).toLowerCase();
                if (sliceLower.startsWith('<!doctype')) {
                    const closeGt = text.indexOf('>', i + 9);
                    if (closeGt === -1) {
                        return openStack.length > 0 ? openStack[0] : { index: i, tag: 'doctype' };
                    }
                    const restLower = text.slice(closeGt + 1).toLowerCase();
                    if (!restLower.includes('</html>')) {
                        return openStack.length > 0 ? openStack[0] : { index: i, tag: 'html' };
                    }
                    i = closeGt + 1;
                    continue;
                }
            } else if (nextCh === 47) {
                let p = i + 2;
                if (p < len && isTagNameStart(text.charCodeAt(p))) {
                    const nameStart = p;
                    while (p < len && isTagNameChar(text.charCodeAt(p))) p++;
                    const closeGt = text.indexOf('>', p);
                    if (closeGt !== -1) {
                        const tagName = text.slice(nameStart, p).toLowerCase();
                        for (let s = openStack.length - 1; s >= 0; s--) {
                            if (openStack[s].tag === tagName) {
                                openStack.length = s;
                                break;
                            }
                        }
                        i = closeGt + 1;
                        continue;
                    }
                }
            } else if (isTagNameStart(nextCh)) {
                let p = i + 1;
                while (p < len && isTagNameChar(text.charCodeAt(p))) p++;
                const afterName = p < len ? text.charCodeAt(p) : 0;
                const tagName = text.slice(i + 1, p).toLowerCase();
                if (HEAVY_HOLD_TAGS.has(tagName) && (afterName === 0 || afterName === 62 || afterName === 32 || afterName === 9 || afterName === 10 || afterName === 13 || afterName === 47)) {
                    let q = p;
                    let inQuote = 0;
                    while (q < len) {
                        const qc = text.charCodeAt(q);
                        if (inQuote) {
                            if (qc === inQuote) inQuote = 0;
                        } else if (qc === 34 || qc === 39) {
                            inQuote = qc;
                        } else if (qc === 62) {
                            break;
                        }
                        q++;
                    }
                    if (q >= len) {
                        return openStack.length > 0 ? openStack[0] : { index: i, tag: tagName };
                    }
                    const selfClosing = text.charCodeAt(q - 1) === 47;
                    if (!selfClosing) {
                        openStack.push({ index: i, tag: tagName });
                    }
                    i = q + 1;
                    continue;
                }
            }
        }

        if (ch === 10) atLineStart = true;
        i++;
    }

    return openStack.length > 0 ? openStack[0] : null;
}

/**
 * @param {unknown} html
 * @returns {boolean}
 */
export function containsHtmlForFadeBypass(html) {
    if (typeof html !== 'string' || html.length === 0) return false;
    return HTML_FADE_BYPASS_RE.test(html);
}

/**
 * @param {Document | null | undefined} doc
 * @returns {boolean}
 */
export function ensureStreamBlockSpacingStyle(doc) {
    if (!doc || !doc.head || typeof doc.getElementById !== 'function' || typeof doc.createElement !== 'function') {
        return false;
    }
    if (doc.getElementById(STREAM_SPACING_STYLE_ID)) return false;
    const styleEl = doc.createElement('style');
    styleEl.id = STREAM_SPACING_STYLE_ID;
    styleEl.textContent =
        '.mes_text .st-v8-stream-block:not(:last-child) > p:last-child,' +
        '.mes_text .st-v8-stream-block:not(:last-child) > content > p:last-child,' +
        '.mes_text .st-v8-stream-block:not(:last-child) > maintext > p:last-child,' +
        '.mes_text .st-v8-stream-block:not(:last-child) > :is(story, response, prose) > p:last-child,' +
        '.mes_text .st-v8-stream-block:not(:last-child) > div > p:last-child{' +
        'margin-bottom:10px;}' +
        '.st-v12-stream-hold{margin:8px 0;padding:6px 10px;border-radius:6px;' +
        'font-size:12px;opacity:0.85;border:1px dashed currentColor;}';
    doc.head.appendChild(styleEl);
    return true;
}

function getNowMs() {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
        return performance.now();
    }
    return Date.now();
}

function computeHeavyFrameCooldownMs(dtMs, maxHtmlLen) {
    if (dtMs < 14 && maxHtmlLen < 49152) return 0;
    const floorMs = maxHtmlLen >= 200000 ? 280 : 90;
    return Math.min(450, Math.max(floorMs, Math.round(dtMs * 3)));
}

function computeHeavyHtmlSig(html) {
    if (typeof html !== 'string' || html.length < HEAVY_HTML_DEDUP_BYTES) return '';
    return `${html.length}:${html.slice(0, 128)}:${html.slice(-128)}`;
}

/**
 * @param {any} dom
 * @param {string} html
 * @param {boolean} streamFadeIn
 * @param {((dom: any, html: string) => void) | null | undefined} applyFadeInFn
 * @param {{ hasThirdPartyHooks?: boolean, sanitizerOverrides?: Record<string, any> | null, domPurify?: any }} [setHtmlOpts]
 * @returns {2 | 3}
 */
function applyHtml(dom, html, streamFadeIn, applyFadeInFn, setHtmlOpts = {}) {
    /** @type {2 | 3} */
    let tier = 3;
    if (streamFadeIn && typeof applyFadeInFn === 'function' && !containsHtmlForFadeBypass(html)) {
        applyFadeInFn(dom, html);
    } else if (!streamFadeIn && typeof dom.setHTML === 'function' && isCleanMarkdownForSetHtml(html, setHtmlOpts)) {
        try {
            dom.setHTML(html);
            tier = 2;
        } catch {
            dom.innerHTML = html;
            tier = 3;
        }
    } else {
        dom.innerHTML = html;
    }
    shieldHeavyPreIfNeeded(dom, typeof html === 'string' && html.includes('<pre'));
    return tier;
}

function buildStreamHoldPlaceholder(tag) {
    const safeTag = String(tag || 'html').replace(/[^a-z0-9_-]/gi, '').slice(0, 16) || 'html';
    return `<div class="st-v12-stream-hold" data-st-hold-tag="${safeTag}">⏳ Đang nạp khung HTML...</div>`;
}

function formatTailWithHeavyGuard(tail, formatFn) {
    if (!tail) return { html: '', heldKey: null, heldTag: null };
    const hold = detectUnclosedHeavyHtmlStart(tail);
    if (!hold) {
        return { html: formatFn(tail), heldKey: null, heldTag: null };
    }
    const visibleTail = hold.index > 0 ? tail.slice(0, hold.index) : '';
    const visibleHtml = visibleTail ? formatFn(visibleTail) : '';
    const placeholder = buildStreamHoldPlaceholder(hold.tag);
    return {
        html: visibleHtml + placeholder,
        heldKey: `${hold.tag}:${visibleTail.length}:${visibleTail.slice(-32)}`,
        heldTag: hold.tag,
    };
}

/**
 * Renders a tail into `tailEl` using Tier 2 (`setHTML`), Tier 3 fragment (`replaceChildren`), or `innerHTML`.
 * @param {any} tailEl
 * @param {string} tail
 * @param {{
 *   formatFn: (text: string) => string,
 *   formatFragmentFn?: ((text: string) => DocumentFragment | null) | null,
 *   streamFadeIn: boolean,
 *   applyFadeInFn?: ((dom: any, html: string) => void) | null,
 *   setHtmlOpts: { hasThirdPartyHooks?: boolean, sanitizerOverrides?: Record<string, any> | null, domPurify?: any },
 * }} opts
 * @returns {{ htmlLen: number, tier: 2 | 3, heldKey: string | null, heldTag: string | null }}
 */
function renderTailWithTiers(tailEl, tail, opts) {
    const { formatFn, formatFragmentFn, streamFadeIn, applyFadeInFn, setHtmlOpts } = opts;
    if (!tail) {
        if (typeof tailEl.replaceChildren === 'function') tailEl.replaceChildren();
        else tailEl.innerHTML = '';
        return { htmlLen: 0, tier: 3, heldKey: null, heldTag: null };
    }
    const hold = detectUnclosedHeavyHtmlStart(tail);
    if (hold) {
        const visibleTail = hold.index > 0 ? tail.slice(0, hold.index) : '';
        const visibleHtml = visibleTail ? formatFn(visibleTail) : '';
        const html = visibleHtml + buildStreamHoldPlaceholder(hold.tag);
        const tier = applyHtml(tailEl, html, streamFadeIn, applyFadeInFn, setHtmlOpts);
        return {
            htmlLen: html.length,
            tier,
            heldKey: `${hold.tag}:${visibleTail.length}:${visibleTail.slice(-32)}`,
            heldTag: hold.tag,
        };
    }

    const canTrySetHtml = !streamFadeIn
        && typeof tailEl.setHTML === 'function'
        && !hasNonEmptySanitizerOverrides(setHtmlOpts.sanitizerOverrides)
        && !hasThirdPartyDomPurifyHooks(setHtmlOpts);
    const hasStyleTag = STYLE_TAG_RE.test(tail);
    const preferFragment = !streamFadeIn
        && !hasStyleTag
        && typeof formatFragmentFn === 'function'
        && typeof tailEl.replaceChildren === 'function'
        && (!canTrySetHtml || LIKELY_NON_SETHTML_RE.test(tail));

    if (preferFragment) {
        try {
            const frag = formatFragmentFn(tail);
            if (frag && typeof frag === 'object' && frag.nodeType === 11) {
                tailEl.replaceChildren(frag);
                shieldHeavyPreIfNeeded(tailEl, null);
                return { htmlLen: tail.length, tier: 3, heldKey: null, heldTag: null };
            }
        } catch {}
    }

    const html = formatFn(tail);
    const tier = applyHtml(tailEl, html, streamFadeIn, applyFadeInFn, setHtmlOpts);
    return { htmlLen: html.length, tier, heldKey: null, heldTag: null };
}

function recordPlainTailIfSafe(st, tailEl, tail, streamFadeIn, heldTag, canPlainTextAppend) {
    if (!canPlainTextAppend || streamFadeIn || heldTag || !isPlainTextAppendSafe(tail)) {
        st.lastPlainTail = null;
        return;
    }
    const textNode = getPlainTailTextNode(tailEl);
    st.lastPlainTail = textNode && textNode.data === tail ? tail : null;
}

/**
 * @param {string | number} messageId
 * @returns {{ mode: string, tier?: 1 | 2 | 3, formattedChars?: number, committedCount?: number, newlyCommitted?: number, tailChars?: number, cooldownMs?: number, holdingTag?: string | null } | null}
 */
export function flushStreamStateNow(messageId) {
    const key = String(messageId);
    const st = streamStates.get(key);
    if (!st || !st.latest) return null;

    if (st.cooldownTimer) {
        clearTimeout(st.cooldownTimer);
        st.cooldownTimer = null;
    }
    if (st.frame) {
        cancelScheduledFrame(st.frame);
        st.frame = null;
    }

    const {
        dom,
        processedText,
        streamFadeIn,
        formatFn,
        formatFragmentFn,
        applyFadeInFn,
        canPlainTextAppend,
        hasThirdPartyHooks,
        sanitizerOverrides,
        domPurify,
    } = st.latest;
    st.latest = null;
    if (!dom) return null;
    if (st.dom === dom && st.lastRenderedText === processedText) {
        return { mode: 'noop_unchanged', formattedChars: 0 };
    }

    const setHtmlOpts = { hasThirdPartyHooks, sanitizerOverrides, domPurify };
    const frameStartMs = getNowMs();
    let renderedHtmlBytes = 0;

    try {
        if (dom.dataset) dom.dataset.stStreamActive = '1';

        if (!st.externalDomCompat && detectExternalStreamingDomRewrite(dom, st)) {
            st.externalDomCompat = true;
            syncGlobalStreamActiveFlag();
        }

        if (st.externalDomCompat) {
            st.dom = dom;
            st.committedTexts = [];
            st.committedNodes = [];
            st.tailEl = null;
            st.lastHeavyBlockSig = '';
            st.lastPlainTail = null;
            st.nextAllowedAt = 0;
            const heldFull = formatTailWithHeavyGuard(processedText, formatFn);
            let fullTier = /** @type {2 | 3} */ (3);
            if (!(heldFull.heldKey && heldFull.heldKey === st.lastHeldKey)) {
                fullTier = applyHtml(dom, heldFull.html, streamFadeIn, applyFadeInFn, setHtmlOpts);
            }
            st.holdingHeavyTag = heldFull.heldTag;
            st.lastHeldKey = heldFull.heldKey;
            st.lastRenderedText = processedText;
            return {
                mode: 'external_compat_sync',
                tier: fullTier,
                formattedChars: processedText.length,
                cooldownMs: 0,
                holdingTag: heldFull.heldTag,
            };
        }

        if (st.forceFull) {
            st.dom = dom;
            st.committedTexts = [];
            st.committedNodes = [];
            st.tailEl = null;
            st.lastHeavyBlockSig = '';
            st.lastPlainTail = null;
            const heldFull = formatTailWithHeavyGuard(processedText, formatFn);
            renderedHtmlBytes += heldFull.html.length;
            let fullTier = /** @type {2 | 3} */ (3);
            if (!(heldFull.heldKey && heldFull.heldKey === st.lastHeldKey)) {
                fullTier = applyHtml(dom, heldFull.html, streamFadeIn, applyFadeInFn, setHtmlOpts);
            }
            st.holdingHeavyTag = heldFull.heldTag;
            st.lastHeldKey = heldFull.heldKey;
            st.lastRenderedText = processedText;
            const cooldownMs = computeHeavyFrameCooldownMs(getNowMs() - frameStartMs, renderedHtmlBytes);
            st.nextAllowedAt = cooldownMs > 0 ? Date.now() + cooldownMs : 0;
            return { mode: 'full_stabilized', tier: fullTier, formattedChars: processedText.length, cooldownMs, holdingTag: heldFull.heldTag };
        }

        const { committed, tail } = splitSafeStreamBlocks(processedText);

        let matchCount = 0;
        if (st.dom === dom && st.tailEl && st.tailEl.parentNode === dom) {
            const limit = Math.min(st.committedTexts.length, committed.length);
            while (matchCount < limit && st.committedTexts[matchCount] === committed[matchCount].text) {
                matchCount++;
            }
        }

        if (st.dom === dom && st.committedTexts.length > 0 && matchCount < st.committedTexts.length) {
            st.prefixResets = (st.prefixResets || 0) + 1;
            if (st.prefixResets >= 6) {
                st.forceFull = true;
                st.committedTexts = [];
                st.committedNodes = [];
                st.tailEl = null;
                st.lastHeavyBlockSig = '';
                st.lastPlainTail = null;
                const heldFull = formatTailWithHeavyGuard(processedText, formatFn);
                renderedHtmlBytes += heldFull.html.length;
                let fullTier = /** @type {2 | 3} */ (3);
                if (!(heldFull.heldKey && heldFull.heldKey === st.lastHeldKey)) {
                    fullTier = applyHtml(dom, heldFull.html, streamFadeIn, applyFadeInFn, setHtmlOpts);
                }
                st.holdingHeavyTag = heldFull.heldTag;
                st.lastHeldKey = heldFull.heldKey;
                st.lastRenderedText = processedText;
                const cooldownMs = computeHeavyFrameCooldownMs(getNowMs() - frameStartMs, renderedHtmlBytes);
                st.nextAllowedAt = cooldownMs > 0 ? Date.now() + cooldownMs : 0;
                return { mode: 'full_stabilized', tier: fullTier, formattedChars: processedText.length, cooldownMs, holdingTag: heldFull.heldTag };
            }
        }

        const renderCommittedBlock = (blockEl, blockText) => {
            const canBlockSetHtml = typeof blockEl.setHTML === 'function'
                && !hasNonEmptySanitizerOverrides(setHtmlOpts.sanitizerOverrides)
                && !hasThirdPartyDomPurifyHooks(setHtmlOpts);
            const hasStyleTag = STYLE_TAG_RE.test(blockText);
            const preferBlockFragment = !hasStyleTag
                && blockText.length < 65536
                && typeof formatFragmentFn === 'function'
                && typeof blockEl.replaceChildren === 'function'
                && (!canBlockSetHtml || LIKELY_NON_SETHTML_RE.test(blockText));
            if (preferBlockFragment) {
                try {
                    const frag = formatFragmentFn(blockText);
                    if (frag && typeof frag === 'object' && frag.nodeType === 11) {
                        blockEl.replaceChildren(frag);
                        renderedHtmlBytes += blockText.length;
                        shieldHeavyPreIfNeeded(blockEl, null);
                        return;
                    }
                } catch {}
            }
            const blockHtml = formatFn(blockText);
            renderedHtmlBytes += blockHtml.length;
            const sig = computeHeavyHtmlSig(blockHtml);
            if (sig && sig === st.lastHeavyBlockSig) {
                blockEl.innerHTML = '';
                return;
            }
            if (sig) st.lastHeavyBlockSig = sig;
            applyHtml(blockEl, blockHtml, false, null, setHtmlOpts);
        };

        const doc = dom.ownerDocument;
        ensureStreamBlockSpacingStyle(doc);
        if (st.dom !== dom || matchCount < st.committedTexts.length || !st.tailEl || st.tailEl.parentNode !== dom) {
            const nextTexts = [];
            const nextNodes = [];
            const builtChildren = [];
            st.lastHeavyBlockSig = '';
            st.lastPlainTail = null;
            for (let idx = 0; idx < committed.length; idx++) {
                const blockText = committed[idx].text;
                const blockEl = doc.createElement('div');
                blockEl.className = 'st-v8-stream-block';
                renderCommittedBlock(blockEl, blockText);
                builtChildren.push(blockEl);
                nextTexts.push(blockText);
                nextNodes.push(blockEl);
            }
            const tailEl = doc.createElement('div');
            tailEl.className = 'st-v8-stream-tail';
            const tailRes = renderTailWithTiers(tailEl, tail, { formatFn, formatFragmentFn, streamFadeIn, applyFadeInFn, setHtmlOpts });
            renderedHtmlBytes += tailRes.htmlLen;
            builtChildren.push(tailEl);

            if (typeof dom.replaceChildren === 'function') {
                dom.replaceChildren(...builtChildren);
            } else {
                dom.innerHTML = '';
                for (let k = 0; k < builtChildren.length; k++) {
                    dom.appendChild(builtChildren[k]);
                }
            }

            st.dom = dom;
            st.committedTexts = nextTexts;
            st.committedNodes = nextNodes;
            st.tailEl = tailEl;
            st.holdingHeavyTag = tailRes.heldTag;
            st.lastHeldKey = tailRes.heldKey;
            st.lastRenderedText = processedText;
            recordPlainTailIfSafe(st, tailEl, tail, streamFadeIn, tailRes.heldTag, canPlainTextAppend !== false);

            const cooldownMs = computeHeavyFrameCooldownMs(getNowMs() - frameStartMs, renderedHtmlBytes);
            st.nextAllowedAt = cooldownMs > 0 ? Date.now() + cooldownMs : 0;

            return {
                mode: 'incremental',
                tier: tailRes.tier,
                committedCount: committed.length,
                newlyCommitted: committed.length,
                tailChars: tail.length,
                cooldownMs,
                holdingTag: tailRes.heldTag,
            };
        }

        const newlyCommitted = committed.length - matchCount;

        // Tier 1: O(delta) direct Text.appendData on plain-text active tail
        if (
            newlyCommitted === 0
            && canPlainTextAppend !== false
            && !streamFadeIn
            && !st.holdingHeavyTag
            && typeof st.lastPlainTail === 'string'
            && st.lastPlainTail.length > 0
            && tail.startsWith(st.lastPlainTail)
        ) {
            const delta = tail.slice(st.lastPlainTail.length);
            if (delta.length > 0 && isPlainTextAppendSafe(tail) && isPlainTextAppendSafe(delta)) {
                const textNode = getPlainTailTextNode(st.tailEl);
                if (textNode && textNode.data === st.lastPlainTail) {
                    textNode.appendData(delta);
                    st.lastPlainTail = tail;
                    st.lastHeldKey = null;
                    st.holdingHeavyTag = null;
                    st.lastRenderedText = processedText;
                    return {
                        mode: 'incremental',
                        tier: 1,
                        committedCount: committed.length,
                        newlyCommitted: 0,
                        tailChars: tail.length,
                        cooldownMs: 0,
                        holdingTag: null,
                    };
                }
            }
        }

        if (newlyCommitted > 0) st.lastPlainTail = null;
        for (let idx = matchCount; idx < committed.length; idx++) {
            const blockText = committed[idx].text;
            const blockEl = doc.createElement('div');
            blockEl.className = 'st-v8-stream-block';
            renderCommittedBlock(blockEl, blockText);
            dom.insertBefore(blockEl, st.tailEl);
            st.committedTexts.push(blockText);
            st.committedNodes.push(blockEl);
        }

        const holdCheck = tail ? detectUnclosedHeavyHtmlStart(tail) : null;
        if (newlyCommitted === 0 && holdCheck) {
            const visibleTailLen = holdCheck.index > 0 ? holdCheck.index : 0;
            const visibleTailSlice = visibleTailLen > 0 ? tail.slice(Math.max(0, visibleTailLen - 32), visibleTailLen) : '';
            const heldKey = `${holdCheck.tag}:${visibleTailLen}:${visibleTailSlice}`;
            if (heldKey === st.lastHeldKey) {
                st.lastRenderedText = processedText;
                return {
                    mode: 'incremental_held_noop',
                    committedCount: committed.length,
                    newlyCommitted: 0,
                    tailChars: tail.length,
                    cooldownMs: 0,
                    holdingTag: holdCheck.tag,
                };
            }
        }

        const tailRes = renderTailWithTiers(st.tailEl, tail, { formatFn, formatFragmentFn, streamFadeIn, applyFadeInFn, setHtmlOpts });
        renderedHtmlBytes += tailRes.htmlLen;
        st.holdingHeavyTag = tailRes.heldTag;
        st.lastHeldKey = tailRes.heldKey;
        st.lastRenderedText = processedText;
        recordPlainTailIfSafe(st, st.tailEl, tail, streamFadeIn, tailRes.heldTag, canPlainTextAppend !== false);

        const cooldownMs = computeHeavyFrameCooldownMs(getNowMs() - frameStartMs, renderedHtmlBytes);
        st.nextAllowedAt = cooldownMs > 0 ? Date.now() + cooldownMs : 0;

        return {
            mode: 'incremental',
            tier: tailRes.tier,
            committedCount: committed.length,
            newlyCommitted,
            tailChars: tail.length,
            cooldownMs,
            holdingTag: tailRes.heldTag,
        };
    } catch {
        clearStreamState(key);
        const fullHtml = formatFn(processedText);
        applyHtml(dom, fullHtml, streamFadeIn, applyFadeInFn, setHtmlOpts);
        return { mode: 'fallback_full', tier: 3, formattedChars: processedText.length };
    }
}

/**
 * @param {string | number} messageId
 * @returns {void}
 */
export function clearStreamState(messageId) {
    const key = String(messageId);
    const st = streamStates.get(key);
    if (st?.cooldownTimer) {
        clearTimeout(st.cooldownTimer);
        st.cooldownTimer = null;
    }
    if (st?.frame) cancelScheduledFrame(st.frame);
    if (st?.dom?.dataset) delete st.dom.dataset.stStreamActive;
    streamStates.delete(key);
    syncGlobalStreamActiveFlag();
}

/**
 * Drop-in replacement for ST's onProgressStreaming formatting + DOM assignment.
 * @param {{
 *   dom: any,
 *   messageId: string | number,
 *   processedText: unknown,
 *   isFinal?: boolean,
 *   streamFadeIn?: boolean,
 *   formatFn: (text: string) => string,
 *   formatFragmentFn?: ((text: string) => DocumentFragment | null) | null,
 *   canPlainTextAppend?: boolean,
 *   hasThirdPartyHooks?: boolean,
 *   sanitizerOverrides?: Record<string, any> | null,
 *   domPurify?: any,
 *   applyFadeInFn?: ((dom: any, html: string) => void) | null,
 *   syncFlush?: boolean,
 * }} options
 * @returns {{ mode: string, tier?: 1 | 2 | 3, formattedChars?: number, committedCount?: number, newlyCommitted?: number, tailChars?: number, cooldownMs?: number, holdingTag?: string | null, waitMs?: number } | null}
 */
export function renderStreamIncremental({
    dom,
    messageId,
    processedText,
    isFinal = false,
    streamFadeIn = false,
    formatFn,
    formatFragmentFn = null,
    canPlainTextAppend = true,
    hasThirdPartyHooks = false,
    sanitizerOverrides = null,
    domPurify = null,
    applyFadeInFn = null,
    syncFlush = false,
}) {
    if (!dom || typeof formatFn !== 'function') return { mode: 'noop' };

    const safeText = typeof processedText === 'string' ? processedText : String(processedText ?? '');
    const key = String(messageId);
    const hasState = streamStates.has(key);
    const setHtmlOpts = { hasThirdPartyHooks, sanitizerOverrides, domPurify };

    if (isFinal || globalThis.__ST_V8_DISABLE_STREAM__ === true || (!hasState && safeText.length < 600)) {
        clearStreamState(key);
        if (dom.dataset) delete dom.dataset.stStreamActive;
        const html = formatFn(safeText);
        const tier = applyHtml(dom, html, streamFadeIn, applyFadeInFn, setHtmlOpts);
        return { mode: 'full', tier, formattedChars: safeText.length };
    }

    let st = streamStates.get(key);
    if (!st) {
        st = {
            frame: null,
            cooldownTimer: null,
            nextAllowedAt: 0,
            lastHeavyBlockSig: '',
            latest: null,
            dom: null,
            committedTexts: [],
            committedNodes: [],
            tailEl: null,
            lastRenderedText: null,
            lastPlainTail: null,
            holdingHeavyTag: null,
            lastHeldKey: null,
            prefixResets: 0,
            forceFull: false,
            externalDomCompat: false,
        };
        streamStates.set(key, st);
        syncGlobalStreamActiveFlag();
    }

    st.latest = {
        dom,
        processedText: safeText,
        streamFadeIn,
        formatFn,
        formatFragmentFn,
        applyFadeInFn,
        canPlainTextAppend,
        hasThirdPartyHooks,
        sanitizerOverrides,
        domPurify,
    };

    if (!st.externalDomCompat && detectExternalStreamingDomRewrite(dom, st)) {
        st.externalDomCompat = true;
        syncGlobalStreamActiveFlag();
    }

    if (syncFlush || st.externalDomCompat) {
        return flushStreamStateNow(key);
    }

    if (!st.frame && !st.cooldownTimer) {
        const waitMs = st.nextAllowedAt > 0 ? (st.nextAllowedAt - Date.now()) : 0;
        if (waitMs > 12) {
            st.cooldownTimer = setTimeout(() => {
                st.cooldownTimer = null;
                if (!st.frame && st.latest) {
                    st.frame = scheduleFrame(() => {
                        flushStreamStateNow(key);
                    });
                }
            }, waitMs);
            return { mode: 'incremental_cooldown', waitMs };
        }
        st.frame = scheduleFrame(() => {
            flushStreamStateNow(key);
        });
    }

    return { mode: 'incremental_queued' };
}

// @ts-check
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

/** @type {Map<string, any>} */
const streamStates = new Map();

function syncGlobalStreamActiveFlag() {
    if (typeof globalThis === 'undefined') return;
    const active = streamStates.size > 0;
    const prev = Boolean(globalThis.__ST_STREAM_ACTIVE__);
    globalThis.__ST_STREAM_ACTIVE__ = active;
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

function applyHtml(dom, html, streamFadeIn, applyFadeInFn) {
    if (streamFadeIn && typeof applyFadeInFn === 'function' && !containsHtmlForFadeBypass(html)) {
        applyFadeInFn(dom, html);
    } else {
        dom.innerHTML = html;
    }
    if (
        typeof html === 'string' &&
        html.includes('<pre') &&
        typeof globalThis !== 'undefined' &&
        typeof globalThis.__ST_SHIELD_HEAVY_PRE__ === 'function'
    ) {
        try { globalThis.__ST_SHIELD_HEAVY_PRE__(dom); } catch {}
    }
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
 * @param {string | number} messageId
 * @returns {{ mode: string, formattedChars?: number, committedCount?: number, newlyCommitted?: number, tailChars?: number, cooldownMs?: number, holdingTag?: string | null } | null}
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

    const { dom, processedText, streamFadeIn, formatFn, applyFadeInFn } = st.latest;
    st.latest = null;
    if (!dom) return null;
    if (st.dom === dom && st.lastRenderedText === processedText) {
        return { mode: 'noop_unchanged', formattedChars: 0 };
    }

    const frameStartMs = getNowMs();
    let renderedHtmlBytes = 0;

    try {
        if (dom.dataset) dom.dataset.stStreamActive = '1';

        if (st.forceFull) {
            st.dom = dom;
            st.committedTexts = [];
            st.committedNodes = [];
            st.tailEl = null;
            st.lastHeavyBlockSig = '';
            const heldFull = formatTailWithHeavyGuard(processedText, formatFn);
            renderedHtmlBytes += heldFull.html.length;
            if (!(heldFull.heldKey && heldFull.heldKey === st.lastHeldKey)) {
                applyHtml(dom, heldFull.html, streamFadeIn, applyFadeInFn);
            }
            st.holdingHeavyTag = heldFull.heldTag;
            st.lastHeldKey = heldFull.heldKey;
            st.lastRenderedText = processedText;
            const cooldownMs = computeHeavyFrameCooldownMs(getNowMs() - frameStartMs, renderedHtmlBytes);
            st.nextAllowedAt = cooldownMs > 0 ? Date.now() + cooldownMs : 0;
            return { mode: 'full_stabilized', formattedChars: processedText.length, cooldownMs, holdingTag: heldFull.heldTag };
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
                const heldFull = formatTailWithHeavyGuard(processedText, formatFn);
                renderedHtmlBytes += heldFull.html.length;
                if (!(heldFull.heldKey && heldFull.heldKey === st.lastHeldKey)) {
                    applyHtml(dom, heldFull.html, streamFadeIn, applyFadeInFn);
                }
                st.holdingHeavyTag = heldFull.heldTag;
                st.lastHeldKey = heldFull.heldKey;
                st.lastRenderedText = processedText;
                const cooldownMs = computeHeavyFrameCooldownMs(getNowMs() - frameStartMs, renderedHtmlBytes);
                st.nextAllowedAt = cooldownMs > 0 ? Date.now() + cooldownMs : 0;
                return { mode: 'full_stabilized', formattedChars: processedText.length, cooldownMs, holdingTag: heldFull.heldTag };
            }
        }

        const buildCommittedHtml = (blockText) => {
            const blockHtml = formatFn(blockText);
            renderedHtmlBytes += blockHtml.length;
            const sig = computeHeavyHtmlSig(blockHtml);
            if (!sig) return blockHtml;
            if (sig === st.lastHeavyBlockSig) return '';
            st.lastHeavyBlockSig = sig;
            return blockHtml;
        };

        const doc = dom.ownerDocument;
        ensureStreamBlockSpacingStyle(doc);
        if (st.dom !== dom || matchCount < st.committedTexts.length || !st.tailEl || st.tailEl.parentNode !== dom) {
            const nextTexts = [];
            const nextNodes = [];
            const builtChildren = [];
            st.lastHeavyBlockSig = '';
            for (let idx = 0; idx < committed.length; idx++) {
                const blockText = committed[idx].text;
                const blockEl = doc.createElement('div');
                blockEl.className = 'st-v8-stream-block';
                blockEl.innerHTML = buildCommittedHtml(blockText);
                builtChildren.push(blockEl);
                nextTexts.push(blockText);
                nextNodes.push(blockEl);
            }
            const tailEl = doc.createElement('div');
            tailEl.className = 'st-v8-stream-tail';
            const heldTail = formatTailWithHeavyGuard(tail, formatFn);
            renderedHtmlBytes += heldTail.html.length;
            applyHtml(tailEl, heldTail.html, streamFadeIn, applyFadeInFn);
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
            st.holdingHeavyTag = heldTail.heldTag;
            st.lastHeldKey = heldTail.heldKey;
            st.lastRenderedText = processedText;

            const cooldownMs = computeHeavyFrameCooldownMs(getNowMs() - frameStartMs, renderedHtmlBytes);
            st.nextAllowedAt = cooldownMs > 0 ? Date.now() + cooldownMs : 0;

            return {
                mode: 'incremental',
                committedCount: committed.length,
                newlyCommitted: committed.length,
                tailChars: tail.length,
                cooldownMs,
                holdingTag: heldTail.heldTag,
            };
        }

        const newlyCommitted = committed.length - matchCount;
        for (let idx = matchCount; idx < committed.length; idx++) {
            const blockText = committed[idx].text;
            const blockHtml = buildCommittedHtml(blockText);
            const blockEl = doc.createElement('div');
            blockEl.className = 'st-v8-stream-block';
            blockEl.innerHTML = blockHtml;
            dom.insertBefore(blockEl, st.tailEl);
            st.committedTexts.push(blockText);
            st.committedNodes.push(blockEl);
        }

        const heldTail = formatTailWithHeavyGuard(tail, formatFn);
        if (newlyCommitted === 0 && heldTail.heldKey && heldTail.heldKey === st.lastHeldKey) {
            st.lastRenderedText = processedText;
            return {
                mode: 'incremental_held_noop',
                committedCount: committed.length,
                newlyCommitted: 0,
                tailChars: tail.length,
                cooldownMs: 0,
                holdingTag: heldTail.heldTag,
            };
        }
        renderedHtmlBytes += heldTail.html.length;
        applyHtml(st.tailEl, heldTail.html, streamFadeIn, applyFadeInFn);
        st.holdingHeavyTag = heldTail.heldTag;
        st.lastHeldKey = heldTail.heldKey;
        st.lastRenderedText = processedText;

        const cooldownMs = computeHeavyFrameCooldownMs(getNowMs() - frameStartMs, renderedHtmlBytes);
        st.nextAllowedAt = cooldownMs > 0 ? Date.now() + cooldownMs : 0;

        return {
            mode: 'incremental',
            committedCount: committed.length,
            newlyCommitted,
            tailChars: tail.length,
            cooldownMs,
            holdingTag: heldTail.heldTag,
        };
    } catch {
        clearStreamState(key);
        const fullHtml = formatFn(processedText);
        applyHtml(dom, fullHtml, streamFadeIn, applyFadeInFn);
        return { mode: 'fallback_full', formattedChars: processedText.length };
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
 *   applyFadeInFn?: ((dom: any, html: string) => void) | null,
 *   syncFlush?: boolean,
 * }} options
 * @returns {{ mode: string, formattedChars?: number, committedCount?: number, newlyCommitted?: number, tailChars?: number, cooldownMs?: number, holdingTag?: string | null, waitMs?: number } | null}
 */
export function renderStreamIncremental({
    dom,
    messageId,
    processedText,
    isFinal = false,
    streamFadeIn = false,
    formatFn,
    applyFadeInFn = null,
    syncFlush = false,
}) {
    if (!dom || typeof formatFn !== 'function') return { mode: 'noop' };

    const safeText = typeof processedText === 'string' ? processedText : String(processedText ?? '');
    const key = String(messageId);
    const hasState = streamStates.has(key);

    if (isFinal || globalThis.__ST_V8_DISABLE_STREAM__ === true || (!hasState && safeText.length < 600)) {
        clearStreamState(key);
        if (dom.dataset) delete dom.dataset.stStreamActive;
        const html = formatFn(safeText);
        applyHtml(dom, html, streamFadeIn, applyFadeInFn);
        return { mode: 'full', formattedChars: safeText.length };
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
            holdingHeavyTag: null,
            lastHeldKey: null,
            prefixResets: 0,
            forceFull: false,
        };
        streamStates.set(key, st);
        syncGlobalStreamActiveFlag();
    }

    st.latest = { dom, processedText: safeText, streamFadeIn, formatFn, applyFadeInFn };

    if (syncFlush) {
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

// @ts-check
const REGEX_PRECEDING_KEYWORDS = new Set([
    'return', 'throw', 'case', 'delete', 'void', 'typeof',
    'in', 'instanceof', 'of', 'new', 'else', 'do', 'await', 'yield',
]);

const REGEX_PRECEDING_PUNCT = new Set([
    '(', '[', '{', ',', ';', ':', '=', '!', '&', '|', '?', '+', '-', '*', '/', '%', '^', '~', '<', '>',
    '==', '===', '!=', '!==', '<=', '>=', '&&', '||', '??', '=>', '+=', '-=', '*=', '/=', '%=', '<<', '>>', '>>>',
]);

function isIdentStart(ch) {
    const c = ch.charCodeAt(0);
    return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || c >= 128;
}

function isIdentPart(ch) {
    const c = ch.charCodeAt(0);
    return isIdentStart(ch) || (c >= 48 && c <= 57);
}

function isDigit(ch) {
    const c = ch.charCodeAt(0);
    return c >= 48 && c <= 57;
}

function canPrecedeRegex(prevTok) {
    if (!prevTok) return true;
    if (prevTok.type === 'keyword') return REGEX_PRECEDING_KEYWORDS.has(prevTok.value);
    if (prevTok.type === 'punct') {
        if (prevTok.value === '++' || prevTok.value === '--' || prevTok.value === ')' || prevTok.value === ']' || prevTok.value === '}') {
            return false;
        }
        return REGEX_PRECEDING_PUNCT.has(prevTok.value) || prevTok.value.endsWith('=');
    }
    return false;
}

const JS_KEYWORDS = new Set([
    'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default',
    'delete', 'do', 'else', 'export', 'extends', 'finally', 'for', 'function', 'if', 'import', 'in',
    'instanceof', 'let', 'new', 'of', 'return', 'static', 'switch', 'this', 'throw', 'try', 'typeof',
    'var', 'void', 'while', 'with', 'yield',
]);

const MULTI_PUNCT = [
    '>>>=', '===', '!==', '>>>', '**=', '<<=', '>>=', '&&=', '||=', '??=', '...',
    '==', '!=', '<=', '>=', '=>', '&&', '||', '??', '++', '--', '**', '<<', '>>', '?.',
    '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=',
];

/**
 * Lexical JS tokenizer skipping whitespace/comments while preserving exact character offsets.
 */
export function tokenizeJs(src) {
    const text = String(src || '');
    const len = text.length;
    const tokens = [];
    const templateBraceStack = [];
    let i = 0;

    const scanTemplateSegment = (startIdx, isHead) => {
        let j = isHead ? startIdx + 1 : startIdx;
        while (j < len) {
            const c = text[j];
            if (c === '\\') {
                j += 2;
                continue;
            }
            if (c === '`') {
                tokens.push({ type: 'template', value: text.slice(startIdx, j + 1), start: startIdx, end: j + 1 });
                return j + 1;
            }
            if (c === '$' && text[j + 1] === '{') {
                tokens.push({ type: 'template_part', value: text.slice(startIdx, j + 2), start: startIdx, end: j + 2 });
                templateBraceStack.push(0);
                return j + 2;
            }
            j++;
        }
        tokens.push({ type: 'template', value: text.slice(startIdx, len), start: startIdx, end: len });
        return len;
    };

    while (i < len) {
        const ch = text[i];

        if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\v' || ch === '\f') {
            i++;
            continue;
        }

        if (ch === '/' && text[i + 1] === '/') {
            i += 2;
            while (i < len && text[i] !== '\n') i++;
            continue;
        }
        if (ch === '/' && text[i + 1] === '*') {
            const closeIdx = text.indexOf('*/', i + 2);
            i = closeIdx === -1 ? len : closeIdx + 2;
            continue;
        }

        if (ch === '\'' || ch === '"') {
            const quote = ch;
            const start = i++;
            while (i < len) {
                const c = text[i];
                if (c === '\\') {
                    i += 2;
                    continue;
                }
                if (c === quote) {
                    i++;
                    break;
                }
                i++;
            }
            tokens.push({ type: 'string', value: text.slice(start, i), start, end: i });
            continue;
        }

        if (ch === '`') {
            i = scanTemplateSegment(i, true);
            continue;
        }

        if (ch === '}' && templateBraceStack.length > 0) {
            const top = templateBraceStack[templateBraceStack.length - 1];
            if (top === 0) {
                templateBraceStack.pop();
                i = scanTemplateSegment(i, false);
                continue;
            }
            templateBraceStack[templateBraceStack.length - 1] = top - 1;
            tokens.push({ type: 'punct', value: '}', start: i, end: i + 1 });
            i++;
            continue;
        }

        if (ch === '{' && templateBraceStack.length > 0) {
            templateBraceStack[templateBraceStack.length - 1]++;
            tokens.push({ type: 'punct', value: '{', start: i, end: i + 1 });
            i++;
            continue;
        }

        if (ch === '/' && canPrecedeRegex(tokens[tokens.length - 1])) {
            const start = i++;
            let inClass = false;
            while (i < len) {
                const c = text[i];
                if (c === '\\') {
                    i += 2;
                    continue;
                }
                if (c === '[') inClass = true;
                else if (c === ']' && inClass) inClass = false;
                else if (c === '/' && !inClass) {
                    i++;
                    while (i < len && isIdentPart(text[i])) i++;
                    break;
                } else if (c === '\n' || c === '\r') {
                    break;
                }
                i++;
            }
            tokens.push({ type: 'regex', value: text.slice(start, i), start, end: i });
            continue;
        }

        if (isDigit(ch) || (ch === '.' && i + 1 < len && isDigit(text[i + 1]))) {
            const start = i;
            if (ch === '0' && (text[i + 1] === 'x' || text[i + 1] === 'X' || text[i + 1] === 'b' || text[i + 1] === 'B' || text[i + 1] === 'o' || text[i + 1] === 'O')) {
                i += 2;
                while (i < len && /[0-9a-fA-Fn_]/.test(text[i])) i++;
            } else {
                while (i < len && /[0-9_]/.test(text[i])) i++;
                if (text[i] === '.') {
                    i++;
                    while (i < len && /[0-9_]/.test(text[i])) i++;
                }
                if (text[i] === 'e' || text[i] === 'E') {
                    i++;
                    if (text[i] === '+' || text[i] === '-') i++;
                    while (i < len && /[0-9_]/.test(text[i])) i++;
                }
                if (text[i] === 'n') i++;
            }
            tokens.push({ type: 'number', value: text.slice(start, i), start, end: i });
            continue;
        }

        if (isIdentStart(ch)) {
            const start = i++;
            while (i < len && isIdentPart(text[i])) i++;
            const val = text.slice(start, i);
            tokens.push({ type: JS_KEYWORDS.has(val) ? 'keyword' : 'ident', value: val, start, end: i });
            continue;
        }

        let matched = '';
        for (const mp of MULTI_PUNCT) {
            if (text.startsWith(mp, i)) {
                matched = mp;
                break;
            }
        }
        if (matched) {
            tokens.push({ type: 'punct', value: matched, start: i, end: i + matched.length });
            i += matched.length;
        } else {
            tokens.push({ type: 'punct', value: ch, start: i, end: i + 1 });
            i++;
        }
    }

    return tokens;
}

function findMatchingBraceToken(tokens, openBraceIdx) {
    let depth = 0;
    for (let i = openBraceIdx; i < tokens.length; i++) {
        const t = tokens[i];
        if (t.type === 'punct' && t.value === '{') depth++;
        else if (t.type === 'punct' && t.value === '}') {
            depth--;
            if (depth === 0) return i;
        }
    }
    return -1;
}

function findMatchingParenToken(tokens, openParenIdx) {
    let depth = 0;
    for (let i = openParenIdx; i < tokens.length; i++) {
        const t = tokens[i];
        if (t.type === 'punct' && t.value === '(') depth++;
        else if (t.type === 'punct' && t.value === ')') {
            depth--;
            if (depth === 0) return i;
        }
    }
    return -1;
}

/**
 * Locates a named JS function declaration or arrow/function assignment structurally.
 */
export function findFunctionBlock(src, fnName, { preTokens = null, occurrence = 0 } = {}) {
    const text = String(src || '');
    const tokens = preTokens || tokenizeJs(text);
    const targetName = String(fnName || '').trim();
    if (!targetName) return null;

    let seen = 0;
    for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];

        // Form 1: [export] [default] [async] function [*] fnName (...) { ... }
        if (tok.type === 'keyword' && tok.value === 'function') {
            let nameIdx = i + 1;
            if (tokens[nameIdx]?.type === 'punct' && tokens[nameIdx].value === '*') nameIdx++;
            if (tokens[nameIdx]?.value === targetName && tokens[nameIdx + 1]?.value === '(') {
                const closeParen = findMatchingParenToken(tokens, nameIdx + 1);
                if (closeParen !== -1 && tokens[closeParen + 1]?.value === '{') {
                    const closeBrace = findMatchingBraceToken(tokens, closeParen + 1);
                    if (closeBrace !== -1) {
                        if (seen++ < occurrence) continue;
                        let declStartIdx = i;
                        let isAsync = false;
                        let isExported = false;
                        if (declStartIdx > 0 && tokens[declStartIdx - 1].value === 'async') {
                            isAsync = true;
                            declStartIdx--;
                        }
                        if (declStartIdx > 0 && tokens[declStartIdx - 1].value === 'default') {
                            declStartIdx--;
                        }
                        if (declStartIdx > 0 && tokens[declStartIdx - 1].value === 'export') {
                            isExported = true;
                            declStartIdx--;
                        }
                        const start = tokens[declStartIdx].start;
                        const headerEnd = tokens[closeParen + 1].start;
                        const bodyStart = tokens[closeParen + 1].end;
                        const bodyEnd = tokens[closeBrace].start;
                        const end = tokens[closeBrace].end;
                        return {
                            name: targetName,
                            start,
                            headerEnd,
                            bodyStart,
                            bodyEnd,
                            end,
                            isAsync,
                            isExported,
                            fullText: text.slice(start, end),
                            bodyText: text.slice(bodyStart, bodyEnd),
                        };
                    }
                }
            }
        }

        // Form 2: [export] (const|let|var) fnName = [async] (... | ident) => { ... } | [async] function (...) { ... }
        if (tok.type === 'keyword' && (tok.value === 'const' || tok.value === 'let' || tok.value === 'var')) {
            const nameTok = tokens[i + 1];
            const eqTok = tokens[i + 2];
            if (nameTok?.value === targetName && eqTok?.value === '=') {
                let cursor = i + 3;
                let isAsync = false;
                if (tokens[cursor]?.value === 'async') {
                    isAsync = true;
                    cursor++;
                }
                let openBraceIdx = -1;
                if (tokens[cursor]?.value === 'function') {
                    cursor++;
                    if (tokens[cursor]?.type === 'ident') cursor++;
                    if (tokens[cursor]?.value === '(') {
                        const cp = findMatchingParenToken(tokens, cursor);
                        if (cp !== -1 && tokens[cp + 1]?.value === '{') openBraceIdx = cp + 1;
                    }
                } else if (tokens[cursor]?.value === '(') {
                    const cp = findMatchingParenToken(tokens, cursor);
                    if (cp !== -1 && tokens[cp + 1]?.value === '=>' && tokens[cp + 2]?.value === '{') {
                        openBraceIdx = cp + 2;
                    }
                } else if ((tokens[cursor]?.type === 'ident') && tokens[cursor + 1]?.value === '=>' && tokens[cursor + 2]?.value === '{') {
                    openBraceIdx = cursor + 2;
                }
                if (openBraceIdx !== -1) {
                    const closeBrace = findMatchingBraceToken(tokens, openBraceIdx);
                    if (closeBrace !== -1) {
                        if (seen++ < occurrence) continue;
                        let declStartIdx = i;
                        let isExported = false;
                        if (declStartIdx > 0 && tokens[declStartIdx - 1].value === 'export') {
                            isExported = true;
                            declStartIdx--;
                        }
                        const start = tokens[declStartIdx].start;
                        const headerEnd = tokens[openBraceIdx].start;
                        const bodyStart = tokens[openBraceIdx].end;
                        const bodyEnd = tokens[closeBrace].start;
                        const end = tokens[closeBrace].end;
                        return {
                            name: targetName,
                            start,
                            headerEnd,
                            bodyStart,
                            bodyEnd,
                            end,
                            isAsync,
                            isExported,
                            fullText: text.slice(start, end),
                            bodyText: text.slice(bodyStart, bodyEnd),
                        };
                    }
                }
            }
        }
    }
    return null;
}

/**
 * @param {string} src
 * @param {string} patternSnippet
 * @param {{ preTokens?: JsToken[] | null, fromIndex?: number }} [options]
 */
export function findStatementAnchor(src, patternSnippet, { preTokens = null, fromIndex = 0 } = {}) {
    const text = String(src || '');
    const tokens = preTokens || tokenizeJs(text);
    const patTokens = tokenizeJs(patternSnippet);
    if (patTokens.length === 0 || tokens.length < patTokens.length) return null;

    const pLen = patTokens.length;
    const limit = tokens.length - pLen;
    for (let i = 0; i <= limit; i++) {
        if (tokens[i].start < fromIndex) continue;
        let matched = true;
        for (let j = 0; j < pLen; j++) {
            const st = tokens[i + j];
            const pt = patTokens[j];
            if (st.type !== pt.type || st.value !== pt.value) {
                matched = false;
                break;
            }
        }
        if (matched) {
            const start = tokens[i].start;
            const end = tokens[i + pLen - 1].end;
            return {
                start,
                end,
                text: text.slice(start, end),
            };
        }
    }
    return null;
}

function detectInnerIndent(text, pos) {
    const lineStart = text.lastIndexOf('\n', pos) + 1;
    const m = text.slice(lineStart, pos).match(/^([ \t]*)/);
    return (m ? m[1] : '') + '    ';
}

/**
 * Idempotently injects code right after the opening brace of a function body.
 */
export function injectAtFunctionStart(src, fnName, marker, snippet) {
    const text = String(src || '');
    if (marker && text.includes(marker)) {
        return { ok: true, alreadyApplied: true, content: text };
    }
    const fn = findFunctionBlock(text, fnName);
    if (!fn) {
        return { ok: false, alreadyApplied: false, content: text, reason: `Function ${fnName} not found` };
    }
    const indent = detectInnerIndent(text, fn.start);
    const body = String(snippet || '').trimEnd();
    const block = marker ? `\n${indent}${marker}\n${body}` : `\n${body}`;
    return {
        ok: true,
        alreadyApplied: false,
        content: text.slice(0, fn.bodyStart) + block + text.slice(fn.bodyStart),
    };
}

/**
 * Idempotently injects code immediately before the closing brace of a function body.
 */
export function injectBeforeFunctionEnd(src, fnName, marker, snippet) {
    const text = String(src || '');
    if (marker && text.includes(marker)) {
        return { ok: true, alreadyApplied: true, content: text };
    }
    const fn = findFunctionBlock(text, fnName);
    if (!fn) {
        return { ok: false, alreadyApplied: false, content: text, reason: `Function ${fnName} not found` };
    }
    const indent = detectInnerIndent(text, fn.start);
    const body = String(snippet || '').trimEnd();
    const block = marker ? `\n${indent}${marker}\n${body}\n` : `\n${body}\n`;
    return {
        ok: true,
        alreadyApplied: false,
        content: text.slice(0, fn.bodyEnd) + block + text.slice(fn.bodyEnd),
    };
}

/**
 * Idempotently replaces a matching token sequence in source with replacement code.
 */
export function replaceTokenSequence(src, patternSnippet, marker, replacement, { fromIndex = 0 } = {}) {
    const text = String(src || '');
    if (marker && text.includes(marker)) {
        return { ok: true, alreadyApplied: true, content: text };
    }
    const anchor = findStatementAnchor(text, patternSnippet, { fromIndex });
    if (!anchor) {
        return { ok: false, alreadyApplied: false, content: text, reason: 'Pattern token sequence not found' };
    }
    return {
        ok: true,
        alreadyApplied: false,
        content: text.slice(0, anchor.start) + String(replacement) + text.slice(anchor.end),
    };
}

/**
 * @typedef {{ type: string, value: string, start: number, end: number }} JsToken
 */
/**
 * @param {string} src
 * @param {string} anchor
 * @param {JsToken[] | null} [preTokens]
 * @returns {{ start: number, end: number, text: string } | null}
 */
function findAnchorRange(src, anchor, preTokens = null) {
    const exactIdx = src.indexOf(anchor);
    if (exactIdx !== -1) {
        return { start: exactIdx, end: exactIdx + anchor.length, text: anchor };
    }
    return findStatementAnchor(src, anchor, { preTokens });
}

export function applyAnchorReplacements(src, specs) {
    const needsTokens = specs.some(([anchor]) => !src.includes(anchor));
    const preTokens = needsTokens ? tokenizeJs(src) : null;
    const resolved = [];
    for (const [anchor, buildReplacement] of specs) {
        const hit = findAnchorRange(src, anchor, preTokens);
        if (!hit) return null;
        resolved.push({ start: hit.start, end: hit.end, buildReplacement, text: hit.text });
    }
    resolved.sort((a, b) => b.start - a.start);
    for (let i = 1; i < resolved.length; i++) {
        if (resolved[i].end > resolved[i - 1].start) return null;
    }
    let out = src;
    for (const item of resolved) {
        out = out.slice(0, item.start) + item.buildReplacement(item.text) + out.slice(item.end);
    }
    return out;
}

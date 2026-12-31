// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// ST-LagFix v12.0.0 / v12.2.0 Sidecar: Reusable Regex Plan Compiler, Shared AC Batch Prefilter & Window Range Math
import {
    isWasmCoreReady,
    wasmAcAddPattern,
    wasmAcBuild,
    wasmAcIsOwner,
    wasmAcReset,
    wasmAcScan,
} from './st-v12-wasm-bridge.js';

/**
 * @typedef {{ t: 0, v: string } | { t: 1, v: number } | { t: 2, v: string }} RegexPlanPart
 * @typedef {{ base: string, staticOnly: boolean, hasMacro: boolean, parts: RegexPlanPart[] | null }} RegexReplacePlan
 * @typedef {{ offsets: number[], totalH: number, gap: number }} RegexSectionMetrics
 */

const MAX_REPL_PLAN_CACHE = 500;
/** @type {Map<string, RegexReplacePlan>} */
const _replPlanCache = new Map();
const _groupTokenRe = /\$(\d+)|\$<([^>]+)>/g;
const _escapeLiterals = new Set(['/', '<', '>', '-', '.', ':', '_', '`', '+', '*', '?', '(', ')', '[', ']', '{', '}', '^', '$', '|', '\\', '"', "'", '!', '=', ',']);

/**
 * @param {unknown} rawRepl
 * @returns {RegexReplacePlan}
 */
export function compileRegexReplacePlan(rawRepl) {
    const key = String(rawRepl ?? '');
    const cached = _replPlanCache.get(key);
    if (cached) return cached;

    const base = key.replace(/\{\{match\}\}/gi, '$0');
    const staticOnly = !base.includes('$') && !base.includes('{{');
    /** @type {RegexPlanPart[] | null} */
    let parts = null;
    if (!staticOnly) {
        parts = [];
        let last = 0;
        _groupTokenRe.lastIndex = 0;
        let m;
        while ((m = _groupTokenRe.exec(base)) !== null) {
            if (m.index > last) parts.push({ t: 0, v: base.slice(last, m.index) });
            if (m[1] !== undefined) parts.push({ t: 1, v: Number(m[1]) });
            else parts.push({ t: 2, v: m[2] });
            last = _groupTokenRe.lastIndex;
        }
        if (last < base.length) parts.push({ t: 0, v: base.slice(last) });
    }
    const plan = { base, staticOnly, hasMacro: base.includes('{{'), parts };
    if (_replPlanCache.size >= MAX_REPL_PLAN_CACHE) {
        const oldestKey = _replPlanCache.keys().next().value;
        if (oldestKey !== undefined) _replPlanCache.delete(oldestKey);
    }
    _replPlanCache.set(key, plan);
    return plan;
}

/**
 * @param {RegexReplacePlan | null | undefined} plan
 * @param {any[]} args
 * @param {((out: string) => string) | null} [postSubFn]
 * @returns {string}
 */
export function runCompiledRegexPlan(plan, args, postSubFn = null) {
    if (!plan) return '';
    if (plan.staticOnly) return plan.base;
    if (!Array.isArray(plan.parts)) return plan.base;
    const namedGroups = args.length > 0 && typeof args[args.length - 1] === 'object' && args[args.length - 1] !== null
        ? args[args.length - 1]
        : null;
    let out = '';
    for (let i = 0; i < plan.parts.length; i++) {
        const p = plan.parts[i];
        if (p.t === 0) out += p.v;
        else if (p.t === 1) out += (p.v < args.length && args[p.v] !== undefined ? String(args[p.v]) : '');
        else if (p.t === 2) out += (namedGroups && namedGroups[p.v] !== undefined ? String(namedGroups[p.v]) : '');
    }
    return plan.hasMacro && typeof postSubFn === 'function' ? postSubFn(out) : out;
}

/**
 * @param {string} pat
 * @returns {string[]}
 */
export function splitRegexTopLevelAlts(pat) {
    const out = [];
    let depth = 0;
    let inClass = false;
    let start = 0;
    for (let i = 0; i < pat.length; i++) {
        const ch = pat[i];
        if (ch === '\\') { i++; continue; }
        if (inClass) { if (ch === ']') inClass = false; continue; }
        if (ch === '[') { inClass = true; continue; }
        if (ch === '(') { depth++; continue; }
        if (ch === ')') { if (depth > 0) depth--; continue; }
        if (ch === '|' && depth === 0) {
            out.push(pat.slice(start, i));
            start = i + 1;
        }
    }
    out.push(pat.slice(start));
    return out;
}

function findMatchingParen(pat, openIdx) {
    let depth = 0;
    let inClass = false;
    for (let i = openIdx; i < pat.length; i++) {
        const ch = pat[i];
        if (ch === '\\') { i++; continue; }
        if (inClass) { if (ch === ']') inClass = false; continue; }
        if (ch === '[') { inClass = true; continue; }
        if (ch === '(') depth++;
        else if (ch === ')') { depth--; if (depth === 0) return i; }
    }
    return -1;
}

function readRegexQuantifier(pat, idx) {
    if (idx >= pat.length) return { endIdx: idx, optional: false };
    const ch = pat[idx];
    let qEnd = idx;
    let optional = false;
    if (ch === '?' || ch === '*') {
        optional = true;
        qEnd = idx + 1;
    } else if (ch === '+') {
        qEnd = idx + 1;
    } else if (ch === '{') {
        const m = /^\{\s*(\d+)\s*(?:,\s*(\d*)\s*)?\}/.exec(pat.slice(idx));
        if (!m) return { endIdx: idx, optional: false, invalidBrace: true };
        optional = Number(m[1]) === 0;
        qEnd = idx + m[0].length;
    } else {
        return { endIdx: idx, optional: false };
    }
    if (qEnd < pat.length && (pat[qEnd] === '?' || pat[qEnd] === '+')) qEnd++;
    return { endIdx: qEnd, optional };
}

/**
 * @param {string} branch
 * @param {string} [flags]
 * @returns {string}
 */
export function extractRegexRequiredLiteral(branch, flags = '') {
    const f = typeof flags === 'string' ? flags : '';
    if (typeof branch !== 'string' || !branch || f.includes('v')) return '';
    const isIgnoreCase = f.includes('i');
    const isUnicode = f.includes('u');
    let best = '';
    let cur = '';
    let aborted = false;
    const flush = () => { if (cur.length > best.length) best = cur; cur = ''; };
    const walk = (seg, insideParens) => {
        for (let i = 0; i < seg.length && !aborted; ) {
            const ch = seg[i];
            if (ch === '^' || ch === '$') { flush(); i++; continue; }
            if (ch === '.') { flush(); i = readRegexQuantifier(seg, i + 1).endIdx; continue; }
            if (ch === '[') {
                flush();
                let j = i + 1;
                while (j < seg.length) {
                    if (seg[j] === '\\') { j += 2; continue; }
                    if (seg[j] === ']') { j++; break; }
                    j++;
                }
                i = readRegexQuantifier(seg, j).endIdx;
                continue;
            }
            if (ch === '(') {
                const close = findMatchingParen(seg, i);
                if (close < 0) { flush(); break; }
                const body = seg.slice(i + 1, close);
                const q = readRegexQuantifier(seg, close + 1);
                let innerStart = 0;
                let zeroWidthPos = false;
                let skipGroup = false;
                if (body.startsWith('?!') || body.startsWith('?<!') || body.startsWith('?<=')) skipGroup = true;
                else if (body.startsWith('?:')) innerStart = 2;
                else if (body.startsWith('?=')) { innerStart = 2; zeroWidthPos = true; }
                else if (/^\?<[^>]+>/.test(body)) innerStart = body.indexOf('>') + 1;
                else if (body.startsWith('?')) skipGroup = true;
                const inner = body.slice(innerStart);
                if (skipGroup || q.optional || splitRegexTopLevelAlts(inner).length > 1) {
                    flush();
                } else if (zeroWidthPos) {
                    flush(); walk(inner, true); flush();
                } else {
                    walk(inner, true);
                    if (q.endIdx > close + 1) flush();
                }
                i = q.endIdx;
                continue;
            }
            if (ch === '\\') {
                if (i + 1 >= seg.length) { flush(); break; }
                const next = seg[i + 1];
                let escEnd = i + 2;
                let litChar = null;
                if (next === 'u') {
                    if (isUnicode && seg[i + 2] === '{') {
                        const m = /^u\{([0-9a-fA-F]+)\}/.exec(seg.slice(i + 1));
                        if (!m) { aborted = true; break; }
                        escEnd = i + 1 + m[0].length;
                        const cp = parseInt(m[1], 16);
                        if (cp > 0x10FFFF) { aborted = true; break; }
                        litChar = (cp >= 0xD800 && cp <= 0xDFFF) ? null : String.fromCodePoint(cp);
                    } else if (/^u[0-9a-fA-F]{4}/.test(seg.slice(i + 1))) {
                        escEnd = i + 6;
                        const code = parseInt(seg.slice(i + 2, i + 6), 16);
                        if (code >= 0xD800 && code <= 0xDBFF && isUnicode && /^\\u[dD][c-fC-F][0-9a-fA-F]{2}/.test(seg.slice(i + 6))) {
                            escEnd = i + 12;
                            litChar = null;
                        } else if (code >= 0xD800 && code <= 0xDFFF) {
                            litChar = null;
                        } else {
                            litChar = String.fromCharCode(code);
                        }
                    }
                } else if (next === 'x') {
                    if (/^x[0-9a-fA-F]{2}/.test(seg.slice(i + 1))) {
                        escEnd = i + 4;
                        litChar = String.fromCharCode(parseInt(seg.slice(i + 2, i + 4), 16));
                    }
                } else if (next === 'p' || next === 'P') {
                    const m = /^[pP]\{[^}]*\}/.exec(seg.slice(i + 1));
                    if (!m) { aborted = true; break; }
                    escEnd = i + 1 + m[0].length;
                } else if (next === 'k') {
                    const m = /^k<[^>]+>/.exec(seg.slice(i + 1));
                    if (m) escEnd = i + 1 + m[0].length;
                } else if (next === 'c') {
                    escEnd = (i + 2 < seg.length && /[A-Za-z]/.test(seg[i + 2])) ? i + 3 : i + 2;
                } else if (next >= '0' && next <= '9') {
                    while (escEnd < seg.length && seg[escEnd] >= '0' && seg[escEnd] <= '9') escEnd++;
                } else if (next === 'n') litChar = '\n';
                else if (next === 'r') litChar = '\r';
                else if (next === 't') litChar = '\t';
                else if (next === 'f') litChar = '\f';
                else if (next === 'v') litChar = '\v';
                else if (_escapeLiterals.has(next)) litChar = next;
                const q = readRegexQuantifier(seg, escEnd);
                if (litChar && !q.optional && q.endIdx === escEnd) cur += litChar;
                else if (litChar && !q.optional && !q.invalidBrace) { cur += litChar; flush(); }
                else flush();
                i = q.endIdx;
                continue;
            }
            if (ch === '*' || ch === '+' || ch === '?' || ch === '|') { flush(); i++; continue; }
            if (ch === '{') {
                flush();
                const q = readRegexQuantifier(seg, i);
                i = q.invalidBrace ? i + 1 : q.endIdx;
                continue;
            }
            let atomLen = 1;
            if (isUnicode) {
                const c1 = seg.charCodeAt(i);
                if (c1 >= 0xD800 && c1 <= 0xDBFF && i + 1 < seg.length) {
                    const c2 = seg.charCodeAt(i + 1);
                    if (c2 >= 0xDC00 && c2 <= 0xDFFF) atomLen = 2;
                }
            }
            const atom = seg.slice(i, i + atomLen);
            const q = readRegexQuantifier(seg, i + atomLen);
            if (!q.optional && q.endIdx === i + atomLen) cur += atom;
            else if (!q.optional && !q.invalidBrace) { cur += atom; flush(); }
            else flush();
            i = q.endIdx;
        }
        if (!insideParens) flush();
    };
    walk(branch, false);
    flush();
    if (aborted || best.length < 2) return '';
    if (isIgnoreCase && /[^\x00-\x7F]/.test(best)) return '';
    if (isIgnoreCase && isUnicode && /[ks]/i.test(best)) return '';
    return isIgnoreCase ? best.toLowerCase() : best;
}

const _prefilterStats = {
    passes: 0,
    totalScripts: 0,
    skippedScripts: 0,
    rescans: 0,
};

function parseFindRegexFallback(raw) {
    if (typeof raw !== 'string' || !raw) return null;
    const m = /^\/(.*)\/([a-z]*)$/s.exec(raw);
    try {
        return m ? new RegExp(m[1], m[2]) : new RegExp(raw);
    } catch {
        return null;
    }
}

/**
 * @param {Array<{ lit: string, eIdx: number }>} patterns
 * @returns {(text: string, hitOut: Uint8Array) => void}
 */
function buildJsAcScanner(patterns) {
    /** @type {Array<{ next: Map<number, number>, fail: number, out: number[] }>} */
    const nodes = [{ next: new Map(), fail: 0, out: [] }];
    for (let i = 0; i < patterns.length; i++) {
        const { lit, eIdx } = patterns[i];
        let cur = 0;
        for (let j = 0; j < lit.length; j++) {
            const ch = lit.charCodeAt(j);
            let nxt = nodes[cur].next.get(ch);
            if (nxt === undefined) {
                nxt = nodes.length;
                nodes.push({ next: new Map(), fail: 0, out: [] });
                nodes[cur].next.set(ch, nxt);
            }
            cur = nxt;
        }
        nodes[cur].out.push(eIdx);
    }
    /** @type {number[]} */
    const queue = [];
    for (const nxt of nodes[0].next.values()) queue.push(nxt);
    for (let qi = 0; qi < queue.length; qi++) {
        const u = queue[qi];
        for (const [ch, v] of nodes[u].next.entries()) {
            let f = nodes[u].fail;
            while (f !== 0 && !nodes[f].next.has(ch)) f = nodes[f].fail;
            const fb = nodes[f].next.get(ch);
            nodes[v].fail = fb !== undefined ? fb : 0;
            if (nodes[nodes[v].fail].out.length) {
                nodes[v].out = nodes[v].out.concat(nodes[nodes[v].fail].out);
            }
            queue.push(v);
        }
    }
    return (text, hitOut) => {
        let state = 0;
        for (let i = 0; i < text.length; i++) {
            const ch = text.charCodeAt(i);
            while (state !== 0 && !nodes[state].next.has(ch)) state = nodes[state].fail;
            const nxt = nodes[state].next.get(ch);
            state = nxt !== undefined ? nxt : 0;
            const out = nodes[state].out;
            for (let k = 0; k < out.length; k++) hitOut[out[k]] = 1;
        }
    };
}

export function createRegexBatchPrefilter() {
    let cachedSig = '';
    let cachedPlan = null;

    const buildPlan = (scripts, parseRegexFn) => {
        const n = scripts.length;
        const alwaysRun = new Uint8Array(n);
        const ciPats = [];
        const csPats = [];
        let prefilterableCount = 0;
        const parseFn = typeof parseRegexFn === 'function' ? parseRegexFn : parseFindRegexFallback;

        for (let i = 0; i < n; i++) {
            const s = scripts[i];
            const rawFind = s?.findRegex;
            if (typeof rawFind !== 'string' || !rawFind) {
                alwaysRun[i] = 1;
                continue;
            }
            const subMode = Number(s?.substituteRegex || 0);
            if (subMode !== 0 && rawFind.includes('{{')) {
                alwaysRun[i] = 1;
                continue;
            }
            const rx = parseFn(rawFind);
            if (!rx || rx.sticky) {
                alwaysRun[i] = 1;
                continue;
            }
            const flags = rx.flags || '';
            if (flags.includes('v')) {
                alwaysRun[i] = 1;
                continue;
            }
            const alts = splitRegexTopLevelAlts(rx.source);
            const lits = new Array(alts.length);
            let ok = alts.length > 0;
            for (let j = 0; j < alts.length; j++) {
                const lit = extractRegexRequiredLiteral(alts[j], flags);
                if (!lit) { ok = false; break; }
                lits[j] = lit;
            }
            if (!ok) {
                alwaysRun[i] = 1;
                continue;
            }
            prefilterableCount++;
            const target = flags.includes('i') ? ciPats : csPats;
            const seen = new Set();
            for (let j = 0; j < lits.length; j++) {
                if (!seen.has(lits[j])) {
                    seen.add(lits[j]);
                    target.push({ lit: lits[j], eIdx: i });
                }
            }
        }

        const jsCiScan = ciPats.length > 0 ? buildJsAcScanner(ciPats) : null;
        const jsCsScan = csPats.length > 0 ? buildJsAcScanner(csPats) : null;
        let wasmLoadedSig = '';
        return { n, alwaysRun, ciPats, csPats, jsCiScan, jsCsScan, prefilterableCount, wasmLoadedSig };
    };

    const ensureWasmLoaded = (plan, sig) => {
        if (!isWasmCoreReady()) return false;
        const ownerTag = `rx:${sig}`;
        const ciOk = plan.ciPats.length === 0 || wasmAcIsOwner(2, ownerTag);
        const csOk = plan.csPats.length === 0 || wasmAcIsOwner(3, ownerTag);
        if (plan.wasmLoadedSig === sig && ciOk && csOk) return true;
        if (plan.ciPats.length > 0) {
            if (!wasmAcReset(2, plan.n, ownerTag)) return false;
            for (let i = 0; i < plan.ciPats.length; i++) {
                const p = plan.ciPats[i];
                if (!wasmAcAddPattern(2, p.lit, p.eIdx << 2, false)) return false;
            }
            if (!wasmAcBuild(2)) return false;
        }
        if (plan.csPats.length > 0) {
            if (!wasmAcReset(3, plan.n, ownerTag)) return false;
            for (let i = 0; i < plan.csPats.length; i++) {
                const p = plan.csPats[i];
                if (!wasmAcAddPattern(3, p.lit, p.eIdx << 2, false)) return false;
            }
            if (!wasmAcBuild(3)) return false;
        }
        plan.wasmLoadedSig = sig;
        return true;
    };

    const runScan = (plan, sig, text) => {
        const mask = new Uint8Array(plan.alwaysRun);
        if (plan.prefilterableCount === 0 || !text) return mask;
        const useWasm = ensureWasmLoaded(plan, sig);
        if (plan.ciPats.length > 0) {
            const lower = text.toLowerCase();
            if (!(useWasm && wasmAcScan(2, lower, mask, null, null))) {
                plan.wasmLoadedSig = '';
                plan.jsCiScan?.(lower, mask);
            }
        }
        if (plan.csPats.length > 0) {
            if (!(useWasm && wasmAcScan(3, text, mask, null, null))) {
                plan.wasmLoadedSig = '';
                plan.jsCsScan?.(text, mask);
            }
        }
        return mask;
    };

    return {
        run(scripts, text, parseRegexFn) {
            if (!Array.isArray(scripts) || scripts.length === 0) return null;
            const sigParts = new Array(scripts.length);
            for (let i = 0; i < scripts.length; i++) {
                const s = scripts[i];
                sigParts[i] = `${s?.substituteRegex || 0}:${s?.findRegex || ''}`;
            }
            const sig = sigParts.join('\0');
            if (sig !== cachedSig || !cachedPlan) {
                cachedSig = sig;
                cachedPlan = buildPlan(scripts, parseRegexFn);
            }
            const plan = cachedPlan;
            const mask = runScan(plan, sig, String(text ?? ''));
            _prefilterStats.passes++;
            _prefilterStats.totalScripts += plan.n;
            for (let i = 0; i < plan.n; i++) {
                if (mask[i] === 0) _prefilterStats.skippedScripts++;
            }
            return {
                mask,
                prefilterableCount: plan.prefilterableCount,
                rescan(nextText) {
                    _prefilterStats.rescans++;
                    return runScan(plan, sig, String(nextText ?? ''));
                },
            };
        },
        reset() {
            cachedSig = '';
            cachedPlan = null;
        },
    };
}

const _sharedRegexPrefilter = createRegexBatchPrefilter();

/**
 * @param {any[]} scripts
 * @param {unknown} text
 * @param {((raw: string) => RegExp | null) | undefined} [parseRegexFn]
 */
export function prefilterRegexBatch(scripts, text, parseRegexFn) {
    return _sharedRegexPrefilter.run(scripts, text, parseRegexFn);
}

/**
 * @returns {{ passes: number, totalScripts: number, skippedScripts: number, rescans: number, skipRatio: number }}
 */
export function getRegexPrefilterStats() {
    return {
        ..._prefilterStats,
        skipRatio: _prefilterStats.totalScripts > 0
            ? +(_prefilterStats.skippedScripts / _prefilterStats.totalScripts).toFixed(4)
            : 0,
    };
}

/**
 * @returns {void}
 */
export function resetRegexPrefilterStats() {
    _prefilterStats.passes = 0;
    _prefilterStats.totalScripts = 0;
    _prefilterStats.skippedScripts = 0;
    _prefilterStats.rescans = 0;
    _sharedRegexPrefilter.reset();
}

/**
 * @param {{ total?: number, top?: number, scrollTop?: number, viewportHeight?: number, rowHeight?: number, gap?: number, overscan?: number, maxMounted?: number }} [options]
 * @returns {{ start: number, end: number, stride: number }}
 */
export function computeRegexWindowRange({
    total = 0,
    top = 0,
    scrollTop = 0,
    viewportHeight = 800,
    rowHeight = 46,
    gap = 0,
    overscan = 4,
    maxMounted = 28,
} = {}) {
    const n = Math.max(0, Math.floor(total));
    if (n === 0) return { start: 0, end: 0, stride: rowHeight + gap };
    const stride = Math.max(12, rowHeight + gap);
    const visTop = Math.max(0, scrollTop - top);
    const visBot = Math.max(visTop, visTop + Math.max(100, viewportHeight));
    const rawStart = Math.max(0, Math.floor(visTop / stride) - overscan);
    const rawEnd = Math.min(n, Math.ceil(visBot / stride) + overscan);
    const cap = Math.max(1, maxMounted);
    if (rawEnd - rawStart <= cap) {
        return { start: rawStart, end: rawEnd, stride };
    }
    const center = Math.floor((rawStart + rawEnd) / 2);
    const start = Math.max(0, Math.min(n - cap, center - Math.floor(cap / 2)));
    return { start, end: Math.min(n, start + cap), stride };
}

/**
 * @param {{ total?: number, start?: number, end?: number, stride?: number, gap?: number }} [options]
 * @returns {{ topPx: number, bottomPx: number }}
 */
export function computeRegexSpacerHeights({ total = 0, start = 0, end = 0, stride = 46, gap = 0 } = {}) {
    const n = Math.max(0, Math.floor(total));
    const s = Math.max(0, Math.min(n, start));
    const e = Math.max(s, Math.min(n, end));
    const topPx = s > 0 ? Math.max(0, s * stride - gap) : 0;
    const rem = n - e;
    const bottomPx = rem > 0 ? Math.max(0, rem * stride - gap) : 0;
    return { topPx, bottomPx };
}

const MAX_REGEX_ACCEL_CACHE = 1000;
const regexAccelCache = new Map();

function countCaptureGroups(branch) {
    let count = 0;
    let inClass = false;
    for (let i = 0; i < branch.length; i++) {
        const ch = branch[i];
        if (ch === '\\') { i++; continue; }
        if (inClass) { if (ch === ']') inClass = false; continue; }
        if (ch === '[') { inClass = true; continue; }
        if (ch === '(' && (branch[i + 1] !== '?' || /^\?<[^>]+>/.test(branch.slice(i + 1)))) count++;
    }
    return count;
}

function extractTailGuardBranch(branch, flags) {
    if (/(\(\?<(?![=!])|\\[1-9]|\\k<)/.test(branch)) return null;
    let body = branch;
    while (body.startsWith('(')) {
        const close = findMatchingParen(body, 0);
        if (close !== body.length - 1) break;
        const inner = body.slice(1, close);
        let start = 0;
        if (inner.startsWith('?:')) start = 2;
        else if (inner.startsWith('?')) break;
        const cand = inner.slice(start);
        if (splitRegexTopLevelAlts(cand).length > 1) break;
        body = cand;
    }
    const wc = flags.includes('s')
        ? /^(?:\.\*\??|\[(?:\\s\\S|\\S\\s)\]\*\??)/.exec(body)
        : /^\[(?:\\s\\S|\\S\\s)\]\*\??/.exec(body);
    if (!wc) return null;
    const rem = body.slice(wc[0].length);
    if (!rem) return null;
    const closeLit = extractRegexRequiredLiteral(rem, flags);
    if (!closeLit || closeLit.length < 4) return null;
    return { closeLit, capCount: countCaptureGroups(branch) };
}

/**
 * @param {RegExp | null | undefined} findRegex
 */
export function getRegexAccel(findRegex) {
    if (!findRegex || findRegex.sticky) return null;
    const key = `${findRegex.source}\0${findRegex.flags}`;
    if (regexAccelCache.has(key)) return regexAccelCache.get(key);
    const flags = findRegex.flags;
    if (flags.includes('v')) {
        regexAccelCache.set(key, null);
        return null;
    }
    const isIgnoreCase = flags.includes('i');
    const alts = splitRegexTopLevelAlts(findRegex.source);
    const reqLits = alts.map((b) => extractRegexRequiredLiteral(b, flags) || null);
    const prefilterLits = reqLits.every(Boolean) ? Array.from(new Set(reqLits)) : null;
    let tailGuard = null;
    if (findRegex.global) {
        const guards = [];
        const otherLits = [];
        const strippedAlts = [];
        let hasAllOtherLits = true;
        for (let i = 0; i < alts.length; i++) {
            const g = extractTailGuardBranch(alts[i], flags);
            if (g) {
                guards.push(g);
                strippedAlts.push(`(?!)${'()'.repeat(g.capCount)}`);
            } else {
                strippedAlts.push(alts[i]);
                if (!reqLits[i]) hasAllOtherLits = false;
                else otherLits.push(reqLits[i]);
            }
        }
        if (guards.length > 0) {
            let strippedRegex = null;
            if (guards.length < alts.length) {
                try { strippedRegex = new RegExp(strippedAlts.join('|'), flags); } catch { strippedRegex = null; }
            }
            if (guards.length === alts.length || strippedRegex) {
                tailGuard = {
                    isIgnoreCase,
                    closeLits: Array.from(new Set(guards.map((g) => g.closeLit))),
                    strippedRegex,
                    otherLits: hasAllOtherLits ? Array.from(new Set(otherLits)) : null,
                };
            }
        }
    }
    const accel = (prefilterLits || tailGuard) ? { isIgnoreCase, prefilterLits, tailGuard } : null;
    if (regexAccelCache.size >= MAX_REGEX_ACCEL_CACHE) {
        regexAccelCache.delete(regexAccelCache.keys().next().value);
    }
    regexAccelCache.set(key, accel);
    return accel;
}

export function evalRegexMatchPlan(matchArr, plan, hasTrim, trimStrings, characterOverride, filterString, substituteParams) {
    if (plan.staticOnly) return plan.base;
    const parts = plan.parts;
    let out = '';
    for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        if (p.t === 0) {
            out += p.v;
        } else {
            const val = p.t === 1 ? matchArr[p.v] : matchArr.groups?.[p.v];
            if (!val) continue;
            out += hasTrim ? filterString(val, trimStrings, { characterOverride }) : val;
        }
    }
    return (plan.hasMacro || out.includes('{{')) ? substituteParams(out) : out;
}

export function runFastRegexReplace(rawString, findRegex, plan, hasTrim, trimStrings, characterOverride, filterString, substituteParams) {
    const accel = getRegexAccel(findRegex);
    const hay = accel ? (accel.isIgnoreCase ? rawString.toLowerCase() : rawString) : null;
    if (accel?.prefilterLits) {
        let isHit = false;
        const lits = accel.prefilterLits;
        for (let i = 0; i < lits.length; i++) {
            if (hay.indexOf(lits[i]) !== -1) { isHit = true; break; }
        }
        if (!isHit) return rawString;
    }
    if (accel?.tailGuard) {
        const tg = accel.tailGuard;
        let lastClose = -1;
        for (let i = 0; i < tg.closeLits.length; i++) {
            const idx = hay.lastIndexOf(tg.closeLits[i]);
            if (idx > lastClose) lastClose = idx;
        }
        const evalMatch = (m) => evalRegexMatchPlan(m, plan, hasTrim, trimStrings, characterOverride, filterString, substituteParams);
        if (lastClose < 0) {
            if (!tg.strippedRegex) return rawString;
            if (tg.otherLits) {
                let hasOther = false;
                for (let i = 0; i < tg.otherLits.length; i++) {
                    if (hay.indexOf(tg.otherLits[i]) !== -1) { hasOther = true; break; }
                }
                if (!hasOther) return rawString;
            }
            tg.strippedRegex.lastIndex = 0;
            if (plan.staticOnly) return rawString.replace(tg.strippedRegex, plan.base);
            return rawString.replace(tg.strippedRegex, function () {
                const groups = arguments[arguments.length - 1];
                /** @type {any[] & { groups?: Record<string, any> }} */
                const matches = Array.from(arguments);
                if (groups && typeof groups === 'object') matches.groups = groups;
                return evalMatch(matches);
            });
        }
        let outCursor = 0;
        let tailSearchStart = 0;
        let out = '';
        findRegex.lastIndex = 0;
        while (findRegex.lastIndex <= lastClose) {
            const m = findRegex.exec(rawString);
            if (!m) { tailSearchStart = rawString.length; break; }
            if (m.index > lastClose) break;
            out += rawString.slice(outCursor, m.index) + evalMatch(m);
            outCursor = findRegex.lastIndex;
            if (m[0].length === 0) {
                outCursor = m.index;
                const step = (findRegex.unicode && (rawString.codePointAt(m.index) || 0) > 0xFFFF) ? 2 : 1;
                findRegex.lastIndex = m.index + step;
            }
            tailSearchStart = findRegex.lastIndex;
        }
        findRegex.lastIndex = 0;
        if (tailSearchStart >= rawString.length || outCursor >= rawString.length) {
            return outCursor < rawString.length ? (out + rawString.slice(outCursor)) : out;
        }
        let shouldRunTail = Boolean(tg.strippedRegex);
        if (shouldRunTail && tg.otherLits) {
            shouldRunTail = false;
            for (let i = 0; i < tg.otherLits.length; i++) {
                if (hay.indexOf(tg.otherLits[i], tailSearchStart) !== -1) { shouldRunTail = true; break; }
            }
        }
        if (!shouldRunTail) return outCursor === 0 ? rawString : (out + rawString.slice(outCursor));
        const sr = tg.strippedRegex;
        sr.lastIndex = tailSearchStart;
        while (true) {
            const m = sr.exec(rawString);
            if (!m) break;
            out += rawString.slice(outCursor, m.index) + evalMatch(m);
            outCursor = sr.lastIndex;
            if (m[0].length === 0) {
                outCursor = m.index;
                const step = (sr.unicode && (rawString.codePointAt(m.index) || 0) > 0xFFFF) ? 2 : 1;
                sr.lastIndex = m.index + step;
            }
        }
        sr.lastIndex = 0;
        return outCursor < rawString.length ? (out + rawString.slice(outCursor)) : out;
    }
    findRegex.lastIndex = 0;
    if (plan.staticOnly) return rawString.replace(findRegex, plan.base);
    const parts = plan.parts;
    return rawString.replace(findRegex, function () {
        let out = '';
        for (let i = 0; i < parts.length; i++) {
            const p = parts[i];
            if (p.t === 0) {
                out += p.v;
            } else {
                let val;
                if (p.t === 1) {
                    val = arguments[p.v];
                } else {
                    const groups = arguments[arguments.length - 1];
                    val = groups && typeof groups === 'object' ? groups[p.v] : undefined;
                }
                if (!val) continue;
                out += hasTrim ? filterString(val, trimStrings, { characterOverride }) : val;
            }
        }
        return (plan.hasMacro || out.includes('{{')) ? substituteParams(out) : out;
    });
}

export function runRegexBatchForString(allRegex, rawString, opts = {}) {
    const {
        placement,
        isMarkdown,
        isPrompt,
        isEdit,
        depth,
        characterOverride,
        regexFromString,
        runRegexScript,
        prefilterFn = prefilterRegexBatch,
    } = opts;
    let finalString = rawString;
    const hasDepth = typeof depth === 'number';
    const eligible = [];
    for (let i = 0; i < allRegex.length; i++) {
        const script = allRegex[i];
        if (!script || script.disabled) continue;
        if (
            (script.markdownOnly && isMarkdown)
            || (script.promptOnly && isPrompt)
            || (!script.markdownOnly && !script.promptOnly && !isMarkdown && !isPrompt)
        ) {
            if (!script.placement?.includes(placement)) continue;
            if (isEdit && !script.runOnEdit) {
                if (globalThis.__ST_REGEX_VERBOSE_LOG__) console.debug(`getRegexedString: Skipping script ${script.scriptName} because it does not run on edit`);
                continue;
            }
            if (hasDepth) {
                if (!isNaN(script.minDepth) && script.minDepth !== null && script.minDepth >= -1 && depth < script.minDepth) {
                    if (globalThis.__ST_REGEX_VERBOSE_LOG__) console.debug(`getRegexedString: Skipping script ${script.scriptName} because depth ${depth} is less than minDepth ${script.minDepth}`);
                    continue;
                }
                if (!isNaN(script.maxDepth) && script.maxDepth !== null && script.maxDepth >= 0 && depth > script.maxDepth) {
                    if (globalThis.__ST_REGEX_VERBOSE_LOG__) console.debug(`getRegexedString: Skipping script ${script.scriptName} because depth ${depth} is greater than maxDepth ${script.maxDepth}`);
                    continue;
                }
            }
            eligible.push(script);
        }
    }
    const batch = (eligible.length >= 6 && finalString.length >= 64 && typeof prefilterFn === 'function' && !globalThis.__ST_V12_DISABLE_REGEX_SIDECAR__)
        ? prefilterFn(eligible, finalString, regexFromString)
        : null;
    let mask = (batch && batch.prefilterableCount >= 4) ? batch.mask : null;
    for (let i = 0; i < eligible.length; i++) {
        if (mask && !mask[i]) continue;
        const next = runRegexScript(eligible[i], finalString, { characterOverride });
        if (next !== finalString) {
            finalString = next;
            mask = (batch && batch.prefilterableCount >= 4 && (eligible.length - i - 1) >= 4) ? batch.rescan(finalString) : null;
        }
    }
    return finalString;
}

export function ensureRegexLayoutLockCss() {
    if (typeof document === 'undefined' || !document.head || document.getElementById('st-regex-layout-lock-css')) return;
    const st = document.createElement('style');
    st.id = 'st-regex-layout-lock-css';
    st.textContent = '#extensions_settings,#extensions_settings2,#regex_container,#regex_container .inline-drawer,#regex_container .inline-drawer-content,#regex_container .regex-script-container,#regex_container .regex-script-label{min-width:0;max-width:100%;box-sizing:border-box;}#regex_container .regex-script-label .regex_script_name{min-width:0;overflow:hidden;overflow-wrap:anywhere;}';
    document.head.appendChild(st);
}

/**
 * @returns {boolean}
 */
export function isRegexDrawerVisible() {
    const drawer = document.getElementById('rm_extensions_block');
    if (drawer && !drawer.classList.contains('openDrawer')) return false;
    const box = document.getElementById('regex_container');
    if (!box) return false;
    const inner = /** @type {HTMLElement | null} */ (box.querySelector(':scope > .inline-drawer > .inline-drawer-content, .inline-drawer-content'));
    if (inner) {
        if (inner.style.display === 'none') return false;
        try {
            if (window.getComputedStyle(inner).display === 'none') return false;
        } catch {}
        return true;
    }
    return Boolean(box.offsetParent !== null);
}

/**
 * @param {any} el
 */
export function getRegexRowRefs(el) {
    if (el._stRefs) return el._stRefs;
    const nameEl = el.querySelector('.regex_script_name');
    let nameTextNode = null;
    if (nameEl) {
        if (nameEl.firstChild && nameEl.firstChild.nodeType === 3) {
            nameTextNode = nameEl.firstChild;
        } else {
            nameTextNode = document.createTextNode('');
            nameEl.replaceChildren(nameTextNode);
        }
    }
    const disEl = el.querySelector('.disable_regex');
    const bulkEl = el.querySelector('.regex_bulk_checkbox');
    const expEl = el.querySelector('input[name="regex_expand"]');
    el._stRefs = { nameEl, nameTextNode, disEl, bulkEl, expEl };
    return el._stRefs;
}

/**
 * @param {any} el
 * @param {Record<string, any>} script
 * @param {Set<string> | null | undefined} bulkSelectedIds
 * @returns {any}
 */
export function patchRegexRowInPlace(el, script, bulkSelectedIds) {
    const id = script.id;
    if (el.id !== id) el.id = id;
    const refs = getRegexRowRefs(el);
    const name = script.scriptName || '';
    if (refs.nameTextNode && refs.nameTextNode.nodeValue !== name) {
        refs.nameTextNode.nodeValue = name;
    }
    if (refs.nameEl && refs.nameEl.getAttribute('title') !== name) {
        refs.nameEl.setAttribute('title', name);
    }
    const isDisabled = !!(script.disabled ?? false);
    if (refs.disEl && refs.disEl.checked !== isDisabled) refs.disEl.checked = isDisabled;
    const isSelected = bulkSelectedIds ? bulkSelectedIds.has(id) : false;
    if (refs.bulkEl && refs.bulkEl.checked !== isSelected) refs.bulkEl.checked = isSelected;
    if (refs.expEl && refs.expEl.checked) refs.expEl.checked = false;
    return el;
}

/**
 * @param {Element} tplEl
 * @param {Record<string, any>} script
 * @param {Set<string> | null | undefined} bulkSelectedIds
 * @returns {any}
 */
export function buildRegexRow(tplEl, script, bulkSelectedIds) {
    const el = tplEl.cloneNode(true);
    return patchRegexRowInPlace(el, script, bulkSelectedIds);
}

/**
 * @param {any} el
 * @param {any[]} scripts
 * @param {number} start
 * @param {number} end
 * @param {boolean} isFullMode
 * @param {RegexSectionMetrics | null} [metrics]
 * @param {{ rowHeight?: number, buildRow?: (script: any) => any, patchRow?: (rowEl: any, script: any) => any }} [opts]
 * @returns {void}
 */
export function syncRegexWindowRange(el, scripts, start, end, isFullMode, metrics = null, opts = {}) {
    const { rowHeight = 42, buildRow, patchRow } = /** @type {any} */ (opts);
    const totalH = metrics ? metrics.totalH : Math.round(scripts.length * rowHeight);
    const gap = metrics ? metrics.gap : 0;
    const sIdx = isFullMode ? 0 : start;
    const eIdx = isFullMode ? scripts.length : end;
    const wantCount = Math.max(0, eIdx - sIdx);
    const topH = (!isFullMode && sIdx > 0) ? Math.max(0, Math.round(metrics ? (metrics.offsets[sIdx] - gap) : (sIdx * rowHeight))) : 0;
    const botH = (!isFullMode && eIdx < scripts.length) ? Math.max(0, Math.round(metrics ? (totalH - metrics.offsets[eIdx]) : ((scripts.length - eIdx) * rowHeight))) : 0;
    const key = isFullMode ? `F:${scripts.length}` : `${start}:${end}:${scripts.length}:${totalH}:${topH}:${botH}`;
    if (el.dataset.stRvKey === key) return;
    el.dataset.stRvKey = key;
    if (scripts.length === 0) {
        if (el.style.minHeight) el.style.minHeight = '';
        if (el.childElementCount) el.replaceChildren();
        return;
    }
    if (isFullMode) {
        if (el.style.minHeight) el.style.minHeight = '';
    } else {
        const minH = `${totalH}px`;
        if (el.style.minHeight !== minH) el.style.minHeight = minH;
    }
    if (!isFullMode && wantCount === 0) {
        if (el.childElementCount) el.replaceChildren();
        return;
    }

    let spTop = null;
    let spBot = null;
    const slotRows = [];
    const chs = el.children;
    for (let i = 0; i < chs.length; i++) {
        const ch = chs[i];
        if (ch.classList.contains('st-rv-spacer-top')) spTop = ch;
        else if (ch.classList.contains('st-rv-spacer-bot')) spBot = ch;
        else if (ch.classList.contains('regex-script-label')) slotRows.push(ch);
    }

    if (topH > 0) {
        if (!spTop) {
            spTop = document.createElement('div');
            spTop.className = 'st-rv-spacer-top';
            el.insertBefore(spTop, el.firstChild);
        }
        const hPx = `${topH}px`;
        if (spTop.style.height !== hPx) spTop.style.height = hPx;
    } else if (spTop) {
        spTop.remove();
        spTop = null;
    }

    while (slotRows.length > wantCount) {
        const excess = slotRows.pop();
        excess?.remove();
    }
    while (slotRows.length < wantCount) {
        const fresh = buildRow(scripts[sIdx + slotRows.length]);
        el.insertBefore(fresh, spBot || null);
        slotRows.push(fresh);
    }

    if (botH > 0) {
        if (!spBot) {
            spBot = document.createElement('div');
            spBot.className = 'st-rv-spacer-bot';
            el.appendChild(spBot);
        }
        const hPx = `${botH}px`;
        if (spBot.style.height !== hPx) spBot.style.height = hPx;
    } else if (spBot) {
        spBot.remove();
        spBot = null;
    }

    for (let i = 0; i < wantCount; i++) {
        patchRow(slotRows[i], scripts[sIdx + i]);
    }
}

/**
 * @param {any} container
 * @param {any[]} scripts
 * @param {any} clickedRow
 * @param {(script: any) => any} buildRow
 * @returns {void}
 */
export function materializeRegexSectionForDrag(container, scripts, clickedRow, buildRow) {
    if (!container || !clickedRow || !Array.isArray(scripts)) return;
    if (container.style.minHeight) container.style.minHeight = '';
    const beforeTop = clickedRow.getBoundingClientRect().top;
    const clickedIdx = scripts.findIndex((s) => s && s.id === clickedRow.id);
    if (clickedIdx === -1) return;
    const children = Array.from(container.children);
    for (let i = 0; i < children.length; i++) {
        if (children[i] !== clickedRow) children[i].remove();
    }
    if (clickedIdx > 0) {
        const preFrag = document.createDocumentFragment();
        for (let i = 0; i < clickedIdx; i++) preFrag.appendChild(buildRow(scripts[i]));
        container.insertBefore(preFrag, clickedRow);
    }
    if (clickedIdx + 1 < scripts.length) {
        const postFrag = document.createDocumentFragment();
        for (let i = clickedIdx + 1; i < scripts.length; i++) postFrag.appendChild(buildRow(scripts[i]));
        container.appendChild(postFrag);
    }
    container.dataset.stRvKey = `F:${scripts.length}`;
    const scrollRoot = document.getElementById('rm_extensions_block') || document.getElementById('regex_container');
    if (scrollRoot) {
        const delta = clickedRow.getBoundingClientRect().top - beforeTop;
        if (Math.abs(delta) > 0.5) scrollRoot.scrollTop += delta;
    }
}

/**
 * @param {Record<string, any>} state
 * @param {boolean} [shouldForceMeasure]
 * @returns {void}
 */
export function renderRegexWindows(state, shouldForceMeasure = false) {
    const ensureCss = state.ensureLayoutLockCss || ensureRegexLayoutLockCss;
    ensureCss();
    if (!state.tplEl) return;
    const checkVisible = state.isDrawerVisible || isRegexDrawerVisible;
    const sectionDefs = state.sectionDefs || [];
    const listsByType = state.listsByType || {};
    if (!state.dragMaterializedSel && !checkVisible()) {
        state.pendingRender = true;
        for (let i = 0; i < sectionDefs.length; i++) {
            const el = document.querySelector(sectionDefs[i].sel);
            if (el) {
                delete el.dataset.stRvKey;
                el._stRvStart = undefined;
                el._stRvEnd = undefined;
                el._stLastTotalH = undefined;
                el._stLastListLen = undefined;
                el._stLastOffsets = undefined;
                if (el.style.minHeight) el.style.minHeight = '';
                if (el.childElementCount) el.replaceChildren();
            }
        }
        return;
    }
    state.pendingRender = false;
    const scrollRoot = document.getElementById('rm_extensions_block') || document.getElementById('regex_container');
    let curScrollTop = scrollRoot ? scrollRoot.scrollTop : 0;
    const canStyle = typeof window !== 'undefined' && typeof window.getComputedStyle === 'function';
    const hMap = (state._hMap ||= new Map());
    const curVpW = typeof window !== 'undefined' ? (window.innerWidth || 0) : 0;
    if (state._lastVpW !== undefined && curVpW > 0 && state._lastVpW !== curVpW) {
        hMap.clear();
        state._avgRowH = undefined;
        state._rowMarginY = undefined;
    }
    if (curVpW > 0) state._lastVpW = curVpW;
    if (hMap.size > 600) hMap.clear();

    const secEls = new Array(sectionDefs.length);
    const secLists = new Array(sectionDefs.length);
    const secGaps = new Array(sectionDefs.length).fill(0);

    const measureRowOuterH = (row) => {
        if (!row) return 0;
        const boxH = typeof row.getBoundingClientRect === 'function' ? row.getBoundingClientRect().height : (row.offsetHeight || 0);
        if (boxH < 20 || boxH > 240) return 0;
        if (state._rowMarginY === undefined) {
            if (canStyle && typeof row.nodeType === 'number') {
                try {
                    const rcs = window.getComputedStyle(row);
                    const mt = parseFloat(rcs.marginTop || '0') || 0;
                    const mb = parseFloat(rcs.marginBottom || '0') || 0;
                    state._rowMarginY = mt + mb;
                } catch {
                    state._rowMarginY = 2;
                }
            } else {
                state._rowMarginY = 0;
            }
        }
        return boxH + (state._rowMarginY || 0);
    };

    const recordSectionRows = (el) => {
        let newCount = 0;
        const chs = el?.children;
        if (!chs || typeof chs.length !== 'number') return 0;
        for (let j = 0; j < chs.length; j++) {
            const row = chs[j];
            if (!row?.id || !row.classList?.contains('regex-script-label')) continue;
            const h = measureRowOuterH(row);
            if (h > 0) {
                if (!hMap.has(row.id)) newCount++;
                hMap.set(row.id, h);
            }
        }
        return newCount;
    };

    for (let i = 0; i < sectionDefs.length; i++) {
        const { sel, type } = sectionDefs[i];
        const el = document.querySelector(sel);
        const scripts = listsByType[type] || [];
        secEls[i] = el;
        secLists[i] = scripts;
        if (el) {
            if (canStyle && typeof el.nodeType === 'number') {
                try {
                    const rg = parseFloat(window.getComputedStyle(el).rowGap || '0');
                    if (Number.isFinite(rg) && rg > 0) secGaps[i] = rg;
                } catch {}
            }
            recordSectionRows(el);
        }
    }

    if (!state.rowHMeasured) {
        const sample = document.querySelector('#regex_container .regex-script-label');
        const sh = measureRowOuterH(sample);
        if (sh >= 24 && sh <= 160) {
            state.rowH = Math.round(sh);
            state.rowHMeasured = true;
        }
    }

    let avgRowH = state.rowH;
    if (hMap.size > 0) {
        let sum = 0;
        for (const v of hMap.values()) sum += v;
        avgRowH = Math.max(24, Math.min(160, sum / hMap.size));
        state._avgRowH = avgRowH;
    }

    const secMetrics = new Array(sectionDefs.length);
    for (let i = 0; i < sectionDefs.length; i++) {
        const scripts = secLists[i];
        const gap = secGaps[i];
        const offsets = new Array(scripts.length + 1);
        offsets[0] = 0;
        for (let k = 0; k < scripts.length; k++) {
            const id = scripts[k]?.id;
            const rowH = (id && hMap.get(id)) || avgRowH;
            offsets[k + 1] = offsets[k] + rowH + gap;
        }
        const totalH = scripts.length > 0 ? Math.max(0, Math.round(offsets[scripts.length] - gap)) : 0;
        secMetrics[i] = { offsets, totalH, gap };
    }

    const vpRect = scrollRoot ? scrollRoot.getBoundingClientRect() : null;
    const isVpValid = Boolean(vpRect && vpRect.height > 80);
    if (isVpValid && vpRect) state.cachedVpH = vpRect.height;

    const totalScripts = secLists.reduce((acc, l) => acc + l.length, 0);
    const TOTAL_BUDGET = Math.max(28, Math.min(96, Math.ceil((state.cachedVpH || 800) / Math.max(24, avgRowH)) + 12));
    const bypassVirt = Boolean(
        globalThis.__ST_V9_COMPAT_MODE__ === true
        || globalThis.__ST_V12_DISABLE_REGEX_UI_VIRT__ === true
        || (totalScripts > 0 && totalScripts <= TOTAL_BUDGET),
    );

    const sync = state.syncWindowRange || ((el, scripts, start, end, isFull, metrics) => syncRegexWindowRange(el, scripts, start, end, isFull, metrics, {
        rowHeight: state.rowH,
        buildRow: state.buildRow,
        patchRow: state.patchRow,
    }));

    if (bypassVirt) {
        for (let i = 0; i < sectionDefs.length; i++) {
            const el = secEls[i];
            const scripts = secLists[i];
            const metrics = secMetrics[i];
            if (!el) continue;
            el._stLastTotalH = undefined;
            el._stLastListLen = undefined;
            el._stLastOffsets = undefined;
            if (el.style.minHeight) el.style.minHeight = '';
            if (shouldForceMeasure) {
                delete el.dataset.stRvKey;
                el._stRvStart = undefined;
                el._stRvEnd = undefined;
            }
            if (scripts.length === 0) {
                el._stRvStart = 0;
                el._stRvEnd = 0;
                sync(el, scripts, 0, 0, false, metrics);
            } else {
                el._stRvStart = 0;
                el._stRvEnd = scripts.length;
                sync(el, scripts, 0, scripts.length, true, metrics);
            }
        }
        return;
    }

    const cachedTopInRoot = (state.cachedTopInRoot ||= new Map());
    if (!shouldForceMeasure && scrollRoot) {
        let scrollDelta = 0;
        for (let i = 0; i < sectionDefs.length; i++) {
            const el = secEls[i];
            const scripts = secLists[i];
            const { offsets, totalH } = secMetrics[i];
            if (!el || el._stLastListLen !== scripts.length || !el._stLastOffsets || typeof el._stLastTotalH !== 'number') continue;
            const prevTop = cachedTopInRoot.get(sectionDefs[i].sel);
            if (typeof prevTop !== 'number') continue;
            const prevTotalH = el._stLastTotalH;
            const prevBot = prevTop + prevTotalH;
            if (prevBot <= curScrollTop + 2) {
                scrollDelta += (totalH - prevTotalH);
            } else if (prevTop < curScrollTop && curScrollTop < prevBot && el._stLastOffsets.length === offsets.length) {
                const relY = curScrollTop - prevTop;
                const po = el._stLastOffsets;
                let aIdx = 0;
                while (aIdx < scripts.length && po[aIdx + 1] <= relY) aIdx++;
                if (aIdx > 0 && aIdx <= scripts.length) {
                    scrollDelta += (offsets[aIdx] - po[aIdx]);
                }
            }
        }
        if (Math.abs(scrollDelta) >= 1) {
            curScrollTop = Math.max(0, curScrollTop + scrollDelta);
            scrollRoot.scrollTop = curScrollTop;
            curScrollTop = scrollRoot.scrollTop;
        }
    }

    for (let i = 0; i < sectionDefs.length; i++) {
        const el = secEls[i];
        const scripts = secLists[i];
        const { sel } = sectionDefs[i];
        const { offsets, totalH } = secMetrics[i];
        if (!el) continue;
        el._stLastTotalH = totalH;
        el._stLastListLen = scripts.length;
        el._stLastOffsets = offsets;
        if (state.dragMaterializedSel !== sel) {
            const targetMinH = scripts.length > 0 ? `${totalH}px` : '';
            if (el.style.minHeight !== targetMinH) el.style.minHeight = targetMinH;
        }
    }

    if (scrollRoot && isVpValid && vpRect) {
        for (let i = 0; i < sectionDefs.length; i++) {
            const el = secEls[i];
            if (el) {
                const r = el.getBoundingClientRect();
                cachedTopInRoot.set(sectionDefs[i].sel, curScrollTop + (r.top - vpRect.top));
            }
        }
    }

    const visTop = curScrollTop;
    const visBot = curScrollTop + state.cachedVpH;
    const mountOverscan = Math.max(200, Math.round(state.cachedVpH * 0.35));
    const unmountOverscan = mountOverscan + 90;
    const visibleSections = [];

    for (let i = 0; i < sectionDefs.length; i++) {
        const { sel } = sectionDefs[i];
        const el = secEls[i];
        const scripts = secLists[i];
        const metrics = secMetrics[i];
        if (!el) continue;
        const prevCount = (typeof el._stRvStart === 'number' && typeof el._stRvEnd === 'number')
            ? (el._stRvEnd - el._stRvStart) : 0;
        if (shouldForceMeasure) {
            delete el.dataset.stRvKey;
            el._stRvStart = undefined;
            el._stRvEnd = undefined;
        }
        if (state.dragMaterializedSel === sel) {
            el._stRvStart = 0;
            el._stRvEnd = scripts.length;
            sync(el, scripts, 0, scripts.length, true, metrics);
            continue;
        }
        if (scripts.length === 0) {
            el._stRvStart = 0;
            el._stRvEnd = 0;
            sync(el, scripts, 0, 0, false, metrics);
            continue;
        }
        const topInRoot = cachedTopInRoot.get(sel);
        if (typeof topInRoot === 'number' && isVpValid) {
            const { offsets, totalH } = metrics;
            const secTop = topInRoot;
            const secBot = topInRoot + totalH;
            const ov = (!shouldForceMeasure && prevCount > 0) ? unmountOverscan : mountOverscan;
            if (!(state._calibrating && prevCount > 0) && (secBot < visTop - ov || secTop > visBot + ov)) {
                el._stRvStart = 0;
                el._stRvEnd = 0;
                sync(el, scripts, 0, 0, false, metrics);
                continue;
            }
            const relTop = Math.max(0, visTop - secTop);
            const relBot = Math.max(relTop, visBot - secTop);
            let visStart = 0;
            while (visStart < scripts.length && offsets[visStart + 1] <= relTop) visStart++;
            let visEnd = visStart;
            while (visEnd < scripts.length && offsets[visEnd] < relBot) visEnd++;
            if (visEnd === visStart && visStart < scripts.length && relBot > 0 && relTop < totalH) {
                visEnd = visStart + 1;
            }
            const visCount = Math.max(0, visEnd - visStart);
            visibleSections.push({ el, scripts, metrics, visStart, visEnd, visCount, alloc: 0 });
        } else {
            const fallbackCount = Math.min(scripts.length, 10);
            visibleSections.push({ el, scripts, metrics, visStart: 0, visEnd: fallbackCount, visCount: fallbackCount, alloc: 0 });
        }
    }

    if (visibleSections.length === 1) {
        visibleSections[0].alloc = Math.min(visibleSections[0].scripts.length, TOTAL_BUDGET);
    } else if (visibleSections.length > 1) {
        const baseCap = Math.max(2, Math.floor(TOTAL_BUDGET / visibleSections.length));
        let used = 0;
        for (let i = 0; i < visibleSections.length; i++) {
            const s = visibleSections[i];
            s.alloc = Math.min(s.scripts.length, Math.max(Math.min(s.scripts.length, 2), Math.min(s.visCount + 2, baseCap)));
            used += s.alloc;
        }
        while (used > TOTAL_BUDGET) {
            let maxIdx = -1;
            let maxVal = 2;
            for (let i = 0; i < visibleSections.length; i++) {
                if (visibleSections[i].alloc > maxVal) {
                    maxVal = visibleSections[i].alloc;
                    maxIdx = i;
                }
            }
            if (maxIdx === -1) break;
            visibleSections[maxIdx].alloc--;
            used--;
        }
        let rem = TOTAL_BUDGET - used;
        let safety = 0;
        while (rem > 0 && safety < 2) {
            let didGrow = false;
            for (let i = 0; i < visibleSections.length && rem > 0; i++) {
                const s = visibleSections[i];
                const cap = safety === 0 ? Math.min(s.scripts.length, Math.max(2, s.visCount)) : s.scripts.length;
                if (s.alloc < cap) {
                    s.alloc++;
                    rem--;
                    didGrow = true;
                }
            }
            if (!didGrow) safety++;
        }
    }

    let newlyMeasured = 0;
    for (let i = 0; i < visibleSections.length; i++) {
        const s = visibleSections[i];
        const prevCount = (typeof s.el._stRvStart === 'number' && typeof s.el._stRvEnd === 'number')
            ? (s.el._stRvEnd - s.el._stRvStart) : 0;
        if (
            !shouldForceMeasure
            && prevCount > 0
            && prevCount <= s.alloc
            && (s.el._stRvStart === 0 || s.visStart >= s.el._stRvStart + 1)
            && (s.el._stRvEnd === s.scripts.length || s.visEnd <= s.el._stRvEnd - 1)
        ) {
            sync(s.el, s.scripts, s.el._stRvStart, s.el._stRvEnd, false, s.metrics);
            continue;
        }
        const maxForThis = Math.min(s.scripts.length, s.alloc);
        const pad = maxForThis > s.visCount ? Math.max(1, Math.floor((maxForThis - s.visCount) / 2)) : 0;
        let start = Math.max(0, s.visStart - pad);
        let end = Math.min(s.scripts.length, start + maxForThis);
        if (end === s.scripts.length) start = Math.max(0, end - maxForThis);
        s.el._stRvStart = start;
        s.el._stRvEnd = end;
        sync(s.el, s.scripts, start, end, false, s.metrics);
        const secNew = recordSectionRows(s.el);
        newlyMeasured += secNew;
        if (!shouldForceMeasure && secNew > 0 && hMap.size > 0) {
            let sum = 0;
            for (const v of hMap.values()) sum += v;
            const nextAvg = Math.max(24, Math.min(160, sum / hMap.size));
            const gap = s.metrics.gap;
            const nextOffsets = new Array(s.scripts.length + 1);
            nextOffsets[0] = 0;
            for (let k = 0; k < s.scripts.length; k++) {
                const id = s.scripts[k]?.id;
                const rowH = (id && hMap.get(id)) || nextAvg;
                nextOffsets[k + 1] = nextOffsets[k] + rowH + gap;
            }
            const nextTotalH = s.scripts.length > 0 ? Math.max(0, Math.round(nextOffsets[s.scripts.length] - gap)) : 0;
            const nextMetrics = { offsets: nextOffsets, totalH: nextTotalH, gap };
            s.el._stLastTotalH = nextTotalH;
            s.el._stLastOffsets = nextOffsets;
            sync(s.el, s.scripts, start, end, false, nextMetrics);
        }
    }

    if (shouldForceMeasure && newlyMeasured > 0 && !state._calibrating) {
        state._calibrating = true;
        try {
            renderRegexWindows(state, true);
        } finally {
            state._calibrating = false;
        }
    }
}

/**
 * @param {{
 *   onSchedule: () => void,
 *   onSyncIfOpen: () => void,
 *   onPendingOpen: () => void,
 *   isDrawerVisible?: () => boolean,
 * }} [options]
 * @returns {void}
 */
export function bindRegexDrawerObservers({
    onSchedule,
    onSyncIfOpen,
    onPendingOpen,
    isDrawerVisible = isRegexDrawerVisible,
} = /** @type {any} */ ({})) {
    const drawer = document.getElementById('rm_extensions_block');
    if (drawer) {
        drawer.addEventListener('scroll', onSchedule, { passive: true });
        drawer.addEventListener('click', (ev) => {
            const target = /** @type {any} */ (ev.target);
            if (target && target.nodeType === 1 && target.closest('.inline-drawer-toggle')) {
                const syncIfOpen = () => {
                    if (isDrawerVisible()) onSyncIfOpen();
                };
                setTimeout(syncIfOpen, 0);
                setTimeout(syncIfOpen, 260);
            }
        }, { passive: true });
        if (typeof ResizeObserver === 'function') {
            const roTargets = /** @type {Element[]} */ ([
                drawer,
                document.getElementById('extensions_settings'),
                document.getElementById('extensions_settings2'),
                drawer.querySelector('.extensions_block'),
            ].filter(Boolean));
            if (roTargets.length) {
                const ro = new ResizeObserver(() => onSchedule());
                for (let i = 0; i < roTargets.length; i++) ro.observe(roTargets[i]);
            }
        }
        if (typeof MutationObserver === 'function') {
            new MutationObserver(() => {
                if (drawer.classList.contains('openDrawer')) {
                    onPendingOpen();
                }
            }).observe(drawer, { attributes: true, attributeFilter: ['class'] });
        }
    }
    document.getElementById('extensions-settings-button')?.addEventListener('click', (ev) => {
        const tgt = /** @type {any} */ (ev?.target);
        if (tgt && tgt.nodeType === 1 && tgt.closest?.('#rm_extensions_block')) return;
        setTimeout(() => {
            if (isDrawerVisible()) onSyncIfOpen();
        }, 0);
    }, { passive: true });
}

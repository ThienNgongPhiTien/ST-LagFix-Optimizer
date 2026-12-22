// ST-LagFix v12.0.0 / v12.2.0 Sidecar: Reusable Regex Plan Compiler, Shared AC Batch Prefilter & Window Range Math
import {
    isWasmCoreReady,
    wasmAcAddPattern,
    wasmAcBuild,
    wasmAcIsOwner,
    wasmAcReset,
    wasmAcScan,
} from './st-v12-wasm-bridge.js';

const MAX_REPL_PLAN_CACHE = 500;
const _replPlanCache = new Map();
const _groupTokenRe = /\$(\d+)|\$<([^>]+)>/g;
const _escapeLiterals = new Set(['/', '<', '>', '-', '.', ':', '_', '`', '+', '*', '?', '(', ')', '[', ']', '{', '}', '^', '$', '|', '\\', '"', "'", '!', '=', ',']);

export function compileRegexReplacePlan(rawRepl) {
    const key = String(rawRepl ?? '');
    const cached = _replPlanCache.get(key);
    if (cached) return cached;

    const base = key.replace(/\{\{match\}\}/gi, '$0');
    const staticOnly = !base.includes('$') && !base.includes('{{');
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
        _replPlanCache.delete(_replPlanCache.keys().next().value);
    }
    _replPlanCache.set(key, plan);
    return plan;
}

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

function buildJsAcScanner(patterns) {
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

export function prefilterRegexBatch(scripts, text, parseRegexFn) {
    return _sharedRegexPrefilter.run(scripts, text, parseRegexFn);
}

export function getRegexPrefilterStats() {
    return {
        ..._prefilterStats,
        skipRatio: _prefilterStats.totalScripts > 0
            ? +(_prefilterStats.skippedScripts / _prefilterStats.totalScripts).toFixed(4)
            : 0,
    };
}

export function resetRegexPrefilterStats() {
    _prefilterStats.passes = 0;
    _prefilterStats.totalScripts = 0;
    _prefilterStats.skippedScripts = 0;
    _prefilterStats.rescans = 0;
    _sharedRegexPrefilter.reset();
}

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

export function computeRegexSpacerHeights({ total = 0, start = 0, end = 0, stride = 46, gap = 0 } = {}) {
    const n = Math.max(0, Math.floor(total));
    const s = Math.max(0, Math.min(n, start));
    const e = Math.max(s, Math.min(n, end));
    const topPx = s > 0 ? Math.max(0, s * stride - gap) : 0;
    const rem = n - e;
    const bottomPx = rem > 0 ? Math.max(0, rem * stride - gap) : 0;
    return { topPx, bottomPx };
}

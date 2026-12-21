// ST-LagFix v12.0.0 Sidecar: Reusable Regex Plan Compiler & Window Range Math (real ESM module)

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

export function extractRegexRequiredLiteral(branch, flags = '') {
    const isIgnoreCase = flags.includes('i');
    let best = '';
    let cur = '';
    const flush = () => { if (cur.length > best.length) best = cur; cur = ''; };
    const skipQuant = (idx) => {
        const q = branch[idx];
        if (q === '?' || q === '*' || q === '+') {
            return (branch[idx + 1] === '?' || branch[idx + 1] === '+') ? idx + 2 : idx + 1;
        }
        return idx;
    };
    for (let i = 0; i < branch.length; ) {
        const ch = branch[i];
        if (ch === '\\') {
            if (i + 1 >= branch.length) { flush(); break; }
            const next = branch[i + 1];
            const after = skipQuant(i + 2);
            if (after > i + 2 && (branch[i + 2] === '?' || branch[i + 2] === '*')) {
                flush();
                i = after;
                continue;
            }
            if (next === 'n' && after === i + 2) cur += '\n';
            else if (next === 'r' && after === i + 2) cur += '\r';
            else if (next === 't' && after === i + 2) cur += '\t';
            else if (_escapeLiterals.has(next) && after === i + 2) cur += next;
            else flush();
            i = after;
            continue;
        }
        if (ch === '.' || ch === '^' || ch === '$' || ch === '(' || ch === ')' || ch === '[' || ch === '{' || ch === '|') {
            flush();
            if (ch === '(' || ch === '[' || ch === '{') break;
            i++;
            continue;
        }
        const after = skipQuant(i + 1);
        if (after > i + 1) {
            if (branch[i + 1] === '?') flush();
            else if (branch[i + 1] === '*') flush();
            else { cur += ch; flush(); }
            i = after;
            continue;
        }
        cur += ch;
        i++;
    }
    flush();
    if (!best) return '';
    return isIgnoreCase ? best.toLowerCase() : best;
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

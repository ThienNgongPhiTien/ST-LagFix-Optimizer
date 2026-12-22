import fs from 'node:fs';
import path from 'node:path';
import { patchJsFile } from '../patch-primitives.mjs';
import { isCoreHookApplied } from '../core-patch-specs.mjs';
import { findFunctionBlock, findStatementAnchor } from '../structural-patcher.mjs';

function findGetRegexedStringLoop(src, exactLoop) {
    if (src.includes(exactLoop)) return exactLoop;
    const tokHit = findStatementAnchor(src, exactLoop);
    if (tokHit) return tokHit.text;
    const fn = findFunctionBlock(src, 'getRegexedString');
    const scope = fn ? fn.bodyText : src;
    const m = scope.match(/[ \t]*const\s+allRegex\s*=\s*getRegexScripts\(\{\s*allowedOnly:\s*true\s*\}\);[\s\S]*?allRegex\.forEach\(\s*\(\s*script\s*\)\s*=>\s*\{[\s\S]*?finalString\s*=\s*runRegexScript\(script,\s*finalString,\s*\{\s*characterOverride\s*\}\);[\s\S]*?\}\);/);
    if (!m) return null;
    const block = m[0];
    const required = [
        'script.markdownOnly',
        'script.promptOnly',
        'script.runOnEdit',
        'script.minDepth',
        'script.maxDepth',
        'script.placement',
    ];
    if (!required.every((k) => block.includes(k))) return null;
    return block;
}

export async function patchRegexEngine(ctx, appliedParts, failedParts) {
    const { stPath, backup, incompatibleFiles } = ctx;
        // F. public/scripts/extensions/regex/engine.js — Compiled Replace Plan + O(N^2) Tail-Guard & Literal Prefilter Accelerator (v11.4.0)
        const regEngPath = path.join(stPath, 'public/scripts/extensions/regex/engine.js');
        if (fs.existsSync(regEngPath)) {
            const rReg = await patchJsFile(backup, regEngPath, (src) => {
                if (src.includes('_stFastRegexV6') && src.includes('_stFastRegexV114') && src.includes('_stRegexQuietSkipV119') && src.includes('_stRegexBatchPrefilterV122') && (!src.includes('function _stExtractRequiredLiteral(') || src.includes('_stRegexEscFixV1221')) && (!src.includes("import { lodash } from '../../../lib.js';") || src.includes('../../st-v12-regex-virtualizer.js'))) return { status: 'already_applied' };
                let out = src;
                let didChange = false;

                const oldGetLoop = [
                    "    const allRegex = getRegexScripts({ allowedOnly: true });",
                    "    allRegex.forEach((script) => {",
                    "        if (",
                    "            // Script applies to Markdown and input is Markdown",
                    "            (script.markdownOnly && isMarkdown) ||",
                    "            // Script applies to Generate and input is Generate",
                    "            (script.promptOnly && isPrompt) ||",
                    "            // Script applies to all cases when neither \"only\"s are true, but there's no need to do it when `isMarkdown`, the as source (chat history) should already be changed beforehand",
                    "            (!script.markdownOnly && !script.promptOnly && !isMarkdown && !isPrompt)",
                    "        ) {",
                    "            if (isEdit && !script.runOnEdit) {",
                    "                console.debug(`getRegexedString: Skipping script ${script.scriptName} because it does not run on edit`);",
                    "                return;",
                    "            }",
                    "",
                    "            // Check if the depth is within the min/max depth",
                    "            if (typeof depth === 'number') {",
                    "                if (!isNaN(script.minDepth) && script.minDepth !== null && script.minDepth >= -1 && depth < script.minDepth) {",
                    "                    console.debug(`getRegexedString: Skipping script ${script.scriptName} because depth ${depth} is less than minDepth ${script.minDepth}`);",
                    "                    return;",
                    "                }",
                    "",
                    "                if (!isNaN(script.maxDepth) && script.maxDepth !== null && script.maxDepth >= 0 && depth > script.maxDepth) {",
                    "                    console.debug(`getRegexedString: Skipping script ${script.scriptName} because depth ${depth} is greater than maxDepth ${script.maxDepth}`);",
                    "                    return;",
                    "                }",
                    "            }",
                    "",
                    "            if (script.placement.includes(placement)) {",
                    "                finalString = runRegexScript(script, finalString, { characterOverride });",
                    "            }",
                    "        }",
                    "    });",
                ].join('\n');
                const newGetLoop = [
                    "    // [ST-LagFix v6.0.0 / v11.9.0] _stFastRegexV6 _stRegexQuietSkipV119: fast loop + placement check before depth/edit guards",
                    "    const allRegex = getRegexScripts({ allowedOnly: true });",
                    "    const _stHasDepth = typeof depth === 'number';",
                    "    for (let _ri = 0; _ri < allRegex.length; _ri++) {",
                    "        const script = allRegex[_ri];",
                    "        if (!script || script.disabled) continue;",
                    "        if (",
                    "            (script.markdownOnly && isMarkdown) ||",
                    "            (script.promptOnly && isPrompt) ||",
                    "            (!script.markdownOnly && !script.promptOnly && !isMarkdown && !isPrompt)",
                    "        ) {",
                    "            if (!script.placement?.includes(placement)) continue;",
                    "            if (isEdit && !script.runOnEdit) {",
                    "                if (globalThis.__ST_REGEX_VERBOSE_LOG__) console.debug(`getRegexedString: Skipping script ${script.scriptName} because it does not run on edit`);",
                    "                continue;",
                    "            }",
                    "            if (_stHasDepth) {",
                    "                if (!isNaN(script.minDepth) && script.minDepth !== null && script.minDepth >= -1 && depth < script.minDepth) {",
                    "                    if (globalThis.__ST_REGEX_VERBOSE_LOG__) console.debug(`getRegexedString: Skipping script ${script.scriptName} because depth ${depth} is less than minDepth ${script.minDepth}`);",
                    "                    continue;",
                    "                }",
                    "                if (!isNaN(script.maxDepth) && script.maxDepth !== null && script.maxDepth >= 0 && depth > script.maxDepth) {",
                    "                    if (globalThis.__ST_REGEX_VERBOSE_LOG__) console.debug(`getRegexedString: Skipping script ${script.scriptName} because depth ${depth} is greater than maxDepth ${script.maxDepth}`);",
                    "                    continue;",
                    "                }",
                    "            }",
                    "            finalString = runRegexScript(script, finalString, { characterOverride });",
                    "        }",
                    "    }",
                ].join('\n');
                const matchedGetLoop = findGetRegexedStringLoop(out, oldGetLoop);
                if (matchedGetLoop) {
                    out = out.replace(matchedGetLoop, () => newGetLoop);
                    didChange = true;
                }
                if (!out.includes('_stRegexQuietSkipV119')) {
                    const q1 = 'console.debug(`getRegexedString: Skipping script ${script.scriptName} because it does not run on edit`);';
                    const q2 = 'console.debug(`getRegexedString: Skipping script ${script.scriptName} because depth ${depth} is less than minDepth ${script.minDepth}`);';
                    const q3 = 'console.debug(`getRegexedString: Skipping script ${script.scriptName} because depth ${depth} is greater than maxDepth ${script.maxDepth}`);';
                    if (out.includes(q1) || out.includes(q2) || out.includes(q3)) {
                        out = out
                            .replace(q1, () => `if (globalThis.__ST_REGEX_VERBOSE_LOG__) ${q1}`)
                            .replace(q2, () => `if (globalThis.__ST_REGEX_VERBOSE_LOG__) ${q2}`)
                            .replace(q3, () => `if (globalThis.__ST_REGEX_VERBOSE_LOG__) ${q3}`)
                            .replace('// [ST-LagFix v6.0.0] _stFastRegexV6:', '// [ST-LagFix v6.0.0 / v11.9.0] _stFastRegexV6 _stRegexQuietSkipV119:');
                        didChange = true;
                    }
                }

                const planHelpersAnchor = "export function runRegexScript(regexScript, rawString, { characterOverride } = {}) {";
                const planHelpers = [
                    "const _ST_REPL_PLAN_CACHE = new Map();",
                    "const _ST_GROUP_TOKEN_RE = /\\$(\\d+)|\\$<([^>]+)>/g;",
                    "function _stGetReplPlan(rawRepl) {",
                    "    let plan = _ST_REPL_PLAN_CACHE.get(rawRepl);",
                    "    if (plan) return plan;",
                    "    const base = rawRepl.replace(/{{match}}/gi, '$0');",
                    "    const staticOnly = !base.includes('$') && !base.includes('{{');",
                    "    let parts = null;",
                    "    if (!staticOnly) {",
                    "        parts = [];",
                    "        let last = 0;",
                    "        _ST_GROUP_TOKEN_RE.lastIndex = 0;",
                    "        let m;",
                    "        while ((m = _ST_GROUP_TOKEN_RE.exec(base)) !== null) {",
                    "            if (m.index > last) parts.push({ t: 0, v: base.slice(last, m.index) });",
                    "            if (m[1] !== undefined) parts.push({ t: 1, v: Number(m[1]) });",
                    "            else parts.push({ t: 2, v: m[2] });",
                    "            last = _ST_GROUP_TOKEN_RE.lastIndex;",
                    "        }",
                    "        if (last < base.length) parts.push({ t: 0, v: base.slice(last) });",
                    "    }",
                    "    plan = { base, staticOnly, hasMacro: base.includes('{{'), parts };",
                    "    if (_ST_REPL_PLAN_CACHE.size >= 500) _ST_REPL_PLAN_CACHE.delete(_ST_REPL_PLAN_CACHE.keys().next().value);",
                    "    _ST_REPL_PLAN_CACHE.set(rawRepl, plan);",
                    "    return plan;",
                    "}",
                ].join('\n');
                if (out.includes(planHelpersAnchor) && !out.includes('_ST_REPL_PLAN_CACHE')) {
                    out = out.replace(planHelpersAnchor, () => planHelpers + '\n' + planHelpersAnchor);
                    didChange = true;
                }
                // v12.0.0 / v12.2.0: attach real ESM sidecar st-v12-regex-virtualizer.js seam + batch AC prefilter
                if (out.includes("import { lodash } from '../../../lib.js';") && !out.includes('../../st-v12-regex-virtualizer.js')) {
                    out = out.replace(
                        "import { lodash } from '../../../lib.js';",
                        () => "import { lodash } from '../../../lib.js';\nimport { compileRegexReplacePlan as _stCompileReplPlanV12, prefilterRegexBatch as _stPrefilterRegexBatchV122 } from '../../st-v12-regex-virtualizer.js';",
                    );
                    const oldPlanFn = 'function _stGetReplPlan(rawRepl) {\n    let plan = _ST_REPL_PLAN_CACHE.get(rawRepl);\n    if (plan) return plan;';
                    if (out.includes(oldPlanFn)) {
                        out = out.replace(oldPlanFn, () => 'function _stGetReplPlan(rawRepl) {\n    if (typeof _stCompileReplPlanV12 === \'function\' && !globalThis.__ST_V12_DISABLE_REGEX_SIDECAR__) return _stCompileReplPlanV12(rawRepl);\n    let plan = _ST_REPL_PLAN_CACHE.get(rawRepl);\n    if (plan) return plan;');
                    }
                    didChange = true;
                } else if (out.includes("import { compileRegexReplacePlan as _stCompileReplPlanV12 } from '../../st-v12-regex-virtualizer.js';")) {
                    out = out.replace(
                        "import { compileRegexReplacePlan as _stCompileReplPlanV12 } from '../../st-v12-regex-virtualizer.js';",
                        () => "import { compileRegexReplacePlan as _stCompileReplPlanV12, prefilterRegexBatch as _stPrefilterRegexBatchV122 } from '../../st-v12-regex-virtualizer.js';",
                    );
                    didChange = true;
                }
                if (!out.includes('_stRegexBatchPrefilterV122') && out.includes('const _stHasDepth = typeof depth === \'number\';')) {
                    const prevLoopBody = [
                        "    const allRegex = getRegexScripts({ allowedOnly: true });",
                        "    const _stHasDepth = typeof depth === 'number';",
                        "    for (let _ri = 0; _ri < allRegex.length; _ri++) {",
                        "        const script = allRegex[_ri];",
                        "        if (!script || script.disabled) continue;",
                        "        if (",
                        "            (script.markdownOnly && isMarkdown) ||",
                        "            (script.promptOnly && isPrompt) ||",
                        "            (!script.markdownOnly && !script.promptOnly && !isMarkdown && !isPrompt)",
                        "        ) {",
                        "            if (!script.placement?.includes(placement)) continue;",
                        "            if (isEdit && !script.runOnEdit) {",
                        "                if (globalThis.__ST_REGEX_VERBOSE_LOG__) console.debug(`getRegexedString: Skipping script ${script.scriptName} because it does not run on edit`);",
                        "                continue;",
                        "            }",
                        "            if (_stHasDepth) {",
                        "                if (!isNaN(script.minDepth) && script.minDepth !== null && script.minDepth >= -1 && depth < script.minDepth) {",
                        "                    if (globalThis.__ST_REGEX_VERBOSE_LOG__) console.debug(`getRegexedString: Skipping script ${script.scriptName} because depth ${depth} is less than minDepth ${script.minDepth}`);",
                        "                    continue;",
                        "                }",
                        "                if (!isNaN(script.maxDepth) && script.maxDepth !== null && script.maxDepth >= 0 && depth > script.maxDepth) {",
                        "                    if (globalThis.__ST_REGEX_VERBOSE_LOG__) console.debug(`getRegexedString: Skipping script ${script.scriptName} because depth ${depth} is greater than maxDepth ${script.maxDepth}`);",
                        "                    continue;",
                        "                }",
                        "            }",
                        "            finalString = runRegexScript(script, finalString, { characterOverride });",
                        "        }",
                        "    }",
                    ].join('\n');
                    const nextLoopBody = [
                        "    // [ST-LagFix v12.2.0] _stRegexBatchPrefilterV122",
                        "    const allRegex = getRegexScripts({ allowedOnly: true });",
                        "    const _stHasDepth = typeof depth === 'number';",
                        "    const _stEligible = [];",
                        "    for (let _ri = 0; _ri < allRegex.length; _ri++) {",
                        "        const script = allRegex[_ri];",
                        "        if (!script || script.disabled) continue;",
                        "        if (",
                        "            (script.markdownOnly && isMarkdown) ||",
                        "            (script.promptOnly && isPrompt) ||",
                        "            (!script.markdownOnly && !script.promptOnly && !isMarkdown && !isPrompt)",
                        "        ) {",
                        "            if (!script.placement?.includes(placement)) continue;",
                        "            if (isEdit && !script.runOnEdit) {",
                        "                if (globalThis.__ST_REGEX_VERBOSE_LOG__) console.debug(`getRegexedString: Skipping script ${script.scriptName} because it does not run on edit`);",
                        "                continue;",
                        "            }",
                        "            if (_stHasDepth) {",
                        "                if (!isNaN(script.minDepth) && script.minDepth !== null && script.minDepth >= -1 && depth < script.minDepth) {",
                        "                    if (globalThis.__ST_REGEX_VERBOSE_LOG__) console.debug(`getRegexedString: Skipping script ${script.scriptName} because depth ${depth} is less than minDepth ${script.minDepth}`);",
                        "                    continue;",
                        "                }",
                        "                if (!isNaN(script.maxDepth) && script.maxDepth !== null && script.maxDepth >= 0 && depth > script.maxDepth) {",
                        "                    if (globalThis.__ST_REGEX_VERBOSE_LOG__) console.debug(`getRegexedString: Skipping script ${script.scriptName} because depth ${depth} is greater than maxDepth ${script.maxDepth}`);",
                        "                    continue;",
                        "                }",
                        "            }",
                        "            _stEligible.push(script);",
                        "        }",
                        "    }",
                        "    const _stBatch = (_stEligible.length >= 6 && finalString.length >= 64 && typeof _stPrefilterRegexBatchV122 === 'function' && !globalThis.__ST_V12_DISABLE_REGEX_SIDECAR__)",
                        "        ? _stPrefilterRegexBatchV122(_stEligible, finalString, regexFromString)",
                        "        : null;",
                        "    let _stMask = (_stBatch && _stBatch.prefilterableCount >= 4) ? _stBatch.mask : null;",
                        "    for (let _ei = 0; _ei < _stEligible.length; _ei++) {",
                        "        if (_stMask && !_stMask[_ei]) continue;",
                        "        const _stNext = runRegexScript(_stEligible[_ei], finalString, { characterOverride });",
                        "        if (_stNext !== finalString) {",
                        "            finalString = _stNext;",
                        "            _stMask = (_stBatch && _stBatch.prefilterableCount >= 4 && (_stEligible.length - _ei - 1) >= 4) ? _stBatch.rescan(finalString) : null;",
                        "        }",
                        "    }",
                    ].join('\n');
                    if (out.includes(prevLoopBody)) {
                        out = out.replace(prevLoopBody, () => nextLoopBody);
                        didChange = true;
                    }
                }

                const accelHelpers = [
                    "// [ST-LagFix v11.4.0] _stFastRegexV114: static literal prefilter + O(N^2) tail-guard splitter",
                    "const _ST_REGEX_ACCEL_CACHE = new Map();",
                    "const _ST_ESCAPE_LITERALS = new Set(['/', '<', '>', '-', '.', ':', '_', '`', '+', '*', '?', '(', ')', '[', ']', '{', '}', '^', '$', '|', '\\\\', '\"', \"'\", '!', '=', ',']);",
                    "function _stSplitTopLevelAlts(pat) {",
                    "    const out = [];",
                    "    let depth = 0, inClass = false, start = 0;",
                    "    for (let i = 0; i < pat.length; i++) {",
                    "        const ch = pat[i];",
                    "        if (ch === '\\\\') { i++; continue; }",
                    "        if (inClass) { if (ch === ']') inClass = false; continue; }",
                    "        if (ch === '[') { inClass = true; continue; }",
                    "        if (ch === '(') { depth++; continue; }",
                    "        if (ch === ')') { if (depth > 0) depth--; continue; }",
                    "        if (ch === '|' && depth === 0) {",
                    "            out.push(pat.slice(start, i));",
                    "            start = i + 1;",
                    "        }",
                    "    }",
                    "    out.push(pat.slice(start));",
                    "    return out;",
                    "}",
                    "function _stFindMatchingParen(pat, openIdx) {",
                    "    let depth = 0, inClass = false;",
                    "    for (let i = openIdx; i < pat.length; i++) {",
                    "        const ch = pat[i];",
                    "        if (ch === '\\\\') { i++; continue; }",
                    "        if (inClass) { if (ch === ']') inClass = false; continue; }",
                    "        if (ch === '[') { inClass = true; continue; }",
                    "        if (ch === '(') depth++;",
                    "        else if (ch === ')') { depth--; if (depth === 0) return i; }",
                    "    }",
                    "    return -1;",
                    "}",
                    "function _stReadQuantifier(pat, idx) {",
                    "    if (idx >= pat.length) return { endIdx: idx, optional: false };",
                    "    const ch = pat[idx];",
                    "    let qEnd = idx;",
                    "    let optional = false;",
                    "    if (ch === '?' || ch === '*') {",
                    "        optional = true;",
                    "        qEnd = idx + 1;",
                    "    } else if (ch === '+') {",
                    "        qEnd = idx + 1;",
                    "    } else if (ch === '{') {",
                    "        const m = /^\\{\\s*(\\d+)\\s*(?:,\\s*(\\d*)\\s*)?\\}/.exec(pat.slice(idx));",
                    "        if (!m) return { endIdx: idx, optional: false, invalidBrace: true };",
                    "        optional = Number(m[1]) === 0;",
                    "        qEnd = idx + m[0].length;",
                    "    } else {",
                    "        return { endIdx: idx, optional: false };",
                    "    }",
                    "    if (qEnd < pat.length && (pat[qEnd] === '?' || pat[qEnd] === '+')) qEnd++;",
                    "    return { endIdx: qEnd, optional };",
                    "}",
                    "function _stExtractRequiredLiteral(branch, flags) {",
                    "    // _stRegexEscFixV1221",
                    "    if (typeof branch !== 'string' || !branch || flags.includes('v')) return null;",
                    "    const isIgnoreCase = flags.includes('i');",
                    "    const isUnicode = flags.includes('u');",
                    "    let best = '';",
                    "    let cur = '';",
                    "    let aborted = false;",
                    "    const flush = () => { if (cur.length > best.length) best = cur; cur = ''; };",
                    "    const walk = (seg, insideParens) => {",
                    "        for (let i = 0; i < seg.length && !aborted; ) {",
                    "            const ch = seg[i];",
                    "            if (ch === '^' || ch === '$') { flush(); i++; continue; }",
                    "            if (ch === '.') { flush(); i = _stReadQuantifier(seg, i + 1).endIdx; continue; }",
                    "            if (ch === '[') {",
                    "                flush();",
                    "                let j = i + 1;",
                    "                while (j < seg.length) {",
                    "                    if (seg[j] === '\\\\') { j += 2; continue; }",
                    "                    if (seg[j] === ']') { j++; break; }",
                    "                    j++;",
                    "                }",
                    "                i = _stReadQuantifier(seg, j).endIdx;",
                    "                continue;",
                    "            }",
                    "            if (ch === '(') {",
                    "                const close = _stFindMatchingParen(seg, i);",
                    "                if (close < 0) { flush(); break; }",
                    "                const body = seg.slice(i + 1, close);",
                    "                const q = _stReadQuantifier(seg, close + 1);",
                    "                let innerStart = 0, zeroWidthPos = false, skipGroup = false;",
                    "                if (body.startsWith('?!') || body.startsWith('?<!') || body.startsWith('?<=')) skipGroup = true;",
                    "                else if (body.startsWith('?:')) innerStart = 2;",
                    "                else if (body.startsWith('?=')) { innerStart = 2; zeroWidthPos = true; }",
                    "                else if (/^\\?<[^>]+>/.test(body)) innerStart = body.indexOf('>') + 1;",
                    "                else if (body.startsWith('?')) skipGroup = true;",
                    "                const inner = body.slice(innerStart);",
                    "                if (skipGroup || q.optional || _stSplitTopLevelAlts(inner).length > 1) {",
                    "                    flush();",
                    "                } else if (zeroWidthPos) {",
                    "                    flush(); walk(inner, true); flush();",
                    "                } else {",
                    "                    walk(inner, true);",
                    "                    if (q.endIdx > close + 1) flush();",
                    "                }",
                    "                i = q.endIdx;",
                    "                continue;",
                    "            }",
                    "            if (ch === '\\\\') {",
                    "                if (i + 1 >= seg.length) { flush(); break; }",
                    "                const next = seg[i + 1];",
                    "                let escEnd = i + 2;",
                    "                let litChar = null;",
                    "                if (next === 'u') {",
                    "                    if (isUnicode && seg[i + 2] === '{') {",
                    "                        const m = /^u\\{([0-9a-fA-F]+)\\}/.exec(seg.slice(i + 1));",
                    "                        if (!m) { aborted = true; break; }",
                    "                        escEnd = i + 1 + m[0].length;",
                    "                        const cp = parseInt(m[1], 16);",
                    "                        if (cp > 0x10FFFF) { aborted = true; break; }",
                    "                        litChar = (cp >= 0xD800 && cp <= 0xDFFF) ? null : String.fromCodePoint(cp);",
                    "                    } else if (/^u[0-9a-fA-F]{4}/.test(seg.slice(i + 1))) {",
                    "                        escEnd = i + 6;",
                    "                        const code = parseInt(seg.slice(i + 2, i + 6), 16);",
                    "                        if (code >= 0xD800 && code <= 0xDBFF && isUnicode && /^\\\\u[dD][c-fC-F][0-9a-fA-F]{2}/.test(seg.slice(i + 6))) {",
                    "                            escEnd = i + 12;",
                    "                            litChar = null;",
                    "                        } else if (code >= 0xD800 && code <= 0xDFFF) {",
                    "                            litChar = null;",
                    "                        } else {",
                    "                            litChar = String.fromCharCode(code);",
                    "                        }",
                    "                    }",
                    "                } else if (next === 'x') {",
                    "                    if (/^x[0-9a-fA-F]{2}/.test(seg.slice(i + 1))) {",
                    "                        escEnd = i + 4;",
                    "                        litChar = String.fromCharCode(parseInt(seg.slice(i + 2, i + 4), 16));",
                    "                    }",
                    "                } else if (next === 'p' || next === 'P') {",
                    "                    const m = /^[pP]\\{[^}]*\\}/.exec(seg.slice(i + 1));",
                    "                    if (!m) { aborted = true; break; }",
                    "                    escEnd = i + 1 + m[0].length;",
                    "                } else if (next === 'k') {",
                    "                    const m = /^k<[^>]+>/.exec(seg.slice(i + 1));",
                    "                    if (m) escEnd = i + 1 + m[0].length;",
                    "                } else if (next === 'c') {",
                    "                    escEnd = (i + 2 < seg.length && /[A-Za-z]/.test(seg[i + 2])) ? i + 3 : i + 2;",
                    "                } else if (next >= '0' && next <= '9') {",
                    "                    while (escEnd < seg.length && seg[escEnd] >= '0' && seg[escEnd] <= '9') escEnd++;",
                    "                } else if (next === 'n') litChar = '\\n';",
                    "                else if (next === 'r') litChar = '\\r';",
                    "                else if (next === 't') litChar = '\\t';",
                    "                else if (next === 'f') litChar = '\\f';",
                    "                else if (next === 'v') litChar = '\\v';",
                    "                else if (_ST_ESCAPE_LITERALS.has(next)) litChar = next;",
                    "                const q = _stReadQuantifier(seg, escEnd);",
                    "                if (litChar && !q.optional && q.endIdx === escEnd) cur += litChar;",
                    "                else if (litChar && !q.optional && !q.invalidBrace) { cur += litChar; flush(); }",
                    "                else flush();",
                    "                i = q.endIdx;",
                    "                continue;",
                    "            }",
                    "            if (ch === '*' || ch === '+' || ch === '?' || ch === '|') { flush(); i++; continue; }",
                    "            if (ch === '{') {",
                    "                flush();",
                    "                const q = _stReadQuantifier(seg, i);",
                    "                i = q.invalidBrace ? i + 1 : q.endIdx;",
                    "                continue;",
                    "            }",
                    "            let atomLen = 1;",
                    "            if (isUnicode) {",
                    "                const c1 = seg.charCodeAt(i);",
                    "                if (c1 >= 0xD800 && c1 <= 0xDBFF && i + 1 < seg.length) {",
                    "                    const c2 = seg.charCodeAt(i + 1);",
                    "                    if (c2 >= 0xDC00 && c2 <= 0xDFFF) atomLen = 2;",
                    "                }",
                    "            }",
                    "            const atom = seg.slice(i, i + atomLen);",
                    "            const q = _stReadQuantifier(seg, i + atomLen);",
                    "            if (!q.optional && q.endIdx === i + atomLen) cur += atom;",
                    "            else if (!q.optional && !q.invalidBrace) { cur += atom; flush(); }",
                    "            else flush();",
                    "            i = q.endIdx;",
                    "        }",
                    "        if (!insideParens) flush();",
                    "    };",
                    "    walk(branch, false);",
                    "    flush();",
                    "    if (aborted || best.length < 2) return null;",
                    "    if (isIgnoreCase && /[^\\x00-\\x7F]/.test(best)) return null;",
                    "    if (isIgnoreCase && isUnicode && /[ks]/i.test(best)) return null;",
                    "    return isIgnoreCase ? best.toLowerCase() : best;",
                    "}",
                    "function _stCountCaptureGroups(branch) {",
                    "    let count = 0, inClass = false;",
                    "    for (let i = 0; i < branch.length; i++) {",
                    "        const ch = branch[i];",
                    "        if (ch === '\\\\') { i++; continue; }",
                    "        if (inClass) { if (ch === ']') inClass = false; continue; }",
                    "        if (ch === '[') { inClass = true; continue; }",
                    "        if (ch === '(' && (branch[i + 1] !== '?' || /^\\?<[^>]+>/.test(branch.slice(i + 1)))) count++;",
                    "    }",
                    "    return count;",
                    "}",
                    "function _stExtractTailGuardBranch(branch, flags) {",
                    "    if (/(\\(\\?<(?![=!])|\\\\[1-9]|\\\\k<)/.test(branch)) return null;",
                    "    let body = branch;",
                    "    while (body.startsWith('(')) {",
                    "        const close = _stFindMatchingParen(body, 0);",
                    "        if (close !== body.length - 1) break;",
                    "        const inner = body.slice(1, close);",
                    "        let start = 0;",
                    "        if (inner.startsWith('?:')) start = 2;",
                    "        else if (inner.startsWith('?')) break;",
                    "        const cand = inner.slice(start);",
                    "        if (_stSplitTopLevelAlts(cand).length > 1) break;",
                    "        body = cand;",
                    "    }",
                    "    const wc = flags.includes('s')",
                    "        ? /^(?:\\.\\*\\??|\\[(?:\\\\s\\\\S|\\\\S\\\\s)\\]\\*\\??)/.exec(body)",
                    "        : /^\\[(?:\\\\s\\\\S|\\\\S\\\\s)\\]\\*\\??/.exec(body);",
                    "    if (!wc) return null;",
                    "    const rem = body.slice(wc[0].length);",
                    "    if (!rem) return null;",
                    "    const closeLit = _stExtractRequiredLiteral(rem, flags);",
                    "    if (!closeLit || closeLit.length < 4) return null;",
                    "    return { closeLit, capCount: _stCountCaptureGroups(branch) };",
                    "}",
                    "function _stGetRegexAccel(findRegex) {",
                    "    if (!findRegex || findRegex.sticky) return null;",
                    "    const key = findRegex.source + '\\0' + findRegex.flags;",
                    "    if (_ST_REGEX_ACCEL_CACHE.has(key)) return _ST_REGEX_ACCEL_CACHE.get(key);",
                    "    const flags = findRegex.flags;",
                    "    if (flags.includes('v')) { _ST_REGEX_ACCEL_CACHE.set(key, null); return null; }",
                    "    const isIgnoreCase = flags.includes('i');",
                    "    const alts = _stSplitTopLevelAlts(findRegex.source);",
                    "    const reqLits = alts.map((b) => _stExtractRequiredLiteral(b, flags));",
                    "    const prefilterLits = reqLits.every(Boolean) ? Array.from(new Set(reqLits)) : null;",
                    "    let tailGuard = null;",
                    "    if (findRegex.global) {",
                    "        const guards = [];",
                    "        const otherLits = [];",
                    "        const strippedAlts = [];",
                    "        let allOtherHaveLit = true;",
                    "        for (let i = 0; i < alts.length; i++) {",
                    "            const g = _stExtractTailGuardBranch(alts[i], flags);",
                    "            if (g) {",
                    "                guards.push(g);",
                    "                strippedAlts.push('(?!)' + '()'.repeat(g.capCount));",
                    "            } else {",
                    "                strippedAlts.push(alts[i]);",
                    "                if (!reqLits[i]) allOtherHaveLit = false;",
                    "                else otherLits.push(reqLits[i]);",
                    "            }",
                    "        }",
                    "        if (guards.length > 0) {",
                    "            let strippedRegex = null;",
                    "            if (guards.length < alts.length) {",
                    "                try { strippedRegex = new RegExp(strippedAlts.join('|'), flags); } catch { strippedRegex = null; }",
                    "            }",
                    "            if (guards.length === alts.length || strippedRegex) {",
                    "                tailGuard = {",
                    "                    isIgnoreCase,",
                    "                    closeLits: Array.from(new Set(guards.map((g) => g.closeLit))),",
                    "                    strippedRegex,",
                    "                    otherLits: allOtherHaveLit ? Array.from(new Set(otherLits)) : null,",
                    "                };",
                    "            }",
                    "        }",
                    "    }",
                    "    const accel = (prefilterLits || tailGuard) ? { isIgnoreCase, prefilterLits, tailGuard } : null;",
                    "    if (_ST_REGEX_ACCEL_CACHE.size >= 1000) _ST_REGEX_ACCEL_CACHE.delete(_ST_REGEX_ACCEL_CACHE.keys().next().value);",
                    "    _ST_REGEX_ACCEL_CACHE.set(key, accel);",
                    "    return accel;",
                    "}",
                    "function _stEvalMatchPlan(matchArr, _stPlan, _stHasTrim, trimStrings, characterOverride) {",
                    "    if (_stPlan.staticOnly) return _stPlan.base;",
                    "    const _stParts = _stPlan.parts;",
                    "    const _stPartsLen = _stParts.length;",
                    "    let outStr = '';",
                    "    for (let _pi = 0; _pi < _stPartsLen; _pi++) {",
                    "        const _p = _stParts[_pi];",
                    "        if (_p.t === 0) {",
                    "            outStr += _p.v;",
                    "        } else {",
                    "            const val = _p.t === 1 ? matchArr[_p.v] : matchArr.groups?.[_p.v];",
                    "            if (!val) continue;",
                    "            outStr += _stHasTrim ? filterString(val, trimStrings, { characterOverride }) : val;",
                    "        }",
                    "    }",
                    "    return (_stPlan.hasMacro || outStr.includes('{{')) ? substituteParams(outStr) : outStr;",
                    "}",
                    "function _stRunFastReplace(rawString, findRegex, _stPlan, _stHasTrim, trimStrings, characterOverride) {",
                    "    const accel = _stGetRegexAccel(findRegex);",
                    "    const hay = accel ? (accel.isIgnoreCase ? rawString.toLowerCase() : rawString) : null;",
                    "    if (accel?.prefilterLits) {",
                    "        let anyHit = false;",
                    "        const lits = accel.prefilterLits;",
                    "        for (let i = 0; i < lits.length; i++) {",
                    "            if (hay.indexOf(lits[i]) !== -1) { anyHit = true; break; }",
                    "        }",
                    "        if (!anyHit) return rawString;",
                    "    }",
                    "    if (accel?.tailGuard) {",
                    "        const tg = accel.tailGuard;",
                    "        let lastClose = -1;",
                    "        for (let i = 0; i < tg.closeLits.length; i++) {",
                    "            const idx = hay.lastIndexOf(tg.closeLits[i]);",
                    "            if (idx > lastClose) lastClose = idx;",
                    "        }",
                    "        const evalMatch = (m) => _stEvalMatchPlan(m, _stPlan, _stHasTrim, trimStrings, characterOverride);",
                    "        if (lastClose < 0) {",
                    "            if (!tg.strippedRegex) return rawString;",
                    "            if (tg.otherLits) {",
                    "                let anyOther = false;",
                    "                for (let i = 0; i < tg.otherLits.length; i++) {",
                    "                    if (hay.indexOf(tg.otherLits[i]) !== -1) { anyOther = true; break; }",
                    "                }",
                    "                if (!anyOther) return rawString;",
                    "            }",
                    "            tg.strippedRegex.lastIndex = 0;",
                    "            if (_stPlan.staticOnly) return rawString.replace(tg.strippedRegex, _stPlan.base);",
                    "            return rawString.replace(tg.strippedRegex, function () {",
                    "                const groups = arguments[arguments.length - 1];",
                    "                const mArr = Array.from(arguments);",
                    "                if (groups && typeof groups === 'object') mArr.groups = groups;",
                    "                return evalMatch(mArr);",
                    "            });",
                    "        }",
                    "        let outCursor = 0;",
                    "        let tailSearchStart = 0;",
                    "        let out = '';",
                    "        findRegex.lastIndex = 0;",
                    "        while (findRegex.lastIndex <= lastClose) {",
                    "            const m = findRegex.exec(rawString);",
                    "            if (!m) { tailSearchStart = rawString.length; break; }",
                    "            if (m.index > lastClose) break;",
                    "            out += rawString.slice(outCursor, m.index) + evalMatch(m);",
                    "            outCursor = findRegex.lastIndex;",
                    "            if (m[0].length === 0) {",
                    "                outCursor = m.index;",
                    "                const step = (findRegex.unicode && (rawString.codePointAt(m.index) || 0) > 0xFFFF) ? 2 : 1;",
                    "                findRegex.lastIndex = m.index + step;",
                    "            }",
                    "            tailSearchStart = findRegex.lastIndex;",
                    "        }",
                    "        findRegex.lastIndex = 0;",
                    "        if (tailSearchStart >= rawString.length || outCursor >= rawString.length) {",
                    "            return outCursor < rawString.length ? (out + rawString.slice(outCursor)) : out;",
                    "        }",
                    "        let runTail = Boolean(tg.strippedRegex);",
                    "        if (runTail && tg.otherLits) {",
                    "            runTail = false;",
                    "            for (let i = 0; i < tg.otherLits.length; i++) {",
                    "                if (hay.indexOf(tg.otherLits[i], tailSearchStart) !== -1) { runTail = true; break; }",
                    "            }",
                    "        }",
                    "        if (!runTail) return outCursor === 0 ? rawString : (out + rawString.slice(outCursor));",
                    "        const sr = tg.strippedRegex;",
                    "        sr.lastIndex = tailSearchStart;",
                    "        while (true) {",
                    "            const m = sr.exec(rawString);",
                    "            if (!m) break;",
                    "            out += rawString.slice(outCursor, m.index) + evalMatch(m);",
                    "            outCursor = sr.lastIndex;",
                    "            if (m[0].length === 0) {",
                    "                outCursor = m.index;",
                    "                const step = (sr.unicode && (rawString.codePointAt(m.index) || 0) > 0xFFFF) ? 2 : 1;",
                    "                sr.lastIndex = m.index + step;",
                    "            }",
                    "        }",
                    "        sr.lastIndex = 0;",
                    "        return outCursor < rawString.length ? (out + rawString.slice(outCursor)) : out;",
                    "    }",
                    "    findRegex.lastIndex = 0;",
                    "    if (_stPlan.staticOnly) return rawString.replace(findRegex, _stPlan.base);",
                    "    const _stParts = _stPlan.parts;",
                    "    const _stPartsLen = _stParts.length;",
                    "    return rawString.replace(findRegex, function () {",
                    "        let outStr = '';",
                    "        for (let _pi = 0; _pi < _stPartsLen; _pi++) {",
                    "            const _p = _stParts[_pi];",
                    "            if (_p.t === 0) {",
                    "                outStr += _p.v;",
                    "            } else {",
                    "                let val;",
                    "                if (_p.t === 1) {",
                    "                    val = arguments[_p.v];",
                    "                } else {",
                    "                    const groups = arguments[arguments.length - 1];",
                    "                    val = groups && typeof groups === 'object' ? groups[_p.v] : undefined;",
                    "                }",
                    "                if (!val) continue;",
                    "                outStr += _stHasTrim ? filterString(val, trimStrings, { characterOverride }) : val;",
                    "            }",
                    "        }",
                    "        return (_stPlan.hasMacro || outStr.includes('{{')) ? substituteParams(outStr) : outStr;",
                    "    });",
                    "}",
                ].join('\n');
                if (out.includes(planHelpersAnchor) && !out.includes('_ST_REGEX_ACCEL_CACHE')) {
                    out = out.replace(planHelpersAnchor, () => accelHelpers + '\n' + planHelpersAnchor);
                    didChange = true;
                } else if (out.includes('function _stExtractRequiredLiteral(branch, flags) {') && !out.includes('_stRegexEscFixV1221')) {
                    const extStart = out.indexOf('function _stExtractRequiredLiteral(branch, flags) {');
                    const extEnd = out.indexOf('function _stCountCaptureGroups(branch) {', extStart);
                    const newStart = accelHelpers.indexOf('function _stExtractRequiredLiteral(branch, flags) {');
                    const newEnd = accelHelpers.indexOf('function _stCountCaptureGroups(branch) {', newStart);
                    if (extStart !== -1 && extEnd !== -1 && newStart !== -1 && newEnd !== -1) {
                        out = out.slice(0, extStart) + accelHelpers.slice(newStart, newEnd) + out.slice(extEnd);
                        didChange = true;
                    }
                    const oldFlagsLine = "    const flags = findRegex.flags;\n    const isIgnoreCase = flags.includes('i');";
                    const newFlagsLine = "    const flags = findRegex.flags;\n    if (flags.includes('v')) { _ST_REGEX_ACCEL_CACHE.set(key, null); return null; }\n    const isIgnoreCase = flags.includes('i');";
                    if (out.includes(oldFlagsLine)) {
                        out = out.replace(oldFlagsLine, () => newFlagsLine);
                        didChange = true;
                    }
                }

                const oldGetRegexStr = [
                    "    const getRegexString = () => {",
                    "        switch (Number(regexScript.substituteRegex)) {",
                    "            case substitute_find_regex.NONE:",
                    "                return regexScript.findRegex;",
                    "            case substitute_find_regex.RAW:",
                    "                return substituteParamsExtended(regexScript.findRegex);",
                    "            case substitute_find_regex.ESCAPED:",
                    "                return substituteParamsExtended(regexScript.findRegex, {}, sanitizeRegexMacro);",
                    "            default:",
                    "                console.warn(`runRegexScript: Unknown substituteRegex value ${regexScript.substituteRegex}. Using raw regex.`);",
                    "                return regexScript.findRegex;",
                    "        }",
                    "    };",
                ].join('\n');
                const newGetRegexStr = [
                    "    const getRegexString = () => {",
                    "        const rawPat = regexScript.findRegex;",
                    "        switch (Number(regexScript.substituteRegex)) {",
                    "            case substitute_find_regex.NONE:",
                    "                return rawPat;",
                    "            case substitute_find_regex.RAW:",
                    "                return rawPat.includes('{{') ? substituteParamsExtended(rawPat) : rawPat;",
                    "            case substitute_find_regex.ESCAPED:",
                    "                return rawPat.includes('{{') ? substituteParamsExtended(rawPat, {}, sanitizeRegexMacro) : rawPat;",
                    "            default:",
                    "                console.warn(`runRegexScript: Unknown substituteRegex value ${regexScript.substituteRegex}. Using raw regex.`);",
                    "                return rawPat;",
                    "        }",
                    "    };",
                ].join('\n');
                if (out.includes(oldGetRegexStr)) {
                    out = out.replace(oldGetRegexStr, () => newGetRegexStr);
                    didChange = true;
                }

                const oldV49RegReplace = [
                    "    // [ST-LagFix v4.9.0] _stFastRegexReplace: hoist {{match}} prep & trimStrings check; native C++ replace when static",
                    "    const _stHasTrim = Array.isArray(regexScript.trimStrings) && regexScript.trimStrings.length > 0;",
                    "    const _stBaseRepl = String(regexScript.replaceString ?? '').replace(/{{match}}/gi, '$0');",
                    "    if (!_stBaseRepl.includes('$') && !_stBaseRepl.includes('{{')) {",
                    "        return rawString.replace(findRegex, _stBaseRepl);",
                    "    }",
                    "    const _stHasReplMacro = _stBaseRepl.includes('{{');",
                    "    newString = rawString.replace(findRegex, function (match) {",
                    "        const args = [...arguments];",
                    "        const replaceWithGroups = _stBaseRepl.replaceAll(/\\$(\\d+)|\\$<([^>]+)>/g, (_, num, groupName) => {",
                    "            if (num) {",
                    "                match = args[Number(num)];",
                    "            } else if (groupName) {",
                    "                const groups = args[args.length - 1];",
                    "                match = groups && typeof groups === 'object' && groups[groupName];",
                    "            }",
                    "            if (!match) {",
                    "                return '';",
                    "            }",
                    "            return _stHasTrim ? filterString(match, regexScript.trimStrings, { characterOverride }) : match;",
                    "        });",
                    "        return (_stHasReplMacro || replaceWithGroups.includes('{{')) ? substituteParams(replaceWithGroups) : replaceWithGroups;",
                    "    });",
                ].join('\n');
                const oldStockRegReplace = [
                    "    // Run replacement. Currently does not support the Overlay strategy",
                    "    newString = rawString.replace(findRegex, function (match) {",
                    "        const args = [...arguments];",
                    "        const replaceString = regexScript.replaceString.replace(/{{match}}/gi, '$0');",
                    "        const replaceWithGroups = replaceString.replaceAll(/\\$(\\d+)|\\$<([^>]+)>/g, (_, num, groupName) => {",
                    "            if (num) {",
                    "                // Handle numbered capture groups ($1, $2, etc.)",
                    "                match = args[Number(num)];",
                    "            } else if (groupName) {",
                    "                // Handle named capture groups ($<name>)",
                    "                const groups = args[args.length - 1];",
                    "                match = groups && typeof groups === 'object' && groups[groupName];",
                    "            }",
                    "",
                    "            // No match found - return the empty string",
                    "            if (!match) {",
                    "                return '';",
                    "            }",
                    "",
                    "            // Remove trim strings from the match",
                    "            const filteredMatch = filterString(match, regexScript.trimStrings, { characterOverride });",
                    "",
                    "            return filteredMatch;",
                    "        });",
                    "",
                    "        // Substitute at the end",
                    "        return substituteParams(replaceWithGroups);",
                    "    });",
                ].join('\n');
                const oldV6RegReplace = [
                    "    // [ST-LagFix v6.0.0] _stFastRegexV6: compiled replace plan + zero-alloc callback",
                    "    const _stPlan = _stGetReplPlan(String(regexScript.replaceString ?? ''));",
                    "    if (_stPlan.staticOnly) {",
                    "        return rawString.replace(findRegex, _stPlan.base);",
                    "    }",
                    "    const _stHasTrim = Array.isArray(regexScript.trimStrings) && regexScript.trimStrings.length > 0;",
                    "    const _stParts = _stPlan.parts;",
                    "    const _stPartsLen = _stParts.length;",
                    "    newString = rawString.replace(findRegex, function () {",
                    "        let outStr = '';",
                    "        for (let _pi = 0; _pi < _stPartsLen; _pi++) {",
                    "            const _p = _stParts[_pi];",
                    "            if (_p.t === 0) {",
                    "                outStr += _p.v;",
                    "            } else {",
                    "                let val;",
                    "                if (_p.t === 1) {",
                    "                    val = arguments[_p.v];",
                    "                } else {",
                    "                    const groups = arguments[arguments.length - 1];",
                    "                    val = groups && typeof groups === 'object' ? groups[_p.v] : undefined;",
                    "                }",
                    "                if (!val) continue;",
                    "                outStr += _stHasTrim ? filterString(val, regexScript.trimStrings, { characterOverride }) : val;",
                    "            }",
                    "        }",
                    "        return (_stPlan.hasMacro || outStr.includes('{{')) ? substituteParams(outStr) : outStr;",
                    "    });",
                ].join('\n');
                const newV114RegReplace = [
                    "    // [ST-LagFix v11.4.0] _stFastRegexV6 _stFastRegexV114: compiled replace plan + literal prefilter + O(N^2) tail-guard",
                    "    const _stPlan = _stGetReplPlan(String(regexScript.replaceString ?? ''));",
                    "    const _stHasTrim = Array.isArray(regexScript.trimStrings) && regexScript.trimStrings.length > 0;",
                    "    newString = _stRunFastReplace(rawString, findRegex, _stPlan, _stHasTrim, regexScript.trimStrings, characterOverride);",
                ].join('\n');
                if (out.includes(oldV6RegReplace)) {
                    out = out.replace(oldV6RegReplace, () => newV114RegReplace);
                    didChange = true;
                } else if (out.includes(oldV49RegReplace)) {
                    out = out.replace(oldV49RegReplace, () => newV114RegReplace);
                    didChange = true;
                } else if (out.includes(oldStockRegReplace)) {
                    out = out.replace(oldStockRegReplace, () => newV114RegReplace);
                    didChange = true;
                }

                if (didChange) return { status: 'applied', content: out };
                if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions/regex/engine.js', src)) return { status: 'already_applied' };
                return { status: 'incompatible' };
            });
            if (rReg.changed) appliedParts.push('Tăng tốc Regex Engine chống treo O(N²) + Compiled Plan (regex/engine.js)');
            if (rReg.status === 'failed') failedParts.push(rReg.reason);
            if (rReg.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/extensions/regex/engine.js', needle: 'rawString.replace(findRegex' });
        }
}

export async function patchRegexUi(ctx, appliedParts, failedParts) {
    const { stPath, backup, incompatibleFiles } = ctx;
        // M. public/scripts/extensions/regex/index.js — True DOM Windowing + Lazy Drawer Render + Event Delegation + Sortable Drag Materialization (_stRegexVirtV7 + _stRegexShadowFixV107 + _stRegexSectionVisFixV1121 + _stRegexDrawerVisFixV113 + _stRegexSmoothVirtV1146)
        const REGEX_SYNC_WINDOW_FN = `function _stSyncWindowRange(el, list, start, end, fullMode, metrics = null) {
    const totalH = metrics ? metrics.totalH : Math.round(list.length * _stRegexRowH);
    const gap = metrics ? metrics.gap : 0;
    const sIdx = fullMode ? 0 : start;
    const eIdx = fullMode ? list.length : end;
    const wantCount = Math.max(0, eIdx - sIdx);
    const topH = (!fullMode && sIdx > 0) ? Math.max(0, Math.round(metrics ? (metrics.offsets[sIdx] - gap) : (sIdx * _stRegexRowH))) : 0;
    const botH = (!fullMode && eIdx < list.length) ? Math.max(0, Math.round(metrics ? (totalH - metrics.offsets[eIdx]) : ((list.length - eIdx) * _stRegexRowH))) : 0;
    const key = fullMode ? \`F:\${list.length}\` : \`\${start}:\${end}:\${list.length}:\${totalH}:\${topH}:\${botH}\`;
    if (el.dataset.stRvKey === key) return;
    el.dataset.stRvKey = key;
    if (list.length === 0) {
        if (el.style.minHeight) el.style.minHeight = '';
        if (el.childElementCount) el.replaceChildren();
        return;
    }
    if (fullMode) {
        if (el.style.minHeight) el.style.minHeight = '';
    } else {
        const minH = \`\${totalH}px\`;
        if (el.style.minHeight !== minH) el.style.minHeight = minH;
    }
    if (!fullMode && wantCount === 0) {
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
        const hPx = \`\${topH}px\`;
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
        const fresh = _stBuildRegexRow(list[sIdx + slotRows.length]);
        el.insertBefore(fresh, spBot || null);
        slotRows.push(fresh);
    }

    if (botH > 0) {
        if (!spBot) {
            spBot = document.createElement('div');
            spBot.className = 'st-rv-spacer-bot';
            el.appendChild(spBot);
        }
        const hPx = \`\${botH}px\`;
        if (spBot.style.height !== hPx) spBot.style.height = hPx;
    } else if (spBot) {
        spBot.remove();
        spBot = null;
    }

    for (let i = 0; i < wantCount; i++) {
        _stPatchRegexRowInPlace(slotRows[i], list[sIdx + i]);
    }
}`;

        const REGEX_LAYOUT_LOCK_FN = `function _stEnsureRegexLayoutLockCss() {
    /* _stRegexLayoutLockV1148 */
    if (typeof document === 'undefined' || !document.head || document.getElementById('st-regex-layout-lock-css')) return;
    const st = document.createElement('style');
    st.id = 'st-regex-layout-lock-css';
    st.textContent = '#extensions_settings,#extensions_settings2,#regex_container,#regex_container .inline-drawer,#regex_container .inline-drawer-content,#regex_container .regex-script-container,#regex_container .regex-script-label{min-width:0;max-width:100%;box-sizing:border-box;}#regex_container .regex-script-label .regex_script_name{min-width:0;overflow:hidden;overflow-wrap:anywhere;}';
    document.head.appendChild(st);
}`;

        const REGEX_RENDER_WINDOWS_FN = `function _stRenderRegexWindows(forceMeasure = false) {
    /* _stRegexSectionVisFixV1121 */
    /* _stRegexSmoothVirtV1146 */
    /* _stRegexLayoutLockV1148 */
    if (typeof _stEnsureRegexLayoutLockCss === 'function') _stEnsureRegexLayoutLockCss();
    if (!_stRegexTplEl) return;
    if (!_stDragMaterializedSel && !_stIsRegexDrawerVisible()) {
        _stRegexPendingRender = true;
        for (let i = 0; i < _stRegexSectionDefs.length; i++) {
            const el = document.querySelector(_stRegexSectionDefs[i].sel);
            if (el) {
                delete el.dataset.stRvKey;
                el._stRvStart = undefined;
                el._stRvEnd = undefined;
                el._stLastTotalH = undefined;
                el._stLastListLen = undefined;
                el._stLastOffsets = undefined;
                if (el.childElementCount) el.replaceChildren();
            }
        }
        return;
    }
    _stRegexPendingRender = false;
    const scrollRoot = document.getElementById('rm_extensions_block') || document.getElementById('regex_container');
    let curScrollTop = scrollRoot ? scrollRoot.scrollTop : 0;
    const canStyle = typeof window !== 'undefined' && typeof window.getComputedStyle === 'function';
    const hMap = (_stRenderRegexWindows._hMap ||= new Map());
    const curVpW = typeof window !== 'undefined' ? (window.innerWidth || 0) : 0;
    if (_stRenderRegexWindows._lastVpW !== undefined && curVpW > 0 && _stRenderRegexWindows._lastVpW !== curVpW) {
        hMap.clear();
        _stRenderRegexWindows._avgRowH = undefined;
        _stRenderRegexWindows._rowMarginY = undefined;
    }
    if (curVpW > 0) _stRenderRegexWindows._lastVpW = curVpW;
    if (hMap.size > 600) hMap.clear();

    const secEls = new Array(_stRegexSectionDefs.length);
    const secLists = new Array(_stRegexSectionDefs.length);
    const secGaps = new Array(_stRegexSectionDefs.length).fill(0);

    const measureRowOuterH = (row) => {
        if (!row) return 0;
        const boxH = typeof row.getBoundingClientRect === 'function' ? row.getBoundingClientRect().height : (row.offsetHeight || 0);
        if (boxH < 20 || boxH > 240) return 0;
        if (_stRenderRegexWindows._rowMarginY === undefined) {
            if (canStyle && typeof row.nodeType === 'number') {
                try {
                    const rcs = window.getComputedStyle(row);
                    const mt = parseFloat(rcs.marginTop || '0') || 0;
                    const mb = parseFloat(rcs.marginBottom || '0') || 0;
                    _stRenderRegexWindows._rowMarginY = mt + mb;
                } catch {
                    _stRenderRegexWindows._rowMarginY = 2;
                }
            } else {
                _stRenderRegexWindows._rowMarginY = 0;
            }
        }
        return boxH + (_stRenderRegexWindows._rowMarginY || 0);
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

    for (let i = 0; i < _stRegexSectionDefs.length; i++) {
        const { sel, type } = _stRegexSectionDefs[i];
        const el = document.querySelector(sel);
        const list = _stRegexLists[type] || [];
        secEls[i] = el;
        secLists[i] = list;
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

    if (!_stRegexRowHMeasured) {
        const sample = document.querySelector('#regex_container .regex-script-label');
        const sh = measureRowOuterH(sample);
        if (sh >= 24 && sh <= 160) {
            _stRegexRowH = Math.round(sh);
            _stRegexRowHMeasured = true;
        }
    }

    let avgRowH = _stRegexRowH;
    if (hMap.size > 0) {
        let sum = 0;
        for (const v of hMap.values()) sum += v;
        avgRowH = Math.max(24, Math.min(160, sum / hMap.size));
        _stRenderRegexWindows._avgRowH = avgRowH;
    }

    const secMetrics = new Array(_stRegexSectionDefs.length);
    for (let i = 0; i < _stRegexSectionDefs.length; i++) {
        const el = secEls[i];
        const list = secLists[i];
        const gap = secGaps[i];
        const offsets = new Array(list.length + 1);
        offsets[0] = 0;
        for (let k = 0; k < list.length; k++) {
            const id = list[k]?.id;
            const rowH = (id && hMap.get(id)) || avgRowH;
            offsets[k + 1] = offsets[k] + rowH + gap;
        }
        const totalH = list.length > 0 ? Math.max(0, Math.round(offsets[list.length] - gap)) : 0;
        secMetrics[i] = { offsets, totalH, gap };
    }

    // Compensate scrollTop for refined row height estimates above the viewport before updating minHeight/windows
    if (!forceMeasure && scrollRoot) {
        let scrollDelta = 0;
        for (let i = 0; i < _stRegexSectionDefs.length; i++) {
            const el = secEls[i];
            const list = secLists[i];
            const { offsets, totalH } = secMetrics[i];
            if (!el || el._stLastListLen !== list.length || !el._stLastOffsets || typeof el._stLastTotalH !== 'number') continue;
            const prevTop = _stCachedTopInRoot.get(_stRegexSectionDefs[i].sel);
            if (typeof prevTop !== 'number') continue;
            const prevTotalH = el._stLastTotalH;
            const prevBot = prevTop + prevTotalH;
            if (prevBot <= curScrollTop + 2) {
                scrollDelta += (totalH - prevTotalH);
            } else if (prevTop < curScrollTop && curScrollTop < prevBot && el._stLastOffsets.length === offsets.length) {
                const relY = curScrollTop - prevTop;
                const po = el._stLastOffsets;
                let aIdx = 0;
                while (aIdx < list.length && po[aIdx + 1] <= relY) aIdx++;
                if (aIdx > 0 && aIdx <= list.length) {
                    scrollDelta += (offsets[aIdx] - po[aIdx]);
                }
            }
        }
        if (Math.abs(scrollDelta) >= 1) {
            curScrollTop = Math.max(0, curScrollTop + scrollDelta);
            scrollRoot.scrollTop = curScrollTop;
        }
    }

    for (let i = 0; i < _stRegexSectionDefs.length; i++) {
        const el = secEls[i];
        const list = secLists[i];
        const { sel } = _stRegexSectionDefs[i];
        const { offsets, totalH } = secMetrics[i];
        if (!el) continue;
        el._stLastTotalH = totalH;
        el._stLastListLen = list.length;
        el._stLastOffsets = offsets;
        if (_stDragMaterializedSel !== sel) {
            const targetMinH = list.length > 0 ? totalH + 'px' : '';
            if (el.style.minHeight !== targetMinH) el.style.minHeight = targetMinH;
        }
    }

    let vpValid = false;
    if (scrollRoot) {
        const vpRect = scrollRoot.getBoundingClientRect();
        vpValid = Boolean(vpRect && vpRect.height > 80);
        if (vpValid) _stCachedVpH = vpRect.height;
        for (let i = 0; i < _stRegexSectionDefs.length; i++) {
            const el = secEls[i];
            if (el && vpValid) {
                const r = el.getBoundingClientRect();
                _stCachedTopInRoot.set(_stRegexSectionDefs[i].sel, curScrollTop + (r.top - vpRect.top));
            }
        }
    }

    const TOTAL_BUDGET = 28;
    const visTop = curScrollTop;
    const visBot = curScrollTop + _stCachedVpH;
    const mountOverscan = Math.max(200, Math.round(_stCachedVpH * 0.35));
    const unmountOverscan = mountOverscan + 90;
    const visibleSections = [];

    for (let i = 0; i < _stRegexSectionDefs.length; i++) {
        const { sel } = _stRegexSectionDefs[i];
        const el = secEls[i];
        const list = secLists[i];
        const metrics = secMetrics[i];
        if (!el) continue;
        if (forceMeasure) {
            delete el.dataset.stRvKey;
            el._stRvStart = undefined;
            el._stRvEnd = undefined;
        }
        if (_stDragMaterializedSel === sel) {
            el._stRvStart = 0;
            el._stRvEnd = list.length;
            _stSyncWindowRange(el, list, 0, list.length, true, metrics);
            continue;
        }
        if (list.length === 0) {
            el._stRvStart = 0;
            el._stRvEnd = 0;
            _stSyncWindowRange(el, list, 0, 0, false, metrics);
            continue;
        }
        const topInRoot = _stCachedTopInRoot.get(sel);
        if (typeof topInRoot === 'number' && vpValid) {
            const { offsets, totalH } = metrics;
            const secTop = topInRoot;
            const secBot = topInRoot + totalH;
            const prevCount = (typeof el._stRvStart === 'number' && typeof el._stRvEnd === 'number')
                ? (el._stRvEnd - el._stRvStart) : 0;
            const ov = (!forceMeasure && prevCount > 0) ? unmountOverscan : mountOverscan;
            if (!(_stRenderRegexWindows._calibrating && prevCount > 0) && (secBot < visTop - ov || secTop > visBot + ov)) {
                el._stRvStart = 0;
                el._stRvEnd = 0;
                _stSyncWindowRange(el, list, 0, 0, false, metrics);
                continue;
            }
            const relTop = Math.max(0, visTop - secTop);
            const relBot = Math.max(relTop, visBot - secTop);
            let visStart = 0;
            while (visStart < list.length && offsets[visStart + 1] <= relTop) visStart++;
            let visEnd = visStart;
            while (visEnd < list.length && offsets[visEnd] < relBot) visEnd++;
            if (visEnd === visStart && visStart < list.length && relBot > 0 && relTop < totalH) {
                visEnd = visStart + 1;
            }
            const visCount = Math.max(0, visEnd - visStart);
            visibleSections.push({ el, list, metrics, visStart, visEnd, visCount, alloc: 0 });
        } else {
            const fallbackCount = Math.min(list.length, 10);
            visibleSections.push({ el, list, metrics, visStart: 0, visEnd: fallbackCount, visCount: fallbackCount, alloc: 0 });
        }
    }

    if (visibleSections.length === 1) {
        visibleSections[0].alloc = Math.min(visibleSections[0].list.length, TOTAL_BUDGET);
    } else if (visibleSections.length > 1) {
        const baseCap = Math.max(2, Math.floor(TOTAL_BUDGET / visibleSections.length));
        let used = 0;
        for (let i = 0; i < visibleSections.length; i++) {
            const s = visibleSections[i];
            s.alloc = Math.min(s.list.length, Math.max(Math.min(s.list.length, 2), Math.min(s.visCount + 2, baseCap)));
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
            let grew = false;
            for (let i = 0; i < visibleSections.length && rem > 0; i++) {
                const s = visibleSections[i];
                const cap = safety === 0 ? Math.min(s.list.length, Math.max(2, s.visCount)) : s.list.length;
                if (s.alloc < cap) {
                    s.alloc++;
                    rem--;
                    grew = true;
                }
            }
            if (!grew) safety++;
        }
    }

    let newlyMeasured = 0;
    for (let i = 0; i < visibleSections.length; i++) {
        const s = visibleSections[i];
        const prevCount = (typeof s.el._stRvStart === 'number' && typeof s.el._stRvEnd === 'number')
            ? (s.el._stRvEnd - s.el._stRvStart) : 0;
        if (
            !forceMeasure &&
            prevCount > 0 &&
            prevCount <= s.alloc &&
            (s.el._stRvStart === 0 || s.visStart >= s.el._stRvStart + 1) &&
            (s.el._stRvEnd === s.list.length || s.visEnd <= s.el._stRvEnd - 1)
        ) {
            _stSyncWindowRange(s.el, s.list, s.el._stRvStart, s.el._stRvEnd, false, s.metrics);
            continue;
        }
        const maxForThis = Math.min(s.list.length, s.alloc);
        const pad = Math.max(1, Math.floor(Math.max(0, maxForThis - s.visCount) / 2));
        let start = Math.max(0, s.visStart - pad);
        let end = Math.min(s.list.length, start + maxForThis);
        if (end === s.list.length) start = Math.max(0, end - maxForThis);
        s.el._stRvStart = start;
        s.el._stRvEnd = end;
        _stSyncWindowRange(s.el, s.list, start, end, false, s.metrics);
        const secNew = recordSectionRows(s.el);
        newlyMeasured += secNew;
        if (!forceMeasure && secNew > 0 && hMap.size > 0) {
            let sum = 0;
            for (const v of hMap.values()) sum += v;
            const nextAvg = Math.max(24, Math.min(160, sum / hMap.size));
            const gap = s.metrics.gap;
            const nextOffsets = new Array(s.list.length + 1);
            nextOffsets[0] = 0;
            for (let k = 0; k < s.list.length; k++) {
                const id = s.list[k]?.id;
                const rowH = (id && hMap.get(id)) || nextAvg;
                nextOffsets[k + 1] = nextOffsets[k] + rowH + gap;
            }
            const nextTotalH = s.list.length > 0 ? Math.max(0, Math.round(nextOffsets[s.list.length] - gap)) : 0;
            const nextMetrics = { offsets: nextOffsets, totalH: nextTotalH, gap };
            s.el._stLastTotalH = nextTotalH;
            s.el._stLastOffsets = nextOffsets;
            _stSyncWindowRange(s.el, s.list, start, end, false, nextMetrics);
        }
    }

    if (forceMeasure && newlyMeasured > 0 && !_stRenderRegexWindows._calibrating) {
        _stRenderRegexWindows._calibrating = true;
        try {
            _stRenderRegexWindows(true);
        } finally {
            _stRenderRegexWindows._calibrating = false;
        }
    }
}`;

        const REGEX_VIS_FN = `function _stIsRegexDrawerVisible() {
    /* _stRegexDrawerVisFixV113 */
    const drawerEl = document.getElementById('rm_extensions_block');
    if (drawerEl && !drawerEl.classList.contains('openDrawer')) return false;
    const box = document.getElementById('regex_container');
    if (!box) return false;
    const inner = box.querySelector(':scope > .inline-drawer > .inline-drawer-content, .inline-drawer-content');
    if (inner) {
        if (inner.style.display === 'none') return false;
        try {
            if (window.getComputedStyle(inner).display === 'none') return false;
        } catch {}
        return true;
    }
    return Boolean(box.offsetParent !== null);
}`;

        const regUiPath = path.join(stPath, 'public/scripts/extensions/regex/index.js');
        if (fs.existsSync(regUiPath)) {
            const rRegUi = await patchJsFile(backup, regUiPath, (src) => {
                if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions/regex/index.js', src)) {
                    return { status: 'already_applied' };
                }
                if (src.includes('_stRegexVirtV7')) {
                    let out = src;
                    let changed = false;
                    if (!out.includes('_stRegexShadowFixV107')) {
                        const legacyClickRx = /container\.addEventListener\('click',\s*async\s*\(e\)\s*=>\s*\{\r?\n(\s*)const\s+t\s*=\s*e\.target\s+instanceof\s+Element\s*\?\s*e\.target\s*:\s*null;\r?\n\s*if\s*\(!t\)\s*return;\r?\n\s*const\s+btn\s*=\s*t\.closest\(/;
                        const alreadyRenamedRx = /container\.addEventListener\('click',\s*async\s*\(e\)\s*=>\s*\{\r?\n(\s*)const\s+targetEl\s*=\s*e\.target\s+instanceof\s+Element\s*\?\s*e\.target\s*:\s*null;\r?\n\s*if\s*\(!targetEl\)\s*return;\r?\n\s*const\s+btn\s*=\s*targetEl\.closest\(/;
                        if (legacyClickRx.test(out)) {
                            out = out.replace(
                                legacyClickRx,
                                (_m, indent) => `container.addEventListener('click', async (e) => {\n${indent}const targetEl = e.target && e.target.nodeType === 1 ? e.target : null; /* _stRegexShadowFixV107 */\n${indent}if (!targetEl) return;\n${indent}const btn = targetEl.closest(`,
                            );
                            changed = true;
                        } else if (alreadyRenamedRx.test(out)) {
                            out = out.replace(
                                alreadyRenamedRx,
                                (_m, indent) => `container.addEventListener('click', async (e) => {\n${indent}const targetEl = e.target && e.target.nodeType === 1 ? e.target : null; /* _stRegexShadowFixV107 */\n${indent}if (!targetEl) return;\n${indent}const btn = targetEl.closest(`,
                            );
                            changed = true;
                        } else {
                            return { status: 'incompatible' };
                        }
                    }
                    if (!out.includes('_stRegexSectionVisFixV1121') || !out.includes('_stRegexSmoothVirtV1146') || !out.includes('_stRegexLayoutLockV1148')) {
                        const syncStart = out.indexOf('function _stSyncWindowRange(');
                        if (syncStart >= 0) {
                            const matStart = out.indexOf('function _stMaterializeForDragInPlace(', syncStart);
                            if (matStart <= syncStart) return { status: 'incompatible' };
                            const trailingWs = out.slice(syncStart, matStart).match(/\r?\n\s*$/)?.[0] || '\n\n';
                            out = out.slice(0, syncStart) + REGEX_SYNC_WINDOW_FN + trailingWs + out.slice(matStart);
                            changed = true;
                        }
                        if (!out.includes('function _stEnsureRegexLayoutLockCss(')) {
                            const fnStartPre = out.indexOf('function _stRenderRegexWindows(');
                            if (fnStartPre >= 0) {
                                out = out.slice(0, fnStartPre) + REGEX_LAYOUT_LOCK_FN + '\n\n' + out.slice(fnStartPre);
                                changed = true;
                            }
                        }
                        const fnStart = out.indexOf('function _stRenderRegexWindows(forceMeasure = false) {');
                        if (fnStart >= 0) {
                            const tail = out.slice(fnStart);
                            const nextMatch = /(?:\r?\n[ \t]*)+function _stBindRegexDelegationOnce\(\)\s*\{/.exec(tail);
                            if (!nextMatch) return { status: 'incompatible' };
                            const fnEnd = fnStart + nextMatch.index;
                            out = out.slice(0, fnStart) + REGEX_RENDER_WINDOWS_FN + out.slice(fnEnd);
                            changed = true;
                        }
                        if (!out.includes('setTimeout(syncIfOpen, 260)')) {
                            const drawerClickRe = /drawerEl\.addEventListener\('click',\s*\(ev\)\s*=>\s*\{\r?\n\s*if\s*\(ev\.target\s*&&\s*[\s\S]*?\.closest\('\.inline-drawer-toggle'\)\)\s*\{\r?\n\s*setTimeout\(\(\)\s*=>\s*\{\r?\n\s*if\s*\(_stIsRegexDrawerVisible\(\)\)\s*_stRenderRegexWindows\(true\);\r?\n\s*\},\s*0\);\r?\n\s*\}\r?\n\s*\},\s*\{\s*passive:\s*true\s*\}\);/;
                            if (drawerClickRe.test(out)) {
                                out = out.replace(drawerClickRe, () => [
                                    "drawerEl.addEventListener('click', (ev) => {",
                                    "            if (ev.target && ev.target.nodeType === 1 && ev.target.closest('.inline-drawer-toggle')) {",
                                    '                const syncIfOpen = () => {',
                                    '                    if (_stIsRegexDrawerVisible()) _stRenderRegexWindows(true);',
                                    '                };',
                                    '                setTimeout(syncIfOpen, 0);',
                                    '                setTimeout(syncIfOpen, 260);',
                                    '            }',
                                    '        }, { passive: true });',
                                    "        if (typeof ResizeObserver === 'function') {",
                                    '            const roTargets = [',
                                    "                document.getElementById('extensions_settings'),",
                                    "                document.getElementById('extensions_settings2'),",
                                    "                drawerEl.querySelector('.extensions_block'),",
                                    '            ].filter(Boolean);',
                                    '            if (roTargets.length) {',
                                    '                const ro = new ResizeObserver(() => scheduleWindow());',
                                    '                for (let i = 0; i < roTargets.length; i++) ro.observe(roTargets[i]);',
                                    '            }',
                                    '        }',
                                ].join('\n'));
                                changed = true;
                            }
                        }
                        if (!out.includes('typeof _stEnsureRegexLayoutLockCss') && out.includes('_stRegexHooksBound = true;')) {
                            out = out.replace(
                                '_stRegexHooksBound = true;',
                                () => "_stRegexHooksBound = true;\n    if (typeof _stEnsureRegexLayoutLockCss === 'function') _stEnsureRegexLayoutLockCss();",
                            );
                            changed = true;
                        }
                        const oldSectionDefsRe = /const _stRegexSectionDefs = \[\r?\n\s*\{ sel: '#saved_regex_scripts', type: SCRIPT_TYPES\.GLOBAL \},\r?\n\s*\{ sel: '#saved_scoped_scripts', type: SCRIPT_TYPES\.SCOPED \},\r?\n\s*\{ sel: '#saved_preset_scripts', type: SCRIPT_TYPES\.PRESET \},\r?\n\];/;
                        if (oldSectionDefsRe.test(out)) {
                            out = out.replace(oldSectionDefsRe, () => [
                                'const _stRegexSectionDefs = [',
                                "    { sel: '#saved_regex_scripts', type: SCRIPT_TYPES.GLOBAL },",
                                "    { sel: '#saved_preset_scripts', type: SCRIPT_TYPES.PRESET },",
                                "    { sel: '#saved_scoped_scripts', type: SCRIPT_TYPES.SCOPED },",
                                '];',
                            ].join('\n'));
                            changed = true;
                        }
                    }
                    if (!out.includes('_stRegexDrawerVisFixV113')) {
                        const oldVisRe = /function _stIsRegexDrawerVisible\(\)\s*\{[\s\S]*?\r?\n\}/;
                        if (oldVisRe.test(out)) {
                            out = out.replace(oldVisRe, () => REGEX_VIS_FN);
                            changed = true;
                        }
                        if (out.includes("if (ev.target instanceof Element && ev.target.closest('.inline-drawer-toggle'))")) {
                            out = out.replace(
                                "if (ev.target instanceof Element && ev.target.closest('.inline-drawer-toggle'))",
                                () => "if (ev.target && ev.target.nodeType === 1 && ev.target.closest('.inline-drawer-toggle'))",
                            );
                            changed = true;
                        }
                    }
                    return changed ? { status: 'applied', content: out } : { status: 'already_applied' };
                }
                const a1 = `function setMoveButtonsVisibility() {\n    const hasGlobalScripts = $('#saved_regex_scripts .regex-script-label:has(.regex_bulk_checkbox:checked)').length > 0;\n    const hasScopedScripts = $('#saved_scoped_scripts .regex-script-label:has(.regex_bulk_checkbox:checked)').length > 0;\n    const hasPresetScripts = $('#saved_preset_scripts .regex-script-label:has(.regex_bulk_checkbox:checked)').length > 0;\n    $('#bulk_regex_move_to_global').toggle(hasScopedScripts || hasPresetScripts);\n    $('#bulk_regex_move_to_scoped').toggle(hasGlobalScripts || hasPresetScripts);\n    $('#bulk_regex_move_to_preset').toggle(hasGlobalScripts || hasScopedScripts);\n}`;
                const a2Start = `async function loadRegexScripts() {\n    $('#saved_regex_scripts').empty();\n    $('#saved_scoped_scripts').empty();\n    $('#saved_preset_scripts').empty();\n    setToggleAllIcon(false);`;
                const a2End = `    $('#regex_scoped_toggle').prop('checked', isScopedScriptsAllowed(characters?.[this_chid]));\n    $('#regex_preset_toggle').prop('checked', isPresetScriptsAllowed(getCurrentPresetAPI(), getCurrentPresetName()));\n\n    setMoveButtonsVisibility();\n}`;
                const a3 = `function getSelectedScripts() {\n    const scripts = getRegexScripts();\n    const selector = '#regex_container .regex-script-label:has(.regex_bulk_checkbox:checked)';\n    const selectedIds = Array.from(document.querySelectorAll(selector))\n        .map(e => e.getAttribute('id'))\n        .filter(id => id);\n    return scripts.filter(script => selectedIds.includes(script.id));\n}`;
                const a4 = `    $('#bulk_select_all_toggle').on('click', async function () {\n        const checkboxes = $('#regex_container .regex_bulk_checkbox');\n        if (checkboxes.length === 0) {\n            return;\n        }\n\n        const allAreChecked = checkboxes.length === checkboxes.filter(':checked').length;\n        const newState = !allAreChecked; // true if we just checked all, false if we just unchecked all\n\n        checkboxes.prop('checked', newState);\n        setToggleAllIcon(newState);\n        setMoveButtonsVisibility();\n    });`;
                const a5 = `    for (const { selector, setter, getter } of sortableDatas) {\n        // @ts-ignore\n        $(selector).sortable({\n            delay: getSortableDelay(),\n            handle: '.drag-handle',\n            stop: async function () {\n                const oldScripts = getter();\n                const newScripts = [];\n                $(selector).children().each(function () {\n                    const id = $(this).attr('id');\n                    const existingScript = oldScripts.find((e) => e.id === id);\n                    if (existingScript) {\n                        newScripts.push(existingScript);\n                    }\n                });\n\n                await setter(newScripts);\n                saveSettingsDebounced();\n\n                console.debug(\`Regex scripts in \${selector} reordered\`);\n                await reloadCurrentChat();\n                await loadRegexScripts();\n            },\n        });\n    }`;
                const s2 = src.indexOf(a2Start);
                const e2 = s2 >= 0 ? src.indexOf(a2End, s2) : -1;
                if (!src.includes(a1) || s2 < 0 || e2 < 0 || !src.includes(a3) || !src.includes(a4) || !src.includes(a5)) {
                    return { status: 'incompatible' };
                }

                const newA1 = `// [ST-LagFix v7.0.0] _stRegexVirtV7: O(1) DOM windowing + delegated events + lazy closed-drawer render + Sortable drag handoff
const _stBulkSelectedIds = new Set();
const _stScriptMetaById = new Map();
const _stRegexLists = {
    [SCRIPT_TYPES.GLOBAL]: [],
    [SCRIPT_TYPES.SCOPED]: [],
    [SCRIPT_TYPES.PRESET]: [],
};
const _stRegexSectionDefs = [
    { sel: '#saved_regex_scripts', type: SCRIPT_TYPES.GLOBAL },
    { sel: '#saved_preset_scripts', type: SCRIPT_TYPES.PRESET },
    { sel: '#saved_scoped_scripts', type: SCRIPT_TYPES.SCOPED },
];
let _stRegexTplEl = null;
let _stRegexRowH = 42;
let _stRegexRowHMeasured = false;
let _stCachedVpH = 800;
const _stCachedTopInRoot = new Map();
let _stRegexPendingRender = false;
let _stDragMaterializedSel = null;
let _stRegexScrollRaf = 0;
let _stRegexHooksBound = false;
let _stExpandMenuCloser = null;

function _stTotalRegexCount() {
    return _stRegexLists[SCRIPT_TYPES.GLOBAL].length + _stRegexLists[SCRIPT_TYPES.SCOPED].length + _stRegexLists[SCRIPT_TYPES.PRESET].length;
}

function _stIsRegexDrawerVisible() {
    /* _stRegexDrawerVisFixV113 */
    const drawerEl = document.getElementById('rm_extensions_block');
    if (drawerEl && !drawerEl.classList.contains('openDrawer')) return false;
    const box = document.getElementById('regex_container');
    if (!box) return false;
    const inner = box.querySelector(':scope > .inline-drawer > .inline-drawer-content, .inline-drawer-content');
    if (inner) {
        if (inner.style.display === 'none') return false;
        try {
            if (window.getComputedStyle(inner).display === 'none') return false;
        } catch {}
        return true;
    }
    return Boolean(box.offsetParent !== null);
}

function _stGetRowRefs(el) {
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
    const disEl = /** @type {HTMLInputElement|null} */ (el.querySelector('.disable_regex'));
    const bulkEl = /** @type {HTMLInputElement|null} */ (el.querySelector('.regex_bulk_checkbox'));
    const expEl = /** @type {HTMLInputElement|null} */ (el.querySelector('input[name="regex_expand"]'));
    el._stRefs = { nameEl, nameTextNode, disEl, bulkEl, expEl };
    return el._stRefs;
}

function _stPatchRegexRowInPlace(el, script) {
    const id = script.id;
    if (el.id !== id) el.id = id;
    const refs = _stGetRowRefs(el);
    const name = script.scriptName || '';
    if (refs.nameTextNode && refs.nameTextNode.nodeValue !== name) {
        refs.nameTextNode.nodeValue = name;
    }
    if (refs.nameEl && refs.nameEl.getAttribute('title') !== name) {
        refs.nameEl.setAttribute('title', name);
    }
    const dis = !!(script.disabled ?? false);
    if (refs.disEl && refs.disEl.checked !== dis) refs.disEl.checked = dis;
    const sel = _stBulkSelectedIds.has(id);
    if (refs.bulkEl && refs.bulkEl.checked !== sel) refs.bulkEl.checked = sel;
    if (refs.expEl && refs.expEl.checked) refs.expEl.checked = false;
    return el;
}

function _stBuildRegexRow(script) {
    const el = /** @type {HTMLElement} */ (_stRegexTplEl.cloneNode(true));
    return _stPatchRegexRowInPlace(el, script);
}

${REGEX_SYNC_WINDOW_FN}

function _stMaterializeForDragInPlace(listEl, list, clickedRow) {
    if (!listEl || !clickedRow || !Array.isArray(list)) return;
    if (listEl.style.minHeight) listEl.style.minHeight = '';
    const beforeTop = clickedRow.getBoundingClientRect().top;
    const clickedIdx = list.findIndex((s) => s && s.id === clickedRow.id);
    if (clickedIdx === -1) return;
    const children = Array.from(listEl.children);
    for (let i = 0; i < children.length; i++) {
        if (children[i] !== clickedRow) children[i].remove();
    }
    if (clickedIdx > 0) {
        const preFrag = document.createDocumentFragment();
        for (let i = 0; i < clickedIdx; i++) preFrag.appendChild(_stBuildRegexRow(list[i]));
        listEl.insertBefore(preFrag, clickedRow);
    }
    if (clickedIdx + 1 < list.length) {
        const postFrag = document.createDocumentFragment();
        for (let i = clickedIdx + 1; i < list.length; i++) postFrag.appendChild(_stBuildRegexRow(list[i]));
        listEl.appendChild(postFrag);
    }
    listEl.dataset.stRvKey = \`F:\${list.length}\`;
    const scrollRoot = document.getElementById('rm_extensions_block') || document.getElementById('regex_container');
    if (scrollRoot) {
        const delta = clickedRow.getBoundingClientRect().top - beforeTop;
        if (Math.abs(delta) > 0.5) scrollRoot.scrollTop += delta;
    }
}

${REGEX_LAYOUT_LOCK_FN}

${REGEX_RENDER_WINDOWS_FN}

function _stBindRegexDelegationOnce() {
    if (_stRegexHooksBound) return;
    const container = document.getElementById('regex_container');
    if (!container) return;
    _stRegexHooksBound = true;
    if (typeof _stEnsureRegexLayoutLockCss === 'function') _stEnsureRegexLayoutLockCss();

    const getMetaFromEl = (target) => {
        const row = target instanceof Element ? target.closest('.regex-script-label') : null;
        if (!row || !row.id) return null;
        const meta = _stScriptMetaById.get(row.id);
        return meta ? { row, ...meta } : null;
    };

    container.addEventListener('input', async (e) => {
        const targetEl = e.target;
        if (!(targetEl instanceof HTMLInputElement) || !targetEl.classList.contains('disable_regex')) return;
        const hit = getMetaFromEl(targetEl);
        if (!hit) return;
        hit.script.disabled = !!targetEl.checked;
        await saveRegexScript(hit.script, hit.index, hit.scriptType);
    });

    container.addEventListener('change', (e) => {
        const targetEl = e.target;
        if (!(targetEl instanceof HTMLInputElement)) return;
        if (targetEl.classList.contains('regex_bulk_checkbox')) {
            const row = targetEl.closest('.regex-script-label');
            const id = row?.id;
            if (id) {
                if (targetEl.checked) _stBulkSelectedIds.add(id);
                else _stBulkSelectedIds.delete(id);
            }
            setMoveButtonsVisibility();
            const total = _stTotalRegexCount();
            setToggleAllIcon(total > 0 && _stBulkSelectedIds.size >= total);
            return;
        }
        if (targetEl.name === 'regex_expand') {
            if (!targetEl.checked) return;
            if (_stExpandMenuCloser) {
                document.removeEventListener('click', _stExpandMenuCloser);
                _stExpandMenuCloser = null;
            }
            _stExpandMenuCloser = (ev) => {
                if (ev.target instanceof HTMLElement && ev.target.closest('.regex-script-label')) return;
                targetEl.checked = false;
                if (_stExpandMenuCloser) {
                    document.removeEventListener('click', _stExpandMenuCloser);
                    _stExpandMenuCloser = null;
                }
            };
            setTimeout(() => {
                if (_stExpandMenuCloser) document.addEventListener('click', _stExpandMenuCloser, { passive: true });
            }, 0);
        }
    });

    container.addEventListener('click', async (e) => {
        const targetEl = e.target instanceof Element ? e.target : null; /* _stRegexShadowFixV107 */
        if (!targetEl) return;
        const btn = targetEl.closest('.regex-toggle-on, .regex-toggle-off, .edit_existing_regex, .move_to_global, .move_to_scoped, .move_to_preset, .export_regex, .delete_regex');
        if (!btn) return;
        const hit = getMetaFromEl(btn);
        if (!hit) return;
        if (btn.classList.contains('regex-toggle-on')) {
            const dis = hit.row.querySelector('.disable_regex');
            if (dis instanceof HTMLInputElement) {
                dis.checked = true;
                dis.dispatchEvent(new Event('input', { bubbles: true }));
            }
        } else if (btn.classList.contains('regex-toggle-off')) {
            const dis = hit.row.querySelector('.disable_regex');
            if (dis instanceof HTMLInputElement) {
                dis.checked = false;
                dis.dispatchEvent(new Event('input', { bubbles: true }));
            }
        } else if (btn.classList.contains('edit_existing_regex')) {
            await onRegexEditorOpenClick(hit.script.id, hit.scriptType);
        } else if (btn.classList.contains('move_to_global')) {
            const confirm = await callGenericPopup(t\`Are you sure you want to move this regex script to global?\`, POPUP_TYPE.CONFIRM);
            if (!confirm) return;
            await moveRegexScript(hit.script, SCRIPT_TYPES.GLOBAL, hit.scriptType);
        } else if (btn.classList.contains('move_to_scoped')) {
            if (this_chid === undefined) {
                toastr.error(t\`No character selected.\`);
                return;
            }
            if (selected_group) {
                toastr.error(t\`Cannot edit scoped scripts in group chats.\`);
                return;
            }
            const confirm = await callGenericPopup(t\`Are you sure you want to move this regex script to scoped?\`, POPUP_TYPE.CONFIRM);
            if (!confirm) return;
            await moveRegexScript(hit.script, SCRIPT_TYPES.SCOPED, hit.scriptType);
        } else if (btn.classList.contains('move_to_preset')) {
            const confirm = await callGenericPopup(t\`Are you sure you want to move this regex script to preset?\`, POPUP_TYPE.CONFIRM);
            if (!confirm) return;
            await moveRegexScript(hit.script, SCRIPT_TYPES.PRESET, hit.scriptType);
        } else if (btn.classList.contains('export_regex')) {
            const fileName = \`regex-\${sanitizeFileName(hit.script.scriptName)}.json\`;
            const fileData = JSON.stringify(hit.script, null, 4);
            download(fileData, fileName, 'application/json');
        } else if (btn.classList.contains('delete_regex')) {
            const confirm = await callGenericPopup(t\`Are you sure you want to delete this regex script?\`, POPUP_TYPE.CONFIRM);
            if (!confirm) return;
            await deleteRegexScript(hit.script.id, hit.scriptType);
            await reloadCurrentChat();
        }
    });

    // Capture mousedown on .drag-handle to materialize siblings IN-PLACE without detaching clickedRow before jQuery UI Sortable starts
    container.addEventListener('mousedown', (e) => {
        const targetEl = e.target instanceof Element ? e.target : null;
        const handle = targetEl?.closest('.drag-handle');
        if (!handle) return;
        const clickedRow = handle.closest('.regex-script-label');
        const listEl = handle.closest('#saved_regex_scripts, #saved_scoped_scripts, #saved_preset_scripts');
        if (!clickedRow || !listEl || !listEl.id) return;
        const def = _stRegexSectionDefs.find((d) => d.sel === \`#\${listEl.id}\`);
        if (!def) return;
        _stDragMaterializedSel = def.sel;
        _stMaterializeForDragInPlace(listEl, _stRegexLists[def.type] || [], clickedRow);
        const restoreLater = () => {
            setTimeout(() => {
                if (!document.querySelector('.ui-sortable-helper') && _stDragMaterializedSel) {
                    _stDragMaterializedSel = null;
                    _stRenderRegexWindows(true);
                }
            }, 120);
        };
        window.addEventListener('mouseup', restoreLater, { once: true, passive: true });
    }, true);

    const scheduleWindow = () => {
        if (_stRegexScrollRaf || _stDragMaterializedSel) return;
        _stRegexScrollRaf = requestAnimationFrame(() => {
            _stRegexScrollRaf = 0;
            _stRenderRegexWindows(false);
        });
    };

    const drawerEl = document.getElementById('rm_extensions_block');
    if (drawerEl) {
        drawerEl.addEventListener('scroll', scheduleWindow, { passive: true });
        drawerEl.addEventListener('click', (ev) => {
            if (ev.target && ev.target.nodeType === 1 && ev.target.closest('.inline-drawer-toggle')) {
                const syncIfOpen = () => {
                    if (_stIsRegexDrawerVisible()) _stRenderRegexWindows(true);
                };
                setTimeout(syncIfOpen, 0);
                setTimeout(syncIfOpen, 260);
            }
        }, { passive: true });
        if (typeof ResizeObserver === 'function') {
            const roTargets = [
                document.getElementById('extensions_settings'),
                document.getElementById('extensions_settings2'),
                drawerEl.querySelector('.extensions_block'),
            ].filter(Boolean);
            if (roTargets.length) {
                const ro = new ResizeObserver(() => scheduleWindow());
                for (let i = 0; i < roTargets.length; i++) ro.observe(roTargets[i]);
            }
        }
        if (typeof MutationObserver === 'function') {
            new MutationObserver(() => {
                if (drawerEl.classList.contains('openDrawer') && _stRegexPendingRender) {
                    _stRenderRegexWindows(true);
                }
            }).observe(drawerEl, { attributes: true, attributeFilter: ['class'] });
        }
    }
    document.getElementById('extensions-settings-button')?.addEventListener('click', () => {
        setTimeout(() => {
            if (_stIsRegexDrawerVisible()) _stRenderRegexWindows(true);
        }, 0);
    }, { passive: true });
}

function setMoveButtonsVisibility() {
    let hasGlobalScripts = false;
    let hasScopedScripts = false;
    let hasPresetScripts = false;
    const gs = _stRegexLists[SCRIPT_TYPES.GLOBAL];
    for (let i = 0; i < gs.length; i++) {
        if (_stBulkSelectedIds.has(gs[i].id)) { hasGlobalScripts = true; break; }
    }
    const ss = _stRegexLists[SCRIPT_TYPES.SCOPED];
    for (let i = 0; i < ss.length; i++) {
        if (_stBulkSelectedIds.has(ss[i].id)) { hasScopedScripts = true; break; }
    }
    const ps = _stRegexLists[SCRIPT_TYPES.PRESET];
    for (let i = 0; i < ps.length; i++) {
        if (_stBulkSelectedIds.has(ps[i].id)) { hasPresetScripts = true; break; }
    }
    const setDisp = (sel, show) => { const el = document.querySelector(sel); if (el) el.style.display = show ? '' : 'none'; };
    setDisp('#bulk_regex_move_to_global', hasScopedScripts || hasPresetScripts);
    setDisp('#bulk_regex_move_to_scoped', hasGlobalScripts || hasPresetScripts);
    setDisp('#bulk_regex_move_to_preset', hasGlobalScripts || hasScopedScripts);
}`;

                const newA2 = `async function loadRegexScripts() {
    _stBindRegexDelegationOnce();
    _stBulkSelectedIds.clear();
    _stScriptMetaById.clear();
    _stDragMaterializedSel = null;
    setToggleAllIcon(false);

    if (!_stRegexTplEl) {
        const renderedTpl = $(await renderExtensionTemplateAsync('regex', 'scriptTemplate'));
        _stRegexTplEl = renderedTpl[0] || null;
    }

    const indexType = (scriptType, list) => {
        const arr = Array.isArray(list) ? list : [];
        _stRegexLists[scriptType] = arr;
        for (let i = 0; i < arr.length; i++) {
            const script = arr[i];
            if (!script.id) script.id = uuidv4();
            _stScriptMetaById.set(script.id, { script, scriptType, index: i });
        }
    };
    indexType(SCRIPT_TYPES.GLOBAL, getScriptsByType(SCRIPT_TYPES.GLOBAL));
    indexType(SCRIPT_TYPES.SCOPED, getScriptsByType(SCRIPT_TYPES.SCOPED));
    indexType(SCRIPT_TYPES.PRESET, getScriptsByType(SCRIPT_TYPES.PRESET));

    _stRenderRegexWindows(true);

    $('#regex_scoped_toggle').prop('checked', isScopedScriptsAllowed(characters?.[this_chid]));
    $('#regex_preset_toggle').prop('checked', isPresetScriptsAllowed(getCurrentPresetAPI(), getCurrentPresetName()));

    setMoveButtonsVisibility();
}`;

                const newA3 = `function getSelectedScripts() {
    const scripts = getRegexScripts();
    document.querySelectorAll('#regex_container .regex-script-label:has(.regex_bulk_checkbox:checked)').forEach((el) => {
        const id = el.getAttribute('id');
        if (id) _stBulkSelectedIds.add(id);
    });
    return scripts.filter(script => _stBulkSelectedIds.has(script.id));
}`;

                const newA4 = `    $('#bulk_select_all_toggle').on('click', async function () {
        const total = _stTotalRegexCount();
        if (total === 0) {
            return;
        }
        const allAreChecked = _stBulkSelectedIds.size >= total;
        const newState = !allAreChecked;
        _stBulkSelectedIds.clear();
        if (newState) {
            for (const typeKey of [SCRIPT_TYPES.GLOBAL, SCRIPT_TYPES.SCOPED, SCRIPT_TYPES.PRESET]) {
                const list = _stRegexLists[typeKey] || [];
                for (let i = 0; i < list.length; i++) {
                    if (list[i]?.id) _stBulkSelectedIds.add(list[i].id);
                }
            }
        }
        document.querySelectorAll('#regex_container .regex_bulk_checkbox').forEach((cb) => {
            if (cb instanceof HTMLInputElement) cb.checked = newState;
        });
        setToggleAllIcon(newState);
        setMoveButtonsVisibility();
    });`;

                const newA5 = `    for (const { selector, setter, getter } of sortableDatas) {
        // @ts-ignore
        $(selector).sortable({
            delay: getSortableDelay(),
            handle: '.drag-handle',
            items: '> .regex-script-label',
            stop: async function () {
                const oldScripts = getter();
                const newScripts = [];
                $(selector).children('.regex-script-label').each(function () {
                    const id = $(this).attr('id');
                    const existingScript = oldScripts.find((e) => e.id === id);
                    if (existingScript) {
                        newScripts.push(existingScript);
                    }
                });

                _stDragMaterializedSel = null;
                await setter(newScripts);
                saveSettingsDebounced();

                console.debug(\`Regex scripts in \${selector} reordered\`);
                await reloadCurrentChat();
                await loadRegexScripts();
            },
        });
    }`;

                let out = src;
                out = out.slice(0, s2) + newA2 + out.slice(e2 + a2End.length);
                out = out
                    .replace(a1, () => newA1)
                    .replace(a3, () => newA3)
                    .replace(a4, () => newA4)
                    .replace(a5, () => newA5);
                return { status: 'applied', content: out };
            });
            if (rRegUi.changed) appliedParts.push('Cửa sổ ảo <=24 dòng & ủy quyền sự kiện Tab Regex (regex/index.js)');
            if (rRegUi.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/extensions/regex/index.js', needle: 'loadRegexScripts' });
            if (rRegUi.status === 'failed') failedParts.push(rRegUi.reason);
        }
}

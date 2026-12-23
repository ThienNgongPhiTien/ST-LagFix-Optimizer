// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { patchJsFile } from '../patch-primitives.mjs';
import { isCoreHookApplied } from '../core-patch-specs.mjs';
import { applyAnchorReplacements, findFunctionBlock, findStatementAnchor } from '../structural-patcher.mjs';

const SIDECAR_PATH = '../../st-v12-regex-virtualizer.js';

const ENGINE_SIDECAR_IMPORTS = [
    'compileRegexReplacePlan as _stCompileReplPlanV12',
    'prefilterRegexBatch as _stPrefilterRegexBatchV122',
    'extractRegexRequiredLiteral as _stExtractReqLitV12',
    'runFastRegexReplace as _stRunFastReplaceV12',
    'runRegexBatchForString as _stRunRegexBatchV12',
];

const UI_SIDECAR_IMPORTS = [
    'ensureRegexLayoutLockCss as _stEnsureRegexLayoutLockCssV12',
    'isRegexDrawerVisible as _stIsRegexDrawerVisibleV12',
    'patchRegexRowInPlace as _stPatchRegexRowInPlaceV12',
    'buildRegexRow as _stBuildRegexRowV12',
    'syncRegexWindowRange as _stSyncRegexWindowRangeV12',
    'materializeRegexSectionForDrag as _stMaterializeRegexSectionForDragV12',
    'renderRegexWindows as _stRenderRegexWindowsV12',
    'bindRegexDrawerObservers as _stBindRegexDrawerObserversV12',
];

const EXISTING_SIDECAR_IMPORT_RE = /import\s*\{([^}]*)\}\s*from\s*['"]\.\.\/\.\.\/st-v12-regex-virtualizer\.js['"]\s*;/;

/**
 * @param {string} src
 * @param {string[]} importSpecs
 * @param {string | null} [anchorImport]
 * @returns {string}
 */
function ensureRegexSidecarImports(src, importSpecs, anchorImport = null) {
    const existingMatch = EXISTING_SIDECAR_IMPORT_RE.exec(src);
    const bodyWithoutImport = existingMatch
        ? src.slice(0, existingMatch.index) + src.slice(existingMatch.index + existingMatch[0].length)
        : src;
    const specifiers = [];
    const seenAliases = new Set();
    if (existingMatch) {
        const rawSpecs = existingMatch[1].split(',');
        for (const raw of rawSpecs) {
            const spec = raw.trim();
            if (!spec) continue;
            const parts = spec.split(/\s+as\s+/);
            const alias = (parts[1] || parts[0]).trim();
            if (!seenAliases.has(alias)) {
                seenAliases.add(alias);
                specifiers.push(spec);
            }
        }
    }
    let didAdd = false;
    for (const spec of importSpecs) {
        const parts = spec.split(/\s+as\s+/);
        const alias = (parts[1] || parts[0]).trim();
        if (!bodyWithoutImport.includes(alias)) continue;
        if (new RegExp(`(?:function|const|let|var)\\s+${alias}\\b`).test(bodyWithoutImport)) continue;
        if (!seenAliases.has(alias)) {
            seenAliases.add(alias);
            specifiers.push(spec);
            didAdd = true;
        }
    }
    if (!didAdd) return src;
    const importLine = `import { ${specifiers.join(', ')} } from '${SIDECAR_PATH}';`;
    if (existingMatch) {
        return src.slice(0, existingMatch.index) + importLine + src.slice(existingMatch.index + existingMatch[0].length);
    }
    if (anchorImport && src.includes(anchorImport)) {
        return src.replace(anchorImport, () => `${anchorImport}\n${importLine}`);
    }
    return `${importLine}\n${src}`;
}

/**
 * Locates the `getRegexedString` `allRegex.forEach` loop block in stock or modified ST `engine.js`.
 * @param {string} src
 * @param {string} exactLoop
 * @returns {string | null}
 */
function findGetRegexedStringLoop(src, exactLoop) {
    if (src.includes(exactLoop)) return exactLoop;
    const tokHit = findStatementAnchor(src, exactLoop);
    if (tokHit) return tokHit.text;
    const fn = findFunctionBlock(src, 'getRegexedString');
    const scope = fn ? fn.bodyText : src;
    const match = scope.match(/[ \t]*const\s+allRegex\s*=\s*getRegexScripts\(\{\s*allowedOnly:\s*true\s*\}\);[\s\S]*?allRegex\.forEach\(\s*\(\s*script\s*\)\s*=>\s*\{[\s\S]*?finalString\s*=\s*runRegexScript\(script,\s*finalString,\s*\{\s*characterOverride\s*\}\);[\s\S]*?\}\);/);
    if (!match) return null;
    const block = match[0];
    const required = [
        'script.markdownOnly',
        'script.promptOnly',
        'script.runOnEdit',
        'script.minDepth',
        'script.maxDepth',
        'script.placement',
    ];
    return required.every((k) => block.includes(k)) ? block : null;
}

/**
 * Locates a legacy lagfix `for` loop inside `getRegexedString` for upgrade replacement.
 * @param {string} src
 * @returns {string | null}
 */
function findLegacyRegexForLoop(src) {
    const fn = findFunctionBlock(src, 'getRegexedString');
    const scope = fn ? fn.bodyText : src;
    const match = scope.match(/[ \t]*(?:\/\/[^\n]*\r?\n)?[ \t]*const\s+allRegex\s*=\s*getRegexScripts\(\{\s*allowedOnly:\s*true\s*\}\);\r?\n[ \t]*const\s+_stHasDepth\s*=\s*typeof depth === 'number';[\s\S]*?finalString\s*=\s*runRegexScript\(script,\s*finalString,\s*\{\s*characterOverride\s*\}\);\r?\n[ \t]*\}\r?\n[ \t]*\}/);
    return match ? match[0] : null;
}

const OLD_GET_LOOP = [
    '    const allRegex = getRegexScripts({ allowedOnly: true });',
    '    allRegex.forEach((script) => {',
    '        if (',
    '            // Script applies to Markdown and input is Markdown',
    '            (script.markdownOnly && isMarkdown) ||',
    '            // Script applies to Generate and input is Generate',
    '            (script.promptOnly && isPrompt) ||',
    '            // Script applies to all cases when neither "only"s are true, but there\'s no need to do it when `isMarkdown`, the as source (chat history) should already be changed beforehand',
    '            (!script.markdownOnly && !script.promptOnly && !isMarkdown && !isPrompt)',
    '        ) {',
    '            if (isEdit && !script.runOnEdit) {',
    '                console.debug(`getRegexedString: Skipping script ${script.scriptName} because it does not run on edit`);',
    '                return;',
    '            }',
    '',
    '            // Check if the depth is within the min/max depth',
    "            if (typeof depth === 'number') {",
    '                if (!isNaN(script.minDepth) && script.minDepth !== null && script.minDepth >= -1 && depth < script.minDepth) {',
    '                    console.debug(`getRegexedString: Skipping script ${script.scriptName} because depth ${depth} is less than minDepth ${script.minDepth}`);',
    '                    return;',
    '                }',
    '',
    '                if (!isNaN(script.maxDepth) && script.maxDepth !== null && script.maxDepth >= 0 && depth > script.maxDepth) {',
    '                    console.debug(`getRegexedString: Skipping script ${script.scriptName} because depth ${depth} is greater than maxDepth ${script.maxDepth}`);',
    '                    return;',
    '                }',
    '            }',
    '',
    '            if (script.placement.includes(placement)) {',
    '                finalString = runRegexScript(script, finalString, { characterOverride });',
    '            }',
    '        }',
    '    });',
].join('\n');

const NEW_GET_LOOP_HOOK = [
    '    // [ST-LagFix v6.0.0 / v11.9.0 / v12.2.0] _stFastRegexV6 _stRegexQuietSkipV119 _stRegexBatchPrefilterV122',
    '    const allRegex = getRegexScripts({ allowedOnly: true });',
    '    finalString = _stRunRegexBatchV12(allRegex, finalString, {',
    '        placement,',
    '        isMarkdown,',
    '        isPrompt,',
    '        isEdit,',
    '        depth,',
    '        characterOverride,',
    '        regexFromString,',
    '        runRegexScript,',
    '        prefilterFn: _stPrefilterRegexBatchV122,',
    '    });',
].join('\n');

const OLD_GET_REGEX_STR = [
    '    const getRegexString = () => {',
    '        switch (Number(regexScript.substituteRegex)) {',
    '            case substitute_find_regex.NONE:',
    '                return regexScript.findRegex;',
    '            case substitute_find_regex.RAW:',
    '                return substituteParamsExtended(regexScript.findRegex);',
    '            case substitute_find_regex.ESCAPED:',
    '                return substituteParamsExtended(regexScript.findRegex, {}, sanitizeRegexMacro);',
    '            default:',
    '                console.warn(`runRegexScript: Unknown substituteRegex value ${regexScript.substituteRegex}. Using raw regex.`);',
    '                return regexScript.findRegex;',
    '        }',
    '    };',
].join('\n');

const NEW_GET_REGEX_STR = [
    '    const getRegexString = () => {',
    '        const rawPat = regexScript.findRegex;',
    '        switch (Number(regexScript.substituteRegex)) {',
    '            case substitute_find_regex.NONE:',
    '                return rawPat;',
    '            case substitute_find_regex.RAW:',
    "                return rawPat.includes('{{') ? substituteParamsExtended(rawPat) : rawPat;",
    '            case substitute_find_regex.ESCAPED:',
    "                return rawPat.includes('{{') ? substituteParamsExtended(rawPat, {}, sanitizeRegexMacro) : rawPat;",
    '            default:',
    '                console.warn(`runRegexScript: Unknown substituteRegex value ${regexScript.substituteRegex}. Using raw regex.`);',
    '                return rawPat;',
    '        }',
    '    };',
].join('\n');

const OLD_V49_REG_REPLACE = [
    '    // [ST-LagFix v4.9.0] _stFastRegexReplace: hoist {{match}} prep & trimStrings check; native C++ replace when static',
    '    const _stHasTrim = Array.isArray(regexScript.trimStrings) && regexScript.trimStrings.length > 0;',
    "    const _stBaseRepl = String(regexScript.replaceString ?? '').replace(/{{match}}/gi, '$0');",
    "    if (!_stBaseRepl.includes('$') && !_stBaseRepl.includes('{{')) {",
    '        return rawString.replace(findRegex, _stBaseRepl);',
    '    }',
    "    const _stHasReplMacro = _stBaseRepl.includes('{{');",
    '    newString = rawString.replace(findRegex, function (match) {',
    '        const args = [...arguments];',
    '        const replaceWithGroups = _stBaseRepl.replaceAll(/\\$(\\d+)|\\$<([^>]+)>/g, (_, num, groupName) => {',
    '            if (num) {',
    '                match = args[Number(num)];',
    '            } else if (groupName) {',
    '                const groups = args[args.length - 1];',
    "                match = groups && typeof groups === 'object' && groups[groupName];",
    '            }',
    '            if (!match) {',
    "                return '';",
    '            }',
    '            return _stHasTrim ? filterString(match, regexScript.trimStrings, { characterOverride }) : match;',
    '        });',
    "        return (_stHasReplMacro || replaceWithGroups.includes('{{')) ? substituteParams(replaceWithGroups) : replaceWithGroups;",
    '    });',
].join('\n');

const OLD_STOCK_REG_REPLACE = [
    '    // Run replacement. Currently does not support the Overlay strategy',
    '    newString = rawString.replace(findRegex, function (match) {',
    '        const args = [...arguments];',
    "        const replaceString = regexScript.replaceString.replace(/{{match}}/gi, '$0');",
    '        const replaceWithGroups = replaceString.replaceAll(/\\$(\\d+)|\\$<([^>]+)>/g, (_, num, groupName) => {',
    '            if (num) {',
    '                // Handle numbered capture groups ($1, $2, etc.)',
    '                match = args[Number(num)];',
    '            } else if (groupName) {',
    '                // Handle named capture groups ($<name>)',
    '                const groups = args[args.length - 1];',
    "                match = groups && typeof groups === 'object' && groups[groupName];",
    '            }',
    '',
    '            // No match found - return the empty string',
    '            if (!match) {',
    "                return '';",
    '            }',
    '',
    '            // Remove trim strings from the match',
    '            const filteredMatch = filterString(match, regexScript.trimStrings, { characterOverride });',
    '',
    '            return filteredMatch;',
    '        });',
    '',
    '        // Substitute at the end',
    '        return substituteParams(replaceWithGroups);',
    '    });',
].join('\n');

const OLD_V6_REG_REPLACE = [
    '    // [ST-LagFix v6.0.0] _stFastRegexV6: compiled replace plan + zero-alloc callback',
    "    const _stPlan = _stGetReplPlan(String(regexScript.replaceString ?? ''));",
    '    if (_stPlan.staticOnly) {',
    '        return rawString.replace(findRegex, _stPlan.base);',
    '    }',
    '    const _stHasTrim = Array.isArray(regexScript.trimStrings) && regexScript.trimStrings.length > 0;',
    '    const _stParts = _stPlan.parts;',
    '    const _stPartsLen = _stParts.length;',
    '    newString = rawString.replace(findRegex, function () {',
    "        let outStr = '';",
    '        for (let _pi = 0; _pi < _stPartsLen; _pi++) {',
    '            const _p = _stParts[_pi];',
    '            if (_p.t === 0) {',
    '                outStr += _p.v;',
    '            } else {',
    '                let val;',
    '                if (_p.t === 1) {',
    '                    val = arguments[_p.v];',
    '                } else {',
    '                    const groups = arguments[arguments.length - 1];',
    "                    val = groups && typeof groups === 'object' ? groups[_p.v] : undefined;",
    '                }',
    '                if (!val) continue;',
    '                outStr += _stHasTrim ? filterString(val, regexScript.trimStrings, { characterOverride }) : val;',
    '            }',
    '        }',
    "        return (_stPlan.hasMacro || outStr.includes('{{')) ? substituteParams(outStr) : outStr;",
    '    });',
].join('\n');

const NEW_V114_REG_REPLACE_HOOK = [
    '    // [ST-LagFix v11.4.0] _stFastRegexV6 _stFastRegexV114: compiled replace plan + literal prefilter + O(N^2) tail-guard',
    "    const _stPlan = _stCompileReplPlanV12(String(regexScript.replaceString ?? ''));",
    '    const _stHasTrim = Array.isArray(regexScript.trimStrings) && regexScript.trimStrings.length > 0;',
    '    newString = _stRunFastReplaceV12(rawString, findRegex, _stPlan, _stHasTrim, regexScript.trimStrings, characterOverride, filterString, substituteParams);',
].join('\n');

const EXTRACT_REQ_LIT_DELEGATE = [
    'function _stExtractRequiredLiteral(branch, flags) {',
    '    // _stRegexEscFixV1221',
    "    return (typeof _stExtractReqLitV12 === 'function' && !globalThis.__ST_V12_DISABLE_REGEX_SIDECAR__)",
    '        ? (_stExtractReqLitV12(branch, flags) || null)',
    '        : null;',
    '}',
].join('\n');

/**
 * Patches `public/scripts/extensions/regex/engine.js` with batch prefiltering and compiled replace plans.
 * @param {{
 *   stPath: string,
 *   backup: import('../patch-primitives.mjs').BackupSession,
 *   incompatibleFiles: import('../patcher.mjs').IncompatibleHookInfo[],
 * }} ctx
 * @param {string[]} appliedParts
 * @param {string[]} failedParts
 * @returns {Promise<void>}
 */
export async function patchRegexEngine(ctx, appliedParts, failedParts) {
    const { stPath, backup, incompatibleFiles } = ctx;
    const regEngPath = path.join(stPath, 'public/scripts/extensions/regex/engine.js');
    if (!fs.existsSync(regEngPath)) return;

    const rReg = await patchJsFile(backup, regEngPath, (src) => {
        const hasLegacyExtract = src.includes('function _stExtractRequiredLiteral(');
        if (
            src.includes('_stFastRegexV6')
            && src.includes('_stFastRegexV114')
            && src.includes('_stRegexQuietSkipV119')
            && src.includes('_stRegexBatchPrefilterV122')
            && (!hasLegacyExtract || (src.includes('_stRegexEscFixV1221') && src.includes('_stExtractReqLitV12(branch, flags)')))
            && (!src.includes("import { lodash } from '../../../lib.js';") || (src.includes('../../st-v12-regex-virtualizer.js') && (!hasLegacyExtract || src.includes('_stExtractReqLitV12'))))
        ) {
            return { status: 'already_applied' };
        }

        let out = src;
        let didChange = false;

        const matchedGetLoop = findGetRegexedStringLoop(out, OLD_GET_LOOP);
        if (matchedGetLoop) {
            out = out.replace(matchedGetLoop, () => NEW_GET_LOOP_HOOK);
            didChange = true;
        } else if (!out.includes('_stRegexBatchPrefilterV122')) {
            const legacyForLoop = findLegacyRegexForLoop(out);
            if (legacyForLoop) {
                out = out.replace(legacyForLoop, () => NEW_GET_LOOP_HOOK);
                didChange = true;
            }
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

        if (out.includes('function _stExtractRequiredLiteral(') && (!out.includes('_stRegexEscFixV1221') || !out.includes('_stExtractReqLitV12(branch, flags)'))) {
            const extFn = findFunctionBlock(out, '_stExtractRequiredLiteral');
            if (extFn) {
                out = out.slice(0, extFn.start) + EXTRACT_REQ_LIT_DELEGATE + out.slice(extFn.end);
                didChange = true;
            }
            const oldFlagsLine = "    const flags = findRegex.flags;\n    const isIgnoreCase = flags.includes('i');";
            const newFlagsLine = "    const flags = findRegex.flags;\n    if (flags.includes('v')) { _ST_REGEX_ACCEL_CACHE.set(key, null); return null; }\n    const isIgnoreCase = flags.includes('i');";
            if (out.includes(oldFlagsLine)) {
                out = out.replace(oldFlagsLine, () => newFlagsLine);
                didChange = true;
            }
        }

        const fastGetRegex = applyAnchorReplacements(out, [[OLD_GET_REGEX_STR, () => NEW_GET_REGEX_STR]]);
        if (fastGetRegex) {
            out = fastGetRegex;
            didChange = true;
        }

        const runFn = findFunctionBlock(out, 'runRegexScript');
        if (runFn) {
            const replAnchor = out.includes(OLD_V6_REG_REPLACE)
                ? OLD_V6_REG_REPLACE
                : (out.includes(OLD_V49_REG_REPLACE)
                    ? OLD_V49_REG_REPLACE
                    : (out.includes(OLD_STOCK_REG_REPLACE) ? OLD_STOCK_REG_REPLACE : null));
            if (replAnchor) {
                out = out.replace(replAnchor, () => NEW_V114_REG_REPLACE_HOOK);
                didChange = true;
            }
        }

        const withImports = ensureRegexSidecarImports(out, ENGINE_SIDECAR_IMPORTS, "import { lodash } from '../../../lib.js';");
        if (withImports !== out) {
            out = withImports;
            didChange = true;
        }

        if (didChange) return { status: 'applied', content: out };
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions/regex/engine.js', src)) return { status: 'already_applied' };
        return { status: 'incompatible' };
    });

    if (rReg.changed) appliedParts.push('Tăng tốc Regex Engine chống treo O(N²) + Compiled Plan (regex/engine.js)');
    if (rReg.status === 'failed') failedParts.push(rReg.reason || 'Patch failed');
    if (rReg.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/extensions/regex/engine.js', needle: 'rawString.replace(findRegex' });
}

const REGEX_VIRT_STATE_DECL = `const _stRegexVirtState = {
    get tplEl() { return _stRegexTplEl; },
    get dragMaterializedSel() { return _stDragMaterializedSel; },
    get pendingRender() { return _stRegexPendingRender; },
    set pendingRender(v) { _stRegexPendingRender = v; },
    get sectionDefs() { return _stRegexSectionDefs; },
    get listsByType() { return _stRegexLists; },
    get rowH() { return _stRegexRowH; },
    set rowH(v) { _stRegexRowH = v; },
    get rowHMeasured() { return _stRegexRowHMeasured; },
    set rowHMeasured(v) { _stRegexRowHMeasured = v; },
    get cachedVpH() { return _stCachedVpH; },
    set cachedVpH(v) { _stCachedVpH = v; },
    get cachedTopInRoot() { return _stCachedTopInRoot; },
    get ensureLayoutLockCss() { return _stEnsureRegexLayoutLockCss; },
    get isDrawerVisible() { return _stIsRegexDrawerVisible; },
    get syncWindowRange() { return _stSyncWindowRange; },
    get buildRow() { return _stBuildRegexRow; },
    get patchRow() { return _stPatchRegexRowInPlace; },
};`;

const REGEX_SYNC_WINDOW_WRAPPER = `function _stSyncWindowRange(el, list, start, end, fullMode, metrics = null) {
    _stSyncRegexWindowRangeV12(el, list, start, end, fullMode, metrics, {
        rowHeight: _stRegexRowH,
        buildRow: _stBuildRegexRow,
        patchRow: _stPatchRegexRowInPlace,
    });
}`;

const REGEX_LAYOUT_LOCK_WRAPPER = `function _stEnsureRegexLayoutLockCss() {
    /* _stRegexLayoutLockV1148 */
    _stEnsureRegexLayoutLockCssV12();
}`;

const REGEX_VIS_WRAPPER = `function _stIsRegexDrawerVisible() {
    /* _stRegexDrawerVisFixV113 */
    return _stIsRegexDrawerVisibleV12();
}`;

const REGEX_RENDER_WINDOWS_WRAPPER = `function _stRenderRegexWindows(forceMeasure = false) {
    /* _stRegexSectionVisFixV1121 */
    /* _stRegexSmoothVirtV1146 */
    /* _stRegexLayoutLockV1148 */
    _stRenderRegexWindowsV12(_stRegexVirtState, forceMeasure);
}`;

const REGEX_OBSERVERS_HOOK = `    _stBindRegexDrawerObserversV12({
        onSchedule: scheduleWindow,
        onSyncIfOpen: () => _stRenderRegexWindows(true),
        onPendingOpen: () => {
            if (_stRegexPendingRender) _stRenderRegexWindows(true);
        },
        isDrawerVisible: _stIsRegexDrawerVisible,
    });`;

const REGEX_UI_A1_OLD = `function setMoveButtonsVisibility() {
    const hasGlobalScripts = $('#saved_regex_scripts .regex-script-label:has(.regex_bulk_checkbox:checked)').length > 0;
    const hasScopedScripts = $('#saved_scoped_scripts .regex-script-label:has(.regex_bulk_checkbox:checked)').length > 0;
    const hasPresetScripts = $('#saved_preset_scripts .regex-script-label:has(.regex_bulk_checkbox:checked)').length > 0;
    $('#bulk_regex_move_to_global').toggle(hasScopedScripts || hasPresetScripts);
    $('#bulk_regex_move_to_scoped').toggle(hasGlobalScripts || hasPresetScripts);
    $('#bulk_regex_move_to_preset').toggle(hasGlobalScripts || hasScopedScripts);
}`;

const REGEX_UI_A2_START = `async function loadRegexScripts() {
    $('#saved_regex_scripts').empty();
    $('#saved_scoped_scripts').empty();
    $('#saved_preset_scripts').empty();
    setToggleAllIcon(false);`;

const REGEX_UI_A2_END = `    $('#regex_scoped_toggle').prop('checked', isScopedScriptsAllowed(characters?.[this_chid]));
    $('#regex_preset_toggle').prop('checked', isPresetScriptsAllowed(getCurrentPresetAPI(), getCurrentPresetName()));

    setMoveButtonsVisibility();
}`;

const REGEX_UI_A3_OLD = `function getSelectedScripts() {
    const scripts = getRegexScripts();
    const selector = '#regex_container .regex-script-label:has(.regex_bulk_checkbox:checked)';
    const selectedIds = Array.from(document.querySelectorAll(selector))
        .map(e => e.getAttribute('id'))
        .filter(id => id);
    return scripts.filter(script => selectedIds.includes(script.id));
}`;

const REGEX_UI_A4_OLD = `    $('#bulk_select_all_toggle').on('click', async function () {
        const checkboxes = $('#regex_container .regex_bulk_checkbox');
        if (checkboxes.length === 0) {
            return;
        }

        const allAreChecked = checkboxes.length === checkboxes.filter(':checked').length;
        const newState = !allAreChecked; // true if we just checked all, false if we just unchecked all

        checkboxes.prop('checked', newState);
        setToggleAllIcon(newState);
        setMoveButtonsVisibility();
    });`;

const REGEX_UI_A5_OLD = `    for (const { selector, setter, getter } of sortableDatas) {
        // @ts-ignore
        $(selector).sortable({
            delay: getSortableDelay(),
            handle: '.drag-handle',
            stop: async function () {
                const oldScripts = getter();
                const newScripts = [];
                $(selector).children().each(function () {
                    const id = $(this).attr('id');
                    const existingScript = oldScripts.find((e) => e.id === id);
                    if (existingScript) {
                        newScripts.push(existingScript);
                    }
                });

                await setter(newScripts);
                saveSettingsDebounced();

                console.debug(\`Regex scripts in \${selector} reordered\`);
                await reloadCurrentChat();
                await loadRegexScripts();
            },
        });
    }`;

const REGEX_UI_A1_NEW = `// [ST-LagFix v7.0.0] _stRegexVirtV7: O(1) DOM windowing + delegated events + lazy closed-drawer render + Sortable drag handoff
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

${REGEX_VIS_WRAPPER}

function _stPatchRegexRowInPlace(el, script) {
    return _stPatchRegexRowInPlaceV12(el, script, _stBulkSelectedIds);
}

function _stBuildRegexRow(script) {
    return _stBuildRegexRowV12(_stRegexTplEl, script, _stBulkSelectedIds);
}

${REGEX_SYNC_WINDOW_WRAPPER}

function _stMaterializeForDragInPlace(listEl, list, clickedRow) {
    _stMaterializeRegexSectionForDragV12(listEl, list, clickedRow, _stBuildRegexRow);
}

${REGEX_LAYOUT_LOCK_WRAPPER}

${REGEX_VIRT_STATE_DECL}

${REGEX_RENDER_WINDOWS_WRAPPER}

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

${REGEX_OBSERVERS_HOOK}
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
    const setDisp = (sel, shouldShow) => { const el = document.querySelector(sel); if (el) el.style.display = shouldShow ? '' : 'none'; };
    setDisp('#bulk_regex_move_to_global', hasScopedScripts || hasPresetScripts);
    setDisp('#bulk_regex_move_to_scoped', hasGlobalScripts || hasPresetScripts);
    setDisp('#bulk_regex_move_to_preset', hasGlobalScripts || hasScopedScripts);
}`;

const REGEX_UI_A2_NEW = `async function loadRegexScripts() {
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

const REGEX_UI_A3_NEW = `function getSelectedScripts() {
    const scripts = getRegexScripts();
    document.querySelectorAll('#regex_container .regex-script-label:has(.regex_bulk_checkbox:checked)').forEach((el) => {
        const id = el.getAttribute('id');
        if (id) _stBulkSelectedIds.add(id);
    });
    return scripts.filter(script => _stBulkSelectedIds.has(script.id));
}`;

const REGEX_UI_A4_NEW = `    $('#bulk_select_all_toggle').on('click', async function () {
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

const REGEX_UI_A5_NEW = `    for (const { selector, setter, getter } of sortableDatas) {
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

/**
 * @param {string} src
 * @returns {{ status: 'applied', content: string } | { status: 'already_applied' } | { status: 'incompatible' }}
 */
function upgradeLegacyRegexUi(src) {
    let out = src;
    let didChange = false;

    if (!out.includes('_stRegexShadowFixV107')) {
        const legacyClickRx = /container\.addEventListener\('click',\s*async\s*\(e\)\s*=>\s*\{\r?\n(\s*)const\s+t\s*=\s*e\.target\s+instanceof\s+Element\s*\?\s*e\.target\s*:\s*null;\r?\n\s*if\s*\(!t\)\s*return;\r?\n\s*const\s+btn\s*=\s*t\.closest\(/;
        const alreadyRenamedRx = /container\.addEventListener\('click',\s*async\s*\(e\)\s*=>\s*\{\r?\n(\s*)const\s+targetEl\s*=\s*e\.target\s+instanceof\s+Element\s*\?\s*e\.target\s*:\s*null;\r?\n\s*if\s*\(!targetEl\)\s*return;\r?\n\s*const\s+btn\s*=\s*targetEl\.closest\(/;
        if (legacyClickRx.test(out)) {
            out = out.replace(
                legacyClickRx,
                (_m, indent) => `container.addEventListener('click', async (e) => {\n${indent}const targetEl = e.target && e.target.nodeType === 1 ? e.target : null; /* _stRegexShadowFixV107 */\n${indent}if (!targetEl) return;\n${indent}const btn = targetEl.closest(`,
            );
            didChange = true;
        } else if (alreadyRenamedRx.test(out)) {
            out = out.replace(
                alreadyRenamedRx,
                (_m, indent) => `container.addEventListener('click', async (e) => {\n${indent}const targetEl = e.target && e.target.nodeType === 1 ? e.target : null; /* _stRegexShadowFixV107 */\n${indent}if (!targetEl) return;\n${indent}const btn = targetEl.closest(`,
            );
            didChange = true;
        } else {
            return { status: 'incompatible' };
        }
    }

    if (!out.includes('_stRegexSectionVisFixV1121') || !out.includes('_stRegexSmoothVirtV1146') || !out.includes('_stRegexLayoutLockV1148')) {
        const syncFn = findFunctionBlock(out, '_stSyncWindowRange');
        if (syncFn) {
            out = out.slice(0, syncFn.start) + REGEX_SYNC_WINDOW_WRAPPER + out.slice(syncFn.end);
            didChange = true;
        } else if (out.includes('function _stSyncWindowRange(')) {
            return { status: 'incompatible' };
        }

        const lockFn = findFunctionBlock(out, '_stEnsureRegexLayoutLockCss');
        if (lockFn) {
            out = out.slice(0, lockFn.start) + REGEX_LAYOUT_LOCK_WRAPPER + out.slice(lockFn.end);
            didChange = true;
        } else {
            const renderFnPre = findFunctionBlock(out, '_stRenderRegexWindows');
            if (renderFnPre) {
                out = out.slice(0, renderFnPre.start) + REGEX_LAYOUT_LOCK_WRAPPER + '\n\n' + out.slice(renderFnPre.start);
                didChange = true;
            }
        }

        const renderFn = findFunctionBlock(out, '_stRenderRegexWindows');
        if (renderFn) {
            const declPrefix = out.includes('const _stRegexVirtState =') ? '' : `${REGEX_VIRT_STATE_DECL}\n\n`;
            out = out.slice(0, renderFn.start) + declPrefix + REGEX_RENDER_WINDOWS_WRAPPER + out.slice(renderFn.end);
            didChange = true;
        } else if (out.includes('function _stRenderRegexWindows(')) {
            return { status: 'incompatible' };
        }

        if (!out.includes('_stBindRegexDrawerObserversV12')) {
            const drawerBlockRe = /([ \t]*)const drawerEl = document\.getElementById\('rm_extensions_block'\);[\s\S]*?document\.getElementById\('extensions-settings-button'\)\?\.addEventListener\([\s\S]*?\{\s*passive:\s*true\s*\}\);/;
            if (drawerBlockRe.test(out)) {
                out = out.replace(drawerBlockRe, () => REGEX_OBSERVERS_HOOK);
                didChange = true;
            }
        }

        if (!out.includes('typeof _stEnsureRegexLayoutLockCss') && out.includes('_stRegexHooksBound = true;')) {
            out = out.replace(
                '_stRegexHooksBound = true;',
                () => "_stRegexHooksBound = true;\n    if (typeof _stEnsureRegexLayoutLockCss === 'function') _stEnsureRegexLayoutLockCss();",
            );
            didChange = true;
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
            didChange = true;
        }
    }

    if (!out.includes('_stRegexDrawerVisFixV113')) {
        const visFn = findFunctionBlock(out, '_stIsRegexDrawerVisible');
        if (visFn) {
            out = out.slice(0, visFn.start) + REGEX_VIS_WRAPPER + out.slice(visFn.end);
            didChange = true;
        }
        if (out.includes("if (ev.target instanceof Element && ev.target.closest('.inline-drawer-toggle'))")) {
            out = out.replace(
                "if (ev.target instanceof Element && ev.target.closest('.inline-drawer-toggle'))",
                () => "if (ev.target && ev.target.nodeType === 1 && ev.target.closest('.inline-drawer-toggle'))",
            );
            didChange = true;
        }
    }

    const withImports = ensureRegexSidecarImports(out, UI_SIDECAR_IMPORTS);
    if (withImports !== out) {
        out = withImports;
        didChange = true;
    }

    return didChange ? { status: 'applied', content: out } : { status: 'already_applied' };
}

/**
 * Patches `public/scripts/extensions/regex/index.js` with windowed rendering and delegated events.
 * @param {{
 *   stPath: string,
 *   backup: import('../patch-primitives.mjs').BackupSession,
 *   incompatibleFiles: import('../patcher.mjs').IncompatibleHookInfo[],
 * }} ctx
 * @param {string[]} appliedParts
 * @param {string[]} failedParts
 * @returns {Promise<void>}
 */
export async function patchRegexUi(ctx, appliedParts, failedParts) {
    const { stPath, backup, incompatibleFiles } = ctx;
    const regUiPath = path.join(stPath, 'public/scripts/extensions/regex/index.js');
    if (!fs.existsSync(regUiPath)) return;

    const rRegUi = await patchJsFile(backup, regUiPath, (src) => {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions/regex/index.js', src)) {
            return { status: 'already_applied' };
        }
        if (src.includes('_stRegexVirtV7')) {
            return upgradeLegacyRegexUi(src);
        }
        const s2 = src.indexOf(REGEX_UI_A2_START);
        const e2 = s2 >= 0 ? src.indexOf(REGEX_UI_A2_END, s2) : -1;
        if (s2 < 0 || e2 < 0) return { status: 'incompatible' };
        const withA2 = src.slice(0, s2) + REGEX_UI_A2_NEW + src.slice(e2 + REGEX_UI_A2_END.length);
        const replaced = applyAnchorReplacements(withA2, [
            [REGEX_UI_A1_OLD, () => REGEX_UI_A1_NEW],
            [REGEX_UI_A3_OLD, () => REGEX_UI_A3_NEW],
            [REGEX_UI_A4_OLD, () => REGEX_UI_A4_NEW],
            [REGEX_UI_A5_OLD, () => REGEX_UI_A5_NEW],
        ]);
        if (!replaced) return { status: 'incompatible' };
        return { status: 'applied', content: ensureRegexSidecarImports(replaced, UI_SIDECAR_IMPORTS) };
    });

    if (rRegUi.changed) appliedParts.push('Cửa sổ ảo <=24 dòng & ủy quyền sự kiện Tab Regex (regex/index.js)');
    if (rRegUi.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/extensions/regex/index.js', needle: 'loadRegexScripts' });
    if (rRegUi.status === 'failed') failedParts.push(rRegUi.reason || 'Patch failed');
}

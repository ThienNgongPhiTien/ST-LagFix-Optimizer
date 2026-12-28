// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { deployTemplateSidecars, patchJsFile } from '../patch-primitives.mjs';
import { getRuntimeSidecarSpecs, isCoreHookApplied } from '../core-patch-specs.mjs';
import { applyAnchorReplacements, findFunctionBlock } from '../structural-patcher.mjs';
import { patchRegexEngine, patchRegexUi } from './frontend-regex-patch.mjs';

const HEAVY_SHIELD_IMPORTS = [
    ['installHeavyCodeShield', '_stInstallHeavyCodeShield'],
    ['createSvgIconInjector', '_stCreateSvgIconInjector'],
];

/**
 * @param {import('../patch-primitives.mjs').BackupSession | null} backup
 * @returns {import('../patch-primitives.mjs').BackupSession | null}
 */
function createSafeBackupAdapter(backup) {
    if (!backup) return null;
    return /** @type {import('../patch-primitives.mjs').BackupSession} */ (/** @type {unknown} */ ({
        ...backup,
        backupFile: typeof backup.backupFile === 'function' ? backup.backupFile.bind(backup) : () => {},
        recordCreated: typeof backup.recordCreated === 'function' ? backup.recordCreated.bind(backup) : () => {},
        restoreSingleFile: typeof backup.restoreSingleFile === 'function' ? backup.restoreSingleFile.bind(backup) : () => {},
    }));
}

/**
 * @param {string} src
 * @returns {string}
 */
function ensureHeavyShieldImports(src) {
    const needed = HEAVY_SHIELD_IMPORTS.filter(([, alias]) => {
        if (!src.includes(alias)) return false;
        if (new RegExp(`(?:function|const|let|var)\\s+${alias}\\b`).test(src)) return false;
        if (new RegExp(`\\bas\\s+${alias}\\b`).test(src)) return false;
        return true;
    });
    if (needed.length === 0) return src;
    const importBlock = [
        'import {',
        ...needed.map(([exp, alias]) => `    ${exp} as ${alias},`),
        "} from './scripts/st-v12-heavy-code-shield.js';",
    ].join('\n');
    return `${importBlock}\n${src}`;
}

/**
 * @param {string} stPath
 * @param {import('../patch-primitives.mjs').BackupSession} backup
 * @param {import('../patcher.mjs').IncompatibleHookInfo[]} incompatibleFiles
 * @param {string[]} appliedParts
 * @param {string[]} failedParts
 * @returns {Promise<void>}
 */
async function patchTemplatesJs(stPath, backup, incompatibleFiles, appliedParts, failedParts) {
    const tplPath = path.join(stPath, 'public/scripts/templates.js');
    if (!fs.existsSync(tplPath)) return;
    const rTpl = await patchJsFile(backup, tplPath, (src) => {
        if (src.includes('export function prefetchTemplates') && src.includes('Math.min(2, queue.length)')) return { status: 'already_applied' };
        if (src.includes('export function prefetchTemplates') && src.includes('Math.min(4, queue.length)')) {
            return { status: 'applied', content: src.replace('Math.min(4, queue.length)', 'Math.min(2, queue.length)') };
        }
        const cacheAnchor = 'const TEMPLATE_CACHE = new Map();';
        const fetchAnchor = `    async function fetchTemplateAsync(pathToTemplate) {\n        let template = TEMPLATE_CACHE.get(pathToTemplate);\n        if (!template) {\n            const templateContent = await getUrlAsync(pathToTemplate);\n            template = Handlebars.compile(templateContent);\n            TEMPLATE_CACHE.set(pathToTemplate, template);\n        }\n        return template;\n    }`;
        const replaced = applyAnchorReplacements(src, [
            [cacheAnchor, (m) => `${m}\n// [ST-LagFix v4.4.1] In-flight deduplication & HTTP/1.1-friendly (concurrency=2) startup template prefetch\nconst TEMPLATE_INFLIGHT = new Map();\nasync function _stFetchTemplateAsync(pathToTemplate) {\n    let template = TEMPLATE_CACHE.get(pathToTemplate);\n    if (template) return template;\n    let pending = TEMPLATE_INFLIGHT.get(pathToTemplate);\n    if (!pending) {\n        pending = getUrlAsync(pathToTemplate).then((templateContent) => {\n            const compiled = Handlebars.compile(templateContent);\n            TEMPLATE_CACHE.set(pathToTemplate, compiled);\n            return compiled;\n        }).finally(() => {\n            TEMPLATE_INFLIGHT.delete(pathToTemplate);\n        });\n        TEMPLATE_INFLIGHT.set(pathToTemplate, pending);\n    }\n    return pending;\n}\nexport function prefetchTemplates(ids = []) {\n    if (!Array.isArray(ids) || !ids.length) return;\n    const queue = [];\n    for (const id of ids) {\n        if (!id || typeof id !== 'string') continue;\n        const p = id.startsWith('/') ? id : \`/scripts/templates/\${id}.html\`;\n        if (!TEMPLATE_CACHE.has(p) && !TEMPLATE_INFLIGHT.has(p)) queue.push(p);\n    }\n    if (!queue.length) return;\n    const workers = Math.min(2, queue.length);\n    let idx = 0;\n    const run = async () => {\n        while (idx < queue.length) {\n            const target = queue[idx++];\n            try { await _stFetchTemplateAsync(target); } catch {}\n        }\n    };\n    for (let i = 0; i < workers; i++) run();\n}`],
            [fetchAnchor, () => '    const fetchTemplateAsync = _stFetchTemplateAsync;'],
        ]);
        if (!replaced) return { status: 'incompatible' };
        return { status: 'applied', content: replaced };
    });
    if (rTpl.changed) appliedParts.push('Tiền tải song song Template khởi động (templates.js)');
    if (rTpl.status === 'failed') failedParts.push(rTpl.reason || 'Patch failed');
    if (rTpl.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/templates.js', needle: 'fetchTemplateAsync' });
}

/**
 * @param {string} stPath
 * @param {import('../patch-primitives.mjs').BackupSession} backup
 * @param {import('../patcher.mjs').IncompatibleHookInfo[]} incompatibleFiles
 * @param {string[]} appliedParts
 * @param {string[]} failedParts
 * @returns {Promise<void>}
 */
async function patchScriptJs(stPath, backup, incompatibleFiles, appliedParts, failedParts) {
    const scrPath = path.join(stPath, 'public/script.js');
    if (!fs.existsSync(scrPath)) return;
    const rScr = await patchJsFile(backup, scrPath, (src) => {
        let out = src;
        let didChange = false;

        const newDepthV1151 = `        // [ST-LagFix v11.5.1] O(depth) zero-alloc depth count — matches ST 1.20.0 PR #6455 (hidden messages also have depth)\n        let depth;\n        const _stMid = Number(messageId);\n        if (messageId >= 0 && Number.isInteger(_stMid) && _stMid >= 0 && _stMid < chat.length) {\n            depth = 0;\n            for (let _stI = _stMid + 1; _stI < chat.length; _stI++) {\n                if ((_stI in chat) && chat[_stI] && !chat[_stI].is_system) depth++;\n            }\n        }`;
        const oldDepthV440Line = 'if (messageId >= 0 && Number.isInteger(_stMid) && _stMid >= 0 && _stMid < chat.length && (_stMid in chat) && chat[_stMid] && !chat[_stMid].is_system) {';
        if (out.includes(oldDepthV440Line)) {
            out = out.replace(
                oldDepthV440Line,
                'if (messageId >= 0 && Number.isInteger(_stMid) && _stMid >= 0 && _stMid < chat.length) {',
            );
            didChange = true;
        } else if (!out.includes('const _stMid = Number(messageId);')) {
            const oldDepth = `        const usableMessages = chat.map((x, index) => ({ message: x, index: index })).filter(x => !x.message.is_system);\n        const indexOf = usableMessages.findIndex(x => x.index === Number(messageId));\n        const depth = messageId >= 0 && indexOf !== -1 ? (usableMessages.length - indexOf - 1) : undefined;`;
            const oldDepthV120 = `        const isChatMessage = messageId >= 0 && messageId < chat.length;\n        const depth = isChatMessage ? chat.slice(Number(messageId) + 1).filter(x => !x.is_system).length : undefined;`;
            if (out.includes(oldDepthV120)) {
                out = out.replace(oldDepthV120, newDepthV1151);
                didChange = true;
            } else if (out.includes(oldDepth)) {
                out = out.replace(oldDepth, newDepthV1151);
                didChange = true;
            }
        }

        const v440EarlyPrefetch = `    // [ST-LagFix v4.4.0] Prefetch core startup Handlebars templates in parallel\n    try { prefetchTemplates(['wandButton', 'wandMenu', 'promptManagerHeader', 'promptManagerFooter', 'promptManagerListHeader', 'welcomePanel', 'emptyBlock', 'hiddenBlock']); } catch {}\n`;
        const v441PrefetchLine = `\n    // [ST-LagFix v4.4.1] Prefetch 5 guaranteed startup templates (concurrency=2) right before initExtensions/initPresetManager (0 HTTP/1.1 socket contention!)\n    try { prefetchTemplates(['wandButton', 'wandMenu', 'promptManagerHeader', 'promptManagerFooter', 'promptManagerListHeader']); } catch {}`;
        const v441PrefetchLineNoNl = `    // [ST-LagFix v4.4.1] Prefetch 5 guaranteed startup templates (concurrency=2) right before initExtensions/initPresetManager (0 HTTP/1.1 socket contention!)\n    try { prefetchTemplates(['wandButton', 'wandMenu', 'promptManagerHeader', 'promptManagerFooter', 'promptManagerListHeader']); } catch {}\n`;
        if (out.includes(v440EarlyPrefetch)) {
            out = out.replace(v440EarlyPrefetch, '');
            didChange = true;
        }
        if (out.includes(v441PrefetchLine)) {
            out = out.replace(v441PrefetchLine, '');
            didChange = true;
        } else if (out.includes(v441PrefetchLineNoNl)) {
            out = out.replace(v441PrefetchLineNoNl, '');
            didChange = true;
        }
        const patchedImp = "import { renderTemplate, renderTemplateAsync, prefetchTemplates } from './scripts/templates.js';";
        if (out.includes(patchedImp) && !out.includes('prefetchTemplates([')) {
            out = out.replace(patchedImp, "import { renderTemplate, renderTemplateAsync } from './scripts/templates.js';");
            didChange = true;
        }

        if (!out.includes('_stChatScrollRafHandler')) {
            const oldScrollHook = "    chatElementScroll.addEventListener('scroll', chatScrollHandler, { passive: true });";
            if (out.includes(oldScrollHook)) {
                const newScrollHook = [
                    '    // [ST-LagFix v4.9.0] rAF-coalesced scroll handler (at most 1 layout read per frame)',
                    '    let _stScrollRaf = 0;',
                    '    const _stChatScrollRafHandler = function () {',
                    '        if (_stScrollRaf) return;',
                    '        _stScrollRaf = requestAnimationFrame(() => {',
                    '            _stScrollRaf = 0;',
                    '            chatScrollHandler();',
                    '        });',
                    '    };',
                    "    chatElementScroll.addEventListener('scroll', _stChatScrollRafHandler, { passive: true });",
                ].join('\n');
                out = out.replace(oldScrollHook, () => newScrollHook);
                didChange = true;
            }
        }

        if (!out.includes('_stBaseStreamInterval')) {
            const oldSwipeClone = [
                "            if ((this.type == 'swipe' || this.type === 'continue') && Array.isArray(chat[messageId].swipes)) {",
                '                chat[messageId].swipes[chat[messageId].swipe_id] = processedText;',
                '                chat[messageId].swipe_info[chat[messageId].swipe_id] = {',
                "                    'send_date': chat[messageId].send_date,",
                "                    'gen_started': chat[messageId].gen_started,",
                "                    'gen_finished': chat[messageId].gen_finished,",
                "                    'extra': structuredClone(chat[messageId].extra),",
                '                };',
                '            }',
            ].join('\n');
            const newSwipeClone = [
                "            if ((this.type == 'swipe' || this.type === 'continue') && Array.isArray(chat[messageId].swipes)) {",
                '                const _stSwId = chat[messageId].swipe_id;',
                '                const _stPrevSwInfo = chat[messageId].swipe_info[_stSwId];',
                '                const _stNowSwipe = Date.now();',
                '                const _stNeedCloneSwipe = isFinal || !_stPrevSwInfo || (_stNowSwipe - (this._stLastExtraCloneAt || 0) >= 1000);',
                '                if (_stNeedCloneSwipe) this._stLastExtraCloneAt = _stNowSwipe;',
                '                chat[messageId].swipes[_stSwId] = processedText;',
                '                chat[messageId].swipe_info[_stSwId] = {',
                "                    'send_date': chat[messageId].send_date,",
                "                    'gen_started': chat[messageId].gen_started,",
                "                    'gen_finished': chat[messageId].gen_finished,",
                "                    'extra': _stNeedCloneSwipe ? structuredClone(chat[messageId].extra) : (_stPrevSwInfo.extra ?? {}),",
                '                };',
                '            }',
            ].join('\n');
            if (out.includes(oldSwipeClone)) {
                out = out.replace(oldSwipeClone, () => newSwipeClone);
                didChange = true;
            }

            const oldCallFirstSwipe = '            this.setFirstSwipe(messageId);';
            if (out.includes(oldCallFirstSwipe)) {
                out = out.replace(oldCallFirstSwipe, () => '            this.setFirstSwipe(messageId, Boolean(isFinal));');
                didChange = true;
            }

            const oldSetFirstSwipe = [
                '    setFirstSwipe(messageId) {',
                "        if (this.type !== 'swipe' && this.type !== 'impersonate') {",
                '            if (Array.isArray(chat[messageId].swipes) && chat[messageId].swipes.length === 1 && chat[messageId].swipe_id === 0) {',
                '                chat[messageId].swipes[0] = chat[messageId].mes;',
                '                chat[messageId].swipe_info[0] = {',
                "                    'send_date': chat[messageId].send_date,",
                "                    'gen_started': chat[messageId].gen_started,",
                "                    'gen_finished': chat[messageId].gen_finished,",
                "                    'extra': structuredClone(chat[messageId].extra),",
                '                };',
                '            }',
                '        }',
                '    }',
            ].join('\n');
            const newSetFirstSwipe = [
                '    setFirstSwipe(messageId, isFinal = true) {',
                "        if (this.type !== 'swipe' && this.type !== 'impersonate') {",
                '            if (Array.isArray(chat[messageId].swipes) && chat[messageId].swipes.length === 1 && chat[messageId].swipe_id === 0) {',
                '                const _stPrevFirst = chat[messageId].swipe_info[0];',
                '                const _stNowFirst = Date.now();',
                '                const _stNeedCloneFirst = isFinal || !_stPrevFirst || (_stNowFirst - (this._stLastFirstCloneAt || 0) >= 1000);',
                '                if (_stNeedCloneFirst) this._stLastFirstCloneAt = _stNowFirst;',
                '                chat[messageId].swipes[0] = chat[messageId].mes;',
                '                chat[messageId].swipe_info[0] = {',
                "                    'send_date': chat[messageId].send_date,",
                "                    'gen_started': chat[messageId].gen_started,",
                "                    'gen_finished': chat[messageId].gen_finished,",
                "                    'extra': _stNeedCloneFirst ? structuredClone(chat[messageId].extra) : (_stPrevFirst.extra ?? {}),",
                '                };',
                '            }',
                '        }',
                '    }',
            ].join('\n');
            if (out.includes(oldSetFirstSwipe)) {
                out = out.replace(oldSetFirstSwipe, () => newSetFirstSwipe);
                didChange = true;
            }

            const oldSw = '            const sw = new Stopwatch(1000 / power_user.streaming_fps);';
            const newSw = [
                '            const _stBaseStreamInterval = 1000 / power_user.streaming_fps;',
                '            const sw = new Stopwatch(_stBaseStreamInterval);',
            ].join('\n');
            const oldTick = '                await sw.tick(async () => await this.onProgressStreaming(this.messageId, this.continueMessage + text));';
            const newTick = [
                '                await sw.tick(async () => {',
                '                    const _stRenderT0 = performance.now();',
                '                    await this.onProgressStreaming(this.messageId, this.continueMessage + text);',
                '                    const _stRenderDt = performance.now() - _stRenderT0;',
                '                    sw.interval = _stRenderDt > 16 ? Math.max(_stBaseStreamInterval, Math.min(90, Math.round(_stRenderDt * 1.5))) : _stBaseStreamInterval;',
                '                });',
            ].join('\n');
            if (out.includes(oldSw) && out.includes(oldTick)) {
                out = out.replace(oldSw, () => newSw);
                out = out.replace(oldTick, () => newTick);
                didChange = true;
            }
        } else if (out.includes('Math.min(250, Math.round(_stRenderDt * 1.8))')) {
            out = out.replace(
                'sw.interval = _stRenderDt > 12 ? Math.max(_stBaseStreamInterval, Math.min(250, Math.round(_stRenderDt * 1.8))) : _stBaseStreamInterval;',
                () => 'sw.interval = _stRenderDt > 16 ? Math.max(_stBaseStreamInterval, Math.min(90, Math.round(_stRenderDt * 1.5))) : _stBaseStreamInterval;',
            );
            didChange = true;
        }

        if (!out.includes('_stSvgTextCache')) {
            const oldInsertSvg = [
                'function insertSVGIcon(mes, extra) {',
                "    const apiName = extra?.api || '';",
                '',
                '    if (!apiName) {',
                '        return;',
                '    }',
                '',
                '    const insertOrReplaceSVG = (image, className, targetSelector, insertBefore) => {',
                '        image.onload = async function () {',
                '            let existingSVG = insertBefore ? mes.find(targetSelector).prev(`.${className}`) : mes.find(targetSelector).next(`.${className}`);',
                '            if (existingSVG.length) {',
                '                existingSVG.replaceWith(image);',
                '            } else {',
                '                if (insertBefore) mes.find(targetSelector).before(image);',
                '                else mes.find(targetSelector).after(image);',
                '            }',
                '            await SVGInject(image);',
                '        };',
                '    };',
                '',
                '    const insertIcon = (className, targetSelector, insertBefore) => {',
                '        const image = createModelIcon(apiName, extra?.model);',
                '        image.classList.add(className);',
                '        insertOrReplaceSVG(image, className, targetSelector, insertBefore);',
                '    };',
                '',
                "    insertIcon('timestamp-icon', '.timestamp');",
                "    insertIcon('thinking-icon', '.mes_reasoning_header_title', true);",
                '}',
            ].join('\n');
            const newInsertSvg = [
                'const _stSvgIconHelper = _stCreateSvgIconInjector();',
                'const _stSvgTextCache = _stSvgIconHelper.cache;',
                'function insertSVGIcon(mes, extra) {',
                '    return _stSvgIconHelper.insertSvgIcon(mes, extra, { createModelIcon, svgInject: SVGInject });',
                '}',
            ].join('\n');
            if (out.includes(oldInsertSvg)) {
                out = out.replace(oldInsertSvg, () => newInsertSvg);
                didChange = true;
            }
        }

        if (!out.includes('_stInstantDrawerSwitch')) {
            const oldNavDelay = [
                '        if ($openDrawers.length && animation_duration) {',
                '            await delay(animation_duration);',
                '        }',
            ].join('\n');
            if (out.includes(oldNavDelay)) {
                const newNavDelay = [
                    '        // [ST-LagFix v5.0.0] _stInstantDrawerSwitch',
                    "        if ($openDrawers.length && animation_duration && !document.documentElement.classList.contains('st-smooth-gpu')) {",
                    '            await delay(animation_duration);',
                    '        }',
                ].join('\n');
                out = out.replace(oldNavDelay, () => newNavDelay);
                didChange = true;
            }
        }

        if (!out.includes('_stInstantExtraBtns')) {
            const oldExtraBtn = [
                "    $(document).on('click', '.extraMesButtonsHint', function (e) {",
                '        const $hint = $(e.target);',
                "        const $buttons = $hint.siblings('.extraMesButtons');",
            ].join('\n');
            if (out.includes(oldExtraBtn)) {
                const newExtraBtn = [
                    "    $(document).on('click', '.extraMesButtonsHint', function (e) {",
                    '        const $hint = $(e.target);',
                    "        const $buttons = $hint.siblings('.extraMesButtons');",
                    '        // [ST-LagFix v5.0.0] _stInstantExtraBtns',
                    "        if (document.documentElement.classList.contains('st-smooth-gpu')) {",
                    '            $hint.hide();',
                    "            $buttons.addClass('visible').css({ opacity: 1, display: 'flex' });",
                    '            return;',
                    '        }',
                ].join('\n');
                out = out.replace(oldExtraBtn, () => newExtraBtn);
                didChange = true;
            }
        }

        if (!out.includes('_stChatFrag')) {
            const oldPreviewLine = "            template.find('.select_chat_block_mes').text(chat.preview_message);";
            const oldPreviewLineV120 = [
                "            template.find('.select_chat_block_mes')",
                '                .text(chat.is_empty ? t`No messages, only chat details` : chat.preview_message)',
                "                .toggleClass('empty_chat_preview', !!chat.is_empty);",
            ].join('\n');
            const makeDisplayChatsLoop = (previewLine) => [
                '        for (const chat of filteredData) {',
                '            const isSelected = currentChat === chat.file_name;',
                "            const template = $('#past_chat_template .select_chat_block_wrapper').clone();",
                "            template.find('.select_chat_block').attr('file_name', chat.file_name);",
                "            template.find('.avatar img').attr('src', avatarImg);",
                "            template.find('.select_chat_block_filename').text(chat.file_name);",
                "            template.find('.chat_file_size').text(`(${chat.file_size},`);",
                "            template.find('.chat_messages_num').text(`${chat.message_count} 💬)`);",
                previewLine,
                "            template.find('.PastChat_cross').attr('file_name', chat.file_name);",
                "            template.find('.chat_messages_date').text(timestampToMoment(chat.last_mes).format('lll'));",
                '',
                '            if (isSelected) {',
                "                template.find('.select_chat_block').attr('highlight', String(true));",
                '            }',
                '',
                "            $('#select_chat_div').append(template);",
                '',
                '            if (Array.isArray(highlightNames) && highlightNames.includes(chat.file_name)) {',
                '                const templateOffset = template.offset().top - template.parent().offset().top;',
                "                $('#select_chat_div').scrollTop(templateOffset);",
                '                flashHighlight(template, debounce_timeout.extended);',
                '            }',
                '        }',
            ].join('\n');
            const oldDisplayChatsLoop = makeDisplayChatsLoop(oldPreviewLine);
            const oldDisplayChatsLoopV120 = makeDisplayChatsLoop(oldPreviewLineV120);
            const useV120DisplayChats = out.includes(oldDisplayChatsLoopV120);
            const newDisplayChatsLoop = [
                '        const _stChatFrag = document.createDocumentFragment();',
                '        const _stHighlighted = [];',
                "        const _stTplEl = document.querySelector('#past_chat_template .select_chat_block_wrapper');",
                '        for (const chat of filteredData) {',
                '            const isSelected = currentChat === chat.file_name;',
                "            const template = _stTplEl ? $(_stTplEl.cloneNode(true)) : $('#past_chat_template .select_chat_block_wrapper').clone();",
                "            template.find('.select_chat_block').attr('file_name', chat.file_name);",
                "            template.find('.avatar img').attr('src', avatarImg);",
                "            template.find('.select_chat_block_filename').text(chat.file_name);",
                "            template.find('.chat_file_size').text(`(${chat.file_size},`);",
                "            template.find('.chat_messages_num').text(`${chat.message_count} 💬)`);",
                useV120DisplayChats ? oldPreviewLineV120 : oldPreviewLine,
                "            template.find('.PastChat_cross').attr('file_name', chat.file_name);",
                "            template.find('.chat_messages_date').text(timestampToMoment(chat.last_mes).format('lll'));",
                '            if (isSelected) {',
                "                template.find('.select_chat_block').attr('highlight', String(true));",
                '            }',
                '            if (template[0]) _stChatFrag.appendChild(template[0]);',
                '            if (Array.isArray(highlightNames) && highlightNames.includes(chat.file_name)) {',
                '                _stHighlighted.push(template);',
                '            }',
                '        }',
                "        const _stChatListEl = document.getElementById('select_chat_div');",
                '        if (_stChatListEl) _stChatListEl.appendChild(_stChatFrag);',
                '        for (let _hi = 0; _hi < _stHighlighted.length; _hi++) {',
                '            const _hl = _stHighlighted[_hi];',
                '            if (_hi === 0 && _hl[0] && _stChatListEl) {',
                '                _stChatListEl.scrollTop = Math.max(0, _hl[0].offsetTop - _stChatListEl.offsetTop);',
                '            }',
                '            flashHighlight(_hl, debounce_timeout.extended);',
                '        }',
            ].join('\n');
            if (useV120DisplayChats) {
                out = out.replace(oldDisplayChatsLoopV120, () => newDisplayChatsLoop);
                didChange = true;
            } else if (out.includes(oldDisplayChatsLoop)) {
                out = out.replace(oldDisplayChatsLoop, () => newDisplayChatsLoop);
                didChange = true;
            }
        }

        if (!out.includes('_stPopperNoScroll')) {
            const oldPoppers = [
                "let optionsPopper = Popper.createPopper(document.getElementById('options_button'), document.getElementById('options'), {",
                "    placement: 'top-start',",
                '});',
                "let exportPopper = Popper.createPopper(document.getElementById('export_button'), document.getElementById('export_format_popup'), {",
                "    placement: 'left',",
                '});',
            ].join('\n');
            if (out.includes(oldPoppers)) {
                const newPoppers = [
                    '// [ST-LagFix v5.1.0] _stPopperNoScroll',
                    "let optionsPopper = Popper.createPopper(document.getElementById('options_button'), document.getElementById('options'), {",
                    "    placement: 'top-start',",
                    "    modifiers: [{ name: 'eventListeners', options: { scroll: false } }],",
                    '});',
                    "let exportPopper = Popper.createPopper(document.getElementById('export_button'), document.getElementById('export_format_popup'), {",
                    "    placement: 'left',",
                    "    modifiers: [{ name: 'eventListeners', options: { scroll: false } }],",
                    '});',
                ].join('\n');
                out = out.replace(oldPoppers, () => newPoppers);
                didChange = true;
            }
        }

        if (!out.includes('_stRawSettingsObjV6')) {
            const oldLazyBody = '        body: JSON.stringify({ st_lazy_openai: true }),';
            const oldPlainBody = '        body: JSON.stringify({}),';
            if (out.includes(oldLazyBody)) {
                out = out.replace(oldLazyBody, '        body: JSON.stringify({ st_lazy_openai: true, st_raw_settings_obj: true }),');
                didChange = true;
            } else if (out.includes(oldPlainBody) && out.includes('export async function getSettings(initLoaderHandle = null)')) {
                out = out.replace(oldPlainBody, '        body: JSON.stringify({ st_raw_settings_obj: true }),');
                didChange = true;
            }
            const oldSettingsParse = "    const data = await response.json();\n    if (data.result != 'file not find' && data.settings) {\n        settings = JSON.parse(data.settings);";
            const newSettingsParse = "    const data = await response.json();\n    // [ST-LagFix v6.0.0] _stRawSettingsObjV6\n    if (data.result != 'file not find' && (data.settings_obj || data.settings)) {\n        settings = data.settings_obj || JSON.parse(data.settings);";
            if (out.includes(oldSettingsParse)) {
                out = out.replace(oldSettingsParse, newSettingsParse);
                didChange = true;
            }
        }

        if (out.includes('export async function getSettings(')) {
            const getSettingsFn = findFunctionBlock(out, 'getSettings');
            const getSetHdrRe = /^([ \t]*)headers:\s*getRequestHeaders\(\),/m;
            if (getSettingsFn && !getSettingsFn.bodyText.includes('X-ST-Mobile-Hydrate') && getSetHdrRe.test(getSettingsFn.bodyText)) {
                const mobileHydrateExpr = "(() => { try { if (typeof localStorage !== 'undefined') { if (localStorage?.getItem?.('st_sb_mobile_hydrate_v1') === 'off') return false; const _p = JSON.parse(localStorage?.getItem?.('st_speedboost_prefs_v2') || '{}'); if (_p?.iosThinClient === 'off' || _p?.iosThinClientMode === 'off') return false; } } catch {} return globalThis.__ST_IOS_THIN_CLIENT__ === true || (typeof navigator !== 'undefined' && typeof location !== 'undefined' && (/iPhone|iPad|iPod|Android|Mobile/i.test(navigator?.userAgent || '') || (navigator?.platform === 'MacIntel' && (navigator?.maxTouchPoints || 0) > 1)) && Boolean(location?.hostname) && !/^(?:127\\.0\\.0\\.1|localhost|::1|\\[::1\\])$/i.test(location.hostname)); })()";
                const updatedBody = getSettingsFn.bodyText.replace(
                    getSetHdrRe,
                    (_, indent) => `${indent}headers: (${mobileHydrateExpr}) ? { ...getRequestHeaders(), 'X-ST-Mobile-Hydrate': '1' } : getRequestHeaders(),`,
                );
                out = out.slice(0, getSettingsFn.bodyStart) + updatedBody + out.slice(getSettingsFn.bodyEnd);
                didChange = true;
            } else if (getSettingsFn && getSettingsFn.bodyText.includes("if (_p?.iosThinClientMode === 'off') return false;")) {
                const updatedBody = getSettingsFn.bodyText.replace(
                    "if (_p?.iosThinClientMode === 'off') return false;",
                    () => "if (_p?.iosThinClient === 'off' || _p?.iosThinClientMode === 'off') return false;",
                );
                out = out.slice(0, getSettingsFn.bodyStart) + updatedBody + out.slice(getSettingsFn.bodyEnd);
                didChange = true;
            }
        }

        if (!out.includes('_stFastMsgFmtV6')) {
            const msgFmtDecl = 'export function messageFormatting(';
            const oldMsgFmtBody = [
                '    if (!isSystem) {',
                '        // Save double quotes in tags as a special character to prevent them from being encoded',
                '        if (!power_user.encode_tags) {',
                '            mes = mes.replace(/<([^>]+)>/g, function (_, contents) {',
                "                return '<' + contents.replace(/\"/g, '\\ufffe') + '>';",
                '            });',
                '        }',
                '',
                '        mes = mes.replace(',
                '            /<style>[\\s\\S]*?<\\/style>|```[\\s\\S]*?```|~~~[\\s\\S]*?~~~|``[\\s\\S]*?``|`[\\s\\S]*?`|(".*?")|(\\u201C.*?\\u201D)|(\\u00AB.*?\\u00BB)|(\\u300C.*?\\u300D)|(\\u300E.*?\\u300F)|(\\uFF02.*?\\uFF02)/gim,',
                '            function (match, p1, p2, p3, p4, p5, p6) {',
                '                if (p1) {',
                '                    // English double quotes',
                '                    return `<q>"${p1.slice(1, -1)}"</q>`;',
                '                } else if (p2) {',
                '                    // Curly double quotes “ ”',
                '                    return `<q>“${p2.slice(1, -1)}”</q>`;',
                '                } else if (p3) {',
                '                    // Guillemets « »',
                '                    return `<q>«${p3.slice(1, -1)}»</q>`;',
                '                } else if (p4) {',
                '                    // Corner brackets 「 」',
                '                    return `<q>「${p4.slice(1, -1)}」</q>`;',
                '                } else if (p5) {',
                '                    // White corner brackets 『 』',
                '                    return `<q>『${p5.slice(1, -1)}』</q>`;',
                '                } else if (p6) {',
                '                    // Fullwidth quotes ＂ ＂',
                '                    return `<q>＂${p6.slice(1, -1)}＂</q>`;',
                '                } else {',
                '                    // Return the original match if no quotes are found',
                '                    return match;',
                '                }',
                '            },',
                '        );',
                '',
                '        // Restore double quotes in tags',
                '        if (!power_user.encode_tags) {',
                "            mes = mes.replace(/\\ufffe/g, '\"');",
                '        }',
                '',
                "        mes = mes.replaceAll('\\\\begin{align*}', '$$');",
                "        mes = mes.replaceAll('\\\\end{align*}', '$$');",
                '        mes = converter.makeHtml(mes);',
                '',
                '        mes = mes.replace(/<code(.*)>[\\s\\S]*?<\\/code>/g, function (match) {',
                '            // Firefox creates extra newlines from <br>s in code blocks, so we replace them before converting newlines to <br>s.',
                "            return match.replace(/\\n/gm, '\\u0000');",
                '        });',
                "        mes = mes.replace(/\\u0000/g, '\\n'); // Restore converted newlines",
                '        mes = mes.trim();',
                '',
                '        mes = mes.replace(/<code(.*)>[\\s\\S]*?<\\/code>/g, function (match) {',
                "            return match.replace(/&amp;/g, '&');",
                '        });',
                '',
                '        mes = MessageFormatter.runStage(MessageFormatter.stage.AFTER_MARKDOWN, mes,',
                '            { ch_name, isSystem, isUser, messageId, isReasoning },',
                '        );',
                '    }',
                '',
                '    if (!power_user.allow_name2_display && ch_name && !isUser && !isSystem) {',
                "        mes = mes.replace(new RegExp(`(^|\\n)${escapeRegex(ch_name)}:`, 'g'), '$1');",
                '    }',
                '',
                '    /** @type {DOMPurify.Config} */',
                '    const config = {',
                '        RETURN_DOM: false,',
                '        RETURN_DOM_FRAGMENT: false,',
                '        RETURN_TRUSTED_TYPE: false,',
                '        MESSAGE_SANITIZE: true,',
                "        ADD_TAGS: ['custom-style'],",
                '        ...sanitizerOverrides,',
                '    };',
                '    mes = encodeStyleTags(mes);',
                '    mes = DOMPurify.sanitize(mes, config);',
                "    mes = decodeStyleTags(mes, { prefix: '.mes_text ' });",
            ].join('\n');
            const newMsgFmtBody = [
                '    // [ST-LagFix v6.0.0] _stFastMsgFmtV6',
                '    if (!isSystem) {',
                '        if (_ST_QUOTE_TEST_RE.test(mes)) {',
                "            const _stHasTagQuotes = !power_user.encode_tags && mes.includes('<') && mes.includes('\"');",
                '            if (_stHasTagQuotes) {',
                '                mes = mes.replace(/<([^>]+)>/g, function (_, contents) {',
                "                    return '<' + contents.replace(/\"/g, '\\ufffe') + '>';",
                '                });',
                '            }',
                '            mes = mes.replace(',
                '                /<style>[\\s\\S]*?<\\/style>|```[\\s\\S]*?```|~~~[\\s\\S]*?~~~|``[\\s\\S]*?``|`[\\s\\S]*?`|(".*?")|(\\u201C.*?\\u201D)|(\\u00AB.*?\\u00BB)|(\\u300C.*?\\u300D)|(\\u300E.*?\\u300F)|(\\uFF02.*?\\uFF02)/gim,',
                '                function (match, p1, p2, p3, p4, p5, p6) {',
                '                    if (p1) return `<q>"${p1.slice(1, -1)}"</q>`;',
                '                    if (p2) return `<q>“${p2.slice(1, -1)}”</q>`;',
                '                    if (p3) return `<q>«${p3.slice(1, -1)}»</q>`;',
                '                    if (p4) return `<q>「${p4.slice(1, -1)}」</q>`;',
                '                    if (p5) return `<q>『${p5.slice(1, -1)}』</q>`;',
                '                    if (p6) return `<q>＂${p6.slice(1, -1)}＂</q>`;',
                '                    return match;',
                '                },',
                '            );',
                '            if (_stHasTagQuotes) {',
                "                mes = mes.replace(/\\ufffe/g, '\"');",
                '            }',
                '        }',
                "        if (mes.includes('{align*}')) {",
                "            mes = mes.replaceAll('\\\\begin{align*}', '$$');",
                "            mes = mes.replaceAll('\\\\end{align*}', '$$');",
                '        }',
                '        mes = converter.makeHtml(mes);',
                "        if (mes.includes('<code')) {",
                '            mes = mes.replace(/<code(.*)>[\\s\\S]*?<\\/code>/g, function (match) {',
                "                return match.replace(/\\n/gm, '\\u0000');",
                '            });',
                "            if (mes.includes('\\u0000')) mes = mes.replace(/\\u0000/g, '\\n');",
                '        }',
                '        mes = mes.trim();',
                "        if (mes.includes('<code') && mes.includes('&amp;')) {",
                '            mes = mes.replace(/<code(.*)>[\\s\\S]*?<\\/code>/g, function (match) {',
                "                return match.replace(/&amp;/g, '&');",
                '            });',
                '        }',
                '        mes = MessageFormatter.runStage(MessageFormatter.stage.AFTER_MARKDOWN, mes,',
                '            { ch_name, isSystem, isUser, messageId, isReasoning },',
                '        );',
                '    }',
                '',
                '    if (!power_user.allow_name2_display && ch_name && !isUser && !isSystem) {',
                "        mes = mes.replace(new RegExp(`(^|\\n)${escapeRegex(ch_name)}:`, 'g'), '$1');",
                '    }',
                '',
                '    /** @type {DOMPurify.Config} */',
                '    const config = {',
                '        RETURN_DOM: false,',
                '        RETURN_DOM_FRAGMENT: false,',
                '        RETURN_TRUSTED_TYPE: false,',
                '        MESSAGE_SANITIZE: true,',
                "        ADD_TAGS: ['custom-style'],",
                '        ...sanitizerOverrides,',
                '    };',
                '    const _stHasStyle = /<style/i.test(mes);',
                '    if (_stHasStyle) mes = encodeStyleTags(mes);',
                '    mes = DOMPurify.sanitize(mes, config);',
                "    if (_stHasStyle || /<custom-style/i.test(mes)) mes = decodeStyleTags(mes, { prefix: '.mes_text ' });",
            ].join('\n');
            const oldAfterMdBlock = [
                '',
                '        mes = MessageFormatter.runStage(MessageFormatter.stage.AFTER_MARKDOWN, mes,',
                '            { ch_name, isSystem, isUser, messageId, isReasoning },',
                '        );',
            ].join('\n');
            const newAfterMdBlock = [
                '        mes = MessageFormatter.runStage(MessageFormatter.stage.AFTER_MARKDOWN, mes,',
                '            { ch_name, isSystem, isUser, messageId, isReasoning },',
                '        );',
            ].join('\n');
            const oldMsgFmtBodyPre119 = oldMsgFmtBody.replace(`${oldAfterMdBlock}\n`, '');
            const newMsgFmtBodyPre119 = newMsgFmtBody.replace(`${newAfterMdBlock}\n`, '');
            if (out.includes(msgFmtDecl) && (out.includes(oldMsgFmtBody) || out.includes(oldMsgFmtBodyPre119))) {
                if (!out.includes('const _ST_QUOTE_TEST_RE =')) {
                    out = out.replace(msgFmtDecl, `const _ST_QUOTE_TEST_RE = /["\\u201C\\u00AB\\u300C\\u300E\\uFF02]/;\n${msgFmtDecl}`);
                }
                if (out.includes(oldMsgFmtBody)) {
                    out = out.replace(oldMsgFmtBody, () => newMsgFmtBody);
                } else {
                    out = out.replace(oldMsgFmtBodyPre119, () => newMsgFmtBodyPre119);
                }
                didChange = true;
            }
        }

        if (!out.includes('_stFormatFragmentV13')) {
            const msgFmtDeclRe = /export function messageFormatting\([^)]*\)\s*\{/;
            const declMatch = out.match(msgFmtDeclRe);
            if (declMatch && declMatch.index !== undefined) {
                const bodyStart = declMatch.index + declMatch[0].length;
                const patchedSanitizeBlock = [
                    '    const _stHasStyle = /<style/i.test(mes);',
                    '    if (_stHasStyle) mes = encodeStyleTags(mes);',
                    '    mes = DOMPurify.sanitize(mes, config);',
                    "    if (_stHasStyle || /<custom-style/i.test(mes)) mes = decodeStyleTags(mes, { prefix: '.mes_text ' });",
                ].join('\n');
                const vanillaSanitizeBlock = [
                    '    mes = encodeStyleTags(mes);',
                    '    mes = DOMPurify.sanitize(mes, config);',
                    "    mes = decodeStyleTags(mes, { prefix: '.mes_text ' });",
                ].join('\n');
                const v13SanitizeBlock = [
                    '    const _stHasStyle = /<style/i.test(mes);',
                    '    if (_stHasStyle) mes = encodeStyleTags(mes);',
                    '    if (_stReturnFrag && !_stHasStyle && !/<custom-style/i.test(mes)) {',
                    '        return DOMPurify.sanitize(mes, { ...config, RETURN_DOM: false, RETURN_DOM_FRAGMENT: true, RETURN_TRUSTED_TYPE: false });',
                    '    }',
                    '    mes = DOMPurify.sanitize(mes, config);',
                    "    if (_stHasStyle || /<custom-style/i.test(mes)) mes = decodeStyleTags(mes, { prefix: '.mes_text ' });",
                ].join('\n');
                const tail = out.slice(bodyStart);
                const targetBlock = tail.includes(patchedSanitizeBlock)
                    ? patchedSanitizeBlock
                    : (tail.includes(vanillaSanitizeBlock) ? vanillaSanitizeBlock : null);
                if (targetBlock) {
                    const fragHelperDecl = [
                        '// [ST-LagFix v13.0.0] _stFormatFragmentV13',
                        'let _stFmtWantFragment = false;',
                        'export function _stMessageFormattingToFragment(mes, ch_name, isSystem, isUser, messageId, sanitizerOverrides = {}, isReasoning = false) {',
                        "    if (typeof DOMPurify === 'undefined' || typeof DOMPurify.sanitize !== 'function') return null;",
                        "    if (typeof mes === 'string' && /<style\\b|<custom-style\\b/i.test(mes)) return null;",
                        '    const prev = _stFmtWantFragment;',
                        '    _stFmtWantFragment = true;',
                        '    try {',
                        '        const res = messageFormatting(mes, ch_name, isSystem, isUser, messageId, sanitizerOverrides, isReasoning);',
                        "        return res && typeof res === 'object' && res.nodeType === 11 ? res : null;",
                        '    } finally {',
                        '        _stFmtWantFragment = prev;',
                        '    }',
                        '}',
                        '',
                    ].join('\n');
                    const nextTail = `\n    const _stReturnFrag = _stFmtWantFragment;\n    _stFmtWantFragment = false;${tail.replace(targetBlock, () => v13SanitizeBlock)}`;
                    out = out.slice(0, declMatch.index) + fragHelperDecl + declMatch[0] + nextTail;
                    didChange = true;
                }
            }
        }

        if (!out.includes('_stCharFragV6')) {
            const oldCharLoop = [
                '            let displayCount = 0;',
                '            for (const i of data) {',
                '                switch (i.type) {',
                "                    case 'character':",
                '                        $(listId).append(getCharacterBlock(i.item, i.id));',
                '                        displayCount++;',
                '                        break;',
                "                    case 'group':",
                '                        $(listId).append(getGroupBlock(i.item));',
                '                        displayCount++;',
                '                        break;',
                "                    case 'tag':",
                '                        $(listId).append(getTagBlock(i.item, i.entities, i.hidden, i.isUseless));',
                '                        break;',
                '                }',
                '            }',
            ].join('\n');
            const newCharLoop = [
                '            // [ST-LagFix v6.0.0] _stCharFragV6',
                '            let displayCount = 0;',
                '            const _stCharFrag = document.createDocumentFragment();',
                '            for (const i of data) {',
                '                let _stBlock = null;',
                '                switch (i.type) {',
                "                    case 'character':",
                '                        _stBlock = getCharacterBlock(i.item, i.id);',
                '                        displayCount++;',
                '                        break;',
                "                    case 'group':",
                '                        _stBlock = getGroupBlock(i.item);',
                '                        displayCount++;',
                '                        break;',
                "                    case 'tag':",
                '                        _stBlock = getTagBlock(i.item, i.entities, i.hidden, i.isUseless);',
                '                        break;',
                '                }',
                '                if (_stBlock) {',
                '                    if (_stBlock instanceof Node) _stCharFrag.appendChild(_stBlock);',
                "                    else if (typeof _stBlock.length === 'number') {",
                '                        for (let _k = 0; _k < _stBlock.length; _k++) {',
                '                            if (_stBlock[_k] instanceof Node) _stCharFrag.appendChild(_stBlock[_k]);',
                '                        }',
                '                    }',
                '                }',
                '            }',
                '            const _stListEl = $(listId)[0];',
                '            if (_stListEl && _stCharFrag.childNodes.length) _stListEl.appendChild(_stCharFrag);',
            ].join('\n');
            if (out.includes(oldCharLoop)) {
                out = out.replace(oldCharLoop, () => newCharLoop);
                didChange = true;
            }
        }

        if (!out.includes('_stProgressivePrintV7')) {
            const oldRedisplayLoop = `    if (messages.length > 0) {\n        const newMessageElements = messages.map((message, offset) => {\n            const i = startIndex + offset;\n            const messageElement = updateMessageElement(message, { messageId: i });\n\n            return messageElement[0];\n        });`;
            const v62RedisplayLoop = `    if (messages.length > 0) {\n        // [ST-LagFix v6.2.0] _stProgressivePrintV62\n        const newMessageElements = new Array(messages.length);\n        let _stPrT0 = performance.now();\n        for (let offset = 0; offset < messages.length; offset++) {\n            const i = startIndex + offset;\n            const messageElement = updateMessageElement(messages[offset], { messageId: i });\n            newMessageElements[offset] = messageElement[0];\n            if (messages.length > 2 && offset + 1 < messages.length && performance.now() - _stPrT0 > 14) {\n                await new Promise((r) => setTimeout(r, 0));\n                _stPrT0 = performance.now();\n            }\n        }`;
            const newRedisplayLoop = `    if (messages.length > 0) {\n        // [ST-LagFix v7.0.0] _stProgressivePrintV7 + _stProgressivePrintV62 + _stProgressivePrintYieldV13\n        const newMessageElements = new Array(messages.length);\n        let _stPrT0 = performance.now();\n        const _stYieldFallback = () => {\n            if (typeof MessageChannel === 'function') {\n                try {\n                    const ch = new MessageChannel();\n                    return new Promise((r) => {\n                        ch.port1.onmessage = () => { ch.port1.onmessage = null; try { ch.port1.close(); } catch {} try { ch.port2.close(); } catch {} r(undefined); };\n                        try { ch.port2.postMessage(null); } catch { ch.port1.onmessage = null; try { ch.port1.close(); } catch {} try { ch.port2.close(); } catch {} setTimeout(r, 0); }\n                    });\n                } catch {}\n            }\n            return new Promise((r) => setTimeout(r, 0));\n        };\n        const _stYield = () => {\n            if (typeof scheduler !== 'undefined' && typeof scheduler.yield === 'function') {\n                try { return Promise.resolve(scheduler.yield()).catch(() => _stYieldFallback()); } catch {}\n            }\n            return _stYieldFallback();\n        };\n        // [ST-LagFix v13.1.0] _stRenderGenGuardV131\n        const _stGenHost = typeof globalThis !== 'undefined' ? globalThis : {};\n        const _stMyGen = (_stGenHost._stRenderGenV131 = (Number(_stGenHost._stRenderGenV131) || 0) + 1);\n        const _stLoadCnt0 = typeof chatLoadCount === 'number' ? chatLoadCount : -1;\n        const _stChid0 = typeof this_chid !== 'undefined' ? this_chid : null;\n        const _stGrp0 = typeof selected_group !== 'undefined' ? selected_group : null;\n        const _stFirstMsg0 = messages[0];\n        const _stUsingGlobal = typeof chat !== 'undefined' && targetChat === chat;\n        const _stIsStale = () => (\n            _stGenHost._stRenderGenV131 !== _stMyGen\n            || (typeof chatLoadCount === 'number' && _stLoadCnt0 !== chatLoadCount)\n            || (typeof this_chid !== 'undefined' && _stChid0 !== this_chid)\n            || (typeof selected_group !== 'undefined' && _stGrp0 !== selected_group)\n            || (_stUsingGlobal && _stFirstMsg0 !== undefined && targetChat[startIndex] !== _stFirstMsg0)\n        );\n        for (let offset = 0; offset < messages.length; offset++) {\n            const i = startIndex + offset;\n            const messageElement = updateMessageElement(messages[offset], { messageId: i });\n            newMessageElements[offset] = messageElement[0];\n            if (messages.length > 2 && offset + 1 < messages.length && performance.now() - _stPrT0 > 6) {\n                await _stYield();\n                if (_stIsStale()) return;\n                _stPrT0 = performance.now();\n            }\n        }\n        if (_stIsStale()) return;`;
            if (out.includes(v62RedisplayLoop)) {
                out = out.replace(v62RedisplayLoop, () => newRedisplayLoop);
                didChange = true;
            } else if (out.includes(oldRedisplayLoop)) {
                out = out.replace(oldRedisplayLoop, () => newRedisplayLoop);
                didChange = true;
            }
        } else if (!out.includes('_stProgressivePrintYieldV13')) {
            const legacyYieldLine = "        const _stYield = typeof scheduler !== 'undefined' && typeof scheduler.yield === 'function' ? () => scheduler.yield() : () => new Promise((r) => setTimeout(r, 0));";
            const hardenedYieldBlock = [
                '        // [ST-LagFix v13.0.0] _stProgressivePrintYieldV13',
                '        const _stYieldFallback = () => {',
                "            if (typeof MessageChannel === 'function') {",
                '                try {',
                '                    const ch = new MessageChannel();',
                '                    return new Promise((r) => {',
                '                        ch.port1.onmessage = () => { ch.port1.onmessage = null; try { ch.port1.close(); } catch {} try { ch.port2.close(); } catch {} r(undefined); };',
                '                        try { ch.port2.postMessage(null); } catch { ch.port1.onmessage = null; try { ch.port1.close(); } catch {} try { ch.port2.close(); } catch {} setTimeout(r, 0); }',
                '                    });',
                '                } catch {}',
                '            }',
                '            return new Promise((r) => setTimeout(r, 0));',
                '        };',
                '        const _stYield = () => {',
                "            if (typeof scheduler !== 'undefined' && typeof scheduler.yield === 'function') {",
                '                try { return Promise.resolve(scheduler.yield()).catch(() => _stYieldFallback()); } catch {}',
                '            }',
                '            return _stYieldFallback();',
                '        };',
            ].join('\n');
            if (out.includes(legacyYieldLine)) {
                out = out.replace(legacyYieldLine, () => hardenedYieldBlock);
                didChange = true;
            }
        }

        if (out.includes('_stProgressivePrintV7') && !out.includes('_stRenderGenGuardV131')) {
            const oldPrintLoop = [
                '        for (let offset = 0; offset < messages.length; offset++) {',
                '            const i = startIndex + offset;',
                '            const messageElement = updateMessageElement(messages[offset], { messageId: i });',
                '            newMessageElements[offset] = messageElement[0];',
                '            if (messages.length > 2 && offset + 1 < messages.length && performance.now() - _stPrT0 > 6) {',
                '                await _stYield();',
                '                _stPrT0 = performance.now();',
                '            }',
                '        }',
            ].join('\n');
            const guardedPrintLoop = [
                '        // [ST-LagFix v13.1.0] _stRenderGenGuardV131',
                "        const _stGenHost = typeof globalThis !== 'undefined' ? globalThis : {};",
                '        const _stMyGen = (_stGenHost._stRenderGenV131 = (Number(_stGenHost._stRenderGenV131) || 0) + 1);',
                "        const _stLoadCnt0 = typeof chatLoadCount === 'number' ? chatLoadCount : -1;",
                "        const _stChid0 = typeof this_chid !== 'undefined' ? this_chid : null;",
                "        const _stGrp0 = typeof selected_group !== 'undefined' ? selected_group : null;",
                '        const _stFirstMsg0 = messages[0];',
                "        const _stUsingGlobal = typeof chat !== 'undefined' && targetChat === chat;",
                '        const _stIsStale = () => (',
                '            _stGenHost._stRenderGenV131 !== _stMyGen',
                "            || (typeof chatLoadCount === 'number' && _stLoadCnt0 !== chatLoadCount)",
                "            || (typeof this_chid !== 'undefined' && _stChid0 !== this_chid)",
                "            || (typeof selected_group !== 'undefined' && _stGrp0 !== selected_group)",
                '            || (_stUsingGlobal && _stFirstMsg0 !== undefined && targetChat[startIndex] !== _stFirstMsg0)',
                '        );',
                '        for (let offset = 0; offset < messages.length; offset++) {',
                '            const i = startIndex + offset;',
                '            const messageElement = updateMessageElement(messages[offset], { messageId: i });',
                '            newMessageElements[offset] = messageElement[0];',
                '            if (messages.length > 2 && offset + 1 < messages.length && performance.now() - _stPrT0 > 6) {',
                '                await _stYield();',
                '                if (_stIsStale()) return;',
                '                _stPrT0 = performance.now();',
                '            }',
                '        }',
                '        if (_stIsStale()) return;',
            ].join('\n');
            if (out.includes(oldPrintLoop)) {
                out = out.replace(oldPrintLoop, () => guardedPrintLoop);
                didChange = true;
            }
        }

        if (!out.includes('_stHyperV7')) {
            const oldSelGuard = `    if (isChatSaving) {\n        toastr.info(t\`Please wait until the chat is saved before switching characters.\`, t\`Your chat is still saving...\`);\n        return;\n    }`;
            const newSelGuard = `    if (isChatSaving) {\n        await waitUntilCondition(() => !isChatSaving, 1800, 15).catch(() => {});\n    }\n    if (isChatSaving) {\n        toastr.info(t\`Please wait until the chat is saved before switching characters.\`, t\`Your chat is still saving...\`);\n        return;\n    }`;
            if (out.includes(oldSelGuard)) {
                out = out.replace(oldSelGuard, () => newSelGuard);
                didChange = true;
            }

            const selCharHeader = 'export function select_selected_character(chid, { switchMenu = true } = {}) {';
            const selCharBtnsOld = `    $('#delete_button').css('display', 'flex');\n    $('#export_button').css('display', 'flex');\n\n    //create text poles\n    $('#rm_button_back').css('display', 'none');\n    //$("#character_import_button").css("display", "none");\n    $('#create_button').attr('value', 'Save');              // what is the use case for this?\n    $('#dupe_button').show();\n    $('#create_button_label').css('display', 'none');\n    $('#char_connections_button').show();\n\n    // Hide the chat scenario button if we're peeking the group member defs\n    $('#set_chat_character_settings').toggle(!selected_group);`;
            const selCharNotesOld = `    $('#creator_notes_textarea').val(characters[chid].data?.creator_notes || characters[chid].creatorcomment);\n    $('#creator_notes_spoiler').html(formatCreatorNotes(characters[chid].data?.creator_notes || characters[chid].creatorcomment, characters[chid].avatar));`;
            const selCharTailOld = `    $('#name_div').removeClass('displayBlock');\n    $('#name_div').addClass('displayNone');\n    $('#renameCharButton').css('display', '');\n\n    $('#form_create').attr('actiontype', 'editcharacter');\n    $('.form_create_bottom_buttons_block .chat_lorebook_button').show();\n\n    const externalMediaState = isExternalMediaAllowed();\n    $('#character_open_media_overrides').toggle(!selected_group);\n    $('#character_media_allowed_icon').toggle(externalMediaState);\n    $('#character_media_forbidden_icon').toggle(!externalMediaState);`;

            if (out.includes(selCharHeader) && out.includes(selCharBtnsOld) && out.includes(selCharNotesOld) && out.includes(selCharTailOld)) {
                const selHelper = `// [ST-LagFix v7.0.0] _stHyperV7\nconst _stSetDisp = (sel, val) => { const el = document.querySelector(sel); if (el) el.style.display = val; };\nlet _stPendingCreatorNotes = null;\nlet _stCharDrawerHooked = false;\nfunction _stFlushCreatorNotes() {\n    const p = _stPendingCreatorNotes;\n    if (!p) return;\n    _stPendingCreatorNotes = null;\n    const sp = document.getElementById('creator_notes_spoiler');\n    if (sp) $(sp).html(formatCreatorNotes(p.notes, p.avatar));\n}\nif (typeof window !== 'undefined') window.__ST_FLUSH_CHAR_PANEL__ = _stFlushCreatorNotes;\n${selCharHeader}`;
                const selCharBtnsNew = `    _stSetDisp('#delete_button', 'flex');\n    _stSetDisp('#export_button', 'flex');\n    _stSetDisp('#rm_button_back', 'none');\n    const _stCreateBtn = document.getElementById('create_button');\n    if (_stCreateBtn) _stCreateBtn.setAttribute('value', 'Save');\n    _stSetDisp('#dupe_button', '');\n    _stSetDisp('#create_button_label', 'none');\n    _stSetDisp('#char_connections_button', '');\n    _stSetDisp('#set_chat_character_settings', !selected_group ? '' : 'none');`;
                const selCharNotesNew = `    const _stNotesVal = characters[chid].data?.creator_notes || characters[chid].creatorcomment;\n    $('#creator_notes_textarea').val(_stNotesVal);\n    const _stRightDrawer = document.getElementById('right-nav-panel');\n    if (!_stRightDrawer || _stRightDrawer.classList.contains('openDrawer')) {\n        _stPendingCreatorNotes = null;\n        $('#creator_notes_spoiler').html(formatCreatorNotes(_stNotesVal, characters[chid].avatar));\n    } else {\n        _stPendingCreatorNotes = { notes: _stNotesVal, avatar: characters[chid].avatar };\n        if (!_stCharDrawerHooked) {\n            _stCharDrawerHooked = true;\n            document.getElementById('rightNavDrawerIcon')?.addEventListener('click', () => setTimeout(_stFlushCreatorNotes, 0), { passive: true });\n            if (typeof MutationObserver === 'function') {\n                new MutationObserver(() => {\n                    if (_stRightDrawer.classList.contains('openDrawer')) _stFlushCreatorNotes();\n                }).observe(_stRightDrawer, { attributes: true, attributeFilter: ['class'] });\n            }\n        }\n    }`;
                const selCharTailNew = `    const _stNameDiv = document.getElementById('name_div');\n    if (_stNameDiv) {\n        _stNameDiv.classList.remove('displayBlock');\n        _stNameDiv.classList.add('displayNone');\n    }\n    _stSetDisp('#renameCharButton', '');\n    const _stFormCreate = document.getElementById('form_create');\n    if (_stFormCreate) _stFormCreate.setAttribute('actiontype', 'editcharacter');\n    document.querySelectorAll('.form_create_bottom_buttons_block .chat_lorebook_button').forEach((el) => { el.style.display = ''; });\n    const externalMediaState = isExternalMediaAllowed();\n    _stSetDisp('#character_open_media_overrides', !selected_group ? '' : 'none');\n    _stSetDisp('#character_media_allowed_icon', externalMediaState ? '' : 'none');\n    _stSetDisp('#character_media_forbidden_icon', !externalMediaState ? '' : 'none');`;
                out = out
                    .replace(selCharHeader, () => selHelper)
                    .replace(selCharBtnsOld, () => selCharBtnsNew)
                    .replace(selCharNotesOld, () => selCharNotesNew)
                    .replace(selCharTailOld, () => selCharTailNew);
                didChange = true;
            }
        }

        if (!out.includes('_stSlicedShowMoreV114')) {
            const oldShowMore = `export async function showMoreMessages(messagesToLoad = null) {
    const firstDisplayedMesId = chatElement.children('.mes').first().attr('mesid');
    let messageId = Number(firstDisplayedMesId);
    let count = messagesToLoad || power_user.chat_truncation || Number.MAX_SAFE_INTEGER;

    // If there are no messages displayed, or the message somehow has no mesid, we default to one higher than last message id,
    // so the first "new" message being shown will be the last available message
    if (isNaN(messageId)) {
        messageId = getLastMessageId() + 1;
    }

    console.debug('Inserting messages before', messageId, 'count', count, 'chat length', chat.length);
    const prevHeight = chatElement.prop('scrollHeight');
    const showMoreButton = $('#show_more_messages');
    const isButtonInView = isElementInViewport(showMoreButton[0]);

    const firstId = clamp(messageId - count, 0, Infinity);
    const messageElements = [];
    chat.slice(firstId, messageId).forEach((message, id) => {
        messageElements.push(updateMessageElement(message, { messageId: firstId + id }));
    });
    // This could be faster: https://developer.mozilla.org/en-US/docs/Web/API/Element/insertAdjacentElement
    // Fallback to chatElement if the button isn't where it's expected to be.
    if (showMoreButton[0]) {
        showMoreButton.after(messageElements);
    } else {
        chatElement.prepend(messageElements);
    }

    refreshSwipeButtons();

    if (firstId === 0) {
        showMoreButton.remove();
    }

    if (isButtonInView) {
        const newHeight = chatElement.prop('scrollHeight');
        chatElement.scrollTop(newHeight - prevHeight);
    }

    applyStylePins();
    await eventSource.emit(event_types.MORE_MESSAGES_LOADED);
}`;
            const newShowMore = `let _stShowMoreBusy = false;
export async function showMoreMessages(messagesToLoad = null) {
    // [ST-LagFix v11.4.0] _stSlicedShowMoreV114
    if (_stShowMoreBusy) return;
    _stShowMoreBusy = true;
    try {
        const firstDisplayedMesId = chatElement.children('.mes').first().attr('mesid');
        let messageId = Number(firstDisplayedMesId);
        let count = messagesToLoad || power_user.chat_truncation || Number.MAX_SAFE_INTEGER;

        if (isNaN(messageId)) {
            messageId = getLastMessageId() + 1;
        }

        console.debug('Inserting messages before', messageId, 'count', count, 'chat length', chat.length);
        const showMoreButton = $('#show_more_messages');
        const isButtonInView = isElementInViewport(showMoreButton[0]);

        const firstId = clamp(messageId - count, 0, Infinity);
        const slice = chat.slice(firstId, messageId);
        // [ST-LagFix v13.1.0] _stShowMoreGenGuardV131
        const _stGenHost = typeof globalThis !== 'undefined' ? globalThis : {};
        const _stMyGen = Number(_stGenHost._stRenderGenV131) || 0;
        const _stLoadCnt0 = typeof chatLoadCount === 'number' ? chatLoadCount : -1;
        const _stChid0 = typeof this_chid !== 'undefined' ? this_chid : null;
        const _stGrp0 = typeof selected_group !== 'undefined' ? selected_group : null;
        const _stFirstSlice0 = slice[0];
        const _stIsStale = () => (
            (Number(_stGenHost._stRenderGenV131) || 0) !== _stMyGen
            || (typeof chatLoadCount === 'number' && _stLoadCnt0 !== chatLoadCount)
            || (typeof this_chid !== 'undefined' && _stChid0 !== this_chid)
            || (typeof selected_group !== 'undefined' && _stGrp0 !== selected_group)
            || (_stFirstSlice0 !== undefined && chat[firstId] !== _stFirstSlice0)
        );
        const frag = document.createDocumentFragment();
        const _stYieldFallback = () => {
            if (typeof MessageChannel === 'function') {
                try {
                    const ch = new MessageChannel();
                    return new Promise((r) => {
                        ch.port1.onmessage = () => {
                            ch.port1.onmessage = null;
                            try { ch.port1.close(); } catch {}
                            try { ch.port2.close(); } catch {}
                            r(undefined);
                        };
                        try {
                            ch.port2.postMessage(null);
                        } catch {
                            ch.port1.onmessage = null;
                            try { ch.port1.close(); } catch {}
                            try { ch.port2.close(); } catch {}
                            setTimeout(r, 0);
                        }
                    });
                } catch {}
            }
            return new Promise((r) => setTimeout(r, 0));
        };
        const _stYield = () => {
            if (typeof scheduler !== 'undefined' && typeof scheduler.yield === 'function') {
                try {
                    return Promise.resolve(scheduler.yield()).catch(() => _stYieldFallback());
                } catch {}
            }
            return _stYieldFallback();
        };
        let _stSliceT0 = performance.now();
        for (let id = 0; id < slice.length; id++) {
            const $el = updateMessageElement(slice[id], { messageId: firstId + id });
            const node = $el?.[0] || ($el instanceof HTMLElement ? $el : null);
            if (node) frag.appendChild(node);
            if (id + 1 < slice.length && performance.now() - _stSliceT0 > 4) {
                await _stYield();
                if (_stIsStale()) return;
                _stSliceT0 = performance.now();
            }
        }

        if (_stIsStale()) return;
        const prevHeight = chatElement.prop('scrollHeight');
        const prevScrollTop = chatElement.scrollTop() || 0;
        const btnEl = document.getElementById('show_more_messages') || showMoreButton[0];
        if (btnEl && btnEl.isConnected) {
            btnEl.after(frag);
        } else if (chatElement[0]) {
            chatElement[0].prepend(frag);
        }

        refreshSwipeButtons();

        if (firstId === 0 && btnEl) {
            btnEl.remove();
        }

        if (isButtonInView) {
            const newHeight = chatElement.prop('scrollHeight');
            chatElement.scrollTop(prevScrollTop + (newHeight - prevHeight));
        }

        applyStylePins();
        await eventSource.emit(event_types.MORE_MESSAGES_LOADED);
    } finally {
        _stShowMoreBusy = false;
    }
}`;
            if (out.includes(oldShowMore)) {
                out = out.replace(oldShowMore, () => newShowMore);
                didChange = true;
            }
        } else if (!out.includes('_stShowMoreGenGuardV131')) {
            const oldLegacySmYield = [
                "        const _stYield = typeof scheduler !== 'undefined' && typeof scheduler.yield === 'function'",
                '            ? () => scheduler.yield()',
                '            : () => new Promise((r) => setTimeout(r, 0));',
            ].join('\n');
            const newSmYield = [
                '        const _stYieldFallback = () => {',
                "            if (typeof MessageChannel === 'function') {",
                '                try {',
                '                    const ch = new MessageChannel();',
                '                    return new Promise((r) => {',
                '                        ch.port1.onmessage = () => {',
                '                            ch.port1.onmessage = null;',
                '                            try { ch.port1.close(); } catch {}',
                '                            try { ch.port2.close(); } catch {}',
                '                            r(undefined);',
                '                        };',
                '                        try {',
                '                            ch.port2.postMessage(null);',
                '                        } catch {',
                '                            ch.port1.onmessage = null;',
                '                            try { ch.port1.close(); } catch {}',
                '                            try { ch.port2.close(); } catch {}',
                '                            setTimeout(r, 0);',
                '                        }',
                '                    });',
                '                } catch {}',
                '            }',
                '            return new Promise((r) => setTimeout(r, 0));',
                '        };',
                '        const _stYield = () => {',
                "            if (typeof scheduler !== 'undefined' && typeof scheduler.yield === 'function') {",
                '                try {',
                '                    return Promise.resolve(scheduler.yield()).catch(() => _stYieldFallback());',
                '                } catch {}',
                '            }',
                '            return _stYieldFallback();',
                '        };',
            ].join('\n');
            const smAnchor = '        const slice = chat.slice(firstId, messageId);';
            const smGuardBlock = [
                smAnchor,
                '        // [ST-LagFix v13.1.0] _stShowMoreGenGuardV131',
                "        const _stGenHost = typeof globalThis !== 'undefined' ? globalThis : {};",
                '        const _stMyGen = Number(_stGenHost._stRenderGenV131) || 0;',
                "        const _stLoadCnt0 = typeof chatLoadCount === 'number' ? chatLoadCount : -1;",
                "        const _stChid0 = typeof this_chid !== 'undefined' ? this_chid : null;",
                "        const _stGrp0 = typeof selected_group !== 'undefined' ? selected_group : null;",
                '        const _stFirstSlice0 = slice[0];',
                '        const _stIsStale = () => (',
                '            (Number(_stGenHost._stRenderGenV131) || 0) !== _stMyGen',
                "            || (typeof chatLoadCount === 'number' && _stLoadCnt0 !== chatLoadCount)",
                "            || (typeof this_chid !== 'undefined' && _stChid0 !== this_chid)",
                "            || (typeof selected_group !== 'undefined' && _stGrp0 !== selected_group)",
                '            || (_stFirstSlice0 !== undefined && chat[firstId] !== _stFirstSlice0)',
                '        );',
            ].join('\n');
            if (out.includes(smAnchor) && out.includes('if (_stChatRef !== chat) return;')) {
                if (out.includes(oldLegacySmYield)) {
                    out = out.replace(oldLegacySmYield, () => newSmYield);
                }
                out = out.replace('        const _stChatRef = chat;\n', '');
                out = out.replace(smAnchor, () => smGuardBlock);
                out = out.replaceAll('if (_stChatRef !== chat) return;', 'if (_stIsStale()) return;');
                didChange = true;
            }
        }

        if (!out.includes('_stHeavyCodeShieldV123')) {
            const oldAddCopyHead = [
                'export function addCopyToCodeBlocks(messageElement) {',
                "    const codeBlocks = $(messageElement).find('pre code');",
                '    for (let i = 0; i < codeBlocks.length; i++) {',
                '        hljs.highlightElement(codeBlocks.get(i));',
            ].join('\n');
            const newAddCopyHead = [
                '// [ST-LagFix v12.3.0] _stHeavyCodeShieldV123',
                'const _stHeavyCodeShield = _stInstallHeavyCodeShield({',
                "    getExtensionSettings: () => (typeof extension_settings !== 'undefined' ? extension_settings : null),",
                '});',
                'const _stShieldCodeElement = _stHeavyCodeShield.shieldCodeElement;',
                "if (typeof globalThis !== 'undefined') {",
                '    globalThis.__ST_SHIELD_HEAVY_PRE__ = _stHeavyCodeShield.shieldRoot;',
                '}',
                'export function addCopyToCodeBlocks(messageElement) {',
                "    const codeBlocks = $(messageElement).find('pre code');",
                '    for (let i = 0; i < codeBlocks.length; i++) {',
                '        const _stCodeEl = codeBlocks.get(i);',
                '        const _stShield = _stShieldCodeElement(_stCodeEl);',
                '        if (!_stShield.skipHljs) hljs.highlightElement(_stCodeEl);',
            ].join('\n');
            if (out.includes(oldAddCopyHead)) {
                out = out.replace(oldAddCopyHead, () => newAddCopyHead);
                didChange = true;
            }
        }

        if (!out.includes('_stSwipeLocalVarsV14')) {
            const oldSwipeVarsSet = [
                "                document.documentElement.style.setProperty('--slide-mes-x-start', xStart);",
                "                document.documentElement.style.setProperty('--slide-mes-x-end', xEnd);",
                "                document.documentElement.style.setProperty('--slide-mes-x-duration', `${duration}ms`);",
            ].join('\n');
            const newSwipeVarsSet = [
                '                // [ST-LagFix v14.0.0] _stSwipeLocalVarsV14',
                '                for (let _si = 0; _si < swipedElementsDiv.length; _si++) {',
                '                    const _sEl = swipedElementsDiv[_si];',
                '                    if (_sEl?.style?.setProperty) {',
                "                        _sEl.style.setProperty('--slide-mes-x-start', xStart);",
                "                        _sEl.style.setProperty('--slide-mes-x-end', xEnd);",
                "                        _sEl.style.setProperty('--slide-mes-x-duration', `${duration}ms`);",
                '                    }',
                '                }',
            ].join('\n');
            const oldSwipeVarsClearTypo = [
                "                    document.documentElement.style.setProperty('--slide-mes-x-start', '');",
                "                    document.documentElement.style.setProperty('--slide-mes-x-end', '');",
                "                    document.documentElement.style.setProperty('--slide-mes-duration', '');",
            ].join('\n');
            const oldSwipeVarsClearFixed = [
                "                    document.documentElement.style.setProperty('--slide-mes-x-start', '');",
                "                    document.documentElement.style.setProperty('--slide-mes-x-end', '');",
                "                    document.documentElement.style.setProperty('--slide-mes-x-duration', '');",
            ].join('\n');
            const matchedSwipeVarsClear = out.includes(oldSwipeVarsClearTypo)
                ? oldSwipeVarsClearTypo
                : (out.includes(oldSwipeVarsClearFixed) ? oldSwipeVarsClearFixed : null);
            const newSwipeVarsClear = [
                '                    for (let _si = 0; _si < swipedElementsDiv.length; _si++) {',
                '                        const _sEl = swipedElementsDiv[_si];',
                '                        if (_sEl?.style?.setProperty) {',
                "                            _sEl.style.setProperty('--slide-mes-x-start', '');",
                "                            _sEl.style.setProperty('--slide-mes-x-end', '');",
                "                            _sEl.style.setProperty('--slide-mes-x-duration', '');",
                '                        }',
                '                    }',
            ].join('\n');
            if (out.includes(oldSwipeVarsSet) && matchedSwipeVarsClear) {
                out = out.replace(oldSwipeVarsSet, () => newSwipeVarsSet);
                out = out.replace(matchedSwipeVarsClear, () => newSwipeVarsClear);
                didChange = true;
            }
            const oldExpandHead = [
                '        let new_height = thisMesDivHeight - (thisMesTextHeight - thisMesText[0].scrollHeight);',
                '        if (new_height < 103) new_height = 103;',
            ].join('\n');
            if (out.includes(oldExpandHead) && !out.includes("thisMesDiv.css('height', 'auto');\n            if (is_animation_scroll)")) {
                const newExpandHead = [
                    "        if (document.documentElement.classList.contains('st-smooth-gpu')) {",
                    "            thisMesDiv.css('height', 'auto');",
                    '            if (is_animation_scroll) chatElement.scrollTop(getMessageBottomHeight(thisMesDiv));',
                    '            return;',
                    '        }',
                    oldExpandHead,
                ].join('\n');
                out = out.replace(oldExpandHead, () => newExpandHead);
                didChange = true;
            }
        }

        if (!out.includes('_stSwipeHtmlLruV14')) {
            const oldGetMsgTextHtml = [
                'function getMessageTextHTML(message, { messageId = chat.indexOf(message) }) {',
                '    // if mes.extra.uses_system_ui is true, set an override on the sanitizer options',
                '    /** @type {Partial<DOMPurify.Config>} */',
                '    const sanitizerOverrides = message.extra?.uses_system_ui ? { MESSAGE_ALLOW_SYSTEM_UI: true } : {};',
                '',
                '    return messageFormatting(',
                '        message.extra?.display_text || message.mes,',
                '        message.name,',
                '        message.is_system,',
                '        message.is_user,',
                '        messageId,',
                '        sanitizerOverrides,',
                '        false,',
                '    );',
                '}',
            ].join('\n');
            const oldGetMsgTextHtmlNoComment = [
                'function getMessageTextHTML(message, { messageId = chat.indexOf(message) }) {',
                '    /** @type {Partial<DOMPurify.Config>} */',
                '    const sanitizerOverrides = message.extra?.uses_system_ui ? { MESSAGE_ALLOW_SYSTEM_UI: true } : {};',
                '',
                '    return messageFormatting(',
                '        message.extra?.display_text || message.mes,',
                '        message.name,',
                '        message.is_system,',
                '        message.is_user,',
                '        messageId,',
                '        sanitizerOverrides,',
                '        false,',
                '    );',
                '}',
            ].join('\n');
            const newGetMsgTextHtml = [
                '// [ST-LagFix v14.0.0] _stSwipeHtmlLruV14',
                'const _stSwipeHtmlLru = new Map();',
                'let _stSwipeLruRegexEpoch = 0;',
                'let _stSwipeLruMvuEpoch = 0;',
                "if (typeof globalThis !== 'undefined') globalThis.__ST_SWIPE_HTML_LRU__ = _stSwipeHtmlLru;",
                'function _stFastSwipeRawHash(str) {',
                '    let h = 2166136261;',
                '    for (let i = 0; i < str.length; i++) {',
                '        h ^= str.charCodeAt(i);',
                '        h = Math.imul(h, 16777619);',
                '    }',
                '    return `${str.length}:${h >>> 0}`;',
                '}',
                'function _stBuildSwipeContextSig(message, messageId) {',
                '    try {',
                "        const _stUser = typeof name1 !== 'undefined' ? String(name1 ?? '') : '';",
                "        const _stChar = typeof name2 !== 'undefined' ? String(name2 ?? '') : '';",
                '        let _stDepth = -1;',
                "        if (typeof chat !== 'undefined' && Array.isArray(chat)) {",
                '            const _stDId = Number(messageId);',
                '            if (Number.isInteger(_stDId) && _stDId >= 0 && _stDId < chat.length) {',
                '                _stDepth = 0;',
                '                for (let _di = _stDId + 1; _di < chat.length; _di++) {',
                '                    if ((_di in chat) && chat[_di] && !chat[_di].is_system) _stDepth++;',
                '                }',
                '            }',
                '        }',
                "        const _stChatVars = typeof chat_metadata !== 'undefined' ? (chat_metadata?.variables ?? null) : null;",
                '        const _stRx = [];',
                '        const _stPushRx = (arr) => {',
                '            if (!Array.isArray(arr)) return;',
                '            for (let i = 0; i < arr.length; i++) {',
                '                const s = arr[i];',
                '                if (!s || s.disabled || s.promptOnly) continue;',
                "                _stRx.push([s.id ?? i, s.findRegex ?? '', s.replaceString ?? '', s.substituteRegex ?? 0, s.trimStrings ?? null, s.minDepth ?? null, s.maxDepth ?? null, s.markdownOnly ?? false, s.placement ?? null]);",
                '            }',
                '        };',
                "        if (typeof extension_settings !== 'undefined') _stPushRx(extension_settings?.regex);",
                "        if (typeof characters !== 'undefined' && typeof this_chid !== 'undefined') _stPushRx(characters?.[this_chid]?.data?.extensions?.regex_scripts);",
                "        if (typeof chat_metadata !== 'undefined') _stPushRx(chat_metadata?.extensions?.regex_scripts);",
                '        return _stFastSwipeRawHash(JSON.stringify([',
                "            String(message.name ?? ''),",
                '            Boolean(message.is_system),',
                '            Boolean(message.is_user),',
                '            _stUser,',
                '            _stChar,',
                '            _stDepth,',
                '            message.variables ?? null,',
                '            _stChatVars,',
                '            _stRx,',
                '        ]));',
                '    } catch {',
                '        return null;',
                '    }',
                '}',
                'function getMessageTextHTML(message, { messageId = chat.indexOf(message) }) {',
                '    /** @type {Partial<DOMPurify.Config>} */',
                '    const sanitizerOverrides = message.extra?.uses_system_ui ? { MESSAGE_ALLOW_SYSTEM_UI: true } : {};',
                '    const _stRaw = message.extra?.display_text || message.mes;',
                "    const _stG = typeof globalThis !== 'undefined' ? globalThis : null;",
                '    const _stRegexEp = Number(_stG?.__ST_REGEX_EPOCH__) || 0;',
                '    const _stMvuEp = Number(_stG?.__ST_MVU_VAR_EPOCH__) || 0;',
                '    if (_stRegexEp !== _stSwipeLruRegexEpoch || _stMvuEp !== _stSwipeLruMvuEpoch) {',
                '        _stSwipeHtmlLru.clear();',
                '        _stSwipeLruRegexEpoch = _stRegexEp;',
                '        _stSwipeLruMvuEpoch = _stMvuEp;',
                '    }',
                "    const _stCacheable = typeof _stRaw === 'string'",
                '        && messageId >= 0',
                '        && !message.extra?.uses_system_ui',
                '        && !/<iframe\\b|<%/i.test(_stRaw)',
                '        && !/\\{\\{(?!\\s*(?:user|char)\\s*\\}\\})/i.test(_stRaw);',
                '    let _stLruKey = null;',
                '    if (_stCacheable) {',
                '        const _stCtxSig = _stBuildSwipeContextSig(message, messageId);',
                '        if (_stCtxSig !== null) {',
                "            const _stChatId = typeof getCurrentChatId === 'function' ? (getCurrentChatId() ?? '') : '';",
                '            _stLruKey = `${_stChatId}|${messageId}|${message.swipe_id ?? 0}|${_stFastSwipeRawHash(_stRaw)}|${_stRegexEp}|${_stMvuEp}|${_stCtxSig}`;',
                '            if (_stSwipeHtmlLru.has(_stLruKey)) {',
                '                const _stHit = _stSwipeHtmlLru.get(_stLruKey);',
                '                _stSwipeHtmlLru.delete(_stLruKey);',
                '                _stSwipeHtmlLru.set(_stLruKey, _stHit);',
                '                return _stHit;',
                '            }',
                '        }',
                '    }',
                '    const _stHtml = messageFormatting(',
                '        _stRaw,',
                '        message.name,',
                '        message.is_system,',
                '        message.is_user,',
                '        messageId,',
                '        sanitizerOverrides,',
                '        false,',
                '    );',
                "    if (_stLruKey !== null && typeof _stHtml === 'string' && !/<iframe\\b|<%/i.test(_stHtml)) {",
                '        if (_stSwipeHtmlLru.size >= 16) {',
                '            const _stOldest = _stSwipeHtmlLru.keys().next().value;',
                '            if (_stOldest !== undefined) _stSwipeHtmlLru.delete(_stOldest);',
                '        }',
                '        _stSwipeHtmlLru.set(_stLruKey, _stHtml);',
                '    }',
                '    return _stHtml;',
                '}',
            ].join('\n');
            if (out.includes(oldGetMsgTextHtml)) {
                out = out.replace(oldGetMsgTextHtml, () => newGetMsgTextHtml);
                didChange = true;
            } else if (out.includes(oldGetMsgTextHtmlNoComment)) {
                out = out.replace(oldGetMsgTextHtmlNoComment, () => newGetMsgTextHtml);
                didChange = true;
            }
            const _stClearAnchorLru = '    closeMessageEditor();';
            const _stClearLruLine = "    if (typeof _stSwipeHtmlLru !== 'undefined') _stSwipeHtmlLru.clear();";
            if (out.includes(_stClearAnchorLru) && !out.includes(_stClearLruLine)) {
                out = out.replace(_stClearAnchorLru, () => `${_stClearLruLine}\n${_stClearAnchorLru}`);
                didChange = true;
            }
        }

        if (!out.includes('_stEditCancelSnapshotsV14')) {
            const editEmptyAnchor = [
                "    const messageBlock = messageElement.find('.mes_block');",
                "    const messageText = messageBlock.find('.mes_text');",
                '',
                '    messageText.empty();',
            ].join('\n');
            const editEmptyRepl = [
                "    const messageBlock = messageElement.find('.mes_block');",
                "    const messageText = messageBlock.find('.mes_text');",
                '',
                '    const _stEditKey = Number(editMessageId);',
                '    const _stSnapTarget = messageText[0];',
                "    if (_stSnapTarget && typeof document?.createDocumentFragment === 'function') {",
                "        if (!_stEditCancelSnapshots.has(_stEditKey) && _stSnapTarget.firstChild && !_stSnapTarget.querySelector?.('iframe')) {",
                '            const _stSnapFrag = document.createDocumentFragment();',
                '            while (_stSnapTarget.firstChild) {',
                '                _stSnapFrag.appendChild(_stSnapTarget.firstChild);',
                '            }',
                '            _stEditCancelSnapshots.set(_stEditKey, { frag: _stSnapFrag, raw: chat[editMessageId]?.mes });',
                '        } else {',
                '            messageText.empty();',
                '        }',
                '    } else {',
                '        messageText.empty();',
                '    }',
            ].join('\n');
            const cancelAnchor = [
                "    const thisMesBlock = thisMesDiv.find('.mes_block');",
                "    thisMesBlock.find('.mes_text').empty();",
                "    thisMesDiv.find('.mes_edit_buttons').css('display', 'none');",
                "    thisMesBlock.find('.mes_buttons').css('display', '');",
                "    thisMesBlock.find('.mes_text')",
                '        .append(messageFormatting(',
                '            text,',
                '            this_edit_mes_chname,',
                '            chat[messageId].is_system,',
                '            chat[messageId].is_user,',
                '            messageId,',
                '            {},',
                '            false,',
                '        ));',
                '    appendMediaToMessage(chat[messageId], thisMesDiv);',
                '    addCopyToCodeBlocks(thisMesDiv);',
            ].join('\n');
            const cancelRepl = [
                "    const thisMesBlock = thisMesDiv.find('.mes_block');",
                "    const _stCancelTextEl = thisMesBlock.find('.mes_text');",
                '    _stCancelTextEl.empty();',
                "    thisMesDiv.find('.mes_edit_buttons').css('display', 'none');",
                "    thisMesBlock.find('.mes_buttons').css('display', '');",
                '    const _stSnapKey = Number(messageId);',
                '    const _stSavedSnap = _stEditCancelSnapshots.get(_stSnapKey);',
                '    const _stSnapFrag = _stSavedSnap?.frag;',
                '    const _stHasSnapNodes = Boolean(_stSavedSnap && _stSavedSnap.raw === text && _stSnapFrag && (_stSnapFrag.childNodes ? _stSnapFrag.childNodes.length > 0 : (_stSnapFrag.children ? _stSnapFrag.children.length > 0 : true)));',
                '    if (_stHasSnapNodes && _stCancelTextEl[0]?.appendChild) {',
                '        _stEditCancelSnapshots.delete(_stSnapKey);',
                '        _stCancelTextEl[0].appendChild(_stSnapFrag);',
                '        const _stMsgObj = chat[messageId];',
                "        const _stHasMediaData = Boolean(_stMsgObj?.extra?.media?.length || _stMsgObj?.extra?.inline_image);",
                "        const _stHasMediaDom = Boolean(thisMesDiv.find?.('.mes_media_container, .mes_img_container')?.length);",
                '        if (_stHasMediaData && !_stHasMediaDom) appendMediaToMessage(_stMsgObj, thisMesDiv);',
                "        const _stCodeNodes = thisMesDiv.find?.('pre code') || [];",
                '        let _stNeedsCopyBtn = false;',
                '        for (let _ci = 0; _ci < _stCodeNodes.length; _ci++) {',
                '            const _stCn = _stCodeNodes[_ci];',
                "            if (!_stCn?.querySelector?.('.code-copy') && !_stCn?.parentElement?.querySelector?.('.code-copy')) { _stNeedsCopyBtn = true; break; }",
                '        }',
                '        if (_stNeedsCopyBtn) addCopyToCodeBlocks(thisMesDiv);',
                '    } else {',
                '        _stEditCancelSnapshots.delete(_stSnapKey);',
                '        _stCancelTextEl',
                '            .append(messageFormatting(',
                '                text,',
                '                this_edit_mes_chname,',
                '                chat[messageId].is_system,',
                '                chat[messageId].is_user,',
                '                messageId,',
                '                {},',
                '                false,',
                '            ));',
                '        appendMediaToMessage(chat[messageId], thisMesDiv);',
                '        addCopyToCodeBlocks(thisMesDiv);',
                '    }',
            ].join('\n');
            const editCancelFnAnchor = 'async function messageEditCancel(messageId = this_edit_mes_id) {';
            const editDoneClearAnchor = '    await eventSource.emit(event_types.MESSAGE_EDITED, this_edit_mes_id);';
            const clearChatAnchor = '    closeMessageEditor();';
            if (out.includes(editEmptyAnchor) && out.includes(cancelAnchor) && out.includes(editCancelFnAnchor)) {
                out = out.replace(editCancelFnAnchor, () => `// [ST-LagFix v14.0.0] _stEditCancelSnapshotsV14\nconst _stEditCancelSnapshots = new Map();\n${editCancelFnAnchor}`);
                out = out.replace(editEmptyAnchor, () => editEmptyRepl);
                out = out.replace(cancelAnchor, () => cancelRepl);
                if (out.includes(editDoneClearAnchor)) {
                    out = out.replace(editDoneClearAnchor, () => `    _stEditCancelSnapshots.delete(Number(this_edit_mes_id));\n${editDoneClearAnchor}`);
                }
                if (out.includes(clearChatAnchor)) {
                    out = out.replace(clearChatAnchor, () => `    _stEditCancelSnapshots.clear();\n${clearChatAnchor}`);
                }
                didChange = true;
            }
        }

        if (didChange) {
            out = ensureHeavyShieldImports(out);
            return { status: 'applied', content: out };
        }
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/script.js', src)) {
            return { status: 'already_applied' };
        }
        return { status: 'incompatible' };
    });
    if (rScr.changed) appliedParts.push('Tính depth chat O(N) 0-cấp-phát + bỏ tranh socket khởi động (script.js)');
    if (rScr.status === 'failed') failedParts.push(rScr.reason || 'Patch failed');
    if (rScr.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/script.js', needle: 'usableMessages = chat.map' });
}

/**
 * @param {string} stPath
 * @param {import('../patch-primitives.mjs').BackupSession} backup
 * @param {import('../patcher.mjs').IncompatibleHookInfo[]} incompatibleFiles
 * @param {string[]} appliedParts
 * @param {string[]} failedParts
 * @returns {Promise<void>}
 */
async function patchShowdownJs(stPath, backup, incompatibleFiles, appliedParts, failedParts) {
    const sdPath = path.join(stPath, 'public/scripts/util/showdown-patch.js');
    if (!fs.existsSync(sdPath)) return;
    const rSd = await patchJsFile(backup, sdPath, (src) => {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/util/showdown-patch.js', src)) return { status: 'already_applied' };
        const oldLoop = `        for (var i = 0; i < globals.gHtmlSpans.length; ++i) {\n            var repText = globals.gHtmlSpans[i],\n                // limiter to prevent infinite loop (assume 10 as limit for recurse)\n                limit = 0;\n\n            while (/¨C(\\d+)C/.test(repText)) {\n                var num = RegExp.$1;\n                repText = repText.replace('¨C' + num + 'C', globals.gHtmlSpans[num]);\n                if (limit === 10000) {\n                    console.error('maximum nesting of 10000 spans reached!!!');\n                    break;\n                }\n                ++limit;\n            }\n            text = text.replace('¨C' + i + 'C', repText);\n        }`;
        if (!src.includes(oldLoop)) return { status: 'incompatible' };
        const newLoop = `        // [ST-LagFix v4.4.0] O(N) single-pass batch restoration for independent HTML spans (replaces O(N*M) loop)\n        const _stSpanBatch = new Map();\n        const _stFlushSpans = () => {\n            if (!_stSpanBatch.size) return;\n            const parts = [];\n            let copied = 0;\n            let search = 0;\n            for (;;) {\n                const start = text.indexOf('¨C', search);\n                if (start === -1) break;\n                const end = text.indexOf('C', start + 2);\n                if (end === -1) break;\n                const key = text.slice(start, end + 1);\n                if (_stSpanBatch.has(key)) {\n                    parts.push(text.slice(copied, start), _stSpanBatch.get(key));\n                    _stSpanBatch.delete(key);\n                    copied = end + 1;\n                    search = copied;\n                } else {\n                    search = start + 2;\n                }\n            }\n            if (copied > 0) {\n                parts.push(text.slice(copied));\n                text = parts.join('');\n            }\n            _stSpanBatch.clear();\n        };\n\n        for (var i = 0; i < globals.gHtmlSpans.length; ++i) {\n            var repText = globals.gHtmlSpans[i],\n                // limiter to prevent infinite loop (assume 10 as limit for recurse)\n                limit = 0;\n\n            if (typeof repText === 'string' && repText.startsWith('<') && repText.endsWith('>') && !repText.includes('¨C') && !repText.includes('$')) {\n                _stSpanBatch.set('¨C' + i + 'C', repText);\n                continue;\n            }\n            _stFlushSpans();\n\n            while (/¨C(\\d+)C/.test(repText)) {\n                var num = RegExp.$1;\n                repText = repText.replace('¨C' + num + 'C', globals.gHtmlSpans[num]);\n                if (limit === 10000) {\n                    console.error('maximum nesting of 10000 spans reached!!!');\n                    break;\n                }\n                ++limit;\n            }\n            text = text.replace('¨C' + i + 'C', repText);\n        }\n        _stFlushSpans();`;
        return { status: 'applied', content: src.replace(oldLoop, () => newLoop) };
    });
    if (rSd.changed) appliedParts.push('Gộp phục hồi HTML span Markdown O(N) (showdown-patch.js)');
    if (rSd.status === 'failed') failedParts.push(rSd.reason || 'Patch failed');
    if (rSd.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/util/showdown-patch.js', needle: 'globals.gHtmlSpans.length' });
}

/**
 * @param {string} stPath
 * @param {import('../patch-primitives.mjs').BackupSession} backup
 * @param {import('../patcher.mjs').IncompatibleHookInfo[]} incompatibleFiles
 * @param {string[]} appliedParts
 * @param {string[]} failedParts
 * @returns {Promise<void>}
 */
async function patchBackgroundsJs(stPath, backup, incompatibleFiles, appliedParts, failedParts) {
    const bgPath = path.join(stPath, 'public/scripts/backgrounds.js');
    if (!fs.existsSync(bgPath)) return;
    const rBg = await patchJsFile(backup, bgPath, (src) => {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/backgrounds.js', src)) return { status: 'already_applied' };
        const autoBgAnchor = `async function autoBackgroundCommand() {\n    /** @type {HTMLElement[]} */\n    const bgTitles = Array.from(document.querySelectorAll('#bg_menu_content .BGSampleTitle'));`;
        const renderSysAnchor = `function renderSystemBackgrounds(backgrounds) {\n    const sourceList = backgrounds || [];\n    const container = $('#bg_menu_content');\n    container.empty();\n\n    if (sourceList.length === 0) {\n        syncGroupSelectionUi();\n        return;\n    }\n\n    const sortedList = sortBackgrounds(sourceList.map(bg => bg.filename), false);\n    const metadataByFilename = new Map(sourceList.map(bg => [bg.filename, bg]));\n    sortedList.forEach(filename => {\n        const bg = metadataByFilename.get(filename);\n        const imageData = { filename, isCustom: false, isAnimated: bg?.isAnimated ?? false };\n        const thumbnail = createThumbnailElement(imageData);\n        container.append(thumbnail);\n    });\n\n    syncGroupSelectionUi();\n    activateLazyLoader();\n}`;
        const renderFolderAnchor = `function renderFolderGrid() {\n    const container = $('#bg_folder_grid');\n    container.empty();`;
        const getBgParallelAnchor = `        // Load folders first so getFilteredImages() works correctly in folder view\n        await loadFolders();\n\n        await preloadImageMetadata();`;
        const initBgEndAnchor = `    $('#bg_tabs').tabs();\n    $('#bg_tabs').on('tabsactivate', () => updateGroupFolderControlsVisibility());\n    updateGroupFolderControlsVisibility();\n    syncGroupSelectionUi();\n}`;
        if (!src.includes(autoBgAnchor) || !src.includes(renderSysAnchor) || !src.includes(renderFolderAnchor) || !src.includes(initBgEndAnchor)) {
            return { status: 'incompatible' };
        }

        let out = src;
        out = out.replace(
            autoBgAnchor,
            `// [ST-LagFix v4.4.0] Lazy DOM Background Gallery\nlet _stBgGalleryDirty = false;\nlet _stBgFoldersDirty = false;\nfunction _stIsBgDrawerOpen() {\n    const el = document.getElementById('Backgrounds');\n    return !!(el && el.classList.contains('openDrawer'));\n}\nfunction _stFlushBgGallery() {\n    if (!_stBgGalleryDirty && !_stBgFoldersDirty) return;\n    const needFolders = _stBgFoldersDirty;\n    const needBgs = _stBgGalleryDirty;\n    _stBgFoldersDirty = false;\n    _stBgGalleryDirty = false;\n    if (needFolders) renderFolderGrid(true);\n    if (needBgs) {\n        renderSystemBackgrounds(getFilteredImages(), true);\n        highlightSelectedBackground();\n        highlightLockedBackground();\n    }\n}\n\nasync function autoBackgroundCommand() {\n    _stFlushBgGallery();\n    /** @type {HTMLElement[]} */\n    const bgTitles = Array.from(document.querySelectorAll('#bg_menu_content .BGSampleTitle'));`,
        );
        out = out.replace(
            renderSysAnchor,
            `function renderSystemBackgrounds(backgrounds, _stForce = false) {\n    const sourceList = backgrounds || [];\n    const container = $('#bg_menu_content');\n    if (!_stForce && !_stIsBgDrawerOpen()) {\n        _stBgGalleryDirty = true;\n        if (container[0] && container[0].childNodes.length) container.empty();\n        syncGroupSelectionUi();\n        return;\n    }\n    container.empty();\n\n    if (sourceList.length === 0) {\n        syncGroupSelectionUi();\n        return;\n    }\n\n    const sortedList = sortBackgrounds(sourceList.map(bg => bg.filename), false);\n    const metadataByFilename = new Map(sourceList.map(bg => [bg.filename, bg]));\n    const frag = document.createDocumentFragment();\n    sortedList.forEach(filename => {\n        const bg = metadataByFilename.get(filename);\n        const imageData = { filename, isCustom: false, isAnimated: bg?.isAnimated ?? false };\n        const thumbnail = createThumbnailElement(imageData);\n        const node = thumbnail instanceof HTMLElement ? thumbnail : thumbnail?.[0];\n        if (node) frag.appendChild(node);\n    });\n    if (container[0]) container[0].appendChild(frag);\n\n    syncGroupSelectionUi();\n    activateLazyLoader();\n}`,
        );
        out = out.replace(
            renderFolderAnchor,
            `function renderFolderGrid(_stForce = false) {\n    const container = $('#bg_folder_grid');\n    if (!_stForce && !_stIsBgDrawerOpen()) {\n        _stBgFoldersDirty = true;\n        if (container[0] && container[0].childNodes.length) container.empty();\n        return;\n    }\n    container.empty();`,
        );
        if (out.includes(getBgParallelAnchor)) {
            out = out.replace(
                getBgParallelAnchor,
                '        // [ST-LagFix v4.4.0] Load folders and image metadata in parallel\n        await Promise.all([loadFolders(), preloadImageMetadata()]);',
            );
        }
        out = out.replace(
            initBgEndAnchor,
            `    $('#bg_tabs').tabs();\n    $('#bg_tabs').on('tabsactivate', () => { _stFlushBgGallery(); updateGroupFolderControlsVisibility(); });\n    updateGroupFolderControlsVisibility();\n    syncGroupSelectionUi();\n    const _stBgDrawerEl = document.getElementById('Backgrounds');\n    if (_stBgDrawerEl && typeof MutationObserver !== 'undefined') {\n        new MutationObserver(() => {\n            if (_stIsBgDrawerOpen()) _stFlushBgGallery();\n        }).observe(_stBgDrawerEl, { attributes: true, attributeFilter: ['class'] });\n    }\n    if (_stIsBgDrawerOpen()) _stFlushBgGallery();\n}`,
        );
        return { status: 'applied', content: out };
    });
    if (rBg.changed) appliedParts.push('Dựng lười DOM thư viện hình nền + tải song song metadata (backgrounds.js)');
    if (rBg.status === 'failed') failedParts.push(rBg.reason || 'Patch failed');
    if (rBg.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/backgrounds.js', needle: 'renderSystemBackgrounds / initBackgrounds' });
}

/**
 * @param {string} stPath
 * @param {import('../patch-primitives.mjs').BackupSession} backup
 * @param {import('../patcher.mjs').IncompatibleHookInfo[]} incompatibleFiles
 * @param {string[]} appliedParts
 * @param {string[]} failedParts
 * @returns {Promise<void>}
 */
async function patchRequestCompressionJs(stPath, backup, incompatibleFiles, appliedParts, failedParts) {
    const rcPath = path.join(stPath, 'public/scripts/request-compression.js');
    if (!fs.existsSync(rcPath)) return;
    const rRc = await patchJsFile(backup, rcPath, (src) => {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/request-compression.js', src)) return { status: 'already_applied' };
        let out = src;
        let changed = false;

        if (!out.includes('_stSkipLocalhostGzip')) {
            const rcAnchor = 'export async function compressRequest(request) {\n    const plainRequest = { ...request };';
            if (!out.includes(rcAnchor)) return { status: 'incompatible' };
            const rcPatch = `export async function compressRequest(request) {\n    const plainRequest = { ...request };\n    // [ST-LagFix v4.7.0] _stSkipLocalhostGzip\n    const _stHost = typeof location !== 'undefined' ? location.hostname : '';\n    if (_stHost === '127.0.0.1' || _stHost === 'localhost' || _stHost === '[::1]') {\n        return plainRequest;\n    }`;
            out = out.replace(rcAnchor, () => rcPatch);
            changed = true;
        }

        if (!out.includes('_stNativeGzipStreamV14')) {
            const sizeBlockAnchor = [
                '    const textEncoder = new TextEncoder();',
                '    const encodedBody = textEncoder.encode(requestBody);',
                '    const bodySize = encodedBody.byteLength;',
                '    const minBytes = Number(requestCompressionConfig.minPayloadSize) || 0;',
                '    const maxBytes = Number(requestCompressionConfig.maxPayloadSize) || 0;',
                '',
                '    if (bodySize < minBytes || (maxBytes > 0 && bodySize > maxBytes)) {',
                '        return plainRequest;',
                '    }',
            ].join('\n');
            if (!out.includes(sizeBlockAnchor)) return { status: 'incompatible' };
            const nativeStreamBlock = [
                '    const minBytes = Number(requestCompressionConfig.minPayloadSize) || 0;',
                '    const maxBytes = Number(requestCompressionConfig.maxPayloadSize) || 0;',
                '    // [ST-LagFix v14.0.0] _stNativeGzipStreamV14',
                "    if (typeof CompressionStream === 'function' && typeof Blob === 'function' && typeof Response === 'function') {",
                '        let _stStream = null;',
                "        const _stAbort = typeof AbortController === 'function' ? new AbortController() : null;",
                '        try {',
                '            const _stBlob = new Blob([requestBody]);',
                '            const _stBlobSize = _stBlob.size;',
                '            if (_stBlobSize < minBytes || (maxBytes > 0 && _stBlobSize > maxBytes)) {',
                '                return plainRequest;',
                '            }',
                "            _stStream = _stBlob.stream().pipeThrough(new CompressionStream('gzip'), _stAbort ? { signal: _stAbort.signal } : undefined);",
                '            const _stCompressedAb = await withTimeout(',
                '                new Response(_stStream).arrayBuffer(),',
                '                requestCompressionConfig.timeout,',
                "                'compress_stream_gzip',",
                '            );',
                '            const _stGzBody = new Uint8Array(_stCompressedAb);',
                '            if (!_stGzBody.byteLength || _stGzBody.byteLength >= _stBlobSize) {',
                '                return plainRequest;',
                '            }',
                '            const _stHeaders = new Headers(plainRequest.headers ?? {});',
                "            _stHeaders.set('Content-Encoding', 'gzip');",
                '            return {',
                '                ...plainRequest,',
                '                headers: _stHeaders,',
                '                body: _stGzBody,',
                '            };',
                '        } catch (_stStreamErr) {',
                '            try { _stAbort?.abort(); } catch {}',
                '            try { _stStream?.cancel?.().catch(() => {}); } catch {}',
                "            console.warn('Native CompressionStream gzip failed, falling back to fflate.', _stStreamErr);",
                '        }',
                '    }',
                '',
                '    const textEncoder = new TextEncoder();',
                '    const encodedBody = textEncoder.encode(requestBody);',
                '    const bodySize = encodedBody.byteLength;',
                '',
                '    if (bodySize < minBytes || (maxBytes > 0 && bodySize > maxBytes)) {',
                '        return plainRequest;',
                '    }',
            ].join('\n');
            out = out.replace(sizeBlockAnchor, () => nativeStreamBlock);
            changed = true;
        }

        return changed ? { status: 'applied', content: out } : { status: 'already_applied' };
    });
    if (rRc.changed) appliedParts.push('Bỏ nén gzip trên localhost & dùng CompressionStream gzip trên LAN (request-compression.js)');
    if (rRc.status === 'failed') failedParts.push(rRc.reason || 'Patch failed');
    if (rRc.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/request-compression.js', needle: 'export async function compressRequest' });
}

/**
 * @param {string} stPath
 * @param {import('../patch-primitives.mjs').BackupSession} backup
 * @param {import('../patcher.mjs').IncompatibleHookInfo[]} incompatibleFiles
 * @param {string[]} appliedParts
 * @param {string[]} failedParts
 * @returns {Promise<void>}
 */
async function patchPromptManagerJs(stPath, backup, incompatibleFiles, appliedParts, failedParts) {
    const pmPath = path.join(stPath, 'public/scripts/PromptManager.js');
    if (!fs.existsSync(pmPath)) return;

    const rPm = await patchJsFile(backup, pmPath, (src) => {
        if (src.includes('_stFastPromptToggleV51')) return { status: 'already_applied' };
        const oldStockToggle = [
            '        // Enable and disable prompts',
            '        this.handleToggle = (event) => {',
            "            const promptID = event.target.closest('.' + this.configuration.prefix + 'prompt_manager_prompt').dataset.pmIdentifier;",
            '            const promptOrderEntry = this.getPromptOrderEntry(this.activeCharacter, promptID);',
            '            const counts = this.tokenHandler.getCounts();',
            '',
            '            counts[promptID] = null;',
            '            promptOrderEntry.enabled = !promptOrderEntry.enabled;',
            '            this.render();',
            '            this.saveServiceSettings();',
            '        };',
        ].join('\n');
        const oldV500Toggle = [
            '        // [ST-LagFix v5.0.0] _stFastPromptToggle: instant in-place row update (<1ms) + debounced token/order refresh',
            '        this.handleToggle = (event) => {',
            "            const rowEl = event.target.closest('.' + this.configuration.prefix + 'prompt_manager_prompt');",
            '            if (!rowEl) return;',
            '            const promptID = rowEl.dataset.pmIdentifier;',
            '            const promptOrderEntry = this.getPromptOrderEntry(this.activeCharacter, promptID);',
            '            if (!promptOrderEntry) return;',
            '            const counts = this.tokenHandler.getCounts();',
            '            counts[promptID] = null;',
            '            promptOrderEntry.enabled = !promptOrderEntry.enabled;',
            "            rowEl.classList.toggle(this.configuration.prefix + 'prompt_manager_prompt_disabled', !promptOrderEntry.enabled);",
            "            const toggleIcon = rowEl.querySelector('.prompt-manager-toggle-action');",
            '            if (toggleIcon) {',
            "                toggleIcon.classList.toggle('fa-toggle-on', promptOrderEntry.enabled);",
            "                toggleIcon.classList.toggle('fa-toggle-off', !promptOrderEntry.enabled);",
            '            }',
            '            this.saveServiceSettings();',
            '            clearTimeout(this._stToggleRenderTimer);',
            '            this._stToggleRenderTimer = setTimeout(() => {',
            '                this._stToggleRenderTimer = null;',
            '                this.render();',
            '            }, 400);',
            '        };',
        ].join('\n');
        const newHandleToggleV51 = [
            '        // [ST-LagFix v5.1.0] _stFastPromptToggleV51',
            "        if (!this._stToggleUnloadBound && typeof window !== 'undefined') {",
            '            this._stToggleUnloadBound = true;',
            '            const _stFlushPm = () => {',
            '                if (!this._stToggleRenderTimer) return;',
            '                clearTimeout(this._stToggleRenderTimer);',
            '                this._stToggleRenderTimer = null;',
            '                try { this.saveServiceSettings(); } catch {}',
            '            };',
            "            window.addEventListener('pagehide', _stFlushPm);",
            "            window.addEventListener('beforeunload', _stFlushPm);",
            '        }',
            '        this.handleToggle = (event) => {',
            "            const rowEl = event.target.closest('.' + this.configuration.prefix + 'prompt_manager_prompt');",
            '            if (!rowEl) return;',
            '            const promptID = rowEl.dataset.pmIdentifier;',
            '            const promptOrderEntry = this.getPromptOrderEntry(this.activeCharacter, promptID);',
            '            if (!promptOrderEntry) return;',
            '            const counts = this.tokenHandler.getCounts();',
            '            counts[promptID] = null;',
            '            promptOrderEntry.enabled = !promptOrderEntry.enabled;',
            "            rowEl.classList.toggle(this.configuration.prefix + 'prompt_manager_prompt_disabled', !promptOrderEntry.enabled);",
            "            const toggleIcon = rowEl.querySelector('.prompt-manager-toggle-action');",
            '            if (toggleIcon) {',
            "                toggleIcon.classList.toggle('fa-toggle-on', promptOrderEntry.enabled);",
            "                toggleIcon.classList.toggle('fa-toggle-off', !promptOrderEntry.enabled);",
            '            }',
            '            clearTimeout(this._stToggleRenderTimer);',
            '            this._stToggleRenderTimer = setTimeout(() => {',
            '                this._stToggleRenderTimer = null;',
            '                this.saveServiceSettings();',
            '                this.render();',
            '            }, 300);',
            '        };',
        ].join('\n');
        if (src.includes(oldV500Toggle)) return { status: 'applied', content: src.replace(oldV500Toggle, () => newHandleToggleV51) };
        if (src.includes(oldStockToggle)) return { status: 'applied', content: src.replace(oldStockToggle, () => newHandleToggleV51) };
        return { status: 'incompatible' };
    });
    if (rPm.changed) appliedParts.push('Bật/tắt Prompt tức thì + gộp lưu hàng loạt (PromptManager.js)');
    if (rPm.status === 'failed') failedParts.push(rPm.reason || 'Patch failed');
    if (rPm.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/PromptManager.js', needle: 'this.handleToggle = (event) =>' });

    const rPmDrag = await patchJsFile(backup, pmPath, (src) => {
        if (src.includes('_stLazyDragV114')) return { status: 'already_applied' };
        const oldMakeDrag = `    makeDraggable() {\n        $(\`#\${this.configuration.prefix}prompt_manager_list\`).sortable({\n            delay: this.configuration.sortableDelay,\n            handle: isMobile() ? '.drag-handle' : null,\n            items: \`.\${this.configuration.prefix}prompt_manager_prompt_draggable\`,\n            update: (event, ui) => {\n                const promptOrder = this.getPromptOrderForCharacter(this.activeCharacter);\n                const promptListElement = $(\`#\${this.configuration.prefix}prompt_manager_list\`).sortable('toArray', { attribute: 'data-pm-identifier' });\n                const idToObjectMap = new Map(promptOrder.map(prompt => [prompt.identifier, prompt]));\n                const updatedPromptOrder = promptListElement.map(identifier => idToObjectMap.get(identifier));\n\n                this.removePromptOrderForCharacter(this.activeCharacter);\n                this.addPromptOrderForCharacter(this.activeCharacter, updatedPromptOrder);\n\n                this.log(\`Prompt order updated for \${this.activeCharacter.name}.\`);\n\n                this.saveServiceSettings();\n            },\n        });\n    }`;
        const v7MakeDrag = `    // [ST-LagFix v7.0.0] _stLazyDragV7\n    makeDraggable() {\n        const listSel = \`#\${this.configuration.prefix}prompt_manager_list\`;\n        const initNow = () => {\n            const $list = $(listSel);\n            if (!$list.length || $list.hasClass('ui-sortable')) return;\n            $list.sortable({\n                delay: this.configuration.sortableDelay,\n                handle: isMobile() ? '.drag-handle' : null,\n                items: \`.\${this.configuration.prefix}prompt_manager_prompt_draggable\`,\n                update: () => {\n                    const promptOrder = this.getPromptOrderForCharacter(this.activeCharacter);\n                    const promptListElement = $(listSel).sortable('toArray', { attribute: 'data-pm-identifier' });\n                    const idToObjectMap = new Map(promptOrder.map(prompt => [prompt.identifier, prompt]));\n                    const updatedPromptOrder = promptListElement.map(identifier => idToObjectMap.get(identifier));\n\n                    this.removePromptOrderForCharacter(this.activeCharacter);\n                    this.addPromptOrderForCharacter(this.activeCharacter, updatedPromptOrder);\n\n                    this.log(\`Prompt order updated for \${this.activeCharacter.name}.\`);\n\n                    this.saveServiceSettings();\n                },\n            });\n        };\n        const drawer = document.getElementById('left-nav-panel');\n        if (!drawer || drawer.classList.contains('openDrawer')) {\n            initNow();\n            return;\n        }\n        const onceInit = () => initNow();\n        drawer.addEventListener('pointerenter', onceInit, { once: true, passive: true });\n        drawer.addEventListener('pointerdown', onceInit, { once: true, passive: true });\n        document.getElementById('leftNavDrawerIcon')?.addEventListener('click', onceInit, { once: true, passive: true });\n        document.getElementById('sys-settings-button')?.addEventListener('click', onceInit, { once: true, passive: true });\n        if (typeof MutationObserver === 'function' && !drawer.dataset.stPmDragObs) {\n            drawer.dataset.stPmDragObs = '1';\n            const obs = new MutationObserver(() => {\n                if (drawer.classList.contains('openDrawer')) {\n                    obs.disconnect();\n                    initNow();\n                }\n            });\n            obs.observe(drawer, { attributes: true, attributeFilter: ['class'] });\n        }\n    }`;
        const newMakeDrag = `    // [ST-LagFix v11.4.0] _stLazyDragV7 _stLazyDragV114\n    makeDraggable() {\n        const listSel = \`#\${this.configuration.prefix}prompt_manager_list\`;\n        const initNow = () => {\n            const $list = $(listSel);\n            if (!$list.length || $list.hasClass('ui-sortable')) return;\n            $list.sortable({\n                delay: this.configuration.sortableDelay,\n                handle: isMobile() ? '.drag-handle' : null,\n                items: \`.\${this.configuration.prefix}prompt_manager_prompt_draggable\`,\n                update: () => {\n                    const promptOrder = this.getPromptOrderForCharacter(this.activeCharacter);\n                    const promptListElement = $(listSel).sortable('toArray', { attribute: 'data-pm-identifier' });\n                    const idToObjectMap = new Map(promptOrder.map(prompt => [prompt.identifier, prompt]));\n                    const updatedPromptOrder = promptListElement.map(identifier => idToObjectMap.get(identifier));\n\n                    this.removePromptOrderForCharacter(this.activeCharacter);\n                    this.addPromptOrderForCharacter(this.activeCharacter, updatedPromptOrder);\n\n                    this.log(\`Prompt order updated for \${this.activeCharacter.name}.\`);\n\n                    this.saveServiceSettings();\n                },\n            });\n        };\n        const scheduleIdle = () => {\n            const listEl = document.querySelector(listSel);\n            if (listEl && !listEl.dataset.stPmLazyBound) {\n                listEl.dataset.stPmLazyBound = '1';\n                listEl.addEventListener('pointerenter', initNow, { once: true, passive: true });\n                listEl.addEventListener('pointerdown', initNow, { once: true, passive: true });\n                listEl.addEventListener('touchstart', initNow, { once: true, passive: true });\n            }\n            const runIfOpen = () => {\n                const d = document.getElementById('left-nav-panel');\n                if (!d || d.classList.contains('openDrawer')) initNow();\n            };\n            if (typeof requestIdleCallback === 'function') {\n                requestIdleCallback(runIfOpen, { timeout: 1500 });\n            } else {\n                setTimeout(runIfOpen, 450);\n            }\n        };\n        const drawer = document.getElementById('left-nav-panel');\n        if (!drawer || drawer.classList.contains('openDrawer')) {\n            scheduleIdle();\n            return;\n        }\n        if (typeof MutationObserver === 'function' && !drawer.dataset.stPmDragObs) {\n            drawer.dataset.stPmDragObs = '1';\n            const obs = new MutationObserver(() => {\n                if (drawer.classList.contains('openDrawer')) {\n                    obs.disconnect();\n                    scheduleIdle();\n                }\n            });\n            obs.observe(drawer, { attributes: true, attributeFilter: ['class'] });\n        }\n    }`;
        if (src.includes(v7MakeDrag)) return { status: 'applied', content: src.replace(v7MakeDrag, () => newMakeDrag) };
        if (src.includes(oldMakeDrag)) return { status: 'applied', content: src.replace(oldMakeDrag, () => newMakeDrag) };
        return { status: 'incompatible' };
    });
    if (rPmDrag.changed) appliedParts.push('Lười khởi tạo PromptManager sortable (PromptManager.js)');
    if (rPmDrag.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/PromptManager.js', needle: 'makeDraggable()' });
    if (rPmDrag.status === 'failed') failedParts.push(rPmDrag.reason || 'Patch failed');

    const rPmVis = await patchJsFile(backup, pmPath, (src) => {
        if (src.includes('_stPmVisibilityGateV14')) return { status: 'already_applied' };
        const renderHeadAnchor = [
            '    render(afterTryGenerate = true) {',
            "        if (main_api !== 'openai') return;",
            '',
            "        if ('character' === this.configuration.promptOrder.strategy && null === this.activeCharacter) return;",
            '        this.error = null;',
        ].join('\n');
        if (!src.includes(renderHeadAnchor)) return { status: 'incompatible' };
        const renderHeadRepl = [
            '    render(afterTryGenerate = true) {',
            "        if (main_api !== 'openai') return;",
            '',
            "        if ('character' === this.configuration.promptOrder.strategy && null === this.activeCharacter) return;",
            '        this.error = null;',
            '',
            '        // [ST-LagFix v14.0.0] _stPmVisibilityGateV14',
            "        const _stPmDrawer = typeof document !== 'undefined' ? document.getElementById('left-nav-panel') : null;",
            "        if (_stPmDrawer && _stPmDrawer.classList?.contains('closedDrawer')) {",
            '            this._stPmDirty = true;',
            '            this._stPmPendingTryGen = Boolean(this._stPmPendingTryGen || afterTryGenerate);',
            "            if (!this._stPmVisObsBound && typeof MutationObserver === 'function') {",
            '                this._stPmVisObsBound = true;',
            '                const _stPmVisObs = new MutationObserver(() => {',
            "                    if (!_stPmDrawer.classList?.contains('closedDrawer') && this._stPmDirty) {",
            '                        const _stNeedTry = Boolean(this._stPmPendingTryGen);',
            '                        this._stPmDirty = false;',
            '                        this._stPmPendingTryGen = false;',
            '                        this.render(false);',
            "                        if (_stNeedTry && typeof this.tryGenerate === 'function') {",
            '                            const _stCanRun = () => {',
            "                                if (typeof main_api !== 'undefined' && main_api !== 'openai') return false;",
            "                                if ('character' === this.configuration?.promptOrder?.strategy && null === this.activeCharacter) return false;",
            "                                if (_stPmDrawer.classList?.contains('closedDrawer')) {",
            '                                    this._stPmDirty = true;',
            '                                    this._stPmPendingTryGen = Boolean(this._stPmPendingTryGen || _stNeedTry);',
            '                                    return false;',
            '                                }',
            '                                return true;',
            '                            };',
            '                            const _stRunTry = () => {',
            '                                if (!_stCanRun()) return;',
            "                                const _stWait = typeof waitUntilCondition === 'function'",
            '                                    ? waitUntilCondition(() => !is_send_press && !is_group_generating, 1024 * 1024, 100)',
            '                                    : true;',
            '                                Promise.resolve(_stWait).then(() => {',
            '                                    if (!_stCanRun()) return;',
            '                                    return Promise.resolve(this.tryGenerate()).then(() => {',
            '                                        if (_stCanRun()) {',
            '                                            this.render(false);',
            '                                        }',
            '                                    });',
            '                                }).catch(() => {});',
            '                            };',
            "                            if (typeof setTimeout === 'function') setTimeout(_stRunTry, 0);",
            '                            else _stRunTry();',
            '                        }',
            '                    }',
            '                });',
            "                _stPmVisObs.observe(_stPmDrawer, { attributes: true, attributeFilter: ['class'] });",
            '            }',
            '            return;',
            '        }',
            '        this._stPmDirty = false;',
            '        this._stPmPendingTryGen = false;',
        ].join('\n');
        return { status: 'applied', content: src.replace(renderHeadAnchor, () => renderHeadRepl) };
    });
    if (rPmVis.changed) appliedParts.push('Cổng hiển thị PromptManager.render() khi panel đóng (PromptManager.js)');
    if (rPmVis.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/PromptManager.js', needle: 'render(afterTryGenerate = true)' });
    if (rPmVis.status === 'failed') failedParts.push(rPmVis.reason || 'Patch failed');
}

/**
 * @param {string} stPath
 * @param {import('../patch-primitives.mjs').BackupSession} backup
 * @param {import('../patcher.mjs').IncompatibleHookInfo[]} incompatibleFiles
 * @param {string[]} appliedParts
 * @param {string[]} failedParts
 * @returns {Promise<void>}
 */
async function patchExtensionsJs(stPath, backup, incompatibleFiles, appliedParts, failedParts) {
    const extJsPath = path.join(stPath, 'public/scripts/extensions.js');
    if (!fs.existsSync(extJsPath)) return;
    const rExtJs = await patchJsFile(backup, extJsPath, (src) => {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions.js', src)) return { status: 'already_applied' };
        let out = src;
        let changed = false;
        if (!out.includes('_stExtPopperNoScroll')) {
            const oldExtPop = [
                '    let popper = Popper.createPopper(button.get(0), dropdown.get(0), {',
                "        placement: 'top-start',",
                '    });',
            ].join('\n');
            if (!out.includes(oldExtPop)) return { status: 'incompatible' };
            const newExtPop = [
                '    // [ST-LagFix v5.1.0] _stExtPopperNoScroll',
                '    let popper = Popper.createPopper(button.get(0), dropdown.get(0), {',
                "        placement: 'top-start',",
                "        modifiers: [{ name: 'eventListeners', options: { scroll: false } }],",
                '    });',
            ].join('\n');
            out = out.replace(oldExtPop, () => newExtPop);
            changed = true;
        }
        if (out.includes('export function saveMetadataDebounced()') && !out.includes('_stMetaDebCoalesceV121')) {
            const metaBlockRe = /export function cancelDebouncedMetadataSave\(\) \{\r?\n    if \(saveMetadataTimeout\) \{\r?\n        console\.debug\('Debounced metadata save cancelled'\);\r?\n        clearTimeout\(saveMetadataTimeout\);\r?\n        saveMetadataTimeout = null;\r?\n    \}\r?\n\}\r?\n\r?\nexport function saveMetadataDebounced\(\) \{\r?\n    const context = getContext\(\);\r?\n    const groupId = context\.groupId;\r?\n    const characterId = context\.characterId;\r?\n\r?\n    cancelDebouncedMetadataSave\(\);\r?\n\r?\n    saveMetadataTimeout = setTimeout\(async \(\) => \{\r?\n        const newContext = getContext\(\);\r?\n\r?\n        if \(groupId !== newContext\.groupId\) \{\r?\n            console\.warn\('Group changed, not saving metadata'\);\r?\n            return;\r?\n        \}\r?\n\r?\n        if \(characterId !== newContext\.characterId\) \{\r?\n            console\.warn\('Character changed, not saving metadata'\);\r?\n            return;\r?\n        \}\r?\n\r?\n        console\.debug\('Saving metadata\.\.\.'\);\r?\n        await newContext\.saveMetadata\(\);\r?\n        console\.debug\('Saved metadata\.\.\.'\);\r?\n    \}, debounce_timeout\.relaxed\);/;
            if (metaBlockRe.test(out)) {
                const metaNew = [
                    'let _stMetaDebAt = 0;',
                    "let _stMetaDebKey = '';",
                    'export function cancelDebouncedMetadataSave() {',
                    '    _stMetaDebAt = 0;',
                    "    _stMetaDebKey = '';",
                    '    if (saveMetadataTimeout) {',
                    "        console.debug('Debounced metadata save cancelled');",
                    '        clearTimeout(saveMetadataTimeout);',
                    '        saveMetadataTimeout = null;',
                    '    }',
                    '}',
                    '',
                    'export function saveMetadataDebounced() {',
                    '    const context = getContext();',
                    '    const groupId = context.groupId;',
                    '    const characterId = context.characterId;',
                    "    const _stDebKey = `${groupId ?? ''}|${characterId ?? ''}`;",
                    '    // [ST-LagFix v12.1.0] _stMetaDebCoalesceV121',
                    '    if (saveMetadataTimeout && _stMetaDebKey === _stDebKey && (Date.now() - _stMetaDebAt) < 60) {',
                    '        return;',
                    '    }',
                    '',
                    '    cancelDebouncedMetadataSave();',
                    '    _stMetaDebAt = Date.now();',
                    '    _stMetaDebKey = _stDebKey;',
                    '',
                    '    saveMetadataTimeout = setTimeout(async () => {',
                    '        saveMetadataTimeout = null;',
                    '        _stMetaDebAt = 0;',
                    "        _stMetaDebKey = '';",
                    '        const newContext = getContext();',
                    '',
                    '        if (groupId !== newContext.groupId) {',
                    "            console.warn('Group changed, not saving metadata');",
                    '            return;',
                    '        }',
                    '',
                    '        if (characterId !== newContext.characterId) {',
                    "            console.warn('Character changed, not saving metadata');",
                    '            return;',
                    '        }',
                    '',
                    "        console.debug('Saving metadata...');",
                    '        await newContext.saveMetadata();',
                    "        console.debug('Saved metadata...');",
                    '    }, debounce_timeout.relaxed);',
                ].join('\n');
                out = out.replace(metaBlockRe, () => metaNew);
                changed = true;
            }
        }
        return changed ? { status: 'applied', content: out } : { status: 'already_applied' };
    });
    if (rExtJs.changed) appliedParts.push('Ngắt Popper scroll reflow ẩn + gom bão metadata debounce (extensions.js)');
    if (rExtJs.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/extensions.js', needle: 'Popper.createPopper' });
    if (rExtJs.status === 'failed') failedParts.push(rExtJs.reason || 'Patch failed');
}

/**
 * @param {string} stPath
 * @param {import('../patch-primitives.mjs').BackupSession} backup
 * @param {import('../patcher.mjs').IncompatibleHookInfo[]} incompatibleFiles
 * @param {string[]} appliedParts
 * @param {string[]} failedParts
 * @returns {Promise<void>}
 */
async function patchKeyboardJs(stPath, backup, incompatibleFiles, appliedParts, failedParts) {
    const kbJsPath = path.join(stPath, 'public/scripts/keyboard.js');
    if (!fs.existsSync(kbJsPath)) return;
    const rKb = await patchJsFile(backup, kbJsPath, (src) => {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/keyboard.js', src)) return { status: 'already_applied' };
        const newObsBlock = [
            '// [ST-LagFix v11.3.0] _stFastKeyboardObserver _stFastKeyboardObserverV113',
            'let _stCombinedInteractableSel = null;',
            'const _stKbDeferredStreamRoots = new Set();',
            "const _stIsStreamTextMutation = (t) => Boolean(t && t.nodeType === 1 && (t.classList?.contains('mes_text') || t.classList?.contains('st-v8-stream-tail') || t.classList?.contains('st-v8-stream-block') || t.closest?.('.mes_text')));",
            'const _stFlushKbStreamDeferred = () => {',
            '    if (!_stKbDeferredStreamRoots.size) return;',
            '    const batch = Array.from(_stKbDeferredStreamRoots);',
            '    _stKbDeferredStreamRoots.clear();',
            '    for (let i = 0; i < batch.length; i++) {',
            '        if (batch[i]?.isConnected) handleNodeChange(batch[i]);',
            '    }',
            '};',
            "if (typeof globalThis !== 'undefined') {",
            '    (globalThis.__ST_STREAM_SETTLED_HOOKS__ ||= new Set()).add(_stFlushKbStreamDeferred);',
            '}',
            'const observer = new MutationObserver(mutations => {',
            "    const streamActive = typeof globalThis !== 'undefined' && globalThis.__ST_STREAM_ACTIVE__ === true;",
            '    const addedRoots = new Set();',
            '    const stateChangedRoots = new Set();',
            '    const selfOnlyTargets = new Set();',
            '    for (let i = 0; i < mutations.length; i++) {',
            '        const mutation = mutations[i];',
            "        if (mutation.type === 'childList') {",
            '            if (streamActive && _stIsStreamTextMutation(mutation.target)) {',
            '                _stKbDeferredStreamRoots.add(mutation.target);',
            '                continue;',
            '            }',
            '            for (const n of mutation.addedNodes) {',
            '                if (n.nodeType === Node.ELEMENT_NODE) addedRoots.add(n);',
            '            }',
            "        } else if (mutation.type === 'attributes' && mutation.attributeName === 'class') {",
            '            const target = mutation.target;',
            '            if (!target || target.nodeType !== 1) continue;',
            "            const oldCls = mutation.oldValue || '';",
            "            const newCls = target.getAttribute('class') || '';",
            '            const oldDis = oldCls.includes(DISABLED_CONTROL_CLASS) || oldCls.includes(NOT_FOCUSABLE_CONTROL_CLASS);',
            '            const newDis = target.classList.contains(DISABLED_CONTROL_CLASS) || target.classList.contains(NOT_FOCUSABLE_CONTROL_CLASS);',
            '            if (oldDis !== newDis) {',
            '                stateChangedRoots.add(target);',
            "            } else if (!target.classList.contains(INTERACTABLE_CONTROL_CLASS) || (newCls.includes('scroll-reset-container') && !target.__stScrollResetBound)) {",
            '                selfOnlyTargets.add(target);',
            '            }',
            '        }',
            '    }',
            '    addedRoots.forEach(handleNodeChange);',
            '    stateChangedRoots.forEach((t) => { if (!addedRoots.has(t)) handleNodeChange(t); });',
            '    selfOnlyTargets.forEach((t) => {',
            '        if (addedRoots.has(t) || stateChangedRoots.has(t)) return;',
            '        if (!t.classList.contains(INTERACTABLE_CONTROL_CLASS) && isKeyboardInteractable(t)) {',
            '            makeKeyboardInteractable(t);',
            '        }',
            "        if (t.classList.contains('scroll-reset-container')) {",
            '            applyScrollResetBehavior(t);',
            '        }',
            '    });',
            '});',
        ].join('\n');

        if (src.includes('_stFastKeyboardObserver')) {
            const oldV51ObsRe = /\/\/ \[ST-LagFix v5\.1\.0\] _stFastKeyboardObserver[\s\S]*?const observer = new MutationObserver\(mutations => \{[\s\S]*?\n\}\);/;
            if (oldV51ObsRe.test(src)) {
                return { status: 'applied', content: src.replace(oldV51ObsRe, () => newObsBlock) };
            }
            return { status: 'incompatible' };
        }

        const oldObsBlock = [
            'const observer = new MutationObserver(mutations => {',
            '    mutations.forEach(mutation => {',
            "        if (mutation.type === 'childList') {",
            '            mutation.addedNodes.forEach(handleNodeChange);',
            '        }',
            "        if (mutation.type === 'attributes') {",
            '            const target = mutation.target;',
            "            if (mutation.attributeName === 'class' && target instanceof Element) {",
            '                handleNodeChange(target);',
            '            }',
            '        }',
            '    });',
            '});',
        ].join('\n');
        const oldReg = 'export function registerInteractableType(interactableSelector, { disabledByDefault = false, notFocusableByDefault = false } = {}) {\n    interactableSelectors.push(interactableSelector);';
        const oldGetAll = 'function getAllInteractables(element) {\n    // Query each selector individually and combine all to a big array to return\n    return [].concat(...interactableSelectors.map(selector => Array.from(element.querySelectorAll(`${selector}`))));\n}';
        const oldApplySr = "const applyScrollResetBehavior = (container) => {\n    container.addEventListener('focusout', (e) => {";
        const oldObserveCall = "    observer.observe(document.body, {\n        childList: true,\n        subtree: true,\n        attributes: true,\n        attributeFilter: ['class'],\n    });";
        if (!src.includes(oldObsBlock) || !src.includes(oldReg) || !src.includes(oldGetAll) || !src.includes(oldApplySr) || !src.includes(oldObserveCall)) {
            return { status: 'incompatible' };
        }
        let out = src;
        out = out.replace(oldObsBlock, () => newObsBlock);
        out = out.replace(oldReg, () => 'export function registerInteractableType(interactableSelector, { disabledByDefault = false, notFocusableByDefault = false } = {}) {\n    interactableSelectors.push(interactableSelector);\n    _stCombinedInteractableSel = null;');
        out = out.replace(oldGetAll, () => "function getAllInteractables(element) {\n    if (_stCombinedInteractableSel === null) {\n        _stCombinedInteractableSel = interactableSelectors.join(',');\n    }\n    try {\n        return _stCombinedInteractableSel ? Array.from(element.querySelectorAll(_stCombinedInteractableSel)) : [];\n    } catch {\n        return [].concat(...interactableSelectors.map(selector => Array.from(element.querySelectorAll(`${selector}`))));\n    }\n}");
        out = out.replace(oldApplySr, () => "const applyScrollResetBehavior = (container) => {\n    if (!container || container.__stScrollResetBound) return;\n    container.__stScrollResetBound = true;\n    container.addEventListener('focusout', (e) => {");
        out = out.replace(oldObserveCall, () => "    observer.observe(document.body, {\n        childList: true,\n        subtree: true,\n        attributes: true,\n        attributeOldValue: true,\n        attributeFilter: ['class'],\n    });");
        return { status: 'applied', content: out };
    });
    if (rKb.changed) appliedParts.push('Cắt bão MutationObserver 28x querySelectorAll (keyboard.js)');
    if (rKb.status === 'failed') failedParts.push(rKb.reason || 'Patch failed');
    if (rKb.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/keyboard.js', needle: 'const observer = new MutationObserver' });
}

/**
 * @param {string} stPath
 * @param {import('../patch-primitives.mjs').BackupSession} backup
 * @param {import('../patcher.mjs').IncompatibleHookInfo[]} incompatibleFiles
 * @param {string[]} appliedParts
 * @param {string[]} failedParts
 * @returns {Promise<void>}
 */
async function patchStructuredCloneMapJs(stPath, backup, incompatibleFiles, appliedParts, failedParts) {
    const scmPath = path.join(stPath, 'public/scripts/util/StructuredCloneMap.js');
    if (!fs.existsSync(scmPath)) return;
    const rScm = await patchJsFile(backup, scmPath, (src) => {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/util/StructuredCloneMap.js', src)) return { status: 'already_applied' };
        const clsAnchor = 'export class StructuredCloneMap extends Map {';
        const setOld = 'const clonedValue = structuredClone(value);';
        const getOld = 'return structuredClone(value);';
        if (!src.includes(clsAnchor) || !src.includes(setOld) || !src.includes(getOld)) {
            return { status: 'incompatible' };
        }
        const cloneHelper = `// [ST-LagFix v6.2.0] _stFastCloneV62
function _stFastCloneJson(val, depth = 0) {
    if (val === null || typeof val !== 'object') return val;
    if (depth > 48) return structuredClone(val);
    if (Array.isArray(val)) {
        const len = val.length;
        const out = new Array(len);
        for (let i = 0; i < len; i++) {
            const v = val[i];
            out[i] = (v !== null && typeof v === 'object') ? _stFastCloneJson(v, depth + 1) : v;
        }
        return out;
    }
    const proto = Object.getPrototypeOf(val);
    if (proto !== Object.prototype && proto !== null) return structuredClone(val);
    const out = {};
    for (const k in val) {
        if (Object.hasOwn(val, k)) {
            const v = val[k];
            out[k] = (v !== null && typeof v === 'object') ? _stFastCloneJson(v, depth + 1) : v;
        }
    }
    return out;
}

`;
        let out = src.replace(clsAnchor, () => cloneHelper + clsAnchor);
        out = out.replace(setOld, () => 'const clonedValue = _stFastCloneJson(value);');
        out = out.replace(getOld, () => 'return _stFastCloneJson(value);');
        return { status: 'applied', content: out };
    });
    if (rScm.changed) appliedParts.push('Fast Plain-JSON Clone cho StructuredCloneMap (6.5×)');
    if (rScm.status === 'failed') failedParts.push(rScm.reason || 'Patch failed');
    if (rScm.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/util/StructuredCloneMap.js', needle: 'export class StructuredCloneMap extends Map' });
}

/**
 * @param {string} stPath
 * @param {import('../patch-primitives.mjs').BackupSession} backup
 * @param {import('../patcher.mjs').IncompatibleHookInfo[]} incompatibleFiles
 * @param {string[]} appliedParts
 * @param {string[]} failedParts
 * @returns {Promise<void>}
 */
async function patchStContextJs(stPath, backup, incompatibleFiles, appliedParts, failedParts) {
    const stCtxPath = path.join(stPath, 'public/scripts/st-context.js');
    if (!fs.existsSync(stCtxPath)) return;
    const rCtx = await patchJsFile(backup, stCtxPath, (src) => {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/st-context.js', src)) return { status: 'already_applied' };
        const startAnchor = 'export function getContext() {\n    return {\n';
        const endAnchor = '\n    };\n}\n\nexport default getContext;';
        const sIdx = src.indexOf(startAnchor);
        const eIdx = src.indexOf(endAnchor, sIdx > -1 ? sIdx : 0);
        if (sIdx === -1 || eIdx === -1 || eIdx <= sIdx) return { status: 'incompatible' };
        const rawBody = src.slice(sIdx + startAnchor.length, eIdx);
        if (!rawBody.includes('accountStorage,') || !rawBody.includes('constants:')) {
            return { status: 'incompatible' };
        }

        const dynamicKeys = new Set([
            'chat', 'characters', 'groups', 'name1', 'name2',
            'characterId', 'groupId', 'chatId', 'onlineStatus',
            'maxContext', 'chatMetadata', 'streamingProcessor',
            'eventSource', 'tokenizers', 'extensionPrompts',
            'mainApi', 'extensionSettings', 'tags', 'tagMap',
            'menuType', 'chatCompletionSettings', 'textCompletionSettings',
            'powerUserSettings',
        ]);
        const splitTopEntries = (body) => {
            const outEntries = [];
            let depth = 0;
            let quote = null;
            let isLineComment = false;
            let isBlockComment = false;
            let start = 0;
            for (let i = 0; i < body.length; i++) {
                const c = body[i];
                const n = body[i + 1];
                if (isLineComment) {
                    if (c === '\n') isLineComment = false;
                    continue;
                }
                if (isBlockComment) {
                    if (c === '*' && n === '/') { isBlockComment = false; i++; }
                    continue;
                }
                if (quote) {
                    if (c === '\\') { i++; continue; }
                    if (c === quote) quote = null;
                    continue;
                }
                if (c === '/' && n === '/') { isLineComment = true; i++; continue; }
                if (c === '/' && n === '*') { isBlockComment = true; i++; continue; }
                if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
                if (c === '{' || c === '[' || c === '(') { depth++; continue; }
                if (c === '}' || c === ']' || c === ')') { depth = Math.max(0, depth - 1); continue; }
                if (depth === 0 && c === ',') {
                    outEntries.push(body.slice(start, i + 1));
                    start = i + 1;
                }
            }
            if (start < body.length && body.slice(start).trim()) {
                outEntries.push(body.slice(start));
            }
            return outEntries;
        };
        const keptEntries = [];
        for (const seg of splitTopEntries(rawBody)) {
            const stripped = seg.replace(/^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*/g, '');
            const km = stripped.match(/^([A-Za-z_$][\w$]*)\s*(?::|,|$)/);
            if (km && dynamicKeys.has(km[1])) continue;
            keptEntries.push(seg);
        }
        const staticBody = keptEntries.join('').replace(/^\n+/, '').replace(/\s+$/, '');
        const newBlock = `// [ST-LagFix v6.2.0] _stFastContextV62
let _stCachedContext = null;
function _stBuildContext() {
    const ctx = {
${staticBody}
    };
    Object.defineProperties(ctx, {
        chat: { enumerable: true, configurable: true, get: () => chat },
        characters: { enumerable: true, configurable: true, get: () => characters },
        groups: { enumerable: true, configurable: true, get: () => groups },
        name1: { enumerable: true, configurable: true, get: () => name1 },
        name2: { enumerable: true, configurable: true, get: () => name2 },
        characterId: { enumerable: true, configurable: true, get: () => this_chid },
        groupId: { enumerable: true, configurable: true, get: () => selected_group },
        chatId: { enumerable: true, configurable: true, get: () => selected_group ? groups.find(x => x.id == selected_group)?.chat_id : (characters[this_chid]?.chat) },
        onlineStatus: { enumerable: true, configurable: true, get: () => online_status },
        maxContext: { enumerable: true, configurable: true, get: () => Number(max_context) },
        chatMetadata: { enumerable: true, configurable: true, get: () => chat_metadata },
        streamingProcessor: { enumerable: true, configurable: true, get: () => streamingProcessor },
        eventSource: { enumerable: true, configurable: true, get: () => eventSource },
        tokenizers: { enumerable: true, configurable: true, get: () => tokenizers },
        extensionPrompts: { enumerable: true, configurable: true, get: () => extension_prompts },
        mainApi: { enumerable: true, configurable: true, get: () => main_api },
        extensionSettings: { enumerable: true, configurable: true, get: () => extension_settings },
        tags: { enumerable: true, configurable: true, get: () => tags },
        tagMap: { enumerable: true, configurable: true, get: () => tag_map },
        menuType: { enumerable: true, configurable: true, get: () => menu_type },
        chatCompletionSettings: { enumerable: true, configurable: true, get: () => oai_settings },
        textCompletionSettings: { enumerable: true, configurable: true, get: () => textgenerationwebui_settings },
        powerUserSettings: { enumerable: true, configurable: true, get: () => power_user },
    });
    return ctx;
}
export function getContext() {
    return _stCachedContext || (_stCachedContext = _stBuildContext());
}

export default getContext;`;
        return { status: 'applied', content: src.slice(0, sIdx) + newBlock + src.slice(eIdx + endAnchor.length) };
    });
    if (rCtx.changed) appliedParts.push('Zero-Alloc getContext() Singleton (st-context.js)');
    if (rCtx.status === 'failed') failedParts.push(rCtx.reason || 'Patch failed');
    if (rCtx.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/st-context.js', needle: 'export function getContext()' });
}

/**
 * @param {string} stPath
 * @param {import('../patch-primitives.mjs').BackupSession} backup
 * @param {import('../patcher.mjs').IncompatibleHookInfo[]} incompatibleFiles
 * @param {string[]} appliedParts
 * @param {string[]} failedParts
 * @returns {Promise<void>}
 */
async function patchA11yJs(stPath, backup, incompatibleFiles, appliedParts, failedParts) {
    const a11yPath = path.join(stPath, 'public/scripts/a11y.js');
    if (!fs.existsSync(a11yPath)) return;
    const rA11y = await patchJsFile(backup, a11yPath, (src) => {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/a11y.js', src)) return { status: 'already_applied' };
        const newA11yBlock = `// [ST-LagFix v11.3.0] _stA11yFastV7 _stA11yFastV113
const _stA11yRoleEntries = [
    [buttonSelectors, 'button'],
    [listSelectors, 'list'],
    [listItemSelectors, 'listitem'],
    [toolbarSelectors, 'toolbar'],
    [tabListSelectors, 'tablist'],
    [tabItemSelectors, 'tab'],
    ['#toast-container .toast', 'status'],
];

function applyA11yRules(element) {
    try {
        if (!element || element.nodeType !== Node.ELEMENT_NODE) return;
        const hasChildren = element.childElementCount > 0;
        for (let i = 0; i < _stA11yRoleEntries.length; i++) {
            const selector = _stA11yRoleEntries[i][0];
            const role = _stA11yRoleEntries[i][1];
            if (element.matches(selector) && element.getAttribute('role') !== role) {
                element.setAttribute('role', role);
            }
            if (!hasChildren) continue;
            const list = element.querySelectorAll(selector);
            for (let j = 0; j < list.length; j++) {
                const desc = list[j];
                if (desc.getAttribute('role') !== role) desc.setAttribute('role', role);
            }
        }
    } catch (error) {
        console.error('Error applying accessibility rules to element:', element, error);
    }
}

function setAccessibilityObserver() {
    applyA11yRules(document.body);

    const pending = new Set();
    const deferredStream = new Set();
    let rafId = 0;
    const isStreamText = (t) => Boolean(t && t.nodeType === 1 && (t.classList?.contains('mes_text') || t.classList?.contains('st-v8-stream-tail') || t.classList?.contains('st-v8-stream-block') || t.closest?.('.mes_text')));
    const drain = () => {
        rafId = 0;
        if (!pending.size) return;
        const t0 = performance.now();
        for (const node of pending) {
            pending.delete(node);
            if (node.isConnected) applyA11yRules(node);
            if (pending.size && performance.now() - t0 > 5) {
                rafId = requestAnimationFrame(drain);
                break;
            }
        }
    };
    const flushDeferredStream = () => {
        if (!deferredStream.size) return;
        for (const node of deferredStream) {
            if (node?.isConnected) pending.add(node);
        }
        deferredStream.clear();
        if (pending.size && !rafId) rafId = requestAnimationFrame(drain);
    };
    if (typeof globalThis !== 'undefined') {
        (globalThis.__ST_STREAM_SETTLED_HOOKS__ ||= new Set()).add(flushDeferredStream);
    }

    const observer = new MutationObserver((mutationsList) => {
        const streamActive = typeof globalThis !== 'undefined' && globalThis.__ST_STREAM_ACTIVE__ === true;
        for (let i = 0; i < mutationsList.length; i++) {
            const mutation = mutationsList[i];
            if (mutation.type !== 'childList' || !mutation.addedNodes.length) continue;
            if (streamActive && isStreamText(mutation.target)) {
                deferredStream.add(mutation.target);
                continue;
            }
            for (let j = 0; j < mutation.addedNodes.length; j++) {
                const addedNode = mutation.addedNodes[j];
                if (addedNode && addedNode.nodeType === Node.ELEMENT_NODE) {
                    pending.add(addedNode);
                }
            }
        }
        if (pending.size && !rafId) {
            rafId = requestAnimationFrame(drain);
        }
    });

    observer.observe(document.body, {
        childList: true,
        subtree: true,
    });
}`;
        if (src.includes('_stA11yFastV7')) {
            const oldV7BlockRe = /\/\/ \[ST-LagFix v7\.0\.0\] _stA11yFastV7[\s\S]*?observer\.observe\(document\.body, \{\r?\n        childList: true,\r?\n        subtree: true,\r?\n    \}\);\r?\n\}/;
            if (oldV7BlockRe.test(src)) {
                return { status: 'applied', content: src.replace(oldV7BlockRe, () => newA11yBlock) };
            }
            return { status: 'incompatible' };
        }
        const oldA11yBlock = `const a11yRules = {\n    [buttonSelectors]: (element) => {\n        element.setAttribute('role', 'button');\n    },\n    [listSelectors]: (element) => {\n        element.setAttribute('role', 'list');\n    },\n    [listItemSelectors]: (element) => {\n        element.setAttribute('role', 'listitem');\n    },\n    [toolbarSelectors]: (element) => {\n        element.setAttribute('role', 'toolbar');\n    },\n    [tabListSelectors]: (element) => {\n        element.setAttribute('role', 'tablist');\n    },\n    [tabItemSelectors]: (element) => {\n        element.setAttribute('role', 'tab');\n    },\n    '#toast-container .toast': (element) => {\n        element.setAttribute('role', 'status');\n    },\n};\n\n/**\n * Apply accessibility rules to an element.\n * @param {Element} element Element to process.\n */\nfunction applyA11yRules(element) {\n    try {\n        for (const [selector, rule] of Object.entries(a11yRules)) {\n            // Apply if the element directly matches the selector\n            if (element.matches(selector)) {\n                rule(element);\n            }\n            // Apply the rule to descendants\n            element.querySelectorAll(selector).forEach(rule);\n        }\n    } catch (error) {\n        console.error('Error applying accessibility rules to element:', element, error);\n    }\n}\n\nfunction setAccessibilityObserver() {\n    // Apply for existing elements\n    applyA11yRules(document.body);\n\n    // Setup observer for dynamic content\n    const observer = new MutationObserver((mutationsList) => {\n        for (const mutation of mutationsList) {\n            if (mutation.type === 'childList') {\n                for (const addedNode of mutation.addedNodes) {\n                    if (addedNode instanceof Element && addedNode.nodeType === Node.ELEMENT_NODE) {\n                        applyA11yRules(addedNode);\n                    }\n                }\n            }\n        }\n    });\n\n    observer.observe(document.body, {\n        childList: true,\n        subtree: true,\n    });\n}`;
        if (!src.includes(oldA11yBlock)) return { status: 'incompatible' };
        return { status: 'applied', content: src.replace(oldA11yBlock, () => newA11yBlock) };
    });
    if (rA11y.changed) appliedParts.push('Tối ưu a11y Observer <=5ms & bỏ quét node lá (a11y.js)');
    if (rA11y.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/a11y.js', needle: 'setAccessibilityObserver' });
    if (rA11y.status === 'failed') failedParts.push(rA11y.reason || 'Patch failed');
}

/**
 * @param {string} stPath
 * @param {import('../patch-primitives.mjs').BackupSession} backup
 * @param {import('../patcher.mjs').IncompatibleHookInfo[]} incompatibleFiles
 * @param {string[]} appliedParts
 * @param {string[]} failedParts
 * @returns {Promise<void>}
 */
async function patchPopperTargets(stPath, backup, incompatibleFiles, appliedParts, failedParts) {
    const sdPopPath = path.join(stPath, 'public/scripts/extensions/stable-diffusion/index.js');
    if (fs.existsSync(sdPopPath)) {
        const rSdPop = await patchJsFile(backup, sdPopPath, (src) => {
            if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions/stable-diffusion/index.js', src)) return { status: 'already_applied' };
            const oldPop = "    let popper = Popper.createPopper(button.get(0), dropdown.get(0), {\n        placement: 'top',\n    });";
            if (!src.includes(oldPop)) return { status: 'incompatible' };
            const newPop = "    // [ST-LagFix v7.0.0] _stPopperNoScrollV7\n    let popper = Popper.createPopper(button.get(0), dropdown.get(0), {\n        placement: 'top',\n        modifiers: [{ name: 'eventListeners', options: { scroll: false, resize: false } }],\n    });";
            return { status: 'applied', content: src.replace(oldPop, () => newPop) };
        });
        if (rSdPop.changed) appliedParts.push('Tắt Popper scroll listener ẩn SD (stable-diffusion/index.js)');
        if (rSdPop.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/extensions/stable-diffusion/index.js', needle: 'Popper.createPopper' });
        if (rSdPop.status === 'failed') failedParts.push(rSdPop.reason || 'Patch failed');
    }

    const chatsPopPath = path.join(stPath, 'public/scripts/chats.js');
    if (fs.existsSync(chatsPopPath)) {
        const rChatsPop = await patchJsFile(backup, chatsPopPath, (src) => {
            if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/chats.js', src)) return { status: 'already_applied' };
            const oldPop = "            const popper = Popper.createPopper(button, modal.get(0), { placement: 'bottom-end' });";
            if (!src.includes(oldPop)) return { status: 'incompatible' };
            const newPop = "            // [ST-LagFix v7.0.0] _stPopperNoScrollV7\n            const popper = Popper.createPopper(button, modal.get(0), { placement: 'bottom-end', modifiers: [{ name: 'eventListeners', options: { scroll: false, resize: false } }] });";
            return { status: 'applied', content: src.replace(oldPop, () => newPop) };
        });
        if (rChatsPop.changed) appliedParts.push('Tắt Popper scroll listener ẩn Attachments (chats.js)');
        if (rChatsPop.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/chats.js', needle: 'Popper.createPopper' });
        if (rChatsPop.status === 'failed') failedParts.push(rChatsPop.reason || 'Patch failed');
    }
}

/**
 * @param {string} stPath
 * @param {import('../patch-primitives.mjs').BackupSession} backup
 * @param {import('../patcher.mjs').IncompatibleHookInfo[]} incompatibleFiles
 * @param {string[]} appliedParts
 * @param {string[]} failedParts
 * @returns {Promise<void>}
 */
async function patchExpressionsJs(stPath, backup, incompatibleFiles, appliedParts, failedParts) {
    const exprPath = path.join(stPath, 'public/scripts/extensions/expressions/index.js');
    if (!fs.existsSync(exprPath)) return;
    const rExpr = await patchJsFile(backup, exprPath, (src) => {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions/expressions/index.js', src)) return { status: 'already_applied' };
        const workerAnchor = `async function moduleWorker({ newChat = false } = {}) {
    const context = getContext();

    // non-characters not supported
    if (!context.groupId && context.characterId === undefined) {
        removeExpression();
        return;
    }

    const vnMode = isVisualNovelMode();
    const vnWrapperVisible = $('#visual-novel-wrapper').is(':visible');

    if (vnMode) {
        $('#expression-wrapper').hide();
        $('#visual-novel-wrapper').show();
    } else {
        $('#expression-wrapper').show();
        $('#visual-novel-wrapper').hide();
    }

    const vnStateChanged = vnMode !== vnWrapperVisible;`;
        const offlineAnchor = `    const offlineMode = $('.expression_settings .offline_mode');
    if (!modules.includes('classify') && extension_settings.expressions.api == EXPRESSION_API.extras) {
        $('#open_chat_expressions').show();
        $('#no_chat_expressions').hide();
        offlineMode.css('display', 'block');
        lastCharacter = context.groupId || context.characterId;

        if (context.groupId) {
            await validateImages(spriteFolderName, true);
            await forceUpdateVisualNovelMode();
        }

        return;
    } else {
        // force reload expressions list on connect to API
        if (offlineMode.is(':visible')) {
            expressionsList = null;
            spriteCache = {};
            expressionsList = await getExpressionsList();
            await validateImages(spriteFolderName, true);
            await forceUpdateVisualNovelMode();
        }

        if (context.groupId && !Array.isArray(spriteCache[spriteFolderName])) {
            await validateImages(spriteFolderName, true);
            await forceUpdateVisualNovelMode();
        }

        offlineMode.css('display', 'none');
    }`;
        if (!src.includes(workerAnchor) || !src.includes(offlineAnchor)) return { status: 'incompatible' };
        const workerRepl = `// [ST-LagFix v11.4.0] _stExprNoThrashV114
let _stLastVnMode = null;
let _stLastOfflineVis = null;
async function moduleWorker({ newChat = false } = {}) {
    if (!newChat && typeof window !== 'undefined' && (window.__ST_IS_SCROLLING__ || window.__ST_STREAM_ACTIVE__ || (typeof document !== 'undefined' && document.visibilityState === 'hidden'))) {
        return;
    }
    const context = getContext();

    if (!context.groupId && context.characterId === undefined) {
        removeExpression();
        return;
    }

    const vnMode = isVisualNovelMode();
    const vnEl = document.getElementById('visual-novel-wrapper');
    const vnWrapperVisible = _stLastVnMode !== null
        ? _stLastVnMode
        : Boolean(vnEl && vnEl.style.display !== 'none' && getComputedStyle(vnEl).display !== 'none');

    if (_stLastVnMode !== vnMode) {
        _stLastVnMode = vnMode;
        if (vnMode) {
            $('#expression-wrapper').hide();
            $('#visual-novel-wrapper').show();
        } else {
            $('#expression-wrapper').show();
            $('#visual-novel-wrapper').hide();
        }
    }

    const vnStateChanged = vnMode !== vnWrapperVisible;`;
        const offlineRepl = `    const offlineMode = $('.expression_settings .offline_mode');
    if (!modules.includes('classify') && extension_settings.expressions.api == EXPRESSION_API.extras) {
        if (_stLastOfflineVis !== true) {
            _stLastOfflineVis = true;
            $('#open_chat_expressions').show();
            $('#no_chat_expressions').hide();
            offlineMode.css('display', 'block');
        }
        lastCharacter = context.groupId || context.characterId;

        if (context.groupId) {
            await validateImages(spriteFolderName, true);
            await forceUpdateVisualNovelMode();
        }

        return;
    } else {
        const wasOffline = _stLastOfflineVis === true || (_stLastOfflineVis === null && Boolean(offlineMode[0] && offlineMode[0].style.display === 'block'));
        if (wasOffline) {
            expressionsList = null;
            spriteCache = {};
            expressionsList = await getExpressionsList();
            await validateImages(spriteFolderName, true);
            await forceUpdateVisualNovelMode();
        }

        if (context.groupId && !Array.isArray(spriteCache[spriteFolderName])) {
            await validateImages(spriteFolderName, true);
            await forceUpdateVisualNovelMode();
        }

        if (_stLastOfflineVis !== false) {
            _stLastOfflineVis = false;
            offlineMode.css('display', 'none');
        }
    }`;
        const content = src.replace(workerAnchor, () => workerRepl).replace(offlineAnchor, () => offlineRepl);
        return { status: 'applied', content };
    });
    if (rExpr.changed) appliedParts.push('Tắt polling forced-layout mỗi 1s trên Expressions (expressions/index.js)');
    if (rExpr.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/extensions/expressions/index.js', needle: 'vnWrapperVisible' });
    if (rExpr.status === 'failed') failedParts.push(rExpr.reason || 'Patch failed');
}

/**
 * @param {string} stPath
 * @param {import('../patch-primitives.mjs').BackupSession} backup
 * @param {import('../patcher.mjs').IncompatibleHookInfo[]} incompatibleFiles
 * @param {string[]} appliedParts
 * @param {string[]} failedParts
 * @returns {Promise<void>}
 */
async function patchDomHandlersAndUtils(stPath, backup, incompatibleFiles, appliedParts, failedParts) {
    const domHandlersPath = path.join(stPath, 'public/scripts/dom-handlers.js');
    if (fs.existsSync(domHandlersPath)) {
        const rDom = await patchJsFile(backup, domHandlersPath, (src) => {
            if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/dom-handlers.js', src)) {
                return { status: 'already_applied' };
            }
            const wheelAnchor = `    document.addEventListener('wheel', (e) => {
        // Try to carefully narrow down if we even need to fire this handler
        const input = document.activeElement instanceof HTMLInputElement ? document.activeElement : null;
        if (input && input.type === 'number' && input.hasAttribute('step')) {
            const parent = input.closest('.range-block-range-and-counter') ?? input.closest('div') ?? input.parentElement;
            const slider = /** @type {HTMLInputElement} */ (parent?.querySelector('input[type="range"]'));

            // Stop propagation for either target
            if (e.target === input || (slider && e.target === slider)) {
                e.stopPropagation();
                e.preventDefault();

                updateValueThrottled(input, slider, e.deltaY);
            }
        }
    }, { passive: false });`;
            if (!src.includes(wheelAnchor)) {
                return { status: 'incompatible' };
            }
            const wheelRepl = `    // _stLazyInputWheelV1172
    let _stWheelAttached = false;
    const _stOnInputWheel = (e) => {
        const input = document.activeElement instanceof HTMLInputElement ? document.activeElement : null;
        if (input && input.type === 'number' && input.hasAttribute('step')) {
            const parent = input.closest('.range-block-range-and-counter') ?? input.closest('div') ?? input.parentElement;
            const slider = /** @type {HTMLInputElement} */ (parent?.querySelector('input[type="range"]'));

            if (e.target === input || (slider && e.target === slider)) {
                e.stopPropagation();
                e.preventDefault();

                updateValueThrottled(input, slider, e.deltaY);
            }
        }
    };
    const _stSyncWheelTrap = () => {
        const el = document.activeElement;
        const need = el instanceof HTMLInputElement && el.type === 'number' && el.hasAttribute('step');
        if (need && !_stWheelAttached) {
            document.addEventListener('wheel', _stOnInputWheel, { passive: false });
            _stWheelAttached = true;
        } else if (!need && _stWheelAttached) {
            document.removeEventListener('wheel', _stOnInputWheel, { passive: false });
            _stWheelAttached = false;
        }
    };
    document.addEventListener('focusin', _stSyncWheelTrap, { passive: true });
    document.addEventListener('focusout', () => setTimeout(_stSyncWheelTrap, 0), { passive: true });
    window.addEventListener('blur', () => {
        if (_stWheelAttached) {
            document.removeEventListener('wheel', _stOnInputWheel, { passive: false });
            _stWheelAttached = false;
        }
    }, { passive: true });
    _stSyncWheelTrap();`;
            return { status: 'applied', content: src.replace(wheelAnchor, () => wheelRepl) };
        });
        if (rDom.changed) appliedParts.push('Gỡ wheel listener { passive: false } toàn cục khi không focus ô số (dom-handlers.js)');
        if (rDom.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/dom-handlers.js', needle: "document.addEventListener('wheel'" });
        if (rDom.status === 'failed') failedParts.push(rDom.reason || 'Patch failed');
    }

    const utilsPath = path.join(stPath, 'public/scripts/utils.js');
    if (fs.existsSync(utilsPath)) {
        const rUtils = await patchJsFile(backup, utilsPath, (src) => {
            if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/utils.js', src)) {
                return { status: 'already_applied' };
            }
            const lpStart = src.indexOf('export function addLongPressEvent');
            if (lpStart === -1) return { status: 'already_applied' };
            const lpEnd = src.indexOf('\n}', lpStart);
            const sliceEnd = lpEnd === -1 ? src.length : lpEnd + 2;
            const block = src.slice(lpStart, sliceEnd);
            const nextBlock = block
                .replace(
                    '        }, delay);\n    }, { passive: false });',
                    '        }, delay);\n    }, { passive: true }); // _stPassiveLongPressV1172',
                )
                .replace(
                    "    document.addEventListener('touchmove', cancelTimer);",
                    "    document.addEventListener('touchmove', cancelTimer, { passive: true });",
                );
            if (nextBlock === block || !nextBlock.includes('_stPassiveLongPressV1172')) {
                return { status: 'incompatible' };
            }
            return { status: 'applied', content: src.slice(0, lpStart) + nextBlock + src.slice(sliceEnd) };
        });
        if (rUtils.changed) appliedParts.push('Chuyển addLongPressEvent sang passive touch listener (utils.js)');
        if (rUtils.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/utils.js', needle: 'addLongPressEvent' });
        if (rUtils.status === 'failed') failedParts.push(rUtils.reason || 'Patch failed');
    }
}

/**
 * Guards RossAscends-mods.js `<math>` MutationObserver scans while streaming and switches its
 * chatBlock ResizeObserver to `entry.borderBoxSize?.[0]?.blockSize` with a delta threshold guard.
 * @param {string} stPath
 * @param {import('../patch-primitives.mjs').BackupSession} backup
 * @param {import('../patcher.mjs').IncompatibleHookInfo[]} incompatibleFiles
 * @param {string[]} appliedParts
 * @param {string[]} failedParts
 * @returns {Promise<void>}
 */
async function patchRossAscendsModsJs(stPath, backup, incompatibleFiles, appliedParts, failedParts) {
    const rossPath = path.join(stPath, 'public/scripts/RossAscends-mods.js');
    if (!fs.existsSync(rossPath)) return;
    const rRoss = await patchJsFile(backup, rossPath, (src) => {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/RossAscends-mods.js', src)) {
            return { status: 'already_applied' };
        }
        let out = src;
        let didChange = false;

        if (!out.includes('_stRossObserverV14')) {
            const oldMathObserver = [
                'const observer = new MutationObserver(function (mutations) {',
                '    mutations.forEach(function (mutation) {',
                '        if (!(mutation.target instanceof HTMLElement)) {',
                '            return;',
                '        }',
                "        if (mutation.target.classList.contains('online_status_text')) {",
                '            checkStatusDebounced();',
                '        } else if (mutation.target.parentNode === SelectedCharacterTab) {',
                '            countTokensShortDebounced();',
                "        } else if (mutation.target.classList.contains('mes_text')) {",
                "            for (const element of mutation.target.getElementsByTagName('math')) {",
                '                element.childNodes.forEach(function (child) {',
                '                    if (child.nodeType === Node.TEXT_NODE) {',
                "                        child.textContent = '';",
                '                    }',
                '                });',
                '            }',
                '        }',
                '    });',
                '});',
            ].join('\n');
            if (out.includes(oldMathObserver)) {
                const newMathObserver = [
                    '// [ST-LagFix v14.0.0] _stRossObserverV14',
                    'const _stPendingMathTargets = new Set();',
                    'const _stStripMathTextNodes = (target) => {',
                    '    if (!target || !target.isConnected) return;',
                    "    const mathEls = target.getElementsByTagName('math');",
                    '    for (let _mi = 0; _mi < mathEls.length; _mi++) {',
                    '        const children = mathEls[_mi].childNodes;',
                    '        for (let _ci = 0; _ci < children.length; _ci++) {',
                    '            const child = children[_ci];',
                    '            if (child.nodeType === Node.TEXT_NODE) {',
                    "                child.textContent = '';",
                    '            }',
                    '        }',
                    '    }',
                    '};',
                    'const _stFlushPendingMath = () => {',
                    '    if (!_stPendingMathTargets.size) return;',
                    '    for (const target of _stPendingMathTargets) {',
                    '        _stStripMathTextNodes(target);',
                    '    }',
                    '    _stPendingMathTargets.clear();',
                    '};',
                    "if (typeof globalThis !== 'undefined') {",
                    '    (globalThis.__ST_STREAM_SETTLED_HOOKS__ ||= new Set()).add(_stFlushPendingMath);',
                    '}',
                    '',
                    'const observer = new MutationObserver(function (mutations) {',
                    "    const _stStreamActive = typeof globalThis !== 'undefined' && globalThis.__ST_STREAM_ACTIVE__ === true;",
                    '    for (let _i = 0; _i < mutations.length; _i++) {',
                    '        const mutation = mutations[_i];',
                    '        if (!(mutation.target instanceof HTMLElement)) {',
                    '            continue;',
                    '        }',
                    "        if (mutation.target.classList.contains('online_status_text')) {",
                    '            checkStatusDebounced();',
                    '        } else if (mutation.target.parentNode === SelectedCharacterTab) {',
                    '            countTokensShortDebounced();',
                    "        } else if (mutation.target.classList.contains('mes_text')) {",
                    '            if (_stStreamActive) {',
                    '                _stPendingMathTargets.add(mutation.target);',
                    '            } else {',
                    '                _stStripMathTextNodes(mutation.target);',
                    '            }',
                    '        }',
                    '    }',
                    '});',
                ].join('\n');
                out = out.replace(oldMathObserver, () => newMathObserver);
                didChange = true;
            }
        }

        if (out.includes('const chatBlockResizeObserver = new ResizeObserver') && !out.includes('_stRossResizeV14')) {
            const oldResizeBlock = [
                '        let lastHeight = chatBlock.offsetHeight;',
                '        const chatBlockResizeObserver = new ResizeObserver((entries) => {',
                '            for (const entry of entries) {',
                '                if (entry.target !== chatBlock) {',
                '                    continue;',
                '                }',
                '',
                '                const threshold = 1;',
                '                const newHeight = chatBlock.offsetHeight;',
                '                const deltaHeight = newHeight - lastHeight;',
                '                const isScrollAtBottom = Math.abs(chatBlock.scrollHeight - chatBlock.scrollTop - newHeight) <= threshold;',
                '',
                '                if (!isScrollAtBottom && Math.abs(deltaHeight) > threshold) {',
                '                    chatBlock.scrollTop -= deltaHeight;',
                '                }',
                '                lastHeight = newHeight;',
                '            }',
                '        });',
            ].join('\n');
            if (out.includes(oldResizeBlock)) {
                const newResizeBlock = [
                    '        // [ST-LagFix v14.0.0] _stRossResizeV14',
                    '        let lastHeight = chatBlock.offsetHeight;',
                    '        const chatBlockResizeObserver = new ResizeObserver((entries) => {',
                    '            for (const entry of entries) {',
                    '                if (entry.target !== chatBlock) {',
                    '                    continue;',
                    '                }',
                    '',
                    '                const threshold = 1;',
                    '                const boxSize = entry.borderBoxSize?.[0]?.blockSize;',
                    "                const newHeight = typeof boxSize === 'number' && Number.isFinite(boxSize)",
                    '                    ? boxSize',
                    '                    : chatBlock.offsetHeight;',
                    '                const deltaHeight = newHeight - lastHeight;',
                    '',
                    '                if (Math.abs(deltaHeight) > threshold) {',
                    '                    const isScrollAtBottom = Math.abs(chatBlock.scrollHeight - chatBlock.scrollTop - newHeight) <= threshold;',
                    '                    if (!isScrollAtBottom) {',
                    '                        chatBlock.scrollTop -= deltaHeight;',
                    '                    }',
                    '                    lastHeight = newHeight;',
                    '                }',
                    '            }',
                    '        });',
                ].join('\n');
                out = out.replace(oldResizeBlock, () => newResizeBlock);
                didChange = true;
            }
        }

        if (!out.includes('_stSendTextareaGuardV14')) {
            const oldTaAutofit = [
                '        if (cssAutofit) {',
                '            // Unset modifications made with a manual resize',
                "            sendTextArea.style.height = 'auto';",
                '            return;',
                '        }',
            ].join('\n');
            if (out.includes(oldTaAutofit)) {
                const newTaAutofit = [
                    '        if (cssAutofit) {',
                    '            // [ST-LagFix v14.0.0] _stSendTextareaGuardV14',
                    "            if (sendTextArea.style.height !== 'auto') {",
                    "                sendTextArea.style.height = 'auto';",
                    '            }',
                    '            return;',
                    '        }',
                ].join('\n');
                out = out.replace(oldTaAutofit, () => newTaAutofit);
                didChange = true;
            }
        }

        if (!didChange) return { status: 'incompatible' };
        return { status: 'applied', content: out };
    });
    if (rRoss.changed) appliedParts.push('Hoãn quét <math> khi streaming & ResizeObserver borderBoxSize (RossAscends-mods.js)');
    if (rRoss.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/RossAscends-mods.js', needle: 'getElementsByTagName(\'math\')' });
    if (rRoss.status === 'failed') failedParts.push(rRoss.reason || 'Patch failed');
}

/**
 * Applies frontend render, regex, DOM, and sidecar performance patches across ST client scripts.
 * @param {{
 *   stPath: string,
 *   selected: Set<string>,
 *   backup: import('../patch-primitives.mjs').BackupSession,
 *   results: import('../patcher.mjs').PatchOutcome[],
 *   incompatibleFiles: import('../patcher.mjs').IncompatibleHookInfo[],
 *   options?: import('../patcher.mjs').ApplyOptimizationsOptions,
 * }} ctx
 * @returns {Promise<void>}
 */
export async function applyFrontendRenderPatch(ctx) {
    const { stPath, selected, backup, results, incompatibleFiles } = ctx;
    if (!selected.has('patch_frontend_render_perf')) return;
    const forceOverwrite = Boolean(ctx.options?.forceOverwrite || ctx.options?.forceCleanReinstall);

    const appliedParts = [];
    const failedParts = [];

    const sidecarRes = await deployTemplateSidecars(
        stPath,
        createSafeBackupAdapter(backup),
        getRuntimeSidecarSpecs('patch_frontend_render_perf'),
        { forceOverwrite },
    );
    const sidecarLabels = sidecarRes.appliedLabels?.length ? [...sidecarRes.appliedLabels] : [];
    if (!sidecarRes.ok && sidecarRes.failedReasons?.length) failedParts.push(...sidecarRes.failedReasons);

    await patchTemplatesJs(stPath, backup, incompatibleFiles, appliedParts, failedParts);
    await patchScriptJs(stPath, backup, incompatibleFiles, appliedParts, failedParts);
    await patchShowdownJs(stPath, backup, incompatibleFiles, appliedParts, failedParts);
    await patchBackgroundsJs(stPath, backup, incompatibleFiles, appliedParts, failedParts);
    await patchRequestCompressionJs(stPath, backup, incompatibleFiles, appliedParts, failedParts);
    await patchRegexEngine(ctx, appliedParts, failedParts);
    await patchPromptManagerJs(stPath, backup, incompatibleFiles, appliedParts, failedParts);
    await patchExtensionsJs(stPath, backup, incompatibleFiles, appliedParts, failedParts);
    await patchKeyboardJs(stPath, backup, incompatibleFiles, appliedParts, failedParts);
    await patchStructuredCloneMapJs(stPath, backup, incompatibleFiles, appliedParts, failedParts);
    await patchStContextJs(stPath, backup, incompatibleFiles, appliedParts, failedParts);
    await patchA11yJs(stPath, backup, incompatibleFiles, appliedParts, failedParts);
    await patchPopperTargets(stPath, backup, incompatibleFiles, appliedParts, failedParts);
    await patchRegexUi(ctx, appliedParts, failedParts);
    await patchExpressionsJs(stPath, backup, incompatibleFiles, appliedParts, failedParts);
    await patchDomHandlersAndUtils(stPath, backup, incompatibleFiles, appliedParts, failedParts);
    await patchRossAscendsModsJs(stPath, backup, incompatibleFiles, appliedParts, failedParts);

    const incompFe = incompatibleFiles.filter((f) => f.checkId === 'patch_frontend_render_perf');
    if (failedParts.length > 0) {
        results.push({ id: 'patch_frontend_render_perf', status: 'failed', message: failedParts.join('; ') });
    } else if (appliedParts.length > 0) {
        results.push({ id: 'patch_frontend_render_perf', status: 'applied', message: `Đã tăng tốc Full-UI 60/120Hz Render, Windowing Regex, Lazy Sortable, Popper Guard & Safe Character Sync v7.0.0: ${[...sidecarLabels, ...appliedParts].join(' + ')}.` });
    } else if (incompFe.length > 0) {
        results.push({ id: 'patch_frontend_render_perf', status: 'incompatible', message: `Lệch cấu trúc ở ${incompFe.map((f) => f.rel).join(', ')} — cần đưa về bản gốc ST hoặc Cài lại sạch.` });
    } else if (sidecarLabels.length > 0) {
        results.push({ id: 'patch_frontend_render_perf', status: 'applied', message: `Đã đồng bộ sidecar Full-UI Render: ${sidecarLabels.join(' + ')}.` });
    } else {
        results.push({ id: 'patch_frontend_render_perf', status: 'skipped', message: 'Render Chat & Khởi động trình duyệt đã được tối ưu sẵn.' });
    }
}

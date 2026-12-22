import fs from 'node:fs';
import path from 'node:path';
import { deployTemplateSidecars, patchJsFile } from '../patch-primitives.mjs';
import { getRuntimeSidecarSpecs, isCoreHookApplied } from '../core-patch-specs.mjs';
import { applyAnchorReplacements } from '../structural-patcher.mjs';
import { patchRegexEngine, patchRegexUi } from './frontend-regex-patch.mjs';

export async function applyFrontendRenderPatch(ctx) {
    const { stPath, selected, backup, results, incompatibleFiles } = ctx;
    if (selected.has('patch_frontend_render_perf')) {
        const appliedParts = [];
        const failedParts = [];

        const sidecarRes = await deployTemplateSidecars(stPath, backup, getRuntimeSidecarSpecs('patch_frontend_render_perf'));
        if (sidecarRes.appliedLabels?.length) appliedParts.push(...sidecarRes.appliedLabels);
        if (!sidecarRes.ok && sidecarRes.failedReasons?.length) failedParts.push(...sidecarRes.failedReasons);

        // A. public/scripts/templates.js — deduplicated in-flight cache + parallel prefetchTemplates()
        const tplPath = path.join(stPath, 'public/scripts/templates.js');
        let templatesReady = false;
        if (fs.existsSync(tplPath)) {
            const rTpl = await patchJsFile(backup, tplPath, (src) => {
                if (src.includes('export function prefetchTemplates') && src.includes('Math.min(2, queue.length)')) return { status: 'already_applied' };
                if (src.includes('export function prefetchTemplates') && src.includes('Math.min(4, queue.length)')) {
                    return { status: 'applied', content: src.replace('Math.min(4, queue.length)', 'Math.min(2, queue.length)') };
                }
                const cacheAnchor = 'const TEMPLATE_CACHE = new Map();';
                const fetchAnchor = `    async function fetchTemplateAsync(pathToTemplate) {\n        let template = TEMPLATE_CACHE.get(pathToTemplate);\n        if (!template) {\n            const templateContent = await getUrlAsync(pathToTemplate);\n            template = Handlebars.compile(templateContent);\n            TEMPLATE_CACHE.set(pathToTemplate, template);\n        }\n        return template;\n    }`;
                const replaced = applyAnchorReplacements(src, [
                    [cacheAnchor, (m) => `${m}\n// [ST-LagFix v4.4.1] In-flight deduplication & HTTP/1.1-friendly (concurrency=2) startup template prefetch\nconst TEMPLATE_INFLIGHT = new Map();\nasync function _stFetchTemplateAsync(pathToTemplate) {\n    let template = TEMPLATE_CACHE.get(pathToTemplate);\n    if (template) return template;\n    let pending = TEMPLATE_INFLIGHT.get(pathToTemplate);\n    if (!pending) {\n        pending = getUrlAsync(pathToTemplate).then((templateContent) => {\n            const compiled = Handlebars.compile(templateContent);\n            TEMPLATE_CACHE.set(pathToTemplate, compiled);\n            return compiled;\n        }).finally(() => {\n            TEMPLATE_INFLIGHT.delete(pathToTemplate);\n        });\n        TEMPLATE_INFLIGHT.set(pathToTemplate, pending);\n    }\n    return pending;\n}\nexport function prefetchTemplates(ids = []) {\n    if (!Array.isArray(ids) || !ids.length) return;\n    const queue = [];\n    for (const id of ids) {\n        if (!id || typeof id !== 'string') continue;\n        const p = id.startsWith('/') ? id : \`/scripts/templates/\${id}.html\`;\n        if (!TEMPLATE_CACHE.has(p) && !TEMPLATE_INFLIGHT.has(p)) queue.push(p);\n    }\n    if (!queue.length) return;\n    const workers = Math.min(2, queue.length);\n    let idx = 0;\n    const run = async () => {\n        while (idx < queue.length) {\n            const target = queue[idx++];\n            try { await _stFetchTemplateAsync(target); } catch {}\n        }\n    };\n    for (let i = 0; i < workers; i++) run();\n}`],
                    [fetchAnchor, () => `    const fetchTemplateAsync = _stFetchTemplateAsync;`],
                ]);
                if (!replaced) return { status: 'incompatible' };
                return { status: 'applied', content: replaced };
            });
            if (rTpl.changed) appliedParts.push('Tiền tải song song Template khởi động (templates.js)');
            if (rTpl.status === 'failed') failedParts.push(rTpl.reason);
            if (rTpl.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/templates.js', needle: 'fetchTemplateAsync' });
            templatesReady = (typeof backup.readCurrentText === 'function' ? backup.readCurrentText(tplPath) : fs.readFileSync(tplPath, 'utf8')).includes('export function prefetchTemplates');
        }

        // B. public/script.js — O(depth) chat formatting depth (zero-alloc) & strip startup HTTP/1.1 prefetch contention
        const scrPath = path.join(stPath, 'public/script.js');
        if (fs.existsSync(scrPath)) {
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

                // Cleanly remove v4.4.0/v4.4.1 startup prefetchTemplates() to avoid competing on Chrome's 6 HTTP/1.1 sockets during extension boot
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
                const patchedImp = `import { renderTemplate, renderTemplateAsync, prefetchTemplates } from './scripts/templates.js';`;
                if (out.includes(patchedImp) && !out.includes('prefetchTemplates([')) {
                    out = out.replace(patchedImp, `import { renderTemplate, renderTemplateAsync } from './scripts/templates.js';`);
                    didChange = true;
                }

                // [ST-LagFix v4.9.0] 1. rAF-coalesced chatScrollHandler (prevents sync scrollHeight thrash during wheel flicks)
                if (!out.includes('_stChatScrollRafHandler')) {
                    const oldScrollHook = "    chatElementScroll.addEventListener('scroll', chatScrollHandler, { passive: true });";
                    if (out.includes(oldScrollHook)) {
                        const newScrollHook = [
                            "    // [ST-LagFix v4.9.0] rAF-coalesced scroll handler (at most 1 layout read per frame)",
                            "    let _stScrollRaf = 0;",
                            "    const _stChatScrollRafHandler = function () {",
                            "        if (_stScrollRaf) return;",
                            "        _stScrollRaf = requestAnimationFrame(() => {",
                            "            _stScrollRaf = 0;",
                            "            chatScrollHandler();",
                            "        });",
                            "    };",
                            "    chatElementScroll.addEventListener('scroll', _stChatScrollRafHandler, { passive: true });",
                        ].join('\n');
                        out = out.replace(oldScrollHook, () => newScrollHook);
                        didChange = true;
                    }
                }

                // [ST-LagFix v4.9.0] 2. Adaptive rAF Streaming Pacer + Skip redundant mid-stream structuredClone(extra)
                if (!out.includes('_stBaseStreamInterval')) {
                    const oldSwipeClone = [
                        "            if ((this.type == 'swipe' || this.type === 'continue') && Array.isArray(chat[messageId].swipes)) {",
                        "                chat[messageId].swipes[chat[messageId].swipe_id] = processedText;",
                        "                chat[messageId].swipe_info[chat[messageId].swipe_id] = {",
                        "                    'send_date': chat[messageId].send_date,",
                        "                    'gen_started': chat[messageId].gen_started,",
                        "                    'gen_finished': chat[messageId].gen_finished,",
                        "                    'extra': structuredClone(chat[messageId].extra),",
                        "                };",
                        "            }",
                    ].join('\n');
                    const newSwipeClone = [
                        "            if ((this.type == 'swipe' || this.type === 'continue') && Array.isArray(chat[messageId].swipes)) {",
                        "                const _stSwId = chat[messageId].swipe_id;",
                        "                const _stPrevSwInfo = chat[messageId].swipe_info[_stSwId];",
                        "                const _stNowSwipe = Date.now();",
                        "                const _stNeedCloneSwipe = isFinal || !_stPrevSwInfo || (_stNowSwipe - (this._stLastExtraCloneAt || 0) >= 1000);",
                        "                if (_stNeedCloneSwipe) this._stLastExtraCloneAt = _stNowSwipe;",
                        "                chat[messageId].swipes[_stSwId] = processedText;",
                        "                chat[messageId].swipe_info[_stSwId] = {",
                        "                    'send_date': chat[messageId].send_date,",
                        "                    'gen_started': chat[messageId].gen_started,",
                        "                    'gen_finished': chat[messageId].gen_finished,",
                        "                    'extra': _stNeedCloneSwipe ? structuredClone(chat[messageId].extra) : (_stPrevSwInfo.extra ?? {}),",
                        "                };",
                        "            }",
                    ].join('\n');
                    if (out.includes(oldSwipeClone)) {
                        out = out.replace(oldSwipeClone, () => newSwipeClone);
                        didChange = true;
                    }

                    const oldCallFirstSwipe = "            this.setFirstSwipe(messageId);";
                    if (out.includes(oldCallFirstSwipe)) {
                        out = out.replace(oldCallFirstSwipe, () => "            this.setFirstSwipe(messageId, Boolean(isFinal));");
                        didChange = true;
                    }

                    const oldSetFirstSwipe = [
                        "    setFirstSwipe(messageId) {",
                        "        if (this.type !== 'swipe' && this.type !== 'impersonate') {",
                        "            if (Array.isArray(chat[messageId].swipes) && chat[messageId].swipes.length === 1 && chat[messageId].swipe_id === 0) {",
                        "                chat[messageId].swipes[0] = chat[messageId].mes;",
                        "                chat[messageId].swipe_info[0] = {",
                        "                    'send_date': chat[messageId].send_date,",
                        "                    'gen_started': chat[messageId].gen_started,",
                        "                    'gen_finished': chat[messageId].gen_finished,",
                        "                    'extra': structuredClone(chat[messageId].extra),",
                        "                };",
                        "            }",
                        "        }",
                        "    }",
                    ].join('\n');
                    const newSetFirstSwipe = [
                        "    setFirstSwipe(messageId, isFinal = true) {",
                        "        if (this.type !== 'swipe' && this.type !== 'impersonate') {",
                        "            if (Array.isArray(chat[messageId].swipes) && chat[messageId].swipes.length === 1 && chat[messageId].swipe_id === 0) {",
                        "                const _stPrevFirst = chat[messageId].swipe_info[0];",
                        "                const _stNowFirst = Date.now();",
                        "                const _stNeedCloneFirst = isFinal || !_stPrevFirst || (_stNowFirst - (this._stLastFirstCloneAt || 0) >= 1000);",
                        "                if (_stNeedCloneFirst) this._stLastFirstCloneAt = _stNowFirst;",
                        "                chat[messageId].swipes[0] = chat[messageId].mes;",
                        "                chat[messageId].swipe_info[0] = {",
                        "                    'send_date': chat[messageId].send_date,",
                        "                    'gen_started': chat[messageId].gen_started,",
                        "                    'gen_finished': chat[messageId].gen_finished,",
                        "                    'extra': _stNeedCloneFirst ? structuredClone(chat[messageId].extra) : (_stPrevFirst.extra ?? {}),",
                        "                };",
                        "            }",
                        "        }",
                        "    }",
                    ].join('\n');
                    if (out.includes(oldSetFirstSwipe)) {
                        out = out.replace(oldSetFirstSwipe, () => newSetFirstSwipe);
                        didChange = true;
                    }

                    const oldSw = "            const sw = new Stopwatch(1000 / power_user.streaming_fps);";
                    const newSw = [
                        "            const _stBaseStreamInterval = 1000 / power_user.streaming_fps;",
                        "            const sw = new Stopwatch(_stBaseStreamInterval);",
                    ].join('\n');
                    const oldTick = "                await sw.tick(async () => await this.onProgressStreaming(this.messageId, this.continueMessage + text));";
                    const newTick = [
                        "                await sw.tick(async () => {",
                        "                    const _stRenderT0 = performance.now();",
                        "                    await this.onProgressStreaming(this.messageId, this.continueMessage + text);",
                        "                    const _stRenderDt = performance.now() - _stRenderT0;",
                        "                    sw.interval = _stRenderDt > 16 ? Math.max(_stBaseStreamInterval, Math.min(90, Math.round(_stRenderDt * 1.5))) : _stBaseStreamInterval;",
                        "                });",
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

                // [ST-LagFix v4.9.0] 3. In-memory cached SVG icon injection (eliminates 50-100 redundant /img/*.svg fetches & SVGInject runs)
                if (!out.includes('_stSvgTextCache')) {
                    const oldInsertSvg = [
                        "function insertSVGIcon(mes, extra) {",
                        "    const apiName = extra?.api || '';",
                        "",
                        "    if (!apiName) {",
                        "        return;",
                        "    }",
                        "",
                        "    const insertOrReplaceSVG = (image, className, targetSelector, insertBefore) => {",
                        "        image.onload = async function () {",
                        "            let existingSVG = insertBefore ? mes.find(targetSelector).prev(`.${className}`) : mes.find(targetSelector).next(`.${className}`);",
                        "            if (existingSVG.length) {",
                        "                existingSVG.replaceWith(image);",
                        "            } else {",
                        "                if (insertBefore) mes.find(targetSelector).before(image);",
                        "                else mes.find(targetSelector).after(image);",
                        "            }",
                        "            await SVGInject(image);",
                        "        };",
                        "    };",
                        "",
                        "    const insertIcon = (className, targetSelector, insertBefore) => {",
                        "        const image = createModelIcon(apiName, extra?.model);",
                        "        image.classList.add(className);",
                        "        insertOrReplaceSVG(image, className, targetSelector, insertBefore);",
                        "    };",
                        "",
                        "    insertIcon('timestamp-icon', '.timestamp');",
                        "    insertIcon('thinking-icon', '.mes_reasoning_header_title', true);",
                        "}",
                    ].join('\n');
                    const newInsertSvg = [
                        "const _stSvgTextCache = new Map();",
                        "const _stSvgInflight = new Map();",
                        "function _stFetchSvgText(apiName) {",
                        "    if (_stSvgTextCache.has(apiName)) return Promise.resolve(_stSvgTextCache.get(apiName));",
                        "    if (_stSvgInflight.has(apiName)) return _stSvgInflight.get(apiName);",
                        "    const p = fetch(`/img/${apiName}.svg`, { cache: 'force-cache' })",
                        "        .then((r) => (r.ok ? r.text() : ''))",
                        "        .then((txt) => {",
                        "            const svgStart = txt.indexOf('<svg');",
                        "            const clean = svgStart >= 0 ? txt.slice(svgStart) : '';",
                        "            if (clean) _stSvgTextCache.set(apiName, clean);",
                        "            return clean;",
                        "        })",
                        "        .catch(() => '')",
                        "        .finally(() => { _stSvgInflight.delete(apiName); });",
                        "    _stSvgInflight.set(apiName, p);",
                        "    return p;",
                        "}",
                        "function _stBuildCachedSvgNode(svgText, className, title) {",
                        "    const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');",
                        "    const svgEl = doc?.documentElement;",
                        "    if (!svgEl || svgEl.nodeName.toLowerCase() !== 'svg') return null;",
                        "    const node = document.importNode(svgEl, true);",
                        "    node.classList.add('icon-svg', className);",
                        "    if (title) {",
                        "        node.setAttribute('title', title);",
                        "        let tEl = node.querySelector('title');",
                        "        if (!tEl) {",
                        "            tEl = document.createElementNS('http://www.w3.org/2000/svg', 'title');",
                        "            node.prepend(tEl);",
                        "        }",
                        "        tEl.textContent = title;",
                        "    }",
                        "    return node;",
                        "}",
                        "function insertSVGIcon(mes, extra) {",
                        "    const apiName = extra?.api || '';",
                        "    if (!apiName) {",
                        "        return;",
                        "    }",
                        "    const iconTitle = extra?.model ? `${apiName} - ${extra.model}` : apiName;",
                        "    const mountNode = (el, className, targetSelector, insertBefore) => {",
                        "        const existingSVG = insertBefore ? mes.find(targetSelector).prev(`.${className}`) : mes.find(targetSelector).next(`.${className}`);",
                        "        if (existingSVG.length) {",
                        "            existingSVG.replaceWith(el);",
                        "        } else {",
                        "            if (insertBefore) mes.find(targetSelector).before(el);",
                        "            else mes.find(targetSelector).after(el);",
                        "        }",
                        "    };",
                        "    const insertIcon = (className, targetSelector, insertBefore) => {",
                        "        const cached = _stSvgTextCache.get(apiName);",
                        "        if (cached) {",
                        "            const node = _stBuildCachedSvgNode(cached, className, iconTitle);",
                        "            if (node) { mountNode(node, className, targetSelector, insertBefore); return; }",
                        "        }",
                        "        _stFetchSvgText(apiName).then((svgText) => {",
                        "            if (svgText) {",
                        "                const node = _stBuildCachedSvgNode(svgText, className, iconTitle);",
                        "                if (node) { mountNode(node, className, targetSelector, insertBefore); return; }",
                        "            }",
                        "            const image = createModelIcon(apiName, extra?.model);",
                        "            image.classList.add(className);",
                        "            image.onload = async function () { mountNode(image, className, targetSelector, insertBefore); await SVGInject(image); };",
                        "        });",
                        "    };",
                        "    insertIcon('timestamp-icon', '.timestamp');",
                        "    insertIcon('thinking-icon', '.mes_reasoning_header_title', true);",
                        "}",
                    ].join('\n');
                    if (out.includes(oldInsertSvg)) {
                        out = out.replace(oldInsertSvg, () => newInsertSvg);
                        didChange = true;
                    }
                }

                // [ST-LagFix v5.0.0] 4. Instant Top-Bar Drawer Switch (skip artificial animation_duration delay)
                if (!out.includes('_stInstantDrawerSwitch')) {
                    const oldNavDelay = [
                        "        if ($openDrawers.length && animation_duration) {",
                        "            await delay(animation_duration);",
                        "        }",
                    ].join('\n');
                    if (out.includes(oldNavDelay)) {
                        const newNavDelay = [
                            "        // [ST-LagFix v5.0.0] _stInstantDrawerSwitch: skip artificial delay when Smooth GPU mode is active",
                            "        if ($openDrawers.length && animation_duration && !document.documentElement.classList.contains('st-smooth-gpu')) {",
                            "            await delay(animation_duration);",
                            "        }",
                        ].join('\n');
                        out = out.replace(oldNavDelay, () => newNavDelay);
                        didChange = true;
                    }
                }

                // [ST-LagFix v5.0.0] 5. Instant Message "..." Extra Buttons Reveal
                if (!out.includes('_stInstantExtraBtns')) {
                    const oldExtraBtn = [
                        "    $(document).on('click', '.extraMesButtonsHint', function (e) {",
                        "        const $hint = $(e.target);",
                        "        const $buttons = $hint.siblings('.extraMesButtons');",
                    ].join('\n');
                    if (out.includes(oldExtraBtn)) {
                        const newExtraBtn = [
                            "    $(document).on('click', '.extraMesButtonsHint', function (e) {",
                            "        const $hint = $(e.target);",
                            "        const $buttons = $hint.siblings('.extraMesButtons');",
                            "        // [ST-LagFix v5.0.0] _stInstantExtraBtns: instant reveal in Smooth GPU mode",
                            "        if (document.documentElement.classList.contains('st-smooth-gpu')) {",
                            "            $hint.hide();",
                            "            $buttons.addClass('visible').css({ opacity: 1, display: 'flex' });",
                            "            return;",
                            "        }",
                        ].join('\n');
                        out = out.replace(oldExtraBtn, () => newExtraBtn);
                        didChange = true;
                    }
                }

                // [ST-LagFix v5.0.0] 6. DocumentFragment Batching in Chat History (displayChats)
                if (!out.includes('_stChatFrag')) {
                    const oldPreviewLine = "            template.find('.select_chat_block_mes').text(chat.preview_message);";
                    const oldPreviewLineV120 = [
                        "            template.find('.select_chat_block_mes')",
                        "                .text(chat.is_empty ? t`No messages, only chat details` : chat.preview_message)",
                        "                .toggleClass('empty_chat_preview', !!chat.is_empty);",
                    ].join('\n');
                    const makeDisplayChatsLoop = (previewLine) => [
                        "        for (const chat of filteredData) {",
                        "            const isSelected = currentChat === chat.file_name;",
                        "            const template = $('#past_chat_template .select_chat_block_wrapper').clone();",
                        "            template.find('.select_chat_block').attr('file_name', chat.file_name);",
                        "            template.find('.avatar img').attr('src', avatarImg);",
                        "            template.find('.select_chat_block_filename').text(chat.file_name);",
                        "            template.find('.chat_file_size').text(`(${chat.file_size},`);",
                        "            template.find('.chat_messages_num').text(`${chat.message_count} 💬)`);",
                        previewLine,
                        "            template.find('.PastChat_cross').attr('file_name', chat.file_name);",
                        "            template.find('.chat_messages_date').text(timestampToMoment(chat.last_mes).format('lll'));",
                        "",
                        "            if (isSelected) {",
                        "                template.find('.select_chat_block').attr('highlight', String(true));",
                        "            }",
                        "",
                        "            $('#select_chat_div').append(template);",
                        "",
                        "            if (Array.isArray(highlightNames) && highlightNames.includes(chat.file_name)) {",
                        "                const templateOffset = template.offset().top - template.parent().offset().top;",
                        "                $('#select_chat_div').scrollTop(templateOffset);",
                        "                flashHighlight(template, debounce_timeout.extended);",
                        "            }",
                        "        }",
                    ].join('\n');
                    const oldDisplayChatsLoop = makeDisplayChatsLoop(oldPreviewLine);
                    const oldDisplayChatsLoopV120 = makeDisplayChatsLoop(oldPreviewLineV120);
                    const useV120DisplayChats = out.includes(oldDisplayChatsLoopV120);
                    const newDisplayChatsLoop = [
                        "        const _stChatFrag = document.createDocumentFragment();",
                        "        const _stHighlighted = [];",
                        "        const _stTplEl = document.querySelector('#past_chat_template .select_chat_block_wrapper');",
                        "        for (const chat of filteredData) {",
                        "            const isSelected = currentChat === chat.file_name;",
                        "            const template = _stTplEl ? $(_stTplEl.cloneNode(true)) : $('#past_chat_template .select_chat_block_wrapper').clone();",
                        "            template.find('.select_chat_block').attr('file_name', chat.file_name);",
                        "            template.find('.avatar img').attr('src', avatarImg);",
                        "            template.find('.select_chat_block_filename').text(chat.file_name);",
                        "            template.find('.chat_file_size').text(`(${chat.file_size},`);",
                        "            template.find('.chat_messages_num').text(`${chat.message_count} 💬)`);",
                        useV120DisplayChats ? oldPreviewLineV120 : oldPreviewLine,
                        "            template.find('.PastChat_cross').attr('file_name', chat.file_name);",
                        "            template.find('.chat_messages_date').text(timestampToMoment(chat.last_mes).format('lll'));",
                        "            if (isSelected) {",
                        "                template.find('.select_chat_block').attr('highlight', String(true));",
                        "            }",
                        "            if (template[0]) _stChatFrag.appendChild(template[0]);",
                        "            if (Array.isArray(highlightNames) && highlightNames.includes(chat.file_name)) {",
                        "                _stHighlighted.push(template);",
                        "            }",
                        "        }",
                        "        const _stChatListEl = document.getElementById('select_chat_div');",
                        "        if (_stChatListEl) _stChatListEl.appendChild(_stChatFrag);",
                        "        for (let _hi = 0; _hi < _stHighlighted.length; _hi++) {",
                        "            const _hl = _stHighlighted[_hi];",
                        "            if (_hi === 0 && _hl[0] && _stChatListEl) {",
                        "                _stChatListEl.scrollTop = Math.max(0, _hl[0].offsetTop - _stChatListEl.offsetTop);",
                        "            }",
                        "            flashHighlight(_hl, debounce_timeout.extended);",
                        "        }",
                    ].join('\n');
                    if (useV120DisplayChats) {
                        out = out.replace(oldDisplayChatsLoopV120, () => newDisplayChatsLoop);
                        didChange = true;
                    } else if (out.includes(oldDisplayChatsLoop)) {
                        out = out.replace(oldDisplayChatsLoop, () => newDisplayChatsLoop);
                        didChange = true;
                    }
                }

                // [ST-LagFix v5.1.0] 7. Disable permanent Popper scroll listeners on hidden options/export menus (already updated on click!)
                if (!out.includes('_stPopperNoScroll')) {
                    const oldPoppers = [
                        "let optionsPopper = Popper.createPopper(document.getElementById('options_button'), document.getElementById('options'), {",
                        "    placement: 'top-start',",
                        "});",
                        "let exportPopper = Popper.createPopper(document.getElementById('export_button'), document.getElementById('export_format_popup'), {",
                        "    placement: 'left',",
                        "});",
                    ].join('\n');
                    if (out.includes(oldPoppers)) {
                        const newPoppers = [
                            "// [ST-LagFix v5.1.0] _stPopperNoScroll: ST calls .update() on open; skip permanent scroll reflow listeners on hidden .list-group",
                            "let optionsPopper = Popper.createPopper(document.getElementById('options_button'), document.getElementById('options'), {",
                            "    placement: 'top-start',",
                            "    modifiers: [{ name: 'eventListeners', options: { scroll: false } }],",
                            "});",
                            "let exportPopper = Popper.createPopper(document.getElementById('export_button'), document.getElementById('export_format_popup'), {",
                            "    placement: 'left',",
                            "    modifiers: [{ name: 'eventListeners', options: { scroll: false } }],",
                            "});",
                        ].join('\n');
                        out = out.replace(oldPoppers, () => newPoppers);
                        didChange = true;
                    }
                }

                // [ST-LagFix v6.0.0] 8. Direct settings_obj pass-through in getSettings() (skips double-parse of 33MB escaped JSON!)
                if (!out.includes('_stRawSettingsObjV6')) {
                    const oldLazyBody = "        body: JSON.stringify({ st_lazy_openai: true }),";
                    const oldPlainBody = "        body: JSON.stringify({}),";
                    if (out.includes(oldLazyBody)) {
                        out = out.replace(oldLazyBody, "        body: JSON.stringify({ st_lazy_openai: true, st_raw_settings_obj: true }),");
                        didChange = true;
                    } else if (out.includes(oldPlainBody) && out.includes("export async function getSettings(initLoaderHandle = null)")) {
                        out = out.replace(oldPlainBody, "        body: JSON.stringify({ st_raw_settings_obj: true }),");
                        didChange = true;
                    }
                    const oldSettingsParse = "    const data = await response.json();\n    if (data.result != 'file not find' && data.settings) {\n        settings = JSON.parse(data.settings);";
                    const newSettingsParse = "    const data = await response.json();\n    // [ST-LagFix v6.0.0] _stRawSettingsObjV6\n    if (data.result != 'file not find' && (data.settings_obj || data.settings)) {\n        settings = data.settings_obj || JSON.parse(data.settings);";
                    if (out.includes(oldSettingsParse)) {
                        out = out.replace(oldSettingsParse, newSettingsParse);
                        didChange = true;
                    }
                }

                // [ST-LagFix v6.0.0] 9. Fast-guards in messageFormatting() (skip heavy quote/<style>/align*/<code> regexes when absent)
                if (!out.includes('_stFastMsgFmtV6')) {
                    const msgFmtDecl = "export function messageFormatting(";
                    const oldMsgFmtBody = [
                        "    if (!isSystem) {",
                        "        // Save double quotes in tags as a special character to prevent them from being encoded",
                        "        if (!power_user.encode_tags) {",
                        "            mes = mes.replace(/<([^>]+)>/g, function (_, contents) {",
                        "                return '<' + contents.replace(/\"/g, '\\ufffe') + '>';",
                        "            });",
                        "        }",
                        "",
                        "        mes = mes.replace(",
                        "            /<style>[\\s\\S]*?<\\/style>|```[\\s\\S]*?```|~~~[\\s\\S]*?~~~|``[\\s\\S]*?``|`[\\s\\S]*?`|(\".*?\")|(\\u201C.*?\\u201D)|(\\u00AB.*?\\u00BB)|(\\u300C.*?\\u300D)|(\\u300E.*?\\u300F)|(\\uFF02.*?\\uFF02)/gim,",
                        "            function (match, p1, p2, p3, p4, p5, p6) {",
                        "                if (p1) {",
                        "                    // English double quotes",
                        "                    return `<q>\"${p1.slice(1, -1)}\"</q>`;",
                        "                } else if (p2) {",
                        "                    // Curly double quotes “ ”",
                        "                    return `<q>“${p2.slice(1, -1)}”</q>`;",
                        "                } else if (p3) {",
                        "                    // Guillemets « »",
                        "                    return `<q>«${p3.slice(1, -1)}»</q>`;",
                        "                } else if (p4) {",
                        "                    // Corner brackets 「 」",
                        "                    return `<q>「${p4.slice(1, -1)}」</q>`;",
                        "                } else if (p5) {",
                        "                    // White corner brackets 『 』",
                        "                    return `<q>『${p5.slice(1, -1)}』</q>`;",
                        "                } else if (p6) {",
                        "                    // Fullwidth quotes ＂ ＂",
                        "                    return `<q>＂${p6.slice(1, -1)}＂</q>`;",
                        "                } else {",
                        "                    // Return the original match if no quotes are found",
                        "                    return match;",
                        "                }",
                        "            },",
                        "        );",
                        "",
                        "        // Restore double quotes in tags",
                        "        if (!power_user.encode_tags) {",
                        "            mes = mes.replace(/\\ufffe/g, '\"');",
                        "        }",
                        "",
                        "        mes = mes.replaceAll('\\\\begin{align*}', '$$');",
                        "        mes = mes.replaceAll('\\\\end{align*}', '$$');",
                        "        mes = converter.makeHtml(mes);",
                        "",
                        "        mes = mes.replace(/<code(.*)>[\\s\\S]*?<\\/code>/g, function (match) {",
                        "            // Firefox creates extra newlines from <br>s in code blocks, so we replace them before converting newlines to <br>s.",
                        "            return match.replace(/\\n/gm, '\\u0000');",
                        "        });",
                        "        mes = mes.replace(/\\u0000/g, '\\n'); // Restore converted newlines",
                        "        mes = mes.trim();",
                        "",
                        "        mes = mes.replace(/<code(.*)>[\\s\\S]*?<\\/code>/g, function (match) {",
                        "            return match.replace(/&amp;/g, '&');",
                        "        });",
                        "",
                        "        mes = MessageFormatter.runStage(MessageFormatter.stage.AFTER_MARKDOWN, mes,",
                        "            { ch_name, isSystem, isUser, messageId, isReasoning },",
                        "        );",
                        "    }",
                        "",
                        "    if (!power_user.allow_name2_display && ch_name && !isUser && !isSystem) {",
                        "        mes = mes.replace(new RegExp(`(^|\\n)${escapeRegex(ch_name)}:`, 'g'), '$1');",
                        "    }",
                        "",
                        "    /** @type {DOMPurify.Config} */",
                        "    const config = {",
                        "        RETURN_DOM: false,",
                        "        RETURN_DOM_FRAGMENT: false,",
                        "        RETURN_TRUSTED_TYPE: false,",
                        "        MESSAGE_SANITIZE: true,",
                        "        ADD_TAGS: ['custom-style'],",
                        "        ...sanitizerOverrides,",
                        "    };",
                        "    mes = encodeStyleTags(mes);",
                        "    mes = DOMPurify.sanitize(mes, config);",
                        "    mes = decodeStyleTags(mes, { prefix: '.mes_text ' });",
                    ].join('\n');
                    const newMsgFmtBody = [
                        "    // [ST-LagFix v6.0.0] _stFastMsgFmtV6",
                        "    if (!isSystem) {",
                        "        if (_ST_QUOTE_TEST_RE.test(mes)) {",
                        "            const _stHasTagQuotes = !power_user.encode_tags && mes.includes('<') && mes.includes('\"');",
                        "            if (_stHasTagQuotes) {",
                        "                mes = mes.replace(/<([^>]+)>/g, function (_, contents) {",
                        "                    return '<' + contents.replace(/\"/g, '\\ufffe') + '>';",
                        "                });",
                        "            }",
                        "            mes = mes.replace(",
                        "                /<style>[\\s\\S]*?<\\/style>|```[\\s\\S]*?```|~~~[\\s\\S]*?~~~|``[\\s\\S]*?``|`[\\s\\S]*?`|(\".*?\")|(\\u201C.*?\\u201D)|(\\u00AB.*?\\u00BB)|(\\u300C.*?\\u300D)|(\\u300E.*?\\u300F)|(\\uFF02.*?\\uFF02)/gim,",
                        "                function (match, p1, p2, p3, p4, p5, p6) {",
                        "                    if (p1) return `<q>\"${p1.slice(1, -1)}\"</q>`;",
                        "                    if (p2) return `<q>“${p2.slice(1, -1)}”</q>`;",
                        "                    if (p3) return `<q>«${p3.slice(1, -1)}»</q>`;",
                        "                    if (p4) return `<q>「${p4.slice(1, -1)}」</q>`;",
                        "                    if (p5) return `<q>『${p5.slice(1, -1)}』</q>`;",
                        "                    if (p6) return `<q>＂${p6.slice(1, -1)}＂</q>`;",
                        "                    return match;",
                        "                },",
                        "            );",
                        "            if (_stHasTagQuotes) {",
                        "                mes = mes.replace(/\\ufffe/g, '\"');",
                        "            }",
                        "        }",
                        "        if (mes.includes('{align*}')) {",
                        "            mes = mes.replaceAll('\\\\begin{align*}', '$$');",
                        "            mes = mes.replaceAll('\\\\end{align*}', '$$');",
                        "        }",
                        "        mes = converter.makeHtml(mes);",
                        "        if (mes.includes('<code')) {",
                        "            mes = mes.replace(/<code(.*)>[\\s\\S]*?<\\/code>/g, function (match) {",
                        "                return match.replace(/\\n/gm, '\\u0000');",
                        "            });",
                        "            if (mes.includes('\\u0000')) mes = mes.replace(/\\u0000/g, '\\n');",
                        "        }",
                        "        mes = mes.trim();",
                        "        if (mes.includes('<code') && mes.includes('&amp;')) {",
                        "            mes = mes.replace(/<code(.*)>[\\s\\S]*?<\\/code>/g, function (match) {",
                        "                return match.replace(/&amp;/g, '&');",
                        "            });",
                        "        }",
                        "        mes = MessageFormatter.runStage(MessageFormatter.stage.AFTER_MARKDOWN, mes,",
                        "            { ch_name, isSystem, isUser, messageId, isReasoning },",
                        "        );",
                        "    }",
                        "",
                        "    if (!power_user.allow_name2_display && ch_name && !isUser && !isSystem) {",
                        "        mes = mes.replace(new RegExp(`(^|\\n)${escapeRegex(ch_name)}:`, 'g'), '$1');",
                        "    }",
                        "",
                        "    /** @type {DOMPurify.Config} */",
                        "    const config = {",
                        "        RETURN_DOM: false,",
                        "        RETURN_DOM_FRAGMENT: false,",
                        "        RETURN_TRUSTED_TYPE: false,",
                        "        MESSAGE_SANITIZE: true,",
                        "        ADD_TAGS: ['custom-style'],",
                        "        ...sanitizerOverrides,",
                        "    };",
                        "    const _stHasStyle = /<style/i.test(mes);",
                        "    if (_stHasStyle) mes = encodeStyleTags(mes);",
                        "    mes = DOMPurify.sanitize(mes, config);",
                        "    if (_stHasStyle || /<custom-style/i.test(mes)) mes = decodeStyleTags(mes, { prefix: '.mes_text ' });",
                    ].join('\n');
                    if (out.includes(msgFmtDecl) && out.includes(oldMsgFmtBody)) {
                        if (!out.includes('const _ST_QUOTE_TEST_RE =')) {
                            out = out.replace(msgFmtDecl, "const _ST_QUOTE_TEST_RE = /[\"\\u201C\\u00AB\\u300C\\u300E\\uFF02]/;\n" + msgFmtDecl);
                        }
                        out = out.replace(oldMsgFmtBody, () => newMsgFmtBody);
                        didChange = true;
                    }
                }

                // [ST-LagFix v6.0.0] 10. DocumentFragment batching in printCharacters()
                if (!out.includes('_stCharFragV6')) {
                    const oldCharLoop = [
                        "            let displayCount = 0;",
                        "            for (const i of data) {",
                        "                switch (i.type) {",
                        "                    case 'character':",
                        "                        $(listId).append(getCharacterBlock(i.item, i.id));",
                        "                        displayCount++;",
                        "                        break;",
                        "                    case 'group':",
                        "                        $(listId).append(getGroupBlock(i.item));",
                        "                        displayCount++;",
                        "                        break;",
                        "                    case 'tag':",
                        "                        $(listId).append(getTagBlock(i.item, i.entities, i.hidden, i.isUseless));",
                        "                        break;",
                        "                }",
                        "            }",
                    ].join('\n');
                    const newCharLoop = [
                        "            // [ST-LagFix v6.0.0] _stCharFragV6",
                        "            let displayCount = 0;",
                        "            const _stCharFrag = document.createDocumentFragment();",
                        "            for (const i of data) {",
                        "                let _stBlock = null;",
                        "                switch (i.type) {",
                        "                    case 'character':",
                        "                        _stBlock = getCharacterBlock(i.item, i.id);",
                        "                        displayCount++;",
                        "                        break;",
                        "                    case 'group':",
                        "                        _stBlock = getGroupBlock(i.item);",
                        "                        displayCount++;",
                        "                        break;",
                        "                    case 'tag':",
                        "                        _stBlock = getTagBlock(i.item, i.entities, i.hidden, i.isUseless);",
                        "                        break;",
                        "                }",
                        "                if (_stBlock) {",
                        "                    if (_stBlock instanceof Node) _stCharFrag.appendChild(_stBlock);",
                        "                    else if (typeof _stBlock.length === 'number') {",
                        "                        for (let _k = 0; _k < _stBlock.length; _k++) {",
                        "                            if (_stBlock[_k] instanceof Node) _stCharFrag.appendChild(_stBlock[_k]);",
                        "                        }",
                        "                    }",
                        "                }",
                        "            }",
                        "            const _stListEl = $(listId)[0];",
                        "            if (_stListEl && _stCharFrag.childNodes.length) _stListEl.appendChild(_stCharFrag);",
                    ].join('\n');
                    if (out.includes(oldCharLoop)) {
                        out = out.replace(oldCharLoop, () => newCharLoop);
                        didChange = true;
                    }
                }

                if (!out.includes('_stProgressivePrintV7')) {
                    const oldRedisplayLoop = `    if (messages.length > 0) {\n        const newMessageElements = messages.map((message, offset) => {\n            const i = startIndex + offset;\n            const messageElement = updateMessageElement(message, { messageId: i });\n\n            return messageElement[0];\n        });`;
                    const v62RedisplayLoop = `    if (messages.length > 0) {\n        // [ST-LagFix v6.2.0] _stProgressivePrintV62\n        const newMessageElements = new Array(messages.length);\n        let _stPrT0 = performance.now();\n        for (let offset = 0; offset < messages.length; offset++) {\n            const i = startIndex + offset;\n            const messageElement = updateMessageElement(messages[offset], { messageId: i });\n            newMessageElements[offset] = messageElement[0];\n            if (messages.length > 2 && offset + 1 < messages.length && performance.now() - _stPrT0 > 14) {\n                await new Promise((r) => setTimeout(r, 0));\n                _stPrT0 = performance.now();\n            }\n        }`;
                    const newRedisplayLoop = `    if (messages.length > 0) {\n        // [ST-LagFix v7.0.0] _stProgressivePrintV7 + _stProgressivePrintV62\n        const newMessageElements = new Array(messages.length);\n        let _stPrT0 = performance.now();\n        const _stYield = typeof scheduler !== 'undefined' && typeof scheduler.yield === 'function' ? () => scheduler.yield() : () => new Promise((r) => setTimeout(r, 0));\n        for (let offset = 0; offset < messages.length; offset++) {\n            const i = startIndex + offset;\n            const messageElement = updateMessageElement(messages[offset], { messageId: i });\n            newMessageElements[offset] = messageElement[0];\n            if (messages.length > 2 && offset + 1 < messages.length && performance.now() - _stPrT0 > 6) {\n                await _stYield();\n                _stPrT0 = performance.now();\n            }\n        }`;
                    if (out.includes(v62RedisplayLoop)) {
                        out = out.replace(v62RedisplayLoop, () => newRedisplayLoop);
                        didChange = true;
                    } else if (out.includes(oldRedisplayLoop)) {
                        out = out.replace(oldRedisplayLoop, () => newRedisplayLoop);
                        didChange = true;
                    }
                }

                // [ST-LagFix v7.0.0] 10. Hyper-Performance Client Tweaks (_stHyperV7): Non-stuck selectCharacterById + Zero-Reflow select_selected_character
                if (!out.includes('_stHyperV7')) {
                    const oldSelGuard = `    if (isChatSaving) {\n        toastr.info(t\`Please wait until the chat is saved before switching characters.\`, t\`Your chat is still saving...\`);\n        return;\n    }`;
                    const newSelGuard = `    if (isChatSaving) {\n        await waitUntilCondition(() => !isChatSaving, 1800, 15).catch(() => {});\n    }\n    if (isChatSaving) {\n        toastr.info(t\`Please wait until the chat is saved before switching characters.\`, t\`Your chat is still saving...\`);\n        return;\n    }`;
                    if (out.includes(oldSelGuard)) {
                        out = out.replace(oldSelGuard, () => newSelGuard);
                        didChange = true;
                    }

                    const selCharHeader = `export function select_selected_character(chid, { switchMenu = true } = {}) {`;
                    const selCharBtnsOld = `    $('#delete_button').css('display', 'flex');\n    $('#export_button').css('display', 'flex');\n\n    //create text poles\n    $('#rm_button_back').css('display', 'none');\n    //$("#character_import_button").css("display", "none");\n    $('#create_button').attr('value', 'Save');              // what is the use case for this?\n    $('#dupe_button').show();\n    $('#create_button_label').css('display', 'none');\n    $('#char_connections_button').show();\n\n    // Hide the chat scenario button if we're peeking the group member defs\n    $('#set_chat_character_settings').toggle(!selected_group);`;
                    const selCharNotesOld = `    $('#creator_notes_textarea').val(characters[chid].data?.creator_notes || characters[chid].creatorcomment);\n    $('#creator_notes_spoiler').html(formatCreatorNotes(characters[chid].data?.creator_notes || characters[chid].creatorcomment, characters[chid].avatar));`;
                    const selCharTailOld = `    $('#name_div').removeClass('displayBlock');\n    $('#name_div').addClass('displayNone');\n    $('#renameCharButton').css('display', '');\n\n    $('#form_create').attr('actiontype', 'editcharacter');\n    $('.form_create_bottom_buttons_block .chat_lorebook_button').show();\n\n    const externalMediaState = isExternalMediaAllowed();\n    $('#character_open_media_overrides').toggle(!selected_group);\n    $('#character_media_allowed_icon').toggle(externalMediaState);\n    $('#character_media_forbidden_icon').toggle(!externalMediaState);`;

                    if (out.includes(selCharHeader) && out.includes(selCharBtnsOld) && out.includes(selCharNotesOld) && out.includes(selCharTailOld)) {
                        const selHelper = `// [ST-LagFix v7.0.0] _stHyperV7 zero-reflow drawer character sync & deferred creator notes spoiler\nconst _stSetDisp = (sel, val) => { const el = document.querySelector(sel); if (el) el.style.display = val; };\nlet _stPendingCreatorNotes = null;\nlet _stCharDrawerHooked = false;\nfunction _stFlushCreatorNotes() {\n    const p = _stPendingCreatorNotes;\n    if (!p) return;\n    _stPendingCreatorNotes = null;\n    const sp = document.getElementById('creator_notes_spoiler');\n    if (sp) $(sp).html(formatCreatorNotes(p.notes, p.avatar));\n}\nif (typeof window !== 'undefined') window.__ST_FLUSH_CHAR_PANEL__ = _stFlushCreatorNotes;\n${selCharHeader}`;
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

                // [ST-LagFix v11.4.0] 11. Time-sliced showMoreMessages() via 4ms slices + DocumentFragment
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
        const _stChatRef = chat;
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
        const frag = document.createDocumentFragment();
        const _stYield = typeof scheduler !== 'undefined' && typeof scheduler.yield === 'function'
            ? () => scheduler.yield()
            : () => new Promise((r) => setTimeout(r, 0));
        let _stSliceT0 = performance.now();
        for (let id = 0; id < slice.length; id++) {
            const $el = updateMessageElement(slice[id], { messageId: firstId + id });
            const node = $el?.[0] || ($el instanceof HTMLElement ? $el : null);
            if (node) frag.appendChild(node);
            if (id + 1 < slice.length && performance.now() - _stSliceT0 > 4) {
                await _stYield();
                if (_stChatRef !== chat) return;
                _stSliceT0 = performance.now();
            }
        }

        if (_stChatRef !== chat) return;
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
                }

                // [ST-LagFix v12.3.0] 12. Heavy <pre><code> Pre-Layout & hljs Shield (_stHeavyCodeShieldV123)
                if (!out.includes('_stHeavyCodeShieldV123')) {
                    const oldAddCopyHead = [
                        'export function addCopyToCodeBlocks(messageElement) {',
                        "    const codeBlocks = $(messageElement).find('pre code');",
                        '    for (let i = 0; i < codeBlocks.length; i++) {',
                        '        hljs.highlightElement(codeBlocks.get(i));',
                    ].join('\n');
                    const newAddCopyHead = [
                        '// [ST-LagFix v12.3.0] _stHeavyCodeShieldV123',
                        "const _ST_HEAVY_PRE_CSS_ID = 'st-v123-pre-shield-css';",
                        'let _stPendingPreRevealWired = false;',
                        'function _stIsThRenderActive() {',
                        '    try {',
                        "        const es = typeof extension_settings !== 'undefined' ? extension_settings : null;",
                        '        if (es?.tavern_helper?.render?.enabled !== true) return false;',
                        "        if (Array.isArray(es?.disabledExtensions) && es.disabledExtensions.includes('third-party/JS-Slash-Runner')) return false;",
                        '        return true;',
                        '    } catch {',
                        '        return false;',
                        '    }',
                        '}',
                        'function _stSyncThRenderClass() {',
                        "    if (typeof document === 'undefined' || !document.documentElement) return false;",
                        '    const active = _stIsThRenderActive();',
                        "    const compatOff = typeof globalThis !== 'undefined' && globalThis.__ST_V9_COMPAT_MODE__ === true;",
                        "    document.documentElement.classList.toggle('st-th-render-active', active && !compatOff);",
                        '    return active;',
                        '}',
                        'function _stEnsureHeavyPreShieldCss() {',
                        "    if (typeof document === 'undefined' || !document.head || document.getElementById(_ST_HEAVY_PRE_CSS_ID)) {",
                        '        _stSyncThRenderClass();',
                        '        return;',
                        '    }',
                        "    const st = document.createElement('style');",
                        '    st.id = _ST_HEAVY_PRE_CSS_ID;',
                        "    st.textContent = 'html.st-th-render-active #chat pre:not(.st-th-pre-revealed):has(> code.language-html),html.st-th-render-active #chat pre:not(.st-th-pre-revealed):has(> code.custom-html),html.st-th-render-active #chat pre:not(.st-th-pre-revealed):has(> code.custom-language-html){display:none!important;}#chat pre.st-heavy-code-pre{max-height:420px;overflow:auto;contain:layout style paint;}#chat pre.st-heavy-code-pre>code{white-space:pre!important;word-wrap:normal!important;overflow-wrap:normal!important;word-break:normal!important;}#chat pre.st-pre-th-pending:not(.st-th-pre-revealed){display:none!important;}';",
                        '    document.head.appendChild(st);',
                        '    _stSyncThRenderClass();',
                        '}',
                        'function _stHasUltraLongLine(txt, limit = 8192) {',
                        '    let pos = 0;',
                        '    const len = txt.length;',
                        '    while (pos < len) {',
                        "        const nl = txt.indexOf('\\n', pos);",
                        '        if (nl === -1) return (len - pos) >= limit;',
                        '        if ((nl - pos) >= limit) return true;',
                        '        pos = nl + 1;',
                        '    }',
                        '    return false;',
                        '}',
                        'function _stWirePendingPreReveal() {',
                        "    if (_stPendingPreRevealWired || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;",
                        '    _stPendingPreRevealWired = true;',
                        "    document.addEventListener('click', (e) => {",
                        "        const btn = e.target?.closest?.('.TH-collapse-code-block-button');",
                        '        if (!btn) return;',
                        '        const parent = btn.parentElement;',
                        '        if (!parent || !parent.querySelectorAll) return;',
                        "        parent.querySelectorAll('pre').forEach((p) => {",
                        "            p.classList.add('st-th-pre-revealed');",
                        "            p.classList.remove('st-pre-th-pending');",
                        "            if ((p.textContent || '').length >= 8192) p.classList.add('st-heavy-code-pre');",
                        '        });',
                        '    }, { capture: true, passive: true });',
                        '}',
                        'function _stShieldCodeElement(codeEl) {',
                        '    if (!codeEl || codeEl.nodeType !== 1) return { skipHljs: false };',
                        '    const thActive = _stSyncThRenderClass();',
                        "    const txt = codeEl.textContent || '';",
                        '    const len = txt.length;',
                        '    const preEl = codeEl.parentElement;',
                        '    const headSlice = len > 4096 ? txt.slice(0, 4096) : txt;',
                        "    const cls = String(codeEl.className || '');",
                        "    const isNonHtmlLang = /\\b(?:language|lang)-(?!html\\b|xml\\b|markup\\b)[a-z0-9_+-]+/i.test(cls);",
                        '    const trimmedHead = headSlice.trimStart();',
                        "    const startsWithDocHtml = /^(?:<!--[\\s\\S]{0,512}?-->\\s*)*(?:<!doctype\\s+html\\b|<html[\\s>]|<head[\\s>]|<body[\\s>]|<style[\\s>][\\s\\S]{0,2048}(?:<body[\\s>]|<div[\\s>]|<script[\\s>]))/i.test(trimmedHead);",
                        "    const hasExplicitHtmlClass = /\\b(?:language-html|custom-html|custom-language-html)\\b/i.test(cls);",
                        "    const isFrontendHtml = !isNonHtmlLang && (startsWithDocHtml || (hasExplicitHtmlClass && /(?:<!doctype\\s+html\\b|<html[\\s>]|<head[\\s>]|<body[\\s>])/i.test(headSlice)));",
                        '    if (!isFrontendHtml) {',
                        "        if (preEl && preEl.tagName === 'PRE') preEl.classList.add('st-th-pre-revealed');",
                        '        if (len < 8192) return { skipHljs: false };',
                        '    }',
                        '    const isHuge = len >= 65536;',
                        '    const hasLongLine = len >= 8192 && _stHasUltraLongLine(txt, 8192);',
                        '    if (!isFrontendHtml && !isHuge && !hasLongLine) return { skipHljs: false };',
                        '    _stEnsureHeavyPreShieldCss();',
                        "    if (preEl && preEl.tagName === 'PRE') {",
                        '        if (isHuge || hasLongLine || (isFrontendHtml && len >= 4096)) {',
                        "            preEl.classList.add('st-heavy-code-pre');",
                        '        }',
                        '        if (isFrontendHtml && thActive) {',
                        "            const alreadyMountedTh = Boolean(preEl.parentElement?.querySelector?.('iframe, .TH-collapse-code-block-button') || preEl.classList.contains('hidden!') || preEl.classList.contains('hidden'));",
                        '            _stWirePendingPreReveal();',
                        '            if (!alreadyMountedTh) {',
                        "                preEl.classList.add('st-pre-th-pending');",
                        '                if (!preEl._stPendingRevealScheduled) {',
                        '                    preEl._stPendingRevealScheduled = true;',
                        '                    setTimeout(() => {',
                        '                        preEl._stPendingRevealScheduled = false;',
                        '                        if (!preEl.isConnected) return;',
                        "                        const thHandled = Boolean(preEl.parentElement?.querySelector?.('iframe, .TH-collapse-code-block-button') || preEl.classList.contains('hidden!') || preEl.classList.contains('hidden'));",
                        '                        if (!thHandled) {',
                        "                            preEl.classList.remove('st-pre-th-pending');",
                        "                            preEl.classList.add('st-th-pre-revealed');",
                        '                        }',
                        '                    }, 6000);',
                        '                }',
                        '            }',
                        '        }',
                        '    }',
                        '    return { skipHljs: isHuge || (isFrontendHtml && len >= 4096) };',
                        '}',
                        "if (typeof globalThis !== 'undefined') {",
                        '    globalThis.__ST_SHIELD_HEAVY_PRE__ = (rootEl) => {',
                        '        if (!rootEl || typeof rootEl.querySelectorAll !== \'function\') return 0;',
                        "        const nodes = rootEl.querySelectorAll('pre > code');",
                        '        let count = 0;',
                        '        for (let i = 0; i < nodes.length; i++) {',
                        '            const res = _stShieldCodeElement(nodes[i]);',
                        "            if (res.skipHljs || nodes[i].parentElement?.classList?.contains('st-heavy-code-pre')) count++;",
                        '        }',
                        '        return count;',
                        '    };',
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

                if (didChange) return { status: 'applied', content: out };
                if (isCoreHookApplied('patch_frontend_render_perf', 'public/script.js', src)) {
                    return { status: 'already_applied' };
                }
                return { status: 'incompatible' };
            });
            if (rScr.changed) appliedParts.push('Tính depth chat O(N) 0-cấp-phát + bỏ tranh socket khởi động (script.js)');
            if (rScr.status === 'failed') failedParts.push(rScr.reason);
            if (rScr.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/script.js', needle: 'usableMessages = chat.map' });
        }

        // C. public/scripts/util/showdown-patch.js — O(N) single-pass batch restoration for independent HTML spans
        const sdPath = path.join(stPath, 'public/scripts/util/showdown-patch.js');
        if (fs.existsSync(sdPath)) {
            const rSd = await patchJsFile(backup, sdPath, (src) => {
                if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/util/showdown-patch.js', src)) return { status: 'already_applied' };
                const oldLoop = `        for (var i = 0; i < globals.gHtmlSpans.length; ++i) {\n            var repText = globals.gHtmlSpans[i],\n                // limiter to prevent infinite loop (assume 10 as limit for recurse)\n                limit = 0;\n\n            while (/¨C(\\d+)C/.test(repText)) {\n                var num = RegExp.$1;\n                repText = repText.replace('¨C' + num + 'C', globals.gHtmlSpans[num]);\n                if (limit === 10000) {\n                    console.error('maximum nesting of 10000 spans reached!!!');\n                    break;\n                }\n                ++limit;\n            }\n            text = text.replace('¨C' + i + 'C', repText);\n        }`;
                if (!src.includes(oldLoop)) return { status: 'incompatible' };
                const newLoop = `        // [ST-LagFix v4.4.0] O(N) single-pass batch restoration for independent HTML spans (replaces O(N*M) loop)\n        const _stSpanBatch = new Map();\n        const _stFlushSpans = () => {\n            if (!_stSpanBatch.size) return;\n            const parts = [];\n            let copied = 0;\n            let search = 0;\n            for (;;) {\n                const start = text.indexOf('¨C', search);\n                if (start === -1) break;\n                const end = text.indexOf('C', start + 2);\n                if (end === -1) break;\n                const key = text.slice(start, end + 1);\n                if (_stSpanBatch.has(key)) {\n                    parts.push(text.slice(copied, start), _stSpanBatch.get(key));\n                    _stSpanBatch.delete(key);\n                    copied = end + 1;\n                    search = copied;\n                } else {\n                    search = start + 2;\n                }\n            }\n            if (copied > 0) {\n                parts.push(text.slice(copied));\n                text = parts.join('');\n            }\n            _stSpanBatch.clear();\n        };\n\n        for (var i = 0; i < globals.gHtmlSpans.length; ++i) {\n            var repText = globals.gHtmlSpans[i],\n                // limiter to prevent infinite loop (assume 10 as limit for recurse)\n                limit = 0;\n\n            if (typeof repText === 'string' && repText.startsWith('<') && repText.endsWith('>') && !repText.includes('¨C') && !repText.includes('$')) {\n                _stSpanBatch.set('¨C' + i + 'C', repText);\n                continue;\n            }\n            _stFlushSpans();\n\n            while (/¨C(\\d+)C/.test(repText)) {\n                var num = RegExp.$1;\n                repText = repText.replace('¨C' + num + 'C', globals.gHtmlSpans[num]);\n                if (limit === 10000) {\n                    console.error('maximum nesting of 10000 spans reached!!!');\n                    break;\n                }\n                ++limit;\n            }\n            text = text.replace('¨C' + i + 'C', repText);\n        }\n        _stFlushSpans();`;
                return { status: 'applied', content: src.replace(oldLoop, () => newLoop) };
            });
            if (rSd.changed) appliedParts.push('Gộp phục hồi HTML span Markdown O(N) (showdown-patch.js)');
            if (rSd.status === 'failed') failedParts.push(rSd.reason);
            if (rSd.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/util/showdown-patch.js', needle: 'globals.gHtmlSpans.length' });
        }

        // D. public/scripts/backgrounds.js — Lazy DOM Background Gallery + DocumentFragment + parallel folders/metadata
        const bgPath = path.join(stPath, 'public/scripts/backgrounds.js');
        if (fs.existsSync(bgPath)) {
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
                    `// [ST-LagFix v4.4.0] Lazy DOM Background Gallery: defer hidden thumbnail/folder DOM until drawer opens or /autobg runs\nlet _stBgGalleryDirty = false;\nlet _stBgFoldersDirty = false;\nfunction _stIsBgDrawerOpen() {\n    const el = document.getElementById('Backgrounds');\n    return !!(el && el.classList.contains('openDrawer'));\n}\nfunction _stFlushBgGallery() {\n    if (!_stBgGalleryDirty && !_stBgFoldersDirty) return;\n    const needFolders = _stBgFoldersDirty;\n    const needBgs = _stBgGalleryDirty;\n    _stBgFoldersDirty = false;\n    _stBgGalleryDirty = false;\n    if (needFolders) renderFolderGrid(true);\n    if (needBgs) {\n        renderSystemBackgrounds(getFilteredImages(), true);\n        highlightSelectedBackground();\n        highlightLockedBackground();\n    }\n}\n\nasync function autoBackgroundCommand() {\n    _stFlushBgGallery();\n    /** @type {HTMLElement[]} */\n    const bgTitles = Array.from(document.querySelectorAll('#bg_menu_content .BGSampleTitle'));`,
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
                        `        // [ST-LagFix v4.4.0] Load folders and image metadata in parallel\n        await Promise.all([loadFolders(), preloadImageMetadata()]);`,
                    );
                }
                out = out.replace(
                    initBgEndAnchor,
                    `    $('#bg_tabs').tabs();\n    $('#bg_tabs').on('tabsactivate', () => { _stFlushBgGallery(); updateGroupFolderControlsVisibility(); });\n    updateGroupFolderControlsVisibility();\n    syncGroupSelectionUi();\n    const _stBgDrawerEl = document.getElementById('Backgrounds');\n    if (_stBgDrawerEl && typeof MutationObserver !== 'undefined') {\n        new MutationObserver(() => {\n            if (_stIsBgDrawerOpen()) _stFlushBgGallery();\n        }).observe(_stBgDrawerEl, { attributes: true, attributeFilter: ['class'] });\n    }\n    if (_stIsBgDrawerOpen()) _stFlushBgGallery();\n}`,
                );
                return { status: 'applied', content: out };
            });
            if (rBg.changed) appliedParts.push('Dựng lười DOM thư viện hình nền + tải song song metadata (backgrounds.js)');
            if (rBg.status === 'failed') failedParts.push(rBg.reason);
            if (rBg.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/backgrounds.js', needle: 'renderSystemBackgrounds / initBackgrounds' });
        }

        // E. public/scripts/request-compression.js — skip pure-JS fflate gzip on localhost/127.0.0.1 (saves multi-second freeze when saving heavy 40-300 MB chats!)
        const rcPath = path.join(stPath, 'public/scripts/request-compression.js');
        if (fs.existsSync(rcPath)) {
            const rRc = await patchJsFile(backup, rcPath, (src) => {
                if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/request-compression.js', src)) return { status: 'already_applied' };
                const rcAnchor = `export async function compressRequest(request) {\n    const plainRequest = { ...request };`;
                if (!src.includes(rcAnchor)) return { status: 'incompatible' };
                const rcPatch = `export async function compressRequest(request) {\n    const plainRequest = { ...request };\n    // [ST-LagFix v4.7.0] _stSkipLocalhostGzip: skip slow pure-JS fflate gzip on localhost (prevents UI freeze saving heavy 40-300MB chats)\n    const _stHost = typeof location !== 'undefined' ? location.hostname : '';\n    if (_stHost === '127.0.0.1' || _stHost === 'localhost' || _stHost === '[::1]') {\n        return plainRequest;\n    }`;
                return { status: 'applied', content: src.replace(rcAnchor, () => rcPatch) };
            });
            if (rRc.changed) appliedParts.push('Bỏ nén gzip JS trên localhost khi lưu chat nặng (request-compression.js)');
            if (rRc.status === 'failed') failedParts.push(rRc.reason);
            if (rRc.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/request-compression.js', needle: 'export async function compressRequest' });
        }

        await patchRegexEngine(ctx, appliedParts, failedParts);

        // G. public/scripts/PromptManager.js — In-place instant prompt toggle + 300ms coalesced save/render (v5.1.0)
        const pmPath = path.join(stPath, 'public/scripts/PromptManager.js');
        if (fs.existsSync(pmPath)) {
            const rPm = await patchJsFile(backup, pmPath, (src) => {
                if (src.includes('_stFastPromptToggleV51')) return { status: 'already_applied' };
                const oldStockToggle = [
                    "        // Enable and disable prompts",
                    "        this.handleToggle = (event) => {",
                    "            const promptID = event.target.closest('.' + this.configuration.prefix + 'prompt_manager_prompt').dataset.pmIdentifier;",
                    "            const promptOrderEntry = this.getPromptOrderEntry(this.activeCharacter, promptID);",
                    "            const counts = this.tokenHandler.getCounts();",
                    "",
                    "            counts[promptID] = null;",
                    "            promptOrderEntry.enabled = !promptOrderEntry.enabled;",
                    "            this.render();",
                    "            this.saveServiceSettings();",
                    "        };",
                ].join('\n');
                const oldV500Toggle = [
                    "        // [ST-LagFix v5.0.0] _stFastPromptToggle: instant in-place row update (<1ms) + debounced token/order refresh",
                    "        this.handleToggle = (event) => {",
                    "            const rowEl = event.target.closest('.' + this.configuration.prefix + 'prompt_manager_prompt');",
                    "            if (!rowEl) return;",
                    "            const promptID = rowEl.dataset.pmIdentifier;",
                    "            const promptOrderEntry = this.getPromptOrderEntry(this.activeCharacter, promptID);",
                    "            if (!promptOrderEntry) return;",
                    "            const counts = this.tokenHandler.getCounts();",
                    "            counts[promptID] = null;",
                    "            promptOrderEntry.enabled = !promptOrderEntry.enabled;",
                    "            rowEl.classList.toggle(this.configuration.prefix + 'prompt_manager_prompt_disabled', !promptOrderEntry.enabled);",
                    "            const toggleIcon = rowEl.querySelector('.prompt-manager-toggle-action');",
                    "            if (toggleIcon) {",
                    "                toggleIcon.classList.toggle('fa-toggle-on', promptOrderEntry.enabled);",
                    "                toggleIcon.classList.toggle('fa-toggle-off', !promptOrderEntry.enabled);",
                    "            }",
                    "            this.saveServiceSettings();",
                    "            clearTimeout(this._stToggleRenderTimer);",
                    "            this._stToggleRenderTimer = setTimeout(() => {",
                    "                this._stToggleRenderTimer = null;",
                    "                this.render();",
                    "            }, 400);",
                    "        };",
                ].join('\n');
                const newHandleToggleV51 = [
                    "        // [ST-LagFix v5.1.0] _stFastPromptToggleV51: instant in-place row update (<1ms) + 300ms coalesced save+render + unload flush",
                    "        if (!this._stToggleUnloadBound && typeof window !== 'undefined') {",
                    "            this._stToggleUnloadBound = true;",
                    "            const _stFlushPm = () => {",
                    "                if (!this._stToggleRenderTimer) return;",
                    "                clearTimeout(this._stToggleRenderTimer);",
                    "                this._stToggleRenderTimer = null;",
                    "                try { this.saveServiceSettings(); } catch {}",
                    "            };",
                    "            window.addEventListener('pagehide', _stFlushPm);",
                    "            window.addEventListener('beforeunload', _stFlushPm);",
                    "        }",
                    "        this.handleToggle = (event) => {",
                    "            const rowEl = event.target.closest('.' + this.configuration.prefix + 'prompt_manager_prompt');",
                    "            if (!rowEl) return;",
                    "            const promptID = rowEl.dataset.pmIdentifier;",
                    "            const promptOrderEntry = this.getPromptOrderEntry(this.activeCharacter, promptID);",
                    "            if (!promptOrderEntry) return;",
                    "            const counts = this.tokenHandler.getCounts();",
                    "            counts[promptID] = null;",
                    "            promptOrderEntry.enabled = !promptOrderEntry.enabled;",
                    "            rowEl.classList.toggle(this.configuration.prefix + 'prompt_manager_prompt_disabled', !promptOrderEntry.enabled);",
                    "            const toggleIcon = rowEl.querySelector('.prompt-manager-toggle-action');",
                    "            if (toggleIcon) {",
                    "                toggleIcon.classList.toggle('fa-toggle-on', promptOrderEntry.enabled);",
                    "                toggleIcon.classList.toggle('fa-toggle-off', !promptOrderEntry.enabled);",
                    "            }",
                    "            clearTimeout(this._stToggleRenderTimer);",
                    "            this._stToggleRenderTimer = setTimeout(() => {",
                    "                this._stToggleRenderTimer = null;",
                    "                this.saveServiceSettings();",
                    "                this.render();",
                    "            }, 300);",
                    "        };",
                ].join('\n');
                if (src.includes(oldV500Toggle)) return { status: 'applied', content: src.replace(oldV500Toggle, () => newHandleToggleV51) };
                if (src.includes(oldStockToggle)) return { status: 'applied', content: src.replace(oldStockToggle, () => newHandleToggleV51) };
                return { status: 'incompatible' };
            });
            if (rPm.changed) appliedParts.push('Bật/tắt Prompt tức thì + gộp lưu hàng loạt (PromptManager.js)');
            if (rPm.status === 'failed') failedParts.push(rPm.reason);
            if (rPm.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/PromptManager.js', needle: 'this.handleToggle = (event) =>' });
        }

        // H. public/scripts/extensions.js — Disable permanent Popper scroll listeners on hidden #extensionsMenu + coalesce rapid saveMetadataDebounced bursts (v12.1.0)
        const extJsPath = path.join(stPath, 'public/scripts/extensions.js');
        if (fs.existsSync(extJsPath)) {
            const rExtJs = await patchJsFile(backup, extJsPath, (src) => {
                if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions.js', src)) return { status: 'already_applied' };
                let out = src;
                let changed = false;
                if (!out.includes('_stExtPopperNoScroll')) {
                    const oldExtPop = [
                        "    let popper = Popper.createPopper(button.get(0), dropdown.get(0), {",
                        "        placement: 'top-start',",
                        "    });",
                    ].join('\n');
                    if (!out.includes(oldExtPop)) return { status: 'incompatible' };
                    const newExtPop = [
                        "    // [ST-LagFix v5.1.0] _stExtPopperNoScroll: ST updates popper on click; avoid scroll reflows on hidden menu",
                        "    let popper = Popper.createPopper(button.get(0), dropdown.get(0), {",
                        "        placement: 'top-start',",
                        "        modifiers: [{ name: 'eventListeners', options: { scroll: false } }],",
                        "    });",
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
                            '    const _stDebKey = `${groupId ?? \'\'}|${characterId ?? \'\'}`;',
                            '    // [ST-LagFix v12.1.0] _stMetaDebCoalesceV121: absorb rapid duplicate timer resets for the same chat',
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
            if (rExtJs.status === 'failed') failedParts.push(rExtJs.reason);
        }

        // I. public/scripts/keyboard.js — Combined 1-pass selector cache + skip subtree scans on unrelated class mutations + streaming pause (v11.3.0)
        const kbJsPath = path.join(stPath, 'public/scripts/keyboard.js');
        if (fs.existsSync(kbJsPath)) {
            const rKb = await patchJsFile(backup, kbJsPath, (src) => {
                if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/keyboard.js', src)) return { status: 'already_applied' };
                const newObsBlock = [
                    "// [ST-LagFix v11.3.0] _stFastKeyboardObserver _stFastKeyboardObserverV113: deduplicated batch + skip subtree walk + pause .mes_text scans during active streaming",
                    "let _stCombinedInteractableSel = null;",
                    "const _stKbDeferredStreamRoots = new Set();",
                    "const _stIsStreamTextMutation = (t) => Boolean(t && t.nodeType === 1 && (t.classList?.contains('mes_text') || t.classList?.contains('st-v8-stream-tail') || t.classList?.contains('st-v8-stream-block') || t.closest?.('.mes_text')));",
                    "const _stFlushKbStreamDeferred = () => {",
                    "    if (!_stKbDeferredStreamRoots.size) return;",
                    "    const batch = Array.from(_stKbDeferredStreamRoots);",
                    "    _stKbDeferredStreamRoots.clear();",
                    "    for (let i = 0; i < batch.length; i++) {",
                    "        if (batch[i]?.isConnected) handleNodeChange(batch[i]);",
                    "    }",
                    "};",
                    "if (typeof globalThis !== 'undefined') {",
                    "    (globalThis.__ST_STREAM_SETTLED_HOOKS__ ||= new Set()).add(_stFlushKbStreamDeferred);",
                    "}",
                    "const observer = new MutationObserver(mutations => {",
                    "    const streamActive = typeof globalThis !== 'undefined' && globalThis.__ST_STREAM_ACTIVE__ === true;",
                    "    const addedRoots = new Set();",
                    "    const stateChangedRoots = new Set();",
                    "    const selfOnlyTargets = new Set();",
                    "    for (let i = 0; i < mutations.length; i++) {",
                    "        const mutation = mutations[i];",
                    "        if (mutation.type === 'childList') {",
                    "            if (streamActive && _stIsStreamTextMutation(mutation.target)) {",
                    "                _stKbDeferredStreamRoots.add(mutation.target);",
                    "                continue;",
                    "            }",
                    "            for (const n of mutation.addedNodes) {",
                    "                if (n.nodeType === Node.ELEMENT_NODE) addedRoots.add(n);",
                    "            }",
                    "        } else if (mutation.type === 'attributes' && mutation.attributeName === 'class') {",
                    "            const target = mutation.target;",
                    "            if (!target || target.nodeType !== 1) continue;",
                    "            const oldCls = mutation.oldValue || '';",
                    "            const newCls = target.getAttribute('class') || '';",
                    "            const oldDis = oldCls.includes(DISABLED_CONTROL_CLASS) || oldCls.includes(NOT_FOCUSABLE_CONTROL_CLASS);",
                    "            const newDis = target.classList.contains(DISABLED_CONTROL_CLASS) || target.classList.contains(NOT_FOCUSABLE_CONTROL_CLASS);",
                    "            if (oldDis !== newDis) {",
                    "                stateChangedRoots.add(target);",
                    "            } else if (!target.classList.contains(INTERACTABLE_CONTROL_CLASS) || (newCls.includes('scroll-reset-container') && !target.__stScrollResetBound)) {",
                    "                selfOnlyTargets.add(target);",
                    "            }",
                    "        }",
                    "    }",
                    "    addedRoots.forEach(handleNodeChange);",
                    "    stateChangedRoots.forEach((t) => { if (!addedRoots.has(t)) handleNodeChange(t); });",
                    "    selfOnlyTargets.forEach((t) => {",
                    "        if (addedRoots.has(t) || stateChangedRoots.has(t)) return;",
                    "        if (!t.classList.contains(INTERACTABLE_CONTROL_CLASS) && isKeyboardInteractable(t)) {",
                    "            makeKeyboardInteractable(t);",
                    "        }",
                    "        if (t.classList.contains('scroll-reset-container')) {",
                    "            applyScrollResetBehavior(t);",
                    "        }",
                    "    });",
                    "});",
                ].join('\n');

                if (src.includes('_stFastKeyboardObserver')) {
                    const oldV51ObsRe = /\/\/ \[ST-LagFix v5\.1\.0\] _stFastKeyboardObserver[\s\S]*?const observer = new MutationObserver\(mutations => \{[\s\S]*?\n\}\);/;
                    if (oldV51ObsRe.test(src)) {
                        return { status: 'applied', content: src.replace(oldV51ObsRe, () => newObsBlock) };
                    }
                    return { status: 'incompatible' };
                }

                const oldObsBlock = [
                    "const observer = new MutationObserver(mutations => {",
                    "    mutations.forEach(mutation => {",
                    "        if (mutation.type === 'childList') {",
                    "            mutation.addedNodes.forEach(handleNodeChange);",
                    "        }",
                    "        if (mutation.type === 'attributes') {",
                    "            const target = mutation.target;",
                    "            if (mutation.attributeName === 'class' && target instanceof Element) {",
                    "                handleNodeChange(target);",
                    "            }",
                    "        }",
                    "    });",
                    "});",
                ].join('\n');
                const oldReg = "export function registerInteractableType(interactableSelector, { disabledByDefault = false, notFocusableByDefault = false } = {}) {\n    interactableSelectors.push(interactableSelector);";
                const oldGetAll = "function getAllInteractables(element) {\n    // Query each selector individually and combine all to a big array to return\n    return [].concat(...interactableSelectors.map(selector => Array.from(element.querySelectorAll(`${selector}`))));\n}";
                const oldApplySr = "const applyScrollResetBehavior = (container) => {\n    container.addEventListener('focusout', (e) => {";
                const oldObserveCall = "    observer.observe(document.body, {\n        childList: true,\n        subtree: true,\n        attributes: true,\n        attributeFilter: ['class'],\n    });";
                if (!src.includes(oldObsBlock) || !src.includes(oldReg) || !src.includes(oldGetAll) || !src.includes(oldApplySr) || !src.includes(oldObserveCall)) {
                    return { status: 'incompatible' };
                }
                let out = src;
                out = out.replace(oldObsBlock, () => newObsBlock);
                out = out.replace(oldReg, () => "export function registerInteractableType(interactableSelector, { disabledByDefault = false, notFocusableByDefault = false } = {}) {\n    interactableSelectors.push(interactableSelector);\n    _stCombinedInteractableSel = null;");
                out = out.replace(oldGetAll, () => "function getAllInteractables(element) {\n    if (_stCombinedInteractableSel === null) {\n        _stCombinedInteractableSel = interactableSelectors.join(',');\n    }\n    try {\n        return _stCombinedInteractableSel ? Array.from(element.querySelectorAll(_stCombinedInteractableSel)) : [];\n    } catch {\n        return [].concat(...interactableSelectors.map(selector => Array.from(element.querySelectorAll(`${selector}`))));\n    }\n}");
                out = out.replace(oldApplySr, () => "const applyScrollResetBehavior = (container) => {\n    if (!container || container.__stScrollResetBound) return;\n    container.__stScrollResetBound = true;\n    container.addEventListener('focusout', (e) => {");
                out = out.replace(oldObserveCall, () => "    observer.observe(document.body, {\n        childList: true,\n        subtree: true,\n        attributes: true,\n        attributeOldValue: true,\n        attributeFilter: ['class'],\n    });");
                return { status: 'applied', content: out };
            });
            if (rKb.changed) appliedParts.push('Cắt bão MutationObserver 28x querySelectorAll (keyboard.js)');
            if (rKb.status === 'failed') failedParts.push(rKb.reason);
            if (rKb.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/keyboard.js', needle: 'const observer = new MutationObserver' });
        }

        // H. public/scripts/util/StructuredCloneMap.js — Fast Plain-JSON Cloner (6.5x faster than structuredClone on large Worldbooks)
        const scmPath = path.join(stPath, 'public/scripts/util/StructuredCloneMap.js');
        if (fs.existsSync(scmPath)) {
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
            if (rScm.status === 'failed') failedParts.push(rScm.reason);
            if (rScm.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/util/StructuredCloneMap.js', needle: 'export class StructuredCloneMap extends Map' });
        }

        // I. public/scripts/st-context.js — Zero-alloc cached singleton getContext() with live enumerable getters
        const stCtxPath = path.join(stPath, 'public/scripts/st-context.js');
        if (fs.existsSync(stCtxPath)) {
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
                    let lineComment = false;
                    let blockComment = false;
                    let start = 0;
                    for (let i = 0; i < body.length; i++) {
                        const c = body[i];
                        const n = body[i + 1];
                        if (lineComment) {
                            if (c === '\n') lineComment = false;
                            continue;
                        }
                        if (blockComment) {
                            if (c === '*' && n === '/') { blockComment = false; i++; }
                            continue;
                        }
                        if (quote) {
                            if (c === '\\') { i++; continue; }
                            if (c === quote) quote = null;
                            continue;
                        }
                        if (c === '/' && n === '/') { lineComment = true; i++; continue; }
                        if (c === '/' && n === '*') { blockComment = true; i++; continue; }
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
            if (rCtx.status === 'failed') failedParts.push(rCtx.reason);
            if (rCtx.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/st-context.js', needle: 'export function getContext()' });
        }

        // J. public/scripts/PromptManager.js — Defer makeDraggable() until pointerenter/idle inside list (eliminates 300ms drawer click freeze)
        const pmDragPath = path.join(stPath, 'public/scripts/PromptManager.js');
        if (fs.existsSync(pmDragPath)) {
            const rPmDrag = await patchJsFile(backup, pmDragPath, (src) => {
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
            if (rPmDrag.status === 'failed') failedParts.push(rPmDrag.reason);
        }

        // K. public/scripts/a11y.js — O(1) leaf bypass + unchanged role skip + <=5ms rAF batched MutationObserver + streaming pause (v11.3.0)
        const a11yPath = path.join(stPath, 'public/scripts/a11y.js');
        if (fs.existsSync(a11yPath)) {
            const rA11y = await patchJsFile(backup, a11yPath, (src) => {
                if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/a11y.js', src)) return { status: 'already_applied' };
                const newA11yBlock = `// [ST-LagFix v11.3.0] _stA11yFastV7 _stA11yFastV113: O(1) leaf fast-path + unchanged role guard + <=5ms rAF batch + pause .mes_text during streaming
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
            if (rA11y.status === 'failed') failedParts.push(rA11y.reason);
        }

        // L. stable-diffusion/index.js & chats.js — Disable Popper scroll/resize listeners on hidden dropdown/action popovers (_stPopperNoScrollV7)
        const sdPopPath = path.join(stPath, 'public/scripts/extensions/stable-diffusion/index.js');
        if (fs.existsSync(sdPopPath)) {
            const rSdPop = await patchJsFile(backup, sdPopPath, (src) => {
                if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions/stable-diffusion/index.js', src)) return { status: 'already_applied' };
                const oldPop = `    let popper = Popper.createPopper(button.get(0), dropdown.get(0), {\n        placement: 'top',\n    });`;
                if (!src.includes(oldPop)) return { status: 'incompatible' };
                const newPop = `    // [ST-LagFix v7.0.0] _stPopperNoScrollV7: prevent forced reflow on every drawer/chat scroll while #sd_dropdown is hidden\n    let popper = Popper.createPopper(button.get(0), dropdown.get(0), {\n        placement: 'top',\n        modifiers: [{ name: 'eventListeners', options: { scroll: false, resize: false } }],\n    });`;
                return { status: 'applied', content: src.replace(oldPop, () => newPop) };
            });
            if (rSdPop.changed) appliedParts.push('Tắt Popper scroll listener ẩn SD (stable-diffusion/index.js)');
            if (rSdPop.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/extensions/stable-diffusion/index.js', needle: 'Popper.createPopper' });
            if (rSdPop.status === 'failed') failedParts.push(rSdPop.reason);
        }

        const chatsPopPath = path.join(stPath, 'public/scripts/chats.js');
        if (fs.existsSync(chatsPopPath)) {
            const rChatsPop = await patchJsFile(backup, chatsPopPath, (src) => {
                if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/chats.js', src)) return { status: 'already_applied' };
                const oldPop = `            const popper = Popper.createPopper(button, modal.get(0), { placement: 'bottom-end' });`;
                if (!src.includes(oldPop)) return { status: 'incompatible' };
                const newPop = `            // [ST-LagFix v7.0.0] _stPopperNoScrollV7\n            const popper = Popper.createPopper(button, modal.get(0), { placement: 'bottom-end', modifiers: [{ name: 'eventListeners', options: { scroll: false, resize: false } }] });`;
                return { status: 'applied', content: src.replace(oldPop, () => newPop) };
            });
            if (rChatsPop.changed) appliedParts.push('Tắt Popper scroll listener ẩn Attachments (chats.js)');
            if (rChatsPop.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/chats.js', needle: 'Popper.createPopper' });
            if (rChatsPop.status === 'failed') failedParts.push(rChatsPop.reason);
        }

        await patchRegexUi(ctx, appliedParts, failedParts);

        // L. public/scripts/extensions/expressions/index.js — Eliminate 1s forced-layout .is(':visible') thrash (v11.4.0)
        const exprPath = path.join(stPath, 'public/scripts/extensions/expressions/index.js');
        if (fs.existsSync(exprPath)) {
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
                const workerRepl = `// [ST-LagFix v11.4.0] _stExprNoThrashV114: eliminate 1s forced-layout .is(':visible') polling & pause idle ticks while scrolling/streaming
let _stLastVnMode = null;
let _stLastOfflineVis = null;
async function moduleWorker({ newChat = false } = {}) {
    if (!newChat && typeof window !== 'undefined' && (window.__ST_IS_SCROLLING__ || window.__ST_STREAM_ACTIVE__ || (typeof document !== 'undefined' && document.visibilityState === 'hidden'))) {
        return;
    }
    const context = getContext();

    // non-characters not supported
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
        // force reload expressions list on connect to API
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
            if (rExpr.status === 'failed') failedParts.push(rExpr.reason);
        }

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
                const wheelRepl = `    // _stLazyInputWheelV1172: keep non-passive wheel listener detached unless a number[step] input is focused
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
            if (rDom.status === 'failed') failedParts.push(rDom.reason);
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
                        `        }, delay);\n    }, { passive: false });`,
                        `        }, delay);\n    }, { passive: true }); // _stPassiveLongPressV1172`,
                    )
                    .replace(
                        `    document.addEventListener('touchmove', cancelTimer);`,
                        `    document.addEventListener('touchmove', cancelTimer, { passive: true });`,
                    );
                if (nextBlock === block || !nextBlock.includes('_stPassiveLongPressV1172')) {
                    return { status: 'incompatible' };
                }
                return { status: 'applied', content: src.slice(0, lpStart) + nextBlock + src.slice(sliceEnd) };
            });
            if (rUtils.changed) appliedParts.push('Chuyển addLongPressEvent sang passive touch listener (utils.js)');
            if (rUtils.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_frontend_render_perf', rel: 'public/scripts/utils.js', needle: 'addLongPressEvent' });
            if (rUtils.status === 'failed') failedParts.push(rUtils.reason);
        }

        const incompFe = incompatibleFiles.filter((f) => f.checkId === 'patch_frontend_render_perf');
        if (failedParts.length > 0) {
            results.push({ id: 'patch_frontend_render_perf', status: 'failed', message: failedParts.join('; ') });
        } else if (appliedParts.length > 0) {
            results.push({ id: 'patch_frontend_render_perf', status: 'applied', message: `Đã tăng tốc Full-UI 60/120Hz Render, Windowing Regex, Lazy Sortable, Popper Guard & Safe Character Sync v7.0.0: ${appliedParts.join(' + ')}.` });
        } else if (incompFe.length > 0) {
            results.push({ id: 'patch_frontend_render_perf', status: 'incompatible', message: `Lệch cấu trúc ở ${incompFe.map((f) => f.rel).join(', ')} — cần đưa về bản gốc ST hoặc Cài lại sạch.` });
        } else {
            results.push({ id: 'patch_frontend_render_perf', status: 'skipped', message: 'Render Chat & Khởi động trình duyệt đã được tối ưu sẵn.' });
        }
    }
}

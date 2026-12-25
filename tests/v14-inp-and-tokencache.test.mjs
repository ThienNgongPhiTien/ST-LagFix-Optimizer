// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

import { isCoreHookApplied } from '../modules/core-patch-specs.mjs';
import { BackupSession } from '../modules/patch-primitives.mjs';
import { applyFrontendRenderPatch } from '../modules/patches/frontend-render-patch.mjs';
import { installRootScrollLockGuard } from '../extensions/ST-SpeedBoost/runtime-guards.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

function makeStyleTarget() {
    const props = new Map();
    const writes = [];
    return {
        props,
        writes,
        style: {
            setProperty(name, value) {
                writes.push({ name, value });
                if (value === '') props.delete(name);
                else props.set(name, value);
            },
            getPropertyValue(name) {
                return props.get(name) ?? '';
            },
        },
    };
}

function makeFakeClassList(initial = []) {
    const set = new Set(initial);
    return {
        contains: (c) => set.has(c),
        add: (...cs) => cs.forEach((c) => set.add(c)),
        remove: (...cs) => cs.forEach((c) => set.delete(c)),
        toggle: (c, force) => {
            if (force === undefined) {
                if (set.has(c)) { set.delete(c); return false; }
                set.add(c); return true;
            }
            if (force) set.add(c);
            else set.delete(c);
            return Boolean(force);
        },
    };
}

function buildScriptFixture(eol = '\n') {
    const lines = [
        'let chat = [];',
        'let this_edit_mes_id = undefined;',
        'let this_edit_mes_chname = "";',
        'let isChatLoading = false;',
        'let chatLoadCount = 0;',
        'let is_delete_mode = false;',
        'let extension_prompts = {};',
        'let itemizedPrompts = [];',
        'let animation_duration = 125;',
        'export async function clearChat({ clearData = false } = {}) {',
        '    if (clearData) {',
        '        chat.length = 0;',
        '        isChatLoading = true;',
        '        chatLoadCount++;',
        '    }',
        '    cancelDebouncedChatSave();',
        '    cancelDebouncedMetadataSave();',
        '    invalidateDeltaChatState();',
        '    closeMessageEditor();',
        '    extension_prompts = {};',
        '    if (is_delete_mode) {',
        "        $('#dialogue_del_mes_cancel').trigger('click');",
        '    }',
        '    chatElement.children().remove();',
        "    chatElement.removeClass('chat_opened');",
        '    await saveItemizedPrompts(getCurrentChatId());',
        '    itemizedPrompts.length = 0;',
        '}',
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
        'export async function messageEdit(editMessageId) {',
        '    const editMessage = chat[editMessageId];',
        '    if (!editMessage) {',
        '        return;',
        '    }',
        '    const messageElement = chatElement.find(`.mes[mesid="${editMessageId}"]`);',
        '    if (messageElement.length === 0) {',
        '        return;',
        '    }',
        '    this_edit_mes_id = editMessageId;',
        '    this_edit_mes_chname = editMessage.name || (editMessage.is_user ? name1 : name2);',
        '    refreshSwipeButtons();',
        '    const chatScrollPosition = chatElement.scrollTop();',
        "    const messageBlock = messageElement.find('.mes_block');",
        "    const messageText = messageBlock.find('.mes_text');",
        '',
        '    messageText.empty();',
        "    messageBlock.find('.mes_buttons').css('display', 'none');",
        "    messageBlock.find('.mes_edit_buttons').css('display', 'inline-flex');",
        '}',
        'async function messageEditCancel(messageId = this_edit_mes_id) {',
        '    let text = chat[messageId].mes;',
        '    let thisMesDiv;',
        "    if (this?.classList?.contains('mes_edit_cancel')) {",
        "        thisMesDiv = $(this).closest('.mes');",
        '    } else {',
        '        thisMesDiv = chatElement.children(\'.mes\').filter(`[mesid="${messageId}"]`);',
        '    }',
        '',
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
        '',
        "    const reasoningEditDone = thisMesBlock.find('.mes_reasoning_edit_cancel:visible');",
        '    if (reasoningEditDone.length > 0) {',
        "        reasoningEditDone.trigger('click');",
        '    }',
        '',
        '    await eventSource.emit(event_types.MESSAGE_UPDATED, messageId);',
        '    if (messageId == this_edit_mes_id) {',
        '        this_edit_mes_id = undefined;',
        '    }',
        '',
        '    showSwipeButtons();',
        '}',
        'async function messageEditDone(div) {',
        '    if (!(this_edit_mes_id >= 0)) {',
        '        return;',
        '    }',
        '    const updatedMessage = updateMessage(div);',
        '    if (!updatedMessage) {',
        '        await messageEditCancel(this_edit_mes_id);',
        '        return;',
        '    }',
        '    let { mesBlock, text, mes, bias } = updatedMessage;',
        '    await eventSource.emit(event_types.MESSAGE_EDITED, this_edit_mes_id);',
        '    text = chat[this_edit_mes_id]?.mes ?? text;',
        "    mesBlock.find('.mes_text').empty();",
        "    mesBlock.find('.mes_edit_buttons').css('display', 'none');",
        "    mesBlock.find('.mes_buttons').css('display', '');",
        "    mesBlock.find('.mes_text').append(messageFormatting(text, this_edit_mes_chname, mes.is_system, mes.is_user, this_edit_mes_id, {}, false));",
        '    await eventSource.emit(event_types.MESSAGE_UPDATED, this_edit_mes_id);',
        '    this_edit_mes_id = undefined;',
        '    await saveChatConditional();',
        '    showSwipeButtons();',
        '}',
        'async function swipe(mesId) {',
        '    let thisMesDivHeight = 120;',
        "    let thisMesText = [{ scrollHeight: 160 }];",
        '    async function animateSwipeTransition(mesId, { xStart = \'0px\', xEnd = \'0px\', duration = animation_duration, classes = \'\', freeze = false } = {}) {',
        '        if (duration <= 50) return;',
        '        const MAXIMUM_ANIMATED = 100;',
        "        const messages = chatElement.children('.mes');",
        "        const firstDisplayedMesId = Number(messages.first().attr('mesid'));",
        '        const swipedMessagesDiv = messages.filter((index, div) => {',
        '            const divMessageId = firstDisplayedMesId + index;',
        '            return (divMessageId < mesId + MAXIMUM_ANIMATED && divMessageId >= mesId);',
        '        });',
        '        if (swipedMessagesDiv.length > 0) {',
        "            let swipeClasses = '.mes_block, .mesAvatarWrapper';",
        '            swipeClasses += classes;',
        '            const swipedElementsDiv = swipedMessagesDiv.children(swipeClasses);',
        '            if (swipedElementsDiv.length > 0) {',
        "                document.documentElement.style.setProperty('--slide-mes-x-start', xStart);",
        "                document.documentElement.style.setProperty('--slide-mes-x-end', xEnd);",
        "                document.documentElement.style.setProperty('--slide-mes-x-duration', `${duration}ms`);",
        '',
        "                swipedElementsDiv.removeClass('slide');",
        '                void swipedElementsDiv[0].offsetWidth;',
        "                swipedElementsDiv.addClass('slide');",
        '',
        '                const endSlide = () => {',
        "                    swipedElementsDiv.removeClass('slide');",
        '',
        "                    document.documentElement.style.setProperty('--slide-mes-x-start', '');",
        "                    document.documentElement.style.setProperty('--slide-mes-x-end', '');",
        "                    document.documentElement.style.setProperty('--slide-mes-duration', '');",
        '                    return true;',
        '                };',
        '                const animations = swipedElementsDiv[0]?.getAnimations() ?? [];',
        "                const animation = animations.filter((a) => a instanceof globalThis.CSSAnimation && a.animationName == 'slide')[0];",
        '                try {',
        '                    await Promise.race([animation?.finished, createTimeout(duration * 2, `The ${duration}ms swipe animation has not ended after ${duration * 2}ms. It has been skipped.`)].filter(Boolean));',
        '                } catch (error) {',
        '                    console.warn(error);',
        '                }',
        '',
        '                return freeze ? endSlide : endSlide();',
        '            }',
        '        }',
        '        return false;',
        '    }',
        '    function expandNewMessage(thisMesDiv) {',
        "        const is_animation_scroll = (chatElement.scrollTop() >= (chatElement.prop('scrollHeight') - chatElement.outerHeight()) - 10);",
        '',
        '        let new_height = thisMesDivHeight - (thisMesTextHeight - thisMesText[0].scrollHeight);',
        '        if (new_height < 103) new_height = 103;',
        '',
        "        thisMesDiv.animate({ height: new_height + 'px' }, {",
        '            duration: 0,',
        '            queue: false,',
        '            progress: function (animation, progress, remainingMs) {',
        '                if (is_animation_scroll) chatElement.scrollTop(getMessageBottomHeight(thisMesDiv));',
        '            },',
        '            complete: function () {',
        "                thisMesDiv.css('height', 'auto');",
        '                if (is_animation_scroll) chatElement.scrollTop(getMessageBottomHeight(thisMesDiv));',
        '            },',
        '        });',
        '    }',
        '    return { animateSwipeTransition, expandNewMessage };',
        '}',
    ];
    return lines.join(eol) + eol;
}

function buildPromptManagerFixture(eol = '\n') {
    return [
        'export class PromptManager {',
        '    constructor() {',
        "        this.configuration = { prefix: '', sortableDelay: 0, promptOrder: { strategy: 'global' } };",
        '        this.activeCharacter = null;',
        '        this.error = null;',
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
        '    }',
        '    render(afterTryGenerate = true) {',
        "        if (main_api !== 'openai') return;",
        '',
        "        if ('character' === this.configuration.promptOrder.strategy && null === this.activeCharacter) return;",
        '        this.error = null;',
        '',
        '        waitUntilCondition(() => !is_send_press && !is_group_generating, 1024 * 1024, 100).then(async () => {',
        '            if (true === afterTryGenerate) {',
        "                this.profileStart('filling context');",
        '                this.tryGenerate().finally(async () => {',
        "                    this.profileEnd('filling context');",
        "                    this.profileStart('render');",
        '                    const scrollPosition = this.#getScrollPosition();',
        '                    await this.renderPromptManager();',
        '                    await this.renderPromptManagerListItems();',
        '                    this.makeDraggable();',
        '                    this.#setScrollPosition(scrollPosition);',
        "                    this.profileEnd('render');",
        '                });',
        '            } else {',
        "                this.profileStart('render');",
        '                const scrollPosition = this.#getScrollPosition();',
        '                await this.renderPromptManager();',
        '                await this.renderPromptManagerListItems();',
        '                this.makeDraggable();',
        '                this.#setScrollPosition(scrollPosition);',
        "                this.profileEnd('render');",
        '            }',
        '        }).catch(() => {',
        "            console.log('Timeout while waiting for send press to be false');",
        '        });',
        '    }',
        '    #getScrollPosition() { return 0; }',
        '    #setScrollPosition(_pos) {}',
        '    makeDraggable() {',
        '        $(`#${this.configuration.prefix}prompt_manager_list`).sortable({',
        '            delay: this.configuration.sortableDelay,',
        "            handle: isMobile() ? '.drag-handle' : null,",
        '            items: `.${this.configuration.prefix}prompt_manager_prompt_draggable`,',
        '            update: (event, ui) => {',
        '                const promptOrder = this.getPromptOrderForCharacter(this.activeCharacter);',
        "                const promptListElement = $(`#${this.configuration.prefix}prompt_manager_list`).sortable('toArray', { attribute: 'data-pm-identifier' });",
        '                const idToObjectMap = new Map(promptOrder.map(prompt => [prompt.identifier, prompt]));',
        '                const updatedPromptOrder = promptListElement.map(identifier => idToObjectMap.get(identifier));',
        '',
        '                this.removePromptOrderForCharacter(this.activeCharacter);',
        '                this.addPromptOrderForCharacter(this.activeCharacter, updatedPromptOrder);',
        '',
        '                this.log(`Prompt order updated for ${this.activeCharacter.name}.`);',
        '',
        '                this.saveServiceSettings();',
        '            },',
        '        });',
        '    }',
        '}',
    ].join(eol) + eol;
}

function buildRossFixture(eol = '\n') {
    return [
        '// [ST-LagFix v14.0.0] _stRossObserverV14',
        'const observer = new MutationObserver(() => {});',
        'export function wireSendTextarea(sendTextArea, cssAutofit, saveUserInputDebounced, autoFitSendTextAreaDebounced, autoFitSendTextArea) {',
        "    sendTextArea.addEventListener('input', () => {",
        '        saveUserInputDebounced();',
        '',
        '        if (cssAutofit) {',
        '            // Unset modifications made with a manual resize',
        "            sendTextArea.style.height = 'auto';",
        '            return;',
        '        }',
        '',
        "        const hasContent = sendTextArea.value !== '';",
        '        if (hasContent) autoFitSendTextAreaDebounced();',
        '        else autoFitSendTextArea();',
        '    });',
        '}',
    ].join(eol) + eol;
}

test('V14-3a: Swipe localizes CSS vars, fixes typo, skips jQuery.animate under st-smooth-gpu & memoizes HTML LRU', async () => {
    for (const eol of ['\n', '\r\n']) {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v14-swipe-'));
        try {
            const rel = 'public/script.js';
            const abs = path.join(tmp, rel);
            fs.mkdirSync(path.dirname(abs), { recursive: true });
            const orig = buildScriptFixture(eol);
            fs.writeFileSync(abs, orig, 'utf8');
            assert.equal(isCoreHookApplied('patch_frontend_render_perf', rel, orig), false);

            const backup = new BackupSession(tmp, 'default-user', ['patch_frontend_render_perf']);
            const results = [];
            const incompatibleFiles = [];
            await applyFrontendRenderPatch({
                stPath: tmp,
                selected: new Set(['patch_frontend_render_perf']),
                backup,
                results,
                incompatibleFiles,
            });
            await backup.commitJsBatch();

            const patched = fs.readFileSync(abs, 'utf8');
            assert.ok(patched.includes('_stSwipeLocalVarsV14'));
            assert.ok(patched.includes('_stSwipeHtmlLruV14'));
            assert.ok(!patched.includes("document.documentElement.style.setProperty('--slide-mes-x-start'"));
            assert.ok(!patched.includes("'--slide-mes-duration'"));
            assert.ok(patched.includes("setProperty('--slide-mes-x-duration', '')"));
            if (eol === '\r\n') assert.ok(patched.includes('\r\n'));

            // Execute patched functions in VM sandbox
            const docEl = makeStyleTarget();
            docEl.classList = makeFakeClassList(['st-smooth-gpu']);
            const elemA = makeStyleTarget();
            elemA.offsetWidth = 100;
            elemA.getAnimations = () => [];
            const elemB = makeStyleTarget();
            elemB.offsetWidth = 100;
            elemB.getAnimations = () => [];

            const swipedElementsDiv = Object.assign([elemA, elemB], {
                length: 2,
                removeClass() {},
                addClass() {},
            });
            const msgDiv = {
                length: 1,
                attr: () => '0',
                filter: () => msgDiv,
                first: () => msgDiv,
                children: () => swipedElementsDiv,
                remove() {},
            };

            let animateCalls = 0;
            let cssHeight = '';
            let scrollTopSet = null;
            const thisMesDiv = {
                animate: () => { animateCalls++; },
                css: (k, v) => { if (k === 'height') cssHeight = v; },
            };

            let fmtCalls = 0;
            const globalHost = {
                __ST_REGEX_EPOCH__: 0,
                __ST_MVU_VAR_EPOCH__: 0,
                CSSAnimation: class CSSAnimation {},
            };
            const ctx = vm.createContext({
                globalThis: globalHost,
                document: {
                    documentElement: docEl,
                    createDocumentFragment: () => ({ firstChild: null, appendChild() {}, querySelector: () => null }),
                },
                console,
                Promise,
                Number,
                String,
                Boolean,
                Array,
                Map,
                Math,
                RegExp,
                setTimeout,
                clearTimeout,
                createTimeout: () => Promise.resolve(),
                getCurrentChatId: () => 'chat-1',
                messageFormatting: (mes) => { fmtCalls++; return `<p>${mes}</p>`; },
                chatElement: {
                    children: () => msgDiv,
                    removeClass() {},
                    scrollTop: (v) => { if (v !== undefined) { scrollTopSet = v; return; } return 500; },
                    prop: () => 500,
                    outerHeight: () => 100,
                },
                thisMesTextHeight: 120,
                getMessageBottomHeight: () => 420,
                cancelDebouncedChatSave: () => {},
                cancelDebouncedMetadataSave: () => {},
                invalidateDeltaChatState: () => {},
                closeMessageEditor: () => {},
                saveItemizedPrompts: async () => {},
                $: () => ({ trigger() {} }),
                eventSource: { emit: async () => {} },
                event_types: { MESSAGE_UPDATED: 'MESSAGE_UPDATED', MESSAGE_EDITED: 'MESSAGE_EDITED' },
                refreshSwipeButtons: () => {},
                showSwipeButtons: () => {},
                appendMediaToMessage: () => {},
                addCopyToCodeBlocks: () => {},
                updateMessage: () => null,
                saveChatConditional: async () => {},
                name1: 'User',
                name2: 'Char',
            });

            const runnable = patched
                .replace(/^export\s+/gm, '')
                .replace('const _stSwipeHtmlLru', 'var _stSwipeHtmlLru');
            vm.runInContext(runnable, ctx);

            const helpers = await ctx.swipe(0);
            await helpers.animateSwipeTransition(0, { xStart: '-10px', xEnd: '0px', duration: 100 });
            assert.equal(docEl.writes.length, 0, '0 writes to document.documentElement.style');
            assert.ok(elemA.writes.some((w) => w.name === '--slide-mes-x-start' && w.value === '-10px'));
            assert.ok(elemB.writes.some((w) => w.name === '--slide-mes-x-end' && w.value === '0px'));
            assert.ok(elemA.writes.some((w) => w.name === '--slide-mes-x-duration' && w.value === '100ms'));
            assert.ok(elemA.writes.some((w) => w.name === '--slide-mes-x-duration' && w.value === ''));
            assert.equal(elemA.writes.some((w) => w.name === '--slide-mes-duration'), false);

            // expandNewMessage skips jQuery.animate under st-smooth-gpu
            helpers.expandNewMessage(thisMesDiv);
            assert.equal(animateCalls, 0);
            assert.equal(cssHeight, 'auto');
            assert.equal(scrollTopSet, 420);

            // Without st-smooth-gpu it runs animate normally
            docEl.classList.remove('st-smooth-gpu');
            helpers.expandNewMessage(thisMesDiv);
            assert.equal(animateCalls, 1);

            // LRU hit/invalidation/bypass tests
            const baseMsg = { mes: 'Hello swipe', name: 'Char', is_system: false, is_user: false, swipe_id: 0, swipes: ['Hello swipe'] };
            const html1 = ctx.getMessageTextHTML(baseMsg, { messageId: 0 });
            const html2 = ctx.getMessageTextHTML(baseMsg, { messageId: 0 });
            assert.equal(html1, '<p>Hello swipe</p>');
            assert.equal(html2, html1);
            assert.equal(fmtCalls, 1, '2nd swipe read must hit LRU');

            // Regex epoch bump invalidates LRU
            globalHost.__ST_REGEX_EPOCH__ = 1;
            ctx.getMessageTextHTML(baseMsg, { messageId: 0 });
            assert.equal(fmtCalls, 2, 'regex epoch bump must invalidate LRU');

            // MVU epoch bump invalidates LRU
            globalHost.__ST_MVU_VAR_EPOCH__ = 1;
            ctx.getMessageTextHTML(baseMsg, { messageId: 0 });
            assert.equal(fmtCalls, 3, 'MVU epoch bump must invalidate LRU');

            // <iframe> bypasses LRU
            const iframeMsg = { mes: '<iframe src="about:blank"></iframe>', name: 'Char', is_system: false, is_user: false, swipe_id: 0, swipes: ['<iframe src="about:blank"></iframe>'] };
            ctx.getMessageTextHTML(iframeMsg, { messageId: 1 });
            ctx.getMessageTextHTML(iframeMsg, { messageId: 1 });
            assert.equal(fmtCalls, 5, 'iframe messages must bypass LRU');

            // Dynamic macro bypasses LRU
            const macroMsg = { mes: 'Roll: {{roll:1d6}}', name: 'Char', is_system: false, is_user: false, swipe_id: 0, swipes: ['Roll: {{roll:1d6}}'] };
            ctx.getMessageTextHTML(macroMsg, { messageId: 2 });
            ctx.getMessageTextHTML(macroMsg, { messageId: 2 });
            assert.equal(fmtCalls, 7, 'dynamic macro messages must bypass LRU');

            // LRU bounded to maxEntries = 16
            for (let i = 0; i < 20; i++) {
                ctx.getMessageTextHTML({ mes: `M${i}`, name: 'Char', is_system: false, is_user: false, swipe_id: i, swipes: [`M${i}`] }, { messageId: 10 });
            }
            assert.ok(globalHost.__ST_SWIPE_HTML_LRU__.size <= 16, `LRU size ${globalHost.__ST_SWIPE_HTML_LRU__.size} must be <= 16`);

            // Context invalidation (persona, char name, depth, regex, MVU) and rendered <iframe> bypass
            globalHost.__ST_SWIPE_HTML_LRU__.clear();
            fmtCalls = 0;
            const regMsg = { mes: 'Ctx check', name: 'Char', is_system: false, is_user: false, swipe_id: 0, variables: [{ hp: 10 }] };
            vm.runInContext('chat.length = 0;', ctx);
            for (let i = 0; i < 6; i++) {
                vm.runInContext('chat.push({ mes: "m", is_system: false });', ctx);
            }
            ctx.extension_settings = { regex: [{ id: 'r1', findRegex: 'a', replaceString: 'b', disabled: false, promptOnly: false }] };
            ctx.chat_metadata = { variables: { day: 1 } };
            ctx.getMessageTextHTML(regMsg, { messageId: 5 });
            ctx.getMessageTextHTML(regMsg, { messageId: 5 });
            assert.equal(fmtCalls, 1, 'identical context hits LRU');

            // Persona change misses LRU
            ctx.name1 = 'OtherUser';
            ctx.getMessageTextHTML(regMsg, { messageId: 5 });
            assert.equal(fmtCalls, 2, 'persona (name1) change must miss LRU');

            // Character name (name2) change misses LRU
            ctx.name2 = 'OtherChar';
            ctx.getMessageTextHTML(regMsg, { messageId: 5 });
            assert.equal(fmtCalls, 3, 'character name (name2) change must miss LRU');

            // Non-system message appended after messageId changes depth and misses LRU
            vm.runInContext('chat.push({ mes: "later", is_system: false });', ctx);
            ctx.getMessageTextHTML(regMsg, { messageId: 5 });
            assert.equal(fmtCalls, 4, 'non-system depth change after messageId must miss LRU');

            // System message appended after messageId does not change non-system depth
            vm.runInContext('chat.push({ mes: "sys", is_system: true });', ctx);
            ctx.getMessageTextHTML(regMsg, { messageId: 5 });
            assert.equal(fmtCalls, 4, 'system message after messageId preserves non-system depth and hits LRU');

            // Enabled MD regex change misses LRU
            ctx.extension_settings.regex[0].replaceString = 'c';
            ctx.getMessageTextHTML(regMsg, { messageId: 5 });
            assert.equal(fmtCalls, 5, 'regex script change must miss LRU');

            // Regex trimStrings change misses LRU
            ctx.extension_settings.regex[0].trimStrings = ['foo'];
            ctx.getMessageTextHTML(regMsg, { messageId: 5 });
            assert.equal(fmtCalls, 6, 'regex trimStrings change must miss LRU');

            // message.variables change misses LRU
            regMsg.variables = [{ hp: 5 }];
            ctx.getMessageTextHTML(regMsg, { messageId: 5 });
            assert.equal(fmtCalls, 7, 'message.variables change must miss LRU');

            // chat_metadata.variables change misses LRU
            ctx.chat_metadata.variables = { day: 2 };
            ctx.getMessageTextHTML(regMsg, { messageId: 5 });
            assert.equal(fmtCalls, 8, 'chat_metadata.variables change must miss LRU');

            // Unserializable circular message.variables bypasses cache cleanly
            const circ = {};
            circ.self = circ;
            const circMsg = { mes: 'Circ check', name: 'Char', is_system: false, is_user: false, swipe_id: 0, variables: circ };
            ctx.getMessageTextHTML(circMsg, { messageId: 6 });
            ctx.getMessageTextHTML(circMsg, { messageId: 6 });
            assert.equal(fmtCalls, 10, 'unserializable variables must bypass LRU');

            // Rendered output containing <iframe> is never stored in LRU
            const origFmt = ctx.messageFormatting;
            ctx.messageFormatting = () => { fmtCalls++; return '<div class="wrap"><iframe src="about:blank"></iframe></div>'; };
            const renderedIframeMsg = { mes: 'Plain trigger text', name: 'Char', is_system: false, is_user: false, swipe_id: 0 };
            ctx.getMessageTextHTML(renderedIframeMsg, { messageId: 7 });
            ctx.getMessageTextHTML(renderedIframeMsg, { messageId: 7 });
            assert.equal(fmtCalls, 12, 'rendered <iframe> output must not be cached in LRU');
            ctx.messageFormatting = origFmt;

            // clearChat clears LRU independently
            assert.ok(globalHost.__ST_SWIPE_HTML_LRU__.size > 0);
            await ctx.clearChat({ clearData: false });
            assert.equal(globalHost.__ST_SWIPE_HTML_LRU__.size, 0, 'clearChat must clear swipe HTML LRU');
        } finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    }
});

test('V14-3a: messageEditCancel restores .mes_text DOM snapshot without messageFormatting & clears on save/chat switch', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v14-edit-'));
    try {
        const rel = 'public/script.js';
        const abs = path.join(tmp, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, buildScriptFixture('\n'), 'utf8');

        const backup = new BackupSession(tmp, 'default-user', ['patch_frontend_render_perf']);
        await applyFrontendRenderPatch({
            stPath: tmp,
            selected: new Set(['patch_frontend_render_perf']),
            backup,
            results: [],
            incompatibleFiles: [],
        });
        await backup.commitJsBatch();
        const patched = fs.readFileSync(abs, 'utf8');
        assert.ok(patched.includes('_stEditCancelSnapshotsV14'));

        // Build minimal DOM for .mes_text
        function makeNode(tag, text = '') {
            return {
                tag,
                text,
                children: [],
                get firstChild() { return this.children[0] ?? null; },
                appendChild(node) { this.children.push(node); return node; },
                querySelector: () => null,
            };
        }
        const origChild = makeNode('p', 'Original formatted DOM');
        const mesTextEl = {
            children: [origChild],
            get firstChild() { return this.children[0] ?? null; },
            appendChild(node) {
                if (node && node.isFragment) {
                    this.children.push(...node.children);
                    node.children.length = 0;
                } else {
                    this.children.push(node);
                }
            },
            querySelector: () => null,
        };
        const makeJq = (nodes = []) => {
            const arr = Object.assign([...nodes], {
                length: nodes.length,
                empty() { if (nodes[0]) nodes[0].children = []; return arr; },
                css() { return arr; },
                append(n) { if (nodes[0]) nodes[0].children.push(n); return arr; },
                find(sel) {
                    if (sel.startsWith('.mes[')) return makeJq([{}]);
                    if (sel === '.mes_text') return makeJq([mesTextEl]);
                    if (sel === '.mes_block') return makeJq([{}]);
                    if (sel === '.mes_edit_buttons' || sel === '.mes_buttons') return makeJq([{}]);
                    if (sel === '.mes_reasoning_edit_cancel:visible') return makeJq([]);
                    if (sel === 'pre code') return makeJq([]);
                    return makeJq([]);
                },
                children() { return makeJq([{}]); },
                filter() { return makeJq([{}]); },
                trigger() { return arr; },
                remove() { return arr; },
                removeClass() { return arr; },
                scrollTop() { return 0; },
            });
            return arr;
        };

        let fmtCalls = 0;
        let mediaCalls = 0;
        let copyCalls = 0;
        const emitted = [];
        const chatData = [{ mes: 'Original raw', name: 'Char', is_system: false, is_user: false, extra: {} }];
        const ctx = vm.createContext({
            globalThis: {},
            document: {
                documentElement: { classList: makeFakeClassList([]) },
                createDocumentFragment: () => ({
                    isFragment: true,
                    children: [],
                    appendChild(node) {
                        if (node === origChild && mesTextEl.children[0] === origChild) {
                            mesTextEl.children.shift();
                        }
                        this.children.push(node);
                    },
                    querySelector: () => null,
                }),
            },
            console,
            Number,
            String,
            Boolean,
            Array,
            Map,
            Math,
            RegExp,
            Promise,
            chatElement: makeJq([{}]),
            messageFormatting: (t) => { fmtCalls++; return `<p>${t}</p>`; },
            appendMediaToMessage: () => { mediaCalls++; },
            addCopyToCodeBlocks: () => { copyCalls++; },
            eventSource: { emit: async (ev, id) => { emitted.push({ ev, id }); } },
            event_types: { MESSAGE_UPDATED: 'MESSAGE_UPDATED', MESSAGE_EDITED: 'MESSAGE_EDITED' },
            refreshSwipeButtons: () => {},
            showSwipeButtons: () => {},
            updateMessage: () => ({ mesBlock: makeJq([{}]), text: 'Edited raw', mes: chatData[0], bias: '' }),
            saveChatConditional: async () => {},
            cancelDebouncedChatSave: () => {},
            cancelDebouncedMetadataSave: () => {},
            invalidateDeltaChatState: () => {},
            closeMessageEditor: () => {},
            saveItemizedPrompts: async () => {},
            getCurrentChatId: () => 'c1',
            $: () => makeJq([]),
            name1: 'User',
            name2: 'Char',
        });
        vm.runInContext(patched.replace(/^export\s+/gm, '') + '\nchat = __initChat;', Object.assign(ctx, { __initChat: chatData }));

        await ctx.messageEdit(0);
        assert.equal(mesTextEl.children.length, 0, 'editor cleared live .mes_text');
        await ctx.messageEditCancel(0);
        assert.equal(fmtCalls, 0, 'cancel must restore snapshot without calling messageFormatting');
        assert.equal(mediaCalls, 0, 'media not re-appended when message has no media');
        assert.equal(copyCalls, 0, 'copy buttons not re-run when no code blocks lack .code-copy');
        assert.equal(mesTextEl.children[0], origChild, 'original DOM node restored');
        assert.deepEqual(emitted, [{ ev: 'MESSAGE_UPDATED', id: 0 }]);

        // Clear on save
        mesTextEl.children = [origChild];
        await ctx.messageEdit(0);
        await ctx.messageEditDone(makeJq([{}]));
        await ctx.messageEditCancel(0);
        assert.equal(fmtCalls, 2, 'snapshot cleared on save so subsequent cancel re-runs messageFormatting');

        // Clear on chat switch
        mesTextEl.children = [origChild];
        await ctx.messageEdit(0);
        await ctx.clearChat({ clearData: false });
        await ctx.messageEditCancel(0);
        assert.equal(fmtCalls, 3, 'snapshot cleared on clearChat');

        // Double-open messageEdit preserves original snapshot (does not overwrite with empty/textarea)
        mesTextEl.children = [origChild];
        await ctx.messageEdit(0);
        const editorDummy = { tag: 'textarea', text: 'wip', children: [] };
        mesTextEl.children = [editorDummy];
        await ctx.messageEdit(0);
        await ctx.messageEditCancel(0);
        assert.equal(fmtCalls, 3, 'double-open edit preserves original snapshot without messageFormatting');
        assert.equal(mesTextEl.children[0], origChild, 'original DOM node restored after double-open');

        // .code-copy sibling inside <pre> skips redundant addCopyToCodeBlocks
        let inspectedCodeSel = 0;
        const makeCodeHost = (codeNodes) => {
            const arr = makeJq([{}]);
            const baseFind = arr.find;
            arr.find = (sel) => {
                if (sel === 'pre code') { inspectedCodeSel++; return makeJq(codeNodes); }
                return baseFind(sel);
            };
            arr.filter = () => arr;
            return arr;
        };
        const codeNodeWithSibling = {
            querySelector: () => null,
            parentElement: { querySelector: (sel) => (sel === '.code-copy' ? {} : null) },
        };
        const origChildren = ctx.chatElement.children;
        let sibCopyCalls = 0;
        const origAddCopy = ctx.addCopyToCodeBlocks;
        ctx.addCopyToCodeBlocks = () => { sibCopyCalls++; };
        ctx.chatElement.children = () => makeCodeHost([codeNodeWithSibling]);
        mesTextEl.children = [origChild];
        await ctx.messageEdit(0);
        await ctx.messageEditCancel(0);
        assert.equal(inspectedCodeSel, 1, 'pre code query ran on cancel');
        assert.equal(sibCopyCalls, 0, '.code-copy sibling on parent <pre> must skip addCopyToCodeBlocks');

        // Missing .code-copy on both <code> and <pre> triggers addCopyToCodeBlocks
        ctx.chatElement.children = () => makeCodeHost([{ querySelector: () => null, parentElement: { querySelector: () => null } }]);
        mesTextEl.children = [origChild];
        await ctx.messageEdit(0);
        await ctx.messageEditCancel(0);
        assert.equal(sibCopyCalls, 1, 'missing .code-copy triggers addCopyToCodeBlocks');
        ctx.chatElement.children = origChildren;
        ctx.addCopyToCodeBlocks = origAddCopy;

        // .mes_text containing <iframe> skips snapshot and falls back to messageFormatting
        const fmtBeforeIframe = fmtCalls;
        mesTextEl.children = [origChild];
        mesTextEl.querySelector = (sel) => (sel === 'iframe' ? { tag: 'iframe' } : null);
        await ctx.messageEdit(0);
        await ctx.messageEditCancel(0);
        assert.equal(fmtCalls, fmtBeforeIframe + 1, 'messages containing <iframe> must skip snapshot and re-run messageFormatting');
        mesTextEl.querySelector = () => null;

        // Mutated chat[messageId].mes during edit invalidates snapshot (raw mismatch)
        const fmtBeforeRawChange = fmtCalls;
        mesTextEl.children = [origChild];
        await ctx.messageEdit(0);
        chatData[0].mes = 'Mutated externally while editing';
        await ctx.messageEditCancel(0);
        assert.equal(fmtCalls, fmtBeforeRawChange + 1, 'changed raw chat[messageId].mes must invalidate snapshot and run messageFormatting');
        assert.equal(mesTextEl.children[0], '<p>Mutated externally while editing</p>');
        chatData[0].mes = 'Original raw';
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test('V14-3a: PromptManager.render() defers while #left-nav-panel has closedDrawer and flushes once on open', async () => {
    for (const eol of ['\n', '\r\n']) {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v14-pm-'));
        try {
            const rel = 'public/scripts/PromptManager.js';
            const abs = path.join(tmp, rel);
            fs.mkdirSync(path.dirname(abs), { recursive: true });
            const orig = buildPromptManagerFixture(eol);
            fs.writeFileSync(abs, orig, 'utf8');
            assert.equal(isCoreHookApplied('patch_frontend_render_perf', rel, orig), false);

            const backup = new BackupSession(tmp, 'default-user', ['patch_frontend_render_perf']);
            await applyFrontendRenderPatch({
                stPath: tmp,
                selected: new Set(['patch_frontend_render_perf']),
                backup,
                results: [],
                incompatibleFiles: [],
            });
            await backup.commitJsBatch();

            const patched = fs.readFileSync(abs, 'utf8');
            assert.ok(patched.includes('_stFastPromptToggleV51'));
            assert.ok(patched.includes('_stLazyDragV114'));
            assert.ok(patched.includes('_stPmVisibilityGateV14'));
            assert.equal(isCoreHookApplied('patch_frontend_render_perf', rel, patched), true);

            const drawerClassList = makeFakeClassList(['closedDrawer']);
            let obsCb = null;
            class FakeMutationObserver {
                constructor(cb) { obsCb = cb; }
                observe() {}
                disconnect() {}
            }
            const drawerEl = { classList: drawerClassList, dataset: {} };
            let tryGenCalls = 0;
            let renderPmCalls = 0;
            let renderItemsCalls = 0;
            let makeDragCalls = 0;

            const ctx = vm.createContext({
                main_api: 'openai',
                is_send_press: false,
                is_group_generating: false,
                waitUntilCondition: async () => true,
                document: {
                    getElementById: (id) => (id === 'left-nav-panel' ? drawerEl : null),
                    querySelector: () => null,
                },
                MutationObserver: FakeMutationObserver,
                console,
                Promise,
                Boolean,
                setTimeout,
                clearTimeout,
            });
            const PromptManagerCtor = vm.runInContext(patched.replace(/^export\s+/gm, '') + '\nPromptManager;', ctx);
            const pm = new PromptManagerCtor();
            pm.profileStart = () => {};
            pm.profileEnd = () => {};
            pm.tryGenerate = () => { tryGenCalls++; return Promise.resolve(); };
            pm.renderPromptManager = async () => { renderPmCalls++; };
            pm.renderPromptManagerListItems = async () => { renderItemsCalls++; };
            pm.makeDraggable = () => { makeDragCalls++; };

            pm.render(true);
            pm.render(false);
            pm.render(true);
            assert.equal(pm._stPmDirty, true);
            assert.equal(tryGenCalls, 0);
            assert.equal(renderPmCalls, 0);

            // Open drawer
            drawerClassList.remove('closedDrawer');
            assert.ok(obsCb, 'MutationObserver registered');
            obsCb();
            assert.equal(pm._stPmDirty, false);
            await new Promise((r) => setTimeout(r, 25));
            assert.equal(tryGenCalls, 1, 'tryGenerate runs asynchronously once after open');
            assert.equal(renderPmCalls, 2, 'renders immediately then runs render(false) after async tryGenerate');
            assert.equal(renderItemsCalls, 2, 'list items refreshed after async tryGenerate for per-prompt token counts');
            assert.equal(makeDragCalls, 2, 'makeDraggable re-applied after post-tryGenerate render(false)');
        } finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    }
});

test('V14-3a: PromptManager deferred tryGenerate waits for idle generation and skips on main_api switch or drawer re-close', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v14-pm-guards-'));
    try {
        const rel = 'public/scripts/PromptManager.js';
        const abs = path.join(tmp, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, buildPromptManagerFixture('\n'), 'utf8');

        const backup = new BackupSession(tmp, 'default-user', ['patch_frontend_render_perf']);
        await applyFrontendRenderPatch({
            stPath: tmp,
            selected: new Set(['patch_frontend_render_perf']),
            backup,
            results: [],
            incompatibleFiles: [],
        });
        await backup.commitJsBatch();
        const patched = fs.readFileSync(abs, 'utf8');

        const drawerClassList = makeFakeClassList(['closedDrawer']);
        let obsCb = null;
        class FakeMutationObserver {
            constructor(cb) { obsCb = cb; }
            observe() {}
            disconnect() {}
        }
        const drawerEl = { classList: drawerClassList, dataset: {} };
        let tryGenCalls = 0;
        let waitPredicates = [];
        let releaseWait = null;

        const ctx = vm.createContext({
            main_api: 'openai',
            is_send_press: true,
            is_group_generating: false,
            waitUntilCondition: (pred) => {
                waitPredicates.push(Boolean(pred()));
                return new Promise((res) => { releaseWait = res; });
            },
            document: {
                getElementById: (id) => (id === 'left-nav-panel' ? drawerEl : null),
                querySelector: () => null,
            },
            MutationObserver: FakeMutationObserver,
            console,
            Promise,
            Boolean,
            setTimeout,
            clearTimeout,
        });
        const PromptManagerCtor = vm.runInContext(patched.replace(/^export\s+/gm, '') + '\nPromptManager;', ctx);
        const pm = new PromptManagerCtor();
        pm.profileStart = () => {};
        pm.profileEnd = () => {};
        pm.tryGenerate = () => { tryGenCalls++; return Promise.resolve(); };
        pm.renderPromptManager = async () => {};
        pm.renderPromptManagerListItems = async () => {};
        pm.makeDraggable = () => {};

        // 1. Re-closing before deferred callback runs restores dirty flags and skips tryGenerate
        pm.render(true);
        drawerClassList.remove('closedDrawer');
        obsCb();
        drawerClassList.add('closedDrawer');
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(tryGenCalls, 0, 'must skip tryGenerate when drawer re-closes');
        assert.equal(pm._stPmDirty, true, 'must restore _stPmDirty on re-close');
        assert.equal(pm._stPmPendingTryGen, true, 'must restore _stPmPendingTryGen on re-close');

        // 2. Switching main_api before wait resolves skips tryGenerate
        drawerClassList.remove('closedDrawer');
        obsCb();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(tryGenCalls, 0, 'waits on waitUntilCondition while is_send_press is true');
        assert.equal(waitPredicates[0], false, 'waitUntilCondition checks !is_send_press && !is_group_generating');
        ctx.main_api = 'kobold';
        releaseWait();
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(tryGenCalls, 0, 'must skip tryGenerate after main_api changes away from openai');
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test('V14-3a: #send_textarea height guard runs once, idle clip-path suppressed, and PageDown root-scroll lock works', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v14-ross-ta-'));
    try {
        const rel = 'public/scripts/RossAscends-mods.js';
        const abs = path.join(tmp, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        const orig = buildRossFixture('\n');
        fs.writeFileSync(abs, orig, 'utf8');
        assert.equal(isCoreHookApplied('patch_frontend_render_perf', rel, orig), false, 'v14-2 file must be flagged for v14-3a upgrade');

        const backup = new BackupSession(tmp, 'default-user', ['patch_frontend_render_perf']);
        await applyFrontendRenderPatch({
            stPath: tmp,
            selected: new Set(['patch_frontend_render_perf']),
            backup,
            results: [],
            incompatibleFiles: [],
        });
        await backup.commitJsBatch();

        const patched = fs.readFileSync(abs, 'utf8');
        assert.ok(patched.includes('_stSendTextareaGuardV14'));
        assert.equal(isCoreHookApplied('patch_frontend_render_perf', rel, patched), true);

        let heightWrites = 0;
        let heightVal = '';
        let inputHandler = null;
        const sendTextArea = {
            value: '',
            style: {
                get height() { return heightVal; },
                set height(v) { heightWrites++; heightVal = v; },
            },
            addEventListener: (ev, fn) => { if (ev === 'input') inputHandler = fn; },
        };
        const ctx = vm.createContext({ MutationObserver: class { observe() {} } });
        vm.runInContext(patched.replace(/^export\s+/gm, ''), ctx);
        ctx.wireSendTextarea(sendTextArea, true, () => {}, () => {}, () => {});

        inputHandler();
        assert.equal(heightVal, 'auto');
        assert.equal(heightWrites, 1, 'first input sets height = auto');
        inputHandler();
        inputHandler();
        assert.equal(heightWrites, 1, 'subsequent inputs skip redundant height write');
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }

    // CSS assertions
    const css = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    assert.match(css, /#send_textarea\[style\*="--prog:0%"\]/);
    assert.match(css, /#send_textarea[\s\S]*clip-path:\s*none\s*!important/);
    assert.match(css, /transition:\s*clip-path\s+0s\s*!important/);
    assert.equal(/html[^\s,{]*:has\(/i.test(css), false, 'style.css must not attach :has() directly to html');
    assert.match(css, /html\.st-root-scroll-clip:not\(\.st-v9-compat\)[\s\S]*>\s*body:not\(\.scrollY\)[\s\S]*overflow:\s*clip/);

    // Root scroll lock JS guard assertions
    const listeners = new Map();
    const docEl = { scrollTop: 0, classList: makeFakeClassList([]) };
    const body = { scrollTop: 0, classList: makeFakeClassList([]) };
    /** @type {Array<() => void>} */
    const bodyObsCallbacks = [];
    let bodyObsDisconnected = false;
    class FakeMO {
        constructor(cb) { this._cb = cb; }
        observe(_t, opts) {
            assert.equal(opts.subtree, undefined, 'body observer must be single-node (no subtree: true)');
            bodyObsCallbacks.push(this._cb);
        }
        disconnect() { bodyObsDisconnected = true; }
    }
    const fakeWin = {
        MutationObserver: FakeMO,
        addEventListener(ev, fn, opts) { listeners.set(ev, { fn, opts }); },
        removeEventListener(ev) { listeners.delete(ev); },
    };
    const fakeDoc = { documentElement: docEl, body };
    const prefs = { v9CompatMode: false };
    const guard = installRootScrollLockGuard(prefs, { targetWindow: /** @type {any} */ (fakeWin), targetDocument: /** @type {any} */ (fakeDoc) });
    assert.equal(guard.installed, true);
    assert.equal(listeners.get('scroll')?.opts?.passive, true);
    assert.equal(docEl.classList.contains('st-root-scroll-clip'), true);

    docEl.scrollTop = 240;
    body.scrollTop = 120;
    listeners.get('scroll').fn();
    assert.equal(docEl.scrollTop, 0);
    assert.equal(body.scrollTop, 0);

    // Respects body.scrollY & removes st-root-scroll-clip on body class change
    body.classList.add('scrollY');
    bodyObsCallbacks.forEach((cb) => cb());
    assert.equal(docEl.classList.contains('st-root-scroll-clip'), false);
    docEl.scrollTop = 100;
    listeners.get('scroll').fn();
    assert.equal(docEl.scrollTop, 100);
    body.classList.remove('scrollY');
    bodyObsCallbacks.forEach((cb) => cb());
    assert.equal(docEl.classList.contains('st-root-scroll-clip'), true);

    // Respects v9CompatMode
    prefs.v9CompatMode = true;
    guard.sync();
    assert.equal(docEl.classList.contains('st-root-scroll-clip'), false);
    docEl.scrollTop = 80;
    listeners.get('scroll').fn();
    assert.equal(docEl.scrollTop, 80);

    guard.destroy();
    assert.equal(listeners.has('scroll'), false);
    assert.equal(bodyObsDisconnected, true);
    assert.equal(docEl.classList.contains('st-root-scroll-clip'), false);

    // Line-count invariants
    const indexLines = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    const patcherLines = fs.readFileSync(path.join(ROOT_DIR, 'modules/patcher.mjs'), 'utf8').split(/\r?\n/).length;
    assert.ok(indexLines <= 650, `index.js lines ${indexLines} exceeded limit`);
    assert.ok(patcherLines <= 600, `patcher.mjs lines ${patcherLines} exceeded limit`);
});

function createMockLocalForage(initialEntries = {}) {
    /** @type {Map<string, any>} */
    const map = new Map();
    for (const [k, v] of Object.entries(initialEntries)) {
        map.set(k, structuredClone(v));
    }
    /** @type {Array<{ op: string, key: string }>} */
    const ops = [];
    /** @type {((key: string, value: any) => void) | null} */
    let failOnSetKey = null;

    return {
        map,
        ops,
        setFailOnSet(fn) {
            failOnSetKey = fn;
        },
        async getItem(key) {
            ops.push({ op: 'getItem', key });
            return map.has(key) ? structuredClone(map.get(key)) : null;
        },
        async setItem(key, value) {
            ops.push({ op: 'setItem', key });
            if (typeof failOnSetKey === 'function') failOnSetKey(key, value);
            map.set(key, structuredClone(value));
            return value;
        },
        async removeItem(key) {
            ops.push({ op: 'removeItem', key });
            map.delete(key);
        },
        async keys() {
            ops.push({ op: 'keys', key: '*' });
            return [...map.keys()];
        },
    };
}

function buildTokenizersFixture({ variant = 'vanilla', eol = '\n' } = {}) {
    const isV13 = variant === 'v13';
    const lines = [
        "import { localforage } from '../lib.js';",
        isV13
            ? "import { characters, event_types, eventSource, getRequestHeaders, main_api, nai_settings, online_status, this_chid } from '../script.js';"
            : "import { characters, event_types, eventSource, main_api, nai_settings, online_status, this_chid } from '../script.js';",
        ...(isV13
            ? ["import { batchCountOpenAIMessages, coalescedCountText, extractTokenizerKeyFromUrl, getCachedOpenAIMsg, installTokenPrewarmer } from './st-v8-token-client.js';"]
            : []),
        'const objectStore = localforage.createInstance({ name: "SillyTavern_ChatCompletions" });',
        'let tokenCache = {};',
        'async function loadTokenCache() {',
        '    try {',
        "        console.debug('Chat Completions: loading token cache');",
        "        tokenCache = await objectStore.getItem('tokenCache') || {};",
        '    } catch (e) {',
        "        console.log('Chat Completions: unable to load token cache, using default value', e);",
        '        tokenCache = {};',
        '    }',
        '}',
        ...(isV13
            ? [
                '// [ST-LagFix v11.9.0] _stDebounceTokCacheV119',
                'let _stTokSaveTimer = null;',
                'let _stTokSaveDirty = false;',
                'async function _stFlushTokenCacheNow() {',
                '    if (_stTokSaveTimer) { clearTimeout(_stTokSaveTimer); _stTokSaveTimer = null; }',
                '    if (!_stTokSaveDirty) return;',
                '    _stTokSaveDirty = false;',
                '    try {',
                "        console.debug('Chat Completions: saving token cache');",
                "        await objectStore.setItem('tokenCache', tokenCache);",
                '    } catch (e) {',
                "        console.log('Chat Completions: unable to save token cache', e);",
                '    }',
                '}',
                "if (typeof window !== 'undefined' && !window.__ST_TOK_FLUSH_BOUND__) {",
                '    window.__ST_TOK_FLUSH_BOUND__ = true;',
                "    window.addEventListener('pagehide', () => { void _stFlushTokenCacheNow(); });",
                "    window.addEventListener('beforeunload', () => { void _stFlushTokenCacheNow(); });",
                '}',
                'export async function saveTokenCache() {',
                '    _stTokSaveDirty = true;',
                '    if (_stTokSaveTimer) return;',
                '    _stTokSaveTimer = setTimeout(() => {',
                '        _stTokSaveTimer = null;',
                '        void _stFlushTokenCacheNow();',
                '    }, 1500);',
                '}',
            ]
            : [
                'export async function saveTokenCache() {',
                '    try {',
                "        console.debug('Chat Completions: saving token cache');",
                "        await objectStore.setItem('tokenCache', tokenCache);",
                '    } catch (e) {',
                "        console.log('Chat Completions: unable to save token cache', e);",
                '    }',
                '}',
            ]),
        'async function resetTokenCache() {',
        '    try {',
        "        console.debug('Chat Completions: resetting token cache');",
        '        Object.keys(tokenCache).forEach(key => delete tokenCache[key]);',
        "        await objectStore.removeItem('tokenCache');",
        '        toastr.success("Token cache cleared.");',
        '    } catch (e) {',
        "        console.log('Chat Completions: unable to reset token cache', e);",
        '    }',
        '}',
        'export async function getTokenCountAsync(str, padding = 0) {',
        '    const cacheObject = getTokenCacheObject();',
        '    const cacheKey = `k-${str}`;',
        "    if (typeof cacheObject[cacheKey] === 'number') {",
        '        return cacheObject[cacheKey];',
        '    }',
        '',
        '    const result = (await callTokenizerAsync(tokenizerType, str)) + padding;',
        '    cacheObject[cacheKey] = result;',
        '    return result;',
        '}',
        'export function countTokensOpenAI(messages) {',
        '    const cacheObject = getTokenCacheObject();',
        '    for (const message of messages) {',
        '        const hash = getStringHash(JSON.stringify(message));',
        '        const cacheKey = `${model}-${hash}`;',
        '        const cachedCount = cacheObject[cacheKey];',
        '',
        "        if (typeof cachedCount === 'number') {",
        '            return cachedCount;',
        '        }',
        '    }',
        '    return 0;',
        '}',
        'export async function countTokensOpenAIAsync(messages, full = false) {',
        '    const tokenizerEndpoint = `/api/tokenizers/openai/count?model=${getTokenizerModel()}`;',
        '    const cacheObject = getTokenCacheObject();',
        '',
        '    if (!Array.isArray(messages)) {',
        '        messages = [messages];',
        '    }',
        ...(isV13 ? ['    return await batchCountOpenAIMessages({ messages, model: getTokenizerModel(), full, cacheObject, fallbackSingleFn: async () => 0 });'] : ['    return 0;']),
        '}',
        'function getTokenCacheObject() {',
        "    let chatId = 'undefined';",
        '',
        '    try {',
        '        if (selected_group) {',
        '            chatId = groups.find(x => x.id == selected_group)?.chat_id;',
        '        } else if (this_chid !== undefined) {',
        '            chatId = characters[this_chid].chat;',
        '        }',
        '    } catch {',
        "        console.log('No character / group selected. Using default cache item');",
        '    }',
        '',
        "    if (typeof tokenCache[chatId] !== 'object') {",
        '        tokenCache[chatId] = {};',
        '    }',
        '',
        '    return tokenCache[String(chatId)];',
        '}',
        'export async function initTokenizers() {',
        '    await loadTokenCache();',
        ...(isV13 ? ["    installTokenPrewarmer({});"] : []),
        "    registerDebugFunction('resetTokenCache', 'Reset token cache', 'Purge', resetTokenCache);",
        '}',
    ];
    return lines.join(eol) + eol;
}

test('V14-3b: createShardedTokenCacheController writes ONLY dirty chat shard + index and works without OPFS/SecureContext', async () => {
    const mod = await import('../templates/st-v8-token-client.js');
    assert.equal(typeof mod.createShardedTokenCacheController, 'function');

    const store = createMockLocalForage({
        'tc:chat-a': { 'gpt4-1': 11 },
        'tc:chat-b': { 'gpt4-2': 22 },
        'tc:__chats__': ['chat-a', 'chat-b'],
    });
    const ctrl = mod.createShardedTokenCacheController({
        store,
        legacyKey: 'tokenCache',
        indexKey: 'tc:__chats__',
    });

    const chatA = await ctrl.loadActiveChat('chat-a');
    assert.deepEqual(chatA, { 'gpt4-1': 11 });
    chatA['gpt4-3'] = 33;
    ctrl.markDirty('chat-a');

    store.ops.length = 0;
    const flushRes = await ctrl.flushDirty();
    assert.deepEqual(flushRes.flushed, ['chat-a']);

    const setKeys = new Set(store.ops.filter((o) => o.op === 'setItem').map((o) => o.key));
    assert.ok(setKeys.has('tc:chat-a'), 'must write dirty chat-a shard');
    assert.ok(!setKeys.has('tc:chat-b'), 'must NEVER rewrite untouched chat-b');
    assert.ok(!setKeys.has('tokenCache'), 'must NEVER write legacy monolithic tokenCache');
    assert.deepEqual(store.map.get('tc:chat-a'), { 'gpt4-1': 11, 'gpt4-3': 33 });
    assert.deepEqual(store.map.get('tc:chat-b'), { 'gpt4-2': 22 });

    // Adding a brand-new chat writes ONLY tc:chat-c and tc:__chats__
    const chatC = await ctrl.loadActiveChat('chat-c');
    chatC['gpt4-9'] = 99;
    ctrl.markDirty('chat-c');
    store.ops.length = 0;
    await ctrl.flushDirty();
    const newSetKeys = store.ops.filter((o) => o.op === 'setItem').map((o) => o.key);
    assert.deepEqual(newSetKeys.toSorted(), ['tc:__chats__', 'tc:chat-c']);
    assert.deepEqual(ctrl.getIndex().toSorted(), ['chat-a', 'chat-b', 'chat-c']);
    assert.deepEqual(store.map.get('tc:__chats__').toSorted(), ['chat-a', 'chat-b', 'chat-c']);
});

test('V14-3b: lazy 1-way legacy migration preserves 100% entries and retains legacy key when a shard write fails', async () => {
    const mod = await import('../templates/st-v8-token-client.js');
    const legacyData = {
        'chat-a': { 'oai-1': 10, 'oai-2': 25 },
        'chat-b': { 'oai-3': 35 },
        'chat-c': { 'oai-4': 45, 'oai-5': 55 },
    };
    const store = createMockLocalForage({ tokenCache: legacyData });
    const ctrl = mod.createShardedTokenCacheController({
        store,
        legacyKey: 'tokenCache',
        indexKey: 'tc:__chats__',
    });

    // Simulate mid-migration failure on chat-b
    store.setFailOnSet((key) => {
        if (key === 'tc:chat-b') throw new Error('Simulated QuotaExceededError');
    });
    await assert.rejects(() => ctrl.migrateLegacyOnce(), /Simulated QuotaExceededError/);
    assert.deepEqual(store.map.get('tokenCache'), legacyData, 'legacy key MUST remain intact when shard write fails');
    assert.equal(store.ops.some((o) => o.op === 'removeItem' && o.key === 'tokenCache'), false);

    // Clear failure and retry migration -> succeeds and clears legacy key
    store.setFailOnSet(null);
    const migRes = await ctrl.migrateLegacyOnce();
    assert.equal(migRes.migrated, true);
    assert.equal(migRes.shardCount, 3);
    assert.equal(store.map.has('tokenCache'), false, 'legacy key removed ONLY after all shards + index succeed');
    assert.deepEqual(store.map.get('tc:chat-a'), legacyData['chat-a']);
    assert.deepEqual(store.map.get('tc:chat-b'), legacyData['chat-b']);
    assert.deepEqual(store.map.get('tc:chat-c'), legacyData['chat-c']);
    assert.deepEqual(ctrl.getIndex().toSorted(), ['chat-a', 'chat-b', 'chat-c']);

    // Second call is idempotent no-op
    const secondRes = await ctrl.migrateLegacyOnce();
    assert.equal(secondRes.migrated, false);

    // Loading chat-a reads ONLY tc:chat-a
    store.ops.length = 0;
    const loadedA = await ctrl.loadActiveChat('chat-a');
    assert.deepEqual(loadedA, legacyData['chat-a']);
    const getKeys = store.ops.filter((o) => o.op === 'getItem').map((o) => o.key);
    assert.deepEqual(getKeys, ['tc:chat-a']);
});

test('V14-3b: resetAll() wipes every tc:* shard (including orphans), tc:__chats__, and legacy tokenCache', async () => {
    const mod = await import('../templates/st-v8-token-client.js');
    const cache = {};
    const store = createMockLocalForage({
        'tc:chat-a': { k1: 1 },
        'tc:chat-b': { k2: 2 },
        'tc:chat-orphan': { k3: 3 },
        'tc:__chats__': ['chat-a', 'chat-b'],
        tokenCache: { 'chat-legacy': { k0: 9 } },
        unrelatedKey: { keep: true },
    });
    const ctrl = mod.createShardedTokenCacheController({
        store,
        legacyKey: 'tokenCache',
        indexKey: 'tc:__chats__',
        cache,
    });

    const a = await ctrl.loadActiveChat('chat-a');
    assert.equal(a.k1, 1);

    await ctrl.resetAll();
    assert.equal(store.map.has('tc:chat-a'), false);
    assert.equal(store.map.has('tc:chat-b'), false);
    assert.equal(store.map.has('tc:chat-orphan'), false);
    assert.equal(store.map.has('tc:__chats__'), false);
    assert.equal(store.map.has('tokenCache'), false);
    assert.deepEqual(store.map.get('unrelatedKey'), { keep: true }, 'unrelated keys in store stay untouched');
    assert.deepEqual(Object.keys(cache), []);
    assert.deepEqual(ctrl.getIndex(), []);
});

test('V14-3b: wave-http-boot-patch upgrades vanilla & v13.1.1 tokenizers.js (LF/CRLF), keeps pagehide/beforeunload & backwards-compatible getTokenCacheObject', async () => {
    const { applyWave8Patches } = await import('../modules/patches/wave-http-boot-patch.mjs');
    const { createShardedTokenCacheController } = await import('../templates/st-v8-token-client.js');

    for (const variant of ['vanilla', 'v13']) {
        for (const eol of ['\n', '\r\n']) {
            const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `st-v14-tok-${variant}-`));
            try {
                const rel = 'public/scripts/tokenizers.js';
                const abs = path.join(tmp, rel);
                fs.mkdirSync(path.dirname(abs), { recursive: true });
                const orig = buildTokenizersFixture({ variant, eol });
                fs.writeFileSync(abs, orig, 'utf8');

                assert.equal(
                    isCoreHookApplied('patch_v8_wave1_pipeline', rel, orig),
                    false,
                    `${variant} (${eol === '\r\n' ? 'CRLF' : 'LF'}) must need V14 sharded upgrade`,
                );

                const backup = new BackupSession(tmp, 'default-user', ['patch_v8_wave1_pipeline']);
                const results = [];
                await applyWave8Patches({
                    stPath: tmp,
                    selected: new Set(['patch_v8_wave1_pipeline']),
                    backup,
                    results,
                    recordHookOutcome: () => {},
                });
                await backup.commitJsBatch();

                const patched = fs.readFileSync(abs, 'utf8');
                assert.ok(patched.includes('_stShardedTokCacheV14'), 'must stamp _stShardedTokCacheV14');
                assert.ok(patched.includes('_stDebounceTokCacheV119'), 'must preserve _stDebounceTokCacheV119');
                assert.ok(patched.includes('createShardedTokenCacheController'), 'must import & use sharded controller');
                assert.ok(patched.includes("'pagehide'") && patched.includes("'beforeunload'"), 'must keep pagehide/beforeunload flush');
                assert.equal(isCoreHookApplied('patch_v8_wave1_pipeline', rel, patched), true);
                if (eol === '\r\n') assert.ok(patched.includes('\r\n'), 'must preserve CRLF');

                // Idempotency check
                const backup2 = new BackupSession(tmp, 'default-user', ['patch_v8_wave1_pipeline']);
                await applyWave8Patches({
                    stPath: tmp,
                    selected: new Set(['patch_v8_wave1_pipeline']),
                    backup: backup2,
                    results: [],
                    recordHookOutcome: () => {},
                });
                await backup2.commitJsBatch();
                assert.equal(fs.readFileSync(abs, 'utf8'), patched, 'second patch run must be idempotent');

                // Runtime VM verification of patched loadTokenCache / getTokenCacheObject / saveTokenCache / pagehide / resetTokenCache
                const store = createMockLocalForage({
                    tokenCache: {
                        'chat-alpha': { 'm-1': 100 },
                        'chat-beta': { 'm-2': 200 },
                    },
                });
                const winListeners = new Map();
                const evListeners = new Map();
                const fakeWindow = {
                    addEventListener(ev, fn) { winListeners.set(ev, fn); },
                };
                const toastrCalls = [];
                const stripped = patched
                    .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];\r?\n?/gm, '')
                    .replace(/^export\s+/gm, '');

                const ctx = vm.createContext({
                    localforage: { createInstance: () => store },
                    createShardedTokenCacheController,
                    batchCountOpenAIMessages: async () => 0,
                    coalescedCountText: async () => 0,
                    extractTokenizerKeyFromUrl: () => null,
                    getCachedOpenAIMsg: () => undefined,
                    installTokenPrewarmer: () => {},
                    characters: [{ chat: 'chat-alpha' }, { chat: 'chat-beta' }],
                    this_chid: 0,
                    selected_group: null,
                    groups: [],
                    event_types: { CHAT_CHANGED: 'chat_changed' },
                    eventSource: { on: (ev, fn) => { evListeners.set(ev, fn); } },
                    getRequestHeaders: () => ({}),
                    main_api: 'openai',
                    nai_settings: {},
                    online_status: '',
                    power_user: { tokenizer: 0 },
                    tokenizers: { BEST_MATCH: 99 },
                    TOKENIZER_URLS: {},
                    getTokenizerBestMatch: () => 0,
                    getTokenizerModel: () => 'gpt-4',
                    getStringHash: (s) => s.length,
                    callTokenizerAsync: async () => 10,
                    registerDebugFunction: () => {},
                    toastr: { success: (m) => toastrCalls.push(m) },
                    t: (s) => String(s),
                    window: fakeWindow,
                    console: { debug: () => {}, log: () => {}, warn: () => {} },
                    setTimeout,
                    clearTimeout,
                    Promise,
                });

                vm.runInContext(stripped, ctx);

                // 1. loadTokenCache migrates legacy and loads active chat-alpha
                await ctx.loadTokenCache();
                assert.equal(store.map.has('tokenCache'), false, 'legacy tokenCache migrated and cleared');
                assert.equal(ctx.getTokenCacheObject()['m-1'], 100);

                // 2. Read-only getTokenCacheObject() on chat-beta must NOT dirty chat-beta when saving chat-alpha
                ctx.getTokenCacheObject()['m-new'] = 77;
                await ctx.saveTokenCache();
                ctx.this_chid = 1;
                assert.equal(typeof ctx.getTokenCacheObject(), 'object');
                ctx.this_chid = 0;
                store.ops.length = 0;
                assert.equal(typeof winListeners.get('pagehide'), 'function');
                assert.equal(typeof winListeners.get('beforeunload'), 'function');
                winListeners.get('pagehide')();
                await new Promise((r) => setTimeout(r, 20));
                const writtenOnFlush = store.ops.filter((o) => o.op === 'setItem').map((o) => o.key);
                assert.deepEqual(writtenOnFlush, ['tc:chat-alpha'], 'read-only chat-beta lookup must not rewrite tc:chat-beta');
                assert.deepEqual(store.map.get('tc:chat-alpha'), { 'm-1': 100, 'm-new': 77 });
                assert.deepEqual(store.map.get('tc:chat-beta'), { 'm-2': 200 });

                // 2b. Saving chat-alpha then switching and saving chat-beta flushes BOTH dirty chats
                ctx.getTokenCacheObject()['m-a2'] = 88;
                await ctx.saveTokenCache();
                ctx.this_chid = 1;
                ctx.getTokenCacheObject()['m-b2'] = 99;
                await ctx.saveTokenCache();
                store.ops.length = 0;
                winListeners.get('pagehide')();
                await new Promise((r) => setTimeout(r, 25));
                const bothWritten = store.ops.filter((o) => o.op === 'setItem').map((o) => o.key);
                assert.deepEqual(bothWritten.toSorted(), ['tc:chat-alpha', 'tc:chat-beta']);
                assert.deepEqual(store.map.get('tc:chat-beta'), { 'm-2': 200, 'm-b2': 99 });

                // 2c. Reserved prototype keys (__proto__, constructor, prototype) normalize safely without prototype pollution
                ctx.characters.push({ chat: '__proto__' }, { chat: 'constructor' }, { chat: 'prototype' });
                for (let idx = 2; idx <= 4; idx++) {
                    ctx.this_chid = idx;
                    const obj = ctx.getTokenCacheObject();
                    assert.notEqual(obj, Object.prototype);
                    assert.equal(typeof obj, 'object');
                    obj[`safe-${idx}`] = idx;
                }
                assert.equal(/** @type {any} */ ({})['safe-2'], undefined, 'Object.prototype must not be polluted');
                ctx.this_chid = 0;

                // 3. resetTokenCache clears timer & removes every shard + index + legacy
                await ctx.saveTokenCache();
                await ctx.resetTokenCache();
                assert.equal(store.map.has('tc:chat-alpha'), false);
                assert.equal(store.map.has('tc:chat-beta'), false);
                assert.equal(store.map.has('tc:__chats__'), false);
                assert.equal(toastrCalls.length, 1);
            } finally {
                fs.rmSync(tmp, { recursive: true, force: true });
            }
        }
    }
});

test('V14 Wave 2 integration: PATCH_REGISTRY & FE_RENDER_SPECS track RossAscends-mods.js and detect v13.1.1 script.js V14 upgrade', async () => {
    const { PATCH_REGISTRY } = await import('../modules/patch-registry.mjs');
    const { CORE_PATCH_UNITS } = await import('../modules/patch-units.mjs');

    const feReg = PATCH_REGISTRY.find((p) => p.id === 'patch_frontend_render_perf');
    assert.ok(feReg, 'patch_frontend_render_perf must exist in PATCH_REGISTRY');
    assert.ok(
        feReg.targets.includes('public/scripts/RossAscends-mods.js'),
        'patch_frontend_render_perf.targets must include public/scripts/RossAscends-mods.js',
    );

    const feUnit = CORE_PATCH_UNITS.find((u) => u.id === 'patch_frontend_render_perf');
    assert.ok(feUnit, 'patch_frontend_render_perf must exist in CORE_PATCH_UNITS');

    // v13.1.1-patched public/script.js (all v13.1.1 markers present, vanilla swipe/edit functions without V14-3a)
    const v1311Script = [
        'const _stMid = Number(messageId);',
        '_stChatScrollRafHandler _stBaseStreamInterval _stSvgTextCache',
        '_stInstantDrawerSwitch _stInstantExtraBtns _stChatFrag',
        '_stPopperNoScroll _stRawSettingsObjV6 _stFastMsgFmtV6 _stCharFragV6 _stProgressivePrintV7 _stHyperV7',
        '_stSlicedShowMoreV114 _stFormatFragmentV13 _stRenderGenGuardV131 _stShowMoreGenGuardV131 _stHeavyCodeShieldV123',
        "document.documentElement.style.setProperty('--slide-mes-x-start', xStart);",
        'function getMessageTextHTML(message, { messageId = chat.indexOf(message) }) {}',
        'async function messageEditCancel(messageId = this_edit_mes_id) {}',
    ].join('\n');

    const scriptEval = feUnit.evaluate({
        read: (rel) => (rel === 'public/script.js' ? v1311Script : null),
        sidecarUpToDate: () => true,
    });
    assert.equal(scriptEval.status, 'needs_patch', 'v13.1.1 script.js must evaluate as needs_patch (not incompatible)');
    assert.ok(scriptEval.details.some((d) => d.includes('v14.0.0')), 'needDetail should describe v14.0.0 upgrade');

    // RossAscends-mods.js vanilla -> needs_patch; fully V14 patched -> already_applied
    const rossVanilla = buildRossFixture('\n');
    const rossNeedEval = feUnit.evaluate({
        read: (rel) => (rel === 'public/scripts/RossAscends-mods.js' ? rossVanilla : null),
        sidecarUpToDate: () => true,
    });
    assert.equal(rossNeedEval.status, 'needs_patch', 'unpatched/v14-2 RossAscends-mods.js must evaluate as needs_patch');
    assert.ok(rossNeedEval.details.some((d) => d.includes('RossAscends-mods.js')));

    const rossPatched = '// _stRossObserverV14 _stRossResizeV14 _stSendTextareaGuardV14\n';
    const rossDoneEval = feUnit.evaluate({
        read: (rel) => (rel === 'public/scripts/RossAscends-mods.js' ? rossPatched : null),
        sidecarUpToDate: () => true,
    });
    assert.equal(rossDoneEval.status, 'already_applied', 'V14-patched RossAscends-mods.js must evaluate as already_applied');
    assert.ok(rossDoneEval.details.some((d) => d.includes('RossAscends-mods.js')));
});

test('V14-3b: flushDirty() awaits inFlightLoads without wiping persisted shard entries, and resetAll() awaits active flush/migration', async () => {
    const { createShardedTokenCacheController } = await import('../templates/st-v8-token-client.js');

    // 1. flushDirty() during an in-flight loadActiveChat() merges persisted entries before writing
    let releaseGet = null;
    const baseStore = createMockLocalForage({
        'tc:chat-race': { 'persisted-1': 111, 'persisted-2': 222 },
        'tc:__chats__': ['chat-race'],
    });
    let delayOnce = true;
    const origGet = baseStore.getItem.bind(baseStore);
    baseStore.getItem = async (key) => {
        if (key === 'tc:chat-race' && delayOnce) {
            delayOnce = false;
            await new Promise((r) => { releaseGet = r; });
        }
        return origGet(key);
    };

    const cache = {};
    const ctrl = createShardedTokenCacheController({
        store: baseStore,
        legacyKey: 'tokenCache',
        indexKey: 'tc:__chats__',
        cache,
    });
    // Prime migration state so loadActiveChat reaches getItem('tc:chat-race')
    await ctrl.migrateLegacyOnce();
    cache['chat-race'] = { 'new-entry': 333 };
    const loadP = ctrl.loadActiveChat('chat-race');
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(releaseGet, 'loadActiveChat must be awaiting tc:chat-race');

    ctrl.markDirty('chat-race');
    const flushP = ctrl.flushDirty();
    let flushDone = false;
    flushP.then(() => { flushDone = true; });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(flushDone, false, 'flushDirty must wait for inFlightLoads before writing shard');

    releaseGet();
    await Promise.all([loadP, flushP]);
    assert.deepEqual(
        baseStore.map.get('tc:chat-race'),
        { 'persisted-1': 111, 'persisted-2': 222, 'new-entry': 333 },
        'flushDirty must preserve all persisted shard entries alongside new writes',
    );

    // 2. resetAll() awaits active flushPromise and migrationPromise before wiping keys and resetting flags
    let releaseMigSet = null;
    const migStore = createMockLocalForage({
        tokenCache: { 'chat-m': { k: 5 } },
    });
    const origMigSet = migStore.setItem.bind(migStore);
    let blockMigSet = true;
    migStore.setItem = async (key, val) => {
        if (key === 'tc:chat-m' && blockMigSet) {
            blockMigSet = false;
            await new Promise((r) => { releaseMigSet = r; });
        }
        return origMigSet(key, val);
    };
    const migCtrl = createShardedTokenCacheController({
        store: migStore,
        legacyKey: 'tokenCache',
        indexKey: 'tc:__chats__',
    });
    const migP = migCtrl.migrateLegacyOnce();
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(releaseMigSet, 'migrateLegacyOnce must be in flight');

    const resetDuringMig = migCtrl.resetAll();
    let resetMigDone = false;
    resetDuringMig.then(() => { resetMigDone = true; });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(resetMigDone, false, 'resetAll must wait for active migrationPromise');

    releaseMigSet();
    await Promise.all([migP, resetDuringMig]);
    assert.equal(migStore.map.has('tc:chat-m'), false, 'no migrated shard survives resetAll');
    assert.equal(migStore.map.has('tc:__chats__'), false, 'index does not survive resetAll');
    assert.equal(migStore.map.has('tokenCache'), false, 'legacy key removed');

    // Verify migrated & indexPersisted were reset: re-seeding legacy tokenCache migrates again cleanly
    migStore.map.set('tokenCache', { 'chat-after': { a: 7 } });
    const reMig = await migCtrl.migrateLegacyOnce();
    assert.equal(reMig.migrated, true, 'migrated flag must be false after resetAll finishes');
    assert.deepEqual(migStore.map.get('tc:chat-after'), { a: 7 });

    // Active flushPromise awaited by resetAll
    let releaseFlushSet = null;
    const flStore = createMockLocalForage({});
    const origFlSet = flStore.setItem.bind(flStore);
    let blockFlSet = true;
    flStore.setItem = async (key, val) => {
        if (key === 'tc:chat-f' && blockFlSet) {
            blockFlSet = false;
            await new Promise((r) => { releaseFlushSet = r; });
        }
        return origFlSet(key, val);
    };
    const flCache = { 'chat-f': { x: 1 } };
    const flCtrl = createShardedTokenCacheController({
        store: flStore,
        legacyKey: 'tokenCache',
        indexKey: 'tc:__chats__',
        cache: flCache,
    });
    flCtrl.markDirty('chat-f');
    const activeFlushP = flCtrl.flushDirty();
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(releaseFlushSet, 'flushDirty must be in flight');

    const resetDuringFlush = flCtrl.resetAll();
    let resetFlDone = false;
    resetDuringFlush.then(() => { resetFlDone = true; });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(resetFlDone, false, 'resetAll must wait for active flushPromise');

    releaseFlushSet();
    await Promise.all([activeFlushP, resetDuringFlush]);
    assert.equal(flStore.map.has('tc:chat-f'), false, 'in-flight flushed shard must not survive resetAll');
    assert.equal(flStore.map.has('tc:__chats__'), false, 'index must not survive resetAll');
    assert.deepEqual(Object.keys(flCache), []);
});

test('V14-3a: swipe local vars patch supports ST 1.20.2+ upstream --slide-mes-x-duration typo fix', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v14-swipe-1202-'));
    try {
        const rel = 'public/script.js';
        const abs = path.join(tmp, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        const fixed1202 = buildScriptFixture('\n').replace(
            "document.documentElement.style.setProperty('--slide-mes-duration', '');",
            "document.documentElement.style.setProperty('--slide-mes-x-duration', '');",
        );
        fs.writeFileSync(abs, fixed1202, 'utf8');

        const backup = new BackupSession(tmp, 'default-user', ['patch_frontend_render_perf']);
        await applyFrontendRenderPatch({
            stPath: tmp,
            selected: new Set(['patch_frontend_render_perf']),
            backup,
            results: [],
            incompatibleFiles: [],
        });
        await backup.commitJsBatch();

        const patched = fs.readFileSync(abs, 'utf8');
        assert.ok(patched.includes('_stSwipeLocalVarsV14'), 'must apply _stSwipeLocalVarsV14 even when upstream uses --slide-mes-x-duration');
        assert.equal(patched.includes('document.documentElement.style.setProperty'), false);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

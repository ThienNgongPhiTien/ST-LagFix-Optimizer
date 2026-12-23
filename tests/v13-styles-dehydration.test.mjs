import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const LONG_CSS_A = '.rp-card { background: #123456; padding: 12px; border-radius: 8px; color: #eee; } '.repeat(4).trim();
const LONG_CSS_B = '.quest-log { display: grid; gap: 8px; border: 1px solid #444; margin: 6px 0; } '.repeat(4).trim();

function makeClassList(init = []) {
    const s = new Set(init);
    return {
        add: (...a) => a.forEach((x) => s.add(x)),
        remove: (...a) => a.forEach((x) => s.delete(x)),
        contains: (x) => s.has(x),
        toggle: (x, force) => {
            const next = force !== undefined ? Boolean(force) : !s.has(x);
            if (next) s.add(x);
            else s.delete(x);
            return next;
        },
    };
}

function makeStyleEl(css, { closestTag = null, isConnected = true } = {}) {
    return {
        tagName: 'STYLE',
        textContent: css,
        dataset: {},
        disabled: false,
        isConnected,
        closest: (sel) => {
            if (!closestTag) return null;
            return sel.split(',').map((t) => t.trim().toLowerCase()).includes(closestTag.toLowerCase()) ? {} : null;
        },
        setAttribute() {},
        remove() {
            this.isConnected = false;
            this.removed = true;
        },
    };
}

function makeMockDoc({ withAdopted = true, initialSheets = [], throwOnAdoptSet = false } = {}) {
    const headChildren = [];
    const bodyChildren = [];
    let sheets = initialSheets.slice();
    const doc = {
        head: {
            appendChild(el) {
                el.parentNode = doc.head;
                headChildren.push(el);
            },
        },
        body: {
            appendChild(el) {
                el.parentNode = doc.body;
                bodyChildren.push(el);
            },
            insertBefore(el, ref) {
                el.parentNode = doc.body;
                const idx = bodyChildren.indexOf(ref);
                if (idx === -1) bodyChildren.push(el);
                else bodyChildren.splice(idx, 0, el);
            },
        },
        getElementById(id) {
            return bodyChildren.find((c) => c.id === id) || headChildren.find((c) => c.id === id) || null;
        },
        createElement(tag) {
            const kids = [];
            const el = {
                id: '',
                tagName: tag.toUpperCase(),
                style: {},
                textContent: '',
                children: kids,
                parentNode: null,
                attributes: {},
                appendChild(c) {
                    c.parentNode = el;
                    kids.push(c);
                },
                setAttribute(k, v) {
                    el.attributes[k] = v;
                },
                remove() {
                    const hi = headChildren.indexOf(el);
                    if (hi !== -1) headChildren.splice(hi, 1);
                    const bi = bodyChildren.indexOf(el);
                    if (bi !== -1) bodyChildren.splice(bi, 1);
                },
            };
            return el;
        },
        _headChildren: headChildren,
        _bodyChildren: bodyChildren,
    };

    if (withAdopted) {
        Object.defineProperty(doc, 'adoptedStyleSheets', {
            configurable: true,
            get() {
                return sheets;
            },
            set(next) {
                if (throwOnAdoptSet) throw new Error('adoptedStyleSheets setter denied');
                sheets = next;
            },
        });
    }
    return doc;
}

function makeFakeCSSStyleSheet({ throwOnReplaceSync = false } = {}) {
    return class FakeCSSStyleSheet {
        constructor() {
            this.cssText = '';
            this.cssRules = [];
        }
        replaceSync(text) {
            if (throwOnReplaceSync) throw new Error('replaceSync failed');
            this.cssText = String(text);
            this.cssRules = [{ cssText: this.cssText }];
        }
    };
}

function withCSSStyleSheet(ctor, fn) {
    const prevDesc = Object.getOwnPropertyDescriptor(globalThis, 'CSSStyleSheet');
    if (ctor === undefined) {
        delete globalThis.CSSStyleSheet;
    } else {
        Object.defineProperty(globalThis, 'CSSStyleSheet', {
            configurable: true,
            writable: true,
            value: ctor,
        });
    }
    return Promise.resolve()
        .then(fn)
        .finally(() => {
            if (prevDesc) {
                Object.defineProperty(globalThis, 'CSSStyleSheet', prevDesc);
            } else {
                delete globalThis.CSSStyleSheet;
            }
        });
}

function makeFragment(styles) {
    return {
        querySelectorAll(sel) {
            return sel === 'style' ? styles : [];
        },
    };
}

function makeMes(styleEls) {
    const mesText = { querySelectorAll: (sel) => (sel === 'style' ? styleEls : []) };
    return {
        classList: makeClassList(['mes']),
        querySelector: (sel) => (sel === '.mes_text' ? mesText : null),
    };
}

test('canAdoptSharedCss checks capability and rejects @import/@charset', async () => {
    const { canAdoptSharedCss } = await import('../extensions/ST-SpeedBoost/chat-viewport.js');

    await withCSSStyleSheet(makeFakeCSSStyleSheet(), () => {
        const doc = makeMockDoc({ withAdopted: true });
        assert.equal(canAdoptSharedCss(LONG_CSS_A, doc), true);
        assert.equal(canAdoptSharedCss('@import url("x.css"); ' + LONG_CSS_A, doc), false);
        assert.equal(canAdoptSharedCss('@IMPORT "x.css"; ' + LONG_CSS_A, doc), false);
        assert.equal(canAdoptSharedCss('@charset "UTF-8"; ' + LONG_CSS_A, doc), false);
        assert.equal(canAdoptSharedCss('@CHARSET "utf-8"; ' + LONG_CSS_A, doc), false);
        assert.equal(canAdoptSharedCss('', doc), false);
        assert.equal(canAdoptSharedCss(LONG_CSS_A, null), false);
        assert.equal(canAdoptSharedCss(LONG_CSS_A, makeMockDoc({ withAdopted: false })), false);
        assert.equal(canAdoptSharedCss(LONG_CSS_A, { adoptedStyleSheets: {} }), false);
    });

    await withCSSStyleSheet(undefined, () => {
        const doc = makeMockDoc({ withAdopted: true });
        assert.equal(canAdoptSharedCss(LONG_CSS_A, doc), false);
    });

    class NoReplaceSync {}
    await withCSSStyleSheet(NoReplaceSync, () => {
        const doc = makeMockDoc({ withAdopted: true });
        assert.equal(canAdoptSharedCss(LONG_CSS_A, doc), false);
    });
});

test('extractAndDedupeInlineStyles promotes repeated detached fragment styles into @layer st-mes-shared with zero @scope', async () => {
    const {
        createChatStyleDedupeState,
        extractAndDedupeInlineStyles,
        restoreChatMessageStyles,
    } = await import('../extensions/ST-SpeedBoost/chat-viewport.js');

    await withCSSStyleSheet(makeFakeCSSStyleSheet(), () => {
        const thirdPartySheet = { owner: 'third-party', cssText: '.user-theme { color: red; }' };
        const doc = makeMockDoc({ withAdopted: true, initialSheets: [thirdPartySheet] });
        const state = createChatStyleDedupeState();

        const st1 = makeStyleEl(LONG_CSS_A);
        const stShort = makeStyleEl('.tiny { color: red; }');
        const stSvg = makeStyleEl(LONG_CSS_A, { closestTag: 'svg' });
        const stTpl = makeStyleEl(LONG_CSS_A, { closestTag: 'template' });
        const stIframe = makeStyleEl(LONG_CSS_A, { closestTag: 'iframe' });
        const frag1 = makeFragment([st1, stShort, stSvg, stTpl, stIframe]);
        const count1 = extractAndDedupeInlineStyles(frag1, state, doc);
        assert.equal(count1, 0, 'first occurrence stays inline until seen >= 2 times');
        assert.equal(extractAndDedupeInlineStyles(frag1, state, doc), 0, 're-scanning same single element must not promote');
        assert.equal(st1.textContent, LONG_CSS_A);
        assert.equal(doc.adoptedStyleSheets.length, 1);

        const st2 = makeStyleEl(LONG_CSS_A);
        const count2 = extractAndDedupeInlineStyles(makeFragment([st2]), state, doc);
        assert.equal(count2, 2, 'second occurrence promotes shared sheet and disables both inline duplicates');
        assert.equal(st1.disabled, true);
        assert.equal(st1.textContent, '');
        assert.equal(st2.disabled, true);
        assert.equal(st2.textContent, '');
        assert.equal(stSvg.textContent, LONG_CSS_A, 'svg descendants must be skipped');
        assert.equal(stTpl.textContent, LONG_CSS_A, 'template descendants must be skipped');
        assert.equal(stIframe.textContent, LONG_CSS_A, 'iframe descendants must be skipped');
        assert.equal(doc._bodyChildren.length, 0, 'must not create fallback <style> container when adoptedStyleSheets succeeds');
        assert.equal(doc.adoptedStyleSheets.length, 2);

        const adopted = doc.adoptedStyleSheets[1];
        assert.match(adopted.cssText, /^@layer\s+st-mes-shared\s*\{[\s\S]*\}$/);
        assert.ok(adopted.cssText.includes(LONG_CSS_A));
        assert.equal(adopted.cssText.toLowerCase().includes('@scope'), false, 'emitted CSS must contain zero @scope');

        const st3 = makeStyleEl(LONG_CSS_A);
        const count3 = extractAndDedupeInlineStyles(makeFragment([st3]), state, doc);
        assert.equal(count3, 1, 'subsequent occurrences dedupe immediately');
        assert.equal(st3.disabled, true);
        assert.equal(st3.textContent, '');
        assert.equal(doc.adoptedStyleSheets.length, 2, 'must reuse single adopted sheet');

        // Simulate st1/st2 connected and st3 still detached during restore
        st3.isConnected = false;
        const chatEl = { ownerDocument: doc };
        const restored = restoreChatMessageStyles(chatEl, state);
        assert.equal(restored, 2, 'restores connected <style> elements only');
        assert.equal(st1.textContent, LONG_CSS_A);
        assert.equal(st1.disabled, false);
        assert.equal(st1.dataset.stDeduped, undefined);
        assert.equal(st2.textContent, LONG_CSS_A);
        assert.equal(st2.disabled, false);
        assert.equal(st3.textContent, '');
        assert.deepEqual(doc.adoptedStyleSheets, [thirdPartySheet], 'must preserve unrelated third-party sheets');
        assert.equal(state.byHash.size, 0);
        assert.equal(state.adoptedSheets.size, 0);
        assert.equal(state.seenCounts.size, 0);
        assert.equal(state.seenFirstEls.size, 0);
    });
});

test('extractAndDedupeInlineStyles dedupes duplicate <style> blocks inside a single fragment', async () => {
    const {
        createChatStyleDedupeState,
        extractAndDedupeInlineStyles,
    } = await import('../extensions/ST-SpeedBoost/chat-viewport.js');

    await withCSSStyleSheet(makeFakeCSSStyleSheet(), () => {
        const doc = makeMockDoc({ withAdopted: true });
        const state = createChatStyleDedupeState();
        const stA = makeStyleEl(LONG_CSS_B);
        const stB = makeStyleEl(LONG_CSS_B);

        const count = extractAndDedupeInlineStyles(makeFragment([stA, stB]), state, doc);
        assert.equal(count, 2);
        assert.equal(stA.disabled, true);
        assert.equal(stB.disabled, true);
        assert.equal(doc.adoptedStyleSheets.length, 1);
        assert.match(doc.adoptedStyleSheets[0].cssText, /^@layer\s+st-mes-shared\s*\{/);
        assert.equal(doc.adoptedStyleSheets[0].cssText.toLowerCase().includes('@scope'), false);
    });
});

test('falls back to #st-v12-shared-mes-styles container for @import, @charset, missing adoptedStyleSheets, replaceSync throw, and setter throw', async () => {
    const {
        createChatStyleDedupeState,
        extractAndDedupeInlineStyles,
        restoreChatMessageStyles,
    } = await import('../extensions/ST-SpeedBoost/chat-viewport.js');

    const importCss = `@import url("https://example.invalid/a.css"); ${LONG_CSS_A}`;
    const charsetCss = `@charset "UTF-8"; ${LONG_CSS_B}`;

    await withCSSStyleSheet(makeFakeCSSStyleSheet(), () => {
        const doc = makeMockDoc({ withAdopted: true });
        const state = createChatStyleDedupeState();

        extractAndDedupeInlineStyles(makeFragment([makeStyleEl(importCss)]), state, doc);
        extractAndDedupeInlineStyles(makeFragment([makeStyleEl(importCss)]), state, doc);
        extractAndDedupeInlineStyles(makeFragment([makeStyleEl(charsetCss)]), state, doc);
        extractAndDedupeInlineStyles(makeFragment([makeStyleEl(charsetCss)]), state, doc);

        assert.equal(doc.adoptedStyleSheets.length, 0, '@import and @charset must not be adopted');
        const container = doc.getElementById('st-v12-shared-mes-styles');
        assert.ok(container, 'fallback container must be created');
        assert.equal(container.children.length, 2);
        assert.equal(container.children[0].textContent, importCss);
        assert.equal(container.children[1].textContent, charsetCss);

        restoreChatMessageStyles({ ownerDocument: doc }, state);
        assert.equal(doc.getElementById('st-v12-shared-mes-styles'), null);
    });

    await withCSSStyleSheet(makeFakeCSSStyleSheet(), () => {
        const docNoAdopt = makeMockDoc({ withAdopted: false });
        const state = createChatStyleDedupeState();
        extractAndDedupeInlineStyles(makeFragment([makeStyleEl(LONG_CSS_A), makeStyleEl(LONG_CSS_A)]), state, docNoAdopt);
        assert.equal(docNoAdopt.getElementById('st-v12-shared-mes-styles')?.children.length, 1);
    });

    await withCSSStyleSheet(makeFakeCSSStyleSheet({ throwOnReplaceSync: true }), () => {
        const doc = makeMockDoc({ withAdopted: true });
        const state = createChatStyleDedupeState();
        const count = extractAndDedupeInlineStyles(makeFragment([makeStyleEl(LONG_CSS_A), makeStyleEl(LONG_CSS_A)]), state, doc);
        assert.equal(count, 2);
        assert.equal(doc.adoptedStyleSheets.length, 0);
        assert.equal(doc.getElementById('st-v12-shared-mes-styles')?.children.length, 1);
    });

    await withCSSStyleSheet(makeFakeCSSStyleSheet(), () => {
        const doc = makeMockDoc({ withAdopted: true, throwOnAdoptSet: true });
        const state = createChatStyleDedupeState();
        const count = extractAndDedupeInlineStyles(makeFragment([makeStyleEl(LONG_CSS_A), makeStyleEl(LONG_CSS_A)]), state, doc);
        assert.equal(count, 2);
        assert.equal(doc.adoptedStyleSheets.length, 0);
        assert.equal(state.adoptedSheets.size, 0);
        assert.equal(doc.getElementById('st-v12-shared-mes-styles')?.children.length, 1);
    });
});

test('dedupeChatMessageStyles reuses plain adoptedStyleSheets, skips newest messages, and restores cleanly', async () => {
    const {
        createChatStyleDedupeState,
        dedupeChatMessageStyles,
        restoreChatMessageStyles,
    } = await import('../extensions/ST-SpeedBoost/chat-viewport.js');

    await withCSSStyleSheet(makeFakeCSSStyleSheet(), () => {
        const stSheet = { owner: 'sillytavern' };
        const doc = makeMockDoc({ withAdopted: true, initialSheets: [stSheet] });
        const s0 = makeStyleEl(LONG_CSS_A);
        const s1 = makeStyleEl(LONG_CSS_A);
        const sRecent = makeStyleEl(LONG_CSS_A);
        const chatEl = {
            ownerDocument: doc,
            children: [makeMes([s0]), makeMes([s1]), makeMes([]), makeMes([sRecent])],
        };

        const state = createChatStyleDedupeState();
        const count = dedupeChatMessageStyles(chatEl, state, { keepRecent: 2 });
        assert.equal(count, 2);
        assert.equal(s0.disabled, true);
        assert.equal(s1.disabled, true);
        assert.equal(sRecent.textContent, LONG_CSS_A);
        assert.equal(doc.adoptedStyleSheets.length, 2);
        assert.equal(doc.getElementById('st-v12-shared-mes-styles'), null);

        const wrapped = doc.adoptedStyleSheets[1].cssText;
        assert.match(wrapped, /^@layer\s+st-mes-shared\s*\{[\s\S]*\}$/);
        assert.equal(wrapped.toLowerCase().includes('@scope'), false);

        const restored = restoreChatMessageStyles(chatEl, state);
        assert.equal(restored, 2);
        assert.equal(s0.textContent, LONG_CSS_A);
        assert.equal(s1.textContent, LONG_CSS_A);
        assert.deepEqual(doc.adoptedStyleSheets, [stSheet]);
    });
});

test('chat-viewport.js stays standalone and never imports shared-constants.mjs or emits @scope', () => {
    const src = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/chat-viewport.js'), 'utf8');
    assert.equal(src.includes('shared-constants.mjs'), false, 'chat-viewport.js must remain standalone');
    assert.equal(src.toLowerCase().includes('@scope'), false, 'chat-viewport.js must not emit or reference @scope');
});

function makeDehydImg({ src, srcset = '', naturalWidth = 1280, naturalHeight = 720 } = {}) {
    const attrs = new Map();
    if (src) attrs.set('src', src);
    if (srcset) attrs.set('srcset', srcset);
    return {
        tagName: 'IMG',
        naturalWidth,
        naturalHeight,
        dataset: {},
        get src() {
            return attrs.get('src') || '';
        },
        set src(v) {
            if (v) attrs.set('src', String(v));
            else attrs.delete('src');
        },
        getAttribute(k) {
            return attrs.has(k) ? attrs.get(k) : null;
        },
        setAttribute(k, v) {
            attrs.set(k, String(v));
            if (k === 'data-st-dehyd-src') this.dataset.stDehydSrc = String(v);
            if (k === 'data-st-dehyd-srcset') this.dataset.stDehydSrcset = String(v);
        },
        removeAttribute(k) {
            attrs.delete(k);
            if (k === 'data-st-dehyd-src') delete this.dataset.stDehydSrc;
            if (k === 'data-st-dehyd-srcset') delete this.dataset.stDehydSrcset;
        },
    };
}

function makeDehydMes({
    mesid,
    top,
    height = 240,
    html = '<p>Old message body</p>',
    extraClasses = [],
    hasEditTextarea = false,
    images = [],
    initialMesCv = 'auto',
    initialTextBoxSizing = 'content-box',
    initialTextCv = '',
    onMeasure = null,
} = {}) {
    const callLog = [];
    const mesStyle = {
        contentVisibility: initialMesCv,
        boxSizing: '',
    };
    const textStyle = {
        boxSizing: initialTextBoxSizing,
        contentVisibility: initialTextCv,
        height: '',
        minHeight: '',
    };
    const mesText = {
        innerHTML: html,
        style: textStyle,
        children: images.slice(),
        replaceChildren(...next) {
            this.children = next;
            this.innerHTML = '';
        },
        querySelectorAll(sel) {
            if (sel === 'img') return images;
            if (sel === 'img[data-st-dehyd-src]' || sel === 'img[data-st-dehyd-src], img[data-st-dehyd-srcset]') {
                return this.children.filter((im) => im.getAttribute?.('data-st-dehyd-src') || im.getAttribute?.('data-st-dehyd-srcset'));
            }
            return [];
        },
        getBoundingClientRect() {
            const snapshot = {
                textBoxSizing: textStyle.boxSizing,
                textCv: textStyle.contentVisibility,
                mesCv: mesStyle.contentVisibility,
                mesBoxSizing: mesStyle.boxSizing,
            };
            callLog.push({ op: 'measure', ...snapshot });
            if (onMeasure) return onMeasure(snapshot, height);
            // Simulate Chromium returning fake intrinsic height if content-visibility is not 'visible'.
            const measured = mesStyle.contentVisibility === 'auto' ? 40 : height;
            return { top, bottom: top + measured, height: measured, width: 600 };
        },
    };
    const mesEl = {
        tagName: 'DIV',
        dataset: {},
        style: mesStyle,
        classList: makeClassList(['mes', ...extraClasses]),
        getAttribute(k) {
            return k === 'mesid' ? String(mesid) : null;
        },
        removeAttribute(k) {
            if (k === 'data-st-dehydrated') delete this.dataset.stDehydrated;
        },
        contains(target) {
            return target === mesEl || target === mesText || images.includes(target);
        },
        querySelector(sel) {
            if (sel === '.mes_text') return mesText;
            if (sel === '.edit_textarea') return hasEditTextarea ? {} : null;
            return null;
        },
        querySelectorAll() {
            return [];
        },
        closest() {
            return null;
        },
        getBoundingClientRect() {
            return { top, bottom: top + height, height, width: 600 };
        },
        _mesText: mesText,
        _callLog: callLog,
    };
    return mesEl;
}

test('FM5: dehydrateOffscreenMessages respects domNodeCount threshold, 25 recent messages, .last_mes, .edit_textarea, and 2500px margin', async () => {
    const {
        createOffscreenDehydrationState,
        dehydrateOffscreenMessages,
        rehydrateMessage,
    } = await import('../extensions/ST-SpeedBoost/chat-viewport.js');

    const chat = [];
    const mesList = [];
    for (let i = 0; i < 32; i++) {
        chat.push({ mes: `msg-${i}` });
        const distTop = i < 4 ? -4000 - i * 300 : (i < 7 ? -1500 : 100);
        const extra = [];
        if (i === 1) extra.push('last_mes');
        if (i === 2) extra.push('st-mes-recent');
        mesList.push(makeDehydMes({
            mesid: i,
            top: distTop,
            height: 200,
            html: `<p>Message ${i}</p>`,
            extraClasses: extra,
            hasEditTextarea: i === 3,
        }));
    }
    const chatEl = {
        children: mesList,
        getBoundingClientRect: () => ({ top: 0, bottom: 900, height: 900, width: 800 }),
    };

    const state = createOffscreenDehydrationState();
    const skippedLowDom = dehydrateOffscreenMessages(chatEl, state, { domNodeCount: 12000, viewportHeight: 900 });
    assert.equal(skippedLowDom, 0, 'must not run when domNodeCount <= 12000');

    const skippedDisabled = dehydrateOffscreenMessages(chatEl, state, {
        enabled: false,
        domNodeCount: 15000,
        viewportHeight: 900,
    });
    assert.equal(skippedDisabled, 0, 'must not run when enabled is false');

    const countHeap = dehydrateOffscreenMessages(chatEl, state, {
        domNodeCount: 4000,
        forceForHeapPressure: true,
        viewportHeight: 900,
    });
    assert.equal(countHeap, 1, 'only mesid 0 is eligible (mesid 1=.last_mes, 2=.st-mes-recent, 3=.edit_textarea, 4..6 within 2500px, 7..31 in newest 25)');
    assert.equal(mesList[0].dataset.stDehydrated, '1');
    assert.equal(mesList[0].getAttribute('mesid'), '0', 'outer .mes[mesid] shell stays intact');
    assert.equal(mesList[0]._mesText.innerHTML, '');
    assert.equal(mesList[1].dataset.stDehydrated, undefined);
    assert.equal(mesList[2].dataset.stDehydrated, undefined);
    assert.equal(mesList[3].dataset.stDehydrated, undefined);
    assert.equal(mesList[4].dataset.stDehydrated, undefined);
    assert.equal(mesList[7].dataset.stDehydrated, undefined);
    assert.equal(chat.length, 32, 'chat[] in RAM must remain untouched');
    assert.equal(chat[0].mes, 'msg-0');

    // Rehydrate and ensure full HTML restoration
    assert.equal(rehydrateMessage(mesList[0], state), true);
    assert.equal(mesList[0].dataset.stDehydrated, undefined);
    assert.equal(mesList[0]._mesText.innerHTML, '<p>Message 0</p>');
    assert.equal(state.snapshots.size, 0);
});

test('FM5: height-lock contract sets border-box and contentVisibility=visible before measuring for 0px scroll delta', async () => {
    const {
        createOffscreenDehydrationState,
        dehydrateOffscreenMessage,
        rehydrateMessage,
    } = await import('../extensions/ST-SpeedBoost/chat-viewport.js');

    const mes = makeDehydMes({
        mesid: 0,
        top: -5000,
        height: 312.5,
        html: '<p>Tall block</p>',
        initialMesCv: 'auto',
        initialTextBoxSizing: 'content-box',
        initialTextCv: '',
    });
    const state = createOffscreenDehydrationState();
    const ok = dehydrateOffscreenMessage(mes, state, { distancePx: 3000 });
    assert.equal(ok, true);
    assert.equal(mes._callLog.length, 1);
    const meas = mes._callLog[0];
    assert.equal(meas.textBoxSizing, 'border-box', 'box-sizing must be border-box before getBoundingClientRect()');
    assert.equal(meas.mesCv, 'visible', 'mesEl.contentVisibility must be visible before getBoundingClientRect()');
    assert.equal(meas.textCv, 'visible', 'mesText.contentVisibility must be visible before getBoundingClientRect()');

    assert.equal(mes._mesText.style.height, '312.5px');
    assert.equal(mes._mesText.style.minHeight, '312.5px');
    assert.equal(mes._mesText.style.boxSizing, 'border-box');
    assert.equal(mes.style.contentVisibility, 'auto', 'must restore prior mesEl contentVisibility');
    assert.equal(mes._mesText.innerHTML, '');

    const scrollDeltaPx = parseFloat(mes._mesText.style.height) - 312.5;
    assert.equal(scrollDeltaPx, 0);

    // Invalid 0px measurement must abort cleanly and restore styles.
    const zeroMes = makeDehydMes({
        mesid: 99,
        top: -5000,
        height: 0,
        html: '<p>Hidden</p>',
        initialMesCv: 'auto',
        initialTextBoxSizing: 'content-box',
    });
    assert.equal(dehydrateOffscreenMessage(zeroMes, state, { distancePx: 3000 }), false);
    assert.equal(zeroMes.dataset.stDehydrated, undefined);
    assert.equal(zeroMes.style.contentVisibility, 'auto');
    assert.equal(zeroMes._mesText.style.boxSizing, 'content-box');
    assert.equal(zeroMes._mesText.innerHTML, '<p>Hidden</p>');

    rehydrateMessage(mes, state);
    assert.equal(mes._mesText.style.height, '');
    assert.equal(mes._mesText.style.minHeight, '');
    assert.equal(mes._mesText.style.boxSizing, 'content-box');
});

test('FM5: offscreen img.src is saved to data-st-dehyd-src, cleared, and restored cleanly on rehydrate', async () => {
    const {
        createOffscreenDehydrationState,
        dehydrateOffscreenMessage,
        rehydrateMessage,
    } = await import('../extensions/ST-SpeedBoost/chat-viewport.js');

    const img = makeDehydImg({
        src: '/user/images/scene_heavy.png',
        srcset: '/user/images/scene_heavy_2x.png 2x',
        naturalWidth: 1920,
        naturalHeight: 1080,
    });
    const tinyIcon = makeDehydImg({
        src: '/img/icon.png',
        naturalWidth: 16,
        naturalHeight: 16,
    });
    const mes = makeDehydMes({
        mesid: 5,
        top: -4200,
        height: 500,
        html: '<img src="/user/images/scene_heavy.png" srcset="/user/images/scene_heavy_2x.png 2x">',
        images: [img, tinyIcon],
    });

    const state = createOffscreenDehydrationState();
    let imgSrcAtReplace = 'NOT_CALLED';
    let dehydSrcAtReplace = 'NOT_CALLED';
    const origReplace = mes._mesText.replaceChildren.bind(mes._mesText);
    mes._mesText.replaceChildren = (...next) => {
        imgSrcAtReplace = img.src;
        dehydSrcAtReplace = img.getAttribute('data-st-dehyd-src');
        origReplace(...next);
    };
    assert.equal(dehydrateOffscreenMessage(mes, state, { distancePx: 3500 }), true);
    const snap = state.snapshots.get(mes);
    assert.ok(snap, 'snapshot entry must exist while dehydrated');
    assert.equal(snap.images, undefined, 'snapshot must not retain detached <img> DOM references');
    assert.equal(imgSrcAtReplace, '', 'img.src must be cleared before replaceChildren()');
    assert.equal(dehydSrcAtReplace, '/user/images/scene_heavy.png', 'data-st-dehyd-src must be set before replaceChildren()');
    assert.equal(img.getAttribute('data-st-dehyd-src'), '/user/images/scene_heavy.png');
    assert.equal(img.getAttribute('data-st-dehyd-srcset'), '/user/images/scene_heavy_2x.png 2x');
    assert.equal(img.src, '');
    assert.equal(tinyIcon.src, '/img/icon.png', 'tiny inline icon should not be cleared unnecessarily');

    // Simulate lingering data-st-dehyd-* img restored inside mesText on rehydrate.
    const restoredImg = makeDehydImg({ src: '', srcset: '', naturalWidth: 1920, naturalHeight: 1080 });
    restoredImg.setAttribute('data-st-dehyd-src', '/user/images/scene_heavy.png');
    restoredImg.setAttribute('data-st-dehyd-srcset', '/user/images/scene_heavy_2x.png 2x');
    Object.defineProperty(mes._mesText, 'innerHTML', {
        configurable: true,
        get() { return this._html ?? ''; },
        set(v) {
            this._html = v;
            if (v) this.children = [restoredImg];
        },
    });
    assert.equal(rehydrateMessage(mes, state), true);
    const [queriedImg] = mes._mesText.querySelectorAll('img');
    assert.equal(mes._mesText.innerHTML, '<img src="/user/images/scene_heavy.png" srcset="/user/images/scene_heavy_2x.png 2x">');
    assert.equal(mes._mesText.children[0].src, '/user/images/scene_heavy.png');
    assert.equal(mes._mesText.children[0].getAttribute('srcset'), '/user/images/scene_heavy_2x.png 2x');
    assert.equal(mes._mesText.children[0].getAttribute('data-st-dehyd-src'), null);
    assert.equal(mes._mesText.children[0].getAttribute('data-st-dehyd-srcset'), null);
    assert.equal(queriedImg, img);
});

test('FM5 security: rehydrateMessage restores safe img URLs/srcset and blocks unsafe schemes, quotes, and non-IMG tags', async () => {
    const {
        createOffscreenDehydrationState,
        rehydrateMessage,
    } = await import('../extensions/ST-SpeedBoost/chat-viewport.js');

    const safeCases = [
        ['/user/images/scene_heavy.png', '/user/images/scene_heavy.png 1x, /user/images/scene_heavy_2x.png 2x'],
        ['/thumbnail?type=avatar&file=a%20b.png', ''],
        ['https://example.com/pic.webp?w=800&h=600', 'https://example.com/pic_2x.webp 2x'],
        ['blob:https://example.com/550e8400-e29b-41d4-a716-446655440000', ''],
        ['data:image/png;base64,iVBORw0KGgo=', 'data:image/png;base64,iVBORw0KGgo= 1x, https://example.com/2x.png 2x'],
    ];

    for (const [src, srcset] of safeCases) {
        const state = createOffscreenDehydrationState();
        const img = makeDehydImg({ src: '', srcset: '', naturalWidth: 1000, naturalHeight: 800 });
        img.tagName = 'IMG';
        img.setAttribute('data-st-dehyd-src', src);
        if (srcset) img.setAttribute('data-st-dehyd-srcset', srcset);
        const mes = makeDehydMes({ mesid: 10, images: [img], height: 500 });
        mes._mesText.children = [img];
        rehydrateMessage(mes, state);
        assert.equal(img.src, src, `safe src must be restored: ${src}`);
        assert.equal(img.getAttribute('srcset'), srcset ? srcset : null, `safe srcset mismatch: ${srcset}`);
        assert.equal(img.getAttribute('data-st-dehyd-src'), null);
        assert.equal(img.getAttribute('data-st-dehyd-srcset'), null);
    }

    const unsafeCases = [
        ['javascript:alert(1)', 'javascript:alert(1) 1x'],
        ['vbscript:msgbox(1)', ''],
        ['data:image/svg+xml;base64,PHN2Zz4=', ''],
        ['data:text/html,<b>x</b>', ''],
        ['"onerror="alert(1)', '/ok.png 1x, "onerror="x 2x'],
    ];

    for (const [src, srcset] of unsafeCases) {
        const state = createOffscreenDehydrationState();
        const img = makeDehydImg({ src: '', srcset: '', naturalWidth: 1000, naturalHeight: 800 });
        img.tagName = 'IMG';
        img.setAttribute('data-st-dehyd-src', src);
        if (srcset) img.setAttribute('data-st-dehyd-srcset', srcset);
        const mes = makeDehydMes({ mesid: 11, images: [img], height: 500 });
        mes._mesText.children = [img];
        rehydrateMessage(mes, state);
        assert.equal(img.src, '', `unsafe src must be blocked: ${src}`);
        assert.equal(img.getAttribute('srcset'), null, `unsafe srcset must be blocked: ${srcset}`);
        assert.equal(img.getAttribute('data-st-dehyd-src'), null);
        assert.equal(img.getAttribute('data-st-dehyd-srcset'), null);
    }

    const state = createOffscreenDehydrationState();
    const fakeScript = makeDehydImg({ src: '', srcset: '', naturalWidth: 1000, naturalHeight: 800 });
    fakeScript.tagName = 'SCRIPT';
    fakeScript.setAttribute('data-st-dehyd-src', 'https://example.com/x.js');
    const mes = makeDehydMes({ mesid: 12, images: [fakeScript], height: 500 });
    mes._mesText.children = [fakeScript];
    rehydrateMessage(mes, state);
    assert.equal(fakeScript.src, '', 'non-IMG tagName must not be restored');
});

test('FM5: moveLiveIframePanel uses Element.moveBefore when available and falls back to insertBefore', async () => {
    const { moveLiveIframePanel } = await import('../extensions/ST-SpeedBoost/chat-viewport.js');

    const calls = [];
    const node = { id: 'iframe-wrap' };
    const ref = { id: 'anchor' };

    const modernParent = {
        moveBefore(n, r) { calls.push(['moveBefore', n, r]); },
        insertBefore(n, r) { calls.push(['insertBefore', n, r]); },
    };
    assert.equal(moveLiveIframePanel(modernParent, node, ref), 'moveBefore');
    assert.deepEqual(calls, [['moveBefore', node, ref]]);

    const legacyCalls = [];
    const legacyParent = {
        insertBefore(n, r) { legacyCalls.push(['insertBefore', n, r]); },
    };
    assert.equal(moveLiveIframePanel(legacyParent, node, null), 'insertBefore');
    assert.deepEqual(legacyCalls, [['insertBefore', node, null]]);

    const throwCalls = [];
    const throwingParent = {
        moveBefore() { throw new Error('moveBefore unsupported node'); },
        insertBefore(n, r) { throwCalls.push(['insertBefore', n, r]); },
    };
    assert.equal(moveLiveIframePanel(throwingParent, node, ref), 'insertBefore');
    assert.deepEqual(throwCalls, [['insertBefore', node, ref]]);
});

test('FM5: observeLongFrames prefers long-animation-frame with safe script basename and falls back to longtask', async () => {
    const { observeLongFrames } = await import('../extensions/ST-SpeedBoost/diagnostics-telemetry.js');

    const loafSamples = [];
    const loafObserveArgs = [];
    class FakeLoafObserver {
        static supportedEntryTypes = ['long-animation-frame', 'longtask'];
        constructor(cb) {
            this.cb = cb;
            this.disconnected = false;
        }
        observe(opts) {
            loafObserveArgs.push(opts);
            this.cb({
                getEntries: () => [{
                    duration: 148,
                    blockingDuration: 92,
                    scripts: [
                        { duration: 15, sourceURL: 'http://127.0.0.1:8000/scripts/a.js', invoker: 'setTimeout' },
                        { duration: 112, sourceURL: 'http://127.0.0.1:8000/scripts/extensions/heavy-card.js?v=123', invoker: 'Element.onclick' },
                    ],
                }],
            });
        }
        disconnect() {
            this.disconnected = true;
        }
    }

    const loafHandle = observeLongFrames((s) => loafSamples.push(s), { targetPerformanceObserver: FakeLoafObserver });
    assert.equal(loafHandle.mode, 'loaf');
    assert.deepEqual(loafObserveArgs, [{ type: 'long-animation-frame', buffered: true }]);
    assert.deepEqual(loafSamples, [{
        kind: 'loaf',
        duration: 148,
        blockingDuration: 92,
        topScriptUrl: 'heavy-card.js',
        topInvoker: 'Element.onclick',
    }]);
    loafHandle.disconnect();

    const ltSamples = [];
    const ltObserveArgs = [];
    class FakeLongTaskObserver {
        static supportedEntryTypes = ['longtask'];
        constructor(cb) {
            this.cb = cb;
        }
        observe(opts) {
            ltObserveArgs.push(opts);
            this.cb({ getEntries: () => [{ duration: 75 }] });
        }
        disconnect() {}
    }

    const ltHandle = observeLongFrames((s) => ltSamples.push(s), { targetPerformanceObserver: FakeLongTaskObserver });
    assert.equal(ltHandle.mode, 'longtask');
    assert.deepEqual(ltObserveArgs, [{ entryTypes: ['longtask'] }]);
    assert.deepEqual(ltSamples, [{
        kind: 'longtask',
        duration: 75,
        blockingDuration: 75,
        topScriptUrl: '',
        topInvoker: '',
    }]);

    // If LoAF observe() throws, must automatically fall back to longtask.
    const fbSamples = [];
    const fbObserveArgs = [];
    class ThrowingLoafObserver {
        static supportedEntryTypes = ['long-animation-frame', 'longtask'];
        constructor(cb) {
            this.cb = cb;
        }
        observe(opts) {
            fbObserveArgs.push(opts);
            if (opts.type === 'long-animation-frame') throw new Error('not supported');
            this.cb({ getEntries: () => [{ duration: 64 }] });
        }
        disconnect() {}
    }

    const fbHandle = observeLongFrames((s) => fbSamples.push(s), { targetPerformanceObserver: ThrowingLoafObserver });
    assert.equal(fbHandle.mode, 'longtask');
    assert.deepEqual(fbObserveArgs, [
        { type: 'long-animation-frame', buffered: true },
        { entryTypes: ['longtask'] },
    ]);
    assert.equal(fbSamples[0].duration, 64);
});

test('FM5: createPerfHudController displays LoAF attribution and createTelemetryReporter omits script URLs', async () => {
    const { createPerfHudController, createTelemetryReporter } = await import('../extensions/ST-SpeedBoost/diagnostics-telemetry.js');

    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevPO = globalThis.PerformanceObserver;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCaf = globalThis.cancelAnimationFrame;
    const prevSetInterval = globalThis.setInterval;
    const prevClearInterval = globalThis.clearInterval;
    const prevFetch = globalThis.fetch;
    const prevPerfNow = globalThis.performance?.now;

    const intervals = [];
    const hudEl = { id: '', style: { cssText: '' }, textContent: '', title: '', removed: false, remove() { this.removed = true; } };
    const winObj = { __ST_V9_TELEMETRY__: {} };
    let postedBody = null;
    let fakeNow = 0;

    globalThis.document = {
        hidden: false,
        body: { appendChild() {} },
        createElement: () => hudEl,
        getElementsByTagName: (tag) => (tag === '*' ? { length: 1234 } : []),
        querySelector: () => null,
        addEventListener() {},
        removeEventListener() {},
    };
    globalThis.window = winObj;
    globalThis.PerformanceObserver = class FakeLoafPO {
        static supportedEntryTypes = ['long-animation-frame'];
        constructor(cb) { this.cb = cb; }
        observe() {
            this.cb({
                getEntries: () => [{
                    duration: 132,
                    blockingDuration: 88,
                    scripts: [{ duration: 101, sourceURL: 'http://127.0.0.1:8000/scripts/extensions/secret-card.js?t=9', invoker: 'EventTarget.dispatchEvent' }],
                }],
            });
        }
        disconnect() {}
    };
    if (globalThis.performance) globalThis.performance.now = () => fakeNow;
    let rafCount = 0;
    globalThis.requestAnimationFrame = (cb) => {
        if (rafCount++ < 3) {
            fakeNow += 300;
            cb();
        }
        return 1;
    };
    globalThis.cancelAnimationFrame = () => {};
    globalThis.setInterval = (fn) => { intervals.push(fn); return { unref() {} }; };
    globalThis.clearInterval = () => {};
    globalThis.fetch = async (_url, init) => {
        postedBody = JSON.parse(init.body);
        return { ok: true, status: 200 };
    };

    try {
        const prefs = { perfHud: true };
        const hud = createPerfHudController(prefs);
        hud.syncPerfHud();
        intervals[0]?.();
        assert.match(hudEl.textContent, /LoAF:132ms/);
        assert.match(hudEl.title, /secret-card\.js/);
        assert.equal(winObj.__ST_V9_TELEMETRY__.lastLoaf.topScriptUrl, 'secret-card.js');
        prefs.perfHud = false;
        hud.syncPerfHud();
        assert.equal(hudEl.removed, true);

        const reporter = createTelemetryReporter({ stats: {}, toolVersion: '13.0.0', initialDelayMs: 999999, intervalMs: 999999 });
        reporter.schedule();
        rafCount = 0;
        const sent = await reporter.sendOnce();
        reporter.destroy();
        assert.equal(sent, true);
        assert.equal(postedBody.maxLongTaskMs, 132);
        const bodyStr = JSON.stringify(postedBody);
        assert.equal(bodyStr.includes('127.0.0.1'), false, 'telemetry must not leak script URL');
        assert.equal(bodyStr.includes('secret-card.js'), false, 'telemetry must not leak script path or basename');
    } finally {
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.PerformanceObserver = prevPO;
        globalThis.requestAnimationFrame = prevRaf;
        globalThis.cancelAnimationFrame = prevCaf;
        globalThis.setInterval = prevSetInterval;
        globalThis.clearInterval = prevClearInterval;
        globalThis.fetch = prevFetch;
        if (globalThis.performance && prevPerfNow) globalThis.performance.now = prevPerfNow;
    }
});

test('FM5: auto-rehydration triggers on IntersectionObserver (1800px), edit, search, CHAT_CHANGED, and toggle-off', async () => {
    const { createChatViewportController } = await import('../extensions/ST-SpeedBoost/chat-viewport.js');

    const docListeners = new Map();
    const ioInstances = [];
    const mesList = [];
    for (let i = 0; i < 28; i++) {
        mesList.push(makeDehydMes({
            mesid: i,
            top: i < 3 ? -5000 : 100,
            height: 200,
            html: `<p>Body ${i}</p>`,
        }));
    }
    const chatEl = {
        id: 'chat',
        children: mesList,
        clientWidth: 800,
        getBoundingClientRect: () => ({ top: 0, bottom: 900, height: 900, width: 800 }),
        addEventListener() {},
        querySelectorAll(sel) {
            if (sel === '.mes[data-st-dehydrated="1"]') return mesList.filter((m) => m.dataset.stDehydrated === '1');
            return [];
        },
    };
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevIO = globalThis.IntersectionObserver;

    globalThis.document = {
        documentElement: { classList: makeClassList([]) },
        getElementById: (id) => (id === 'chat' ? chatEl : null),
        getElementsByTagName: (tag) => (tag === '*' ? { length: 13000 } : []),
        addEventListener(type, fn) {
            if (!docListeners.has(type)) docListeners.set(type, []);
            docListeners.get(type).push(fn);
        },
        querySelectorAll: () => [],
    };
    globalThis.window = { innerHeight: 900, innerWidth: 1200, addEventListener() {} };
    globalThis.IntersectionObserver = class FakeIO {
        constructor(cb, opts) {
            this.cb = cb;
            this.opts = opts;
            this.observed = [];
            ioInstances.push(this);
        }
        observe(el) { this.observed.push(el); }
        unobserve() {}
        disconnect() { this.disconnected = true; }
    };

    try {
        const prefs = { offscreenDehydration: true, contentVisibility: false, lazyIframes: false };
        const ctrl = createChatViewportController({ prefs, stats: {} });
        ctrl.syncOffscreenDehydration({ immediate: true });
        const dehydIo = ioInstances.find((io) => io.opts?.rootMargin === '1800px 0px');
        assert.ok(dehydIo, 'must create IntersectionObserver with rootMargin 1800px 0px');
        assert.equal(mesList[0].dataset.stDehydrated, '1');
        assert.equal(mesList[1].dataset.stDehydrated, '1');
        assert.equal(mesList[2].dataset.stDehydrated, '1');

        // 1. Rehydrate via IntersectionObserver approach
        dehydIo.cb([{ target: mesList[0], isIntersecting: true }]);
        assert.equal(mesList[0].dataset.stDehydrated, undefined);
        assert.equal(mesList[0]._mesText.innerHTML, '<p>Body 0</p>');

        // 2. Rehydrate via .mes_edit click
        for (const fn of (docListeners.get('click') || [])) {
            fn({ target: { closest: (sel) => (sel === '.mes_edit' ? {} : (sel === '.mes' ? mesList[1] : null)) } });
        }
        assert.equal(mesList[1].dataset.stDehydrated, undefined);
        assert.equal(mesList[1]._mesText.innerHTML, '<p>Body 1</p>');

        // 3. Rehydrate via search input
        for (const fn of (docListeners.get('input') || [])) {
            fn({ target: { id: 'chat_search' } });
        }
        assert.equal(mesList[2].dataset.stDehydrated, undefined);
        assert.equal(mesList[2]._mesText.innerHTML, '<p>Body 2</p>');

        // 4. Dehydrate again, then toggle off rehydrates immediately
        ctrl.syncOffscreenDehydration({ immediate: true });
        assert.equal(mesList[0].dataset.stDehydrated, '1');
        prefs.offscreenDehydration = false;
        ctrl.syncOffscreenDehydration({ immediate: true });
        assert.equal(mesList[0].dataset.stDehydrated, undefined);

        // 5. Dehydrate again, then CHAT_CHANGED disconnects observer and clears state
        prefs.offscreenDehydration = true;
        ctrl.syncOffscreenDehydration({ immediate: true });
        assert.equal(mesList[0].dataset.stDehydrated, '1');
        ctrl.handleChatChanged();
        assert.equal(dehydIo.disconnected, true);

        // 6. Calling syncMessageLevelVirtualization() before syncOffscreenDehydration() still installs rehydrate listeners.
        const virtListeners = new Map();
        globalThis.document.addEventListener = (type, fn) => {
            if (!virtListeners.has(type)) virtListeners.set(type, []);
            virtListeners.get(type).push(fn);
        };
        const virtCtrl = createChatViewportController({
            prefs: { offscreenDehydration: true, contentVisibility: true, lazyIframes: false },
            stats: {},
        });
        virtCtrl.syncMessageLevelVirtualization();
        assert.equal((virtListeners.get('click') || []).length, 1, 'must install .mes_edit click listener');
        assert.equal((virtListeners.get('focusin') || []).length, 1, 'must install .edit_textarea focusin listener');
        assert.equal((virtListeners.get('input') || []).length, 1, 'must install search input listener');
        virtCtrl.handleChatChanged();
    } finally {
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.IntersectionObserver = prevIO;
    }
});

test('FM5: index.js stays under 650 lines and all ST-SpeedBoost files remain standalone', () => {
    const indexSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/index.js'), 'utf8');
    const lineCount = indexSrc.replace(/\r?\n$/, '').split(/\r?\n/).length;
    assert.ok(lineCount < 650, `extensions/ST-SpeedBoost/index.js must be < 650 lines, got ${lineCount}`);

    const sbDir = path.join(ROOT_DIR, 'extensions/ST-SpeedBoost');
    for (const file of fs.readdirSync(sbDir).filter((f) => f.endsWith('.js'))) {
        const src = fs.readFileSync(path.join(sbDir, file), 'utf8');
        assert.equal(src.includes('shared-constants.mjs'), false, `${file} must remain standalone`);
    }
});

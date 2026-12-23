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

// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));

function makeClassList(init = []) {
    const set = new Set(init);
    return {
        add: (...cls) => { for (const c of cls) set.add(c); },
        remove: (...cls) => { for (const c of cls) set.delete(c); },
        contains: (c) => set.has(c),
        toggle: (c, force) => {
            const next = force === undefined ? !set.has(c) : Boolean(force);
            if (next) set.add(c);
            else set.delete(c);
            return next;
        },
    };
}

function makeDehydMes({ mesid, top = 0, height = 220, html = '<p>Turn text</p>', iframes = [] } = {}) {
    const mesStyle = { contentVisibility: 'auto', boxSizing: '' };
    const textStyle = { boxSizing: 'content-box', contentVisibility: '', height: '', minHeight: '' };
    const mesText = {
        innerHTML: html,
        style: textStyle,
        children: [],
        replaceChildren() {
            this.children = [];
            this.innerHTML = '';
        },
        querySelectorAll() {
            return [];
        },
        getBoundingClientRect() {
            const measured = mesStyle.contentVisibility === 'auto' ? 40 : height;
            return { top, bottom: top + measured, height: measured, width: 410 };
        },
    };
    /** @type {any} */
    const mesEl = {
        tagName: 'DIV',
        dataset: {},
        style: mesStyle,
        classList: makeClassList(['mes']),
        isConnected: true,
        nextElementSibling: null,
        getAttribute(k) {
            if (k === 'mesid') return String(mesid);
            if (k === 'data-st-dehydrated') return this.dataset.stDehydrated ?? null;
            return null;
        },
        removeAttribute(k) {
            if (k === 'data-st-dehydrated') delete this.dataset.stDehydrated;
        },
        contains(target) {
            return target === mesEl || target === mesText;
        },
        querySelector(sel) {
            if (sel === '.mes_text') return mesText;
            if (sel === '.edit_textarea') return null;
            if (sel === 'iframe') return iframes[0] || null;
            return null;
        },
        querySelectorAll(sel) {
            if (sel === 'iframe') return iframes;
            if (sel === '.TH-render, .st-has-iframe') return [];
            return [];
        },
        closest(sel) {
            if (sel === '#chat .mes' || sel === '.mes') return mesEl;
            return null;
        },
        getBoundingClientRect() {
            return { top, bottom: top + height, height, width: 410 };
        },
        _mesText: mesText,
    };
    for (const f of iframes) {
        f._hostMes = mesEl;
    }
    return mesEl;
}

function toDatasetKey(attr) {
    return attr.replace(/^data-/, '').replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
}

function makeBgEl(bgImage) {
    return {
        id: 'bg1',
        style: { backgroundImage: bgImage },
        dataset: /** @type {Record<string, string>} */ ({}),
    };
}

function makeMockIframe({ id = '', name = '', srcdoc = null, src = null, top = 0, height = 260, inChat = true } = {}) {
    /** @type {Map<string, string>} */
    const attrs = new Map();
    if (srcdoc !== null) attrs.set('srcdoc', srcdoc);
    if (src !== null) attrs.set('src', src);
    /** @type {Record<string, string>} */
    const dataset = {};
    const iframe = {
        tagName: 'IFRAME',
        id,
        name,
        isConnected: true,
        dataset,
        _hostMes: null,
        get src() { return attrs.get('src') || ''; },
        set src(v) { attrs.set('src', String(v)); },
        get srcdoc() { return attrs.get('srcdoc') || ''; },
        set srcdoc(v) { attrs.set('srcdoc', String(v)); },
        hasAttribute(k) { return attrs.has(k); },
        getAttribute(k) {
            if (attrs.has(k)) return attrs.get(k) ?? null;
            if (k.startsWith('data-')) {
                const dk = toDatasetKey(k);
                return Object.hasOwn(dataset, dk) ? dataset[dk] : null;
            }
            return null;
        },
        setAttribute(k, v) {
            attrs.set(k, String(v));
            if (k.startsWith('data-')) dataset[toDatasetKey(k)] = String(v);
        },
        removeAttribute(k) {
            attrs.delete(k);
            if (k.startsWith('data-')) delete dataset[toDatasetKey(k)];
        },
        closest(sel) {
            if (!inChat) return null;
            if (sel === '#chat .mes' || sel === '.mes') return this._hostMes;
            return null;
        },
        getBoundingClientRect() {
            return { top, bottom: top + height, height, width: 390 };
        },
    };
    return iframe;
}

function linkSiblings(mesList) {
    for (let i = 0; i < mesList.length; i++) {
        mesList[i].nextElementSibling = mesList[i + 1] || null;
        mesList[i].previousElementSibling = mesList[i - 1] || null;
    }
}

test('V14.1-8 deterministic WebKit dehydration (no performance.memory) & emergencyTrimForBackground', async () => {
    const vp = await import('../extensions/ST-SpeedBoost/chat-viewport.js');
    assert.equal(typeof vp.isIosThinActive, 'function', 'isIosThinActive must be exported');
    assert.equal(typeof vp.emergencyTrimForBackground, 'function', 'emergencyTrimForBackground must be exported');

    const prevIos = globalThis.__ST_IOS_THIN_CLIENT__;
    const prevTrimLru = globalThis.__ST_V8_TRIM_MEDIA_LRU__;
    const prevEmergency = globalThis.__ST_IOS_EMERGENCY_TRIM__;
    const prevPerfDesc = Object.getOwnPropertyDescriptor(globalThis, 'performance');
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevIO = globalThis.IntersectionObserver;

    try {
        let trimLruCalls = 0;
        globalThis.__ST_IOS_THIN_CLIENT__ = true;
        globalThis.__ST_V8_TRIM_MEDIA_LRU__ = () => { trimLruCalls++; return 1; };
        Object.defineProperty(globalThis, 'performance', {
            configurable: true,
            writable: true,
            value: { now: () => 1000, memory: undefined },
        });
        assert.equal(vp.isIosThinActive(), true);

        // 16 turns (> 14) with small DOM count (800 <= 3000) and performance.memory === undefined
        const mesList = [];
        for (let i = 0; i < 16; i++) {
            // 0..7 are far offscreen (> 1200px above viewport), 8..9 are within 1200px, 10..15 are newest 6
            const top = i < 8 ? (-3000 + i * 100) : (i < 10 ? -600 : 100 + (i - 10) * 120);
            mesList.push(makeDehydMes({ mesid: i, top, height: 200, html: `<p>Turn ${i}</p>` }));
        }
        linkSiblings(mesList);
        const chatEl = {
            id: 'chat',
            children: mesList,
            clientWidth: 410,
            getBoundingClientRect: () => ({ top: 0, bottom: 844, height: 844, width: 410 }),
            querySelectorAll: (sel) => {
                if (sel === '.mes') return mesList;
                if (sel === '.mes[data-st-dehydrated="1"]') return mesList.filter((m) => m.dataset.stDehydrated === '1');
                if (sel === 'iframe') return [];
                return [];
            },
            addEventListener() {},
        };

        const state = vp.createOffscreenDehydrationState();
        const dehydCount = vp.dehydrateOffscreenMessages(/** @type {any} */ (chatEl), state, {
            domNodeCount: 800,
            viewportHeight: 844,
        });
        assert.equal(dehydCount, 8, 'iOS thin client must trigger deterministically when mesList.length > 14, keeping newest 6 and <=1200px band live');
        for (let i = 0; i < 8; i++) assert.equal(mesList[i].dataset.stDehydrated, '1');
        for (let i = 8; i < 16; i++) assert.equal(mesList[i].dataset.stDehydrated, undefined);
        assert.equal(trimLruCalls, 1, 'must invoke __ST_V8_TRIM_MEDIA_LRU__ after dehydrating offscreen messages on iOS');

        // Rehydrate all and test domNodes > 3000 trigger even with <= 14 messages (10 turns)
        for (const m of mesList) vp.rehydrateMessage(m, state);
        const shortMes = [];
        for (let i = 0; i < 10; i++) {
            const top = i < 3 ? -2200 : 100;
            shortMes.push(makeDehydMes({ mesid: i, top, height: 200, html: `<p>Short ${i}</p>` }));
        }
        linkSiblings(shortMes);
        const shortChat = {
            id: 'chat',
            children: shortMes,
            getBoundingClientRect: () => ({ top: 0, bottom: 844, height: 844, width: 410 }),
            querySelectorAll: (sel) => (sel === '.mes' ? shortMes : []),
        };
        assert.equal(vp.dehydrateOffscreenMessages(/** @type {any} */ (shortChat), state, { domNodeCount: 2500, viewportHeight: 844 }), 0);
        const byDomCount = vp.dehydrateOffscreenMessages(/** @type {any} */ (shortChat), state, { domNodeCount: 3200, viewportHeight: 844 });
        assert.equal(byDomCount, 3, 'iOS must trigger when domNodes > 3000 even if mesList.length <= 14');
        assert.equal(trimLruCalls, 2);

        // Controller uses 900px rehydrate margin and 150px iframe lifecycle margin on iOS
        const ioMargins = [];
        globalThis.IntersectionObserver = /** @type {any} */ (class MockIO {
            constructor(_cb, opts) {
                ioMargins.push(opts?.rootMargin);
            }
            observe() {}
            unobserve() {}
            disconnect() {}
        });
        globalThis.document = /** @type {any} */ ({
            documentElement: { classList: makeClassList([]) },
            getElementById: (id) => (id === 'chat' ? chatEl : null),
            getElementsByTagName: (tag) => (tag === '*' ? { length: 800 } : []),
            addEventListener() {},
            querySelectorAll: () => [],
        });
        globalThis.window = /** @type {any} */ ({ innerHeight: 844, innerWidth: 390, addEventListener() {} });

        const ctrl = vp.createChatViewportController({
            prefs: { offscreenDehydration: true, lazyIframes: true, contentVisibility: true },
            stats: { deferredIframes: 0, restoredIframes: 0 },
        });
        ctrl.syncOffscreenDehydration({ immediate: true });
        ctrl.syncLazyIframeObservers();
        assert.ok(ioMargins.includes('900px 0px'), `Expected iOS dehydration IO rootMargin 900px 0px, got ${JSON.stringify(ioMargins)}`);
        assert.ok(ioMargins.includes('150px 0px'), `Expected iOS iframe IO rootMargin 150px 0px, got ${JSON.stringify(ioMargins)}`);
        assert.equal(typeof globalThis.__ST_IOS_EMERGENCY_TRIM__, 'function', '__ST_IOS_EMERGENCY_TRIM__ must be wired');

        // emergencyTrimForBackground(): trims beyond newest 4 turns, keeps only 1 live iframe (newest), and trims Media LRU
        const emFrames = [];
        const emMes = [];
        for (let i = 0; i < 8; i++) {
            const f = makeMockIframe({
                srcdoc: `<div>Turn ${i} widget ${'x'.repeat(240)}</div>`,
                top: 100 + i * 80,
                height: 180,
                inChat: true,
            });
            emFrames.push(f);
            emMes.push(makeDehydMes({
                mesid: i,
                top: 100 + i * 80,
                height: 200,
                html: `<p>Emergency ${i}</p>`,
                iframes: [f],
            }));
        }
        linkSiblings(emMes);
        const emChat = {
            id: 'chat',
            children: emMes,
            getBoundingClientRect: () => ({ top: 0, bottom: 844, height: 844, width: 410 }),
            querySelectorAll: (sel) => (sel === 'iframe' ? emFrames : (sel === '.mes' ? emMes : [])),
        };
        const trimBefore = trimLruCalls;
        const emState = vp.createOffscreenDehydrationState();
        const emRes = vp.emergencyTrimForBackground(/** @type {any} */ (emChat), { state: emState });
        assert.equal(emRes.dehydratedCount, 4, 'must immediately dehydrate all .mes beyond newest 4 turns');
        for (let i = 0; i < 4; i++) assert.equal(emMes[i].dataset.stDehydrated, '1');
        for (let i = 4; i < 8; i++) assert.equal(emMes[i].dataset.stDehydrated, undefined);
        assert.equal(emRes.activeCount, 1, 'emergencyTrimForBackground must keep only newest 1 iframe active');
        assert.equal(emRes.unloadedCount, 7, 'emergencyTrimForBackground must unload all 7 non-newest iframes');
        assert.equal(emFrames[7].dataset.stLazyDeferred, undefined, 'newest iframe must stay live');
        for (let i = 0; i < 7; i++) {
            assert.equal(emFrames[i].dataset.stLazyDeferred, '1');
            assert.equal(emFrames[i].getAttribute('src'), 'about:blank');
            assert.equal(emFrames[i].getAttribute('srcdoc'), null);
        }
        assert.ok(trimLruCalls > trimBefore, 'emergencyTrimForBackground must invoke __ST_V8_TRIM_MEDIA_LRU__');
    } finally {
        if (prevIos === undefined) delete globalThis.__ST_IOS_THIN_CLIENT__;
        else globalThis.__ST_IOS_THIN_CLIENT__ = prevIos;
        if (prevTrimLru === undefined) delete globalThis.__ST_V8_TRIM_MEDIA_LRU__;
        else globalThis.__ST_V8_TRIM_MEDIA_LRU__ = prevTrimLru;
        if (prevEmergency === undefined) delete globalThis.__ST_IOS_EMERGENCY_TRIM__;
        else globalThis.__ST_IOS_EMERGENCY_TRIM__ = prevEmergency;
        if (prevPerfDesc) Object.defineProperty(globalThis, 'performance', prevPerfDesc);
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.IntersectionObserver = prevIO;
    }
});

test('V14.1-8 enforceIosIframeCap: hard 2-iframe WebKit teardown, protects newest + TH-script--* outside #chat & restores via restoreIframe()', async () => {
    const vp = await import('../extensions/ST-SpeedBoost/chat-viewport.js');
    assert.equal(typeof vp.enforceIosIframeCap, 'function', 'enforceIosIframeCap must be exported');
    assert.equal(typeof vp.restoreIframe, 'function', 'restoreIframe must be exported');

    const thOutside1 = makeMockIframe({
        id: 'TH-script--mvu-runtime',
        srcdoc: '<script>/* MVU runtime */</script>',
        top: -5000,
        height: 0,
        inChat: false,
    });
    const thOutside2 = makeMockIframe({
        id: 'TH-script--global-helper',
        src: '/scripts/extensions/third-party/JS-Slash-Runner/helper.html',
        top: -5000,
        height: 0,
        inChat: false,
    });

    // 8 in-chat .mes iframes: #3 is intersecting viewport (top=200), #7 is newest (top=1600, even beyond 1200px must stay live!)
    const inChatFrames = [];
    const mesList = [];
    const tops = [-3200, -2500, -1800, 200, -900, 600, 950, 1600];
    for (let i = 0; i < 8; i++) {
        const isUrlFrame = i === 1;
        const iframe = makeMockIframe({
            id: `chat-iframe-${i}`,
            srcdoc: isUrlFrame ? null : `<section data-turn="${i}">${'M'.repeat(240)}</section>`,
            src: isUrlFrame ? `/widgets/turn-${i}.html` : null,
            top: tops[i],
            height: 240,
            inChat: true,
        });
        inChatFrames.push(iframe);
        mesList.push(makeDehydMes({
            mesid: i,
            top: tops[i],
            height: 260,
            iframes: [iframe],
        }));
    }
    linkSiblings(mesList);

    const chatEl = {
        id: 'chat',
        children: mesList,
        getBoundingClientRect: () => ({ top: 0, bottom: 844, height: 844, width: 390 }),
        querySelectorAll: (sel) => (sel === 'iframe' ? inChatFrames : (sel === '.mes' ? mesList : [])),
    };

    const res = vp.enforceIosIframeCap(/** @type {any} */ (chatEl), {
        maxActive: 2,
        unloadDistancePx: 1200,
        viewportTop: 0,
        viewportHeight: 844,
    });

    assert.equal(res.activeCount, 2, 'must keep at most 2 active in-chat iframes');
    assert.equal(res.unloadedCount, 6, 'must unload 6 older in-chat iframes');

    // Protected: newest (#7) and closest intersecting (#3)
    assert.equal(inChatFrames[7].dataset.stLazyDeferred, undefined, 'newest message iframe must NEVER be unloaded');
    assert.ok(inChatFrames[7].getAttribute('srcdoc')?.includes('data-turn="7"'));
    assert.equal(inChatFrames[3].dataset.stLazyDeferred, undefined, 'viewport-intersecting iframe must stay live as 2nd active slot');
    assert.ok(inChatFrames[3].getAttribute('srcdoc')?.includes('data-turn="3"'));

    // Unloaded 6 older iframes: true WebKit about:blank teardown + dataset backup
    for (const idx of [0, 1, 2, 4, 5, 6]) {
        const f = inChatFrames[idx];
        assert.equal(f.dataset.stLazyDeferred, '1', `iframe #${idx} must be marked deferred`);
        assert.equal(f.getAttribute('srcdoc'), null, `iframe #${idx} must remove srcdoc`);
        assert.equal(f.getAttribute('src'), 'about:blank', `iframe #${idx} must navigate to about:blank`);
        if (idx === 1) {
            assert.equal(f.dataset.stLazySrc, '/widgets/turn-1.html');
        } else {
            assert.ok(f.dataset.stLazySrcdoc?.includes(`data-turn="${idx}"`), `iframe #${idx} must preserve stLazySrcdoc`);
        }
    }

    // Out-of-#chat TH-script--* iframes MUST NEVER be touched
    assert.equal(thOutside1.dataset.stLazyDeferred, undefined);
    assert.equal(thOutside1.getAttribute('srcdoc'), '<script>/* MVU runtime */</script>');
    assert.equal(thOutside2.dataset.stLazyDeferred, undefined);
    assert.equal(thOutside2.getAttribute('src'), '/scripts/extensions/third-party/JS-Slash-Runner/helper.html');

    // Scroll-back reload via restoreIframe() cleanly restores srcdoc & src and removes about:blank
    assert.equal(vp.restoreIframe(inChatFrames[2]), true);
    assert.equal(inChatFrames[2].dataset.stLazyDeferred, undefined);
    assert.equal(inChatFrames[2].dataset.stLazySrcdoc, undefined);
    assert.equal(inChatFrames[2].getAttribute('src'), null, 'stale about:blank src must be cleared when restoring srcdoc');
    assert.ok(inChatFrames[2].getAttribute('srcdoc')?.includes('data-turn="2"'));

    assert.equal(vp.restoreIframe(inChatFrames[1]), true);
    assert.equal(inChatFrames[1].dataset.stLazyDeferred, undefined);
    assert.equal(inChatFrames[1].dataset.stLazySrc, undefined);
    assert.equal(inChatFrames[1].getAttribute('src'), '/widgets/turn-1.html');
});

test('V14.1-8 #bg1 Display-Proxy & iOS chat width cap: rewrites local /backgrounds, skips external/gif/svg, restores on probe error & never mutates ST state', async () => {
    const vp = await import('../extensions/ST-SpeedBoost/chat-viewport.js');
    assert.equal(typeof vp.rewriteBackgroundElementProxy, 'function', 'rewriteBackgroundElementProxy must be exported');

    const prevIos = globalThis.__ST_IOS_THIN_CLIENT__;
    try {
        // 1. iOS chat Display-Proxy width clamp <= 960 while PC loopback stays OFF
        delete globalThis.__ST_IOS_THIN_CLIENT__;
        assert.equal(
            vp.shouldEnableDisplayImageProxy('auto', {
                userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/134.0.0.0 Safari/537.36',
                hostname: '127.0.0.1',
            }),
            false,
            'Chat Display-Proxy must stay OFF by default on PC 127.0.0.1',
        );

        globalThis.__ST_IOS_THIN_CLIENT__ = true;
        assert.equal(
            vp.buildDisplayProxyUrl('/user/images/char/cg.png', { columnWidthPx: 430, dpr: 3 }),
            '/api/plugins/st-lagfix-server/img-proxy?src=%2Fuser%2Fimages%2Fchar%2Fcg.png&w=704',
        );
        assert.equal(
            vp.buildDisplayProxyUrl('/user/images/char/cg.png', { columnWidthPx: 900, dpr: 3 }),
            '/api/plugins/st-lagfix-server/img-proxy?src=%2Fuser%2Fimages%2Fchar%2Fcg.png&w=960',
        );
        assert.equal(
            vp.buildDisplayProxyUrl('/user/images/char/cg.png', { width: 1920 }),
            '/api/plugins/st-lagfix-server/img-proxy?src=%2Fuser%2Fimages%2Fchar%2Fcg.png&w=960',
        );

        // 2. #bg1 Display-Proxy: rewrites /backgrounds/... and backgrounds/... with spaces
        const background_settings = { url: '/backgrounds/castle.png' };
        const chat_metadata = { custom_background: 'backgrounds/room 1.jpg' };

        const probedUrls = [];
        const bg1 = makeBgEl('url("/backgrounds/castle.png")');
        const r1 = vp.rewriteBackgroundElementProxy(/** @type {any} */ (bg1), {
            active: true,
            maxWidth: 960,
            probeImageFn: (url, { onLoad }) => {
                probedUrls.push(url);
                onLoad();
            },
        });
        assert.equal(r1.rewritten, true);
        assert.equal(
            bg1.style.backgroundImage,
            'url("/api/plugins/st-lagfix-server/img-proxy?src=%2Fbackgrounds%2Fcastle.png&w=960")',
        );
        assert.equal(bg1.dataset.stOrigBgImage, 'url("/backgrounds/castle.png")');
        assert.equal(probedUrls.length, 1);

        // Repeat call on already-proxied #bg1 is a no-op and preserves original
        const r1Again = vp.rewriteBackgroundElementProxy(/** @type {any} */ (bg1), { active: true, maxWidth: 960 });
        assert.equal(r1Again.rewritten, false);
        assert.equal(bg1.dataset.stOrigBgImage, 'url("/backgrounds/castle.png")');

        // Relative backgrounds/ with space
        const bg2 = makeBgEl("url('backgrounds/room 1.jpg')");
        const r2 = vp.rewriteBackgroundElementProxy(/** @type {any} */ (bg2), {
            active: true,
            maxWidth: 960,
            probeImageFn: (_url, { onLoad }) => onLoad(),
        });
        assert.equal(r2.rewritten, true);
        assert.equal(
            bg2.style.backgroundImage,
            'url("/api/plugins/st-lagfix-server/img-proxy?src=%2Fbackgrounds%2Froom%25201.jpg&w=960")',
        );
        assert.equal(bg2.dataset.stOrigBgImage, "url('backgrounds/room 1.jpg')");

        // Disabling restores original CSS value cleanly
        const r2Restore = vp.rewriteBackgroundElementProxy(/** @type {any} */ (bg2), { active: false });
        assert.equal(r2Restore.restored, true);
        assert.equal(bg2.style.backgroundImage, "url('backgrounds/room 1.jpg')");

        // Skips external URLs, data:, blob:, already-proxied, .gif, .svg, traversal
        for (const skipBg of [
            'url("https://cdn.example.com/backgrounds/castle.png")',
            'url("http://external.invalid/backgrounds/castle.png")',
            'url("data:image/png;base64,AAAA")',
            'url("blob:http://192.168.1.42:8000/abc")',
            'url("/backgrounds/anim.gif")',
            'url("/backgrounds/vector.svg")',
            'url("/backgrounds/../secret.png")',
            'url("/api/plugins/st-lagfix-server/img-proxy?src=%2Fbackgrounds%2Fcastle.png&w=960")',
        ]) {
            const el = makeBgEl(skipBg);
            const skipped = vp.rewriteBackgroundElementProxy(/** @type {any} */ (el), {
                active: true,
                maxWidth: 960,
                probeImageFn: () => { throw new Error('must not probe skipped URL'); },
            });
            assert.equal(skipped.rewritten, false, `Must skip ${skipBg}`);
            assert.equal(el.style.backgroundImage, skipBg);
        }

        // Probe error restores original URL cleanly and prevents retry loop
        let errProbes = 0;
        const bgFail = makeBgEl('url("/backgrounds/missing.png")');
        vp.rewriteBackgroundElementProxy(/** @type {any} */ (bgFail), {
            active: true,
            maxWidth: 960,
            probeImageFn: (_url, { onError }) => {
                errProbes++;
                onError();
            },
        });
        assert.equal(errProbes, 1);
        assert.equal(bgFail.style.backgroundImage, 'url("/backgrounds/missing.png")', 'Probe error must restore original backgroundImage');
        const retry = vp.rewriteBackgroundElementProxy(/** @type {any} */ (bgFail), {
            active: true,
            maxWidth: 960,
            probeImageFn: () => { errProbes++; },
        });
        assert.equal(retry.rewritten, false, 'Failed background must not loop back into proxy');
        assert.equal(errProbes, 1);

        // ST state objects untouched
        assert.equal(background_settings.url, '/backgrounds/castle.png');
        assert.equal(chat_metadata.custom_background, 'backgrounds/room 1.jpg');
    } finally {
        if (prevIos === undefined) delete globalThis.__ST_IOS_THIN_CLIENT__;
        else globalThis.__ST_IOS_THIN_CLIENT__ = prevIos;
    }
});

test('V14.1-8 Browser Doctor decodedImgMB/dehydratedMesCount/iosThinActive, /telemetry payload & drawer-ui per-device selector', async () => {
    const bd = await import('../extensions/ST-SpeedBoost/browser-doctor.js');
    const dt = await import('../extensions/ST-SpeedBoost/diagnostics-telemetry.js');
    const plugin = await import('../templates/st-v10-server-plugin.mjs');
    const { createDrawerUi } = await import('../extensions/ST-SpeedBoost/drawer-ui.js');

    assert.equal(typeof bd.computeDecodedImgMB, 'function', 'computeDecodedImgMB must be exported');

    // 1. Exact RGBA decoded image MB computation
    assert.equal(bd.computeDecodedImgMB({
        getElementsByTagName: (tag) => (tag === 'img' ? [{ naturalWidth: 3840, naturalHeight: 2160, isConnected: true }] : []),
    }), 31.64);
    assert.equal(bd.computeDecodedImgMB({
        getElementsByTagName: (tag) => (tag === 'img' ? [
            { naturalWidth: 960, naturalHeight: 540, isConnected: true },
            { naturalWidth: 3840, naturalHeight: 2160, isConnected: false },
        ] : []),
    }), 1.98);
    assert.equal(bd.computeDecodedImgMB({ getElementsByTagName: () => [] }), 0);

    // 2. Browser Doctor snapshot, HTML card & .log export include decodedImgMB, dehydratedMesCount & iosThinActive (zero PII)
    const prevIos = globalThis.__ST_IOS_THIN_CLIENT__;
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevFetch = globalThis.fetch;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCaf = globalThis.cancelAnimationFrame;
    const prevPerfNow = globalThis.performance?.now;
    const prevStorage = globalThis.localStorage;
    const prevThinCtrl = globalThis.__ST_IOS_THIN_CONTROLLER__;

    try {
        globalThis.__ST_IOS_THIN_CLIENT__ = true;
        const mockImgs = [
            { naturalWidth: 3840, naturalHeight: 2160, isConnected: true, src: '/user/images/wall.png' },
            { naturalWidth: 960, naturalHeight: 540, isConnected: true, src: '/user/images/card.png' },
        ];
        const mockDoc = {
            hidden: false,
            documentElement: { classList: makeClassList(['st-smooth-gpu', 'st-cv-auto', 'st-ios-jetsam-guard']), style: { getPropertyValue: () => '' } },
            body: { classList: makeClassList([]) },
            createElement: () => ({ getContext: () => null }),
            getElementById: (id) => (id === 'chat' ? {
                id: 'chat',
                scrollHeight: 500,
                clientHeight: 500,
                children: [],
                getElementsByTagName: () => ({ length: 600 }),
                querySelectorAll: (sel) => (sel.includes('data-st-dehydrated') ? [{}, {}, {}] : []),
            } : null),
            querySelector: () => null,
            querySelectorAll: (sel) => {
                if (sel.includes('data-st-dehydrated')) return [{}, {}, {}];
                return [];
            },
            getElementsByTagName: (tag) => {
                if (tag === 'img') return mockImgs;
                if (tag === '*') return { length: 1200 };
                return [];
            },
            addEventListener() {},
            removeEventListener() {},
        };
        const mockWin = {
            document: mockDoc,
            __ST_IOS_THIN_CLIENT__: true,
            __ST_SB_LOADED_VERSION__: '14.1.0',
            navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1', hardwareConcurrency: 6 },
            performance: { now: () => 1000, getEntriesByType: () => [] },
            SillyTavern: { getContext: () => ({ name2: 'Test Card', chat: [{ mes: 'PRIVATE_CHAT_SECRET_DO_NOT_LEAK' }] }) },
            getComputedStyle: () => ({ backdropFilter: 'none', backgroundAttachment: 'scroll', textShadow: 'none' }),
            requestAnimationFrame: (cb) => { cb(16); return 1; },
            cancelAnimationFrame() {},
            setTimeout,
            clearTimeout,
        };

        const domStats = bd.probeDomAndCardStats(mockDoc, mockWin);
        assert.equal(domStats.decodedImgMB, 33.62);
        assert.equal(domStats.dehydratedMesCount, 3);

        const rtStats = await bd.probeRuntimeFeatures(mockWin, mockDoc, { iosThinClient: 'auto' }, async () => ({ ok: false, status: 404 }));
        assert.equal(rtStats.iosThinActive, true);

        const report = bd.evaluateBrowserDoctorReport({ dom: domStats, runtime: rtStats });
        assert.equal(report.metrics.dom.decodedImgMB, 33.62);
        assert.equal(report.metrics.dom.dehydratedMesCount, 3);
        assert.equal(report.metrics.runtime.iosThinActive, true);

        const textOut = bd.formatBrowserDoctorText(report);
        const htmlOut = bd.renderBrowserDoctorHtml(report);
        assert.ok(textOut.includes('33.62'), 'Browser Doctor .log must include decodedImgMB');
        assert.ok(textOut.includes('3'), 'Browser Doctor .log must include dehydratedMesCount');
        assert.match(textOut, /Thin Client/i);
        assert.ok(htmlOut.includes('33.62'), 'Browser Doctor summary card must include decodedImgMB');
        assert.equal(textOut.includes('PRIVATE_CHAT_SECRET_DO_NOT_LEAK'), false);
        assert.equal(htmlOut.includes('PRIVATE_CHAT_SECRET_DO_NOT_LEAK'), false);

        // 3. /telemetry payload & server sanitizer include decodedImgMB, dehydratedMesCount & iosThinActive
        let postedTelemetry = null;
        let fakeNow = 0;
        let rafCount = 0;
        globalThis.document = /** @type {any} */ (mockDoc);
        globalThis.window = /** @type {any} */ (mockWin);
        if (globalThis.performance) globalThis.performance.now = () => fakeNow;
        globalThis.requestAnimationFrame = (cb) => {
            if (rafCount++ < 3) {
                fakeNow += 300;
                cb(fakeNow);
            }
            return 1;
        };
        globalThis.cancelAnimationFrame = () => {};
        globalThis.fetch = /** @type {any} */ (async (_url, init) => {
            postedTelemetry = JSON.parse(String(init?.body || '{}'));
            return { ok: true, status: 200 };
        });
        const reporter = dt.createTelemetryReporter({ stats: {}, toolVersion: '14.1.0', initialDelayMs: 999999, intervalMs: 999999 });
        const sent = await reporter.sendOnce();
        reporter.destroy();
        assert.equal(sent, true);
        assert.equal(postedTelemetry.decodedImgMB, 33.62);
        assert.equal(postedTelemetry.dehydratedMesCount, 3);
        assert.equal(postedTelemetry.iosThinActive, true);
        assert.equal(JSON.stringify(postedTelemetry).includes('PRIVATE_CHAT_SECRET_DO_NOT_LEAK'), false);

        const sanitized = plugin.sanitizeTelemetrySnapshot({
            ...postedTelemetry,
            secretChatMessage: 'DO_NOT_STORE',
        });
        assert.equal(sanitized.decodedImgMB, 33.62);
        assert.equal(sanitized.dehydratedMesCount, 3);
        assert.equal(sanitized.iosThinActive, true);
        assert.equal('secretChatMessage' in sanitized, false);

        // 4. drawer-ui.js exposes #st_sb_ios_thin_mode saving ONLY to localStorage (0 settings.json writes)
        const drawerSrc = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/drawer-ui.js'), 'utf8');
        assert.match(drawerSrc, /id="st_sb_ios_thin_mode"/);
        assert.match(drawerSrc, /Chế độ siêu nhẹ iOS \/ LAN \(Thin Client\)/);
        assert.match(drawerSrc, /localStorage/);

        let saveSettingsCalls = 0;
        const extSettings = { untouched: true };
        const puSettings = { chat_truncation: 50 };
        const localStore = new Map();
        const prefs = { iosThinClient: 'auto', displayImageProxy: 'auto', offscreenDehydration: true, lazyIframes: true };
        let setModeCalls = [];
        const listenersById = new Map();
        const bgEl = {
            id: 'bg1',
            style: { backgroundImage: 'url("/backgrounds/castle.png")' },
            dataset: /** @type {Record<string, string>} */ ({}),
        };
        const selectEl = {
            id: 'st_sb_ios_thin_mode',
            value: 'auto',
            addEventListener(type, fn) { listenersById.set(`st_sb_ios_thin_mode:${type}`, fn); },
        };
        const hintEl = { id: 'st_sb_ios_thin_hint', textContent: '' };
        const fakeMount = {
            children: [],
            appendChild(el) { this.children.push(el); },
        };
        const fakeDrawerDoc = {
            documentElement: { classList: makeClassList([]) },
            getElementById(id) {
                if (id === 'extensions_settings2') return fakeMount;
                if (id === 'st_sb_ios_thin_mode') return selectEl;
                if (id === 'st_sb_ios_thin_hint') return hintEl;
                if (id === 'bg1') return bgEl;
                return null;
            },
            createElement() {
                return {
                    id: '',
                    className: '',
                    innerHTML: '',
                    style: {},
                    appendChild() {},
                    querySelector: () => null,
                };
            },
            querySelector: () => null,
            querySelectorAll: () => [],
        };
        globalThis.document = /** @type {any} */ (fakeDrawerDoc);
        globalThis.window = /** @type {any} */ ({
            addEventListener() {},
            location: { hostname: '127.0.0.1' },
            SillyTavern: {
                getContext: () => ({
                    extensionSettings: extSettings,
                    powerUserSettings: puSettings,
                    saveSettingsDebounced() { saveSettingsCalls++; },
                }),
            },
        });
        globalThis.localStorage = /** @type {any} */ ({
            getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
            setItem: (k, v) => { localStore.set(k, String(v)); },
        });
        globalThis.__ST_IOS_THIN_CONTROLLER__ = {
            setMode(m) {
                setModeCalls.push(m);
                globalThis.__ST_IOS_THIN_CLIENT__ = m === 'on';
            },
        };
        const ui = createDrawerUi({
            prefs,
            stats: {},
            env: { isMobileUa: false, hostRamCacheKey: 'k' },
            hostRam: {
                detectWiCacheHardware: () => ({ tier: 'PC', recommended: 5000, maxSafe: 25000, heapLimitMB: 4096 }),
                getHostRamGB: () => null,
                setHostRamGB() {},
                getServerRam: () => null,
                setServerRam() {},
            },
            forensics: { getReport: () => null, clearReport() {}, formatLine: () => '' },
            actions: {
                savePrefs: () => { localStore.set('st_speedboost_prefs_v2', JSON.stringify(prefs)); },
                applyCssModes() {},
                syncPerfHud() {},
                syncV9CompatMode() {},
                syncRegexEditorObserver() {},
                syncLazyIframeObservers() {},
                syncOffscreenDehydration() {},
                syncStreamSteadyRead() {},
                installFreeCropHook() {},
                syncMobileWorldSelect2() {},
                setUltraLiteMode() {},
                updateStatsUi() {},
            },
        });
        assert.equal(ui.mountNativeDrawer(), true);
        const onChange = listenersById.get('st_sb_ios_thin_mode:change');
        assert.equal(typeof onChange, 'function', '#st_sb_ios_thin_mode must bind change handler');

        selectEl.value = 'on';
        onChange({ currentTarget: selectEl });
        assert.equal(prefs.iosThinClient, 'on');
        assert.deepEqual(setModeCalls, ['on']);
        assert.equal(JSON.parse(localStore.get('st_speedboost_prefs_v2')).iosThinClient, 'on');
        assert.equal(saveSettingsCalls, 0, 'Must NEVER call saveSettingsDebounced()');
        assert.deepEqual(extSettings, { untouched: true }, 'Must NEVER mutate extensionSettings');
        assert.deepEqual(puSettings, { chat_truncation: 50 }, 'Must NEVER mutate powerUserSettings');
    } finally {
        if (prevIos === undefined) delete globalThis.__ST_IOS_THIN_CLIENT__;
        else globalThis.__ST_IOS_THIN_CLIENT__ = prevIos;
        if (prevThinCtrl === undefined) delete globalThis.__ST_IOS_THIN_CONTROLLER__;
        else globalThis.__ST_IOS_THIN_CONTROLLER__ = prevThinCtrl;
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.fetch = prevFetch;
        globalThis.requestAnimationFrame = prevRaf;
        globalThis.cancelAnimationFrame = prevCaf;
        if (globalThis.performance && prevPerfNow) globalThis.performance.now = prevPerfNow;
        globalThis.localStorage = prevStorage;
    }

    // 5. Line budget & standalone invariants
    const indexLines = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    const patcherLines = fs.readFileSync(path.join(REPO_ROOT, 'modules/patcher.mjs'), 'utf8').split(/\r?\n/).length;
    assert.ok(indexLines < 650, `extensions/ST-SpeedBoost/index.js must stay < 650 lines, got ${indexLines}`);
    assert.ok(patcherLines < 600, `modules/patcher.mjs must stay < 600 lines, got ${patcherLines}`);
});

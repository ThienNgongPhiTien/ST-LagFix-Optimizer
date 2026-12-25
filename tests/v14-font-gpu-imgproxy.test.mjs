// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
    applyIndexHtmlFontPreloadPatch,
    applyIndexHtmlModulePreloadPatch,
    CRITICAL_FONT_PRELOAD_PATHS,
} from '../modules/patches/wave-http-boot-patch.mjs';
import { isCoreHookApplied } from '../modules/core-patch-specs.mjs';
import { inspectCorePatches } from '../modules/core-patch-inspector.mjs';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));

function makeTmpDir(prefix = 'st-v14-fontgpu-') {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('V14-5a font-preload: preloads 2 hot woff2 fonts, overrides Font Awesome & ExtraBold, adds Vi/CJK/Emoji stack', () => {
    assert.deepEqual(
        [...CRITICAL_FONT_PRELOAD_PATHS],
        ['webfonts/NotoSans/NotoSans-Regular.woff2', 'webfonts/fa-solid-900.woff2'],
    );

    const baseHtml = [
        '<!DOCTYPE html>',
        '<html>',
        '<head>',
        '    <title>SillyTavern</title>',
        '    <base href="/">',
        '    <link href="webfonts/NotoSans/stylesheet.css" rel="stylesheet">',
        '    <link href="css/solid.min.css" rel="stylesheet">',
        '    <link rel="stylesheet" type="text/css" href="style.css">',
        '</head>',
        '<body>',
        '    <script type="module" src="script.js"></script>',
        '</body>',
        '</html>',
        '',
    ].join('\n');

    for (const eol of ['\n', '\r\n']) {
        const html = baseHtml.replace(/\n/g, eol);
        const res1 = applyIndexHtmlModulePreloadPatch(html);
        assert.equal(res1.status, 'applied');
        assert.ok(res1.content.includes('<!-- [ST-LagFix v13] modulepreload -->'));
        assert.ok(res1.content.includes('<!-- [ST-LagFix v14] font-preload -->'));
        assert.ok(res1.content.includes('<!-- [/ST-LagFix v14] font-preload -->'));
        assert.equal(isCoreHookApplied('patch_v8_wave3_boot_ui', 'public/index.html', res1.content), true);

        if (eol === '\r\n') {
            assert.equal(res1.content.replace(/\r\n/g, '').includes('\n'), false, 'CRLF must have zero bare LF');
        } else {
            assert.equal(res1.content.includes('\r'), false, 'LF must have zero CR');
        }

        const fontPreloads = [...res1.content.matchAll(/<link\b([^>]*\brel=["']preload["'][^>]*)>/gi)]
            .filter((m) => /\bas=["']font["']/i.test(m[1]));
        assert.equal(fontPreloads.length, 2, `Expected exactly 2 font preload links, got ${fontPreloads.length}`);
        for (const match of fontPreloads) {
            assert.match(match[1], /\btype=["']font\/woff2["']/i);
            assert.match(match[1], /\bcrossorigin\b/i);
        }
        const fontHrefs = fontPreloads.map((m) => m[1].match(/\bhref=["']([^"']+)["']/i)?.[1]);
        assert.deepEqual(fontHrefs, [
            'webfonts/NotoSans/NotoSans-Regular.woff2',
            'webfonts/fa-solid-900.woff2',
        ]);

        const styleMatch = res1.content.match(/<!-- \[ST-LagFix v14\] font-preload -->[\s\S]*?<style>([\s\S]*?)<\/style>[\s\S]*?<!-- \[\/ST-LagFix v14\] font-preload -->/);
        assert.ok(styleMatch, 'Inline <style> must live inside the v14 font-preload block');
        const styleCss = styleMatch[1];

        assert.match(styleCss, /@font-face\s*\{[^}]*font-family:\s*["']Font Awesome 6 Free["'][^}]*font-weight:\s*900[^}]*font-display:\s*swap/s);
        assert.match(styleCss, /webfonts\/fa-solid-900\.woff2/);
        assert.match(styleCss, /@font-face\s*\{[^}]*font-family:\s*["']Noto Sans["'][^}]*font-weight:\s*800[^}]*NotoSans-ExtraBold\.woff2/s);
        assert.match(styleCss, /--mainFontFamily:\s*"Noto Sans"/);
        assert.match(styleCss, /Noto Sans CJK/);
        assert.match(styleCss, /PingFang/);
        assert.match(styleCss, /Yu Gothic/);
        assert.match(styleCss, /Microsoft YaHei/);
        assert.match(styleCss, /Noto Color Emoji/);
        assert.match(styleCss, /Segoe UI Emoji/);
        assert.match(styleCss, /Apple Color Emoji/);

        assert.ok(
            res1.content.indexOf('<!-- [/ST-LagFix v14] font-preload -->') < res1.content.indexOf('</head>'),
            'font-preload block must be injected before </head>',
        );

        const res2 = applyIndexHtmlModulePreloadPatch(res1.content);
        assert.equal(res2.status, 'already_applied');
        assert.equal(res2.content, res1.content, 'Re-running must be byte-identical');

        const resFont2 = applyIndexHtmlFontPreloadPatch(res1.content);
        assert.equal(resFont2.status, 'already_applied');
        assert.equal(resFont2.content, res1.content);
    }
});

test('V14-5a upgrade: already-patched v13.1.1 public/index.html upgrades cleanly to include font-preload', () => {
    const v13Html = [
        '<!DOCTYPE html>',
        '<html>',
        '<head>',
        '    <title>SillyTavern</title>',
        '    <!-- [ST-LagFix v13] modulepreload -->',
        '    <link rel="modulepreload" href="script.js">',
        '    <!-- [/ST-LagFix v13] modulepreload -->',
        '</head>',
        '<body></body>',
        '</html>',
        '',
    ].join('\n');

    assert.equal(
        isCoreHookApplied('patch_v8_wave3_boot_ui', 'public/index.html', v13Html),
        false,
        'v13-only index.html must be flagged as needing v14 font-preload upgrade',
    );

    const upgraded = applyIndexHtmlModulePreloadPatch(v13Html);
    assert.equal(upgraded.status, 'applied');
    assert.equal((upgraded.content.match(/<!-- \[ST-LagFix v13\] modulepreload -->/g) || []).length, 1);
    assert.equal((upgraded.content.match(/<!-- \[ST-LagFix v14\] font-preload -->/g) || []).length, 1);
    assert.equal(isCoreHookApplied('patch_v8_wave3_boot_ui', 'public/index.html', upgraded.content), true);

    const dir = makeTmpDir('st-v14-upgrade-');
    try {
        const w = (rel, txt) => {
            const abs = path.join(dir, rel);
            fs.mkdirSync(path.dirname(abs), { recursive: true });
            fs.writeFileSync(abs, txt, 'utf8');
        };
        w('public/index.html', v13Html);
        w('public/webfonts/NotoSans/NotoSans-Regular.woff2', 'dummy');
        w('public/webfonts/fa-solid-900.woff2', 'dummy');
        w('src/endpoints/extensions.js', "import express from 'express';\nimport { registerV8BootRoutes } from '../st-v8-boot-engine.js';\nregisterV8BootRoutes(router, {});\n");
        w('src/server-main.js', "import { registerV8HttpOptimizer } from './st-v8-http-engine.js';\nconst _stKeepAliveAgentV13 = true;\nregisterV8HttpOptimizer(app, {});\n");
        w('public/scripts/extensions.js', "fetch('/api/extensions/st-v8-manifests');\n");
        w('public/scripts/filters.js', "fastSearchWorldInfoUI(data);\n");
        w('public/scripts/world-info.js', "batchPopulateWorldInfoSelects(); fastBackfillWorldInfoFields();\n");
        w('public/script.js', "installChatMediaBlobLru({});\n");

        const inspBefore = inspectCorePatches(dir, false, 'win32');
        assert.equal(inspBefore.wave3Status, 'needs_patch', 'v13-only install must report wave3Status=needs_patch until font-preload is added');

        const rPublicRoot = applyIndexHtmlFontPreloadPatch(v13Html, { publicRoot: path.join(dir, 'public') });
        assert.equal(rPublicRoot.status, 'applied');
        assert.ok(rPublicRoot.content.includes('webfonts/NotoSans/NotoSans-Regular.woff2'));
        assert.ok(rPublicRoot.content.includes('webfonts/fa-solid-900.woff2'));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('V14-5a GPU CSS & style no-op guard: clears root translateZ(0), uses class-only st-no-shadow without html[style*=] invalidation, disables #sheld::before blur & skips redundant --* setProperty', async () => {
    const css = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/style.css'), 'utf8');

    const rootResetMatch = css.match(/html\.st-smooth-gpu\s*\{([^}]*)\}/);
    assert.ok(rootResetMatch, 'html.st-smooth-gpu root reset block must exist in style.css');
    const rootBlock = rootResetMatch[1];
    assert.match(rootBlock, /-webkit-transform:\s*none\s*(!important)?\s*;/);
    assert.match(rootBlock, /-webkit-backface-visibility:\s*visible\s*(!important)?\s*;/);
    assert.match(rootBlock, /-webkit-perspective:\s*none\s*(!important)?\s*;/);

    // Must NEVER attach [style*=...] / [style$=...] selectors directly to html (causes full-DOM Blink style recalc on root CSS var updates like MoonlitEchoesTheme --formSheldHeight)
    assert.equal(/html[^\s,{]*\[style[\*\$\^]?=/.test(css), false, 'style.css must not attach [style*=] attribute selectors to html');

    // Smooth GPU disables backdrop-filter on #sheld::before as well (MoonlitEchoesTheme)
    assert.match(css, /html\.st-smooth-gpu\s+#sheld::before\s*\{[^}]*backdrop-filter:\s*none\s*!important/);

    // Ensure no unconditional html.st-smooth-gpu rule strips #chat text-shadow (must require .st-no-shadow)
    const smoothGpuRules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
        .filter((m) => m[1].includes('html.st-smooth-gpu') && /text-shadow:\s*none/i.test(m[2]));
    for (const [, selector] of smoothGpuRules) {
        if (/#chat\b/.test(selector)) {
            assert.match(
                selector,
                /html\.st-smooth-gpu\.st-no-shadow\b/,
                `html.st-smooth-gpu must NOT force-strip #chat text-shadow without .st-no-shadow (found: ${selector.trim()})`,
            );
        }
    }
    assert.equal(
        smoothGpuRules.some(([, selector]) => /#chat\b/.test(selector) && /html\.st-smooth-gpu\.st-no-shadow\b/.test(selector)),
        true,
        'style.css must suppress #chat text-shadow when html.st-smooth-gpu.st-no-shadow is active',
    );

    // #st_sb_gpu_lite (html.st-mobile-lite) retains opt-in #chat text-shadow suppression
    assert.match(css, /html\.st-mobile-lite\s+#chat\s+\.mes\s*\*[\s\S]*?text-shadow:\s*none\s*!important/);

    // Runtime guard: CSSStyleDeclaration.setProperty no-op guard for --* & st-no-shadow class sync
    const { installStyleNoopGuard, syncRootShadowClass } = await import('../extensions/ST-SpeedBoost/runtime-guards.js');
    const makeClassList = (init = []) => {
        const s = new Set(init);
        return {
            add: (c) => s.add(c),
            remove: (c) => s.delete(c),
            contains: (c) => s.has(c),
            toggle: (c, force) => {
                const next = force === undefined ? !s.has(c) : Boolean(force);
                if (next) s.add(c);
                else s.delete(c);
                return next;
            },
        };
    };
    let nativeSetCalls = 0;
    class FakeCSSStyleDeclaration {
        constructor() {
            this._vals = new Map();
            this._prios = new Map();
        }
        setProperty(prop, val, prio = '') {
            nativeSetCalls++;
            const v = val === null || val === undefined ? '' : String(val);
            if (!v) {
                this._vals.delete(prop);
                this._prios.delete(prop);
            } else {
                this._vals.set(prop, v);
                this._prios.set(prop, prio || '');
            }
        }
        getPropertyValue(prop) { return this._vals.get(prop) || ''; }
        getPropertyPriority(prop) { return this._prios.get(prop) || ''; }
        removeProperty(prop) {
            const prev = this._vals.get(prop) || '';
            this._vals.delete(prop);
            this._prios.delete(prop);
            return prev;
        }
    }
    const rootStyle = new FakeCSSStyleDeclaration();
    const docEl = { classList: makeClassList(['st-smooth-gpu']), style: rootStyle };
    const body = { classList: makeClassList([]) };
    const fakeDoc = { documentElement: docEl, body };
    const fakeWin = { CSSStyleDeclaration: FakeCSSStyleDeclaration };

    installStyleNoopGuard({ targetWindow: /** @type {any} */ (fakeWin), targetDocument: /** @type {any} */ (fakeDoc) });

    // Redundant --formSheldHeight writes are skipped after the first write
    rootStyle.setProperty('--formSheldHeight', '82px');
    rootStyle.setProperty('--formSheldHeight', '82px');
    rootStyle.setProperty('--formSheldHeight', '82px');
    assert.equal(nativeSetCalls, 1, 'identical --formSheldHeight writes must no-op');

    // Value or priority change passes through
    rootStyle.setProperty('--formSheldHeight', '84px');
    assert.equal(nativeSetCalls, 2);
    rootStyle.setProperty('--formSheldHeight', '84px', 'important');
    assert.equal(nativeSetCalls, 3);
    rootStyle.setProperty('--formSheldHeight', '84px', 'important');
    assert.equal(nativeSetCalls, 3);

    // Non-custom properties always pass through
    rootStyle.setProperty('height', '84px');
    rootStyle.setProperty('height', '84px');
    assert.equal(nativeSetCalls, 5);

    // --shadowWidth syncs st-no-shadow accurately (0/0px => ON, 0.5/2 => OFF, body.noShadows => ON)
    assert.equal(docEl.classList.contains('st-no-shadow'), false);
    rootStyle.setProperty('--shadowWidth', '0');
    assert.equal(docEl.classList.contains('st-no-shadow'), true);
    rootStyle.setProperty('--shadowWidth', '0.5');
    assert.equal(docEl.classList.contains('st-no-shadow'), false);
    rootStyle.setProperty('--shadowWidth', '0px');
    assert.equal(docEl.classList.contains('st-no-shadow'), true);
    rootStyle.removeProperty('--shadowWidth');
    assert.equal(docEl.classList.contains('st-no-shadow'), false);
    body.classList.add('noShadows');
    assert.equal(syncRootShadowClass(/** @type {any} */ (fakeDoc)), true);
    assert.equal(docEl.classList.contains('st-no-shadow'), true);

    // Defer --formSheldHeight root writes during active scroll/stream and flush once settled
    const pendingTimers = [];
    let timerId = 1;
    const scrollWin = {
        CSSStyleDeclaration: class extends FakeCSSStyleDeclaration {},
        __ST_IS_SCROLLING__: true,
        setTimeout: (fn) => { const id = timerId++; pendingTimers.push({ id, fn, cancelled: false }); return id; },
        clearTimeout: (id) => { const t = pendingTimers.find((x) => x.id === id); if (t) t.cancelled = true; },
    };
    const scrollStyle = new scrollWin.CSSStyleDeclaration();
    const scrollDoc = { documentElement: { classList: makeClassList(['st-smooth-gpu']), style: scrollStyle }, body: { classList: makeClassList([]) } };
    installStyleNoopGuard({ targetWindow: /** @type {any} */ (scrollWin), targetDocument: /** @type {any} */ (scrollDoc) });
    const callsBeforeScroll = nativeSetCalls;
    scrollStyle.setProperty('--formSheldHeight', '88px');
    scrollStyle.setProperty('--formSheldHeight', '72px');
    scrollStyle.setProperty('--formSheldHeight', '90px');
    assert.equal(nativeSetCalls, callsBeforeScroll, 'scroll-time --formSheldHeight writes must defer instead of forcing root recalc');
    scrollWin.__ST_IS_SCROLLING__ = false;
    pendingTimers.filter((t) => !t.cancelled).forEach((t) => t.fn());
    assert.equal(nativeSetCalls, callsBeforeScroll + 1, 'only latest --formSheldHeight value flushes once scroll settles');
    assert.equal(scrollStyle.getPropertyValue('--formSheldHeight'), '90px');

    // Line-count guardrails remain respected
    const indexLines = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    const patcherLines = fs.readFileSync(path.join(REPO_ROOT, 'modules/patcher.mjs'), 'utf8').split(/\r?\n/).length;
    assert.ok(indexLines < 650, `index.js must stay < 650 lines (got ${indexLines})`);
    assert.ok(patcherLines < 600, `patcher.mjs must stay < 600 lines (got ${patcherLines})`);
});

test('V14-5b FM6 server /img-proxy: enforces auth, path/symlink containment, width clamp, animated/small bypass, LRU & ETag', async () => {
    const { PLUGIN_ROUTES } = await import('../modules/shared-constants.mjs');
    assert.equal(PLUGIN_ROUTES.IMG_PROXY, '/api/plugins/st-lagfix-server/img-proxy');

    const plugin = await import('../templates/st-v10-server-plugin.mjs');
    assert.equal(typeof plugin.clampProxyWidth, 'function');
    assert.equal(typeof plugin.isAnimatedImageBuffer, 'function');

    assert.equal(plugin.clampProxyWidth('50'), 128);
    assert.equal(plugin.clampProxyWidth('99999'), 2048);
    assert.equal(plugin.clampProxyWidth(''), 960);
    assert.equal(plugin.clampProxyWidth('abc'), 960);
    assert.equal(plugin.clampProxyWidth(undefined), 960);
    assert.equal(plugin.clampProxyWidth('640'), 640);

    const tmpRoot = makeTmpDir('st-v14-imgproxy-');
    try {
        const userImagesDir = path.join(tmpRoot, 'data', 'default-user', 'user', 'images');
        const outsideDir = path.join(tmpRoot, 'outside');
        fs.mkdirSync(path.join(userImagesDir, 'charA'), { recursive: true });
        fs.mkdirSync(outsideDir, { recursive: true });

        const outsideSecretPng = path.join(outsideDir, 'secret.png');
        const staticPngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);
        const bigStaticPng = Buffer.concat([staticPngHeader, Buffer.alloc(140 * 1024, 0x22)]);
        fs.writeFileSync(outsideSecretPng, bigStaticPng);
        fs.writeFileSync(path.join(tmpRoot, 'data', 'default-user', 'user', 'secrets.json'), '{"secret":1}');
        fs.writeFileSync(path.join(userImagesDir, 'charA', 'large.png'), bigStaticPng);
        fs.writeFileSync(path.join(userImagesDir, 'charA', 'small.png'), Buffer.concat([staticPngHeader, Buffer.alloc(1024, 0x11)]));
        fs.writeFileSync(path.join(userImagesDir, 'charA', 'note.json'), '{"not":"image"}');

        const gifBytes = Buffer.concat([Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00NETSCAPE2.0', 'latin1'), Buffer.alloc(120 * 1024, 0x00)]);
        fs.writeFileSync(path.join(userImagesDir, 'charA', 'anim.gif'), gifBytes);

        const animWebpBytes = Buffer.concat([
            Buffer.from('RIFF\x00\x00\x00\x00WEBPVP8X\x0a\x00\x00\x00\x02\x00\x00\x00\x00\x00\x00\x00\x00\x00ANIM', 'latin1'),
            Buffer.alloc(120 * 1024, 0x00),
        ]);
        fs.writeFileSync(path.join(userImagesDir, 'charA', 'anim.webp'), animWebpBytes);

        const apngBytes = Buffer.concat([
            staticPngHeader,
            Buffer.alloc(17, 0x00), // 13-byte IHDR data + 4-byte CRC
            Buffer.from([0x00, 0x00, 0x00, 0x08]), // acTL length = 8
            Buffer.from('acTL\x00\x00\x00\x02\x00\x00\x00\x00\x00\x00\x00\x00', 'latin1'),
            Buffer.alloc(120 * 1024, 0x00),
        ]);
        fs.writeFileSync(path.join(userImagesDir, 'charA', 'anim.png'), apngBytes);

        // Directory junction/symlink escaping outside userImages (works without elevation on Windows via 'junction')
        const escapeLink = path.join(userImagesDir, 'escape_dir');
        fs.symlinkSync(outsideDir, escapeLink, process.platform === 'win32' ? 'junction' : 'dir');

        assert.equal(plugin.isAnimatedImageBuffer(gifBytes, '.gif'), true);
        assert.equal(plugin.isAnimatedImageBuffer(animWebpBytes, '.webp'), true);
        assert.equal(plugin.isAnimatedImageBuffer(apngBytes, '.png'), true);
        assert.equal(plugin.isAnimatedImageBuffer(bigStaticPng, '.png'), false);

        let jimpCalls = 0;
        let mockOriginalWidth = 2048;
        const fakeWebpPayload = Buffer.from('RIFF\x18\x00\x00\x00WEBPVP8 \x0c\x00\x00\x00fakewebp', 'latin1');
        const mockJimp = {
            async read(_buf) {
                jimpCalls++;
                const img = {
                    bitmap: { width: mockOriginalWidth, height: 1536, data: Buffer.alloc(16) },
                    resize({ w }) {
                        this.bitmap.width = w;
                        return this;
                    },
                    async getBuffer(mime) {
                        assert.equal(mime, 'image/webp');
                        return fakeWebpPayload;
                    },
                };
                return img;
            },
        };

        const createHarness = async (extraDeps = {}) => {
            const routes = { get: new Map(), post: new Map() };
            const fakeRouter = {
                get: (p, fn) => routes.get.set(p, fn),
                post: (p, fn) => routes.post.set(p, fn),
            };
            await plugin.init(fakeRouter, {
                serverDirectory: tmpRoot,
                publicRoot: path.join(tmpRoot, 'public'),
                telemetryPath: path.join(tmpRoot, 'data', '_cache', 'telemetry.json'),
                userImagesDir,
                jimpLoader: async () => mockJimp,
                imgProxyCacheMaxEntries: 2,
                ...extraDeps,
            });
            const invoke = async (method, routePath, { query = {}, headers = {}, user = null } = {}) => {
                const fn = routes[method].get(routePath);
                assert.ok(fn, `Missing route ${method} ${routePath}`);
                /** @type {{ code: number, jsonBody: any, rawBody: any, headers: Record<string, string> }} */
                const out = { code: 200, jsonBody: null, rawBody: null, headers: {} };
                const req = {
                    method: method.toUpperCase(),
                    query,
                    headers,
                    user: user ?? { directories: { userImages: userImagesDir }, profile: { handle: 'alice', admin: false } },
                };
                const res = {
                    setHeader(k, v) { out.headers[String(k).toLowerCase()] = String(v); },
                    status(c) { out.code = c; return this; },
                    sendStatus(c) { out.code = c; return this; },
                    json(b) { out.jsonBody = b; return this; },
                    end(b) { out.rawBody = b ?? null; return this; },
                };
                await fn(req, res);
                return out;
            };
            return { invoke };
        };

        const { invoke } = await createHarness({ enableUserAccounts: true });

        // Health route must expose /img-proxy
        const health = await invoke('get', '/health');
        assert.equal(health.code, 200);
        assert.ok(health.jsonBody.routes.includes('/img-proxy'));

        // Multi-user unauthenticated request must return 403
        const unauth = await invoke('get', '/img-proxy', {
            query: { src: '/user/images/charA/large.png', w: '640' },
            user: { directories: { userImages: userImagesDir }, profile: {} },
        });
        assert.equal(unauth.code, 403);

        // Path traversal, null bytes, backslashes, non-/user/images/ paths, non-images must be rejected (400/403)
        for (const badSrc of [
            '../secrets.json',
            '/user/images/../secrets.json',
            '/user/images/%2e%2e/secrets.json',
            '/user/images/charA/../../secrets.json',
            '/user/images/charA\\large.png',
            '/user/images/charA/large.png\0.jpg',
            '/etc/passwd',
            'C:/Windows/win.ini',
            '/user/images/charA/note.json',
            '',
        ]) {
            const r = await invoke('get', '/img-proxy', { query: { src: badSrc, w: '640' } });
            assert.ok(r.code === 400 || r.code === 403, `Expected 400/403 for "${badSrc}", got ${r.code}`);
        }

        // Symlink/junction escape outside userImages must be blocked with 403
        const escRes = await invoke('get', '/img-proxy', { query: { src: '/user/images/escape_dir/secret.png', w: '640' } });
        assert.equal(escRes.code, 403);

        // Missing file returns 404
        const missRes = await invoke('get', '/img-proxy', { query: { src: '/user/images/charA/missing.png', w: '640' } });
        assert.equal(missRes.code, 404);

        // Animated GIF / WebP / APNG bypassed untouched (Jimp never called)
        const gifRes = await invoke('get', '/img-proxy', { query: { src: '/user/images/charA/anim.gif', w: '640' } });
        assert.equal(gifRes.code, 200);
        assert.equal(gifRes.headers['content-type'], 'image/gif');
        assert.equal(gifRes.headers['x-content-type-options'], 'nosniff');
        assert.equal(gifRes.headers['x-st-img-proxy'], 'bypass-animated');
        assert.equal(Buffer.compare(gifRes.rawBody, gifBytes), 0);

        const webpAnimRes = await invoke('get', '/img-proxy', { query: { src: '/user/images/charA/anim.webp', w: '640' } });
        assert.equal(webpAnimRes.code, 200);
        assert.equal(webpAnimRes.headers['content-type'], 'image/webp');
        assert.equal(webpAnimRes.headers['x-st-img-proxy'], 'bypass-animated');
        assert.equal(Buffer.compare(webpAnimRes.rawBody, animWebpBytes), 0);

        const apngRes = await invoke('get', '/img-proxy', { query: { src: '/user/images/charA/anim.png', w: '640' } });
        assert.equal(apngRes.code, 200);
        assert.equal(apngRes.headers['content-type'], 'image/png');
        assert.equal(apngRes.headers['x-st-img-proxy'], 'bypass-animated');
        assert.equal(Buffer.compare(apngRes.rawBody, apngBytes), 0);

        // Tiny file (< 100 KB) bypassed untouched
        const smallRes = await invoke('get', '/img-proxy', { query: { src: '/user/images/charA/small.png', w: '640' } });
        assert.equal(smallRes.code, 200);
        assert.equal(smallRes.headers['x-st-img-proxy'], 'bypass-small');
        assert.equal(jimpCalls, 0);

        // Static image whose natural width <= requested w bypasses untouched
        mockOriginalWidth = 600;
        const narrowRes = await invoke('get', '/img-proxy', { query: { src: '/user/images/charA/large.png', w: '960' } });
        assert.equal(narrowRes.code, 200);
        assert.equal(narrowRes.headers['x-st-img-proxy'], 'bypass-width');
        assert.equal(Buffer.compare(narrowRes.rawBody, bigStaticPng), 0);
        assert.equal(jimpCalls, 1);

        // Large static PNG resized to WebP + LRU hit + ETag 304 + LRU eviction
        mockOriginalWidth = 2048;
        const r1 = await invoke('get', '/img-proxy', { query: { src: '/user/images/charA/large.png', w: '640' } });
        assert.equal(r1.code, 200);
        assert.equal(r1.headers['content-type'], 'image/webp');
        assert.equal(r1.headers['x-content-type-options'], 'nosniff');
        assert.equal(r1.headers['cache-control'], 'private, max-age=3600');
        assert.ok(r1.headers.etag, 'ETag header must be set');
        assert.equal(r1.headers['x-st-img-proxy'], 'miss');
        assert.equal(Buffer.compare(r1.rawBody, fakeWebpPayload), 0);
        assert.equal(jimpCalls, 2);

        const r2 = await invoke('get', '/img-proxy', { query: { src: '/user/images/charA/large.png', w: '640' } });
        assert.equal(r2.code, 200);
        assert.equal(r2.headers['x-st-img-proxy'], 'hit');
        assert.equal(jimpCalls, 2);

        const r304 = await invoke('get', '/img-proxy', {
            query: { src: '/user/images/charA/large.png', w: '640' },
            headers: { 'if-none-match': r1.headers.etag },
        });
        assert.equal(r304.code, 304);

        // Trigger LRU eviction (maxEntries=2: add 512 and 768 -> 640 evicted)
        await invoke('get', '/img-proxy', { query: { src: '/user/images/charA/large.png', w: '512' } });
        await invoke('get', '/img-proxy', { query: { src: '/user/images/charA/large.png', w: '768' } });
        const rEvicted = await invoke('get', '/img-proxy', { query: { src: '/user/images/charA/large.png', w: '640' } });
        assert.equal(rEvicted.headers['x-st-img-proxy'], 'miss');

        // Unavailable Jimp returns 501 cleanly without crashing
        const noJimp = await createHarness({ enableUserAccounts: false, jimpLoader: async () => null });
        const r501 = await noJimp.invoke('get', '/img-proxy', { query: { src: '/user/images/charA/large.png', w: '640' } });
        assert.equal(r501.code, 501);
        assert.equal(r501.jsonBody.ok, false);
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});

test('V14-5b FM6 client Display-Proxy: OFF by default on PC 127.0.0.1/localhost/[::1], ON on Android/LAN, error fallback, expandMessageMedia & dehydration safe', async () => {
    const vp = await import('../extensions/ST-SpeedBoost/chat-viewport.js');
    assert.equal(typeof vp.shouldEnableDisplayImageProxy, 'function');
    assert.equal(typeof vp.buildDisplayProxyUrl, 'function');

    const pcUa = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36';
    const androidUa = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/134.0.0.0 Mobile Safari/537.36';

    // Default 'auto': OFF on PC loopback, ON on Android or LAN
    assert.equal(vp.shouldEnableDisplayImageProxy('auto', { userAgent: pcUa, hostname: '127.0.0.1' }), false);
    assert.equal(vp.shouldEnableDisplayImageProxy('auto', { userAgent: pcUa, hostname: 'localhost' }), false);
    assert.equal(vp.shouldEnableDisplayImageProxy('auto', { userAgent: pcUa, hostname: '[::1]' }), false);
    assert.equal(vp.shouldEnableDisplayImageProxy(undefined, { userAgent: pcUa, hostname: '127.0.0.1' }), false);
    assert.equal(vp.shouldEnableDisplayImageProxy('auto', { userAgent: pcUa, hostname: '192.168.1.42' }), true);
    assert.equal(vp.shouldEnableDisplayImageProxy('auto', { userAgent: androidUa, hostname: '127.0.0.1' }), true);
    assert.equal(vp.shouldEnableDisplayImageProxy('auto', { userAgent: androidUa, hostname: '192.168.1.42' }), true);
    assert.equal(vp.shouldEnableDisplayImageProxy('off', { userAgent: androidUa, hostname: '192.168.1.42' }), false);
    assert.equal(vp.shouldEnableDisplayImageProxy('on', { userAgent: pcUa, hostname: '127.0.0.1' }), true);

    // URL eligibility
    assert.equal(
        vp.buildDisplayProxyUrl('/user/images/hero/cg.png', { width: 768 }),
        '/api/plugins/st-lagfix-server/img-proxy?src=%2Fuser%2Fimages%2Fhero%2Fcg.png&w=768',
    );
    assert.equal(vp.buildDisplayProxyUrl('/user/images/hero/anim.gif', { width: 768 }), null);
    assert.equal(vp.buildDisplayProxyUrl('/user/images/hero/anim.apng', { width: 768 }), null);
    assert.equal(vp.buildDisplayProxyUrl('/api/plugins/st-lagfix-server/img-proxy?src=%2Fuser%2Fimages%2Fa.png&w=768'), null);
    assert.equal(vp.buildDisplayProxyUrl('data:image/png;base64,AAAA'), null);
    assert.equal(vp.buildDisplayProxyUrl('https://cdn.example.com/user/images/a.png', { origin: 'http://192.168.1.42:8000' }), null);
    assert.equal(vp.buildDisplayProxyUrl('/characters/avatar.png'), null);

    // Mock <img> helper
    const makeMockImg = (initialSrc, cls = 'mes_img') => {
        const attrs = new Map([['src', initialSrc]]);
        /** @type {Record<string, string>} */
        const dataset = {};
        /** @type {Map<string, Set<Function>>} */
        const listeners = new Map();
        const attrKeyToDataset = (k) => k.replace(/^data-/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        const el = {
            tagName: 'IMG',
            className: cls,
            decoding: '',
            naturalWidth: 2048,
            naturalHeight: 1536,
            dataset,
            get src() { return attrs.get('src') || ''; },
            set src(v) { attrs.set('src', String(v)); },
            getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
            setAttribute(k, v) {
                attrs.set(k, String(v));
                if (k.startsWith('data-')) dataset[attrKeyToDataset(k)] = String(v);
            },
            removeAttribute(k) {
                attrs.delete(k);
                if (k.startsWith('data-')) delete dataset[attrKeyToDataset(k)];
            },
            addEventListener(type, fn, opts) {
                if (!listeners.has(type)) listeners.set(type, new Set());
                const wrapped = opts?.once
                    ? (...args) => { listeners.get(type)?.delete(wrapped); return fn(...args); }
                    : fn;
                listeners.get(type).add(wrapped);
            },
            removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
            dispatch(type) {
                for (const fn of [...(listeners.get(type) || [])]) fn({ target: el });
            },
            closest() { return null; },
        };
        return el;
    };

    const pngImg = makeMockImg('/user/images/hero/cg.png');
    const gifImg = makeMockImg('/user/images/hero/anim.gif');
    const mockScope = {
        clientWidth: 600,
        querySelectorAll(sel) {
            if (sel.includes('data-st-orig-src')) return [pngImg, gifImg];
            return [pngImg, gifImg].filter((im) => !im.getAttribute('data-st-lazy-media'));
        },
    };

    // PC loopback with 'auto': keeps 100% original URL
    vp.applyLazyChatMedia(/** @type {any} */ (mockScope), {
        prefs: { displayImageProxy: 'auto' },
        userAgent: pcUa,
        hostname: '127.0.0.1',
        dpr: 1,
    });
    assert.equal(pngImg.getAttribute('src'), '/user/images/hero/cg.png');
    assert.equal(pngImg.getAttribute('data-st-orig-src'), null);
    assert.equal(gifImg.getAttribute('src'), '/user/images/hero/anim.gif');

    // LAN host with 'auto': rewrites PNG to proxy, keeps GIF untouched, sets data-st-orig-src
    const mediaAttachment = { url: '/user/images/hero/cg.png', type: 'image' };
    vp.applyLazyChatMedia(/** @type {any} */ (mockScope), {
        prefs: { displayImageProxy: 'auto' },
        userAgent: pcUa,
        hostname: '192.168.1.42',
        dpr: 1,
    });
    assert.match(String(pngImg.getAttribute('src')), /^\/api\/plugins\/st-lagfix-server\/img-proxy\?src=%2Fuser%2Fimages%2Fhero%2Fcg\.png&w=\d+$/);
    assert.equal(pngImg.getAttribute('data-st-orig-src'), '/user/images/hero/cg.png');
    assert.equal(gifImg.getAttribute('src'), '/user/images/hero/anim.gif');
    // expandMessageMedia reads message.extra.media[].url (original untouched)
    assert.equal(mediaAttachment.url, '/user/images/hero/cg.png');

    // One-shot onerror fallback (e.g., enableServerPlugins: false -> 404/501) restores original and stops re-proxying
    pngImg.dispatch('error');
    assert.equal(pngImg.getAttribute('src'), '/user/images/hero/cg.png');
    assert.equal(pngImg.getAttribute('data-st-proxy-failed'), '1');
    vp.applyLazyChatMedia(/** @type {any} */ (mockScope), {
        prefs: { displayImageProxy: 'on' },
        userAgent: pcUa,
        hostname: '192.168.1.42',
        dpr: 1,
    });
    assert.equal(pngImg.getAttribute('src'), '/user/images/hero/cg.png', 'Failed image must not loop back to proxy');

    // Dehydrate + rehydrate preserves proxied src & data-st-orig-src cleanly and re-attaches error fallback
    const proxiedImg2 = makeMockImg('/user/images/hero/cg2.png');
    const rehydratedImg2 = makeMockImg('/api/plugins/st-lagfix-server/img-proxy?src=%2Fuser%2Fimages%2Fhero%2Fcg2.png&w=640');
    rehydratedImg2.setAttribute('data-st-orig-src', '/user/images/hero/cg2.png');
    const scope2 = {
        clientWidth: 600,
        querySelectorAll(sel) {
            if (sel.includes('data-st-orig-src')) return [proxiedImg2];
            return [proxiedImg2];
        },
    };
    vp.applyLazyChatMedia(/** @type {any} */ (scope2), {
        prefs: { displayImageProxy: 'on' },
        userAgent: pcUa,
        hostname: '127.0.0.1',
        dpr: 1,
    });
    assert.match(String(proxiedImg2.getAttribute('src')), /^\/api\/plugins\/st-lagfix-server\/img-proxy\?/);

    const dehydState = vp.createOffscreenDehydrationState();
    let curInnerHtml = `<img src="${proxiedImg2.getAttribute('src')}" data-st-orig-src="/user/images/hero/cg2.png">`;
    let postRehydrate = false;
    const fakeMesText = {
        style: { boxSizing: '', contentVisibility: '', height: '', minHeight: '' },
        get innerHTML() { return curInnerHtml; },
        set innerHTML(v) { curInnerHtml = v; postRehydrate = true; },
        getBoundingClientRect: () => ({ height: 420 }),
        replaceChildren() { curInnerHtml = ''; },
        querySelectorAll(sel) {
            if (sel.includes('data-st-orig-src')) return postRehydrate ? [rehydratedImg2] : [proxiedImg2];
            if (sel === 'img') return [proxiedImg2];
            return [];
        },
    };
    const fakeMes = {
        dataset: {},
        style: { contentVisibility: '', boxSizing: '' },
        classList: { contains: () => false },
        querySelector: (s) => (s === '.mes_text' ? fakeMesText : null),
    };
    assert.equal(vp.dehydrateOffscreenMessage(fakeMes, dehydState, { distancePx: 3000 }), true);
    assert.equal(vp.rehydrateMessage(fakeMes, dehydState), true);
    assert.ok(curInnerHtml.includes('data-st-orig-src="/user/images/hero/cg2.png"'));
    // Rehydrated image must have error fallback re-attached
    rehydratedImg2.dispatch('error');
    assert.equal(rehydratedImg2.getAttribute('src'), '/user/images/hero/cg2.png');

    // Drawer UI has displayImageProxy selector bound cleanly without growing index.js
    const drawerSrc = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/drawer-ui.js'), 'utf8');
    assert.match(drawerSrc, /id="st_sb_display_img_proxy"/);
    assert.match(drawerSrc, /displayImageProxy/);
    assert.match(drawerSrc, /value="auto"/);
    assert.match(drawerSrc, /value="off"/);
    assert.match(drawerSrc, /value="on"/);

    const indexLines = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    assert.ok(indexLines < 650, `index.js must stay < 650 lines (got ${indexLines})`);
});

test('V14-5b fix-round-1: Jimp loader format resolution & src/jimp.js preference, chunk-accurate animation detection, concurrency/pixel caps & client edge cases', async () => {
    const plugin = await import('../templates/st-v10-server-plugin.mjs');
    const vp = await import('../extensions/ST-SpeedBoost/chat-viewport.js');

    // 1. createLazyJimpLoader: prefers src/jimp.js, falls back to js-png/js-jpeg, and rejects incomplete formats
    assert.equal(typeof plugin.createLazyJimpLoader, 'function');
    const fakeStJimp = { async read() { return null; }, _tag: 'st-jimp' };
    const tmpLoaderDir = makeTmpDir('st-v14-jimploader-');
    try {
        fs.mkdirSync(path.join(tmpLoaderDir, 'src'), { recursive: true });
        fs.writeFileSync(path.join(tmpLoaderDir, 'src', 'jimp.js'), 'export const Jimp = { async read() { return null; }, _fromFile: true };\n', 'utf8');

        const loaderPrefersSt = plugin.createLazyJimpLoader(tmpLoaderDir);
        const loadedSt = await loaderPrefersSt();
        assert.equal(loadedSt?._fromFile, true, 'Must prefer ST bundled src/jimp.js when available');

        // Fallback to @jimp/core + @jimp/js-png + @jimp/js-jpeg when src/jimp.js & wasm-png/wasm-jpeg are unavailable
        const emptyDir = path.join(tmpLoaderDir, 'empty');
        fs.mkdirSync(emptyDir, { recursive: true });
        let capturedFormats = null;
        const mockPkgs = {
            '@jimp/core': {
                createJimp({ formats, plugins }) {
                    capturedFormats = formats;
                    assert.ok(Array.isArray(plugins) && plugins.length === 1);
                    return fakeStJimp;
                },
            },
            '@jimp/plugin-resize': { methods: { resize() {} } },
            '@jimp/wasm-webp': { default: () => ({ mime: 'image/webp' }) },
            '@jimp/js-png': { default: () => ({ mime: 'image/png' }) },
            '@jimp/js-jpeg': { default: () => ({ mime: 'image/jpeg' }) },
        };
        const loaderJsFallback = plugin.createLazyJimpLoader(emptyDir, {
            importPkg: async (name) => mockPkgs[name] || null,
        });
        const loadedFallback = await loaderJsFallback();
        assert.equal(loadedFallback, fakeStJimp);
        assert.equal(capturedFormats.length, 3, 'Must resolve WebP, PNG, and JPEG formats');

        // Reject incomplete formats (missing JPEG) -> returns null (so /img-proxy returns 501)
        const loaderIncomplete = plugin.createLazyJimpLoader(emptyDir, {
            importPkg: async (name) => (name === '@jimp/js-jpeg' ? null : (mockPkgs[name] || null)),
        });
        const loadedIncomplete = await loaderIncomplete();
        assert.equal(loadedIncomplete, null, 'Must return null when JPEG format is missing');
    } finally {
        fs.rmSync(tmpLoaderDir, { recursive: true, force: true });
    }

    // 2. Chunk-accurate PNG & WebP animation detection (past 4096 bytes & no false positives in tEXt/EXIF)
    const makePngChunk = (type, payload) => {
        const lenBuf = Buffer.alloc(4);
        lenBuf.writeUInt32BE(payload.length, 0);
        const typeBuf = Buffer.from(type, 'latin1');
        const crcBuf = Buffer.alloc(4, 0);
        return Buffer.concat([lenBuf, typeBuf, payload, crcBuf]);
    };
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdrChunk = makePngChunk('IHDR', Buffer.alloc(13, 0));
    const bigTextWithFakeMarkers = makePngChunk('tEXt', Buffer.concat([Buffer.alloc(5000, 0x41), Buffer.from('acTL NETSCAPE2.0 ANIM ANMF', 'latin1')]));
    const idatChunk = makePngChunk('IDAT', Buffer.alloc(16, 0x01));
    const iendChunk = makePngChunk('IEND', Buffer.alloc(0));

    // Static PNG whose tEXt chunk contains literal 'acTL' & 'NETSCAPE2.0' must NOT be misclassified as animated
    const staticPngWithText = Buffer.concat([pngSig, ihdrChunk, bigTextWithFakeMarkers, idatChunk, iendChunk]);
    assert.equal(plugin.isAnimatedImageBuffer(staticPngWithText, '.png'), false);

    // Real APNG with acTL placed AFTER a > 5000-byte tEXt chunk must be detected as animated
    const apngLateActl = Buffer.concat([pngSig, ihdrChunk, bigTextWithFakeMarkers, makePngChunk('acTL', Buffer.alloc(8, 0)), idatChunk, iendChunk]);
    assert.equal(plugin.isAnimatedImageBuffer(apngLateActl, '.png'), true);

    // WebP RIFF chunk helper
    const makeRiffChunk = (fourcc, payload) => {
        const hdr = Buffer.alloc(8);
        hdr.write(fourcc, 0, 4, 'latin1');
        hdr.writeUInt32LE(payload.length, 4);
        const pad = (payload.length & 1) ? Buffer.alloc(1, 0) : Buffer.alloc(0);
        return Buffer.concat([hdr, payload, pad]);
    };
    const wrapWebp = (chunks) => {
        const body = Buffer.concat([Buffer.from('WEBP', 'latin1'), ...chunks]);
        const riff = Buffer.alloc(8);
        riff.write('RIFF', 0, 4, 'latin1');
        riff.writeUInt32LE(body.length, 4);
        return Buffer.concat([riff, body]);
    };

    // Static WebP with EXIF > 5000 bytes containing 'ANIM' text in payload must NOT be misclassified as animated
    const staticWebpWithExif = wrapWebp([
        makeRiffChunk('VP8X', Buffer.from([0x08, 0, 0, 0, 0, 0, 0, 0, 0, 0])), // EXIF bit only, no animation bit 0x02
        makeRiffChunk('EXIF', Buffer.concat([Buffer.alloc(5000, 0x42), Buffer.from('ANIM ANMF NETSCAPE2.0', 'latin1')])),
        makeRiffChunk('VP8 ', Buffer.alloc(16, 0)),
    ]);
    assert.equal(plugin.isAnimatedImageBuffer(staticWebpWithExif, '.webp'), false);

    // Animated WebP with ANIM chunk past byte 5000 (after big ICCP chunk) must be detected as animated
    const animWebpLate = wrapWebp([
        makeRiffChunk('ICCP', Buffer.alloc(5000, 0x43)),
        makeRiffChunk('ANIM', Buffer.alloc(6, 0)),
    ]);
    assert.equal(plugin.isAnimatedImageBuffer(animWebpLate, '.webp'), true);

    // Animated WebP via VP8X animation flag (0x02) must be detected
    const animWebpVp8x = wrapWebp([
        makeRiffChunk('VP8X', Buffer.from([0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0])),
    ]);
    assert.equal(plugin.isAnimatedImageBuffer(animWebpVp8x, '.webp'), true);

    // 3. Concurrency dedup, semaphore saturation bypass, 64MP pixel cap, req.user precedence & intra-userImages symlink extension validation
    const tmpRoot = makeTmpDir('st-v14-imgproxy-r1-');
    try {
        const defaultUserImgs = path.join(tmpRoot, 'default-user', 'user', 'images');
        const aliceUserImgs = path.join(tmpRoot, 'alice', 'user', 'images');
        fs.mkdirSync(defaultUserImgs, { recursive: true });
        fs.mkdirSync(aliceUserImgs, { recursive: true });

        const bigStaticPng = Buffer.concat([pngSig, ihdrChunk, idatChunk, iendChunk, Buffer.alloc(120 * 1024, 0x11)]);
        fs.writeFileSync(path.join(aliceUserImgs, 'a.png'), bigStaticPng);
        fs.writeFileSync(path.join(aliceUserImgs, 'b.png'), bigStaticPng);
        fs.writeFileSync(path.join(aliceUserImgs, 'c.png'), bigStaticPng);
        fs.writeFileSync(path.join(aliceUserImgs, 'huge_pixels.png'), bigStaticPng);
        fs.writeFileSync(path.join(aliceUserImgs, 'secret.json'), '{"bad":true}');

        // Attempt intra-userImages symlink fake.png -> secret.json (best-effort if OS permits file symlinks)
        let createdFileSymlink = false;
        try {
            fs.symlinkSync(path.join(aliceUserImgs, 'secret.json'), path.join(aliceUserImgs, 'fake.png'), 'file');
            createdFileSymlink = true;
        } catch {}

        let readCount = 0;
        let resizeCount = 0;
        let releaseGate = null;
        let holdReads = false;
        let nextDims = { w: 2048, h: 1536 };
        const fakeWebp = Buffer.from('RIFF\x14\x00\x00\x00WEBPVP8 \x08\x00\x00\x00tiny', 'latin1');

        const mockJimp = {
            async read(_buf) {
                readCount++;
                const dims = { ...nextDims };
                if (holdReads) {
                    await new Promise((resolve) => {
                        const prev = releaseGate;
                        releaseGate = () => { prev?.(); resolve(); };
                    });
                }
                return {
                    bitmap: { width: dims.w, height: dims.h, data: Buffer.alloc(16) },
                    resize({ w }) {
                        resizeCount++;
                        this.bitmap.width = w;
                        return this;
                    },
                    async getBuffer() { return fakeWebp; },
                };
            },
        };

        const routes = { get: new Map(), post: new Map() };
        const fakeRouter = {
            get: (p, fn) => routes.get.set(p, fn),
            post: (p, fn) => routes.post.set(p, fn),
        };
        await plugin.init(fakeRouter, {
            serverDirectory: tmpRoot,
            publicRoot: path.join(tmpRoot, 'public'),
            telemetryPath: path.join(tmpRoot, 'telemetry.json'),
            userImagesDir: defaultUserImgs, // must lose to req.user.directories.userImages
            jimpLoader: async () => mockJimp,
            imgProxyMaxConcurrent: 2,
        });

        const invoke = async (query, userDir = aliceUserImgs) => {
            const fn = routes.get.get('/img-proxy');
            const out = { code: 200, jsonBody: null, rawBody: null, headers: {} };
            const req = {
                method: 'GET',
                query,
                headers: {},
                user: { directories: { userImages: userDir }, profile: { handle: 'alice' } },
            };
            const res = {
                setHeader(k, v) { out.headers[String(k).toLowerCase()] = String(v); },
                status(c) { out.code = c; return this; },
                sendStatus(c) { out.code = c; return this; },
                json(b) { out.jsonBody = b; return this; },
                end(b) { out.rawBody = b ?? null; return this; },
            };
            await fn(req, res);
            return out;
        };

        // req.user.directories.userImages takes precedence over deps.userImagesDir (a.png exists only in aliceUserImgs)
        holdReads = true;
        const pDedup = Promise.all([
            invoke({ src: '/user/images/a.png', w: '640' }),
            invoke({ src: '/user/images/a.png', w: '640' }),
            invoke({ src: '/user/images/a.png', w: '640' }),
            invoke({ src: '/user/images/a.png', w: '640' }),
            invoke({ src: '/user/images/a.png', w: '640' }),
        ]);
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(readCount, 1, '5 concurrent requests for the same cacheKey must dedup to 1 Jimp.read()');
        releaseGate?.();
        releaseGate = null;
        const dedupResults = await pDedup;
        for (const r of dedupResults) {
            assert.equal(r.code, 200);
            assert.equal(r.headers['content-type'], 'image/webp');
        }

        // Semaphore cap (maxConcurrent=2): 3 distinct images concurrently -> 2 encode, 3rd bypasses cleanly as bypass-busy
        const p1 = invoke({ src: '/user/images/b.png', w: '640' });
        const p2 = invoke({ src: '/user/images/c.png', w: '640' });
        await new Promise((r) => setTimeout(r, 20));
        const rBusy = await invoke({ src: '/user/images/huge_pixels.png', w: '640' });
        assert.equal(rBusy.code, 200);
        assert.equal(rBusy.headers['x-st-img-proxy'], 'bypass-busy');
        assert.equal(Buffer.compare(rBusy.rawBody, bigStaticPng), 0);
        releaseGate?.();
        releaseGate = null;
        const [rb, rc] = await Promise.all([p1, p2]);
        assert.equal(rb.headers['content-type'], 'image/webp');
        assert.equal(rc.headers['content-type'], 'image/webp');

        // 64 MP pixel cap bypasses without calling resize()
        holdReads = false;
        nextDims = { w: 9000, h: 8000 }; // 72M pixels > 64M cap
        const beforeResizeCount = resizeCount;
        const rPixels = await invoke({ src: '/user/images/huge_pixels.png', w: '640' });
        assert.equal(rPixels.code, 200);
        assert.equal(rPixels.headers['x-st-img-proxy'], 'bypass-pixels');
        assert.equal(resizeCount, beforeResizeCount, 'Images > 64MP must not invoke resize()');

        // Intra-userImages symlink pointing to .json must be rejected with 403
        if (createdFileSymlink) {
            const rSym = await invoke({ src: '/user/images/fake.png', w: '640' });
            assert.equal(rSym.code, 403);
        }
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }

    // 4. Client relative URL (`user/images/...`) matching + restoreOrig bails out after proxy toggled off + drawer-ui plugin-avail guard
    const attrs = new Map([['src', 'user/images/hero/rel.png']]);
    /** @type {Record<string, string>} */
    const dataset = {};
    /** @type {Map<string, Set<Function>>} */
    const listeners = new Map();
    const relImg = {
        tagName: 'IMG',
        dataset,
        get src() { return attrs.get('src') || ''; },
        set src(v) { attrs.set('src', String(v)); },
        getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
        setAttribute(k, v) {
            attrs.set(k, String(v));
            if (k.startsWith('data-')) dataset[k.replace(/^data-/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(v);
        },
        removeAttribute(k) {
            attrs.delete(k);
            if (k.startsWith('data-')) delete dataset[k.replace(/^data-/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase())];
        },
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, new Set());
            listeners.get(type).add(fn);
        },
        removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
        dispatch(type) { for (const fn of [...(listeners.get(type) || [])]) fn({ target: relImg }); },
    };
    const relScope = {
        clientWidth: 640,
        querySelectorAll(sel) {
            // Verify selector matches relative `user/images/` without requiring leading `/`
            if (sel.includes('img[src*="user/images/"]')) return [relImg];
            return [];
        },
    };
    vp.applyDisplayImageProxy(relScope, {
        prefs: { displayImageProxy: 'on' },
        origin: 'http://192.168.1.5:8000',
        dpr: 1,
    });
    assert.match(String(relImg.getAttribute('src')), /^\/api\/plugins\/st-lagfix-server\/img-proxy\?src=%2Fuser%2Fimages%2Fhero%2Frel\.png&w=\d+$/);
    assert.equal(relImg.getAttribute('data-st-orig-src'), 'user/images/hero/rel.png');

    // Toggle proxy OFF -> restores original; a later image error on the original URL must NOT set data-st-proxy-failed
    vp.applyDisplayImageProxy(relScope, {
        prefs: { displayImageProxy: 'off' },
        origin: 'http://192.168.1.5:8000',
        dpr: 1,
    });
    assert.equal(relImg.getAttribute('src'), 'user/images/hero/rel.png');
    relImg.dispatch('error');
    assert.equal(relImg.getAttribute('data-st-proxy-failed'), null, 'Error after toggling proxy off must not mark data-st-proxy-failed');

    // Relative non-user/images path must still be rejected by buildDisplayProxyUrl
    assert.equal(vp.buildDisplayProxyUrl('/other/user/images/hero/rel.png', { origin: 'http://192.168.1.5:8000' }), null);

    // Drawer UI factors __ST_V10_PLUGIN_AVAIL__ !== false into activeNow hint
    const drawerSrc = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/drawer-ui.js'), 'utf8');
    assert.match(drawerSrc, /__ST_V10_PLUGIN_AVAIL__\s*!==\s*false/);
});

test('V14-5b security: malicious data-st-orig-src values are never assigned to img.src on restore or error', async () => {
    const vp = await import('../extensions/ST-SpeedBoost/chat-viewport.js');
    const origin = 'http://192.168.1.5:8000';
    const proxyUrl = '/api/plugins/st-lagfix-server/img-proxy?src=%2Fuser%2Fimages%2Fa.png&w=640';

    const makeMockImg = (initialOrig) => {
        const attrs = new Map([
            ['src', proxyUrl],
            ['data-st-orig-src', initialOrig],
        ]);
        const dataset = { stOrigSrc: initialOrig };
        const listeners = new Map();
        const assignedSrcs = [];
        const img = {
            dataset,
            get src() { return attrs.get('src') || ''; },
            set src(v) {
                const s = String(v);
                assignedSrcs.push(s);
                attrs.set('src', s);
            },
            getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
            setAttribute(k, v) { attrs.set(k, String(v)); },
            removeAttribute(k) { attrs.delete(k); },
            addEventListener(type, fn) {
                if (!listeners.has(type)) listeners.set(type, new Set());
                listeners.get(type).add(fn);
            },
            removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
            dispatch(type) { for (const fn of [...(listeners.get(type) || [])]) fn({ target: img }); },
            assignedSrcs,
        };
        return img;
    };

    const badValues = [
        'javascript:alert(1)',
        'https://evil.example/x.png',
        '/user/images/a.png"><script>alert(1)</script>',
        '/user/images/../secrets.json',
    ];

    for (const bad of badValues) {
        const imgDisable = makeMockImg(bad);
        vp.applyDisplayImageProxy(
            { clientWidth: 640, querySelectorAll: () => [imgDisable] },
            { prefs: { displayImageProxy: 'off' }, origin },
        );
        assert.deepEqual(imgDisable.assignedSrcs, [], `disable restore must reject ${bad}`);
        assert.equal(imgDisable.getAttribute('src'), proxyUrl);

        const imgErr = makeMockImg(bad);
        vp.applyDisplayImageProxy(
            { clientWidth: 640, querySelectorAll: () => [imgErr] },
            { prefs: { displayImageProxy: 'on' }, origin },
        );
        imgErr.dispatch('error');
        assert.deepEqual(imgErr.assignedSrcs, [], `error fallback must reject ${bad}`);
        assert.equal(imgErr.getAttribute('src'), proxyUrl);
    }
});

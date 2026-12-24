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

test('V14-5a GPU CSS: clears root translateZ(0)/perspective under st-smooth-gpu without stripping #chat text-shadow outside #st_sb_gpu_lite', () => {
    const css = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/style.css'), 'utf8');

    const rootResetMatch = css.match(/html\.st-smooth-gpu\s*\{([^}]*)\}/);
    assert.ok(rootResetMatch, 'html.st-smooth-gpu root reset block must exist in style.css');
    const rootBlock = rootResetMatch[1];
    assert.match(rootBlock, /-webkit-transform:\s*none\s*(!important)?\s*;/);
    assert.match(rootBlock, /-webkit-backface-visibility:\s*visible\s*(!important)?\s*;/);
    assert.match(rootBlock, /-webkit-perspective:\s*none\s*(!important)?\s*;/);

    // Ensure no unconditional html.st-smooth-gpu rule strips #chat text-shadow
    const smoothGpuRules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
        .filter((m) => m[1].includes('html.st-smooth-gpu') && /text-shadow:\s*none/i.test(m[2]));
    for (const [, selector] of smoothGpuRules) {
        const touchesChat = /#chat\b/.test(selector);
        if (touchesChat) {
            assert.match(
                selector,
                /--shadowWidth:\s*0/,
                `html.st-smooth-gpu must NOT force-strip #chat text-shadow without --shadowWidth: 0 (found: ${selector.trim()})`,
            );
            assert.equal(
                /\[style\*=["']--shadowWidth:\s*0["']\]/.test(selector),
                false,
                'Attribute selector must guard against matching --shadowWidth: 0.5',
            );
        }
    }

    // Must still have at least one --shadowWidth: 0 rule for #chat
    assert.equal(
        smoothGpuRules.some(([selector]) => /#chat\b/.test(selector) && /--shadowWidth:\s*0/.test(selector)),
        true,
        'style.css must suppress #chat text-shadow when --shadowWidth is 0',
    );

    // #st_sb_gpu_lite (html.st-mobile-lite) retains opt-in #chat text-shadow suppression
    assert.match(css, /html\.st-mobile-lite\s+#chat\s+\.mes\s*\*[\s\S]*?text-shadow:\s*none\s*!important/);

    // Line-count guardrails remain respected
    const indexLines = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    const patcherLines = fs.readFileSync(path.join(REPO_ROOT, 'modules/patcher.mjs'), 'utf8').split(/\r?\n/).length;
    assert.ok(indexLines < 650, `index.js must stay < 650 lines (got ${indexLines})`);
    assert.ok(patcherLines < 600, `patcher.mjs must stay < 600 lines (got ${patcherLines})`);
});

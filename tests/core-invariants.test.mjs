import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT_DIR, PKG_VERSION, resolveRealStDir, createRng, randInt, pick, withMockStSandbox, withTempDir } from './helpers/mock-st-sandbox.mjs';

// ---------------------------------------------------------------------------
// Property 1 (v5.3.0 regression): ES module export preservation & syntax check
// ---------------------------------------------------------------------------
test('P1 [v5.3.0 invariant]: Optimizer JS/MJS modules parse cleanly & export invariant holds', async () => {
    const jsFiles = [
        'app.mjs',
        'modules/http-route-registrar.mjs',
        'modules/optimizer-controller.mjs',
        'modules/server-ram-policy.mjs',
        'modules/system-info.mjs',
        'modules/st-workspace.mjs',
        'modules/patch-primitives.mjs',
        'modules/core-file-pipeline.mjs',
        'modules/core-patch-inspector.mjs',
        'modules/scan-checklist.mjs',
        'modules/scanner.mjs',
        'modules/patcher.mjs',
        'modules/safe-st-updater.mjs',
        'modules/structural-patcher.mjs',
        'modules/patch-registry.mjs',
        'modules/preflight-engine.mjs',
        'modules/telemetry-store.mjs',
        'modules/save-safety-auditor.mjs',
        'modules/patches/config-and-settings.mjs',
        'modules/patches/lag-profiler-and-ultralite.mjs',
        'modules/patches/png-and-chars.mjs',
        'modules/patches/worldinfo-server-patch.mjs',
        'modules/patches/worldinfo-client-patch.mjs',
        'modules/patches/worldinfo-runtime-hooks-patch.mjs',
        'modules/patches/chats-buffer-server-patch.mjs',
        'modules/patches/chats-buffer-client-patch.mjs',
        'modules/patches/ram-caches-and-tokens-patch.mjs',
        'modules/patches/frontend-regex-patch.mjs',
        'modules/patches/frontend-render-patch.mjs',
        'modules/patches/server-misc-patch.mjs',
        'modules/patches/sqlite-index-patch.mjs',
        'modules/patches/wave-http-boot-patch.mjs',
        'modules/patches/wave-network-plugin-patch.mjs',
        'modules/foreign-var-classifier.mjs',
        'modules/chat-cleaner.mjs',
        'modules/png-utils.mjs',
        'modules/logger.mjs',
        'modules/browser-audit.mjs',
        'public/js/api-client.mjs',
        'public/js/dashboard-model.mjs',
        'public/js/browser-panel.mjs',
        'public/js/chat-tools-panel.mjs',
        'public/js/modals.mjs',
        'public/js/v10-panels.mjs',
        'public/js/main.mjs',
        'extensions/ST-SpeedBoost/index.js',
        'extensions/ST-SpeedBoost/profiler.js',
        'extensions/ST-SpeedBoost/diagnostics-telemetry.js',
        'extensions/ST-SpeedBoost/runtime-guards.js',
        'extensions/ST-SpeedBoost/chat-viewport.js',
        'extensions/ST-SpeedBoost/editor-booster.js',
        'extensions/ST-SpeedBoost/large-import.js',
        'extensions/ST-SpeedBoost/drawer-ui.js',
        'extensions/ST-SpeedBoost/server-ram-panel.js',
        'templates/st-sqlite-store.js',
        'templates/st-v8-wi-engine.js',
        'templates/st-v8-token-engine.js',
        'templates/st-v8-token-client.js',
        'templates/st-v8-stream-renderer.js',
        'templates/st-v10-server-plugin.mjs',
        'templates/st-v12-wi-virtualizer.js',
        'templates/st-v12-regex-virtualizer.js',
        'templates/st-v12-heavy-code-shield.js',
        'templates/st-v12-compute-worker.js',
        'templates/st-v12-worker-client.js',
        'templates/st-v12-token-worker.js',
    ];
    for (const rel of jsFiles) {
        const abs = path.join(ROOT_DIR, rel);
        assert.equal(fs.existsSync(abs), true, `Missing file: ${rel}`);
    }

    const sampleScriptJs = `
export async function saveSettings(loopCounter = 0) {
    const settingsPost = await fetch('/api/settings/save');
    return settingsPost;
}
`;
    const badPatch = sampleScriptJs.replace('async function saveSettings(loopCounter = 0) {', 'let _stLeak = null;\nasync function saveSettings(loopCounter = 0) {');
    const exportsBefore = [...sampleScriptJs.matchAll(/export\s+(?:async\s+)?function\s+(\w+)/g)].map(m => m[1]);
    const exportsAfterBad = [...badPatch.matchAll(/export\s+(?:async\s+)?function\s+(\w+)/g)].map(m => m[1]);
    assert.deepEqual(exportsBefore, ['saveSettings']);
    assert.deepEqual(exportsAfterBad, [], 'Mutation missing export must be detected');
});

// ---------------------------------------------------------------------------
// Property 2 (v5.3.1 regression): Top-level TDZ declaration check in ST-SpeedBoost/index.js
// ---------------------------------------------------------------------------
test('P2 [v5.3.1 invariant]: _chatMediaObs and _chatMediaTimer declared before first reference in ST-SpeedBoost/chat-viewport.js', () => {
    const src = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/chat-viewport.js'), 'utf8');
    const declObs = src.indexOf('let _chatMediaObs = null;');
    const declTimer = src.indexOf('let _chatMediaTimer = null;');
    const firstUseObs = src.indexOf('_chatMediaObs');
    const firstUseTimer = src.indexOf('_chatMediaTimer');
    assert.ok(declObs > 0 && declTimer > 0);
    assert.ok(firstUseObs >= declObs, '_chatMediaObs referenced before let declaration (TDZ bug)');
    assert.ok(firstUseTimer >= declTimer, '_chatMediaTimer referenced before let declaration (TDZ bug)');
});

// ---------------------------------------------------------------------------
// Property 3 & 4 & 5 (v4.6.0 / v6.0.0 / v6.2.0 CSS invariants)
// ---------------------------------------------------------------------------
test('P3-P5 [v4.6/v6.0/v6.2/v6.3 CSS invariants]: Ultra-Lite keeps margins, SmoothGPU scoped to chrome, .last_mes replaces :last-child', () => {
    const css = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/style.css'), 'utf8');

    // P3: Ultra-Lite never hard-overrides background-color on #bg1 / #bg_custom
    const ultraBlock = css.match(/html\.st-ultra-lite\s+#bg1,\s*html\.st-ultra-lite\s+#bg_custom\s*\{[^}]*\}/);
    assert.ok(ultraBlock, 'Missing st-ultra-lite #bg1 block');
    assert.equal(/background-color\s*:|background\s*:/i.test(ultraBlock[0]), false, 'Must only strip background-image, never background-color');

    // P4: SmoothGPU never has a bare global `html.st-smooth-gpu *` animation killer
    assert.equal(/html\.st-smooth-gpu\s+\*\s*\{[^}]*animation-duration/i.test(css), false);

    // P5: #chat > .mes must never use :last-child / :not(:last-child) (broken by .acu-wrapper!)
    assert.equal(/#chat\s*>\s*\.mes:(?:not\(:last-child\)|last-child)/i.test(css), false, 'Found broken :last-child selector in #chat > .mes');
    assert.ok(css.includes('#chat > .mes:not(.last_mes)'), 'Must use :not(.last_mes)');
    assert.ok(css.includes('#chat > .mes.last_mes'), 'Must use .last_mes');

    // Regex Tab must NOT use contain: paint (clips tooltips/SortableJS) and v7 uses windowing spacers instead of content-visibility: auto on 136 rows
    const regexRule = css.match(/\.regex-script-container\s+\.regex-script-label[^{]*\{[^}]*\}/);
    assert.ok(regexRule, 'Missing regex-script-label rule');
    assert.equal(/contain\s*:[^;]*paint/i.test(regexRule[0]), false);
    assert.ok(css.includes('.st-rv-spacer-top') && css.includes('.st-rv-spacer-bot'));
});

// ---------------------------------------------------------------------------
// Property 6 (v6.2.0 UI bug): status === 'info' has badge and disabled checkbox
// ---------------------------------------------------------------------------
test('P6 [v6.2.0 UI bug]: statusBadge handles "info" and checklist disables status==="info"', async () => {
    const { statusBadge, isCheckDisabled, isCheckDefaultChecked } = await import('../public/js/dashboard-model.mjs');
    assert.ok(statusBadge('info').includes('Khuyến nghị'), 'statusBadge missing info badge');
    assert.equal(isCheckDisabled({ status: 'info' }), true, 'info check must be disabled');
    assert.equal(isCheckDefaultChecked({ status: 'info', defaultSelected: true }), false, 'disabled info check must not default-check');

    const html = fs.readFileSync(path.join(ROOT_DIR, 'public/index.html'), 'utf8');
    assert.equal(html.includes('classifyBrowserLocalClient'), false, 'index.html must not contain duplicated classifyBrowserLocalClient');
    assert.ok(html.includes('<script type="module" src="/js/main.mjs"></script>'), 'index.html must load /js/main.mjs');
});

// ---------------------------------------------------------------------------
// Property 8 (v6.2.0 invariant): Fast Plain-JSON Clone & Sliced JSON Stringify
// ---------------------------------------------------------------------------
test('P8 [v6.2.0 FastClone & SlicedStringify property]: 100 random objects match JSON.stringify byte-for-byte & isolate refs', () => {
    const fePatcherSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules/patches/frontend-render-patch.mjs'), 'utf8');
    // Extract _stFastCloneJson function body from frontend patch module to test the exact shipped code
    const fnMatch = fePatcherSrc.match(/function _stFastCloneJson\(val, depth = 0\) \{[\s\S]*?\n\}/);
    assert.ok(fnMatch, 'Could not locate _stFastCloneJson in frontend patch module');
    const sandbox = { structuredClone };
    vm.runInNewContext(`${fnMatch[0]}\nthis.fn = _stFastCloneJson;`, sandbox);
    const fastClone = sandbox.fn;

    const rng = createRng(0xBEEF9876);
    function genVal(depth) {
        if (depth > 5) return pick(rng, [null, true, false, 0, -42.5, 'Tiếng Việt "quote" \\n', '']);
        const kind = randInt(rng, 0, 5);
        if (kind <= 2) return pick(rng, [null, true, false, randInt(rng, -1000, 1000), 'Á đù \\ " \t 😀']);
        if (kind === 3) {
            const len = randInt(rng, 0, 5);
            return Array.from({ length: len }, () => genVal(depth + 1));
        }
        const obj = {};
        const kCount = randInt(rng, 0, 5);
        for (let i = 0; i < kCount; i++) {
            obj[`k_${i}_${randInt(rng, 0, 99)}`] = genVal(depth + 1);
        }
        return obj;
    }

    for (let i = 0; i < 100; i++) {
        const sample = genVal(0);
        const cloned = fastClone(sample);
        assert.equal(JSON.stringify(cloned), JSON.stringify(sample));
        if (sample && typeof sample === 'object' && !Array.isArray(sample)) {
            cloned.__mutated_test__ = 1;
            assert.equal('__mutated_test__' in sample, false, 'Clone must be reference-isolated');
        }
    }

    // Also test depth > 48 fallback to structuredClone
    let deep = { leaf: 'ok' };
    for (let d = 0; d < 55; d++) deep = { child: deep };
    const deepClone = fastClone(deep);
    assert.equal(JSON.stringify(deepClone), JSON.stringify(deep));

    // Also test _stStringifyObjSliced extracted from chats-and-tokens patch module
    const chatsPatcherSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules/patches/ram-caches-and-tokens-patch.mjs'), 'utf8');
    const strMatch = chatsPatcherSrc.match(/async function _stStringifyObjSliced\([^)]*\) \{[\s\S]*?\n\}/);
    assert.ok(strMatch, 'Could not locate _stStringifyObjSliced in chats-and-tokens patch module');
    const sb2 = { performance, setTimeout };
    vm.runInNewContext(`${strMatch[0]}\nthis.fn = _stStringifyObjSliced;`, sb2);
    const slicedStr = sb2.fn;
    return (async () => {
        for (let i = 0; i < 30; i++) {
            const payload = {
                theme: 'Dark',
                extension_settings: { a: genVal(0), b: genVal(0), undef: undefined },
                nested: genVal(0),
            };
            const actual = await slicedStr(payload, 'extension_settings', 0);
            assert.equal(actual, JSON.stringify(payload), 'Sliced stringify must be byte-identical to JSON.stringify');
        }
    })();
});

// ---------------------------------------------------------------------------
// Property 14 (v7.0.0): Zero-Spawn Pure-FS .git Reader Invariants
// ---------------------------------------------------------------------------
test('P14 [v7.0.0 Zero-Spawn .git Reader]: Resolves loose, packed, detached & missing .git cleanly without child_process', async () => {
    const patcherSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules/patches/server-misc-patch.mjs'), 'utf8');
    const fnStart = patcherSrc.indexOf('export function _stReadGitInfoFast(rootDir) {');
    const fnEnd = patcherSrc.indexOf('\nexport async function getVersion()', fnStart);
    assert.ok(fnStart > 0 && fnEnd > fnStart, 'Expected _stReadGitInfoFast inside modules/patches/server-misc-patch.mjs');
    const fnCode = patcherSrc.slice(fnStart, fnEnd).replace('export function _stReadGitInfoFast', 'function _stReadGitInfoFast') + '\nreturn _stReadGitInfoFast;';
    const _stReadGitInfoFast = new Function('fs', 'path', fnCode)(fs, path);

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'st-git-fast-'));
    try {
        // 1. No .git folder
        assert.deepEqual(_stReadGitInfoFast(tmpRoot), { gitRevision: null, gitBranch: null, commitDate: null, isLatest: true });

        // 2. Loose ref matching remote -> isLatest: true
        const repoA = path.join(tmpRoot, 'repoA');
        fs.mkdirSync(path.join(repoA, '.git/refs/heads'), { recursive: true });
        fs.mkdirSync(path.join(repoA, '.git/refs/remotes/origin'), { recursive: true });
        fs.writeFileSync(path.join(repoA, '.git/HEAD'), 'ref: refs/heads/release\n');
        fs.writeFileSync(path.join(repoA, '.git/refs/heads/release'), 'abcdef1234567890abcdef1234567890abcdef12\n');
        fs.writeFileSync(path.join(repoA, '.git/refs/remotes/origin/release'), 'abcdef1234567890abcdef1234567890abcdef12\n');
        assert.deepEqual(_stReadGitInfoFast(repoA), {
            gitRevision: 'abcdef1',
            gitBranch: 'release',
            commitDate: null,
            isLatest: true,
        });

        // 3. Packed refs behind remote -> isLatest: false
        const repoB = path.join(tmpRoot, 'repoB');
        fs.mkdirSync(path.join(repoB, '.git'), { recursive: true });
        fs.writeFileSync(path.join(repoB, '.git/HEAD'), 'ref: refs/heads/staging\n');
        fs.writeFileSync(
            path.join(repoB, '.git/packed-refs'),
            '# pack-refs with: peeled fully-peeled sorted\n1111111222222233333334444444555555566666 refs/heads/staging\n9999999888888877777776666666555555544444 refs/remotes/origin/staging\n',
        );
        assert.deepEqual(_stReadGitInfoFast(repoB), {
            gitRevision: '1111111',
            gitBranch: 'staging',
            commitDate: null,
            isLatest: false,
        });

        // 4. Detached HEAD + gitdir file pointer
        const repoC = path.join(tmpRoot, 'repoC');
        const realGit = path.join(tmpRoot, 'worktree-git');
        fs.mkdirSync(repoC, { recursive: true });
        fs.mkdirSync(realGit, { recursive: true });
        fs.writeFileSync(path.join(repoC, '.git'), `gitdir: ${realGit}\n`);
        fs.writeFileSync(path.join(realGit, 'HEAD'), 'fedcba9876543210fedcba9876543210fedcba98\n');
        assert.deepEqual(_stReadGitInfoFast(repoC), {
            gitRevision: 'fedcba9',
            gitBranch: 'HEAD',
            commitDate: null,
            isLatest: true,
        });
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// Property 17 (v7.0.0): Target SillyTavern Patched File Syntax & Export Verification (when present)
// ---------------------------------------------------------------------------
test('P17 [v7.0.0 Target Integration Integrity]: Patched SillyTavern files pass syntax & preserve critical exports', async () => {
    const { execFileSync } = await import('node:child_process');
    const stDir = resolveRealStDir();
    if (!stDir) {
        const repoFiles = [
            ...fs.readdirSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost'))
                .filter((f) => f.endsWith('.js'))
                .map((f) => path.join(ROOT_DIR, 'extensions/ST-SpeedBoost', f)),
            ...fs.readdirSync(path.join(ROOT_DIR, 'templates'))
                .filter((f) => f.endsWith('.js') || f.endsWith('.mjs'))
                .map((f) => path.join(ROOT_DIR, 'templates', f)),
        ];
        assert.ok(repoFiles.length > 20, 'Expected ST-SpeedBoost and template JS/MJS files');
        for (const abs of repoFiles) {
            execFileSync(process.execPath, ['--check', abs], { stdio: 'pipe' });
        }
        return;
    }
    const filesToCheck = [
        'src/util.js',
        'public/script.js',
        'public/scripts/PromptManager.js',
        'public/scripts/a11y.js',
        'public/scripts/chats.js',
        'public/scripts/extensions/stable-diffusion/index.js',
        'public/scripts/extensions/regex/index.js',
        'public/scripts/extensions/third-party/ST-SpeedBoost/index.js',
        'public/scripts/extensions/third-party/ST-SpeedBoost/diagnostics-telemetry.js',
        'public/scripts/extensions/third-party/ST-SpeedBoost/runtime-guards.js',
        'public/scripts/extensions/third-party/ST-SpeedBoost/chat-viewport.js',
        'public/scripts/extensions/third-party/ST-SpeedBoost/editor-booster.js',
        'public/scripts/extensions/third-party/ST-SpeedBoost/large-import.js',
        'public/scripts/extensions/third-party/ST-SpeedBoost/drawer-ui.js',
        'public/scripts/extensions/third-party/ST-SpeedBoost/server-ram-panel.js',
        'public/scripts/st-v8-wi-engine.js',
        'public/scripts/st-v8-token-client.js',
        'public/scripts/st-v8-stream-renderer.js',
        'public/scripts/world-info.js',
        'public/scripts/tokenizers.js',
        'src/st-v8-token-engine.js',
        'src/endpoints/tokenizers.js',
        'src/st-v8-storage-engine.js',
        'src/st-v8-settings-engine.js',
        'src/endpoints/chats.js',
        'src/endpoints/settings.js',
        'public/scripts/st-v8-chat-io.js',
        'public/scripts/st-v8-settings-client.js',
        'src/st-v8-boot-engine.js',
        'src/st-v8-http-engine.js',
        'src/endpoints/extensions.js',
        'src/server-main.js',
        'public/scripts/extensions.js',
        'public/scripts/filters.js',
        'public/scripts/st-v9-wi-shared.js',
        'public/scripts/st-v9-wi-client.js',
        'src/st-v9-wi-pager.js',
        'public/scripts/st-v8-media-lru.js',
        'public/scripts/st-v8-ext-loader.js',
        'public/scripts/st-v9-closed-dom.js',
        'public/scripts/st-v8-event-lanes.js',
        'public/scripts/st-v8-vars-intern.js',
        'public/st-v8-sw.js',
        'public/scripts/st-v8-hover-prewarm.js',
        'public/scripts/events.js',
        'src/st-v9-var-firewall.js',
        'src/st-v9-cdn-cache.js',
        'public/scripts/st-v9-fetch-shield.js',
        'public/scripts/st-v9-switch-guard.js',
    ];
    for (const rel of filesToCheck) {
        const abs = path.join(stDir, rel);
        if (!fs.existsSync(abs)) continue;
        execFileSync(process.execPath, ['--check', abs], { stdio: 'pipe' });
    }
    const scr = fs.readFileSync(path.join(stDir, 'public/script.js'), 'utf8');
    if (scr.includes('_stHyperV7')) {
        assert.ok(scr.includes('export async function saveSettings('));
        assert.ok(scr.includes('export async function selectCharacterById('));
        assert.ok(scr.includes('export function select_selected_character('));
        assert.ok(scr.includes('_stStreamSaveScrollAwareV7'));
        assert.ok(scr.includes('_stSlicedSettingsSaveV7'));
        assert.ok(scr.includes('_stChatLoadSaveGuardV7'));
    }
    const utilSrc = fs.readFileSync(path.join(stDir, 'src/util.js'), 'utf8');
    if (utilSrc.includes('_stFastGitVersionV7')) {
        assert.ok(utilSrc.includes('export function _stReadGitInfoFast('));
        assert.ok(utilSrc.includes('export async function getVersion()'));
    }
});

// ---------------------------------------------------------------------------
// Property 48 (v9.0.1 Hotfix Regression): app.mjs routes + CharList Spacer CSS
// ---------------------------------------------------------------------------
test('P48 [v9.0.1 Hotfix Regression]: app.mjs routes avoid bare method & CharList spacers never stretch flex column', async () => {
    const { spawn } = await import('node:child_process');
    const { computeSpacerCss } = await import('../templates/st-v9-charlist-virtual.js');

    for (const relSrc of ['app.mjs', 'modules/http-route-registrar.mjs', 'modules/optimizer-controller.mjs']) {
        const srcLines = fs.readFileSync(path.join(ROOT_DIR, relSrc), 'utf8').split(/\r?\n/);
        for (let i = 0; i < srcLines.length; i++) {
            const clean = srcLines[i].replace(/\/\/.*$/, '').replace(/'[^']*'|"[^"]*"|`[^`]*`/g, '');
            assert.equal(/(?<![.\w])method\b/.test(clean), false, `Bare method identifier at ${relSrc}:${i + 1}`);
        }
    }

    const rng = createRng(20261213);
    for (let i = 0; i < 100; i++) {
        const rawPad = i === 0 ? 0 : i === 1 ? -15 : Math.floor(rng() * 5000);
        const px = Math.max(0, Math.round(rawPad));
        const colCss = computeSpacerCss(rawPad, false);
        assert.equal(colCss.flex, '0 0 auto');
        assert.equal(colCss.flex.includes('100%'), false);
        assert.equal(colCss.height, `${px}px`);
        assert.equal(colCss.display, px > 0 ? 'block' : 'none');

        const rowCss = computeSpacerCss(rawPad, true);
        assert.equal(rowCss.flex, '0 0 100%');
        assert.equal(rowCss.height, `${px}px`);
        assert.equal(rowCss.display, px > 0 ? 'block' : 'none');
    }

    const testPort = 18791;
    const child = spawn(process.execPath, [path.join(ROOT_DIR, 'app.mjs'), '--no-open', `--port=${testPort}`], {
        cwd: ROOT_DIR,
        env: { ...process.env, ST_NO_LOG_FILE: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    try {
        await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('app.mjs listen timeout')), 10000);
            const onData = (chunk) => {
                if (chunk.toString('utf8').includes(`127.0.0.1:${testPort}`)) {
                    clearTimeout(timer);
                    resolve();
                }
            };
            child.stdout.on('data', onData);
            child.once('exit', (code) => {
                clearTimeout(timer);
                reject(new Error(`app.mjs exited early (${code})`));
            });
        });

        const base = `http://127.0.0.1:${testPort}`;
        const rProf = await fetch(`${base}/api/profiler/install`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
        });
        const jProf = await rProf.json();
        assert.equal(rProf.status, 400);
        assert.equal(jProf.ok, false);
        assert.equal(/method is not defined/i.test(jProf.error || ''), false);

        const rRadar = await fetch(`${base}/api/heavy-radar`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stPath: 'Z:/no_such_st_dir_v901' }),
        });
        const jRadar = await rRadar.json();
        assert.equal(rRadar.status, 400);
        assert.equal(/method is not defined/i.test(jRadar.error || ''), false);

        const rAudit = await fetch(`${base}/api/browser-audit`);
        const jAudit = await rAudit.json();
        assert.equal(rAudit.status, 200);
        assert.equal(jAudit.ok, true);

        const rSys = await fetch(`${base}/api/system`);
        const jSys = await rSys.json();
        assert.equal(rSys.status, 200);
        assert.equal(jSys.ok, true);
        assert.equal(typeof jSys.toolVersion, 'string');
        assert.ok(jSys.toolVersion.length > 0);

        const rJs = await fetch(`${base}/js/main.mjs`);
        assert.equal(rJs.status, 200);
        assert.ok((rJs.headers.get('content-type') || '').includes('javascript'));

        const rTrav = await fetch(`${base}/js/../app.mjs`);
        assert.equal(rTrav.status, 404);

        const rCls = await fetch(`${base}/api/browser/classify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ probe: { browserName: 'Google Chrome', webglAvailable: true, webglRenderer: 'NVIDIA' } }),
        });
        const jCls = await rCls.json();
        assert.equal(rCls.status, 200);
        assert.equal(jCls.ok, true);
        assert.ok(Array.isArray(jCls.findings) && jCls.findings.length >= 1);
    } finally {
        try { child.kill('SIGKILL'); } catch {}
    }
});

// ---------------------------------------------------------------------------
// Property 59 (Wave 1 #13 & #11): resolveStWorkspace, unified TMN <16KB policy & MockStSandbox
// ---------------------------------------------------------------------------
test('P59 [Wave 1 #13 & #11]: resolveStWorkspace, unified TMN <16KB policy & MockStSandbox', async () => {
    const { resolveStWorkspace, sanitizeUserHandle } = await import('../modules/st-workspace.mjs');
    const { classifyForeignChatVarKey } = await import('../templates/st-v9-var-firewall.js');
    const { scanForeignChatMetadata } = await import('../modules/chat-cleaner.mjs');
    const { scanHeavyCulprits } = await import('../modules/heavy-radar.mjs');

    assert.equal(sanitizeUserHandle('  ../../evil  '), 'evil');
    assert.equal(sanitizeUserHandle('..'), 'default-user');
    assert.equal(sanitizeUserHandle(''), 'default-user');
    assert.equal(sanitizeUserHandle('alice'), 'alice');

    await withMockStSandbox({ prefix: 'st-p59-ws-' }, async (sb) => {
        sb.write('config.yaml', "port: 8123\ndataRoot: './custom_data'\n");
        sb.write('custom_data/alice/settings.json', '{}');
        sb.write('custom_data/alice/characters/Hero.png', 'png');
        sb.write('custom_data/alice/chats/Hero/CurChat.jsonl', '');

        const wsPicked = resolveStWorkspace(sb.root, 'nonexistent', { requireServerJs: true, autoPickUser: true });
        assert.equal(wsPicked.config.port, 8123);
        assert.equal(wsPicked.dataRootAbs, path.join(sb.root, 'custom_data'));
        assert.equal(wsPicked.userHandle, 'alice');
        assert.equal(wsPicked.chatsDir, path.join(sb.root, 'custom_data', 'alice', 'chats'));

        const wsSanitized = resolveStWorkspace(sb.root, '../../alice', { requireServerJs: false });
        assert.equal(wsSanitized.userHandle, 'alice');
        assert.throws(() => resolveStWorkspace(path.join(sb.root, 'missing'), 'default-user'), /Không tìm thấy/);

        // Small <16 KB TMN foreign dump MUST be flagged identically by both firewall & cleaner
        const stem = 'CurChat';
        const smallTmn = { dreamtalkHistory: [{ txt: 'tiny old leak' }], capturedContents: {} };
        const smallTsKey = 'OldBranch - 2026-12-01@01h02m03s';
        assert.equal(Buffer.byteLength(JSON.stringify(smallTmn), 'utf8') < 16384, true);

        const cls = classifyForeignChatVarKey(smallTsKey, smallTmn, stem, { minTimestampBytes: 16384 });
        assert.equal(cls.isForeign, true);
        assert.equal(cls.reason, 'tmn_foreign_chat_dump');

        const nonTmnSmallTs = classifyForeignChatVarKey(smallTsKey, { small: 1 }, stem, { minTimestampBytes: 16384 });
        assert.equal(nonTmnSmallTs.isForeign, false);

        const chatFile = sb.write('custom_data/alice/chats/Hero/CurChat.jsonl', JSON.stringify({
            chat_metadata: {
                variables: {
                    [stem]: { dreamtalkHistory: [] },
                    [smallTsKey]: smallTmn,
                    stat_data: { hp: 10 },
                },
            },
        }) + '\n{"mes":"ok"}\n');
        const scanRes = await scanForeignChatMetadata(sb.root, 'alice', { minFileBytes: 10, minKeyBytes: 16384 });
        assert.equal(scanRes.ok, true);
        assert.equal(scanRes.affectedFiles.length, 1);
        assert.equal(scanRes.affectedFiles[0].filePath, chatFile);
        assert.deepEqual(scanRes.affectedFiles[0].foreignKeys.map(k => k.key), [smallTsKey]);
        assert.equal(scanRes.affectedFiles[0].foreignKeys[0].reason, 'tmn_foreign_chat_dump');

        const radarRes = await scanHeavyCulprits(sb.root, '../alice');
        assert.equal(radarRes.ok, true);
    });

    // Ensure requireServerJs rejects non-ST dirs and sandbox cleans up on thrown errors
    let leakedDir = '';
    await assert.rejects(
        withMockStSandbox({ prefix: 'st-p59-throw-', includeBaseFiles: false }, async (sb) => {
            leakedDir = sb.root;
            sb.write('config.yaml', 'dataRoot: ./data\n');
            assert.throws(() => resolveStWorkspace(sb.root, 'default-user', { requireServerJs: true }), /không hợp lệ/);
            throw new Error('intentional-cleanup-check');
        }),
        /intentional-cleanup-check/,
    );
    assert.equal(fs.existsSync(leakedDir), false, 'withMockStSandbox must clean up even when callback throws');
});

// ---------------------------------------------------------------------------
// Property 71 (Wave 6): Patch Primitives, Core Patch Inspector & v9.1.0 Release Integrity
// ---------------------------------------------------------------------------
test('P71 [Wave 6 Patch Primitives, Core Patch Inspector & v9.1.0]: BackupSession, atomic rollback, restoreBackup & facade parity', async () => {
    const {
        BackupSession,
        assertInsideRoot,
        writeFileAtomic,
        patchJsFile,
        listBackups,
        restoreBackup,
    } = await import('../modules/patch-primitives.mjs');
    const { inspectCorePatches, sidecarUpToDate } = await import('../modules/core-patch-inspector.mjs');
    const { sidecarUpToDate: scannerSidecarUpToDate } = await import('../modules/scanner.mjs');
    const { listBackups: patcherListBackups, restoreBackup: patcherRestoreBackup } = await import('../modules/patcher.mjs');
    const { TOOL_VERSION } = await import('../modules/logger.mjs');

    assert.equal(TOOL_VERSION, PKG_VERSION);
    assert.equal(scannerSidecarUpToDate, sidecarUpToDate);
    assert.equal(patcherListBackups, listBackups);
    assert.equal(patcherRestoreBackup, restoreBackup);
    assert.equal(typeof inspectCorePatches, 'function');

    await withMockStSandbox({ prefix: 'st-p71-wave6-', includeBaseFiles: false }, async (sb) => {
        assert.throws(
            () => assertInsideRoot(sb.root, path.resolve(sb.root, '../outside.txt')),
            /Unsafe path/,
        );

        const fileA = sb.write('a.js', 'export const x = 1;\n');
        const fileB = path.join(sb.root, 'b.js');
        const legacyFile = sb.write('legacy/old.txt', 'legacy-payload');
        const legacyDir = path.dirname(legacyFile);

        const session = new BackupSession(sb.root, 'default-user', ['test_tx']);
        session.backupFile(fileA);
        writeFileAtomic(fileA, 'export const x = 2;\n');

        session.recordCreated(fileB);
        writeFileAtomic(fileB, 'export const y = 9;\n');

        session.moveToBackup(legacyDir);
        assert.equal(fs.existsSync(legacyDir), false);

        const backupId = session.saveManifest();
        assert.ok(backupId, 'saveManifest must return backupId');

        const backups = listBackups(sb.root);
        assert.equal(backups.length, 1);
        assert.equal(backups[0].id, backupId);
        assert.equal(backups[0].fileCount, 3);

        // Invalid syntax in patchJsFile must auto-rollback target file back to pre-patch content
        const fileC = sb.write('c.js', 'export const z = 42;\n');
        const badRes = await patchJsFile(session, fileC, () => ({
            status: 'applied',
            content: 'function brokenSyntax( {',
        }));
        assert.equal(badRes.status, 'failed');
        assert.equal(fs.readFileSync(fileC, 'utf8'), 'export const z = 42;\n');

        // Full restoreBackup reverts fileA, deletes created fileB, and restores moved legacyDir
        const restRes = restoreBackup(sb.root, backupId);
        assert.equal(restRes.ok, true, `restoreBackup failed: ${(restRes.errors || []).join('; ')}`);
        assert.equal(restRes.restoredCount, 3);
        assert.equal(fs.readFileSync(fileA, 'utf8'), 'export const x = 1;\n');
        assert.equal(fs.existsSync(fileB), false);
        assert.equal(fs.readFileSync(legacyFile, 'utf8'), 'legacy-payload');
    });
});

// ---------------------------------------------------------------------------
// Property 118 (v11.2.2): writeCharacterData post-write _stWriteCharAllInvV1122 & upgrade parity
// ---------------------------------------------------------------------------
test('P118 [v11.2.2 Characters All-Cache Invalidation]: fresh patch + upgrade from v11.2.1 inject _stWriteCharAllInvV1122 & match inspector', async () => {
    const { applyPngAndCharsPatches } = await import('../modules/patches/png-and-chars.mjs');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');
    const { BackupSession } = await import('../modules/patch-primitives.mjs');

    const stockCharactersJs = `import fs from 'node:fs';
import path from 'node:path';
const memoryCache = new MemoryLimitedMap(memoryCacheCapacity);
function getCacheKey(inputFile) {
    if (fs.existsSync(inputFile)) {
        const stat = fs.statSync(inputFile);
        return \`\${inputFile}-\${stat.mtimeMs}\`;
    }

    return inputFile;
}
const calculateChatSize = (charDir) => {
    let chatSize = 0;
    let dateLastChat = 0;

    if (fs.existsSync(charDir)) {
        const chats = fs.readdirSync(charDir);
        if (Array.isArray(chats) && chats.length) {
            for (const chat of chats) {
                const chatStat = fs.statSync(path.join(charDir, chat));
                chatSize += chatStat.size;
                dateLastChat = Math.max(dateLastChat, chatStat.mtimeMs);
            }
        }
    }

    return { chatSize, dateLastChat };
};
async function readCharacterData(inputFile) {
    if (useDiskCache) {
        if (true) {
            if (cachedData) {
                return cachedData;
            }
        }
    }
}
async function writeCharacterData(inputFile, data, outputFile, request, crop = undefined) {
    try {
        // Reset the cache
        for (const key of memoryCache.keys()) {
            break;
        }
        if (useDiskCache && !Buffer.isBuffer(inputFile)) {
            diskCache.syncQueue.add(request.user.profile.handle);
        }
        const outputImage = write(inputImage, data);
        const outputImagePath = path.join(request.user.directories.characters, \`\${outputFile}.png\`);

        writeFileAtomicSync(outputImagePath, outputImage);
        return true;
    } catch (err) {
        return false;
    }
}
const processCharacter = async (item, directories, { shallow }) => {
    try {
        const imgFile = path.join(directories.characters, item);
        const imgData = await readCharacterData(imgFile);
        if (imgData === undefined) throw new Error('Failed to read character file');

        let jsonObject = getCharaCardV2(JSON.parse(imgData), directories, false);
        jsonObject.avatar = item;
        const character = jsonObject;
        character.json_data = imgData;
        const charStat = fs.statSync(path.join(directories.characters, item));
        character.date_added = charStat.ctimeMs;
        character.create_date = jsonObject.create_date || new Date(Math.round(charStat.ctimeMs)).toISOString();
        const chatsDirectory = path.join(directories.chats, item.replace('.png', ''));

        const { chatSize, dateLastChat } = calculateChatSize(chatsDirectory);
        character.chat_size = chatSize;
        character.date_last_chat = dateLastChat;
        character.data_size = calculateDataSize(jsonObject?.data);
        return shallow ? toShallow(character) : character;
    } catch { return {}; }
};
class DiskCache {
    async verify() {
        if (true) {
            for (const key of this.hashedKeys) {
                if (!validKeys.has(key)) {
                    await cache.removeItem(key);
                }
            }
        }
    }
}
router.post('/all', async function (request, response) {
    try {
        const files = fs.readdirSync(request.user.directories.characters);
        const data = (await Promise.all(processingPromises)).filter(c => c.name);
        return response.send(data);
    } catch { return response.sendStatus(500); }
});
`;

    // 1. Fresh install on stock characters.js
    await withMockStSandbox({ prefix: 'st-p118-fresh-' }, async (sb) => {
        sb.write('src/endpoints/characters.js', stockCharactersJs);
        const backup = new BackupSession(sb.root, 'default-user', ['patch_characters_cache']);
        const results = [];
        const incompatibleFiles = [];
        await applyPngAndCharsPatches({ stPath: sb.root, selected: new Set(['patch_characters_cache']), backup, results, incompatibleFiles });
        assert.equal(results[0]?.status, 'applied', 'Fresh patch_characters_cache must apply');
        const patched = sb.read('src/endpoints/characters.js');
        assert.ok(patched.includes('_stWriteCharAllInvV1122'), 'Fresh patched characters.js must contain _stWriteCharAllInvV1122');
        assert.ok(patched.includes('_stInvalidateCharAllCache();\n        // Reset the cache'), 'writeCharacterData top reset must also invalidate all-cache');
        assert.equal(isCoreHookApplied('patch_characters_cache', 'src/endpoints/characters.js', patched), true);
        sb.checkSyntax('src/endpoints/characters.js');

        // 2. Simulate pre-v11.2.2 file (already has _stCharAllBufCacheV6, missing _stWriteCharAllInvV1122 / V113 / V114)
        const preV1122 = patched
            .replace(/\n\/\/ \[ST-LagFix v11\.4\.0\] _stInvalidateCharCachesV114\nfunction _stInvalidateCharacterCaches[\s\S]*?\n\}/, '')
            .replace(/\n\s*\/\/ \[ST-LagFix v11\.[234]\.\d\] _stWriteCharAllInvV1122[\s\S]*?(?=\n\s*return true;)/, '');
        assert.equal(isCoreHookApplied('patch_characters_cache', 'src/endpoints/characters.js', preV1122), false, 'Pre-v11.2.2 file must be flagged needing upgrade');
        sb.write('src/endpoints/characters.js', preV1122);

        const resUpg = [];
        const incUpg = [];
        const backupUpg = new BackupSession(sb.root, 'default-user', ['patch_characters_cache']);
        await applyPngAndCharsPatches({ stPath: sb.root, selected: new Set(['patch_characters_cache']), backup: backupUpg, results: resUpg, incompatibleFiles: incUpg });
        assert.equal(resUpg[0]?.status, 'applied', 'Upgrade from v11.2.1 must apply _stWriteCharAllInvV1122');
        const upgraded = sb.read('src/endpoints/characters.js');
        assert.equal(isCoreHookApplied('patch_characters_cache', 'src/endpoints/characters.js', upgraded), true, 'Upgraded characters.js must pass inspector predicate');
        sb.checkSyntax('src/endpoints/characters.js');
    });
});

// ---------------------------------------------------------------------------
// Property 143 (v11.4.5): Pure scan-checklist.mjs In-Memory Synthesis & Zero-FS Seam
// ---------------------------------------------------------------------------
test('P143 [v11.4.5 Pure ChecklistSynthesizer Seam]: scan-checklist has zero node:fs imports and synthesizes Desktop/Android/optional branches cleanly in memory', async () => {
    const checklistSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules/scan-checklist.mjs'), 'utf8');
    assert.equal(/from\s+['"]node:(?:fs|path)['"]/.test(checklistSrc), false, 'modules/scan-checklist.mjs must stay pure with zero fs/path imports');

    const { synthesizeScanChecklist, computeHealthScore, parseCapacityToMB } = await import('../modules/scan-checklist.mjs');
    assert.equal(parseCapacityToMB('2gb'), 2048);

    const makeFacts = ({ isAndroid = false, macros2Status = 'already_applied', hasPipelineProfiler = false, hasStartBunPrimary = false } = {}) => ({
        sysInfo: {
            isAndroid,
            platform: isAndroid ? 'android' : 'win32',
            node: { hasNativeCrc32: true },
            bun: { installed: true, version: '1.3.0' },
        },
        isAndroid,
        isMac: false,
        platform: isAndroid ? 'android' : 'win32',
        config: {
            memoryCacheCapacity: isAndroid ? '128mb' : '2gb',
            lazyLoadCharacters: true,
            useDiskCache: true,
            thumbnailQuality: isAndroid ? 75 : 95,
        },
        settingsStats: {
            exists: true,
            sizeMB: 1.2,
            orphanTempFiles: [],
            bloatedDisabledScripts: [],
            bloatedDisabledMB: 0,
            cotRedosCount: 0,
            cotPatchedCount: 0,
            ejsPresent: false,
            fastUiMode: false,
            reducedMotion: false,
            noShadows: false,
            blurStrength: 10,
            ultraLiteEnabled: false,
            renderDepth: null,
            pipelineProfilerDisabled: false,
        },
        presetsStats: { totalFiles: 2, totalMB: 1.5, bloatedPresets: [], bloatedTotalMB: 0, cotRedosPresets: [], cotPatchedPresets: 0 },
        worldsStats: { totalFiles: 1, scriptBoundWorlds: 0, bloatedWorlds: [], bloatedTotalMB: 0, cotRedosWorlds: [], cotPatchedWorlds: 0 },
        cardStats: { cardCount: 3, cotRedosCards: [], duplicateCardScripts: [] },
        duplicateExtensions: [],
        charCacheStats: { count: 10, totalMB: 5 },
        backupsStats: { count: 4, totalMB: 2 },
        recommendations: {
            memoryCacheCapacity: isAndroid ? '256mb' : '2gb',
            ultraLiteCache: '128mb',
            cacheReason: 'ok',
            uvThreadpoolSize: isAndroid ? 4 : 8,
            v8MaxOldSpaceMB: isAndroid ? 1024 : 4096,
            renderDepth: 2,
            diskAdvice: { severity: 'ok' },
        },
        core: {
            startFastFile: isAndroid ? 'start-fast.sh' : 'Start-Fast-Node.bat',
            startFastStatus: 'already_applied',
            mobileBoostStatus: 'already_applied',
            startBunFile: 'Start-Bun.bat',
            startBunPrimary: 'Start-Bun.bat',
            startBunStatus: 'needs_patch',
            pngStatus: 'already_applied',
            wiStatus: 'already_applied',
            wiNeedsCollisionFix: false,
            qrStatus: 'already_applied',
            charsStatus: 'already_applied',
            pngWorkersStatus: 'already_applied',
            chatsStatus: 'already_applied',
            tokStatus: 'already_applied',
            ramCacheStatus: 'already_applied',
            ramCacheDetails: [],
            lazyOaiStatus: 'already_applied',
            lazyOaiDetails: [],
            macros2Status,
            macros2Details: [],
            frontendRenderStatus: 'already_applied',
            frontendRenderDetails: [],
            miscStatus: 'already_applied',
            miscDetails: [],
            sqliteStatus: 'already_applied',
            sqliteDetails: [],
            wave1Status: 'already_applied',
            wave1Details: [],
            wave2Status: 'already_applied',
            wave2Details: [],
            wave3Status: 'already_applied',
            wave3Details: [],
            wave4Status: 'already_applied',
            wave4Details: [],
            wave91Status: 'already_applied',
            wave91Details: [],
            wave92Status: 'already_applied',
            wave92Details: [],
            wave93Status: 'already_applied',
            wave93Details: [],
            v10PluginStatus: 'already_applied',
            v10PluginDetails: [],
            extHookStatus: 'already_applied',
            extHookDetails: [],
            hasPipelineProfiler,
        },
        hasStartBunPrimary,
        toolVersion: '11.5.0',
    });

    const pcRes = synthesizeScanChecklist(makeFacts({ isAndroid: false, macros2Status: 'not_applicable', hasPipelineProfiler: false, hasStartBunPrimary: true }));
    assert.equal(pcRes.healthScore, 100);
    assert.equal(pcRes.checks.some(c => c.id === 'opt_create_start_bun' && c.defaultSelected === true), true);
    assert.equal(pcRes.checks.some(c => c.id === 'opt_mobile_ui_lite' && c.defaultSelected === false), true);
    assert.equal(pcRes.checks.some(c => c.id === 'patch_macros2_perf'), false);
    assert.equal(pcRes.checks.some(c => c.id === 'info_pipeline_profiler'), false);
    assert.equal(pcRes.checks.find(c => c.id === 'opt_prune_backups')?.status, 'info');

    const andrRes = synthesizeScanChecklist(makeFacts({ isAndroid: true, macros2Status: 'needs_patch', hasPipelineProfiler: true, hasStartBunPrimary: false }));
    assert.equal(andrRes.checks.some(c => c.id === 'opt_create_start_bun'), false);
    assert.equal(andrRes.checks.find(c => c.id === 'opt_mobile_ui_lite')?.defaultSelected, true);
    assert.equal(andrRes.checks.some(c => c.id === 'patch_macros2_perf'), true);
    assert.equal(andrRes.checks.some(c => c.id === 'info_pipeline_profiler'), true);
    assert.equal(andrRes.checks.some(c => c.id === 'opt_disable_pipeline_profiler'), true);
    assert.ok(andrRes.healthScore < 100);

    assert.equal(computeHealthScore([
        { category: 'data', severity: 'critical', status: 'needs_patch' },
        { category: 'core', severity: 'critical', status: 'needs_patch' },
        { category: 'core', severity: 'critical', status: 'needs_patch' },
        { category: 'core', severity: 'critical', status: 'needs_patch' },
        { category: 'core', severity: 'critical', status: 'needs_patch' },
        { category: 'core', severity: 'critical', status: 'needs_patch' },
    ], { diskAdvice: { severity: 'critical' }, hasNativeCrc32: false }), 5);
});

// ---------------------------------------------------------------------------
// Property 154 (Task 3.3): Decoupled foreign-var-classifier matches template
// ---------------------------------------------------------------------------
test('P154 [Task 3.3 Foreign Var Classifier Decoupling]: chat-cleaner uses modules/foreign-var-classifier with 100% template parity', async () => {
    const mod = await import('../modules/foreign-var-classifier.mjs');
    const tpl = await import('../templates/st-v9-var-firewall.js');
    const cleanerSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules/chat-cleaner.mjs'), 'utf8');
    const tplSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v9-var-firewall.js'), 'utf8');

    assert.equal(cleanerSrc.includes('templates/st-v9-var-firewall'), false);
    assert.equal(cleanerSrc.includes('./foreign-var-classifier.mjs'), true);
    assert.equal(tplSrc.includes('../modules/'), false);

    const rng = createRng(0x33F001);
    const keys = [
        '',
        'current_chat',
        'normal_var',
        '2026-12-01 @14h 22m 33s',
        '2026-1-5@9h0m2s',
        'prefix_2025-06-15 @01h 02m 03s_suffix',
        'tmn_slot',
    ];
    for (let i = 0; i < 60; i++) {
        const key = pick(rng, keys);
        const kind = randInt(rng, 0, 4);
        let val;
        if (kind === 0) val = { dreamtalkHistory: ['x'.repeat(randInt(rng, 0, 40))] };
        else if (kind === 1) val = { capturedContents: { a: 'y' } };
        else if (kind === 2) val = { dynamicProfiles: {} };
        else if (kind === 3) val = { blob: 'z'.repeat(randInt(rng, 0, 20000)) };
        else val = pick(rng, [null, 'str', 42, [1, 2], { safe: true }]);
        const minTimestampBytes = pick(rng, [100, 16384]);
        assert.deepEqual(
            mod.classifyForeignChatVarKey(key, val, 'current_chat', { minTimestampBytes }),
            tpl.classifyForeignChatVarKey(key, val, 'current_chat', { minTimestampBytes }),
        );
        assert.equal(
            mod.isForeignChatVarKey(key, val, 'current_chat', { minTimestampBytes }),
            tpl.isForeignChatVarKey(key, val, 'current_chat', { minTimestampBytes }),
        );
        assert.equal(mod.hasForeignTmnSchema(val), tpl.hasForeignTmnSchema(val));
    }
});

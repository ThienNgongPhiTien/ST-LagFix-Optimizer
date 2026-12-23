// @ts-check
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

import {
    applyIndexHtmlModulePreloadPatch,
    applyWave8Patches,
    CRITICAL_ESM_MODULEPRELOAD_PATHS,
} from '../modules/patches/wave-http-boot-patch.mjs';
import {
    applyHoistRegexScriptsPatch,
    applySmartPingPatch,
    applyTypingPrewarmPatch,
    applyWave9And10Patches,
} from '../modules/patches/wave-network-plugin-patch.mjs';
import { isCoreHookApplied } from '../modules/core-patch-specs.mjs';
import { BackupSession } from '../modules/patch-primitives.mjs';
import { inspectCorePatches } from '../modules/core-patch-inspector.mjs';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));
const ENV_ST_PUBLIC = process.env.ST_PUBLIC_DIR ? path.resolve(process.env.ST_PUBLIC_DIR) : '';

function makeTmpDir(prefix = 'st-v13-boot-') {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function sha256(str) {
    return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

function makeHookRecorder(incompatibleFiles) {
    return (checkId, rel, r, label, applied, failed) => {
        if (r.changed) applied.push(label);
        if (r.status === 'incompatible') incompatibleFiles.push({ checkId, rel, needle: label });
        if (r.status === 'failed') failed.push(r.reason);
    };
}

test('1.7 modulepreload: injects 12-18 valid ST ESM paths idempotently & preserves LF/CRLF', async () => {
    assert.ok(Array.isArray(CRITICAL_ESM_MODULEPRELOAD_PATHS));
    assert.ok(
        CRITICAL_ESM_MODULEPRELOAD_PATHS.length >= 12 && CRITICAL_ESM_MODULEPRELOAD_PATHS.length <= 18,
        `Expected 12-18 critical ESM paths, got ${CRITICAL_ESM_MODULEPRELOAD_PATHS.length}`,
    );
    assert.equal(
        new Set(CRITICAL_ESM_MODULEPRELOAD_PATHS).size,
        CRITICAL_ESM_MODULEPRELOAD_PATHS.length,
        'CRITICAL_ESM_MODULEPRELOAD_PATHS must have zero duplicates',
    );

    if (ENV_ST_PUBLIC && fs.existsSync(ENV_ST_PUBLIC)) {
        for (const rel of CRITICAL_ESM_MODULEPRELOAD_PATHS) {
            assert.equal(
                fs.existsSync(path.join(ENV_ST_PUBLIC, rel)),
                true,
                `Missing SillyTavern modulepreload asset: ${rel}`,
            );
        }
    }
    const fixturePublic = path.join(REPO_ROOT, 'tests/fixtures/st-vanilla/public');
    for (const fixtureRel of ['script.js', 'scripts/world-info.js']) {
        assert.equal(fs.existsSync(path.join(fixturePublic, fixtureRel)), true);
        assert.equal(CRITICAL_ESM_MODULEPRELOAD_PATHS.includes(fixtureRel), true);
    }

    const baseHtml = [
        '<!DOCTYPE html>',
        '<html>',
        '<head>',
        '    <title>SillyTavern</title>',
        '    <base href="/">',
        '    <link rel="preload" as="style" href="style.css">',
        '</head>',
        '<body>',
        '    <script type="module" src="script.js"></script>',
        '</body>',
        '</html>',
        '',
    ].join('\n');

    for (const eol of ['\n', '\r\n']) {
        const html = baseHtml.replace(/\n/g, eol);
        const r1 = applyIndexHtmlModulePreloadPatch(html);
        assert.equal(r1.status, 'applied');
        assert.ok(r1.content.includes('<!-- [ST-LagFix v13] modulepreload -->'));
        assert.equal(isCoreHookApplied('patch_v8_wave3_boot_ui', 'public/index.html', r1.content), true);

        if (eol === '\r\n') {
            assert.equal(r1.content.replace(/\r\n/g, '').includes('\n'), false, 'CRLF must have zero bare LF');
        } else {
            assert.equal(r1.content.includes('\r'), false, 'LF must have zero CR');
        }

        const hrefs = [...r1.content.matchAll(/<link\s+rel="modulepreload"\s+href="([^"]+)">/g)].map((m) => m[1]);
        assert.ok(hrefs.length >= 12 && hrefs.length <= 18, `Expected 12-18 injected tags, got ${hrefs.length}`);
        assert.equal(new Set(hrefs).size, hrefs.length, 'Injected modulepreload tags must have zero duplicates');

        const r2 = applyIndexHtmlModulePreloadPatch(r1.content);
        assert.equal(r2.status, 'already_applied');
        assert.equal(r2.content, r1.content, 'Applying modulepreload twice must be byte-identical');
    }

    // Deduplicates pre-existing modulepreload link
    const withExisting = baseHtml.replace('</head>', '    <link rel="modulepreload" href="script.js">\n</head>');
    const rDedup = applyIndexHtmlModulePreloadPatch(withExisting);
    assert.equal(rDedup.status, 'applied');
    const scriptMatches = rDedup.content.match(/<link\s+rel="modulepreload"\s+href="script\.js">/g) || [];
    assert.equal(scriptMatches.length, 1, 'Must not duplicate pre-existing modulepreload link');

    // Wave 8 integration on disk sandbox
    const dir = makeTmpDir('st-v13-wave8-html-');
    try {
        const w = (rel, txt) => {
            const abs = path.join(dir, rel);
            fs.mkdirSync(path.dirname(abs), { recursive: true });
            fs.writeFileSync(abs, txt, 'utf8');
        };
        w('public/index.html', baseHtml.replace(/\n/g, '\r\n'));
        w('src/endpoints/extensions.js', "import express from 'express';\nexport const router = express.Router();\nrouter.use(extensionsEnabledFeatureGuard);\n");
        w('src/server-main.js', "import { serverDirectory } from './server-directory.js';\nhttp.globalAgent = new http.Agent({ keepAlive: cliArgs.enableKeepAlive });\nhttps.globalAgent = new https.Agent({ keepAlive: cliArgs.enableKeepAlive });\napp.use(express.static(path.join(serverDirectory, 'public'), {}));\n");
        w('public/scripts/extensions.js', [
            "import { Popper } from '../lib.js';",
            'async function discover() {',
            '    const extensions = await discoverExtensions();',
            '    extensionNames = extensions.map(x => x.name);',
            '    extensionTypes = Object.fromEntries(extensions.map(x => [x.name, x.type]));',
            '    manifests = await getManifests(extensionNames);',
            '}',
        ].join('\n'));
        w('public/scripts/filters.js', [
            "import { includesIgnoreCaseAndAccents } from './utils.js';",
            'class FilterHelper {',
            '    filter(data, term) {',
            '        const fuzzySearchResults = fuzzySearchWorldInfo(data, term, this.fuzzySearchCaches);',
            '        this.cacheScores(FILTER_TYPES.WORLD_INFO_SEARCH, new Map(fuzzySearchResults.map(i => [i.item?.uid, i.score])));',
            '',
            '        const filteredData = data.filter(entity => fuzzySearchResults.find(x => x.item === entity));',
            '        return filteredData;',
            '    }',
            '}',
        ].join('\n'));
        w('public/scripts/world-info.js', [
            "import { getOrBuildWiIndex, computeEntryScoreFast } from './st-v8-wi-engine.js';",
            'function refreshList() {',
            "        $('#world_info').find('option[value!=\"\"]').remove();",
            "        $('#world_editor_select').find('option[value!=\"\"]').remove();",
            '',
            '        world_names.forEach((item, i) => {',
            '            const globalListOption = new Option(item, i.toString());',
            '            globalListOption.selected = selected_world_info.includes(item);',
            '            const editorListOption = new Option(item, i.toString());',
            '            editorListOption.selected = editorSelected === item;',
            "            $('#world_info').append(globalListOption);",
            "            $('#world_editor_select').append(editorListOption);",
            '        });',
            '}',
            'function addMissingWorldInfoFields(data) {',
            '    data.forEach((entry) => {',
            '        // Add missing fields from the template',
            '        Object.entries(newWorldInfoEntryTemplate).forEach(([key, value]) => {',
            '            if (!Object.hasOwn(entry, key)) {',
            '                entry[key] = structuredClone(value);',
            '            }',
            '        });',
            '',
            '        // Ensure that the key is always an array',
            '        if (!Array.isArray(entry.key)) {',
            "            console.debug('[WI] Fixing invalid \"key\" field for entry', entry);",
            '            entry.key = [];',
            '        }',
            '',
            '        // Ensure that the keysecondary is always an array',
            '        if (!Array.isArray(entry.keysecondary)) {',
            "            console.debug('[WI] Fixing invalid \"keysecondary\" field for entry', entry);",
            '            entry.keysecondary = [];',
            '        }',
            '',
            '        // Ensure that the characterFilter is a valid array (migrate old format if needed)',
            '        migrateCharacterFilter(entry);',
            '    });',
            '',
            '    return data;',
            '}',
        ].join('\n'));
        w('public/script.js', [
            "import { primeSettingsBaseline, saveSettingsWithDelta } from './scripts/st-v8-settings-client.js';",
            'async function boot() {',
            '    await getClientVersion();',
            '    await initSecrets();',
            '    await readSecretState();',
            '    await initLocales();',
            '    await getUserAvatars(true, user_avatar);',
            '    await getCharacters();',
            '    await getBackgrounds();',
            '    await initTokenizers();',
            '    for (let i = 0; i < characters.length; i++) {',
            '            characters[i].name = DOMPurify.sanitize(characters[i].name);',
            '    }',
            '    await eventSource.emit(event_types.APP_READY);',
            '}',
        ].join('\n'));

        const backup = new BackupSession(dir, 'default-user', ['patch_v8_wave3_boot_ui']);
        const results = [];
        const incompatibleFiles = [];
        await applyWave8Patches({
            stPath: dir,
            selected: new Set(['patch_v8_wave3_boot_ui']),
            backup,
            results,
            incompatibleFiles,
            recordHookOutcome: makeHookRecorder(incompatibleFiles),
        });
        assert.equal(incompatibleFiles.length, 0);
        assert.equal(results.find((r) => r.id === 'patch_v8_wave3_boot_ui')?.status, 'applied', JSON.stringify(results));
        const patchedHtml = fs.readFileSync(path.join(dir, 'public/index.html'), 'utf8');
        assert.ok(patchedHtml.includes('<!-- [ST-LagFix v13] modulepreload -->'));
        assert.equal(patchedHtml.replace(/\r\n/g, '').includes('\n'), false);

        const insp = inspectCorePatches(dir, false, 'win32');
        assert.equal(insp.wave3Status, 'already_applied');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('1.7 SW bytecode cache stability: st-v8-sw.js normalizes cache-busting query strings & stays standalone', () => {
    const swSrc = fs.readFileSync(path.join(REPO_ROOT, 'templates/st-v8-sw.js'), 'utf8');
    assert.equal(/shared-constants\.mjs/.test(swSrc), false, 'st-v8-sw.js must remain standalone');
    assert.equal(/[?&](?:t|cb|ts|rand|nocache|cachebust)=/.test(swSrc), false, 'st-v8-sw.js must never add cache-busting query params');

    const swListeners = {};
    const storeMap = new Map();
    const fakeCache = {
        async match(req) { return storeMap.get(typeof req === 'string' ? req : req.url) || undefined; },
        async put(req, res) { storeMap.set(typeof req === 'string' ? req : req.url, res); },
    };
    let fetchCalls = 0;
    const swCtx = vm.createContext({
        URL,
        Set,
        Promise,
        Date,
        Response: class FakeResponse {
            constructor(body, init = {}) { this.body = body; this.init = init; this.ok = true; this.type = 'basic'; }
            clone() { return new FakeResponse(this.body, this.init); }
            async text() { return String(this.body); }
            async json() { return JSON.parse(this.body); }
        },
        self: {
            location: { origin: 'http://127.0.0.1:8000' },
            addEventListener(type, fn) { swListeners[type] = fn; },
            skipWaiting: async () => {},
            clients: { claim: async () => {} },
        },
        caches: {
            async keys() { return Array.from(storeMap.size ? ['st-v9-assets-stable'] : []); },
            async open() { return fakeCache; },
            async delete() { return true; },
        },
        fetch: async (req) => {
            fetchCalls++;
            const u = typeof req === 'string' ? req : req.url;
            return new swCtx.Response(`/* ${u} */`);
        },
    });
    vm.runInContext(swSrc, swCtx, { filename: 'st-v8-sw.js' });

    const dispatchFetch = (url) => {
        let responded = false;
        let responsePromise = null;
        swListeners.fetch({
            request: { method: 'GET', mode: 'cors', destination: 'script', url },
            respondWith(p) { responded = true; responsePromise = p; },
        });
        return { responded, responsePromise };
    };

    return (async () => {
        let waitP = null;
        swListeners.message({
            data: { type: 'ST_V8_SYNC_MANIFEST', versionHash: 'v13stable', files: { '/scripts/utils.js': '10-10' } },
            waitUntil(p) { waitP = p; },
        });
        await waitP;

        // Request with cache-busting query string should store under stable URL without ?t=...
        const f1 = dispatchFetch('http://127.0.0.1:8000/scripts/utils.js?t=1700000000&cb=999');
        assert.equal(f1.responded, true);
        await f1.responsePromise;
        assert.equal(fetchCalls, 1);
        assert.equal(storeMap.has('http://127.0.0.1:8000/scripts/utils.js'), true, 'Cache key must be stable without cache-busting query strings');
        assert.equal(storeMap.has('http://127.0.0.1:8000/scripts/utils.js?t=1700000000&cb=999'), false);

        // Reload without query string or with a new cache-buster hits cached bytecode-friendly entry
        const f2 = dispatchFetch('http://127.0.0.1:8000/scripts/utils.js');
        assert.equal(f2.responded, true);
        await f2.responsePromise;
        assert.equal(fetchCalls, 1);

        const f3 = dispatchFetch('http://127.0.0.1:8000/scripts/utils.js?_dc=123456');
        assert.equal(f3.responded, true);
        await f3.responsePromise;
        assert.equal(fetchCalls, 1);
    })();
});

test('1.9 Smart pingServer() short-circuits only on recent 200 (<6000ms) and resets on error / non-200 / visibilitychange', async () => {
    const vanilla120 = [
        'export async function pingServer() {',
        '    try {',
        "        const result = await fetch('api/ping', {",
        "            method: 'POST',",
        '            headers: getRequestHeaders({ omitContentType: true }),',
        '        });',
        '',
        '        if (!result.ok) {',
        '            return false;',
        '        }',
        '',
        '        return true;',
        '    } catch (error) {',
        "        console.error('Error pinging server', error);",
        '        return false;',
        '    }',
        '}',
    ].join('\n');

    const vanilla118 = vanilla120.replace('getRequestHeaders({ omitContentType: true })', 'getRequestHeaders()');

    for (const sample of [vanilla120, vanilla118]) {
        const res1 = applySmartPingPatch(sample);
        assert.equal(res1.status, 'applied');
        assert.ok(res1.content.includes('_stSmartPingV13'));
        assert.equal(applySmartPingPatch(res1.content).status, 'already_applied');

        // Runtime semantics
        let nowMs = 10000;
        const calls = [];
        let mockStatus = 200;
        let mockError = null;
        const docListeners = new Map();

        const executable = res1.content.replace(/export\s+async\s+function\s+pingServer/, 'async function pingServer');
        const ctx = vm.createContext({
            Date: { now: () => nowMs },
            URL,
            WeakSet,
            console: { error: () => {} },
            location: { origin: 'http://127.0.0.1:8000' },
            getRequestHeaders: () => ({ 'X-CSRF-Token': 'tok' }),
            document: {
                addEventListener(ev, fn) { docListeners.set(ev, fn); },
            },
            fetch: async (url) => {
                calls.push(String(url));
                if (mockError) throw mockError;
                return { ok: mockStatus >= 200 && mockStatus < 300, status: mockStatus };
            },
        });
        ctx.globalThis = ctx;
        ctx.window = ctx;
        vm.runInContext(`${executable}\nthis.pingServer = pingServer;`, ctx);

        // 1. Initial ping must hit api/ping
        assert.equal(await ctx.pingServer(), true);
        assert.equal(calls.length, 1);

        // 2. Within 6000 ms after 200 -> skips api/ping
        nowMs += 3000;
        assert.equal(await ctx.pingServer(), true);
        assert.equal(calls.length, 1);

        // 3. Past 6000 ms TTL -> must ping again
        nowMs += 3100;
        assert.equal(await ctx.pingServer(), true);
        assert.equal(calls.length, 2);

        // 4. External 200 must NOT count as ST server 200
        nowMs += 7000;
        mockStatus = 200;
        await ctx.fetch('https://api.openai.com/v1/chat/completions');
        assert.equal(calls.length, 3);
        assert.equal(await ctx.pingServer(), true);
        assert.equal(calls.length, 4);

        // 5. Same-origin 200 updates timestamp -> skips next ping
        await ctx.fetch('/api/chats/save', { method: 'POST' });
        assert.equal(calls.length, 5);
        nowMs += 1000;
        assert.equal(await ctx.pingServer(), true);
        assert.equal(calls.length, 5);

        // 6. Non-200 status (500 or 204) resets immediately -> next pingServer MUST ping
        mockStatus = 500;
        await ctx.fetch('/api/chats/save', { method: 'POST' });
        assert.equal(calls.length, 6);
        mockStatus = 200;
        assert.equal(await ctx.pingServer(), true);
        assert.equal(calls.length, 7);

        // 7. Network error resets immediately -> next pingServer MUST ping
        mockError = new Error('ECONNRESET');
        await assert.rejects(() => ctx.fetch('/api/settings/save', { method: 'POST' }), /ECONNRESET/);
        assert.equal(calls.length, 8);
        mockError = null;
        mockStatus = 200;
        assert.equal(await ctx.pingServer(), true);
        assert.equal(calls.length, 9);

        // 8. visibilitychange (tab wake) resets immediately -> next pingServer MUST ping
        assert.equal(typeof docListeners.get('visibilitychange'), 'function');
        docListeners.get('visibilitychange')();
        assert.equal(await ctx.pingServer(), true);
        assert.equal(calls.length, 10);

        // 9. Real ST /api/ping returning 204 still returns true
        nowMs += 10000;
        mockStatus = 204;
        assert.equal(await ctx.pingServer(), true);
        assert.equal(calls.length, 11);
    }
});

test('1.9 Hoist getRegexScripts(): invokes once per Generate() instead of N times inside coreChat.map with SHA-256 prompt parity', async () => {
    const vanillaCoreChat = [
        "import { getRegexedString, regex_placement } from './scripts/extensions/regex/engine.js';",
        'async function Generate(coreChat, isContinue = false) {',
        '    coreChat = await Promise.all(coreChat.map(async (/** @type {ChatMessage} */ chatItem, index) => {',
        '        let message = chatItem.mes;',
        '        let regexType = chatItem.is_user ? regex_placement.USER_INPUT : regex_placement.AI_OUTPUT;',
        '        let options = { isPrompt: true, depth: (coreChat.length - index - (isContinue ? 2 : 1)) };',
        '',
        '        let regexedMessage = getRegexedString(message, regexType, options);',
        '        regexedMessage = await appendFileContent(chatItem, regexedMessage);',
        '        return { ...chatItem, mes: regexedMessage, original_mes: message, index };',
        '    }));',
        '    return coreChat;',
        '}',
    ].join('\n');

    const v9CoreChat = [
        "import { getRegexedString, getRegexScripts, regex_placement } from './scripts/extensions/regex/engine.js';",
        'async function Generate(coreChat, isContinue = false) {',
        '    coreChat = await Promise.all(coreChat.map(async (/** @type {ChatMessage} */ chatItem, index) => {',
        '        let message = chatItem.mes;',
        '        let regexType = chatItem.is_user ? regex_placement.USER_INPUT : regex_placement.AI_OUTPUT;',
        '        let options = { isPrompt: true, depth: (coreChat.length - index - (isContinue ? 2 : 1)) };',
        '',
        '        let _v9Scripts = null;',
        '        try { _v9Scripts = getRegexScripts(); } catch {}',
        '        let regexedMessage = memoizePromptRegexTurn({',
        '            message,',
        '            regexType,',
        '            depth: options.depth,',
        '            index,',
        '            totalLen: coreChat.length,',
        '            scripts: _v9Scripts,',
        "            charKey: String(characters[this_chid]?.avatar || this_chid || ''),",
        "            personaKey: String(name1 || ''),",
        '            computeFn: () => getRegexedString(message, regexType, options),',
        '        });',
        '        regexedMessage = await appendFileContent(chatItem, regexedMessage);',
        '        return { ...chatItem, mes: regexedMessage, original_mes: message, index };',
        '    }));',
        '    return coreChat;',
        '}',
    ].join('\n');

    for (const [label, sample] of [['vanilla', vanillaCoreChat], ['v9-upgrade', v9CoreChat]]) {
        const res = applyHoistRegexScriptsPatch(sample);
        assert.equal(res.status, 'applied', `${label} must apply cleanly`);
        assert.ok(res.content.includes('_stHoistRegexScriptsV13'));
        assert.equal(applyHoistRegexScriptsPatch(res.content).status, 'already_applied');

        // getRegexScripts() must appear before coreChat.map, never inside coreChat.map
        const mapIdx = res.content.indexOf('coreChat.map(');
        const callIdx = res.content.indexOf('getRegexScripts()');
        assert.ok(callIdx > -1 && callIdx < mapIdx, `${label}: getRegexScripts() must be hoisted before coreChat.map`);
        assert.equal(res.content.slice(mapIdx).includes('getRegexScripts('), false, `${label}: getRegexScripts() must not be called inside coreChat.map`);

        const { memoizePromptRegexTurn } = await import('../templates/st-v9-prompt-memo.js');
        const messages = Array.from({ length: 20 }, (_, i) => ({
            mes: `Message turn ${i} hello world`,
            is_user: i % 2 === 0,
        }));

        let scriptCallCount = 0;
        const fakeScripts = [
            { id: 'r1', disabled: false, markdownOnly: false, placement: [1, 2], findRegex: '/hello/g', replaceString: 'hi' },
            { id: 'r2', disabled: true, markdownOnly: false, placement: [1, 2], findRegex: '/world/g', replaceString: 'earth' },
        ];
        const runWithCode = async (codeSrc) => {
            scriptCallCount = 0;
            const stripped = codeSrc.replace(/^import[^\n]*\n/m, '');
            const ctx = vm.createContext({
                regex_placement: { USER_INPUT: 1, AI_OUTPUT: 2 },
                characters: [{ avatar: 'alice.png' }],
                this_chid: 0,
                name1: 'User',
                memoizePromptRegexTurn,
                getRegexScripts: () => { scriptCallCount++; return fakeScripts; },
                getRegexedString: (msg) => msg.replace(/hello/g, 'hi'),
                appendFileContent: async (_item, msg) => msg,
            });
            vm.runInContext(`${stripped}\nthis.Generate = Generate;`, ctx);
            return await ctx.Generate(messages.map((m) => Object.assign({}, m)), false);
        };

        const baselineOut = await runWithCode(vanillaCoreChat);
        const hoistedOut = await runWithCode(res.content);
        assert.equal(scriptCallCount, 1, `${label}: getRegexScripts() must be invoked once per Generate(), got ${scriptCallCount}`);
        assert.equal(sha256(JSON.stringify(hoistedOut)), sha256(JSON.stringify(baselineOut)), `${label}: prompt output must be 100% SHA-256 identical`);
    }
});

test('1.9 Read-only typing pre-warm: 450 ms debounce, warms ComputeWorker & token LRU with zero mutations', async () => {
    const sample = [
        'async function boot() {',
        '    await eventSource.emit(event_types.APP_READY);',
        '}',
    ].join('\n');

    const res = applyTypingPrewarmPatch(sample);
    assert.equal(res.status, 'applied');
    assert.ok(res.content.includes('_stTypingPrewarmV13'));
    assert.equal(applyTypingPrewarmPatch(res.content).status, 'already_applied');

    const docListeners = new Map();
    const timers = [];
    const cleared = [];
    let wiPrewarmCalls = [];
    let tokWarmCalls = [];
    let saveCalls = 0;

    const chatArr = [{ mes: 'Previous assistant message', name: 'Char' }];
    const chatSnapshot = JSON.stringify(chatArr);
    const metaObj = { note: 'unchanged', integrity: 'abc' };
    const metaSnapshot = JSON.stringify(metaObj);

    const textareaEl = { id: 'send_textarea', value: 'draft hello' };
    const ctx = vm.createContext({
        eventSource: { emit: async () => {} },
        event_types: { APP_READY: 'APP_READY' },
        is_send_press: false,
        main_api: 'openai',
        chat: chatArr,
        chat_metadata: metaObj,
        characters: [{ avatar: 'alice.png', data: { character_book: { entries: [{ key: ['dragon', 'sword'] }] } } }],
        this_chid: 0,
        selected_world_info: ['GlobalLore'],
        oai_settings: { preset_settings_openai: 'MyPreset', prompts: [{ enabled: true, content: 'System prompt text' }] },
        saveChatConditional: async () => { saveCalls++; },
        getTokenCountAsync: async (txt) => { tokWarmCalls.push(txt); return txt.length; },
        document: {
            addEventListener(ev, fn) { docListeners.set(ev, fn); },
            getElementById(id) { return id === 'send_textarea' ? textareaEl : null; },
        },
        setTimeout: (fn, ms) => {
            const handle = { fn, ms, id: timers.length + 1 };
            timers.push(handle);
            return handle;
        },
        clearTimeout: (handle) => { cleared.push(handle?.id); },
        __ST_V12_COMPUTE_WORKER__: {
            prewarmWorldInfoBundles: async (indexKey, entryCount, keywords, bundles) => {
                wiPrewarmCalls.push({ indexKey, entryCount, keywords, bundles });
                return new Map();
            },
        },
    });
    ctx.globalThis = ctx;
    vm.runInContext(`${res.content}\nthis.boot = boot;`, ctx);
    await ctx.boot();

    const inputHandler = docListeners.get('input');
    assert.equal(typeof inputHandler, 'function');

    // Rapid typing clears prior timer and always uses 450 ms debounce
    inputHandler({ target: textareaEl });
    assert.equal(timers.length, 1);
    assert.equal(timers[0].ms, 450);

    textareaEl.value = 'draft hello world';
    inputHandler({ target: textareaEl });
    assert.equal(timers.length, 2);
    assert.equal(timers[1].ms, 450);
    assert.ok(cleared.includes(timers[0].id));
    assert.equal(wiPrewarmCalls.length, 0);
    assert.equal(tokWarmCalls.length, 0);

    // Fire debounced timer
    await timers[1].fn();
    assert.equal(wiPrewarmCalls.length, 1);
    assert.equal(wiPrewarmCalls[0].bundles[0].text, 'draft hello world');
    assert.ok(wiPrewarmCalls[0].keywords.some((k) => k.key === 'dragon'));
    assert.ok(tokWarmCalls.includes('draft hello world'));
    assert.ok(tokWarmCalls.includes('Previous assistant message'));
    assert.ok(tokWarmCalls.includes('System prompt text'));

    // Zero mutations invariant
    assert.equal(JSON.stringify(chatArr), chatSnapshot);
    assert.equal(JSON.stringify(metaObj), metaSnapshot);
    assert.equal(saveCalls, 0);
});

test('1.7 + 1.9 ST 1.18-1.20.1+ LF & CRLF compatibility + node --check on patched script.js', async () => {
    for (const eol of ['\n', '\r\n']) {
        const dir = makeTmpDir('st-v13-compat-');
        try {
            const w = (rel, txt) => {
                const abs = path.join(dir, rel);
                fs.mkdirSync(path.dirname(abs), { recursive: true });
                fs.writeFileSync(abs, txt.replace(/\n/g, eol), 'utf8');
            };
            w('server.js', "import { serverDirectory } from './src/server-directory.js';\n    await import('./src/server-main.js');\n");
            w('src/endpoints/chats.js', [
                "import fs from 'node:fs';",
                "import { registerV8ChatDeltaRoute } from '../st-v8-storage-engine.js';",
                "import { sanitizeChatHeaderVariables } from '../st-v9-var-firewall.js';",
                '    chatInfoRamCache.delete(chatFilePath + \'|1\');',
                'function _stSendChatJsonBufFast(req, res, buf) {',
                "    res.setHeader('Content-Type', 'application/json; charset=utf-8');",
                "    const ip = req.socket?.remoteAddress || '';",
                "    const isLoopback = !req.headers['x-forwarded-for'] && (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1');",
                '    if (isLoopback) {',
                '        res.statusCode = 200;',
                "        res.setHeader('Content-Length', buf.length);",
                '        return res.end(buf);',
                '    }',
                '    return res.send(buf);',
                '}',
                'async function readRoute(request, response) {',
                '    return _stSendChatJsonBufFast(request, response, _cachedChatBuf);',
                '}',
                'const cfg = {',
                '    throttleInterval: typeof throttleInterval !== \'undefined\' ? throttleInterval : 60000,',
                '    getChatJsonBufCached: typeof getChatJsonBufCached === \'function\' ? getChatJsonBufCached : null,',
                '};',
            ].join('\n'));
            w('src/endpoints/presets.js', [
                'function getPreset(request, response) {',
                '        const st = fs.statSync(fullpath);',
                '        return _stSendPresetBufFast(request, response, rawBuf);',
                '}',
                'router.post("/x", () => {',
                '    try {',
                '        return;',
                '    } catch (err) {',
                "        console.error('Failed to read OpenAI preset:', name, err);",
                '        return response.sendStatus(500);',
                '    }',
                '});',
            ].join('\n'));
            w('public/scripts/openai.js', [
                "import { Fuse, DOMPurify } from '../lib.js';",
                'function hydrate() {',
                '            if (!presetName) return {};',
                '            try {',
                '                    _lazyBacking[idx] = parsed;',
                '                    return parsed;',
                '            } catch {}',
                '}',
                'function onLoad() {',
                "    $('#chat_completion_source').trigger('change');",
                '}',
                'function saveDel() {',
                '        if (Object.keys(openai_setting_names).includes(data.name)) {}',
                '    if (!response.ok) {',
                '        toastr.warning(t`Preset was not deleted from server`);',
                '    }',
                '}',
            ].join('\n'));
            w('public/script.js', [
                "import { installV9LazyDom } from './scripts/st-v9-closed-dom.js';",
                "import { getRegexedString, regex_placement } from './scripts/extensions/regex/engine.js';",
                'export async function pingServer() {',
                '    try {',
                "        const result = await fetch('api/ping', {",
                "            method: 'POST',",
                '            headers: getRequestHeaders({ omitContentType: true }),',
                '        });',
                '        if (!result.ok) {',
                '            return false;',
                '        }',
                '        return true;',
                '    } catch (error) {',
                "        console.error('Error pinging server', error);",
                '        return false;',
                '    }',
                '}',
                'async function boot() {',
                '    await eventSource.emit(event_types.APP_READY);',
                '}',
                'async function printChars(data, listId) {',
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
                '',
                '            const hidden = (characters.length + groups.length) - displayCount;',
                '            if (hidden > 0 && entitiesFilter.hasAnyFilter()) {',
                '                const hiddenBlock = await getHiddenBlock(hidden);',
                '                $(listId).append(hiddenBlock);',
                '            }',
                '}',
                'async function Generate(coreChat) {',
                '    coreChat = await Promise.all(coreChat.map(async (chatItem, index) => {',
                '        let message = chatItem.mes;',
                '        let regexType = chatItem.is_user ? regex_placement.USER_INPUT : regex_placement.AI_OUTPUT;',
                '        let options = { isPrompt: true, depth: (coreChat.length - index - 1) };',
                '        let regexedMessage = getRegexedString(message, regexType, options);',
                '        return { ...chatItem, mes: regexedMessage };',
                '    }));',
                '        await eventSource.emit(event_types.CHAT_CHANGED, getCurrentChatId());',
                '}',
                'function select_rm_info(type, charId) {',
                "                $('#rm_print_characters_pagination').pagination('go', page);",
                '',
                '                waitUntilCondition(() => document.querySelector(selector) !== null).then(() => {',
                '                    const element = $(selector).parent();',
                '',
                '                    if (element.length === 0) {',
                '                        console.log(`Could not find element for character ${charId}`);',
                '                        return;',
                '                    }',
                '',
                '                    const scrollOffset = element.offset().top - element.parent().offset().top;',
                '                    element.parent().scrollTop(scrollOffset);',
                '                    flashHighlight(element, 5000);',
                '                });',
                "            $('#rm_print_characters_pagination').pagination('go', page);",
                '            const selector = `#rm_print_characters_block [grid="${charId}"]`;',
                '            try {',
                '                waitUntilCondition(() => document.querySelector(selector) !== null).then(() => {',
                '                    const element = $(selector);',
                '                    const scrollOffset = element.offset().top - element.parent().offset().top;',
                '                    element.parent().scrollTop(scrollOffset);',
                '                    flashHighlight(element, 5000);',
                '                });',
                '            } catch {}',
                '}',
            ].join('\n'));

            const backup = new BackupSession(dir, 'default-user', ['patch_v9_wave3_final']);
            const results = [];
            const incompatibleFiles = [];
            await applyWave9And10Patches({
                stPath: dir,
                configPath: path.join(dir, 'config.yaml'),
                selected: new Set(['patch_v9_wave3_final']),
                backup,
                results,
                incompatibleFiles,
                recordHookOutcome: makeHookRecorder(incompatibleFiles),
            });
            assert.equal(incompatibleFiles.length, 0, JSON.stringify(incompatibleFiles));
            assert.equal(results.find((r) => r.id === 'patch_v9_wave3_final')?.status, 'applied', JSON.stringify(results));
            const scriptAbs = path.join(dir, 'public/script.js');
            const out = fs.readFileSync(scriptAbs, 'utf8');
            assert.equal(isCoreHookApplied('patch_v9_wave3_final', 'public/script.js', out), true);
            execFileSync(process.execPath, ['--check', scriptAbs]);
            if (eol === '\r\n') {
                assert.equal(out.replace(/\r\n/g, '').includes('\n'), false, 'CRLF script.js must preserve CRLF');
            }
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }

    // Fixture st-vanilla script.js copy check + optional env-gated ST_PUBLIC_DIR check
    const vanillaFixtureScript = path.join(REPO_ROOT, 'tests/fixtures/st-vanilla/public/script.js');
    if (fs.existsSync(vanillaFixtureScript)) {
        const dir = makeTmpDir('st-v13-fixture-copy-');
        try {
            const rawScript = fs.readFileSync(vanillaFixtureScript, 'utf8').replace(/\r\n/g, '\n');
            const pHoist = applyHoistRegexScriptsPatch(rawScript);
            assert.equal(pHoist.status, 'applied');
            assert.ok(pHoist.content.includes('_stHoistRegexScriptsV13'));
            const tmpScript = path.join(dir, 'script.js');
            fs.writeFileSync(tmpScript, pHoist.content, 'utf8');
            execFileSync(process.execPath, ['--check', tmpScript]);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }
    if (ENV_ST_PUBLIC) {
        const realHtmlPath = path.join(ENV_ST_PUBLIC, 'index.html');
        const realScriptPath = path.join(ENV_ST_PUBLIC, 'script.js');
        if (fs.existsSync(realHtmlPath) && fs.existsSync(realScriptPath)) {
            const dir = makeTmpDir('st-v13-real-copy-');
            try {
                const rawHtml = fs.readFileSync(realHtmlPath, 'utf8');
                const htmlRes = applyIndexHtmlModulePreloadPatch(rawHtml, { publicRoot: ENV_ST_PUBLIC });
                assert.ok(htmlRes.status === 'applied' || htmlRes.status === 'already_applied');
                assert.equal(applyIndexHtmlModulePreloadPatch(htmlRes.content, { publicRoot: ENV_ST_PUBLIC }).status, 'already_applied');

                const rawScript = fs.readFileSync(realScriptPath, 'utf8');
                const normScript = rawScript.replace(/\r\n/g, '\n');
                const p1 = applySmartPingPatch(normScript);
                assert.ok(p1.status === 'applied' || p1.status === 'already_applied');
                const p2 = applyHoistRegexScriptsPatch(p1.content);
                assert.ok(p2.status === 'applied' || p2.status === 'already_applied');
                const p3 = applyTypingPrewarmPatch(p2.content);
                assert.ok(p3.status === 'applied' || p3.status === 'already_applied');
                assert.equal(isCoreHookApplied('patch_v9_wave3_final', 'public/script.js', p3.content), true);

                const tmpScript = path.join(dir, 'script.js');
                fs.writeFileSync(tmpScript, p3.content, 'utf8');
                execFileSync(process.execPath, ['--check', tmpScript]);
            } finally {
                fs.rmSync(dir, { recursive: true, force: true });
            }
        }
    }
});
